package cashout

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vault"
	"luckplay-core-server/internal/modules/vaultdisp"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

// TestPureCryptoFeesAndWaterfallBoundaries validates zero-PII masking, *big.Int fees, and 1~2 leg waterfall math without DB.
func TestPureCryptoFeesAndWaterfallBoundaries(t *testing.T) {
	// 1. Zero-PII normalization & masking
	canon, masked, bank, net, err := NormalizeAndMaskAccount(ledger.RailFiat, "TH_BANK", "kbank", "", "123-456-7890")
	if err != nil {
		t.Fatalf("fiat normalize failed: %v", err)
	}
	if bank != "KBANK" || net != "" || masked != "KBANK ****7890" || strings.Contains(masked, "123456") {
		t.Fatalf("unexpected fiat mask: canon=%s masked=%s bank=%s", canon, masked, bank)
	}
	h1 := ComputeDestHMAC([]byte("k"), canon)
	if len(h1) != 64 {
		t.Fatalf("expected 64-hex dest_hmac, got %d", len(h1))
	}
	tok, err := SealProviderTokenRef([]byte("enc-key"), canon)
	if err != nil || !strings.HasPrefix(tok, "ptok_v1_") || strings.Contains(tok, "123456") {
		t.Fatalf("token ref leaked plaintext or invalid: %s err=%v", tok, err)
	}

	trcAddr := "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE"
	_, trcMask, _, trcNet, err := NormalizeAndMaskAccount(ledger.RailCryptoUSDT, "USDT_TRC20", "", "TRC20", trcAddr)
	if err != nil || trcNet != "TRC20" || trcMask != "TRC20 TQn9***bLSE" {
		t.Fatalf("unexpected TRC20 mask: %s net=%s err=%v", trcMask, trcNet, err)
	}

	// 2. Exact *big.Int dual-channel fees (THB 1 USD = 35.00 THB, TRC20 fee = $2.00 = 2_000_000 micro_usd -> 70.00 THB = 7000 minor)
	fx := FXSnapshot{
		ID:                   100,
		Version:              1,
		BuyRateMicro:         34_500_000,
		SellRateMicro:        35_000_000,
		FiatPayoutFeeMinor:   2500,      // 25.00 THB
		USDTTRC20FeeMicroUSD: 2_000_000, // $2.00 -> 70.00 THB (7000 minor)
		USDTBEP20FeeMicroUSD: 500_000,   // $0.50 -> 17.50 THB (1750 minor)
	}
	trcFee, err := ComputeChannelFeeMinor(ledger.RailCryptoUSDT, "TRC20", fx, 2)
	if err != nil || trcFee != 7000 {
		t.Fatalf("expected TRC20 fee 7000 minor, got %d err=%v", trcFee, err)
	}
	bepFee, err := ComputeChannelFeeMinor(ledger.RailCryptoUSDT, "BEP20", fx, 2)
	if err != nil || bepFee != 1750 {
		t.Fatalf("expected BEP20 fee 1750 minor, got %d err=%v", bepFee, err)
	}

	// 3. 2-leg split charges BOTH channel fees; same-rail multi-item charges ONCE
	pol := siteconfig.CashoutPolicyConfig{
		Channels: []siteconfig.CashoutChannelConfig{
			{ChannelCode: "TH_BANK", Rail: "FIAT", MinPayoutMinor: 10000, Enabled: true},
			{ChannelCode: "USDT_TRC20", Rail: "CRYPTO_USDT", Network: "TRC20", MinPayoutMinor: 10000, Enabled: true},
		},
		QuoteTTLSeconds:          600,
		MaxBatchItems:            50,
		AutoSingleMaxMicroUSD:    100_000_000,
		Auto24hUserMaxMicroUSD:   300_000_000,
		Auto24hDestMaxMicroUSD:   300_000_000,
		CoSignSingleMinMicroUSD:  1_000_000_000,
		CoSign24hUserMinMicroUSD: 2_000_000_000,
		CoSign24hDestMinMicroUSD: 2_000_000_000,
		DailyNetOutflowCapMicro:  50_000_000_000,
	}
	site := SiteContext{SiteCode: "TH", Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2}
	accs := []PayoutAccount{
		{ID: 10, SiteCode: "TH", UserID: 1, Rail: ledger.RailFiat, ChannelCode: "TH_BANK", MaskedLabel: "KBANK ****7890", DestHMAC: h1, Status: "ACTIVE", IsDefault: true},
		{ID: 11, SiteCode: "TH", UserID: 1, Rail: ledger.RailCryptoUSDT, ChannelCode: "USDT_TRC20", Network: "TRC20", MaskedLabel: "TRC20 TQn9***bLSE", DestHMAC: strings.Repeat("b", 64), Status: "ACTIVE", IsDefault: true},
	}
	items := []vaultdisp.VaultItem{
		{ID: 501, SiteCode: "TH", Currency: "THB", Status: vaultdisp.StatusKept, OriginLineage: ledger.LineagePaid, ReleaseUnlocked: true, CompiledMaxCashMinor: 50000, CompiledMaxCashMicroUSD: 14_285_714},
		{ID: 502, SiteCode: "TH", Currency: "THB", Status: vaultdisp.StatusKept, OriginLineage: ledger.LineagePaid, ReleaseUnlocked: true, CompiledMaxCashMinor: 50000, CompiledMaxCashMicroUSD: 14_285_714},
	}

	// Split: Primary FIAT has 40000 settled, user prefers USDT overflow -> Leg1 FIAT 40000 (fee 2500) + Leg2 USDT 60000 (fee 7000)
	planSplit, err := ComputeCashoutPlan(PlanInput{
		Site: site, Policy: pol, PolicyVersion: 1, FX: fx, UserID: 1, AccountMode: "NORMAL",
		PrimaryRail:       ledger.RailFiat,
		FiatWatermark:     ledger.RailWatermarkState{SettledRemainingMinor: 40000, SettledRemainingMicroUSD: 11_428_571},
		Items:             items,
		Accounts:          accs,
		PrimaryAccountID:  10,
		OverflowAccountID: 11,
		Dest24hUsedMap:    map[string]int64{},
	})
	if err != nil {
		t.Fatalf("2-leg split failed: %v", err)
	}
	if len(planSplit.Legs) != 2 || planSplit.TotalFeeMinor != 9500 || planSplit.TotalNetMinor != 90500 {
		t.Fatalf("expected 2 legs total fee 9500 net 90500, got legs=%d fee=%d net=%d", len(planSplit.Legs), planSplit.TotalFeeMinor, planSplit.TotalNetMinor)
	}

	// Same channel multi-item: user prefers FIAT -> 1 leg, 1 fee (2500)
	planSingle, err := ComputeCashoutPlan(PlanInput{
		Site: site, Policy: pol, PolicyVersion: 1, FX: fx, UserID: 1, AccountMode: "NORMAL",
		PrimaryRail:       ledger.RailFiat,
		FiatWatermark:     ledger.RailWatermarkState{SettledRemainingMinor: 40000, SettledRemainingMicroUSD: 11_428_571},
		Items:             items,
		Accounts:          accs,
		PrimaryAccountID:  10,
		OverflowAccountID: 10,
		Dest24hUsedMap:    map[string]int64{},
	})
	if err != nil {
		t.Fatalf("single-rail multi-item failed: %v", err)
	}
	if len(planSingle.Legs) != 1 || planSingle.TotalFeeMinor != 2500 || planSingle.TotalNetMinor != 97500 {
		t.Fatalf("expected 1 leg fee 2500 net 97500, got legs=%d fee=%d net=%d", len(planSingle.Legs), planSingle.TotalFeeMinor, planSingle.TotalNetMinor)
	}

	// Unsatisfiable split: Leg1 primary watermark 5000 < min_payout_minor 10000 -> 422 CASHOUT_SPLIT_UNSATISFIABLE
	_, err = ComputeCashoutPlan(PlanInput{
		Site: site, Policy: pol, PolicyVersion: 1, FX: fx, UserID: 1, AccountMode: "NORMAL",
		PrimaryRail:       ledger.RailFiat,
		FiatWatermark:     ledger.RailWatermarkState{SettledRemainingMinor: 5000, SettledRemainingMicroUSD: 1_428_571},
		Items:             items,
		Accounts:          accs,
		PrimaryAccountID:  10,
		OverflowAccountID: 11,
		Dest24hUsedMap:    map[string]int64{},
	})
	if !errors.Is(err, ErrSplitUnsatisfiable) {
		t.Fatalf("expected ErrSplitUnsatisfiable for leg below min_payout_minor, got %v", err)
	}

	// Primary rail inflight blocking overflow -> 409 PRIMARY_RAIL_SETTLEMENT_INFLIGHT
	_, err = ComputeCashoutPlan(PlanInput{
		Site: site, Policy: pol, PolicyVersion: 1, FX: fx, UserID: 1, AccountMode: "NORMAL",
		PrimaryRail: ledger.RailFiat,
		FiatWatermark: ledger.RailWatermarkState{
			SettledRemainingMinor:    50000,
			SettledRemainingMicroUSD: 14_000_000,
			InflightReservedMinor:    20000,
			InflightReservedMicroUSD: 5_600_000,
		},
		Items:             items,
		Accounts:          accs,
		PrimaryAccountID:  10,
		OverflowAccountID: 11,
		Dest24hUsedMap:    map[string]int64{},
	})
	if !errors.Is(err, ErrPrimaryRailInflight) {
		t.Fatalf("expected ErrPrimaryRailInflight, got %v", err)
	}

	// Un-unlocked FREE_LOCKED denied
	lockedItems := []vaultdisp.VaultItem{
		{ID: 503, SiteCode: "TH", Currency: "THB", Status: vaultdisp.StatusKept, OriginLineage: ledger.LineageFreeLocked, ReleaseUnlocked: false, CompiledMaxCashMinor: 50000, CompiledMaxCashMicroUSD: 14_285_714},
	}
	_, err = ComputeCashoutPlan(PlanInput{
		Site: site, Policy: pol, PolicyVersion: 1, FX: fx, UserID: 1, AccountMode: "NORMAL",
		Items: lockedItems, Accounts: accs, OverflowAccountID: 10, Dest24hUsedMap: map[string]int64{},
	})
	if !errors.Is(err, ErrFreeLockedDenied) {
		t.Fatalf("expected ErrFreeLockedDenied, got %v", err)
	}
}

type fakeHub struct {
	mu       sync.Mutex
	records  map[string]HubQueryResponse
	forceErr map[string]error
	nextStatus string // DISPATCHED | UNKNOWN
}

func newFakeHub() *fakeHub {
	return &fakeHub{records: make(map[string]HubQueryResponse), forceErr: make(map[string]error), nextStatus: "DISPATCHED"}
}

func (f *fakeHub) DispatchPayout(_ context.Context, req HubDispatchRequest) (HubDispatchResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if err := f.forceErr[req.ProviderRequestNo]; err != nil {
		return HubDispatchResponse{}, err
	}
	st := f.nextStatus
	if st == "" {
		st = "DISPATCHED"
	}
	f.records[req.ProviderRequestNo] = HubQueryResponse{
		ProviderCode:      ProviderMockPayout,
		ProviderRequestNo: req.ProviderRequestNo,
		Status:            st,
		WireCurrency:      req.WireCurrency,
		WireAmountMinor:   req.WireAmountMinor,
	}
	return HubDispatchResponse{
		ProviderCode:      ProviderMockPayout,
		ProviderRequestNo: req.ProviderRequestNo,
		Status:            st,
	}, nil
}

func (f *fakeHub) QueryPayout(_ context.Context, reqNo string) (HubQueryResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	r, ok := f.records[reqNo]
	if !ok {
		return HubQueryResponse{}, ErrHubDispatchFailed
	}
	return r, nil
}

func (f *fakeHub) SetQueryResult(reqNo, status, txID, failReason string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	r := f.records[reqNo]
	r.Status = status
	r.ProviderTxID = txID
	r.FailureReason = failReason
	f.records[reqNo] = r
}

type staticConfigProvider struct {
	mu     sync.RWMutex
	site   SiteContext
	pol    siteconfig.CashoutPolicyConfig
	polVer uint64
	polOK  bool
	fx     FXSnapshot
}

func (p *staticConfigProvider) GetActiveSite(_ context.Context, siteCode string) (SiteContext, error) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if siteCode != p.site.SiteCode {
		return SiteContext{}, ErrSiteUnavailable
	}
	return p.site, nil
}

func (p *staticConfigProvider) GetActiveCashoutPolicy(_ context.Context, siteCode string, _ time.Time) (siteconfig.CashoutPolicyConfig, uint64, bool, error) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if siteCode != p.site.SiteCode || !p.polOK {
		return siteconfig.CashoutPolicyConfig{}, 0, false, nil
	}
	return p.pol, p.polVer, true, nil
}

func (p *staticConfigProvider) GetActiveFXRate(_ context.Context, siteCode string, _ time.Time) (FXSnapshot, bool, error) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if siteCode != p.site.SiteCode {
		return FXSnapshot{}, false, nil
	}
	return p.fx, true, nil
}

func openIsolatedCashoutTestDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if dsn == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL 8 cashout integration test")
	}
	// Replace database name with dedicated isolated cashout test schema
	slash := strings.LastIndex(dsn, "/")
	qmark := strings.Index(dsn[slash+1:], "?")
	basePrefix := dsn[:slash+1]
	params := ""
	if qmark >= 0 {
		params = dsn[slash+1+qmark:]
	}
	adminConn, err := sql.Open("mysql", basePrefix+params)
	if err != nil {
		t.Fatalf("open root mysql: %v", err)
	}
	dbName := "luckplay_cashout_test_local"
	if _, err := adminConn.Exec("DROP DATABASE IF EXISTS " + dbName); err != nil {
		t.Fatalf("drop db: %v", err)
	}
	if _, err := adminConn.Exec("CREATE DATABASE " + dbName + " CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"); err != nil {
		t.Fatalf("create db: %v", err)
	}
	_ = adminConn.Close()

	normDSN, err := platformdb.NormalizeMySQLUTCDSN(basePrefix + dbName + params)
	if err != nil {
		t.Fatalf("normalize dsn: %v", err)
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("open test db: %v", err)
	}
	conn.SetMaxOpenConns(20)
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := platformdb.ApplyUp(context.Background(), conn, migDir); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	return conn, func() {
		_ = conn.Close()
		if c2, err := sql.Open("mysql", basePrefix+params); err == nil {
			_, _ = c2.Exec("DROP DATABASE IF EXISTS " + dbName)
			_ = c2.Close()
		}
	}
}

func seedCashoutFixture(t *testing.T, db *sql.DB, now time.Time) (fxID idgen.ID, user1, user2 idgen.ID, opA, opB adminauth.Operator, whID, skuID idgen.ID, vaultIDs []idgen.ID) {
	t.Helper()
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatalf("fixture sql failed: %v\nSQL: %s", err, q)
		}
	}

	mustExec(`INSERT INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, calendar_type, languages_json, default_language, settlement_mode, is_enabled)
		VALUES ('TH', '{"en":"Thailand"}', 'THB', '฿', 2, 'Asia/Bangkok', 'GREGORIAN', '["th","en"]', 'th', 'LOCAL_CURRENCY', 1)`)

	fxID = 50001
	mustExec(`INSERT INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd, effective_at)
		VALUES (?, 'TH', 'THB', 1, 34500000, 35000000, 2500, 2000000, 500000, ?)`, fxID, now.Add(-time.Hour))

	// Operators A & B for 2/2 dual co-sign
	mustExec(`INSERT INTO sys_operators (id, username, display_name, password_hash, is_super_admin, allowed_sites_json, status) VALUES
		(7001, 'maker_op', 'Maker Op', 'hash', 1, '["*"]', 'ACTIVE'),
		(7002, 'checker_op', 'Checker Op', 'hash', 0, '["TH"]', 'ACTIVE')`)
	opA = adminauth.Operator{ID: 7001, Username: "maker_op", IsSuperAdmin: true, AllowedSites: []string{"*"}}
	opB = adminauth.Operator{ID: 7002, Username: "checker_op", IsSuperAdmin: false, AllowedSites: []string{"TH"}}

	// Users 1 & 2
	user1, user2 = 8001, 8002
	mustExec(`INSERT INTO bd_users (id, public_uid, site_code, home_currency, account_mode, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail) VALUES
		(8001, 'LP8001TEST', 'TH', 'THB', 'NORMAL', 0, 1, 'FIAT', 'FIAT'),
		(8002, 'LP8002TEST', 'TH', 'THB', 'NORMAL', 0, 1, 'FIAT', 'FIAT')`)
	mustExec(`INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd) VALUES (8001, 'TH', 'THB', 0, 0), (8002, 'TH', 'THB', 0, 0)`)
	mustExec(`INSERT INTO br_user_rail_net_deposits (user_id, rail, site_code, currency, settled_remaining_minor, settled_remaining_micro_usd) VALUES
		(8001, 'FIAT', 'TH', 'THB', 40000, 11428571)`)

	// Treasury solvency & rail cover buckets with ample >= 110% cover
	mustExec(`INSERT INTO br_treasury_solvency (site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd) VALUES ('TH', 50000000000, 10000000000)`)
	mustExec(`INSERT INTO br_rail_cover_buckets (site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd) VALUES
		('TH', 'FIAT', 30000000000, 10000000000),
		('TH', 'CRYPTO_USDT', 20000000000, 0)`)

	// Catalog + Warehouse + Draw fixtures for vault items holding physical stock
	whID, skuID = 9001, 9101
	mustExec(`INSERT INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n) VALUES (9050, 'PKM', 'Pokemon', '{"en":"Pokemon"}')`)
	mustExec(`INSERT INTO bd_warehouses (id, warehouse_code, warehouse_name, country_code, iana_timezone) VALUES (9001, 'WH_TH_1', 'TH Main Vault', 'TH', 'Asia/Bangkok')`)
	mustExec(`INSERT INTO bd_skus (id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, display_name, display_name_i18n, front_image_url, card_render_mode, shipping_billing_mode, slot_units, attributes_json)
		VALUES (9101, 'SKU-TEST-1', 'pub_9101', 'TH', 9050, 'PKM', 'RAW_CARD', 'FIXED', 'Charizard EX', '{"en":"Charizard EX"}', 'perm/TH/test.png', 'DIRECT_PHOTO', 'SLOT_BOX', 1, '{}')`)
	mustExec(`INSERT INTO br_inv_sku_supply_state (warehouse_id, sku_id, selected_source, active_quota_revision, latest_quota_revision) VALUES (9001, 9101, 'IN_VAULT', 0, 0)`)
	mustExec(`INSERT INTO br_inv_supply_ledger (warehouse_id, sku_id, physical_on_hand, unallocated, pool_allocated_available, order_pre_reserved, granted_shippable, locked_in_transfer_or_ship)
		VALUES (9001, 9101, 20, 0, 10, 0, 10, 0)`)
	mustExec(`INSERT INTO bd_packs (id, pack_code, ip_id, ip_code, pack_mode, owner_site_code, display_name, display_name_i18n, unbox_container_type, template_code, cover_config_json, draft_pool_json, base_price_micro_usd, status)
		VALUES (9201, 'PK-1', 9050, 'PKM', 'VENDING', 'TH', 'Test Pack', '{"en":"Test Pack"}', 'FOIL_POUCH', 'TPL-001', '{}', '{}', 10000000, 'PUBLISHED')`)
	mustExec(`INSERT INTO bd_pool_versions (id, pack_id, version_no, status, total_weight, expected_cost_micro_usd, pool_hash, margin_proof_json, tier_summary_json)
		VALUES (9202, 9201, 1, 'ACTIVE', 100000000, 5000000, REPEAT('a',64), '{}', '[]')`)
	mustExec(`INSERT INTO bd_user_fairness_seeds (id, user_id, site_code, server_seed_cipher, server_seed_hash, client_seed, next_nonce, status)
		VALUES (9203, 8001, 'TH', UNHEX('0102'), REPEAT('b',64), 'client', 10, 'ACTIVE')`)
	mustExec(`INSERT INTO br_pack_draw_orders (id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name, pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity, currency, unit_price_minor, total_price_minor, total_price_micro_usd, paid_debit_minor, paid_debit_micro_usd, granted_lineage, server_seed_hash, client_seed, nonce_start, idempotency_key)
		VALUES (9204, 'DRW-TEST-1', 'TH', 8001, 9201, 'PK-1', 'Test Pack', 9202, 1, REPEAT('a',64), 9203, 5, 'THB', 10000, 50000, 14285714, 50000, 14285714, 'PAID', REPEAT('b',64), 'client', 0, 'idem-draw-1')`)

	// Create 6 KEPT vault items for user1 with varying values (all holding physical stock = 1)
	specs := []struct {
		id    idgen.ID
		cash  uint64
		micro uint64
	}{
		{9501, 20000, 5_714_285},   // ~$5.71 (AUTO)
		{9502, 50000, 14_285_714},  // ~$14.28 (used for 2-leg split with 9503)
		{9503, 50000, 14_285_714},  // ~$14.28
		{9504, 150000, 42_857_142}, // ~$42.85 (used for 1/1 -> 2/2 velocity / co-sign)
		{9505, 400000, 114_285_714},// ~$114.28 (exceeds single cosign threshold -> 2/2)
		{9506, 30000, 8_571_428},   // concurrent sellback vs cashout race
	}
	for idx, sp := range specs {
		mustExec(`INSERT INTO br_vault_items (
			id, item_no, site_code, owner_user_id, sku_id, warehouse_id, sku_code, sku_name, ip_code, sku_type,
			source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
			supply_source, quota_revision, holds_physical_stock, holds_preorder_quota, status, origin_lineage, release_unlocked,
			ship_deadline_at, ship_expired, currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
			compiled_max_cash_micro_usd, item_snapshot_json
		) VALUES (?, ?, 'TH', 8001, 9101, 9001, 'SKU-TEST-1', 'Charizard EX', 'PKM', 'RAW_CARD',
			9204, 9202, 9203, 'RARE', ?, ?, 'IN_VAULT', 0, 1, 0, 'KEPT', 'PAID', 1,
			?, 0, 'THB', ?, ?, ?, ?, '{"front_image_url":"perm/TH/test.png"}')`,
			sp.id, fmt.Sprintf("VLT-%d", sp.id), idx+1, idx, now.Add(7*24*time.Hour), sp.cash, sp.cash, sp.cash, sp.micro)
		vaultIDs = append(vaultIDs, sp.id)
	}
	return
}

func TestCashoutFullLifecycleLiveMySQL(t *testing.T) {
	db, cleanup := openIsolatedCashoutTestDB(t)
	defer cleanup()

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Microsecond)
	fxID, user1, user2, opA, opB, whID, skuID, vids := seedCashoutFixture(t, db, now)

	gen, err := idgen.NewGenerator(11)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	cfg := &staticConfigProvider{
		site:   SiteContext{SiteCode: "TH", Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2},
		polVer: 1,
		polOK:  true,
		pol: siteconfig.CashoutPolicyConfig{
			Channels: []siteconfig.CashoutChannelConfig{
				{ChannelCode: "TH_BANK", Rail: "FIAT", MinPayoutMinor: 10000, Enabled: true},
				{ChannelCode: "TH_PROMPTPAY", Rail: "FIAT", MinPayoutMinor: 10000, Enabled: true},
				{ChannelCode: "USDT_TRC20", Rail: "CRYPTO_USDT", Network: "TRC20", MinPayoutMinor: 10000, Enabled: true},
				{ChannelCode: "USDT_BEP20", Rail: "CRYPTO_USDT", Network: "BEP20", MinPayoutMinor: 10000, Enabled: true},
			},
			QuoteTTLSeconds:          600,
			MaxBatchItems:            50,
			AutoSingleMaxMicroUSD:    10_000_000,  // $10 auto
			Auto24hUserMaxMicroUSD:   20_000_000,  // $20 auto 24h
			Auto24hDestMaxMicroUSD:   20_000_000,
			CoSignSingleMinMicroUSD:  100_000_000, // $100 -> 2/2
			CoSign24hUserMinMicroUSD: 150_000_000, // $150 -> 2/2
			CoSign24hDestMinMicroUSD: 150_000_000,
			DailyNetOutflowCapMicro:  50_000_000_000,
		},
		fx: FXSnapshot{
			ID:                   fxID,
			Version:              1,
			BuyRateMicro:         34_500_000,
			SellRateMicro:        35_000_000,
			FiatPayoutFeeMinor:   2500,
			USDTTRC20FeeMicroUSD: 2_000_000,
			USDTBEP20FeeMicroUSD: 500_000,
		},
	}

	hub := newFakeHub()
	disp := vaultdisp.NewService()
	repo := NewMySQLRepository(db, disp)
	svc := NewService(repo, cfg, hub, nil, nil, gen, ServiceConfig{
		PIIHMACKey:         "test-hmac-key-32bytes-minimum-1234",
		TokenEncKey:        "test-enc-key-32bytes-minimum-12345",
		AllowDevDualCoSign: true,
		Clock:              func() time.Time { return now },
	})

	// 1. Bind FIAT & USDT accounts + anti-sybil global UNIQUE(dest_hmac) across user2
	fiatAcc1, err := svc.BindPayoutAccount(ctx, "TH", user1, "LP8001TEST", BindPayoutAccountRequest{
		Rail: "FIAT", ChannelCode: "TH_BANK", BankCode: "KBANK", AccountTarget: "1112223334", SetDefault: true,
	})
	if err != nil {
		t.Fatalf("bind fiatAcc1: %v", err)
	}
	fiatAcc2, err := svc.BindPayoutAccount(ctx, "TH", user1, "LP8001TEST", BindPayoutAccountRequest{
		Rail: "FIAT", ChannelCode: "TH_PROMPTPAY", BankCode: "PROMPTPAY", AccountTarget: "0891234567",
	})
	if err != nil {
		t.Fatalf("bind fiatAcc2: %v", err)
	}
	usdtAcc1, err := svc.BindPayoutAccount(ctx, "TH", user1, "LP8001TEST", BindPayoutAccountRequest{
		Rail: "CRYPTO_USDT", ChannelCode: "USDT_TRC20", Network: "TRC20", AccountTarget: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", SetDefault: true,
	})
	if err != nil {
		t.Fatalf("bind usdtAcc1: %v", err)
	}
	usdtAcc2, err := svc.BindPayoutAccount(ctx, "TH", user1, "LP8001TEST", BindPayoutAccountRequest{
		Rail: "CRYPTO_USDT", ChannelCode: "USDT_BEP20", Network: "BEP20", AccountTarget: "0x1234567890abcdef1234567890abcdef12345678",
	})
	if err != nil {
		t.Fatalf("bind usdtAcc2: %v", err)
	}
	// Anti-sybil: user2 cannot bind user1's bank account
	if _, err := svc.BindPayoutAccount(ctx, "TH", user2, "LP8002TEST", BindPayoutAccountRequest{
		Rail: "FIAT", ChannelCode: "TH_BANK", BankCode: "KBANK", AccountTarget: "111-222-3334",
	}); !errors.Is(err, ErrDuplicateDestAccount) {
		t.Fatalf("expected ErrDuplicateDestAccount across users, got %v", err)
	}

	// 2. Quote + server-side tamper detection (expected_total_net_minor mismatch -> 409)
	qAuto, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs:      []idgen.ID{vids[0]}, // 20000 minor (~$5.71 -> AUTO)
		OverflowAccountID: fiatAcc1.ID,
	})
	if err != nil {
		t.Fatalf("quote auto: %v", err)
	}
	tamperedNet := qAuto.TotalNetMinor + 100
	if _, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID:               qAuto.QuoteID,
		QuoteDigest:           qAuto.QuoteDigest,
		ExpectedTotalNetMinor: &tamperedNet,
	}, "idem-tamper-1"); !errors.Is(err, ErrAmountMismatch) {
		t.Fatalf("expected ErrAmountMismatch on tampered net, got %v", err)
	}

	// 3. Create AUTO order -> immediately CASHOUT_SETTLING & dispatched (first_dispatched_at != nil)
	expNet := qAuto.TotalNetMinor
	ordAuto, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID:               qAuto.QuoteID,
		QuoteDigest:           qAuto.QuoteDigest,
		ExpectedTotalNetMinor: &expNet,
	}, "idem-auto-1")
	if err != nil {
		t.Fatalf("create auto order: %v", err)
	}
	if ordAuto.Status != OrderSettling || ordAuto.FirstDispatchedAt == nil || len(ordAuto.Legs) != 1 {
		t.Fatalf("expected AUTO order settling & dispatched, got %+v", ordAuto)
	}
	// Inflight account cannot be disabled
	if err := svc.DisablePayoutAccount(ctx, "TH", user1, "LP8001TEST", fiatAcc1.ID); !errors.Is(err, ErrAccountInflight) {
		t.Fatalf("expected ErrAccountInflight disabling active account, got %v", err)
	}
	// Irreversible gate: cannot reject or cancel once first_dispatched_at IS NOT NULL!
	if _, err := svc.AdminReject(ctx, opA, ordAuto.ID, "late reject", "req1"); !errors.Is(err, ErrOrderIrreversible) {
		t.Fatalf("expected ErrOrderIrreversible on admin reject after dispatch, got %v", err)
	}
	if _, err := svc.CancelOrder(ctx, "TH", user1, "LP8001TEST", ordAuto.ID, "late cancel"); !errors.Is(err, ErrOrderIrreversible) {
		t.Fatalf("expected ErrOrderIrreversible on player cancel after dispatch, got %v", err)
	}
	// T0-4: stock MUST STILL BE HELD while inflight!
	var availBefore int64
	_ = db.QueryRow(`SELECT pool_allocated_available FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, whID, skuID).Scan(&availBefore)
	if availBefore != 10 {
		t.Fatalf("expected stock NOT released while inflight (still 10), got %d", availBefore)
	}

	// Settle AUTO leg via callback + verify duplicate callback idempotency (single release & single outbox)
	att1ReqNo := ordAuto.Legs[0].Attempts[0].ProviderRequestNo
	cbMsg := PayoutCallbackMessage{
		EventID:           "ev-auto-1",
		ProviderCode:      ProviderMockPayout,
		ProviderRequestNo: att1ReqNo,
		ProviderTxID:      "TX-AUTO-1",
		SiteCode:          "TH",
		Rail:              "FIAT",
		ChannelCode:       "TH_BANK",
		WireCurrency:      "THB",
		WireAmountMinor:   ordAuto.Legs[0].WireAmountMinor,
		Status:            "SUCCEEDED",
	}
	res1, err := svc.ProcessPayoutCallback(ctx, cbMsg)
	if err != nil || res1.OrderStatus != OrderCompleted || res1.AlreadyProcessed {
		t.Fatalf("first callback failed: res=%+v err=%v", res1, err)
	}
	res2, err := svc.ProcessPayoutCallback(ctx, cbMsg)
	if err != nil || !res2.AlreadyProcessed {
		t.Fatalf("duplicate callback must be idempotent: res=%+v err=%v", res2, err)
	}
	var availAfterAuto, outboxCnt int64
	_ = db.QueryRow(`SELECT pool_allocated_available FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, whID, skuID).Scan(&availAfterAuto)
	_ = db.QueryRow(`SELECT COUNT(1) FROM br_outbox_events WHERE aggregate_id=? AND event_type='CASHOUT_PAID'`, ordAuto.ID.String()).Scan(&outboxCnt)
	if availAfterAuto != 11 || outboxCnt != 1 {
		t.Fatalf("expected single stock release (11) and single CASHOUT_PAID outbox (1), got avail=%d outbox=%d", availAfterAuto, outboxCnt)
	}

	// 4. 2-leg split (FIAT remaining 20000 + USDT overflow 80000): Leg1 COMPLETED, Leg2 UNKNOWN -> Reconcile -> COMPLETED
	// Note: 20000 settled remaining on FIAT (40000 - 20000 settled in auto order)
	qSplit, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs:      []idgen.ID{vids[1], vids[2]}, // 100000 minor (~$28.57 -> 1/1 review)
		PrimaryAccountID:  fiatAcc1.ID,
		OverflowAccountID: usdtAcc1.ID,
	})
	if err != nil {
		t.Fatalf("quote 2-leg split: %v", err)
	}
	if len(qSplit.Legs) != 2 || qSplit.TotalFeeMinor != 9500 {
		t.Fatalf("expected 2-leg split with both fees (9500), got legs=%d fee=%d", len(qSplit.Legs), qSplit.TotalFeeMinor)
	}
	ordSplit, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID: qSplit.QuoteID, QuoteDigest: qSplit.QuoteDigest,
	}, "idem-split-1")
	if err != nil {
		t.Fatalf("create split order: %v", err)
	}
	if ordSplit.Status != OrderPendingApproval {
		t.Fatalf("expected PENDING_APPROVAL (1/1), got %s", ordSplit.Status)
	}
	// 1/1 Approve -> dispatches both legs
	ordSplit, err = svc.AdminApprove(ctx, opA, ordSplit.ID, "req-app-split")
	if err != nil || ordSplit.Status != OrderSettling {
		t.Fatalf("admin 1/1 approve split failed: status=%s err=%v", ordSplit.Status, err)
	}
	// Leg 1 succeeds, Leg 2 goes UNKNOWN
	l1Att := ordSplit.Legs[0].Attempts[0]
	l2Att := ordSplit.Legs[1].Attempts[0]
	if _, err := svc.ProcessPayoutCallback(ctx, PayoutCallbackMessage{
		EventID: "ev-l1-ok", ProviderCode: ProviderMockPayout, ProviderRequestNo: l1Att.ProviderRequestNo,
		ProviderTxID: "TX-L1", SiteCode: "TH", Rail: "FIAT", WireCurrency: l1Att.WireCurrency, WireAmountMinor: l1Att.WireAmountMinor, Status: "SUCCEEDED",
	}); err != nil {
		t.Fatalf("leg1 callback failed: %v", err)
	}
	if _, err := svc.ProcessPayoutCallback(ctx, PayoutCallbackMessage{
		EventID: "ev-l2-unk", ProviderCode: ProviderMockPayout, ProviderRequestNo: l2Att.ProviderRequestNo,
		SiteCode: "TH", Rail: "CRYPTO_USDT", WireCurrency: l2Att.WireCurrency, WireAmountMinor: l2Att.WireAmountMinor, Status: "UNKNOWN", FailureReason: "timeout",
	}); err != nil {
		t.Fatalf("leg2 unknown callback failed: %v", err)
	}
	// Verify stock STILL NOT released while Leg 2 is UNKNOWN!
	var availMid int64
	_ = db.QueryRow(`SELECT pool_allocated_available FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, whID, skuID).Scan(&availMid)
	if availMid != 11 {
		t.Fatalf("T0-4 violation: stock released before all legs completed! avail=%d", availMid)
	}
	// UNKNOWN leg MUST reject Retry (only Reconcile allowed!)
	if _, err := svc.AdminRetryLeg(ctx, opA, ordSplit.ID, ordSplit.Legs[1].ID, "req-retry-unk"); !errors.Is(err, ErrUnknownLegOnlyReconcile) {
		t.Fatalf("expected ErrUnknownLegOnlyReconcile on UNKNOWN leg retry, got %v", err)
	}
	// Hub silently resolves Leg 2 to FAILED_CONFIRMED -> Admin Reconcile pulls FAILED_CONFIRMED
	hub.SetQueryResult(l2Att.ProviderRequestNo, "FAILED_CONFIRMED", "", "TRC20_ADDR_REJECTED")
	ordSplit, err = svc.AdminReconcileLeg(ctx, opA, ordSplit.ID, ordSplit.Legs[1].ID, "req-rec-1")
	if err != nil || ordSplit.Legs[1].Status != LegFailedConfirmed {
		t.Fatalf("reconcile to FAILED_CONFIRMED failed: status=%s err=%v", ordSplit.Legs[1].Status, err)
	}
	// Player confirms change-dest on Leg 2 (overflow leg switches TRC20 -> BEP20 with lower fee 1750 minor!)
	cdPrev, err := svc.ConfirmLegChangeDest(ctx, "TH", user1, "LP8001TEST", ordSplit.ID, ordSplit.Legs[1].ID, ConfirmChangeDestRequest{
		NewAccountID: usdtAcc2.ID,
	})
	if err != nil || cdPrev.NewFeeMinor != 1750 {
		t.Fatalf("confirm change dest failed: prev=%+v err=%v", cdPrev, err)
	}
	// Admin 2/2 co-sign change-dest: opA first sign, opA second sign MUST FAIL, opB second sign succeeds & redispatches!
	if _, err := svc.AdminApproveChangeDest(ctx, opA, ordSplit.ID, ordSplit.Legs[1].ID, "req-cd-1"); err != nil {
		t.Fatalf("change dest 1st sign failed: %v", err)
	}
	if _, err := svc.AdminApproveChangeDest(ctx, opA, ordSplit.ID, ordSplit.Legs[1].ID, "req-cd-dup"); !errors.Is(err, ErrDistinctCoSignerRequired) {
		t.Fatalf("expected ErrDistinctCoSignerRequired for same operator 2nd sign, got %v", err)
	}
	ordSplit, err = svc.AdminApproveChangeDest(ctx, opB, ordSplit.ID, ordSplit.Legs[1].ID, "req-cd-2")
	if err != nil || ordSplit.Legs[1].ChannelCode != "USDT_BEP20" || ordSplit.Legs[1].FeeMinor != 1750 {
		t.Fatalf("change dest 2nd sign failed: leg=%+v err=%v", ordSplit.Legs[1], err)
	}
	// Settle redispatched Leg 2 attempt -> NOW order completes and releases 2 items (11 -> 13)!
	l2Att2 := ordSplit.Legs[1].Attempts[len(ordSplit.Legs[1].Attempts)-1]
	resFinal, err := svc.ProcessPayoutCallback(ctx, PayoutCallbackMessage{
		EventID: "ev-l2-ok", ProviderCode: ProviderMockPayout, ProviderRequestNo: l2Att2.ProviderRequestNo,
		ProviderTxID: "TX-L2-BEP20", SiteCode: "TH", Rail: "CRYPTO_USDT", WireCurrency: l2Att2.WireCurrency, WireAmountMinor: l2Att2.WireAmountMinor, Status: "SUCCEEDED",
	})
	if err != nil || resFinal.OrderStatus != OrderCompleted {
		t.Fatalf("leg2 final callback failed: res=%+v err=%v", resFinal, err)
	}
	var availFinal int64
	_ = db.QueryRow(`SELECT pool_allocated_available FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, whID, skuID).Scan(&availFinal)
	if availFinal != 13 {
		t.Fatalf("expected 2 items released on full order completion (13), got %d", availFinal)
	}

	// 5. 2/2 Dual Co-Sign Order (single > $100) + same-operator rejection + distinct operator approval
	qDual, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs: []idgen.ID{vids[4]}, OverflowAccountID: fiatAcc2.ID,
	})
	if err != nil || qDual.EstimatedApprovalTier != TierDual2Of2 {
		t.Fatalf("expected DUAL_2_OF_2 quote, got tier=%s err=%v", qDual.EstimatedApprovalTier, err)
	}
	ordDual, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID: qDual.QuoteID, QuoteDigest: qDual.QuoteDigest,
	}, "idem-dual-1")
	if err != nil || ordDual.Status != OrderPending2ndSign {
		t.Fatalf("expected PENDING_2ND_SIGN, got %s err=%v", ordDual.Status, err)
	}
	// First sign by opA
	if _, err := svc.AdminApprove(ctx, opA, ordDual.ID, "req-d1"); err != nil {
		t.Fatalf("dual first sign failed: %v", err)
	}
	// Same operator opA attempting second sign MUST fail
	if _, err := svc.AdminSecondSign(ctx, opA, ordDual.ID, "req-d-same"); !errors.Is(err, ErrDistinctCoSignerRequired) {
		t.Fatalf("expected ErrDistinctCoSignerRequired on same op 2nd sign, got %v", err)
	}
	// Distinct operator opB completes 2nd sign -> dispatches!
	ordDual, err = svc.AdminSecondSign(ctx, opB, ordDual.ID, "req-d2")
	if err != nil || ordDual.Status != OrderSettling {
		t.Fatalf("distinct 2nd sign failed: status=%s err=%v", ordDual.Status, err)
	}

	// 6. Concurrent mutex test: same vault item vids[5] racing SellBack vs Cashout -> strictly ONE succeeds!
	qRace, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs: []idgen.ID{vids[5]}, OverflowAccountID: fiatAcc2.ID,
	})
	if err != nil {
		t.Fatalf("quote race item: %v", err)
	}
	vaultSvc := vault.NewService(vault.NewMySQLRepository(db, disp), gen, nil, func() time.Time { return now })
	var wg sync.WaitGroup
	var cashErr, sellErr error
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, cashErr = svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
			QuoteID: qRace.QuoteID, QuoteDigest: qRace.QuoteDigest,
		}, "idem-race-cash")
	}()
	go func() {
		defer wg.Done()
		_, sellErr = vaultSvc.SellBack(ctx, vault.ExecuteSellbackInput{
			UserID: user1, UserPublicUID: "LP8001TEST", SiteCode: "TH",
			VaultItemIDs: []idgen.ID{vids[5]}, IdempotencyKey: "idem-race-sell",
		})
	}()
	wg.Wait()
	if (cashErr == nil) == (sellErr == nil) {
		t.Fatalf("concurrent cashout vs sellback MUST have strictly 1 winner! cashErr=%v sellErr=%v", cashErr, sellErr)
	}

	// 7. Zero-PII Risk Dossier check
	dossier, err := svc.GetUserRiskDossier(ctx, opA, "LP8001TEST")
	if err != nil {
		t.Fatalf("get risk dossier failed: %v", err)
	}
	rawDossier, _ := json.Marshal(dossier)
	if strings.Contains(string(rawDossier), "1112223334") || strings.Contains(string(rawDossier), "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE") {
		t.Fatalf("T0-6 PII LEAK in risk dossier JSON: %s", string(rawDossier))
	}

	// 8. Live FX rate drift between quote and order -> 409 CASHOUT_QUOTE_STALE, then player cancel before dispatch restores KEPT
	qDrift, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs: []idgen.ID{vids[3]}, OverflowAccountID: fiatAcc2.ID,
	})
	if err != nil {
		t.Fatalf("quote drift item: %v", err)
	}
	// Simulate admin updating FX fee before player submits order
	cfg.mu.Lock()
	cfg.fx.FiatPayoutFeeMinor = 3000
	cfg.mu.Unlock()
	if _, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID: qDrift.QuoteID, QuoteDigest: qDrift.QuoteDigest,
	}, "idem-drift-1"); !errors.Is(err, ErrQuoteStale) {
		t.Fatalf("expected ErrQuoteStale after FX fee changed, got %v", err)
	}
	// Re-quote with new fee, create 1/1 order, then player cancels BEFORE dispatch -> restores KEPT!
	qFresh, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs: []idgen.ID{vids[3]}, OverflowAccountID: fiatAcc2.ID,
	})
	if err != nil || qFresh.TotalFeeMinor != 3000 {
		t.Fatalf("fresh quote with updated fee failed: fee=%d err=%v", qFresh.TotalFeeMinor, err)
	}
	ordCancel, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID: qFresh.QuoteID, QuoteDigest: qFresh.QuoteDigest,
	}, "idem-cancel-1")
	if err != nil || !ordCancel.CanCancel {
		t.Fatalf("expected cancellable undispatched order, got %+v err=%v", ordCancel, err)
	}
	cancelled, err := svc.CancelOrder(ctx, "TH", user1, "LP8001TEST", ordCancel.ID, "changed my mind")
	if err != nil || cancelled.Status != OrderCancelled {
		t.Fatalf("player cancel before dispatch failed: status=%s err=%v", cancelled.Status, err)
	}
	var itemStatus string
	_ = db.QueryRow(`SELECT status FROM br_vault_items WHERE id = ?`, vids[3]).Scan(&itemStatus)
	if itemStatus != "KEPT" {
		t.Fatalf("expected vault item restored to KEPT after undispatched cancel, got %s", itemStatus)
	}

	// 9. P1-2 regression: verify 24h DEST_HASH velocity event was reattributed to usdtAcc2 after change-dest!
	var oldDestActive, newDestActive int64
	_ = db.QueryRow(`SELECT COUNT(1) FROM br_payout_velocity_events WHERE order_id = ? AND lock_scope = 'DEST_HASH' AND subject_key = ? AND status = 'ACTIVE'`, ordSplit.ID, usdtAcc1.DestHMAC).Scan(&oldDestActive)
	_ = db.QueryRow(`SELECT COUNT(1) FROM br_payout_velocity_events WHERE order_id = ? AND lock_scope = 'DEST_HASH' AND subject_key = ? AND status = 'ACTIVE'`, ordSplit.ID, usdtAcc2.DestHMAC).Scan(&newDestActive)
	if oldDestActive != 0 || newDestActive != 1 {
		t.Fatalf("P1-2 regression: expected DEST_HASH velocity moved from old(%d) to new(%d)", oldDestActive, newDestActive)
	}

	// 10. P2-1 & P1-3 regression: Hold first-signed 2/2 order -> clears old 1st sign -> re-sign 2/2; and kill-switch blocks approval
	qHold, err := svc.CreateQuote(ctx, "TH", user1, "LP8001TEST", QuoteRequest{
		VaultItemIDs: []idgen.ID{vids[3]}, OverflowAccountID: fiatAcc2.ID,
	})
	if err != nil {
		t.Fatalf("quote hold test: %v", err)
	}
	ordHold, err := svc.CreateOrder(ctx, "TH", user1, "LP8001TEST", CreateOrderRequest{
		QuoteID: qHold.QuoteID, QuoteDigest: qHold.QuoteDigest,
	}, "idem-hold-test")
	if err != nil {
		t.Fatalf("create hold order: %v", err)
	}
	// Hold then first-sign -> hold again -> must cleanly clear old first sign and allow fresh 2/2 sign!
	if _, err := svc.AdminHold(ctx, opA, ordHold.ID, "check1", "req-h1"); err != nil {
		t.Fatalf("admin hold1: %v", err)
	}
	if _, err := svc.AdminApprove(ctx, opA, ordHold.ID, "req-h-sign1"); err != nil {
		t.Fatalf("admin first sign after hold: %v", err)
	}
	if _, err := svc.AdminHold(ctx, opA, ordHold.ID, "re-hold after 1st sign", "req-h2"); err != nil {
		t.Fatalf("admin hold after 1st sign: %v", err)
	}
	// Trip CASH_BUYBACK kill-switch -> AdminApprove MUST fail with ErrKillSwitchTripped (P1-3)
	_, _ = db.Exec(`UPDATE sys_kill_switches SET is_tripped = 1 WHERE site_code = 'GLOBAL' AND switch_key = 'CASH_BUYBACK'`)
	if _, err := svc.AdminApprove(ctx, opA, ordHold.ID, "req-ks"); !errors.Is(err, ErrKillSwitchTripped) {
		t.Fatalf("P1-3 regression: expected ErrKillSwitchTripped when CASH_BUYBACK tripped, got %v", err)
	}
	_, _ = db.Exec(`UPDATE sys_kill_switches SET is_tripped = 0 WHERE site_code = 'GLOBAL' AND switch_key = 'CASH_BUYBACK'`)
	// After un-tripping, fresh 2/2 re-signing must succeed (proving P2-1 dead-end is eliminated!)
	if _, err := svc.AdminApprove(ctx, opA, ordHold.ID, "req-h-resign1"); err != nil {
		t.Fatalf("P2-1 regression: re-signing 1st after hold failed: %v", err)
	}
	if ordHeldDone, err := svc.AdminSecondSign(ctx, opB, ordHold.ID, "req-h-resign2"); err != nil || ordHeldDone.Status != OrderSettling {
		t.Fatalf("P2-1 regression: 2nd sign after hold failed: status=%s err=%v", ordHeldDone.Status, err)
	}
}

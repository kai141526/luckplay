package shipping_test

import (
	"context"
	"database/sql"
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
	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/shipping"
	"luckplay-core-server/internal/modules/shipping/calculator"
	"luckplay-core-server/internal/modules/vaultdisp"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/deadline"
	"luckplay-core-server/internal/platform/idgen"
)

type stubConfig struct{}

func (stubConfig) GetActiveSite(_ context.Context, siteCode string) (shipping.SiteContext, error) {
	return shipping.SiteContext{
		SiteCode:        strings.ToUpper(siteCode),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
	}, nil
}

func (stubConfig) GetActiveTopupPolicy(_ context.Context, _ string, _ time.Time) (cashier.TopupPolicyConfig, bool, error) {
	return cashier.TopupPolicyConfig{
		Enabled:         true,
		QuoteTTLSeconds: 900,
		Channels: []cashier.TopupChannelConfig{
			{
				ChannelCode:    "TH_PROMPTPAY",
				Rail:           ledger.RailFiat,
				WireCurrency:   "THB",
				Enabled:        true,
				MinCreditMinor: 100,
				MaxCreditMinor: 50000000,
			},
		},
	}, true, nil
}

func (stubConfig) GetActiveFXRate(_ context.Context, _ string, _ time.Time) (cashier.FXSnapshot, bool, error) {
	return cashier.FXSnapshot{
		ID:            910001,
		Version:       1,
		BuyRateMicro:  34000000,
		SellRateMicro: 35000000,
	}, true, nil
}

type stubPayinHub struct {
	mu          sync.Mutex
	queryStatus string
}

func (h *stubPayinHub) CreatePayin(_ context.Context, req cashier.HubCreatePayinRequest) (cashier.HubCreatePayinResponse, error) {
	return cashier.HubCreatePayinResponse{
		ProviderCode:    "MOCK_PAYIN",
		ProviderOrderNo: "MOCKORD-" + req.AttemptNo,
		CashierURL:      "http://127.0.0.1:18711/mock/cashier/" + req.AttemptNo,
		ExpiresAtUTC:    req.PayExpiresAtUTC,
	}, nil
}

func (h *stubPayinHub) QueryPayin(_ context.Context, attemptNo string) (cashier.HubQueryPayinResponse, error) {
	h.mu.Lock()
	st := h.queryStatus
	h.mu.Unlock()
	if st == "" {
		st = "CLOSED_UNPAID"
	}
	return cashier.HubQueryPayinResponse{
		AttemptNo:       attemptNo,
		ProviderCode:    "MOCK_PAYIN",
		ProviderOrderNo: "MOCKORD-" + attemptNo,
		Status:          st,
		WireCurrency:    "THB",
		WireAmountMinor: 5500,
	}, nil
}

func openShippingTestDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL shipping tests")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := platformdb.ApplyUp(ctx, conn, migDir); err != nil {
		_ = conn.Close()
		t.Fatalf("ApplyUp: %v", err)
	}
	return conn, func() { _ = conn.Close() }
}

func seedShippingFixtures(t *testing.T, db *sql.DB, tag int64) (whID, userID, user2ID, skuID, drawID, seedID, poolID idgen.ID) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC()

	whID = idgen.ID(700000 + tag*100 + 1)
	userID = idgen.ID(700000 + tag*100 + 2)
	user2ID = idgen.ID(700000 + tag*100 + 3)
	ipID := idgen.ID(700000 + tag*100 + 4)
	skuID = idgen.ID(700000 + tag*100 + 5)
	packID := idgen.ID(700000 + tag*100 + 6)
	poolID = idgen.ID(700000 + tag*100 + 7)
	seedID = idgen.ID(700000 + tag*100 + 8)
	drawID = idgen.ID(700000 + tag*100 + 9)

	exec := func(q string, args ...any) {
		if _, err := db.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("seed failed:\n%s\nerr=%v", q, err)
		}
	}

	exec(`INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', JSON_ARRAY('th','en'), 'th', 'LOCAL_CURRENCY', 1, 'sys:test', 'sys:test')`)
	exec(`INSERT IGNORE INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, effective_at, create_by, update_by)
		VALUES (910001, 'TH', 'THB', 910001, 34000000, 35000000, ?, 'sys:test', 'sys:test')`, now)
	exec(`INSERT IGNORE INTO br_treasury_solvency (site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd, create_by, update_by)
		VALUES ('TH', 10000000000, 0, 'sys:test', 'sys:test')`)

	exec(`INSERT INTO bd_warehouses (id, warehouse_code, warehouse_name, country_code, iana_timezone, is_enabled, create_by, update_by)
		VALUES (?, ?, 'BKK Hub', 'TH', 'Asia/Bangkok', 1, 'sys:test', 'sys:test')`, whID, fmt.Sprintf("WH_S5_%d", tag))
	exec(`INSERT INTO cnf_site_warehouses (site_code, warehouse_id, is_default, is_enabled, create_by, update_by)
		VALUES ('TH', ?, 1, 1, 'sys:test', 'sys:test')`, whID)

	exec(`INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, create_by, update_by)
		VALUES (?, ?, 'TH', 'THB', 0, 1, 'sys:test', 'sys:test')`, userID, fmt.Sprintf("LPS5U1%d", tag))
	exec(`INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, create_by, update_by)
		VALUES (?, ?, 'TH', 'THB', 0, 1, 'sys:test', 'sys:test')`, user2ID, fmt.Sprintf("LPS5U2%d", tag))

	exec(`INSERT IGNORE INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, create_by, update_by)
		VALUES (?, ?, 'Pokemon', JSON_OBJECT('en','Pokemon'), 'sys:test', 'sys:test')`, ipID, fmt.Sprintf("PKM%d", tag))
	exec(`INSERT INTO bd_skus (id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, display_name, display_name_i18n, card_render_mode, grade_entity, grade_score, grade_label, shipping_billing_mode, slot_units, attributes_json, create_by, update_by)
		VALUES (?, ?, ?, 'TH', ?, ?, 'GRADED_CARD', 'FIXED', 'Pikachu PSA 10', JSON_OBJECT('en','Pikachu PSA 10'), 'AUTO_SLAB', 'PSA', 100, 'Standard', 'SLOT_BOX', 5, JSON_OBJECT(), 'sys:test', 'sys:test')`,
		skuID, fmt.Sprintf("SKU-S5-%d", tag), fmt.Sprintf("pub_s5_%d", tag), ipID, fmt.Sprintf("PKM%d", tag))
	exec(`INSERT INTO bd_packs (id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json, base_price_micro_usd, status, create_by, update_by)
		VALUES (?, ?, 'TH', ?, ?, 'VENDING', 'Test Pack', JSON_OBJECT('en','Test Pack'), 'FOIL_POUCH', 'TPL-001', '', JSON_OBJECT(), JSON_OBJECT(), 5000000, 'PUBLISHED', 'sys:test', 'sys:test')`,
		packID, fmt.Sprintf("PACK-S5-%d", tag), ipID, fmt.Sprintf("PKM%d", tag))
	exec(`INSERT INTO bd_pool_versions (id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd, margin_proof_json, tier_summary_json, create_by, update_by)
		VALUES (?, ?, 1, 'VENDING', ?, 'ACTIVE', 100000000, 4000000, JSON_OBJECT(), JSON_ARRAY(), 'sys:test', 'sys:test')`,
		poolID, packID, fmt.Sprintf("%064d", tag))
	exec(`INSERT INTO bd_user_fairness_seeds (id, user_id, site_code, server_seed_cipher, server_seed_hash, client_seed, next_nonce, status, create_by, update_by)
		VALUES (?, ?, 'TH', 0x010203, ?, 'cli', 10, 'ACTIVE', 'sys:test', 'sys:test')`,
		seedID, userID, fmt.Sprintf("%064x", tag+1000))
	exec(`INSERT INTO br_pack_draw_orders (id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name, pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity, currency, unit_price_minor, total_price_minor, total_price_micro_usd, paid_debit_minor, paid_debit_micro_usd, granted_lineage, server_seed_hash, client_seed, nonce_start, idempotency_key, create_by, update_by)
		VALUES (?, ?, 'TH', ?, ?, 'PACK', 'Test Pack', ?, 1, ?, ?, 1, 'THB', 10000, 10000, 285714, 10000, 285714, 'PAID', ?, 'cli', 0, ?, 'sys:test', 'sys:test')`,
		drawID, fmt.Sprintf("DRWS5%d", tag), userID, packID, poolID, fmt.Sprintf("%064d", tag), seedID, fmt.Sprintf("%064x", tag+1000), fmt.Sprintf("idem_drw_s5_%d", tag))

	return
}

func seedVaultItem(t *testing.T, db *sql.DB, id, userID, skuID, whID, drawID, poolID, seedID idgen.ID, nonce uint64, supplySource string, lineage string, unlocked int, shipDeadline time.Time, fmv int64) {
	t.Helper()
	holdsPhys, holdsQuota, qRev := 1, 0, 0
	if supplySource == "PREORDER_QUOTA" {
		holdsPhys, holdsQuota, qRev = 0, 1, 1
	}
	_, err := db.ExecContext(context.Background(), `
		INSERT INTO br_vault_items (
			id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
			sku_code, sku_name, ip_code, sku_type,
			source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
			supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
			status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
			currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
			compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd, item_snapshot_json,
			create_by, update_by
		) VALUES (?, ?, 'TH', ?, ?, ?, 'SKU-TEST', 'Pikachu PSA 10', 'PKM', 'GRADED_CARD',
			?, ?, ?, 'RARE', 12345, ?, ?, ?, ?, ?,
			'KEPT', ?, ?, ?, 0,
			'THB', ?, ?, ?, 257142, 0,
			JSON_OBJECT('shipping_billing_mode','SLOT_BOX','slot_units',5,'front_image_url','perm/card.webp'),
			'sys:test', 'sys:test')`,
		id, fmt.Sprintf("VLTS5%d", id), userID, skuID, whID,
		drawID, poolID, seedID, nonce, supplySource, qRev, holdsPhys, holdsQuota,
		lineage, unlocked, shipDeadline, fmv, fmv*90/100, fmv*93/100)
	if err != nil {
		t.Fatalf("seedVaultItem %d failed: %v", id, err)
	}
}

func TestS51ZonesOverlapLeadingZeroAndZeroPIIAddresses(t *testing.T) {
	db, cleanup := openShippingTestDB(t)
	defer cleanup()

	tag := time.Now().UnixNano() % 100000
	whID, userID, user2ID, _, _, _, _ := seedShippingFixtures(t, db, tag)
	gen, _ := idgen.NewGenerator(2)
	cryptoBox, err := shipping.NewCryptoBox("local", "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	svc := shipping.NewService(db, stubConfig{}, &stubPayinHub{}, vaultdisp.NewService(), cryptoBox, gen, nil)
	ctx := context.Background()

	boxFee := int64(4500)
	// 1. Overlapping ranges MUST fail
	_, err = svc.SaveShippingZones(ctx, "TH", shipping.SaveZonesRequest{
		WarehouseID: whID,
		Zones: []shipping.ZoneSaveItem{
			{ZoneCode: "Z_A", ZoneName: "Zone A", PostalStart: "10000", PostalEnd: "12999", BoxSlotCapacity: 15, CardBoxFeeMinor: &boxFee, InsuranceRateBps: 150, IsActive: true},
			{ZoneCode: "Z_B", ZoneName: "Zone B", PostalStart: "12000", PostalEnd: "15000", BoxSlotCapacity: 15, CardBoxFeeMinor: &boxFee, InsuranceRateBps: 150, IsActive: true},
		},
	}, "op:1")
	if !errors.Is(err, shipping.ErrPostalRangeOverlap) {
		t.Fatalf("expected ErrPostalRangeOverlap, got %v", err)
	}

	// 2. Leading-zero postal range + NULL sealed_piece_fee_minor preserved (NOT 0)
	zones, err := svc.SaveShippingZones(ctx, "TH", shipping.SaveZonesRequest{
		WarehouseID: whID,
		Zones: []shipping.ZoneSaveItem{
			{ZoneCode: "Z_LEAD", ZoneName: "Leading Zero", PostalStart: "01000", PostalEnd: "09999", BoxSlotCapacity: 15, CardBoxFeeMinor: &boxFee, SealedPieceFeeMinor: nil, InsuranceRateBps: 150, InsuranceMinMinor: 1000, IsActive: true},
		},
	}, "op:1")
	if err != nil {
		t.Fatalf("SaveShippingZones failed: %v", err)
	}
	if len(zones) != 1 || zones[0].PostalStart != "01000" || zones[0].SealedPieceFeeMinor != nil {
		t.Fatalf("expected preserved leading zero and NULL piece fee, got %+v", zones)
	}

	// 3. Zero-PII encrypted address book + owner decrypt + cross-user isolation
	created, err := svc.CreatePlayerAddress(ctx, "TH", userID, "U1", shipping.UpsertAddressInput{
		PostalCode: "01234",
		Label:      "Home",
		IsDefault:  true,
		Payload: shipping.AddressPayload{
			RecipientName: "Somchai SecretName",
			Phone:         "+66899998888",
			AddressLine1:  "999 Silom Confidential Road",
			City:          "Bangkok",
			StateProvince: "Bangkok",
			CountryCode:   "TH",
		},
	})
	if err != nil {
		t.Fatalf("CreatePlayerAddress failed: %v", err)
	}
	if !created.IsDefault || created.PostalCode != "01234" {
		t.Fatalf("unexpected created address: %+v", created)
	}

	// Verify DB row contains ZERO plaintext PII!
	var rawBlob []byte
	if err := db.QueryRowContext(ctx, `SELECT cipher_blob FROM bd_user_addresses WHERE id = ?`, created.ID).Scan(&rawBlob); err != nil {
		t.Fatal(err)
	}
	rawStr := string(rawBlob)
	for _, secret := range []string{"Somchai", "SecretName", "66899998888", "Confidential"} {
		if strings.Contains(rawStr, secret) {
			t.Fatalf("T0-6 VIOLATION: plaintext %q leaked in bd_user_addresses.cipher_blob!", secret)
		}
	}

	// Owner can decrypt & read
	list, err := svc.ListPlayerAddresses(ctx, "TH", userID)
	if err != nil || len(list) != 1 || list[0].Payload.RecipientName != "Somchai SecretName" {
		t.Fatalf("owner decrypt failed: err=%v list=%+v", err, list)
	}

	// Cross-user update MUST fail with ErrAddressNotFound
	_, err = svc.UpdatePlayerAddress(ctx, "TH", user2ID, created.ID, "U2", shipping.UpsertAddressInput{
		PostalCode: "01234",
		Label:      "Hijack",
		Payload:    created.Payload,
	})
	if !errors.Is(err, shipping.ErrAddressNotFound) {
		t.Fatalf("expected ErrAddressNotFound for cross-user update, got %v", err)
	}
}

func TestS53ParcelCheckoutZeroFeePaidTimeoutLateRefundAndConcurrency(t *testing.T) {
	db, cleanup := openShippingTestDB(t)
	defer cleanup()

	tag := (time.Now().UnixNano() % 100000) + 100000
	whID, userID, _, skuID, drawID, seedID, poolID := seedShippingFixtures(t, db, tag)
	gen, _ := idgen.NewGenerator(3)
	cryptoBox, _ := shipping.NewCryptoBox("local", "", "", "")
	hub := &stubPayinHub{queryStatus: "CLOSED_UNPAID"}

	now := time.Now().UTC().Truncate(time.Second)
	clk := func() time.Time { return now }
	svc := shipping.NewService(db, stubConfig{}, hub, vaultdisp.NewService(), cryptoBox, gen, clk)
	ctx := context.Background()

	// Configure two zones: 10000-12999 paid (฿45 box + ฿10 min ins), 20000-20999 zero-fee (฿0 box, 0 bps)
	paidBox, zeroBox := int64(4500), int64(0)
	zones, err := svc.SaveShippingZones(ctx, "TH", shipping.SaveZonesRequest{
		WarehouseID: whID,
		Zones: []shipping.ZoneSaveItem{
			{ZoneCode: "BKK_PAID", ZoneName: "BKK", PostalStart: "10000", PostalEnd: "12999", BoxSlotCapacity: 15, CardBoxFeeMinor: &paidBox, InsuranceRateBps: 150, InsuranceMinMinor: 1000, IsActive: true},
			{ZoneCode: "PROMO_FREE", ZoneName: "Promo Free", PostalStart: "20000", PostalEnd: "20999", BoxSlotCapacity: 15, CardBoxFeeMinor: &zeroBox, InsuranceRateBps: 0, InsuranceMinMinor: 0, IsActive: true},
		},
	}, "op:1")
	if err != nil {
		t.Fatal(err)
	}

	addrPaid, err := svc.CreatePlayerAddress(ctx, "TH", userID, "U1", shipping.UpsertAddressInput{
		PostalCode: "10110", Label: "BKK", IsDefault: true,
		Payload: shipping.AddressPayload{RecipientName: "P1", Phone: "+66811112222", AddressLine1: "1 Sukhumvit", City: "BKK", StateProvince: "BKK", CountryCode: "TH"},
	})
	if err != nil {
		t.Fatal(err)
	}
	addrFree, err := svc.CreatePlayerAddress(ctx, "TH", userID, "U1", shipping.UpsertAddressInput{
		PostalCode: "20110", Label: "Free",
		Payload: shipping.AddressPayload{RecipientName: "P1", Phone: "+66811112222", AddressLine1: "2 Chonburi", City: "Chonburi", StateProvince: "Chonburi", CountryCode: "TH"},
	})
	if err != nil {
		t.Fatal(err)
	}

	// Seed 4 vault items: 1 expired, 1 FREE_LOCKED un-unlocked, 1 for zero-fee, 1 for paid+timeout+late
	vExpired := idgen.ID(800000 + tag*10 + 1)
	vLocked := idgen.ID(800000 + tag*10 + 2)
	vZero := idgen.ID(800000 + tag*10 + 3)
	vPaid := idgen.ID(800000 + tag*10 + 4)

	seedVaultItem(t, db, vExpired, userID, skuID, whID, drawID, poolID, seedID, 1, "IN_VAULT", "PAID", 1, now.Add(-1*time.Hour), 10000)
	seedVaultItem(t, db, vLocked, userID, skuID, whID, drawID, poolID, seedID, 2, "IN_VAULT", "FREE_LOCKED", 0, now.Add(7*24*time.Hour), 10000)
	seedVaultItem(t, db, vZero, userID, skuID, whID, drawID, poolID, seedID, 3, "IN_VAULT", "PAID", 1, now.Add(7*24*time.Hour), 10000)
	origDeadline := now.Add(7 * 24 * time.Hour)
	seedVaultItem(t, db, vPaid, userID, skuID, whID, drawID, poolID, seedID, 4, "IN_VAULT", "PAID", 1, origDeadline, 10000)

	// 1. Expired & FREE_LOCKED items MUST be rejected
	if _, err := svc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{vExpired}, AddressID: addrPaid.ID}); !errors.Is(err, shipping.ErrVaultItemShipExpired) {
		t.Fatalf("expected ErrVaultItemShipExpired, got %v", err)
	}
	if _, err := svc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{vLocked}, AddressID: addrPaid.ID}); !errors.Is(err, shipping.ErrVaultItemLockedPromo) {
		t.Fatalf("expected ErrVaultItemLockedPromo, got %v", err)
	}

	// 2. 0-fee shipment bypasses payment attempt & enters UNREDEEMED directly
	qZero, err := svc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{vZero}, AddressID: addrFree.ID})
	if err != nil || qZero.PaymentKind != calculator.PaymentKindNotRequired || qZero.PayableFeeMinor != 0 {
		t.Fatalf("expected 0-fee quote, err=%v q=%+v", err, qZero)
	}
	resZero, err := svc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_zero_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs:        []idgen.ID{vZero},
		AddressID:           addrFree.ID,
		ExpectedQuoteDigest: qZero.QuoteDigest,
		ZeroFeeConfirmed:    true,
	})
	if err != nil {
		t.Fatalf("0-fee CreateParcel failed: %v", err)
	}
	if resZero.Parcel.Status != shipping.ParcelUnredeemed || resZero.Parcel.PaymentAttemptID != nil || resZero.Parcel.PayExpiresAt != nil {
		t.Fatalf("0-fee parcel should be UNREDEEMED with no payment attempt: %+v", resZero.Parcel)
	}

	// 3. Stale quote_digest after zone version bump MUST fail
	qPaid, err := svc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{vPaid}, AddressID: addrPaid.ID})
	if err != nil {
		t.Fatal(err)
	}
	// Bump BKK_PAID version with same price
	for _, z := range zones {
		if z.ZoneCode == "BKK_PAID" {
			_, err = svc.SaveShippingZones(ctx, "TH", shipping.SaveZonesRequest{
				WarehouseID: whID,
				Zones: []shipping.ZoneSaveItem{{
					ID: z.ID, ZoneCode: z.ZoneCode, ZoneName: z.ZoneName,
					PostalStart: z.PostalStart, PostalEnd: z.PostalEnd, BoxSlotCapacity: z.BoxSlotCapacity,
					CardBoxFeeMinor: z.CardBoxFeeMinor, InsuranceRateBps: z.InsuranceRateBps,
					InsuranceMinMinor: z.InsuranceMinMinor, ExpectedVersion: z.Version, IsActive: true,
				}},
			}, "op:1")
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := svc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_stale_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs:        []idgen.ID{vPaid},
		AddressID:           addrPaid.ID,
		ExpectedQuoteDigest: qPaid.QuoteDigest,
		ChannelCode:         "TH_PROMPTPAY",
	}); !errors.Is(err, shipping.ErrQuoteDigestMismatch) {
		t.Fatalf("expected ErrQuoteDigestMismatch after zone bump, got %v", err)
	}

	// 4. Fresh quote -> Paid parcel -> Concurrent double ship MUST fail -> 30m timeout reconcile -> Late payment refund
	qPaid2, err := svc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{vPaid}, AddressID: addrPaid.ID})
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errs := make([]error, 2)
	resps := make([]shipping.CreateParcelResponse, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			resps[idx], errs[idx] = svc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_conc_%d_%d", tag, idx), shipping.CreateParcelRequest{
				VaultItemIDs:        []idgen.ID{vPaid},
				AddressID:           addrPaid.ID,
				ExpectedQuoteDigest: qPaid2.QuoteDigest,
				ChannelCode:         "TH_PROMPTPAY",
			})
		}(i)
	}
	wg.Wait()
	okCnt := 0
	var createdPaid shipping.CreateParcelResponse
	for i := 0; i < 2; i++ {
		if errs[i] == nil {
			okCnt++
			createdPaid = resps[i]
		}
	}
	if okCnt != 1 {
		t.Fatalf("expected exactly 1 concurrent shipment to win, got okCnt=%d errs=%v", okCnt, errs)
	}

	// Advance clock 31 minutes -> ReconcileExpiredParcel queries provider (CLOSED_UNPAID) and releases vPaid back to KEPT without extending deadline
	now = now.Add(31 * time.Minute)
	reconciled, err := svc.ReconcileExpiredParcel(ctx, createdPaid.Parcel.ID, "sys:timeout")
	if err != nil {
		t.Fatalf("ReconcileExpiredParcel failed: %v", err)
	}
	if reconciled.Status != shipping.ParcelCancelledUnpaid {
		t.Fatalf("expected CANCELLED_UNPAID, got %s", reconciled.Status)
	}
	var vStatus string
	var gotDeadline time.Time
	if err := db.QueryRowContext(ctx, `SELECT status, ship_deadline_at FROM br_vault_items WHERE id = ?`, vPaid).Scan(&vStatus, &gotDeadline); err != nil {
		t.Fatal(err)
	}
	if vStatus != "KEPT" || !gotDeadline.UTC().Equal(origDeadline.UTC()) {
		t.Fatalf("expected KEPT with unchanged ship_deadline_at, got status=%s deadline=%s", vStatus, gotDeadline)
	}

	// Late payment callback arriving after expiry MUST mark LATE_PAID_REFUND_PENDING and NEVER ship
	outcome, err := svc.ProcessShippingPaymentCallback(ctx, cashier.PaymentAttempt{
		ID:        *createdPaid.Parcel.PaymentAttemptID,
		AttemptNo: createdPaid.AttemptNo,
		SiteCode:  "TH",
		UserID:    userID,
		Purpose:   cashier.PurposeShippingFee,
	}, cashier.PayinCallbackMessage{
		ProviderCode:    "MOCK_PAYIN",
		ProviderTxID:    fmt.Sprintf("TX_LATE_%d", tag),
		AttemptNo:       createdPaid.AttemptNo,
		SiteCode:        "TH",
		Rail:            "FIAT",
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: createdPaid.Parcel.PayableFeeMinor,
		Status:          "SUCCEEDED",
	}, now)
	if err != nil {
		t.Fatalf("late callback error: %v", err)
	}
	if outcome.FinalStatus != cashier.StatusLatePaidRefundPending {
		t.Fatalf("expected LATE_PAID_REFUND_PENDING, got %s", outcome.FinalStatus)
	}

	// 5. Security fail-closed in prod when secrets are empty (P0-5)
	if _, err := shipping.NewCryptoBox("prod", "", "", ""); err == nil {
		t.Fatalf("expected NewCryptoBox('prod', '', '', '') to fail closed")
	}

	// 6. Idempotency-Key reused with different item set MUST return ErrIdempotencyConflict (P2-1)
	if _, err := svc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_zero_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs:        []idgen.ID{vPaid},
		AddressID:           addrFree.ID,
		ExpectedQuoteDigest: qZero.QuoteDigest,
		ZeroFeeConfirmed:    true,
	}); !errors.Is(err, shipping.ErrIdempotencyConflict) {
		t.Fatalf("expected ErrIdempotencyConflict when reusing Idempotency-Key with different items, got %v", err)
	}

	// 7. SweepExpiredParcels releases unpaid expired parcel cleanly (P1-4)
	qPaid3, err := svc.QuoteShipping(ctx, "TH", userID, shipping.QuoteRequest{VaultItemIDs: []idgen.ID{vPaid}, AddressID: addrPaid.ID})
	if err != nil {
		t.Fatal(err)
	}
	resSweep, err := svc.CreateParcel(ctx, "TH", userID, "U1", fmt.Sprintf("idem_sweep_%d", tag), shipping.CreateParcelRequest{
		VaultItemIDs:        []idgen.ID{vPaid},
		AddressID:           addrPaid.ID,
		ExpectedQuoteDigest: qPaid3.QuoteDigest,
		ChannelCode:         "TH_PROMPTPAY",
	})
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(31 * time.Minute)
	// Drive the same provider reconciliation through a persisted lease.
	due := time.Now().UTC().Add(-time.Second).Truncate(time.Microsecond)
	if _, err = db.Exec("UPDATE br_shipment_parcels SET pay_expires_at=? WHERE id=?", due, resSweep.Parcel.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("UPDATE br_payment_attempts SET pay_expires_at=? WHERE id=?", due, *resSweep.Parcel.PaymentAttemptID); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("UPDATE sys_scheduled_tasks SET execute_at=?,status='PROCESSING',lease_token=41,locked_until=UTC_TIMESTAMP(6)+INTERVAL 1 MINUTE WHERE business_id=? AND task_type='SHIPPING_EXPIRE' AND status='PENDING'", due, resSweep.Parcel.ID); err != nil {
		t.Fatal(err)
	}
	task := deadline.Task{Kind: deadline.Shipping, Site: "TH", BusinessID: resSweep.Parcel.ID, At: due, Token: 41}
	if err = db.QueryRow("SELECT id,version FROM sys_scheduled_tasks WHERE business_id=? AND task_type='SHIPPING_EXPIRE'", resSweep.Parcel.ID).Scan(&task.ID, &task.Version); err != nil {
		t.Fatal(err)
	}
	hub.queryStatus = "UNKNOWN"
	if err = svc.ExpirePayment(ctx, task); err == nil {
		t.Fatal("inconclusive query released parcel")
	}
	hub.queryStatus = "CLOSED_UNPAID"
	if err = svc.ExpirePayment(ctx, task); err != nil {
		t.Fatal(err)
	}
	var rearmed int
	if err = db.QueryRow("SELECT COUNT(*) FROM sys_scheduled_tasks WHERE business_id=? AND task_type='SHIP_DEADLINE' AND status='PENDING' AND execute_at=?", vPaid, origDeadline).Scan(&rearmed); err != nil || rearmed != 1 {
		t.Fatal("original deadline not restored", err)
	}
	afterSweep, err := svc.GetParcelSummaryByID(ctx, userID, resSweep.Parcel.ID)
	if err != nil || afterSweep.Status != shipping.ParcelCancelledUnpaid {
		t.Fatalf("expected swept parcel CANCELLED_UNPAID, got %+v err=%v", afterSweep, err)
	}
}

func TestVaultDeadlineRepairAndReleaseOnce(t *testing.T) {
	db, cleanup := openShippingTestDB(t)
	defer cleanup()
	tag := time.Now().UnixNano()%100000 + 300000
	wh, user, _, sku, draw, seed, pool := seedShippingFixtures(t, db, tag)
	ctx := context.Background()
	gen, _ := idgen.NewGenerator(62)
	id, err := gen.NextID()
	if err != nil {
		t.Fatal(err)
	}
	due := time.Now().UTC().Add(-time.Second).Truncate(time.Microsecond)
	seedVaultItem(t, db, id, user, sku, wh, draw, pool, seed, 1, "IN_VAULT", "PAID", 1, due, 10000)
	if _, err = db.Exec("INSERT INTO br_inv_sku_supply_state (warehouse_id,sku_id,selected_source,active_quota_revision,latest_quota_revision) VALUES (?,?,'IN_VAULT',0,0)", wh, sku); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO br_inv_supply_ledger (warehouse_id,sku_id,physical_on_hand,unallocated,pool_allocated_available,order_pre_reserved,granted_shippable,locked_in_transfer_or_ship) VALUES (?,?,1,0,0,0,1,0)", wh, sku); err != nil {
		t.Fatal(err)
	}
	w := deadline.Worker{DB: db, Gen: gen}
	for i := 0; i < 2; i++ {
		if err = w.Repair(ctx); err != nil {
			t.Fatal(err)
		}
	}
	task := deadline.Task{Kind: deadline.Vault, Site: "TH", BusinessID: id, At: due, Token: 43}
	if err = db.QueryRow("SELECT id,version FROM sys_scheduled_tasks WHERE business_id=? AND task_type='SHIP_DEADLINE'", id).Scan(&task.ID, &task.Version); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("UPDATE sys_scheduled_tasks SET status='PROCESSING',lease_token=43,locked_until=UTC_TIMESTAMP(6)+INTERVAL 1 MINUTE WHERE id=?", task.ID); err != nil {
		t.Fatal(err)
	}
	h := vaultdisp.NewService().ExpiryHandler(db)
	// A late backfill can race the initial cancellation. The same deadline must
	// remain reusable after a rejected cashout or an unpaid parcel.
	for _, locked := range []string{"CASHOUT_LOCKED", "SHIP_PAYMENT_PENDING"} {
		if _, err = db.Exec("UPDATE br_vault_items SET status=? WHERE id=?", locked, id); err != nil {
			t.Fatal(err)
		}
		if err = h(ctx, task); err != nil {
			t.Fatal(err)
		}
		tx, e := db.Begin()
		if e != nil {
			t.Fatal(e)
		}
		defer tx.Rollback()
		if _, e = tx.Exec("UPDATE br_vault_items SET status='KEPT' WHERE id=?", id); e != nil {
			t.Fatal(e)
		}
		if e = deadline.Schedule(ctx, tx, gen, deadline.Vault, "TH", id, due, deadline.Actor); e != nil {
			t.Fatal(e)
		}
		if e = tx.Commit(); e != nil {
			t.Fatal(e)
		}
		if err = db.QueryRow("SELECT version FROM sys_scheduled_tasks WHERE id=? AND status='PENDING'", task.ID).Scan(&task.Version); err != nil {
			t.Fatal("rearm", locked, err)
		}
		if _, err = db.Exec("UPDATE sys_scheduled_tasks SET status='PROCESSING',lease_token=43,locked_until=UTC_TIMESTAMP(6)+INTERVAL 1 MINUTE WHERE id=?", task.ID); err != nil {
			t.Fatal(err)
		}
	}
	stale := task
	stale.Token++
	if err = h(ctx, stale); !errors.Is(err, deadline.ErrStale) {
		t.Fatal("lost lease", err)
	}
	if err = h(ctx, task); err != nil {
		t.Fatal(err)
	}
	if err = h(ctx, task); !errors.Is(err, deadline.ErrStale) {
		t.Fatal("duplicate", err)
	}
	var count int
	if err = db.QueryRow("SELECT COUNT(*) FROM br_inv_supply_ledger l JOIN br_vault_items i ON i.warehouse_id=l.warehouse_id AND i.sku_id=l.sku_id WHERE i.id=? AND i.status='KEPT' AND i.ship_expired=1 AND l.granted_shippable=0 AND l.pool_allocated_available=1", id).Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
}

package referral_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/marketing"
	"luckplay-core-server/internal/modules/referral"
	"luckplay-core-server/internal/modules/siteconfig"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestReferralMathAndMonthBounds(t *testing.T) {
	if got := referral.ComputeRebateMinor(100000, 200); got != 2000 {
		t.Fatalf("expected 2000, got %d", got)
	}
	if got := referral.ComputeRebateMinor(12345, 250); got != 308 {
		t.Fatalf("expected 308, got %d", got)
	}
	if got := referral.MaskAnonymousName("LP12345678", "BadName", true); got != "Player #5678" {
		t.Fatalf("expected Player #5678, got %s", got)
	}
	if got := referral.MaskAnonymousName("LP12345678", "GoodName", false); got != "GoodName" {
		t.Fatalf("expected GoodName, got %s", got)
	}

	// 2026-06-30 16:30 UTC is 2026-06-30 23:30 Bangkok (2026-06), but 2026-07-01 00:30 KL (2026-07)
	utcT := time.Date(2026, 6, 30, 16, 30, 0, 0, time.UTC)
	mkTH, _, _, err := referral.SiteMonthBounds(utcT, "Asia/Bangkok")
	if err != nil || mkTH != "2026-06" {
		t.Fatalf("TH month mismatch: %s err=%v", mkTH, err)
	}
	mkMY, _, _, err := referral.SiteMonthBounds(utcT, "Asia/Kuala_Lumpur")
	if err != nil || mkMY != "2026-07" {
		t.Fatalf("MY month mismatch: %s err=%v", mkMY, err)
	}
}

func TestMySQLReferralBindingGuardsAndConcurrentMonthlyCap(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL referral test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = db.Close() }()

	ctx := context.Background()
	if _, err := platformdb.ApplyUp(ctx, db, filepath.Join("..", "..", "..", "migrations")); err != nil {
		t.Fatalf("ApplyUp: %v", err)
	}

	now := time.Date(2026, 6, 15, 5, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(37)
	clock := func() time.Time { return now }

	authRepo := adminauth.NewMySQLRepository(db)
	siteRepo := siteconfig.NewMySQLRepository(db)
	fxRepo := fxrates.NewMySQLRepository(db, true)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	siteSvc := siteconfig.NewService(siteRepo, gen, adminSvc, clock)
	fxSvc := fxrates.NewService(fxRepo, siteSvc, adminSvc, gen, clock)
	mktSvc := marketing.NewService(db, gen, siteSvc, siteRepo, fxSvc, adminSvc, "ref-test-hmac-key-32-bytes-min!!", true, clock)
	refSvc := referral.NewService(db, gen, siteRepo, fxSvc, adminSvc, mktSvc, clock)

	_, _ = db.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by, created_at, updated_at)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', JSON_ARRAY('th','en','zh-Hans','zh-Hant'), 'th', 'LOCAL_CURRENCY', 1, 'test', 'test', ?, ?)`, now, now)
	fxID, _ := gen.NextID()
	_, _ = db.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, effective_at, create_by, update_by, created_at, updated_at)
		VALUES (?, 'TH', 'THB', ?, 34000000, 35000000, ?, 'test', 'test', ?, ?)`, fxID, uint64(fxID)%1000000000, now.Add(-time.Hour), now, now)

	makerID, _ := gen.NextID()
	checkerID, _ := gen.NextID()
	_, _ = db.ExecContext(ctx, `
		INSERT INTO sys_operators (id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'M', 'h', 'ACTIVE', 0, JSON_ARRAY('TH'), 'zh-Hans', 0, 'test', 'test', ?, ?),
		       (?, ?, 'C', 'h', 'ACTIVE', 0, JSON_ARRAY('TH'), 'zh-Hans', 0, 'test', 'test', ?, ?)`,
		makerID, fmt.Sprintf("ref_m_%d", makerID), now, now, checkerID, fmt.Sprintf("ref_c_%d", checkerID), now, now)
	maker := adminauth.Operator{ID: makerID, Username: "m", AllowedSites: []string{"TH"}}
	checker := adminauth.Operator{ID: checkerID, Username: "c", AllowedSites: []string{"TH"}}

	poolCode := fmt.Sprintf("MKT_REF_%d", time.Now().UnixNano()%1000000)
	if _, err := mktSvc.CreateEscrowPool(ctx, maker, "TH", poolCode, "r1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fr, _ := mktSvc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 50_000_000, Note: "ref"}, "r2")
	if _, err := mktSvc.ApproveFundPool(ctx, checker, fr.ApprovalID, "r3"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	// Configure C2C referral: 2% (200 bps), monthly_friend_cap=1, monthly_rebate_cap_minor=2000 (฿20.00)
	if _, err := refSvc.UpsertAdminConfig(ctx, maker, referral.UpsertConfigRequest{
		SiteCode:              "TH",
		IsEnabled:             true,
		RebateBps:             200,
		MonthlyFriendCap:      1,
		MonthlyRebateCapMinor: 2000,
		EscrowPoolCode:        poolCode,
	}, "r4"); err != nil {
		t.Fatalf("UpsertAdminConfig: %v", err)
	}

	seedUser := func(createdAt time.Time, firstDep int) (idgen.ID, string) {
		id, _ := gen.NextID()
		pub := fmt.Sprintf("LPR%d", uint64(id)%10000000)
		_, err := db.ExecContext(ctx, `
			INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, is_delete, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, 'TH', 'THB', 0, ?, 0, 'test', 'test', ?, ?)`, id, pub, firstDep, createdAt, createdAt)
		if err != nil {
			t.Fatalf("seed user: %v", err)
		}
		return id, pub
	}

	inviterID, inviterPub := seedUser(now.Add(-2*time.Hour), 1)
	inviterCode, err := refSvc.GetOrCreateMyCode(ctx, "TH", inviterID, inviterPub)
	if err != nil {
		t.Fatalf("GetOrCreateMyCode: %v", err)
	}

	// Guard 1: Self-referral rejected
	if _, err := refSvc.BindReferralCode(ctx, "TH", inviterID, inviterPub, inviterCode); !errors.Is(err, referral.ErrSelfReferral) {
		t.Fatalf("expected ErrSelfReferral, got %v", err)
	}
	// Guard 2: >5 minute bind window rejected
	oldUserID, oldUserPub := seedUser(now.Add(-10*time.Minute), 0)
	if _, err := refSvc.BindReferralCode(ctx, "TH", oldUserID, oldUserPub, inviterCode); !errors.Is(err, referral.ErrBindWindowExpired) {
		t.Fatalf("expected ErrBindWindowExpired, got %v", err)
	}
	// Guard 3: After first deposit rejected
	fdUserID, fdUserPub := seedUser(now.Add(-1*time.Minute), 1)
	if _, err := refSvc.BindReferralCode(ctx, "TH", fdUserID, fdUserPub, inviterCode); !errors.Is(err, referral.ErrFirstDepositDone) {
		t.Fatalf("expected ErrFirstDepositDone, got %v", err)
	}

	// Bind two fresh friends (within 2 minutes, no first deposit yet)
	f1ID, f1Pub := seedUser(now.Add(-2*time.Minute), 0)
	f2ID, f2Pub := seedUser(now.Add(-2*time.Minute), 0)
	if _, err := refSvc.BindReferralCode(ctx, "TH", f1ID, f1Pub, inviterCode); err != nil {
		t.Fatalf("bind f1: %v", err)
	}
	if _, err := refSvc.BindReferralCode(ctx, "TH", f2ID, f2Pub, inviterCode); err != nil {
		t.Fatalf("bind f2: %v", err)
	}
	// Guard 4: Mutual referral rejected
	f1Code, _ := refSvc.GetOrCreateMyCode(ctx, "TH", f1ID, f1Pub)
	inv2, inv2Pub := seedUser(now.Add(-1*time.Minute), 0)
	inv2Code, _ := refSvc.GetOrCreateMyCode(ctx, "TH", inv2, inv2Pub)
	f3ID, f3Pub := seedUser(now.Add(-1*time.Minute), 0)
	_, _ = refSvc.BindReferralCode(ctx, "TH", f3ID, f3Pub, inv2Code)
	f3Code, _ := refSvc.GetOrCreateMyCode(ctx, "TH", f3ID, f3Pub)
	if _, err := refSvc.BindReferralCode(ctx, "TH", inv2, inv2Pub, f3Code); !errors.Is(err, referral.ErrMutualReferral) {
		t.Fatalf("expected ErrMutualReferral, got %v", err)
	}
	_ = f1Code

	// Seed paid top-ups & paid pack draws for f1 (200000 minor) and f2 (200000 minor).
	// Because monthly_friend_cap=1 and monthly_rebate_cap_minor=2000, inviter can claim AT MOST 2000 minor total!
	seedSpend := func(uid idgen.ID, amt int64) {
		attID, _ := gen.NextID()
		_, err := db.ExecContext(ctx, `
			INSERT INTO br_payment_attempts (id, attempt_no, site_code, user_id, purpose, rail, channel_code, provider_code, provider_order_no, provider_tx_id, idempotency_key, wire_currency, wire_amount_minor, credit_currency, credit_amount_minor, frozen_micro_usd, fee_minor, status, cashier_url, pay_expires_at, paid_at, settled_at, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, 'TH', ?, 'TOPUP', 'FIAT', 'TH_PROMPTPAY', 'MOCK', 'ORD', ?, ?, 'THB', ?, 'THB', ?, 5000000, 0, 'SETTLED', '', ?, ?, ?, 'test', 'test', ?, ?)`,
			attID, fmt.Sprintf("ATT%d", attID), uid, fmt.Sprintf("TX%d", attID), fmt.Sprintf("idem-%d", attID), amt, amt, now, now, now, now, now)
		if err != nil {
			t.Fatalf("seed topup: %v", err)
		}
		// Seed minimal pack & pool & fairness seed for FK on br_pack_draw_orders
		ipID, _ := gen.NextID()
		packID, _ := gen.NextID()
		poolID, _ := gen.NextID()
		seedID, _ := gen.NextID()
		drwID, _ := gen.NextID()
		_, _ = db.ExecContext(ctx, `INSERT IGNORE INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, create_by, update_by) VALUES (?, ?, 'PKM', JSON_OBJECT('en','PKM'), 'test', 'test')`, ipID, fmt.Sprintf("IP%d", uint64(ipID)%100000))
		_, _ = db.ExecContext(ctx, `INSERT INTO bd_packs (id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json, base_price_micro_usd, status, create_by, update_by) VALUES (?, ?, 'TH', ?, 'PKM', 'VENDING', 'P', JSON_OBJECT('en','P'), 'FOIL_POUCH', 'T1', '', JSON_OBJECT(), JSON_OBJECT(), 1000000, 'PUBLISHED', 'test', 'test')`, packID, fmt.Sprintf("PK%d", packID), ipID)
		_, _ = db.ExecContext(ctx, `INSERT INTO bd_pool_versions (id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd, margin_proof_json, tier_summary_json, create_by, update_by) VALUES (?, ?, 1, 'VENDING', ?, 'ACTIVE', 100000000, 500000, JSON_OBJECT(), JSON_ARRAY(), 'test', 'test')`, poolID, packID, fmt.Sprintf("%064d", uint64(poolID)%1000000))
		_, _ = db.ExecContext(ctx, `INSERT INTO bd_user_fairness_seeds (id, user_id, site_code, server_seed_cipher, server_seed_hash, client_seed, next_nonce, status, create_by, update_by) VALUES (?, ?, 'TH', 0x01, ?, 'cli', 1, 'ACTIVE', 'test', 'test')`, seedID, uid, fmt.Sprintf("%064x", uint64(seedID)))
		_, err = db.ExecContext(ctx, `
			INSERT INTO br_pack_draw_orders (id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name, pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity, currency, unit_price_minor, total_price_minor, total_price_micro_usd, paid_debit_minor, paid_debit_micro_usd, granted_lineage, server_seed_hash, client_seed, nonce_start, idempotency_key, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, 'TH', ?, ?, 'PK', 'P', ?, 1, ?, ?, 1, 'THB', ?, ?, 5000000, ?, 5000000, 'PAID', ?, 'cli', 0, ?, 'test', 'test', ?, ?)`,
			drwID, fmt.Sprintf("DRW%d", drwID), uid, packID, poolID, fmt.Sprintf("%064d", uint64(poolID)%1000000), seedID, amt, amt, amt, fmt.Sprintf("%064x", uint64(seedID)), fmt.Sprintf("didem-%d", drwID), now, now)
		if err != nil {
			t.Fatalf("seed draw: %v", err)
		}
	}
	seedSpend(f1ID, 200000)
	seedSpend(f2ID, 200000)

	// 6 concurrent ClaimMyRebates -> exactly 1 succeeds, total credited == 2000 (strictly capped), 0 deadlocks!
	var wins int32
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			res, cerr := refSvc.ClaimMyRebates(ctx, "TH", inviterID, inviterPub)
			if cerr == nil {
				atomic.AddInt32(&wins, 1)
				if res.ClaimedMinor != 2000 || res.CreditBucket != "FREE" {
					t.Errorf("unexpected claim result: %+v", res)
				}
			}
		}()
	}
	close(start)
	wg.Wait()
	if wins != 1 {
		t.Fatalf("expected exactly 1 concurrent claim win, got %d", wins)
	}

	var freeBal, paidBal int64
	_ = db.QueryRowContext(ctx, `SELECT free_balance_minor, paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, inviterID).Scan(&freeBal, &paidBal)
	if freeBal != 2000 || paidBal != 0 {
		t.Fatalf("expected free=2000 paid=0, got free=%d paid=%d", freeBal, paidBal)
	}
}

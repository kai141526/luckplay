package marketing_test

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
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/marketing"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/modules/siteconfig"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func openMarketingTestEnv(t *testing.T, now time.Time) (*sql.DB, *marketing.Service, *idgen.Generator, adminauth.Operator, adminauth.Operator, func()) {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL marketing integration tests")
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

	gen, err := idgen.NewGenerator(31)
	if err != nil {
		_ = conn.Close()
		t.Fatalf("idgen: %v", err)
	}
	clock := func() time.Time { return now }

	authRepo := adminauth.NewMySQLRepository(conn)
	siteRepo := siteconfig.NewMySQLRepository(conn)
	fxRepo := fxrates.NewMySQLRepository(conn, true)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	siteSvc := siteconfig.NewService(siteRepo, gen, adminSvc, clock)
	fxSvc := fxrates.NewService(fxRepo, siteSvc, adminSvc, gen, clock)

	// Ensure TH site & active FX rate exist (matching exact 0001_s1_1_sys_and_cnf schema)
	if _, err := conn.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by, created_at, updated_at)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', JSON_ARRAY('th','en','zh-Hans','zh-Hant'), 'th', 'LOCAL_CURRENCY', 1, 'test', 'test', ?, ?)`,
		now, now); err != nil {
		t.Fatalf("seed cnf_sites: %v", err)
	}
	fxID, _ := gen.NextID()
	_, _ = conn.ExecContext(ctx, `
		INSERT IGNORE INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, effective_at, create_by, update_by, created_at, updated_at)
		VALUES (?, 'TH', 'THB', ?, 34000000, 35000000, ?, 'test', 'test', ?, ?)`,
		fxID, uint64(fxID)%1000000000, now.Add(-time.Hour), now, now)

	// Seed two distinct admin operators in sys_operators
	makerID, _ := gen.NextID()
	checkerID, _ := gen.NextID()
	if _, err := conn.ExecContext(ctx, `
		INSERT INTO sys_operators (id, username, display_name, password_hash, status, is_super_admin, allowed_sites_json, preferred_locale, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'Maker', 'hash', 'ACTIVE', 0, JSON_ARRAY('TH'), 'zh-Hans', 0, 'test', 'test', ?, ?),
		       (?, ?, 'Checker', 'hash', 'ACTIVE', 0, JSON_ARRAY('TH'), 'zh-Hans', 0, 'test', 'test', ?, ?)`,
		makerID, fmt.Sprintf("mkt_maker_%d", makerID), now, now,
		checkerID, fmt.Sprintf("mkt_checker_%d", checkerID), now, now); err != nil {
		t.Fatalf("seed sys_operators: %v", err)
	}

	maker := adminauth.Operator{ID: makerID, Username: "maker", AllowedSites: []string{"TH"}}
	checker := adminauth.Operator{ID: checkerID, Username: "checker", AllowedSites: []string{"TH"}}
	svc := marketing.NewService(conn, gen, siteSvc, siteRepo, fxSvc, adminSvc, "test-mkt-hmac-key-32-bytes-minimum", true, clock)

	return conn, svc, gen, maker, checker, func() { _ = conn.Close() }
}

func seedTestUser(t *testing.T, db *sql.DB, gen *idgen.Generator, now time.Time, firstDep, frozen bool) (idgen.ID, string) {
	t.Helper()
	uid, err := gen.NextID()
	if err != nil {
		t.Fatalf("nextID: %v", err)
	}
	pub := fmt.Sprintf("LP%d", int64(uid)%100000000)
	fd, fz := 0, 0
	if firstDep {
		fd = 1
	}
	if frozen {
		fz = 1
	}
	ctx := context.Background()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'TH', 'THB', ?, ?, 0, 'test', 'test', ?, ?)`,
		uid, pub, fz, fd, now, now); err != nil {
		t.Fatalf("insert bd_users: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd, fresh_paid_remaining_minor, version, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, 'TH', 'THB', 0, 0, 0, 0, 0, 0, 0, 1, 0, 'test', 'test', ?, ?)`,
		uid, now, now); err != nil {
		t.Fatalf("insert br_wallet_accounts: %v", err)
	}
	return uid, pub
}

func TestMySQLMarketingEscrowRedeemConcurrencyAndConservation(t *testing.T) {
	now := time.Date(2026, 6, 10, 5, 0, 0, 0, time.UTC) // Wednesday 12:00 Bangkok
	db, svc, gen, maker, checker, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	ctx := context.Background()

	poolCode := fmt.Sprintf("MKT_TEST_%d", time.Now().UnixNano()%1000000)
	if _, err := svc.CreateEscrowPool(ctx, maker, "TH", poolCode, "req-1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fundReq, err := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{
		SiteCode:    "TH",
		PoolCode:    poolCode,
		AddMicroUSD: 10_000_000, // $10
		Note:        "test fund",
	}, "req-2")
	if err != nil {
		t.Fatalf("RequestFundPool: %v", err)
	}
	// Maker == Checker MUST fail
	if _, err := svc.ApproveFundPool(ctx, maker, fundReq.ApprovalID, "req-3"); !errors.Is(err, marketing.ErrApprovalDistinctRequired) {
		t.Fatalf("expected ErrApprovalDistinctRequired, got %v", err)
	}
	if _, err := svc.ApproveFundPool(ctx, checker, fundReq.ApprovalID, "req-4"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	// Create redeem code: max_uses=3, reward=3500 minor (~$1 each)
	plainCode := fmt.Sprintf("LP%d", time.Now().UnixNano()%1000000)
	_, err = svc.CreateRedeemCode(ctx, maker, marketing.CreateRedeemCodeRequest{
		SiteCode:       "TH",
		PlainCode:      plainCode,
		CampaignLabel:  "Concurrency Code",
		RewardMinor:    3500,
		MaxUses:        3,
		EscrowPoolCode: poolCode,
		StartsAtUTC:    now.Add(-time.Minute),
		ExpiresAtUTC:   now.Add(24 * time.Hour),
	}, "req-5")
	if err != nil {
		t.Fatalf("CreateRedeemCode: %v", err)
	}

	// Frozen user MUST be rejected
	frozenID, frozenPub := seedTestUser(t, db, gen, now, true, true)
	if _, err := svc.RedeemCode(ctx, "TH", frozenID, frozenPub, plainCode); !errors.Is(err, marketing.ErrAccountFrozen) {
		t.Fatalf("expected ErrAccountFrozen, got %v", err)
	}

	// 8 concurrent users racing for max_uses=3 (half first_deposit=true -> FREE, half false -> FREE_LOCKED)
	type uPair struct {
		id       idgen.ID
		pub      string
		firstDep bool
	}
	users := make([]uPair, 8)
	for i := 0; i < 8; i++ {
		fd := i%2 == 0
		id, pub := seedTestUser(t, db, gen, now, fd, false)
		users[i] = uPair{id: id, pub: pub, firstDep: fd}
	}

	var wins int32
	var wg sync.WaitGroup
	for _, u := range users {
		wg.Add(1)
		go func(up uPair) {
			defer wg.Done()
			res, rerr := svc.RedeemCode(ctx, "TH", up.id, up.pub, plainCode)
			if rerr == nil {
				atomic.AddInt32(&wins, 1)
				wantBucket := "FREE_LOCKED"
				if up.firstDep {
					wantBucket = "FREE"
				}
				if res.CreditBucket != wantBucket {
					t.Errorf("user %s bucket=%s want %s", up.pub, res.CreditBucket, wantBucket)
				}
			}
		}(u)
	}
	wg.Wait()
	if wins != 3 {
		t.Fatalf("expected exactly 3 redeem wins, got %d", wins)
	}

	// Verify escrow conservation & zero paid/fresh_paid pollution
	var budget, reserved, consumed int64
	if err := db.QueryRowContext(ctx, `SELECT budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd FROM br_treasury_escrow_pools WHERE pool_code = ?`, poolCode).
		Scan(&budget, &reserved, &consumed); err != nil {
		t.Fatalf("read pool: %v", err)
	}
	if reserved+consumed > budget || consumed != 3_000_000 {
		t.Fatalf("escrow conservation violated: budget=%d reserved=%d consumed=%d", budget, reserved, consumed)
	}
}

func TestMySQLShortageVoucherReturnAndIdempotentReissue7D(t *testing.T) {
	now := time.Date(2026, 6, 10, 5, 0, 0, 0, time.UTC)
	db, svc, gen, maker, checker, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	ctx := context.Background()

	poolCode := fmt.Sprintf("MKT_SHP_%d", time.Now().UnixNano()%1000000)
	if _, err := svc.CreateEscrowPool(ctx, maker, "TH", poolCode, "r1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fr, err := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 20_000_000, Note: "ship"}, "r2")
	if err != nil {
		t.Fatalf("RequestFundPool: %v", err)
	}
	if _, err := svc.ApproveFundPool(ctx, checker, fr.ApprovalID, "r3"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	userID, _ := seedTestUser(t, db, gen, now, true, false)

	// Issue a SHIPPING_1BOX_FREE voucher via 2/2 admin grant
	ag, err := svc.CreateAdminGrant(ctx, maker, marketing.CreateAdminGrantRequest{
		SiteCode:          "TH",
		TicketNo:          fmt.Sprintf("TKT-%d", time.Now().UnixNano()%1000000),
		GrantType:         marketing.AdminGrantTypeVoucher,
		TargetUserID:      userID,
		VoucherType:       marketing.VoucherTypeShipping1BoxFree,
		VoucherTitle:      "1-Box Free",
		BenefitSpecJSON:   json.RawMessage(`{"waive_boxes":1,"max_discount_minor":0}`),
		ExpireDays:        10,
		GuaranteeMicroUSD: 5_000_000,
		EscrowPoolCode:    poolCode,
		Reason:            "shortage test",
	}, "r4")
	if err != nil {
		t.Fatalf("CreateAdminGrant: %v", err)
	}
	agDone, err := svc.ApproveAdminGrant(ctx, checker, ag.ID, "r5")
	if err != nil || agDone.ExecutedVoucherID == nil {
		t.Fatalf("ApproveAdminGrant: err=%v res=%+v", err, agDone)
	}
	vid := *agDone.ExecutedVoucherID

	// Consume immediately on a 0-fee parcel
	parcelID, _ := gen.NextID()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	if err := svc.LockOrConsumeShippingVoucherTx(ctx, tx, "TH", userID, vid, parcelID, 1, 5000, 1_500_000, true, "test", now); err != nil {
		_ = tx.Rollback()
		t.Fatalf("LockOrConsumeShippingVoucherTx: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}

	// Simulate voucher already expired before shortage -> HandleShortageVoucherTx must REISSUE_7D idempotently
	_, _ = db.ExecContext(ctx, `UPDATE mkt_user_vouchers SET expires_at = ? WHERE id = ?`, now.Add(-time.Hour), vid)

	payableID, _ := gen.NextID()
	tx2, _ := db.BeginTx(ctx, nil)
	act1, reissuedID, err := svc.HandleShortageVoucherTx(ctx, tx2, "TH", userID, vid, parcelID, payableID, "sys:shortage", now)
	if err != nil {
		_ = tx2.Rollback()
		t.Fatalf("HandleShortageVoucherTx #1: %v", err)
	}
	_ = tx2.Commit()
	if act1 != "REISSUE_7D" || reissuedID == nil {
		t.Fatalf("expected REISSUE_7D, got action=%s reissued=%v", act1, reissuedID)
	}

	// Second trigger MUST be idempotent NONE (no double reissue!)
	tx3, _ := db.BeginTx(ctx, nil)
	act2, _, err := svc.HandleShortageVoucherTx(ctx, tx3, "TH", userID, vid, parcelID, payableID, "sys:shortage", now)
	if err != nil {
		_ = tx3.Rollback()
		t.Fatalf("HandleShortageVoucherTx #2: %v", err)
	}
	_ = tx3.Commit()
	if act2 != "NONE" {
		t.Fatalf("expected NONE on second trigger, got %s", act2)
	}
}

func TestMySQLWeeklyCheckinAndVoucherVoidEscrowRelease(t *testing.T) {
	now := time.Date(2026, 6, 10, 5, 0, 0, 0, time.UTC) // Wed 2026-06-10 12:00 Bangkok (week 2026-06-08, day 3)
	db, svc, gen, maker, checker, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	ctx := context.Background()

	poolCode := fmt.Sprintf("MKT_WK_%d", time.Now().UnixNano()%1000000)
	if _, err := svc.CreateEscrowPool(ctx, maker, "TH", poolCode, "r1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fr, _ := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 30_000_000, Note: "wk"}, "r2")
	if _, err := svc.ApproveFundPool(ctx, checker, fr.ApprovalID, "r3"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	days := make([]marketing.WeeklyDayConfig, 7)
	for i := 0; i < 7; i++ {
		days[i] = marketing.WeeklyDayConfig{
			DayNo:       i + 1,
			RewardType:  marketing.WeeklyRewardCredits,
			AmountMinor: 3500,
		}
	}
	// Clean any prior test run rows for this isolated future week so -count=3 is repeatable
	_, _ = db.ExecContext(ctx, `DELETE FROM mkt_weekly_login_claims WHERE site_code = 'TH' AND week_start_date = '2026-06-08'`)
	_, _ = db.ExecContext(ctx, `DELETE FROM mkt_weekly_login_weeks WHERE site_code = 'TH' AND week_start_date = '2026-06-08'`)
	if _, err := svc.UpsertWeeklyWeek(ctx, maker, marketing.UpsertWeeklyWeekRequest{
		SiteCode:       "TH",
		WeekStartDate:  "2026-06-08",
		MinTopupMinor:  0, // free week
		EscrowPoolCode: poolCode,
		Days:           days,
		Status:         "ACTIVE",
	}, "r4"); err != nil {
		t.Fatalf("UpsertWeeklyWeek: %v", err)
	}

	userID, pub := seedTestUser(t, db, gen, now, false, false)

	// Stale day must return ErrWeeklyDayChanged (409 DAY_CHANGED)
	if _, err := svc.ClaimWeeklyCheckin(ctx, marketing.ClaimWeeklyCheckinInput{
		UserID:             userID,
		UserPublicUID:      pub,
		SiteCode:           "TH",
		ExpectedWeekStart:  "2026-06-08",
		ExpectedDayNo:      2,
		ExpectedRewardType: marketing.WeeklyRewardCredits,
	}); !errors.Is(err, marketing.ErrWeeklyDayChanged) {
		t.Fatalf("expected ErrWeeklyDayChanged, got %v", err)
	}

	// Concurrent double-claim on day 3 -> exactly 1 win, routed to FREE_LOCKED (first_deposit=0)
	var wins int32
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			cl, cerr := svc.ClaimWeeklyCheckin(ctx, marketing.ClaimWeeklyCheckinInput{
				UserID:             userID,
				UserPublicUID:      pub,
				SiteCode:           "TH",
				ExpectedWeekStart:  "2026-06-08",
				ExpectedDayNo:      3,
				ExpectedRewardType: marketing.WeeklyRewardCredits,
			})
			if cerr == nil {
				atomic.AddInt32(&wins, 1)
				if cl.CreditBucket != "FREE_LOCKED" {
					t.Errorf("expected FREE_LOCKED, got %s", cl.CreditBucket)
				}
			}
		}()
	}
	wg.Wait()
	if wins != 1 {
		t.Fatalf("expected exactly 1 weekly claim win, got %d", wins)
	}

	// Attempting to edit claimed Day 3 amount MUST fail (ErrWeeklyLockedDayImmutable)
	days[2].AmountMinor = 7000
	if _, err := svc.UpsertWeeklyWeek(ctx, maker, marketing.UpsertWeeklyWeekRequest{
		SiteCode:       "TH",
		WeekStartDate:  "2026-06-08",
		MinTopupMinor:  0,
		EscrowPoolCode: poolCode,
		Days:           days,
		Status:         "ACTIVE",
	}, "r5"); !errors.Is(err, marketing.ErrWeeklyLockedDayImmutable) {
		t.Fatalf("expected ErrWeeklyLockedDayImmutable, got %v", err)
	}

	// Targeted voucher 2/2 -> VoidVoucher must release escrow reservation cleanly
	ag, err := svc.CreateAdminGrant(ctx, maker, marketing.CreateAdminGrantRequest{
		SiteCode:          "TH",
		TicketNo:          fmt.Sprintf("VOID-%d", time.Now().UnixNano()%1000000),
		GrantType:         marketing.AdminGrantTypeVoucher,
		TargetUserID:      userID,
		VoucherType:       marketing.VoucherTypeShipping1BoxFree,
		VoucherTitle:      "Void Test",
		BenefitSpecJSON:   json.RawMessage(`{"waive_boxes":1,"max_discount_minor":0}`),
		ExpireDays:        15,
		GuaranteeMicroUSD: 4_000_000,
		EscrowPoolCode:    poolCode,
		Reason:            "void test",
	}, "r6")
	if err != nil {
		t.Fatalf("CreateAdminGrant: %v", err)
	}
	done, err := svc.ApproveAdminGrant(ctx, checker, ag.ID, "r7")
	if err != nil || done.ExecutedVoucherID == nil {
		t.Fatalf("ApproveAdminGrant: %v", err)
	}
	if _, err := svc.VoidVoucher(ctx, maker, *done.ExecutedVoucherID, "void release test", "r8"); err != nil {
		t.Fatalf("VoidVoucher: %v", err)
	}
	var reserved int64
	_ = db.QueryRowContext(ctx, `SELECT reserved_micro_usd FROM br_treasury_escrow_pools WHERE pool_code = ?`, poolCode).Scan(&reserved)
	if reserved != 0 {
		t.Fatalf("expected reserved_micro_usd=0 after void, got %d", reserved)
	}
}

func isDeadlockErr(err error) bool {
	if err == nil {
		return false
	}
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "1213") || strings.Contains(s, "deadlock")
}

// TestMySQLDualSignApproveRejectRaceAndZeroDoubleGrant hammers ApproveAdminGrant vs RejectAdminGrant
// concurrently across 10 rounds to prove zero AB-BA InnoDB deadlocks (1213) and zero double-crediting.
func TestMySQLDualSignApproveRejectRaceAndZeroDoubleGrant(t *testing.T) {
	now := time.Date(2026, 6, 10, 5, 0, 0, 0, time.UTC)
	db, svc, gen, maker, checker, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	ctx := context.Background()

	poolCode := fmt.Sprintf("MKT_RACE_%d", time.Now().UnixNano()%1000000)
	if _, err := svc.CreateEscrowPool(ctx, maker, "TH", poolCode, "r1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fr, err := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{
		SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 100_000_000, Note: "race fund",
	}, "r2")
	if err != nil {
		t.Fatalf("RequestFundPool: %v", err)
	}
	if _, err := svc.ApproveFundPool(ctx, checker, fr.ApprovalID, "r3"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	var totalApprovedRounds int64
	for round := 0; round < 10; round++ {
		uid, _ := seedTestUser(t, db, gen, now, true, false)
		ag, err := svc.CreateAdminGrant(ctx, maker, marketing.CreateAdminGrantRequest{
			SiteCode:       "TH",
			TicketNo:       fmt.Sprintf("RACE-%d-%d", time.Now().UnixNano()%1000000, round),
			GrantType:      marketing.AdminGrantTypeDirectCredit,
			TargetUserID:   uid,
			AmountMinor:    7000, // $2.00 at 35.00 THB/USD
			EscrowPoolCode: poolCode,
			Reason:         "approve-vs-reject concurrency race",
		}, fmt.Sprintf("mk-%d", round))
		if err != nil {
			t.Fatalf("round %d CreateAdminGrant: %v", round, err)
		}

		var approveWins, rejectWins, deadlocks int32
		start := make(chan struct{})
		var wg sync.WaitGroup
		for i := 0; i < 3; i++ {
			wg.Add(2)
			go func(idx int) {
				defer wg.Done()
				<-start
				if _, aerr := svc.ApproveAdminGrant(ctx, checker, ag.ID, fmt.Sprintf("ap-%d-%d", round, idx)); aerr == nil {
					atomic.AddInt32(&approveWins, 1)
				} else if isDeadlockErr(aerr) {
					atomic.AddInt32(&deadlocks, 1)
					t.Errorf("round %d ApproveAdminGrant DEADLOCK: %v", round, aerr)
				}
			}(i)
			go func(idx int) {
				defer wg.Done()
				<-start
				if rerr := svc.RejectAdminGrant(ctx, checker, ag.ID, fmt.Sprintf("rj-%d-%d", round, idx)); rerr == nil {
					atomic.AddInt32(&rejectWins, 1)
				} else if isDeadlockErr(rerr) {
					atomic.AddInt32(&deadlocks, 1)
					t.Errorf("round %d RejectAdminGrant DEADLOCK: %v", round, rerr)
				}
			}(i)
		}
		close(start)
		wg.Wait()

		if deadlocks != 0 {
			t.Fatalf("round %d encountered %d InnoDB deadlocks", round, deadlocks)
		}
		if approveWins+rejectWins != 1 {
			t.Fatalf("round %d expected exactly 1 terminal winner, got approve=%d reject=%d", round, approveWins, rejectWins)
		}

		var paidMinor, freeMinor, freshMinor int64
		if err := db.QueryRowContext(ctx, `SELECT paid_balance_minor, free_balance_minor, fresh_paid_remaining_minor FROM br_wallet_accounts WHERE user_id = ?`, uid).
			Scan(&paidMinor, &freeMinor, &freshMinor); err != nil {
			t.Fatalf("read wallet: %v", err)
		}
		if paidMinor != 0 || freshMinor != 0 {
			t.Fatalf("round %d three-bucket violation: paid=%d fresh=%d", round, paidMinor, freshMinor)
		}
		if approveWins == 1 {
			totalApprovedRounds++
			if freeMinor != 7000 {
				t.Fatalf("round %d expected free_balance_minor=7000, got %d", round, freeMinor)
			}
		} else if freeMinor != 0 {
			t.Fatalf("round %d rejected grant credited wallet free_balance_minor=%d", round, freeMinor)
		}
	}

	var consumed int64
	if err := db.QueryRowContext(ctx, `SELECT consumed_micro_usd FROM br_treasury_escrow_pools WHERE pool_code = ?`, poolCode).Scan(&consumed); err != nil {
		t.Fatalf("read pool consumed: %v", err)
	}
	if consumed != totalApprovedRounds*2_000_000 {
		t.Fatalf("escrow mismatch: consumed=%d want=%d", consumed, totalApprovedRounds*2_000_000)
	}
}

// TestMySQLEscrowPoolTightBudgetMixedConcurrencyConservation fires 12 concurrent grants across
// RedeemCode + WeeklyCheckin + 2/2 DirectCredit into a tight $5.00 escrow pool and proves
// exact $5.00 conservation (5 wins, 7 rejected, 0 deadlocks, wallet sum == escrow consumed).
func TestMySQLEscrowPoolTightBudgetMixedConcurrencyConservation(t *testing.T) {
	now := time.Date(2026, 6, 17, 5, 0, 0, 0, time.UTC) // Wed 2026-06-17 (week 2026-06-15, day 3)
	db, svc, gen, maker, checker, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	ctx := context.Background()

	poolCode := fmt.Sprintf("MKT_TIGHT_%d", time.Now().UnixNano()%1000000)
	if _, err := svc.CreateEscrowPool(ctx, maker, "TH", poolCode, "t1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fr, _ := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{
		SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 5_000_000, Note: "tight $5 budget",
	}, "t2")
	if _, err := svc.ApproveFundPool(ctx, checker, fr.ApprovalID, "t3"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	// Setup 1: Redeem code ($1.00 = 3500 minor each, max_uses=10)
	plainCode := fmt.Sprintf("TIGHT%d", time.Now().UnixNano()%100000)
	if _, err := svc.CreateRedeemCode(ctx, maker, marketing.CreateRedeemCodeRequest{
		SiteCode: "TH", PlainCode: plainCode, CampaignLabel: "Tight Race", RewardMinor: 3500,
		MaxUses: 10, EscrowPoolCode: poolCode, StartsAtUTC: now.Add(-time.Minute), ExpiresAtUTC: now.Add(24 * time.Hour),
	}, "t4"); err != nil {
		t.Fatalf("CreateRedeemCode: %v", err)
	}

	// Setup 2: Weekly free week ($1.00 = 3500 minor on day 3)
	days := make([]marketing.WeeklyDayConfig, 7)
	for i := 0; i < 7; i++ {
		days[i] = marketing.WeeklyDayConfig{DayNo: i + 1, RewardType: marketing.WeeklyRewardCredits, AmountMinor: 3500}
	}
	// Clean any prior test run rows for isolated future week 2026-06-15 so -count=3 is repeatable
	_, _ = db.ExecContext(ctx, `DELETE FROM mkt_weekly_login_claims WHERE site_code = 'TH' AND week_start_date = '2026-06-15'`)
	_, _ = db.ExecContext(ctx, `DELETE FROM mkt_weekly_login_weeks WHERE site_code = 'TH' AND week_start_date = '2026-06-15'`)
	if _, err := svc.UpsertWeeklyWeek(ctx, maker, marketing.UpsertWeeklyWeekRequest{
		SiteCode: "TH", WeekStartDate: "2026-06-15", MinTopupMinor: 0, EscrowPoolCode: poolCode, Days: days, Status: "ACTIVE",
	}, "t5"); err != nil {
		t.Fatalf("UpsertWeeklyWeek: %v", err)
	}

	// Create 12 distinct users (4 redeem, 4 weekly, 4 admin direct credit)
	type uRec struct {
		id  idgen.ID
		pub string
	}
	allUsers := make([]uRec, 12)
	for i := 0; i < 12; i++ {
		id, pub := seedTestUser(t, db, gen, now, i%2 == 0, false)
		allUsers[i] = uRec{id: id, pub: pub}
	}
	// Pre-create 4 pending 2/2 DirectCredit tickets
	grantIDs := make([]idgen.ID, 4)
	for i := 0; i < 4; i++ {
		ag, err := svc.CreateAdminGrant(ctx, maker, marketing.CreateAdminGrantRequest{
			SiteCode: "TH", TicketNo: fmt.Sprintf("TDC-%d-%d", time.Now().UnixNano()%1000000, i),
			GrantType: marketing.AdminGrantTypeDirectCredit, TargetUserID: allUsers[8+i].id,
			AmountMinor: 3500, EscrowPoolCode: poolCode, Reason: "tight mixed concurrency",
		}, fmt.Sprintf("t6-%d", i))
		if err != nil {
			t.Fatalf("CreateAdminGrant %d: %v", i, err)
		}
		grantIDs[i] = ag.ID
	}

	var totalWins, deadlocks int32
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(3)
		go func(u uRec) {
			defer wg.Done()
			<-start
			if _, err := svc.RedeemCode(ctx, "TH", u.id, u.pub, plainCode); err == nil {
				atomic.AddInt32(&totalWins, 1)
			} else if isDeadlockErr(err) {
				atomic.AddInt32(&deadlocks, 1)
				t.Errorf("RedeemCode DEADLOCK: %v", err)
			}
		}(allUsers[i])
		go func(u uRec) {
			defer wg.Done()
			<-start
			if _, err := svc.ClaimWeeklyCheckin(ctx, marketing.ClaimWeeklyCheckinInput{
				UserID: u.id, UserPublicUID: u.pub, SiteCode: "TH",
				ExpectedWeekStart: "2026-06-15", ExpectedDayNo: 3, ExpectedRewardType: marketing.WeeklyRewardCredits,
			}); err == nil {
				atomic.AddInt32(&totalWins, 1)
			} else if isDeadlockErr(err) {
				atomic.AddInt32(&deadlocks, 1)
				t.Errorf("ClaimWeeklyCheckin DEADLOCK: %v", err)
			}
		}(allUsers[4+i])
		go func(gid idgen.ID, idx int) {
			defer wg.Done()
			<-start
			if _, err := svc.ApproveAdminGrant(ctx, checker, gid, fmt.Sprintf("ap-mix-%d", idx)); err == nil {
				atomic.AddInt32(&totalWins, 1)
			} else if isDeadlockErr(err) {
				atomic.AddInt32(&deadlocks, 1)
				t.Errorf("ApproveAdminGrant DEADLOCK: %v", err)
			}
		}(grantIDs[i], i)
	}
	close(start)
	wg.Wait()

	if deadlocks != 0 {
		t.Fatalf("encountered %d InnoDB deadlocks in mixed concurrency", deadlocks)
	}
	if totalWins != 5 {
		t.Fatalf("expected exactly 5 wins from $5.00 pool, got %d", totalWins)
	}

	var budget, reserved, consumed int64
	if err := db.QueryRowContext(ctx, `SELECT budget_total_micro_usd, reserved_micro_usd, consumed_micro_usd FROM br_treasury_escrow_pools WHERE pool_code = ?`, poolCode).
		Scan(&budget, &reserved, &consumed); err != nil {
		t.Fatalf("read pool: %v", err)
	}
	if reserved != 0 || consumed != 5_000_000 || reserved+consumed > budget {
		t.Fatalf("escrow conservation violated: budget=%d reserved=%d consumed=%d", budget, reserved, consumed)
	}

	var sumFreeMinor, sumPaidMinor int64
	for _, u := range allUsers {
		var pm, fm, flm int64
		_ = db.QueryRowContext(ctx, `SELECT paid_balance_minor, free_balance_minor, free_locked_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, u.id).
			Scan(&pm, &fm, &flm)
		sumPaidMinor += pm
		sumFreeMinor += fm + flm
	}
	if sumPaidMinor != 0 || sumFreeMinor != 5*3500 {
		t.Fatalf("wallet conservation mismatch: sumPaid=%d sumFree=%d wantFree=%d", sumPaidMinor, sumFreeMinor, 5*3500)
	}
}

// TestMySQLTopupBestOfSavepointIsolationAndConcurrentShortageReissue verifies:
// 1) Best-Of picks higher active TOPUP_BONUS_PERIOD (10%) over locked 5% TOPUP_BONUS voucher & auto-unlocks losing voucher;
// 2) Exhausted escrow pool rolls back ONLY SAVEPOINT sp_mkt_topup_bonus so real-money top-up STILL commits cleanly;
// 3) 4 concurrent HandleShortageVoucherTx calls produce exactly 1 REISSUE_7D and 0 deadlocks.
func TestMySQLTopupBestOfSavepointIsolationAndConcurrentShortageReissue(t *testing.T) {
	now := time.Date(2026, 6, 10, 5, 0, 0, 0, time.UTC)
	db, svc, gen, maker, checker, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	ctx := context.Background()

	poolCode := fmt.Sprintf("MKT_BO_%d", time.Now().UnixNano()%1000000)
	if _, err := svc.CreateEscrowPool(ctx, maker, "TH", poolCode, "b1"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	fr, _ := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{
		SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 25_000_000, Note: "best-of fund",
	}, "b2")
	if _, err := svc.ApproveFundPool(ctx, checker, fr.ApprovalID, "b3"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}

	// Create 10% active TOPUP_BONUS_PERIOD (disable any overlapping test campaigns first)
	_, _ = db.ExecContext(ctx, `UPDATE mkt_campaigns SET status = 'PAUSED' WHERE site_code = 'TH' AND campaign_type = 'TOPUP_BONUS_PERIOD' AND status = 'ACTIVE'`)
	_, err := svc.UpsertCampaign(ctx, maker, marketing.UpsertCampaignRequest{
		SiteCode:       "TH",
		CampaignType:   marketing.CampaignTypeTopupBonusPeriod,
		Title:          "10% Promo",
		RuleConfigJSON: json.RawMessage(`{"min_topup_minor":10000,"bonus_bps":1000,"max_bonus_minor":50000,"max_uses_per_user":5}`),
		Priority:       10,
		EscrowPoolCode: poolCode,
		StartsAtUTC:    now.Add(-time.Hour),
		EndsAtUTC:      now.Add(24 * time.Hour),
		Status:         "ACTIVE",
	}, "b4")
	if err != nil {
		t.Fatalf("UpsertCampaign: %v", err)
	}

	// Issue a 5% TOPUP_BONUS voucher to user
	uid, pub := seedTestUser(t, db, gen, now, true, false)
	ag, err := svc.CreateAdminGrant(ctx, maker, marketing.CreateAdminGrantRequest{
		SiteCode:          "TH",
		TicketNo:          fmt.Sprintf("TVCH-%d", time.Now().UnixNano()%1000000),
		GrantType:         marketing.AdminGrantTypeVoucher,
		TargetUserID:      uid,
		VoucherType:       marketing.VoucherTypeTopupBonus,
		VoucherTitle:      "5% Topup Voucher",
		BenefitSpecJSON:   json.RawMessage(`{"min_topup_minor":10000,"bonus_bps":500,"max_bonus_minor":20000}`),
		ExpireDays:        14,
		GuaranteeMicroUSD: 6_000_000,
		EscrowPoolCode:    poolCode,
		Reason:            "best-of test",
	}, "b5")
	if err != nil {
		t.Fatalf("CreateAdminGrant: %v", err)
	}
	agDone, err := svc.ApproveAdminGrant(ctx, checker, ag.ID, "b6")
	if err != nil || agDone.ExecutedVoucherID == nil {
		t.Fatalf("ApproveAdminGrant: %v", err)
	}
	topupVoucherID := *agDone.ExecutedVoucherID

	// Lock the 5% voucher to attemptID, then settle 35000 minor ($10) top-up -> 10% Period (3500 minor) beats 5% Voucher (1750 minor)!
	attemptID, _ := gen.NextID()
	tx, _ := db.BeginTx(ctx, nil)
	if err := svc.LockTopupVoucherTx(ctx, tx, "TH", uid, topupVoucherID, attemptID, 35000, "test", now); err != nil {
		_ = tx.Rollback()
		t.Fatalf("LockTopupVoucherTx: %v", err)
	}
	res, err := svc.SettleTopupBenefitTx(ctx, tx, mktport.TopupBenefitSettleInput{
		SiteCode: "TH", Currency: "THB", UserID: uid, UserPublicUID: pub,
		AttemptID: attemptID, AttemptNo: "ATT-BO-1", CreditAmountMinor: 35000, FrozenMicroUSD: 10_000_000,
		FirstDepositCompleted: true, Actor: "sys:payin", NowUTC: now,
	})
	if err != nil {
		_ = tx.Rollback()
		t.Fatalf("SettleTopupBenefitTx: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	if res.WinningSource != marketing.GrantDomainTopupPeriod || res.BonusGrantedMinor != 3500 {
		t.Fatalf("expected TOPUP_PERIOD 3500, got %+v", res)
	}
	// Losing 5% voucher MUST be auto-unlocked back to AVAILABLE
	var vStatus string
	_ = db.QueryRowContext(ctx, `SELECT status FROM mkt_user_vouchers WHERE id = ?`, topupVoucherID).Scan(&vStatus)
	if vStatus != marketing.VoucherStatusAvailable {
		t.Fatalf("expected losing voucher to be auto-unlocked AVAILABLE, got %s", vStatus)
	}

	// Exhaust pool completely -> SettleTopupBenefitTx MUST rollback SAVEPOINT cleanly without aborting real-money paid top-up!
	_, _ = db.ExecContext(ctx, `UPDATE br_treasury_escrow_pools SET consumed_micro_usd = budget_total_micro_usd - reserved_micro_usd WHERE pool_code = ?`, poolCode)
	attempt2, _ := gen.NextID()
	tx2, _ := db.BeginTx(ctx, nil)
	if _, err := tx2.ExecContext(ctx, `UPDATE br_wallet_accounts SET paid_balance_minor = 100000 WHERE user_id = ?`, uid); err != nil {
		_ = tx2.Rollback()
		t.Fatalf("simulate paid credit: %v", err)
	}
	res2, err := svc.SettleTopupBenefitTx(ctx, tx2, mktport.TopupBenefitSettleInput{
		SiteCode: "TH", Currency: "THB", UserID: uid, UserPublicUID: pub,
		AttemptID: attempt2, AttemptNo: "ATT-BO-2", CreditAmountMinor: 35000, FrozenMicroUSD: 10_000_000,
		FirstDepositCompleted: true, Actor: "sys:payin", NowUTC: now,
	})
	if err != nil {
		_ = tx2.Rollback()
		t.Fatalf("exhausted escrow MUST NOT fail real-money topup: %v", err)
	}
	if err := tx2.Commit(); err != nil {
		t.Fatalf("Commit tx2: %v", err)
	}
	if res2.BonusGrantedMinor != 0 {
		t.Fatalf("expected 0 bonus when escrow exhausted, got %d", res2.BonusGrantedMinor)
	}
	var paidAfter int64
	_ = db.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, uid).Scan(&paidAfter)
	if paidAfter != 100000 {
		t.Fatalf("real-money paid_balance_minor was lost! got %d", paidAfter)
	}

	// Concurrent 4x HandleShortageVoucherTx on an expired shipping voucher -> exactly 1 REISSUE_7D, 0 deadlocks
	fr2, _ := svc.RequestFundPool(ctx, maker, marketing.RequestFundPoolInput{
		SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 10_000_000, Note: "reissue race",
	}, "b7")
	_, _ = svc.ApproveFundPool(ctx, checker, fr2.ApprovalID, "b8")
	sag, _ := svc.CreateAdminGrant(ctx, maker, marketing.CreateAdminGrantRequest{
		SiteCode: "TH", TicketNo: fmt.Sprintf("SHPRACE-%d", time.Now().UnixNano()%1000000),
		GrantType: marketing.AdminGrantTypeVoucher, TargetUserID: uid,
		VoucherType: marketing.VoucherTypeShipping1BoxFree, VoucherTitle: "Race Ship",
		BenefitSpecJSON: json.RawMessage(`{"waive_boxes":1,"max_discount_minor":0}`),
		ExpireDays:      10, GuaranteeMicroUSD: 5_000_000, EscrowPoolCode: poolCode, Reason: "shortage race",
	}, "b9")
	sagDone, _ := svc.ApproveAdminGrant(ctx, checker, sag.ID, "b10")
	shipVID := *sagDone.ExecutedVoucherID
	parcelID, _ := gen.NextID()
	txS, _ := db.BeginTx(ctx, nil)
	if err := svc.LockOrConsumeShippingVoucherTx(ctx, txS, "TH", uid, shipVID, parcelID, 1, 5000, 1_500_000, true, "test", now); err != nil {
		_ = txS.Rollback()
		t.Fatalf("consume ship voucher: %v", err)
	}
	_ = txS.Commit()
	_, _ = db.ExecContext(ctx, `UPDATE mkt_user_vouchers SET expires_at = ? WHERE id = ?`, now.Add(-time.Hour), shipVID)

	var reissueWins, sDeadlocks int32
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			pid, _ := gen.NextID()
			txR, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
			if err != nil {
				return
			}
			act, _, rerr := svc.HandleShortageVoucherTx(ctx, txR, "TH", uid, shipVID, parcelID, pid, "sys:shortage", now)
			if rerr != nil {
				_ = txR.Rollback()
				if isDeadlockErr(rerr) {
					atomic.AddInt32(&sDeadlocks, 1)
					t.Errorf("HandleShortageVoucherTx DEADLOCK: %v", rerr)
				}
				return
			}
			if cerr := txR.Commit(); cerr == nil && act == "REISSUE_7D" {
				atomic.AddInt32(&reissueWins, 1)
			}
		}()
	}
	close(start)
	wg.Wait()
	if sDeadlocks != 0 {
		t.Fatalf("shortage reissue deadlocks=%d", sDeadlocks)
	}
	if reissueWins != 1 {
		t.Fatalf("expected exactly 1 REISSUE_7D under 4x concurrency, got %d", reissueWins)
	}
}

func TestMySQLInviteeQuoteEligibility(t *testing.T) {
	now := time.Now().UTC()
	db, svc, gen, _, _, cleanup := openMarketingTestEnv(t, now)
	defer cleanup()
	uid, _ := seedTestUser(t, db, gen, now, false, false)
	inviter, _ := seedTestUser(t, db, gen, now, true, false)
	site := fmt.Sprintf("QA%d", uint64(uid)%1000000000)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, languages_json, default_language, settlement_mode, is_enabled) SELECT ?,site_name_i18n,currency,display_symbol,display_decimals,iana_timezone,languages_json,default_language,settlement_mode,is_enabled FROM cnf_sites WHERE site_code='TH'", site)
	exec("UPDATE bd_users SET site_code=? WHERE id IN (?,?)", site, uid, inviter)
	exec("INSERT INTO cnf_site_policies(id,site_code,purpose,version,config_json,effective_at) VALUES (?,?,'FIRST_DEPOSIT',1,?,?)", uid, site, `{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":false}`, now.Add(-time.Hour))
	exec("INSERT INTO br_treasury_escrow_pools(pool_code,site_code,currency) VALUES (?,?,'THB')", site, site)
	exec("INSERT INTO mkt_referral_configs(id,site_code,currency,is_enabled,rebate_bps,monthly_friend_cap,monthly_rebate_cap_minor,escrow_pool_code,invitee_bonus_enabled,invitee_bonus_bps,invitee_bonus_cap_minor) VALUES (?,?,'THB',1,100,10,50000,?,1,500,650)", uid, site, site)
	in := mktport.TopupBenefitQuoteInput{UserID: uid, SiteCode: site, Currency: "THB", CreditAmountMinor: 10000, NowUTC: now}
	check := func(want int64) {
		t.Helper()
		q, err := svc.QuoteTopupBenefit(context.Background(), in)
		if err != nil || q.BonusMinor != want || (want > 0 && q.WinningSource != "INVITEE_FIRST_DEPOSIT") || q.ShippingVouchers != 0 {
			t.Fatalf("want %d, got %+v err %v", want, q, err)
		}
	}
	check(0)
	exec("INSERT INTO mkt_referral_bindings(id,site_code,inviter_user_id,invitee_user_id,referral_code,bound_at) VALUES (?,?,?,?,'ABCDEFGH',?)", uid, site, inviter, uid, now)
	check(500)
	in.CreditAmountMinor = 9999
	check(0)
	in.CreditAmountMinor = 20000
	check(650)
	in.FirstDepositCompleted = true
	check(0)
	in.FirstDepositCompleted = false
	exec("UPDATE mkt_referral_configs SET invitee_bonus_enabled=0 WHERE id=?", uid)
	check(0)
	exec("UPDATE mkt_referral_configs SET invitee_bonus_enabled=1,is_enabled=0 WHERE id=?", uid)
	check(0)
	exec("UPDATE mkt_referral_configs SET is_enabled=1 WHERE id=?", uid)
	exec("INSERT INTO bd_user_risk_profiles(user_id,site_code,sybil_reasons_json,flagged_sybil) VALUES (?,?,JSON_ARRAY(),1)", uid, site)
	check(0)
	exec("UPDATE bd_user_risk_profiles SET sybil_reviewed=1 WHERE user_id=?", uid)
	check(650)
	exec("UPDATE cnf_site_policies SET config_json=? WHERE id=?", `{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":true,"bonus_bps":100,"max_bonus_minor":500,"escrow_pool_code":"QA_POOL"}`, uid)
	check(650)
	exec("UPDATE bd_user_risk_profiles SET promo_restricted=1 WHERE user_id=?", uid)
	check(0)
}

package cashier

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"luckplay-core-server/internal/kernel/ledger"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/deadline"
	"luckplay-core-server/internal/platform/idgen"
)

type stubConfigProvider struct {
	sites       map[string]SiteContext
	topupPol    map[string]TopupPolicyConfig
	firstDepPol map[string]FirstDepositPolicyConfig
	fxRates     map[string]FXSnapshot
}

func (s *stubConfigProvider) GetActiveSite(_ context.Context, siteCode string) (SiteContext, error) {
	st, ok := s.sites[strings.ToUpper(siteCode)]
	if !ok {
		return SiteContext{}, ErrSiteUnavailable
	}
	return st, nil
}

func (s *stubConfigProvider) GetActiveTopupPolicy(_ context.Context, siteCode string, _ time.Time) (TopupPolicyConfig, bool, error) {
	p, ok := s.topupPol[strings.ToUpper(siteCode)]
	return p, ok, nil
}

func (s *stubConfigProvider) GetActiveFirstDepositPolicy(_ context.Context, siteCode string, _ time.Time) (FirstDepositPolicyConfig, bool, error) {
	p, ok := s.firstDepPol[strings.ToUpper(siteCode)]
	return p, ok, nil
}

func (s *stubConfigProvider) GetActiveFXRate(_ context.Context, siteCode string, _ time.Time) (FXSnapshot, bool, error) {
	r, ok := s.fxRates[strings.ToUpper(siteCode)]
	return r, ok, nil
}

type stubPayinHub struct {
	failErr error
}

func (h *stubPayinHub) CreatePayin(_ context.Context, req HubCreatePayinRequest) (HubCreatePayinResponse, error) {
	if h.failErr != nil {
		return HubCreatePayinResponse{}, h.failErr
	}
	return HubCreatePayinResponse{
		ProviderCode:    "MOCK_PAYIN",
		ProviderOrderNo: "MOCKORD-" + req.AttemptNo,
		CashierURL:      "http://127.0.0.1:18711/mock/cashier/" + req.AttemptNo,
		ExpiresAtUTC:    req.PayExpiresAtUTC,
	}, nil
}

func defaultTestConfig(fxID idgen.ID) *stubConfigProvider {
	return &stubConfigProvider{
		sites: map[string]SiteContext{
			"TH": {SiteCode: "TH", Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2, IANATimezone: "Asia/Bangkok"},
		},
		topupPol: map[string]TopupPolicyConfig{
			"TH": {
				Enabled:         true,
				QuoteTTLSeconds: 900,
				Channels: []TopupChannelConfig{
					{ChannelCode: "TH_PROMPTPAY", Rail: ledger.RailFiat, WireCurrency: "THB", Enabled: true, MinCreditMinor: 10000, MaxCreditMinor: 50000000, CooldownSeconds: 0},
					{ChannelCode: "USDT_TRC20", Rail: ledger.RailCryptoUSDT, WireCurrency: "USD", Enabled: true, MinCreditMinor: 10000, MaxCreditMinor: 50000000, CooldownSeconds: 0},
					{ChannelCode: "DISABLED_CH", Rail: ledger.RailFiat, WireCurrency: "THB", Enabled: false, MinCreditMinor: 10000, MaxCreditMinor: 50000000},
				},
			},
		},
		firstDepPol: map[string]FirstDepositPolicyConfig{
			"TH": {Enabled: true, MinQualifyingMinor: 10000},
		},
		fxRates: map[string]FXSnapshot{
			// 1 USD = 35.00 THB buy / 35.50 THB sell
			"TH": {ID: fxID, Version: 1, BuyRateMicro: 35_000_000, SellRateMicro: 35_500_000},
		},
	}
}

func TestZeroFloatQuoteAmounts(t *testing.T) {
	fx := FXSnapshot{ID: 1, Version: 1, BuyRateMicro: 35_000_000, SellRateMicro: 35_000_000}

	// FIAT: 350.00 THB (35000 satang) at 35 THB/USD => wire 35000 THB, frozen 10,000,000 micro_usd ($10)
	wire, micro, err := ComputeQuoteAmounts(ledger.RailFiat, "THB", 2, "THB", 35000, fx)
	if err != nil {
		t.Fatalf("FIAT quote failed: %v", err)
	}
	if wire != 35000 || micro != 10_000_000 {
		t.Fatalf("FIAT quote=(%d,%d) want=(35000,10000000)", wire, micro)
	}

	// USDT: 350.00 THB at 35 THB/USD => wire 1000 USD cents ($10.00), frozen 10,000,000 micro_usd
	wireU, microU, err := ComputeQuoteAmounts(ledger.RailCryptoUSDT, "THB", 2, "USD", 35000, fx)
	if err != nil {
		t.Fatalf("USDT quote failed: %v", err)
	}
	if wireU != 1000 || microU != 10_000_000 {
		t.Fatalf("USDT quote=(%d,%d) want=(1000,10000000)", wireU, microU)
	}

	// Non-divisible USDT rounds UP to protect spread (100.00 THB / 35 = $2.85714... -> 286 cents = 2,860,000 micro_usd)
	wireU2, microU2, err := ComputeQuoteAmounts(ledger.RailCryptoUSDT, "THB", 2, "USD", 10000, fx)
	if err != nil {
		t.Fatalf("USDT non-divisible quote failed: %v", err)
	}
	if wireU2 != 286 || microU2 != 2_860_000 {
		t.Fatalf("USDT ceiling quote=(%d,%d) want=(286,2860000)", wireU2, microU2)
	}
}

func TestTopupIdempotency5xDuplicateLatePaidMismatchAndDualRails(t *testing.T) {
	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	gen, err := idgen.NewGenerator(3)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	fxID, _ := gen.NextID()
	userID, _ := gen.NextID()

	repo := NewMemoryRepository()
	repo.SeedUser(userID, "LPTEST0001", "TH", "THB", false)
	// Seed 50.00 THB FREE_LOCKED promo balance to verify first-deposit unlock migration!
	repo.SeedFreeLockedBalance(userID, "TH", "THB", 5000, 1_400_000)

	cfg := defaultTestConfig(fxID)
	hub := &stubPayinHub{}
	svc := NewService(repo, cfg, hub, gen, clock)
	ctx := context.Background()

	// 1. Disabled channel rejected
	if _, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPTEST0001", SiteCode: "TH",
		ChannelCode: "DISABLED_CH", CreditAmountMinor: 35000, IdempotencyKey: "k-disabled",
	}); !errors.Is(err, ErrTopupPolicyClosed) {
		t.Fatalf("expected ErrTopupPolicyClosed for disabled channel, got %v", err)
	}

	// 2. Create FIAT topup (350.00 THB) & verify Idempotency replay returns same attempt
	att1, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPTEST0001", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 35000, IdempotencyKey: "idem-fiat-1",
	})
	if err != nil || att1.Status != StatusPendingPay {
		t.Fatalf("CreateTopup fiat failed: att=%+v err=%v", att1, err)
	}
	att1Replay, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPTEST0001", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 35000, IdempotencyKey: "idem-fiat-1",
	})
	if err != nil || att1Replay.ID != att1.ID {
		t.Fatalf("idempotent replay mismatch: %+v vs %+v (err=%v)", att1Replay, att1, err)
	}

	// 3. Deliver the EXACT SAME (provider_code, provider_tx_id) callback 5 times -> credit strictly ONCE!
	cbFiat := PayinCallbackMessage{
		EventID:         "ev-1",
		ProviderCode:    "MOCK_PAYIN",
		ProviderTxID:    "TX-FIAT-001",
		AttemptNo:       att1.AttemptNo,
		SiteCode:        "TH",
		Rail:            "FIAT",
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: att1.WireAmountMinor,
		Status:          "SUCCEEDED",
		PaidAtUTC:       now.Add(2 * time.Minute).Format(time.RFC3339),
	}
	for i := 0; i < 5; i++ {
		cbFiat.EventID = fmt.Sprintf("ev-dup-%d", i+1)
		out, err := svc.ProcessPayinCallback(ctx, cbFiat)
		if err != nil {
			t.Fatalf("callback #%d failed: %v", i+1, err)
		}
		if i == 0 && (!out.WalletCredited || !out.FirstDepUnlocked || out.AlreadyProcessed) {
			t.Fatalf("first callback expected credited+unlocked: %+v", out)
		}
		if i > 0 && (!out.AlreadyProcessed || out.WalletCredited) {
			t.Fatalf("duplicate callback #%d must be idempotent no-op: %+v", i+1, out)
		}
	}

	// Verify wallet: PAID=35000, FREE=5000 (migrated from FREE_LOCKED!), FREE_LOCKED=0, FreshPaid=35000, single merged=40000
	wAcc, ok, _ := repo.GetWalletAccount(ctx, userID)
	if !ok || wAcc.PaidMinor != 35000 || wAcc.FreeMinor != 5000 || wAcc.FreeLockedMinor != 0 || wAcc.FreshPaidRemainingMinor != 35000 {
		t.Fatalf("unexpected wallet after first fiat deposit: %+v", wAcc)
	}
	summary, err := svc.GetWalletSummary(ctx, userID)
	if err != nil || summary.PlayableBalanceMinor != 40000 || !summary.FirstDepositCompleted || summary.ActivePrimaryRail != "FIAT" {
		t.Fatalf("unexpected summary: %+v err=%v", summary, err)
	}
	// Verify exactly 1 outbox event for att1
	outboxRows, _ := repo.ListOutboxEventsByAggregate(ctx, "PAYMENT_ATTEMPT", att1.ID.String())
	if len(outboxRows) != 1 || outboxRows[0].EventType != EventTopupSettled {
		t.Fatalf("expected exactly 1 TOPUP_SETTLED outbox row, got %d", len(outboxRows))
	}

	// 4. Second topup on USDT rail -> writes to independent CRYPTO_USDT watermark; active_primary_rail stays FIAT!
	att2, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPTEST0001", SiteCode: "TH",
		ChannelCode: "USDT_TRC20", CreditAmountMinor: 70000, IdempotencyKey: "idem-usdt-1",
	})
	if err != nil {
		t.Fatalf("CreateTopup usdt failed: %v", err)
	}
	out2, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		EventID:         "ev-usdt-1",
		ProviderCode:    "MOCK_PAYIN",
		ProviderTxID:    "TX-USDT-001",
		AttemptNo:       att2.AttemptNo,
		SiteCode:        "TH",
		Rail:            "CRYPTO_USDT",
		ChannelCode:     "USDT_TRC20",
		WireCurrency:    "USD",
		WireAmountMinor: att2.WireAmountMinor,
		Status:          "SUCCEEDED",
		PaidAtUTC:       now.Add(3 * time.Minute).Format(time.RFC3339),
	})
	if err != nil || !out2.WalletCredited || out2.FirstDepUnlocked {
		t.Fatalf("usdt settle unexpected: %+v err=%v", out2, err)
	}
	fiatWM, _, _ := repo.GetRailWatermark(ctx, userID, ledger.RailFiat)
	usdtWM, _, _ := repo.GetRailWatermark(ctx, userID, ledger.RailCryptoUSDT)
	if fiatWM.SettledRemainingMinor != 35000 || usdtWM.SettledRemainingMinor != 70000 {
		t.Fatalf("rail watermarks wrong: fiat=%+v usdt=%+v", fiatWM, usdtWM)
	}
	siteSolv, usdtCover := repo.GetTreasurySnapshot("TH", ledger.RailCryptoUSDT)
	_, fiatCover := repo.GetTreasurySnapshot("TH", ledger.RailFiat)
	if siteSolv.UnencumberedReserveMicroUSD != att1.FrozenMicroUSD+att2.FrozenMicroUSD ||
		fiatCover.UnencumberedReserveMicroUSD != att1.FrozenMicroUSD ||
		usdtCover.UnencumberedReserveMicroUSD != att2.FrozenMicroUSD {
		t.Fatalf("treasury reserve mismatch: site=%d fiat=%d usdt=%d", siteSolv.UnencumberedReserveMicroUSD, fiatCover.UnencumberedReserveMicroUSD, usdtCover.UnencumberedReserveMicroUSD)
	}

	// 5. Late-paid (>15m) -> LATE_PAID_REFUND_PENDING, ZERO balance credit!
	attLate, _ := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPTEST0001", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 10000, IdempotencyKey: "idem-late-1",
	})
	lateOut, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		EventID:         "ev-late-1",
		ProviderCode:    "MOCK_PAYIN",
		ProviderTxID:    "TX-LATE-001",
		AttemptNo:       attLate.AttemptNo,
		SiteCode:        "TH",
		Rail:            "FIAT",
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: attLate.WireAmountMinor,
		Status:          "SUCCEEDED",
		PaidAtUTC:       attLate.PayExpiresAt.Add(time.Second).Format(time.RFC3339),
	})
	if err != nil || lateOut.FinalStatus != StatusLatePaidRefundPending || lateOut.WalletCredited {
		t.Fatalf("late paid must not credit: %+v err=%v", lateOut, err)
	}

	// 6. Tampered amount (§5.10.4 cross-verify) -> AMOUNT_MISMATCH_HOLD, ZERO balance credit!
	attTamper, _ := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPTEST0001", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 10000, IdempotencyKey: "idem-tamper-1",
	})
	tamperOut, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		EventID:         "ev-tamper-1",
		ProviderCode:    "MOCK_PAYIN",
		ProviderTxID:    "TX-TAMPER-001",
		AttemptNo:       attTamper.AttemptNo,
		SiteCode:        "TH",
		Rail:            "FIAT",
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: attTamper.WireAmountMinor + 500, // forged!
		Status:          "SUCCEEDED",
		PaidAtUTC:       now.Add(1 * time.Minute).Format(time.RFC3339),
	})
	if err != nil || tamperOut.FinalStatus != StatusAmountMismatchHold || tamperOut.WalletCredited {
		t.Fatalf("tampered amount must be held: %+v err=%v", tamperOut, err)
	}

	// Final balance unchanged from att1 + att2 + migrated 5000 = 110000!
	finalSummary, _ := svc.GetWalletSummary(ctx, userID)
	if finalSummary.PlayableBalanceMinor != 110000 {
		t.Fatalf("expected playable=110000, got %d", finalSummary.PlayableBalanceMinor)
	}

	// 7. Cursor pagination check (4 attempts created -> page size 2 returns 2 then 2)
	page1, err := svc.ListTopups(ctx, "TH", userID, 0, 2)
	if err != nil || len(page1) != 2 {
		t.Fatalf("page1 failed: len=%d err=%v", len(page1), err)
	}
	page2, err := svc.ListTopups(ctx, "TH", userID, page1[1].ID, 2)
	if err != nil || len(page2) != 2 || page2[0].ID >= page1[1].ID {
		t.Fatalf("page2 cursor failed: len=%d err=%v", len(page2), err)
	}
}

func TestMySQLCashierConcurrentTopupsAndIdempotency(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live local MySQL concurrency & settlement test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	dbConn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = dbConn.Close() }()
	dbConn.SetMaxOpenConns(20)

	ctx := context.Background()
	if err := platformdb.VerifySessionUTC(ctx, dbConn); err != nil {
		t.Fatalf("VerifySessionUTC: %v", err)
	}

	now := time.Now().UTC().Truncate(time.Microsecond)
	clock := func() time.Time { return now }
	gen, err := idgen.NewGenerator(4)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}

	siteCode := "TS" + strconv.FormatInt(now.UnixNano()%100000, 10)
	if len(siteCode) > 10 {
		siteCode = siteCode[:10]
	}
	userID, _ := gen.NextID()
	pubUID := "LPT" + strconv.FormatInt(now.UnixNano()%100000000, 10)

	// Insert temporary test user in bd_users
	_, err = dbConn.ExecContext(ctx, `
INSERT INTO bd_users (id, public_uid, site_code, home_currency, account_mode, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail, is_delete, create_by, update_by, created_at, updated_at)
VALUES (?, ?, ?, 'THB', 'NORMAL', 0, 0, '', '', 0, 'sys:test', 'sys:test', ?, ?)`,
		userID, pubUID, siteCode, now, now,
	)
	if err != nil {
		t.Fatalf("insert test user: %v", err)
	}
	defer func() {
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_outbox_events WHERE site_code = ?", siteCode)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_user_rail_net_deposit_events WHERE user_id = ?", userID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_user_rail_net_deposits WHERE user_id = ?", userID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_wallet_lot_entries WHERE user_id = ?", userID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_wallet_accounts WHERE user_id = ?", userID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_payment_attempts WHERE user_id = ?", userID)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_rail_cover_buckets WHERE site_code = ?", siteCode)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_treasury_solvency WHERE site_code = ?", siteCode)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM bd_users WHERE id = ?", userID)
	}()

	cfg := &stubConfigProvider{
		sites: map[string]SiteContext{
			siteCode: {SiteCode: siteCode, Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2, IANATimezone: "Asia/Bangkok"},
		},
		topupPol: map[string]TopupPolicyConfig{
			siteCode: {
				Enabled:         true,
				QuoteTTLSeconds: 900,
				Channels: []TopupChannelConfig{
					{ChannelCode: "TH_PROMPTPAY", Rail: ledger.RailFiat, WireCurrency: "THB", Enabled: true, MinCreditMinor: 10000, MaxCreditMinor: 50000000},
					{ChannelCode: "USDT_TRC20", Rail: ledger.RailCryptoUSDT, WireCurrency: "USD", Enabled: true, MinCreditMinor: 10000, MaxCreditMinor: 50000000},
				},
			},
		},
		firstDepPol: map[string]FirstDepositPolicyConfig{
			siteCode: {Enabled: true, MinQualifyingMinor: 10000},
		},
		fxRates: map[string]FXSnapshot{
			siteCode: {ID: 0, Version: 1, BuyRateMicro: 35_000_000, SellRateMicro: 35_000_000},
		},
	}

	repo := NewMySQLRepository(dbConn)
	svc := NewService(repo, cfg, &stubPayinHub{}, gen, clock)

	// A real generated task must close its payment and reject duplicate delivery.
	exp, err := svc.CreateTopup(ctx, CreateTopupInput{UserID: userID, UserPublicUID: pubUID, SiteCode: siteCode, ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 35000, IdempotencyKey: "deadline-" + pubUID})
	if err != nil {
		t.Fatal(err)
	}
	due := time.Now().UTC().Add(-time.Second).Truncate(time.Microsecond)
	if _, err = dbConn.Exec("UPDATE br_payment_attempts SET pay_expires_at=? WHERE id=?", due, exp.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = dbConn.Exec("UPDATE sys_scheduled_tasks SET execute_at=?,status='PROCESSING',lease_token=42,locked_until=UTC_TIMESTAMP(6)+INTERVAL 1 MINUTE WHERE business_id=? AND task_type='TOPUP_EXPIRE' AND status='PENDING'", due, exp.ID); err != nil {
		t.Fatal(err)
	}
	task := deadline.Task{Kind: deadline.Topup, Site: siteCode, BusinessID: exp.ID, At: due, Token: 42}
	if err = dbConn.QueryRow("SELECT id,version FROM sys_scheduled_tasks WHERE business_id=? AND task_type='TOPUP_EXPIRE'", exp.ID).Scan(&task.ID, &task.Version); err != nil {
		t.Fatal(err)
	}
	if err = svc.ExpireTopup(ctx, task); err != nil {
		t.Fatal(err)
	}
	if err = svc.ExpireTopup(ctx, task); !errors.Is(err, deadline.ErrStale) {
		t.Fatal("duplicate delivery", err)
	}
	var closed string
	if err = dbConn.QueryRow("SELECT status FROM br_payment_attempts WHERE id=?", exp.ID).Scan(&closed); err != nil || closed != StatusExpired {
		t.Fatal(closed, err)
	}
	// Create 6 attempts (3 FIAT + 3 USDT), then settle all 6 + 5x duplicates concurrently (zero deadlocks!)
	var attempts []PaymentAttempt
	for i := 0; i < 6; i++ {
		ch := "TH_PROMPTPAY"
		if i%2 == 1 {
			ch = "USDT_TRC20"
		}
		att, err := svc.CreateTopup(ctx, CreateTopupInput{
			UserID: userID, UserPublicUID: pubUID, SiteCode: siteCode,
			ChannelCode: ch, CreditAmountMinor: 35000, IdempotencyKey: fmt.Sprintf("conc-%d", i),
		})
		if err != nil {
			t.Fatalf("CreateTopup #%d failed: %v", i, err)
		}
		attempts = append(attempts, att)
	}

	var wg sync.WaitGroup
	errCh := make(chan error, 30)
	for _, a := range attempts {
		// Fire 3 concurrent identical callbacks per attempt (18 concurrent MySQL transactions!)
		for dup := 0; dup < 3; dup++ {
			att := a
			d := dup
			wg.Add(1)
			go func() {
				defer wg.Done()
				_, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
					EventID:         fmt.Sprintf("ev-%s-%d", att.AttemptNo, d),
					ProviderCode:    "MOCK_PAYIN",
					ProviderTxID:    "TX-" + att.AttemptNo,
					AttemptNo:       att.AttemptNo,
					SiteCode:        att.SiteCode,
					Rail:            att.Rail,
					ChannelCode:     att.ChannelCode,
					WireCurrency:    att.WireCurrency,
					WireAmountMinor: att.WireAmountMinor,
					Status:          "SUCCEEDED",
					PaidAtUTC:       now.Add(1 * time.Minute).Format(time.RFC3339),
				})
				if err != nil {
					errCh <- err
				}
			}()
		}
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent MySQL callback settlement failed (possible deadlock or race): %v", err)
	}

	// Verify exact balance = 6 * 35000 = 210000, FIAT watermark = 105000, USDT watermark = 105000, outbox = 6
	sum, err := svc.GetWalletSummary(ctx, userID)
	if err != nil || sum.PlayableBalanceMinor != 210000 || !sum.FirstDepositCompleted {
		t.Fatalf("unexpected concurrent MySQL wallet summary: %+v err=%v", sum, err)
	}
	fWM, _, _ := repo.GetRailWatermark(ctx, userID, ledger.RailFiat)
	uWM, _, _ := repo.GetRailWatermark(ctx, userID, ledger.RailCryptoUSDT)
	if fWM.SettledRemainingMinor != 105000 || uWM.SettledRemainingMinor != 105000 {
		t.Fatalf("unexpected MySQL rail watermarks: fiat=%+v usdt=%+v", fWM, uWM)
	}
	var outboxCnt int
	if err := dbConn.QueryRowContext(ctx, "SELECT COUNT(*) FROM br_outbox_events WHERE site_code = ? AND event_type = ?", siteCode, EventTopupSettled).Scan(&outboxCnt); err != nil {
		t.Fatalf("count outbox: %v", err)
	}
	if outboxCnt != 6 {
		t.Fatalf("expected exactly 6 outbox events, got %d", outboxCnt)
	}
}

func TestTop0AuditRegressionsCallbacksExpiryClockAndPrimaryRail(t *testing.T) {
	now := time.Date(2026, 12, 22, 14, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	gen, _ := idgen.NewGenerator(6)
	fxID, _ := gen.NextID()
	userID, _ := gen.NextID()

	repo := NewMemoryRepository()
	repo.SeedUser(userID, "LPAUDIT01", "TH", "THB", false)
	cfg := defaultTestConfig(fxID)
	// Remove FIRST_DEPOSIT policy initially to test T0-6 Unconfigured=Closed + P1-1 active_primary_rail!
	delete(cfg.firstDepPol, "TH")
	svc := NewService(repo, cfg, &stubPayinHub{}, gen, clock)
	ctx := context.Background()

	att1, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPAUDIT01", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 35000, IdempotencyKey: "aud-1",
	})
	if err != nil {
		t.Fatalf("CreateTopup att1: %v", err)
	}

	// [P0-1] Empty provider_tx_id on SUCCEEDED -> ErrInvalidCallback
	if _, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: "", AttemptNo: att1.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		WireCurrency: "THB", WireAmountMinor: att1.WireAmountMinor, Status: "SUCCEEDED",
		PaidAtUTC: now.Add(time.Minute).Format(time.RFC3339),
	}); !errors.Is(err, ErrInvalidCallback) {
		t.Fatalf("expected ErrInvalidCallback on empty provider_tx_id, got %v", err)
	}

	// [P0-1] Mismatched provider_code on FAILED MUST NOT close live attempt!
	if _, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "EVIL_PSP", ProviderTxID: "F-1", AttemptNo: att1.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		Status: "FAILED", FailureReason: "SPOOFED",
	}); !errors.Is(err, ErrInvalidCallback) {
		t.Fatalf("expected ErrInvalidCallback on mismatched FAILED provider_code, got %v", err)
	}
	stillPending, _ := repo.FindAttemptByNo(ctx, att1.AttemptNo)
	if stillPending.Status != StatusPendingPay {
		t.Fatalf("spoofed FAILED closed live attempt: status=%s", stillPending.Status)
	}

	// [P0-2] Backdated paid_at_utc before created_at -> ErrInvalidCallback
	if _, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: "TX-BACK", AttemptNo: att1.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		WireCurrency: "THB", WireAmountMinor: att1.WireAmountMinor, Status: "SUCCEEDED",
		PaidAtUTC: now.Add(-1 * time.Hour).Format(time.RFC3339),
	}); !errors.Is(err, ErrInvalidCallback) {
		t.Fatalf("expected ErrInvalidCallback on backdated paid_at_utc, got %v", err)
	}

	// [P1-1 & P1-2] Settle att1 with unconfigured FIRST_DEPOSIT -> first_deposit_completed stays false,
	// BUT active_primary_rail MUST be locked to FIAT!
	out1, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: "TX-AUD-1", AttemptNo: att1.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		WireCurrency: "THB", WireAmountMinor: att1.WireAmountMinor, Status: "SUCCEEDED",
		PaidAtUTC: now.Add(time.Minute).Format(time.RFC3339),
	})
	if err != nil || !out1.WalletCredited || out1.FirstDepUnlocked {
		t.Fatalf("expected credited without unlock when FIRST_DEPOSIT unconfigured: %+v err=%v", out1, err)
	}
	sum1, _ := svc.GetWalletSummary(ctx, userID)
	if sum1.FirstDepositCompleted || sum1.ActivePrimaryRail != "FIAT" {
		t.Fatalf("P1-1 regression: expected FirstDepositCompleted=false & ActivePrimaryRail=FIAT, got %+v", sum1)
	}

	// [P0-2] Distinct second provider_tx_id on already-SETTLED attempt -> ErrConflictingSecondPayment (not silently ACKed!)
	if _, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: "TX-AUD-SECOND", AttemptNo: att1.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		WireCurrency: "THB", WireAmountMinor: att1.WireAmountMinor, Status: "SUCCEEDED",
		PaidAtUTC: now.Add(2 * time.Minute).Format(time.RFC3339),
	}); !errors.Is(err, ErrConflictingSecondPayment) {
		t.Fatalf("expected ErrConflictingSecondPayment for distinct tx on SETTLED attempt, got %v", err)
	}

	// [P0-2] EXPIRED attempt receiving SUCCEEDED callback -> transitions to LATE_PAID_REFUND_PENDING (not dropped!)
	attExp, _ := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPAUDIT01", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 10000, IdempotencyKey: "aud-exp",
	})
	_ = repo.MarkAttemptExpiredTx(ctx, attExp.ID, "sys:expiry_job", now.Add(16*time.Minute))
	expOut, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: "TX-EXP-LATE", AttemptNo: attExp.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		WireCurrency: "THB", WireAmountMinor: attExp.WireAmountMinor, Status: "SUCCEEDED",
		PaidAtUTC: now.Add(17 * time.Minute).Format(time.RFC3339),
	})
	if err != nil || expOut.FinalStatus != StatusLatePaidRefundPending || expOut.AlreadyProcessed || expOut.WalletCredited {
		t.Fatalf("EXPIRED attempt must transition to LATE_PAID_REFUND_PENDING: %+v err=%v", expOut, err)
	}

	// [P0-2] Zone 2 authoritative server clock past pay_expires_at forces LATE_PAID_REFUND_PENDING even if paid_at_utc claims in-window!
	attClock, _ := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPAUDIT01", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 10000, IdempotencyKey: "aud-clock",
	})
	now = now.Add(20 * time.Minute) // Zone 2 server clock is now past 15m pay_expires_at!
	clockOut, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		ProviderCode: "MOCK_PAYIN", ProviderTxID: "TX-STALE-CLOCK", AttemptNo: attClock.AttemptNo,
		SiteCode: "TH", Rail: "FIAT", ChannelCode: "TH_PROMPTPAY",
		WireCurrency: "THB", WireAmountMinor: attClock.WireAmountMinor, Status: "SUCCEEDED",
		PaidAtUTC: attClock.CreatedAt.Add(1 * time.Minute).Format(time.RFC3339),
	})
	if err != nil || clockOut.FinalStatus != StatusLatePaidRefundPending || clockOut.WalletCredited {
		t.Fatalf("stale Zone 2 clock past expiry must mark LATE_PAID_REFUND_PENDING: %+v err=%v", clockOut, err)
	}
}

// [P1-3] Regression test: 6 DIFFERENT users concurrently settling on a brand-new site (fresh br_treasury_solvency & br_rail_cover_buckets)
// MUST incur ZERO InnoDB S->X lock-upgrade deadlocks (Error 1213).
func TestMySQLMultiUserFreshSiteZeroDeadlock(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live multi-user fresh-site deadlock test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	dbConn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = dbConn.Close() }()
	dbConn.SetMaxOpenConns(20)

	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Microsecond)
	gen, _ := idgen.NewGenerator(7)
	siteCode := "MU" + strconv.FormatInt(now.UnixNano()%1000000, 10)
	if len(siteCode) > 10 {
		siteCode = siteCode[:10]
	}

	const userCount = 6
	userIDs := make([]idgen.ID, userCount)
	pubUIDs := make([]string, userCount)
	for i := 0; i < userCount; i++ {
		uid, _ := gen.NextID()
		userIDs[i] = uid
		pubUIDs[i] = fmt.Sprintf("LPMU%d%d", now.UnixNano()%100000, i)
		if _, err := dbConn.ExecContext(ctx, `
INSERT INTO bd_users (id, public_uid, site_code, home_currency, account_mode, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail, is_delete, create_by, update_by, created_at, updated_at)
VALUES (?, ?, ?, 'THB', 'NORMAL', 0, 0, '', '', 0, 'sys:test', 'sys:test', ?, ?)`,
			uid, pubUIDs[i], siteCode, now, now,
		); err != nil {
			t.Fatalf("insert user %d: %v", i, err)
		}
	}
	defer func() {
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_outbox_events WHERE site_code = ?", siteCode)
		for _, uid := range userIDs {
			_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_user_rail_net_deposit_events WHERE user_id = ?", uid)
			_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_user_rail_net_deposits WHERE user_id = ?", uid)
			_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_wallet_lot_entries WHERE user_id = ?", uid)
			_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_wallet_accounts WHERE user_id = ?", uid)
			_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_payment_attempts WHERE user_id = ?", uid)
			_, _ = dbConn.ExecContext(ctx, "DELETE FROM bd_users WHERE id = ?", uid)
		}
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_rail_cover_buckets WHERE site_code = ?", siteCode)
		_, _ = dbConn.ExecContext(ctx, "DELETE FROM br_treasury_solvency WHERE site_code = ?", siteCode)
	}()

	cfg := &stubConfigProvider{
		sites: map[string]SiteContext{siteCode: {SiteCode: siteCode, Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2, IANATimezone: "Asia/Bangkok"}},
		topupPol: map[string]TopupPolicyConfig{
			siteCode: {
				Enabled:         true,
				QuoteTTLSeconds: 900,
				Channels: []TopupChannelConfig{
					{ChannelCode: "TH_PROMPTPAY", Rail: ledger.RailFiat, WireCurrency: "THB", Enabled: true, MinCreditMinor: 10000, MaxCreditMinor: 50000000},
				},
			},
		},
		firstDepPol: map[string]FirstDepositPolicyConfig{siteCode: {Enabled: true, MinQualifyingMinor: 10000}},
		fxRates:     map[string]FXSnapshot{siteCode: {ID: 0, Version: 1, BuyRateMicro: 35_000_000, SellRateMicro: 35_000_000}},
	}
	svc := NewService(NewMySQLRepository(dbConn), cfg, &stubPayinHub{}, gen, func() time.Time { return now })

	attempts := make([]PaymentAttempt, userCount)
	for i := 0; i < userCount; i++ {
		att, err := svc.CreateTopup(ctx, CreateTopupInput{
			UserID: userIDs[i], UserPublicUID: pubUIDs[i], SiteCode: siteCode,
			ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 35000, IdempotencyKey: fmt.Sprintf("fresh-%d", i),
		})
		if err != nil {
			t.Fatalf("CreateTopup user %d: %v", i, err)
		}
		attempts[i] = att
	}

	// Barrier start so all 6 different users hit the uninitialized site solvency & rail bucket simultaneously!
	startCh := make(chan struct{})
	var wg sync.WaitGroup
	errCh := make(chan error, userCount)
	for i := 0; i < userCount; i++ {
		att := attempts[i]
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startCh
			_, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
				EventID:         "mu-" + att.AttemptNo,
				ProviderCode:    "MOCK_PAYIN",
				ProviderTxID:    "TX-" + att.AttemptNo,
				AttemptNo:       att.AttemptNo,
				SiteCode:        siteCode,
				Rail:            "FIAT",
				ChannelCode:     "TH_PROMPTPAY",
				WireCurrency:    "THB",
				WireAmountMinor: att.WireAmountMinor,
				Status:          "SUCCEEDED",
				PaidAtUTC:       now.Add(1 * time.Minute).Format(time.RFC3339),
			})
			if err != nil {
				errCh <- err
			}
		}()
	}
	close(startCh)
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("multi-user fresh-site concurrent settlement failed (deadlock?): %v", err)
	}

	var reserve int64
	if err := dbConn.QueryRowContext(ctx, "SELECT unencumbered_reserve_micro_usd FROM br_treasury_solvency WHERE site_code = ?", siteCode).Scan(&reserve); err != nil {
		t.Fatalf("select site solvency: %v", err)
	}
	if reserve != 6*10_000_000 {
		t.Fatalf("expected site reserve=60000000, got %d", reserve)
	}
}

func TestLiveNATSJetStreamPullSettlement(t *testing.T) {
	natsURL := strings.TrimSpace(os.Getenv("NATS_URL"))
	if natsURL == "" {
		t.Skip("NATS_URL not set; skipping live NATS JetStream Pull integration test")
	}

	now := time.Now().UTC().Truncate(time.Microsecond)
	clock := func() time.Time { return now }
	gen, _ := idgen.NewGenerator(5)
	fxID, _ := gen.NextID()
	userID, _ := gen.NextID()

	repo := NewMemoryRepository()
	repo.SeedUser(userID, "LPNATS001", "TH", "THB", false)
	svc := NewService(repo, defaultTestConfig(fxID), &stubPayinHub{}, gen, clock)
	ctx := context.Background()

	att, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID: userID, UserPublicUID: "LPNATS001", SiteCode: "TH",
		ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 35000, IdempotencyKey: "nats-e2e-1",
	})
	if err != nil {
		t.Fatalf("CreateTopup: %v", err)
	}

	consumer, err := NewNATSPullConsumer(ctx, natsURL, svc)
	if err != nil {
		t.Fatalf("NewNATSPullConsumer: %v", err)
	}
	defer consumer.Close()

	// Publish 5 duplicate messages directly into NATS JetStream (simulating Zone 3 external-hub)
	nc, err := nats.Connect(natsURL)
	if err != nil {
		t.Fatalf("nats.Connect: %v", err)
	}
	defer nc.Close()
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatalf("jetstream.New: %v", err)
	}
	for i := 0; i < 5; i++ {
		raw, _ := json.Marshal(PayinCallbackMessage{
			EventID:         fmt.Sprintf("nats-dup-%d-%d", now.UnixNano(), i),
			ProviderCode:    "MOCK_PAYIN",
			ProviderTxID:    "NATS-TX-" + att.AttemptNo,
			AttemptNo:       att.AttemptNo,
			SiteCode:        "TH",
			Rail:            "FIAT",
			ChannelCode:     "TH_PROMPTPAY",
			WireCurrency:    "THB",
			WireAmountMinor: att.WireAmountMinor,
			Status:          "SUCCEEDED",
			PaidAtUTC:       now.Add(1 * time.Minute).Format(time.RFC3339),
		})
		if _, err := js.Publish(ctx, SubjectPayinCallback, raw); err != nil {
			t.Fatalf("js.Publish #%d: %v", i, err)
		}
	}

	n, err := consumer.PullOnce(ctx, 10, 3*time.Second)
	if err != nil || n < 5 {
		t.Fatalf("PullOnce processed=%d err=%v", n, err)
	}

	sum, err := svc.GetWalletSummary(ctx, userID)
	if err != nil || sum.PlayableBalanceMinor != 35000 || !sum.FirstDepositCompleted {
		t.Fatalf("expected strictly 1x credit=35000 via NATS Pull, got %+v err=%v", sum, err)
	}
	outboxRows, _ := repo.ListOutboxEventsByAggregate(ctx, "PAYMENT_ATTEMPT", att.ID.String())
	if len(outboxRows) != 1 {
		t.Fatalf("expected 1 outbox event, got %d", len(outboxRows))
	}
}

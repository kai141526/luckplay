package fxrates

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

func TestFXRatesSpreadSwingCoSignAndOptimisticLock(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	gen, _ := idgen.NewGenerator(1)

	authRepo := adminauth.NewMemoryRepository()
	authSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{
		AllowDevDualCoSign: true,
		Clock:              clock,
	})
	maker, _ := authSvc.BootstrapOperator(context.Background(), "fx_maker", "FX Maker", "StrongPass123!", false, []string{"TH"}, []string{"SITE_OPS"})
	checker, _ := authSvc.BootstrapOperator(context.Background(), "fx_checker", "FX Checker", "StrongPass123!", false, []string{"TH"}, []string{"RISK_APPROVER"})

	siteRepo := siteconfig.NewMemoryRepository()
	siteSvc := siteconfig.NewService(siteRepo, gen, authSvc, clock)
	_, err := siteSvc.CreateSite(context.Background(), maker, siteconfig.UpsertSiteRequest{
		SiteCode:        "TH",
		SiteNameI18n:    json.RawMessage(`{"en":"Thailand"}`),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
		Languages:       []string{"th", "en"},
		DefaultLanguage: "th",
		IsEnabled:       true,
	}, "req-site")
	if err != nil {
		t.Fatalf("CreateSite failed: %v", err)
	}

	fxRepo := NewMemoryRepository(authRepo, true)
	fxSvc := NewService(fxRepo, siteSvc, authSvc, gen, clock)

	// 1. sell_rate < buy_rate must be rejected
	_, err = fxSvc.PublishRate(context.Background(), maker, "TH", PublishRateRequest{
		ExpectedVersion: 0,
		BuyRateMicro:    35_000_000,
		SellRateMicro:   34_999_999,
	}, "req-bad-spread")
	if !errors.Is(err, ErrInvalidSpread) {
		t.Fatalf("expected ErrInvalidSpread when sell < buy, got %v", err)
	}

	// 2. Initial v1 publish succeeds without co-sign; receipt matches active_version
	rec1, err := fxSvc.PublishRate(context.Background(), maker, "TH", PublishRateRequest{
		ExpectedVersion:      0,
		BuyRateMicro:         34_000_000,
		SellRateMicro:        34_500_000,
		FiatPayoutFeeMinor:   1000,
		USDTTRC20FeeMicroUSD: 1_500_000,
		USDTBEP20FeeMicroUSD: 500_000,
	}, "req-v1")
	if err != nil || rec1.SubmittedVersion != 1 || rec1.ActiveVersion != 1 || rec1.CoSignUsed {
		t.Fatalf("v1 publish failed: %+v err=%v", rec1, err)
	}

	// 3. Stale expected_version=0 returns 409 ErrVersionConflict without overwriting
	if _, err := fxSvc.PublishRate(context.Background(), maker, "TH", PublishRateRequest{
		ExpectedVersion: 0,
		BuyRateMicro:    34_100_000,
		SellRateMicro:   34_600_000,
	}, "req-stale"); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("expected ErrVersionConflict, got %v", err)
	}

	// 4. +3% publish (v2) within 24h succeeds without co-sign
	now = now.Add(2 * time.Hour)
	rec2, err := fxSvc.PublishRate(context.Background(), maker, "TH", PublishRateRequest{
		ExpectedVersion: 1,
		BuyRateMicro:    35_020_000, // +3.0% from 34_000_000
		SellRateMicro:   35_535_000, // +3.0% from 34_500_000
	}, "req-v2")
	if err != nil || rec2.SubmittedVersion != 2 || rec2.ActiveVersion != 2 {
		t.Fatalf("v2 +3%% publish failed: %+v err=%v", rec2, err)
	}

	// 5. Another +3% publish (v3) within 24h -> single step is 3%, but 24h cumulative vs v1 is +6.09% (> 5%) -> MUST require co-sign!
	now = now.Add(2 * time.Hour)
	v3Req := PublishRateRequest{
		ExpectedVersion:      2,
		BuyRateMicro:         36_070_600,
		SellRateMicro:        36_601_050,
		FiatPayoutFeeMinor:   1000,
		USDTTRC20FeeMicroUSD: 1_500_000,
		USDTBEP20FeeMicroUSD: 500_000,
	}
	if _, err := fxSvc.PublishRate(context.Background(), maker, "TH", v3Req, "req-v3-no-cosign"); !errors.Is(err, ErrCoSignRequired) {
		t.Fatalf("expected ErrCoSignRequired for 24h cumulative > 5%% swing, got %v", err)
	}

	// 6. Create 2/2 Dev approval for exact v3 target; distinct checker confirms; v3 succeeds and consumes approval!
	target := BuildFXCoSignTarget("TH", "THB", 3, v3Req, now)
	appr, err := authSvc.CreateDevApproval(context.Background(), maker, adminauth.CreateApprovalRequest{
		SiteCode:      target.SiteCode,
		ActionType:    target.ActionType,
		TargetOrderID: target.OrderID,
		AmountMinor:   target.AmountMinor,
		Currency:      target.Currency,
		DestHash:      target.DestHash,
	}, "req-appr-create")
	if err != nil {
		t.Fatalf("CreateDevApproval failed: %v", err)
	}
	if _, err := authSvc.ConfirmDevApproval(context.Background(), checker, appr.ID, "req-appr-confirm"); err != nil {
		t.Fatalf("ConfirmDevApproval failed: %v", err)
	}

	// Production mode (allowDevDualCoSign=false) MUST reject pre-existing DEV_DUAL_OPERATOR approval at consume time!
	prodFXRepo := NewMemoryRepository(authRepo, false)
	prodFXRepo.bySite["TH"] = append([]RateVersion(nil), fxRepo.bySite["TH"]...)
	prodFXSvc := NewService(prodFXRepo, siteSvc, authSvc, gen, clock)
	v3ProdAttempt := v3Req
	v3ProdAttempt.ApprovalID = &appr.ID
	if _, err := prodFXSvc.PublishRate(context.Background(), maker, "TH", v3ProdAttempt, "req-prod-reject-dev"); !errors.Is(err, ErrInvalidCoSign) {
		t.Fatalf("expected ErrInvalidCoSign when AllowDevDualCoSign=false consumes DEV approval, got %v", err)
	}

	v3Req.ApprovalID = &appr.ID
	rec3, err := fxSvc.PublishRate(context.Background(), maker, "TH", v3Req, "req-v3-cosigned")
	if err != nil || rec3.SubmittedVersion != 3 || rec3.ActiveVersion != 3 || !rec3.CoSignUsed {
		t.Fatalf("v3 co-signed publish failed: %+v err=%v", rec3, err)
	}

	// 7. Reusing the already-consumed approval on v4 (> 5% jump) MUST fail with ErrInvalidCoSign
	v4Req := v3Req
	v4Req.ExpectedVersion = 3
	v4Req.BuyRateMicro = 40_000_000
	v4Req.SellRateMicro = 41_000_000
	if _, err := fxSvc.PublishRate(context.Background(), maker, "TH", v4Req, "req-v4-reuse"); !errors.Is(err, ErrInvalidCoSign) {
		t.Fatalf("expected ErrInvalidCoSign when reusing consumed approval, got %v", err)
	}
}

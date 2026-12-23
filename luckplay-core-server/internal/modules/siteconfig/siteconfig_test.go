package siteconfig

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

func TestSiteIsolationUnconfiguredClosedAndOptimisticLock(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, nil, func() time.Time { return now })

	thOp := adminauth.Operator{ID: 10, Username: "th_ops", AllowedSites: []string{"TH"}}
	sgOp := adminauth.Operator{ID: 11, Username: "sg_ops", AllowedSites: []string{"SG"}}

	// Cross-site creation rejected with ErrSiteForbidden
	_, err := svc.CreateSite(context.Background(), sgOp, UpsertSiteRequest{
		SiteCode:        "TH",
		SiteNameI18n:    json.RawMessage(`{"en":"Thailand","th":"ไทย"}`),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
		Languages:       []string{"th", "en", "zh-Hans", "zh-Hant"},
		DefaultLanguage: "th",
		IsEnabled:       true,
	}, "req-1")
	if !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden for SG op creating TH site, got %v", err)
	}

	// Authorized creation succeeds
	site, err := svc.CreateSite(context.Background(), thOp, UpsertSiteRequest{
		SiteCode:        "TH",
		SiteNameI18n:    json.RawMessage(`{"en":"Thailand","th":"ไทย"}`),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
		Languages:       []string{"th", "en", "zh-Hans", "zh-Hant"},
		DefaultLanguage: "th",
		IsEnabled:       true,
	}, "req-2")
	if err != nil || site.Version != 1 {
		t.Fatalf("CreateSite failed: site=%+v err=%v", site, err)
	}

	// Unconfigured purposes MUST report closed (false) in public bootstrap (T0-6)
	boot, err := svc.GetPublicBootstrap(context.Background(), "TH")
	if err != nil {
		t.Fatalf("GetPublicBootstrap failed: %v", err)
	}
	for _, p := range AllPolicyPurposes {
		if boot.PurposesOpen[string(p)] {
			t.Fatalf("expected unconfigured purpose %s to be closed", p)
		}
	}

	// Publish TOPUP v1 with local Bangkok time (<= now) -> automatically converted to UTC (-7h)
	// Note: now is 2026-12-22 10:00:00 UTC == 17:00:00 Asia/Bangkok.
	pol1, err := svc.PublishPolicy(context.Background(), thOp, "TH", PurposeTopup, PublishPolicyRequest{
		ExpectedVersion:  0,
		ConfigJSON:       json.RawMessage(`{"fiat_enabled":true,"usdt_enabled":true}`),
		EffectiveAtLocal: "2026-12-22 12:00:00",
	}, "req-3")
	if err != nil || pol1.Version != 1 {
		t.Fatalf("PublishPolicy v1 failed: %+v err=%v", pol1, err)
	}
	if pol1.EffectiveAt.Format("2006-01-02 15:04:05") != "2026-12-22 05:00:00" {
		t.Fatalf("expected Bangkok 12:00 -> 05:00 UTC, got %s", pol1.EffectiveAt)
	}

	// Future effective_at_local must be rejected so unscheduled policy cannot prematurely open bootstrap
	if _, err := svc.PublishPolicy(context.Background(), thOp, "TH", PurposeCashout, PublishPolicyRequest{
		ExpectedVersion:  0,
		ConfigJSON:       json.RawMessage(`{"fiat_enabled":true}`),
		EffectiveAtLocal: "2026-12-22 20:00:00", // 13:00 UTC > now 10:00 UTC
	}, "req-future"); !errors.Is(err, ErrInvalidSiteInput) {
		t.Fatalf("expected ErrInvalidSiteInput for future effective_at_local, got %v", err)
	}

	// Stale expected_version=0 conflict returns ErrVersionConflict (409)
	if _, err := svc.PublishPolicy(context.Background(), thOp, "TH", PurposeTopup, PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON:      json.RawMessage(`{"fiat_enabled":false}`),
	}, "req-4"); !errors.Is(err, ErrVersionConflict) {
		t.Fatalf("expected ErrVersionConflict on stale version, got %v", err)
	}

	// Bootstrap now shows ONLY TOPUP open; CASHOUT remains closed; SG site fails closed
	boot2, _ := svc.GetPublicBootstrap(context.Background(), "TH")
	if !boot2.PurposesOpen["TOPUP"] || boot2.PurposesOpen["CASHOUT"] {
		t.Fatalf("unexpected bootstrap open map: %+v", boot2.PurposesOpen)
	}
	if _, err := svc.GetPublicBootstrap(context.Background(), "SG"); !errors.Is(err, ErrSiteDisabled) {
		t.Fatalf("expected unconfigured SG site to fail closed with ErrSiteDisabled, got %v", err)
	}

	// Publish TOPUP v2 with structured channels: only enabled valid channels are exposed in bootstrap
	_, err = svc.PublishPolicy(context.Background(), thOp, "TH", PurposeTopup, PublishPolicyRequest{
		ExpectedVersion: 1,
		ConfigJSON: json.RawMessage(`{
			"enabled": true,
			"quote_ttl_seconds": 900,
			"channels": [
				{"channel_code":"TH_PROMPTPAY","rail":"FIAT","wire_currency":"THB","enabled":true,"min_credit_minor":10000,"max_credit_minor":5000000},
				{"channel_code":"USDT_TRC20","rail":"CRYPTO_USDT","wire_currency":"USD","enabled":false,"min_credit_minor":10000,"max_credit_minor":5000000}
			]
		}`),
	}, "req-5")
	if err != nil {
		t.Fatalf("PublishPolicy v2 failed: %v", err)
	}
	boot3, err := svc.GetPublicBootstrap(context.Background(), "TH")
	if err != nil || len(boot3.TopupChannels) != 1 || boot3.TopupChannels[0].ChannelCode != "TH_PROMPTPAY" || boot3.TopupChannels[0].MinCreditMinor != 10000 {
		t.Fatalf("expected 1 enabled TH_PROMPTPAY channel in bootstrap, got %+v err=%v", boot3.TopupChannels, err)
	}

	// Disabled TOPUP policy closes PurposesOpen["TOPUP"] and empties TopupChannels
	_, err = svc.PublishPolicy(context.Background(), thOp, "TH", PurposeTopup, PublishPolicyRequest{
		ExpectedVersion: 2,
		ConfigJSON:      json.RawMessage(`{"enabled":false,"channels":[{"channel_code":"TH_PROMPTPAY","rail":"FIAT","wire_currency":"THB","enabled":true,"min_credit_minor":10000,"max_credit_minor":5000000}]}`),
	}, "req-6")
	if err != nil {
		t.Fatalf("PublishPolicy v3 failed: %v", err)
	}
	boot4, _ := svc.GetPublicBootstrap(context.Background(), "TH")
	if boot4.PurposesOpen["TOPUP"] || len(boot4.TopupChannels) != 0 {
		t.Fatalf("expected closed TOPUP and empty topup_channels, got open=%v channels=%+v", boot4.PurposesOpen["TOPUP"], boot4.TopupChannels)
	}
}

func TestPackMarginPolicySanityValidation(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, nil, func() time.Time { return now })
	thOp := adminauth.Operator{ID: 10, Username: "th_ops", AllowedSites: []string{"TH"}}

	_, err := svc.CreateSite(context.Background(), thOp, UpsertSiteRequest{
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

	invalidCases := []struct {
		name string
		raw  string
	}{
		{"empty_object", `{}`},
		{"below_5_5_floor", `{"max_deposit_fee_permille":30,"min_target_margin_permille":54}`},
		{"float_value_rejected", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55.5}`},
		{"string_value_rejected", `{"max_deposit_fee_permille":"30","min_target_margin_permille":55}`},
		{"margin_too_high", `{"max_deposit_fee_permille":30,"min_target_margin_permille":501}`},
		{"fee_too_high", `{"max_deposit_fee_permille":201,"min_target_margin_permille":55}`},
		{"negative_fee", `{"max_deposit_fee_permille":-1,"min_target_margin_permille":55}`},
		{"rebate_too_high", `{"max_deposit_fee_permille":30,"rebate_envelope_permille":201,"min_target_margin_permille":55}`},
		{"combined_overhead_absurd", `{"max_deposit_fee_permille":200,"rebate_envelope_permille":200,"min_target_margin_permille":400}`},
		{"cashout_too_low", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55,"cashout_rate_permille":499}`},
		{"sellback_over_1000", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55,"sellback_rate_permille":1001}`},
		{"ship_deadline_zero", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55,"ship_deadline_days":0}`},
		{"ship_deadline_too_high", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55,"ship_deadline_days":31}`},
		{"ship_deadline_float", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55,"ship_deadline_days":7.5}`},
		{"unknown_typo_field", `{"max_deposit_fee_permille":30,"min_target_margin_permille":55,"cashout_rate_permile":800}`},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := svc.PublishPolicy(context.Background(), thOp, "TH", PurposePackMargin, PublishPolicyRequest{
				ExpectedVersion: 0,
				ConfigJSON:      json.RawMessage(tc.raw),
			}, "req-"+tc.name); !errors.Is(err, ErrInvalidSiteInput) {
				t.Fatalf("case %s: expected ErrInvalidSiteInput, got %v", tc.name, err)
			}
		})
	}

	// Valid recommended template succeeds
	pol, err := svc.PublishPolicy(context.Background(), thOp, "TH", PurposePackMargin, PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON: json.RawMessage(`{
			"max_deposit_fee_permille": 30,
			"max_deposit_fee_fixed_minor": 0,
			"rebate_envelope_permille": 24,
			"min_target_margin_permille": 55,
			"cashout_rate_permille": 900,
			"sellback_rate_permille": 930,
			"ship_deadline_days": 7
		}`),
	}, "req-ok")
	if err != nil || pol.Version != 1 {
		t.Fatalf("expected valid PACK_MARGIN publish to succeed, got %+v err=%v", pol, err)
	}

	// Explicit zero rebate sets ZeroRebateExplicit=true
	parsedZero, err := ParseAndValidatePackMarginPolicy(json.RawMessage(`{
		"max_deposit_fee_permille": 20,
		"rebate_envelope_permille": 0,
		"min_target_margin_permille": 80
	}`))
	if err != nil || !parsedZero.ZeroRebateExplicit || parsedZero.RebateEnvelopePermille != 0 || parsedZero.CashoutRatePermille != 900 || parsedZero.SellbackRatePermille != 930 || parsedZero.ShipDeadlineDays != 7 {
		t.Fatalf("unexpected parsed zero-rebate config: %+v err=%v", parsedZero, err)
	}
}

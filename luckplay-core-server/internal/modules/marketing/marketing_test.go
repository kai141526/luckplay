package marketing

import (
	"encoding/json"
	"errors"
	"math"
	"testing"
	"time"
)

func TestStrategyRegistryAndValidation(t *testing.T) {
	reg := NewDefaultStrategyRegistry()

	shipStrat, ok := reg.GetVoucher(VoucherTypeShipping1BoxFree)
	if !ok || shipStrat.ApplyDomain() != ApplyDomainShipping {
		t.Fatalf("expected SHIPPING_1BOX_FREE strategy")
	}
	normShip, err := shipStrat.ValidateAndNormalizeSpec(json.RawMessage(`{"max_discount_minor":15000}`))
	if err != nil {
		t.Fatalf("validate shipping spec: %v", err)
	}
	var shipSpec Shipping1BoxSpec
	if err := json.Unmarshal(normShip, &shipSpec); err != nil || shipSpec.WaiveBoxes != 1 || shipSpec.MaxDiscountMinor != 15000 {
		t.Fatalf("unexpected normalized shipping spec: %s", string(normShip))
	}
	if _, err := shipStrat.ValidateAndNormalizeSpec(json.RawMessage(`{"waive_boxes":2}`)); err == nil {
		t.Fatalf("expected error for waive_boxes=2")
	}

	topupStrat, ok := reg.GetVoucher(VoucherTypeTopupBonus)
	if !ok || topupStrat.ApplyDomain() != ApplyDomainTopup {
		t.Fatalf("expected TOPUP_BONUS strategy")
	}
	if _, err := topupStrat.ValidateAndNormalizeSpec(json.RawMessage(`{"min_topup_minor":5000,"bonus_bps":1000,"max_bonus_minor":20000}`)); err != nil {
		t.Fatalf("unexpected err for valid TOPUP_BONUS spec: %v", err)
	}
	if _, err := topupStrat.ValidateAndNormalizeSpec(json.RawMessage(`{"min_topup_minor":5000,"bonus_bps":6000,"max_bonus_minor":20000}`)); err == nil {
		t.Fatalf("expected error for bonus_bps > 5000")
	}

	cmpStrat, ok := reg.GetCampaign(CampaignTypeTopupBonusPeriod)
	if !ok {
		t.Fatalf("expected TOPUP_BONUS_PERIOD strategy")
	}
	if _, err := cmpStrat.ValidateAndNormalizeRule(json.RawMessage(`{"min_topup_minor":10000,"bonus_bps":500,"max_bonus_minor":15000,"max_uses_per_user":3}`)); err != nil {
		t.Fatalf("unexpected err for valid period rule: %v", err)
	}
	if _, err := cmpStrat.ValidateAndNormalizeRule(json.RawMessage(`{"min_topup_minor":0,"bonus_bps":500,"max_bonus_minor":15000,"max_uses_per_user":3}`)); err == nil {
		t.Fatalf("expected error for min_topup_minor <= 0")
	}
}

func TestComputeShippingDiscountMinor(t *testing.T) {
	// 0-box (sealed-only) parcel MUST be rejected
	if _, _, err := ComputeShippingDiscountMinor(json.RawMessage(`{"waive_boxes":1,"max_discount_minor":0}`), 0, 5000); !errors.Is(err, ErrShippingVoucherNeedsBox) {
		t.Fatalf("expected ErrShippingVoucherNeedsBox, got %v", err)
	}

	// Uncapped 1-box free waives exact 1 box unit fee (never 2 boxes)
	disc, maxCap, err := ComputeShippingDiscountMinor(json.RawMessage(`{"waive_boxes":1,"max_discount_minor":0}`), 3, 5000)
	if err != nil || disc != 5000 || maxCap != 0 {
		t.Fatalf("got disc=%d cap=%d err=%v, want 5000/0/nil", disc, maxCap, err)
	}

	// Capped 1-box free clamps to max_discount_minor
	disc, maxCap, err = ComputeShippingDiscountMinor(json.RawMessage(`{"waive_boxes":1,"max_discount_minor":3500}`), 1, 5000)
	if err != nil || disc != 3500 || maxCap != 3500 {
		t.Fatalf("got disc=%d cap=%d err=%v, want 3500/3500/nil", disc, maxCap, err)
	}
}

func TestExactBigIntBonusAndFXMath(t *testing.T) {
	// Below threshold -> 0
	if got := CalcCappedBpsBonusMinor(9999, 10000, 1000, 5000); got != 0 {
		t.Fatalf("below threshold expected 0, got %d", got)
	}
	// Exact floor(deposit * bps / 10000)
	if got := CalcCappedBpsBonusMinor(12345, 10000, 500, 5000); got != 617 {
		t.Fatalf("expected 617, got %d", got)
	}
	// Capped at max_bonus_minor even on huge deposit (no int64 overflow)
	if got := CalcCappedBpsBonusMinor(math.MaxInt64/2, 10000, 5000, 50000); got != 50000 {
		t.Fatalf("expected cap 50000 without overflow, got %d", got)
	}
	// ProportionalMicroUSD exact & no overflow
	if got := ProportionalMicroUSD(10000, 100000, 28571428); got != 2857142 {
		t.Fatalf("expected 2857142, got %d", got)
	}
	// ConvertMinorToMicroUSDByFX: 350.00 THB (35000 minor, decimals=2) at 35.00 THB/USD (rateMicro=35_000_000) => $10.00 (10_000_000 micro_usd)
	if got := ConvertMinorToMicroUSDByFX(35000, 2, 35_000_000, true); got != 10_000_000 {
		t.Fatalf("expected 10000000 micro_usd, got %d", got)
	}
	// Round-up vs floor on 100.00 THB at 35.00 => 2.857142857... USD
	floorVal := ConvertMinorToMicroUSDByFX(10000, 2, 35_000_000, false)
	ceilVal := ConvertMinorToMicroUSDByFX(10000, 2, 35_000_000, true)
	if floorVal != 2_857_142 || ceilVal != 2_857_143 {
		t.Fatalf("expected floor=2857142 ceil=2857143, got %d/%d", floorVal, ceilVal)
	}
}

func TestArbitrateBestOfTopupBonus(t *testing.T) {
	vID := uint64(99)
	// Strictly non-stacking: pick highest bonus_minor
	best, ok := ArbitrateBestOfTopupBonus([]BonusCandidate{
		{Source: GrantDomainFirstDeposit, BonusMinor: 10000, Priority: 1},
		{Source: GrantDomainTopupPeriod, BonusMinor: 15000, Priority: 2},
		{Source: GrantDomainTopupVoucher, BonusMinor: 12000, Priority: 3, VoucherID: &vID},
	})
	if !ok || best.Source != GrantDomainTopupPeriod || best.BonusMinor != 15000 {
		t.Fatalf("expected TOPUP_PERIOD 15000, got %+v", best)
	}

	// Tie-breaker: lower Priority wins (FIRST_DEPOSIT beats TOPUP_PERIOD beats TOPUP_VOUCHER)
	best, ok = ArbitrateBestOfTopupBonus([]BonusCandidate{
		{Source: GrantDomainTopupVoucher, BonusMinor: 10000, Priority: 3, VoucherID: &vID},
		{Source: GrantDomainTopupPeriod, BonusMinor: 10000, Priority: 2},
		{Source: GrantDomainFirstDeposit, BonusMinor: 10000, Priority: 1},
	})
	if !ok || best.Source != GrantDomainFirstDeposit {
		t.Fatalf("expected tie-breaker FIRST_DEPOSIT, got %+v", best)
	}

	// Empty or zero-value candidates -> found=false
	if _, ok := ArbitrateBestOfTopupBonus([]BonusCandidate{{Source: GrantDomainTopupPeriod, BonusMinor: 0, Priority: 2}}); ok {
		t.Fatalf("expected ok=false for zero-value candidates")
	}
}

func TestSiteWeekBoundsAndSubsidyStats(t *testing.T) {
	// Sunday 2026-06-07 16:30:00 UTC is:
	// - Bangkok (UTC+7): Sunday 23:30 -> week_start 2026-06-01, day_no 7
	// - Kuala Lumpur (UTC+8): Monday 00:30 -> week_start 2026-06-08, day_no 1
	utcT := time.Date(2026, 6, 7, 16, 30, 0, 0, time.UTC)

	wkTH, dayTH, startTH, endTH, err := siteWeekBounds(utcT, "Asia/Bangkok")
	if err != nil || wkTH != "2026-06-01" || dayTH != 7 {
		t.Fatalf("TH week bounds mismatch: wk=%s day=%d err=%v", wkTH, dayTH, err)
	}
	if endTH.Sub(startTH) != 7*24*time.Hour {
		t.Fatalf("expected 7d span, got %v", endTH.Sub(startTH))
	}

	wkMY, dayMY, _, _, err := siteWeekBounds(utcT, "Asia/Kuala_Lumpur")
	if err != nil || wkMY != "2026-06-08" || dayMY != 1 {
		t.Fatalf("MY week bounds mismatch: wk=%s day=%d err=%v", wkMY, dayMY, err)
	}

	if _, err := validateMondayDate("2026-06-01"); err != nil {
		t.Fatalf("2026-06-01 is Monday, got err: %v", err)
	}
	if _, err := validateMondayDate("2026-06-02"); err == nil {
		t.Fatalf("2026-06-02 is Tuesday, expected error")
	}

	svc := &Service{registry: NewDefaultStrategyRegistry()}
	badDays := make([]WeeklyDayConfig, 7)
	for i := 0; i < 7; i++ {
		badDays[i] = WeeklyDayConfig{DayNo: i + 1, RewardType: WeeklyRewardCredits, AmountMinor: 500}
	}
	badDays[6].RewardType = "FREE_PULL"
	if _, err := svc.validateWeeklyDays(badDays); err == nil {
		t.Fatalf("FREE_PULL must be rejected in V1")
	}

	goodDays := make([]WeeklyDayConfig, 7)
	for i := 0; i < 7; i++ {
		goodDays[i] = WeeklyDayConfig{DayNo: i + 1, RewardType: WeeklyRewardCredits, AmountMinor: 1000}
	}
	goodDays[6].AmountMinor = 5000 // total 11000 minor
	if _, err := svc.validateWeeklyDays(goodDays); err != nil {
		t.Fatalf("valid weekly days failed: %v", err)
	}
	total, bps, warn := computeWeeklySubsidyStats(100000, goodDays)
	if total != 11000 || bps != 1100 || !warn {
		t.Fatalf("expected total=11000 bps=1100 warn=true, got %d/%d/%v", total, bps, warn)
	}
	_, bpsSafe, warnSafe := computeWeeklySubsidyStats(200000, goodDays)
	if bpsSafe != 550 || warnSafe {
		t.Fatalf("expected bps=550 warn=false, got %d/%v", bpsSafe, warnSafe)
	}
}

func TestRedeemCodeMaskAndHMAC(t *testing.T) {
	if got := normalizeRedeemCode("  lp26-vip99 "); got != "LP26-VIP99" {
		t.Fatalf("unexpected normalized code: %q", got)
	}
	if !isValidRedeemCodeFormat("LP26-VIP99") || isValidRedeemCodeFormat("ab") || isValidRedeemCodeFormat("BAD CODE!") {
		t.Fatalf("code format validation mismatch")
	}
	if got := maskRedeemCode("LP26VIP88A"); got != "LP****8A" {
		t.Fatalf("expected LP****8A, got %q", got)
	}
	if got := maskRedeemCode("ABCD"); got != "****" {
		t.Fatalf("short code should mask completely, got %q", got)
	}
	svc := &Service{codeHMACKey: "test-hmac-secret-key-32-bytes-long"}
	h1 := svc.computeRedeemCodeHMAC("LP26VIP88A")
	h2 := svc.computeRedeemCodeHMAC("LP26VIP88A")
	h3 := svc.computeRedeemCodeHMAC("LP26VIP88B")
	if len(h1) != 64 || h1 != h2 || h1 == h3 {
		t.Fatalf("HMAC invariance failed: h1=%s h3=%s", h1, h3)
	}
}

func TestCanonicalizeJSONMySQL8Invariance(t *testing.T) {
	goCompact := json.RawMessage(`{"voucher_type":"SHIPPING_1BOX_FREE","title":"1-Box Free","expire_days":10,"spec":{"waive_boxes":1,"max_discount_minor":0}}`)
	// MySQL 8 JSON column reorders keys by length then lexicographically and injects spaces
	mysql8Fmt := json.RawMessage(`{"spec": {"waive_boxes": 1, "max_discount_minor": 0}, "title": "1-Box Free", "expire_days": 10, "voucher_type": "SHIPPING_1BOX_FREE"}`)
	if canonicalizeJSON(goCompact) != canonicalizeJSON(mysql8Fmt) {
		t.Fatalf("canonical JSON mismatch:\ngo:    %s\nmysql: %s", canonicalizeJSON(goCompact), canonicalizeJSON(mysql8Fmt))
	}
}

func TestNoBudgetConversionWithoutFX(t *testing.T) {
	for _, ok := range []bool{false, true} {
		amount, err := new(Service).minorToMicroUSD(10000, 2, fxSnapInfo{}, ok, true)
		if amount != 0 || err != ErrFXUnavailable {
			t.Fatalf("got %d, %v", amount, err)
		}
	}
}

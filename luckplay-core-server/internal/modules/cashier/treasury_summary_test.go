package cashier

import (
	"context"
	"testing"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/platform/idgen"
)

func TestGetTreasurySummary_AggregatesSiteAndPlatformRails(t *testing.T) {
	ctx := context.Background()
	gen, _ := idgen.NewGenerator(1)
	now := time.Date(2026, 6, 1, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }

	cfg := &stubConfigProvider{
		sites: map[string]SiteContext{
			"TH": {SiteCode: "TH", Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2, IANATimezone: "Asia/Bangkok"},
			"MY": {SiteCode: "MY", Currency: "MYR", DisplaySymbol: "RM", DisplayDecimals: 2, IANATimezone: "Asia/Kuala_Lumpur"},
		},
		fxRates: map[string]FXSnapshot{
			"TH": {ID: 1, Version: 1, BuyRateMicro: 35_000_000, SellRateMicro: 35_500_000},
		},
	}
	repo := NewMemoryRepository()
	svc := NewService(repo, cfg, &stubPayinHub{}, gen, clock)

	if _, err := svc.SeedTreasuryReserve(ctx, "TH", ledger.RailFiat, 10_000_000_000, "op:admin"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SeedTreasuryReserve(ctx, "TH", ledger.RailCryptoUSDT, 5_000_000_000, "op:admin"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SeedTreasuryReserve(ctx, "MY", ledger.RailFiat, 2_000_000_000, "op:admin"); err != nil {
		t.Fatal(err)
	}

	sum, err := svc.GetTreasurySummary(ctx, "TH", func(string) bool { return true })
	if err != nil {
		t.Fatalf("GetTreasurySummary failed: %v", err)
	}
	if sum.UnencumberedReserveMicroUSD != 15_000_000_000 {
		t.Fatalf("expected TH reserve 15B micro_usd, got %d", sum.UnencumberedReserveMicroUSD)
	}
	if sum.BuyRateMicro != 35_000_000 || sum.SellRateMicro != 35_500_000 {
		t.Fatalf("expected FX rates 35M/35.5M, got %d/%d", sum.BuyRateMicro, sum.SellRateMicro)
	}
	if len(sum.Rails) != 2 || sum.Rails[0].UnencumberedReserveMicroUSD != 10_000_000_000 || sum.Rails[1].UnencumberedReserveMicroUSD != 5_000_000_000 {
		t.Fatalf("unexpected rails: %+v", sum.Rails)
	}
	if sum.PlatformTotals.TotalReserveMicroUSD != 17_000_000_000 ||
		sum.PlatformTotals.FiatReserveMicroUSD != 12_000_000_000 ||
		sum.PlatformTotals.CryptoUSDTReserveMicroUSD != 5_000_000_000 {
		t.Fatalf("unexpected platform totals: %+v", sum.PlatformTotals)
	}

	// Site-restricted operator sees only TH in platform totals
	sumTHOnly, err := svc.GetTreasurySummary(ctx, "TH", func(s string) bool { return s == "TH" })
	if err != nil {
		t.Fatal(err)
	}
	if sumTHOnly.PlatformTotals.TotalReserveMicroUSD != 15_000_000_000 || sumTHOnly.PlatformTotals.SiteCount != 1 {
		t.Fatalf("site isolation failed: %+v", sumTHOnly.PlatformTotals)
	}
}

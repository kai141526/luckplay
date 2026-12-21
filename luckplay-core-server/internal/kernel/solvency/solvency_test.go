package solvency

import (
	"errors"
	"sync"
	"testing"
)

func TestDualCoverSiteAndRailBoundaries(t *testing.T) {
	// Exact 110% boundary: reserve=1100, liability=1000 -> 10*1100 == 11*1000 -> PASS
	site := SiteState{SiteCode: "TH", UnencumberedReserveMicroUSD: 1100}
	fiat := RailCoverBucket{SiteCode: "TH", Rail: RailFiat, UnencumberedReserveMicroUSD: 1100}

	t.Run("exact 110% on both site and rail passes", func(t *testing.T) {
		ns, nr, err := CheckDualCover(site, fiat, 1000, 1000)
		if err != nil {
			t.Fatalf("expected exact 110%% to pass, got %v", err)
		}
		if ns.OrderPreReservedMicroUSD != 1000 || nr.CommittedLiabilityMicroUSD != 1000 {
			t.Fatalf("unexpected updated state: site=%+v rail=%+v", ns, nr)
		}
	})

	t.Run("1 micro_usd over 110% boundary fails site cover", func(t *testing.T) {
		if _, _, err := CheckDualCover(site, fiat, 1001, 1000); !errors.Is(err, ErrSolvencyGuardHold) {
			t.Fatalf("expected ErrSolvencyGuardHold, got %v", err)
		}
	})

	t.Run("site cover >= 110% but target rail < 110% fails", func(t *testing.T) {
		richSite := SiteState{SiteCode: "TH", UnencumberedReserveMicroUSD: 100_000}
		thinRail := RailCoverBucket{SiteCode: "TH", Rail: RailCryptoUSDT, UnencumberedReserveMicroUSD: 1099}
		if _, _, err := CheckDualCover(richSite, thinRail, 1000, 1000); !errors.Is(err, ErrSolvencyGuardHold) {
			t.Fatalf("expected ErrSolvencyGuardHold when rail cover < 110%%, got %v", err)
		}
	})

	t.Run("cross-site mismatch is rejected", func(t *testing.T) {
		sgRail := RailCoverBucket{SiteCode: "SG", Rail: RailFiat, UnencumberedReserveMicroUSD: 100_000}
		if _, _, err := CheckDualCover(site, sgRail, 100, 100); !errors.Is(err, ErrSiteMismatch) {
			t.Fatalf("expected ErrSiteMismatch, got %v", err)
		}
	})

	t.Run("all 6 liability buckets are included in denominator", func(t *testing.T) {
		full := SiteState{
			SiteCode:                          "TH",
			UnencumberedReserveMicroUSD:       660, // exact 110% of 600
			EligibleKeptCeilingMicroUSD:       100,
			LockedPromoCeilingMicroUSD:        100,
			OrderPreReservedMicroUSD:          100,
			InflightPayoutsMicroUSD:           100,
			HoldPayablesMicroUSD:              100,
			UnprocuredFuturesExposureMicroUSD: 100,
		}
		if !full.HasSufficientCover() {
			t.Fatalf("expected 660 reserve over 600 total liability to pass")
		}
		full.UnprocuredFuturesExposureMicroUSD = 101
		if full.HasSufficientCover() {
			t.Fatalf("expected 660 reserve over 601 total liability to fail")
		}
	})
}

func TestMaxOutcomeLiabilityDeltaAndConcurrentChecks(t *testing.T) {
	delta, err := MaxOutcomeLiabilityDelta([][]int64{
		{100, 200},
		{500, 300},
		{50},
	})
	if err != nil || delta != 800 {
		t.Fatalf("expected worst-case 800, got %d err=%v", delta, err)
	}

	site := SiteState{SiteCode: "MY", UnencumberedReserveMicroUSD: 11_000}
	rail := RailCoverBucket{SiteCode: "MY", Rail: RailFiat, UnencumberedReserveMicroUSD: 11_000}
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, _, err := CheckDualCover(site, rail, 10_000, 10_000); err != nil {
				t.Errorf("concurrent CheckDualCover failed: %v", err)
			}
		}()
	}
	wg.Wait()
}

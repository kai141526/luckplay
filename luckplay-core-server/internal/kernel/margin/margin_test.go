package margin

import (
	"errors"
	"math"
	"testing"
)

func TestCompilePoolVersionMultiCountryFloorAndTarget(t *testing.T) {
	// Pack price = 1000 minor THB (e.g. 10.00 THB), maxDepositFee = 0, rebate = 2.4% (24 permille).
	// With 5.5% floor (55 permille), max expected cost = 92.1% = 921 minor.
	// With 10.0% site target (100 permille), max expected cost = 87.6% = 876 minor.
	makeReq := func(costMinor, costUSD int64, targetMargin int64) CompilePoolRequest {
		return CompilePoolRequest{
			PackID:    101,
			PackMode:  PackModeVending,
			VersionNo: 1,
			Items: []PoolItemInput{
				{
					SKUId:                     1,
					WarehouseID:               10,
					PricingResolved:           true,
					Weight:                    50_000_000,
					MaxLandedDeliverMicroUSD:  costUSD,
					CompiledMaxCashMicroUSD:   costUSD,
					CompiledMaxCreditMicroUSD: costUSD,
					CurrencyCaps: []CurrencyItemCap{
						{Currency: "THB", MaxLandedDeliverMinor: costMinor, CompiledMaxCashMinor: costMinor, CompiledMaxCreditMinor: costMinor},
						{Currency: "USD", MaxLandedDeliverMinor: costUSD, CompiledMaxCashMinor: costUSD, CompiledMaxCreditMinor: costUSD},
					},
				},
				{
					SKUId:                     2,
					WarehouseID:               10,
					PricingResolved:           true,
					Weight:                    50_000_000,
					MaxLandedDeliverMicroUSD:  costUSD,
					CompiledMaxCashMicroUSD:   costUSD,
					CompiledMaxCreditMicroUSD: costUSD,
					CurrencyCaps: []CurrencyItemCap{
						{Currency: "THB", MaxLandedDeliverMinor: costMinor, CompiledMaxCashMinor: costMinor, CompiledMaxCreditMinor: costMinor},
						{Currency: "USD", MaxLandedDeliverMinor: costUSD, CompiledMaxCashMinor: costUSD, CompiledMaxCreditMinor: costUSD},
					},
				},
			},
			SitePrices: []SitePackPricing{
				{
					SiteCode:             "TH",
					Currency:             "THB",
					PackPriceMinor:       1000,
					MaxDepositFeeMinor:   0,
					PackPriceMicroUSD:    1000,
					MaxDepositFeeMicroUSD: 0,
					TargetMarginPermille: targetMargin,
				},
			},
		}
	}

	t.Run("exact 5.5% floor passes", func(t *testing.T) {
		compiled, err := CompilePoolVersion(makeReq(921, 921, 0))
		if err != nil {
			t.Fatalf("expected exact 5.5%% boundary to pass, got %v", err)
		}
		if compiled.PoolHash == "" || compiled.TotalWeight != TotalWeightScale {
			t.Fatalf("unexpected compiled pool: %+v", compiled)
		}
		if compiled.Items[0].TicketRangeStart != 1 || compiled.Items[0].TicketRangeEnd != 50_000_000 ||
			compiled.Items[1].TicketRangeStart != 50_000_001 || compiled.Items[1].TicketRangeEnd != 100_000_000 {
			t.Fatalf("unexpected ticket ranges: %+v", compiled.Items)
		}
	})

	t.Run("1 minor unit below 5.5% floor is hard-rejected", func(t *testing.T) {
		if _, err := CompilePoolVersion(makeReq(922, 922, 0)); !errors.Is(err, ErrInsufficientNetMargin) {
			t.Fatalf("expected ErrInsufficientNetMargin, got %v", err)
		}
	})

	t.Run("site configured target margin below 5.5% floor is rejected", func(t *testing.T) {
		if _, err := CompilePoolVersion(makeReq(800, 800, 50)); !errors.Is(err, ErrMarginFloorViolation) {
			t.Fatalf("expected ErrMarginFloorViolation, got %v", err)
		}
	})

	t.Run("above 5.5% but below higher site target (10%) is rejected", func(t *testing.T) {
		// 900 cost -> 7.6% margin (> 5.5% floor, but < 10% site target!)
		if _, err := CompilePoolVersion(makeReq(900, 900, 100)); !errors.Is(err, ErrInsufficientNetMargin) {
			t.Fatalf("expected ErrInsufficientNetMargin for site 10%% target, got %v", err)
		}
		// 876 cost -> exact 10% margin passes
		if _, err := CompilePoolVersion(makeReq(876, 876, 100)); err != nil {
			t.Fatalf("expected exact 10%% site target to pass, got %v", err)
		}
	})

	t.Run("singleton forbidden in VENDING", func(t *testing.T) {
		req := makeReq(800, 800, 0)
		req.Items[0].IsSingleton = true
		if _, err := CompilePoolVersion(req); !errors.Is(err, ErrSingletonForbidden) {
			t.Fatalf("expected ErrSingletonForbidden, got %v", err)
		}
	})

	t.Run("int64 overflow in margin+rebate permille cannot bypass 5.5% floor", func(t *testing.T) {
		req := makeReq(1500, 1500, math.MaxInt64)
		req.SitePrices[0].RebateEnvelopePermille = math.MaxInt64
		if _, err := CompilePoolVersion(req); !errors.Is(err, ErrInsufficientNetMargin) {
			t.Fatalf("expected ErrInsufficientNetMargin on permille overflow, got %v", err)
		}
	})
}

func TestStrategyAZeroDenominatorAndSubOneTicketGuard(t *testing.T) {
	// Equal-cost 10/10 -> 8/12 causes sum(B_j) == 0 -> must reject with alert and no weights.
	_, alert, err := RebalanceStrategyA(1, []StrategyAItem{
		{SKUId: 1, InitialWeight: 50_000_000, InitialCMaxMicroUSD: 10_000_000, NewCMaxMicroUSD: 8_000_000},
		{SKUId: 2, InitialWeight: 50_000_000, InitialCMaxMicroUSD: 10_000_000, NewCMaxMicroUSD: 12_000_000},
	}, 9_000_000)
	if !errors.Is(err, ErrStrategyAUnsolvable) || alert == nil || alert.Category != "STRATEGY_A_UNSOLVABLE" {
		t.Fatalf("expected ErrStrategyAUnsolvable + alert for zero-denominator case, got err=%v alert=%+v", err, alert)
	}

	// Normal solvable rebalance keeps total weights == 1e8 and actual expected cost <= target.
	res, alert, err := RebalanceStrategyA(2, []StrategyAItem{
		{SKUId: 1, InitialWeight: 80_000_000, InitialCMaxMicroUSD: 5_000_000, NewCMaxMicroUSD: 5_000_000},
		{SKUId: 2, InitialWeight: 20_000_000, InitialCMaxMicroUSD: 25_000_000, NewCMaxMicroUSD: 30_000_000},
	}, 9_000_000)
	if err != nil || alert != nil {
		t.Fatalf("expected solvable Strategy A rebalance, got err=%v alert=%+v", err, alert)
	}
	if res.NewWeightsBySKU[1]+res.NewWeightsBySKU[2] != TotalWeightScale {
		t.Fatalf("weights do not sum to 1e8: %+v", res.NewWeightsBySKU)
	}
	if res.ActualExpectedCostUSD > 9_000_000 {
		t.Fatalf("actual expected cost %d exceeds target", res.ActualExpectedCostUSD)
	}

	// Extreme price spike pushing non-floor weight < 1 ticket must be rejected.
	_, alert, err = RebalanceStrategyA(3, []StrategyAItem{
		{SKUId: 1, InitialWeight: 99_999_999, InitialCMaxMicroUSD: 1_000_000, NewCMaxMicroUSD: 1_000_000},
		{SKUId: 2, InitialWeight: 1, InitialCMaxMicroUSD: 2_000_000, NewCMaxMicroUSD: 10_000_000_000_000},
	}, 1_000_001)
	if !errors.Is(err, ErrStrategyAUnsolvable) || alert == nil {
		t.Fatalf("expected ErrStrategyAUnsolvable when weight < 1 ticket, got err=%v alert=%+v", err, alert)
	}
}

func TestOracleSymmetricGateAndProvablyFairMapping(t *testing.T) {
	// Crash <= 70% prev triggers stop & grace revocation
	dec, err := EvaluateOraclePriceBand(OraclePriceTick{
		SKUId: 7, PrevMicroUSD: 1000, Peak3dMicroUSD: 1000, Trough3dMicroUSD: 900, NewMicroUSD: 700,
	})
	if err != nil || dec.Band != BandCrashStopDisable || !dec.DisabledForGacha || !dec.RevokeSupersededGrace {
		t.Fatalf("expected crash stop, got %+v err=%v", dec, err)
	}

	// Surge >= 130% prev on futures SKU freezes prev AND disables gacha
	decF, err := EvaluateOraclePriceBand(OraclePriceTick{
		SKUId: 8, IsFutures: true, PrevMicroUSD: 1000, Peak3dMicroUSD: 1000, Trough3dMicroUSD: 900, NewMicroUSD: 1300,
	})
	if err != nil || decF.Band != BandSurgeHoldManual || !decF.DisabledForGacha || decF.EffectiveApprovedMicro != 1000 {
		t.Fatalf("expected futures surge disable, got %+v err=%v", decF, err)
	}

	// Zero trough3d must fail closed (cannot silently skip 1.50x surge gate)
	if _, err := EvaluateOraclePriceBand(OraclePriceTick{
		SKUId: 9, PrevMicroUSD: 1000, Peak3dMicroUSD: 1000, Trough3dMicroUSD: 0, NewMicroUSD: 1200,
	}); !errors.Is(err, ErrNegativeOrZeroValue) {
		t.Fatalf("expected ErrNegativeOrZeroValue for zero Trough3dMicroUSD, got %v", err)
	}

	// Provably Fair determinism
	t1, h1, err := DeriveProvablyFairTicket("server-secret-seed", "player-seed", 0)
	t2, h2, _ := DeriveProvablyFairTicket("server-secret-seed", "player-seed", 0)
	if err != nil || t1 != t2 || h1 != h2 || t1 < 1 || t1 > TotalWeightScale {
		t.Fatalf("unexpected fairness output: t1=%d t2=%d err=%v", t1, t2, err)
	}
}

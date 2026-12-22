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

	// Provably Fair determinism & byte-for-byte parity with Web offline verifier (HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8)
	golden := []struct {
		serverSeed string
		clientSeed string
		nonce      int64
		wantTicket int64
		wantHMAC   string
	}{
		{
			serverSeed: "3b47bece06d8a06803839788fb26122acb7024b90d8feef2aff4304d8034cc4a",
			clientSeed: "collector-kl-20261207",
			nonce:      0,
			wantTicket: 94024959,
			wantHMAC:   "8e93f76716c863fea00d91987369fb1e51ba2116154d3e3e7eac4c4e5721008a",
		},
		{
			serverSeed: "3b47bece06d8a06803839788fb26122acb7024b90d8feef2aff4304d8034cc4a",
			clientSeed: "collector-kl-20261207",
			nonce:      41,
			wantTicket: 240865,
			wantHMAC:   "55cc8511bf226fe074f1d484ff678fa4ea76bc345a3f9c007b7cb5c0118fab61",
		},
		{
			serverSeed: "c2e03a400d2fb582a4d652962722f3f041f0901f49d229ba86732d993ab923cf",
			clientSeed: "collector-kl-20261207",
			nonce:      1,
			wantTicket: 1507686,
			wantHMAC:   "f947a8af58e4a26544a6c452cd90b35d7bafd22075ab13216ef4985de3ce6b28",
		},
		{
			serverSeed: "server-secret-seed",
			clientSeed: "player-seed",
			nonce:      0,
			wantTicket: 29960297,
			wantHMAC:   "35e5c91acb8890684cf6f0195c9f3e286e55cd70b89f776763fffe13281d68b1",
		},
	}
	for _, tc := range golden {
		gotTicket, gotHMAC, err := DeriveProvablyFairTicket(tc.serverSeed, tc.clientSeed, tc.nonce)
		if err != nil || gotTicket != tc.wantTicket || gotHMAC != tc.wantHMAC {
			t.Fatalf("fairness golden mismatch (nonce=%d): got ticket=%d hmac=%s err=%v; want ticket=%d hmac=%s",
				tc.nonce, gotTicket, gotHMAC, err, tc.wantTicket, tc.wantHMAC)
		}
	}
	// Verify 53-bit upper bound & exact multiple of 1e8 rejection threshold
	if FairnessRejectLimit%uint64(TotalWeightScale) != 0 || FairnessRejectLimit >= (1<<53) {
		t.Fatalf("invalid FairnessRejectLimit: %d", FairnessRejectLimit)
	}
	if maxU53 := extractU53([]byte{0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff}); maxU53 != (1<<53)-1 || maxU53 < FairnessRejectLimit {
		t.Fatalf("expected all-ones 53-bit extract to be >= FairnessRejectLimit, got %d", maxU53)
	}
}

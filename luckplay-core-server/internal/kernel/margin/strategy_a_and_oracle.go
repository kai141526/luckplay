package margin

import (
	"fmt"
	"math/big"
	"sort"
)

type StrategyAItem struct {
	SKUId               int64
	InitialWeight       int64
	InitialCMaxMicroUSD int64
	NewCMaxMicroUSD     int64
}

type StrategyAResult struct {
	BaselineFloorSKUId    int64
	NewWeightsBySKU       map[int64]int64
	ActualExpectedCostUSD int64 // Guaranteed <= TargetExpectedCostMicroUSD
}

type RiskAlert struct {
	Category string // "STRATEGY_A_UNSOLVABLE", "ORACLE_CRASH_STOP", "ORACLE_SURGE_HOLD"
	Severity string // "WARN", "CRITICAL"
	RefID    string
	Reason   string
}

// RebalanceStrategyA implements the exact deterministic Strategy A integer weight rebalancer (T0-5):
//  1. Baseline f = item with minimum InitialCMaxMicroUSD (tie-breaker: SKUId ASC).
//  2. Excess budget B_i = w_i^init * (C_i^init - C_f^init).
//  3. Hold & Alert (zero new PoolHash!) if \sum_{j!=f} B_j <= 0 (e.g. equal-cost 10/10 -> 8/12),
//     or C_f^new >= E_target, or any i != f has C_i^new <= C_f^new.
//  4. \tilde{w}_i = floor( ((E_target - C_f^new) * B_i * 100,000,000) / ((\sum_{j!=f} B_j) * (C_i^new - C_f^new)) ).
//  5. Hold & Alert if any \tilde{w}_i < 1 or \sum_{i!=f} \tilde{w}_i >= 100,000,000.
//  6. w_f^new = 100,000,000 - \sum_{i!=f} \tilde{w}_i (floor remainder goes to lowest-cost floor f).
func RebalanceStrategyA(packID int64, items []StrategyAItem, targetExpectedCostMicroUSD int64) (StrategyAResult, *RiskAlert, error) {
	holdAlert := func(reason string) (StrategyAResult, *RiskAlert, error) {
		return StrategyAResult{}, &RiskAlert{
			Category: "STRATEGY_A_UNSOLVABLE",
			Severity: "WARN",
			RefID:    fmt.Sprintf("pack-%d", packID),
			Reason:   reason,
		}, ErrStrategyAUnsolvable
	}

	if len(items) < 2 || targetExpectedCostMicroUSD <= 0 {
		return holdAlert("fewer than 2 items or non-positive target expected cost")
	}

	sorted := append([]StrategyAItem(nil), items...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].SKUId < sorted[j].SKUId })

	var initWeightSum int64
	seen := make(map[int64]bool, len(sorted))
	floorIdx := 0
	for i, it := range sorted {
		if it.SKUId <= 0 || seen[it.SKUId] || it.InitialWeight <= 0 || it.InitialCMaxMicroUSD < 0 || it.NewCMaxMicroUSD < 0 {
			return holdAlert("invalid SKU, duplicate SKU, non-positive initial weight, or negative cost")
		}
		if it.InitialWeight > TotalWeightScale || initWeightSum > TotalWeightScale-it.InitialWeight {
			return StrategyAResult{}, nil, ErrWeightSumMismatch
		}
		seen[it.SKUId] = true
		initWeightSum += it.InitialWeight
		if it.InitialCMaxMicroUSD < sorted[floorIdx].InitialCMaxMicroUSD ||
			(it.InitialCMaxMicroUSD == sorted[floorIdx].InitialCMaxMicroUSD && it.SKUId < sorted[floorIdx].SKUId) {
			floorIdx = i
		}
	}
	if initWeightSum != TotalWeightScale {
		return StrategyAResult{}, nil, ErrWeightSumMismatch
	}

	floor := sorted[floorIdx]
	if floor.NewCMaxMicroUSD >= targetExpectedCostMicroUSD {
		return holdAlert("baseline floor new C_max >= E_target")
	}

	bByIdx := make([]*big.Int, len(sorted))
	sumB := new(big.Int)
	for i, it := range sorted {
		if i == floorIdx {
			continue
		}
		if it.NewCMaxMicroUSD <= floor.NewCMaxMicroUSD {
			return holdAlert("non-baseline item new C_max <= baseline floor new C_max")
		}
		diffInit := it.InitialCMaxMicroUSD - floor.InitialCMaxMicroUSD
		if diffInit < 0 {
			return holdAlert("negative initial excess budget B_i")
		}
		bi := new(big.Int).Mul(big.NewInt(it.InitialWeight), big.NewInt(diffInit))
		bByIdx[i] = bi
		sumB.Add(sumB, bi)
	}

	if sumB.Sign() <= 0 {
		return holdAlert("sum of non-baseline initial excess budgets B_j <= 0")
	}

	targetHeadroom := big.NewInt(targetExpectedCostMicroUSD - floor.NewCMaxMicroUSD)
	scaleBig := big.NewInt(TotalWeightScale)

	newWeights := make(map[int64]int64, len(sorted))
	var nonFloorWeightSum int64

	for i, it := range sorted {
		if i == floorIdx {
			continue
		}
		num := new(big.Int).Mul(targetHeadroom, bByIdx[i])
		num.Mul(num, scaleBig)

		den := new(big.Int).Mul(sumB, big.NewInt(it.NewCMaxMicroUSD-floor.NewCMaxMicroUSD))

		wTildeBig := new(big.Int).Div(num, den)
		if wTildeBig.Cmp(big.NewInt(1)) < 0 || wTildeBig.Cmp(scaleBig) >= 0 {
			return holdAlert(fmt.Sprintf("computed weight for sku %d is < 1 or >= 100,000,000", it.SKUId))
		}
		wTilde := wTildeBig.Int64()
		if nonFloorWeightSum >= TotalWeightScale-wTilde {
			return holdAlert("sum of non-baseline weights >= 100,000,000")
		}
		nonFloorWeightSum += wTilde
		newWeights[it.SKUId] = wTilde
	}

	newWeights[floor.SKUId] = TotalWeightScale - nonFloorWeightSum

	costNum := new(big.Int)
	for _, it := range sorted {
		w := newWeights[it.SKUId]
		costNum.Add(costNum, new(big.Int).Mul(big.NewInt(w), big.NewInt(it.NewCMaxMicroUSD)))
	}
	actualExp := new(big.Int).Div(costNum, scaleBig).Int64()

	return StrategyAResult{
		BaselineFloorSKUId:    floor.SKUId,
		NewWeightsBySKU:       newWeights,
		ActualExpectedCostUSD: actualExp,
	}, nil, nil
}

type OracleBand string

const (
	BandCrashStopDisable  OracleBand = "PRIORITY_1_CRASH_STOP"
	BandSurgeHoldManual   OracleBand = "PRIORITY_2_SURGE_HOLD"
	BandNormalNightlyRoll OracleBand = "PRIORITY_3_NORMAL_NIGHTLY"
	BandManualImmuneHold  OracleBand = "MANUAL_IMMUNE_HOLD"
)

type OraclePriceTick struct {
	SKUId            int64
	IsFutures        bool // Futures SKUs also stop gacha inclusion on surge hold (T0-5)
	OracleImmune     bool
	ConfidenceTier   string // "HIGH", "MEDIUM", "LOW_MANUAL_ONLY"
	PrevMicroUSD     int64
	Peak3dMicroUSD   int64
	Trough3dMicroUSD int64
	NewMicroUSD      int64
}

type OracleGateDecision struct {
	Band                   OracleBand
	DisabledForGacha       bool
	RevokeSupersededGrace  bool
	EffectiveApprovedMicro int64
	ScheduleNightlyRoll    bool
	Alert                  *RiskAlert
}

// EvaluateOraclePriceBand implements the exhaustive mutually-exclusive 3-band price gate (T0-5)
// using pure *big.Int cross-multiplication (zero floating-point operations):
//   - Priority 1 (Crash): V_new <= 0.60 * V_peak_3d OR V_new <= 0.70 * V_prev
//     -> disabled_for_gacha = true + revoke 30s grace + ORACLE_CRASH_STOP.
//   - Priority 2 (Surge): V_new >= 1.30 * V_prev OR V_new >= 1.50 * V_trough_3d
//     -> freeze V_prev; if IsFutures, also disabled_for_gacha = true + revoke 30s grace; emit ORACLE_SURGE_HOLD.
//   - Priority 3 (Normal): schedule nightly Strategy A PoolVersion + 1 cutover.
func EvaluateOraclePriceBand(tick OraclePriceTick) (OracleGateDecision, error) {
	if tick.SKUId <= 0 || tick.PrevMicroUSD <= 0 || tick.Peak3dMicroUSD <= 0 || tick.Trough3dMicroUSD <= 0 || tick.NewMicroUSD <= 0 || tick.Trough3dMicroUSD > tick.Peak3dMicroUSD {
		return OracleGateDecision{}, ErrNegativeOrZeroValue
	}
	if tick.OracleImmune || tick.ConfidenceTier == "LOW_MANUAL_ONLY" {
		return OracleGateDecision{
			Band:                   BandManualImmuneHold,
			EffectiveApprovedMicro: tick.PrevMicroUSD,
		}, nil
	}

	vNew100 := new(big.Int).Mul(big.NewInt(100), big.NewInt(tick.NewMicroUSD))
	peak60 := new(big.Int).Mul(big.NewInt(60), big.NewInt(tick.Peak3dMicroUSD))
	prev70 := new(big.Int).Mul(big.NewInt(70), big.NewInt(tick.PrevMicroUSD))
	prev130 := new(big.Int).Mul(big.NewInt(130), big.NewInt(tick.PrevMicroUSD))

	// Priority 1: crash stop (inclusive <=).
	if vNew100.Cmp(peak60) <= 0 || vNew100.Cmp(prev70) <= 0 {
		return OracleGateDecision{
			Band:                   BandCrashStopDisable,
			DisabledForGacha:       true,
			RevokeSupersededGrace:  true,
			EffectiveApprovedMicro: tick.PrevMicroUSD,
			Alert: &RiskAlert{
				Category: "ORACLE_CRASH_STOP",
				Severity: "CRITICAL",
				RefID:    fmt.Sprintf("sku-%d", tick.SKUId),
				Reason:   fmt.Sprintf("crash stop triggered: prev=%d peak3d=%d new=%d", tick.PrevMicroUSD, tick.Peak3dMicroUSD, tick.NewMicroUSD),
			},
		}, nil
	}

	trough150 := new(big.Int).Mul(big.NewInt(150), big.NewInt(tick.Trough3dMicroUSD))

	// Priority 2: surge hold (inclusive >=).
	if vNew100.Cmp(prev130) >= 0 || (trough150.Sign() > 0 && vNew100.Cmp(trough150) >= 0) {
		return OracleGateDecision{
			Band:                   BandSurgeHoldManual,
			DisabledForGacha:       tick.IsFutures,
			RevokeSupersededGrace:  tick.IsFutures,
			EffectiveApprovedMicro: tick.PrevMicroUSD,
			Alert: &RiskAlert{
				Category: "ORACLE_SURGE_HOLD",
				Severity: "WARN",
				RefID:    fmt.Sprintf("sku-%d", tick.SKUId),
				Reason:   fmt.Sprintf("surge hold triggered: prev=%d trough3d=%d new=%d futures=%t", tick.PrevMicroUSD, tick.Trough3dMicroUSD, tick.NewMicroUSD, tick.IsFutures),
			},
		}, nil
	}

	// Priority 3: normal band -> nightly Strategy A cutover.
	return OracleGateDecision{
		Band:                   BandNormalNightlyRoll,
		EffectiveApprovedMicro: tick.NewMicroUSD,
		ScheduleNightlyRoll:    true,
	}, nil
}

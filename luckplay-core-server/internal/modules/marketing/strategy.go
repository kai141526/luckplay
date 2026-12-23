package marketing

import (
	"encoding/json"
	"fmt"
	"math/big"
	"strings"
)

// ==================== Pluggable Strategy Registry (0-DDL future extensibility) ====================

// VoucherStrategy validates a voucher's benefit_spec_json and computes its exact integer benefit.
type VoucherStrategy interface {
	VoucherType() string
	ApplyDomain() string
	ValidateAndNormalizeSpec(raw json.RawMessage) (json.RawMessage, error)
}

// CampaignStrategy validates a campaign's rule_config_json.
type CampaignStrategy interface {
	CampaignType() string
	ValidateAndNormalizeRule(raw json.RawMessage) (json.RawMessage, error)
}

// StrategyRegistry holds all registered voucher and campaign strategies.
type StrategyRegistry struct {
	vouchers  map[string]VoucherStrategy
	campaigns map[string]CampaignStrategy
}

func NewDefaultStrategyRegistry() *StrategyRegistry {
	r := &StrategyRegistry{
		vouchers:  make(map[string]VoucherStrategy),
		campaigns: make(map[string]CampaignStrategy),
	}
	r.RegisterVoucher(Shipping1BoxFreeStrategy{})
	r.RegisterVoucher(TopupBonusVoucherStrategy{})
	r.RegisterCampaign(TopupBonusPeriodStrategy{})
	return r
}

func (r *StrategyRegistry) RegisterVoucher(s VoucherStrategy) {
	r.vouchers[strings.ToUpper(strings.TrimSpace(s.VoucherType()))] = s
}

func (r *StrategyRegistry) RegisterCampaign(s CampaignStrategy) {
	r.campaigns[strings.ToUpper(strings.TrimSpace(s.CampaignType()))] = s
}

func (r *StrategyRegistry) GetVoucher(voucherType string) (VoucherStrategy, bool) {
	s, ok := r.vouchers[strings.ToUpper(strings.TrimSpace(voucherType))]
	return s, ok
}

func (r *StrategyRegistry) GetCampaign(campaignType string) (CampaignStrategy, bool) {
	s, ok := r.campaigns[strings.ToUpper(strings.TrimSpace(campaignType))]
	return s, ok
}

// ---- Strategy 1: SHIPPING_1BOX_FREE ----

type Shipping1BoxFreeStrategy struct{}

func (Shipping1BoxFreeStrategy) VoucherType() string { return VoucherTypeShipping1BoxFree }
func (Shipping1BoxFreeStrategy) ApplyDomain() string { return ApplyDomainShipping }

func (Shipping1BoxFreeStrategy) ValidateAndNormalizeSpec(raw json.RawMessage) (json.RawMessage, error) {
	var spec Shipping1BoxSpec
	if len(raw) > 0 && string(raw) != "null" {
		if err := json.Unmarshal(raw, &spec); err != nil {
			return nil, fmt.Errorf("%w: invalid SHIPPING_1BOX_FREE spec: %v", ErrInvalidInput, err)
		}
	}
	if spec.WaiveBoxes == 0 {
		spec.WaiveBoxes = 1
	}
	if spec.WaiveBoxes != 1 {
		return nil, fmt.Errorf("%w: SHIPPING_1BOX_FREE waive_boxes must be 1 in V1", ErrInvalidInput)
	}
	if spec.MaxDiscountMinor < 0 {
		return nil, fmt.Errorf("%w: max_discount_minor must be >= 0", ErrInvalidInput)
	}
	out, err := json.Marshal(spec)
	return out, err
}

// ComputeShippingDiscountMinor computes exact integer discount for SHIPPING_1BOX_FREE.
// Strictly rejects 0-box (sealed-only) parcels and never offsets sealed piece fees or insurance.
func ComputeShippingDiscountMinor(specJSON json.RawMessage, boxCount int, boxFeeUnitMinor int64) (int64, int64, error) {
	if boxCount <= 0 {
		return 0, 0, ErrShippingVoucherNeedsBox
	}
	if boxFeeUnitMinor < 0 {
		return 0, 0, fmt.Errorf("%w: negative boxFeeUnitMinor", ErrInvalidInput)
	}
	var spec Shipping1BoxSpec
	if len(specJSON) > 0 {
		if err := json.Unmarshal(specJSON, &spec); err != nil {
			return 0, 0, fmt.Errorf("%w: parse shipping voucher spec: %v", ErrInvalidInput, err)
		}
	}
	discount := boxFeeUnitMinor
	if spec.MaxDiscountMinor > 0 && discount > spec.MaxDiscountMinor {
		discount = spec.MaxDiscountMinor
	}
	return discount, spec.MaxDiscountMinor, nil
}

// ---- Strategy 2: TOPUP_BONUS Voucher ----

type TopupBonusVoucherStrategy struct{}

func (TopupBonusVoucherStrategy) VoucherType() string { return VoucherTypeTopupBonus }
func (TopupBonusVoucherStrategy) ApplyDomain() string { return ApplyDomainTopup }

func (TopupBonusVoucherStrategy) ValidateAndNormalizeSpec(raw json.RawMessage) (json.RawMessage, error) {
	var spec TopupBonusSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		return nil, fmt.Errorf("%w: invalid TOPUP_BONUS spec: %v", ErrInvalidInput, err)
	}
	if spec.MinTopupMinor < 0 || spec.BonusBps < 1 || spec.BonusBps > 5000 || spec.MaxBonusMinor <= 0 {
		return nil, fmt.Errorf("%w: TOPUP_BONUS requires min_topup_minor>=0, bonus_bps in 1..5000, max_bonus_minor>0", ErrInvalidInput)
	}
	return json.Marshal(spec)
}

// ---- Strategy 3: TOPUP_BONUS_PERIOD Campaign ----

type TopupBonusPeriodStrategy struct{}

func (TopupBonusPeriodStrategy) CampaignType() string { return CampaignTypeTopupBonusPeriod }

func (TopupBonusPeriodStrategy) ValidateAndNormalizeRule(raw json.RawMessage) (json.RawMessage, error) {
	var rule TopupBonusPeriodRule
	if err := json.Unmarshal(raw, &rule); err != nil {
		return nil, fmt.Errorf("%w: invalid TOPUP_BONUS_PERIOD rule: %v", ErrInvalidInput, err)
	}
	if rule.MinTopupMinor <= 0 || rule.BonusBps < 1 || rule.BonusBps > 5000 || rule.MaxBonusMinor <= 0 || rule.MaxUsesPerUser < 1 {
		return nil, fmt.Errorf("%w: TOPUP_BONUS_PERIOD requires min_topup_minor>0, bonus_bps in 1..5000, max_bonus_minor>0, max_uses_per_user>=1", ErrInvalidInput)
	}
	return json.Marshal(rule)
}

// ==================== Exact *big.Int Bonus Calculation & Best-Of Arbitrator ====================

// CalcCappedBpsBonusMinor computes floor(depositMinor * bonusBps / 10000) capped at maxBonusMinor with zero floats.
func CalcCappedBpsBonusMinor(depositMinor, minTopupMinor, bonusBps, maxBonusMinor int64) int64 {
	if depositMinor <= 0 || depositMinor < minTopupMinor || bonusBps <= 0 || maxBonusMinor <= 0 {
		return 0
	}
	num := new(big.Int).Mul(big.NewInt(depositMinor), big.NewInt(bonusBps))
	quot := new(big.Int).Quo(num, big.NewInt(10000))
	if !quot.IsInt64() {
		return maxBonusMinor
	}
	val := quot.Int64()
	if val > maxBonusMinor {
		return maxBonusMinor
	}
	if val < 0 {
		return 0
	}
	return val
}

// MinorToMicroUSD converts local minor amount into micro_usd using exact *big.Int given deposit's frozen ratio,
// or sellRateMicro (local minor per 1 USD * 1e6) when FX snapshot is provided.
// Ratio formula: floor(amountMinor * refMicroUSD / refMinor), min 1 when amountMinor > 0.
func ProportionalMicroUSD(amountMinor, refMinor, refMicroUSD int64) int64 {
	if amountMinor <= 0 || refMinor <= 0 || refMicroUSD <= 0 {
		return 0
	}
	num := new(big.Int).Mul(big.NewInt(amountMinor), big.NewInt(refMicroUSD))
	q := new(big.Int).Quo(num, big.NewInt(refMinor))
	if !q.IsInt64() {
		return 0
	}
	out := q.Int64()
	if out <= 0 {
		return 1
	}
	return out
}

// ConvertMinorToMicroUSDByFX converts local minor amount to micro_usd using displayDecimals and rateMicro
// (local currency units * 1e6 per 1 USD, matching cnf_fx_rate_versions.sell_rate_micro / buy_rate_micro).
// Formula: ceil(amountMinor * 10^6 * 10^6 / (rateMicro * 10^displayDecimals)) for conservative budget guarantee,
// or floor when ceil=false.
func ConvertMinorToMicroUSDByFX(amountMinor int64, displayDecimals uint8, rateMicro int64, roundUp bool) int64 {
	if amountMinor <= 0 || rateMicro <= 0 {
		return 0
	}
	pow10 := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(displayDecimals)), nil)
	num := new(big.Int).Mul(big.NewInt(amountMinor), big.NewInt(1_000_000_000_000)) // 1e12
	den := new(big.Int).Mul(big.NewInt(rateMicro), pow10)
	q, rem := new(big.Int).QuoRem(num, den, new(big.Int))
	if roundUp && rem.Sign() > 0 {
		q.Add(q, big.NewInt(1))
	}
	if !q.IsInt64() {
		return 0
	}
	out := q.Int64()
	if out <= 0 {
		return 1
	}
	return out
}

// BonusCandidate represents a single evaluated top-up incentive option for Best-Of arbitration.
type BonusCandidate struct {
	Source         string // FIRST_DEPOSIT | TOPUP_PERIOD | TOPUP_VOUCHER
	CampaignID     string
	Label          string
	EscrowPoolCode string
	BonusMinor     int64
	Priority       int // tie-breaker: lower wins (1=FIRST_DEPOSIT, 2=TOPUP_PERIOD, 3=TOPUP_VOUCHER)
	VoucherID      *uint64
}

// ArbitrateBestOfTopupBonus selects the single highest-value candidate (strictly non-stacking).
func ArbitrateBestOfTopupBonus(candidates []BonusCandidate) (BonusCandidate, bool) {
	var best BonusCandidate
	found := false
	for _, c := range candidates {
		if c.BonusMinor <= 0 {
			continue
		}
		if !found || c.BonusMinor > best.BonusMinor || (c.BonusMinor == best.BonusMinor && c.Priority < best.Priority) {
			best = c
			found = true
		}
	}
	return best, found
}

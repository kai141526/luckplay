package siteconfig

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

const (
	PackMarginHardFloorPermille = 55  // 5.5% mandatory T0-5 kernel floor
	PackMarginMaxTargetPermille = 500 // 50.0% sanity ceiling to block operator typos
	PackMarginMaxFeePermille    = 200 // 20.0% max payment deposit fee sanity ceiling
	PackMarginMaxRebatePermille = 200 // 20.0% max marketing rebate envelope sanity ceiling
	PackMarginMaxTotalOverhead  = 800 // fee + rebate + target margin must stay strictly < 80%
	PackMarginMinExitPermille   = 500 // 50.0% min cashout / sellback rate sanity floor
	PackMarginMaxExitPermille   = 1000
	PackMarginMaxFixedFeeMinor  = 1_000_000_000

	DefaultPackRebatePermille   = 24  // 2.4%
	DefaultPackCashoutPermille  = 900 // 90.0%
	DefaultPackSellbackPermille = 930 // 93.0%

	DefaultShipDeadlineDays = 7  // D-012/D-021 default 7-day shipping request window
	MinShipDeadlineDays     = 1  // min 1 day
	MaxShipDeadlineDays     = 30 // max 30 days sanity ceiling
)

// PackMarginPolicyConfig holds exact integer permille (1/1000) margin parameters and vault shipping window for a site.
// Zero floats (T0-2): 55 = 5.5%, 24 = 2.4%, 900 = 90.0%, 930 = 93.0%, ship_deadline_days = 7.
type PackMarginPolicyConfig struct {
	MaxDepositFeePermille   int64 `json:"max_deposit_fee_permille"`
	MaxDepositFeeFixedMinor int64 `json:"max_deposit_fee_fixed_minor"`
	RebateEnvelopePermille  int64 `json:"rebate_envelope_permille"`
	ZeroRebateExplicit      bool  `json:"-"`
	MinTargetMarginPermille int64 `json:"min_target_margin_permille"`
	CashoutRatePermille     int64 `json:"cashout_rate_permille"`
	SellbackRatePermille    int64 `json:"sellback_rate_permille"`
	ShipDeadlineDays        int64 `json:"ship_deadline_days"`
}

// ParseAndValidatePackMarginPolicy parses and strictly validates a PACK_MARGIN site policy JSON.
// Rejects non-integer / float values (T0-2), missing required fields, T0-5 floor violations (< 55),
// and absurd operator inputs outside safe operational bounds.
func ParseAndValidatePackMarginPolicy(raw json.RawMessage) (PackMarginPolicyConfig, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: PACK_MARGIN config_json cannot be empty", ErrInvalidSiteInput)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var obj map[string]any
	if err := dec.Decode(&obj); err != nil || obj == nil {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: PACK_MARGIN config_json must be a JSON object", ErrInvalidSiteInput)
	}
	allowedKeys := map[string]bool{
		"max_deposit_fee_permille":    true,
		"max_deposit_fee_fixed_minor": true,
		"rebate_envelope_permille":    true,
		"min_target_margin_permille":  true,
		"cashout_rate_permille":       true,
		"sellback_rate_permille":      true,
		"ship_deadline_days":          true,
	}
	for k := range obj {
		if !allowedKeys[k] {
			return PackMarginPolicyConfig{}, fmt.Errorf("%w: PACK_MARGIN contains unknown field %q", ErrInvalidSiteInput, k)
		}
	}

	parseIntField := func(key string, required bool, defVal int64) (int64, bool, error) {
		v, exists := obj[key]
		if !exists || v == nil {
			if required {
				return 0, false, fmt.Errorf("%w: PACK_MARGIN missing required integer field %q", ErrInvalidSiteInput, key)
			}
			return defVal, false, nil
		}
		num, ok := v.(json.Number)
		if !ok {
			return 0, true, fmt.Errorf("%w: PACK_MARGIN field %q must be an exact integer (no floats/strings)", ErrInvalidSiteInput, key)
		}
		s := strings.TrimSpace(num.String())
		if s == "" || strings.ContainsAny(s, ".eE") {
			return 0, true, fmt.Errorf("%w: PACK_MARGIN field %q must be an exact integer, got %q", ErrInvalidSiteInput, key, s)
		}
		iv, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return 0, true, fmt.Errorf("%w: PACK_MARGIN field %q invalid integer %q", ErrInvalidSiteInput, key, s)
		}
		return iv, true, nil
	}

	maxFee, _, err := parseIntField("max_deposit_fee_permille", true, 0)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if maxFee < 0 || maxFee > PackMarginMaxFeePermille {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: max_deposit_fee_permille must be within 0..%d (0%%..20%%), got %d", ErrInvalidSiteInput, PackMarginMaxFeePermille, maxFee)
	}

	fixedFee, _, err := parseIntField("max_deposit_fee_fixed_minor", false, 0)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if fixedFee < 0 || fixedFee > PackMarginMaxFixedFeeMinor {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: max_deposit_fee_fixed_minor must be within 0..%d, got %d", ErrInvalidSiteInput, PackMarginMaxFixedFeeMinor, fixedFee)
	}

	rebate, rebatePresent, err := parseIntField("rebate_envelope_permille", false, DefaultPackRebatePermille)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if rebate < 0 || rebate > PackMarginMaxRebatePermille {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: rebate_envelope_permille must be within 0..%d (0%%..20%%), got %d", ErrInvalidSiteInput, PackMarginMaxRebatePermille, rebate)
	}

	minMargin, _, err := parseIntField("min_target_margin_permille", true, 0)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if minMargin < PackMarginHardFloorPermille || minMargin > PackMarginMaxTargetPermille {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: min_target_margin_permille must be within %d..%d (5.5%%..50%%), got %d", ErrInvalidSiteInput, PackMarginHardFloorPermille, PackMarginMaxTargetPermille, minMargin)
	}

	if maxFee+rebate+minMargin >= PackMarginMaxTotalOverhead {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: combined max_deposit_fee_permille(%d)+rebate_envelope_permille(%d)+min_target_margin_permille(%d) must be < %d", ErrInvalidSiteInput, maxFee, rebate, minMargin, PackMarginMaxTotalOverhead)
	}

	cashout, _, err := parseIntField("cashout_rate_permille", false, DefaultPackCashoutPermille)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if cashout < PackMarginMinExitPermille || cashout > PackMarginMaxExitPermille {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: cashout_rate_permille must be within %d..%d (50%%..100%%), got %d", ErrInvalidSiteInput, PackMarginMinExitPermille, PackMarginMaxExitPermille, cashout)
	}

	sellback, _, err := parseIntField("sellback_rate_permille", false, DefaultPackSellbackPermille)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if sellback < PackMarginMinExitPermille || sellback > PackMarginMaxExitPermille {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: sellback_rate_permille must be within %d..%d (50%%..100%%), got %d", ErrInvalidSiteInput, PackMarginMinExitPermille, PackMarginMaxExitPermille, sellback)
	}

	shipDays, _, err := parseIntField("ship_deadline_days", false, DefaultShipDeadlineDays)
	if err != nil {
		return PackMarginPolicyConfig{}, err
	}
	if shipDays < MinShipDeadlineDays || shipDays > MaxShipDeadlineDays {
		return PackMarginPolicyConfig{}, fmt.Errorf("%w: ship_deadline_days must be within %d..%d days, got %d", ErrInvalidSiteInput, MinShipDeadlineDays, MaxShipDeadlineDays, shipDays)
	}

	return PackMarginPolicyConfig{
		MaxDepositFeePermille:   maxFee,
		MaxDepositFeeFixedMinor: fixedFee,
		RebateEnvelopePermille:  rebate,
		ZeroRebateExplicit:      rebatePresent && rebate == 0,
		MinTargetMarginPermille: minMargin,
		CashoutRatePermille:     cashout,
		SellbackRatePermille:    sellback,
		ShipDeadlineDays:        shipDays,
	}, nil
}

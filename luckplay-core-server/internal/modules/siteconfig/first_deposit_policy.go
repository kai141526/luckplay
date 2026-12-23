package siteconfig

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

const (
	FirstDepositMaxBonusBps             = 5000 // 50.00% sanity ceiling
	FirstDepositMaxShippingVouchers     = 3
	FirstDepositDefaultVoucherDays      = 30
	FirstDepositMaxVoucherDays          = 365
	FirstDepositDefaultGuaranteeMicroUS = 5_000_000 // $5 default guarantee cap if unspecified when voucher enabled
)

// FirstDepositPolicyConfig holds exact integer parameters for FIRST_DEPOSIT unlock & optional welcome perks (T0-2 zero floats).
type FirstDepositPolicyConfig struct {
	Enabled                          bool   `json:"enabled"`
	MinQualifyingMinor               int64  `json:"min_qualifying_minor"`
	BonusEnabled                     bool   `json:"bonus_enabled"`
	BonusBps                         int64  `json:"bonus_bps"`
	MaxBonusMinor                    int64  `json:"max_bonus_minor"`
	BonusShippingVouchers            int64  `json:"bonus_shipping_vouchers"`
	ShippingVoucherExpireDays        int64  `json:"shipping_voucher_expire_days"`
	ShippingVoucherGuaranteeMicroUSD int64  `json:"shipping_voucher_guarantee_micro_usd"`
	EscrowPoolCode                   string `json:"escrow_pool_code"`
	ShowTopBannerHint                bool   `json:"show_top_banner_hint"`
}

// ParseAndValidateFirstDepositPolicy strictly validates a FIRST_DEPOSIT policy JSON with zero floats.
func ParseAndValidateFirstDepositPolicy(raw json.RawMessage) (FirstDepositPolicyConfig, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT config_json cannot be empty", ErrInvalidSiteInput)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var obj map[string]any
	if err := dec.Decode(&obj); err != nil || obj == nil {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT config_json must be a JSON object", ErrInvalidSiteInput)
	}

	allowed := map[string]bool{
		"enabled":                              true,
		"min_qualifying_minor":                 true,
		"bonus_enabled":                        true,
		"bonus_bps":                            true,
		"max_bonus_minor":                      true,
		"bonus_shipping_vouchers":              true,
		"shipping_voucher_expire_days":         true,
		"shipping_voucher_guarantee_micro_usd": true,
		"escrow_pool_code":                     true,
		"show_top_banner_hint":                 true,
	}
	for k := range obj {
		if !allowed[k] {
			return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT contains unknown field %q", ErrInvalidSiteInput, k)
		}
	}

	parseBool := func(key string, def bool) (bool, error) {
		v, ok := obj[key]
		if !ok || v == nil {
			return def, nil
		}
		b, ok := v.(bool)
		if !ok {
			return false, fmt.Errorf("%w: FIRST_DEPOSIT field %q must be boolean", ErrInvalidSiteInput, key)
		}
		return b, nil
	}
	parseInt := func(key string, required bool, def int64) (int64, error) {
		v, ok := obj[key]
		if !ok || v == nil {
			if required {
				return 0, fmt.Errorf("%w: FIRST_DEPOSIT missing required integer field %q", ErrInvalidSiteInput, key)
			}
			return def, nil
		}
		num, ok := v.(json.Number)
		if !ok {
			return 0, fmt.Errorf("%w: FIRST_DEPOSIT field %q must be integer", ErrInvalidSiteInput, key)
		}
		s := strings.TrimSpace(num.String())
		if strings.ContainsAny(s, ".eE") {
			return 0, fmt.Errorf("%w: FIRST_DEPOSIT field %q must be exact integer (no floats)", ErrInvalidSiteInput, key)
		}
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return 0, fmt.Errorf("%w: FIRST_DEPOSIT field %q invalid integer", ErrInvalidSiteInput, key)
		}
		return n, nil
	}
	parseStr := func(key string) (string, error) {
		v, ok := obj[key]
		if !ok || v == nil {
			return "", nil
		}
		s, ok := v.(string)
		if !ok {
			return "", fmt.Errorf("%w: FIRST_DEPOSIT field %q must be string", ErrInvalidSiteInput, key)
		}
		return strings.TrimSpace(s), nil
	}

	enabled, err := parseBool("enabled", false)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	minQual, err := parseInt("min_qualifying_minor", true, 0)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	if enabled && minQual <= 0 {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT min_qualifying_minor must be > 0 when enabled", ErrInvalidSiteInput)
	}
	if minQual < 0 {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT min_qualifying_minor must be >= 0", ErrInvalidSiteInput)
	}

	bonusEnabled, err := parseBool("bonus_enabled", false)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	bonusBps, err := parseInt("bonus_bps", false, 0)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	maxBonus, err := parseInt("max_bonus_minor", false, 0)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	shipVouchers, err := parseInt("bonus_shipping_vouchers", false, 0)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	shipDays, err := parseInt("shipping_voucher_expire_days", false, FirstDepositDefaultVoucherDays)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	shipGuarantee, err := parseInt("shipping_voucher_guarantee_micro_usd", false, 0)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	poolCode, err := parseStr("escrow_pool_code")
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}
	showHint, err := parseBool("show_top_banner_hint", false)
	if err != nil {
		return FirstDepositPolicyConfig{}, err
	}

	if bonusBps < 0 || bonusBps > FirstDepositMaxBonusBps {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT bonus_bps must be in 0..%d", ErrInvalidSiteInput, FirstDepositMaxBonusBps)
	}
	if maxBonus < 0 || shipVouchers < 0 || shipVouchers > FirstDepositMaxShippingVouchers {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT invalid bonus_shipping_vouchers or max_bonus_minor", ErrInvalidSiteInput)
	}
	if shipDays < 1 || shipDays > FirstDepositMaxVoucherDays {
		return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT shipping_voucher_expire_days must be in 1..%d", ErrInvalidSiteInput, FirstDepositMaxVoucherDays)
	}
	if bonusEnabled {
		if poolCode == "" {
			return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT escrow_pool_code is required when bonus_enabled=true", ErrInvalidSiteInput)
		}
		if bonusBps == 0 && shipVouchers == 0 {
			return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT bonus_enabled=true requires bonus_bps > 0 or bonus_shipping_vouchers > 0", ErrInvalidSiteInput)
		}
		if bonusBps > 0 && maxBonus <= 0 {
			return FirstDepositPolicyConfig{}, fmt.Errorf("%w: FIRST_DEPOSIT max_bonus_minor must be > 0 when bonus_bps > 0", ErrInvalidSiteInput)
		}
		if shipVouchers > 0 && shipGuarantee <= 0 {
			shipGuarantee = FirstDepositDefaultGuaranteeMicroUS
		}
	}

	return FirstDepositPolicyConfig{
		Enabled:                          enabled,
		MinQualifyingMinor:               minQual,
		BonusEnabled:                     bonusEnabled,
		BonusBps:                         bonusBps,
		MaxBonusMinor:                    maxBonus,
		BonusShippingVouchers:            shipVouchers,
		ShippingVoucherExpireDays:        shipDays,
		ShippingVoucherGuaranteeMicroUSD: shipGuarantee,
		EscrowPoolCode:                   poolCode,
		ShowTopBannerHint:                showHint,
	}, nil
}

package siteconfig

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

const (
	CashoutMinQuoteTTLSec       = 60
	CashoutMaxQuoteTTLSec       = 1800
	CashoutDefaultQuoteTTLSec   = 600
	CashoutMinBatchItems        = 1
	CashoutMaxBatchItems        = 200
	CashoutDefaultMaxBatchItems = 50
	CashoutMaxThresholdMicroUSD = 100_000_000_000_000 // $100,000,000 sanity cap
)

// CashoutChannelConfig defines a single enabled/disabled cashout payout channel for a country site.
type CashoutChannelConfig struct {
	ChannelCode    string `json:"channel_code"`
	Rail           string `json:"rail"`              // FIAT | CRYPTO_USDT
	Network        string `json:"network,omitempty"` // TRC20 | BEP20 (required for CRYPTO_USDT, empty for FIAT)
	MinPayoutMinor int64  `json:"min_payout_minor"`  // minimum gross minor per leg
	MaxPayoutMinor int64  `json:"max_payout_minor"`  // 0 = unlimited; else >= min_payout_minor
	Enabled        bool   `json:"enabled"`
}

// CashoutPolicyConfig defines site-scoped cashout rules & T0-3 4-tier approval thresholds (all exact integers, zero floats).
type CashoutPolicyConfig struct {
	Channels                 []CashoutChannelConfig `json:"channels"`
	QuoteTTLSeconds          int64                  `json:"quote_ttl_seconds"`
	MaxBatchItems            int64                  `json:"max_batch_items"`
	AutoSingleMaxMicroUSD    int64                  `json:"auto_single_max_micro_usd"`
	Auto24hUserMaxMicroUSD   int64                  `json:"auto_24h_user_max_micro_usd"`
	Auto24hDestMaxMicroUSD   int64                  `json:"auto_24h_dest_max_micro_usd"`
	CoSignSingleMinMicroUSD  int64                  `json:"cosign_single_min_micro_usd"`
	CoSign24hUserMinMicroUSD int64                  `json:"cosign_24h_user_min_micro_usd"`
	CoSign24hDestMinMicroUSD int64                  `json:"cosign_24h_dest_min_micro_usd"`
	DailyNetOutflowCapMicro  int64                  `json:"daily_net_outflow_cap_micro_usd"`
}

// ParseAndValidateCashoutPolicy parses and strictly validates a CASHOUT site policy JSON.
// Enforces zero floats (T0-2), valid channels/rails/networks, and sane ordered thresholds.
func ParseAndValidateCashoutPolicy(raw json.RawMessage) (CashoutPolicyConfig, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT config_json cannot be empty", ErrInvalidSiteInput)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var obj map[string]any
	if err := dec.Decode(&obj); err != nil || obj == nil {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT config_json must be a JSON object", ErrInvalidSiteInput)
	}
	allowedKeys := map[string]bool{
		"channels":                        true,
		"quote_ttl_seconds":               true,
		"max_batch_items":                 true,
		"auto_single_max_micro_usd":       true,
		"auto_24h_user_max_micro_usd":     true,
		"auto_24h_dest_max_micro_usd":     true,
		"cosign_single_min_micro_usd":     true,
		"cosign_24h_user_min_micro_usd":   true,
		"cosign_24h_dest_min_micro_usd":   true,
		"daily_net_outflow_cap_micro_usd": true,
	}
	for k := range obj {
		if !allowedKeys[k] {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT contains unknown field %q", ErrInvalidSiteInput, k)
		}
	}

	parseIntField := func(m map[string]any, key string, required bool, defVal int64) (int64, error) {
		v, ok := m[key]
		if !ok || v == nil {
			if required {
				return 0, fmt.Errorf("%w: CASHOUT missing required integer field %q", ErrInvalidSiteInput, key)
			}
			return defVal, nil
		}
		num, ok := v.(json.Number)
		if !ok {
			return 0, fmt.Errorf("%w: CASHOUT field %q must be an exact integer", ErrInvalidSiteInput, key)
		}
		s := strings.TrimSpace(num.String())
		if s == "" || strings.ContainsAny(s, ".eE") {
			return 0, fmt.Errorf("%w: CASHOUT field %q must be an exact integer, got %q", ErrInvalidSiteInput, key, s)
		}
		iv, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return 0, fmt.Errorf("%w: CASHOUT field %q invalid integer %q", ErrInvalidSiteInput, key, s)
		}
		return iv, nil
	}

	rawChannels, ok := obj["channels"].([]any)
	if !ok || len(rawChannels) == 0 {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT requires non-empty channels array", ErrInvalidSiteInput)
	}
	seenCodes := make(map[string]bool, len(rawChannels))
	channels := make([]CashoutChannelConfig, 0, len(rawChannels))
	for i, elem := range rawChannels {
		cm, ok := elem.(map[string]any)
		if !ok || cm == nil {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channels[%d] must be an object", ErrInvalidSiteInput, i)
		}
		allowedChanKeys := map[string]bool{
			"channel_code":     true,
			"rail":             true,
			"network":          true,
			"min_payout_minor": true,
			"max_payout_minor": true,
			"enabled":          true,
		}
		for ck := range cm {
			if !allowedChanKeys[ck] {
				return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channels[%d] contains unknown field %q", ErrInvalidSiteInput, i, ck)
			}
		}
		code, _ := cm["channel_code"].(string)
		code = strings.ToUpper(strings.TrimSpace(code))
		if len(code) < 3 || len(code) > 32 {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channels[%d].channel_code invalid", ErrInvalidSiteInput, i)
		}
		if seenCodes[code] {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT duplicate channel_code %q", ErrInvalidSiteInput, code)
		}
		seenCodes[code] = true

		rail, _ := cm["rail"].(string)
		rail = strings.ToUpper(strings.TrimSpace(rail))
		if rail != "FIAT" && rail != "CRYPTO_USDT" {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channel %q invalid rail %q", ErrInvalidSiteInput, code, rail)
		}
		network, _ := cm["network"].(string)
		network = strings.ToUpper(strings.TrimSpace(network))
		if rail == "FIAT" && network != "" {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT FIAT channel %q must not set network", ErrInvalidSiteInput, code)
		}
		if rail == "CRYPTO_USDT" && network != "TRC20" && network != "BEP20" {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT CRYPTO_USDT channel %q requires network TRC20 or BEP20", ErrInvalidSiteInput, code)
		}
		minPayout, err := parseIntField(cm, "min_payout_minor", true, 0)
		if err != nil || minPayout <= 0 {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channel %q min_payout_minor must be > 0", ErrInvalidSiteInput, code)
		}
		maxPayout, err := parseIntField(cm, "max_payout_minor", false, 0)
		if err != nil || maxPayout < 0 || (maxPayout > 0 && maxPayout < minPayout) {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channel %q max_payout_minor must be 0 or >= min_payout_minor", ErrInvalidSiteInput, code)
		}
		enabled, ok := cm["enabled"].(bool)
		if !ok {
			return CashoutPolicyConfig{}, fmt.Errorf("%w: CASHOUT channel %q enabled must be boolean", ErrInvalidSiteInput, code)
		}
		channels = append(channels, CashoutChannelConfig{
			ChannelCode:    code,
			Rail:           rail,
			Network:        network,
			MinPayoutMinor: minPayout,
			MaxPayoutMinor: maxPayout,
			Enabled:        enabled,
		})
	}

	quoteTTL, err := parseIntField(obj, "quote_ttl_seconds", false, CashoutDefaultQuoteTTLSec)
	if err != nil || quoteTTL < CashoutMinQuoteTTLSec || quoteTTL > CashoutMaxQuoteTTLSec {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: quote_ttl_seconds must be within %d..%d", ErrInvalidSiteInput, CashoutMinQuoteTTLSec, CashoutMaxQuoteTTLSec)
	}
	maxBatch, err := parseIntField(obj, "max_batch_items", false, CashoutDefaultMaxBatchItems)
	if err != nil || maxBatch < CashoutMinBatchItems || maxBatch > CashoutMaxBatchItems {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: max_batch_items must be within %d..%d", ErrInvalidSiteInput, CashoutMinBatchItems, CashoutMaxBatchItems)
	}

	autoSingle, err := parseIntField(obj, "auto_single_max_micro_usd", true, 0)
	if err != nil || autoSingle < 0 || autoSingle > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: auto_single_max_micro_usd out of bounds", ErrInvalidSiteInput)
	}
	autoUser24, err := parseIntField(obj, "auto_24h_user_max_micro_usd", true, 0)
	if err != nil || autoUser24 < autoSingle || autoUser24 > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: auto_24h_user_max_micro_usd must be >= auto_single_max_micro_usd", ErrInvalidSiteInput)
	}
	autoDest24, err := parseIntField(obj, "auto_24h_dest_max_micro_usd", true, 0)
	if err != nil || autoDest24 < autoSingle || autoDest24 > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: auto_24h_dest_max_micro_usd must be >= auto_single_max_micro_usd", ErrInvalidSiteInput)
	}

	cosignSingle, err := parseIntField(obj, "cosign_single_min_micro_usd", true, 0)
	if err != nil || cosignSingle <= autoSingle || cosignSingle > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: cosign_single_min_micro_usd must be > auto_single_max_micro_usd", ErrInvalidSiteInput)
	}
	cosignUser24, err := parseIntField(obj, "cosign_24h_user_min_micro_usd", true, 0)
	if err != nil || cosignUser24 <= autoUser24 || cosignUser24 > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: cosign_24h_user_min_micro_usd must be > auto_24h_user_max_micro_usd", ErrInvalidSiteInput)
	}
	cosignDest24, err := parseIntField(obj, "cosign_24h_dest_min_micro_usd", true, 0)
	if err != nil || cosignDest24 <= autoDest24 || cosignDest24 > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: cosign_24h_dest_min_micro_usd must be > auto_24h_dest_max_micro_usd", ErrInvalidSiteInput)
	}
	dailyCap, err := parseIntField(obj, "daily_net_outflow_cap_micro_usd", true, 0)
	if err != nil || dailyCap <= 0 || dailyCap > CashoutMaxThresholdMicroUSD {
		return CashoutPolicyConfig{}, fmt.Errorf("%w: daily_net_outflow_cap_micro_usd must be > 0", ErrInvalidSiteInput)
	}

	return CashoutPolicyConfig{
		Channels:                 channels,
		QuoteTTLSeconds:          quoteTTL,
		MaxBatchItems:            maxBatch,
		AutoSingleMaxMicroUSD:    autoSingle,
		Auto24hUserMaxMicroUSD:   autoUser24,
		Auto24hDestMaxMicroUSD:   autoDest24,
		CoSignSingleMinMicroUSD:  cosignSingle,
		CoSign24hUserMinMicroUSD: cosignUser24,
		CoSign24hDestMinMicroUSD: cosignDest24,
		DailyNetOutflowCapMicro:  dailyCap,
	}, nil
}

// FindEnabledChannel returns the matching enabled cashout channel config if present.
func (c CashoutPolicyConfig) FindEnabledChannel(code string) (CashoutChannelConfig, bool) {
	want := strings.ToUpper(strings.TrimSpace(code))
	for _, ch := range c.Channels {
		if strings.EqualFold(ch.ChannelCode, want) && ch.Enabled {
			return ch, true
		}
	}
	return CashoutChannelConfig{}, false
}

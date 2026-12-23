package siteconfig

import (
	"encoding/json"
	"testing"
)

func TestParseAndValidateFirstDepositPolicy(t *testing.T) {
	t.Run("valid minimal unlock only", func(t *testing.T) {
		raw := json.RawMessage(`{"enabled":true,"min_qualifying_minor":50000}`)
		cfg, err := ParseAndValidateFirstDepositPolicy(raw)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !cfg.Enabled || cfg.MinQualifyingMinor != 50000 || cfg.BonusEnabled {
			t.Fatalf("unexpected cfg: %+v", cfg)
		}
		if cfg.ShippingVoucherExpireDays != FirstDepositDefaultVoucherDays {
			t.Fatalf("expected default voucher days %d, got %d", FirstDepositDefaultVoucherDays, cfg.ShippingVoucherExpireDays)
		}
	})

	t.Run("valid full bonus and shipping voucher", func(t *testing.T) {
		raw := json.RawMessage(`{
			"enabled": true,
			"min_qualifying_minor": 10000,
			"bonus_enabled": true,
			"bonus_bps": 1000,
			"max_bonus_minor": 50000,
			"bonus_shipping_vouchers": 1,
			"shipping_voucher_expire_days": 14,
			"escrow_pool_code": "MKT_MAIN_TH",
			"show_top_banner_hint": true
		}`)
		cfg, err := ParseAndValidateFirstDepositPolicy(raw)
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if !cfg.BonusEnabled || cfg.BonusBps != 1000 || cfg.MaxBonusMinor != 50000 || cfg.BonusShippingVouchers != 1 {
			t.Fatalf("unexpected cfg: %+v", cfg)
		}
		if cfg.ShippingVoucherGuaranteeMicroUSD != FirstDepositDefaultGuaranteeMicroUS {
			t.Fatalf("expected default guarantee %d, got %d", FirstDepositDefaultGuaranteeMicroUS, cfg.ShippingVoucherGuaranteeMicroUSD)
		}
		if !cfg.ShowTopBannerHint || cfg.EscrowPoolCode != "MKT_MAIN_TH" {
			t.Fatalf("unexpected hint/pool: %+v", cfg)
		}
	})

	t.Run("reject floats and unknown keys", func(t *testing.T) {
		cases := []string{
			`{"enabled":true,"min_qualifying_minor":100.5}`,
			`{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":true,"bonus_bps":10.5,"max_bonus_minor":500,"escrow_pool_code":"P1"}`,
			`{"enabled":true,"min_qualifying_minor":10000,"unknown_field":1}`,
			`{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":true,"bonus_bps":1000,"max_bonus_minor":5000}`,
			`{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":true,"bonus_bps":6000,"max_bonus_minor":5000,"escrow_pool_code":"P1"}`,
			`{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":true,"bonus_bps":1000,"max_bonus_minor":0,"escrow_pool_code":"P1"}`,
			`{"enabled":true,"min_qualifying_minor":10000,"bonus_enabled":true,"bonus_bps":0,"bonus_shipping_vouchers":0,"escrow_pool_code":"P1"}`,
			`{"enabled":true,"min_qualifying_minor":0}`,
		}
		for i, c := range cases {
			if _, err := ParseAndValidateFirstDepositPolicy(json.RawMessage(c)); err == nil {
				t.Errorf("case %d (%s): expected error, got nil", i, c)
			}
		}
	})
}

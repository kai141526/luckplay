package siteconfig

import (
	"encoding/json"
	"testing"
)

func TestParseAndValidateCashoutPolicy(t *testing.T) {
	validJSON := json.RawMessage(`{
		"channels": [
			{"channel_code": "TH_PROMPTPAY", "rail": "FIAT", "min_payout_minor": 10000, "max_payout_minor": 0, "enabled": true},
			{"channel_code": "TH_BANK", "rail": "FIAT", "min_payout_minor": 10000, "max_payout_minor": 50000000, "enabled": true},
			{"channel_code": "USDT_TRC20", "rail": "CRYPTO_USDT", "network": "TRC20", "min_payout_minor": 35000, "max_payout_minor": 0, "enabled": true},
			{"channel_code": "USDT_BEP20", "rail": "CRYPTO_USDT", "network": "BEP20", "min_payout_minor": 35000, "max_payout_minor": 0, "enabled": true}
		],
		"quote_ttl_seconds": 600,
		"max_batch_items": 50,
		"auto_single_max_micro_usd": 100000000,
		"auto_24h_user_max_micro_usd": 300000000,
		"auto_24h_dest_max_micro_usd": 300000000,
		"cosign_single_min_micro_usd": 1000000000,
		"cosign_24h_user_min_micro_usd": 2000000000,
		"cosign_24h_dest_min_micro_usd": 2000000000,
		"daily_net_outflow_cap_micro_usd": 50000000000
	}`)
	cfg, err := ParseAndValidateCashoutPolicy(validJSON)
	if err != nil {
		t.Fatalf("expected valid cashout policy, got %v", err)
	}
	if len(cfg.Channels) != 4 || cfg.QuoteTTLSeconds != 600 || cfg.MaxBatchItems != 50 {
		t.Fatalf("unexpected parsed config: %+v", cfg)
	}
	if _, ok := cfg.FindEnabledChannel("usdt_trc20"); !ok {
		t.Fatalf("expected case-insensitive enabled channel lookup")
	}

	// Reject float threshold (T0-2)
	floatJSON := json.RawMessage(`{
		"channels": [{"channel_code": "TH_BANK", "rail": "FIAT", "min_payout_minor": 10000, "enabled": true}],
		"auto_single_max_micro_usd": 100.5,
		"auto_24h_user_max_micro_usd": 300000000,
		"auto_24h_dest_max_micro_usd": 300000000,
		"cosign_single_min_micro_usd": 1000000000,
		"cosign_24h_user_min_micro_usd": 2000000000,
		"cosign_24h_dest_min_micro_usd": 2000000000,
		"daily_net_outflow_cap_micro_usd": 50000000000
	}`)
	if _, err := ParseAndValidateCashoutPolicy(floatJSON); err == nil {
		t.Fatalf("expected float field to be rejected")
	}

	// Reject inverted cosign <= auto threshold
	invertedJSON := json.RawMessage(`{
		"channels": [{"channel_code": "TH_BANK", "rail": "FIAT", "min_payout_minor": 10000, "enabled": true}],
		"auto_single_max_micro_usd": 500000000,
		"auto_24h_user_max_micro_usd": 500000000,
		"auto_24h_dest_max_micro_usd": 500000000,
		"cosign_single_min_micro_usd": 500000000,
		"cosign_24h_user_min_micro_usd": 2000000000,
		"cosign_24h_dest_min_micro_usd": 2000000000,
		"daily_net_outflow_cap_micro_usd": 50000000000
	}`)
	if _, err := ParseAndValidateCashoutPolicy(invertedJSON); err == nil {
		t.Fatalf("expected inverted cosign threshold to be rejected")
	}

	// Reject CRYPTO_USDT missing valid network
	badNetJSON := json.RawMessage(`{
		"channels": [{"channel_code": "USDT_ERC20", "rail": "CRYPTO_USDT", "network": "ERC20", "min_payout_minor": 10000, "enabled": true}],
		"auto_single_max_micro_usd": 100000000,
		"auto_24h_user_max_micro_usd": 300000000,
		"auto_24h_dest_max_micro_usd": 300000000,
		"cosign_single_min_micro_usd": 1000000000,
		"cosign_24h_user_min_micro_usd": 2000000000,
		"cosign_24h_dest_min_micro_usd": 2000000000,
		"daily_net_outflow_cap_micro_usd": 50000000000
	}`)
	if _, err := ParseAndValidateCashoutPolicy(badNetJSON); err == nil {
		t.Fatalf("expected unsupported USDT network to be rejected")
	}
}

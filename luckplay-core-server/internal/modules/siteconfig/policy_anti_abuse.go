package siteconfig

import (
	"encoding/json"
	"fmt"
	"strings"
)

// AntiAbusePolicyConfig defines per-site versioned anti-abuse, phone verification gate,
// disposable email blocking, and Sybil cluster scoring thresholds (S8.6).
type AntiAbusePolicyConfig struct {
	PhoneVerifyGateEnabled   bool     `json:"phone_verify_gate_enabled"`
	PhoneOTPChannel          string   `json:"phone_otp_channel"` // WHATSAPP_OTP | PHONE_SMS_OTP
	AllowedCallingCodes      []string `json:"allowed_calling_codes"`
	PhoneReauthPayoutMinutes int      `json:"phone_reauth_payout_minutes"`
	PhoneCooldownSec         int      `json:"phone_cooldown_sec"`
	PhoneDailyDeviceCap      int      `json:"phone_daily_device_cap"`
	PhoneDailyChannelCap     int      `json:"phone_daily_channel_cap"`
	SMSPaused                bool     `json:"sms_paused"`
	PhoneDailyUserCap        int      `json:"phone_daily_user_cap"`
	PhoneDailyTargetCap      int      `json:"phone_daily_target_cap"`
	BlockDisposableEmail     bool     `json:"block_disposable_email"`
	BlockedEmailDomains      []string `json:"blocked_email_domains"`
	SybilFlagThreshold       int      `json:"sybil_flag_threshold"`
	SybilDeviceCrowdLimit    int      `json:"sybil_device_crowd_limit"`
	SybilDeviceReferralLimit int      `json:"sybil_device_referral_limit"`
	SybilManyDevicesLimit    int      `json:"sybil_many_devices_limit"`
	SybilAutoRestrictEnabled bool     `json:"sybil_auto_restrict_enabled"`
}

func DefaultAntiAbusePolicy() AntiAbusePolicyConfig {
	return AntiAbusePolicyConfig{
		PhoneVerifyGateEnabled:   false,
		PhoneOTPChannel:          "WHATSAPP_OTP",
		AllowedCallingCodes:      []string{"+66"},
		PhoneReauthPayoutMinutes: 30,
		PhoneCooldownSec:         60,
		PhoneDailyUserCap:        5, PhoneDailyDeviceCap: 5, PhoneDailyChannelCap: 300,
		PhoneDailyTargetCap:      5,
		BlockDisposableEmail:     true,
		BlockedEmailDomains:      []string{},
		SybilFlagThreshold:       40,
		SybilDeviceCrowdLimit:    5,
		SybilDeviceReferralLimit: 3,
		SybilManyDevicesLimit:    5,
		SybilAutoRestrictEnabled: true,
	}
}

func ParseAndValidateAntiAbusePolicy(raw json.RawMessage) (AntiAbusePolicyConfig, error) {
	cfg := DefaultAntiAbusePolicy()
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: invalid ANTI_ABUSE policy json: %v", ErrInvalidSiteInput, err)
	}
	cfg.PhoneOTPChannel = strings.ToUpper(strings.TrimSpace(cfg.PhoneOTPChannel))
	if cfg.PhoneOTPChannel == "" {
		cfg.PhoneOTPChannel = "WHATSAPP_OTP"
	}
	if cfg.PhoneOTPChannel != "WHATSAPP_OTP" && cfg.PhoneOTPChannel != "PHONE_SMS_OTP" {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: phone_otp_channel must be WHATSAPP_OTP or PHONE_SMS_OTP", ErrInvalidSiteInput)
	}
	if len(cfg.AllowedCallingCodes) == 0 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: allowed_calling_codes must not be empty", ErrInvalidSiteInput)
	}
	normCodes := make([]string, 0, len(cfg.AllowedCallingCodes))
	seenCode := make(map[string]bool, len(cfg.AllowedCallingCodes))
	for _, c := range cfg.AllowedCallingCodes {
		cc := strings.TrimSpace(c)
		if len(cc) < 2 || len(cc) > 5 || cc[0] != '+' {
			return AntiAbusePolicyConfig{}, fmt.Errorf("%w: invalid calling code %q (expected E.164 prefix like +66)", ErrInvalidSiteInput, c)
		}
		for i := 1; i < len(cc); i++ {
			if cc[i] < '0' || cc[i] > '9' {
				return AntiAbusePolicyConfig{}, fmt.Errorf("%w: invalid calling code %q", ErrInvalidSiteInput, c)
			}
		}
		if !seenCode[cc] {
			seenCode[cc] = true
			normCodes = append(normCodes, cc)
		}
	}
	cfg.AllowedCallingCodes = normCodes

	if cfg.PhoneReauthPayoutMinutes < 0 || cfg.PhoneReauthPayoutMinutes > 1440 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: phone_reauth_payout_minutes must be in [0, 1440]", ErrInvalidSiteInput)
	}
	if cfg.PhoneCooldownSec < 5 || cfg.PhoneCooldownSec > 3600 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: phone_cooldown_sec must be in [5, 3600]", ErrInvalidSiteInput)
	}
	if cfg.PhoneDailyDeviceCap < 1 || cfg.PhoneDailyDeviceCap > 50 || cfg.PhoneDailyChannelCap < 1 || cfg.PhoneDailyChannelCap > 1000000 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: invalid phone device or channel limit", ErrInvalidSiteInput)
	}
	if cfg.PhoneDailyUserCap < 1 || cfg.PhoneDailyUserCap > 50 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: phone_daily_user_cap must be in [1, 50]", ErrInvalidSiteInput)
	}
	if cfg.PhoneDailyTargetCap < 1 || cfg.PhoneDailyTargetCap > 50 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: phone_daily_target_cap must be in [1, 50]", ErrInvalidSiteInput)
	}
	if cfg.SybilFlagThreshold < 10 || cfg.SybilFlagThreshold > 500 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: sybil_flag_threshold must be in [10, 500]", ErrInvalidSiteInput)
	}
	if cfg.SybilDeviceCrowdLimit < 2 || cfg.SybilDeviceCrowdLimit > 50 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: sybil_device_crowd_limit must be in [2, 50]", ErrInvalidSiteInput)
	}
	if cfg.SybilDeviceReferralLimit < 2 || cfg.SybilDeviceReferralLimit > 20 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: sybil_device_referral_limit must be in [2, 20]", ErrInvalidSiteInput)
	}
	if cfg.SybilManyDevicesLimit < 2 || cfg.SybilManyDevicesLimit > 50 {
		return AntiAbusePolicyConfig{}, fmt.Errorf("%w: sybil_many_devices_limit must be in [2, 50]", ErrInvalidSiteInput)
	}

	normDomains := make([]string, 0, len(cfg.BlockedEmailDomains))
	seenDom := make(map[string]bool, len(cfg.BlockedEmailDomains))
	for _, d := range cfg.BlockedEmailDomains {
		dom := strings.ToLower(strings.TrimSpace(d))
		if dom == "" {
			continue
		}
		if strings.ContainsAny(dom, " @/\t\r\n") || !strings.Contains(dom, ".") {
			return AntiAbusePolicyConfig{}, fmt.Errorf("%w: invalid blocked email domain %q", ErrInvalidSiteInput, d)
		}
		if !seenDom[dom] {
			seenDom[dom] = true
			normDomains = append(normDomains, dom)
		}
	}
	cfg.BlockedEmailDomains = normDomains
	return cfg, nil
}

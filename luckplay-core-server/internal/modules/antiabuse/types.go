package antiabuse

import (
	"errors"
	"net/http"
	"strings"
)

const (
	ProviderPhoneBind      = "PHONE_BIND"
	ClaimTypePhoneVerified = "PHONE_VERIFIED"

	SignalPayoutDestCollision  = "PAYOUT_DEST_COLLISION"
	SignalPhoneCollision       = "PHONE_COLLISION"
	SignalDisposableEmailBlock = "DISPOSABLE_EMAIL_BLOCKED"
	SignalDeviceSybilInherit   = "DEVICE_SYBIL_INHERIT"
	SignalReferralDeviceCluster = "REFERRAL_DEVICE_CLUSTER"

	JobCodeSybilClusterScan = "risk_sybil_cluster_scan"
	TemplateSybilFlagged    = "SYBIL_CLUSTER_FLAGGED"

	ScorePayoutDestCollision  = 50
	ScorePhoneCollision       = 50
	ScoreCrowdedDevice        = 40
	ScoreReferralSharedDevice = 50
	ScoreManyDevices          = 15
)

var (
	ErrPhoneVerificationRequired = errors.New("antiabuse: phone verification required before write operations")
	ErrPhoneReauthRequired       = errors.New("antiabuse: recent phone otp re-verification required for payout account change")
	ErrDisposableEmailBlocked    = errors.New("antiabuse: disposable or temporary email domains are not allowed")
	ErrPhoneAlreadyBound         = errors.New("antiabuse: phone number is already bound to another account")
	ErrPhoneCallingCodeDenied    = errors.New("antiabuse: phone calling code is not enabled for this site")
	ErrPhoneCooldown             = errors.New("antiabuse: phone otp resend cooldown active")
	ErrPhoneDailyLimit           = errors.New("antiabuse: phone otp daily limit reached")
	ErrPromoRiskRestricted       = errors.New("antiabuse: account is restricted from promotional rewards")
	ErrInvalidPhone              = errors.New("antiabuse: invalid E.164 phone number")
	ErrInvalidInput              = errors.New("antiabuse: invalid input")
	ErrUserNotFound              = errors.New("antiabuse: user not found")
	ErrOTPInvalid                = errors.New("antiabuse: invalid or expired verification code")
	ErrOTPDeliveryFailed         = errors.New("antiabuse: failed to send phone verification code")
)

type SybilReason struct {
	Rule   string `json:"rule"`
	Points int    `json:"points"`
	Detail string `json:"detail"`
}

type VerificationStatusDTO struct {
	SiteCode                 string   `json:"site_code"`
	PhoneGateEnabled         bool     `json:"phone_gate_enabled"`
	PhoneVerified            bool     `json:"phone_verified"`
	IsExempt                 bool     `json:"is_exempt"`
	VerificationRequired     bool     `json:"verification_required"`
	PhoneMasked              string   `json:"phone_masked,omitempty"`
	PhoneVerifiedAt          string   `json:"phone_verified_at,omitempty"`
	PhoneReauthValidUntil    string   `json:"phone_reauth_valid_until,omitempty"`
	PhoneReauthWindowMinutes int      `json:"phone_reauth_window_minutes"`
	PhoneOTPChannel          string   `json:"phone_otp_channel"`
	AllowedCallingCodes      []string `json:"allowed_calling_codes"`
	PromoRestricted          bool     `json:"promo_restricted"`
	FlaggedSybil             bool     `json:"flagged_sybil"`
}

type PhoneOTPRequestResult struct {
	SiteCode      string `json:"site_code"`
	Channel       string `json:"channel"`
	PhoneMasked   string `json:"phone_masked"`
	ExpiresInSec  int    `json:"expires_in_sec"`
	CooldownSec   int    `json:"cooldown_sec"`
	RetryAfterSec int    `json:"retry_after_sec,omitempty"`
}

type FlaggedUserRowDTO struct {
	UserID            string        `json:"user_id"`
	PublicUID         string        `json:"public_uid"`
	SiteCode          string        `json:"site_code"`
	AccountMode       string        `json:"account_mode"`
	IsFrozen          bool          `json:"is_frozen"`
	PhoneVerified     bool          `json:"phone_verified"`
	PhoneMasked       string        `json:"phone_masked,omitempty"`
	IsInternalExempt  bool          `json:"is_internal_exempt"`
	SybilScore        int           `json:"sybil_score"`
	FlaggedSybil      bool          `json:"flagged_sybil"`
	SybilReviewed     bool          `json:"sybil_reviewed"`
	PromoRestricted   bool          `json:"promo_restricted"`
	AutoRestricted    bool          `json:"auto_restricted"`
	RestrictionReason string        `json:"restriction_reason,omitempty"`
	Reasons           []SybilReason `json:"reasons"`
	DeviceCount       int           `json:"device_count"`
	LastScoredAt      string        `json:"last_scored_at,omitempty"`
	UpdatedAt         string        `json:"updated_at"`
}

type SignalEventDTO struct {
	ID              string         `json:"id"`
	SiteCode        string         `json:"site_code"`
	UserID          string         `json:"user_id"`
	SignalType      string         `json:"signal_type"`
	FingerprintHint string         `json:"fingerprint_hint"`
	PeerPublicUID   string         `json:"peer_public_uid,omitempty"`
	PointsHint      int            `json:"points_hint"`
	Meta            map[string]any `json:"meta"`
	CreatedAt       string         `json:"created_at"`
}

type DeviceClusterPeerDTO struct {
	UserID        string `json:"user_id"`
	PublicUID     string `json:"public_uid"`
	DeviceHash8   string `json:"device_hash_hint"`
	FlaggedSybil  bool   `json:"flagged_sybil"`
	SybilReviewed bool   `json:"sybil_reviewed"`
	IsFrozen      bool   `json:"is_frozen"`
}

type UserSignalsDetailDTO struct {
	Profile      FlaggedUserRowDTO      `json:"profile"`
	Signals      []SignalEventDTO       `json:"signals"`
	SharedPeers  []DeviceClusterPeerDTO `json:"shared_device_peers"`
}

type ReviewActionInput struct {
	SybilReviewed     *bool  `json:"sybil_reviewed,omitempty"`
	PromoRestricted   *bool  `json:"promo_restricted,omitempty"`
	ClearAutoRestrict *bool  `json:"clear_auto_restrict,omitempty"`
	FreezeAccount     *bool  `json:"freeze_account,omitempty"`
	Reason            string `json:"reason"`
}

type PhoneOverrideInput struct {
	IsInternalExempt *bool  `json:"is_internal_exempt,omitempty"`
	MarkPhoneVerified *bool `json:"mark_phone_verified,omitempty"`
	PhoneE164         string `json:"phone_e164,omitempty"`
	Reason            string `json:"reason"`
}

// IsWritePathOpenToUnverifiedPhone implements a deny-by-default (Fail-Closed) allowlist
// mirroring Luka's OPEN_TO_UNVERIFIED guard: GET/HEAD/OPTIONS are always allowed so players
// can browse behind the verification modal; only verification, logout, and inbox/popup
// housekeeping writes pass without a verified phone.
func IsWritePathOpenToUnverifiedPhone(method, path string) bool {
	m := strings.ToUpper(strings.TrimSpace(method))
	switch m {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	p := strings.TrimRight(strings.TrimSpace(path), "/")
	if p == "" {
		return false
	}
	switch p {
	case "/api/v1/auth/logout",
		"/api/v1/auth/logout-all",
		"/api/v1/auth/verification/phone/request",
		"/api/v1/auth/verification/phone/verify",
		"/api/v1/user/notifications/read-batch",
		"/api/v1/user/notifications/read-all",
		"/api/v1/user/notifications/delete-batch",
		"/api/v1/user/notifications/clear",
		"/api/v1/notifications/read-batch",
		"/api/v1/notifications/read-all",
		"/api/v1/notifications/delete-batch",
		"/api/v1/notifications/clear":
		return true
	}
	if (strings.HasPrefix(p, "/api/v1/user/notifications/") || strings.HasPrefix(p, "/api/v1/notifications/")) && (strings.HasSuffix(p, "/read") || m == http.MethodDelete) {
		return true
	}
	if (strings.HasPrefix(p, "/api/v1/user/popups/") || strings.HasPrefix(p, "/api/v1/popups/")) && strings.HasSuffix(p, "/dismiss") {
		return true
	}
	return false
}

// RequiresRecentPhoneReauth returns true for payout account bind/modify routes (Luka LSE-744).
func RequiresRecentPhoneReauth(method, path string) bool {
	m := strings.ToUpper(strings.TrimSpace(method))
	p := strings.TrimRight(strings.TrimSpace(path), "/")
	if m == http.MethodPost && p == "/api/v1/account/payout-accounts" {
		return true
	}
	if m == http.MethodPost && strings.HasPrefix(p, "/api/v1/account/payout-accounts/") && strings.HasSuffix(p, "/default") {
		return true
	}
	return false
}

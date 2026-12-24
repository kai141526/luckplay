package auth

import (
	"context"
	"errors"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	// Phase 1 active login identity namespace; additional namespaces reserved for future multi-channel auth.
	ProviderEmailOTP    = "EMAIL_OTP"
	ProviderWhatsAppOTP = "WHATSAPP_OTP"
	ProviderPhoneSMSOTP = "PHONE_SMS_OTP"
	ProviderGoogleOIDC  = "GOOGLE_OIDC"
	ProviderLineOIDC    = "LINE_OIDC"

	ClientTypeWeb     = "WEB"
	ClientTypeIOS     = "IOS"
	ClientTypeAndroid = "ANDROID"

	ClaimTypeEmailVerified = "EMAIL_VERIFIED"
	AssuranceLow           = "LOW"

	AccountModeNormal    = "NORMAL"
	AccountModeRiskWatch = "RISK_WATCH"

	IdleSessionTTL     = 7 * 24 * time.Hour
	AbsoluteSessionTTL = 30 * 24 * time.Hour
	TouchThrottle      = 1 * time.Hour

	OTPTTL         = 5 * time.Minute
	OTPMaxAttempts = 5

	SessionCookieSecureName = "__Host-luckplay_session"
	SessionCookieDevName    = "luckplay_session"

	HeaderCaptchaResponse = "X-Captcha-Response"
	HeaderSiteCountry     = "X-Site-Country"
	HeaderRiskIPHashCurr  = "X-Risk-IP-Hash-Curr"

	AuthTransportCookie = "COOKIE"
	AuthTransportBearer = "BEARER"
)

var (
	ErrSiteUnavailable    = errors.New("site is unconfigured or inactive")
	ErrSiteMismatch       = errors.New("account belongs to a different site")
	ErrInvalidEmail       = errors.New("invalid email address")
	ErrInvalidClientType  = errors.New("invalid client_type")
	ErrCaptchaMissing     = errors.New("missing X-Captcha-Response header")
	ErrCaptchaRejected    = errors.New("captcha verification rejected")
	ErrCaptchaUpstream    = errors.New("captcha verification service unavailable")
	ErrDisposableEmail    = errors.New("disposable or temporary email domains are not allowed")
	ErrOTPCooldown        = errors.New("otp request cooldown active")
	ErrRateLimited        = errors.New("otp request rate limit exceeded")
	ErrOTPDeliveryFailed  = errors.New("otp delivery failed")
	ErrOTPInvalid         = errors.New("invalid otp code")
	ErrOTPExpired         = errors.New("otp code expired or not found")
	ErrOTPMaxAttempts     = errors.New("otp verification attempts exceeded")
	ErrAccountFrozen      = errors.New("player account is frozen")
	ErrUnauthorized       = errors.New("authentication required")
	ErrOriginForbidden    = errors.New("request origin not allowed")
	ErrNotFound           = errors.New("record not found")
)

// SiteInfo contains the minimal active-site metadata required by player auth.
type SiteInfo struct {
	SiteCode        string
	DefaultCurrency string
	IANATimezone    string
}

// SiteLookup resolves active sites from cnf_sites (unconfigured = closed).
type SiteLookup interface {
	GetActiveSite(ctx context.Context, siteCode string) (SiteInfo, error)
}

type User struct {
	ID                    idgen.ID
	PublicUID             string
	SiteCode              string
	HomeCurrency          string
	AccountMode           string
	IsFrozen              bool
	FirstDepositCompleted bool
	ActivePrimaryRail     string
	FirstDepositRail      string
	CreatedAt             time.Time
	UpdatedAt             time.Time
}

type Identity struct {
	ID                idgen.ID
	UserID            idgen.ID
	ProviderNamespace string
	SubjectKey        string
	VerifiedAt        time.Time
}

type Session struct {
	ID                idgen.ID
	UserID            idgen.ID
	SiteCode          string
	TokenHash         string
	SignKeyCipher     []byte
	DeviceID          string
	ClientType        string
	IdleExpiresAt     time.Time
	AbsoluteExpiresAt time.Time
	LastTouchedAt     time.Time
	RevokedAt         *time.Time
	CreatedAt         time.Time
}

type VerificationClaim struct {
	ID             idgen.ID
	UserID         idgen.ID
	ClaimType      string
	ClaimHMAC      string
	AssuranceLevel string
	VerifiedAt     time.Time
}

// Principal represents the authenticated player attached to the HTTP request context.
type Principal struct {
	User          User
	Session       Session
	SignKey       []byte
	AuthTransport string // COOKIE | BEARER
}

type principalCtxKey struct{}

func WithPrincipal(ctx context.Context, p *Principal) context.Context {
	return context.WithValue(ctx, principalCtxKey{}, p)
}

func PrincipalFromContext(ctx context.Context) (*Principal, bool) {
	p, ok := ctx.Value(principalCtxKey{}).(*Principal)
	return p, ok && p != nil
}

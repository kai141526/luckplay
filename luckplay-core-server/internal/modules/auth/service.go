package auth

import (
	"context"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

type ServiceConfig struct {
	PIIHMACKey       []byte
	SignKeyEncKey    []byte
	CaptchaRequired  bool
	Clock            func() time.Time
}

type Service struct {
	repo            Repository
	sites           SiteLookup
	hub             HubClient
	otps            OTPStore
	limiter         RateLimiter
	idGen           *idgen.Generator
	piiHMACKey      []byte
	signKeyCipher   *SignKeyCipher
	captchaRequired bool
	clock           func() time.Time
	emailChecker    func(ctx context.Context, siteCode, email, riskIPHash string) error
	onLogin         func(ctx context.Context, siteCode string, userID idgen.ID, publicUID, deviceID, riskIPHash, clientType string)
}

func (s *Service) SetEmailChecker(fn func(ctx context.Context, siteCode, email, riskIPHash string) error) {
	s.emailChecker = fn
}

func (s *Service) SetOnLoginHook(fn func(ctx context.Context, siteCode string, userID idgen.ID, publicUID, deviceID, riskIPHash, clientType string)) {
	s.onLogin = fn
}

func NewService(
	repo Repository,
	sites SiteLookup,
	hub HubClient,
	otps OTPStore,
	limiter RateLimiter,
	idGen *idgen.Generator,
	cfg ServiceConfig,
) (*Service, error) {
	if len(cfg.PIIHMACKey) == 0 {
		return nil, errors.New("auth: PIIHMACKey must not be empty")
	}
	cipherBox, err := NewSignKeyCipher(cfg.SignKeyEncKey)
	if err != nil {
		return nil, err
	}
	clock := cfg.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if otps == nil {
		otps = NewMemoryOTPStore(clock)
	}
	if limiter == nil {
		limiter = NewMemoryRateLimiter(DefaultOTPRateLimitPolicy(), clock)
	}
	return &Service{
		repo:            repo,
		sites:           sites,
		hub:             hub,
		otps:            otps,
		limiter:         limiter,
		idGen:           idGen,
		piiHMACKey:      append([]byte(nil), cfg.PIIHMACKey...),
		signKeyCipher:   cipherBox,
		captchaRequired: cfg.CaptchaRequired,
		clock:           clock,
	}, nil
}

type RequestOTPInput struct {
	SiteCode     string
	Email        string
	Locale       string
	CaptchaToken string
	RiskIPHash   string
}

type RequestOTPOutput struct {
	SiteCode       string
	Provider       string
	ExpiresInSec   int
	CooldownSec    int
	RetryAfterSec  int
	DeniedDim      string
}

func otpStorageKey(siteCode, provider, subjectKey string) string {
	return siteCode + ":" + provider + ":" + subjectKey
}

// RequestOTP executes captcha verification -> 4-dim rate limit -> OTP generation -> one-way Zone 3 send.
// Invariant (§5.10.3): NEVER holds any MySQL transaction or FOR UPDATE lock while invoking external-hub.
func (s *Service) RequestOTP(ctx context.Context, in RequestOTPInput) (RequestOTPOutput, error) {
	siteCode := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	if siteCode == "" || s.sites == nil {
		return RequestOTPOutput{}, ErrSiteUnavailable
	}
	if _, err := s.sites.GetActiveSite(ctx, siteCode); err != nil {
		return RequestOTPOutput{}, ErrSiteUnavailable
	}

	normalizedEmail, err := NormalizeEmail(in.Email)
	if err != nil {
		return RequestOTPOutput{}, err
	}

	// Step 0.5 (S8.6): Disposable email domain filter BEFORE wasting captcha/OTP credits
	if s.emailChecker != nil {
		if err := s.emailChecker(ctx, siteCode, normalizedEmail, strings.TrimSpace(in.RiskIPHash)); err != nil {
			return RequestOTPOutput{}, ErrDisposableEmail
		}
	}

	// Step 1: Captcha verification via Zone 3 (:18712) — Fail-Closed on upstream failure.
	captchaToken := strings.TrimSpace(in.CaptchaToken)
	if s.captchaRequired && captchaToken == "" {
		return RequestOTPOutput{}, ErrCaptchaMissing
	}
	if s.captchaRequired || captchaToken != "" {
		if s.hub == nil {
			return RequestOTPOutput{}, ErrCaptchaUpstream
		}
		capRes, err := s.hub.VerifyCaptcha(ctx, CaptchaVerifyRequest{
			Token:        captchaToken,
			SiteCode:     siteCode,
			Action:       "otp_request",
			RemoteIPHash: strings.TrimSpace(in.RiskIPHash),
		})
		if err != nil {
			return RequestOTPOutput{}, ErrCaptchaUpstream
		}
		if !capRes.Success {
			return RequestOTPOutput{}, ErrCaptchaRejected
		}
	}

	// Step 2: Hash normalized email (zero plaintext PII enters rate limiter or OTP store keys).
	subjectKey := ComputeSubjectKey(s.piiHMACKey, normalizedEmail)

	// Step 3: 4-dimension rate limit (RiskIP hash, target 60s cooldown, target daily cap, site hourly breaker).
	rlRes, err := s.limiter.CheckAndRecordOTPRequest(ctx, OTPRateLimitInput{
		SiteCode:          siteCode,
		ProviderNamespace: ProviderEmailOTP,
		SubjectKey:        subjectKey,
		RiskIPHash:        strings.TrimSpace(in.RiskIPHash),
	})
	if err != nil {
		return RequestOTPOutput{}, err
	}
	if !rlRes.Allowed {
		out := RequestOTPOutput{
			SiteCode:      siteCode,
			Provider:      ProviderEmailOTP,
			RetryAfterSec: rlRes.RetryAfterSec,
			DeniedDim:     rlRes.DeniedDimension,
		}
		if rlRes.DeniedDimension == "TARGET_COOLDOWN" {
			return out, ErrOTPCooldown
		}
		return out, ErrRateLimited
	}

	// Step 4: Generate 6-digit OTP and persist short-lived challenge (5m TTL, max 5 attempts).
	code, err := GenerateOTPCode()
	if err != nil {
		return RequestOTPOutput{}, err
	}
	storeKey := otpStorageKey(siteCode, ProviderEmailOTP, subjectKey)
	if err := s.otps.Save(ctx, storeKey, code, OTPTTL, OTPMaxAttempts); err != nil {
		return RequestOTPOutput{}, err
	}

	// Step 5: One-way S2S call to Zone 3 (:18712) to deliver OTP (no DB lock held).
	if s.hub == nil {
		_ = s.otps.Delete(ctx, storeKey)
		return RequestOTPOutput{}, ErrOTPDeliveryFailed
	}
	if err := s.hub.SendOTP(ctx, OTPSendRequest{
		Channel:     ProviderEmailOTP,
		Destination: normalizedEmail,
		Code:        code,
		SiteCode:    siteCode,
		Locale:      strings.TrimSpace(in.Locale),
		TTLSeconds:  int(OTPTTL.Seconds()),
	}); err != nil {
		_ = s.otps.Delete(ctx, storeKey)
		return RequestOTPOutput{}, ErrOTPDeliveryFailed
	}

	return RequestOTPOutput{
		SiteCode:     siteCode,
		Provider:     ProviderEmailOTP,
		ExpiresInSec: int(OTPTTL.Seconds()),
		CooldownSec:  60,
	}, nil
}

type VerifyOTPInput struct {
	SiteCode   string
	Email      string
	Code       string
	ClientType string // WEB | IOS | ANDROID (default WEB)
	DeviceID   string
	RiskIPHash string
}

type VerifyOTPOutput struct {
	User              User
	Site              SiteInfo
	Session           Session
	IsNewUser         bool
	RawAccessToken    string // Set ONLY in cookie for WEB; returned in JSON body ONLY for IOS/ANDROID
	SessionSignKeyHex string // Per-session 256-bit write-signing key (hex)
}

func normalizeClientType(raw string) (string, error) {
	ct := strings.ToUpper(strings.TrimSpace(raw))
	if ct == "" {
		return ClientTypeWeb, nil
	}
	switch ct {
	case ClientTypeWeb, ClientTypeIOS, ClientTypeAndroid:
		return ct, nil
	default:
		return "", ErrInvalidClientType
	}
}

func (s *Service) VerifyOTP(ctx context.Context, in VerifyOTPInput) (VerifyOTPOutput, error) {
	siteCode := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	if siteCode == "" || s.sites == nil {
		return VerifyOTPOutput{}, ErrSiteUnavailable
	}
	site, err := s.sites.GetActiveSite(ctx, siteCode)
	if err != nil {
		return VerifyOTPOutput{}, ErrSiteUnavailable
	}

	clientType, err := normalizeClientType(in.ClientType)
	if err != nil {
		return VerifyOTPOutput{}, err
	}

	normalizedEmail, err := NormalizeEmail(in.Email)
	if err != nil {
		return VerifyOTPOutput{}, err
	}
	code := strings.TrimSpace(in.Code)
	if len(code) != 6 {
		return VerifyOTPOutput{}, ErrOTPInvalid
	}

	subjectKey := ComputeSubjectKey(s.piiHMACKey, normalizedEmail)
	storeKey := otpStorageKey(siteCode, ProviderEmailOTP, subjectKey)
	if err := s.otps.VerifyAndConsume(ctx, storeKey, code); err != nil {
		return VerifyOTPOutput{}, err
	}

	now := s.clock().UTC()
	var user *User
	isNew := false

	existing, err := s.repo.FindUserByIdentity(ctx, ProviderEmailOTP, subjectKey)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return VerifyOTPOutput{}, err
	}
	if existing != nil {
		user = existing
	} else {
		uid, err := s.idGen.NextID()
		if err != nil {
			return VerifyOTPOutput{}, err
		}
		identID, err := s.idGen.NextID()
		if err != nil {
			return VerifyOTPOutput{}, err
		}
		claimID, err := s.idGen.NextID()
		if err != nil {
			return VerifyOTPOutput{}, err
		}
		pubUID, err := GeneratePublicUID()
		if err != nil {
			return VerifyOTPOutput{}, err
		}
		newUser := User{
			ID:           uid,
			PublicUID:    pubUID,
			SiteCode:     site.SiteCode,
			HomeCurrency: site.DefaultCurrency,
			AccountMode:  AccountModeNormal,
			CreatedAt:    now,
			UpdatedAt:    now,
		}
		newIdent := Identity{
			ID:                identID,
			UserID:            uid,
			ProviderNamespace: ProviderEmailOTP,
			SubjectKey:        subjectKey,
			VerifiedAt:        now,
		}
		newClaim := VerificationClaim{
			ID:             claimID,
			UserID:         uid,
			ClaimType:      ClaimTypeEmailVerified,
			ClaimHMAC:      subjectKey,
			AssuranceLevel: AssuranceLow,
			VerifiedAt:     now,
		}
		created, createdNew, err := s.repo.CreateUserWithIdentityAndClaimTx(ctx, newUser, newIdent, newClaim)
		if err != nil {
			return VerifyOTPOutput{}, err
		}
		user = created
		isNew = createdNew
	}

	if user.IsFrozen {
		_ = s.repo.RevokeAllUserSessions(ctx, user.ID, "sys:freeze_guard", now)
		return VerifyOTPOutput{}, ErrAccountFrozen
	}
	if !strings.EqualFold(user.SiteCode, site.SiteCode) {
		return VerifyOTPOutput{}, ErrSiteMismatch
	}

	sessID, err := s.idGen.NextID()
	if err != nil {
		return VerifyOTPOutput{}, err
	}
	rawToken, tokenHash, err := GenerateOpaqueToken()
	if err != nil {
		return VerifyOTPOutput{}, err
	}
	signKeyBytes, signKeyHex, err := GenerateSignKey()
	if err != nil {
		return VerifyOTPOutput{}, err
	}
	cipherBytes, err := s.signKeyCipher.Encrypt(signKeyBytes)
	if err != nil {
		return VerifyOTPOutput{}, err
	}

	sess := Session{
		ID:                sessID,
		UserID:            user.ID,
		SiteCode:          user.SiteCode,
		TokenHash:         tokenHash,
		SignKeyCipher:     cipherBytes,
		DeviceID:          strings.TrimSpace(in.DeviceID),
		ClientType:        clientType,
		IdleExpiresAt:     now.Add(IdleSessionTTL),
		AbsoluteExpiresAt: now.Add(AbsoluteSessionTTL),
		LastTouchedAt:     now,
		CreatedAt:         now,
	}
	if err := s.repo.CreateSession(ctx, sess, "usr:"+user.PublicUID); err != nil {
		return VerifyOTPOutput{}, err
	}
	if s.onLogin != nil {
		s.onLogin(ctx, user.SiteCode, user.ID, user.PublicUID, sess.DeviceID, strings.TrimSpace(in.RiskIPHash), sess.ClientType)
	}

	return VerifyOTPOutput{
		User:              *user,
		Site:              site,
		Session:           sess,
		IsNewUser:         isNew,
		RawAccessToken:    rawToken,
		SessionSignKeyHex: signKeyHex,
	}, nil
}

// AuthenticateSession validates an opaque session token (Cookie or Bearer), enforces freeze/expiry,
// decrypts session_sign_key, and applies 1h-throttled 7-day sliding renewal capped at 30-day absolute lifetime.
func (s *Service) AuthenticateSession(ctx context.Context, rawToken, transport string) (*Principal, error) {
	rawToken = strings.TrimSpace(rawToken)
	if rawToken == "" {
		return nil, ErrUnauthorized
	}
	sess, user, err := s.repo.FindActiveSessionByTokenHash(ctx, HashToken(rawToken))
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, ErrUnauthorized
		}
		return nil, err
	}
	now := s.clock().UTC()
	if user.IsFrozen {
		_ = s.repo.RevokeAllUserSessions(ctx, user.ID, "sys:freeze_guard", now)
		return nil, ErrAccountFrozen
	}
	if sess.RevokedAt != nil {
		return nil, ErrUnauthorized
	}
	if !sess.IdleExpiresAt.After(now) || !sess.AbsoluteExpiresAt.After(now) {
		return nil, ErrUnauthorized
	}

	signKeyBytes, err := s.signKeyCipher.Decrypt(sess.SignKeyCipher)
	if err != nil || len(signKeyBytes) == 0 {
		return nil, ErrUnauthorized
	}

	// Throttled sliding session renewal (at most once per hour)
	if now.Sub(sess.LastTouchedAt) >= TouchThrottle {
		nextIdle := now.Add(IdleSessionTTL)
		if nextIdle.After(sess.AbsoluteExpiresAt) {
			nextIdle = sess.AbsoluteExpiresAt
		}
		if err := s.repo.TouchSessionIdle(ctx, sess.ID, nextIdle, now); err == nil {
			sess.IdleExpiresAt = nextIdle
			sess.LastTouchedAt = now
		}
	}

	return &Principal{
		User:          *user,
		Session:       *sess,
		SignKey:       signKeyBytes,
		AuthTransport: transport,
	}, nil
}

// SignKeyHexForSession returns the lowercase hex string of a decrypted sign key (for signing verification helpers).
func SignKeyHex(signKey []byte) string {
	return hex.EncodeToString(signKey)
}

func (s *Service) Logout(ctx context.Context, p *Principal) error {
	if p == nil {
		return ErrUnauthorized
	}
	return s.repo.RevokeSession(ctx, p.Session.ID, "usr:"+p.User.PublicUID, s.clock().UTC())
}

func (s *Service) LogoutAll(ctx context.Context, p *Principal) error {
	if p == nil {
		return ErrUnauthorized
	}
	return s.repo.RevokeAllUserSessions(ctx, p.User.ID, "usr:"+p.User.PublicUID, s.clock().UTC())
}

func (s *Service) SetUserFrozen(ctx context.Context, userID idgen.ID, frozen bool, actor string) error {
	return s.repo.SetUserFrozen(ctx, userID, frozen, actor, s.clock().UTC())
}

func (s *Service) GetSiteInfo(ctx context.Context, siteCode string) (SiteInfo, error) {
	if s.sites == nil {
		return SiteInfo{}, ErrSiteUnavailable
	}
	return s.sites.GetActiveSite(ctx, siteCode)
}

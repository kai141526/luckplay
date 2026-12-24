package auth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/signing"
)

type HTTPConfig struct {
	SecureCookie   bool
	AllowedOrigins []string
	Nonces         signing.NonceStore
	Clock          func() time.Time
	DefaultSite    string
	RiskIPFallback []byte // HMAC key when local dev runs without Zone 1 Edge Nginx X-Risk-IP-Hash-Curr
	WriteGate      func(ctx context.Context, p Principal, method, path string) (code string, msg string, blocked bool)
}

type HTTPHandler struct {
	svc            *Service
	secureCookie   bool
	allowedOrigins map[string]bool
	writeSignerMW  func(http.Handler) http.Handler
	clock          func() time.Time
	defaultSite    string
	riskIPFallback []byte
	writeGate      func(ctx context.Context, p Principal, method, path string) (code string, msg string, blocked bool)
}

func NewHTTPHandler(svc *Service, cfg HTTPConfig) *HTTPHandler {
	clock := cfg.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	origins := make(map[string]bool, len(cfg.AllowedOrigins))
	for _, o := range cfg.AllowedOrigins {
		trimmed := strings.TrimRight(strings.TrimSpace(o), "/")
		if trimmed != "" {
			origins[trimmed] = true
		}
	}
	nonces := cfg.Nonces
	if nonces == nil {
		nonces = signing.NewMemoryNonceStore(clock)
	}
	defaultSite := strings.ToUpper(strings.TrimSpace(cfg.DefaultSite))
	if defaultSite == "" {
		defaultSite = "TH"
	}
	fallbackKey := cfg.RiskIPFallback
	if len(fallbackKey) == 0 {
		fallbackKey = []byte("local-dev-risk-ip-fallback-key")
	}

	h := &HTTPHandler{
		svc:            svc,
		secureCookie:   cfg.SecureCookie,
		allowedOrigins: origins,
		clock:          clock,
		defaultSite:    defaultSite,
		riskIPFallback: fallbackKey,
		writeGate:      cfg.WriteGate,
	}
	h.writeSignerMW = signing.ClientWriteMiddleware(signing.ClientWriteConfig{
		LookupSessionKey: func(ctx context.Context, _ *http.Request) (string, []byte, bool) {
			p, ok := PrincipalFromContext(ctx)
			if !ok || len(p.SignKey) == 0 {
				return "", nil, false
			}
			// Bind signing key bytes to the hex representation returned to clients (SessionSignKeyHex),
			// OR raw 32-byte key? We pass []byte(SignKeyHex(p.SignKey)) so JS/App can directly pass the
			// returned session_sign_key string as UTF-8 HMAC secret without custom hex decoding quirks!
			return p.Session.ID.String(), []byte(SignKeyHex(p.SignKey)), true
		},
		Nonces: nonces,
		Clock:  clock,
	})
	return h
}

func (h *HTTPHandler) cookieName() string {
	if h.secureCookie {
		return SessionCookieSecureName
	}
	return SessionCookieDevName
}

func (h *HTTPHandler) isOriginAllowed(origin string) bool {
	if len(h.allowedOrigins) == 0 {
		return false
	}
	return h.allowedOrigins[strings.TrimRight(strings.TrimSpace(origin), "/")]
}

func isWriteHTTPMethod(m string) bool {
	switch m {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func (h *HTTPHandler) extractToken(r *http.Request) (token string, transport string) {
	// 1. Native App Authorization: Bearer <token>
	if authz := strings.TrimSpace(r.Header.Get("Authorization")); len(authz) > 7 && strings.EqualFold(authz[:7], "Bearer ") {
		tok := strings.TrimSpace(authz[7:])
		if tok != "" {
			return tok, AuthTransportBearer
		}
	}
	// 2. Web Cookie: strictly __Host-luckplay_session when SecureCookie=true
	if c, err := r.Cookie(SessionCookieSecureName); err == nil && strings.TrimSpace(c.Value) != "" {
		return strings.TrimSpace(c.Value), AuthTransportCookie
	}
	if !h.secureCookie {
		if c, err := r.Cookie(SessionCookieDevName); err == nil && strings.TrimSpace(c.Value) != "" {
			return strings.TrimSpace(c.Value), AuthTransportCookie
		}
	}
	return "", ""
}

// PlayerAuthMiddleware authenticates Cookie (with Origin allowlist CSRF defense) or Bearer sessions,
// blocks frozen/revoked/expired users, and automatically chains ClientWriteMiddleware on write methods.
func (h *HTTPHandler) PlayerAuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rawToken, transport := h.extractToken(r)
		if rawToken == "" {
			httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
			return
		}

		// Web Cookie CSRF defense: enforce Origin allowlist
		if transport == AuthTransportCookie {
			origin := strings.TrimSpace(r.Header.Get("Origin"))
			if isWriteHTTPMethod(r.Method) {
				if origin == "" || !h.isOriginAllowed(origin) {
					httpx.WriteError(w, r, http.StatusForbidden, "ORIGIN_FORBIDDEN", "request origin is not allowed for cookie session")
					return
				}
			} else if origin != "" && !h.isOriginAllowed(origin) {
				httpx.WriteError(w, r, http.StatusForbidden, "ORIGIN_FORBIDDEN", "request origin is not allowed")
				return
			}
		}

		principal, err := h.svc.AuthenticateSession(r.Context(), rawToken, transport)
		if err != nil {
			switch {
			case errors.Is(err, ErrAccountFrozen):
				h.clearSessionCookie(w)
				httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
			default:
				httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_INVALID_SESSION", "invalid or expired session")
			}
			return
		}

		ctx := WithPrincipal(r.Context(), principal)
		reqWithPrincipal := r.WithContext(ctx)

		// S8.6: Fail-Closed phone verification / payout reauth gate on authenticated write routes
		finalNext := next
		if h.writeGate != nil {
			finalNext = http.HandlerFunc(func(rw http.ResponseWriter, rr *http.Request) {
				if code, msg, blocked := h.writeGate(rr.Context(), *principal, rr.Method, rr.URL.Path); blocked {
					httpx.WriteError(rw, rr, http.StatusForbidden, code, msg)
					return
				}
				next.ServeHTTP(rw, rr)
			})
		}

		// Automatically apply per-session HMAC-SHA256 + ±60s + Nonce dedup on all AUTH_PLAYER write methods
		h.writeSignerMW(finalNext).ServeHTTP(w, reqWithPrincipal)
	})
}

func (h *HTTPHandler) setSessionCookie(w http.ResponseWriter, rawToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     h.cookieName(),
		Value:    rawToken,
		Path:     "/",
		HttpOnly: true,
		Secure:   h.secureCookie,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int(IdleSessionTTL.Seconds()),
	})
}

func (h *HTTPHandler) clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     h.cookieName(),
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   h.secureCookie,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1,
	})
}

func (h *HTTPHandler) resolveSiteCode(r *http.Request, bodySite string) string {
	if s := strings.ToUpper(strings.TrimSpace(r.Header.Get(HeaderSiteCountry))); s != "" {
		return s
	}
	if s := strings.ToUpper(strings.TrimSpace(bodySite)); s != "" {
		return s
	}
	return h.defaultSite
}

func (h *HTTPHandler) resolveRiskIPHash(r *http.Request) string {
	if hashed := strings.TrimSpace(r.Header.Get(HeaderRiskIPHashCurr)); hashed != "" {
		return hashed
	}
	// Never store or pass plaintext IP: hash RemoteAddr host on the fly if running locally without Edge Nginx.
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	if host == "" {
		return ""
	}
	mac := hmac.New(sha256.New, h.riskIPFallback)
	_, _ = mac.Write([]byte(host))
	return hex.EncodeToString(mac.Sum(nil))
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/auth/otp/request", httpx.AuthAnon, h.handleOTPRequest)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/auth/otp/verify", httpx.AuthAnon, h.handleOTPVerify)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/auth/me", httpx.AuthPlayer, h.handleMe)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/auth/logout", httpx.AuthPlayer, h.handleLogout)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/auth/logout-all", httpx.AuthPlayer, h.handleLogoutAll)
}

func (h *HTTPHandler) handleOTPRequest(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email    string `json:"email"`
		SiteCode string `json:"site_code,omitempty"`
		Locale   string `json:"locale,omitempty"`
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "invalid request body")
		return
	}

	out, err := h.svc.RequestOTP(r.Context(), RequestOTPInput{
		SiteCode:     h.resolveSiteCode(r, body.SiteCode),
		Email:        body.Email,
		Locale:       body.Locale,
		CaptchaToken: r.Header.Get(HeaderCaptchaResponse),
		RiskIPHash:   h.resolveRiskIPHash(r),
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrSiteUnavailable):
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "SITE_UNAVAILABLE", "site is not active or unconfigured")
		case errors.Is(err, ErrInvalidEmail):
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_EMAIL", "invalid email address")
		case errors.Is(err, ErrDisposableEmail):
			httpx.WriteError(w, r, http.StatusForbidden, "DISPOSABLE_EMAIL_NOT_ALLOWED", "disposable or temporary email addresses are not allowed")
		case errors.Is(err, ErrCaptchaMissing):
			httpx.WriteError(w, r, http.StatusBadRequest, "CAPTCHA_FAILED", "missing X-Captcha-Response header")
		case errors.Is(err, ErrCaptchaRejected):
			httpx.WriteError(w, r, http.StatusForbidden, "CAPTCHA_FAILED", "captcha verification rejected")
		case errors.Is(err, ErrCaptchaUpstream):
			httpx.WriteError(w, r, http.StatusInternalServerError, "CAPTCHA_UPSTREAM_ERROR", "captcha verification unavailable")
		case errors.Is(err, ErrOTPCooldown):
			if out.RetryAfterSec > 0 {
				w.Header().Set("Retry-After", strconv.Itoa(out.RetryAfterSec))
			}
			httpx.WriteError(w, r, http.StatusTooManyRequests, "OTP_COOLDOWN", "please wait before requesting another code")
		case errors.Is(err, ErrRateLimited):
			if out.RetryAfterSec > 0 {
				w.Header().Set("Retry-After", strconv.Itoa(out.RetryAfterSec))
			}
			httpx.WriteError(w, r, http.StatusTooManyRequests, "OTP_RATE_LIMITED", "otp request rate limit exceeded ("+out.DeniedDim+")")
		case errors.Is(err, ErrOTPDeliveryFailed):
			httpx.WriteError(w, r, http.StatusBadGateway, "OTP_DELIVERY_FAILED", "failed to deliver verification code")
		default:
			httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to process otp request")
		}
		return
	}

	httpx.WriteOK(w, r, map[string]any{
		"site_code":      out.SiteCode,
		"provider":       out.Provider,
		"expires_in_sec": out.ExpiresInSec,
		"cooldown_sec":   out.CooldownSec,
	})
}

func (h *HTTPHandler) handleOTPVerify(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Email      string `json:"email"`
		Code       string `json:"code"`
		SiteCode   string `json:"site_code,omitempty"`
		ClientType string `json:"client_type,omitempty"`
		DeviceID   string `json:"device_id,omitempty"`
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "invalid request body")
		return
	}

	deviceID := strings.TrimSpace(body.DeviceID)
	if deviceID == "" {
		deviceID = strings.TrimSpace(r.Header.Get(signing.HeaderDeviceID))
	}

	out, err := h.svc.VerifyOTP(r.Context(), VerifyOTPInput{
		SiteCode:   h.resolveSiteCode(r, body.SiteCode),
		Email:      body.Email,
		Code:       body.Code,
		ClientType: body.ClientType,
		DeviceID:   deviceID,
		RiskIPHash: h.resolveRiskIPHash(r),
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrSiteUnavailable):
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "SITE_UNAVAILABLE", "site is not active or unconfigured")
		case errors.Is(err, ErrInvalidEmail):
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_EMAIL", "invalid email address")
		case errors.Is(err, ErrDisposableEmail):
			httpx.WriteError(w, r, http.StatusForbidden, "DISPOSABLE_EMAIL_NOT_ALLOWED", "disposable or temporary email addresses are not allowed")
		case errors.Is(err, ErrInvalidClientType):
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_CLIENT_TYPE", "client_type must be WEB, IOS, or ANDROID")
		case errors.Is(err, ErrOTPExpired):
			httpx.WriteError(w, r, http.StatusUnauthorized, "OTP_EXPIRED", "verification code expired or not found")
		case errors.Is(err, ErrOTPMaxAttempts):
			httpx.WriteError(w, r, http.StatusTooManyRequests, "OTP_MAX_ATTEMPTS", "too many invalid verification attempts")
		case errors.Is(err, ErrOTPInvalid):
			httpx.WriteError(w, r, http.StatusUnauthorized, "OTP_INVALID", "invalid verification code")
		case errors.Is(err, ErrAccountFrozen):
			httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
		case errors.Is(err, ErrSiteMismatch):
			httpx.WriteError(w, r, http.StatusForbidden, "SITE_MISMATCH", "account belongs to a different site")
		default:
			httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to verify otp")
		}
		return
	}

	respData := map[string]any{
		"user": map[string]any{
			"id":                      out.User.ID,
			"public_uid":              out.User.PublicUID,
			"site_code":               out.User.SiteCode,
			"home_currency":           out.User.HomeCurrency,
			"account_mode":            out.User.AccountMode,
			"is_frozen":               out.User.IsFrozen,
			"first_deposit_completed": out.User.FirstDepositCompleted,
		},
		"is_new_user":         out.IsNewUser,
		"session_id":          out.Session.ID,
		"client_type":         out.Session.ClientType,
		"session_sign_key":    out.SessionSignKeyHex,
		"idle_expires_at":     out.Session.IdleExpiresAt.UTC().Format(time.RFC3339),
		"absolute_expires_at": out.Session.AbsoluteExpiresAt.UTC().Format(time.RFC3339),
		"iana_timezone":       out.Site.IANATimezone,
	}

	if out.Session.ClientType == ClientTypeWeb {
		// Web: token ONLY in HttpOnly Cookie, NEVER echoed in JSON response body!
		h.setSessionCookie(w, out.RawAccessToken)
	} else {
		// Native App (IOS/ANDROID): return access_token + session_sign_key for Keychain/Keystore storage
		respData["access_token"] = out.RawAccessToken
	}

	httpx.WriteOK(w, r, respData)
}

func (h *HTTPHandler) handleMe(w http.ResponseWriter, r *http.Request) {
	p, ok := PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "authentication required")
		return
	}
	tzName := "UTC"
	if site, err := h.svc.GetSiteInfo(r.Context(), p.User.SiteCode); err == nil && site.IANATimezone != "" {
		tzName = site.IANATimezone
	}
	httpx.WriteOK(w, r, map[string]any{
		"user": map[string]any{
			"id":                      p.User.ID,
			"public_uid":              p.User.PublicUID,
			"site_code":               p.User.SiteCode,
			"home_currency":           p.User.HomeCurrency,
			"account_mode":            p.User.AccountMode,
			"is_frozen":               p.User.IsFrozen,
			"first_deposit_completed": p.User.FirstDepositCompleted,
			"active_primary_rail":     p.User.ActivePrimaryRail,
		},
		"session": map[string]any{
			"id":                  p.Session.ID,
			"client_type":         p.Session.ClientType,
			"auth_transport":      p.AuthTransport,
			"idle_expires_at":     p.Session.IdleExpiresAt.UTC().Format(time.RFC3339),
			"absolute_expires_at": p.Session.AbsoluteExpiresAt.UTC().Format(time.RFC3339),
		},
		"iana_timezone": tzName,
	})
}

func (h *HTTPHandler) handleLogout(w http.ResponseWriter, r *http.Request) {
	p, ok := PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "authentication required")
		return
	}
	if err := h.svc.Logout(r.Context(), p); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to logout")
		return
	}
	if p.AuthTransport == AuthTransportCookie {
		h.clearSessionCookie(w)
	}
	httpx.WriteOK(w, r, map[string]any{"logged_out": true})
}

func (h *HTTPHandler) handleLogoutAll(w http.ResponseWriter, r *http.Request) {
	p, ok := PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "authentication required")
		return
	}
	if err := h.svc.LogoutAll(r.Context(), p); err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to logout all sessions")
		return
	}
	if p.AuthTransport == AuthTransportCookie {
		h.clearSessionCookie(w)
	}
	httpx.WriteOK(w, r, map[string]any{"logged_out_all": true})
}

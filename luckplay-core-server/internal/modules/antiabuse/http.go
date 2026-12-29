package antiabuse

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type HTTPHandler struct {
	svc         *Service
	sites       *siteconfig.Service
	defaultSite string
}

func NewHTTPHandler(svc *Service, sites *siteconfig.Service, defaultSite string) *HTTPHandler {
	ds := strings.ToUpper(strings.TrimSpace(defaultSite))
	if ds == "" {
		ds = "TH"
	}
	return &HTTPHandler{svc: svc, sites: sites, defaultSite: ds}
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/auth/verification-status", httpx.AuthPlayer, h.handlePlayerVerificationStatus)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/auth/verification/phone/request", httpx.AuthPlayer, h.handlePlayerRequestPhoneOTP)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/auth/verification/phone/verify", httpx.AuthPlayer, h.handlePlayerVerifyPhoneOTP)
}

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/otp/providers/email", "risk:anti_abuse:read", h.handleEmailProvider)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/otp/providers/email", "risk:policy:write", h.handleEmailProvider)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/otp/providers/ueasytel", "risk:anti_abuse:read", h.handleProvider)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/otp/providers/ueasytel", "risk:policy:write", h.handleProvider)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/otp/providers/ueasytel/test", "risk:policy:write", h.handleProviderTest)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/otp/records", "risk:anti_abuse:read", h.handleOTPPage)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/risk/anti-abuse/flagged", "risk:anti_abuse:read", h.handleAdminListFlagged)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/risk/anti-abuse/users/{user_id}/signals", "risk:anti_abuse:read", h.handleAdminUserSignals)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/risk/anti-abuse/users/{user_id}/review", "risk:anti_abuse:write", h.handleAdminReviewUser)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/risk/anti-abuse/users/{user_id}/phone-override", "risk:phone:override", h.handleAdminPhoneOverride)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/risk/anti-abuse/policy", "risk:anti_abuse:read", h.handleAdminGetPolicy)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/risk/anti-abuse/policy", "risk:policy:write", h.handleAdminPutPolicy)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/risk/anti-abuse/scan", "risk:anti_abuse:write", h.handleAdminTriggerScan)
}

func (h *HTTPHandler) handlePlayerVerificationStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	res, err := h.svc.GetVerificationStatus(r.Context(), p.User.SiteCode, p.User.ID)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load verification status")
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handlePlayerRequestPhoneOTP(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req struct {
		Phone  string `json:"phone"`
		Locale string `json:"locale,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.svc.RequestPhoneVerificationOTP(
		r.Context(),
		p.User.SiteCode,
		p.User.ID,
		p.User.PublicUID,
		req.Phone,
		req.Locale,
		p.Session.DeviceID,
		strings.TrimSpace(r.Header.Get(auth.HeaderRiskIPHashCurr)),
	)
	if err != nil {
		h.writePlayerError(w, r, err, res.RetryAfterSec)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handlePlayerVerifyPhoneOTP(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req struct {
		Phone string `json:"phone"`
		Code  string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.svc.VerifyPhoneOTP(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, req.Phone, req.Code)
	if err != nil {
		h.writePlayerError(w, r, err, 0)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) writePlayerError(w http.ResponseWriter, r *http.Request, err error, retryAfterSec int) {
	switch {
	case errors.Is(err, ErrInvalidPhone), errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PHONE", err.Error())
	case errors.Is(err, ErrPhoneCallingCodeDenied):
		httpx.WriteError(w, r, http.StatusBadRequest, "PHONE_CALLING_CODE_DENIED", err.Error())
	case errors.Is(err, ErrPhoneAlreadyBound):
		httpx.WriteError(w, r, http.StatusConflict, "PHONE_ALREADY_BOUND", "this phone number is already verified by another account")
	case errors.Is(err, ErrPhoneCooldown):
		if retryAfterSec > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(retryAfterSec))
		}
		httpx.WriteError(w, r, http.StatusTooManyRequests, "PHONE_OTP_COOLDOWN", "please wait before requesting another verification code")
	case errors.Is(err, ErrSMSPaused):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "SMS_PAUSED", "sms paused")
	case errors.Is(err, ErrPhoneDailyLimit):
		httpx.WriteError(w, r, http.StatusTooManyRequests, "PHONE_OTP_DAILY_LIMIT", "daily phone verification code limit reached")
	case errors.Is(err, ErrOTPInvalid):
		httpx.WriteError(w, r, http.StatusBadRequest, "OTP_INVALID", "invalid or expired verification code")
	case errors.Is(err, auth.ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
	case errors.Is(err, ErrOTPDeliveryFailed):
		httpx.WriteError(w, r, http.StatusBadGateway, "OTP_DELIVERY_FAILED", "failed to send verification code")
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "phone verification request failed")
	}
}

func (h *HTTPHandler) handleAdminListFlagged(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	sc := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code")))
	if sc == "" {
		sc = h.defaultSite
	}
	mode := strings.TrimSpace(r.URL.Query().Get("filter"))
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	items, err := h.svc.ListFlaggedUsers(r.Context(), op, sc, mode, q, limit)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items, "site_code": sc})
}

func (h *HTTPHandler) handleAdminUserSignals(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	uid, err := idgen.ParseID(r.PathValue("user_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_USER_ID", "invalid user_id")
		return
	}
	detail, err := h.svc.GetUserSignals(r.Context(), op, uid)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, detail)
}

func (h *HTTPHandler) handleAdminReviewUser(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	uid, err := idgen.ParseID(r.PathValue("user_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_USER_ID", "invalid user_id")
		return
	}
	var req ReviewActionInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.svc.ReviewUser(r.Context(), op, uid, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminPhoneOverride(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	uid, err := idgen.ParseID(r.PathValue("user_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_USER_ID", "invalid user_id")
		return
	}
	var req PhoneOverrideInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.svc.AdminPhoneOverride(r.Context(), op, uid, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminGetPolicy(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	sc := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code")))
	if sc == "" {
		sc = h.defaultSite
	}
	if !op.CanAccessSite(sc) {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "site access denied")
		return
	}
	active, hist, err := h.sites.GetPolicyState(r.Context(), op, sc, siteconfig.PurposeAntiAbuse)
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	effectiveCfg, hasPol := siteconfig.DefaultAntiAbusePolicy(), active != nil
	if active != nil {
		effectiveCfg, err = siteconfig.ParseAndValidateAntiAbusePolicy(active.ConfigJSON)
		if err != nil {
			h.writeAdminError(w, r, err)
			return
		}
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code":     sc,
		"has_policy":    hasPol,
		"effective":     effectiveCfg,
		"active_policy": active,
		"history":       hist,
		"recommended_th": siteconfig.AntiAbusePolicyConfig{
			PhoneVerifyGateEnabled:   true,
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
		},
	})
}

func (h *HTTPHandler) handleAdminPutPolicy(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	var req struct {
		SiteCode        string          `json:"site_code"`
		ExpectedVersion uint64          `json:"expected_version"`
		ConfigJSON      json.RawMessage `json:"config_json"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	sc := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if sc == "" {
		sc = h.defaultSite
	}
	pol, err := h.sites.PublishPolicy(r.Context(), op, sc, siteconfig.PurposeAntiAbuse, siteconfig.PublishPolicyRequest{
		ExpectedVersion: req.ExpectedVersion,
		ConfigJSON:      req.ConfigJSON,
	}, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	h.svc.InvalidatePolicyCache(sc)
	httpx.WriteOK(w, r, pol)
}

func (h *HTTPHandler) handleAdminTriggerScan(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin auth required")
		return
	}
	op := ac.Operator
	stats, err := h.svc.RunSybilClusterScan(r.Context(), "MANUAL_ADMIN", op.ActorTag())
	if err != nil {
		h.writeAdminError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, stats)
}

func (h *HTTPHandler) writeAdminError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "site access denied")
	case errors.Is(err, ErrUserNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "USER_NOT_FOUND", "user not found")
	case errors.Is(err, ErrPhoneAlreadyBound):
		httpx.WriteError(w, r, http.StatusConflict, "PHONE_ALREADY_BOUND", "phone already bound to another user")
	case errors.Is(err, siteconfig.ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrInvalidInput), errors.Is(err, ErrInvalidPhone), errors.Is(err, siteconfig.ErrInvalidSiteInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", err.Error())
	}
}

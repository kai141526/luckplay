package profile

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/avatars/{key...}", httpx.AuthAnon, h.handleGetPublicAvatar)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/account/profile", httpx.AuthPlayer, h.handleGetProfile)
	pr.RegisterPublicRoute(http.MethodPut, "/api/v1/account/profile", httpx.AuthPlayer, h.handleUpdateProfile)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/account/profile/avatar", httpx.AuthPlayer, h.handleUploadAvatar)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/account/change-email/start", httpx.AuthPlayer, h.handleStartEmailChange)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/account/change-email/verify-old", httpx.AuthPlayer, h.handleVerifyOldEmail)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/account/change-email/verify-new", httpx.AuthPlayer, h.handleVerifyNewEmail)
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/users/{uid}/hide-nickname", "user:profile:moderate", h.handleAdminHideNickname)
}

func writeProfileError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", err.Error())
	case errors.Is(err, ErrInflightCashoutLocked):
		httpx.WriteError(w, r, http.StatusConflict, "EMAIL_CHANGE_LOCKED_CASHOUT", err.Error())
	case errors.Is(err, ErrCurrentEmailMismatch):
		httpx.WriteError(w, r, http.StatusBadRequest, "CURRENT_EMAIL_MISMATCH", err.Error())
	case errors.Is(err, ErrSameEmail):
		httpx.WriteError(w, r, http.StatusBadRequest, "SAME_EMAIL", err.Error())
	case errors.Is(err, ErrEmailAlreadyInUse):
		httpx.WriteError(w, r, http.StatusConflict, "EMAIL_ALREADY_IN_USE", err.Error())
	case errors.Is(err, auth.ErrInvalidEmail):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_EMAIL", err.Error())
	case errors.Is(err, auth.ErrOTPInvalid), errors.Is(err, auth.ErrOTPExpired), errors.Is(err, auth.ErrOTPMaxAttempts):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_OTP", err.Error())
	case errors.Is(err, ErrInvalidNickname), errors.Is(err, ErrInvalidAvatar), errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	case errors.Is(err, ErrOTPDeliveryFailed):
		httpx.WriteError(w, r, http.StatusBadGateway, "OTP_DELIVERY_FAILED", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "profile request failed")
	}
}

func (h *Handler) handleGetPublicAvatar(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	rc, mimeType, err := h.svc.OpenPublicAvatar(r.Context(), key)
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	defer func() { _ = rc.Close() }()
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, rc)
}

func (h *Handler) handleGetProfile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	res, err := h.svc.GetProfile(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID)
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleUpdateProfile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body UpdateProfileInput
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.UpdateProfile(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, body)
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleUploadAvatar(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var raw []byte
	var err error
	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if strings.HasPrefix(ct, "multipart/form-data") {
		r.Body = http.MaxBytesReader(w, r.Body, MaxAvatarBytes+64*1024)
		if err := r.ParseMultipartForm(MaxAvatarBytes); err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_AVATAR", "avatar file too large or invalid multipart payload")
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_AVATAR", "file field is required")
			return
		}
		defer func() { _ = file.Close() }()
		raw, err = io.ReadAll(io.LimitReader(file, MaxAvatarBytes+1))
		if err != nil || len(raw) > MaxAvatarBytes {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_AVATAR", "avatar exceeds 2MB limit")
			return
		}
	} else {
		r.Body = http.MaxBytesReader(w, r.Body, MaxAvatarBytes+1)
		raw, err = io.ReadAll(io.LimitReader(r.Body, MaxAvatarBytes+1))
		if err != nil || len(raw) == 0 || len(raw) > MaxAvatarBytes {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_AVATAR", "avatar payload must be 1B..2MB")
			return
		}
	}
	res, err := h.svc.UploadAvatar(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, raw)
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleStartEmailChange(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body struct {
		CurrentEmail string `json:"current_email"`
		Locale       string `json:"locale,omitempty"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	expSec, err := h.svc.StartEmailChange(r.Context(), p.User.SiteCode, p.User.ID, body.CurrentEmail, body.Locale)
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"sent": true, "expires_in_sec": expSec})
}

func (h *Handler) handleVerifyOldEmail(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body struct {
		CurrentEmail string `json:"current_email"`
		OldCode      string `json:"old_code"`
		NewEmail     string `json:"new_email"`
		Locale       string `json:"locale,omitempty"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	tok, expSec, err := h.svc.VerifyOldAndSendNewOTP(r.Context(), p.User.SiteCode, p.User.ID, body.CurrentEmail, body.OldCode, body.NewEmail, body.Locale)
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"change_token": tok, "expires_in_sec": expSec})
}

func (h *Handler) handleVerifyNewEmail(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body struct {
		ChangeToken string `json:"change_token"`
		NewEmail    string `json:"new_email"`
		NewCode     string `json:"new_code"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	if err := h.svc.CompleteEmailChange(r.Context(), p.User.ID, p.Session.ID, p.User.PublicUID, body.ChangeToken, body.NewEmail, body.NewCode); err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"changed": true})
}

func (h *Handler) handleAdminHideNickname(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	uid := strings.TrimSpace(r.PathValue("uid"))
	var body struct {
		Reason string `json:"reason"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.AdminHideNickname(r.Context(), ac.Operator, uid, body.Reason, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeProfileError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

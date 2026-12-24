package referral

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/marketing"
	"luckplay-core-server/internal/platform/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/referral/offer", httpx.AuthAnon, h.handlePublicOffer)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/referral/summary", httpx.AuthPlayer, h.handleMySummary)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/referral/friends", httpx.AuthPlayer, h.handleMyFriends)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/referral/bind", httpx.AuthPlayer, h.handleBindCode)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/referral/claim", httpx.AuthPlayer, h.handleClaimRebates)
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/referral/config", "marketing:referral:read", h.handleAdminGetConfig)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/referral/config", "marketing:referral:write", h.handleAdminUpsertConfig)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/referral/bindings", "marketing:referral:read", h.handleAdminListBindings)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/referral/accruals", "marketing:referral:read", h.handleAdminListAccruals)
}

func writeRefError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrReferralPaused):
		httpx.WriteError(w, r, http.StatusConflict, "REFERRAL_PAUSED", err.Error())
	case errors.Is(err, ErrCodeNotFound):
		httpx.WriteError(w, r, http.StatusBadRequest, "REFERRAL_CODE_NOT_FOUND", err.Error())
	case errors.Is(err, ErrSelfReferral):
		httpx.WriteError(w, r, http.StatusBadRequest, "SELF_REFERRAL_FORBIDDEN", err.Error())
	case errors.Is(err, ErrMutualReferral):
		httpx.WriteError(w, r, http.StatusBadRequest, "MUTUAL_REFERRAL_FORBIDDEN", err.Error())
	case errors.Is(err, ErrSiteMismatch):
		httpx.WriteError(w, r, http.StatusForbidden, "CROSS_SITE_REFERRAL_FORBIDDEN", err.Error())
	case errors.Is(err, ErrAlreadyBound):
		httpx.WriteError(w, r, http.StatusConflict, "REFERRAL_ALREADY_BOUND", err.Error())
	case errors.Is(err, ErrBindWindowExpired):
		httpx.WriteError(w, r, http.StatusConflict, "REFERRAL_BIND_WINDOW_EXPIRED", err.Error())
	case errors.Is(err, ErrFirstDepositDone):
		httpx.WriteError(w, r, http.StatusConflict, "REFERRAL_AFTER_FIRST_DEPOSIT", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", err.Error())
	case errors.Is(err, ErrPromoRiskRestricted):
		httpx.WriteError(w, r, http.StatusForbidden, "PROMO_RISK_RESTRICTED", err.Error())
	case errors.Is(err, ErrNothingToClaim):
		httpx.WriteError(w, r, http.StatusConflict, "NOTHING_TO_CLAIM", err.Error())
	case errors.Is(err, ErrEscrowPoolInvalid), errors.Is(err, marketing.ErrEscrowBudgetInsufficient), errors.Is(err, marketing.ErrEscrowPoolNotFound):
		httpx.WriteError(w, r, http.StatusConflict, "ESCROW_BUDGET_INSUFFICIENT", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "referral request failed")
	}
}

func (h *Handler) handlePublicOffer(w http.ResponseWriter, r *http.Request) {
	site := strings.TrimSpace(r.URL.Query().Get("site_code"))
	if site == "" {
		site = strings.TrimSpace(r.Header.Get(auth.HeaderSiteCountry))
	}
	if site == "" {
		site = "TH"
	}
	res, err := h.svc.GetPublicOffer(r.Context(), site)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleMySummary(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	sum, friends, err := h.svc.GetMySummaryAndFriends(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"summary": sum, "friends": friends})
}

func (h *Handler) handleMyFriends(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	_, friends, err := h.svc.GetMySummaryAndFriends(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": friends})
}

func (h *Handler) handleBindCode(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body struct {
		ReferralCode string `json:"referral_code"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	inviterUID, err := h.svc.BindReferralCode(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, body.ReferralCode)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"bound": true, "inviter_uid": inviterUID})
}

func (h *Handler) handleClaimRebates(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	res, err := h.svc.ClaimMyRebates(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleAdminGetConfig(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	cfg, err := h.svc.GetAdminConfig(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"config": cfg})
}

func (h *Handler) handleAdminUpsertConfig(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req UpsertConfigRequest
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.UpsertAdminConfig(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleAdminListBindings(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListAdminBindings(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), 50)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminListAccruals(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListAdminAccruals(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), 50)
	if err != nil {
		writeRefError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

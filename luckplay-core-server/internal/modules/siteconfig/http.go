package siteconfig

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"luckplay-core-server/internal/kernel/riskip"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
)

type HTTPHandler struct {
	svc *Service
}

func NewHTTPHandler(svc *Service) *HTTPHandler {
	return &HTTPHandler{svc: svc}
}

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites", "site:config:read", h.handleListSites)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites", "site:config:write", h.handleCreateSite)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sites/{site}", "site:config:write", h.handleUpdateSite)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites/{site}/policies/{purpose}", "site:policy:read", h.handleGetPolicy)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites/{site}/policies/{purpose}", "site:policy:write", h.handlePublishPolicy)
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/site-bootstrap", httpx.AuthAnon, h.handlePublicBootstrap)
}

func (h *HTTPHandler) handleListSites(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	sites, err := h.svc.ListSitesForOperator(r.Context(), ac.Operator)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": sites})
}

func (h *HTTPHandler) handleCreateSite(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	var req UpsertSiteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreateSite(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeSiteErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleUpdateSite(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	var req UpsertSiteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	req.SiteCode = r.PathValue("site")
	updated, err := h.svc.UpdateSite(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeSiteErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleGetPolicy(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	purpose := PolicyPurpose(strings.ToUpper(strings.TrimSpace(r.PathValue("purpose"))))
	active, hist, err := h.svc.GetPolicyState(r.Context(), ac.Operator, site, purpose)
	if err != nil {
		writeSiteErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code": normalizeSiteCode(site),
		"purpose":   purpose,
		"is_open":   active != nil && active.IsActive,
		"active":    active,
		"history":   hist,
	})
}

func (h *HTTPHandler) handlePublishPolicy(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	purpose := PolicyPurpose(strings.ToUpper(strings.TrimSpace(r.PathValue("purpose"))))
	var req PublishPolicyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	published, err := h.svc.PublishPolicy(r.Context(), ac.Operator, site, purpose, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeSiteErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", published)
}

func (h *HTTPHandler) handlePublicBootstrap(w http.ResponseWriter, r *http.Request) {
	siteCode := strings.TrimSpace(r.Header.Get(riskip.HeaderSiteCountry))
	boot, err := h.svc.GetPublicBootstrap(r.Context(), siteCode)
	if err != nil {
		httpx.WriteError(w, r, http.StatusNotFound, "SITE_DISABLED", "site is not configured or disabled")
		return
	}
	httpx.WriteOK(w, r, boot)
}

func writeSiteErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrSiteNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "SITE_NOT_FOUND", err.Error())
	case errors.Is(err, ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	case errors.Is(err, adminauth.ErrConflict):
		httpx.WriteError(w, r, http.StatusConflict, "SITE_ALREADY_EXISTS", err.Error())
	case errors.Is(err, ErrInvalidSiteInput), errors.Is(err, ErrInvalidPurpose):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

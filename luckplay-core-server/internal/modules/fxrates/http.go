package fxrates

import (
	"encoding/json"
	"errors"
	"net/http"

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
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites/{site}/fx-rates", "fx:rate:read", h.handleListRates)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites/{site}/fx-rates", "fx:rate:write", h.handlePublishRate)
}

func (h *HTTPHandler) handleListRates(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	active, hist, err := h.svc.ListRates(r.Context(), ac.Operator, site)
	if err != nil {
		writeFXErr(w, r, err)
		return
	}
	var activeVer uint64
	if active != nil {
		activeVer = active.Version
	}
	httpx.WriteOK(w, r, map[string]any{
		"active_version": activeVer,
		"active":         active,
		"history":        hist,
	})
}

func (h *HTTPHandler) handlePublishRate(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	var req PublishRateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	receipt, err := h.svc.PublishRate(r.Context(), ac.Operator, site, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeFXErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", receipt)
}

func writeFXErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrSiteNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "SITE_NOT_FOUND", err.Error())
	case errors.Is(err, ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "FX_VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrCoSignRequired):
		httpx.WriteError(w, r, http.StatusPreconditionRequired, "FX_COSIGN_REQUIRED", err.Error())
	case errors.Is(err, ErrInvalidCoSign):
		httpx.WriteError(w, r, http.StatusForbidden, "FX_INVALID_COSIGN", err.Error())
	case errors.Is(err, ErrInvalidSpread), errors.Is(err, ErrInvalidFee), errors.Is(err, ErrInvalidEffective):
		httpx.WriteError(w, r, http.StatusBadRequest, "FX_INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

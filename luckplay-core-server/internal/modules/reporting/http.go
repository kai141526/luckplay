package reporting

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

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
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/reports/overview", "report:financial:read", h.handleOverview)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/reports/packs-rtp", "report:financial:read", h.handlePacksRTP)
}

func parseOverviewQuery(r *http.Request, op adminauth.Operator) (OverviewQuery, error) {
	site := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code")))
	if site == "" {
		site = strings.ToUpper(strings.TrimSpace(r.Header.Get("X-Site-Code")))
	}
	if site == "" && len(op.AllowedSites) > 0 && op.AllowedSites[0] != "*" {
		site = strings.ToUpper(strings.TrimSpace(op.AllowedSites[0]))
	}
	if site == "" && op.IsSuperAdmin {
		site = "TH"
	}
	var tzPtr *int
	if rawTZ := strings.TrimSpace(r.URL.Query().Get("tz_offset_minutes")); rawTZ != "" {
		v, err := strconv.Atoi(rawTZ)
		if err != nil {
			return OverviewQuery{}, ErrInvalidInput
		}
		tzPtr = &v
	}
	return OverviewQuery{
		SiteCode:        site,
		FromDate:        r.URL.Query().Get("from_date"),
		ToDate:          r.URL.Query().Get("to_date"),
		TZOffsetMinutes: tzPtr,
	}, nil
}

func (h *HTTPHandler) handleOverview(w http.ResponseWriter, r *http.Request) {
	authCtx, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	q, err := parseOverviewQuery(r, authCtx.Operator)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	res, err := h.svc.GetOverview(r.Context(), authCtx.Operator, q)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handlePacksRTP(w http.ResponseWriter, r *http.Request) {
	authCtx, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	q, err := parseOverviewQuery(r, authCtx.Operator)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	res, err := h.svc.GetPacksRTP(r.Context(), authCtx.Operator, q)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func writeErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrSiteNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "SITE_NOT_FOUND", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load reporting data")
	}
}

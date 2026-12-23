package lobbyfeed

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type HTTPHandler struct {
	svc         *Service
	defaultSite string
}

func NewHTTPHandler(svc *Service, defaultSite string) *HTTPHandler {
	return &HTTPHandler{
		svc:         svc,
		defaultSite: strings.ToUpper(strings.TrimSpace(defaultSite)),
	}
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/cms/banners", httpx.AuthAnon, h.handlePublicBanners)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/lobby/highlights", httpx.AuthAnon, h.handlePublicHighlights)
}

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites/{site}/cms/banners", "cms:banner:read", h.handleAdminListBanners)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites/{site}/cms/banners", "cms:banner:write", h.handleAdminCreateBanner)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sites/{site}/cms/banners/{banner_id}", "cms:banner:write", h.handleAdminUpdateBanner)
	ar.RegisterAdminRoute(http.MethodDelete, "/api/v1/admin/sites/{site}/cms/banners/{banner_id}", "cms:banner:write", h.handleAdminDeleteBanner)
}

const maxBannerBodyBytes = 64 * 1024

func decodeStrictJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxBannerBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON data")
	}
	return nil
}

func (h *HTTPHandler) resolvePublicSite(r *http.Request) string {
	site := strings.ToUpper(strings.TrimSpace(r.Header.Get("X-Site-Country")))
	if site == "" {
		site = strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code")))
	}
	if site == "" {
		site = h.defaultSite
	}
	return site
}

func (h *HTTPHandler) handlePublicBanners(w http.ResponseWriter, r *http.Request) {
	site := h.resolvePublicSite(r)
	items, err := h.svc.ListPublicBanners(r.Context(), site)
	if err != nil {
		writeLobbyErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code": site,
		"items":     items,
	})
}

func (h *HTTPHandler) handlePublicHighlights(w http.ResponseWriter, r *http.Request) {
	site := h.resolvePublicSite(r)
	var afterID idgen.ID
	if raw := strings.TrimSpace(r.URL.Query().Get("after_id")); raw != "" {
		parsed, err := idgen.ParseID(raw)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid after_id")
			return
		}
		afterID = parsed
	}
	res, err := h.svc.GetLobbyHighlights(r.Context(), site, afterID)
	if err != nil {
		writeLobbyErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminListBanners(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	items, err := h.svc.ListAdminBanners(r.Context(), ac.Operator, site)
	if err != nil {
		writeLobbyErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code": strings.ToUpper(strings.TrimSpace(site)),
		"items":     items,
	})
}

func (h *HTTPHandler) handleAdminCreateBanner(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	var req UpsertBannerRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreateBanner(r.Context(), ac.Operator, site, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeLobbyErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleAdminUpdateBanner(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	bannerID, err := idgen.ParseID(r.PathValue("banner_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid banner_id")
		return
	}
	var req UpsertBannerRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	updated, err := h.svc.UpdateBanner(r.Context(), ac.Operator, site, bannerID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeLobbyErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleAdminDeleteBanner(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	bannerID, err := idgen.ParseID(r.PathValue("banner_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid banner_id")
		return
	}
	if err := h.svc.DeleteBanner(r.Context(), ac.Operator, site, bannerID, httpx.RequestIDFromContext(r.Context())); err != nil {
		writeLobbyErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"deleted": true, "id": bannerID})
}

func writeLobbyErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator has no access to this site")
	case errors.Is(err, ErrInvalidInput), errors.Is(err, ErrInvalidLinkTarget):
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", err.Error())
	case errors.Is(err, ErrNotFound), errors.Is(err, ErrSiteNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrMaxBannersReached):
		httpx.WriteError(w, r, http.StatusConflict, "MAX_BANNERS_REACHED", err.Error())
	case errors.Is(err, ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "cms banner operation failed")
	}
}

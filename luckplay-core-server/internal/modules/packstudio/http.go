package packstudio

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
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

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/packs", "pack:studio:read", h.handleListPacks)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/packs", "pack:studio:write", h.handleCreatePack)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/packs/{pack_id}", "pack:studio:read", h.handleGetPack)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/packs/{pack_id}", "pack:studio:write", h.handleUpdatePack)
	ar.RegisterAdminRoute(http.MethodDelete, "/api/v1/admin/packs/{pack_id}", "pack:studio:write", h.handleDeletePack)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/packs/{pack_id}/autofill-draft", "pack:studio:write", h.handleAutofillDraft)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/packs/{pack_id}/preview-compile", "pack:studio:write", h.handlePreviewCompile)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/packs/{pack_id}/publish", "pack:studio:publish", h.handlePublishPack)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/packs/{pack_id}/unpublish", "pack:studio:unpublish", h.handleUnpublishPack)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/packs/{pack_id}/relist", "pack:studio:publish", h.handleRelistPack)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/packs/{pack_id}/versions", "pack:studio:read", h.handleListVersions)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/packs/{pack_id}/versions/{version_id}", "pack:studio:read", h.handleGetVersion)
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/packs", httpx.AuthAnon, h.handlePublicListPacks)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/packs/{pack_id}", httpx.AuthAnon, h.handlePublicGetPack)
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

func (h *HTTPHandler) handleListPacks(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	q := r.URL.Query()
	siteCode := strings.ToUpper(strings.TrimSpace(q.Get("site_code")))
	filter := PackFilter{
		IPCode:  strings.ToUpper(strings.TrimSpace(q.Get("ip_code"))),
		Status:  PackStatus(strings.ToUpper(strings.TrimSpace(q.Get("status")))),
		Keyword: strings.TrimSpace(q.Get("keyword")),
	}
	items, err := h.svc.ListPacks(r.Context(), ac.Operator, siteCode, filter)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreatePack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	var req UpsertPackRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreatePack(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleGetPack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	pack, err := h.svc.GetPack(r.Context(), ac.Operator, packID)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, pack)
}

func (h *HTTPHandler) handleUpdatePack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	var req UpsertPackRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	updated, err := h.svc.UpdatePack(r.Context(), ac.Operator, packID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleDeletePack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	if err := h.svc.DeleteDraft(r.Context(), ac.Operator, packID, httpx.RequestIDFromContext(r.Context())); err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"deleted": true, "pack_id": packID.String()})
}

func decodeOptionalJSON(r *http.Request, dst any) error {
	if r.Body == nil {
		return nil
	}
	err := json.NewDecoder(r.Body).Decode(dst)
	if err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}

func (h *HTTPHandler) handleAutofillDraft(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	var req AutofillDraftRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.AutofillDraft(r.Context(), ac.Operator, packID, req)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handlePreviewCompile(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	var req PreviewCompileRequest
	if err := decodeOptionalJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.PreviewCompile(r.Context(), ac.Operator, packID, req)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handlePublishPack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	var req PublishPackRequest
	if err := decodeOptionalJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.Publish(r.Context(), ac.Operator, packID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleUnpublishPack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	var req UnpublishPackRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	updated, err := h.svc.Unpublish(r.Context(), ac.Operator, packID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleRelistPack(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	var req RelistPackRequest
	if err := decodeOptionalJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.Relist(r.Context(), ac.Operator, packID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleListVersions(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	items, err := h.svc.ListPoolVersions(r.Context(), ac.Operator, packID)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleGetVersion(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	verID, err := idgen.ParseID(r.PathValue("version_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid version_id")
		return
	}
	ver, err := h.svc.GetPoolVersion(r.Context(), ac.Operator, packID, verID)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, ver)
}

func (h *HTTPHandler) handlePublicListPacks(w http.ResponseWriter, r *http.Request) {
	siteCode := h.resolvePublicSite(r)
	ipCode := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("ip_code")))
	items, err := h.svc.ListPublicPacks(r.Context(), siteCode, ipCode)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handlePublicGetPack(w http.ResponseWriter, r *http.Request) {
	siteCode := h.resolvePublicSite(r)
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "pack not found")
		return
	}
	detail, err := h.svc.GetPublicPackDetail(r.Context(), siteCode, packID)
	if err != nil {
		writePackErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, detail)
}

func writePackErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, siteconfig.ErrSiteDisabled):
		httpx.WriteError(w, r, http.StatusNotFound, "SITE_DISABLED", "site is disabled or not configured")
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrHistoryImmutable):
		httpx.WriteError(w, r, http.StatusConflict, "PACK_HISTORY_IMMUTABLE", err.Error())
	case errors.Is(err, ErrPoolHalted):
		httpx.WriteError(w, r, http.StatusConflict, "POOL_HALTED", err.Error())
	case errors.Is(err, ErrCoSignRequired):
		httpx.WriteError(w, r, http.StatusPreconditionRequired, "PACK_UNPUBLISH_COSIGN_REQUIRED", err.Error())
	case errors.Is(err, ErrInvalidCoSign):
		httpx.WriteError(w, r, http.StatusForbidden, "PACK_UNPUBLISH_INVALID_COSIGN", err.Error())
	case errors.Is(err, ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrConflict):
		httpx.WriteError(w, r, http.StatusConflict, "CONFLICT", err.Error())
	case errors.Is(err, ErrMarginCheckFailed):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "MARGIN_FLOOR_VIOLATION", err.Error())
	case errors.Is(err, ErrSiteNotConfigured):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "SITE_NOT_CONFIGURED", err.Error())
	case errors.Is(err, ErrSupplyNotReady):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "SUPPLY_NOT_READY", err.Error())
	case errors.Is(err, ErrSKUPriceInvalid):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "SKU_PRICE_INVALID", err.Error())
	case errors.Is(err, ErrSKUMissingImage):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "SKU_MISSING_IMAGE", err.Error())
	case errors.Is(err, ErrPoolWeights):
		httpx.WriteError(w, r, http.StatusBadRequest, "POOL_WEIGHTS_INVALID", err.Error())
	case errors.Is(err, ErrInvalidInput), errors.Is(err, ErrNoTargetSites):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

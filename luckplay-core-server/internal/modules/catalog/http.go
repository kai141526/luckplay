package catalog

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

type HTTPHandler struct {
	svc *Service
}

func NewHTTPHandler(svc *Service) *HTTPHandler {
	return &HTTPHandler{svc: svc}
}

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/ips", "catalog:sku:read", h.handleListIPs)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/ips", "catalog:ip:write", h.handleCreateIP)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/ips/{id}", "catalog:ip:write", h.handleUpdateIP)

	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/media/upload", "catalog:sku:write", h.handleUploadMedia)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/media/{id}", "catalog:sku:read", h.handleServeAdminMedia)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/skus", "catalog:sku:read", h.handleListSKUs)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/skus/picker", "catalog:sku:read", h.handleListSKUsPicker)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/skus/duplicates", "catalog:sku:read", h.handleFindDuplicates)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/skus", "catalog:sku:write", h.handleCreateSKU)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/skus/{id}", "catalog:sku:write", h.handleUpdateSKU)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/skus/{id}/prices", "catalog:price:write", h.handleApprovePrice)
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/ips", httpx.AuthAnon, h.handlePublicListIPs)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/media/{key...}", httpx.AuthAnon, h.handleServePublicMedia)
}

type publicIPDTO struct {
	ID        idgen.ID        `json:"id"`
	IPCode    string          `json:"ip_code"`
	NameEN    string          `json:"name_en"`
	NameI18n  json.RawMessage `json:"name_i18n"`
	IconURL   string          `json:"icon_url,omitempty"`
	SortOrder int             `json:"sort_order"`
}

func (h *HTTPHandler) handlePublicListIPs(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListIPs(r.Context(), true)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	out := make([]publicIPDTO, 0, len(items))
	for _, it := range items {
		out = append(out, publicIPDTO{
			ID:        it.ID,
			IPCode:    it.IPCode,
			NameEN:    it.NameEN,
			NameI18n:  it.NameI18n,
			IconURL:   it.IconURL,
			SortOrder: it.SortOrder,
		})
	}
	httpx.WriteOK(w, r, map[string]any{"items": out})
}

func (h *HTTPHandler) handleListIPs(w http.ResponseWriter, r *http.Request) {
	onlyActive := r.URL.Query().Get("active_only") == "1"
	items, err := h.svc.ListIPs(r.Context(), onlyActive)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreateIP(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	var req UpsertIPRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreateIP(r.Context(), ac.Operator, req)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleUpdateIP(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid ip id")
		return
	}
	var req UpsertIPRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	updated, err := h.svc.UpdateIP(r.Context(), ac.Operator, id, req)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleUploadMedia(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	// Cap total multipart body to MaxVideoBytes + 1MB overhead
	r.Body = http.MaxBytesReader(w, r.Body, mediastore.MaxVideoBytes+(1<<20))
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid multipart upload or file too large")
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "missing multipart file field")
		return
	}
	defer func() { _ = file.Close() }()

	data, err := io.ReadAll(io.LimitReader(file, mediastore.MaxVideoBytes+1))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "failed reading uploaded file")
		return
	}
	siteCode := r.FormValue("site_code")
	bizTag := r.FormValue("biz_tag")
	manualPriority := r.FormValue("is_manual_priority") != "0"

	created, err := h.svc.UploadMedia(r.Context(), ac.Operator, siteCode, bizTag, header.Filename, data, manualPriority)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleServeAdminMedia(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid media id")
		return
	}
	m, rc, err := h.svc.OpenAdminMedia(r.Context(), ac.Operator, id)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	defer func() { _ = rc.Close() }()
	writeMediaStream(w, m, rc, false)
}

func (h *HTTPHandler) handleServePublicMedia(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	m, rc, err := h.svc.OpenPublicMedia(r.Context(), key)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer func() { _ = rc.Close() }()
	writeMediaStream(w, m, rc, true)
}

func writeMediaStream(w http.ResponseWriter, m PublicMedia, rc io.ReadCloser, immutable bool) {
	w.Header().Set("Content-Type", m.MimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if m.MimeType == "image/svg+xml" {
		w.Header().Set("Content-Security-Policy", "sandbox")
	}
	if immutable {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "private, max-age=60")
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, rc)
}

func (h *HTTPHandler) handleListSKUs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Has("page") || q.Has("page_size") || q.Has("fmv_min_minor") || q.Has("fmv_max_minor") || q.Has("is_graded") {
		h.handleListSKUsPicker(w, r)
		return
	}
	ac, _ := adminauth.FromContext(r.Context())
	siteCode := strings.ToUpper(strings.TrimSpace(q.Get("site_code")))
	filter := SKUFilter{
		IPCode:      strings.ToUpper(strings.TrimSpace(q.Get("ip_code"))),
		SKUType:     SKUType(strings.ToUpper(strings.TrimSpace(q.Get("sku_type")))),
		GradeEntity: strings.ToUpper(strings.TrimSpace(q.Get("grade_entity"))),
		GradeLabel:  strings.TrimSpace(q.Get("grade_label")),
		SetCode:     strings.TrimSpace(q.Get("set_code")),
		CardNo:      strings.TrimSpace(q.Get("card_no")),
		Keyword:     strings.TrimSpace(q.Get("keyword")),
	}
	if scStr := strings.TrimSpace(q.Get("grade_score")); scStr != "" {
		if v, err := strconv.ParseUint(scStr, 10, 16); err == nil {
			u := uint16(v)
			filter.GradeScore = &u
		}
	}
	if curStr := strings.TrimSpace(q.Get("cursor")); curStr != "" {
		if cur, err := idgen.ParseID(curStr); err == nil {
			filter.CursorID = cur
		}
	}
	if limStr := strings.TrimSpace(q.Get("limit")); limStr != "" {
		if v, err := strconv.Atoi(limStr); err == nil {
			filter.Limit = v
		}
	}

	items, nextCursor, err := h.svc.ListSKUs(r.Context(), ac.Operator, siteCode, filter)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	var nextStr string
	if nextCursor > 0 {
		nextStr = nextCursor.String()
	}
	httpx.WriteOK(w, r, map[string]any{
		"items":       items,
		"next_cursor": nextStr,
	})
}

func (h *HTTPHandler) handleListSKUsPicker(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	q := r.URL.Query()
	siteCode := strings.ToUpper(strings.TrimSpace(q.Get("site_code")))
	if siteCode == "" && len(ac.Operator.AllowedSites) == 1 && ac.Operator.AllowedSites[0] != "*" {
		siteCode = ac.Operator.AllowedSites[0]
	}

	var whID idgen.ID
	if whStr := strings.TrimSpace(q.Get("warehouse_id")); whStr != "" {
		parsed, err := idgen.ParseID(whStr)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", "invalid warehouse_id")
			return
		}
		whID = parsed
	}

	filter := SKUPagedFilter{
		Eligibility: strings.ToLower(strings.TrimSpace(q.Get("eligibility"))),
		IPCode:      strings.ToUpper(strings.TrimSpace(q.Get("ip_code"))),
		SKUType:     SKUType(strings.ToUpper(strings.TrimSpace(q.Get("sku_type")))),
		Keyword:     strings.TrimSpace(q.Get("keyword")),
		IsGraded:    strings.TrimSpace(q.Get("is_graded")),
		GradeEntity: strings.ToUpper(strings.TrimSpace(q.Get("grade_entity"))),
	}
	if vStr := strings.TrimSpace(q.Get("fmv_min_minor")); vStr != "" {
		v, err := strconv.ParseUint(vStr, 10, 64)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", "invalid fmv_min_minor")
			return
		}
		filter.FMVMinMinor = &v
	}
	if vStr := strings.TrimSpace(q.Get("fmv_max_minor")); vStr != "" {
		v, err := strconv.ParseUint(vStr, 10, 64)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", "invalid fmv_max_minor")
			return
		}
		filter.FMVMaxMinor = &v
	}
	if pStr := strings.TrimSpace(q.Get("page")); pStr != "" {
		v, err := strconv.Atoi(pStr)
		if err != nil || v < 1 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", "page must be a positive integer")
			return
		}
		filter.Page = v
	}
	if psStr := strings.TrimSpace(q.Get("page_size")); psStr != "" {
		v, err := strconv.Atoi(psStr)
		if err != nil || v < 1 || v > 50 {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", "page_size must be between 1 and 50")
			return
		}
		filter.PageSize = v
	}

	res, err := h.svc.ListSKUsPaged(r.Context(), ac.Operator, siteCode, whID, filter)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleFindDuplicates(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	q := r.URL.Query()
	filter := DuplicateCheckFilter{
		OwnerSiteCode: strings.ToUpper(strings.TrimSpace(q.Get("site_code"))),
		IPCode:        strings.ToUpper(strings.TrimSpace(q.Get("ip_code"))),
		SKUType:       SKUType(strings.ToUpper(strings.TrimSpace(q.Get("sku_type")))),
		SetCode:       strings.TrimSpace(q.Get("set_code")),
		CardNo:        strings.TrimSpace(q.Get("card_no")),
		GradeEntity:   strings.ToUpper(strings.TrimSpace(q.Get("grade_entity"))),
		GradeLabel:    strings.TrimSpace(q.Get("grade_label")),
	}
	if scStr := strings.TrimSpace(q.Get("grade_score")); scStr != "" {
		if v, err := strconv.ParseUint(scStr, 10, 16); err == nil {
			u := uint16(v)
			filter.GradeScore = &u
		}
	}
	if exStr := strings.TrimSpace(q.Get("exclude_id")); exStr != "" {
		if id, err := idgen.ParseID(exStr); err == nil {
			filter.ExcludeID = id
		}
	}
	items, err := h.svc.FindDuplicates(r.Context(), ac.Operator, filter)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreateSKU(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	var req UpsertSKURequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreateSKU(r.Context(), ac.Operator, req)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleUpdateSKU(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	id, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid sku id")
		return
	}
	var req UpsertSKURequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	updated, err := h.svc.UpdateSKU(r.Context(), ac.Operator, id, req)
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleApprovePrice(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	skuID, err := idgen.ParseID(r.PathValue("id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid sku id")
		return
	}
	var req ApprovePriceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	price, err := h.svc.ApproveSitePrice(r.Context(), ac.Operator, skuID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCatalogErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, price)
}

func writeCatalogErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrNotFound), errors.Is(err, ErrSiteNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrConflict):
		httpx.WriteError(w, r, http.StatusConflict, "CONFLICT", err.Error())
	case errors.Is(err, ErrVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrInvalidInput), errors.Is(err, ErrMediaNotAllowed):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

package oraclehub

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/sources", "oracle:config:read", h.handleListSources)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/overview", "oracle:config:read", h.handleListOverview)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/skus/{sku_id}/history", "oracle:config:read", h.handleGetSKUHistory)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/cutover-policy", "oracle:config:read", h.handleGetCutoverPolicy)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/oracle/cutover-policy", "ops:jobs:write", h.handleUpdateCutoverPolicy)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/mappings", "oracle:config:read", h.handleListMappings)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/oracle/mappings", "oracle:config:write", h.handleUpsertMapping)
	ar.RegisterAdminRoute(http.MethodDelete, "/api/v1/admin/oracle/mappings/{id}", "oracle:config:write", h.handleDeleteMapping)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/batches", "oracle:config:read", h.handleListBatches)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/oracle/observations", "oracle:config:read", h.handleListObservations)
}

func writeOracleError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "oracle request failed")
	}
}

func (h *Handler) handleListSources(w http.ResponseWriter, r *http.Request) {
	out, err := h.svc.ListSources(r.Context())
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, out)
}

func (h *Handler) handleListMappings(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	items, err := h.svc.ListMappings(r.Context(), r.URL.Query().Get("source_code"), r.URL.Query().Get("q"), limit)
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleUpsertMapping(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var body UpsertMappingInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	actor := "adm:" + ac.Operator.Username
	res, err := h.svc.UpsertMapping(r.Context(), actor, body)
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	if h.svc.adminAuth != nil {
		_ = h.svc.adminAuth.RecordAudit(r.Context(), ac.Operator, "GLOBAL", "ORACLE_MAPPING_UPSERT", "br_oracle_sku_mappings", res.ID, "", nil, map[string]any{
			"sku_id":       res.SKUID,
			"source_code":  res.SourceCode,
			"external_key": res.ExternalKey,
			"is_enabled":   res.IsEnabled,
		})
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleDeleteMapping(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	actor := "adm:" + ac.Operator.Username
	if err := h.svc.DeleteMapping(r.Context(), actor, id); err != nil {
		writeOracleError(w, r, err)
		return
	}
	if h.svc.adminAuth != nil {
		_ = h.svc.adminAuth.RecordAudit(r.Context(), ac.Operator, "GLOBAL", "ORACLE_MAPPING_DELETE", "br_oracle_sku_mappings", id, "", nil, map[string]any{
			"mapping_id": id,
		})
	}
	httpx.WriteOK(w, r, map[string]any{"deleted": true})
}

func (h *Handler) handleListBatches(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	items, err := h.svc.ListBatches(r.Context(), limit)
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleListObservations(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	q := r.URL.Query()
	items, err := h.svc.ListObservations(r.Context(), q.Get("batch_id"), q.Get("sku_id"), q.Get("source_code"), q.Get("status"), limit)
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleListOverview(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	items, err := h.svc.ListSKUOracleOverview(r.Context(), r.URL.Query().Get("source_code"), r.URL.Query().Get("q"), limit)
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleGetSKUHistory(w http.ResponseWriter, r *http.Request) {
	skuID := strings.TrimSpace(r.PathValue("sku_id"))
	q := r.URL.Query()
	days, _ := strconv.Atoi(q.Get("days"))
	page, _ := strconv.Atoi(q.Get("page"))
	pageSize, _ := strconv.Atoi(q.Get("page_size"))
	res, err := h.svc.GetSKUPriceHistory(r.Context(), skuID, SKUHistoryQuery{
		Days:       days,
		FromDate:   q.Get("from"),
		ToDate:     q.Get("to"),
		SourceCode: q.Get("source_code"),
		Page:       page,
		PageSize:   pageSize,
	})
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleGetCutoverPolicy(w http.ResponseWriter, r *http.Request) {
	pol, err := h.svc.GetCutoverPolicy(r.Context())
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, pol)
}

func (h *Handler) handleUpdateCutoverPolicy(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var body UpdateCutoverPolicyInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<14))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	before, _ := h.svc.GetCutoverPolicy(r.Context())
	actor := "adm:" + ac.Operator.Username
	updated, err := h.svc.UpdateCutoverPolicy(r.Context(), actor, body)
	if err != nil {
		writeOracleError(w, r, err)
		return
	}
	if h.svc.adminAuth != nil {
		_ = h.svc.adminAuth.RecordAudit(r.Context(), ac.Operator, "GLOBAL", "ORACLE_CUTOVER_POLICY_UPDATE", "sys_kill_switches", cutoverPolicySwitchKey, "", before, updated)
	}
	httpx.WriteOK(w, r, updated)
}

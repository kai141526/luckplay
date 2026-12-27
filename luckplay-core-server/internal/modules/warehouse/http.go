package warehouse

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type HTTPHandler struct {
	svc *Service
}

func NewHTTPHandler(svc *Service) *HTTPHandler {
	return &HTTPHandler{svc: svc}
}

// RegisterAdminRoutes wires all warehouse WMS endpoints strictly on the Zone 5 admin router (:9443).
// SECURITY (T0-6): There is intentionally NO RegisterPublicRoutes method; physical lot & cert data
// must never be exposed on :9999.
func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/warehouses", "warehouse:bin:read", h.handleListWarehouses)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/warehouses", "warehouse:bin:write", h.handleCreateWarehouse)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites/{site}/warehouses", "warehouse:bin:write", h.handleMapSiteWarehouse)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/warehouses/{wh_id}/bins", "warehouse:bin:read", h.handleListBins)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/warehouses/{wh_id}/bins", "warehouse:bin:write", h.handleCreateBin)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/warehouses/{wh_id}/bins/{bin_id}", "warehouse:bin:write", h.handleUpdateBin)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/warehouses/{wh_id}/intakes", "warehouse:bin:read", h.handleListInventory)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/warehouses/{wh_id}/intakes", "warehouse:intake:write", h.handleRecordIntake)

	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/warehouses/{wh_id}/allocations", "warehouse:supply:write", h.handleAdjustAllocation)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/warehouses/{wh_id}/supply-selection", "warehouse:supply:write", h.handleSelectSupplySource)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/warehouses/{wh_id}/lots", "warehouse:lot:read", h.handleListLotsBySKU)
	// SECURITY (T0-6): POST with JSON body avoids leaking restricted cert_number in URL query logs or browser history.
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/warehouses/{wh_id}/lots/by-cert", "warehouse:lot:read", h.handleLookupLotByCert)
}

func (h *HTTPHandler) handleListWarehouses(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	siteCode := strings.TrimSpace(r.URL.Query().Get("site_code"))
	items, err := h.svc.ListWarehouses(r.Context(), ac.Operator, siteCode)
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreateWarehouse(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	var req CreateWarehouseRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreateWarehouse(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleMapSiteWarehouse(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	site := r.PathValue("site")
	var req MapSiteWarehouseRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	mapped, err := h.svc.MapSiteWarehouse(r.Context(), ac.Operator, site, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, mapped)
}

func (h *HTTPHandler) handleListBins(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	includeDisabled := r.URL.Query().Get("include_disabled") != "0"
	items, err := h.svc.ListBins(r.Context(), ac.Operator, whID, includeDisabled)
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleCreateBin(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	var req CreateBinRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	created, err := h.svc.CreateBin(r.Context(), ac.Operator, whID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", created)
}

func (h *HTTPHandler) handleUpdateBin(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	binID, err := idgen.ParseID(r.PathValue("bin_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid bin id")
		return
	}
	var req UpdateBinRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	updated, err := h.svc.UpdateBin(r.Context(), ac.Operator, whID, binID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, updated)
}

func (h *HTTPHandler) handleListInventory(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	var skuIDPtr *idgen.ID
	if raw := strings.TrimSpace(r.URL.Query().Get("sku_id")); raw != "" {
		id, err := idgen.ParseID(raw)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid sku_id")
			return
		}
		skuIDPtr = &id
	}
	items, err := h.svc.ListInventorySummaries(r.Context(), ac.Operator, whID, skuIDPtr)
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleRecordIntake(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	var req RecordIntakeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	receipt, err := h.svc.RecordIntake(
		r.Context(),
		ac.Operator,
		whID,
		req,
		r.Header.Get("Idempotency-Key"),
		httpx.RequestIDFromContext(r.Context()),
	)
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	status := http.StatusCreated
	if receipt.Replayed {
		status = http.StatusOK
	}
	httpx.WriteJSON(w, r, status, "OK", "", receipt)
}

func (h *HTTPHandler) handleAdjustAllocation(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	var req AdjustAllocationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	ledger, err := h.svc.AdjustPoolAllocation(r.Context(), ac.Operator, whID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, ledger)
}

func (h *HTTPHandler) handleSelectSupplySource(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	var req SelectSupplySourceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	state, err := h.svc.SelectSupplySource(r.Context(), ac.Operator, whID, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, state)
}

func (h *HTTPHandler) handleListLotsBySKU(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	skuID, err := idgen.ParseID(strings.TrimSpace(r.URL.Query().Get("sku_id")))
	if err != nil || skuID == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "sku_id is required")
		return
	}
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	items, err := h.svc.ListLotsBySKU(r.Context(), ac.Operator, whID, skuID, status, limit)
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *HTTPHandler) handleLookupLotByCert(w http.ResponseWriter, r *http.Request) {
	ac, _ := adminauth.FromContext(r.Context())
	whID, err := idgen.ParseID(r.PathValue("wh_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid warehouse id")
		return
	}
	var req LookupCertRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	lot, err := h.svc.LookupLotByCert(r.Context(), ac.Operator, whID, req.GradeEntity, req.CertNumber, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeWarehouseErr(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.WriteOK(w, r, lot)
}

func writeWarehouseErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrBinNotEmpty):
		httpx.WriteError(w, r, http.StatusConflict, "BIN_NOT_EMPTY", err.Error())
	case errors.Is(err, ErrDuplicateCert):
		httpx.WriteError(w, r, http.StatusConflict, "DUPLICATE_CERT", err.Error())
	case errors.Is(err, ErrIdempotencyMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", err.Error())
	case errors.Is(err, ErrIntakeRefConflict):
		httpx.WriteError(w, r, http.StatusConflict, "INTAKE_REF_CONFLICT", err.Error())
	case errors.Is(err, ErrActivePoolExists):
		httpx.WriteError(w, r, http.StatusConflict, "ACTIVE_POOL_EXISTS", err.Error())
	case errors.Is(err, ErrSupplySourceNotSelected):
		httpx.WriteError(w, r, http.StatusConflict, "SUPPLY_SOURCE_NOT_SELECTED", err.Error())
	case errors.Is(err, ErrInsufficientStock):
		httpx.WriteError(w, r, http.StatusConflict, "INSUFFICIENT_STOCK", err.Error())
	case errors.Is(err, ErrWarehouseDisabled):
		httpx.WriteError(w, r, http.StatusConflict, "WAREHOUSE_DISABLED", err.Error())
	case errors.Is(err, ErrBinDisabled):
		httpx.WriteError(w, r, http.StatusConflict, "BIN_DISABLED", err.Error())
	case errors.Is(err, ErrSKUSiteMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "SKU_SITE_MISMATCH", err.Error())
	case errors.Is(err, ErrConflict):
		httpx.WriteError(w, r, http.StatusConflict, "CONFLICT", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

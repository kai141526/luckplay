package eventadmin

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

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/events/deliveries", "event:delivery:read", h.handleListDeliveries)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/events/deliveries/{delivery_id}", "event:delivery:read", h.handleGetDeliveryDetail)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/events/deliveries/{delivery_id}/retry", "event:delivery:retry", h.handleRetryDelivery)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/events/deliveries/batch-retry", "event:delivery:retry", h.handleBatchRetryDeliveries)
}

func resolveAdminSite(r *http.Request, op adminauth.Operator) string {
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
	return site
}

func parseID(raw string) (idgen.ID, error) {
	v, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64)
	if err != nil || v == 0 {
		return 0, ErrInvalidInput
	}
	return idgen.ID(v), nil
}

func (h *HTTPHandler) handleListDeliveries(w http.ResponseWriter, r *http.Request) {
	authCtx, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var cursorID idgen.ID
	if rawCursor := strings.TrimSpace(r.URL.Query().Get("cursor_id")); rawCursor != "" {
		cid, err := parseID(rawCursor)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_CURSOR", "cursor_id must be a positive integer")
			return
		}
		cursorID = cid
	}
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))

	res, err := h.svc.ListDeliveries(r.Context(), authCtx.Operator, ListDeliveriesQuery{
		SiteCode:     resolveAdminSite(r, authCtx.Operator),
		Status:       r.URL.Query().Get("status"),
		EventType:    r.URL.Query().Get("event_type"),
		ConsumerName: r.URL.Query().Get("consumer_name"),
		BusinessNo:   r.URL.Query().Get("business_no"),
		AggregateID:  r.URL.Query().Get("aggregate_id"),
		CursorID:     cursorID,
		Limit:        limit,
	})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleGetDeliveryDetail(w http.ResponseWriter, r *http.Request) {
	authCtx, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	deliveryID, err := parseID(r.PathValue("delivery_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_DELIVERY_ID", "invalid delivery_id")
		return
	}
	detail, err := h.svc.GetDeliveryDetail(r.Context(), authCtx.Operator, deliveryID)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, detail)
}

func (h *HTTPHandler) handleRetryDelivery(w http.ResponseWriter, r *http.Request) {
	authCtx, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	deliveryID, err := parseID(r.PathValue("delivery_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_DELIVERY_ID", "invalid delivery_id")
		return
	}
	res, err := h.svc.RetryDelivery(r.Context(), authCtx.Operator, deliveryID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

type batchRetryReq struct {
	DeliveryIDs []idgen.ID `json:"delivery_ids"`
}

func (h *HTTPHandler) handleBatchRetryDeliveries(w http.ResponseWriter, r *http.Request) {
	authCtx, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req batchRetryReq
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", "invalid request body")
		return
	}
	res, err := h.svc.BatchRetryDeliveries(r.Context(), authCtx.Operator, req.DeliveryIDs, httpx.RequestIDFromContext(r.Context()))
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
	case errors.Is(err, ErrDeliveryNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "DELIVERY_NOT_FOUND", err.Error())
	case errors.Is(err, ErrInvalidStatus):
		httpx.WriteError(w, r, http.StatusConflict, "INVALID_DELIVERY_STATUS", err.Error())
	case errors.Is(err, ErrBatchLimitExceed):
		httpx.WriteError(w, r, http.StatusBadRequest, "BATCH_LIMIT_EXCEEDED", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to process event center request")
	}
}

package fulfillment

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/procurement/tasks", "procurement:task:read", h.handleAdminListTasks)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/procurement/tasks/{task_id}/bought", "procurement:task:write", h.handleAdminConfirmBought)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/procurement/tasks/{task_id}/arrive", "procurement:task:write", h.handleAdminConfirmArrival)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/procurement/tasks/{task_id}/shortage", "procurement:task:write", h.handleAdminReportShortage)

	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/fulfillment/parcels", "fulfillment:parcel:read", h.handleAdminListParcels)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/fulfillment/parcels/{parcel_id}/redeem", "fulfillment:parcel:write", h.handleAdminRedeemParcel)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/fulfillment/parcels/{parcel_id}/ship", "fulfillment:parcel:write", h.handleAdminConfirmShipped)
}

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/shipping/{parcel_id}/shortages", httpx.AuthPlayer, h.handleListShortages)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/orders/shipping/{parcel_id}/shortage-choice", httpx.AuthPlayer, h.handleSubmitShortageChoice)
}

func canAccessSite(op adminauth.Operator, siteCode string) bool {
	if op.IsSuperAdmin {
		return true
	}
	for _, s := range op.AllowedSites {
		if s == "*" || strings.EqualFold(s, siteCode) {
			return true
		}
	}
	return false
}

func opActorID(op adminauth.Operator) string {
	return fmt.Sprintf("op:%d", op.ID)
}

func parseID(raw string) (idgen.ID, error) {
	v, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64)
	if err != nil || v == 0 {
		return 0, errors.New("invalid id")
	}
	return idgen.ID(v), nil
}

func decodeStrictJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func resolveAdminSite(r *http.Request, op adminauth.Operator) (string, bool) {
	site := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code")))
	if site == "" {
		site = strings.ToUpper(strings.TrimSpace(r.Header.Get("X-Site-Code")))
	}
	if site == "" && len(op.AllowedSites) > 0 && op.AllowedSites[0] != "*" {
		site = op.AllowedSites[0]
	}
	if site == "" && op.IsSuperAdmin {
		site = "TH"
	}
	if site == "" || !canAccessSite(op, site) {
		return "", false
	}
	return site, true
}

func (h *Handler) handleAdminListTasks(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	tab := r.URL.Query().Get("tab")
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	tasks, err := h.svc.ListProcurementTasks(r.Context(), site, tab, limit)
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"site_code": site, "tasks": tasks})
}

func (h *Handler) handleAdminConfirmBought(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	taskID, err := parseID(r.PathValue("task_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_TASK_ID", "invalid task_id")
		return
	}
	var req ConfirmBoughtRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	task, err := h.svc.ConfirmTaskBought(r.Context(), site, taskID, req, opActorID(op.Operator))
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, task)
}

func (h *Handler) handleAdminConfirmArrival(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	taskID, err := parseID(r.PathValue("task_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_TASK_ID", "invalid task_id")
		return
	}
	var req ConfirmArrivalRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	task, err := h.svc.ConfirmTaskArrival(r.Context(), site, taskID, req, opActorID(op.Operator))
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, task)
}

func (h *Handler) handleAdminReportShortage(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	taskID, err := parseID(r.PathValue("task_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_TASK_ID", "invalid task_id")
		return
	}
	var req ReportShortageRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	payable, err := h.svc.ReportTaskShortage(r.Context(), site, taskID, req, opActorID(op.Operator))
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, payable)
}

func (h *Handler) handleAdminListParcels(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	tab := r.URL.Query().Get("tab")
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	parcels, err := h.svc.ListAdminParcels(r.Context(), site, tab, limit)
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"site_code": site, "parcels": parcels})
}

func (h *Handler) handleAdminRedeemParcel(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	parcelID, err := parseID(r.PathValue("parcel_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PARCEL_ID", "invalid parcel_id")
		return
	}
	res, err := h.svc.DispatchBlind3PLRedeem(r.Context(), site, parcelID, opActorID(op.Operator))
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleAdminConfirmShipped(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site, allowed := resolveAdminSite(r, op.Operator)
	if !allowed {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	parcelID, err := parseID(r.PathValue("parcel_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PARCEL_ID", "invalid parcel_id")
		return
	}
	var req ConfirmShippedRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	p, err := h.svc.ConfirmParcelShipped(r.Context(), site, parcelID, req, opActorID(op.Operator))
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, p)
}

func (h *Handler) handleListShortages(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	parcelID, err := parseID(r.PathValue("parcel_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PARCEL_ID", "invalid parcel_id")
		return
	}
	list, err := h.svc.ListPlayerParcelShortages(r.Context(), p.User.SiteCode, p.User.ID, parcelID)
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"payables": list})
}

func (h *Handler) handleSubmitShortageChoice(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	parcelID, err := parseID(r.PathValue("parcel_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PARCEL_ID", "invalid parcel_id")
		return
	}
	var req ShortageChoiceRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	idem := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	res, err := h.svc.SubmitShortageChoice(r.Context(), p.User.SiteCode, p.User.ID, parcelID, p.User.PublicUID, idem, req)
	if err != nil {
		writeFulfillmentErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func writeFulfillmentErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrInvalidInput), errors.Is(err, ErrCertNoRequired), errors.Is(err, ErrPayoutAccountRequired), errors.Is(err, ErrIdempotencyRequired):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_FULFILLMENT_REQUEST", err.Error())
	case errors.Is(err, ErrBudgetExceeded):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "PROCUREMENT_BUDGET_EXCEEDED", err.Error())
	case errors.Is(err, ErrDuplicateCertNo):
		httpx.WriteError(w, r, http.StatusConflict, "DUPLICATE_CERT_NO", err.Error())
	case errors.Is(err, ErrInvalidTransition), errors.Is(err, ErrParcelNotReadyToShip):
		httpx.WriteError(w, r, http.StatusConflict, "INVALID_FULFILLMENT_STATE", err.Error())
	case errors.Is(err, ErrTaskNotFound), errors.Is(err, ErrParcelNotFound), errors.Is(err, ErrPayableNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", err.Error())
	case errors.Is(err, ErrSolvencyGuardHold):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "SOLVENCY_GUARD_HOLD", err.Error())
	case errors.Is(err, ErrReconcileOnlyFreeze):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "RECONCILE_ONLY_FREEZE", err.Error())
	case errors.Is(err, ErrLogisticsUnavailable), errors.Is(err, ErrFXRateUnavailable), errors.Is(err, ErrSiteUnavailable):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "FULFILLMENT_SERVICE_UNAVAILABLE", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", err.Error())
	}
}

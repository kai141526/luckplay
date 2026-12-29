package cashout

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

type HTTPHandler struct {
	svc *Service
}

func NewHTTPHandler(svc *Service) *HTTPHandler {
	return &HTTPHandler{svc: svc}
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	// S4.1 Payout accounts & quote
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/account/payout-accounts", httpx.AuthPlayer, h.handleListPayoutAccounts)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/account/payout-accounts", httpx.AuthPlayer, h.handleBindPayoutAccount)
	pr.RegisterPublicRoute(http.MethodPut, "/api/v1/account/payout-accounts/{account_id}/default", httpx.AuthPlayer, h.handleSetDefaultAccount)
	pr.RegisterPublicRoute(http.MethodDelete, "/api/v1/account/payout-accounts/{account_id}", httpx.AuthPlayer, h.handleDisableAccount)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/cashout/quote", httpx.AuthPlayer, h.handleCreateQuote)

	// S4.2 Cashout orders & player cancel
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/cashout/orders", httpx.AuthPlayer, h.handleCreateOrder)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/cashout", httpx.AuthPlayer, h.handleListPlayerOrders)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/cashout/{order_id}", httpx.AuthPlayer, h.handleGetPlayerOrderDetail)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/cashout/orders/{order_id}/cancel", httpx.AuthPlayer, h.handleCancelOrder)

	// S4.3 Player confirmation for failed-leg destination change
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/cashout/orders/{order_id}/legs/{leg_id}/confirm-change-dest", httpx.AuthPlayer, h.handleConfirmChangeDest)
}

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/cashout/queue", "cashout:read", h.handleAdminQueue)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/cashout/{order_id}", "cashout:read", h.handleAdminOrderDetail)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/approve", "cashout:approve", h.handleAdminApprove)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/sign-second", "cashout:cosign", h.handleAdminSecondSign)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/hold", "cashout:approve", h.handleAdminHold)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/reject", "cashout:approve", h.handleAdminReject)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/legs/{leg_id}/retry", "cashout:reconcile", h.handleAdminRetryLeg)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/legs/{leg_id}/reconcile", "cashout:reconcile", h.handleAdminReconcileLeg)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/cashout/{order_id}/legs/{leg_id}/approve-change-dest", "cashout:cosign", h.handleAdminApproveChangeDest)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/users/{uid}/risk-dossier", "cashout:read", h.handleAdminUserRiskDossier)
}

const maxCashoutBodyBytes = 64 * 1024

func decodeStrictJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxCashoutBodyBytes)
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

func decodeOptionalJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	if r.Body == nil || r.ContentLength == 0 {
		return nil
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxCashoutBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON data")
	}
	return nil
}

func parseLimit(raw string, def int) int {
	if strings.TrimSpace(raw) == "" {
		return def
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return def
	}
	if v > MaxPageLimit {
		return MaxPageLimit
	}
	return v
}

func (h *HTTPHandler) handleListPayoutAccounts(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	accs, err := h.svc.ListPayoutAccounts(r.Context(), p.User.SiteCode, p.User.ID)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": accs})
}

func (h *HTTPHandler) handleBindPayoutAccount(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req BindPayoutAccountRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	acc, err := h.svc.BindPayoutAccount(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, req)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, acc)
}

func (h *HTTPHandler) handleSetDefaultAccount(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	accID, err := idgen.ParseID(r.PathValue("account_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid account_id")
		return
	}
	acc, err := h.svc.SetDefaultPayoutAccount(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, accID)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, acc)
}

func (h *HTTPHandler) handleDisableAccount(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	accID, err := idgen.ParseID(r.PathValue("account_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid account_id")
		return
	}
	if err := h.svc.DisablePayoutAccount(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, accID); err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"disabled": true, "account_id": accID})
}

func (h *HTTPHandler) handleCreateQuote(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req QuoteRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	quote, err := h.svc.CreateQuote(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, req)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, quote)
}

func (h *HTTPHandler) handleCreateOrder(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required")
		return
	}
	var req CreateOrderRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	order, err := h.svc.CreateOrder(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, req, idemKey)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, order)
}

func (h *HTTPHandler) handleListPlayerOrders(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	cursorID, err := parseCursorQuery(r.URL.Query().Get("cursor"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid cursor")
		return
	}
	res, err := h.svc.ListPlayerOrders(r.Context(), p.User.SiteCode, p.User.ID, cursorID, parseLimit(r.URL.Query().Get("limit"), DefaultPageLimit))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleGetPlayerOrderDetail(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	res, err := h.svc.GetPlayerOrderDetail(r.Context(), p.User.SiteCode, p.User.ID, orderID)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleCancelOrder(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	var req AdminDecisionRequest
	if err := decodeOptionalJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	order, err := h.svc.CancelOrder(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, orderID, req.Reason)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, order)
}

func (h *HTTPHandler) handleConfirmChangeDest(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	legID, err := idgen.ParseID(r.PathValue("leg_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid leg_id")
		return
	}
	var req ConfirmChangeDestRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	out, err := h.svc.ConfirmLegChangeDest(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, orderID, legID, req)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, out)
}

func (h *HTTPHandler) handleAdminQueue(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	q := r.URL.Query()
	cursorID, err := parseCursorQuery(q.Get("cursor"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid cursor")
		return
	}
	res, err := h.svc.ListAdminQueue(r.Context(), op.Operator, q.Get("site_code"), q.Get("status"), cursorID, parseLimit(q.Get("limit"), DefaultPageLimit))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminOrderDetail(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	res, err := h.svc.GetAdminOrderDetail(r.Context(), op.Operator, orderID)
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminApprove(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	res, err := h.svc.AdminApprove(r.Context(), op.Operator, orderID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminSecondSign(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	res, err := h.svc.AdminSecondSign(r.Context(), op.Operator, orderID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminHold(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	var req AdminDecisionRequest
	if err := decodeOptionalJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.AdminHold(r.Context(), op.Operator, orderID, req.Reason, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminReject(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	var req AdminDecisionRequest
	if err := decodeOptionalJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	res, err := h.svc.AdminReject(r.Context(), op.Operator, orderID, req.Reason, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminRetryLeg(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	legID, err := idgen.ParseID(r.PathValue("leg_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid leg_id")
		return
	}
	res, err := h.svc.AdminRetryLeg(r.Context(), op.Operator, orderID, legID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminReconcileLeg(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	legID, err := idgen.ParseID(r.PathValue("leg_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid leg_id")
		return
	}
	res, err := h.svc.AdminReconcileLeg(r.Context(), op.Operator, orderID, legID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminApproveChangeDest(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	orderID, err := idgen.ParseID(r.PathValue("order_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid order_id")
		return
	}
	legID, err := idgen.ParseID(r.PathValue("leg_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid leg_id")
		return
	}
	res, err := h.svc.AdminApproveChangeDest(r.Context(), op.Operator, orderID, legID, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminUserRiskDossier(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "admin auth required")
		return
	}
	res, err := h.svc.GetUserRiskDossier(r.Context(), op.Operator, r.PathValue("uid"))
	if err != nil {
		writeCashoutErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func writeCashoutErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", err.Error())
	case errors.Is(err, ErrFirstDepositRequired):
		httpx.WriteError(w, r, http.StatusForbidden, "FIRST_DEPOSIT_REQUIRED", err.Error())
	case errors.Is(err, ErrFreeLockedDenied):
		httpx.WriteError(w, r, http.StatusForbidden, "FREE_LOCKED_CASHOUT_DENIED", err.Error())
	case errors.Is(err, ErrDistinctCoSignerRequired):
		httpx.WriteError(w, r, http.StatusForbidden, "DISTINCT_COSIGNER_REQUIRED", err.Error())
	case errors.Is(err, ErrSiteUnavailable), errors.Is(err, ErrCashoutClosed), errors.Is(err, ErrFXUnavailable), errors.Is(err, ErrAccountChannelDisabled):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "CASHOUT_UNAVAILABLE", err.Error())
	case errors.Is(err, ErrKillSwitchTripped), errors.Is(err, ErrReconcileOnlyFreeze), errors.Is(err, ErrSolvencyGuardHold):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "SOLVENCY_GUARD_HOLD", err.Error())
	case errors.Is(err, ErrPrimaryRailInflight):
		httpx.WriteError(w, r, http.StatusConflict, "PRIMARY_RAIL_SETTLEMENT_INFLIGHT", err.Error())
	case errors.Is(err, ErrOrderIrreversible):
		httpx.WriteError(w, r, http.StatusConflict, "ORDER_ALREADY_DISPATCHED", err.Error())
	case errors.Is(err, ErrQuoteStale):
		httpx.WriteError(w, r, http.StatusConflict, "CASHOUT_QUOTE_STALE", err.Error())
	case errors.Is(err, ErrAmountMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "CASHOUT_AMOUNT_MISMATCH", err.Error())
	case errors.Is(err, ErrQuoteExpired):
		httpx.WriteError(w, r, http.StatusConflict, "CASHOUT_QUOTE_EXPIRED", err.Error())
	case errors.Is(err, ErrDuplicateDestAccount):
		httpx.WriteError(w, r, http.StatusConflict, "DUPLICATE_PAYOUT_DESTINATION", err.Error())
	case errors.Is(err, ErrAccountInflight):
		httpx.WriteError(w, r, http.StatusConflict, "ACCOUNT_INFLIGHT", err.Error())
	case errors.Is(err, ErrIdempotencyConflict):
		httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", err.Error())
	case errors.Is(err, ErrItemUnavailable), errors.Is(err, ErrInvalidOrderTransition), errors.Is(err, ErrUnknownLegOnlyReconcile), errors.Is(err, ErrChangeDestNotAllowed), errors.Is(err, ErrChangeDestUserConfirmFirst):
		httpx.WriteError(w, r, http.StatusConflict, "INVALID_STATE", err.Error())
	case errors.Is(err, ErrSplitUnsatisfiable):
		var limit *payoutLimitError
		if errors.As(err, &limit) {
			httpx.WriteTranslatedError(w, r, http.StatusUnprocessableEntity, "CASHOUT_SPLIT_UNSATISFIABLE", limit.reason, map[string]string{"actual": limit.amount(limit.actual), "limit": limit.amount(limit.limit)})
			return
		}
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "CASHOUT_SPLIT_UNSATISFIABLE", err.Error())
	case errors.Is(err, ErrAccountLimitReached):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "PAYOUT_ACCOUNT_LIMIT_REACHED", err.Error())
	case errors.Is(err, ErrAccountNotFound), errors.Is(err, ErrQuoteNotFound), errors.Is(err, ErrOrderNotFound), errors.Is(err, ErrLegNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", err.Error())
	case errors.Is(err, ErrHubDispatchFailed):
		httpx.WriteError(w, r, http.StatusBadGateway, "PAYOUT_HUB_ERROR", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

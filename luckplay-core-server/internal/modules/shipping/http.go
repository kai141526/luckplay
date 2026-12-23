package shipping

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/modules/shipping/calculator"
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
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites/{site}/shipping-zones", "shipping:zone:read", h.handleAdminListZones)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/sites/{site}/shipping-zones", "shipping:zone:write", h.handleAdminSaveZones)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites/{site}/shipping-zones/match-test", "shipping:zone:read", h.handleAdminMatchTest)
}

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/account/addresses", httpx.AuthPlayer, h.handleListAddresses)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/account/addresses", httpx.AuthPlayer, h.handleCreateAddress)
	pr.RegisterPublicRoute(http.MethodPut, "/api/v1/account/addresses/{id}", httpx.AuthPlayer, h.handleUpdateAddress)
	pr.RegisterPublicRoute(http.MethodDelete, "/api/v1/account/addresses/{id}", httpx.AuthPlayer, h.handleDeleteAddress)

	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/shipping/quote", httpx.AuthPlayer, h.handleQuoteShipping)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/shipping/parcels", httpx.AuthPlayer, h.handleCreateParcel)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/shipping", httpx.AuthPlayer, h.handleListParcels)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/shipping/{parcel_id}/items", httpx.AuthPlayer, h.handleGetParcelItems)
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

func parseOptionalID(raw string) (idgen.ID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, nil
	}
	v, err := strconv.ParseUint(raw, 10, 64)
	if err != nil {
		return 0, err
	}
	return idgen.ID(v), nil
}

func decodeStrictJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func (h *Handler) handleAdminListZones(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	siteCode := strings.ToUpper(strings.TrimSpace(r.PathValue("site")))
	if !canAccessSite(op.Operator, siteCode) {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	whID, err := parseOptionalID(r.URL.Query().Get("warehouse_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_WAREHOUSE_ID", "invalid warehouse_id")
		return
	}
	zones, resolvedWH, cur, err := h.svc.ListShippingZones(r.Context(), siteCode, whID, true)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code":    siteCode,
		"warehouse_id": resolvedWH,
		"currency":     cur,
		"zones":        zones,
	})
}

func (h *Handler) handleAdminSaveZones(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	siteCode := strings.ToUpper(strings.TrimSpace(r.PathValue("site")))
	if !canAccessSite(op.Operator, siteCode) {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	var req SaveZonesRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	zones, err := h.svc.SaveShippingZones(r.Context(), siteCode, req, opActorID(op.Operator))
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code": siteCode,
		"zones":     zones,
	})
}

func (h *Handler) handleAdminMatchTest(w http.ResponseWriter, r *http.Request) {
	op, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	siteCode := strings.ToUpper(strings.TrimSpace(r.PathValue("site")))
	if !canAccessSite(op.Operator, siteCode) {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	var req MatchTestRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	res, err := h.svc.MatchTest(r.Context(), siteCode, req)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleListAddresses(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	list, err := h.svc.ListPlayerAddresses(r.Context(), p.User.SiteCode, p.User.ID)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"addresses": list})
}

func (h *Handler) handleCreateAddress(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var in UpsertAddressInput
	if err := decodeStrictJSON(r, &in); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	addr, err := h.svc.CreatePlayerAddress(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, in)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, addr)
}

func (h *Handler) handleUpdateAddress(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	addrID, err := parseOptionalID(r.PathValue("id"))
	if err != nil || addrID == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ADDRESS_ID", "invalid address id")
		return
	}
	var in UpsertAddressInput
	if err := decodeStrictJSON(r, &in); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	addr, err := h.svc.UpdatePlayerAddress(r.Context(), p.User.SiteCode, p.User.ID, addrID, p.User.PublicUID, in)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, addr)
}

func (h *Handler) handleDeleteAddress(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	addrID, err := parseOptionalID(r.PathValue("id"))
	if err != nil || addrID == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_ADDRESS_ID", "invalid address id")
		return
	}
	if err := h.svc.DeletePlayerAddress(r.Context(), p.User.SiteCode, p.User.ID, addrID, p.User.PublicUID); err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"deleted": true})
}

func (h *Handler) handleQuoteShipping(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var req QuoteRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	q, err := h.svc.QuoteShipping(r.Context(), p.User.SiteCode, p.User.ID, req)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, q)
}

func (h *Handler) handleCreateParcel(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var req CreateParcelRequest
	if err := decodeStrictJSON(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	idem := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	res, err := h.svc.CreateParcel(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, idem, req)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleListParcels(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	cursorID, err := parseOptionalID(r.URL.Query().Get("cursor"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_CURSOR", "invalid cursor")
		return
	}
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	res, err := h.svc.ListPlayerParcels(r.Context(), p.User.SiteCode, p.User.ID, cursorID, limit)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *Handler) handleGetParcelItems(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	parcelID, err := parseOptionalID(r.PathValue("parcel_id"))
	if err != nil || parcelID == 0 {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_PARCEL_ID", "invalid parcel_id")
		return
	}
	items, err := h.svc.GetParcelItems(r.Context(), p.User.ID, parcelID)
	if err != nil {
		writeShippingErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func writeShippingErr(w http.ResponseWriter, r *http.Request, err error) {
	var zu *calculator.ZoneUnavailableError
	if errors.As(err, &zu) {
		httpx.WriteJSON(w, r, http.StatusUnprocessableEntity, "SHIPPING_ZONE_UNAVAILABLE", zu.Message, map[string]any{
			"reason": zu.Reason,
		})
		return
	}
	switch {
	case errors.Is(err, calculator.ErrMultiWarehouseSplit):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "MULTI_WAREHOUSE_SPLIT_REQUIRED", err.Error())
	case errors.Is(err, calculator.ErrTooManyItems):
		httpx.WriteError(w, r, http.StatusUnprocessableEntity, "MAX_PARCEL_ITEMS_EXCEEDED", err.Error())
	case errors.Is(err, calculator.ErrEmptySelection), errors.Is(err, calculator.ErrInvalidBillingMetadata),
		errors.Is(err, ErrInvalidInput), errors.Is(err, ErrPaymentChannelRequired), errors.Is(err, ErrIdempotencyKeyRequired):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_SHIPPING_REQUEST", err.Error())
	case errors.Is(err, ErrPostalRangeOverlap):
		httpx.WriteError(w, r, http.StatusConflict, "POSTAL_RANGE_OVERLAP", err.Error())
	case errors.Is(err, ErrIdempotencyConflict):
		httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", err.Error())
	case errors.Is(err, ErrIdempotencyInProgress):
		httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_IN_PROGRESS", err.Error())
	case errors.Is(err, ErrZoneVersionConflict):
		httpx.WriteError(w, r, http.StatusConflict, "VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrQuoteDigestMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "SHIPPING_QUOTE_STALE", err.Error())
	case errors.Is(err, ErrVaultItemAlreadyInParcel), errors.Is(err, ErrVaultItemNotShippable),
		errors.Is(err, ErrVaultItemShipExpired), errors.Is(err, ErrVaultItemLockedPromo):
		httpx.WriteError(w, r, http.StatusConflict, "VAULT_ITEM_NOT_SHIPPABLE", err.Error())
	case errors.Is(err, ErrAddressLimitExceeded):
		httpx.WriteError(w, r, http.StatusConflict, "ADDRESS_LIMIT_EXCEEDED", err.Error())
	case errors.Is(err, ErrAddressNotFound), errors.Is(err, ErrZoneNotFound), errors.Is(err, ErrParcelNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", err.Error())
	case errors.Is(err, ErrPhysicalShipPaused), errors.Is(err, ErrReconcileOnlyFreeze),
		errors.Is(err, ErrPaymentChannelClosed), errors.Is(err, ErrSiteUnavailable),
		errors.Is(err, ErrWarehouseUnavailable), errors.Is(err, ErrFXRateUnavailable),
		errors.Is(err, ErrProviderUnavailable):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "SHIPPING_SERVICE_UNAVAILABLE", err.Error())
	default:
		if strings.Contains(strings.ToLower(err.Error()), "voucher") {
			httpx.WriteError(w, r, http.StatusBadRequest, "VOUCHER_NOT_ELIGIBLE", err.Error())
			return
		}
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", err.Error())
	}
}

package vault

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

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
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/vault/items", httpx.AuthPlayer, h.handleListVaultItems)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/vault/sell-back", httpx.AuthPlayer, h.handleSellBack)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/buyback/{order_id}/items", httpx.AuthPlayer, h.handleListSellbackOrderItems)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/orders/{tab}", httpx.AuthPlayer, h.handleListOrdersByTab)
}

const maxVaultBodyBytes = 64 * 1024

func decodeStrictJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxVaultBodyBytes)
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

func parseLimitQuery(raw string, def int) int {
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

func (h *HTTPHandler) handleListVaultItems(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	q := r.URL.Query()
	res, err := h.svc.ListVaultItems(r.Context(), VaultListFilter{
		SiteCode: p.User.SiteCode,
		UserID:   p.User.ID,
		Status:   q.Get("status"),
		IPCode:   q.Get("ip_code"),
		SKUType:  q.Get("sku_type"),
		TierCode: q.Get("tier_code"),
		Query:    q.Get("q"),
		Sort:     q.Get("sort"),
		Cursor:   strings.TrimSpace(q.Get("cursor")),
		Limit:    parseLimitQuery(q.Get("limit"), DefaultPageLimit),
	})
	if err != nil {
		writeVaultErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleSellBack(w http.ResponseWriter, r *http.Request) {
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
	var req SellbackRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	receipt, err := h.svc.SellBack(r.Context(), ExecuteSellbackInput{
		UserID:                   p.User.ID,
		UserPublicUID:            p.User.PublicUID,
		SiteCode:                 p.User.SiteCode,
		VaultItemIDs:             req.VaultItemIDs,
		ExpectedTotalCreditMinor: req.ExpectedTotalCreditMinor,
		IdempotencyKey:           idemKey,
	})
	if err != nil {
		writeVaultErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, receipt)
}

func (h *HTTPHandler) handleListOrdersByTab(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	tab := r.PathValue("tab")
	q := r.URL.Query()
	var cursor idgen.ID
	if rawCursor := strings.TrimSpace(q.Get("cursor")); rawCursor != "" {
		cid, err := idgen.ParseID(rawCursor)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid cursor")
			return
		}
		cursor = cid
	}
	res, err := h.svc.ListOrdersByTab(r.Context(), p.User.SiteCode, p.User.ID, tab, cursor, parseLimitQuery(q.Get("limit"), 20))
	if err != nil {
		writeVaultErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleListSellbackOrderItems(w http.ResponseWriter, r *http.Request) {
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
	q := r.URL.Query()
	var afterID idgen.ID
	if rawCursor := strings.TrimSpace(q.Get("cursor")); rawCursor != "" {
		cid, err := idgen.ParseID(rawCursor)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid cursor")
			return
		}
		afterID = cid
	}
	res, err := h.svc.ListSellbackOrderItems(r.Context(), p.User.SiteCode, p.User.ID, orderID, afterID, parseLimitQuery(q.Get("limit"), DefaultPageLimit))
	if err != nil {
		writeVaultErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func writeVaultErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrInvalidInput), errors.Is(err, ErrDuplicateItemIDs), errors.Is(err, ErrInvalidOrderTab):
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "player account is frozen")
	case errors.Is(err, ErrItemNotOwned):
		httpx.WriteError(w, r, http.StatusForbidden, "VAULT_ITEM_FORBIDDEN", "vault item belongs to another player")
	case errors.Is(err, ErrItemNotFound), errors.Is(err, ErrOrderNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrItemNotKept):
		httpx.WriteError(w, r, http.StatusConflict, "VAULT_ITEM_NOT_KEPT", err.Error())
	case errors.Is(err, ErrQuoteMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "SELLBACK_QUOTE_MISMATCH", err.Error())
	case errors.Is(err, ErrIdempotencyConflict):
		httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", err.Error())
	case errors.Is(err, ErrSiteMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "SITE_MISMATCH", err.Error())
	case errors.Is(err, ErrReconcileOnlyFreeze):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "RECONCILE_ONLY_FREEZE", err.Error())
	case errors.Is(err, ErrWalletNotFound):
		httpx.WriteError(w, r, http.StatusConflict, "WALLET_NOT_FOUND", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "vault operation failed")
	}
}

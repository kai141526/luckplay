package draw

import (
	"encoding/json"
	"errors"
	"net/http"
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
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/packs/{pack_id}/draw", httpx.AuthPlayer, h.handleDrawPack)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/draws/{draw_id}/fairness", httpx.AuthPlayer, h.handleGetDrawFairness)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/fairness/seeds", httpx.AuthPlayer, h.handleGetSeeds)
	pr.RegisterPublicRoute(http.MethodPut, "/api/v1/fairness/client-seed", httpx.AuthPlayer, h.handleUpdateClientSeed)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/fairness/rotate-seed", httpx.AuthPlayer, h.handleRotateSeed)
}

const maxDrawBodyBytes = 64 * 1024

func decodeStrictJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxDrawBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func (h *HTTPHandler) handleDrawPack(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	packID, err := idgen.ParseID(r.PathValue("pack_id"))
	if err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid pack_id")
		return
	}
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		httpx.WriteError(w, r, http.StatusBadRequest, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required")
		return
	}
	var req DrawRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	receipt, err := h.svc.DrawPack(r.Context(), ExecuteDrawInput{
		UserID:                 p.User.ID,
		UserPublicUID:          p.User.PublicUID,
		SiteCode:               p.User.SiteCode,
		PackID:                 packID,
		ExpectedPoolVersion:    req.ExpectedPoolVersion,
		ExpectedUnitPriceMinor: req.ExpectedUnitPriceMinor,
		Quantity:               req.Quantity,
		IdempotencyKey:         idemKey,
	})
	if err != nil {
		writeDrawErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, receipt)
}

func (h *HTTPHandler) handleGetDrawFairness(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	dto, err := h.svc.GetDrawFairnessByRef(r.Context(), p.User.ID, r.PathValue("draw_id"))
	if err != nil {
		writeDrawErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, dto)
}

func (h *HTTPHandler) handleGetSeeds(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	res, err := h.svc.GetSeeds(r.Context(), p.User.ID, p.User.PublicUID, p.User.SiteCode)
	if err != nil {
		writeDrawErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleUpdateClientSeed(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req UpdateClientSeedRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON payload")
		return
	}
	dto, err := h.svc.UpdateClientSeed(r.Context(), p.User.ID, p.User.PublicUID, p.User.SiteCode, req.ClientSeed)
	if err != nil {
		writeDrawErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, dto)
}

func (h *HTTPHandler) handleRotateSeed(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var req struct {
		ExpectedID idgen.ID `json:"expected_seed_id"`
	}
	if r.ContentLength != 0 && decodeStrictJSON(w, r, &req) != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "invalid seed request")
		return
	}
	res, err := h.svc.RotateSeed(r.Context(), p.User.ID, p.User.PublicUID, p.User.SiteCode, req.ExpectedID)
	if err != nil {
		writeDrawErr(w, r, err)
		return
	}
	httpx.WriteOK(w, r, res)
}

func writeDrawErr(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrSeedChanged):
		httpx.WriteError(w, r, http.StatusConflict, "SEED_CHANGED", err.Error())
	case errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", err.Error())
	case errors.Is(err, ErrSiteMismatch):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_MISMATCH", err.Error())
	case errors.Is(err, ErrSiteUnavailable):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "SITE_UNAVAILABLE", err.Error())
	case errors.Is(err, ErrPackNotFound), errors.Is(err, ErrDrawNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrInsufficientBalance):
		httpx.WriteError(w, r, http.StatusPaymentRequired, "INSUFFICIENT_BALANCE", err.Error())
	case errors.Is(err, ErrFreeLockedNoMix):
		httpx.WriteError(w, r, http.StatusConflict, "FREE_LOCKED_NO_MIX", err.Error())
	case errors.Is(err, ErrPoolVersionMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "POOL_VERSION_MISMATCH", err.Error())
	case errors.Is(err, ErrPoolHalted):
		httpx.WriteError(w, r, http.StatusConflict, "POOL_HALTED", err.Error())
	case errors.Is(err, ErrPriceChanged):
		httpx.WriteError(w, r, http.StatusConflict, "PRICE_CHANGED", err.Error())
	case errors.Is(err, ErrPoolOutOfStock):
		httpx.WriteError(w, r, http.StatusConflict, "POOL_OUT_OF_STOCK", err.Error())
	case errors.Is(err, ErrIdempotencyConflict):
		httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", err.Error())
	case errors.Is(err, ErrSolvencyGuardHold):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "SOLVENCY_GUARD_HOLD", err.Error())
	case errors.Is(err, ErrReconcileOnlyFreeze):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "RECONCILE_ONLY_FREEZE", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "internal server error")
	}
}

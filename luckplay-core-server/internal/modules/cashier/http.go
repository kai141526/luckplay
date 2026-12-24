package cashier

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/auth"
	"luckplay-core-server/internal/platform/httpx"
	"luckplay-core-server/internal/platform/idgen"
)

const PermTreasuryReserveWrite = "treasury:reserve:write"

type HTTPHandler struct {
	svc       *Service
	adminAuth *adminauth.Service
}

func NewHTTPHandler(svc *Service, adminAuth *adminauth.Service) *HTTPHandler {
	return &HTTPHandler{svc: svc, adminAuth: adminAuth}
}

func (h *HTTPHandler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/wallet/summary", httpx.AuthPlayer, h.handleWalletSummary)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/wallet/topups", httpx.AuthPlayer, h.handleListTopups)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/cashier/topups/quote", httpx.AuthPlayer, h.handleQuoteTopup)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/cashier/topups", httpx.AuthPlayer, h.handleCreateTopup)
}

func (h *HTTPHandler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites/{site}/treasury/summary", PermTreasuryReserveWrite, h.handleAdminTreasurySummary)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/sites/{site}/treasury/seed", PermTreasuryReserveWrite, h.handleAdminSeedTreasury)
}

func (h *HTTPHandler) handleWalletSummary(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	summary, err := h.svc.GetWalletSummary(r.Context(), p.User.ID)
	if err != nil {
		switch {
		case errors.Is(err, ErrAccountFrozen):
			httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
		case errors.Is(err, ErrSiteUnavailable):
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "SITE_UNAVAILABLE", "site is disabled or unconfigured")
		default:
			httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load wallet summary")
		}
		return
	}
	httpx.WriteOK(w, r, summary)
}

func (h *HTTPHandler) handleListTopups(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var cursorID idgen.ID
	if rawCursor := strings.TrimSpace(r.URL.Query().Get("cursor_id")); rawCursor != "" {
		parsed, err := idgen.ParseID(rawCursor)
		if err != nil {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_CURSOR", "invalid cursor_id")
			return
		}
		cursorID = parsed
	}
	limit := DefaultTopupListLimit
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		v, err := strconv.Atoi(rawLimit)
		if err != nil || v <= 0 || v > MaxTopupListLimit {
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_LIMIT", "limit must be between 1 and 100")
			return
		}
		limit = v
	}
	items, err := h.svc.ListTopups(r.Context(), p.User.SiteCode, p.User.ID, cursorID, limit)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to list topups")
		return
	}
	var nextCursor string
	if len(items) == limit {
		nextCursor = items[len(items)-1].ID.String()
	}
	httpx.WriteOK(w, r, map[string]any{
		"items":       items,
		"next_cursor": nextCursor,
	})
}

func (h *HTTPHandler) handleQuoteTopup(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var body struct {
		ChannelCode       string    `json:"channel_code"`
		CreditAmountMinor int64     `json:"credit_amount_minor"`
		VoucherID         *idgen.ID `json:"voucher_id,omitempty"`
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "invalid topup quote request")
		return
	}
	res, err := h.svc.QuoteTopup(r.Context(), QuoteTopupInput{
		UserID:            p.User.ID,
		SiteCode:          p.User.SiteCode,
		ChannelCode:       body.ChannelCode,
		CreditAmountMinor: body.CreditAmountMinor,
		VoucherID:         body.VoucherID,
	})
	if err != nil {
		if strings.Contains(err.Error(), "voucher") {
			httpx.WriteError(w, r, http.StatusBadRequest, "VOUCHER_NOT_ELIGIBLE", err.Error())
			return
		}
		switch {
		case errors.Is(err, ErrTopupPolicyClosed):
			httpx.WriteError(w, r, http.StatusForbidden, "TOPUP_CHANNEL_CLOSED", "topup policy or channel is unconfigured or closed")
		case errors.Is(err, ErrFXRateUnavailable):
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "FX_RATE_UNAVAILABLE", "active fx rate is not configured")
		case errors.Is(err, ErrInvalidAmount):
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_AMOUNT", "amount out of allowed channel limits")
		case errors.Is(err, ErrAccountFrozen):
			httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
		default:
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		}
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleCreateTopup(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
		return
	}
	var body struct {
		ChannelCode       string    `json:"channel_code"`
		CreditAmountMinor int64     `json:"credit_amount_minor"`
		VoucherID         *idgen.ID `json:"voucher_id,omitempty"`
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "invalid topup request body")
		return
	}
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	att, err := h.svc.CreateTopup(r.Context(), CreateTopupInput{
		UserID:            p.User.ID,
		UserPublicUID:     p.User.PublicUID,
		SiteCode:          p.User.SiteCode,
		ChannelCode:       body.ChannelCode,
		CreditAmountMinor: body.CreditAmountMinor,
		VoucherID:         body.VoucherID,
		IdempotencyKey:    idemKey,
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidIdempotencyKey):
			httpx.WriteError(w, r, http.StatusBadRequest, "MISSING_IDEMPOTENCY_KEY", "Idempotency-Key header is required")
		case errors.Is(err, ErrIdempotencyConflict):
			httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", "Idempotency-Key reused with different parameters")
		case errors.Is(err, ErrIdempotencyInProgress):
			httpx.WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_IN_PROGRESS", "matching Idempotency-Key request is still in progress")
		case errors.Is(err, ErrAttemptExpired):
			httpx.WriteError(w, r, http.StatusConflict, "ATTEMPT_EXPIRED", "payment attempt has expired; please create a new topup")
		case errors.Is(err, ErrTopupPolicyClosed):
			httpx.WriteError(w, r, http.StatusForbidden, "TOPUP_CHANNEL_CLOSED", "topup policy or channel is unconfigured or closed")
		case errors.Is(err, ErrFXRateUnavailable):
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "FX_RATE_UNAVAILABLE", "active fx rate is not configured")
		case errors.Is(err, ErrInvalidAmount):
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_AMOUNT", "amount out of allowed channel limits")
		case errors.Is(err, ErrAccountFrozen):
			httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
		case errors.Is(err, ErrSiteUnavailable):
			httpx.WriteError(w, r, http.StatusServiceUnavailable, "SITE_UNAVAILABLE", "site is unavailable")
		case errors.Is(err, ErrProviderUnavailable):
			httpx.WriteError(w, r, http.StatusBadGateway, "PAYIN_PROVIDER_UNAVAILABLE", "payment provider unavailable")
		case strings.Contains(err.Error(), "voucher"):
			httpx.WriteError(w, r, http.StatusBadRequest, "VOUCHER_NOT_ELIGIBLE", err.Error())
		default:
			httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to create topup")
		}
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "", att)
}

func (h *HTTPHandler) handleAdminTreasurySummary(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin authentication required")
		return
	}
	op := ac.Operator
	siteCode := strings.ToUpper(strings.TrimSpace(r.PathValue("site")))
	if !op.CanAccessSite(siteCode) {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	res, err := h.svc.GetTreasurySummary(r.Context(), siteCode, op.CanAccessSite)
	if err != nil {
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load treasury summary")
		return
	}
	httpx.WriteOK(w, r, res)
}

func (h *HTTPHandler) handleAdminSeedTreasury(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "ADMIN_AUTH_REQUIRED", "admin authentication required")
		return
	}
	op := ac.Operator
	siteCode := strings.ToUpper(strings.TrimSpace(r.PathValue("site")))
	if !op.CanAccessSite(siteCode) {
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
		return
	}
	var body struct {
		Rail                string `json:"rail"`
		AddReserveMicroUSD  int64  `json:"add_reserve_micro_usd"`
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", "invalid seed treasury request body")
		return
	}
	res, err := h.svc.SeedTreasuryReserve(r.Context(), siteCode, ledger.Rail(strings.ToUpper(strings.TrimSpace(body.Rail))), body.AddReserveMicroUSD, op.ActorTag())
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidSeedRequest):
			httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_REQUEST", err.Error())
		case errors.Is(err, ErrSiteUnavailable):
			httpx.WriteError(w, r, http.StatusNotFound, "SITE_NOT_FOUND", "site not found or disabled")
		case errors.Is(err, ErrReconcileOnlyFreeze):
			httpx.WriteError(w, r, http.StatusConflict, "RECONCILE_ONLY", "site treasury is in reconcile-only mode")
		default:
			httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to seed treasury reserve")
		}
		return
	}
	if h.adminAuth != nil {
		_ = h.adminAuth.RecordAudit(
			r.Context(),
			op,
			siteCode,
			"TREASURY_RESERVE_SEED",
			"TREASURY_RESERVE",
			siteCode+":"+string(res.RailBucket.Rail),
			httpx.RequestIDFromContext(r.Context()),
			map[string]any{
				"site_reserve_micro_usd": res.BeforeSiteReserveMicroUSD,
				"rail_reserve_micro_usd": res.BeforeRailReserveMicroUSD,
			},
			map[string]any{
				"rail":                   res.RailBucket.Rail,
				"add_reserve_micro_usd":  body.AddReserveMicroUSD,
				"site_reserve_micro_usd": res.SiteState.UnencumberedReserveMicroUSD,
				"rail_reserve_micro_usd": res.RailBucket.UnencumberedReserveMicroUSD,
			},
		)
	}
	httpx.WriteOK(w, r, map[string]any{
		"site_code":              res.SiteState.SiteCode,
		"site_reserve_micro_usd": res.SiteState.UnencumberedReserveMicroUSD,
		"rail":                   res.RailBucket.Rail,
		"rail_reserve_micro_usd": res.RailBucket.UnencumberedReserveMicroUSD,
	})
}

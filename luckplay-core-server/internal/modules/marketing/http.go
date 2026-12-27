package marketing

import (
	"encoding/json"
	"errors"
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

func (h *Handler) RegisterPublicRoutes(pr *httpx.PublicRouter) {
	// Public guest hub + Authenticated player rewards endpoints
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/public/rewards/hub", httpx.AuthAnon, h.handlePublicRewardsHub)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/rewards/hub", httpx.AuthPlayer, h.handlePlayerRewardsHub)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/rewards/weekly-checkin/claim", httpx.AuthPlayer, h.handlePlayerClaimWeekly)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/rewards/vouchers", httpx.AuthPlayer, h.handlePlayerListVouchers)
	pr.RegisterPublicRoute(http.MethodPost, "/api/v1/rewards/redeem", httpx.AuthPlayer, h.handlePlayerRedeemCode)
	pr.RegisterPublicRoute(http.MethodGet, "/api/v1/rewards/redeem-history", httpx.AuthPlayer, h.handlePlayerRedeemHistory)
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	// Overview, Escrow Pools & Unified Grants Ledger
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/overview", "marketing:read", h.handleAdminOverview)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/escrow-pools", "marketing:read", h.handleAdminListPools)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/escrow-pools", "marketing:escrow:write", h.handleAdminCreatePool)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/escrow-pools/fund-request", "marketing:escrow:write", h.handleAdminRequestFundPool)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/escrow-pools/fund-approvals", "marketing:read", h.handleAdminListPendingFunds)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/escrow-pools/fund-approvals/{id}/approve", "marketing:escrow:write", h.handleAdminApproveFundPool)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/escrow-pools/fund-approvals/{id}/reject", "marketing:escrow:write", h.handleAdminRejectFundPool)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/grants", "marketing:read", h.handleAdminListRewardGrants)

	// Voucher Templates & User Vouchers
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/voucher-templates", "marketing:read", h.handleAdminListVoucherTemplates)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/voucher-templates", "marketing:voucher:write", h.handleAdminUpsertVoucherTemplate)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/vouchers", "marketing:read", h.handleAdminListVouchers)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/vouchers/{id}/void", "marketing:voucher:void", h.handleAdminVoidVoucher)

	// Strategy Campaigns & Weekly Check-in
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/campaigns", "marketing:read", h.handleAdminListCampaigns)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/campaigns", "marketing:campaign:write", h.handleAdminUpsertCampaign)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/weekly-login", "marketing:read", h.handleAdminListWeekly)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/weekly-login", "marketing:campaign:write", h.handleAdminUpsertWeekly)

	// Redeem Codes
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/redeem-codes", "marketing:read", h.handleAdminListRedeemCodes)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/redeem-codes", "marketing:redeem:write", h.handleAdminCreateRedeemCode)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/redeem-codes/{id}/status", "marketing:redeem:write", h.handleAdminToggleRedeemCode)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/redeem-codes/{id}/claims", "marketing:read", h.handleAdminListRedeemClaims)

	// Target User Search & 2/2 Dual-Sign Admin Grants (Vouchers & Direct Credits)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/users/search", "marketing:user:search", h.handleAdminSearchUsers)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/marketing/admin-grants", "marketing:read", h.handleAdminListAdminGrants)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/admin-grants", "marketing:grant:make", h.handleAdminCreateAdminGrant)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/admin-grants/{id}/approve", "marketing:grant:approve", h.handleAdminApproveAdminGrant)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/marketing/admin-grants/{id}/reject", "marketing:grant:approve", h.handleAdminRejectAdminGrant)
}

func decodeJSONStrict(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	dec.DisallowUnknownFields()
	return dec.Decode(dst)
}

func parseIDParam(raw string) (idgen.ID, error) {
	v, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64)
	if err != nil || v == 0 {
		return 0, ErrInvalidInput
	}
	return idgen.ID(v), nil
}

func parseOptID(raw string) idgen.ID {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	v, err := strconv.ParseUint(raw, 10, 64)
	if err != nil {
		return 0
	}
	return idgen.ID(v)
}

func parseLimit(raw string, def int) int {
	v, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || v <= 0 {
		return def
	}
	if v > MaxLimit {
		return MaxLimit
	}
	return v
}

func writeMarketingError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, adminauth.ErrSiteForbidden):
		httpx.WriteError(w, r, http.StatusForbidden, "SITE_FORBIDDEN", "operator not authorized for site")
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", err.Error())
	case errors.Is(err, ErrAccountFrozen):
		httpx.WriteError(w, r, http.StatusForbidden, "ACCOUNT_FROZEN", "account is frozen")
	case errors.Is(err, ErrPromoRiskRestricted):
		httpx.WriteError(w, r, http.StatusForbidden, "PROMO_RISK_RESTRICTED", "account is restricted from promotional rewards")
	case errors.Is(err, ErrFXUnavailable):
		httpx.WriteError(w, r, http.StatusServiceUnavailable, "FX_UNAVAILABLE", "effective exchange rate required")
	case errors.Is(err, ErrEscrowPoolNotFound):
		httpx.WriteError(w, r, http.StatusBadRequest, "ESCROW_POOL_UNAVAILABLE", "escrow pool not found or inactive")
	case errors.Is(err, ErrEscrowBudgetInsufficient):
		httpx.WriteError(w, r, http.StatusConflict, "ESCROW_BUDGET_INSUFFICIENT", "escrow pool budget insufficient")
	case errors.Is(err, ErrApprovalDistinctRequired):
		httpx.WriteError(w, r, http.StatusForbidden, "DISTINCT_CHECKER_REQUIRED", "checker must differ from maker")
	case errors.Is(err, ErrApprovalInvalidState):
		httpx.WriteError(w, r, http.StatusConflict, "APPROVAL_INVALID_STATE", err.Error())
	case errors.Is(err, ErrApprovalDigestMismatch):
		httpx.WriteError(w, r, http.StatusConflict, "APPROVAL_DIGEST_MISMATCH", err.Error())
	case errors.Is(err, ErrShippingVoucherNeedsBox):
		httpx.WriteError(w, r, http.StatusBadRequest, "SHIPPING_VOUCHER_REQUIRES_CARD_BOX", err.Error())
	case errors.Is(err, ErrVoucherNotEligible):
		httpx.WriteError(w, r, http.StatusBadRequest, "VOUCHER_NOT_ELIGIBLE", err.Error())
	case errors.Is(err, ErrVoucherCannotVoid):
		httpx.WriteError(w, r, http.StatusConflict, "VOUCHER_CANNOT_VOID", err.Error())
	case errors.Is(err, ErrCampaignWindowOverlap):
		httpx.WriteError(w, r, http.StatusConflict, "CAMPAIGN_WINDOW_OVERLAP", err.Error())
	case errors.Is(err, ErrWeeklyDayChanged):
		httpx.WriteError(w, r, http.StatusConflict, "DAY_CHANGED", err.Error())
	case errors.Is(err, ErrWeeklyNotConfigured):
		httpx.WriteError(w, r, http.StatusConflict, "WEEKLY_NOT_CONFIGURED", err.Error())
	case errors.Is(err, ErrWeeklyTopupThreshold):
		httpx.WriteError(w, r, http.StatusConflict, "WEEKLY_TOPUP_THRESHOLD_NOT_MET", err.Error())
	case errors.Is(err, ErrWeeklyAlreadyClaimed):
		httpx.WriteError(w, r, http.StatusConflict, "WEEKLY_ALREADY_CLAIMED", err.Error())
	case errors.Is(err, ErrWeeklyLockedDayImmutable):
		httpx.WriteError(w, r, http.StatusConflict, "WEEKLY_LOCKED_DAY_IMMUTABLE", err.Error())
	case errors.Is(err, ErrRedeemCodeInvalid):
		httpx.WriteError(w, r, http.StatusBadRequest, "REDEEM_CODE_INVALID", err.Error())
	case errors.Is(err, ErrRedeemCodeExhausted):
		httpx.WriteError(w, r, http.StatusConflict, "REDEEM_CODE_EXHAUSTED", err.Error())
	case errors.Is(err, ErrRedeemCodeAlreadyUsed):
		httpx.WriteError(w, r, http.StatusConflict, "REDEEM_CODE_ALREADY_USED", err.Error())
	case errors.Is(err, ErrRedeemRequiresFirstTopup):
		httpx.WriteError(w, r, http.StatusConflict, "REDEEM_REQUIRES_FIRST_DEPOSIT", err.Error())
	case errors.Is(err, ErrDuplicateTicket):
		httpx.WriteError(w, r, http.StatusConflict, "DUPLICATE_TICKET_NO", err.Error())
	case errors.Is(err, ErrDuplicateCode):
		httpx.WriteError(w, r, http.StatusConflict, "DUPLICATE_REDEEM_CODE", err.Error())
	case errors.Is(err, ErrUnsupportedStrategy), errors.Is(err, ErrInvalidInput):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_INPUT", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "marketing operation failed")
	}
}

// ==================== Player Handlers ====================

func (h *Handler) handlePublicRewardsHub(w http.ResponseWriter, r *http.Request) {
	site := strings.ToUpper(strings.TrimSpace(r.Header.Get("X-Site-Country")))
	if site == "" {
		site = "TH"
	}
	hub, err := h.svc.GetPlayerRewardsHub(r.Context(), site, 0)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, hub)
}

func (h *Handler) handlePlayerRewardsHub(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	hub, err := h.svc.GetPlayerRewardsHub(r.Context(), p.User.SiteCode, p.User.ID)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, hub)
}

func (h *Handler) handlePlayerClaimWeekly(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body struct {
		ExpectedWeekStart  string `json:"expected_week_start"`
		ExpectedDayNo      int    `json:"expected_day_no"`
		ExpectedRewardType string `json:"expected_reward_type"`
	}
	if err := decodeJSONStrict(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	claim, err := h.svc.ClaimWeeklyCheckin(r.Context(), ClaimWeeklyCheckinInput{
		UserID:             p.User.ID,
		UserPublicUID:      p.User.PublicUID,
		SiteCode:           p.User.SiteCode,
		ExpectedWeekStart:  body.ExpectedWeekStart,
		ExpectedDayNo:      body.ExpectedDayNo,
		ExpectedRewardType: body.ExpectedRewardType,
	})
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, claim)
}

func (h *Handler) handlePlayerListVouchers(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	domain := r.URL.Query().Get("apply_domain")
	status := r.URL.Query().Get("status")
	cursor := parseOptID(r.URL.Query().Get("cursor"))
	if cursor == 0 {
		cursor = parseOptID(r.URL.Query().Get("cursor_id"))
	}
	limit := parseLimit(r.URL.Query().Get("limit"), DefaultLimit)
	items, err := h.svc.ListUserVouchers(r.Context(), p.User.SiteCode, p.User.ID, domain, status, cursor, limit)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	var nextCursor string
	if len(items) == limit {
		nextCursor = items[len(items)-1].ID.String()
	}
	httpx.WriteOK(w, r, map[string]any{"items": items, "next_cursor": nextCursor, "next_cursor_id": nextCursor, "has_more": nextCursor != ""})
}

func (h *Handler) handlePlayerRedeemCode(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	var body struct {
		Code string `json:"code"`
	}
	if err := decodeJSONStrict(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	claim, err := h.svc.RedeemCode(r.Context(), p.User.SiteCode, p.User.ID, p.User.PublicUID, body.Code)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, claim)
}

func (h *Handler) handlePlayerRedeemHistory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "player session required")
		return
	}
	cursor := parseOptID(r.URL.Query().Get("cursor"))
	if cursor == 0 {
		cursor = parseOptID(r.URL.Query().Get("cursor_id"))
	}
	limit := parseLimit(r.URL.Query().Get("limit"), DefaultLimit)
	items, err := h.svc.ListMyRedeemHistory(r.Context(), p.User.SiteCode, p.User.ID, cursor, limit)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	var nextCursor string
	if len(items) == limit {
		nextCursor = items[len(items)-1].ID.String()
	}
	httpx.WriteOK(w, r, map[string]any{"items": items, "next_cursor": nextCursor, "next_cursor_id": nextCursor, "has_more": nextCursor != ""})
}

// ==================== Admin Handlers ====================

func (h *Handler) handleAdminOverview(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	site := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("site_code")))
	overview, err := h.svc.GetSubsidyOverview(r.Context(), ac.Operator, site)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	pools, err := h.svc.ListEscrowPools(r.Context(), ac.Operator, site)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	pending, err := h.svc.ListPendingPoolFunds(r.Context(), ac.Operator, site)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"subsidy":             overview,
		"escrow_pools":        pools,
		"pending_fund_orders": pending,
	})
}

func (h *Handler) handleAdminListPools(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	pools, err := h.svc.ListEscrowPools(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": pools})
}

func (h *Handler) handleAdminCreatePool(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req struct {
		SiteCode string `json:"site_code"`
		PoolCode string `json:"pool_code"`
	}
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	p, err := h.svc.CreateEscrowPool(r.Context(), ac.Operator, req.SiteCode, req.PoolCode, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "created", p)
}

func (h *Handler) handleAdminRequestFundPool(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req RequestFundPoolInput
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	app, err := h.svc.RequestFundPool(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "created", app)
}

func (h *Handler) handleAdminListPendingFunds(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListPendingPoolFunds(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminApproveFundPool(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	p, err := h.svc.ApproveFundPool(r.Context(), ac.Operator, id, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, p)
}

func (h *Handler) handleAdminRejectFundPool(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	if err := h.svc.RejectFundPool(r.Context(), ac.Operator, id, httpx.RequestIDFromContext(r.Context())); err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"ok": true})
}

func (h *Handler) handleAdminListRewardGrants(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	cursor := parseOptID(r.URL.Query().Get("cursor"))
	if cursor == 0 {
		cursor = parseOptID(r.URL.Query().Get("cursor_id"))
	}
	limit := parseLimit(r.URL.Query().Get("limit"), 50)
	items, err := h.svc.ListRewardGrants(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), r.URL.Query().Get("campaign_domain"), cursor, limit)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	var nextCursor string
	if len(items) == limit {
		nextCursor = items[len(items)-1].ID.String()
	}
	httpx.WriteOK(w, r, map[string]any{"items": items, "next_cursor": nextCursor, "next_cursor_id": nextCursor, "has_more": nextCursor != ""})
}

func (h *Handler) handleAdminListVoucherTemplates(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListVoucherTemplates(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminUpsertVoucherTemplate(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req UpsertVoucherTemplateRequest
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	t, err := h.svc.UpsertVoucherTemplate(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, t)
}

func (h *Handler) handleAdminListVouchers(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	cursor := parseOptID(r.URL.Query().Get("cursor_id"))
	limit := parseLimit(r.URL.Query().Get("limit"), 50)
	items, err := h.svc.ListAdminVouchers(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), r.URL.Query().Get("status"), cursor, limit)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminVoidVoucher(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	var body struct {
		Reason string `json:"reason"`
	}
	if err := decodeJSONStrict(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	v, err := h.svc.VoidVoucher(r.Context(), ac.Operator, id, body.Reason, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, v)
}

func (h *Handler) handleAdminListCampaigns(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListCampaigns(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), r.URL.Query().Get("campaign_type"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminUpsertCampaign(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req UpsertCampaignRequest
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	c, err := h.svc.UpsertCampaign(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, c)
}

func (h *Handler) handleAdminListWeekly(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListWeeklyWeeks(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminUpsertWeekly(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req UpsertWeeklyWeekRequest
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	wk, err := h.svc.UpsertWeeklyWeek(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, wk)
}

func (h *Handler) handleAdminListRedeemCodes(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListRedeemCodes(r.Context(), ac.Operator, r.URL.Query().Get("site_code"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminCreateRedeemCode(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req CreateRedeemCodeRequest
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	c, err := h.svc.CreateRedeemCode(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "created", c)
}

func (h *Handler) handleAdminToggleRedeemCode(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := decodeJSONStrict(r, &body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	c, err := h.svc.ToggleRedeemCodeStatus(r.Context(), ac.Operator, id, body.Status, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, c)
}

func (h *Handler) handleAdminListRedeemClaims(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	items, err := h.svc.ListRedeemCodeClaimsAdmin(r.Context(), ac.Operator, id)
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminSearchUsers(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.SearchTargetUsers(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), r.URL.Query().Get("q"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminListAdminGrants(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	items, err := h.svc.ListAdminGrants(r.Context(), ac.Operator, r.URL.Query().Get("site_code"), r.URL.Query().Get("grant_type"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": items})
}

func (h *Handler) handleAdminCreateAdminGrant(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	var req CreateAdminGrantRequest
	if err := decodeJSONStrict(r, &req); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	g, err := h.svc.CreateAdminGrant(r.Context(), ac.Operator, req, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, http.StatusCreated, "OK", "created", g)
}

func (h *Handler) handleAdminApproveAdminGrant(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	g, err := h.svc.ApproveAdminGrant(r.Context(), ac.Operator, id, httpx.RequestIDFromContext(r.Context()))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, g)
}

func (h *Handler) handleAdminRejectAdminGrant(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	id, err := parseIDParam(r.PathValue("id"))
	if err != nil {
		writeMarketingError(w, r, err)
		return
	}
	if err := h.svc.RejectAdminGrant(r.Context(), ac.Operator, id, httpx.RequestIDFromContext(r.Context())); err != nil {
		writeMarketingError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"ok": true})
}

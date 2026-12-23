package cashout

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

// QuoteContextSnapshot is the lock-free read snapshot used to compute S4.1 cashout quotes.
type QuoteContextSnapshot struct {
	AccountMode              string
	IsFrozen                 bool
	FirstDepositCompleted    bool
	ActivePrimaryRail        ledger.Rail
	KillSwitchTripped        bool
	FiatWatermark            ledger.RailWatermarkState
	USDTWatermark            ledger.RailWatermarkState
	Items                    []vaultdisp.VaultItem
	Accounts                 []PayoutAccount
	User24hUsedMicroUSD      int64
	Dest24hUsedMicroUSD      map[string]int64
	SiteDailyOutflowMicroUSD int64
}

type CreateOrderParams struct {
	UserID            idgen.ID
	UserPublicUID     string
	Site              SiteContext
	Policy            siteconfig.CashoutPolicyConfig
	PolicyVersion     uint64
	FX                FXSnapshot
	QuoteID           idgen.ID
	QuoteDigest       string
	ExpectedGross     *int64
	ExpectedTotalFee  *int64
	ExpectedTotalNet  *int64
	IdempotencyKey    string
	OrderID           idgen.ID
	OrderNo           string
	NewID             func() (idgen.ID, error)
	NowUTC            time.Time
}

type CreateOrderResult struct {
	Order    BuybackOrder
	Existing bool
}

type DispatchPrep struct {
	OrderNo           string
	LegID             idgen.ID
	LegNo             string
	SiteCode          string
	AttemptID         idgen.ID
	AttemptSeq        int
	ProviderCode      string
	ProviderRequestNo string
	Rail              ledger.Rail
	ChannelCode       string
	Network           string
	MaskedLabel       string
	DestHMAC          string
	ProviderTokenRef  string
	WireCurrency      string
	WireAmountMinor   int64
}

type ReconcileTarget struct {
	OrderID           idgen.ID
	LegID             idgen.ID
	AttemptID         idgen.ID
	SiteCode          string
	ProviderCode      string
	ProviderRequestNo string
	Rail              ledger.Rail
	ChannelCode       string
	WireCurrency      string
	WireAmountMinor   int64
}

type CallbackApplyResult struct {
	OrderID          idgen.ID
	LegID            idgen.ID
	OrderStatus      OrderStatus
	LegStatus        LegStatus
	AlreadyProcessed bool
}

// Repository defines all Zone 2 persistence operations for cashout accounts, quotes, orders, approvals, and settlement.
type Repository interface {
	ListActivePayoutAccounts(ctx context.Context, siteCode string, userID idgen.ID) ([]PayoutAccount, error)
	BindPayoutAccountTx(ctx context.Context, acc PayoutAccount, actor string, nowUTC time.Time) (PayoutAccount, error)
	SetDefaultPayoutAccountTx(ctx context.Context, siteCode string, userID, accountID idgen.ID, actor string, nowUTC time.Time) (PayoutAccount, error)
	DisablePayoutAccountTx(ctx context.Context, siteCode string, userID, accountID idgen.ID, actor string, nowUTC time.Time) error

	LoadQuoteContext(ctx context.Context, siteCode string, userID idgen.ID, itemIDs []idgen.ID, nowUTC time.Time) (QuoteContextSnapshot, error)
	SaveQuote(ctx context.Context, q StoredQuote, actor string, nowUTC time.Time) error

	CreateOrderTx(ctx context.Context, p CreateOrderParams) (CreateOrderResult, error)
	CancelOrderTx(ctx context.Context, siteCode string, userID, orderID idgen.ID, reason, actor string, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, error)
	ListPlayerOrdersCursor(ctx context.Context, siteCode string, userID, cursorID idgen.ID, limit int) ([]BuybackOrder, idgen.ID, bool, error)
	GetOrderDetail(ctx context.Context, orderID idgen.ID) (BuybackOrder, error)

	ListAdminQueueCursor(ctx context.Context, siteCode string, statusFilter string, cursorID idgen.ID, limit int) ([]BuybackOrder, idgen.ID, bool, error)
	AdminApproveOrFirstSignTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, allowDevDual bool, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, bool, error)
	AdminSecondSignTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, allowDevDual bool, nowUTC time.Time) (BuybackOrder, error)
	AdminHoldOrderTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, reason string, nowUTC time.Time) (BuybackOrder, error)
	AdminRejectOrderTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, reason string, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, error)
	GetUserRiskDossierByPublicUID(ctx context.Context, publicUID string, nowUTC time.Time) (UserRiskDossier, error)

	// S4.3 Dispatch, callback, reconcile, retry, and change-destination
	PrepareLegDispatchTx(ctx context.Context, orderID, legID idgen.ID, allowRetryFailed bool, providerCode string, newID func() (idgen.ID, error), actor string, nowUTC time.Time) (DispatchPrep, bool, error)
	RecordDispatchOutcomeTx(ctx context.Context, legID, attemptID idgen.ID, status AttemptStatus, providerTxID, failCode, failReason, actor string, nowUTC time.Time) error
	ApplyAttemptCallbackTx(ctx context.Context, cb PayoutCallbackMessage, newID func() (idgen.ID, error), actor string, nowUTC time.Time) (CallbackApplyResult, error)
	GetLatestAttemptForReconcile(ctx context.Context, orderID, legID idgen.ID) (ReconcileTarget, error)
	ConfirmLegChangeDestTx(ctx context.Context, site SiteContext, pol siteconfig.CashoutPolicyConfig, fx FXSnapshot, userID, orderID, legID idgen.ID, req ConfirmChangeDestRequest, actor string, nowUTC time.Time) (ChangeDestQuotePreview, error)
	AdminApproveChangeDestTx(ctx context.Context, op adminauth.Operator, orderID, legID idgen.ID, allowDevDual bool, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, bool, error)
}

// CreateOrder validates quote_id, quote_digest, live FX/policy/watermark recalculation, and optional expected_* amounts,
// then atomically locks vault items, reserves principal watermark, updates 24h velocity, verifies dual 110% Cover,
// and dispatches automatically if tier == AUTO (lock-free after tx commit!).
func (s *Service) CreateOrder(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, req CreateOrderRequest, idempotencyKey string) (BuybackOrder, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	idem := strings.TrimSpace(idempotencyKey)
	if userID == 0 || siteCode == "" || req.QuoteID == 0 || strings.TrimSpace(req.QuoteDigest) == "" || idem == "" {
		return BuybackOrder{}, ErrInvalidInput
	}
	now := s.clock().UTC().Truncate(time.Microsecond)

	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return BuybackOrder{}, ErrSiteUnavailable
	}
	pol, policyVer, ok, err := s.cfg.GetActiveCashoutPolicy(ctx, siteCode, now)
	if err != nil {
		return BuybackOrder{}, err
	}
	if !ok {
		return BuybackOrder{}, ErrCashoutClosed
	}
	fx, ok, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return BuybackOrder{}, err
	}
	if !ok {
		return BuybackOrder{}, ErrFXUnavailable
	}

	orderID, err := s.idgen.NextID()
	if err != nil {
		return BuybackOrder{}, err
	}
	orderNo, err := generateOrderNo(now)
	if err != nil {
		return BuybackOrder{}, err
	}

	res, err := s.repo.CreateOrderTx(ctx, CreateOrderParams{
		UserID:           userID,
		UserPublicUID:    userPublicUID,
		Site:             site,
		Policy:           pol,
		PolicyVersion:    policyVer,
		FX:               fx,
		QuoteID:          req.QuoteID,
		QuoteDigest:      strings.TrimSpace(req.QuoteDigest),
		ExpectedGross:    req.ExpectedGrossMinor,
		ExpectedTotalFee: req.ExpectedTotalFeeMinor,
		ExpectedTotalNet: req.ExpectedTotalNetMinor,
		IdempotencyKey:   idem,
		OrderID:          orderID,
		OrderNo:          orderNo,
		NewID:            s.idgen.NextID,
		NowUTC:           now,
	})
	if err != nil {
		return BuybackOrder{}, err
	}

	order := res.Order
	// Lock-free automatic dispatch for AUTO-approved orders after transaction commit (S4.3 & §5.10)
	if !res.Existing && order.Status == OrderSettling && s.hub != nil {
		s.dispatchReadyLegsBestEffort(ctx, order.ID, "sys:auto_dispatch")
		if refreshed, err := s.repo.GetOrderDetail(ctx, order.ID); err == nil {
			order = refreshed
		}
	}
	return s.decorateOrder(order), nil
}

// CancelOrder allows the player to cancel their own cashout order strictly while first_dispatched_at IS NULL.
func (s *Service) CancelOrder(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, orderID idgen.ID, reason string) (BuybackOrder, error) {
	if userID == 0 || orderID == 0 {
		return BuybackOrder{}, ErrInvalidInput
	}
	order, err := s.repo.CancelOrderTx(ctx, strings.ToUpper(strings.TrimSpace(siteCode)), userID, orderID, strings.TrimSpace(reason), "usr:"+strings.TrimSpace(userPublicUID), s.idgen.NextID, s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return BuybackOrder{}, err
	}
	return s.decorateOrder(order), nil
}

// ListPlayerOrders returns cursor-paginated cashout orders for Orders -> Cashout tab.
func (s *Service) ListPlayerOrders(ctx context.Context, siteCode string, userID idgen.ID, cursorID idgen.ID, limit int) (CashoutOrderListResponse, error) {
	if userID == 0 || strings.TrimSpace(siteCode) == "" {
		return CashoutOrderListResponse{}, ErrInvalidInput
	}
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	items, nextCursor, hasMore, err := s.repo.ListPlayerOrdersCursor(ctx, strings.ToUpper(strings.TrimSpace(siteCode)), userID, cursorID, limit)
	if err != nil {
		return CashoutOrderListResponse{}, err
	}
	for i := range items {
		items[i] = s.decorateOrder(items[i])
	}
	resp := CashoutOrderListResponse{Items: items, HasMore: hasMore}
	if hasMore && nextCursor != 0 {
		resp.NextCursor = nextCursor.String()
	}
	return resp, nil
}

// GetPlayerOrderDetail returns full order details (items, legs, attempts) strictly owned by userID.
func (s *Service) GetPlayerOrderDetail(ctx context.Context, siteCode string, userID, orderID idgen.ID) (BuybackOrder, error) {
	if userID == 0 || orderID == 0 {
		return BuybackOrder{}, ErrInvalidInput
	}
	o, err := s.repo.GetOrderDetail(ctx, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	if o.UserID != userID || !strings.EqualFold(o.SiteCode, strings.TrimSpace(siteCode)) {
		return BuybackOrder{}, ErrOrderNotFound
	}
	return s.decorateOrder(o), nil
}

// ListAdminQueue returns site-scoped cashout orders for Admin review console.
func (s *Service) ListAdminQueue(ctx context.Context, op adminauth.Operator, siteCode, statusFilter string, cursorID idgen.ID, limit int) (CashoutOrderListResponse, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site != "" && !op.CanAccessSite(site) {
		return CashoutOrderListResponse{}, adminauth.ErrSiteForbidden
	}
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	items, nextCursor, hasMore, err := s.repo.ListAdminQueueCursor(ctx, site, strings.ToUpper(strings.TrimSpace(statusFilter)), cursorID, limit)
	if err != nil {
		return CashoutOrderListResponse{}, err
	}
	filtered := make([]BuybackOrder, 0, len(items))
	for _, it := range items {
		if op.CanAccessSite(it.SiteCode) {
			filtered = append(filtered, s.decorateOrder(it))
		}
	}
	resp := CashoutOrderListResponse{Items: filtered, HasMore: hasMore}
	if hasMore && nextCursor != 0 {
		resp.NextCursor = nextCursor.String()
	}
	return resp, nil
}

// GetAdminOrderDetail returns full order details for authorized site operators.
func (s *Service) GetAdminOrderDetail(ctx context.Context, op adminauth.Operator, orderID idgen.ID) (BuybackOrder, error) {
	o, err := s.repo.GetOrderDetail(ctx, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	if !op.CanAccessSite(o.SiteCode) {
		return BuybackOrder{}, adminauth.ErrSiteForbidden
	}
	return s.decorateOrder(o), nil
}

// AdminApprove executes 1/1 approval (moving straight to CASHOUT_SETTLING) OR 2/2 first signature.
func (s *Service) AdminApprove(ctx context.Context, op adminauth.Operator, orderID idgen.ID, requestID string) (BuybackOrder, error) {
	order, shouldDispatch, err := s.repo.AdminApproveOrFirstSignTx(ctx, op, orderID, s.allowDevDual, s.idgen.NextID, s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, order.SiteCode, "CASHOUT_APPROVE", "BUYBACK_ORDER", order.OrderNo, requestID, nil, map[string]any{
			"order_id": order.ID, "status": order.Status, "approval_tier": order.ApprovalTier,
		})
	}
	if shouldDispatch && s.hub != nil {
		s.dispatchReadyLegsBestEffort(ctx, order.ID, op.ActorTag())
		if refreshed, err := s.repo.GetOrderDetail(ctx, order.ID); err == nil {
			order = refreshed
		}
	}
	return s.decorateOrder(order), nil
}

// AdminSecondSign completes 2/2 dual co-sign with a strictly distinct second operator.
func (s *Service) AdminSecondSign(ctx context.Context, op adminauth.Operator, orderID idgen.ID, requestID string) (BuybackOrder, error) {
	order, err := s.repo.AdminSecondSignTx(ctx, op, orderID, s.allowDevDual, s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, order.SiteCode, "CASHOUT_SECOND_SIGN", "BUYBACK_ORDER", order.OrderNo, requestID, nil, map[string]any{
			"order_id": order.ID, "status": order.Status, "second_approved_by": op.ID,
		})
	}
	if order.Status == OrderSettling && s.hub != nil {
		s.dispatchReadyLegsBestEffort(ctx, order.ID, op.ActorTag())
		if refreshed, err := s.repo.GetOrderDetail(ctx, order.ID); err == nil {
			order = refreshed
		}
	}
	return s.decorateOrder(order), nil
}

// AdminHold places an undispatched order on ON_HOLD for manual risk investigation.
func (s *Service) AdminHold(ctx context.Context, op adminauth.Operator, orderID idgen.ID, reason, requestID string) (BuybackOrder, error) {
	order, err := s.repo.AdminHoldOrderTx(ctx, op, orderID, strings.TrimSpace(reason), s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, order.SiteCode, "CASHOUT_HOLD", "BUYBACK_ORDER", order.OrderNo, requestID, nil, map[string]any{
			"order_id": order.ID, "status": order.Status, "reason": order.DecisionReason,
		})
	}
	return s.decorateOrder(order), nil
}

// AdminReject rejects an order strictly while first_dispatched_at IS NULL, returning vault items to KEPT.
func (s *Service) AdminReject(ctx context.Context, op adminauth.Operator, orderID idgen.ID, reason, requestID string) (BuybackOrder, error) {
	order, err := s.repo.AdminRejectOrderTx(ctx, op, orderID, strings.TrimSpace(reason), s.idgen.NextID, s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, order.SiteCode, "CASHOUT_REJECT", "BUYBACK_ORDER", order.OrderNo, requestID, nil, map[string]any{
			"order_id": order.ID, "status": order.Status, "reason": order.DecisionReason,
		})
	}
	return s.decorateOrder(order), nil
}

// DispatchLeg executes the §5.10 lock-free 3-phase payout dispatch for a single leg:
// Phase 1: short tx creates INITIATED attempt & sets irreversible first_dispatched_at on order.
// Phase 2: lock-free S2S call to external-hub :18712 (hard 6s timeout).
// Phase 3: short tx records DISPATCHED (or UNKNOWN on transport/timeout uncertainty, or immediate terminal state).
func (s *Service) DispatchLeg(ctx context.Context, orderID, legID idgen.ID, allowRetryFailed bool, actor string) (BuybackOrder, error) {
	if s.hub == nil {
		return BuybackOrder{}, ErrHubDispatchFailed
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	prep, ready, err := s.repo.PrepareLegDispatchTx(ctx, orderID, legID, allowRetryFailed, ProviderMockPayout, s.idgen.NextID, actor, now)
	if err != nil {
		return BuybackOrder{}, err
	}
	if !ready {
		o, err := s.repo.GetOrderDetail(ctx, orderID)
		if err != nil {
			return BuybackOrder{}, err
		}
		return s.decorateOrder(o), nil
	}

	// Phase 2: Lock-free S2S dispatch to Zone 3 external-hub :18712
	callCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	resp, callErr := s.hub.DispatchPayout(callCtx, HubDispatchRequest{
		ProviderRequestNo: prep.ProviderRequestNo,
		OrderNo:           prep.OrderNo,
		LegNo:             prep.LegNo,
		SiteCode:          prep.SiteCode,
		Rail:              string(prep.Rail),
		ChannelCode:       prep.ChannelCode,
		Network:           prep.Network,
		MaskedLabel:       prep.MaskedLabel,
		DestHMAC:          prep.DestHMAC,
		ProviderTokenRef:  prep.ProviderTokenRef,
		WireCurrency:      prep.WireCurrency,
		WireAmountMinor:   prep.WireAmountMinor,
	})
	cancel()

	now2 := s.clock().UTC().Truncate(time.Microsecond)
	if callErr != nil {
		// T0-3: Network timeout / uncertain dispatch MUST transition to UNKNOWN (never auto-resend!).
		if recErr := s.repo.RecordDispatchOutcomeTx(ctx, prep.LegID, prep.AttemptID, AttemptUnknown, "", "DISPATCH_TRANSPORT_UNCERTAIN", callErr.Error(), actor, now2); recErr != nil {
			return BuybackOrder{}, recErr
		}
		o, err := s.repo.GetOrderDetail(ctx, orderID)
		if err != nil {
			return BuybackOrder{}, err
		}
		return s.decorateOrder(o), nil
	}

	switch strings.ToUpper(strings.TrimSpace(resp.Status)) {
	case "SUCCEEDED", "FAILED_CONFIRMED":
		if _, cbErr := s.repo.ApplyAttemptCallbackTx(ctx, PayoutCallbackMessage{
			EventID:           "sync:" + prep.ProviderRequestNo,
			ProviderCode:      nonEmpty(resp.ProviderCode, prep.ProviderCode),
			ProviderRequestNo: prep.ProviderRequestNo,
			ProviderTxID:      resp.ProviderTxID,
			SiteCode:          prep.SiteCode,
			Rail:              string(prep.Rail),
			ChannelCode:       prep.ChannelCode,
			WireCurrency:      prep.WireCurrency,
			WireAmountMinor:   prep.WireAmountMinor,
			Status:            strings.ToUpper(strings.TrimSpace(resp.Status)),
			FailureCode:       resp.FailureCode,
			FailureReason:     resp.FailureReason,
			FinalizedAtUTC:    now2.Format(time.RFC3339Nano),
			PublishedAtUTC:    now2.Format(time.RFC3339Nano),
		}, s.idgen.NextID, actor, now2); cbErr != nil {
			return BuybackOrder{}, cbErr
		}
	case "UNKNOWN":
		if recErr := s.repo.RecordDispatchOutcomeTx(ctx, prep.LegID, prep.AttemptID, AttemptUnknown, resp.ProviderTxID, resp.FailureCode, resp.FailureReason, actor, now2); recErr != nil {
			return BuybackOrder{}, recErr
		}
	default:
		if recErr := s.repo.RecordDispatchOutcomeTx(ctx, prep.LegID, prep.AttemptID, AttemptDispatched, resp.ProviderTxID, "", "", actor, now2); recErr != nil {
			return BuybackOrder{}, recErr
		}
	}

	o, err := s.repo.GetOrderDetail(ctx, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	return s.decorateOrder(o), nil
}

func (s *Service) dispatchReadyLegsBestEffort(ctx context.Context, orderID idgen.ID, actor string) {
	order, err := s.repo.GetOrderDetail(ctx, orderID)
	if err != nil {
		return
	}
	for _, leg := range order.Legs {
		if leg.Status == LegReadyDispatch {
			_, _ = s.DispatchLeg(ctx, orderID, leg.ID, false, actor)
		}
	}
}

// AdminRetryLeg retries a FAILED_CONFIRMED leg on the exact same destination & fee (never double-charges fee).
// Strictly forbids retrying an UNKNOWN leg (must use ReconcileLeg instead).
func (s *Service) AdminRetryLeg(ctx context.Context, op adminauth.Operator, orderID, legID idgen.ID, requestID string) (BuybackOrder, error) {
	o, err := s.repo.GetOrderDetail(ctx, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	if !op.CanAccessSite(o.SiteCode) {
		return BuybackOrder{}, adminauth.ErrSiteForbidden
	}
	for _, l := range o.Legs {
		if l.ID == legID {
			if l.Status == LegUnknown {
				return BuybackOrder{}, ErrUnknownLegOnlyReconcile
			}
			if l.Status != LegFailedConfirmed && l.Status != LegReadyDispatch {
				return BuybackOrder{}, ErrInvalidOrderTransition
			}
		}
	}
	out, err := s.DispatchLeg(ctx, orderID, legID, true, op.ActorTag())
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, out.SiteCode, "CASHOUT_LEG_RETRY", "PAYOUT_LEG", legID.String(), requestID, nil, map[string]any{
			"order_id": orderID, "leg_id": legID,
		})
	}
	return out, nil
}

// AdminReconcileLeg queries external-hub for the authoritative state of the original attempt without resending.
func (s *Service) AdminReconcileLeg(ctx context.Context, op adminauth.Operator, orderID, legID idgen.ID, requestID string) (BuybackOrder, error) {
	if s.hub == nil {
		return BuybackOrder{}, ErrHubDispatchFailed
	}
	target, err := s.repo.GetLatestAttemptForReconcile(ctx, orderID, legID)
	if err != nil {
		return BuybackOrder{}, err
	}
	if !op.CanAccessSite(target.SiteCode) {
		return BuybackOrder{}, adminauth.ErrSiteForbidden
	}

	callCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
	qResp, err := s.hub.QueryPayout(callCtx, target.ProviderRequestNo)
	cancel()
	if err != nil {
		return BuybackOrder{}, fmt.Errorf("%w: %v", ErrHubDispatchFailed, err)
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	st := strings.ToUpper(strings.TrimSpace(qResp.Status))
	if st == "SUCCEEDED" || st == "FAILED_CONFIRMED" || st == "UNKNOWN" {
		if _, err := s.repo.ApplyAttemptCallbackTx(ctx, PayoutCallbackMessage{
			EventID:           "reconcile:" + target.ProviderRequestNo + ":" + st,
			ProviderCode:      nonEmpty(qResp.ProviderCode, target.ProviderCode),
			ProviderRequestNo: target.ProviderRequestNo,
			ProviderTxID:      qResp.ProviderTxID,
			SiteCode:          target.SiteCode,
			Rail:              string(target.Rail),
			ChannelCode:       target.ChannelCode,
			WireCurrency:      nonEmpty(qResp.WireCurrency, target.WireCurrency),
			WireAmountMinor:   nonZeroInt64(qResp.WireAmountMinor, target.WireAmountMinor),
			Status:            st,
			FailureCode:       qResp.FailureCode,
			FailureReason:     qResp.FailureReason,
			FinalizedAtUTC:    qResp.FinalizedAtUTC,
			PublishedAtUTC:    now.Format(time.RFC3339Nano),
		}, s.idgen.NextID, op.ActorTag(), now); err != nil {
			return BuybackOrder{}, err
		}
	}
	o, err := s.repo.GetOrderDetail(ctx, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, o.SiteCode, "CASHOUT_LEG_RECONCILE", "PAYOUT_LEG", legID.String(), requestID, nil, map[string]any{
			"order_id": orderID, "leg_id": legID, "queried_status": st,
		})
	}
	return s.decorateOrder(o), nil
}

// ProcessPayoutCallback handles an asynchronous payout receipt pulled from Zone 3 NATS JetStream.
func (s *Service) ProcessPayoutCallback(ctx context.Context, cb PayoutCallbackMessage) (CallbackApplyResult, error) {
	if strings.TrimSpace(cb.ProviderRequestNo) == "" || strings.TrimSpace(cb.Status) == "" {
		return CallbackApplyResult{}, ErrInvalidInput
	}
	return s.repo.ApplyAttemptCallbackTx(ctx, cb, s.idgen.NextID, "sys:payout_pull_worker", s.clock().UTC().Truncate(time.Microsecond))
}

// ConfirmLegChangeDest lets the player confirm a new destination, recomputed fee, and net payout on a FAILED_CONFIRMED leg.
func (s *Service) ConfirmLegChangeDest(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, orderID, legID idgen.ID, req ConfirmChangeDestRequest) (ChangeDestQuotePreview, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if userID == 0 || orderID == 0 || legID == 0 || req.NewAccountID == 0 {
		return ChangeDestQuotePreview{}, ErrInvalidInput
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return ChangeDestQuotePreview{}, ErrSiteUnavailable
	}
	pol, _, ok, err := s.cfg.GetActiveCashoutPolicy(ctx, siteCode, now)
	if err != nil {
		return ChangeDestQuotePreview{}, err
	}
	if !ok {
		return ChangeDestQuotePreview{}, ErrCashoutClosed
	}
	fx, ok, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return ChangeDestQuotePreview{}, err
	}
	if !ok {
		return ChangeDestQuotePreview{}, ErrFXUnavailable
	}
	return s.repo.ConfirmLegChangeDestTx(ctx, site, pol, fx, userID, orderID, legID, req, "usr:"+strings.TrimSpace(userPublicUID), now)
}

// AdminApproveChangeDest performs 2/2 distinct-operator co-sign for a player-confirmed destination change,
// then redispatches the updated leg once the second operator completes co-signing.
func (s *Service) AdminApproveChangeDest(ctx context.Context, op adminauth.Operator, orderID, legID idgen.ID, requestID string) (BuybackOrder, error) {
	order, completedSecondSign, err := s.repo.AdminApproveChangeDestTx(ctx, op, orderID, legID, s.allowDevDual, s.idgen.NextID, s.clock().UTC().Truncate(time.Microsecond))
	if err != nil {
		return BuybackOrder{}, err
	}
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, order.SiteCode, "CASHOUT_CHANGE_DEST_SIGN", "PAYOUT_LEG", legID.String(), requestID, nil, map[string]any{
			"order_id": orderID, "leg_id": legID, "completed_2nd_sign": completedSecondSign,
		})
	}
	if completedSecondSign && s.hub != nil {
		_, _ = s.DispatchLeg(ctx, orderID, legID, false, op.ActorTag())
		if refreshed, err := s.repo.GetOrderDetail(ctx, orderID); err == nil {
			order = refreshed
		}
	}
	return s.decorateOrder(order), nil
}

func (s *Service) decorateOrder(o BuybackOrder) BuybackOrder {
	o.CanCancel = o.FirstDispatchedAt == nil &&
		(o.Status == OrderPendingApproval || o.Status == OrderPending2ndSign || o.Status == OrderOnHold)
	for i := range o.Items {
		o.Items[i].FrontImageURL = s.resolveMedia(o.Items[i].FrontImageURL)
	}
	if o.RiskFlags == nil {
		o.RiskFlags = []string{}
	}
	return o
}

func BuildOrderCoSignTarget(order BuybackOrder, legs []PayoutLeg) killswitch.CoSignTarget {
	return killswitch.CoSignTarget{
		SiteCode:    order.SiteCode,
		ActionType:  "CASHOUT_APPROVE",
		OrderID:     order.OrderNo,
		AmountMinor: order.TotalNetMinor,
		Currency:    order.Currency,
		DestHash:    ComputeOrderCoSignDestHash(order.OrderNo, legs),
	}
}

func BuildChangeDestCoSignTarget(order BuybackOrder, leg PayoutLeg, pendingNetMinor int64, changeDigest string) killswitch.CoSignTarget {
	return killswitch.CoSignTarget{
		SiteCode:    order.SiteCode,
		ActionType:  "CASHOUT_REROUTE",
		OrderID:     leg.LegNo,
		AmountMinor: pendingNetMinor,
		Currency:    order.Currency,
		DestHash:    changeDigest,
	}
}

func nonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return strings.TrimSpace(a)
	}
	return strings.TrimSpace(b)
}

func nonZeroInt64(a, b int64) int64 {
	if a > 0 {
		return a
	}
	return b
}

func parseRiskFlags(raw []byte) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func IsKnownClientError(err error) bool {
	return errors.Is(err, ErrInvalidInput) ||
		errors.Is(err, ErrCashoutClosed) ||
		errors.Is(err, ErrAccountNotFound) ||
		errors.Is(err, ErrPrimaryRailInflight) ||
		errors.Is(err, ErrSplitUnsatisfiable)
}

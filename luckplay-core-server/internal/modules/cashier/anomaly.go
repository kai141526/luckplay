package cashier

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	PermCashoutRead      = "cashout:read"
	PermCashoutReconcile = "cashout:reconcile"

	ResolutionActionManualRefund = "MANUAL_REFUND_COMPLETED"
	ResolutionActionFalseAlarm   = "FALSE_ALARM_CLOSED"
	ResolutionActionDispute      = "DISPUTE_WRITEOFF"
)

var (
	ErrAttemptNotAnomalous     = errors.New("cashier: only LATE_PAID_REFUND_PENDING or AMOUNT_MISMATCH_HOLD attempts can be resolved")
	ErrAnomalyAlreadyResolved  = errors.New("cashier: payment anomaly has already been resolved")
	ErrInvalidResolutionInput  = errors.New("cashier: invalid anomaly resolution payload")
	ErrProviderQueryUnsupported = errors.New("cashier: provider query client is not configured")
)

type PaymentAnomalyResolution struct {
	ID                        idgen.ID        `json:"id"`
	PaymentAttemptID          idgen.ID        `json:"payment_attempt_id"`
	AttemptNo                 string          `json:"attempt_no"`
	SiteCode                  string          `json:"site_code"`
	AnomalyStatusSnapshot     string          `json:"anomaly_status_snapshot"`
	ResolutionAction          string          `json:"resolution_action"`
	RefundTxRef               string          `json:"refund_tx_ref,omitempty"`
	RefundCurrency            string          `json:"refund_currency,omitempty"`
	RefundAmountMinor         int64           `json:"refund_amount_minor"`
	ResolutionNote            string          `json:"resolution_note"`
	ProviderQuerySnapshotJSON json.RawMessage `json:"provider_query_snapshot_json,omitempty"`
	ResolvedByOperatorID      idgen.ID        `json:"resolved_by_operator_id"`
	ResolvedByActor           string          `json:"resolved_by_actor"`
	ResolvedAt                time.Time       `json:"resolved_at"`
}

type PaymentAnomalyItem struct {
	Attempt       PaymentAttempt            `json:"attempt"`
	UserPublicUID string                    `json:"user_public_uid"`
	Resolution    *PaymentAnomalyResolution `json:"resolution,omitempty"`
}

type PaymentAnomalySummary struct {
	PendingLatePaidCount    int64 `json:"pending_late_paid_count"`
	PendingMismatchCount    int64 `json:"pending_mismatch_count"`
	ResolvedCount           int64 `json:"resolved_count"`
	FailedOrExpired24hCount int64 `json:"failed_or_expired_24h_count"`
}

type ListPaymentAnomaliesFilter struct {
	SiteCode   string
	Status     string // ALL_ANOMALIES | LATE_PAID_REFUND_PENDING | AMOUNT_MISMATCH_HOLD | FAILED | EXPIRED
	Resolution string // ALL | UNRESOLVED | RESOLVED
	Purpose    string // ALL | TOPUP | SHIPPING_FEE
	Keyword    string
	CursorID   idgen.ID
	Limit      int
}

type ListPaymentAnomaliesResponse struct {
	Summary    PaymentAnomalySummary `json:"summary"`
	Items      []PaymentAnomalyItem  `json:"items"`
	NextCursor string                `json:"next_cursor,omitempty"`
}

type ResolvePaymentAnomalyInput struct {
	AttemptID                 idgen.ID
	ExpectedSiteCode          string
	ResolutionAction          string
	RefundTxRef               string
	RefundCurrency            string
	RefundAmountMinor         int64
	ResolutionNote            string
	ProviderQuerySnapshotJSON json.RawMessage
	OperatorID                idgen.ID
	Actor                     string
}

type ProviderQuerySnapshotResult struct {
	AttemptID      idgen.ID              `json:"attempt_id"`
	AttemptNo      string                `json:"attempt_no"`
	SiteCode       string                `json:"site_code"`
	LocalStatus    string                `json:"local_status"`
	ProviderResult HubQueryPayinResponse `json:"provider_result"`
	QueriedAtUTC   time.Time             `json:"queried_at_utc"`
}

func isResolvableAnomalyStatus(status string) bool {
	return status == StatusLatePaidRefundPending || status == StatusAmountMismatchHold
}

func (s *Service) ListAdminPaymentAnomalies(ctx context.Context, filter ListPaymentAnomaliesFilter) (ListPaymentAnomaliesResponse, error) {
	filter.SiteCode = strings.ToUpper(strings.TrimSpace(filter.SiteCode))
	filter.Status = strings.ToUpper(strings.TrimSpace(filter.Status))
	if filter.Status == "" {
		filter.Status = "ALL_ANOMALIES"
	}
	switch filter.Status {
	case "ALL_ANOMALIES", StatusLatePaidRefundPending, StatusAmountMismatchHold, StatusFailed, StatusExpired:
	default:
		return ListPaymentAnomaliesResponse{}, fmt.Errorf("%w: unsupported status filter", ErrInvalidResolutionInput)
	}
	filter.Resolution = strings.ToUpper(strings.TrimSpace(filter.Resolution))
	if filter.Resolution == "" {
		filter.Resolution = "ALL"
	}
	switch filter.Resolution {
	case "ALL", "UNRESOLVED", "RESOLVED":
	default:
		return ListPaymentAnomaliesResponse{}, fmt.Errorf("%w: unsupported resolution filter", ErrInvalidResolutionInput)
	}
	filter.Purpose = strings.ToUpper(strings.TrimSpace(filter.Purpose))
	if filter.Purpose == "" {
		filter.Purpose = "ALL"
	}
	switch filter.Purpose {
	case "ALL", PurposeTopup, PurposeShippingFee:
	default:
		return ListPaymentAnomaliesResponse{}, fmt.Errorf("%w: unsupported purpose filter", ErrInvalidResolutionInput)
	}
	filter.Keyword = strings.TrimSpace(filter.Keyword)
	if filter.Limit <= 0 || filter.Limit > MaxTopupListLimit {
		filter.Limit = DefaultTopupListLimit
	}

	nowUTC := s.clock().UTC()
	items, summary, err := s.repo.ListAdminPaymentAnomalies(ctx, filter, nowUTC)
	if err != nil {
		return ListPaymentAnomaliesResponse{}, err
	}
	var nextCursor string
	if len(items) == filter.Limit {
		nextCursor = items[len(items)-1].Attempt.ID.String()
	}
	return ListPaymentAnomaliesResponse{
		Summary:    summary,
		Items:      items,
		NextCursor: nextCursor,
	}, nil
}

// QueryPayinFromProvider performs an explicit one-shot Zone 2 -> Zone 3 (:18712) S2S provider query
// for an admin operator investigating a disputed or stuck payment attempt.
func (s *Service) QueryPayinFromProvider(ctx context.Context, attemptID idgen.ID, canAccessSite func(string) bool) (ProviderQuerySnapshotResult, error) {
	att, err := s.repo.FindAttemptByID(ctx, attemptID)
	if err != nil {
		return ProviderQuerySnapshotResult{}, err
	}
	if canAccessSite != nil && !canAccessSite(att.SiteCode) {
		return ProviderQuerySnapshotResult{}, ErrSiteUnavailable
	}
	qc, ok := s.hub.(PayinQueryClient)
	if !ok || qc == nil {
		return ProviderQuerySnapshotResult{}, ErrProviderQueryUnsupported
	}
	res, err := qc.QueryPayin(ctx, att.AttemptNo)
	if err != nil {
		return ProviderQuerySnapshotResult{}, fmt.Errorf("%w: %v", ErrProviderUnavailable, err)
	}
	return ProviderQuerySnapshotResult{
		AttemptID:      att.ID,
		AttemptNo:      att.AttemptNo,
		SiteCode:       att.SiteCode,
		LocalStatus:    att.Status,
		ProviderResult: res,
		QueriedAtUTC:   s.clock().UTC(),
	}, nil
}

func (s *Service) ResolvePaymentAnomaly(ctx context.Context, in ResolvePaymentAnomalyInput, canAccessSite func(string) bool) (PaymentAnomalyResolution, error) {
	action := strings.ToUpper(strings.TrimSpace(in.ResolutionAction))
	switch action {
	case ResolutionActionManualRefund, ResolutionActionFalseAlarm, ResolutionActionDispute:
	default:
		return PaymentAnomalyResolution{}, fmt.Errorf("%w: resolution_action must be MANUAL_REFUND_COMPLETED, FALSE_ALARM_CLOSED, or DISPUTE_WRITEOFF", ErrInvalidResolutionInput)
	}
	note := strings.TrimSpace(in.ResolutionNote)
	noteRunes := utf8.RuneCountInString(note)
	if noteRunes < 5 || noteRunes > 500 {
		return PaymentAnomalyResolution{}, fmt.Errorf("%w: resolution_note must be 5~500 characters", ErrInvalidResolutionInput)
	}
	txRef := strings.TrimSpace(in.RefundTxRef)
	if len(txRef) > 128 {
		return PaymentAnomalyResolution{}, fmt.Errorf("%w: refund_tx_ref exceeds 128 chars", ErrInvalidResolutionInput)
	}
	refundCur := strings.ToUpper(strings.TrimSpace(in.RefundCurrency))
	if action == ResolutionActionManualRefund {
		if txRef == "" {
			return PaymentAnomalyResolution{}, fmt.Errorf("%w: refund_tx_ref is required when resolution_action is MANUAL_REFUND_COMPLETED", ErrInvalidResolutionInput)
		}
		if in.RefundAmountMinor <= 0 {
			return PaymentAnomalyResolution{}, fmt.Errorf("%w: refund_amount_minor must be > 0 when resolution_action is MANUAL_REFUND_COMPLETED", ErrInvalidResolutionInput)
		}
	} else {
		if in.RefundAmountMinor < 0 {
			return PaymentAnomalyResolution{}, fmt.Errorf("%w: refund_amount_minor must be >= 0", ErrInvalidResolutionInput)
		}
	}

	if len(in.ProviderQuerySnapshotJSON) > 0 {
		if !json.Valid(in.ProviderQuerySnapshotJSON) || len(in.ProviderQuerySnapshotJSON) > 8192 {
			return PaymentAnomalyResolution{}, fmt.Errorf("%w: invalid provider_query_snapshot_json", ErrInvalidResolutionInput)
		}
	}

	att, err := s.repo.FindAttemptByID(ctx, in.AttemptID)
	if err != nil {
		return PaymentAnomalyResolution{}, err
	}
	if canAccessSite != nil && !canAccessSite(att.SiteCode) {
		return PaymentAnomalyResolution{}, ErrSiteUnavailable
	}
	if !isResolvableAnomalyStatus(att.Status) {
		return PaymentAnomalyResolution{}, ErrAttemptNotAnomalous
	}

	if action == ResolutionActionManualRefund {
		if refundCur == "" {
			refundCur = att.WireCurrency
		}
		if !strings.EqualFold(refundCur, att.WireCurrency) {
			return PaymentAnomalyResolution{}, fmt.Errorf("%w: refund_currency (%s) must match wire_currency (%s)", ErrInvalidResolutionInput, refundCur, att.WireCurrency)
		}
	} else if refundCur != "" && len(refundCur) != 3 {
		return PaymentAnomalyResolution{}, fmt.Errorf("%w: refund_currency must be 3-letter ISO code", ErrInvalidResolutionInput)
	}

	resID, err := s.idGen.NextID()
	if err != nil {
		return PaymentAnomalyResolution{}, err
	}
	nowUTC := s.clock().UTC()
	rec := PaymentAnomalyResolution{
		ID:                        resID,
		PaymentAttemptID:          att.ID,
		AttemptNo:                 att.AttemptNo,
		SiteCode:                  att.SiteCode,
		AnomalyStatusSnapshot:     att.Status,
		ResolutionAction:          action,
		RefundTxRef:               txRef,
		RefundCurrency:            refundCur,
		RefundAmountMinor:         in.RefundAmountMinor,
		ResolutionNote:            note,
		ProviderQuerySnapshotJSON: in.ProviderQuerySnapshotJSON,
		ResolvedByOperatorID:      in.OperatorID,
		ResolvedByActor:           in.Actor,
		ResolvedAt:                nowUTC,
	}
	return s.repo.CreatePaymentAnomalyResolutionTx(ctx, rec)
}

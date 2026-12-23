package cashout

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	StreamPayoutCallbacks = "LUCKPLAY_PAYOUT_CALLBACKS"
	SubjectPayoutCallback = "payout.callback.v1"
	DurablePayoutConsumer = "CORE_PAYOUT_PULL_V1"
	ProviderMockPayout    = "MOCK_PAYOUT"

	MaxActiveAccountsPerRail = 5
	DefaultPageLimit         = 20
	MaxPageLimit             = 100
)

var (
	ErrInvalidInput               = errors.New("cashout: invalid input")
	ErrSiteUnavailable            = errors.New("cashout: site is disabled or unavailable")
	ErrCashoutClosed              = errors.New("cashout: cashout policy or channel not configured (T0-6)")
	ErrFXUnavailable              = errors.New("cashout: active FX rate not configured")
	ErrAccountFrozen              = errors.New("cashout: player account is frozen")
	ErrFirstDepositRequired       = errors.New("cashout: first deposit unlock required before cashout")
	ErrFreeLockedDenied           = errors.New("cashout: un-unlocked FREE_LOCKED item cannot be cashed out")
	ErrKillSwitchTripped          = errors.New("cashout: CASH_BUYBACK or GLOBAL_WRITE kill switch tripped")
	ErrReconcileOnlyFreeze        = errors.New("cashout: site is in RECONCILE_ONLY freeze")
	ErrSolvencyGuardHold          = errors.New("cashout: site or rail cash cover below 110% (503 SOLVENCY_GUARD_HOLD)")
	ErrAccountLimitReached        = errors.New("cashout: maximum 5 active payout accounts per rail reached")
	ErrDuplicateDestAccount       = errors.New("cashout: destination account already bound to another player")
	ErrAccountNotFound            = errors.New("cashout: payout account not found")
	ErrAccountInflight            = errors.New("cashout: cannot disable payout account with inflight payout leg")
	ErrAccountChannelDisabled     = errors.New("cashout: payout account channel is currently disabled")
	ErrPrimaryRailInflight        = errors.New("cashout: primary rail has inflight settlement blocking overflow (409 PRIMARY_RAIL_SETTLEMENT_INFLIGHT)")
	ErrSplitUnsatisfiable         = errors.New("cashout: cashout split violates minimum/maximum payout or net <= 0 (422 CASHOUT_SPLIT_UNSATISFIABLE)")
	ErrQuoteNotFound              = errors.New("cashout: quote not found")
	ErrQuoteExpired               = errors.New("cashout: quote expired or already consumed")
	ErrQuoteStale                 = errors.New("cashout: quote stale due to FX, policy, item, or watermark change (409 CASHOUT_QUOTE_STALE)")
	ErrAmountMismatch             = errors.New("cashout: expected amount does not match authoritative server recalculation (409 CASHOUT_AMOUNT_MISMATCH)")
	ErrIdempotencyConflict        = errors.New("cashout: idempotency key already used with different parameters")
	ErrItemUnavailable            = errors.New("cashout: one or more vault items are not owned or not in KEPT state")
	ErrOrderNotFound              = errors.New("cashout: buyback order not found")
	ErrLegNotFound                = errors.New("cashout: payout leg not found")
	ErrOrderIrreversible          = errors.New("cashout: order already dispatched (first_dispatched_at IS NOT NULL); reject/cancel permanently forbidden")
	ErrInvalidOrderTransition     = errors.New("cashout: invalid order or leg state transition")
	ErrDistinctCoSignerRequired   = errors.New("cashout: 2/2 co-sign requires two distinct operators")
	ErrChangeDestNotAllowed       = errors.New("cashout: leg must be FAILED_CONFIRMED and principal leg cannot switch rails")
	ErrChangeDestUserConfirmFirst = errors.New("cashout: user must confirm new destination, fee, and net payout before 2/2 approval")
	ErrUnknownLegOnlyReconcile    = errors.New("cashout: UNKNOWN leg cannot be redispatched; reconcile original attempt instead")
	ErrHubDispatchFailed          = errors.New("cashout: external hub payout dispatch failed")
)

type ApprovalTier string

const (
	TierAuto         ApprovalTier = "AUTO"
	TierSingle1Of1   ApprovalTier = "SINGLE_1_OF_1"
	TierDual2Of2     ApprovalTier = "DUAL_2_OF_2"
	TierHold         ApprovalTier = "HOLD"
)

type OrderStatus string

const (
	OrderPendingApproval OrderStatus = "PENDING_APPROVAL"
	OrderPending2ndSign  OrderStatus = "PENDING_2ND_SIGN"
	OrderOnHold          OrderStatus = "ON_HOLD"
	OrderSettling        OrderStatus = "CASHOUT_SETTLING"
	OrderCompleted       OrderStatus = "COMPLETED"
	OrderRejected        OrderStatus = "REJECTED"
	OrderCancelled       OrderStatus = "CANCELLED"
)

type LegStatus string

const (
	LegPendingApproval           LegStatus = "PENDING_APPROVAL"
	LegReadyDispatch             LegStatus = "READY_DISPATCH"
	LegDispatching               LegStatus = "DISPATCHING"
	LegUnknown                   LegStatus = "UNKNOWN"
	LegFailedConfirmed           LegStatus = "FAILED_CONFIRMED"
	LegChangeDestPendingApproval LegStatus = "CHANGE_DEST_PENDING_APPROVAL"
	LegCompleted                 LegStatus = "COMPLETED"
	LegCancelled                 LegStatus = "CANCELLED"
)

type AttemptStatus string

const (
	AttemptInitiated       AttemptStatus = "INITIATED"
	AttemptDispatched      AttemptStatus = "DISPATCHED"
	AttemptUnknown         AttemptStatus = "UNKNOWN"
	AttemptSucceeded       AttemptStatus = "SUCCEEDED"
	AttemptFailedConfirmed AttemptStatus = "FAILED_CONFIRMED"
)

type PrincipalRail string

const (
	PrincipalFiat       PrincipalRail = "FIAT"
	PrincipalCryptoUSDT PrincipalRail = "CRYPTO_USDT"
	PrincipalOverflow   PrincipalRail = "OVERFLOW"
)

// SiteContext carries active site currency metadata.
type SiteContext struct {
	SiteCode        string
	Currency        string
	DisplaySymbol   string
	DisplayDecimals uint8
	IANATimezone    string
}

// FXSnapshot carries authoritative FX rates and channel fees from cnf_fx_rate_versions.
type FXSnapshot struct {
	ID                   idgen.ID
	Version              uint64
	BuyRateMicro         int64
	SellRateMicro        int64
	FiatPayoutFeeMinor   int64
	USDTTRC20FeeMicroUSD int64
	USDTBEP20FeeMicroUSD int64
}

// ConfigProvider supplies active site config, CASHOUT policy, and FX rate (fail-closed T0-6).
type ConfigProvider interface {
	GetActiveSite(ctx context.Context, siteCode string) (SiteContext, error)
	GetActiveCashoutPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (siteconfig.CashoutPolicyConfig, uint64, bool, error)
	GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (FXSnapshot, bool, error)
}

// AuditRecorder persists admin operations to sys_audit_logs.
type AuditRecorder interface {
	RecordAudit(ctx context.Context, op adminauth.Operator, siteCode, action, resourceType, resourceID, requestID string, before, after any) error
}

// MediaURLResolver expands perm/... relative keys into public URLs.
type MediaURLResolver interface {
	ResolvePublicURL(storageKey string) string
}

// HubDispatchRequest is sent over lock-free one-way S2S (:18712) to external-hub.
type HubDispatchRequest struct {
	ProviderRequestNo string `json:"provider_request_no"`
	OrderNo           string `json:"order_no"`
	LegNo             string `json:"leg_no"`
	SiteCode          string `json:"site_code"`
	Rail              string `json:"rail"`
	ChannelCode       string `json:"channel_code"`
	Network           string `json:"network,omitempty"`
	MaskedLabel       string `json:"masked_label"`
	DestHMAC          string `json:"dest_hmac"`
	ProviderTokenRef  string `json:"provider_token_ref"`
	WireCurrency      string `json:"wire_currency"`
	WireAmountMinor   int64  `json:"wire_amount_minor"`
}

// HubDispatchResponse is returned by external-hub :18712 on dispatch acceptance.
type HubDispatchResponse struct {
	ProviderCode      string `json:"provider_code"`
	ProviderRequestNo string `json:"provider_request_no"`
	ProviderTxID      string `json:"provider_tx_id,omitempty"`
	Status            string `json:"status"` // DISPATCHED | SUCCEEDED | FAILED_CONFIRMED | UNKNOWN
	FailureCode       string `json:"failure_code,omitempty"`
	FailureReason     string `json:"failure_reason,omitempty"`
	ConsoleURL        string `json:"console_url,omitempty"`
}

// HubQueryResponse is returned by external-hub :18712 on authoritative original-attempt query.
type HubQueryResponse struct {
	ProviderCode      string `json:"provider_code"`
	ProviderRequestNo string `json:"provider_request_no"`
	ProviderTxID      string `json:"provider_tx_id,omitempty"`
	Status            string `json:"status"` // DISPATCHED | UNKNOWN | SUCCEEDED | FAILED_CONFIRMED
	WireCurrency      string `json:"wire_currency"`
	WireAmountMinor   int64  `json:"wire_amount_minor"`
	FailureCode       string `json:"failure_code,omitempty"`
	FailureReason     string `json:"failure_reason,omitempty"`
	FinalizedAtUTC    string `json:"finalized_at_utc,omitempty"`
}

// PayoutCallbackMessage is pulled from Zone 3 NATS JetStream (LUCKPLAY_PAYOUT_CALLBACKS / payout.callback.v1).
type PayoutCallbackMessage struct {
	EventID           string `json:"event_id"`
	ProviderCode      string `json:"provider_code"`
	ProviderRequestNo string `json:"provider_request_no"`
	ProviderTxID      string `json:"provider_tx_id,omitempty"`
	SiteCode          string `json:"site_code"`
	Rail              string `json:"rail"`
	ChannelCode       string `json:"channel_code"`
	WireCurrency      string `json:"wire_currency"`
	WireAmountMinor   int64  `json:"wire_amount_minor"`
	Status            string `json:"status"` // SUCCEEDED | FAILED_CONFIRMED | UNKNOWN
	FailureCode       string `json:"failure_code,omitempty"`
	FailureReason     string `json:"failure_reason,omitempty"`
	FinalizedAtUTC    string `json:"finalized_at_utc,omitempty"`
	PublishedAtUTC    string `json:"published_at_utc"`
}

// PayoutHubClient abstracts one-way S2S calls to Zone 3 external-hub :18712.
type PayoutHubClient interface {
	DispatchPayout(ctx context.Context, req HubDispatchRequest) (HubDispatchResponse, error)
	QueryPayout(ctx context.Context, providerRequestNo string) (HubQueryResponse, error)
}

// PayoutAccount models a zero-PII player payout destination (bd_user_payout_accounts).
type PayoutAccount struct {
	ID               idgen.ID    `json:"id"`
	SiteCode         string      `json:"site_code"`
	UserID           idgen.ID    `json:"user_id"`
	Rail             ledger.Rail `json:"rail"`
	ChannelCode      string      `json:"channel_code"`
	BankCode         string      `json:"bank_code,omitempty"`
	Network          string      `json:"network,omitempty"`
	MaskedLabel      string      `json:"masked_label"`
	DestHMAC         string      `json:"dest_hmac"`
	ProviderTokenRef string      `json:"-"` // never exposed in player/admin HTTP DTOs
	IsDefault        bool        `json:"is_default"`
	Status           string      `json:"status"`
	Version          uint64      `json:"version"`
	CreatedAt        time.Time   `json:"created_at"`
	UpdatedAt        time.Time   `json:"updated_at"`
}

// BindPayoutAccountRequest is submitted by a player to bind a bank/wallet/USDT payout account.
// Plaintext AccountNumber / WalletAddress is normalized, HMAC'd, masked, and encrypted into provider_token_ref immediately;
// plaintext is NEVER stored in Zone 2 DB or logs (T0-6).
type BindPayoutAccountRequest struct {
	Rail          string `json:"rail"`           // FIAT | CRYPTO_USDT
	ChannelCode   string `json:"channel_code"`   // e.g. TH_PROMPTPAY, TH_BANK, USDT_TRC20, USDT_BEP20
	BankCode      string `json:"bank_code"`      // required for FIAT (e.g. KBANK, SCB, PROMPTPAY)
	Network       string `json:"network"`        // required for CRYPTO_USDT (TRC20 | BEP20)
	AccountTarget string `json:"account_target"` // bank account / promptpay ID / USDT address (never stored in plaintext)
	SetDefault    bool   `json:"set_default"`
}

// QuoteLegPlan is one calculated payout leg returned in a cashout quote and frozen in quote payload.
type QuoteLegPlan struct {
	LegSeq                   int           `json:"leg_seq"`
	Rail                     ledger.Rail   `json:"rail"`
	PrincipalRail            PrincipalRail `json:"principal_rail"`
	WatermarkReserveMinor    int64         `json:"watermark_reserve_minor"`
	WatermarkReserveMicroUSD int64         `json:"watermark_reserve_micro_usd"`
	PayoutAccountID          idgen.ID      `json:"payout_account_id"`
	ChannelCode              string        `json:"channel_code"`
	Network                  string        `json:"network,omitempty"`
	MaskedLabel              string        `json:"masked_label"`
	DestHMAC                 string        `json:"dest_hmac"`
	ProviderTokenRef         string        `json:"-"`
	GrossMinor               int64         `json:"gross_minor"`
	GrossMicroUSD            int64         `json:"gross_micro_usd"`
	FeeMinor                 int64         `json:"fee_minor"`
	NetMinor                 int64         `json:"net_minor"`
	WireCurrency             string        `json:"wire_currency"`
	WireAmountMinor          int64         `json:"wire_amount_minor"`
	Dest24hUsedMicroUSD      int64         `json:"dest_24h_used_micro_usd"`
}

// QuoteRequest is the input for POST /api/v1/cashout/quote (no client amounts trusted).
type QuoteRequest struct {
	VaultItemIDs      []idgen.ID `json:"vault_item_ids"`
	PrimaryAccountID  idgen.ID   `json:"primary_account_id,omitempty"`  // optional explicit account for primary rail
	OverflowAccountID idgen.ID   `json:"overflow_account_id,omitempty"` // desired account for overflow / single rail
}

// QuotePayloadSnapshot is stored inside br_cashout_quotes.payload_json (zero PII).
type QuotePayloadSnapshot struct {
	VaultItemIDs         []idgen.ID     `json:"vault_item_ids"`
	PrimaryRail          string         `json:"primary_rail"`
	PrimaryAccountID     idgen.ID       `json:"primary_account_id,omitempty"`
	OverflowAccountID    idgen.ID       `json:"overflow_account_id,omitempty"`
	FXRateVersion        uint64         `json:"fx_rate_version"`
	SellRateMicro        int64          `json:"sell_rate_micro"`
	FiatPayoutFeeMinor   int64          `json:"fiat_payout_fee_minor"`
	USDTTRC20FeeMicroUSD int64          `json:"usdt_trc20_fee_micro_usd"`
	USDTBEP20FeeMicroUSD int64          `json:"usdt_bep20_fee_micro_usd"`
	Legs                 []QuoteLegPlan `json:"legs"`
}

// CashoutQuoteResponse is returned to Web for player review before confirmation.
type CashoutQuoteResponse struct {
	QuoteID                idgen.ID       `json:"quote_id"`
	QuoteDigest            string         `json:"quote_digest"`
	SiteCode               string         `json:"site_code"`
	Currency               string         `json:"currency"`
	DisplaySymbol          string         `json:"display_symbol"`
	DisplayDecimals        uint8          `json:"display_decimals"`
	FXRateSnapshotID       idgen.ID       `json:"fx_rate_snapshot_id"`
	FXRateVersion          uint64         `json:"fx_rate_version"`
	PolicyVersion          uint64         `json:"policy_version"`
	ItemCount              int            `json:"item_count"`
	VaultItemIDs           []idgen.ID     `json:"vault_item_ids"`
	GrossMinor             int64          `json:"gross_minor"`
	GrossMicroUSD          int64          `json:"gross_micro_usd"`
	TotalFeeMinor          int64          `json:"total_fee_minor"`
	TotalNetMinor          int64          `json:"total_net_minor"`
	Legs                   []QuoteLegPlan `json:"legs"`
	User24hUsedMicroUSD    int64          `json:"user_24h_used_micro_usd"`
	EstimatedApprovalTier  ApprovalTier   `json:"estimated_approval_tier"`
	ExpiresAt              time.Time      `json:"expires_at"`
}

// CreateOrderRequest is submitted by Web to POST /api/v1/cashout/orders.
// Expected amounts enable strict server-side tamper/slippage verification against live DB recalculation.
type CreateOrderRequest struct {
	QuoteID               idgen.ID `json:"quote_id"`
	QuoteDigest           string   `json:"quote_digest"`
	ExpectedGrossMinor    *int64   `json:"expected_gross_minor,omitempty"`
	ExpectedTotalFeeMinor *int64   `json:"expected_total_fee_minor,omitempty"`
	ExpectedTotalNetMinor *int64   `json:"expected_total_net_minor,omitempty"`
}

type BuybackOrderItem struct {
	ID                   idgen.ID  `json:"id"`
	OrderID              idgen.ID  `json:"order_id"`
	VaultItemID          idgen.ID  `json:"vault_item_id"`
	VaultItemNo          string    `json:"vault_item_no"`
	SKUCode              string    `json:"sku_code"`
	SKUName              string    `json:"sku_name"`
	FrontImageURL        string    `json:"front_image_url"`
	TierCode             string    `json:"tier_code"`
	Currency             string    `json:"currency"`
	FrozenFMVMinor       int64     `json:"frozen_fmv_minor"`
	CashoutGrossMinor    int64     `json:"cashout_gross_minor"`
	CashoutGrossMicroUSD int64     `json:"cashout_gross_micro_usd"`
	IsActive             bool      `json:"is_active"`
	CreatedAt            time.Time `json:"created_at"`
}

type PayoutAttempt struct {
	ID                idgen.ID      `json:"id"`
	LegID             idgen.ID      `json:"leg_id"`
	OrderID           idgen.ID      `json:"order_id"`
	SiteCode          string        `json:"site_code"`
	AttemptSeq        int           `json:"attempt_seq"`
	ProviderCode      string        `json:"provider_code"`
	ProviderRequestNo string        `json:"provider_request_no"`
	ProviderTxID      string        `json:"provider_tx_id,omitempty"`
	Rail              ledger.Rail   `json:"rail"`
	ChannelCode       string        `json:"channel_code"`
	Network           string        `json:"network,omitempty"`
	DestHMAC          string        `json:"dest_hmac"`
	WireCurrency      string        `json:"wire_currency"`
	WireAmountMinor   int64         `json:"wire_amount_minor"`
	Status            AttemptStatus `json:"status"`
	FailureCode       string        `json:"failure_code,omitempty"`
	FailureReason     string        `json:"failure_reason,omitempty"`
	DispatchedAt      *time.Time    `json:"dispatched_at,omitempty"`
	FinalizedAt       *time.Time    `json:"finalized_at,omitempty"`
	CreatedAt         time.Time     `json:"created_at"`
}

type PayoutLeg struct {
	ID                       idgen.ID        `json:"id"`
	LegNo                    string          `json:"leg_no"`
	OrderID                  idgen.ID        `json:"order_id"`
	SiteCode                 string          `json:"site_code"`
	UserID                   idgen.ID        `json:"user_id"`
	LegSeq                   int             `json:"leg_seq"`
	Rail                     ledger.Rail     `json:"rail"`
	PrincipalRail            PrincipalRail   `json:"principal_rail"`
	WatermarkReserveMinor    int64           `json:"watermark_reserve_minor"`
	WatermarkReserveMicroUSD int64           `json:"watermark_reserve_micro_usd"`
	PayoutAccountID          idgen.ID        `json:"payout_account_id"`
	ChannelCode              string          `json:"channel_code"`
	Network                  string          `json:"network,omitempty"`
	MaskedLabel              string          `json:"masked_label"`
	DestHMAC                 string          `json:"dest_hmac"`
	ProviderTokenRef         string          `json:"-"`
	GrossMinor               int64           `json:"gross_minor"`
	GrossMicroUSD            int64           `json:"gross_micro_usd"`
	FeeMinor                 int64           `json:"fee_minor"`
	NetMinor                 int64           `json:"net_minor"`
	WireCurrency             string          `json:"wire_currency"`
	WireAmountMinor          int64           `json:"wire_amount_minor"`
	Status                   LegStatus       `json:"status"`
	AttemptCount             int             `json:"attempt_count"`
	LatestAttemptID          *idgen.ID       `json:"latest_attempt_id,omitempty"`
	PendingNewAccountID      *idgen.ID       `json:"pending_new_account_id,omitempty"`
	PendingNewFeeMinor       *int64          `json:"pending_new_fee_minor,omitempty"`
	PendingNewNetMinor       *int64          `json:"pending_new_net_minor,omitempty"`
	PendingNewWireCurrency   string          `json:"pending_new_wire_currency,omitempty"`
	PendingNewWireAmount     *int64          `json:"pending_new_wire_amount,omitempty"`
	PendingChangeDigest      string          `json:"pending_change_digest,omitempty"`
	PendingUserConfirmedAt   *time.Time      `json:"pending_user_confirmed_at,omitempty"`
	PendingChangeApprovalID  *idgen.ID       `json:"pending_change_approval_id,omitempty"`
	SettledAt                *time.Time      `json:"settled_at,omitempty"`
	LastFailureReason        string          `json:"last_failure_reason,omitempty"`
	Version                  uint64          `json:"version"`
	Attempts                 []PayoutAttempt `json:"attempts,omitempty"`
}

type BuybackOrder struct {
	ID                idgen.ID           `json:"id"`
	OrderNo           string             `json:"order_no"`
	SiteCode          string             `json:"site_code"`
	UserID            idgen.ID           `json:"user_id"`
	UserPublicUID     string             `json:"user_public_uid,omitempty"`
	QuoteID           *idgen.ID          `json:"quote_id,omitempty"`
	FXRateSnapshotID  idgen.ID           `json:"fx_rate_snapshot_id"`
	PolicyVersion     uint64             `json:"policy_version"`
	Currency          string             `json:"currency"`
	ItemCount         int                `json:"item_count"`
	GrossMinor        int64              `json:"gross_minor"`
	GrossMicroUSD     int64              `json:"gross_micro_usd"`
	TotalFeeMinor     int64              `json:"total_fee_minor"`
	TotalNetMinor     int64              `json:"total_net_minor"`
	LegCount          int                `json:"leg_count"`
	ApprovalTier      ApprovalTier       `json:"approval_tier"`
	RiskFlags         []string           `json:"risk_flags"`
	Status            OrderStatus        `json:"status"`
	ApprovalID        *idgen.ID          `json:"approval_id,omitempty"`
	FirstApprovedBy   *idgen.ID          `json:"first_approved_by,omitempty"`
	FirstApprovedAt   *time.Time         `json:"first_approved_at,omitempty"`
	SecondApprovedBy  *idgen.ID          `json:"second_approved_by,omitempty"`
	SecondApprovedAt  *time.Time         `json:"second_approved_at,omitempty"`
	DecisionReason    string             `json:"decision_reason,omitempty"`
	FirstDispatchedAt *time.Time         `json:"first_dispatched_at,omitempty"`
	CompletedAt       *time.Time         `json:"completed_at,omitempty"`
	CanCancel         bool               `json:"can_cancel"`
	Version           uint64             `json:"version"`
	CreatedAt         time.Time          `json:"created_at"`
	UpdatedAt         time.Time          `json:"updated_at"`
	Items             []BuybackOrderItem `json:"items,omitempty"`
	Legs              []PayoutLeg        `json:"legs,omitempty"`
}

type CashoutOrderListResponse struct {
	Items      []BuybackOrder `json:"items"`
	NextCursor string         `json:"next_cursor,omitempty"`
	HasMore    bool           `json:"has_more"`
}

// ConfirmChangeDestRequest is submitted by the player after a leg reaches FAILED_CONFIRMED.
type ConfirmChangeDestRequest struct {
	NewAccountID        idgen.ID `json:"new_account_id"`
	ExpectedNewFeeMinor *int64   `json:"expected_new_fee_minor,omitempty"`
	ExpectedNewNetMinor *int64   `json:"expected_new_net_minor,omitempty"`
}

// ChangeDestQuotePreview is returned after user confirmation (or preview) showing new fee/net/digest.
type ChangeDestQuotePreview struct {
	LegID              idgen.ID `json:"leg_id"`
	OrderID            idgen.ID `json:"order_id"`
	NewAccountID       idgen.ID `json:"new_account_id"`
	NewChannelCode     string   `json:"new_channel_code"`
	NewMaskedLabel     string   `json:"new_masked_label"`
	NewFeeMinor        int64    `json:"new_fee_minor"`
	NewNetMinor        int64    `json:"new_net_minor"`
	NewWireCurrency    string   `json:"new_wire_currency"`
	NewWireAmountMinor int64    `json:"new_wire_amount_minor"`
	ChangeDigest       string   `json:"change_digest"`
}

type AdminDecisionRequest struct {
	Reason string `json:"reason"`
}

// UserRiskDossier is a strictly zero-PII risk summary for admin review drawers (T0-6).
type UserRiskDossier struct {
	UserID                idgen.ID        `json:"user_id"`
	PublicUID             string          `json:"public_uid"`
	SiteCode              string          `json:"site_code"`
	HomeCurrency          string          `json:"home_currency"`
	AccountMode           string          `json:"account_mode"`
	IsFrozen              bool            `json:"is_frozen"`
	FirstDepositCompleted bool            `json:"first_deposit_completed"`
	ActivePrimaryRail     string          `json:"active_primary_rail"`
	FirstDepositRail      string          `json:"first_deposit_rail"`
	CreatedAt             time.Time       `json:"created_at"`
	FiatWatermark         RailWatermarkDTO `json:"fiat_watermark"`
	USDTWatermark         RailWatermarkDTO `json:"usdt_watermark"`
	User24hCashoutMicro   int64           `json:"user_24h_cashout_micro_usd"`
	TotalTopupMinor       int64           `json:"total_topup_minor"`
	TotalDrawCount        int64           `json:"total_draw_count"`
	TotalSellbackMinor    int64           `json:"total_sellback_minor"`
	TotalCashoutMinor     int64           `json:"total_cashout_minor"`
	ActiveVaultItemCount  int64           `json:"active_vault_item_count"`
	PayoutAccounts        []PayoutAccount `json:"payout_accounts"`
}

type RailWatermarkDTO struct {
	CoolingMinor             int64 `json:"cooling_minor"`
	SettledRemainingMinor    int64 `json:"settled_remaining_minor"`
	SettledRemainingMicroUSD int64 `json:"settled_remaining_micro_usd"`
	InflightReservedMinor    int64 `json:"inflight_reserved_minor"`
	InflightReservedMicroUSD int64 `json:"inflight_reserved_micro_usd"`
	ChargebackDeficitMinor   int64 `json:"chargeback_deficit_minor"`
}

// StoredQuote represents a row in br_cashout_quotes.
type StoredQuote struct {
	ID               idgen.ID
	SiteCode         string
	UserID           idgen.ID
	Currency         string
	FXRateSnapshotID idgen.ID
	PolicyVersion    uint64
	ItemCount        int
	GrossMinor       int64
	GrossMicroUSD    int64
	TotalFeeMinor    int64
	TotalNetMinor    int64
	LegCount         int
	QuoteDigest      string
	PayloadJSON      json.RawMessage
	Status           string
	ExpiresAt        time.Time
	ConsumedOrderID  *idgen.ID
}

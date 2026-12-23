package fulfillment

import (
	"errors"
	"time"

	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/shipping"
	"luckplay-core-server/internal/platform/idgen"
)

type TaskStatus string

const (
	TaskToBuy                TaskStatus = "TO_BUY"
	TaskBought               TaskStatus = "BOUGHT"
	TaskArrivedVerified      TaskStatus = "ARRIVED_VERIFIED"
	TaskShortagePending      TaskStatus = "SHORTAGE_PENDING_CHOICE"
	TaskShortageReplaced     TaskStatus = "SHORTAGE_REPLACED"
	TaskShortageClosed       TaskStatus = "SHORTAGE_CLOSED"
)

type CompChoice string

const (
	ChoicePending     CompChoice = "PENDING"
	ChoiceReplacement CompChoice = "REPLACEMENT"
	ChoiceCredit      CompChoice = "CREDIT"
	ChoiceCash        CompChoice = "CASH"
)

type CompStatus string

const (
	CompAwaitingChoice       CompStatus = "AWAITING_CHOICE"
	CompReplacementConfirmed CompStatus = "REPLACEMENT_CONFIRMED"
	CompCreditSettled        CompStatus = "CREDIT_SETTLED"
	CompCashPayoutPending    CompStatus = "CASH_PAYOUT_PENDING"
	CompPaid                 CompStatus = "PAID"
	CompCancelled            CompStatus = "CANCELLED"
)

var (
	ErrInvalidInput          = errors.New("fulfillment: invalid input")
	ErrTaskNotFound          = errors.New("fulfillment: procurement task not found")
	ErrParcelNotFound        = errors.New("fulfillment: parcel not found")
	ErrPayableNotFound       = errors.New("fulfillment: compensation payable not found")
	ErrInvalidTransition     = errors.New("fulfillment: invalid state transition")
	ErrBudgetExceeded        = errors.New("fulfillment: actual purchase cost exceeds approved budget")
	ErrCertNoRequired        = errors.New("fulfillment: graded card arrival requires 6..20 char cert_no")
	ErrDuplicateCertNo       = errors.New("fulfillment: verified_cert_no already exists in warehouse lots or procurement tasks")
	ErrParcelNotReadyToShip  = errors.New("fulfillment: parcel still has unarrived or unresolved items")
	ErrLogisticsUnavailable  = errors.New("fulfillment: blind-3pl logistics terminal (:8444) unavailable")
	ErrPayoutAccountRequired = errors.New("fulfillment: active local FIAT payout account is required for cash compensation")
	ErrAccountFrozen         = errors.New("fulfillment: player account is frozen")
	ErrReconcileOnlyFreeze   = errors.New("fulfillment: site is in RECONCILE_ONLY freeze")
	ErrSolvencyGuardHold     = solvency.ErrSolvencyGuardHold
	ErrSolvencyInvariant     = errors.New("fulfillment: solvency conservation invariant violated")
	ErrFXRateUnavailable     = errors.New("fulfillment: active fx rate version is unavailable")
	ErrSiteUnavailable       = errors.New("fulfillment: site unavailable")
	ErrIdempotencyRequired   = errors.New("fulfillment: Idempotency-Key header is required")
)

type ProcurementTask struct {
	ID                  idgen.ID   `json:"id"`
	TaskNo              string     `json:"task_no"`
	ParcelID            idgen.ID   `json:"parcel_id"`
	ParcelRef           string     `json:"parcel_ref"`
	ParcelItemID        idgen.ID   `json:"parcel_item_id"`
	VaultItemID         idgen.ID   `json:"vault_item_id"`
	UserID              idgen.ID   `json:"user_id"`
	UserPublicUID       string     `json:"user_public_uid"`
	SKUID               idgen.ID   `json:"sku_id"`
	SKUCode             string     `json:"sku_code"`
	SKUName             string     `json:"sku_name"`
	SKUType             string     `json:"sku_type"`
	SiteCode            string     `json:"site_code"`
	WarehouseID         idgen.ID   `json:"warehouse_id"`
	BudgetCurrency      string     `json:"budget_currency"`
	MaxBudgetMinor      int64      `json:"max_budget_minor"`
	LiveFMVMinor        int64      `json:"live_fmv_minor"`
	ActualPurchaseMinor *int64     `json:"actual_purchase_minor,omitempty"`
	VerifiedCertNo      string     `json:"verified_cert_no,omitempty"`
	SLADeadlineAt       time.Time  `json:"sla_deadline_at"`
	BoughtAt            *time.Time `json:"bought_at,omitempty"`
	ArrivedAt           *time.Time `json:"arrived_at,omitempty"`
	ShortageReason      string     `json:"shortage_reason,omitempty"`
	Status              TaskStatus `json:"status"`
	Version             uint64     `json:"version"`
	CreatedAt           time.Time  `json:"created_at"`
	UpdatedAt           time.Time  `json:"updated_at"`
}

type ConfirmBoughtRequest struct {
	ActualPurchaseMinor int64 `json:"actual_purchase_minor"`
	AllowOverBudget     bool  `json:"allow_over_budget,omitempty"`
}

type ConfirmArrivalRequest struct {
	VerifiedCertNo string `json:"verified_cert_no,omitempty"`
	VerifiedCheck  bool   `json:"verified_check"`
}

type ReportShortageRequest struct {
	Reason string `json:"reason"`
}

type AdminParcelItem struct {
	ID                      idgen.ID                  `json:"id"`
	VaultItemID             idgen.ID                  `json:"vault_item_id"`
	ItemActive              bool                      `json:"item_active"`
	SupplySource            string                    `json:"supply_source"`
	SupplyStatus            shipping.ItemSupplyStatus `json:"supply_status"`
	AllocatedInsuranceMinor int64                     `json:"allocated_insurance_minor"`
	SKUCode                 string                    `json:"sku_code"`
	SKUName                 string                    `json:"sku_name"`
	SKUType                 string                    `json:"sku_type"`
	FrozenFMVMinor          int64                     `json:"frozen_fmv_minor"`
	FrontImageURL           string                    `json:"front_image_url"`
}

// AdminParcelView intentionally exposes ZERO plaintext recipient PII (T0-6).
type AdminParcelView struct {
	ID                      idgen.ID              `json:"id"`
	ParcelRef               string                `json:"parcel_ref"`
	SiteCode                string                `json:"site_code"`
	UserID                  idgen.ID              `json:"user_id"`
	UserPublicUID           string                `json:"user_public_uid"`
	WarehouseID             idgen.ID              `json:"warehouse_id"`
	PostalCode              string                `json:"postal_code"`
	ZoneCode                string                `json:"zone_code"`
	ItemCount               int                   `json:"item_count"`
	SlotUnitsTotal          int                   `json:"slot_units_total"`
	BoxCount                int                   `json:"box_count"`
	PieceCount              int                   `json:"piece_count"`
	Currency                string                `json:"currency"`
	PayableFeeMinor         int64                 `json:"payable_fee_minor"`
	RefundedFreightMinor    int64                 `json:"refunded_freight_minor"`
	RefundedInsuranceMinor  int64                 `json:"refunded_insurance_minor"`
	PaymentKind             string                `json:"payment_kind"`
	ClaimTokenHint          string                `json:"claim_token_hint"`
	ClaimStatus             shipping.ClaimStatus  `json:"claim_status"`
	TrackingNo              string                `json:"tracking_no,omitempty"`
	CarrierCode             string                `json:"carrier_code,omitempty"`
	ActualCarrierCostMinor  int64                 `json:"actual_carrier_cost_minor,omitempty"`
	CarrierCostCurrency     string                `json:"carrier_cost_currency,omitempty"`
	ShippedAt               *time.Time            `json:"shipped_at,omitempty"`
	Status                  shipping.ParcelStatus `json:"status"`
	AllActiveItemsReady     bool                  `json:"all_active_items_ready"`
	PendingProcurementCount int                   `json:"pending_procurement_count"`
	AwaitingShortageChoice  int                   `json:"awaiting_shortage_choice"`
	Items                   []AdminParcelItem     `json:"items"`
	CreatedAt               time.Time             `json:"created_at"`
	UpdatedAt               time.Time             `json:"updated_at"`
}

type RedeemParcelResult struct {
	ParcelRef       string `json:"parcel_ref"`
	ClaimStatus     string `json:"claim_status"`
	LabelPrintID    string `json:"label_print_id"`
	PostalCode      string `json:"postal_code"`
	AlreadyRedeemed bool   `json:"already_redeemed"`
	RedeemedAtUTC   string `json:"redeemed_at_utc"`
}

type ConfirmShippedRequest struct {
	TrackingNo             string `json:"tracking_no"`
	CarrierCode            string `json:"carrier_code"`
	ActualCarrierCostMinor int64  `json:"actual_carrier_cost_minor"`
	CarrierCostCurrency    string `json:"carrier_cost_currency"`
}

type CompensationPayableView struct {
	ID                   idgen.ID   `json:"id"`
	PayableNo            string     `json:"payable_no"`
	ParcelID             idgen.ID   `json:"parcel_id"`
	ParcelRef            string     `json:"parcel_ref"`
	VaultItemID          idgen.ID   `json:"vault_item_id"`
	SKUCode              string     `json:"sku_code"`
	SKUName              string     `json:"sku_name"`
	FrontImageURL        string     `json:"front_image_url"`
	SiteCode             string     `json:"site_code"`
	Currency             string     `json:"currency"`
	FrozenFMVMinor       int64      `json:"frozen_fmv_minor"`
	LiveFMVMinor         int64      `json:"live_fmv_minor"`
	AmountMinor          int64      `json:"amount_minor"`
	FreightRefundMinor   int64      `json:"freight_refund_minor"`
	InsuranceRefundMinor int64      `json:"insurance_refund_minor"`
	VoucherRefundAction  string     `json:"voucher_refund_action"`
	Choice               CompChoice `json:"choice"`
	Status               CompStatus `json:"status"`
	PayoutOrderID        *idgen.ID  `json:"payout_order_id,omitempty"`
	PayoutOrderNo        string     `json:"payout_order_no,omitempty"`
	CreatedAt            time.Time  `json:"created_at"`
	SettledAt            *time.Time `json:"settled_at,omitempty"`
}

type ShortageChoiceRequest struct {
	PayableID       idgen.ID   `json:"payable_id"`
	Choice          CompChoice `json:"choice"` // REPLACEMENT | CREDIT | CASH
	PayoutAccountID *idgen.ID  `json:"payout_account_id,omitempty"`
}

type ShortageChoiceResult struct {
	Payable         CompensationPayableView `json:"payable"`
	ParcelCancelled bool                    `json:"parcel_cancelled"`
	PayoutOrderNo   string                  `json:"payout_order_no,omitempty"`
	CreditedMinor   int64                   `json:"credited_minor,omitempty"`
}

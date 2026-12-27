package mktport

import (
	"context"
	"database/sql"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

// ==================== Topup Anti-Corruption Port (consumed by cashier) ====================

type TopupBenefitQuoteInput struct {
	SiteCode              string
	Currency              string
	UserID                idgen.ID
	CreditAmountMinor     int64
	FirstDepositCompleted bool
	VoucherID             *idgen.ID
	NowUTC                time.Time
}

type TopupBenefitQuote struct {
	WinningSource     string    `json:"winning_source,omitempty"` // FIRST_DEPOSIT | INVITEE_FIRST_DEPOSIT | TOPUP_PERIOD | TOPUP_VOUCHER | ""
	WinningCampaignID string    `json:"winning_campaign_id,omitempty"`
	WinningLabel      string    `json:"winning_label,omitempty"`
	BonusMinor        int64     `json:"bonus_minor"`
	VoucherApplied    bool      `json:"voucher_applied"`
	VoucherID         *idgen.ID `json:"voucher_id,omitempty"`
	ShippingVouchers  int64     `json:"shipping_vouchers,omitempty"`
}

type TopupBenefitSettleInput struct {
	SiteCode              string
	Currency              string
	UserID                idgen.ID
	UserPublicUID         string
	AttemptID             idgen.ID
	AttemptNo             string
	CreditAmountMinor     int64
	FrozenMicroUSD        int64
	FXRateSnapshotID      *idgen.ID
	JustUnlockedFirstDep  bool
	FirstDepositCompleted bool // after applying JustUnlockedFirstDep
	Actor                 string
	NowUTC                time.Time
}

type TopupBenefitSettleResult struct {
	BonusGrantedMinor  int64
	BonusMicroUSD      int64
	CreditBucket       string // FREE | FREE_LOCKED | ""
	WinningSource      string
	ShippingVoucherIDs []idgen.ID
}

// TopupBenefitPort decouples cashier from marketing campaign/voucher internals.
// All *Tx methods MUST be invoked strictly at T0-1 Layer 5d (after locking user/wallet/rail/attempt/solvency/rail_cover,
// BEFORE locking br_treasury_escrow_pools).
type TopupBenefitPort interface {
	QuoteTopupBenefit(ctx context.Context, in TopupBenefitQuoteInput) (TopupBenefitQuote, error)
	LockTopupVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID, attemptID idgen.ID, creditAmountMinor int64, actor string, nowUTC time.Time) error
	SettleTopupBenefitTx(ctx context.Context, tx *sql.Tx, in TopupBenefitSettleInput) (TopupBenefitSettleResult, error)
	ReleaseTopupVoucherTx(ctx context.Context, tx *sql.Tx, attemptID idgen.ID, actor string, nowUTC time.Time) error
}

// ==================== Shipping Anti-Corruption Port (consumed by shipping & fulfillment) ====================

type ShippingVoucherPreview struct {
	VoucherID     idgen.ID
	VoucherNo     string
	VoucherType   string
	OneBoxFree    bool
	MaxCapMinor   int64
	DiscountMinor int64
	ExpiresAtUTC  time.Time
}

// ShippingBenefitPort decouples shipping & fulfillment from marketing voucher internals.
// All *Tx methods MUST be invoked strictly at T0-1 Layer 5d (after locking user/parcel/items/vault/solvency,
// BEFORE locking br_treasury_escrow_pools).
type ShippingBenefitPort interface {
	PreviewShippingVoucher(ctx context.Context, siteCode string, userID, voucherID idgen.ID, boxCount int, boxFeeUnitMinor int64, nowUTC time.Time) (ShippingVoucherPreview, error)
	PreviewShippingVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID idgen.ID, boxCount int, boxFeeUnitMinor int64, nowUTC time.Time) (ShippingVoucherPreview, error)
	LockOrConsumeShippingVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID, parcelID idgen.ID, boxCount int, discountMinor, discountMicroUSD int64, consumeNow bool, actor string, nowUTC time.Time) error
	ConsumeLockedShippingVoucherTx(ctx context.Context, tx *sql.Tx, parcelID idgen.ID, discountMinor, discountMicroUSD int64, actor string, nowUTC time.Time) error
	ReleaseLockedShippingVoucherTx(ctx context.Context, tx *sql.Tx, parcelID idgen.ID, actor string, nowUTC time.Time) error
	HandleShortageVoucherTx(ctx context.Context, tx *sql.Tx, siteCode string, userID, voucherID, parcelID, payableID idgen.ID, actor string, nowUTC time.Time) (actualAction string, reissuedVoucherID *idgen.ID, err error)
}

// ==================== Unified Marketing Credit Dispenser Port (consumed by S7.2 referral) ====================

type DispenseCreditInput struct {
	SiteCode              string
	Currency              string
	UserID                idgen.ID
	FirstDepositCompleted bool
	CampaignDomain        string // e.g. "REFERRAL"
	CampaignID            string
	TriggerRefType        string
	TriggerRefID          string
	WalletEntryType       string
	AmountMinor           int64
	AmountMicroUSD        int64
	FXRateSnapshotID      *idgen.ID
	EscrowPoolCode        string
	DetailLabel           string
	IdempotencyKey        string
	Actor                 string
	NowUTC                time.Time
}

type DispenseCreditOutput struct {
	CreditBucket        string
	WalletEntryID       idgen.ID
	EscrowReservationID idgen.ID
	GrantID             idgen.ID
	GrantNo             string
}

// CreditDispenserPort lets growth sub-modules (like S7.2 C2C referral) reuse S7.1's exact
// Treasury Escrow, three-bucket FREE/FREE_LOCKED wallet credit, unified mkt_reward_grants ledger, and outbox.
type CreditDispenserPort interface {
	LockOrInitWalletTx(ctx context.Context, tx *sql.Tx, siteCode, currency string, userID idgen.ID, actor string, nowUTC time.Time) error
	DispenseMarketingCreditTx(ctx context.Context, tx *sql.Tx, in DispenseCreditInput) (DispenseCreditOutput, error)
}

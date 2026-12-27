package marketing

import (
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

// Domain constants (VARCHAR(32) open-extension identifiers; never locked in MySQL ENUM).
const (
	ApplyDomainShipping = "SHIPPING"
	ApplyDomainTopup    = "TOPUP"
	ApplyDomainPackDraw = "PACK_DRAW"

	VoucherTypeShipping1BoxFree = "SHIPPING_1BOX_FREE"
	VoucherTypeTopupBonus       = "TOPUP_BONUS"

	CampaignTypeTopupBonusPeriod = "TOPUP_BONUS_PERIOD"

	GrantDomainFirstDeposit  = "FIRST_DEPOSIT"
	GrantDomainTopupPeriod   = "TOPUP_PERIOD"
	GrantDomainTopupVoucher  = "TOPUP_VOUCHER"
	GrantDomainWeeklyCheckin = "WEEKLY_CHECKIN"
	GrantDomainRedeemCode    = "REDEEM_CODE"
	GrantDomainAdminGrant    = "ADMIN_GRANT"

	GrantKindCredit  = "CREDIT"
	GrantKindVoucher = "VOUCHER"

	SourceWeeklyCheckin    = "WEEKLY_CHECKIN"
	SourceFirstDeposit     = "FIRST_DEPOSIT"
	SourceAdminGrant       = "ADMIN_GRANT"
	SourceShortageReissue7 = "SHORTAGE_REISSUE_7D"

	VoucherStatusAvailable        = "AVAILABLE"
	VoucherStatusLocked           = "LOCKED"
	VoucherStatusUsed             = "USED"
	VoucherStatusExpired          = "EXPIRED"
	VoucherStatusVoided           = "VOIDED"
	VoucherStatusRefundedReissued = "REFUNDED_REISSUED"

	RefTypeShipmentParcel = "SHIPMENT_PARCEL"
	RefTypePaymentAttempt = "PAYMENT_ATTEMPT"
	RefTypeWeeklyClaim    = "WEEKLY_CLAIM"
	RefTypeRedeemClaim    = "REDEEM_CLAIM"
	RefTypeAdminGrant     = "ADMIN_GRANT"

	WeeklyRewardCredits      = "CREDITS"
	WeeklyRewardShipping1Box = "SHIPPING_1BOX_FREE"
	WeeklyRewardTopupBonus   = "TOPUP_BONUS"

	AdminGrantTypeDirectCredit = "DIRECT_CREDIT"
	AdminGrantTypeVoucher      = "VOUCHER"

	CoSignActionEscrowFund   = "ESCROW_POOL_FUND"
	CoSignActionDirectCredit = "ADMIN_DIRECT_CREDIT"
	CoSignActionGrantVoucher = "ADMIN_GRANT_VOUCHER"

	EventMarketingRewardGranted = "MARKETING_REWARD_GRANTED"

	DefaultLimit = 20
	MaxLimit     = 100
)

var (
	ErrInvalidInput             = errors.New("marketing: invalid input")
	ErrNotFound                 = errors.New("marketing: resource not found")
	ErrAccountFrozen            = errors.New("marketing: target player account is frozen")
	ErrFXUnavailable            = errors.New("marketing: effective exchange rate required")
	ErrEscrowPoolNotFound       = errors.New("marketing: escrow pool not found or inactive")
	ErrEscrowBudgetInsufficient = errors.New("marketing: escrow pool budget insufficient")
	ErrApprovalDistinctRequired = errors.New("marketing: checker operator must differ from maker operator")
	ErrApprovalInvalidState     = errors.New("marketing: maker-checker approval is not pending or expired")
	ErrApprovalDigestMismatch   = errors.New("marketing: maker-checker target digest mismatch")
	ErrVoucherNotEligible       = errors.New("marketing: voucher not found, wrong domain, expired, or unavailable")
	ErrShippingVoucherNeedsBox  = errors.New("marketing: shipping voucher requires at least 1 card box (0-box sealed parcels ineligible)")
	ErrCampaignWindowOverlap    = errors.New("marketing: active campaign time window overlaps existing campaign")
	ErrWeeklyDayChanged         = errors.New("marketing: weekly check-in day, week, or reward has changed (409 DAY_CHANGED)")
	ErrWeeklyNotConfigured      = errors.New("marketing: weekly check-in is not active for current week")
	ErrWeeklyTopupThreshold     = errors.New("marketing: weekly qualifying paid top-up threshold not met")
	ErrWeeklyAlreadyClaimed     = errors.New("marketing: today's weekly check-in reward already claimed")
	ErrWeeklyLockedDayImmutable = errors.New("marketing: past week, past days, or already-claimed days cannot be modified")
	ErrRedeemCodeInvalid        = errors.New("marketing: redeem code not found, inactive, or expired")
	ErrRedeemCodeExhausted      = errors.New("marketing: redeem code usage limit reached")
	ErrRedeemCodeAlreadyUsed    = errors.New("marketing: player has already redeemed this code")
	ErrRedeemRequiresFirstTopup = errors.New("marketing: redeem code requires completed first deposit")
	ErrDuplicateTicket          = errors.New("marketing: admin grant ticket_no already exists")
	ErrDuplicateCode            = errors.New("marketing: redeem code already exists")
	ErrVersionConflict          = errors.New("marketing: optimistic lock version conflict")
	ErrUnsupportedStrategy      = errors.New("marketing: unsupported voucher or campaign strategy")
	ErrVoucherCannotVoid        = errors.New("marketing: only AVAILABLE vouchers can be voided")
	ErrPromoRiskRestricted      = errors.New("marketing: account is restricted from promotional rewards")
)

// ==================== Typed Strategy Specs (zero floats, pure integers) ====================

type Shipping1BoxSpec struct {
	WaiveBoxes       int   `json:"waive_boxes"`
	MaxDiscountMinor int64 `json:"max_discount_minor"` // 0 = full waiver of 1 card box base fee
}

type TopupBonusSpec struct {
	MinTopupMinor int64 `json:"min_topup_minor"`
	BonusBps      int64 `json:"bonus_bps"`       // 1..5000 (500 = 5.00%)
	MaxBonusMinor int64 `json:"max_bonus_minor"` // > 0 (single-tx cap, replaces redundant max_topup_minor)
}

type TopupBonusPeriodRule struct {
	MinTopupMinor  int64 `json:"min_topup_minor"`
	BonusBps       int64 `json:"bonus_bps"`
	MaxBonusMinor  int64 `json:"max_bonus_minor"`
	MaxUsesPerUser int64 `json:"max_uses_per_user"`
}

type WeeklyDayConfig struct {
	DayNo             int             `json:"day_no"`       // 1=Mon..7=Sun
	RewardType        string          `json:"reward_type"`  // CREDITS | SHIPPING_1BOX_FREE | TOPUP_BONUS
	AmountMinor       int64           `json:"amount_minor"` // credit amount or shipping max cap / topup max bonus
	TemplateID        *idgen.ID       `json:"template_id,omitempty"`
	BenefitSpecJSON   json.RawMessage `json:"benefit_spec_json,omitempty"`
	ExpireDays        int             `json:"expire_days,omitempty"`
	GuaranteeMicroUSD int64           `json:"guarantee_micro_usd,omitempty"`
	IsGrandPrize      bool            `json:"is_grand_prize"`
	LabelI18n         json.RawMessage `json:"label_i18n,omitempty"`
}

// ==================== Domain Entities ====================

type EscrowPool struct {
	PoolCode            string    `json:"pool_code"`
	SiteCode            string    `json:"site_code"`
	Currency            string    `json:"currency"`
	BudgetTotalMicroUSD int64     `json:"budget_total_micro_usd"`
	ReservedMicroUSD    int64     `json:"reserved_micro_usd"`
	ConsumedMicroUSD    int64     `json:"consumed_micro_usd"`
	AvailableMicroUSD   int64     `json:"available_micro_usd"`
	Status              string    `json:"status"`
	Version             uint64    `json:"version"`
	UpdatedAt           time.Time `json:"updated_at"`
}

type PendingPoolFundApproval struct {
	ApprovalID      idgen.ID  `json:"approval_id"`
	ApprovalNo      string    `json:"approval_no"`
	SiteCode        string    `json:"site_code"`
	PoolCode        string    `json:"pool_code"`
	AddMicroUSD     int64     `json:"add_micro_usd"`
	Currency        string    `json:"currency"`
	MakerOperatorID idgen.ID  `json:"maker_operator_id"`
	Status          string    `json:"status"`
	ExpiresAt       time.Time `json:"expires_at"`
	CreatedAt       time.Time `json:"created_at"`
}

type VoucherTemplate struct {
	ID                idgen.ID        `json:"id"`
	TemplateCode      string          `json:"template_code"`
	SiteCode          string          `json:"site_code"`
	Currency          string          `json:"currency"`
	Name              string          `json:"name"`
	NameI18n          json.RawMessage `json:"name_i18n"`
	ApplyDomain       string          `json:"apply_domain"`
	VoucherType       string          `json:"voucher_type"`
	BenefitSpecJSON   json.RawMessage `json:"benefit_spec_json"`
	DefaultExpireDays int             `json:"default_expire_days"`
	GuaranteeMicroUSD int64           `json:"guarantee_micro_usd"`
	EscrowPoolCode    string          `json:"escrow_pool_code"`
	Status            string          `json:"status"`
	Version           uint64          `json:"version"`
	CreatedAt         time.Time       `json:"created_at"`
	UpdatedAt         time.Time       `json:"updated_at"`
}

type UserVoucher struct {
	ID                  idgen.ID        `json:"id"`
	VoucherNo           string          `json:"voucher_no"`
	SiteCode            string          `json:"site_code"`
	UserID              idgen.ID        `json:"user_id"`
	PublicUID           string          `json:"public_uid,omitempty"`
	TemplateID          *idgen.ID       `json:"template_id,omitempty"`
	Currency            string          `json:"currency"`
	ApplyDomain         string          `json:"apply_domain"`
	VoucherType         string          `json:"voucher_type"`
	Title               string          `json:"title"`
	BenefitSpecJSON     json.RawMessage `json:"benefit_spec_json"`
	GuaranteeMicroUSD   int64           `json:"guarantee_micro_usd"`
	EscrowPoolCode      string          `json:"escrow_pool_code"`
	EscrowReservationID *idgen.ID       `json:"escrow_reservation_id,omitempty"`
	SourceType          string          `json:"source_type"`
	SourceRefID         string          `json:"source_ref_id"`
	ReissuedFromID      *idgen.ID       `json:"reissued_from_id,omitempty"`
	Status              string          `json:"status"`
	LockedRefType       string          `json:"locked_ref_type,omitempty"`
	LockedRefID         string          `json:"locked_ref_id,omitempty"`
	UsedRefType         string          `json:"used_ref_type,omitempty"`
	UsedRefID           string          `json:"used_ref_id,omitempty"`
	UsedDiscountMinor   int64           `json:"used_discount_minor"`
	ExpiresAt           time.Time       `json:"expires_at"`
	UsedAt              *time.Time      `json:"used_at,omitempty"`
	VoidedAt            *time.Time      `json:"voided_at,omitempty"`
	VoidReason          string          `json:"void_reason,omitempty"`
	Version             uint64          `json:"version"`
	CreatedAt           time.Time       `json:"created_at"`
}

type RewardGrant struct {
	ID                  idgen.ID  `json:"id"`
	GrantNo             string    `json:"grant_no"`
	SiteCode            string    `json:"site_code"`
	UserID              idgen.ID  `json:"user_id"`
	PublicUID           string    `json:"public_uid,omitempty"`
	CampaignDomain      string    `json:"campaign_domain"`
	CampaignID          string    `json:"campaign_id"`
	TriggerRefType      string    `json:"trigger_ref_type"`
	TriggerRefID        string    `json:"trigger_ref_id"`
	GrantKind           string    `json:"grant_kind"`
	Currency            string    `json:"currency"`
	FaceValueMinor      int64     `json:"face_value_minor"`
	CostMicroUSD        int64     `json:"cost_micro_usd"`
	CreditBucket        string    `json:"credit_bucket,omitempty"`
	WalletEntryID       *idgen.ID `json:"wallet_entry_id,omitempty"`
	VoucherID           *idgen.ID `json:"voucher_id,omitempty"`
	EscrowPoolCode      string    `json:"escrow_pool_code"`
	EscrowReservationID idgen.ID  `json:"escrow_reservation_id"`
	DetailLabel         string    `json:"detail_label"`
	CreatedAt           time.Time `json:"created_at"`
}

type Campaign struct {
	ID             idgen.ID        `json:"id"`
	CampaignCode   string          `json:"campaign_code"`
	SiteCode       string          `json:"site_code"`
	CampaignType   string          `json:"campaign_type"`
	Currency       string          `json:"currency"`
	Title          string          `json:"title"`
	TitleI18n      json.RawMessage `json:"title_i18n"`
	RuleConfigJSON json.RawMessage `json:"rule_config_json"`
	Priority       int             `json:"priority"`
	EscrowPoolCode string          `json:"escrow_pool_code"`
	StartsAt       time.Time       `json:"starts_at"`
	EndsAt         time.Time       `json:"ends_at"`
	Status         string          `json:"status"`
	Version        uint64          `json:"version"`
	CreatedAt      time.Time       `json:"created_at"`
	UpdatedAt      time.Time       `json:"updated_at"`
}

type WeeklyLoginWeek struct {
	ID                     idgen.ID          `json:"id"`
	SiteCode               string            `json:"site_code"`
	WeekStartDate          string            `json:"week_start_date"` // YYYY-MM-DD (Monday in site TZ)
	Currency               string            `json:"currency"`
	MinTopupMinor          int64             `json:"min_topup_minor"`
	EscrowPoolCode         string            `json:"escrow_pool_code"`
	Days                   []WeeklyDayConfig `json:"days"`
	Status                 string            `json:"status"`
	Version                uint64            `json:"version"`
	LockedDays             []int             `json:"locked_days,omitempty"`
	FullClaimCostMinor     int64             `json:"full_claim_cost_minor"`
	SubsidyRateBps         int64             `json:"subsidy_rate_bps"` // 1000 = 10.00% (>1000 warn)
	SubsidyWarningExceeded bool              `json:"subsidy_warning_exceeded"`
	CreatedAt              time.Time         `json:"created_at"`
	UpdatedAt              time.Time         `json:"updated_at"`
}

type WeeklyLoginClaim struct {
	ID                   idgen.ID        `json:"id"`
	WeekID               idgen.ID        `json:"week_id"`
	SiteCode             string          `json:"site_code"`
	WeekStartDate        string          `json:"week_start_date"`
	UserID               idgen.ID        `json:"user_id"`
	DayNo                int             `json:"day_no"`
	RewardType           string          `json:"reward_type"`
	Currency             string          `json:"currency"`
	RewardMinor          int64           `json:"reward_minor"`
	CostMicroUSD         int64           `json:"cost_micro_usd"`
	CreditBucket         string          `json:"credit_bucket,omitempty"`
	VoucherID            *idgen.ID       `json:"voucher_id,omitempty"`
	WalletEntryID        *idgen.ID       `json:"wallet_entry_id,omitempty"`
	GrantID              idgen.ID        `json:"grant_id"`
	QualifyingTopupMinor int64           `json:"qualifying_topup_minor"`
	RewardSnapshotJSON   json.RawMessage `json:"reward_snapshot_json"`
	ClaimedAt            time.Time       `json:"claimed_at"`
}

type RedeemCode struct {
	ID                  idgen.ID        `json:"id"`
	SiteCode            string          `json:"site_code"`
	CodeMask            string          `json:"code_mask"`
	PlainCodeOnce       string          `json:"plain_code_once,omitempty"` // ONLY populated on creation response
	CampaignLabel       string          `json:"campaign_label"`
	Currency            string          `json:"currency"`
	RewardKind          string          `json:"reward_kind"`
	RewardMinor         int64           `json:"reward_minor"`
	RewardSpecJSON      json.RawMessage `json:"reward_spec_json"`
	RequireFirstDeposit bool            `json:"require_first_deposit"`
	MaxUses             int             `json:"max_uses"`
	UsedCount           int             `json:"used_count"`
	EscrowPoolCode      string          `json:"escrow_pool_code"`
	StartsAt            time.Time       `json:"starts_at"`
	EndsAt              time.Time       `json:"expires_at"`
	Status              string          `json:"status"`
	Version             uint64          `json:"version"`
	CreatedAt           time.Time       `json:"created_at"`
}

type RedeemCodeClaim struct {
	ID            idgen.ID  `json:"id"`
	ClaimNo       string    `json:"claim_no"`
	CodeID        idgen.ID  `json:"code_id"`
	SiteCode      string    `json:"site_code"`
	UserID        idgen.ID  `json:"user_id"`
	PublicUID     string    `json:"public_uid"`
	CodeMask      string    `json:"code_mask"`
	Currency      string    `json:"currency"`
	RewardKind    string    `json:"reward_kind"`
	RewardMinor   int64     `json:"reward_minor"`
	CreditBucket  string    `json:"credit_bucket"`
	WalletEntryID *idgen.ID `json:"wallet_entry_id,omitempty"`
	GrantID       idgen.ID  `json:"grant_id"`
	ClaimedAt     time.Time `json:"claimed_at"`
}

type AdminGrant struct {
	ID                idgen.ID        `json:"id"`
	TicketNo          string          `json:"ticket_no"`
	SiteCode          string          `json:"site_code"`
	GrantType         string          `json:"grant_type"`
	TargetUserID      idgen.ID        `json:"target_user_id"`
	TargetPublicUID   string          `json:"target_public_uid"`
	TemplateID        *idgen.ID       `json:"template_id,omitempty"`
	Currency          string          `json:"currency"`
	AmountMinor       int64           `json:"amount_minor"`
	BenefitSpecJSON   json.RawMessage `json:"benefit_spec_json"`
	GuaranteeMicroUSD int64           `json:"guarantee_micro_usd"`
	EscrowPoolCode    string          `json:"escrow_pool_code"`
	Reason            string          `json:"reason"`
	ApprovalID        idgen.ID        `json:"approval_id"`
	MakerOperatorID   idgen.ID        `json:"maker_operator_id,omitempty"`
	CheckerOperatorID *idgen.ID       `json:"checker_operator_id,omitempty"`
	Status            string          `json:"status"`
	ExecutedBucket    string          `json:"executed_bucket,omitempty"`
	ExecutedGrantID   *idgen.ID       `json:"executed_grant_id,omitempty"`
	ExecutedVoucherID *idgen.ID       `json:"executed_voucher_id,omitempty"`
	ExecutedAt        *time.Time      `json:"executed_at,omitempty"`
	Version           uint64          `json:"version"`
	CreatedAt         time.Time       `json:"created_at"`
}

// TargetUserSearchRow contains strictly zero plaintext PII (T0-6).
type TargetUserSearchRow struct {
	UserID                idgen.ID  `json:"user_id"`
	PublicUID             string    `json:"public_uid"`
	SiteCode              string    `json:"site_code"`
	IsFrozen              bool      `json:"is_frozen"`
	FirstDepositCompleted bool      `json:"first_deposit_completed"`
	CreatedAt             time.Time `json:"created_at"`
}

type SubsidyOverview struct {
	SiteCode                 string `json:"site_code"`
	Currency                 string `json:"currency"`
	Rolling7dSubsidyMicroUSD int64  `json:"rolling_7d_subsidy_micro_usd"`
	Rolling7dPaidMicroUSD    int64  `json:"rolling_7d_paid_micro_usd"`
	Rolling7dSubsidyBps      int64  `json:"rolling_7d_subsidy_bps"` // 218 = 2.18%
	WarningThresholdBps      int64  `json:"warning_threshold_bps"`  // 350 = 3.50%
	WarningExceeded          bool   `json:"warning_exceeded"`
}

package cashier

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"math/big"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	StreamPayinCallbacks = "LUCKPLAY_PAYIN_CALLBACKS"
	SubjectPayinCallback = "payin.callback.v1"
	DurablePullConsumer  = "core_payin_settler_v1"

	PurposeTopup       = "TOPUP"
	PurposeShippingFee = "SHIPPING_FEE"

	StatusInitiated             = "INITIATED"
	StatusPendingPay            = "PENDING_PAY"
	StatusSettled               = "SETTLED"
	StatusFailed                = "FAILED"
	StatusExpired               = "EXPIRED"
	StatusLatePaidRefundPending = "LATE_PAID_REFUND_PENDING"
	StatusAmountMismatchHold    = "AMOUNT_MISMATCH_HOLD"

	EventTopupSettled = "TOPUP_SETTLED"

	DefaultQuoteTTLSeconds = 900 // 15 minutes
	MaxTopupListLimit      = 100
	DefaultTopupListLimit  = 20
)

var (
	ErrSiteUnavailable       = errors.New("cashier: site is unconfigured or disabled")
	ErrTopupPolicyClosed     = errors.New("cashier: topup policy or channel is unconfigured or closed")
	ErrFXRateUnavailable     = errors.New("cashier: active fx rate version is not configured")
	ErrInvalidAmount         = errors.New("cashier: amount out of allowed channel bounds or invalid")
	ErrInvalidIdempotencyKey    = errors.New("cashier: Idempotency-Key header is required")
	ErrIdempotencyConflict      = errors.New("cashier: idempotency_key reused with conflicting parameters")
	ErrIdempotencyInProgress    = errors.New("cashier: matching idempotency_key request is already in progress")
	ErrAttemptExpired           = errors.New("cashier: payment attempt has expired")
	ErrAccountFrozen            = errors.New("cashier: player account is frozen")
	ErrProviderUnavailable      = errors.New("cashier: external payment provider unavailable")
	ErrAttemptNotFound          = errors.New("cashier: payment attempt not found")
	ErrReconcileOnlyFreeze      = errors.New("cashier: site is in RECONCILE_ONLY freeze")
	ErrProviderTxDuplicate      = errors.New("cashier: duplicate (provider_code, provider_tx_id) across different attempts")
	ErrConflictingSecondPayment = errors.New("cashier: distinct provider_tx_id received for already-terminal attempt")
	ErrInvalidCallback          = errors.New("cashier: invalid callback status, identity, or timestamp")
	ErrInvalidSeedRequest       = errors.New("cashier: invalid treasury reserve seed request")
)

type TopupChannelConfig struct {
	ChannelCode     string      `json:"channel_code"`
	Rail            ledger.Rail `json:"rail"`
	WireCurrency    string      `json:"wire_currency"`
	Enabled         bool        `json:"enabled"`
	MinCreditMinor  int64       `json:"min_credit_minor"`
	MaxCreditMinor  int64       `json:"max_credit_minor"`
	CooldownSeconds int64       `json:"cooldown_seconds"`
}

type TopupPolicyConfig struct {
	Enabled         bool                 `json:"enabled"`
	QuoteTTLSeconds int64                `json:"quote_ttl_seconds"`
	Channels        []TopupChannelConfig `json:"channels"`
}

type FirstDepositPolicyConfig struct {
	Enabled            bool  `json:"enabled"`
	MinQualifyingMinor int64 `json:"min_qualifying_minor"`
}

type SiteContext struct {
	SiteCode        string
	Currency        string
	DisplaySymbol   string
	DisplayDecimals uint8
	IANATimezone    string
}

type FXSnapshot struct {
	ID            idgen.ID
	Version       uint64
	BuyRateMicro  int64
	SellRateMicro int64
}

// ConfigProvider reads site, TOPUP/FIRST_DEPOSIT policies, and active FX versions from S1.1 modules.
type ConfigProvider interface {
	GetActiveSite(ctx context.Context, siteCode string) (SiteContext, error)
	GetActiveTopupPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (TopupPolicyConfig, bool, error)
	GetActiveFirstDepositPolicy(ctx context.Context, siteCode string, nowUTC time.Time) (FirstDepositPolicyConfig, bool, error)
	GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (FXSnapshot, bool, error)
}

type PaymentAttempt struct {
	ID                idgen.ID   `json:"id"`
	AttemptNo         string     `json:"attempt_no"`
	SiteCode          string     `json:"site_code"`
	UserID            idgen.ID   `json:"user_id"`
	Purpose           string     `json:"purpose"`
	Rail              string     `json:"rail"`
	ChannelCode       string     `json:"channel_code"`
	ProviderCode      string     `json:"provider_code"`
	ProviderOrderNo   string     `json:"provider_order_no"`
	ProviderTxID      string     `json:"provider_tx_id,omitempty"`
	IdempotencyKey    string     `json:"idempotency_key"`
	FXRateSnapshotID  *idgen.ID  `json:"fx_rate_snapshot_id,omitempty"`
	WireCurrency      string     `json:"wire_currency"`
	WireAmountMinor   int64      `json:"wire_amount_minor"`
	CreditCurrency    string     `json:"credit_currency"`
	CreditAmountMinor int64      `json:"credit_amount_minor"`
	FrozenMicroUSD    int64      `json:"frozen_micro_usd"`
	FeeMinor          int64      `json:"fee_minor"`
	Status            string     `json:"status"`
	CashierURL        string     `json:"cashier_url"`
	PayExpiresAt      time.Time  `json:"pay_expires_at"`
	PaidAt            *time.Time `json:"paid_at,omitempty"`
	SettledAt         *time.Time `json:"settled_at,omitempty"`
	FailureReason     string     `json:"failure_reason,omitempty"`
	AppliedVoucherID  *idgen.ID  `json:"applied_voucher_id,omitempty"` // transient lock target on creation (S7.1)
	Version           uint64     `json:"version"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

type TopupQuoteResult struct {
	SiteCode          string                    `json:"site_code"`
	ChannelCode       string                    `json:"channel_code"`
	Rail              string                    `json:"rail"`
	WireCurrency      string                    `json:"wire_currency"`
	WireAmountMinor   int64                     `json:"wire_amount_minor"`
	CreditCurrency    string                    `json:"credit_currency"`
	CreditAmountMinor int64                     `json:"credit_amount_minor"`
	FrozenMicroUSD    int64                     `json:"frozen_micro_usd"`
	Benefit           mktport.TopupBenefitQuote `json:"benefit"`
}
type WalletSummary struct {
	SiteCode              string `json:"site_code"`
	Currency              string `json:"currency"`
	DisplaySymbol         string `json:"display_symbol"`
	DisplayDecimals       uint8  `json:"display_decimals"`
	PlayableBalanceMinor  int64  `json:"playable_balance_minor"`
	FirstDepositCompleted bool   `json:"first_deposit_completed"`
	ActivePrimaryRail     string `json:"active_primary_rail"`
}

// PayinCallbackMessage matches the Zone 3 NATS JetStream payload schema (zero PII).
type PayinCallbackMessage struct {
	EventID         string `json:"event_id"`
	ProviderCode    string `json:"provider_code"`
	ProviderTxID    string `json:"provider_tx_id"`
	AttemptNo       string `json:"attempt_no"`
	SiteCode        string `json:"site_code"`
	Rail            string `json:"rail"`
	ChannelCode     string `json:"channel_code"`
	WireCurrency    string `json:"wire_currency"`
	WireAmountMinor int64  `json:"wire_amount_minor"`
	Status          string `json:"status"` // SUCCEEDED | FAILED
	PaidAtUTC       string `json:"paid_at_utc"`
	PublishedAtUTC  string `json:"published_at_utc"`
	FailureReason   string `json:"failure_reason,omitempty"`
}

type WalletLotEntry struct {
	ID                idgen.ID
	SiteCode          string
	UserID            idgen.ID
	EntryType         string
	Bucket            string
	Direction         string
	Currency          string
	AmountMinor       int64
	AmountMicroUSD    int64
	BalanceAfterMinor int64
	FXRateSnapshotID  *idgen.ID
	RefType           string
	RefID             string
	IdempotencyKey    string
	CreatedAt         time.Time
}

type RailDepositEvent struct {
	ID             idgen.ID
	SiteCode       string
	UserID         idgen.ID
	Rail           string
	EventType      string
	Currency       string
	AmountMinor    int64
	AmountMicroUSD int64
	RefType        string
	RefID          string
	IdempotencyKey string
	CreatedAt      time.Time
}

type OutboxEventRow struct {
	ID             idgen.ID
	SiteCode       string
	AggregateType  string
	AggregateID    string
	EventType      string
	IdempotencyKey string
	PayloadJSON    json.RawMessage
	OccurredAt     time.Time
}

type SettlementOutcome struct {
	AttemptID        idgen.ID
	AttemptNo        string
	FinalStatus      string
	AlreadyProcessed bool
	WalletCredited   bool
	FirstDepUnlocked bool
	OutboxEventID    idgen.ID
}

type TreasurySeedResult struct {
	BeforeSiteReserveMicroUSD int64
	BeforeRailReserveMicroUSD int64
	SiteState                 solvency.SiteState
	RailBucket                solvency.RailCoverBucket
}

type TreasuryRailSummary struct {
	Rail                        string `json:"rail"`
	UnencumberedReserveMicroUSD int64  `json:"unencumbered_reserve_micro_usd"`
	CommittedLiabilityMicroUSD  int64  `json:"committed_liability_micro_usd"`
	CoverBps                    int64  `json:"cover_bps"`
	Infinite                    bool   `json:"infinite"`
	Healthy                     bool   `json:"healthy"`
}

type TreasurySiteBreakdown struct {
	SiteCode                    string `json:"site_code"`
	TotalReserveMicroUSD        int64  `json:"total_reserve_micro_usd"`
	FiatReserveMicroUSD         int64  `json:"fiat_reserve_micro_usd"`
	CryptoUSDTReserveMicroUSD   int64  `json:"crypto_usdt_reserve_micro_usd"`
	TotalCashLiabilityMicroUSD  int64  `json:"total_cash_liability_micro_usd"`
	ReconcileOnly               bool   `json:"reconcile_only"`
	CoverBps                    int64  `json:"cover_bps"`
	Infinite                    bool   `json:"infinite"`
	Healthy                     bool   `json:"healthy"`
}

type TreasuryPlatformTotals struct {
	TotalReserveMicroUSD       int64                   `json:"total_reserve_micro_usd"`
	FiatReserveMicroUSD        int64                   `json:"fiat_reserve_micro_usd"`
	CryptoUSDTReserveMicroUSD  int64                   `json:"crypto_usdt_reserve_micro_usd"`
	TotalCashLiabilityMicroUSD int64                   `json:"total_cash_liability_micro_usd"`
	SiteCount                  int                     `json:"site_count"`
	BySite                     []TreasurySiteBreakdown `json:"by_site"`
}

type TreasurySummaryResponse struct {
	SiteCode                          string                 `json:"site_code"`
	Currency                          string                 `json:"currency"`
	DisplaySymbol                     string                 `json:"display_symbol"`
	DisplayDecimals                   uint8                  `json:"display_decimals"`
	BuyRateMicro                      int64                  `json:"buy_rate_micro"`
	SellRateMicro                     int64                  `json:"sell_rate_micro"`
	UnencumberedReserveMicroUSD       int64                  `json:"unencumbered_reserve_micro_usd"`
	TotalCashLiabilityMicroUSD        int64                  `json:"total_cash_liability_micro_usd"`
	EligibleKeptCeilingMicroUSD       int64                  `json:"eligible_kept_ceiling_micro_usd"`
	LockedPromoCeilingMicroUSD        int64                  `json:"locked_promo_ceiling_micro_usd"`
	OrderPreReservedMicroUSD          int64                  `json:"order_pre_reserved_micro_usd"`
	InflightPayoutsMicroUSD           int64                  `json:"inflight_payouts_micro_usd"`
	HoldPayablesMicroUSD              int64                  `json:"hold_payables_micro_usd"`
	UnprocuredFuturesExposureMicroUSD int64                  `json:"unprocured_futures_exposure_micro_usd"`
	ReconcileOnly                     bool                   `json:"reconcile_only"`
	SiteCoverBps                      int64                  `json:"site_cover_bps"`
	Infinite                          bool                   `json:"infinite"`
	Healthy                           bool                   `json:"healthy"`
	Rails                             []TreasuryRailSummary  `json:"rails"`
	PlatformTotals                    TreasuryPlatformTotals `json:"platform_totals"`
}

// ComputeTreasuryCoverBps computes floor(reserve * 10000 / liability) with zero float (T0-2).
func ComputeTreasuryCoverBps(reserveMicroUSD, liabilityMicroUSD int64) (bps int64, infinite bool, healthy bool) {
	if liabilityMicroUSD <= 0 {
		return -1, true, true
	}
	if reserveMicroUSD <= 0 {
		return 0, false, false
	}
	num := new(big.Int).Mul(big.NewInt(reserveMicroUSD), big.NewInt(10000))
	bps = new(big.Int).Quo(num, big.NewInt(liabilityMicroUSD)).Int64()
	lhs := new(big.Int).Mul(big.NewInt(10), big.NewInt(reserveMicroUSD))
	rhs := new(big.Int).Mul(big.NewInt(11), big.NewInt(liabilityMicroUSD))
	return bps, false, lhs.Cmp(rhs) >= 0
}

// pow10Big computes 10^exp as *big.Int (zero floats).
func pow10Big(exp uint8) *big.Int {
	res := big.NewInt(1)
	ten := big.NewInt(10)
	for i := uint8(0); i < exp; i++ {
		res.Mul(res, ten)
	}
	return res
}

// ComputeQuoteAmounts calculates exact wire_amount_minor and frozen_micro_usd using pure *big.Int (T0-2 zero float).
// RateScale is 1,000,000 (1 USD = rate_micro / 1,000,000 local major units).
func ComputeQuoteAmounts(
	rail ledger.Rail,
	siteCurrency string,
	siteDecimals uint8,
	wireCurrency string,
	creditAmountMinor int64,
	fx FXSnapshot,
) (wireAmountMinor int64, frozenMicroUSD int64, err error) {
	if creditAmountMinor <= 0 || fx.BuyRateMicro <= 0 || fx.SellRateMicro < fx.BuyRateMicro {
		return 0, 0, ErrInvalidAmount
	}
	siteCur := strings.ToUpper(strings.TrimSpace(siteCurrency))
	wireCur := strings.ToUpper(strings.TrimSpace(wireCurrency))
	minorScale := pow10Big(siteDecimals)
	scale1e12 := big.NewInt(1_000_000_000_000)
	creditBig := big.NewInt(creditAmountMinor)

	switch rail {
	case ledger.RailFiat:
		if wireCur != siteCur {
			return 0, 0, ErrTopupPolicyClosed
		}
		// Conservative floor USD valuation for fiat deposit reserve:
		// micro_usd = floor(credit_minor * 10^12 / (minorScale * sell_rate_micro))
		num := new(big.Int).Mul(creditBig, scale1e12)
		den := new(big.Int).Mul(minorScale, big.NewInt(fx.SellRateMicro))
		q := new(big.Int).Quo(num, den)
		if !q.IsInt64() || q.Int64() <= 0 {
			return 0, 0, ErrInvalidAmount
		}
		return creditAmountMinor, q.Int64(), nil

	case ledger.RailCryptoUSDT:
		if wireCur != "USD" {
			return 0, 0, ErrTopupPolicyClosed
		}
		// Player pays USDT to receive creditAmountMinor in local currency at buy_rate_micro (ceiling protects spread):
		// raw_micro_usd = ceil(credit_minor * 10^12 / (minorScale * buy_rate_micro))
		num := new(big.Int).Mul(creditBig, scale1e12)
		den := new(big.Int).Mul(minorScale, big.NewInt(fx.BuyRateMicro))
		q, rem := new(big.Int).QuoRem(num, den, new(big.Int))
		if rem.Sign() > 0 {
			q.Add(q, big.NewInt(1))
		}
		// Wire amount in USD cents (1 cent = 10,000 micro_usd), ceiling so platform never under-collects:
		tenThousand := big.NewInt(10_000)
		cents, crem := new(big.Int).QuoRem(q, tenThousand, new(big.Int))
		if crem.Sign() > 0 {
			cents.Add(cents, big.NewInt(1))
		}
		microAligned := new(big.Int).Mul(cents, tenThousand)
		if !cents.IsInt64() || !microAligned.IsInt64() || cents.Int64() <= 0 || microAligned.Int64() <= 0 {
			return 0, 0, ErrInvalidAmount
		}
		return cents.Int64(), microAligned.Int64(), nil

	default:
		return 0, 0, ErrTopupPolicyClosed
	}
}

func checkedAddInt64(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, ledger.ErrIntegerOverflow
	}
	return a + b, nil
}

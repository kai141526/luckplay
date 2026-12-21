package ledger

import (
	"errors"
	"math"
)

var (
	ErrInvalidSiteCode               = errors.New("ledger: invalid site_code")
	ErrInvalidCurrency               = errors.New("ledger: invalid ISO-4217 currency code")
	ErrInvalidRail                   = errors.New("ledger: invalid settlement rail")
	ErrInvalidAmount                 = errors.New("ledger: amount must be strictly positive")
	ErrIntegerOverflow               = errors.New("ledger: integer overflow")
	ErrInsufficientBalance           = errors.New("ledger: insufficient playable balance")
	ErrFreeLockedNoMix               = errors.New("ledger: cannot mix free_locked with paid/free in a single draw order (409 FREE_LOCKED_NO_MIX)")
	ErrDirectWalletWithdrawForbidden = errors.New("ledger: closed-loop playable wallet forbids direct withdrawal")
	ErrFreeLockedDispositionDenied   = errors.New("ledger: unlocked first deposit required before cashout or shipping on FREE_LOCKED item")
	ErrPrimaryRailSettlementInflight = errors.New("ledger: primary rail has inflight payout reservation blocking overflow split (409 PRIMARY_RAIL_SETTLEMENT_INFLIGHT)")
	ErrInsufficientNetPayout         = errors.New("ledger: payout leg gross amount must exceed channel fee")
	ErrInvalidStateTransition        = errors.New("ledger: invalid rail watermark state transition")
)

// Currency is an ISO-4217 3-letter uppercase currency code (e.g. THB, USD, SGD, MYR).
// No fixed country/currency enum hardcoding (Invariant T0-6 / Schema Blueprint §3).
type Currency string

func ValidCurrency(c Currency) bool {
	s := string(c)
	if len(s) != 3 {
		return false
	}
	for i := 0; i < 3; i++ {
		if s[i] < 'A' || s[i] > 'Z' {
			return false
		}
	}
	return true
}

func ValidSiteCode(site string) bool {
	if len(site) < 2 || len(site) > 16 {
		return false
	}
	for i := 0; i < len(site); i++ {
		c := site[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

type Rail string

const (
	RailNone       Rail = "NONE"
	RailFiat       Rail = "FIAT"
	RailCryptoUSDT Rail = "CRYPTO_USDT"
)

func ValidActiveRail(r Rail) bool {
	return r == RailFiat || r == RailCryptoUSDT
}

type Bucket string

const (
	BucketPaid       Bucket = "PAID"
	BucketFree       Bucket = "FREE"
	BucketFreeLocked Bucket = "FREE_LOCKED"
)

type OriginLineage string

const (
	LineagePaid          OriginLineage = "PAID"
	LineageFreePostTopup OriginLineage = "FREE_POST_TOPUP"
	LineageFreeLocked    OriginLineage = "FREE_LOCKED"
)

type DispositionAction string

const (
	DispositionCashBuyback   DispositionAction = "CASH_BUYBACK"
	DispositionPhysicalShip  DispositionAction = "PHYSICAL_SHIP"
	DispositionCreditBuyback DispositionAction = "CREDIT_BUYBACK"
)

// Account models a player's site-scoped three-bucket playable wallet (Invariant T0-2).
type Account struct {
	UserID                  int64
	SiteCode                string
	Currency                Currency
	FirstDepositCompleted   bool
	ActivePrimaryRail       Rail
	PaidMinor               int64
	PaidMicroUSD            int64
	FreeMinor               int64
	FreeMicroUSD            int64
	FreeLockedMinor         int64
	FreeLockedMicroUSD      int64
	FreshPaidRemainingMinor int64 // Incremented ONLY by qualified external paid top-ups; NEVER by sellback!
	Version                 int64
}

// PlayableBalanceMinor returns the single merged playable total displayed to players.
func (a Account) PlayableBalanceMinor() (int64, error) {
	s, err := checkedAdd(a.PaidMinor, a.FreeMinor)
	if err != nil {
		return 0, err
	}
	return checkedAdd(s, a.FreeLockedMinor)
}

func (a Account) Validate() error {
	if a.UserID <= 0 || !ValidSiteCode(a.SiteCode) {
		return ErrInvalidSiteCode
	}
	if !ValidCurrency(a.Currency) {
		return ErrInvalidCurrency
	}
	if a.PaidMinor < 0 || a.PaidMicroUSD < 0 ||
		a.FreeMinor < 0 || a.FreeMicroUSD < 0 ||
		a.FreeLockedMinor < 0 || a.FreeLockedMicroUSD < 0 ||
		a.FreshPaidRemainingMinor < 0 {
		return ErrInvalidAmount
	}
	return nil
}

func checkedAdd(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, ErrIntegerOverflow
	}
	return a + b, nil
}

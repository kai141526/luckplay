package solvency

import (
	"errors"
	"math"
	"math/big"
)

var (
	ErrSolvencyGuardHold        = errors.New("solvency: site or target rail cash cover below mandatory 110% threshold (503 SOLVENCY_GUARD_HOLD)")
	ErrReconcileOnlyFreeze      = errors.New("solvency: site is in RECONCILE_ONLY full-write freeze")
	ErrInvalidSiteCode          = errors.New("solvency: invalid site_code")
	ErrInvalidRail              = errors.New("solvency: invalid rail (must be FIAT or CRYPTO_USDT)")
	ErrSiteMismatch             = errors.New("solvency: site_code mismatch between site solvency and rail cover bucket")
	ErrInvalidAmount            = errors.New("solvency: amount must be non-negative (or positive where required)")
	ErrNegativeBucket           = errors.New("solvency: operation would drive a solvency bucket negative")
	ErrIntegerOverflow          = errors.New("solvency: integer overflow")
	ErrDuplicateDrawOrderID     = errors.New("solvency: draw_order_id already reserved or settled")
	ErrDrawReservationNotFound  = errors.New("solvency: pre-reserved draw order not found")
	ErrDrawSettlementExceedsCap = errors.New("solvency: actual draw liability exceeds pre-reserved worst-case delta")
)

type Rail string

const (
	RailFiat       Rail = "FIAT"
	RailCryptoUSDT Rail = "CRYPTO_USDT"
)

func ValidRail(r Rail) bool {
	return r == RailFiat || r == RailCryptoUSDT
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

// SiteState represents a single country site's atomic treasury solvency state (br_treasury_solvency).
// Invariant T0-2: TotalCashLiability = EligibleKept + LockedPromo + OrderPreReserved + InflightPayouts + HoldPayables + UnprocuredFuturesExposure.
type SiteState struct {
	SiteCode                          string
	UnencumberedReserveMicroUSD       int64
	EligibleKeptCeilingMicroUSD       int64
	LockedPromoCeilingMicroUSD        int64
	OrderPreReservedMicroUSD          int64
	InflightPayoutsMicroUSD           int64
	HoldPayablesMicroUSD              int64
	UnprocuredFuturesExposureMicroUSD int64
	ReconcileOnly                     bool
	Version                           int64
}

func (s SiteState) TotalCashLiabilityBig() *big.Int {
	total := big.NewInt(s.EligibleKeptCeilingMicroUSD)
	total.Add(total, big.NewInt(s.LockedPromoCeilingMicroUSD))
	total.Add(total, big.NewInt(s.OrderPreReservedMicroUSD))
	total.Add(total, big.NewInt(s.InflightPayoutsMicroUSD))
	total.Add(total, big.NewInt(s.HoldPayablesMicroUSD))
	total.Add(total, big.NewInt(s.UnprocuredFuturesExposureMicroUSD))
	return total
}

func (s SiteState) TotalCashLiabilityMicroUSD() (int64, error) {
	tot := s.TotalCashLiabilityBig()
	if !tot.IsInt64() {
		return 0, ErrIntegerOverflow
	}
	return tot.Int64(), nil
}

// HasSufficientCover verifies 10 * UnencumberedReserve >= 11 * TotalCashLiability (>= 110%) via exact *big.Int.
func (s SiteState) HasSufficientCover() bool {
	if s.UnencumberedReserveMicroUSD < 0 ||
		s.EligibleKeptCeilingMicroUSD < 0 ||
		s.LockedPromoCeilingMicroUSD < 0 ||
		s.OrderPreReservedMicroUSD < 0 ||
		s.InflightPayoutsMicroUSD < 0 ||
		s.HoldPayablesMicroUSD < 0 ||
		s.UnprocuredFuturesExposureMicroUSD < 0 {
		return false
	}
	lhs := new(big.Int).Mul(big.NewInt(s.UnencumberedReserveMicroUSD), big.NewInt(10))
	rhs := new(big.Int).Mul(s.TotalCashLiabilityBig(), big.NewInt(11))
	return lhs.Cmp(rhs) >= 0
}

// RailCoverBucket models per-(site_code, rail) reserve and committed cash liability (br_rail_cover_buckets).
type RailCoverBucket struct {
	SiteCode                    string
	Rail                        Rail
	UnencumberedReserveMicroUSD int64
	CommittedLiabilityMicroUSD  int64
	Version                     int64
}

// HasSufficientCover verifies 10 * UnencumberedReserve >= 11 * CommittedLiability (>= 110%) via exact *big.Int.
func (b RailCoverBucket) HasSufficientCover() bool {
	if b.UnencumberedReserveMicroUSD < 0 || b.CommittedLiabilityMicroUSD < 0 {
		return false
	}
	lhs := new(big.Int).Mul(big.NewInt(b.UnencumberedReserveMicroUSD), big.NewInt(10))
	rhs := new(big.Int).Mul(big.NewInt(b.CommittedLiabilityMicroUSD), big.NewInt(11))
	return lhs.Cmp(rhs) >= 0
}

// CheckDualCover atomically verifies BOTH site-wide Cover >= 110% AND target rail Cover >= 110% (Invariant T0-2).
func CheckDualCover(site SiteState, rail RailCoverBucket, addedSiteLiability, addedRailLiability int64) (SiteState, RailCoverBucket, error) {
	if !ValidSiteCode(site.SiteCode) || !ValidSiteCode(rail.SiteCode) {
		return site, rail, ErrInvalidSiteCode
	}
	if site.SiteCode != rail.SiteCode {
		return site, rail, ErrSiteMismatch
	}
	if !ValidRail(rail.Rail) {
		return site, rail, ErrInvalidRail
	}
	if site.ReconcileOnly {
		return site, rail, ErrReconcileOnlyFreeze
	}
	if addedSiteLiability < 0 || addedRailLiability < 0 {
		return site, rail, ErrInvalidAmount
	}

	nextSite := site
	var err error
	if nextSite.OrderPreReservedMicroUSD, err = checkedAdd(nextSite.OrderPreReservedMicroUSD, addedSiteLiability); err != nil {
		return site, rail, err
	}
	nextRail := rail
	if nextRail.CommittedLiabilityMicroUSD, err = checkedAdd(nextRail.CommittedLiabilityMicroUSD, addedRailLiability); err != nil {
		return site, rail, err
	}

	if !nextSite.HasSufficientCover() || !nextRail.HasSufficientCover() {
		return site, rail, ErrSolvencyGuardHold
	}
	nextSite.Version++
	nextRail.Version++
	return nextSite, nextRail, nil
}

// MaxOutcomeLiabilityDelta computes the worst-case liability delta across all possible draw outcomes.
func MaxOutcomeLiabilityDelta(outcomes [][]int64) (int64, error) {
	var maxDelta int64
	for _, omega := range outcomes {
		var sum int64
		for _, itemCap := range omega {
			if itemCap < 0 {
				return 0, ErrInvalidAmount
			}
			next, err := checkedAdd(sum, itemCap)
			if err != nil {
				return 0, err
			}
			sum = next
		}
		if sum > maxDelta {
			maxDelta = sum
		}
	}
	return maxDelta, nil
}

func checkedAdd(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, ErrIntegerOverflow
	}
	return a + b, nil
}

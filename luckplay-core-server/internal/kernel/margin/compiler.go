package margin

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"math/big"
	"sort"
	"strings"
)

const (
	TotalWeightScale              int64 = 100_000_000
	DefaultRebateEnvelopePermille int64 = 24 // 2.4% default inline rebate envelope
	MinNetMarginPermille          int64 = 55 // 5.5% mandatory kernel net margin floor (T0-5)
	MinOripaTopPrizeTickets       int64 = 3
)

var (
	ErrNegativeOrZeroValue    = errors.New("margin: prices, weights, warehouse_id, and costs must be valid non-negative integers")
	ErrSKUUnresolvedOrBlocked = errors.New("margin: pool item SKU is UNRESOLVED or disabled_for_gacha")
	ErrSingletonForbidden     = errors.New("margin: singleton qty=1 forbidden in VENDING or PVP pool")
	ErrOripaInvalidShoe       = errors.New("margin: ORIPA requires >= 3 top prizes and a dedicated Last One item")
	ErrWeightSumMismatch      = errors.New("margin: item weights must sum to exact 100,000,000")
	ErrDuplicatePoolItem      = errors.New("margin: duplicate pool item in pool definition")
	ErrNoSitePricing          = errors.New("margin: at least one valid site pricing spec is required")
	ErrDuplicateSitePricing   = errors.New("margin: duplicate site_code in site pricing specs")
	ErrInvalidCurrency        = errors.New("margin: invalid ISO-4217 currency code")
	ErrMissingCurrencyItemCap = errors.New("margin: pool item missing local CurrencyItemCap for published site currency")
	ErrMarginFloorViolation   = errors.New("margin: configured target margin permille is below mandatory 5.5% floor (55 permille)")
	ErrInsufficientNetMargin  = errors.New("margin: net margin below required floor/target (T0-5)")
	ErrStrategyAUnsolvable    = errors.New("margin: Strategy A auto-rebalance unsolvable, held for manual review")
)

type PackMode string

const (
	PackModeVending PackMode = "VENDING"
	PackModeOripa   PackMode = "ORIPA"
	PackModePvP     PackMode = "PVP"
)

// CurrencyItemCap holds per-currency local minor-unit cost bounds for an item.
type CurrencyItemCap struct {
	Currency               string
	MaxLandedDeliverMinor  int64
	CompiledMaxCashMinor   int64
	CompiledMaxCreditMinor int64
	ApprovedPrevMinor      int64 // Futures out-of-stock guaranteed compensation floor in local minor units
}

type PoolItemInput struct {
	SKUId                     int64
	WarehouseID               int64
	PricingResolved           bool
	IsFutures                 bool
	ApprovedPrevMicroUSD      int64
	ApprovedPriceVersion      int64
	DisabledForGacha          bool
	IsSingleton               bool
	IsTopPrize                bool
	IsLastOne                 bool
	Weight                    int64
	OripaTicketCount          int64
	MaxLandedDeliverMicroUSD  int64
	CompiledMaxCashMicroUSD   int64
	CompiledMaxCreditMicroUSD int64
	CurrencyCaps              []CurrencyItemCap
}

// SitePackPricing defines per-site pricing and configurable margin/rebate parameters.
// TargetMarginPermille == 0 defaults to MinNetMarginPermille (55 = 5.5%).
// Values in (0, 55) are rejected with ErrMarginFloorViolation.
// RebateEnvelopePermille == 0 defaults to DefaultRebateEnvelopePermille (24 = 2.4%) unless ZeroRebateExplicit is true.
type SitePackPricing struct {
	SiteCode               string
	Currency               string
	PackPriceMinor         int64
	MaxDepositFeeMinor     int64
	PackPriceMicroUSD      int64
	MaxDepositFeeMicroUSD  int64
	TargetMarginPermille   int64
	RebateEnvelopePermille int64
	ZeroRebateExplicit     bool
}

type CompilePoolRequest struct {
	PackID     int64
	PackMode   PackMode
	VersionNo  int64
	Items      []PoolItemInput
	SitePrices []SitePackPricing
}

type CompiledPoolItem struct {
	SKUId                            int64
	WarehouseID                      int64
	Weight                           int64
	TicketRangeStart                 int64 // Inclusive 1-based ticket start (VENDING/PVP)
	TicketRangeEnd                   int64 // Inclusive 1-based ticket end (VENDING/PVP)
	OripaTicketCount                 int64
	IsTopPrize                       bool
	IsLastOne                        bool
	CMaxMicroUSD                     int64
	OutOfStockGuaranteedCompMicroUSD int64
	ApprovedPriceVersion             int64
	CompiledMaxCashMicroUSD          int64
	CompiledMaxCreditMicroUSD        int64
	CurrencyCaps                     []CurrencyItemCap
}

type CompiledPoolVersion struct {
	PackID            int64
	PackMode          PackMode
	VersionNo         int64
	PoolHash          string
	TotalWeight       int64
	OripaTotalTickets int64
	LastOneSKUId      int64
	ExpectedCostUSD   int64
	Items             []CompiledPoolItem
}

func isValidSiteCode(s string) bool {
	if len(s) < 2 || len(s) > 16 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func isValidCurrency(c string) bool {
	if len(c) != 3 {
		return false
	}
	for i := 0; i < 3; i++ {
		if c[i] < 'A' || c[i] > 'Z' {
			return false
		}
	}
	return true
}

// ComputeItemCMax computes max(landedDeliverCost, compiledMaxCash, compiledMaxCredit) using exact integers.
func ComputeItemCMax(landedDeliverCost, compiledMaxCash, compiledMaxCredit int64) (int64, error) {
	if landedDeliverCost < 0 || compiledMaxCash < 0 || compiledMaxCredit < 0 {
		return 0, ErrNegativeOrZeroValue
	}
	cMax := landedDeliverCost
	if compiledMaxCash > cMax {
		cMax = compiledMaxCash
	}
	if compiledMaxCredit > cMax {
		cMax = compiledMaxCredit
	}
	return cMax, nil
}

func resolveMarginAndRebate(sp SitePackPricing) (marginPermille, rebatePermille int64, err error) {
	if sp.TargetMarginPermille < 0 || sp.RebateEnvelopePermille < 0 {
		return 0, 0, ErrNegativeOrZeroValue
	}
	if sp.TargetMarginPermille == 0 {
		marginPermille = MinNetMarginPermille
	} else if sp.TargetMarginPermille < MinNetMarginPermille {
		return 0, 0, ErrMarginFloorViolation
	} else {
		marginPermille = sp.TargetMarginPermille
	}

	if sp.RebateEnvelopePermille == 0 && !sp.ZeroRebateExplicit {
		rebatePermille = DefaultRebateEnvelopePermille
	} else {
		rebatePermille = sp.RebateEnvelopePermille
	}

	if rebatePermille < 0 || marginPermille >= 1000 || rebatePermille >= 1000 || marginPermille >= 1000-rebatePermille {
		return 0, 0, ErrInsufficientNetMargin
	}
	return marginPermille, rebatePermille, nil
}

// checkExactMarginInequality verifies with pure *big.Int cross-multiplication:
// P - MaxDepositFee - (costNumerator / denominator) - (rebatePermille/1000)*P >= (marginPermille/1000)*P
// <=> ((1000 - rebatePermille - marginPermille)*P - 1000*MaxDepositFee) * denominator >= 1000 * costNumerator.
func checkExactMarginInequality(price, maxDepositFee, marginPermille, rebatePermille int64, costNumerator, denominator *big.Int) error {
	if price <= 0 || maxDepositFee < 0 || denominator == nil || denominator.Sign() <= 0 || costNumerator == nil || costNumerator.Sign() < 0 {
		return ErrNegativeOrZeroValue
	}
	if marginPermille < MinNetMarginPermille {
		return ErrMarginFloorViolation
	}
	if rebatePermille < 0 || marginPermille >= 1000 || rebatePermille >= 1000 || marginPermille >= 1000-rebatePermille {
		return ErrInsufficientNetMargin
	}
	netCostCeilingPermille := 1000 - rebatePermille - marginPermille
	if maxDepositFee >= price {
		return ErrInsufficientNetMargin
	}

	pBig := big.NewInt(price)
	fBig := big.NewInt(maxDepositFee)

	lhsTerm := new(big.Int).Mul(big.NewInt(netCostCeilingPermille), pBig)
	lhsFee := new(big.Int).Mul(big.NewInt(1000), fBig)
	lhsTerm.Sub(lhsTerm, lhsFee)
	if lhsTerm.Sign() < 0 {
		return ErrInsufficientNetMargin
	}
	lhs := new(big.Int).Mul(lhsTerm, denominator)
	rhs := new(big.Int).Mul(big.NewInt(1000), costNumerator)
	if lhs.Cmp(rhs) < 0 {
		return ErrInsufficientNetMargin
	}
	return nil
}

// CompilePoolVersion validates SKU eligibility, singleton/Oripa constraints, exact multi-country
// net margin >= max(5.5%, site TargetMarginPermille) in both USD anchor and local minor currency,
// assigns contiguous [1..100,000,000] ticket ranges, and emits a canonical byte-reproducible PoolHash.
func CompilePoolVersion(req CompilePoolRequest) (CompiledPoolVersion, error) {
	if req.PackID <= 0 || req.VersionNo <= 0 || len(req.Items) == 0 {
		return CompiledPoolVersion{}, ErrNegativeOrZeroValue
	}
	if req.PackMode != PackModeVending && req.PackMode != PackModeOripa && req.PackMode != PackModePvP {
		return CompiledPoolVersion{}, ErrNegativeOrZeroValue
	}
	if len(req.SitePrices) == 0 {
		return CompiledPoolVersion{}, ErrNoSitePricing
	}

	compiledItems := make([]CompiledPoolItem, 0, len(req.Items))
	var weightSum, oripaTickets, topPrizeTickets, lastOneSKU int64
	var lastOneCount int

	for _, in := range req.Items {
		if in.SKUId <= 0 || in.WarehouseID <= 0 {
			return CompiledPoolVersion{}, ErrNegativeOrZeroValue
		}
		if !in.PricingResolved || in.DisabledForGacha {
			return CompiledPoolVersion{}, ErrSKUUnresolvedOrBlocked
		}
		if in.IsSingleton && (req.PackMode == PackModeVending || req.PackMode == PackModePvP) {
			return CompiledPoolVersion{}, ErrSingletonForbidden
		}
		cMaxUSD, err := ComputeItemCMax(in.MaxLandedDeliverMicroUSD, in.CompiledMaxCashMicroUSD, in.CompiledMaxCreditMicroUSD)
		if err != nil {
			return CompiledPoolVersion{}, err
		}

		var compensationUSD, approvedVersion int64
		if in.IsFutures {
			if in.ApprovedPrevMicroUSD <= 0 || in.ApprovedPriceVersion <= 0 {
				return CompiledPoolVersion{}, ErrNegativeOrZeroValue
			}
			compensationUSD = in.ApprovedPrevMicroUSD
			approvedVersion = in.ApprovedPriceVersion
			if compensationUSD > cMaxUSD {
				cMaxUSD = compensationUSD
			}
		}

		sortedCaps := make([]CurrencyItemCap, len(in.CurrencyCaps))
		for i, cc := range in.CurrencyCaps {
			cc.Currency = strings.ToUpper(strings.TrimSpace(cc.Currency))
			if !isValidCurrency(cc.Currency) {
				return CompiledPoolVersion{}, fmt.Errorf("%w: %q", ErrInvalidCurrency, cc.Currency)
			}
			sortedCaps[i] = cc
		}
		sort.Slice(sortedCaps, func(i, j int) bool { return sortedCaps[i].Currency < sortedCaps[j].Currency })
		for i, cc := range sortedCaps {
			if i > 0 && sortedCaps[i-1].Currency == cc.Currency {
				return CompiledPoolVersion{}, fmt.Errorf("%w: duplicate %s cap", ErrMissingCurrencyItemCap, cc.Currency)
			}
			if in.IsFutures && cc.ApprovedPrevMinor <= 0 {
				return CompiledPoolVersion{}, ErrNegativeOrZeroValue
			}
			if !in.IsFutures {
				sortedCaps[i].ApprovedPrevMinor = 0
			}
			if _, err := ComputeItemCMax(cc.MaxLandedDeliverMinor, cc.CompiledMaxCashMinor, cc.CompiledMaxCreditMinor); err != nil {
				return CompiledPoolVersion{}, err
			}
		}

		if req.PackMode == PackModeOripa {
			if in.IsLastOne {
				lastOneCount++
				lastOneSKU = in.SKUId
			} else {
				if in.OripaTicketCount <= 0 {
					return CompiledPoolVersion{}, ErrNegativeOrZeroValue
				}
				if oripaTickets > math.MaxInt64-in.OripaTicketCount {
					return CompiledPoolVersion{}, ErrOripaInvalidShoe
				}
				oripaTickets += in.OripaTicketCount
				if in.IsTopPrize {
					if topPrizeTickets > math.MaxInt64-in.OripaTicketCount {
						return CompiledPoolVersion{}, ErrOripaInvalidShoe
					}
					topPrizeTickets += in.OripaTicketCount
				}
			}
		} else {
			if in.IsLastOne || in.Weight <= 0 {
				return CompiledPoolVersion{}, ErrNegativeOrZeroValue
			}
			if in.Weight > TotalWeightScale || weightSum > TotalWeightScale-in.Weight {
				return CompiledPoolVersion{}, ErrWeightSumMismatch
			}
			weightSum += in.Weight
		}

		compiledItems = append(compiledItems, CompiledPoolItem{
			SKUId:                            in.SKUId,
			WarehouseID:                      in.WarehouseID,
			Weight:                           in.Weight,
			OripaTicketCount:                 in.OripaTicketCount,
			IsTopPrize:                       in.IsTopPrize,
			IsLastOne:                        in.IsLastOne,
			CMaxMicroUSD:                     cMaxUSD,
			OutOfStockGuaranteedCompMicroUSD: compensationUSD,
			ApprovedPriceVersion:             approvedVersion,
			CompiledMaxCashMicroUSD:          in.CompiledMaxCashMicroUSD,
			CompiledMaxCreditMicroUSD:        in.CompiledMaxCreditMicroUSD,
			CurrencyCaps:                     sortedCaps,
		})
	}

	var denom *big.Int
	if req.PackMode == PackModeOripa {
		if topPrizeTickets < MinOripaTopPrizeTickets || lastOneCount != 1 || oripaTickets <= 0 {
			return CompiledPoolVersion{}, ErrOripaInvalidShoe
		}
		denom = big.NewInt(oripaTickets)
	} else {
		if weightSum != TotalWeightScale {
			return CompiledPoolVersion{}, ErrWeightSumMismatch
		}
		denom = big.NewInt(TotalWeightScale)
	}

	sort.Slice(compiledItems, func(i, j int) bool {
		if compiledItems[i].SKUId != compiledItems[j].SKUId {
			return compiledItems[i].SKUId < compiledItems[j].SKUId
		}
		if compiledItems[i].IsLastOne != compiledItems[j].IsLastOne {
			return !compiledItems[i].IsLastOne && compiledItems[j].IsLastOne
		}
		return compiledItems[i].WarehouseID < compiledItems[j].WarehouseID
	})

	// Reject duplicate item tuples and assign contiguous [1..100,000,000] ticket ranges for VENDING/PVP.
	var cursor int64 = 1
	for i := range compiledItems {
		if i > 0 &&
			compiledItems[i].SKUId == compiledItems[i-1].SKUId &&
			compiledItems[i].IsLastOne == compiledItems[i-1].IsLastOne &&
			compiledItems[i].WarehouseID == compiledItems[i-1].WarehouseID {
			return CompiledPoolVersion{}, ErrDuplicatePoolItem
		}
		if req.PackMode != PackModeOripa {
			compiledItems[i].TicketRangeStart = cursor
			compiledItems[i].TicketRangeEnd = cursor + compiledItems[i].Weight - 1
			cursor = compiledItems[i].TicketRangeEnd + 1
		}
	}

	usdCostNum := new(big.Int)
	for _, it := range compiledItems {
		mult := it.Weight
		if req.PackMode == PackModeOripa {
			if it.IsLastOne {
				mult = 1
			} else {
				mult = it.OripaTicketCount
			}
		}
		usdCostNum.Add(usdCostNum, new(big.Int).Mul(big.NewInt(mult), big.NewInt(it.CMaxMicroUSD)))
	}

	seenSites := make(map[string]bool, len(req.SitePrices))
	for _, rawSP := range req.SitePrices {
		siteCode := strings.ToUpper(strings.TrimSpace(rawSP.SiteCode))
		currency := strings.ToUpper(strings.TrimSpace(rawSP.Currency))
		if !isValidSiteCode(siteCode) {
			return CompiledPoolVersion{}, ErrNoSitePricing
		}
		if !isValidCurrency(currency) {
			return CompiledPoolVersion{}, fmt.Errorf("%w: %q", ErrInvalidCurrency, rawSP.Currency)
		}
		if seenSites[siteCode] {
			return CompiledPoolVersion{}, fmt.Errorf("%w: %s", ErrDuplicateSitePricing, siteCode)
		}
		seenSites[siteCode] = true

		marginPermille, rebatePermille, err := resolveMarginAndRebate(rawSP)
		if err != nil {
			return CompiledPoolVersion{}, fmt.Errorf("%w: site %s", err, siteCode)
		}

		if err := checkExactMarginInequality(rawSP.PackPriceMicroUSD, rawSP.MaxDepositFeeMicroUSD, marginPermille, rebatePermille, usdCostNum, denom); err != nil {
			return CompiledPoolVersion{}, fmt.Errorf("%w: USD anchor check failed for %s (%s)", err, siteCode, currency)
		}

		// Every published site currency MUST have explicit local minor-unit caps on EVERY item.
		localNum := new(big.Int)
		for _, it := range compiledItems {
			var found *CurrencyItemCap
			for idx := range it.CurrencyCaps {
				if it.CurrencyCaps[idx].Currency == currency {
					found = &it.CurrencyCaps[idx]
					break
				}
			}
			if found == nil {
				return CompiledPoolVersion{}, fmt.Errorf("%w: sku %d missing %s cap", ErrMissingCurrencyItemCap, it.SKUId, currency)
			}
			cMaxMinor, err := ComputeItemCMax(found.MaxLandedDeliverMinor, found.CompiledMaxCashMinor, found.CompiledMaxCreditMinor)
			if err != nil {
				return CompiledPoolVersion{}, err
			}
			if found.ApprovedPrevMinor > cMaxMinor {
				cMaxMinor = found.ApprovedPrevMinor
			}
			mult := it.Weight
			if req.PackMode == PackModeOripa {
				if it.IsLastOne {
					mult = 1
				} else {
					mult = it.OripaTicketCount
				}
			}
			localNum.Add(localNum, new(big.Int).Mul(big.NewInt(mult), big.NewInt(cMaxMinor)))
		}
		if err := checkExactMarginInequality(rawSP.PackPriceMinor, rawSP.MaxDepositFeeMinor, marginPermille, rebatePermille, localNum, denom); err != nil {
			return CompiledPoolVersion{}, fmt.Errorf("%w: local minor check failed for %s (%s)", err, siteCode, currency)
		}
	}

	expUSD := new(big.Int).Div(usdCostNum, denom).Int64()
	hash := computeCanonicalPoolHash(req.PackID, req.PackMode, req.VersionNo, weightSum, oripaTickets, lastOneSKU, compiledItems)

	return CompiledPoolVersion{
		PackID:            req.PackID,
		PackMode:          req.PackMode,
		VersionNo:         req.VersionNo,
		PoolHash:          hash,
		TotalWeight:       weightSum,
		OripaTotalTickets: oripaTickets,
		LastOneSKUId:      lastOneSKU,
		ExpectedCostUSD:   expUSD,
		Items:             compiledItems,
	}, nil
}

func computeCanonicalPoolHash(
	packID int64,
	mode PackMode,
	versionNo, totalWeight, oripaTickets, lastOneSKU int64,
	items []CompiledPoolItem,
) string {
	var b strings.Builder
	fmt.Fprintf(&b, "luckplay:pool:v1|pack=%d|mode=%s|ver=%d|w=%d|oripa=%d|last=%d",
		packID, mode, versionNo, totalWeight, oripaTickets, lastOneSKU)
	for _, it := range items {
		fmt.Fprintf(&b, "|item:%d:wh=%d:w=%d:r=%d-%d:t=%d:top=%t:lo=%t:cmax=%d:cash=%d:cred=%d",
			it.SKUId, it.WarehouseID, it.Weight, it.TicketRangeStart, it.TicketRangeEnd, it.OripaTicketCount,
			it.IsTopPrize, it.IsLastOne, it.CMaxMicroUSD, it.CompiledMaxCashMicroUSD, it.CompiledMaxCreditMicroUSD)
		if it.OutOfStockGuaranteedCompMicroUSD > 0 {
			fmt.Fprintf(&b, "|compensation=%d:valuation=%d", it.OutOfStockGuaranteedCompMicroUSD, it.ApprovedPriceVersion)
		}
		for _, cc := range it.CurrencyCaps {
			fmt.Fprintf(&b, "[%d:%s:%d:%d:%d]", len(cc.Currency), cc.Currency, cc.MaxLandedDeliverMinor, cc.CompiledMaxCashMinor, cc.CompiledMaxCreditMinor)
			if it.OutOfStockGuaranteedCompMicroUSD > 0 {
				fmt.Fprintf(&b, "[compensation=%d]", cc.ApprovedPrevMinor)
			}
		}
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:])
}

package packstudio

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"sort"
	"strings"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

func pow10Big(dec uint8) *big.Int {
	p := big.NewInt(1)
	ten := big.NewInt(10)
	for i := uint8(0); i < dec; i++ {
		p.Mul(p, ten)
	}
	return p
}

func divExact(num, den *big.Int, roundUp bool) (int64, error) {
	if den.Sign() <= 0 || num.Sign() < 0 {
		return 0, ErrInvalidInput
	}
	q, r := new(big.Int).QuoRem(num, den, new(big.Int))
	if roundUp && r.Sign() > 0 {
		q.Add(q, big.NewInt(1))
	}
	if !q.IsInt64() {
		return 0, fmt.Errorf("%w: integer overflow during conversion", ErrInvalidInput)
	}
	return q.Int64(), nil
}

// ConvertMinorToMicroUSD converts local minor currency units to micro_usd using pure *big.Int.
// Formula: micro_usd = amountMinor * 1e6 * RateScale / (10^decimals * rateMicro).
func ConvertMinorToMicroUSD(amountMinor uint64, currency string, decimals uint8, rateMicro int64, roundUp bool) (int64, error) {
	if decimals > 6 {
		return 0, fmt.Errorf("%w: currency decimals > 6", ErrInvalidInput)
	}
	if amountMinor == 0 {
		return 0, nil
	}
	amt := new(big.Int).SetUint64(amountMinor)
	scale := pow10Big(decimals)
	if strings.ToUpper(strings.TrimSpace(currency)) == "USD" {
		num := new(big.Int).Mul(amt, big.NewInt(1_000_000))
		return divExact(num, scale, roundUp)
	}
	if rateMicro <= 0 {
		return 0, fmt.Errorf("%w: invalid FX rate %d", ErrSiteNotConfigured, rateMicro)
	}
	num := new(big.Int).Mul(amt, big.NewInt(1_000_000))
	num.Mul(num, big.NewInt(fxrates.RateScale))
	den := new(big.Int).Mul(scale, big.NewInt(rateMicro))
	return divExact(num, den, roundUp)
}

// ConvertMicroUSDToMinor converts micro_usd to local minor units using pure *big.Int.
// Formula: minor = microUSD * 10^decimals * rateMicro / (1e6 * RateScale).
func ConvertMicroUSDToMinor(microUSD uint64, currency string, decimals uint8, rateMicro int64, roundUp bool) (int64, error) {
	if decimals > 6 {
		return 0, fmt.Errorf("%w: currency decimals > 6", ErrInvalidInput)
	}
	if microUSD == 0 {
		return 0, nil
	}
	amt := new(big.Int).SetUint64(microUSD)
	scale := pow10Big(decimals)
	if strings.ToUpper(strings.TrimSpace(currency)) == "USD" {
		num := new(big.Int).Mul(amt, scale)
		return divExact(num, big.NewInt(1_000_000), roundUp)
	}
	if rateMicro <= 0 {
		return 0, fmt.Errorf("%w: invalid FX rate %d", ErrSiteNotConfigured, rateMicro)
	}
	num := new(big.Int).Mul(amt, scale)
	num.Mul(num, big.NewInt(rateMicro))
	den := new(big.Int).Mul(big.NewInt(1_000_000), big.NewInt(fxrates.RateScale))
	return divExact(num, den, roundUp)
}

// convertSameOrUSDCostToMinor converts a warehouse cost/budget into target site local minor units conservatively (ceil).
// Returns (minor, true) if exact conversion is available; (0, false) if cost is in an unrelated unmapped currency.
func convertCostToSiteMinor(costMinor uint64, costCurrency string, costPrec uint8, dstCurrency string, dstDec uint8, dstSellRateMicro int64) (int64, bool, error) {
	if costMinor == 0 {
		return 0, false, nil
	}
	srcCcy := strings.ToUpper(strings.TrimSpace(costCurrency))
	dstCcy := strings.ToUpper(strings.TrimSpace(dstCurrency))
	if srcCcy == dstCcy {
		amt := new(big.Int).SetUint64(costMinor)
		if dstDec >= costPrec {
			amt.Mul(amt, pow10Big(dstDec-costPrec))
			if !amt.IsInt64() {
				return 0, false, ErrInvalidInput
			}
			return amt.Int64(), true, nil
		}
		v, err := divExact(amt, pow10Big(costPrec-dstDec), true)
		return v, true, err
	}
	if srcCcy == "USD" {
		usdMicro, err := ConvertMinorToMicroUSD(costMinor, "USD", costPrec, fxrates.RateScale, true)
		if err != nil {
			return 0, false, err
		}
		v, err := ConvertMicroUSDToMinor(uint64(usdMicro), dstCcy, dstDec, dstSellRateMicro, true)
		return v, true, err
	}
	return 0, false, nil
}

func mulPermilleCeil(amount int64, permille int64) (int64, error) {
	if amount < 0 || permille < 0 {
		return 0, ErrInvalidInput
	}
	num := new(big.Int).Mul(big.NewInt(amount), big.NewInt(permille))
	return divExact(num, big.NewInt(1000), true)
}

// ValidateDraftPoolConfig validates basic tier count (3..6), uniqueness, and SKU references.
func ValidateDraftPoolConfig(cfg DraftPoolConfig) error {
	mode := cfg.WeightMode
	if mode == "" {
		mode = WeightModeInverseValue
	}
	if mode != WeightModeEqualInTier && mode != WeightModeInverseValue && mode != WeightModeManual {
		return fmt.Errorf("%w: weight_mode must be EQUAL_IN_TIER, INVERSE_VALUE or MANUAL", ErrInvalidInput)
	}
	usesTierWeights := mode == WeightModeEqualInTier || mode == WeightModeInverseValue
	if len(cfg.Tiers) < MinTiers || len(cfg.Tiers) > MaxTiers {
		return fmt.Errorf("%w: tiers count must be between %d and %d", ErrInvalidInput, MinTiers, MaxTiers)
	}
	if len(cfg.Items) == 0 || len(cfg.Items) > MaxPoolItems {
		return fmt.Errorf("%w: pool items count must be between 1 and %d", ErrInvalidInput, MaxPoolItems)
	}
	tierSet := make(map[string]DraftTier, len(cfg.Tiers))
	var tierWeightSum int64
	for _, t := range cfg.Tiers {
		tc := strings.ToUpper(strings.TrimSpace(t.TierCode))
		if tc == "" || len(tc) > 32 {
			return fmt.Errorf("%w: tier_code is required (max 32 chars)", ErrInvalidInput)
		}
		if _, dup := tierSet[tc]; dup {
			return fmt.Errorf("%w: duplicate tier_code %q", ErrInvalidInput, tc)
		}
		if usesTierWeights {
			if t.TargetWeight <= 0 || tierWeightSum > margin.TotalWeightScale-t.TargetWeight {
				return fmt.Errorf("%w: tier %q target_weight must be positive", ErrPoolWeights, tc)
			}
			tierWeightSum += t.TargetWeight
		}
		tierSet[tc] = t
	}
	if usesTierWeights && tierWeightSum != margin.TotalWeightScale {
		return fmt.Errorf("%w: tier target_weight sum must equal %d, got %d", ErrPoolWeights, margin.TotalWeightScale, tierWeightSum)
	}

	seenItem := make(map[string]struct{}, len(cfg.Items))
	tierItemCounts := make(map[string]int, len(cfg.Tiers))
	var manualSum int64
	for _, it := range cfg.Items {
		if it.SKUID == 0 || it.WarehouseID == 0 {
			return fmt.Errorf("%w: each pool item requires sku_id and warehouse_id", ErrInvalidInput)
		}
		tc := strings.ToUpper(strings.TrimSpace(it.TierCode))
		if _, ok := tierSet[tc]; !ok {
			return fmt.Errorf("%w: item sku %s references unknown tier_code %q", ErrInvalidInput, it.SKUID, tc)
		}
		key := whSKUKey(it.WarehouseID, it.SKUID)
		if _, dup := seenItem[key]; dup {
			return fmt.Errorf("%w: duplicate (warehouse_id, sku_id) %s in pool", ErrInvalidInput, key)
		}
		seenItem[key] = struct{}{}
		tierItemCounts[tc]++
		if mode == WeightModeManual {
			if it.ManualWeight <= 0 || manualSum > margin.TotalWeightScale-it.ManualWeight {
				return fmt.Errorf("%w: manual_weight for sku %s must be >= 1", ErrPoolWeights, it.SKUID)
			}
			manualSum += it.ManualWeight
		}
	}
	for tc, t := range tierSet {
		cnt := tierItemCounts[tc]
		if cnt == 0 {
			return fmt.Errorf("%w: tier %q has no SKUs assigned", ErrInvalidInput, tc)
		}
		if usesTierWeights && int64(cnt) > t.TargetWeight {
			return fmt.Errorf("%w: tier %q has %d SKUs exceeding its target_weight %d", ErrPoolWeights, tc, cnt, t.TargetWeight)
		}
	}
	if mode == WeightModeManual && manualSum != margin.TotalWeightScale {
		return fmt.Errorf("%w: manual_weight sum must equal %d, got %d", ErrPoolWeights, margin.TotalWeightScale, manualSum)
	}
	return nil
}

// DistributeInverseValueWeights assigns exact integer weights summing to 100,000,000 using pure integer math:
//   - EQUAL_IN_TIER: splits each tier's target_weight equally across its SKUs (remainder tickets assigned deterministically by sku_id ASC).
//   - INVERSE_VALUE: proportional to 1 / C_max_micro_usd inside each tier using pure *big.Int.
//   - MANUAL: validates and returns each SKU's explicit manual_weight summing strictly to 100,000,000.
func DistributeInverseValueWeights(cfg DraftPoolConfig, cMaxByKey map[string]int64) (map[string]int64, error) {
	if err := ValidateDraftPoolConfig(cfg); err != nil {
		return nil, err
	}
	weights := make(map[string]int64, len(cfg.Items))
	if cfg.WeightMode == WeightModeManual {
		for _, it := range cfg.Items {
			weights[whSKUKey(it.WarehouseID, it.SKUID)] = it.ManualWeight
		}
		return weights, nil
	}

	itemsByTier := make(map[string][]DraftPoolItem, len(cfg.Tiers))
	for _, it := range cfg.Items {
		tc := strings.ToUpper(strings.TrimSpace(it.TierCode))
		itemsByTier[tc] = append(itemsByTier[tc], it)
	}

	var grandTotal int64
	for _, t := range cfg.Tiers {
		tc := strings.ToUpper(strings.TrimSpace(t.TierCode))
		list := itemsByTier[tc]
		sort.Slice(list, func(i, j int) bool {
			if list[i].SKUID != list[j].SKUID {
				return list[i].SKUID < list[j].SKUID
			}
			return list[i].WarehouseID < list[j].WarehouseID
		})
		k := int64(len(list))
		if k == 0 || k > t.TargetWeight {
			return nil, fmt.Errorf("%w: tier %q cannot satisfy min weight 1 per SKU", ErrPoolWeights, tc)
		}

		if cfg.WeightMode == WeightModeEqualInTier {
			base := t.TargetWeight / k
			rem := t.TargetWeight % k
			var allocated int64
			for i, it := range list {
				w := base
				if int64(i) < rem {
					w++
				}
				weights[whSKUKey(it.WarehouseID, it.SKUID)] = w
				allocated += w
			}
			if allocated != t.TargetWeight {
				return nil, fmt.Errorf("%w: tier %q equal weight allocation mismatch", ErrPoolWeights, tc)
			}
			grandTotal += allocated
			continue
		}

		// Reserve 1 ticket per item, then distribute remaining proportionally to 1 / C_max.
		rem := t.TargetWeight - k
		if rem == 0 {
			for _, it := range list {
				weights[whSKUKey(it.WarehouseID, it.SKUID)] = 1
			}
			grandTotal += t.TargetWeight
			continue
		}

		// Compute product P = prod(cMax_j) using *big.Int so S_i = P / cMax_i is exact integer proportional to 1/cMax_i.
		prod := big.NewInt(1)
		cVals := make([]int64, len(list))
		lowestIdx := 0
		for i, it := range list {
			c := cMaxByKey[whSKUKey(it.WarehouseID, it.SKUID)]
			if c <= 0 {
				return nil, fmt.Errorf("%w: non-positive c_max for sku %s", ErrInvalidInput, it.SKUID)
			}
			cVals[i] = c
			prod.Mul(prod, big.NewInt(c))
			if c < cVals[lowestIdx] {
				lowestIdx = i
			}
		}

		scores := make([]*big.Int, len(list))
		scoreSum := new(big.Int)
		for i, c := range cVals {
			s := new(big.Int).Quo(prod, big.NewInt(c))
			scores[i] = s
			scoreSum.Add(scoreSum, s)
		}

		remBig := big.NewInt(rem)
		var allocated int64
		for i, it := range list {
			extraBig := new(big.Int).Quo(new(big.Int).Mul(remBig, scores[i]), scoreSum)
			if !extraBig.IsInt64() {
				return nil, fmt.Errorf("%w: weight overflow", ErrPoolWeights)
			}
			w := 1 + extraBig.Int64()
			weights[whSKUKey(it.WarehouseID, it.SKUID)] = w
			allocated += w
		}
		leftover := t.TargetWeight - allocated
		if leftover > 0 {
			lowKey := whSKUKey(list[lowestIdx].WarehouseID, list[lowestIdx].SKUID)
			weights[lowKey] += leftover
			allocated += leftover
		}
		if allocated != t.TargetWeight {
			return nil, fmt.Errorf("%w: tier %q weight allocation mismatch", ErrPoolWeights, tc)
		}
		grandTotal += allocated
	}
	if grandTotal != margin.TotalWeightScale {
		return nil, fmt.Errorf("%w: total allocated weight %d != %d", ErrPoolWeights, grandTotal, margin.TotalWeightScale)
	}
	return weights, nil
}

// applyStagedPricing overlays staged draft pricing (saved while a pack is PUBLISHED without
// mutating live bd_pack_site_listings) onto candidate pack & listings for CompileAndProve.
func applyStagedPricing(pack Pack, listings []PackSiteListing, draft DraftPoolConfig) (Pack, []PackSiteListing) {
	if draft.StagedBasePriceMicroUSD > 0 {
		pack.BasePriceMicroUSD = draft.StagedBasePriceMicroUSD
	}
	if draft.StagedTargetMarginPermille >= uint16(margin.MinNetMarginPermille) {
		pack.TargetMarginPermille = draft.StagedTargetMarginPermille
	}
	outListings := append([]PackSiteListing(nil), listings...)
	if len(draft.StagedListings) == 0 {
		return pack, outListings
	}
	bySite := make(map[string]PackSiteListing, len(outListings))
	for _, l := range outListings {
		bySite[l.SiteCode] = l
	}
	for _, sl := range draft.StagedListings {
		sc := strings.ToUpper(strings.TrimSpace(sl.SiteCode))
		if sc == "" {
			continue
		}
		ex, ok := bySite[sc]
		if !ok {
			ex = PackSiteListing{PackID: pack.ID, SiteCode: sc}
		}
		if sl.PricingMode != "" {
			ex.PricingMode = sl.PricingMode
		}
		if sl.LocalPriceMinor > 0 {
			ex.LocalPriceMinor = sl.LocalPriceMinor
		}
		if sl.SortOrder != 0 {
			ex.SortOrder = sl.SortOrder
		}
		bySite[sc] = ex
	}
	merged := make([]PackSiteListing, 0, len(bySite))
	for _, l := range bySite {
		merged = append(merged, l)
	}
	sort.Slice(merged, func(i, j int) bool { return merged[i].SiteCode < merged[j].SiteCode })
	return pack, merged
}

func isSKUFlaggedSingleton(attrs json.RawMessage) bool {
	if len(attrs) == 0 {
		return false
	}
	var m map[string]any
	if err := json.Unmarshal(attrs, &m); err != nil {
		return false
	}
	v, ok := m["is_singleton"]
	if !ok {
		return false
	}
	b, _ := v.(bool)
	return b
}

// CompileAndProve performs full eligibility verification, exact *big.Int C_max computation across all
// target published sites, deterministic 1e8 weight distribution, kernel/margin compilation (T0-5 >= 5.5%),
// and structured proof generation.
func CompileAndProve(
	pack Pack,
	targetListings []PackSiteListing,
	draft DraftPoolConfig,
	nextVersionNo uint32,
	snap CompileSnapshot,
) (CompileOutput, []string, error) {
	if pack.PackMode != PackModeVending {
		return CompileOutput{}, nil, fmt.Errorf("%w: only VENDING pack_mode is supported in Phase 1", ErrInvalidInput)
	}
	if len(targetListings) == 0 {
		return CompileOutput{}, nil, ErrNoTargetSites
	}
	if err := ValidateDraftPoolConfig(draft); err != nil {
		return CompileOutput{}, nil, err
	}

	// Sort target listings by site_code ASC for deterministic hashing & proof order
	listings := append([]PackSiteListing(nil), targetListings...)
	sort.Slice(listings, func(i, j int) bool { return listings[i].SiteCode < listings[j].SiteCode })

	blockReasons := make([]string, 0)
	// 1. Validate every target site is enabled and configured with PACK_MARGIN + active FX rate (T0-6)
	type resolvedSite struct {
		listing         PackSiteListing
		site            siteconfig.Site
		policy          SiteMarginPolicySnapshot
		fx              fxrates.RateVersion
		priceMinor      int64
		priceMicroUSD   int64
		maxDepFeeMinor  int64
		maxDepFeeUSD    int64
		reqMarginPerm   int64
	}
	resSites := make([]resolvedSite, 0, len(listings))
	for _, l := range listings {
		sc := strings.ToUpper(strings.TrimSpace(l.SiteCode))
		st, ok := snap.Sites[sc]
		if !ok || !st.IsEnabled {
			blockReasons = append(blockReasons, fmt.Sprintf("SITE_DISABLED_OR_MISSING:%s", sc))
			continue
		}
		pol, ok := snap.MarginPolicies[sc]
		if !ok {
			blockReasons = append(blockReasons, fmt.Sprintf("SITE_PACK_MARGIN_POLICY_NOT_CONFIGURED:%s", sc))
			continue
		}
		fx, ok := snap.FXRates[sc]
		if !ok {
			blockReasons = append(blockReasons, fmt.Sprintf("SITE_FX_RATE_NOT_CONFIGURED:%s", sc))
			continue
		}
		var priceMinor, priceUSD int64
		var err error
		switch l.PricingMode {
		case PricingModeFXFromUSD:
			if pack.BasePriceMicroUSD == 0 || pack.BasePriceMicroUSD > math.MaxInt64 {
				blockReasons = append(blockReasons, fmt.Sprintf("INVALID_BASE_PRICE_USD:%s", sc))
				continue
			}
			priceUSD = int64(pack.BasePriceMicroUSD)
			// Conservative floor for local revenue when deriving from USD
			priceMinor, err = ConvertMicroUSDToMinor(pack.BasePriceMicroUSD, st.Currency, st.DisplayDecimals, fx.BuyRateMicro, false)
			if err != nil || priceMinor <= 0 {
				blockReasons = append(blockReasons, fmt.Sprintf("INVALID_DERIVED_PRICE:%s", sc))
				continue
			}
		default: // FIXED_LOCAL
			if l.LocalPriceMinor == 0 || l.LocalPriceMinor > math.MaxInt64 {
				blockReasons = append(blockReasons, fmt.Sprintf("INVALID_LOCAL_PRICE:%s", sc))
				continue
			}
			priceMinor = int64(l.LocalPriceMinor)
			// Conservative USD equivalent of local revenue using sell_rate_micro (floor)
			priceUSD, err = ConvertMinorToMicroUSD(l.LocalPriceMinor, st.Currency, st.DisplayDecimals, fx.SellRateMicro, false)
			if err != nil || priceUSD <= 0 {
				blockReasons = append(blockReasons, fmt.Sprintf("INVALID_USD_PRICE_CONVERSION:%s", sc))
				continue
			}
		}

		// MaxDepositFee (ceil to be conservative on platform cost)
		feePctMinor, err := mulPermilleCeil(priceMinor, pol.Config.MaxDepositFeePermille)
		if err != nil {
			return CompileOutput{}, nil, err
		}
		maxFeeMinor := feePctMinor + pol.Config.MaxDepositFeeFixedMinor
		maxFeeUSD, err := ConvertMinorToMicroUSD(uint64(maxFeeMinor), st.Currency, st.DisplayDecimals, fx.BuyRateMicro, true)
		if err != nil {
			return CompileOutput{}, nil, err
		}

		reqMargin := int64(margin.MinNetMarginPermille)
		if int64(pack.TargetMarginPermille) > reqMargin {
			reqMargin = int64(pack.TargetMarginPermille)
		}
		if pol.Config.MinTargetMarginPermille > reqMargin {
			reqMargin = pol.Config.MinTargetMarginPermille
		}

		resSites = append(resSites, resolvedSite{
			listing:        l,
			site:           st,
			policy:         pol,
			fx:             fx,
			priceMinor:     priceMinor,
			priceMicroUSD:  priceUSD,
			maxDepFeeMinor: maxFeeMinor,
			maxDepFeeUSD:   maxFeeUSD,
			reqMarginPerm:  reqMargin,
		})
	}
	if len(blockReasons) > 0 {
		return CompileOutput{}, blockReasons, fmt.Errorf("%w: %s", ErrSiteNotConfigured, strings.Join(blockReasons, "; "))
	}

	// 2. Validate every SKU: exists, IP match, front image, non-disabled, valid approved site price,
	// warehouse mapped & enabled, explicit selected_source, spot stock > 5 or quota available > 1 (non-singleton).
	type resolvedItem struct {
		draft           DraftPoolItem
		sku             catalog.SKU
		supplySource    warehouse.SupplySource
		quotaRevision   uint32
		isSingleton     bool
		primaryFMVMinor uint64
		primaryFMVCcy   string
		primaryPriceVer uint32
		cMaxMicroUSD    int64
		maxLandedUSD    int64
		maxCashUSD      int64
		maxCreditUSD    int64
		approvedPrevUSD int64
		currencyCaps    []margin.CurrencyItemCap
	}

	resItems := make([]resolvedItem, 0, len(draft.Items))
	cMaxByKey := make(map[string]int64, len(draft.Items))

	for _, it := range draft.Items {
		key := whSKUKey(it.WarehouseID, it.SKUID)
		sku, ok := snap.SKUs[it.SKUID]
		if !ok {
			blockReasons = append(blockReasons, fmt.Sprintf("SKU_NOT_FOUND:%s", it.SKUID))
			continue
		}
		if sku.DisabledForGacha {
			blockReasons = append(blockReasons, fmt.Sprintf("SKU_DISABLED_FOR_GACHA:%s", sku.SKUCode))
			continue
		}
		if sku.IPCode != pack.IPCode {
			blockReasons = append(blockReasons, fmt.Sprintf("SKU_IP_MISMATCH:%s(%s!=%s)", sku.SKUCode, sku.IPCode, pack.IPCode))
			continue
		}
		if strings.TrimSpace(sku.FrontImageKey) == "" {
			blockReasons = append(blockReasons, fmt.Sprintf("SKU_MISSING_FRONT_IMAGE:%s", sku.SKUCode))
			continue
		}
		wh, ok := snap.Warehouses[it.WarehouseID]
		if !ok || !wh.IsEnabled {
			blockReasons = append(blockReasons, fmt.Sprintf("WAREHOUSE_DISABLED_OR_MISSING:%s", it.WarehouseID))
			continue
		}
		for _, rs := range resSites {
			if sku.OwnerSiteCode != "GLOBAL" && sku.OwnerSiteCode != rs.site.SiteCode {
				blockReasons = append(blockReasons, fmt.Sprintf("SKU_SITE_OWNERSHIP_MISMATCH:%s(%s!=%s)", sku.SKUCode, sku.OwnerSiteCode, rs.site.SiteCode))
			}
			if !snap.SiteWarehouses[siteWHKey(rs.site.SiteCode, it.WarehouseID)] {
				blockReasons = append(blockReasons, fmt.Sprintf("WAREHOUSE_NOT_MAPPED_TO_SITE:%s->%s", it.WarehouseID, rs.site.SiteCode))
			}
		}

		// Supply & singleton check (T0-4 + T0-5: qty=1 singleton forbidden in VENDING infinite pool)
		st, hasState := snap.SupplyStates[key]
		if !hasState || st.SelectedSource == nil {
			blockReasons = append(blockReasons, fmt.Sprintf("SUPPLY_SOURCE_NOT_SELECTED:%s", sku.SKUCode))
			continue
		}
		var quotaRev uint32
		var activeQuota *warehouse.FuturesQuotaLedger
		isSingleton := isSKUFlaggedSingleton(sku.AttributesJSON)
		switch *st.SelectedSource {
		case warehouse.SupplySourceInVault:
			ledger := snap.SupplyLedgers[key]
			if ledger.PhysicalOnHand <= 1 || ledger.PoolAllocatedAvailable <= 1 {
				isSingleton = true
			}
			if ledger.PoolAllocatedAvailable <= supply.LowStockHardStopThreshold {
				blockReasons = append(blockReasons, fmt.Sprintf("INSUFFICIENT_SPOT_STOCK:%s(avail=%d<=%d)", sku.SKUCode, ledger.PoolAllocatedAvailable, supply.LowStockHardStopThreshold))
				continue
			}
		case warehouse.SupplySourcePreorderQuota:
			q, ok := snap.ActiveQuotas[key]
			if !ok || q.Status != warehouse.QuotaStatusActive || q.ComputeAvailable() <= 0 {
				blockReasons = append(blockReasons, fmt.Sprintf("INSUFFICIENT_PREORDER_QUOTA:%s", sku.SKUCode))
				continue
			}
			if q.QuotaTotal <= 1 || q.ComputeAvailable() <= 1 {
				isSingleton = true
			}
			quotaRev = q.SupplyRevision
			activeQuota = &q
		default:
			blockReasons = append(blockReasons, fmt.Sprintf("INVALID_SUPPLY_SOURCE:%s", sku.SKUCode))
			continue
		}
		if isSingleton {
			blockReasons = append(blockReasons, fmt.Sprintf("SINGLETON_FORBIDDEN_IN_VENDING:%s", sku.SKUCode))
			continue
		}

		// Per-site approved price & C_max calculation
		var maxLandedUSD, maxCashUSD, maxCreditUSD, approvedPrevUSD int64
		var primaryFMV uint64
		var primaryCcy string
		var primaryVer uint32
		capsByCcy := make(map[string]margin.CurrencyItemCap, len(resSites))
		itemBlocked := false

		for idx, rs := range resSites {
			sp, ok := snap.SitePrices[skuSiteKey(it.SKUID, rs.site.SiteCode)]
			if !ok || catalog.EffectivePriceStatus(&sp, snap.NowUTC) != catalog.PricingStatusApproved {
				blockReasons = append(blockReasons, fmt.Sprintf("SKU_PRICE_UNRESOLVED_OR_EXPIRED:%s@%s", sku.SKUCode, rs.site.SiteCode))
				itemBlocked = true
				continue
			}
			if !strings.EqualFold(sp.Currency, rs.site.Currency) {
				blockReasons = append(blockReasons, fmt.Sprintf("SKU_PRICE_CURRENCY_MISMATCH:%s@%s(%s!=%s)", sku.SKUCode, rs.site.SiteCode, sp.Currency, rs.site.Currency))
				itemBlocked = true
				continue
			}
			if sp.ApprovedFMVMinor > math.MaxInt64 || sp.ApprovedFMVMicroUSD > math.MaxInt64 {
				blockReasons = append(blockReasons, fmt.Sprintf("SKU_PRICE_OVERFLOW:%s@%s", sku.SKUCode, rs.site.SiteCode))
				itemBlocked = true
				continue
			}
			if idx == 0 || rs.site.SiteCode == pack.OwnerSiteCode {
				primaryFMV = sp.ApprovedFMVMinor
				primaryCcy = sp.Currency
				primaryVer = sp.ValuationVersion
			}

			fmvMinor := int64(sp.ApprovedFMVMinor)
			fmvUSD := int64(sp.ApprovedFMVMicroUSD)

			// 4 disposal path upper bounds in local minor units (pure *big.Int ceil)
			cashMinor, err := mulPermilleCeil(fmvMinor, rs.policy.Config.CashoutRatePermille)
			if err != nil {
				return CompileOutput{}, nil, err
			}
			creditMinor, err := mulPermilleCeil(fmvMinor, rs.policy.Config.SellbackRatePermille)
			if err != nil {
				return CompileOutput{}, nil, err
			}
			landedMinor := fmvMinor
			var prevMinor int64

			if *st.SelectedSource == warehouse.SupplySourceInVault {
				for _, lc := range snap.MaxInStockCosts[key] {
					if !lc.HasCost {
						continue
					}
					conv, matched, cErr := convertCostToSiteMinor(lc.UnitCostMinor, lc.CostCurrency, lc.CostPrecision, rs.site.Currency, rs.site.DisplayDecimals, rs.fx.SellRateMicro)
					if cErr != nil || !matched {
						blockReasons = append(blockReasons, fmt.Sprintf("UNMAPPED_COST_CURRENCY:%s(%s->%s)", sku.SKUCode, lc.CostCurrency, rs.site.Currency))
						itemBlocked = true
						break
					}
					if conv > landedMinor {
						landedMinor = conv
					}
				}
				if itemBlocked {
					continue
				}
			} else if activeQuota != nil {
				prevMinor = fmvMinor
				conv, matched, cErr := convertCostToSiteMinor(activeQuota.MaxBudgetMinor, activeQuota.BudgetCurrency, activeQuota.BudgetPrecision, rs.site.Currency, rs.site.DisplayDecimals, rs.fx.SellRateMicro)
				if cErr != nil || !matched {
					blockReasons = append(blockReasons, fmt.Sprintf("UNMAPPED_BUDGET_CURRENCY:%s(%s->%s)", sku.SKUCode, activeQuota.BudgetCurrency, rs.site.Currency))
					itemBlocked = true
					continue
				}
				if conv > landedMinor {
					landedMinor = conv
				}
			}

			// Merge currency cap (take max if multiple sites share same currency)
			existingCap, exists := capsByCcy[rs.site.Currency]
			if !exists {
				capsByCcy[rs.site.Currency] = margin.CurrencyItemCap{
					Currency:               rs.site.Currency,
					MaxLandedDeliverMinor:  landedMinor,
					CompiledMaxCashMinor:   cashMinor,
					CompiledMaxCreditMinor: creditMinor,
					ApprovedPrevMinor:      prevMinor,
				}
			} else {
				if landedMinor > existingCap.MaxLandedDeliverMinor {
					existingCap.MaxLandedDeliverMinor = landedMinor
				}
				if cashMinor > existingCap.CompiledMaxCashMinor {
					existingCap.CompiledMaxCashMinor = cashMinor
				}
				if creditMinor > existingCap.CompiledMaxCreditMinor {
					existingCap.CompiledMaxCreditMinor = creditMinor
				}
				if prevMinor > existingCap.ApprovedPrevMinor {
					existingCap.ApprovedPrevMinor = prevMinor
				}
				capsByCcy[rs.site.Currency] = existingCap
			}

			// USD anchor cost bounds (ceil)
			cashUSD, err := mulPermilleCeil(fmvUSD, rs.policy.Config.CashoutRatePermille)
			if err != nil {
				return CompileOutput{}, nil, err
			}
			creditUSD, err := mulPermilleCeil(fmvUSD, rs.policy.Config.SellbackRatePermille)
			if err != nil {
				return CompileOutput{}, nil, err
			}
			landedUSD := fmvUSD
			if landedMinor > fmvMinor {
				convUSD, cErr := ConvertMinorToMicroUSD(uint64(landedMinor), rs.site.Currency, rs.site.DisplayDecimals, rs.fx.BuyRateMicro, true)
				if cErr != nil {
					return CompileOutput{}, nil, cErr
				}
				if convUSD > landedUSD {
					landedUSD = convUSD
				}
			}
			if landedUSD > maxLandedUSD {
				maxLandedUSD = landedUSD
			}
			if cashUSD > maxCashUSD {
				maxCashUSD = cashUSD
			}
			if creditUSD > maxCreditUSD {
				maxCreditUSD = creditUSD
			}
			if *st.SelectedSource == warehouse.SupplySourcePreorderQuota && fmvUSD > approvedPrevUSD {
				approvedPrevUSD = fmvUSD
			}
		}
		if itemBlocked {
			continue
		}

		cMaxUSD, err := margin.ComputeItemCMax(maxLandedUSD, maxCashUSD, maxCreditUSD)
		if err != nil {
			return CompileOutput{}, nil, err
		}
		if *st.SelectedSource == warehouse.SupplySourcePreorderQuota && approvedPrevUSD > cMaxUSD {
			cMaxUSD = approvedPrevUSD
		}
		capsSlice := make([]margin.CurrencyItemCap, 0, len(capsByCcy))
		for _, cc := range capsByCcy {
			capsSlice = append(capsSlice, cc)
		}
		sort.Slice(capsSlice, func(i, j int) bool { return capsSlice[i].Currency < capsSlice[j].Currency })

		cMaxByKey[key] = cMaxUSD
		resItems = append(resItems, resolvedItem{
			draft:           it,
			sku:             sku,
			supplySource:    *st.SelectedSource,
			quotaRevision:   quotaRev,
			isSingleton:     isSingleton,
			primaryFMVMinor: primaryFMV,
			primaryFMVCcy:   primaryCcy,
			primaryPriceVer: primaryVer,
			cMaxMicroUSD:    cMaxUSD,
			maxLandedUSD:    maxLandedUSD,
			maxCashUSD:      maxCashUSD,
			maxCreditUSD:    maxCreditUSD,
			approvedPrevUSD: approvedPrevUSD,
			currencyCaps:    capsSlice,
		})
	}

	if len(blockReasons) > 0 {
		return CompileOutput{}, blockReasons, classifyBlockError(blockReasons)
	}

	// 3. Distribute 1e8 integer weights (INVERSE_VALUE or MANUAL)
	weights, err := DistributeInverseValueWeights(draft, cMaxByKey)
	if err != nil {
		return CompileOutput{}, []string{err.Error()}, err
	}

	// 4. Invoke kernel/margin.CompilePoolVersion for T0-5 exact *big.Int proof & canonical pool_hash
	kernelItems := make([]margin.PoolItemInput, 0, len(resItems))
	itemMetaByKey := make(map[string]resolvedItem, len(resItems))
	for _, ri := range resItems {
		key := whSKUKey(ri.draft.WarehouseID, ri.draft.SKUID)
		itemMetaByKey[key] = ri
		kernelItems = append(kernelItems, margin.PoolItemInput{
			SKUId:                     int64(ri.draft.SKUID),
			WarehouseID:               int64(ri.draft.WarehouseID),
			PricingResolved:           true,
			IsFutures:                 ri.supplySource == warehouse.SupplySourcePreorderQuota,
			ApprovedPrevMicroUSD:      ri.approvedPrevUSD,
			ApprovedPriceVersion:      int64(ri.primaryPriceVer),
			DisabledForGacha:          false,
			IsSingleton:               ri.isSingleton,
			Weight:                    weights[key],
			MaxLandedDeliverMicroUSD:  ri.maxLandedUSD,
			CompiledMaxCashMicroUSD:   ri.maxCashUSD,
			CompiledMaxCreditMicroUSD: ri.maxCreditUSD,
			CurrencyCaps:              ri.currencyCaps,
		})
	}

	kernelSites := make([]margin.SitePackPricing, 0, len(resSites))
	for _, rs := range resSites {
		kernelSites = append(kernelSites, margin.SitePackPricing{
			SiteCode:               rs.site.SiteCode,
			Currency:               rs.site.Currency,
			PackPriceMinor:         rs.priceMinor,
			MaxDepositFeeMinor:     rs.maxDepFeeMinor,
			PackPriceMicroUSD:      rs.priceMicroUSD,
			MaxDepositFeeMicroUSD:  rs.maxDepFeeUSD,
			TargetMarginPermille:   rs.reqMarginPerm,
			RebateEnvelopePermille: rs.policy.Config.RebateEnvelopePermille,
			ZeroRebateExplicit:     rs.policy.Config.ZeroRebateExplicit,
		})
	}

	compiled, err := margin.CompilePoolVersion(margin.CompilePoolRequest{
		PackID:     int64(pack.ID),
		PackMode:   margin.PackModeVending,
		VersionNo:  int64(nextVersionNo),
		Items:      kernelItems,
		SitePrices: kernelSites,
	})
	marginFailed := false
	if err != nil {
		if !errors.Is(err, margin.ErrInsufficientNetMargin) {
			return CompileOutput{}, []string{err.Error()}, fmt.Errorf("%w: %v", ErrMarginCheckFailed, err)
		}
		marginFailed = true
	}

	// 5. Build immutable PoolVersionItems, TierSummary, and per-site exact MarginProofSite
	// (Also populated on margin-only failure so PreviewCompile can show actual margin & suggested price hint.)
	tierInfo := make(map[string]DraftTier, len(draft.Tiers))
	for _, t := range draft.Tiers {
		tierInfo[strings.ToUpper(strings.TrimSpace(t.TierCode))] = t
	}
	tierAgg := make(map[string]*TierSummary, len(draft.Tiers))
	for tc, t := range tierInfo {
		tierAgg[tc] = &TierSummary{
			TierCode:  tc,
			Label:     t.Label,
			Color:     t.Color,
			SortOrder: t.SortOrder,
		}
	}

	var compiledItems []margin.CompiledPoolItem
	if !marginFailed {
		compiledItems = compiled.Items
	} else {
		// Deterministically assemble uncompiled items for read-only preview/price-suggestion diagnostics.
		sortedRes := append([]resolvedItem(nil), resItems...)
		sort.Slice(sortedRes, func(i, j int) bool {
			if sortedRes[i].draft.SKUID != sortedRes[j].draft.SKUID {
				return sortedRes[i].draft.SKUID < sortedRes[j].draft.SKUID
			}
			return sortedRes[i].draft.WarehouseID < sortedRes[j].draft.WarehouseID
		})
		compiledItems = make([]margin.CompiledPoolItem, 0, len(sortedRes))
		var cursor int64 = 1
		for _, ri := range sortedRes {
			key := whSKUKey(ri.draft.WarehouseID, ri.draft.SKUID)
			w := weights[key]
			compiledItems = append(compiledItems, margin.CompiledPoolItem{
				SKUId:                            int64(ri.draft.SKUID),
				WarehouseID:                      int64(ri.draft.WarehouseID),
				Weight:                           w,
				TicketRangeStart:                 cursor,
				TicketRangeEnd:                   cursor + w - 1,
				CMaxMicroUSD:                     ri.cMaxMicroUSD,
				OutOfStockGuaranteedCompMicroUSD: ri.approvedPrevUSD,
				ApprovedPriceVersion:             int64(ri.primaryPriceVer),
				CompiledMaxCashMicroUSD:          ri.maxCashUSD,
				CompiledMaxCreditMicroUSD:        ri.maxCreditUSD,
				CurrencyCaps:                     ri.currencyCaps,
			})
			cursor += w
		}
	}

	outItems := make([]PoolVersionItem, 0, len(compiledItems))
	for _, ci := range compiledItems {
		key := whSKUKey(idgen.ID(ci.WarehouseID), idgen.ID(ci.SKUId))
		meta := itemMetaByKey[key]
		tc := strings.ToUpper(strings.TrimSpace(meta.draft.TierCode))
		capsJSON, _ := json.Marshal(ci.CurrencyCaps)
		outItems = append(outItems, PoolVersionItem{
			SKUID:                     idgen.ID(ci.SKUId),
			WarehouseID:               idgen.ID(ci.WarehouseID),
			SupplySource:              meta.supplySource,
			QuotaRevision:             meta.quotaRevision,
			TierCode:                  tc,
			Weight:                    ci.Weight,
			TicketStart:               ci.TicketRangeStart,
			TicketEnd:                 ci.TicketRangeEnd,
			FMVSnapshotCurrency:       meta.primaryFMVCcy,
			FMVSnapshotMinor:          meta.primaryFMVMinor,
			ApprovedPriceVersion:      meta.primaryPriceVer,
			CMaxMicroUSD:              ci.CMaxMicroUSD,
			CompiledMaxCashMicroUSD:   ci.CompiledMaxCashMicroUSD,
			CompiledMaxCreditMicroUSD: ci.CompiledMaxCreditMicroUSD,
			OutOfStockCompMicroUSD:    ci.OutOfStockGuaranteedCompMicroUSD,
			CurrencyCapsJSON:          capsJSON,
			SKUCode:                   meta.sku.SKUCode,
			SKUDisplayName:            meta.sku.DisplayName,
		})
		if agg, ok := tierAgg[tc]; ok {
			agg.Weight += ci.Weight
			agg.ItemCount++
		}
	}

	tiers := make([]TierSummary, 0, len(tierAgg))
	for _, agg := range tierAgg {
		tiers = append(tiers, *agg)
	}
	sort.Slice(tiers, func(i, j int) bool {
		if tiers[i].SortOrder != tiers[j].SortOrder {
			return tiers[i].SortOrder < tiers[j].SortOrder
		}
		return tiers[i].TierCode < tiers[j].TierCode
	})

	// Compute exact per-site proof using *big.Int (floor permille so proof never overstates margin)
	// plus exact *big.Int ceiling suggested price hint (S2.6).
	denomBig := big.NewInt(margin.TotalWeightScale)
	usdCostNum := new(big.Int)
	for _, ci := range compiledItems {
		usdCostNum.Add(usdCostNum, new(big.Int).Mul(big.NewInt(ci.Weight), big.NewInt(ci.CMaxMicroUSD)))
	}
	proofs := make([]MarginProofSite, 0, len(resSites))
	for _, rs := range resSites {
		localCostNum := new(big.Int)
		for _, ci := range compiledItems {
			var cMaxLocal int64
			for _, cc := range ci.CurrencyCaps {
				if cc.Currency == rs.site.Currency {
					cMaxLocal, _ = margin.ComputeItemCMax(cc.MaxLandedDeliverMinor, cc.CompiledMaxCashMinor, cc.CompiledMaxCreditMinor)
					if cc.ApprovedPrevMinor > cMaxLocal {
						cMaxLocal = cc.ApprovedPrevMinor
					}
					break
				}
			}
			localCostNum.Add(localCostNum, new(big.Int).Mul(big.NewInt(ci.Weight), big.NewInt(cMaxLocal)))
		}
		expLocalCeil, _ := divExact(localCostNum, denomBig, true)
		expUSDCeil, _ := divExact(usdCostNum, denomBig, true)

		effRebate := rs.policy.Config.RebateEnvelopePermille
		if effRebate == 0 && !rs.policy.Config.ZeroRebateExplicit {
			effRebate = margin.DefaultRebateEnvelopePermille
		}
		actualLocalPerm := computeExactNetMarginPermille(rs.priceMinor, rs.maxDepFeeMinor, effRebate, localCostNum, denomBig)
		actualUSDPerm := computeExactNetMarginPermille(rs.priceMicroUSD, rs.maxDepFeeUSD, effRebate, usdCostNum, denomBig)

		sugMinor, sugUSD, sugWarn := computeSuggestedPricesForSite(
			rs.listing.PricingMode,
			rs.site,
			rs.policy.Config,
			rs.fx,
			rs.reqMarginPerm,
			effRebate,
			localCostNum,
			usdCostNum,
			denomBig,
		)

		proofs = append(proofs, MarginProofSite{
			SiteCode:                   rs.site.SiteCode,
			Currency:                   rs.site.Currency,
			PackPriceMinor:             rs.priceMinor,
			PackPriceMicroUSD:          rs.priceMicroUSD,
			MaxDepositFeeMinor:         rs.maxDepFeeMinor,
			MaxDepositFeeMicroUSD:      rs.maxDepFeeUSD,
			ExpectedCMaxMinor:          expLocalCeil,
			ExpectedCMaxMicroUSD:       expUSDCeil,
			RebateEnvelopePermille:     effRebate,
			RequiredMarginPermille:     rs.reqMarginPerm,
			ActualNetMarginPermille:    actualLocalPerm,
			ActualNetMarginUSDPermille: actualUSDPerm,
			SuggestedPriceMinor:        sugMinor,
			SuggestedPriceMicroUSD:     sugUSD,
			SuggestedPriceWarning:      sugWarn,
			PolicyVersion:              rs.policy.Version,
			FXVersionID:                rs.fx.ID,
			FXVersionNo:                rs.fx.Version,
		})
	}

	tierJSON, _ := json.Marshal(tiers)
	proofJSON, _ := json.Marshal(proofs)
	expUSDCeil, _ := divExact(usdCostNum, denomBig, true)
	out := CompileOutput{
		Compiled:                 compiled,
		ExpectedCostMicroUSDCeil: expUSDCeil,
		Items:                    outItems,
		Tiers:                    tiers,
		SiteProofs:               proofs,
		TierJSON:                 tierJSON,
		ProofJSON:                proofJSON,
	}
	if marginFailed {
		return out, []string{err.Error()}, fmt.Errorf("%w: %v", ErrMarginCheckFailed, err)
	}
	return out, nil, nil
}

// satisfiesExactMarginInequality checks the exact *big.Int cross-multiplication inequality used by kernel/margin:
// ((1000 - rebatePermille - marginPermille)*P - 1000*fee)*denom >= 1000*costNum and fee < P.
func satisfiesExactMarginInequality(price, fee, marginPermille, rebatePermille int64, costNum, denom *big.Int) bool {
	if price <= 0 || fee < 0 || fee >= price {
		return false
	}
	netCeiling := 1000 - rebatePermille - marginPermille
	if netCeiling <= 0 {
		return false
	}
	lhsTerm := new(big.Int).Mul(big.NewInt(netCeiling), big.NewInt(price))
	lhsTerm.Sub(lhsTerm, new(big.Int).Mul(big.NewInt(1000), big.NewInt(fee)))
	if lhsTerm.Sign() < 0 {
		return false
	}
	lhs := new(big.Int).Mul(lhsTerm, denom)
	rhs := new(big.Int).Mul(big.NewInt(1000), costNum)
	return lhs.Cmp(rhs) >= 0
}

// computeSuggestedPricesForSite computes the tightest exact integer suggested price (pure *big.Int, zero float)
// that is mathematically guaranteed to satisfy CompilePoolVersion in BOTH local minor currency AND USD anchor.
// Returns (0, 0, warning) if fee + rebate + target margin makes the inequality unsolvable.
func computeSuggestedPricesForSite(
	mode PricingMode,
	st siteconfig.Site,
	pol siteconfig.PackMarginPolicyConfig,
	fx fxrates.RateVersion,
	reqMarginPerm int64,
	rebatePerm int64,
	localCostNum *big.Int,
	usdCostNum *big.Int,
	denom *big.Int,
) (suggestedMinor int64, suggestedMicroUSD int64, warning string) {
	coeff := 1000 - rebatePerm - reqMarginPerm - pol.MaxDepositFeePermille
	if coeff <= 0 {
		return 0, 0, "INFEASIBLE_MARGIN_PLUS_FEE_EXCEEDS_1000"
	}

	if mode == PricingModeFXFromUSD {
		passesUSDMode := func(u int64) (int64, bool) {
			if u <= 0 {
				return 0, false
			}
			pMin, err := ConvertMicroUSDToMinor(uint64(u), st.Currency, st.DisplayDecimals, fx.BuyRateMicro, false)
			if err != nil || pMin <= 0 {
				return 0, false
			}
			feePct, err := mulPermilleCeil(pMin, pol.MaxDepositFeePermille)
			if err != nil {
				return 0, false
			}
			maxFeeMin := feePct + pol.MaxDepositFeeFixedMinor
			if maxFeeMin < 0 {
				return 0, false
			}
			maxFeeUSD, err := ConvertMinorToMicroUSD(uint64(maxFeeMin), st.Currency, st.DisplayDecimals, fx.BuyRateMicro, true)
			if err != nil {
				return 0, false
			}
			if !satisfiesExactMarginInequality(pMin, maxFeeMin, reqMarginPerm, rebatePerm, localCostNum, denom) {
				return 0, false
			}
			if !satisfiesExactMarginInequality(u, maxFeeUSD, reqMarginPerm, rebatePerm, usdCostNum, denom) {
				return 0, false
			}
			return pMin, true
		}

		// Analytical lower bound in micro_usd using pure *big.Int
		fixedFeeUSD, err := ConvertMinorToMicroUSD(uint64(pol.MaxDepositFeeFixedMinor), st.Currency, st.DisplayDecimals, fx.BuyRateMicro, true)
		if err != nil {
			return 0, 0, "SUGGESTED_PRICE_CONVERSION_ERROR"
		}
		num := new(big.Int).Mul(big.NewInt(1000), usdCostNum)
		num.Add(num, new(big.Int).Mul(new(big.Int).Mul(big.NewInt(1000), big.NewInt(fixedFeeUSD)), denom))
		den := new(big.Int).Mul(big.NewInt(coeff), denom)
		u0, err := divExact(num, den, true)
		if err != nil || u0 <= 0 {
			u0 = 1
		}
		hi := u0
		found := false
		for step := 0; step < 62; step++ {
			if _, ok := passesUSDMode(hi); ok {
				found = true
				break
			}
			if hi > math.MaxInt64/2 {
				break
			}
			hi *= 2
		}
		if !found {
			return 0, 0, "INFEASIBLE_FX_SPREAD_OR_OVERFLOW"
		}
		lo := u0
		if lo > hi {
			lo = 1
		}
		for lo < hi {
			mid := lo + (hi-lo)/2
			if _, ok := passesUSDMode(mid); ok {
				hi = mid
			} else {
				lo = mid + 1
			}
		}
		pMin, ok := passesUSDMode(lo)
		if !ok {
			return 0, 0, "INFEASIBLE_MARGIN_TARGET"
		}
		return pMin, lo, ""
	}

	// FIXED_LOCAL mode: find minimal integer local minor price P that passes BOTH local and USD anchor checks.
	passesLocalMode := func(p int64) (int64, bool) {
		if p <= 0 {
			return 0, false
		}
		feePct, err := mulPermilleCeil(p, pol.MaxDepositFeePermille)
		if err != nil {
			return 0, false
		}
		maxFeeMin := feePct + pol.MaxDepositFeeFixedMinor
		if maxFeeMin < 0 {
			return 0, false
		}
		if !satisfiesExactMarginInequality(p, maxFeeMin, reqMarginPerm, rebatePerm, localCostNum, denom) {
			return 0, false
		}
		pUSD, err := ConvertMinorToMicroUSD(uint64(p), st.Currency, st.DisplayDecimals, fx.SellRateMicro, false)
		if err != nil || pUSD <= 0 {
			return 0, false
		}
		maxFeeUSD, err := ConvertMinorToMicroUSD(uint64(maxFeeMin), st.Currency, st.DisplayDecimals, fx.BuyRateMicro, true)
		if err != nil {
			return 0, false
		}
		if !satisfiesExactMarginInequality(pUSD, maxFeeUSD, reqMarginPerm, rebatePerm, usdCostNum, denom) {
			return 0, false
		}
		return pUSD, true
	}

	// Analytical local lower bound: P0 = ceil((1000*localCostNum + 1000*F*denom) / (coeff*denom))
	num := new(big.Int).Mul(big.NewInt(1000), localCostNum)
	num.Add(num, new(big.Int).Mul(new(big.Int).Mul(big.NewInt(1000), big.NewInt(pol.MaxDepositFeeFixedMinor)), denom))
	den := new(big.Int).Mul(big.NewInt(coeff), denom)
	p0, err := divExact(num, den, true)
	if err != nil || p0 <= 0 {
		p0 = 1
	}

	hi := p0
	found := false
	for step := 0; step < 62; step++ {
		if _, ok := passesLocalMode(hi); ok {
			found = true
			break
		}
		if hi > math.MaxInt64/2 {
			break
		}
		hi *= 2
	}
	if !found {
		return 0, 0, "INFEASIBLE_FX_SPREAD_OR_OVERFLOW"
	}

	// Binary search on [lo, hi]; handle tiny non-monotonic ceil-step bumps by verifying down-scan at the end.
	lo := p0
	if lo > hi {
		lo = 1
	}
	for lo < hi {
		mid := lo + (hi-lo)/2
		if _, ok := passesLocalMode(mid); ok {
			hi = mid
		} else {
			lo = mid + 1
		}
	}
	// Tightness polish: step down by at most 5 minor units if an adjacent lower integer also passes both checks.
	best := lo
	for d := int64(1); d <= 5 && best-1 >= p0; d++ {
		if _, ok := passesLocalMode(best - 1); ok {
			best--
		} else {
			break
		}
	}
	pUSD, ok := passesLocalMode(best)
	if !ok {
		return 0, 0, "INFEASIBLE_MARGIN_TARGET"
	}
	return best, pUSD, ""
}

// computeExactNetMarginPermille returns floor(1000 * (P - fee - rebate*P/1000 - costNum/denom) / P).
func computeExactNetMarginPermille(price, fee, rebatePermille int64, costNum, denom *big.Int) int64 {
	if price <= 0 {
		return 0
	}
	// num = ((1000 - rebatePermille)*P - 1000*fee)*denom - 1000*costNum
	pBig := big.NewInt(price)
	term := new(big.Int).Mul(big.NewInt(1000-rebatePermille), pBig)
	term.Sub(term, new(big.Int).Mul(big.NewInt(1000), big.NewInt(fee)))
	num := new(big.Int).Mul(term, denom)
	num.Sub(num, new(big.Int).Mul(big.NewInt(1000), costNum))
	den := new(big.Int).Mul(pBig, denom)
	// Floor division (even if negative)
	q, r := new(big.Int).QuoRem(num, den, new(big.Int))
	if r.Sign() < 0 {
		q.Sub(q, big.NewInt(1))
	}
	return q.Int64()
}

func classifyBlockError(reasons []string) error {
	joined := strings.Join(reasons, "; ")
	for _, r := range reasons {
		switch {
		case strings.HasPrefix(r, "SKU_MISSING_FRONT_IMAGE"):
			return fmt.Errorf("%w: %s", ErrSKUMissingImage, joined)
		case strings.HasPrefix(r, "SKU_PRICE_UNRESOLVED_OR_EXPIRED"):
			return fmt.Errorf("%w: %s", ErrSKUPriceInvalid, joined)
		case strings.HasPrefix(r, "SUPPLY_SOURCE_NOT_SELECTED"),
			strings.HasPrefix(r, "INSUFFICIENT_SPOT_STOCK"),
			strings.HasPrefix(r, "INSUFFICIENT_PREORDER_QUOTA"),
			strings.HasPrefix(r, "SINGLETON_FORBIDDEN"),
			strings.HasPrefix(r, "WAREHOUSE_"):
			return fmt.Errorf("%w: %s", ErrSupplyNotReady, joined)
		case strings.HasPrefix(r, "UNMAPPED_COST_CURRENCY"),
			strings.HasPrefix(r, "UNMAPPED_BUDGET_CURRENCY"):
			return fmt.Errorf("%w: %s", ErrSiteNotConfigured, joined)
		case strings.HasPrefix(r, "SITE_"):
			return fmt.Errorf("%w: %s", ErrSiteNotConfigured, joined)
		}
	}
	return fmt.Errorf("%w: %s", ErrInvalidInput, joined)
}

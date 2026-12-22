package packstudio

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

// AutofillDraft is a strictly READ-ONLY draft helper tool (S2.6).
// It filters currently eligible SKUs for the pack's locked IP, site, and mapped warehouse,
// matches them deterministically across ordered tier rules (higher tier first, zero duplicates),
// and returns explicit tier warnings (never silent-folding empty tiers, never mutating DB or publishing).
func (s *Service) AutofillDraft(
	ctx context.Context,
	op adminauth.Operator,
	packID idgen.ID,
	req AutofillDraftRequest,
) (AutofillDraftResult, error) {
	if s.catalogRepo == nil || s.whRepo == nil || s.siteRepo == nil {
		return AutofillDraftResult{}, fmt.Errorf("%w: autofill dependencies not configured", ErrInvalidInput)
	}

	pack, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return AutofillDraftResult{}, err
	}
	if !canAccessOwnerSite(op, pack.OwnerSiteCode) {
		return AutofillDraftResult{}, adminauth.ErrSiteForbidden
	}

	siteCode := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if siteCode == "" {
		return AutofillDraftResult{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	if !op.CanAccessSite(siteCode) {
		return AutofillDraftResult{}, adminauth.ErrSiteForbidden
	}
	if pack.OwnerSiteCode != "GLOBAL" && siteCode != pack.OwnerSiteCode {
		return AutofillDraftResult{}, fmt.Errorf("%w: single-site pack (%s) cannot autofill for site %s", ErrInvalidInput, pack.OwnerSiteCode, siteCode)
	}
	siteObj, err := s.siteRepo.GetSite(ctx, siteCode)
	if err != nil || !siteObj.IsEnabled {
		return AutofillDraftResult{}, fmt.Errorf("%w: site %s is disabled or not found", ErrSiteNotConfigured, siteCode)
	}

	if req.WarehouseID == 0 {
		return AutofillDraftResult{}, fmt.Errorf("%w: warehouse_id is required", ErrInvalidInput)
	}
	wh, err := s.whRepo.GetWarehouse(ctx, req.WarehouseID)
	if err != nil || !wh.IsEnabled {
		return AutofillDraftResult{}, fmt.Errorf("%w: warehouse %s is disabled or not found", ErrSupplyNotReady, req.WarehouseID)
	}
	whSites, err := s.whRepo.ListWarehouseSites(ctx, req.WarehouseID)
	if err != nil {
		return AutofillDraftResult{}, err
	}
	whMappedToSite := false
	for _, sw := range whSites {
		if strings.EqualFold(sw.SiteCode, siteCode) && sw.IsEnabled {
			whMappedToSite = true
			break
		}
	}
	if !whMappedToSite {
		return AutofillDraftResult{}, fmt.Errorf("%w: warehouse %s is not mapped to site %s", ErrSupplyNotReady, req.WarehouseID, siteCode)
	}

	formFilter := AutofillFormFilter(strings.ToUpper(strings.TrimSpace(string(req.FormFilter))))
	if formFilter == "" {
		formFilter = AutofillFormAll
	}
	var isGradedParam string
	switch formFilter {
	case AutofillFormAll:
		isGradedParam = "ALL"
	case AutofillFormGraded:
		isGradedParam = "true"
	case AutofillFormRaw:
		isGradedParam = "false"
	default:
		return AutofillDraftResult{}, fmt.Errorf("%w: form_filter must be ALL, GRADED, or RAW", ErrInvalidInput)
	}

	mode := AutofillMode(strings.ToUpper(strings.TrimSpace(string(req.Mode))))
	if mode == "" {
		mode = AutofillModeReplace
	}
	if mode != AutofillModeReplace && mode != AutofillModeMerge {
		return AutofillDraftResult{}, fmt.Errorf("%w: mode must be REPLACE or MERGE", ErrInvalidInput)
	}

	if len(req.TierRules) == 0 || len(req.TierRules) > MaxTiers {
		return AutofillDraftResult{}, fmt.Errorf("%w: tier_rules count must be between 1 and %d", ErrInvalidInput, MaxTiers)
	}
	normalizedRules := make([]AutofillTierRule, 0, len(req.TierRules))
	seenTier := make(map[string]bool, len(req.TierRules))
	for _, r := range req.TierRules {
		tc := strings.ToUpper(strings.TrimSpace(r.TierCode))
		if tc == "" || len(tc) > 32 {
			return AutofillDraftResult{}, fmt.Errorf("%w: tier_code is required (max 32 chars)", ErrInvalidInput)
		}
		if seenTier[tc] {
			return AutofillDraftResult{}, fmt.Errorf("%w: duplicate tier_code %q in tier_rules", ErrInvalidInput, tc)
		}
		seenTier[tc] = true
		if r.MaxCount < 1 || r.MaxCount > AutofillMaxPerTier {
			return AutofillDraftResult{}, fmt.Errorf("%w: tier %q max_count must be between 1 and %d", ErrInvalidInput, tc, AutofillMaxPerTier)
		}
		if r.FMVMaxMinor != nil && *r.FMVMaxMinor < r.FMVMinMinor {
			return AutofillDraftResult{}, fmt.Errorf("%w: tier %q fmv_max_minor < fmv_min_minor", ErrInvalidInput, tc)
		}
		r.TierCode = tc
		normalizedRules = append(normalizedRules, r)
	}

	type eligibleCandidate struct {
		sku          catalog.SKU
		fmvMinor     uint64
		currency     string
		supplySource warehouse.SupplySource
		availableQty int64
	}

	nowUTC := s.clock().UTC()
	eligible := make([]eligibleCandidate, 0)
	var excluded AutofillExcludedStats
	scanned := 0

	const pageSize = 50
	for page := 1; scanned < AutofillMaxScanSKUs; page++ {
		skus, total, err := s.catalogRepo.ListSKUsPaged(ctx, catalog.SKUPagedFilter{
			SiteCode: siteCode,
			IPCode:   pack.IPCode,
			IsGraded: isGradedParam,
			Page:     page,
			PageSize: pageSize,
			NowUTC:   nowUTC,
		})
		if err != nil {
			return AutofillDraftResult{}, err
		}
		if len(skus) == 0 {
			break
		}
		skuIDs := make([]idgen.ID, 0, len(skus))
		for _, sk := range skus {
			skuIDs = append(skuIDs, sk.ID)
		}
		prices, err := s.catalogRepo.GetSKUSitePricesBatch(ctx, siteCode, skuIDs)
		if err != nil {
			return AutofillDraftResult{}, err
		}
		summaries, err := s.whRepo.ListInventorySummariesBySKUs(ctx, req.WarehouseID, skuIDs)
		if err != nil {
			return AutofillDraftResult{}, err
		}
		sumBySKU := make(map[idgen.ID]warehouse.SKUInventorySummary, len(summaries))
		for _, sm := range summaries {
			sumBySKU[sm.SKUID] = sm
		}

		for _, sk := range skus {
			scanned++
			if sk.IPCode != pack.IPCode {
				continue
			}
			if sk.OwnerSiteCode != "GLOBAL" && sk.OwnerSiteCode != siteCode {
				continue
			}
			if sk.DisabledForGacha {
				excluded.DisabledForGacha++
				continue
			}
			if strings.TrimSpace(sk.FrontImageKey) == "" {
				excluded.MissingImage++
				continue
			}
			sp, hasPrice := prices[sk.ID]
			if !hasPrice || catalog.EffectivePriceStatus(&sp, nowUTC) != catalog.PricingStatusApproved ||
				!strings.EqualFold(sp.Currency, siteObj.Currency) || sp.ApprovedFMVMinor == 0 {
				excluded.PriceExpired++
				continue
			}
			sm, hasSum := sumBySKU[sk.ID]
			if !hasSum || sm.State.SelectedSource == nil {
				excluded.UnselectedSource++
				continue
			}

			isSingleton := isSKUFlaggedSingleton(sk.AttributesJSON)
			var avail int64
			ready := false
			switch *sm.State.SelectedSource {
			case warehouse.SupplySourceInVault:
				avail = sm.Ledger.PoolAllocatedAvailable
				if sm.Ledger.PhysicalOnHand <= 1 || sm.Ledger.PoolAllocatedAvailable <= 1 {
					isSingleton = true
				}
				if pack.PackMode == PackModeVending {
					ready = !isSingleton && sm.Ledger.PoolAllocatedAvailable > supply.LowStockHardStopThreshold
				} else {
					ready = sm.Ledger.PoolAllocatedAvailable >= 1
				}
			case warehouse.SupplySourcePreorderQuota:
				for _, q := range sm.Quotas {
					if q.SupplyRevision == sm.State.ActiveQuotaRevision && q.Status == warehouse.QuotaStatusActive {
						avail = q.ComputeAvailable()
						if q.QuotaTotal <= 1 || avail <= 1 {
							isSingleton = true
						}
						if pack.PackMode == PackModeVending {
							ready = !isSingleton && avail > 1
						} else {
							ready = avail >= 1
						}
						break
					}
				}
			}
			if !ready {
				excluded.LowStockOrSingleton++
				continue
			}

			eligible = append(eligible, eligibleCandidate{
				sku:          sk,
				fmvMinor:     sp.ApprovedFMVMinor,
				currency:     sp.Currency,
				supplySource: *sm.State.SelectedSource,
				availableQty: avail,
			})
		}
		if int64(page*pageSize) >= total {
			break
		}
	}

	// Deterministic sort: highest FMV first, tie-broken by SKU ID ASC.
	sort.Slice(eligible, func(i, j int) bool {
		if eligible[i].fmvMinor != eligible[j].fmvMinor {
			return eligible[i].fmvMinor > eligible[j].fmvMinor
		}
		return eligible[i].sku.ID < eligible[j].sku.ID
	})

	usedSKU := make(map[idgen.ID]bool, AutofillMaxTotal)
	items := make([]AutofillDraftItem, 0, AutofillMaxTotal)
	tierCounts := make(map[string]int, len(normalizedRules))
	warnings := make([]string, 0)

	for _, rule := range normalizedRules {
		hits := 0
		for _, cand := range eligible {
			if hits >= rule.MaxCount || len(items) >= AutofillMaxTotal {
				break
			}
			if usedSKU[cand.sku.ID] {
				continue
			}
			if cand.fmvMinor < rule.FMVMinMinor {
				continue
			}
			if rule.FMVMaxMinor != nil && cand.fmvMinor > *rule.FMVMaxMinor {
				continue
			}
			usedSKU[cand.sku.ID] = true
			hits++
			frontURL := ""
			if s.catalogSvc != nil && cand.sku.FrontImageKey != "" {
				frontURL = s.catalogSvc.ResolvePublicURL(cand.sku.FrontImageKey)
			}
			items = append(items, AutofillDraftItem{
				SKUID:            cand.sku.ID,
				WarehouseID:      req.WarehouseID,
				TierCode:         rule.TierCode,
				SKUCode:          cand.sku.SKUCode,
				SKUDisplayName:   cand.sku.DisplayName,
				FrontImageURL:    frontURL,
				ApprovedFMVMinor: cand.fmvMinor,
				Currency:         cand.currency,
				GradeEntity:      cand.sku.GradeEntity,
				GradeScore:       cand.sku.GradeScore,
				SupplySource:     cand.supplySource,
				AvailableQty:     cand.availableQty,
			})
		}
		tierCounts[rule.TierCode] = hits
		if hits == 0 {
			warnings = append(warnings, fmt.Sprintf("%s 档命中 0 张可入池 SKU（绝不静默折叠概率，请放宽 FMV 区间或回填后手动补卡）", rule.TierCode))
		} else if hits < rule.MaxCount {
			warnings = append(warnings, fmt.Sprintf("%s 档规则请求最多 %d 张，当前仅命中 %d 张可入池 SKU", rule.TierCode, rule.MaxCount, hits))
		}
	}
	if len(items) >= AutofillMaxTotal {
		warnings = append(warnings, fmt.Sprintf("本次辅助回填已达单次总上限 %d 张，如需更多请通过分页选卡手动补充", AutofillMaxTotal))
	}

	return AutofillDraftResult{
		PackID:        pack.ID,
		IPCode:        pack.IPCode,
		SiteCode:      siteCode,
		WarehouseID:   req.WarehouseID,
		Currency:      siteObj.Currency,
		Mode:          mode,
		Items:         items,
		TierCounts:    tierCounts,
		TierWarnings:  warnings,
		ExcludedStats: excluded,
		ScannedTotal:  scanned,
	}, nil
}

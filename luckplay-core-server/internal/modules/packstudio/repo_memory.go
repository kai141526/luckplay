package packstudio

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

type MemoryRepository struct {
	mu           sync.RWMutex
	packs        map[idgen.ID]Pack
	deletedPacks map[idgen.ID]bool
	listings     map[idgen.ID][]PackSiteListing
	versions     map[idgen.ID]PoolVersion
	packVersions map[idgen.ID][]idgen.ID

	catalogRepo   catalog.Repository
	warehouseRepo warehouse.Repository
	siteRepo      siteconfig.Repository
	fxRepo        fxrates.Repository
}

func NewMemoryRepository(
	catRepo catalog.Repository,
	whRepo warehouse.Repository,
	siteRepo siteconfig.Repository,
	fxRepo fxrates.Repository,
) *MemoryRepository {
	return &MemoryRepository{
		packs:         make(map[idgen.ID]Pack),
		deletedPacks:  make(map[idgen.ID]bool),
		listings:      make(map[idgen.ID][]PackSiteListing),
		versions:      make(map[idgen.ID]PoolVersion),
		packVersions:  make(map[idgen.ID][]idgen.ID),
		catalogRepo:   catRepo,
		warehouseRepo: whRepo,
		siteRepo:      siteRepo,
		fxRepo:        fxRepo,
	}
}

func (r *MemoryRepository) HasActivePools(_ context.Context, _ warehouse.DBTX, warehouseID, skuID idgen.ID) (bool, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, v := range r.versions {
		if v.Status != PoolStatusActive {
			continue
		}
		for _, it := range v.Items {
			if it.WarehouseID == warehouseID && it.SKUID == skuID {
				return true, nil
			}
		}
	}
	return false, nil
}

func (r *MemoryRepository) CreatePack(_ context.Context, p Pack, listings []PackSiteListing, actor string) (Pack, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for id, ex := range r.packs {
		if !r.deletedPacks[id] && strings.EqualFold(ex.PackCode, p.PackCode) {
			return Pack{}, ErrConflict
		}
	}
	now := time.Now().UTC()
	p.Status = PackStatusDraft
	p.Revision = 1
	p.CreateBy = actor
	p.UpdateBy = actor
	p.CreatedAt = now
	p.UpdatedAt = now
	ls := make([]PackSiteListing, len(listings))
	for i, l := range listings {
		l.PackID = p.ID
		l.IsPublished = false
		l.UpdateBy = actor
		l.UpdatedAt = now
		ls[i] = l
	}
	sort.Slice(ls, func(i, j int) bool { return ls[i].SiteCode < ls[j].SiteCode })
	p.Listings = ls
	r.packs[p.ID] = p
	r.listings[p.ID] = ls
	return p, nil
}

func (r *MemoryRepository) UpdatePack(_ context.Context, p Pack, listings []PackSiteListing, expectedRevision uint32, actor string) (Pack, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	ex, ok := r.packs[p.ID]
	if !ok || r.deletedPacks[p.ID] {
		return Pack{}, ErrNotFound
	}
	if expectedRevision > 0 && ex.Revision != expectedRevision {
		return Pack{}, ErrVersionConflict
	}
	for id, other := range r.packs {
		if id != p.ID && !r.deletedPacks[id] && strings.EqualFold(other.PackCode, p.PackCode) {
			return Pack{}, ErrConflict
		}
	}
	now := time.Now().UTC()
	oldBySite := make(map[string]PackSiteListing)
	hasPublished := false
	for _, old := range r.listings[p.ID] {
		oldBySite[old.SiteCode] = old
		if old.IsPublished {
			hasPublished = true
		}
	}
	isLive := ex.Status == PackStatusPublished || hasPublished
	if isLive {
		if p.IPID != ex.IPID || p.IPCode != ex.IPCode || p.PackMode != ex.PackMode {
			return Pack{}, fmt.Errorf("%w: cannot change ip_code or pack_mode while pack is PUBLISHED; unpublish first", ErrConflict)
		}
		var dp DraftPoolConfig
		if err := json.Unmarshal(p.DraftPoolJSON, &dp); err != nil {
			return Pack{}, fmt.Errorf("%w: invalid draft_pool_json", ErrInvalidInput)
		}
		dp.StagedBasePriceMicroUSD = p.BasePriceMicroUSD
		dp.StagedTargetMarginPermille = p.TargetMarginPermille
		if listings != nil {
			staged := make([]SiteListingInput, 0, len(listings))
			for _, l := range listings {
				staged = append(staged, SiteListingInput{
					SiteCode:        l.SiteCode,
					PricingMode:     l.PricingMode,
					LocalPriceMinor: l.LocalPriceMinor,
					SortOrder:       l.SortOrder,
				})
			}
			dp.StagedListings = staged
		}
		raw, err := json.Marshal(dp)
		if err != nil {
			return Pack{}, err
		}
		p.DraftPoolJSON = raw
	}

	ex.PackCode = p.PackCode
	ex.IPID = p.IPID
	ex.IPCode = p.IPCode
	ex.PackMode = p.PackMode
	ex.DisplayName = p.DisplayName
	ex.DisplayNameI18n = p.DisplayNameI18n
	ex.TagLabel = p.TagLabel
	ex.UnboxContainerType = p.UnboxContainerType
	ex.TemplateCode = p.TemplateCode
	ex.CoverImageKey = p.CoverImageKey
	ex.CoverConfigJSON = p.CoverConfigJSON
	ex.DraftPoolJSON = p.DraftPoolJSON
	if !isLive {
		ex.BasePriceMicroUSD = p.BasePriceMicroUSD
		ex.TargetMarginPermille = p.TargetMarginPermille
	}
	ex.Revision++
	ex.UpdateBy = actor
	ex.UpdatedAt = now

	if listings != nil {
		next := make([]PackSiteListing, 0, len(listings))
		seen := make(map[string]bool)
		for _, l := range listings {
			l.PackID = p.ID
			if old, exists := oldBySite[l.SiteCode]; exists && old.IsPublished {
				// P0-1: Keep live pricing columns immutable while is_published=1
				old.SortOrder = l.SortOrder
				old.UpdateBy = actor
				old.UpdatedAt = now
				next = append(next, old)
				seen[l.SiteCode] = true
				continue
			}
			if old, exists := oldBySite[l.SiteCode]; exists {
				l.IsPublished = old.IsPublished
				l.PublishedAt = old.PublishedAt
				l.UnpublishedAt = old.UnpublishedAt
				l.UnpublishReason = old.UnpublishReason
			}
			l.UpdateBy = actor
			l.UpdatedAt = now
			next = append(next, l)
			seen[l.SiteCode] = true
		}
		for sc, old := range oldBySite {
			if !seen[sc] && old.IsPublished {
				next = append(next, old)
			}
		}
		sort.Slice(next, func(i, j int) bool { return next[i].SiteCode < next[j].SiteCode })
		r.listings[p.ID] = next
	}
	ex.Listings = append([]PackSiteListing(nil), r.listings[p.ID]...)
	r.packs[p.ID] = ex
	return ex, nil
}

func (r *MemoryRepository) GetPack(_ context.Context, packID idgen.ID) (Pack, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.packs[packID]
	if !ok || r.deletedPacks[packID] {
		return Pack{}, ErrNotFound
	}
	p.Listings = append([]PackSiteListing(nil), r.listings[packID]...)
	return p, nil
}

func (r *MemoryRepository) ListPacks(_ context.Context, f PackFilter) ([]Pack, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	kw := strings.ToLower(strings.TrimSpace(f.Keyword))
	out := make([]Pack, 0)
	allowedSet := make(map[string]bool, len(f.AllowedSites))
	hasWildcard := f.IsSuperAdmin
	for _, sc := range f.AllowedSites {
		if sc == "*" {
			hasWildcard = true
		} else {
			allowedSet[strings.ToUpper(strings.TrimSpace(sc))] = true
		}
	}
	for id, p := range r.packs {
		if r.deletedPacks[id] {
			continue
		}
		ls := r.listings[id]
		if f.OwnerSiteCode != "" {
			if p.OwnerSiteCode != f.OwnerSiteCode {
				if p.OwnerSiteCode != "GLOBAL" {
					continue
				}
				if !f.IsSuperAdmin {
					hasSite := false
					for _, l := range ls {
						if l.SiteCode == f.OwnerSiteCode {
							hasSite = true
							break
						}
					}
					if !hasSite {
						continue
					}
				}
			}
		} else if !hasWildcard {
			if p.OwnerSiteCode != "GLOBAL" {
				if !allowedSet[p.OwnerSiteCode] {
					continue
				}
			} else {
				hasSite := false
				for _, l := range ls {
					if allowedSet[l.SiteCode] {
						hasSite = true
						break
					}
				}
				if !hasSite {
					continue
				}
			}
		}
		if f.IPCode != "" && p.IPCode != f.IPCode {
			continue
		}
		if f.Status != "" && p.Status != f.Status {
			continue
		}
		if kw != "" && !strings.Contains(strings.ToLower(p.PackCode+" "+p.DisplayName), kw) {
			continue
		}
		p.Listings = append([]PackSiteListing(nil), r.listings[id]...)
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	if f.Limit > 0 && len(out) > f.Limit {
		out = out[:f.Limit]
	}
	return out, nil
}

func (r *MemoryRepository) SoftDeleteDraftPack(_ context.Context, packID idgen.ID, actor string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	p, ok := r.packs[packID]
	if !ok || r.deletedPacks[packID] {
		return ErrNotFound
	}
	if p.DrawCount > 0 || p.LatestVersionNo > 0 || len(r.packVersions[packID]) > 0 || p.Status != PackStatusDraft {
		return ErrHistoryImmutable
	}
	p.UpdateBy = actor
	r.packs[packID] = p
	r.deletedPacks[packID] = true
	return nil
}

func (r *MemoryRepository) LoadCompileSnapshot(ctx context.Context, _ Pack, targetListings []PackSiteListing, draft DraftPoolConfig, nowUTC time.Time) (CompileSnapshot, error) {
	snap := CompileSnapshot{
		NowUTC:          nowUTC.UTC(),
		SKUs:            make(map[idgen.ID]catalog.SKU),
		SitePrices:      make(map[string]catalog.SKUSitePrice),
		SupplyStates:    make(map[string]warehouse.SKUSupplyState),
		SupplyLedgers:   make(map[string]warehouse.SupplyLedger),
		ActiveQuotas:    make(map[string]warehouse.FuturesQuotaLedger),
		MaxInStockCosts: make(map[string][]LotCostMax),
		Warehouses:      make(map[idgen.ID]warehouse.Warehouse),
		SiteWarehouses:  make(map[string]bool),
		Sites:           make(map[string]siteconfig.Site),
		MarginPolicies:  make(map[string]SiteMarginPolicySnapshot),
		FXRates:         make(map[string]fxrates.RateVersion),
	}

	skuIDs := make([]idgen.ID, 0, len(draft.Items))
	whIDs := make(map[idgen.ID]struct{})
	for _, it := range draft.Items {
		skuIDs = append(skuIDs, it.SKUID)
		whIDs[it.WarehouseID] = struct{}{}
	}
	if r.catalogRepo != nil {
		skus, err := r.catalogRepo.GetSKUsByIDs(ctx, skuIDs)
		if err != nil {
			return CompileSnapshot{}, err
		}
		for _, s := range skus {
			snap.SKUs[s.ID] = s
		}
	}

	for _, l := range targetListings {
		sc := strings.ToUpper(strings.TrimSpace(l.SiteCode))
		if r.siteRepo != nil {
			if st, err := r.siteRepo.GetSite(ctx, sc); err == nil {
				snap.Sites[sc] = st
			}
			if pol, ok, err := r.siteRepo.GetActivePolicy(ctx, sc, siteconfig.PurposePackMargin); err == nil && ok && !pol.EffectiveAt.After(nowUTC.UTC()) {
				if cfg, pErr := siteconfig.ParseAndValidatePackMarginPolicy(pol.ConfigJSON); pErr == nil {
					snap.MarginPolicies[sc] = SiteMarginPolicySnapshot{Version: pol.Version, Config: cfg}
				}
			}
		}
		if r.fxRepo != nil {
			if fx, ok, err := r.fxRepo.GetActiveRate(ctx, sc); err == nil && ok && !fx.EffectiveAt.After(nowUTC.UTC()) {
				snap.FXRates[sc] = fx
			}
		}
		if r.catalogRepo != nil {
			prices, err := r.catalogRepo.GetSKUSitePricesBatch(ctx, sc, skuIDs)
			if err != nil {
				return CompileSnapshot{}, err
			}
			for id, p := range prices {
				snap.SitePrices[skuSiteKey(id, sc)] = p
			}
		}
	}

	if r.warehouseRepo != nil {
		for whID := range whIDs {
			if w, err := r.warehouseRepo.GetWarehouse(ctx, whID); err == nil {
				snap.Warehouses[whID] = w
				for _, sw := range w.MappedSites {
					if sw.IsEnabled {
						snap.SiteWarehouses[siteWHKey(sw.SiteCode, whID)] = true
					}
				}
			}
			summaries, err := r.warehouseRepo.ListInventorySummariesBySKUs(ctx, whID, skuIDs)
			if err != nil {
				return CompileSnapshot{}, err
			}
			for _, sum := range summaries {
				key := whSKUKey(whID, sum.SKUID)
				snap.SupplyStates[key] = sum.State
				snap.SupplyLedgers[key] = sum.Ledger
				for _, q := range sum.Quotas {
					if sum.State.SelectedSource != nil && *sum.State.SelectedSource == warehouse.SupplySourcePreorderQuota && q.SupplyRevision == sum.State.ActiveQuotaRevision {
						snap.ActiveQuotas[key] = q
					}
				}
			}
			if costsBySKU, cErr := r.warehouseRepo.ListMaxInStockCostsBySKUs(ctx, whID, skuIDs); cErr == nil {
				for sid, groups := range costsBySKU {
					key := whSKUKey(whID, sid)
					for _, g := range groups {
						snap.MaxInStockCosts[key] = append(snap.MaxInStockCosts[key], LotCostMax{
							HasCost:       true,
							CostCurrency:  g.CostCurrency,
							UnitCostMinor: g.MaxUnitMinor,
							CostPrecision: g.CostPrecision,
						})
					}
				}
			}
		}
	}
	return snap, nil
}

func (r *MemoryRepository) PublishOrRelistTx(ctx context.Context, params PublishTxParams) (PublishReceipt, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	p, ok := r.packs[params.PackID]
	if !ok || r.deletedPacks[params.PackID] {
		return PublishReceipt{}, ErrNotFound
	}
	if params.ExpectedRevision > 0 && p.Revision != params.ExpectedRevision {
		return PublishReceipt{}, ErrVersionConflict
	}
	var draft DraftPoolConfig
	if err := json.Unmarshal(p.DraftPoolJSON, &draft); err != nil {
		return PublishReceipt{}, fmt.Errorf("%w: invalid draft_pool_json", ErrInvalidInput)
	}
	listings := append([]PackSiteListing(nil), r.listings[p.ID]...)
	candidatePack, mergedListings := applyStagedPricing(p, listings, draft)
	targetListings, err := resolveTargetListings(mergedListings, params.TargetSiteCodes)
	if err != nil {
		return PublishReceipt{}, err
	}
	snap, err := r.LoadCompileSnapshot(ctx, candidatePack, targetListings, draft, params.NowUTC)
	if err != nil {
		return PublishReceipt{}, err
	}
	nextVerNo := p.LatestVersionNo + 1
	out, _, err := CompileAndProve(candidatePack, targetListings, draft, nextVerNo, snap)
	if err != nil {
		return PublishReceipt{}, err
	}

	nowUTC := params.NowUTC.UTC()
	grace := nowUTC.Add(NormalGraceWindow)
	for _, vid := range r.packVersions[p.ID] {
		v := r.versions[vid]
		if v.Status == PoolStatusActive {
			v.Status = PoolStatusSuperseded
			v.SupersededGraceUntil = &grace
			v.UpdateBy = params.Actor
			v.UpdatedAt = nowUTC
			r.versions[vid] = v
		}
	}

	for i := range out.Items {
		id, err := params.NextItemID()
		if err != nil {
			return PublishReceipt{}, err
		}
		out.Items[i].ID = id
		out.Items[i].PoolVersionID = params.PoolVersionID
	}

	pv := PoolVersion{
		ID:                   params.PoolVersionID,
		PackID:               p.ID,
		VersionNo:            nextVerNo,
		PackMode:             p.PackMode,
		PoolHash:             out.Compiled.PoolHash,
		Status:               PoolStatusActive,
		TotalWeight:          out.Compiled.TotalWeight,
		ExpectedCostMicroUSD: out.ExpectedCostMicroUSDCeil,
		MarginProofJSON:      out.ProofJSON,
		TierSummaryJSON:      out.TierJSON,
		Items:                out.Items,
		CreateBy:             params.Actor,
		UpdateBy:             params.Actor,
		CreatedAt:            nowUTC,
		UpdatedAt:            nowUTC,
	}
	r.versions[pv.ID] = pv
	r.packVersions[p.ID] = append(r.packVersions[p.ID], pv.ID)

	draft.StagedBasePriceMicroUSD = 0
	draft.StagedTargetMarginPermille = 0
	draft.StagedListings = nil
	cleanDraft, _ := json.Marshal(draft)

	vid := pv.ID
	p.ActivePoolVersionID = &vid
	p.LatestVersionNo = nextVerNo
	p.Status = PackStatusPublished
	p.BasePriceMicroUSD = candidatePack.BasePriceMicroUSD
	p.TargetMarginPermille = candidatePack.TargetMarginPermille
	p.DraftPoolJSON = cleanDraft
	p.Revision++
	p.UpdateBy = params.Actor
	p.UpdatedAt = nowUTC

	proofBySite := make(map[string]MarginProofSite, len(out.SiteProofs))
	for _, pr := range out.SiteProofs {
		proofBySite[pr.SiteCode] = pr
	}
	targetMap := make(map[string]PackSiteListing, len(targetListings))
	for _, tl := range targetListings {
		targetMap[tl.SiteCode] = tl
	}
	bySite := make(map[string]PackSiteListing, len(mergedListings))
	for _, l := range mergedListings {
		bySite[l.SiteCode] = l
	}
	for sc, tl := range targetMap {
		pr := proofBySite[sc]
		t := nowUTC
		tl.PackID = p.ID
		tl.Currency = pr.Currency
		tl.LocalPriceMinor = uint64(pr.PackPriceMinor)
		tl.IsPublished = true
		tl.PublishedAt = &t
		tl.UnpublishReason = ""
		tl.UpdateBy = params.Actor
		tl.UpdatedAt = nowUTC
		bySite[sc] = tl
	}
	for sc, l := range bySite {
		if _, isTarget := targetMap[sc]; !isTarget && len(params.TargetSiteCodes) > 0 && l.IsPublished {
			t := nowUTC
			l.IsPublished = false
			l.UnpublishedAt = &t
			l.UpdateBy = params.Actor
			l.UpdatedAt = nowUTC
			bySite[sc] = l
		}
	}
	finalListings := make([]PackSiteListing, 0, len(bySite))
	for _, l := range bySite {
		finalListings = append(finalListings, l)
	}
	sort.Slice(finalListings, func(i, j int) bool { return finalListings[i].SiteCode < finalListings[j].SiteCode })
	r.listings[p.ID] = finalListings
	p.Listings = append([]PackSiteListing(nil), finalListings...)
	r.packs[p.ID] = p

	return PublishReceipt{Pack: p, PoolVersion: pv}, nil
}

func (r *MemoryRepository) UnpublishTx(_ context.Context, params UnpublishTxParams) (Pack, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	p, ok := r.packs[params.PackID]
	if !ok || r.deletedPacks[params.PackID] {
		return Pack{}, ErrNotFound
	}
	if params.ExpectedRevision > 0 && p.Revision != params.ExpectedRevision {
		return Pack{}, ErrVersionConflict
	}
	if p.LatestVersionNo == 0 || p.Status == PackStatusDraft {
		return Pack{}, fmt.Errorf("%w: cannot unpublish a DRAFT pack that has never been published", ErrConflict)
	}
	nowUTC := params.NowUTC.UTC()
	listings := append([]PackSiteListing(nil), r.listings[p.ID]...)
	existingSites := make(map[string]bool, len(listings))
	for _, l := range listings {
		existingSites[l.SiteCode] = true
	}
	reqSites := make(map[string]bool)
	for _, sc := range params.SiteCodes {
		c := strings.ToUpper(strings.TrimSpace(sc))
		if c != "" {
			if !existingSites[c] {
				return Pack{}, fmt.Errorf("%w: site_code %q is not listed on pack %s", ErrInvalidInput, c, p.PackCode)
			}
			reqSites[c] = true
		}
	}

	if params.Mode == UnpublishEmergencyHalt {
		for i := range listings {
			listings[i].IsPublished = false
			t := nowUTC
			listings[i].UnpublishedAt = &t
			listings[i].UnpublishReason = params.Reason
			listings[i].UpdateBy = params.Actor
			listings[i].UpdatedAt = nowUTC
		}
		for _, vid := range r.packVersions[p.ID] {
			v := r.versions[vid]
			if v.Status == PoolStatusActive {
				v.Status = PoolStatusDisabledRisk
				v.SupersededGraceUntil = nil
				v.HaltReason = params.Reason
				v.ManualResumeRequired = true
				v.UpdateBy = params.Actor
				v.UpdatedAt = nowUTC
				r.versions[vid] = v
			} else if v.Status == PoolStatusSuperseded {
				v.SupersededGraceUntil = nil
				v.HaltReason = params.Reason
				v.UpdateBy = params.Actor
				v.UpdatedAt = nowUTC
				r.versions[vid] = v
			}
		}
		p.ActivePoolVersionID = nil
		p.Status = PackStatusDisabledRisk
		p.Revision++
	} else {
		rem := 0
		for i := range listings {
			if len(reqSites) == 0 || reqSites[listings[i].SiteCode] {
				listings[i].IsPublished = false
				t := nowUTC
				listings[i].UnpublishedAt = &t
				listings[i].UnpublishReason = params.Reason
				listings[i].UpdateBy = params.Actor
				listings[i].UpdatedAt = nowUTC
			} else if listings[i].IsPublished {
				rem++
			}
		}
		if rem == 0 {
			for _, vid := range r.packVersions[p.ID] {
				v := r.versions[vid]
				if v.Status == PoolStatusActive {
					v.Status = PoolStatusUnpublished
					v.SupersededGraceUntil = nil
					v.HaltReason = params.Reason
					v.UpdateBy = params.Actor
					v.UpdatedAt = nowUTC
					r.versions[vid] = v
				}
			}
			p.ActivePoolVersionID = nil
			p.Status = PackStatusUnpublished
		}
		p.Revision++
	}
	p.UpdateBy = params.Actor
	p.UpdatedAt = nowUTC
	r.listings[p.ID] = listings
	p.Listings = append([]PackSiteListing(nil), listings...)
	r.packs[p.ID] = p
	return p, nil
}

func (r *MemoryRepository) ListPoolVersions(_ context.Context, packID idgen.ID) ([]PoolVersion, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	vids := r.packVersions[packID]
	out := make([]PoolVersion, 0, len(vids))
	for _, id := range vids {
		out = append(out, r.versions[id])
	}
	sort.Slice(out, func(i, j int) bool { return out[i].VersionNo > out[j].VersionNo })
	return out, nil
}

func (r *MemoryRepository) GetPoolVersion(_ context.Context, versionID idgen.ID) (PoolVersion, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	v, ok := r.versions[versionID]
	if !ok {
		return PoolVersion{}, ErrNotFound
	}
	return v, nil
}

func (r *MemoryRepository) ValidateDrawVersion(_ context.Context, packID idgen.ID, siteCode string, expectedVersionNo uint32, nowUTC time.Time) (PoolVersion, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.packs[packID]
	if !ok || r.deletedPacks[packID] {
		return PoolVersion{}, ErrNotFound
	}
	if p.Status != PackStatusPublished {
		return PoolVersion{}, ErrPoolHalted
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	foundListing := false
	for _, l := range r.listings[packID] {
		if l.SiteCode == sc {
			foundListing = true
			if !l.IsPublished {
				return PoolVersion{}, ErrPoolHalted
			}
		}
	}
	if !foundListing {
		return PoolVersion{}, ErrNotFound
	}
	for _, vid := range r.packVersions[packID] {
		v := r.versions[vid]
		if v.VersionNo == expectedVersionNo {
			if v.Status == PoolStatusActive {
				return v, nil
			}
			if v.Status == PoolStatusSuperseded && v.SupersededGraceUntil != nil && v.SupersededGraceUntil.After(nowUTC.UTC()) {
				return v, nil
			}
			return PoolVersion{}, ErrPoolHalted
		}
	}
	return PoolVersion{}, ErrNotFound
}

func (r *MemoryRepository) ListPublishedPacksForSite(_ context.Context, siteCode, ipCode string) ([]PublicPackRow, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	ip := strings.ToUpper(strings.TrimSpace(ipCode))
	out := make([]PublicPackRow, 0)
	for id, p := range r.packs {
		if r.deletedPacks[id] || p.Status != PackStatusPublished || p.ActivePoolVersionID == nil {
			continue
		}
		if ip != "" && p.IPCode != ip {
			continue
		}
		v, ok := r.versions[*p.ActivePoolVersionID]
		if !ok || v.Status != PoolStatusActive {
			continue
		}
		for _, l := range r.listings[id] {
			if l.SiteCode == sc && l.IsPublished {
				out = append(out, PublicPackRow{Pack: p, Listing: l, PoolVersion: v})
				break
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Listing.SortOrder != out[j].Listing.SortOrder {
			return out[i].Listing.SortOrder < out[j].Listing.SortOrder
		}
		return out[i].Pack.ID < out[j].Pack.ID
	})
	return out, nil
}

func (r *MemoryRepository) GetPublishedPackForSite(_ context.Context, siteCode string, packID idgen.ID) (PublicPackRow, PoolVersion, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.packs[packID]
	if !ok || r.deletedPacks[packID] || p.Status != PackStatusPublished || p.ActivePoolVersionID == nil {
		return PublicPackRow{}, PoolVersion{}, ErrNotFound
	}
	v, ok := r.versions[*p.ActivePoolVersionID]
	if !ok || v.Status != PoolStatusActive {
		return PublicPackRow{}, PoolVersion{}, ErrNotFound
	}
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	for _, l := range r.listings[packID] {
		if l.SiteCode == sc && l.IsPublished {
			return PublicPackRow{Pack: p, Listing: l, PoolVersion: v}, v, nil
		}
	}
	return PublicPackRow{}, PoolVersion{}, ErrNotFound
}

func (r *MemoryRepository) IncrementDrawCountForTest(_ context.Context, packID idgen.ID, delta uint64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	p, ok := r.packs[packID]
	if !ok {
		return ErrNotFound
	}
	p.DrawCount += delta
	r.packs[packID] = p
	return nil
}

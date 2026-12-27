package packstudio

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

type Service struct {
	repo                   Repository
	catalogRepo            catalog.Repository
	catalogSvc             *catalog.Service
	whRepo                 warehouse.Repository
	siteRepo               siteconfig.Repository
	idgen                  *idgen.Generator
	auth                   *adminauth.Service
	clock                  func() time.Time
	requireUnpublishCoSign bool
	allowDevDualCoSign     bool
}

// SetUnpublishCoSign configures whether manual pack unpublish requires a verified 2/2 maker-checker approval.
func (s *Service) SetUnpublishCoSign(require, allowDevDualCoSign bool) {
	s.requireUnpublishCoSign = require
	s.allowDevDualCoSign = allowDevDualCoSign
}

func NewService(
	repo Repository,
	catRepo catalog.Repository,
	catSvc *catalog.Service,
	whRepo warehouse.Repository,
	siteRepo siteconfig.Repository,
	gen *idgen.Generator,
	authSvc *adminauth.Service,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:        repo,
		catalogRepo: catRepo,
		catalogSvc:  catSvc,
		whRepo:      whRepo,
		siteRepo:    siteRepo,
		idgen:       gen,
		auth:        authSvc,
		clock:       clock,
	}
}

func (s *Service) decoratePack(p Pack) Pack {
	if s.catalogSvc != nil && p.CoverImageKey != "" {
		p.CoverImageURL = s.catalogSvc.ResolvePublicURL(p.CoverImageKey)
	} else {
		p.CoverImageURL = ""
	}
	return p
}

func canAccessOwnerSite(op adminauth.Operator, siteCode string) bool {
	code := strings.ToUpper(strings.TrimSpace(siteCode))
	if code == "GLOBAL" {
		return op.IsSuperAdmin
	}
	return op.CanAccessSite(code)
}

// authorizePackRead enforces T0-6 multi-site isolation: non-super-admins can view a GLOBAL pack
// ONLY if they have access to at least one listed site, and unauthorized sites are stripped.
func authorizePackRead(op adminauth.Operator, p Pack) (Pack, bool) {
	if op.IsSuperAdmin {
		return p, true
	}
	if p.OwnerSiteCode != "GLOBAL" {
		if !op.CanAccessSite(p.OwnerSiteCode) {
			return Pack{}, false
		}
		return p, true
	}
	visibleListings := make([]PackSiteListing, 0, len(p.Listings))
	for _, l := range p.Listings {
		if op.CanAccessSite(l.SiteCode) {
			visibleListings = append(visibleListings, l)
		}
	}
	if len(visibleListings) == 0 {
		return Pack{}, false
	}
	p.Listings = visibleListings
	return p, true
}

// filterVersionForOperator strips MarginProofJSON entries belonging to unauthorized sites (T0-6).
func filterVersionForOperator(op adminauth.Operator, v PoolVersion) PoolVersion {
	if op.IsSuperAdmin || len(v.MarginProofJSON) == 0 {
		return v
	}
	var proofs []MarginProofSite
	if err := json.Unmarshal(v.MarginProofJSON, &proofs); err != nil {
		return v
	}
	filtered := make([]MarginProofSite, 0, len(proofs))
	for _, pr := range proofs {
		if op.CanAccessSite(pr.SiteCode) {
			filtered = append(filtered, pr)
		}
	}
	if raw, err := json.Marshal(filtered); err == nil {
		v.MarginProofJSON = raw
	}
	return v
}

func validateCoverLayerImg(raw string) error {
	s := strings.TrimSpace(raw)
	if s == "" {
		return fmt.Errorf("%w: cover layer img cannot be empty", ErrInvalidInput)
	}
	low := strings.ToLower(s)
	if strings.HasPrefix(low, "javascript:") || strings.HasPrefix(low, "vbscript:") || strings.HasPrefix(low, "data:") {
		return fmt.Errorf("%w: cover layer img scheme not allowed", ErrInvalidInput)
	}
	if strings.Contains(low, "/api/v1/admin/") {
		return fmt.Errorf("%w: cover layer img must use public media URL, not admin preview URL", ErrInvalidInput)
	}
	return nil
}

func (s *Service) hydratePackDraftSKUs(ctx context.Context, p Pack) Pack {
	if s.catalogRepo == nil || len(p.DraftPoolJSON) == 0 {
		return p
	}
	var dp DraftPoolConfig
	if err := json.Unmarshal(p.DraftPoolJSON, &dp); err != nil || len(dp.Items) == 0 {
		return p
	}
	ids := make([]idgen.ID, 0, len(dp.Items))
	for _, it := range dp.Items {
		if it.SKUID > 0 {
			ids = append(ids, it.SKUID)
		}
	}
	skus, err := s.catalogRepo.GetSKUsByIDs(ctx, ids)
	if err != nil || len(skus) == 0 {
		return p
	}
	byID := make(map[idgen.ID]catalog.SKU, len(skus))
	for _, sk := range skus {
		byID[sk.ID] = sk
	}
	priceSite := p.OwnerSiteCode
	if priceSite == "" || priceSite == "GLOBAL" {
		if len(p.Listings) > 0 {
			priceSite = p.Listings[0].SiteCode
		}
	}
	var priceMap map[idgen.ID]catalog.SKUSitePrice
	if priceSite != "" && priceSite != "GLOBAL" {
		priceMap, _ = s.catalogRepo.GetSKUSitePricesBatch(ctx, priceSite, ids)
	}
	for i := range dp.Items {
		if sk, ok := byID[dp.Items[i].SKUID]; ok {
			dp.Items[i].SKUCode = sk.SKUCode
			dp.Items[i].SKUDisplayName = sk.DisplayName
			dp.Items[i].SKUType = string(sk.SKUType)
			dp.Items[i].GradeEntity = sk.GradeEntity
			dp.Items[i].GradeScore = sk.GradeScore
			if s.catalogSvc != nil && sk.FrontImageKey != "" {
				dp.Items[i].FrontImageURL = s.catalogSvc.ResolvePublicURL(sk.FrontImageKey)
			}
		}
		if sp, ok := priceMap[dp.Items[i].SKUID]; ok && sp.ApprovedFMVMinor > 0 {
			dp.Items[i].ApprovedFMVMinor = sp.ApprovedFMVMinor
		}
	}
	if raw, err := json.Marshal(dp); err == nil {
		p.DraftPoolJSON = raw
	}
	return p
}

func (s *Service) validateAndBuildPack(ctx context.Context, op adminauth.Operator, req UpsertPackRequest) (Pack, []PackSiteListing, error) {
	ownerSite := strings.ToUpper(strings.TrimSpace(req.OwnerSiteCode))
	if ownerSite == "" {
		return Pack{}, nil, fmt.Errorf("%w: owner_site_code is required", ErrInvalidInput)
	}
	if !canAccessOwnerSite(op, ownerSite) {
		return Pack{}, nil, adminauth.ErrSiteForbidden
	}

	packCode := strings.ToUpper(strings.TrimSpace(req.PackCode))
	if packCode == "" || len(packCode) > 64 {
		return Pack{}, nil, fmt.Errorf("%w: pack_code is required (max 64 chars)", ErrInvalidInput)
	}
	displayName := strings.TrimSpace(req.DisplayName)
	if displayName == "" || len(displayName) > 128 {
		return Pack{}, nil, fmt.Errorf("%w: display_name is required (max 128 chars)", ErrInvalidInput)
	}

	// Resolve IP from dictionary
	var ip catalog.CatalogIP
	var err error
	if req.IPID > 0 {
		ip, err = s.catalogRepo.GetIPByID(ctx, req.IPID)
	} else if strings.TrimSpace(req.IPCode) != "" {
		ip, err = s.catalogRepo.GetIPByCode(ctx, req.IPCode)
	} else {
		return Pack{}, nil, fmt.Errorf("%w: ip_id or ip_code is required", ErrInvalidInput)
	}
	if err != nil {
		return Pack{}, nil, fmt.Errorf("%w: referenced IP not found", ErrInvalidInput)
	}

	packMode := req.PackMode
	if packMode == "" {
		packMode = PackModeVending
	}
	if packMode != PackModeVending && packMode != PackModeOripa {
		return Pack{}, nil, fmt.Errorf("%w: pack_mode must be VENDING or ORIPA", ErrInvalidInput)
	}

	container := req.UnboxContainerType
	if container == "" {
		container = ContainerFoilPouch
	}
	if !ValidContainerType(container) {
		return Pack{}, nil, fmt.Errorf("%w: unsupported unbox_container_type %q", ErrInvalidInput, container)
	}

	tplCode := strings.TrimSpace(req.TemplateCode)
	if tplCode == "" || len(tplCode) > 64 {
		return Pack{}, nil, fmt.Errorf("%w: template_code is required (max 64 chars)", ErrInvalidInput)
	}
	var coverKey string
	if tplCode == CustomMediaTemplate {
		if strings.TrimSpace(req.CoverImageURL) == "" {
			return Pack{}, nil, fmt.Errorf("%w: cover_image_url is required when template_code=CUSTOM_MEDIA", ErrInvalidInput)
		}
		if s.catalogSvc != nil {
			coverKey, err = s.catalogSvc.PromoteMediaForSite(ctx, op, ownerSite, req.CoverImageURL)
			if err != nil {
				return Pack{}, nil, fmt.Errorf("%w: %v", ErrInvalidInput, err)
			}
		} else {
			coverKey = strings.TrimSpace(req.CoverImageURL)
		}
	} else {
		coverKey = ""
	}

	// Validate cover_config_json (0..3 foreground layers)
	coverCfgRaw := req.CoverConfigJSON
	if len(coverCfgRaw) == 0 {
		coverCfgRaw = json.RawMessage(`{"showTitleOnCover":true,"layers":[]}`)
	} else if !json.Valid(coverCfgRaw) {
		return Pack{}, nil, fmt.Errorf("%w: cover_config_json must be valid JSON", ErrInvalidInput)
	}
	var parsedCover CoverConfig
	if err := json.Unmarshal(coverCfgRaw, &parsedCover); err != nil {
		return Pack{}, nil, fmt.Errorf("%w: invalid cover_config_json structure", ErrInvalidInput)
	}
	if len(parsedCover.Layers) > MaxCoverLayers {
		return Pack{}, nil, fmt.Errorf("%w: cover layers cannot exceed %d", ErrInvalidInput, MaxCoverLayers)
	}
	for _, ly := range parsedCover.Layers {
		if err := validateCoverLayerImg(ly.Img); err != nil {
			return Pack{}, nil, err
		}
	}

	nameI18n := req.DisplayNameI18n
	if len(nameI18n) == 0 {
		nameI18n, _ = json.Marshal(map[string]string{"en": displayName})
	} else if !json.Valid(nameI18n) {
		return Pack{}, nil, fmt.Errorf("%w: display_name_i18n must be valid JSON", ErrInvalidInput)
	}

	if req.BasePriceMicroUSD == 0 {
		return Pack{}, nil, fmt.Errorf("%w: base_price_micro_usd must be > 0", ErrInvalidInput)
	}
	targetMargin := req.TargetMarginPermille
	if targetMargin == 0 {
		targetMargin = uint16(margin.MinNetMarginPermille)
	}
	if targetMargin < uint16(margin.MinNetMarginPermille) || targetMargin >= 1000 {
		return Pack{}, nil, fmt.Errorf("%w: target_margin_permille must be between %d and 999", ErrInvalidInput, margin.MinNetMarginPermille)
	}

	// Normalize & store draft pool JSON (allow empty items only if saving initial skeleton? No: validate structure if items/tiers provided, or normalize empty)
	draftPool := req.DraftPool
	if draftPool.WeightMode == "" {
		draftPool.WeightMode = WeightModeInverseValue
	}
	for i := range draftPool.Tiers {
		draftPool.Tiers[i].TierCode = strings.ToUpper(strings.TrimSpace(draftPool.Tiers[i].TierCode))
	}
	// Strip display-only hints & client-forged staged fields before storing draft_pool_json
	draftPool.StagedBasePriceMicroUSD = 0
	draftPool.StagedTargetMarginPermille = 0
	draftPool.StagedListings = nil
	for i := range draftPool.Items {
		draftPool.Items[i].TierCode = strings.ToUpper(strings.TrimSpace(draftPool.Items[i].TierCode))
		draftPool.Items[i].SKUCode = ""
		draftPool.Items[i].SKUDisplayName = ""
		draftPool.Items[i].FrontImageURL = ""
		draftPool.Items[i].SKUType = ""
		draftPool.Items[i].GradeEntity = nil
		draftPool.Items[i].GradeScore = nil
		draftPool.Items[i].ApprovedFMVMinor = 0
	}
	if len(draftPool.Items) > 0 || len(draftPool.Tiers) > 0 {
		if len(draftPool.Tiers) > 0 && (len(draftPool.Tiers) < MinTiers || len(draftPool.Tiers) > MaxTiers) {
			return Pack{}, nil, fmt.Errorf("%w: tiers count must be between %d and %d", ErrInvalidInput, MinTiers, MaxTiers)
		}
		if len(draftPool.Items) > MaxPoolItems {
			return Pack{}, nil, fmt.Errorf("%w: pool items cannot exceed %d", ErrInvalidInput, MaxPoolItems)
		}
	}
	draftJSON, err := json.Marshal(draftPool)
	if err != nil {
		return Pack{}, nil, err
	}

	// Build & authorize site listings
	var listings []PackSiteListing
	if req.Listings != nil {
		listings = make([]PackSiteListing, 0, len(req.Listings))
		seenSite := make(map[string]bool, len(req.Listings))
		for _, li := range req.Listings {
			sc := strings.ToUpper(strings.TrimSpace(li.SiteCode))
			if sc == "" || seenSite[sc] {
				return Pack{}, nil, fmt.Errorf("%w: invalid or duplicate listing site_code %q", ErrInvalidInput, li.SiteCode)
			}
			if !op.CanAccessSite(sc) {
				return Pack{}, nil, adminauth.ErrSiteForbidden
			}
			if ownerSite != "GLOBAL" && sc != ownerSite {
				return Pack{}, nil, fmt.Errorf("%w: single-site pack (%s) cannot list on site %s", ErrInvalidInput, ownerSite, sc)
			}
			siteObj, err := s.siteRepo.GetSite(ctx, sc)
			if err != nil {
				return Pack{}, nil, fmt.Errorf("%w: listing site %q not found", ErrInvalidInput, sc)
			}
			pm := li.PricingMode
			if pm == "" {
				pm = PricingModeFixedLocal
			}
			if pm != PricingModeFixedLocal && pm != PricingModeFXFromUSD {
				return Pack{}, nil, fmt.Errorf("%w: pricing_mode must be FIXED_LOCAL or FX_FROM_USD", ErrInvalidInput)
			}
			if li.LocalPriceMinor == 0 {
				return Pack{}, nil, fmt.Errorf("%w: local_price_minor must be > 0 for site %s", ErrInvalidInput, sc)
			}
			sortOrder := li.SortOrder
			if sortOrder == 0 {
				sortOrder = 100
			}
			listings = append(listings, PackSiteListing{
				SiteCode:        sc,
				PricingMode:     pm,
				Currency:        siteObj.Currency,
				LocalPriceMinor: li.LocalPriceMinor,
				SortOrder:       sortOrder,
			})
			seenSite[sc] = true
		}
	}

	return Pack{
		PackCode:             packCode,
		OwnerSiteCode:        ownerSite,
		IPID:                 ip.ID,
		IPCode:               ip.IPCode,
		PackMode:             packMode,
		DisplayName:          displayName,
		DisplayNameI18n:      nameI18n,
		TagLabel:             strings.TrimSpace(req.TagLabel),
		UnboxContainerType:   container,
		TemplateCode:         tplCode,
		CoverImageKey:        coverKey,
		CoverConfigJSON:      coverCfgRaw,
		DraftPoolJSON:        draftJSON,
		BasePriceMicroUSD:    req.BasePriceMicroUSD,
		TargetMarginPermille: targetMargin,
	}, listings, nil
}

func (s *Service) CreatePack(ctx context.Context, op adminauth.Operator, req UpsertPackRequest, requestID string) (Pack, error) {
	pack, listings, err := s.validateAndBuildPack(ctx, op, req)
	if err != nil {
		return Pack{}, err
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return Pack{}, err
	}
	pack.ID = id
	created, err := s.repo.CreatePack(ctx, pack, listings, op.ActorTag())
	if err != nil {
		return Pack{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, created.OwnerSiteCode, "PACK_CREATE", "PACK", created.ID.String(), requestID, nil, map[string]any{
			"pack_id":   created.ID.String(),
			"pack_code": created.PackCode,
			"ip_code":   created.IPCode,
		})
	}
	return s.decoratePack(created), nil
}

func (s *Service) UpdatePack(ctx context.Context, op adminauth.Operator, packID idgen.ID, req UpsertPackRequest, requestID string) (Pack, error) {
	existing, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return Pack{}, err
	}
	if !canAccessOwnerSite(op, existing.OwnerSiteCode) {
		return Pack{}, adminauth.ErrSiteForbidden
	}
	if req.OwnerSiteCode == "" {
		req.OwnerSiteCode = existing.OwnerSiteCode
	}
	if strings.ToUpper(strings.TrimSpace(req.OwnerSiteCode)) != existing.OwnerSiteCode {
		return Pack{}, fmt.Errorf("%w: cannot change owner_site_code after creation", ErrInvalidInput)
	}
	pack, listings, err := s.validateAndBuildPack(ctx, op, req)
	if err != nil {
		return Pack{}, err
	}
	pack.ID = existing.ID
	expectedRev := req.ExpectedRevision
	if expectedRev == 0 {
		expectedRev = existing.Revision
	}
	updated, err := s.repo.UpdatePack(ctx, pack, listings, expectedRev, op.ActorTag())
	if err != nil {
		return Pack{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, updated.OwnerSiteCode, "PACK_UPDATE", "PACK", updated.ID.String(), requestID, nil, map[string]any{
			"pack_id":   updated.ID.String(),
			"pack_code": updated.PackCode,
			"revision":  updated.Revision,
		})
	}
	return s.decoratePack(updated), nil
}

func (s *Service) GetPack(ctx context.Context, op adminauth.Operator, packID idgen.ID) (Pack, error) {
	p, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return Pack{}, err
	}
	authorized, ok := authorizePackRead(op, p)
	if !ok {
		return Pack{}, adminauth.ErrSiteForbidden
	}
	return s.hydratePackDraftSKUs(ctx, s.decoratePack(authorized)), nil
}

func (s *Service) ListPacks(ctx context.Context, op adminauth.Operator, siteCode string, filter PackFilter) ([]Pack, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site != "" && !canAccessOwnerSite(op, site) {
		return nil, adminauth.ErrSiteForbidden
	}
	filter.OwnerSiteCode = site
	filter.IsSuperAdmin = op.IsSuperAdmin
	filter.AllowedSites = append([]string(nil), op.AllowedSites...)
	items, err := s.repo.ListPacks(ctx, filter)
	if err != nil {
		return nil, err
	}
	out := make([]Pack, 0, len(items))
	for _, p := range items {
		authorized, ok := authorizePackRead(op, p)
		if !ok {
			continue
		}
		out = append(out, s.hydratePackDraftSKUs(ctx, s.decoratePack(authorized)))
	}
	return out, nil
}

// PreviewCompile dry-runs 1e8 weight distribution, eligibility checks, and >= 5.5% exact margin proof
// without writing anything to the database.
func (s *Service) PreviewCompile(ctx context.Context, op adminauth.Operator, packID idgen.ID, req PreviewCompileRequest) (PreviewCompileResult, error) {
	pack, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return PreviewCompileResult{}, err
	}
	if !canAccessOwnerSite(op, pack.OwnerSiteCode) {
		return PreviewCompileResult{}, adminauth.ErrSiteForbidden
	}

	var draft DraftPoolConfig
	if req.DraftPool != nil {
		draft = *req.DraftPool
	} else if err := json.Unmarshal(pack.DraftPoolJSON, &draft); err != nil {
		return PreviewCompileResult{}, fmt.Errorf("%w: invalid draft_pool_json", ErrInvalidInput)
	}

	listings := pack.Listings
	if len(req.Listings) == 0 {
		pack, listings = applyStagedPricing(pack, listings, draft)
	} else {
		listings = make([]PackSiteListing, 0, len(req.Listings))
		for _, li := range req.Listings {
			sc := strings.ToUpper(strings.TrimSpace(li.SiteCode))
			if !op.CanAccessSite(sc) {
				return PreviewCompileResult{}, adminauth.ErrSiteForbidden
			}
			if pack.OwnerSiteCode != "GLOBAL" && sc != pack.OwnerSiteCode {
				return PreviewCompileResult{}, fmt.Errorf("%w: single-site pack (%s) cannot preview listing on site %s", ErrInvalidInput, pack.OwnerSiteCode, sc)
			}
			st, err := s.siteRepo.GetSite(ctx, sc)
			if err != nil {
				return PreviewCompileResult{}, fmt.Errorf("%w: site %q not found", ErrInvalidInput, sc)
			}
			pm := li.PricingMode
			if pm == "" {
				pm = PricingModeFixedLocal
			}
			listings = append(listings, PackSiteListing{
				PackID:          pack.ID,
				SiteCode:        sc,
				PricingMode:     pm,
				Currency:        st.Currency,
				LocalPriceMinor: li.LocalPriceMinor,
				SortOrder:       li.SortOrder,
			})
		}
	}
	if req.BasePriceMicroUSD != nil && *req.BasePriceMicroUSD > 0 {
		pack.BasePriceMicroUSD = *req.BasePriceMicroUSD
	}
	if req.TargetMarginPermille != nil && *req.TargetMarginPermille > 0 {
		pack.TargetMarginPermille = *req.TargetMarginPermille
	}

	targetListings, err := resolveTargetListings(listings, req.SiteCodes)
	if err != nil {
		return PreviewCompileResult{}, err
	}

	now := s.clock().UTC()
	snap, err := s.repo.LoadCompileSnapshot(ctx, pack, targetListings, draft, now)
	if err != nil {
		return PreviewCompileResult{}, err
	}
	nextVerNo := pack.LatestVersionNo + 1
	out, blocks, compileErr := CompileAndProve(pack, targetListings, draft, nextVerNo, snap)
	if compileErr != nil {
		if len(blocks) == 0 {
			blocks = []string{compileErr.Error()}
		}
		return PreviewCompileResult{
			VersionNo:            nextVerNo,
			TotalWeight:          margin.TotalWeightScale,
			ExpectedCostMicroUSD: out.ExpectedCostMicroUSDCeil,
			Tiers:                out.Tiers,
			Items:                out.Items,
			SiteProofs:           out.SiteProofs,
			Eligible:             false,
			BlockReasons:         blocks,
		}, nil
	}

	return PreviewCompileResult{
		VersionNo:            nextVerNo,
		PoolHash:             out.Compiled.PoolHash,
		TotalWeight:          out.Compiled.TotalWeight,
		ExpectedCostMicroUSD: out.ExpectedCostMicroUSDCeil,
		Tiers:                out.Tiers,
		Items:                out.Items,
		SiteProofs:           out.SiteProofs,
		Eligible:             true,
	}, nil
}

// Publish atomically validates & publishes a pack to target sites, creating an immutable bd_pool_versions row.
func (s *Service) Publish(ctx context.Context, op adminauth.Operator, packID idgen.ID, req PublishPackRequest, requestID string) (PublishReceipt, error) {
	return s.publishOrRelistInternal(ctx, op, packID, req.ExpectedRevision, req.SiteCodes, "PACK_PUBLISH", requestID)
}

func (s *Service) publishOrRelistInternal(ctx context.Context, op adminauth.Operator, packID idgen.ID, expectedRevision uint32, siteCodes []string, auditAction, requestID string) (PublishReceipt, error) {
	existing, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return PublishReceipt{}, err
	}
	if !canAccessOwnerSite(op, existing.OwnerSiteCode) {
		return PublishReceipt{}, adminauth.ErrSiteForbidden
	}
	for _, sc := range siteCodes {
		if !op.CanAccessSite(strings.ToUpper(strings.TrimSpace(sc))) {
			return PublishReceipt{}, adminauth.ErrSiteForbidden
		}
	}
	verID, err := s.idgen.NextID()
	if err != nil {
		return PublishReceipt{}, err
	}
	receipt, err := s.repo.PublishOrRelistTx(ctx, PublishTxParams{
		PackID:           packID,
		ExpectedRevision: expectedRevision,
		TargetSiteCodes:  siteCodes,
		PoolVersionID:    verID,
		NextItemID:       s.idgen.NextID,
		NowUTC:           s.clock().UTC(),
		Actor:            op.ActorTag(),
	})
	if err != nil {
		return PublishReceipt{}, err
	}
	receipt.Pack = s.decoratePack(receipt.Pack)
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, receipt.Pack.OwnerSiteCode, auditAction, "PACK", receipt.Pack.ID.String(), requestID, nil, map[string]any{
			"pack_id":         receipt.Pack.ID.String(),
			"pool_version_id": receipt.PoolVersion.ID.String(),
			"version_no":      receipt.PoolVersion.VersionNo,
			"pool_hash":       receipt.PoolVersion.PoolHash,
		})
	}
	return receipt, nil
}

func (s *Service) ListPoolVersions(ctx context.Context, op adminauth.Operator, packID idgen.ID) ([]PoolVersion, error) {
	p, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return nil, err
	}
	if _, ok := authorizePackRead(op, p); !ok {
		return nil, adminauth.ErrSiteForbidden
	}
	vers, err := s.repo.ListPoolVersions(ctx, packID)
	if err != nil {
		return nil, err
	}
	for i := range vers {
		vers[i] = filterVersionForOperator(op, vers[i])
	}
	return vers, nil
}

func (s *Service) GetPoolVersion(ctx context.Context, op adminauth.Operator, packID, versionID idgen.ID) (PoolVersion, error) {
	p, err := s.repo.GetPack(ctx, packID)
	if err != nil {
		return PoolVersion{}, err
	}
	if _, ok := authorizePackRead(op, p); !ok {
		return PoolVersion{}, adminauth.ErrSiteForbidden
	}
	v, err := s.repo.GetPoolVersion(ctx, versionID)
	if err != nil || v.PackID != packID {
		return PoolVersion{}, ErrNotFound
	}
	return filterVersionForOperator(op, v), nil
}

// ListPublicPacks serves GET /api/v1/packs (player-safe, small-table driven, unpublished invisible).
func (s *Service) ListPublicPacks(ctx context.Context, siteCode, ipCode string) ([]PublicPackSummary, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" {
		return nil, siteconfig.ErrSiteDisabled
	}
	st, err := s.siteRepo.GetSite(ctx, sc)
	if err != nil || !st.IsEnabled {
		return nil, siteconfig.ErrSiteDisabled
	}
	rows, err := s.repo.ListPublishedPacksForSite(ctx, sc, ipCode)
	if err != nil {
		return nil, err
	}
	out := make([]PublicPackSummary, 0, len(rows))
	for _, r := range rows {
		out = append(out, s.toPublicSummary(r))
	}
	return out, nil
}

// GetPublicPackDetail serves GET /api/v1/packs/{pack_id} (returns 404 for unpublished/halted packs,
// strips all internal_condition / cost / cert fields via catalog.ToPublicSKU).
func (s *Service) GetPublicPackDetail(ctx context.Context, siteCode string, packID idgen.ID) (PublicPackDetail, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	if sc == "" {
		return PublicPackDetail{}, siteconfig.ErrSiteDisabled
	}
	st, err := s.siteRepo.GetSite(ctx, sc)
	if err != nil || !st.IsEnabled {
		return PublicPackDetail{}, siteconfig.ErrSiteDisabled
	}
	row, ver, err := s.repo.GetPublishedPackForSite(ctx, sc, packID)
	if err != nil {
		return PublicPackDetail{}, ErrNotFound
	}

	skuIDs := make([]idgen.ID, 0, len(ver.Items))
	for _, it := range ver.Items {
		skuIDs = append(skuIDs, it.SKUID)
	}
	skus, err := s.catalogRepo.GetSKUsByIDs(ctx, skuIDs)
	if err != nil {
		return PublicPackDetail{}, err
	}
	skuMap := make(map[idgen.ID]catalog.SKU, len(skus))
	for _, sk := range skus {
		if s.catalogSvc != nil {
			sk.FrontImageURL = s.catalogSvc.ResolvePublicURL(sk.FrontImageKey)
			sk.BackImageURL = s.catalogSvc.ResolvePublicURL(sk.BackImageKey)
		}
		skuMap[sk.ID] = sk
	}

	skuPrices, _ := s.catalogRepo.GetSKUSitePricesBatch(ctx, sc, skuIDs)

	pubItems := make([]PublicPoolItem, 0, len(ver.Items))
	for _, it := range ver.Items {
		sk := skuMap[it.SKUID]
		fmvMinor := it.FMVSnapshotMinor
		fmvCcy := it.FMVSnapshotCurrency
		if !strings.EqualFold(fmvCcy, row.Listing.Currency) {
			if sp, ok := skuPrices[it.SKUID]; ok && strings.EqualFold(sp.Currency, row.Listing.Currency) && sp.ApprovedFMVMinor > 0 {
				fmvMinor = sp.ApprovedFMVMinor
				fmvCcy = sp.Currency
			} else if len(it.CurrencyCapsJSON) > 0 {
				var caps []margin.CurrencyItemCap
				if json.Unmarshal(it.CurrencyCapsJSON, &caps) == nil {
					for _, cc := range caps {
						if strings.EqualFold(cc.Currency, row.Listing.Currency) && cc.MaxLandedDeliverMinor > 0 {
							fmvMinor = uint64(cc.MaxLandedDeliverMinor)
							fmvCcy = cc.Currency
							break
						}
					}
				}
			}
		}
		pubItems = append(pubItems, PublicPoolItem{
			TierCode:    it.TierCode,
			Weight:      it.Weight,
			TicketStart: it.TicketStart,
			TicketEnd:   it.TicketEnd,
			FMVMinor:    fmvMinor,
			FMVCurrency: fmvCcy,
			SKU:         catalog.ToPublicSKU(sk),
		})
	}

	return PublicPackDetail{
		Pack:        s.toPublicSummary(row),
		TotalWeight: ver.TotalWeight,
		Items:       pubItems,
	}, nil
}

func (s *Service) toPublicSummary(r PublicPackRow) PublicPackSummary {
	p := s.decoratePack(r.Pack)
	var tiers []TierSummary
	_ = json.Unmarshal(r.PoolVersion.TierSummaryJSON, &tiers)
	if tiers == nil {
		tiers = []TierSummary{}
	}
	return PublicPackSummary{
		ID:                 p.ID,
		PackCode:           p.PackCode,
		IPCode:             p.IPCode,
		PackMode:           p.PackMode,
		DisplayName:        p.DisplayName,
		DisplayNameI18n:    p.DisplayNameI18n,
		TagLabel:           p.TagLabel,
		UnboxContainerType: p.UnboxContainerType,
		TemplateCode:       p.TemplateCode,
		CoverImageURL:      p.CoverImageURL,
		CoverConfigJSON:    p.CoverConfigJSON,
		SiteCode:           r.Listing.SiteCode,
		Currency:           r.Listing.Currency,
		LocalPriceMinor:    r.Listing.LocalPriceMinor,
		SortOrder:          r.Listing.SortOrder,
		ActiveVersionNo:    r.PoolVersion.VersionNo,
		PoolHash:           r.PoolVersion.PoolHash,
		Tiers:              tiers,
		PublishedAt:        r.Listing.PublishedAt,
	}
}

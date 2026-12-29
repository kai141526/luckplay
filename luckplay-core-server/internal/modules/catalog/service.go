package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
	"luckplay-core-server/internal/platform/tz"
)

const PendingMediaTTL = 24 * time.Hour

type Service struct {
	repo               Repository
	store              mediastore.ObjectStore
	sites              siteconfig.Repository
	idgen              *idgen.Generator
	auth               *adminauth.Service
	supplyLookup       SKUSupplyLookup
	mediaRedactor      MediaRedactor
	publicMediaBaseURL string
	clock              func() time.Time
}

func NewService(
	repo Repository,
	store mediastore.ObjectStore,
	sites siteconfig.Repository,
	gen *idgen.Generator,
	authSvc *adminauth.Service,
	publicMediaBaseURL string,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:               repo,
		store:              store,
		sites:              sites,
		idgen:              gen,
		auth:               authSvc,
		publicMediaBaseURL: strings.TrimRight(strings.TrimSpace(publicMediaBaseURL), "/"),
		clock:              clock,
	}
}

// SetSupplyLookup attaches the S2.2 warehouse supply checker for S2.5 Pack Studio SKU picker readiness.
func (s *Service) SetSupplyLookup(lookup SKUSupplyLookup) {
	s.supplyLookup = lookup
}

// SetMediaRedactor attaches the S8.2 Zone 3 in-memory EXIF-stripping & cert-barcode masking client.
func (s *Service) SetMediaRedactor(r MediaRedactor) {
	s.mediaRedactor = r
}

// ResolvePublicURL turns a stored relative key (perm/...) into a public URL using PUBLIC_MEDIA_BASE_URL.
func (s *Service) ResolvePublicURL(storageKey string) string {
	return mediastore.ResolvePublicURL(s.publicMediaBaseURL, storageKey)
}

// PromoteMediaForSite validates site ownership & promotes PENDING tmp/ media to ACTIVE perm/ storage.
func (s *Service) PromoteMediaForSite(ctx context.Context, op adminauth.Operator, targetSite string, rawKey string) (string, error) {
	return s.resolveAndPromoteMedia(ctx, op, targetSite, rawKey)
}

func (s *Service) decorateMedia(m PublicMedia) PublicMedia {
	m.PreviewURL = "/api/v1/admin/media/" + m.ID.String()
	if m.Status == MediaStatusActive && strings.HasPrefix(m.StorageKey, "perm/") {
		m.PublicURL = mediastore.ResolvePublicURL(s.publicMediaBaseURL, m.StorageKey)
	}
	return m
}

func (s *Service) decorateIP(ip CatalogIP) CatalogIP {
	ip.IconURL = mediastore.ResolvePublicURL(s.publicMediaBaseURL, ip.IconKey)
	ip.DefaultBackImageURL = mediastore.ResolvePublicURL(s.publicMediaBaseURL, ip.DefaultBackImageKey)
	return ip
}

func (s *Service) decorateSKU(item SKU, price *SKUSitePrice, now time.Time) SKU {
	item.FrontImageURL = mediastore.ResolvePublicURL(s.publicMediaBaseURL, item.FrontImageKey)
	item.BackImageURL = mediastore.ResolvePublicURL(s.publicMediaBaseURL, item.BackImageKey)
	if price != nil {
		cp := *price
		cp.EffectiveStatus = EffectivePriceStatus(&cp, now)
		item.SitePrice = &cp
		item.EffectivePricingStatus = cp.EffectiveStatus
	} else {
		item.EffectivePricingStatus = PricingStatusUnresolved
	}
	return item
}

func canAccessOwnerSite(op adminauth.Operator, siteCode string) bool {
	code := strings.ToUpper(strings.TrimSpace(siteCode))
	if code == "GLOBAL" {
		return op.IsSuperAdmin
	}
	return op.CanAccessSite(code)
}

// UploadMedia validates magic bytes & safety rules, stores under tmp/ (PENDING, 24h TTL), and records bd_public_media.
func (s *Service) UploadMedia(
	ctx context.Context,
	op adminauth.Operator,
	siteCode string,
	bizTag string,
	filename string,
	data []byte,
	isManualPriority bool,
) (PublicMedia, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" {
		return PublicMedia{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	if !canAccessOwnerSite(op, site) {
		return PublicMedia{}, adminauth.ErrSiteForbidden
	}
	det, err := mediastore.ValidateAndSniff(filename, data)
	if err != nil {
		return PublicMedia{}, fmt.Errorf("%w: %v", ErrInvalidInput, err)
	}
	normTag := strings.ToUpper(strings.TrimSpace(bizTag))
	// S8.2: Route ALL SKU card images through Zone 3 in-memory redactor (zero EXIF/GPS, slab cert/barcode masking)
	// whenever configured. Fails closed on unredacted image formats (e.g. WebP/AVIF) so metadata can never bypass stripping.
	isSKUCardTag := normTag == "SKU_FRONT" || normTag == "SKU_BACK" ||
		strings.HasPrefix(normTag, "SKU_FRONT_") ||
		strings.HasPrefix(normTag, "SKU_BACK_") ||
		strings.HasPrefix(normTag, "SKU_CARD_")
	if s.mediaRedactor != nil && isSKUCardTag {
		if det.MimeType != "image/jpeg" && det.MimeType != "image/png" {
			return PublicMedia{}, fmt.Errorf("%w: SKU card photos require JPEG or PNG for mandatory EXIF/barcode redaction", ErrInvalidInput)
		}
		grader := ""
		switch {
		case strings.HasPrefix(normTag, "SKU_FRONT_"):
			grader = strings.TrimPrefix(normTag, "SKU_FRONT_")
		case strings.HasPrefix(normTag, "SKU_BACK_"):
			grader = strings.TrimPrefix(normTag, "SKU_BACK_")
		case strings.HasPrefix(normTag, "SKU_CARD_"):
			grader = strings.TrimPrefix(normTag, "SKU_CARD_")
		}
		redacted, rErr := s.mediaRedactor.RedactImage(ctx, data, grader)
		if rErr != nil {
			return PublicMedia{}, fmt.Errorf("media redaction failed: %w", rErr)
		}
		data = redacted
		det, err = mediastore.ValidateAndSniff(filename, data)
		if err != nil {
			return PublicMedia{}, fmt.Errorf("%w: %v", ErrInvalidInput, err)
		}
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return PublicMedia{}, err
	}
	now := s.clock().UTC()
	tmpKey := mediastore.BuildTempKey(site, now.Year(), int(now.Month()), id.String(), det.Ext)
	if err := s.store.Put(ctx, tmpKey, det.MimeType, data); err != nil {
		return PublicMedia{}, err
	}
	metaRaw, _ := json.Marshal(det.Meta)
	exp := now.Add(PendingMediaTTL)
	rec := PublicMedia{
		ID:               id,
		OwnerSiteCode:    site,
		MediaType:        det.MediaType,
		BizTag:           strings.ToUpper(strings.TrimSpace(bizTag)),
		SourceType:       MediaSourceManualUpload,
		IsManualPriority: isManualPriority,
		StorageKey:       tmpKey,
		MimeType:         det.MimeType,
		ByteSize:         det.ByteSize,
		SHA256:           det.SHA256,
		MetaJSON:         metaRaw,
		Status:           MediaStatusPending,
		ExpiresAt:        &exp,
		CreateBy:         op.ActorTag(),
		CreatedAt:        now,
	}
	if err := s.repo.InsertMedia(ctx, rec); err != nil {
		_ = s.store.Delete(ctx, tmpKey)
		return PublicMedia{}, err
	}
	return s.decorateMedia(rec), nil
}

// OpenAdminMedia allows Zone 5 Admin preview of both PENDING and ACTIVE media within operator site scope.
func (s *Service) OpenAdminMedia(ctx context.Context, op adminauth.Operator, id idgen.ID) (PublicMedia, io.ReadCloser, error) {
	m, err := s.repo.GetMediaByID(ctx, id)
	if err != nil {
		return PublicMedia{}, nil, err
	}
	if m.Status == MediaStatusDisabled {
		return PublicMedia{}, nil, ErrNotFound
	}
	if m.OwnerSiteCode != "GLOBAL" && !op.CanAccessSite(m.OwnerSiteCode) {
		return PublicMedia{}, nil, adminauth.ErrSiteForbidden
	}
	rc, err := s.store.Open(ctx, m.StorageKey)
	if err != nil {
		return PublicMedia{}, nil, ErrNotFound
	}
	return s.decorateMedia(m), rc, nil
}

// OpenPublicMedia serves ONLY ACTIVE media under perm/. Unsubmitted tmp/ or PENDING media strictly return ErrNotFound.
func (s *Service) OpenPublicMedia(ctx context.Context, rawKey string) (PublicMedia, io.ReadCloser, error) {
	cleaned, err := mediastore.CleanKey(rawKey)
	if err != nil || !strings.HasPrefix(cleaned, "perm/") {
		return PublicMedia{}, nil, ErrNotFound
	}
	m, err := s.repo.GetMediaByKey(ctx, cleaned)
	if err != nil {
		return PublicMedia{}, nil, ErrNotFound
	}
	if m.Status != MediaStatusActive {
		return PublicMedia{}, nil, ErrNotFound
	}
	rc, err := s.store.Open(ctx, m.StorageKey)
	if err != nil {
		return PublicMedia{}, nil, ErrNotFound
	}
	return s.decorateMedia(m), rc, nil
}

// resolveAndPromoteMedia validates that rawKey belongs to bd_public_media within site scope and promotes tmp/ -> perm/.
func (s *Service) resolveAndPromoteMedia(ctx context.Context, op adminauth.Operator, targetSite string, rawKey string) (string, error) {
	trimmed := strings.TrimSpace(rawKey)
	if trimmed == "" {
		return "", nil
	}
	cleaned, err := mediastore.CleanKey(trimmed)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrMediaNotAllowed, err)
	}
	m, err := s.repo.GetMediaByKey(ctx, cleaned)
	if err != nil {
		return "", ErrMediaNotAllowed
	}
	if m.Status == MediaStatusDisabled {
		return "", ErrMediaNotAllowed
	}
	if m.OwnerSiteCode != "GLOBAL" && m.OwnerSiteCode != targetSite && !op.CanAccessSite(m.OwnerSiteCode) {
		return "", ErrMediaNotAllowed
	}
	if m.Status == MediaStatusActive {
		if !strings.HasPrefix(m.StorageKey, "perm/") {
			return "", ErrMediaNotAllowed
		}
		return m.StorageKey, nil
	}
	// Promote PENDING tmp/... -> perm/...
	permKey, err := mediastore.PromoteKey(m.StorageKey)
	if err != nil {
		return "", ErrMediaNotAllowed
	}
	if err := s.store.Move(ctx, m.StorageKey, permKey); err != nil {
		return "", fmt.Errorf("promote media object failed: %w", err)
	}
	if err := s.repo.PromoteMediaKey(ctx, m.ID, permKey, op.ActorTag()); err != nil {
		return "", err
	}
	return permKey, nil
}

// CleanupExpiredPendingMedia deletes expired unsubmitted tmp/ objects and hard-deletes their PENDING DB rows.
// Already-promoted ACTIVE records are never touched.
func (s *Service) CleanupExpiredPendingMedia(ctx context.Context, limit int) (int, error) {
	if locker, ok := s.repo.(interface {
		AcquireGCLock(context.Context) (func(), bool, error)
	}); ok {
		release, acquired, err := locker.AcquireGCLock(ctx)
		if err != nil || !acquired {
			return 0, err
		}
		defer release()
	}
	if limit <= 0 || limit > 500 {
		limit = 500
	}
	expired, err := s.repo.ListExpiredPendingMedia(ctx, s.clock().UTC(), limit)
	if err != nil {
		return 0, err
	}
	cleaned := 0
	for _, m := range expired {
		if m.Status != MediaStatusPending || !strings.HasPrefix(m.StorageKey, "tmp/") {
			continue
		}
		if err := s.store.Delete(ctx, m.StorageKey); err != nil {
			continue
		}
		if deleted, err := s.repo.HardDeletePendingMedia(ctx, m.ID); err == nil && deleted {
			cleaned++
		}
	}
	return cleaned, nil
}

type UpsertIPRequest struct {
	IPCode              string          `json:"ip_code"`
	NameEN              string          `json:"name_en"`
	NameI18n            json.RawMessage `json:"name_i18n"`
	IconURL             string          `json:"icon_url"`
	DefaultBackImageURL string          `json:"default_back_image_url"`
	OwnerSiteCode       string          `json:"owner_site_code"`
	SortOrder           int             `json:"sort_order"`
	IsActive            *bool           `json:"is_active"`
}

func (s *Service) ListIPs(ctx context.Context, onlyActive bool) ([]CatalogIP, error) {
	list, err := s.repo.ListIPs(ctx, onlyActive)
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i] = s.decorateIP(list[i])
	}
	return list, nil
}

func (s *Service) CreateIP(ctx context.Context, op adminauth.Operator, req UpsertIPRequest) (CatalogIP, error) {
	code := strings.ToUpper(strings.TrimSpace(req.IPCode))
	nameEN := strings.TrimSpace(req.NameEN)
	if code == "" || len(code) > 32 || nameEN == "" {
		return CatalogIP{}, fmt.Errorf("%w: ip_code and name_en are required", ErrInvalidInput)
	}
	nameI18n := req.NameI18n
	if len(nameI18n) == 0 {
		nameI18n, _ = json.Marshal(map[string]string{"en": nameEN})
	} else if !json.Valid(nameI18n) {
		return CatalogIP{}, fmt.Errorf("%w: name_i18n must be valid JSON", ErrInvalidInput)
	}
	site := strings.ToUpper(strings.TrimSpace(req.OwnerSiteCode))
	if site == "" {
		site = "GLOBAL"
	}
	iconKey, err := s.resolveAndPromoteMedia(ctx, op, site, req.IconURL)
	if err != nil {
		return CatalogIP{}, err
	}
	backKey, err := s.resolveAndPromoteMedia(ctx, op, site, req.DefaultBackImageURL)
	if err != nil {
		return CatalogIP{}, err
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return CatalogIP{}, err
	}
	active := true
	if req.IsActive != nil {
		active = *req.IsActive
	}
	sortOrder := req.SortOrder
	if sortOrder == 0 {
		sortOrder = 100
	}
	ip := CatalogIP{
		ID:                  id,
		IPCode:              code,
		NameEN:              nameEN,
		NameI18n:            nameI18n,
		IconKey:             iconKey,
		DefaultBackImageKey: backKey,
		SortOrder:           sortOrder,
		IsActive:            active,
		CreateBy:            op.ActorTag(),
		UpdateBy:            op.ActorTag(),
	}
	if err := s.repo.CreateIP(ctx, ip); err != nil {
		return CatalogIP{}, err
	}
	created, err := s.repo.GetIPByID(ctx, id)
	if err != nil {
		return s.decorateIP(ip), nil
	}
	return s.decorateIP(created), nil
}

func (s *Service) UpdateIP(ctx context.Context, op adminauth.Operator, id idgen.ID, req UpsertIPRequest) (CatalogIP, error) {
	existing, err := s.repo.GetIPByID(ctx, id)
	if err != nil {
		return CatalogIP{}, err
	}
	nameEN := strings.TrimSpace(req.NameEN)
	if nameEN == "" {
		return CatalogIP{}, fmt.Errorf("%w: name_en is required", ErrInvalidInput)
	}
	nameI18n := req.NameI18n
	if len(nameI18n) == 0 {
		nameI18n = existing.NameI18n
	} else if !json.Valid(nameI18n) {
		return CatalogIP{}, fmt.Errorf("%w: name_i18n must be valid JSON", ErrInvalidInput)
	}
	site := strings.ToUpper(strings.TrimSpace(req.OwnerSiteCode))
	if site == "" {
		site = "GLOBAL"
	}
	iconKey, err := s.resolveAndPromoteMedia(ctx, op, site, req.IconURL)
	if err != nil {
		return CatalogIP{}, err
	}
	backKey, err := s.resolveAndPromoteMedia(ctx, op, site, req.DefaultBackImageURL)
	if err != nil {
		return CatalogIP{}, err
	}
	active := existing.IsActive
	if req.IsActive != nil {
		active = *req.IsActive
	}
	sortOrder := existing.SortOrder
	if req.SortOrder != 0 {
		sortOrder = req.SortOrder
	}
	existing.NameEN = nameEN
	existing.NameI18n = nameI18n
	existing.IconKey = iconKey
	existing.DefaultBackImageKey = backKey
	existing.SortOrder = sortOrder
	existing.IsActive = active
	existing.UpdateBy = op.ActorTag()
	if err := s.repo.UpdateIP(ctx, existing); err != nil {
		return CatalogIP{}, err
	}
	updated, err := s.repo.GetIPByID(ctx, id)
	if err != nil {
		return s.decorateIP(existing), nil
	}
	return s.decorateIP(updated), nil
}

type UpsertSKURequest struct {
	SKUCode             string              `json:"sku_code"`
	OwnerSiteCode       string              `json:"owner_site_code"`
	IPID                idgen.ID            `json:"ip_id"`
	IPCode              string              `json:"ip_code"`
	SKUType             SKUType             `json:"sku_type"`
	DeliveryMode        DeliveryMode        `json:"delivery_mode"`
	PrintLang           string              `json:"print_lang"`
	DisplayName         string              `json:"display_name"`
	DisplayNameI18n     json.RawMessage     `json:"display_name_i18n"`
	FrontImageURL       string              `json:"front_image_url"`
	BackImageURL        string              `json:"back_image_url"`
	CardRenderMode      CardRenderMode      `json:"card_render_mode"`
	SetCode             *string             `json:"set_code"`
	CardNo              *string             `json:"card_no"`
	GradeEntity         *string             `json:"grade_entity"`
	GradeScore          *uint16             `json:"grade_score"`
	GradeLabel          *string             `json:"grade_label"`
	PricingMode         PricingMode         `json:"pricing_mode"`
	BaseFMVMicroUSD     uint64              `json:"base_fmv_micro_usd"`
	ShippingBillingMode ShippingBillingMode `json:"shipping_billing_mode"`
	SlotUnits           *uint8              `json:"slot_units"`
	DisabledForGacha    bool                `json:"disabled_for_gacha"`
	AttributesJSON      json.RawMessage     `json:"attributes_json"`
	ExpectedRevision    uint32              `json:"expected_revision"`
}

func (s *Service) validateAndBuildSKU(ctx context.Context, op adminauth.Operator, req UpsertSKURequest) (SKU, error) {
	site := strings.ToUpper(strings.TrimSpace(req.OwnerSiteCode))
	if site == "" {
		return SKU{}, fmt.Errorf("%w: owner_site_code is required", ErrInvalidInput)
	}
	if !canAccessOwnerSite(op, site) {
		return SKU{}, adminauth.ErrSiteForbidden
	}

	var ip CatalogIP
	var err error
	if req.IPID > 0 {
		ip, err = s.repo.GetIPByID(ctx, req.IPID)
	} else if strings.TrimSpace(req.IPCode) != "" {
		ip, err = s.repo.GetIPByCode(ctx, req.IPCode)
	} else {
		return SKU{}, fmt.Errorf("%w: ip_id or ip_code is required", ErrInvalidInput)
	}
	if err != nil {
		return SKU{}, fmt.Errorf("%w: referenced IP not found", ErrInvalidInput)
	}

	skuCode := strings.ToUpper(strings.TrimSpace(req.SKUCode))
	displayName := strings.TrimSpace(req.DisplayName)
	if skuCode == "" || len(skuCode) > 64 || displayName == "" {
		return SKU{}, fmt.Errorf("%w: sku_code and display_name are required", ErrInvalidInput)
	}

	canonicalShipMode, canonicalSlots, err := ResolveShippingRules(req.SKUType)
	if err != nil {
		return SKU{}, err
	}
	if req.ShippingBillingMode != "" && req.ShippingBillingMode != canonicalShipMode {
		return SKU{}, fmt.Errorf("%w: sku_type %s requires shipping_billing_mode=%s", ErrInvalidInput, req.SKUType, canonicalShipMode)
	}
	if req.SlotUnits != nil && *req.SlotUnits != canonicalSlots {
		return SKU{}, fmt.Errorf("%w: sku_type %s requires slot_units=%d", ErrInvalidInput, req.SKUType, canonicalSlots)
	}

	renderMode, entity, score, label, err := ValidateGradeAndRender(req.SKUType, req.CardRenderMode, req.GradeEntity, req.GradeScore, req.GradeLabel)
	if err != nil {
		return SKU{}, err
	}

	delMode := req.DeliveryMode
	if delMode == "" {
		if req.SKUType == SKUTypeStandardCard {
			delMode = DeliveryModeRandom
		} else {
			delMode = DeliveryModeFixed
		}
	}
	if delMode != DeliveryModeFixed && delMode != DeliveryModeRandom {
		return SKU{}, fmt.Errorf("%w: invalid delivery_mode %q", ErrInvalidInput, delMode)
	}

	pricingMode := req.PricingMode
	if pricingMode == "" {
		pricingMode = PricingModeManualApproved
	}
	if pricingMode != PricingModeManualApproved && pricingMode != PricingModeOracleSync {
		return SKU{}, fmt.Errorf("%w: invalid pricing_mode %q", ErrInvalidInput, pricingMode)
	}

	nameI18n := req.DisplayNameI18n
	if len(nameI18n) == 0 {
		nameI18n, _ = json.Marshal(map[string]string{"en": displayName})
	} else if !json.Valid(nameI18n) {
		return SKU{}, fmt.Errorf("%w: display_name_i18n must be valid JSON", ErrInvalidInput)
	}

	attrs := req.AttributesJSON
	if len(attrs) == 0 {
		attrs = json.RawMessage(`{}`)
	} else if !json.Valid(attrs) {
		return SKU{}, fmt.Errorf("%w: attributes_json must be valid JSON", ErrInvalidInput)
	}

	frontKey, err := s.resolveAndPromoteMedia(ctx, op, site, req.FrontImageURL)
	if err != nil {
		return SKU{}, err
	}
	backKey, err := s.resolveAndPromoteMedia(ctx, op, site, req.BackImageURL)
	if err != nil {
		return SKU{}, err
	}

	return SKU{
		SKUCode:             skuCode,
		OwnerSiteCode:       site,
		IPID:                ip.ID,
		IPCode:              ip.IPCode,
		SKUType:             req.SKUType,
		DeliveryMode:        delMode,
		PrintLang:           strings.ToUpper(strings.TrimSpace(req.PrintLang)),
		DisplayName:         displayName,
		DisplayNameI18n:     nameI18n,
		FrontImageKey:       frontKey,
		BackImageKey:        backKey,
		CardRenderMode:      renderMode,
		SetCode:             trimNullable(req.SetCode),
		CardNo:              trimNullable(req.CardNo),
		GradeEntity:         entity,
		GradeScore:          score,
		GradeLabel:          label,
		PricingMode:         pricingMode,
		BaseFMVMicroUSD:     req.BaseFMVMicroUSD,
		ShippingBillingMode: canonicalShipMode,
		SlotUnits:           canonicalSlots,
		DisabledForGacha:    req.DisabledForGacha,
		AttributesJSON:      attrs,
	}, nil
}

func trimNullable(p *string) *string {
	if p == nil {
		return nil
	}
	v := strings.TrimSpace(*p)
	if v == "" {
		return nil
	}
	return &v
}

func (s *Service) CreateSKU(ctx context.Context, op adminauth.Operator, req UpsertSKURequest) (SKU, error) {
	sku, err := s.validateAndBuildSKU(ctx, op, req)
	if err != nil {
		return SKU{}, err
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return SKU{}, err
	}
	sku.ID = id
	sku.PublicID = "sku_" + id.String()
	sku.CreateBy = op.ActorTag()
	sku.UpdateBy = op.ActorTag()

	if err := s.repo.CreateSKU(ctx, sku); err != nil {
		return SKU{}, err
	}
	created, err := s.repo.GetSKUByID(ctx, id)
	if err != nil {
		return s.decorateSKU(sku, nil, s.clock().UTC()), nil
	}
	return s.decorateSKU(created, nil, s.clock().UTC()), nil
}

func (s *Service) UpdateSKU(ctx context.Context, op adminauth.Operator, id idgen.ID, req UpsertSKURequest) (SKU, error) {
	existing, err := s.repo.GetSKUByID(ctx, id)
	if err != nil {
		return SKU{}, err
	}
	if !canAccessOwnerSite(op, existing.OwnerSiteCode) {
		return SKU{}, adminauth.ErrSiteForbidden
	}
	if req.OwnerSiteCode == "" {
		req.OwnerSiteCode = existing.OwnerSiteCode
	}
	sku, err := s.validateAndBuildSKU(ctx, op, req)
	if err != nil {
		return SKU{}, err
	}
	sku.ID = existing.ID
	sku.PublicID = existing.PublicID
	sku.UpdateBy = op.ActorTag()

	expectedRev := req.ExpectedRevision
	if expectedRev == 0 {
		expectedRev = existing.Revision
	}
	if err := s.repo.UpdateSKU(ctx, sku, expectedRev); err != nil {
		return SKU{}, err
	}
	updated, err := s.repo.GetSKUByID(ctx, id)
	if err != nil {
		return SKU{}, err
	}
	prices, _ := s.repo.GetSKUSitePricesBatch(ctx, updated.OwnerSiteCode, []idgen.ID{updated.ID})
	var p *SKUSitePrice
	if sp, ok := prices[updated.ID]; ok {
		p = &sp
	}
	return s.decorateSKU(updated, p, s.clock().UTC()), nil
}

func (s *Service) ListSKUs(ctx context.Context, op adminauth.Operator, siteCode string, filter SKUFilter) ([]SKU, idgen.ID, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site != "" && !canAccessOwnerSite(op, site) {
		return nil, 0, adminauth.ErrSiteForbidden
	}
	filter.OwnerSiteCode = site
	items, nextCursor, err := s.repo.ListSKUs(ctx, filter)
	if err != nil {
		return nil, 0, err
	}
	now := s.clock().UTC()
	ids := make([]idgen.ID, 0, len(items))
	for _, it := range items {
		ids = append(ids, it.ID)
	}
	prices, err := s.repo.GetSKUSitePricesBatch(ctx, site, ids)
	if err != nil {
		return nil, 0, err
	}
	for i := range items {
		var p *SKUSitePrice
		if sp, ok := prices[items[i].ID]; ok {
			p = &sp
		}
		items[i] = s.decorateSKU(items[i], p, now)
	}
	return items, nextCursor, nil
}

type SKUPagedResult struct {
	Items    []SKU `json:"items"`
	Total    int64 `json:"total"`
	Page     int   `json:"page"`
	PageSize int   `json:"page_size"`
}

// ListSKUsPaged powers S2.5 Pack Studio independent paginated SKU picker with multi-condition filtering,
// strict page_size cap (1..50, default 10), site isolation, approved FMV range filtering, and gacha eligibility.
func (s *Service) ListSKUsPaged(ctx context.Context, op adminauth.Operator, siteCode string, warehouseID idgen.ID, filter SKUPagedFilter) (SKUPagedResult, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" {
		return SKUPagedResult{}, fmt.Errorf("%w: site_code is required for paged SKU picker", ErrInvalidInput)
	}
	if !canAccessOwnerSite(op, site) {
		return SKUPagedResult{}, adminauth.ErrSiteForbidden
	}
	page := filter.Page
	if page == 0 {
		page = 1
	}
	if page < 1 {
		return SKUPagedResult{}, fmt.Errorf("%w: page must be >= 1", ErrInvalidInput)
	}
	pageSize := filter.PageSize
	if pageSize == 0 {
		pageSize = 10
	}
	if pageSize < 1 || pageSize > 50 {
		return SKUPagedResult{}, fmt.Errorf("%w: page_size must be between 1 and 50", ErrInvalidInput)
	}
	if filter.FMVMinMinor != nil && filter.FMVMaxMinor != nil && *filter.FMVMinMinor > *filter.FMVMaxMinor {
		return SKUPagedResult{}, fmt.Errorf("%w: fmv_min_minor cannot exceed fmv_max_minor", ErrInvalidInput)
	}
	gradedMode := strings.ToLower(strings.TrimSpace(filter.IsGraded))
	switch gradedMode {
	case "", "all":
		gradedMode = "ALL"
	case "true", "graded", "1":
		gradedMode = "true"
	case "false", "raw", "0":
		gradedMode = "false"
		filter.GradeEntity = ""
	default:
		return SKUPagedResult{}, fmt.Errorf("%w: is_graded must be ALL, true, or false", ErrInvalidInput)
	}
	now := s.clock().UTC()
	filter.SiteCode = site
	filter.IPCode = strings.ToUpper(strings.TrimSpace(filter.IPCode))
	filter.GradeEntity = strings.ToUpper(strings.TrimSpace(filter.GradeEntity))
	filter.IsGraded = gradedMode
	filter.Page = page
	filter.PageSize = pageSize
	filter.NowUTC = now

	var supplyMap map[idgen.ID]SKUSupplySnapshot
	switch filter.Eligibility {
	case "", "all":
	case "eligible", "ineligible":
		candidates, err := s.repo.ListPickerCandidates(ctx, filter)
		if err != nil {
			return SKUPagedResult{}, err
		}

		filter.readyIDs = make(map[idgen.ID]bool)
		if s.supplyLookup != nil {
			supplyMap = make(map[idgen.ID]SKUSupplySnapshot)
			// Validate the warehouse even when no catalog candidates remain.
			for start := 0; ; start += 500 {
				end := min(start+500, len(candidates))
				batch, err := s.supplyLookup.LookupSKUSupplyBatch(ctx, site, warehouseID, candidates[start:end])
				if err != nil {
					return SKUPagedResult{}, err
				}
				for id, snap := range batch {
					supplyMap[id] = snap
				}
				if end == len(candidates) {
					break
				}
			}
		}
		for _, id := range candidates {
			if supplyMap == nil || supplyMap[id].Ready {
				filter.readyIDs[id] = true
			}
		}
	default:
		return SKUPagedResult{}, fmt.Errorf("%w: invalid eligibility", ErrInvalidInput)
	}
	items, total, err := s.repo.ListSKUsPaged(ctx, filter)
	if err != nil {
		return SKUPagedResult{}, err
	}
	ids := make([]idgen.ID, 0, len(items))
	for _, it := range items {
		ids = append(ids, it.ID)
	}
	prices, err := s.repo.GetSKUSitePricesBatch(ctx, site, ids)
	if err != nil {
		return SKUPagedResult{}, err
	}
	if supplyMap == nil && s.supplyLookup != nil && len(ids) > 0 {
		sm, sErr := s.supplyLookup.LookupSKUSupplyBatch(ctx, site, warehouseID, ids)
		if sErr != nil {
			return SKUPagedResult{}, sErr
		}
		supplyMap = sm
	}

	for i := range items {
		var p *SKUSitePrice
		if sp, ok := prices[items[i].ID]; ok {
			p = &sp
		}
		items[i] = s.decorateSKU(items[i], p, now)
		items[i].PricingStatus = items[i].EffectivePricingStatus
		if p != nil && items[i].EffectivePricingStatus == PricingStatusApproved {
			v := p.ApprovedFMVMinor
			items[i].ApprovedFMVMinor = &v
		}

		eligible := true
		reason := ""
		switch {
		case items[i].DisabledForGacha:
			eligible = false
			reason = "DISABLED_FOR_GACHA"
		case strings.TrimSpace(items[i].FrontImageKey) == "":
			eligible = false
			reason = "MISSING_FRONT_IMAGE"
		case items[i].EffectivePricingStatus != PricingStatusApproved:
			eligible = false
			reason = "PRICE_UNRESOLVED_OR_EXPIRED"
		default:
			if supplyMap != nil {
				if snap, ok := supplyMap[items[i].ID]; ok {
					items[i].SelectedSupplySource = snap.SelectedSource
					avail := snap.AvailableQty
					items[i].SupplyAvailableQty = &avail
					if !snap.Ready {
						eligible = false
						reason = snap.BlockReason
					}
				} else {
					eligible = false
					reason = "SUPPLY_SOURCE_NOT_SELECTED"
				}
			}
		}
		items[i].GachaEligible = &eligible
		items[i].IneligibleReason = reason
	}

	return SKUPagedResult{
		Items:    items,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}

func (s *Service) FindDuplicates(ctx context.Context, op adminauth.Operator, filter DuplicateCheckFilter) ([]SKU, error) {
	site := strings.ToUpper(strings.TrimSpace(filter.OwnerSiteCode))
	if site != "" && !canAccessOwnerSite(op, site) {
		return nil, adminauth.ErrSiteForbidden
	}
	filter.OwnerSiteCode = site
	items, err := s.repo.FindDuplicateSKUs(ctx, filter)
	if err != nil {
		return nil, err
	}
	now := s.clock().UTC()
	for i := range items {
		items[i] = s.decorateSKU(items[i], nil, now)
	}
	return items, nil
}

type ApprovePriceRequest struct {
	SiteCode            string `json:"site_code"`
	ApprovedFMVMinor    uint64 `json:"approved_fmv_minor"`
	ApprovedFMVMicroUSD uint64 `json:"approved_fmv_micro_usd"`
	ValidUntilLocal     string `json:"valid_until_local"`
	ValidUntilUTC       string `json:"valid_until_utc"`
}

func (s *Service) ApproveSitePrice(ctx context.Context, op adminauth.Operator, skuID idgen.ID, req ApprovePriceRequest, requestID string) (SKUSitePrice, error) {
	siteCode := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if siteCode == "" {
		return SKUSitePrice{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	if !op.CanAccessSite(siteCode) {
		return SKUSitePrice{}, adminauth.ErrSiteForbidden
	}
	if req.ApprovedFMVMinor == 0 || req.ApprovedFMVMicroUSD == 0 {
		return SKUSitePrice{}, fmt.Errorf("%w: approved_fmv_minor and approved_fmv_micro_usd must be > 0", ErrInvalidInput)
	}

	sku, err := s.repo.GetSKUByID(ctx, skuID)
	if err != nil {
		return SKUSitePrice{}, err
	}
	if sku.OwnerSiteCode != "GLOBAL" && sku.OwnerSiteCode != siteCode {
		return SKUSitePrice{}, adminauth.ErrSiteForbidden
	}

	site, err := s.sites.GetSite(ctx, siteCode)
	if err != nil {
		return SKUSitePrice{}, ErrSiteNotFound
	}

	now := s.clock().UTC()
	var validUntil time.Time
	switch {
	case strings.TrimSpace(req.ValidUntilUTC) != "":
		parsed, pErr := time.Parse(time.RFC3339, strings.TrimSpace(req.ValidUntilUTC))
		if pErr != nil {
			return SKUSitePrice{}, fmt.Errorf("%w: invalid valid_until_utc (use RFC3339)", ErrInvalidInput)
		}
		validUntil = parsed.UTC()
	case strings.TrimSpace(req.ValidUntilLocal) != "":
		parsed, pErr := tz.LocalToUTC(strings.TrimSpace(req.ValidUntilLocal), site.IANATimezone)
		if pErr != nil {
			return SKUSitePrice{}, fmt.Errorf("%w: invalid valid_until_local: %v", ErrInvalidInput, pErr)
		}
		validUntil = parsed.UTC()
	default:
		return SKUSitePrice{}, fmt.Errorf("%w: valid_until_local or valid_until_utc is required", ErrInvalidInput)
	}
	if !validUntil.After(now) {
		return SKUSitePrice{}, fmt.Errorf("%w: valid_until must be in the future", ErrInvalidInput)
	}

	price, err := s.repo.UpsertSKUSitePrice(ctx, SKUSitePrice{
		SKUID:               skuID,
		SiteCode:            siteCode,
		Currency:            site.Currency,
		ApprovedFMVMinor:    req.ApprovedFMVMinor,
		ApprovedFMVMicroUSD: req.ApprovedFMVMicroUSD,
		PricingStatus:       PricingStatusApproved,
		ValidUntil:          validUntil,
	}, op.ActorTag())
	if err != nil {
		return SKUSitePrice{}, err
	}
	price.EffectiveStatus = EffectivePriceStatus(&price, now)

	if s.auth != nil {
		_ = s.auth.RecordAudit(
			ctx,
			op,
			siteCode,
			"SKU_SITE_PRICE_APPROVE",
			"SKU_SITE_PRICE",
			skuID.String()+":"+siteCode,
			requestID,
			nil,
			map[string]any{
				"sku_id":                 skuID.String(),
				"site_code":              siteCode,
				"currency":               price.Currency,
				"approved_fmv_minor":     price.ApprovedFMVMinor,
				"approved_fmv_micro_usd": price.ApprovedFMVMicroUSD,
				"valid_until":            price.ValidUntil.Format(time.RFC3339),
				"valuation_version":      price.ValuationVersion,
			},
		)
	}
	return price, nil
}

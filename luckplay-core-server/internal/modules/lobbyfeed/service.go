package lobbyfeed

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

type MediaManager interface {
	PromoteMediaForSite(ctx context.Context, op adminauth.Operator, targetSite string, rawKey string) (string, error)
	ResolvePublicURL(storageKey string) string
}

type AuditRecorder interface {
	RecordAudit(ctx context.Context, op adminauth.Operator, siteCode, action, targetType, targetID, reqID string, before, after any) error
}

type Service struct {
	repo  Repository
	media MediaManager
	audit AuditRecorder
	cache Cache
	idgen *idgen.Generator
	clock func() time.Time
}

func NewService(repo Repository, media MediaManager, audit AuditRecorder, cache Cache, gen *idgen.Generator, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if cache == nil {
		cache = NewMemoryCache(clock)
	}
	return &Service{
		repo:  repo,
		media: media,
		audit: audit,
		cache: cache,
		idgen: gen,
		clock: clock,
	}
}

func (s *Service) resolveMedia(key string) string {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" || s.media == nil {
		return trimmed
	}
	return s.media.ResolvePublicURL(trimmed)
}

func (s *Service) toPublicBanner(b Banner) PublicBannerDTO {
	return PublicBannerDTO{
		ID:           b.ID,
		SiteCode:     b.SiteCode,
		Title:        b.Title,
		TitleI18n:    b.TitleI18n,
		SubtitleI18n: b.SubtitleI18n,
		ImageURL:     s.resolveMedia(b.ImageKey),
		LinkType:     b.LinkType,
		LinkTarget:   b.LinkTarget,
		SortOrder:    b.SortOrder,
	}
}

func (s *Service) toAdminBanner(b Banner) AdminBannerDTO {
	return AdminBannerDTO{
		ID:           b.ID,
		SiteCode:     b.SiteCode,
		Title:        b.Title,
		TitleI18n:    b.TitleI18n,
		SubtitleI18n: b.SubtitleI18n,
		ImageKey:     b.ImageKey,
		ImageURL:     s.resolveMedia(b.ImageKey),
		LinkType:     b.LinkType,
		LinkTarget:   b.LinkTarget,
		SortOrder:    b.SortOrder,
		StartsAt:     b.StartsAt,
		EndsAt:       b.EndsAt,
		IsEnabled:    b.IsEnabled,
		Version:      b.Version,
		CreatedAt:    b.CreatedAt,
		UpdatedAt:    b.UpdatedAt,
	}
}

func (s *Service) toPullFeedDTO(r PublicPullFeedRow) PublicPullFeedDTO {
	meta := r.DisplayMetaJSON
	if len(meta) == 0 {
		meta = json.RawMessage(`{}`)
	}
	return PublicPullFeedDTO{
		ID:              r.ID,
		SiteCode:        r.SiteCode,
		MaskedPlayerUID: r.MaskedPlayerUID,
		PackID:          r.PackID,
		PackName:        r.PackName,
		SKUID:           r.SKUID,
		SKUName:         r.SKUName,
		IPCode:          r.IPCode,
		SKUType:         r.SKUType,
		CardRenderMode:  r.CardRenderMode,
		FrontImageURL:   s.resolveMedia(r.FrontImageURL),
		DisplayMeta:     meta,
		TierCode:        r.TierCode,
		Currency:        r.Currency,
		FMVMinor:        r.FMVMinor,
		PulledAt:        r.PulledAt,
	}
}

var allowedInternalRoutes = map[string]bool{
	"/":         true,
	"/packs":    true,
	"/vault":    true,
	"/orders":   true,
	"/cashier":  true,
	"/rewards":  true,
}

func validateBannerLink(linkType LinkType, target string) (LinkType, string, error) {
	lt := LinkType(strings.ToUpper(strings.TrimSpace(string(linkType))))
	if lt == "" {
		lt = LinkNone
	}
	t := strings.TrimSpace(target)
	if len(t) > 512 {
		return "", "", fmt.Errorf("%w: link_target exceeds 512 characters", ErrInvalidLinkTarget)
	}
	switch lt {
	case LinkNone:
		return LinkNone, "", nil
	case LinkCashier:
		return LinkCashier, "/cashier", nil
	case LinkPack:
		if _, err := idgen.ParseID(t); err != nil {
			return "", "", fmt.Errorf("%w: PACK link_target must be a valid pack_id", ErrInvalidLinkTarget)
		}
		return LinkPack, t, nil
	case LinkRoute:
		if !allowedInternalRoutes[t] {
			return "", "", fmt.Errorf("%w: ROUTE link_target %q not in allowlist", ErrInvalidLinkTarget, t)
		}
		return LinkRoute, t, nil
	case LinkExternal:
		u, err := url.Parse(t)
		if err != nil || !strings.EqualFold(u.Scheme, "https") || strings.TrimSpace(u.Host) == "" {
			return "", "", fmt.Errorf("%w: EXTERNAL link_target must be a valid https:// URL", ErrInvalidLinkTarget)
		}
		return LinkExternal, t, nil
	default:
		return "", "", fmt.Errorf("%w: unknown link_type %q", ErrInvalidLinkTarget, lt)
	}
}

func normalizeI18nJSON(raw json.RawMessage, fallbackEN string) (json.RawMessage, error) {
	if len(raw) == 0 {
		b, _ := json.Marshal(map[string]string{"en": fallbackEN})
		return b, nil
	}
	if !json.Valid(raw) {
		return nil, fmt.Errorf("%w: i18n field must be valid JSON", ErrInvalidInput)
	}
	var obj map[string]string
	if err := json.Unmarshal(raw, &obj); err != nil {
		return nil, fmt.Errorf("%w: i18n field must be a JSON string map", ErrInvalidInput)
	}
	if fallbackEN != "" && strings.TrimSpace(obj["en"]) == "" {
		obj["en"] = fallbackEN
	}
	b, _ := json.Marshal(obj)
	return b, nil
}

// ListPublicBanners returns currently scheduled & enabled banners for siteCode (Redis 30s cached).
func (s *Service) ListPublicBanners(ctx context.Context, siteCode string) ([]PublicBannerDTO, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !ledger.ValidSiteCode(site) {
		return nil, ErrInvalidInput
	}
	cacheKey := "banners:" + site
	if raw, ok := s.cache.Get(ctx, cacheKey); ok {
		var cached []PublicBannerDTO
		if json.Unmarshal(raw, &cached) == nil {
			return cached, nil
		}
	}
	exists, err := s.repo.SiteExists(ctx, site)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, ErrSiteNotFound
	}
	rows, err := s.repo.ListActiveBanners(ctx, site, s.clock().UTC())
	if err != nil {
		return nil, err
	}
	dtos := make([]PublicBannerDTO, 0, len(rows))
	for _, b := range rows {
		dtos = append(dtos, s.toPublicBanner(b))
	}
	if raw, err := json.Marshal(dtos); err == nil {
		s.cache.Set(ctx, cacheKey, raw, BannersCacheTTL)
	}
	return dtos, nil
}

// GetLobbyHighlights returns top_hits_24h (Top 5 excluding BASE, Redis 30s) and live_pulls (latest 20, Redis 4s).
// When afterID > 0, filters directly from the cached latest 20 live pulls to keep incremental polling zero-DB.
func (s *Service) GetLobbyHighlights(ctx context.Context, siteCode string, afterID idgen.ID) (LobbyHighlightsDTO, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !ledger.ValidSiteCode(site) {
		return LobbyHighlightsDTO{}, ErrInvalidInput
	}
	nowUTC := s.clock().UTC()

	// 1. Top Hits 24h (TTL 30s)
	topKey := "top24h:" + site
	var topHits []PublicPullFeedDTO
	topCacheHit := false
	if raw, ok := s.cache.Get(ctx, topKey); ok && json.Unmarshal(raw, &topHits) == nil {
		topCacheHit = true
	} else {
		exists, err := s.repo.SiteExists(ctx, site)
		if err != nil {
			return LobbyHighlightsDTO{}, err
		}
		if !exists {
			return LobbyHighlightsDTO{}, ErrSiteNotFound
		}
		rows, err := s.repo.ListTopHits24h(ctx, site, nowUTC.Add(-24*time.Hour), TopHitsLimit)
		if err != nil {
			return LobbyHighlightsDTO{}, err
		}
		topHits = make([]PublicPullFeedDTO, 0, len(rows))
		for _, r := range rows {
			topHits = append(topHits, s.toPullFeedDTO(r))
		}
		if raw, err := json.Marshal(topHits); err == nil {
			s.cache.Set(ctx, topKey, raw, TopHitsCacheTTL)
		}
	}

	// 2. Live Pulls (TTL 4s)
	liveKey := "live:" + site
	var allLive []PublicPullFeedDTO
	liveCacheHit := false
	if raw, ok := s.cache.Get(ctx, liveKey); ok && json.Unmarshal(raw, &allLive) == nil {
		liveCacheHit = true
	} else {
		rows, err := s.repo.ListLivePulls(ctx, site, LivePullsLimit)
		if err != nil {
			return LobbyHighlightsDTO{}, err
		}
		allLive = make([]PublicPullFeedDTO, 0, len(rows))
		for _, r := range rows {
			allLive = append(allLive, s.toPullFeedDTO(r))
		}
		if raw, err := json.Marshal(allLive); err == nil {
			s.cache.Set(ctx, liveKey, raw, LivePullsCacheTTL)
		}
	}

	latestID := ""
	if len(allLive) > 0 {
		latestID = allLive[0].ID.String()
	}

	liveOut := allLive
	if afterID > 0 {
		filtered := make([]PublicPullFeedDTO, 0, len(allLive))
		for _, it := range allLive {
			if it.ID > afterID {
				filtered = append(filtered, it)
			}
		}
		liveOut = filtered
	}

	return LobbyHighlightsDTO{
		SiteCode:      site,
		TopHits24h:    topHits,
		LivePulls:     liveOut,
		LatestID:      latestID,
		ServerTimeUTC: nowUTC,
		CacheHit:      topCacheHit && liveCacheHit,
	}, nil
}

func (s *Service) InvalidateSiteFeedCache(ctx context.Context, siteCode string) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site != "" {
		s.cache.Delete(ctx, "live:"+site, "top24h:"+site)
	}
}

func (s *Service) ListAdminBanners(ctx context.Context, op adminauth.Operator, siteCode string) ([]AdminBannerDTO, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" {
		return nil, ErrInvalidInput
	}
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.repo.ListAdminBanners(ctx, site)
	if err != nil {
		return nil, err
	}
	out := make([]AdminBannerDTO, 0, len(rows))
	for _, b := range rows {
		out = append(out, s.toAdminBanner(b))
	}
	return out, nil
}

func (s *Service) CreateBanner(ctx context.Context, op adminauth.Operator, siteCode string, req UpsertBannerRequest, reqID string) (AdminBannerDTO, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" {
		return AdminBannerDTO{}, ErrInvalidInput
	}
	if !op.CanAccessSite(site) {
		return AdminBannerDTO{}, adminauth.ErrSiteForbidden
	}
	title := strings.TrimSpace(req.Title)
	if title == "" || len(title) > 128 {
		return AdminBannerDTO{}, fmt.Errorf("%w: title is required (<=128 chars)", ErrInvalidInput)
	}
	if strings.TrimSpace(req.ImageKey) == "" {
		return AdminBannerDTO{}, fmt.Errorf("%w: image_key is required", ErrInvalidInput)
	}
	linkType, linkTarget, err := validateBannerLink(req.LinkType, req.LinkTarget)
	if err != nil {
		return AdminBannerDTO{}, err
	}
	if req.StartsAt != nil && req.EndsAt != nil && !req.EndsAt.After(*req.StartsAt) {
		return AdminBannerDTO{}, fmt.Errorf("%w: ends_at must be after starts_at", ErrInvalidInput)
	}
	titleI18n, err := normalizeI18nJSON(req.TitleI18n, title)
	if err != nil {
		return AdminBannerDTO{}, err
	}
	subI18n, err := normalizeI18nJSON(req.SubtitleI18n, "")
	if err != nil {
		return AdminBannerDTO{}, err
	}

	exists, err := s.repo.SiteExists(ctx, site)
	if err != nil {
		return AdminBannerDTO{}, err
	}
	if !exists {
		return AdminBannerDTO{}, ErrSiteNotFound
	}

	if s.media == nil {
		return AdminBannerDTO{}, fmt.Errorf("%w: media manager unavailable", ErrInvalidInput)
	}
	permKey, err := s.media.PromoteMediaForSite(ctx, op, site, req.ImageKey)
	if err != nil {
		return AdminBannerDTO{}, fmt.Errorf("%w: %v", ErrInvalidInput, err)
	}

	id, err := s.idgen.NextID()
	if err != nil {
		return AdminBannerDTO{}, err
	}
	isEnabled := true
	if req.IsEnabled != nil {
		isEnabled = *req.IsEnabled
	}
	sortOrder := req.SortOrder
	if sortOrder == 0 {
		sortOrder = 100
	}
	nowUTC := s.clock().UTC()
	var startsUTC, endsUTC *time.Time
	if req.StartsAt != nil {
		t := req.StartsAt.UTC()
		startsUTC = &t
	}
	if req.EndsAt != nil {
		t := req.EndsAt.UTC()
		endsUTC = &t
	}

	created, err := s.repo.CreateBanner(ctx, Banner{
		ID:           id,
		SiteCode:     site,
		Title:        title,
		TitleI18n:    titleI18n,
		SubtitleI18n: subI18n,
		ImageKey:     permKey,
		LinkType:     linkType,
		LinkTarget:   linkTarget,
		SortOrder:    sortOrder,
		StartsAt:     startsUTC,
		EndsAt:       endsUTC,
		IsEnabled:    isEnabled,
		CreateBy:     op.ActorTag(),
		UpdateBy:     op.ActorTag(),
		CreatedAt:    nowUTC,
		UpdatedAt:    nowUTC,
	})
	if err != nil {
		return AdminBannerDTO{}, err
	}
	s.cache.Delete(ctx, "banners:"+site)
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, site, "CMS_BANNER_CREATE", "CMS_BANNER", created.ID.String(), reqID, nil, map[string]any{
			"title": created.Title, "link_type": created.LinkType, "is_enabled": created.IsEnabled,
		})
	}
	return s.toAdminBanner(created), nil
}

func (s *Service) UpdateBanner(ctx context.Context, op adminauth.Operator, siteCode string, bannerID idgen.ID, req UpsertBannerRequest, reqID string) (AdminBannerDTO, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" || bannerID == 0 {
		return AdminBannerDTO{}, ErrInvalidInput
	}
	if !op.CanAccessSite(site) {
		return AdminBannerDTO{}, adminauth.ErrSiteForbidden
	}
	existing, err := s.repo.GetBanner(ctx, site, bannerID)
	if err != nil {
		return AdminBannerDTO{}, err
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = existing.Title
	}
	if len(title) > 128 {
		return AdminBannerDTO{}, fmt.Errorf("%w: title too long", ErrInvalidInput)
	}
	linkType, linkTarget, err := validateBannerLink(req.LinkType, req.LinkTarget)
	if err != nil {
		return AdminBannerDTO{}, err
	}
	if req.StartsAt != nil && req.EndsAt != nil && !req.EndsAt.After(*req.StartsAt) {
		return AdminBannerDTO{}, fmt.Errorf("%w: ends_at must be after starts_at", ErrInvalidInput)
	}
	titleI18n := existing.TitleI18n
	if len(req.TitleI18n) > 0 {
		titleI18n, err = normalizeI18nJSON(req.TitleI18n, title)
		if err != nil {
			return AdminBannerDTO{}, err
		}
	}
	subI18n := existing.SubtitleI18n
	if len(req.SubtitleI18n) > 0 {
		subI18n, err = normalizeI18nJSON(req.SubtitleI18n, "")
		if err != nil {
			return AdminBannerDTO{}, err
		}
	}
	permKey := existing.ImageKey
	if strings.TrimSpace(req.ImageKey) != "" && strings.TrimSpace(req.ImageKey) != existing.ImageKey {
		if s.media == nil {
			return AdminBannerDTO{}, fmt.Errorf("%w: media manager unavailable", ErrInvalidInput)
		}
		permKey, err = s.media.PromoteMediaForSite(ctx, op, site, req.ImageKey)
		if err != nil {
			return AdminBannerDTO{}, fmt.Errorf("%w: %v", ErrInvalidInput, err)
		}
	}
	isEnabled := existing.IsEnabled
	if req.IsEnabled != nil {
		isEnabled = *req.IsEnabled
	}
	sortOrder := existing.SortOrder
	if req.SortOrder != 0 {
		sortOrder = req.SortOrder
	}
	var startsUTC, endsUTC *time.Time
	if req.StartsAt != nil {
		t := req.StartsAt.UTC()
		startsUTC = &t
	}
	if req.EndsAt != nil {
		t := req.EndsAt.UTC()
		endsUTC = &t
	}

	updated, err := s.repo.UpdateBanner(ctx, Banner{
		ID:           bannerID,
		SiteCode:     site,
		Title:        title,
		TitleI18n:    titleI18n,
		SubtitleI18n: subI18n,
		ImageKey:     permKey,
		LinkType:     linkType,
		LinkTarget:   linkTarget,
		SortOrder:    sortOrder,
		StartsAt:     startsUTC,
		EndsAt:       endsUTC,
		IsEnabled:    isEnabled,
		UpdateBy:     op.ActorTag(),
		UpdatedAt:    s.clock().UTC(),
	}, req.Version)
	if err != nil {
		return AdminBannerDTO{}, err
	}
	s.cache.Delete(ctx, "banners:"+site)
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, site, "CMS_BANNER_UPDATE", "CMS_BANNER", updated.ID.String(), reqID, map[string]any{
			"title": existing.Title, "link_type": existing.LinkType, "is_enabled": existing.IsEnabled, "version": existing.Version,
		}, map[string]any{
			"title": updated.Title, "link_type": updated.LinkType, "is_enabled": updated.IsEnabled, "version": updated.Version,
		})
	}
	return s.toAdminBanner(updated), nil
}

func (s *Service) DeleteBanner(ctx context.Context, op adminauth.Operator, siteCode string, bannerID idgen.ID, reqID string) error {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" || bannerID == 0 {
		return ErrInvalidInput
	}
	if !op.CanAccessSite(site) {
		return adminauth.ErrSiteForbidden
	}
	if err := s.repo.DeleteBanner(ctx, site, bannerID, op.ActorTag(), s.clock().UTC()); err != nil {
		return err
	}
	s.cache.Delete(ctx, "banners:"+site)
	if s.audit != nil {
		_ = s.audit.RecordAudit(ctx, op, site, "CMS_BANNER_DELETE", "CMS_BANNER", bannerID.String(), reqID, nil, map[string]any{"deleted": true})
	}
	return nil
}

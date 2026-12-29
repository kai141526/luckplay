package catalog

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

type MemoryRepository struct {
	mu     sync.RWMutex
	media  map[idgen.ID]PublicMedia
	ips    map[idgen.ID]CatalogIP
	skus   map[idgen.ID]SKU
	prices map[string]SKUSitePrice // key: sku_id:site_code
}

func NewMemoryRepository() *MemoryRepository {
	return &MemoryRepository{
		media:  make(map[idgen.ID]PublicMedia),
		ips:    make(map[idgen.ID]CatalogIP),
		skus:   make(map[idgen.ID]SKU),
		prices: make(map[string]SKUSitePrice),
	}
}

func (r *MemoryRepository) InsertMedia(_ context.Context, m PublicMedia) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, existing := range r.media {
		if existing.StorageKey == m.StorageKey {
			return ErrConflict
		}
	}
	if m.CreatedAt.IsZero() {
		m.CreatedAt = time.Now().UTC()
	}
	r.media[m.ID] = m
	return nil
}

func (r *MemoryRepository) GetMediaByID(_ context.Context, id idgen.ID) (PublicMedia, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	m, ok := r.media[id]
	if !ok {
		return PublicMedia{}, ErrNotFound
	}
	return m, nil
}

func (r *MemoryRepository) GetMediaByKey(_ context.Context, storageKey string) (PublicMedia, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, m := range r.media {
		if m.StorageKey == storageKey {
			return m, nil
		}
	}
	return PublicMedia{}, ErrNotFound
}

func (r *MemoryRepository) PromoteMediaKey(_ context.Context, id idgen.ID, newStorageKey string, actor string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	m, ok := r.media[id]
	if !ok {
		return ErrNotFound
	}
	m.StorageKey = newStorageKey
	m.Status = MediaStatusActive
	m.ExpiresAt = nil
	r.media[id] = m
	_ = actor
	return nil
}

func (r *MemoryRepository) ListExpiredPendingMedia(_ context.Context, now time.Time, limit int) ([]PublicMedia, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]PublicMedia, 0)
	for _, m := range r.media {
		if m.Status == MediaStatusPending && m.ExpiresAt != nil && !m.ExpiresAt.After(now) {
			out = append(out, m)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (r *MemoryRepository) HardDeletePendingMedia(_ context.Context, id idgen.ID) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	m, ok := r.media[id]
	if !ok || m.Status != MediaStatusPending {
		return false, nil
	}
	delete(r.media, id)
	return true, nil
}

func (r *MemoryRepository) ListIPs(_ context.Context, onlyActive bool) ([]CatalogIP, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]CatalogIP, 0, len(r.ips))
	for _, ip := range r.ips {
		if onlyActive && !ip.IsActive {
			continue
		}
		out = append(out, ip)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].SortOrder != out[j].SortOrder {
			return out[i].SortOrder < out[j].SortOrder
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func (r *MemoryRepository) GetIPByID(_ context.Context, id idgen.ID) (CatalogIP, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	ip, ok := r.ips[id]
	if !ok {
		return CatalogIP{}, ErrNotFound
	}
	return ip, nil
}

func (r *MemoryRepository) GetIPByCode(_ context.Context, ipCode string) (CatalogIP, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	code := strings.ToUpper(strings.TrimSpace(ipCode))
	for _, ip := range r.ips {
		if ip.IPCode == code {
			return ip, nil
		}
	}
	return CatalogIP{}, ErrNotFound
}

func (r *MemoryRepository) CreateIP(_ context.Context, ip CatalogIP) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, existing := range r.ips {
		if existing.IPCode == ip.IPCode {
			return ErrConflict
		}
	}
	now := time.Now().UTC()
	if ip.CreatedAt.IsZero() {
		ip.CreatedAt = now
	}
	ip.UpdatedAt = now
	r.ips[ip.ID] = ip
	return nil
}

func (r *MemoryRepository) UpdateIP(_ context.Context, ip CatalogIP) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	existing, ok := r.ips[ip.ID]
	if !ok {
		return ErrNotFound
	}
	for _, other := range r.ips {
		if other.ID != ip.ID && other.IPCode == ip.IPCode {
			return ErrConflict
		}
	}
	ip.CreatedAt = existing.CreatedAt
	ip.CreateBy = existing.CreateBy
	ip.UpdatedAt = time.Now().UTC()
	r.ips[ip.ID] = ip
	return nil
}

func (r *MemoryRepository) CreateSKU(_ context.Context, sku SKU) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, existing := range r.skus {
		if existing.SKUCode == sku.SKUCode || existing.PublicID == sku.PublicID {
			return ErrConflict
		}
	}
	now := time.Now().UTC()
	sku.Revision = 1
	sku.CreatedAt = now
	sku.UpdatedAt = now
	r.skus[sku.ID] = sku
	return nil
}

func (r *MemoryRepository) UpdateSKU(_ context.Context, sku SKU, expectedRevision uint32) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	existing, ok := r.skus[sku.ID]
	if !ok {
		return ErrNotFound
	}
	if existing.Revision != expectedRevision {
		return ErrVersionConflict
	}
	for _, other := range r.skus {
		if other.ID != sku.ID && other.SKUCode == sku.SKUCode {
			return ErrConflict
		}
	}
	sku.PublicID = existing.PublicID
	sku.CreateBy = existing.CreateBy
	sku.CreatedAt = existing.CreatedAt
	sku.Revision = existing.Revision + 1
	sku.UpdatedAt = time.Now().UTC()
	r.skus[sku.ID] = sku
	return nil
}

func (r *MemoryRepository) GetSKUByID(_ context.Context, id idgen.ID) (SKU, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	s, ok := r.skus[id]
	if !ok {
		return SKU{}, ErrNotFound
	}
	return s, nil
}

func (r *MemoryRepository) GetSKUsByIDs(_ context.Context, ids []idgen.ID) ([]SKU, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]SKU, 0, len(ids))
	for _, id := range ids {
		if s, ok := r.skus[id]; ok {
			out = append(out, s)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (r *MemoryRepository) ListPickerCandidates(_ context.Context, f SKUPagedFilter) ([]idgen.ID, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	var ids []idgen.ID
	for _, s := range r.skus {
		if (s.OwnerSiteCode != f.SiteCode && s.OwnerSiteCode != "GLOBAL") || (f.IPCode != "" && s.IPCode != f.IPCode) || s.DisabledForGacha || strings.TrimSpace(s.FrontImageKey) == "" {
			continue
		}
		if p, ok := r.prices[s.ID.String()+":"+f.SiteCode]; ok && EffectivePriceStatus(&p, f.NowUTC) == PricingStatusApproved {
			ids = append(ids, s.ID)
		}
	}
	return ids, nil
}

func (r *MemoryRepository) ListSKUsPaged(_ context.Context, f SKUPagedFilter) ([]SKU, int64, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	page := f.Page
	if page < 1 {
		page = 1
	}
	pageSize := f.PageSize
	if pageSize < 1 {
		pageSize = 10
	}
	if pageSize > 50 {
		pageSize = 50
	}
	nowUTC := f.NowUTC.UTC()
	if nowUTC.IsZero() {
		nowUTC = time.Now().UTC()
	}
	kw := strings.ToLower(strings.TrimSpace(f.Keyword))
	gradedMode := strings.ToLower(strings.TrimSpace(f.IsGraded))

	matched := make([]SKU, 0)
	for _, s := range r.skus {
		if f.readyIDs != nil && f.readyIDs[s.ID] != (f.Eligibility == "eligible") {
			continue
		}
		if f.SiteCode != "" && s.OwnerSiteCode != f.SiteCode && s.OwnerSiteCode != "GLOBAL" {
			continue
		}
		if f.IPCode != "" && s.IPCode != f.IPCode {
			continue
		}
		if f.SKUType != "" && s.SKUType != f.SKUType {
			continue
		}
		if kw != "" {
			setCode := ""
			if s.SetCode != nil {
				setCode = *s.SetCode
			}
			cardNo := ""
			if s.CardNo != nil {
				cardNo = *s.CardNo
			}
			hay := strings.ToLower(s.SKUCode + " " + s.DisplayName + " " + setCode + " " + cardNo)
			if !strings.Contains(hay, kw) {
				continue
			}
		}
		switch gradedMode {
		case "true", "graded", "1":
			if s.GradeEntity == nil {
				continue
			}
			if f.GradeEntity != "" && *s.GradeEntity != f.GradeEntity {
				continue
			}
		case "false", "raw", "0":
			if s.GradeEntity != nil {
				continue
			}
		default:
			if f.GradeEntity != "" && (s.GradeEntity == nil || *s.GradeEntity != f.GradeEntity) {
				continue
			}
		}
		if f.FMVMinMinor != nil || f.FMVMaxMinor != nil {
			if f.SiteCode == "" {
				continue
			}
			p, ok := r.prices[s.ID.String()+":"+f.SiteCode]
			if !ok || EffectivePriceStatus(&p, nowUTC) != PricingStatusApproved {
				continue
			}
			if f.FMVMinMinor != nil && p.ApprovedFMVMinor < *f.FMVMinMinor {
				continue
			}
			if f.FMVMaxMinor != nil && p.ApprovedFMVMinor > *f.FMVMaxMinor {
				continue
			}
		}
		matched = append(matched, s)
	}
	sort.Slice(matched, func(i, j int) bool { return matched[i].ID > matched[j].ID })
	total := int64(len(matched))
	start := (page - 1) * pageSize
	if start >= len(matched) {
		return []SKU{}, total, nil
	}
	end := start + pageSize
	if end > len(matched) {
		end = len(matched)
	}
	return matched[start:end], total, nil
}

func (r *MemoryRepository) ListSKUs(_ context.Context, filter SKUFilter) ([]SKU, idgen.ID, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	limit := filter.Limit
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	kw := strings.ToLower(strings.TrimSpace(filter.Keyword))
	matched := make([]SKU, 0)
	for _, s := range r.skus {
		if filter.OwnerSiteCode != "" && s.OwnerSiteCode != filter.OwnerSiteCode {
			continue
		}
		if filter.IPCode != "" && s.IPCode != filter.IPCode {
			continue
		}
		if filter.SKUType != "" && s.SKUType != filter.SKUType {
			continue
		}
		if filter.GradeEntity != "" && (s.GradeEntity == nil || *s.GradeEntity != filter.GradeEntity) {
			continue
		}
		if filter.GradeScore != nil && (s.GradeScore == nil || *s.GradeScore != *filter.GradeScore) {
			continue
		}
		if filter.GradeLabel != "" && (s.GradeLabel == nil || *s.GradeLabel != filter.GradeLabel) {
			continue
		}
		if filter.SetCode != "" && (s.SetCode == nil || *s.SetCode != filter.SetCode) {
			continue
		}
		if filter.CardNo != "" && (s.CardNo == nil || *s.CardNo != filter.CardNo) {
			continue
		}
		if kw != "" && !strings.Contains(strings.ToLower(s.SKUCode+" "+s.DisplayName), kw) {
			continue
		}
		if filter.CursorID > 0 && s.ID >= filter.CursorID {
			continue
		}
		matched = append(matched, s)
	}
	sort.Slice(matched, func(i, j int) bool { return matched[i].ID > matched[j].ID })
	var nextCursor idgen.ID
	if len(matched) > limit {
		nextCursor = matched[limit-1].ID
		matched = matched[:limit]
	}
	return matched, nextCursor, nil
}

func (r *MemoryRepository) FindDuplicateSKUs(_ context.Context, filter DuplicateCheckFilter) ([]SKU, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]SKU, 0)
	for _, s := range r.skus {
		if filter.ExcludeID > 0 && s.ID == filter.ExcludeID {
			continue
		}
		if filter.OwnerSiteCode != "" && s.OwnerSiteCode != filter.OwnerSiteCode {
			continue
		}
		if filter.IPCode != "" && s.IPCode != filter.IPCode {
			continue
		}
		if filter.SKUType != "" && s.SKUType != filter.SKUType {
			continue
		}
		if filter.SetCode != "" && (s.SetCode == nil || !strings.EqualFold(*s.SetCode, filter.SetCode)) {
			continue
		}
		if filter.CardNo != "" && (s.CardNo == nil || !strings.EqualFold(*s.CardNo, filter.CardNo)) {
			continue
		}
		if filter.GradeEntity != "" && (s.GradeEntity == nil || *s.GradeEntity != filter.GradeEntity) {
			continue
		}
		if filter.GradeScore != nil && (s.GradeScore == nil || *s.GradeScore != *filter.GradeScore) {
			continue
		}
		if filter.GradeLabel != "" && (s.GradeLabel == nil || *s.GradeLabel != filter.GradeLabel) {
			continue
		}
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	if len(out) > 10 {
		out = out[:10]
	}
	return out, nil
}

func (r *MemoryRepository) UpsertSKUSitePrice(_ context.Context, price SKUSitePrice, actor string) (SKUSitePrice, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	key := price.SKUID.String() + ":" + price.SiteCode
	existing, exists := r.prices[key]
	now := time.Now().UTC()
	if exists {
		price.ValuationVersion = existing.ValuationVersion + 1
	} else {
		price.ValuationVersion = 1
	}
	price.UpdateBy = actor
	price.UpdatedAt = now
	r.prices[key] = price
	return price, nil
}

func (r *MemoryRepository) GetSKUSitePricesBatch(_ context.Context, siteCode string, skuIDs []idgen.ID) (map[idgen.ID]SKUSitePrice, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make(map[idgen.ID]SKUSitePrice, len(skuIDs))
	for _, id := range skuIDs {
		if p, ok := r.prices[id.String()+":"+siteCode]; ok {
			out[id] = p
		}
	}
	return out, nil
}

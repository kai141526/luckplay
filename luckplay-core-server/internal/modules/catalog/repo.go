package catalog

import (
	"context"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

type SKUFilter struct {
	OwnerSiteCode string
	IPCode        string
	SKUType       SKUType
	GradeEntity   string
	GradeScore    *uint16
	GradeLabel    string
	SetCode       string
	CardNo        string
	Keyword       string
	CursorID      idgen.ID
	Limit         int
}

type SKUPagedFilter struct {
	Eligibility string
	readyIDs    map[idgen.ID]bool
	SiteCode    string
	IPCode      string
	SKUType     SKUType
	Keyword     string
	FMVMinMinor *uint64
	FMVMaxMinor *uint64
	IsGraded    string // "", "ALL", "true", "false"
	GradeEntity string
	Page        int
	PageSize    int
	NowUTC      time.Time
}

type DuplicateCheckFilter struct {
	OwnerSiteCode string
	IPCode        string
	SKUType       SKUType
	SetCode       string
	CardNo        string
	GradeEntity   string
	GradeScore    *uint16
	GradeLabel    string
	ExcludeID     idgen.ID
}

type Repository interface {
	// Generic public media
	InsertMedia(ctx context.Context, m PublicMedia) error
	GetMediaByID(ctx context.Context, id idgen.ID) (PublicMedia, error)
	GetMediaByKey(ctx context.Context, storageKey string) (PublicMedia, error)
	PromoteMediaKey(ctx context.Context, id idgen.ID, newStorageKey string, actor string) error
	ListExpiredPendingMedia(ctx context.Context, now time.Time, limit int) ([]PublicMedia, error)
	HardDeletePendingMedia(ctx context.Context, id idgen.ID) (bool, error)

	// IP dictionary
	ListIPs(ctx context.Context, onlyActive bool) ([]CatalogIP, error)
	GetIPByID(ctx context.Context, id idgen.ID) (CatalogIP, error)
	GetIPByCode(ctx context.Context, ipCode string) (CatalogIP, error)
	CreateIP(ctx context.Context, ip CatalogIP) error
	UpdateIP(ctx context.Context, ip CatalogIP) error

	// Unified SKU
	CreateSKU(ctx context.Context, sku SKU) error
	UpdateSKU(ctx context.Context, sku SKU, expectedRevision uint32) error
	GetSKUByID(ctx context.Context, id idgen.ID) (SKU, error)
	GetSKUsByIDs(ctx context.Context, ids []idgen.ID) ([]SKU, error)
	ListSKUs(ctx context.Context, filter SKUFilter) ([]SKU, idgen.ID, error)
	ListPickerCandidates(ctx context.Context, filter SKUPagedFilter) ([]idgen.ID, error)
	ListSKUsPaged(ctx context.Context, filter SKUPagedFilter) ([]SKU, int64, error)
	FindDuplicateSKUs(ctx context.Context, filter DuplicateCheckFilter) ([]SKU, error)

	// Site-specific approved FMV prices
	UpsertSKUSitePrice(ctx context.Context, price SKUSitePrice, actor string) (SKUSitePrice, error)
	GetSKUSitePricesBatch(ctx context.Context, siteCode string, skuIDs []idgen.ID) (map[idgen.ID]SKUSitePrice, error)
}

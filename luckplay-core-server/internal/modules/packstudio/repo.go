package packstudio

import (
	"context"
	"time"

	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

type PackFilter struct {
	OwnerSiteCode string
	IPCode        string
	Status        PackStatus
	Keyword       string
	IsSuperAdmin  bool
	AllowedSites  []string
	Limit         int
}

type PublishTxParams struct {
	PackID           idgen.ID
	ExpectedRevision uint32
	TargetSiteCodes  []string
	PoolVersionID    idgen.ID
	NextItemID       func() (idgen.ID, error)
	NowUTC           time.Time
	Actor            string
}

type UnpublishTxParams struct {
	PackID             idgen.ID
	ExpectedRevision   uint32
	Mode               UnpublishMode
	Reason             string
	SiteCodes          []string
	ApprovalID         *idgen.ID
	RequireCoSign      bool
	AllowDevDualCoSign bool
	CoSignSiteCode     string
	CoSignActionType   string
	CoSignTargetDigest string
	NowUTC             time.Time
	Actor              string
}

type Repository interface {
	warehouse.ActivePoolChecker

	CreatePack(ctx context.Context, pack Pack, listings []PackSiteListing, actor string) (Pack, error)
	UpdatePack(ctx context.Context, pack Pack, listings []PackSiteListing, expectedRevision uint32, actor string) (Pack, error)
	GetPack(ctx context.Context, packID idgen.ID) (Pack, error)
	ListPacks(ctx context.Context, filter PackFilter) ([]Pack, error)
	SoftDeleteDraftPack(ctx context.Context, packID idgen.ID, actor string) error

	LoadCompileSnapshot(ctx context.Context, pack Pack, targetListings []PackSiteListing, draft DraftPoolConfig, nowUTC time.Time) (CompileSnapshot, error)
	PublishOrRelistTx(ctx context.Context, params PublishTxParams) (PublishReceipt, error)
	UnpublishTx(ctx context.Context, params UnpublishTxParams) (Pack, error)

	ListPoolVersions(ctx context.Context, packID idgen.ID) ([]PoolVersion, error)
	GetPoolVersion(ctx context.Context, versionID idgen.ID) (PoolVersion, error)
	ValidateDrawVersion(ctx context.Context, packID idgen.ID, siteCode string, expectedVersionNo uint32, nowUTC time.Time) (PoolVersion, error)

	// Public player read queries (small-table bd_pack_site_listings driven)
	ListPublishedPacksForSite(ctx context.Context, siteCode, ipCode string) ([]PublicPackRow, error)
	GetPublishedPackForSite(ctx context.Context, siteCode string, packID idgen.ID) (PublicPackRow, PoolVersion, error)

	// Test helper for S2.4 draw_count > 0 immutability verification (not exposed on HTTP)
	IncrementDrawCountForTest(ctx context.Context, packID idgen.ID, delta uint64) error
}

type PublicPackRow struct {
	Pack        Pack
	Listing     PackSiteListing
	PoolVersion PoolVersion
}

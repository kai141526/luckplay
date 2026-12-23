package lobbyfeed

import (
	"context"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

type Repository interface {
	SiteExists(ctx context.Context, siteCode string) (bool, error)

	ListActiveBanners(ctx context.Context, siteCode string, nowUTC time.Time) ([]Banner, error)
	ListAdminBanners(ctx context.Context, siteCode string) ([]Banner, error)
	GetBanner(ctx context.Context, siteCode string, id idgen.ID) (Banner, error)
	CreateBanner(ctx context.Context, b Banner) (Banner, error)
	UpdateBanner(ctx context.Context, b Banner, expectedVersion uint64) (Banner, error)
	DeleteBanner(ctx context.Context, siteCode string, id idgen.ID, actor string, nowUTC time.Time) error

	ListTopHits24h(ctx context.Context, siteCode string, sinceUTC time.Time, limit int) ([]PublicPullFeedRow, error)
	ListLivePulls(ctx context.Context, siteCode string, limit int) ([]PublicPullFeedRow, error)
}

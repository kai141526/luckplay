package lobbyfeed

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrInvalidInput      = errors.New("lobbyfeed: invalid input")
	ErrNotFound          = errors.New("lobbyfeed: banner not found")
	ErrSiteNotFound      = errors.New("lobbyfeed: site not found")
	ErrMaxBannersReached = errors.New("lobbyfeed: maximum 5 enabled banners per site exceeded")
	ErrInvalidLinkTarget = errors.New("lobbyfeed: link_target violates link_type allowlist")
	ErrVersionConflict   = errors.New("lobbyfeed: banner version conflict")
)

const (
	MaxEnabledBannersPerSite = 5
	TopHitsLimit             = 5
	LivePullsLimit           = 20
	BannersCacheTTL          = 30 * time.Second
	TopHitsCacheTTL          = 30 * time.Second
	LivePullsCacheTTL        = 4 * time.Second
)

type LinkType string

const (
	LinkNone     LinkType = "NONE"
	LinkPack     LinkType = "PACK"
	LinkCashier  LinkType = "CASHIER"
	LinkRoute    LinkType = "ROUTE"
	LinkExternal LinkType = "EXTERNAL"
)

// MaskPlayerUID produces a strictly PII-free masked player handle like "LP42***NPP" from public_uid.
func MaskPlayerUID(publicUID string) string {
	s := strings.TrimSpace(publicUID)
	runes := []rune(s)
	n := len(runes)
	if n == 0 {
		return "LP***"
	}
	if n <= 4 {
		return string(runes[:1]) + "***"
	}
	if n <= 7 {
		return string(runes[:2]) + "***" + string(runes[n-2:])
	}
	return string(runes[:4]) + "***" + string(runes[n-3:])
}

// PublicPullFeedRow is the DB model for br_public_pull_feed (zero user_id, zero PII, zero cert_number).
type PublicPullFeedRow struct {
	ID              idgen.ID
	SiteCode        string
	DrawOrderID     idgen.ID
	DrawSeq         uint8
	MaskedPlayerUID string
	PackID          idgen.ID
	PackName        string
	SKUID           idgen.ID
	SKUName         string
	IPCode          string
	SKUType         catalog.SKUType
	CardRenderMode  string
	FrontImageURL   string // relative perm/... key in DB
	DisplayMetaJSON json.RawMessage
	TierCode        string
	Currency        string
	FMVMinor        int64
	PulledAt        time.Time
}

// PublicPullFeedDTO is the player-facing zero-PII item returned in top_hits_24h and live_pulls.
type PublicPullFeedDTO struct {
	ID              idgen.ID        `json:"id"`
	SiteCode        string          `json:"site_code"`
	MaskedPlayerUID string          `json:"masked_player_uid"`
	PackID          idgen.ID        `json:"pack_id"`
	PackName        string          `json:"pack_name"`
	SKUID           idgen.ID        `json:"sku_id"`
	SKUName         string          `json:"sku_name"`
	IPCode          string          `json:"ip_code"`
	SKUType         catalog.SKUType `json:"sku_type"`
	CardRenderMode  string          `json:"card_render_mode"`
	FrontImageURL   string                 `json:"front_image_url"`
	DisplayMeta     json.RawMessage        `json:"display_meta"`
	TierCode        string                 `json:"tier_code"`
	Currency        string                 `json:"currency"`
	FMVMinor        int64                  `json:"fmv_minor"`
	PulledAt        time.Time              `json:"pulled_at"`
}

type LobbyHighlightsDTO struct {
	SiteCode      string              `json:"site_code"`
	TopHits24h    []PublicPullFeedDTO `json:"top_hits_24h"`
	LivePulls     []PublicPullFeedDTO `json:"live_pulls"`
	LatestID      string              `json:"latest_id,omitempty"`
	ServerTimeUTC time.Time           `json:"server_time_utc"`
	CacheHit      bool                `json:"-"`
}

// Banner is the DB model for mkt_cms_banners.
type Banner struct {
	ID           idgen.ID
	SiteCode     string
	Title        string
	TitleI18n    json.RawMessage
	SubtitleI18n json.RawMessage
	ImageKey     string // relative perm/... path stored in image_url column
	LinkType     LinkType
	LinkTarget   string
	SortOrder    int
	StartsAt     *time.Time
	EndsAt       *time.Time
	IsEnabled    bool
	Version      uint64
	CreateBy     string
	UpdateBy     string
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

// PublicBannerDTO is returned by GET /api/v1/public/cms/banners.
type PublicBannerDTO struct {
	ID           idgen.ID        `json:"id"`
	SiteCode     string          `json:"site_code"`
	Title        string          `json:"title"`
	TitleI18n    json.RawMessage `json:"title_i18n"`
	SubtitleI18n json.RawMessage `json:"subtitle_i18n"`
	ImageURL     string          `json:"image_url"`
	LinkType     LinkType        `json:"link_type"`
	LinkTarget   string          `json:"link_target"`
	SortOrder    int             `json:"sort_order"`
}

// AdminBannerDTO is returned by :9443 admin CMS banner endpoints.
type AdminBannerDTO struct {
	ID           idgen.ID        `json:"id"`
	SiteCode     string          `json:"site_code"`
	Title        string          `json:"title"`
	TitleI18n    json.RawMessage `json:"title_i18n"`
	SubtitleI18n json.RawMessage `json:"subtitle_i18n"`
	ImageKey     string          `json:"image_key"`
	ImageURL     string          `json:"image_url"`
	LinkType     LinkType        `json:"link_type"`
	LinkTarget   string          `json:"link_target"`
	SortOrder    int             `json:"sort_order"`
	StartsAt     *time.Time      `json:"starts_at,omitempty"`
	EndsAt       *time.Time      `json:"ends_at,omitempty"`
	IsEnabled    bool            `json:"is_enabled"`
	Version      uint64          `json:"version"`
	CreatedAt    time.Time       `json:"created_at"`
	UpdatedAt    time.Time       `json:"updated_at"`
}

type UpsertBannerRequest struct {
	Title        string          `json:"title"`
	TitleI18n    json.RawMessage `json:"title_i18n"`
	SubtitleI18n json.RawMessage `json:"subtitle_i18n"`
	ImageKey     string          `json:"image_key"`
	LinkType     LinkType        `json:"link_type"`
	LinkTarget   string          `json:"link_target"`
	SortOrder    int             `json:"sort_order"`
	StartsAt     *time.Time      `json:"starts_at"`
	EndsAt       *time.Time      `json:"ends_at"`
	IsEnabled    *bool           `json:"is_enabled"`
	Version      uint64          `json:"version,omitempty"`
}

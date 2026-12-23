package lobbyfeed

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func (r *MySQLRepository) beginRC(ctx context.Context) (*sql.Tx, error) {
	return r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
}

func (r *MySQLRepository) SiteExists(ctx context.Context, siteCode string) (bool, error) {
	var cnt int
	err := r.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM cnf_sites WHERE site_code = ? AND is_delete = 0`, siteCode).Scan(&cnt)
	return cnt > 0, err
}

const bannerSelectCols = `
	id, site_code, title, title_i18n, subtitle_i18n, image_url,
	link_type, link_target, sort_order, starts_at, ends_at,
	is_enabled, version, create_by, update_by, created_at, updated_at`

func scanBanner(row interface{ Scan(...any) error }) (Banner, error) {
	var b Banner
	var titleI18n, subI18n []byte
	var linkType string
	var startsAt, endsAt sql.NullTime
	var isEnabled int
	err := row.Scan(
		&b.ID, &b.SiteCode, &b.Title, &titleI18n, &subI18n, &b.ImageKey,
		&linkType, &b.LinkTarget, &b.SortOrder, &startsAt, &endsAt,
		&isEnabled, &b.Version, &b.CreateBy, &b.UpdateBy, &b.CreatedAt, &b.UpdatedAt,
	)
	if err != nil {
		return Banner{}, err
	}
	b.TitleI18n = json.RawMessage(titleI18n)
	b.SubtitleI18n = json.RawMessage(subI18n)
	b.LinkType = LinkType(linkType)
	b.IsEnabled = isEnabled == 1
	b.CreatedAt = b.CreatedAt.UTC()
	b.UpdatedAt = b.UpdatedAt.UTC()
	if startsAt.Valid {
		t := startsAt.Time.UTC()
		b.StartsAt = &t
	}
	if endsAt.Valid {
		t := endsAt.Time.UTC()
		b.EndsAt = &t
	}
	return b, nil
}

func (r *MySQLRepository) ListActiveBanners(ctx context.Context, siteCode string, nowUTC time.Time) ([]Banner, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT `+bannerSelectCols+`
		FROM mkt_cms_banners
		WHERE site_code = ? AND is_enabled = 1 AND is_delete = 0
		  AND (starts_at IS NULL OR starts_at <= ?)
		  AND (ends_at IS NULL OR ends_at > ?)
		ORDER BY sort_order ASC, id ASC
		LIMIT ?`, siteCode, nowUTC.UTC(), nowUTC.UTC(), MaxEnabledBannersPerSite)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]Banner, 0, MaxEnabledBannersPerSite)
	for rows.Next() {
		b, err := scanBanner(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) ListAdminBanners(ctx context.Context, siteCode string) ([]Banner, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT `+bannerSelectCols+`
		FROM mkt_cms_banners
		WHERE site_code = ? AND is_delete = 0
		ORDER BY sort_order ASC, id ASC`, siteCode)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]Banner, 0, 10)
	for rows.Next() {
		b, err := scanBanner(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) GetBanner(ctx context.Context, siteCode string, id idgen.ID) (Banner, error) {
	b, err := scanBanner(r.db.QueryRowContext(ctx, `
		SELECT `+bannerSelectCols+`
		FROM mkt_cms_banners
		WHERE id = ? AND site_code = ? AND is_delete = 0`, id, siteCode))
	if errors.Is(err, sql.ErrNoRows) {
		return Banner{}, ErrNotFound
	}
	return b, err
}

func (r *MySQLRepository) CreateBanner(ctx context.Context, b Banner) (Banner, error) {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return Banner{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock site row in cnf_sites to serialize concurrent 5-banner cap checks cleanly without gap locks.
	var siteDummy string
	if err := tx.QueryRowContext(ctx, `SELECT site_code FROM cnf_sites WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, b.SiteCode).Scan(&siteDummy); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Banner{}, ErrSiteNotFound
		}
		return Banner{}, err
	}

	if b.IsEnabled {
		var enabledCnt int
		if err := tx.QueryRowContext(ctx, `
			SELECT COUNT(1) FROM mkt_cms_banners
			WHERE site_code = ? AND is_enabled = 1 AND is_delete = 0`, b.SiteCode).Scan(&enabledCnt); err != nil {
			return Banner{}, err
		}
		if enabledCnt >= MaxEnabledBannersPerSite {
			return Banner{}, ErrMaxBannersReached
		}
	}

	isEn := 0
	if b.IsEnabled {
		isEn = 1
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO mkt_cms_banners (
			id, site_code, title, title_i18n, subtitle_i18n, image_url,
			link_type, link_target, sort_order, starts_at, ends_at,
			is_enabled, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
		b.ID, b.SiteCode, b.Title, string(b.TitleI18n), string(b.SubtitleI18n), b.ImageKey,
		string(b.LinkType), b.LinkTarget, b.SortOrder, b.StartsAt, b.EndsAt,
		isEn, b.CreateBy, b.UpdateBy, b.CreatedAt.UTC(), b.UpdatedAt.UTC(),
	)
	if err != nil {
		return Banner{}, err
	}
	if err := tx.Commit(); err != nil {
		return Banner{}, err
	}
	b.Version = 1
	return b, nil
}

func (r *MySQLRepository) UpdateBanner(ctx context.Context, b Banner, expectedVersion uint64) (Banner, error) {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return Banner{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var siteDummy string
	if err := tx.QueryRowContext(ctx, `SELECT site_code FROM cnf_sites WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, b.SiteCode).Scan(&siteDummy); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Banner{}, ErrSiteNotFound
		}
		return Banner{}, err
	}

	existing, err := scanBanner(tx.QueryRowContext(ctx, `
		SELECT `+bannerSelectCols+`
		FROM mkt_cms_banners
		WHERE id = ? AND site_code = ? AND is_delete = 0
		FOR UPDATE`, b.ID, b.SiteCode))
	if errors.Is(err, sql.ErrNoRows) {
		return Banner{}, ErrNotFound
	}
	if err != nil {
		return Banner{}, err
	}
	if expectedVersion > 0 && existing.Version != expectedVersion {
		return Banner{}, ErrVersionConflict
	}

	if b.IsEnabled && !existing.IsEnabled {
		var enabledCnt int
		if err := tx.QueryRowContext(ctx, `
			SELECT COUNT(1) FROM mkt_cms_banners
			WHERE site_code = ? AND is_enabled = 1 AND is_delete = 0 AND id <> ?`, b.SiteCode, b.ID).Scan(&enabledCnt); err != nil {
			return Banner{}, err
		}
		if enabledCnt >= MaxEnabledBannersPerSite {
			return Banner{}, ErrMaxBannersReached
		}
	}

	isEn := 0
	if b.IsEnabled {
		isEn = 1
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE mkt_cms_banners
		SET title = ?, title_i18n = ?, subtitle_i18n = ?, image_url = ?,
		    link_type = ?, link_target = ?, sort_order = ?, starts_at = ?, ends_at = ?,
		    is_enabled = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND version = ? AND is_delete = 0`,
		b.Title, string(b.TitleI18n), string(b.SubtitleI18n), b.ImageKey,
		string(b.LinkType), b.LinkTarget, b.SortOrder, b.StartsAt, b.EndsAt,
		isEn, b.UpdateBy, b.UpdatedAt.UTC(),
		b.ID, b.SiteCode, existing.Version,
	)
	if err != nil {
		return Banner{}, err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return Banner{}, ErrVersionConflict
	}
	if err := tx.Commit(); err != nil {
		return Banner{}, err
	}
	b.Version = existing.Version + 1
	b.CreateBy = existing.CreateBy
	b.CreatedAt = existing.CreatedAt
	return b, nil
}

func (r *MySQLRepository) DeleteBanner(ctx context.Context, siteCode string, id idgen.ID, actor string, nowUTC time.Time) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE mkt_cms_banners
		SET is_delete = 1, is_enabled = 0, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND site_code = ? AND is_delete = 0`,
		actor, nowUTC.UTC(), id, siteCode,
	)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

const pullFeedSelectCols = `
	id, site_code, draw_order_id, draw_seq, masked_player_uid,
	pack_id, pack_name, sku_id, sku_name, ip_code, sku_type,
	card_render_mode, front_image_url, display_meta_json,
	tier_code, currency, fmv_minor, pulled_at`

func scanPullFeed(row interface{ Scan(...any) error }) (PublicPullFeedRow, error) {
	var p PublicPullFeedRow
	var skuType, renderMode string
	var meta []byte
	err := row.Scan(
		&p.ID, &p.SiteCode, &p.DrawOrderID, &p.DrawSeq, &p.MaskedPlayerUID,
		&p.PackID, &p.PackName, &p.SKUID, &p.SKUName, &p.IPCode, &skuType,
		&renderMode, &p.FrontImageURL, &meta,
		&p.TierCode, &p.Currency, &p.FMVMinor, &p.PulledAt,
	)
	if err != nil {
		return PublicPullFeedRow{}, err
	}
	p.SKUType = catalog.SKUType(skuType)
	p.CardRenderMode = renderMode
	p.DisplayMetaJSON = json.RawMessage(meta)
	p.PulledAt = p.PulledAt.UTC()
	return p, nil
}

// ListTopHits24h queries ONLY br_public_pull_feed (never br_vault_items!), strictly excluding BASE tier.
func (r *MySQLRepository) ListTopHits24h(ctx context.Context, siteCode string, sinceUTC time.Time, limit int) ([]PublicPullFeedRow, error) {
	if limit <= 0 || limit > 20 {
		limit = TopHitsLimit
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT `+pullFeedSelectCols+`
		FROM br_public_pull_feed
		WHERE site_code = ? AND is_delete = 0 AND pulled_at >= ? AND tier_code <> 'BASE'
		ORDER BY fmv_minor DESC, id DESC
		LIMIT ?`, siteCode, sinceUTC.UTC(), limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]PublicPullFeedRow, 0, limit)
	for rows.Next() {
		item, err := scanPullFeed(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// ListLivePulls queries ONLY br_public_pull_feed (never br_vault_items!) using idx_pull_feed_live.
func (r *MySQLRepository) ListLivePulls(ctx context.Context, siteCode string, limit int) ([]PublicPullFeedRow, error) {
	if limit <= 0 || limit > 50 {
		limit = LivePullsLimit
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT `+pullFeedSelectCols+`
		FROM br_public_pull_feed
		WHERE site_code = ? AND is_delete = 0
		ORDER BY id DESC
		LIMIT ?`, siteCode, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]PublicPullFeedRow, 0, limit)
	for rows.Next() {
		item, err := scanPullFeed(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

package packstudio

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func isDupErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

// HasActivePools implements warehouse.ActivePoolChecker on the caller's open transaction
// (strict T0-1 Layer 3 -> Layer 4 lock order, zero connection-pool deadlock).
func (r *MySQLRepository) HasActivePools(ctx context.Context, q warehouse.DBTX, warehouseID, skuID idgen.ID) (bool, error) {
	if q == nil {
		q = r.db
	}
	var exists int
	err := q.QueryRowContext(ctx, `
		SELECT EXISTS(
			SELECT 1
			FROM bd_pool_version_items i
			INNER JOIN bd_pool_versions v ON v.id = i.pool_version_id
			WHERE i.warehouse_id = ? AND i.sku_id = ? AND i.is_delete = 0
			  AND v.status = 'ACTIVE' AND v.is_delete = 0
		)`, warehouseID, skuID).Scan(&exists)
	if err != nil {
		return false, err
	}
	return exists == 1, nil
}

const packSelectCols = `
	id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n,
	tag_label, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json,
	active_pool_version_id, latest_version_no, base_price_micro_usd, target_margin_permille,
	draw_count, status, revision, create_by, update_by, created_at, updated_at`

func scanPack(row interface{ Scan(...any) error }) (Pack, error) {
	var p Pack
	var packMode, containerType, status string
	var nameI18n, coverCfg, draftPool []byte
	var activeVer sql.NullInt64
	err := row.Scan(
		&p.ID, &p.PackCode, &p.OwnerSiteCode, &p.IPID, &p.IPCode, &packMode,
		&p.DisplayName, &nameI18n, &p.TagLabel, &containerType, &p.TemplateCode, &p.CoverImageKey,
		&coverCfg, &draftPool, &activeVer, &p.LatestVersionNo, &p.BasePriceMicroUSD, &p.TargetMarginPermille,
		&p.DrawCount, &status, &p.Revision, &p.CreateBy, &p.UpdateBy, &p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Pack{}, ErrNotFound
		}
		return Pack{}, err
	}
	p.PackMode = PackMode(packMode)
	p.UnboxContainerType = UnboxContainerType(containerType)
	p.Status = PackStatus(status)
	p.DisplayNameI18n = json.RawMessage(nameI18n)
	p.CoverConfigJSON = json.RawMessage(coverCfg)
	p.DraftPoolJSON = json.RawMessage(draftPool)
	if activeVer.Valid && activeVer.Int64 > 0 {
		id := idgen.ID(activeVer.Int64)
		p.ActivePoolVersionID = &id
	}
	return p, nil
}

func scanListing(row interface{ Scan(...any) error }) (PackSiteListing, error) {
	var l PackSiteListing
	var mode string
	var isPub uint8
	var pubAt, unpubAt sql.NullTime
	err := row.Scan(
		&l.PackID, &l.SiteCode, &mode, &l.Currency, &l.LocalPriceMinor, &isPub, &l.SortOrder,
		&pubAt, &unpubAt, &l.UnpublishReason, &l.UpdateBy, &l.UpdatedAt,
	)
	if err != nil {
		return PackSiteListing{}, err
	}
	l.PricingMode = PricingMode(mode)
	l.IsPublished = isPub == 1
	if pubAt.Valid {
		t := pubAt.Time.UTC()
		l.PublishedAt = &t
	}
	if unpubAt.Valid {
		t := unpubAt.Time.UTC()
		l.UnpublishedAt = &t
	}
	return l, nil
}

func loadListingsQ(ctx context.Context, q warehouse.DBTX, packIDs []idgen.ID, forUpdate bool) (map[idgen.ID][]PackSiteListing, error) {
	out := make(map[idgen.ID][]PackSiteListing, len(packIDs))
	if len(packIDs) == 0 {
		return out, nil
	}
	ph := make([]string, len(packIDs))
	args := make([]any, len(packIDs))
	for i, id := range packIDs {
		ph[i] = "?"
		args[i] = id
	}
	sqlStr := `
		SELECT pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order,
		       published_at, unpublished_at, unpublish_reason, update_by, updated_at
		FROM bd_pack_site_listings
		WHERE is_delete = 0 AND pack_id IN (` + strings.Join(ph, ",") + `)
		ORDER BY pack_id ASC, site_code ASC`
	if forUpdate {
		sqlStr += ` FOR UPDATE`
	}
	rows, err := q.QueryContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		l, err := scanListing(rows)
		if err != nil {
			return nil, err
		}
		out[l.PackID] = append(out[l.PackID], l)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) CreatePack(ctx context.Context, p Pack, listings []PackSiteListing, actor string) (Pack, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Pack{}, err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx, `
		INSERT INTO bd_packs (
			id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n,
			tag_label, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json,
			active_pool_version_id, latest_version_no, base_price_micro_usd, target_margin_permille,
			draw_count, status, revision, create_by, update_by
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, 0, 'DRAFT', 1, ?, ?)`,
		p.ID, p.PackCode, p.OwnerSiteCode, p.IPID, p.IPCode, string(p.PackMode), p.DisplayName, string(p.DisplayNameI18n),
		p.TagLabel, string(p.UnboxContainerType), p.TemplateCode, p.CoverImageKey, string(p.CoverConfigJSON), string(p.DraftPoolJSON),
		p.BasePriceMicroUSD, p.TargetMarginPermille, actor, actor,
	)
	if err != nil {
		if isDupErr(err) {
			return Pack{}, ErrConflict
		}
		return Pack{}, err
	}

	sort.Slice(listings, func(i, j int) bool { return listings[i].SiteCode < listings[j].SiteCode })
	for _, l := range listings {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO bd_pack_site_listings (
				pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order, create_by, update_by
			) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
			p.ID, l.SiteCode, string(l.PricingMode), l.Currency, l.LocalPriceMinor, l.SortOrder, actor, actor,
		)
		if err != nil {
			return Pack{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return Pack{}, err
	}
	return r.GetPack(ctx, p.ID)
}

func (r *MySQLRepository) UpdatePack(ctx context.Context, p Pack, listings []PackSiteListing, expectedRevision uint32, actor string) (Pack, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Pack{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 4 lock order: bd_packs(id) -> bd_pack_site_listings(pack_id, site_code ASC)
	locked, err := scanPack(tx.QueryRowContext(ctx, `SELECT `+packSelectCols+` FROM bd_packs WHERE id = ? AND is_delete = 0 FOR UPDATE`, p.ID))
	if err != nil {
		return Pack{}, err
	}
	if expectedRevision > 0 && locked.Revision != expectedRevision {
		return Pack{}, ErrVersionConflict
	}

	existingListingsMap, err := loadListingsQ(ctx, tx, []idgen.ID{p.ID}, true)
	if err != nil {
		return Pack{}, err
	}
	existingBySite := make(map[string]PackSiteListing)
	hasPublishedListing := false
	for _, el := range existingListingsMap[p.ID] {
		existingBySite[el.SiteCode] = el
		if el.IsPublished {
			hasPublishedListing = true
		}
	}

	isLive := locked.Status == PackStatusPublished || hasPublishedListing
	if isLive {
		// P0-1 (T0-5): Never mutate live ip_code or pack_mode while published; require unpublish first.
		if p.IPID != locked.IPID || p.IPCode != locked.IPCode || p.PackMode != locked.PackMode {
			return Pack{}, fmt.Errorf("%w: cannot change ip_code or pack_mode while pack is PUBLISHED; unpublish first", ErrConflict)
		}
		// Stage pricing changes inside draft_pool_json so live bd_packs & bd_pack_site_listings prices remain immutable until Relist proves >=5.5% margin.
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
		stagedRaw, err := json.Marshal(dp)
		if err != nil {
			return Pack{}, err
		}
		p.DraftPoolJSON = stagedRaw
	}

	writeBasePrice := p.BasePriceMicroUSD
	writeTargetMargin := p.TargetMarginPermille
	if isLive {
		writeBasePrice = locked.BasePriceMicroUSD
		writeTargetMargin = locked.TargetMarginPermille
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE bd_packs
		SET pack_code = ?, ip_id = ?, ip_code = ?, pack_mode = ?, display_name = ?, display_name_i18n = ?,
		    tag_label = ?, unbox_container_type = ?, template_code = ?, cover_image_url = ?,
		    cover_config_json = ?, draft_pool_json = ?, base_price_micro_usd = ?, target_margin_permille = ?,
		    revision = revision + 1, update_by = ?
		WHERE id = ? AND is_delete = 0 AND revision = ?`,
		p.PackCode, p.IPID, p.IPCode, string(p.PackMode), p.DisplayName, string(p.DisplayNameI18n),
		p.TagLabel, string(p.UnboxContainerType), p.TemplateCode, p.CoverImageKey,
		string(p.CoverConfigJSON), string(p.DraftPoolJSON), writeBasePrice, writeTargetMargin,
		actor, p.ID, locked.Revision,
	)
	if err != nil {
		if isDupErr(err) {
			return Pack{}, ErrConflict
		}
		return Pack{}, err
	}

	if listings != nil {
		desired := make(map[string]PackSiteListing, len(listings))
		for _, l := range listings {
			desired[l.SiteCode] = l
		}
		// Soft-delete removed unpublished draft listings; preserve published listings until unpublish/relist.
		for sc, old := range existingBySite {
			if _, keep := desired[sc]; !keep && !old.IsPublished {
				if _, err := tx.ExecContext(ctx, `
					UPDATE bd_pack_site_listings SET is_delete = 1, update_by = ?
					WHERE pack_id = ? AND site_code = ?`, actor, p.ID, sc); err != nil {
					return Pack{}, err
				}
			}
		}
		sortedSites := make([]string, 0, len(desired))
		for sc := range desired {
			sortedSites = append(sortedSites, sc)
		}
		sort.Strings(sortedSites)
		for _, sc := range sortedSites {
			l := desired[sc]
			// P0-1: If this site listing is currently published (is_published = 1), NEVER overwrite its live pricing columns!
			if old, exists := existingBySite[sc]; exists && old.IsPublished {
				if _, err := tx.ExecContext(ctx, `
					UPDATE bd_pack_site_listings
					SET sort_order = ?, update_by = ?
					WHERE pack_id = ? AND site_code = ? AND is_published = 1`,
					l.SortOrder, actor, p.ID, sc,
				); err != nil {
					return Pack{}, err
				}
				continue
			}
			_, err := tx.ExecContext(ctx, `
				INSERT INTO bd_pack_site_listings (
					pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order, is_delete, create_by, update_by
				) VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?, ?)
				ON DUPLICATE KEY UPDATE
					pricing_mode = VALUES(pricing_mode),
					currency = VALUES(currency),
					local_price_minor = VALUES(local_price_minor),
					sort_order = VALUES(sort_order),
					is_delete = 0,
					update_by = VALUES(update_by)`,
				p.ID, sc, string(l.PricingMode), l.Currency, l.LocalPriceMinor, l.SortOrder, actor, actor,
			)
			if err != nil {
				return Pack{}, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return Pack{}, err
	}
	return r.GetPack(ctx, p.ID)
}

func (r *MySQLRepository) GetPack(ctx context.Context, packID idgen.ID) (Pack, error) {
	p, err := scanPack(r.db.QueryRowContext(ctx, `SELECT `+packSelectCols+` FROM bd_packs WHERE id = ? AND is_delete = 0`, packID))
	if err != nil {
		return Pack{}, err
	}
	lmap, err := loadListingsQ(ctx, r.db, []idgen.ID{p.ID}, false)
	if err != nil {
		return Pack{}, err
	}
	p.Listings = lmap[p.ID]
	if p.Listings == nil {
		p.Listings = []PackSiteListing{}
	}
	return p, nil
}

func (r *MySQLRepository) ListPacks(ctx context.Context, f PackFilter) ([]Pack, error) {
	limit := f.Limit
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	var where []string
	var args []any
	where = append(where, "is_delete = 0")
	if f.OwnerSiteCode != "" {
		if f.IsSuperAdmin {
			where = append(where, "(owner_site_code = ? OR owner_site_code = 'GLOBAL')")
			args = append(args, f.OwnerSiteCode)
		} else {
			where = append(where, `(owner_site_code = ? OR (owner_site_code = 'GLOBAL' AND EXISTS (SELECT 1 FROM bd_pack_site_listings l WHERE l.pack_id = bd_packs.id AND l.is_delete = 0 AND l.site_code = ?)))`)
			args = append(args, f.OwnerSiteCode, f.OwnerSiteCode)
		}
	} else if !f.IsSuperAdmin {
		if len(f.AllowedSites) == 0 {
			return []Pack{}, nil
		}
		hasWildcard := false
		for _, sc := range f.AllowedSites {
			if sc == "*" {
				hasWildcard = true
				break
			}
		}
		if !hasWildcard {
			ph := make([]string, len(f.AllowedSites))
			siteArgs := make([]any, len(f.AllowedSites))
			for i, sc := range f.AllowedSites {
				ph[i] = "?"
				siteArgs[i] = strings.ToUpper(strings.TrimSpace(sc))
			}
			inList := strings.Join(ph, ",")
			where = append(where, `(owner_site_code IN (`+inList+`) OR (owner_site_code = 'GLOBAL' AND EXISTS (SELECT 1 FROM bd_pack_site_listings l WHERE l.pack_id = bd_packs.id AND l.is_delete = 0 AND l.site_code IN (`+inList+`))))`)
			args = append(args, siteArgs...)
			args = append(args, siteArgs...)
		}
	}
	if f.IPCode != "" {
		where = append(where, "ip_code = ?")
		args = append(args, f.IPCode)
	}
	if f.Status != "" {
		where = append(where, "status = ?")
		args = append(args, string(f.Status))
	}
	if kw := strings.TrimSpace(f.Keyword); kw != "" {
		like := "%" + kw + "%"
		where = append(where, "(pack_code LIKE ? OR display_name LIKE ?)")
		args = append(args, like, like)
	}
	args = append(args, limit)
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+packSelectCols+` FROM bd_packs WHERE `+strings.Join(where, " AND ")+` ORDER BY id DESC LIMIT ?`,
		args...,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]Pack, 0)
	ids := make([]idgen.ID, 0)
	for rows.Next() {
		p, err := scanPack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
		ids = append(ids, p.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	lmap, err := loadListingsQ(ctx, r.db, ids, false)
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Listings = lmap[out[i].ID]
		if out[i].Listings == nil {
			out[i].Listings = []PackSiteListing{}
		}
	}
	return out, nil
}

func (r *MySQLRepository) SoftDeleteDraftPack(ctx context.Context, packID idgen.ID, actor string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 4: bd_packs -> bd_pack_site_listings -> bd_pool_versions
	p, err := scanPack(tx.QueryRowContext(ctx, `SELECT `+packSelectCols+` FROM bd_packs WHERE id = ? AND is_delete = 0 FOR UPDATE`, packID))
	if err != nil {
		return err
	}
	if _, err := loadListingsQ(ctx, tx, []idgen.ID{packID}, true); err != nil {
		return err
	}
	var verCount int64
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM bd_pool_versions WHERE pack_id = ? FOR UPDATE`, packID).Scan(&verCount); err != nil {
		return err
	}
	if p.DrawCount > 0 || p.LatestVersionNo > 0 || verCount > 0 || p.Status != PackStatusDraft {
		return ErrHistoryImmutable
	}

	if _, err := tx.ExecContext(ctx, `UPDATE bd_pack_site_listings SET is_delete = 1, is_published = 0, update_by = ? WHERE pack_id = ?`, actor, packID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE bd_packs SET is_delete = 1, update_by = ? WHERE id = ? AND draw_count = 0 AND latest_version_no = 0`, actor, packID); err != nil {
		return err
	}
	return tx.Commit()
}

type lockKeyPlan struct {
	skuIDs    []idgen.ID
	skuSites  []struct{ skuID idgen.ID; siteCode string }
	whSKUs    []struct{ whID, skuID idgen.ID }
	whIDs     []idgen.ID
	siteCodes []string
}

func buildLockKeyPlan(draft DraftPoolConfig, targetSiteCodes []string) lockKeyPlan {
	skuSet := make(map[idgen.ID]struct{}, len(draft.Items))
	whSet := make(map[idgen.ID]struct{})
	whSKUSet := make(map[string]struct{ whID, skuID idgen.ID }, len(draft.Items))
	for _, it := range draft.Items {
		if it.SKUID > 0 {
			skuSet[it.SKUID] = struct{}{}
		}
		if it.WarehouseID > 0 {
			whSet[it.WarehouseID] = struct{}{}
		}
		if it.WarehouseID > 0 && it.SKUID > 0 {
			whSKUSet[whSKUKey(it.WarehouseID, it.SKUID)] = struct{ whID, skuID idgen.ID }{it.WarehouseID, it.SKUID}
		}
	}
	siteSet := make(map[string]struct{}, len(targetSiteCodes))
	for _, sc := range targetSiteCodes {
		c := strings.ToUpper(strings.TrimSpace(sc))
		if c != "" {
			siteSet[c] = struct{}{}
		}
	}
	plan := lockKeyPlan{
		skuIDs:    make([]idgen.ID, 0, len(skuSet)),
		whIDs:     make([]idgen.ID, 0, len(whSet)),
		siteCodes: make([]string, 0, len(siteSet)),
		whSKUs:    make([]struct{ whID, skuID idgen.ID }, 0, len(whSKUSet)),
	}
	for id := range skuSet {
		plan.skuIDs = append(plan.skuIDs, id)
	}
	sort.Slice(plan.skuIDs, func(i, j int) bool { return plan.skuIDs[i] < plan.skuIDs[j] })
	for id := range whSet {
		plan.whIDs = append(plan.whIDs, id)
	}
	sort.Slice(plan.whIDs, func(i, j int) bool { return plan.whIDs[i] < plan.whIDs[j] })
	for sc := range siteSet {
		plan.siteCodes = append(plan.siteCodes, sc)
	}
	sort.Strings(plan.siteCodes)
	for _, pair := range whSKUSet {
		plan.whSKUs = append(plan.whSKUs, pair)
	}
	sort.Slice(plan.whSKUs, func(i, j int) bool {
		if plan.whSKUs[i].whID != plan.whSKUs[j].whID {
			return plan.whSKUs[i].whID < plan.whSKUs[j].whID
		}
		return plan.whSKUs[i].skuID < plan.whSKUs[j].skuID
	})
	for _, skuID := range plan.skuIDs {
		for _, sc := range plan.siteCodes {
			plan.skuSites = append(plan.skuSites, struct{ skuID idgen.ID; siteCode string }{skuID, sc})
		}
	}
	return plan
}

func sameKeyPlan(a, b lockKeyPlan) bool {
	if len(a.skuIDs) != len(b.skuIDs) || len(a.whSKUs) != len(b.whSKUs) || len(a.siteCodes) != len(b.siteCodes) {
		return false
	}
	for i := range a.skuIDs {
		if a.skuIDs[i] != b.skuIDs[i] {
			return false
		}
	}
	for i := range a.whSKUs {
		if a.whSKUs[i] != b.whSKUs[i] {
			return false
		}
	}
	for i := range a.siteCodes {
		if a.siteCodes[i] != b.siteCodes[i] {
			return false
		}
	}
	return true
}

func loadCompileSnapshotQ(ctx context.Context, q warehouse.DBTX, plan lockKeyPlan, nowUTC time.Time, forUpdate bool) (CompileSnapshot, error) {
	snap := CompileSnapshot{
		NowUTC:          nowUTC.UTC(),
		SKUs:            make(map[idgen.ID]catalog.SKU, len(plan.skuIDs)),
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

	lockClause := ""
	shareClause := ""
	if forUpdate {
		lockClause = " FOR UPDATE"
		shareClause = " FOR SHARE"
	}

	// === STRICT T0-1 LAYER 3 LOCK ORDER FIRST (avoids pinning InnoDB REPEATABLE READ snapshot before locks) ===
	// 3.1 bd_skus(id ASC)
	if len(plan.skuIDs) > 0 {
		ph := make([]string, len(plan.skuIDs))
		args := make([]any, len(plan.skuIDs))
		for i, id := range plan.skuIDs {
			ph[i] = "?"
			args[i] = id
		}
		rows, err := q.QueryContext(ctx, `
			SELECT id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, print_lang,
			       display_name, display_name_i18n, front_image_url, back_image_url, card_render_mode,
			       set_code, card_no, grade_entity, grade_score, grade_label,
			       pricing_mode, base_fmv_micro_usd, shipping_billing_mode, slot_units, disabled_for_gacha,
			       attributes_json, revision
			FROM bd_skus
			WHERE is_delete = 0 AND id IN (`+strings.Join(ph, ",")+`)
			ORDER BY id ASC`+lockClause, args...)
		if err != nil {
			return CompileSnapshot{}, err
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var s catalog.SKU
			var skuType, delMode, renderMode, pricingMode, shipMode string
			var nameI18n, attrs []byte
			var setCode, cardNo, gradeEntity, gradeLabel sql.NullString
			var gradeScore sql.NullInt64
			var disabled uint8
			if err := rows.Scan(
				&s.ID, &s.SKUCode, &s.PublicID, &s.OwnerSiteCode, &s.IPID, &s.IPCode, &skuType, &delMode, &s.PrintLang,
				&s.DisplayName, &nameI18n, &s.FrontImageKey, &s.BackImageKey, &renderMode,
				&setCode, &cardNo, &gradeEntity, &gradeScore, &gradeLabel,
				&pricingMode, &s.BaseFMVMicroUSD, &shipMode, &s.SlotUnits, &disabled,
				&attrs, &s.Revision,
			); err != nil {
				return CompileSnapshot{}, err
			}
			s.SKUType = catalog.SKUType(skuType)
			s.DeliveryMode = catalog.DeliveryMode(delMode)
			s.CardRenderMode = catalog.CardRenderMode(renderMode)
			s.PricingMode = catalog.PricingMode(pricingMode)
			s.ShippingBillingMode = catalog.ShippingBillingMode(shipMode)
			s.DisplayNameI18n = json.RawMessage(nameI18n)
			s.AttributesJSON = json.RawMessage(attrs)
			s.DisabledForGacha = disabled == 1
			if setCode.Valid {
				v := setCode.String
				s.SetCode = &v
			}
			if cardNo.Valid {
				v := cardNo.String
				s.CardNo = &v
			}
			if gradeEntity.Valid {
				v := gradeEntity.String
				s.GradeEntity = &v
			}
			if gradeScore.Valid {
				v := uint16(gradeScore.Int64)
				s.GradeScore = &v
			}
			if gradeLabel.Valid {
				v := gradeLabel.String
				s.GradeLabel = &v
			}
			snap.SKUs[s.ID] = s
		}
		if err := rows.Err(); err != nil {
			return CompileSnapshot{}, err
		}
	}

	// 3.2 bd_sku_site_prices(sku_id, site_code ASC)
	for _, pair := range plan.skuSites {
		var p catalog.SKUSitePrice
		var st string
		err := q.QueryRowContext(ctx, `
			SELECT sku_id, site_code, currency, approved_fmv_minor, approved_fmv_micro_usd,
			       pricing_status, valid_until, valuation_version, update_by, updated_at
			FROM bd_sku_site_prices
			WHERE sku_id = ? AND site_code = ? AND is_delete = 0`+lockClause, pair.skuID, pair.siteCode).Scan(
			&p.SKUID, &p.SiteCode, &p.Currency, &p.ApprovedFMVMinor, &p.ApprovedFMVMicroUSD,
			&st, &p.ValidUntil, &p.ValuationVersion, &p.UpdateBy, &p.UpdatedAt,
		)
		if err == nil {
			p.PricingStatus = catalog.PricingStatus(st)
			snap.SitePrices[skuSiteKey(pair.skuID, pair.siteCode)] = p
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}
	}

	// 3.3 br_inv_sku_supply_state(warehouse_id, sku_id ASC)
	for _, pair := range plan.whSKUs {
		var s warehouse.SKUSupplyState
		var src sql.NullString
		err := q.QueryRowContext(ctx, `
			SELECT warehouse_id, sku_id, selected_source, active_quota_revision, latest_quota_revision, version
			FROM br_inv_sku_supply_state
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0`+lockClause, pair.whID, pair.skuID).Scan(
			&s.WarehouseID, &s.SKUID, &src, &s.ActiveQuotaRevision, &s.LatestQuotaRevision, &s.Version,
		)
		if err == nil {
			if src.Valid {
				v := warehouse.SupplySource(src.String)
				s.SelectedSource = &v
			}
			snap.SupplyStates[whSKUKey(pair.whID, pair.skuID)] = s
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}
	}

	// 3.4 br_inv_supply_ledger(warehouse_id, sku_id ASC)
	for _, pair := range plan.whSKUs {
		var l warehouse.SupplyLedger
		err := q.QueryRowContext(ctx, `
			SELECT warehouse_id, sku_id, physical_on_hand, unallocated, pool_allocated_available,
			       order_pre_reserved, granted_shippable, locked_in_transfer_or_ship, version
			FROM br_inv_supply_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0`+lockClause, pair.whID, pair.skuID).Scan(
			&l.WarehouseID, &l.SKUID, &l.PhysicalOnHand, &l.Unallocated, &l.PoolAllocatedAvailable,
			&l.OrderPreReserved, &l.GrantedShippable, &l.LockedInTransferOrShip, &l.Version,
		)
		if err == nil {
			snap.SupplyLedgers[whSKUKey(pair.whID, pair.skuID)] = l
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}
	}

	// 3.5 br_inv_futures_quota_ledger(warehouse_id, sku_id, supply_revision ASC)
	for _, pair := range plan.whSKUs {
		key := whSKUKey(pair.whID, pair.skuID)
		st, ok := snap.SupplyStates[key]
		if !ok || st.SelectedSource == nil || *st.SelectedSource != warehouse.SupplySourcePreorderQuota || st.ActiveQuotaRevision == 0 {
			continue
		}
		var ql warehouse.FuturesQuotaLedger
		var status string
		err := q.QueryRowContext(ctx, `
			SELECT warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key,
			       quota_total, quota_reserved, quota_granted, quota_fulfilled,
			       budget_currency, max_budget_minor, budget_precision, status, version
			FROM br_inv_futures_quota_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0`+lockClause,
			pair.whID, pair.skuID, st.ActiveQuotaRevision).Scan(
			&ql.WarehouseID, &ql.SKUID, &ql.SupplyRevision, &ql.IntakeRef, &ql.IdempotencyKey,
			&ql.QuotaTotal, &ql.QuotaReserved, &ql.QuotaGranted, &ql.QuotaFulfilled,
			&ql.BudgetCurrency, &ql.MaxBudgetMinor, &ql.BudgetPrecision, &status, &ql.Version,
		)
		if err == nil {
			ql.Status = warehouse.QuotaStatus(status)
			ql.QuotaAvailable = ql.ComputeAvailable()
			snap.ActiveQuotas[key] = ql
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}
	}

	// 3.6 br_inv_stock_lots conservative max in-stock unit cost grouped by (cost_currency, cost_precision) with current read (FOR SHARE)
	for _, pair := range plan.whSKUs {
		key := whSKUKey(pair.whID, pair.skuID)
		st, ok := snap.SupplyStates[key]
		if !ok || st.SelectedSource == nil || *st.SelectedSource != warehouse.SupplySourceInVault {
			continue
		}
		cRows, err := q.QueryContext(ctx, `
			SELECT cost_currency, cost_precision, MAX(unit_cost_minor)
			FROM br_inv_stock_lots
			WHERE warehouse_id = ? AND sku_id = ? AND status = 'IN_STOCK' AND is_delete = 0
			GROUP BY cost_currency, cost_precision`+shareClause, pair.whID, pair.skuID)
		if err != nil {
			return CompileSnapshot{}, err
		}
		for cRows.Next() {
			var costCcy string
			var costPrec uint8
			var costMinor uint64
			if err := cRows.Scan(&costCcy, &costPrec, &costMinor); err != nil {
				_ = cRows.Close()
				return CompileSnapshot{}, err
			}
			snap.MaxInStockCosts[key] = append(snap.MaxInStockCosts[key], LotCostMax{
				HasCost:       true,
				CostCurrency:  costCcy,
				UnitCostMinor: costMinor,
				CostPrecision: costPrec,
			})
		}
		if err := cRows.Err(); err != nil {
			_ = cRows.Close()
			return CompileSnapshot{}, err
		}
		_ = cRows.Close()
	}

	// Current-read config tables (FOR SHARE inside publish tx so MVCC never serves stale rates/policies)
	for _, sc := range plan.siteCodes {
		var st siteconfig.Site
		var nameI18n, langs []byte
		var settlement string
		var enabled uint8
		err := q.QueryRowContext(ctx, `
			SELECT site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone,
			       calendar_type, languages_json, default_language, settlement_mode, is_enabled, version, updated_at
			FROM cnf_sites WHERE site_code = ? AND is_delete = 0`+shareClause, sc).Scan(
			&st.SiteCode, &nameI18n, &st.Currency, &st.DisplaySymbol, &st.DisplayDecimals, &st.IANATimezone,
			&st.CalendarType, &langs, &st.DefaultLanguage, &settlement, &enabled, &st.Version, &st.UpdatedAt,
		)
		if err == nil {
			st.SiteNameI18n = json.RawMessage(nameI18n)
			_ = json.Unmarshal(langs, &st.Languages)
			st.SettlementMode = siteconfig.SettlementMode(settlement)
			st.IsEnabled = enabled == 1
			snap.Sites[sc] = st
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}

		var polVer uint64
		var polRaw []byte
		err = q.QueryRowContext(ctx, `
			SELECT version, config_json
			FROM cnf_site_policies
			WHERE site_code = ? AND purpose = 'PACK_MARGIN' AND is_active = 1 AND is_delete = 0 AND effective_at <= ?
			ORDER BY version DESC LIMIT 1`+shareClause, sc, nowUTC.UTC()).Scan(&polVer, &polRaw)
		if err == nil {
			if cfg, pErr := siteconfig.ParseAndValidatePackMarginPolicy(json.RawMessage(polRaw)); pErr == nil {
				snap.MarginPolicies[sc] = SiteMarginPolicySnapshot{Version: polVer, Config: cfg}
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}

		var fx fxrates.RateVersion
		err = q.QueryRowContext(ctx, `
			SELECT id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
			       fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd, effective_at
			FROM cnf_fx_rate_versions
			WHERE site_code = ? AND is_delete = 0 AND effective_at <= ?
			ORDER BY effective_at DESC, version DESC LIMIT 1`+shareClause, sc, nowUTC.UTC()).Scan(
			&fx.ID, &fx.SiteCode, &fx.Currency, &fx.Version, &fx.BuyRateMicro, &fx.SellRateMicro,
			&fx.FiatPayoutFeeMinor, &fx.USDTTRC20FeeMicroUSD, &fx.USDTBEP20FeeMicroUSD, &fx.EffectiveAt,
		)
		if err == nil {
			snap.FXRates[sc] = fx
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}
	}

	for _, whID := range plan.whIDs {
		var w warehouse.Warehouse
		var enabled uint8
		err := q.QueryRowContext(ctx, `
			SELECT id, warehouse_code, warehouse_name, country_code, iana_timezone, is_enabled
			FROM bd_warehouses WHERE id = ? AND is_delete = 0`+shareClause, whID).Scan(
			&w.ID, &w.WarehouseCode, &w.WarehouseName, &w.CountryCode, &w.IANATimezone, &enabled,
		)
		if err == nil {
			w.IsEnabled = enabled == 1
			snap.Warehouses[whID] = w
		} else if !errors.Is(err, sql.ErrNoRows) {
			return CompileSnapshot{}, err
		}
		for _, sc := range plan.siteCodes {
			var mapped int
			err := q.QueryRowContext(ctx, `
				SELECT EXISTS(
					SELECT 1 FROM cnf_site_warehouses
					WHERE site_code = ? AND warehouse_id = ? AND is_enabled = 1 AND is_delete = 0
				)`+shareClause, sc, whID).Scan(&mapped)
			if err != nil {
				return CompileSnapshot{}, err
			}
			if mapped == 1 {
				snap.SiteWarehouses[siteWHKey(sc, whID)] = true
			}
		}
	}

	return snap, nil
}

func (r *MySQLRepository) LoadCompileSnapshot(ctx context.Context, _ Pack, targetListings []PackSiteListing, draft DraftPoolConfig, nowUTC time.Time) (CompileSnapshot, error) {
	sites := make([]string, 0, len(targetListings))
	for _, l := range targetListings {
		sites = append(sites, l.SiteCode)
	}
	plan := buildLockKeyPlan(draft, sites)
	return loadCompileSnapshotQ(ctx, r.db, plan, nowUTC, false)
}

func resolveTargetListings(all []PackSiteListing, requested []string) ([]PackSiteListing, error) {
	if len(all) == 0 {
		return nil, ErrNoTargetSites
	}
	if len(requested) == 0 {
		return all, nil
	}
	want := make(map[string]bool, len(requested))
	for _, sc := range requested {
		c := strings.ToUpper(strings.TrimSpace(sc))
		if c != "" {
			want[c] = true
		}
	}
	out := make([]PackSiteListing, 0, len(want))
	for _, l := range all {
		if want[l.SiteCode] {
			out = append(out, l)
			delete(want, l.SiteCode)
		}
	}
	if len(want) > 0 {
		return nil, fmt.Errorf("%w: requested site_codes have no listing configured on pack", ErrInvalidInput)
	}
	if len(out) == 0 {
		return nil, ErrNoTargetSites
	}
	return out, nil
}

// PublishOrRelistTx atomically validates & publishes/relists a pack following T0-1 Layer 3 -> Layer 4 lock order.
// If the draft's SKU/warehouse/site key set changed concurrently between pre-fetch and Layer 4 lock,
// it rolls back and retries (up to 3 attempts) rather than ever locking Layer 3 after holding Layer 4.
func (r *MySQLRepository) PublishOrRelistTx(ctx context.Context, params PublishTxParams) (PublishReceipt, error) {
	for attempt := 0; attempt < 3; attempt++ {
		// Step A: Lock-free pre-fetch to gather complete sorted Layer 3 lock keys (T0-1)
		prePack, err := r.GetPack(ctx, params.PackID)
		if err != nil {
			return PublishReceipt{}, err
		}
		if params.ExpectedRevision > 0 && prePack.Revision != params.ExpectedRevision {
			return PublishReceipt{}, ErrVersionConflict
		}
		var preDraft DraftPoolConfig
		if err := json.Unmarshal(prePack.DraftPoolJSON, &preDraft); err != nil {
			return PublishReceipt{}, fmt.Errorf("%w: invalid draft_pool_json", ErrInvalidInput)
		}
		_, preMergedListings := applyStagedPricing(prePack, prePack.Listings, preDraft)
		preTarget, err := resolveTargetListings(preMergedListings, params.TargetSiteCodes)
		if err != nil {
			return PublishReceipt{}, err
		}
		preSites := make([]string, 0, len(preTarget))
		for _, l := range preTarget {
			preSites = append(preSites, l.SiteCode)
		}
		plan := buildLockKeyPlan(preDraft, preSites)

		receipt, retryNeeded, err := r.execPublishTxOnce(ctx, params, plan)
		if retryNeeded {
			continue
		}
		if err != nil {
			return PublishReceipt{}, err
		}
		return receipt, nil
	}
	return PublishReceipt{}, ErrVersionConflict
}

func (r *MySQLRepository) execPublishTxOnce(ctx context.Context, params PublishTxParams, plan lockKeyPlan) (PublishReceipt, bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return PublishReceipt{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	// Layer 3 locks in strict ascending T0-1 order
	snap, err := loadCompileSnapshotQ(ctx, tx, plan, params.NowUTC, true)
	if err != nil {
		return PublishReceipt{}, false, err
	}

	// Layer 4 locks in strict T0-1 order: bd_packs(id) -> bd_pack_site_listings(pack_id, site_code ASC) -> bd_pool_versions(id ASC)
	lockedPack, err := scanPack(tx.QueryRowContext(ctx, `SELECT `+packSelectCols+` FROM bd_packs WHERE id = ? AND is_delete = 0 FOR UPDATE`, params.PackID))
	if err != nil {
		return PublishReceipt{}, false, err
	}
	if params.ExpectedRevision > 0 && lockedPack.Revision != params.ExpectedRevision {
		return PublishReceipt{}, false, ErrVersionConflict
	}
	lmap, err := loadListingsQ(ctx, tx, []idgen.ID{params.PackID}, true)
	if err != nil {
		return PublishReceipt{}, false, err
	}
	lockedPack.Listings = lmap[params.PackID]

	var lockedDraft DraftPoolConfig
	if err := json.Unmarshal(lockedPack.DraftPoolJSON, &lockedDraft); err != nil {
		return PublishReceipt{}, false, fmt.Errorf("%w: invalid draft_pool_json", ErrInvalidInput)
	}
	candidatePack, mergedListings := applyStagedPricing(lockedPack, lockedPack.Listings, lockedDraft)
	targetListings, err := resolveTargetListings(mergedListings, params.TargetSiteCodes)
	if err != nil {
		return PublishReceipt{}, false, err
	}
	targetSites := make([]string, 0, len(targetListings))
	for _, l := range targetListings {
		targetSites = append(targetSites, l.SiteCode)
	}
	actualPlan := buildLockKeyPlan(lockedDraft, targetSites)
	if !sameKeyPlan(plan, actualPlan) {
		// T0-1 rule: NEVER re-lock Layer 3 after acquiring Layer 4; rollback and re-plan!
		return PublishReceipt{}, true, nil
	}

	// Lock existing ACTIVE / SUPERSEDED pool versions by id ASC
	rows, err := tx.QueryContext(ctx, `
		SELECT id, status FROM bd_pool_versions
		WHERE pack_id = ? AND status IN ('ACTIVE','SUPERSEDED') AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, params.PackID)
	if err != nil {
		return PublishReceipt{}, false, err
	}
	activeVerIDs := make([]idgen.ID, 0)
	for rows.Next() {
		var vid idgen.ID
		var st string
		if err := rows.Scan(&vid, &st); err != nil {
			_ = rows.Close()
			return PublishReceipt{}, false, err
		}
		if st == string(PoolStatusActive) {
			activeVerIDs = append(activeVerIDs, vid)
		}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return PublishReceipt{}, false, err
	}
	_ = rows.Close()

	// Compile & verify 1e8 + >= 5.5% exact margin across every target site
	nextVerNo := lockedPack.LatestVersionNo + 1
	out, _, err := CompileAndProve(candidatePack, targetListings, lockedDraft, nextVerNo, snap)
	if err != nil {
		return PublishReceipt{}, false, err
	}

	nowUTC := params.NowUTC.UTC()
	graceUntil := nowUTC.Add(NormalGraceWindow)

	// Transition previously ACTIVE versions to SUPERSEDED (30s normal grace window)
	for _, oldID := range activeVerIDs {
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_pool_versions
			SET status = 'SUPERSEDED', superseded_grace_until = ?, update_by = ?
			WHERE id = ? AND status = 'ACTIVE'`, graceUntil, params.Actor, oldID); err != nil {
			return PublishReceipt{}, false, err
		}
	}

	// Insert immutable bd_pool_versions (using ceil expected cost to match margin_proof_json)
	_, err = tx.ExecContext(ctx, `
		INSERT INTO bd_pool_versions (
			id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd,
			superseded_grace_until, halt_reason, manual_resume_required, margin_proof_json, tier_summary_json,
			create_by, update_by
		) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, NULL, '', 0, ?, ?, ?, ?)`,
		params.PoolVersionID, lockedPack.ID, nextVerNo, string(lockedPack.PackMode), out.Compiled.PoolHash,
		out.Compiled.TotalWeight, out.ExpectedCostMicroUSDCeil,
		string(out.ProofJSON), string(out.TierJSON), params.Actor, params.Actor,
	)
	if err != nil {
		if isDupErr(err) {
			return PublishReceipt{}, false, ErrConflict
		}
		return PublishReceipt{}, false, err
	}

	// Insert immutable bd_pool_version_items
	for i := range out.Items {
		itemID, err := params.NextItemID()
		if err != nil {
			return PublishReceipt{}, false, err
		}
		it := &out.Items[i]
		it.ID = itemID
		it.PoolVersionID = params.PoolVersionID
		_, err = tx.ExecContext(ctx, `
			INSERT INTO bd_pool_version_items (
				id, pool_version_id, sku_id, warehouse_id, supply_source, quota_revision, tier_code,
				weight, ticket_start, ticket_end, fmv_snapshot_currency, fmv_snapshot_minor, approved_price_version,
				c_max_micro_usd, compiled_max_cash_micro_usd, compiled_max_credit_micro_usd, out_of_stock_comp_micro_usd,
				currency_caps_json, create_by, update_by
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			it.ID, it.PoolVersionID, it.SKUID, it.WarehouseID, string(it.SupplySource), it.QuotaRevision, it.TierCode,
			it.Weight, it.TicketStart, it.TicketEnd, it.FMVSnapshotCurrency, it.FMVSnapshotMinor, it.ApprovedPriceVersion,
			it.CMaxMicroUSD, it.CompiledMaxCashMicroUSD, it.CompiledMaxCreditMicroUSD, it.OutOfStockCompMicroUSD,
			string(it.CurrencyCapsJSON), params.Actor, params.Actor,
		)
		if err != nil {
			return PublishReceipt{}, false, err
		}
	}

	// Clear staged pricing fields now that CompileAndProve succeeded, and atomically persist verified prices!
	lockedDraft.StagedBasePriceMicroUSD = 0
	lockedDraft.StagedTargetMarginPermille = 0
	lockedDraft.StagedListings = nil
	cleanDraftJSON, err := json.Marshal(lockedDraft)
	if err != nil {
		return PublishReceipt{}, false, err
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_packs
		SET active_pool_version_id = ?, latest_version_no = ?, status = 'PUBLISHED',
		    base_price_micro_usd = ?, target_margin_permille = ?, draft_pool_json = ?,
		    revision = revision + 1, update_by = ?
		WHERE id = ? AND revision = ?`,
		params.PoolVersionID, nextVerNo,
		candidatePack.BasePriceMicroUSD, candidatePack.TargetMarginPermille, string(cleanDraftJSON),
		params.Actor, lockedPack.ID, lockedPack.Revision,
	); err != nil {
		return PublishReceipt{}, false, err
	}

	proofBySite := make(map[string]MarginProofSite, len(out.SiteProofs))
	for _, pr := range out.SiteProofs {
		proofBySite[pr.SiteCode] = pr
	}
	targetListingMap := make(map[string]PackSiteListing, len(targetListings))
	for _, tl := range targetListings {
		targetListingMap[tl.SiteCode] = tl
	}

	// P0-2: Persist the exact margin-verified PackPriceMinor (including FX_FROM_USD derived prices!)
	for _, sc := range targetSites {
		tl := targetListingMap[sc]
		pr := proofBySite[sc]
		pm := tl.PricingMode
		if pm == "" {
			pm = PricingModeFixedLocal
		}
		so := tl.SortOrder
		if so == 0 {
			so = 100
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO bd_pack_site_listings (
				pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order,
				published_at, unpublish_reason, is_delete, create_by, update_by
			) VALUES (?, ?, ?, ?, ?, 1, ?, ?, '', 0, ?, ?)
			ON DUPLICATE KEY UPDATE
				pricing_mode = VALUES(pricing_mode),
				currency = VALUES(currency),
				local_price_minor = VALUES(local_price_minor),
				is_published = 1,
				sort_order = VALUES(sort_order),
				published_at = VALUES(published_at),
				unpublish_reason = '',
				is_delete = 0,
				update_by = VALUES(update_by)`,
			lockedPack.ID, sc, string(pm), pr.Currency, uint64(pr.PackPriceMinor), so, nowUTC, params.Actor, params.Actor,
		); err != nil {
			return PublishReceipt{}, false, err
		}
	}
	for _, l := range lockedPack.Listings {
		if _, isTarget := targetListingMap[l.SiteCode]; !isTarget && len(params.TargetSiteCodes) > 0 && l.IsPublished {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pack_site_listings
				SET is_published = 0, unpublished_at = ?, update_by = ?
				WHERE pack_id = ? AND site_code = ?`, nowUTC, params.Actor, lockedPack.ID, l.SiteCode); err != nil {
				return PublishReceipt{}, false, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return PublishReceipt{}, false, err
	}
	updatedPack, err := r.GetPack(ctx, lockedPack.ID)
	if err != nil {
		return PublishReceipt{}, false, err
	}
	pv, err := r.GetPoolVersion(ctx, params.PoolVersionID)
	if err != nil {
		return PublishReceipt{}, false, err
	}
	return PublishReceipt{Pack: updatedPack, PoolVersion: pv}, false, nil
}

// UnpublishTx executes S2.4 EMERGENCY_HALT or GRACEFUL_OFFLINE in strict T0-1 Layer 4 lock order.
func (r *MySQLRepository) UnpublishTx(ctx context.Context, params UnpublishTxParams) (Pack, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Pack{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 4: bd_packs(id) -> bd_pack_site_listings(pack_id, site_code ASC) -> bd_pool_versions(id ASC)
	p, err := scanPack(tx.QueryRowContext(ctx, `SELECT `+packSelectCols+` FROM bd_packs WHERE id = ? AND is_delete = 0 FOR UPDATE`, params.PackID))
	if err != nil {
		return Pack{}, err
	}
	if params.ExpectedRevision > 0 && p.Revision != params.ExpectedRevision {
		return Pack{}, ErrVersionConflict
	}
	if p.LatestVersionNo == 0 || p.Status == PackStatusDraft {
		return Pack{}, fmt.Errorf("%w: cannot unpublish a DRAFT pack that has never been published", ErrConflict)
	}
	lmap, err := loadListingsQ(ctx, tx, []idgen.ID{params.PackID}, true)
	if err != nil {
		return Pack{}, err
	}
	listings := lmap[params.PackID]
	existingSites := make(map[string]bool, len(listings))
	for _, l := range listings {
		existingSites[l.SiteCode] = true
	}
	for _, sc := range params.SiteCodes {
		c := strings.ToUpper(strings.TrimSpace(sc))
		if c != "" && !existingSites[c] {
			return Pack{}, fmt.Errorf("%w: site_code %q is not listed on pack %s", ErrInvalidInput, c, p.PackCode)
		}
	}

	// Lock all ACTIVE/SUPERSEDED pool versions by id ASC
	rows, err := tx.QueryContext(ctx, `
		SELECT id, status FROM bd_pool_versions
		WHERE pack_id = ? AND status IN ('ACTIVE','SUPERSEDED') AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, params.PackID)
	if err != nil {
		return Pack{}, err
	}
	activeIDs := make([]idgen.ID, 0)
	supersededIDs := make([]idgen.ID, 0)
	for rows.Next() {
		var vid idgen.ID
		var st string
		if err := rows.Scan(&vid, &st); err != nil {
			_ = rows.Close()
			return Pack{}, err
		}
		if st == string(PoolStatusActive) {
			activeIDs = append(activeIDs, vid)
		} else {
			supersededIDs = append(supersededIDs, vid)
		}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return Pack{}, err
	}
	_ = rows.Close()

	// T0-1: consume the approval only after all layer 4 rows are locked.
	if params.RequireCoSign {
		if params.ApprovalID == nil || params.ApprovalID.IsZero() {
			return Pack{}, ErrCoSignRequired
		}
		// Atomically lock & consume the 2/2 maker-checker approval inside the same SQL transaction.
		if _, err := adminauth.ConsumeApprovalTx(
			ctx,
			tx,
			*params.ApprovalID,
			params.CoSignSiteCode,
			params.CoSignActionType,
			params.CoSignTargetDigest,
			params.AllowDevDualCoSign,
			params.NowUTC.UTC(),
			params.Actor,
		); err != nil {
			return Pack{}, ErrInvalidCoSign
		}
	}
	nowUTC := params.NowUTC.UTC()
	reqSites := make(map[string]bool, len(params.SiteCodes))
	for _, sc := range params.SiteCodes {
		c := strings.ToUpper(strings.TrimSpace(sc))
		if c != "" {
			reqSites[c] = true
		}
	}

	if params.Mode == UnpublishEmergencyHalt {
		// EMERGENCY_HALT halts the pool version itself -> take down ALL listings on this pack so zero sites serve a DISABLED_RISK pool.
		for _, l := range listings {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pack_site_listings
				SET is_published = 0, unpublished_at = ?, unpublish_reason = ?, update_by = ?
				WHERE pack_id = ? AND site_code = ?`, nowUTC, params.Reason, params.Actor, p.ID, l.SiteCode); err != nil {
				return Pack{}, err
			}
		}
		for _, vid := range activeIDs {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pool_versions
				SET status = 'DISABLED_RISK', superseded_grace_until = NULL, halt_reason = ?, manual_resume_required = 1, update_by = ?
				WHERE id = ?`, params.Reason, params.Actor, vid); err != nil {
				return Pack{}, err
			}
		}
		// Immediately revoke 30s grace window on ALL lingering SUPERSEDED versions too (T0-5)
		for _, vid := range supersededIDs {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pool_versions
				SET superseded_grace_until = NULL, halt_reason = ?, update_by = ?
				WHERE id = ?`, params.Reason, params.Actor, vid); err != nil {
				return Pack{}, err
			}
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_packs
			SET active_pool_version_id = NULL, status = 'DISABLED_RISK', revision = revision + 1, update_by = ?
			WHERE id = ?`, params.Actor, p.ID); err != nil {
			return Pack{}, err
		}
	} else {
		// GRACEFUL_OFFLINE: unpublish requested sites (or all if empty); only offline pool version when 0 published sites remain.
		remainingPublished := 0
		for _, l := range listings {
			shouldUnpublish := len(reqSites) == 0 || reqSites[l.SiteCode]
			if shouldUnpublish {
				if _, err := tx.ExecContext(ctx, `
					UPDATE bd_pack_site_listings
					SET is_published = 0, unpublished_at = ?, unpublish_reason = ?, update_by = ?
					WHERE pack_id = ? AND site_code = ?`, nowUTC, params.Reason, params.Actor, p.ID, l.SiteCode); err != nil {
					return Pack{}, err
				}
			} else if l.IsPublished {
				remainingPublished++
			}
		}
		if remainingPublished == 0 {
			for _, vid := range activeIDs {
				if _, err := tx.ExecContext(ctx, `
					UPDATE bd_pool_versions
					SET status = 'UNPUBLISHED', superseded_grace_until = NULL, halt_reason = ?, update_by = ?
					WHERE id = ?`, params.Reason, params.Actor, vid); err != nil {
					return Pack{}, err
				}
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_packs
				SET active_pool_version_id = NULL, status = 'UNPUBLISHED', revision = revision + 1, update_by = ?
				WHERE id = ?`, params.Actor, p.ID); err != nil {
				return Pack{}, err
			}
		} else {
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_packs SET revision = revision + 1, update_by = ? WHERE id = ?`, params.Actor, p.ID); err != nil {
				return Pack{}, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return Pack{}, err
	}
	return r.GetPack(ctx, p.ID)
}

func scanPoolVersion(row interface{ Scan(...any) error }) (PoolVersion, error) {
	var v PoolVersion
	var mode, status string
	var grace sql.NullTime
	var manual uint8
	var proofRaw, tierRaw []byte
	err := row.Scan(
		&v.ID, &v.PackID, &v.VersionNo, &mode, &v.PoolHash, &status, &v.TotalWeight,
		&v.ExpectedCostMicroUSD, &grace, &v.HaltReason, &manual, &proofRaw, &tierRaw,
		&v.CreateBy, &v.UpdateBy, &v.CreatedAt, &v.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PoolVersion{}, ErrNotFound
		}
		return PoolVersion{}, err
	}
	v.PackMode = PackMode(mode)
	v.Status = PoolStatus(status)
	v.ManualResumeRequired = manual == 1
	v.MarginProofJSON = json.RawMessage(proofRaw)
	v.TierSummaryJSON = json.RawMessage(tierRaw)
	if grace.Valid {
		t := grace.Time.UTC()
		v.SupersededGraceUntil = &t
	}
	return v, nil
}

const poolVerSelectCols = `
	id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd,
	superseded_grace_until, halt_reason, manual_resume_required, margin_proof_json, tier_summary_json,
	create_by, update_by, created_at, updated_at`

func (r *MySQLRepository) loadPoolVersionItems(ctx context.Context, versionID idgen.ID) ([]PoolVersionItem, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT i.id, i.pool_version_id, i.sku_id, i.warehouse_id, i.supply_source, i.quota_revision, i.tier_code,
		       i.weight, i.ticket_start, i.ticket_end, i.fmv_snapshot_currency, i.fmv_snapshot_minor,
		       i.approved_price_version, i.c_max_micro_usd, i.compiled_max_cash_micro_usd,
		       i.compiled_max_credit_micro_usd, i.out_of_stock_comp_micro_usd, i.currency_caps_json,
		       s.sku_code, s.display_name
		FROM bd_pool_version_items i
		INNER JOIN bd_skus s ON s.id = i.sku_id
		WHERE i.pool_version_id = ? AND i.is_delete = 0
		ORDER BY i.ticket_start ASC`, versionID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PoolVersionItem, 0)
	for rows.Next() {
		var it PoolVersionItem
		var src string
		var caps []byte
		if err := rows.Scan(
			&it.ID, &it.PoolVersionID, &it.SKUID, &it.WarehouseID, &src, &it.QuotaRevision, &it.TierCode,
			&it.Weight, &it.TicketStart, &it.TicketEnd, &it.FMVSnapshotCurrency, &it.FMVSnapshotMinor,
			&it.ApprovedPriceVersion, &it.CMaxMicroUSD, &it.CompiledMaxCashMicroUSD,
			&it.CompiledMaxCreditMicroUSD, &it.OutOfStockCompMicroUSD, &caps,
			&it.SKUCode, &it.SKUDisplayName,
		); err != nil {
			return nil, err
		}
		it.SupplySource = warehouse.SupplySource(src)
		it.CurrencyCapsJSON = json.RawMessage(caps)
		out = append(out, it)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) ListPoolVersions(ctx context.Context, packID idgen.ID) ([]PoolVersion, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+poolVerSelectCols+` FROM bd_pool_versions WHERE pack_id = ? AND is_delete = 0 ORDER BY version_no DESC`,
		packID,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PoolVersion, 0)
	for rows.Next() {
		v, err := scanPoolVersion(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) GetPoolVersion(ctx context.Context, versionID idgen.ID) (PoolVersion, error) {
	v, err := scanPoolVersion(r.db.QueryRowContext(ctx,
		`SELECT `+poolVerSelectCols+` FROM bd_pool_versions WHERE id = ? AND is_delete = 0`, versionID))
	if err != nil {
		return PoolVersion{}, err
	}
	items, err := r.loadPoolVersionItems(ctx, v.ID)
	if err != nil {
		return PoolVersion{}, err
	}
	v.Items = items
	return v, nil
}

func (r *MySQLRepository) ValidateDrawVersion(ctx context.Context, packID idgen.ID, siteCode string, expectedVersionNo uint32, nowUTC time.Time) (PoolVersion, error) {
	var packStatus string
	var isPub uint8
	err := r.db.QueryRowContext(ctx, `
		SELECT p.status, l.is_published
		FROM bd_packs p
		INNER JOIN bd_pack_site_listings l ON l.pack_id = p.id AND l.site_code = ? AND l.is_delete = 0
		WHERE p.id = ? AND p.is_delete = 0`, strings.ToUpper(strings.TrimSpace(siteCode)), packID).Scan(&packStatus, &isPub)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PoolVersion{}, ErrNotFound
		}
		return PoolVersion{}, err
	}
	if packStatus != string(PackStatusPublished) || isPub != 1 {
		return PoolVersion{}, ErrPoolHalted
	}
	v, err := scanPoolVersion(r.db.QueryRowContext(ctx,
		`SELECT `+poolVerSelectCols+` FROM bd_pool_versions WHERE pack_id = ? AND version_no = ? AND is_delete = 0`,
		packID, expectedVersionNo))
	if err != nil {
		return PoolVersion{}, err
	}
	switch v.Status {
	case PoolStatusActive:
		return v, nil
	case PoolStatusSuperseded:
		if v.SupersededGraceUntil != nil && v.SupersededGraceUntil.After(nowUTC.UTC()) {
			return v, nil
		}
		return PoolVersion{}, ErrPoolHalted
	default:
		return PoolVersion{}, ErrPoolHalted
	}
}

// ListPublishedPacksForSite uses small-table bd_pack_site_listings to drive bd_packs & active bd_pool_versions.
func (r *MySQLRepository) ListPublishedPacksForSite(ctx context.Context, siteCode, ipCode string) ([]PublicPackRow, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	ip := strings.ToUpper(strings.TrimSpace(ipCode))

	// Step 1: Small-table scan on bd_pack_site_listings(site_code, is_published, is_delete, sort_order, pack_id)
	lRows, err := r.db.QueryContext(ctx, `
		SELECT pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order,
		       published_at, unpublished_at, unpublish_reason, update_by, updated_at
		FROM bd_pack_site_listings
		WHERE site_code = ? AND is_published = 1 AND is_delete = 0
		ORDER BY sort_order ASC, pack_id ASC`, sc)
	if err != nil {
		return nil, err
	}
	defer func() { _ = lRows.Close() }()
	listings := make([]PackSiteListing, 0)
	packIDs := make([]idgen.ID, 0)
	for lRows.Next() {
		l, err := scanListing(lRows)
		if err != nil {
			return nil, err
		}
		listings = append(listings, l)
		packIDs = append(packIDs, l.PackID)
	}
	if err := lRows.Err(); err != nil || len(packIDs) == 0 {
		return []PublicPackRow{}, err
	}

	// Step 2: Batch IN lookup on bd_packs
	ph := make([]string, len(packIDs))
	args := make([]any, len(packIDs))
	for i, id := range packIDs {
		ph[i] = "?"
		args[i] = id
	}
	packSQL := `SELECT ` + packSelectCols + ` FROM bd_packs WHERE is_delete = 0 AND status = 'PUBLISHED' AND active_pool_version_id IS NOT NULL AND id IN (` + strings.Join(ph, ",") + `)`
	if ip != "" {
		packSQL += ` AND ip_code = ?`
		args = append(args, ip)
	}
	pRows, err := r.db.QueryContext(ctx, packSQL, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = pRows.Close() }()
	packMap := make(map[idgen.ID]Pack, len(packIDs))
	verIDs := make([]idgen.ID, 0, len(packIDs))
	for pRows.Next() {
		p, err := scanPack(pRows)
		if err != nil {
			return nil, err
		}
		packMap[p.ID] = p
		if p.ActivePoolVersionID != nil {
			verIDs = append(verIDs, *p.ActivePoolVersionID)
		}
	}
	if err := pRows.Err(); err != nil || len(verIDs) == 0 {
		return []PublicPackRow{}, err
	}

	// Step 3: Batch IN lookup on active bd_pool_versions
	vph := make([]string, len(verIDs))
	vargs := make([]any, len(verIDs))
	for i, id := range verIDs {
		vph[i] = "?"
		vargs[i] = id
	}
	vRows, err := r.db.QueryContext(ctx,
		`SELECT `+poolVerSelectCols+` FROM bd_pool_versions WHERE is_delete = 0 AND status = 'ACTIVE' AND id IN (`+strings.Join(vph, ",")+`)`,
		vargs...,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = vRows.Close() }()
	verMap := make(map[idgen.ID]PoolVersion, len(verIDs))
	for vRows.Next() {
		v, err := scanPoolVersion(vRows)
		if err != nil {
			return nil, err
		}
		verMap[v.ID] = v
	}
	if err := vRows.Err(); err != nil {
		return nil, err
	}

	out := make([]PublicPackRow, 0, len(listings))
	for _, l := range listings {
		p, ok := packMap[l.PackID]
		if !ok || p.ActivePoolVersionID == nil {
			continue
		}
		v, ok := verMap[*p.ActivePoolVersionID]
		if !ok {
			continue
		}
		out = append(out, PublicPackRow{Pack: p, Listing: l, PoolVersion: v})
	}
	return out, nil
}

func (r *MySQLRepository) GetPublishedPackForSite(ctx context.Context, siteCode string, packID idgen.ID) (PublicPackRow, PoolVersion, error) {
	sc := strings.ToUpper(strings.TrimSpace(siteCode))
	l, err := scanListing(r.db.QueryRowContext(ctx, `
		SELECT pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order,
		       published_at, unpublished_at, unpublish_reason, update_by, updated_at
		FROM bd_pack_site_listings
		WHERE pack_id = ? AND site_code = ? AND is_published = 1 AND is_delete = 0`, packID, sc))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PublicPackRow{}, PoolVersion{}, ErrNotFound
		}
		return PublicPackRow{}, PoolVersion{}, err
	}
	p, err := scanPack(r.db.QueryRowContext(ctx, `
		SELECT `+packSelectCols+` FROM bd_packs
		WHERE id = ? AND is_delete = 0 AND status = 'PUBLISHED' AND active_pool_version_id IS NOT NULL`, packID))
	if err != nil {
		return PublicPackRow{}, PoolVersion{}, err
	}
	v, err := r.GetPoolVersion(ctx, *p.ActivePoolVersionID)
	if err != nil || v.Status != PoolStatusActive {
		return PublicPackRow{}, PoolVersion{}, ErrNotFound
	}
	return PublicPackRow{Pack: p, Listing: l, PoolVersion: v}, v, nil
}

func (r *MySQLRepository) IncrementDrawCountForTest(ctx context.Context, packID idgen.ID, delta uint64) error {
	_, err := r.db.ExecContext(ctx, `UPDATE bd_packs SET draw_count = draw_count + ? WHERE id = ?`, delta, packID)
	return err
}

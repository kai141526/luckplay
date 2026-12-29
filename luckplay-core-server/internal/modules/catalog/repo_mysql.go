package catalog

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func isDuplicateErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

func (r *MySQLRepository) InsertMedia(ctx context.Context, m PublicMedia) error {
	meta := m.MetaJSON
	if len(meta) == 0 {
		meta = json.RawMessage(`{}`)
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO bd_public_media
		(id, owner_site_code, media_type, biz_tag, source_type, is_manual_priority, storage_key, mime_type, byte_size, sha256, meta_json, status, expires_at, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		m.ID, m.OwnerSiteCode, string(m.MediaType), m.BizTag, string(m.SourceType), boolToTiny(m.IsManualPriority),
		m.StorageKey, m.MimeType, m.ByteSize, m.SHA256, string(meta), string(m.Status), m.ExpiresAt, m.CreateBy, m.CreateBy,
	)
	if isDuplicateErr(err) {
		return ErrConflict
	}
	return err
}

func scanMediaRow(row interface{ Scan(...any) error }) (PublicMedia, error) {
	var m PublicMedia
	var mediaType, sourceType, status string
	var isManual uint8
	var metaRaw []byte
	var expiresAt sql.NullTime
	err := row.Scan(
		&m.ID, &m.OwnerSiteCode, &mediaType, &m.BizTag, &sourceType, &isManual,
		&m.StorageKey, &m.MimeType, &m.ByteSize, &m.SHA256, &metaRaw, &status,
		&expiresAt, &m.CreateBy, &m.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PublicMedia{}, ErrNotFound
		}
		return PublicMedia{}, err
	}
	m.MediaType = mediastore.MediaType(mediaType)
	m.SourceType = MediaSourceType(sourceType)
	m.IsManualPriority = isManual == 1
	m.Status = MediaStatus(status)
	m.MetaJSON = json.RawMessage(metaRaw)
	if expiresAt.Valid {
		t := expiresAt.Time.UTC()
		m.ExpiresAt = &t
	}
	return m, nil
}

const mediaSelectCols = `id, owner_site_code, media_type, biz_tag, source_type, is_manual_priority, storage_key, mime_type, byte_size, sha256, meta_json, status, expires_at, create_by, created_at`

func (r *MySQLRepository) GetMediaByID(ctx context.Context, id idgen.ID) (PublicMedia, error) {
	row := r.db.QueryRowContext(ctx, `SELECT `+mediaSelectCols+` FROM bd_public_media WHERE id = ? AND is_delete = 0`, id)
	return scanMediaRow(row)
}

func (r *MySQLRepository) GetMediaByKey(ctx context.Context, storageKey string) (PublicMedia, error) {
	row := r.db.QueryRowContext(ctx, `SELECT `+mediaSelectCols+` FROM bd_public_media WHERE storage_key = ? AND is_delete = 0`, storageKey)
	return scanMediaRow(row)
}

func (r *MySQLRepository) PromoteMediaKey(ctx context.Context, id idgen.ID, newStorageKey string, actor string) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE bd_public_media
		SET storage_key = ?, status = 'ACTIVE', expires_at = NULL, update_by = ?
		WHERE id = ? AND is_delete = 0 AND status IN ('PENDING', 'ACTIVE')`,
		newStorageKey, actor, id,
	)
	if err != nil {
		if isDuplicateErr(err) {
			return ErrConflict
		}
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *MySQLRepository) ListExpiredPendingMedia(ctx context.Context, now time.Time, limit int) ([]PublicMedia, error) {
	if limit <= 0 || limit > 500 {
		limit = 500
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT `+mediaSelectCols+`
		FROM bd_public_media
		WHERE status = 'PENDING' AND expires_at IS NOT NULL AND expires_at <= ? AND is_delete = 0
		ORDER BY id ASC
		LIMIT ?`,
		now.UTC(), limit,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PublicMedia, 0)
	for rows.Next() {
		m, err := scanMediaRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) HardDeletePendingMedia(ctx context.Context, id idgen.ID) (bool, error) {
	res, err := r.db.ExecContext(ctx, `DELETE FROM bd_public_media WHERE id = ? AND status = 'PENDING'`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// AcquireGCLock tries to acquire a MySQL advisory lock so multi-instance GC workers never race.
func (r *MySQLRepository) AcquireGCLock(ctx context.Context) (func(), bool, error) {
	conn, err := r.db.Conn(ctx)
	if err != nil {
		return nil, false, err
	}
	var got sql.NullInt64
	if err := conn.QueryRowContext(ctx, `SELECT GET_LOCK('luckplay:job:media_gc', 0)`).Scan(&got); err != nil {
		_ = conn.Close()
		return nil, false, err
	}
	if !got.Valid || got.Int64 != 1 {
		_ = conn.Close()
		return nil, false, nil
	}
	release := func() {
		relCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = conn.ExecContext(relCtx, `SELECT RELEASE_LOCK('luckplay:job:media_gc')`)
		_ = conn.Close()
	}
	return release, true, nil
}

func (r *MySQLRepository) ListIPs(ctx context.Context, onlyActive bool) ([]CatalogIP, error) {
	q := `SELECT id, ip_code, name_en, name_i18n, icon_url, default_back_image_url, sort_order, is_active, create_by, update_by, created_at, updated_at
		  FROM cnf_catalog_ips WHERE is_delete = 0`
	if onlyActive {
		q += ` AND is_active = 1`
	}
	q += ` ORDER BY sort_order ASC, id ASC`
	rows, err := r.db.QueryContext(ctx, q)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]CatalogIP, 0)
	for rows.Next() {
		var ip CatalogIP
		var nameI18n []byte
		var active uint8
		if err := rows.Scan(&ip.ID, &ip.IPCode, &ip.NameEN, &nameI18n, &ip.IconKey, &ip.DefaultBackImageKey, &ip.SortOrder, &active, &ip.CreateBy, &ip.UpdateBy, &ip.CreatedAt, &ip.UpdatedAt); err != nil {
			return nil, err
		}
		ip.NameI18n = json.RawMessage(nameI18n)
		ip.IsActive = active == 1
		out = append(out, ip)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) GetIPByID(ctx context.Context, id idgen.ID) (CatalogIP, error) {
	var ip CatalogIP
	var nameI18n []byte
	var active uint8
	err := r.db.QueryRowContext(ctx, `
		SELECT id, ip_code, name_en, name_i18n, icon_url, default_back_image_url, sort_order, is_active, create_by, update_by, created_at, updated_at
		FROM cnf_catalog_ips WHERE id = ? AND is_delete = 0`, id).
		Scan(&ip.ID, &ip.IPCode, &ip.NameEN, &nameI18n, &ip.IconKey, &ip.DefaultBackImageKey, &ip.SortOrder, &active, &ip.CreateBy, &ip.UpdateBy, &ip.CreatedAt, &ip.UpdatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CatalogIP{}, ErrNotFound
		}
		return CatalogIP{}, err
	}
	ip.NameI18n = json.RawMessage(nameI18n)
	ip.IsActive = active == 1
	return ip, nil
}

func (r *MySQLRepository) GetIPByCode(ctx context.Context, ipCode string) (CatalogIP, error) {
	var ip CatalogIP
	var nameI18n []byte
	var active uint8
	err := r.db.QueryRowContext(ctx, `
		SELECT id, ip_code, name_en, name_i18n, icon_url, default_back_image_url, sort_order, is_active, create_by, update_by, created_at, updated_at
		FROM cnf_catalog_ips WHERE ip_code = ? AND is_delete = 0`, strings.ToUpper(strings.TrimSpace(ipCode))).
		Scan(&ip.ID, &ip.IPCode, &ip.NameEN, &nameI18n, &ip.IconKey, &ip.DefaultBackImageKey, &ip.SortOrder, &active, &ip.CreateBy, &ip.UpdateBy, &ip.CreatedAt, &ip.UpdatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CatalogIP{}, ErrNotFound
		}
		return CatalogIP{}, err
	}
	ip.NameI18n = json.RawMessage(nameI18n)
	ip.IsActive = active == 1
	return ip, nil
}

func (r *MySQLRepository) CreateIP(ctx context.Context, ip CatalogIP) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, icon_url, default_back_image_url, sort_order, is_active, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		ip.ID, ip.IPCode, ip.NameEN, string(ip.NameI18n), ip.IconKey, ip.DefaultBackImageKey, ip.SortOrder, boolToTiny(ip.IsActive), ip.CreateBy, ip.UpdateBy,
	)
	if isDuplicateErr(err) {
		return ErrConflict
	}
	return err
}

func (r *MySQLRepository) UpdateIP(ctx context.Context, ip CatalogIP) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE cnf_catalog_ips
		SET name_en = ?, name_i18n = ?, icon_url = ?, default_back_image_url = ?, sort_order = ?, is_active = ?, update_by = ?
		WHERE id = ? AND is_delete = 0`,
		ip.NameEN, string(ip.NameI18n), ip.IconKey, ip.DefaultBackImageKey, ip.SortOrder, boolToTiny(ip.IsActive), ip.UpdateBy, ip.ID,
	)
	if err != nil {
		if isDuplicateErr(err) {
			return ErrConflict
		}
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

const skuSelectCols = `
	id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, print_lang,
	display_name, display_name_i18n, front_image_url, back_image_url, card_render_mode,
	set_code, card_no, grade_entity, grade_score, grade_label,
	pricing_mode, base_fmv_micro_usd, shipping_billing_mode, slot_units, disabled_for_gacha,
	attributes_json, revision, create_by, update_by, created_at, updated_at`

const skuSelectColsS = `
	s.id, s.sku_code, s.public_id, s.owner_site_code, s.ip_id, s.ip_code, s.sku_type, s.delivery_mode, s.print_lang,
	s.display_name, s.display_name_i18n, s.front_image_url, s.back_image_url, s.card_render_mode,
	s.set_code, s.card_no, s.grade_entity, s.grade_score, s.grade_label,
	s.pricing_mode, s.base_fmv_micro_usd, s.shipping_billing_mode, s.slot_units, s.disabled_for_gacha,
	s.attributes_json, s.revision, s.create_by, s.update_by, s.created_at, s.updated_at`

func scanSKURow(row interface{ Scan(...any) error }) (SKU, error) {
	var s SKU
	var skuType, delMode, renderMode, pricingMode, shipMode string
	var nameI18n, attrs []byte
	var setCode, cardNo, gradeEntity, gradeLabel sql.NullString
	var gradeScore sql.NullInt64
	var disabled uint8
	err := row.Scan(
		&s.ID, &s.SKUCode, &s.PublicID, &s.OwnerSiteCode, &s.IPID, &s.IPCode,
		&skuType, &delMode, &s.PrintLang, &s.DisplayName, &nameI18n,
		&s.FrontImageKey, &s.BackImageKey, &renderMode,
		&setCode, &cardNo, &gradeEntity, &gradeScore, &gradeLabel,
		&pricingMode, &s.BaseFMVMicroUSD, &shipMode, &s.SlotUnits, &disabled,
		&attrs, &s.Revision, &s.CreateBy, &s.UpdateBy, &s.CreatedAt, &s.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return SKU{}, ErrNotFound
		}
		return SKU{}, err
	}
	s.SKUType = SKUType(skuType)
	s.DeliveryMode = DeliveryMode(delMode)
	s.CardRenderMode = CardRenderMode(renderMode)
	s.PricingMode = PricingMode(pricingMode)
	s.ShippingBillingMode = ShippingBillingMode(shipMode)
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
	return s, nil
}

func (r *MySQLRepository) CreateSKU(ctx context.Context, s SKU) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO bd_skus (
			id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, print_lang,
			display_name, display_name_i18n, front_image_url, back_image_url, card_render_mode,
			set_code, card_no, grade_entity, grade_score, grade_label,
			pricing_mode, base_fmv_micro_usd, shipping_billing_mode, slot_units, disabled_for_gacha,
			attributes_json, revision, create_by, update_by
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
		s.ID, s.SKUCode, s.PublicID, s.OwnerSiteCode, s.IPID, s.IPCode, string(s.SKUType), string(s.DeliveryMode), s.PrintLang,
		s.DisplayName, string(s.DisplayNameI18n), s.FrontImageKey, s.BackImageKey, string(s.CardRenderMode),
		s.SetCode, s.CardNo, s.GradeEntity, s.GradeScore, s.GradeLabel,
		string(s.PricingMode), s.BaseFMVMicroUSD, string(s.ShippingBillingMode), s.SlotUnits, boolToTiny(s.DisabledForGacha),
		string(s.AttributesJSON), s.CreateBy, s.UpdateBy,
	)
	if isDuplicateErr(err) {
		return ErrConflict
	}
	return err
}

func (r *MySQLRepository) UpdateSKU(ctx context.Context, s SKU, expectedRevision uint32) error {
	res, err := r.db.ExecContext(ctx, `
		UPDATE bd_skus
		SET sku_code = ?, ip_id = ?, ip_code = ?, sku_type = ?, delivery_mode = ?, print_lang = ?,
		    display_name = ?, display_name_i18n = ?, front_image_url = ?, back_image_url = ?, card_render_mode = ?,
		    set_code = ?, card_no = ?, grade_entity = ?, grade_score = ?, grade_label = ?,
		    pricing_mode = ?, base_fmv_micro_usd = ?, shipping_billing_mode = ?, slot_units = ?, disabled_for_gacha = ?,
		    attributes_json = ?, revision = revision + 1, update_by = ?
		WHERE id = ? AND is_delete = 0 AND revision = ?`,
		s.SKUCode, s.IPID, s.IPCode, string(s.SKUType), string(s.DeliveryMode), s.PrintLang,
		s.DisplayName, string(s.DisplayNameI18n), s.FrontImageKey, s.BackImageKey, string(s.CardRenderMode),
		s.SetCode, s.CardNo, s.GradeEntity, s.GradeScore, s.GradeLabel,
		string(s.PricingMode), s.BaseFMVMicroUSD, string(s.ShippingBillingMode), s.SlotUnits, boolToTiny(s.DisabledForGacha),
		string(s.AttributesJSON), s.UpdateBy, s.ID, expectedRevision,
	)
	if err != nil {
		if isDuplicateErr(err) {
			return ErrConflict
		}
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		if _, gErr := r.GetSKUByID(ctx, s.ID); errors.Is(gErr, ErrNotFound) {
			return ErrNotFound
		}
		return ErrVersionConflict
	}
	return nil
}

func (r *MySQLRepository) GetSKUByID(ctx context.Context, id idgen.ID) (SKU, error) {
	row := r.db.QueryRowContext(ctx, `SELECT `+skuSelectCols+` FROM bd_skus WHERE id = ? AND is_delete = 0`, id)
	return scanSKURow(row)
}

func (r *MySQLRepository) GetSKUsByIDs(ctx context.Context, ids []idgen.ID) ([]SKU, error) {
	if len(ids) == 0 {
		return []SKU{}, nil
	}
	placeholders := make([]string, len(ids))
	args := make([]any, len(ids))
	for i, id := range ids {
		placeholders[i] = "?"
		args[i] = id
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+skuSelectCols+` FROM bd_skus WHERE is_delete = 0 AND id IN (`+strings.Join(placeholders, ",")+`) ORDER BY id ASC`,
		args...,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]SKU, 0, len(ids))
	for rows.Next() {
		s, err := scanSKURow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// Load only IDs that could pass the catalog gates. Supply is evaluated by the warehouse module.
func (r *MySQLRepository) ListPickerCandidates(ctx context.Context, f SKUPagedFilter) ([]idgen.ID, error) {
	query := `SELECT s.id FROM bd_skus s JOIN bd_sku_site_prices p ON p.sku_id=s.id
 WHERE s.is_delete=0 AND s.disabled_for_gacha=0 AND TRIM(s.front_image_url)<>''
 AND (s.owner_site_code=? OR s.owner_site_code='GLOBAL')
 AND p.site_code=? AND p.is_delete=0 AND p.pricing_status='APPROVED' AND p.valid_until>?`
	args := []any{f.SiteCode, f.SiteCode, f.NowUTC}
	if f.IPCode != "" {
		query += " AND s.ip_code=?"
		args = append(args, f.IPCode)
	}
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []idgen.ID
	for rows.Next() {
		var id idgen.ID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *MySQLRepository) ListSKUsPaged(ctx context.Context, f SKUPagedFilter) ([]SKU, int64, error) {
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

	var joinSQL string
	var joinArgs []any
	if f.SiteCode != "" {
		joinSQL = ` LEFT JOIN bd_sku_site_prices p ON p.sku_id = s.id AND p.site_code = ? AND p.is_delete = 0`
		joinArgs = append(joinArgs, f.SiteCode)
	}

	var where []string
	var whereArgs []any
	where = append(where, "s.is_delete = 0")
	if f.SiteCode != "" {
		where = append(where, "(s.owner_site_code = ? OR s.owner_site_code = 'GLOBAL')")
		whereArgs = append(whereArgs, f.SiteCode)
	}
	if f.IPCode != "" {
		where = append(where, "s.ip_code = ?")
		whereArgs = append(whereArgs, f.IPCode)
	}
	if f.SKUType != "" {
		where = append(where, "s.sku_type = ?")
		whereArgs = append(whereArgs, string(f.SKUType))
	}
	if kw := strings.TrimSpace(f.Keyword); kw != "" {
		like := "%" + kw + "%"
		where = append(where, "(s.sku_code LIKE ? OR s.display_name LIKE ? OR COALESCE(s.set_code, '') LIKE ? OR COALESCE(s.card_no, '') LIKE ?)")
		whereArgs = append(whereArgs, like, like, like, like)
	}
	switch strings.ToLower(strings.TrimSpace(f.IsGraded)) {
	case "true", "graded", "1":
		where = append(where, "s.grade_entity IS NOT NULL")
		if f.GradeEntity != "" {
			where = append(where, "s.grade_entity = ?")
			whereArgs = append(whereArgs, f.GradeEntity)
		}
	case "false", "raw", "0":
		where = append(where, "s.grade_entity IS NULL")
	default:
		if f.GradeEntity != "" {
			where = append(where, "s.grade_entity = ?")
			whereArgs = append(whereArgs, f.GradeEntity)
		}
	}
	if f.FMVMinMinor != nil || f.FMVMaxMinor != nil {
		if f.SiteCode == "" {
			return []SKU{}, 0, nil
		}
		where = append(where, "p.pricing_status = 'APPROVED' AND p.valid_until > ?")
		whereArgs = append(whereArgs, nowUTC)
		if f.FMVMinMinor != nil {
			where = append(where, "p.approved_fmv_minor >= ?")
			whereArgs = append(whereArgs, *f.FMVMinMinor)
		}
		if f.FMVMaxMinor != nil {
			where = append(where, "p.approved_fmv_minor <= ?")
			whereArgs = append(whereArgs, *f.FMVMaxMinor)
		}
	}

	if f.readyIDs != nil {
		if len(f.readyIDs) == 0 {
			if f.Eligibility == "eligible" {
				return []SKU{}, 0, nil
			}
		} else {
			op := " IN "
			if f.Eligibility == "ineligible" {
				op = " NOT IN "
			}
			where = append(where, "s.id"+op+"("+strings.Repeat("?,", len(f.readyIDs)-1)+"?)")
			for id := range f.readyIDs {
				whereArgs = append(whereArgs, id)
			}
		}
	}
	whereClause := strings.Join(where, " AND ")
	baseArgs := make([]any, 0, len(joinArgs)+len(whereArgs))
	baseArgs = append(baseArgs, joinArgs...)
	baseArgs = append(baseArgs, whereArgs...)

	var total int64
	countSQL := `SELECT COUNT(*) FROM bd_skus s` + joinSQL + ` WHERE ` + whereClause
	if err := r.db.QueryRowContext(ctx, countSQL, baseArgs...).Scan(&total); err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []SKU{}, 0, nil
	}

	offset := (page - 1) * pageSize
	dataArgs := append(append([]any(nil), baseArgs...), pageSize, offset)
	dataSQL := `SELECT ` + skuSelectColsS + ` FROM bd_skus s` + joinSQL + ` WHERE ` + whereClause + ` ORDER BY s.id DESC LIMIT ? OFFSET ?`
	rows, err := r.db.QueryContext(ctx, dataSQL, dataArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]SKU, 0, pageSize)
	for rows.Next() {
		s, err := scanSKURow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, s)
	}
	return out, total, rows.Err()
}

func (r *MySQLRepository) ListSKUs(ctx context.Context, f SKUFilter) ([]SKU, idgen.ID, error) {
	limit := f.Limit
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	var where []string
	var args []any
	where = append(where, "is_delete = 0")
	if f.OwnerSiteCode != "" {
		where = append(where, "owner_site_code = ?")
		args = append(args, f.OwnerSiteCode)
	}
	if f.IPCode != "" {
		where = append(where, "ip_code = ?")
		args = append(args, f.IPCode)
	}
	if f.SKUType != "" {
		where = append(where, "sku_type = ?")
		args = append(args, string(f.SKUType))
	}
	if f.GradeEntity != "" {
		where = append(where, "grade_entity = ?")
		args = append(args, f.GradeEntity)
	}
	if f.GradeScore != nil {
		where = append(where, "grade_score = ?")
		args = append(args, *f.GradeScore)
	}
	if f.GradeLabel != "" {
		where = append(where, "grade_label = ?")
		args = append(args, f.GradeLabel)
	}
	if f.SetCode != "" {
		where = append(where, "set_code = ?")
		args = append(args, f.SetCode)
	}
	if f.CardNo != "" {
		where = append(where, "card_no = ?")
		args = append(args, f.CardNo)
	}
	if kw := strings.TrimSpace(f.Keyword); kw != "" {
		like := "%" + kw + "%"
		where = append(where, "(sku_code LIKE ? OR display_name LIKE ?)")
		args = append(args, like, like)
	}
	if f.CursorID > 0 {
		where = append(where, "id < ?")
		args = append(args, f.CursorID)
	}

	query := `SELECT ` + skuSelectCols + ` FROM bd_skus WHERE ` + strings.Join(where, " AND ") + ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit+1)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]SKU, 0, limit)
	for rows.Next() {
		s, err := scanSKURow(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	var nextCursor idgen.ID
	if len(out) > limit {
		nextCursor = out[limit-1].ID
		out = out[:limit]
	}
	return out, nextCursor, nil
}

func (r *MySQLRepository) FindDuplicateSKUs(ctx context.Context, f DuplicateCheckFilter) ([]SKU, error) {
	var where []string
	var args []any
	where = append(where, "is_delete = 0")
	if f.OwnerSiteCode != "" {
		where = append(where, "owner_site_code = ?")
		args = append(args, f.OwnerSiteCode)
	}
	if f.IPCode != "" {
		where = append(where, "ip_code = ?")
		args = append(args, f.IPCode)
	}
	if f.SKUType != "" {
		where = append(where, "sku_type = ?")
		args = append(args, string(f.SKUType))
	}
	if f.SetCode != "" {
		where = append(where, "set_code = ?")
		args = append(args, f.SetCode)
	}
	if f.CardNo != "" {
		where = append(where, "card_no = ?")
		args = append(args, f.CardNo)
	}
	if f.GradeEntity != "" {
		where = append(where, "grade_entity = ?")
		args = append(args, f.GradeEntity)
	}
	if f.GradeScore != nil {
		where = append(where, "grade_score = ?")
		args = append(args, *f.GradeScore)
	}
	if f.GradeLabel != "" {
		where = append(where, "grade_label = ?")
		args = append(args, f.GradeLabel)
	}
	if f.ExcludeID > 0 {
		where = append(where, "id <> ?")
		args = append(args, f.ExcludeID)
	}
	query := `SELECT ` + skuSelectCols + ` FROM bd_skus WHERE ` + strings.Join(where, " AND ") + ` ORDER BY id DESC LIMIT 10`
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]SKU, 0)
	for rows.Next() {
		s, err := scanSKURow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) UpsertSKUSitePrice(ctx context.Context, p SKUSitePrice, actor string) (SKUSitePrice, error) {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO bd_sku_site_prices
		(sku_id, site_code, currency, approved_fmv_minor, approved_fmv_micro_usd, pricing_status, valid_until, valuation_version, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
		ON DUPLICATE KEY UPDATE
			currency = VALUES(currency),
			approved_fmv_minor = VALUES(approved_fmv_minor),
			approved_fmv_micro_usd = VALUES(approved_fmv_micro_usd),
			pricing_status = VALUES(pricing_status),
			valid_until = VALUES(valid_until),
			valuation_version = valuation_version + 1,
			is_delete = 0,
			update_by = VALUES(update_by)`,
		p.SKUID, p.SiteCode, p.Currency, p.ApprovedFMVMinor, p.ApprovedFMVMicroUSD, string(p.PricingStatus), p.ValidUntil.UTC(), actor, actor,
	)
	if err != nil {
		return SKUSitePrice{}, err
	}
	var out SKUSitePrice
	var st string
	err = r.db.QueryRowContext(ctx, `
		SELECT sku_id, site_code, currency, approved_fmv_minor, approved_fmv_micro_usd, pricing_status, valid_until, valuation_version, update_by, updated_at
		FROM bd_sku_site_prices
		WHERE sku_id = ? AND site_code = ? AND is_delete = 0`, p.SKUID, p.SiteCode).
		Scan(&out.SKUID, &out.SiteCode, &out.Currency, &out.ApprovedFMVMinor, &out.ApprovedFMVMicroUSD, &st, &out.ValidUntil, &out.ValuationVersion, &out.UpdateBy, &out.UpdatedAt)
	if err != nil {
		return SKUSitePrice{}, err
	}
	out.PricingStatus = PricingStatus(st)
	return out, nil
}

func (r *MySQLRepository) GetSKUSitePricesBatch(ctx context.Context, siteCode string, skuIDs []idgen.ID) (map[idgen.ID]SKUSitePrice, error) {
	out := make(map[idgen.ID]SKUSitePrice, len(skuIDs))
	if len(skuIDs) == 0 || siteCode == "" {
		return out, nil
	}
	placeholders := make([]string, len(skuIDs))
	args := make([]any, 0, len(skuIDs)+1)
	args = append(args, siteCode)
	for i, id := range skuIDs {
		placeholders[i] = "?"
		args = append(args, id)
	}
	query := `
		SELECT sku_id, site_code, currency, approved_fmv_minor, approved_fmv_micro_usd, pricing_status, valid_until, valuation_version, update_by, updated_at
		FROM bd_sku_site_prices
		WHERE site_code = ? AND is_delete = 0 AND sku_id IN (` + strings.Join(placeholders, ",") + `)`
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var p SKUSitePrice
		var st string
		if err := rows.Scan(&p.SKUID, &p.SiteCode, &p.Currency, &p.ApprovedFMVMinor, &p.ApprovedFMVMicroUSD, &st, &p.ValidUntil, &p.ValuationVersion, &p.UpdateBy, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.PricingStatus = PricingStatus(st)
		out[p.SKUID] = p
	}
	return out, rows.Err()
}

func boolToTiny(v bool) uint8 {
	if v {
		return 1
	}
	return 0
}

package warehouse

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func mysqlDupConstraint(err error) (bool, string) {
	var me *mysql.MySQLError
	if errors.As(err, &me) && me.Number == 1062 {
		return true, me.Message
	}
	return false, ""
}

func isMySQLFKMissing(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1452
}

func (r *MySQLRepository) ListWarehouses(ctx context.Context, siteCode string) ([]Warehouse, error) {
	var (
		rows *sql.Rows
		err  error
	)
	if siteCode != "" {
		rows, err = r.db.QueryContext(ctx, `
			SELECT w.id, w.warehouse_code, w.warehouse_name, w.country_code, w.iana_timezone,
			       w.is_enabled, w.create_by, w.update_by, w.created_at, w.updated_at
			FROM bd_warehouses w
			INNER JOIN cnf_site_warehouses sw
			        ON sw.warehouse_id = w.id AND sw.site_code = ? AND sw.is_delete = 0 AND sw.is_enabled = 1
			WHERE w.is_delete = 0
			ORDER BY sw.priority ASC, w.id ASC
		`, siteCode)
	} else {
		rows, err = r.db.QueryContext(ctx, `
			SELECT id, warehouse_code, warehouse_name, country_code, iana_timezone,
			       is_enabled, create_by, update_by, created_at, updated_at
			FROM bd_warehouses
			WHERE is_delete = 0
			ORDER BY id ASC
		`)
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]Warehouse, 0)
	for rows.Next() {
		var w Warehouse
		var enabled uint8
		if err := rows.Scan(
			&w.ID, &w.WarehouseCode, &w.WarehouseName, &w.CountryCode, &w.IANATimezone,
			&enabled, &w.CreateBy, &w.UpdateBy, &w.CreatedAt, &w.UpdatedAt,
		); err != nil {
			return nil, err
		}
		w.IsEnabled = enabled == 1
		out = append(out, w)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		sites, err := r.ListWarehouseSites(ctx, out[i].ID)
		if err != nil {
			return nil, err
		}
		out[i].MappedSites = sites
	}
	return out, nil
}

func (r *MySQLRepository) GetWarehouse(ctx context.Context, whID idgen.ID) (Warehouse, error) {
	var w Warehouse
	var enabled uint8
	err := r.db.QueryRowContext(ctx, `
		SELECT id, warehouse_code, warehouse_name, country_code, iana_timezone,
		       is_enabled, create_by, update_by, created_at, updated_at
		FROM bd_warehouses
		WHERE id = ? AND is_delete = 0
	`, whID).Scan(
		&w.ID, &w.WarehouseCode, &w.WarehouseName, &w.CountryCode, &w.IANATimezone,
		&enabled, &w.CreateBy, &w.UpdateBy, &w.CreatedAt, &w.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Warehouse{}, ErrNotFound
	}
	if err != nil {
		return Warehouse{}, err
	}
	w.IsEnabled = enabled == 1
	sites, err := r.ListWarehouseSites(ctx, w.ID)
	if err != nil {
		return Warehouse{}, err
	}
	w.MappedSites = sites
	return w, nil
}

func (r *MySQLRepository) ListWarehouseSites(ctx context.Context, whID idgen.ID) ([]SiteWarehouse, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT site_code, warehouse_id, is_default, priority, is_enabled, create_by, update_by, created_at, updated_at
		FROM cnf_site_warehouses
		WHERE warehouse_id = ? AND is_delete = 0
		ORDER BY site_code ASC
	`, whID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]SiteWarehouse, 0)
	for rows.Next() {
		var m SiteWarehouse
		var def, en uint8
		if err := rows.Scan(
			&m.SiteCode, &m.WarehouseID, &def, &m.Priority, &en,
			&m.CreateBy, &m.UpdateBy, &m.CreatedAt, &m.UpdatedAt,
		); err != nil {
			return nil, err
		}
		m.IsDefault = def == 1
		m.IsEnabled = en == 1
		out = append(out, m)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) CreateWarehouse(ctx context.Context, wh Warehouse, siteMapping *SiteWarehouse, actor string) (Warehouse, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return Warehouse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	enabledVal := uint8(0)
	if wh.IsEnabled {
		enabledVal = 1
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_warehouses (id, warehouse_code, warehouse_name, country_code, iana_timezone, is_enabled, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`, wh.ID, wh.WarehouseCode, wh.WarehouseName, wh.CountryCode, wh.IANATimezone, enabledVal, actor, actor); err != nil {
		if dup, _ := mysqlDupConstraint(err); dup {
			return Warehouse{}, fmt.Errorf("%w: warehouse_code %q already exists", ErrConflict, wh.WarehouseCode)
		}
		return Warehouse{}, err
	}

	if siteMapping != nil {
		if err := upsertSiteWarehouseTx(ctx, tx, *siteMapping, actor); err != nil {
			return Warehouse{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return Warehouse{}, err
	}
	return r.GetWarehouse(ctx, wh.ID)
}

func (r *MySQLRepository) UpsertSiteWarehouse(ctx context.Context, mapping SiteWarehouse, actor string) (SiteWarehouse, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return SiteWarehouse{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := upsertSiteWarehouseTx(ctx, tx, mapping, actor); err != nil {
		return SiteWarehouse{}, err
	}
	if err := tx.Commit(); err != nil {
		return SiteWarehouse{}, err
	}

	var out SiteWarehouse
	var def, en uint8
	err = r.db.QueryRowContext(ctx, `
		SELECT site_code, warehouse_id, is_default, priority, is_enabled, create_by, update_by, created_at, updated_at
		FROM cnf_site_warehouses
		WHERE site_code = ? AND warehouse_id = ? AND is_delete = 0
	`, mapping.SiteCode, mapping.WarehouseID).Scan(
		&out.SiteCode, &out.WarehouseID, &def, &out.Priority, &en,
		&out.CreateBy, &out.UpdateBy, &out.CreatedAt, &out.UpdatedAt,
	)
	if err != nil {
		return SiteWarehouse{}, err
	}
	out.IsDefault = def == 1
	out.IsEnabled = en == 1
	return out, nil
}

func upsertSiteWarehouseTx(ctx context.Context, tx *sql.Tx, mapping SiteWarehouse, actor string) error {
	if mapping.IsDefault && mapping.IsEnabled {
		if _, err := tx.ExecContext(ctx, `
			UPDATE cnf_site_warehouses
			SET is_default = 0, update_by = ?
			WHERE site_code = ? AND warehouse_id <> ? AND is_default = 1 AND is_delete = 0
		`, actor, mapping.SiteCode, mapping.WarehouseID); err != nil {
			return err
		}
	}
	defVal, enVal := uint8(0), uint8(0)
	if mapping.IsDefault {
		defVal = 1
	}
	if mapping.IsEnabled {
		enVal = 1
	}
	_, err := tx.ExecContext(ctx, `
		INSERT INTO cnf_site_warehouses (site_code, warehouse_id, is_default, priority, is_enabled, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE
			is_default = VALUES(is_default),
			priority = VALUES(priority),
			is_enabled = VALUES(is_enabled),
			is_delete = 0,
			update_by = VALUES(update_by)
	`, mapping.SiteCode, mapping.WarehouseID, defVal, mapping.Priority, enVal, actor, actor)
	if isMySQLFKMissing(err) {
		return fmt.Errorf("%w: site or warehouse does not exist", ErrNotFound)
	}
	return err
}

func (r *MySQLRepository) ListBins(ctx context.Context, whID idgen.ID, includeDisabled bool) ([]WarehouseBin, error) {
	query := `
		SELECT b.id, b.warehouse_id, b.bin_code, b.zone_label, b.description, b.is_enabled,
		       COALESCE(lc.active_cnt, 0) AS active_lot_count,
		       b.create_by, b.update_by, b.created_at, b.updated_at
		FROM bd_warehouse_bins b
		LEFT JOIN (
			SELECT bin_id, COUNT(*) AS active_cnt
			FROM br_inv_stock_lots
			WHERE warehouse_id = ? AND is_delete = 0
			  AND status IN ('IN_STOCK','PRE_RESERVED','GRANTED','LOCKED_SHIP')
			GROUP BY bin_id
		) lc ON lc.bin_id = b.id
		WHERE b.warehouse_id = ? AND b.is_delete = 0`
	if !includeDisabled {
		query += ` AND b.is_enabled = 1`
	}
	query += ` ORDER BY b.bin_code ASC`

	rows, err := r.db.QueryContext(ctx, query, whID, whID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]WarehouseBin, 0)
	for rows.Next() {
		var b WarehouseBin
		var en uint8
		if err := rows.Scan(
			&b.ID, &b.WarehouseID, &b.BinCode, &b.ZoneLabel, &b.Description, &en,
			&b.ActiveLotCount, &b.CreateBy, &b.UpdateBy, &b.CreatedAt, &b.UpdatedAt,
		); err != nil {
			return nil, err
		}
		b.IsEnabled = en == 1
		out = append(out, b)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) CreateBin(ctx context.Context, bin WarehouseBin, actor string) (WarehouseBin, error) {
	var whEnabled uint8
	err := r.db.QueryRowContext(ctx, `
		SELECT is_enabled FROM bd_warehouses WHERE id = ? AND is_delete = 0
	`, bin.WarehouseID).Scan(&whEnabled)
	if errors.Is(err, sql.ErrNoRows) {
		return WarehouseBin{}, ErrNotFound
	}
	if err != nil {
		return WarehouseBin{}, err
	}
	if whEnabled != 1 {
		return WarehouseBin{}, ErrWarehouseDisabled
	}

	if _, err := r.db.ExecContext(ctx, `
		INSERT INTO bd_warehouse_bins (id, warehouse_id, bin_code, zone_label, description, is_enabled, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, 1, ?, ?)
	`, bin.ID, bin.WarehouseID, bin.BinCode, bin.ZoneLabel, bin.Description, actor, actor); err != nil {
		if dup, _ := mysqlDupConstraint(err); dup {
			return WarehouseBin{}, fmt.Errorf("%w: bin_code %q already exists in this warehouse (disabled bin codes cannot be reused)", ErrConflict, bin.BinCode)
		}
		return WarehouseBin{}, err
	}

	return r.getBinByID(ctx, r.db, bin.WarehouseID, bin.ID)
}

func (r *MySQLRepository) UpdateBin(ctx context.Context, whID, binID idgen.ID, req UpdateBinRequest, actor string) (WarehouseBin, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return WarehouseBin{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock bd_warehouse_bins(id) FOR UPDATE BEFORE inspecting br_inv_stock_lots.
	// RecordSpotIntakeTx takes bd_warehouse_bins(id) FOR SHARE before inserting lots,
	// so disabling a bin and intaking into that bin serialize cleanly without TOCTOU or deadlocks.
	var cur WarehouseBin
	var en uint8
	err = tx.QueryRowContext(ctx, `
		SELECT id, warehouse_id, bin_code, zone_label, description, is_enabled, create_by, update_by, created_at, updated_at
		FROM bd_warehouse_bins
		WHERE id = ? AND warehouse_id = ? AND is_delete = 0
		FOR UPDATE
	`, binID, whID).Scan(
		&cur.ID, &cur.WarehouseID, &cur.BinCode, &cur.ZoneLabel, &cur.Description, &en,
		&cur.CreateBy, &cur.UpdateBy, &cur.CreatedAt, &cur.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return WarehouseBin{}, ErrNotFound
	}
	if err != nil {
		return WarehouseBin{}, err
	}
	cur.IsEnabled = en == 1

	var activeCount int64
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*)
		FROM br_inv_stock_lots
		WHERE bin_id = ? AND status IN ('IN_STOCK','PRE_RESERVED','GRANTED','LOCKED_SHIP') AND is_delete = 0
		FOR SHARE
	`, binID).Scan(&activeCount); err != nil {
		return WarehouseBin{}, err
	}

	nextZone := cur.ZoneLabel
	if req.ZoneLabel != nil {
		nextZone = normalizeCode(*req.ZoneLabel, 32)
		if nextZone == "" {
			return WarehouseBin{}, fmt.Errorf("%w: invalid zone_label", ErrInvalidInput)
		}
	}
	nextDesc := cur.Description
	if req.Description != nil {
		nextDesc = strings.TrimSpace(*req.Description)
		if len(nextDesc) > 255 {
			return WarehouseBin{}, fmt.Errorf("%w: description max 255 chars", ErrInvalidInput)
		}
	}
	nextEnabled := cur.IsEnabled
	if req.IsEnabled != nil {
		if !cur.IsEnabled && *req.IsEnabled {
			return WarehouseBin{}, fmt.Errorf("%w: retired bin cannot be re-enabled; disabled bin_code is permanently retired", ErrConflict)
		}
		if !*req.IsEnabled && activeCount > 0 {
			return WarehouseBin{}, ErrBinNotEmpty
		}
		nextEnabled = *req.IsEnabled
	}

	enVal := uint8(0)
	if nextEnabled {
		enVal = 1
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_warehouse_bins
		SET zone_label = ?, description = ?, is_enabled = ?, update_by = ?
		WHERE id = ? AND warehouse_id = ?
	`, nextZone, nextDesc, enVal, actor, binID, whID); err != nil {
		return WarehouseBin{}, err
	}

	if err := tx.Commit(); err != nil {
		return WarehouseBin{}, err
	}
	return r.getBinByID(ctx, r.db, whID, binID)
}

type queryRower interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (r *MySQLRepository) getBinByID(ctx context.Context, q queryRower, whID, binID idgen.ID) (WarehouseBin, error) {
	var b WarehouseBin
	var en uint8
	err := q.QueryRowContext(ctx, `
		SELECT b.id, b.warehouse_id, b.bin_code, b.zone_label, b.description, b.is_enabled,
		       (SELECT COUNT(*) FROM br_inv_stock_lots l
		        WHERE l.bin_id = b.id AND l.is_delete = 0
		          AND l.status IN ('IN_STOCK','PRE_RESERVED','GRANTED','LOCKED_SHIP')) AS active_cnt,
		       b.create_by, b.update_by, b.created_at, b.updated_at
		FROM bd_warehouse_bins b
		WHERE b.id = ? AND b.warehouse_id = ? AND b.is_delete = 0
	`, binID, whID).Scan(
		&b.ID, &b.WarehouseID, &b.BinCode, &b.ZoneLabel, &b.Description, &en,
		&b.ActiveLotCount, &b.CreateBy, &b.UpdateBy, &b.CreatedAt, &b.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return WarehouseBin{}, ErrNotFound
	}
	if err != nil {
		return WarehouseBin{}, err
	}
	b.IsEnabled = en == 1
	return b, nil
}

// lockWarehouseAndOptionalBinTx locks parent bd_warehouses(FOR SHARE) before child bd_warehouse_bins(FOR SHARE).
func lockWarehouseAndOptionalBinTx(ctx context.Context, tx *sql.Tx, whID idgen.ID, binID idgen.ID) (string, error) {
	var whEnabled uint8
	err := tx.QueryRowContext(ctx, `
		SELECT is_enabled FROM bd_warehouses WHERE id = ? AND is_delete = 0 FOR SHARE
	`, whID).Scan(&whEnabled)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if whEnabled != 1 {
		return "", ErrWarehouseDisabled
	}

	if binID == 0 {
		return "", nil
	}
	var binEnabled uint8
	var binCode string
	err = tx.QueryRowContext(ctx, `
		SELECT bin_code, is_enabled
		FROM bd_warehouse_bins
		WHERE id = ? AND warehouse_id = ? AND is_delete = 0
		FOR SHARE
	`, binID, whID).Scan(&binCode, &binEnabled)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && binEnabled != 1) {
		return "", ErrBinDisabled
	}
	if err != nil {
		return "", err
	}
	return binCode, nil
}

// lockAndVerifySKUTx locks bd_skus(id) FOR SHARE and cnf_site_warehouses FOR SHARE (never a non-locking snapshot read),
// and verifies both warehouse-site compatibility and operator site scope (T0-6).
func lockAndVerifySKUTx(ctx context.Context, tx *sql.Tx, whID, skuID idgen.ID, scope OperatorScope) (SKUBasic, error) {
	var sku SKUBasic
	var skuType string
	var gradeEntity, gradeLabel sql.NullString
	var gradeScore sql.NullInt64
	err := tx.QueryRowContext(ctx, `
		SELECT id, sku_code, owner_site_code, ip_code, sku_type, display_name, grade_entity, grade_score, grade_label
		FROM bd_skus
		WHERE id = ? AND is_delete = 0
		FOR SHARE
	`, skuID).Scan(
		&sku.ID, &sku.SKUCode, &sku.OwnerSiteCode, &sku.IPCode, &skuType,
		&sku.DisplayName, &gradeEntity, &gradeScore, &gradeLabel,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return SKUBasic{}, fmt.Errorf("%w: sku %s not found", ErrNotFound, skuID.String())
	}
	if err != nil {
		return SKUBasic{}, err
	}
	sku.SKUType = catalog.SKUType(skuType)
	if gradeEntity.Valid {
		s := gradeEntity.String
		sku.GradeEntity = &s
	}
	if gradeScore.Valid {
		v := uint16(gradeScore.Int64)
		sku.GradeScore = &v
	}
	if gradeLabel.Valid {
		s := gradeLabel.String
		sku.GradeLabel = &s
	}

	if !scope.CanAccessOwnerSite(sku.OwnerSiteCode) {
		return SKUBasic{}, adminauth.ErrSiteForbidden
	}

	if sku.OwnerSiteCode != "GLOBAL" {
		var mapped int
		err = tx.QueryRowContext(ctx, `
			SELECT COUNT(*)
			FROM cnf_site_warehouses
			WHERE site_code = ? AND warehouse_id = ? AND is_enabled = 1 AND is_delete = 0
			FOR SHARE
		`, sku.OwnerSiteCode, whID).Scan(&mapped)
		if err != nil {
			return SKUBasic{}, err
		}
		if mapped == 0 {
			return SKUBasic{}, ErrSKUSiteMismatch
		}
	}
	return sku, nil
}

func upsertAndLockSupplyStateTx(ctx context.Context, tx *sql.Tx, whID, skuID idgen.ID, actor string) (SKUSupplyState, error) {
	// X-lock upsert avoids InnoDB S->X gap-lock deadlocks on concurrent fresh (warehouse_id, sku_id) inserts.
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_inv_sku_supply_state (warehouse_id, sku_id, create_by, update_by)
		VALUES (?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version
	`, whID, skuID, actor, actor); err != nil {
		return SKUSupplyState{}, err
	}

	var st SKUSupplyState
	var sel sql.NullString
	err := tx.QueryRowContext(ctx, `
		SELECT warehouse_id, sku_id, selected_source, active_quota_revision, latest_quota_revision, version, update_by, updated_at
		FROM br_inv_sku_supply_state
		WHERE warehouse_id = ? AND sku_id = ?
		FOR UPDATE
	`, whID, skuID).Scan(
		&st.WarehouseID, &st.SKUID, &sel, &st.ActiveQuotaRevision, &st.LatestQuotaRevision,
		&st.Version, &st.UpdateBy, &st.UpdatedAt,
	)
	if err != nil {
		return SKUSupplyState{}, err
	}
	if sel.Valid {
		src := SupplySource(sel.String)
		st.SelectedSource = &src
	}
	return st, nil
}

func upsertAndLockSupplyLedgerTx(ctx context.Context, tx *sql.Tx, whID, skuID idgen.ID, actor string) (SupplyLedger, error) {
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_inv_supply_ledger (warehouse_id, sku_id, create_by, update_by)
		VALUES (?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version
	`, whID, skuID, actor, actor); err != nil {
		return SupplyLedger{}, err
	}

	var l SupplyLedger
	err := tx.QueryRowContext(ctx, `
		SELECT warehouse_id, sku_id, physical_on_hand, unallocated, pool_allocated_available,
		       order_pre_reserved, granted_shippable, locked_in_transfer_or_ship, version, update_by, updated_at
		FROM br_inv_supply_ledger
		WHERE warehouse_id = ? AND sku_id = ?
		FOR UPDATE
	`, whID, skuID).Scan(
		&l.WarehouseID, &l.SKUID, &l.PhysicalOnHand, &l.Unallocated, &l.PoolAllocatedAvailable,
		&l.OrderPreReserved, &l.GrantedShippable, &l.LockedInTransferOrShip, &l.Version, &l.UpdateBy, &l.UpdatedAt,
	)
	if err != nil {
		return SupplyLedger{}, err
	}
	return l, nil
}

// loadLotsByIdempotencyKeyTx reads ONLY br_inv_stock_lots WITHOUT FOR SHARE.
// Why this is both stale-snapshot-free AND gap-lock-deadlock-free under InnoDB REPEATABLE READ:
// 1. All preceding queries in RecordSpotIntakeTx (bd_warehouses, bd_warehouse_bins, bd_skus,
//    cnf_site_warehouses, br_inv_sku_supply_state, br_inv_supply_ledger) are locking reads/DML,
//    so InnoDB creates the transaction's MVCC Read View ONLY AFTER the X-lock on (wh, sku) is held.
//    Concurrent identical retries on the same (wh, sku) serialize on state/ledger and see Tx1's
//    committed lots immediately.
// 2. Omitting FOR SHARE prevents InnoDB from placing S-gap locks on (last_key, supremum) of
//    uq_inv_lot_idem_seq, eliminating Error 1213 gap-lock deadlocks when different SKUs intake concurrently.
func loadLotsByIdempotencyKeyTx(ctx context.Context, tx *sql.Tx, idemKey string) ([]StockLot, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, warehouse_id, sku_id, bin_id,
		       grade_entity, cert_number, intake_ref, idempotency_key, unit_seq, allocated_to_pool_qty,
		       cost_currency, unit_cost_minor, cost_precision, allocated_vault_item_id,
		       status, create_by, created_at, updated_at
		FROM br_inv_stock_lots
		WHERE idempotency_key = ? AND is_delete = 0
		ORDER BY unit_seq ASC
	`, idemKey)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	return scanPlainStockLots(rows)
}

func loadLotsByIdempotencyKeyDB(ctx context.Context, dbConn *sql.DB, idemKey string) ([]StockLot, error) {
	rows, err := dbConn.QueryContext(ctx, `
		SELECT l.id, l.warehouse_id, l.sku_id, l.bin_id, b.bin_code, s.sku_code, s.display_name, s.owner_site_code,
		       l.grade_entity, l.cert_number, l.intake_ref, l.idempotency_key, l.unit_seq, l.allocated_to_pool_qty,
		       l.cost_currency, l.unit_cost_minor, l.cost_precision, l.allocated_vault_item_id,
		       l.status, l.create_by, l.created_at, l.updated_at
		FROM br_inv_stock_lots l
		INNER JOIN bd_warehouse_bins b ON b.id = l.bin_id
		INNER JOIN bd_skus s ON s.id = l.sku_id
		WHERE l.idempotency_key = ? AND l.is_delete = 0
		ORDER BY l.unit_seq ASC
	`, idemKey)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	return scanJoinedStockLots(rows)
}

func scanPlainStockLots(rows *sql.Rows) ([]StockLot, error) {
	out := make([]StockLot, 0)
	for rows.Next() {
		var lot StockLot
		var ge, cert sql.NullString
		var vaultID sql.NullInt64
		var status string
		if err := rows.Scan(
			&lot.ID, &lot.WarehouseID, &lot.SKUID, &lot.BinID,
			&ge, &cert, &lot.IntakeRef, &lot.IdempotencyKey, &lot.UnitSeq, &lot.AllocatedToPoolQty,
			&lot.CostCurrency, &lot.UnitCostMinor, &lot.CostPrecision, &vaultID,
			&status, &lot.CreateBy, &lot.CreatedAt, &lot.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if ge.Valid {
			s := ge.String
			lot.GradeEntity = &s
		}
		if cert.Valid {
			s := normalizeCertNumber(cert.String)
			lot.CertNumber = &s
		}
		if vaultID.Valid {
			id := idgen.ID(vaultID.Int64)
			lot.AllocatedVaultItemID = &id
		}
		lot.Status = LotStatus(status)
		out = append(out, lot)
	}
	return out, rows.Err()
}

func scanJoinedStockLots(rows *sql.Rows) ([]StockLot, error) {
	out := make([]StockLot, 0)
	for rows.Next() {
		var lot StockLot
		var ge, cert sql.NullString
		var vaultID sql.NullInt64
		var status string
		if err := rows.Scan(
			&lot.ID, &lot.WarehouseID, &lot.SKUID, &lot.BinID, &lot.BinCode, &lot.SKUCode, &lot.SKUDisplayName, &lot.SKUOwnerSiteCode,
			&ge, &cert, &lot.IntakeRef, &lot.IdempotencyKey, &lot.UnitSeq, &lot.AllocatedToPoolQty,
			&lot.CostCurrency, &lot.UnitCostMinor, &lot.CostPrecision, &vaultID,
			&status, &lot.CreateBy, &lot.CreatedAt, &lot.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if ge.Valid {
			s := ge.String
			lot.GradeEntity = &s
		}
		if cert.Valid {
			s := normalizeCertNumber(cert.String)
			lot.CertNumber = &s
		}
		if vaultID.Valid {
			id := idgen.ID(vaultID.Int64)
			lot.AllocatedVaultItemID = &id
		}
		lot.Status = LotStatus(status)
		out = append(out, lot)
	}
	return out, rows.Err()
}

func matchSpotReplay(existing []StockLot, p SpotIntakeParams) bool {
	if int64(len(existing)) != p.Qty {
		return false
	}
	for i, lot := range existing {
		if lot.WarehouseID != p.WarehouseID ||
			lot.SKUID != p.SKUID ||
			lot.BinID != p.BinID ||
			lot.IntakeRef != p.IntakeRef ||
			lot.AllocatedToPoolQty != p.AllocateToPoolQty ||
			lot.CostCurrency != p.CostCurrency ||
			lot.UnitCostMinor != p.UnitCostMinor ||
			lot.CostPrecision != p.CostPrecision {
			return false
		}
		if len(p.CertNumbers) > 0 {
			if lot.CertNumber == nil || normalizeCertNumber(*lot.CertNumber) != normalizeCertNumber(p.CertNumbers[i]) {
				return false
			}
		} else if lot.CertNumber != nil {
			return false
		}
	}
	return true
}

func (r *MySQLRepository) RecordSpotIntakeTx(ctx context.Context, p SpotIntakeParams) (IntakeReceipt, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return IntakeReceipt{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Strict T0-1 lock order:
	// bd_warehouses(FOR SHARE) -> bd_warehouse_bins(FOR SHARE) -> bd_skus(FOR SHARE) -> cnf_site_warehouses(FOR SHARE)
	// -> br_inv_sku_supply_state(FOR UPDATE) -> br_inv_supply_ledger(FOR UPDATE)
	// -> br_inv_futures_quota_ledger(non-locking cross-mode check) -> br_inv_stock_lots(non-locking replay check & INSERT).
	binCode, err := lockWarehouseAndOptionalBinTx(ctx, tx, p.WarehouseID, p.BinID)
	if err != nil {
		return IntakeReceipt{}, err
	}
	sku, err := lockAndVerifySKUTx(ctx, tx, p.WarehouseID, p.SKUID, p.Scope)
	if err != nil {
		return IntakeReceipt{}, err
	}
	if err := validateSpotCertsForSKU(sku, p.Qty, p.CertNumbers); err != nil {
		return IntakeReceipt{}, err
	}

	state, err := upsertAndLockSupplyStateTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor)
	if err != nil {
		return IntakeReceipt{}, err
	}
	ledger, err := upsertAndLockSupplyLedgerTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor)
	if err != nil {
		return IntakeReceipt{}, err
	}

	// Cross-mode idempotency key collision guard (non-locking read AFTER X-lock -> fresh Read View, zero S-gap lock).
	if _, quotaFound, err := loadQuotaByIdempotencyKey(ctx, tx, p.IdempotencyKey); err != nil {
		return IntakeReceipt{}, err
	} else if quotaFound {
		return IntakeReceipt{}, ErrIdempotencyMismatch
	}

	// Post-X-lock idempotency check (fresh MVCC Read View on (wh, sku), zero S-gap locks on uq_inv_lot_idem_seq).
	existingLots, err := loadLotsByIdempotencyKeyTx(ctx, tx, p.IdempotencyKey)
	if err != nil {
		return IntakeReceipt{}, err
	}
	if len(existingLots) > 0 {
		if !matchSpotReplay(existingLots, p) {
			return IntakeReceipt{}, ErrIdempotencyMismatch
		}
		for i := range existingLots {
			existingLots[i].BinCode = binCode
			existingLots[i].SKUCode = sku.SKUCode
			existingLots[i].SKUDisplayName = sku.DisplayName
		}
		if err := tx.Commit(); err != nil {
			return IntakeReceipt{}, err
		}
		lCopy := ledger
		return IntakeReceipt{
			Mode:               IntakeModeSpot,
			Replayed:           true,
			WarehouseID:        p.WarehouseID,
			SKUID:              p.SKUID,
			IntakeRef:          p.IntakeRef,
			IdempotencyKey:     p.IdempotencyKey,
			Qty:                p.Qty,
			AllocatedToPoolQty: existingLots[0].AllocatedToPoolQty,
			State:              state,
			Ledger:             &lCopy,
			Lots:               existingLots,
		}, nil
	}

	// Apply kernel/supply 5-state conservation math (H = U + P + R + G + T).
	row := ledger.ToKernelRow()
	row, err = row.IntakeSpot(p.Qty)
	if err != nil {
		return IntakeReceipt{}, mapKernelSupplyErr(err)
	}
	if p.AllocateToPoolQty > 0 {
		row, err = row.AllocateToPool(p.AllocateToPoolQty)
		if err != nil {
			return IntakeReceipt{}, mapKernelSupplyErr(err)
		}
	}
	if err := row.ValidateConservation(); err != nil {
		return IntakeReceipt{}, mapKernelSupplyErr(err)
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_inv_supply_ledger
		SET physical_on_hand = ?,
		    unallocated = ?,
		    pool_allocated_available = ?,
		    order_pre_reserved = ?,
		    granted_shippable = ?,
		    locked_in_transfer_or_ship = ?,
		    version = ?,
		    update_by = ?
		WHERE warehouse_id = ? AND sku_id = ?
	`,
		row.PhysicalOnHand, row.Unallocated, row.PoolAllocatedAvailable,
		row.OrderPreReserved, row.GrantedShippable, row.LockedInTransferOrShip,
		row.Version, p.Actor, p.WarehouseID, p.SKUID,
	); err != nil {
		return IntakeReceipt{}, err
	}

	insertedLots := make([]StockLot, 0, p.Qty)
	for i := int64(0); i < p.Qty; i++ {
		var geArg any = nil
		var certArg any = nil
		var gePtr, certPtr *string
		if sku.SKUType == catalog.SKUTypeGradedCard {
			geVal := *sku.GradeEntity
			certVal := normalizeCertNumber(p.CertNumbers[i])
			geArg = geVal
			certArg = certVal
			gePtr = &geVal
			certPtr = &certVal
		}
		seq := uint32(i + 1)
		lotID := p.LotIDs[i]
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_inv_stock_lots (
				id, warehouse_id, sku_id, bin_id, grade_entity, cert_number,
				intake_ref, idempotency_key, unit_seq, allocated_to_pool_qty,
				cost_currency, unit_cost_minor, cost_precision,
				status, create_by, update_by
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_STOCK', ?, ?)
		`,
			lotID, p.WarehouseID, p.SKUID, p.BinID, geArg, certArg,
			p.IntakeRef, p.IdempotencyKey, seq, p.AllocateToPoolQty,
			p.CostCurrency, p.UnitCostMinor, p.CostPrecision,
			p.Actor, p.Actor,
		); err != nil {
			if dup, msg := mysqlDupConstraint(err); dup {
				_ = tx.Rollback()
				// Defense-in-depth: if the same idempotency_key committed concurrently, resolve replay/mismatch first.
				if resolved, ok, rErr := r.tryResolveConcurrentSpotReplay(ctx, p); rErr != nil {
					return IntakeReceipt{}, rErr
				} else if ok {
					return resolved, nil
				}
				switch {
				case strings.Contains(msg, "uq_inv_lot_cert"):
					return IntakeReceipt{}, ErrDuplicateCert
				case strings.Contains(msg, "uq_inv_lot_intake_seq"):
					return IntakeReceipt{}, ErrIntakeRefConflict
				case strings.Contains(msg, "uq_inv_lot_idem_seq"):
					return IntakeReceipt{}, ErrIdempotencyMismatch
				default:
					return IntakeReceipt{}, fmt.Errorf("%w: duplicate stock lot constraint", ErrConflict)
				}
			}
			return IntakeReceipt{}, err
		}
		insertedLots = append(insertedLots, StockLot{
			ID:                 lotID,
			WarehouseID:        p.WarehouseID,
			SKUID:              p.SKUID,
			BinID:              p.BinID,
			BinCode:            binCode,
			SKUCode:            sku.SKUCode,
			SKUDisplayName:     sku.DisplayName,
			GradeEntity:        gePtr,
			CertNumber:         certPtr,
			IntakeRef:          p.IntakeRef,
			IdempotencyKey:     p.IdempotencyKey,
			UnitSeq:            seq,
			AllocatedToPoolQty: p.AllocateToPoolQty,
			CostCurrency:       p.CostCurrency,
			UnitCostMinor:      p.UnitCostMinor,
			CostPrecision:      p.CostPrecision,
			Status:             LotStatusInStock,
			CreateBy:           p.Actor,
		})
	}

	if err := tx.Commit(); err != nil {
		return IntakeReceipt{}, err
	}

	nextLedger := FromKernelRow(row)
	nextLedger.UpdateBy = p.Actor
	return IntakeReceipt{
		Mode:               IntakeModeSpot,
		Replayed:           false,
		WarehouseID:        p.WarehouseID,
		SKUID:              p.SKUID,
		IntakeRef:          p.IntakeRef,
		IdempotencyKey:     p.IdempotencyKey,
		Qty:                p.Qty,
		AllocatedToPoolQty: p.AllocateToPoolQty,
		State:              state,
		Ledger:             &nextLedger,
		Lots:               insertedLots,
	}, nil
}

func (r *MySQLRepository) tryResolveConcurrentSpotReplay(ctx context.Context, p SpotIntakeParams) (IntakeReceipt, bool, error) {
	if _, qFound, err := loadQuotaByIdempotencyKey(ctx, r.db, p.IdempotencyKey); err != nil {
		return IntakeReceipt{}, false, err
	} else if qFound {
		return IntakeReceipt{}, false, ErrIdempotencyMismatch
	}
	lots, err := loadLotsByIdempotencyKeyDB(ctx, r.db, p.IdempotencyKey)
	if err != nil {
		return IntakeReceipt{}, false, err
	}
	if len(lots) == 0 {
		return IntakeReceipt{}, false, nil
	}
	if !matchSpotReplay(lots, p) {
		return IntakeReceipt{}, false, ErrIdempotencyMismatch
	}
	allocQty := lots[0].AllocatedToPoolQty
	summaries, err := r.ListInventorySummaries(ctx, p.WarehouseID, &p.SKUID)
	if err != nil || len(summaries) == 0 {
		return IntakeReceipt{
			Mode:               IntakeModeSpot,
			Replayed:           true,
			WarehouseID:        p.WarehouseID,
			SKUID:              p.SKUID,
			IntakeRef:          p.IntakeRef,
			IdempotencyKey:     p.IdempotencyKey,
			Qty:                p.Qty,
			AllocatedToPoolQty: allocQty,
			Lots:               lots,
		}, true, nil
	}
	lCopy := summaries[0].Ledger
	return IntakeReceipt{
		Mode:               IntakeModeSpot,
		Replayed:           true,
		WarehouseID:        p.WarehouseID,
		SKUID:              p.SKUID,
		IntakeRef:          p.IntakeRef,
		IdempotencyKey:     p.IdempotencyKey,
		Qty:                p.Qty,
		AllocatedToPoolQty: allocQty,
		State:              summaries[0].State,
		Ledger:             &lCopy,
		Lots:               lots,
	}, true, nil
}

func (r *MySQLRepository) RecordQuotaIntakeTx(ctx context.Context, p QuotaIntakeParams) (IntakeReceipt, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return IntakeReceipt{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Strict T0-1 lock order:
	// bd_warehouses(FOR SHARE) -> bd_skus(FOR SHARE) -> cnf_site_warehouses(FOR SHARE)
	// -> br_inv_sku_supply_state(FOR UPDATE) -> br_inv_futures_quota_ledger(non-locking replay check & INSERT)
	// -> br_inv_stock_lots(non-locking cross-mode check).
	if _, err := lockWarehouseAndOptionalBinTx(ctx, tx, p.WarehouseID, 0); err != nil {
		return IntakeReceipt{}, err
	}
	if _, err := lockAndVerifySKUTx(ctx, tx, p.WarehouseID, p.SKUID, p.Scope); err != nil {
		return IntakeReceipt{}, err
	}
	state, err := upsertAndLockSupplyStateTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor)
	if err != nil {
		return IntakeReceipt{}, err
	}

	// Post-X-lock idempotency check (fresh MVCC Read View after state X-lock, zero S-gap locks on uq_inv_quota_idem).
	existing, found, err := loadQuotaByIdempotencyKey(ctx, tx, p.IdempotencyKey)
	if err != nil {
		return IntakeReceipt{}, err
	}
	if found {
		if !matchQuotaReplay(existing, p) {
			return IntakeReceipt{}, ErrIdempotencyMismatch
		}
		if err := tx.Commit(); err != nil {
			return IntakeReceipt{}, err
		}
		qCopy := existing
		return IntakeReceipt{
			Mode:           IntakeModePreorderQuota,
			Replayed:       true,
			WarehouseID:    p.WarehouseID,
			SKUID:          p.SKUID,
			IntakeRef:      p.IntakeRef,
			IdempotencyKey: p.IdempotencyKey,
			Qty:            p.Qty,
			State:          state,
			Quota:          &qCopy,
		}, nil
	}

	nextRev := state.LatestQuotaRevision + 1
	// Increment latest_quota_revision ONLY; NEVER auto-select selected_source or active_quota_revision!
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_inv_sku_supply_state
		SET latest_quota_revision = ?, version = version + 1, update_by = ?
		WHERE warehouse_id = ? AND sku_id = ?
	`, nextRev, p.Actor, p.WarehouseID, p.SKUID); err != nil {
		return IntakeReceipt{}, err
	}
	state.LatestQuotaRevision = nextRev
	state.Version++
	state.UpdateBy = p.Actor

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_inv_futures_quota_ledger (
			warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key,
			quota_total, quota_reserved, quota_granted, quota_fulfilled,
			budget_currency, max_budget_minor, budget_precision, status,
			create_by, update_by
		) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 'ACTIVE', ?, ?)
	`,
		p.WarehouseID, p.SKUID, nextRev, p.IntakeRef, p.IdempotencyKey,
		p.Qty, p.BudgetCurrency, p.MaxBudgetMinor, p.BudgetPrecision,
		p.Actor, p.Actor,
	); err != nil {
		if dup, msg := mysqlDupConstraint(err); dup {
			_ = tx.Rollback()
			if resolved, ok, rErr := r.tryResolveConcurrentQuotaReplay(ctx, p); rErr != nil {
				return IntakeReceipt{}, rErr
			} else if ok {
				return resolved, nil
			}
			switch {
			case strings.Contains(msg, "uq_inv_quota_intake_ref"):
				return IntakeReceipt{}, ErrIntakeRefConflict
			case strings.Contains(msg, "uq_inv_quota_idem"):
				return IntakeReceipt{}, ErrIdempotencyMismatch
			default:
				return IntakeReceipt{}, fmt.Errorf("%w: duplicate quota constraint", ErrConflict)
			}
		}
		return IntakeReceipt{}, err
	}

	// Cross-mode idempotency key collision guard (non-locking read -> zero S-gap lock on br_inv_stock_lots).
	var spotCount int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM br_inv_stock_lots WHERE idempotency_key = ? AND is_delete = 0
	`, p.IdempotencyKey).Scan(&spotCount); err != nil {
		return IntakeReceipt{}, err
	}
	if spotCount > 0 {
		return IntakeReceipt{}, ErrIdempotencyMismatch
	}

	quota := FuturesQuotaLedger{
		WarehouseID:     p.WarehouseID,
		SKUID:           p.SKUID,
		SupplyRevision:  nextRev,
		IntakeRef:       p.IntakeRef,
		IdempotencyKey:  p.IdempotencyKey,
		QuotaTotal:      p.Qty,
		QuotaAvailable:  p.Qty,
		BudgetCurrency:  p.BudgetCurrency,
		MaxBudgetMinor:  p.MaxBudgetMinor,
		BudgetPrecision: p.BudgetPrecision,
		Status:          QuotaStatusActive,
		Version:         1,
		CreateBy:        p.Actor,
	}

	if err := tx.Commit(); err != nil {
		return IntakeReceipt{}, err
	}
	return IntakeReceipt{
		Mode:           IntakeModePreorderQuota,
		Replayed:       false,
		WarehouseID:    p.WarehouseID,
		SKUID:          p.SKUID,
		IntakeRef:      p.IntakeRef,
		IdempotencyKey: p.IdempotencyKey,
		Qty:            p.Qty,
		State:          state,
		Quota:          &quota,
	}, nil
}

func loadQuotaByIdempotencyKey(ctx context.Context, q queryRower, idemKey string) (FuturesQuotaLedger, bool, error) {
	const query = `
		SELECT warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key,
		       quota_total, quota_reserved, quota_granted, quota_fulfilled,
		       budget_currency, max_budget_minor, budget_precision, status, version,
		       create_by, created_at, updated_at
		FROM br_inv_futures_quota_ledger
		WHERE idempotency_key = ? AND is_delete = 0`
	var out FuturesQuotaLedger
	var st string
	err := q.QueryRowContext(ctx, query, idemKey).Scan(
		&out.WarehouseID, &out.SKUID, &out.SupplyRevision, &out.IntakeRef, &out.IdempotencyKey,
		&out.QuotaTotal, &out.QuotaReserved, &out.QuotaGranted, &out.QuotaFulfilled,
		&out.BudgetCurrency, &out.MaxBudgetMinor, &out.BudgetPrecision, &st, &out.Version,
		&out.CreateBy, &out.CreatedAt, &out.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return FuturesQuotaLedger{}, false, nil
	}
	if err != nil {
		return FuturesQuotaLedger{}, false, err
	}
	out.Status = QuotaStatus(st)
	out.QuotaAvailable = out.ComputeAvailable()
	return out, true, nil
}

func matchQuotaReplay(existing FuturesQuotaLedger, p QuotaIntakeParams) bool {
	return existing.WarehouseID == p.WarehouseID &&
		existing.SKUID == p.SKUID &&
		existing.IntakeRef == p.IntakeRef &&
		existing.QuotaTotal == p.Qty &&
		existing.BudgetCurrency == p.BudgetCurrency &&
		existing.MaxBudgetMinor == p.MaxBudgetMinor &&
		existing.BudgetPrecision == p.BudgetPrecision
}

func (r *MySQLRepository) tryResolveConcurrentQuotaReplay(ctx context.Context, p QuotaIntakeParams) (IntakeReceipt, bool, error) {
	existing, found, err := loadQuotaByIdempotencyKey(ctx, r.db, p.IdempotencyKey)
	if err != nil {
		return IntakeReceipt{}, false, err
	}
	if !found {
		return IntakeReceipt{}, false, nil
	}
	if !matchQuotaReplay(existing, p) {
		return IntakeReceipt{}, false, ErrIdempotencyMismatch
	}
	qCopy := existing
	var st SKUSupplyState
	if summaries, err := r.ListInventorySummaries(ctx, p.WarehouseID, &p.SKUID); err == nil && len(summaries) > 0 {
		st = summaries[0].State
	}
	return IntakeReceipt{
		Mode:           IntakeModePreorderQuota,
		Replayed:       true,
		WarehouseID:    p.WarehouseID,
		SKUID:          p.SKUID,
		IntakeRef:      p.IntakeRef,
		IdempotencyKey: p.IdempotencyKey,
		Qty:            p.Qty,
		State:          st,
		Quota:          &qCopy,
	}, true, nil
}

func (r *MySQLRepository) AdjustPoolAllocationTx(ctx context.Context, p AdjustAllocationParams) (SupplyLedger, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return SupplyLedger{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 lock order: bd_warehouses -> bd_skus -> br_inv_sku_supply_state -> br_inv_supply_ledger -> Layer 4 PoolChecker (on tx)
	if _, err := lockWarehouseAndOptionalBinTx(ctx, tx, p.WarehouseID, 0); err != nil {
		return SupplyLedger{}, err
	}
	if _, err := lockAndVerifySKUTx(ctx, tx, p.WarehouseID, p.SKUID, p.Scope); err != nil {
		return SupplyLedger{}, err
	}
	if _, err := upsertAndLockSupplyStateTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor); err != nil {
		return SupplyLedger{}, err
	}
	ledger, err := upsertAndLockSupplyLedgerTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor)
	if err != nil {
		return SupplyLedger{}, err
	}

	row := ledger.ToKernelRow()
	switch p.Direction {
	case AllocDirectionAllocate:
		row, err = row.AllocateToPool(p.Qty)
	case AllocDirectionRecall:
		row, err = row.RecallFromPool(p.Qty)
		if err == nil && row.PoolAllocatedAvailable <= supply.LowStockHardStopThreshold && p.PoolChecker != nil {
			active, checkErr := p.PoolChecker.HasActivePools(ctx, tx, p.WarehouseID, p.SKUID)
			if checkErr != nil {
				return SupplyLedger{}, checkErr
			}
			if active {
				return SupplyLedger{}, ErrActivePoolExists
			}
		}
	default:
		return SupplyLedger{}, fmt.Errorf("%w: unsupported allocation direction %q", ErrInvalidInput, p.Direction)
	}
	if err != nil {
		return SupplyLedger{}, mapKernelSupplyErr(err)
	}
	if err := row.ValidateConservation(); err != nil {
		return SupplyLedger{}, mapKernelSupplyErr(err)
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_inv_supply_ledger
		SET physical_on_hand = ?,
		    unallocated = ?,
		    pool_allocated_available = ?,
		    order_pre_reserved = ?,
		    granted_shippable = ?,
		    locked_in_transfer_or_ship = ?,
		    version = ?,
		    update_by = ?
		WHERE warehouse_id = ? AND sku_id = ?
	`,
		row.PhysicalOnHand, row.Unallocated, row.PoolAllocatedAvailable,
		row.OrderPreReserved, row.GrantedShippable, row.LockedInTransferOrShip,
		row.Version, p.Actor, p.WarehouseID, p.SKUID,
	); err != nil {
		return SupplyLedger{}, err
	}

	if err := tx.Commit(); err != nil {
		return SupplyLedger{}, err
	}
	out := FromKernelRow(row)
	out.UpdateBy = p.Actor
	return out, nil
}

func (r *MySQLRepository) SelectSupplySourceTx(ctx context.Context, p SelectSupplyParams) (SelectSupplyResult, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return SelectSupplyResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 lock order: bd_warehouses -> bd_skus -> br_inv_sku_supply_state -> br_inv_supply_ledger
	// -> br_inv_futures_quota_ledger -> Layer 4 PoolChecker (on tx).
	if _, err := lockWarehouseAndOptionalBinTx(ctx, tx, p.WarehouseID, 0); err != nil {
		return SelectSupplyResult{}, err
	}
	if _, err := lockAndVerifySKUTx(ctx, tx, p.WarehouseID, p.SKUID, p.Scope); err != nil {
		return SelectSupplyResult{}, err
	}
	state, err := upsertAndLockSupplyStateTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor)
	if err != nil {
		return SelectSupplyResult{}, err
	}
	ledger, err := upsertAndLockSupplyLedgerTx(ctx, tx, p.WarehouseID, p.SKUID, p.Actor)
	if err != nil {
		return SelectSupplyResult{}, err
	}

	switch p.SelectedSource {
	case SupplySourceInVault:
		if p.ActiveQuotaRevision != 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: active_quota_revision must be 0 when selected_source is IN_VAULT", ErrInvalidInput)
		}
		if ledger.PhysicalOnHand <= 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: cannot select IN_VAULT with zero physical stock", ErrInsufficientStock)
		}
	case SupplySourcePreorderQuota:
		if p.ActiveQuotaRevision == 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: active_quota_revision is required when selected_source is PREORDER_QUOTA", ErrInvalidInput)
		}
		var qTotal, qRes, qGrant, qFul int64
		var qStatus string
		err := tx.QueryRowContext(ctx, `
			SELECT quota_total, quota_reserved, quota_granted, quota_fulfilled, status
			FROM br_inv_futures_quota_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0
			FOR UPDATE
		`, p.WarehouseID, p.SKUID, p.ActiveQuotaRevision).Scan(&qTotal, &qRes, &qGrant, &qFul, &qStatus)
		if errors.Is(err, sql.ErrNoRows) {
			return SelectSupplyResult{}, fmt.Errorf("%w: quota revision %d not found", ErrNotFound, p.ActiveQuotaRevision)
		}
		if err != nil {
			return SelectSupplyResult{}, err
		}
		if QuotaStatus(qStatus) != QuotaStatusActive {
			return SelectSupplyResult{}, fmt.Errorf("%w: quota revision %d is closed", ErrConflict, p.ActiveQuotaRevision)
		}
		if qTotal-qRes-qGrant-qFul <= 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: quota revision %d has no remaining available quota", ErrInsufficientStock, p.ActiveQuotaRevision)
		}
	default:
		return SelectSupplyResult{}, fmt.Errorf("%w: invalid selected_source %q", ErrInvalidInput, p.SelectedSource)
	}

	// Switching an already selected source (or switching active quota revision) requires stopping active pools first.
	isSwitch := state.SelectedSource != nil &&
		(*state.SelectedSource != p.SelectedSource ||
			(p.SelectedSource == SupplySourcePreorderQuota && state.ActiveQuotaRevision != p.ActiveQuotaRevision))
	if isSwitch && p.PoolChecker != nil {
		active, checkErr := p.PoolChecker.HasActivePools(ctx, tx, p.WarehouseID, p.SKUID)
		if checkErr != nil {
			return SelectSupplyResult{}, checkErr
		}
		if active {
			return SelectSupplyResult{}, ErrActivePoolExists
		}
	}

	beforeCopy := state
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_inv_sku_supply_state
		SET selected_source = ?, active_quota_revision = ?, version = version + 1, update_by = ?
		WHERE warehouse_id = ? AND sku_id = ?
	`, string(p.SelectedSource), p.ActiveQuotaRevision, p.Actor, p.WarehouseID, p.SKUID); err != nil {
		return SelectSupplyResult{}, err
	}

	if err := tx.Commit(); err != nil {
		return SelectSupplyResult{}, err
	}

	after := state
	src := p.SelectedSource
	after.SelectedSource = &src
	after.ActiveQuotaRevision = p.ActiveQuotaRevision
	after.Version++
	after.UpdateBy = p.Actor
	return SelectSupplyResult{
		Before: &beforeCopy,
		After:  after,
		Ledger: ledger,
	}, nil
}

func (r *MySQLRepository) ListInventorySummaries(ctx context.Context, whID idgen.ID, skuID *idgen.ID) ([]SKUInventorySummary, error) {
	query := `
		SELECT s.id, s.sku_code, s.owner_site_code, s.ip_code, s.sku_type, s.display_name,
		       s.grade_entity, s.grade_score, s.grade_label,
		       st.selected_source, st.active_quota_revision, st.latest_quota_revision, st.version, st.update_by, st.updated_at,
		       COALESCE(l.physical_on_hand, 0), COALESCE(l.unallocated, 0), COALESCE(l.pool_allocated_available, 0),
		       COALESCE(l.order_pre_reserved, 0), COALESCE(l.granted_shippable, 0), COALESCE(l.locked_in_transfer_or_ship, 0),
		       COALESCE(l.version, 0), COALESCE(l.update_by, ''), COALESCE(l.updated_at, st.updated_at)
		FROM br_inv_sku_supply_state st
		INNER JOIN bd_skus s ON s.id = st.sku_id AND s.is_delete = 0
		LEFT JOIN br_inv_supply_ledger l ON l.warehouse_id = st.warehouse_id AND l.sku_id = st.sku_id AND l.is_delete = 0
		WHERE st.warehouse_id = ? AND st.is_delete = 0`
	args := []any{whID}
	if skuID != nil {
		query += ` AND st.sku_id = ?`
		args = append(args, *skuID)
	}
	query += ` ORDER BY st.updated_at DESC, st.sku_id ASC`

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]SKUInventorySummary, 0)
	for rows.Next() {
		var item SKUInventorySummary
		var skuType string
		var ge, gl, sel sql.NullString
		var gs sql.NullInt64
		if err := rows.Scan(
			&item.SKUID, &item.SKUCode, &item.OwnerSiteCode, &item.IPCode, &skuType, &item.DisplayName,
			&ge, &gs, &gl,
			&sel, &item.State.ActiveQuotaRevision, &item.State.LatestQuotaRevision, &item.State.Version, &item.State.UpdateBy, &item.State.UpdatedAt,
			&item.Ledger.PhysicalOnHand, &item.Ledger.Unallocated, &item.Ledger.PoolAllocatedAvailable,
			&item.Ledger.OrderPreReserved, &item.Ledger.GrantedShippable, &item.Ledger.LockedInTransferOrShip,
			&item.Ledger.Version, &item.Ledger.UpdateBy, &item.Ledger.UpdatedAt,
		); err != nil {
			return nil, err
		}
		item.SKUType = catalog.SKUType(skuType)
		item.State.WarehouseID = whID
		item.State.SKUID = item.SKUID
		item.Ledger.WarehouseID = whID
		item.Ledger.SKUID = item.SKUID
		if ge.Valid {
			v := ge.String
			item.GradeEntity = &v
		}
		if gs.Valid {
			v := uint16(gs.Int64)
			item.GradeScore = &v
		}
		if gl.Valid {
			v := gl.String
			item.GradeLabel = &v
		}
		if sel.Valid {
			src := SupplySource(sel.String)
			item.State.SelectedSource = &src
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	for i := range out {
		quotas, err := r.listQuotas(ctx, whID, out[i].SKUID)
		if err != nil {
			return nil, err
		}
		out[i].Quotas = quotas
		out[i].PoolPublishReady, out[i].PoolPublishBlockReason = EvaluatePoolPublishReadiness(out[i].State, out[i].Ledger, quotas)
	}
	return out, nil
}

// ListInventorySummariesBySKUs fetches inventory summaries & quotas for a bounded SKU slice in 2 batched queries (zero N+1).
func (r *MySQLRepository) ListInventorySummariesBySKUs(ctx context.Context, whID idgen.ID, skuIDs []idgen.ID) ([]SKUInventorySummary, error) {
	if len(skuIDs) == 0 {
		return []SKUInventorySummary{}, nil
	}
	ph := make([]string, len(skuIDs))
	args := make([]any, 0, len(skuIDs)+1)
	args = append(args, whID)
	for i, id := range skuIDs {
		ph[i] = "?"
		args = append(args, id)
	}
	inClause := strings.Join(ph, ",")
	rows, err := r.db.QueryContext(ctx, `
		SELECT s.id, s.sku_code, s.owner_site_code, s.ip_code, s.sku_type, s.display_name,
		       s.grade_entity, s.grade_score, s.grade_label,
		       st.selected_source, st.active_quota_revision, st.latest_quota_revision, st.version, st.update_by, st.updated_at,
		       COALESCE(l.physical_on_hand, 0), COALESCE(l.unallocated, 0), COALESCE(l.pool_allocated_available, 0),
		       COALESCE(l.order_pre_reserved, 0), COALESCE(l.granted_shippable, 0), COALESCE(l.locked_in_transfer_or_ship, 0),
		       COALESCE(l.version, 0), COALESCE(l.update_by, ''), COALESCE(l.updated_at, st.updated_at)
		FROM br_inv_sku_supply_state st
		INNER JOIN bd_skus s ON s.id = st.sku_id AND s.is_delete = 0
		LEFT JOIN br_inv_supply_ledger l ON l.warehouse_id = st.warehouse_id AND l.sku_id = st.sku_id AND l.is_delete = 0
		WHERE st.warehouse_id = ? AND st.is_delete = 0 AND st.sku_id IN (`+inClause+`)
		ORDER BY st.sku_id ASC`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]SKUInventorySummary, 0, len(skuIDs))
	for rows.Next() {
		var item SKUInventorySummary
		var skuType string
		var ge, gl, sel sql.NullString
		var gs sql.NullInt64
		if err := rows.Scan(
			&item.SKUID, &item.SKUCode, &item.OwnerSiteCode, &item.IPCode, &skuType, &item.DisplayName,
			&ge, &gs, &gl,
			&sel, &item.State.ActiveQuotaRevision, &item.State.LatestQuotaRevision, &item.State.Version, &item.State.UpdateBy, &item.State.UpdatedAt,
			&item.Ledger.PhysicalOnHand, &item.Ledger.Unallocated, &item.Ledger.PoolAllocatedAvailable,
			&item.Ledger.OrderPreReserved, &item.Ledger.GrantedShippable, &item.Ledger.LockedInTransferOrShip,
			&item.Ledger.Version, &item.Ledger.UpdateBy, &item.Ledger.UpdatedAt,
		); err != nil {
			return nil, err
		}
		item.SKUType = catalog.SKUType(skuType)
		item.State.WarehouseID = whID
		item.State.SKUID = item.SKUID
		item.Ledger.WarehouseID = whID
		item.Ledger.SKUID = item.SKUID
		if ge.Valid {
			v := ge.String
			item.GradeEntity = &v
		}
		if gs.Valid {
			v := uint16(gs.Int64)
			item.GradeScore = &v
		}
		if gl.Valid {
			v := gl.String
			item.GradeLabel = &v
		}
		if sel.Valid {
			src := SupplySource(sel.String)
			item.State.SelectedSource = &src
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return out, nil
	}

	// Single batched quota fetch for all returned SKUs (zero N+1)
	qRows, err := r.db.QueryContext(ctx, `
		SELECT warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key,
		       quota_total, quota_reserved, quota_granted, quota_fulfilled,
		       budget_currency, max_budget_minor, budget_precision, status, version,
		       create_by, created_at, updated_at
		FROM br_inv_futures_quota_ledger
		WHERE warehouse_id = ? AND is_delete = 0 AND sku_id IN (`+inClause+`)
		ORDER BY sku_id ASC, supply_revision DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = qRows.Close() }()
	quotasBySKU := make(map[idgen.ID][]FuturesQuotaLedger, len(out))
	for qRows.Next() {
		var q FuturesQuotaLedger
		var st string
		if err := qRows.Scan(
			&q.WarehouseID, &q.SKUID, &q.SupplyRevision, &q.IntakeRef, &q.IdempotencyKey,
			&q.QuotaTotal, &q.QuotaReserved, &q.QuotaGranted, &q.QuotaFulfilled,
			&q.BudgetCurrency, &q.MaxBudgetMinor, &q.BudgetPrecision, &st, &q.Version,
			&q.CreateBy, &q.CreatedAt, &q.UpdatedAt,
		); err != nil {
			return nil, err
		}
		q.Status = QuotaStatus(st)
		q.QuotaAvailable = q.ComputeAvailable()
		quotasBySKU[q.SKUID] = append(quotasBySKU[q.SKUID], q)
	}
	if err := qRows.Err(); err != nil {
		return nil, err
	}

	for i := range out {
		qs := quotasBySKU[out[i].SKUID]
		if qs == nil {
			qs = []FuturesQuotaLedger{}
		}
		out[i].Quotas = qs
		out[i].PoolPublishReady, out[i].PoolPublishBlockReason = EvaluatePoolPublishReadiness(out[i].State, out[i].Ledger, qs)
	}
	return out, nil
}

// ListMaxInStockCostsBySKUs returns max IN_STOCK unit cost grouped by (sku_id, cost_currency, cost_precision).
func (r *MySQLRepository) ListMaxInStockCostsBySKUs(ctx context.Context, whID idgen.ID, skuIDs []idgen.ID) (map[idgen.ID][]MaxInStockCostGroup, error) {
	out := make(map[idgen.ID][]MaxInStockCostGroup, len(skuIDs))
	if len(skuIDs) == 0 {
		return out, nil
	}
	ph := make([]string, len(skuIDs))
	args := make([]any, 0, len(skuIDs)+1)
	args = append(args, whID)
	for i, id := range skuIDs {
		ph[i] = "?"
		args = append(args, id)
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT sku_id, cost_currency, cost_precision, MAX(unit_cost_minor)
		FROM br_inv_stock_lots
		WHERE warehouse_id = ? AND status = 'IN_STOCK' AND is_delete = 0 AND sku_id IN (`+strings.Join(ph, ",")+`)
		GROUP BY sku_id, cost_currency, cost_precision`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var g MaxInStockCostGroup
		if err := rows.Scan(&g.SKUID, &g.CostCurrency, &g.CostPrecision, &g.MaxUnitMinor); err != nil {
			return nil, err
		}
		out[g.SKUID] = append(out[g.SKUID], g)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) listQuotas(ctx context.Context, whID, skuID idgen.ID) ([]FuturesQuotaLedger, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key,
		       quota_total, quota_reserved, quota_granted, quota_fulfilled,
		       budget_currency, max_budget_minor, budget_precision, status, version,
		       create_by, created_at, updated_at
		FROM br_inv_futures_quota_ledger
		WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
		ORDER BY supply_revision DESC
	`, whID, skuID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]FuturesQuotaLedger, 0)
	for rows.Next() {
		var q FuturesQuotaLedger
		var st string
		if err := rows.Scan(
			&q.WarehouseID, &q.SKUID, &q.SupplyRevision, &q.IntakeRef, &q.IdempotencyKey,
			&q.QuotaTotal, &q.QuotaReserved, &q.QuotaGranted, &q.QuotaFulfilled,
			&q.BudgetCurrency, &q.MaxBudgetMinor, &q.BudgetPrecision, &st, &q.Version,
			&q.CreateBy, &q.CreatedAt, &q.UpdatedAt,
		); err != nil {
			return nil, err
		}
		q.Status = QuotaStatus(st)
		q.QuotaAvailable = q.ComputeAvailable()
		out = append(out, q)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) ListLotsBySKU(ctx context.Context, whID, skuID idgen.ID, status string, limit int) ([]StockLot, error) {
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	wantStatus := strings.ToUpper(strings.TrimSpace(status))
	query := `
		SELECT l.id, l.warehouse_id, l.sku_id, l.bin_id, b.bin_code, s.sku_code, s.display_name, s.owner_site_code,
		       l.grade_entity, l.cert_number, l.intake_ref, l.idempotency_key, l.unit_seq, l.allocated_to_pool_qty,
		       l.cost_currency, l.unit_cost_minor, l.cost_precision, l.allocated_vault_item_id,
		       l.status, l.create_by, l.created_at, l.updated_at
		FROM br_inv_stock_lots l
		INNER JOIN bd_warehouse_bins b ON b.id = l.bin_id
		INNER JOIN bd_skus s ON s.id = l.sku_id
		WHERE l.warehouse_id = ? AND l.sku_id = ? AND l.is_delete = 0
	`
	args := []any{whID, skuID}
	if wantStatus != "" && wantStatus != "ALL" {
		query += " AND l.status = ?"
		args = append(args, wantStatus)
	}
	query += " ORDER BY l.id DESC LIMIT ?"
	args = append(args, limit)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	return scanJoinedStockLots(rows)
}

func (r *MySQLRepository) LookupLotByCert(ctx context.Context, whID idgen.ID, gradeEntity, certNumber string) (StockLot, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT l.id, l.warehouse_id, l.sku_id, l.bin_id, b.bin_code, s.sku_code, s.display_name, s.owner_site_code,
		       l.grade_entity, l.cert_number, l.intake_ref, l.idempotency_key, l.unit_seq, l.allocated_to_pool_qty,
		       l.cost_currency, l.unit_cost_minor, l.cost_precision, l.allocated_vault_item_id,
		       l.status, l.create_by, l.created_at, l.updated_at
		FROM br_inv_stock_lots l
		INNER JOIN bd_warehouse_bins b ON b.id = l.bin_id
		INNER JOIN bd_skus s ON s.id = l.sku_id
		WHERE l.warehouse_id = ? AND l.grade_entity = ? AND l.cert_number = ? AND l.is_delete = 0
		LIMIT 1
	`, whID, gradeEntity, normalizeCertNumber(certNumber))
	if err != nil {
		return StockLot{}, err
	}
	defer func() { _ = rows.Close() }()

	lots, err := scanJoinedStockLots(rows)
	if err != nil {
		return StockLot{}, err
	}
	if len(lots) == 0 {
		return StockLot{}, ErrNotFound
	}
	return lots[0], nil
}

func validateSpotCertsForSKU(sku SKUBasic, qty int64, certs []string) error {
	if sku.SKUType == catalog.SKUTypeGradedCard {
		if sku.GradeEntity == nil || strings.TrimSpace(*sku.GradeEntity) == "" {
			return fmt.Errorf("%w: graded SKU missing grade_entity", ErrInvalidInput)
		}
		if int64(len(certs)) != qty {
			return fmt.Errorf("%w: GRADED_CARD requires exact cert_numbers matching qty (%d)", ErrInvalidInput, qty)
		}
		return nil
	}
	if len(certs) > 0 {
		return fmt.Errorf("%w: cert_numbers are only allowed for GRADED_CARD SKUs", ErrInvalidInput)
	}
	return nil
}

func mapKernelSupplyErr(err error) error {
	switch {
	case errors.Is(err, supply.ErrInsufficientStock):
		return ErrInsufficientStock
	case errors.Is(err, supply.ErrInvalidQuantity), errors.Is(err, supply.ErrInvalidKey):
		return fmt.Errorf("%w: %v", ErrInvalidInput, err)
	default:
		return err
	}
}

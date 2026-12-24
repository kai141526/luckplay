package fulfillment

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/modules/shipping"
	"luckplay-core-server/internal/modules/shipping/calculator"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

var reCertNo = regexp.MustCompile(`^[A-Za-z0-9-]{6,20}$`)

type ConfigProvider interface {
	GetActiveSite(ctx context.Context, siteCode string) (shipping.SiteContext, error)
	GetActiveFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (cashier.FXSnapshot, bool, error)
}

type Service struct {
	db          *sql.DB
	cfg         ConfigProvider
	logistics   BlindLogisticsClient
	vaultDisp   *vaultdisp.Service
	idGen       *idgen.Generator
	clock       func() time.Time
	benefitPort mktport.ShippingBenefitPort
}

func (s *Service) SetBenefitPort(p mktport.ShippingBenefitPort) {
	s.benefitPort = p
}

func NewService(db *sql.DB, cfg ConfigProvider, logistics BlindLogisticsClient, vd *vaultdisp.Service, idGen *idgen.Generator, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if vd == nil {
		vd = vaultdisp.NewService()
	}
	return &Service{
		db:        db,
		cfg:       cfg,
		logistics: logistics,
		vaultDisp: vd,
		idGen:     idGen,
		clock:     clock,
	}
}

func generateRef(prefix string, nowUTC time.Time) (string, error) {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%s%s", prefix, nowUTC.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(b[:]))), nil
}

func localMinorToMicroUSD(amountMinor int64, displayDecimals uint8, sellRateMicro int64) int64 {
	if amountMinor <= 0 || sellRateMicro <= 0 {
		return 0
	}
	// micro_usd = ceil(amountMinor * 10^12 / (10^decimals * sellRateMicro))
	pow10 := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(displayDecimals)), nil)
	num := new(big.Int).Mul(big.NewInt(amountMinor), big.NewInt(1_000_000_000_000))
	den := new(big.Int).Mul(pow10, big.NewInt(sellRateMicro))
	num.Add(num, new(big.Int).Sub(den, big.NewInt(1)))
	res := new(big.Int).Quo(num, den).Int64()
	if res < 1 {
		res = 1
	}
	return res
}

func isItemReadyForShipment(st shipping.ItemSupplyStatus) bool {
	return st == shipping.ItemReadyInVault || st == shipping.ItemArrivedVerified || st == shipping.ItemShortageReplaced
}

func isMySQLDuplicateKeyErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

func resolvePreferredRail(activePrimaryRail sql.NullString) string {
	if activePrimaryRail.Valid {
		r := strings.ToUpper(strings.TrimSpace(activePrimaryRail.String))
		if r == string(solvency.RailFiat) || r == string(solvency.RailCryptoUSDT) {
			return r
		}
	}
	return string(solvency.RailFiat)
}

func lockSiteSolvencyStrictTx(ctx context.Context, tx *sql.Tx, siteCode string) (solvency.SiteState, error) {
	var st solvency.SiteState
	var recOnly uint8
	err := tx.QueryRowContext(ctx, `
		SELECT site_code, unencumbered_reserve_micro_usd,
		       eligible_kept_ceiling_micro_usd, locked_promo_ceiling_micro_usd,
		       order_pre_reserved_micro_usd, inflight_payouts_micro_usd,
		       hold_payables_micro_usd, unprocured_futures_exposure_micro_usd,
		       reconcile_only, version
		FROM br_treasury_solvency
		WHERE site_code = ? AND is_delete = 0
		FOR UPDATE`, siteCode).Scan(
		&st.SiteCode,
		&st.UnencumberedReserveMicroUSD,
		&st.EligibleKeptCeilingMicroUSD,
		&st.LockedPromoCeilingMicroUSD,
		&st.OrderPreReservedMicroUSD,
		&st.InflightPayoutsMicroUSD,
		&st.HoldPayablesMicroUSD,
		&st.UnprocuredFuturesExposureMicroUSD,
		&recOnly,
		&st.Version,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return solvency.SiteState{}, fmt.Errorf("%w: br_treasury_solvency missing for site %s", ErrSolvencyInvariant, siteCode)
		}
		return solvency.SiteState{}, err
	}
	st.ReconcileOnly = recOnly == 1
	return st, nil
}

// deductRailCoverTx strictly locks br_rail_cover_buckets in rail ASC order (T0-1 Layer 5)
// and deducts amountMicro from preferredRail first (spilling remainder to other rail if user switched rails).
// Returns solvency.ErrNegativeBucket if total committed liability across site rails is insufficient (zero silent clamps).
func deductRailCoverTx(ctx context.Context, tx *sql.Tx, siteCode, preferredRail string, amountMicro int64, actor string, now time.Time) error {
	if amountMicro <= 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT rail, committed_liability_micro_usd
		FROM br_rail_cover_buckets
		WHERE site_code = ? AND is_delete = 0
		ORDER BY rail ASC
		FOR UPDATE`, siteCode)
	if err != nil {
		return err
	}
	type railRow struct {
		rail      string
		committed int64
	}
	var buckets []railRow
	for rows.Next() {
		var rr railRow
		if err := rows.Scan(&rr.rail, &rr.committed); err != nil {
			_ = rows.Close()
			return err
		}
		buckets = append(buckets, rr)
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	orderedIdx := make([]int, 0, len(buckets))
	for i, b := range buckets {
		if b.rail == preferredRail {
			orderedIdx = append(orderedIdx, i)
		}
	}
	for i, b := range buckets {
		if b.rail != preferredRail {
			orderedIdx = append(orderedIdx, i)
		}
	}

	remaining := amountMicro
	for _, idx := range orderedIdx {
		if remaining <= 0 {
			break
		}
		deduct := buckets[idx].committed
		if deduct > remaining {
			deduct = remaining
		}
		if deduct <= 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_rail_cover_buckets
			SET committed_liability_micro_usd = committed_liability_micro_usd - ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND rail = ? AND is_delete = 0`,
			deduct, actor, now, siteCode, buckets[idx].rail); err != nil {
			return err
		}
		remaining -= deduct
	}
	if remaining > 0 {
		return fmt.Errorf("%w: rail cover buckets short by %d micro_usd for site %s", solvency.ErrNegativeBucket, remaining, siteCode)
	}
	return nil
}

// addRailCoverLiabilityTx locks br_rail_cover_buckets(site_code, rail) without ever auto-inserting a 0-reserve row,
// optionally enforces Dual 110% Cover (Site Cover >= 110% AND Rail Cover >= 110%), and increments committed liability.
func addRailCoverLiabilityTx(ctx context.Context, tx *sql.Tx, siteCode, rail string, amountMicro int64, enforce110Cover bool, siteSol solvency.SiteState, actor string, now time.Time) error {
	if amountMicro < 0 {
		return solvency.ErrInvalidAmount
	}
	var bucket solvency.RailCoverBucket
	var railStr string
	err := tx.QueryRowContext(ctx, `
		SELECT site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, version
		FROM br_rail_cover_buckets
		WHERE site_code = ? AND rail = ? AND is_delete = 0
		FOR UPDATE`, siteCode, rail).Scan(
		&bucket.SiteCode, &railStr, &bucket.UnencumberedReserveMicroUSD, &bucket.CommittedLiabilityMicroUSD, &bucket.Version,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			if enforce110Cover {
				return ErrSolvencyGuardHold
			}
			return fmt.Errorf("%w: br_rail_cover_buckets missing for (%s,%s)", ErrSolvencyInvariant, siteCode, rail)
		}
		return err
	}
	bucket.Rail = solvency.Rail(railStr)

	nextBucket := bucket
	nextBucket.CommittedLiabilityMicroUSD += amountMicro
	if enforce110Cover {
		if !siteSol.HasSufficientCover() || !nextBucket.HasSufficientCover() {
			return ErrSolvencyGuardHold
		}
	}
	if amountMicro == 0 {
		return nil
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE br_rail_cover_buckets
		SET committed_liability_micro_usd = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND rail = ? AND is_delete = 0`,
		nextBucket.CommittedLiabilityMicroUSD, actor, now, siteCode, rail)
	return err
}

// ListProcurementTasks lists procurement tasks for Admin (zero plaintext PII).
func (s *Service) ListProcurementTasks(ctx context.Context, siteCode, tab string, limit int) ([]ProcurementTask, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var statusClause string
	switch strings.ToLower(strings.TrimSpace(tab)) {
	case "active":
		statusClause = ` AND t.status IN ('TO_BUY','BOUGHT','SHORTAGE_PENDING_CHOICE')`
	case "done":
		statusClause = ` AND t.status IN ('ARRIVED_VERIFIED','SHORTAGE_REPLACED','SHORTAGE_CLOSED')`
	default:
		statusClause = ""
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.id, t.task_no, t.parcel_id, p.parcel_ref, t.parcel_item_id, t.vault_item_id,
		       p.user_id, u.public_uid, t.sku_id, t.sku_code, t.sku_name, t.sku_type,
		       t.site_code, t.warehouse_id, t.budget_currency, t.max_budget_minor,
		       COALESCE(sp.approved_fmv_minor, t.max_budget_minor) AS live_fmv_minor,
		       t.actual_purchase_minor, COALESCE(t.verified_cert_no, ''), t.sla_deadline_at,
		       t.bought_at, t.arrived_at, t.shortage_reason, t.status, t.version, t.created_at, t.updated_at
		FROM br_procurement_tasks t
		JOIN br_shipment_parcels p ON p.id = t.parcel_id
		JOIN bd_users u ON u.id = p.user_id
		LEFT JOIN bd_sku_site_prices sp ON sp.sku_id = t.sku_id AND sp.site_code = t.site_code AND sp.is_delete = 0
		WHERE t.site_code = ? AND t.is_delete = 0`+statusClause+`
		ORDER BY t.id DESC LIMIT ?`, siteCode, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]ProcurementTask, 0, 16)
	for rows.Next() {
		var t ProcurementTask
		var actual sql.NullInt64
		var boughtAt, arrivedAt sql.NullTime
		var st string
		if err := rows.Scan(
			&t.ID, &t.TaskNo, &t.ParcelID, &t.ParcelRef, &t.ParcelItemID, &t.VaultItemID,
			&t.UserID, &t.UserPublicUID, &t.SKUID, &t.SKUCode, &t.SKUName, &t.SKUType,
			&t.SiteCode, &t.WarehouseID, &t.BudgetCurrency, &t.MaxBudgetMinor, &t.LiveFMVMinor,
			&actual, &t.VerifiedCertNo, &t.SLADeadlineAt,
			&boughtAt, &arrivedAt, &t.ShortageReason, &st, &t.Version, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if actual.Valid {
			v := actual.Int64
			t.ActualPurchaseMinor = &v
		}
		if boughtAt.Valid {
			tm := boughtAt.Time.UTC()
			t.BoughtAt = &tm
		}
		if arrivedAt.Valid {
			tm := arrivedAt.Time.UTC()
			t.ArrivedAt = &tm
		}
		t.Status = TaskStatus(st)
		t.SLADeadlineAt = t.SLADeadlineAt.UTC()
		t.CreatedAt = t.CreatedAt.UTC()
		t.UpdatedAt = t.UpdatedAt.UTC()
		out = append(out, t)
	}
	return out, rows.Err()
}

// ConfirmTaskBought executes Step 1 of two-step procurement: budget check + TO_BUY -> BOUGHT.
func (s *Service) ConfirmTaskBought(ctx context.Context, siteCode string, taskID idgen.ID, req ConfirmBoughtRequest, actor string) (ProcurementTask, error) {
	if req.ActualPurchaseMinor <= 0 {
		return ProcurementTask{}, fmt.Errorf("%w: actual_purchase_minor must be > 0", ErrInvalidInput)
	}
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()

	var parcelID, parcelItemID idgen.ID
	if err := s.db.QueryRowContext(ctx, `
		SELECT parcel_id, parcel_item_id FROM br_procurement_tasks
		WHERE id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`, taskID, siteCode).Scan(&parcelID, &parcelItemID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ProcurementTask{}, ErrTaskNotFound
		}
		return ProcurementTask{}, err
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return ProcurementTask{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 2] br_shipment_parcels -> br_shipment_parcel_items -> br_procurement_tasks
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM br_shipment_parcels WHERE id = ? FOR UPDATE`, parcelID).Scan(&dummy); err != nil {
		return ProcurementTask{}, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM br_shipment_parcel_items WHERE id = ? FOR UPDATE`, parcelItemID).Scan(&dummy); err != nil {
		return ProcurementTask{}, err
	}
	var st string
	var maxBudget int64
	if err := tx.QueryRowContext(ctx, `SELECT status, max_budget_minor FROM br_procurement_tasks WHERE id = ? FOR UPDATE`, taskID).Scan(&st, &maxBudget); err != nil {
		return ProcurementTask{}, ErrTaskNotFound
	}
	if TaskStatus(st) != TaskToBuy {
		return ProcurementTask{}, fmt.Errorf("%w: task status is %s, expected TO_BUY", ErrInvalidTransition, st)
	}
	if req.ActualPurchaseMinor > maxBudget && !req.AllowOverBudget {
		return ProcurementTask{}, ErrBudgetExceeded
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_procurement_tasks
		SET status = 'BOUGHT', actual_purchase_minor = ?, bought_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'TO_BUY'`,
		req.ActualPurchaseMinor, now, actor, now, taskID); err != nil {
		return ProcurementTask{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcel_items
		SET supply_status = 'PROCUREMENT_BOUGHT', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, now, parcelItemID); err != nil {
		return ProcurementTask{}, err
	}
	if err := tx.Commit(); err != nil {
		return ProcurementTask{}, err
	}
	return s.getTaskByID(ctx, taskID)
}

// ConfirmTaskArrival executes Step 2 of two-step procurement:
// - Verifies graded card cert_no (6..20 chars, globally unique across br_inv_stock_lots & br_procurement_tasks).
// - Marks task ARRIVED_VERIFIED and item ARRIVED_VERIFIED.
// - Unlocks parcel to UNREDEEMED ONLY when ALL active items in the parcel are ready!
func (s *Service) ConfirmTaskArrival(ctx context.Context, siteCode string, taskID idgen.ID, req ConfirmArrivalRequest, actor string) (ProcurementTask, error) {
	if !req.VerifiedCheck {
		return ProcurementTask{}, fmt.Errorf("%w: verified_check must be confirmed", ErrInvalidInput)
	}
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()

	var parcelID, parcelItemID idgen.ID
	if err := s.db.QueryRowContext(ctx, `
		SELECT parcel_id, parcel_item_id FROM br_procurement_tasks
		WHERE id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`, taskID, siteCode).Scan(&parcelID, &parcelItemID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ProcurementTask{}, ErrTaskNotFound
		}
		return ProcurementTask{}, err
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return ProcurementTask{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 2] br_shipment_parcels -> br_shipment_parcel_items(id ASC) -> br_procurement_tasks
	var pStatusStr string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM br_shipment_parcels WHERE id = ? FOR UPDATE`, parcelID).Scan(&pStatusStr); err != nil {
		return ProcurementTask{}, err
	}
	piRows, err := tx.QueryContext(ctx, `
		SELECT id, item_active, supply_status
		FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, parcelID)
	if err != nil {
		return ProcurementTask{}, err
	}
	type piInfo struct {
		ID     idgen.ID
		Active bool
		Status shipping.ItemSupplyStatus
	}
	var allItems []piInfo
	for piRows.Next() {
		var r piInfo
		var act uint8
		var st string
		if err := piRows.Scan(&r.ID, &act, &st); err != nil {
			_ = piRows.Close()
			return ProcurementTask{}, err
		}
		r.Active = act == 1
		r.Status = shipping.ItemSupplyStatus(st)
		allItems = append(allItems, r)
	}
	_ = piRows.Close()

	var taskStatusStr, skuType string
	if err := tx.QueryRowContext(ctx, `SELECT status, sku_type FROM br_procurement_tasks WHERE id = ? FOR UPDATE`, taskID).Scan(&taskStatusStr, &skuType); err != nil {
		return ProcurementTask{}, ErrTaskNotFound
	}
	if TaskStatus(taskStatusStr) != TaskBought {
		return ProcurementTask{}, fmt.Errorf("%w: task status is %s, expected BOUGHT", ErrInvalidTransition, taskStatusStr)
	}

	normCert := strings.ToUpper(strings.TrimSpace(req.VerifiedCertNo))
	if skuType == "GRADED_CARD" {
		if !reCertNo.MatchString(normCert) {
			return ProcurementTask{}, ErrCertNoRequired
		}
	}
	if normCert != "" {
		// Anti-duplicate cert check across both warehouse stock lots and other verified procurement tasks
		var dupLot int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_inv_stock_lots WHERE cert_number = ? AND is_delete = 0`, normCert).Scan(&dupLot); err != nil {
			return ProcurementTask{}, err
		}
		var dupProc int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_procurement_tasks WHERE verified_cert_no = ? AND id <> ? AND is_delete = 0`, normCert, taskID).Scan(&dupProc); err != nil {
			return ProcurementTask{}, err
		}
		if dupLot > 0 || dupProc > 0 {
			return ProcurementTask{}, ErrDuplicateCertNo
		}
	}

	var certArg any
	if normCert != "" {
		certArg = normCert
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_procurement_tasks
		SET status = 'ARRIVED_VERIFIED', verified_cert_no = ?, arrived_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'BOUGHT'`, certArg, now, actor, now, taskID); err != nil {
		if isMySQLDuplicateKeyErr(err) {
			return ProcurementTask{}, ErrDuplicateCertNo
		}
		return ProcurementTask{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcel_items
		SET supply_status = 'ARRIVED_VERIFIED', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, now, parcelItemID); err != nil {
		return ProcurementTask{}, err
	}

	// Check whether ALL active items in this parcel are now ready
	allReady := true
	activeCount := 0
	for _, it := range allItems {
		if !it.Active {
			continue
		}
		activeCount++
		st := it.Status
		if it.ID == parcelItemID {
			st = shipping.ItemArrivedVerified
		}
		if !isItemReadyForShipment(st) {
			allReady = false
			break
		}
	}
	if allReady && activeCount > 0 && shipping.ParcelStatus(pStatusStr) == shipping.ParcelAwaitingProcurement {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_shipment_parcels
			SET status = 'UNREDEEMED', claim_status = 'UNREDEEMED', version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND status = 'AWAITING_PROCUREMENT'`, actor, now, parcelID); err != nil {
			return ProcurementTask{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return ProcurementTask{}, err
	}
	return s.getTaskByID(ctx, taskID)
}

// ReportTaskShortage flags a procurement task as out-of-stock, creates a br_compensation_payables record
// valued at max(frozen_fmv_minor, live_fmv_minor), and updates br_treasury_solvency hold_payables_micro_usd.
func (s *Service) ReportTaskShortage(ctx context.Context, siteCode string, taskID idgen.ID, req ReportShortageRequest, actor string) (CompensationPayableView, error) {
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		reason = "PROCUREMENT_OUT_OF_STOCK"
	}
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()

	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return CompensationPayableView{}, ErrSiteUnavailable
	}
	fxSnap, fxOK, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return CompensationPayableView{}, err
	}
	if !fxOK {
		return CompensationPayableView{}, ErrFXRateUnavailable
	}

	// Pre-lookup IDs & live FMV
	var parcelID, parcelItemID, vaultItemID, skuID, userID idgen.ID
	if err := s.db.QueryRowContext(ctx, `
		SELECT t.parcel_id, t.parcel_item_id, t.vault_item_id, t.sku_id, p.user_id
		FROM br_procurement_tasks t
		JOIN br_shipment_parcels p ON p.id = t.parcel_id
		WHERE t.id = ? AND t.site_code = ? AND t.is_delete = 0 LIMIT 1`,
		taskID, siteCode).Scan(&parcelID, &parcelItemID, &vaultItemID, &skuID, &userID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CompensationPayableView{}, ErrTaskNotFound
		}
		return CompensationPayableView{}, err
	}

	var liveFMV int64
	if err := s.db.QueryRowContext(ctx, `
		SELECT approved_fmv_minor FROM bd_sku_site_prices
		WHERE sku_id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`, skuID, siteCode).Scan(&liveFMV); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return CompensationPayableView{}, err
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return CompensationPayableView{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users(id) FIRST to resolve active_primary_rail for rail cover conservation
	var activePrimaryRail sql.NullString
	if err := tx.QueryRowContext(ctx, `
		SELECT active_primary_rail FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&activePrimaryRail); err != nil {
		return CompensationPayableView{}, err
	}
	preferredRail := resolvePreferredRail(activePrimaryRail)

	// [T0-1 Layer 2] br_shipment_parcels -> br_shipment_parcel_items -> br_procurement_tasks
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM br_shipment_parcels WHERE id = ? FOR UPDATE`, parcelID).Scan(&dummy); err != nil {
		return CompensationPayableView{}, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM br_shipment_parcel_items WHERE id = ? FOR UPDATE`, parcelItemID).Scan(&dummy); err != nil {
		return CompensationPayableView{}, err
	}
	var taskSt string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM br_procurement_tasks WHERE id = ? FOR UPDATE`, taskID).Scan(&taskSt); err != nil {
		return CompensationPayableView{}, ErrTaskNotFound
	}
	if TaskStatus(taskSt) != TaskToBuy && TaskStatus(taskSt) != TaskBought {
		return CompensationPayableView{}, fmt.Errorf("%w: cannot mark shortage from status %s", ErrInvalidTransition, taskSt)
	}

	// [T0-1 Layer 3] br_vault_items(id)
	lockedItems, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, userID, []idgen.ID{vaultItemID})
	if err != nil || len(lockedItems) != 1 {
		return CompensationPayableView{}, ErrTaskNotFound
	}
	vIt := lockedItems[0]

	// [T0-1 Layer 5] br_treasury_solvency(site_code) -> br_rail_cover_buckets(rail ASC)
	siteSol, err := lockSiteSolvencyStrictTx(ctx, tx, siteCode)
	if err != nil {
		return CompensationPayableView{}, err
	}
	if siteSol.ReconcileOnly {
		return CompensationPayableView{}, ErrReconcileOnlyFreeze
	}

	frozenFMV := int64(vIt.FrozenFMVMinor)
	if liveFMV <= 0 {
		liveFMV = frozenFMV
	}
	compMinor := frozenFMV
	if liveFMV > compMinor {
		compMinor = liveFMV
	}
	compMicroUSD := localMinorToMicroUSD(compMinor, site.DisplayDecimals, fxSnap.SellRateMicro)
	if int64(vIt.CompiledMaxCashMicroUSD) > compMicroUSD {
		compMicroUSD = int64(vIt.CompiledMaxCashMicroUSD)
	}

	deductKept := int64(vIt.CompiledMaxCashMicroUSD)
	deductFut := int64(0)
	if vIt.HoldsPreorderQuota {
		deductFut = int64(vIt.OutOfStockCompMicroUSD)
	}
	if siteSol.EligibleKeptCeilingMicroUSD < deductKept || siteSol.UnprocuredFuturesExposureMicroUSD < deductFut {
		return CompensationPayableView{}, fmt.Errorf("%w: insufficient solvency ceiling on shortage (kept=%d<%d, futures=%d<%d)",
			solvency.ErrNegativeBucket, siteSol.EligibleKeptCeilingMicroUSD, deductKept, siteSol.UnprocuredFuturesExposureMicroUSD, deductFut)
	}

	payableID, err := s.idGen.NextID()
	if err != nil {
		return CompensationPayableView{}, err
	}
	payableNo, err := generateRef("CMP", now)
	if err != nil {
		return CompensationPayableView{}, err
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_compensation_payables (
			id, payable_no, source_type, source_ref_id, site_code, user_id, parcel_id, vault_item_id,
			currency, frozen_fmv_minor, live_fmv_minor, amount_minor, amount_micro_usd,
			freight_refund_minor, insurance_refund_minor, voucher_refund_action,
			choice, status, payout_order_id, choice_idempotency_key, settled_at,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'PROCUREMENT_SHORTAGE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'NONE', 'PENDING', 'AWAITING_CHOICE', NULL, NULL, NULL, 1, 0, ?, ?, ?, ?)`,
		payableID, payableNo, taskID, siteCode, userID, parcelID, vaultItemID,
		vIt.Currency, frozenFMV, liveFMV, compMinor, compMicroUSD,
		actor, actor, now, now); err != nil {
		return CompensationPayableView{}, err
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_procurement_tasks
		SET status = 'SHORTAGE_PENDING_CHOICE', shortage_reason = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, reason, actor, now, taskID); err != nil {
		return CompensationPayableView{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcel_items
		SET supply_status = 'SHORTAGE_WAIT_CHOICE', version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, now, parcelItemID); err != nil {
		return CompensationPayableView{}, err
	}

	// Move liability from kept/futures into hold_payables_micro_usd and deduct drawn rail cover (strict conservation)
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_solvency
		SET eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd - ?,
		    unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd - ?,
		    hold_payables_micro_usd = hold_payables_micro_usd + ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND is_delete = 0`, deductKept, deductFut, compMicroUSD, actor, now, siteCode); err != nil {
		return CompensationPayableView{}, err
	}
	if err := deductRailCoverTx(ctx, tx, siteCode, preferredRail, deductKept, actor, now); err != nil {
		return CompensationPayableView{}, err
	}

	// Emit S8.5 light outbox event for player urgent inbox notification (zero PII, async consumer never blocks TX)
	if err := s.insertOutboxTx(ctx, tx, siteCode, "COMPENSATION_PAYABLE", payableNo, "SHORTAGE_CHOICE_REQUIRED", "outbox:shortage_choice:"+payableID.String(), map[string]any{
		"site_code":    siteCode,
		"user_id":      userID.String(),
		"parcel_id":    parcelID.String(),
		"payable_id":   payableID.String(),
		"payable_no":   payableNo,
		"amount_minor": compMinor,
		"currency":     vIt.Currency,
	}, actor, now); err != nil {
		return CompensationPayableView{}, err
	}

	if err := tx.Commit(); err != nil {
		return CompensationPayableView{}, err
	}
	return s.getPayableByID(ctx, payableID)
}

// ListAdminParcels returns zero-PII fulfillment parcels for Admin workbench.
func (s *Service) ListAdminParcels(ctx context.Context, siteCode, tab string, limit int) ([]AdminParcelView, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var statusClause string
	switch strings.ToLower(strings.TrimSpace(tab)) {
	case "pending":
		statusClause = ` AND p.status IN ('PENDING_PAYMENT','AWAITING_PROCUREMENT','UNREDEEMED','REDEEMED')`
	case "dispatched":
		statusClause = ` AND p.status IN ('SHIPPED','CANCELLED_UNPAID','CANCELLED_SHORTAGE')`
	default:
		statusClause = ""
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT p.id, p.parcel_ref, p.site_code, p.user_id, u.public_uid, p.warehouse_id,
		       p.postal_code, p.zone_code, p.item_count, p.slot_units_total, p.box_count, p.piece_count,
		       p.currency, p.payable_fee_minor, p.refunded_freight_minor, p.refunded_insurance_minor,
		       p.payment_kind, p.claim_token_hint, p.claim_status,
		       p.tracking_no, p.carrier_code, p.actual_carrier_cost_minor, p.carrier_cost_currency,
		       p.shipped_at, p.status, p.created_at, p.updated_at
		FROM br_shipment_parcels p
		JOIN bd_users u ON u.id = p.user_id
		WHERE p.site_code = ? AND p.is_delete = 0`+statusClause+`
		ORDER BY p.id DESC LIMIT ?`, siteCode, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	parcels := make([]AdminParcelView, 0, 16)
	parcelIDs := make([]idgen.ID, 0, 16)
	for rows.Next() {
		var p AdminParcelView
		var claimSt, stStr string
		var shippedAt sql.NullTime
		if err := rows.Scan(
			&p.ID, &p.ParcelRef, &p.SiteCode, &p.UserID, &p.UserPublicUID, &p.WarehouseID,
			&p.PostalCode, &p.ZoneCode, &p.ItemCount, &p.SlotUnitsTotal, &p.BoxCount, &p.PieceCount,
			&p.Currency, &p.PayableFeeMinor, &p.RefundedFreightMinor, &p.RefundedInsuranceMinor,
			&p.PaymentKind, &p.ClaimTokenHint, &claimSt,
			&p.TrackingNo, &p.CarrierCode, &p.ActualCarrierCostMinor, &p.CarrierCostCurrency,
			&shippedAt, &stStr, &p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		p.ClaimStatus = shipping.ClaimStatus(claimSt)
		p.Status = shipping.ParcelStatus(stStr)
		if shippedAt.Valid {
			tm := shippedAt.Time.UTC()
			p.ShippedAt = &tm
		}
		p.CreatedAt = p.CreatedAt.UTC()
		p.UpdatedAt = p.UpdatedAt.UTC()
		p.Items = []AdminParcelItem{}
		parcels = append(parcels, p)
		parcelIDs = append(parcelIDs, p.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(parcelIDs) == 0 {
		return parcels, nil
	}

	// Batch load parcel items (zero N+1)
	placeholders := make([]string, len(parcelIDs))
	args := make([]any, len(parcelIDs))
	for i, id := range parcelIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	iRows, err := s.db.QueryContext(ctx, `
		SELECT id, parcel_id, vault_item_id, item_active, supply_source, supply_status,
		       allocated_insurance_minor, sku_code, sku_name, sku_type, frozen_fmv_minor, front_image_url
		FROM br_shipment_parcel_items
		WHERE parcel_id IN (`+strings.Join(placeholders, ",")+`) AND is_delete = 0
		ORDER BY id ASC`, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = iRows.Close() }()

	itemsByParcel := make(map[idgen.ID][]AdminParcelItem, len(parcelIDs))
	for iRows.Next() {
		var it AdminParcelItem
		var pid idgen.ID
		var act uint8
		var supSt string
		if err := iRows.Scan(
			&it.ID, &pid, &it.VaultItemID, &act, &it.SupplySource, &supSt,
			&it.AllocatedInsuranceMinor, &it.SKUCode, &it.SKUName, &it.SKUType, &it.FrozenFMVMinor, &it.FrontImageURL,
		); err != nil {
			return nil, err
		}
		it.ItemActive = act == 1
		it.SupplyStatus = shipping.ItemSupplyStatus(supSt)
		itemsByParcel[pid] = append(itemsByParcel[pid], it)
	}
	if err := iRows.Err(); err != nil {
		return nil, err
	}

	for i := range parcels {
		items := itemsByParcel[parcels[i].ID]
		parcels[i].Items = items
		activeCnt := 0
		allReady := true
		for _, it := range items {
			if !it.ItemActive {
				continue
			}
			activeCnt++
			if !isItemReadyForShipment(it.SupplyStatus) {
				allReady = false
			}
			if it.SupplyStatus == shipping.ItemPendingProcurement || it.SupplyStatus == shipping.ItemProcurementBought {
				parcels[i].PendingProcurementCount++
			}
			if it.SupplyStatus == shipping.ItemShortageWaitChoice {
				parcels[i].AwaitingShortageChoice++
			}
		}
		parcels[i].AllActiveItemsReady = activeCnt > 0 && allReady
	}
	return parcels, nil
}

// DispatchBlind3PLRedeem dispatches an UNREDEEMED (all-ready) parcel to Zone 4 :8444 mock blind-3PL terminal
// using §5.10 lock-free external S2S call, and transitions claim_status & status to REDEEMED.
// Zero recipient plaintext ever returns to Zone 2 or Admin (T0-6).
func (s *Service) DispatchBlind3PLRedeem(ctx context.Context, siteCode string, parcelID idgen.ID, actor string) (RedeemParcelResult, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if s.logistics == nil {
		return RedeemParcelResult{}, ErrLogisticsUnavailable
	}

	// Phase 1: Read parcel + verify all active items are ready (no DB lock held across network call!)
	var parcelRef, claimHMAC, claimHint, pStatusStr string
	var whID idgen.ID
	var itemCount int
	var boxCount, pieceCount int64
	var cipherBlob []byte
	if err := s.db.QueryRowContext(ctx, `
		SELECT parcel_ref, warehouse_id, claim_token_hmac, claim_token_hint, status,
		       item_count, box_count, piece_count, recipient_cipher_blob
		FROM br_shipment_parcels
		WHERE id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`, parcelID, siteCode).Scan(
		&parcelRef, &whID, &claimHMAC, &claimHint, &pStatusStr,
		&itemCount, &boxCount, &pieceCount, &cipherBlob); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return RedeemParcelResult{}, ErrParcelNotFound
		}
		return RedeemParcelResult{}, err
	}
	pStatus := shipping.ParcelStatus(pStatusStr)
	if pStatus != shipping.ParcelUnredeemed && pStatus != shipping.ParcelRedeemed {
		return RedeemParcelResult{}, ErrParcelNotReadyToShip
	}

	// Verify all active items are ready
	var unreadyCount, activeCount int
	if err := s.db.QueryRowContext(ctx, `
		SELECT COUNT(1), SUM(CASE WHEN supply_status NOT IN ('READY_IN_VAULT','ARRIVED_VERIFIED','SHORTAGE_REPLACED') THEN 1 ELSE 0 END)
		FROM br_shipment_parcel_items WHERE parcel_id = ? AND item_active = 1 AND is_delete = 0`, parcelID).Scan(&activeCount, &unreadyCount); err != nil {
		return RedeemParcelResult{}, err
	}
	if activeCount == 0 || unreadyCount > 0 {
		return RedeemParcelResult{}, ErrParcelNotReadyToShip
	}

	// Phase 2: Lock-free S2S POST to Zone 4 :8444 /internal/v1/logistics/redeem
	res, err := s.logistics.Redeem(ctx, HubRedeemRequest{
		ParcelRef:             parcelRef,
		SiteCode:              siteCode,
		WarehouseID:           whID.String(),
		ClaimTokenHMAC:        claimHMAC,
		ClaimTokenHint:        claimHint,
		RecipientCipherBase64: shipping.EncodeBlindEnvelopeBase64(cipherBlob),
		ItemCount:             activeCount,
		BoxCount:              boxCount,
		PieceCount:            pieceCount,
	})
	if err != nil {
		return RedeemParcelResult{}, fmt.Errorf("%w: %v", ErrLogisticsUnavailable, err)
	}

	// Phase 3: Short DB tx to mark parcel REDEEMED (idempotent)
	now := s.clock().UTC()
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return RedeemParcelResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var curSt string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM br_shipment_parcels WHERE id = ? FOR UPDATE`, parcelID).Scan(&curSt); err != nil {
		return RedeemParcelResult{}, err
	}
	if shipping.ParcelStatus(curSt) == shipping.ParcelUnredeemed {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_shipment_parcels
			SET status = 'REDEEMED', claim_status = 'REDEEMED', version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND status = 'UNREDEEMED'`, actor, now, parcelID); err != nil {
			return RedeemParcelResult{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return RedeemParcelResult{}, err
	}
	return res, nil
}

// ConfirmParcelShipped records tracking_no & actual carrier cost, atomically deducts on-hand physical stock (T0-4),
// marks active vault items SHIPPED_OUT (clearing hold bits), clears cash liabilities, and writes PARCEL_SHIPPED Outbox.
func (s *Service) ConfirmParcelShipped(ctx context.Context, siteCode string, parcelID idgen.ID, req ConfirmShippedRequest, actor string) (AdminParcelView, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	tracking := strings.TrimSpace(req.TrackingNo)
	carrier := strings.ToUpper(strings.TrimSpace(req.CarrierCode))
	costCur := strings.ToUpper(strings.TrimSpace(req.CarrierCostCurrency))
	if tracking == "" || carrier == "" || req.ActualCarrierCostMinor < 0 {
		return AdminParcelView{}, fmt.Errorf("%w: tracking_no and carrier_code are required", ErrInvalidInput)
	}
	now := s.clock().UTC()

	// Pre-lookup parcel owner & active vault item IDs
	var userID idgen.ID
	var parcelCur string
	if err := s.db.QueryRowContext(ctx, `
		SELECT user_id, currency FROM br_shipment_parcels
		WHERE id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`, parcelID, siteCode).Scan(&userID, &parcelCur); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminParcelView{}, ErrParcelNotFound
		}
		return AdminParcelView{}, err
	}
	if costCur == "" {
		costCur = parcelCur
	}
	if len(costCur) != 3 {
		return AdminParcelView{}, fmt.Errorf("%w: carrier_cost_currency must be 3-char ISO code", ErrInvalidInput)
	}

	var itemIDs []idgen.ID
	iRows, err := s.db.QueryContext(ctx, `
		SELECT vault_item_id FROM br_shipment_parcel_items
		WHERE parcel_id = ? AND item_active = 1 AND is_delete = 0 ORDER BY vault_item_id ASC`, parcelID)
	if err != nil {
		return AdminParcelView{}, err
	}
	for iRows.Next() {
		var vid idgen.ID
		if err := iRows.Scan(&vid); err != nil {
			_ = iRows.Close()
			return AdminParcelView{}, err
		}
		itemIDs = append(itemIDs, vid)
	}
	_ = iRows.Close()

	// Pre-lookup active site & FX snapshot BEFORE BeginTx so no secondary pool connection is opened while holding bd_users lock (T0-1 / P1-1)
	var siteDecimals uint8 = 2
	var fxSellMicro int64
	if s.cfg != nil {
		if sc, scErr := s.cfg.GetActiveSite(ctx, siteCode); scErr == nil {
			siteDecimals = sc.DisplayDecimals
		}
		if fx, okFX, fxErr := s.cfg.GetActiveFXRate(ctx, siteCode, now); fxErr == nil && okFX && fx.SellRateMicro > 0 {
			fxSellMicro = fx.SellRateMicro
		}
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return AdminParcelView{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users(id) FIRST to resolve active_primary_rail for rail cover conservation
	var activePrimaryRail sql.NullString
	if err := tx.QueryRowContext(ctx, `
		SELECT active_primary_rail FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&activePrimaryRail); err != nil {
		return AdminParcelView{}, err
	}
	preferredRail := resolvePreferredRail(activePrimaryRail)

	// [T0-1 Layer 2] br_shipment_parcels -> br_shipment_parcel_items(id ASC)
	var parcelRef, pStatusStr string
	var whID idgen.ID
	var boxFeeMinor, pieceFeeMinor, voucherDiscMinor, insuranceFeeMinor, refundedFreightMinor, refundedInsMinor int64
	if err := tx.QueryRowContext(ctx, `
		SELECT parcel_ref, warehouse_id, status,
		       box_fee_minor, piece_fee_minor, voucher_discount_minor, insurance_fee_minor,
		       refunded_freight_minor, refunded_insurance_minor
		FROM br_shipment_parcels
		WHERE id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`, parcelID, siteCode).Scan(
		&parcelRef, &whID, &pStatusStr,
		&boxFeeMinor, &pieceFeeMinor, &voucherDiscMinor, &insuranceFeeMinor,
		&refundedFreightMinor, &refundedInsMinor,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return AdminParcelView{}, ErrParcelNotFound
		}
		return AdminParcelView{}, err
	}
	freightFeeMinor := boxFeeMinor + pieceFeeMinor - voucherDiscMinor - refundedFreightMinor
	if freightFeeMinor < 0 {
		freightFeeMinor = 0
	}
	netInsuranceMinor := insuranceFeeMinor - refundedInsMinor
	if netInsuranceMinor < 0 {
		netInsuranceMinor = 0
	}
	if shipping.ParcelStatus(pStatusStr) == shipping.ParcelShipped {
		return AdminParcelView{}, fmt.Errorf("%w: parcel already shipped", ErrInvalidTransition)
	}
	if shipping.ParcelStatus(pStatusStr) != shipping.ParcelRedeemed {
		return AdminParcelView{}, fmt.Errorf("%w: parcel must be REDEEMED via blind-3PL before shipping (current=%s)", ErrInvalidTransition, pStatusStr)
	}

	piRows, err := tx.QueryContext(ctx, `
		SELECT supply_status FROM br_shipment_parcel_items
		WHERE parcel_id = ? AND item_active = 1 AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, parcelID)
	if err != nil {
		return AdminParcelView{}, err
	}
	activeCnt := 0
	for piRows.Next() {
		var st string
		if err := piRows.Scan(&st); err != nil {
			_ = piRows.Close()
			return AdminParcelView{}, err
		}
		activeCnt++
		if !isItemReadyForShipment(shipping.ItemSupplyStatus(st)) {
			_ = piRows.Close()
			return AdminParcelView{}, ErrParcelNotReadyToShip
		}
	}
	_ = piRows.Close()
	if activeCnt == 0 {
		return AdminParcelView{}, ErrParcelNotReadyToShip
	}

	// [T0-1 Layer 3] Lock br_vault_items(id ASC) -> br_inv_sku_supply_state -> br_inv_supply_ledger -> br_inv_futures_quota_ledger
	lockedVault, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, userID, itemIDs)
	if err != nil {
		return AdminParcelView{}, err
	}

	type whSKU struct {
		WH  idgen.ID
		SKU idgen.ID
	}
	type whSKURev struct {
		WH  idgen.ID
		SKU idgen.ID
		Rev uint32
	}
	physDeduct := make(map[whSKU]int64)
	quotaDeduct := make(map[whSKURev]int64)
	var clearEligKept, clearFutures int64

	disposedRef := fmt.Sprintf("SHIPPED:%s", parcelRef)
	for _, it := range lockedVault {
		wasPhys := it.HoldsPhysicalStock
		wasQuota := it.HoldsPreorderQuota
		nextIt, _, err := s.vaultDisp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusShippedOut, disposedRef, actor, now)
		if err != nil {
			return AdminParcelView{}, err
		}
		// Only deduct inventory once when hold bit atomically flipped 1 -> 0 (T0-4)
		if wasPhys && !nextIt.HoldsPhysicalStock {
			physDeduct[whSKU{WH: it.WarehouseID, SKU: it.SKUID}]++
		}
		if wasQuota && !nextIt.HoldsPreorderQuota {
			quotaDeduct[whSKURev{WH: it.WarehouseID, SKU: it.SKUID, Rev: it.QuotaRevision}]++
			clearFutures += int64(it.OutOfStockCompMicroUSD)
		}
		clearEligKept += int64(it.CompiledMaxCashMicroUSD)
	}

	// Strict 3-pass ascending Layer 3 table lock order (T0-1):
	// Pass 1: deduplicated br_inv_sku_supply_state(warehouse_id ASC, sku_id ASC)
	stateKeySet := make(map[whSKU]struct{}, len(physDeduct)+len(quotaDeduct))
	for k := range physDeduct {
		stateKeySet[k] = struct{}{}
	}
	for k := range quotaDeduct {
		stateKeySet[whSKU{WH: k.WH, SKU: k.SKU}] = struct{}{}
	}
	stateKeys := make([]whSKU, 0, len(stateKeySet))
	for k := range stateKeySet {
		stateKeys = append(stateKeys, k)
	}
	sort.Slice(stateKeys, func(i, j int) bool {
		if stateKeys[i].WH != stateKeys[j].WH {
			return stateKeys[i].WH < stateKeys[j].WH
		}
		return stateKeys[i].SKU < stateKeys[j].SKU
	})
	for _, k := range stateKeys {
		var d int
		err := tx.QueryRowContext(ctx, `
			SELECT 1 FROM br_inv_sku_supply_state
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
			FOR UPDATE`, k.WH, k.SKU).Scan(&d)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return AdminParcelView{}, err
		}
	}

	// Pass 2: br_inv_supply_ledger(warehouse_id ASC, sku_id ASC)
	physKeys := make([]whSKU, 0, len(physDeduct))
	for k := range physDeduct {
		physKeys = append(physKeys, k)
	}
	sort.Slice(physKeys, func(i, j int) bool {
		if physKeys[i].WH != physKeys[j].WH {
			return physKeys[i].WH < physKeys[j].WH
		}
		return physKeys[i].SKU < physKeys[j].SKU
	})
	for _, k := range physKeys {
		qty := physDeduct[k]
		var onHand, granted int64
		if err := tx.QueryRowContext(ctx, `
			SELECT physical_on_hand, granted_shippable FROM br_inv_supply_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0 FOR UPDATE`, k.WH, k.SKU).Scan(&onHand, &granted); err != nil {
			return AdminParcelView{}, err
		}
		if onHand < qty || granted < qty {
			return AdminParcelView{}, fmt.Errorf("T0-4 inventory invariant violated on ship: on_hand=%d granted=%d qty=%d", onHand, granted, qty)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_inv_supply_ledger
			SET physical_on_hand = physical_on_hand - ?, granted_shippable = granted_shippable - ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0`, qty, qty, actor, now, k.WH, k.SKU); err != nil {
			return AdminParcelView{}, err
		}
	}

	// Pass 3: br_inv_futures_quota_ledger(warehouse_id ASC, sku_id ASC, supply_revision ASC)
	quotaKeys := make([]whSKURev, 0, len(quotaDeduct))
	for k := range quotaDeduct {
		quotaKeys = append(quotaKeys, k)
	}
	sort.Slice(quotaKeys, func(i, j int) bool {
		if quotaKeys[i].WH != quotaKeys[j].WH {
			return quotaKeys[i].WH < quotaKeys[j].WH
		}
		if quotaKeys[i].SKU != quotaKeys[j].SKU {
			return quotaKeys[i].SKU < quotaKeys[j].SKU
		}
		return quotaKeys[i].Rev < quotaKeys[j].Rev
	})
	for _, k := range quotaKeys {
		qty := quotaDeduct[k]
		var qGranted int64
		if err := tx.QueryRowContext(ctx, `
			SELECT quota_granted FROM br_inv_futures_quota_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0 FOR UPDATE`, k.WH, k.SKU, k.Rev).Scan(&qGranted); err != nil {
			return AdminParcelView{}, err
		}
		if qGranted < qty {
			return AdminParcelView{}, fmt.Errorf("T0-4 quota invariant violated on ship: quota_granted=%d qty=%d", qGranted, qty)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_inv_futures_quota_ledger
			SET quota_granted = quota_granted - ?, quota_fulfilled = quota_fulfilled + ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0`, qty, qty, actor, now, k.WH, k.SKU, k.Rev); err != nil {
			return AdminParcelView{}, err
		}
	}

	// [T0-1 Layer 5] Strictly clear shipped items' cash liability from br_treasury_solvency -> br_rail_cover_buckets(rail ASC)
	siteSol, err := lockSiteSolvencyStrictTx(ctx, tx, siteCode)
	if err != nil {
		return AdminParcelView{}, err
	}
	if siteSol.ReconcileOnly {
		return AdminParcelView{}, ErrReconcileOnlyFreeze
	}
	if siteSol.EligibleKeptCeilingMicroUSD < clearEligKept || siteSol.UnprocuredFuturesExposureMicroUSD < clearFutures {
		return AdminParcelView{}, fmt.Errorf("%w: insufficient solvency ceiling on ship (kept=%d<%d, futures=%d<%d)",
			solvency.ErrNegativeBucket, siteSol.EligibleKeptCeilingMicroUSD, clearEligKept, siteSol.UnprocuredFuturesExposureMicroUSD, clearFutures)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_solvency
		SET eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd - ?,
		    unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd - ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND is_delete = 0`, clearEligKept, clearFutures, actor, now, siteCode); err != nil {
		return AdminParcelView{}, err
	}
	if err := deductRailCoverTx(ctx, tx, siteCode, preferredRail, clearEligKept, actor, now); err != nil {
		return AdminParcelView{}, err
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE br_shipment_parcels
		SET status = 'SHIPPED', tracking_no = ?, carrier_code = ?,
		    actual_carrier_cost_minor = ?, carrier_cost_currency = ?, shipped_at = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'REDEEMED'`,
		tracking, carrier, req.ActualCarrierCostMinor, costCur, now, actor, now, parcelID); err != nil {
		return AdminParcelView{}, err
	}

	// Compute shipped physical COGS & 3PL carrier cost in micro_usd (pure *big.Int, zero float)
	var shipCOGSMicroUSD int64
	for _, it := range lockedVault {
		c := int64(it.CompiledMaxCashMicroUSD)
		if int64(it.OutOfStockCompMicroUSD) > c {
			c = int64(it.OutOfStockCompMicroUSD)
		}
		shipCOGSMicroUSD += c
	}
	var ship3PLCostMicroUSD int64
	if req.ActualCarrierCostMinor > 0 {
		if strings.EqualFold(costCur, "USD") {
			ship3PLCostMicroUSD = req.ActualCarrierCostMinor * 10000
		} else if strings.EqualFold(costCur, parcelCur) && fxSellMicro > 0 {
			pow10 := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(siteDecimals)), nil)
			num := new(big.Int).Mul(big.NewInt(req.ActualCarrierCostMinor), big.NewInt(1_000_000_000_000))
			den := new(big.Int).Mul(big.NewInt(fxSellMicro), pow10)
			ship3PLCostMicroUSD = new(big.Int).Quo(num, den).Int64()
		}
	}

	// Write idempotent PARCEL_SHIPPED event to br_outbox_events (zero PII; enriched for S6.3 reporting)
	if err := s.insertOutboxTx(ctx, tx, siteCode, "SHIPMENT_PARCEL", parcelRef, shipping.EventParcelShipped, "outbox:parcel_shipped:"+parcelID.String(), map[string]any{
		"parcel_id":                    parcelID.String(),
		"parcel_ref":                   parcelRef,
		"site_code":                    siteCode,
		"currency":                     parcelCur,
		"warehouse_id":                 whID.String(),
		"user_id":                      userID.String(),
		"item_count":                   activeCnt,
		"tracking_no":                  tracking,
		"carrier_code":                 carrier,
		"ship_fee_collected_minor":     freightFeeMinor,
		"ship_insurance_reserve_minor": netInsuranceMinor,
		"ship_cogs_micro_usd":          shipCOGSMicroUSD,
		"ship_3pl_cost_micro_usd":      ship3PLCostMicroUSD,
		"actual_carrier_cost_minor":    req.ActualCarrierCostMinor,
		"carrier_cost_currency":        costCur,
		"shipped_at":                   now.Format(time.RFC3339Nano),
	}, actor, now); err != nil {
		return AdminParcelView{}, err
	}

	if err := tx.Commit(); err != nil {
		return AdminParcelView{}, err
	}

	list, err := s.ListAdminParcels(ctx, siteCode, "all", 200)
	if err != nil {
		return AdminParcelView{}, err
	}
	for _, p := range list {
		if p.ID == parcelID {
			return p, nil
		}
	}
	return AdminParcelView{}, ErrParcelNotFound
}

// ListPlayerParcelShortages returns shortage compensation payables for a player's parcel.
func (s *Service) ListPlayerParcelShortages(ctx context.Context, siteCode string, userID, parcelID idgen.ID) ([]CompensationPayableView, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT cp.id, cp.payable_no, cp.parcel_id, p.parcel_ref, cp.vault_item_id,
		       pi.sku_code, pi.sku_name, pi.front_image_url, cp.site_code, cp.currency,
		       cp.frozen_fmv_minor, cp.live_fmv_minor, cp.amount_minor,
		       cp.freight_refund_minor, cp.insurance_refund_minor, cp.voucher_refund_action,
		       cp.choice, cp.status, cp.payout_order_id, COALESCE(bo.order_no, ''),
		       cp.created_at, cp.settled_at
		FROM br_compensation_payables cp
		JOIN br_shipment_parcels p ON p.id = cp.parcel_id
		JOIN br_shipment_parcel_items pi ON pi.parcel_id = cp.parcel_id AND pi.vault_item_id = cp.vault_item_id
		LEFT JOIN br_buyback_orders bo ON bo.id = cp.payout_order_id
		WHERE cp.site_code = ? AND cp.user_id = ? AND cp.parcel_id = ? AND cp.is_delete = 0
		ORDER BY cp.id DESC`, strings.ToUpper(strings.TrimSpace(siteCode)), userID, parcelID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]CompensationPayableView, 0, 4)
	for rows.Next() {
		v, err := scanPayableView(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// SubmitShortageChoice executes the player's choice for an out-of-stock item:
// - REPLACEMENT: keeps parcel fees unchanged, marks item replaced, unlocks parcel if all items ready.
// - CREDIT: strictly follows T0-1 (locks bd_users + br_wallet_accounts BEFORE parcel/vault), credits PAID bucket
//   WITHOUT touching fresh_paid_remaining_minor or rail net deposit watermark, and computes shortage freight/insurance refund delta.
// - CASH: creates a 0-fee single-leg br_buyback_orders(payable_id=payable.ID) + br_payout_legs(principal_rail=OVERFLOW)
//   without inserting br_buyback_order_items, computes shortage refund delta, and clears vault item hold bit.
func (s *Service) SubmitShortageChoice(ctx context.Context, siteCode string, userID, parcelID idgen.ID, publicUID, idempotencyKey string, req ShortageChoiceRequest) (ShortageChoiceResult, error) {
	idem := strings.TrimSpace(idempotencyKey)
	if idem == "" {
		return ShortageChoiceResult{}, ErrIdempotencyRequired
	}
	choice := CompChoice(strings.ToUpper(strings.TrimSpace(string(req.Choice))))
	if choice != ChoiceReplacement && choice != ChoiceCredit && choice != ChoiceCash {
		return ShortageChoiceResult{}, fmt.Errorf("%w: choice must be REPLACEMENT, CREDIT, or CASH", ErrInvalidInput)
	}
	if req.PayableID == 0 {
		return ShortageChoiceResult{}, fmt.Errorf("%w: payable_id is required", ErrInvalidInput)
	}
	if choice == ChoiceCash && (req.PayoutAccountID == nil || *req.PayoutAccountID == 0) {
		return ShortageChoiceResult{}, ErrPayoutAccountRequired
	}

	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()
	actor := "usr:" + strings.TrimSpace(publicUID)

	// Fast idempotent replay check
	var existingPayableID idgen.ID
	if err := s.db.QueryRowContext(ctx, `
		SELECT id FROM br_compensation_payables
		WHERE choice_idempotency_key = ? AND user_id = ? AND is_delete = 0 LIMIT 1`, idem, userID).Scan(&existingPayableID); err == nil {
		pv, err := s.getPayableByID(ctx, existingPayableID)
		if err != nil {
			return ShortageChoiceResult{}, err
		}
		return ShortageChoiceResult{
			Payable:       pv,
			PayoutOrderNo: pv.PayoutOrderNo,
		}, nil
	}

	fxSnap, fxOK, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return ShortageChoiceResult{}, err
	}
	if choice == ChoiceCash && !fxOK {
		return ShortageChoiceResult{}, ErrFXRateUnavailable
	}

	// Pre-lookup payable metadata so we lock strictly in T0-1 order without backtracking!
	var preTaskID, preVaultID idgen.ID
	if err := s.db.QueryRowContext(ctx, `
		SELECT source_ref_id, vault_item_id FROM br_compensation_payables
		WHERE id = ? AND parcel_id = ? AND user_id = ? AND site_code = ? AND is_delete = 0 LIMIT 1`,
		req.PayableID, parcelID, userID, siteCode).Scan(&preTaskID, &preVaultID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ShortageChoiceResult{}, ErrPayableNotFound
		}
		return ShortageChoiceResult{}, err
	}

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return ShortageChoiceResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// =========================================================================
	// [T0-1 Layer 1] Lock bd_users(id) -> br_wallet_accounts(user_id) FIRST!
	// Never backtrack to wallet after locking parcel or vault items.
	// =========================================================================
	var isFrozen uint8
	var userCur string
	var activePrimaryRail sql.NullString
	if err := tx.QueryRowContext(ctx, `
		SELECT is_frozen, home_currency, active_primary_rail
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&isFrozen, &userCur, &activePrimaryRail); err != nil {
		return ShortageChoiceResult{}, err
	}
	if isFrozen == 1 {
		return ShortageChoiceResult{}, ErrAccountFrozen
	}
	preferredRail := resolvePreferredRail(activePrimaryRail)
	var walletPaidMinor, walletPaidMicro int64
	err = tx.QueryRowContext(ctx, `
		SELECT paid_balance_minor, paid_balance_micro_usd
		FROM br_wallet_accounts WHERE user_id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&walletPaidMinor, &walletPaidMicro)
	if errors.Is(err, sql.ErrNoRows) {
		if _, insErr := tx.ExecContext(ctx, `
			INSERT INTO br_wallet_accounts (user_id, site_code, currency, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`, userID, siteCode, userCur, actor, actor, now, now); insErr != nil {
			return ShortageChoiceResult{}, insErr
		}
	} else if err != nil {
		return ShortageChoiceResult{}, err
	}

	// =========================================================================
	// [T0-1 Layer 2] bd_user_payout_accounts (if CASH) -> br_shipment_parcels
	// -> br_shipment_parcel_items(id ASC) -> br_procurement_tasks -> br_compensation_payables
	// =========================================================================
	var payoutAcc struct {
		ID               idgen.ID
		Rail             string
		ChannelCode      string
		MaskedLabel      string
		DestHMAC         string
		ProviderTokenRef string
		Status           string
	}
	if choice == ChoiceCash {
		if err := tx.QueryRowContext(ctx, `
			SELECT id, rail, channel_code, masked_label, dest_hmac, provider_token_ref, status
			FROM bd_user_payout_accounts
			WHERE id = ? AND user_id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`,
			*req.PayoutAccountID, userID, siteCode).Scan(
			&payoutAcc.ID, &payoutAcc.Rail, &payoutAcc.ChannelCode, &payoutAcc.MaskedLabel,
			&payoutAcc.DestHMAC, &payoutAcc.ProviderTokenRef, &payoutAcc.Status); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ShortageChoiceResult{}, ErrPayoutAccountRequired
			}
			return ShortageChoiceResult{}, err
		}
		if payoutAcc.Status != "ACTIVE" || payoutAcc.Rail != "FIAT" {
			return ShortageChoiceResult{}, ErrPayoutAccountRequired
		}
	}

	// Lock parcel
	var parcelSnap calculator.OriginalParcelSnapshot
	var parcelRef, pStatusStr string
	var unitBox, unitPiece, appVch sql.NullInt64
	if err := tx.QueryRowContext(ctx, `
		SELECT parcel_ref, site_code, warehouse_id, status, box_slot_capacity,
		       card_box_fee_unit_minor, sealed_piece_fee_unit_minor,
		       insurance_rate_bps, insurance_min_minor, box_fee_minor, piece_fee_minor, insurance_fee_minor,
		       applied_voucher_id, voucher_discount_minor, gateway_fee_minor, payable_fee_minor,
		       refunded_freight_minor, refunded_insurance_minor
		FROM br_shipment_parcels WHERE id = ? AND user_id = ? AND is_delete = 0 FOR UPDATE`, parcelID, userID).Scan(
		&parcelRef, &parcelSnap.SiteCode, &parcelSnap.WarehouseID, &pStatusStr, &parcelSnap.BoxSlotCapacity,
		&unitBox, &unitPiece,
		&parcelSnap.InsuranceRateBps, &parcelSnap.InsuranceMinMinor, &parcelSnap.BoxFeeMinor, &parcelSnap.PieceFeeMinor, &parcelSnap.InsuranceFeeMinor,
		&appVch, &parcelSnap.VoucherDiscountMinor, &parcelSnap.GatewayFeeMinor, &parcelSnap.PayableFeeMinor,
		&parcelSnap.AlreadyRefundedFreightMinor, &parcelSnap.AlreadyRefundedInsuranceMinor,
	); err != nil {
		return ShortageChoiceResult{}, ErrParcelNotFound
	}
	if unitBox.Valid {
		v := unitBox.Int64
		parcelSnap.CardBoxFeeUnitMinor = &v
	}
	if unitPiece.Valid {
		v := unitPiece.Int64
		parcelSnap.SealedPieceFeeUnitMinor = &v
	}
	if appVch.Valid {
		id := idgen.ID(appVch.Int64)
		parcelSnap.AppliedVoucherID = &id
	}

	// Lock all parcel items in id ASC
	type lockedPI struct {
		ID            idgen.ID
		VaultItemID   idgen.ID
		Active        bool
		SupplyStatus  shipping.ItemSupplyStatus
		BillingMode   string
		SlotUnits     uint8
		PieceUnits    uint8
		FrozenFMV     int64
	}
	piRows, err := tx.QueryContext(ctx, `
		SELECT id, vault_item_id, item_active, supply_status, shipping_billing_mode, slot_units, piece_units, frozen_fmv_minor
		FROM br_shipment_parcel_items WHERE parcel_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, parcelID)
	if err != nil {
		return ShortageChoiceResult{}, err
	}
	var allPIs []lockedPI
	var targetPIID idgen.ID
	for piRows.Next() {
		var r lockedPI
		var act uint8
		var st string
		if err := piRows.Scan(&r.ID, &r.VaultItemID, &act, &st, &r.BillingMode, &r.SlotUnits, &r.PieceUnits, &r.FrozenFMV); err != nil {
			_ = piRows.Close()
			return ShortageChoiceResult{}, err
		}
		r.Active = act == 1
		r.SupplyStatus = shipping.ItemSupplyStatus(st)
		if r.VaultItemID == preVaultID {
			targetPIID = r.ID
		}
		allPIs = append(allPIs, r)
	}
	_ = piRows.Close()

	// Lock procurement task & compensation payable
	var taskSt string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM br_procurement_tasks WHERE id = ? FOR UPDATE`, preTaskID).Scan(&taskSt); err != nil {
		return ShortageChoiceResult{}, ErrTaskNotFound
	}
	var payNo, payCur, payStatusStr, existingIdem string
	var payAmtMinor, payAmtMicro int64
	if err := tx.QueryRowContext(ctx, `
		SELECT payable_no, currency, amount_minor, amount_micro_usd, status, COALESCE(choice_idempotency_key, '')
		FROM br_compensation_payables WHERE id = ? AND user_id = ? AND parcel_id = ? AND is_delete = 0 FOR UPDATE`,
		req.PayableID, userID, parcelID).Scan(&payNo, &payCur, &payAmtMinor, &payAmtMicro, &payStatusStr, &existingIdem); err != nil {
		return ShortageChoiceResult{}, ErrPayableNotFound
	}
	// Under-lock idempotent replay check (P2-2): handle concurrent identical retry cleanly
	if existingIdem != "" && existingIdem == idem {
		_ = tx.Rollback()
		pv, err := s.getPayableByID(ctx, req.PayableID)
		if err != nil {
			return ShortageChoiceResult{}, err
		}
		res := ShortageChoiceResult{
			Payable:       pv,
			PayoutOrderNo: pv.PayoutOrderNo,
		}
		if pv.Choice == ChoiceCredit && pv.Status == CompCreditSettled {
			res.CreditedMinor = pv.AmountMinor
		}
		return res, nil
	}
	if CompStatus(payStatusStr) != CompAwaitingChoice {
		return ShortageChoiceResult{}, fmt.Errorf("%w: payable status is %s, expected AWAITING_CHOICE", ErrInvalidTransition, payStatusStr)
	}

	// Pre-compute pure shortage refund delta (no DB locks) when cancelling item from parcel
	var refundDelta calculator.ShortageRefundResult
	var allRemainingReady bool
	var targetAlreadyCancelled bool
	for _, it := range allPIs {
		if it.ID == targetPIID && !it.Active {
			targetAlreadyCancelled = true
			break
		}
	}
	if choice == ChoiceCredit || choice == ChoiceCash {
		if !targetAlreadyCancelled {
			remaining := make([]calculator.QuoteItemInput, 0, len(allPIs))
			allRemainingReady = true
			for _, it := range allPIs {
				if !it.Active || it.ID == targetPIID {
					continue
				}
				remaining = append(remaining, calculator.QuoteItemInput{
					VaultItemID:    it.VaultItemID,
					SiteCode:       siteCode,
					WarehouseID:    parcelSnap.WarehouseID,
					BillingMode:    it.BillingMode,
					SlotUnits:      it.SlotUnits,
					PieceUnits:     it.PieceUnits,
					FrozenFMVMinor: it.FrozenFMV,
				})
				if !isItemReadyForShipment(it.SupplyStatus) {
					allRemainingReady = false
				}
			}
			refundDelta = calculator.ComputeShortageRefundDelta(parcelSnap, remaining, false)
		}
	}

	// =========================================================================
	// [T0-1 Layer 3] STRICTLY BEFORE Layer 5!
	// Lock br_vault_items(id) -> br_inv_sku_supply_state -> br_inv_futures_quota_ledger
	// =========================================================================
	lockedVault, err := s.vaultDisp.LockItemsForUpdate(ctx, tx, userID, []idgen.ID{preVaultID})
	if err != nil || len(lockedVault) != 1 {
		return ShortageChoiceResult{}, ErrPayableNotFound
	}
	vIt := lockedVault[0]

	if choice == ChoiceReplacement && (targetAlreadyCancelled || vIt.Status == vaultdisp.StatusShortageCompensated) {
		return ShortageChoiceResult{}, fmt.Errorf("%w: item was already cancelled from parcel; choose CREDIT or CASH", ErrInvalidTransition)
	}

	if (choice == ChoiceCredit || choice == ChoiceCash) && vIt.Status != vaultdisp.StatusShortageCompensated {
		wasQuota := vIt.HoldsPreorderQuota
		nextVIt, _, err := s.vaultDisp.TransitionAndReleaseOnce(ctx, tx, vIt, vaultdisp.StatusShortageCompensated, "COMP:"+payNo, actor, now)
		if err != nil {
			return ShortageChoiceResult{}, err
		}
		if wasQuota && !nextVIt.HoldsPreorderQuota {
			var d int
			err := tx.QueryRowContext(ctx, `
				SELECT 1 FROM br_inv_sku_supply_state
				WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
				FOR UPDATE`, vIt.WarehouseID, vIt.SKUID).Scan(&d)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return ShortageChoiceResult{}, err
			}
			var qGranted int64
			if err := tx.QueryRowContext(ctx, `
				SELECT quota_granted FROM br_inv_futures_quota_ledger
				WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0
				FOR UPDATE`, vIt.WarehouseID, vIt.SKUID, vIt.QuotaRevision).Scan(&qGranted); err != nil {
				return ShortageChoiceResult{}, fmt.Errorf("T0-4 quota ledger lookup failed on shortage release: %w", err)
			}
			if qGranted < 1 {
				return ShortageChoiceResult{}, fmt.Errorf("T0-4 quota invariant violated on shortage release: quota_granted=%d", qGranted)
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_inv_futures_quota_ledger
				SET quota_granted = quota_granted - 1, version = version + 1, update_by = ?, updated_at = ?
				WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0`,
				actor, now, vIt.WarehouseID, vIt.SKUID, vIt.QuotaRevision); err != nil {
				return ShortageChoiceResult{}, err
			}
		}
	}

	// =========================================================================
	// [T0-1 Layer 5] STRICTLY AFTER Layer 3!
	// Lock br_treasury_solvency(site_code) -> br_rail_cover_buckets
	// =========================================================================
	siteSol, err := lockSiteSolvencyStrictTx(ctx, tx, siteCode)
	if err != nil {
		return ShortageChoiceResult{}, err
	}
	if siteSol.ReconcileOnly {
		return ShortageChoiceResult{}, ErrReconcileOnlyFreeze
	}

	var result ShortageChoiceResult
	switch choice {
	case ChoiceReplacement:
		// Equivalent replacement: original shipping & insurance unchanged; restore vault & rail liability and clear hold_payables
		if siteSol.HoldPayablesMicroUSD < payAmtMicro {
			return ShortageChoiceResult{}, fmt.Errorf("%w: hold_payables_micro_usd %d < %d", solvency.ErrNegativeBucket, siteSol.HoldPayablesMicroUSD, payAmtMicro)
		}
		restoreFut := int64(0)
		if vIt.HoldsPreorderQuota {
			restoreFut = int64(vIt.OutOfStockCompMicroUSD)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_treasury_solvency
			SET hold_payables_micro_usd = hold_payables_micro_usd - ?,
			    eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd + ?,
			    unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd + ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND is_delete = 0`, payAmtMicro, vIt.CompiledMaxCashMicroUSD, restoreFut, actor, now, siteCode); err != nil {
			return ShortageChoiceResult{}, err
		}
		if err := addRailCoverLiabilityTx(ctx, tx, siteCode, preferredRail, int64(vIt.CompiledMaxCashMicroUSD), false, siteSol, actor, now); err != nil {
			return ShortageChoiceResult{}, err
		}

		if _, err := tx.ExecContext(ctx, `
			UPDATE br_compensation_payables
			SET choice = 'REPLACEMENT', status = 'REPLACEMENT_CONFIRMED', choice_idempotency_key = ?, settled_at = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, idem, now, actor, now, req.PayableID); err != nil {
			return ShortageChoiceResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_procurement_tasks
			SET status = 'SHORTAGE_REPLACED', version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, actor, now, preTaskID); err != nil {
			return ShortageChoiceResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_shipment_parcel_items
			SET supply_status = 'SHORTAGE_REPLACED', version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, actor, now, targetPIID); err != nil {
			return ShortageChoiceResult{}, err
		}

		// Unlock parcel if all active items are now ready
		allReady := true
		for _, it := range allPIs {
			if !it.Active {
				continue
			}
			st := it.SupplyStatus
			if it.ID == targetPIID {
				st = shipping.ItemShortageReplaced
			}
			if !isItemReadyForShipment(st) {
				allReady = false
				break
			}
		}
		if allReady && shipping.ParcelStatus(pStatusStr) == shipping.ParcelAwaitingProcurement {
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_shipment_parcels
				SET status = 'UNREDEEMED', claim_status = 'UNREDEEMED', version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ?`, actor, now, parcelID); err != nil {
				return ShortageChoiceResult{}, err
			}
		}

	case ChoiceCredit, ChoiceCash:
		result.ParcelCancelled = refundDelta.ParcelCancelled || shipping.ParcelStatus(pStatusStr) == shipping.ParcelCancelledShortage

		if choice == ChoiceCredit {
			// Settle hold_payables_micro_usd (converted to non-withdrawable playable balance)
			if siteSol.HoldPayablesMicroUSD < payAmtMicro {
				return ShortageChoiceResult{}, fmt.Errorf("%w: hold_payables_micro_usd %d < %d", solvency.ErrNegativeBucket, siteSol.HoldPayablesMicroUSD, payAmtMicro)
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_treasury_solvency
				SET hold_payables_micro_usd = hold_payables_micro_usd - ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE site_code = ? AND is_delete = 0`, payAmtMicro, actor, now, siteCode); err != nil {
				return ShortageChoiceResult{}, err
			}
		} else {
			// ChoiceCash: keep liability in hold_payables_micro_usd (settled on cashout terminal callback per S5.4 §3),
			// enforce Dual 110% Cover (Site Cover >= 110% AND FIAT Rail Cover >= 110%), and commit onto FIAT bucket!
			// Never auto-inserts a 0-reserve bucket; returns 503 SOLVENCY_GUARD_HOLD if insufficient.
			if err := addRailCoverLiabilityTx(ctx, tx, siteCode, string(solvency.RailFiat), payAmtMicro, true, siteSol, actor, now); err != nil {
				return ShortageChoiceResult{}, err
			}
		}

		// Update parcel item / procurement task / parcel refund totals ONLY on first cancellation (never double-refund on retry after cashout rejection)
		if !targetAlreadyCancelled {
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_shipment_parcel_items
				SET item_active = 0, supply_status = 'SHORTAGE_CANCELLED', shortage_refunded = 1,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ?`, actor, now, targetPIID); err != nil {
				return ShortageChoiceResult{}, err
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_procurement_tasks
				SET status = 'SHORTAGE_CLOSED', version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ?`, actor, now, preTaskID); err != nil {
				return ShortageChoiceResult{}, err
			}

			nextParcelStatus := shipping.ParcelStatus(pStatusStr)
			nextClaimStatus := shipping.ClaimPending
			if refundDelta.ParcelCancelled {
				nextParcelStatus = shipping.ParcelCancelledShortage
				nextClaimStatus = shipping.ClaimCancelled
			} else if allRemainingReady && nextParcelStatus == shipping.ParcelAwaitingProcurement {
				nextParcelStatus = shipping.ParcelUnredeemed
				nextClaimStatus = shipping.ClaimUnredeemed
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_shipment_parcels
				SET status = ?, claim_status = ?,
				    refunded_freight_minor = refunded_freight_minor + ?,
				    refunded_insurance_minor = refunded_insurance_minor + ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE id = ?`,
				string(nextParcelStatus), string(nextClaimStatus),
				refundDelta.FreightRefundDelta, refundDelta.InsuranceRefundDelta,
				actor, now, parcelID); err != nil {
				return ShortageChoiceResult{}, err
			}

			// S7.1 Shortage Voucher Return / 7-Day Reissue Closure (T0-1 Layer 5d -> 5e)
			if s.benefitPort != nil && parcelSnap.AppliedVoucherID != nil && *parcelSnap.AppliedVoucherID != 0 &&
				(refundDelta.VoucherAction == calculator.VoucherActionReturnOriginal || refundDelta.VoucherAction == calculator.VoucherActionReissue7D) {
				actualAct, _, vErr := s.benefitPort.HandleShortageVoucherTx(ctx, tx, siteCode, userID, *parcelSnap.AppliedVoucherID, parcelID, req.PayableID, actor, now)
				if vErr != nil {
					return ShortageChoiceResult{}, vErr
				}
				if actualAct != "" {
					refundDelta.VoucherAction = actualAct
				}
			}
		}

		if choice == ChoiceCredit {
			// Credit PAID bucket ONLY; NEVER touch fresh_paid_remaining_minor or rail net deposits!
			newPaidMinor := walletPaidMinor + payAmtMinor
			newPaidMicro := walletPaidMicro + payAmtMicro
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_wallet_accounts
				SET paid_balance_minor = ?, paid_balance_micro_usd = ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE user_id = ?`, newPaidMinor, newPaidMicro, actor, now, userID); err != nil {
				return ShortageChoiceResult{}, err
			}
			lotID, err := s.idGen.NextID()
			if err != nil {
				return ShortageChoiceResult{}, err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO br_wallet_lot_entries (
					id, site_code, user_id, entry_type, bucket, direction, currency,
					amount_minor, amount_micro_usd, balance_after_minor, fx_rate_snapshot_id,
					ref_type, ref_id, idempotency_key, is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, 'COMPENSATION', 'PAID', 'CREDIT', ?, ?, ?, ?, NULL, 'COMPENSATION_PAYABLE', ?, ?, 0, ?, ?, ?, ?)`,
				lotID, siteCode, userID, payCur, payAmtMinor, payAmtMicro, newPaidMinor,
				payNo, "wallet:comp:"+req.PayableID.String(), actor, actor, now, now); err != nil {
				return ShortageChoiceResult{}, err
			}

			if !targetAlreadyCancelled {
				if _, err := tx.ExecContext(ctx, `
					UPDATE br_compensation_payables
					SET choice = 'CREDIT', status = 'CREDIT_SETTLED',
					    freight_refund_minor = ?, insurance_refund_minor = ?, voucher_refund_action = ?,
					    choice_idempotency_key = ?, settled_at = ?, version = version + 1, update_by = ?, updated_at = ?
					WHERE id = ?`,
					refundDelta.FreightRefundDelta, refundDelta.InsuranceRefundDelta, refundDelta.VoucherAction,
					idem, now, actor, now, req.PayableID); err != nil {
					return ShortageChoiceResult{}, err
				}
			} else {
				if _, err := tx.ExecContext(ctx, `
					UPDATE br_compensation_payables
					SET choice = 'CREDIT', status = 'CREDIT_SETTLED',
					    choice_idempotency_key = ?, settled_at = ?, version = version + 1, update_by = ?, updated_at = ?
					WHERE id = ?`,
					idem, now, actor, now, req.PayableID); err != nil {
					return ShortageChoiceResult{}, err
				}
			}
			result.CreditedMinor = payAmtMinor
		} else {
			orderID, err := s.idGen.NextID()
			if err != nil {
				return ShortageChoiceResult{}, err
			}
			orderNo, err := generateRef("CMPPAY", now)
			if err != nil {
				return ShortageChoiceResult{}, err
			}
			legID, err := s.idGen.NextID()
			if err != nil {
				return ShortageChoiceResult{}, err
			}
			legNo := orderNo + "-L1"

			if _, err := tx.ExecContext(ctx, `
				INSERT INTO br_buyback_orders (
					id, order_no, site_code, user_id, quote_id, payable_id, fx_rate_snapshot_id, policy_version,
					currency, item_count, gross_minor, gross_micro_usd, total_fee_minor, total_net_minor,
					leg_count, approval_tier, risk_flags_json, status,
					decision_reason, idempotency_key, version, is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, NULL, ?, ?, 1, ?, 1, ?, ?, 0, ?, 1, 'SINGLE_1_OF_1', JSON_ARRAY('SHORTAGE_COMPENSATION'), 'PENDING_APPROVAL', '', ?, 1, 0, ?, ?, ?, ?)`,
				orderID, orderNo, siteCode, userID, req.PayableID, fxSnap.ID,
				payCur, payAmtMinor, payAmtMicro, payAmtMinor,
				"comp_cash:"+req.PayableID.String()+":"+orderID.String(), actor, actor, now, now); err != nil {
				return ShortageChoiceResult{}, err
			}

			if _, err := tx.ExecContext(ctx, `
				INSERT INTO br_payout_legs (
					id, leg_no, order_id, site_code, user_id, leg_seq, rail, principal_rail,
					watermark_reserve_minor, watermark_reserve_micro_usd,
					payout_account_id, channel_code, network, masked_label, dest_hmac, provider_token_ref,
					gross_minor, gross_micro_usd, fee_minor, net_minor, wire_currency, wire_amount_minor,
					status, attempt_count, last_failure_reason, version, is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, 1, 'FIAT', 'OVERFLOW', 0, 0, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'PENDING_APPROVAL', 0, '', 1, 0, ?, ?, ?, ?)`,
				legID, legNo, orderID, siteCode, userID,
				payoutAcc.ID, payoutAcc.ChannelCode, payoutAcc.MaskedLabel, payoutAcc.DestHMAC, payoutAcc.ProviderTokenRef,
				payAmtMinor, payAmtMicro, payAmtMinor, payCur, payAmtMinor,
				actor, actor, now, now); err != nil {
				return ShortageChoiceResult{}, err
			}

			if !targetAlreadyCancelled {
				if _, err := tx.ExecContext(ctx, `
					UPDATE br_compensation_payables
					SET choice = 'CASH', status = 'CASH_PAYOUT_PENDING', payout_order_id = ?,
					    freight_refund_minor = ?, insurance_refund_minor = ?, voucher_refund_action = ?,
					    choice_idempotency_key = ?, version = version + 1, update_by = ?, updated_at = ?
					WHERE id = ?`,
					orderID, refundDelta.FreightRefundDelta, refundDelta.InsuranceRefundDelta, refundDelta.VoucherAction,
					idem, actor, now, req.PayableID); err != nil {
					return ShortageChoiceResult{}, err
				}
			} else {
				if _, err := tx.ExecContext(ctx, `
					UPDATE br_compensation_payables
					SET choice = 'CASH', status = 'CASH_PAYOUT_PENDING', payout_order_id = ?,
					    choice_idempotency_key = ?, version = version + 1, update_by = ?, updated_at = ?
					WHERE id = ?`,
					orderID, idem, actor, now, req.PayableID); err != nil {
					return ShortageChoiceResult{}, err
				}
			}
			result.PayoutOrderNo = orderNo
		}

		// Write idempotent SHORTAGE_COMPENSATED Outbox event (includes original-method freight/insurance refund instruction)
		if !targetAlreadyCancelled {
			if err := s.insertOutboxTx(ctx, tx, siteCode, "COMPENSATION_PAYABLE", payNo, shipping.EventShortageCompensated, "outbox:shortage_comp:"+req.PayableID.String(), map[string]any{
				"payable_id":             req.PayableID.String(),
				"payable_no":             payNo,
				"parcel_id":              parcelID.String(),
				"parcel_ref":             parcelRef,
				"user_id":                userID.String(),
				"currency":               payCur,
				"choice":                 string(choice),
				"amount_minor":           payAmtMinor,
				"amount_micro_usd":       payAmtMicro,
				"freight_refund_minor":   refundDelta.FreightRefundDelta,
				"insurance_refund_minor": refundDelta.InsuranceRefundDelta,
				"voucher_refund_action":  refundDelta.VoucherAction,
				"parcel_cancelled":       refundDelta.ParcelCancelled,
			}, actor, now); err != nil {
				return ShortageChoiceResult{}, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return ShortageChoiceResult{}, err
	}
	pv, err := s.getPayableByID(ctx, req.PayableID)
	if err != nil {
		return ShortageChoiceResult{}, err
	}
	result.Payable = pv
	return result, nil
}

func (s *Service) insertOutboxTx(ctx context.Context, tx *sql.Tx, siteCode, aggType, aggID, evType, idemKey string, payload any, actor string, now time.Time) error {
	evID, err := s.idGen.NextID()
	if err != nil {
		return err
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT IGNORE INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
		evID, siteCode, aggType, aggID, evType, idemKey, raw, now, actor, actor, now, now)
	return err
}

func (s *Service) getTaskByID(ctx context.Context, taskID idgen.ID) (ProcurementTask, error) {
	var t ProcurementTask
	var actual sql.NullInt64
	var boughtAt, arrivedAt sql.NullTime
	var st string
	err := s.db.QueryRowContext(ctx, `
		SELECT t.id, t.task_no, t.parcel_id, p.parcel_ref, t.parcel_item_id, t.vault_item_id,
		       p.user_id, u.public_uid, t.sku_id, t.sku_code, t.sku_name, t.sku_type,
		       t.site_code, t.warehouse_id, t.budget_currency, t.max_budget_minor,
		       COALESCE(sp.approved_fmv_minor, t.max_budget_minor) AS live_fmv_minor,
		       t.actual_purchase_minor, COALESCE(t.verified_cert_no, ''), t.sla_deadline_at,
		       t.bought_at, t.arrived_at, t.shortage_reason, t.status, t.version, t.created_at, t.updated_at
		FROM br_procurement_tasks t
		JOIN br_shipment_parcels p ON p.id = t.parcel_id
		JOIN bd_users u ON u.id = p.user_id
		LEFT JOIN bd_sku_site_prices sp ON sp.sku_id = t.sku_id AND sp.site_code = t.site_code AND sp.is_delete = 0
		WHERE t.id = ? AND t.is_delete = 0 LIMIT 1`, taskID).Scan(
		&t.ID, &t.TaskNo, &t.ParcelID, &t.ParcelRef, &t.ParcelItemID, &t.VaultItemID,
		&t.UserID, &t.UserPublicUID, &t.SKUID, &t.SKUCode, &t.SKUName, &t.SKUType,
		&t.SiteCode, &t.WarehouseID, &t.BudgetCurrency, &t.MaxBudgetMinor, &t.LiveFMVMinor,
		&actual, &t.VerifiedCertNo, &t.SLADeadlineAt,
		&boughtAt, &arrivedAt, &t.ShortageReason, &st, &t.Version, &t.CreatedAt, &t.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return ProcurementTask{}, ErrTaskNotFound
	}
	if err != nil {
		return ProcurementTask{}, err
	}
	if actual.Valid {
		v := actual.Int64
		t.ActualPurchaseMinor = &v
	}
	if boughtAt.Valid {
		tm := boughtAt.Time.UTC()
		t.BoughtAt = &tm
	}
	if arrivedAt.Valid {
		tm := arrivedAt.Time.UTC()
		t.ArrivedAt = &tm
	}
	t.Status = TaskStatus(st)
	t.SLADeadlineAt = t.SLADeadlineAt.UTC()
	t.CreatedAt = t.CreatedAt.UTC()
	t.UpdatedAt = t.UpdatedAt.UTC()
	return t, nil
}

func scanPayableView(row interface{ Scan(...any) error }) (CompensationPayableView, error) {
	var v CompensationPayableView
	var choiceStr, statusStr string
	var poID sql.NullInt64
	var settledAt sql.NullTime
	err := row.Scan(
		&v.ID, &v.PayableNo, &v.ParcelID, &v.ParcelRef, &v.VaultItemID,
		&v.SKUCode, &v.SKUName, &v.FrontImageURL, &v.SiteCode, &v.Currency,
		&v.FrozenFMVMinor, &v.LiveFMVMinor, &v.AmountMinor,
		&v.FreightRefundMinor, &v.InsuranceRefundMinor, &v.VoucherRefundAction,
		&choiceStr, &statusStr, &poID, &v.PayoutOrderNo,
		&v.CreatedAt, &settledAt,
	)
	if err != nil {
		return CompensationPayableView{}, err
	}
	v.Choice = CompChoice(choiceStr)
	v.Status = CompStatus(statusStr)
	if poID.Valid {
		id := idgen.ID(poID.Int64)
		v.PayoutOrderID = &id
	}
	if settledAt.Valid {
		t := settledAt.Time.UTC()
		v.SettledAt = &t
	}
	v.CreatedAt = v.CreatedAt.UTC()
	return v, nil
}

func (s *Service) getPayableByID(ctx context.Context, payableID idgen.ID) (CompensationPayableView, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT cp.id, cp.payable_no, cp.parcel_id, p.parcel_ref, cp.vault_item_id,
		       pi.sku_code, pi.sku_name, pi.front_image_url, cp.site_code, cp.currency,
		       cp.frozen_fmv_minor, cp.live_fmv_minor, cp.amount_minor,
		       cp.freight_refund_minor, cp.insurance_refund_minor, cp.voucher_refund_action,
		       cp.choice, cp.status, cp.payout_order_id, COALESCE(bo.order_no, ''),
		       cp.created_at, cp.settled_at
		FROM br_compensation_payables cp
		JOIN br_shipment_parcels p ON p.id = cp.parcel_id
		JOIN br_shipment_parcel_items pi ON pi.parcel_id = cp.parcel_id AND pi.vault_item_id = cp.vault_item_id
		LEFT JOIN br_buyback_orders bo ON bo.id = cp.payout_order_id
		WHERE cp.id = ? AND cp.is_delete = 0 LIMIT 1`, payableID)
	v, err := scanPayableView(row)
	if errors.Is(err, sql.ErrNoRows) {
		return CompensationPayableView{}, ErrPayableNotFound
	}
	return v, err
}

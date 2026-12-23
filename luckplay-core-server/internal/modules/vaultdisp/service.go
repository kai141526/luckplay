package vaultdisp

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

// DBTX abstracts *sql.Tx or *sql.DB so vaultdisp always participates in the caller's T0-1 transaction.
type DBTX interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

const vaultItemSelectCols = `
	id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
	sku_code, sku_name, ip_code, sku_type,
	source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
	supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
	status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
	currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
	compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
	item_snapshot_json, disposed_ref, disposed_at, version,
	create_by, update_by, created_at, updated_at`

func ScanVaultItem(row interface{ Scan(...any) error }) (VaultItem, error) {
	var it VaultItem
	var skuType, src, status, lineage string
	var holdsPhys, holdsQuota, unlocked, expired uint8
	var snapBytes []byte
	var disposedAt sql.NullTime
	err := row.Scan(
		&it.ID, &it.ItemNo, &it.SiteCode, &it.OwnerUserID, &it.SKUID, &it.WarehouseID,
		&it.SKUCode, &it.SKUName, &it.IPCode, &skuType,
		&it.SourceDrawID, &it.SourcePoolVersionID, &it.FairnessSeedID, &it.TierCode, &it.TicketNo, &it.DrawNonce,
		&src, &it.QuotaRevision, &holdsPhys, &holdsQuota,
		&status, &lineage, &unlocked, &it.ShipDeadlineAt, &expired,
		&it.Currency, &it.FrozenFMVMinor, &it.CompiledMaxCashMinor, &it.CompiledMaxCreditMinor,
		&it.CompiledMaxCashMicroUSD, &it.OutOfStockCompMicroUSD,
		&snapBytes, &it.DisposedRef, &disposedAt, &it.Version,
		&it.CreateBy, &it.UpdateBy, &it.CreatedAt, &it.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return VaultItem{}, ErrItemNotFound
		}
		return VaultItem{}, err
	}
	it.SKUType = catalog.SKUType(skuType)
	it.SupplySource = warehouse.SupplySource(src)
	it.Status = Status(status)
	it.OriginLineage = ledger.OriginLineage(lineage)
	it.HoldsPhysicalStock = holdsPhys == 1
	it.HoldsPreorderQuota = holdsQuota == 1
	it.ReleaseUnlocked = unlocked == 1
	it.ShipExpired = expired == 1
	it.ItemSnapshotJSON = json.RawMessage(snapBytes)
	it.ShipDeadlineAt = it.ShipDeadlineAt.UTC()
	it.CreatedAt = it.CreatedAt.UTC()
	it.UpdatedAt = it.UpdatedAt.UTC()
	if disposedAt.Valid {
		t := disposedAt.Time.UTC()
		it.DisposedAt = &t
	}
	return it, nil
}

// Service is the shared, transaction-scoped vault disposition manager used by S3.3 / S4 / S5.
// All mutations preserve T0-1 lock order, T0-2 origin-lineage gates, and T0-4 exclusive single-release bits.
type Service struct{}

func NewService() *Service {
	return &Service{}
}

// CanTransition validates the legal vault item state machine across sellback, cashout, and shipping.
func CanTransition(from, to Status) bool {
	switch from {
	case StatusKept:
		return to == StatusSoldBack ||
			to == StatusCashoutLocked ||
			to == StatusShipPaymentPending ||
			to == StatusShipLocked
	case StatusCashoutLocked:
		return to == StatusKept || to == StatusCashoutCompleted
	case StatusShipPaymentPending:
		return to == StatusKept || to == StatusShipLocked
	case StatusShipLocked:
		return to == StatusShippedOut || to == StatusShortageCompensated
	default:
		return false
	}
}

// ShouldReleaseStockOnTransition enforces T0-4:
// - SOLD_BACK (sellback credited) -> release held stock/quota back to pool once
// - CASHOUT_COMPLETED (final cashout settled) -> release held stock/quota back to pool once
// - CASHOUT_LOCKED / SHIP_PAYMENT_PENDING / SHIP_LOCKED -> MUST KEEP HOLD (never early-release!)
func ShouldReleaseStockOnTransition(to Status) bool {
	return to == StatusSoldBack || to == StatusCashoutCompleted
}

// ShouldClearHoldBitOnTransition returns true for all terminal states where the item no longer holds
// active warehouse reservation (including SHIPPED_OUT and SHORTAGE_COMPENSATED, which clear hold bits
// without returning units to pool_allocated_available).
func ShouldClearHoldBitOnTransition(to Status) bool {
	return to == StatusSoldBack || to == StatusCashoutCompleted || to == StatusShippedOut || to == StatusShortageCompensated
}

// ValidateDispositionAction enforces T0-2 (un-unlocked FREE_LOCKED cannot cashout or ship)
// and D-012 (expired ship deadline blocks shipping while preserving sellback/cashout).
func ValidateDispositionAction(it VaultItem, target Status, nowUTC time.Time) error {
	if !CanTransition(it.Status, target) {
		return fmt.Errorf("%w: %s -> %s", ErrInvalidTransition, it.Status, target)
	}
	if it.HoldsPhysicalStock && it.HoldsPreorderQuota {
		return ErrDualHoldInvariant
	}
	switch target {
	case StatusSoldBack:
		return ledger.ValidateVaultDisposition(it.OriginLineage, it.ReleaseUnlocked, ledger.DispositionCreditBuyback)
	case StatusCashoutLocked:
		if err := ledger.ValidateVaultDisposition(it.OriginLineage, it.ReleaseUnlocked, ledger.DispositionCashBuyback); err != nil {
			return ErrFreeLockedDenied
		}
		return nil
	case StatusShipPaymentPending, StatusShipLocked:
		if it.Status == StatusKept {
			if err := ledger.ValidateVaultDisposition(it.OriginLineage, it.ReleaseUnlocked, ledger.DispositionPhysicalShip); err != nil {
				return ErrFreeLockedDenied
			}
			if it.ShipExpired || !nowUTC.UTC().Before(it.ShipDeadlineAt.UTC()) {
				return ErrShipWindowExpired
			}
		}
		return nil
	default:
		return nil
	}
}

// ApplyTransitionPure computes the next VaultItem state and exact ReleaseDelta in pure memory (shared by SQL & unit tests).
func ApplyTransitionPure(it VaultItem, target Status, disposedRef, actor string, nowUTC time.Time) (VaultItem, ReleaseDelta, error) {
	if err := ValidateDispositionAction(it, target, nowUTC); err != nil {
		return it, ReleaseDelta{}, err
	}
	hold := supply.VaultItemHold{
		VaultItemID:        int64(it.ID),
		HoldsPhysicalStock: it.HoldsPhysicalStock,
		HoldsPreorderQuota: it.HoldsPreorderQuota,
	}
	if err := hold.Validate(); err != nil {
		return it, ReleaseDelta{}, ErrDualHoldInvariant
	}

	var delta ReleaseDelta
	if ShouldClearHoldBitOnTransition(target) {
		var releasedPhys, releasedQuota bool
		var err error
		if hold, releasedPhys, err = hold.ReleasePhysicalOnce(); err != nil {
			return it, ReleaseDelta{}, ErrDualHoldInvariant
		}
		if hold, releasedQuota, err = hold.ReleasePreorderQuotaOnce(); err != nil {
			return it, ReleaseDelta{}, ErrDualHoldInvariant
		}
		// Only SOLD_BACK and CASHOUT_COMPLETED return units back to pool_allocated_available / quota_granted;
		// SHIPPED_OUT and SHORTAGE_COMPENSATED clear the hold bit without returning stock to the draw pool.
		if ShouldReleaseStockOnTransition(target) && (releasedPhys || releasedQuota) {
			delta = ReleaseDelta{
				ReleasedPhysicalStock: releasedPhys,
				ReleasedPreorderQuota: releasedQuota,
				WarehouseID:           it.WarehouseID,
				SKUID:                 it.SKUID,
				QuotaRevision:         it.QuotaRevision,
			}
		}
	}

	next := it
	next.Status = target
	next.HoldsPhysicalStock = hold.HoldsPhysicalStock
	next.HoldsPreorderQuota = hold.HoldsPreorderQuota
	if target == StatusKept {
		next.DisposedRef = ""
		next.DisposedAt = nil
	} else {
		next.DisposedRef = strings.TrimSpace(disposedRef)
		if target == StatusSoldBack || target == StatusCashoutCompleted || target == StatusShippedOut || target == StatusShortageCompensated {
			t := nowUTC.UTC()
			next.DisposedAt = &t
		}
	}
	next.UpdateBy = actor
	next.UpdatedAt = nowUTC.UTC()
	next.Version++
	return next, delta, nil
}

// ApplyShipExpiryPure marks a KEPT item past ship_deadline_at as ship_expired=1 and atomically releases its hold bit once.
// Does NOT change status (item remains KEPT so the player can still sell back or cash out without double-releasing stock).
func ApplyShipExpiryPure(it VaultItem, actor string, nowUTC time.Time) (VaultItem, ReleaseDelta, error) {
	if it.Status != StatusKept {
		return it, ReleaseDelta{}, fmt.Errorf("%w: only KEPT items can expire shipping window (current=%s)", ErrInvalidTransition, it.Status)
	}
	if it.ShipExpired {
		return it, ReleaseDelta{}, nil
	}
	if nowUTC.UTC().Before(it.ShipDeadlineAt.UTC()) {
		return it, ReleaseDelta{}, fmt.Errorf("%w: ship deadline %s has not elapsed", ErrInvalidTransition, it.ShipDeadlineAt.UTC().Format(time.RFC3339))
	}
	hold := supply.VaultItemHold{
		VaultItemID:        int64(it.ID),
		HoldsPhysicalStock: it.HoldsPhysicalStock,
		HoldsPreorderQuota: it.HoldsPreorderQuota,
	}
	if err := hold.Validate(); err != nil {
		return it, ReleaseDelta{}, ErrDualHoldInvariant
	}
	var delta ReleaseDelta
	var releasedPhys, releasedQuota bool
	var err error
	if hold, releasedPhys, err = hold.ReleasePhysicalOnce(); err != nil {
		return it, ReleaseDelta{}, ErrDualHoldInvariant
	}
	if hold, releasedQuota, err = hold.ReleasePreorderQuotaOnce(); err != nil {
		return it, ReleaseDelta{}, ErrDualHoldInvariant
	}
	if releasedPhys || releasedQuota {
		delta = ReleaseDelta{
			ReleasedPhysicalStock: releasedPhys,
			ReleasedPreorderQuota: releasedQuota,
			WarehouseID:           it.WarehouseID,
			SKUID:                 it.SKUID,
			QuotaRevision:         it.QuotaRevision,
		}
	}

	next := it
	next.ShipExpired = true
	next.HoldsPhysicalStock = hold.HoldsPhysicalStock
	next.HoldsPreorderQuota = hold.HoldsPreorderQuota
	next.UpdateBy = actor
	next.UpdatedAt = nowUTC.UTC()
	next.Version++
	return next, delta, nil
}

// LockItemsForUpdate locks br_vault_items strictly in ascending ID order (T0-1 Layer 3) and verifies ownership.
func (s *Service) LockItemsForUpdate(ctx context.Context, tx DBTX, ownerUserID idgen.ID, itemIDs []idgen.ID) ([]VaultItem, error) {
	if len(itemIDs) == 0 {
		return nil, nil
	}
	seen := make(map[idgen.ID]bool, len(itemIDs))
	sorted := make([]idgen.ID, 0, len(itemIDs))
	for _, id := range itemIDs {
		if id == 0 || seen[id] {
			continue
		}
		seen[id] = true
		sorted = append(sorted, id)
	}
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })

	ph := make([]string, len(sorted))
	args := make([]any, len(sorted))
	for i, id := range sorted {
		ph[i] = "?"
		args[i] = id
	}
	q := `SELECT ` + vaultItemSelectCols + ` FROM br_vault_items WHERE is_delete = 0 AND id IN (` + strings.Join(ph, ",") + `) ORDER BY id ASC FOR UPDATE`
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]VaultItem, 0, len(sorted))
	for rows.Next() {
		it, err := ScanVaultItem(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(items) != len(sorted) {
		return nil, ErrItemNotFound
	}
	for _, it := range items {
		if ownerUserID != 0 && it.OwnerUserID != ownerUserID {
			return nil, ErrItemNotOwned
		}
	}
	return items, nil
}

// TransitionAndReleaseOnce persists an optimistic-locked status & single-release transition on the caller's tx.
func (s *Service) TransitionAndReleaseOnce(ctx context.Context, tx DBTX, it VaultItem, target Status, disposedRef, actor string, nowUTC time.Time) (VaultItem, ReleaseDelta, error) {
	next, delta, err := ApplyTransitionPure(it, target, disposedRef, actor, nowUTC)
	if err != nil {
		return it, ReleaseDelta{}, err
	}
	var holdsPhys, holdsQuota int
	if next.HoldsPhysicalStock {
		holdsPhys = 1
	}
	if next.HoldsPreorderQuota {
		holdsQuota = 1
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE br_vault_items
		SET status = ?, holds_physical_stock = ?, holds_preorder_quota = ?,
		    disposed_ref = ?, disposed_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND version = ? AND is_delete = 0`,
		string(next.Status), holdsPhys, holdsQuota,
		next.DisposedRef, next.DisposedAt, next.UpdateBy, next.UpdatedAt,
		it.ID, it.Version,
	)
	if err != nil {
		return it, ReleaseDelta{}, err
	}
	aff, err := res.RowsAffected()
	if err != nil {
		return it, ReleaseDelta{}, err
	}
	if aff == 0 {
		return it, ReleaseDelta{}, ErrVersionConflict
	}
	return next, delta, nil
}

// MarkShipExpiredAndReleaseOnce persists shipping expiry and flips hold bits 1 -> 0 once on the caller's tx.
func (s *Service) MarkShipExpiredAndReleaseOnce(ctx context.Context, tx DBTX, it VaultItem, actor string, nowUTC time.Time) (VaultItem, ReleaseDelta, error) {
	next, delta, err := ApplyShipExpiryPure(it, actor, nowUTC)
	if err != nil {
		return it, ReleaseDelta{}, err
	}
	if next.Version == it.Version {
		return it, ReleaseDelta{}, nil
	}
	var holdsPhys, holdsQuota int
	if next.HoldsPhysicalStock {
		holdsPhys = 1
	}
	if next.HoldsPreorderQuota {
		holdsQuota = 1
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE br_vault_items
		SET ship_expired = 1, holds_physical_stock = ?, holds_preorder_quota = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND version = ? AND ship_expired = 0 AND is_delete = 0`,
		holdsPhys, holdsQuota, next.UpdateBy, next.UpdatedAt, it.ID, it.Version,
	)
	if err != nil {
		return it, ReleaseDelta{}, err
	}
	aff, err := res.RowsAffected()
	if err != nil {
		return it, ReleaseDelta{}, err
	}
	if aff == 0 {
		return it, ReleaseDelta{}, ErrVersionConflict
	}
	return next, delta, nil
}

// UnlockUserFreeLockedItems locks all un-unlocked KEPT FREE_LOCKED items for a user (in id ASC order, Layer 3)
// and flips release_unlocked = 1, returning the exact cash-ceiling micro_usd to shift from
// br_treasury_solvency.locked_promo_ceiling_micro_usd -> eligible_kept_ceiling_micro_usd (Layer 5).
func (s *Service) UnlockUserFreeLockedItems(ctx context.Context, tx DBTX, userID idgen.ID, actor string, nowUTC time.Time) (UnlockResult, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, compiled_max_cash_micro_usd
		FROM br_vault_items
		WHERE owner_user_id = ? AND origin_lineage = 'FREE_LOCKED' AND release_unlocked = 0
		  AND status = 'KEPT' AND is_delete = 0
		ORDER BY id ASC
		FOR UPDATE`, userID)
	if err != nil {
		return UnlockResult{}, err
	}
	defer func() { _ = rows.Close() }()

	var ids []idgen.ID
	var totalCeiling int64
	for rows.Next() {
		var id idgen.ID
		var ceiling int64
		if err := rows.Scan(&id, &ceiling); err != nil {
			return UnlockResult{}, err
		}
		ids = append(ids, id)
		totalCeiling += ceiling
	}
	if err := rows.Err(); err != nil {
		return UnlockResult{}, err
	}
	if len(ids) == 0 {
		return UnlockResult{}, nil
	}

	ph := make([]string, len(ids))
	args := make([]any, 0, len(ids)+2)
	args = append(args, actor, nowUTC.UTC())
	for i, id := range ids {
		ph[i] = "?"
		args = append(args, id)
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE br_vault_items
		SET release_unlocked = 1, version = version + 1, update_by = ?, updated_at = ?
		WHERE id IN (`+strings.Join(ph, ",")+`) AND release_unlocked = 0 AND is_delete = 0`, args...)
	if err != nil {
		return UnlockResult{}, err
	}
	return UnlockResult{
		UnlockedCount:          len(ids),
		ShiftedCeilingMicroUSD: totalCeiling,
	}, nil
}

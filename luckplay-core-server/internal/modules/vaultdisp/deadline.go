package vaultdisp

import (
	"context"
	"database/sql"
	"errors"
	"luckplay-core-server/internal/platform/deadline"
	"luckplay-core-server/internal/platform/idgen"
	"time"
)

// Shipping expiry releases only the physical/quota hold. The item remains
// KEPT and its sellback/cashout liability must not be reduced.
func (s *Service) ExpiryHandler(db *sql.DB) deadline.Handler {
	return func(ctx context.Context, t deadline.Task) error {
		tx, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if err != nil {
			return err
		}
		defer tx.Rollback()
		items, err := s.LockItemsForUpdate(ctx, tx, 0, []idgen.ID{t.BusinessID})
		if err != nil {
			return err
		}
		it := items[0]
		var now time.Time
		if err = tx.QueryRowContext(ctx, "SELECT UTC_TIMESTAMP(6)").Scan(&now); err != nil {
			return err
		}
		if it.SiteCode != t.Site || !it.ShipDeadlineAt.Equal(t.At) || now.Before(t.At) {
			return deadline.ErrStale
		}
		// Repair can observe KEPT just before a shipment or cashout acquires the item.
		if it.Status == StatusCashoutLocked || it.Status == StatusShipPaymentPending {
			if err = t.CancelClaim(ctx, tx); err != nil {
				return err
			}
			return tx.Commit()
		}
		if it.Status == StatusKept && !it.ShipExpired {
			_, d, e := s.MarkShipExpiredAndReleaseOnce(ctx, tx, it, deadline.Actor, now)
			if e != nil {
				return e
			}
			one := func(q string, args ...any) error {
				r, e := tx.ExecContext(ctx, q, args...)
				if e != nil {
					return e
				}
				n, e := r.RowsAffected()
				if e != nil {
					return e
				}
				if n != 1 {
					return errors.New("deadline: inventory or exposure invariant")
				}
				return nil
			}
			if d.ReleasedPhysicalStock || d.ReleasedPreorderQuota {
				var dummy int
				if e = tx.QueryRowContext(ctx, "SELECT 1 FROM br_inv_sku_supply_state WHERE warehouse_id=? AND sku_id=? AND is_delete=0 FOR UPDATE", d.WarehouseID, d.SKUID).Scan(&dummy); e != nil {
					return e
				}
			}
			if d.ReleasedPhysicalStock {
				e = one(`UPDATE br_inv_supply_ledger SET granted_shippable=granted_shippable-1,pool_allocated_available=pool_allocated_available+1,version=version+1,update_by=?,updated_at=? WHERE warehouse_id=? AND sku_id=? AND granted_shippable>0 AND is_delete=0`, deadline.Actor, now, d.WarehouseID, d.SKUID)
				if e != nil {
					return e
				}
			}
			if d.ReleasedPreorderQuota {
				e = one(`UPDATE br_inv_futures_quota_ledger SET quota_granted=quota_granted-1,version=version+1,update_by=?,updated_at=? WHERE warehouse_id=? AND sku_id=? AND supply_revision=? AND quota_granted>0 AND is_delete=0`, deadline.Actor, now, d.WarehouseID, d.SKUID, d.QuotaRevision)
				if e != nil {
					return e
				}
			}
			// T0-1: solvency comes after inventory and before the final task fence.
			var frozen bool
			if e = tx.QueryRowContext(ctx, "SELECT reconcile_only FROM br_treasury_solvency WHERE site_code=? AND is_delete=0 FOR UPDATE", t.Site).Scan(&frozen); e != nil {
				return e
			}
			if frozen {
				return errors.New("deadline: reconciliation freeze")
			}
			if d.ReleasedPreorderQuota && it.OutOfStockCompMicroUSD > 0 {
				amount := it.OutOfStockCompMicroUSD
				if e = one(`UPDATE br_treasury_solvency SET unprocured_futures_exposure_micro_usd=unprocured_futures_exposure_micro_usd-?,version=version+1,update_by=?,updated_at=? WHERE site_code=? AND unprocured_futures_exposure_micro_usd>=? AND is_delete=0`, amount, deadline.Actor, now, t.Site, amount); e != nil {
					return e
				}
			}
		}
		if err = t.Finish(ctx, tx); err != nil {
			return err
		}
		return tx.Commit()
	}
}

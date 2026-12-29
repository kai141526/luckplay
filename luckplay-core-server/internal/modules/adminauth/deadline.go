package adminauth

import (
	"context"
	"database/sql"

	"luckplay-core-server/internal/platform/deadline"
)

// ExpiryHandler locks the approval before fencing the lease in the same transaction.
func ExpiryHandler(db *sql.DB) deadline.Handler {
	return func(ctx context.Context, t deadline.Task) error {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer tx.Rollback()
		result, err := tx.ExecContext(ctx, `UPDATE sys_maker_checker_approvals SET status='EXPIRED',update_by=?
 WHERE id=? AND site_code=? AND is_delete=0 AND auth_mode='DEV_DUAL_OPERATOR' AND approval_no=CONCAT('APR-',id)
 AND status IN ('PENDING_CHECKER','APPROVED') AND consumed_at IS NULL AND expires_at=? AND expires_at<=UTC_TIMESTAMP(6)`, deadline.Actor, t.BusinessID, t.Site, t.At)
		if err != nil {
			return err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			err = t.CancelClaim(ctx, tx)
		} else {
			err = t.Finish(ctx, tx)
		}
		if err != nil {
			return err
		}
		return tx.Commit()
	}
}

package cashier

import (
	"context"
	"database/sql"
	"errors"
	"luckplay-core-server/internal/platform/deadline"
	"time"
)

// ExpireTopup serializes against payment callbacks. Only the winning state
// transition may release a reserved voucher; late payments remain traceable.
func (s *Service) ExpireTopup(ctx context.Context, t deadline.Task) error {
	r, ok := s.repo.(*MySQLRepository)
	if !ok {
		return errors.New("deadline: MySQL required")
	}
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var at, now time.Time
	err = tx.QueryRowContext(ctx, `SELECT pay_expires_at,UTC_TIMESTAMP(6) FROM br_payment_attempts WHERE id=? AND site_code=? AND purpose='TOPUP' AND is_delete=0 FOR UPDATE`, t.BusinessID, t.Site).Scan(&at, &now)
	if err != nil {
		return err
	}
	if !at.Equal(t.At) || now.Before(at) {
		return deadline.ErrStale
	}
	return r.expireInTx(ctx, tx, t.BusinessID, deadline.Actor, now, &t)
}

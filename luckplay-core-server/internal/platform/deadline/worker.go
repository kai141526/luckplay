package deadline

import (
	"context"
	"errors"
	"log"
	"luckplay-core-server/internal/platform/idgen"
	"time"
)

// Reconcile only missing entries. Keyset pages and a bounded pace keep
// historical imports off the request path. Duplicate rows never reset a lease.
func (w *Worker) Repair(ctx context.Context) error {
	sources := []struct {
		k                    Kind
		table, field, filter string
	}{
		// Only adminauth owns APR-<id>. Cashout and marketing share this table.
		{Approval, "sys_maker_checker_approvals", "expires_at", "approval_no=CONCAT('APR-',id) AND auth_mode='DEV_DUAL_OPERATOR' AND status IN ('PENDING_CHECKER','APPROVED') AND consumed_at IS NULL"},
		{Topup, "br_payment_attempts", "pay_expires_at", "purpose='TOPUP' AND status IN ('INITIATED','PENDING_PAY')"},
		{Shipping, "br_shipment_parcels", "pay_expires_at", "status='PENDING_PAYMENT' AND pay_expires_at IS NOT NULL"},
		{Vault, "br_vault_items", "ship_deadline_at", "status='KEPT' AND ship_expired=0"},
	}
	for _, src := range sources {
		var cursor idgen.ID
		for {
			// Only constant table/column names from the registry above are interpolated.
			rows, err := w.DB.QueryContext(ctx, "SELECT id,site_code,"+src.field+" FROM "+src.table+" b WHERE id>? AND is_delete=0 AND "+src.filter+" AND NOT EXISTS (SELECT 1 FROM sys_scheduled_tasks q WHERE q.site_code=b.site_code AND q.domain_code=? AND q.task_type=? AND q.business_id=b.id) ORDER BY id LIMIT 200", cursor, src.k.Domain, src.k.Action)
			if err != nil {
				return err
			}
			var page []Task
			for rows.Next() {
				var t Task
				if err = rows.Scan(&t.BusinessID, &t.Site, &t.At); err != nil {
					rows.Close()
					return err
				}
				page = append(page, t)
				cursor = t.BusinessID
			}
			rows.Close()
			if err = rows.Err(); err != nil {
				return err
			}
			if len(page) == 0 {
				break
			}
			// Insert the whole page in one round trip, protected by the business unique key.
			stmt := "INSERT INTO sys_scheduled_tasks (id,site_code,domain_code,task_type,business_id,execute_at,next_run_at,create_by,update_by) VALUES "
			args := make([]any, 0, len(page)*7)
			for i, t := range page {
				id, err := w.Gen.NextID()
				if err != nil {
					return err
				}
				if i > 0 {
					stmt += ","
				}
				stmt += "(?,?,?,?,?,?,?,'sys:deadline','sys:deadline')"
				args = append(args, id, t.Site, src.k.Domain, src.k.Action, t.BusinessID, t.At, t.At)
			}
			if _, err = w.DB.ExecContext(ctx, stmt+" ON DUPLICATE KEY UPDATE id=id", args...); err != nil {
				return err
			}
			if len(page) < 200 {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(100 * time.Millisecond):
			}
		}
	}
	return nil
}
func (w *Worker) Run(ctx context.Context) {
	go func() {
		for {
			if err := w.Repair(ctx); err != nil && ctx.Err() == nil {
				log.Printf("[deadline] repair failed: %T", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(15 * time.Minute):
			}
		}
	}()
	const slots = 4
	done := make(chan struct{}, slots)
	busy := 0
	poll := time.Second
	var refresh time.Time
	for ctx.Err() == nil {
		if time.Now().After(refresh) {
			var n int
			if err := w.DB.QueryRowContext(ctx, "SELECT poll_interval_seconds FROM sys_job_schedules WHERE job_code=?", JobCode).Scan(&n); err == nil && n >= 1 && n <= 5 {
				poll = time.Duration(n) * time.Second
			}
			refresh = time.Now().Add(5 * time.Second)
		}
		if busy == slots {
			select {
			case <-ctx.Done():
				return
			case <-done:
				busy--
			}
			continue
		}
		batch, err := w.claim(ctx, slots-busy)
		if err != nil {
			log.Printf("[deadline] claim failed: %T", err)
		} else {
			if time.Until(refresh) > 4*time.Second {
				_, _ = w.DB.ExecContext(ctx, "UPDATE sys_job_schedules SET last_run_at=UTC_TIMESTAMP(6),last_status='HEALTHY',update_by='sys:deadline' WHERE job_code=? AND (last_run_at IS NULL OR last_run_at<UTC_TIMESTAMP(6)-INTERVAL 10 SECOND)", JobCode)
			}
			for _, task := range batch {
				busy++
				go func(t Task) {
					defer func() { done <- struct{}{} }()
					if err := w.execute(ctx, t); err != nil && !errors.Is(err, ErrStale) && ctx.Err() == nil {
						log.Printf("[deadline] task=%s kind=%s failed: %T", t.ID.String(), t.Action, err)
						if e := w.fail(ctx, t, "HANDLER_FAILED"); e != nil {
							log.Printf("[deadline] retry persistence failed: %T", e)
						}
					}
				}(task)
			}
			if busy == slots {
				continue
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-done:
			busy--
		case <-time.After(poll):
		}
	}
}

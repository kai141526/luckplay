// Package deadline persists one current schedule per business action. Domain
// writes and the final lease check share a transaction, never a network call.
package deadline

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"luckplay-core-server/internal/platform/idgen"
	"sort"
	"time"
)

const JobCode = "core_shipping_timeout_sweeper" // Preserve the S8.3 job ID and history.
const Actor = "sys:deadline"

type Kind struct{ Domain, Action string }

var (
	Approval = Kind{"ADMINAUTH", "APPROVAL_EXPIRE"}
	Topup    = Kind{"PAYMENTS", "TOPUP_EXPIRE"}
	Shipping = Kind{"SHIPPING", "SHIPPING_EXPIRE"}
	Vault    = Kind{"VAULT", "SHIP_DEADLINE"}
	ErrStale = errors.New("deadline: stale claim")
)

type Task struct {
	due                   time.Time
	ID, BusinessID, Token idgen.ID
	Site                  string
	Kind
	At      time.Time
	Version uint64
}
type Handler func(context.Context, Task) error

// Schedule is called after locking/writing the business row. A changed deadline
// fences every older claim. Replaying the same request preserves its state.
func Schedule(ctx context.Context, tx *sql.Tx, gen *idgen.Generator, kind Kind, site string, object idgen.ID, at time.Time, actor string) error {
	if gen == nil {
		return errors.New("deadline: missing generator")
	}
	return ScheduleWithID(ctx, tx, gen.NextID, kind, site, object, at, actor)
}

// ScheduleWithID also accepts the transaction's existing Snowflake factory.
func ScheduleWithID(ctx context.Context, tx *sql.Tx, next func() (idgen.ID, error), kind Kind, site string, object idgen.ID, at time.Time, actor string) error {
	if next == nil || object == 0 || site == "" || at.IsZero() {
		return errors.New("deadline: missing schedule identity")
	}
	id, err := next()
	if err != nil {
		return err
	}
	at = at.UTC().Truncate(time.Microsecond)
	_, err = tx.ExecContext(ctx, `INSERT INTO sys_scheduled_tasks
 (id,site_code,domain_code,task_type,business_id,execute_at,next_run_at,create_by,update_by)
 VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id`, id, site, kind.Domain, kind.Action, object, at, at, actor, actor)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE sys_scheduled_tasks SET execute_at=?,next_run_at=?,version=version+1,
 status='PENDING',lease_token=NULL,locked_until=NULL,retry_count=0,finished_at=NULL,last_error='',update_by=?
 WHERE site_code=? AND domain_code=? AND task_type=? AND business_id=? AND (execute_at<>? OR status='CANCELLED')`, at, at, actor, site, kind.Domain, kind.Action, object, at)
	return err
}
func Cancel(ctx context.Context, tx *sql.Tx, kind Kind, site string, object idgen.ID, actor string) error {
	_, err := tx.ExecContext(ctx, `UPDATE sys_scheduled_tasks SET status='CANCELLED',version=version+1,lease_token=NULL,locked_until=NULL,finished_at=UTC_TIMESTAMP(6),update_by=?
 WHERE site_code=? AND domain_code=? AND task_type=? AND business_id=? AND status IN ('PENDING','PROCESSING','RETRY_WAIT')`, actor, site, kind.Domain, kind.Action, object)
	return err
}

// Finish is the last write after T0-1 business locks. A lost lease MUST roll
// back that transaction, including any voucher or stock release.
func (t Task) Finish(ctx context.Context, tx *sql.Tx) error {
	return t.finishAs(ctx, tx, "SUCCEEDED")
}

// CancelClaim fences a repair that raced with a temporary business lock.
// A later return to KEPT can rearm the same deadline.
func (t Task) CancelClaim(ctx context.Context, tx *sql.Tx) error {
	return t.finishAs(ctx, tx, "CANCELLED")
}

func (t Task) finishAs(ctx context.Context, tx *sql.Tx, status string) error {
	r, err := tx.ExecContext(ctx, `UPDATE sys_scheduled_tasks SET status=?,locked_until=NULL,lease_token=NULL,finished_at=UTC_TIMESTAMP(6),last_error='',update_by=?
 WHERE id=? AND version=? AND status='PROCESSING' AND lease_token=? AND locked_until>UTC_TIMESTAMP(6) AND site_code=? AND domain_code=? AND task_type=? AND business_id=? AND execute_at=? AND execute_at<=UTC_TIMESTAMP(6)`, status, Actor, t.ID, t.Version, t.Token, t.Site, t.Domain, t.Action, t.BusinessID, t.At)
	if err != nil {
		return err
	}
	n, err := r.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ErrStale
	}
	return nil
}
func (t Task) Complete(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = t.Finish(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

type Worker struct {
	DB       *sql.DB
	Gen      *idgen.Generator
	Handlers map[Kind]Handler
}

func (w *Worker) claim(ctx context.Context, limit int) ([]Task, error) {
	tx, err := w.DB.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// Expired claims also spend a retry, so repeated crashes cannot loop forever.
	_, err = tx.ExecContext(ctx, `UPDATE sys_scheduled_tasks SET status=IF(retry_count>=3,'DEAD_LETTER','RETRY_WAIT'),
 finished_at=IF(retry_count>=3,UTC_TIMESTAMP(6),NULL),retry_count=retry_count+1,lease_token=NULL,locked_until=NULL,
 next_run_at=UTC_TIMESTAMP(6),last_error='LEASE_EXPIRED',update_by='sys:deadline'
 WHERE status='PROCESSING' AND locked_until<=UTC_TIMESTAMP(6) ORDER BY locked_until,id LIMIT 32`)
	if err != nil {
		return nil, err
	}
	// Each range is ordered by idx_scheduled_due. Merge at most 2*limit
	// rows to avoid a filesort and locks across the whole backlog.
	var tasks []Task
	for _, state := range []string{"PENDING", "RETRY_WAIT"} {
		rows, err := tx.QueryContext(ctx, `SELECT id,site_code,domain_code,task_type,business_id,execute_at,version,next_run_at FROM sys_scheduled_tasks
 WHERE status=? AND next_run_at<=UTC_TIMESTAMP(6) ORDER BY next_run_at,id LIMIT ? FOR UPDATE SKIP LOCKED`, state, limit)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var t Task
			if err = rows.Scan(&t.ID, &t.Site, &t.Domain, &t.Action, &t.BusinessID, &t.At, &t.Version, &t.due); err != nil {
				return nil, err
			}
			tasks = append(tasks, t)
		}
		if err = rows.Err(); err != nil {
			return nil, err
		}
	}
	sort.Slice(tasks, func(i, j int) bool { return tasks[i].due.Before(tasks[j].due) })
	if len(tasks) > limit {
		tasks = tasks[:limit]
	}
	for i := range tasks {
		t := &tasks[i]
		t.Token, err = w.Gen.NextID()
		if err != nil {
			return nil, err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE sys_scheduled_tasks SET status='PROCESSING',lease_token=?,locked_until=UTC_TIMESTAMP(6)+INTERVAL 60 SECOND,update_by='sys:deadline' WHERE id=?`, t.Token, t.ID); err != nil {
			return nil, err
		}
	}
	return tasks, tx.Commit()
}
func (w *Worker) fail(ctx context.Context, t Task, code string) error {
	_, err := w.DB.ExecContext(ctx, `UPDATE sys_scheduled_tasks SET status=IF(retry_count>=3,'DEAD_LETTER','RETRY_WAIT'),
 finished_at=IF(retry_count>=3,UTC_TIMESTAMP(6),NULL),next_run_at=TIMESTAMPADD(SECOND,CASE retry_count WHEN 0 THEN 10 WHEN 1 THEN 60 ELSE 300 END,UTC_TIMESTAMP(6)),
 retry_count=retry_count+1,last_error=?,locked_until=NULL,lease_token=NULL,update_by='sys:deadline'
 WHERE id=? AND version=? AND lease_token=? AND status='PROCESSING' AND locked_until>UTC_TIMESTAMP(6)`, code, t.ID, t.Version, t.Token)
	return err
}
func (w *Worker) execute(ctx context.Context, t Task) (err error) {
	// Bound a domain panic to one task. Never log payloads or panic text.
	defer func() {
		if recover() != nil {
			err = errors.New("deadline: handler panic")
		}
	}()
	h := w.Handlers[t.Kind]
	if h == nil {
		return fmt.Errorf("unknown deadline action %s", t.Action)
	}
	run, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	return h(run, t)
}

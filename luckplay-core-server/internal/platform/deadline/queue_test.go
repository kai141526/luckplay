package deadline

import (
	"context"
	"database/sql"
	"errors"
	_ "github.com/go-sql-driver/mysql"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// This test claims the whole queue. Only run against a dedicated disposable schema.
func TestIsolatedDeadlineWorker(t *testing.T) {
	raw := os.Getenv("DEADLINE_TEST_DSN")
	if raw == "" {
		t.Skip("set DEADLINE_TEST_DSN to an empty lpqa_s102_ schema")
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	dsn, err := platformdb.NormalizeMySQLUTCDSN(raw)
	must(err)
	db, err := sql.Open("mysql", dsn)
	must(err)
	defer db.Close()
	ctx := context.Background()
	var name string
	must(db.QueryRow("SELECT DATABASE()").Scan(&name))
	if !strings.HasPrefix(name, "lpqa_s102_") {
		t.Fatal("requires isolated schema")
	}
	_, err = platformdb.ApplyUp(ctx, db, filepath.Join("..", "..", "..", "migrations"))
	must(err)
	var n int
	must(db.QueryRow("SELECT COUNT(*) FROM sys_scheduled_tasks WHERE status IN ('PENDING','PROCESSING','RETRY_WAIT')").Scan(&n))
	if n != 0 {
		t.Fatal("requires idle queue")
	}
	gen, err := idgen.NewGenerator(81)
	must(err)
	other, err := idgen.NewGenerator(82)
	must(err)
	w := Worker{DB: db, Gen: gen}
	second := Worker{DB: db, Gen: other}
	kind := Kind{"TEST", "DUE"}
	id, err := gen.NextID()
	must(err)
	write := func(at time.Time) {
		tx, err := db.Begin()
		must(err)
		defer tx.Rollback()
		if at.IsZero() {
			must(Cancel(ctx, tx, kind, "TH", id, Actor))
		} else {
			must(Schedule(ctx, tx, gen, kind, "TH", id, at, Actor))
		}
		must(tx.Commit())
	}
	claim := func(want int) Task {
		t.Helper()
		ts, e := w.claim(ctx, 4)
		must(e)
		if len(ts) != want {
			t.Fatalf("got %d claims want %d", len(ts), want)
		}
		if want == 0 {
			return Task{}
		}
		return ts[0]
	}
	stale := func(task Task) {
		t.Helper()
		if !errors.Is(task.Complete(ctx, db), ErrStale) {
			t.Fatal("stale token committed")
		}
	}
	past := time.Now().UTC().Add(-time.Minute)
	write(past)
	write(past)
	type result struct {
		ts  []Task
		err error
	}
	ch := make(chan result, 2)
	for _, worker := range []*Worker{&w, &second} {
		go func(q *Worker) { ts, e := q.claim(ctx, 1); ch <- result{ts, e} }(worker)
	}
	x, y := <-ch, <-ch
	must(x.err)
	must(y.err)
	ts := append(x.ts, y.ts...)
	if len(ts) != 1 {
		t.Fatalf("two instances claimed %d", len(ts))
	}
	write(past.Add(time.Hour))
	stale(ts[0])
	claim(0)
	write(past)
	old := claim(1)
	write(time.Time{})
	write(time.Time{})
	stale(old)
	claim(0)
	write(past)
	old = claim(1)
	_, err = db.Exec("UPDATE sys_scheduled_tasks SET locked_until=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE id=?", old.ID)
	must(err)
	fresh := claim(1)
	stale(old)
	must(fresh.Complete(ctx, db))
	stale(fresh)
	write(past)
	claim(0)
	write(past.Add(time.Second))
	for i := 0; i < 4; i++ {
		task := claim(1)
		must(w.fail(ctx, task, "TEST"))
		claim(0)
		_, err = db.Exec("UPDATE sys_scheduled_tasks SET next_run_at=UTC_TIMESTAMP(6) WHERE id=? AND status='RETRY_WAIT'", task.ID)
		must(err)
	}
	must(db.QueryRow("SELECT COUNT(*) FROM sys_scheduled_tasks WHERE business_id=? AND status='DEAD_LETTER'", id).Scan(&n))
	if n != 1 {
		t.Fatal("expected dead letter")
	}
	// Simulate restart with an already overdue backlog and measure actual drain time.
	for i := 0; i < 32; i++ {
		id, err = gen.NextID()
		must(err)
		write(past)
	}
	run, stop := context.WithCancel(ctx)
	defer stop()
	w.Handlers = map[Kind]Handler{kind: func(ctx context.Context, task Task) error { return task.Complete(ctx, db) }}
	start := time.Now()
	go w.Run(run)
	for {
		must(db.QueryRow("SELECT COUNT(*) FROM sys_scheduled_tasks WHERE domain_code='TEST' AND status IN ('PENDING','PROCESSING','RETRY_WAIT')").Scan(&n))
		if n == 0 {
			break
		}
		if time.Since(start) > 5*time.Second {
			t.Fatalf("remaining=%d", n)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Logf("restart drained 32 overdue tasks in %s", time.Since(start))
}

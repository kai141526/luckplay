package adminauth

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"
	"luckplay-core-server/internal/platform/deadline"
	"luckplay-core-server/internal/platform/idgen"
)

// Run only against a migrated, isolated database. Repair scans all four domains.
func TestApprovalDeadlineMySQL(t *testing.T) {
	dsn := os.Getenv("APPROVAL_TEST_DSN")
	if dsn == "" {
		t.Skip("requires isolated APPROVAL_TEST_DSN")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	check := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	var schema string
	check(db.QueryRow("SELECT DATABASE()").Scan(&schema))
	if !strings.HasPrefix(schema, "lpqa_s102_approval") {
		t.Fatal("requires isolated lpqa_s102_approval schema")
	}
	gen, err := idgen.NewGenerator(94)
	check(err)
	next := func() idgen.ID { id, e := gen.NextID(); check(e); return id }
	repo := NewMySQLRepository(db)
	maker, checker := next(), next()
	defer db.Exec("DELETE FROM sys_operators WHERE id IN (?,?)", maker, checker)
	defer db.Exec("DELETE FROM sys_maker_checker_approvals WHERE maker_operator_id=?", maker)
	defer db.Exec("DELETE q FROM sys_scheduled_tasks q JOIN sys_maker_checker_approvals a ON a.id=q.business_id WHERE a.maker_operator_id=? AND q.task_type='APPROVAL_EXPIRE'", maker)
	for _, id := range []idgen.ID{maker, checker} {
		check(repo.CreateOperator(ctx, Operator{ID: id, Username: "test" + id.String(), DisplayName: "test", PasswordHash: "unused", Status: OperatorActive, AllowedSites: []string{"TH"}, PreferredLocale: "en"}, nil, "test"))
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	create := func(target string, at time.Time, status ApprovalStatus) Approval {
		id := next()
		a := Approval{ID: id, ApprovalNo: "APR-" + id.String(), SiteCode: "TH", ActionType: "PACK_UNPUBLISH", TargetOrderID: target, AmountMinor: 1, Currency: "THB", DestHash: strings.Repeat("a", 64), TargetDigest: strings.Repeat("b", 64), AuthMode: AuthModeDevDualOperator, MakerOperatorID: maker, MakerSignedAt: now.Add(-time.Hour), ExpiresAt: at, Status: status}
		check(repo.CreateApproval(ctx, a, "test", gen))
		return a
	}
	verify := func(a Approval, want, task string) {
		t.Helper()
		var s, q string
		check(db.QueryRow("SELECT a.status,q.status FROM sys_maker_checker_approvals a JOIN sys_scheduled_tasks q ON q.business_id=a.id AND q.site_code=a.site_code AND q.execute_at=a.expires_at WHERE a.id=? AND q.task_type='APPROVAL_EXPIRE'", a.ID).Scan(&s, &q))
		if s != want || q != task {
			t.Fatalf("got %s/%s, want %s/%s", s, q, want, task)
		}
	}
	future, past := now.Add(time.Hour), now.Add(-time.Minute)
	a := create(maker.String(), future, ApprovalPendingChecker)
	verify(a, "PENDING_CHECKER", "PENDING")
	_, err = repo.ConfirmApprovalChecker(ctx, a.ID, checker, now, "test")
	check(err)
	verify(a, "APPROVED", "PENDING")
	_, err = repo.ConsumeApproval(ctx, a.ID, "TH", a.ActionType, a.TargetDigest, true, now, "test")
	check(err)
	verify(a, "CONSUMED", "CANCELLED")

	// A scheduling error must roll back the approval itself.
	failed := a
	failed.ID = next()
	failed.ApprovalNo = "APR-" + failed.ID.String()
	if err := repo.CreateApproval(ctx, failed, "test", nil); err == nil {
		t.Fatal("missing generator accepted")
	}
	var count int
	check(db.QueryRow("SELECT COUNT(*) FROM sys_maker_checker_approvals WHERE id=?", failed.ID).Scan(&count))
	if count != 0 {
		t.Fatal("approval persisted without task")
	}

	// A dedicated workflow sharing the table must not enter the generic queue.
	special := create(next().String(), past, ApprovalPendingChecker)
	_, err = db.Exec("UPDATE sys_maker_checker_approvals SET approval_no=? WHERE id=?", "APR-RR-20261228-"+special.ID.String(), special.ID)
	check(err)
	_, err = db.Exec("DELETE FROM sys_scheduled_tasks WHERE business_id=? AND task_type='APPROVAL_EXPIRE'", special.ID)
	check(err)
	for _, status := range []ApprovalStatus{ApprovalPendingChecker, ApprovalApproved} {
		a = create(next().String(), past, status)
		_, err = db.Exec("DELETE FROM sys_scheduled_tasks WHERE business_id=? AND task_type='APPROVAL_EXPIRE'", a.ID)
		check(err)
		w := deadline.Worker{DB: db, Gen: gen}
		check(w.Repair(ctx))
		check(w.Repair(ctx))
		verify(a, string(status), "PENDING")
		task := deadline.Task{Kind: deadline.Approval, Site: "TH", BusinessID: a.ID, At: past, Token: next()}
		check(db.QueryRow("SELECT id,version FROM sys_scheduled_tasks WHERE task_type='APPROVAL_EXPIRE' AND business_id=?", a.ID).Scan(&task.ID, &task.Version))
		_, err = db.Exec("UPDATE sys_scheduled_tasks SET status='PROCESSING',lease_token=?,locked_until=UTC_TIMESTAMP(6)+INTERVAL 30 SECOND WHERE id=?", task.Token, task.ID)
		check(err)
		stale := task
		stale.Token = next()
		if !errors.Is(ExpiryHandler(db)(ctx, stale), deadline.ErrStale) {
			t.Fatal("stale lease accepted")
		}
		verify(a, string(status), "PROCESSING")
		check(ExpiryHandler(db)(ctx, task))
		verify(a, "EXPIRED", "SUCCEEDED")
	}
	check(db.QueryRow("SELECT COUNT(*) FROM sys_scheduled_tasks WHERE business_id=? AND task_type='APPROVAL_EXPIRE'", special.ID).Scan(&count))
	if count != 0 {
		t.Fatal("repair enrolled a dedicated workflow")
	}
	old := create(next().String(), past, ApprovalPendingChecker)
	fresh := create(old.TargetOrderID, future, ApprovalPendingChecker)
	verify(fresh, "PENDING_CHECKER", "PENDING")
	verify(old, "EXPIRED", "PENDING")
	if _, err = repo.ConfirmApprovalChecker(ctx, old.ID, checker, now, "test"); !errors.Is(err, ErrApprovalExpired) {
		t.Fatalf("expired check: %v", err)
	}
}

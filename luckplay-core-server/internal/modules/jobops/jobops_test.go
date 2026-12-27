package jobops_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/jobops"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestScheduleValidationAndTimezoneMath(t *testing.T) {
	now := time.Date(2026, 6, 15, 16, 30, 0, 0, time.UTC) // 23:30 Asia/Bangkok (UTC+7)
	nxt, err := jobops.ComputeNextRunUTC(jobops.ModeDailyTime, "00:05", 0, "Asia/Bangkok", now)
	if err != nil {
		t.Fatalf("ComputeNextRunUTC failed: %v", err)
	}
	want := time.Date(2026, 6, 15, 17, 5, 0, 0, time.UTC) // 00:05 next local day in UTC+7
	if !nxt.Equal(want) {
		t.Fatalf("expected %s, got %s", want, nxt)
	}
	if _, _, err := jobops.ParseDailyHHMM("25:00"); !errors.Is(err, jobops.ErrInvalidSchedule) {
		t.Fatalf("expected ErrInvalidSchedule for 25:00, got %v", err)
	}
	if _, _, err := jobops.ParseDailyHHMM("00:+5"); !errors.Is(err, jobops.ErrInvalidSchedule) {
		t.Fatalf("expected ErrInvalidSchedule for 00:+5, got %v", err)
	}
}

func TestMySQLJobOpsReadOnlyGuardScheduleAndAntiReentrancy(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL jobops test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = db.Close() }()

	ctx := context.Background()
	if _, err := platformdb.ApplyUp(ctx, db, filepath.Join("..", "..", "..", "migrations")); err != nil {
		t.Fatalf("ApplyUp: %v", err)
	}

	now := time.Date(2026, 6, 15, 0, 0, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(42)
	clock := func() time.Time { return now }
	authRepo := adminauth.NewMySQLRepository(db)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{Clock: clock})
	svc := jobops.NewService(db, gen, adminSvc, false, clock)

	const code = "core_shipping_timeout_sweeper"
	var version uint64
	var original int
	if err := db.QueryRow("SELECT version,poll_interval_seconds FROM sys_job_schedules WHERE job_code=?", code).Scan(&version, &original); err != nil {
		t.Fatal(err)
	}
	for _, v := range []int{-1, 6} {
		if _, err := svc.UpdateSchedule(ctx, "adm:test", code, jobops.UpdateScheduleInput{PollIntervalSeconds: v, ExpectedVersion: version}); !errors.Is(err, jobops.ErrInvalidSchedule) {
			t.Fatal(err)
		}
	}
	input := jobops.UpdateScheduleInput{PollIntervalSeconds: 5, ExpectedVersion: version}
	changed, e := svc.UpdateSchedule(ctx, "adm:test", code, input)
	if e != nil || changed.PollIntervalSeconds != 5 {
		t.Fatalf("poll edit %v %+v", e, changed)
	}
	if _, e = svc.UpdateSchedule(ctx, "adm:test", code, input); !errors.Is(e, jobops.ErrScheduleConflict) {
		t.Fatal("stale version accepted", e)
	}
	if _, e = svc.UpdateSchedule(ctx, "adm:test", code, jobops.UpdateScheduleInput{PollIntervalSeconds: original, ExpectedVersion: version + 1}); e != nil {
		t.Fatal(e)
	}
	if _, e = svc.TriggerJob(ctx, code, "MANUAL", "adm:test", nil); !errors.Is(e, jobops.ErrReadOnlyProtected) {
		t.Fatal(e)
	}
	// 1. CORE_READONLY must reject both schedule edits and manual triggers with ErrReadOnlyProtected (403)
	if _, err := svc.UpdateSchedule(ctx, "adm:test", "core_event_bus_worker", jobops.UpdateScheduleInput{
		IsEnabled:    false,
		ScheduleMode: jobops.ModeDailyTime,
		DailyHHMM:    "01:00",
		IANATimezone: "UTC",
	}); !errors.Is(err, jobops.ErrReadOnlyProtected) {
		t.Fatalf("expected ErrReadOnlyProtected on CORE_READONLY update, got %v", err)
	}
	if _, err := svc.TriggerJob(ctx, "core_event_bus_worker", "MANUAL", "adm:test", nil); !errors.Is(err, jobops.ErrReadOnlyProtected) {
		t.Fatalf("expected ErrReadOnlyProtected on CORE_READONLY trigger, got %v", err)
	}

	// 2. Minimum safe interval guard (< 60 minutes rejected)
	if _, err := svc.UpdateSchedule(ctx, "adm:test", "oracle_fetch_yuyutei", jobops.UpdateScheduleInput{
		IsEnabled:       true,
		ScheduleMode:    jobops.ModeIntervalMinutes,
		IntervalMinutes: 15,
		IANATimezone:    "Asia/Bangkok",
	}); !errors.Is(err, jobops.ErrInvalidSchedule) {
		t.Fatalf("expected ErrInvalidSchedule for 15m interval (<60m min), got %v", err)
	}

	// 3. Valid schedule edit succeeds
	upd, err := svc.UpdateSchedule(ctx, "adm:test", "oracle_fetch_yuyutei", jobops.UpdateScheduleInput{
		IsEnabled:    true,
		ScheduleMode: jobops.ModeDailyTime,
		DailyHHMM:    "03:30",
		IANATimezone: "Asia/Kuala_Lumpur",
	})
	if err != nil || !upd.IsEnabled || upd.DailyHHMM != "03:30" || upd.NextRunAt == "" {
		t.Fatalf("valid UpdateSchedule failed: %+v err=%v", upd, err)
	}
	// Restore disabled state after test
	defer func() {
		_, _ = svc.UpdateSchedule(ctx, "adm:test", "oracle_fetch_yuyutei", jobops.UpdateScheduleInput{
			IsEnabled:    false,
			ScheduleMode: jobops.ModeDailyTime,
			DailyHHMM:    "00:05",
			IANATimezone: "Asia/Bangkok",
		})
	}()

	// 4. Anti-reentrancy: 2 concurrent triggers on the same BUSINESS_MANAGED job -> exactly 1 succeeds, 1 gets ErrAlreadyRunning
	startedCh := make(chan struct{})
	releaseCh := make(chan struct{})
	svc.RegisterHandler("oracle_fetch_yuyutei", func(_ context.Context, _, _ string) (map[string]any, error) {
		close(startedCh)
		<-releaseCh
		return map[string]any{"observed": 5}, nil
	})

	var wg sync.WaitGroup
	var err1, err2 error
	var run1 jobops.JobRunDTO
	wg.Add(2)
	go func() {
		defer wg.Done()
		run1, err1 = svc.TriggerJob(ctx, "oracle_fetch_yuyutei", "MANUAL", "adm:test", nil)
	}()
	<-startedCh
	go func() {
		defer wg.Done()
		_, err2 = svc.TriggerJob(ctx, "oracle_fetch_yuyutei", "MANUAL", "adm:test", nil)
	}()
	time.Sleep(50 * time.Millisecond)
	close(releaseCh)
	wg.Wait()

	if err1 != nil || run1.Status != "SUCCEEDED" {
		t.Fatalf("first trigger should succeed: run=%+v err=%v", run1, err1)
	}
	if !errors.Is(err2, jobops.ErrAlreadyRunning) {
		t.Fatalf("second concurrent trigger must fail with ErrAlreadyRunning, got %v", err2)
	}
}

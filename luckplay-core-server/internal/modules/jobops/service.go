package jobops

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"luckplay-core-server/internal/platform/deadline"
	"strconv"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/tz"
)

const (
	TierCoreReadOnly    = "CORE_READONLY"
	TierBusinessManaged = "BUSINESS_MANAGED"

	ModeContinuous      = "CONTINUOUS"
	ModeDailyTime       = "DAILY_TIME"
	ModeIntervalMinutes = "INTERVAL_MINUTES"
)

var (
	ErrScheduleConflict  = errors.New("jobops: schedule version changed; refresh and retry")
	ErrJobNotFound       = errors.New("jobops: job not found")
	ErrReadOnlyProtected = errors.New("jobops: core infrastructure worker is read-only and cannot be modified or stopped")
	ErrInvalidSchedule   = errors.New("jobops: invalid schedule configuration or below minimum safe interval")
	ErrAlreadyRunning    = errors.New("jobops: job is already running")
	ErrHandlerNotReady   = errors.New("jobops: job handler is not yet activated in this slice")
)

type JobHandler func(ctx context.Context, triggerSource string, actor string) (map[string]any, error)

type JobScheduleDTO struct {
	PollIntervalSeconds int               `json:"poll_interval_seconds,omitempty"`
	ID                  string            `json:"id"`
	JobCode             string            `json:"job_code"`
	JobTier             string            `json:"job_tier"`
	DomainCode          string            `json:"domain_code"`
	TitleI18n           map[string]string `json:"title_i18n"`
	DescI18n            map[string]string `json:"desc_i18n"`
	IsEnabled           bool              `json:"is_enabled"`
	ScheduleMode        string            `json:"schedule_mode"`
	DailyHHMM           string            `json:"daily_hhmm"`
	IntervalMinutes     int               `json:"interval_minutes"`
	MinIntervalMinutes  int               `json:"min_interval_minutes"`
	IANATimezone        string            `json:"iana_timezone"`
	LastRunAt           string            `json:"last_run_at,omitempty"`
	LastStatus          string            `json:"last_status"`
	LastDurationMs      int64             `json:"last_duration_ms"`
	LastError           string            `json:"last_error,omitempty"`
	LastStats           map[string]any    `json:"last_stats"`
	NextRunAt           string            `json:"next_run_at,omitempty"`
	HandlerReady        bool              `json:"handler_ready"`
	Version             int64             `json:"version"`
}

type JobRunDTO struct {
	ID            string         `json:"id"`
	RunNo         string         `json:"run_no"`
	JobCode       string         `json:"job_code"`
	TriggerSource string         `json:"trigger_source"`
	OperatorID    string         `json:"operator_id,omitempty"`
	Status        string         `json:"status"`
	StartedAt     string         `json:"started_at"`
	FinishedAt    string         `json:"finished_at,omitempty"`
	DurationMs    int64          `json:"duration_ms"`
	Stats         map[string]any `json:"stats"`
	ErrorSummary  string         `json:"error_summary,omitempty"`
}

type UpdateScheduleInput struct {
	PollIntervalSeconds int    `json:"poll_interval_seconds,omitempty"`
	ExpectedVersion     uint64 `json:"expected_version,omitempty"`
	IsEnabled           bool   `json:"is_enabled"`
	ScheduleMode        string `json:"schedule_mode"` // DAILY_TIME | INTERVAL_MINUTES
	DailyHHMM           string `json:"daily_hhmm"`
	IntervalMinutes     int    `json:"interval_minutes"`
	IANATimezone        string `json:"iana_timezone"`
}

type Service struct {
	db          *sql.DB
	idGen       *idgen.Generator
	adminAuth   *adminauth.Service
	natsEnabled bool
	clock       func() time.Time

	mu       sync.RWMutex
	handlers map[string]JobHandler
	running  map[string]bool
}

func NewService(db *sql.DB, idGen *idgen.Generator, adminAuth *adminauth.Service, natsEnabled bool, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		db:          db,
		idGen:       idGen,
		adminAuth:   adminAuth,
		natsEnabled: natsEnabled,
		clock:       clock,
		handlers:    make(map[string]JobHandler),
		running:     make(map[string]bool),
	}
}

func (s *Service) RegisterHandler(jobCode string, fn JobHandler) {
	if fn == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.handlers[strings.TrimSpace(jobCode)] = fn
}

func (s *Service) hasHandler(jobCode string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	_, ok := s.handlers[jobCode]
	return ok
}

// ParseDailyHHMM strictly validates 24h HH:MM (00:00..23:59) with ASCII digits only.
func ParseDailyHHMM(raw string) (int, int, error) {
	v := strings.TrimSpace(raw)
	if len(v) != 5 || v[2] != ':' {
		return 0, 0, fmt.Errorf("%w: daily_hhmm must be HH:MM", ErrInvalidSchedule)
	}
	for _, idx := range []int{0, 1, 3, 4} {
		if v[idx] < '0' || v[idx] > '9' {
			return 0, 0, fmt.Errorf("%w: daily_hhmm must contain ASCII digits", ErrInvalidSchedule)
		}
	}
	hh := int(v[0]-'0')*10 + int(v[1]-'0')
	mm := int(v[3]-'0')*10 + int(v[4]-'0')
	if hh < 0 || hh > 23 || mm < 0 || mm > 59 {
		return 0, 0, fmt.Errorf("%w: daily_hhmm out of range", ErrInvalidSchedule)
	}
	return hh, mm, nil
}

// ComputeNextRunUTC computes the next scheduled UTC execution timestamp strictly after nowUTC.
func ComputeNextRunUTC(mode, dailyHHMM string, intervalMin int, ianaTZ string, nowUTC time.Time) (time.Time, error) {
	now := nowUTC.UTC().Truncate(time.Second)
	switch strings.ToUpper(strings.TrimSpace(mode)) {
	case ModeDailyTime:
		hh, mm, err := ParseDailyHHMM(dailyHHMM)
		if err != nil {
			return time.Time{}, err
		}
		loc, err := tz.LoadLocation(ianaTZ)
		if err != nil {
			return time.Time{}, fmt.Errorf("%w: invalid iana_timezone", ErrInvalidSchedule)
		}
		localNow := now.In(loc)
		cand := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), hh, mm, 0, 0, loc)
		if !cand.After(localNow) {
			cand = cand.AddDate(0, 0, 1)
		}
		return cand.UTC(), nil
	case ModeIntervalMinutes:
		if intervalMin <= 0 {
			return time.Time{}, fmt.Errorf("%w: interval_minutes must be positive", ErrInvalidSchedule)
		}
		return now.Add(time.Duration(intervalMin) * time.Minute), nil
	default:
		return time.Time{}, fmt.Errorf("%w: unsupported schedule_mode", ErrInvalidSchedule)
	}
}

func (s *Service) ListJobs(ctx context.Context) (coreWorkers []JobScheduleDTO, businessJobs []JobScheduleDTO, err error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, job_code, job_tier, domain_code, title_i18n, desc_i18n,
		       is_enabled, schedule_mode, daily_hhmm, interval_minutes, min_interval_minutes, iana_timezone,
		       last_run_at, last_status, last_duration_ms, last_error, last_stats_json, next_run_at, version,COALESCE(poll_interval_seconds,0)
		FROM sys_job_schedules
		WHERE is_delete = 0
		ORDER BY id ASC`)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = rows.Close() }()

	coreWorkers = make([]JobScheduleDTO, 0)
	businessJobs = make([]JobScheduleDTO, 0)

	for rows.Next() {
		var j JobScheduleDTO
		var id uint64
		var titleRaw, descRaw, statsRaw []byte
		var enInt int
		var lastRun, nextRun sql.NullTime
		if err := rows.Scan(&id, &j.JobCode, &j.JobTier, &j.DomainCode, &titleRaw, &descRaw,
			&enInt, &j.ScheduleMode, &j.DailyHHMM, &j.IntervalMinutes, &j.MinIntervalMinutes, &j.IANATimezone,
			&lastRun, &j.LastStatus, &j.LastDurationMs, &j.LastError, &statsRaw, &nextRun, &j.Version, &j.PollIntervalSeconds); err != nil {
			return nil, nil, err
		}
		j.ID = strconv.FormatUint(id, 10)
		j.IsEnabled = enInt == 1
		j.TitleI18n = map[string]string{}
		j.DescI18n = map[string]string{}
		j.LastStats = map[string]any{}
		_ = json.Unmarshal(titleRaw, &j.TitleI18n)
		_ = json.Unmarshal(descRaw, &j.DescI18n)
		_ = json.Unmarshal(statsRaw, &j.LastStats)
		if lastRun.Valid {
			j.LastRunAt = lastRun.Time.UTC().Format(time.RFC3339)
		}
		if nextRun.Valid {
			j.NextRunAt = nextRun.Time.UTC().Format(time.RFC3339)
		}
		j.HandlerReady = j.JobTier == TierCoreReadOnly || s.hasHandler(j.JobCode)

		if j.JobTier == TierCoreReadOnly {
			s.enrichCoreWorkerHealth(ctx, &j)
			coreWorkers = append(coreWorkers, j)
		} else {
			businessJobs = append(businessJobs, j)
		}
	}
	return coreWorkers, businessJobs, rows.Err()
}

// enrichCoreWorkerHealth queries lightweight live health counters for read-only core infrastructure workers.
func (s *Service) enrichCoreWorkerHealth(ctx context.Context, j *JobScheduleDTO) {
	now := s.clock().UTC()
	if j.JobCode == deadline.JobCode {
		// Never synthesize a current heartbeat for a stopped worker.
		heartbeat, err := time.Parse(time.RFC3339, j.LastRunAt)
		j.LastStatus = "DEGRADED"
		var pending, due, retries, dead, lag int64
		scope := ""
		var args []any
		if ac, ok := adminauth.FromContext(ctx); ok && !ac.Operator.IsSuperAdmin {
			scope = " AND 1=0"
			if len(ac.Operator.AllowedSites) > 0 {
				scope = " AND site_code IN (" + strings.TrimSuffix(strings.Repeat("?,", len(ac.Operator.AllowedSites)), ",") + ")"
				for _, site := range ac.Operator.AllowedSites {
					args = append(args, site)
				}
			}
		}
		errStats := s.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(status='PENDING'),0),COALESCE(SUM(status IN ('PENDING','RETRY_WAIT') AND next_run_at<=UTC_TIMESTAMP(6)),0),
 COALESCE(SUM(status='RETRY_WAIT'),0),COALESCE(SUM(status='DEAD_LETTER'),0),
 COALESCE(TIMESTAMPDIFF(SECOND,MIN(IF(status IN ('PENDING','RETRY_WAIT','PROCESSING') AND execute_at<=UTC_TIMESTAMP(6),execute_at,NULL)),UTC_TIMESTAMP(6)),0)
 FROM sys_scheduled_tasks WHERE status IN ('PENDING','PROCESSING','RETRY_WAIT','DEAD_LETTER')`+scope, args...).Scan(&pending, &due, &retries, &dead, &lag)
		if errStats == nil {
			j.LastStats = map[string]any{"pending": pending, "overdue": due, "retry_wait": retries, "dead_letter": dead, "oldest_seconds": lag}
		}
		if errStats == nil && err == nil && now.Sub(heartbeat) < 30*time.Second && dead == 0 && lag < 30 {
			j.LastStatus = "HEALTHY"
		}
		return
	}
	j.LastRunAt = now.Format(time.RFC3339)
	switch j.JobCode {
	case "core_event_bus_worker":
		var pending, retryWait, deadLetter int
		_ = s.db.QueryRowContext(ctx, `
			SELECT
				COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN status = 'RETRY_WAIT' THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN status = 'DEAD_LETTER' THEN 1 ELSE 0 END), 0)
			FROM br_event_deliveries WHERE is_delete = 0`).Scan(&pending, &retryWait, &deadLetter)
		j.LastStats = map[string]any{
			"pending":     pending,
			"retry_wait":  retryWait,
			"dead_letter": deadLetter,
		}
		if deadLetter > 0 {
			j.LastStatus = "DEGRADED"
		} else {
			j.LastStatus = "HEALTHY"
		}
	case "core_nats_payment_consumers":
		var settled24h int
		_ = s.db.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM br_payment_attempts
			WHERE status = 'SETTLED' AND updated_at >= ? AND is_delete = 0`, now.Add(-24*time.Hour)).Scan(&settled24h)
		j.LastStats = map[string]any{
			"nats_configured": s.natsEnabled,
			"settled_24h":     settled24h,
		}
		j.LastStatus = "HEALTHY"
	case "core_media_orphan_cleaner":
		var tempOrphans int
		_ = s.db.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM bd_public_media
			WHERE status = 'PENDING' AND created_at < ? AND is_delete = 0`, now.Add(-1*time.Hour)).Scan(&tempOrphans)
		j.LastStats = map[string]any{
			"orphan_pending_files": tempOrphans,
		}
		j.LastStatus = "HEALTHY"
	}
}

func (s *Service) UpdateSchedule(ctx context.Context, actor, jobCode string, in UpdateScheduleInput) (JobScheduleDTO, error) {
	code := strings.TrimSpace(jobCode)
	var tier string
	var minInterval int
	err := s.db.QueryRowContext(ctx, `
		SELECT job_tier, min_interval_minutes
		FROM sys_job_schedules WHERE job_code = ? AND is_delete = 0`, code).Scan(&tier, &minInterval)
	if errors.Is(err, sql.ErrNoRows) {
		return JobScheduleDTO{}, ErrJobNotFound
	}
	if err != nil {
		return JobScheduleDTO{}, err
	}
	if code == deadline.JobCode && in.PollIntervalSeconds != 0 {
		if in.PollIntervalSeconds < 1 || in.PollIntervalSeconds > 5 || in.ExpectedVersion == 0 || in.ScheduleMode != "" || in.IntervalMinutes != 0 || in.DailyHHMM != "" || in.IANATimezone != "" || in.IsEnabled {
			return JobScheduleDTO{}, ErrInvalidSchedule
		}
		res, e := s.db.ExecContext(ctx, "UPDATE sys_job_schedules SET poll_interval_seconds=?,version=version+1,update_by=?,updated_at=UTC_TIMESTAMP(6) WHERE job_code=? AND version=? AND is_delete=0", in.PollIntervalSeconds, actor, code, in.ExpectedVersion)
		if e != nil {
			return JobScheduleDTO{}, e
		}
		n, e := res.RowsAffected()
		if e != nil {
			return JobScheduleDTO{}, e
		}
		if n != 1 {
			return JobScheduleDTO{}, ErrScheduleConflict
		}
		jobs, _, e := s.ListJobs(ctx)
		if e != nil {
			return JobScheduleDTO{}, e
		}
		for _, j := range jobs {
			if j.JobCode == code {
				return j, nil
			}
		}
		return JobScheduleDTO{}, ErrJobNotFound
	}
	if tier == TierCoreReadOnly {
		return JobScheduleDTO{}, ErrReadOnlyProtected
	}

	mode := strings.ToUpper(strings.TrimSpace(in.ScheduleMode))
	if mode != ModeDailyTime && mode != ModeIntervalMinutes {
		return JobScheduleDTO{}, fmt.Errorf("%w: schedule_mode must be DAILY_TIME or INTERVAL_MINUTES", ErrInvalidSchedule)
	}
	tzName := strings.TrimSpace(in.IANATimezone)
	if tzName == "" {
		tzName = "Asia/Bangkok"
	}
	if _, err := tz.LoadLocation(tzName); err != nil {
		return JobScheduleDTO{}, fmt.Errorf("%w: invalid iana_timezone", ErrInvalidSchedule)
	}

	hhmm := strings.TrimSpace(in.DailyHHMM)
	interval := in.IntervalMinutes
	if mode == ModeDailyTime {
		if _, _, err := ParseDailyHHMM(hhmm); err != nil {
			return JobScheduleDTO{}, err
		}
		interval = 0
	} else {
		if minInterval < 60 {
			minInterval = 60
		}
		if interval < minInterval || interval > 10080 {
			return JobScheduleDTO{}, fmt.Errorf("%w: interval_minutes must be between %d and 10080", ErrInvalidSchedule, minInterval)
		}
		if hhmm == "" {
			hhmm = "00:05"
		} else if _, _, err := ParseDailyHHMM(hhmm); err != nil {
			return JobScheduleDTO{}, err
		}
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	var nextRun any
	if in.IsEnabled {
		nxt, err := ComputeNextRunUTC(mode, hhmm, interval, tzName, now)
		if err != nil {
			return JobScheduleDTO{}, err
		}
		nextRun = nxt
	}
	enInt := 0
	if in.IsEnabled {
		enInt = 1
	}

	if _, err := s.db.ExecContext(ctx, `
		UPDATE sys_job_schedules
		SET is_enabled = ?, schedule_mode = ?, daily_hhmm = ?, interval_minutes = ?,
		    iana_timezone = ?, next_run_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE job_code = ? AND job_tier = 'BUSINESS_MANAGED' AND is_delete = 0`,
		enInt, mode, hhmm, interval, tzName, nextRun, actor, now, code); err != nil {
		return JobScheduleDTO{}, err
	}

	_, biz, err := s.ListJobs(ctx)
	if err != nil {
		return JobScheduleDTO{}, err
	}
	for _, b := range biz {
		if b.JobCode == code {
			return b, nil
		}
	}
	return JobScheduleDTO{}, ErrJobNotFound
}

// TriggerJob executes a BUSINESS_MANAGED job once under MySQL GET_LOCK anti-reentrancy protection.
func (s *Service) TriggerJob(ctx context.Context, jobCode, triggerSource, actor string, operatorID *idgen.ID) (JobRunDTO, error) {
	code := strings.TrimSpace(jobCode)
	var tier, mode, hhmm, tzName string
	var enInt, intervalMin int
	err := s.db.QueryRowContext(ctx, `
		SELECT job_tier, is_enabled, schedule_mode, daily_hhmm, interval_minutes, iana_timezone
		FROM sys_job_schedules WHERE job_code = ? AND is_delete = 0`, code).
		Scan(&tier, &enInt, &mode, &hhmm, &intervalMin, &tzName)
	if errors.Is(err, sql.ErrNoRows) {
		return JobRunDTO{}, ErrJobNotFound
	}
	if err != nil {
		return JobRunDTO{}, err
	}
	if tier == TierCoreReadOnly {
		return JobRunDTO{}, ErrReadOnlyProtected
	}

	s.mu.RLock()
	fn, hasFn := s.handlers[code]
	s.mu.RUnlock()
	if !hasFn {
		return JobRunDTO{}, ErrHandlerNotReady
	}

	// Fast in-process reentrancy guard + authoritative cross-node MySQL GET_LOCK on a pinned connection.
	s.mu.Lock()
	if s.running[code] {
		s.mu.Unlock()
		return JobRunDTO{}, ErrAlreadyRunning
	}
	s.running[code] = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.running, code)
		s.mu.Unlock()
	}()

	conn, err := s.db.Conn(ctx)
	if err != nil {
		return JobRunDTO{}, err
	}
	defer func() { _ = conn.Close() }()

	lockName := "luckplay:job:" + code
	var gotLock sql.NullInt64
	if err := conn.QueryRowContext(ctx, `SELECT GET_LOCK(?, 0)`, lockName).Scan(&gotLock); err != nil {
		return JobRunDTO{}, err
	}
	if !gotLock.Valid || gotLock.Int64 != 1 {
		return JobRunDTO{}, ErrAlreadyRunning
	}
	defer func() {
		relCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_, _ = conn.ExecContext(relCtx, `DO RELEASE_LOCK(?)`, lockName)
	}()

	trig := strings.ToUpper(strings.TrimSpace(triggerSource))
	if trig != "SCHEDULE" {
		trig = "MANUAL"
	}
	if strings.TrimSpace(actor) == "" {
		actor = "sys:jobops"
	}
	start := s.clock().UTC().Truncate(time.Microsecond)
	wallStart := time.Now()
	runID, err := s.idGen.NextID()
	if err != nil {
		return JobRunDTO{}, err
	}
	runNo := fmt.Sprintf("JOB%s%016X", start.Format("20060102"), uint64(runID))

	var opVal any
	if operatorID != nil && *operatorID > 0 {
		opVal = uint64(*operatorID)
	}
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO sys_job_runs (
			id, run_no, job_code, trigger_source, operator_id, status,
			started_at, duration_ms, stats_json, error_summary,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 'RUNNING', ?, 0, JSON_OBJECT(), '', 0, ?, ?, ?, ?)`,
		uint64(runID), runNo, code, trig, opVal, start, actor, actor, start, start); err != nil {
		return JobRunDTO{}, err
	}
	_, _ = s.db.ExecContext(ctx, `
		UPDATE sys_job_schedules SET last_status = 'RUNNING', last_run_at = ?, updated_at = ? WHERE job_code = ?`,
		start, start, code)

	runCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	stats, runErr := fn(runCtx, trig, actor)
	cancel()

	fin := s.clock().UTC().Truncate(time.Microsecond)
	durMs := time.Since(wallStart).Milliseconds()
	if durMs < 0 {
		durMs = 0
	}
	finalStatus := "SUCCEEDED"
	errMsg := ""
	if runErr != nil {
		finalStatus = "FAILED"
		errMsg = runErr.Error()
		if len(errMsg) > 250 {
			errMsg = errMsg[:250]
		}
	}
	if stats == nil {
		stats = map[string]any{}
	}
	statsBytes, _ := json.Marshal(stats)

	finCtx, finCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer finCancel()
	_, _ = s.db.ExecContext(finCtx, `
		UPDATE sys_job_runs
		SET status = ?, finished_at = ?, duration_ms = ?, stats_json = ?, error_summary = ?, update_by = ?, updated_at = ?
		WHERE id = ?`,
		finalStatus, fin, durMs, string(statsBytes), errMsg, actor, fin, uint64(runID))

	var nextRun any
	if enInt == 1 {
		if nxt, err := ComputeNextRunUTC(mode, hhmm, intervalMin, tzName, fin); err == nil {
			nextRun = nxt
		}
	}
	_, _ = s.db.ExecContext(finCtx, `
		UPDATE sys_job_schedules
		SET last_status = ?, last_duration_ms = ?, last_error = ?, last_stats_json = ?,
		    next_run_at = COALESCE(?, next_run_at), update_by = ?, updated_at = ?
		WHERE job_code = ?`,
		finalStatus, durMs, errMsg, string(statsBytes), nextRun, actor, fin, code)

	dto := JobRunDTO{
		ID:            runID.String(),
		RunNo:         runNo,
		JobCode:       code,
		TriggerSource: trig,
		Status:        finalStatus,
		StartedAt:     start.Format(time.RFC3339),
		FinishedAt:    fin.Format(time.RFC3339),
		DurationMs:    durMs,
		Stats:         stats,
		ErrorSummary:  errMsg,
	}
	if operatorID != nil && *operatorID > 0 {
		dto.OperatorID = operatorID.String()
	}
	return dto, nil
}

func (s *Service) ListJobRuns(ctx context.Context, jobCode string, limit int) ([]JobRunDTO, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	code := strings.TrimSpace(jobCode)
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, run_no, job_code, trigger_source, operator_id, status,
		       started_at, finished_at, duration_ms, stats_json, error_summary
		FROM sys_job_runs
		WHERE job_code = ? AND is_delete = 0
		ORDER BY started_at DESC, id DESC
		LIMIT ?`, code, limit)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]JobRunDTO, 0)
	for rows.Next() {
		var r JobRunDTO
		var id uint64
		var opID sql.NullInt64
		var started time.Time
		var finished sql.NullTime
		var statsRaw []byte
		if err := rows.Scan(&id, &r.RunNo, &r.JobCode, &r.TriggerSource, &opID, &r.Status,
			&started, &finished, &r.DurationMs, &statsRaw, &r.ErrorSummary); err != nil {
			return nil, err
		}
		r.ID = strconv.FormatUint(id, 10)
		if opID.Valid && opID.Int64 > 0 {
			r.OperatorID = strconv.FormatInt(opID.Int64, 10)
		}
		r.StartedAt = started.UTC().Format(time.RFC3339)
		if finished.Valid {
			r.FinishedAt = finished.Time.UTC().Format(time.RFC3339)
		}
		r.Stats = map[string]any{}
		if len(statsRaw) > 0 {
			_ = json.Unmarshal(statsRaw, &r.Stats)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RunDueJobs scans enabled BUSINESS_MANAGED jobs whose next_run_at <= nowUTC and runs them safely.
func (s *Service) RunDueJobs(ctx context.Context) error {
	now := s.clock().UTC()
	rows, err := s.db.QueryContext(ctx, `
		SELECT job_code, schedule_mode, daily_hhmm, interval_minutes, iana_timezone, next_run_at
		FROM sys_job_schedules
		WHERE job_tier = 'BUSINESS_MANAGED' AND is_enabled = 1 AND is_delete = 0`)
	if err != nil {
		return err
	}
	type dueRow struct {
		code, mode, hhmm, tz string
		interval             int
		nextRun              sql.NullTime
	}
	var list []dueRow
	for rows.Next() {
		var d dueRow
		if err := rows.Scan(&d.code, &d.mode, &d.hhmm, &d.interval, &d.tz, &d.nextRun); err != nil {
			_ = rows.Close()
			return err
		}
		list = append(list, d)
	}
	_ = rows.Close()

	for _, d := range list {
		if !s.hasHandler(d.code) {
			continue
		}
		if !d.nextRun.Valid {
			if nxt, err := ComputeNextRunUTC(d.mode, d.hhmm, d.interval, d.tz, now); err == nil {
				_, _ = s.db.ExecContext(ctx, `UPDATE sys_job_schedules SET next_run_at = ? WHERE job_code = ?`, nxt, d.code)
			}
			continue
		}
		if !d.nextRun.Time.UTC().After(now) {
			_, _ = s.TriggerJob(ctx, d.code, "SCHEDULE", "sys:scheduler", nil)
		}
	}
	return nil
}

// StartScheduler launches the lightweight fixed-delay background scheduler loop for BUSINESS_MANAGED jobs.
func (s *Service) StartScheduler(ctx context.Context, pollInterval time.Duration) {
	if pollInterval <= 0 {
		pollInterval = 30 * time.Second
	}
	go func() {
		ticker := time.NewTicker(pollInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				_ = s.RunDueJobs(ctx)
			}
		}
	}()
}

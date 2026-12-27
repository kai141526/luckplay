package jobops

import (
	"encoding/json"
	"errors"
	"luckplay-core-server/internal/platform/deadline"
	"net/http"
	"strconv"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/httpx"
)

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

func (h *Handler) RegisterAdminRoutes(ar *httpx.AdminRouter) {
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/jobs", "ops:jobs:read", h.handleListJobs)
	ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/jobs/{job_code}/runs", "ops:jobs:read", h.handleListRuns)
	ar.RegisterAdminRoute(http.MethodPut, "/api/v1/admin/jobs/{job_code}/schedule", "ops:jobs:write", h.handleUpdateSchedule)
	ar.RegisterAdminRoute(http.MethodPost, "/api/v1/admin/jobs/{job_code}/trigger", "ops:jobs:write", h.handleTriggerJob)
}

func writeJobError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrReadOnlyProtected):
		httpx.WriteError(w, r, http.StatusForbidden, "JOB_READONLY_PROTECTED", err.Error())
	case errors.Is(err, ErrScheduleConflict):
		httpx.WriteError(w, r, http.StatusConflict, "SCHEDULE_VERSION_CONFLICT", err.Error())
	case errors.Is(err, ErrInvalidSchedule):
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_SCHEDULE", err.Error())
	case errors.Is(err, ErrJobNotFound):
		httpx.WriteError(w, r, http.StatusNotFound, "JOB_NOT_FOUND", err.Error())
	case errors.Is(err, ErrAlreadyRunning):
		httpx.WriteError(w, r, http.StatusConflict, "JOB_ALREADY_RUNNING", err.Error())
	case errors.Is(err, ErrHandlerNotReady):
		httpx.WriteError(w, r, http.StatusNotImplemented, "JOB_HANDLER_NOT_READY", err.Error())
	default:
		httpx.WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "job operation failed")
	}
}

func (h *Handler) handleListJobs(w http.ResponseWriter, r *http.Request) {
	coreWorkers, businessJobs, err := h.svc.ListJobs(r.Context())
	if err != nil {
		writeJobError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{
		"core_workers":  coreWorkers,
		"business_jobs": businessJobs,
	})
}

func (h *Handler) handleListRuns(w http.ResponseWriter, r *http.Request) {
	code := strings.TrimSpace(r.PathValue("job_code"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	runs, err := h.svc.ListJobRuns(r.Context(), code, limit)
	if err != nil {
		writeJobError(w, r, err)
		return
	}
	httpx.WriteOK(w, r, map[string]any{"items": runs})
}

func (h *Handler) handleUpdateSchedule(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("job_code"))
	var body UpdateScheduleInput
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		httpx.WriteError(w, r, http.StatusBadRequest, "INVALID_JSON", err.Error())
		return
	}
	if code == deadline.JobCode && !ac.Operator.IsSuperAdmin {
		writeJobError(w, r, ErrReadOnlyProtected)
		return
	}
	actor := ac.Operator.ActorTag()
	updated, err := h.svc.UpdateSchedule(r.Context(), actor, code, body)
	if err != nil {
		writeJobError(w, r, err)
		return
	}
	if h.svc.adminAuth != nil {
		_ = h.svc.adminAuth.RecordAudit(r.Context(), ac.Operator, "GLOBAL", "JOB_SCHEDULE_UPDATE", "sys_job_schedules", code, "", nil, map[string]any{
			"poll_interval_seconds": updated.PollIntervalSeconds,
			"job_code":              code,
			"is_enabled":            updated.IsEnabled,
			"schedule_mode":         updated.ScheduleMode,
			"daily_hhmm":            updated.DailyHHMM,
			"interval_minutes":      updated.IntervalMinutes,
			"iana_timezone":         updated.IANATimezone,
		})
	}
	httpx.WriteOK(w, r, updated)
}

func (h *Handler) handleTriggerJob(w http.ResponseWriter, r *http.Request) {
	ac, ok := adminauth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "admin session required")
		return
	}
	code := strings.TrimSpace(r.PathValue("job_code"))
	actor := "adm:" + ac.Operator.Username
	opID := ac.Operator.ID
	run, err := h.svc.TriggerJob(r.Context(), code, "MANUAL", actor, &opID)
	if err != nil {
		writeJobError(w, r, err)
		return
	}
	if h.svc.adminAuth != nil {
		_ = h.svc.adminAuth.RecordAudit(r.Context(), ac.Operator, "GLOBAL", "JOB_MANUAL_TRIGGER", "sys_job_runs", run.RunNo, "", nil, map[string]any{
			"job_code":    code,
			"run_no":      run.RunNo,
			"status":      run.Status,
			"duration_ms": run.DurationMs,
		})
	}
	httpx.WriteOK(w, r, run)
}

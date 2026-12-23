package notify

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	headerServerTimeMs = "X-Server-Time-Ms"
	maxNotifyHTTPBody  = 1 << 20
)

type Handler struct {
	svc   *Service
	clock func() time.Time
}

func NewHandler(svc *Service, clock func() time.Time) *Handler {
	if svc == nil {
		svc = NewService(nil, clock)
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Handler{svc: svc, clock: clock}
}

type apiEnvelope struct {
	Code         string `json:"code"`
	Message      string `json:"message"`
	ServerTimeMs int64  `json:"server_time_ms"`
	Data         any    `json:"data,omitempty"`
}

func (h *Handler) writeJSON(w http.ResponseWriter, status int, code, msg string, data any) {
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(headerServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiEnvelope{
		Code:         code,
		Message:      msg,
		ServerTimeMs: nowMs,
		Data:         data,
	})
}

// HandleInternalProbe handles POST /internal/v1/notify/channels/{channel_code}/probe (:18712 S2S ONLY).
func (h *Handler) HandleInternalProbe(w http.ResponseWriter, r *http.Request) {
	channelCode := strings.TrimSpace(r.PathValue("channel_code"))
	var req ProbeRequest
	if r.Body != nil {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxNotifyHTTPBody))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil && err.Error() != "EOF" {
			h.writeJSON(w, http.StatusBadRequest, "INVALID_JSON", err.Error(), nil)
			return
		}
	}
	res, err := h.svc.Probe(r.Context(), channelCode, req)
	if err != nil {
		switch {
		case errors.Is(err, ErrUnknownChannel):
			h.writeJSON(w, http.StatusNotFound, "CHANNEL_NOT_FOUND", err.Error(), nil)
		case errors.Is(err, ErrInvalidRequest):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_INPUT", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusInternalServerError, "PROBE_FAILED", "channel probe failed", nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

// HandleInternalDispatch handles POST /internal/v1/notify/dispatch (:18712 S2S ONLY).
func (h *Handler) HandleInternalDispatch(w http.ResponseWriter, r *http.Request) {
	var req DispatchRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxNotifyHTTPBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_JSON", err.Error(), nil)
		return
	}
	res, err := h.svc.Dispatch(r.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, ErrUnknownChannel):
			h.writeJSON(w, http.StatusNotFound, "CHANNEL_NOT_FOUND", err.Error(), nil)
		case errors.Is(err, ErrInvalidRequest):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_INPUT", err.Error(), nil)
		case errors.Is(err, ErrPIIDetected):
			h.writeJSON(w, http.StatusBadRequest, "PII_FORBIDDEN", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusInternalServerError, "DISPATCH_FAILED", "notify dispatch failed", nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

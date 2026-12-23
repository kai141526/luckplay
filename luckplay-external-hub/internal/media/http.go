package media

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"
)

const (
	headerServerTimeMs = "X-Server-Time-Ms"
	maxRedactHTTPBody  = 16 << 20 // 16 MiB JSON wrapper for <= 10 MiB base64 image
)

type Handler struct {
	redactor ImageRedactor
	clock    func() time.Time
}

func NewHandler(redactor ImageRedactor, clock func() time.Time) *Handler {
	if redactor == nil {
		redactor = NewPureGoRedactor()
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Handler{redactor: redactor, clock: clock}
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

// HandleInternalRedact handles POST /internal/v1/media/redact on :18712 (Zone 2 -> Zone 3 S2S ONLY).
func (h *Handler) HandleInternalRedact(w http.ResponseWriter, r *http.Request) {
	var req RedactRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRedactHTTPBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_JSON", err.Error(), nil)
		return
	}
	res, err := h.redactor.Redact(r.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidRequest), errors.Is(err, ErrInvalidImage):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_INPUT", err.Error(), nil)
		case errors.Is(err, ErrImageTooLarge):
			h.writeJSON(w, http.StatusRequestEntityTooLarge, "IMAGE_TOO_LARGE", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusInternalServerError, "REDACT_FAILED", "image redaction failed", nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

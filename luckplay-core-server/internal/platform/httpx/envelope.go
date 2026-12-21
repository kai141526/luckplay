package httpx

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	HeaderServerTimeMs = "X-Server-Time-Ms"
	HeaderRequestID    = "X-Request-ID"
)

type ctxKey int

const (
	ctxKeyRequestID ctxKey = iota
	ctxKeyClock
)

// Envelope is the global unified JSON response shape shared by Web, Admin, and App clients.
type Envelope struct {
	Code         string `json:"code"`
	Message      string `json:"message"`
	ServerTimeMs int64  `json:"server_time_ms"`
	RequestID    string `json:"request_id"`
	Data         any    `json:"data,omitempty"`
}

// ClockFunc returns current UTC time. Injectable for deterministic tests.
type ClockFunc func() time.Time

func defaultClock() time.Time {
	return time.Now().UTC()
}

// RequestIDFromContext returns the request ID bound by Middleware.
func RequestIDFromContext(ctx context.Context) string {
	if v, ok := ctx.Value(ctxKeyRequestID).(string); ok && v != "" {
		return v
	}
	return ""
}

func nowMsFromContext(ctx context.Context) int64 {
	if fn, ok := ctx.Value(ctxKeyClock).(ClockFunc); ok && fn != nil {
		return fn().UTC().UnixMilli()
	}
	return defaultClock().UnixMilli()
}

func newRequestID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return strconv.FormatInt(time.Now().UTC().UnixNano(), 16)
	}
	return hex.EncodeToString(b[:])
}

type timeHeaderWriter struct {
	http.ResponseWriter
	nowMs       func() int64
	requestID   string
	wroteHeader bool
}

func (w *timeHeaderWriter) ensureHeaders() {
	if w.wroteHeader {
		return
	}
	h := w.Header()
	if h.Get(HeaderServerTimeMs) == "" {
		h.Set(HeaderServerTimeMs, strconv.FormatInt(w.nowMs(), 10))
	}
	if h.Get(HeaderRequestID) == "" && w.requestID != "" {
		h.Set(HeaderRequestID, w.requestID)
	}
	w.wroteHeader = true
}

func (w *timeHeaderWriter) WriteHeader(statusCode int) {
	w.ensureHeaders()
	w.ResponseWriter.WriteHeader(statusCode)
}

func (w *timeHeaderWriter) Write(p []byte) (int, error) {
	w.ensureHeaders()
	return w.ResponseWriter.Write(p)
}

// Middleware guarantees every HTTP response carries X-Server-Time-Ms and X-Request-ID.
func Middleware(clock ClockFunc) func(http.Handler) http.Handler {
	if clock == nil {
		clock = defaultClock
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reqID := strings.TrimSpace(r.Header.Get(HeaderRequestID))
			if reqID == "" || len(reqID) > 64 {
				reqID = newRequestID()
			}
			ctx := context.WithValue(r.Context(), ctxKeyRequestID, reqID)
			ctx = context.WithValue(ctx, ctxKeyClock, clock)

			tw := &timeHeaderWriter{
				ResponseWriter: w,
				nowMs:          func() int64 { return clock().UTC().UnixMilli() },
				requestID:      reqID,
			}
			next.ServeHTTP(tw, r.WithContext(ctx))
		})
	}
}

// WriteJSON emits a standardized JSON envelope and aligns X-Server-Time-Ms with server_time_ms.
func WriteJSON(w http.ResponseWriter, r *http.Request, status int, code, message string, data any) {
	nowMs := nowMsFromContext(r.Context())
	reqID := RequestIDFromContext(r.Context())
	if reqID == "" {
		reqID = newRequestID()
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.Header().Set(HeaderRequestID, reqID)
	w.WriteHeader(status)

	env := Envelope{
		Code:         code,
		Message:      message,
		ServerTimeMs: nowMs,
		RequestID:    reqID,
		Data:         data,
	}
	_ = json.NewEncoder(w).Encode(env)
}

// WriteOK writes HTTP 200 with code "OK".
func WriteOK(w http.ResponseWriter, r *http.Request, data any) {
	WriteJSON(w, r, http.StatusOK, "OK", "", data)
}

// WriteError writes a standardized JSON error envelope.
func WriteError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	WriteJSON(w, r, status, code, message, nil)
}

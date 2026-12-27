package httpx

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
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

const (
	DefaultPublicInternalMsg = "操作异常，请稍后重试"
	DefaultPublicAuthMsg     = "登录状态已失效，请重新登录"
	DefaultPublicRateMsg     = "操作过于频繁，请稍后再试"
	DefaultPublicBusyMsg     = "当前服务繁忙，请稍后重试"
	DefaultPublicBadReqMsg   = "请求参数异常，请刷新页面后重试"
)

func isAdminRequestPath(path string) bool {
	p := strings.ToLower(strings.TrimSpace(path))
	return strings.HasPrefix(p, "/api/v1/admin/") || strings.HasPrefix(p, "/admin/") || p == "/admin"
}

func looksLikeTechnicalLeak(msg string) bool {
	low := strings.ToLower(strings.TrimSpace(msg))
	if low == "" {
		return false
	}
	patterns := []string{
		"sql:",
		"mysql",
		"error 1",
		"dial tcp",
		"connection refused",
		"context deadline",
		"context canceled",
		"nil pointer",
		"runtime error",
		"panic",
		"goroutine",
		"signing key",
		"x-signature",
		"hmac",
		"invalid character",
		"cannot unmarshal",
		"unexpected eof",
		"strconv.",
		"broken pipe",
		"internal server error",
	}
	for _, pat := range patterns {
		if strings.Contains(low, pat) {
			return true
		}
	}
	return false
}

func sanitizePublicErrorMessage(status int, code, rawMessage string) string {
	upperCode := strings.ToUpper(strings.TrimSpace(code))
	switch upperCode {
	case "AUTH_REQUIRED", "UNAUTHORIZED", "SESSION_EXPIRED", "SESSION_REVOKED", "SESSION_NOT_FOUND",
		"SIGN_KEY_MISSING", "INVALID_SIGNATURE", "SIGNATURE_INVALID", "SIGNATURE_MISSING",
		"NONCE_REPLAYED", "TIMESTAMP_OUT_OF_WINDOW":
		return DefaultPublicAuthMsg
	case "RATE_LIMITED":
		return DefaultPublicRateMsg
	case "OVERLOADED", "SOLVENCY_GUARD_HOLD":
		return DefaultPublicBusyMsg
	case "INTERNAL_ERROR", "DB_ERROR", "DATABASE_ERROR":
		return DefaultPublicInternalMsg
	}
	if status >= 500 {
		return DefaultPublicInternalMsg
	}
	if status == http.StatusUnauthorized {
		return DefaultPublicAuthMsg
	}
	if status == http.StatusTooManyRequests {
		return DefaultPublicRateMsg
	}
	if looksLikeTechnicalLeak(rawMessage) {
		if status == http.StatusBadRequest {
			return DefaultPublicBadReqMsg
		}
		return DefaultPublicInternalMsg
	}
	if strings.TrimSpace(rawMessage) == "" {
		return DefaultPublicInternalMsg
	}
	return rawMessage
}

// WriteError logs server-side diagnostics and emits a standardized JSON error envelope.
// For public C-end routes, internal/5xx/technical error details are recorded in server logs
// and sanitized to user-safe messages before being returned to clients.
func WriteError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	reqID := RequestIDFromContext(r.Context())
	if status >= 500 || looksLikeTechnicalLeak(message) {
		log.Printf("[API_ERROR] req_id=%s method=%s path=%s status=%d code=%s detail=%q",
			reqID, r.Method, r.URL.Path, status, code, message)
	}

	outMsg := message
	if !isAdminRequestPath(r.URL.Path) {
		outMsg = sanitizePublicErrorMessage(status, code, message)
	} else if status >= 500 && strings.TrimSpace(outMsg) == "" {
		outMsg = DefaultPublicInternalMsg
	}
	WriteJSON(w, r, status, code, outMsg, nil)
}

// WriteInternalError logs the full underlying error on the server and returns a sanitized HTTP 500 envelope.
func WriteInternalError(w http.ResponseWriter, r *http.Request, err error) {
	reqID := RequestIDFromContext(r.Context())
	log.Printf("[API_INTERNAL_ERROR] req_id=%s method=%s path=%s err=%v", reqID, r.Method, r.URL.Path, err)
	WriteJSON(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", DefaultPublicInternalMsg, nil)
}

package httpx

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func TestMiddlewareAndEnvelope(t *testing.T) {
	fixed := time.Date(2026, 12, 21, 8, 30, 0, 123000000, time.UTC)
	fixedMs := fixed.UnixMilli()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /ping", func(w http.ResponseWriter, r *http.Request) {
		WriteOK(w, r, map[string]string{"pong": "yes"})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "route not found")
	})

	handler := Middleware(func() time.Time { return fixed })(mux)

	t.Run("ok response carries matching header and envelope timestamp", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/ping", nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		if got := rec.Header().Get(HeaderServerTimeMs); got != strconv.FormatInt(fixedMs, 10) {
			t.Fatalf("expected header %s=%d, got %q", HeaderServerTimeMs, fixedMs, got)
		}
		if rec.Header().Get(HeaderRequestID) == "" {
			t.Fatalf("expected non-empty %s header", HeaderRequestID)
		}

		var env Envelope
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("unmarshal envelope: %v", err)
		}
		if env.Code != "OK" {
			t.Fatalf("expected code OK, got %q", env.Code)
		}
		if env.ServerTimeMs != fixedMs {
			t.Fatalf("expected server_time_ms=%d, got %d", fixedMs, env.ServerTimeMs)
		}
		if env.RequestID != rec.Header().Get(HeaderRequestID) {
			t.Fatalf("request_id mismatch between header and body")
		}
	})

	t.Run("not found response still carries X-Server-Time-Ms", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/missing", nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("expected 404, got %d", rec.Code)
		}
		if got := rec.Header().Get(HeaderServerTimeMs); got != strconv.FormatInt(fixedMs, 10) {
			t.Fatalf("expected header %s=%d, got %q", HeaderServerTimeMs, fixedMs, got)
		}
	})
}

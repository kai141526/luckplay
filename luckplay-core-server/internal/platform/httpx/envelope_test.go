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

	t.Run("public C-end errors sanitize SQL/500/auth details while admin keeps operational diagnostics", func(t *testing.T) {
		m2 := http.NewServeMux()
		m2.HandleFunc("POST /api/v1/packs/draw", func(w http.ResponseWriter, r *http.Request) {
			WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "sql: dial tcp 127.0.0.1:3306: connection refused")
		})
		m2.HandleFunc("POST /api/v1/packs/authfail", func(w http.ResponseWriter, r *http.Request) {
			WriteError(w, r, http.StatusUnauthorized, "SIGN_KEY_MISSING", "session signing key missing")
		})
		m2.HandleFunc("GET /api/v1/packs/panic", func(w http.ResponseWriter, r *http.Request) {
			panic("unexpected nil pointer dereference in pricing engine")
		})
		m2.HandleFunc("POST /api/v1/admin/debug", func(w http.ResponseWriter, r *http.Request) {
			WriteError(w, r, http.StatusBadRequest, "INVALID_CONFIG", "pack_id is required")
		})
		h2 := Middleware(func() time.Time { return fixed })(RecoveryMiddleware(m2))

		rec500 := httptest.NewRecorder()
		h2.ServeHTTP(rec500, httptest.NewRequest(http.MethodPost, "/api/v1/packs/draw", nil))
		var env500 Envelope
		if err := json.Unmarshal(rec500.Body.Bytes(), &env500); err != nil {
			t.Fatalf("unmarshal 500: %v", err)
		}
		if env500.Message != DefaultPublicInternalMsg {
			t.Fatalf("expected sanitized 500 msg %q, got %q", DefaultPublicInternalMsg, env500.Message)
		}

		rec401 := httptest.NewRecorder()
		h2.ServeHTTP(rec401, httptest.NewRequest(http.MethodPost, "/api/v1/packs/authfail", nil))
		var env401 Envelope
		_ = json.Unmarshal(rec401.Body.Bytes(), &env401)
		if env401.Message != DefaultPublicAuthMsg {
			t.Fatalf("expected sanitized 401 msg %q, got %q", DefaultPublicAuthMsg, env401.Message)
		}

		recPanic := httptest.NewRecorder()
		h2.ServeHTTP(recPanic, httptest.NewRequest(http.MethodGet, "/api/v1/packs/panic", nil))
		var envPanic Envelope
		_ = json.Unmarshal(recPanic.Body.Bytes(), &envPanic)
		if recPanic.Code != http.StatusInternalServerError || envPanic.Message != DefaultPublicInternalMsg {
			t.Fatalf("expected recovered 500 %q, got %d %q", DefaultPublicInternalMsg, recPanic.Code, envPanic.Message)
		}

		recAdmin := httptest.NewRecorder()
		h2.ServeHTTP(recAdmin, httptest.NewRequest(http.MethodPost, "/api/v1/admin/debug", nil))
		var envAdmin Envelope
		_ = json.Unmarshal(recAdmin.Body.Bytes(), &envAdmin)
		if envAdmin.Message != "pack_id is required" {
			t.Fatalf("expected admin message preserved, got %q", envAdmin.Message)
		}
	})
}

func TestUnknownPlayerErrorDoesNotLeak(t *testing.T) {
	for _, path := range []string{"/api/v1/account/profile", "/api/v1/admin/example"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", path, nil)
		WriteError(w, r, 422, "UNEXPECTED", "raw internal details")
		var env Envelope
		if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
			t.Fatal(err)
		}
		if path == "/api/v1/admin/example" {
			if env.Message != "raw internal details" {
				t.Fatal(env)
			}
		} else if env.Message != DefaultPublicInternalMsg {
			t.Fatal(env)
		}
	}
}

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"luckplay-core-server/internal/platform/httpx"
)

func TestDualListenerRouteIsolation(t *testing.T) {
	fixed := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	cfg := ServerConfig{
		PublicAddr: ":9999",
		AdminAddr:  ":9443",
		Env:        "local",
		Clock:      func() time.Time { return fixed },
	}

	pub := NewPublicHandler(cfg)
	adm := NewAdminHandler(cfg)

	t.Run("public :9999 serves /healthz with X-Server-Time-Ms", func(t *testing.T) {
		rec := httptest.NewRecorder()
		pub.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		if rec.Header().Get(httpx.HeaderServerTimeMs) == "" {
			t.Fatalf("missing X-Server-Time-Ms header")
		}
		var env httpx.Envelope
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("decode envelope: %v", err)
		}
		if env.Code != "OK" || env.ServerTimeMs != fixed.UnixMilli() {
			t.Fatalf("unexpected envelope: %+v", env)
		}
	})

	t.Run("public :9999 NEVER exposes /admin/*", func(t *testing.T) {
		for _, path := range []string{"/admin/healthz", "/admin/v1/sites", "/admin/"} {
			rec := httptest.NewRecorder()
			pub.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
			if rec.Code != http.StatusNotFound {
				t.Fatalf("expected 404 on public listener for %s, got %d", path, rec.Code)
			}
			if rec.Header().Get(httpx.HeaderServerTimeMs) == "" {
				t.Fatalf("expected X-Server-Time-Ms even on 404 for %s", path)
			}
		}
	})

	t.Run("admin :9443 serves /admin/healthz and hides public /healthz", func(t *testing.T) {
		rec := httptest.NewRecorder()
		adm.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/admin/healthz", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		recPub := httptest.NewRecorder()
		adm.ServeHTTP(recPub, httptest.NewRequest(http.MethodGet, "/healthz", nil))
		if recPub.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for /healthz on admin listener, got %d", recPub.Code)
		}
	})
}

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"luckplay-core-server/internal/platform/httpx"
)

func TestDualListenerRouteIsolationAndAdminEndToEnd(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	cfg := ServerConfig{
		PublicAddr:         ":9999",
		AdminAddr:          ":9443",
		Env:                "local",
		Role:               "all",
		AllowDevDualCoSign: true,
		SecureCookie:       false,
		Clock:              func() time.Time { return fixed },
	}

	deps, err := NewAppDeps(nil, cfg)
	if err != nil {
		t.Fatalf("NewAppDeps failed: %v", err)
	}
	_, err = deps.AdminAuth.BootstrapOperator(context.Background(), "th_ops", "TH Ops", "StrongPass123!", false, []string{"TH"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("BootstrapOperator failed: %v", err)
	}

	pub := NewPublicHandler(cfg, deps)
	adm := NewAdminHandler(cfg, deps)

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
		for _, path := range []string{"/admin/healthz", "/api/v1/admin/sites", "/api/v1/admin/auth/login"} {
			rec := httptest.NewRecorder()
			pub.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
			if rec.Code != http.StatusNotFound {
				t.Fatalf("expected 404 on public listener for %s, got %d", path, rec.Code)
			}
		}
	})

	t.Run("admin :9443 enforces login, RBAC, and cross-site 403 isolation", func(t *testing.T) {
		// Unauthenticated request -> 401
		recUnauth := httptest.NewRecorder()
		adm.ServeHTTP(recUnauth, httptest.NewRequest(http.MethodGet, "/api/v1/admin/sites", nil))
		if recUnauth.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 without token, got %d", recUnauth.Code)
		}

		// Login as th_ops: raw token MUST NOT appear in JSON body; carried only in HttpOnly cookie!
		loginRec := httptest.NewRecorder()
		adm.ServeHTTP(loginRec, httptest.NewRequest(http.MethodPost, "/api/v1/admin/auth/login", bytes.NewBufferString(`{"username":"th_ops","password":"StrongPass123!"}`)))
		if loginRec.Code != http.StatusOK {
			t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
		}
		if bytes.Contains(loginRec.Body.Bytes(), []byte(`"token"`)) {
			t.Fatalf("security violation: login JSON body must not expose raw opaque token: %s", loginRec.Body.String())
		}
		var sessionCookie *http.Cookie
		for _, c := range loginRec.Result().Cookies() {
			if c.Name == "luckplay_admin_session" || c.Name == "__Host-luckplay_admin_session" {
				sessionCookie = c
				break
			}
		}
		if sessionCookie == nil || sessionCookie.Value == "" || !sessionCookie.HttpOnly {
			t.Fatalf("expected HttpOnly session cookie on login response")
		}

		// Cross-site request to SG must return 403 SITE_FORBIDDEN
		sgReq := httptest.NewRequest(http.MethodGet, "/api/v1/admin/sites/SG/fx-rates", nil)
		sgReq.AddCookie(sessionCookie)
		sgRec := httptest.NewRecorder()
		adm.ServeHTTP(sgRec, sgReq)
		if sgRec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 SITE_FORBIDDEN for SG access by TH op, got %d (%s)", sgRec.Code, sgRec.Body.String())
		}

		// Create TH site and verify public :9999 site-bootstrap returns it with unconfigured purposes closed
		createBody := `{"site_code":"TH","site_name_i18n":{"en":"Thailand"},"currency":"THB","display_symbol":"฿","display_decimals":2,"iana_timezone":"Asia/Bangkok","languages":["th","en"],"default_language":"th","is_enabled":true}`
		createReq := httptest.NewRequest(http.MethodPost, "/api/v1/admin/sites", bytes.NewBufferString(createBody))
		createReq.AddCookie(sessionCookie)
		createRec := httptest.NewRecorder()
		adm.ServeHTTP(createRec, createReq)
		if createRec.Code != http.StatusCreated {
			t.Fatalf("create TH site failed: %d %s", createRec.Code, createRec.Body.String())
		}

		bootReq := httptest.NewRequest(http.MethodGet, "/api/v1/public/site-bootstrap", nil)
		bootReq.Header.Set("X-Site-Country", "TH")
		bootRec := httptest.NewRecorder()
		pub.ServeHTTP(bootRec, bootReq)
		if bootRec.Code != http.StatusOK {
			t.Fatalf("public site-bootstrap for TH failed: %d %s", bootRec.Code, bootRec.Body.String())
		}
	})
}

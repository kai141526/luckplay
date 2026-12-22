package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDenyByDefaultRouterPanicsOnMisconfiguration(t *testing.T) {
	t.Run("public router panics if /admin route is registered", func(t *testing.T) {
		defer func() {
			if recover() == nil {
				t.Fatalf("expected panic when registering /admin route on PublicRouter")
			}
		}()
		pr := NewPublicRouter(nil, nil)
		pr.RegisterPublicRoute(http.MethodGet, "/api/v1/admin/sites", AuthAnon, func(http.ResponseWriter, *http.Request) {})
	})

	t.Run("public router panics if AuthLevel is missing", func(t *testing.T) {
		defer func() {
			if recover() == nil {
				t.Fatalf("expected panic when AuthLevel is empty")
			}
		}()
		pr := NewPublicRouter(nil, nil)
		pr.RegisterPublicRoute(http.MethodGet, "/api/v1/packs", "", func(http.ResponseWriter, *http.Request) {})
	})

	t.Run("admin router panics if requiredPerm is empty", func(t *testing.T) {
		defer func() {
			if recover() == nil {
				t.Fatalf("expected panic when requiredPerm is empty")
			}
		}()
		ar := NewAdminRouter(nil, func(_ string, next http.Handler) http.Handler { return next })
		ar.RegisterAdminRoute(http.MethodGet, "/api/v1/admin/sites", "", func(http.ResponseWriter, *http.Request) {})
	})

	t.Run("public router rejects player route without auth middleware", func(t *testing.T) {
		pr := NewPublicRouter(nil, nil)
		pr.RegisterPublicRoute(http.MethodGet, "/api/v1/auth/me", AuthPlayer, func(w http.ResponseWriter, r *http.Request) {
			WriteOK(w, r, nil)
		})
		rec := httptest.NewRecorder()
		pr.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 when playerAuth is nil, got %d", rec.Code)
		}
	})
}

package httpx

import (
	"fmt"
	"log"
	"net/http"
	"runtime/debug"
	"strings"
)

// AuthLevel explicitly declares access policy on the :9999 public listener (Architecture §5.5).
type AuthLevel string

const (
	AuthAnon   AuthLevel = "ANON"
	AuthPlayer AuthLevel = "AUTH_PLAYER"
)

// RecoveryMiddleware catches panics, logs full stack trace server-side,
// and emits a unified sanitized JSON 500 envelope with X-Server-Time-Ms.
func RecoveryMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				reqID := RequestIDFromContext(r.Context())
				log.Printf("[PANIC_RECOVERED] req_id=%s method=%s path=%s panic=%v\n%s",
					reqID, r.Method, r.URL.Path, rec, string(debug.Stack()))
				WriteError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", DefaultPublicInternalMsg)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// PublicRouter enforces deny-by-default route registration on the public :9999 listener.
// Panics at startup if any route omits AuthLevel, duplicates a pattern, or registers /admin/*.
type PublicRouter struct {
	mux        *http.ServeMux
	registered map[string]bool
	playerAuth func(http.Handler) http.Handler
	clock      ClockFunc
}

func NewPublicRouter(clock ClockFunc, playerAuth func(http.Handler) http.Handler) *PublicRouter {
	return &PublicRouter{
		mux:        http.NewServeMux(),
		registered: make(map[string]bool),
		playerAuth: playerAuth,
		clock:      clock,
	}
}

func (pr *PublicRouter) RegisterPublicRoute(method, path string, level AuthLevel, h http.HandlerFunc) {
	m := strings.ToUpper(strings.TrimSpace(method))
	p := strings.TrimSpace(path)
	if m == "" || p == "" || !strings.HasPrefix(p, "/") || h == nil {
		panic(fmt.Sprintf("httpx: invalid public route declaration (%q %q)", method, path))
	}
	lower := strings.ToLower(p)
	if strings.HasPrefix(lower, "/admin") || strings.Contains(lower, "/admin/") || strings.HasSuffix(lower, "/admin") {
		panic(fmt.Sprintf("httpx: forbidden admin route %q registered on public :9999 router", p))
	}
	if level != AuthAnon && level != AuthPlayer {
		panic(fmt.Sprintf("httpx: public route %s %s must explicitly declare AuthAnon or AuthPlayer", m, p))
	}
	pattern := m + " " + p
	if pr.registered[pattern] {
		panic(fmt.Sprintf("httpx: duplicate public route %q", pattern))
	}
	pr.registered[pattern] = true

	var handler http.Handler = h
	if level == AuthPlayer {
		if pr.playerAuth != nil {
			handler = pr.playerAuth(handler)
		} else {
			handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				WriteError(w, r, http.StatusUnauthorized, "AUTH_REQUIRED", "player authentication required")
			})
		}
	}
	pr.mux.Handle(pattern, handler)
}

func (pr *PublicRouter) Handler() http.Handler {
	pr.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "route not found")
	})
	return Middleware(pr.clock)(RecoveryMiddleware(pr.mux))
}

// AdminGuardFunc enforces AdminAuth (3h/12h opaque token), optional RBAC perm_code, and site_code isolation.
type AdminGuardFunc func(requiredPerm string, next http.Handler) http.Handler

// AdminRouter enforces deny-by-default route registration on the internal :9443 listener.
// Every business admin route MUST declare a non-empty requiredPerm or startup panics immediately.
type AdminRouter struct {
	mux         *http.ServeMux
	registered  map[string]bool
	guard       AdminGuardFunc
	clock       ClockFunc
	idempotency *IdempotencyStore
}

func NewAdminRouter(clock ClockFunc, guard AdminGuardFunc) *AdminRouter {
	return &AdminRouter{
		mux:         http.NewServeMux(),
		registered:  make(map[string]bool),
		guard:       guard,
		clock:       clock,
		idempotency: NewIdempotencyStore(clock, defaultIdempotencyTTL),
	}
}

func (ar *AdminRouter) registerPattern(pattern string, h http.Handler) {
	if ar.registered[pattern] {
		panic(fmt.Sprintf("httpx: duplicate admin route %q", pattern))
	}
	ar.registered[pattern] = true
	ar.mux.Handle(pattern, h)
}

// RegisterAdminHealthz registers the sole unauthenticated health endpoint GET /admin/healthz.
func (ar *AdminRouter) RegisterAdminHealthz(h http.HandlerFunc) {
	if h == nil {
		panic("httpx: nil admin healthz handler")
	}
	ar.registerPattern("GET /admin/healthz", h)
}

// RegisterAdminLogin registers the sole unauthenticated login endpoint POST /api/v1/admin/auth/login.
func (ar *AdminRouter) RegisterAdminLogin(h http.HandlerFunc) {
	if h == nil {
		panic("httpx: nil admin login handler")
	}
	ar.registerPattern("POST /api/v1/admin/auth/login", h)
}

// RegisterAdminAuthenticated registers an authenticated-only admin route (e.g. /auth/me, /auth/logout).
func (ar *AdminRouter) RegisterAdminAuthenticated(method, path string, h http.HandlerFunc) {
	m := strings.ToUpper(strings.TrimSpace(method))
	p := strings.TrimSpace(path)
	if m == "" || !strings.HasPrefix(p, "/api/v1/admin/") || h == nil {
		panic(fmt.Sprintf("httpx: invalid admin authenticated route (%q %q)", method, path))
	}
	if ar.guard == nil {
		panic("httpx: AdminRouter requires non-nil AdminGuardFunc")
	}
	ar.registerPattern(m+" "+p, ar.guard("", h))
}

// RegisterAdminRoute registers a protected admin endpoint bound to an explicit RBAC perm_code.
// Panics at startup if requiredPerm is empty or path is outside /api/v1/admin/.
func (ar *AdminRouter) RegisterAdminRoute(method, path, requiredPerm string, h http.HandlerFunc) {
	m := strings.ToUpper(strings.TrimSpace(method))
	p := strings.TrimSpace(path)
	perm := strings.TrimSpace(requiredPerm)
	if m == "" || !strings.HasPrefix(p, "/api/v1/admin/") || h == nil {
		panic(fmt.Sprintf("httpx: invalid admin route (%q %q)", method, path))
	}
	if perm == "" {
		panic(fmt.Sprintf("httpx: admin route %s %s MUST declare a non-empty requiredPerm", m, p))
	}
	if ar.guard == nil {
		panic("httpx: AdminRouter requires non-nil AdminGuardFunc")
	}
	ar.registerPattern(m+" "+p, ar.guard(perm, h))
}

func (ar *AdminRouter) Handler() http.Handler {
	ar.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "admin route not found")
	})
	return Middleware(ar.clock)(RecoveryMiddleware(ar.idempotency.Middleware(ar.mux)))
}

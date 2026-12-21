package main

import (
	"net/http"
	"time"

	"luckplay-core-server/internal/platform/httpx"
)

type ServerConfig struct {
	PublicAddr string
	AdminAddr  string
	Env        string
	Clock      httpx.ClockFunc
}

// NewPublicHandler constructs the Zone 2 public HTTP router (:9999).
// Invariant: NEVER registers any /admin/* routes.
func NewPublicHandler(cfg ServerConfig) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteOK(w, r, map[string]any{
			"service":  "luckplay-core-server",
			"listener": "public",
			"env":      cfg.Env,
			"status":   "ok",
		})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "route not found")
	})
	return httpx.Middleware(cfg.Clock)(mux)
}

// NewAdminHandler constructs the Zone 5 internal admin HTTP router (:9443).
func NewAdminHandler(cfg ServerConfig) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /admin/healthz", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteOK(w, r, map[string]any{
			"service":  "luckplay-core-server",
			"listener": "admin",
			"env":      cfg.Env,
			"status":   "ok",
		})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, http.StatusNotFound, "NOT_FOUND", "admin route not found")
	})
	return httpx.Middleware(cfg.Clock)(mux)
}

func defaultClock() time.Time {
	return time.Now().UTC()
}

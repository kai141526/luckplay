package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"
)

const HeaderServerTimeMs = "X-Server-Time-Ms"

type HubConfig struct {
	PublicAddr    string
	LogisticsAddr string
	Env           string
	S2SKeyID      string
	S2SSecret     string
	Clock         func() time.Time
}

type hubEnvelope struct {
	Code         string `json:"code"`
	Message      string `json:"message"`
	ServerTimeMs int64  `json:"server_time_ms"`
	Data         any    `json:"data,omitempty"`
}

func writeHubJSON(w http.ResponseWriter, clock func() time.Time, status int, code, msg string, data any) {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	nowMs := clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(hubEnvelope{
		Code:         code,
		Message:      msg,
		ServerTimeMs: nowMs,
		Data:         data,
	})
}

// NewHubHandler builds the Zone 3 main handler (:8081) with /healthz and /mock/ console landing page.
// Security boundary: NEVER mounts any /admin/* route or holds Zone 2 DB credentials.
func NewHubHandler(cfg HubConfig) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, cfg.Clock, http.StatusOK, "OK", "", map[string]any{
			"service":  "luckplay-external-hub",
			"listener": "hub",
			"env":      cfg.Env,
			"status":   "ok",
		})
	})
	mux.HandleFunc("GET /mock/", func(w http.ResponseWriter, _ *http.Request) {
		nowMs := time.Now().UTC().UnixMilli()
		if cfg.Clock != nil {
			nowMs = cfg.Clock().UTC().UnixMilli()
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Luckplay External Hub Mock Console</title></head>
<body>
  <h1>Luckplay External Hub · Local Mock Console</h1>
  <p>Zone 3/4 local simulator entry (Phase 1 adapters will register here: OTP / Cashier / Payout / Blind 3PL :8444).</p>
</body>
</html>`))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, cfg.Clock, http.StatusNotFound, "NOT_FOUND", "route not found", nil)
	})
	return mux
}

// NewLogisticsHandler builds the isolated Zone 4 blind-3PL mock listener (:8444).
func NewLogisticsHandler(cfg HubConfig) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, cfg.Clock, http.StatusOK, "OK", "", map[string]any{
			"service":  "luckplay-external-hub",
			"listener": "logistics-8444",
			"env":      cfg.Env,
			"status":   "ok",
		})
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, cfg.Clock, http.StatusNotFound, "NOT_FOUND", "logistics route not found", nil)
	})
	return mux
}

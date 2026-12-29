package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"luckplay-external-hub/internal/captcha"
	"luckplay-external-hub/internal/logistics"
	"luckplay-external-hub/internal/media"
	"luckplay-external-hub/internal/notify"
	"luckplay-external-hub/internal/oracle"
	"luckplay-external-hub/internal/otp"
	"luckplay-external-hub/internal/payment"
	"luckplay-external-hub/internal/s2s"
)

const HeaderServerTimeMs = "X-Server-Time-Ms"

type HubConfig struct {
	PublicAddr         string // :18711 (public webhooks & DEV_MOCK=true /mock/*; NEVER mounts /internal/v1/*)
	PublicBaseURL      string // e.g. http://127.0.0.1:18711 (used to build mock cashier URLs)
	InternalAddr       string // :18712 (Zone 2 -> Zone 3 /internal/v1/* behind inbound S2S HMAC)
	LogisticsAddr      string // :8444  (Zone 4 blind-3PL listener)
	Env                string
	DevMock            bool
	CaptchaProvider    string
	SMS                otp.SMSConfig
	S2SKeyID           string
	S2SSecret          string
	NonceStore         s2s.NonceStore
	PayinPublisher     payment.CallbackPublisher
	OraclePublisher    oracle.QuotePublisher
	BlindX25519PrivHex string
	Clock              func() time.Time
}

type HubDeps struct {
	Captcha   *captcha.Handler
	OTP       *otp.Handler
	MockOTP   *otp.MockSender
	Payment   *payment.Handler
	Payout    *payment.PayoutHandler
	Logistics *logistics.Handler
	Oracle    *oracle.Handler
	Media     *media.Handler
	Notify    *notify.Handler
	Nonces    s2s.NonceStore
	Clock     func() time.Time
}

func NewHubDeps(cfg HubConfig) *HubDeps {
	clock := cfg.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	nonces := cfg.NonceStore
	if nonces == nil {
		nonces = s2s.NewMemoryNonceStore(clock)
	}
	mockOTP := otp.NewMockSender(cfg.DevMock, clock)
	paySvc := payment.NewMockPayinService(cfg.PublicBaseURL, cfg.PayinPublisher, clock)
	payoutSvc := payment.NewMockPayoutService(cfg.PublicBaseURL, cfg.PayinPublisher, clock)
	logiSvc, err := logistics.NewMockBlind3PLService(cfg.Env, cfg.BlindX25519PrivHex, clock)
	if err != nil {
		panic(err)
	}
	oracleSvc := oracle.NewService(cfg.DevMock, cfg.OraclePublisher, clock)
	notifySvc := notify.NewService(nil, clock)
	return &HubDeps{
		Captcha:   captcha.NewHandler(captcha.NewProviderFromName(cfg.CaptchaProvider, clock), clock),
		OTP:       otp.NewHandler(otp.NewRouter(cfg.SMS, cfg.DevMock, mockOTP, clock), mockOTP, cfg.DevMock, clock),
		MockOTP:   mockOTP,
		Payment:   payment.NewHandler(paySvc, cfg.DevMock, clock),
		Payout:    payment.NewPayoutHandler(payoutSvc, cfg.DevMock, clock),
		Logistics: logistics.NewHandler(logiSvc, cfg.DevMock, clock),
		Oracle:    oracle.NewHandler(oracleSvc, clock),
		Media:     media.NewHandler(media.NewPureGoRedactor(), clock),
		Notify:    notify.NewHandler(notifySvc, clock),
		Nonces:    nonces,
		Clock:     clock,
	}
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

// NewHubPublicHandler builds the Zone 3 public/webhook listener (:18711).
// Security invariants (§5.6 & §5.10):
// - NEVER mounts /internal/v1/* or /admin/* routes.
// - NEVER mounts /mock/* unless DEV_MOCK=true.
// - NEVER initiates outbound HTTP calls to Zone 2.
func NewHubPublicHandler(cfg HubConfig, deps *HubDeps) http.Handler {
	if deps == nil {
		deps = NewHubDeps(cfg)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, deps.Clock, http.StatusOK, "OK", "", map[string]any{
			"service":  "luckplay-external-hub",
			"listener": "hub-public",
			"env":      cfg.Env,
			"dev_mock": cfg.DevMock,
			"status":   "ok",
		})
	})

	if cfg.DevMock {
		mux.HandleFunc("GET /mock/", func(w http.ResponseWriter, _ *http.Request) {
			nowMs := deps.Clock().UTC().UnixMilli()
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Luckplay External Hub Mock Console</title></head>
<body>
  <h1>Luckplay External Hub · Local Mock Console (:18711)</h1>
  <p>Zone 3/4 local simulator entry (DEV_MOCK=true).</p>
  <ul>
    <li>OTP lookup: <code>GET /mock/otp/latest?email=player@example.com</code></li>
    <li>Internal S2S listener is isolated on <code>HUB_INTERNAL_ADDR</code> (:18712).</li>
  </ul>
</body>
</html>`))
		})
		mux.HandleFunc("GET /mock/otp/latest", deps.OTP.HandleMockLatest)
		mux.HandleFunc("GET /mock/cashier/{attempt_no}", deps.Payment.HandleMockCashierPage)
		mux.HandleFunc("POST /mock/cashier/{attempt_no}/simulate", deps.Payment.HandleMockSimulate)
		mux.HandleFunc("GET /mock/payout", deps.Payout.HandleMockConsolePage)
		mux.HandleFunc("GET /mock/payout/items", deps.Payout.HandleMockListJSON)
		mux.HandleFunc("POST /mock/payout/{provider_request_no}/simulate", deps.Payout.HandleMockSimulate)
		mux.HandleFunc("GET /mock/logistics", deps.Logistics.HandleMockLogisticsConsole)
	}

	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, deps.Clock, http.StatusNotFound, "NOT_FOUND", "route not found", nil)
	})
	return mux
}

// NewHubInternalHandler builds the isolated Zone 3 internal S2S listener (:18712).
// Only reachable from Zone 2 core-server via firewall/WireGuard + inbound S2S HMAC-SHA256 (±300s + Nonce).
func NewHubInternalHandler(cfg HubConfig, deps *HubDeps) http.Handler {
	if deps == nil {
		deps = NewHubDeps(cfg)
	}
	lookupKey := func(_ context.Context, keyID string) ([]byte, bool) {
		if strings.TrimSpace(cfg.S2SKeyID) == "" || strings.TrimSpace(cfg.S2SSecret) == "" {
			return nil, false
		}
		if keyID != cfg.S2SKeyID {
			return nil, false
		}
		return []byte(cfg.S2SSecret), true
	}
	s2sMW := s2s.Middleware(s2s.VerifierConfig{
		LookupKey: lookupKey,
		Nonces:    deps.Nonces,
		Clock:     deps.Clock,
	})
	// Dedicated 16 MiB S2S verifier exclusively for /internal/v1/media/redact (10 MiB image + base64 JSON wrapper);
	// all other internal JSON routes strictly keep the default 1 MiB cap.
	s2sMediaMW := s2s.Middleware(s2s.VerifierConfig{
		LookupKey:    lookupKey,
		Nonces:       deps.Nonces,
		Clock:        deps.Clock,
		MaxBodyBytes: 16 << 20,
	})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, deps.Clock, http.StatusOK, "OK", "", map[string]any{
			"service":  "luckplay-external-hub",
			"listener": "hub-internal-s2s",
			"env":      cfg.Env,
			"status":   "ok",
		})
	})

	mux.Handle("POST /internal/v1/captcha/verify", s2sMW(http.HandlerFunc(deps.Captcha.HandleVerify)))
	mux.Handle("POST /internal/v1/otp/send", s2sMW(http.HandlerFunc(deps.OTP.HandleInternalSend)))
	mux.Handle("POST /internal/v1/payin/create", s2sMW(http.HandlerFunc(deps.Payment.HandleInternalCreate)))
	mux.Handle("GET /internal/v1/payin/query/{attempt_no}", s2sMW(http.HandlerFunc(deps.Payment.HandleInternalQuery)))
	mux.Handle("POST /internal/v1/payout/dispatch", s2sMW(http.HandlerFunc(deps.Payout.HandleInternalDispatch)))
	mux.Handle("GET /internal/v1/payout/query/{provider_request_no}", s2sMW(http.HandlerFunc(deps.Payout.HandleInternalQuery)))
	mux.Handle("GET /internal/v1/oracle/sources", s2sMW(http.HandlerFunc(deps.Oracle.HandleInternalListSources)))
	mux.Handle("POST /internal/v1/oracle/fetch", s2sMW(http.HandlerFunc(deps.Oracle.HandleInternalFetch)))
	mux.Handle("POST /internal/v1/media/redact", s2sMediaMW(http.HandlerFunc(deps.Media.HandleInternalRedact)))
	mux.Handle("POST /internal/v1/notify/channels/{channel_code}/probe", s2sMW(http.HandlerFunc(deps.Notify.HandleInternalProbe)))
	mux.Handle("POST /internal/v1/notify/dispatch", s2sMW(http.HandlerFunc(deps.Notify.HandleInternalDispatch)))

	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, deps.Clock, http.StatusNotFound, "NOT_FOUND", "internal route not found", nil)
	})
	return mux
}

// NewLogisticsHandler builds the isolated Zone 4 blind-3PL mock listener (:8444).
func NewLogisticsHandler(cfg HubConfig) http.Handler {
	return NewLogisticsHandlerWithDeps(cfg, NewHubDeps(cfg))
}

func NewLogisticsHandlerWithDeps(cfg HubConfig, deps *HubDeps) http.Handler {
	if deps == nil {
		deps = NewHubDeps(cfg)
	}
	s2sMW := s2s.Middleware(s2s.VerifierConfig{
		LookupKey: func(_ context.Context, keyID string) ([]byte, bool) {
			if strings.TrimSpace(cfg.S2SKeyID) == "" || strings.TrimSpace(cfg.S2SSecret) == "" {
				return nil, false
			}
			if keyID != cfg.S2SKeyID {
				return nil, false
			}
			return []byte(cfg.S2SSecret), true
		},
		Nonces: deps.Nonces,
		Clock:  deps.Clock,
	})
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, deps.Clock, http.StatusOK, "OK", "", map[string]any{
			"service":  "luckplay-external-hub",
			"listener": "logistics-8444",
			"env":      cfg.Env,
			"status":   "ok",
		})
	})
	mux.Handle("POST /internal/v1/logistics/redeem", s2sMW(http.HandlerFunc(deps.Logistics.HandleInternalRedeem)))
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeHubJSON(w, deps.Clock, http.StatusNotFound, "NOT_FOUND", "logistics route not found", nil)
	})
	return mux
}

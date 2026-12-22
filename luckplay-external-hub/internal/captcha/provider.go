package captcha

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const HeaderServerTimeMs = "X-Server-Time-Ms"

var (
	ErrProviderUnavailable = errors.New("captcha provider unavailable")
	ErrUnsupportedProvider = errors.New("unsupported or unconfigured captcha provider")
)

type VerifyRequest struct {
	Token        string `json:"token"`
	SiteCode     string `json:"site_code"`
	Action       string `json:"action"`
	RemoteIPHash string `json:"remote_ip_hash,omitempty"`
}

type VerifyResult struct {
	Success     bool   `json:"success"`
	Provider    string `json:"provider"`
	Reason      string `json:"reason,omitempty"`
	ChallengeTS string `json:"challenge_ts,omitempty"`
}

// Provider defines the Zone 3 captcha SPI (Phase 1 MOCK, Phase 3 Cloudflare Turnstile).
type Provider interface {
	Verify(ctx context.Context, req VerifyRequest) (VerifyResult, error)
}

// MockProvider implements deterministic Phase 1 captcha verification for local dev & automated tests.
type MockProvider struct {
	Clock func() time.Time
}

func NewMockProvider(clock func() time.Time) *MockProvider {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MockProvider{Clock: clock}
}

func (m *MockProvider) Verify(_ context.Context, req VerifyRequest) (VerifyResult, error) {
	token := strings.TrimSpace(req.Token)
	nowStr := m.Clock().UTC().Format(time.RFC3339)
	if token == "" {
		return VerifyResult{
			Success:     false,
			Provider:    "MOCK",
			Reason:      "MISSING_TOKEN",
			ChallengeTS: nowStr,
		}, nil
	}
	lower := strings.ToLower(token)
	if lower == "mock-error" || strings.HasPrefix(lower, "error:") {
		return VerifyResult{}, ErrProviderUnavailable
	}
	if lower == "mock-fail" || lower == "invalid" || strings.HasPrefix(lower, "fail:") {
		return VerifyResult{
			Success:     false,
			Provider:    "MOCK",
			Reason:      "MOCK_REJECTED",
			ChallengeTS: nowStr,
		}, nil
	}
	return VerifyResult{
		Success:     true,
		Provider:    "MOCK",
		ChallengeTS: nowStr,
	}, nil
}

// FailClosedProvider rejects all requests when an unimplemented provider (e.g., TURNSTILE in Phase 1) is selected.
type FailClosedProvider struct {
	Name string
}

func (f FailClosedProvider) Verify(_ context.Context, _ VerifyRequest) (VerifyResult, error) {
	return VerifyResult{}, ErrUnsupportedProvider
}

// NewProviderFromName constructs a captcha Provider by CAPTCHA_PROVIDER name (fail-closed on unknown).
func NewProviderFromName(name string, clock func() time.Time) Provider {
	switch strings.ToUpper(strings.TrimSpace(name)) {
	case "", "MOCK":
		return NewMockProvider(clock)
	default:
		return FailClosedProvider{Name: strings.ToUpper(strings.TrimSpace(name))}
	}
}

// Handler exposes POST /internal/v1/captcha/verify on the Zone 3 internal listener (:18712).
type Handler struct {
	provider Provider
	clock    func() time.Time
}

func NewHandler(provider Provider, clock func() time.Time) *Handler {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Handler{provider: provider, clock: clock}
}

func (h *Handler) writeJSON(w http.ResponseWriter, status int, code, msg string, data any) {
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"code":           code,
		"message":        msg,
		"server_time_ms": nowMs,
		"data":           data,
	})
}

func (h *Handler) HandleVerify(w http.ResponseWriter, r *http.Request) {
	var req VerifyRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid captcha verify request body", nil)
		return
	}
	if h.provider == nil {
		h.writeJSON(w, http.StatusInternalServerError, "CAPTCHA_PROVIDER_UNAVAILABLE", "captcha provider unavailable", nil)
		return
	}
	res, err := h.provider.Verify(r.Context(), req)
	if err != nil {
		h.writeJSON(w, http.StatusBadGateway, "CAPTCHA_UPSTREAM_ERROR", err.Error(), nil)
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

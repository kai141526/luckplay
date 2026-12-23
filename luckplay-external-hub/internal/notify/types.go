package notify

import (
	"context"
	"errors"
	"strings"
)

const (
	ChannelWhatsApp = "WHATSAPP"
	ChannelTelegram = "TELEGRAM"
	ChannelSlack    = "SLACK"
	ChannelLark     = "LARK"
	ChannelEmail    = "EMAIL"

	ModeReserved    = "RESERVED"
	ModeMockSandbox = "MOCK_SANDBOX"
	ModeLive        = "LIVE"

	HealthReady       = "READY"
	HealthUnavailable = "UNAVAILABLE"

	DispatchMockSent = "MOCK_SENT"
	DispatchSent     = "SENT"
	DispatchFailed   = "FAILED"
)

var (
	ErrUnknownChannel = errors.New("notify: unknown external channel code")
	ErrInvalidRequest = errors.New("notify: invalid request payload")
	ErrPIIDetected    = errors.New("notify: outbound alert payload must not contain raw player PII or auth tokens")
)

// RequiredEnvVars returns the exact Zone 3 environment variable names required for LIVE mode.
// Only variable NAMES are ever surfaced to Admin UI — NEVER variable values.
func RequiredEnvVars(channelCode string) ([]string, bool) {
	switch strings.ToUpper(strings.TrimSpace(channelCode)) {
	case ChannelWhatsApp:
		return []string{"WA_CLOUD_ACCESS_TOKEN", "WA_PHONE_NUMBER_ID", "WA_DEFAULT_TO"}, true
	case ChannelTelegram:
		return []string{"TG_BOT_TOKEN", "TG_CHAT_ID"}, true
	case ChannelSlack:
		return []string{"SLACK_OPS_WEBHOOK_URL"}, true
	case ChannelLark:
		return []string{"LARK_BOT_WEBHOOK_URL", "LARK_BOT_WEBHOOK_SECRET"}, true
	case ChannelEmail:
		return []string{"SMTP_HOST", "SMTP_API_KEY", "OPS_ALERT_EMAIL_TO"}, true
	default:
		return nil, false
	}
}

type ProbeRequest struct {
	AdapterMode string         `json:"adapter_mode"`
	RouteConfig map[string]any `json:"route_config,omitempty"`
}

type ProbeResponse struct {
	ChannelCode     string   `json:"channel_code"`
	AdapterMode     string   `json:"adapter_mode"`
	OK              bool     `json:"ok"`
	HealthStatus    string   `json:"health_status"` // READY | UNAVAILABLE
	RequiredEnvVars []string `json:"required_env_vars"`
	MissingEnvVars  []string `json:"missing_env_vars"`
	Reason          string   `json:"reason,omitempty"`
	CheckedAtUTC    string   `json:"checked_at_utc"`
}

type DispatchRequest struct {
	ChannelCode string         `json:"channel_code"`
	AdapterMode string         `json:"adapter_mode"`
	AlertID     string         `json:"alert_id"`
	SiteCode    string         `json:"site_code"`
	Severity    string         `json:"severity"`
	Title       string         `json:"title"`
	Body        string         `json:"body"`
	RefID       string         `json:"ref_id"`
	DeepLinkURL string         `json:"deep_link_url"`
	RouteConfig map[string]any `json:"route_config,omitempty"`
	IsTest      bool           `json:"is_test,omitempty"`
}

type DispatchResponse struct {
	ChannelCode        string `json:"channel_code"`
	AdapterMode        string `json:"adapter_mode"`
	Status             string `json:"status"` // SENT | MOCK_SENT | FAILED
	ProviderMsgID      string `json:"provider_msg_id,omitempty"`
	PreviewText        string `json:"preview_text,omitempty"`
	ErrorSummary       string `json:"error_summary,omitempty"`
	ChannelUnavailable bool   `json:"channel_unavailable,omitempty"`
	SentAtUTC          string `json:"sent_at_utc,omitempty"`
}

// ChannelAdapter is the pluggable Zone 3 live transport contract for S9 cutover.
// Implementations read secrets strictly from Zone 3 env/Secrets, never from DB or HTTP requests.
type ChannelAdapter interface {
	ChannelCode() string
	Probe(ctx context.Context, envLookup func(string) string) error
	Send(ctx context.Context, req DispatchRequest, envLookup func(string) string) (providerMsgID string, err error)
}

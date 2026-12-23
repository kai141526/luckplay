package adminnotif

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/signing"
)

const DefaultHubTimeout = 5 * time.Second

type HubProbeRequest struct {
	AdapterMode string         `json:"adapter_mode"`
	RouteConfig map[string]any `json:"route_config,omitempty"`
}

type HubProbeResponse struct {
	ChannelCode     string   `json:"channel_code"`
	AdapterMode     string   `json:"adapter_mode"`
	OK              bool     `json:"ok"`
	HealthStatus    string   `json:"health_status"`
	RequiredEnvVars []string `json:"required_env_vars"`
	MissingEnvVars  []string `json:"missing_env_vars"`
	Reason          string   `json:"reason,omitempty"`
	CheckedAtUTC    string   `json:"checked_at_utc"`
}

type HubDispatchRequest struct {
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

type HubDispatchResponse struct {
	ChannelCode        string `json:"channel_code"`
	AdapterMode        string `json:"adapter_mode"`
	Status             string `json:"status"`
	ProviderMsgID      string `json:"provider_msg_id,omitempty"`
	PreviewText        string `json:"preview_text,omitempty"`
	ErrorSummary       string `json:"error_summary,omitempty"`
	ChannelUnavailable bool   `json:"channel_unavailable,omitempty"`
	SentAtUTC          string `json:"sent_at_utc,omitempty"`
}

// HubClient calls Zone 3 external-hub (:18712) over one-way S2S HMAC.
type HubClient interface {
	ProbeChannel(ctx context.Context, channelCode string, req HubProbeRequest) (HubProbeResponse, error)
	Dispatch(ctx context.Context, req HubDispatchRequest) (HubDispatchResponse, error)
}

type HTTPHubClient struct {
	baseURL string
	keyID   string
	secret  []byte
	httpCli *http.Client
	clock   func() time.Time
}

func NewHTTPHubClient(baseURL, keyID, secret string, timeout time.Duration, clock func() time.Time) *HTTPHubClient {
	if timeout <= 0 {
		timeout = DefaultHubTimeout
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &HTTPHubClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		keyID:   strings.TrimSpace(keyID),
		secret:  []byte(secret),
		httpCli: &http.Client{Timeout: timeout},
		clock:   clock,
	}
}

func (c *HTTPHubClient) doSigned(ctx context.Context, method, path string, payload any, out any) error {
	var rawBody []byte
	var err error
	if payload != nil {
		rawBody, err = json.Marshal(payload)
		if err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bytes.NewReader(rawBody))
	if err != nil {
		return err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	tsMs := strconv.FormatInt(c.clock().UTC().UnixMilli(), 10)
	var nb [12]byte
	_, _ = rand.Read(nb[:])
	nonce := hex.EncodeToString(nb[:])
	sig := signing.ComputeSignature(c.secret, method, path, tsMs, nonce, rawBody)

	req.Header.Set(signing.HeaderKeyID, c.keyID)
	req.Header.Set(signing.HeaderTimestampMs, tsMs)
	req.Header.Set(signing.HeaderNonce, nonce)
	req.Header.Set(signing.HeaderSignature, sig)

	resp, err := c.httpCli.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return err
	}
	var env struct {
		Code    string          `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		return fmt.Errorf("notify hub invalid response (%d): %w", resp.StatusCode, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || env.Code != "OK" {
		return fmt.Errorf("notify hub error (%d %s): %s", resp.StatusCode, env.Code, env.Message)
	}
	if out != nil && len(env.Data) > 0 {
		if err := json.Unmarshal(env.Data, out); err != nil {
			return err
		}
	}
	return nil
}

func (c *HTTPHubClient) ProbeChannel(ctx context.Context, channelCode string, req HubProbeRequest) (HubProbeResponse, error) {
	var out HubProbeResponse
	path := "/internal/v1/notify/channels/" + strings.ToUpper(strings.TrimSpace(channelCode)) + "/probe"
	if err := c.doSigned(ctx, http.MethodPost, path, req, &out); err != nil {
		return HubProbeResponse{}, err
	}
	return out, nil
}

func (c *HTTPHubClient) Dispatch(ctx context.Context, req HubDispatchRequest) (HubDispatchResponse, error) {
	var out HubDispatchResponse
	if err := c.doSigned(ctx, http.MethodPost, "/internal/v1/notify/dispatch", req, &out); err != nil {
		return HubDispatchResponse{}, err
	}
	return out, nil
}

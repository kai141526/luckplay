package cashier

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/signing"
)

const (
	// Architecture §5.10.3: outbound Zone 2 -> Zone 3 calls enforce 5~8s hard timeout.
	DefaultHubTimeout = 6 * time.Second
)

type HubCreatePayinRequest struct {
	AttemptNo       string `json:"attempt_no"`
	SiteCode        string `json:"site_code"`
	Purpose         string `json:"purpose"`
	Rail            string `json:"rail"`
	ChannelCode     string `json:"channel_code"`
	WireCurrency    string `json:"wire_currency"`
	WireAmountMinor int64  `json:"wire_amount_minor"`
	PayExpiresAtUTC string `json:"pay_expires_at_utc"`
}

type HubCreatePayinResponse struct {
	ProviderCode    string `json:"provider_code"`
	ProviderOrderNo string `json:"provider_order_no"`
	CashierURL      string `json:"cashier_url"`
	ExpiresAtUTC    string `json:"expires_at_utc"`
}

type HubQueryPayinResponse struct {
	AttemptNo       string `json:"attempt_no"`
	ProviderCode    string `json:"provider_code"`
	ProviderOrderNo string `json:"provider_order_no"`
	ProviderTxID    string `json:"provider_tx_id,omitempty"`
	Status          string `json:"status"` // PENDING | PAID | CLOSED_UNPAID | FAILED
	WireCurrency    string `json:"wire_currency"`
	WireAmountMinor int64  `json:"wire_amount_minor"`
	PaidAtUTC       string `json:"paid_at_utc,omitempty"`
}

// PayinHubClient performs strictly one-way Zone 2 -> Zone 3 (:18712) S2S payin creation.
type PayinHubClient interface {
	CreatePayin(ctx context.Context, req HubCreatePayinRequest) (HubCreatePayinResponse, error)
}

// PayinQueryClient is optionally implemented by PayinHubClient for S5.3 30m timeout reconciliation.
type PayinQueryClient interface {
	QueryPayin(ctx context.Context, attemptNo string) (HubQueryPayinResponse, error)
}

type HTTPPayinHubClient struct {
	baseURL string
	keyID   string
	secret  []byte
	clock   func() time.Time
	client  *http.Client
}

func NewHTTPPayinHubClient(baseURL, keyID, secret string, timeout time.Duration, clock func() time.Time) *HTTPPayinHubClient {
	if timeout <= 0 || timeout > 8*time.Second {
		timeout = DefaultHubTimeout
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &HTTPPayinHubClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		keyID:   strings.TrimSpace(keyID),
		secret:  []byte(secret),
		clock:   clock,
		client: &http.Client{
			Timeout: timeout,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

func (c *HTTPPayinHubClient) CreatePayin(ctx context.Context, payload HubCreatePayinRequest) (HubCreatePayinResponse, error) {
	if c.baseURL == "" || c.keyID == "" || len(c.secret) == 0 {
		return HubCreatePayinResponse{}, errors.New("payin hub S2S client not configured")
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return HubCreatePayinResponse{}, err
	}
	const path = "/internal/v1/payin/create"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+path, bytes.NewReader(rawBody))
	if err != nil {
		return HubCreatePayinResponse{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	signing.SignS2SRequest(req, c.keyID, c.secret, rawBody, c.clock())

	resp, err := c.client.Do(req)
	if err != nil {
		return HubCreatePayinResponse{}, err
	}
	defer func() { _ = resp.Body.Close() }()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return HubCreatePayinResponse{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return HubCreatePayinResponse{}, fmt.Errorf("hub %s returned status %d", path, resp.StatusCode)
	}
	var env struct {
		Code string                 `json:"code"`
		Data HubCreatePayinResponse `json:"data"`
	}
	if err := json.Unmarshal(respBytes, &env); err != nil {
		return HubCreatePayinResponse{}, fmt.Errorf("hub %s invalid json: %w", path, err)
	}
	if env.Code != "OK" || strings.TrimSpace(env.Data.CashierURL) == "" || strings.TrimSpace(env.Data.ProviderCode) == "" {
		return HubCreatePayinResponse{}, fmt.Errorf("hub %s incomplete response code=%s", path, env.Code)
	}
	return env.Data, nil
}

func (c *HTTPPayinHubClient) QueryPayin(ctx context.Context, attemptNo string) (HubQueryPayinResponse, error) {
	if c.baseURL == "" || c.keyID == "" || len(c.secret) == 0 {
		return HubQueryPayinResponse{}, errors.New("payin hub S2S client not configured")
	}
	path := "/internal/v1/payin/query/" + strings.TrimSpace(attemptNo)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return HubQueryPayinResponse{}, err
	}
	signing.SignS2SRequest(req, c.keyID, c.secret, nil, c.clock())

	resp, err := c.client.Do(req)
	if err != nil {
		return HubQueryPayinResponse{}, err
	}
	defer func() { _ = resp.Body.Close() }()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return HubQueryPayinResponse{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return HubQueryPayinResponse{}, fmt.Errorf("hub %s returned status %d", path, resp.StatusCode)
	}
	var env struct {
		Code string                `json:"code"`
		Data HubQueryPayinResponse `json:"data"`
	}
	if err := json.Unmarshal(respBytes, &env); err != nil {
		return HubQueryPayinResponse{}, fmt.Errorf("hub %s invalid json: %w", path, err)
	}
	if env.Code != "OK" {
		return HubQueryPayinResponse{}, fmt.Errorf("hub %s error code=%s", path, env.Code)
	}
	return env.Data, nil
}

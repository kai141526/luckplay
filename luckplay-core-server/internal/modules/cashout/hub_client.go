package cashout

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"luckplay-core-server/internal/platform/signing"
)

// HubS2SClient performs one-way signed Zone 2 -> Zone 3 (:18712) payout dispatch & query calls.
// Strictly lock-free with hard timeout (Architecture §5.10).
type HubS2SClient struct {
	baseURL string
	keyID   string
	secret  []byte
	httpCli *http.Client
	clock   func() time.Time
}

func NewHubS2SClient(baseURL, keyID, secret string, clock func() time.Time) *HubS2SClient {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &HubS2SClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		keyID:   strings.TrimSpace(keyID),
		secret:  []byte(strings.TrimSpace(secret)),
		httpCli: &http.Client{
			Timeout: 6 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		clock: clock,
	}
}

func (c *HubS2SClient) DispatchPayout(ctx context.Context, req HubDispatchRequest) (HubDispatchResponse, error) {
	body, err := json.Marshal(req)
	if err != nil {
		return HubDispatchResponse{}, err
	}
	raw, err := c.doSigned(ctx, http.MethodPost, "/internal/v1/payout/dispatch", body)
	if err != nil {
		return HubDispatchResponse{}, err
	}
	var env struct {
		OK   bool                `json:"ok"`
		Code string              `json:"code"`
		Data HubDispatchResponse `json:"data"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return HubDispatchResponse{}, fmt.Errorf("decode hub dispatch response: %w", err)
	}
	if !env.OK && env.Code != "OK" {
		return HubDispatchResponse{}, ErrHubDispatchFailed
	}
	return env.Data, nil
}

func (c *HubS2SClient) QueryPayout(ctx context.Context, providerRequestNo string) (HubQueryResponse, error) {
	path := "/internal/v1/payout/query/" + url.PathEscape(strings.TrimSpace(providerRequestNo))
	raw, err := c.doSigned(ctx, http.MethodGet, path, nil)
	if err != nil {
		return HubQueryResponse{}, err
	}
	var env struct {
		OK   bool             `json:"ok"`
		Code string           `json:"code"`
		Data HubQueryResponse `json:"data"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return HubQueryResponse{}, fmt.Errorf("decode hub query response: %w", err)
	}
	if !env.OK && env.Code != "OK" {
		return HubQueryResponse{}, ErrHubDispatchFailed
	}
	return env.Data, nil
}

func (c *HubS2SClient) doSigned(ctx context.Context, method, path string, body []byte) ([]byte, error) {
	if c.baseURL == "" || c.keyID == "" || len(c.secret) == 0 {
		return nil, fmt.Errorf("%w: hub S2S client not configured", ErrHubDispatchFailed)
	}
	var bodyReader io.Reader
	if len(body) > 0 {
		bodyReader = bytes.NewReader(body)
	}
	httpReq, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return nil, err
	}
	if len(body) > 0 {
		httpReq.Header.Set("Content-Type", "application/json")
	}
	signing.SignS2SRequest(httpReq, c.keyID, c.secret, body, c.clock())

	resp, err := c.httpCli.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("hub %s %s returned HTTP %d: %s", method, path, resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	return raw, nil
}

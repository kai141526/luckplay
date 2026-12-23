package fulfillment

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

const DefaultLogisticsTimeout = 6 * time.Second

type HubRedeemRequest struct {
	ParcelRef             string `json:"parcel_ref"`
	SiteCode              string `json:"site_code"`
	WarehouseID           string `json:"warehouse_id"`
	ClaimTokenHMAC        string `json:"claim_token_hmac"`
	ClaimTokenHint        string `json:"claim_token_hint"`
	RecipientCipherBase64 string `json:"recipient_cipher_base64"`
	ItemCount             int    `json:"item_count"`
	BoxCount              int64  `json:"box_count"`
	PieceCount            int64  `json:"piece_count"`
}

// BlindLogisticsClient performs strictly one-way Zone 2 -> Zone 4 (:8444) blind-3PL redemption.
type BlindLogisticsClient interface {
	Redeem(ctx context.Context, req HubRedeemRequest) (RedeemParcelResult, error)
}

type HTTPBlindLogisticsClient struct {
	baseURL string
	keyID   string
	secret  []byte
	clock   func() time.Time
	client  *http.Client
}

func NewHTTPBlindLogisticsClient(baseURL, keyID, secret string, timeout time.Duration, clock func() time.Time) *HTTPBlindLogisticsClient {
	if timeout <= 0 || timeout > 8*time.Second {
		timeout = DefaultLogisticsTimeout
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &HTTPBlindLogisticsClient{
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

func (c *HTTPBlindLogisticsClient) Redeem(ctx context.Context, payload HubRedeemRequest) (RedeemParcelResult, error) {
	if c.baseURL == "" || c.keyID == "" || len(c.secret) == 0 {
		return RedeemParcelResult{}, errors.New("blind-3pl logistics client not configured")
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return RedeemParcelResult{}, err
	}
	const path = "/internal/v1/logistics/redeem"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+path, bytes.NewReader(rawBody))
	if err != nil {
		return RedeemParcelResult{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	signing.SignS2SRequest(req, c.keyID, c.secret, rawBody, c.clock())

	resp, err := c.client.Do(req)
	if err != nil {
		return RedeemParcelResult{}, err
	}
	defer func() { _ = resp.Body.Close() }()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return RedeemParcelResult{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return RedeemParcelResult{}, fmt.Errorf("logistics %s returned status %d: %s", path, resp.StatusCode, strings.TrimSpace(string(respBytes)))
	}
	var env struct {
		Code string             `json:"code"`
		Data RedeemParcelResult `json:"data"`
	}
	if err := json.Unmarshal(respBytes, &env); err != nil {
		return RedeemParcelResult{}, fmt.Errorf("logistics %s invalid json: %w", path, err)
	}
	if env.Code != "OK" || env.Data.ClaimStatus != "REDEEMED" {
		return RedeemParcelResult{}, fmt.Errorf("logistics %s unexpected code=%s status=%s", path, env.Code, env.Data.ClaimStatus)
	}
	return env.Data, nil
}

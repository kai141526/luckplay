package auth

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
	// Architecture §5.10.3: outbound Zone 2 -> Zone 3 calls MUST enforce a 5~8s hard timeout.
	DefaultHubTimeout = 6 * time.Second
	MinHubTimeout     = 1 * time.Second
	MaxHubTimeout     = 8 * time.Second
)

type CaptchaVerifyRequest struct {
	Token        string `json:"token"`
	SiteCode     string `json:"site_code"`
	Action       string `json:"action"`
	RemoteIPHash string `json:"remote_ip_hash,omitempty"`
}

type CaptchaVerifyResult struct {
	Success  bool   `json:"success"`
	Provider string `json:"provider"`
	Reason   string `json:"reason,omitempty"`
}

type OTPSendRequest struct {
	SenderID    string `json:"sender_id,omitempty"`
	TimeoutMS   int    `json:"timeout_ms,omitempty"`
	CallingCode string `json:"calling_code,omitempty"`
	AdminTest   bool   `json:"admin_test,omitempty"`
	Channel     string `json:"channel"`
	Destination string `json:"destination"`
	Code        string `json:"code"`
	SiteCode    string `json:"site_code"`
	Locale      string `json:"locale,omitempty"`
	TTLSeconds  int    `json:"ttl_seconds"`
}

// HubClient defines the strictly one-way Zone 2 -> Zone 3 internal S2S calls for auth.
type HubClient interface {
	VerifyCaptcha(ctx context.Context, req CaptchaVerifyRequest) (CaptchaVerifyResult, error)
	SendOTP(ctx context.Context, req OTPSendRequest) error
}

// HTTPHubClient invokes luckplay-external-hub on its isolated internal S2S port (:18712).
type HTTPHubClient struct {
	baseURL string
	keyID   string
	secret  []byte
	clock   func() time.Time
	client  *http.Client
}

func NewHTTPHubClient(baseURL, keyID, secret string, timeout time.Duration, clock func() time.Time) *HTTPHubClient {
	if timeout <= 0 {
		timeout = DefaultHubTimeout
	}
	if timeout < MinHubTimeout {
		timeout = MinHubTimeout
	}
	if timeout > MaxHubTimeout {
		timeout = MaxHubTimeout
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &HTTPHubClient{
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

func (c *HTTPHubClient) postSigned(ctx context.Context, path string, payload any, out any) error {
	if c.baseURL == "" || c.keyID == "" || len(c.secret) == 0 {
		if path == "/internal/v1/otp/send" {
			return ErrOTPNotSubmitted
		}
		return errors.New("hub S2S client not configured")
	}
	rawBody, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+path, bytes.NewReader(rawBody))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	signing.SignS2SRequest(req, c.keyID, c.secret, rawBody, c.clock())

	resp, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		if path == "/internal/v1/otp/send" {
			var info struct {
				Code string `json:"code"`
			}
			if json.Unmarshal(respBytes, &info) == nil {
				switch info.Code {
				case "SMS_UNAVAILABLE", "OTP_PROVIDER_UNAVAILABLE", "INVALID_REQUEST", "INVALID_OTP_REQUEST":
					return ErrOTPNotSubmitted
				case "SMS_REJECTED":
					return ErrOTPRejected
				}
			}
		}
		return fmt.Errorf("hub %s returned status %d", path, resp.StatusCode)
	}
	var env struct {
		Code string          `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(respBytes, &env); err != nil {
		return fmt.Errorf("hub %s invalid json envelope: %w", path, err)
	}
	if env.Code != "OK" {
		return fmt.Errorf("hub %s returned code %s", path, env.Code)
	}
	if out != nil {
		if err := json.Unmarshal(env.Data, out); err != nil {
			return fmt.Errorf("hub %s invalid data payload: %w", path, err)
		}
	}
	return nil
}

func (c *HTTPHubClient) VerifyCaptcha(ctx context.Context, req CaptchaVerifyRequest) (CaptchaVerifyResult, error) {
	var res CaptchaVerifyResult
	if err := c.postSigned(ctx, "/internal/v1/captcha/verify", req, &res); err != nil {
		return CaptchaVerifyResult{}, err
	}
	return res, nil
}

func (c *HTTPHubClient) SendOTP(ctx context.Context, req OTPSendRequest) error {
	return c.postSigned(ctx, "/internal/v1/otp/send", req, nil)
}

type DeliveryResult struct {
	Provider  string `json:"provider"`
	MessageID string `json:"message_id"`
}

func (c *HTTPHubClient) SendWithReceipt(ctx context.Context, req OTPSendRequest) (DeliveryResult, error) {
	var result DeliveryResult
	err := c.postSigned(ctx, "/internal/v1/otp/send", req, &result)
	return result, err
}

var ErrOTPNotSubmitted = errors.New("otp not submitted")
var ErrOTPRejected = errors.New("otp rejected")

package catalog

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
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

// MediaRedactor calls Zone 3 (:18712 POST /internal/v1/media/redact) to strip EXIF/GPS metadata
// and optionally mask graded slab cert numbers & barcodes purely in memory before storage.
type MediaRedactor interface {
	RedactImage(ctx context.Context, raw []byte, grader string) ([]byte, error)
}

type HTTPMediaRedactorClient struct {
	baseURL string
	keyID   string
	secret  []byte
	httpCli *http.Client
	clock   func() time.Time
}

func NewHTTPMediaRedactorClient(baseURL, keyID, secret string, timeout time.Duration, clock func() time.Time) *HTTPMediaRedactorClient {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &HTTPMediaRedactorClient{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		keyID:   strings.TrimSpace(keyID),
		secret:  []byte(secret),
		httpCli: &http.Client{Timeout: timeout},
		clock:   clock,
	}
}

func (c *HTTPMediaRedactorClient) RedactImage(ctx context.Context, raw []byte, grader string) ([]byte, error) {
	payload := map[string]any{
		"image_base64": base64.StdEncoding.EncodeToString(raw),
		"grader":       strings.ToUpper(strings.TrimSpace(grader)),
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	reqPath := "/internal/v1/media/redact"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+reqPath, bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	var nb [12]byte
	_, _ = rand.Read(nb[:])
	nonce := hex.EncodeToString(nb[:])
	tsMs := strconv.FormatInt(c.clock().UTC().UnixMilli(), 10)
	sig := signing.ComputeSignature(c.secret, http.MethodPost, reqPath, tsMs, nonce, bodyBytes)
	req.Header.Set(signing.HeaderKeyID, c.keyID)
	req.Header.Set(signing.HeaderTimestampMs, tsMs)
	req.Header.Set(signing.HeaderNonce, nonce)
	req.Header.Set(signing.HeaderSignature, sig)

	resp, err := c.httpCli.Do(req)
	if err != nil {
		return nil, fmt.Errorf("catalog: Zone 3 media redactor unreachable: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 24<<20))
	if err != nil {
		return nil, err
	}
	var env struct {
		Code    string `json:"code"`
		Message string `json:"message"`
		Data    struct {
			ImageBase64 string `json:"image_base64"`
		} `json:"data"`
	}
	if err := json.Unmarshal(respBody, &env); err != nil {
		return nil, fmt.Errorf("catalog: invalid Zone 3 media redactor response: %w", err)
	}
	if resp.StatusCode != http.StatusOK || env.Code != "OK" {
		return nil, fmt.Errorf("catalog: Zone 3 media redactor rejected (%d %s): %s", resp.StatusCode, env.Code, env.Message)
	}
	decoded, err := base64.StdEncoding.DecodeString(env.Data.ImageBase64)
	if err != nil {
		return nil, fmt.Errorf("catalog: decode redacted image failed: %w", err)
	}
	return decoded, nil
}

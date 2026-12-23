package oraclehub

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"luckplay-core-server/internal/platform/signing"
)

const (
	// Physically isolated from LUCKPLAY_PAYIN_CALLBACKS & LUCKPLAY_PAYOUT_CALLBACKS.
	StreamOracleQuotes    = "LUCKPLAY_ORACLE_QUOTES"
	SubjectOracleWildcard = "oracle.quote.v1.>"
	ConsumerOraclePull    = "core_oracle_quotes_pull"

	DefaultHubTimeout = 15 * time.Second
)

type FetchItem struct {
	SKUID           string         `json:"sku_id"`
	SKUCode         string         `json:"sku_code"`
	IPCode          string         `json:"ip_code"`
	SKUType         string         `json:"sku_type"`
	PrintLang       string         `json:"print_lang"`
	GradeEntity     string         `json:"grade_entity,omitempty"`
	GradeScore      int            `json:"grade_score,omitempty"`
	GradeLabel      string         `json:"grade_label,omitempty"`
	BaseFMVMicroUSD int64          `json:"base_fmv_micro_usd,omitempty"`
	ExternalKey     string         `json:"external_key"`
	SourceMeta      map[string]any `json:"source_meta,omitempty"`
}

type FetchBatchRequest struct {
	BatchNo         string                 `json:"batch_no"`
	SourceScope     string                 `json:"source_scope"`
	ItemsBySource   map[string][]FetchItem `json:"items_by_source"`
	ReplayOverrides []RawQuote             `json:"replay_overrides,omitempty"`
	PublishToNATS   bool                   `json:"publish_to_nats"`
}

type FetchBatchResponse struct {
	BatchNo        string            `json:"batch_no"`
	StreamName     string            `json:"stream_name"`
	PublishedCount int               `json:"published_count"`
	SkippedNonCard int               `json:"skipped_non_card"`
	Quotes         []RawQuote        `json:"quotes"`
	FailedSources  map[string]string `json:"failed_sources"`
}

type SourceStatusDTO struct {
	SourceCode string `json:"source_code"`
	Mode       string `json:"mode"`
	Authorized bool   `json:"authorized"`
	Subject    string `json:"subject"`
}

type SourcesOverviewDTO struct {
	StreamName string            `json:"stream_name"`
	Sources    []SourceStatusDTO `json:"sources"`
}

type QuoteBatchMessage struct {
	BatchNo        string     `json:"batch_no"`
	SourceCode     string     `json:"source_code"`
	ProviderMode   string     `json:"provider_mode"`
	Quotes         []RawQuote `json:"quotes"`
	SourceError    string     `json:"source_error,omitempty"`
	PublishedAtUTC string     `json:"published_at_utc"`
}

// HubClient calls Zone 3 external-hub (:18712) over one-way S2S HMAC.
type HubClient interface {
	ListSources(ctx context.Context) (SourcesOverviewDTO, error)
	FetchBatch(ctx context.Context, req FetchBatchRequest) (FetchBatchResponse, error)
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
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	var env struct {
		Code    string          `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		return fmt.Errorf("oracle hub invalid response (%d): %w", resp.StatusCode, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || env.Code != "OK" {
		return fmt.Errorf("oracle hub error (%d %s): %s", resp.StatusCode, env.Code, env.Message)
	}
	if out != nil && len(env.Data) > 0 {
		if err := json.Unmarshal(env.Data, out); err != nil {
			return err
		}
	}
	return nil
}

func (c *HTTPHubClient) ListSources(ctx context.Context) (SourcesOverviewDTO, error) {
	var out SourcesOverviewDTO
	if err := c.doSigned(ctx, http.MethodGet, "/internal/v1/oracle/sources", nil, &out); err != nil {
		return SourcesOverviewDTO{}, err
	}
	return out, nil
}

func (c *HTTPHubClient) FetchBatch(ctx context.Context, req FetchBatchRequest) (FetchBatchResponse, error) {
	var out FetchBatchResponse
	if err := c.doSigned(ctx, http.MethodPost, "/internal/v1/oracle/fetch", req, &out); err != nil {
		return FetchBatchResponse{}, err
	}
	return out, nil
}

// StartOracleQuoteConsumer starts Zone 2's dedicated Pull consumer on LUCKPLAY_ORACLE_QUOTES,
// strictly isolated from payment/payout callback consumers.
func StartOracleQuoteConsumer(ctx context.Context, natsURL string, svc *Service) (func(), error) {
	nc, err := nats.Connect(natsURL, nats.Name("luckplay-core-oracle-consumer"))
	if err != nil {
		return nil, fmt.Errorf("oracle nats connect: %w", err)
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("oracle jetstream init: %w", err)
	}
	stream, err := js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name:      StreamOracleQuotes,
		Subjects:  []string{SubjectOracleWildcard},
		Retention: jetstream.WorkQueuePolicy,
		Storage:   jetstream.FileStorage,
		MaxAge:    48 * time.Hour,
		MaxMsgs:   500_000,
		MaxBytes:  256 * 1024 * 1024,
	})
	if err != nil && !errors.Is(err, jetstream.ErrStreamNameAlreadyInUse) {
		nc.Close()
		return nil, fmt.Errorf("oracle ensure stream: %w", err)
	}
	if stream == nil {
		stream, err = js.Stream(ctx, StreamOracleQuotes)
		if err != nil {
			nc.Close()
			return nil, fmt.Errorf("oracle get stream: %w", err)
		}
	}
	cons, err := stream.CreateOrUpdateConsumer(ctx, jetstream.ConsumerConfig{
		Durable:       ConsumerOraclePull,
		AckPolicy:     jetstream.AckExplicitPolicy,
		AckWait:       30 * time.Second,
		MaxDeliver:    5,
		FilterSubject: SubjectOracleWildcard,
	})
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("oracle consumer init: %w", err)
	}

	cctx, cancel := context.WithCancel(ctx)
	go func() {
		for {
			select {
			case <-cctx.Done():
				return
			default:
			}
			msgs, err := cons.Fetch(10, jetstream.FetchMaxWait(2*time.Second))
			if err != nil {
				continue
			}
			for msg := range msgs.Messages() {
				var qm QuoteBatchMessage
				if err := json.Unmarshal(msg.Data(), &qm); err != nil {
					_ = msg.Term()
					continue
				}
				if err := svc.IngestNATSQuoteBatch(cctx, qm); err != nil {
					_ = msg.NakWithDelay(3 * time.Second)
					continue
				}
				_ = msg.Ack()
			}
		}
	}()

	return func() {
		cancel()
		nc.Close()
	}, nil
}

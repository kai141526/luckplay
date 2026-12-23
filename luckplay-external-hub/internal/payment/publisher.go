package payment

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

const (
	StreamPayinCallbacks  = "LUCKPLAY_PAYIN_CALLBACKS"
	SubjectPayinCallback  = "payin.callback.v1"
	ProviderMockPayin     = "MOCK_PAYIN"

	StreamPayoutCallbacks = "LUCKPLAY_PAYOUT_CALLBACKS"
	SubjectPayoutCallback = "payout.callback.v1"
	ProviderMockPayout    = "MOCK_PAYOUT"

	HeaderServerTimeMs = "X-Server-Time-Ms"
)

var (
	ErrInvalidPayinRequest = errors.New("invalid payin create request")
	ErrSessionNotFound     = errors.New("mock cashier session not found")
	ErrInvalidAction       = errors.New("invalid mock simulate action")
)

type CreatePayinRequest struct {
	AttemptNo       string `json:"attempt_no"`
	SiteCode        string `json:"site_code"`
	Purpose         string `json:"purpose"`
	Rail            string `json:"rail"`
	ChannelCode     string `json:"channel_code"`
	WireCurrency    string `json:"wire_currency"`
	WireAmountMinor int64  `json:"wire_amount_minor"`
	PayExpiresAtUTC string `json:"pay_expires_at_utc"`
}

type CreatePayinResponse struct {
	ProviderCode    string `json:"provider_code"`
	ProviderOrderNo string `json:"provider_order_no"`
	CashierURL      string `json:"cashier_url"`
	ExpiresAtUTC    string `json:"expires_at_utc"`
}

// CallbackEvent is the standard external payin receipt published by Zone 3 to NATS JetStream
// for Pull-Only consumption by Zone 2 core-server (T0-6 & §5.10). Zero PII.
type CallbackEvent struct {
	EventID         string `json:"event_id"`
	ProviderCode    string `json:"provider_code"`
	ProviderTxID    string `json:"provider_tx_id"`
	AttemptNo       string `json:"attempt_no"`
	SiteCode        string `json:"site_code"`
	Rail            string `json:"rail"`
	ChannelCode     string `json:"channel_code"`
	WireCurrency    string `json:"wire_currency"`
	WireAmountMinor int64  `json:"wire_amount_minor"`
	Status          string `json:"status"` // SUCCEEDED | FAILED
	PaidAtUTC       string `json:"paid_at_utc"`
	PublishedAtUTC  string `json:"published_at_utc"`
	FailureReason   string `json:"failure_reason,omitempty"`
}

// PayoutCallbackEvent is the standard external payout receipt published by Zone 3 to NATS JetStream (S4.3).
type PayoutCallbackEvent struct {
	EventID           string `json:"event_id"`
	ProviderCode      string `json:"provider_code"`
	ProviderRequestNo string `json:"provider_request_no"`
	ProviderTxID      string `json:"provider_tx_id,omitempty"`
	SiteCode          string `json:"site_code"`
	Rail              string `json:"rail"`
	ChannelCode       string `json:"channel_code"`
	WireCurrency      string `json:"wire_currency"`
	WireAmountMinor   int64  `json:"wire_amount_minor"`
	Status            string `json:"status"` // SUCCEEDED | FAILED_CONFIRMED | UNKNOWN
	FailureCode       string `json:"failure_code,omitempty"`
	FailureReason     string `json:"failure_reason,omitempty"`
	FinalizedAtUTC    string `json:"finalized_at_utc,omitempty"`
	PublishedAtUTC    string `json:"published_at_utc"`
}

// CallbackPublisher publishes standardized payin & payout callbacks into Zone 3 NATS JetStream.
type CallbackPublisher interface {
	PublishPayinCallback(ctx context.Context, ev CallbackEvent) error
	PublishPayoutCallback(ctx context.Context, ev PayoutCallbackEvent) error
}

// MemoryPublisher records published callbacks in memory for unit tests.
type MemoryPublisher struct {
	mu           sync.Mutex
	events       []CallbackEvent
	payoutEvents []PayoutCallbackEvent
}

func NewMemoryPublisher() *MemoryPublisher {
	return &MemoryPublisher{}
}

func (p *MemoryPublisher) PublishPayinCallback(_ context.Context, ev CallbackEvent) error {
	p.mu.Lock()
	p.events = append(p.events, ev)
	p.mu.Unlock()
	return nil
}

func (p *MemoryPublisher) PublishPayoutCallback(_ context.Context, ev PayoutCallbackEvent) error {
	p.mu.Lock()
	p.payoutEvents = append(p.payoutEvents, ev)
	p.mu.Unlock()
	return nil
}

func (p *MemoryPublisher) Events() []CallbackEvent {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]CallbackEvent, len(p.events))
	copy(out, p.events)
	return out
}

func (p *MemoryPublisher) PayoutEvents() []PayoutCallbackEvent {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]PayoutCallbackEvent, len(p.payoutEvents))
	copy(out, p.payoutEvents)
	return out
}

// NATSPublisher publishes payin callbacks to NATS JetStream (Zone 3 buffer for Zone 2 Pull).
type NATSPublisher struct {
	nc *nats.Conn
	js jetstream.JetStream
}

func NewNATSPublisher(ctx context.Context, natsURL string) (*NATSPublisher, error) {
	nc, err := nats.Connect(natsURL, nats.Name("luckplay-external-hub"))
	if err != nil {
		return nil, fmt.Errorf("connect nats %s: %w", natsURL, err)
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("init jetstream: %w", err)
	}
	_, err = js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name:      StreamPayinCallbacks,
		Subjects:  []string{SubjectPayinCallback},
		Retention: jetstream.LimitsPolicy,
		MaxAge:    7 * 24 * time.Hour,
	})
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("ensure stream %s: %w", StreamPayinCallbacks, err)
	}
	_, err = js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name:      StreamPayoutCallbacks,
		Subjects:  []string{SubjectPayoutCallback},
		Retention: jetstream.LimitsPolicy,
		MaxAge:    7 * 24 * time.Hour,
	})
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("ensure stream %s: %w", StreamPayoutCallbacks, err)
	}
	return &NATSPublisher{nc: nc, js: js}, nil
}

func (p *NATSPublisher) PublishPayinCallback(ctx context.Context, ev CallbackEvent) error {
	raw, err := json.Marshal(ev)
	if err != nil {
		return err
	}
	_, err = p.js.Publish(ctx, SubjectPayinCallback, raw, jetstream.WithMsgID(ev.EventID))
	return err
}

func (p *NATSPublisher) PublishPayoutCallback(ctx context.Context, ev PayoutCallbackEvent) error {
	raw, err := json.Marshal(ev)
	if err != nil {
		return err
	}
	_, err = p.js.Publish(ctx, SubjectPayoutCallback, raw, jetstream.WithMsgID(ev.EventID))
	return err
}

func (p *NATSPublisher) Close() {
	if p.nc != nil {
		p.nc.Close()
	}
}

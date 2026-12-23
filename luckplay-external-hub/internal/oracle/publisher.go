package oracle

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

type QuotePublisher interface {
	PublishSourceBatch(ctx context.Context, msg QuoteBatchMessage) error
}

// MemoryPublisher records published oracle quote batches in memory for tests and local non-NATS runs.
type MemoryPublisher struct {
	mu       sync.Mutex
	Messages []PublishedRecord
}

type PublishedRecord struct {
	Stream  string
	Subject string
	Message QuoteBatchMessage
}

func NewMemoryPublisher() *MemoryPublisher {
	return &MemoryPublisher{}
}

func (m *MemoryPublisher) PublishSourceBatch(_ context.Context, msg QuoteBatchMessage) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.Messages = append(m.Messages, PublishedRecord{
		Stream:  StreamOracleQuotes,
		Subject: SubjectForSource(msg.SourceCode),
		Message: msg,
	})
	return nil
}

// NATSPublisher publishes oracle quote batches onto the physically isolated LUCKPLAY_ORACLE_QUOTES stream.
type NATSPublisher struct {
	nc *nats.Conn
	js jetstream.JetStream
}

func NewNATSPublisher(ctx context.Context, natsURL string) (*NATSPublisher, error) {
	nc, err := nats.Connect(natsURL, nats.Name("luckplay-external-hub-oracle"))
	if err != nil {
		return nil, fmt.Errorf("connect nats oracle: %w", err)
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("init jetstream oracle: %w", err)
	}
	// Dedicated stream strictly isolated from payment/payout callback streams with bounded retention.
	_, err = js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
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
		return nil, fmt.Errorf("ensure stream %s: %w", StreamOracleQuotes, err)
	}
	return &NATSPublisher{nc: nc, js: js}, nil
}

func (p *NATSPublisher) Close() {
	if p != nil && p.nc != nil {
		p.nc.Close()
	}
}

func (p *NATSPublisher) PublishSourceBatch(ctx context.Context, msg QuoteBatchMessage) error {
	raw, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	subject := SubjectForSource(msg.SourceCode)
	_, err = p.js.Publish(ctx, subject, raw)
	return err
}

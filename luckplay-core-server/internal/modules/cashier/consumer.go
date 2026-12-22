package cashier

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

// NATSPullConsumer runs a Zone 2 Pull-Only Durable Consumer against Zone 3 NATS JetStream (T0-6 & §5.9.3).
type NATSPullConsumer struct {
	nc       *nats.Conn
	js       jetstream.JetStream
	consumer jetstream.Consumer
	svc      *Service
}

func NewNATSPullConsumer(ctx context.Context, natsURL string, svc *Service) (*NATSPullConsumer, error) {
	nc, err := nats.Connect(natsURL, nats.Name("luckplay-core-server-payin-pull"))
	if err != nil {
		return nil, fmt.Errorf("connect nats %s: %w", natsURL, err)
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("init jetstream: %w", err)
	}
	// Ensure stream exists even if core-server starts before external-hub.
	if _, err := js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name:      StreamPayinCallbacks,
		Subjects:  []string{SubjectPayinCallback},
		Retention: jetstream.LimitsPolicy,
		MaxAge:    7 * 24 * time.Hour,
	}); err != nil {
		nc.Close()
		return nil, fmt.Errorf("ensure stream %s: %w", StreamPayinCallbacks, err)
	}
	// Durable Pull Consumer: unlimited redelivery for transient outages / RECONCILE_ONLY freeze;
	// permanent validation/conflict errors explicitly call msg.Term() so real-money callbacks are never silently dropped.
	cons, err := js.CreateOrUpdateConsumer(ctx, StreamPayinCallbacks, jetstream.ConsumerConfig{
		Durable:       DurablePullConsumer,
		AckPolicy:     jetstream.AckExplicitPolicy,
		AckWait:       30 * time.Second,
		MaxDeliver:    -1,
		FilterSubject: SubjectPayinCallback,
	})
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("ensure consumer %s: %w", DurablePullConsumer, err)
	}
	return &NATSPullConsumer{nc: nc, js: js, consumer: cons, svc: svc}, nil
}

// PullOnce fetches up to maxBatch pending callback messages and processes them idempotently.
// Useful for both background worker loops and deterministic integration tests.
func (c *NATSPullConsumer) PullOnce(ctx context.Context, maxBatch int, maxWait time.Duration) (int, error) {
	if maxBatch <= 0 {
		maxBatch = 16
	}
	if maxWait <= 0 {
		maxWait = 2 * time.Second
	}
	batch, err := c.consumer.Fetch(maxBatch, jetstream.FetchMaxWait(maxWait))
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, nats.ErrTimeout) {
			return 0, nil
		}
		return 0, err
	}
	processed := 0
	for msg := range batch.Messages() {
		var cb PayinCallbackMessage
		if err := json.Unmarshal(msg.Data(), &cb); err != nil {
			log.Printf("[cashier-pull] malformed callback json, terminating message: %v", err)
			_ = msg.Term()
			continue
		}
		out, err := c.svc.ProcessPayinCallback(ctx, cb)
		if err != nil {
			if errors.Is(err, ErrAttemptNotFound) || errors.Is(err, ErrInvalidCallback) || errors.Is(err, ErrProviderTxDuplicate) || errors.Is(err, ErrConflictingSecondPayment) {
				log.Printf("[cashier-pull] non-retryable callback error attempt=%s: %v", cb.AttemptNo, err)
				_ = msg.Term()
				continue
			}
			// Transient error (e.g. DB/reconcile_only): NAK with backoff for retry
			delay := 3 * time.Second
			if errors.Is(err, ErrReconcileOnlyFreeze) {
				delay = 10 * time.Second
			}
			log.Printf("[cashier-pull] transient settle error attempt=%s: %v", cb.AttemptNo, err)
			_ = msg.NakWithDelay(delay)
			continue
		}
		_ = msg.Ack()
		processed++
		_ = out
	}
	if err := batch.Error(); err != nil && !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, nats.ErrTimeout) {
		return processed, err
	}
	return processed, nil
}

// Run blocks until ctx is cancelled, continuously pulling callbacks from NATS JetStream.
func (c *NATSPullConsumer) Run(ctx context.Context) {
	log.Printf("[cashier-pull] started NATS JetStream durable pull consumer (%s / %s)", StreamPayinCallbacks, DurablePullConsumer)
	for {
		select {
		case <-ctx.Done():
			log.Printf("[cashier-pull] stopping NATS pull consumer")
			return
		default:
		}
		if _, err := c.PullOnce(ctx, 16, 1500*time.Millisecond); err != nil && ctx.Err() == nil {
			log.Printf("[cashier-pull] fetch error: %v", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(1 * time.Second):
			}
		}
	}
}

func (c *NATSPullConsumer) Close() {
	if c.nc != nil {
		c.nc.Close()
	}
}

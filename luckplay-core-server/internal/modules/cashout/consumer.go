package cashout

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

// NATSPayoutConsumer runs a Zone 2 Pull-Only Durable Consumer for payout callbacks (T0-6 & S4.3).
type NATSPayoutConsumer struct {
	nc       *nats.Conn
	js       jetstream.JetStream
	consumer jetstream.Consumer
	svc      *Service
}

func NewNATSPayoutConsumer(ctx context.Context, natsURL string, svc *Service) (*NATSPayoutConsumer, error) {
	nc, err := nats.Connect(natsURL, nats.Name("luckplay-core-server-payout-pull"))
	if err != nil {
		return nil, fmt.Errorf("connect nats %s: %w", natsURL, err)
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("init jetstream: %w", err)
	}
	if _, err := js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name:      StreamPayoutCallbacks,
		Subjects:  []string{SubjectPayoutCallback},
		Retention: jetstream.LimitsPolicy,
		MaxAge:    7 * 24 * time.Hour,
	}); err != nil {
		nc.Close()
		return nil, fmt.Errorf("ensure stream %s: %w", StreamPayoutCallbacks, err)
	}
	cons, err := js.CreateOrUpdateConsumer(ctx, StreamPayoutCallbacks, jetstream.ConsumerConfig{
		Durable:       DurablePayoutConsumer,
		AckPolicy:     jetstream.AckExplicitPolicy,
		AckWait:       30 * time.Second,
		MaxDeliver:    -1,
		FilterSubject: SubjectPayoutCallback,
	})
	if err != nil {
		nc.Close()
		return nil, fmt.Errorf("ensure consumer %s: %w", DurablePayoutConsumer, err)
	}
	return &NATSPayoutConsumer{nc: nc, js: js, consumer: cons, svc: svc}, nil
}

func (c *NATSPayoutConsumer) PullOnce(ctx context.Context, maxBatch int, maxWait time.Duration) (int, error) {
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
		var cb PayoutCallbackMessage
		if err := json.Unmarshal(msg.Data(), &cb); err != nil {
			log.Printf("[cashout-pull] malformed payout callback json, terminating: %v", err)
			_ = msg.Term()
			continue
		}
		if _, err := c.svc.ProcessPayoutCallback(ctx, cb); err != nil {
			if errors.Is(err, ErrInvalidInput) || errors.Is(err, ErrLegNotFound) || errors.Is(err, ErrOrderNotFound) {
				log.Printf("[cashout-pull] non-retryable callback error req=%s: %v", cb.ProviderRequestNo, err)
				_ = msg.Term()
				continue
			}
			delay := 3 * time.Second
			if errors.Is(err, ErrReconcileOnlyFreeze) {
				delay = 10 * time.Second
			}
			log.Printf("[cashout-pull] transient payout callback error req=%s: %v", cb.ProviderRequestNo, err)
			_ = msg.NakWithDelay(delay)
			continue
		}
		_ = msg.Ack()
		processed++
	}
	if err := batch.Error(); err != nil && !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, nats.ErrTimeout) {
		return processed, err
	}
	return processed, nil
}

func (c *NATSPayoutConsumer) Run(ctx context.Context) {
	log.Printf("[cashout-pull] started NATS JetStream durable pull consumer (%s / %s)", StreamPayoutCallbacks, DurablePayoutConsumer)
	for {
		select {
		case <-ctx.Done():
			log.Printf("[cashout-pull] stopping NATS payout pull consumer")
			return
		default:
		}
		if _, err := c.PullOnce(ctx, 16, 1500*time.Millisecond); err != nil && ctx.Err() == nil {
			log.Printf("[cashout-pull] fetch error: %v", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(1 * time.Second):
			}
		}
	}
}

func (c *NATSPayoutConsumer) Close() {
	if c.nc != nil {
		c.nc.Close()
	}
}

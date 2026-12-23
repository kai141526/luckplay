package eventbus

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	StatusPending    = "PENDING"
	StatusProcessing = "PROCESSING"
	StatusSucceeded  = "SUCCEEDED"
	StatusRetryWait  = "RETRY_WAIT"
	StatusDeadLetter = "DEAD_LETTER"

	AlertCategoryEventDeadLetter = "EVENT_DEAD_LETTER"
	ActorEventBus                = "sys:eventbus"
)

var (
	ErrInvalidConsumer       = errors.New("eventbus: consumer_name, event_types and handler are required")
	ErrDuplicateConsumer     = errors.New("eventbus: consumer_name already registered")
	ErrConsumerNotRegistered = errors.New("eventbus: consumer handler not registered")
)

// Event represents one immutable row from br_outbox_events.
type Event struct {
	ID             idgen.ID        `json:"event_id"`
	SiteCode       string          `json:"site_code"`
	AggregateType  string          `json:"aggregate_type"`
	AggregateID    string          `json:"aggregate_id"`
	EventType      string          `json:"event_type"`
	IdempotencyKey string          `json:"idempotency_key"`
	PayloadJSON    json.RawMessage `json:"payload_json"`
	OccurredAt     time.Time       `json:"occurred_at"`
}

// Delivery represents one consumer delivery row in br_event_deliveries.
type Delivery struct {
	ID            idgen.ID   `json:"delivery_id"`
	EventID       idgen.ID   `json:"event_id"`
	SiteCode      string     `json:"site_code"`
	EventType     string     `json:"event_type"`
	AggregateType string     `json:"aggregate_type"`
	AggregateID   string     `json:"aggregate_id"`
	BusinessNo    string     `json:"business_no"`
	ConsumerName  string     `json:"consumer_name"`
	Status        string     `json:"status"`
	RetryCount    uint8      `json:"retry_count"`
	MaxRetries    uint8      `json:"max_retries"`
	TotalAttempts uint32     `json:"total_attempts"`
	NextRetryAt   time.Time  `json:"next_retry_at"`
	LockedUntil   *time.Time `json:"locked_until,omitempty"`
	LastError     string     `json:"last_error,omitempty"`
	CompletedAt   *time.Time `json:"completed_at,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

// HandlerFunc processes one domain event idempotently (keyed by ev.ID).
type HandlerFunc func(ctx context.Context, ev Event) error

// Config configures the fixed-concurrency fixedDelay eventbus workers.
type Config struct {
	WorkerCount     int
	PollInterval    time.Duration
	FanoutBatchSize int
	ClaimBatchSize  int
	LockLease       time.Duration
	MaxRetries      uint8
	RetryBackoffs   []time.Duration
	ErrorBackoffs   []time.Duration
	HandlerTimeout  time.Duration
	Clock           func() time.Time
}

func DefaultConfig() Config {
	return Config{
		WorkerCount:     2,
		PollInterval:    2 * time.Second,
		FanoutBatchSize: 100,
		ClaimBatchSize:  50,
		LockLease:       60 * time.Second,
		MaxRetries:      3,
		RetryBackoffs: []time.Duration{
			10 * time.Second,
			1 * time.Minute,
			5 * time.Minute,
		},
		ErrorBackoffs: []time.Duration{
			2 * time.Second,
			5 * time.Second,
			10 * time.Second,
		},
		HandlerTimeout: 30 * time.Second,
		Clock:          func() time.Time { return time.Now().UTC() },
	}
}

func normalizeConfig(cfg Config) Config {
	def := DefaultConfig()
	if cfg.WorkerCount <= 0 {
		cfg.WorkerCount = def.WorkerCount
	}
	if cfg.WorkerCount > 16 {
		cfg.WorkerCount = 16
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = def.PollInterval
	}
	if cfg.FanoutBatchSize <= 0 {
		cfg.FanoutBatchSize = def.FanoutBatchSize
	}
	if cfg.ClaimBatchSize <= 0 {
		cfg.ClaimBatchSize = def.ClaimBatchSize
	}
	if cfg.LockLease <= 0 {
		cfg.LockLease = def.LockLease
	}
	if cfg.MaxRetries == 0 {
		cfg.MaxRetries = def.MaxRetries
	}
	if len(cfg.RetryBackoffs) == 0 {
		cfg.RetryBackoffs = def.RetryBackoffs
	}
	if len(cfg.ErrorBackoffs) == 0 {
		cfg.ErrorBackoffs = def.ErrorBackoffs
	}
	if cfg.HandlerTimeout <= 0 {
		cfg.HandlerTimeout = def.HandlerTimeout
	}
	if cfg.Clock == nil {
		cfg.Clock = def.Clock
	}
	return cfg
}

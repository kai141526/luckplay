package eventadmin

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

const (
	MaxBatchRetrySize = 50
	DefaultPageLimit  = 20
	MaxPageLimit      = 100
)

var (
	ErrDeliveryNotFound  = errors.New("eventadmin: delivery not found")
	ErrSiteForbidden     = errors.New("eventadmin: operator not authorized for site")
	ErrInvalidStatus     = errors.New("eventadmin: only DEAD_LETTER or RETRY_WAIT deliveries can be retried")
	ErrInvalidInput      = errors.New("eventadmin: invalid request parameters")
	ErrBatchLimitExceed  = errors.New("eventadmin: batch retry exceeds maximum of 50 deliveries")
)

type AuditRecorder interface {
	RecordAudit(ctx context.Context, op adminauth.Operator, siteCode, action, resourceType, resourceID, requestID string, before, after any) error
}

type BusController interface {
	NotifyDelivery()
	RegisteredConsumers() []string
}

type DeliverySummaryItem struct {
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

type DeliveryDetail struct {
	Delivery       DeliverySummaryItem `json:"delivery"`
	IdempotencyKey string              `json:"idempotency_key"`
	OccurredAt     time.Time           `json:"occurred_at"`
	DispatchedAt   *time.Time          `json:"dispatched_at,omitempty"`
	PayloadJSON    json.RawMessage     `json:"payload_json"`
}

type StatusCounts struct {
	Pending    int64 `json:"pending"`
	Processing int64 `json:"processing"`
	RetryWait  int64 `json:"retry_wait"`
	DeadLetter int64 `json:"dead_letter"`
	Succeeded  int64 `json:"succeeded"`
}

type ListDeliveriesQuery struct {
	SiteCode     string
	Status       string
	EventType    string
	ConsumerName string
	BusinessNo   string
	AggregateID  string
	CursorID     idgen.ID
	Limit        int
}

type ListDeliveriesResult struct {
	SiteCode   string                `json:"site_code"`
	Items      []DeliverySummaryItem `json:"items"`
	NextCursor string                `json:"next_cursor,omitempty"`
	HasMore    bool                  `json:"has_more"`
	Counts     StatusCounts          `json:"counts"`
	Consumers  []string              `json:"consumers"`
	EventTypes []string              `json:"event_types"`
}

type RetryResult struct {
	RetriedIDs []idgen.ID `json:"retried_ids"`
	Count      int        `json:"count"`
}

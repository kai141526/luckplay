package outbox

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"
)

type boundVerCtxKey struct{}

// WithBoundConfigVersion attaches an order's bound kill-switch config_version to ctx
// so commit-phase guards reject commits if a switch tripped/reset while the order was in flight.
func WithBoundConfigVersion(ctx context.Context, version int64) context.Context {
	return context.WithValue(ctx, boundVerCtxKey{}, version)
}

// BoundConfigVersion extracts any order-bound switch config_version from ctx (0 if unset).
func BoundConfigVersion(ctx context.Context) int64 {
	if ctx == nil {
		return 0
	}
	v, _ := ctx.Value(boundVerCtxKey{}).(int64)
	return v
}

var (
	ErrEmptyAggregate      = errors.New("outbox: aggregate_type and aggregate_id are required")
	ErrEmptyEventType      = errors.New("outbox: event_type is required")
	ErrEmptyIdempotency    = errors.New("outbox: idempotency_key is required")
	ErrInvalidPayloadJSON  = errors.New("outbox: payload_json must be valid JSON")
	ErrIdempotencyConflict = errors.New("outbox: idempotency_key reused with conflicting event metadata or payload")
	ErrEventNotFound       = errors.New("outbox: event not found")
)

type Event struct {
	EventID        int64
	SiteCode       string
	AggregateType  string
	AggregateID    string
	EventType      string
	IdempotencyKey string
	PayloadJSON    []byte
	OccurredAt     time.Time
	DispatchedAt   *time.Time
}

func cloneEvent(e Event) Event {
	cp := e
	if e.PayloadJSON != nil {
		cp.PayloadJSON = append([]byte(nil), e.PayloadJSON...)
	}
	if e.DispatchedAt != nil {
		t := e.DispatchedAt.UTC().Truncate(time.Microsecond)
		cp.DispatchedAt = &t
	}
	return cp
}

func sameEventSemantics(a, b Event) bool {
	return a.SiteCode == b.SiteCode &&
		a.AggregateType == b.AggregateType &&
		a.AggregateID == b.AggregateID &&
		a.EventType == b.EventType &&
		bytes.Equal(a.PayloadJSON, b.PayloadJSON)
}

type TxBuffer struct {
	staged []Event
}

func NewTxBuffer() *TxBuffer {
	return &TxBuffer{}
}

// Stage appends an event without a site scope (e.g. global switch/co-sign events).
func (b *TxBuffer) Stage(aggregateType, aggregateID, eventType, idempotencyKey string, payload any, occurredAt time.Time) error {
	return b.StageForSite("", aggregateType, aggregateID, eventType, idempotencyKey, payload, occurredAt)
}

// StageForSite appends a site-scoped transactional outbox event.
func (b *TxBuffer) StageForSite(siteCode, aggregateType, aggregateID, eventType, idempotencyKey string, payload any, occurredAt time.Time) error {
	if aggregateType == "" || aggregateID == "" {
		return ErrEmptyAggregate
	}
	if eventType == "" {
		return ErrEmptyEventType
	}
	if idempotencyKey == "" {
		return ErrEmptyIdempotency
	}
	var raw []byte
	switch v := payload.(type) {
	case []byte:
		if !json.Valid(v) {
			return ErrInvalidPayloadJSON
		}
		raw = append([]byte(nil), v...)
	case json.RawMessage:
		if !json.Valid(v) {
			return ErrInvalidPayloadJSON
		}
		raw = append([]byte(nil), v...)
	default:
		enc, err := json.Marshal(v)
		if err != nil || !json.Valid(enc) {
			return ErrInvalidPayloadJSON
		}
		raw = enc
	}
	if occurredAt.IsZero() {
		occurredAt = time.Now().UTC()
	}
	b.staged = append(b.staged, Event{
		SiteCode:       strings.ToUpper(strings.TrimSpace(siteCode)),
		AggregateType:  aggregateType,
		AggregateID:    aggregateID,
		EventType:      eventType,
		IdempotencyKey: idempotencyKey,
		PayloadJSON:    raw,
		OccurredAt:     occurredAt.UTC().Truncate(time.Microsecond),
	})
	return nil
}

// Merge appends staged events from other into b so multi-engine transactions commit one atomic buffer.
func (b *TxBuffer) Merge(other *TxBuffer) {
	if other == nil || len(other.staged) == 0 {
		return
	}
	for _, ev := range other.staged {
		b.staged = append(b.staged, cloneEvent(ev))
	}
}

func (b *TxBuffer) Len() int {
	if b == nil {
		return 0
	}
	return len(b.staged)
}

func (b *TxBuffer) Events() []Event {
	if b == nil || len(b.staged) == 0 {
		return nil
	}
	out := make([]Event, len(b.staged))
	for i, ev := range b.staged {
		out[i] = cloneEvent(ev)
	}
	return out
}

type Store struct {
	mu         sync.RWMutex
	nextID     int64
	events     []Event
	byIdemKey  map[string]int
	byEventID  map[int64]int
	commitHook func(staged []Event) error
}

func NewStore() *Store {
	return &Store{
		nextID:    1,
		byIdemKey: make(map[string]int),
		byEventID: make(map[int64]int),
	}
}

func (s *Store) SetCommitHook(fn func(staged []Event) error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.commitHook = fn
}

func (s *Store) CommitBuffer(b *TxBuffer) ([]Event, error) {
	if b == nil || len(b.staged) == 0 {
		return nil, nil
	}
	inBatch := make(map[string]Event, len(b.staged))
	for _, ev := range b.staged {
		if ev.AggregateType == "" || ev.AggregateID == "" {
			return nil, ErrEmptyAggregate
		}
		if ev.EventType == "" {
			return nil, ErrEmptyEventType
		}
		if ev.IdempotencyKey == "" {
			return nil, ErrEmptyIdempotency
		}
		if !json.Valid(ev.PayloadJSON) {
			return nil, ErrInvalidPayloadJSON
		}
		if prev, dup := inBatch[ev.IdempotencyKey]; dup && !sameEventSemantics(prev, ev) {
			return nil, ErrIdempotencyConflict
		}
		inBatch[ev.IdempotencyKey] = ev
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, ev := range b.staged {
		if idx, exists := s.byIdemKey[ev.IdempotencyKey]; exists {
			if !sameEventSemantics(s.events[idx], ev) {
				return nil, ErrIdempotencyConflict
			}
		}
	}

	if s.commitHook != nil {
		if err := s.commitHook(b.staged); err != nil {
			return nil, err
		}
	}

	committed := make([]Event, 0, len(b.staged))
	for _, ev := range b.staged {
		if idx, exists := s.byIdemKey[ev.IdempotencyKey]; exists {
			committed = append(committed, cloneEvent(s.events[idx]))
			continue
		}
		stored := cloneEvent(ev)
		stored.EventID = s.nextID
		s.nextID++
		idx := len(s.events)
		s.events = append(s.events, stored)
		s.byIdemKey[stored.IdempotencyKey] = idx
		s.byEventID[stored.EventID] = idx
		committed = append(committed, cloneEvent(stored))
	}
	return committed, nil
}

func (s *Store) ListUndispatched(limit int) []Event {
	s.mu.RLock()
	defer s.mu.RUnlock()

	var res []Event
	for _, ev := range s.events {
		if ev.DispatchedAt == nil {
			res = append(res, cloneEvent(ev))
			if limit > 0 && len(res) >= limit {
				break
			}
		}
	}
	return res
}

func (s *Store) MarkDispatched(eventID int64, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx, ok := s.byEventID[eventID]
	if !ok {
		return ErrEventNotFound
	}
	if s.events[idx].DispatchedAt != nil {
		return nil
	}
	ts := at.UTC().Truncate(time.Microsecond)
	s.events[idx].DispatchedAt = &ts
	return nil
}

func (s *Store) All() []Event {
	s.mu.RLock()
	defer s.mu.RUnlock()

	res := make([]Event, len(s.events))
	for i, ev := range s.events {
		res[i] = cloneEvent(ev)
	}
	return res
}

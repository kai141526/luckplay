package eventbus

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

type consumerEntry struct {
	name       string
	eventTypes map[string]struct{}
	handler    HandlerFunc
}

type claimedDelivery struct {
	ID            idgen.ID
	EventID       idgen.ID
	SiteCode      string
	EventType     string
	AggregateType string
	AggregateID   string
	BusinessNo    string
	ConsumerName  string
	RetryCount    uint8
	MaxRetries    uint8
	TotalAttempts uint32
	LockedUntil   time.Time
}

// Bus coordinates Outbox fan-out, fixed-concurrency SKIP LOCKED delivery workers,
// zombie lock recovery, dead-letter risk alerts, and idempotent historical backfill.
type Bus struct {
	db    *sql.DB
	idGen *idgen.Generator
	cfg   Config

	mu          sync.RWMutex
	consumers   map[string]*consumerEntry
	byEventType map[string][]string

	fanoutWake   chan struct{}
	deliveryWake chan struct{}
}

func NewBus(db *sql.DB, idGen *idgen.Generator, cfg Config) *Bus {
	return &Bus{
		db:           db,
		idGen:        idGen,
		cfg:          normalizeConfig(cfg),
		consumers:    make(map[string]*consumerEntry),
		byEventType:  make(map[string][]string),
		fanoutWake:   make(chan struct{}, 1),
		deliveryWake: make(chan struct{}, 1),
	}
}

// RegisterConsumer registers an idempotent consumer for the specified event types.
func (b *Bus) RegisterConsumer(consumerName string, eventTypes []string, handler HandlerFunc) error {
	name := strings.TrimSpace(consumerName)
	if name == "" || len(eventTypes) == 0 || handler == nil {
		return ErrInvalidConsumer
	}
	set := make(map[string]struct{}, len(eventTypes))
	for _, et := range eventTypes {
		t := strings.TrimSpace(et)
		if t == "" {
			return ErrInvalidConsumer
		}
		set[t] = struct{}{}
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	if _, exists := b.consumers[name]; exists {
		return ErrDuplicateConsumer
	}
	b.consumers[name] = &consumerEntry{
		name:       name,
		eventTypes: set,
		handler:    handler,
	}
	for et := range set {
		b.byEventType[et] = append(b.byEventType[et], name)
		sort.Strings(b.byEventType[et])
	}
	return nil
}

// RegisteredConsumers returns sorted consumer names for admin filter dropdowns.
func (b *Bus) RegisteredConsumers() []string {
	b.mu.RLock()
	defer b.mu.RUnlock()
	out := make([]string, 0, len(b.consumers))
	for name := range b.consumers {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// NotifyOutbox sends a non-blocking wake signal to the fan-out loop after a local transaction commits.
func (b *Bus) NotifyOutbox() {
	select {
	case b.fanoutWake <- struct{}{}:
	default:
	}
}

// NotifyDelivery sends a non-blocking wake signal to the delivery workers (e.g. after fan-out or manual retry).
func (b *Bus) NotifyDelivery() {
	select {
	case b.deliveryWake <- struct{}{}:
	default:
	}
}

func (b *Bus) consumersForEvent(eventType string) []string {
	b.mu.RLock()
	defer b.mu.RUnlock()
	list := b.byEventType[eventType]
	if len(list) == 0 {
		return nil
	}
	cp := make([]string, len(list))
	copy(cp, list)
	return cp
}

func (b *Bus) handlerForConsumer(name string) (HandlerFunc, bool) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	c, ok := b.consumers[name]
	if !ok {
		return nil, false
	}
	return c.handler, true
}

func (b *Bus) hasAnyConsumer() bool {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return len(b.consumers) > 0
}

// Run starts 1 fixed fan-out goroutine and cfg.WorkerCount fixed delivery goroutines.
// Strictly uses fixedDelay + drain loop + exponential error backoff (never fixedRate stacking).
func (b *Bus) Run(ctx context.Context) {
	if b.db == nil {
		return
	}
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		b.runFanoutLoop(ctx)
	}()

	for i := 0; i < b.cfg.WorkerCount; i++ {
		workerIdx := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			b.runDeliveryLoop(ctx, workerIdx)
		}()
	}
	wg.Wait()
}

func (b *Bus) runFanoutLoop(ctx context.Context) {
	errStreak := 0
	for {
		if ctx.Err() != nil {
			return
		}
		n, err := b.FanoutOnce(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			wait := b.errorBackoff(errStreak)
			errStreak++
			log.Printf("[eventbus] fanout error (streak=%d, backoff=%s): %v", errStreak, wait, err)
			if !sleepOrWake(ctx, wait, nil) {
				return
			}
			continue
		}
		errStreak = 0
		if n >= b.cfg.FanoutBatchSize {
			// Full batch: drain loop immediately without sleeping
			continue
		}
		if !sleepOrWake(ctx, b.cfg.PollInterval, b.fanoutWake) {
			return
		}
	}
}

func (b *Bus) runDeliveryLoop(ctx context.Context, workerIdx int) {
	errStreak := 0
	for {
		if ctx.Err() != nil {
			return
		}
		// Only worker 0 runs periodic zombie sweep before claiming (SKIP LOCKED safe even across replicas)
		if workerIdx == 0 {
			if _, zErr := b.RecoverZombiesOnce(ctx); zErr != nil && ctx.Err() == nil {
				log.Printf("[eventbus] zombie recovery error: %v", zErr)
			}
		}
		n, err := b.ProcessBatchOnce(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			wait := b.errorBackoff(errStreak)
			errStreak++
			log.Printf("[eventbus] worker-%d error (streak=%d, backoff=%s): %v", workerIdx, errStreak, wait, err)
			if !sleepOrWake(ctx, wait, nil) {
				return
			}
			continue
		}
		errStreak = 0
		if n >= b.cfg.ClaimBatchSize {
			// Full batch: drain loop immediately
			continue
		}
		if !sleepOrWake(ctx, b.cfg.PollInterval, b.deliveryWake) {
			return
		}
	}
}

func (b *Bus) errorBackoff(streak int) time.Duration {
	if streak < 0 {
		streak = 0
	}
	if streak >= len(b.cfg.ErrorBackoffs) {
		return b.cfg.ErrorBackoffs[len(b.cfg.ErrorBackoffs)-1]
	}
	return b.cfg.ErrorBackoffs[streak]
}

func (b *Bus) retryBackoffForNextAttempt(nextRetryCount uint8) time.Duration {
	// nextRetryCount is 1-based (1 -> 10s, 2 -> 1m, 3 -> 5m)
	idx := int(nextRetryCount) - 1
	if idx < 0 {
		idx = 0
	}
	if idx >= len(b.cfg.RetryBackoffs) {
		return b.cfg.RetryBackoffs[len(b.cfg.RetryBackoffs)-1]
	}
	return b.cfg.RetryBackoffs[idx]
}

func sleepOrWake(ctx context.Context, d time.Duration, wake <-chan struct{}) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	if wake == nil {
		select {
		case <-ctx.Done():
			return false
		case <-timer.C:
			return true
		}
	}
	select {
	case <-ctx.Done():
		return false
	case <-wake:
		return true
	case <-timer.C:
		return true
	}
}

// FanoutOnce claims up to FanoutBatchSize undispatched rows from br_outbox_events using SKIP LOCKED,
// creates per-consumer delivery rows via INSERT IGNORE, and stamps dispatched_at.
func (b *Bus) FanoutOnce(ctx context.Context) (int, error) {
	if b.db == nil || !b.hasAnyConsumer() {
		return 0, nil
	}
	now := b.cfg.Clock().UTC().Truncate(time.Microsecond)

	tx, err := b.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.QueryContext(ctx, `
		SELECT id, site_code, aggregate_type, aggregate_id, event_type, payload_json
		FROM br_outbox_events
		WHERE dispatched_at IS NULL AND is_delete = 0
		ORDER BY id ASC
		LIMIT ?
		FOR UPDATE SKIP LOCKED`, b.cfg.FanoutBatchSize)
	if err != nil {
		return 0, err
	}

	type outboxRow struct {
		id            idgen.ID
		siteCode      string
		aggregateType string
		aggregateID   string
		eventType     string
		payload       []byte
	}
	var batch []outboxRow
	for rows.Next() {
		var r outboxRow
		if scanErr := rows.Scan(&r.id, &r.siteCode, &r.aggregateType, &r.aggregateID, &r.eventType, &r.payload); scanErr != nil {
			_ = rows.Close()
			return 0, scanErr
		}
		batch = append(batch, r)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return 0, err
	}
	_ = rows.Close()

	if len(batch) == 0 {
		return 0, nil
	}

	createdDeliveries := 0
	for _, ev := range batch {
		consumers := b.consumersForEvent(ev.eventType)
		bizNo := ExtractBusinessNo(ev.payload, ev.aggregateID)
		for _, cname := range consumers {
			delID, idErr := b.idGen.NextID()
			if idErr != nil {
				return 0, idErr
			}
			res, insErr := tx.ExecContext(ctx, `
				INSERT IGNORE INTO br_event_deliveries (
					id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
					consumer_name, status, retry_count, max_retries, total_attempts,
					next_retry_at, locked_until, last_error, completed_at,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, NULL, NULL, NULL, 0, ?, ?, ?, ?)`,
				delID, ev.id, ev.siteCode, ev.eventType, ev.aggregateType, ev.aggregateID, bizNo,
				cname, StatusPending, b.cfg.MaxRetries,
				now, ActorEventBus, ActorEventBus, now, now,
			)
			if insErr != nil {
				return 0, insErr
			}
			if aff, _ := res.RowsAffected(); aff > 0 {
				createdDeliveries++
			}
		}
	}

	placeholders := make([]string, len(batch))
	args := make([]any, 0, len(batch)+3)
	args = append(args, now, ActorEventBus, now)
	for i, ev := range batch {
		placeholders[i] = "?"
		args = append(args, ev.id)
	}
	updSQL := fmt.Sprintf(
		`UPDATE br_outbox_events SET dispatched_at = ?, update_by = ?, updated_at = ? WHERE id IN (%s)`,
		strings.Join(placeholders, ","),
	)
	if _, err := tx.ExecContext(ctx, updSQL, args...); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	if createdDeliveries > 0 {
		b.NotifyDelivery()
	}
	return len(batch), nil
}

// RecoverZombiesOnce scans PROCESSING deliveries whose locked_until has expired and rolls them back
// to RETRY_WAIT (or DEAD_LETTER + sys_risk_alerts when retries are exhausted).
func (b *Bus) RecoverZombiesOnce(ctx context.Context) (int, error) {
	if b.db == nil {
		return 0, nil
	}
	now := b.cfg.Clock().UTC().Truncate(time.Microsecond)

	tx, err := b.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.QueryContext(ctx, `
		SELECT id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
		       consumer_name, retry_count, max_retries, total_attempts
		FROM br_event_deliveries
		WHERE status = 'PROCESSING' AND locked_until < ? AND is_delete = 0
		ORDER BY id ASC
		LIMIT ?
		FOR UPDATE SKIP LOCKED`, now, b.cfg.ClaimBatchSize)
	if err != nil {
		return 0, err
	}
	var zombies []claimedDelivery
	for rows.Next() {
		var d claimedDelivery
		if scanErr := rows.Scan(
			&d.ID, &d.EventID, &d.SiteCode, &d.EventType, &d.AggregateType, &d.AggregateID, &d.BusinessNo,
			&d.ConsumerName, &d.RetryCount, &d.MaxRetries, &d.TotalAttempts,
		); scanErr != nil {
			_ = rows.Close()
			return 0, scanErr
		}
		zombies = append(zombies, d)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return 0, err
	}
	_ = rows.Close()

	if len(zombies) == 0 {
		return 0, nil
	}

	const errText = "zombie lock expired: worker lease timed out before completion"
	requeued := 0
	for _, z := range zombies {
		if z.RetryCount >= z.MaxRetries {
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_event_deliveries
				SET status = 'DEAD_LETTER', locked_until = NULL, last_error = ?, update_by = ?, updated_at = ?
				WHERE id = ? AND status = 'PROCESSING'`,
				errText, ActorEventBus, now, z.ID,
			); err != nil {
				return 0, err
			}
			if err := b.insertDeadLetterAlertTx(ctx, tx, z, errText, now); err != nil {
				return 0, err
			}
		} else {
			nextRC := z.RetryCount + 1
			nextAt := now.Add(b.retryBackoffForNextAttempt(nextRC))
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_event_deliveries
				SET status = 'RETRY_WAIT', retry_count = ?, next_retry_at = ?, locked_until = NULL,
				    last_error = ?, update_by = ?, updated_at = ?
				WHERE id = ? AND status = 'PROCESSING'`,
				nextRC, nextAt, errText, ActorEventBus, now, z.ID,
			); err != nil {
				return 0, err
			}
			requeued++
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	if requeued > 0 {
		b.NotifyDelivery()
	}
	return len(zombies), nil
}

// ProcessBatchOnce executes the two-phase short-lock claim + lock-free handler execution cycle.
func (b *Bus) ProcessBatchOnce(ctx context.Context) (int, error) {
	if b.db == nil {
		return 0, nil
	}
	claimed, err := b.claimBatch(ctx)
	if err != nil || len(claimed) == 0 {
		return 0, err
	}
	for _, d := range claimed {
		if ctx.Err() != nil {
			break
		}
		if execErr := b.executeClaimed(ctx, d); execErr != nil {
			log.Printf("[eventbus] persist delivery outcome failed (delivery_id=%s): %v", d.ID.String(), execErr)
		}
	}
	return len(claimed), nil
}

// claimBatch acquires short-lived SKIP LOCKED row locks, stamps PROCESSING + locked_until + total_attempts+1,
// and commits immediately so no database lock is held during handler execution.
func (b *Bus) claimBatch(ctx context.Context) ([]claimedDelivery, error) {
	now := b.cfg.Clock().UTC().Truncate(time.Microsecond)
	leaseUntil := now.Add(b.cfg.LockLease).Truncate(time.Microsecond)

	tx, err := b.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	rows, err := tx.QueryContext(ctx, `
		SELECT id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
		       consumer_name, retry_count, max_retries, total_attempts
		FROM br_event_deliveries
		WHERE status IN ('PENDING', 'RETRY_WAIT') AND next_retry_at <= ? AND is_delete = 0
		ORDER BY next_retry_at ASC, id ASC
		LIMIT ?
		FOR UPDATE SKIP LOCKED`, now, b.cfg.ClaimBatchSize)
	if err != nil {
		return nil, err
	}
	var batch []claimedDelivery
	for rows.Next() {
		var d claimedDelivery
		if scanErr := rows.Scan(
			&d.ID, &d.EventID, &d.SiteCode, &d.EventType, &d.AggregateType, &d.AggregateID, &d.BusinessNo,
			&d.ConsumerName, &d.RetryCount, &d.MaxRetries, &d.TotalAttempts,
		); scanErr != nil {
			_ = rows.Close()
			return nil, scanErr
		}
		d.TotalAttempts++
		d.LockedUntil = leaseUntil
		batch = append(batch, d)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return nil, err
	}
	_ = rows.Close()

	if len(batch) == 0 {
		return nil, nil
	}

	placeholders := make([]string, len(batch))
	args := make([]any, 0, len(batch)+3)
	args = append(args, leaseUntil, ActorEventBus, now)
	for i, d := range batch {
		placeholders[i] = "?"
		args = append(args, d.ID)
	}
	updSQL := fmt.Sprintf(`
		UPDATE br_event_deliveries
		SET status = 'PROCESSING',
		    locked_until = ?,
		    total_attempts = total_attempts + 1,
		    update_by = ?,
		    updated_at = ?
		WHERE id IN (%s)`, strings.Join(placeholders, ","))
	if _, err := tx.ExecContext(ctx, updSQL, args...); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return batch, nil
}

func (b *Bus) executeClaimed(ctx context.Context, d claimedDelivery) error {
	ev, loadErr := b.loadOutboxEvent(ctx, d.EventID)
	var runErr error
	if loadErr != nil {
		runErr = loadErr
	} else {
		handler, ok := b.handlerForConsumer(d.ConsumerName)
		if !ok {
			runErr = fmt.Errorf("%w: %s", ErrConsumerNotRegistered, d.ConsumerName)
		} else {
			runErr = b.invokeHandlerSafely(ctx, handler, ev)
		}
	}

	now := b.cfg.Clock().UTC().Truncate(time.Microsecond)
	if runErr == nil {
		_, err := b.db.ExecContext(ctx, `
			UPDATE br_event_deliveries
			SET status = 'SUCCEEDED',
			    locked_until = NULL,
			    last_error = NULL,
			    completed_at = ?,
			    update_by = ?,
			    updated_at = ?
			WHERE id = ? AND status = 'PROCESSING' AND locked_until = ?`,
			now, ActorEventBus, now, d.ID, d.LockedUntil,
		)
		return err
	}

	errMsg := SanitizeErrorMessage(runErr.Error())
	if d.RetryCount >= d.MaxRetries {
		// Exhausted initial attempt + max_retries -> DEAD_LETTER + sys_risk_alerts in one transaction
		tx, err := b.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback() }()

		res, err := tx.ExecContext(ctx, `
			UPDATE br_event_deliveries
			SET status = 'DEAD_LETTER',
			    locked_until = NULL,
			    last_error = ?,
			    update_by = ?,
			    updated_at = ?
			WHERE id = ? AND status = 'PROCESSING' AND locked_until = ?`,
			errMsg, ActorEventBus, now, d.ID, d.LockedUntil,
		)
		if err != nil {
			return err
		}
		if aff, _ := res.RowsAffected(); aff == 1 {
			if err := b.insertDeadLetterAlertTx(ctx, tx, d, errMsg, now); err != nil {
				return err
			}
		}
		return tx.Commit()
	}

	nextRC := d.RetryCount + 1
	nextAt := now.Add(b.retryBackoffForNextAttempt(nextRC))
	_, err := b.db.ExecContext(ctx, `
		UPDATE br_event_deliveries
		SET status = 'RETRY_WAIT',
		    retry_count = ?,
		    next_retry_at = ?,
		    locked_until = NULL,
		    last_error = ?,
		    update_by = ?,
		    updated_at = ?
		WHERE id = ? AND status = 'PROCESSING' AND locked_until = ?`,
		nextRC, nextAt, errMsg, ActorEventBus, now, d.ID, d.LockedUntil,
	)
	return err
}

func (b *Bus) loadOutboxEvent(ctx context.Context, eventID idgen.ID) (Event, error) {
	var ev Event
	var rawPayload []byte
	err := b.db.QueryRowContext(ctx, `
		SELECT id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key, payload_json, occurred_at
		FROM br_outbox_events
		WHERE id = ? AND is_delete = 0`, eventID).
		Scan(&ev.ID, &ev.SiteCode, &ev.AggregateType, &ev.AggregateID, &ev.EventType, &ev.IdempotencyKey, &rawPayload, &ev.OccurredAt)
	if err != nil {
		return Event{}, err
	}
	ev.PayloadJSON = json.RawMessage(rawPayload)
	return ev, nil
}

func (b *Bus) invokeHandlerSafely(ctx context.Context, handler HandlerFunc, ev Event) (retErr error) {
	hCtx, cancel := context.WithTimeout(ctx, b.cfg.HandlerTimeout)
	defer cancel()
	defer func() {
		if rec := recover(); rec != nil {
			retErr = fmt.Errorf("consumer panic: %v", rec)
		}
	}()
	return handler(hCtx, ev)
}

func (b *Bus) insertDeadLetterAlertTx(ctx context.Context, tx *sql.Tx, d claimedDelivery, errMsg string, now time.Time) error {
	alertID, err := b.idGen.NextID()
	if err != nil {
		return err
	}
	alertSite := strings.TrimSpace(d.SiteCode)
	if alertSite == "" {
		alertSite = "GLOBAL"
	}
	detailBytes, err := json.Marshal(map[string]any{
		"delivery_id":    d.ID.String(),
		"event_id":       d.EventID.String(),
		"event_type":     d.EventType,
		"aggregate_type": d.AggregateType,
		"aggregate_id":   d.AggregateID,
		"business_no":    d.BusinessNo,
		"consumer_name":  d.ConsumerName,
		"retry_count":    d.RetryCount,
		"max_retries":    d.MaxRetries,
		"total_attempts": d.TotalAttempts,
		"last_error":     errMsg,
	})
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO sys_risk_alerts (
			id, site_code, category, severity, ref_type, ref_id, detail_json, status,
			resolved_by, resolved_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, 'WARN', 'EVENT_DELIVERY', ?, ?, 'OPEN', NULL, NULL, 0, ?, ?, ?, ?)`,
		alertID, alertSite, AlertCategoryEventDeadLetter, d.ID.String(), string(detailBytes),
		ActorEventBus, ActorEventBus, now, now,
	)
	return err
}

// BackfillConsumer idempotently creates PENDING delivery rows for a newly added consumer
// from historical br_outbox_events that already have dispatched_at IS NOT NULL.
// Relies on UNIQUE(event_id, consumer_name) via INSERT IGNORE for 100% idempotency.
func (b *Bus) BackfillConsumer(ctx context.Context, consumerName string, eventTypes []string, fromUTC, toUTC time.Time) (int64, error) {
	if b.db == nil {
		return 0, nil
	}
	cname := strings.TrimSpace(consumerName)
	if cname == "" || len(eventTypes) == 0 {
		return 0, ErrInvalidConsumer
	}
	if fromUTC.IsZero() {
		fromUTC = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	}
	if toUTC.IsZero() {
		toUTC = b.cfg.Clock().UTC().Add(24 * time.Hour)
	}
	if toUTC.Before(fromUTC) {
		return 0, errors.New("eventbus: backfill toUTC before fromUTC")
	}

	placeholders := make([]string, len(eventTypes))
	baseTypes := make([]any, len(eventTypes))
	for i, et := range eventTypes {
		placeholders[i] = "?"
		baseTypes[i] = strings.TrimSpace(et)
	}
	inClause := strings.Join(placeholders, ",")

	var cursorID idgen.ID
	var totalInserted int64
	const pageSize = 200
	now := b.cfg.Clock().UTC().Truncate(time.Microsecond)

	for {
		if ctx.Err() != nil {
			return totalInserted, ctx.Err()
		}
		query := fmt.Sprintf(`
			SELECT id, site_code, aggregate_type, aggregate_id, event_type, payload_json
			FROM br_outbox_events
			WHERE dispatched_at IS NOT NULL
			  AND is_delete = 0
			  AND event_type IN (%s)
			  AND occurred_at >= ?
			  AND occurred_at <= ?
			  AND id > ?
			ORDER BY id ASC
			LIMIT ?`, inClause)
		args := make([]any, 0, len(baseTypes)+4)
		args = append(args, baseTypes...)
		args = append(args, fromUTC.UTC(), toUTC.UTC(), cursorID, pageSize)

		rows, err := b.db.QueryContext(ctx, query, args...)
		if err != nil {
			return totalInserted, err
		}
		type histRow struct {
			id            idgen.ID
			siteCode      string
			aggregateType string
			aggregateID   string
			eventType     string
			payload       []byte
		}
		var page []histRow
		for rows.Next() {
			var r histRow
			if scanErr := rows.Scan(&r.id, &r.siteCode, &r.aggregateType, &r.aggregateID, &r.eventType, &r.payload); scanErr != nil {
				_ = rows.Close()
				return totalInserted, scanErr
			}
			page = append(page, r)
		}
		if err := rows.Err(); err != nil {
			_ = rows.Close()
			return totalInserted, err
		}
		_ = rows.Close()

		if len(page) == 0 {
			break
		}

		valClauses := make([]string, 0, len(page))
		insArgs := make([]any, 0, len(page)*14)
		for _, ev := range page {
			cursorID = ev.id
			delID, idErr := b.idGen.NextID()
			if idErr != nil {
				return totalInserted, idErr
			}
			bizNo := ExtractBusinessNo(ev.payload, ev.aggregateID)
			valClauses = append(valClauses, "(?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, NULL, NULL, NULL, 0, 'sys:eventbus_backfill', 'sys:eventbus_backfill', ?, ?)")
			insArgs = append(insArgs,
				delID, ev.id, ev.siteCode, ev.eventType, ev.aggregateType, ev.aggregateID, bizNo,
				cname, StatusPending, b.cfg.MaxRetries,
				now, now, now,
			)
		}
		insSQL := fmt.Sprintf(`
			INSERT IGNORE INTO br_event_deliveries (
				id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
				consumer_name, status, retry_count, max_retries, total_attempts,
				next_retry_at, locked_until, last_error, completed_at,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES %s`, strings.Join(valClauses, ","))
		res, insErr := b.db.ExecContext(ctx, insSQL, insArgs...)
		if insErr != nil {
			return totalInserted, insErr
		}
		if aff, _ := res.RowsAffected(); aff > 0 {
			totalInserted += aff
		}
		if len(page) < pageSize {
			break
		}
	}

	if totalInserted > 0 {
		b.NotifyDelivery()
	}
	return totalInserted, nil
}

// ArchiveSucceededDeliveries removes old SUCCEEDED delivery rows in bounded batches
// using idx_br_ev_del_archive(status, created_at).
func (b *Bus) ArchiveSucceededDeliveries(ctx context.Context, olderThanUTC time.Time, batchLimit int) (int64, error) {
	if b.db == nil {
		return 0, nil
	}
	if batchLimit <= 0 {
		batchLimit = 500
	}
	if batchLimit > 5000 {
		batchLimit = 5000
	}
	res, err := b.db.ExecContext(ctx, `
		DELETE FROM br_event_deliveries
		WHERE status = 'SUCCEEDED' AND created_at < ?
		ORDER BY id ASC
		LIMIT ?`, olderThanUTC.UTC(), batchLimit)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

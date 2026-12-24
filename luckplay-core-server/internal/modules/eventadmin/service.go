package eventadmin

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

var StandardEventTypes = []string{
	"TOPUP_SETTLED",
	"PACK_DRAWN",
	"BUYBACK_SOLD",
	"CASHOUT_PAID",
	"CASHOUT_LEG_FAILED",
	"PARCEL_SHIPPED",
	"SHORTAGE_CHOICE_REQUIRED",
	"SHORTAGE_COMPENSATED",
	"MARKETING_REWARD_GRANTED",
	"PLAYER_BROADCAST_CREATED",
	"ADMIN_ALERT_CREATED",
}

type Service struct {
	db    *sql.DB
	bus   BusController
	audit AuditRecorder
	clock func() time.Time
}

func NewService(db *sql.DB, bus BusController, audit AuditRecorder, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		db:    db,
		bus:   bus,
		audit: audit,
		clock: clock,
	}
}

func canAccessSite(op adminauth.Operator, siteCode string) bool {
	if op.IsSuperAdmin {
		return true
	}
	target := strings.ToUpper(strings.TrimSpace(siteCode))
	if target == "" {
		// Global events (site_code='') require wildcard or super admin
		for _, s := range op.AllowedSites {
			if strings.TrimSpace(s) == "*" {
				return true
			}
		}
		return false
	}
	return op.CanAccessSite(target)
}

func isValidStatus(st string) bool {
	switch st {
	case eventbus.StatusPending, eventbus.StatusProcessing, eventbus.StatusSucceeded, eventbus.StatusRetryWait, eventbus.StatusDeadLetter:
		return true
	default:
		return false
	}
}

func isRetryableStatus(st string) bool {
	return st == eventbus.StatusDeadLetter || st == eventbus.StatusRetryWait
}

// ListDeliveries performs a strict 0-JOIN single-table cursor scan on br_event_deliveries.
func (s *Service) ListDeliveries(ctx context.Context, op adminauth.Operator, q ListDeliveriesQuery) (ListDeliveriesResult, error) {
	if s.db == nil {
		return ListDeliveriesResult{Items: []DeliverySummaryItem{}, EventTypes: StandardEventTypes}, nil
	}
	site := strings.ToUpper(strings.TrimSpace(q.SiteCode))
	if site == "" {
		return ListDeliveriesResult{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	if site == "GLOBAL" {
		if !canAccessSite(op, "") {
			return ListDeliveriesResult{}, ErrSiteForbidden
		}
		site = ""
	} else if !canAccessSite(op, site) {
		return ListDeliveriesResult{}, ErrSiteForbidden
	}

	limit := q.Limit
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}

	where := []string{"site_code = ?", "is_delete = 0"}
	args := []any{site}

	if st := strings.ToUpper(strings.TrimSpace(q.Status)); st != "" && st != "ALL" {
		if !isValidStatus(st) {
			return ListDeliveriesResult{}, fmt.Errorf("%w: invalid status %q", ErrInvalidInput, st)
		}
		where = append(where, "status = ?")
		args = append(args, st)
	}
	if et := strings.ToUpper(strings.TrimSpace(q.EventType)); et != "" && et != "ALL" {
		where = append(where, "event_type = ?")
		args = append(args, et)
	}
	if cn := strings.TrimSpace(q.ConsumerName); cn != "" && !strings.EqualFold(cn, "ALL") {
		where = append(where, "consumer_name = ?")
		args = append(args, cn)
	}
	if bn := strings.TrimSpace(q.BusinessNo); bn != "" {
		where = append(where, "business_no = ?")
		args = append(args, bn)
	}
	if agg := strings.TrimSpace(q.AggregateID); agg != "" {
		where = append(where, "aggregate_id = ?")
		args = append(args, agg)
	}
	if q.CursorID > 0 {
		where = append(where, "id < ?")
		args = append(args, q.CursorID)
	}

	querySQL := fmt.Sprintf(`
		SELECT id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
		       consumer_name, status, retry_count, max_retries, total_attempts,
		       next_retry_at, locked_until, COALESCE(last_error, ''), completed_at, created_at, updated_at
		FROM br_event_deliveries
		WHERE %s
		ORDER BY id DESC
		LIMIT ?`, strings.Join(where, " AND "))
	args = append(args, limit+1)

	rows, err := s.db.QueryContext(ctx, querySQL, args...)
	if err != nil {
		return ListDeliveriesResult{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]DeliverySummaryItem, 0, limit)
	for rows.Next() {
		var it DeliverySummaryItem
		var lockedUntil, completedAt sql.NullTime
		if scanErr := rows.Scan(
			&it.ID, &it.EventID, &it.SiteCode, &it.EventType, &it.AggregateType, &it.AggregateID, &it.BusinessNo,
			&it.ConsumerName, &it.Status, &it.RetryCount, &it.MaxRetries, &it.TotalAttempts,
			&it.NextRetryAt, &lockedUntil, &it.LastError, &completedAt, &it.CreatedAt, &it.UpdatedAt,
		); scanErr != nil {
			return ListDeliveriesResult{}, scanErr
		}
		if lockedUntil.Valid {
			t := lockedUntil.Time.UTC()
			it.LockedUntil = &t
		}
		if completedAt.Valid {
			t := completedAt.Time.UTC()
			it.CompletedAt = &t
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return ListDeliveriesResult{}, err
	}

	hasMore := false
	nextCursor := ""
	if len(items) > limit {
		hasMore = true
		items = items[:limit]
		nextCursor = items[len(items)-1].ID.String()
	}

	counts, err := s.loadSiteStatusCounts(ctx, site)
	if err != nil {
		return ListDeliveriesResult{}, err
	}

	var consumers []string
	if s.bus != nil {
		consumers = s.bus.RegisteredConsumers()
	}
	if consumers == nil {
		consumers = []string{}
	}

	displaySite := site
	if displaySite == "" {
		displaySite = "GLOBAL"
	}
	return ListDeliveriesResult{
		SiteCode:   displaySite,
		Items:      items,
		NextCursor: nextCursor,
		HasMore:    hasMore,
		Counts:     counts,
		Consumers:  consumers,
		EventTypes: StandardEventTypes,
	}, nil
}

func (s *Service) loadSiteStatusCounts(ctx context.Context, siteCode string) (StatusCounts, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT status, COUNT(1)
		FROM br_event_deliveries
		WHERE site_code = ? AND is_delete = 0
		GROUP BY status`, siteCode)
	if err != nil {
		return StatusCounts{}, err
	}
	defer func() { _ = rows.Close() }()

	var c StatusCounts
	for rows.Next() {
		var st string
		var cnt int64
		if err := rows.Scan(&st, &cnt); err != nil {
			return StatusCounts{}, err
		}
		switch st {
		case eventbus.StatusPending:
			c.Pending = cnt
		case eventbus.StatusProcessing:
			c.Processing = cnt
		case eventbus.StatusRetryWait:
			c.RetryWait = cnt
		case eventbus.StatusDeadLetter:
			c.DeadLetter = cnt
		case eventbus.StatusSucceeded:
			c.Succeeded = cnt
		}
	}
	return c, rows.Err()
}

// GetDeliveryDetail loads one delivery by PK and fetches its redacted payload from br_outbox_events by PK.
func (s *Service) GetDeliveryDetail(ctx context.Context, op adminauth.Operator, deliveryID idgen.ID) (DeliveryDetail, error) {
	if s.db == nil || deliveryID == 0 {
		return DeliveryDetail{}, ErrDeliveryNotFound
	}
	var it DeliverySummaryItem
	var lockedUntil, completedAt sql.NullTime
	err := s.db.QueryRowContext(ctx, `
		SELECT id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
		       consumer_name, status, retry_count, max_retries, total_attempts,
		       next_retry_at, locked_until, COALESCE(last_error, ''), completed_at, created_at, updated_at
		FROM br_event_deliveries
		WHERE id = ? AND is_delete = 0`, deliveryID).Scan(
		&it.ID, &it.EventID, &it.SiteCode, &it.EventType, &it.AggregateType, &it.AggregateID, &it.BusinessNo,
		&it.ConsumerName, &it.Status, &it.RetryCount, &it.MaxRetries, &it.TotalAttempts,
		&it.NextRetryAt, &lockedUntil, &it.LastError, &completedAt, &it.CreatedAt, &it.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return DeliveryDetail{}, ErrDeliveryNotFound
		}
		return DeliveryDetail{}, err
	}
	if !canAccessSite(op, it.SiteCode) {
		return DeliveryDetail{}, ErrSiteForbidden
	}
	if lockedUntil.Valid {
		t := lockedUntil.Time.UTC()
		it.LockedUntil = &t
	}
	if completedAt.Valid {
		t := completedAt.Time.UTC()
		it.CompletedAt = &t
	}

	var idemKey string
	var rawPayload []byte
	var occurredAt time.Time
	var dispatchedAt sql.NullTime
	if err := s.db.QueryRowContext(ctx, `
		SELECT idempotency_key, payload_json, occurred_at, dispatched_at
		FROM br_outbox_events
		WHERE id = ? AND is_delete = 0`, it.EventID).Scan(&idemKey, &rawPayload, &occurredAt, &dispatchedAt); err != nil {
		return DeliveryDetail{}, err
	}
	var dispPtr *time.Time
	if dispatchedAt.Valid {
		t := dispatchedAt.Time.UTC()
		dispPtr = &t
	}

	return DeliveryDetail{
		Delivery:       it,
		IdempotencyKey: idemKey,
		OccurredAt:     occurredAt.UTC(),
		DispatchedAt:   dispPtr,
		PayloadJSON:    eventbus.RedactPayloadJSON(rawPayload),
	}, nil
}

// RetryDelivery manually requeues a single DEAD_LETTER or RETRY_WAIT delivery,
// resetting retry_count to 0 while preserving total_attempts, and writes sys_audit_logs.
func (s *Service) RetryDelivery(ctx context.Context, op adminauth.Operator, deliveryID idgen.ID, requestID string) (RetryResult, error) {
	if deliveryID == 0 {
		return RetryResult{}, ErrInvalidInput
	}
	return s.BatchRetryDeliveries(ctx, op, []idgen.ID{deliveryID}, requestID)
}

// BatchRetryDeliveries atomically requeues up to 50 DEAD_LETTER/RETRY_WAIT deliveries with audit logging.
func (s *Service) BatchRetryDeliveries(ctx context.Context, op adminauth.Operator, rawIDs []idgen.ID, requestID string) (RetryResult, error) {
	if len(rawIDs) == 0 {
		return RetryResult{}, fmt.Errorf("%w: delivery_ids cannot be empty", ErrInvalidInput)
	}
	if len(rawIDs) > MaxBatchRetrySize {
		return RetryResult{}, ErrBatchLimitExceed
	}
	if s.db == nil {
		return RetryResult{}, ErrDeliveryNotFound
	}

	seen := make(map[idgen.ID]struct{}, len(rawIDs))
	ids := make([]idgen.ID, 0, len(rawIDs))
	for _, id := range rawIDs {
		if id == 0 {
			return RetryResult{}, fmt.Errorf("%w: zero delivery_id", ErrInvalidInput)
		}
		if _, dup := seen[id]; !dup {
			seen[id] = struct{}{}
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })

	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return RetryResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	placeholders := make([]string, len(ids))
	args := make([]any, len(ids))
	for i, id := range ids {
		placeholders[i] = "?"
		args[i] = id
	}
	query := fmt.Sprintf(`
		SELECT id, site_code, event_type, consumer_name, status, retry_count, total_attempts
		FROM br_event_deliveries
		WHERE id IN (%s) AND is_delete = 0
		ORDER BY id ASC
		FOR UPDATE`, strings.Join(placeholders, ","))
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return RetryResult{}, err
	}
	type lockedRow struct {
		id            idgen.ID
		siteCode      string
		eventType     string
		consumerName  string
		status        string
		retryCount    uint8
		totalAttempts uint32
	}
	var locked []lockedRow
	for rows.Next() {
		var r lockedRow
		if scanErr := rows.Scan(&r.id, &r.siteCode, &r.eventType, &r.consumerName, &r.status, &r.retryCount, &r.totalAttempts); scanErr != nil {
			_ = rows.Close()
			return RetryResult{}, scanErr
		}
		locked = append(locked, r)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return RetryResult{}, err
	}
	_ = rows.Close()

	if len(locked) != len(ids) {
		return RetryResult{}, ErrDeliveryNotFound
	}
	auditSite := ""
	hasAuditSite := false
	beforeSnap := make([]map[string]any, 0, len(locked))
	for _, r := range locked {
		if !canAccessSite(op, r.siteCode) {
			return RetryResult{}, ErrSiteForbidden
		}
		if !isRetryableStatus(r.status) {
			return RetryResult{}, fmt.Errorf("%w: delivery %s is %s", ErrInvalidStatus, r.id.String(), r.status)
		}
		if !hasAuditSite {
			auditSite = r.siteCode
			hasAuditSite = true
		} else if auditSite != r.siteCode {
			auditSite = "GLOBAL"
		}
		beforeSnap = append(beforeSnap, map[string]any{
			"delivery_id":    r.id.String(),
			"site_code":      r.siteCode,
			"event_type":     r.eventType,
			"consumer_name":  r.consumerName,
			"status":         r.status,
			"retry_count":    r.retryCount,
			"total_attempts": r.totalAttempts,
		})
	}

	updArgs := make([]any, 0, len(ids)+3)
	updArgs = append(updArgs, now, actor, now)
	for _, id := range ids {
		updArgs = append(updArgs, id)
	}
	updSQL := fmt.Sprintf(`
		UPDATE br_event_deliveries
		SET status = 'PENDING',
		    retry_count = 0,
		    next_retry_at = ?,
		    locked_until = NULL,
		    update_by = ?,
		    updated_at = ?
		WHERE id IN (%s) AND status IN ('DEAD_LETTER', 'RETRY_WAIT') AND is_delete = 0`,
		strings.Join(placeholders, ","))
	res, err := tx.ExecContext(ctx, updSQL, updArgs...)
	if err != nil {
		return RetryResult{}, err
	}
	aff, _ := res.RowsAffected()
	if int(aff) != len(ids) {
		return RetryResult{}, ErrInvalidStatus
	}

	if err := tx.Commit(); err != nil {
		return RetryResult{}, err
	}

	if s.bus != nil {
		s.bus.NotifyDelivery()
	}

	if s.audit != nil {
		if auditSite == "" {
			auditSite = "GLOBAL"
		}
		action := "EVENT_DELIVERY_RETRY"
		resID := ids[0].String()
		if len(ids) > 1 {
			action = "EVENT_DELIVERY_BATCH_RETRY"
			resID = fmt.Sprintf("batch:%d:%s", len(ids), ids[0].String())
		}
		idStrs := make([]string, len(ids))
		for i, id := range ids {
			idStrs[i] = id.String()
		}
		_ = s.audit.RecordAudit(ctx, op, auditSite, action, "EVENT_DELIVERY", resID, requestID,
			beforeSnap,
			map[string]any{"retried_ids": idStrs, "status": eventbus.StatusPending, "retry_count": 0},
		)
	}

	return RetryResult{RetriedIDs: ids, Count: len(ids)}, nil
}

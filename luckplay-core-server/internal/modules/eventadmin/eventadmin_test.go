package eventadmin

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/eventbus"
	"luckplay-core-server/internal/platform/idgen"
)

type spyAudit struct {
	entries []string
}

func (s *spyAudit) RecordAudit(_ context.Context, _ adminauth.Operator, siteCode, action, resourceType, resourceID, _ string, _, _ any) error {
	s.entries = append(s.entries, fmt.Sprintf("%s:%s:%s:%s", siteCode, action, resourceType, resourceID))
	return nil
}

type spyBus struct {
	notified int
}

func (b *spyBus) NotifyDelivery()               { b.notified++ }
func (b *spyBus) RegisteredConsumers() []string { return []string{"reporting_site_hourly", "reporting_pack_hourly"} }

func openLocalTestDB(t *testing.T) *sql.DB {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping MySQL eventadmin integration test")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run test against non-local DSN")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("normalize DSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := platformdb.ApplyUp(ctx, db, migDir); err != nil {
		t.Fatalf("ApplyUp failed: %v", err)
	}
	return db
}

func TestEventAdminSiteIsolationRetryGuardsAndCursorPaginationMySQL(t *testing.T) {
	db := openLocalTestDB(t)
	ctx := context.Background()
	gen, err := idgen.NewGenerator(32)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	siteA := fmt.Sprintf("EA%d", time.Now().UnixNano()%10000)
	siteB := fmt.Sprintf("EB%d", time.Now().UnixNano()%10000)
	now := time.Now().UTC().Truncate(time.Microsecond)

	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM br_event_deliveries WHERE site_code IN (?, ?)`, siteA, siteB)
		_, _ = db.Exec(`DELETE FROM br_outbox_events WHERE site_code IN (?, ?)`, siteA, siteB)
	})

	insertPair := func(site, status, bizNo string, retryCnt uint8, totalAtt uint32, payload string) (idgen.ID, idgen.ID) {
		evID, _ := gen.NextID()
		delID, _ := gen.NextID()
		if _, err := db.Exec(`
			INSERT INTO br_outbox_events (
				id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
				payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, 'BUYBACK_ORDER', ?, 'CASHOUT_PAID', ?, ?, ?, ?, 0, 'sys:test', 'sys:test', ?, ?)`,
			evID, site, evID.String(), "idem:ea:"+evID.String(), payload, now, now, now, now,
		); err != nil {
			t.Fatalf("insert outbox: %v", err)
		}
		if _, err := db.Exec(`
			INSERT INTO br_event_deliveries (
				id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
				consumer_name, status, retry_count, max_retries, total_attempts,
				next_retry_at, last_error, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, 'CASHOUT_PAID', 'BUYBACK_ORDER', ?, ?, 'reporting_site_hourly', ?, ?, 3, ?, ?, 'err', 0, 'sys:test', 'sys:test', ?, ?)`,
			delID, evID, site, evID.String(), bizNo, status, retryCnt, totalAtt, now, now, now,
		); err != nil {
			t.Fatalf("insert delivery: %v", err)
		}
		return evID, delID
	}

	_, dlqA := insertPair(siteA, eventbus.StatusDeadLetter, "CSH-A-DLQ", 3, 4, `{"order_no":"CSH-A-DLQ","dest_cipher":"secretblob","secret_key":"abc"}`)
	_, okA := insertPair(siteA, eventbus.StatusSucceeded, "CSH-A-OK", 0, 1, `{"order_no":"CSH-A-OK"}`)
	_, procA := insertPair(siteA, eventbus.StatusProcessing, "CSH-A-PROC", 1, 2, `{"order_no":"CSH-A-PROC"}`)
	_, dlqB := insertPair(siteB, eventbus.StatusDeadLetter, "CSH-B-DLQ", 3, 4, `{"order_no":"CSH-B-DLQ"}`)

	audit := &spyAudit{}
	bus := &spyBus{}
	svc := NewService(db, bus, audit, func() time.Time { return now })

	opA := adminauth.Operator{ID: 5001, Username: "ops_a", AllowedSites: []string{siteA}}

	// 1. Cross-site query & retry MUST return ErrSiteForbidden (403)
	if _, err := svc.ListDeliveries(ctx, opA, ListDeliveriesQuery{SiteCode: siteB}); !errors.Is(err, ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden on cross-site list, got %v", err)
	}
	if _, err := svc.GetDeliveryDetail(ctx, opA, dlqB); !errors.Is(err, ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden on cross-site detail, got %v", err)
	}
	if _, err := svc.RetryDelivery(ctx, opA, dlqB, "req-1"); !errors.Is(err, ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden on cross-site retry, got %v", err)
	}

	// 2. Detail payload redacts *_cipher and *secret* keys
	det, err := svc.GetDeliveryDetail(ctx, opA, dlqA)
	if err != nil {
		t.Fatalf("GetDeliveryDetail failed: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(det.PayloadJSON, &parsed); err != nil {
		t.Fatalf("unmarshal detail payload: %v", err)
	}
	if parsed["dest_cipher"] != "[REDACTED]" || parsed["secret_key"] != "[REDACTED]" {
		t.Fatalf("expected sensitive fields redacted, got %+v", parsed)
	}

	// 3. Cursor pagination with limit=2 across 3 rows in siteA must return 2 then 1 with no gaps/duplicates
	p1, err := svc.ListDeliveries(ctx, opA, ListDeliveriesQuery{SiteCode: siteA, Limit: 2})
	if err != nil {
		t.Fatalf("page 1: %v", err)
	}
	if len(p1.Items) != 2 || !p1.HasMore || p1.NextCursor == "" {
		t.Fatalf("expected page 1 len=2 hasMore=true, got len=%d hasMore=%v cursor=%q", len(p1.Items), p1.HasMore, p1.NextCursor)
	}
	if p1.Counts.DeadLetter != 1 || p1.Counts.Succeeded != 1 || p1.Counts.Processing != 1 {
		t.Fatalf("unexpected counts: %+v", p1.Counts)
	}
	cID, _ := parseID(p1.NextCursor)
	p2, err := svc.ListDeliveries(ctx, opA, ListDeliveriesQuery{SiteCode: siteA, CursorID: cID, Limit: 2})
	if err != nil {
		t.Fatalf("page 2: %v", err)
	}
	if len(p2.Items) != 1 || p2.HasMore {
		t.Fatalf("expected page 2 len=1 hasMore=false, got len=%d hasMore=%v", len(p2.Items), p2.HasMore)
	}

	// 4. Filter by business_no (0 JOIN index lookup)
	byBiz, err := svc.ListDeliveries(ctx, opA, ListDeliveriesQuery{SiteCode: siteA, BusinessNo: "CSH-A-DLQ"})
	if err != nil || len(byBiz.Items) != 1 || byBiz.Items[0].ID != dlqA {
		t.Fatalf("business_no filter failed: items=%+v err=%v", byBiz.Items, err)
	}

	// 5. Retrying SUCCEEDED or PROCESSING must fail with ErrInvalidStatus (409)
	if _, err := svc.RetryDelivery(ctx, opA, okA, "req-2"); !errors.Is(err, ErrInvalidStatus) {
		t.Fatalf("expected ErrInvalidStatus for SUCCEEDED, got %v", err)
	}
	if _, err := svc.RetryDelivery(ctx, opA, procA, "req-3"); !errors.Is(err, ErrInvalidStatus) {
		t.Fatalf("expected ErrInvalidStatus for PROCESSING, got %v", err)
	}

	// 6. Batch retry > 50 must fail with ErrBatchLimitExceed (400)
	tooMany := make([]idgen.ID, MaxBatchRetrySize+1)
	for i := range tooMany {
		tooMany[i] = idgen.ID(i + 1)
	}
	if _, err := svc.BatchRetryDeliveries(ctx, opA, tooMany, "req-4"); !errors.Is(err, ErrBatchLimitExceed) {
		t.Fatalf("expected ErrBatchLimitExceed for >50 ids, got %v", err)
	}

	// 7. Retrying DEAD_LETTER resets status=PENDING & retry_count=0, preserves total_attempts=4, notifies bus & writes audit
	res, err := svc.RetryDelivery(ctx, opA, dlqA, "req-5")
	if err != nil || res.Count != 1 {
		t.Fatalf("retry DEAD_LETTER failed: res=%+v err=%v", res, err)
	}
	var st string
	var rc uint8
	var total uint32
	if err := db.QueryRow(`SELECT status, retry_count, total_attempts FROM br_event_deliveries WHERE id = ?`, dlqA).Scan(&st, &rc, &total); err != nil {
		t.Fatalf("query retried row: %v", err)
	}
	if st != eventbus.StatusPending || rc != 0 || total != 4 {
		t.Fatalf("expected PENDING/rc=0/total=4, got %s/%d/%d", st, rc, total)
	}
	if bus.notified != 1 || len(audit.entries) != 1 {
		t.Fatalf("expected bus notified=1 and audit=1, got notified=%d audit=%d", bus.notified, len(audit.entries))
	}
}

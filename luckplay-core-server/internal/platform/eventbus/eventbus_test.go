package eventbus

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestExtractBusinessNoAndRedactPayload(t *testing.T) {
	if got := ExtractBusinessNo([]byte(`{"order_no":"CSH20261223001","attempt_no":"PAY1"}`), "999"); got != "CSH20261223001" {
		t.Fatalf("expected order_no priority, got %q", got)
	}
	if got := ExtractBusinessNo([]byte(`{"parcel_ref":"SHP20261223001"}`), "999"); got != "SHP20261223001" {
		t.Fatalf("expected parcel_ref, got %q", got)
	}
	if got := ExtractBusinessNo([]byte(`{"other":1}`), "agg-123"); got != "agg-123" {
		t.Fatalf("expected aggregate_id fallback, got %q", got)
	}

	redacted := RedactPayloadJSON([]byte(`{
		"order_no": "CSH001",
		"snowflake_num": 9007199254740993,
		"recipient_cipher": "deadbeef",
		"ciphertext": "abc",
		"verified_cert_no": "PSA-12345678",
		"phone": "+66812345678",
		"nested": {"provider_token_ref": "tok_secret", "email": "a@b.com", "safe": 42},
		"server_seed": "topsecret"
	}`))
	if !strings.Contains(string(redacted), "9007199254740993") {
		t.Fatalf("expected 64-bit integer preserved without float64 drift, got %s", string(redacted))
	}
	var parsed map[string]any
	if err := json.Unmarshal(redacted, &parsed); err != nil {
		t.Fatalf("unmarshal redacted: %v", err)
	}
	if parsed["order_no"] != "CSH001" {
		t.Fatalf("safe field altered: %+v", parsed)
	}
	for _, k := range []string{"recipient_cipher", "ciphertext", "verified_cert_no", "phone", "server_seed"} {
		if parsed[k] != "[REDACTED]" {
			t.Fatalf("sensitive field %q not redacted: %+v", k, parsed)
		}
	}
	nested := parsed["nested"].(map[string]any)
	if nested["provider_token_ref"] != "[REDACTED]" || nested["email"] != "[REDACTED]" || nested["safe"].(float64) != 42 {
		t.Fatalf("nested redaction failed: %+v", nested)
	}
	if got := TruncateUTF8("中中", 3); got != "中" {
		t.Fatalf("TruncateUTF8 exact rune boundary failed: got %q", got)
	}
	if got := TruncateUTF8("中中", 4); got != "中" {
		t.Fatalf("TruncateUTF8 mid-rune failed: got %q", got)
	}
}

func openLocalTestDB(t *testing.T) *sql.DB {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping MySQL eventbus integration test")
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
	db.SetMaxOpenConns(20)

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := platformdb.ApplyUp(ctx, db, migDir); err != nil {
		t.Fatalf("ApplyUp failed: %v", err)
	}
	return db
}

func insertOutboxRow(t *testing.T, db *sql.DB, id idgen.ID, site, aggType, aggID, evType, idem string, payload map[string]any, occurredAt time.Time, dispatchedAt *time.Time) {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	var dispArg any
	if dispatchedAt != nil {
		dispArg = dispatchedAt.UTC()
	}
	_, err = db.Exec(`
		INSERT INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'sys:test', 'sys:test', ?, ?)`,
		id, site, aggType, aggID, evType, idem, string(raw), occurredAt.UTC(), dispArg, occurredAt.UTC(), occurredAt.UTC(),
	)
	if err != nil {
		t.Fatalf("insert br_outbox_events failed: %v", err)
	}
}

func TestEventBusFanoutRetryDeadLetterZombieBackfillAndConcurrencyMySQL(t *testing.T) {
	db := openLocalTestDB(t)
	ctx := context.Background()
	gen, err := idgen.NewGenerator(31)
	if err != nil {
		t.Fatalf("new idgen: %v", err)
	}
	site := fmt.Sprintf("T%d", time.Now().UnixNano()%100000)

	// Clean any stray test data for this site after test
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM sys_risk_alerts WHERE site_code = ?`, site)
		_, _ = db.Exec(`DELETE FROM br_event_deliveries WHERE site_code = ?`, site)
		_, _ = db.Exec(`DELETE FROM br_outbox_events WHERE site_code = ?`, site)
	})

	// Mutable clock for deterministic backoff & zombie verification
	nowMu := sync.Mutex{}
	fakeNow := time.Date(2026, 12, 23, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time {
		nowMu.Lock()
		defer nowMu.Unlock()
		return fakeNow
	}
	advance := func(d time.Duration) {
		nowMu.Lock()
		fakeNow = fakeNow.Add(d)
		nowMu.Unlock()
	}

	cfg := DefaultConfig()
	cfg.Clock = clock
	bus := NewBus(db, gen, cfg)

	// 1. Dual consumers on same event: consumer_ok succeeds once; consumer_fail always fails -> 1 + 3 retries -> DEAD_LETTER + alert
	var okRuns atomic.Int64
	var failRuns atomic.Int64
	if err := bus.RegisterConsumer("test_ok_"+site, []string{"PACK_DRAWN"}, func(_ context.Context, _ Event) error {
		okRuns.Add(1)
		return nil
	}); err != nil {
		t.Fatalf("register ok: %v", err)
	}
	if err := bus.RegisterConsumer("test_fail_"+site, []string{"PACK_DRAWN"}, func(_ context.Context, _ Event) error {
		failRuns.Add(1)
		return errors.New("simulated downstream timeout")
	}); err != nil {
		t.Fatalf("register fail: %v", err)
	}

	ev1ID, _ := gen.NextID()
	insertOutboxRow(t, db, ev1ID, site, "PACK_DRAW", ev1ID.String(), "PACK_DRAWN", "idem:s61:"+ev1ID.String(),
		map[string]any{"order_no": "DRW-TEST-001"}, clock(), nil)

	fanned, err := bus.FanoutOnce(ctx)
	if err != nil || fanned < 1 {
		t.Fatalf("FanoutOnce expected >=1, got %d err=%v", fanned, err)
	}

	// Verify business_no extracted cleanly
	var bizNo string
	if err := db.QueryRow(`SELECT business_no FROM br_event_deliveries WHERE event_id = ? AND consumer_name = ?`, ev1ID, "test_ok_"+site).Scan(&bizNo); err != nil || bizNo != "DRW-TEST-001" {
		t.Fatalf("expected business_no=DRW-TEST-001, got %q err=%v", bizNo, err)
	}

	// Initial run (attempt 1): ok -> SUCCEEDED, fail -> RETRY_WAIT (retry_count=1, next=+10s)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("attempt 1 failed: %v", err)
	}
	if okRuns.Load() != 1 || failRuns.Load() != 1 {
		t.Fatalf("expected ok=1 fail=1 after attempt 1, got ok=%d fail=%d", okRuns.Load(), failRuns.Load())
	}

	// Advance 5s (< 10s): fail consumer must NOT be claimed yet
	advance(5 * time.Second)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("early poll failed: %v", err)
	}
	if failRuns.Load() != 1 {
		t.Fatalf("expected backoff to hold retry until 10s, got failRuns=%d", failRuns.Load())
	}

	// Retry 1 (+10s -> total +15s): fail -> RETRY_WAIT (retry_count=2, next=+1m)
	advance(6 * time.Second)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("retry 1 failed: %v", err)
	}
	// Retry 2 (+1m): fail -> RETRY_WAIT (retry_count=3, next=+5m)
	advance(61 * time.Second)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("retry 2 failed: %v", err)
	}
	// Retry 3 (+5m): fail -> DEAD_LETTER + sys_risk_alerts!
	advance(301 * time.Second)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("retry 3 failed: %v", err)
	}

	// ok consumer must NEVER have been re-run
	if okRuns.Load() != 1 || failRuns.Load() != 4 {
		t.Fatalf("expected ok=1 fail=4 (1 initial + 3 retries), got ok=%d fail=%d", okRuns.Load(), failRuns.Load())
	}

	var st string
	var rc, maxR uint8
	var totalAtt uint32
	if err := db.QueryRow(`SELECT status, retry_count, max_retries, total_attempts FROM br_event_deliveries WHERE event_id = ? AND consumer_name = ?`,
		ev1ID, "test_fail_"+site).Scan(&st, &rc, &maxR, &totalAtt); err != nil {
		t.Fatalf("query dead letter row: %v", err)
	}
	if st != StatusDeadLetter || rc != 3 || maxR != 3 || totalAtt != 4 {
		t.Fatalf("unexpected dead letter state: status=%s rc=%d max=%d total=%d", st, rc, maxR, totalAtt)
	}

	var alertCnt int
	if err := db.QueryRow(`SELECT COUNT(1) FROM sys_risk_alerts WHERE site_code = ? AND category = ? AND severity = 'WARN'`, site, AlertCategoryEventDeadLetter).Scan(&alertCnt); err != nil || alertCnt != 1 {
		t.Fatalf("expected 1 EVENT_DEAD_LETTER WARN alert, got %d err=%v", alertCnt, err)
	}

	// Extra poll must NOT re-execute DEAD_LETTER
	advance(10 * time.Minute)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("post-dlq poll failed: %v", err)
	}
	if failRuns.Load() != 4 {
		t.Fatalf("DEAD_LETTER must not auto-retry, got failRuns=%d", failRuns.Load())
	}

	// 2. Zombie lock recovery: insert a PROCESSING row with expired locked_until -> recovered to RETRY_WAIT
	evZombieID, _ := gen.NextID()
	dispNow := clock()
	insertOutboxRow(t, db, evZombieID, site, "PACK_DRAW", evZombieID.String(), "PACK_DRAWN", "idem:zombie:"+evZombieID.String(),
		map[string]any{"order_no": "DRW-ZOMBIE"}, clock(), &dispNow)
	zombieDelID, _ := gen.NextID()
	expiredLease := clock().Add(-2 * time.Minute)
	if _, err := db.Exec(`
		INSERT INTO br_event_deliveries (
			id, event_id, site_code, event_type, aggregate_type, aggregate_id, business_no,
			consumer_name, status, retry_count, max_retries, total_attempts,
			next_retry_at, locked_until, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, 'PACK_DRAWN', 'PACK_DRAW', ?, 'DRW-ZOMBIE', ?, 'PROCESSING', 0, 3, 1, ?, ?, 0, 'sys:test', 'sys:test', ?, ?)`,
		zombieDelID, evZombieID, site, evZombieID.String(), "test_ok_"+site, clock(), expiredLease, clock(), clock(),
	); err != nil {
		t.Fatalf("insert zombie row: %v", err)
	}
	recovered, err := bus.RecoverZombiesOnce(ctx)
	if err != nil || recovered != 1 {
		t.Fatalf("expected 1 zombie recovered, got %d err=%v", recovered, err)
	}
	var zStatus string
	var zRC uint8
	if err := db.QueryRow(`SELECT status, retry_count FROM br_event_deliveries WHERE id = ?`, zombieDelID).Scan(&zStatus, &zRC); err != nil {
		t.Fatalf("query recovered zombie: %v", err)
	}
	if zStatus != StatusRetryWait || zRC != 1 {
		t.Fatalf("expected zombie -> RETRY_WAIT with retry_count=1, got %s rc=%d", zStatus, zRC)
	}
	advance(15 * time.Second)
	if _, err := bus.ProcessBatchOnce(ctx); err != nil {
		t.Fatalf("process recovered zombie: %v", err)
	}
	if okRuns.Load() != 2 {
		t.Fatalf("expected okRuns=2 after zombie recovery, got %d", okRuns.Load())
	}

	// 3. BackfillConsumer idempotency: backfill new consumer on already-dispatched historical events twice -> exact count, 0 duplicates
	newConsumer := "test_backfill_" + site
	bf1, err := bus.BackfillConsumer(ctx, newConsumer, []string{"PACK_DRAWN"}, clock().Add(-24*time.Hour), clock().Add(24*time.Hour))
	if err != nil || bf1 < 2 {
		t.Fatalf("expected backfill >=2 rows, got %d err=%v", bf1, err)
	}
	bf2, err := bus.BackfillConsumer(ctx, newConsumer, []string{"PACK_DRAWN"}, clock().Add(-24*time.Hour), clock().Add(24*time.Hour))
	if err != nil || bf2 != 0 {
		t.Fatalf("second identical BackfillConsumer must insert 0 rows, got %d err=%v", bf2, err)
	}
	// Clean backfilled pending rows before concurrency stress test
	_, _ = db.Exec(`DELETE FROM br_event_deliveries WHERE consumer_name = ?`, newConsumer)

	// 4. 5 concurrent workers competing over 50 pending deliveries (SKIP LOCKED: each executed exactly once!)
	const totalConcurrent = 50
	var execCounts sync.Map
	concConsumer := "test_conc_" + site
	if err := bus.RegisterConsumer(concConsumer, []string{"TOPUP_SETTLED"}, func(_ context.Context, ev Event) error {
		val, _ := execCounts.LoadOrStore(ev.ID, new(atomic.Int64))
		val.(*atomic.Int64).Add(1)
		time.Sleep(2 * time.Millisecond)
		return nil
	}); err != nil {
		t.Fatalf("register conc consumer: %v", err)
	}

	concEventIDs := make([]idgen.ID, 0, totalConcurrent)
	for i := 0; i < totalConcurrent; i++ {
		eid, _ := gen.NextID()
		concEventIDs = append(concEventIDs, eid)
		insertOutboxRow(t, db, eid, site, "PAYMENT_ATTEMPT", eid.String(), "TOPUP_SETTLED",
			fmt.Sprintf("idem:conc:%s:%d", site, i), map[string]any{"attempt_no": fmt.Sprintf("PAY-%d", i)}, clock(), nil)
	}
	if _, err := bus.FanoutOnce(ctx); err != nil {
		t.Fatalf("fanout conc events: %v", err)
	}

	concBusCfg := cfg
	concBusCfg.ClaimBatchSize = 10
	concBus := NewBus(db, gen, concBusCfg)
	_ = concBus.RegisterConsumer(concConsumer, []string{"TOPUP_SETTLED"}, func(_ context.Context, ev Event) error {
		val, _ := execCounts.LoadOrStore(ev.ID, new(atomic.Int64))
		val.(*atomic.Int64).Add(1)
		time.Sleep(2 * time.Millisecond)
		return nil
	})

	var wg sync.WaitGroup
	for w := 0; w < 5; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				n, pErr := concBus.ProcessBatchOnce(ctx)
				if pErr != nil {
					t.Errorf("concurrent ProcessBatchOnce err: %v", pErr)
					return
				}
				if n == 0 {
					return
				}
			}
		}()
	}
	wg.Wait()

	for _, eid := range concEventIDs {
		v, ok := execCounts.Load(eid)
		if !ok {
			t.Fatalf("concurrent event %s was never executed", eid.String())
		}
		if got := v.(*atomic.Int64).Load(); got != 1 {
			t.Fatalf("concurrent event %s executed %d times (expected exactly 1)", eid.String(), got)
		}
	}
}

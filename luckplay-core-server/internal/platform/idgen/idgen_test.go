package idgen

import (
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestIDJSONStringSerializationAndSQLScan(t *testing.T) {
	// Exceeds JS Number.MAX_SAFE_INTEGER (9007199254740991)
	bigID := ID(1870745238912345601)

	type dto struct {
		ID ID `json:"id"`
	}
	raw, err := json.Marshal(dto{ID: bigID})
	if err != nil {
		t.Fatalf("Marshal failed: %v", err)
	}
	if string(raw) != `{"id":"1870745238912345601"}` {
		t.Fatalf("expected JSON string encoding, got %s", string(raw))
	}

	var decoded dto
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("Unmarshal string failed: %v", err)
	}
	if decoded.ID != bigID {
		t.Fatalf("round-trip mismatch: want %d got %d", bigID, decoded.ID)
	}

	// Bare JSON number must be rejected to guarantee compile-time / protocol string discipline.
	var bare dto
	if err := json.Unmarshal([]byte(`{"id":1870745238912345601}`), &bare); !errors.Is(err, ErrInvalidID) {
		t.Fatalf("expected ErrInvalidID for bare JSON number, got %v", err)
	}

	// Zero and > math.MaxInt64 must be rejected by ParseID / Value() to prevent negative int64 wraparound.
	if _, err := ParseID("0"); !errors.Is(err, ErrInvalidID) {
		t.Fatalf("expected ErrInvalidID for 0, got %v", err)
	}
	if _, err := ParseID("9223372036854775808"); !errors.Is(err, ErrInvalidID) {
		t.Fatalf("expected ErrInvalidID for math.MaxInt64+1, got %v", err)
	}
	if _, err := ID(9223372036854775808).Value(); !errors.Is(err, ErrInvalidID) {
		t.Fatalf("expected ErrInvalidID from Value() on > math.MaxInt64, got %v", err)
	}

	// SQL Value/Scan round-trip
	val, err := bigID.Value()
	if err != nil {
		t.Fatalf("Value() failed: %v", err)
	}
	var scanned ID
	if err := scanned.Scan(val); err != nil || scanned != bigID {
		t.Fatalf("Scan(int64) failed: scanned=%d err=%v", scanned, err)
	}
	if err := scanned.Scan([]byte("1870745238912345601")); err != nil || scanned != bigID {
		t.Fatalf("Scan([]byte) failed: scanned=%d err=%v", scanned, err)
	}
	// MySQL COM_QUERY text protocol delivers root parent_id=0 as []byte("0")
	if err := scanned.Scan([]byte("0")); err != nil || scanned != 0 {
		t.Fatalf("Scan([]byte(\"0\")) must succeed yielding ID(0), got scanned=%d err=%v", scanned, err)
	}
	if err := scanned.Scan("0"); err != nil || scanned != 0 {
		t.Fatalf("Scan(\"0\") must succeed yielding ID(0), got scanned=%d err=%v", scanned, err)
	}
	if err := scanned.Scan(uint64(9223372036854775808)); !errors.Is(err, ErrInvalidID) {
		t.Fatalf("expected ErrInvalidID for uint64 > math.MaxInt64, got %v", err)
	}
	if err := scanned.Scan([]byte("9223372036854775808")); !errors.Is(err, ErrInvalidID) {
		t.Fatalf("expected ErrInvalidID for []byte > math.MaxInt64, got %v", err)
	}
}

func TestGeneratorUniquenessAndClockRollbackProtection(t *testing.T) {
	if _, err := NewGenerator(-1); !errors.Is(err, ErrInvalidNodeID) {
		t.Fatalf("expected ErrInvalidNodeID for -1, got %v", err)
	}
	if _, err := NewGenerator(1024); !errors.Is(err, ErrInvalidNodeID) {
		t.Fatalf("expected ErrInvalidNodeID for 1024, got %v", err)
	}

	gen, err := NewGenerator(7)
	if err != nil {
		t.Fatalf("NewGenerator failed: %v", err)
	}

	// Concurrent uniqueness across goroutines
	const workers = 8
	const perWorker = 500
	var mu sync.Mutex
	seen := make(map[ID]bool, workers*perWorker)
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < perWorker; i++ {
				id, err := gen.NextID()
				if err != nil {
					t.Errorf("NextID failed: %v", err)
					return
				}
				mu.Lock()
				if seen[id] {
					t.Errorf("duplicate snowflake ID generated: %s", id)
				}
				seen[id] = true
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if len(seen) != workers*perWorker {
		t.Fatalf("expected %d unique IDs, got %d", workers*perWorker, len(seen))
	}

	// Severe clock rollback (> 50ms) must fail closed
	fakeClock := EpochMs + 10000
	g2, _ := NewGenerator(2)
	g2.nowMs = func() int64 { return fakeClock }
	g2.sleep = func(time.Duration) {}
	if _, err := g2.NextID(); err != nil {
		t.Fatalf("initial NextID failed: %v", err)
	}
	fakeClock -= 60 // 60ms rollback > 50ms threshold
	if _, err := g2.NextID(); !errors.Is(err, ErrClockRollback) {
		t.Fatalf("expected ErrClockRollback for 60ms rollback, got %v", err)
	}

	// Minor clock rollback (<= 50ms) recovers when clock catches up
	fakeClock = EpochMs + 10000 - 10 // 10ms behind lastMs
	g2.sleep = func(time.Duration) { fakeClock += 5 }
	if _, err := g2.NextID(); err != nil {
		t.Fatalf("expected minor 10ms rollback to recover, got %v", err)
	}
}

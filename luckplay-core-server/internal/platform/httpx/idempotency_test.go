package httpx

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAdminIdempotencyMiddleware_DeduplicatesAndBlocksInFlight(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	store := NewIdempotencyStore(clock, 30*time.Second)

	var calls int32
	gate := make(chan struct{})
	started := make(chan struct{}, 1)

	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&calls, 1)
		select {
		case started <- struct{}{}:
		default:
		}
		<-gate
		WriteOK(w, r, map[string]any{"call": n})
	})
	h := Middleware(clock)(store.Middleware(inner))

	// 1) Fire two concurrent requests with identical Idempotency-Key -> second MUST get 409 DUPLICATE_REQUEST_IN_PROGRESS
	var wg sync.WaitGroup
	wg.Add(1)
	rec1 := httptest.NewRecorder()
	go func() {
		defer wg.Done()
		req1 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/sites/TH/policies/TOPUP", bytes.NewBufferString(`{"enabled":true}`))
		req1.Header.Set("Idempotency-Key", "idem-1")
		req1.Header.Set("Cookie", "lp_admin=tokA")
		h.ServeHTTP(rec1, req1)
	}()

	<-started
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/sites/TH/policies/TOPUP", bytes.NewBufferString(`{"enabled":true}`))
	req2.Header.Set("Idempotency-Key", "idem-1")
	req2.Header.Set("Cookie", "lp_admin=tokA")
	h.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusConflict {
		t.Fatalf("expected 409 for in-flight duplicate, got %d body=%s", rec2.Code, rec2.Body.String())
	}

	close(gate)
	wg.Wait()
	if rec1.Code != http.StatusOK {
		t.Fatalf("expected 200 for first request, got %d", rec1.Code)
	}
	if atomic.LoadInt32(&calls) != 1 {
		t.Fatalf("expected handler called once, got %d", calls)
	}

	// 2) Replay after completion with same body -> exact cached replay without invoking handler again
	rec3 := httptest.NewRecorder()
	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/sites/TH/policies/TOPUP", bytes.NewBufferString(`{"enabled":true}`))
	req3.Header.Set("Idempotency-Key", "idem-1")
	req3.Header.Set("Cookie", "lp_admin=tokA")
	h.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusOK || rec3.Header().Get(HeaderIdempotencyReplayed) != "true" {
		t.Fatalf("expected replayed 200, got code=%d replayed=%q", rec3.Code, rec3.Header().Get(HeaderIdempotencyReplayed))
	}
	if atomic.LoadInt32(&calls) != 1 {
		t.Fatalf("expected handler still called once after replay, got %d", calls)
	}

	// 3) Same key with different payload -> 409 IDEMPOTENCY_CONFLICT
	rec4 := httptest.NewRecorder()
	req4 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/sites/TH/policies/TOPUP", bytes.NewBufferString(`{"enabled":false}`))
	req4.Header.Set("Idempotency-Key", "idem-1")
	req4.Header.Set("Cookie", "lp_admin=tokA")
	h.ServeHTTP(rec4, req4)
	if rec4.Code != http.StatusConflict {
		t.Fatalf("expected 409 for payload mismatch, got %d", rec4.Code)
	}

	// 4) After TTL expiry -> executes cleanly again
	now = now.Add(31 * time.Second)
	rec5 := httptest.NewRecorder()
	req5 := httptest.NewRequest(http.MethodPost, "/api/v1/admin/sites/TH/policies/TOPUP", bytes.NewBufferString(`{"enabled":true}`))
	req5.Header.Set("Idempotency-Key", "idem-1")
	req5.Header.Set("Cookie", "lp_admin=tokA")
	h.ServeHTTP(rec5, req5)
	if rec5.Code != http.StatusOK || atomic.LoadInt32(&calls) != 2 {
		t.Fatalf("expected handler called 2nd time after TTL, code=%d calls=%d", rec5.Code, calls)
	}
}

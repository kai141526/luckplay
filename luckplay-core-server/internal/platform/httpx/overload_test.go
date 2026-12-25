package httpx

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type stubDBStats struct {
	mu    sync.Mutex
	stats sql.DBStats
}

func (s *stubDBStats) Stats() sql.DBStats {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.stats
}

func (s *stubDBStats) Set(st sql.DBStats) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stats = st
}

func TestOverloadGuard_InFlightCapAndExemptions(t *testing.T) {
	gate := make(chan struct{})
	entered := make(chan struct{}, 2)

	guard := NewOverloadGuard(OverloadConfig{
		Name:               "test-inflight",
		MaxInFlight:        2,
		ExemptPathPrefixes: []string{"/healthz"},
	})

	h := Middleware(nil)(guard.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			WriteOK(w, r, map[string]string{"status": "ok"})
			return
		}
		entered <- struct{}{}
		<-gate
		WriteOK(w, r, map[string]string{"ok": "1"})
	})))

	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil)
			h.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Errorf("expected 200 for in-capacity request, got %d", rec.Code)
			}
		}()
	}

	<-entered
	<-entered

	// 3rd concurrent request MUST be shed immediately with 503 SERVICE_OVERLOADED
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil))
	if rec3.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when inflight > MaxInFlight, got %d", rec3.Code)
	}
	var env Envelope
	_ = json.Unmarshal(rec3.Body.Bytes(), &env)
	if env.Code != "SERVICE_OVERLOADED" {
		t.Fatalf("expected SERVICE_OVERLOADED, got %q", env.Code)
	}

	// /healthz MUST remain exempt even at full capacity
	recH := httptest.NewRecorder()
	h.ServeHTTP(recH, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if recH.Code != http.StatusOK {
		t.Fatalf("expected /healthz to bypass overload shed, got %d", recH.Code)
	}

	close(gate)
	wg.Wait()

	snap := guard.Snapshot()
	if snap.ShedInFlightTotal != 1 || snap.InFlight != 0 {
		t.Fatalf("unexpected snapshot after drain: %+v", snap)
	}
}

func TestOverloadGuard_DBPoolAndMemoryBreakersRecover(t *testing.T) {
	now := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }

	dbStub := &stubDBStats{}
	dbStub.Set(sql.DBStats{MaxOpenConnections: 50, OpenConnections: 50, InUse: 48, WaitCount: 3})

	var fakeHeap atomic.Uint64
	fakeHeap.Store(50 * 1024 * 1024)

	guard := NewOverloadGuard(OverloadConfig{
		Name:          "test-breakers",
		MaxInFlight:   50,
		DB:            dbStub,
		DBPoolTripPct: 90,
		DBPoolResetPct: 75,
		DBCooldown:    2 * time.Second,
		MemTripBytes:  400 * 1024 * 1024,
		MemResetBytes: 320 * 1024 * 1024,
		SampleEvery:   100 * time.Millisecond,
		Clock:         clock,
		MemAllocFn:    func() uint64 { return fakeHeap.Load() },
	})

	h := Middleware(clock)(guard.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		WriteOK(w, r, map[string]string{"ok": "1"})
	})))

	// 1) DB pool saturated (48/50 = 96%, WaitCount > 0) -> trips DB_POOL_CIRCUIT_OPEN
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on DB saturation, got %d", rec.Code)
	}
	var env Envelope
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if env.Code != "DB_POOL_CIRCUIT_OPEN" {
		t.Fatalf("expected DB_POOL_CIRCUIT_OPEN, got %q", env.Code)
	}

	// 2) Advance clock past cooldown & drop DB usage to 20/50 -> auto-recovers
	now = now.Add(3 * time.Second)
	dbStub.Set(sql.DBStats{MaxOpenConnections: 50, OpenConnections: 25, InUse: 20, WaitCount: 3})
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil))
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 after DB pool recovers, got %d", rec2.Code)
	}

	// 3) Spike heap above 400MB -> trips MEMORY_CIRCUIT_OPEN
	now = now.Add(1 * time.Second)
	fakeHeap.Store(420 * 1024 * 1024)
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil))
	if rec3.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on memory spike, got %d", rec3.Code)
	}
	_ = json.Unmarshal(rec3.Body.Bytes(), &env)
	if env.Code != "MEMORY_CIRCUIT_OPEN" {
		t.Fatalf("expected MEMORY_CIRCUIT_OPEN, got %q", env.Code)
	}

	// 4) Drop heap below reset watermark (320MB) -> auto-recovers
	now = now.Add(1 * time.Second)
	fakeHeap.Store(280 * 1024 * 1024)
	rec4 := httptest.NewRecorder()
	h.ServeHTTP(rec4, httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil))
	if rec4.Code != http.StatusOK {
		t.Fatalf("expected 200 after heap drops below reset watermark, got %d", rec4.Code)
	}
}

func TestOverloadGuard_PerIPRateLimit(t *testing.T) {
	now := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }

	guard := NewOverloadGuard(OverloadConfig{
		Name:         "test-ip-rl",
		MaxInFlight:  50,
		IPRatePerSec: 2,
		IPBurst:      3,
		Clock:        clock,
	})

	h := Middleware(clock)(guard.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		WriteOK(w, r, map[string]string{"ok": "1"})
	})))

	for i := 0; i < 3; i++ {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil)
		req.RemoteAddr = "10.0.0.9:12345"
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("burst req %d expected 200, got %d", i+1, rec.Code)
		}
	}

	// 4th instant request from same IP -> 429 RATE_LIMIT_EXCEEDED
	rec4 := httptest.NewRecorder()
	req4 := httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil)
	req4.RemoteAddr = "10.0.0.9:12345"
	h.ServeHTTP(rec4, req4)
	if rec4.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after burst exhausted, got %d", rec4.Code)
	}

	// Different IP still allowed
	recOther := httptest.NewRecorder()
	reqOther := httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil)
	reqOther.RemoteAddr = "10.0.0.10:12345"
	h.ServeHTTP(recOther, reqOther)
	if recOther.Code != http.StatusOK {
		t.Fatalf("expected 200 for separate IP, got %d", recOther.Code)
	}
}

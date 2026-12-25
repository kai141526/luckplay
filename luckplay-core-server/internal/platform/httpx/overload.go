package httpx

import (
	"database/sql"
	"net"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// DBStatsProvider abstracts (*sql.DB).Stats() so OverloadGuard can be unit-tested without a live MySQL instance.
type DBStatsProvider interface {
	Stats() sql.DBStats
}

// OverloadConfig configures the 4-layer self-protection circuit breaker guarding Zone 2 (:9999 & :9443)
// against database connection pool exhaustion, heap OOM, goroutine pile-ups, and single-IP floods.
type OverloadConfig struct {
	Name string

	// Layer 1: Hard in-flight concurrency cap. Requests above this threshold immediately receive 503.
	MaxInFlight int64

	// Layer 2: MySQL connection pool saturation breaker.
	// Trips when InUse*100/MaxOpen >= DBPoolTripPct AND (WaitCount climbed or InUse >= MaxOpen).
	DB            DBStatsProvider
	DBPoolTripPct int           // Default 90 (%)
	DBPoolResetPct int          // Default 75 (%)
	DBCooldown    time.Duration // Default 2s

	// Layer 3: Go heap memory high-watermark breaker (paired with debug.SetMemoryLimit).
	// Trips when HeapAlloc >= MemTripBytes; recovers once HeapAlloc <= MemResetBytes.
	MemSoftLimitBytes uint64 // Informational soft limit (e.g. 512MB)
	MemTripBytes      uint64 // 0 disables memory breaker
	MemResetBytes     uint64 // Hysteresis recovery threshold (defaults to 85% of MemTripBytes)

	// Layer 4: Bounded per-IP token-bucket rate limiter (0 disables IP rate limit).
	IPRatePerSec float64
	IPBurst      float64
	MaxTrackedIPs int // Hard cap on IP table size so spoofed IPs can never OOM memory (default 10000)

	// ExemptPathPrefixes bypass overload shedding (e.g. /healthz, /admin/healthz).
	ExemptPathPrefixes []string

	// Optional test hooks for deterministic clock and memory sampling.
	Clock       ClockFunc
	MemAllocFn  func() uint64
	SampleEvery time.Duration // Default 200ms
}

// OverloadSnapshot captures real-time protection metrics for ops diagnostics & stress test reporting.
type OverloadSnapshot struct {
	Name              string  `json:"name"`
	InFlight          int64   `json:"in_flight"`
	MaxInFlight       int64   `json:"max_in_flight"`
	PeakInFlight      int64   `json:"peak_in_flight"`
	DBCircuitOpen     bool    `json:"db_circuit_open"`
	DBMaxOpen         int     `json:"db_max_open"`
	DBOpen            int     `json:"db_open"`
	DBInUse           int     `json:"db_in_use"`
	DBIdle            int     `json:"db_idle"`
	DBWaitCount       int64   `json:"db_wait_count"`
	DBWaitDurationMs  int64   `json:"db_wait_duration_ms"`
	MemCircuitOpen    bool    `json:"mem_circuit_open"`
	HeapAllocBytes    uint64  `json:"heap_alloc_bytes"`
	HeapAllocMB       float64 `json:"heap_alloc_mb"`
	MemSoftLimitMB    float64 `json:"mem_soft_limit_mb"`
	MemTripMB         float64 `json:"mem_trip_mb"`
	Goroutines        int     `json:"goroutines"`
	NumGC             uint32  `json:"num_gc"`
	IPRatePerSec      float64 `json:"ip_rate_per_sec"`
	IPBurst           float64 `json:"ip_burst"`
	TrackedIPs        int     `json:"tracked_ips"`
	TotalRequests     int64   `json:"total_requests"`
	ShedInFlightTotal int64   `json:"shed_in_flight_total"`
	ShedDBPoolTotal   int64   `json:"shed_db_pool_total"`
	ShedMemoryTotal   int64   `json:"shed_memory_total"`
	ShedRateLimitTotal int64  `json:"shed_rate_limit_total"`
}

type ipBucket struct {
	tokens   float64
	lastNano int64
}

// OverloadGuard provides lock-free hot-path concurrency limiting plus periodically sampled
// DB-pool and heap-memory circuit breakers and bounded per-IP token-bucket rate limiting.
type OverloadGuard struct {
	cfg OverloadConfig

	inFlight     atomic.Int64
	peakInFlight atomic.Int64
	totalReqs    atomic.Int64
	shedInFlight atomic.Int64
	shedDBPool   atomic.Int64
	shedMemory   atomic.Int64
	shedRate     atomic.Int64

	dbCircuitOpen  atomic.Bool
	memCircuitOpen atomic.Bool

	sampleMu         sync.Mutex
	lastSampleAt     time.Time
	lastDBStats      sql.DBStats
	prevWaitCount    int64
	dbTripUntil      time.Time
	lastHeapAlloc    uint64
	lastGCHintAt     time.Time

	ipMu      sync.Mutex
	ipBuckets map[string]*ipBucket
	lastSweep time.Time
}

func NewOverloadGuard(cfg OverloadConfig) *OverloadGuard {
	if cfg.Clock == nil {
		cfg.Clock = func() time.Time { return time.Now().UTC() }
	}
	if cfg.DBPoolTripPct <= 0 || cfg.DBPoolTripPct > 100 {
		cfg.DBPoolTripPct = 90
	}
	if cfg.DBPoolResetPct <= 0 || cfg.DBPoolResetPct >= cfg.DBPoolTripPct {
		cfg.DBPoolResetPct = cfg.DBPoolTripPct - 15
		if cfg.DBPoolResetPct < 50 {
			cfg.DBPoolResetPct = 50
		}
	}
	if cfg.DBCooldown <= 0 {
		cfg.DBCooldown = 2 * time.Second
	}
	if cfg.MemTripBytes > 0 && (cfg.MemResetBytes == 0 || cfg.MemResetBytes >= cfg.MemTripBytes) {
		cfg.MemResetBytes = (cfg.MemTripBytes * 85) / 100
	}
	if cfg.MaxTrackedIPs <= 0 {
		cfg.MaxTrackedIPs = 10000
	}
	if cfg.SampleEvery <= 0 {
		cfg.SampleEvery = 200 * time.Millisecond
	}
	if cfg.MemAllocFn == nil {
		cfg.MemAllocFn = func() uint64 {
			var ms runtime.MemStats
			runtime.ReadMemStats(&ms)
			return ms.HeapAlloc
		}
	}
	return &OverloadGuard{
		cfg:       cfg,
		ipBuckets: make(map[string]*ipBucket, 256),
		lastSweep: cfg.Clock(),
	}
}

func (g *OverloadGuard) isExempt(path string) bool {
	for _, p := range g.cfg.ExemptPathPrefixes {
		if p != "" && strings.HasPrefix(path, p) {
			return true
		}
	}
	return false
}

// refreshSampleIfDue updates cached DB pool & memory watermark states at most once per SampleEvery.
func (g *OverloadGuard) refreshSampleIfDue(force bool) {
	now := g.cfg.Clock()
	g.sampleMu.Lock()
	defer g.sampleMu.Unlock()

	if !force && !g.lastSampleAt.IsZero() && now.Sub(g.lastSampleAt) < g.cfg.SampleEvery {
		return
	}
	g.lastSampleAt = now

	// 1. Sample DB connection pool saturation
	if g.cfg.DB != nil {
		st := g.cfg.DB.Stats()
		g.lastDBStats = st
		waitDelta := st.WaitCount - g.prevWaitCount
		g.prevWaitCount = st.WaitCount

		if st.MaxOpenConnections > 0 {
			utilPct := (st.InUse * 100) / st.MaxOpenConnections
			if utilPct >= g.cfg.DBPoolTripPct && (waitDelta > 0 || st.InUse >= st.MaxOpenConnections) {
				g.dbTripUntil = now.Add(g.cfg.DBCooldown)
				g.dbCircuitOpen.Store(true)
			} else if g.dbCircuitOpen.Load() {
				if !now.Before(g.dbTripUntil) && utilPct <= g.cfg.DBPoolResetPct {
					g.dbCircuitOpen.Store(false)
				}
			}
		}
	}

	// 2. Sample heap memory high watermark
	if g.cfg.MemTripBytes > 0 {
		alloc := g.cfg.MemAllocFn()
		g.lastHeapAlloc = alloc
		if alloc >= g.cfg.MemTripBytes {
			g.memCircuitOpen.Store(true)
			if now.Sub(g.lastGCHintAt) >= 5*time.Second {
				g.lastGCHintAt = now
				go runtime.GC()
			}
		} else if g.memCircuitOpen.Load() && alloc <= g.cfg.MemResetBytes {
			g.memCircuitOpen.Store(false)
		}
	}
}

func clientIPKey(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		parts := strings.Split(xff, ",")
		if ip := strings.TrimSpace(parts[0]); ip != "" {
			return ip
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

func (g *OverloadGuard) allowIP(ip string) bool {
	if g.cfg.IPRatePerSec <= 0 || g.cfg.IPBurst <= 0 {
		return true
	}
	if ip == "" {
		ip = "unknown"
	}
	now := g.cfg.Clock()
	nowNano := now.UnixNano()

	g.ipMu.Lock()
	defer g.ipMu.Unlock()

	// Periodically evict stale entries to keep memory strictly bounded.
	if len(g.ipBuckets) >= g.cfg.MaxTrackedIPs || now.Sub(g.lastSweep) >= 60*time.Second {
		cutoff := now.Add(-2 * time.Minute).UnixNano()
		for k, b := range g.ipBuckets {
			if b.lastNano < cutoff {
				delete(g.ipBuckets, k)
			}
		}
		g.lastSweep = now
		// Hard bound fallback if under massive distributed spoof flood
		if len(g.ipBuckets) >= g.cfg.MaxTrackedIPs {
			for k := range g.ipBuckets {
				delete(g.ipBuckets, k)
				if len(g.ipBuckets) < (g.cfg.MaxTrackedIPs*3)/4 {
					break
				}
			}
		}
	}

	b, ok := g.ipBuckets[ip]
	if !ok {
		g.ipBuckets[ip] = &ipBucket{
			tokens:   g.cfg.IPBurst - 1,
			lastNano: nowNano,
		}
		return true
	}

	elapsedSec := float64(nowNano-b.lastNano) / float64(time.Second)
	if elapsedSec > 0 {
		b.tokens += elapsedSec * g.cfg.IPRatePerSec
		if b.tokens > g.cfg.IPBurst {
			b.tokens = g.cfg.IPBurst
		}
		b.lastNano = nowNano
	}
	if b.tokens < 1.0 {
		return false
	}
	b.tokens -= 1.0
	return true
}

func (g *OverloadGuard) recordPeak(cur int64) {
	for {
		prev := g.peakInFlight.Load()
		if cur <= prev {
			return
		}
		if g.peakInFlight.CompareAndSwap(prev, cur) {
			return
		}
	}
}

// Middleware wraps an http.Handler with all 4 overload protection layers.
func (g *OverloadGuard) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		g.totalReqs.Add(1)
		if g.isExempt(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}

		// Layer 4: Per-IP token bucket (cheapest rejection for abusive single-IP flood)
		if !g.allowIP(clientIPKey(r)) {
			g.shedRate.Add(1)
			w.Header().Set("Retry-After", "1")
			WriteError(w, r, http.StatusTooManyRequests, "RATE_LIMIT_EXCEEDED", "too many requests from this IP, please retry shortly")
			return
		}

		// Sample DB & memory health (at most once per 200ms)
		g.refreshSampleIfDue(false)

		// Layer 3: Heap memory circuit breaker
		if g.memCircuitOpen.Load() {
			g.shedMemory.Add(1)
			w.Header().Set("Retry-After", "3")
			WriteError(w, r, http.StatusServiceUnavailable, "MEMORY_CIRCUIT_OPEN", "service temporarily shedding load due to memory pressure")
			return
		}

		// Layer 2: DB connection pool saturation circuit breaker
		if g.dbCircuitOpen.Load() {
			g.shedDBPool.Add(1)
			w.Header().Set("Retry-After", "2")
			WriteError(w, r, http.StatusServiceUnavailable, "DB_POOL_CIRCUIT_OPEN", "service temporarily shedding load to protect database pool")
			return
		}

		// Layer 1: Hard in-flight concurrency cap
		cur := g.inFlight.Add(1)
		defer g.inFlight.Add(-1)
		if g.cfg.MaxInFlight > 0 && cur > g.cfg.MaxInFlight {
			g.shedInFlight.Add(1)
			w.Header().Set("Retry-After", "1")
			WriteError(w, r, http.StatusServiceUnavailable, "SERVICE_OVERLOADED", "server at concurrency capacity, please retry shortly")
			return
		}
		g.recordPeak(cur)

		next.ServeHTTP(w, r)
	})
}

// Snapshot returns a live diagnostic view of all overload guards, DB pool metrics, and heap state.
func (g *OverloadGuard) Snapshot() OverloadSnapshot {
	g.refreshSampleIfDue(true)

	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)

	g.sampleMu.Lock()
	dbSt := g.lastDBStats
	alloc := g.lastHeapAlloc
	if alloc == 0 {
		alloc = ms.HeapAlloc
	}
	g.sampleMu.Unlock()

	g.ipMu.Lock()
	trackedIPs := len(g.ipBuckets)
	g.ipMu.Unlock()

	return OverloadSnapshot{
		Name:               g.cfg.Name,
		InFlight:           g.inFlight.Load(),
		MaxInFlight:        g.cfg.MaxInFlight,
		PeakInFlight:       g.peakInFlight.Load(),
		DBCircuitOpen:      g.dbCircuitOpen.Load(),
		DBMaxOpen:          dbSt.MaxOpenConnections,
		DBOpen:             dbSt.OpenConnections,
		DBInUse:            dbSt.InUse,
		DBIdle:             dbSt.Idle,
		DBWaitCount:        dbSt.WaitCount,
		DBWaitDurationMs:   dbSt.WaitDuration.Milliseconds(),
		MemCircuitOpen:     g.memCircuitOpen.Load(),
		HeapAllocBytes:     alloc,
		HeapAllocMB:        float64(alloc) / (1024 * 1024),
		MemSoftLimitMB:     float64(g.cfg.MemSoftLimitBytes) / (1024 * 1024),
		MemTripMB:          float64(g.cfg.MemTripBytes) / (1024 * 1024),
		Goroutines:         runtime.NumGoroutine(),
		NumGC:              ms.NumGC,
		IPRatePerSec:       g.cfg.IPRatePerSec,
		IPBurst:            g.cfg.IPBurst,
		TrackedIPs:         trackedIPs,
		TotalRequests:      g.totalReqs.Load(),
		ShedInFlightTotal:  g.shedInFlight.Load(),
		ShedDBPoolTotal:    g.shedDBPool.Load(),
		ShedMemoryTotal:    g.shedMemory.Load(),
		ShedRateLimitTotal: g.shedRate.Load(),
	}
}

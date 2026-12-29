package auth

import (
	"context"
	"crypto/subtle"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

// OTPStore persists short-lived 6-digit OTPs (5m TTL, max 5 failed attempts).
// Production runs on RAM-only Redis (§5.9); MemoryOTPStore is for unit tests.
type OTPStore interface {
	DeleteTracked(ctx context.Context, key, delivery string) error
	SaveTracked(ctx context.Context, key, code string, ttl time.Duration, maxAttempts int, delivery string) error
	ConsumeTracked(ctx context.Context, key, code string) (string, error)
	Save(ctx context.Context, key, code string, ttl time.Duration, maxAttempts int) error
	VerifyAndConsume(ctx context.Context, key, code string) error
	Delete(ctx context.Context, key string) error
}

type otpEntry struct {
	delivery    string
	code        string
	attempts    int
	maxAttempts int
	expiresAt   time.Time
}

type MemoryOTPStore struct {
	mu      sync.Mutex
	clock   func() time.Time
	entries map[string]*otpEntry
}

func NewMemoryOTPStore(clock func() time.Time) *MemoryOTPStore {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MemoryOTPStore{
		clock:   clock,
		entries: make(map[string]*otpEntry),
	}
}

func (s *MemoryOTPStore) Save(ctx context.Context, key, code string, ttl time.Duration, maxAttempts int) error {
	return s.SaveTracked(ctx, key, code, ttl, maxAttempts, "")
}
func (s *MemoryOTPStore) SaveTracked(_ context.Context, key, code string, ttl time.Duration, maxAttempts int, delivery string) error {
	if ttl <= 0 {
		ttl = OTPTTL
	}
	if maxAttempts <= 0 {
		maxAttempts = OTPMaxAttempts
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.entries[key] = &otpEntry{
		code: code, delivery: delivery,
		attempts:    0,
		maxAttempts: maxAttempts,
		expiresAt:   s.clock().UTC().Add(ttl),
	}
	return nil
}

func (s *MemoryOTPStore) VerifyAndConsume(ctx context.Context, key, code string) error {
	_, err := s.ConsumeTracked(ctx, key, code)
	return err
}
func (s *MemoryOTPStore) ConsumeTracked(_ context.Context, key, code string) (string, error) {
	now := s.clock().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	entry, ok := s.entries[key]
	if !ok {
		return "", ErrOTPExpired
	}
	if !entry.expiresAt.After(now) {
		delete(s.entries, key)
		return "", ErrOTPExpired
	}
	if subtle.ConstantTimeCompare([]byte(entry.code), []byte(code)) == 1 {
		delete(s.entries, key)
		return entry.delivery, nil
	}
	entry.attempts++
	if entry.attempts >= entry.maxAttempts {
		delete(s.entries, key)
		return "", ErrOTPMaxAttempts
	}
	return "", ErrOTPInvalid
}

func (s *MemoryOTPStore) Delete(_ context.Context, key string) error {
	s.mu.Lock()
	delete(s.entries, key)
	s.mu.Unlock()
	return nil
}

// RedisOTPStore atomically verifies/increments/invalidates OTPs in Redis using Lua.
type RedisOTPStore struct {
	client *redis.Client
	prefix string
}

var luaVerifyOTP = redis.NewScript(`
local k = KEYS[1]
local provided = ARGV[1]
if redis.call("EXISTS", k) == 0 then
  return "EXPIRED"
end
local expected = redis.call("HGET", k, "code")
local max_att = tonumber(redis.call("HGET", k, "max") or "5")
if expected == provided then
  local delivery = redis.call("HGET",k,"delivery") or ""
  redis.call("DEL", k)
  return "OK:" .. delivery
end
local att = redis.call("HINCRBY", k, "attempts", 1)
if att >= max_att then
  redis.call("DEL", k)
  return "MAX_ATTEMPTS"
end
return "INVALID"
`)

func NewRedisOTPStore(client *redis.Client, prefix string) *RedisOTPStore {
	if prefix == "" {
		prefix = "lp:auth:otp:"
	}
	return &RedisOTPStore{client: client, prefix: prefix}
}

func (s *RedisOTPStore) Save(ctx context.Context, key, code string, ttl time.Duration, maxAttempts int) error {
	return s.SaveTracked(ctx, key, code, ttl, maxAttempts, "")
}
func (s *RedisOTPStore) SaveTracked(ctx context.Context, key, code string, ttl time.Duration, maxAttempts int, delivery string) error {
	if ttl <= 0 {
		ttl = OTPTTL
	}
	if maxAttempts <= 0 {
		maxAttempts = OTPMaxAttempts
	}
	rk := s.prefix + key
	pipe := s.client.TxPipeline()
	pipe.HSet(ctx, rk, "code", code, "attempts", 0, "max", maxAttempts, "delivery", delivery)
	pipe.Expire(ctx, rk, ttl)
	_, err := pipe.Exec(ctx)
	return err
}

func (s *RedisOTPStore) VerifyAndConsume(ctx context.Context, key, code string) error {
	_, err := s.ConsumeTracked(ctx, key, code)
	return err
}
func (s *RedisOTPStore) ConsumeTracked(ctx context.Context, key, code string) (string, error) {
	res, err := luaVerifyOTP.Run(ctx, s.client, []string{s.prefix + key}, code).Text()
	if err != nil {
		return "", err
	}
	if strings.HasPrefix(res, "OK:") {
		return strings.TrimPrefix(res, "OK:"), nil
	}
	switch res {
	case "OK":
		return "", nil
	case "EXPIRED":
		return "", ErrOTPExpired
	case "MAX_ATTEMPTS":
		return "", ErrOTPMaxAttempts
	default:
		return "", ErrOTPInvalid
	}
}

func (s *RedisOTPStore) Delete(ctx context.Context, key string) error {
	return s.client.Del(ctx, s.prefix+key).Err()
}

// OTPRateLimitPolicy configures the 4-dimension OTP anti-abuse quota (§S1.2).
type OTPRateLimitPolicy struct {
	IPWindow       time.Duration
	IPMax          int
	CooldownWindow time.Duration
	TargetDailyMax int
	SiteHourlyMax  int
}

func DefaultOTPRateLimitPolicy() OTPRateLimitPolicy {
	return OTPRateLimitPolicy{
		IPWindow:       10 * time.Minute,
		IPMax:          10,
		CooldownWindow: 60 * time.Second,
		TargetDailyMax: 10,
		SiteHourlyMax:  500,
	}
}

type OTPRateLimitInput struct {
	SiteCode          string
	ProviderNamespace string
	SubjectKey        string
	RiskIPHash        string
}

type OTPRateLimitResult struct {
	Allowed         bool
	DeniedDimension string // RISK_IP | TARGET_COOLDOWN | TARGET_DAILY | SITE_HOURLY
	RetryAfterSec   int
}

// RateLimiter enforces the 4-dimension OTP send quota atomically.
type RateLimiter interface {
	CheckAndRecordOTPRequest(ctx context.Context, in OTPRateLimitInput) (OTPRateLimitResult, error)
}

type MemoryRateLimiter struct {
	mu            sync.Mutex
	policy        OTPRateLimitPolicy
	clock         func() time.Time
	ipHits        map[string][]time.Time
	cooldownUntil map[string]time.Time
	targetDaily   map[string][]time.Time
	siteHourly    map[string][]time.Time
}

func NewMemoryRateLimiter(policy OTPRateLimitPolicy, clock func() time.Time) *MemoryRateLimiter {
	if policy.IPWindow <= 0 {
		policy = DefaultOTPRateLimitPolicy()
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MemoryRateLimiter{
		policy:        policy,
		clock:         clock,
		ipHits:        make(map[string][]time.Time),
		cooldownUntil: make(map[string]time.Time),
		targetDaily:   make(map[string][]time.Time),
		siteHourly:    make(map[string][]time.Time),
	}
}

func pruneWindow(hits []time.Time, cutoff time.Time) []time.Time {
	n := 0
	for _, ts := range hits {
		if ts.After(cutoff) {
			hits[n] = ts
			n++
		}
	}
	return hits[:n]
}

func (l *MemoryRateLimiter) CheckAndRecordOTPRequest(_ context.Context, in OTPRateLimitInput) (OTPRateLimitResult, error) {
	now := l.clock().UTC()
	l.mu.Lock()
	defer l.mu.Unlock()

	targetKey := in.SiteCode + ":" + in.ProviderNamespace + ":" + in.SubjectKey
	ipKey := in.SiteCode + ":" + in.RiskIPHash
	siteKey := in.SiteCode

	// 1. Target 60s cooldown
	if until, ok := l.cooldownUntil[targetKey]; ok && until.After(now) {
		retry := int(until.Sub(now).Seconds()) + 1
		return OTPRateLimitResult{Allowed: false, DeniedDimension: "TARGET_COOLDOWN", RetryAfterSec: retry}, nil
	}
	// 2. RiskIP hash sliding window
	if in.RiskIPHash != "" {
		hits := pruneWindow(l.ipHits[ipKey], now.Add(-l.policy.IPWindow))
		l.ipHits[ipKey] = hits
		if len(hits) >= l.policy.IPMax {
			return OTPRateLimitResult{Allowed: false, DeniedDimension: "RISK_IP", RetryAfterSec: int(l.policy.IPWindow.Seconds())}, nil
		}
	}
	// 3. Target daily cap (24h rolling)
	dailyHits := pruneWindow(l.targetDaily[targetKey], now.Add(-24*time.Hour))
	l.targetDaily[targetKey] = dailyHits
	if len(dailyHits) >= l.policy.TargetDailyMax {
		return OTPRateLimitResult{Allowed: false, DeniedDimension: "TARGET_DAILY", RetryAfterSec: 3600}, nil
	}
	// 4. Site hourly circuit breaker (1h rolling)
	siteHits := pruneWindow(l.siteHourly[siteKey], now.Add(-1*time.Hour))
	l.siteHourly[siteKey] = siteHits
	if len(siteHits) >= l.policy.SiteHourlyMax {
		return OTPRateLimitResult{Allowed: false, DeniedDimension: "SITE_HOURLY", RetryAfterSec: 300}, nil
	}

	// All 4 passed -> record atomically
	l.cooldownUntil[targetKey] = now.Add(l.policy.CooldownWindow)
	if in.RiskIPHash != "" {
		l.ipHits[ipKey] = append(l.ipHits[ipKey], now)
	}
	l.targetDaily[targetKey] = append(l.targetDaily[targetKey], now)
	l.siteHourly[siteKey] = append(l.siteHourly[siteKey], now)
	return OTPRateLimitResult{Allowed: true}, nil
}

// RedisRateLimiter enforces all 4 OTP rate-limit dimensions atomically in Redis via Lua (§5.9).
type RedisRateLimiter struct {
	client *redis.Client
	policy OTPRateLimitPolicy
	prefix string
}

var luaOTPRateLimit = redis.NewScript(`
local k_cd     = KEYS[1]
local k_ip     = KEYS[2]
local k_daily  = KEYS[3]
local k_site   = KEYS[4]

local cd_sec       = tonumber(ARGV[1])
local ip_win_sec   = tonumber(ARGV[2])
local ip_max       = tonumber(ARGV[3])
local daily_max    = tonumber(ARGV[4])
local site_max     = tonumber(ARGV[5])
local has_ip       = tonumber(ARGV[6])

local cd_ttl = redis.call("TTL", k_cd)
if cd_ttl > 0 then
  return {"TARGET_COOLDOWN", tostring(cd_ttl)}
end

if has_ip == 1 then
  local ip_cnt = tonumber(redis.call("GET", k_ip) or "0")
  if ip_cnt >= ip_max then
    local t = redis.call("TTL", k_ip)
    if t < 1 then t = ip_win_sec end
    return {"RISK_IP", tostring(t)}
  end
end

local daily_cnt = tonumber(redis.call("GET", k_daily) or "0")
if daily_cnt >= daily_max then
  local t = redis.call("TTL", k_daily)
  if t < 1 then t = 3600 end
  return {"TARGET_DAILY", tostring(t)}
end

local site_cnt = tonumber(redis.call("GET", k_site) or "0")
if site_cnt >= site_max then
  local t = redis.call("TTL", k_site)
  if t < 1 then t = 300 end
  return {"SITE_HOURLY", tostring(t)}
end

redis.call("SET", k_cd, "1", "EX", cd_sec)
if has_ip == 1 then
  local c = redis.call("INCR", k_ip)
  if c == 1 then redis.call("EXPIRE", k_ip, ip_win_sec) end
end
local dc = redis.call("INCR", k_daily)
if dc == 1 then redis.call("EXPIRE", k_daily, 86400) end
local sc = redis.call("INCR", k_site)
if sc == 1 then redis.call("EXPIRE", k_site, 3600) end

return {"OK", "0"}
`)

func NewRedisRateLimiter(client *redis.Client, policy OTPRateLimitPolicy, prefix string) *RedisRateLimiter {
	if policy.IPWindow <= 0 {
		policy = DefaultOTPRateLimitPolicy()
	}
	if prefix == "" {
		prefix = "lp:auth:rl:"
	}
	return &RedisRateLimiter{client: client, policy: policy, prefix: prefix}
}

func (l *RedisRateLimiter) CheckAndRecordOTPRequest(ctx context.Context, in OTPRateLimitInput) (OTPRateLimitResult, error) {
	targetKey := in.SiteCode + ":" + in.ProviderNamespace + ":" + in.SubjectKey
	hasIP := 0
	ipKey := l.prefix + "ip:none"
	if in.RiskIPHash != "" {
		hasIP = 1
		ipKey = l.prefix + "ip:" + in.SiteCode + ":" + in.RiskIPHash
	}
	keys := []string{
		l.prefix + "cd:" + targetKey,
		ipKey,
		l.prefix + "day:" + targetKey,
		l.prefix + "site:" + in.SiteCode,
	}
	res, err := luaOTPRateLimit.Run(ctx, l.client, keys,
		int(l.policy.CooldownWindow.Seconds()),
		int(l.policy.IPWindow.Seconds()),
		l.policy.IPMax,
		l.policy.TargetDailyMax,
		l.policy.SiteHourlyMax,
		hasIP,
	).StringSlice()
	if err != nil {
		return OTPRateLimitResult{}, err
	}
	if len(res) != 2 {
		return OTPRateLimitResult{}, fmt.Errorf("unexpected redis rate limit response: %v", res)
	}
	if res[0] == "OK" {
		return OTPRateLimitResult{Allowed: true}, nil
	}
	retrySec, _ := strconv.Atoi(res[1])
	return OTPRateLimitResult{
		Allowed:         false,
		DeniedDimension: res[0],
		RetryAfterSec:   retrySec,
	}, nil
}

// A late failed send may only revoke its own challenge, never a successful resend.
func (s *MemoryOTPStore) DeleteTracked(_ context.Context, key, delivery string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.entries[key]; e != nil && e.delivery == delivery {
		delete(s.entries, key)
	}
	return nil
}

var deleteTracked = redis.NewScript(`
if redis.call("HGET",KEYS[1],"delivery")==ARGV[1] then return redis.call("DEL",KEYS[1]) end
return 0`)

func (s *RedisOTPStore) DeleteTracked(ctx context.Context, key, delivery string) error {
	return deleteTracked.Run(ctx, s.client, []string{s.prefix + key}, delivery).Err()
}

package s2s

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	HeaderKeyID        = "X-Key-Id"
	HeaderTimestampMs  = "X-Timestamp-Ms"
	HeaderNonce        = "X-Nonce"
	HeaderSignature    = "X-Signature"
	HeaderServerTimeMs = "X-Server-Time-Ms"

	DefaultWindow       = 300 * time.Second
	DefaultMaxBodyBytes = 1 << 20 // 1 MiB
)

// NonceStore tracks seen S2S nonces within the replay window (Redis in runtime, Memory in unit tests).
type NonceStore interface {
	CheckAndMark(ctx context.Context, scope, nonce string, ttl time.Duration) (bool, error)
}

// MemoryNonceStore is a concurrency-safe in-memory NonceStore for unit tests and local single-node runs.
type MemoryNonceStore struct {
	mu      sync.Mutex
	clock   func() time.Time
	entries map[string]time.Time
}

func NewMemoryNonceStore(clock func() time.Time) *MemoryNonceStore {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MemoryNonceStore{
		clock:   clock,
		entries: make(map[string]time.Time),
	}
}

func (s *MemoryNonceStore) CheckAndMark(_ context.Context, scope, nonce string, ttl time.Duration) (bool, error) {
	now := s.clock().UTC()
	key := scope + ":" + nonce

	s.mu.Lock()
	defer s.mu.Unlock()

	for k, exp := range s.entries {
		if !exp.After(now) {
			delete(s.entries, k)
		}
	}
	if exp, exists := s.entries[key]; exists && exp.After(now) {
		return false, nil
	}
	s.entries[key] = now.Add(ttl)
	return true, nil
}

// KeyLookup resolves a shared HMAC secret for an incoming Zone 2 S2S key ID.
type KeyLookup func(ctx context.Context, keyID string) ([]byte, bool)

// VerifierConfig configures inbound S2S HMAC-SHA256 verification on Zone 3 internal listener (:18712).
type VerifierConfig struct {
	LookupKey    KeyLookup
	Nonces       NonceStore
	Window       time.Duration
	Clock        func() time.Time
	MaxBodyBytes int64
}

// CanonicalString builds the architecture §5.3 canonical payload:
// METHOD\nPATH\nTS\nNONCE\nSHA256(raw_body)
func CanonicalString(method, path, timestampMs, nonce string, rawBody []byte) string {
	bodySum := sha256.Sum256(rawBody)
	return strings.ToUpper(strings.TrimSpace(method)) + "\n" +
		path + "\n" +
		strings.TrimSpace(timestampMs) + "\n" +
		strings.TrimSpace(nonce) + "\n" +
		hex.EncodeToString(bodySum[:])
}

// ComputeSignature computes the lowercase hex HMAC-SHA256 signature.
func ComputeSignature(secret []byte, method, path, timestampMs, nonce string, rawBody []byte) string {
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(CanonicalString(method, path, timestampMs, nonce, rawBody)))
	return hex.EncodeToString(mac.Sum(nil))
}

// VerifySignature validates a lowercase hex signature using constant-time comparison.
func VerifySignature(secret []byte, method, path, timestampMs, nonce string, rawBody []byte, providedHex string) bool {
	if len(secret) == 0 || strings.TrimSpace(providedHex) == "" {
		return false
	}
	provided, err := hex.DecodeString(strings.TrimSpace(providedHex))
	if err != nil {
		return false
	}
	expectedHex := ComputeSignature(secret, method, path, timestampMs, nonce, rawBody)
	expected, err := hex.DecodeString(expectedHex)
	if err != nil {
		return false
	}
	return hmac.Equal(expected, provided)
}

func writeJSONError(w http.ResponseWriter, clock func() time.Time, status int, code, msg string) {
	nowMs := clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"code":           code,
		"message":        msg,
		"server_time_ms": nowMs,
	})
}

func readAndRestoreBody(r *http.Request, maxBytes int64) ([]byte, error) {
	if r.Body == nil {
		return nil, nil
	}
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBodyBytes
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > maxBytes {
		return nil, io.ErrShortBuffer
	}
	_ = r.Body.Close()
	r.Body = io.NopCloser(bytes.NewReader(raw))
	return raw, nil
}

// Middleware enforces inbound S2S HMAC-SHA256 (±300s + Nonce dedup) on Zone 3 /internal/v1/* endpoints.
func Middleware(cfg VerifierConfig) func(http.Handler) http.Handler {
	if cfg.Window <= 0 {
		cfg.Window = DefaultWindow
	}
	if cfg.Clock == nil {
		cfg.Clock = func() time.Time { return time.Now().UTC() }
	}
	if cfg.Nonces == nil {
		cfg.Nonces = NewMemoryNonceStore(cfg.Clock)
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			keyID := strings.TrimSpace(r.Header.Get(HeaderKeyID))
			tsRaw := strings.TrimSpace(r.Header.Get(HeaderTimestampMs))
			nonce := strings.TrimSpace(r.Header.Get(HeaderNonce))
			sig := strings.TrimSpace(r.Header.Get(HeaderSignature))
			if keyID == "" || tsRaw == "" || nonce == "" || sig == "" {
				writeJSONError(w, cfg.Clock, http.StatusUnauthorized, "SIGN_MISSING_HEADER", "missing required S2S headers")
				return
			}
			tsMs, err := strconv.ParseInt(tsRaw, 10, 64)
			if err != nil || tsMs <= 0 {
				writeJSONError(w, cfg.Clock, http.StatusUnauthorized, "SIGN_INVALID_TIMESTAMP", "invalid S2S timestamp")
				return
			}
			diff := cfg.Clock().UTC().UnixMilli() - tsMs
			if diff < 0 {
				diff = -diff
			}
			if diff > cfg.Window.Milliseconds() {
				writeJSONError(w, cfg.Clock, http.StatusUnauthorized, "SIGN_TIMESTAMP_EXPIRED", "S2S timestamp outside ±300s window")
				return
			}
			if cfg.LookupKey == nil {
				writeJSONError(w, cfg.Clock, http.StatusUnauthorized, "SIGN_UNKNOWN_KEY", "S2S key lookup not configured")
				return
			}
			secret, ok := cfg.LookupKey(r.Context(), keyID)
			if !ok || len(secret) == 0 {
				writeJSONError(w, cfg.Clock, http.StatusUnauthorized, "SIGN_UNKNOWN_KEY", "unknown S2S key id")
				return
			}
			rawBody, err := readAndRestoreBody(r, cfg.MaxBodyBytes)
			if err != nil {
				writeJSONError(w, cfg.Clock, http.StatusRequestEntityTooLarge, "SIGN_BODY_TOO_LARGE", "request body too large")
				return
			}
			if !VerifySignature(secret, r.Method, r.URL.Path, tsRaw, nonce, rawBody, sig) {
				writeJSONError(w, cfg.Clock, http.StatusUnauthorized, "SIGN_INVALID_SIGNATURE", "S2S signature mismatch")
				return
			}
			fresh, err := cfg.Nonces.CheckAndMark(r.Context(), "hub:s2s:"+keyID, nonce, cfg.Window)
			if err != nil {
				writeJSONError(w, cfg.Clock, http.StatusServiceUnavailable, "SIGN_NONCE_STORE_ERROR", "nonce replay store unavailable")
				return
			}
			if !fresh {
				writeJSONError(w, cfg.Clock, http.StatusConflict, "SIGN_NONCE_REPLAYED", "replayed S2S nonce")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

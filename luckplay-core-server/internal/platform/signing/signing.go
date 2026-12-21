package signing

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/platform/httpx"
)

const (
	HeaderKeyID       = "X-Key-Id"
	HeaderTimestampMs = "X-Timestamp-Ms"
	HeaderNonce       = "X-Nonce"
	HeaderDeviceID    = "X-Device-Id"
	HeaderSignature   = "X-Signature"

	DefaultS2SWindow    = 300 * time.Second
	DefaultClientWindow = 60 * time.Second
	DefaultMaxBodyBytes = 2 << 20 // 2 MiB
)

// NonceStore tracks seen nonces within the replay window (backed by RAM-only Redis in runtime).
type NonceStore interface {
	// CheckAndMark returns true when the nonce is fresh and newly recorded, or false if already seen.
	CheckAndMark(ctx context.Context, scope, nonce string, ttl time.Duration) (bool, error)
}

// MemoryNonceStore is a concurrency-safe in-memory NonceStore for tests and local bootstrap.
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

// CanonicalString builds the exact HMAC-SHA256 input defined by architecture section 5.3:
// METHOD\nPATH\nTS\nNONCE\nSHA256(raw_body)
func CanonicalString(method, path, timestampMs, nonce string, rawBody []byte) string {
	bodySum := sha256.Sum256(rawBody)
	return strings.ToUpper(strings.TrimSpace(method)) + "\n" +
		path + "\n" +
		strings.TrimSpace(timestampMs) + "\n" +
		strings.TrimSpace(nonce) + "\n" +
		hex.EncodeToString(bodySum[:])
}

// ComputeSignature computes the lowercase hex HMAC-SHA256 signature for a request.
func ComputeSignature(secret []byte, method, path, timestampMs, nonce string, rawBody []byte) string {
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(CanonicalString(method, path, timestampMs, nonce, rawBody)))
	return hex.EncodeToString(mac.Sum(nil))
}

// VerifySignature compares the provided lowercase hex signature using constant-time equality.
func VerifySignature(secret []byte, method, path, timestampMs, nonce string, rawBody []byte, providedHex string) bool {
	if len(secret) == 0 || strings.TrimSpace(providedHex) == "" {
		return false
	}
	providedBytes, err := hex.DecodeString(strings.TrimSpace(providedHex))
	if err != nil {
		return false
	}
	expectedHex := ComputeSignature(secret, method, path, timestampMs, nonce, rawBody)
	expectedBytes, err := hex.DecodeString(expectedHex)
	if err != nil {
		return false
	}
	return hmac.Equal(expectedBytes, providedBytes)
}

func readAndRestoreBody(r *http.Request, maxBytes int64) ([]byte, error) {
	if r.Body == nil {
		return nil, nil
	}
	if maxBytes <= 0 {
		maxBytes = DefaultMaxBodyBytes
	}
	limited := io.LimitReader(r.Body, maxBytes+1)
	raw, err := io.ReadAll(limited)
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

func validateTimestamp(tsRaw string, now time.Time, window time.Duration) (int64, string) {
	tsMs, err := strconv.ParseInt(strings.TrimSpace(tsRaw), 10, 64)
	if err != nil || tsMs <= 0 {
		return 0, "SIGN_INVALID_TIMESTAMP"
	}
	diff := now.UTC().UnixMilli() - tsMs
	if diff < 0 {
		diff = -diff
	}
	if diff > window.Milliseconds() {
		return tsMs, "SIGN_TIMESTAMP_EXPIRED"
	}
	return tsMs, ""
}

// S2SKeyLookup resolves a shared HMAC secret for an internal service key ID.
type S2SKeyLookup func(ctx context.Context, keyID string) ([]byte, bool)

// S2SConfig configures internal S2S signature verification (±300s + Nonce dedup).
type S2SConfig struct {
	LookupKey    S2SKeyLookup
	Nonces       NonceStore
	Window       time.Duration
	Clock        func() time.Time
	MaxBodyBytes int64
}

// S2SMiddleware verifies internal service-to-service requests between Zone 2 and Zone 3/4.
func S2SMiddleware(cfg S2SConfig) func(http.Handler) http.Handler {
	if cfg.Window <= 0 {
		cfg.Window = DefaultS2SWindow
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
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_MISSING_HEADER", "missing required S2S signing headers")
				return
			}
			if _, code := validateTimestamp(tsRaw, cfg.Clock(), cfg.Window); code != "" {
				httpx.WriteError(w, r, http.StatusUnauthorized, code, "invalid or expired request timestamp")
				return
			}
			if cfg.LookupKey == nil {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_UNKNOWN_KEY", "signing key lookup not configured")
				return
			}
			secret, ok := cfg.LookupKey(r.Context(), keyID)
			if !ok || len(secret) == 0 {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_UNKNOWN_KEY", "unknown S2S key id")
				return
			}
			rawBody, err := readAndRestoreBody(r, cfg.MaxBodyBytes)
			if err != nil {
				httpx.WriteError(w, r, http.StatusRequestEntityTooLarge, "SIGN_BODY_TOO_LARGE", "request body exceeds limit")
				return
			}
			if !VerifySignature(secret, r.Method, r.URL.Path, tsRaw, nonce, rawBody, sig) {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_INVALID_SIGNATURE", "S2S signature verification failed")
				return
			}
			fresh, err := cfg.Nonces.CheckAndMark(r.Context(), "s2s:"+keyID, nonce, cfg.Window)
			if err != nil {
				httpx.WriteError(w, r, http.StatusServiceUnavailable, "SIGN_NONCE_STORE_ERROR", "nonce replay store unavailable")
				return
			}
			if !fresh {
				httpx.WriteError(w, r, http.StatusConflict, "SIGN_NONCE_REPLAYED", "replayed request nonce")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// SessionKeyLookup returns the per-session scope identifier and 256-bit session_sign_key for the authenticated request.
type SessionKeyLookup func(ctx context.Context, r *http.Request) (sessionScope string, signKey []byte, ok bool)

// ClientWriteConfig configures Web/App client write-request HMAC verification (±60s + Nonce dedup).
type ClientWriteConfig struct {
	LookupSessionKey SessionKeyLookup
	Nonces           NonceStore
	Window           time.Duration
	Clock            func() time.Time
	MaxBodyBytes     int64
}

func isWriteMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

// ClientWriteMiddleware enforces per-session HMAC-SHA256 signing and replay protection on client write requests.
func ClientWriteMiddleware(cfg ClientWriteConfig) func(http.Handler) http.Handler {
	if cfg.Window <= 0 {
		cfg.Window = DefaultClientWindow
	}
	if cfg.Clock == nil {
		cfg.Clock = func() time.Time { return time.Now().UTC() }
	}
	if cfg.Nonces == nil {
		cfg.Nonces = NewMemoryNonceStore(cfg.Clock)
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !isWriteMethod(r.Method) {
				next.ServeHTTP(w, r)
				return
			}

			tsRaw := strings.TrimSpace(r.Header.Get(HeaderTimestampMs))
			nonce := strings.TrimSpace(r.Header.Get(HeaderNonce))
			deviceID := strings.TrimSpace(r.Header.Get(HeaderDeviceID))
			sig := strings.TrimSpace(r.Header.Get(HeaderSignature))
			if tsRaw == "" || nonce == "" || deviceID == "" || sig == "" {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_MISSING_HEADER", "missing required client write signing headers")
				return
			}
			if _, code := validateTimestamp(tsRaw, cfg.Clock(), cfg.Window); code != "" {
				httpx.WriteError(w, r, http.StatusUnauthorized, code, "invalid or expired client timestamp")
				return
			}
			if cfg.LookupSessionKey == nil {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_UNKNOWN_SESSION", "session key lookup not configured")
				return
			}
			scope, signKey, ok := cfg.LookupSessionKey(r.Context(), r)
			if !ok || len(signKey) == 0 {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_UNKNOWN_SESSION", "missing active session signing key")
				return
			}
			rawBody, err := readAndRestoreBody(r, cfg.MaxBodyBytes)
			if err != nil {
				httpx.WriteError(w, r, http.StatusRequestEntityTooLarge, "SIGN_BODY_TOO_LARGE", "request body exceeds limit")
				return
			}
			if !VerifySignature(signKey, r.Method, r.URL.Path, tsRaw, nonce, rawBody, sig) {
				httpx.WriteError(w, r, http.StatusUnauthorized, "SIGN_INVALID_SIGNATURE", "client signature verification failed")
				return
			}
			fresh, err := cfg.Nonces.CheckAndMark(r.Context(), "cli:"+scope+":"+deviceID, nonce, cfg.Window)
			if err != nil {
				httpx.WriteError(w, r, http.StatusServiceUnavailable, "SIGN_NONCE_STORE_ERROR", "nonce replay store unavailable")
				return
			}
			if !fresh {
				httpx.WriteError(w, r, http.StatusConflict, "SIGN_NONCE_REPLAYED", "replayed client nonce")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

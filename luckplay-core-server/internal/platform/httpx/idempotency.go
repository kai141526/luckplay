package httpx

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	HeaderIdempotencyKey      = "Idempotency-Key"
	HeaderIdempotencyReplayed = "X-Idempotency-Replayed"

	defaultIdempotencyTTL     = 60 * time.Second
	defaultIdempotencyMaxKeys = 4096
	maxIdempotencyBodyBytes   = 2 << 20 // 2 MiB
)

type idemEntry struct {
	inFlight    bool
	bodyHash    string
	statusCode  int
	contentType string
	respBody    []byte
	expiresAt   time.Time
}

type IdempotencyStore struct {
	mu      sync.Mutex
	entries map[string]*idemEntry
	ttl     time.Duration
	maxKeys int
	clock   ClockFunc
}

func NewIdempotencyStore(clock ClockFunc, ttl time.Duration) *IdempotencyStore {
	if clock == nil {
		clock = defaultClock
	}
	if ttl <= 0 {
		ttl = defaultIdempotencyTTL
	}
	return &IdempotencyStore{
		entries: make(map[string]*idemEntry),
		ttl:     ttl,
		maxKeys: defaultIdempotencyMaxKeys,
		clock:   clock,
	}
}

func (s *IdempotencyStore) gcLocked(now time.Time) {
	for k, e := range s.entries {
		if !e.inFlight && now.After(e.expiresAt) {
			delete(s.entries, k)
		}
	}
	// Hard cap eviction if still above maxKeys
	if len(s.entries) > s.maxKeys {
		for k, e := range s.entries {
			if !e.inFlight {
				delete(s.entries, k)
				if len(s.entries) <= s.maxKeys {
					break
				}
			}
		}
	}
}

type responseCaptureWriter struct {
	http.ResponseWriter
	statusCode int
	buf        bytes.Buffer
}

func (w *responseCaptureWriter) WriteHeader(code int) {
	if w.statusCode == 0 {
		w.statusCode = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *responseCaptureWriter) Write(p []byte) (int, error) {
	if w.statusCode == 0 {
		w.statusCode = http.StatusOK
	}
	_, _ = w.buf.Write(p)
	return w.ResponseWriter.Write(p)
}

func isMutatingMethod(m string) bool {
	switch m {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func callerFingerprint(r *http.Request) string {
	raw := strings.TrimSpace(r.Header.Get("Authorization")) + "|" + strings.TrimSpace(r.Header.Get("Cookie"))
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:8])
}

// Middleware guards mutating admin endpoints against duplicate / jittered double submissions
// whenever the client sends an Idempotency-Key header.
func (s *IdempotencyStore) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isMutatingMethod(r.Method) {
			next.ServeHTTP(w, r)
			return
		}
		if r.URL.Path == "/api/v1/admin/auth/login" || r.URL.Path == "/api/v1/admin/auth/logout" {
			next.ServeHTTP(w, r)
			return
		}
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type"))), "multipart/form-data") {
			next.ServeHTTP(w, r)
			return
		}
		idemKey := strings.TrimSpace(r.Header.Get(HeaderIdempotencyKey))
		if idemKey == "" {
			next.ServeHTTP(w, r)
			return
		}
		if len(idemKey) > 128 {
			WriteError(w, r, http.StatusBadRequest, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key exceeds 128 characters")
			return
		}

		// Read and restore request body so downstream handlers see the exact payload.
		var bodyBytes []byte
		if r.Body != nil {
			limited := io.LimitReader(r.Body, maxIdempotencyBodyBytes+1)
			b, err := io.ReadAll(limited)
			_ = r.Body.Close()
			if err != nil {
				WriteError(w, r, http.StatusBadRequest, "BAD_REQUEST", "failed to read request body")
				return
			}
			if len(b) > maxIdempotencyBodyBytes {
				WriteError(w, r, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "request body too large")
				return
			}
			bodyBytes = b
			r.Body = io.NopCloser(bytes.NewReader(bodyBytes))
		}
		bodySum := sha256.Sum256(bodyBytes)
		bodyHash := hex.EncodeToString(bodySum[:])
		cacheKey := callerFingerprint(r) + "|" + r.Method + "|" + r.URL.Path + "|" + idemKey

		now := s.clock().UTC()
		s.mu.Lock()
		s.gcLocked(now)
		if existing, ok := s.entries[cacheKey]; ok {
			if existing.inFlight {
				s.mu.Unlock()
				WriteError(w, r, http.StatusConflict, "DUPLICATE_REQUEST_IN_PROGRESS", "相同请求正在处理中，请勿重复提交")
				return
			}
			if now.Before(existing.expiresAt) {
				if existing.bodyHash != bodyHash {
					s.mu.Unlock()
					WriteError(w, r, http.StatusConflict, "IDEMPOTENCY_CONFLICT", "Idempotency-Key 已被不同参数使用")
					return
				}
				status := existing.statusCode
				ct := existing.contentType
				respCopy := append([]byte(nil), existing.respBody...)
				s.mu.Unlock()

				if ct != "" {
					w.Header().Set("Content-Type", ct)
				}
				w.Header().Set(HeaderIdempotencyReplayed, "true")
				w.WriteHeader(status)
				_, _ = w.Write(respCopy)
				return
			}
		}

		entry := &idemEntry{
			inFlight: true,
			bodyHash: bodyHash,
		}
		s.entries[cacheKey] = entry
		s.mu.Unlock()

		cw := &responseCaptureWriter{ResponseWriter: w}
		completed := false
		defer func() {
			if !completed {
				s.mu.Lock()
				if cur, ok := s.entries[cacheKey]; ok && cur == entry {
					delete(s.entries, cacheKey)
				}
				s.mu.Unlock()
			}
		}()

		next.ServeHTTP(cw, r)
		completed = true

		status := cw.statusCode
		if status == 0 {
			status = http.StatusOK
		}
		s.mu.Lock()
		if status >= 500 {
			// Do not cache transient 5xx failures so operator can safely retry
			if cur, ok := s.entries[cacheKey]; ok && cur == entry {
				delete(s.entries, cacheKey)
			}
		} else {
			entry.inFlight = false
			entry.statusCode = status
			entry.contentType = cw.Header().Get("Content-Type")
			entry.respBody = append([]byte(nil), cw.buf.Bytes()...)
			entry.expiresAt = s.clock().UTC().Add(s.ttl)
		}
		s.mu.Unlock()
	})
}

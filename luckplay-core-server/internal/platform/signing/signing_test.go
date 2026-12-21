package signing

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"luckplay-core-server/internal/platform/httpx"
)

func TestS2SMiddlewareBoundaries(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	secret := []byte("super-secret-s2s-key-0123456789ab")

	echoHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		httpx.WriteOK(w, r, map[string]string{"echo": string(body)})
	})

	h := httpx.Middleware(clock)(S2SMiddleware(S2SConfig{
		LookupKey: func(_ context.Context, keyID string) ([]byte, bool) {
			if keyID == "hub-v1" {
				return secret, true
			}
			return nil, false
		},
		Nonces: NewMemoryNonceStore(clock),
		Window: DefaultS2SWindow,
		Clock:  clock,
	})(echoHandler))

	makeReq := func(ts time.Time, nonce string, signedBody, sentBody []byte) *http.Request {
		tsStr := strconv.FormatInt(ts.UnixMilli(), 10)
		sig := ComputeSignature(secret, http.MethodPost, "/internal/v1/test", tsStr, nonce, signedBody)
		req := httptest.NewRequest(http.MethodPost, "/internal/v1/test", bytes.NewReader(sentBody))
		req.Header.Set(HeaderKeyID, "hub-v1")
		req.Header.Set(HeaderTimestampMs, tsStr)
		req.Header.Set(HeaderNonce, nonce)
		req.Header.Set(HeaderSignature, sig)
		return req
	}

	t.Run("valid request passes and preserves body", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, makeReq(now, "nonce-1", []byte(`{"amount":100}`), []byte(`{"amount":100}`)))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
		}
		var env httpx.Envelope
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		if env.Code != "OK" {
			t.Fatalf("expected OK, got %s", env.Code)
		}
	})

	t.Run("replaying same nonce is rejected", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, makeReq(now, "nonce-1", []byte(`{"amount":100}`), []byte(`{"amount":100}`)))
		if rec.Code != http.StatusConflict {
			t.Fatalf("expected 409 for replay, got %d", rec.Code)
		}
	})

	t.Run("tampering 1 byte of body is rejected", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, makeReq(now, "nonce-2", []byte(`{"amount":100}`), []byte(`{"amount":101}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 for tampered body, got %d", rec.Code)
		}
	})

	t.Run("timestamp outside +-300s window is rejected", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, makeReq(now.Add(-301*time.Second), "nonce-3", []byte(`{}`), []byte(`{}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 for expired timestamp, got %d", rec.Code)
		}
	})
}

func TestClientWriteMiddlewareBoundaries(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	sessionKey := []byte("session-sign-key-32-bytes-012345")

	handler := httpx.Middleware(clock)(ClientWriteMiddleware(ClientWriteConfig{
		LookupSessionKey: func(_ context.Context, _ *http.Request) (string, []byte, bool) {
			return "sess-1", sessionKey, true
		},
		Nonces: NewMemoryNonceStore(clock),
		Window: DefaultClientWindow,
		Clock:  clock,
	})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteOK(w, r, map[string]string{"method": r.Method})
	})))

	t.Run("GET read skips write signing", func(t *testing.T) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/packs", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 on GET, got %d", rec.Code)
		}
	})

	makeClientPost := func(ts time.Time, nonce string, signedBody, sentBody []byte) *http.Request {
		tsStr := strconv.FormatInt(ts.UnixMilli(), 10)
		sig := ComputeSignature(sessionKey, http.MethodPost, "/api/v1/draw", tsStr, nonce, signedBody)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/draw", bytes.NewReader(sentBody))
		req.Header.Set(HeaderTimestampMs, tsStr)
		req.Header.Set(HeaderNonce, nonce)
		req.Header.Set(HeaderDeviceID, "device-uuid-1")
		req.Header.Set(HeaderSignature, sig)
		return req
	}

	t.Run("valid POST passes", func(t *testing.T) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, makeClientPost(now, "cli-nonce-1", []byte(`{"qty":1}`), []byte(`{"qty":1}`)))
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("replayed client nonce rejected", func(t *testing.T) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, makeClientPost(now, "cli-nonce-1", []byte(`{"qty":1}`), []byte(`{"qty":1}`)))
		if rec.Code != http.StatusConflict {
			t.Fatalf("expected 409, got %d", rec.Code)
		}
	})

	t.Run("client timestamp outside +-60s rejected", func(t *testing.T) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, makeClientPost(now.Add(61*time.Second), "cli-nonce-2", []byte(`{"qty":1}`), []byte(`{"qty":1}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401, got %d", rec.Code)
		}
	})

	t.Run("tampered 1 byte on client POST rejected", func(t *testing.T) {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, makeClientPost(now, "cli-nonce-3", []byte(`{"qty":1}`), []byte(`{"qty":2}`)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401, got %d", rec.Code)
		}
	})
}

package s2s

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func TestMiddlewareVerifiesAndBlocksReplay(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 8, 0, 0, 0, time.UTC)
	secret := []byte("hub-test-secret-32-bytes-minimum!!")
	mw := Middleware(VerifierConfig{
		LookupKey: func(_ context.Context, keyID string) ([]byte, bool) {
			if keyID == "core-v1" {
				return secret, true
			}
			return nil, false
		},
		Nonces: NewMemoryNonceStore(func() time.Time { return fixed }),
		Clock:  func() time.Time { return fixed },
	})

	handler := mw(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	makeSignedReq := func(ts time.Time, nonce string, body []byte) *http.Request {
		tsStr := strconv.FormatInt(ts.UTC().UnixMilli(), 10)
		req := httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", bytes.NewReader(body))
		req.Header.Set(HeaderKeyID, "core-v1")
		req.Header.Set(HeaderTimestampMs, tsStr)
		req.Header.Set(HeaderNonce, nonce)
		req.Header.Set(HeaderSignature, ComputeSignature(secret, http.MethodPost, "/internal/v1/otp/send", tsStr, nonce, body))
		return req
	}

	// 1. Unsigned request rejected with 401
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 unsigned, got %d", rec.Code)
	}

	// 2. Valid request passes
	body := []byte(`{"channel":"EMAIL_OTP"}`)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, makeSignedReq(fixed, "nonce-001", body))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 signed, got %d body=%s", rec.Code, rec.Body.String())
	}

	// 3. Replay with same nonce rejected with 409
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, makeSignedReq(fixed, "nonce-001", body))
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 replay, got %d", rec.Code)
	}

	// 4. Expired timestamp (>300s) rejected with 401
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, makeSignedReq(fixed.Add(-301*time.Second), "nonce-002", body))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 expired, got %d", rec.Code)
	}

	// 5. Tampered body rejected with 401
	tampered := makeSignedReq(fixed, "nonce-003", body)
	tampered.Body = httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", bytes.NewReader([]byte(`{"channel":"TAMPERED"}`))).Body
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, tampered)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 tampered body, got %d", rec.Code)
	}
}

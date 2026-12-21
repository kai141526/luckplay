package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHubAndLogisticsHandlers(t *testing.T) {
	fixed := time.Date(2026, 12, 21, 10, 30, 0, 0, time.UTC)
	cfg := HubConfig{
		PublicAddr:    ":8081",
		LogisticsAddr: ":8444",
		Env:           "local",
		Clock:         func() time.Time { return fixed },
	}

	hub := NewHubHandler(cfg)
	logistics := NewLogisticsHandler(cfg)

	rec := httptest.NewRecorder()
	hub.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on hub /healthz, got %d", rec.Code)
	}
	var env hubEnvelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode hub healthz: %v", err)
	}
	if env.Code != "OK" || env.ServerTimeMs != fixed.UnixMilli() {
		t.Fatalf("unexpected envelope: %+v", env)
	}

	mockRec := httptest.NewRecorder()
	hub.ServeHTTP(mockRec, httptest.NewRequest(http.MethodGet, "/mock/", nil))
	if mockRec.Code != http.StatusOK || !strings.Contains(mockRec.Body.String(), "Mock Console") {
		t.Fatalf("unexpected /mock/ response: code=%d", mockRec.Code)
	}

	logRec := httptest.NewRecorder()
	logistics.ServeHTTP(logRec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if logRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on logistics /healthz, got %d", logRec.Code)
	}
}

func TestS2SSignerCanonicalMatch(t *testing.T) {
	fixed := time.Date(2026, 12, 21, 11, 0, 0, 0, time.UTC)
	signer := NewS2SSigner("hub-local-v1", "shared-secret-1234", func() time.Time { return fixed })

	body := []byte(`{"attempt_id":"pay_001"}`)
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:9999/internal/v1/payin/callback", bytes.NewReader(body))
	signer.SignRequest(req, body)

	if req.Header.Get(HeaderKeyID) != "hub-local-v1" {
		t.Fatalf("unexpected key id: %s", req.Header.Get(HeaderKeyID))
	}
	if req.Header.Get(HeaderTimestampMs) == "" || req.Header.Get(HeaderNonce) == "" || req.Header.Get(HeaderSignature) == "" {
		t.Fatalf("expected all S2S headers populated")
	}

	// Verify deterministic recomputation matches attached header and fails on 1-byte tamper
	expected := signer.ComputeSignature(
		http.MethodPost,
		"/internal/v1/payin/callback",
		req.Header.Get(HeaderTimestampMs),
		req.Header.Get(HeaderNonce),
		body,
	)
	if req.Header.Get(HeaderSignature) != expected {
		t.Fatalf("signature mismatch")
	}
	tampered := signer.ComputeSignature(
		http.MethodPost,
		"/internal/v1/payin/callback",
		req.Header.Get(HeaderTimestampMs),
		req.Header.Get(HeaderNonce),
		[]byte(`{"attempt_id":"pay_002"}`),
	)
	if req.Header.Get(HeaderSignature) == tampered {
		t.Fatalf("expected different signature for tampered body")
	}
}

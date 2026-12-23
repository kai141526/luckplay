package main

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"luckplay-external-hub/internal/s2s"
)

func TestHubThreePortIsolationAndS2SFlow(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 10, 30, 0, 0, time.UTC)
	secret := "hub-test-s2s-secret-32-bytes-min!!"
	cfg := HubConfig{
		PublicAddr:      ":18711",
		InternalAddr:    ":18712",
		LogisticsAddr:   ":8444",
		Env:             "local",
		DevMock:         true,
		CaptchaProvider: "MOCK",
		S2SKeyID:        "hub-local-v1",
		S2SSecret:       secret,
		Clock:           func() time.Time { return fixed },
	}

	deps := NewHubDeps(cfg)
	pub := NewHubPublicHandler(cfg, deps)
	internal := NewHubInternalHandler(cfg, deps)
	logistics := NewLogisticsHandler(cfg)

	// 1. Public port (:18711) healthz and DEV_MOCK console
	rec := httptest.NewRecorder()
	pub.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on hub-public /healthz, got %d", rec.Code)
	}
	var env hubEnvelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode hub healthz: %v", err)
	}
	if env.Code != "OK" || env.ServerTimeMs != fixed.UnixMilli() {
		t.Fatalf("unexpected envelope: %+v", env)
	}

	mockRec := httptest.NewRecorder()
	pub.ServeHTTP(mockRec, httptest.NewRequest(http.MethodGet, "/mock/", nil))
	if mockRec.Code != http.StatusOK || !strings.Contains(mockRec.Body.String(), "Mock Console") {
		t.Fatalf("unexpected /mock/ response: code=%d", mockRec.Code)
	}

	// 2. Public port (:18711) MUST NOT expose /internal/v1/*
	isoRec := httptest.NewRecorder()
	pub.ServeHTTP(isoRec, httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", nil))
	if isoRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /internal/v1/* on public port, got %d", isoRec.Code)
	}

	// 3. Internal port (:18712) rejects unsigned requests with 401
	unauthRec := httptest.NewRecorder()
	internal.ServeHTTP(unauthRec, httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", bytes.NewReader([]byte(`{}`))))
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 unsigned on internal port, got %d", unauthRec.Code)
	}

	// 4. Signed S2S captcha verify + otp send on :18712 -> retrieve via :18711 /mock/otp/latest
	signReq := func(path string, nonce string, body []byte) *http.Request {
		ts := strconv.FormatInt(fixed.UTC().UnixMilli(), 10)
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(s2s.HeaderKeyID, cfg.S2SKeyID)
		req.Header.Set(s2s.HeaderTimestampMs, ts)
		req.Header.Set(s2s.HeaderNonce, nonce)
		req.Header.Set(s2s.HeaderSignature, s2s.ComputeSignature([]byte(secret), http.MethodPost, path, ts, nonce, body))
		return req
	}

	capBody := []byte(`{"token":"mock-pass","site_code":"TH","action":"otp_request"}`)
	capRec := httptest.NewRecorder()
	internal.ServeHTTP(capRec, signReq("/internal/v1/captcha/verify", "n-cap-1", capBody))
	if capRec.Code != http.StatusOK {
		t.Fatalf("expected 200 captcha verify, got %d body=%s", capRec.Code, capRec.Body.String())
	}

	otpBody := []byte(`{"channel":"EMAIL_OTP","destination":"Alice@Example.com","code":"654321","site_code":"TH","ttl_seconds":300}`)
	otpRec := httptest.NewRecorder()
	internal.ServeHTTP(otpRec, signReq("/internal/v1/otp/send", "n-otp-1", otpBody))
	if otpRec.Code != http.StatusOK {
		t.Fatalf("expected 200 otp send, got %d body=%s", otpRec.Code, otpRec.Body.String())
	}

	latestRec := httptest.NewRecorder()
	pub.ServeHTTP(latestRec, httptest.NewRequest(http.MethodGet, "/mock/otp/latest?email=alice@example.com", nil))
	if latestRec.Code != http.StatusOK || !strings.Contains(latestRec.Body.String(), `"654321"`) {
		t.Fatalf("expected 200 with code 654321, got %d body=%s", latestRec.Code, latestRec.Body.String())
	}

	// 5. Production mode (DevMock=false) MUST hide /mock/ and /mock/otp/latest
	prodCfg := cfg
	prodCfg.DevMock = false
	prodPub := NewHubPublicHandler(prodCfg, NewHubDeps(prodCfg))
	prodMockRec := httptest.NewRecorder()
	prodPub.ServeHTTP(prodMockRec, httptest.NewRequest(http.MethodGet, "/mock/otp/latest?email=alice@example.com", nil))
	if prodMockRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 on /mock/otp/latest when DevMock=false, got %d", prodMockRec.Code)
	}

	// 6. Logistics port (:8444) healthz
	logRec := httptest.NewRecorder()
	logistics.ServeHTTP(logRec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if logRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on logistics /healthz, got %d", logRec.Code)
	}

	// 7. S8.2 Media redactor isolation (:18711 MUST return 404) & >1 MiB S2S payload on :18712 MUST succeed
	pubMediaRec := httptest.NewRecorder()
	pub.ServeHTTP(pubMediaRec, httptest.NewRequest(http.MethodPost, "/internal/v1/media/redact", bytes.NewReader([]byte(`{}`))))
	if pubMediaRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /internal/v1/media/redact on public :18711, got %d", pubMediaRec.Code)
	}

	// Build an incompressible random-pixel PNG whose base64 JSON body exceeds the default 1 MiB S2S limit (~1.4 MiB)
	bigImg := image.NewRGBA(image.Rect(0, 0, 620, 620))
	_, _ = rand.Read(bigImg.Pix)
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, bigImg); err != nil {
		t.Fatalf("encode big png: %v", err)
	}
	mediaBody := []byte(`{"grader":"PSA","image_base64":"` + base64.StdEncoding.EncodeToString(pngBuf.Bytes()) + `"}`)
	if len(mediaBody) <= 1<<20 {
		t.Fatalf("expected >1 MiB media request body to verify P0-1 cap fix, got %d bytes", len(mediaBody))
	}
	mediaRec := httptest.NewRecorder()
	internal.ServeHTTP(mediaRec, signReq("/internal/v1/media/redact", "n-media-big-1", mediaBody))
	if mediaRec.Code != http.StatusOK || !strings.Contains(mediaRec.Body.String(), `"exif_stripped":true`) {
		t.Fatalf("expected 200 OK for >1 MiB /internal/v1/media/redact on :18712, got %d body=%s", mediaRec.Code, mediaRec.Body.String())
	}

	// 8. S8.4 External notify isolation (:18711 MUST return 404; :18712 requires S2S signature)
	pubNotifyRec := httptest.NewRecorder()
	pub.ServeHTTP(pubNotifyRec, httptest.NewRequest(http.MethodPost, "/internal/v1/notify/dispatch", bytes.NewReader([]byte(`{}`))))
	if pubNotifyRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for /internal/v1/notify/dispatch on public :18711, got %d", pubNotifyRec.Code)
	}
	unauthProbeRec := httptest.NewRecorder()
	internal.ServeHTTP(unauthProbeRec, httptest.NewRequest(http.MethodPost, "/internal/v1/notify/channels/WHATSAPP/probe", bytes.NewReader([]byte(`{"adapter_mode":"MOCK_SANDBOX"}`))))
	if unauthProbeRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without S2S sig on /internal/v1/notify/channels/WHATSAPP/probe, got %d", unauthProbeRec.Code)
	}
	probeRec := httptest.NewRecorder()
	internal.ServeHTTP(probeRec, signReq("/internal/v1/notify/channels/WHATSAPP/probe", "n-notif-probe-1", []byte(`{"adapter_mode":"MOCK_SANDBOX"}`)))
	if probeRec.Code != http.StatusOK || !strings.Contains(probeRec.Body.String(), `"health_status":"READY"`) {
		t.Fatalf("expected 200 READY for signed WHATSAPP MOCK_SANDBOX probe, got %d body=%s", probeRec.Code, probeRec.Body.String())
	}
	dispBody := []byte(`{"channel_code":"WHATSAPP","adapter_mode":"MOCK_SANDBOX","alert_id":"9001","site_code":"TH","severity":"CRITICAL","title":"Crash Halt","body":"Pack halted","ref_id":"PACK-TH-001","deep_link_url":"https://admin.luckplay.internal/?view=ops-notifications"}`)
	dispRec := httptest.NewRecorder()
	internal.ServeHTTP(dispRec, signReq("/internal/v1/notify/dispatch", "n-notif-disp-1", dispBody))
	if dispRec.Code != http.StatusOK || !strings.Contains(dispRec.Body.String(), `"status":"MOCK_SENT"`) {
		t.Fatalf("expected 200 MOCK_SENT for signed notify dispatch, got %d body=%s", dispRec.Code, dispRec.Body.String())
	}
}

package captcha

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestMockCaptchaProviderAndHandler(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 8, 30, 0, 0, time.UTC)
	h := NewHandler(NewProviderFromName("MOCK", func() time.Time { return fixed }), func() time.Time { return fixed })

	cases := []struct {
		name       string
		token      string
		wantStatus int
		wantOK     bool
	}{
		{"pass", "mock-pass", http.StatusOK, true},
		{"missing", "", http.StatusOK, false},
		{"fail", "mock-fail", http.StatusOK, false},
		{"upstream_err", "mock-error", http.StatusBadGateway, false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			payload, _ := json.Marshal(VerifyRequest{Token: tc.token, SiteCode: "TH", Action: "otp_request"})
			rec := httptest.NewRecorder()
			h.HandleVerify(rec, httptest.NewRequest(http.MethodPost, "/internal/v1/captcha/verify", bytes.NewReader(payload)))
			if rec.Code != tc.wantStatus {
				t.Fatalf("status=%d want=%d body=%s", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if tc.wantStatus == http.StatusOK {
				var env struct {
					Data VerifyResult `json:"data"`
				}
				if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
					t.Fatalf("decode: %v", err)
				}
				if env.Data.Success != tc.wantOK {
					t.Fatalf("success=%v want=%v", env.Data.Success, tc.wantOK)
				}
			}
		})
	}

	// Unknown provider fails closed
	fc := NewHandler(NewProviderFromName("TURNSTILE", func() time.Time { return fixed }), func() time.Time { return fixed })
	payload, _ := json.Marshal(VerifyRequest{Token: "any-token", SiteCode: "TH"})
	rec := httptest.NewRecorder()
	fc.HandleVerify(rec, httptest.NewRequest(http.MethodPost, "/internal/v1/captcha/verify", bytes.NewReader(payload)))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 fail-closed for unconfigured turnstile, got %d", rec.Code)
	}
}

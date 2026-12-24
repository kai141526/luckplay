package otp

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestMockOTPSendAndLatest(t *testing.T) {
	now := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	mock := NewMockSender(true, clock)
	h := NewHandler(mock, mock, true, clock)

	payload, _ := json.Marshal(SendRequest{
		Channel:     ChannelEmailOTP,
		Destination: "  Player.One@Example.COM ",
		Code:        "482910",
		SiteCode:    "TH",
		TTLSeconds:  300,
	})
	rec := httptest.NewRecorder()
	h.HandleInternalSend(rec, httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", bytes.NewReader(payload)))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 send, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Lookup with different casing hits the same normalized destination
	getRec := httptest.NewRecorder()
	h.HandleMockLatest(getRec, httptest.NewRequest(http.MethodGet, "/mock/otp/latest?email=player.one@example.com", nil))
	if getRec.Code != http.StatusOK {
		t.Fatalf("expected 200 latest, got %d body=%s", getRec.Code, getRec.Body.String())
	}
	var env struct {
		Data struct {
			Code string `json:"code"`
		} `json:"data"`
	}
	if err := json.Unmarshal(getRec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode latest: %v", err)
	}
	if env.Data.Code != "482910" {
		t.Fatalf("code=%q want=482910", env.Data.Code)
	}

	// After expiry, mock latest returns 404
	now = now.Add(301 * time.Second)
	expRec := httptest.NewRecorder()
	h.HandleMockLatest(expRec, httptest.NewRequest(http.MethodGet, "/mock/otp/latest?email=player.one@example.com", nil))
	if expRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after expiry, got %d", expRec.Code)
	}

	// Non-devMock returns 404
	prodH := NewHandler(mock, mock, false, clock)
	prodRec := httptest.NewRecorder()
	prodH.HandleMockLatest(prodRec, httptest.NewRequest(http.MethodGet, "/mock/otp/latest?email=player.one@example.com", nil))
	if prodRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when DEV_MOCK=false, got %d", prodRec.Code)
	}

	// MaskEmail sanity check
	if got := MaskEmail("alice@example.com"); got != "al***@example.com" {
		t.Fatalf("MaskEmail=%q", got)
	}
}

func TestMockPhoneOTPWhatsAppAndSMS(t *testing.T) {
	now := time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	mock := NewMockSender(true, clock)
	h := NewHandler(mock, mock, true, clock)

	for _, ch := range []string{ChannelWhatsAppOTP, ChannelPhoneSMSOTP} {
		payload, _ := json.Marshal(SendRequest{
			Channel:     ch,
			Destination: "+66 81-234-5678",
			Code:        "739201",
			SiteCode:    "TH",
			TTLSeconds:  300,
		})
		rec := httptest.NewRecorder()
		h.HandleInternalSend(rec, httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", bytes.NewReader(payload)))
		if rec.Code != http.StatusOK {
			t.Fatalf("channel %s: expected 200 send, got %d body=%s", ch, rec.Code, rec.Body.String())
		}

		getRec := httptest.NewRecorder()
		h.HandleMockLatest(getRec, httptest.NewRequest(http.MethodGet, "/mock/otp/latest?channel="+ch+"&phone=%2B66812345678", nil))
		if getRec.Code != http.StatusOK {
			t.Fatalf("channel %s: expected 200 latest, got %d body=%s", ch, getRec.Code, getRec.Body.String())
		}
		var env struct {
			Data struct {
				Channel string `json:"channel"`
				Code    string `json:"code"`
			} `json:"data"`
		}
		if err := json.Unmarshal(getRec.Body.Bytes(), &env); err != nil {
			t.Fatalf("decode latest: %v", err)
		}
		if env.Data.Code != "739201" || env.Data.Channel != ch {
			t.Fatalf("channel=%q code=%q want=%s/739201", env.Data.Channel, env.Data.Code, ch)
		}
	}

	// Reject non-E.164 phone
	badPayload, _ := json.Marshal(SendRequest{
		Channel:     ChannelWhatsAppOTP,
		Destination: "0812345678",
		Code:        "123456",
		SiteCode:    "TH",
	})
	badRec := httptest.NewRecorder()
	h.HandleInternalSend(badRec, httptest.NewRequest(http.MethodPost, "/internal/v1/otp/send", bytes.NewReader(badPayload)))
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-E.164 phone, got %d", badRec.Code)
	}

	if got := MaskPhone("+66812345678"); got != "+66****5678" {
		t.Fatalf("MaskPhone=%q want=+66****5678", got)
	}
}

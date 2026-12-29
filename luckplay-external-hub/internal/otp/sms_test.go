package otp

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSMSV2(t *testing.T) {
	now := func() time.Time { return time.UnixMilli(1234567890000) }
	payload := SendRequest{CallingCode: "+66", Channel: ChannelPhoneSMSOTP, SiteCode: "TH", Destination: "+66812345678", Code: "001234"}
	var calls int
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		b, _ := io.ReadAll(r.Body)
		expected := fmt.Sprintf("%x", sha256.Sum256([]byte("accessKey=fixture&action=mtsend&bizType=3&ts=1234567890000&body="+string(b)+"&accessSecret=local-only")))
		if r.URL.Path != "/api/sms/mtsend_v2" || r.Method != "POST" || r.Header.Get("sign") != expected || r.Header.Get("algorithm") != "sha256" || r.Header.Get("bizType") != "3" || !strings.Contains(string(b), `"phone":"66812345678"`) || !strings.Contains(string(b), "001234") || strings.Contains(string(b), "local-only") {
			t.Error("incorrect signed request")
		}
		switch calls {
		case 1:
			fmt.Fprint(w, `{"code":"0","messageid":"example"}`)
		case 2:
			fmt.Fprint(w, `{"code":"27","result":"untrusted response"}`)
		case 3:
			w.Header().Set("Location", "/other")
			w.WriteHeader(307)
		default:
			t.Error("unexpected retry")
		}
	}))
	defer srv.Close()
	cfg := SMSConfig{Enabled: true, Provider: "UEASYTEL", BaseURL: srv.URL, AccessKey: "fixture", AccessSecret: "local-only", AppKey: "test-app"}
	router := NewRouter(cfg, false, nil, now).(channelRouter)
	router.sms.(*ueasySMS).client.Transport = srv.Client().Transport
	out, err := router.Send(context.Background(), payload)
	if err != nil || out.MessageID != "example" {
		t.Fatal(err)
	}
	for _, want := range []error{errSMSRejected, errSMSUnknown} {
		if _, err := router.Send(context.Background(), payload); err != want {
			t.Fatal(err)
		}
	}
	for _, invalid := range []string{"http://example.invalid", "https://user@example.invalid", ""} {
		cfg.BaseURL = invalid
		if _, err := NewRouter(cfg, false, nil, now).Send(context.Background(), payload); err != errSMSUnavailable {
			t.Fatal(err)
		}
	}
	cfg.BaseURL = srv.URL
	cfg.AccessSecret = ""
	if _, err := NewRouter(cfg, false, nil, now).Send(context.Background(), payload); err != errSMSUnavailable {
		t.Fatal(err)
	}
	cfg.Enabled = false
	if _, err := NewRouter(cfg, false, nil, now).Send(context.Background(), payload); err != errSMSUnavailable {
		t.Fatal(err)
	}
}

func TestCrossSiteProbe(t *testing.T) {
	ctx := context.Background()
	req := SendRequest{SenderID: "Example", TimeoutMS: 2500, Channel: ChannelPhoneSMSOTP, SiteCode: "TH", CallingCode: "+60", Destination: "+60123456789", AdminTest: true}
	mock := NewMockSender(true, time.Now)
	out, err := NewRouter(SMSConfig{}, true, mock, time.Now).Send(ctx, req)
	if _, found := mock.Latest(req.Channel, req.Destination); found || err != nil || out.Provider != "MOCK" {
		t.Fatal("mock probe should not issue OTP", err)
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), `"sourceAddress":"Example"`) {
			t.Error("sender override missing")
		}
		if !strings.Contains(string(body), testContent) || !strings.Contains(string(body), "60123456789") {
			t.Error("wrong probe content or destination")
		}
		fmt.Fprint(w, `{"code":"0","messageid":"probe"}`)
	}))
	defer srv.Close()
	cfg := SMSConfig{Enabled: true, Provider: "UEASYTEL", BaseURL: srv.URL, AccessKey: "fixture", AccessSecret: "fixture", AppKey: "fixture"}
	router := NewRouter(cfg, false, nil, time.Now).(channelRouter)
	router.sms.(*ueasySMS).client.Transport = srv.Client().Transport
	if _, err := router.Send(ctx, req); err != nil {
		t.Fatal(err)
	}
	if router.sms.(*ueasySMS).cfg.SourceAddress != "" {
		t.Fatal("shared config mutated")
	}
	req.TimeoutMS = 999
	if _, err := router.Send(ctx, req); err != errSMSUnavailable {
		t.Fatal(err)
	}
	req.TimeoutMS = 0
	for _, cc := range []string{"", "+66"} {
		req.CallingCode = cc
		if _, err := router.Send(ctx, req); err != ErrInvalidDestination {
			t.Fatal("invalid calling code accepted", err)
		}
	}
}

func TestLocalProbeGuards(t *testing.T) {
	cfg := SMSConfig{BaseURL: "http://api.ueasytel.com", AccessKey: "fixture", AppKey: "fixture"}
	if err := SendLocalProbe(context.Background(), cfg, "+66812345678"); err != errSMSUnavailable {
		t.Fatal(err)
	}
	cfg.AccessSecret = "fixture"
	if err := SendLocalProbe(context.Background(), cfg, "+66812345678,+66812345679"); err != ErrInvalidDestination {
		t.Fatal(err)
	}
	cfg.BaseURL += ".example.invalid"
	if err := SendLocalProbe(context.Background(), cfg, "+66812345678"); err != errSMSUnavailable {
		t.Fatal(err)
	}
}

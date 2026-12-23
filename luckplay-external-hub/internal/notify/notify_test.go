package notify

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

type fakeLiveAdapter struct {
	code     string
	probeErr error
	sendErr  error
	sendID   string
}

func (f *fakeLiveAdapter) ChannelCode() string { return f.code }
func (f *fakeLiveAdapter) Probe(_ context.Context, _ func(string) string) error {
	return f.probeErr
}
func (f *fakeLiveAdapter) Send(_ context.Context, _ DispatchRequest, _ func(string) string) (string, error) {
	if f.sendErr != nil {
		return "", f.sendErr
	}
	return f.sendID, nil
}

func TestProbeMissingEnvVarsNeverLeaksValues(t *testing.T) {
	env := map[string]string{
		"WA_CLOUD_ACCESS_TOKEN": "super-secret-token-value-999",
		// WA_PHONE_NUMBER_ID & WA_DEFAULT_TO intentionally missing
	}
	svc := NewService(func(k string) string { return env[k] }, func() time.Time {
		return time.Date(2026, 12, 23, 15, 0, 0, 0, time.UTC)
	})

	res, err := svc.Probe(context.Background(), ChannelWhatsApp, ProbeRequest{AdapterMode: ModeLive})
	if err != nil {
		t.Fatalf("Probe unexpected err: %v", err)
	}
	if res.OK || res.HealthStatus != HealthUnavailable {
		t.Fatalf("expected UNAVAILABLE when env vars missing, got %+v", res)
	}
	if len(res.MissingEnvVars) != 2 {
		t.Fatalf("expected 2 missing env vars, got %v", res.MissingEnvVars)
	}
	if strings.Contains(res.Reason, "super-secret-token-value-999") {
		t.Fatalf("secret value leaked in probe reason: %s", res.Reason)
	}
	if !strings.Contains(res.Reason, "WA_PHONE_NUMBER_ID") || !strings.Contains(res.Reason, "WA_DEFAULT_TO") {
		t.Fatalf("expected missing var names in reason, got: %s", res.Reason)
	}
}

func TestProbeAndDispatchLiveAdapterSuccessAndFailure(t *testing.T) {
	env := map[string]string{
		"TG_BOT_TOKEN": "tg-token-secret",
		"TG_CHAT_ID":   "-100123456",
	}
	svc := NewService(func(k string) string { return env[k] }, nil)

	// Missing live adapter -> UNAVAILABLE
	res, err := svc.Probe(context.Background(), ChannelTelegram, ProbeRequest{AdapterMode: ModeLive})
	if err != nil || res.OK || res.HealthStatus != HealthUnavailable {
		t.Fatalf("expected UNAVAILABLE when no live adapter registered, got %+v err=%v", res, err)
	}

	// Register healthy live adapter -> READY
	svc.RegisterLiveAdapter(&fakeLiveAdapter{code: ChannelTelegram, sendID: "tg-msg-42"})
	res, err = svc.Probe(context.Background(), ChannelTelegram, ProbeRequest{AdapterMode: ModeLive})
	if err != nil || !res.OK || res.HealthStatus != HealthReady {
		t.Fatalf("expected READY with live adapter, got %+v err=%v", res, err)
	}

	dres, err := svc.Dispatch(context.Background(), DispatchRequest{
		ChannelCode: ChannelTelegram,
		AdapterMode: ModeLive,
		AlertID:     "9001",
		SiteCode:    "TH",
		Severity:    "CRITICAL",
		Title:       "【暴跌熔断】测试告警",
		Body:        "卡包 PACK-TH-001 已硬停",
		RefID:       "PACK-TH-001",
		DeepLinkURL: "https://admin.luckplay.internal/?view=ops-notifications&alert_id=9001",
	})
	if err != nil || dres.Status != DispatchSent || dres.ProviderMsgID != "tg-msg-42" {
		t.Fatalf("expected SENT via live adapter, got %+v err=%v", dres, err)
	}

	// Failing live adapter marks channel_unavailable=true
	svc.RegisterLiveAdapter(&fakeLiveAdapter{code: ChannelTelegram, probeErr: errors.New("401 unauthorized"), sendErr: errors.New("401 unauthorized")})
	res, _ = svc.Probe(context.Background(), ChannelTelegram, ProbeRequest{AdapterMode: ModeLive})
	if res.OK || res.HealthStatus != HealthUnavailable {
		t.Fatalf("expected UNAVAILABLE on probe failure, got %+v", res)
	}
	dres, err = svc.Dispatch(context.Background(), DispatchRequest{
		ChannelCode: ChannelTelegram,
		AdapterMode: ModeLive,
		Title:       "Crash",
		Body:        "Pack halted",
	})
	if err != nil || dres.Status != DispatchFailed || !dres.ChannelUnavailable {
		t.Fatalf("expected FAILED + ChannelUnavailable, got %+v err=%v", dres, err)
	}
}

func TestDispatchRejectsPlayerPIIAndSupportsMockSandbox(t *testing.T) {
	svc := NewService(func(string) string { return "" }, nil)

	// Raw email forbidden
	_, err := svc.Dispatch(context.Background(), DispatchRequest{
		ChannelCode: ChannelWhatsApp,
		AdapterMode: ModeMockSandbox,
		Title:       "User alert",
		Body:        "Player alice@example.com triggered alert",
	})
	if !errors.Is(err, ErrPIIDetected) {
		t.Fatalf("expected ErrPIIDetected for raw email, got %v", err)
	}

	// Raw phone forbidden
	_, err = svc.Dispatch(context.Background(), DispatchRequest{
		ChannelCode: ChannelWhatsApp,
		AdapterMode: ModeMockSandbox,
		Title:       "User alert",
		Body:        "Call +66812345678 now",
	})
	if !errors.Is(err, ErrPIIDetected) {
		t.Fatalf("expected ErrPIIDetected for raw phone, got %v", err)
	}

	// Clean sanitized payload succeeds in MOCK_SANDBOX
	res, err := svc.Dispatch(context.Background(), DispatchRequest{
		ChannelCode: ChannelWhatsApp,
		AdapterMode: ModeMockSandbox,
		AlertID:     "9002",
		SiteCode:    "TH",
		Severity:    "CRITICAL",
		Title:       "【暴跌熔断】喷火龙 ex SAR",
		Body:        "卡包 PACK-TH-001 已硬停，请点击深链进站内处理",
		RefID:       "PACK-TH-001",
		DeepLinkURL: "https://admin.luckplay.internal/?view=ops-notifications&alert_id=9002",
	})
	if err != nil || res.Status != DispatchMockSent || !strings.Contains(res.PreviewText, "PACK-TH-001") {
		t.Fatalf("expected MOCK_SENT with preview, got %+v err=%v", res, err)
	}
}

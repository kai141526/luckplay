package payment

import (
	"context"
	"testing"
	"time"
)

func TestMockPayoutDispatchSimulateAndQuery(t *testing.T) {
	pub := NewMemoryPublisher()
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	svc := NewMockPayoutService("http://127.0.0.1:18711", pub, func() time.Time { return now })

	resp, err := svc.Dispatch(context.Background(), DispatchPayoutRequest{
		ProviderRequestNo: "CSH20261223AAA-L1-A1",
		OrderNo:           "CSH20261223AAA",
		LegNo:             "CSH20261223AAA-L1",
		SiteCode:          "TH",
		Rail:              "FIAT",
		ChannelCode:       "TH_BANK",
		MaskedLabel:       "KBANK ****4821",
		DestHMAC:          "abc123",
		ProviderTokenRef:  "ptok_v1_test",
		WireCurrency:      "THB",
		WireAmountMinor:   45000,
	})
	if err != nil {
		t.Fatalf("dispatch failed: %v", err)
	}
	if resp.Status != "DISPATCHED" || resp.ProviderCode != ProviderMockPayout {
		t.Fatalf("unexpected dispatch response: %+v", resp)
	}

	// Idempotent redispatch returns existing record
	resp2, err := svc.Dispatch(context.Background(), DispatchPayoutRequest{
		ProviderRequestNo: "CSH20261223AAA-L1-A1",
		SiteCode:          "TH",
		Rail:              "FIAT",
		ChannelCode:       "TH_BANK",
		WireCurrency:      "THB",
		WireAmountMinor:   45000,
	})
	if err != nil || resp2.ProviderRequestNo != resp.ProviderRequestNo {
		t.Fatalf("idempotent dispatch failed: %v", err)
	}

	// Simulate UNKNOWN then silent RESOLVE_SUCCEED_NO_CALLBACK for reconcile
	if _, pubCnt, err := svc.Simulate(context.Background(), "CSH20261223AAA-L1-A1", "TIMEOUT_UNKNOWN", ""); err != nil || pubCnt != 1 {
		t.Fatalf("simulate unknown failed: err=%v cnt=%d", err, pubCnt)
	}
	if _, pubCnt, err := svc.Simulate(context.Background(), "CSH20261223AAA-L1-A1", "RESOLVE_SUCCEED_NO_CALLBACK", ""); err != nil || pubCnt != 0 {
		t.Fatalf("silent resolve failed: err=%v cnt=%d", err, pubCnt)
	}
	q, err := svc.Query("CSH20261223AAA-L1-A1")
	if err != nil || q.Status != "SUCCEEDED" || q.ProviderTxID == "" {
		t.Fatalf("query after silent resolve mismatch: %+v err=%v", q, err)
	}
	if len(pub.PayoutEvents()) != 1 || pub.PayoutEvents()[0].Status != "UNKNOWN" {
		t.Fatalf("unexpected payout events: %+v", pub.PayoutEvents())
	}
}

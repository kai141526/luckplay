package oracle

import (
	"context"
	"errors"
	"testing"
	"time"

	"luckplay-external-hub/internal/payment"
)

type failingProvider struct{ code string }

func (f failingProvider) SourceCode() string { return f.code }
func (f failingProvider) Mode() string       { return ModeLive }
func (f failingProvider) IsAuthorized() bool { return true }
func (f failingProvider) FetchBatch(_ context.Context, _ []FetchItem) ([]RawQuote, error) {
	return nil, errors.New("upstream 503 timeout")
}

func TestOracleStreamIsolationAndFaultIsolation(t *testing.T) {
	if StreamOracleQuotes == payment.StreamPayinCallbacks || StreamOracleQuotes == payment.StreamPayoutCallbacks {
		t.Fatalf("oracle stream must be physically isolated from payment callback streams")
	}

	now := time.Date(2026, 6, 15, 0, 5, 0, 0, time.UTC)
	pub := NewMemoryPublisher()
	svc := NewService(true, pub, func() time.Time { return now })
	// Simulate SNKRDUNK failing while YUYUTEI & PRICECHARTING succeed
	svc.RegisterProvider(failingProvider{code: SourceSnkrdunk})

	res, err := svc.FetchAndPublish(context.Background(), FetchBatchRequest{
		BatchNo:       "ORC20260615TEST01",
		SourceScope:   "ALL",
		PublishToNATS: true,
		ItemsBySource: map[string][]FetchItem{
			SourceYuyuTei: {
				{SKUID: "101", SKUCode: "PKM-JP-001", SKUType: "RAW_CARD", PrintLang: "JA", BaseFMVMicroUSD: 20_000_000, ExternalKey: "sv2a/001"},
				{SKUID: "102", SKUCode: "PKM-BOX-01", SKUType: "SEALED_BOX", PrintLang: "JA", BaseFMVMicroUSD: 80_000_000, ExternalKey: "ignored"},
			},
			SourceSnkrdunk: {
				{SKUID: "103", SKUCode: "PKM-JP-PSA10", SKUType: "GRADED_CARD", PrintLang: "JA", GradeEntity: "PSA", GradeScore: 100, BaseFMVMicroUSD: 120_000_000, ExternalKey: "SW---871034"},
			},
			SourcePriceCharting: {
				{SKUID: "104", SKUCode: "PKM-EN-001", SKUType: "RAW_CARD", PrintLang: "EN", BaseFMVMicroUSD: 45_000_000, ExternalKey: "pc-12345"},
			},
		},
	})
	if err != nil {
		t.Fatalf("FetchAndPublish unexpected err: %v", err)
	}
	if res.SkippedNonCard != 1 {
		t.Fatalf("expected 1 sealed box skipped, got %d", res.SkippedNonCard)
	}
	if res.FailedSources[SourceSnkrdunk] == "" {
		t.Fatalf("expected SNKRDUNK failure to be recorded in FailedSources")
	}
	if len(res.Quotes) != 2 {
		t.Fatalf("expected 2 quotes from unaffected sources (YUYUTEI + PRICECHARTING), got %d", len(res.Quotes))
	}
	if len(pub.Messages) != 3 {
		t.Fatalf("expected 3 published per-source records (2 ok + 1 error isolation notice), got %d", len(pub.Messages))
	}
	for _, rec := range pub.Messages {
		if rec.Stream != StreamOracleQuotes {
			t.Fatalf("published to wrong stream: %s", rec.Stream)
		}
		if rec.Subject != SubjectForSource(rec.Message.SourceCode) {
			t.Fatalf("unexpected subject %s for source %s", rec.Subject, rec.Message.SourceCode)
		}
	}
}

func TestUnauthorizedSourcesZeroOutboundCalls(t *testing.T) {
	pub := NewMemoryPublisher()
	svc := NewService(false, pub, nil) // devMock = false -> all 5 sources are UnauthorizedStub
	res, err := svc.FetchAndPublish(context.Background(), FetchBatchRequest{
		BatchNo:     "ORC20260615UNAUTH",
		SourceScope: "ALL",
		ItemsBySource: map[string][]FetchItem{
			SourceYuyuTei: {{SKUID: "101", SKUType: "RAW_CARD", ExternalKey: "op17/10157"}},
		},
	})
	if err != nil {
		t.Fatalf("expected graceful per-source isolation, got err=%v", err)
	}
	if len(res.Quotes) != 0 || res.FailedSources[SourceYuyuTei] == "" {
		t.Fatalf("unauthorized source must produce 0 quotes and report unauthorized failure: %+v", res)
	}
}

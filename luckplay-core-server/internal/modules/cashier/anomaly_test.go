package cashier

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/platform/idgen"
)

type stubQueryablePayinHub struct {
	stubPayinHub
	queryResp HubQueryPayinResponse
	queryErr  error
}

func (s *stubQueryablePayinHub) QueryPayin(_ context.Context, attemptNo string) (HubQueryPayinResponse, error) {
	if s.queryErr != nil {
		return HubQueryPayinResponse{}, s.queryErr
	}
	res := s.queryResp
	if res.AttemptNo == "" {
		res.AttemptNo = attemptNo
	}
	return res, nil
}

func TestPaymentAnomalyLifecycle_ListQueryResolveAndIdempotency(t *testing.T) {
	ctx := context.Background()
	gen, _ := idgen.NewGenerator(2)
	now := time.Date(2026, 12, 24, 15, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }

	cfg := &stubConfigProvider{
		sites: map[string]SiteContext{
			"TH": {SiteCode: "TH", Currency: "THB", DisplaySymbol: "฿", DisplayDecimals: 2, IANATimezone: "Asia/Bangkok"},
		},
		topupPol: map[string]TopupPolicyConfig{
			"TH": {
				Enabled:         true,
				QuoteTTLSeconds: 900,
				Channels: []TopupChannelConfig{
					{ChannelCode: "TH_PROMPTPAY", Rail: ledger.RailFiat, WireCurrency: "THB", Enabled: true, MinCreditMinor: 1000, MaxCreditMinor: 5000000},
				},
			},
		},
		fxRates: map[string]FXSnapshot{
			"TH": {ID: 1, Version: 1, BuyRateMicro: 35_000_000, SellRateMicro: 35_500_000},
		},
	}

	repo := NewMemoryRepository()
	userID := idgen.ID(70001)
	repo.SeedUser(userID, "LP-USER-ANOM01", "TH", "THB", false)

	hub := &stubQueryablePayinHub{
		queryResp: HubQueryPayinResponse{
			ProviderCode:    "MOCK_PAYIN",
			ProviderOrderNo: "MOCK-ORD-1",
			ProviderTxID:    "MOCK-TX-LATE-001",
			Status:          "PAID",
			WireCurrency:    "THB",
			WireAmountMinor: 50000,
			PaidAtUTC:       now.Add(20 * time.Minute).Format(time.RFC3339),
		},
	}
	svc := NewService(repo, cfg, hub, gen, clock)

	// 1. Create attempt, let it expire, then deliver a late SUCCEEDED callback -> LATE_PAID_REFUND_PENDING
	att, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID:            userID,
		UserPublicUID:     "LP-USER-ANOM01",
		SiteCode:          "TH",
		ChannelCode:       "TH_PROMPTPAY",
		CreditAmountMinor: 50000,
		IdempotencyKey:    "idem-late-001",
	})
	if err != nil {
		t.Fatalf("CreateTopup failed: %v", err)
	}
	if err := repo.MarkAttemptExpiredTx(ctx, att.ID, "sys:sweeper", now.Add(16*time.Minute)); err != nil {
		t.Fatalf("MarkAttemptExpiredTx failed: %v", err)
	}
	now = now.Add(20 * time.Minute)
	outcome, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		EventID:         "ev-late-001",
		ProviderCode:    att.ProviderCode,
		ProviderTxID:    "MOCK-TX-LATE-001",
		AttemptNo:       att.AttemptNo,
		SiteCode:        "TH",
		Rail:            string(ledger.RailFiat),
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: 50000,
		Status:          "SUCCEEDED",
		PaidAtUTC:       now.Format(time.RFC3339),
		PublishedAtUTC:  now.Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("ProcessPayinCallback failed: %v", err)
	}
	if outcome.FinalStatus != StatusLatePaidRefundPending {
		t.Fatalf("expected LATE_PAID_REFUND_PENDING, got %s", outcome.FinalStatus)
	}

	// 2. Create a second attempt and deliver tampered wire amount -> AMOUNT_MISMATCH_HOLD
	att2, err := svc.CreateTopup(ctx, CreateTopupInput{
		UserID:            userID,
		UserPublicUID:     "LP-USER-ANOM01",
		SiteCode:          "TH",
		ChannelCode:       "TH_PROMPTPAY",
		CreditAmountMinor: 30000,
		IdempotencyKey:    "idem-mismatch-002",
	})
	if err != nil {
		t.Fatalf("CreateTopup 2 failed: %v", err)
	}
	outcome2, err := svc.ProcessPayinCallback(ctx, PayinCallbackMessage{
		EventID:         "ev-mismatch-002",
		ProviderCode:    att2.ProviderCode,
		ProviderTxID:    "MOCK-TX-MISMATCH-002",
		AttemptNo:       att2.AttemptNo,
		SiteCode:        "TH",
		Rail:            string(ledger.RailFiat),
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: 29900, // tampered
		Status:          "SUCCEEDED",
		PaidAtUTC:       now.Format(time.RFC3339),
		PublishedAtUTC:  now.Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("ProcessPayinCallback 2 failed: %v", err)
	}
	if outcome2.FinalStatus != StatusAmountMismatchHold {
		t.Fatalf("expected AMOUNT_MISMATCH_HOLD, got %s", outcome2.FinalStatus)
	}

	// 3. List anomalies & verify summary KPIs
	listResp, err := svc.ListAdminPaymentAnomalies(ctx, ListPaymentAnomaliesFilter{
		SiteCode:   "TH",
		Status:     "ALL_ANOMALIES",
		Resolution: "UNRESOLVED",
		Limit:      20,
	})
	if err != nil {
		t.Fatalf("ListAdminPaymentAnomalies failed: %v", err)
	}
	if listResp.Summary.PendingLatePaidCount != 1 || listResp.Summary.PendingMismatchCount != 1 || listResp.Summary.ResolvedCount != 0 {
		t.Fatalf("unexpected summary: %+v", listResp.Summary)
	}
	if len(listResp.Items) != 2 {
		t.Fatalf("expected 2 anomaly items, got %d", len(listResp.Items))
	}

	// 4. Query provider via Zone 3 S2S stub
	qRes, err := svc.QueryPayinFromProvider(ctx, att.ID, func(s string) bool { return s == "TH" })
	if err != nil {
		t.Fatalf("QueryPayinFromProvider failed: %v", err)
	}
	if qRes.ProviderResult.Status != "PAID" || qRes.ProviderResult.ProviderTxID != "MOCK-TX-LATE-001" {
		t.Fatalf("unexpected provider query result: %+v", qRes)
	}

	// 5. Validation guard: MANUAL_REFUND_COMPLETED requires refund_tx_ref & >0 amount
	_, err = svc.ResolvePaymentAnomaly(ctx, ResolvePaymentAnomalyInput{
		AttemptID:        att.ID,
		ResolutionAction: ResolutionActionManualRefund,
		RefundTxRef:      "",
		RefundAmountMinor: 50000,
		ResolutionNote:   "已完成通道原路退款核销",
		OperatorID:       10001,
		Actor:            "op:10001",
	}, func(string) bool { return true })
	if !errors.Is(err, ErrInvalidResolutionInput) {
		t.Fatalf("expected ErrInvalidResolutionInput for missing refund_tx_ref, got %v", err)
	}

	// 6. Successful closeout with provider snapshot
	snapBytes, _ := json.Marshal(qRes)
	rec, err := svc.ResolvePaymentAnomaly(ctx, ResolvePaymentAnomalyInput{
		AttemptID:                 att.ID,
		ResolutionAction:          ResolutionActionManualRefund,
		RefundTxRef:               "RF-TOPPAY-20261224-001",
		RefundCurrency:            "THB",
		RefundAmountMinor:         50000,
		ResolutionNote:            "已在 TopPay 商户后台原路退回迟到款项 500.00 THB",
		ProviderQuerySnapshotJSON: snapBytes,
		OperatorID:                10001,
		Actor:                     "op:10001",
	}, func(string) bool { return true })
	if err != nil {
		t.Fatalf("ResolvePaymentAnomaly failed: %v", err)
	}
	if rec.RefundTxRef != "RF-TOPPAY-20261224-001" || rec.AnomalyStatusSnapshot != StatusLatePaidRefundPending {
		t.Fatalf("unexpected resolution record: %+v", rec)
	}

	// 7. Double-resolve MUST fail with ErrAnomalyAlreadyResolved
	_, err = svc.ResolvePaymentAnomaly(ctx, ResolvePaymentAnomalyInput{
		AttemptID:         att.ID,
		ResolutionAction:  ResolutionActionManualRefund,
		RefundTxRef:       "RF-DUP",
		RefundCurrency:    "THB",
		RefundAmountMinor: 50000,
		ResolutionNote:    "重复核销拦截测试",
		OperatorID:        10001,
		Actor:             "op:10001",
	}, func(string) bool { return true })
	if !errors.Is(err, ErrAnomalyAlreadyResolved) {
		t.Fatalf("expected ErrAnomalyAlreadyResolved, got %v", err)
	}

	// 8. Re-check summary after 1 resolution
	listAfter, err := svc.ListAdminPaymentAnomalies(ctx, ListPaymentAnomaliesFilter{
		SiteCode:   "TH",
		Status:     "ALL_ANOMALIES",
		Resolution: "UNRESOLVED",
		Limit:      20,
	})
	if err != nil {
		t.Fatalf("ListAdminPaymentAnomalies after resolve failed: %v", err)
	}
	if listAfter.Summary.PendingLatePaidCount != 0 || listAfter.Summary.PendingMismatchCount != 1 || listAfter.Summary.ResolvedCount != 1 {
		t.Fatalf("unexpected summary after resolve: %+v", listAfter.Summary)
	}
	if len(listAfter.Items) != 1 || listAfter.Items[0].Attempt.ID != att2.ID {
		t.Fatalf("expected only unresolved att2 remaining, got %+v", listAfter.Items)
	}
}

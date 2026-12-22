package payment

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestMockPayinCreateAndSimulateScenarios(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	pub := NewMemoryPublisher()
	svc := NewMockPayinService("http://127.0.0.1:18711", pub, func() time.Time { return fixed })
	h := NewHandler(svc, true, func() time.Time { return fixed })

	mux := http.NewServeMux()
	mux.HandleFunc("POST /internal/v1/payin/create", h.HandleInternalCreate)
	mux.HandleFunc("GET /mock/cashier/{attempt_no}", h.HandleMockCashierPage)
	mux.HandleFunc("POST /mock/cashier/{attempt_no}/simulate", h.HandleMockSimulate)

	createPayload, _ := json.Marshal(CreatePayinRequest{
		AttemptNo:       "PAY20261222001",
		SiteCode:        "TH",
		Purpose:         "TOPUP",
		Rail:            "FIAT",
		ChannelCode:     "TH_PROMPTPAY",
		WireCurrency:    "THB",
		WireAmountMinor: 100000,
		PayExpiresAtUTC: fixed.Add(15 * time.Minute).Format(time.RFC3339),
	})
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/internal/v1/payin/create", bytes.NewReader(createPayload)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "/mock/cashier/PAY20261222001") {
		t.Fatalf("create failed: %d %s", rec.Code, rec.Body.String())
	}

	// Render HTML cashier page
	pageRec := httptest.NewRecorder()
	mux.ServeHTTP(pageRec, httptest.NewRequest(http.MethodGet, "/mock/cashier/PAY20261222001", nil))
	if pageRec.Code != http.StatusOK || !strings.Contains(pageRec.Body.String(), "Simulate SUCCESS") {
		t.Fatalf("mock cashier page failed: %d", pageRec.Code)
	}

	// Simulate duplicate_5x -> 5 events with same provider_tx_id
	simReq := httptest.NewRequest(http.MethodPost, "/mock/cashier/PAY20261222001/simulate", bytes.NewBufferString(`{"action":"duplicate_5x"}`))
	simReq.Header.Set("Content-Type", "application/json")
	simRec := httptest.NewRecorder()
	mux.ServeHTTP(simRec, simReq)
	if simRec.Code != http.StatusOK {
		t.Fatalf("simulate duplicate_5x failed: %d %s", simRec.Code, simRec.Body.String())
	}
	if len(pub.Events()) != 5 {
		t.Fatalf("expected 5 published events, got %d", len(pub.Events()))
	}
	firstTx := pub.Events()[0].ProviderTxID
	for i, ev := range pub.Events() {
		if ev.ProviderTxID != firstTx {
			t.Fatalf("event %d tx=%q want %q", i, ev.ProviderTxID, firstTx)
		}
	}

	// Simulate late_paid -> paid_at > expires_at
	lateReq := httptest.NewRequest(http.MethodPost, "/mock/cashier/PAY20261222001/simulate", bytes.NewBufferString(`{"action":"late_paid"}`))
	lateReq.Header.Set("Content-Type", "application/json")
	lateRec := httptest.NewRecorder()
	mux.ServeHTTP(lateRec, lateReq)
	if lateRec.Code != http.StatusOK {
		t.Fatalf("simulate late_paid failed: %d", lateRec.Code)
	}
	lastEv := pub.Events()[len(pub.Events())-1]
	paidAt, _ := time.Parse(time.RFC3339, lastEv.PaidAtUTC)
	if !paidAt.After(fixed.Add(15 * time.Minute)) {
		t.Fatalf("expected late paid_at > expires_at, got %v", paidAt)
	}

	// Non-devMock hides /mock/cashier/*
	prodH := NewHandler(svc, false, func() time.Time { return fixed })
	prodRec := httptest.NewRecorder()
	prodReq := httptest.NewRequest(http.MethodGet, "/mock/cashier/PAY20261222001", nil)
	prodReq.SetPathValue("attempt_no", "PAY20261222001")
	prodH.HandleMockCashierPage(prodRec, prodReq)
	if prodRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when DEV_MOCK=false, got %d", prodRec.Code)
	}
}

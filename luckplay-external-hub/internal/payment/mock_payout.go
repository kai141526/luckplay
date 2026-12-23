package payment

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	ErrInvalidPayoutRequest = errors.New("invalid payout dispatch request")
	ErrPayoutNotFound       = errors.New("mock payout attempt not found")
)

type DispatchPayoutRequest struct {
	ProviderRequestNo string `json:"provider_request_no"`
	OrderNo           string `json:"order_no"`
	LegNo             string `json:"leg_no"`
	SiteCode          string `json:"site_code"`
	Rail              string `json:"rail"`
	ChannelCode       string `json:"channel_code"`
	Network           string `json:"network,omitempty"`
	MaskedLabel       string `json:"masked_label"`
	DestHMAC          string `json:"dest_hmac"`
	ProviderTokenRef  string `json:"provider_token_ref"`
	WireCurrency      string `json:"wire_currency"`
	WireAmountMinor   int64  `json:"wire_amount_minor"`
}

type DispatchPayoutResponse struct {
	ProviderCode      string `json:"provider_code"`
	ProviderRequestNo string `json:"provider_request_no"`
	ProviderTxID      string `json:"provider_tx_id,omitempty"`
	Status            string `json:"status"`
	ConsoleURL        string `json:"console_url"`
}

type QueryPayoutResponse struct {
	ProviderCode      string `json:"provider_code"`
	ProviderRequestNo string `json:"provider_request_no"`
	ProviderTxID      string `json:"provider_tx_id,omitempty"`
	Status            string `json:"status"`
	WireCurrency      string `json:"wire_currency"`
	WireAmountMinor   int64  `json:"wire_amount_minor"`
	FailureCode       string `json:"failure_code,omitempty"`
	FailureReason     string `json:"failure_reason,omitempty"`
	FinalizedAtUTC    string `json:"finalized_at_utc,omitempty"`
}

type MockPayoutRecord struct {
	ProviderCode      string    `json:"provider_code"`
	ProviderRequestNo string    `json:"provider_request_no"`
	ProviderTxID      string    `json:"provider_tx_id,omitempty"`
	OrderNo           string    `json:"order_no"`
	LegNo             string    `json:"leg_no"`
	SiteCode          string    `json:"site_code"`
	Rail              string    `json:"rail"`
	ChannelCode       string    `json:"channel_code"`
	Network           string    `json:"network,omitempty"`
	MaskedLabel       string    `json:"masked_label"`
	WireCurrency      string    `json:"wire_currency"`
	WireAmountMinor   int64     `json:"wire_amount_minor"`
	Status            string    `json:"status"` // DISPATCHED | UNKNOWN | SUCCEEDED | FAILED_CONFIRMED
	FailureCode       string    `json:"failure_code,omitempty"`
	FailureReason     string    `json:"failure_reason,omitempty"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
	FinalizedAt       *time.Time `json:"finalized_at,omitempty"`
}

type MockPayoutService struct {
	mu            sync.RWMutex
	publicBaseURL string
	publisher     CallbackPublisher
	clock         func() time.Time
	seq           int64
	records       map[string]MockPayoutRecord
}

func NewMockPayoutService(publicBaseURL string, publisher CallbackPublisher, clock func() time.Time) *MockPayoutService {
	if strings.TrimSpace(publicBaseURL) == "" {
		publicBaseURL = "http://127.0.0.1:18711"
	}
	if publisher == nil {
		publisher = NewMemoryPublisher()
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MockPayoutService{
		publicBaseURL: strings.TrimRight(strings.TrimSpace(publicBaseURL), "/"),
		publisher:     publisher,
		clock:         clock,
		records:       make(map[string]MockPayoutRecord),
	}
}

func (s *MockPayoutService) Dispatch(_ context.Context, req DispatchPayoutRequest) (DispatchPayoutResponse, error) {
	reqNo := strings.TrimSpace(req.ProviderRequestNo)
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	rail := strings.ToUpper(strings.TrimSpace(req.Rail))
	ch := strings.ToUpper(strings.TrimSpace(req.ChannelCode))
	cur := strings.ToUpper(strings.TrimSpace(req.WireCurrency))
	if reqNo == "" || site == "" || (rail != "FIAT" && rail != "CRYPTO_USDT") || ch == "" || len(cur) != 3 || req.WireAmountMinor <= 0 {
		return DispatchPayoutResponse{}, ErrInvalidPayoutRequest
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if existing, ok := s.records[reqNo]; ok {
		return DispatchPayoutResponse{
			ProviderCode:      existing.ProviderCode,
			ProviderRequestNo: existing.ProviderRequestNo,
			ProviderTxID:      existing.ProviderTxID,
			Status:            existing.Status,
			ConsoleURL:        s.publicBaseURL + "/mock/payout",
		}, nil
	}
	now := s.clock().UTC()
	rec := MockPayoutRecord{
		ProviderCode:      ProviderMockPayout,
		ProviderRequestNo: reqNo,
		OrderNo:           strings.TrimSpace(req.OrderNo),
		LegNo:             strings.TrimSpace(req.LegNo),
		SiteCode:          site,
		Rail:              rail,
		ChannelCode:       ch,
		Network:           strings.ToUpper(strings.TrimSpace(req.Network)),
		MaskedLabel:       strings.TrimSpace(req.MaskedLabel),
		WireCurrency:      cur,
		WireAmountMinor:   req.WireAmountMinor,
		Status:            "DISPATCHED",
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	s.records[reqNo] = rec
	return DispatchPayoutResponse{
		ProviderCode:      rec.ProviderCode,
		ProviderRequestNo: rec.ProviderRequestNo,
		Status:            rec.Status,
		ConsoleURL:        s.publicBaseURL + "/mock/payout",
	}, nil
}

func (s *MockPayoutService) Query(providerRequestNo string) (QueryPayoutResponse, error) {
	s.mu.RLock()
	rec, ok := s.records[strings.TrimSpace(providerRequestNo)]
	s.mu.RUnlock()
	if !ok {
		return QueryPayoutResponse{}, ErrPayoutNotFound
	}
	out := QueryPayoutResponse{
		ProviderCode:      rec.ProviderCode,
		ProviderRequestNo: rec.ProviderRequestNo,
		ProviderTxID:      rec.ProviderTxID,
		Status:            rec.Status,
		WireCurrency:      rec.WireCurrency,
		WireAmountMinor:   rec.WireAmountMinor,
		FailureCode:       rec.FailureCode,
		FailureReason:     rec.FailureReason,
	}
	if rec.FinalizedAt != nil {
		out.FinalizedAtUTC = rec.FinalizedAt.UTC().Format(time.RFC3339Nano)
	}
	return out, nil
}

func (s *MockPayoutService) ListRecords() []MockPayoutRecord {
	s.mu.RLock()
	out := make([]MockPayoutRecord, 0, len(s.records))
	for _, r := range s.records {
		out = append(out, r)
	}
	s.mu.RUnlock()
	sort.Slice(out, func(i, j int) bool {
		if !out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].CreatedAt.After(out[j].CreatedAt)
		}
		return out[i].ProviderRequestNo > out[j].ProviderRequestNo
	})
	return out
}

func (s *MockPayoutService) Simulate(ctx context.Context, providerRequestNo, action, failReason string) (MockPayoutRecord, int, error) {
	reqNo := strings.TrimSpace(providerRequestNo)
	act := strings.ToUpper(strings.TrimSpace(action))
	now := s.clock().UTC()

	s.mu.Lock()
	rec, ok := s.records[reqNo]
	if !ok {
		s.mu.Unlock()
		return MockPayoutRecord{}, 0, ErrPayoutNotFound
	}
	s.seq++
	seq := s.seq

	var events []PayoutCallbackEvent
	makeEv := func(status, txID, fCode, fReason string) PayoutCallbackEvent {
		ev := PayoutCallbackEvent{
			EventID:           fmt.Sprintf("mockpayout-%s-%d-%d", reqNo, now.UnixMilli(), seq),
			ProviderCode:      rec.ProviderCode,
			ProviderRequestNo: rec.ProviderRequestNo,
			ProviderTxID:      txID,
			SiteCode:          rec.SiteCode,
			Rail:              rec.Rail,
			ChannelCode:       rec.ChannelCode,
			WireCurrency:      rec.WireCurrency,
			WireAmountMinor:   rec.WireAmountMinor,
			Status:            status,
			FailureCode:       fCode,
			FailureReason:     fReason,
			PublishedAtUTC:    now.Format(time.RFC3339Nano),
		}
		if status == "SUCCEEDED" || status == "FAILED_CONFIRMED" {
			ev.FinalizedAtUTC = now.Format(time.RFC3339Nano)
		}
		return ev
	}

	switch act {
	case "SUCCEED":
		if rec.ProviderTxID == "" {
			rec.ProviderTxID = fmt.Sprintf("MPAYOUT-TX-%d", seq)
		}
		rec.Status = "SUCCEEDED"
		rec.FailureCode = ""
		rec.FailureReason = ""
		t := now
		rec.FinalizedAt = &t
		rec.UpdatedAt = now
		events = append(events, makeEv("SUCCEEDED", rec.ProviderTxID, "", ""))
	case "DUPLICATE_SUCCEED":
		if rec.ProviderTxID == "" {
			rec.ProviderTxID = fmt.Sprintf("MPAYOUT-TX-%d", seq)
		}
		rec.Status = "SUCCEEDED"
		t := now
		rec.FinalizedAt = &t
		rec.UpdatedAt = now
		ev1 := makeEv("SUCCEEDED", rec.ProviderTxID, "", "")
		ev2 := ev1
		ev2.EventID = ev1.EventID + "-dup"
		events = append(events, ev1, ev2)
	case "FAIL":
		reason := strings.TrimSpace(failReason)
		if reason == "" {
			reason = "BENEFICIARY_ACCOUNT_INVALID"
		}
		rec.Status = "FAILED_CONFIRMED"
		rec.FailureCode = "MOCK_BANK_REJECT"
		rec.FailureReason = reason
		t := now
		rec.FinalizedAt = &t
		rec.UpdatedAt = now
		events = append(events, makeEv("FAILED_CONFIRMED", rec.ProviderTxID, rec.FailureCode, rec.FailureReason))
	case "TIMEOUT_UNKNOWN":
		rec.Status = "UNKNOWN"
		rec.FailureCode = "UPSTREAM_TIMEOUT"
		rec.FailureReason = "Upstream bank/chain acknowledgement timed out"
		rec.UpdatedAt = now
		events = append(events, makeEv("UNKNOWN", "", rec.FailureCode, rec.FailureReason))
	case "RESOLVE_SUCCEED_NO_CALLBACK":
		// Simulates lost webhook: provider query endpoint returns SUCCEEDED so Admin Reconcile can converge it.
		if rec.ProviderTxID == "" {
			rec.ProviderTxID = fmt.Sprintf("MPAYOUT-TX-%d", seq)
		}
		rec.Status = "SUCCEEDED"
		rec.FailureCode = ""
		rec.FailureReason = ""
		t := now
		rec.FinalizedAt = &t
		rec.UpdatedAt = now
	case "RESOLVE_FAIL_NO_CALLBACK":
		reason := strings.TrimSpace(failReason)
		if reason == "" {
			reason = "UPSTREAM_CONFIRMED_REJECT"
		}
		rec.Status = "FAILED_CONFIRMED"
		rec.FailureCode = "MOCK_RECONCILE_FAIL"
		rec.FailureReason = reason
		t := now
		rec.FinalizedAt = &t
		rec.UpdatedAt = now
	default:
		s.mu.Unlock()
		return MockPayoutRecord{}, 0, ErrInvalidAction
	}
	s.records[reqNo] = rec
	s.mu.Unlock()

	for _, ev := range events {
		if err := s.publisher.PublishPayoutCallback(ctx, ev); err != nil {
			return rec, 0, err
		}
	}
	return rec, len(events), nil
}

// PayoutHandler serves :18712 internal S2S payout dispatch/query and :18711 DEV_MOCK payout console.
type PayoutHandler struct {
	svc     *MockPayoutService
	devMock bool
	clock   func() time.Time
}

func NewPayoutHandler(svc *MockPayoutService, devMock bool, clock func() time.Time) *PayoutHandler {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &PayoutHandler{svc: svc, devMock: devMock, clock: clock}
}

func (h *PayoutHandler) writeJSON(w http.ResponseWriter, status int, ok bool, code, msg string, data any) {
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":             ok,
		"code":           code,
		"message":        msg,
		"server_time_ms": nowMs,
		"data":           data,
	})
}

func decodeStrictHubJSON(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("trailing JSON data")
	}
	return nil
}

func (h *PayoutHandler) HandleInternalDispatch(w http.ResponseWriter, r *http.Request) {
	var req DispatchPayoutRequest
	if err := decodeStrictHubJSON(w, r, 32*1024, &req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, false, "BAD_REQUEST", "invalid JSON", nil)
		return
	}
	resp, err := h.svc.Dispatch(r.Context(), req)
	if err != nil {
		h.writeJSON(w, http.StatusBadRequest, false, "INVALID_PAYOUT_REQUEST", err.Error(), nil)
		return
	}
	h.writeJSON(w, http.StatusOK, true, "OK", "", resp)
}

func (h *PayoutHandler) HandleInternalQuery(w http.ResponseWriter, r *http.Request) {
	reqNo := r.PathValue("provider_request_no")
	resp, err := h.svc.Query(reqNo)
	if err != nil {
		if errors.Is(err, ErrPayoutNotFound) {
			h.writeJSON(w, http.StatusNotFound, false, "NOT_FOUND", err.Error(), nil)
			return
		}
		h.writeJSON(w, http.StatusInternalServerError, false, "INTERNAL_ERROR", err.Error(), nil)
		return
	}
	h.writeJSON(w, http.StatusOK, true, "OK", "", resp)
}

func (h *PayoutHandler) HandleMockListJSON(w http.ResponseWriter, _ *http.Request) {
	if !h.devMock {
		h.writeJSON(w, http.StatusNotFound, false, "NOT_FOUND", "mock disabled", nil)
		return
	}
	h.writeJSON(w, http.StatusOK, true, "OK", "", map[string]any{"items": h.svc.ListRecords()})
}

func (h *PayoutHandler) HandleMockSimulate(w http.ResponseWriter, r *http.Request) {
	if !h.devMock {
		h.writeJSON(w, http.StatusNotFound, false, "NOT_FOUND", "mock disabled", nil)
		return
	}
	reqNo := r.PathValue("provider_request_no")
	var body struct {
		Action        string `json:"action"`
		FailureReason string `json:"failure_reason"`
	}
	if err := decodeStrictHubJSON(w, r, 16*1024, &body); err != nil {
		h.writeJSON(w, http.StatusBadRequest, false, "BAD_REQUEST", "invalid JSON", nil)
		return
	}
	rec, pubCount, err := h.svc.Simulate(r.Context(), reqNo, body.Action, body.FailureReason)
	if err != nil {
		if errors.Is(err, ErrPayoutNotFound) {
			h.writeJSON(w, http.StatusNotFound, false, "NOT_FOUND", err.Error(), nil)
			return
		}
		h.writeJSON(w, http.StatusBadRequest, false, "INVALID_ACTION", err.Error(), nil)
		return
	}
	h.writeJSON(w, http.StatusOK, true, "OK", "", map[string]any{
		"record":          rec,
		"published_count": pubCount,
	})
}

func (h *PayoutHandler) HandleMockConsolePage(w http.ResponseWriter, _ *http.Request) {
	if !h.devMock {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	records := h.svc.ListRecords()
	var rows strings.Builder
	for _, r := range records {
		rows.WriteString(fmt.Sprintf(`<tr>
			<td><code>%s</code><br><small>%s / %s</small></td>
			<td>%s · %s (%s)</td>
			<td>%s</td>
			<td><strong>%s %d</strong></td>
			<td><span class="st st-%s">%s</span><br><small>%s</small></td>
			<td>
				<button onclick="sim('%s','SUCCEED')">Success</button>
				<button onclick="sim('%s','FAIL')">Fail</button>
				<button onclick="sim('%s','TIMEOUT_UNKNOWN')">Unknown</button>
				<button onclick="sim('%s','RESOLVE_SUCCEED_NO_CALLBACK')">Resolve OK (No CB)</button>
			</td>
		</tr>`,
			html.EscapeString(r.ProviderRequestNo), html.EscapeString(r.OrderNo), html.EscapeString(r.LegNo),
			html.EscapeString(r.SiteCode), html.EscapeString(r.ChannelCode), html.EscapeString(r.Rail),
			html.EscapeString(r.MaskedLabel),
			html.EscapeString(r.WireCurrency), r.WireAmountMinor,
			html.EscapeString(r.Status), html.EscapeString(r.Status), html.EscapeString(r.FailureReason),
			html.EscapeString(r.ProviderRequestNo), html.EscapeString(r.ProviderRequestNo),
			html.EscapeString(r.ProviderRequestNo), html.EscapeString(r.ProviderRequestNo),
		))
	}
	if len(records) == 0 {
		rows.WriteString(`<tr><td colspan="6" style="text-align:center;color:#64748b;padding:24px;">No dispatched payout legs yet.</td></tr>`)
	}
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(fmt.Sprintf(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Luckplay Mock Payout Console (:18711)</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;padding:24px;margin:0}
h1{font-size:20px;margin:0 0 8px}p{color:#94a3b8;font-size:13px}
table{width:100%%;border-collapse:collapse;background:#1e293b;border-radius:10px;overflow:hidden;margin-top:16px}
th,td{padding:10px 12px;border-bottom:1px solid #334155;text-align:left;font-size:13px}
th{background:#0b1220;color:#94a3b8;text-transform:uppercase;font-size:11px}
button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:5px 9px;font-size:12px;cursor:pointer;margin-right:4px}
button:hover{opacity:.9}.st{padding:2px 8px;border-radius:999px;font-weight:700;font-size:11px}
.st-SUCCEEDED{background:#14532d;color:#86efac}.st-FAILED_CONFIRMED{background:#7f1d1d;color:#fca5a5}
.st-UNKNOWN{background:#78350f;color:#fde68a}.st-DISPATCHED{background:#1e3a8a;color:#93c5fd}
</style></head><body>
<h1>Luckplay Zone 3 · Mock Payout Console (:18711)</h1>
<p>Trigger simulated bank/USDT payout callbacks over NATS JetStream (<code>payout.callback.v1</code>) or set silent query states for Admin Reconcile verification.</p>
<table><thead><tr><th>Request / Order</th><th>Site / Channel</th><th>Destination</th><th>Wire Amount</th><th>Status</th><th>Actions</th></tr></thead><tbody>%s</tbody></table>
<script>
async function sim(reqNo, action) {
  const res = await fetch('/mock/payout/' + encodeURIComponent(reqNo) + '/simulate', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({action})
  });
  if (!res.ok) { alert('Simulate failed: ' + await res.text()); return; }
  location.reload();
}
</script></body></html>`, rows.String())))
}

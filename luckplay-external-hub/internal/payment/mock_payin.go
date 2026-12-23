package payment

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type MockCashierSession struct {
	AttemptNo       string     `json:"attempt_no"`
	ProviderCode    string     `json:"provider_code"`
	ProviderOrderNo string     `json:"provider_order_no"`
	ProviderTxID    string     `json:"provider_tx_id,omitempty"`
	SiteCode        string     `json:"site_code"`
	Purpose         string     `json:"purpose"`
	Rail            string     `json:"rail"`
	ChannelCode     string     `json:"channel_code"`
	WireCurrency    string     `json:"wire_currency"`
	WireAmountMinor int64      `json:"wire_amount_minor"`
	Status          string     `json:"status"` // PENDING | PAID | FAILED | CLOSED_UNPAID
	PaidAt          *time.Time `json:"paid_at,omitempty"`
	PayExpiresAt    time.Time  `json:"pay_expires_at"`
	CreatedAt       time.Time  `json:"created_at"`
}

type QueryPayinResponse struct {
	AttemptNo       string `json:"attempt_no"`
	ProviderCode    string `json:"provider_code"`
	ProviderOrderNo string `json:"provider_order_no"`
	ProviderTxID    string `json:"provider_tx_id,omitempty"`
	Status          string `json:"status"` // PENDING | PAID | CLOSED_UNPAID | FAILED
	WireCurrency    string `json:"wire_currency"`
	WireAmountMinor int64  `json:"wire_amount_minor"`
	PaidAtUTC       string `json:"paid_at_utc,omitempty"`
}

type SimulateResult struct {
	Action         string          `json:"action"`
	PublishedCount int             `json:"published_count"`
	Events         []CallbackEvent `json:"events"`
}

// MockPayinService stores transient mock cashier sessions in RAM and publishes callbacks to NATS JetStream.
// Invariant: Zero Zone 2 DB credentials and zero outbound HTTP calls to Zone 2.
type MockPayinService struct {
	mu            sync.RWMutex
	publicBaseURL string
	publisher     CallbackPublisher
	clock         func() time.Time
	seq           int64
	sessions      map[string]MockCashierSession
}

func NewMockPayinService(publicBaseURL string, publisher CallbackPublisher, clock func() time.Time) *MockPayinService {
	if strings.TrimSpace(publicBaseURL) == "" {
		publicBaseURL = "http://127.0.0.1:18711"
	}
	if publisher == nil {
		publisher = NewMemoryPublisher()
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MockPayinService{
		publicBaseURL: strings.TrimRight(strings.TrimSpace(publicBaseURL), "/"),
		publisher:     publisher,
		clock:         clock,
		sessions:      make(map[string]MockCashierSession),
	}
}

func (s *MockPayinService) Create(_ context.Context, req CreatePayinRequest) (CreatePayinResponse, error) {
	attemptNo := strings.TrimSpace(req.AttemptNo)
	siteCode := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	rail := strings.ToUpper(strings.TrimSpace(req.Rail))
	channel := strings.ToUpper(strings.TrimSpace(req.ChannelCode))
	currency := strings.ToUpper(strings.TrimSpace(req.WireCurrency))
	if attemptNo == "" || siteCode == "" || (rail != "FIAT" && rail != "CRYPTO_USDT") || channel == "" || len(currency) != 3 || req.WireAmountMinor <= 0 {
		return CreatePayinResponse{}, ErrInvalidPayinRequest
	}
	exp, err := time.Parse(time.RFC3339, strings.TrimSpace(req.PayExpiresAtUTC))
	if err != nil {
		return CreatePayinResponse{}, fmt.Errorf("%w: invalid pay_expires_at_utc", ErrInvalidPayinRequest)
	}
	purpose := strings.ToUpper(strings.TrimSpace(req.Purpose))
	if purpose == "" {
		purpose = "TOPUP"
	}

	now := s.clock().UTC()
	sess := MockCashierSession{
		AttemptNo:       attemptNo,
		ProviderCode:    ProviderMockPayin,
		ProviderOrderNo: "MOCKORD-" + attemptNo,
		SiteCode:        siteCode,
		Purpose:         purpose,
		Rail:            rail,
		ChannelCode:     channel,
		WireCurrency:    currency,
		WireAmountMinor: req.WireAmountMinor,
		Status:          "PENDING",
		PayExpiresAt:    exp.UTC(),
		CreatedAt:       now,
	}

	s.mu.Lock()
	s.sessions[attemptNo] = sess
	s.mu.Unlock()

	return CreatePayinResponse{
		ProviderCode:    sess.ProviderCode,
		ProviderOrderNo: sess.ProviderOrderNo,
		CashierURL:      s.publicBaseURL + "/mock/cashier/" + attemptNo,
		ExpiresAtUTC:    sess.PayExpiresAt.Format(time.RFC3339),
	}, nil
}

func (s *MockPayinService) GetSession(attemptNo string) (MockCashierSession, bool) {
	s.mu.RLock()
	sess, ok := s.sessions[strings.TrimSpace(attemptNo)]
	s.mu.RUnlock()
	return sess, ok
}

// Query returns authoritative provider status for timeout reconciliation (S5.3 30m check).
func (s *MockPayinService) Query(attemptNo string) (QueryPayinResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.TrimSpace(attemptNo)
	sess, ok := s.sessions[key]
	if !ok {
		return QueryPayinResponse{}, ErrSessionNotFound
	}
	now := s.clock().UTC()
	if sess.Status == "" {
		sess.Status = "PENDING"
	}
	if sess.Status == "PENDING" && !now.Before(sess.PayExpiresAt) {
		sess.Status = "CLOSED_UNPAID"
		s.sessions[key] = sess
	}
	resp := QueryPayinResponse{
		AttemptNo:       sess.AttemptNo,
		ProviderCode:    sess.ProviderCode,
		ProviderOrderNo: sess.ProviderOrderNo,
		ProviderTxID:    sess.ProviderTxID,
		Status:          sess.Status,
		WireCurrency:    sess.WireCurrency,
		WireAmountMinor: sess.WireAmountMinor,
	}
	if sess.PaidAt != nil {
		resp.PaidAtUTC = sess.PaidAt.UTC().Format(time.RFC3339)
	}
	return resp, nil
}

func (s *MockPayinService) nextEventID(prefix string) string {
	s.mu.Lock()
	s.seq++
	seq := s.seq
	s.mu.Unlock()
	return fmt.Sprintf("%s-%d-%d", prefix, s.clock().UTC().UnixNano(), seq)
}

func (s *MockPayinService) Simulate(ctx context.Context, attemptNo, action string, overrideAmountMinor int64) (SimulateResult, error) {
	sess, ok := s.GetSession(attemptNo)
	if !ok {
		return SimulateResult{}, ErrSessionNotFound
	}
	act := strings.ToLower(strings.TrimSpace(action))
	now := s.clock().UTC()

	var events []CallbackEvent
	baseTxID := "MOCKTX-" + sess.AttemptNo

	switch act {
	case "success":
		events = []CallbackEvent{{
			EventID:         s.nextEventID("ev"),
			ProviderCode:    sess.ProviderCode,
			ProviderTxID:    baseTxID,
			AttemptNo:       sess.AttemptNo,
			SiteCode:        sess.SiteCode,
			Rail:            sess.Rail,
			ChannelCode:     sess.ChannelCode,
			WireCurrency:    sess.WireCurrency,
			WireAmountMinor: sess.WireAmountMinor,
			Status:          "SUCCEEDED",
			PaidAtUTC:       now.Format(time.RFC3339),
			PublishedAtUTC:  now.Format(time.RFC3339),
		}}
	case "fail":
		events = []CallbackEvent{{
			EventID:         s.nextEventID("ev"),
			ProviderCode:    sess.ProviderCode,
			ProviderTxID:    baseTxID + "-FAIL",
			AttemptNo:       sess.AttemptNo,
			SiteCode:        sess.SiteCode,
			Rail:            sess.Rail,
			ChannelCode:     sess.ChannelCode,
			WireCurrency:    sess.WireCurrency,
			WireAmountMinor: sess.WireAmountMinor,
			Status:          "FAILED",
			PaidAtUTC:       now.Format(time.RFC3339),
			PublishedAtUTC:  now.Format(time.RFC3339),
			FailureReason:   "MOCK_USER_DECLINED",
		}}
	case "late_paid":
		lateAt := sess.PayExpiresAt.Add(2 * time.Minute)
		events = []CallbackEvent{{
			EventID:         s.nextEventID("ev"),
			ProviderCode:    sess.ProviderCode,
			ProviderTxID:    baseTxID + "-LATE",
			AttemptNo:       sess.AttemptNo,
			SiteCode:        sess.SiteCode,
			Rail:            sess.Rail,
			ChannelCode:     sess.ChannelCode,
			WireCurrency:    sess.WireCurrency,
			WireAmountMinor: sess.WireAmountMinor,
			Status:          "SUCCEEDED",
			PaidAtUTC:       lateAt.Format(time.RFC3339),
			PublishedAtUTC:  now.Format(time.RFC3339),
		}}
	case "duplicate_5x":
		// Publish 5 separate queue messages carrying the EXACT SAME (provider_code, provider_tx_id)
		// so Zone 2 DB idempotency is exercised end-to-end.
		events = make([]CallbackEvent, 0, 5)
		for i := 0; i < 5; i++ {
			events = append(events, CallbackEvent{
				EventID:         s.nextEventID(fmt.Sprintf("dup%d", i+1)),
				ProviderCode:    sess.ProviderCode,
				ProviderTxID:    baseTxID,
				AttemptNo:       sess.AttemptNo,
				SiteCode:        sess.SiteCode,
				Rail:            sess.Rail,
				ChannelCode:     sess.ChannelCode,
				WireCurrency:    sess.WireCurrency,
				WireAmountMinor: sess.WireAmountMinor,
				Status:          "SUCCEEDED",
				PaidAtUTC:       now.Format(time.RFC3339),
				PublishedAtUTC:  now.Format(time.RFC3339),
			})
		}
	case "tampered_amount":
		amt := overrideAmountMinor
		if amt <= 0 || amt == sess.WireAmountMinor {
			amt = sess.WireAmountMinor + 100
		}
		events = []CallbackEvent{{
			EventID:         s.nextEventID("tamper"),
			ProviderCode:    sess.ProviderCode,
			ProviderTxID:    baseTxID + "-TAMPER",
			AttemptNo:       sess.AttemptNo,
			SiteCode:        sess.SiteCode,
			Rail:            sess.Rail,
			ChannelCode:     sess.ChannelCode,
			WireCurrency:    sess.WireCurrency,
			WireAmountMinor: amt,
			Status:          "SUCCEEDED",
			PaidAtUTC:       now.Format(time.RFC3339),
			PublishedAtUTC:  now.Format(time.RFC3339),
		}}
	default:
		return SimulateResult{}, ErrInvalidAction
	}

	s.mu.Lock()
	if cur, exists := s.sessions[sess.AttemptNo]; exists && len(events) > 0 {
		switch act {
		case "success", "duplicate_5x", "late_paid":
			cur.Status = "PAID"
			cur.ProviderTxID = events[0].ProviderTxID
			t := now
			if act == "late_paid" {
				t = sess.PayExpiresAt.Add(2 * time.Minute)
			}
			cur.PaidAt = &t
		case "fail":
			cur.Status = "FAILED"
			cur.ProviderTxID = events[0].ProviderTxID
		}
		s.sessions[sess.AttemptNo] = cur
	}
	s.mu.Unlock()

	for _, ev := range events {
		if err := s.publisher.PublishPayinCallback(ctx, ev); err != nil {
			return SimulateResult{}, err
		}
	}
	return SimulateResult{
		Action:         act,
		PublishedCount: len(events),
		Events:         events,
	}, nil
}

type Handler struct {
	svc     *MockPayinService
	devMock bool
	clock   func() time.Time
}

func NewHandler(svc *MockPayinService, devMock bool, clock func() time.Time) *Handler {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Handler{svc: svc, devMock: devMock, clock: clock}
}

func (h *Handler) writeJSON(w http.ResponseWriter, status int, code, msg string, data any) {
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"code":           code,
		"message":        msg,
		"server_time_ms": nowMs,
		"data":           data,
	})
}

// HandleInternalCreate serves POST /internal/v1/payin/create on isolated internal port (:18712).
func (h *Handler) HandleInternalCreate(w http.ResponseWriter, r *http.Request) {
	var req CreatePayinRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid payin create request body", nil)
		return
	}
	res, err := h.svc.Create(r.Context(), req)
	if err != nil {
		if errors.Is(err, ErrInvalidPayinRequest) {
			h.writeJSON(w, http.StatusBadRequest, "INVALID_PAYIN_REQUEST", err.Error(), nil)
			return
		}
		h.writeJSON(w, http.StatusInternalServerError, "PAYIN_CREATE_FAILED", err.Error(), nil)
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

// HandleInternalQuery serves GET /internal/v1/payin/query/{attempt_no} on isolated internal port (:18712).
func (h *Handler) HandleInternalQuery(w http.ResponseWriter, r *http.Request) {
	attemptNo := strings.TrimSpace(r.PathValue("attempt_no"))
	if attemptNo == "" {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", "attempt_no is required", nil)
		return
	}
	res, err := h.svc.Query(attemptNo)
	if err != nil {
		if errors.Is(err, ErrSessionNotFound) {
			h.writeJSON(w, http.StatusNotFound, "SESSION_NOT_FOUND", err.Error(), nil)
			return
		}
		h.writeJSON(w, http.StatusInternalServerError, "PAYIN_QUERY_FAILED", err.Error(), nil)
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

// HandleMockCashierPage serves GET /mock/cashier/{attempt_no} on :18711 ONLY when DEV_MOCK=true.
func (h *Handler) HandleMockCashierPage(w http.ResponseWriter, r *http.Request) {
	if !h.devMock {
		h.writeJSON(w, http.StatusNotFound, "NOT_FOUND", "route not found", nil)
		return
	}
	attemptNo := strings.TrimSpace(r.PathValue("attempt_no"))
	sess, ok := h.svc.GetSession(attemptNo)
	if !ok {
		h.writeJSON(w, http.StatusNotFound, "SESSION_NOT_FOUND", "mock cashier session not found", nil)
		return
	}
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprintf(w, `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Luckplay Mock Cashier - %s</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#111}
.card{border:1px solid #ddd;border-radius:10px;padding:20px}button{margin:6px 6px 0 0;padding:10px 14px;cursor:pointer;border-radius:6px;border:1px solid #ccc}
.ok{background:#0f766e;color:#fff;border-color:#0f766e}.warn{background:#b45309;color:#fff}.err{background:#b91c1c;color:#fff}</style></head>
<body>
<div class="card">
  <h2>Luckplay Mock Cashier (Zone 3 · DEV_MOCK)</h2>
  <p><b>Attempt:</b> %s &nbsp;|&nbsp; <b>Site:</b> %s</p>
  <p><b>Rail:</b> %s &nbsp;|&nbsp; <b>Channel:</b> %s</p>
  <p><b>Amount (minor):</b> %d %s &nbsp;|&nbsp; <b>Expires (UTC):</b> %s</p>
  <form method="post" action="/mock/cashier/%s/simulate">
    <button class="ok" type="submit" name="action" value="success">Simulate SUCCESS</button>
    <button class="err" type="submit" name="action" value="fail">Simulate FAILED</button>
    <button class="warn" type="submit" name="action" value="late_paid">Simulate LATE PAID (&gt;15m)</button>
    <button type="submit" name="action" value="duplicate_5x">Simulate DUPLICATE 5x</button>
    <button class="err" type="submit" name="action" value="tampered_amount">Simulate TAMPERED AMOUNT</button>
  </form>
</div>
</body></html>`,
		html.EscapeString(sess.AttemptNo),
		html.EscapeString(sess.AttemptNo),
		html.EscapeString(sess.SiteCode),
		html.EscapeString(sess.Rail),
		html.EscapeString(sess.ChannelCode),
		sess.WireAmountMinor,
		html.EscapeString(sess.WireCurrency),
		html.EscapeString(sess.PayExpiresAt.Format(time.RFC3339)),
		html.EscapeString(sess.AttemptNo),
	)
}

// HandleMockSimulate serves POST /mock/cashier/{attempt_no}/simulate on :18711 ONLY when DEV_MOCK=true.
func (h *Handler) HandleMockSimulate(w http.ResponseWriter, r *http.Request) {
	if !h.devMock {
		h.writeJSON(w, http.StatusNotFound, "NOT_FOUND", "route not found", nil)
		return
	}
	attemptNo := strings.TrimSpace(r.PathValue("attempt_no"))
	var action string
	var overrideAmount int64

	ct := strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type")))
	if strings.HasPrefix(ct, "application/json") {
		var body struct {
			Action              string `json:"action"`
			OverrideAmountMinor int64  `json:"override_amount_minor,omitempty"`
		}
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if err := dec.Decode(&body); err != nil {
			h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid simulate request body", nil)
			return
		}
		action = body.Action
		overrideAmount = body.OverrideAmountMinor
	} else {
		_ = r.ParseForm()
		action = r.FormValue("action")
		if rawAmt := strings.TrimSpace(r.FormValue("override_amount_minor")); rawAmt != "" {
			overrideAmount, _ = strconv.ParseInt(rawAmt, 10, 64)
		}
	}

	res, err := h.svc.Simulate(r.Context(), attemptNo, action, overrideAmount)
	if err != nil {
		switch {
		case errors.Is(err, ErrSessionNotFound):
			h.writeJSON(w, http.StatusNotFound, "SESSION_NOT_FOUND", err.Error(), nil)
		case errors.Is(err, ErrInvalidAction):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_ACTION", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusBadGateway, "QUEUE_PUBLISH_FAILED", err.Error(), nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

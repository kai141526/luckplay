package otp

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	HeaderServerTimeMs = "X-Server-Time-Ms"

	ChannelEmailOTP    = "EMAIL_OTP"
	ChannelWhatsAppOTP = "WHATSAPP_OTP"
	ChannelPhoneSMSOTP = "PHONE_SMS_OTP"
)

var (
	ErrUnsupportedChannel = errors.New("unsupported otp channel")
	ErrInvalidDestination = errors.New("invalid otp destination")
	ErrInvalidCode        = errors.New("invalid otp code")
)

type SendRequest struct {
	SenderID    string `json:"sender_id,omitempty"`
	TimeoutMS   int    `json:"timeout_ms,omitempty"`
	CallingCode string `json:"calling_code,omitempty"`
	AdminTest   bool   `json:"admin_test,omitempty"`
	Channel     string `json:"channel"`
	Destination string `json:"destination"`
	Code        string `json:"code"`
	SiteCode    string `json:"site_code"`
	Locale      string `json:"locale,omitempty"`
	TTLSeconds  int    `json:"ttl_seconds"`
}

type SendResult struct {
	Provider      string `json:"provider"`
	Channel       string `json:"channel"`
	MessageID     string `json:"message_id"`
	AcceptedAtUTC string `json:"accepted_at_utc"`
}

// Record holds the latest mock OTP in RAM only (never persisted to disk/DB).
type Record struct {
	Channel   string    `json:"channel"`
	Code      string    `json:"code"`
	SiteCode  string    `json:"site_code"`
	SentAtUTC time.Time `json:"sent_at_utc"`
	ExpiresAt time.Time `json:"expires_at"`
	MessageID string    `json:"message_id"`
}

// Sender defines the Zone 3 OTP delivery SPI (Phase 1 MOCK, Phase 3 real email/WhatsApp/SMS providers).
type Sender interface {
	Send(ctx context.Context, req SendRequest) (SendResult, error)
}

// MockSender stores the latest OTP in RAM for DEV_MOCK=true local/automated testing.
type MockSender struct {
	mu      sync.RWMutex
	clock   func() time.Time
	devMock bool
	seq     int64
	latest  map[string]Record
}

func NewMockSender(devMock bool, clock func() time.Time) *MockSender {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &MockSender{
		clock:   clock,
		devMock: devMock,
		latest:  make(map[string]Record),
	}
}

func NormalizeDestination(channel, dest string) string {
	d := strings.TrimSpace(dest)
	if strings.EqualFold(channel, ChannelEmailOTP) {
		return strings.ToLower(d)
	}
	// Strip spaces and dashes for E.164 phone numbers
	d = strings.ReplaceAll(d, " ", "")
	d = strings.ReplaceAll(d, "-", "")
	return d
}

// MaskDestination masks an email or E.164 phone number before logging (zero plaintext PII in logs).
func MaskDestination(channel, dest string) string {
	if strings.EqualFold(channel, ChannelWhatsAppOTP) || strings.EqualFold(channel, ChannelPhoneSMSOTP) {
		return MaskPhone(dest)
	}
	return MaskEmail(dest)
}

// MaskPhone masks an E.164 phone number keeping country prefix and last 4 digits (e.g. +66****5678).
func MaskPhone(phone string) string {
	p := NormalizeDestination(ChannelPhoneSMSOTP, phone)
	if len(p) <= 6 {
		return "***"
	}
	prefixLen := 3
	if len(p) > 4 && p[0] == '+' && p[1] == '1' {
		prefixLen = 2
	}
	if prefixLen >= len(p)-4 {
		return "***" + p[len(p)-4:]
	}
	return p[:prefixLen] + "****" + p[len(p)-4:]
}

func isValidE164Phone(p string) bool {
	if len(p) < 9 || len(p) > 16 || p[0] != '+' {
		return false
	}
	if p[1] < '1' || p[1] > '9' {
		return false
	}
	for i := 2; i < len(p); i++ {
		if p[i] < '0' || p[i] > '9' {
			return false
		}
	}
	return true
}

// MaskEmail masks an email before logging so plaintext PII is never emitted to standard logs.
func MaskEmail(email string) string {
	email = strings.ToLower(strings.TrimSpace(email))
	parts := strings.SplitN(email, "@", 2)
	if len(parts) != 2 || len(parts[0]) == 0 {
		return "***"
	}
	local := parts[0]
	if len(local) <= 2 {
		return local[:1] + "***@" + parts[1]
	}
	return local[:2] + "***@" + parts[1]
}

func (m *MockSender) Send(_ context.Context, req SendRequest) (SendResult, error) {
	channel := strings.ToUpper(strings.TrimSpace(req.Channel))
	if channel == "" {
		channel = ChannelEmailOTP
	}
	dest := NormalizeDestination(channel, req.Destination)
	switch channel {
	case ChannelEmailOTP:
		if dest == "" || !strings.Contains(dest, "@") {
			return SendResult{}, ErrInvalidDestination
		}
	case ChannelWhatsAppOTP, ChannelPhoneSMSOTP:
		if !isValidE164Phone(dest) {
			return SendResult{}, ErrInvalidDestination
		}
	default:
		return SendResult{}, ErrUnsupportedChannel
	}
	code := strings.TrimSpace(req.Code)
	if len(code) != 6 {
		return SendResult{}, ErrInvalidCode
	}
	for i := 0; i < len(code); i++ {
		if code[i] < '0' || code[i] > '9' {
			return SendResult{}, ErrInvalidCode
		}
	}
	ttl := req.TTLSeconds
	if ttl <= 0 {
		ttl = 300
	}

	now := m.clock().UTC()
	m.mu.Lock()
	m.seq++
	msgID := "mock-otp-" + strconv.FormatInt(now.UnixMilli(), 10) + "-" + strconv.FormatInt(m.seq, 10)
	key := channel + ":" + dest
	m.latest[key] = Record{
		Channel:   channel,
		Code:      code,
		SiteCode:  strings.ToUpper(strings.TrimSpace(req.SiteCode)),
		SentAtUTC: now,
		ExpiresAt: now.Add(time.Duration(ttl) * time.Second),
		MessageID: msgID,
	}
	m.mu.Unlock()

	if m.devMock {
		log.Printf("[luckplay-external-hub][MOCK OTP] site=%s channel=%s to=%s ttl=%ds",
			strings.ToUpper(strings.TrimSpace(req.SiteCode)), channel, MaskDestination(channel, dest), ttl)
	} else {
		log.Printf("[luckplay-external-hub][OTP] site=%s channel=%s to=%s accepted msg=%s",
			strings.ToUpper(strings.TrimSpace(req.SiteCode)), channel, MaskDestination(channel, dest), msgID)
	}

	return SendResult{
		Provider:      "MOCK",
		Channel:       channel,
		MessageID:     msgID,
		AcceptedAtUTC: now.Format(time.RFC3339),
	}, nil
}

// Latest returns the most recently sent mock OTP for a destination (for DEV_MOCK=true only).
func (m *MockSender) Latest(channel, destination string) (Record, bool) {
	if channel == "" {
		channel = ChannelEmailOTP
	}
	channel = strings.ToUpper(strings.TrimSpace(channel))
	key := channel + ":" + NormalizeDestination(channel, destination)

	m.mu.RLock()
	rec, ok := m.latest[key]
	m.mu.RUnlock()
	if !ok {
		return Record{}, false
	}
	if !rec.ExpiresAt.After(m.clock().UTC()) {
		return Record{}, false
	}
	return rec, true
}

// Handler binds internal /internal/v1/otp/send (:18712) and DEV_MOCK /mock/otp/latest (:18711).
type Handler struct {
	sender  Sender
	mock    *MockSender
	devMock bool
	clock   func() time.Time
}

func NewHandler(sender Sender, mock *MockSender, devMock bool, clock func() time.Time) *Handler {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Handler{
		sender:  sender,
		mock:    mock,
		devMock: devMock,
		clock:   clock,
	}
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

func (h *Handler) HandleInternalSend(w http.ResponseWriter, r *http.Request) {
	var req SendRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid otp send request body", nil)
		return
	}
	if h.sender == nil {
		h.writeJSON(w, http.StatusInternalServerError, "OTP_PROVIDER_UNAVAILABLE", "otp provider unavailable", nil)
		return
	}
	res, err := h.sender.Send(r.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, errSMSUnavailable):
			h.writeJSON(w, http.StatusServiceUnavailable, "SMS_UNAVAILABLE", "sms disabled or not configured", nil)
		case errors.Is(err, errSMSRejected):
			h.writeJSON(w, http.StatusBadGateway, "SMS_REJECTED", "sms rejected", nil)
		case errors.Is(err, ErrUnsupportedChannel), errors.Is(err, ErrInvalidDestination), errors.Is(err, ErrInvalidCode):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_OTP_REQUEST", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusBadGateway, "OTP_UPSTREAM_ERROR", err.Error(), nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

func (h *Handler) HandleMockLatest(w http.ResponseWriter, r *http.Request) {
	if !h.devMock || h.mock == nil {
		h.writeJSON(w, http.StatusNotFound, "NOT_FOUND", "route not found", nil)
		return
	}
	channel := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("channel")))
	dest := strings.TrimSpace(r.URL.Query().Get("destination"))
	if dest == "" {
		if phone := strings.TrimSpace(r.URL.Query().Get("phone")); phone != "" {
			dest = phone
			if channel == "" {
				channel = ChannelWhatsAppOTP
			}
		} else {
			dest = strings.TrimSpace(r.URL.Query().Get("email"))
			if channel == "" {
				channel = ChannelEmailOTP
			}
		}
	} else if channel == "" {
		if strings.HasPrefix(dest, "+") {
			channel = ChannelWhatsAppOTP
		} else {
			channel = ChannelEmailOTP
		}
	}
	if dest == "" {
		h.writeJSON(w, http.StatusBadRequest, "MISSING_DESTINATION", "query parameter email, phone, or destination is required", nil)
		return
	}
	rec, ok := h.mock.Latest(channel, dest)
	if !ok {
		h.writeJSON(w, http.StatusNotFound, "OTP_NOT_FOUND", "no active mock otp for destination", nil)
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", map[string]any{
		"channel":     rec.Channel,
		"code":        rec.Code,
		"site_code":   rec.SiteCode,
		"sent_at_utc": rec.SentAtUTC.Format(time.RFC3339),
		"expires_at":  rec.ExpiresAt.Format(time.RFC3339),
		"message_id":  rec.MessageID,
	})
}

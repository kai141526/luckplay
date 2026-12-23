package logistics

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	HeaderServerTimeMs = "X-Server-Time-Ms"
	blindEnvelopeMagic = "LPBLIND1:"
)

var (
	ErrInvalidRedeemRequest = errors.New("logistics: invalid redeem request")
	ErrClaimTokenMismatch   = errors.New("logistics: claim_token_hmac mismatch for already redeemed parcel")
	ErrEnvelopeDecrypt      = errors.New("logistics: failed to decrypt X25519 blind envelope")
)

type RedeemRequest struct {
	ParcelRef              string `json:"parcel_ref"`
	SiteCode               string `json:"site_code"`
	WarehouseID            string `json:"warehouse_id"`
	ClaimTokenHMAC         string `json:"claim_token_hmac"`
	ClaimTokenHint         string `json:"claim_token_hint"`
	RecipientCipherBase64  string `json:"recipient_cipher_base64"`
	ItemCount              int    `json:"item_count"`
	BoxCount               int64  `json:"box_count"`
	PieceCount             int64  `json:"piece_count"`
}

// RedeemResponse intentionally returns ZERO plaintext recipient PII back to Zone 2 / Admin (T0-6).
type RedeemResponse struct {
	ParcelRef        string `json:"parcel_ref"`
	ClaimStatus      string `json:"claim_status"` // REDEEMED
	LabelPrintID     string `json:"label_print_id"`
	PostalCode       string `json:"postal_code"`
	AlreadyRedeemed  bool   `json:"already_redeemed"`
	RedeemedAtUTC    string `json:"redeemed_at_utc"`
}

type DecryptedRecipient struct {
	RecipientName string `json:"recipient_name"`
	Phone         string `json:"phone"`
	AddressLine1  string `json:"address_line1"`
	AddressLine2  string `json:"address_line2,omitempty"`
	City          string `json:"city"`
	StateProvince string `json:"state_province"`
	CountryCode   string `json:"country_code"`
}

type EnvelopePlaintext struct {
	ParcelRef  string             `json:"parcel_ref"`
	SiteCode   string             `json:"site_code"`
	PostalCode string             `json:"postal_code"`
	Recipient  DecryptedRecipient `json:"recipient"`
	ItemCount  int                `json:"item_count"`
	BoxCount   int64              `json:"box_count"`
	PieceCount int64              `json:"piece_count"`
}

type RedeemedLabelRecord struct {
	ParcelRef       string            `json:"parcel_ref"`
	SiteCode        string            `json:"site_code"`
	WarehouseID     string            `json:"warehouse_id"`
	ClaimTokenHMAC  string            `json:"claim_token_hmac"`
	ClaimTokenHint  string            `json:"claim_token_hint"`
	LabelPrintID    string            `json:"label_print_id"`
	PostalCode      string            `json:"postal_code"`
	Envelope        EnvelopePlaintext `json:"envelope"`
	RedeemedAt      time.Time         `json:"redeemed_at"`
}

// MockBlind3PLService simulates the Zone 4 blind-3PL terminal (:8444).
// It holds the warehouse X25519 private key in memory, performs atomic single-use UNREDEEMED -> REDEEMED
// redemption, and NEVER leaks decrypted recipient PII back to Zone 2.
type MockBlind3PLService struct {
	mu      sync.RWMutex
	privKey *ecdh.PrivateKey
	pubKey  []byte
	clock   func() time.Time
	seq     int64
	records map[string]RedeemedLabelRecord
}

func NewMockBlind3PLService(env, privHex string, clock func() time.Time) (*MockBlind3PLService, error) {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	isDev := strings.EqualFold(strings.TrimSpace(env), "local") ||
		strings.EqualFold(strings.TrimSpace(env), "dev") ||
		strings.EqualFold(strings.TrimSpace(env), "test")
	var priv *ecdh.PrivateKey
	var err error
	if hs := strings.TrimSpace(privHex); hs != "" {
		raw, decErr := hex.DecodeString(hs)
		if decErr != nil {
			return nil, fmt.Errorf("logistics: invalid X25519 private key hex: %w", decErr)
		}
		priv, err = ecdh.X25519().NewPrivateKey(raw)
	} else {
		if !isDev {
			return nil, errors.New("logistics: WAREHOUSE_BLIND_X25519_PRIV_HEX is required in non-dev env")
		}
		// Matches Zone 2 local/dev deterministic X25519 keypair seed
		seed := sha256.Sum256([]byte("luckplay:dev:warehouse-x25519-priv:v1"))
		priv, err = ecdh.X25519().NewPrivateKey(seed[:])
	}
	if err != nil {
		return nil, err
	}
	return &MockBlind3PLService{
		privKey: priv,
		pubKey:  priv.PublicKey().Bytes(),
		clock:   clock,
		records: make(map[string]RedeemedLabelRecord),
	}, nil
}

func (s *MockBlind3PLService) PublicKeyHex() string {
	return hex.EncodeToString(s.pubKey)
}

func (s *MockBlind3PLService) openBlindEnvelope(parcelRef string, raw []byte) (EnvelopePlaintext, error) {
	if len(raw) <= len(blindEnvelopeMagic)+32+12 || string(raw[:len(blindEnvelopeMagic)]) != blindEnvelopeMagic {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	body := raw[len(blindEnvelopeMagic):]
	ephPubBytes := body[:32]
	nonce := body[32 : 32+12]
	ct := body[32+12:]

	ephPub, err := ecdh.X25519().NewPublicKey(ephPubBytes)
	if err != nil {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	shared, err := s.privKey.ECDH(ephPub)
	if err != nil {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	h := sha256.New()
	h.Write([]byte("luckplay:blind3pl:x25519:v1:"))
	h.Write(shared)
	h.Write(ephPubBytes)
	h.Write(s.pubKey)
	h.Write([]byte(parcelRef))
	symKey := h.Sum(nil)

	block, err := aes.NewCipher(symKey)
	if err != nil {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	plain, err := gcm.Open(nil, nonce, ct, []byte("luckplay:blind3pl:"+parcelRef))
	if err != nil {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	var out EnvelopePlaintext
	if err := json.Unmarshal(plain, &out); err != nil {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	if out.ParcelRef != parcelRef {
		return EnvelopePlaintext{}, ErrEnvelopeDecrypt
	}
	return out, nil
}

// Redeem atomically claims a parcel once (UNREDEEMED -> REDEEMED).
// Repeated submissions with matching (parcel_ref, claim_token_hmac) idempotently return the first receipt.
func (s *MockBlind3PLService) Redeem(req RedeemRequest) (RedeemResponse, error) {
	parcelRef := strings.TrimSpace(req.ParcelRef)
	hmacHex := strings.ToLower(strings.TrimSpace(req.ClaimTokenHMAC))
	if parcelRef == "" || len(hmacHex) != 64 || strings.TrimSpace(req.RecipientCipherBase64) == "" {
		return RedeemResponse{}, ErrInvalidRedeemRequest
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if existing, ok := s.records[parcelRef]; ok {
		if existing.ClaimTokenHMAC != hmacHex {
			return RedeemResponse{}, ErrClaimTokenMismatch
		}
		return RedeemResponse{
			ParcelRef:       existing.ParcelRef,
			ClaimStatus:     "REDEEMED",
			LabelPrintID:    existing.LabelPrintID,
			PostalCode:      existing.PostalCode,
			AlreadyRedeemed: true,
			RedeemedAtUTC:   existing.RedeemedAt.UTC().Format(time.RFC3339),
		}, nil
	}

	rawBlob, err := base64.StdEncoding.DecodeString(strings.TrimSpace(req.RecipientCipherBase64))
	if err != nil {
		return RedeemResponse{}, ErrEnvelopeDecrypt
	}
	plain, err := s.openBlindEnvelope(parcelRef, rawBlob)
	if err != nil {
		return RedeemResponse{}, err
	}

	s.seq++
	now := s.clock().UTC()
	labelID := fmt.Sprintf("LBL-%s-%04d", now.Format("20060102"), s.seq)
	rec := RedeemedLabelRecord{
		ParcelRef:      parcelRef,
		SiteCode:       strings.ToUpper(strings.TrimSpace(req.SiteCode)),
		WarehouseID:    strings.TrimSpace(req.WarehouseID),
		ClaimTokenHMAC: hmacHex,
		ClaimTokenHint: strings.TrimSpace(req.ClaimTokenHint),
		LabelPrintID:   labelID,
		PostalCode:     plain.PostalCode,
		Envelope:       plain,
		RedeemedAt:     now,
	}
	s.records[parcelRef] = rec

	return RedeemResponse{
		ParcelRef:       rec.ParcelRef,
		ClaimStatus:     "REDEEMED",
		LabelPrintID:    rec.LabelPrintID,
		PostalCode:      rec.PostalCode,
		AlreadyRedeemed: false,
		RedeemedAtUTC:   rec.RedeemedAt.UTC().Format(time.RFC3339),
	}, nil
}

func (s *MockBlind3PLService) ListRecords() []RedeemedLabelRecord {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]RedeemedLabelRecord, 0, len(s.records))
	for _, r := range s.records {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].RedeemedAt.After(out[j].RedeemedAt) })
	return out
}

type Handler struct {
	svc     *MockBlind3PLService
	devMock bool
	clock   func() time.Time
}

func NewHandler(svc *MockBlind3PLService, devMock bool, clock func() time.Time) *Handler {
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

// HandleInternalRedeem serves POST /internal/v1/logistics/redeem on isolated Zone 4 port (:8444).
func (h *Handler) HandleInternalRedeem(w http.ResponseWriter, r *http.Request) {
	var req RedeemRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid logistics redeem request body", nil)
		return
	}
	res, err := h.svc.Redeem(req)
	if err != nil {
		switch {
		case errors.Is(err, ErrInvalidRedeemRequest), errors.Is(err, ErrEnvelopeDecrypt):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_ENVELOPE", err.Error(), nil)
		case errors.Is(err, ErrClaimTokenMismatch):
			h.writeJSON(w, http.StatusConflict, "CLAIM_TOKEN_CONFLICT", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusInternalServerError, "REDEEM_FAILED", err.Error(), nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}

// HandleMockLogisticsConsole serves GET /mock/logistics on :18711 ONLY when DEV_MOCK=true.
func (h *Handler) HandleMockLogisticsConsole(w http.ResponseWriter, _ *http.Request) {
	if !h.devMock {
		h.writeJSON(w, http.StatusNotFound, "NOT_FOUND", "route not found", nil)
		return
	}
	recs := h.svc.ListRecords()
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set(HeaderServerTimeMs, strconv.FormatInt(nowMs, 10))
	w.WriteHeader(http.StatusOK)

	var rows strings.Builder
	for _, r := range recs {
		fmt.Fprintf(&rows, `<tr><td><b>%s</b><br><small>%s</small></td><td>%s</td><td>%s / %s<br>%s, %s %s</td><td>%d items (%d box / %d pcs)</td><td>%s</td></tr>`,
			html.EscapeString(r.ParcelRef),
			html.EscapeString(r.LabelPrintID),
			html.EscapeString(r.SiteCode),
			html.EscapeString(r.Envelope.Recipient.RecipientName),
			html.EscapeString(r.Envelope.Recipient.Phone),
			html.EscapeString(r.Envelope.Recipient.AddressLine1),
			html.EscapeString(r.Envelope.Recipient.City),
			html.EscapeString(r.PostalCode),
			r.Envelope.ItemCount,
			r.Envelope.BoxCount,
			r.Envelope.PieceCount,
			html.EscapeString(r.RedeemedAt.UTC().Format(time.RFC3339)),
		)
	}
	if len(recs) == 0 {
		rows.WriteString(`<tr><td colspan="5" style="text-align:center;color:#666;padding:18px">No blind-3PL parcels redeemed yet.</td></tr>`)
	}
	_, _ = fmt.Fprintf(w, `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Luckplay Zone 4 Blind-3PL Mock Printer</title>
<style>body{font-family:system-ui,sans-serif;max-width:960px;margin:28px auto;padding:0 16px;color:#111}
table{width:100%%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #ddd;padding:8px;text-align:left}th{background:#f5f5f5}</style></head>
<body>
<h2>Luckplay Zone 4 Blind-3PL Terminal (DEV_MOCK · :8444)</h2>
<p>Warehouse X25519 decrypted shipping labels (Admin / Zone 2 never see recipient plaintext).</p>
<table><thead><tr><th>Parcel / Label ID</th><th>Site</th><th>Decrypted Shipping Label (Zone 4 Only)</th><th>Contents</th><th>Redeemed At (UTC)</th></tr></thead>
<tbody>%s</tbody></table></body></html>`, rows.String())
}

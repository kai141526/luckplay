package eventbus

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode/utf8"
)

var businessNoCandidateKeys = []string{
	"order_no",
	"attempt_no",
	"parcel_ref",
	"payable_no",
	"task_no",
	"approval_no",
}

// ExtractBusinessNo pulls a human-readable business reference from payload_json
// so Admin Event Center can search by CSH.../PAY.../SHP.../DRW.../CMP... with 0 JOIN.
// Falls back to aggregateID when payload contains no recognized business number.
func ExtractBusinessNo(payloadJSON []byte, aggregateID string) string {
	if len(payloadJSON) > 0 {
		var m map[string]any
		dec := json.NewDecoder(bytes.NewReader(payloadJSON))
		dec.UseNumber()
		if err := dec.Decode(&m); err == nil {
			for _, k := range businessNoCandidateKeys {
				if raw, ok := m[k]; ok {
					if s, okStr := raw.(string); okStr {
						s = strings.TrimSpace(s)
						if s != "" {
							return TruncateUTF8(s, 64)
						}
					}
				}
			}
		}
	}
	return TruncateUTF8(strings.TrimSpace(aggregateID), 64)
}

// SanitizeErrorMessage trims and bounds error strings before storing in br_event_deliveries.last_error.
func SanitizeErrorMessage(msg string) string {
	clean := strings.TrimSpace(strings.ReplaceAll(msg, "\x00", ""))
	if clean == "" {
		return "unknown handler error"
	}
	return TruncateUTF8(clean, 2000)
}

// RedactPayloadJSON recursively masks defensive sensitive/PII/cert keys while preserving
// exact 64-bit integer representation via json.Decoder.UseNumber (zero float64 drift).
func RedactPayloadJSON(raw []byte) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage(`{}`)
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var parsed any
	if err := dec.Decode(&parsed); err != nil {
		return json.RawMessage(`{"_redacted_invalid_json":true}`)
	}
	sanitized := redactValue(parsed)
	enc, err := json.Marshal(sanitized)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return json.RawMessage(enc)
}

func redactValue(v any) any {
	switch tv := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(tv))
		for k, val := range tv {
			if isSensitiveKey(k) {
				out[k] = "[REDACTED]"
				continue
			}
			out[k] = redactValue(val)
		}
		return out
	case []any:
		out := make([]any, len(tv))
		for i, item := range tv {
			out[i] = redactValue(item)
		}
		return out
	default:
		return v
	}
}

func isSensitiveKey(k string) bool {
	lk := strings.ToLower(strings.TrimSpace(k))
	if lk == "" {
		return false
	}
	for _, needle := range []string{
		"cipher",
		"secret",
		"token",
		"password",
		"private_key",
		"seed_plain",
		"server_seed",
		"cert_no",
		"cert_number",
		"verified_cert",
		"phone",
		"mobile",
		"email",
		"bank_account",
		"card_no",
		"id_number",
		"recipient_name",
		"address_line",
		"client_ip",
		"ip_address",
	} {
		if strings.Contains(lk, needle) {
			return true
		}
	}
	return false
}

// TruncateUTF8 bounds s to at most maxBytes without splitting multi-byte UTF-8 runes
// and without over-trimming when maxBytes lands exactly on a rune boundary.
func TruncateUTF8(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(s) <= maxBytes {
		return s
	}
	// If byte at maxBytes is a rune start, s[:maxBytes] already ends cleanly at a complete rune.
	if utf8.RuneStart(s[maxBytes]) {
		return s[:maxBytes]
	}
	i := maxBytes
	for i > 0 && !utf8.RuneStart(s[i]) {
		i--
	}
	return s[:i]
}

package antiabuse

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

// NormalizeE164Phone strips formatting characters, validates strict E.164 format (+[1-9][0-9]{7,14}),
// enforces the site's allowed calling code prefix list, and returns canonical E.164 + masked label.
func NormalizeE164Phone(raw string, allowedCallingCodes []string) (e164 string, masked string, err error) {
	cleaned := strings.TrimSpace(raw)
	cleaned = strings.ReplaceAll(cleaned, " ", "")
	cleaned = strings.ReplaceAll(cleaned, "-", "")
	cleaned = strings.ReplaceAll(cleaned, "(", "")
	cleaned = strings.ReplaceAll(cleaned, ")", "")
	if len(cleaned) < 9 || len(cleaned) > 16 || cleaned[0] != '+' {
		return "", "", ErrInvalidPhone
	}
	if cleaned[1] < '1' || cleaned[1] > '9' {
		return "", "", ErrInvalidPhone
	}
	for i := 2; i < len(cleaned); i++ {
		if cleaned[i] < '0' || cleaned[i] > '9' {
			return "", "", ErrInvalidPhone
		}
	}
	if len(allowedCallingCodes) > 0 {
		matched := false
		for _, cc := range allowedCallingCodes {
			code := strings.TrimSpace(cc)
			if code != "" && strings.HasPrefix(cleaned, code) {
				matched = true
				break
			}
		}
		if !matched {
			return "", "", ErrPhoneCallingCodeDenied
		}
	}
	return cleaned, MaskPhone(cleaned), nil
}

// MaskPhone keeps country prefix and last 4 digits (e.g., +66812345678 -> +66****5678).
func MaskPhone(e164 string) string {
	if len(e164) <= 6 {
		return "***"
	}
	prefixLen := 3
	if e164[0] == '+' && e164[1] == '1' {
		prefixLen = 2
	}
	if prefixLen >= len(e164)-4 {
		return "***" + e164[len(e164)-4:]
	}
	return e164[:prefixLen] + "****" + e164[len(e164)-4:]
}

// ComputePhoneHMAC computes deterministic HMAC-SHA256 digest for phone binding uniqueness (zero plaintext PII).
func ComputePhoneHMAC(key []byte, e164 string) string {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte("phone:" + strings.TrimSpace(e164)))
	return hex.EncodeToString(mac.Sum(nil))
}

// ComputeDeviceHMAC computes deterministic HMAC-SHA256 digest for device fingerprint clustering.
func ComputeDeviceHMAC(key []byte, deviceID string) string {
	d := strings.TrimSpace(deviceID)
	if d == "" {
		return ""
	}
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte("device:" + d))
	return hex.EncodeToString(mac.Sum(nil))
}

// ComputeDomainHMAC computes HMAC-SHA256 of a blocked email domain for zero-PII signal logging.
func ComputeDomainHMAC(key []byte, domain string) string {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte("domain:" + strings.ToLower(strings.TrimSpace(domain))))
	return hex.EncodeToString(mac.Sum(nil))
}

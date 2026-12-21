package riskip

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/netip"
	"strings"
)

const (
	HeaderRiskIPCurr  = "X-Risk-IP-Hash-Curr"
	HeaderRiskIPPrev  = "X-Risk-IP-Hash-Prev"
	HeaderSiteCountry = "X-Site-Country"
)

var forbiddenRawIPHeaders = []string{
	"X-Real-IP",
	"X-Forwarded-For",
	"CF-Connecting-IP",
	"True-Client-IP",
	"Forwarded",
	"X-Client-IP",
}

var (
	ErrRawIPHeaderForbidden = errors.New("riskip: leaked plaintext IP header rejected at Zone 2 ingress")
	ErrInvalidRiskIPToken   = errors.New("riskip: missing or malformed X-Risk-IP-Hash token")
	ErrInvalidSiteHeader    = errors.New("riskip: missing or malformed X-Site-Country header")
	ErrInvalidSaltOrIP      = errors.New("riskip: invalid salt or IP address")
)

type RiskInfo struct {
	CurrHash string
	PrevHash string
	SiteCode string
}

type ctxKey struct{}

func WithRiskInfo(ctx context.Context, info RiskInfo) context.Context {
	return context.WithValue(ctx, ctxKey{}, info)
}

func FromContext(ctx context.Context) (RiskInfo, bool) {
	if ctx == nil {
		return RiskInfo{}, false
	}
	info, ok := ctx.Value(ctxKey{}).(RiskInfo)
	return info, ok
}

type MiddlewareConfig struct {
	// RejectLeakedRawIP rejects requests carrying any raw IP header with 400 after stripping (default true).
	RejectLeakedRawIP bool
}

func DefaultMiddlewareConfig() MiddlewareConfig {
	return MiddlewareConfig{
		RejectLeakedRawIP: true,
	}
}

// NewMiddleware strips raw IP headers + RemoteAddr at Zone 2 ingress, rejects any leaked raw IP header
// (Invariant T0-6), validates dual-window HMAC tokens, and extracts the authoritative X-Site-Country header.
func NewMiddleware(cfg MiddlewareConfig) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			leaked := stripRawIPHeaders(r)
			if leaked && cfg.RejectLeakedRawIP {
				writeRiskError(w, http.StatusBadRequest, "RAW_IP_HEADER_FORBIDDEN")
				return
			}

			curr := strings.TrimSpace(r.Header.Get(HeaderRiskIPCurr))
			prev := strings.TrimSpace(r.Header.Get(HeaderRiskIPPrev))
			if !isLowerHex64(curr) || (prev != "" && !isLowerHex64(prev)) {
				writeRiskError(w, http.StatusBadRequest, "INVALID_RISK_IP_TOKEN")
				return
			}

			siteCode, err := normalizeSiteCodeHeader(r.Header.Get(HeaderSiteCountry))
			if err != nil {
				writeRiskError(w, http.StatusBadRequest, "INVALID_SITE_COUNTRY_HEADER")
				return
			}

			info := RiskInfo{
				CurrHash: curr,
				PrevHash: prev,
				SiteCode: siteCode,
			}
			next.ServeHTTP(w, r.WithContext(WithRiskInfo(r.Context(), info)))
		})
	}
}

func stripRawIPHeaders(r *http.Request) bool {
	leaked := false
	for _, h := range forbiddenRawIPHeaders {
		vals := r.Header.Values(h)
		if len(vals) > 0 {
			for _, v := range vals {
				if strings.TrimSpace(v) != "" {
					leaked = true
					break
				}
			}
			r.Header.Del(h)
		}
	}
	// Scrub RemoteAddr so downstream handlers/loggers can never persist socket IPs.
	r.RemoteAddr = ""
	return leaked
}

// normalizeSiteCodeHeader validates X-Site-Country strictly (fail-closed: never guesses a default site).
func normalizeSiteCodeHeader(raw string) (string, error) {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if len(s) < 2 || len(s) > 16 {
		return "", ErrInvalidSiteHeader
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
			return "", ErrInvalidSiteHeader
		}
	}
	return s, nil
}

// ComputeDualWindowRiskHashes computes canonical HMAC-SHA256 dual-window risk IP tokens
// matching Zone 1 edge hashing with zero plaintext IP retention.
func ComputeDualWindowRiskHashes(currSalt, prevSalt []byte, rawClientIP string) (currHex, prevHex string, err error) {
	if len(currSalt) == 0 {
		return "", "", ErrInvalidSaltOrIP
	}
	addr, err := netip.ParseAddr(strings.TrimSpace(rawClientIP))
	if err != nil {
		return "", "", ErrInvalidSaltOrIP
	}
	canon := addr.Unmap().String()

	macCurr := hmac.New(sha256.New, currSalt)
	_, _ = macCurr.Write([]byte("luckplay:riskip:v1|" + canon))
	currHex = hex.EncodeToString(macCurr.Sum(nil))

	if len(prevSalt) > 0 {
		macPrev := hmac.New(sha256.New, prevSalt)
		_, _ = macPrev.Write([]byte("luckplay:riskip:v1|" + canon))
		prevHex = hex.EncodeToString(macPrev.Sum(nil))
	}
	return currHex, prevHex, nil
}

func isLowerHex64(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < 64; i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

func writeRiskError(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"code": code})
}

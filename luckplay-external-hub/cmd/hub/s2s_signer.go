package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	HeaderKeyID       = "X-Key-Id"
	HeaderTimestampMs = "X-Timestamp-Ms"
	HeaderNonce       = "X-Nonce"
	HeaderSignature   = "X-Signature"
)

// S2SSigner signs outgoing internal requests from Zone 3/4 (external-hub) to Zone 2 (core-server)
// using the global canonical string: METHOD\nPATH\nTS\nNONCE\nSHA256(raw_body).
type S2SSigner struct {
	KeyID  string
	Secret []byte
	Clock  func() time.Time
}

func NewS2SSigner(keyID, secret string, clock func() time.Time) *S2SSigner {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &S2SSigner{
		KeyID:  keyID,
		Secret: []byte(secret),
		Clock:  clock,
	}
}

func randomNonce() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return strconv.FormatInt(time.Now().UTC().UnixNano(), 16)
	}
	return hex.EncodeToString(b[:])
}

func (s *S2SSigner) ComputeSignature(method, path, tsMs, nonce string, rawBody []byte) string {
	bodySum := sha256.Sum256(rawBody)
	canonical := strings.ToUpper(strings.TrimSpace(method)) + "\n" +
		path + "\n" +
		strings.TrimSpace(tsMs) + "\n" +
		strings.TrimSpace(nonce) + "\n" +
		hex.EncodeToString(bodySum[:])
	mac := hmac.New(sha256.New, s.Secret)
	_, _ = mac.Write([]byte(canonical))
	return hex.EncodeToString(mac.Sum(nil))
}

// SignRequest attaches X-Key-Id, X-Timestamp-Ms, X-Nonce, and X-Signature headers to an outgoing request.
func (s *S2SSigner) SignRequest(req *http.Request, rawBody []byte) {
	tsMs := strconv.FormatInt(s.Clock().UTC().UnixMilli(), 10)
	nonce := randomNonce()
	sig := s.ComputeSignature(req.Method, req.URL.Path, tsMs, nonce, rawBody)

	req.Header.Set(HeaderKeyID, s.KeyID)
	req.Header.Set(HeaderTimestampMs, tsMs)
	req.Header.Set(HeaderNonce, nonce)
	req.Header.Set(HeaderSignature, sig)
}

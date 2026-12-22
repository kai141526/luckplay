package auth

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math/big"
	"strings"
)

const publicUIDAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

// NormalizeEmail trims whitespace, lowercases, and performs strict basic RFC-safe validation.
func NormalizeEmail(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if len(s) < 5 || len(s) > 254 {
		return "", ErrInvalidEmail
	}
	for i := 0; i < len(s); i++ {
		if s[i] <= 0x20 || s[i] == 0x7f {
			return "", ErrInvalidEmail
		}
	}
	parts := strings.Split(s, "@")
	if len(parts) != 2 {
		return "", ErrInvalidEmail
	}
	local, domain := parts[0], parts[1]
	if len(local) == 0 || len(local) > 64 || len(domain) < 3 || len(domain) > 253 {
		return "", ErrInvalidEmail
	}
	if strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") || !strings.Contains(domain, ".") || strings.Contains(domain, "..") {
		return "", ErrInvalidEmail
	}
	return s, nil
}

// ComputeSubjectKey computes a deterministic 64-char lowercase hex HMAC-SHA256 digest of a normalized identifier.
// Core DB stores ONLY this digest — zero plaintext email/phone PII.
func ComputeSubjectKey(hmacKey []byte, normalized string) string {
	mac := hmac.New(sha256.New, hmacKey)
	_, _ = mac.Write([]byte(normalized))
	return hex.EncodeToString(mac.Sum(nil))
}

// HashToken returns the 64-char lowercase hex SHA-256 hash of a raw opaque session token.
func HashToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

// GenerateOpaqueToken generates a 256-bit CSPRNG opaque token and its SHA-256 hash.
func GenerateOpaqueToken() (raw string, hash string, err error) {
	var b [32]byte
	if _, err = io.ReadFull(rand.Reader, b[:]); err != nil {
		return "", "", err
	}
	raw = base64.RawURLEncoding.EncodeToString(b[:])
	return raw, HashToken(raw), nil
}

// GenerateSignKey generates a 256-bit CSPRNG per-session write-signing key.
func GenerateSignKey() (rawBytes []byte, hexStr string, err error) {
	b := make([]byte, 32)
	if _, err = io.ReadFull(rand.Reader, b); err != nil {
		return nil, "", err
	}
	return b, hex.EncodeToString(b), nil
}

// GenerateOTPCode generates a cryptographically random 6-digit OTP ("000000"-"999999").
func GenerateOTPCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// GeneratePublicUID creates a non-PII external player identifier like "LP7K9M2X4P8Q".
func GeneratePublicUID() (string, error) {
	const length = 10
	out := make([]byte, 2+length)
	out[0], out[1] = 'L', 'P'
	alphaLen := big.NewInt(int64(len(publicUIDAlphabet)))
	for i := 0; i < length; i++ {
		n, err := rand.Int(rand.Reader, alphaLen)
		if err != nil {
			return "", err
		}
		out[2+i] = publicUIDAlphabet[n.Int64()]
	}
	return string(out), nil
}

// SignKeyCipher encrypts and decrypts per-session sign keys using AES-256-GCM before DB persistence.
type SignKeyCipher struct {
	aead cipher.AEAD
}

func NewSignKeyCipher(rawKey []byte) (*SignKeyCipher, error) {
	if len(rawKey) == 0 {
		return nil, errors.New("session key encryption key is empty")
	}
	var key32 [32]byte
	if len(rawKey) == 32 {
		copy(key32[:], rawKey)
	} else {
		key32 = sha256.Sum256(rawKey)
	}
	block, err := aes.NewCipher(key32[:])
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &SignKeyCipher{aead: aead}, nil
}

func (c *SignKeyCipher) Encrypt(plaintext []byte) ([]byte, error) {
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return c.aead.Seal(nonce, nonce, plaintext, nil), nil
}

func (c *SignKeyCipher) Decrypt(ciphertext []byte) ([]byte, error) {
	ns := c.aead.NonceSize()
	if len(ciphertext) < ns+c.aead.Overhead() {
		return nil, errors.New("invalid sign_key_cipher length")
	}
	nonce := ciphertext[:ns]
	sealed := ciphertext[ns:]
	return c.aead.Open(nil, nonce, sealed, nil)
}

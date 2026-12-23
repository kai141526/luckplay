package draw

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"strings"
)

// SeedCipher encrypts/decrypts active server seeds at rest using AES-256-GCM.
// Invariant T0-5: Active server seeds are NEVER stored or returned in plaintext.
type SeedCipher struct {
	aead cipher.AEAD
}

func NewSeedCipher(rawKey []byte) (*SeedCipher, error) {
	if len(rawKey) < 16 {
		return nil, errors.New("draw: seed encryption key must be at least 16 bytes")
	}
	sum := sha256.Sum256(rawKey)
	block, err := aes.NewCipher(sum[:])
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &SeedCipher{aead: aead}, nil
}

func (c *SeedCipher) Encrypt(plain string) ([]byte, error) {
	if plain == "" {
		return nil, errors.New("draw: empty server seed")
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return c.aead.Seal(nonce, nonce, []byte(plain), nil), nil
}

func (c *SeedCipher) Decrypt(ciphertext []byte) (string, error) {
	ns := c.aead.NonceSize()
	if len(ciphertext) <= ns {
		return "", errors.New("draw: malformed server seed ciphertext")
	}
	plain, err := c.aead.Open(nil, ciphertext[:ns], ciphertext[ns:], nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func GenerateServerSeed() (plainHex, hashHex string, err error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", "", err
	}
	plainHex = hex.EncodeToString(raw[:])
	hashHex = HashServerSeed(plainHex)
	return plainHex, hashHex, nil
}

func GenerateDefaultClientSeed() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw[:]), nil
}

func HashServerSeed(plain string) string {
	sum := sha256.Sum256([]byte(plain))
	return hex.EncodeToString(sum[:])
}

func ValidateClientSeed(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if len(s) < 1 || len(s) > MaxClientSeedLen {
		return "", fmt.Errorf("%w: client_seed length must be 1..%d", ErrInvalidInput, MaxClientSeedLen)
	}
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch < 0x21 || ch > 0x7E {
			return "", fmt.Errorf("%w: client_seed must contain printable non-whitespace ASCII only", ErrInvalidInput)
		}
	}
	return s, nil
}

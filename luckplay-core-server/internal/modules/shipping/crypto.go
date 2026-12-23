package shipping

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"luckplay-core-server/internal/platform/idgen"
)

const (
	addressKeyVersion  = 1
	blindEnvelopeMagic = "LPBLIND1:"
)

// BlindEnvelopePayload is sealed with warehouse X25519 public key so Zone 2 DB and Admin NEVER see plaintext PII.
type BlindEnvelopePayload struct {
	ParcelRef     string         `json:"parcel_ref"`
	SiteCode      string         `json:"site_code"`
	PostalCode    string         `json:"postal_code"`
	Recipient     AddressPayload `json:"recipient"`
	ItemCount     int            `json:"item_count"`
	BoxCount      int64          `json:"box_count"`
	PieceCount    int64          `json:"piece_count"`
}

// CryptoBox encapsulates zero-PII encryption for user addresses (AES-256-GCM) and blind-3PL envelopes (X25519 + AES-256-GCM).
type CryptoBox struct {
	addrKey          []byte
	hmacKey          []byte
	blindPubKey      *ecdh.PublicKey
	blindPubKeyBytes []byte
}

// NewCryptoBox builds a CryptoBox. In non-local/non-dev environments, empty keys fail closed (T0-6).
func NewCryptoBox(env, encSecret, hmacSecret, blindPubHex string) (*CryptoBox, error) {
	isDev := strings.EqualFold(env, "local") || strings.EqualFold(env, "dev") || strings.EqualFold(env, "test")
	enc := strings.TrimSpace(encSecret)
	hm := strings.TrimSpace(hmacSecret)
	if enc == "" {
		if !isDev {
			return nil, errors.New("shipping: address encryption key is required in non-dev env")
		}
		enc = "dev-local-shipping-address-aes256-key-do-not-use-prod"
	}
	if hm == "" {
		if !isDev {
			return nil, errors.New("shipping: claim token hmac key is required in non-dev env")
		}
		hm = "dev-local-shipping-claim-hmac-key-do-not-use-prod"
	}

	addrHash := sha256.Sum256([]byte("luckplay:shipping:addr:v1:" + enc))
	hmacHash := sha256.Sum256([]byte("luckplay:shipping:claim:v1:" + hm))

	var pub *ecdh.PublicKey
	var err error
	if hexStr := strings.TrimSpace(blindPubHex); hexStr != "" {
		raw, decErr := hex.DecodeString(hexStr)
		if decErr != nil {
			return nil, fmt.Errorf("shipping: invalid blind X25519 pubkey hex: %w", decErr)
		}
		pub, err = ecdh.X25519().NewPublicKey(raw)
		if err != nil {
			return nil, fmt.Errorf("shipping: invalid blind X25519 pubkey: %w", err)
		}
	} else {
		// Deterministic dev/local warehouse X25519 keypair matching external-hub mock logistics default seed
		if !isDev {
			return nil, errors.New("shipping: warehouse X25519 public key is required in non-dev env")
		}
		privSeed := sha256.Sum256([]byte("luckplay:dev:warehouse-x25519-priv:v1"))
		priv, keyErr := ecdh.X25519().NewPrivateKey(privSeed[:])
		if keyErr != nil {
			return nil, keyErr
		}
		pub = priv.PublicKey()
	}

	return &CryptoBox{
		addrKey:          addrHash[:],
		hmacKey:          hmacHash[:],
		blindPubKey:      pub,
		blindPubKeyBytes: pub.Bytes(),
	}, nil
}

func addressAAD(siteCode string, userID idgen.ID) []byte {
	return []byte(fmt.Sprintf("luckplay:addr:v1:%s:%d", strings.ToUpper(strings.TrimSpace(siteCode)), userID))
}

func (c *CryptoBox) EncryptAddress(siteCode string, userID idgen.ID, payload AddressPayload) ([]byte, error) {
	plain, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(c.addrKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	ct := gcm.Seal(nonce, nonce, plain, addressAAD(siteCode, userID))
	if len(ct) > 2048 {
		return nil, fmt.Errorf("%w: encrypted address exceeds storage limit", ErrInvalidInput)
	}
	return ct, nil
}

func (c *CryptoBox) DecryptAddress(siteCode string, userID idgen.ID, blob []byte) (AddressPayload, error) {
	block, err := aes.NewCipher(c.addrKey)
	if err != nil {
		return AddressPayload{}, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return AddressPayload{}, err
	}
	ns := gcm.NonceSize()
	if len(blob) <= ns {
		return AddressPayload{}, errors.New("shipping: corrupted address ciphertext")
	}
	plain, err := gcm.Open(nil, blob[:ns], blob[ns:], addressAAD(siteCode, userID))
	if err != nil {
		return AddressPayload{}, err
	}
	var out AddressPayload
	if err := json.Unmarshal(plain, &out); err != nil {
		return AddressPayload{}, err
	}
	return out, nil
}

// SealBlindEnvelope encrypts recipient info with an ephemeral X25519 key + warehouse X25519 public key + AES-256-GCM.
// Format: "LPBLIND1:" || ephemeral_pub(32B) || nonce(12B) || gcm_ciphertext.
func (c *CryptoBox) SealBlindEnvelope(payload BlindEnvelopePayload) ([]byte, error) {
	plain, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	ephPriv, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	shared, err := ephPriv.ECDH(c.blindPubKey)
	if err != nil {
		return nil, err
	}
	// Derive symmetric AEAD key binding shared secret + ephemeral pub + warehouse pub + parcelRef
	h := sha256.New()
	h.Write([]byte("luckplay:blind3pl:x25519:v1:"))
	h.Write(shared)
	h.Write(ephPriv.PublicKey().Bytes())
	h.Write(c.blindPubKeyBytes)
	h.Write([]byte(payload.ParcelRef))
	symKey := h.Sum(nil)

	block, err := aes.NewCipher(symKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	ct := gcm.Seal(nil, nonce, plain, []byte("luckplay:blind3pl:"+payload.ParcelRef))

	out := make([]byte, 0, len(blindEnvelopeMagic)+32+len(nonce)+len(ct))
	out = append(out, blindEnvelopeMagic...)
	out = append(out, ephPriv.PublicKey().Bytes()...)
	out = append(out, nonce...)
	out = append(out, ct...)
	if len(out) > 2048 {
		return nil, fmt.Errorf("%w: blind envelope exceeds storage limit", ErrInvalidInput)
	}
	return out, nil
}

// GenerateClaimToken generates a one-time SHP- claim token, its masked hint, and its HMAC-SHA256 digest.
func (c *CryptoBox) GenerateClaimToken() (rawToken, hint, hmacHex string, err error) {
	var b [12]byte
	if _, err = rand.Read(b[:]); err != nil {
		return "", "", "", err
	}
	raw := "SHP-" + strings.ToUpper(hex.EncodeToString(b[:]))
	hint = "SHP-****" + raw[len(raw)-4:]
	return raw, hint, c.ComputeClaimTokenHMAC(raw), nil
}

func (c *CryptoBox) ComputeClaimTokenHMAC(rawToken string) string {
	mac := hmac.New(sha256.New, c.hmacKey)
	mac.Write([]byte("luckplay:shp_claim:v1:"))
	mac.Write([]byte(strings.TrimSpace(rawToken)))
	return hex.EncodeToString(mac.Sum(nil))
}

func EncodeBlindEnvelopeBase64(blob []byte) string {
	return base64.StdEncoding.EncodeToString(blob)
}

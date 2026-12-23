package logistics

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func sealTestEnvelope(t *testing.T, pubHex string, env EnvelopePlaintext) string {
	t.Helper()
	pubBytes, err := hex.DecodeString(pubHex)
	if err != nil {
		t.Fatal(err)
	}
	whPub, err := ecdh.X25519().NewPublicKey(pubBytes)
	if err != nil {
		t.Fatal(err)
	}
	ephPriv, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	shared, err := ephPriv.ECDH(whPub)
	if err != nil {
		t.Fatal(err)
	}
	h := sha256.New()
	h.Write([]byte("luckplay:blind3pl:x25519:v1:"))
	h.Write(shared)
	h.Write(ephPriv.PublicKey().Bytes())
	h.Write(pubBytes)
	h.Write([]byte(env.ParcelRef))
	block, err := aes.NewCipher(h.Sum(nil))
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	nonce := make([]byte, gcm.NonceSize())
	_, _ = rand.Read(nonce)
	plain, _ := json.Marshal(env)
	ct := gcm.Seal(nil, nonce, plain, []byte("luckplay:blind3pl:"+env.ParcelRef))
	out := append([]byte(blindEnvelopeMagic), ephPriv.PublicKey().Bytes()...)
	out = append(out, nonce...)
	out = append(out, ct...)
	return base64.StdEncoding.EncodeToString(out)
}

func TestBlind3PLRedeemIdempotencyAndConflict(t *testing.T) {
	// P0-5 / P2-1 fail-closed check: non-dev or empty env without private key MUST fail
	if _, err := NewMockBlind3PLService("prod", "", nil); err == nil {
		t.Fatalf("expected fail-closed error in prod env without private key")
	}
	if _, err := NewMockBlind3PLService("", "", nil); err == nil {
		t.Fatalf("expected fail-closed error in empty env without private key")
	}
	svc, err := NewMockBlind3PLService("local", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	env := EnvelopePlaintext{
		ParcelRef:  "SHP20261223TEST0001",
		SiteCode:   "TH",
		PostalCode: "10110",
		Recipient: DecryptedRecipient{
			RecipientName: "Somchai Test",
			Phone:         "+66812345678",
			AddressLine1:  "88 Sukhumvit Rd",
			City:          "Bangkok",
			StateProvince: "Bangkok",
			CountryCode:   "TH",
		},
		ItemCount: 3,
		BoxCount:  1,
	}
	b64 := sealTestEnvelope(t, svc.PublicKeyHex(), env)
	hmac1 := strings.Repeat("a", 64)

	r1, err := svc.Redeem(RedeemRequest{
		ParcelRef:             env.ParcelRef,
		SiteCode:              "TH",
		WarehouseID:           "100",
		ClaimTokenHMAC:        hmac1,
		ClaimTokenHint:        "SHP-****1234",
		RecipientCipherBase64: b64,
		ItemCount:             3,
		BoxCount:              1,
	})
	if err != nil {
		t.Fatalf("first redeem failed: %v", err)
	}
	if r1.AlreadyRedeemed || r1.ClaimStatus != "REDEEMED" || r1.PostalCode != "10110" {
		t.Fatalf("unexpected first redeem response: %+v", r1)
	}

	// Idempotent repeat with same claim_token_hmac returns same receipt
	r2, err := svc.Redeem(RedeemRequest{
		ParcelRef:             env.ParcelRef,
		SiteCode:              "TH",
		WarehouseID:           "100",
		ClaimTokenHMAC:        hmac1,
		RecipientCipherBase64: b64,
	})
	if err != nil {
		t.Fatalf("repeat redeem failed: %v", err)
	}
	if !r2.AlreadyRedeemed || r2.LabelPrintID != r1.LabelPrintID {
		t.Fatalf("expected idempotent repeat receipt, got %+v", r2)
	}

	// Conflicting claim_token_hmac MUST fail
	_, err = svc.Redeem(RedeemRequest{
		ParcelRef:             env.ParcelRef,
		SiteCode:              "TH",
		ClaimTokenHMAC:        strings.Repeat("b", 64),
		RecipientCipherBase64: b64,
	})
	if !errors.Is(err, ErrClaimTokenMismatch) {
		t.Fatalf("expected ErrClaimTokenMismatch, got %v", err)
	}
}

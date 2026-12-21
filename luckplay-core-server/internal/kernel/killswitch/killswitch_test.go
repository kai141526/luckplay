package killswitch

import (
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestCoSignTargetDigestCrossSiteAndFieldIsolation(t *testing.T) {
	base := CoSignTarget{
		SiteCode:    "TH",
		ActionType:  "CASHOUT_APPROVE",
		OrderID:     "bb_1001",
		AmountMinor: 500000,
		Currency:    "THB",
		DestHash:    strings.Repeat("a", 64),
	}
	_, baseHex, err := ComputeTargetDigest(base)
	if err != nil {
		t.Fatalf("ComputeTargetDigest failed: %v", err)
	}

	variants := []struct {
		name string
		mut  func(c *CoSignTarget)
	}{
		{"site_code", func(c *CoSignTarget) { c.SiteCode = "SG" }},
		{"action_type", func(c *CoSignTarget) { c.ActionType = "CASHOUT_REROUTE" }},
		{"order_id", func(c *CoSignTarget) { c.OrderID = "bb_1002" }},
		{"amount_minor", func(c *CoSignTarget) { c.AmountMinor = 500001 }},
		{"currency", func(c *CoSignTarget) { c.Currency = "USD" }},
		{"dest_hash", func(c *CoSignTarget) { c.DestHash = strings.Repeat("a", 63) + "b" }},
	}

	for _, tc := range variants {
		cp := base
		tc.mut(&cp)
		_, gotHex, err := ComputeTargetDigest(cp)
		if err != nil {
			t.Fatalf("%s variant failed: %v", tc.name, err)
		}
		if gotHex == baseHex {
			t.Fatalf("changing %s did not change digest!", tc.name)
		}
	}

	// Invalid site or currency must fail
	bad := base
	bad.Currency = "TH"
	if _, _, err := ComputeTargetDigest(bad); !errors.Is(err, ErrInvalidCoSignTarget) {
		t.Fatalf("expected ErrInvalidCoSignTarget for invalid currency, got %v", err)
	}
}

func TestDualCoSignAndKillSwitchLease(t *testing.T) {
	m := NewManager(nil)

	edPub, edPriv, _ := ed25519.GenerateKey(rand.Reader)
	ecPriv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)

	k1 := HardwareKey{KeyID: "yk-1", OperatorID: "op-alice", Algorithm: AlgEd25519, Ed25519Pub: edPub}
	k2 := HardwareKey{KeyID: "yk-2", OperatorID: "op-bob", Algorithm: AlgECDSAP256, ECDSAP256Pub: &ecPriv.PublicKey}
	if err := m.RegisterHardwareKey(k1); err != nil {
		t.Fatalf("register k1: %v", err)
	}
	if err := m.RegisterHardwareKey(k2); err != nil {
		t.Fatalf("register k2: %v", err)
	}

	// Duplicate pubkey under different key_id must fail
	if err := m.RegisterHardwareKey(HardwareKey{KeyID: "yk-dup", OperatorID: "op-charlie", Algorithm: AlgEd25519, Ed25519Pub: edPub}); !errors.Is(err, ErrDuplicateHardwarePubKey) {
		t.Fatalf("expected ErrDuplicateHardwarePubKey, got %v", err)
	}

	target := CoSignTarget{
		SiteCode:    "TH",
		ActionType:  "CASHOUT_APPROVE",
		OrderID:     "bb_2001",
		AmountMinor: 1200000,
		Currency:    "THB",
		DestHash:    strings.Repeat("f", 64),
	}
	digest, _, _ := ComputeTargetDigest(target)
	sig1 := ed25519.Sign(edPriv, digest[:])
	sig2, _ := ecdsa.SignASN1(rand.Reader, ecPriv, digest[:])

	rec, err := m.VerifyAndRecordCoSign(CoSignRequest{
		Target:           target,
		Signer1KeyID:     "yk-1",
		Signer1Signature: sig1,
		Signer2KeyID:     "yk-2",
		Signer2Signature: sig2,
		NowUTC:           time.Now().UTC(),
	})
	if err != nil {
		t.Fatalf("VerifyAndRecordCoSign failed: %v", err)
	}
	if err := ReverifyApprovalRecord(rec, k1, k2); err != nil {
		t.Fatalf("ReverifyApprovalRecord failed: %v", err)
	}

	// Switch trip & reset invalidates stale bound version
	v1 := m.GetSwitch(SwitchPackDraw).ConfigVersion
	if _, err := m.TripSwitch(SwitchPackDraw, "RISK_TEST", time.Now().UTC()); err != nil {
		t.Fatalf("TripSwitch failed: %v", err)
	}
	if err := m.VerifyCommitPhaseWriteAllowed(SwitchPackDraw, v1); !errors.Is(err, ErrKillSwitchTripped) {
		t.Fatalf("expected ErrKillSwitchTripped, got %v", err)
	}
	if _, err := m.ResetSwitch(SwitchPackDraw, time.Now().UTC()); err != nil {
		t.Fatalf("ResetSwitch failed: %v", err)
	}
	if err := m.VerifyCommitPhaseWriteAllowed(SwitchPackDraw, v1); !errors.Is(err, ErrConfigVersionStale) {
		t.Fatalf("expected ErrConfigVersionStale after trip+reset, got %v", err)
	}
	// Unknown switch key must fail closed
	if err := m.VerifyCommitPhaseWriteAllowed(SwitchKey("NON_EXISTENT"), 1); !errors.Is(err, ErrUnknownSwitchKey) {
		t.Fatalf("expected ErrUnknownSwitchKey for unregistered switch, got %v", err)
	}
}

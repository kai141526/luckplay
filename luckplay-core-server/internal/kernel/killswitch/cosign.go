package killswitch

import (
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"fmt"
	"math/big"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/outbox"
)

type KeyAlgorithm string

const (
	AlgEd25519   KeyAlgorithm = "ED25519"
	AlgECDSAP256 KeyAlgorithm = "ECDSA_P256"
)

type HardwareKey struct {
	KeyID             string
	OperatorID        string
	Algorithm         KeyAlgorithm
	Ed25519Pub        ed25519.PublicKey
	ECDSAP256Pub      *ecdsa.PublicKey
	PubKeyFingerprint string
	Revoked           bool
}

// CoSignTarget defines the exact multi-country business payload bound by a 2/2 maker-checker approval.
// SiteCode, ActionType, OrderID, AmountMinor, Currency, and DestHash are all length-prefixed in the digest.
type CoSignTarget struct {
	SiteCode    string `json:"site_code"`
	ActionType  string `json:"action_type"`
	OrderID     string `json:"order_id"`
	AmountMinor int64  `json:"amount_minor"`
	Currency    string `json:"currency"`
	DestHash    string `json:"dest_hash"`
}

type CoSignRequest struct {
	Target           CoSignTarget
	Signer1KeyID     string
	Signer1Signature []byte
	Signer2KeyID     string
	Signer2Signature []byte
	NowUTC           time.Time
}

type ApprovalRecord struct {
	ApprovalID            int64
	Target                CoSignTarget
	TargetDigestHex       string
	Signer1OperatorID     string
	Signer1KeyID          string
	Signer1PubFingerprint string
	Signer1Signature      []byte
	Signer2OperatorID     string
	Signer2KeyID          string
	Signer2PubFingerprint string
	Signer2Signature      []byte
	ApprovedAt            time.Time
}

func cloneApproval(a ApprovalRecord) ApprovalRecord {
	cp := a
	if a.Signer1Signature != nil {
		cp.Signer1Signature = append([]byte(nil), a.Signer1Signature...)
	}
	if a.Signer2Signature != nil {
		cp.Signer2Signature = append([]byte(nil), a.Signer2Signature...)
	}
	return cp
}

func isValidSiteCode(s string) bool {
	if len(s) < 2 || len(s) > 16 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func isValidISO4217(c string) bool {
	if len(c) != 3 {
		return false
	}
	for i := 0; i < 3; i++ {
		if c[i] < 'A' || c[i] > 'Z' {
			return false
		}
	}
	return true
}

func isLowerHex64(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return false
		}
	}
	return true
}

func normalizeCoSignTarget(t CoSignTarget) CoSignTarget {
	return CoSignTarget{
		SiteCode:    strings.ToUpper(strings.TrimSpace(t.SiteCode)),
		ActionType:  strings.TrimSpace(t.ActionType),
		OrderID:     strings.TrimSpace(t.OrderID),
		AmountMinor: t.AmountMinor,
		Currency:    strings.ToUpper(strings.TrimSpace(t.Currency)),
		DestHash:    strings.ToLower(strings.TrimSpace(t.DestHash)),
	}
}

// ComputeTargetDigest builds a deterministic SHA-256 digest strictly isolated across
// SiteCode, ActionType, OrderID, AmountMinor, Currency, and DestHash.
func ComputeTargetDigest(t CoSignTarget) ([32]byte, string, error) {
	n := normalizeCoSignTarget(t)
	if !isValidSiteCode(n.SiteCode) || n.ActionType == "" || n.OrderID == "" || n.AmountMinor <= 0 || !isValidISO4217(n.Currency) || !isLowerHex64(n.DestHash) {
		return [32]byte{}, "", ErrInvalidCoSignTarget
	}

	canonical := fmt.Sprintf(
		"luckplay:maker-checker:v1|%d:%s|%d:%s|%d:%s|%d|%d:%s|%s",
		len(n.SiteCode), n.SiteCode,
		len(n.ActionType), n.ActionType,
		len(n.OrderID), n.OrderID,
		n.AmountMinor,
		len(n.Currency), n.Currency,
		n.DestHash,
	)
	sum := sha256.Sum256([]byte(canonical))
	return sum, hex.EncodeToString(sum[:]), nil
}

func computePublicKeyFingerprint(k HardwareKey) (string, error) {
	switch k.Algorithm {
	case AlgEd25519:
		if len(k.Ed25519Pub) != ed25519.PublicKeySize {
			return "", ErrUnsupportedKeyAlgorithm
		}
		sum := sha256.Sum256(append([]byte("ED25519:"), k.Ed25519Pub...))
		return hex.EncodeToString(sum[:]), nil
	case AlgECDSAP256:
		if k.ECDSAP256Pub == nil || k.ECDSAP256Pub.Curve != elliptic.P256() {
			return "", ErrUnsupportedKeyAlgorithm
		}
		der, err := x509.MarshalPKIXPublicKey(k.ECDSAP256Pub)
		if err != nil {
			return "", ErrUnsupportedKeyAlgorithm
		}
		sum := sha256.Sum256(append([]byte("ECDSA_P256:"), der...))
		return hex.EncodeToString(sum[:]), nil
	default:
		return "", ErrUnsupportedKeyAlgorithm
	}
}

func (m *Manager) RegisterHardwareKey(k HardwareKey) error {
	if k.KeyID == "" || k.OperatorID == "" {
		return ErrUnknownOrRevokedSignerKey
	}
	fp, err := computePublicKeyFingerprint(k)
	if err != nil {
		return err
	}
	if err := m.gate.wLock(context.Background(), m.getLockTimeout()); err != nil {
		return err
	}
	defer m.gate.wUnlock()

	if _, exists := m.keys[k.KeyID]; exists {
		return ErrDuplicateHardwarePubKey
	}
	if _, exists := m.pubKeyToID[fp]; exists {
		return ErrDuplicateHardwarePubKey
	}
	stored := k
	stored.PubKeyFingerprint = fp
	switch k.Algorithm {
	case AlgEd25519:
		stored.Ed25519Pub = append(ed25519.PublicKey(nil), k.Ed25519Pub...)
	case AlgECDSAP256:
		stored.ECDSAP256Pub = &ecdsa.PublicKey{
			Curve: k.ECDSAP256Pub.Curve,
			X:     new(big.Int).Set(k.ECDSAP256Pub.X),
			Y:     new(big.Int).Set(k.ECDSAP256Pub.Y),
		}
	}
	m.keys[k.KeyID] = stored
	m.pubKeyToID[fp] = k.KeyID
	return nil
}

func verifyHardwareSignature(k HardwareKey, digest [32]byte, sig []byte) bool {
	if len(sig) == 0 {
		return false
	}
	switch k.Algorithm {
	case AlgEd25519:
		return ed25519.Verify(k.Ed25519Pub, digest[:], sig)
	case AlgECDSAP256:
		return ecdsa.VerifyASN1(k.ECDSAP256Pub, digest[:], sig)
	default:
		return false
	}
}

// ReverifyApprovalRecord independently re-verifies a stored ApprovalRecord against two HardwareKeys.
func ReverifyApprovalRecord(rec ApprovalRecord, k1, k2 HardwareKey) error {
	digest, digestHex, err := ComputeTargetDigest(rec.Target)
	if err != nil || digestHex != rec.TargetDigestHex {
		return ErrInvalidCoSignTarget
	}
	fp1, err := computePublicKeyFingerprint(k1)
	if err != nil {
		return err
	}
	fp2, err := computePublicKeyFingerprint(k2)
	if err != nil {
		return err
	}
	if k1.KeyID == k2.KeyID || k1.OperatorID == k2.OperatorID || fp1 == fp2 {
		return ErrDistinctSignersRequired
	}
	if k1.KeyID != rec.Signer1KeyID || k1.OperatorID != rec.Signer1OperatorID || fp1 != rec.Signer1PubFingerprint {
		return ErrInvalidSignature
	}
	if k2.KeyID != rec.Signer2KeyID || k2.OperatorID != rec.Signer2OperatorID || fp2 != rec.Signer2PubFingerprint {
		return ErrInvalidSignature
	}
	if !verifyHardwareSignature(k1, digest, rec.Signer1Signature) || !verifyHardwareSignature(k2, digest, rec.Signer2Signature) {
		return ErrInvalidSignature
	}
	return nil
}

func (m *Manager) VerifyAndRecordCoSign(req CoSignRequest) (ApprovalRecord, error) {
	normTarget := normalizeCoSignTarget(req.Target)
	digest, digestHex, err := ComputeTargetDigest(normTarget)
	if err != nil {
		return ApprovalRecord{}, err
	}
	if req.Signer1KeyID == "" || req.Signer2KeyID == "" || req.Signer1KeyID == req.Signer2KeyID {
		return ApprovalRecord{}, ErrDistinctSignersRequired
	}

	if err := m.gate.wLock(context.Background(), m.getLockTimeout()); err != nil {
		return ApprovalRecord{}, err
	}
	defer m.gate.wUnlock()

	approvalKey := fmt.Sprintf("%d:%s|%d:%s|%d:%s",
		len(normTarget.SiteCode), normTarget.SiteCode,
		len(normTarget.ActionType), normTarget.ActionType,
		len(normTarget.OrderID), normTarget.OrderID,
	)
	if existing, ok := m.approvals[approvalKey]; ok {
		if existing.TargetDigestHex == digestHex {
			return cloneApproval(existing), nil
		}
		return ApprovalRecord{}, ErrInvalidCoSignTarget
	}

	k1, ok1 := m.keys[req.Signer1KeyID]
	k2, ok2 := m.keys[req.Signer2KeyID]
	if !ok1 || !ok2 || k1.Revoked || k2.Revoked {
		return ApprovalRecord{}, ErrUnknownOrRevokedSignerKey
	}
	if k1.OperatorID == k2.OperatorID || k1.PubKeyFingerprint == "" || k1.PubKeyFingerprint == k2.PubKeyFingerprint {
		return ApprovalRecord{}, ErrDistinctSignersRequired
	}

	if !verifyHardwareSignature(k1, digest, req.Signer1Signature) {
		return ApprovalRecord{}, ErrInvalidSignature
	}
	if !verifyHardwareSignature(k2, digest, req.Signer2Signature) {
		return ApprovalRecord{}, ErrInvalidSignature
	}

	now := req.NowUTC
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC().Truncate(time.Microsecond)

	sig1Copy := append([]byte(nil), req.Signer1Signature...)
	sig2Copy := append([]byte(nil), req.Signer2Signature...)

	rec := ApprovalRecord{
		ApprovalID:            m.nextAppID,
		Target:                normTarget,
		TargetDigestHex:       digestHex,
		Signer1OperatorID:     k1.OperatorID,
		Signer1KeyID:          k1.KeyID,
		Signer1PubFingerprint: k1.PubKeyFingerprint,
		Signer1Signature:      sig1Copy,
		Signer2OperatorID:     k2.OperatorID,
		Signer2KeyID:          k2.KeyID,
		Signer2PubFingerprint: k2.PubKeyFingerprint,
		Signer2Signature:      sig2Copy,
		ApprovedAt:            now,
	}

	buf := outbox.NewTxBuffer()
	if err := buf.StageForSite(normTarget.SiteCode, "MAKER_CHECKER", normTarget.OrderID, "MAKER_CHECKER_APPROVED", fmt.Sprintf("outbox:killswitch:cosign:%s", approvalKey), map[string]any{
		"approval_id":           rec.ApprovalID,
		"site_code":             normTarget.SiteCode,
		"action_type":           normTarget.ActionType,
		"order_id":              normTarget.OrderID,
		"target_digest":         digestHex,
		"signer1_key":           k1.KeyID,
		"signer1_pub_fp":        k1.PubKeyFingerprint,
		"signer1_signature_hex": hex.EncodeToString(sig1Copy),
		"signer2_key":           k2.KeyID,
		"signer2_pub_fp":        k2.PubKeyFingerprint,
		"signer2_signature_hex": hex.EncodeToString(sig2Copy),
	}, now); err != nil {
		return ApprovalRecord{}, err
	}
	if _, err := m.outboxStore.CommitBuffer(buf); err != nil {
		return ApprovalRecord{}, err
	}

	m.nextAppID++
	m.approvals[approvalKey] = rec
	return cloneApproval(rec), nil
}

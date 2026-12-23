package cashout

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

// Service orchestrates S4.1 (accounts & quote), S4.2 (orders, 24h velocity & approvals),
// and S4.3 (Mock payout dispatch, callbacks, reconcile & failed change-destination).
type Service struct {
	repo         Repository
	cfg          ConfigProvider
	hub          PayoutHubClient
	audit        AuditRecorder
	media        MediaURLResolver
	idgen        *idgen.Generator
	piiHMACKey   []byte
	tokenEncKey  []byte
	allowDevDual bool
	clock        func() time.Time
}

type ServiceConfig struct {
	PIIHMACKey         string
	TokenEncKey        string
	AllowDevDualCoSign bool
	Clock              func() time.Time
}

func NewService(repo Repository, cfg ConfigProvider, hub PayoutHubClient, audit AuditRecorder, media MediaURLResolver, gen *idgen.Generator, scfg ServiceConfig) *Service {
	clock := scfg.Clock
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	hmacKey := []byte(strings.TrimSpace(scfg.PIIHMACKey))
	if len(hmacKey) == 0 {
		if !scfg.AllowDevDualCoSign {
			panic("cashout: PIIHMACKey is required in non-dev mode (T0-6)")
		}
		hmacKey = []byte("luckplay-local-default-payout-hmac-key")
	}
	encKey := []byte(strings.TrimSpace(scfg.TokenEncKey))
	if len(encKey) == 0 {
		if !scfg.AllowDevDualCoSign {
			panic("cashout: TokenEncKey is required in non-dev mode (T0-6)")
		}
		encKey = []byte("luckplay-local-default-payout-enc-key")
	}
	return &Service{
		repo:         repo,
		cfg:          cfg,
		hub:          hub,
		audit:        audit,
		media:        media,
		idgen:        gen,
		piiHMACKey:   hmacKey,
		tokenEncKey:  encKey,
		allowDevDual: scfg.AllowDevDualCoSign,
		clock:        clock,
	}
}

func (s *Service) resolveMedia(key string) string {
	trimmed := strings.TrimSpace(key)
	if trimmed == "" || s.media == nil {
		return trimmed
	}
	return s.media.ResolvePublicURL(trimmed)
}

func generateOrderNo(nowUTC time.Time) (string, error) {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("CSH%s%s", nowUTC.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(b[:]))), nil
}

// ListPayoutAccounts returns active zero-PII payout accounts for a player.
func (s *Service) ListPayoutAccounts(ctx context.Context, siteCode string, userID idgen.ID) ([]PayoutAccount, error) {
	if userID == 0 || strings.TrimSpace(siteCode) == "" {
		return nil, ErrInvalidInput
	}
	return s.repo.ListActivePayoutAccounts(ctx, strings.ToUpper(strings.TrimSpace(siteCode)), userID)
}

// BindPayoutAccount validates channel policy (T0-6), normalizes & masks target (zero plaintext PII),
// checks global anti-sybil dest_hmac uniqueness, and enforces max 5 active accounts per rail.
func (s *Service) BindPayoutAccount(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, req BindPayoutAccountRequest) (PayoutAccount, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if userID == 0 || site == "" {
		return PayoutAccount{}, ErrInvalidInput
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	if _, err := s.cfg.GetActiveSite(ctx, site); err != nil {
		return PayoutAccount{}, ErrSiteUnavailable
	}
	pol, _, ok, err := s.cfg.GetActiveCashoutPolicy(ctx, site, now)
	if err != nil {
		return PayoutAccount{}, err
	}
	if !ok {
		return PayoutAccount{}, ErrCashoutClosed
	}

	rail := ledger.Rail(strings.ToUpper(strings.TrimSpace(req.Rail)))
	chCfg, enabled := pol.FindEnabledChannel(req.ChannelCode)
	if !enabled {
		return PayoutAccount{}, ErrAccountChannelDisabled
	}
	if ledger.Rail(chCfg.Rail) != rail {
		return PayoutAccount{}, fmt.Errorf("%w: channel %s belongs to rail %s", ErrInvalidInput, chCfg.ChannelCode, chCfg.Rail)
	}
	netReq := strings.ToUpper(strings.TrimSpace(req.Network))
	if rail == ledger.RailCryptoUSDT && netReq == "" {
		netReq = chCfg.Network
	}
	if rail == ledger.RailCryptoUSDT && netReq != chCfg.Network {
		return PayoutAccount{}, fmt.Errorf("%w: channel %s requires network %s", ErrInvalidInput, chCfg.ChannelCode, chCfg.Network)
	}

	canonical, masked, normBank, normNet, err := NormalizeAndMaskAccount(rail, chCfg.ChannelCode, req.BankCode, netReq, req.AccountTarget)
	if err != nil {
		return PayoutAccount{}, err
	}
	destHMAC := ComputeDestHMAC(s.piiHMACKey, canonical)
	tokenRef, err := SealProviderTokenRef(s.tokenEncKey, canonical)
	if err != nil {
		return PayoutAccount{}, err
	}
	accID, err := s.idgen.NextID()
	if err != nil {
		return PayoutAccount{}, err
	}
	actor := "usr:" + strings.TrimSpace(userPublicUID)
	return s.repo.BindPayoutAccountTx(ctx, PayoutAccount{
		ID:               accID,
		SiteCode:         site,
		UserID:           userID,
		Rail:             rail,
		ChannelCode:      chCfg.ChannelCode,
		BankCode:         normBank,
		Network:          normNet,
		MaskedLabel:      masked,
		DestHMAC:         destHMAC,
		ProviderTokenRef: tokenRef,
		IsDefault:        req.SetDefault,
		Status:           "ACTIVE",
		CreatedAt:        now,
		UpdatedAt:        now,
	}, actor, now)
}

// SetDefaultPayoutAccount marks one active account as the player's default for its rail.
func (s *Service) SetDefaultPayoutAccount(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, accountID idgen.ID) (PayoutAccount, error) {
	if userID == 0 || accountID == 0 {
		return PayoutAccount{}, ErrInvalidInput
	}
	return s.repo.SetDefaultPayoutAccountTx(ctx, strings.ToUpper(strings.TrimSpace(siteCode)), userID, accountID, "usr:"+strings.TrimSpace(userPublicUID), s.clock().UTC().Truncate(time.Microsecond))
}

// DisablePayoutAccount disables (unbinds) a payout account if no inflight payout leg references it.
func (s *Service) DisablePayoutAccount(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, accountID idgen.ID) error {
	if userID == 0 || accountID == 0 {
		return ErrInvalidInput
	}
	return s.repo.DisablePayoutAccountTx(ctx, strings.ToUpper(strings.TrimSpace(siteCode)), userID, accountID, "usr:"+strings.TrimSpace(userPublicUID), s.clock().UTC().Truncate(time.Microsecond))
}

// EvaluateApprovalTier implements T0-3 strict 4-tier priority decision:
// 1. HOLD: frozen, daily site net outflow cap exceeded, or risk_watch with large amount
// 2. DUAL_2_OF_2: single or projected 24h USER / DEST_HASH >= cosign threshold, or RISK_WATCH
// 3. AUTO: single & projected 24h USER & all leg DEST_HASH <= auto threshold, NORMAL mode, and no high-risk flags
// 4. SINGLE_1_OF_1: all remaining valid orders
func EvaluateApprovalTier(
	accountMode string,
	grossMicroUSD int64,
	user24hAfterMicroUSD int64,
	maxDest24hAfterMicroUSD int64,
	siteDailyOutflowAfterMicroUSD int64,
	pol siteconfig.CashoutPolicyConfig,
	splitOverflow bool,
) (ApprovalTier, []string) {
	flags := make([]string, 0, 4)
	if splitOverflow {
		flags = append(flags, "SPLIT_OVERFLOW")
	}
	isWatch := strings.EqualFold(strings.TrimSpace(accountMode), "RISK_WATCH")
	if isWatch {
		flags = append(flags, "ACCOUNT_RISK_WATCH")
	}
	if siteDailyOutflowAfterMicroUSD > pol.DailyNetOutflowCapMicro {
		flags = append(flags, "DAILY_OUTFLOW_CAP_BREACH")
		return TierHold, flags
	}
	if grossMicroUSD >= pol.CoSignSingleMinMicroUSD {
		flags = append(flags, "COSIGN_SINGLE_THRESHOLD")
	}
	if user24hAfterMicroUSD >= pol.CoSign24hUserMinMicroUSD {
		flags = append(flags, "COSIGN_24H_USER_THRESHOLD")
	}
	if maxDest24hAfterMicroUSD >= pol.CoSign24hDestMinMicroUSD {
		flags = append(flags, "COSIGN_24H_DEST_THRESHOLD")
	}
	if isWatch ||
		grossMicroUSD >= pol.CoSignSingleMinMicroUSD ||
		user24hAfterMicroUSD >= pol.CoSign24hUserMinMicroUSD ||
		maxDest24hAfterMicroUSD >= pol.CoSign24hDestMinMicroUSD {
		return TierDual2Of2, flags
	}
	if grossMicroUSD <= pol.AutoSingleMaxMicroUSD &&
		user24hAfterMicroUSD <= pol.Auto24hUserMaxMicroUSD &&
		maxDest24hAfterMicroUSD <= pol.Auto24hDestMaxMicroUSD {
		return TierAuto, flags
	}
	if user24hAfterMicroUSD > pol.Auto24hUserMaxMicroUSD {
		flags = append(flags, "REVIEW_24H_USER_THRESHOLD")
	}
	if maxDest24hAfterMicroUSD > pol.Auto24hDestMaxMicroUSD {
		flags = append(flags, "REVIEW_24H_DEST_THRESHOLD")
	}
	return TierSingle1Of1, flags
}

// GetUserRiskDossier returns zero-PII user risk dossier for Admin drawer.
func (s *Service) GetUserRiskDossier(ctx context.Context, op adminauth.Operator, publicUID string) (UserRiskDossier, error) {
	uid := strings.TrimSpace(publicUID)
	if uid == "" {
		return UserRiskDossier{}, ErrInvalidInput
	}
	d, err := s.repo.GetUserRiskDossierByPublicUID(ctx, uid, s.clock().UTC())
	if err != nil {
		return UserRiskDossier{}, err
	}
	if !op.CanAccessSite(d.SiteCode) {
		return UserRiskDossier{}, adminauth.ErrSiteForbidden
	}
	return d, nil
}

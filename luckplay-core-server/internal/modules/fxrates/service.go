package fxrates

import (
	"context"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/tz"
)

type Service struct {
	repo  Repository
	sites *siteconfig.Service
	auth  *adminauth.Service
	idgen *idgen.Generator
	clock func() time.Time
}

func NewService(repo Repository, sites *siteconfig.Service, auth *adminauth.Service, gen *idgen.Generator, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:  repo,
		sites: sites,
		auth:  auth,
		idgen: gen,
		clock: clock,
	}
}

func (s *Service) ListRates(ctx context.Context, op adminauth.Operator, siteCode string) (active *RateVersion, history []RateVersion, err error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, nil, adminauth.ErrSiteForbidden
	}
	if _, err := s.sites.GetSiteForOperator(ctx, op, site); err != nil {
		return nil, nil, ErrSiteNotFound
	}
	cur, ok, err := s.repo.GetActiveRate(ctx, site)
	if err != nil {
		return nil, nil, err
	}
	if ok {
		active = &cur
	}
	hist, err := s.repo.ListRateHistory(ctx, site, 30)
	if err != nil {
		return nil, nil, err
	}
	return active, hist, nil
}

func (s *Service) PublishRate(ctx context.Context, op adminauth.Operator, siteCode string, req PublishRateRequest, requestID string) (PublishRateReceipt, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return PublishRateReceipt{}, adminauth.ErrSiteForbidden
	}
	if req.BuyRateMicro <= 0 || req.SellRateMicro < req.BuyRateMicro {
		return PublishRateReceipt{}, ErrInvalidSpread
	}
	if req.FiatPayoutFeeMinor < 0 || req.USDTTRC20FeeMicroUSD < 0 || req.USDTBEP20FeeMicroUSD < 0 {
		return PublishRateReceipt{}, ErrInvalidFee
	}

	siteObj, err := s.sites.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return PublishRateReceipt{}, ErrSiteNotFound
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	effectiveAt := now
	if strings.TrimSpace(req.EffectiveAtLocal) != "" {
		parsed, err := tz.LocalToUTC(req.EffectiveAtLocal, siteObj.IANATimezone)
		if err != nil {
			return PublishRateReceipt{}, fmt.Errorf("%w: %v", ErrInvalidEffective, err)
		}
		if parsed.After(now) {
			return PublishRateReceipt{}, fmt.Errorf("%w: future effective_at_local is not permitted", ErrInvalidEffective)
		}
		effectiveAt = parsed
	}

	id, err := s.idgen.NextID()
	if err != nil {
		return PublishRateReceipt{}, err
	}
	nextVersion := req.ExpectedVersion + 1
	target := BuildFXCoSignTarget(siteObj.SiteCode, siteObj.Currency, nextVersion, req, effectiveAt)
	_, digestHex, err := killswitch.ComputeTargetDigest(target)
	if err != nil {
		return PublishRateReceipt{}, ErrInvalidCoSign
	}

	candidate := RateVersion{
		ID:                   id,
		SiteCode:             siteObj.SiteCode,
		Currency:             siteObj.Currency,
		Version:              nextVersion,
		BuyRateMicro:         req.BuyRateMicro,
		SellRateMicro:        req.SellRateMicro,
		FiatPayoutFeeMinor:   req.FiatPayoutFeeMinor,
		USDTTRC20FeeMicroUSD: req.USDTTRC20FeeMicroUSD,
		USDTBEP20FeeMicroUSD: req.USDTBEP20FeeMicroUSD,
		ApprovalID:           req.ApprovalID,
		EffectiveAt:          effectiveAt,
		CreateBy:             op.ActorTag(),
		CreatedAt:            now,
	}

	published, cosignUsed, err := s.repo.PublishVersion(ctx, candidate, req.ExpectedVersion, target, digestHex, now, op.ActorTag())
	if err != nil {
		return PublishRateReceipt{}, err
	}

	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, siteObj.SiteCode, "FX_RATE_PUBLISH", "FX_RATE", fmt.Sprintf("%s:v%d", siteObj.SiteCode, published.Version), requestID, nil, published)
	}
	return PublishRateReceipt{
		SubmittedVersion: published.Version,
		ActiveVersion:    published.Version,
		CoSignUsed:       cosignUsed,
		Rate:             published,
	}, nil
}

// GetEffectiveRate returns the current effective FX version for internal Zone 2 quoting (Unconfigured = Closed).
func (s *Service) GetEffectiveRate(ctx context.Context, siteCode string, nowUTC time.Time) (RateVersion, bool, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if site == "" {
		return RateVersion{}, false, nil
	}
	cur, ok, err := s.repo.GetActiveRate(ctx, site)
	if err != nil || !ok {
		return RateVersion{}, false, err
	}
	if cur.EffectiveAt.After(nowUTC.UTC()) {
		return RateVersion{}, false, nil
	}
	return cur, true, nil
}

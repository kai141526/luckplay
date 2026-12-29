package siteconfig

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/tz"
)

type Service struct {
	phoneRedis *redis.Client
	repo       Repository
	idgen      *idgen.Generator
	auth       *adminauth.Service
	clock      func() time.Time
}

func NewService(repo Repository, gen *idgen.Generator, authSvc *adminauth.Service, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:  repo,
		idgen: gen,
		auth:  authSvc,
		clock: clock,
	}
}

func (s *Service) ListSitesForOperator(ctx context.Context, op adminauth.Operator) ([]Site, error) {
	all, err := s.repo.ListSites(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]Site, 0, len(all))
	for _, st := range all {
		if op.CanAccessSite(st.SiteCode) {
			out = append(out, st)
		}
	}
	return out, nil
}

func (s *Service) GetSiteForOperator(ctx context.Context, op adminauth.Operator, siteCode string) (Site, error) {
	code := normalizeSiteCode(siteCode)
	if !op.CanAccessSite(code) {
		return Site{}, adminauth.ErrSiteForbidden
	}
	return s.repo.GetSite(ctx, code)
}

type UpsertSiteRequest struct {
	SiteCode        string          `json:"site_code"`
	SiteNameI18n    json.RawMessage `json:"site_name_i18n"`
	Currency        string          `json:"currency"`
	DisplaySymbol   string          `json:"display_symbol"`
	DisplayDecimals uint8           `json:"display_decimals"`
	IANATimezone    string          `json:"iana_timezone"`
	Languages       []string        `json:"languages"`
	DefaultLanguage string          `json:"default_language"`
	SettlementMode  SettlementMode  `json:"settlement_mode"`
	IsEnabled       bool            `json:"is_enabled"`
	ExpectedVersion uint64          `json:"expected_version"`
}

func validateSiteRequest(req UpsertSiteRequest) (Site, error) {
	code := normalizeSiteCode(req.SiteCode)
	currency := strings.ToUpper(strings.TrimSpace(req.Currency))
	symbol := strings.TrimSpace(req.DisplaySymbol)
	tzName := strings.TrimSpace(req.IANATimezone)
	defLang := strings.TrimSpace(req.DefaultLanguage)
	mode := req.SettlementMode
	if mode == "" {
		mode = SettlementLocalCurrency
	}

	if !isValidSiteCode(code) || !isValidISO4217(currency) || symbol == "" || req.DisplayDecimals > 6 {
		return Site{}, ErrInvalidSiteInput
	}
	if _, err := tz.LoadLocation(tzName); err != nil {
		return Site{}, fmt.Errorf("%w: %v", ErrInvalidSiteInput, err)
	}
	if !json.Valid(req.SiteNameI18n) || len(req.SiteNameI18n) == 0 {
		return Site{}, fmt.Errorf("%w: site_name_i18n must be valid JSON", ErrInvalidSiteInput)
	}
	if len(req.Languages) == 0 || defLang == "" {
		return Site{}, fmt.Errorf("%w: languages and default_language required", ErrInvalidSiteInput)
	}
	hasDefault := false
	for _, l := range req.Languages {
		if l == defLang {
			hasDefault = true
			break
		}
	}
	if !hasDefault {
		return Site{}, fmt.Errorf("%w: default_language must appear in languages", ErrInvalidSiteInput)
	}
	if mode != SettlementLocalCurrency && mode != SettlementUSDBase {
		return Site{}, fmt.Errorf("%w: invalid settlement_mode", ErrInvalidSiteInput)
	}

	return Site{
		SiteCode:        code,
		SiteNameI18n:    req.SiteNameI18n,
		Currency:        currency,
		DisplaySymbol:   symbol,
		DisplayDecimals: req.DisplayDecimals,
		IANATimezone:    tzName,
		CalendarType:    "GREGORIAN",
		Languages:       append([]string(nil), req.Languages...),
		DefaultLanguage: defLang,
		SettlementMode:  mode,
		IsEnabled:       req.IsEnabled,
	}, nil
}

func (s *Service) CreateSite(ctx context.Context, op adminauth.Operator, req UpsertSiteRequest, requestID string) (Site, error) {
	if !op.CanAccessSite(normalizeSiteCode(req.SiteCode)) {
		return Site{}, adminauth.ErrSiteForbidden
	}
	site, err := validateSiteRequest(req)
	if err != nil {
		return Site{}, err
	}
	site.Version = 1
	site.UpdatedAt = s.clock().UTC().Truncate(time.Microsecond)
	var release func() error
	if s.phoneRedis != nil {
		release, err = s.beginSiteChange(ctx, site.SiteCode)
		if err != nil {
			return Site{}, err
		}
	}
	created, err := s.repo.CreateSite(ctx, site, op.ActorTag())
	if release != nil {
		if e := release(); e != nil {
			return Site{}, e
		}
	}
	if err != nil {
		return Site{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, created.SiteCode, "SITE_CREATE", "SITE", created.SiteCode, requestID, nil, created)
	}
	return created, nil
}

func (s *Service) UpdateSite(ctx context.Context, op adminauth.Operator, req UpsertSiteRequest, requestID string) (Site, error) {
	if !op.CanAccessSite(normalizeSiteCode(req.SiteCode)) {
		return Site{}, adminauth.ErrSiteForbidden
	}
	site, err := validateSiteRequest(req)
	if err != nil {
		return Site{}, err
	}
	if req.ExpectedVersion == 0 {
		return Site{}, ErrVersionConflict
	}
	before, err := s.repo.GetSite(ctx, site.SiteCode)
	if err != nil {
		return Site{}, err
	}
	site.UpdatedAt = s.clock().UTC().Truncate(time.Microsecond)
	var release func() error
	if s.phoneRedis != nil {
		release, err = s.beginSiteChange(ctx, site.SiteCode)
		if err != nil {
			return Site{}, err
		}
	}
	updated, err := s.repo.UpdateSite(ctx, site, req.ExpectedVersion, op.ActorTag())
	if release != nil {
		if e := release(); e != nil {
			return Site{}, e
		}
	}
	if err != nil {
		return Site{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, updated.SiteCode, "SITE_UPDATE", "SITE", updated.SiteCode, requestID, before, updated)
	}
	return updated, nil
}

type PublishPolicyRequest struct {
	ExpectedVersion  uint64          `json:"expected_version"`
	ConfigJSON       json.RawMessage `json:"config_json"`
	EffectiveAtLocal string          `json:"effective_at_local,omitempty"` // Optional site-local datetime; converted to UTC via site's IANA timezone
}

func (s *Service) GetPolicyState(ctx context.Context, op adminauth.Operator, siteCode string, purpose PolicyPurpose) (active *SitePolicy, history []SitePolicy, err error) {
	code := normalizeSiteCode(siteCode)
	if !op.CanAccessSite(code) {
		return nil, nil, adminauth.ErrSiteForbidden
	}
	if !ValidPurpose(purpose) {
		return nil, nil, ErrInvalidPurpose
	}
	if _, err := s.repo.GetSite(ctx, code); err != nil {
		return nil, nil, err
	}
	p, ok, err := s.repo.GetActivePolicy(ctx, code, purpose)
	if err != nil {
		return nil, nil, err
	}
	if ok {
		active = &p
	}
	hist, err := s.repo.ListPolicyHistory(ctx, code, purpose, 20)
	if err != nil {
		return nil, nil, err
	}
	return active, hist, nil
}

func (s *Service) PublishPolicy(ctx context.Context, op adminauth.Operator, siteCode string, purpose PolicyPurpose, req PublishPolicyRequest, requestID string) (SitePolicy, error) {
	code := normalizeSiteCode(siteCode)
	if !op.CanAccessSite(code) {
		return SitePolicy{}, adminauth.ErrSiteForbidden
	}
	if !ValidPurpose(purpose) {
		return SitePolicy{}, ErrInvalidPurpose
	}
	if len(req.ConfigJSON) == 0 || !json.Valid(req.ConfigJSON) {
		return SitePolicy{}, ErrInvalidSiteInput
	}
	if purpose == PurposePackMargin {
		if _, err := ParseAndValidatePackMarginPolicy(req.ConfigJSON); err != nil {
			return SitePolicy{}, err
		}
	}
	if purpose == PurposeCashout {
		if _, err := ParseAndValidateCashoutPolicy(req.ConfigJSON); err != nil {
			return SitePolicy{}, err
		}
	}
	if purpose == PurposeFirstDeposit {
		if _, err := ParseAndValidateFirstDepositPolicy(req.ConfigJSON); err != nil {
			return SitePolicy{}, err
		}
	}
	if purpose == PurposeAntiAbuse {
		if _, err := ParseAndValidateAntiAbusePolicy(req.ConfigJSON); err != nil {
			return SitePolicy{}, err
		}
	}
	site, err := s.repo.GetSite(ctx, code)
	if err != nil {
		return SitePolicy{}, err
	}

	now := s.clock().UTC().Truncate(time.Microsecond)
	effectiveAt := now
	if strings.TrimSpace(req.EffectiveAtLocal) != "" {
		parsed, err := tz.LocalToUTC(req.EffectiveAtLocal, site.IANATimezone)
		if err != nil {
			return SitePolicy{}, fmt.Errorf("%w: %v", ErrInvalidSiteInput, err)
		}
		// S1.1 uses immediate-activation versioning; reject future effective_at to prevent premature opening.
		if parsed.After(now) {
			return SitePolicy{}, fmt.Errorf("%w: future effective_at_local is not permitted", ErrInvalidSiteInput)
		}
		effectiveAt = parsed
	}

	id, err := s.idgen.NextID()
	if err != nil {
		return SitePolicy{}, err
	}
	pol := SitePolicy{
		ID:          id,
		SiteCode:    code,
		Purpose:     purpose,
		Version:     req.ExpectedVersion + 1,
		IsActive:    true,
		ConfigJSON:  req.ConfigJSON,
		EffectiveAt: effectiveAt,
		CreateBy:    op.ActorTag(),
		CreatedAt:   now,
	}
	var refresh func() error
	if purpose == PurposeAntiAbuse && s.phoneRedis != nil {
		refresh, err = s.beginSiteChange(ctx, code)
		if err != nil {
			return SitePolicy{}, fmt.Errorf("phone policy cache unavailable: %w", err)
		}
	}
	published, err := s.repo.PublishPolicy(ctx, pol, req.ExpectedVersion, op.ActorTag())
	if refresh != nil {
		if cacheErr := refresh(); cacheErr != nil {
			return SitePolicy{}, fmt.Errorf("phone policy sync pending: %w", cacheErr)
		}
	}
	if err != nil {
		return SitePolicy{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, code, "POLICY_PUBLISH", "POLICY", fmt.Sprintf("%s:%s:v%d", code, purpose, published.Version), requestID, nil, published)
	}
	return published, nil
}

// GetPublicBootstrap returns the public read-only site configuration for X-Site-Country.
// Invariant T0-6 (Unconfigured = Closed): disabled/missing sites return ErrSiteDisabled,
// and every unconfigured purpose strictly reports false (never borrows another country's default).
func (s *Service) GetPublicBootstrap(ctx context.Context, siteCode string) (SiteBootstrap, error) {
	code := normalizeSiteCode(siteCode)
	if !isValidSiteCode(code) {
		return SiteBootstrap{}, ErrSiteDisabled
	}
	site, err := s.repo.GetSite(ctx, code)
	if err != nil || !site.IsEnabled {
		return SiteBootstrap{}, ErrSiteDisabled
	}

	openMap := make(map[string]bool, len(AllPolicyPurposes))
	for _, p := range AllPolicyPurposes {
		openMap[string(p)] = false
	}
	activePolicies, err := s.repo.ListActivePolicies(ctx, code)
	if err != nil {
		return SiteBootstrap{}, err
	}
	now := s.clock().UTC()
	topupChannels := make([]PublicTopupChannel, 0)
	cashoutChannels := make([]PublicCashoutChannel, 0)
	for _, pol := range activePolicies {
		if !pol.IsActive || pol.EffectiveAt.After(now) {
			continue
		}
		if pol.Purpose == PurposeTopup {
			var parsed struct {
				Enabled  *bool `json:"enabled"`
				Channels []struct {
					ChannelCode    string `json:"channel_code"`
					Rail           string `json:"rail"`
					WireCurrency   string `json:"wire_currency"`
					Enabled        bool   `json:"enabled"`
					MinCreditMinor int64  `json:"min_credit_minor"`
					MaxCreditMinor int64  `json:"max_credit_minor"`
				} `json:"channels"`
			}
			if err := json.Unmarshal(pol.ConfigJSON, &parsed); err == nil {
				if parsed.Enabled != nil && !*parsed.Enabled {
					openMap[string(PurposeTopup)] = false
					continue
				}
				openMap[string(PurposeTopup)] = true
				for _, ch := range parsed.Channels {
					if !ch.Enabled || strings.TrimSpace(ch.ChannelCode) == "" || ch.MinCreditMinor <= 0 || ch.MaxCreditMinor < ch.MinCreditMinor {
						continue
					}
					topupChannels = append(topupChannels, PublicTopupChannel{
						ChannelCode:    strings.ToUpper(strings.TrimSpace(ch.ChannelCode)),
						Rail:           strings.ToUpper(strings.TrimSpace(ch.Rail)),
						WireCurrency:   strings.ToUpper(strings.TrimSpace(ch.WireCurrency)),
						MinCreditMinor: ch.MinCreditMinor,
						MaxCreditMinor: ch.MaxCreditMinor,
					})
				}
				continue
			}
		}
		if pol.Purpose == PurposeCashout {
			if cfg, err := ParseAndValidateCashoutPolicy(pol.ConfigJSON); err == nil {
				anyEnabled := false
				for _, ch := range cfg.Channels {
					if !ch.Enabled {
						continue
					}
					anyEnabled = true
					cashoutChannels = append(cashoutChannels, PublicCashoutChannel{
						ChannelCode:    ch.ChannelCode,
						Rail:           ch.Rail,
						Network:        ch.Network,
						MinPayoutMinor: ch.MinPayoutMinor,
						MaxPayoutMinor: ch.MaxPayoutMinor,
					})
				}
				openMap[string(PurposeCashout)] = anyEnabled
				continue
			}
			openMap[string(PurposeCashout)] = false
			continue
		}
		openMap[string(pol.Purpose)] = true
	}

	return SiteBootstrap{
		SiteCode:        site.SiteCode,
		SiteNameI18n:    site.SiteNameI18n,
		Currency:        site.Currency,
		DisplaySymbol:   site.DisplaySymbol,
		DisplayDecimals: site.DisplayDecimals,
		IANATimezone:    site.IANATimezone,
		CalendarType:    site.CalendarType,
		Languages:       site.Languages,
		DefaultLanguage: site.DefaultLanguage,
		SettlementMode:  site.SettlementMode,
		PurposesOpen:    openMap,
		TopupChannels:   topupChannels,
		CashoutChannels: cashoutChannels,
	}, nil
}

// GetEffectivePolicy returns the active, already-effective policy for internal Zone 2 business modules.
func (s *Service) GetEffectivePolicy(ctx context.Context, siteCode string, purpose PolicyPurpose, nowUTC time.Time) (SitePolicy, bool, error) {
	code := normalizeSiteCode(siteCode)
	if !isValidSiteCode(code) || !ValidPurpose(purpose) {
		return SitePolicy{}, false, nil
	}
	pol, ok, err := s.repo.GetActivePolicy(ctx, code, purpose)
	if err != nil || !ok {
		return SitePolicy{}, false, err
	}
	if !pol.IsActive || pol.EffectiveAt.After(nowUTC.UTC()) {
		return SitePolicy{}, false, nil
	}
	return pol, true, nil
}

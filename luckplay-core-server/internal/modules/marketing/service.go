package marketing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

type dbQuerier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

type Service struct {
	db                 *sql.DB
	idGen              *idgen.Generator
	siteCfg            *siteconfig.Service
	siteRepo           siteconfig.Repository
	fxSvc              *fxrates.Service
	adminAuth          *adminauth.Service
	registry           *StrategyRegistry
	codeHMACKey        string
	allowDevDualCoSign bool
	clock              func() time.Time
	promoGate          func(ctx context.Context, siteCode string, userID idgen.ID) error
}

func (s *Service) SetPromoGate(fn func(ctx context.Context, siteCode string, userID idgen.ID) error) {
	s.promoGate = fn
}

func NewService(
	db *sql.DB,
	idGen *idgen.Generator,
	siteCfg *siteconfig.Service,
	siteRepo siteconfig.Repository,
	fxSvc *fxrates.Service,
	adminAuth *adminauth.Service,
	codeHMACKey string,
	allowDevDualCoSign bool,
	clock func() time.Time,
) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if strings.TrimSpace(codeHMACKey) == "" {
		codeHMACKey = "local-dev-redeem-hmac-key"
	}
	return &Service{
		db:                 db,
		idGen:              idGen,
		siteCfg:            siteCfg,
		siteRepo:           siteRepo,
		fxSvc:              fxSvc,
		adminAuth:          adminAuth,
		registry:           NewDefaultStrategyRegistry(),
		codeHMACKey:        codeHMACKey,
		allowDevDualCoSign: allowDevDualCoSign,
		clock:              clock,
	}
}

func (s *Service) Registry() *StrategyRegistry { return s.registry }

type fxSnapInfo struct {
	ID            idgen.ID
	BuyRateMicro  int64
	SellRateMicro int64
}

func (s *Service) getLatestFXRate(ctx context.Context, siteCode string, nowUTC time.Time) (fxSnapInfo, bool) {
	if s.fxSvc == nil {
		return fxSnapInfo{}, false
	}
	ver, ok, err := s.fxSvc.GetEffectiveRate(ctx, siteCode, nowUTC)
	if err != nil || !ok || ver.SellRateMicro <= 0 {
		return fxSnapInfo{}, false
	}
	return fxSnapInfo{
		ID:            ver.ID,
		BuyRateMicro:  ver.BuyRateMicro,
		SellRateMicro: ver.SellRateMicro,
	}, true
}

// Never invent a 1:1 FX rate for a budget debit.
func (s *Service) minorToMicroUSD(amountMinor int64, displayDecimals uint8, fx fxSnapInfo, hasFX bool, roundUp bool) (int64, error) {
	if !hasFX || fx.SellRateMicro <= 0 {
		return 0, ErrFXUnavailable
	}
	amount := ConvertMinorToMicroUSDByFX(amountMinor, displayDecimals, fx.SellRateMicro, roundUp)
	if amountMinor > 0 && amount <= 0 {
		return 0, ErrInvalidInput
	}
	return amount, nil
}

func (s *Service) verifyActiveEscrowPool(ctx context.Context, siteCode, poolCode string) error {
	var pSite, status string
	err := s.db.QueryRowContext(ctx, `
		SELECT site_code, status FROM br_treasury_escrow_pools
		WHERE pool_code = ? AND is_delete = 0`, poolCode).Scan(&pSite, &status)
	if errors.Is(err, sql.ErrNoRows) || pSite != siteCode || status != "ACTIVE" {
		return ErrEscrowPoolNotFound
	}
	return err
}

// ==================== Voucher Templates CRUD ====================

type UpsertVoucherTemplateRequest struct {
	ID                idgen.ID        `json:"id,omitempty"`
	SiteCode          string          `json:"site_code"`
	Name              string          `json:"name"`
	NameI18n          json.RawMessage `json:"name_i18n"`
	VoucherType       string          `json:"voucher_type"`
	BenefitSpecJSON   json.RawMessage `json:"benefit_spec_json"`
	DefaultExpireDays int             `json:"default_expire_days"`
	GuaranteeMicroUSD int64           `json:"guarantee_micro_usd"`
	EscrowPoolCode    string          `json:"escrow_pool_code"`
	Status            string          `json:"status"`
}

func (s *Service) UpsertVoucherTemplate(ctx context.Context, op adminauth.Operator, req UpsertVoucherTemplateRequest, requestID string) (VoucherTemplate, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return VoucherTemplate{}, adminauth.ErrSiteForbidden
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 128 {
		return VoucherTemplate{}, fmt.Errorf("%w: name required", ErrInvalidInput)
	}
	strat, ok := s.registry.GetVoucher(req.VoucherType)
	if !ok {
		return VoucherTemplate{}, fmt.Errorf("%w: %s", ErrUnsupportedStrategy, req.VoucherType)
	}
	normSpec, err := strat.ValidateAndNormalizeSpec(req.BenefitSpecJSON)
	if err != nil {
		return VoucherTemplate{}, err
	}
	days := req.DefaultExpireDays
	if days < 1 || days > 365 {
		return VoucherTemplate{}, fmt.Errorf("%w: default_expire_days must be in 1..365", ErrInvalidInput)
	}
	poolCode := strings.ToUpper(strings.TrimSpace(req.EscrowPoolCode))
	if err := s.verifyActiveEscrowPool(ctx, site, poolCode); err != nil {
		return VoucherTemplate{}, err
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	if status == "" {
		status = "DRAFT"
	}
	if status != "DRAFT" && status != "ACTIVE" && status != "PAUSED" {
		return VoucherTemplate{}, fmt.Errorf("%w: invalid template status", ErrInvalidInput)
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return VoucherTemplate{}, err
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	guar := req.GuaranteeMicroUSD
	if guar <= 0 {
		fxSnap, hasFX := s.getLatestFXRate(ctx, site, now)
		if strat.VoucherType() == VoucherTypeTopupBonus {
			var sp TopupBonusSpec
			_ = json.Unmarshal(normSpec, &sp)
			guar, err = s.minorToMicroUSD(sp.MaxBonusMinor, st.DisplayDecimals, fxSnap, hasFX, true)
			if err != nil {
				return VoucherTemplate{}, err
			}
		} else {
			var sp Shipping1BoxSpec
			_ = json.Unmarshal(normSpec, &sp)
			if sp.MaxDiscountMinor > 0 {
				guar, err = s.minorToMicroUSD(sp.MaxDiscountMinor, st.DisplayDecimals, fxSnap, hasFX, true)
				if err != nil {
					return VoucherTemplate{}, err
				}
			} else {
				guar = 5_000_000
			}
		}
	}
	nameI18n := req.NameI18n
	if len(nameI18n) == 0 || !json.Valid(nameI18n) {
		nameI18n, _ = json.Marshal(map[string]string{"en": name, "zh-Hans": name})
	}
	actor := op.ActorTag()

	if req.ID == 0 {
		id, err := s.idGen.NextID()
		if err != nil {
			return VoucherTemplate{}, err
		}
		code, err := generateBizRef("TPL", now)
		if err != nil {
			return VoucherTemplate{}, err
		}
		if _, err := s.db.ExecContext(ctx, `
			INSERT INTO mkt_voucher_templates (
				id, template_code, site_code, currency, name, name_i18n, apply_domain, voucher_type,
				benefit_spec_json, default_expire_days, guarantee_micro_usd, escrow_pool_code, status,
				version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
			id, code, site, st.Currency, name, string(nameI18n), strat.ApplyDomain(), strat.VoucherType(),
			string(normSpec), days, guar, poolCode, status, actor, actor, now, now); err != nil {
			return VoucherTemplate{}, err
		}
		out, err := s.getVoucherTemplateByID(ctx, id)
		if err == nil && s.adminAuth != nil {
			_ = s.adminAuth.RecordAudit(ctx, op, site, "VOUCHER_TEMPLATE_CREATE", "VOUCHER_TEMPLATE", code, requestID, nil, out)
		}
		return out, err
	}

	existing, err := s.getVoucherTemplateByID(ctx, req.ID)
	if err != nil {
		return VoucherTemplate{}, err
	}
	if existing.SiteCode != site {
		return VoucherTemplate{}, adminauth.ErrSiteForbidden
	}
	if _, err := s.db.ExecContext(ctx, `
		UPDATE mkt_voucher_templates
		SET name = ?, name_i18n = ?, apply_domain = ?, voucher_type = ?, benefit_spec_json = ?,
		    default_expire_days = ?, guarantee_micro_usd = ?, escrow_pool_code = ?, status = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND is_delete = 0`,
		name, string(nameI18n), strat.ApplyDomain(), strat.VoucherType(), string(normSpec),
		days, guar, poolCode, status, actor, now, req.ID); err != nil {
		return VoucherTemplate{}, err
	}
	out, err := s.getVoucherTemplateByID(ctx, req.ID)
	if err == nil && s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "VOUCHER_TEMPLATE_UPDATE", "VOUCHER_TEMPLATE", out.TemplateCode, requestID, existing, out)
	}
	return out, err
}

func (s *Service) getVoucherTemplateByID(ctx context.Context, id idgen.ID) (VoucherTemplate, error) {
	var t VoucherTemplate
	err := s.db.QueryRowContext(ctx, `
		SELECT id, template_code, site_code, currency, name, name_i18n, apply_domain, voucher_type,
		       benefit_spec_json, default_expire_days, guarantee_micro_usd, escrow_pool_code, status, version, created_at, updated_at
		FROM mkt_voucher_templates WHERE id = ? AND is_delete = 0`, id).
		Scan(&t.ID, &t.TemplateCode, &t.SiteCode, &t.Currency, &t.Name, &t.NameI18n, &t.ApplyDomain, &t.VoucherType,
			&t.BenefitSpecJSON, &t.DefaultExpireDays, &t.GuaranteeMicroUSD, &t.EscrowPoolCode, &t.Status, &t.Version, &t.CreatedAt, &t.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return VoucherTemplate{}, ErrNotFound
	}
	return t, err
}

func (s *Service) ListVoucherTemplates(ctx context.Context, op adminauth.Operator, siteCode string) ([]VoucherTemplate, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, template_code, site_code, currency, name, name_i18n, apply_domain, voucher_type,
		       benefit_spec_json, default_expire_days, guarantee_micro_usd, escrow_pool_code, status, version, created_at, updated_at
		FROM mkt_voucher_templates
		WHERE site_code = ? AND is_delete = 0
		ORDER BY id DESC LIMIT 100`, site)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]VoucherTemplate, 0)
	for rows.Next() {
		var t VoucherTemplate
		if err := rows.Scan(&t.ID, &t.TemplateCode, &t.SiteCode, &t.Currency, &t.Name, &t.NameI18n, &t.ApplyDomain, &t.VoucherType,
			&t.BenefitSpecJSON, &t.DefaultExpireDays, &t.GuaranteeMicroUSD, &t.EscrowPoolCode, &t.Status, &t.Version, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// ==================== Strategy Campaigns CRUD (mkt_campaigns, non-overlapping ACTIVE windows) ====================

type UpsertCampaignRequest struct {
	ID             idgen.ID        `json:"id,omitempty"`
	SiteCode       string          `json:"site_code"`
	CampaignType   string          `json:"campaign_type"`
	Title          string          `json:"title"`
	TitleI18n      json.RawMessage `json:"title_i18n"`
	RuleConfigJSON json.RawMessage `json:"rule_config_json"`
	Priority       int             `json:"priority"`
	EscrowPoolCode string          `json:"escrow_pool_code"`
	StartsAtUTC    time.Time       `json:"starts_at"`
	EndsAtUTC      time.Time       `json:"ends_at"`
	Status         string          `json:"status"` // DRAFT | ACTIVE | PAUSED | ENDED
}

func (s *Service) UpsertCampaign(ctx context.Context, op adminauth.Operator, req UpsertCampaignRequest, requestID string) (Campaign, error) {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if !op.CanAccessSite(site) {
		return Campaign{}, adminauth.ErrSiteForbidden
	}
	strat, ok := s.registry.GetCampaign(req.CampaignType)
	if !ok {
		return Campaign{}, fmt.Errorf("%w: %s", ErrUnsupportedStrategy, req.CampaignType)
	}
	normRule, err := strat.ValidateAndNormalizeRule(req.RuleConfigJSON)
	if err != nil {
		return Campaign{}, err
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = strat.CampaignType()
	}
	startsAt := req.StartsAtUTC.UTC().Truncate(time.Microsecond)
	endsAt := req.EndsAtUTC.UTC().Truncate(time.Microsecond)
	if startsAt.IsZero() || !endsAt.After(startsAt) {
		return Campaign{}, fmt.Errorf("%w: ends_at must be strictly after starts_at", ErrInvalidInput)
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	if status == "" {
		status = "DRAFT"
	}
	if status != "DRAFT" && status != "ACTIVE" && status != "PAUSED" && status != "ENDED" {
		return Campaign{}, fmt.Errorf("%w: invalid campaign status", ErrInvalidInput)
	}
	poolCode := strings.ToUpper(strings.TrimSpace(req.EscrowPoolCode))
	if err := s.verifyActiveEscrowPool(ctx, site, poolCode); err != nil {
		return Campaign{}, err
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return Campaign{}, err
	}
	titleI18n := req.TitleI18n
	if len(titleI18n) == 0 || !json.Valid(titleI18n) {
		titleI18n, _ = json.Marshal(map[string]string{"en": title, "zh-Hans": title})
	}
	prio := req.Priority
	if prio == 0 {
		prio = 100
	}
	now := s.clock().UTC().Truncate(time.Microsecond)
	actor := op.ActorTag()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return Campaign{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Guard against overlapping ACTIVE windows for same site + campaign_type
	if status == "ACTIVE" {
		var overlapCnt int
		if err := tx.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM mkt_campaigns
			WHERE site_code = ? AND campaign_type = ? AND status = 'ACTIVE' AND is_delete = 0
			  AND id <> ? AND starts_at < ? AND ends_at > ? FOR UPDATE`,
			site, strat.CampaignType(), req.ID, endsAt, startsAt).Scan(&overlapCnt); err != nil {
			return Campaign{}, err
		}
		if overlapCnt > 0 {
			return Campaign{}, ErrCampaignWindowOverlap
		}
	}

	var finalID idgen.ID
	if req.ID == 0 {
		finalID, err = s.idGen.NextID()
		if err != nil {
			return Campaign{}, err
		}
		code, err := generateBizRef("CMP", now)
		if err != nil {
			return Campaign{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO mkt_campaigns (
				id, campaign_code, site_code, campaign_type, currency, title, title_i18n,
				rule_config_json, priority, escrow_pool_code, starts_at, ends_at, status,
				version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
			finalID, code, site, strat.CampaignType(), st.Currency, title, string(titleI18n),
			string(normRule), prio, poolCode, startsAt, endsAt, status, actor, actor, now, now); err != nil {
			return Campaign{}, err
		}
	} else {
		var existSite string
		if err := tx.QueryRowContext(ctx, `SELECT site_code FROM mkt_campaigns WHERE id = ? AND is_delete = 0 FOR UPDATE`, req.ID).Scan(&existSite); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return Campaign{}, ErrNotFound
			}
			return Campaign{}, err
		}
		if existSite != site {
			return Campaign{}, adminauth.ErrSiteForbidden
		}
		finalID = req.ID
		if _, err := tx.ExecContext(ctx, `
			UPDATE mkt_campaigns
			SET title = ?, title_i18n = ?, rule_config_json = ?, priority = ?, escrow_pool_code = ?,
			    starts_at = ?, ends_at = ?, status = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`,
			title, string(titleI18n), string(normRule), prio, poolCode, startsAt, endsAt, status, actor, now, req.ID); err != nil {
			return Campaign{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Campaign{}, err
	}

	out, err := s.getCampaignByID(ctx, finalID)
	if err == nil && s.adminAuth != nil {
		_ = s.adminAuth.RecordAudit(ctx, op, site, "CAMPAIGN_UPSERT", "CAMPAIGN", out.CampaignCode, requestID, nil, out)
	}
	return out, err
}

func (s *Service) getCampaignByID(ctx context.Context, id idgen.ID) (Campaign, error) {
	var c Campaign
	err := s.db.QueryRowContext(ctx, `
		SELECT id, campaign_code, site_code, campaign_type, currency, title, title_i18n,
		       rule_config_json, priority, escrow_pool_code, starts_at, ends_at, status, version, created_at, updated_at
		FROM mkt_campaigns WHERE id = ? AND is_delete = 0`, id).
		Scan(&c.ID, &c.CampaignCode, &c.SiteCode, &c.CampaignType, &c.Currency, &c.Title, &c.TitleI18n,
			&c.RuleConfigJSON, &c.Priority, &c.EscrowPoolCode, &c.StartsAt, &c.EndsAt, &c.Status, &c.Version, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return Campaign{}, ErrNotFound
	}
	return c, err
}

func (s *Service) ListCampaigns(ctx context.Context, op adminauth.Operator, siteCode, campaignType string) ([]Campaign, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	q := `SELECT id, campaign_code, site_code, campaign_type, currency, title, title_i18n,
	             rule_config_json, priority, escrow_pool_code, starts_at, ends_at, status, version, created_at, updated_at
	      FROM mkt_campaigns WHERE site_code = ? AND is_delete = 0`
	args := []any{site}
	if ct := strings.ToUpper(strings.TrimSpace(campaignType)); ct != "" {
		q += ` AND campaign_type = ?`
		args = append(args, ct)
	}
	q += ` ORDER BY id DESC LIMIT 100`
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]Campaign, 0)
	for rows.Next() {
		var c Campaign
		if err := rows.Scan(&c.ID, &c.CampaignCode, &c.SiteCode, &c.CampaignType, &c.Currency, &c.Title, &c.TitleI18n,
			&c.RuleConfigJSON, &c.Priority, &c.EscrowPoolCode, &c.StartsAt, &c.EndsAt, &c.Status, &c.Version, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Service) findActiveTopupPeriod(ctx context.Context, q dbQuerier, siteCode string, nowUTC time.Time) (Campaign, TopupBonusPeriodRule, bool, error) {
	var c Campaign
	err := q.QueryRowContext(ctx, `
		SELECT id, campaign_code, site_code, campaign_type, currency, title, title_i18n,
		       rule_config_json, priority, escrow_pool_code, starts_at, ends_at, status, version, created_at, updated_at
		FROM mkt_campaigns
		WHERE site_code = ? AND campaign_type = ? AND status = 'ACTIVE' AND is_delete = 0
		  AND starts_at <= ? AND ends_at > ?
		ORDER BY priority ASC, id DESC LIMIT 1`,
		siteCode, CampaignTypeTopupBonusPeriod, nowUTC, nowUTC).
		Scan(&c.ID, &c.CampaignCode, &c.SiteCode, &c.CampaignType, &c.Currency, &c.Title, &c.TitleI18n,
			&c.RuleConfigJSON, &c.Priority, &c.EscrowPoolCode, &c.StartsAt, &c.EndsAt, &c.Status, &c.Version, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return Campaign{}, TopupBonusPeriodRule{}, false, nil
	}
	if err != nil {
		return Campaign{}, TopupBonusPeriodRule{}, false, err
	}
	var rule TopupBonusPeriodRule
	if err := json.Unmarshal(c.RuleConfigJSON, &rule); err != nil {
		return Campaign{}, TopupBonusPeriodRule{}, false, nil
	}
	return c, rule, true, nil
}

func (s *Service) countUserCampaignGrants(ctx context.Context, q dbQuerier, siteCode string, userID idgen.ID, domain, campaignID string) (int64, error) {
	var cnt int64
	err := q.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM mkt_reward_grants
		WHERE site_code = ? AND user_id = ? AND campaign_domain = ? AND campaign_id = ? AND is_delete = 0`,
		siteCode, userID, domain, campaignID).Scan(&cnt)
	return cnt, err
}

// ==================== Queries: Vouchers, Unified Grants Ledger, Rolling 7d Subsidy, Player Hub ====================

func (s *Service) getVoucherByID(ctx context.Context, q dbQuerier, id idgen.ID) (UserVoucher, error) {
	var v UserVoucher
	var tplID, escResID, reissueID sql.NullInt64
	var usedAt, voidedAt sql.NullTime
	err := q.QueryRowContext(ctx, `
		SELECT id, voucher_no, site_code, user_id, template_id, currency, apply_domain, voucher_type,
		       title, benefit_spec_json, guarantee_micro_usd, escrow_pool_code, escrow_reservation_id,
		       source_type, source_ref_id, reissued_from_id, status, locked_ref_type, locked_ref_id,
		       used_ref_type, used_ref_id, used_discount_minor, expires_at, used_at, voided_at, void_reason, version, created_at
		FROM mkt_user_vouchers WHERE id = ? AND is_delete = 0`, id).
		Scan(&v.ID, &v.VoucherNo, &v.SiteCode, &v.UserID, &tplID, &v.Currency, &v.ApplyDomain, &v.VoucherType,
			&v.Title, &v.BenefitSpecJSON, &v.GuaranteeMicroUSD, &v.EscrowPoolCode, &escResID,
			&v.SourceType, &v.SourceRefID, &reissueID, &v.Status, &v.LockedRefType, &v.LockedRefID,
			&v.UsedRefType, &v.UsedRefID, &v.UsedDiscountMinor, &v.ExpiresAt, &usedAt, &voidedAt, &v.VoidReason, &v.Version, &v.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return UserVoucher{}, ErrNotFound
	}
	if err != nil {
		return UserVoucher{}, err
	}
	if tplID.Valid {
		t := idgen.ID(tplID.Int64)
		v.TemplateID = &t
	}
	if escResID.Valid {
		r := idgen.ID(escResID.Int64)
		v.EscrowReservationID = &r
	}
	if reissueID.Valid {
		r := idgen.ID(reissueID.Int64)
		v.ReissuedFromID = &r
	}
	if usedAt.Valid {
		t := usedAt.Time.UTC()
		v.UsedAt = &t
	}
	if voidedAt.Valid {
		t := voidedAt.Time.UTC()
		v.VoidedAt = &t
	}
	return v, nil
}

func (s *Service) ListUserVouchers(ctx context.Context, siteCode string, userID idgen.ID, applyDomain, status string, cursorID idgen.ID, limit int) ([]UserVoucher, error) {
	if limit <= 0 || limit > MaxLimit {
		limit = DefaultLimit
	}
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	now := s.clock().UTC()
	q := `SELECT id, voucher_no, site_code, user_id, template_id, currency, apply_domain, voucher_type,
	             title, benefit_spec_json, guarantee_micro_usd, escrow_pool_code, escrow_reservation_id,
	             source_type, source_ref_id, reissued_from_id, status, locked_ref_type, locked_ref_id,
	             used_ref_type, used_ref_id, used_discount_minor, expires_at, used_at, voided_at, void_reason, version, created_at
	      FROM mkt_user_vouchers
	      WHERE site_code = ? AND user_id = ? AND is_delete = 0`
	args := []any{site, userID}
	if d := strings.ToUpper(strings.TrimSpace(applyDomain)); d != "" {
		q += ` AND apply_domain = ?`
		args = append(args, d)
	}
	if st := strings.ToUpper(strings.TrimSpace(status)); st != "" {
		q += ` AND status = ?`
		args = append(args, st)
	}
	if cursorID > 0 {
		q += ` AND id < ?`
		args = append(args, cursorID)
	}
	q += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]UserVoucher, 0)
	for rows.Next() {
		v, err := scanVoucherRow(rows)
		if err != nil {
			return nil, err
		}
		if v.Status == VoucherStatusAvailable && !v.ExpiresAt.After(now) {
			v.Status = VoucherStatusExpired
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Service) ListAdminVouchers(ctx context.Context, op adminauth.Operator, siteCode, status string, cursorID idgen.ID, limit int) ([]UserVoucher, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	if limit <= 0 || limit > MaxLimit {
		limit = 50
	}
	q := `SELECT v.id, v.voucher_no, v.site_code, v.user_id, v.template_id, v.currency, v.apply_domain, v.voucher_type,
	             v.title, v.benefit_spec_json, v.guarantee_micro_usd, v.escrow_pool_code, v.escrow_reservation_id,
	             v.source_type, v.source_ref_id, v.reissued_from_id, v.status, v.locked_ref_type, v.locked_ref_id,
	             v.used_ref_type, v.used_ref_id, v.used_discount_minor, v.expires_at, v.used_at, v.voided_at, v.void_reason, v.version, v.created_at,
	             u.public_uid
	      FROM mkt_user_vouchers v
	      JOIN bd_users u ON u.id = v.user_id
	      WHERE v.site_code = ? AND v.is_delete = 0`
	args := []any{site}
	if st := strings.ToUpper(strings.TrimSpace(status)); st != "" {
		q += ` AND v.status = ?`
		args = append(args, st)
	}
	if cursorID > 0 {
		q += ` AND v.id < ?`
		args = append(args, cursorID)
	}
	q += ` ORDER BY v.id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]UserVoucher, 0)
	for rows.Next() {
		var v UserVoucher
		var tplID, escResID, reissueID sql.NullInt64
		var usedAt, voidedAt sql.NullTime
		if err := rows.Scan(&v.ID, &v.VoucherNo, &v.SiteCode, &v.UserID, &tplID, &v.Currency, &v.ApplyDomain, &v.VoucherType,
			&v.Title, &v.BenefitSpecJSON, &v.GuaranteeMicroUSD, &v.EscrowPoolCode, &escResID,
			&v.SourceType, &v.SourceRefID, &reissueID, &v.Status, &v.LockedRefType, &v.LockedRefID,
			&v.UsedRefType, &v.UsedRefID, &v.UsedDiscountMinor, &v.ExpiresAt, &usedAt, &voidedAt, &v.VoidReason, &v.Version, &v.CreatedAt,
			&v.PublicUID); err != nil {
			return nil, err
		}
		if tplID.Valid {
			t := idgen.ID(tplID.Int64)
			v.TemplateID = &t
		}
		if escResID.Valid {
			r := idgen.ID(escResID.Int64)
			v.EscrowReservationID = &r
		}
		if reissueID.Valid {
			r := idgen.ID(reissueID.Int64)
			v.ReissuedFromID = &r
		}
		if usedAt.Valid {
			t := usedAt.Time.UTC()
			v.UsedAt = &t
		}
		if voidedAt.Valid {
			t := voidedAt.Time.UTC()
			v.VoidedAt = &t
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func scanVoucherRow(rows *sql.Rows) (UserVoucher, error) {
	var v UserVoucher
	var tplID, escResID, reissueID sql.NullInt64
	var usedAt, voidedAt sql.NullTime
	if err := rows.Scan(&v.ID, &v.VoucherNo, &v.SiteCode, &v.UserID, &tplID, &v.Currency, &v.ApplyDomain, &v.VoucherType,
		&v.Title, &v.BenefitSpecJSON, &v.GuaranteeMicroUSD, &v.EscrowPoolCode, &escResID,
		&v.SourceType, &v.SourceRefID, &reissueID, &v.Status, &v.LockedRefType, &v.LockedRefID,
		&v.UsedRefType, &v.UsedRefID, &v.UsedDiscountMinor, &v.ExpiresAt, &usedAt, &voidedAt, &v.VoidReason, &v.Version, &v.CreatedAt); err != nil {
		return UserVoucher{}, err
	}
	if tplID.Valid {
		t := idgen.ID(tplID.Int64)
		v.TemplateID = &t
	}
	if escResID.Valid {
		r := idgen.ID(escResID.Int64)
		v.EscrowReservationID = &r
	}
	if reissueID.Valid {
		r := idgen.ID(reissueID.Int64)
		v.ReissuedFromID = &r
	}
	if usedAt.Valid {
		t := usedAt.Time.UTC()
		v.UsedAt = &t
	}
	if voidedAt.Valid {
		t := voidedAt.Time.UTC()
		v.VoidedAt = &t
	}
	return v, nil
}

func (s *Service) ListRewardGrants(ctx context.Context, op adminauth.Operator, siteCode, campaignDomain string, cursorID idgen.ID, limit int) ([]RewardGrant, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	if limit <= 0 || limit > MaxLimit {
		limit = 50
	}
	q := `SELECT g.id, g.grant_no, g.site_code, g.user_id, u.public_uid, g.campaign_domain, g.campaign_id,
	             g.trigger_ref_type, g.trigger_ref_id, g.grant_kind, g.currency, g.face_value_minor, g.cost_micro_usd,
	             g.credit_bucket, g.wallet_entry_id, g.voucher_id, g.escrow_pool_code, g.escrow_reservation_id, g.detail_label, g.created_at
	      FROM mkt_reward_grants g
	      JOIN bd_users u ON u.id = g.user_id
	      WHERE g.site_code = ? AND g.is_delete = 0`
	args := []any{site}
	if d := strings.ToUpper(strings.TrimSpace(campaignDomain)); d != "" && d != "ALL" {
		q += ` AND g.campaign_domain = ?`
		args = append(args, d)
	}
	if cursorID > 0 {
		q += ` AND g.id < ?`
		args = append(args, cursorID)
	}
	q += ` ORDER BY g.id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]RewardGrant, 0)
	for rows.Next() {
		var r RewardGrant
		var weID, vchID sql.NullInt64
		if err := rows.Scan(&r.ID, &r.GrantNo, &r.SiteCode, &r.UserID, &r.PublicUID, &r.CampaignDomain, &r.CampaignID,
			&r.TriggerRefType, &r.TriggerRefID, &r.GrantKind, &r.Currency, &r.FaceValueMinor, &r.CostMicroUSD,
			&r.CreditBucket, &weID, &vchID, &r.EscrowPoolCode, &r.EscrowReservationID, &r.DetailLabel, &r.CreatedAt); err != nil {
			return nil, err
		}
		if weID.Valid {
			v := idgen.ID(weID.Int64)
			r.WalletEntryID = &v
		}
		if vchID.Valid {
			v := idgen.ID(vchID.Int64)
			r.VoucherID = &v
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetSubsidyOverview computes rolling 7-day marketing subsidy rate (actual consumed marketing cost / settled paid top-ups).
func (s *Service) GetSubsidyOverview(ctx context.Context, op adminauth.Operator, siteCode string) (SubsidyOverview, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	if !op.CanAccessSite(site) {
		return SubsidyOverview{}, adminauth.ErrSiteForbidden
	}
	st, err := s.siteCfg.GetSiteForOperator(ctx, op, site)
	if err != nil {
		return SubsidyOverview{}, err
	}
	since := s.clock().UTC().Add(-7 * 24 * time.Hour)
	var subMicro, paidMicro int64
	if err := s.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(amount_micro_usd), 0)
		FROM br_treasury_escrow_reservations
		WHERE site_code = ? AND status = 'CONSUMED' AND is_delete = 0 AND updated_at >= ?`, site, since).Scan(&subMicro); err != nil {
		return SubsidyOverview{}, err
	}
	if err := s.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(frozen_micro_usd), 0)
		FROM br_payment_attempts
		WHERE site_code = ? AND purpose = 'TOPUP' AND status = 'SETTLED' AND is_delete = 0 AND settled_at >= ?`, site, since).Scan(&paidMicro); err != nil {
		return SubsidyOverview{}, err
	}
	var bps int64
	if paidMicro > 0 && subMicro > 0 {
		q := new(big.Int).Quo(new(big.Int).Mul(big.NewInt(subMicro), big.NewInt(10000)), big.NewInt(paidMicro))
		if q.IsInt64() {
			bps = q.Int64()
		}
	}
	return SubsidyOverview{
		SiteCode:                 site,
		Currency:                 st.Currency,
		Rolling7dSubsidyMicroUSD: subMicro,
		Rolling7dPaidMicroUSD:    paidMicro,
		Rolling7dSubsidyBps:      bps,
		WarningThresholdBps:      350, // 3.50%
		WarningExceeded:          bps > 350,
	}, nil
}

// ==================== Player Rewards Hub Aggregation ====================

type PlayerWeeklyDayView struct {
	WeeklyDayConfig
	State string `json:"state"` // CLAIMED | CLAIMABLE | LOCKED_THRESHOLD | MISSED | UPCOMING
}

type PlayerWeeklyHubView struct {
	Active               bool                  `json:"active"`
	WeekStartDate        string                `json:"week_start_date,omitempty"`
	TodayDayNo           int                   `json:"today_day_no"`
	MinTopupMinor        int64                 `json:"min_topup_minor"`
	QualifyingTopupMinor int64                 `json:"qualifying_topup_minor"`
	Qualified            bool                  `json:"qualified"`
	Days                 []PlayerWeeklyDayView `json:"days,omitempty"`
}

type PlayerFirstDepositView struct {
	UnlockEnabled         bool  `json:"unlock_enabled"`
	Configured            bool  `json:"configured"`
	Eligible              bool  `json:"eligible"`
	ShowTopBannerHint     bool  `json:"show_top_banner_hint"`
	MinQualifyingMinor    int64 `json:"min_qualifying_minor"`
	BonusBps              int64 `json:"bonus_bps"`
	MaxBonusMinor         int64 `json:"max_bonus_minor"`
	BonusShippingVouchers int64 `json:"bonus_shipping_vouchers"`
}

type PlayerActiveTopupPeriodView struct {
	Active         bool            `json:"active"`
	CampaignCode   string          `json:"campaign_code,omitempty"`
	Title          string          `json:"title,omitempty"`
	TitleI18n      json.RawMessage `json:"title_i18n,omitempty"`
	MinTopupMinor  int64           `json:"min_topup_minor,omitempty"`
	BonusBps       int64           `json:"bonus_bps,omitempty"`
	MaxBonusMinor  int64           `json:"max_bonus_minor,omitempty"`
	MaxUsesPerUser int64           `json:"max_uses_per_user,omitempty"`
	MyUsedCount    int64           `json:"my_used_count,omitempty"`
	EndsAtUTC      *time.Time      `json:"ends_at,omitempty"`
}

type PlayerRewardsHub struct {
	SiteCode            string                      `json:"site_code"`
	Currency            string                      `json:"currency"`
	DisplaySymbol       string                      `json:"display_symbol"`
	DisplayDecimals     uint8                       `json:"display_decimals"`
	HasClaimableReward  bool                        `json:"has_claimable_reward"`
	AvailableVoucherCnt int                         `json:"available_voucher_count"`
	FirstDeposit        PlayerFirstDepositView      `json:"first_deposit"`
	ActiveTopupPeriod   PlayerActiveTopupPeriodView `json:"active_topup_period"`
	WeeklyCheckin       PlayerWeeklyHubView         `json:"weekly_checkin"`
}

func (s *Service) GetPlayerRewardsHub(ctx context.Context, siteCode string, userID idgen.ID) (PlayerRewardsHub, error) {
	site := strings.ToUpper(strings.TrimSpace(siteCode))
	st, err := s.siteRepo.GetSite(ctx, site)
	if err != nil || !st.IsEnabled {
		return PlayerRewardsHub{}, ErrNotFound
	}
	now := s.clock().UTC()
	out := PlayerRewardsHub{
		SiteCode:        site,
		Currency:        st.Currency,
		DisplaySymbol:   st.DisplaySymbol,
		DisplayDecimals: st.DisplayDecimals,
	}

	var firstDepCompleted bool
	if userID != 0 {
		var fdInt int
		_ = s.db.QueryRowContext(ctx, `SELECT first_deposit_completed FROM bd_users WHERE id = ? AND is_delete = 0`, userID).Scan(&fdInt)
		firstDepCompleted = fdInt == 1
		_ = s.db.QueryRowContext(ctx, `
			SELECT COUNT(*) FROM mkt_user_vouchers
			WHERE site_code = ? AND user_id = ? AND status = 'AVAILABLE' AND expires_at > ? AND is_delete = 0`,
			site, userID, now).Scan(&out.AvailableVoucherCnt)
	}

	// 1. First-deposit welcome perk (missing FIRST_DEPOSIT never hides weekly check-in!)
	if fd, ok, err := s.loadFirstDepositPolicy(ctx, s.db, site, now); err == nil && ok && fd.Enabled {
		out.FirstDeposit = PlayerFirstDepositView{
			UnlockEnabled: true, Configured: fd.BonusEnabled,
			Eligible:              !firstDepCompleted,
			ShowTopBannerHint:     fd.BonusEnabled && fd.ShowTopBannerHint && !firstDepCompleted,
			MinQualifyingMinor:    fd.MinQualifyingMinor,
			BonusBps:              fd.BonusBps,
			MaxBonusMinor:         fd.MaxBonusMinor,
			BonusShippingVouchers: fd.BonusShippingVouchers,
		}
	}

	// 2. Active TOPUP_BONUS_PERIOD
	if cmp, rule, ok, err := s.findActiveTopupPeriod(ctx, s.db, site, now); err == nil && ok {
		var myUsed int64
		if userID != 0 {
			myUsed, _ = s.countUserCampaignGrants(ctx, s.db, site, userID, GrantDomainTopupPeriod, cmp.ID.String())
		}
		ends := cmp.EndsAt.UTC()
		out.ActiveTopupPeriod = PlayerActiveTopupPeriodView{
			Active:         true,
			CampaignCode:   cmp.CampaignCode,
			Title:          cmp.Title,
			TitleI18n:      cmp.TitleI18n,
			MinTopupMinor:  rule.MinTopupMinor,
			BonusBps:       rule.BonusBps,
			MaxBonusMinor:  rule.MaxBonusMinor,
			MaxUsesPerUser: rule.MaxUsesPerUser,
			MyUsedCount:    myUsed,
			EndsAtUTC:      &ends,
		}
	}

	// 3. Weekly 7-day check-in (strictly site IANA timezone)
	weekStartStr, todayNo, weekStartUTC, weekEndUTC, err := siteWeekBounds(now, st.IANATimezone)
	if err == nil {
		var weekID idgen.ID
		var minTopup int64
		var daysRaw, status string
		err := s.db.QueryRowContext(ctx, `
			SELECT id, min_topup_minor, days_config_json, status
			FROM mkt_weekly_login_weeks
			WHERE site_code = ? AND week_start_date = ? AND is_delete = 0`, site, weekStartStr).
			Scan(&weekID, &minTopup, &daysRaw, &status)
		if err == nil && status == "ACTIVE" {
			var days []WeeklyDayConfig
			_ = json.Unmarshal([]byte(daysRaw), &days)
			var qualMinor int64
			claimed := make(map[int]bool)
			if userID != 0 {
				var paidSum, cbSum int64
				_ = s.db.QueryRowContext(ctx, `
					SELECT COALESCE(SUM(credit_amount_minor), 0)
					FROM br_payment_attempts
					WHERE site_code = ? AND user_id = ? AND purpose = 'TOPUP' AND status = 'SETTLED' AND is_delete = 0
					  AND COALESCE(paid_at, settled_at, created_at) >= ? AND COALESCE(paid_at, settled_at, created_at) < ?`,
					site, userID, weekStartUTC, weekEndUTC).Scan(&paidSum)
				_ = s.db.QueryRowContext(ctx, `
					SELECT COALESCE(SUM(amount_minor), 0)
					FROM br_user_rail_net_deposit_events
					WHERE site_code = ? AND user_id = ? AND event_type = 'CHARGEBACK_REVERSAL' AND is_delete = 0
					  AND created_at >= ? AND created_at < ?`,
					site, userID, weekStartUTC, weekEndUTC).Scan(&cbSum)
				qualMinor = paidSum - cbSum
				if qualMinor < 0 {
					qualMinor = 0
				}
				cRows, err := s.db.QueryContext(ctx, `SELECT day_no FROM mkt_weekly_login_claims WHERE week_id = ? AND user_id = ? AND is_delete = 0`, weekID, userID)
				if err == nil {
					for cRows.Next() {
						var dn int
						if cRows.Scan(&dn) == nil {
							claimed[dn] = true
						}
					}
					_ = cRows.Close()
				}
			}
			qualified := qualMinor >= minTopup
			dayViews := make([]PlayerWeeklyDayView, 0, len(days))
			for _, d := range days {
				var stStr string
				switch {
				case claimed[d.DayNo]:
					stStr = "CLAIMED"
				case d.DayNo < todayNo:
					stStr = "MISSED"
				case d.DayNo > todayNo:
					stStr = "UPCOMING"
				case userID != 0 && qualified:
					stStr = "CLAIMABLE"
					out.HasClaimableReward = true
				default:
					stStr = "LOCKED_THRESHOLD"
				}
				dayViews = append(dayViews, PlayerWeeklyDayView{WeeklyDayConfig: d, State: stStr})
			}
			out.WeeklyCheckin = PlayerWeeklyHubView{
				Active:               true,
				WeekStartDate:        weekStartStr,
				TodayDayNo:           todayNo,
				MinTopupMinor:        minTopup,
				QualifyingTopupMinor: qualMinor,
				Qualified:            qualified,
				Days:                 dayViews,
			}
		}
	}

	return out, nil
}

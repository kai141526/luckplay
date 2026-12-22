package siteconfig

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"luckplay-core-server/internal/modules/adminauth"
)

type MySQLRepository struct {
	db *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func scanSite(s interface{ Scan(...any) error }) (Site, error) {
	var st Site
	var nameRaw, langsRaw []byte
	var mode string
	var enabled int
	if err := s.Scan(
		&st.SiteCode, &nameRaw, &st.Currency, &st.DisplaySymbol, &st.DisplayDecimals,
		&st.IANATimezone, &st.CalendarType, &langsRaw, &st.DefaultLanguage, &mode,
		&enabled, &st.Version, &st.UpdatedAt,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Site{}, ErrSiteNotFound
		}
		return Site{}, err
	}
	st.SiteNameI18n = json.RawMessage(append([]byte(nil), nameRaw...))
	_ = json.Unmarshal(langsRaw, &st.Languages)
	st.SettlementMode = SettlementMode(mode)
	st.IsEnabled = enabled == 1
	st.UpdatedAt = st.UpdatedAt.UTC()
	return st, nil
}

func (r *MySQLRepository) ListSites(ctx context.Context) ([]Site, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT site_code, site_name_i18n, currency, display_symbol, display_decimals,
		       iana_timezone, calendar_type, languages_json, default_language, settlement_mode,
		       is_enabled, version, updated_at
		FROM cnf_sites
		WHERE is_delete = 0
		ORDER BY site_code ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Site, 0)
	for rows.Next() {
		st, err := scanSite(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) GetSite(ctx context.Context, siteCode string) (Site, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT site_code, site_name_i18n, currency, display_symbol, display_decimals,
		       iana_timezone, calendar_type, languages_json, default_language, settlement_mode,
		       is_enabled, version, updated_at
		FROM cnf_sites
		WHERE site_code = ? AND is_delete = 0`, siteCode)
	return scanSite(row)
}

func (r *MySQLRepository) CreateSite(ctx context.Context, site Site, actor string) (Site, error) {
	langsJSON, err := json.Marshal(site.Languages)
	if err != nil {
		return Site{}, err
	}
	enabled := 0
	if site.IsEnabled {
		enabled = 1
	}
	_, err = r.db.ExecContext(ctx, `
		INSERT INTO cnf_sites
			(site_code, site_name_i18n, currency, display_symbol, display_decimals,
			 iana_timezone, calendar_type, languages_json, default_language, settlement_mode,
			 is_enabled, version, is_delete, create_by, update_by)
		VALUES (?, ?, ?, ?, ?, ?, 'GREGORIAN', ?, ?, ?, ?, 1, 0, ?, ?)`,
		site.SiteCode, string(site.SiteNameI18n), site.Currency, site.DisplaySymbol, site.DisplayDecimals,
		site.IANATimezone, string(langsJSON), site.DefaultLanguage, string(site.SettlementMode),
		enabled, actor, actor,
	)
	if err != nil {
		if strings.Contains(err.Error(), "1062") || strings.Contains(strings.ToLower(err.Error()), "duplicate") {
			return Site{}, adminauth.ErrConflict
		}
		return Site{}, err
	}
	return r.GetSite(ctx, site.SiteCode)
}

func (r *MySQLRepository) UpdateSite(ctx context.Context, site Site, expectedVersion uint64, actor string) (Site, error) {
	langsJSON, err := json.Marshal(site.Languages)
	if err != nil {
		return Site{}, err
	}
	enabled := 0
	if site.IsEnabled {
		enabled = 1
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE cnf_sites
		SET site_name_i18n = ?, currency = ?, display_symbol = ?, display_decimals = ?,
		    iana_timezone = ?, languages_json = ?, default_language = ?, settlement_mode = ?,
		    is_enabled = ?, version = version + 1, update_by = ?
		WHERE site_code = ? AND version = ? AND is_delete = 0`,
		string(site.SiteNameI18n), site.Currency, site.DisplaySymbol, site.DisplayDecimals,
		site.IANATimezone, string(langsJSON), site.DefaultLanguage, string(site.SettlementMode),
		enabled, actor, site.SiteCode, expectedVersion,
	)
	if err != nil {
		return Site{}, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return Site{}, ErrVersionConflict
	}
	return r.GetSite(ctx, site.SiteCode)
}

func scanPolicy(s interface{ Scan(...any) error }) (SitePolicy, error) {
	var p SitePolicy
	var purpose string
	var isActive int
	var cfgRaw []byte
	if err := s.Scan(&p.ID, &p.SiteCode, &purpose, &p.Version, &isActive, &cfgRaw, &p.EffectiveAt, &p.CreateBy, &p.CreatedAt); err != nil {
		return SitePolicy{}, err
	}
	p.Purpose = PolicyPurpose(purpose)
	p.IsActive = isActive == 1
	p.ConfigJSON = json.RawMessage(append([]byte(nil), cfgRaw...))
	p.EffectiveAt = p.EffectiveAt.UTC()
	p.CreatedAt = p.CreatedAt.UTC()
	return p, nil
}

func (r *MySQLRepository) GetActivePolicy(ctx context.Context, siteCode string, purpose PolicyPurpose) (SitePolicy, bool, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT id, site_code, purpose, version, is_active, config_json, effective_at, create_by, created_at
		FROM cnf_site_policies
		WHERE site_code = ? AND purpose = ? AND is_delete = 0 AND is_active = 1
		ORDER BY version DESC
		LIMIT 1`, siteCode, string(purpose))
	p, err := scanPolicy(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return SitePolicy{}, false, nil
		}
		return SitePolicy{}, false, err
	}
	return p, true, nil
}

func (r *MySQLRepository) ListActivePolicies(ctx context.Context, siteCode string) ([]SitePolicy, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, site_code, purpose, version, is_active, config_json, effective_at, create_by, created_at
		FROM cnf_site_policies
		WHERE site_code = ? AND is_delete = 0 AND is_active = 1
		ORDER BY purpose ASC, version DESC`, siteCode)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SitePolicy, 0)
	for rows.Next() {
		p, err := scanPolicy(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) ListPolicyHistory(ctx context.Context, siteCode string, purpose PolicyPurpose, limit int) ([]SitePolicy, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, site_code, purpose, version, is_active, config_json, effective_at, create_by, created_at
		FROM cnf_site_policies
		WHERE site_code = ? AND purpose = ? AND is_delete = 0
		ORDER BY version DESC
		LIMIT ?`, siteCode, string(purpose), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SitePolicy, 0)
	for rows.Next() {
		p, err := scanPolicy(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) PublishPolicy(ctx context.Context, policy SitePolicy, expectedVersion uint64, actor string) (SitePolicy, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return SitePolicy{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Serialize policy version publication per site via row lock on cnf_sites(site_code).
	var lockedSite string
	if err := tx.QueryRowContext(ctx, `SELECT site_code FROM cnf_sites WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, policy.SiteCode).Scan(&lockedSite); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return SitePolicy{}, ErrSiteNotFound
		}
		return SitePolicy{}, err
	}

	var currentMax uint64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(version), 0)
		FROM cnf_site_policies
		WHERE site_code = ? AND purpose = ? AND is_delete = 0`,
		policy.SiteCode, string(policy.Purpose),
	).Scan(&currentMax); err != nil {
		return SitePolicy{}, err
	}
	if currentMax != expectedVersion {
		return SitePolicy{}, ErrVersionConflict
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE cnf_site_policies
		SET is_active = 0, update_by = ?
		WHERE site_code = ? AND purpose = ? AND is_active = 1 AND is_delete = 0`,
		actor, policy.SiteCode, string(policy.Purpose),
	); err != nil {
		return SitePolicy{}, err
	}

	nextVersion := currentMax + 1
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO cnf_site_policies
			(id, site_code, purpose, version, is_active, config_json, effective_at, is_delete, create_by, update_by, created_at)
		VALUES (?, ?, ?, ?, 1, ?, ?, 0, ?, ?, ?)`,
		policy.ID, policy.SiteCode, string(policy.Purpose), nextVersion,
		string(policy.ConfigJSON), policy.EffectiveAt.UTC(), actor, actor, policy.CreatedAt.UTC(),
	); err != nil {
		return SitePolicy{}, err
	}
	if err := tx.Commit(); err != nil {
		return SitePolicy{}, err
	}
	policy.Version = nextVersion
	policy.IsActive = true
	return policy, nil
}

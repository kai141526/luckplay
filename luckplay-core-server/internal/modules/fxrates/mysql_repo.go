package fxrates

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	db                 *sql.DB
	allowDevDualCoSign bool
}

func NewMySQLRepository(db *sql.DB, allowDevDualCoSign bool) *MySQLRepository {
	return &MySQLRepository{db: db, allowDevDualCoSign: allowDevDualCoSign}
}

func scanRate(s interface{ Scan(...any) error }) (RateVersion, error) {
	var r RateVersion
	var apprID sql.NullInt64
	if err := s.Scan(
		&r.ID, &r.SiteCode, &r.Currency, &r.Version,
		&r.BuyRateMicro, &r.SellRateMicro,
		&r.FiatPayoutFeeMinor, &r.USDTTRC20FeeMicroUSD, &r.USDTBEP20FeeMicroUSD,
		&apprID, &r.EffectiveAt, &r.CreateBy, &r.CreatedAt,
	); err != nil {
		return RateVersion{}, err
	}
	if apprID.Valid {
		aid := idgen.ID(apprID.Int64)
		r.ApprovalID = &aid
	}
	r.EffectiveAt = r.EffectiveAt.UTC()
	r.CreatedAt = r.CreatedAt.UTC()
	return r, nil
}

func (r *MySQLRepository) GetActiveRate(ctx context.Context, siteCode string) (RateVersion, bool, error) {
	return r.GetRateAt(ctx, siteCode, time.Date(9999, 12, 31, 23, 59, 59, 999999000, time.UTC))
}

// Filter before LIMIT so a higher, future version cannot hide a valid rate.
func (r *MySQLRepository) GetRateAt(ctx context.Context, siteCode string, at time.Time) (RateVersion, bool, error) {
	row := r.db.QueryRowContext(ctx, `
		SELECT id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
		       fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
		       approval_id, effective_at, create_by, created_at
		FROM cnf_fx_rate_versions
		WHERE site_code = ? AND is_delete = 0 AND effective_at<=?
 ORDER BY version DESC
 LIMIT 1`, siteCode, at.UTC())
	rv, err := scanRate(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return RateVersion{}, false, nil
		}
		return RateVersion{}, false, err
	}
	return rv, true, nil
}

func (r *MySQLRepository) ListRateHistory(ctx context.Context, siteCode string, limit int) ([]RateVersion, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
		       fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
		       approval_id, effective_at, create_by, created_at
		FROM cnf_fx_rate_versions
		WHERE site_code = ? AND is_delete = 0
		ORDER BY version DESC
		LIMIT ?`, siteCode, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]RateVersion, 0)
	for rows.Next() {
		rv, err := scanRate(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, rv)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) PublishVersion(
	ctx context.Context,
	rate RateVersion,
	expectedVersion uint64,
	target killswitch.CoSignTarget,
	targetDigest string,
	nowUTC time.Time,
	actor string,
) (RateVersion, bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return RateVersion{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock cnf_sites(site_code) to serialize FX version publishing and eliminate concurrent 24h swing TOCTOU.
	var lockedSite string
	if err := tx.QueryRowContext(ctx, `SELECT site_code FROM cnf_sites WHERE site_code = ? AND is_delete = 0 FOR UPDATE`, rate.SiteCode).Scan(&lockedSite); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return RateVersion{}, false, ErrSiteNotFound
		}
		return RateVersion{}, false, err
	}

	var currentMax uint64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(version), 0)
		FROM cnf_fx_rate_versions
		WHERE site_code = ? AND is_delete = 0`, rate.SiteCode).Scan(&currentMax); err != nil {
		return RateVersion{}, false, err
	}
	if currentMax != expectedVersion {
		return RateVersion{}, false, ErrVersionConflict
	}

	// Collect 24h rolling swing baselines (all versions within [now-24h, now] + latest anchor version < now-24h).
	cutoff := nowUTC.Add(-SwingWindow)
	baselines := make([]RateVersion, 0)
	rows, err := tx.QueryContext(ctx, `
		SELECT id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
		       fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
		       approval_id, effective_at, create_by, created_at
		FROM cnf_fx_rate_versions
		WHERE site_code = ? AND is_delete = 0 AND created_at >= ?
		ORDER BY version DESC`, rate.SiteCode, cutoff)
	if err != nil {
		return RateVersion{}, false, err
	}
	for rows.Next() {
		rv, err := scanRate(rows)
		if err != nil {
			rows.Close()
			return RateVersion{}, false, err
		}
		baselines = append(baselines, rv)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return RateVersion{}, false, err
	}

	// Also fetch the latest version strictly before cutoff (the 24h window opening anchor).
	anchorRow := tx.QueryRowContext(ctx, `
		SELECT id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
		       fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
		       approval_id, effective_at, create_by, created_at
		FROM cnf_fx_rate_versions
		WHERE site_code = ? AND is_delete = 0 AND created_at < ?
		ORDER BY version DESC
		LIMIT 1`, rate.SiteCode, cutoff)
	if anchor, err := scanRate(anchorRow); err == nil {
		baselines = append(baselines, anchor)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return RateVersion{}, false, err
	}

	needsCoSign := NeedsCoSign(baselines, rate.BuyRateMicro, rate.SellRateMicro)
	var approvalArg any
	cosignUsed := false
	if needsCoSign {
		if rate.ApprovalID == nil || rate.ApprovalID.IsZero() {
			return RateVersion{}, false, ErrCoSignRequired
		}
		// Atomically lock & consume approval inside the SAME transaction (T0-1 lock order: sys_maker_checker_approvals(id ASC)).
		if _, err := adminauth.ConsumeApprovalTx(ctx, tx, *rate.ApprovalID, target.SiteCode, target.ActionType, targetDigest, r.allowDevDualCoSign, nowUTC, actor); err != nil {
			return RateVersion{}, false, ErrInvalidCoSign
		}
		approvalArg = *rate.ApprovalID
		cosignUsed = true
	} else {
		// Never store an unverified approval_id when co-sign was not required/consumed.
		rate.ApprovalID = nil
	}

	nextVersion := currentMax + 1
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO cnf_fx_rate_versions
			(id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
			 fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
			 approval_id, effective_at, is_delete, create_by, update_by, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
		rate.ID, rate.SiteCode, rate.Currency, nextVersion,
		rate.BuyRateMicro, rate.SellRateMicro,
		rate.FiatPayoutFeeMinor, rate.USDTTRC20FeeMicroUSD, rate.USDTBEP20FeeMicroUSD,
		approvalArg, rate.EffectiveAt.UTC(), actor, actor, rate.CreatedAt.UTC(),
	); err != nil {
		return RateVersion{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return RateVersion{}, false, err
	}
	rate.Version = nextVersion
	return rate, cosignUsed, nil
}

package cashier

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"luckplay-core-server/internal/platform/deadline"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/platform/idgen"
)

// VaultUnlockHook unlocks a player's un-unlocked FREE_LOCKED vault items inside the top-up tx
// strictly at T0-1 Layer 3 (after br_payment_attempts and before br_treasury_solvency).
type VaultUnlockHook func(ctx context.Context, tx *sql.Tx, userID idgen.ID, actor string, nowUTC time.Time) (shiftedCeilingMicroUSD int64, err error)

type MySQLRepository struct {
	deadlineGen   *idgen.Generator
	db            *sql.DB
	vaultUnlocker VaultUnlockHook
	benefitPort   mktport.TopupBenefitPort
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func (r *MySQLRepository) SetVaultUnlockHook(hook VaultUnlockHook) {
	r.vaultUnlocker = hook
}

func (r *MySQLRepository) SetBenefitPort(p mktport.TopupBenefitPort) {
	r.benefitPort = p
}

func isMySQLDup(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

func (r *MySQLRepository) GetWalletAccount(ctx context.Context, userID idgen.ID) (ledger.Account, bool, error) {
	const q = `
SELECT user_id, site_code, currency,
       paid_balance_minor, paid_balance_micro_usd,
       free_balance_minor, free_balance_micro_usd,
       free_locked_balance_minor, free_locked_balance_micro_usd,
       fresh_paid_remaining_minor, version
FROM br_wallet_accounts
WHERE user_id = ? AND is_delete = 0
LIMIT 1`
	var uid idgen.ID
	var acc ledger.Account
	var cur string
	err := r.db.QueryRowContext(ctx, q, userID).Scan(
		&uid, &acc.SiteCode, &cur,
		&acc.PaidMinor, &acc.PaidMicroUSD,
		&acc.FreeMinor, &acc.FreeMicroUSD,
		&acc.FreeLockedMinor, &acc.FreeLockedMicroUSD,
		&acc.FreshPaidRemainingMinor, &acc.Version,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return ledger.Account{}, false, nil
	}
	if err != nil {
		return ledger.Account{}, false, err
	}
	acc.UserID = int64(uid)
	acc.Currency = ledger.Currency(cur)
	return acc, true, nil
}

func (r *MySQLRepository) GetUserSummaryState(ctx context.Context, userID idgen.ID) (siteCode, homeCurrency string, isFrozen, firstDepCompleted bool, activePrimaryRail string, err error) {
	const q = `
SELECT site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail
FROM bd_users
WHERE id = ? AND is_delete = 0
LIMIT 1`
	var frozenInt, firstInt int
	err = r.db.QueryRowContext(ctx, q, userID).Scan(&siteCode, &homeCurrency, &frozenInt, &firstInt, &activePrimaryRail)
	if err != nil {
		return "", "", false, false, "", err
	}
	return siteCode, homeCurrency, frozenInt == 1, firstInt == 1, activePrimaryRail, nil
}

func scanPaymentAttempt(scanner interface{ Scan(dest ...any) error }) (PaymentAttempt, error) {
	var a PaymentAttempt
	var provTx sql.NullString
	var fxID sql.NullInt64
	var paidAt, settledAt sql.NullTime
	err := scanner.Scan(
		&a.ID, &a.AttemptNo, &a.SiteCode, &a.UserID, &a.Purpose, &a.Rail, &a.ChannelCode,
		&a.ProviderCode, &a.ProviderOrderNo, &provTx, &a.IdempotencyKey, &fxID,
		&a.WireCurrency, &a.WireAmountMinor, &a.CreditCurrency, &a.CreditAmountMinor,
		&a.FrozenMicroUSD, &a.FeeMinor, &a.Status, &a.CashierURL,
		&a.PayExpiresAt, &paidAt, &settledAt, &a.FailureReason, &a.Version,
		&a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return PaymentAttempt{}, err
	}
	if provTx.Valid {
		a.ProviderTxID = provTx.String
	}
	if fxID.Valid && fxID.Int64 > 0 {
		v := idgen.ID(fxID.Int64)
		a.FXRateSnapshotID = &v
	}
	if paidAt.Valid {
		t := paidAt.Time.UTC()
		a.PaidAt = &t
	}
	if settledAt.Valid {
		t := settledAt.Time.UTC()
		a.SettledAt = &t
	}
	a.PayExpiresAt = a.PayExpiresAt.UTC()
	a.CreatedAt = a.CreatedAt.UTC()
	a.UpdatedAt = a.UpdatedAt.UTC()
	return a, nil
}

const selectAttemptCols = `
id, attempt_no, site_code, user_id, purpose, rail, channel_code,
provider_code, provider_order_no, provider_tx_id, idempotency_key, fx_rate_snapshot_id,
wire_currency, wire_amount_minor, credit_currency, credit_amount_minor,
frozen_micro_usd, fee_minor, status, cashier_url,
pay_expires_at, paid_at, settled_at, failure_reason, version,
created_at, updated_at`

func (r *MySQLRepository) ListTopupAttemptsCursor(ctx context.Context, siteCode string, userID idgen.ID, cursorID idgen.ID, limit int) ([]PaymentAttempt, error) {
	if limit <= 0 || limit > MaxTopupListLimit {
		limit = DefaultTopupListLimit
	}
	var rows *sql.Rows
	var err error
	if cursorID > 0 {
		q := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts
WHERE site_code = ? AND user_id = ? AND purpose = 'TOPUP' AND is_delete = 0 AND id < ?
ORDER BY id DESC LIMIT ?`
		rows, err = r.db.QueryContext(ctx, q, siteCode, userID, cursorID, limit)
	} else {
		q := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts
WHERE site_code = ? AND user_id = ? AND purpose = 'TOPUP' AND is_delete = 0
ORDER BY id DESC LIMIT ?`
		rows, err = r.db.QueryContext(ctx, q, siteCode, userID, limit)
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make([]PaymentAttempt, 0, limit)
	for rows.Next() {
		a, err := scanPaymentAttempt(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) FindAttemptByNo(ctx context.Context, attemptNo string) (PaymentAttempt, error) {
	q := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts WHERE attempt_no = ? AND is_delete = 0 LIMIT 1`
	a, err := scanPaymentAttempt(r.db.QueryRowContext(ctx, q, strings.TrimSpace(attemptNo)))
	if errors.Is(err, sql.ErrNoRows) {
		return PaymentAttempt{}, ErrAttemptNotFound
	}
	return a, err
}

func sameAttemptIdemParams(a, b PaymentAttempt) bool {
	return a.SiteCode == b.SiteCode &&
		a.Purpose == b.Purpose &&
		a.Rail == b.Rail &&
		a.ChannelCode == b.ChannelCode &&
		a.CreditCurrency == b.CreditCurrency &&
		a.CreditAmountMinor == b.CreditAmountMinor
}

func (r *MySQLRepository) CreateInitiatedAttemptTx(ctx context.Context, attempt PaymentAttempt, actor string) (CreateAttemptResult, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return CreateAttemptResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Check idempotency first
	qExisting := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts WHERE user_id = ? AND purpose = ? AND idempotency_key = ? AND is_delete = 0 LIMIT 1`
	if existing, err := scanPaymentAttempt(tx.QueryRowContext(ctx, qExisting, attempt.UserID, attempt.Purpose, attempt.IdempotencyKey)); err == nil {
		if !sameAttemptIdemParams(existing, attempt) {
			return CreateAttemptResult{}, ErrIdempotencyConflict
		}
		return CreateAttemptResult{Attempt: existing, Existing: true}, nil
	} else if !errors.Is(err, sql.ErrNoRows) {
		return CreateAttemptResult{}, err
	}

	var fxArg any
	if attempt.FXRateSnapshotID != nil {
		fxArg = *attempt.FXRateSnapshotID
	}
	const ins = `
INSERT INTO br_payment_attempts (
    id, attempt_no, site_code, user_id, purpose, rail, channel_code,
    provider_code, provider_order_no, provider_tx_id, idempotency_key, fx_rate_snapshot_id,
    wire_currency, wire_amount_minor, credit_currency, credit_amount_minor,
    frozen_micro_usd, fee_minor, status, cashier_url, pay_expires_at,
    failure_reason, version, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, '', '', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, '', 1, 0, ?, ?, ?, ?)`
	if _, err := tx.ExecContext(ctx, ins,
		attempt.ID, attempt.AttemptNo, attempt.SiteCode, attempt.UserID, attempt.Purpose, attempt.Rail, attempt.ChannelCode,
		attempt.IdempotencyKey, fxArg,
		attempt.WireCurrency, attempt.WireAmountMinor, attempt.CreditCurrency, attempt.CreditAmountMinor,
		attempt.FrozenMicroUSD, attempt.FeeMinor, StatusInitiated, attempt.PayExpiresAt.UTC(),
		actor, actor, attempt.CreatedAt.UTC(), attempt.UpdatedAt.UTC(),
	); err != nil {
		if isMySQLDup(err) {
			_ = tx.Rollback()
			existing, findErr := scanPaymentAttempt(r.db.QueryRowContext(ctx, qExisting, attempt.UserID, attempt.Purpose, attempt.IdempotencyKey))
			if findErr != nil {
				return CreateAttemptResult{}, err
			}
			if !sameAttemptIdemParams(existing, attempt) {
				return CreateAttemptResult{}, ErrIdempotencyConflict
			}
			return CreateAttemptResult{Attempt: existing, Existing: true}, nil
		}
		return CreateAttemptResult{}, err
	}
	if attempt.AppliedVoucherID != nil && *attempt.AppliedVoucherID != 0 && r.benefitPort != nil {
		if err := r.benefitPort.LockTopupVoucherTx(ctx, tx, attempt.SiteCode, attempt.UserID, *attempt.AppliedVoucherID, attempt.ID, attempt.CreditAmountMinor, actor, attempt.CreatedAt.UTC()); err != nil {
			return CreateAttemptResult{}, err
		}
	}
	if attempt.Purpose == PurposeTopup {
		if err := deadline.Schedule(ctx, tx, r.deadlineGen, deadline.Topup, attempt.SiteCode, attempt.ID, attempt.PayExpiresAt, actor); err != nil {
			return CreateAttemptResult{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return CreateAttemptResult{}, err
	}
	attempt.Status = StatusInitiated
	attempt.Version = 1
	return CreateAttemptResult{Attempt: attempt, Existing: false}, nil
}

func (r *MySQLRepository) MarkAttemptPendingPayTx(ctx context.Context, attemptID idgen.ID, providerCode, providerOrderNo, cashierURL, actor string, nowUTC time.Time) (PaymentAttempt, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return PaymentAttempt{}, err
	}
	defer func() { _ = tx.Rollback() }()

	const upd = `
UPDATE br_payment_attempts
SET status = ?, provider_code = ?, provider_order_no = ?, cashier_url = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE id = ? AND status = ? AND is_delete = 0`
	res, err := tx.ExecContext(ctx, upd, StatusPendingPay, providerCode, providerOrderNo, cashierURL, actor, nowUTC.UTC(), attemptID, StatusInitiated)
	if err != nil {
		return PaymentAttempt{}, err
	}
	aff, _ := res.RowsAffected()
	q := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts WHERE id = ? AND is_delete = 0 LIMIT 1`
	a, err := scanPaymentAttempt(tx.QueryRowContext(ctx, q, attemptID))
	if err != nil {
		return PaymentAttempt{}, err
	}
	if aff == 0 && a.Status != StatusPendingPay {
		return PaymentAttempt{}, fmt.Errorf("%w: attempt status transitioned to %s concurrently", ErrProviderUnavailable, a.Status)
	}
	if err := tx.Commit(); err != nil {
		return PaymentAttempt{}, err
	}
	return a, nil
}

func (r *MySQLRepository) MarkAttemptCreateFailedTx(ctx context.Context, attemptID idgen.ID, reason, actor string, nowUTC time.Time) error {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	const upd = `
UPDATE br_payment_attempts
SET status = ?, failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE id = ? AND status = ? AND is_delete = 0`
	res, err := tx.ExecContext(ctx, upd, StatusFailed, reason, actor, nowUTC.UTC(), attemptID, StatusInitiated)
	if err != nil {
		return err
	}
	if n, e := res.RowsAffected(); e != nil || n == 0 {
		return e
	}
	var site string
	if err = tx.QueryRowContext(ctx, "SELECT site_code FROM br_payment_attempts WHERE id=?", attemptID).Scan(&site); err != nil {
		return err
	}
	if err = deadline.Cancel(ctx, tx, deadline.Topup, site, attemptID, actor); err != nil {
		return err
	}
	if r.benefitPort != nil {
		if err := r.benefitPort.ReleaseTopupVoucherTx(ctx, tx, attemptID, actor, nowUTC.UTC()); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *MySQLRepository) MarkAttemptExpiredTx(ctx context.Context, attemptID idgen.ID, actor string, nowUTC time.Time) error {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	return r.expireInTx(ctx, tx, attemptID, actor, nowUTC, nil)
}
func (r *MySQLRepository) expireInTx(ctx context.Context, tx *sql.Tx, attemptID idgen.ID, actor string, nowUTC time.Time, task *deadline.Task) error {
	const upd = `
UPDATE br_payment_attempts
SET status = ?, failure_reason = 'PAY_WINDOW_EXPIRED', version = version + 1, update_by = ?, updated_at = ?
WHERE id = ? AND status IN (?, ?) AND is_delete = 0`
	res, err := tx.ExecContext(ctx, upd, StatusExpired, actor, nowUTC.UTC(), attemptID, StatusInitiated, StatusPendingPay)
	if err != nil {
		return err
	}
	changed, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if changed == 1 && r.benefitPort != nil {
		if err := r.benefitPort.ReleaseTopupVoucherTx(ctx, tx, attemptID, actor, nowUTC.UTC()); err != nil {
			return err
		}
	}
	if task != nil {
		if err := task.Finish(ctx, tx); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func lockOrInitWalletTx(ctx context.Context, tx *sql.Tx, userID idgen.ID, siteCode, currency, actor string, nowUTC time.Time) (ledger.Account, error) {
	const sel = `
SELECT user_id, site_code, currency,
       paid_balance_minor, paid_balance_micro_usd,
       free_balance_minor, free_balance_micro_usd,
       free_locked_balance_minor, free_locked_balance_micro_usd,
       fresh_paid_remaining_minor, version
FROM br_wallet_accounts
WHERE user_id = ? AND is_delete = 0
FOR UPDATE`
	scanWallet := func() (ledger.Account, error) {
		var uid idgen.ID
		var acc ledger.Account
		var cur string
		err := tx.QueryRowContext(ctx, sel, userID).Scan(
			&uid, &acc.SiteCode, &cur,
			&acc.PaidMinor, &acc.PaidMicroUSD,
			&acc.FreeMinor, &acc.FreeMicroUSD,
			&acc.FreeLockedMinor, &acc.FreeLockedMicroUSD,
			&acc.FreshPaidRemainingMinor, &acc.Version,
		)
		if err != nil {
			return ledger.Account{}, err
		}
		acc.UserID = int64(uid)
		acc.Currency = ledger.Currency(cur)
		return acc, nil
	}

	acc, err := scanWallet()
	if err == nil {
		return acc, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return ledger.Account{}, err
	}
	// Use ON DUPLICATE KEY UPDATE (X-lock) instead of INSERT IGNORE (S-lock) to avoid InnoDB S->X deadlock.
	const ins = `
INSERT INTO br_wallet_accounts (
    user_id, site_code, currency,
    paid_balance_minor, paid_balance_micro_usd,
    free_balance_minor, free_balance_micro_usd,
    free_locked_balance_minor, free_locked_balance_micro_usd,
    fresh_paid_remaining_minor, version, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 1, 0, ?, ?, ?, ?)
ON DUPLICATE KEY UPDATE version = version`
	if _, err := tx.ExecContext(ctx, ins, userID, siteCode, currency, actor, actor, nowUTC.UTC(), nowUTC.UTC()); err != nil {
		return ledger.Account{}, err
	}
	return scanWallet()
}

func lockOrInitRailNetTx(ctx context.Context, tx *sql.Tx, userID idgen.ID, rail ledger.Rail, siteCode, currency, actor string, nowUTC time.Time) (ledger.RailWatermarkState, uint64, error) {
	const sel = `
SELECT cooling_minor, settled_remaining_minor, settled_remaining_micro_usd,
       inflight_reserved_minor, inflight_reserved_micro_usd,
       chargeback_deficit_minor, chargeback_deficit_micro_usd, version
FROM br_user_rail_net_deposits
WHERE user_id = ? AND rail = ? AND is_delete = 0
FOR UPDATE`
	scanRail := func() (ledger.RailWatermarkState, uint64, error) {
		var st ledger.RailWatermarkState
		var ver uint64
		err := tx.QueryRowContext(ctx, sel, userID, string(rail)).Scan(
			&st.CoolingMinor, &st.SettledRemainingMinor, &st.SettledRemainingMicroUSD,
			&st.InflightReservedMinor, &st.InflightReservedMicroUSD,
			&st.ChargebackDeficitMinor, &st.ChargebackDeficitMicroUSD, &ver,
		)
		return st, ver, err
	}

	st, ver, err := scanRail()
	if err == nil {
		return st, ver, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return ledger.RailWatermarkState{}, 0, err
	}
	// Use ON DUPLICATE KEY UPDATE (X-lock) instead of INSERT IGNORE (S-lock) to avoid InnoDB S->X deadlock.
	const ins = `
INSERT INTO br_user_rail_net_deposits (
    user_id, rail, site_code, currency,
    cooling_minor, settled_remaining_minor, settled_remaining_micro_usd,
    inflight_reserved_minor, inflight_reserved_micro_usd,
    chargeback_deficit_minor, chargeback_deficit_micro_usd,
    version, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 1, 0, ?, ?, ?, ?)
ON DUPLICATE KEY UPDATE version = version`
	if _, err := tx.ExecContext(ctx, ins, userID, string(rail), siteCode, currency, actor, actor, nowUTC.UTC(), nowUTC.UTC()); err != nil {
		return ledger.RailWatermarkState{}, 0, err
	}
	return scanRail()
}

func lockOrInitSolvencyTx(ctx context.Context, tx *sql.Tx, siteCode, actor string, nowUTC time.Time) (solvency.SiteState, error) {
	const sel = `
SELECT site_code, unencumbered_reserve_micro_usd,
       eligible_kept_ceiling_micro_usd, locked_promo_ceiling_micro_usd,
       order_pre_reserved_micro_usd, inflight_payouts_micro_usd,
       hold_payables_micro_usd, unprocured_futures_exposure_micro_usd,
       reconcile_only, version
FROM br_treasury_solvency
WHERE site_code = ? AND is_delete = 0
FOR UPDATE`
	scanSite := func() (solvency.SiteState, error) {
		var st solvency.SiteState
		var recInt int
		err := tx.QueryRowContext(ctx, sel, siteCode).Scan(
			&st.SiteCode, &st.UnencumberedReserveMicroUSD,
			&st.EligibleKeptCeilingMicroUSD, &st.LockedPromoCeilingMicroUSD,
			&st.OrderPreReservedMicroUSD, &st.InflightPayoutsMicroUSD,
			&st.HoldPayablesMicroUSD, &st.UnprocuredFuturesExposureMicroUSD,
			&recInt, &st.Version,
		)
		st.ReconcileOnly = recInt == 1
		return st, err
	}

	st, err := scanSite()
	if err == nil {
		return st, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return solvency.SiteState{}, err
	}
	// Use ON DUPLICATE KEY UPDATE (X-lock) instead of INSERT IGNORE (S-lock) to prevent multi-user fresh-site deadlocks.
	const ins = `
INSERT INTO br_treasury_solvency (
    site_code, unencumbered_reserve_micro_usd,
    eligible_kept_ceiling_micro_usd, locked_promo_ceiling_micro_usd,
    order_pre_reserved_micro_usd, inflight_payouts_micro_usd,
    hold_payables_micro_usd, unprocured_futures_exposure_micro_usd,
    reconcile_only, version, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, ?, ?, ?, ?)
ON DUPLICATE KEY UPDATE version = version`
	if _, err := tx.ExecContext(ctx, ins, siteCode, actor, actor, nowUTC.UTC(), nowUTC.UTC()); err != nil {
		return solvency.SiteState{}, err
	}
	return scanSite()
}

func lockOrInitRailCoverTx(ctx context.Context, tx *sql.Tx, siteCode string, rail ledger.Rail, actor string, nowUTC time.Time) (solvency.RailCoverBucket, error) {
	const sel = `
SELECT site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, version
FROM br_rail_cover_buckets
WHERE site_code = ? AND rail = ? AND is_delete = 0
FOR UPDATE`
	scanBucket := func() (solvency.RailCoverBucket, error) {
		var b solvency.RailCoverBucket
		var rStr string
		err := tx.QueryRowContext(ctx, sel, siteCode, string(rail)).Scan(
			&b.SiteCode, &rStr, &b.UnencumberedReserveMicroUSD, &b.CommittedLiabilityMicroUSD, &b.Version,
		)
		b.Rail = solvency.Rail(rStr)
		return b, err
	}

	b, err := scanBucket()
	if err == nil {
		return b, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return solvency.RailCoverBucket{}, err
	}
	// Use ON DUPLICATE KEY UPDATE (X-lock) instead of INSERT IGNORE (S-lock) to prevent multi-user fresh-site deadlocks.
	const ins = `
INSERT INTO br_rail_cover_buckets (
    site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd,
    version, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, 0, 0, 1, 0, ?, ?, ?, ?)
ON DUPLICATE KEY UPDATE version = version`
	if _, err := tx.ExecContext(ctx, ins, siteCode, string(rail), actor, actor, nowUTC.UTC(), nowUTC.UTC()); err != nil {
		return solvency.RailCoverBucket{}, err
	}
	return scanBucket()
}

// SettlePayinCallbackTx settles an external payin callback in ONE atomic transaction obeying T0-1 Global Lock Order:
// 1. bd_users(id)
// 2. br_wallet_accounts(user_id)
// 3. br_user_rail_net_deposits(user_id, rail)
// 4. br_payment_attempts(id)
// 5. br_treasury_solvency(site_code)
// 6. br_rail_cover_buckets(site_code, rail)
func (r *MySQLRepository) SettlePayinCallbackTx(ctx context.Context, p SettleAttemptParams) (SettlementOutcome, error) {
	// Lock-free pre-lookup to gather primary keys before entering T0-1 lock order.
	qPre := `SELECT user_id, site_code, rail, credit_currency FROM br_payment_attempts WHERE id = ? AND is_delete = 0 LIMIT 1`
	var userID idgen.ID
	var siteCode, railStr, creditCur string
	if err := r.db.QueryRowContext(ctx, qPre, p.AttemptID).Scan(&userID, &siteCode, &railStr, &creditCur); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return SettlementOutcome{}, ErrAttemptNotFound
		}
		return SettlementOutcome{}, err
	}
	rail := ledger.Rail(railStr)

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return SettlementOutcome{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 #1] Lock bd_users(id)
	const lockUser = `
SELECT public_uid, site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail
FROM bd_users
WHERE id = ? AND is_delete = 0
FOR UPDATE`
	var pubUID, uSite, uCur, activeRail, firstRail string
	var frozenInt, firstDepInt int
	if err := tx.QueryRowContext(ctx, lockUser, userID).Scan(&pubUID, &uSite, &uCur, &frozenInt, &firstDepInt, &activeRail, &firstRail); err != nil {
		return SettlementOutcome{}, err
	}

	// [T0-1 #2] Lock br_wallet_accounts(user_id)
	walletAcc, err := lockOrInitWalletTx(ctx, tx, userID, uSite, uCur, p.Actor, p.NowUTC)
	if err != nil {
		return SettlementOutcome{}, err
	}
	walletAcc.FirstDepositCompleted = firstDepInt == 1
	walletAcc.ActivePrimaryRail = ledger.Rail(activeRail)

	// [T0-1 #3] Lock br_user_rail_net_deposits(user_id, rail)
	railState, _, err := lockOrInitRailNetTx(ctx, tx, userID, rail, uSite, uCur, p.Actor, p.NowUTC)
	if err != nil {
		return SettlementOutcome{}, err
	}

	// [T0-1 #4] Lock br_payment_attempts(id)
	qLockAtt := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts WHERE id = ? AND is_delete = 0 FOR UPDATE`
	att, err := scanPaymentAttempt(tx.QueryRowContext(ctx, qLockAtt, p.AttemptID))
	if err != nil {
		return SettlementOutcome{}, err
	}

	// Authoritative Zone 2 DB clock (§5.1 & §5.9.1) for payment deadline decisions.
	var dbNowUTC time.Time
	if err := tx.QueryRowContext(ctx, `SELECT UTC_TIMESTAMP(6)`).Scan(&dbNowUTC); err != nil {
		return SettlementOutcome{}, err
	}
	dbNowUTC = dbNowUTC.UTC()
	effectiveNow := dbNowUTC
	if p.NowUTC.UTC().After(effectiveNow) {
		effectiveNow = p.NowUTC.UTC()
	}

	cbStatus := strings.ToUpper(strings.TrimSpace(p.Callback.Status))
	cbProvCode := strings.TrimSpace(p.Callback.ProviderCode)
	provTxID := strings.TrimSpace(p.Callback.ProviderTxID)
	var provTxArg any
	if provTxID != "" {
		provTxArg = provTxID
	}

	// Terminal idempotency & double-payment conflict guards
	switch att.Status {
	case StatusSettled, StatusLatePaidRefundPending, StatusAmountMismatchHold:
		if cbStatus == "SUCCEEDED" && provTxID != "" && att.ProviderTxID != "" && provTxID != att.ProviderTxID {
			return SettlementOutcome{}, ErrConflictingSecondPayment
		}
		return SettlementOutcome{
			AttemptID:        att.ID,
			AttemptNo:        att.AttemptNo,
			FinalStatus:      att.Status,
			AlreadyProcessed: true,
		}, nil
	case StatusFailed:
		if cbStatus == "FAILED" {
			return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: att.Status, AlreadyProcessed: true}, nil
		}
		return SettlementOutcome{}, ErrConflictingSecondPayment
	case StatusExpired:
		if cbStatus == "FAILED" {
			return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: att.Status, AlreadyProcessed: true}, nil
		}
		// EXPIRED attempt receiving a SUCCEEDED real-money callback MUST transition to LATE_PAID_REFUND_PENDING (or AMOUNT_MISMATCH_HOLD), NEVER silently dropped!
	case StatusInitiated, StatusPendingPay:
		// Eligible for normal state transition
	default:
		return SettlementOutcome{}, fmt.Errorf("%w: unexpected attempt status %s", ErrInvalidCallback, att.Status)
	}

	// Cross-verify core identity fields BEFORE branching on FAILED vs SUCCEEDED (§5.10.4).
	// Never allow a mismatched provider_code to overwrite an already-recorded att.ProviderCode.
	identityMismatch := strings.TrimSpace(p.Callback.AttemptNo) != att.AttemptNo ||
		!strings.EqualFold(strings.TrimSpace(p.Callback.SiteCode), att.SiteCode) ||
		!strings.EqualFold(strings.TrimSpace(p.Callback.Rail), att.Rail) ||
		!strings.EqualFold(strings.TrimSpace(p.Callback.ChannelCode), att.ChannelCode) ||
		(att.ProviderCode != "" && !strings.EqualFold(cbProvCode, att.ProviderCode))

	effectiveProvCode := att.ProviderCode
	if effectiveProvCode == "" {
		effectiveProvCode = cbProvCode
	}

	// Handle FAILED callback (only after identity cross-verification passes!)
	if cbStatus == "FAILED" {
		if identityMismatch || effectiveProvCode == "" {
			return SettlementOutcome{}, fmt.Errorf("%w: FAILED callback identity mismatch", ErrInvalidCallback)
		}
		const updFail = `
UPDATE br_payment_attempts
SET status = ?, provider_code = ?, provider_tx_id = ?, failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE id = ?`
		if _, err := tx.ExecContext(ctx, updFail, StatusFailed, effectiveProvCode, provTxArg, strings.TrimSpace(p.Callback.FailureReason), p.Actor, effectiveNow, att.ID); err != nil {
			if isMySQLDup(err) {
				return SettlementOutcome{}, ErrProviderTxDuplicate
			}
			return SettlementOutcome{}, err
		}
		if r.benefitPort != nil {
			if err := r.benefitPort.ReleaseTopupVoucherTx(ctx, tx, att.ID, p.Actor, effectiveNow); err != nil {
				return SettlementOutcome{}, err
			}
		}
		if err := deadline.Cancel(ctx, tx, deadline.Topup, att.SiteCode, att.ID, p.Actor); err != nil {
			return SettlementOutcome{}, err
		}
		if err := tx.Commit(); err != nil {
			return SettlementOutcome{}, err
		}
		return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: StatusFailed}, nil
	}

	// SUCCEEDED callback MUST carry non-empty provider_code and provider_tx_id (never SQL NULL bypass)
	if cbStatus != "SUCCEEDED" || effectiveProvCode == "" || provTxID == "" {
		return SettlementOutcome{}, fmt.Errorf("%w: SUCCEEDED callback missing provider_code or provider_tx_id", ErrInvalidCallback)
	}
	// Anti-backdate check: paid_at cannot precede attempt creation (with 5s clock skew tolerance)
	if p.PaidAtUTC.UTC().Before(att.CreatedAt.UTC().Add(-5 * time.Second)) {
		return SettlementOutcome{}, fmt.Errorf("%w: paid_at_utc precedes attempt created_at", ErrInvalidCallback)
	}

	// Full semi-trusted domain cross-verification (§5.10.4)
	amountOrCurMismatch := !strings.EqualFold(strings.TrimSpace(p.Callback.WireCurrency), att.WireCurrency) ||
		p.Callback.WireAmountMinor != att.WireAmountMinor
	if identityMismatch || amountOrCurMismatch {
		reason := fmt.Sprintf("MISMATCH: expected (%s %s %s %s %s %d), got (%s %s %s %s %s %d)",
			att.SiteCode, att.Rail, att.ChannelCode, att.ProviderCode, att.WireCurrency, att.WireAmountMinor,
			p.Callback.SiteCode, p.Callback.Rail, p.Callback.ChannelCode, cbProvCode, p.Callback.WireCurrency, p.Callback.WireAmountMinor,
		)
		// Preserve existing att.ProviderCode (do not overwrite with untrusted cbProvCode)
		const updHold = `
UPDATE br_payment_attempts
SET status = ?, provider_code = ?, provider_tx_id = ?, paid_at = ?, failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE id = ?`
		if _, err := tx.ExecContext(ctx, updHold, StatusAmountMismatchHold, effectiveProvCode, provTxArg, p.PaidAtUTC.UTC(), reason, p.Actor, effectiveNow, att.ID); err != nil {
			if isMySQLDup(err) {
				return SettlementOutcome{}, ErrProviderTxDuplicate
			}
			return SettlementOutcome{}, err
		}
		if r.benefitPort != nil {
			if err := r.benefitPort.ReleaseTopupVoucherTx(ctx, tx, att.ID, p.Actor, effectiveNow); err != nil {
				return SettlementOutcome{}, err
			}
		}
		if err := deadline.Cancel(ctx, tx, deadline.Topup, att.SiteCode, att.ID, p.Actor); err != nil {
			return SettlementOutcome{}, err
		}
		if err := tx.Commit(); err != nil {
			return SettlementOutcome{}, err
		}
		return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: StatusAmountMismatchHold}, nil
	}

	// Late-paid guard: check BOTH provider paid_at AND Zone 2 authoritative DB clock against pay_expires_at,
	// plus any attempt already marked EXPIRED. NEVER credit playable balance or unlock first deposit!
	if att.Status == StatusExpired || !p.PaidAtUTC.UTC().Before(att.PayExpiresAt.UTC()) || !effectiveNow.Before(att.PayExpiresAt.UTC()) {
		const updLate = `
UPDATE br_payment_attempts
SET status = ?, provider_code = ?, provider_tx_id = ?, paid_at = ?, failure_reason = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE id = ?`
		if _, err := tx.ExecContext(ctx, updLate, StatusLatePaidRefundPending, effectiveProvCode, provTxArg, p.PaidAtUTC.UTC(), "PAID_AFTER_15M_EXPIRY", p.Actor, effectiveNow, att.ID); err != nil {
			if isMySQLDup(err) {
				return SettlementOutcome{}, ErrProviderTxDuplicate
			}
			return SettlementOutcome{}, err
		}
		if r.benefitPort != nil {
			if err := r.benefitPort.ReleaseTopupVoucherTx(ctx, tx, att.ID, p.Actor, effectiveNow); err != nil {
				return SettlementOutcome{}, err
			}
		}
		if err := deadline.Cancel(ctx, tx, deadline.Topup, att.SiteCode, att.ID, p.Actor); err != nil {
			return SettlementOutcome{}, err
		}
		if err := tx.Commit(); err != nil {
			return SettlementOutcome{}, err
		}
		return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: StatusLatePaidRefundPending}, nil
	}

	// Compute pure kernel transitions BEFORE Layer 3/5 locks so we know whether first-deposit unlock applies
	maturedNow := p.CooldownSeconds <= 0
	qualifiesNow := p.QualifiesFirstDeposit && maturedNow && att.Purpose == PurposeTopup

	nextWallet, unlockDelta, err := ledger.ApplyExternalPaidTopup(walletAcc, att.CreditAmountMinor, att.FrozenMicroUSD, rail, qualifiesNow)
	if err != nil {
		return SettlementOutcome{}, err
	}
	nextRailState, err := railState.ApplyDepositCooldown(att.CreditAmountMinor)
	if err != nil {
		return SettlementOutcome{}, err
	}
	if maturedNow {
		nextRailState, err = nextRailState.ApplyDepositMatured(att.CreditAmountMinor, att.FrozenMicroUSD)
		if err != nil {
			return SettlementOutcome{}, err
		}
	}

	// [T0-1 Layer 3] Unlock user's FREE_LOCKED vault items BEFORE locking Layer 5 solvency
	var shiftedPromoCeiling int64
	if unlockDelta.UnlockVaultFreeLocked && r.vaultUnlocker != nil {
		shiftedPromoCeiling, err = r.vaultUnlocker(ctx, tx, userID, p.Actor, effectiveNow)
		if err != nil {
			return SettlementOutcome{}, err
		}
	}

	// [T0-1 #5] Lock br_treasury_solvency(site_code)
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, att.SiteCode, p.Actor, p.NowUTC)
	if err != nil {
		return SettlementOutcome{}, err
	}
	if siteSolv.ReconcileOnly {
		return SettlementOutcome{}, ErrReconcileOnlyFreeze
	}

	// [T0-1 #6] Lock br_rail_cover_buckets(site_code, rail)
	railCover, err := lockOrInitRailCoverTx(ctx, tx, att.SiteCode, rail, p.Actor, p.NowUTC)
	if err != nil {
		return SettlementOutcome{}, err
	}

	nextSiteReserve, err := checkedAddInt64(siteSolv.UnencumberedReserveMicroUSD, att.FrozenMicroUSD)
	if err != nil {
		return SettlementOutcome{}, err
	}
	nextRailReserve, err := checkedAddInt64(railCover.UnencumberedReserveMicroUSD, att.FrozenMicroUSD)
	if err != nil {
		return SettlementOutcome{}, err
	}

	// Persist 1: br_payment_attempts -> SETTLED (also checks UNIQUE(provider_code, provider_tx_id))
	const updAtt = `
UPDATE br_payment_attempts
SET status = ?, provider_code = ?, provider_tx_id = ?, paid_at = ?, settled_at = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE id = ?`
	if _, err := tx.ExecContext(ctx, updAtt, StatusSettled, effectiveProvCode, provTxArg, p.PaidAtUTC.UTC(), effectiveNow, p.Actor, effectiveNow, att.ID); err != nil {
		if isMySQLDup(err) {
			return SettlementOutcome{}, ErrProviderTxDuplicate
		}
		return SettlementOutcome{}, err
	}

	// Persist 2: br_wallet_accounts + immutable br_wallet_lot_entries
	const updWallet = `
UPDATE br_wallet_accounts
SET paid_balance_minor = ?, paid_balance_micro_usd = ?,
    free_balance_minor = ?, free_balance_micro_usd = ?,
    free_locked_balance_minor = ?, free_locked_balance_micro_usd = ?,
    fresh_paid_remaining_minor = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE user_id = ?`
	if _, err := tx.ExecContext(ctx, updWallet,
		nextWallet.PaidMinor, nextWallet.PaidMicroUSD,
		nextWallet.FreeMinor, nextWallet.FreeMicroUSD,
		nextWallet.FreeLockedMinor, nextWallet.FreeLockedMicroUSD,
		nextWallet.FreshPaidRemainingMinor, p.Actor, p.NowUTC.UTC(), userID,
	); err != nil {
		return SettlementOutcome{}, err
	}

	var fxArg any
	if att.FXRateSnapshotID != nil {
		fxArg = *att.FXRateSnapshotID
	}
	insertLot := func(entryType, bucket, dir string, amtMinor, amtMicro, balAfter int64, idem string) error {
		lid, err := p.NewID()
		if err != nil {
			return err
		}
		const insLot = `
INSERT INTO br_wallet_lot_entries (
    id, site_code, user_id, entry_type, bucket, direction, currency,
    amount_minor, amount_micro_usd, balance_after_minor, fx_rate_snapshot_id,
    ref_type, ref_id, idempotency_key, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAYMENT_ATTEMPT', ?, ?, 0, ?, ?, ?, ?)`
		_, err = tx.ExecContext(ctx, insLot,
			lid, att.SiteCode, userID, entryType, bucket, dir, att.CreditCurrency,
			amtMinor, amtMicro, balAfter, fxArg,
			att.ID.String(), idem, p.Actor, p.Actor, p.NowUTC.UTC(), p.NowUTC.UTC(),
		)
		return err
	}

	if err := insertLot("TOPUP_PAID", "PAID", "CREDIT", att.CreditAmountMinor, att.FrozenMicroUSD, nextWallet.PaidMinor, "wallet:topup:"+att.ID.String()); err != nil {
		return SettlementOutcome{}, err
	}
	if unlockDelta.MigratedMinor > 0 {
		if err := insertLot("FIRST_DEPOSIT_UNLOCK", "FREE_LOCKED", "DEBIT", unlockDelta.MigratedMinor, unlockDelta.MigratedMicroUSD, nextWallet.FreeLockedMinor, "wallet:unlock:debit:"+att.ID.String()); err != nil {
			return SettlementOutcome{}, err
		}
		if err := insertLot("FIRST_DEPOSIT_UNLOCK", "FREE", "CREDIT", unlockDelta.MigratedMinor, unlockDelta.MigratedMicroUSD, nextWallet.FreeMinor, "wallet:unlock:credit:"+att.ID.String()); err != nil {
			return SettlementOutcome{}, err
		}
	}

	// Persist 3: br_user_rail_net_deposits + br_user_rail_net_deposit_events
	const updRail = `
UPDATE br_user_rail_net_deposits
SET cooling_minor = ?, settled_remaining_minor = ?, settled_remaining_micro_usd = ?,
    inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?,
    chargeback_deficit_minor = ?, chargeback_deficit_micro_usd = ?,
    version = version + 1, update_by = ?, updated_at = ?
WHERE user_id = ? AND rail = ?`
	if _, err := tx.ExecContext(ctx, updRail,
		nextRailState.CoolingMinor, nextRailState.SettledRemainingMinor, nextRailState.SettledRemainingMicroUSD,
		nextRailState.InflightReservedMinor, nextRailState.InflightReservedMicroUSD,
		nextRailState.ChargebackDeficitMinor, nextRailState.ChargebackDeficitMicroUSD,
		p.Actor, p.NowUTC.UTC(), userID, string(rail),
	); err != nil {
		return SettlementOutcome{}, err
	}

	insertRailEv := func(evType string, amtMinor, amtMicro int64, idem string) error {
		eid, err := p.NewID()
		if err != nil {
			return err
		}
		const insEv = `
INSERT INTO br_user_rail_net_deposit_events (
    id, site_code, user_id, rail, event_type, currency,
    amount_minor, amount_micro_usd, ref_type, ref_id, idempotency_key,
    is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PAYMENT_ATTEMPT', ?, ?, 0, ?, ?, ?, ?)`
		_, err = tx.ExecContext(ctx, insEv,
			eid, att.SiteCode, userID, string(rail), evType, att.CreditCurrency,
			amtMinor, amtMicro, att.ID.String(), idem, p.Actor, p.Actor, p.NowUTC.UTC(), p.NowUTC.UTC(),
		)
		return err
	}
	if err := insertRailEv("DEPOSIT_COOLDOWN", att.CreditAmountMinor, 0, "rail:cooldown:"+att.ID.String()); err != nil {
		return SettlementOutcome{}, err
	}
	if maturedNow {
		if err := insertRailEv("DEPOSIT_MATURED", att.CreditAmountMinor, att.FrozenMicroUSD, "rail:matured:"+att.ID.String()); err != nil {
			return SettlementOutcome{}, err
		}
	}

	// Persist 4: bd_users active_primary_rail (set on ANY matured TOPUP if unset, enforcing T0-3 even when first-deposit unlock doesn't trigger)
	// and first_deposit_completed / first_deposit_rail (gated strictly on unlockDelta.Unlocked).
	needSetPrimary := maturedNow && att.Purpose == PurposeTopup && activeRail == ""
	if unlockDelta.Unlocked || needSetPrimary {
		nextPrimary := activeRail
		if nextPrimary == "" {
			nextPrimary = string(rail)
		}
		nextFirstDepInt := firstDepInt
		nextFirstRail := firstRail
		if unlockDelta.Unlocked {
			nextFirstDepInt = 1
			if nextFirstRail == "" {
				nextFirstRail = string(rail)
			}
		}
		const updUser = `
UPDATE bd_users
SET first_deposit_completed = ?, active_primary_rail = ?, first_deposit_rail = ?, update_by = ?, updated_at = ?
WHERE id = ?`
		if _, err := tx.ExecContext(ctx, updUser, nextFirstDepInt, nextPrimary, nextFirstRail, p.Actor, effectiveNow, userID); err != nil {
			return SettlementOutcome{}, err
		}
	}

	// Persist 5: br_treasury_solvency & br_rail_cover_buckets (including locked_promo -> eligible_kept shift on first-deposit unlock)
	if shiftedPromoCeiling > 0 {
		if shiftedPromoCeiling > siteSolv.LockedPromoCeilingMicroUSD {
			return SettlementOutcome{}, fmt.Errorf("solvency invariant mismatch: unlocked vault ceiling %d exceeds site locked_promo_ceiling %d", shiftedPromoCeiling, siteSolv.LockedPromoCeilingMicroUSD)
		}
		const updSolvShift = `
UPDATE br_treasury_solvency
SET unencumbered_reserve_micro_usd = ?,
    locked_promo_ceiling_micro_usd = locked_promo_ceiling_micro_usd - ?,
    eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd + ?,
    version = version + 1, update_by = ?, updated_at = ?
WHERE site_code = ?`
		if _, err := tx.ExecContext(ctx, updSolvShift, nextSiteReserve, shiftedPromoCeiling, shiftedPromoCeiling, p.Actor, p.NowUTC.UTC(), att.SiteCode); err != nil {
			return SettlementOutcome{}, err
		}
		const updRailCovShift = `
UPDATE br_rail_cover_buckets
SET unencumbered_reserve_micro_usd = ?,
    committed_liability_micro_usd = committed_liability_micro_usd + ?,
    version = version + 1, update_by = ?, updated_at = ?
WHERE site_code = ? AND rail = ?`
		if _, err := tx.ExecContext(ctx, updRailCovShift, nextRailReserve, shiftedPromoCeiling, p.Actor, p.NowUTC.UTC(), att.SiteCode, string(rail)); err != nil {
			return SettlementOutcome{}, err
		}
	} else {
		const updSolv = `
UPDATE br_treasury_solvency
SET unencumbered_reserve_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE site_code = ?`
		if _, err := tx.ExecContext(ctx, updSolv, nextSiteReserve, p.Actor, p.NowUTC.UTC(), att.SiteCode); err != nil {
			return SettlementOutcome{}, err
		}
		const updRailCov = `
UPDATE br_rail_cover_buckets
SET unencumbered_reserve_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
WHERE site_code = ? AND rail = ?`
		if _, err := tx.ExecContext(ctx, updRailCov, nextRailReserve, p.Actor, p.NowUTC.UTC(), att.SiteCode, string(rail)); err != nil {
			return SettlementOutcome{}, err
		}
	}

	// Persist 5.5: S7.1 Best-Of Marketing Top-up Bonus & Welcome Shipping Voucher (T0-1 Layer 5d -> 5e)
	if r.benefitPort != nil && att.Purpose == PurposeTopup {
		finalFirstDep := firstDepInt == 1 || unlockDelta.Unlocked
		if _, err := r.benefitPort.SettleTopupBenefitTx(ctx, tx, mktport.TopupBenefitSettleInput{
			SiteCode:              att.SiteCode,
			Currency:              att.CreditCurrency,
			UserID:                userID,
			UserPublicUID:         pubUID,
			AttemptID:             att.ID,
			AttemptNo:             att.AttemptNo,
			CreditAmountMinor:     att.CreditAmountMinor,
			FrozenMicroUSD:        att.FrozenMicroUSD,
			FXRateSnapshotID:      att.FXRateSnapshotID,
			JustUnlockedFirstDep:  unlockDelta.Unlocked,
			FirstDepositCompleted: finalFirstDep,
			Actor:                 p.Actor,
			NowUTC:                effectiveNow,
		}); err != nil {
			return SettlementOutcome{}, err
		}
	}

	// Persist 6: transactional br_outbox_events (TOPUP_SETTLED, zero PII)
	outboxID, err := p.NewID()
	if err != nil {
		return SettlementOutcome{}, err
	}
	payloadBytes, err := json.Marshal(map[string]any{
		"attempt_id":             att.ID,
		"attempt_no":             att.AttemptNo,
		"site_code":              att.SiteCode,
		"user_id":                userID,
		"public_uid":             pubUID,
		"rail":                   att.Rail,
		"channel_code":           att.ChannelCode,
		"wire_currency":          att.WireCurrency,
		"wire_amount_minor":      att.WireAmountMinor,
		"credit_currency":        att.CreditCurrency,
		"credit_amount_minor":    att.CreditAmountMinor,
		"frozen_micro_usd":       att.FrozenMicroUSD,
		"first_deposit_unlocked": unlockDelta.Unlocked,
		"settled_at_utc":         p.NowUTC.UTC().Format(time.RFC3339),
	})
	if err != nil {
		return SettlementOutcome{}, err
	}
	const insOutbox = `
INSERT INTO br_outbox_events (
    id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
    payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, 'PAYMENT_ATTEMPT', ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`
	if _, err := tx.ExecContext(ctx, insOutbox,
		outboxID, att.SiteCode, att.ID.String(), EventTopupSettled, "topup:settled:"+att.ID.String(),
		string(payloadBytes), p.NowUTC.UTC(), p.Actor, p.Actor, p.NowUTC.UTC(), p.NowUTC.UTC(),
	); err != nil {
		return SettlementOutcome{}, err
	}
	if err := deadline.Cancel(ctx, tx, deadline.Topup, att.SiteCode, att.ID, p.Actor); err != nil {
		return SettlementOutcome{}, err
	}

	if err := tx.Commit(); err != nil {
		return SettlementOutcome{}, err
	}
	return SettlementOutcome{
		AttemptID:        att.ID,
		AttemptNo:        att.AttemptNo,
		FinalStatus:      StatusSettled,
		WalletCredited:   true,
		FirstDepUnlocked: unlockDelta.Unlocked,
		OutboxEventID:    outboxID,
	}, nil
}

func (r *MySQLRepository) SeedTreasuryReserveTx(ctx context.Context, siteCode string, rail ledger.Rail, addMicroUSD int64, actor string, nowUTC time.Time) (TreasurySeedResult, error) {
	if !solvency.ValidSiteCode(siteCode) || !ledger.ValidActiveRail(rail) || addMicroUSD <= 0 {
		return TreasurySeedResult{}, ErrInvalidSeedRequest
	}
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return TreasurySeedResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Order: br_treasury_solvency(site_code) -> br_rail_cover_buckets(site_code, rail)
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, siteCode, actor, nowUTC)
	if err != nil {
		return TreasurySeedResult{}, err
	}
	if siteSolv.ReconcileOnly {
		return TreasurySeedResult{}, ErrReconcileOnlyFreeze
	}
	railCover, err := lockOrInitRailCoverTx(ctx, tx, siteCode, rail, actor, nowUTC)
	if err != nil {
		return TreasurySeedResult{}, err
	}

	nextSite, err := checkedAddInt64(siteSolv.UnencumberedReserveMicroUSD, addMicroUSD)
	if err != nil {
		return TreasurySeedResult{}, err
	}
	nextRail, err := checkedAddInt64(railCover.UnencumberedReserveMicroUSD, addMicroUSD)
	if err != nil {
		return TreasurySeedResult{}, err
	}

	if _, err := tx.ExecContext(ctx,
		`UPDATE br_treasury_solvency SET unencumbered_reserve_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ?`,
		nextSite, actor, nowUTC.UTC(), siteCode,
	); err != nil {
		return TreasurySeedResult{}, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE br_rail_cover_buckets SET unencumbered_reserve_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ? AND rail = ?`,
		nextRail, actor, nowUTC.UTC(), siteCode, string(rail),
	); err != nil {
		return TreasurySeedResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return TreasurySeedResult{}, err
	}

	beforeSite := siteSolv.UnencumberedReserveMicroUSD
	beforeRail := railCover.UnencumberedReserveMicroUSD
	siteSolv.UnencumberedReserveMicroUSD = nextSite
	siteSolv.Version++
	railCover.UnencumberedReserveMicroUSD = nextRail
	railCover.Version++
	return TreasurySeedResult{
		BeforeSiteReserveMicroUSD: beforeSite,
		BeforeRailReserveMicroUSD: beforeRail,
		SiteState:                 siteSolv,
		RailBucket:                railCover,
	}, nil
}

func (r *MySQLRepository) ListTreasurySnapshots(ctx context.Context) ([]solvency.SiteState, []solvency.RailCoverBucket, error) {
	sRows, err := r.db.QueryContext(ctx, `
		SELECT site_code,
		       unencumbered_reserve_micro_usd,
		       eligible_kept_ceiling_micro_usd,
		       locked_promo_ceiling_micro_usd,
		       order_pre_reserved_micro_usd,
		       inflight_payouts_micro_usd,
		       hold_payables_micro_usd,
		       unprocured_futures_exposure_micro_usd,
		       reconcile_only,
		       version
		FROM br_treasury_solvency
		WHERE is_delete = 0
		ORDER BY site_code ASC`)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = sRows.Close() }()

	sites := make([]solvency.SiteState, 0)
	for sRows.Next() {
		var st solvency.SiteState
		var recOnly int
		if err := sRows.Scan(
			&st.SiteCode,
			&st.UnencumberedReserveMicroUSD,
			&st.EligibleKeptCeilingMicroUSD,
			&st.LockedPromoCeilingMicroUSD,
			&st.OrderPreReservedMicroUSD,
			&st.InflightPayoutsMicroUSD,
			&st.HoldPayablesMicroUSD,
			&st.UnprocuredFuturesExposureMicroUSD,
			&recOnly,
			&st.Version,
		); err != nil {
			return nil, nil, err
		}
		st.ReconcileOnly = recOnly == 1
		sites = append(sites, st)
	}
	if err := sRows.Err(); err != nil {
		return nil, nil, err
	}

	rRows, err := r.db.QueryContext(ctx, `
		SELECT site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, version
		FROM br_rail_cover_buckets
		WHERE is_delete = 0
		ORDER BY site_code ASC, rail ASC`)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = rRows.Close() }()

	rails := make([]solvency.RailCoverBucket, 0)
	for rRows.Next() {
		var rb solvency.RailCoverBucket
		var railStr string
		if err := rRows.Scan(&rb.SiteCode, &railStr, &rb.UnencumberedReserveMicroUSD, &rb.CommittedLiabilityMicroUSD, &rb.Version); err != nil {
			return nil, nil, err
		}
		rb.Rail = solvency.Rail(railStr)
		rails = append(rails, rb)
	}
	if err := rRows.Err(); err != nil {
		return nil, nil, err
	}
	return sites, rails, nil
}

func (r *MySQLRepository) GetRailWatermark(ctx context.Context, userID idgen.ID, rail ledger.Rail) (ledger.RailWatermarkState, bool, error) {
	const q = `
SELECT cooling_minor, settled_remaining_minor, settled_remaining_micro_usd,
       inflight_reserved_minor, inflight_reserved_micro_usd,
       chargeback_deficit_minor, chargeback_deficit_micro_usd
FROM br_user_rail_net_deposits
WHERE user_id = ? AND rail = ? AND is_delete = 0
LIMIT 1`
	var st ledger.RailWatermarkState
	err := r.db.QueryRowContext(ctx, q, userID, string(rail)).Scan(
		&st.CoolingMinor, &st.SettledRemainingMinor, &st.SettledRemainingMicroUSD,
		&st.InflightReservedMinor, &st.InflightReservedMicroUSD,
		&st.ChargebackDeficitMinor, &st.ChargebackDeficitMicroUSD,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return ledger.RailWatermarkState{}, false, nil
	}
	return st, err == nil, err
}

func (r *MySQLRepository) ListOutboxEventsByAggregate(ctx context.Context, aggregateType, aggregateID string) ([]OutboxEventRow, error) {
	const q = `
SELECT id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key, payload_json, occurred_at
FROM br_outbox_events
WHERE aggregate_type = ? AND aggregate_id = ? AND is_delete = 0
ORDER BY id ASC`
	rows, err := r.db.QueryContext(ctx, q, aggregateType, aggregateID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []OutboxEventRow
	for rows.Next() {
		var row OutboxEventRow
		var rawPayload []byte
		if err := rows.Scan(&row.ID, &row.SiteCode, &row.AggregateType, &row.AggregateID, &row.EventType, &row.IdempotencyKey, &rawPayload, &row.OccurredAt); err != nil {
			return nil, err
		}
		row.PayloadJSON = rawPayload
		row.OccurredAt = row.OccurredAt.UTC()
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *MySQLRepository) FindAttemptByID(ctx context.Context, attemptID idgen.ID) (PaymentAttempt, error) {
	q := `SELECT ` + selectAttemptCols + ` FROM br_payment_attempts WHERE id = ? AND is_delete = 0 LIMIT 1`
	a, err := scanPaymentAttempt(r.db.QueryRowContext(ctx, q, attemptID))
	if errors.Is(err, sql.ErrNoRows) {
		return PaymentAttempt{}, ErrAttemptNotFound
	}
	return a, err
}

func (r *MySQLRepository) ListAdminPaymentAnomalies(ctx context.Context, filter ListPaymentAnomaliesFilter, nowUTC time.Time) ([]PaymentAnomalyItem, PaymentAnomalySummary, error) {
	var summary PaymentAnomalySummary
	cutoff24h := nowUTC.UTC().Add(-24 * time.Hour)

	const sumQ = `
SELECT
    COALESCE(SUM(CASE WHEN pa.status = 'LATE_PAID_REFUND_PENDING' AND res.id IS NULL THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN pa.status = 'AMOUNT_MISMATCH_HOLD' AND res.id IS NULL THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN res.id IS NOT NULL THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN pa.status IN ('FAILED','EXPIRED') AND pa.created_at >= ? THEN 1 ELSE 0 END), 0)
FROM br_payment_attempts pa
LEFT JOIN br_payment_anomaly_resolutions res ON res.payment_attempt_id = pa.id AND res.is_delete = 0
WHERE pa.site_code = ? AND pa.is_delete = 0
  AND pa.status IN ('LATE_PAID_REFUND_PENDING','AMOUNT_MISMATCH_HOLD','FAILED','EXPIRED')`
	if err := r.db.QueryRowContext(ctx, sumQ, cutoff24h, filter.SiteCode).Scan(
		&summary.PendingLatePaidCount,
		&summary.PendingMismatchCount,
		&summary.ResolvedCount,
		&summary.FailedOrExpired24hCount,
	); err != nil {
		return nil, PaymentAnomalySummary{}, err
	}

	var conds []string
	var args []any
	conds = append(conds, "pa.site_code = ?", "pa.is_delete = 0")
	args = append(args, filter.SiteCode)

	switch filter.Status {
	case "ALL_ANOMALIES":
		conds = append(conds, "pa.status IN ('LATE_PAID_REFUND_PENDING','AMOUNT_MISMATCH_HOLD')")
	case StatusLatePaidRefundPending, StatusAmountMismatchHold, StatusFailed, StatusExpired:
		conds = append(conds, "pa.status = ?")
		args = append(args, filter.Status)
	}

	switch filter.Resolution {
	case "UNRESOLVED":
		conds = append(conds, "res.id IS NULL")
	case "RESOLVED":
		conds = append(conds, "res.id IS NOT NULL")
	}

	if filter.Purpose == PurposeTopup || filter.Purpose == PurposeShippingFee {
		conds = append(conds, "pa.purpose = ?")
		args = append(args, filter.Purpose)
	}

	if filter.Keyword != "" {
		like := "%" + filter.Keyword + "%"
		conds = append(conds, "(pa.attempt_no LIKE ? OR COALESCE(pa.provider_tx_id, '') LIKE ? OR COALESCE(u.public_uid, '') LIKE ?)")
		args = append(args, like, like, like)
	}

	if filter.CursorID > 0 {
		conds = append(conds, "pa.id < ?")
		args = append(args, filter.CursorID)
	}

	limit := filter.Limit
	if limit <= 0 || limit > MaxTopupListLimit {
		limit = DefaultTopupListLimit
	}
	args = append(args, limit)

	q := `
SELECT
    pa.id, pa.attempt_no, pa.site_code, pa.user_id, pa.purpose, pa.rail, pa.channel_code,
    pa.provider_code, pa.provider_order_no, pa.provider_tx_id, pa.idempotency_key, pa.fx_rate_snapshot_id,
    pa.wire_currency, pa.wire_amount_minor, pa.credit_currency, pa.credit_amount_minor,
    pa.frozen_micro_usd, pa.fee_minor, pa.status, pa.cashier_url,
    pa.pay_expires_at, pa.paid_at, pa.settled_at, pa.failure_reason, pa.version,
    pa.created_at, pa.updated_at,
    COALESCE(u.public_uid, ''),
    res.id, res.anomaly_status_snapshot, res.resolution_action,
    res.refund_tx_ref, res.refund_currency, res.refund_amount_minor,
    res.resolution_note, res.provider_query_snapshot_json,
    res.resolved_by_operator_id, res.create_by, res.resolved_at
FROM br_payment_attempts pa
LEFT JOIN bd_users u ON u.id = pa.user_id
LEFT JOIN br_payment_anomaly_resolutions res ON res.payment_attempt_id = pa.id AND res.is_delete = 0
WHERE ` + strings.Join(conds, " AND ") + `
ORDER BY pa.id DESC
LIMIT ?`

	rows, err := r.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, PaymentAnomalySummary{}, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]PaymentAnomalyItem, 0, limit)
	for rows.Next() {
		var a PaymentAttempt
		var provTx sql.NullString
		var fxID sql.NullInt64
		var paidAt, settledAt sql.NullTime
		var pubUID string

		var resID sql.NullInt64
		var resSnap, resAction, resTxRef, resCur, resNote, resActor sql.NullString
		var resAmt sql.NullInt64
		var resQueryJSON []byte
		var resOpID sql.NullInt64
		var resAt sql.NullTime

		if err := rows.Scan(
			&a.ID, &a.AttemptNo, &a.SiteCode, &a.UserID, &a.Purpose, &a.Rail, &a.ChannelCode,
			&a.ProviderCode, &a.ProviderOrderNo, &provTx, &a.IdempotencyKey, &fxID,
			&a.WireCurrency, &a.WireAmountMinor, &a.CreditCurrency, &a.CreditAmountMinor,
			&a.FrozenMicroUSD, &a.FeeMinor, &a.Status, &a.CashierURL,
			&a.PayExpiresAt, &paidAt, &settledAt, &a.FailureReason, &a.Version,
			&a.CreatedAt, &a.UpdatedAt,
			&pubUID,
			&resID, &resSnap, &resAction,
			&resTxRef, &resCur, &resAmt,
			&resNote, &resQueryJSON,
			&resOpID, &resActor, &resAt,
		); err != nil {
			return nil, PaymentAnomalySummary{}, err
		}
		if provTx.Valid {
			a.ProviderTxID = provTx.String
		}
		if fxID.Valid && fxID.Int64 > 0 {
			v := idgen.ID(fxID.Int64)
			a.FXRateSnapshotID = &v
		}
		if paidAt.Valid {
			t := paidAt.Time.UTC()
			a.PaidAt = &t
		}
		if settledAt.Valid {
			t := settledAt.Time.UTC()
			a.SettledAt = &t
		}
		a.PayExpiresAt = a.PayExpiresAt.UTC()
		a.CreatedAt = a.CreatedAt.UTC()
		a.UpdatedAt = a.UpdatedAt.UTC()

		item := PaymentAnomalyItem{
			Attempt:       a,
			UserPublicUID: pubUID,
		}
		if resID.Valid && resID.Int64 > 0 {
			res := &PaymentAnomalyResolution{
				ID:                    idgen.ID(resID.Int64),
				PaymentAttemptID:      a.ID,
				AttemptNo:             a.AttemptNo,
				SiteCode:              a.SiteCode,
				AnomalyStatusSnapshot: resSnap.String,
				ResolutionAction:      resAction.String,
				RefundTxRef:           resTxRef.String,
				RefundCurrency:        resCur.String,
				RefundAmountMinor:     resAmt.Int64,
				ResolutionNote:        resNote.String,
				ResolvedByOperatorID:  idgen.ID(resOpID.Int64),
				ResolvedByActor:       resActor.String,
			}
			if len(resQueryJSON) > 0 {
				res.ProviderQuerySnapshotJSON = json.RawMessage(resQueryJSON)
			}
			if resAt.Valid {
				res.ResolvedAt = resAt.Time.UTC()
			}
			item.Resolution = res
		}
		items = append(items, item)
	}
	return items, summary, rows.Err()
}

func (r *MySQLRepository) CreatePaymentAnomalyResolutionTx(ctx context.Context, rec PaymentAnomalyResolution) (PaymentAnomalyResolution, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return PaymentAnomalyResolution{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Lock the attempt row to guarantee status hasn't changed and serialize concurrent closeout attempts.
	var attStatus, attSite, attNo string
	if err := tx.QueryRowContext(ctx, `
		SELECT status, site_code, attempt_no
		FROM br_payment_attempts
		WHERE id = ? AND is_delete = 0
		FOR UPDATE`, rec.PaymentAttemptID).Scan(&attStatus, &attSite, &attNo); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PaymentAnomalyResolution{}, ErrAttemptNotFound
		}
		return PaymentAnomalyResolution{}, err
	}
	if !isResolvableAnomalyStatus(attStatus) {
		return PaymentAnomalyResolution{}, ErrAttemptNotAnomalous
	}

	var existingID idgen.ID
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM br_payment_anomaly_resolutions
		WHERE payment_attempt_id = ? AND is_delete = 0 LIMIT 1`, rec.PaymentAttemptID).Scan(&existingID)
	if err == nil && existingID > 0 {
		return PaymentAnomalyResolution{}, ErrAnomalyAlreadyResolved
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return PaymentAnomalyResolution{}, err
	}

	rec.SiteCode = attSite
	rec.AttemptNo = attNo
	rec.AnomalyStatusSnapshot = attStatus

	var queryJSONArg any
	if len(rec.ProviderQuerySnapshotJSON) > 0 {
		queryJSONArg = string(rec.ProviderQuerySnapshotJSON)
	}

	const ins = `
INSERT INTO br_payment_anomaly_resolutions (
    id, payment_attempt_id, attempt_no, site_code, anomaly_status_snapshot,
    resolution_action, refund_tx_ref, refund_currency, refund_amount_minor,
    resolution_note, provider_query_snapshot_json, resolved_by_operator_id, resolved_at,
    is_delete, create_by, update_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
	if _, err := tx.ExecContext(ctx, ins,
		rec.ID, rec.PaymentAttemptID, rec.AttemptNo, rec.SiteCode, rec.AnomalyStatusSnapshot,
		rec.ResolutionAction, rec.RefundTxRef, rec.RefundCurrency, rec.RefundAmountMinor,
		rec.ResolutionNote, queryJSONArg, rec.ResolvedByOperatorID, rec.ResolvedAt.UTC(),
		rec.ResolvedByActor, rec.ResolvedByActor, rec.ResolvedAt.UTC(), rec.ResolvedAt.UTC(),
	); err != nil {
		if isMySQLDup(err) {
			return PaymentAnomalyResolution{}, ErrAnomalyAlreadyResolved
		}
		return PaymentAnomalyResolution{}, err
	}
	if err := tx.Commit(); err != nil {
		return PaymentAnomalyResolution{}, err
	}
	return rec, nil
}

package cashout

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/deadline"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	db              *sql.DB
	disp            *vaultdisp.Service
	onDestCollision func(ctx context.Context, siteCode string, userID idgen.ID, publicUID, destHMAC string, peerUserID idgen.ID)
}

func NewMySQLRepository(db *sql.DB, disp *vaultdisp.Service) *MySQLRepository {
	if disp == nil {
		disp = vaultdisp.NewService()
	}
	return &MySQLRepository{db: db, disp: disp}
}

func (r *MySQLRepository) SetOnDestCollision(fn func(ctx context.Context, siteCode string, userID idgen.ID, publicUID, destHMAC string, peerUserID idgen.ID)) {
	r.onDestCollision = fn
}

func isMySQLDup(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062
}

const payoutAccSelectCols = `
	id, site_code, user_id, rail, channel_code, bank_code, network,
	masked_label, dest_hmac, provider_token_ref, is_default, status,
	version, created_at, updated_at`

func scanPayoutAccount(row interface{ Scan(...any) error }) (PayoutAccount, error) {
	var a PayoutAccount
	var railStr string
	var network sql.NullString
	var isDef uint8
	err := row.Scan(
		&a.ID, &a.SiteCode, &a.UserID, &railStr, &a.ChannelCode, &a.BankCode, &network,
		&a.MaskedLabel, &a.DestHMAC, &a.ProviderTokenRef, &isDef, &a.Status,
		&a.Version, &a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return PayoutAccount{}, err
	}
	a.Rail = ledger.Rail(railStr)
	if network.Valid {
		a.Network = network.String
	}
	a.IsDefault = isDef == 1
	a.CreatedAt = a.CreatedAt.UTC()
	a.UpdatedAt = a.UpdatedAt.UTC()
	return a, nil
}

func (r *MySQLRepository) ListActivePayoutAccounts(ctx context.Context, siteCode string, userID idgen.ID) ([]PayoutAccount, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT `+payoutAccSelectCols+`
		FROM bd_user_payout_accounts
		WHERE site_code = ? AND user_id = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY is_default DESC, id DESC`, siteCode, userID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]PayoutAccount, 0)
	for rows.Next() {
		a, err := scanPayoutAccount(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// BindPayoutAccountTx enforces:
// - Global anti-sybil UNIQUE(dest_hmac): another user trying to bind the same destination is permanently rejected.
// - Same user rebinding a previously disabled destination reactivates their own row.
// - Max 5 active accounts per rail per user.
func (r *MySQLRepository) BindPayoutAccountTx(ctx context.Context, acc PayoutAccount, actor string, nowUTC time.Time) (PayoutAccount, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return PayoutAccount{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] Lock bd_users(id)
	var isFrozen int
	var uSite string
	if err := tx.QueryRowContext(ctx, `SELECT site_code, is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, acc.UserID).Scan(&uSite, &isFrozen); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PayoutAccount{}, ErrAccountNotFound
		}
		return PayoutAccount{}, err
	}
	if isFrozen == 1 {
		return PayoutAccount{}, ErrAccountFrozen
	}
	if uSite != acc.SiteCode {
		return PayoutAccount{}, ErrSiteUnavailable
	}

	// [T0-1 Layer 2] Lock ALL rows (ACTIVE or DISABLED) for this user & rail in id ASC order (P0-4 fix)
	rows, err := tx.QueryContext(ctx, `
		SELECT `+payoutAccSelectCols+`
		FROM bd_user_payout_accounts
		WHERE user_id = ? AND rail = ? AND is_delete = 0
		ORDER BY id ASC
		FOR UPDATE`, acc.UserID, string(acc.Rail))
	if err != nil {
		return PayoutAccount{}, err
	}
	activeSameRail := make([]PayoutAccount, 0, MaxActiveAccountsPerRail)
	var ownExisting *PayoutAccount
	for rows.Next() {
		a, err := scanPayoutAccount(rows)
		if err != nil {
			_ = rows.Close()
			return PayoutAccount{}, err
		}
		if a.Status == "ACTIVE" {
			activeSameRail = append(activeSameRail, a)
		}
		if a.DestHMAC == acc.DestHMAC {
			cp := a
			ownExisting = &cp
		}
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return PayoutAccount{}, err
	}

	// Cross-user anti-sybil check WITHOUT FOR UPDATE (avoids cross-user deadlock; UNIQUE(dest_hmac) guards races)
	if ownExisting == nil {
		var otherUserID idgen.ID
		var otherSite string
		err := tx.QueryRowContext(ctx, `SELECT user_id, site_code FROM bd_user_payout_accounts WHERE dest_hmac = ? LIMIT 1`, acc.DestHMAC).Scan(&otherUserID, &otherSite)
		if err == nil {
			if r.onDestCollision != nil {
				pubUID := strings.TrimPrefix(actor, "usr:")
				r.onDestCollision(ctx, acc.SiteCode, acc.UserID, pubUID, acc.DestHMAC, otherUserID)
			}
			return PayoutAccount{}, ErrDuplicateDestAccount
		} else if !errors.Is(err, sql.ErrNoRows) {
			return PayoutAccount{}, err
		}
	}

	if ownExisting != nil {
		existing := *ownExisting
		if existing.UserID != acc.UserID || existing.SiteCode != acc.SiteCode {
			return PayoutAccount{}, ErrDuplicateDestAccount
		}
		if existing.Status == "ACTIVE" {
			if acc.IsDefault && !existing.IsDefault {
				if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 0, version = version + 1, update_by = ?, updated_at = ? WHERE user_id = ? AND rail = ? AND is_default = 1 AND is_delete = 0`, actor, nowUTC, acc.UserID, string(acc.Rail)); err != nil {
					return PayoutAccount{}, err
				}
				if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 1, version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`, actor, nowUTC, existing.ID); err != nil {
					return PayoutAccount{}, err
				}
				existing.IsDefault = true
			}
			if err := tx.Commit(); err != nil {
				return PayoutAccount{}, err
			}
			return existing, nil
		}
		if len(activeSameRail) >= MaxActiveAccountsPerRail {
			return PayoutAccount{}, ErrAccountLimitReached
		}
		makeDefault := acc.IsDefault || len(activeSameRail) == 0
		if makeDefault {
			if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 0, version = version + 1, update_by = ?, updated_at = ? WHERE user_id = ? AND rail = ? AND is_default = 1 AND is_delete = 0`, actor, nowUTC, acc.UserID, string(acc.Rail)); err != nil {
				return PayoutAccount{}, err
			}
		}
		var defInt int
		if makeDefault {
			defInt = 1
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_user_payout_accounts
			SET status = 'ACTIVE', is_default = ?, masked_label = ?, provider_token_ref = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, defInt, acc.MaskedLabel, acc.ProviderTokenRef, actor, nowUTC, existing.ID); err != nil {
			return PayoutAccount{}, err
		}
		existing.Status = "ACTIVE"
		existing.IsDefault = makeDefault
		existing.MaskedLabel = acc.MaskedLabel
		existing.ProviderTokenRef = acc.ProviderTokenRef
		existing.Version++
		existing.UpdatedAt = nowUTC
		if err := tx.Commit(); err != nil {
			return PayoutAccount{}, err
		}
		return existing, nil
	}

	if len(activeSameRail) >= MaxActiveAccountsPerRail {
		return PayoutAccount{}, ErrAccountLimitReached
	}
	makeDefault := acc.IsDefault || len(activeSameRail) == 0
	if makeDefault {
		if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 0, version = version + 1, update_by = ?, updated_at = ? WHERE user_id = ? AND rail = ? AND is_default = 1 AND is_delete = 0`, actor, nowUTC, acc.UserID, string(acc.Rail)); err != nil {
			return PayoutAccount{}, err
		}
	}
	var netArg any
	if acc.Network != "" {
		netArg = acc.Network
	}
	var defInt int
	if makeDefault {
		defInt = 1
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_user_payout_accounts (
			id, site_code, user_id, rail, channel_code, bank_code, network,
			masked_label, dest_hmac, provider_token_ref, is_default, status,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, 0, ?, ?, ?, ?)`,
		acc.ID, acc.SiteCode, acc.UserID, string(acc.Rail), acc.ChannelCode, acc.BankCode, netArg,
		acc.MaskedLabel, acc.DestHMAC, acc.ProviderTokenRef, defInt,
		actor, actor, nowUTC, nowUTC,
	); err != nil {
		if isMySQLDup(err) {
			return PayoutAccount{}, ErrDuplicateDestAccount
		}
		return PayoutAccount{}, err
	}
	acc.IsDefault = makeDefault
	acc.Version = 1
	if err := tx.Commit(); err != nil {
		return PayoutAccount{}, err
	}
	return acc, nil
}

func (r *MySQLRepository) SetDefaultPayoutAccountTx(ctx context.Context, siteCode string, userID, accountID idgen.ID, actor string, nowUTC time.Time) (PayoutAccount, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return PayoutAccount{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] bd_users
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM bd_users WHERE id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`, userID, siteCode).Scan(&dummy); err != nil {
		return PayoutAccount{}, ErrAccountNotFound
	}
	// [T0-1 Layer 2] Lock all active user accounts in id ASC order
	rows, err := tx.QueryContext(ctx, `SELECT `+payoutAccSelectCols+` FROM bd_user_payout_accounts WHERE user_id = ? AND site_code = ? AND status = 'ACTIVE' AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, userID, siteCode)
	if err != nil {
		return PayoutAccount{}, err
	}
	var target *PayoutAccount
	for rows.Next() {
		a, err := scanPayoutAccount(rows)
		if err != nil {
			_ = rows.Close()
			return PayoutAccount{}, err
		}
		if a.ID == accountID {
			cp := a
			target = &cp
		}
	}
	_ = rows.Close()
	if target == nil {
		return PayoutAccount{}, ErrAccountNotFound
	}
	if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 0, version = version + 1, update_by = ?, updated_at = ? WHERE user_id = ? AND rail = ? AND is_default = 1 AND is_delete = 0`, actor, nowUTC, userID, string(target.Rail)); err != nil {
		return PayoutAccount{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 1, version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`, actor, nowUTC, target.ID); err != nil {
		return PayoutAccount{}, err
	}
	target.IsDefault = true
	target.Version++
	target.UpdatedAt = nowUTC
	if err := tx.Commit(); err != nil {
		return PayoutAccount{}, err
	}
	return *target, nil
}

func (r *MySQLRepository) DisablePayoutAccountTx(ctx context.Context, siteCode string, userID, accountID idgen.ID, actor string, nowUTC time.Time) error {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] bd_users
	var dummy int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM bd_users WHERE id = ? AND site_code = ? AND is_delete = 0 FOR UPDATE`, userID, siteCode).Scan(&dummy); err != nil {
		return ErrAccountNotFound
	}
	// [T0-1 Layer 2] Lock ALL active accounts for user in id ASC order to prevent out-of-order promotion deadlock (P1-1 fix)
	rows, err := tx.QueryContext(ctx, `
		SELECT `+payoutAccSelectCols+` FROM bd_user_payout_accounts
		WHERE user_id = ? AND site_code = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, userID, siteCode)
	if err != nil {
		return err
	}
	var allActive []PayoutAccount
	var target *PayoutAccount
	for rows.Next() {
		a, err := scanPayoutAccount(rows)
		if err != nil {
			_ = rows.Close()
			return err
		}
		allActive = append(allActive, a)
		if a.ID == accountID {
			cp := a
			target = &cp
		}
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if target == nil {
		return ErrAccountNotFound
	}
	acc := *target
	// [T0-1 Layer 2] Check inflight payout legs referencing this account (either active or pending change dest)
	var inflightCnt int64
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM br_payout_legs
		WHERE (payout_account_id = ? OR pending_new_account_id = ?)
		  AND status NOT IN ('COMPLETED', 'CANCELLED')
		  AND is_delete = 0`, accountID, accountID).Scan(&inflightCnt); err != nil {
		return err
	}
	if inflightCnt > 0 {
		return ErrAccountInflight
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_payout_accounts
		SET status = 'DISABLED', is_default = 0, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, actor, nowUTC, acc.ID); err != nil {
		return err
	}
	// Promote another already-locked active account on the same rail to default (checking error!)
	if acc.IsDefault {
		var nextID idgen.ID
		for i := len(allActive) - 1; i >= 0; i-- {
			if allActive[i].ID != acc.ID && allActive[i].Rail == acc.Rail {
				nextID = allActive[i].ID
				break
			}
		}
		if nextID != 0 {
			if _, err := tx.ExecContext(ctx, `UPDATE bd_user_payout_accounts SET is_default = 1, version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`, actor, nowUTC, nextID); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func (r *MySQLRepository) LoadQuoteContext(ctx context.Context, siteCode string, userID idgen.ID, itemIDs []idgen.ID, nowUTC time.Time) (QuoteContextSnapshot, error) {
	var snap QuoteContextSnapshot
	snap.Dest24hUsedMicroUSD = make(map[string]int64)

	// Kill switch check (GLOBAL_WRITE or CASH_BUYBACK on GLOBAL or siteCode)
	var ksTripped int
	if err := r.db.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(is_tripped), 0) FROM sys_kill_switches
		WHERE site_code IN ('GLOBAL', ?) AND switch_key IN ('GLOBAL_WRITE', 'CASH_BUYBACK') AND is_delete = 0`,
		siteCode).Scan(&ksTripped); err != nil {
		return snap, err
	}
	snap.KillSwitchTripped = ksTripped == 1

	// User state
	var uSite, primaryStr string
	var frozenInt, firstDepInt int
	if err := r.db.QueryRowContext(ctx, `
		SELECT site_code, account_mode, is_frozen, first_deposit_completed, active_primary_rail
		FROM bd_users WHERE id = ? AND is_delete = 0 LIMIT 1`, userID).Scan(&uSite, &snap.AccountMode, &frozenInt, &firstDepInt, &primaryStr); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return snap, ErrAccountNotFound
		}
		return snap, err
	}
	if uSite != siteCode {
		return snap, ErrSiteUnavailable
	}
	snap.IsFrozen = frozenInt == 1
	snap.FirstDepositCompleted = firstDepInt == 1
	snap.ActivePrimaryRail = ledger.Rail(primaryStr)

	// Watermarks
	wmRows, err := r.db.QueryContext(ctx, `
		SELECT rail, cooling_minor, settled_remaining_minor, settled_remaining_micro_usd,
		       inflight_reserved_minor, inflight_reserved_micro_usd, chargeback_deficit_minor, chargeback_deficit_micro_usd
		FROM br_user_rail_net_deposits
		WHERE user_id = ? AND is_delete = 0`, userID)
	if err != nil {
		return snap, err
	}
	for wmRows.Next() {
		var rStr string
		var st ledger.RailWatermarkState
		if err := wmRows.Scan(&rStr, &st.CoolingMinor, &st.SettledRemainingMinor, &st.SettledRemainingMicroUSD,
			&st.InflightReservedMinor, &st.InflightReservedMicroUSD, &st.ChargebackDeficitMinor, &st.ChargebackDeficitMicroUSD); err != nil {
			_ = wmRows.Close()
			return snap, err
		}
		if ledger.Rail(rStr) == ledger.RailFiat {
			snap.FiatWatermark = st
		} else if ledger.Rail(rStr) == ledger.RailCryptoUSDT {
			snap.USDTWatermark = st
		}
	}
	_ = wmRows.Close()

	// Active payout accounts
	accs, err := r.ListActivePayoutAccounts(ctx, siteCode, userID)
	if err != nil {
		return snap, err
	}
	snap.Accounts = accs

	// Selected vault items (non-locking read)
	ph := make([]string, len(itemIDs))
	args := make([]any, len(itemIDs))
	for i, id := range itemIDs {
		ph[i] = "?"
		args[i] = id
	}
	qItems := `SELECT id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
		sku_code, sku_name, ip_code, sku_type,
		source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
		supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
		status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
		currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
		compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
		item_snapshot_json, disposed_ref, disposed_at, version,
		create_by, update_by, created_at, updated_at
		FROM br_vault_items WHERE is_delete = 0 AND owner_user_id = ? AND id IN (` + strings.Join(ph, ",") + `) ORDER BY id ASC`
	qArgs := append([]any{userID}, args...)
	itemRows, err := r.db.QueryContext(ctx, qItems, qArgs...)
	if err != nil {
		return snap, err
	}
	for itemRows.Next() {
		it, err := vaultdisp.ScanVaultItem(itemRows)
		if err != nil {
			_ = itemRows.Close()
			return snap, err
		}
		snap.Items = append(snap.Items, it)
	}
	_ = itemRows.Close()
	if len(snap.Items) != len(itemIDs) {
		return snap, ErrItemUnavailable
	}

	// 24h velocity & site daily outflow
	since24h := nowUTC.Add(-24 * time.Hour)
	if err := r.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(gross_micro_usd), 0)
		FROM br_payout_velocity_events
		WHERE lock_scope = 'USER' AND subject_key = ? AND status = 'ACTIVE' AND occurred_at >= ? AND is_delete = 0`,
		userID.String(), since24h).Scan(&snap.User24hUsedMicroUSD); err != nil {
		return snap, err
	}
	for _, a := range accs {
		var destSum int64
		if err := r.db.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(gross_micro_usd), 0)
			FROM br_payout_velocity_events
			WHERE lock_scope = 'DEST_HASH' AND subject_key = ? AND status = 'ACTIVE' AND occurred_at >= ? AND is_delete = 0`,
			a.DestHMAC, since24h).Scan(&destSum); err != nil {
			return snap, err
		}
		snap.Dest24hUsedMicroUSD[a.DestHMAC] = destSum
	}
	if err := r.db.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(gross_micro_usd), 0)
		FROM br_buyback_orders
		WHERE site_code = ? AND status NOT IN ('REJECTED','CANCELLED') AND created_at >= ? AND is_delete = 0`,
		siteCode, since24h).Scan(&snap.SiteDailyOutflowMicroUSD); err != nil {
		return snap, err
	}
	return snap, nil
}

func (r *MySQLRepository) SaveQuote(ctx context.Context, q StoredQuote, actor string, nowUTC time.Time) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO br_cashout_quotes (
			id, site_code, user_id, currency, fx_rate_snapshot_id, policy_version,
			item_count, gross_minor, gross_micro_usd, total_fee_minor, total_net_minor,
			leg_count, quote_digest, payload_json, status, expires_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?, ?)`,
		q.ID, q.SiteCode, q.UserID, q.Currency, q.FXRateSnapshotID, q.PolicyVersion,
		q.ItemCount, q.GrossMinor, q.GrossMicroUSD, q.TotalFeeMinor, q.TotalNetMinor,
		q.LegCount, q.QuoteDigest, string(q.PayloadJSON), q.ExpiresAt.UTC(),
		actor, actor, nowUTC.UTC(), nowUTC.UTC(),
	)
	return err
}

func lockOrInitRailNetTx(ctx context.Context, tx *sql.Tx, userID idgen.ID, rail ledger.Rail, siteCode, currency, actor string, nowUTC time.Time) (ledger.RailWatermarkState, error) {
	sel := `SELECT cooling_minor, settled_remaining_minor, settled_remaining_micro_usd,
		inflight_reserved_minor, inflight_reserved_micro_usd, chargeback_deficit_minor, chargeback_deficit_micro_usd
		FROM br_user_rail_net_deposits WHERE user_id = ? AND rail = ? AND is_delete = 0 FOR UPDATE`
	scanSt := func() (ledger.RailWatermarkState, error) {
		var st ledger.RailWatermarkState
		err := tx.QueryRowContext(ctx, sel, userID, string(rail)).Scan(
			&st.CoolingMinor, &st.SettledRemainingMinor, &st.SettledRemainingMicroUSD,
			&st.InflightReservedMinor, &st.InflightReservedMicroUSD, &st.ChargebackDeficitMinor, &st.ChargebackDeficitMicroUSD,
		)
		return st, err
	}
	st, err := scanSt()
	if err == nil {
		return st, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return ledger.RailWatermarkState{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_user_rail_net_deposits (
			user_id, rail, site_code, currency, cooling_minor,
			settled_remaining_minor, settled_remaining_micro_usd,
			inflight_reserved_minor, inflight_reserved_micro_usd,
			chargeback_deficit_minor, chargeback_deficit_micro_usd,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`,
		userID, string(rail), siteCode, currency, actor, actor, nowUTC, nowUTC); err != nil {
		return ledger.RailWatermarkState{}, err
	}
	return scanSt()
}

func lockOrInitVelocityLockTx(ctx context.Context, tx *sql.Tx, scope, subjectKey, siteCode, actor string, nowUTC time.Time) error {
	var ver uint64
	err := tx.QueryRowContext(ctx, `SELECT version FROM br_payout_velocity_locks WHERE lock_scope = ? AND subject_key = ? FOR UPDATE`, scope, subjectKey).Scan(&ver)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_payout_velocity_locks (lock_scope, subject_key, site_code, version, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, ?, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`,
		scope, subjectKey, siteCode, actor, actor, nowUTC, nowUTC); err != nil {
		return err
	}
	return tx.QueryRowContext(ctx, `SELECT version FROM br_payout_velocity_locks WHERE lock_scope = ? AND subject_key = ? FOR UPDATE`, scope, subjectKey).Scan(&ver)
}

func lockOrInitSolvencyTx(ctx context.Context, tx *sql.Tx, siteCode, actor string, nowUTC time.Time) (solvency.SiteState, error) {
	sel := `SELECT site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd,
		locked_promo_ceiling_micro_usd, order_pre_reserved_micro_usd, inflight_payouts_micro_usd,
		hold_payables_micro_usd, unprocured_futures_exposure_micro_usd, reconcile_only, version
		FROM br_treasury_solvency WHERE site_code = ? AND is_delete = 0 FOR UPDATE`
	scanFn := func() (solvency.SiteState, error) {
		var s solvency.SiteState
		var ro uint8
		err := tx.QueryRowContext(ctx, sel, siteCode).Scan(
			&s.SiteCode, &s.UnencumberedReserveMicroUSD, &s.EligibleKeptCeilingMicroUSD,
			&s.LockedPromoCeilingMicroUSD, &s.OrderPreReservedMicroUSD, &s.InflightPayoutsMicroUSD,
			&s.HoldPayablesMicroUSD, &s.UnprocuredFuturesExposureMicroUSD, &ro, &s.Version,
		)
		s.ReconcileOnly = ro == 1
		return s, err
	}
	s, err := scanFn()
	if err == nil {
		return s, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return solvency.SiteState{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_treasury_solvency (
			site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd,
			locked_promo_ceiling_micro_usd, order_pre_reserved_micro_usd, inflight_payouts_micro_usd,
			hold_payables_micro_usd, unprocured_futures_exposure_micro_usd,
			reconcile_only, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`, siteCode, actor, actor, nowUTC, nowUTC); err != nil {
		return solvency.SiteState{}, err
	}
	return scanFn()
}

func lockOrInitRailCoverTx(ctx context.Context, tx *sql.Tx, siteCode string, rail ledger.Rail, actor string, nowUTC time.Time) (solvency.RailCoverBucket, error) {
	sel := `SELECT site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, version
		FROM br_rail_cover_buckets WHERE site_code = ? AND rail = ? AND is_delete = 0 FOR UPDATE`
	scanFn := func() (solvency.RailCoverBucket, error) {
		var b solvency.RailCoverBucket
		var rStr string
		err := tx.QueryRowContext(ctx, sel, siteCode, string(rail)).Scan(
			&b.SiteCode, &rStr, &b.UnencumberedReserveMicroUSD, &b.CommittedLiabilityMicroUSD, &b.Version,
		)
		b.Rail = solvency.Rail(rStr)
		return b, err
	}
	b, err := scanFn()
	if err == nil {
		return b, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return solvency.RailCoverBucket{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_rail_cover_buckets (
			site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 0, 0, 1, 0, ?, ?, ?, ?)
		ON DUPLICATE KEY UPDATE version = version`, siteCode, string(rail), actor, actor, nowUTC, nowUTC); err != nil {
		return solvency.RailCoverBucket{}, err
	}
	return scanFn()
}

func effectiveHolderRail(activePrimary ledger.Rail, fiatWM, usdtWM ledger.RailWatermarkState) ledger.Rail {
	if activePrimary == ledger.RailFiat || activePrimary == ledger.RailCryptoUSDT {
		return activePrimary
	}
	if usdtWM.CoolingMinor > 0 && fiatWM.CoolingMinor == 0 {
		return ledger.RailCryptoUSDT
	}
	return ledger.RailFiat
}

// CreateOrderTx executes S4.2 order creation in ONE strict T0-1 transaction:
// 1. Lock-free read of quote to collect all primary keys & dest_hmacs.
// 2. Layer 1: bd_users -> br_user_rail_net_deposits(FIAT, CRYPTO_USDT ASC) -> br_payout_velocity_locks(USER, DEST_HASH ASC).
// 3. Layer 2: bd_user_payout_accounts(id ASC).
// 4. Layer 3: br_vault_items(id ASC) via vaultdisp (CASHOUT_LOCKED, MUST NOT release stock early).
// 5. Recompute full plan inside tx with authoritative live FX, policy, watermarks & items -> verify quote_digest & expected_*.
// 6. Layer 5: br_treasury_solvency -> br_rail_cover_buckets(FIAT, CRYPTO_USDT ASC) -> dual 110% Cover check.
func (r *MySQLRepository) CreateOrderTx(ctx context.Context, p CreateOrderParams) (CreateOrderResult, error) {
	actor := "usr:" + strings.TrimSpace(p.UserPublicUID)

	// Fast lock-free idempotency lookup
	var existingID idgen.ID
	var existingQuoteID sql.NullInt64
	err := r.db.QueryRowContext(ctx, `
		SELECT id, quote_id FROM br_buyback_orders
		WHERE user_id = ? AND idempotency_key = ? AND is_delete = 0 LIMIT 1`,
		p.UserID, p.IdempotencyKey).Scan(&existingID, &existingQuoteID)
	if err == nil && existingID != 0 {
		if !existingQuoteID.Valid || idgen.ID(existingQuoteID.Int64) != p.QuoteID {
			return CreateOrderResult{}, ErrIdempotencyConflict
		}
		o, err := r.GetOrderDetail(ctx, existingID)
		if err != nil {
			return CreateOrderResult{}, err
		}
		return CreateOrderResult{Order: o, Existing: true}, nil
	}

	// Lock-free pre-lookup of quote to collect all keys before entering T0-1 lock order
	var qRow StoredQuote
	var payloadBytes []byte
	var consumedOrd sql.NullInt64
	err = r.db.QueryRowContext(ctx, `
		SELECT id, site_code, user_id, currency, fx_rate_snapshot_id, policy_version,
		       item_count, gross_minor, gross_micro_usd, total_fee_minor, total_net_minor,
		       leg_count, quote_digest, payload_json, status, expires_at, consumed_order_id
		FROM br_cashout_quotes WHERE id = ? AND is_delete = 0 LIMIT 1`, p.QuoteID).Scan(
		&qRow.ID, &qRow.SiteCode, &qRow.UserID, &qRow.Currency, &qRow.FXRateSnapshotID, &qRow.PolicyVersion,
		&qRow.ItemCount, &qRow.GrossMinor, &qRow.GrossMicroUSD, &qRow.TotalFeeMinor, &qRow.TotalNetMinor,
		&qRow.LegCount, &qRow.QuoteDigest, &payloadBytes, &qRow.Status, &qRow.ExpiresAt, &consumedOrd,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CreateOrderResult{}, ErrQuoteNotFound
		}
		return CreateOrderResult{}, err
	}
	if qRow.UserID != p.UserID || qRow.SiteCode != p.Site.SiteCode {
		return CreateOrderResult{}, ErrQuoteNotFound
	}
	if qRow.QuoteDigest != p.QuoteDigest {
		return CreateOrderResult{}, ErrQuoteStale
	}
	if qRow.Status != "ACTIVE" || p.NowUTC.After(qRow.ExpiresAt.UTC()) {
		return CreateOrderResult{}, ErrQuoteExpired
	}
	var qPayload QuotePayloadSnapshot
	if err := json.Unmarshal(payloadBytes, &qPayload); err != nil || len(qPayload.VaultItemIDs) == 0 || len(qPayload.Legs) == 0 {
		return CreateOrderResult{}, ErrQuoteStale
	}

	// Collect all unique dest_hmacs sorted ASC for T0-1 Layer 1 velocity locks
	destSet := make(map[string]bool, len(qPayload.Legs))
	destList := make([]string, 0, len(qPayload.Legs))
	for _, l := range qPayload.Legs {
		if !destSet[l.DestHMAC] {
			destSet[l.DestHMAC] = true
			destList = append(destList, l.DestHMAC)
		}
	}
	sort.Strings(destList)

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return CreateOrderResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// Kill switch check inside tx
	var ksTripped int
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(is_tripped), 0) FROM sys_kill_switches
		WHERE site_code IN ('GLOBAL', ?) AND switch_key IN ('GLOBAL_WRITE', 'CASH_BUYBACK') AND is_delete = 0`,
		p.Site.SiteCode).Scan(&ksTripped); err != nil {
		return CreateOrderResult{}, err
	}
	if ksTripped == 1 {
		return CreateOrderResult{}, ErrKillSwitchTripped
	}

	// [T0-1 Layer 1.1] Lock bd_users(id)
	var uSite, accountMode, primaryRailStr string
	var frozenInt, firstDepInt int
	if err := tx.QueryRowContext(ctx, `
		SELECT site_code, account_mode, is_frozen, first_deposit_completed, active_primary_rail
		FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, p.UserID).Scan(
		&uSite, &accountMode, &frozenInt, &firstDepInt, &primaryRailStr); err != nil {
		return CreateOrderResult{}, ErrAccountNotFound
	}
	if uSite != p.Site.SiteCode {
		return CreateOrderResult{}, ErrSiteUnavailable
	}
	if frozenInt == 1 {
		return CreateOrderResult{}, ErrAccountFrozen
	}
	if firstDepInt == 0 {
		return CreateOrderResult{}, ErrFirstDepositRequired
	}
	// [S8.6 Anti-Abuse T0-3 Guard]: Unreviewed flagged Sybil or auto-restricted accounts
	// are NEVER eligible for AUTO instant payout and are elevated to RISK_WATCH (2/2 dual co-sign).
	var sybFlagged, sybReviewed, sybAuto, sybExempt int
	if rErr := tx.QueryRowContext(ctx, `
		SELECT flagged_sybil, sybil_reviewed, auto_restricted, is_internal_exempt
		FROM bd_user_risk_profiles WHERE user_id = ? AND is_delete = 0`, p.UserID).
		Scan(&sybFlagged, &sybReviewed, &sybAuto, &sybExempt); rErr == nil && sybExempt == 0 {
		if (sybFlagged == 1 && sybReviewed == 0) || sybAuto == 1 {
			accountMode = "RISK_WATCH"
		}
	}

	// Re-check idempotency inside user lock to handle concurrent duplicate submits cleanly
	var txExistID idgen.ID
	var txExistQuote sql.NullInt64
	if err := tx.QueryRowContext(ctx, `
		SELECT id, quote_id FROM br_buyback_orders
		WHERE user_id = ? AND idempotency_key = ? AND is_delete = 0 LIMIT 1`,
		p.UserID, p.IdempotencyKey).Scan(&txExistID, &txExistQuote); err == nil && txExistID != 0 {
		if !txExistQuote.Valid || idgen.ID(txExistQuote.Int64) != p.QuoteID {
			return CreateOrderResult{}, ErrIdempotencyConflict
		}
		_ = tx.Rollback()
		o, err := r.GetOrderDetail(ctx, txExistID)
		if err != nil {
			return CreateOrderResult{}, err
		}
		return CreateOrderResult{Order: o, Existing: true}, nil
	}

	// [T0-1 Layer 1.4] Lock br_user_rail_net_deposits(user_id, rail ASC: FIAT then CRYPTO_USDT)
	fiatWM, err := lockOrInitRailNetTx(ctx, tx, p.UserID, ledger.RailFiat, p.Site.SiteCode, p.Site.Currency, actor, p.NowUTC)
	if err != nil {
		return CreateOrderResult{}, err
	}
	usdtWM, err := lockOrInitRailNetTx(ctx, tx, p.UserID, ledger.RailCryptoUSDT, p.Site.SiteCode, p.Site.Currency, actor, p.NowUTC)
	if err != nil {
		return CreateOrderResult{}, err
	}

	// [T0-1 Layer 1.5] Lock br_payout_velocity_locks (USER strictly before DEST_HASH ASC)
	if err := lockOrInitVelocityLockTx(ctx, tx, "USER", p.UserID.String(), p.Site.SiteCode, actor, p.NowUTC); err != nil {
		return CreateOrderResult{}, err
	}
	for _, dh := range destList {
		if err := lockOrInitVelocityLockTx(ctx, tx, "DEST_HASH", dh, p.Site.SiteCode, actor, p.NowUTC); err != nil {
			return CreateOrderResult{}, err
		}
	}

	// Authoritative DB UTC timestamp for 24h rolling window & quote expiry
	var dbNowUTC time.Time
	if err := tx.QueryRowContext(ctx, `SELECT UTC_TIMESTAMP(6)`).Scan(&dbNowUTC); err != nil {
		return CreateOrderResult{}, err
	}
	dbNowUTC = dbNowUTC.UTC()
	effNow := p.NowUTC.UTC()
	if dbNowUTC.After(effNow) {
		effNow = dbNowUTC
	}
	since24h := effNow.Add(-24 * time.Hour)

	var user24hUsed int64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(gross_micro_usd), 0) FROM br_payout_velocity_events
		WHERE lock_scope = 'USER' AND subject_key = ? AND status = 'ACTIVE' AND occurred_at >= ? AND is_delete = 0`,
		p.UserID.String(), since24h).Scan(&user24hUsed); err != nil {
		return CreateOrderResult{}, err
	}
	dest24hMap := make(map[string]int64, len(destList))
	for _, dh := range destList {
		var dSum int64
		if err := tx.QueryRowContext(ctx, `
			SELECT COALESCE(SUM(gross_micro_usd), 0) FROM br_payout_velocity_events
			WHERE lock_scope = 'DEST_HASH' AND subject_key = ? AND status = 'ACTIVE' AND occurred_at >= ? AND is_delete = 0`,
			dh, since24h).Scan(&dSum); err != nil {
			return CreateOrderResult{}, err
		}
		dest24hMap[dh] = dSum
	}
	var siteDailyOutflow int64
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(SUM(gross_micro_usd), 0) FROM br_buyback_orders
		WHERE site_code = ? AND status NOT IN ('REJECTED','CANCELLED') AND created_at >= ? AND is_delete = 0`,
		p.Site.SiteCode, since24h).Scan(&siteDailyOutflow); err != nil {
		return CreateOrderResult{}, err
	}

	// [T0-1 Layer 2.1] Lock user's active payout accounts in id ASC order
	accRows, err := tx.QueryContext(ctx, `
		SELECT `+payoutAccSelectCols+` FROM bd_user_payout_accounts
		WHERE user_id = ? AND site_code = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, p.UserID, p.Site.SiteCode)
	if err != nil {
		return CreateOrderResult{}, err
	}
	activeAccs := make([]PayoutAccount, 0)
	for accRows.Next() {
		a, err := scanPayoutAccount(accRows)
		if err != nil {
			_ = accRows.Close()
			return CreateOrderResult{}, err
		}
		activeAccs = append(activeAccs, a)
	}
	_ = accRows.Close()

	// [T0-1 Layer 3.1] Lock br_vault_items in id ASC order via vaultdisp
	items, err := r.disp.LockItemsForUpdate(ctx, tx, p.UserID, qPayload.VaultItemIDs)
	if err != nil {
		return CreateOrderResult{}, ErrItemUnavailable
	}

	// Authoritative server-side recalculation under lock (defeats FX drift, watermark drift & client tampering!)
	recalc, err := ComputeCashoutPlan(PlanInput{
		Site:              p.Site,
		Policy:            p.Policy,
		PolicyVersion:     p.PolicyVersion,
		FX:                p.FX,
		UserID:            p.UserID,
		AccountMode:       accountMode,
		PrimaryRail:       ledger.Rail(primaryRailStr),
		FiatWatermark:     fiatWM,
		USDTWatermark:     usdtWM,
		Items:             items,
		Accounts:          activeAccs,
		PrimaryAccountID:  qPayload.PrimaryAccountID,
		OverflowAccountID: qPayload.OverflowAccountID,
		User24hUsedMicro:  user24hUsed,
		Dest24hUsedMap:    dest24hMap,
		SiteDailyOutflow:  siteDailyOutflow,
	})
	if err != nil {
		return CreateOrderResult{}, err
	}
	if recalc.QuoteDigest != p.QuoteDigest {
		return CreateOrderResult{}, ErrQuoteStale
	}
	if p.ExpectedGross != nil && *p.ExpectedGross != recalc.GrossMinor {
		return CreateOrderResult{}, ErrAmountMismatch
	}
	if p.ExpectedTotalFee != nil && *p.ExpectedTotalFee != recalc.TotalFeeMinor {
		return CreateOrderResult{}, ErrAmountMismatch
	}
	if p.ExpectedTotalNet != nil && *p.ExpectedTotalNet != recalc.TotalNetMinor {
		return CreateOrderResult{}, ErrAmountMismatch
	}

	// Verify all recalculated dest_hmacs were locked in Layer 1.5
	for _, l := range recalc.Legs {
		if !destSet[l.DestHMAC] {
			return CreateOrderResult{}, ErrQuoteStale
		}
	}

	// [T0-1 Layer 5.1 & 5.2] Lock br_treasury_solvency(site_code) -> br_rail_cover_buckets(site_code, FIAT then CRYPTO_USDT)
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, p.Site.SiteCode, actor, effNow)
	if err != nil {
		return CreateOrderResult{}, err
	}
	if siteSolv.ReconcileOnly {
		return CreateOrderResult{}, ErrReconcileOnlyFreeze
	}
	fiatCover, err := lockOrInitRailCoverTx(ctx, tx, p.Site.SiteCode, ledger.RailFiat, actor, effNow)
	if err != nil {
		return CreateOrderResult{}, err
	}
	usdtCover, err := lockOrInitRailCoverTx(ctx, tx, p.Site.SiteCode, ledger.RailCryptoUSDT, actor, effNow)
	if err != nil {
		return CreateOrderResult{}, err
	}

	// Shift site solvency eligible_kept -> inflight_payouts
	nextSiteSolv := siteSolv
	if nextSiteSolv.EligibleKeptCeilingMicroUSD >= recalc.GrossMicroUSD {
		nextSiteSolv.EligibleKeptCeilingMicroUSD -= recalc.GrossMicroUSD
	} else {
		nextSiteSolv.EligibleKeptCeilingMicroUSD = 0
	}
	nextSiteSolv.InflightPayoutsMicroUSD += recalc.GrossMicroUSD
	if !nextSiteSolv.HasSufficientCover() {
		return CreateOrderResult{}, ErrSolvencyGuardHold
	}

	// Shift rail cover bucket liabilities if any leg routes to a rail different from the item's holder rail
	holderRail := effectiveHolderRail(ledger.Rail(primaryRailStr), fiatWM, usdtWM)
	nextFiatCover := fiatCover
	nextUSDTCover := usdtCover
	touchesFiat := false
	touchesUSDT := false
	for _, l := range recalc.Legs {
		if l.Rail == ledger.RailFiat {
			touchesFiat = true
		} else {
			touchesUSDT = true
		}
		if l.Rail != holderRail {
			if holderRail == ledger.RailFiat && l.Rail == ledger.RailCryptoUSDT {
				shift := min(nextFiatCover.CommittedLiabilityMicroUSD, l.GrossMicroUSD)
				nextFiatCover.CommittedLiabilityMicroUSD -= shift
				nextUSDTCover.CommittedLiabilityMicroUSD += l.GrossMicroUSD
			} else if holderRail == ledger.RailCryptoUSDT && l.Rail == ledger.RailFiat {
				shift := min(nextUSDTCover.CommittedLiabilityMicroUSD, l.GrossMicroUSD)
				nextUSDTCover.CommittedLiabilityMicroUSD -= shift
				nextFiatCover.CommittedLiabilityMicroUSD += l.GrossMicroUSD
			}
		}
	}
	if touchesFiat && !nextFiatCover.HasSufficientCover() {
		return CreateOrderResult{}, ErrSolvencyGuardHold
	}
	if touchesUSDT && !nextUSDTCover.HasSufficientCover() {
		return CreateOrderResult{}, ErrSolvencyGuardHold
	}

	// Consume quote atomically (guards against expiry or double consumption)
	qRes, err := tx.ExecContext(ctx, `
		UPDATE br_cashout_quotes
		SET status = 'CONSUMED', consumed_order_id = ?, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'ACTIVE' AND expires_at >= ? AND is_delete = 0`,
		p.OrderID, actor, effNow, p.QuoteID, effNow)
	if err != nil {
		return CreateOrderResult{}, err
	}
	if aff, _ := qRes.RowsAffected(); aff != 1 {
		return CreateOrderResult{}, ErrQuoteExpired
	}

	// Determine initial order & leg status from T0-3 4-tier decision
	var orderStatus OrderStatus
	var legInitStatus LegStatus
	switch recalc.ApprovalTier {
	case TierAuto:
		orderStatus = OrderSettling
		legInitStatus = LegReadyDispatch
	case TierDual2Of2:
		orderStatus = OrderPending2ndSign
		legInitStatus = LegPendingApproval
	case TierHold:
		orderStatus = OrderOnHold
		legInitStatus = LegPendingApproval
	default:
		orderStatus = OrderPendingApproval
		legInitStatus = LegPendingApproval
	}
	flagsBytes, _ := json.Marshal(recalc.RiskFlags)

	// Persist 1: br_buyback_orders
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_buyback_orders (
			id, order_no, site_code, user_id, quote_id, payable_id, fx_rate_snapshot_id, policy_version,
			currency, item_count, gross_minor, gross_micro_usd, total_fee_minor, total_net_minor,
			leg_count, approval_tier, risk_flags_json, status, decision_reason, idempotency_key,
			version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 1, 0, ?, ?, ?, ?)`,
		p.OrderID, p.OrderNo, p.Site.SiteCode, p.UserID, p.QuoteID, p.FX.ID, p.PolicyVersion,
		p.Site.Currency, len(items), recalc.GrossMinor, recalc.GrossMicroUSD, recalc.TotalFeeMinor, recalc.TotalNetMinor,
		len(recalc.Legs), string(recalc.ApprovalTier), string(flagsBytes), string(orderStatus), p.IdempotencyKey,
		actor, actor, effNow, effNow,
	); err != nil {
		return CreateOrderResult{}, err
	}

	// Persist 2: br_buyback_order_items + vaultdisp transition KEPT -> CASHOUT_LOCKED (NO stock release!)
	disposedRef := "BUYBACK:" + p.OrderID.String()
	orderItems := make([]BuybackOrderItem, 0, len(items))
	for _, it := range items {
		_, delta, err := r.disp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusCashoutLocked, disposedRef, actor, effNow)
		if err != nil {
			return CreateOrderResult{}, ErrItemUnavailable
		}
		if delta.ReleasedPhysicalStock || delta.ReleasedPreorderQuota {
			return CreateOrderResult{}, fmt.Errorf("T0-4 invariant violation: stock released on CASHOUT_LOCKED")
		}
		if err := deadline.Cancel(ctx, tx, deadline.Vault, it.SiteCode, it.ID, actor); err != nil {
			return CreateOrderResult{}, err
		}
		var snapObj vaultdisp.ItemSnapshot
		_ = json.Unmarshal(it.ItemSnapshotJSON, &snapObj)

		oiID, err := p.NewID()
		if err != nil {
			return CreateOrderResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_buyback_order_items (
				id, order_id, site_code, user_id, vault_item_id, vault_item_no,
				sku_code, sku_name, front_image_url, tier_code, currency,
				frozen_fmv_minor, cashout_gross_minor, cashout_gross_micro_usd,
				is_active, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`,
			oiID, p.OrderID, p.Site.SiteCode, p.UserID, it.ID, it.ItemNo,
			it.SKUCode, it.SKUName, snapObj.FrontImageURL, it.TierCode, it.Currency,
			it.FrozenFMVMinor, it.CompiledMaxCashMinor, it.CompiledMaxCashMicroUSD,
			actor, actor, effNow, effNow,
		); err != nil {
			return CreateOrderResult{}, err
		}
		orderItems = append(orderItems, BuybackOrderItem{
			ID:                   oiID,
			OrderID:              p.OrderID,
			VaultItemID:          it.ID,
			VaultItemNo:          it.ItemNo,
			SKUCode:              it.SKUCode,
			SKUName:              it.SKUName,
			FrontImageURL:        snapObj.FrontImageURL,
			TierCode:             it.TierCode,
			Currency:             it.Currency,
			FrozenFMVMinor:       int64(it.FrozenFMVMinor),
			CashoutGrossMinor:    int64(it.CompiledMaxCashMinor),
			CashoutGrossMicroUSD: int64(it.CompiledMaxCashMicroUSD),
			IsActive:             true,
			CreatedAt:            effNow,
		})
	}

	// Persist 3: br_payout_legs + reserve principal watermark + 24h velocity events
	nextFiatWM := fiatWM
	nextUSDTWM := usdtWM
	legsOut := make([]PayoutLeg, 0, len(recalc.Legs))

	// USER velocity event
	userVelID, err := p.NewID()
	if err != nil {
		return CreateOrderResult{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_payout_velocity_events (
			id, lock_scope, subject_key, site_code, order_id, leg_id,
			gross_minor, gross_micro_usd, status, occurred_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, 'USER', ?, ?, ?, NULL, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?, ?)`,
		userVelID, p.UserID.String(), p.Site.SiteCode, p.OrderID,
		recalc.GrossMinor, recalc.GrossMicroUSD, effNow, actor, actor, effNow, effNow,
	); err != nil {
		return CreateOrderResult{}, err
	}

	for _, lp := range recalc.Legs {
		legID, err := p.NewID()
		if err != nil {
			return CreateOrderResult{}, err
		}
		legNo := fmt.Sprintf("%s-L%d", p.OrderNo, lp.LegSeq)
		var netArg any
		if lp.Network != "" {
			netArg = lp.Network
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_payout_legs (
				id, leg_no, order_id, site_code, user_id, leg_seq, rail, principal_rail,
				watermark_reserve_minor, watermark_reserve_micro_usd,
				payout_account_id, channel_code, network, masked_label, dest_hmac, provider_token_ref,
				gross_minor, gross_micro_usd, fee_minor, net_minor, wire_currency, wire_amount_minor,
				status, attempt_count, last_failure_reason, version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', 1, 0, ?, ?, ?, ?)`,
			legID, legNo, p.OrderID, p.Site.SiteCode, p.UserID, lp.LegSeq, string(lp.Rail), string(lp.PrincipalRail),
			lp.WatermarkReserveMinor, lp.WatermarkReserveMicroUSD,
			lp.PayoutAccountID, lp.ChannelCode, netArg, lp.MaskedLabel, lp.DestHMAC, lp.ProviderTokenRef,
			lp.GrossMinor, lp.GrossMicroUSD, lp.FeeMinor, lp.NetMinor, lp.WireCurrency, lp.WireAmountMinor,
			string(legInitStatus), actor, actor, effNow, effNow,
		); err != nil {
			return CreateOrderResult{}, err
		}

		// DEST_HASH velocity event
		destVelID, err := p.NewID()
		if err != nil {
			return CreateOrderResult{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_payout_velocity_events (
				id, lock_scope, subject_key, site_code, order_id, leg_id,
				gross_minor, gross_micro_usd, status, occurred_at,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, 'DEST_HASH', ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?, ?)`,
			destVelID, lp.DestHMAC, p.Site.SiteCode, p.OrderID, legID,
			lp.GrossMinor, lp.GrossMicroUSD, effNow, actor, actor, effNow, effNow,
		); err != nil {
			return CreateOrderResult{}, err
		}

		// Reserve principal watermark if applicable
		if lp.WatermarkReserveMinor > 0 && lp.WatermarkReserveMicroUSD > 0 {
			if lp.Rail == ledger.RailFiat {
				nextFiatWM, err = nextFiatWM.ApplyLegReserved(lp.WatermarkReserveMinor, lp.WatermarkReserveMicroUSD)
				if err != nil {
					return CreateOrderResult{}, ErrQuoteStale
				}
			} else {
				nextUSDTWM, err = nextUSDTWM.ApplyLegReserved(lp.WatermarkReserveMinor, lp.WatermarkReserveMicroUSD)
				if err != nil {
					return CreateOrderResult{}, ErrQuoteStale
				}
			}
			evID, err := p.NewID()
			if err != nil {
				return CreateOrderResult{}, err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO br_user_rail_net_deposit_events (
					id, site_code, user_id, rail, event_type, currency,
					amount_minor, amount_micro_usd, ref_type, ref_id, idempotency_key,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, 'LEG_RESERVED', ?, ?, ?, 'PAYOUT_LEG', ?, ?, 0, ?, ?, ?, ?)`,
				evID, p.Site.SiteCode, p.UserID, string(lp.Rail), p.Site.Currency,
				lp.WatermarkReserveMinor, lp.WatermarkReserveMicroUSD, legID.String(), "rail:cashout:reserve:"+legID.String(),
				actor, actor, effNow, effNow,
			); err != nil {
				return CreateOrderResult{}, err
			}
		}

		legsOut = append(legsOut, PayoutLeg{
			ID:                       legID,
			LegNo:                    legNo,
			OrderID:                  p.OrderID,
			SiteCode:                 p.Site.SiteCode,
			UserID:                   p.UserID,
			LegSeq:                   lp.LegSeq,
			Rail:                     lp.Rail,
			PrincipalRail:            lp.PrincipalRail,
			WatermarkReserveMinor:    lp.WatermarkReserveMinor,
			WatermarkReserveMicroUSD: lp.WatermarkReserveMicroUSD,
			PayoutAccountID:          lp.PayoutAccountID,
			ChannelCode:              lp.ChannelCode,
			Network:                  lp.Network,
			MaskedLabel:              lp.MaskedLabel,
			DestHMAC:                 lp.DestHMAC,
			ProviderTokenRef:         lp.ProviderTokenRef,
			GrossMinor:               lp.GrossMinor,
			GrossMicroUSD:            lp.GrossMicroUSD,
			FeeMinor:                 lp.FeeMinor,
			NetMinor:                 lp.NetMinor,
			WireCurrency:             lp.WireCurrency,
			WireAmountMinor:          lp.WireAmountMinor,
			Status:                   legInitStatus,
			Version:                  1,
		})
	}

	// Persist watermark updates
	if nextFiatWM != fiatWM {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_user_rail_net_deposits
			SET inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE user_id = ? AND rail = 'FIAT'`,
			nextFiatWM.InflightReservedMinor, nextFiatWM.InflightReservedMicroUSD, actor, effNow, p.UserID); err != nil {
			return CreateOrderResult{}, err
		}
	}
	if nextUSDTWM != usdtWM {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_user_rail_net_deposits
			SET inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE user_id = ? AND rail = 'CRYPTO_USDT'`,
			nextUSDTWM.InflightReservedMinor, nextUSDTWM.InflightReservedMicroUSD, actor, effNow, p.UserID); err != nil {
			return CreateOrderResult{}, err
		}
	}

	// Persist solvency & rail cover bucket updates
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_solvency
		SET eligible_kept_ceiling_micro_usd = ?, inflight_payouts_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ?`,
		nextSiteSolv.EligibleKeptCeilingMicroUSD, nextSiteSolv.InflightPayoutsMicroUSD, actor, effNow, p.Site.SiteCode); err != nil {
		return CreateOrderResult{}, err
	}
	if nextFiatCover != fiatCover {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_rail_cover_buckets
			SET committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND rail = 'FIAT'`,
			nextFiatCover.CommittedLiabilityMicroUSD, actor, effNow, p.Site.SiteCode); err != nil {
			return CreateOrderResult{}, err
		}
	}
	if nextUSDTCover != usdtCover {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_rail_cover_buckets
			SET committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND rail = 'CRYPTO_USDT'`,
			nextUSDTCover.CommittedLiabilityMicroUSD, actor, effNow, p.Site.SiteCode); err != nil {
			return CreateOrderResult{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return CreateOrderResult{}, err
	}
	qid := p.QuoteID
	return CreateOrderResult{
		Order: BuybackOrder{
			ID:               p.OrderID,
			OrderNo:          p.OrderNo,
			SiteCode:         p.Site.SiteCode,
			UserID:           p.UserID,
			UserPublicUID:    p.UserPublicUID,
			QuoteID:          &qid,
			FXRateSnapshotID: p.FX.ID,
			PolicyVersion:    p.PolicyVersion,
			Currency:         p.Site.Currency,
			ItemCount:        len(orderItems),
			GrossMinor:       recalc.GrossMinor,
			GrossMicroUSD:    recalc.GrossMicroUSD,
			TotalFeeMinor:    recalc.TotalFeeMinor,
			TotalNetMinor:    recalc.TotalNetMinor,
			LegCount:         len(legsOut),
			ApprovalTier:     recalc.ApprovalTier,
			RiskFlags:        recalc.RiskFlags,
			Status:           orderStatus,
			Version:          1,
			CreatedAt:        effNow,
			UpdatedAt:        effNow,
			Items:            orderItems,
			Legs:             legsOut,
		},
	}, nil
}

// cancelOrRejectOrderTx implements both player cancel and admin reject strictly when first_dispatched_at IS NULL.
func (r *MySQLRepository) cancelOrRejectOrderTx(ctx context.Context, orderID idgen.ID, restrictUserID idgen.ID, restrictSiteCode string, op *adminauth.Operator, targetStatus OrderStatus, reason, actor string, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, error) {
	// Lock-free pre-lookup to collect keys for T0-1 lock order
	var preUserID idgen.ID
	var preSite, preCur string
	var preQuoteID, prePayableID sql.NullInt64
	if err := r.db.QueryRowContext(ctx, `SELECT user_id, site_code, currency, quote_id, payable_id FROM br_buyback_orders WHERE id = ? AND is_delete = 0 LIMIT 1`, orderID).Scan(&preUserID, &preSite, &preCur, &preQuoteID, &prePayableID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return BuybackOrder{}, ErrOrderNotFound
		}
		return BuybackOrder{}, err
	}
	if restrictUserID != 0 && preUserID != restrictUserID {
		return BuybackOrder{}, ErrOrderNotFound
	}
	if restrictSiteCode != "" && preSite != restrictSiteCode {
		return BuybackOrder{}, ErrOrderNotFound
	}
	if op != nil && !op.CanAccessSite(preSite) {
		return BuybackOrder{}, adminauth.ErrSiteForbidden
	}

	// Read frozen quote primary_rail if present so rail cover restoration never drifts if user's primary rail changed (P2-3)
	var frozenPrimaryRail ledger.Rail
	if preQuoteID.Valid && preQuoteID.Int64 > 0 {
		var qPayloadBytes []byte
		if err := r.db.QueryRowContext(ctx, `SELECT payload_json FROM br_cashout_quotes WHERE id = ? LIMIT 1`, preQuoteID.Int64).Scan(&qPayloadBytes); err == nil {
			var qp QuotePayloadSnapshot
			if json.Unmarshal(qPayloadBytes, &qp) == nil && qp.PrimaryRail != "" {
				frozenPrimaryRail = ledger.Rail(qp.PrimaryRail)
			}
		}
	}

	// Pre-collect dest_hmacs and vault_item_ids
	var destList []string
	dRows, err := r.db.QueryContext(ctx, `SELECT DISTINCT dest_hmac FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY dest_hmac ASC`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	for dRows.Next() {
		var dh string
		if err := dRows.Scan(&dh); err != nil {
			_ = dRows.Close()
			return BuybackOrder{}, err
		}
		destList = append(destList, dh)
	}
	_ = dRows.Close()

	var itemIDs []idgen.ID
	iRows, err := r.db.QueryContext(ctx, `SELECT vault_item_id FROM br_buyback_order_items WHERE order_id = ? AND is_active = 1 AND is_delete = 0 ORDER BY vault_item_id ASC`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	for iRows.Next() {
		var vid idgen.ID
		if err := iRows.Scan(&vid); err != nil {
			_ = iRows.Close()
			return BuybackOrder{}, err
		}
		itemIDs = append(itemIDs, vid)
	}
	_ = iRows.Close()

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return BuybackOrder{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 1] bd_users -> br_user_rail_net_deposits(FIAT, CRYPTO_USDT) -> br_payout_velocity_locks
	var primaryRailStr string
	if err := tx.QueryRowContext(ctx, `SELECT active_primary_rail FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, preUserID).Scan(&primaryRailStr); err != nil {
		return BuybackOrder{}, err
	}
	fiatWM, err := lockOrInitRailNetTx(ctx, tx, preUserID, ledger.RailFiat, preSite, preCur, actor, nowUTC)
	if err != nil {
		return BuybackOrder{}, err
	}
	usdtWM, err := lockOrInitRailNetTx(ctx, tx, preUserID, ledger.RailCryptoUSDT, preSite, preCur, actor, nowUTC)
	if err != nil {
		return BuybackOrder{}, err
	}
	if err := lockOrInitVelocityLockTx(ctx, tx, "USER", preUserID.String(), preSite, actor, nowUTC); err != nil {
		return BuybackOrder{}, err
	}
	for _, dh := range destList {
		if err := lockOrInitVelocityLockTx(ctx, tx, "DEST_HASH", dh, preSite, actor, nowUTC); err != nil {
			return BuybackOrder{}, err
		}
	}

	// [T0-1 Layer 2] Lock br_buyback_orders -> br_payout_legs(id ASC)
	// [T0-1 Layer 2] Lock br_compensation_payables (if payable_id != NULL) -> br_buyback_orders -> br_payout_legs
	var lockedPayableID idgen.ID
	if prePayableID.Valid && prePayableID.Int64 > 0 {
		if err := tx.QueryRowContext(ctx, `SELECT id FROM br_compensation_payables WHERE id = ? AND is_delete = 0 FOR UPDATE`, prePayableID.Int64).Scan(&lockedPayableID); err != nil {
			return BuybackOrder{}, err
		}
	}
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return BuybackOrder{}, ErrOrderNotFound
	}
	// T0-3 Irreversible gate!
	if order.FirstDispatchedAt != nil {
		return BuybackOrder{}, ErrOrderIrreversible
	}
	if order.Status != OrderPendingApproval && order.Status != OrderPending2ndSign && order.Status != OrderOnHold {
		return BuybackOrder{}, ErrInvalidOrderTransition
	}

	legRows, err := tx.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	var legs []PayoutLeg
	for legRows.Next() {
		l, err := scanPayoutLeg(legRows)
		if err != nil {
			_ = legRows.Close()
			return BuybackOrder{}, err
		}
		if l.AttemptCount > 0 {
			_ = legRows.Close()
			return BuybackOrder{}, ErrOrderIrreversible
		}
		legs = append(legs, l)
	}
	_ = legRows.Close()

	// [T0-1 Layer 3] Lock br_vault_items -> transition CASHOUT_LOCKED -> KEPT
	if len(itemIDs) > 0 {
		items, err := r.disp.LockItemsForUpdate(ctx, tx, preUserID, itemIDs)
		if err != nil {
			return BuybackOrder{}, err
		}
		for _, it := range items {
			if _, _, err := r.disp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusKept, "", actor, nowUTC); err != nil {
				return BuybackOrder{}, err
			}
			if !it.ShipExpired {
				if err := deadline.ScheduleWithID(ctx, tx, newID, deadline.Vault, it.SiteCode, it.ID, it.ShipDeadlineAt, actor); err != nil {
					return BuybackOrder{}, err
				}
			}
		}
	}

	// [T0-1 Layer 5] Solvency & Rail cover buckets + optional pending maker-checker approval
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, preSite, actor, nowUTC)
	if err != nil {
		return BuybackOrder{}, err
	}
	if siteSolv.ReconcileOnly {
		return BuybackOrder{}, ErrReconcileOnlyFreeze
	}
	fiatCover, err := lockOrInitRailCoverTx(ctx, tx, preSite, ledger.RailFiat, actor, nowUTC)
	if err != nil {
		return BuybackOrder{}, err
	}
	usdtCover, err := lockOrInitRailCoverTx(ctx, tx, preSite, ledger.RailCryptoUSDT, actor, nowUTC)
	if err != nil {
		return BuybackOrder{}, err
	}

	// Release reserved watermarks + write LEG_RELEASED audit events (P2-2)
	nextFiatWM := fiatWM
	nextUSDTWM := usdtWM
	for _, l := range legs {
		if l.WatermarkReserveMinor > 0 && l.WatermarkReserveMicroUSD > 0 {
			if l.Rail == ledger.RailFiat {
				nextFiatWM, err = nextFiatWM.ApplyLegReleased(l.WatermarkReserveMinor, l.WatermarkReserveMicroUSD)
				if err != nil {
					return BuybackOrder{}, err
				}
			} else {
				nextUSDTWM, err = nextUSDTWM.ApplyLegReleased(l.WatermarkReserveMinor, l.WatermarkReserveMicroUSD)
				if err != nil {
					return BuybackOrder{}, err
				}
			}
			if newID != nil {
				evID, err := newID()
				if err != nil {
					return BuybackOrder{}, err
				}
				if _, err := tx.ExecContext(ctx, `
					INSERT INTO br_user_rail_net_deposit_events (
						id, site_code, user_id, rail, event_type, currency,
						amount_minor, amount_micro_usd, ref_type, ref_id, idempotency_key,
						is_delete, create_by, update_by, created_at, updated_at
					) VALUES (?, ?, ?, ?, 'LEG_RELEASED', ?, ?, ?, 'PAYOUT_LEG', ?, ?, 0, ?, ?, ?, ?)`,
					evID, preSite, preUserID, string(l.Rail), preCur,
					l.WatermarkReserveMinor, l.WatermarkReserveMicroUSD, l.ID.String(), "rail:cashout:release:"+l.ID.String(),
					actor, actor, nowUTC, nowUTC); err != nil {
					return BuybackOrder{}, err
				}
			}
		}
	}
	if nextFiatWM != fiatWM {
		if _, err := tx.ExecContext(ctx, `UPDATE br_user_rail_net_deposits SET inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE user_id = ? AND rail = 'FIAT'`,
			nextFiatWM.InflightReservedMinor, nextFiatWM.InflightReservedMicroUSD, actor, nowUTC, preUserID); err != nil {
			return BuybackOrder{}, err
		}
	}
	if nextUSDTWM != usdtWM {
		if _, err := tx.ExecContext(ctx, `UPDATE br_user_rail_net_deposits SET inflight_reserved_minor = ?, inflight_reserved_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE user_id = ? AND rail = 'CRYPTO_USDT'`,
			nextUSDTWM.InflightReservedMinor, nextUSDTWM.InflightReservedMicroUSD, actor, nowUTC, preUserID); err != nil {
			return BuybackOrder{}, err
		}
	}

	// Void 24h velocity events
	if _, err := tx.ExecContext(ctx, `UPDATE br_payout_velocity_events SET status = 'VOIDED', update_by = ?, updated_at = ? WHERE order_id = ? AND status = 'ACTIVE'`, actor, nowUTC, orderID); err != nil {
		return BuybackOrder{}, err
	}
	// Release active item locks & cancel legs & update order
	if _, err := tx.ExecContext(ctx, `UPDATE br_buyback_order_items SET is_active = 0, update_by = ?, updated_at = ? WHERE order_id = ? AND is_active = 1`, actor, nowUTC, orderID); err != nil {
		return BuybackOrder{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE br_payout_legs SET status = 'CANCELLED', version = version + 1, update_by = ?, updated_at = ? WHERE order_id = ?`, actor, nowUTC, orderID); err != nil {
		return BuybackOrder{}, err
	}
	if lockedPayableID > 0 {
		// P1-1 fix: Clear payable_id on the cancelled/rejected buyback order so uq_buyback_payable_id
		// permits the player to retry ChoiceCash with a new payout order (audit trail remains in idempotency_key & decision_reason).
		if _, err := tx.ExecContext(ctx, `UPDATE br_buyback_orders SET status = ?, payable_id = NULL, decision_reason = ?, version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`,
			string(targetStatus), reason, actor, nowUTC, orderID); err != nil {
			return BuybackOrder{}, err
		}
	} else {
		if _, err := tx.ExecContext(ctx, `UPDATE br_buyback_orders SET status = ?, decision_reason = ?, version = version + 1, update_by = ?, updated_at = ? WHERE id = ?`,
			string(targetStatus), reason, actor, nowUTC, orderID); err != nil {
			return BuybackOrder{}, err
		}
	}
	if order.ApprovalID != nil {
		if _, err := tx.ExecContext(ctx, `UPDATE sys_maker_checker_approvals SET status = 'REJECTED', update_by = ?, updated_at = ? WHERE id = ? AND status IN ('PENDING_CHECKER','APPROVED')`, actor, nowUTC, *order.ApprovalID); err != nil {
			return BuybackOrder{}, err
		}
	}

	if lockedPayableID > 0 {
		// P0-4 fix: Shortage cash compensation order cancelled/rejected BEFORE dispatch:
		// - Revert br_compensation_payables back to AWAITING_CHOICE so player is never stranded
		// - Keep site liability in hold_payables_micro_usd (NEVER touch inflight_payouts or eligible_kept_ceiling)
		// - Roll back the FIAT rail committed_liability_micro_usd added when CASH was chosen
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_compensation_payables
			SET choice = 'PENDING', status = 'AWAITING_CHOICE', payout_order_id = NULL, choice_idempotency_key = NULL,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ? AND status = 'CASH_PAYOUT_PENDING'`, actor, nowUTC, lockedPayableID); err != nil {
			return BuybackOrder{}, err
		}
		if fiatCover.CommittedLiabilityMicroUSD < order.GrossMicroUSD {
			return BuybackOrder{}, solvency.ErrNegativeBucket
		}
		if _, err := tx.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = committed_liability_micro_usd - ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ? AND rail = 'FIAT'`,
			order.GrossMicroUSD, actor, nowUTC, preSite); err != nil {
			return BuybackOrder{}, err
		}
	} else {
		// Restore solvency buckets: inflight_payouts -> eligible_kept_ceiling (no silent clamp!)
		if siteSolv.InflightPayoutsMicroUSD < order.GrossMicroUSD {
			return BuybackOrder{}, solvency.ErrNegativeBucket
		}
		nextSiteSolv := siteSolv
		nextSiteSolv.InflightPayoutsMicroUSD -= order.GrossMicroUSD
		nextSiteSolv.EligibleKeptCeilingMicroUSD += order.GrossMicroUSD
		if _, err := tx.ExecContext(ctx, `UPDATE br_treasury_solvency SET eligible_kept_ceiling_micro_usd = ?, inflight_payouts_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ?`,
			nextSiteSolv.EligibleKeptCeilingMicroUSD, nextSiteSolv.InflightPayoutsMicroUSD, actor, nowUTC, preSite); err != nil {
			return BuybackOrder{}, err
		}

		// Restore rail cover buckets symmetrically using frozen quote primary rail (P1-4 & P2-3 fix)
		refPrimary := frozenPrimaryRail
		if refPrimary == "" {
			refPrimary = ledger.Rail(primaryRailStr)
		}
		holderRail := effectiveHolderRail(refPrimary, fiatWM, usdtWM)
		nextFiatCover := fiatCover
		nextUSDTCover := usdtCover
		for _, l := range legs {
			if l.Rail != holderRail {
				if holderRail == ledger.RailFiat && l.Rail == ledger.RailCryptoUSDT {
					shift := min(nextUSDTCover.CommittedLiabilityMicroUSD, l.GrossMicroUSD)
					nextUSDTCover.CommittedLiabilityMicroUSD -= shift
					nextFiatCover.CommittedLiabilityMicroUSD += shift
				} else if holderRail == ledger.RailCryptoUSDT && l.Rail == ledger.RailFiat {
					shift := min(nextFiatCover.CommittedLiabilityMicroUSD, l.GrossMicroUSD)
					nextFiatCover.CommittedLiabilityMicroUSD -= shift
					nextUSDTCover.CommittedLiabilityMicroUSD += shift
				}
			}
		}
		if nextFiatCover != fiatCover {
			if _, err := tx.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ? AND rail = 'FIAT'`,
				nextFiatCover.CommittedLiabilityMicroUSD, actor, nowUTC, preSite); err != nil {
				return BuybackOrder{}, err
			}
		}
		if nextUSDTCover != usdtCover {
			if _, err := tx.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = ?, version = version + 1, update_by = ?, updated_at = ? WHERE site_code = ? AND rail = 'CRYPTO_USDT'`,
				nextUSDTCover.CommittedLiabilityMicroUSD, actor, nowUTC, preSite); err != nil {
				return BuybackOrder{}, err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return BuybackOrder{}, err
	}
	return r.GetOrderDetail(ctx, orderID)
}

func (r *MySQLRepository) CancelOrderTx(ctx context.Context, siteCode string, userID, orderID idgen.ID, reason, actor string, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, error) {
	if reason == "" {
		reason = "PLAYER_CANCELLED"
	}
	return r.cancelOrRejectOrderTx(ctx, orderID, userID, siteCode, nil, OrderCancelled, reason, actor, newID, nowUTC)
}

func (r *MySQLRepository) AdminRejectOrderTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, reason string, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, error) {
	if reason == "" {
		reason = "ADMIN_REJECTED"
	}
	return r.cancelOrRejectOrderTx(ctx, orderID, 0, "", &op, OrderRejected, reason, op.ActorTag(), newID, nowUTC)
}

func (r *MySQLRepository) AdminHoldOrderTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, reason string, nowUTC time.Time) (BuybackOrder, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return BuybackOrder{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// [T0-1 Layer 2] Lock br_buyback_orders
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return BuybackOrder{}, ErrOrderNotFound
	}
	if !op.CanAccessSite(order.SiteCode) {
		return BuybackOrder{}, adminauth.ErrSiteForbidden
	}
	if order.FirstDispatchedAt != nil {
		return BuybackOrder{}, ErrOrderIrreversible
	}
	if order.Status != OrderPendingApproval && order.Status != OrderPending2ndSign {
		return BuybackOrder{}, ErrInvalidOrderTransition
	}
	// P2-1 fix: Void any prior pending 1st signature so the order can be cleanly re-signed 2/2 after hold review.
	if order.ApprovalID != nil {
		if _, err := tx.ExecContext(ctx, `
			UPDATE sys_maker_checker_approvals
			SET status = 'REJECTED', update_by = ?, updated_at = ?
			WHERE id = ? AND status IN ('PENDING_CHECKER','APPROVED')`, op.ActorTag(), nowUTC, *order.ApprovalID); err != nil {
			return BuybackOrder{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_buyback_orders
		SET status = 'ON_HOLD', decision_reason = ?, approval_id = NULL, first_approved_by = NULL, first_approved_at = NULL,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`,
		reason, op.ActorTag(), nowUTC, orderID); err != nil {
		return BuybackOrder{}, err
	}
	if err := tx.Commit(); err != nil {
		return BuybackOrder{}, err
	}
	return r.GetOrderDetail(ctx, orderID)
}

func checkKillSwitchTx(ctx context.Context, tx *sql.Tx, siteCode string) error {
	var ksTripped int
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(is_tripped), 0) FROM sys_kill_switches
		WHERE site_code IN ('GLOBAL', ?) AND switch_key IN ('GLOBAL_WRITE', 'CASH_BUYBACK') AND is_delete = 0`,
		siteCode).Scan(&ksTripped); err != nil {
		return err
	}
	if ksTripped == 1 {
		return ErrKillSwitchTripped
	}
	return nil
}

// AdminApproveOrFirstSignTx approves a 1/1 order straight to CASHOUT_SETTLING,
// OR records the maker's first signature in sys_maker_checker_approvals for a 2/2 (or ON_HOLD escalated) order.
// Strictly obeys T0-1 (Layer 1 bd_users -> Layer 2 order/legs -> Layer 5 solvency/approval) and checks kill-switch/freeze/reconcile_only (P1-3).
func (r *MySQLRepository) AdminApproveOrFirstSignTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, allowDevDual bool, newID func() (idgen.ID, error), nowUTC time.Time) (BuybackOrder, bool, error) {
	var preUserID idgen.ID
	var preSite string
	if err := r.db.QueryRowContext(ctx, `SELECT user_id, site_code FROM br_buyback_orders WHERE id = ? AND is_delete = 0 LIMIT 1`, orderID).Scan(&preUserID, &preSite); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return BuybackOrder{}, false, ErrOrderNotFound
		}
		return BuybackOrder{}, false, err
	}
	if !op.CanAccessSite(preSite) {
		return BuybackOrder{}, false, adminauth.ErrSiteForbidden
	}

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return BuybackOrder{}, false, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := checkKillSwitchTx(ctx, tx, preSite); err != nil {
		return BuybackOrder{}, false, err
	}
	// [T0-1 Layer 1] Lock bd_users(id) & check freeze
	var isFrozen int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, preUserID).Scan(&isFrozen); err != nil {
		return BuybackOrder{}, false, err
	}
	if isFrozen == 1 {
		return BuybackOrder{}, false, ErrAccountFrozen
	}

	// [T0-1 Layer 2] Lock br_buyback_orders -> br_payout_legs
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return BuybackOrder{}, false, ErrOrderNotFound
	}
	legRows, err := tx.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, orderID)
	if err != nil {
		return BuybackOrder{}, false, err
	}
	var legs []PayoutLeg
	for legRows.Next() {
		l, err := scanPayoutLeg(legRows)
		if err != nil {
			_ = legRows.Close()
			return BuybackOrder{}, false, err
		}
		legs = append(legs, l)
	}
	_ = legRows.Close()

	// [T0-1 Layer 5] Check reconcile_only on br_treasury_solvency
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, order.SiteCode, op.ActorTag(), nowUTC)
	if err != nil {
		return BuybackOrder{}, false, err
	}
	if siteSolv.ReconcileOnly {
		return BuybackOrder{}, false, ErrReconcileOnlyFreeze
	}

	// 1/1 single approval path
	if order.ApprovalTier == TierSingle1Of1 && order.Status == OrderPendingApproval {
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_buyback_orders
			SET status = 'CASHOUT_SETTLING', first_approved_by = ?, first_approved_at = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE id = ?`, op.ID, nowUTC, op.ActorTag(), nowUTC, orderID); err != nil {
			return BuybackOrder{}, false, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_payout_legs SET status = 'READY_DISPATCH', version = version + 1, update_by = ?, updated_at = ?
			WHERE order_id = ? AND status = 'PENDING_APPROVAL'`, op.ActorTag(), nowUTC, orderID); err != nil {
			return BuybackOrder{}, false, err
		}
		if err := tx.Commit(); err != nil {
			return BuybackOrder{}, false, err
		}
		out, err := r.GetOrderDetail(ctx, orderID)
		return out, true, err
	}

	// 2/2 first signature path (for DUAL_2_OF_2 or ON_HOLD orders)
	if order.Status != OrderPending2ndSign && order.Status != OrderOnHold {
		return BuybackOrder{}, false, ErrInvalidOrderTransition
	}
	if order.FirstApprovedBy != nil && *order.FirstApprovedBy != 0 {
		return BuybackOrder{}, false, ErrInvalidOrderTransition
	}
	if !allowDevDual {
		return BuybackOrder{}, false, fmt.Errorf("%w: hardware WebAuthn 2/2 co-sign required in production", ErrInvalidOrderTransition)
	}

	target := BuildOrderCoSignTarget(order, legs)
	_, digestHex, err := killswitch.ComputeTargetDigest(target)
	if err != nil {
		return BuybackOrder{}, false, err
	}
	aprID, err := newID()
	if err != nil {
		return BuybackOrder{}, false, err
	}
	aprNo := fmt.Sprintf("APR-%s-%s", nowUTC.Format("20060102"), aprID.String())
	expiresAt := nowUTC.Add(24 * time.Hour)
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO sys_maker_checker_approvals (
			id, approval_no, site_code, action_type, target_order_id, amount_minor, currency,
			dest_hash, target_digest, auth_mode, maker_operator_id, maker_signed_at,
			status, expires_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DEV_DUAL_OPERATOR', ?, ?, 'PENDING_CHECKER', ?, 0, ?, ?, ?, ?)`,
		aprID, aprNo, target.SiteCode, target.ActionType, target.OrderID, target.AmountMinor, target.Currency,
		target.DestHash, digestHex, op.ID, nowUTC, expiresAt,
		op.ActorTag(), op.ActorTag(), nowUTC, nowUTC,
	); err != nil {
		return BuybackOrder{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_buyback_orders
		SET status = 'PENDING_2ND_SIGN', approval_tier = 'DUAL_2_OF_2', approval_id = ?,
		    first_approved_by = ?, first_approved_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, aprID, op.ID, nowUTC, op.ActorTag(), nowUTC, orderID); err != nil {
		return BuybackOrder{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return BuybackOrder{}, false, err
	}
	out, err := r.GetOrderDetail(ctx, orderID)
	return out, false, err
}

// AdminSecondSignTx verifies distinct checker != maker, kill-switch/freeze/reconcile_only, immutable target_digest,
// consumes approval, and releases legs for dispatch (strictly T0-1 Layer 1 -> Layer 2 -> Layer 5).
func (r *MySQLRepository) AdminSecondSignTx(ctx context.Context, op adminauth.Operator, orderID idgen.ID, allowDevDual bool, nowUTC time.Time) (BuybackOrder, error) {
	if !allowDevDual {
		return BuybackOrder{}, fmt.Errorf("%w: hardware WebAuthn 2/2 co-sign required in production", ErrInvalidOrderTransition)
	}
	var preUserID idgen.ID
	var preSite string
	if err := r.db.QueryRowContext(ctx, `SELECT user_id, site_code FROM br_buyback_orders WHERE id = ? AND is_delete = 0 LIMIT 1`, orderID).Scan(&preUserID, &preSite); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return BuybackOrder{}, ErrOrderNotFound
		}
		return BuybackOrder{}, err
	}
	if !op.CanAccessSite(preSite) {
		return BuybackOrder{}, adminauth.ErrSiteForbidden
	}

	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	if err != nil {
		return BuybackOrder{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if err := checkKillSwitchTx(ctx, tx, preSite); err != nil {
		return BuybackOrder{}, err
	}
	// [T0-1 Layer 1] Lock bd_users(id) & check freeze
	var isFrozen int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, preUserID).Scan(&isFrozen); err != nil {
		return BuybackOrder{}, err
	}
	if isFrozen == 1 {
		return BuybackOrder{}, ErrAccountFrozen
	}

	// [T0-1 Layer 2] Lock br_buyback_orders -> br_payout_legs
	order, err := scanBuybackOrder(tx.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 FOR UPDATE`, orderID))
	if err != nil {
		return BuybackOrder{}, ErrOrderNotFound
	}
	if order.Status != OrderPending2ndSign || order.ApprovalID == nil || order.FirstApprovedBy == nil {
		return BuybackOrder{}, ErrInvalidOrderTransition
	}
	if *order.FirstApprovedBy == op.ID {
		return BuybackOrder{}, ErrDistinctCoSignerRequired
	}
	legRows, err := tx.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC FOR UPDATE`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	var legs []PayoutLeg
	for legRows.Next() {
		l, err := scanPayoutLeg(legRows)
		if err != nil {
			_ = legRows.Close()
			return BuybackOrder{}, err
		}
		legs = append(legs, l)
	}
	_ = legRows.Close()

	// [T0-1 Layer 5.1] Lock br_treasury_solvency(site_code) -> check reconcile_only
	siteSolv, err := lockOrInitSolvencyTx(ctx, tx, order.SiteCode, op.ActorTag(), nowUTC)
	if err != nil {
		return BuybackOrder{}, err
	}
	if siteSolv.ReconcileOnly {
		return BuybackOrder{}, ErrReconcileOnlyFreeze
	}

	// [T0-1 Layer 5.3] Lock sys_maker_checker_approvals(id)
	var makerID idgen.ID
	var storedDigest, aprStatus string
	var expiresAt time.Time
	if err := tx.QueryRowContext(ctx, `
		SELECT maker_operator_id, target_digest, status, expires_at
		FROM sys_maker_checker_approvals WHERE id = ? AND is_delete = 0 FOR UPDATE`, *order.ApprovalID).Scan(
		&makerID, &storedDigest, &aprStatus, &expiresAt); err != nil {
		return BuybackOrder{}, ErrInvalidOrderTransition
	}
	if makerID == op.ID {
		return BuybackOrder{}, ErrDistinctCoSignerRequired
	}
	if aprStatus != "PENDING_CHECKER" || nowUTC.After(expiresAt.UTC()) {
		return BuybackOrder{}, ErrInvalidOrderTransition
	}
	target := BuildOrderCoSignTarget(order, legs)
	_, curDigest, err := killswitch.ComputeTargetDigest(target)
	if err != nil || curDigest != storedDigest {
		return BuybackOrder{}, ErrQuoteStale
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE sys_maker_checker_approvals
		SET checker_operator_id = ?, checker_signed_at = ?, status = 'CONSUMED', consumed_at = ?, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'PENDING_CHECKER'`,
		op.ID, nowUTC, nowUTC, op.ActorTag(), nowUTC, *order.ApprovalID); err != nil {
		return BuybackOrder{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_buyback_orders
		SET status = 'CASHOUT_SETTLING', second_approved_by = ?, second_approved_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ?`, op.ID, nowUTC, op.ActorTag(), nowUTC, orderID); err != nil {
		return BuybackOrder{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_payout_legs SET status = 'READY_DISPATCH', version = version + 1, update_by = ?, updated_at = ?
		WHERE order_id = ? AND status = 'PENDING_APPROVAL'`, op.ActorTag(), nowUTC, orderID); err != nil {
		return BuybackOrder{}, err
	}
	if err := tx.Commit(); err != nil {
		return BuybackOrder{}, err
	}
	return r.GetOrderDetail(ctx, orderID)
}

const buybackOrderSelectCols = `
	id, order_no, site_code, user_id, quote_id, fx_rate_snapshot_id, policy_version,
	currency, item_count, gross_minor, gross_micro_usd, total_fee_minor, total_net_minor,
	leg_count, approval_tier, risk_flags_json, status, approval_id,
	first_approved_by, first_approved_at, second_approved_by, second_approved_at,
	decision_reason, first_dispatched_at, completed_at, version, created_at, updated_at`

func scanBuybackOrder(row interface{ Scan(...any) error }) (BuybackOrder, error) {
	var o BuybackOrder
	var tierStr, statusStr string
	var flagsRaw []byte
	var quoteID, approvalID, firstOp, secondOp sql.NullInt64
	var firstAt, secondAt, firstDisp, compAt sql.NullTime
	err := row.Scan(
		&o.ID, &o.OrderNo, &o.SiteCode, &o.UserID, &quoteID, &o.FXRateSnapshotID, &o.PolicyVersion,
		&o.Currency, &o.ItemCount, &o.GrossMinor, &o.GrossMicroUSD, &o.TotalFeeMinor, &o.TotalNetMinor,
		&o.LegCount, &tierStr, &flagsRaw, &statusStr, &approvalID,
		&firstOp, &firstAt, &secondOp, &secondAt,
		&o.DecisionReason, &firstDisp, &compAt, &o.Version, &o.CreatedAt, &o.UpdatedAt,
	)
	if err != nil {
		return BuybackOrder{}, err
	}
	o.ApprovalTier = ApprovalTier(tierStr)
	o.Status = OrderStatus(statusStr)
	o.RiskFlags = parseRiskFlags(flagsRaw)
	if quoteID.Valid {
		v := idgen.ID(quoteID.Int64)
		o.QuoteID = &v
	}
	if approvalID.Valid {
		v := idgen.ID(approvalID.Int64)
		o.ApprovalID = &v
	}
	if firstOp.Valid {
		v := idgen.ID(firstOp.Int64)
		o.FirstApprovedBy = &v
	}
	if firstAt.Valid {
		t := firstAt.Time.UTC()
		o.FirstApprovedAt = &t
	}
	if secondOp.Valid {
		v := idgen.ID(secondOp.Int64)
		o.SecondApprovedBy = &v
	}
	if secondAt.Valid {
		t := secondAt.Time.UTC()
		o.SecondApprovedAt = &t
	}
	if firstDisp.Valid {
		t := firstDisp.Time.UTC()
		o.FirstDispatchedAt = &t
	}
	if compAt.Valid {
		t := compAt.Time.UTC()
		o.CompletedAt = &t
	}
	o.CreatedAt = o.CreatedAt.UTC()
	o.UpdatedAt = o.UpdatedAt.UTC()
	return o, nil
}

const payoutLegSelectCols = `
	id, leg_no, order_id, site_code, user_id, leg_seq, rail, principal_rail,
	watermark_reserve_minor, watermark_reserve_micro_usd,
	payout_account_id, channel_code, network, masked_label, dest_hmac, provider_token_ref,
	gross_minor, gross_micro_usd, fee_minor, net_minor, wire_currency, wire_amount_minor,
	status, attempt_count, latest_attempt_id,
	pending_new_account_id, pending_new_fee_minor, pending_new_net_minor,
	pending_new_wire_currency, pending_new_wire_amount, pending_change_digest,
	pending_user_confirmed_at, pending_change_approval_id, settled_at, last_failure_reason, version`

func scanPayoutLeg(row interface{ Scan(...any) error }) (PayoutLeg, error) {
	var l PayoutLeg
	var railStr, pRailStr, statusStr string
	var netStr, pWireCur, pDigest sql.NullString
	var latestAtt, pAccID, pFee, pNet, pWireAmt, pAprID sql.NullInt64
	var pConfAt, settledAt sql.NullTime
	err := row.Scan(
		&l.ID, &l.LegNo, &l.OrderID, &l.SiteCode, &l.UserID, &l.LegSeq, &railStr, &pRailStr,
		&l.WatermarkReserveMinor, &l.WatermarkReserveMicroUSD,
		&l.PayoutAccountID, &l.ChannelCode, &netStr, &l.MaskedLabel, &l.DestHMAC, &l.ProviderTokenRef,
		&l.GrossMinor, &l.GrossMicroUSD, &l.FeeMinor, &l.NetMinor, &l.WireCurrency, &l.WireAmountMinor,
		&statusStr, &l.AttemptCount, &latestAtt,
		&pAccID, &pFee, &pNet, &pWireCur, &pWireAmt, &pDigest,
		&pConfAt, &pAprID, &settledAt, &l.LastFailureReason, &l.Version,
	)
	if err != nil {
		return PayoutLeg{}, err
	}
	l.Rail = ledger.Rail(railStr)
	l.PrincipalRail = PrincipalRail(pRailStr)
	l.Status = LegStatus(statusStr)
	if netStr.Valid {
		l.Network = netStr.String
	}
	if latestAtt.Valid {
		v := idgen.ID(latestAtt.Int64)
		l.LatestAttemptID = &v
	}
	if pAccID.Valid {
		v := idgen.ID(pAccID.Int64)
		l.PendingNewAccountID = &v
	}
	if pFee.Valid {
		v := pFee.Int64
		l.PendingNewFeeMinor = &v
	}
	if pNet.Valid {
		v := pNet.Int64
		l.PendingNewNetMinor = &v
	}
	if pWireCur.Valid {
		l.PendingNewWireCurrency = pWireCur.String
	}
	if pWireAmt.Valid {
		v := pWireAmt.Int64
		l.PendingNewWireAmount = &v
	}
	if pDigest.Valid {
		l.PendingChangeDigest = pDigest.String
	}
	if pConfAt.Valid {
		t := pConfAt.Time.UTC()
		l.PendingUserConfirmedAt = &t
	}
	if pAprID.Valid {
		v := idgen.ID(pAprID.Int64)
		l.PendingChangeApprovalID = &v
	}
	if settledAt.Valid {
		t := settledAt.Time.UTC()
		l.SettledAt = &t
	}
	return l, nil
}

func (r *MySQLRepository) GetOrderDetail(ctx context.Context, orderID idgen.ID) (BuybackOrder, error) {
	o, err := scanBuybackOrder(r.db.QueryRowContext(ctx, `SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders WHERE id = ? AND is_delete = 0 LIMIT 1`, orderID))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return BuybackOrder{}, ErrOrderNotFound
		}
		return BuybackOrder{}, err
	}
	_ = r.db.QueryRowContext(ctx, `SELECT public_uid FROM bd_users WHERE id = ? LIMIT 1`, o.UserID).Scan(&o.UserPublicUID)

	// Items
	iRows, err := r.db.QueryContext(ctx, `
		SELECT id, order_id, vault_item_id, vault_item_no, sku_code, sku_name, front_image_url,
		       tier_code, currency, frozen_fmv_minor, cashout_gross_minor, cashout_gross_micro_usd, is_active, created_at
		FROM br_buyback_order_items WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	for iRows.Next() {
		var it BuybackOrderItem
		var activeInt uint8
		if err := iRows.Scan(&it.ID, &it.OrderID, &it.VaultItemID, &it.VaultItemNo, &it.SKUCode, &it.SKUName, &it.FrontImageURL,
			&it.TierCode, &it.Currency, &it.FrozenFMVMinor, &it.CashoutGrossMinor, &it.CashoutGrossMicroUSD, &activeInt, &it.CreatedAt); err != nil {
			_ = iRows.Close()
			return BuybackOrder{}, err
		}
		it.IsActive = activeInt == 1
		it.CreatedAt = it.CreatedAt.UTC()
		o.Items = append(o.Items, it)
	}
	_ = iRows.Close()

	// Legs
	lRows, err := r.db.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id = ? AND is_delete = 0 ORDER BY leg_seq ASC`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	legIdx := make(map[idgen.ID]int, 2)
	for lRows.Next() {
		l, err := scanPayoutLeg(lRows)
		if err != nil {
			_ = lRows.Close()
			return BuybackOrder{}, err
		}
		legIdx[l.ID] = len(o.Legs)
		o.Legs = append(o.Legs, l)
	}
	_ = lRows.Close()

	// Attempts
	aRows, err := r.db.QueryContext(ctx, `
		SELECT id, leg_id, order_id, site_code, attempt_seq, provider_code, provider_request_no, provider_tx_id,
		       rail, channel_code, network, dest_hmac, wire_currency, wire_amount_minor, status,
		       failure_code, failure_reason, dispatched_at, finalized_at, created_at
		FROM br_payout_attempts WHERE order_id = ? AND is_delete = 0 ORDER BY id ASC`, orderID)
	if err != nil {
		return BuybackOrder{}, err
	}
	for aRows.Next() {
		var a PayoutAttempt
		var railStr, stStr string
		var txID, netStr sql.NullString
		var dispAt, finAt sql.NullTime
		if err := aRows.Scan(&a.ID, &a.LegID, &a.OrderID, &a.SiteCode, &a.AttemptSeq, &a.ProviderCode, &a.ProviderRequestNo, &txID,
			&railStr, &a.ChannelCode, &netStr, &a.DestHMAC, &a.WireCurrency, &a.WireAmountMinor, &stStr,
			&a.FailureCode, &a.FailureReason, &dispAt, &finAt, &a.CreatedAt); err != nil {
			_ = aRows.Close()
			return BuybackOrder{}, err
		}
		a.Rail = ledger.Rail(railStr)
		a.Status = AttemptStatus(stStr)
		if txID.Valid {
			a.ProviderTxID = txID.String
		}
		if netStr.Valid {
			a.Network = netStr.String
		}
		if dispAt.Valid {
			t := dispAt.Time.UTC()
			a.DispatchedAt = &t
		}
		if finAt.Valid {
			t := finAt.Time.UTC()
			a.FinalizedAt = &t
		}
		a.CreatedAt = a.CreatedAt.UTC()
		if idx, ok := legIdx[a.LegID]; ok {
			o.Legs[idx].Attempts = append(o.Legs[idx].Attempts, a)
		}
	}
	_ = aRows.Close()
	return o, nil
}

func (r *MySQLRepository) ListPlayerOrdersCursor(ctx context.Context, siteCode string, userID, cursorID idgen.ID, limit int) ([]BuybackOrder, idgen.ID, bool, error) {
	var rows *sql.Rows
	var err error
	if cursorID > 0 {
		rows, err = r.db.QueryContext(ctx, `
			SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders
			WHERE site_code = ? AND user_id = ? AND is_delete = 0 AND id < ?
			ORDER BY id DESC LIMIT ?`, siteCode, userID, cursorID, limit+1)
	} else {
		rows, err = r.db.QueryContext(ctx, `
			SELECT `+buybackOrderSelectCols+` FROM br_buyback_orders
			WHERE site_code = ? AND user_id = ? AND is_delete = 0
			ORDER BY id DESC LIMIT ?`, siteCode, userID, limit+1)
	}
	if err != nil {
		return nil, 0, false, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]BuybackOrder, 0, limit)
	hasMore := false
	for rows.Next() {
		o, err := scanBuybackOrder(rows)
		if err != nil {
			return nil, 0, false, err
		}
		if len(out) >= limit {
			hasMore = true
			continue
		}
		out = append(out, o)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, false, err
	}
	if err := r.attachLegsBatch(ctx, out); err != nil {
		return nil, 0, false, err
	}
	var nextCursor idgen.ID
	if hasMore && len(out) > 0 {
		nextCursor = out[len(out)-1].ID
	}
	return out, nextCursor, hasMore, nil
}

func (r *MySQLRepository) ListAdminQueueCursor(ctx context.Context, siteCode, statusFilter string, cursorID idgen.ID, limit int) ([]BuybackOrder, idgen.ID, bool, error) {
	where := []string{"is_delete = 0"}
	args := make([]any, 0, 5)
	if siteCode != "" {
		where = append(where, "site_code = ?")
		args = append(args, siteCode)
	}
	if statusFilter != "" && statusFilter != "ALL" {
		where = append(where, "status = ?")
		args = append(args, statusFilter)
	}
	if cursorID > 0 {
		where = append(where, "id < ?")
		args = append(args, cursorID)
	}
	args = append(args, limit+1)
	q := `SELECT ` + buybackOrderSelectCols + ` FROM br_buyback_orders WHERE ` + strings.Join(where, " AND ") + ` ORDER BY id DESC LIMIT ?`
	rows, err := r.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, 0, false, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]BuybackOrder, 0, limit)
	hasMore := false
	for rows.Next() {
		o, err := scanBuybackOrder(rows)
		if err != nil {
			return nil, 0, false, err
		}
		if len(out) >= limit {
			hasMore = true
			continue
		}
		out = append(out, o)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, false, err
	}
	if len(out) > 0 {
		// Batch resolve user public_uid (zero PII) & legs
		uSet := make(map[idgen.ID]bool, len(out))
		uArgs := make([]any, 0, len(out))
		uPh := make([]string, 0, len(out))
		for _, o := range out {
			if !uSet[o.UserID] {
				uSet[o.UserID] = true
				uArgs = append(uArgs, o.UserID)
				uPh = append(uPh, "?")
			}
		}
		uMap := make(map[idgen.ID]string, len(uSet))
		if uRows, err := r.db.QueryContext(ctx, `SELECT id, public_uid FROM bd_users WHERE id IN (`+strings.Join(uPh, ",")+`)`, uArgs...); err == nil {
			for uRows.Next() {
				var uid idgen.ID
				var pub string
				if err := uRows.Scan(&uid, &pub); err == nil {
					uMap[uid] = pub
				}
			}
			_ = uRows.Close()
		}
		for i := range out {
			out[i].UserPublicUID = uMap[out[i].UserID]
		}
		if err := r.attachLegsBatch(ctx, out); err != nil {
			return nil, 0, false, err
		}
	}
	var nextCursor idgen.ID
	if hasMore && len(out) > 0 {
		nextCursor = out[len(out)-1].ID
	}
	return out, nextCursor, hasMore, nil
}

func (r *MySQLRepository) attachLegsBatch(ctx context.Context, orders []BuybackOrder) error {
	if len(orders) == 0 {
		return nil
	}
	idxByID := make(map[idgen.ID]int, len(orders))
	ph := make([]string, len(orders))
	args := make([]any, len(orders))
	for i, o := range orders {
		idxByID[o.ID] = i
		ph[i] = "?"
		args[i] = o.ID
	}
	rows, err := r.db.QueryContext(ctx, `SELECT `+payoutLegSelectCols+` FROM br_payout_legs WHERE order_id IN (`+strings.Join(ph, ",")+`) AND is_delete = 0 ORDER BY order_id ASC, leg_seq ASC`, args...)
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		l, err := scanPayoutLeg(rows)
		if err != nil {
			return err
		}
		if idx, ok := idxByID[l.OrderID]; ok {
			orders[idx].Legs = append(orders[idx].Legs, l)
		}
	}
	return rows.Err()
}

func (r *MySQLRepository) GetUserRiskDossierByPublicUID(ctx context.Context, publicUID string, nowUTC time.Time) (UserRiskDossier, error) {
	var d UserRiskDossier
	var frozenInt, firstDepInt int
	err := r.db.QueryRowContext(ctx, `
		SELECT id, public_uid, site_code, home_currency, account_mode, is_frozen,
		       first_deposit_completed, active_primary_rail, first_deposit_rail, created_at
		FROM bd_users WHERE public_uid = ? AND is_delete = 0 LIMIT 1`, publicUID).Scan(
		&d.UserID, &d.PublicUID, &d.SiteCode, &d.HomeCurrency, &d.AccountMode, &frozenInt,
		&firstDepInt, &d.ActivePrimaryRail, &d.FirstDepositRail, &d.CreatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return UserRiskDossier{}, ErrAccountNotFound
		}
		return UserRiskDossier{}, err
	}
	d.IsFrozen = frozenInt == 1
	d.FirstDepositCompleted = firstDepInt == 1
	d.CreatedAt = d.CreatedAt.UTC()

	// Watermarks
	wmRows, err := r.db.QueryContext(ctx, `
		SELECT rail, cooling_minor, settled_remaining_minor, settled_remaining_micro_usd,
		       inflight_reserved_minor, inflight_reserved_micro_usd, chargeback_deficit_minor
		FROM br_user_rail_net_deposits WHERE user_id = ? AND is_delete = 0`, d.UserID)
	if err == nil {
		for wmRows.Next() {
			var rStr string
			var w RailWatermarkDTO
			if err := wmRows.Scan(&rStr, &w.CoolingMinor, &w.SettledRemainingMinor, &w.SettledRemainingMicroUSD,
				&w.InflightReservedMinor, &w.InflightReservedMicroUSD, &w.ChargebackDeficitMinor); err == nil {
				if ledger.Rail(rStr) == ledger.RailFiat {
					d.FiatWatermark = w
				} else if ledger.Rail(rStr) == ledger.RailCryptoUSDT {
					d.USDTWatermark = w
				}
			}
		}
		_ = wmRows.Close()
	}

	since24h := nowUTC.Add(-24 * time.Hour)
	_ = r.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(gross_micro_usd), 0) FROM br_payout_velocity_events WHERE lock_scope = 'USER' AND subject_key = ? AND status = 'ACTIVE' AND occurred_at >= ? AND is_delete = 0`, d.UserID.String(), since24h).Scan(&d.User24hCashoutMicro)
	_ = r.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(credit_amount_minor), 0) FROM br_payment_attempts WHERE user_id = ? AND purpose = 'TOPUP' AND status = 'SETTLED' AND is_delete = 0`, d.UserID).Scan(&d.TotalTopupMinor)
	_ = r.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_pack_draw_orders WHERE user_id = ? AND is_delete = 0`, d.UserID).Scan(&d.TotalDrawCount)
	_ = r.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(total_credit_minor), 0) FROM br_sellback_orders WHERE user_id = ? AND is_delete = 0`, d.UserID).Scan(&d.TotalSellbackMinor)
	_ = r.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(gross_minor), 0) FROM br_buyback_orders WHERE user_id = ? AND status NOT IN ('REJECTED','CANCELLED') AND is_delete = 0`, d.UserID).Scan(&d.TotalCashoutMinor)
	_ = r.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_vault_items WHERE owner_user_id = ? AND status = 'KEPT' AND is_delete = 0`, d.UserID).Scan(&d.ActiveVaultItemCount)
	accs, _ := r.ListActivePayoutAccounts(ctx, d.SiteCode, d.UserID)
	d.PayoutAccounts = accs
	return d, nil
}

func parseCursorQuery(raw string) (idgen.ID, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return 0, nil
	}
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, ErrInvalidInput
	}
	return idgen.ID(v), nil
}

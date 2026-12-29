package draw

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"luckplay-core-server/internal/platform/deadline"
	"math"
	"math/big"
	"sort"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/packstudio"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	deadlineGen *idgen.Generator
	db          *sql.DB
}

func NewMySQLRepository(db *sql.DB) *MySQLRepository {
	return &MySQLRepository{db: db}
}

func (r *MySQLRepository) beginRC(ctx context.Context) (*sql.Tx, error) {
	// P1-1: READ COMMITTED eliminates InnoDB REPEATABLE READ gap-lock deadlocks when concurrent new users initialize rows.
	return r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
}

func isIdemDupErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062 && strings.Contains(me.Message, "uq_draw_order_user_idem")
}

func checkedAddInt64(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, errors.New("draw: int64 arithmetic overflow")
	}
	return a + b, nil
}

// maskPublicUID masks player public_uid (e.g. LP42***NPP) for br_public_pull_feed with zero PII.
func maskPublicUID(publicUID string) string {
	s := strings.TrimSpace(publicUID)
	r := []rune(s)
	n := len(r)
	if n == 0 {
		return "LP***"
	}
	if n <= 4 {
		return string(r[:1]) + "***"
	}
	if n <= 7 {
		return string(r[:2]) + "***" + string(r[n-2:])
	}
	return string(r[:4]) + "***" + string(r[n-3:])
}

const seedSelectCols = `
	id, user_id, site_code, server_seed_cipher, server_seed_hash, server_seed_plain,
	client_seed, next_nonce, status, revealed_at, version, created_at, updated_at`

func scanSeed(row interface{ Scan(...any) error }) (FairnessSeed, error) {
	var s FairnessSeed
	var plain sql.NullString
	var status string
	var revealedAt sql.NullTime
	err := row.Scan(
		&s.ID, &s.UserID, &s.SiteCode, &s.ServerSeedCipher, &s.ServerSeedHash, &plain,
		&s.ClientSeed, &s.NextNonce, &status, &revealedAt, &s.Version, &s.CreatedAt, &s.UpdatedAt,
	)
	if err != nil {
		return FairnessSeed{}, err
	}
	s.Status = SeedStatus(status)
	if plain.Valid {
		s.ServerSeedPlain = plain.String
	}
	if revealedAt.Valid {
		t := revealedAt.Time.UTC()
		s.RevealedAt = &t
	}
	s.CreatedAt = s.CreatedAt.UTC()
	s.UpdatedAt = s.UpdatedAt.UTC()
	return s, nil
}

const orderSelectCols = `
	id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name,
	pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity,
	currency, unit_price_minor, total_price_minor, total_price_micro_usd, fx_rate_snapshot_id,
	paid_debit_minor, paid_debit_micro_usd, free_debit_minor, free_debit_micro_usd,
	free_locked_debit_minor, free_locked_debit_micro_usd, fresh_paid_used_minor,
	granted_lineage, server_seed_hash, client_seed, nonce_start, algo_id, idempotency_key, created_at`

func scanDrawOrder(row interface{ Scan(...any) error }) (DrawOrder, error) {
	var o DrawOrder
	var fxID sql.NullInt64
	var lineage string
	err := row.Scan(
		&o.ID, &o.OrderNo, &o.SiteCode, &o.UserID, &o.PackID, &o.PackCode, &o.PackDisplayName,
		&o.PoolVersionID, &o.PoolVersionNo, &o.PoolHash, &o.FairnessSeedID, &o.Quantity,
		&o.Currency, &o.UnitPriceMinor, &o.TotalPriceMinor, &o.TotalPriceMicroUSD, &fxID,
		&o.PaidDebitMinor, &o.PaidDebitMicroUSD, &o.FreeDebitMinor, &o.FreeDebitMicroUSD,
		&o.FreeLockedDebitMinor, &o.FreeLockedDebitMicroUSD, &o.FreshPaidUsedMinor,
		&lineage, &o.ServerSeedHash, &o.ClientSeed, &o.NonceStart, &o.AlgoID, &o.IdempotencyKey, &o.CreatedAt,
	)
	if err != nil {
		return DrawOrder{}, err
	}
	if fxID.Valid && fxID.Int64 > 0 {
		v := idgen.ID(fxID.Int64)
		o.FXRateSnapshotID = &v
	}
	o.GrantedLineage = ledger.OriginLineage(lineage)
	o.CreatedAt = o.CreatedAt.UTC()
	return o, nil
}

func (r *MySQLRepository) GetOrInitActiveAndHistorySeeds(
	ctx context.Context,
	userID idgen.ID,
	siteCode, actor string,
	newSeedID idgen.ID,
	cipher []byte,
	hash, defaultClientSeed string,
	nowUTC time.Time,
) (FairnessSeed, []FairnessSeed, error) {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return FairnessSeed{}, nil, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 1: lock bd_users(id) -> bd_user_fairness_seeds(id)
	var isFrozen int
	var userSite string
	if err := tx.QueryRowContext(ctx, `SELECT site_code, is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&userSite, &isFrozen); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return FairnessSeed{}, nil, ErrAccountFrozen
		}
		return FairnessSeed{}, nil, err
	}
	if isFrozen == 1 {
		return FairnessSeed{}, nil, ErrAccountFrozen
	}
	if siteCode == "" {
		siteCode = userSite
	}

	active, err := scanSeed(tx.QueryRowContext(ctx, `
		SELECT `+seedSelectCols+` FROM bd_user_fairness_seeds
		WHERE user_id = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, userID))
	if errors.Is(err, sql.ErrNoRows) {
		_, err = tx.ExecContext(ctx, `
			INSERT INTO bd_user_fairness_seeds (
				id, user_id, site_code, server_seed_cipher, server_seed_hash, server_seed_plain,
				client_seed, next_nonce, status, revealed_at, version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 'ACTIVE', NULL, 1, 0, ?, ?, ?, ?)`,
			newSeedID, userID, siteCode, cipher, hash, defaultClientSeed, actor, actor, nowUTC.UTC(), nowUTC.UTC(),
		)
		if err != nil {
			return FairnessSeed{}, nil, err
		}
		active = FairnessSeed{
			ID:               newSeedID,
			UserID:           userID,
			SiteCode:         siteCode,
			ServerSeedCipher: cipher,
			ServerSeedHash:   hash,
			ClientSeed:       defaultClientSeed,
			NextNonce:        0,
			Status:           SeedStatusActive,
			Version:          1,
			CreatedAt:        nowUTC.UTC(),
			UpdatedAt:        nowUTC.UTC(),
		}
	} else if err != nil {
		return FairnessSeed{}, nil, err
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT `+seedSelectCols+` FROM bd_user_fairness_seeds
		WHERE user_id = ? AND status = 'REVEALED' AND is_delete = 0
		ORDER BY id DESC LIMIT ?`, userID, MaxSeedHistoryLen)
	if err != nil {
		return FairnessSeed{}, nil, err
	}
	defer func() { _ = rows.Close() }()
	history := make([]FairnessSeed, 0)
	for rows.Next() {
		s, err := scanSeed(rows)
		if err != nil {
			return FairnessSeed{}, nil, err
		}
		history = append(history, s)
	}
	if err := rows.Err(); err != nil {
		return FairnessSeed{}, nil, err
	}
	if err := tx.Commit(); err != nil {
		return FairnessSeed{}, nil, err
	}
	return active, history, nil
}

func (r *MySQLRepository) UpdateClientSeed(ctx context.Context, userID idgen.ID, clientSeed, actor string, nowUTC time.Time) (FairnessSeed, error) {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return FairnessSeed{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 1: bd_users -> bd_user_fairness_seeds
	var isFrozen int
	if err := tx.QueryRowContext(ctx, `SELECT is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&isFrozen); err != nil {
		return FairnessSeed{}, err
	}
	if isFrozen == 1 {
		return FairnessSeed{}, ErrAccountFrozen
	}
	active, err := scanSeed(tx.QueryRowContext(ctx, `
		SELECT `+seedSelectCols+` FROM bd_user_fairness_seeds
		WHERE user_id = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, userID))
	if err != nil {
		return FairnessSeed{}, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_fairness_seeds
		SET client_seed = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'ACTIVE' AND is_delete = 0`,
		clientSeed, actor, nowUTC.UTC(), active.ID,
	); err != nil {
		return FairnessSeed{}, err
	}
	active.ClientSeed = clientSeed
	active.Version++
	active.UpdatedAt = nowUTC.UTC()
	if err := tx.Commit(); err != nil {
		return FairnessSeed{}, err
	}
	return active, nil
}

func (r *MySQLRepository) RotateSeed(
	ctx context.Context,
	userID idgen.ID,
	siteCode, actor string,
	seedCipher *SeedCipher,
	expectedID, newSeedID idgen.ID,
	newCipher []byte,
	newHash, defaultClientSeed string,
	nowUTC time.Time,
) (FairnessSeed, FairnessSeed, error) {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return FairnessSeed{}, FairnessSeed{}, err
	}
	defer func() { _ = tx.Rollback() }()

	// T0-1 Layer 1: bd_users -> bd_user_fairness_seeds
	var isFrozen int
	var userSite string
	if err := tx.QueryRowContext(ctx, `SELECT site_code, is_frozen FROM bd_users WHERE id = ? AND is_delete = 0 FOR UPDATE`, userID).Scan(&userSite, &isFrozen); err != nil {
		return FairnessSeed{}, FairnessSeed{}, err
	}
	if isFrozen == 1 {
		return FairnessSeed{}, FairnessSeed{}, ErrAccountFrozen
	}
	if siteCode == "" {
		siteCode = userSite
	}

	oldSeed, err := scanSeed(tx.QueryRowContext(ctx, `
		SELECT `+seedSelectCols+` FROM bd_user_fairness_seeds
		WHERE user_id = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, userID))
	if err != nil {
		return FairnessSeed{}, FairnessSeed{}, err
	}

	if expectedID != 0 && oldSeed.ID != expectedID {
		return FairnessSeed{}, FairnessSeed{}, ErrSeedChanged
	}
	plain, err := seedCipher.Decrypt(oldSeed.ServerSeedCipher)
	if err != nil {
		return FairnessSeed{}, FairnessSeed{}, fmt.Errorf("decrypt server seed: %w", err)
	}
	if HashServerSeed(plain) != oldSeed.ServerSeedHash {
		return FairnessSeed{}, FairnessSeed{}, errors.New("draw: decrypted server seed hash mismatch")
	}

	revTime := nowUTC.UTC()
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_fairness_seeds
		SET status = 'REVEALED', server_seed_plain = ?, revealed_at = ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'ACTIVE' AND is_delete = 0`,
		plain, revTime, actor, revTime, oldSeed.ID,
	); err != nil {
		return FairnessSeed{}, FairnessSeed{}, err
	}

	nextClientSeed := oldSeed.ClientSeed
	if strings.TrimSpace(nextClientSeed) == "" {
		nextClientSeed = defaultClientSeed
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO bd_user_fairness_seeds (
			id, user_id, site_code, server_seed_cipher, server_seed_hash, server_seed_plain,
			client_seed, next_nonce, status, revealed_at, version, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 'ACTIVE', NULL, 1, 0, ?, ?, ?, ?)`,
		newSeedID, userID, siteCode, newCipher, newHash, nextClientSeed, actor, actor, revTime, revTime,
	); err != nil {
		return FairnessSeed{}, FairnessSeed{}, err
	}

	if err := tx.Commit(); err != nil {
		return FairnessSeed{}, FairnessSeed{}, err
	}

	oldSeed.Status = SeedStatusRevealed
	oldSeed.ServerSeedPlain = plain
	oldSeed.RevealedAt = &revTime
	oldSeed.Version++
	oldSeed.UpdatedAt = revTime

	newActive := FairnessSeed{
		ID:               newSeedID,
		UserID:           userID,
		SiteCode:         siteCode,
		ServerSeedCipher: newCipher,
		ServerSeedHash:   newHash,
		ClientSeed:       nextClientSeed,
		NextNonce:        0,
		Status:           SeedStatusActive,
		Version:          1,
		CreatedAt:        revTime,
		UpdatedAt:        revTime,
	}
	return oldSeed, newActive, nil
}

func (r *MySQLRepository) FindOrderByIdempotencyKey(ctx context.Context, userID idgen.ID, idempotencyKey string) (StoredDrawBundle, bool, error) {
	return loadOrderByIdemQ(ctx, r.db, userID, idempotencyKey)
}

func loadOrderByIdemQ(ctx context.Context, q vaultdisp.DBTX, userID idgen.ID, idempotencyKey string) (StoredDrawBundle, bool, error) {
	o, err := scanDrawOrder(q.QueryRowContext(ctx, `
		SELECT `+orderSelectCols+` FROM br_pack_draw_orders
		WHERE user_id = ? AND idempotency_key = ? AND is_delete = 0
		LIMIT 1`, userID, idempotencyKey))
	if errors.Is(err, sql.ErrNoRows) {
		return StoredDrawBundle{}, false, nil
	}
	if err != nil {
		return StoredDrawBundle{}, false, err
	}
	items, err := loadVaultItemsByDrawQ(ctx, q, o.ID)
	if err != nil {
		return StoredDrawBundle{}, false, err
	}
	playable, sym, dec, err := loadWalletAndSiteDisplayQ(ctx, q, o.UserID, o.SiteCode)
	if err != nil {
		return StoredDrawBundle{}, false, err
	}
	return StoredDrawBundle{
		Order:       o,
		Items:       items,
		WalletMinor: playable,
		Currency:    o.Currency,
		DisplaySym:  sym,
		DisplayDec:  dec,
		Replayed:    true,
	}, true, nil
}

func loadVaultItemsByDrawQ(ctx context.Context, q vaultdisp.DBTX, drawID idgen.ID) ([]vaultdisp.VaultItem, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
		       sku_code, sku_name, ip_code, sku_type,
		       source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
		       supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
		       status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
		       currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
		       compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
		       item_snapshot_json, disposed_ref, disposed_at, version,
		       create_by, update_by, created_at, updated_at
		FROM br_vault_items
		WHERE source_draw_id = ? AND is_delete = 0
		ORDER BY draw_nonce ASC`, drawID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]vaultdisp.VaultItem, 0, 5)
	for rows.Next() {
		it, err := vaultdisp.ScanVaultItem(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func loadWalletAndSiteDisplayQ(ctx context.Context, q vaultdisp.DBTX, userID idgen.ID, siteCode string) (int64, string, uint8, error) {
	var paid, free, freeLocked int64
	err := q.QueryRowContext(ctx, `
		SELECT paid_balance_minor, free_balance_minor, free_locked_balance_minor
		FROM br_wallet_accounts
		WHERE user_id = ? AND is_delete = 0 LIMIT 1`, userID).Scan(&paid, &free, &freeLocked)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, "", 0, err
	}
	var sym string
	var dec uint8
	if err := q.QueryRowContext(ctx, `
		SELECT display_symbol, display_decimals FROM cnf_sites WHERE site_code = ? AND is_delete = 0 LIMIT 1`, siteCode).Scan(&sym, &dec); err != nil {
		return paid + free + freeLocked, "", 2, nil
	}
	return paid + free + freeLocked, sym, dec, nil
}

func (r *MySQLRepository) PreloadPoolForDraw(
	ctx context.Context,
	packID idgen.ID,
	versionNo uint32,
	siteCode string,
	expectedUnitPriceMinor uint64,
	nowUTC time.Time,
) (PoolPreload, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	// 1. Load site config (must be enabled, T0-6)
	var site siteconfig.Site
	var isEnabled uint8
	err := r.db.QueryRowContext(ctx, `
		SELECT site_code, currency, display_symbol, display_decimals, iana_timezone, is_enabled
		FROM cnf_sites WHERE site_code = ? AND is_delete = 0 LIMIT 1`, siteCode).Scan(
		&site.SiteCode, &site.Currency, &site.DisplaySymbol, &site.DisplayDecimals, &site.IANATimezone, &isEnabled,
	)
	if errors.Is(err, sql.ErrNoRows) || isEnabled == 0 {
		return PoolPreload{}, ErrSiteUnavailable
	}
	if err != nil {
		return PoolPreload{}, err
	}
	site.IsEnabled = true

	// 2. Load active PACK_MARGIN policy (T0-6: unconfigured = closed)
	var cfgBytes []byte
	err = r.db.QueryRowContext(ctx, `
		SELECT config_json FROM cnf_site_policies
		WHERE site_code = ? AND purpose = 'PACK_MARGIN' AND is_active = 1 AND is_delete = 0
		  AND effective_at <= ?
		ORDER BY version DESC LIMIT 1`, siteCode, nowUTC.UTC()).Scan(&cfgBytes)
	if errors.Is(err, sql.ErrNoRows) {
		return PoolPreload{}, ErrSiteUnavailable
	}
	if err != nil {
		return PoolPreload{}, err
	}
	marginCfg, err := siteconfig.ParseAndValidatePackMarginPolicy(json.RawMessage(cfgBytes))
	if err != nil {
		return PoolPreload{}, ErrSiteUnavailable
	}

	// 3. Load active FX rate (P2-2: match packstudio effective_at DESC, version DESC ordering)
	var fxRate *fxrates.RateVersion
	if strings.ToUpper(site.Currency) != "USD" {
		var rv fxrates.RateVersion
		err = r.db.QueryRowContext(ctx, `
			SELECT id, site_code, currency, version, buy_rate_micro, sell_rate_micro
			FROM cnf_fx_rate_versions
			WHERE site_code = ? AND is_delete = 0 AND effective_at <= ?
			ORDER BY effective_at DESC, version DESC LIMIT 1`, siteCode, nowUTC.UTC()).Scan(
			&rv.ID, &rv.SiteCode, &rv.Currency, &rv.Version, &rv.BuyRateMicro, &rv.SellRateMicro,
		)
		if errors.Is(err, sql.ErrNoRows) {
			return PoolPreload{}, ErrSiteUnavailable
		}
		if err != nil {
			return PoolPreload{}, err
		}
		fxRate = &rv
	}

	// 4. P0-3 fast-fail lock-free pre-check on pack status, site listing & price BEFORE opening write tx
	// (Authoritative FOR UPDATE re-check still runs at T0-1 Layer 4 inside ExecuteDrawTx.)
	var packStatus string
	err = r.db.QueryRowContext(ctx, `SELECT status FROM bd_packs WHERE id = ? AND is_delete = 0 LIMIT 1`, packID).Scan(&packStatus)
	if errors.Is(err, sql.ErrNoRows) {
		return PoolPreload{}, ErrPackNotFound
	}
	if err != nil {
		return PoolPreload{}, err
	}
	if packstudio.PackStatus(packStatus) != packstudio.PackStatusPublished {
		return PoolPreload{}, ErrPoolHalted
	}

	var listingPriceMinor uint64
	var listingPub uint8
	err = r.db.QueryRowContext(ctx, `
		SELECT local_price_minor, is_published
		FROM bd_pack_site_listings
		WHERE pack_id = ? AND site_code = ? AND is_delete = 0
		LIMIT 1`, packID, siteCode).Scan(&listingPriceMinor, &listingPub)
	if errors.Is(err, sql.ErrNoRows) || listingPub == 0 {
		return PoolPreload{}, ErrPoolHalted
	}
	if err != nil {
		return PoolPreload{}, err
	}
	if listingPriceMinor != expectedUnitPriceMinor {
		return PoolPreload{}, ErrPriceChanged
	}

	// 5. Locate & pre-check immutable pool version (pack_id, version_no)
	var out PoolPreload
	out.PackID = packID
	out.Site = site
	out.MarginPolicy = marginCfg
	out.FXRate = fxRate

	var packMode, verStatus string
	var verGrace sql.NullTime
	err = r.db.QueryRowContext(ctx, `
		SELECT id, version_no, pack_mode, pool_hash, total_weight, status, superseded_grace_until
		FROM bd_pool_versions
		WHERE pack_id = ? AND version_no = ? AND is_delete = 0
		LIMIT 1`, packID, versionNo).Scan(
		&out.PoolVersionID, &out.PoolVersionNo, &packMode, &out.PoolHash, &out.TotalWeight, &verStatus, &verGrace,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return PoolPreload{}, ErrPoolVersionMismatch
	}
	if err != nil {
		return PoolPreload{}, err
	}
	out.PackMode = packstudio.PackMode(packMode)
	if out.PackMode != packstudio.PackModeVending || out.TotalWeight != margin.TotalWeightScale {
		return PoolPreload{}, ErrPoolHalted
	}
	var gracePtr *time.Time
	if verGrace.Valid {
		t := verGrace.Time.UTC()
		gracePtr = &t
	}
	if err := supply.ValidatePoolVersionForDraw(supply.PoolVersionSnapshot{
		PoolVersionID:        int64(out.PoolVersionID),
		VersionNo:            int64(out.PoolVersionNo),
		Status:               supply.PoolVersionStatus(verStatus),
		SupersededGraceUntil: gracePtr,
	}, nowUTC); err != nil {
		if errors.Is(err, supply.ErrPoolVersionRiskStopped) {
			return PoolPreload{}, ErrPoolHalted
		}
		return PoolPreload{}, ErrPoolVersionMismatch
	}

	// 6. Load immutable pool_version_items ordered by ticket_start ASC
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, pool_version_id, sku_id, warehouse_id, supply_source, quota_revision,
		       tier_code, weight, ticket_start, ticket_end,
		       fmv_snapshot_currency, fmv_snapshot_minor, approved_price_version,
		       c_max_micro_usd, compiled_max_cash_micro_usd, compiled_max_credit_micro_usd,
		       out_of_stock_comp_micro_usd, currency_caps_json
		FROM bd_pool_version_items
		WHERE pool_version_id = ? AND is_delete = 0
		ORDER BY ticket_start ASC`, out.PoolVersionID)
	if err != nil {
		return PoolPreload{}, err
	}
	defer func() { _ = rows.Close() }()

	skuIDSet := make(map[idgen.ID]bool)
	skuIDs := make([]idgen.ID, 0)
	for rows.Next() {
		var it packstudio.PoolVersionItem
		var src string
		var caps []byte
		if err := rows.Scan(
			&it.ID, &it.PoolVersionID, &it.SKUID, &it.WarehouseID, &src, &it.QuotaRevision,
			&it.TierCode, &it.Weight, &it.TicketStart, &it.TicketEnd,
			&it.FMVSnapshotCurrency, &it.FMVSnapshotMinor, &it.ApprovedPriceVersion,
			&it.CMaxMicroUSD, &it.CompiledMaxCashMicroUSD, &it.CompiledMaxCreditMicroUSD,
			&it.OutOfStockCompMicroUSD, &caps,
		); err != nil {
			return PoolPreload{}, err
		}
		it.SupplySource = warehouse.SupplySource(src)
		it.CurrencyCapsJSON = json.RawMessage(caps)
		out.Items = append(out.Items, it)
		if !skuIDSet[it.SKUID] {
			skuIDSet[it.SKUID] = true
			skuIDs = append(skuIDs, it.SKUID)
		}
	}
	if err := rows.Err(); err != nil {
		return PoolPreload{}, err
	}
	if len(out.Items) == 0 {
		return PoolPreload{}, ErrPoolHalted
	}

	// 7. Batch load static SKU metadata for 0-JOIN vault snapshot construction
	out.SKUs = make(map[idgen.ID]catalog.SKU, len(skuIDs))
	ph, args := inPlaceholders(skuIDs)
	sRows, err := r.db.QueryContext(ctx, `
		SELECT id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode,
		       print_lang, display_name, display_name_i18n, front_image_url, back_image_url,
		       card_render_mode, set_code, card_no, grade_entity, grade_score, grade_label,
		       shipping_billing_mode, slot_units, attributes_json
		FROM bd_skus
		WHERE id IN (`+ph+`) AND is_delete = 0`, args...)
	if err != nil {
		return PoolPreload{}, err
	}
	defer func() { _ = sRows.Close() }()
	for sRows.Next() {
		var s catalog.SKU
		var skuType, deliv, render, shipMode string
		var nameI18n, attrs []byte
		var setCode, cardNo, gEnt, gLbl sql.NullString
		var gScore sql.NullInt64
		if err := sRows.Scan(
			&s.ID, &s.SKUCode, &s.PublicID, &s.OwnerSiteCode, &s.IPID, &s.IPCode, &skuType, &deliv,
			&s.PrintLang, &s.DisplayName, &nameI18n, &s.FrontImageKey, &s.BackImageKey,
			&render, &setCode, &cardNo, &gEnt, &gScore, &gLbl,
			&shipMode, &s.SlotUnits, &attrs,
		); err != nil {
			return PoolPreload{}, err
		}
		s.SKUType = catalog.SKUType(skuType)
		s.DeliveryMode = catalog.DeliveryMode(deliv)
		s.CardRenderMode = catalog.CardRenderMode(render)
		s.ShippingBillingMode = catalog.ShippingBillingMode(shipMode)
		s.DisplayNameI18n = json.RawMessage(nameI18n)
		s.AttributesJSON = json.RawMessage(attrs)
		if setCode.Valid {
			v := setCode.String
			s.SetCode = &v
		}
		if cardNo.Valid {
			v := cardNo.String
			s.CardNo = &v
		}
		if gEnt.Valid {
			v := gEnt.String
			s.GradeEntity = &v
		}
		if gScore.Valid {
			v := uint16(gScore.Int64)
			s.GradeScore = &v
		}
		if gLbl.Valid {
			v := gLbl.String
			s.GradeLabel = &v
		}
		out.SKUs[s.ID] = s
	}
	if err := sRows.Err(); err != nil {
		return PoolPreload{}, err
	}
	return out, nil
}

// proportionalMicroUSD computes an exact *big.Int micro_usd debit proportional to a wallet bucket's
// current (minor, micro_usd) book ratio.
// P1-2 fix: for partial debits (debitMinor < bucketMinor), caps at bucketMicroUSD-1 when bucketMicroUSD > 1
// so a remaining minor balance is never stranded with 0 micro_usd.
func proportionalMicroUSD(debitMinor, bucketMinor, bucketMicroUSD int64) int64 {
	if debitMinor <= 0 || bucketMinor <= 0 || bucketMicroUSD <= 0 {
		return 0
	}
	if debitMinor >= bucketMinor {
		return bucketMicroUSD
	}
	num := new(big.Int).Mul(big.NewInt(debitMinor), big.NewInt(bucketMicroUSD))
	q := new(big.Int).Quo(num, big.NewInt(bucketMinor))
	v := q.Int64()
	if v <= 0 {
		v = 1
	}
	if bucketMicroUSD > 1 && v >= bucketMicroUSD {
		v = bucketMicroUSD - 1
	}
	if v > bucketMicroUSD {
		v = bucketMicroUSD
	}
	return v
}

// planWalletDebitWithBookRatio applies T0-2 debit order (PAID -> FREE -> FREE_LOCKED, strict no-mix)
// using each bucket's exact integer book micro_usd ratio so wallet zeroing leaves zero micro_usd dust.
func planWalletDebitWithBookRatio(acc ledger.Account, totalCostMinor int64) (ledger.Account, ledger.PackDrawDebitPlan, error) {
	if err := acc.Validate(); err != nil {
		return acc, ledger.PackDrawDebitPlan{}, err
	}
	if totalCostMinor <= 0 {
		return acc, ledger.PackDrawDebitPlan{}, ErrInvalidInput
	}
	unlockedMinor, err := checkedAddInt64(acc.PaidMinor, acc.FreeMinor)
	if err != nil {
		return acc, ledger.PackDrawDebitPlan{}, err
	}
	if unlockedMinor >= totalCostMinor {
		paidMinor := min(acc.PaidMinor, totalCostMinor)
		freeMinor := totalCostMinor - paidMinor
		paidMicro := proportionalMicroUSD(paidMinor, acc.PaidMinor, acc.PaidMicroUSD)
		freeMicro := proportionalMicroUSD(freeMinor, acc.FreeMinor, acc.FreeMicroUSD)
		// Guard against chk_br_wallet_lot_amt violation if a non-zero minor debit ever had 0 micro_usd
		if (paidMinor > 0 && paidMicro <= 0) || (freeMinor > 0 && freeMicro <= 0) {
			return acc, ledger.PackDrawDebitPlan{}, ErrInsufficientBalance
		}
		costMicro, err := checkedAddInt64(paidMicro, freeMicro)
		if err != nil || costMicro <= 0 {
			return acc, ledger.PackDrawDebitPlan{}, ErrInsufficientBalance
		}
		next, plan, err := ledger.ApplyPackDrawDebit(acc, totalCostMinor, costMicro)
		if err != nil {
			return acc, ledger.PackDrawDebitPlan{}, mapLedgerErr(err)
		}
		if plan.PaidUsedMinor == paidMinor && plan.FreeUsedMinor == freeMinor &&
			(plan.PaidUsedMicroUSD != paidMicro || plan.FreeUsedMicroUSD != freeMicro) {
			next = acc
			next.PaidMinor -= paidMinor
			next.PaidMicroUSD -= paidMicro
			next.FreeMinor -= freeMinor
			next.FreeMicroUSD -= freeMicro
			next.FreshPaidRemainingMinor -= plan.FreshPaidUsedMinor
			next.Version++
			plan.PaidUsedMicroUSD = paidMicro
			plan.FreeUsedMicroUSD = freeMicro
		}
		return next, plan, nil
	}
	if acc.FreeLockedMinor >= totalCostMinor {
		flMicro := proportionalMicroUSD(totalCostMinor, acc.FreeLockedMinor, acc.FreeLockedMicroUSD)
		if flMicro <= 0 {
			return acc, ledger.PackDrawDebitPlan{}, ErrInsufficientBalance
		}
		next, plan, err := ledger.ApplyPackDrawDebit(acc, totalCostMinor, flMicro)
		if err != nil {
			return acc, ledger.PackDrawDebitPlan{}, mapLedgerErr(err)
		}
		return next, plan, nil
	}
	combinedMinor, err := checkedAddInt64(unlockedMinor, acc.FreeLockedMinor)
	if err == nil && unlockedMinor > 0 && acc.FreeLockedMinor > 0 && combinedMinor >= totalCostMinor {
		return acc, ledger.PackDrawDebitPlan{}, ErrFreeLockedNoMix
	}
	return acc, ledger.PackDrawDebitPlan{}, ErrInsufficientBalance
}

func mapLedgerErr(err error) error {
	switch {
	case errors.Is(err, ledger.ErrFreeLockedNoMix):
		return ErrFreeLockedNoMix
	case errors.Is(err, ledger.ErrInsufficientBalance):
		return ErrInsufficientBalance
	default:
		return err
	}
}

func resolveItemLocalCaps(it packstudio.PoolVersionItem, currency string, decimals uint8, fx *fxrates.RateVersion, pol siteconfig.PackMarginPolicyConfig) (fmvMinor, maxCashMinor, maxCreditMinor uint64, err error) {
	wantCcy := strings.ToUpper(strings.TrimSpace(currency))
	var caps []margin.CurrencyItemCap
	if len(it.CurrencyCapsJSON) > 0 {
		_ = json.Unmarshal(it.CurrencyCapsJSON, &caps)
	}
	for _, c := range caps {
		if strings.EqualFold(strings.TrimSpace(c.Currency), wantCcy) && c.CompiledMaxCashMinor > 0 && c.CompiledMaxCreditMinor > 0 {
			maxCashMinor = uint64(c.CompiledMaxCashMinor)
			maxCreditMinor = uint64(c.CompiledMaxCreditMinor)
			break
		}
	}
	if strings.EqualFold(strings.TrimSpace(it.FMVSnapshotCurrency), wantCcy) && it.FMVSnapshotMinor > 0 {
		fmvMinor = it.FMVSnapshotMinor
	} else if maxCreditMinor > 0 && pol.SellbackRatePermille > 0 {
		num := new(big.Int).Mul(new(big.Int).SetUint64(maxCreditMinor), big.NewInt(1000))
		q := new(big.Int).Quo(num, big.NewInt(pol.SellbackRatePermille))
		fmvMinor = q.Uint64()
	}
	if maxCashMinor == 0 || maxCreditMinor == 0 {
		var rateMicro int64 = fxrates.RateScale
		if wantCcy != "USD" {
			if fx == nil || fx.SellRateMicro <= 0 {
				return 0, 0, 0, ErrSiteUnavailable
			}
			rateMicro = fx.SellRateMicro
		}
		if maxCashMinor == 0 {
			v, e := packstudio.ConvertMicroUSDToMinor(uint64(it.CompiledMaxCashMicroUSD), wantCcy, decimals, rateMicro, false)
			if e != nil {
				return 0, 0, 0, e
			}
			maxCashMinor = uint64(v)
		}
		if maxCreditMinor == 0 {
			v, e := packstudio.ConvertMicroUSDToMinor(uint64(it.CompiledMaxCreditMicroUSD), wantCcy, decimals, rateMicro, false)
			if e != nil {
				return 0, 0, 0, e
			}
			maxCreditMinor = uint64(v)
		}
	}
	if fmvMinor == 0 {
		if maxCreditMinor > 0 {
			fmvMinor = maxCreditMinor
		} else {
			fmvMinor = 1
		}
	}
	return fmvMinor, maxCashMinor, maxCreditMinor, nil
}

type whSKUKey struct {
	WarehouseID idgen.ID
	SKUID       idgen.ID
}

type drawnHit struct {
	Nonce    uint64
	TicketNo int64
	Item     packstudio.PoolVersionItem
}

type affectedPoolInfo struct {
	PoolVersionID idgen.ID
	PackID        idgen.ID
	Status        packstudio.PoolStatus
}

func (r *MySQLRepository) ExecuteDrawTx(ctx context.Context, p ExecuteDrawTxParams) (StoredDrawBundle, *StockOutTarget, error) {
	qty := int64(p.Input.Quantity)
	if qty < MinDrawQuantity || qty > MaxDrawQuantity || p.Input.ExpectedUnitPriceMinor == 0 ||
		p.Input.ExpectedUnitPriceMinor > uint64(math.MaxInt64)/uint64(qty) {
		return StoredDrawBundle{}, nil, ErrInvalidInput
	}
	totalPriceMinor := int64(p.Input.ExpectedUnitPriceMinor) * qty

	tx, err := r.beginRC(ctx)
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	defer func() { _ = tx.Rollback() }()

	nowUTC := p.NowUTC.UTC()
	actor := "usr:" + p.Input.UserPublicUID
	siteCode := strings.ToUpper(strings.TrimSpace(p.Input.SiteCode))

	// =========================================================================
	// T0-1 LAYER 1: bd_users(id) -> bd_user_fairness_seeds(id) -> br_wallet_accounts(user_id) -> br_user_rail_net_deposits(user_id, rail)
	// =========================================================================
	var userSite, homeCurrency, activePrimaryRail string
	var isFrozen, firstDepCompleted int
	err = tx.QueryRowContext(ctx, `
		SELECT site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail
		FROM bd_users
		WHERE id = ? AND is_delete = 0
		FOR UPDATE`, p.Input.UserID).Scan(&userSite, &homeCurrency, &isFrozen, &firstDepCompleted, &activePrimaryRail)
	if errors.Is(err, sql.ErrNoRows) {
		return StoredDrawBundle{}, nil, ErrAccountFrozen
	}
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	if isFrozen == 1 {
		return StoredDrawBundle{}, nil, ErrAccountFrozen
	}
	if !strings.EqualFold(userSite, siteCode) {
		return StoredDrawBundle{}, nil, ErrSiteMismatch
	}

	// P0-2: Re-check idempotency INSIDE the serialized bd_users lock before touching wallet/inventory/solvency!
	if existing, found, err := loadOrderByIdemQ(ctx, tx, p.Input.UserID, p.Input.IdempotencyKey); err != nil {
		return StoredDrawBundle{}, nil, err
	} else if found {
		if err := assertIdempotencyMatch(p.Input, existing.Order); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if err := tx.Commit(); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		return existing, nil, nil
	}

	// Lock or initialize active fairness seed
	seed, err := scanSeed(tx.QueryRowContext(ctx, `
		SELECT `+seedSelectCols+` FROM bd_user_fairness_seeds
		WHERE user_id = ? AND status = 'ACTIVE' AND is_delete = 0
		ORDER BY id ASC LIMIT 1 FOR UPDATE`, p.Input.UserID))
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO bd_user_fairness_seeds (
				id, user_id, site_code, server_seed_cipher, server_seed_hash, server_seed_plain,
				client_seed, next_nonce, status, revealed_at, version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 'ACTIVE', NULL, 1, 0, ?, ?, ?, ?)`,
			p.NewSeedID, p.Input.UserID, siteCode, p.NewSeedCipher, p.NewSeedHash, p.NewClientSeed, actor, actor, nowUTC, nowUTC,
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		seed = FairnessSeed{
			ID:               p.NewSeedID,
			UserID:           p.Input.UserID,
			SiteCode:         siteCode,
			ServerSeedCipher: p.NewSeedCipher,
			ServerSeedHash:   p.NewSeedHash,
			ClientSeed:       p.NewClientSeed,
			NextNonce:        0,
			Status:           SeedStatusActive,
			Version:          1,
			CreatedAt:        nowUTC,
			UpdatedAt:        nowUTC,
		}
	} else if err != nil {
		return StoredDrawBundle{}, nil, err
	}

	serverSeedPlain, err := p.SeedCipher.Decrypt(seed.ServerSeedCipher)
	if err != nil {
		return StoredDrawBundle{}, nil, fmt.Errorf("decrypt active server seed: %w", err)
	}
	if HashServerSeed(serverSeedPlain) != seed.ServerSeedHash {
		return StoredDrawBundle{}, nil, errors.New("draw: active server seed commitment mismatch")
	}

	// Lock wallet account
	var acc ledger.Account
	var accUID idgen.ID
	var accCur string
	err = tx.QueryRowContext(ctx, `
		SELECT user_id, site_code, currency,
		       paid_balance_minor, paid_balance_micro_usd,
		       free_balance_minor, free_balance_micro_usd,
		       free_locked_balance_minor, free_locked_balance_micro_usd,
		       fresh_paid_remaining_minor, version
		FROM br_wallet_accounts
		WHERE user_id = ? AND is_delete = 0
		FOR UPDATE`, p.Input.UserID).Scan(
		&accUID, &acc.SiteCode, &accCur,
		&acc.PaidMinor, &acc.PaidMicroUSD,
		&acc.FreeMinor, &acc.FreeMicroUSD,
		&acc.FreeLockedMinor, &acc.FreeLockedMicroUSD,
		&acc.FreshPaidRemainingMinor, &acc.Version,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return StoredDrawBundle{}, nil, ErrInsufficientBalance
	}
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	acc.UserID = int64(accUID)
	acc.Currency = ledger.Currency(accCur)
	acc.FirstDepositCompleted = firstDepCompleted == 1
	acc.ActivePrimaryRail = ledger.Rail(activePrimaryRail)

	nextAcc, debitPlan, err := planWalletDebitWithBookRatio(acc, totalPriceMinor)
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	totalDebitMicroUSD, err := checkedAddInt64(debitPlan.PaidUsedMicroUSD, debitPlan.FreeUsedMicroUSD)
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	totalDebitMicroUSD, err = checkedAddInt64(totalDebitMicroUSD, debitPlan.FreeLockedUsedMicroUSD)
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}

	isUnUnlockedFreeLocked := debitPlan.GrantedLineage == ledger.LineageFreeLocked && firstDepCompleted == 0

	// P1-4: Resolve target rail in strict T0-1 Layer 1 order when user has a cooling-down deposit
	// (e.g., CRYPTO_USDT during cooldown where active_primary_rail is still empty). Never silently fall back to FIAT!
	resolvedRail := solvency.Rail(activePrimaryRail)
	if !isUnUnlockedFreeLocked && !solvency.ValidRail(resolvedRail) {
		rRows, err := tx.QueryContext(ctx, `
			SELECT rail, cooling_minor, settled_remaining_minor
			FROM br_user_rail_net_deposits
			WHERE user_id = ? AND is_delete = 0
			ORDER BY rail ASC
			FOR UPDATE`, p.Input.UserID)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		var bestRail solvency.Rail
		var bestAmount int64
		for rRows.Next() {
			var rStr string
			var cool, settled int64
			if err := rRows.Scan(&rStr, &cool, &settled); err != nil {
				_ = rRows.Close()
				return StoredDrawBundle{}, nil, err
			}
			tot := cool + settled
			if tot > bestAmount && solvency.ValidRail(solvency.Rail(rStr)) {
				bestAmount = tot
				bestRail = solvency.Rail(rStr)
			}
		}
		if err := rRows.Err(); err != nil {
			_ = rRows.Close()
			return StoredDrawBundle{}, nil, err
		}
		_ = rRows.Close()
		if !solvency.ValidRail(bestRail) {
			return StoredDrawBundle{}, nil, ErrSolvencyGuardHold
		}
		resolvedRail = bestRail
	}

	// =========================================================================
	// PURE CPU DETERMINISTIC FAIRNESS ROLL (uses immutable bd_pool_version_items)
	// =========================================================================
	hits := make([]drawnHit, 0, qty)
	hitCountByKey := make(map[whSKUKey]int64)
	hitItemByKey := make(map[whSKUKey]packstudio.PoolVersionItem)
	nonceStart := seed.NextNonce

	for k := uint64(0); k < uint64(qty); k++ {
		n := nonceStart + k
		ticketNo, _, err := margin.DeriveProvablyFairTicket(serverSeedPlain, seed.ClientSeed, int64(n))
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		winner, ok := findPoolItemByTicket(p.Preload.Items, ticketNo)
		if !ok {
			return StoredDrawBundle{}, nil, ErrPoolHalted
		}
		hits = append(hits, drawnHit{Nonce: n, TicketNo: ticketNo, Item: winner})
		key := whSKUKey{WarehouseID: winner.WarehouseID, SKUID: winner.SKUID}
		hitCountByKey[key]++
		hitItemByKey[key] = winner
	}

	sortedKeys := make([]whSKUKey, 0, len(hitCountByKey))
	for k := range hitCountByKey {
		sortedKeys = append(sortedKeys, k)
	}
	sort.Slice(sortedKeys, func(i, j int) bool {
		if sortedKeys[i].WarehouseID != sortedKeys[j].WarehouseID {
			return sortedKeys[i].WarehouseID < sortedKeys[j].WarehouseID
		}
		return sortedKeys[i].SKUID < sortedKeys[j].SKUID
	})

	// =========================================================================
	// T0-1 LAYER 3 (P0-1 STRICT 3-PASS TABLE ORDER — ZERO AB-BA DEADLOCKS):
	//   Pass 1: br_inv_sku_supply_state(warehouse_id ASC, sku_id ASC)
	//   Pass 2: br_inv_supply_ledger(warehouse_id ASC, sku_id ASC)
	//   Pass 3: br_inv_futures_quota_ledger(warehouse_id ASC, sku_id ASC, supply_revision ASC)
	// =========================================================================
	spotKeys := make([]whSKUKey, 0, len(sortedKeys))
	quotaKeys := make([]whSKUKey, 0, len(sortedKeys))

	// Pass 1: lock & verify ALL br_inv_sku_supply_state
	for _, key := range sortedKeys {
		wItem := hitItemByKey[key]
		var selSrc sql.NullString
		var activeQuotaRev uint32
		err := tx.QueryRowContext(ctx, `
			SELECT selected_source, active_quota_revision
			FROM br_inv_sku_supply_state
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
			FOR UPDATE`, key.WarehouseID, key.SKUID).Scan(&selSrc, &activeQuotaRev)
		if err != nil || !selSrc.Valid || warehouse.SupplySource(selSrc.String) != wItem.SupplySource {
			return StoredDrawBundle{}, &StockOutTarget{
				WarehouseID:  key.WarehouseID,
				SKUID:        key.SKUID,
				SupplySource: string(wItem.SupplySource),
				Reason:       "SUPPLY_SOURCE_UNAVAILABLE",
			}, ErrPoolOutOfStock
		}
		switch wItem.SupplySource {
		case warehouse.SupplySourceInVault:
			spotKeys = append(spotKeys, key)
		case warehouse.SupplySourcePreorderQuota:
			if activeQuotaRev != wItem.QuotaRevision {
				return StoredDrawBundle{}, &StockOutTarget{
					WarehouseID:  key.WarehouseID,
					SKUID:        key.SKUID,
					SupplySource: string(warehouse.SupplySourcePreorderQuota),
					Reason:       fmt.Sprintf("QUOTA_REVISION_CHANGED: pool=%d active=%d", wItem.QuotaRevision, activeQuotaRev),
				}, ErrPoolOutOfStock
			}
			quotaKeys = append(quotaKeys, key)
		default:
			return StoredDrawBundle{}, nil, ErrPoolHalted
		}
	}

	// Pass 2: lock & deduct ALL IN_VAULT rows in br_inv_supply_ledger (ascending warehouse_id, sku_id)
	lowStockKeys := make([]whSKUKey, 0)
	for _, key := range spotKeys {
		wantQty := hitCountByKey[key]
		var row supply.SupplyRow
		row.WarehouseID = int64(key.WarehouseID)
		row.SKUId = int64(key.SKUID)
		err = tx.QueryRowContext(ctx, `
			SELECT physical_on_hand, unallocated, pool_allocated_available,
			       order_pre_reserved, granted_shippable, locked_in_transfer_or_ship, version
			FROM br_inv_supply_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
			FOR UPDATE`, key.WarehouseID, key.SKUID).Scan(
			&row.PhysicalOnHand, &row.Unallocated, &row.PoolAllocatedAvailable,
			&row.OrderPreReserved, &row.GrantedShippable, &row.LockedInTransferOrShip, &row.Version,
		)
		if err != nil {
			return StoredDrawBundle{}, &StockOutTarget{
				WarehouseID:  key.WarehouseID,
				SKUID:        key.SKUID,
				SupplySource: string(warehouse.SupplySourceInVault),
				Reason:       "SPOT_LEDGER_MISSING",
			}, ErrPoolOutOfStock
		}
		reserved, lowStop, err := row.ReserveForDraw(wantQty)
		if err != nil {
			// T0-4: NEVER reroll when stock is depleted; rollback entire draw and trigger pool halt
			return StoredDrawBundle{}, &StockOutTarget{
				WarehouseID:  key.WarehouseID,
				SKUID:        key.SKUID,
				SupplySource: string(warehouse.SupplySourceInVault),
				Reason:       fmt.Sprintf("SPOT_OUT_OF_STOCK: need=%d avail=%d", wantQty, row.PoolAllocatedAvailable),
			}, ErrPoolOutOfStock
		}
		settled, err := reserved.SettleDrawGrant(wantQty)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_inv_supply_ledger
			SET pool_allocated_available = ?, granted_shippable = ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0`,
			settled.PoolAllocatedAvailable, settled.GrantedShippable, actor, nowUTC, key.WarehouseID, key.SKUID,
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if lowStop {
			lowStockKeys = append(lowStockKeys, key)
		}
	}

	// Pass 3: lock & deduct ALL PREORDER_QUOTA rows in br_inv_futures_quota_ledger (ascending warehouse_id, sku_id, supply_revision)
	for _, key := range quotaKeys {
		wantQty := hitCountByKey[key]
		wItem := hitItemByKey[key]
		var qTotal, qRes, qGranted, qFulfilled int64
		var qStatus string
		err = tx.QueryRowContext(ctx, `
			SELECT quota_total, quota_reserved, quota_granted, quota_fulfilled, status
			FROM br_inv_futures_quota_ledger
			WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0
			FOR UPDATE`, key.WarehouseID, key.SKUID, wItem.QuotaRevision).Scan(&qTotal, &qRes, &qGranted, &qFulfilled, &qStatus)
		if err != nil || qStatus != "ACTIVE" || qTotal-(qRes+qGranted+qFulfilled) < wantQty {
			return StoredDrawBundle{}, &StockOutTarget{
				WarehouseID:  key.WarehouseID,
				SKUID:        key.SKUID,
				SupplySource: string(warehouse.SupplySourcePreorderQuota),
				Reason:       fmt.Sprintf("PREORDER_QUOTA_EXHAUSTED: need=%d avail=%d", wantQty, qTotal-(qRes+qGranted+qFulfilled)),
			}, ErrPoolOutOfStock
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_inv_futures_quota_ledger
			SET quota_granted = quota_granted + ?, version = version + 1, update_by = ?, updated_at = ?
			WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0`,
			wantQty, actor, nowUTC, key.WarehouseID, key.SKUID, wItem.QuotaRevision,
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
	}

	// =========================================================================
	// T0-1 LAYER 4: bd_packs(id ASC) -> bd_pack_site_listings(pack_id ASC, site_code ASC) -> bd_pool_versions(id ASC)
	// P0-4: Discover BOTH ACTIVE pools AND graced SUPERSEDED pools referencing any low-stock (<= 5) SKU
	// BEFORE acquiring any Layer 4 locks so all affected rows lock in strict ascending order.
	// =========================================================================
	packIDSet := map[idgen.ID]bool{p.Preload.PackID: true}
	poolVerIDSet := map[idgen.ID]bool{p.Preload.PoolVersionID: true}
	affectedPools := map[idgen.ID]affectedPoolInfo{}

	if len(lowStockKeys) > 0 {
		for _, lk := range lowStockKeys {
			aRows, err := tx.QueryContext(ctx, `
				SELECT v.id, v.pack_id, v.status
				FROM bd_pool_version_items i
				INNER JOIN bd_pool_versions v ON v.id = i.pool_version_id
				WHERE i.warehouse_id = ? AND i.sku_id = ? AND i.is_delete = 0 AND v.is_delete = 0
				  AND (v.status = 'ACTIVE' OR (v.status = 'SUPERSEDED' AND v.superseded_grace_until IS NOT NULL AND v.superseded_grace_until > ?))`,
				lk.WarehouseID, lk.SKUID, nowUTC)
			if err != nil {
				return StoredDrawBundle{}, nil, err
			}
			for aRows.Next() {
				var vid, pid idgen.ID
				var st string
				if err := aRows.Scan(&vid, &pid, &st); err != nil {
					_ = aRows.Close()
					return StoredDrawBundle{}, nil, err
				}
				packIDSet[pid] = true
				poolVerIDSet[vid] = true
				affectedPools[vid] = affectedPoolInfo{PoolVersionID: vid, PackID: pid, Status: packstudio.PoolStatus(st)}
			}
			if err := aRows.Err(); err != nil {
				_ = aRows.Close()
				return StoredDrawBundle{}, nil, err
			}
			_ = aRows.Close()
		}
	}

	// Lock bd_packs(id ASC)
	sortedPackIDs := sortedIDs(packIDSet)
	packRowsMap := make(map[idgen.ID]struct {
		PackCode    string
		DisplayName string
		Status      packstudio.PackStatus
		ActiveVerID *idgen.ID
	}, len(sortedPackIDs))
	{
		ph, args := inPlaceholders(sortedPackIDs)
		pRows, err := tx.QueryContext(ctx, `
			SELECT id, pack_code, display_name, status, active_pool_version_id
			FROM bd_packs
			WHERE id IN (`+ph+`) AND is_delete = 0
			ORDER BY id ASC
			FOR UPDATE`, args...)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		for pRows.Next() {
			var pid idgen.ID
			var code, name, st string
			var act sql.NullInt64
			if err := pRows.Scan(&pid, &code, &name, &st, &act); err != nil {
				_ = pRows.Close()
				return StoredDrawBundle{}, nil, err
			}
			var actPtr *idgen.ID
			if act.Valid && act.Int64 > 0 {
				v := idgen.ID(act.Int64)
				actPtr = &v
			}
			packRowsMap[pid] = struct {
				PackCode    string
				DisplayName string
				Status      packstudio.PackStatus
				ActiveVerID *idgen.ID
			}{PackCode: code, DisplayName: name, Status: packstudio.PackStatus(st), ActiveVerID: actPtr}
		}
		if err := pRows.Err(); err != nil {
			_ = pRows.Close()
			return StoredDrawBundle{}, nil, err
		}
		_ = pRows.Close()
	}

	targetPack, ok := packRowsMap[p.Preload.PackID]
	if !ok {
		return StoredDrawBundle{}, nil, ErrPackNotFound
	}
	if targetPack.Status != packstudio.PackStatusPublished {
		return StoredDrawBundle{}, nil, ErrPoolHalted
	}

	// Lock bd_pack_site_listings(pack_id ASC, site_code ASC) for all involved packs (handles both target listing check & P0-4 unpublish)
	var listingCur string
	var listingPriceMinor uint64
	var listingPub uint8
	foundTargetListing := false
	{
		ph, args := inPlaceholders(sortedPackIDs)
		lRows, err := tx.QueryContext(ctx, `
			SELECT pack_id, site_code, currency, local_price_minor, is_published
			FROM bd_pack_site_listings
			WHERE pack_id IN (`+ph+`) AND is_delete = 0
			ORDER BY pack_id ASC, site_code ASC
			FOR UPDATE`, args...)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		for lRows.Next() {
			var pid idgen.ID
			var sc, cur string
			var price uint64
			var pub uint8
			if err := lRows.Scan(&pid, &sc, &cur, &price, &pub); err != nil {
				_ = lRows.Close()
				return StoredDrawBundle{}, nil, err
			}
			if pid == p.Preload.PackID && strings.EqualFold(sc, siteCode) {
				listingCur = cur
				listingPriceMinor = price
				listingPub = pub
				foundTargetListing = true
			}
		}
		if err := lRows.Err(); err != nil {
			_ = lRows.Close()
			return StoredDrawBundle{}, nil, err
		}
		_ = lRows.Close()
	}
	if !foundTargetListing || listingPub == 0 {
		return StoredDrawBundle{}, nil, ErrPoolHalted
	}
	if !strings.EqualFold(listingCur, homeCurrency) {
		return StoredDrawBundle{}, nil, ErrSiteMismatch
	}
	if listingPriceMinor != p.Input.ExpectedUnitPriceMinor {
		return StoredDrawBundle{}, nil, ErrPriceChanged
	}

	// Lock all involved bd_pool_versions(id ASC)
	sortedPoolVerIDs := sortedIDs(poolVerIDSet)
	var targetVerStatus string
	var targetVerGrace sql.NullTime
	foundTargetVer := false
	liveStatusByVer := make(map[idgen.ID]packstudio.PoolStatus, len(sortedPoolVerIDs))
	{
		ph, args := inPlaceholders(sortedPoolVerIDs)
		vRows, err := tx.QueryContext(ctx, `
			SELECT id, status, superseded_grace_until
			FROM bd_pool_versions
			WHERE id IN (`+ph+`) AND is_delete = 0
			ORDER BY id ASC
			FOR UPDATE`, args...)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		for vRows.Next() {
			var vid idgen.ID
			var st string
			var grace sql.NullTime
			if err := vRows.Scan(&vid, &st, &grace); err != nil {
				_ = vRows.Close()
				return StoredDrawBundle{}, nil, err
			}
			liveStatusByVer[vid] = packstudio.PoolStatus(st)
			if vid == p.Preload.PoolVersionID {
				targetVerStatus = st
				targetVerGrace = grace
				foundTargetVer = true
			}
		}
		if err := vRows.Err(); err != nil {
			_ = vRows.Close()
			return StoredDrawBundle{}, nil, err
		}
		_ = vRows.Close()
	}
	if !foundTargetVer {
		return StoredDrawBundle{}, nil, ErrPoolVersionMismatch
	}

	var gracePtr *time.Time
	if targetVerGrace.Valid {
		t := targetVerGrace.Time.UTC()
		gracePtr = &t
	}
	if err := supply.ValidatePoolVersionForDraw(supply.PoolVersionSnapshot{
		PoolVersionID:        int64(p.Preload.PoolVersionID),
		VersionNo:            int64(p.Preload.PoolVersionNo),
		Status:               supply.PoolVersionStatus(targetVerStatus),
		SupersededGraceUntil: gracePtr,
	}, nowUTC); err != nil {
		if errors.Is(err, supply.ErrPoolVersionRiskStopped) {
			return StoredDrawBundle{}, nil, ErrPoolHalted
		}
		return StoredDrawBundle{}, nil, ErrPoolVersionMismatch
	}

	// Increment pack draw_count (permanently protects pack against deletion, T0-5)
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_packs SET draw_count = draw_count + ?, update_by = ?, updated_at = ?
		WHERE id = ? AND is_delete = 0`, qty, actor, nowUTC, p.Preload.PackID,
	); err != nil {
		return StoredDrawBundle{}, nil, err
	}

	// P0-4: T0-4 Low-stock cross-pack hard stop (remaining <= 5):
	// Synchronously halt ACTIVE pools (clearing active_pool_version_id, incrementing revision, setting listings is_published=0)
	// AND revoke lingering SUPERSEDED 30s grace windows.
	if len(lowStockKeys) > 0 && len(affectedPools) > 0 {
		haltReason := fmt.Sprintf("LOW_STOCK_HARD_STOP: spot pool_allocated_available <= %d", supply.LowStockHardStopThreshold)
		activeVerIDs := make([]idgen.ID, 0)
		supersededVerIDs := make([]idgen.ID, 0)
		haltedPackIDSet := make(map[idgen.ID]bool)

		for vid, info := range affectedPools {
			switch liveStatusByVer[vid] {
			case packstudio.PoolStatusActive:
				activeVerIDs = append(activeVerIDs, vid)
				if pRow, ok := packRowsMap[info.PackID]; ok && pRow.ActiveVerID != nil && *pRow.ActiveVerID == vid {
					haltedPackIDSet[info.PackID] = true
				}
			case packstudio.PoolStatusSuperseded:
				supersededVerIDs = append(supersededVerIDs, vid)
			}
		}
		sort.Slice(activeVerIDs, func(i, j int) bool { return activeVerIDs[i] < activeVerIDs[j] })
		sort.Slice(supersededVerIDs, func(i, j int) bool { return supersededVerIDs[i] < supersededVerIDs[j] })

		if len(activeVerIDs) > 0 {
			vPh, vArgs := inPlaceholders(activeVerIDs)
			updArgs := append([]any{haltReason, actor, nowUTC}, vArgs...)
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pool_versions
				SET status = 'DISABLED_RISK', superseded_grace_until = NULL,
				    halt_reason = ?, manual_resume_required = 1, update_by = ?, updated_at = ?
				WHERE id IN (`+vPh+`) AND status = 'ACTIVE' AND is_delete = 0`, updArgs...); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
		if len(supersededVerIDs) > 0 {
			vPh, vArgs := inPlaceholders(supersededVerIDs)
			updArgs := append([]any{haltReason, actor, nowUTC}, vArgs...)
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pool_versions
				SET superseded_grace_until = NULL, halt_reason = ?, update_by = ?, updated_at = ?
				WHERE id IN (`+vPh+`) AND status = 'SUPERSEDED' AND is_delete = 0`, updArgs...); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
		if len(haltedPackIDSet) > 0 {
			hPackIDs := sortedIDs(haltedPackIDSet)
			pPh, pArgs := inPlaceholders(hPackIDs)
			pUpdArgs := append([]any{actor, nowUTC}, pArgs...)
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_packs
				SET status = 'DISABLED_RISK', active_pool_version_id = NULL, revision = revision + 1,
				    update_by = ?, updated_at = ?
				WHERE id IN (`+pPh+`) AND is_delete = 0`, pUpdArgs...); err != nil {
				return StoredDrawBundle{}, nil, err
			}
			lUpdArgs := append([]any{nowUTC, haltReason, actor, nowUTC}, pArgs...)
			if _, err := tx.ExecContext(ctx, `
				UPDATE bd_pack_site_listings
				SET is_published = 0, unpublished_at = ?, unpublish_reason = ?, update_by = ?, updated_at = ?
				WHERE pack_id IN (`+pPh+`) AND is_published = 1 AND is_delete = 0`, lUpdArgs...); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
		if len(activeVerIDs)+len(supersededVerIDs) > 0 {
			alertPayload, _ := json.Marshal(map[string]any{
				"trigger":              "LOW_STOCK_HARD_STOP",
				"threshold":            supply.LowStockHardStopThreshold,
				"halted_active_pools":  len(activeVerIDs),
				"revoked_graced_pools": len(supersededVerIDs),
				"source_draw_order":    p.OrderNo,
				"low_stock_sku_keys":   lowStockKeys,
			})
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO sys_risk_alerts (
					id, site_code, category, severity, ref_type, ref_id, detail_json, status,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, 'LOW_STOCK_STOP', 'CRITICAL', 'ORDER', ?, ?, 'OPEN', 0, ?, ?, ?, ?)`,
				p.AlertID, siteCode, p.OrderNo, string(alertPayload), actor, actor, nowUTC, nowUTC,
			); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
	}

	// =========================================================================
	// T0-1 LAYER 5: br_treasury_solvency(site_code) -> br_rail_cover_buckets(site_code, rail)
	// P2-3: All int64 sums are overflow-checked.
	// =========================================================================
	var addedKeptCeiling, addedLockedPromoCeiling, addedFuturesExposure int64
	for _, h := range hits {
		if isUnUnlockedFreeLocked {
			if addedLockedPromoCeiling, err = checkedAddInt64(addedLockedPromoCeiling, h.Item.CompiledMaxCashMicroUSD); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		} else {
			if addedKeptCeiling, err = checkedAddInt64(addedKeptCeiling, h.Item.CompiledMaxCashMicroUSD); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
		if h.Item.SupplySource == warehouse.SupplySourcePreorderQuota {
			if addedFuturesExposure, err = checkedAddInt64(addedFuturesExposure, h.Item.OutOfStockCompMicroUSD); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
	}
	addedSiteLiability, err := checkedAddInt64(addedKeptCeiling, addedLockedPromoCeiling)
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	addedSiteLiability, err = checkedAddInt64(addedSiteLiability, addedFuturesExposure)
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}

	var siteSol solvency.SiteState
	var reconcileInt int
	err = tx.QueryRowContext(ctx, `
		SELECT site_code, unencumbered_reserve_micro_usd,
		       eligible_kept_ceiling_micro_usd, locked_promo_ceiling_micro_usd,
		       order_pre_reserved_micro_usd, inflight_payouts_micro_usd,
		       hold_payables_micro_usd, unprocured_futures_exposure_micro_usd,
		       reconcile_only, version
		FROM br_treasury_solvency
		WHERE site_code = ? AND is_delete = 0
		FOR UPDATE`, siteCode).Scan(
		&siteSol.SiteCode, &siteSol.UnencumberedReserveMicroUSD,
		&siteSol.EligibleKeptCeilingMicroUSD, &siteSol.LockedPromoCeilingMicroUSD,
		&siteSol.OrderPreReservedMicroUSD, &siteSol.InflightPayoutsMicroUSD,
		&siteSol.HoldPayablesMicroUSD, &siteSol.UnprocuredFuturesExposureMicroUSD,
		&reconcileInt, &siteSol.Version,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return StoredDrawBundle{}, nil, ErrSolvencyGuardHold
	}
	if err != nil {
		return StoredDrawBundle{}, nil, err
	}
	siteSol.ReconcileOnly = reconcileInt == 1
	if siteSol.ReconcileOnly {
		return StoredDrawBundle{}, nil, ErrReconcileOnlyFreeze
	}

	if isUnUnlockedFreeLocked {
		nextSite := siteSol
		if nextSite.LockedPromoCeilingMicroUSD, err = checkedAddInt64(nextSite.LockedPromoCeilingMicroUSD, addedLockedPromoCeiling); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if nextSite.UnprocuredFuturesExposureMicroUSD, err = checkedAddInt64(nextSite.UnprocuredFuturesExposureMicroUSD, addedFuturesExposure); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if !nextSite.HasSufficientCover() {
			return StoredDrawBundle{}, nil, ErrSolvencyGuardHold
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_treasury_solvency
			SET locked_promo_ceiling_micro_usd = ?, unprocured_futures_exposure_micro_usd = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND is_delete = 0`,
			nextSite.LockedPromoCeilingMicroUSD, nextSite.UnprocuredFuturesExposureMicroUSD,
			actor, nowUTC, siteCode,
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
	} else {
		var railBucket solvency.RailCoverBucket
		var railStr string
		err = tx.QueryRowContext(ctx, `
			SELECT site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, version
			FROM br_rail_cover_buckets
			WHERE site_code = ? AND rail = ? AND is_delete = 0
			FOR UPDATE`, siteCode, string(resolvedRail)).Scan(
			&railBucket.SiteCode, &railStr, &railBucket.UnencumberedReserveMicroUSD,
			&railBucket.CommittedLiabilityMicroUSD, &railBucket.Version,
		)
		if errors.Is(err, sql.ErrNoRows) {
			return StoredDrawBundle{}, nil, ErrSolvencyGuardHold
		}
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		railBucket.Rail = solvency.Rail(railStr)

		if _, _, err := solvency.CheckDualCover(siteSol, railBucket, addedSiteLiability, addedKeptCeiling); err != nil {
			if errors.Is(err, solvency.ErrReconcileOnlyFreeze) {
				return StoredDrawBundle{}, nil, ErrReconcileOnlyFreeze
			}
			return StoredDrawBundle{}, nil, ErrSolvencyGuardHold
		}
		nextEligible, err := checkedAddInt64(siteSol.EligibleKeptCeilingMicroUSD, addedKeptCeiling)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		nextFutures, err := checkedAddInt64(siteSol.UnprocuredFuturesExposureMicroUSD, addedFuturesExposure)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		nextRailCommitted, err := checkedAddInt64(railBucket.CommittedLiabilityMicroUSD, addedKeptCeiling)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_treasury_solvency
			SET eligible_kept_ceiling_micro_usd = ?,
			    unprocured_futures_exposure_micro_usd = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND is_delete = 0`,
			nextEligible, nextFutures, actor, nowUTC, siteCode,
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE br_rail_cover_buckets
			SET committed_liability_micro_usd = ?,
			    version = version + 1, update_by = ?, updated_at = ?
			WHERE site_code = ? AND rail = ? AND is_delete = 0`,
			nextRailCommitted, actor, nowUTC, siteCode, string(resolvedRail),
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
	}

	// =========================================================================
	// PERSIST ALL LEDGER, SEED, ORDER, VAULT ITEMS & OUTBOX ATOMICALLY
	// =========================================================================
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_wallet_accounts
		SET paid_balance_minor = ?, paid_balance_micro_usd = ?,
		    free_balance_minor = ?, free_balance_micro_usd = ?,
		    free_locked_balance_minor = ?, free_locked_balance_micro_usd = ?,
		    fresh_paid_remaining_minor = ?, version = version + 1,
		    update_by = ?, updated_at = ?
		WHERE user_id = ? AND is_delete = 0`,
		nextAcc.PaidMinor, nextAcc.PaidMicroUSD,
		nextAcc.FreeMinor, nextAcc.FreeMicroUSD,
		nextAcc.FreeLockedMinor, nextAcc.FreeLockedMicroUSD,
		nextAcc.FreshPaidRemainingMinor, actor, nowUTC, p.Input.UserID,
	); err != nil {
		return StoredDrawBundle{}, nil, err
	}

	var fxSnapID sql.NullInt64
	var fxSnapPtr *idgen.ID
	if p.Preload.FXRate != nil && p.Preload.FXRate.ID > 0 {
		fxSnapID = sql.NullInt64{Int64: int64(p.Preload.FXRate.ID), Valid: true}
		v := p.Preload.FXRate.ID
		fxSnapPtr = &v
	}

	lotIdx := 0
	insertLot := func(bucket ledger.Bucket, amtMinor, amtMicro, balAfter int64) error {
		if amtMinor <= 0 {
			return nil
		}
		lotID := p.WalletLotIDs[lotIdx]
		lotIdx++
		_, err := tx.ExecContext(ctx, `
			INSERT INTO br_wallet_lot_entries (
				id, site_code, user_id, entry_type, bucket, direction, currency,
				amount_minor, amount_micro_usd, balance_after_minor, fx_rate_snapshot_id,
				ref_type, ref_id, idempotency_key, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, 'PACK_DRAW', ?, 'DEBIT', ?, ?, ?, ?, ?, 'PACK_DRAW_ORDER', ?, ?, 0, ?, ?, ?, ?)`,
			lotID, siteCode, p.Input.UserID, string(bucket), homeCurrency,
			amtMinor, amtMicro, balAfter, fxSnapID,
			p.OrderID.String(), fmt.Sprintf("draw:%s:%s", p.OrderID.String(), string(bucket)),
			actor, actor, nowUTC, nowUTC,
		)
		return err
	}
	if err := insertLot(ledger.BucketPaid, debitPlan.PaidUsedMinor, debitPlan.PaidUsedMicroUSD, nextAcc.PaidMinor); err != nil {
		return StoredDrawBundle{}, nil, err
	}
	if err := insertLot(ledger.BucketFree, debitPlan.FreeUsedMinor, debitPlan.FreeUsedMicroUSD, nextAcc.FreeMinor); err != nil {
		return StoredDrawBundle{}, nil, err
	}
	if err := insertLot(ledger.BucketFreeLocked, debitPlan.FreeLockedUsedMinor, debitPlan.FreeLockedUsedMicroUSD, nextAcc.FreeLockedMinor); err != nil {
		return StoredDrawBundle{}, nil, err
	}

	// Advance seed nonce
	if _, err := tx.ExecContext(ctx, `
		UPDATE bd_user_fairness_seeds
		SET next_nonce = next_nonce + ?, version = version + 1, update_by = ?, updated_at = ?
		WHERE id = ? AND status = 'ACTIVE' AND is_delete = 0`,
		qty, actor, nowUTC, seed.ID,
	); err != nil {
		return StoredDrawBundle{}, nil, err
	}

	// Insert immutable br_pack_draw_orders
	_, err = tx.ExecContext(ctx, `
		INSERT INTO br_pack_draw_orders (
			id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name,
			pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity,
			currency, unit_price_minor, total_price_minor, total_price_micro_usd, fx_rate_snapshot_id,
			paid_debit_minor, paid_debit_micro_usd, free_debit_minor, free_debit_micro_usd,
			free_locked_debit_minor, free_locked_debit_micro_usd, fresh_paid_used_minor,
			granted_lineage, server_seed_hash, client_seed, nonce_start, algo_id, idempotency_key,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		p.OrderID, p.OrderNo, siteCode, p.Input.UserID, p.Preload.PackID, targetPack.PackCode, targetPack.DisplayName,
		p.Preload.PoolVersionID, p.Preload.PoolVersionNo, p.Preload.PoolHash, seed.ID, p.Input.Quantity,
		homeCurrency, p.Input.ExpectedUnitPriceMinor, uint64(totalPriceMinor), totalDebitMicroUSD, fxSnapID,
		uint64(debitPlan.PaidUsedMinor), debitPlan.PaidUsedMicroUSD, uint64(debitPlan.FreeUsedMinor), debitPlan.FreeUsedMicroUSD,
		uint64(debitPlan.FreeLockedUsedMinor), debitPlan.FreeLockedUsedMicroUSD, uint64(debitPlan.FreshPaidUsedMinor),
		string(debitPlan.GrantedLineage), seed.ServerSeedHash, seed.ClientSeed, nonceStart, margin.FairnessAlgoID, p.Input.IdempotencyKey,
		actor, actor, nowUTC, nowUTC,
	)
	if err != nil {
		if isIdemDupErr(err) {
			return StoredDrawBundle{}, nil, errDuplicateIdemRace
		}
		return StoredDrawBundle{}, nil, err
	}

	// Insert br_vault_items with frozen contract FMV, caps, site-configurable ship deadline (default 7d) & 0-JOIN snapshot
	shipDays := p.Preload.MarginPolicy.ShipDeadlineDays
	if shipDays < siteconfig.MinShipDeadlineDays || shipDays > siteconfig.MaxShipDeadlineDays {
		shipDays = siteconfig.DefaultShipDeadlineDays
	}
	shipDeadline := nowUTC.Add(time.Duration(shipDays) * 24 * time.Hour).Truncate(time.Microsecond)
	releaseUnlocked := !isUnUnlockedFreeLocked
	releaseUnlockedInt := 0
	if releaseUnlocked {
		releaseUnlockedInt = 1
	}

	vaultItems := make([]vaultdisp.VaultItem, 0, len(hits))
	for i, h := range hits {
		sku, ok := p.Preload.SKUs[h.Item.SKUID]
		if !ok {
			return StoredDrawBundle{}, nil, fmt.Errorf("draw: missing SKU metadata for %s", h.Item.SKUID)
		}
		snap, snapJSON, err := vaultdisp.BuildItemSnapshot(sku)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		fmvMinor, maxCashMinor, maxCreditMinor, err := resolveItemLocalCaps(h.Item, homeCurrency, p.Preload.Site.DisplayDecimals, p.Preload.FXRate, p.Preload.MarginPolicy)
		if err != nil {
			return StoredDrawBundle{}, nil, err
		}
		var holdsPhys, holdsQuota int
		if h.Item.SupplySource == warehouse.SupplySourceInVault {
			holdsPhys = 1
		} else {
			holdsQuota = 1
		}
		vID := p.ItemIDs[i]
		vNo := p.ItemNos[i]
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO br_vault_items (
				id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
				sku_code, sku_name, ip_code, sku_type,
				source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
				supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
				status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
				currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
				compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
				item_snapshot_json, disposed_ref, disposed_at, version,
				is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'KEPT', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, '', NULL, 1, 0, ?, ?, ?, ?)`,
			vID, vNo, siteCode, p.Input.UserID, h.Item.SKUID, h.Item.WarehouseID,
			sku.SKUCode, sku.DisplayName, sku.IPCode, string(sku.SKUType),
			p.OrderID, p.Preload.PoolVersionID, seed.ID, h.Item.TierCode, h.TicketNo, h.Nonce,
			string(h.Item.SupplySource), h.Item.QuotaRevision, holdsPhys, holdsQuota,
			string(debitPlan.GrantedLineage), releaseUnlockedInt, shipDeadline,
			homeCurrency, fmvMinor, maxCashMinor, maxCreditMinor,
			h.Item.CompiledMaxCashMicroUSD, h.Item.OutOfStockCompMicroUSD,
			string(snapJSON), actor, actor, nowUTC, nowUTC,
		); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		if err := deadline.Schedule(ctx, tx, r.deadlineGen, deadline.Vault, siteCode, vID, shipDeadline, actor); err != nil {
			return StoredDrawBundle{}, nil, err
		}
		// S3.4: Append zero-PII public pull feed row (never stores user_id, email, IP, internal_condition, or cert_number)
		if i < len(p.FeedIDs) && p.FeedIDs[i] > 0 {
			displayMetaJSON, _ := json.Marshal(map[string]any{
				"delivery_mode":    snap.DeliveryMode,
				"card_render_mode": snap.CardRenderMode,
				"grade_entity":     snap.GradeEntity,
				"grade_score":      snap.GradeScore,
				"grade_label":      snap.GradeLabel,
				"attributes":       snap.Attributes,
			})
			renderMode := string(snap.CardRenderMode)
			if renderMode == "" {
				renderMode = "PLAIN_RAW"
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO br_public_pull_feed (
					id, site_code, draw_order_id, draw_seq, masked_player_uid,
					pack_id, pack_name, sku_id, sku_name, ip_code, sku_type,
					card_render_mode, front_image_url, display_meta_json,
					tier_code, currency, fmv_minor, pulled_at,
					is_delete, create_by, update_by, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'sys:draw', 'sys:draw', ?, ?)`,
				p.FeedIDs[i], siteCode, p.OrderID, uint8(i), maskPublicUID(p.Input.UserPublicUID),
				p.Preload.PackID, targetPack.DisplayName, h.Item.SKUID, sku.DisplayName, sku.IPCode, string(sku.SKUType),
				renderMode, snap.FrontImageURL, string(displayMetaJSON),
				h.Item.TierCode, homeCurrency, fmvMinor, nowUTC,
				nowUTC, nowUTC,
			); err != nil {
				return StoredDrawBundle{}, nil, err
			}
		}
		vaultItems = append(vaultItems, vaultdisp.VaultItem{
			ID:                      vID,
			ItemNo:                  vNo,
			SiteCode:                siteCode,
			OwnerUserID:             p.Input.UserID,
			SKUID:                   h.Item.SKUID,
			WarehouseID:             h.Item.WarehouseID,
			SKUCode:                 sku.SKUCode,
			SKUName:                 sku.DisplayName,
			IPCode:                  sku.IPCode,
			SKUType:                 sku.SKUType,
			SourceDrawID:            p.OrderID,
			SourcePoolVersionID:     p.Preload.PoolVersionID,
			FairnessSeedID:          seed.ID,
			TierCode:                h.Item.TierCode,
			TicketNo:                h.TicketNo,
			DrawNonce:               h.Nonce,
			SupplySource:            h.Item.SupplySource,
			QuotaRevision:           h.Item.QuotaRevision,
			HoldsPhysicalStock:      holdsPhys == 1,
			HoldsPreorderQuota:      holdsQuota == 1,
			Status:                  vaultdisp.StatusKept,
			OriginLineage:           debitPlan.GrantedLineage,
			ReleaseUnlocked:         releaseUnlocked,
			ShipDeadlineAt:          shipDeadline,
			ShipExpired:             false,
			Currency:                homeCurrency,
			FrozenFMVMinor:          fmvMinor,
			CompiledMaxCashMinor:    maxCashMinor,
			CompiledMaxCreditMinor:  maxCreditMinor,
			CompiledMaxCashMicroUSD: h.Item.CompiledMaxCashMicroUSD,
			OutOfStockCompMicroUSD:  h.Item.OutOfStockCompMicroUSD,
			ItemSnapshotJSON:        snapJSON,
			Version:                 1,
			CreateBy:                actor,
			UpdateBy:                actor,
			CreatedAt:               nowUTC,
			UpdatedAt:               nowUTC,
		})
	}

	// Transactional Outbox event PACK_DRAWN (zero PII; enriched for S6.3 zero-lookup reporting)
	outboxItems := make([]map[string]any, 0, len(vaultItems))
	var totalFMVMinor int64
	var theoCostMicroUSD int64
	for _, vi := range vaultItems {
		totalFMVMinor += int64(vi.FrozenFMVMinor)
		itemCost := int64(vi.CompiledMaxCashMicroUSD)
		if int64(vi.OutOfStockCompMicroUSD) > itemCost {
			itemCost = int64(vi.OutOfStockCompMicroUSD)
		}
		theoCostMicroUSD += itemCost
		outboxItems = append(outboxItems, map[string]any{
			"vault_item_id":    vi.ID.String(),
			"sku_id":           vi.SKUID.String(),
			"sku_code":         vi.SKUCode,
			"tier_code":        vi.TierCode,
			"ticket_no":        vi.TicketNo,
			"frozen_fmv_minor": vi.FrozenFMVMinor,
		})
	}
	outboxPayload, _ := json.Marshal(map[string]any{
		"draw_order_id":           p.OrderID.String(),
		"order_no":                p.OrderNo,
		"site_code":               siteCode,
		"user_public_uid":         p.Input.UserPublicUID,
		"pack_id":                 p.Preload.PackID.String(),
		"pack_code":               targetPack.PackCode,
		"pack_display_name":       targetPack.DisplayName,
		"pool_version_id":         p.Preload.PoolVersionID.String(),
		"pool_version_no":         p.Preload.PoolVersionNo,
		"quantity":                p.Input.Quantity,
		"currency":                homeCurrency,
		"total_price_minor":       totalPriceMinor,
		"total_price_micro_usd":   totalDebitMicroUSD,
		"paid_debit_minor":        debitPlan.PaidUsedMinor,
		"free_debit_minor":        debitPlan.FreeUsedMinor,
		"free_locked_debit_minor": debitPlan.FreeLockedUsedMinor,
		"total_fmv_minor":         totalFMVMinor,
		"theo_cost_micro_usd":     theoCostMicroUSD,
		"granted_lineage":         string(debitPlan.GrantedLineage),
		"items":                   outboxItems,
	})
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'PACK_DRAW', ?, 'PACK_DRAWN', ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
		p.OutboxID, siteCode, p.OrderID.String(), "outbox:pack_drawn:"+p.OrderID.String(),
		string(outboxPayload), nowUTC, actor, actor, nowUTC, nowUTC,
	); err != nil {
		return StoredDrawBundle{}, nil, err
	}

	if err := tx.Commit(); err != nil {
		return StoredDrawBundle{}, nil, err
	}

	playable, _ := nextAcc.PlayableBalanceMinor()
	order := DrawOrder{
		ID:                      p.OrderID,
		OrderNo:                 p.OrderNo,
		SiteCode:                siteCode,
		UserID:                  p.Input.UserID,
		PackID:                  p.Preload.PackID,
		PackCode:                targetPack.PackCode,
		PackDisplayName:         targetPack.DisplayName,
		PoolVersionID:           p.Preload.PoolVersionID,
		PoolVersionNo:           p.Preload.PoolVersionNo,
		PoolHash:                p.Preload.PoolHash,
		FairnessSeedID:          seed.ID,
		Quantity:                p.Input.Quantity,
		Currency:                homeCurrency,
		UnitPriceMinor:          p.Input.ExpectedUnitPriceMinor,
		TotalPriceMinor:         uint64(totalPriceMinor),
		TotalPriceMicroUSD:      totalDebitMicroUSD,
		FXRateSnapshotID:        fxSnapPtr,
		PaidDebitMinor:          uint64(debitPlan.PaidUsedMinor),
		PaidDebitMicroUSD:       debitPlan.PaidUsedMicroUSD,
		FreeDebitMinor:          uint64(debitPlan.FreeUsedMinor),
		FreeDebitMicroUSD:       debitPlan.FreeUsedMicroUSD,
		FreeLockedDebitMinor:    uint64(debitPlan.FreeLockedUsedMinor),
		FreeLockedDebitMicroUSD: debitPlan.FreeLockedUsedMicroUSD,
		FreshPaidUsedMinor:      uint64(debitPlan.FreshPaidUsedMinor),
		GrantedLineage:          debitPlan.GrantedLineage,
		ServerSeedHash:          seed.ServerSeedHash,
		ClientSeed:              seed.ClientSeed,
		NonceStart:              nonceStart,
		AlgoID:                  margin.FairnessAlgoID,
		IdempotencyKey:          p.Input.IdempotencyKey,
		CreatedAt:               nowUTC,
	}
	return StoredDrawBundle{
		Order:       order,
		Items:       vaultItems,
		WalletMinor: playable,
		Currency:    homeCurrency,
		DisplaySym:  p.Preload.Site.DisplaySymbol,
		DisplayDec:  p.Preload.Site.DisplayDecimals,
		Replayed:    false,
	}, nil, nil
}

var errDuplicateIdemRace = errors.New("draw: concurrent duplicate idempotency_key insert")

// HaltPoolsForDepletedSKU runs in an independent short transaction AFTER a rolled-back stock-out draw
// so the pool halt & risk alert persist even though the player's draw rolled back cleanly (T0-4).
// P0-3 & P0-4: Halts ACTIVE pools (clearing active_pool_version_id, bumping revision, setting listings is_published=0),
// revokes lingering SUPERSEDED 30s grace windows, and ONLY inserts sys_risk_alerts when >= 1 version was actually halted/revoked.
func (r *MySQLRepository) HaltPoolsForDepletedSKU(ctx context.Context, target StockOutTarget, siteCode string, alertID idgen.ID, actor string, nowUTC time.Time) error {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	nowUTC = nowUTC.UTC()
	rows, err := tx.QueryContext(ctx, `
		SELECT v.id, v.pack_id, v.status
		FROM bd_pool_version_items i
		INNER JOIN bd_pool_versions v ON v.id = i.pool_version_id
		WHERE i.warehouse_id = ? AND i.sku_id = ? AND i.is_delete = 0 AND v.is_delete = 0
		  AND (v.status = 'ACTIVE' OR (v.status = 'SUPERSEDED' AND v.superseded_grace_until IS NOT NULL AND v.superseded_grace_until > ?))`,
		target.WarehouseID, target.SKUID, nowUTC)
	if err != nil {
		return err
	}
	packSet := make(map[idgen.ID]bool)
	verSet := make(map[idgen.ID]bool)
	affected := make(map[idgen.ID]affectedPoolInfo)
	for rows.Next() {
		var vid, pid idgen.ID
		var st string
		if err := rows.Scan(&vid, &pid, &st); err != nil {
			_ = rows.Close()
			return err
		}
		packSet[pid] = true
		verSet[vid] = true
		affected[vid] = affectedPoolInfo{PoolVersionID: vid, PackID: pid, Status: packstudio.PoolStatus(st)}
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return err
	}
	_ = rows.Close()

	if len(verSet) == 0 {
		// P0-3: No live/graced pool was affected -> do NOT spam sys_risk_alerts
		return nil
	}

	// T0-1 Layer 4 ascending order: bd_packs(id ASC) -> bd_pack_site_listings(pack_id ASC, site_code ASC) -> bd_pool_versions(id ASC)
	pIDs := sortedIDs(packSet)
	pPh, pArgs := inPlaceholders(pIDs)
	pRows, err := tx.QueryContext(ctx, `
		SELECT id, active_pool_version_id FROM bd_packs
		WHERE id IN (`+pPh+`) AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, pArgs...)
	if err != nil {
		return err
	}
	activeByPack := make(map[idgen.ID]idgen.ID)
	for pRows.Next() {
		var pid idgen.ID
		var act sql.NullInt64
		if err := pRows.Scan(&pid, &act); err != nil {
			_ = pRows.Close()
			return err
		}
		if act.Valid && act.Int64 > 0 {
			activeByPack[pid] = idgen.ID(act.Int64)
		}
	}
	_ = pRows.Close()

	// Lock bd_pack_site_listings in ascending (pack_id, site_code) order
	lRows, err := tx.QueryContext(ctx, `
		SELECT pack_id, site_code FROM bd_pack_site_listings
		WHERE pack_id IN (`+pPh+`) AND is_delete = 0
		ORDER BY pack_id ASC, site_code ASC FOR UPDATE`, pArgs...)
	if err != nil {
		return err
	}
	for lRows.Next() {
	}
	_ = lRows.Close()

	// Lock bd_pool_versions in ascending id order and read live statuses
	vIDs := sortedIDs(verSet)
	vPh, vArgs := inPlaceholders(vIDs)
	vRows, err := tx.QueryContext(ctx, `
		SELECT id, status, superseded_grace_until FROM bd_pool_versions
		WHERE id IN (`+vPh+`) AND is_delete = 0
		ORDER BY id ASC FOR UPDATE`, vArgs...)
	if err != nil {
		return err
	}
	activeVerIDs := make([]idgen.ID, 0)
	supersededVerIDs := make([]idgen.ID, 0)
	haltedPackSet := make(map[idgen.ID]bool)
	for vRows.Next() {
		var vid idgen.ID
		var st string
		var grace sql.NullTime
		if err := vRows.Scan(&vid, &st, &grace); err != nil {
			_ = vRows.Close()
			return err
		}
		info := affected[vid]
		switch packstudio.PoolStatus(st) {
		case packstudio.PoolStatusActive:
			activeVerIDs = append(activeVerIDs, vid)
			if activeByPack[info.PackID] == vid {
				haltedPackSet[info.PackID] = true
			}
		case packstudio.PoolStatusSuperseded:
			if grace.Valid && grace.Time.UTC().After(nowUTC) {
				supersededVerIDs = append(supersededVerIDs, vid)
			}
		}
	}
	_ = vRows.Close()

	if len(activeVerIDs)+len(supersededVerIDs) == 0 {
		return nil
	}

	if len(activeVerIDs) > 0 {
		aPh, aArgs := inPlaceholders(activeVerIDs)
		updArgs := append([]any{target.Reason, actor, nowUTC}, aArgs...)
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_pool_versions
			SET status = 'DISABLED_RISK', superseded_grace_until = NULL,
			    halt_reason = ?, manual_resume_required = 1, update_by = ?, updated_at = ?
			WHERE id IN (`+aPh+`) AND status = 'ACTIVE' AND is_delete = 0`, updArgs...); err != nil {
			return err
		}
	}
	if len(supersededVerIDs) > 0 {
		sPh, sArgs := inPlaceholders(supersededVerIDs)
		updArgs := append([]any{target.Reason, actor, nowUTC}, sArgs...)
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_pool_versions
			SET superseded_grace_until = NULL, halt_reason = ?, update_by = ?, updated_at = ?
			WHERE id IN (`+sPh+`) AND status = 'SUPERSEDED' AND is_delete = 0`, updArgs...); err != nil {
			return err
		}
	}
	if len(haltedPackSet) > 0 {
		hPackIDs := sortedIDs(haltedPackSet)
		hPh, hArgs := inPlaceholders(hPackIDs)
		pUpdArgs := append([]any{actor, nowUTC}, hArgs...)
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_packs
			SET status = 'DISABLED_RISK', active_pool_version_id = NULL, revision = revision + 1,
			    update_by = ?, updated_at = ?
			WHERE id IN (`+hPh+`) AND is_delete = 0`, pUpdArgs...); err != nil {
			return err
		}
		lUpdArgs := append([]any{nowUTC, target.Reason, actor, nowUTC}, hArgs...)
		if _, err := tx.ExecContext(ctx, `
			UPDATE bd_pack_site_listings
			SET is_published = 0, unpublished_at = ?, unpublish_reason = ?, update_by = ?, updated_at = ?
			WHERE pack_id IN (`+hPh+`) AND is_published = 1 AND is_delete = 0`, lUpdArgs...); err != nil {
			return err
		}
	}

	payload, _ := json.Marshal(map[string]any{
		"trigger":              "STOCK_OUT_HARD_STOP",
		"warehouse_id":         target.WarehouseID.String(),
		"sku_id":               target.SKUID.String(),
		"supply_source":        target.SupplySource,
		"reason":               target.Reason,
		"halted_active_pools":  len(activeVerIDs),
		"revoked_graced_pools": len(supersededVerIDs),
	})
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO sys_risk_alerts (
			id, site_code, category, severity, ref_type, ref_id, detail_json, status,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'LOW_STOCK_STOP', 'CRITICAL', 'SKU', ?, ?, 'OPEN', 0, ?, ?, ?, ?)`,
		alertID, strings.ToUpper(strings.TrimSpace(siteCode)),
		fmt.Sprintf("wh:%s:sku:%s", target.WarehouseID.String(), target.SKUID.String()),
		string(payload), actor, actor, nowUTC, nowUTC,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *MySQLRepository) GetDrawFairnessData(ctx context.Context, userID, drawID idgen.ID, orderNo string) (FairnessQueryData, error) {
	column, value := "id", any(drawID)
	if orderNo != "" {
		column, value = "order_no", orderNo
	}
	o, err := scanDrawOrder(r.db.QueryRowContext(ctx, `
		SELECT `+orderSelectCols+` FROM br_pack_draw_orders
		WHERE `+column+` = ? AND user_id = ? AND is_delete = 0
		LIMIT 1`, value, userID))
	if errors.Is(err, sql.ErrNoRows) {
		return FairnessQueryData{}, ErrDrawNotFound
	}
	if err != nil {
		return FairnessQueryData{}, err
	}
	seed, err := scanSeed(r.db.QueryRowContext(ctx, `
		SELECT `+seedSelectCols+` FROM bd_user_fairness_seeds
		WHERE id = ? AND is_delete = 0 LIMIT 1`, o.FairnessSeedID))
	if err != nil {
		return FairnessQueryData{}, err
	}
	var totalWeight int64
	if err := r.db.QueryRowContext(ctx, `SELECT total_weight FROM bd_pool_versions WHERE id = ? AND is_delete = 0 LIMIT 1`, o.PoolVersionID).Scan(&totalWeight); err != nil {
		return FairnessQueryData{}, err
	}

	pRows, err := r.db.QueryContext(ctx, `
		SELECT i.id, i.pool_version_id, i.sku_id, i.warehouse_id, i.tier_code, i.weight, i.ticket_start, i.ticket_end,
		       s.sku_code, s.display_name
		FROM bd_pool_version_items i
		INNER JOIN bd_skus s ON s.id = i.sku_id
		WHERE i.pool_version_id = ? AND i.is_delete = 0
		ORDER BY i.ticket_start ASC`, o.PoolVersionID)
	if err != nil {
		return FairnessQueryData{}, err
	}
	defer func() { _ = pRows.Close() }()

	poolItems := make([]packstudio.PoolVersionItem, 0)
	skuNames := make(map[idgen.ID]struct{ Code, Name string })
	for pRows.Next() {
		var it packstudio.PoolVersionItem
		var code, name string
		if err := pRows.Scan(&it.ID, &it.PoolVersionID, &it.SKUID, &it.WarehouseID, &it.TierCode, &it.Weight, &it.TicketStart, &it.TicketEnd, &code, &name); err != nil {
			return FairnessQueryData{}, err
		}
		it.SKUCode = code
		it.SKUDisplayName = name
		poolItems = append(poolItems, it)
		skuNames[it.SKUID] = struct{ Code, Name string }{Code: code, Name: name}
	}
	if err := pRows.Err(); err != nil {
		return FairnessQueryData{}, err
	}

	vItems, err := loadVaultItemsByDrawQ(ctx, r.db, o.ID)
	if err != nil {
		return FairnessQueryData{}, err
	}
	return FairnessQueryData{
		Order:       o,
		Seed:        seed,
		PoolItems:   poolItems,
		SKUNames:    skuNames,
		VaultItems:  vItems,
		TotalWeight: totalWeight,
	}, nil
}

func findPoolItemByTicket(items []packstudio.PoolVersionItem, ticket int64) (packstudio.PoolVersionItem, bool) {
	lo, hi := 0, len(items)-1
	for lo <= hi {
		mid := lo + (hi-lo)/2
		it := items[mid]
		if ticket < it.TicketStart {
			hi = mid - 1
		} else if ticket > it.TicketEnd {
			lo = mid + 1
		} else {
			return it, true
		}
	}
	return packstudio.PoolVersionItem{}, false
}

func sortedIDs(set map[idgen.ID]bool) []idgen.ID {
	out := make([]idgen.ID, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

func inPlaceholders(ids []idgen.ID) (string, []any) {
	ph := make([]string, len(ids))
	args := make([]any, len(ids))
	for i, id := range ids {
		ph[i] = "?"
		args[i] = id
	}
	return strings.Join(ph, ","), args
}

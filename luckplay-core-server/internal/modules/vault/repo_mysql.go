package vault

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

type MySQLRepository struct {
	db        *sql.DB
	vaultDisp *vaultdisp.Service
}

func NewMySQLRepository(db *sql.DB, vd *vaultdisp.Service) *MySQLRepository {
	if vd == nil {
		vd = vaultdisp.NewService()
	}
	return &MySQLRepository{db: db, vaultDisp: vd}
}

func (r *MySQLRepository) beginRC(ctx context.Context) (*sql.Tx, error) {
	return r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
}

func uint64ToInt64Checked(v uint64) (int64, error) {
	if v > math.MaxInt64 {
		return 0, errors.New("vault: uint64 exceeds int64 max")
	}
	return int64(v), nil
}

func checkedAddInt64(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, errors.New("vault: int64 arithmetic overflow")
	}
	return a + b, nil
}

func pow10Big(decimals int) *big.Int {
	if decimals < 0 {
		decimals = 0
	}
	res := big.NewInt(1)
	ten := big.NewInt(10)
	for i := 0; i < decimals; i++ {
		res.Mul(res, ten)
	}
	return res
}

// convertLocalMinorToMicroUSD converts local minor amount to micro_usd using pure *big.Int (T0-2 zero float).
// Falls back to the item's frozen cash-cap ratio if no FX row exists (always >= 1 micro_usd when minor > 0).
func convertLocalMinorToMicroUSD(amountMinor int64, currency string, decimals int, fx *FXSnapshot, fallbackCashMinor, fallbackCashMicroUSD int64) (int64, error) {
	if amountMinor <= 0 {
		return 0, nil
	}
	if strings.EqualFold(currency, "USD") {
		num := new(big.Int).Mul(big.NewInt(amountMinor), big.NewInt(1_000_000))
		den := pow10Big(decimals)
		q := new(big.Int).Quo(num, den)
		if q.Sign() <= 0 {
			return 1, nil
		}
		if !q.IsInt64() {
			return 0, errors.New("vault: micro_usd overflow")
		}
		return q.Int64(), nil
	}
	if fx != nil && fx.SellRateMicro > 0 {
		// Conservative local -> micro_usd valuation using sell_rate_micro (higher local/USD -> lower micro_usd), min 1.
		// micro_usd = (amountMinor * 10^12) / (10^decimals * sell_rate_micro)
		num := new(big.Int).Mul(big.NewInt(amountMinor), big.NewInt(1_000_000_000_000))
		den := new(big.Int).Mul(pow10Big(decimals), big.NewInt(fx.SellRateMicro))
		q := new(big.Int).Quo(num, den)
		if q.Sign() <= 0 {
			return 1, nil
		}
		if !q.IsInt64() {
			return 0, errors.New("vault: micro_usd overflow")
		}
		return q.Int64(), nil
	}
	if fallbackCashMinor > 0 && fallbackCashMicroUSD > 0 {
		num := new(big.Int).Mul(big.NewInt(amountMinor), big.NewInt(fallbackCashMicroUSD))
		q := new(big.Int).Quo(num, big.NewInt(fallbackCashMinor))
		if q.Sign() <= 0 {
			return 1, nil
		}
		if !q.IsInt64() {
			return 0, errors.New("vault: micro_usd overflow")
		}
		return q.Int64(), nil
	}
	return 1, nil
}

func (r *MySQLRepository) LoadSiteDisplayMeta(ctx context.Context, siteCode string) (SiteDisplayMeta, error) {
	var m SiteDisplayMeta
	err := r.db.QueryRowContext(ctx, `
		SELECT site_code, currency, display_decimals, display_symbol
		FROM cnf_sites
		WHERE site_code = ? AND is_delete = 0`, siteCode).Scan(
		&m.SiteCode, &m.Currency, &m.DisplayDecimals, &m.DisplaySymbol,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return SiteDisplayMeta{}, fmt.Errorf("%w: site %q not configured", ErrSiteMismatch, siteCode)
	}
	return m, err
}

func (r *MySQLRepository) LoadEffectiveFX(ctx context.Context, siteCode string, nowUTC time.Time) (*FXSnapshot, error) {
	var fx FXSnapshot
	err := r.db.QueryRowContext(ctx, `
		SELECT id, buy_rate_micro, sell_rate_micro
		FROM cnf_fx_rate_versions
		WHERE site_code = ? AND is_delete = 0 AND effective_at <= ?
		ORDER BY effective_at DESC, version DESC
		LIMIT 1`, siteCode, nowUTC.UTC()).Scan(&fx.ID, &fx.BuyRateMicro, &fx.SellRateMicro)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &fx, nil
}

const vaultItemListCols = `
	id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
	sku_code, sku_name, ip_code, sku_type,
	source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
	supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
	status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
	currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
	compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
	item_snapshot_json, disposed_ref, disposed_at, version,
	create_by, update_by, created_at, updated_at`

func (r *MySQLRepository) ListVaultItems(ctx context.Context, filter VaultListFilter) ([]vaultdisp.VaultItem, string, bool, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}

	where := []string{"site_code = ?", "owner_user_id = ?", "is_delete = 0"}
	args := []any{filter.SiteCode, filter.UserID}

	if filter.Status != "" && filter.Status != "ALL" {
		where = append(where, "status = ?")
		args = append(args, filter.Status)
	}
	if filter.IPCode != "" {
		where = append(where, "ip_code = ?")
		args = append(args, filter.IPCode)
	}
	if filter.SKUType != "" {
		where = append(where, "sku_type = ?")
		args = append(args, filter.SKUType)
	}
	if filter.TierCode != "" {
		where = append(where, "tier_code = ?")
		args = append(args, filter.TierCode)
	}
	if filter.Query != "" {
		like := "%" + filter.Query + "%"
		where = append(where, "(sku_name LIKE ? OR sku_code LIKE ?)")
		args = append(args, like, like)
	}

	sortMode := filter.Sort
	if sortMode == "" {
		sortMode = "newest"
	}

	orderBy := "id DESC"
	switch sortMode {
	case "newest":
		if filter.Cursor != "" {
			cid, err := idgen.ParseID(filter.Cursor)
			if err != nil {
				return nil, "", false, fmt.Errorf("%w: invalid cursor", ErrInvalidInput)
			}
			where = append(where, "id < ?")
			args = append(args, cid)
		}
		orderBy = "id DESC"
	case "fmv_desc":
		if filter.Cursor != "" {
			fmv, cid, err := parseCompositeCursor(filter.Cursor)
			if err != nil {
				return nil, "", false, fmt.Errorf("%w: invalid fmv_desc cursor", ErrInvalidInput)
			}
			where = append(where, "(frozen_fmv_minor < ? OR (frozen_fmv_minor = ? AND id < ?))")
			args = append(args, fmv, fmv, cid)
		}
		orderBy = "frozen_fmv_minor DESC, id DESC"
	case "fmv_asc":
		if filter.Cursor != "" {
			fmv, cid, err := parseCompositeCursor(filter.Cursor)
			if err != nil {
				return nil, "", false, fmt.Errorf("%w: invalid fmv_asc cursor", ErrInvalidInput)
			}
			where = append(where, "(frozen_fmv_minor > ? OR (frozen_fmv_minor = ? AND id < ?))")
			args = append(args, fmv, fmv, cid)
		}
		orderBy = "frozen_fmv_minor ASC, id DESC"
	default:
		return nil, "", false, fmt.Errorf("%w: unsupported sort %q", ErrInvalidInput, sortMode)
	}

	args = append(args, limit+1)
	query := `SELECT ` + vaultItemListCols + ` FROM br_vault_items WHERE ` + strings.Join(where, " AND ") + ` ORDER BY ` + orderBy + ` LIMIT ?`
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]vaultdisp.VaultItem, 0, limit+1)
	for rows.Next() {
		it, err := vaultdisp.ScanVaultItem(rows)
		if err != nil {
			return nil, "", false, err
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, err
	}

	hasMore := false
	if len(items) > limit {
		hasMore = true
		items = items[:limit]
	}
	nextCursor := ""
	if hasMore && len(items) > 0 {
		last := items[len(items)-1]
		switch sortMode {
		case "fmv_desc", "fmv_asc":
			nextCursor = fmt.Sprintf("%d:%s", last.FrozenFMVMinor, last.ID.String())
		default:
			nextCursor = last.ID.String()
		}
	}
	return items, nextCursor, hasMore, nil
}

func parseCompositeCursor(raw string) (int64, idgen.ID, error) {
	fmvPart, idPart, ok := strings.Cut(raw, ":")
	if !ok {
		return 0, 0, errors.New("missing separator")
	}
	fmv, err := strconv.ParseInt(fmvPart, 10, 64)
	if err != nil || fmv < 0 {
		return 0, 0, errors.New("invalid fmv")
	}
	cid, err := idgen.ParseID(idPart)
	if err != nil {
		return 0, 0, err
	}
	return fmv, cid, nil
}

func (r *MySQLRepository) GetVaultKeptSummary(ctx context.Context, siteCode string, userID idgen.ID) (int64, int64, int64, error) {
	var cnt int64
	var sumFMV, sumCredit sql.NullInt64
	err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(1), COALESCE(SUM(frozen_fmv_minor), 0), COALESCE(SUM(compiled_max_credit_minor), 0)
		FROM br_vault_items
		WHERE site_code = ? AND owner_user_id = ? AND status = 'KEPT' AND is_delete = 0`,
		siteCode, userID,
	).Scan(&cnt, &sumFMV, &sumCredit)
	if err != nil {
		return 0, 0, 0, err
	}
	return cnt, sumFMV.Int64, sumCredit.Int64, nil
}

const sellbackOrderSelectCols = `
	id, order_no, site_code, user_id, item_count, currency,
	total_fmv_minor, total_credit_minor,
	paid_credit_minor, free_credit_minor, free_locked_credit_minor,
	total_credit_micro_usd, fx_rate_snapshot_id,
	cover_sku_name, cover_front_image_url, idempotency_key, created_at`

func scanSellbackOrder(row interface{ Scan(...any) error }) (SellbackOrder, error) {
	var o SellbackOrder
	var fxID sql.NullInt64
	err := row.Scan(
		&o.ID, &o.OrderNo, &o.SiteCode, &o.UserID, &o.ItemCount, &o.Currency,
		&o.TotalFMVMinor, &o.TotalCreditMinor,
		&o.PaidCreditMinor, &o.FreeCreditMinor, &o.FreeLockedCreditMinor,
		&o.TotalCreditMicroUSD, &fxID,
		&o.CoverSKUName, &o.CoverFrontImageURL, &o.IdempotencyKey, &o.CreatedAt,
	)
	if err != nil {
		return SellbackOrder{}, err
	}
	if fxID.Valid && fxID.Int64 > 0 {
		v := idgen.ID(fxID.Int64)
		o.FXRateSnapshotID = &v
	}
	o.CreatedAt = o.CreatedAt.UTC()
	return o, nil
}

type queryRunner interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func loadSellbackByIdemQ(ctx context.Context, q queryRunner, userID idgen.ID, idempotencyKey string) (SellbackTxResult, bool, error) {
	o, err := scanSellbackOrder(q.QueryRowContext(ctx, `
		SELECT `+sellbackOrderSelectCols+`
		FROM br_sellback_orders
		WHERE user_id = ? AND idempotency_key = ? AND is_delete = 0`, userID, idempotencyKey))
	if errors.Is(err, sql.ErrNoRows) {
		return SellbackTxResult{}, false, nil
	}
	if err != nil {
		return SellbackTxResult{}, false, err
	}
	rows, err := q.QueryContext(ctx, `
		SELECT vault_item_id
		FROM br_sellback_order_items
		WHERE sellback_order_id = ? AND is_delete = 0
		ORDER BY vault_item_id ASC`, o.ID)
	if err != nil {
		return SellbackTxResult{}, false, err
	}
	defer func() { _ = rows.Close() }()
	var itemIDs []idgen.ID
	for rows.Next() {
		var vid idgen.ID
		if err := rows.Scan(&vid); err != nil {
			return SellbackTxResult{}, false, err
		}
		itemIDs = append(itemIDs, vid)
	}
	if err := rows.Err(); err != nil {
		return SellbackTxResult{}, false, err
	}

	var paid, free, freeLocked int64
	_ = q.QueryRowContext(ctx, `
		SELECT paid_balance_minor, free_balance_minor, free_locked_balance_minor
		FROM br_wallet_accounts WHERE user_id = ? AND is_delete = 0`, userID).Scan(&paid, &free, &freeLocked)

	return SellbackTxResult{
		Order:                o,
		ItemIDs:              itemIDs,
		PlayableBalanceMinor: paid + free + freeLocked,
	}, true, nil
}

func (r *MySQLRepository) FindSellbackByIdem(ctx context.Context, userID idgen.ID, idempotencyKey string) (SellbackTxResult, bool, error) {
	return loadSellbackByIdemQ(ctx, r.db, userID, idempotencyKey)
}

func assertSellbackIdemMatch(sortedReqIDs []idgen.ID, expectedCredit int64, res SellbackTxResult) error {
	if res.Order.TotalCreditMinor != expectedCredit || len(res.ItemIDs) != len(sortedReqIDs) {
		return ErrIdempotencyConflict
	}
	for i := range sortedReqIDs {
		if res.ItemIDs[i] != sortedReqIDs[i] {
			return ErrIdempotencyConflict
		}
	}
	return nil
}

func isSellbackDupErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062 && strings.Contains(me.Message, "uq_sellback_user_idem")
}

func isVaultItemDupSellbackErr(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == 1062 && strings.Contains(me.Message, "uq_sellback_item_vault")
}

type whSKUKey struct {
	WarehouseID idgen.ID
	SKUID       idgen.ID
}

type quotaReleaseKey struct {
	WarehouseID   idgen.ID
	SKUID         idgen.ID
	QuotaRevision uint32
}

// ExecuteSellbackTx executes atomic batch sellback following strict T0-1 lock order:
// Layer 1: bd_users(id) -> in-tx idempotency re-check -> br_wallet_accounts(user_id)
// Layer 3: br_vault_items(id ASC) -> Pass 1 br_inv_sku_supply_state(wh,sku ASC) -> Pass 2 br_inv_supply_ledger(wh,sku ASC) -> Pass 3 br_inv_futures_quota_ledger(wh,sku,rev ASC)
// Layer 5: br_treasury_solvency(site_code) -> br_rail_cover_buckets(site_code, rail ASC)
func (r *MySQLRepository) ExecuteSellbackTx(ctx context.Context, p SellbackTxParams) (SellbackTxResult, error) {
	tx, err := r.beginRC(ctx)
	if err != nil {
		return SellbackTxResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	nowUTC := p.NowUTC.UTC()
	actor := "usr:" + p.Input.UserPublicUID

	// =========================================================================
	// T0-1 LAYER 1: bd_users(id) -> in-tx idempotency re-check -> br_wallet_accounts(user_id)
	// =========================================================================
	var userSite, homeCurrency, activePrimaryRail string
	var firstDepCompleted, isFrozen int
	err = tx.QueryRowContext(ctx, `
		SELECT site_code, home_currency, first_deposit_completed, active_primary_rail, is_frozen
		FROM bd_users
		WHERE id = ? AND is_delete = 0
		FOR UPDATE`, p.Input.UserID).Scan(&userSite, &homeCurrency, &firstDepCompleted, &activePrimaryRail, &isFrozen)
	if errors.Is(err, sql.ErrNoRows) {
		return SellbackTxResult{}, ErrAccountFrozen
	}
	if err != nil {
		return SellbackTxResult{}, err
	}
	if isFrozen == 1 {
		return SellbackTxResult{}, ErrAccountFrozen
	}
	if p.Input.SiteCode != "" && userSite != p.Input.SiteCode {
		return SellbackTxResult{}, ErrSiteMismatch
	}

	// Serialized in-tx idempotency re-check under bd_users lock
	if existing, found, err := loadSellbackByIdemQ(ctx, tx, p.Input.UserID, p.Input.IdempotencyKey); err != nil {
		return SellbackTxResult{}, err
	} else if found {
		if err := assertSellbackIdemMatch(p.SortedItemIDs, p.Input.ExpectedTotalCreditMinor, existing); err != nil {
			return SellbackTxResult{}, err
		}
		if err := tx.Commit(); err != nil {
			return SellbackTxResult{}, err
		}
		return existing, nil
	}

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
		return SellbackTxResult{}, ErrWalletNotFound
	}
	if err != nil {
		return SellbackTxResult{}, err
	}
	acc.UserID = int64(accUID)
	acc.Currency = ledger.Currency(accCur)
	acc.FirstDepositCompleted = firstDepCompleted == 1
	acc.ActivePrimaryRail = ledger.Rail(activePrimaryRail)

	// P1-1: Resolve cooling-down rail strictly in T0-1 Layer 1 (after br_wallet_accounts, before Layer 3)
	// so sellback during deposit cooldown releases the exact rail bucket booked by draw (e.g. CRYPTO_USDT).
	resolvedPreferredRail := activePrimaryRail
	if resolvedPreferredRail != string(ledger.RailFiat) && resolvedPreferredRail != string(ledger.RailCryptoUSDT) {
		railRows, err := tx.QueryContext(ctx, `
			SELECT rail, cooling_minor, settled_remaining_minor
			FROM br_user_rail_net_deposits
			WHERE user_id = ? AND is_delete = 0
			ORDER BY rail ASC
			FOR UPDATE`, p.Input.UserID)
		if err != nil {
			return SellbackTxResult{}, err
		}
		var bestRail string
		var bestTotal int64 = -1
		for railRows.Next() {
			var rr string
			var cool, settled int64
			if err := railRows.Scan(&rr, &cool, &settled); err != nil {
				_ = railRows.Close()
				return SellbackTxResult{}, err
			}
			tot, err := checkedAddInt64(cool, settled)
			if err != nil {
				_ = railRows.Close()
				return SellbackTxResult{}, err
			}
			if tot > 0 && tot > bestTotal {
				bestTotal = tot
				bestRail = rr
			}
		}
		_ = railRows.Close()
		if err := railRows.Err(); err != nil {
			return SellbackTxResult{}, err
		}
		if bestRail == string(ledger.RailFiat) || bestRail == string(ledger.RailCryptoUSDT) {
			resolvedPreferredRail = bestRail
		} else {
			resolvedPreferredRail = string(ledger.RailFiat)
		}
	}

	// =========================================================================
	// T0-1 LAYER 3: br_vault_items(id ASC) -> state -> ledger -> futures_quota
	// =========================================================================
	items, err := r.vaultDisp.LockItemsForUpdate(ctx, tx, p.Input.UserID, p.SortedItemIDs)
	if err != nil {
		if errors.Is(err, vaultdisp.ErrItemNotFound) {
			return SellbackTxResult{}, ErrItemNotFound
		}
		if errors.Is(err, vaultdisp.ErrItemNotOwned) {
			return SellbackTxResult{}, ErrItemNotOwned
		}
		return SellbackTxResult{}, err
	}

	var totalFMVMinor, totalCreditMinor int64
	var paidCreditMinor, freeCreditMinor, freeLockedCreditMinor int64
	var paidCreditMicro, freeCreditMicro, freeLockedCreditMicro int64
	var releaseEligibleCeiling, releaseLockedPromoCeiling, releaseFuturesExposure int64

	// Track best representative cover card (highest FMV) for 0-JOIN order list
	var coverItem vaultdisp.VaultItem
	var coverSnap vaultdisp.ItemSnapshot

	nextAcc := acc
	disposedRef := "SELLBACK:" + p.OrderID.String()

	stateKeysSet := make(map[whSKUKey]bool)
	physReleaseCounts := make(map[whSKUKey]int64)
	quotaReleaseCounts := make(map[quotaReleaseKey]int64)
	releasedPhysicalCount := 0
	releasedPreorderCount := 0
	expiredNoReleaseCount := 0

	// First pass: validate EVERY item strictly before mutating any state (batch all-or-nothing)
	for _, it := range items {
		if it.SiteCode != userSite {
			return SellbackTxResult{}, ErrSiteMismatch
		}
		if it.Status != vaultdisp.StatusKept {
			return SellbackTxResult{}, fmt.Errorf("%w: item %s is %s", ErrItemNotKept, it.ItemNo, it.Status)
		}
		if it.Currency != homeCurrency {
			return SellbackTxResult{}, ErrSiteMismatch
		}
		if it.CompiledMaxCreditMinor == 0 || it.FrozenFMVMinor == 0 {
			return SellbackTxResult{}, ErrInvalidInput
		}
		fmvI64, err := uint64ToInt64Checked(it.FrozenFMVMinor)
		if err != nil {
			return SellbackTxResult{}, err
		}
		creditI64, err := uint64ToInt64Checked(it.CompiledMaxCreditMinor)
		if err != nil {
			return SellbackTxResult{}, err
		}
		if totalFMVMinor, err = checkedAddInt64(totalFMVMinor, fmvI64); err != nil {
			return SellbackTxResult{}, err
		}
		if totalCreditMinor, err = checkedAddInt64(totalCreditMinor, creditI64); err != nil {
			return SellbackTxResult{}, err
		}
	}

	if totalCreditMinor != p.Input.ExpectedTotalCreditMinor {
		return SellbackTxResult{}, fmt.Errorf("%w: expected %d got %d", ErrQuoteMismatch, p.Input.ExpectedTotalCreditMinor, totalCreditMinor)
	}

	// Second pass: transition each item via vaultdisp (T0-4 single-release bit) & accumulate bucket credits
	for i, it := range items {
		if i == 0 || it.FrozenFMVMinor > coverItem.FrozenFMVMinor {
			coverItem = it
		}
		wasExpired := it.ShipExpired || (!it.HoldsPhysicalStock && !it.HoldsPreorderQuota)
		_, delta, err := r.vaultDisp.TransitionAndReleaseOnce(ctx, tx, it, vaultdisp.StatusSoldBack, disposedRef, actor, nowUTC)
		if err != nil {
			if errors.Is(err, vaultdisp.ErrInvalidTransition) || errors.Is(err, vaultdisp.ErrVersionConflict) {
				return SellbackTxResult{}, ErrItemNotKept
			}
			return SellbackTxResult{}, err
		}

		if delta.ReleasedPhysicalStock {
			k := whSKUKey{WarehouseID: delta.WarehouseID, SKUID: delta.SKUID}
			stateKeysSet[k] = true
			physReleaseCounts[k]++
			releasedPhysicalCount++
		} else if delta.ReleasedPreorderQuota {
			k := whSKUKey{WarehouseID: delta.WarehouseID, SKUID: delta.SKUID}
			stateKeysSet[k] = true
			qk := quotaReleaseKey{WarehouseID: delta.WarehouseID, SKUID: delta.SKUID, QuotaRevision: delta.QuotaRevision}
			quotaReleaseCounts[qk]++
			releasedPreorderCount++
		} else if wasExpired {
			expiredNoReleaseCount++
		}

		// Compute micro_usd valuation for this item's credit using pure *big.Int
		creditMinorI64, err := uint64ToInt64Checked(it.CompiledMaxCreditMinor)
		if err != nil {
			return SellbackTxResult{}, err
		}
		cashMinorI64, err := uint64ToInt64Checked(it.CompiledMaxCashMinor)
		if err != nil {
			return SellbackTxResult{}, err
		}
		itemCreditMicro, err := convertLocalMinorToMicroUSD(
			creditMinorI64,
			homeCurrency,
			p.SiteMeta.DisplayDecimals,
			p.FXRate,
			cashMinorI64,
			it.CompiledMaxCashMicroUSD,
		)
		if err != nil {
			return SellbackTxResult{}, err
		}

		// Apply kernel T0-2 bucket isolation (PAID -> paid, FREE_POST_TOPUP -> free,
		// un-unlocked FREE_LOCKED -> free_locked; unlocked FREE_LOCKED -> free; NEVER increments fresh_paid!)
		var targetBucket ledger.Bucket
		nextAcc, targetBucket, err = ledger.ApplySellbackCredit(nextAcc, it.OriginLineage, creditMinorI64, itemCreditMicro)
		if err != nil {
			return SellbackTxResult{}, err
		}
		switch targetBucket {
		case ledger.BucketPaid:
			paidCreditMinor, err = checkedAddInt64(paidCreditMinor, creditMinorI64)
			if err != nil {
				return SellbackTxResult{}, err
			}
			paidCreditMicro, err = checkedAddInt64(paidCreditMicro, itemCreditMicro)
			if err != nil {
				return SellbackTxResult{}, err
			}
		case ledger.BucketFree:
			freeCreditMinor, err = checkedAddInt64(freeCreditMinor, creditMinorI64)
			if err != nil {
				return SellbackTxResult{}, err
			}
			freeCreditMicro, err = checkedAddInt64(freeCreditMicro, itemCreditMicro)
			if err != nil {
				return SellbackTxResult{}, err
			}
		case ledger.BucketFreeLocked:
			freeLockedCreditMinor, err = checkedAddInt64(freeLockedCreditMinor, creditMinorI64)
			if err != nil {
				return SellbackTxResult{}, err
			}
			freeLockedCreditMicro, err = checkedAddInt64(freeLockedCreditMicro, itemCreditMicro)
			if err != nil {
				return SellbackTxResult{}, err
			}
		}

		// Accumulate solvency cash-ceiling release
		if it.OriginLineage == ledger.LineageFreeLocked && !it.ReleaseUnlocked {
			releaseLockedPromoCeiling, err = checkedAddInt64(releaseLockedPromoCeiling, it.CompiledMaxCashMicroUSD)
		} else {
			releaseEligibleCeiling, err = checkedAddInt64(releaseEligibleCeiling, it.CompiledMaxCashMicroUSD)
		}
		if err != nil {
			return SellbackTxResult{}, err
		}
		// Only release unprocured futures exposure when this transition actually flipped holds_preorder_quota 1 -> 0
		if it.SupplySource == warehouse.SupplySourcePreorderQuota && delta.ReleasedPreorderQuota && it.OutOfStockCompMicroUSD > 0 {
			releaseFuturesExposure, err = checkedAddInt64(releaseFuturesExposure, it.OutOfStockCompMicroUSD)
			if err != nil {
				return SellbackTxResult{}, err
			}
		}
	}

	// Strictly 3-pass Layer 3 table lock order for inventory/quota release:
	// Pass 1: br_inv_sku_supply_state(warehouse_id, sku_id ASC)
	if len(stateKeysSet) > 0 {
		stateKeys := make([]whSKUKey, 0, len(stateKeysSet))
		for k := range stateKeysSet {
			stateKeys = append(stateKeys, k)
		}
		sort.Slice(stateKeys, func(i, j int) bool {
			if stateKeys[i].WarehouseID != stateKeys[j].WarehouseID {
				return stateKeys[i].WarehouseID < stateKeys[j].WarehouseID
			}
			return stateKeys[i].SKUID < stateKeys[j].SKUID
		})
		for _, k := range stateKeys {
			var dummy int
			err := tx.QueryRowContext(ctx, `
				SELECT 1 FROM br_inv_sku_supply_state
				WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
				FOR UPDATE`, k.WarehouseID, k.SKUID).Scan(&dummy)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return SellbackTxResult{}, err
			}
		}
	}

	// Pass 2: br_inv_supply_ledger(warehouse_id, sku_id ASC) — return granted_shippable -> pool_allocated_available
	if len(physReleaseCounts) > 0 {
		physKeys := make([]whSKUKey, 0, len(physReleaseCounts))
		for k := range physReleaseCounts {
			physKeys = append(physKeys, k)
		}
		sort.Slice(physKeys, func(i, j int) bool {
			if physKeys[i].WarehouseID != physKeys[j].WarehouseID {
				return physKeys[i].WarehouseID < physKeys[j].WarehouseID
			}
			return physKeys[i].SKUID < physKeys[j].SKUID
		})
		for _, k := range physKeys {
			qty := physReleaseCounts[k]
			var grantedShippable int64
			err := tx.QueryRowContext(ctx, `
				SELECT granted_shippable FROM br_inv_supply_ledger
				WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0
				FOR UPDATE`, k.WarehouseID, k.SKUID).Scan(&grantedShippable)
			if err != nil {
				return SellbackTxResult{}, fmt.Errorf("%w: lock supply ledger wh=%s sku=%s: %v", ErrInventoryInvariant, k.WarehouseID, k.SKUID, err)
			}
			if grantedShippable < qty {
				return SellbackTxResult{}, fmt.Errorf("%w: granted_shippable %d < release %d", ErrInventoryInvariant, grantedShippable, qty)
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_inv_supply_ledger
				SET granted_shippable = granted_shippable - ?,
				    pool_allocated_available = pool_allocated_available + ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE warehouse_id = ? AND sku_id = ? AND is_delete = 0`,
				qty, qty, actor, nowUTC, k.WarehouseID, k.SKUID,
			); err != nil {
				return SellbackTxResult{}, err
			}
		}
	}

	// Pass 3: br_inv_futures_quota_ledger(warehouse_id, sku_id, supply_revision ASC) — decrement quota_granted
	if len(quotaReleaseCounts) > 0 {
		qKeys := make([]quotaReleaseKey, 0, len(quotaReleaseCounts))
		for k := range quotaReleaseCounts {
			qKeys = append(qKeys, k)
		}
		sort.Slice(qKeys, func(i, j int) bool {
			if qKeys[i].WarehouseID != qKeys[j].WarehouseID {
				return qKeys[i].WarehouseID < qKeys[j].WarehouseID
			}
			if qKeys[i].SKUID != qKeys[j].SKUID {
				return qKeys[i].SKUID < qKeys[j].SKUID
			}
			return qKeys[i].QuotaRevision < qKeys[j].QuotaRevision
		})
		for _, k := range qKeys {
			qty := quotaReleaseCounts[k]
			var quotaGranted int64
			err := tx.QueryRowContext(ctx, `
				SELECT quota_granted FROM br_inv_futures_quota_ledger
				WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0
				FOR UPDATE`, k.WarehouseID, k.SKUID, k.QuotaRevision).Scan(&quotaGranted)
			if err != nil {
				return SellbackTxResult{}, fmt.Errorf("%w: lock futures quota wh=%s sku=%s rev=%d: %v", ErrInventoryInvariant, k.WarehouseID, k.SKUID, k.QuotaRevision, err)
			}
			if quotaGranted < qty {
				return SellbackTxResult{}, fmt.Errorf("%w: quota_granted %d < release %d", ErrInventoryInvariant, quotaGranted, qty)
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_inv_futures_quota_ledger
				SET quota_granted = quota_granted - ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE warehouse_id = ? AND sku_id = ? AND supply_revision = ? AND is_delete = 0`,
				qty, actor, nowUTC, k.WarehouseID, k.SKUID, k.QuotaRevision,
			); err != nil {
				return SellbackTxResult{}, err
			}
		}
	}

	// =========================================================================
	// T0-1 LAYER 5: br_treasury_solvency(site_code) -> br_rail_cover_buckets(site_code, rail ASC)
	// =========================================================================
	var eligibleCeiling, lockedPromoCeiling, futuresExposure int64
	var reconcileOnly int
	err = tx.QueryRowContext(ctx, `
		SELECT eligible_kept_ceiling_micro_usd, locked_promo_ceiling_micro_usd,
		       unprocured_futures_exposure_micro_usd, reconcile_only
		FROM br_treasury_solvency
		WHERE site_code = ? AND is_delete = 0
		FOR UPDATE`, userSite).Scan(&eligibleCeiling, &lockedPromoCeiling, &futuresExposure, &reconcileOnly)
	if err != nil {
		return SellbackTxResult{}, fmt.Errorf("%w: lock solvency: %v", ErrSolvencyInvariant, err)
	}
	if reconcileOnly == 1 {
		return SellbackTxResult{}, ErrReconcileOnlyFreeze
	}
	if eligibleCeiling < releaseEligibleCeiling || lockedPromoCeiling < releaseLockedPromoCeiling || futuresExposure < releaseFuturesExposure {
		return SellbackTxResult{}, fmt.Errorf(
			"%w: eligible=%d/%d locked=%d/%d futures=%d/%d",
			ErrSolvencyInvariant,
			eligibleCeiling, releaseEligibleCeiling,
			lockedPromoCeiling, releaseLockedPromoCeiling,
			futuresExposure, releaseFuturesExposure,
		)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_treasury_solvency
		SET eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd - ?,
		    locked_promo_ceiling_micro_usd = locked_promo_ceiling_micro_usd - ?,
		    unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd - ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE site_code = ? AND is_delete = 0`,
		releaseEligibleCeiling, releaseLockedPromoCeiling, releaseFuturesExposure,
		actor, nowUTC, userSite,
	); err != nil {
		return SellbackTxResult{}, err
	}

	if releaseEligibleCeiling > 0 {
		// Lock all site rail cover buckets in strict rail ASC order (CRYPTO_USDT then FIAT or ENUM order -> ORDER BY rail ASC)
		rows, err := tx.QueryContext(ctx, `
			SELECT rail, committed_liability_micro_usd
			FROM br_rail_cover_buckets
			WHERE site_code = ? AND is_delete = 0
			ORDER BY rail ASC
			FOR UPDATE`, userSite)
		if err != nil {
			return SellbackTxResult{}, err
		}
		type railRow struct {
			rail      string
			committed int64
		}
		var buckets []railRow
		for rows.Next() {
			var rr railRow
			if err := rows.Scan(&rr.rail, &rr.committed); err != nil {
				_ = rows.Close()
				return SellbackTxResult{}, err
			}
			buckets = append(buckets, rr)
		}
		_ = rows.Close()
		if err := rows.Err(); err != nil {
			return SellbackTxResult{}, err
		}

		// Deduct resolved primary/cooling rail first, then spill remainder to the other rail bucket if user switched rails since draw.
		preferredRail := resolvedPreferredRail
		orderedIdx := make([]int, 0, len(buckets))
		for i, b := range buckets {
			if b.rail == preferredRail {
				orderedIdx = append(orderedIdx, i)
			}
		}
		for i, b := range buckets {
			if b.rail != preferredRail {
				orderedIdx = append(orderedIdx, i)
			}
		}
		remaining := releaseEligibleCeiling
		for _, idx := range orderedIdx {
			if remaining <= 0 {
				break
			}
			deduct := buckets[idx].committed
			if deduct > remaining {
				deduct = remaining
			}
			if deduct <= 0 {
				continue
			}
			if _, err := tx.ExecContext(ctx, `
				UPDATE br_rail_cover_buckets
				SET committed_liability_micro_usd = committed_liability_micro_usd - ?,
				    version = version + 1, update_by = ?, updated_at = ?
				WHERE site_code = ? AND rail = ? AND is_delete = 0`,
				deduct, actor, nowUTC, userSite, buckets[idx].rail,
			); err != nil {
				return SellbackTxResult{}, err
			}
			remaining -= deduct
		}
		if remaining > 0 {
			return SellbackTxResult{}, fmt.Errorf("%w: rail cover buckets short by %d micro_usd", ErrSolvencyInvariant, remaining)
		}
	}

	// =========================================================================
	// PERSIST WALLET CREDIT, LOT ENTRIES, SELLBACK MASTER/ITEMS & OUTBOX
	// =========================================================================
	// Invariant T0-2: fresh_paid_remaining_minor is NEVER incremented by sellback!
	if _, err := tx.ExecContext(ctx, `
		UPDATE br_wallet_accounts
		SET paid_balance_minor = ?, paid_balance_micro_usd = ?,
		    free_balance_minor = ?, free_balance_micro_usd = ?,
		    free_locked_balance_minor = ?, free_locked_balance_micro_usd = ?,
		    version = version + 1, update_by = ?, updated_at = ?
		WHERE user_id = ? AND is_delete = 0`,
		nextAcc.PaidMinor, nextAcc.PaidMicroUSD,
		nextAcc.FreeMinor, nextAcc.FreeMicroUSD,
		nextAcc.FreeLockedMinor, nextAcc.FreeLockedMicroUSD,
		actor, nowUTC, p.Input.UserID,
	); err != nil {
		return SellbackTxResult{}, err
	}

	var fxSnapID sql.NullInt64
	var fxSnapPtr *idgen.ID
	if p.FXRate != nil && p.FXRate.ID > 0 {
		fxSnapID = sql.NullInt64{Int64: int64(p.FXRate.ID), Valid: true}
		v := p.FXRate.ID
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
			) VALUES (?, ?, ?, 'SELLBACK_CREDIT', ?, 'CREDIT', ?, ?, ?, ?, ?, 'SELLBACK_ORDER', ?, ?, 0, ?, ?, ?, ?)`,
			lotID, userSite, p.Input.UserID, string(bucket), homeCurrency,
			amtMinor, amtMicro, balAfter, fxSnapID,
			p.OrderID.String(), fmt.Sprintf("sellback:%s:%s", p.OrderID.String(), string(bucket)),
			actor, actor, nowUTC, nowUTC,
		)
		return err
	}
	if err := insertLot(ledger.BucketPaid, paidCreditMinor, paidCreditMicro, nextAcc.PaidMinor); err != nil {
		return SellbackTxResult{}, err
	}
	if err := insertLot(ledger.BucketFree, freeCreditMinor, freeCreditMicro, nextAcc.FreeMinor); err != nil {
		return SellbackTxResult{}, err
	}
	if err := insertLot(ledger.BucketFreeLocked, freeLockedCreditMinor, freeLockedCreditMicro, nextAcc.FreeLockedMinor); err != nil {
		return SellbackTxResult{}, err
	}

	totalCreditMicroUSD, err := checkedAddInt64(paidCreditMicro, freeCreditMicro)
	if err != nil {
		return SellbackTxResult{}, err
	}
	totalCreditMicroUSD, err = checkedAddInt64(totalCreditMicroUSD, freeLockedCreditMicro)
	if err != nil {
		return SellbackTxResult{}, err
	}
	if totalCreditMicroUSD <= 0 {
		totalCreditMicroUSD = 1
	}

	_ = json.Unmarshal(coverItem.ItemSnapshotJSON, &coverSnap)
	coverFrontURL := strings.TrimSpace(coverSnap.FrontImageURL)

	_, err = tx.ExecContext(ctx, `
		INSERT INTO br_sellback_orders (
			id, order_no, site_code, user_id, item_count, currency,
			total_fmv_minor, total_credit_minor,
			paid_credit_minor, free_credit_minor, free_locked_credit_minor,
			total_credit_micro_usd, fx_rate_snapshot_id,
			cover_sku_name, cover_front_image_url, idempotency_key,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
		p.OrderID, p.OrderNo, userSite, p.Input.UserID, len(items), homeCurrency,
		totalFMVMinor, totalCreditMinor,
		paidCreditMinor, freeCreditMinor, freeLockedCreditMinor,
		totalCreditMicroUSD, fxSnapID,
		coverItem.SKUName, coverFrontURL, p.Input.IdempotencyKey,
		actor, actor, nowUTC, nowUTC,
	)
	if err != nil {
		if isSellbackDupErr(err) {
			return SellbackTxResult{}, ErrIdempotencyConflict
		}
		return SellbackTxResult{}, err
	}

	// Batch-insert br_sellback_order_items (UNIQUE(vault_item_id) DB hard lock)
	for i, it := range items {
		_, err = tx.ExecContext(ctx, `
			INSERT INTO br_sellback_order_items (
				id, sellback_order_id, vault_item_id, item_no,
				sku_id, sku_name, ip_code, sku_type, tier_code,
				origin_lineage, currency, frozen_fmv_minor, credit_minor,
				item_snapshot_json, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
			p.OrderItemIDs[i], p.OrderID, it.ID, it.ItemNo,
			it.SKUID, it.SKUName, it.IPCode, string(it.SKUType), it.TierCode,
			string(it.OriginLineage), it.Currency, it.FrozenFMVMinor, it.CompiledMaxCreditMinor,
			string(it.ItemSnapshotJSON), actor, actor, nowUTC, nowUTC,
		)
		if err != nil {
			if isVaultItemDupSellbackErr(err) {
				return SellbackTxResult{}, ErrItemNotKept
			}
			return SellbackTxResult{}, err
		}
	}

	// Outbox event: BUYBACK_SOLD (zero PII)
	outboxPayload, _ := json.Marshal(map[string]any{
		"sellback_order_id":        p.OrderID.String(),
		"order_no":                 p.OrderNo,
		"site_code":                userSite,
		"item_count":               len(items),
		"currency":                 homeCurrency,
		"total_fmv_minor":          totalFMVMinor,
		"total_credit_minor":       totalCreditMinor,
		"paid_credit_minor":        paidCreditMinor,
		"free_credit_minor":        freeCreditMinor,
		"free_locked_credit_minor": freeLockedCreditMinor,
		"total_credit_micro_usd":   totalCreditMicroUSD,
		"released_physical_count":  releasedPhysicalCount,
		"released_preorder_count":  releasedPreorderCount,
		"expired_no_release_count": expiredNoReleaseCount,
	})
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_outbox_events (
			id, site_code, aggregate_type, aggregate_id, event_type, idempotency_key,
			payload_json, occurred_at, dispatched_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'SELLBACK_ORDER', ?, 'BUYBACK_SOLD', ?, ?, ?, NULL, 0, ?, ?, ?, ?)`,
		p.OutboxEventID, userSite, p.OrderID.String(), fmt.Sprintf("sellback:sold:%s", p.OrderID.String()),
		string(outboxPayload), nowUTC, actor, actor, nowUTC, nowUTC,
	); err != nil {
		return SellbackTxResult{}, err
	}

	if err := tx.Commit(); err != nil {
		return SellbackTxResult{}, err
	}

	playable, _ := nextAcc.PlayableBalanceMinor()
	return SellbackTxResult{
		Order: SellbackOrder{
			ID:                    p.OrderID,
			OrderNo:               p.OrderNo,
			SiteCode:              userSite,
			UserID:                p.Input.UserID,
			ItemCount:             len(items),
			Currency:              homeCurrency,
			TotalFMVMinor:         totalFMVMinor,
			TotalCreditMinor:      totalCreditMinor,
			PaidCreditMinor:       paidCreditMinor,
			FreeCreditMinor:       freeCreditMinor,
			FreeLockedCreditMinor: freeLockedCreditMinor,
			TotalCreditMicroUSD:   totalCreditMicroUSD,
			FXRateSnapshotID:      fxSnapPtr,
			CoverSKUName:          coverItem.SKUName,
			CoverFrontImageURL:    coverFrontURL,
			IdempotencyKey:        p.Input.IdempotencyKey,
			CreatedAt:             nowUTC,
		},
		ItemIDs:               append([]idgen.ID(nil), p.SortedItemIDs...),
		PlayableBalanceMinor:  playable,
		ReleasedPhysicalCount: releasedPhysicalCount,
		ReleasedPreorderCount: releasedPreorderCount,
		ExpiredNoReleaseCount: expiredNoReleaseCount,
	}, nil
}

func (r *MySQLRepository) ListSellbackOrders(ctx context.Context, siteCode string, userID idgen.ID, cursor idgen.ID, limit int) ([]SellbackOrder, string, bool, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	where := "site_code = ? AND user_id = ? AND is_delete = 0"
	args := []any{siteCode, userID}
	if cursor != 0 {
		where += " AND id < ?"
		args = append(args, cursor)
	}
	args = append(args, limit+1)

	rows, err := r.db.QueryContext(ctx, `SELECT `+sellbackOrderSelectCols+` FROM br_sellback_orders WHERE `+where+` ORDER BY id DESC LIMIT ?`, args...)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = rows.Close() }()

	list := make([]SellbackOrder, 0, limit+1)
	for rows.Next() {
		o, err := scanSellbackOrder(rows)
		if err != nil {
			return nil, "", false, err
		}
		list = append(list, o)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, err
	}
	hasMore := false
	if len(list) > limit {
		hasMore = true
		list = list[:limit]
	}
	nextCursor := ""
	if hasMore && len(list) > 0 {
		nextCursor = list[len(list)-1].ID.String()
	}
	return list, nextCursor, hasMore, nil
}

func (r *MySQLRepository) GetSellbackOrder(ctx context.Context, siteCode string, userID, orderID idgen.ID) (SellbackOrder, error) {
	o, err := scanSellbackOrder(r.db.QueryRowContext(ctx, `
		SELECT `+sellbackOrderSelectCols+`
		FROM br_sellback_orders
		WHERE id = ? AND site_code = ? AND user_id = ? AND is_delete = 0`, orderID, siteCode, userID))
	if errors.Is(err, sql.ErrNoRows) {
		return SellbackOrder{}, ErrOrderNotFound
	}
	return o, err
}

func (r *MySQLRepository) ListSellbackOrderItems(ctx context.Context, orderID idgen.ID, afterID idgen.ID, limit int) ([]SellbackOrderItem, string, bool, error) {
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	where := "sellback_order_id = ? AND is_delete = 0"
	args := []any{orderID}
	if afterID != 0 {
		where += " AND id > ?"
		args = append(args, afterID)
	}
	args = append(args, limit+1)

	rows, err := r.db.QueryContext(ctx, `
		SELECT id, sellback_order_id, vault_item_id, item_no,
		       sku_id, sku_name, ip_code, sku_type, tier_code,
		       origin_lineage, currency, frozen_fmv_minor, credit_minor,
		       item_snapshot_json, created_at
		FROM br_sellback_order_items
		WHERE `+where+`
		ORDER BY id ASC
		LIMIT ?`, args...)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]SellbackOrderItem, 0, limit+1)
	for rows.Next() {
		var it SellbackOrderItem
		var skuType, lineage string
		var snap []byte
		if err := rows.Scan(
			&it.ID, &it.SellbackOrderID, &it.VaultItemID, &it.ItemNo,
			&it.SKUID, &it.SKUName, &it.IPCode, &skuType, &it.TierCode,
			&lineage, &it.Currency, &it.FrozenFMVMinor, &it.CreditMinor,
			&snap, &it.CreatedAt,
		); err != nil {
			return nil, "", false, err
		}
		it.SKUType = catalog.SKUType(skuType)
		it.OriginLineage = ledger.OriginLineage(lineage)
		it.ItemSnapshotJSON = json.RawMessage(snap)
		it.CreatedAt = it.CreatedAt.UTC()
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, err
	}
	hasMore := false
	if len(items) > limit {
		hasMore = true
		items = items[:limit]
	}
	nextCursor := ""
	if hasMore && len(items) > 0 {
		nextCursor = items[len(items)-1].ID.String()
	}
	return items, nextCursor, hasMore, nil
}

func (r *MySQLRepository) ListTopupOrders(ctx context.Context, siteCode string, userID idgen.ID, cursor idgen.ID, limit int) ([]TopupOrderRowDTO, string, bool, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	where := "site_code = ? AND user_id = ? AND purpose = 'TOPUP' AND is_delete = 0"
	args := []any{siteCode, userID}
	if cursor != 0 {
		where += " AND id < ?"
		args = append(args, cursor)
	}
	args = append(args, limit+1)

	rows, err := r.db.QueryContext(ctx, `
		SELECT id, attempt_no, site_code, rail, channel_code,
		       wire_currency, wire_amount_minor, credit_currency, credit_amount_minor,
		       fee_minor, CASE WHEN status IN ('INITIATED','PENDING_PAY') AND pay_expires_at<=UTC_TIMESTAMP(6) THEN 'EXPIRED' ELSE status END, pay_expires_at, settled_at, created_at
		FROM br_payment_attempts
		WHERE `+where+`
		ORDER BY id DESC
		LIMIT ?`, args...)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = rows.Close() }()

	list := make([]TopupOrderRowDTO, 0, limit+1)
	for rows.Next() {
		var row TopupOrderRowDTO
		var settledAt sql.NullTime
		if err := rows.Scan(
			&row.ID, &row.AttemptNo, &row.SiteCode, &row.Rail, &row.ChannelCode,
			&row.WireCurrency, &row.WireAmountMinor, &row.CreditCurrency, &row.CreditAmountMinor,
			&row.FeeMinor, &row.Status, &row.PayExpiresAt, &settledAt, &row.CreatedAt,
		); err != nil {
			return nil, "", false, err
		}
		row.PayExpiresAt = row.PayExpiresAt.UTC()
		row.CreatedAt = row.CreatedAt.UTC()
		if settledAt.Valid {
			t := settledAt.Time.UTC()
			row.SettledAt = &t
		}
		list = append(list, row)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, err
	}
	hasMore := false
	if len(list) > limit {
		hasMore = true
		list = list[:limit]
	}
	nextCursor := ""
	if hasMore && len(list) > 0 {
		nextCursor = list[len(list)-1].ID.String()
	}
	return list, nextCursor, hasMore, nil
}

func (r *MySQLRepository) ListPullOrders(ctx context.Context, siteCode string, userID idgen.ID, cursor idgen.ID, limit int) ([]PullOrderRowDTO, string, bool, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	where := "site_code = ? AND user_id = ? AND is_delete = 0"
	args := []any{siteCode, userID}
	if cursor != 0 {
		where += " AND id < ?"
		args = append(args, cursor)
	}
	args = append(args, limit+1)

	rows, err := r.db.QueryContext(ctx, `
		SELECT id, order_no, site_code, pack_id, pack_code, pack_display_name,
		       pool_version_no, pool_hash, quantity, currency,
		       unit_price_minor, total_price_minor, granted_lineage,
		       server_seed_hash, client_seed, nonce_start, created_at
		FROM br_pack_draw_orders
		WHERE `+where+`
		ORDER BY id DESC
		LIMIT ?`, args...)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = rows.Close() }()

	list := make([]PullOrderRowDTO, 0, limit+1)
	for rows.Next() {
		var row PullOrderRowDTO
		if err := rows.Scan(
			&row.ID, &row.OrderNo, &row.SiteCode, &row.PackID, &row.PackCode, &row.PackDisplayName,
			&row.PoolVersionNo, &row.PoolHash, &row.Quantity, &row.Currency,
			&row.UnitPriceMinor, &row.TotalPriceMinor, &row.GrantedLineage,
			&row.ServerSeedHash, &row.ClientSeed, &row.NonceStart, &row.CreatedAt,
		); err != nil {
			return nil, "", false, err
		}
		row.CreatedAt = row.CreatedAt.UTC()
		list = append(list, row)
	}
	if err := rows.Err(); err != nil {
		return nil, "", false, err
	}
	hasMore := false
	if len(list) > limit {
		hasMore = true
		list = list[:limit]
	}
	nextCursor := ""
	if hasMore && len(list) > 0 {
		nextCursor = list[len(list)-1].ID.String()
	}
	return list, nextCursor, hasMore, nil
}

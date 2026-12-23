package vault

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestPureUnitConversionsAndCursors(t *testing.T) {
	// 1. USD 2-decimal conversion
	gotUSD, err := convertLocalMinorToMicroUSD(19950, "USD", 2, nil, 0, 0)
	if err != nil || gotUSD != 199_500_000 {
		t.Fatalf("USD conversion mismatch: got=%d err=%v", gotUSD, err)
	}
	// 2. THB with FX sell_rate_micro = 35_000_000 (1 USD = 35 THB)
	// 3500 minor (35.00 THB) -> 1_000_000 micro_usd ($1.00)
	gotTHB, err := convertLocalMinorToMicroUSD(3500, "THB", 2, &FXSnapshot{ID: 1, BuyRateMicro: 34_000_000, SellRateMicro: 35_000_000}, 0, 0)
	if err != nil || gotTHB != 1_000_000 {
		t.Fatalf("THB FX conversion mismatch: got=%d err=%v", gotTHB, err)
	}
	// 3. Fallback ratio when FX is nil
	gotFallback, err := convertLocalMinorToMicroUSD(9300, "THB", 2, nil, 9000, 3_000_000)
	if err != nil || gotFallback != 3_100_000 {
		t.Fatalf("fallback ratio mismatch: got=%d err=%v", gotFallback, err)
	}
	// 4. Composite cursor parsing
	fmv, cid, err := parseCompositeCursor("125000:128907289221402624")
	if err != nil || fmv != 125000 || cid != idgen.ID(128907289221402624) {
		t.Fatalf("parseCompositeCursor failed: fmv=%d cid=%d err=%v", fmv, cid, err)
	}
	if _, _, err := parseCompositeCursor("bad-cursor"); err == nil {
		t.Fatalf("expected error on invalid composite cursor")
	}
}

func TestSellbackInputValidationGuards(t *testing.T) {
	gen, err := idgen.NewGenerator(1)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	svc := NewService(nil, gen, nil, nil)

	// Duplicate IDs rejected
	_, err = svc.SellBack(context.Background(), ExecuteSellbackInput{
		UserID:                   100,
		UserPublicUID:            "LP100",
		SiteCode:                 "TH",
		VaultItemIDs:             []idgen.ID{10, 10},
		ExpectedTotalCreditMinor: 1000,
		IdempotencyKey:           "idem-dup-1",
	})
	if !errors.Is(err, ErrDuplicateItemIDs) {
		t.Fatalf("expected ErrDuplicateItemIDs, got %v", err)
	}

	// Over 200 items rejected
	tooMany := make([]idgen.ID, 201)
	for i := range tooMany {
		tooMany[i] = idgen.ID(i + 1)
	}
	_, err = svc.SellBack(context.Background(), ExecuteSellbackInput{
		UserID:                   100,
		UserPublicUID:            "LP100",
		SiteCode:                 "TH",
		VaultItemIDs:             tooMany,
		ExpectedTotalCreditMinor: 20100,
		IdempotencyKey:           "idem-201",
	})
	if !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for >200 items, got %v", err)
	}

	// Invalid tab rejected
	_, err = svc.ListOrdersByTab(context.Background(), "TH", 100, "unknown-tab", 0, 20)
	if !errors.Is(err, ErrInvalidOrderTab) {
		t.Fatalf("expected ErrInvalidOrderTab, got %v", err)
	}

	// Planned placeholder tabs return empty slots cleanly without hitting repo
	resCashout, err := svc.ListOrdersByTab(context.Background(), "TH", 100, "cashout", 0, 20)
	if err != nil || resCashout.SlotStatus != "PLANNED_S4" || resCashout.HasMore {
		t.Fatalf("unexpected cashout slot: %+v err=%v", resCashout, err)
	}
	resShip, err := svc.ListOrdersByTab(context.Background(), "TH", 100, "shipping", 0, 20)
	if err != nil || resShip.SlotStatus != "PLANNED_S5" || resShip.HasMore {
		t.Fatalf("unexpected shipping slot: %+v err=%v", resShip, err)
	}
}

func openVaultTestDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping MySQL vault integration tests")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run integration tests against non-local DSN")
	}
	normDSN, err := db.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("normalize dsn: %v", err)
	}
	base, query, _ := strings.Cut(normDSN, "?")
	slash := strings.LastIndex(base, "/")
	serverDSN := base[:slash+1] + "?" + query
	tempDB := fmt.Sprintf("lp_vault_test_%d", time.Now().UnixNano()%1_000_000_000)

	adminConn, err := sql.Open("mysql", serverDSN)
	if err != nil {
		t.Fatalf("open admin mysql: %v", err)
	}
	ctx := context.Background()
	if _, err := adminConn.ExecContext(ctx, "CREATE DATABASE `"+tempDB+"` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"); err != nil {
		_ = adminConn.Close()
		t.Fatalf("create temp db: %v", err)
	}
	testDSN := base[:slash+1] + tempDB + "?" + query
	conn, err := sql.Open("mysql", testDSN)
	if err != nil {
		_, _ = adminConn.ExecContext(ctx, "DROP DATABASE IF EXISTS `"+tempDB+"`")
		_ = adminConn.Close()
		t.Fatalf("open temp db: %v", err)
	}
	conn.SetMaxOpenConns(24)

	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := db.ApplyUp(ctx, conn, migDir); err != nil {
		_ = conn.Close()
		_, _ = adminConn.ExecContext(ctx, "DROP DATABASE IF EXISTS `"+tempDB+"`")
		_ = adminConn.Close()
		t.Fatalf("ApplyUp: %v", err)
	}

	cleanup := func() {
		_ = conn.Close()
		_, _ = adminConn.ExecContext(context.Background(), "DROP DATABASE IF EXISTS `"+tempDB+"`")
		_ = adminConn.Close()
	}
	return conn, cleanup
}

type vaultFixture struct {
	userID        idgen.ID
	userPublicUID string
	skuSpotID     idgen.ID
	skuPreID      idgen.ID
	whID          idgen.ID
	packID        idgen.ID
	poolVerID     idgen.ID
	seedID        idgen.ID
	drawOrderID   idgen.ID
}

func seedVaultFixture(t *testing.T, conn *sql.DB, gen *idgen.Generator, firstDepositCompleted int) vaultFixture {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC()

	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := conn.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("exec failed (%s): %v", q, err)
		}
	}

	// Site, FX, Treasury Solvency, Rail Buckets
	mustExec(`INSERT IGNORE INTO cnf_sites (site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone, calendar_type, languages_json, default_language, settlement_mode, is_enabled, create_by, update_by)
		VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', 'GREGORIAN', JSON_ARRAY('th','en'), 'th', 'LOCAL_CURRENCY', 1, 'sys:test', 'sys:test')`)
	fxID, _ := gen.NextID()
	mustExec(`INSERT IGNORE INTO cnf_fx_rate_versions (id, site_code, currency, version, buy_rate_micro, sell_rate_micro, effective_at, create_by, update_by)
		VALUES (?, 'TH', 'THB', 1, 34000000, 35000000, ?, 'sys:test', 'sys:test')`, fxID, now.Add(-time.Hour))
	mustExec(`INSERT IGNORE INTO br_treasury_solvency (site_code, unencumbered_reserve_micro_usd, eligible_kept_ceiling_micro_usd, locked_promo_ceiling_micro_usd, unprocured_futures_exposure_micro_usd, create_by, update_by)
		VALUES ('TH', 50000000000, 0, 0, 0, 'sys:test', 'sys:test')`)
	mustExec(`INSERT IGNORE INTO br_rail_cover_buckets (site_code, rail, unencumbered_reserve_micro_usd, committed_liability_micro_usd, create_by, update_by)
		VALUES ('TH', 'FIAT', 30000000000, 0, 'sys:test', 'sys:test'), ('TH', 'CRYPTO_USDT', 20000000000, 0, 'sys:test', 'sys:test')`)

	// User + Wallet
	userID, _ := gen.NextID()
	pubUID := fmt.Sprintf("LPVLT%d", userID%1_000_000)
	primaryRail := "NONE"
	if firstDepositCompleted == 1 {
		primaryRail = "FIAT"
	}
	mustExec(`INSERT INTO bd_users (id, public_uid, site_code, home_currency, account_mode, first_deposit_completed, active_primary_rail, create_by, update_by)
		VALUES (?, ?, 'TH', 'THB', 'NORMAL', ?, ?, 'sys:test', 'sys:test')`, userID, pubUID, firstDepositCompleted, primaryRail)
	mustExec(`INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd, fresh_paid_remaining_minor, create_by, update_by)
		VALUES (?, 'TH', 'THB', 10000, 285714, 0, 0, 5000, 142857, 10000, 'sys:test', 'sys:test')`, userID)

	// IP, SKUs, Warehouse, Supply State + Ledger + Quota
	ipID, _ := gen.NextID()
	mustExec(`INSERT IGNORE INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, create_by, update_by) VALUES (?, 'PKM', 'Pokemon', JSON_OBJECT('en','Pokemon'), 'sys:test', 'sys:test')`, ipID)
	var realIPID idgen.ID
	_ = conn.QueryRowContext(ctx, `SELECT id FROM cnf_catalog_ips WHERE ip_code='PKM' LIMIT 1`).Scan(&realIPID)

	whID, _ := gen.NextID()
	mustExec(`INSERT INTO bd_warehouses (id, warehouse_code, warehouse_name, country_code, iana_timezone, create_by, update_by) VALUES (?, ?, 'BKK Vault', 'TH', 'Asia/Bangkok', 'sys:test', 'sys:test')`, whID, fmt.Sprintf("WH-%d", whID%100000))

	skuSpotID, _ := gen.NextID()
	skuPreID, _ := gen.NextID()
	mustExec(`INSERT INTO bd_skus (id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, display_name, display_name_i18n, front_image_url, card_render_mode, grade_entity, grade_score, grade_label, shipping_billing_mode, slot_units, attributes_json, create_by, update_by)
		VALUES (?, ?, ?, 'TH', ?, 'PKM', 'GRADED_CARD', 'FIXED', 'Umbreon VMAX PSA 10', JSON_OBJECT('en','Umbreon VMAX PSA 10'), 'perm/test/umbreon.png', 'AUTO_SLAB', 'PSA', 100, 'Standard', 'SLOT_BOX', 5, JSON_OBJECT(), 'sys:test', 'sys:test')`,
		skuSpotID, fmt.Sprintf("SKU-SPOT-%d", skuSpotID%100000), fmt.Sprintf("pub_%d", skuSpotID), realIPID)
	mustExec(`INSERT INTO bd_skus (id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, display_name, display_name_i18n, front_image_url, card_render_mode, shipping_billing_mode, slot_units, attributes_json, create_by, update_by)
		VALUES (?, ?, ?, 'TH', ?, 'PKM', 'RAW_CARD', 'FIXED', 'Pikachu 151 Raw', JSON_OBJECT('en','Pikachu 151 Raw'), 'perm/test/pika.png', 'DIRECT_PHOTO', 'SLOT_BOX', 1, JSON_OBJECT(), 'sys:test', 'sys:test')`,
		skuPreID, fmt.Sprintf("SKU-PRE-%d", skuPreID%100000), fmt.Sprintf("pub_%d", skuPreID), realIPID)

	mustExec(`INSERT INTO br_inv_sku_supply_state (warehouse_id, sku_id, selected_source, active_quota_revision, latest_quota_revision, create_by, update_by)
		VALUES (?, ?, 'IN_VAULT', 0, 0, 'sys:test', 'sys:test'), (?, ?, 'PREORDER_QUOTA', 1, 1, 'sys:test', 'sys:test')`, whID, skuSpotID, whID, skuPreID)
	mustExec(`INSERT INTO br_inv_supply_ledger (warehouse_id, sku_id, physical_on_hand, unallocated, pool_allocated_available, order_pre_reserved, granted_shippable, locked_in_transfer_or_ship, create_by, update_by)
		VALUES (?, ?, 200, 0, 80, 0, 120, 0, 'sys:test', 'sys:test')`, whID, skuSpotID)
	mustExec(`INSERT INTO br_inv_futures_quota_ledger (warehouse_id, sku_id, supply_revision, intake_ref, idempotency_key, quota_total, quota_reserved, quota_granted, quota_fulfilled, budget_currency, max_budget_minor, budget_precision, status, create_by, update_by)
		VALUES (?, ?, 1, ?, ?, 200, 0, 120, 0, 'THB', 10000, 2, 'ACTIVE', 'sys:test', 'sys:test')`,
		whID, skuPreID, fmt.Sprintf("QT-%d", skuPreID%100000), fmt.Sprintf("idem-qt-%d", skuPreID))

	// Pack, PoolVersion, FairnessSeed, DrawOrder (FK anchors for br_vault_items)
	packID, _ := gen.NextID()
	poolVerID, _ := gen.NextID()
	seedID, _ := gen.NextID()
	drawOrderID, _ := gen.NextID()
	mustExec(`INSERT INTO bd_packs (id, pack_code, ip_id, ip_code, pack_mode, owner_site_code, display_name, display_name_i18n, unbox_container_type, template_code, cover_config_json, draft_pool_json, base_price_micro_usd, status, create_by, update_by)
		VALUES (?, ?, ?, 'PKM', 'VENDING', 'TH', 'Crown Vault', JSON_OBJECT('en','Crown Vault'), 'FOIL_POUCH', 'TPL-001', JSON_OBJECT(), JSON_OBJECT(), 10000000, 'PUBLISHED', 'sys:test', 'sys:test')`,
		packID, fmt.Sprintf("PACK-%d", packID%100000), realIPID)
	poolHash := fmt.Sprintf("%064x", poolVerID)
	mustExec(`INSERT INTO bd_pool_versions (id, pack_id, version_no, status, total_weight, expected_cost_micro_usd, pool_hash, margin_proof_json, tier_summary_json, create_by, update_by)
		VALUES (?, ?, 1, 'ACTIVE', 100000000, 5000000, ?, JSON_OBJECT(), JSON_ARRAY(), 'sys:test', 'sys:test')`,
		poolVerID, packID, poolHash)
	seedHash := fmt.Sprintf("%064x", seedID)
	mustExec(`INSERT INTO bd_user_fairness_seeds (id, user_id, site_code, server_seed_cipher, server_seed_hash, client_seed, next_nonce, status, create_by, update_by)
		VALUES (?, ?, 'TH', ?, ?, 'client-seed-1', 1, 'ACTIVE', 'sys:test', 'sys:test')`,
		seedID, userID, []byte("cipher-placeholder"), seedHash)
	mustExec(`INSERT INTO br_pack_draw_orders (id, order_no, site_code, user_id, pack_id, pack_code, pack_display_name, pool_version_id, pool_version_no, pool_hash, fairness_seed_id, quantity, currency, unit_price_minor, total_price_minor, total_price_micro_usd, paid_debit_minor, paid_debit_micro_usd, granted_lineage, server_seed_hash, client_seed, nonce_start, idempotency_key, create_by, update_by)
		VALUES (?, ?, 'TH', ?, ?, 'PACK-1', 'Crown Vault', ?, 1, ?, ?, 1, 'THB', 35000, 35000, 10000000, 35000, 10000000, 'PAID', ?, 'client-seed-1', 0, ?, 'sys:test', 'sys:test')`,
		drawOrderID, fmt.Sprintf("DRW%d", drawOrderID%100000000), userID, packID, poolVerID, poolHash, seedID, seedHash, fmt.Sprintf("idem-drw-%d", drawOrderID))

	return vaultFixture{
		userID:        userID,
		userPublicUID: pubUID,
		skuSpotID:     skuSpotID,
		skuPreID:      skuPreID,
		whID:          whID,
		packID:        packID,
		poolVerID:     poolVerID,
		seedID:        seedID,
		drawOrderID:   drawOrderID,
	}
}

func insertVaultItemFixture(
	t *testing.T,
	conn *sql.DB,
	gen *idgen.Generator,
	f vaultFixture,
	nonce uint64,
	skuID idgen.ID,
	supplySource string,
	lineage ledger.OriginLineage,
	releaseUnlocked int,
	fmvMinor, cashMinor, creditMinor int64,
	cashMicro, compMicro int64,
	shipDeadline time.Time,
) idgen.ID {
	t.Helper()
	ctx := context.Background()
	id, _ := gen.NextID()
	quotaRev := 0
	holdsPhys, holdsQuota := 1, 0
	skuCode, skuName := "SKU-SPOT", "Umbreon VMAX PSA 10"
	if supplySource == "PREORDER_QUOTA" {
		quotaRev = 1
		holdsPhys, holdsQuota = 0, 1
		skuCode, skuName = "SKU-PRE", "Pikachu 151 Raw"
	}
	snap := `{"delivery_mode":"FIXED","card_render_mode":"AUTO_SLAB","front_image_url":"perm/test/umbreon.png","back_image_url":"","shipping_billing_mode":"SLOT_BOX","slot_units":1}`
	_, err := conn.ExecContext(ctx, `
		INSERT INTO br_vault_items (
			id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
			sku_code, sku_name, ip_code, sku_type,
			source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
			supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
			status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
			currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
			compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
			item_snapshot_json, create_by, update_by
		) VALUES (?, ?, 'TH', ?, ?, ?, ?, ?, 'PKM', 'GRADED_CARD', ?, ?, ?, 'EPIC', 1000, ?, ?, ?, ?, ?, 'KEPT', ?, ?, ?, 0, 'THB', ?, ?, ?, ?, ?, ?, 'sys:test', 'sys:test')`,
		id, fmt.Sprintf("VLT%d", id%1_000_000_000), f.userID, skuID, f.whID,
		skuCode, skuName, f.drawOrderID, f.poolVerID, f.seedID, nonce,
		supplySource, quotaRev, holdsPhys, holdsQuota,
		string(lineage), releaseUnlocked, shipDeadline.UTC(),
		fmvMinor, cashMinor, creditMinor, cashMicro, compMicro, snap,
	)
	if err != nil {
		t.Fatalf("insert vault item: %v", err)
	}
	// Mirror S3.1 solvency & rail cover addition
	if lineage == ledger.LineageFreeLocked && releaseUnlocked == 0 {
		_, err = conn.ExecContext(ctx, `UPDATE br_treasury_solvency SET locked_promo_ceiling_micro_usd = locked_promo_ceiling_micro_usd + ?, unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd + ? WHERE site_code='TH'`, cashMicro, compMicro)
	} else {
		_, err = conn.ExecContext(ctx, `UPDATE br_treasury_solvency SET eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd + ?, unprocured_futures_exposure_micro_usd = unprocured_futures_exposure_micro_usd + ? WHERE site_code='TH'`, cashMicro, compMicro)
		if err == nil {
			_, err = conn.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = committed_liability_micro_usd + ? WHERE site_code='TH' AND rail='FIAT'`, cashMicro)
		}
	}
	if err != nil {
		t.Fatalf("update solvency for fixture: %v", err)
	}
	return id
}

func TestVaultSellbackIntegrationAndConcurrency(t *testing.T) {
	conn, cleanup := openVaultTestDB(t)
	defer cleanup()

	ctx := context.Background()
	gen, err := idgen.NewGenerator(2)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	vd := vaultdisp.NewService()
	repo := NewMySQLRepository(conn, vd)
	svc := NewService(repo, gen, nil, nil)

	// =========================================================================
	// 1. T0-2 Bucket Isolation: un-unlocked FREE_LOCKED returns 100% to free_locked
	//    NEVER washes into paid or increments fresh_paid_remaining_minor!
	// =========================================================================
	t.Run("FreeLockedNoBucketWash", func(t *testing.T) {
		f := seedVaultFixture(t, conn, gen, 0) // first_deposit_completed = 0
		itemID := insertVaultItemFixture(t, conn, gen, f, 1, f.skuSpotID, "IN_VAULT", ledger.LineageFreeLocked, 0,
			10000, 9000, 9300, 2_571_428, 0, time.Now().UTC().Add(7*24*time.Hour))

		receipt, err := svc.SellBack(ctx, ExecuteSellbackInput{
			UserID:                   f.userID,
			UserPublicUID:            f.userPublicUID,
			SiteCode:                 "TH",
			VaultItemIDs:             []idgen.ID{itemID},
			ExpectedTotalCreditMinor: 9300,
			IdempotencyKey:           "idem-fl-1",
		})
		if err != nil {
			t.Fatalf("SellBack FREE_LOCKED failed: %v", err)
		}
		if receipt.ReleasedPhysicalCount != 1 {
			t.Fatalf("expected 1 physical release, got %d", receipt.ReleasedPhysicalCount)
		}

		var paid, free, freeLocked, freshPaid int64
		if err := conn.QueryRowContext(ctx, `SELECT paid_balance_minor, free_balance_minor, free_locked_balance_minor, fresh_paid_remaining_minor FROM br_wallet_accounts WHERE user_id=?`, f.userID).
			Scan(&paid, &free, &freeLocked, &freshPaid); err != nil {
			t.Fatalf("query wallet: %v", err)
		}
		if paid != 10000 || free != 0 || freeLocked != 5000+9300 || freshPaid != 10000 {
			t.Fatalf("T0-2 VIOLATION: paid=%d free=%d freeLocked=%d freshPaid=%d (want paid=10000, free=0, freeLocked=14300, freshPaid=10000)", paid, free, freeLocked, freshPaid)
		}
		var lockedPromoCeiling int64
		_ = conn.QueryRowContext(ctx, `SELECT locked_promo_ceiling_micro_usd FROM br_treasury_solvency WHERE site_code='TH'`).Scan(&lockedPromoCeiling)
		if lockedPromoCeiling != 0 {
			t.Fatalf("expected locked_promo_ceiling_micro_usd=0 after sellback, got %d", lockedPromoCeiling)
		}
	})

	// =========================================================================
	// 2. T0-4 Concurrent Double Sellback (10 goroutines different idem keys -> 1 wins, 9 conflict)
	//    + PAID sellback NEVER increments fresh_paid_remaining_minor
	// =========================================================================
	t.Run("ConcurrentDoubleSellbackSingleRelease", func(t *testing.T) {
		f := seedVaultFixture(t, conn, gen, 1)
		itemID := insertVaultItemFixture(t, conn, gen, f, 2, f.skuSpotID, "IN_VAULT", ledger.LineagePaid, 1,
			20000, 18000, 18600, 5_142_857, 0, time.Now().UTC().Add(7*24*time.Hour))

		var beforeAvail, beforeGranted int64
		_ = conn.QueryRowContext(ctx, `SELECT pool_allocated_available, granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, f.whID, f.skuSpotID).
			Scan(&beforeAvail, &beforeGranted)

		const workers = 10
		var wg sync.WaitGroup
		var wins, conflicts, otherErrs int32
		for i := 0; i < workers; i++ {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				_, err := svc.SellBack(ctx, ExecuteSellbackInput{
					UserID:                   f.userID,
					UserPublicUID:            f.userPublicUID,
					SiteCode:                 "TH",
					VaultItemIDs:             []idgen.ID{itemID},
					ExpectedTotalCreditMinor: 18600,
					IdempotencyKey:           fmt.Sprintf("idem-race-%d-%d", f.userID, idx),
				})
				if err == nil {
					atomic.AddInt32(&wins, 1)
				} else if errors.Is(err, ErrItemNotKept) {
					atomic.AddInt32(&conflicts, 1)
				} else {
					atomic.AddInt32(&otherErrs, 1)
					t.Errorf("worker %d unexpected err: %v", idx, err)
				}
			}(i)
		}
		wg.Wait()
		if wins != 1 || conflicts != workers-1 || otherErrs != 0 {
			t.Fatalf("concurrent double sellback: wins=%d conflicts=%d otherErrs=%d", wins, conflicts, otherErrs)
		}

		var afterAvail, afterGranted int64
		_ = conn.QueryRowContext(ctx, `SELECT pool_allocated_available, granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, f.whID, f.skuSpotID).
			Scan(&afterAvail, &afterGranted)
		if afterAvail != beforeAvail+1 || afterGranted != beforeGranted-1 {
			t.Fatalf("T0-4 stock release mismatch: before=(%d,%d) after=(%d,%d)", beforeAvail, beforeGranted, afterAvail, afterGranted)
		}

		var paid, freshPaid int64
		_ = conn.QueryRowContext(ctx, `SELECT paid_balance_minor, fresh_paid_remaining_minor FROM br_wallet_accounts WHERE user_id=?`, f.userID).
			Scan(&paid, &freshPaid)
		if paid != 10000+18600 || freshPaid != 10000 {
			t.Fatalf("PAID sellback wallet mismatch: paid=%d freshPaid=%d (freshPaid must remain 10000!)", paid, freshPaid)
		}
	})

	// =========================================================================
	// 3. Ship-Expired Item Sellback (D-012): succeeds & NEVER double-releases stock
	// =========================================================================
	t.Run("ShipExpiredItemSellbackNoDoubleRelease", func(t *testing.T) {
		f := seedVaultFixture(t, conn, gen, 1)
		pastDeadline := time.Now().UTC().Add(-2 * time.Hour)
		itemID := insertVaultItemFixture(t, conn, gen, f, 3, f.skuSpotID, "IN_VAULT", ledger.LineagePaid, 1,
			15000, 13500, 13950, 3_857_142, 0, pastDeadline)

		// First simulate shipping expiry job releasing hold bit 1 -> 0 once
		tx, err := conn.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
		if err != nil {
			t.Fatalf("begin tx: %v", err)
		}
		locked, err := vd.LockItemsForUpdate(ctx, tx, f.userID, []idgen.ID{itemID})
		if err != nil {
			t.Fatalf("lock item: %v", err)
		}
		_, expDelta, err := vd.MarkShipExpiredAndReleaseOnce(ctx, tx, locked[0], "sys:expiry", time.Now().UTC())
		if err != nil || !expDelta.ReleasedPhysicalStock {
			t.Fatalf("MarkShipExpiredAndReleaseOnce failed: delta=%+v err=%v", expDelta, err)
		}
		_, _ = tx.ExecContext(ctx, `UPDATE br_inv_supply_ledger SET granted_shippable = granted_shippable - 1, pool_allocated_available = pool_allocated_available + 1 WHERE warehouse_id=? AND sku_id=?`, f.whID, f.skuSpotID)
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit expiry: %v", err)
		}

		var beforeAvail, beforeGranted int64
		_ = conn.QueryRowContext(ctx, `SELECT pool_allocated_available, granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, f.whID, f.skuSpotID).
			Scan(&beforeAvail, &beforeGranted)

		// Now sell back the expired item: must SUCCEED without touching inventory ledger!
		receipt, err := svc.SellBack(ctx, ExecuteSellbackInput{
			UserID:                   f.userID,
			UserPublicUID:            f.userPublicUID,
			SiteCode:                 "TH",
			VaultItemIDs:             []idgen.ID{itemID},
			ExpectedTotalCreditMinor: 13950,
			IdempotencyKey:           "idem-expired-1",
		})
		if err != nil {
			t.Fatalf("sellback of ship-expired item failed: %v", err)
		}
		if receipt.ReleasedPhysicalCount != 0 || receipt.ExpiredNoReleaseCount != 1 {
			t.Fatalf("expected 0 release & 1 expired-no-release, got %+v", receipt)
		}
		var afterAvail, afterGranted int64
		_ = conn.QueryRowContext(ctx, `SELECT pool_allocated_available, granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id=? AND sku_id=?`, f.whID, f.skuSpotID).
			Scan(&afterAvail, &afterGranted)
		if afterAvail != beforeAvail || afterGranted != beforeGranted {
			t.Fatalf("T0-4 DOUBLE RELEASE DETECTED on expired item: before=(%d,%d) after=(%d,%d)", beforeAvail, beforeGranted, afterAvail, afterGranted)
		}
	})

	// =========================================================================
	// 4. Batch 105-Item Sellback (IN_VAULT + PREORDER_QUOTA) + Slim Order & Detail Pagination
	// =========================================================================
	t.Run("Batch105SellbackAndOrdersPagination", func(t *testing.T) {
		f := seedVaultFixture(t, conn, gen, 1)
		const totalItems = 105
		ids := make([]idgen.ID, 0, totalItems)
		var expectedCredit int64
		for i := 0; i < totalItems; i++ {
			src := "IN_VAULT"
			skuID := f.skuSpotID
			compMicro := int64(0)
			if i%2 == 1 {
				src = "PREORDER_QUOTA"
				skuID = f.skuPreID
				compMicro = 500_000
			}
			id := insertVaultItemFixture(t, conn, gen, f, uint64(100+i), skuID, src, ledger.LineagePaid, 1,
				1000, 900, 930, 250_000, compMicro, time.Now().UTC().Add(7*24*time.Hour))
			ids = append(ids, id)
			expectedCredit += 930
		}

		// Concurrent identical idempotency replay (5 goroutines)
		idemKey := fmt.Sprintf("idem-batch-105-%d", f.userID)
		var wg sync.WaitGroup
		receipts := make([]SellbackReceiptDTO, 5)
		errs := make([]error, 5)
		for g := 0; g < 5; g++ {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				receipts[idx], errs[idx] = svc.SellBack(ctx, ExecuteSellbackInput{
					UserID:                   f.userID,
					UserPublicUID:            f.userPublicUID,
					SiteCode:                 "TH",
					VaultItemIDs:             ids,
					ExpectedTotalCreditMinor: expectedCredit,
					IdempotencyKey:           idemKey,
				})
			}(g)
		}
		wg.Wait()
		for g := 0; g < 5; g++ {
			if errs[g] != nil {
				t.Fatalf("replay goroutine %d failed: %v", g, errs[g])
			}
			if receipts[g].Order.OrderNo != receipts[0].Order.OrderNo {
				t.Fatalf("idempotency mismatch: %s vs %s", receipts[g].Order.OrderNo, receipts[0].Order.OrderNo)
			}
		}

		// Verify slim Buyback orders tab
		buybackTab, err := svc.ListOrdersByTab(ctx, "TH", f.userID, "buyback", 0, 20)
		if err != nil {
			t.Fatalf("ListOrdersByTab buyback: %v", err)
		}
		ordersSlice := buybackTab.Items.([]SellbackOrderDTO)
		if len(ordersSlice) != 1 || ordersSlice[0].ItemCount != totalItems {
			t.Fatalf("expected 1 buyback order with 105 items, got %+v", ordersSlice)
		}

		// Paginate through all 105 detail items at 24 per page (5 pages)
		var collected int
		var afterID idgen.ID
		pages := 0
		for {
			page, err := svc.ListSellbackOrderItems(ctx, "TH", f.userID, ordersSlice[0].ID, afterID, 24)
			if err != nil {
				t.Fatalf("ListSellbackOrderItems page %d: %v", pages, err)
			}
			pages++
			collected += len(page.Items)
			for _, it := range page.Items {
				raw, _ := json.Marshal(it)
				if strings.Contains(string(raw), "cert_number") || strings.Contains(string(raw), "internal_condition") {
					t.Fatalf("T0-6 PII/sensitive leak in sellback item DTO: %s", string(raw))
				}
			}
			if !page.HasMore {
				break
			}
			afterID, err = idgen.ParseID(page.NextCursor)
			if err != nil {
				t.Fatalf("parse next cursor: %v", err)
			}
		}
		if collected != totalItems || pages != 5 {
			t.Fatalf("expected 105 items across 5 pages, got collected=%d pages=%d", collected, pages)
		}

		// Verify pulls & top-up tabs work cleanly
		pullsTab, err := svc.ListOrdersByTab(ctx, "TH", f.userID, "pulls", 0, 20)
		if err != nil || len(pullsTab.Items.([]PullOrderRowDTO)) != 1 {
			t.Fatalf("pulls tab failed: %+v err=%v", pullsTab, err)
		}
		topupTab, err := svc.ListOrdersByTab(ctx, "TH", f.userID, "top-up", 0, 20)
		if err != nil {
			t.Fatalf("top-up tab failed: %v", err)
		}
		_ = topupTab

		// Verify BUYBACK_SOLD outbox event exists
		var outboxCnt int
		_ = conn.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_outbox_events WHERE event_type='BUYBACK_SOLD' AND aggregate_id=?`, ordersSlice[0].ID.String()).Scan(&outboxCnt)
		if outboxCnt != 1 {
			t.Fatalf("expected 1 BUYBACK_SOLD outbox event, got %d", outboxCnt)
		}
	})

	// =========================================================================
	// 5. P1-1 & P1-2 Regressions: Cooling-Down CRYPTO_USDT Rail Attribution & Missing Site Fail-Closed
	// =========================================================================
	t.Run("CoolingCryptoUSDTRailAttributionAndFailClosedSite", func(t *testing.T) {
		// P1-2: unknown site MUST fail closed (never default to THB)
		if _, err := repo.LoadSiteDisplayMeta(ctx, "ZZ"); !errors.Is(err, ErrSiteMismatch) {
			t.Fatalf("expected ErrSiteMismatch for unknown site ZZ, got %v", err)
		}

		// P1-1: user has active_primary_rail='NONE' (still in cooldown) with CRYPTO_USDT cooling_minor > 0.
		// Draw booked liability to CRYPTO_USDT rail bucket; FIAT bucket also has unrelated liability from other players.
		f := seedVaultFixture(t, conn, gen, 0)
		_, err := conn.ExecContext(ctx, `UPDATE bd_users SET first_deposit_completed = 1, active_primary_rail = 'NONE' WHERE id = ?`, f.userID)
		if err != nil {
			t.Fatalf("update user rail: %v", err)
		}
		_, err = conn.ExecContext(ctx, `INSERT INTO br_user_rail_net_deposits (user_id, rail, site_code, currency, cooling_minor, create_by, update_by)
			VALUES (?, 'CRYPTO_USDT', 'TH', 'THB', 50000, 'sys:test', 'sys:test')`, f.userID)
		if err != nil {
			t.Fatalf("insert cooling rail watermark: %v", err)
		}
		// Seed unrelated FIAT liability (9_000_000) and CRYPTO_USDT liability (4_000_000)
		_, _ = conn.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = 9000000 WHERE site_code='TH' AND rail='FIAT'`)
		_, _ = conn.ExecContext(ctx, `UPDATE br_rail_cover_buckets SET committed_liability_micro_usd = 4000000 WHERE site_code='TH' AND rail='CRYPTO_USDT'`)

		// Insert an unlocked PAID item whose cash ceiling is 4_000_000 micro_usd (manually mirror solvency on CRYPTO_USDT, not FIAT)
		itemID, _ := gen.NextID()
		snap := `{"delivery_mode":"FIXED","card_render_mode":"AUTO_SLAB","front_image_url":"perm/test/umbreon.png","back_image_url":"","shipping_billing_mode":"SLOT_BOX","slot_units":1}`
		_, err = conn.ExecContext(ctx, `
			INSERT INTO br_vault_items (
				id, item_no, site_code, owner_user_id, sku_id, warehouse_id,
				sku_code, sku_name, ip_code, sku_type,
				source_draw_id, source_pool_version_id, fairness_seed_id, tier_code, ticket_no, draw_nonce,
				supply_source, quota_revision, holds_physical_stock, holds_preorder_quota,
				status, origin_lineage, release_unlocked, ship_deadline_at, ship_expired,
				currency, frozen_fmv_minor, compiled_max_cash_minor, compiled_max_credit_minor,
				compiled_max_cash_micro_usd, out_of_stock_comp_micro_usd,
				item_snapshot_json, create_by, update_by
			) VALUES (?, ?, 'TH', ?, ?, ?, 'SKU-SPOT', 'Umbreon VMAX PSA 10', 'PKM', 'GRADED_CARD', ?, ?, ?, 'EPIC', 1000, 99, 'IN_VAULT', 0, 1, 0, 'KEPT', 'PAID', 1, ?, 0, 'THB', 15000, 13500, 13950, 4000000, 0, ?, 'sys:test', 'sys:test')`,
			itemID, fmt.Sprintf("VLTC%d", itemID%1_000_000_000), f.userID, f.skuSpotID, f.whID,
			f.drawOrderID, f.poolVerID, f.seedID, time.Now().UTC().Add(7*24*time.Hour), snap,
		)
		if err != nil {
			t.Fatalf("insert crypto-rail item: %v", err)
		}
		_, _ = conn.ExecContext(ctx, `UPDATE br_treasury_solvency SET eligible_kept_ceiling_micro_usd = eligible_kept_ceiling_micro_usd + 4000000 WHERE site_code='TH'`)

		if _, err := svc.SellBack(ctx, ExecuteSellbackInput{
			UserID:                   f.userID,
			UserPublicUID:            f.userPublicUID,
			SiteCode:                 "TH",
			VaultItemIDs:             []idgen.ID{itemID},
			ExpectedTotalCreditMinor: 13950,
			IdempotencyKey:           "idem-crypto-cool-1",
		}); err != nil {
			t.Fatalf("SellBack cooling CRYPTO_USDT failed: %v", err)
		}

		var fiatCommitted, usdtCommitted int64
		_ = conn.QueryRowContext(ctx, `SELECT committed_liability_micro_usd FROM br_rail_cover_buckets WHERE site_code='TH' AND rail='FIAT'`).Scan(&fiatCommitted)
		_ = conn.QueryRowContext(ctx, `SELECT committed_liability_micro_usd FROM br_rail_cover_buckets WHERE site_code='TH' AND rail='CRYPTO_USDT'`).Scan(&usdtCommitted)
		if fiatCommitted != 9_000_000 || usdtCommitted != 0 {
			t.Fatalf("P1-1 VIOLATION: expected FIAT=9000000 CRYPTO_USDT=0, got FIAT=%d CRYPTO_USDT=%d", fiatCommitted, usdtCommitted)
		}
	})
}

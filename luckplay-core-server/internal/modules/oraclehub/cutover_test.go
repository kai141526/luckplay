package oraclehub_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/oraclehub"
	"luckplay-core-server/internal/modules/packstudio"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func openS82TestDB(t *testing.T) *sql.DB {
	t.Helper()
	rawDSN := os.Getenv("MYSQL_DSN")
	if rawDSN == "" {
		rawDSN = os.Getenv("LUCKPLAY_TEST_MYSQL_DSN")
	}
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping MySQL S8.2 integration test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("open mysql: %v", err)
	}
	if err := db.Ping(); err != nil {
		_ = db.Close()
		t.Fatalf("ping mysql: %v", err)
	}
	migDir := filepath.Join("..", "..", "..", "migrations")
	if _, err := platformdb.ApplyUp(context.Background(), db, migDir); err != nil {
		_ = db.Close()
		t.Fatalf("ApplyUp: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestS82CutoverAndHistoryMySQL(t *testing.T) {
	db := openS82TestDB(t)
	ctx := context.Background()
	gen, err := idgen.NewGenerator(39)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	now := time.Date(2026, 7, 10, 0, 10, 0, 0, time.UTC)
	curNow := now
	clock := func() time.Time { return curNow }

	authRepo := adminauth.NewMySQLRepository(db)
	authSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{Clock: clock})
	packRepo := packstudio.NewMySQLRepository(db)
	svc := oraclehub.NewService(db, gen, authSvc, nil, false, clock)
	svc.SetPackCutover(packRepo)

	// Clean any prior test policy row
	_, _ = db.ExecContext(ctx, `DELETE FROM sys_kill_switches WHERE site_code = 'GLOBAL' AND switch_key = 'ORACLE_CUTOVER_POLICY'`)

	// 0. Verify default cutover policy is ALERT_ONLY + 300 bps
	defPol, err := svc.GetCutoverPolicy(ctx)
	if err != nil {
		t.Fatalf("GetCutoverPolicy default: %v", err)
	}
	if defPol.Mode != oraclehub.CutoverModeAlertOnly || defPol.DeadbandBps != 300 {
		t.Fatalf("expected default ALERT_ONLY:300, got %+v", defPol)
	}

	// Reject invalid modes / out-of-range deadbands
	if _, err := svc.UpdateCutoverPolicy(ctx, "adm:tester", oraclehub.UpdateCutoverPolicyInput{Mode: "YOLO", DeadbandBps: 300}); !errors.Is(err, oraclehub.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for bad mode, got %v", err)
	}
	if _, err := svc.UpdateCutoverPolicy(ctx, "adm:tester", oraclehub.UpdateCutoverPolicyInput{Mode: oraclehub.CutoverModeFullAuto, DeadbandBps: 50}); !errors.Is(err, oraclehub.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for deadband < 100, got %v", err)
	}

	// Seed TH site, FX rate (1 USD = 35 THB), pack margin policy, warehouse, IP, 3 SKUs, 2 Packs (PackA PUBLISHED, PackB DISABLED_RISK)
	ipID, _ := gen.NextID()
	whID, _ := gen.NextID()
	skuFloorID, _ := gen.NextID()
	skuMidID, _ := gen.NextID()
	skuManualID, _ := gen.NextID()
	packAID, _ := gen.NextID()
	packBID, _ := gen.NextID()
	pvA1ID, _ := gen.NextID()
	pvA0ID, _ := gen.NextID()
	pvB1ID, _ := gen.NextID()

	_, err = db.ExecContext(ctx, `
		INSERT INTO cnf_sites (
			site_code, site_name_i18n, currency, display_symbol, display_decimals, iana_timezone,
			calendar_type, languages_json, default_language, settlement_mode, is_enabled, version,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES ('TH', JSON_OBJECT('en','Thailand'), 'THB', '฿', 2, 'Asia/Bangkok', 'GREGORIAN', JSON_ARRAY('en','th'), 'th', 'LOCAL_CURRENCY', 1, 1, 0, 'test', 'test', ?, ?)
		ON DUPLICATE KEY UPDATE is_enabled = 1, is_delete = 0`, now, now)
	if err != nil {
		t.Fatalf("seed site TH: %v", err)
	}

	polID, _ := gen.NextID()
	_, err = db.ExecContext(ctx, `
		INSERT INTO cnf_site_policies (
			id, site_code, purpose, version, is_active, config_json, effective_at,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, 'TH', 'PACK_MARGIN', ?, 1,
		  '{"min_target_margin_permille":55,"rebate_envelope_permille":10,"cashout_rate_permille":850,"sellback_rate_permille":900,"max_deposit_fee_permille":20,"max_deposit_fee_fixed_minor":0,"ship_deadline_days":14}',
		  ?, 0, 'test', 'test', ?, ?)`, uint64(polID), uint64(polID)%100000+100, now.Add(-24*time.Hour), now, now)
	if err != nil {
		t.Fatalf("seed pack margin policy: %v", err)
	}

	fxID, _ := gen.NextID()
	_, err = db.ExecContext(ctx, `
		INSERT INTO cnf_fx_rate_versions (
			id, site_code, currency, version, buy_rate_micro, sell_rate_micro,
			fiat_payout_fee_minor, usdt_trc20_fee_micro_usd, usdt_bep20_fee_micro_usd,
			effective_at, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, 'TH', 'THB', ?, 35000000, 35000000, 0, 1000000, 500000, ?, 0, 'test', 'test', ?, ?)`,
		uint64(fxID), uint64(fxID)%100000+100, now.Add(-24*time.Hour), now, now)
	if err != nil {
		t.Fatalf("seed fx rate: %v", err)
	}

	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_warehouses (id, warehouse_code, warehouse_name, country_code, iana_timezone, is_enabled, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'S82 Test WH', 'TH', 'Asia/Bangkok', 1, 0, 'test', 'test', ?, ?)`,
		uint64(whID), fmt.Sprintf("WH-S82-%d", uint64(whID)%100000), now, now)
	if err != nil {
		t.Fatalf("seed warehouse: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO cnf_site_warehouses (site_code, warehouse_id, is_enabled, is_delete, create_by, update_by, created_at, updated_at)
		VALUES ('TH', ?, 1, 0, 'test', 'test', ?, ?)`, uint64(whID), now, now)
	if err != nil {
		t.Fatalf("seed site_warehouse: %v", err)
	}

	ipCode := fmt.Sprintf("PKM%d", uint64(ipID)%10000)
	_, err = db.ExecContext(ctx, `
		INSERT INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, is_active, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'Pokemon', JSON_OBJECT('en','Pokemon'), 1, 0, 'test', 'test', ?, ?)`,
		uint64(ipID), ipCode, now, now)
	if err != nil {
		t.Fatalf("seed ip: %v", err)
	}

	seedSKU := func(id idgen.ID, code, mode string, baseMicro int64) {
		t.Helper()
		_, err := db.ExecContext(ctx, `
			INSERT INTO bd_skus (
				id, sku_code, public_id, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, print_lang,
				display_name, display_name_i18n, front_image_url, back_image_url, card_render_mode,
				pricing_mode, base_fmv_micro_usd, shipping_billing_mode, slot_units, disabled_for_gacha,
				attributes_json, revision, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, 'GLOBAL', ?, ?, 'RAW_CARD', 'FIXED', 'EN', ?, JSON_OBJECT('en', ?),
			          'perm/test/front.png', 'perm/test/back.png', 'DIRECT_PHOTO', ?, ?, 'SLOT_BOX', 1, 0,
			          JSON_OBJECT(), 1, 0, 'test', 'test', ?, ?)`,
			uint64(id), code, "pub_"+code, uint64(ipID), ipCode, code, code, mode, baseMicro, now, now)
		if err != nil {
			t.Fatalf("seed sku %s: %v", code, err)
		}
		// Seed TH site price (1 USD = 35 THB => minor = microUSD * 35 / 10000)
		localMinor := uint64((baseMicro * 35) / 10_000)
		_, err = db.ExecContext(ctx, `
			INSERT INTO bd_sku_site_prices (
				sku_id, site_code, currency, approved_fmv_minor, approved_fmv_micro_usd,
				pricing_status, valid_until, valuation_version, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, 'TH', 'THB', ?, ?, 'APPROVED', ?, 1, 0, 'test', 'test', ?, ?)`,
			uint64(id), localMinor, uint64(baseMicro), now.Add(72*time.Hour), now, now)
		if err != nil {
			t.Fatalf("seed sku site price %s: %v", code, err)
		}
		// Seed IN_VAULT supply state + ample spot stock (> 10 to avoid low-stock/singleton blocks)
		_, err = db.ExecContext(ctx, `
			INSERT INTO br_inv_sku_supply_state (warehouse_id, sku_id, selected_source, active_quota_revision, latest_quota_revision, version, is_delete, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, 'IN_VAULT', 0, 0, 1, 0, 'test', 'test', ?, ?)`, uint64(whID), uint64(id), now, now)
		if err != nil {
			t.Fatalf("seed supply state %s: %v", code, err)
		}
		_, err = db.ExecContext(ctx, `
			INSERT INTO br_inv_supply_ledger (warehouse_id, sku_id, physical_on_hand, unallocated, pool_allocated_available, order_pre_reserved, granted_shippable, locked_in_transfer_or_ship, version, is_delete, create_by, update_by, created_at, updated_at)
			VALUES (?, ?, 50, 0, 50, 0, 0, 0, 1, 0, 'test', 'test', ?, ?)`, uint64(whID), uint64(id), now, now)
		if err != nil {
			t.Fatalf("seed supply ledger %s: %v", code, err)
		}
	}

	seedSKU(skuFloorID, fmt.Sprintf("S82-FLOOR-%d", uint64(skuFloorID)%10000), "ORACLE_SYNC", 10_000_000)   // $10
	seedSKU(skuMidID, fmt.Sprintf("S82-MID-%d", uint64(skuMidID)%10000), "ORACLE_SYNC", 40_000_000)         // $40
	seedSKU(skuManualID, fmt.Sprintf("S82-MAN-%d", uint64(skuManualID)%10000), "MANUAL_APPROVED", 100_000_000) // $100

	// Add oracle mapping for overview test
	if _, err := svc.UpsertMapping(ctx, "adm:test", oraclehub.UpsertMappingInput{
		SKUID:       skuMidID.String(),
		SourceCode:  oraclehub.SourcePriceCharting,
		ExternalKey: "pkm-s82-mid",
	}); err != nil {
		t.Fatalf("upsert mapping: %v", err)
	}

	// Build Pack A (PUBLISHED, price $30 = 1050.00 THB = 105000 minor; expected cost = $21.50 => plenty of margin > 5.5%)
	// Weights: Floor ($10) = 70,000,000; Mid ($40) = 25,000,000; Manual ($100) = 5,000,000 => E = 7 + 10 + 5 = $22.00
	draftCfg := packstudio.DraftPoolConfig{
		WeightMode: packstudio.WeightModeManual,
		Tiers: []packstudio.DraftTier{
			{TierCode: "COMMON", Label: "Common", SortOrder: 1},
			{TierCode: "RARE", Label: "Rare", SortOrder: 2},
			{TierCode: "CHASE", Label: "Chase", SortOrder: 3},
		},
		Items: []packstudio.DraftPoolItem{
			{SKUID: skuFloorID, WarehouseID: whID, TierCode: "COMMON", ManualWeight: 70_000_000},
			{SKUID: skuMidID, WarehouseID: whID, TierCode: "RARE", ManualWeight: 25_000_000},
			{SKUID: skuManualID, WarehouseID: whID, TierCode: "CHASE", ManualWeight: 5_000_000},
		},
	}
	draftBytes, _ := json.Marshal(draftCfg)

	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_packs (
			id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n,
			tag_label, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json,
			active_pool_version_id, latest_version_no, base_price_micro_usd, target_margin_permille,
			draw_count, status, revision, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'TH', ?, ?, 'VENDING', 'Pack A', JSON_OBJECT('en','Pack A'),
		          '', 'FOIL_POUCH', 'CUSTOM_MEDIA', 'perm/test/cover.png', JSON_OBJECT(), ?,
		          ?, 2, 30000000, 55, 0, 'PUBLISHED', 1, 0, 'test', 'test', ?, ?)`,
		uint64(packAID), fmt.Sprintf("PACK-A-%d", uint64(packAID)%10000), uint64(ipID), ipCode,
		string(draftBytes), uint64(pvA1ID), now, now)
	if err != nil {
		t.Fatalf("seed pack A: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_pack_site_listings (pack_id, site_code, pricing_mode, currency, local_price_minor, is_published, sort_order, published_at, unpublish_reason, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, 'TH', 'FIXED_LOCAL', 'THB', 105000, 1, 10, ?, '', 0, 'test', 'test', ?, ?)`,
		uint64(packAID), now, now, now)
	if err != nil {
		t.Fatalf("seed pack A listing: %v", err)
	}

	// Lingering SUPERSEDED v1 (with active 30s grace window) + ACTIVE v2 on Pack A
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_pool_versions (
			id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd,
			superseded_grace_until, halt_reason, manual_resume_required, margin_proof_json, tier_summary_json,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 1, 'VENDING', REPEAT('a',64), 'SUPERSEDED', 100000000, 22000000, ?, '', 0, JSON_ARRAY(), JSON_ARRAY(), 0, 'test', 'test', ?, ?),
		         (?, ?, 2, 'VENDING', REPEAT('b',64), 'ACTIVE', 100000000, 22000000, NULL, '', 0, JSON_ARRAY(), JSON_ARRAY(), 0, 'test', 'test', ?, ?)`,
		uint64(pvA0ID), uint64(packAID), now.Add(30*time.Second), now, now,
		uint64(pvA1ID), uint64(packAID), now, now)
	if err != nil {
		t.Fatalf("seed pack A pool versions: %v", err)
	}

	seedPVItem := func(pvID, skuID idgen.ID, tier string, w, start, end, cMax int64) {
		itemID, _ := gen.NextID()
		_, err := db.ExecContext(ctx, `
			INSERT INTO bd_pool_version_items (
				id, pool_version_id, sku_id, warehouse_id, supply_source, quota_revision, tier_code,
				weight, ticket_start, ticket_end, fmv_snapshot_currency, fmv_snapshot_minor, approved_price_version,
				c_max_micro_usd, compiled_max_cash_micro_usd, compiled_max_credit_micro_usd, out_of_stock_comp_micro_usd,
				currency_caps_json, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, 'IN_VAULT', 0, ?, ?, ?, ?, 'THB', ?, 1, ?, ?, ?, 0, JSON_ARRAY(), 0, 'test', 'test', ?, ?)`,
			uint64(itemID), uint64(pvID), uint64(skuID), uint64(whID), tier,
			w, start, end, uint64((cMax*35)/10_000), cMax, (cMax*850)/1000, (cMax*900)/1000, now, now)
		if err != nil {
			t.Fatalf("seed pv item: %v", err)
		}
	}
	seedPVItem(pvA1ID, skuFloorID, "COMMON", 70_000_000, 1, 70_000_000, 10_000_000)
	seedPVItem(pvA1ID, skuMidID, "RARE", 25_000_000, 70_000_001, 95_000_000, 40_000_000)
	seedPVItem(pvA1ID, skuManualID, "CHASE", 5_000_000, 95_000_001, 100_000_000, 100_000_000)

	// Seed Pack B already in DISABLED_RISK (must NEVER be auto-revived by S8.2!)
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_packs (
			id, pack_code, owner_site_code, ip_id, ip_code, pack_mode, display_name, display_name_i18n,
			tag_label, unbox_container_type, template_code, cover_image_url, cover_config_json, draft_pool_json,
			active_pool_version_id, latest_version_no, base_price_micro_usd, target_margin_permille,
			draw_count, status, revision, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 'TH', ?, ?, 'VENDING', 'Pack B Halted', JSON_OBJECT('en','Pack B Halted'),
		          '', 'FOIL_POUCH', 'CUSTOM_MEDIA', 'perm/test/cover.png', JSON_OBJECT(), ?,
		          NULL, 1, 30000000, 55, 0, 'DISABLED_RISK', 1, 0, 'test', 'test', ?, ?)`,
		uint64(packBID), fmt.Sprintf("PACK-B-%d", uint64(packBID)%10000), uint64(ipID), ipCode,
		string(draftBytes), now, now)
	if err != nil {
		t.Fatalf("seed pack B: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_pool_versions (
			id, pack_id, version_no, pack_mode, pool_hash, status, total_weight, expected_cost_micro_usd,
			superseded_grace_until, halt_reason, manual_resume_required, margin_proof_json, tier_summary_json,
			is_delete, create_by, update_by, created_at, updated_at
		) VALUES (?, ?, 1, 'VENDING', REPEAT('c',64), 'DISABLED_RISK', 100000000, 22000000, NULL, 'PRIOR_RISK_HALT', 1, JSON_ARRAY(), JSON_ARRAY(), 0, 'test', 'test', ?, ?)`,
		uint64(pvB1ID), uint64(packBID), now, now)
	if err != nil {
		t.Fatalf("seed pack B pv: %v", err)
	}

	// Helper to insert a batch + observations
	insertObs := func(batchTag string, skuID idgen.ID, src string, microUSD int64, status string, obsAt time.Time) {
		t.Helper()
		bid, _ := gen.NextID()
		oid, _ := gen.NextID()
		_, err := db.ExecContext(ctx, `
			INSERT INTO br_oracle_batches (
				id, batch_no, trigger_source, source_scope, status, requested_sku_count, observed_count, resolved_count,
				failed_sources_json, started_at, finished_at, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, 'SCHEDULE', ?, 'SUCCEEDED', 1, 1, 1, JSON_OBJECT(), ?, ?, 0, 'test', 'test', ?, ?)`,
			uint64(bid), fmt.Sprintf("B-%s-%d", batchTag, uint64(bid)%100000), src, obsAt, obsAt, obsAt, obsAt)
		if err != nil {
			t.Fatalf("insert batch: %v", err)
		}
		_, err = db.ExecContext(ctx, `
			INSERT INTO br_oracle_observations (
				id, batch_id, sku_id, source_code, quote_currency, raw_price_minor, fx_rate_micro,
				normalized_micro_usd, listing_count, in_stock, confidence_tier, observed_at,
				adjudication_status, reject_reason, raw_evidence_json, is_delete, create_by, update_by, created_at, updated_at
			) VALUES (?, ?, ?, ?, 'USD', ?, 1000000, ?, 5, 1, 'HIGH', ?, ?, '', JSON_OBJECT(), 0, 'test', 'test', ?, ?)`,
			uint64(oid), uint64(bid), uint64(skuID), src, microUSD/10_000, microUSD, obsAt, status, obsAt, obsAt)
		if err != nil {
			t.Fatalf("insert obs: %v", err)
		}
	}

	// === SCENARIO 1: Default ALERT_ONLY mode ===
	// Insert historical points + fresh +10% on SKU_MID ($44) + -35% crash on SKU_MANUAL ($65, IGNORED_MANUAL -> C-05!)
	insertObs("D2", skuMidID, oraclehub.SourcePriceCharting, 40_000_000, oraclehub.StatusSelected, now.Add(-48*time.Hour))
	insertObs("D1", skuMidID, oraclehub.SourceCollectr, 42_000_000, oraclehub.StatusSelected, now.Add(-24*time.Hour))
	insertObs("D0", skuMidID, oraclehub.SourcePriceCharting, 44_000_000, oraclehub.StatusSelected, now.Add(-5*time.Minute))
	insertObs("F0", skuFloorID, oraclehub.SourcePriceCharting, 10_100_000, oraclehub.StatusSelected, now.Add(-1*time.Hour)) // +1% inside 300bps deadband
	insertObs("MCRASH", skuManualID, oraclehub.SourcePriceCharting, 65_000_000, oraclehub.StatusIgnoredManual, now.Add(-1*time.Hour))

	sum1, err := svc.RunStrategyACutover(ctx, "MANUAL", "adm:tester")
	if err != nil {
		t.Fatalf("Scenario 1 RunStrategyACutover: %v", err)
	}
	if sum1.Mode != oraclehub.CutoverModeAlertOnly || sum1.CrashAlerts < 1 || sum1.SKUsDisabled != 0 || sum1.PacksHalted != 0 || sum1.FMVUpdatedSKUs != 0 || sum1.PacksRebalanced != 0 {
		t.Fatalf("ALERT_ONLY must emit alert with ZERO mutations, got %+v", sum1)
	}

	// === SCENARIO 2: FULL_AUTO normal Strategy A cutover + deadband skip + non-revival ===
	// Remove Scenario 1's crash observation on SKU_MANUAL so Scenario 2 exercises clean normal Strategy A rebalance
	_, _ = db.ExecContext(ctx, `DELETE FROM br_oracle_observations WHERE sku_id = ?`, uint64(skuManualID))
	insertObs("MREC", skuManualID, oraclehub.SourcePriceCharting, 100_000_000, oraclehub.StatusIgnoredManual, now.Add(-10*time.Minute))
	if _, err := svc.UpdateCutoverPolicy(ctx, "adm:tester", oraclehub.UpdateCutoverPolicyInput{
		Mode:        oraclehub.CutoverModeFullAuto,
		DeadbandBps: 300,
	}); err != nil {
		t.Fatalf("UpdateCutoverPolicy FULL_AUTO: %v", err)
	}

	sum2, err := svc.RunStrategyACutover(ctx, "SCHEDULE", "sys:cutover")
	if err != nil {
		t.Fatalf("Scenario 2 RunStrategyACutover: %v", err)
	}
	if sum2.FMVUpdatedSKUs != 1 || sum2.DeadbandSkippedSKUs != 1 || sum2.PacksRebalanced != 1 {
		t.Fatalf("expected 1 FMV updated (SKU_MID), 1 deadband skipped (SKU_FLOOR), 1 pack rebalanced (Pack A), got %+v", sum2)
	}

	// Verify Pack A rolled to version 3 ACTIVE with sum(weights) == 1e8 and old v2 SUPERSEDED with 30s grace
	var pStatus string
	var pLatest uint32
	var activePVID uint64
	if err := db.QueryRowContext(ctx, `SELECT status, latest_version_no, active_pool_version_id FROM bd_packs WHERE id = ?`, uint64(packAID)).
		Scan(&pStatus, &pLatest, &activePVID); err != nil {
		t.Fatalf("read pack A after rebalance: %v", err)
	}
	if pStatus != "PUBLISHED" || pLatest != 3 {
		t.Fatalf("expected Pack A PUBLISHED v3, got status=%s latest=%d", pStatus, pLatest)
	}
	var weightSum int64
	if err := db.QueryRowContext(ctx, `SELECT SUM(weight) FROM bd_pool_version_items WHERE pool_version_id = ?`, activePVID).Scan(&weightSum); err != nil {
		t.Fatalf("sum weights v3: %v", err)
	}
	if weightSum != 100_000_000 {
		t.Fatalf("expected v3 weight sum 100,000,000, got %d", weightSum)
	}
	// Verify SKU_MID weight strictly decreased (since its FMV increased from $40 -> $44)
	var midWeightV3 int64
	if err := db.QueryRowContext(ctx, `SELECT weight FROM bd_pool_version_items WHERE pool_version_id = ? AND sku_id = ?`, activePVID, uint64(skuMidID)).Scan(&midWeightV3); err != nil {
		t.Fatalf("read mid weight v3: %v", err)
	}
	if midWeightV3 >= 25_000_000 || midWeightV3 <= 0 {
		t.Fatalf("expected Strategy A to reduce SKU_MID weight below 25,000,000, got %d", midWeightV3)
	}
	// Verify Pack B stayed DISABLED_RISK (NEVER auto-revived!)
	var pbStatus string
	if err := db.QueryRowContext(ctx, `SELECT status FROM bd_packs WHERE id = ?`, uint64(packBID)).Scan(&pbStatus); err != nil {
		t.Fatalf("read pack B: %v", err)
	}
	if pbStatus != "DISABLED_RISK" {
		t.Fatalf("CRITICAL: Pack B must remain DISABLED_RISK, got %s", pbStatus)
	}

	// === SCENARIO 3: GUARD_HALT_ONLY Crash Stop on MANUAL_APPROVED (C-05) + 30s Grace Revocation ===
	if _, err := svc.UpdateCutoverPolicy(ctx, "adm:tester", oraclehub.UpdateCutoverPolicyInput{
		Mode:        oraclehub.CutoverModeGuardHaltOnly,
		DeadbandBps: 300,
	}); err != nil {
		t.Fatalf("UpdateCutoverPolicy GUARD_HALT_ONLY: %v", err)
	}
	curNow = now.Add(5 * time.Minute)
	insertObs("MCRASH2", skuManualID, oraclehub.SourcePriceCharting, 60_000_000, oraclehub.StatusIgnoredManual, curNow.Add(-1*time.Minute))

	sum3, err := svc.RunStrategyACutover(ctx, "SCHEDULE", "sys:cutover")
	if err != nil {
		t.Fatalf("Scenario 3 RunStrategyACutover: %v", err)
	}
	if sum3.CrashAlerts < 1 || sum3.SKUsDisabled != 1 || sum3.PacksHalted != 1 {
		t.Fatalf("expected C-05 crash stop to disable SKU_MANUAL & halt Pack A, got %+v", sum3)
	}

	// Verify Pack A is DISABLED_RISK AND ALL lingering SUPERSEDED versions had 30s grace revoked to NULL!
	if err := db.QueryRowContext(ctx, `SELECT status FROM bd_packs WHERE id = ?`, uint64(packAID)).Scan(&pStatus); err != nil {
		t.Fatalf("read pack A after crash halt: %v", err)
	}
	if pStatus != "DISABLED_RISK" {
		t.Fatalf("expected Pack A DISABLED_RISK after C-05 crash, got %s", pStatus)
	}
	var activeGraceCount int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM bd_pool_versions WHERE pack_id = ? AND superseded_grace_until IS NOT NULL`, uint64(packAID)).Scan(&activeGraceCount); err != nil {
		t.Fatalf("check grace revocation: %v", err)
	}
	if activeGraceCount != 0 {
		t.Fatalf("CRITICAL T0-5: expected 0 remaining grace windows on Pack A after emergency halt, got %d", activeGraceCount)
	}
	// Verify SKU_MANUAL's manual base_fmv_micro_usd was NOT overwritten!
	var manFMV int64
	var manDisabled uint8
	if err := db.QueryRowContext(ctx, `SELECT base_fmv_micro_usd, disabled_for_gacha FROM bd_skus WHERE id = ?`, uint64(skuManualID)).Scan(&manFMV, &manDisabled); err != nil {
		t.Fatalf("read SKU_MANUAL: %v", err)
	}
	if manFMV != 100_000_000 || manDisabled != 1 {
		t.Fatalf("expected SKU_MANUAL FMV untouched ($100) and disabled_for_gacha=1, got fmv=%d disabled=%d", manFMV, manDisabled)
	}

	// === SCENARIO 4: SKU Price History Chart API (7d, multi-source, reverse-chronological paged logs, >90d cap) ===
	hist, err := svc.GetSKUPriceHistory(ctx, skuMidID.String(), oraclehub.SKUHistoryQuery{
		Days:     7,
		Page:     1,
		PageSize: 2,
	})
	if err != nil {
		t.Fatalf("GetSKUPriceHistory: %v", err)
	}
	if len(hist.DailySeries) < 3 || len(hist.Sources) != 2 || hist.Logs.Total != 3 || len(hist.Logs.Items) != 2 {
		t.Fatalf("unexpected history response: days=%d sources=%v total=%d pageItems=%d", len(hist.DailySeries), hist.Sources, hist.Logs.Total, len(hist.Logs.Items))
	}
	// Verify reverse chronological order in logs
	if hist.Logs.Items[0].ObservedAt < hist.Logs.Items[1].ObservedAt {
		t.Fatalf("expected logs sorted descending, got %s before %s", hist.Logs.Items[0].ObservedAt, hist.Logs.Items[1].ObservedAt)
	}
	// Verify >90d rejection
	if _, err := svc.GetSKUPriceHistory(ctx, skuMidID.String(), oraclehub.SKUHistoryQuery{
		FromDate: "2026-01-01",
		ToDate:   "2026-06-01",
	}); !errors.Is(err, oraclehub.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for >90d range, got %v", err)
	}

	// === SCENARIO 5: Unified Overview API ===
	ov, err := svc.ListSKUOracleOverview(ctx, "ALL", "S82-MID", 20)
	if err != nil {
		t.Fatalf("ListSKUOracleOverview: %v", err)
	}
	if len(ov) != 1 || ov[0].SKUID != strconv.FormatUint(uint64(skuMidID), 10) || ov[0].LatestRefMicroUSD != 44_000_000 {
		t.Fatalf("unexpected overview response: %+v", ov)
	}
}

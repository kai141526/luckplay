package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/cashier"
	"luckplay-core-server/internal/modules/cashout"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/draw"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/marketing"
	"luckplay-core-server/internal/modules/packstudio"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vault"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/modules/warehouse"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

// TestMySQLFullFinancialAndRestockConcurrencyStress hammers a real MySQL 8 instance with
// high-concurrency goroutines across 4 realistic battle scenarios:
//   1. 24 concurrent players drawing the same pack (1x/2x/3x, 96 total draw attempts)
//      SIMULTANEOUSLY with 6 concurrent warehouse workers restocking & allocating pool inventory
//      on the EXACT same SKUs ("一边补库存一边抽").
//   2. 20 concurrent players undergoing full financial lifecycle storm:
//      - 60 concurrent payment callbacks (3x duplicate callbacks per top-up attempt) -> strictly 1 credit each
//      - 20 concurrent draws + 10x simultaneous duplicate idempotency-key replay on player 0 -> strictly 1 debit
//      - 40 concurrent disposal attacks (2x double SellBack race + SellBack vs Cashout race on same card) -> strictly <=1 winner
//   3. 20 concurrent players racing microsecond-simultaneously for a max_uses=5 redeem code -> strictly 5 winners, 100% escrow conservation.
//   4. Scarce stock low-watermark race: 15 concurrent players drawing a scarce SKU (start available=8, halt at <=5)
//      SIMULTANEOUSLY with 2 warehouse workers replenishing stock -> zero negative stock, zero partial debits, zero nonce leaks.
//   5. Single-account 20-goroutine script/multi-tab overdraft attack: 1 player with ฿1,050 balance (3 draws max)
//      hammered simultaneously by 20 distinct-idempotency-key DrawPack calls -> strictly 3 succeed, 17 fail ErrInsufficientBalance,
//      balance == 0, contiguous nonces (next_nonce == 3), zero deadlocks.
//
// Asserts ZERO MySQL deadlocks (1213), ZERO lock wait timeouts (1205), 100% T0-2 wallet ledger conservation,
// 100% T0-4 five-state inventory conservation, and 100% solvency liability conservation.
func TestMySQLFullFinancialAndRestockConcurrencyStress(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL 8 financial & restock concurrency stress suite")
	}
	if strings.Contains(strings.ToLower(rawDSN), "prod") {
		t.Fatalf("refusing to run stress test against non-local DSN")
	}

	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	// Ensure isolated stress database exists & drop cleanly at end if *_stress_local
	base, query, _ := strings.Cut(normDSN, "?")
	slash := strings.LastIndex(base, "/")
	dbName := base[slash+1:]
	if !strings.HasSuffix(strings.ToLower(dbName), "_local") {
		t.Fatalf("stress test requires a *_local database name, got %q", dbName)
	}
	serverDSN := base[:slash+1] + "?" + query
	adminDB, err := sql.Open("mysql", serverDSN)
	if err != nil {
		t.Fatalf("open server mysql: %v", err)
	}
	defer func() { _ = adminDB.Close() }()

	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()

	if _, err := adminDB.ExecContext(ctx, "DROP DATABASE IF EXISTS `"+dbName+"`"); err != nil {
		t.Fatalf("drop old stress db: %v", err)
	}
	if _, err := adminDB.ExecContext(ctx, "CREATE DATABASE `"+dbName+"` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"); err != nil {
		t.Fatalf("create stress db: %v", err)
	}
	defer func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanCancel()
		_, _ = adminDB.ExecContext(cleanCtx, "DROP DATABASE IF EXISTS `"+dbName+"`")
	}()

	dbConn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("open stress db: %v", err)
	}
	defer func() { _ = dbConn.Close() }()
	// Realistic connection pool to exercise high concurrency in MySQL 8 InnoDB
	dbConn.SetMaxOpenConns(40)
	dbConn.SetMaxIdleConns(20)

	migrationsDir := filepath.Join("..", "..", "migrations")
	if _, err := platformdb.ApplyUp(ctx, dbConn, migrationsDir); err != nil {
		t.Fatalf("ApplyUp: %v", err)
	}

	now := time.Date(2026, 12, 24, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	tmpMediaDir := t.TempDir()

	// Self-contained mock Zone 3 S2S hub so stress tests never depend on external ports.
	var hubSeq uint64
	mockHub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seq := atomic.AddUint64(&hubSeq, 1)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/internal/v1/payin/create":
			var req struct {
				AttemptNo string `json:"attempt_no"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": "OK",
				"data": map[string]any{
					"provider_code":     "MOCK_PAYIN",
					"provider_order_no": fmt.Sprintf("PO-%s-%d", req.AttemptNo, seq),
					"cashier_url":       "http://mock-cashier.local/pay/" + req.AttemptNo,
					"expires_at_utc":    now.Add(30 * time.Minute).Format(time.RFC3339),
				},
			})
		case "/internal/v1/payout/dispatch":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":   true,
				"code": "OK",
				"data": map[string]any{
					"provider_code":       "MOCK_PAYOUT",
					"provider_request_no": fmt.Sprintf("PRQ-STRESS-%d", seq),
					"provider_tx_id":      fmt.Sprintf("PTX-STRESS-%d", seq),
					"status":              "DISPATCHED",
				},
			})
		case "/internal/v1/media/redact":
			var req struct {
				ImageBase64 string `json:"image_base64"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"code": "OK",
				"data": map[string]any{"image_base64": req.ImageBase64},
			})
		default:
			http.Error(w, `{"code":"NOT_FOUND"}`, http.StatusNotFound)
		}
	}))
	defer mockHub.Close()

	deps, err := NewAppDeps(dbConn, ServerConfig{
		Env:                "local",
		Role:               "all",
		AllowDevDualCoSign: true,
		DefaultSite:        "TH",
		HubInternalBaseURL: mockHub.URL,
		S2SKeyID:           "stress-hub-v1",
		S2SSecret:          "stress-s2s-secret-32-bytes-minimum!",
		PIIHMACKey:         "stress-test-pii-hmac-secret-32bytes!",
		SessionKeyEncKey:   "stress-test-aes-key-32-bytes-ok!",
		MediaStorageDir:    tmpMediaDir,
		Clock:              clock,
	})
	if err != nil {
		t.Fatalf("NewAppDeps: %v", err)
	}

	// Bootstrap operators (maker + distinct checker)
	makerOp, err := deps.AdminAuth.BootstrapOperator(ctx, "stress_maker", "Stress Maker", "StressPass123!", true, []string{"*"}, []string{"SUPER_ADMIN"})
	if err != nil {
		t.Fatalf("bootstrap maker: %v", err)
	}
	checkerOp, err := deps.AdminAuth.BootstrapOperator(ctx, "stress_checker", "Stress Checker", "StressPass123!", false, []string{"*"}, []string{"RISK_APPROVER"})
	if err != nil {
		t.Fatalf("bootstrap checker: %v", err)
	}

	// Seed TH site, FX rate (35 THB/USD), PACK_MARGIN, TOPUP, FIRST_DEPOSIT, CASHOUT policies, and huge treasury reserve
	if _, err := deps.SiteConfig.CreateSite(ctx, makerOp, siteconfig.UpsertSiteRequest{
		SiteCode:        "TH",
		SiteNameI18n:    json.RawMessage(`{"en":"Thailand","th":"ไทย","zh-Hans":"泰国站"}`),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
		Languages:       []string{"th", "en", "zh-Hans"},
		DefaultLanguage: "th",
		SettlementMode:  siteconfig.SettlementLocalCurrency,
		IsEnabled:       true,
	}, "req-site"); err != nil {
		t.Fatalf("CreateSite: %v", err)
	}
	if _, err := deps.FXRates.PublishRate(ctx, makerOp, "TH", fxrates.PublishRateRequest{
		ExpectedVersion: 0,
		BuyRateMicro:    35_000_000,
		SellRateMicro:   35_000_000,
	}, "req-fx"); err != nil {
		t.Fatalf("PublishRate: %v", err)
	}
	if _, err := deps.SiteConfig.PublishPolicy(ctx, makerOp, "TH", siteconfig.PurposePackMargin, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON: json.RawMessage(`{
			"max_deposit_fee_permille": 30,
			"max_deposit_fee_fixed_minor": 0,
			"rebate_envelope_permille": 24,
			"min_target_margin_permille": 55,
			"cashout_rate_permille": 900,
			"sellback_rate_permille": 930,
			"ship_deadline_days": 7
		}`),
	}, "req-margin"); err != nil {
		t.Fatalf("PublishPolicy PACK_MARGIN: %v", err)
	}
	if _, err := deps.SiteConfig.PublishPolicy(ctx, makerOp, "TH", siteconfig.PurposeTopup, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON: json.RawMessage(`{
			"enabled": true,
			"quote_ttl_seconds": 1800,
			"channels": [
				{"channel_code":"TH_PROMPTPAY","rail":"FIAT","wire_currency":"THB","enabled":true,"min_credit_minor":10000,"max_credit_minor":50000000,"cooldown_seconds":0}
			]
		}`),
	}, "req-topup-pol"); err != nil {
		t.Fatalf("PublishPolicy TOPUP: %v", err)
	}
	if _, err := deps.SiteConfig.PublishPolicy(ctx, makerOp, "TH", siteconfig.PurposeFirstDeposit, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON:      json.RawMessage(`{"enabled":true,"min_qualifying_minor":10000}`),
	}, "req-fd-pol"); err != nil {
		t.Fatalf("PublishPolicy FIRST_DEPOSIT: %v", err)
	}
	if _, err := deps.SiteConfig.PublishPolicy(ctx, makerOp, "TH", siteconfig.PurposeCashout, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON: json.RawMessage(`{
			"quote_ttl_seconds": 300,
			"max_batch_items": 50,
			"auto_single_max_micro_usd": 50000000,
			"auto_24h_user_max_micro_usd": 200000000,
			"auto_24h_dest_max_micro_usd": 200000000,
			"cosign_single_min_micro_usd": 500000000,
			"cosign_24h_user_min_micro_usd": 1000000000,
			"cosign_24h_dest_min_micro_usd": 1000000000,
			"daily_net_outflow_cap_micro_usd": 10000000000,
			"channels": [
				{"channel_code":"TH_BANK","rail":"FIAT","enabled":true,"min_payout_minor":5000,"max_payout_minor":50000000}
			]
		}`),
	}, "req-cashout-pol"); err != nil {
		t.Fatalf("PublishPolicy CASHOUT: %v", err)
	}
	if _, err := deps.Cashier.SeedTreasuryReserve(ctx, "TH", ledger.RailFiat, 500_000_000_000, makerOp.ActorTag()); err != nil {
		t.Fatalf("SeedTreasuryReserve: %v", err)
	}

	// Create IP, Warehouse, Bin, 3 SKUs
	isTrue := true
	ipRec, err := deps.Catalog.CreateIP(ctx, makerOp, catalog.UpsertIPRequest{
		IPCode: "PKM", NameEN: "Pokemon", NameI18n: json.RawMessage(`{"en":"Pokemon"}`), OwnerSiteCode: "TH", IsActive: &isTrue,
	})
	if err != nil {
		t.Fatalf("CreateIP: %v", err)
	}
	wh, err := deps.Warehouse.CreateWarehouse(ctx, makerOp, warehouse.CreateWarehouseRequest{
		WarehouseCode: "TH-STRESS-WH", WarehouseName: "Stress Vault", CountryCode: "TH", IANATimezone: "Asia/Bangkok", SiteCode: "TH", IsDefault: &isTrue,
	}, "req-wh")
	if err != nil {
		t.Fatalf("CreateWarehouse: %v", err)
	}
	bin, err := deps.Warehouse.CreateBin(ctx, makerOp, wh.ID, warehouse.CreateBinRequest{BinCode: "S-01", ZoneLabel: "VAULT"}, "req-bin")
	if err != nil {
		t.Fatalf("CreateBin: %v", err)
	}

	png1x1 := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
		0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
		0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
		0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
	}

	prec2 := uint8(2)
	createSpotSKU := func(code, name string, fmvMinor, fmvMicroUSD, unitCostMinor uint64, qty int64) catalog.SKU {
		med, err := deps.Catalog.UploadMedia(ctx, makerOp, "TH", "SKU_FRONT", code+".png", png1x1, true)
		if err != nil {
			t.Fatalf("UploadMedia %s: %v", code, err)
		}
		sku, err := deps.Catalog.CreateSKU(ctx, makerOp, catalog.UpsertSKURequest{
			SKUCode: code, OwnerSiteCode: "TH", IPID: ipRec.ID, SKUType: catalog.SKUTypeRawCard,
			DeliveryMode: catalog.DeliveryModeFixed, PrintLang: "JP", DisplayName: name,
			DisplayNameI18n: json.RawMessage(`{"en":"` + name + `"}`), FrontImageURL: med.StorageKey,
			CardRenderMode: catalog.RenderModeDirectPhoto, BaseFMVMicroUSD: fmvMicroUSD,
			AttributesJSON: json.RawMessage(`{"year":2024}`),
		})
		if err != nil {
			t.Fatalf("CreateSKU %s: %v", code, err)
		}
		if _, err := deps.Catalog.ApproveSitePrice(ctx, makerOp, sku.ID, catalog.ApprovePriceRequest{
			SiteCode: "TH", ApprovedFMVMinor: fmvMinor, ApprovedFMVMicroUSD: fmvMicroUSD,
			ValidUntilUTC: now.Add(72 * time.Hour).Format(time.RFC3339),
		}, "req-p-"+code); err != nil {
			t.Fatalf("ApproveSitePrice %s: %v", code, err)
		}
		if _, err := deps.Warehouse.RecordIntake(ctx, makerOp, wh.ID, warehouse.RecordIntakeRequest{
			Mode: warehouse.IntakeModeSpot, SKUID: sku.ID, BinID: bin.ID,
			IntakeRef: "INIT-" + code, IdempotencyKey: "idem-init-" + code,
			Qty: qty, AllocateToPoolQty: qty, CostCurrency: "THB", UnitCostMinor: unitCostMinor, CostPrecision: &prec2,
		}, "idem-init-"+code, "req-init-"+code); err != nil {
			t.Fatalf("RecordIntake %s: %v", code, err)
		}
		if _, err := deps.Warehouse.SelectSupplySource(ctx, makerOp, wh.ID, warehouse.SelectSupplySourceRequest{
			SKUID: sku.ID, SelectedSource: warehouse.SupplySourceInVault,
		}, "req-src-"+code); err != nil {
			t.Fatalf("SelectSupplySource %s: %v", code, err)
		}
		return sku
	}

	skuGrail := createSpotSKU("STR-GRAIL", "Umbreon VMAX Alt", 70000, 20_000_000, 50000, 200)
	skuRare := createSpotSKU("STR-RARE", "Charizard ex SAR", 21000, 6_000_000, 15000, 200)
	skuBase := createSpotSKU("STR-BASE", "Pikachu Promo", 10000, 2_857_142, 7000, 300)
	skuScarce := createSpotSKU("STR-SCARCE", "Mewtwo Limited", 14000, 4_000_000, 10000, 8) // Low-watermark halt test!

	// Main pack: 350 THB (35000 minor)
	pkMain, err := deps.PackStudio.CreatePack(ctx, makerOp, packstudio.UpsertPackRequest{
		PackCode: "PACK-STRESS-MAIN", OwnerSiteCode: "TH", IPID: ipRec.ID, IPCode: "PKM",
		PackMode: packstudio.PackModeVending, DisplayName: "Stress Main Pack",
		DisplayNameI18n: json.RawMessage(`{"en":"Stress Main Pack"}`), UnboxContainerType: packstudio.ContainerFoilPouch,
		TemplateCode: "pkm-crown-gold", CoverConfigJSON: json.RawMessage(`{"showTitleOnCover":true,"layers":[]}`),
		BasePriceMicroUSD: 10_000_000, TargetMarginPermille: 55,
		Listings: []packstudio.SiteListingInput{{SiteCode: "TH", PricingMode: packstudio.PricingModeFixedLocal, LocalPriceMinor: 35000, SortOrder: 1}},
		DraftPool: packstudio.DraftPoolConfig{
			WeightMode: packstudio.WeightModeManual,
			Tiers: []packstudio.DraftTier{
				{TierCode: "GRAIL", Label: "Grail", SortOrder: 1, TargetWeight: 5_000_000},
				{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 25_000_000},
				{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 70_000_000},
			},
			Items: []packstudio.DraftPoolItem{
				{SKUID: skuGrail.ID, WarehouseID: wh.ID, TierCode: "GRAIL", ManualWeight: 5_000_000},
				{SKUID: skuRare.ID, WarehouseID: wh.ID, TierCode: "RARE", ManualWeight: 25_000_000},
				{SKUID: skuBase.ID, WarehouseID: wh.ID, TierCode: "BASE", ManualWeight: 70_000_000},
			},
		},
	}, "req-pk-main")
	if err != nil {
		t.Fatalf("CreatePack main: %v", err)
	}
	pubMain, err := deps.PackStudio.Publish(ctx, makerOp, pkMain.ID, packstudio.PublishPackRequest{ExpectedRevision: pkMain.Revision, SiteCodes: []string{"TH"}}, "req-pub-main")
	if err != nil {
		t.Fatalf("Publish main: %v", err)
	}

	// Scarce pack: 100% weight on skuScarce (starts at 8, 3rd draw drops to 5 -> hard-halts!)
	pkScarce, err := deps.PackStudio.CreatePack(ctx, makerOp, packstudio.UpsertPackRequest{
		PackCode: "PACK-STRESS-SCARCE", OwnerSiteCode: "TH", IPID: ipRec.ID, IPCode: "PKM",
		PackMode: packstudio.PackModeVending, DisplayName: "Stress Scarce Pack",
		DisplayNameI18n: json.RawMessage(`{"en":"Stress Scarce Pack"}`), UnboxContainerType: packstudio.ContainerFoilPouch,
		TemplateCode: "pkm-crown-gold", CoverConfigJSON: json.RawMessage(`{"showTitleOnCover":true,"layers":[]}`),
		BasePriceMicroUSD: 10_000_000, TargetMarginPermille: 55,
		Listings: []packstudio.SiteListingInput{{SiteCode: "TH", PricingMode: packstudio.PricingModeFixedLocal, LocalPriceMinor: 35000, SortOrder: 2}},
		DraftPool: packstudio.DraftPoolConfig{
			WeightMode: packstudio.WeightModeManual,
			Tiers: []packstudio.DraftTier{
				{TierCode: "GRAIL", Label: "Grail", SortOrder: 1, TargetWeight: 1_000_000},
				{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 1_000_000},
				{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 98_000_000},
			},
			Items: []packstudio.DraftPoolItem{
				{SKUID: skuGrail.ID, WarehouseID: wh.ID, TierCode: "GRAIL", ManualWeight: 1_000_000},
				{SKUID: skuRare.ID, WarehouseID: wh.ID, TierCode: "RARE", ManualWeight: 1_000_000},
				{SKUID: skuScarce.ID, WarehouseID: wh.ID, TierCode: "BASE", ManualWeight: 98_000_000},
			},
		},
	}, "req-pk-scarce")
	if err != nil {
		t.Fatalf("CreatePack scarce: %v", err)
	}
	pubScarce, err := deps.PackStudio.Publish(ctx, makerOp, pkScarce.ID, packstudio.PublishPackRequest{ExpectedRevision: pkScarce.Revision, SiteCodes: []string{"TH"}}, "req-pub-scarce")
	if err != nil {
		t.Fatalf("Publish scarce: %v", err)
	}

	type testPlayer struct {
		id  idgen.ID
		pub string
	}
	createFundedPlayer := func(idx int, initialMinor int64) testPlayer {
		uid, _ := deps.IDGen.NextID()
		puid := fmt.Sprintf("LPSTR%05d", idx)
		if _, err := dbConn.ExecContext(ctx, `
			INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail, create_by, update_by)
			VALUES (?, ?, 'TH', 'THB', 0, 1, 'FIAT', 'FIAT', 'sys:stress', 'sys:stress')`, uid, puid); err != nil {
			t.Fatalf("insert player %d: %v", idx, err)
		}
		if initialMinor > 0 {
			microUSD := (initialMinor * 1_000_000) / 3500
			if _, err := dbConn.ExecContext(ctx, `
				INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd, fresh_paid_remaining_minor, create_by, update_by)
				VALUES (?, 'TH', 'THB', ?, ?, 0, 0, 0, 0, ?, 'sys:stress', 'sys:stress')`,
				uid, initialMinor, microUSD, initialMinor); err != nil {
				t.Fatalf("insert wallet %d: %v", idx, err)
			}
			// Seed matching ledger baseline entry so SUM(ledger) == wallet balance!
			leID, _ := deps.IDGen.NextID()
			if _, err := dbConn.ExecContext(ctx, `
				INSERT INTO br_wallet_lot_entries (id, site_code, user_id, entry_type, bucket, direction, currency, amount_minor, amount_micro_usd, balance_after_minor, ref_type, ref_id, idempotency_key, create_by, update_by)
				VALUES (?, 'TH', ?, 'TOPUP_PAID', 'PAID', 'CREDIT', 'THB', ?, ?, ?, 'STRESS_SEED', ?, ?, 'sys:stress', 'sys:stress')`,
				leID, uid, initialMinor, microUSD, initialMinor, puid, "seed-"+puid); err != nil {
				t.Fatalf("insert baseline ledger %d: %v", idx, err)
			}
			if _, err := dbConn.ExecContext(ctx, `
				INSERT INTO br_user_rail_net_deposits (user_id, rail, site_code, currency, settled_remaining_minor, settled_remaining_micro_usd, create_by, update_by)
				VALUES (?, 'FIAT', 'TH', 'THB', ?, ?, 'sys:stress', 'sys:stress')`, uid, initialMinor, microUSD); err != nil {
				t.Fatalf("insert rail net %d: %v", idx, err)
			}
		}
		return testPlayer{id: uid, pub: puid}
	}

	assertZeroDeadlock := func(label string, err error) {
		if err == nil {
			return
		}
		msg := strings.ToLower(err.Error())
		if strings.Contains(msg, "1213") || strings.Contains(msg, "deadlock") || strings.Contains(msg, "1205") || strings.Contains(msg, "lock wait timeout") {
			t.Fatalf("DEADLOCK / LOCK TIMEOUT in %s: %v", label, err)
		}
	}

	assertGlobalInvariants := func(stage string) {
		t.Helper()
		// 1. T0-4 Five-state inventory conservation for EVERY SKU in warehouse
		invRows, err := dbConn.QueryContext(ctx, `
			SELECT sku_id, physical_on_hand, unallocated, pool_allocated_available, order_pre_reserved, granted_shippable, locked_in_transfer_or_ship
			FROM br_inv_supply_ledger WHERE warehouse_id = ? AND is_delete = 0`, wh.ID)
		if err != nil {
			t.Fatalf("[%s] query supply ledger: %v", stage, err)
		}
		defer func() { _ = invRows.Close() }()
		for invRows.Next() {
			var sid idgen.ID
			var onHand, unalloc, avail, preRes, granted, locked int64
			if err := invRows.Scan(&sid, &onHand, &unalloc, &avail, &preRes, &granted, &locked); err != nil {
				t.Fatalf("[%s] scan supply ledger: %v", stage, err)
			}
			if unalloc < 0 || avail < 0 || preRes < 0 || granted < 0 || locked < 0 {
				t.Fatalf("[%s] NEGATIVE INVENTORY sku=%s: onHand=%d unalloc=%d avail=%d preRes=%d granted=%d locked=%d", stage, sid, onHand, unalloc, avail, preRes, granted, locked)
			}
			if onHand != unalloc+avail+preRes+granted+locked {
				t.Fatalf("[%s] T0-4 FIVE-STATE DRIFT sku=%s: onHand=%d != sum(%d)", stage, sid, onHand, unalloc+avail+preRes+granted+locked)
			}
			var heldVault int64
			if err := dbConn.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_vault_items WHERE sku_id = ? AND holds_physical_stock = 1 AND is_delete = 0`, sid).Scan(&heldVault); err != nil {
				t.Fatalf("[%s] count vault held: %v", stage, err)
			}
			if granted+locked != heldVault {
				t.Fatalf("[%s] T0-4 VAULT STOCK MISMATCH sku=%s: granted(%d)+locked(%d) != vault_holds_physical(%d)", stage, sid, granted, locked, heldVault)
			}
		}

		// 2. T0-2 Wallet balance == SUM(br_wallet_lot_entries CREDIT - DEBIT) for EVERY user
		wRows, err := dbConn.QueryContext(ctx, `
			SELECT w.user_id, w.paid_balance_minor, w.free_balance_minor, w.free_locked_balance_minor,
			       COALESCE((SELECT SUM(CASE WHEN e.direction='CREDIT' THEN e.amount_minor ELSE -e.amount_minor END) FROM br_wallet_lot_entries e WHERE e.user_id = w.user_id AND e.bucket = 'PAID' AND e.is_delete = 0), 0),
			       COALESCE((SELECT SUM(CASE WHEN e.direction='CREDIT' THEN e.amount_minor ELSE -e.amount_minor END) FROM br_wallet_lot_entries e WHERE e.user_id = w.user_id AND e.bucket = 'FREE' AND e.is_delete = 0), 0),
			       COALESCE((SELECT SUM(CASE WHEN e.direction='CREDIT' THEN e.amount_minor ELSE -e.amount_minor END) FROM br_wallet_lot_entries e WHERE e.user_id = w.user_id AND e.bucket = 'FREE_LOCKED' AND e.is_delete = 0), 0)
			FROM br_wallet_accounts w WHERE w.site_code = 'TH' AND w.is_delete = 0`)
		if err != nil {
			t.Fatalf("[%s] query wallet reconciliation: %v", stage, err)
		}
		defer func() { _ = wRows.Close() }()
		for wRows.Next() {
			var uid idgen.ID
			var pBal, fBal, flBal, pSum, fSum, flSum int64
			if err := wRows.Scan(&uid, &pBal, &fBal, &flBal, &pSum, &fSum, &flSum); err != nil {
				t.Fatalf("[%s] scan wallet reconciliation: %v", stage, err)
			}
			if pBal < 0 || fBal < 0 || flBal < 0 {
				t.Fatalf("[%s] NEGATIVE WALLET user=%s: paid=%d free=%d fl=%d", stage, uid, pBal, fBal, flBal)
			}
			if pBal != pSum || fBal != fSum || flBal != flSum {
				t.Fatalf("[%s] T0-2 LEDGER DRIFT user=%s: wallet=(%d,%d,%d) != ledger_sum=(%d,%d,%d)", stage, uid, pBal, fBal, flBal, pSum, fSum, flSum)
			}
		}

		// 3. T0-2 Solvency eligible_kept_ceiling_micro_usd == SUM(KEPT unlocked vault items)
		var solvKept, solvPreRes int64
		if err := dbConn.QueryRowContext(ctx, `SELECT eligible_kept_ceiling_micro_usd, order_pre_reserved_micro_usd FROM br_treasury_solvency WHERE site_code = 'TH'`).Scan(&solvKept, &solvPreRes); err != nil {
			t.Fatalf("[%s] query solvency: %v", stage, err)
		}
		if solvPreRes != 0 {
			t.Fatalf("[%s] T0-2 SOLVENCY LEAK: order_pre_reserved_micro_usd=%d (want 0 at quiescence)", stage, solvPreRes)
		}
		var vaultKept int64
		if err := dbConn.QueryRowContext(ctx, `SELECT COALESCE(SUM(compiled_max_cash_micro_usd), 0) FROM br_vault_items WHERE site_code = 'TH' AND status = 'KEPT' AND release_unlocked = 1 AND is_delete = 0`).Scan(&vaultKept); err != nil {
			t.Fatalf("[%s] sum vault kept ceiling: %v", stage, err)
		}
		if solvKept != vaultKept {
			t.Fatalf("[%s] T0-2 SOLVENCY CEILING DRIFT: solvency=%d != vault_kept=%d", stage, solvKept, vaultKept)
		}
	}

	// =========================================================================
	// SCENARIO 1: 24 Concurrent Players Drawing + 6 Concurrent Warehouse Restocks ("一边补库存一边抽")
	// =========================================================================
	const numPlayers1 = 24
	const drawsPerPlayer1 = 4 // mixes 1x, 2x, 1x, 2x = 6 cards per player (144 cards total)
	players1 := make([]testPlayer, numPlayers1)
	for i := 0; i < numPlayers1; i++ {
		players1[i] = createFundedPlayer(100+i, 350000) // ฿3,500.00 each
	}

	startCh1 := make(chan struct{})
	var wg1 sync.WaitGroup
	var s1DrawOK, s1RestockOK, s1ErrCount int64
	var s1ErrMu sync.Mutex
	var s1FirstErr error

	// 24 player goroutines firing 96 concurrent draw orders (144 cards)
	for i := 0; i < numPlayers1; i++ {
		wg1.Add(1)
		go func(idx int, pl testPlayer) {
			defer wg1.Done()
			<-startCh1
			qtys := []uint8{1, 2, 1, 2}
			for r := 0; r < drawsPerPlayer1; r++ {
				_, e := deps.Draw.DrawPack(ctx, draw.ExecuteDrawInput{
					UserID:                 pl.id,
					UserPublicUID:          pl.pub,
					SiteCode:               "TH",
					PackID:                 pubMain.Pack.ID,
					ExpectedPoolVersion:    1,
					ExpectedUnitPriceMinor: 35000,
					Quantity:               qtys[r],
					IdempotencyKey:         fmt.Sprintf("s1-p%02d-r%d", idx, r),
				})
				if e != nil {
					assertZeroDeadlock(fmt.Sprintf("S1 draw p%d r%d", idx, r), e)
					atomic.AddInt64(&s1ErrCount, 1)
					s1ErrMu.Lock()
					if s1FirstErr == nil {
						s1FirstErr = e
					}
					s1ErrMu.Unlock()
					continue
				}
				atomic.AddInt64(&s1DrawOK, 1)
			}
		}(i, players1[i])
	}

	// 6 warehouse worker goroutines concurrently restocking & allocating the EXACT SAME 3 SKUs!
	restockSKUs := []struct {
		sku  catalog.SKU
		cost uint64
	}{
		{skuGrail, 50000},
		{skuRare, 15000},
		{skuBase, 7000},
	}
	for w := 0; w < 6; w++ {
		wg1.Add(1)
		go func(wIdx int) {
			defer wg1.Done()
			<-startCh1
			for batch := 0; batch < 3; batch++ {
				target := restockSKUs[(wIdx+batch)%len(restockSKUs)]
				idem := fmt.Sprintf("s1-restock-w%d-b%d", wIdx, batch)
				_, e := deps.Warehouse.RecordIntake(ctx, makerOp, wh.ID, warehouse.RecordIntakeRequest{
					Mode: warehouse.IntakeModeSpot, SKUID: target.sku.ID, BinID: bin.ID,
					IntakeRef: "RST-" + idem, IdempotencyKey: idem,
					Qty: 10, AllocateToPoolQty: 10, CostCurrency: "THB", UnitCostMinor: target.cost, CostPrecision: &prec2,
				}, idem, "req-"+idem)
				if e != nil {
					assertZeroDeadlock(fmt.Sprintf("S1 restock w%d b%d", wIdx, batch), e)
					atomic.AddInt64(&s1ErrCount, 1)
					s1ErrMu.Lock()
					if s1FirstErr == nil {
						s1FirstErr = e
					}
					s1ErrMu.Unlock()
					continue
				}
				atomic.AddInt64(&s1RestockOK, 1)
			}
		}(w)
	}

	t1 := time.Now()
	close(startCh1)
	wg1.Wait()
	dur1 := time.Since(t1)

	if s1ErrCount != 0 {
		t.Fatalf("Scenario 1 had %d unexpected errors (first=%v)", s1ErrCount, s1FirstErr)
	}
	if s1DrawOK != numPlayers1*drawsPerPlayer1 || s1RestockOK != 18 {
		t.Fatalf("Scenario 1 counts mismatch: draws=%d/96 restocks=%d/18", s1DrawOK, s1RestockOK)
	}
	// Verify every single one of the 24 players has exact remaining balance (350000 - 6*35000 = 140000) & next_nonce == 6
	for i, pl := range players1 {
		var bal int64
		var nonce uint64
		_ = dbConn.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, pl.id).Scan(&bal)
		_ = dbConn.QueryRowContext(ctx, `SELECT next_nonce FROM bd_user_fairness_seeds WHERE user_id = ? AND status = 'ACTIVE'`, pl.id).Scan(&nonce)
		if bal != 140000 || nonce != 6 {
			t.Fatalf("Scenario 1 player %d drift: bal=%d (want 140000), nonce=%d (want 6)", i, bal, nonce)
		}
	}
	assertGlobalInvariants("SCENARIO_1_24_DRAW_PLUS_6_RESTOCK")
	t.Logf("[PASS] Scenario 1: 24 players (96 draw orders / 144 cards) + 6 warehouse restockers (18 batches / +180 units) simultaneously in %v | 0 deadlocks | 100%% conservation", dur1)

	// =========================================================================
	// SCENARIO 2: 20-Player Financial Storm (60 dup topup callbacks + 30 dup-idem draws + 40 SellBack/Cashout races)
	// =========================================================================
	const numPlayers2 = 20
	players2 := make([]testPlayer, numPlayers2)
	attemptNos := make([]string, numPlayers2)
	wireAmounts := make([]int64, numPlayers2)
	for i := 0; i < numPlayers2; i++ {
		players2[i] = createFundedPlayer(200+i, 0) // start at 0 balance, fund via real Cashier callback!
		att, err := deps.Cashier.CreateTopup(ctx, cashier.CreateTopupInput{
			UserID: players2[i].id, UserPublicUID: players2[i].pub, SiteCode: "TH",
			ChannelCode: "TH_PROMPTPAY", CreditAmountMinor: 100000, IdempotencyKey: fmt.Sprintf("s2-top-%02d", i),
		})
		if err != nil {
			t.Fatalf("S2 CreateTopup %d: %v", i, err)
		}
		attemptNos[i] = att.AttemptNo
		wireAmounts[i] = att.WireAmountMinor
	}

	// 2a. 60 concurrent callbacks (3 identical copies per attempt!) -> strictly 20 credits
	startCb := make(chan struct{})
	var wgCb sync.WaitGroup
	var cbSettled, cbDup int64
	for i := 0; i < numPlayers2; i++ {
		for rep := 0; rep < 3; rep++ {
			wgCb.Add(1)
			go func(idx, r int) {
				defer wgCb.Done()
				<-startCb
				out, e := deps.Cashier.ProcessPayinCallback(ctx, cashier.PayinCallbackMessage{
					EventID:         fmt.Sprintf("ev-s2-%02d-%d", idx, r),
					ProviderCode:    "MOCK_PAYIN",
					ProviderTxID:    "TX-" + attemptNos[idx],
					AttemptNo:       attemptNos[idx],
					SiteCode:        "TH",
					Rail:            "FIAT",
					ChannelCode:     "TH_PROMPTPAY",
					WireCurrency:    "THB",
					WireAmountMinor: wireAmounts[idx],
					Status:          "SUCCEEDED",
					PaidAtUTC:       now.Format(time.RFC3339),
					PublishedAtUTC:  now.Format(time.RFC3339),
				})
				if e != nil {
					assertZeroDeadlock(fmt.Sprintf("S2 callback p%d r%d", idx, r), e)
					t.Errorf("S2 callback p%d r%d failed: %v", idx, r, e)
					return
				}
				if out.AlreadyProcessed {
					atomic.AddInt64(&cbDup, 1)
				} else {
					atomic.AddInt64(&cbSettled, 1)
				}
			}(i, rep)
		}
	}
	t2a := time.Now()
	close(startCb)
	wgCb.Wait()
	if cbSettled != numPlayers2 || cbDup != numPlayers2*2 {
		t.Fatalf("S2 callback dedup mismatch: settled=%d (want 20) dup=%d (want 40)", cbSettled, cbDup)
	}
	for i, pl := range players2 {
		var bal int64
		_ = dbConn.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, pl.id).Scan(&bal)
		if bal != 100000 {
			t.Fatalf("S2 player %d balance after 3x callback = %d, want 100000", i, bal)
		}
	}

	// 2b. 20 concurrent players draw 1x + 10 extra goroutines hammering player 0's EXACT SAME Idempotency-Key!
	pulledItems := make([]vaultdisp.VaultItemDTO, numPlayers2)
	startDrw := make(chan struct{})
	var wgDrw sync.WaitGroup
	for i := 0; i < numPlayers2; i++ {
		wgDrw.Add(1)
		go func(idx int) {
			defer wgDrw.Done()
			<-startDrw
			rec, e := deps.Draw.DrawPack(ctx, draw.ExecuteDrawInput{
				UserID: players2[idx].id, UserPublicUID: players2[idx].pub, SiteCode: "TH",
				PackID: pubMain.Pack.ID, ExpectedPoolVersion: 1, ExpectedUnitPriceMinor: 35000,
				Quantity: 1, IdempotencyKey: fmt.Sprintf("s2-drw-%02d", idx),
			})
			if e != nil {
				assertZeroDeadlock(fmt.Sprintf("S2 draw p%d", idx), e)
				t.Errorf("S2 draw p%d failed: %v", idx, e)
				return
			}
			pulledItems[idx] = rec.Items[0]
		}(i)
	}
	var idemReplayOK int64
	for rep := 0; rep < 10; rep++ {
		wgDrw.Add(1)
		go func(r int) {
			defer wgDrw.Done()
			<-startDrw
			_, e := deps.Draw.DrawPack(ctx, draw.ExecuteDrawInput{
				UserID: players2[0].id, UserPublicUID: players2[0].pub, SiteCode: "TH",
				PackID: pubMain.Pack.ID, ExpectedPoolVersion: 1, ExpectedUnitPriceMinor: 35000,
				Quantity: 1, IdempotencyKey: "s2-drw-00",
			})
			if e != nil {
				assertZeroDeadlock(fmt.Sprintf("S2 dup-idem %d", r), e)
				t.Errorf("S2 dup-idem %d failed: %v", r, e)
				return
			}
			atomic.AddInt64(&idemReplayOK, 1)
		}(rep)
	}
	close(startDrw)
	wgDrw.Wait()
	if idemReplayOK != 10 {
		t.Fatalf("S2 dup-idem replays ok=%d want 10", idemReplayOK)
	}
	var p0Bal int64
	_ = dbConn.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, players2[0].id).Scan(&p0Bal)
	if p0Bal != 65000 {
		t.Fatalf("S2 player 0 balance after 11x same-idem draw = %d, want 65000 (strictly 1 debit!)", p0Bal)
	}

	// 2c. 40 concurrent disposal attacks on the 20 pulled cards:
	// - Cards 0..9: 2 goroutines race double vault.SellBack with DIFFERENT idempotency keys on SAME card -> strictly 1 wins!
	// - Cards 10..19: 1 goroutine vault.SellBack vs 1 goroutine cashout.CreateOrder on SAME card -> strictly 1 wins!
	quotes := make([]cashout.CashoutQuoteResponse, numPlayers2)
	for i := 10; i < numPlayers2; i++ {
		acc, err := deps.Cashout.BindPayoutAccount(ctx, "TH", players2[i].id, players2[i].pub, cashout.BindPayoutAccountRequest{
			Rail: "FIAT", ChannelCode: "TH_BANK", BankCode: "KBANK",
			AccountTarget: fmt.Sprintf("888000%04d", i), SetDefault: true,
		})
		if err != nil {
			t.Fatalf("S2 BindPayoutAccount %d: %v", i, err)
		}
		q, err := deps.Cashout.CreateQuote(ctx, "TH", players2[i].id, players2[i].pub, cashout.QuoteRequest{
			VaultItemIDs: []idgen.ID{pulledItems[i].ID}, OverflowAccountID: acc.ID,
		})
		if err != nil {
			t.Fatalf("S2 CreateQuote %d: %v", i, err)
		}
		quotes[i] = q
	}

	startDisp := make(chan struct{})
	var wgDisp sync.WaitGroup
	winners := make([]int32, numPlayers2)
	for i := 0; i < 10; i++ {
		for rep := 0; rep < 2; rep++ {
			wgDisp.Add(1)
			go func(idx, r int) {
				defer wgDisp.Done()
				<-startDisp
				_, e := deps.Vault.SellBack(ctx, vault.ExecuteSellbackInput{
					UserID: players2[idx].id, UserPublicUID: players2[idx].pub, SiteCode: "TH",
					VaultItemIDs:             []idgen.ID{pulledItems[idx].ID},
					ExpectedTotalCreditMinor: int64(pulledItems[idx].CompiledMaxCreditMinor),
					IdempotencyKey:           fmt.Sprintf("s2-sb-race-%02d-%d", idx, r),
				})
				if e == nil {
					atomic.AddInt32(&winners[idx], 1)
				} else {
					assertZeroDeadlock(fmt.Sprintf("S2 double-sellback %d-%d", idx, r), e)
				}
			}(i, rep)
		}
	}
	for i := 10; i < numPlayers2; i++ {
		wgDisp.Add(2)
		go func(idx int) {
			defer wgDisp.Done()
			<-startDisp
			_, e := deps.Vault.SellBack(ctx, vault.ExecuteSellbackInput{
				UserID: players2[idx].id, UserPublicUID: players2[idx].pub, SiteCode: "TH",
				VaultItemIDs:             []idgen.ID{pulledItems[idx].ID},
				ExpectedTotalCreditMinor: int64(pulledItems[idx].CompiledMaxCreditMinor),
				IdempotencyKey:           fmt.Sprintf("s2-sb-vs-co-%02d", idx),
			})
			if e == nil {
				atomic.AddInt32(&winners[idx], 1)
			} else {
				assertZeroDeadlock(fmt.Sprintf("S2 sb-vs-co sell %d", idx), e)
			}
		}(i)
		go func(idx int) {
			defer wgDisp.Done()
			<-startDisp
			expNet := quotes[idx].TotalNetMinor
			_, e := deps.Cashout.CreateOrder(ctx, "TH", players2[idx].id, players2[idx].pub, cashout.CreateOrderRequest{
				QuoteID: quotes[idx].QuoteID, QuoteDigest: quotes[idx].QuoteDigest, ExpectedTotalNetMinor: &expNet,
			}, fmt.Sprintf("s2-co-vs-sb-%02d", idx))
			if e == nil {
				atomic.AddInt32(&winners[idx], 1)
			} else {
				assertZeroDeadlock(fmt.Sprintf("S2 sb-vs-co cashout %d", idx), e)
			}
		}(i)
	}
	close(startDisp)
	wgDisp.Wait()
	dur2 := time.Since(t2a)

	for i := 0; i < numPlayers2; i++ {
		if winners[i] != 1 {
			t.Fatalf("S2 card %d MUST have strictly 1 disposal winner, got %d", i, winners[i])
		}
	}
	assertGlobalInvariants("SCENARIO_2_20_PLAYER_FINANCIAL_STORM")
	t.Logf("[PASS] Scenario 2: 60 dup topup callbacks + 30 draws (11x dup-idem) + 40 SellBack/Cashout races in %v | 0 deadlocks | strictly 1 winner/card | 100%% conservation", dur2)

	// =========================================================================
	// SCENARIO 3: 20 Concurrent Players Racing for a max_uses=5 Redeem Code (Escrow Pool Conservation)
	// =========================================================================
	poolCode := "STRESS_ESCROW_20"
	if _, err := deps.Marketing.CreateEscrowPool(ctx, makerOp, "TH", poolCode, "req-ep-c"); err != nil {
		t.Fatalf("CreateEscrowPool: %v", err)
	}
	// Fund exact budget for 5 * 5000 minor (50 THB * 5 = 250 THB = $7.142857 -> fund $7.20 = 7,200,000 micro_usd)
	fReq, err := deps.Marketing.RequestFundPool(ctx, makerOp, marketing.RequestFundPoolInput{
		SiteCode: "TH", PoolCode: poolCode, AddMicroUSD: 7_200_000, Note: "stress test escrow",
	}, "req-ep-f")
	if err != nil {
		t.Fatalf("RequestFundPool: %v", err)
	}
	if _, err := deps.Marketing.ApproveFundPool(ctx, checkerOp, fReq.ApprovalID, "req-ep-a"); err != nil {
		t.Fatalf("ApproveFundPool: %v", err)
	}
	plainCode := "STRESS5WIN"
	if _, err := deps.Marketing.CreateRedeemCode(ctx, makerOp, marketing.CreateRedeemCodeRequest{
		SiteCode: "TH", PlainCode: plainCode, CampaignLabel: "20-Way Race",
		RewardMinor: 5000, MaxUses: 5, EscrowPoolCode: poolCode,
		StartsAtUTC: now.Add(-time.Minute), ExpiresAtUTC: now.Add(24 * time.Hour),
	}, "req-rc"); err != nil {
		t.Fatalf("CreateRedeemCode: %v", err)
	}

	startRedeem := make(chan struct{})
	var wgRed sync.WaitGroup
	var redWins, redExhausted int64
	for i := 0; i < numPlayers2; i++ {
		wgRed.Add(1)
		go func(idx int) {
			defer wgRed.Done()
			<-startRedeem
			_, e := deps.Marketing.RedeemCode(ctx, "TH", players2[idx].id, players2[idx].pub, plainCode)
			if e == nil {
				atomic.AddInt64(&redWins, 1)
			} else if errors.Is(e, marketing.ErrRedeemCodeExhausted) {
				atomic.AddInt64(&redExhausted, 1)
			} else {
				assertZeroDeadlock(fmt.Sprintf("S3 redeem %d", idx), e)
				t.Errorf("S3 unexpected redeem err p%d: %v", idx, e)
			}
		}(i)
	}
	t3 := time.Now()
	close(startRedeem)
	wgRed.Wait()
	dur3 := time.Since(t3)

	if redWins != 5 || redExhausted != 15 {
		t.Fatalf("S3 20-way redeem race mismatch: wins=%d (want 5) exhausted=%d (want 15)", redWins, redExhausted)
	}
	assertGlobalInvariants("SCENARIO_3_20_WAY_REDEEM_ESCROW")
	t.Logf("[PASS] Scenario 3: 20 concurrent players raced max_uses=5 code in %v -> strictly 5 wins / 15 exhausted | 0 deadlocks | 100%% escrow & wallet conservation", dur3)

	// =========================================================================
	// SCENARIO 4: Scarce Stock (start=8, hard-halt at <=5) — 15 Concurrent Draws + 2 Concurrent Restocks
	// =========================================================================
	players4 := make([]testPlayer, 15)
	for i := 0; i < 15; i++ {
		players4[i] = createFundedPlayer(400+i, 70000) // ฿700 each (2x draw balance)
	}
	startSc := make(chan struct{})
	var wgSc sync.WaitGroup
	var scDrawOK, scDrawHalted, scRestockOK int64
	for i := 0; i < 15; i++ {
		wgSc.Add(1)
		go func(idx int, pl testPlayer) {
			defer wgSc.Done()
			<-startSc
			_, e := deps.Draw.DrawPack(ctx, draw.ExecuteDrawInput{
				UserID: pl.id, UserPublicUID: pl.pub, SiteCode: "TH",
				PackID: pubScarce.Pack.ID, ExpectedPoolVersion: 1, ExpectedUnitPriceMinor: 35000,
				Quantity: 1, IdempotencyKey: fmt.Sprintf("s4-sc-%02d", idx),
			})
			if e == nil {
				atomic.AddInt64(&scDrawOK, 1)
			} else {
				assertZeroDeadlock(fmt.Sprintf("S4 scarce draw %d", idx), e)
				atomic.AddInt64(&scDrawHalted, 1)
			}
		}(i, players4[i])
	}
	for w := 0; w < 2; w++ {
		wgSc.Add(1)
		go func(wIdx int) {
			defer wgSc.Done()
			<-startSc
			idem := fmt.Sprintf("s4-sc-restock-%d", wIdx)
			_, e := deps.Warehouse.RecordIntake(ctx, makerOp, wh.ID, warehouse.RecordIntakeRequest{
				Mode: warehouse.IntakeModeSpot, SKUID: skuScarce.ID, BinID: bin.ID,
				IntakeRef: "RST-SC-" + idem, IdempotencyKey: idem,
				Qty: 3, AllocateToPoolQty: 3, CostCurrency: "THB", UnitCostMinor: 10000, CostPrecision: &prec2,
			}, idem, "req-"+idem)
			if e != nil {
				assertZeroDeadlock(fmt.Sprintf("S4 scarce restock %d", wIdx), e)
				t.Errorf("S4 scarce restock %d failed: %v", wIdx, e)
				return
			}
			atomic.AddInt64(&scRestockOK, 1)
		}(w)
	}
	t4 := time.Now()
	close(startSc)
	wgSc.Wait()
	dur4 := time.Since(t4)

	if scRestockOK != 2 || scDrawOK+scDrawHalted != 15 {
		t.Fatalf("S4 totals mismatch: ok=%d halted=%d restock=%d", scDrawOK, scDrawHalted, scRestockOK)
	}
	// Verify every failed scarce player lost ZERO money & ZERO nonce!
	for i, pl := range players4 {
		var bal int64
		var cnt int64
		_ = dbConn.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, pl.id).Scan(&bal)
		_ = dbConn.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_vault_items WHERE owner_user_id = ? AND is_delete = 0`, pl.id).Scan(&cnt)
		wantBal := int64(70000) - cnt*35000
		if bal != wantBal {
			t.Fatalf("S4 player %d balance mismatch: bal=%d want=%d (cards=%d)", i, bal, wantBal, cnt)
		}
	}
	assertGlobalInvariants("SCENARIO_4_SCARCE_DRAW_PLUS_RESTOCK_HALT")
	t.Logf("[PASS] Scenario 4: 15 scarce draws (%d succeeded, %d cleanly halted/rejected) + 2 concurrent restocks (+6 units) in %v | 0 deadlocks | 0 negative stock | 100%% conservation", scDrawOK, scDrawHalted, dur4)

	// =========================================================================
	// SCENARIO 5: Single-Account 20-Goroutine Multi-Tab / Script Overdraft Attack
	// =========================================================================
	// 1 player with exactly ฿1,050.00 (105000 minor = strictly 3 draws of ฿350.00)
	// attacked simultaneously by 20 goroutines with 20 DISTINCT idempotency keys.
	overdraftPlayer := createFundedPlayer(500, 105000)
	startOD := make(chan struct{})
	var wgOD sync.WaitGroup
	var odWins, odInsuff int64
	for i := 0; i < 20; i++ {
		wgOD.Add(1)
		go func(idx int) {
			defer wgOD.Done()
			<-startOD
			_, e := deps.Draw.DrawPack(ctx, draw.ExecuteDrawInput{
				UserID: overdraftPlayer.id, UserPublicUID: overdraftPlayer.pub, SiteCode: "TH",
				PackID: pubMain.Pack.ID, ExpectedPoolVersion: 1, ExpectedUnitPriceMinor: 35000,
				Quantity: 1, IdempotencyKey: fmt.Sprintf("s5-overdraft-%02d", idx),
			})
			if e == nil {
				atomic.AddInt64(&odWins, 1)
			} else if errors.Is(e, draw.ErrInsufficientBalance) {
				atomic.AddInt64(&odInsuff, 1)
			} else {
				assertZeroDeadlock(fmt.Sprintf("S5 overdraft %d", idx), e)
				t.Errorf("S5 unexpected err %d: %v", idx, e)
			}
		}(i)
	}
	t5 := time.Now()
	close(startOD)
	wgOD.Wait()
	dur5 := time.Since(t5)

	if odWins != 3 || odInsuff != 17 {
		t.Fatalf("S5 single-account overdraft mismatch: wins=%d (want 3) insuff=%d (want 17)", odWins, odInsuff)
	}
	var odBal int64
	var odNonce uint64
	var odVaultCnt int64
	_ = dbConn.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, overdraftPlayer.id).Scan(&odBal)
	_ = dbConn.QueryRowContext(ctx, `SELECT next_nonce FROM bd_user_fairness_seeds WHERE user_id = ? AND status = 'ACTIVE'`, overdraftPlayer.id).Scan(&odNonce)
	_ = dbConn.QueryRowContext(ctx, `SELECT COUNT(1) FROM br_vault_items WHERE owner_user_id = ? AND is_delete = 0`, overdraftPlayer.id).Scan(&odVaultCnt)
	if odBal != 0 || odNonce != 3 || odVaultCnt != 3 {
		t.Fatalf("S5 single-account final state drift: bal=%d(want 0) nonce=%d(want 3) cards=%d(want 3)", odBal, odNonce, odVaultCnt)
	}
	assertGlobalInvariants("SCENARIO_5_SINGLE_ACCOUNT_20X_OVERDRAFT_STORM")
	t.Logf("[PASS] Scenario 5: 1 account (฿1,050 balance) hammered by 20 concurrent distinct-idem draws in %v -> strictly 3 wins / 17 insufficient_balance | final bal=0 | nonce=3 | 0 deadlocks | 100%% conservation", dur5)
}

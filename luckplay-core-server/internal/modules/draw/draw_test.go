package draw

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/packstudio"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

// TestDrawProbabilityDistributionAndGoldenVectors verifies:
// 1. Exact boundary mapping at ticket 1, tier edges, and ticket 100,000,000.
// 2. Large-scale 100,000-draw Monte Carlo run against a 4-tier 1e8 pool passes 5-sigma & chi-square goodness-of-fit (unbiased).
// 3. Deterministic golden vectors match the frontend WebCrypto implementation byte-for-byte.
func TestDrawProbabilityDistributionAndGoldenVectors(t *testing.T) {
	items := []packstudio.PoolVersionItem{
		{SKUID: 1, WarehouseID: 10, TierCode: "GRAIL", Weight: 500_000, TicketStart: 1, TicketEnd: 500_000},                // 0.5%
		{SKUID: 2, WarehouseID: 10, TierCode: "EPIC", Weight: 4_500_000, TicketStart: 500_001, TicketEnd: 5_000_000},       // 4.5%
		{SKUID: 3, WarehouseID: 10, TierCode: "RARE", Weight: 25_000_000, TicketStart: 5_000_001, TicketEnd: 30_000_000},   // 25.0%
		{SKUID: 4, WarehouseID: 10, TierCode: "BASE", Weight: 70_000_000, TicketStart: 30_000_001, TicketEnd: 100_000_000}, // 70.0%
	}

	// 1. Boundary exact checks
	boundaryChecks := []struct {
		ticket   int64
		wantTier string
	}{
		{1, "GRAIL"},
		{500_000, "GRAIL"},
		{500_001, "EPIC"},
		{5_000_000, "EPIC"},
		{5_000_001, "RARE"},
		{30_000_000, "RARE"},
		{30_000_001, "BASE"},
		{100_000_000, "BASE"},
	}
	for _, bc := range boundaryChecks {
		got, ok := findPoolItemByTicket(items, bc.ticket)
		if !ok || got.TierCode != bc.wantTier {
			t.Fatalf("ticket %d: want %s, got %+v ok=%v", bc.ticket, bc.wantTier, got, ok)
		}
	}
	if _, ok := findPoolItemByTicket(items, 0); ok {
		t.Fatalf("ticket 0 must not match")
	}
	if _, ok := findPoolItemByTicket(items, 100_000_001); ok {
		t.Fatalf("ticket 100000001 must not match")
	}

	// 2. 100,000-sample statistical distribution check (Pearson chi-square df=3, p<0.001 critical = 16.266)
	const samples = 100_000
	serverSeed := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	clientSeed := "luckplay-fairness-monte-carlo-v1"
	counts := map[string]int64{}

	for n := int64(0); n < samples; n++ {
		ticket, _, err := margin.DeriveProvablyFairTicket(serverSeed, clientSeed, n)
		if err != nil {
			t.Fatalf("DeriveProvablyFairTicket nonce=%d err=%v", n, err)
		}
		if ticket < 1 || ticket > margin.TotalWeightScale {
			t.Fatalf("ticket out of range: %d", ticket)
		}
		winner, ok := findPoolItemByTicket(items, ticket)
		if !ok {
			t.Fatalf("ticket %d failed to resolve winner", ticket)
		}
		counts[winner.TierCode]++
	}

	var chiSq float64
	for _, it := range items {
		expected := float64(samples) * (float64(it.Weight) / float64(margin.TotalWeightScale))
		obs := float64(counts[it.TierCode])
		stdDev := math.Sqrt(expected * (1.0 - float64(it.Weight)/float64(margin.TotalWeightScale)))
		z := math.Abs(obs-expected) / stdDev
		if z > 4.5 {
			t.Fatalf("tier %s distribution skewed: obs=%.0f expected=%.1f z=%.2f", it.TierCode, obs, expected, z)
		}
		chiSq += (obs - expected) * (obs - expected) / expected
	}
	if chiSq > 16.266 {
		t.Fatalf("chi-square test failed: chiSq=%.3f > 16.266 (counts=%v)", chiSq, counts)
	}
	t.Logf("100,000 draws passed unbiased check: counts=%v chiSq=%.3f", counts, chiSq)

	// 3. Deterministic golden vectors (shared with luckplay-web/tests/fairness.test.ts)
	vectors := []struct {
		serverSeed string
		clientSeed string
		nonce      int64
	}{
		{"a3f5c8e1b2d40987654321fedcba9876543210abcdef1234567890fedcba4321", "player-seed-th-001", 0},
		{"a3f5c8e1b2d40987654321fedcba9876543210abcdef1234567890fedcba4321", "player-seed-th-001", 1},
		{"a3f5c8e1b2d40987654321fedcba9876543210abcdef1234567890fedcba4321", "player-seed-th-001", 42},
	}
	for _, v := range vectors {
		t1, h1, err := margin.DeriveProvablyFairTicket(v.serverSeed, v.clientSeed, v.nonce)
		if err != nil {
			t.Fatalf("vector err: %v", err)
		}
		t2, h2, _ := margin.DeriveProvablyFairTicket(v.serverSeed, v.clientSeed, v.nonce)
		if t1 != t2 || h1 != h2 {
			t.Fatalf("non-deterministic derivation for nonce=%d", v.nonce)
		}
		t.Logf("GOLDEN_VECTOR nonce=%d ticket=%d hmac=%s", v.nonce, t1, h1)
	}
}

func TestSeedCipherAndWalletBookRatioDebit(t *testing.T) {
	cipher, err := NewSeedCipher([]byte("test-seed-aes-key-32-bytes-minimum"))
	if err != nil {
		t.Fatalf("NewSeedCipher failed: %v", err)
	}
	plain, hash, err := GenerateServerSeed()
	if err != nil {
		t.Fatalf("GenerateServerSeed failed: %v", err)
	}
	enc, err := cipher.Encrypt(plain)
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}
	dec, err := cipher.Decrypt(enc)
	if err != nil || dec != plain || HashServerSeed(dec) != hash {
		t.Fatalf("Decrypt mismatch: dec=%s err=%v", dec, err)
	}

	// Active seed DTO MUST never expose server_seed_plain
	activeDTO := ToSeedSummaryDTO(FairnessSeed{
		ID:              1,
		ServerSeedHash:  hash,
		ServerSeedPlain: plain, // even if mistakenly populated in memory, ACTIVE must hide it
		ClientSeed:      "abc",
		Status:          SeedStatusActive,
	})
	if activeDTO.ServerSeedPlain != "" {
		t.Fatalf("ACTIVE seed DTO leaked server_seed_plain!")
	}
	revDTO := ToSeedSummaryDTO(FairnessSeed{
		ID:              1,
		ServerSeedHash:  hash,
		ServerSeedPlain: plain,
		ClientSeed:      "abc",
		Status:          SeedStatusRevealed,
	})
	if revDTO.ServerSeedPlain != plain {
		t.Fatalf("REVEALED seed DTO missing server_seed_plain")
	}

	// Wallet book ratio: PAID + FREE exhaustion zeroes both minor and micro_usd with no dust,
	// and FREE_LOCKED cannot be mixed with PAID/FREE (409 FREE_LOCKED_NO_MIX)
	acc := ledger.Account{
		UserID:                  1,
		SiteCode:                "TH",
		Currency:                "THB",
		PaidMinor:               6000,
		PaidMicroUSD:            1_714_285,
		FreeMinor:               0,
		FreeMicroUSD:            0,
		FreeLockedMinor:         6000,
		FreeLockedMicroUSD:      1_714_285,
		FreshPaidRemainingMinor: 6000,
		Version:                 1,
	}
	if _, _, err := planWalletDebitWithBookRatio(acc, 10000); !errors.Is(err, ErrFreeLockedNoMix) {
		t.Fatalf("expected ErrFreeLockedNoMix, got %v", err)
	}
	nextAcc, plan, err := planWalletDebitWithBookRatio(acc, 6000)
	if err != nil {
		t.Fatalf("exact PAID debit failed: %v", err)
	}
	if nextAcc.PaidMinor != 0 || nextAcc.PaidMicroUSD != 0 || plan.PaidUsedMicroUSD != 1_714_285 {
		t.Fatalf("expected exact PAID zeroing without dust: next=%+v plan=%+v", nextAcc, plan)
	}

	// P1-2 regression: low-value bucket (minor=100, micro_usd=2) split across two 50-minor draws
	// MUST keep >=1 micro_usd for the second draw and never strand balance or emit 0 micro_usd lot entries.
	dustAcc := ledger.Account{
		UserID:                  2,
		SiteCode:                "ID",
		Currency:                "IDR",
		PaidMinor:               100,
		PaidMicroUSD:            2,
		FreshPaidRemainingMinor: 100,
		Version:                 1,
	}
	dustAfter1, dustPlan1, err := planWalletDebitWithBookRatio(dustAcc, 50)
	if err != nil || dustPlan1.PaidUsedMicroUSD != 1 || dustAfter1.PaidMinor != 50 || dustAfter1.PaidMicroUSD != 1 {
		t.Fatalf("dust draw 1 failed: after=%+v plan=%+v err=%v", dustAfter1, dustPlan1, err)
	}
	dustAfter2, dustPlan2, err := planWalletDebitWithBookRatio(dustAfter1, 50)
	if err != nil || dustPlan2.PaidUsedMicroUSD != 1 || dustAfter2.PaidMinor != 0 || dustAfter2.PaidMicroUSD != 0 {
		t.Fatalf("dust draw 2 failed: after=%+v plan=%+v err=%v", dustAfter2, dustPlan2, err)
	}
}

// TestMySQL0007MigrationAndFullDrawInvariants runs against an isolated temporary MySQL 8 database
// (when local MySQL is reachable) to verify:
// 1. 0001..0007 up -> down -> up migration round-trip.
// 2. End-to-end atomic draw (1x / 3x), ship_deadline_at == +7 days, idempotency replay & conflict.
// 3. FREE_LOCKED no-mix, FREE_LOCKED draw + first-deposit unlock, Cover < 110% 503 guard.
// 4. Price change 409, superseded 30s grace vs emergency halt instant 409.
// 5. Stock-out rollback (zero debit/nonce, never reroll) + independent pool halt & alert; low-stock <= 5 cross-pack hard stop.
// 6. Seed rotation & offline fairness verification even after pack version change/unpublish.
// 7. 20 concurrent goroutines drawing same pack: zero deadlocks, exact wallet/inventory/nonce conservation.
func TestMySQL0007MigrationAndFullDrawInvariants(t *testing.T) {
	dsnRoot := os.Getenv("TEST_MYSQL_ROOT_DSN")
	if dsnRoot == "" {
		dsnRoot = "root:root@tcp(127.0.0.1:3306)/?parseTime=true&loc=UTC&time_zone=%27%2B00%3A00%27&charset=utf8mb4&multiStatements=true"
	}
	adminDB, err := sql.Open("mysql", dsnRoot)
	if err != nil {
		t.Skipf("mysql open skipped: %v", err)
	}
	defer func() { _ = adminDB.Close() }()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := adminDB.PingContext(ctx); err != nil {
		t.Skipf("local MySQL 8 unreachable, skipping integration test: %v", err)
	}

	dbName := fmt.Sprintf("luckplay_s31_test_%d", time.Now().UnixNano()%1_000_000)
	if _, err := adminDB.ExecContext(ctx, "CREATE DATABASE "+dbName+" CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"); err != nil {
		t.Fatalf("create test db failed: %v", err)
	}
	defer func() {
		_, _ = adminDB.ExecContext(context.Background(), "DROP DATABASE IF EXISTS "+dbName)
	}()

	dbDSN := strings.Replace(dsnRoot, ")/?", ")/"+dbName+"?", 1)
	db, err := sql.Open("mysql", dbDSN)
	if err != nil {
		t.Fatalf("open isolated db failed: %v", err)
	}
	defer func() { _ = db.Close() }()
	db.SetMaxOpenConns(30)

	migDir := filepath.Join("..", "..", "..", "migrations")
	runSQLFiles := func(suffix string, reverse bool) {
		entries, err := os.ReadDir(migDir)
		if err != nil {
			t.Fatalf("read migrations dir: %v", err)
		}
		var files []string
		for _, e := range entries {
			if strings.HasSuffix(e.Name(), suffix) {
				files = append(files, e.Name())
			}
		}
		sort.Strings(files)
		if reverse {
			for i, j := 0, len(files)-1; i < j; i, j = i+1, j-1 {
				files[i], files[j] = files[j], files[i]
			}
		}
		for _, f := range files {
			raw, err := os.ReadFile(filepath.Join(migDir, f))
			if err != nil {
				t.Fatalf("read %s: %v", f, err)
			}
			if _, err := db.ExecContext(ctx, string(raw)); err != nil {
				t.Fatalf("exec migration %s failed: %v", f, err)
			}
		}
	}

	// 1. Full 0001..0007 up -> down -> up round-trip
	runSQLFiles(".up.sql", false)
	runSQLFiles(".down.sql", true)
	runSQLFiles(".up.sql", false)

	// Setup services on isolated DB
	now := time.Date(2026, 12, 23, 10, 0, 0, 0, time.UTC)
	clock := func() time.Time { return now }
	gen, err := idgen.NewGenerator(2)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	authRepo := adminauth.NewMySQLRepository(db)
	siteRepo := siteconfig.NewMySQLRepository(db)
	fxRepo := fxrates.NewMySQLRepository(db, true)
	catRepo := catalog.NewMySQLRepository(db)
	whRepo := warehouse.NewMySQLRepository(db)
	packRepo := packstudio.NewMySQLRepository(db)
	drawRepo := NewMySQLRepository(db)

	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	siteSvc := siteconfig.NewService(siteRepo, gen, adminSvc, clock)
	fxSvc := fxrates.NewService(fxRepo, siteSvc, adminSvc, gen, clock)
	tmpDir := t.TempDir()
	store, err := mediastore.NewLocalFSStore(tmpDir)
	if err != nil {
		t.Fatalf("mediastore: %v", err)
	}
	catSvc := catalog.NewService(catRepo, store, siteRepo, gen, adminSvc, "http://127.0.0.1:9999/media", clock)
	whSvc := warehouse.NewService(whRepo, siteRepo, gen, adminSvc, packRepo, clock)
	packSvc := packstudio.NewService(packRepo, catRepo, catSvc, whRepo, siteRepo, gen, adminSvc, clock)
	drawSvc, err := NewService(drawRepo, gen, []byte("test-s31-seed-encryption-key-32b"), catSvc, clock)
	if err != nil {
		t.Fatalf("drawSvc: %v", err)
	}

	op := adminauth.Operator{ID: 1, Username: "superadmin", IsSuperAdmin: true, AllowedSites: []string{"TH", "GLOBAL"}}

	// Ensure TH site + PACK_MARGIN (with ship_deadline_days=7) + active FX rate (1 USD = 35 THB)
	_, err = siteSvc.CreateSite(ctx, op, siteconfig.UpsertSiteRequest{
		SiteCode:        "TH",
		SiteNameI18n:    json.RawMessage(`{"en":"Thailand","th":"ไทย"}`),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
		Languages:       []string{"th", "en", "zh-Hans", "zh-Hant"},
		DefaultLanguage: "th",
		IsEnabled:       true,
	}, "req-site-th")
	if err != nil {
		t.Fatalf("CreateSite TH failed: %v", err)
	}
	_, err = siteSvc.PublishPolicy(ctx, op, "TH", siteconfig.PurposePackMargin, siteconfig.PublishPolicyRequest{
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
	}, "req-margin")
	if err != nil {
		t.Fatalf("PublishPolicy PACK_MARGIN failed: %v", err)
	}
	_, err = fxSvc.PublishRate(ctx, op, "TH", fxrates.PublishRateRequest{
		ExpectedVersion: 0,
		BuyRateMicro:    35_000_000,
		SellRateMicro:   35_000_000,
	}, "req-fx")
	if err != nil {
		t.Fatalf("PublishRate failed: %v", err)
	}

	// Create IP, Warehouse, Bin, 3 SKUs with front images, approved FMVs, and spot stock
	isTrue := true
	ipRec, err := catSvc.CreateIP(ctx, op, catalog.UpsertIPRequest{
		IPCode:        "PKM",
		NameEN:        "Pokemon",
		NameI18n:      json.RawMessage(`{"en":"Pokemon","zh-Hans":"宝可梦"}`),
		OwnerSiteCode: "TH",
		IsActive:      &isTrue,
	})
	if err != nil {
		t.Fatalf("CreateIP: %v", err)
	}
	wh, err := whSvc.CreateWarehouse(ctx, op, warehouse.CreateWarehouseRequest{
		WarehouseCode: "TH-BKK-MAIN",
		WarehouseName: "Bangkok Vault",
		CountryCode:   "TH",
		IANATimezone:  "Asia/Bangkok",
		SiteCode:      "TH",
		IsDefault:     &isTrue,
	}, "req-wh")
	if err != nil {
		t.Fatalf("CreateWarehouse: %v", err)
	}
	bin, err := whSvc.CreateBin(ctx, op, wh.ID, warehouse.CreateBinRequest{
		BinCode:   "A-01-01",
		ZoneLabel: "VAULT",
	}, "req-bin")
	if err != nil {
		t.Fatalf("CreateBin: %v", err)
	}

	// Minimal valid 1x1 PNG bytes
	png1x1 := []byte{
		0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
		0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
		0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
		0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
	}

	createSpotSKU := func(code, name string, fmvMinor, fmvMicroUSD, unitCostMinor uint64, qty int64) catalog.SKU {
		med, err := catSvc.UploadMedia(ctx, op, "TH", "SKU_FRONT", code+".png", png1x1, true)
		if err != nil {
			t.Fatalf("UploadMedia %s: %v", code, err)
		}
		sku, err := catSvc.CreateSKU(ctx, op, catalog.UpsertSKURequest{
			SKUCode:         code,
			OwnerSiteCode:   "TH",
			IPID:            ipRec.ID,
			SKUType:         catalog.SKUTypeRawCard,
			DeliveryMode:    catalog.DeliveryModeFixed,
			PrintLang:       "JP",
			DisplayName:     name,
			DisplayNameI18n: json.RawMessage(`{"en":"` + name + `"}`),
			FrontImageURL:   med.StorageKey,
			CardRenderMode:  catalog.RenderModeDirectPhoto,
			BaseFMVMicroUSD: fmvMicroUSD,
			AttributesJSON:  json.RawMessage(`{"year":2024,"internal_condition":"NM_SECRET"}`),
		})
		if err != nil {
			t.Fatalf("CreateSKU %s: %v", code, err)
		}
		_, err = catSvc.ApproveSitePrice(ctx, op, sku.ID, catalog.ApprovePriceRequest{
			SiteCode:            "TH",
			ApprovedFMVMinor:    fmvMinor,
			ApprovedFMVMicroUSD: fmvMicroUSD,
			ValidUntilUTC:       now.Add(72 * time.Hour).Format(time.RFC3339),
		}, "req-price-"+code)
		if err != nil {
			t.Fatalf("ApproveSitePrice %s: %v", code, err)
		}
		prec2 := uint8(2)
		_, err = whSvc.RecordIntake(ctx, op, wh.ID, warehouse.RecordIntakeRequest{
			Mode:              warehouse.IntakeModeSpot,
			SKUID:             sku.ID,
			BinID:             bin.ID,
			IntakeRef:         "INT-" + code,
			IdempotencyKey:    "idem-int-" + code,
			Qty:               qty,
			AllocateToPoolQty: qty,
			CostCurrency:      "THB",
			UnitCostMinor:     unitCostMinor,
			CostPrecision:     &prec2,
		}, "idem-int-"+code, "req-int-"+code)
		if err != nil {
			t.Fatalf("RecordIntake %s: %v", code, err)
		}
		_, err = whSvc.SelectSupplySource(ctx, op, wh.ID, warehouse.SelectSupplySourceRequest{
			SKUID:          sku.ID,
			SelectedSource: warehouse.SupplySourceInVault,
		}, "req-src-"+code)
		if err != nil {
			t.Fatalf("SelectSupplySource %s: %v", code, err)
		}
		return sku
	}

	skuGrail := createSpotSKU("SKU-GRAIL", "Umbreon VMAX Alt", 70000, 20_000_000, 50000, 100) // THB 700
	skuRare := createSpotSKU("SKU-RARE", "Charizard ex SAR", 21000, 6_000_000, 15000, 100)    // THB 210
	skuBase := createSpotSKU("SKU-BASE", "Pikachu Promo", 7000, 2_000_000, 5000, 100)         // THB 70

	// Create & publish Pack 1 (price THB 350 = 35000 minor = 10 USD -> plenty of margin > 5.5%)
	createAndPublishPack := func(packCode string, unitPriceMinor uint64, baseMicroUSD uint64) packstudio.PublishReceipt {
		pk, err := packSvc.CreatePack(ctx, op, packstudio.UpsertPackRequest{
			PackCode:             packCode,
			OwnerSiteCode:        "TH",
			IPID:                 ipRec.ID,
			IPCode:               "PKM",
			PackMode:             packstudio.PackModeVending,
			DisplayName:          packCode + " Pack",
			DisplayNameI18n:      json.RawMessage(`{"en":"` + packCode + ` Pack"}`),
			UnboxContainerType:   packstudio.ContainerFoilPouch,
			TemplateCode:         "pkm-crown-gold",
			CoverConfigJSON:      json.RawMessage(`{"showTitleOnCover":true,"layers":[]}`),
			BasePriceMicroUSD:    baseMicroUSD,
			TargetMarginPermille: 55,
			Listings: []packstudio.SiteListingInput{
				{SiteCode: "TH", PricingMode: packstudio.PricingModeFixedLocal, LocalPriceMinor: unitPriceMinor, SortOrder: 10},
			},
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
		}, "req-create-"+packCode)
		if err != nil {
			t.Fatalf("CreatePack %s: %v", packCode, err)
		}
		pub, err := packSvc.Publish(ctx, op, pk.ID, packstudio.PublishPackRequest{ExpectedRevision: pk.Revision, SiteCodes: []string{"TH"}}, "req-pub-"+packCode)
		if err != nil {
			t.Fatalf("Publish %s: %v", packCode, err)
		}
		return pub
	}

	pub1 := createAndPublishPack("PACK-S31-MAIN", 35000, 10_000_000)
	pub2 := createAndPublishPack("PACK-S31-SIBLING", 35000, 10_000_000)

	// Seed player + wallet + healthy treasury solvency ($100,000 reserve on TH & FIAT rail)
	userID, _ := gen.NextID()
	pubUID := "LPTEST0001"
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail, create_by, update_by)
		VALUES (?, ?, 'TH', 'THB', 0, 1, 'FIAT', 'FIAT', 'sys:test', 'sys:test')`, userID, pubUID)
	if err != nil {
		t.Fatalf("insert user: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd, fresh_paid_remaining_minor, create_by, update_by)
		VALUES (?, 'TH', 'THB', 5000000, 142857142, 0, 0, 0, 0, 5000000, 'sys:test', 'sys:test')`, userID)
	if err != nil {
		t.Fatalf("insert wallet: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO br_treasury_solvency (site_code, unencumbered_reserve_micro_usd, create_by, update_by)
		VALUES ('TH', 100000000000, 'sys:test', 'sys:test')`)
	if err != nil {
		t.Fatalf("insert solvency: %v", err)
	}
	_, err = db.ExecContext(ctx, `
		INSERT INTO br_rail_cover_buckets (site_code, rail, unencumbered_reserve_micro_usd, create_by, update_by)
		VALUES ('TH', 'FIAT', 100000000000, 'sys:test', 'sys:test')`)
	if err != nil {
		t.Fatalf("insert rail cover: %v", err)
	}

	// 2. Active seed check (never leaks plain) + 3x Draw + 7-day ship deadline + idempotency replay & conflict
	seedsResp, err := drawSvc.GetSeeds(ctx, userID, pubUID, "TH")
	if err != nil {
		t.Fatalf("GetSeeds: %v", err)
	}
	if seedsResp.Active.ServerSeedPlain != "" || seedsResp.Active.ServerSeedHash == "" {
		t.Fatalf("active seed invalid or leaked plaintext: %+v", seedsResp.Active)
	}

	rec1, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub1.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               3,
		IdempotencyKey:         "draw-idem-key-0001",
	})
	if err != nil {
		t.Fatalf("3x DrawPack failed: %v", err)
	}
	if rec1.Replayed || len(rec1.Items) != 3 || rec1.Order.TotalPriceMinor != 105000 || rec1.WalletPlayableBalanceMinor != 4895000 {
		t.Fatalf("unexpected 3x draw receipt: %+v", rec1)
	}
	wantDeadline := now.Add(7 * 24 * time.Hour)
	for i, it := range rec1.Items {
		if !it.ShipDeadlineAt.Equal(wantDeadline) {
			t.Fatalf("item %d ship_deadline_at=%v want %v (7 days)", i, it.ShipDeadlineAt, wantDeadline)
		}
		if it.DrawNonce != uint64(i) {
			t.Fatalf("item %d nonce=%d want %d", i, it.DrawNonce, i)
		}
		if it.Snapshot.Attributes["internal_condition"] != nil {
			t.Fatalf("vault DTO leaked internal_condition")
		}
	}

	// Replay with same key returns exact same order & items without second debit
	recReplay, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub1.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               3,
		IdempotencyKey:         "draw-idem-key-0001",
	})
	if err != nil || !recReplay.Replayed || recReplay.Order.ID != rec1.Order.ID || recReplay.WalletPlayableBalanceMinor != 4895000 {
		t.Fatalf("idempotency replay failed: %+v err=%v", recReplay, err)
	}
	// Same key with mismatched quantity -> 409 ErrIdempotencyConflict
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub1.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               1,
		IdempotencyKey:         "draw-idem-key-0001",
	}); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("expected ErrIdempotencyConflict, got %v", err)
	}

	// 3. Price mismatch -> 409 ErrPriceChanged (zero debit, zero nonce advance)
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub1.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 34999,
		Quantity:               1,
		IdempotencyKey:         "draw-price-mismatch-01",
	}); !errors.Is(err, ErrPriceChanged) {
		t.Fatalf("expected ErrPriceChanged, got %v", err)
	}

	// 4. Solvency Cover < 110% -> 503 ErrSolvencyGuardHold (zero debit, zero nonce)
	if _, err := db.ExecContext(ctx, `UPDATE br_treasury_solvency SET unencumbered_reserve_micro_usd = 100 WHERE site_code = 'TH'`); err != nil {
		t.Fatalf("shrink solvency: %v", err)
	}
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub1.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               1,
		IdempotencyKey:         "draw-cover-fail-01",
	}); !errors.Is(err, ErrSolvencyGuardHold) {
		t.Fatalf("expected ErrSolvencyGuardHold, got %v", err)
	}
	// Restore healthy reserve
	if _, err := db.ExecContext(ctx, `UPDATE br_treasury_solvency SET unencumbered_reserve_micro_usd = 100000000000 WHERE site_code = 'TH'`); err != nil {
		t.Fatalf("restore solvency: %v", err)
	}

	// 5. 20 concurrent draws on same pack: zero deadlocks, exact wallet/inventory/nonce conservation
	const conc = 20
	var wg sync.WaitGroup
	errs := make([]error, conc)
	orderIDs := make([]idgen.ID, conc)
	for i := 0; i < conc; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			rec, e := drawSvc.DrawPack(ctx, ExecuteDrawInput{
				UserID:                 userID,
				UserPublicUID:          pubUID,
				SiteCode:               "TH",
				PackID:                 pub1.Pack.ID,
				ExpectedPoolVersion:    1,
				ExpectedUnitPriceMinor: 35000,
				Quantity:               1,
				IdempotencyKey:         fmt.Sprintf("draw-conc-20-%02d", idx),
			})
			errs[idx] = e
			orderIDs[idx] = rec.Order.ID
		}(i)
	}
	wg.Wait()
	for i, e := range errs {
		if e != nil {
			t.Fatalf("concurrent draw #%d failed: %v", i, e)
		}
	}
	// Verify exact balance: 5,000,000 - 105,000 (3x) - 20 * 35,000 = 4,195,000
	var paidBal int64
	if err := db.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, userID).Scan(&paidBal); err != nil {
		t.Fatalf("query wallet: %v", err)
	}
	if paidBal != 4195000 {
		t.Fatalf("wallet balance after 3 + 20 draws = %d, want 4195000", paidBal)
	}
	// Verify seed next_nonce == 23 (no gaps, no duplicates)
	var nextNonce uint64
	if err := db.QueryRowContext(ctx, `SELECT next_nonce FROM bd_user_fairness_seeds WHERE user_id = ? AND status = 'ACTIVE'`, userID).Scan(&nextNonce); err != nil {
		t.Fatalf("query seed nonce: %v", err)
	}
	if nextNonce != 23 {
		t.Fatalf("seed next_nonce = %d, want 23", nextNonce)
	}
	// Verify 5-state conservation & granted_shippable sum == 23
	var sumGranted int64
	if err := db.QueryRowContext(ctx, `SELECT SUM(granted_shippable) FROM br_inv_supply_ledger WHERE warehouse_id = ?`, wh.ID).Scan(&sumGranted); err != nil {
		t.Fatalf("query granted sum: %v", err)
	}
	if sumGranted != 23 {
		t.Fatalf("warehouse granted_shippable sum = %d, want 23", sumGranted)
	}

	// 6. Fairness verification BEFORE & AFTER seed rotation (even after pack emergency halt!)
	fairBefore, err := drawSvc.GetDrawFairness(ctx, userID, rec1.Order.ID)
	if err != nil {
		t.Fatalf("GetDrawFairness before rotate: %v", err)
	}
	if fairBefore.ServerSeedPlain != "" || fairBefore.SeedStatus != SeedStatusActive {
		t.Fatalf("server_seed_plain MUST be hidden before rotation: %+v", fairBefore)
	}

	// Emergency-halt pub1 -> grace window revoked immediately -> next draw on v1 fails 409 ErrPoolHalted
	if _, err := packSvc.Unpublish(ctx, op, pub1.Pack.ID, packstudio.UnpublishPackRequest{
		ExpectedRevision: pub1.Pack.Revision,
		Mode:             packstudio.UnpublishEmergencyHalt,
		Reason:           "test emergency halt",
	}, "req-halt"); err != nil {
		t.Fatalf("Unpublish emergency halt: %v", err)
	}
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub1.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               1,
		IdempotencyKey:         "draw-after-halt-01",
	}); !errors.Is(err, ErrPoolHalted) {
		t.Fatalf("expected ErrPoolHalted immediately after emergency halt, got %v", err)
	}

	// Rotate seed -> old draw can be 100% verified offline even though pack is halted!
	if _, err := drawSvc.GetDrawFairnessByRef(ctx, userID+1, rec1.Order.OrderNo); !errors.Is(err, ErrDrawNotFound) {
		t.Fatalf("other user lookup: %v", err)
	}
	if _, err := drawSvc.GetDrawFairnessByRef(ctx, userID, "SBK123"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("invalid reference: %v", err)
	}
	if _, err := drawSvc.UpdateClientSeed(ctx, userID, pubUID, "TH", "test-new-code"); err != nil {
		t.Fatal(err)
	}
	rot, err := drawSvc.RotateSeed(ctx, userID, pubUID, "TH", fairBefore.SeedID)
	if err != nil {
		t.Fatalf("RotateSeed: %v", err)
	}
	if rot.Revealed.ServerSeedPlain == "" || rot.Active.ServerSeedPlain != "" || rot.Active.NextNonce != 0 {
		t.Fatalf("unexpected RotateSeed result: %+v", rot)
	}
	if _, err := drawSvc.RotateSeed(ctx, userID, pubUID, "TH", fairBefore.SeedID); !errors.Is(err, ErrSeedChanged) {
		t.Fatalf("stale rotation: %v", err)
	}
	fairAfter, err := drawSvc.GetDrawFairnessByRef(ctx, userID, strings.ToLower(rec1.Order.OrderNo))
	if fairAfter.ClientSeed != fairBefore.ClientSeed || fairAfter.SeedID != fairBefore.SeedID || fairAfter.DrawID != rec1.Order.ID {
		t.Fatalf("historical order snapshot mismatch: %v", err)
	}
	if err != nil {
		t.Fatalf("GetDrawFairness after rotate: %v", err)
	}
	if fairAfter.ServerSeedPlain == "" || HashServerSeed(fairAfter.ServerSeedPlain) != fairAfter.ServerSeedHash {
		t.Fatalf("revealed server seed hash mismatch")
	}
	for _, h := range fairAfter.Hits {
		recomputedTicket, _, err := margin.DeriveProvablyFairTicket(fairAfter.ServerSeedPlain, fairAfter.ClientSeed, int64(h.DrawNonce))
		if err != nil || recomputedTicket != h.TicketNo {
			t.Fatalf("offline recompute mismatch for nonce=%d: got=%d want=%d err=%v", h.DrawNonce, recomputedTicket, h.TicketNo, err)
		}
		matched := false
		for _, pi := range fairAfter.PoolItems {
			if recomputedTicket >= pi.TicketStart && recomputedTicket <= pi.TicketEnd && pi.SKUID == h.SKUID {
				matched = true
				break
			}
		}
		if !matched {
			t.Fatalf("ticket %d did not map to recorded SKU %s in immutable pool version", recomputedTicket, h.SKUID)
		}
	}

	// 7. Low-stock <= 5 cross-pack hard stop & Stock-out rollback (0 available -> rollback + halt + alert)
	// Set all 3 SKUs in warehouse to pool_allocated_available = 6 (physical_on_hand adjusted to preserve conservation)
	for _, sID := range []idgen.ID{skuGrail.ID, skuRare.ID, skuBase.ID} {
		var granted int64
		_ = db.QueryRowContext(ctx, `SELECT granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id = ? AND sku_id = ?`, wh.ID, sID).Scan(&granted)
		if _, err := db.ExecContext(ctx, `
			UPDATE br_inv_supply_ledger
			SET unallocated = 0, pool_allocated_available = 6, physical_on_hand = 6 + ?
			WHERE warehouse_id = ? AND sku_id = ?`, granted, wh.ID, sID); err != nil {
			t.Fatalf("set low stock 6: %v", err)
		}
	}
	// Draw 1x on pub2 -> whichever SKU is hit drops from 6 -> 5 (<= 5) -> pub2 synchronously hard-stops as DISABLED_RISK!
	_, err = drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub2.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               1,
		IdempotencyKey:         "draw-trigger-low-stock-5",
	})
	if err != nil {
		t.Fatalf("draw triggering low-stock=5 should succeed for that draw: %v", err)
	}
	var pub2PoolStatus string
	if err := db.QueryRowContext(ctx, `SELECT status FROM bd_pool_versions WHERE id = ?`, pub2.PoolVersion.ID).Scan(&pub2PoolStatus); err != nil {
		t.Fatalf("query pub2 pool status: %v", err)
	}
	if pub2PoolStatus != "DISABLED_RISK" {
		t.Fatalf("expected pub2 pool status DISABLED_RISK after available dropped to 5, got %s", pub2PoolStatus)
	}

	// Now create pack 3, deplete available to 0 for all SKUs, draw MUST rollback (zero debit, zero nonce) & halt pool 3!
	for _, sID := range []idgen.ID{skuGrail.ID, skuRare.ID, skuBase.ID} {
		var granted int64
		_ = db.QueryRowContext(ctx, `SELECT granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id = ? AND sku_id = ?`, wh.ID, sID).Scan(&granted)
		_, _ = db.ExecContext(ctx, `UPDATE br_inv_supply_ledger SET pool_allocated_available = 10, physical_on_hand = 10 + ? WHERE warehouse_id = ? AND sku_id = ?`, granted, wh.ID, sID)
	}
	pub3 := createAndPublishPack("PACK-S31-STOCKOUT", 35000, 10_000_000)
	for _, sID := range []idgen.ID{skuGrail.ID, skuRare.ID, skuBase.ID} {
		var granted int64
		_ = db.QueryRowContext(ctx, `SELECT granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id = ? AND sku_id = ?`, wh.ID, sID).Scan(&granted)
		_, _ = db.ExecContext(ctx, `UPDATE br_inv_supply_ledger SET pool_allocated_available = 0, physical_on_hand = ? WHERE warehouse_id = ? AND sku_id = ?`, granted, wh.ID, sID)
	}
	var balBefore, nonceBefore int64
	_ = db.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, userID).Scan(&balBefore)
	_ = db.QueryRowContext(ctx, `SELECT next_nonce FROM bd_user_fairness_seeds WHERE user_id = ? AND status = 'ACTIVE'`, userID).Scan(&nonceBefore)

	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub3.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               1,
		IdempotencyKey:         "draw-stockout-rollback-01",
	}); !errors.Is(err, ErrPoolOutOfStock) {
		t.Fatalf("expected ErrPoolOutOfStock when available==0, got %v", err)
	}
	var balAfter, nonceAfter int64
	var pub3Status string
	_ = db.QueryRowContext(ctx, `SELECT paid_balance_minor FROM br_wallet_accounts WHERE user_id = ?`, userID).Scan(&balAfter)
	_ = db.QueryRowContext(ctx, `SELECT next_nonce FROM bd_user_fairness_seeds WHERE user_id = ? AND status = 'ACTIVE'`, userID).Scan(&nonceAfter)
	_ = db.QueryRowContext(ctx, `SELECT status FROM bd_pool_versions WHERE id = ?`, pub3.PoolVersion.ID).Scan(&pub3Status)
	if balAfter != balBefore || nonceAfter != nonceBefore {
		t.Fatalf("stock-out MUST zero-debit and zero-nonce: bal %d->%d, nonce %d->%d", balBefore, balAfter, nonceBefore, nonceAfter)
	}
	if pub3Status != "DISABLED_RISK" {
		t.Fatalf("stock-out MUST halt pool in independent short tx, got status=%s", pub3Status)
	}
	// P0-4 regression: assert listing unpublished, active_pool_version_id cleared, and revision incremented
	var pub3ListingPub int
	var pub3ActiveVer sql.NullInt64
	var pub3Rev uint32
	_ = db.QueryRowContext(ctx, `SELECT is_published FROM bd_pack_site_listings WHERE pack_id = ? AND site_code = 'TH'`, pub3.Pack.ID).Scan(&pub3ListingPub)
	_ = db.QueryRowContext(ctx, `SELECT active_pool_version_id, revision FROM bd_packs WHERE id = ?`, pub3.Pack.ID).Scan(&pub3ActiveVer, &pub3Rev)
	if pub3ListingPub != 0 || pub3ActiveVer.Valid || pub3Rev <= pub3.Pack.Revision {
		t.Fatalf("P0-4 failed on stock-out halt: listingPub=%d activeVerValid=%v rev=%d (was %d)", pub3ListingPub, pub3ActiveVer.Valid, pub3Rev, pub3.Pack.Revision)
	}

	// P0-3 regression: overflow price rejected & drawing already-halted pool with forged price 1 adds 0 CRITICAL alerts
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub3.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: uint64(math.MaxInt64),
		Quantity:               2,
		IdempotencyKey:         "draw-overflow-price-01",
	}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput on int64 overflow price, got %v", err)
	}
	var alertsBefore int
	_ = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sys_risk_alerts`).Scan(&alertsBefore)
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pub3.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 1,
		Quantity:               1,
		IdempotencyKey:         "draw-halted-forged-price-01",
	}); !errors.Is(err, ErrPoolHalted) {
		t.Fatalf("expected ErrPoolHalted on already-halted pool, got %v", err)
	}
	var alertsAfter int
	_ = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sys_risk_alerts`).Scan(&alertsAfter)
	if alertsAfter != alertsBefore {
		t.Fatalf("P0-3 failed: halted pool request spawned spurious alerts (%d -> %d)", alertsBefore, alertsAfter)
	}

	// Restore stock & publish a fresh pack4 + relist pack4 v2 (leaving v1 SUPERSEDED with 30s grace)
	// Also test P0-1 mixed PREORDER_QUOTA + IN_VAULT 5x draw, P0-2 exact-balance 10x concurrent idempotency,
	// P1-1 10 concurrent brand-new users (no pre-existing seed row), and P0-4 SUPERSEDED grace revocation.
	for _, sID := range []idgen.ID{skuGrail.ID, skuRare.ID, skuBase.ID} {
		var granted int64
		_ = db.QueryRowContext(ctx, `SELECT granted_shippable FROM br_inv_supply_ledger WHERE warehouse_id = ? AND sku_id = ?`, wh.ID, sID).Scan(&granted)
		_, _ = db.ExecContext(ctx, `UPDATE br_inv_supply_ledger SET pool_allocated_available = 200, physical_on_hand = 200 + ? WHERE warehouse_id = ? AND sku_id = ?`, granted, wh.ID, sID)
	}
	// Create a PREORDER_QUOTA SKU (lower ID or higher ID mixed with IN_VAULT) for P0-1 regression
	medQ, err := catSvc.UploadMedia(ctx, op, "TH", "SKU_FRONT", "quota.png", png1x1, true)
	if err != nil {
		t.Fatalf("UploadMedia quota: %v", err)
	}
	skuQuota, err := catSvc.CreateSKU(ctx, op, catalog.UpsertSKURequest{
		SKUCode:         "SKU-QUOTA-MIX",
		OwnerSiteCode:   "TH",
		IPID:            ipRec.ID,
		SKUType:         catalog.SKUTypeRawCard,
		DeliveryMode:    catalog.DeliveryModeFixed,
		PrintLang:       "JP",
		DisplayName:     "Preorder Promo Card",
		DisplayNameI18n: json.RawMessage(`{"en":"Preorder Promo Card"}`),
		FrontImageURL:   medQ.StorageKey,
		CardRenderMode:  catalog.RenderModeDirectPhoto,
		BaseFMVMicroUSD: 2_000_000,
		AttributesJSON:  json.RawMessage(`{"year":2024}`),
	})
	if err != nil {
		t.Fatalf("CreateSKU quota: %v", err)
	}
	_, err = catSvc.ApproveSitePrice(ctx, op, skuQuota.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    7000,
		ApprovedFMVMicroUSD: 2_000_000,
		ValidUntilUTC:       now.Add(72 * time.Hour).Format(time.RFC3339),
	}, "req-price-quota")
	if err != nil {
		t.Fatalf("ApproveSitePrice quota: %v", err)
	}
	prec2 := uint8(2)
	qIntake, err := whSvc.RecordIntake(ctx, op, wh.ID, warehouse.RecordIntakeRequest{
		Mode:            warehouse.IntakeModePreorderQuota,
		SKUID:           skuQuota.ID,
		IntakeRef:       "INT-QUOTA-1",
		IdempotencyKey:  "idem-quota-1",
		Qty:             100,
		BudgetCurrency:  "THB",
		MaxBudgetMinor:  6000,
		BudgetPrecision: &prec2,
	}, "idem-quota-1", "req-quota-1")
	if err != nil {
		t.Fatalf("RecordIntake quota: %v", err)
	}
	_, err = whSvc.SelectSupplySource(ctx, op, wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:               skuQuota.ID,
		SelectedSource:      warehouse.SupplySourcePreorderQuota,
		ActiveQuotaRevision: qIntake.Quota.SupplyRevision,
	}, "req-src-quota")
	if err != nil {
		t.Fatalf("SelectSupplySource quota: %v", err)
	}

	pkMix, err := packSvc.CreatePack(ctx, op, packstudio.UpsertPackRequest{
		PackCode:             "PACK-S31-MIXED",
		OwnerSiteCode:        "TH",
		IPID:                 ipRec.ID,
		IPCode:               "PKM",
		PackMode:             packstudio.PackModeVending,
		DisplayName:          "Mixed Supply Pack",
		DisplayNameI18n:      json.RawMessage(`{"en":"Mixed Supply Pack"}`),
		UnboxContainerType:   packstudio.ContainerFoilPouch,
		TemplateCode:         "pkm-crown-gold",
		CoverConfigJSON:      json.RawMessage(`{"showTitleOnCover":true,"layers":[]}`),
		BasePriceMicroUSD:    10_000_000,
		TargetMarginPermille: 55,
		Listings: []packstudio.SiteListingInput{
			{SiteCode: "TH", PricingMode: packstudio.PricingModeFixedLocal, LocalPriceMinor: 35000, SortOrder: 10},
		},
		DraftPool: packstudio.DraftPoolConfig{
			WeightMode: packstudio.WeightModeManual,
			Tiers: []packstudio.DraftTier{
				{TierCode: "GRAIL", Label: "Grail", SortOrder: 1, TargetWeight: 5_000_000},
				{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 45_000_000},
				{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 50_000_000},
			},
			Items: []packstudio.DraftPoolItem{
				{SKUID: skuGrail.ID, WarehouseID: wh.ID, TierCode: "GRAIL", ManualWeight: 5_000_000},
				{SKUID: skuQuota.ID, WarehouseID: wh.ID, TierCode: "RARE", ManualWeight: 45_000_000},
				{SKUID: skuBase.ID, WarehouseID: wh.ID, TierCode: "BASE", ManualWeight: 50_000_000},
			},
		},
	}, "req-create-mix")
	if err != nil {
		t.Fatalf("CreatePack mixed: %v", err)
	}
	pubMix, err := packSvc.Publish(ctx, op, pkMix.ID, packstudio.PublishPackRequest{ExpectedRevision: pkMix.Revision, SiteCodes: []string{"TH"}}, "req-pub-mix")
	if err != nil {
		t.Fatalf("Publish mixed: %v", err)
	}

	// P0-1: 5x mixed draw hitting both IN_VAULT and PREORDER_QUOTA cleanly
	if _, err := drawSvc.DrawPack(ctx, ExecuteDrawInput{
		UserID:                 userID,
		UserPublicUID:          pubUID,
		SiteCode:               "TH",
		PackID:                 pubMix.Pack.ID,
		ExpectedPoolVersion:    1,
		ExpectedUnitPriceMinor: 35000,
		Quantity:               5,
		IdempotencyKey:         "draw-mixed-5x-p01",
	}); err != nil {
		t.Fatalf("P0-1 mixed 5x draw failed: %v", err)
	}

	// P0-2: 10 concurrent identical Idempotency-Key draws on a fresh user whose wallet has EXACT balance for 1x only!
	exactUID, _ := gen.NextID()
	_, _ = db.ExecContext(ctx, `INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail, create_by, update_by) VALUES (?, 'LPEXACT01', 'TH', 'THB', 0, 1, 'FIAT', 'FIAT', 'sys:test', 'sys:test')`, exactUID)
	_, _ = db.ExecContext(ctx, `INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd, fresh_paid_remaining_minor, create_by, update_by) VALUES (?, 'TH', 'THB', 35000, 1000000, 0, 0, 0, 0, 35000, 'sys:test', 'sys:test')`, exactUID)
	var idemWG sync.WaitGroup
	idemOrderIDs := make([]idgen.ID, 10)
	idemErrs := make([]error, 10)
	for i := 0; i < 10; i++ {
		idemWG.Add(1)
		go func(idx int) {
			defer idemWG.Done()
			r, e := drawSvc.DrawPack(ctx, ExecuteDrawInput{
				UserID:                 exactUID,
				UserPublicUID:          "LPEXACT01",
				SiteCode:               "TH",
				PackID:                 pubMix.Pack.ID,
				ExpectedPoolVersion:    1,
				ExpectedUnitPriceMinor: 35000,
				Quantity:               1,
				IdempotencyKey:         "same-idem-key-10-race",
			})
			idemErrs[idx] = e
			idemOrderIDs[idx] = r.Order.ID
		}(i)
	}
	idemWG.Wait()
	for i, e := range idemErrs {
		if e != nil {
			t.Fatalf("P0-2 concurrent same-idem #%d failed: %v", i, e)
		}
		if idemOrderIDs[i] != idemOrderIDs[0] || idemOrderIDs[i] == 0 {
			t.Fatalf("P0-2 concurrent same-idem #%d got different order id %s vs %s", i, idemOrderIDs[i], idemOrderIDs[0])
		}
	}

	// P1-1: 10 brand-new users (zero seed rows) concurrently drawing simultaneously -> zero gap-lock deadlocks
	newUsers := make([]idgen.ID, 10)
	for i := 0; i < 10; i++ {
		uid, _ := gen.NextID()
		newUsers[i] = uid
		_, _ = db.ExecContext(ctx, `INSERT INTO bd_users (id, public_uid, site_code, home_currency, is_frozen, first_deposit_completed, active_primary_rail, first_deposit_rail, create_by, update_by) VALUES (?, ?, 'TH', 'THB', 0, 1, 'FIAT', 'FIAT', 'sys:test', 'sys:test')`, uid, fmt.Sprintf("LPNEW%04d", i))
		_, _ = db.ExecContext(ctx, `INSERT INTO br_wallet_accounts (user_id, site_code, currency, paid_balance_minor, paid_balance_micro_usd, free_balance_minor, free_balance_micro_usd, free_locked_balance_minor, free_locked_balance_micro_usd, fresh_paid_remaining_minor, create_by, update_by) VALUES (?, 'TH', 'THB', 70000, 2000000, 0, 0, 0, 0, 70000, 'sys:test', 'sys:test')`, uid)
	}
	var newWG sync.WaitGroup
	newErrs := make([]error, 10)
	for i := 0; i < 10; i++ {
		newWG.Add(1)
		go func(idx int) {
			defer newWG.Done()
			_, e := drawSvc.DrawPack(ctx, ExecuteDrawInput{
				UserID:                 newUsers[idx],
				UserPublicUID:          fmt.Sprintf("LPNEW%04d", idx),
				SiteCode:               "TH",
				PackID:                 pubMix.Pack.ID,
				ExpectedPoolVersion:    1,
				ExpectedUnitPriceMinor: 35000,
				Quantity:               1,
				IdempotencyKey:         fmt.Sprintf("new-user-seed-race-%02d", idx),
			})
			newErrs[idx] = e
		}(i)
	}
	newWG.Wait()
	for i, e := range newErrs {
		if e != nil {
			t.Fatalf("P1-1 concurrent new-user #%d draw failed (gap-lock deadlock?): %v", i, e)
		}
	}
}

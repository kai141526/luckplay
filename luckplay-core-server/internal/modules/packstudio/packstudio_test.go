package packstudio

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"luckplay-core-server/internal/kernel/margin"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

var tinyPNG = []byte{
	0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
	0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
	0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
	0x42, 0x60, 0x82,
}

type packTestEnv struct {
	now          *time.Time
	gen          *idgen.Generator
	authSvc      *adminauth.Service
	siteSvc      *siteconfig.Service
	fxSvc        *fxrates.Service
	catSvc       *catalog.Service
	whSvc        *warehouse.Service
	packSvc      *Service
	packRepo     Repository
	op           adminauth.Operator
	ip           catalog.CatalogIP
	wh           warehouse.Warehouse
	bin          warehouse.WarehouseBin
	skuChase     catalog.SKU
	skuRare      catalog.SKU
	skuBase      catalog.SKU
	skuNoImg     catalog.SKU
	skuUnpriced  catalog.SKU
}

func setupPackMemoryEnv(t *testing.T) *packTestEnv {
	t.Helper()
	ctx := context.Background()
	nowVal := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	clock := func() time.Time { return nowVal }
	gen, err := idgen.NewGenerator(5)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}

	authRepo := adminauth.NewMemoryRepository()
	authSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: clock})
	siteRepo := siteconfig.NewMemoryRepository()
	siteSvc := siteconfig.NewService(siteRepo, gen, authSvc, clock)
	fxRepo := fxrates.NewMemoryRepository(authRepo, true)
	fxSvc := fxrates.NewService(fxRepo, siteSvc, authSvc, gen, clock)
	catRepo := catalog.NewMemoryRepository()
	objStore, err := mediastore.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("mediastore: %v", err)
	}
	catSvc := catalog.NewService(catRepo, objStore, siteRepo, gen, authSvc, "https://media.test", clock)
	whRepo := warehouse.NewMemoryRepository(catRepo)
	packRepo := NewMemoryRepository(catRepo, whRepo, siteRepo, fxRepo)
	whSvc := warehouse.NewService(whRepo, siteRepo, gen, authSvc, packRepo, clock)
	packSvc := NewService(packRepo, catRepo, catSvc, whRepo, siteRepo, gen, authSvc, clock)

	op := adminauth.Operator{
		ID:           idgen.ID(100),
		Username:     "super_ops",
		IsSuperAdmin: true,
		AllowedSites: []string{"TH"},
	}

	// Create TH site + PACK_MARGIN policy + FX rate (1 USD = 35.00 THB)
	_, err = siteSvc.CreateSite(ctx, op, siteconfig.UpsertSiteRequest{
		SiteCode:        "TH",
		SiteNameI18n:    json.RawMessage(`{"en":"Thailand","th":"ไทย"}`),
		Currency:        "THB",
		DisplaySymbol:   "฿",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Bangkok",
		Languages:       []string{"th", "en"},
		DefaultLanguage: "th",
		SettlementMode:  siteconfig.SettlementLocalCurrency,
		IsEnabled:       true,
	}, "req-site")
	if err != nil {
		t.Fatalf("CreateSite: %v", err)
	}
	_, err = siteSvc.PublishPolicy(ctx, op, "TH", siteconfig.PurposePackMargin, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON: json.RawMessage(`{
			"max_deposit_fee_permille": 30,
			"max_deposit_fee_fixed_minor": 0,
			"rebate_envelope_permille": 24,
			"min_target_margin_permille": 55,
			"cashout_rate_permille": 900,
			"sellback_rate_permille": 930
		}`),
	}, "req-pol")
	if err != nil {
		t.Fatalf("PublishPolicy PACK_MARGIN: %v", err)
	}
	_, err = fxSvc.PublishRate(ctx, op, "TH", fxrates.PublishRateRequest{
		ExpectedVersion: 0,
		BuyRateMicro:    35_000_000,
		SellRateMicro:   35_000_000,
	}, "req-fx")
	if err != nil {
		t.Fatalf("PublishRate: %v", err)
	}

	// IP & Warehouse
	tr := true
	ip, err := catSvc.CreateIP(ctx, op, catalog.UpsertIPRequest{
		IPCode:   "PKM",
		NameEN:   "Pokemon",
		IsActive: &tr,
	})
	if err != nil {
		t.Fatalf("CreateIP: %v", err)
	}
	wh, err := whSvc.CreateWarehouse(ctx, op, warehouse.CreateWarehouseRequest{
		WarehouseCode: "TH-BKK-MAIN",
		WarehouseName: "Bangkok Main Vault",
		CountryCode:   "TH",
		IANATimezone:  "Asia/Bangkok",
		SiteCode:      "TH",
	}, "req-wh")
	if err != nil {
		t.Fatalf("CreateWarehouse: %v", err)
	}
	bin, err := whSvc.CreateBin(ctx, op, wh.ID, warehouse.CreateBinRequest{BinCode: "A-01-01", ZoneLabel: "VAULT"}, "req-bin")
	if err != nil {
		t.Fatalf("CreateBin: %v", err)
	}

	makeSKU := func(code, name string, fmvMinor, fmvUSD uint64, withImg, withPrice bool, stockQty int64, useQuota bool) catalog.SKU {
		var imgKey string
		if withImg {
			m, err := catSvc.UploadMedia(ctx, op, "TH", "SKU_FRONT", code+".png", tinyPNG, true)
			if err != nil {
				t.Fatalf("UploadMedia %s: %v", code, err)
			}
			imgKey = m.StorageKey
		}
		sku, err := catSvc.CreateSKU(ctx, op, catalog.UpsertSKURequest{
			SKUCode:        code,
			OwnerSiteCode:  "TH",
			IPID:           ip.ID,
			SKUType:        catalog.SKUTypeRawCard,
			DisplayName:    name,
			FrontImageURL:  imgKey,
			AttributesJSON: json.RawMessage(`{"year":2026,"internal_condition":"NM-98-SECRET"}`),
		})
		if err != nil {
			t.Fatalf("CreateSKU %s: %v", code, err)
		}
		if withPrice {
			_, err = catSvc.ApproveSitePrice(ctx, op, sku.ID, catalog.ApprovePriceRequest{
				SiteCode:            "TH",
				ApprovedFMVMinor:    fmvMinor,
				ApprovedFMVMicroUSD: fmvUSD,
				ValidUntilUTC:       nowVal.Add(48 * time.Hour).Format(time.RFC3339),
			}, "req-price-"+code)
			if err != nil {
				t.Fatalf("ApproveSitePrice %s: %v", code, err)
			}
		}
		if stockQty > 0 {
			if useQuota {
				rec, err := whSvc.RecordIntake(ctx, op, wh.ID, warehouse.RecordIntakeRequest{
					Mode:           warehouse.IntakeModePreorderQuota,
					SKUID:          sku.ID,
					IntakeRef:      "Q-" + code,
					IdempotencyKey: "idem-q-" + code,
					Qty:            stockQty,
					BudgetCurrency: "THB",
					MaxBudgetMinor: fmvMinor,
				}, "", "req-q-"+code)
				if err != nil {
					t.Fatalf("RecordQuotaIntake %s: %v", code, err)
				}
				_, err = whSvc.SelectSupplySource(ctx, op, wh.ID, warehouse.SelectSupplySourceRequest{
					SKUID:               sku.ID,
					SelectedSource:      warehouse.SupplySourcePreorderQuota,
					ActiveQuotaRevision: rec.Quota.SupplyRevision,
				}, "req-sel-"+code)
				if err != nil {
					t.Fatalf("SelectSupplySource quota %s: %v", code, err)
				}
			} else {
				_, err := whSvc.RecordIntake(ctx, op, wh.ID, warehouse.RecordIntakeRequest{
					Mode:              warehouse.IntakeModeSpot,
					SKUID:             sku.ID,
					BinID:             bin.ID,
					IntakeRef:         "S-" + code,
					IdempotencyKey:    "idem-s-" + code,
					Qty:               stockQty,
					AllocateToPoolQty: stockQty,
					CostCurrency:      "THB",
					UnitCostMinor:     fmvMinor / 2,
				}, "", "req-s-"+code)
				if err != nil {
					t.Fatalf("RecordSpotIntake %s: %v", code, err)
				}
				_, err = whSvc.SelectSupplySource(ctx, op, wh.ID, warehouse.SelectSupplySourceRequest{
					SKUID:          sku.ID,
					SelectedSource: warehouse.SupplySourceInVault,
				}, "req-sel-"+code)
				if err != nil {
					t.Fatalf("SelectSupplySource spot %s: %v", code, err)
				}
			}
		}
		return sku
	}

	// Pack price will be 1000 THB (100000 minor = ~$28.57 USD = 28_571_428 micro_usd)
	// Chase FMV = 5000 THB ($142.86) @ 1% -> 50 THB EV
	// Rare FMV  = 1200 THB ($34.29)  @ 15% -> 180 THB EV
	// Base FMV  = 500 THB  ($14.29)  @ 84% -> 420 THB EV
	// Total EV = 650 THB <= 1000 * (1 - 0.03 - 0.024 - 0.055) = 891 THB -> ~29.6% net margin!
	skuChase := makeSKU("SKU-CHASE-01", "Charizard ex SAR", 500000, 142_857_143, true, true, 10, true)
	skuRare := makeSKU("SKU-RARE-01", "Umbreon VMAX", 120000, 34_285_714, true, true, 10, false)
	skuBase := makeSKU("SKU-BASE-01", "Pikachu Holo", 50000, 14_285_714, true, true, 20, false)
	skuNoImg := makeSKU("SKU-NOIMG-01", "Missing Image Card", 50000, 14_285_714, false, true, 10, false)
	skuUnpriced := makeSKU("SKU-NOPRICE-01", "Missing Price Card", 50000, 14_285_714, true, false, 10, false)

	return &packTestEnv{
		now:         &nowVal,
		gen:         gen,
		authSvc:     authSvc,
		siteSvc:     siteSvc,
		fxSvc:       fxSvc,
		catSvc:      catSvc,
		whSvc:       whSvc,
		packSvc:     packSvc,
		packRepo:    packRepo,
		op:          op,
		ip:          ip,
		wh:          wh,
		bin:         bin,
		skuChase:    skuChase,
		skuRare:     skuRare,
		skuBase:     skuBase,
		skuNoImg:    skuNoImg,
		skuUnpriced: skuUnpriced,
	}
}

func makeValidPackReq(env *packTestEnv, code string, priceMinor uint64) UpsertPackRequest {
	return UpsertPackRequest{
		PackCode:             code,
		OwnerSiteCode:        "TH",
		IPID:                 env.ip.ID,
		PackMode:             PackModeVending,
		DisplayName:          "Crown Chase Series",
		TagLabel:             "HOT",
		UnboxContainerType:   ContainerFoilPouch,
		TemplateCode:         "3d-pkm-s01-t1",
		BasePriceMicroUSD:    28_571_428,
		TargetMarginPermille: 55,
		DraftPool: DraftPoolConfig{
			WeightMode: WeightModeInverseValue,
			Tiers: []DraftTier{
				{TierCode: "CHASE", Label: "Chase", SortOrder: 1, TargetWeight: 1_000_000},  // 1%
				{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 15_000_000},   // 15%
				{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 84_000_000},   // 84%
			},
			Items: []DraftPoolItem{
				{SKUID: env.skuChase.ID, WarehouseID: env.wh.ID, TierCode: "CHASE"},
				{SKUID: env.skuRare.ID, WarehouseID: env.wh.ID, TierCode: "RARE"},
				{SKUID: env.skuBase.ID, WarehouseID: env.wh.ID, TierCode: "BASE"},
			},
		},
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFixedLocal, LocalPriceMinor: priceMinor, SortOrder: 10},
		},
	}
}

func TestS23CompilePublishHashDeterminismAndPublicVisibility(t *testing.T) {
	env := setupPackMemoryEnv(t)
	ctx := context.Background()

	// 1. Create draft pack
	pack, err := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-TH-CROWN-01", 100000), "req-c1")
	if err != nil {
		t.Fatalf("CreatePack: %v", err)
	}

	// 2. Unpublished draft MUST NOT be visible on public endpoints
	pubList, err := env.packSvc.ListPublicPacks(ctx, "TH", "PKM")
	if err != nil || len(pubList) != 0 {
		t.Fatalf("unpublished draft must not appear in public lobby, got %+v err=%v", pubList, err)
	}
	if _, err := env.packSvc.GetPublicPackDetail(ctx, "TH", pack.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unpublished draft direct detail must return ErrNotFound, got %v", err)
	}

	// 3. Repeated PreviewCompile MUST yield byte-identical pool_hash and contiguous [1..1e8]
	prev1, err := env.packSvc.PreviewCompile(ctx, env.op, pack.ID, PreviewCompileRequest{})
	if err != nil || !prev1.Eligible {
		t.Fatalf("PreviewCompile 1 failed: eligible=%v blocks=%v err=%v", prev1.Eligible, prev1.BlockReasons, err)
	}
	prev2, err := env.packSvc.PreviewCompile(ctx, env.op, pack.ID, PreviewCompileRequest{})
	if err != nil || prev1.PoolHash != prev2.PoolHash {
		t.Fatalf("pool_hash must be byte-reproducible: %s != %s (err=%v)", prev1.PoolHash, prev2.PoolHash, err)
	}
	var cursor int64 = 1
	var sumW int64
	for _, it := range prev1.Items {
		if it.Weight < 1 || it.TicketStart != cursor || it.TicketEnd != cursor+it.Weight-1 {
			t.Fatalf("ticket interval gap/invalid: %+v expected start=%d", it, cursor)
		}
		cursor = it.TicketEnd + 1
		sumW += it.Weight
	}
	if sumW != margin.TotalWeightScale || cursor != margin.TotalWeightScale+1 {
		t.Fatalf("ticket range must cover exact [1..1e8], sum=%d cursor=%d", sumW, cursor)
	}

	// 4. Publish pack -> creates immutable v1 with identical pool_hash
	receipt, err := env.packSvc.Publish(ctx, env.op, pack.ID, PublishPackRequest{ExpectedRevision: pack.Revision}, "req-pub1")
	if err != nil {
		t.Fatalf("Publish: %v", err)
	}
	if receipt.PoolVersion.VersionNo != 1 || receipt.PoolVersion.PoolHash != prev1.PoolHash {
		t.Fatalf("published pool_hash mismatch: pub=%s prev=%s", receipt.PoolVersion.PoolHash, prev1.PoolHash)
	}

	// 5. Public lobby & detail now visible, and internal_condition stripped (T0-6)
	pubList, err = env.packSvc.ListPublicPacks(ctx, "TH", "PKM")
	if err != nil || len(pubList) != 1 || pubList[0].PoolHash != receipt.PoolVersion.PoolHash {
		t.Fatalf("expected 1 published pack in public lobby, got %+v err=%v", pubList, err)
	}
	detail, err := env.packSvc.GetPublicPackDetail(ctx, "TH", pack.ID)
	if err != nil || len(detail.Items) != 3 {
		t.Fatalf("GetPublicPackDetail failed: %+v err=%v", detail, err)
	}
	for _, it := range detail.Items {
		if string(it.SKU.AttributesJSON) != "" && json.Valid(it.SKU.AttributesJSON) {
			var attrs map[string]any
			_ = json.Unmarshal(it.SKU.AttributesJSON, &attrs)
			if _, leaked := attrs["internal_condition"]; leaked {
				t.Fatalf("T0-6 leak: internal_condition exposed in public pack detail!")
			}
		}
	}

	// 6. ActivePoolChecker integration with S2.2 warehouse: cannot switch supply source or recall spot stock <= 5 while active!
	if _, err := env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:          env.skuRare.ID,
		SelectedSource: warehouse.SupplySourceInVault,
	}, "req-sw-noop"); err != nil {
		t.Fatalf("same-source no-op should be allowed or guarded cleanly: %v", err)
	}
	// Recall skuRare from 10 down to 5 -> blocked by ActivePoolChecker!
	if _, err := env.whSvc.AdjustPoolAllocation(ctx, env.op, env.wh.ID, warehouse.AdjustAllocationRequest{
		SKUID:     env.skuRare.ID,
		Direction: warehouse.AllocDirectionRecall,
		Qty:       5,
	}, "req-recall-block"); !errors.Is(err, warehouse.ErrActivePoolExists) {
		t.Fatalf("expected ErrActivePoolExists when recalling spot stock to <=5 while in active pool, got %v", err)
	}
}

func TestS23PublishHardRejectsMarginImagePriceStockAndZeroWeight(t *testing.T) {
	env := setupPackMemoryEnv(t)
	ctx := context.Background()

	// A. Margin below 5.5% floor (pack price 600 THB vs ~650 THB EV -> negative margin)
	lowMarginPack, err := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-LOW-MARGIN", 60000), "req-lm")
	if err != nil {
		t.Fatalf("CreatePack low margin: %v", err)
	}
	if _, err := env.packSvc.Publish(ctx, env.op, lowMarginPack.ID, PublishPackRequest{}, "req-pub-lm"); !errors.Is(err, ErrMarginCheckFailed) {
		t.Fatalf("expected ErrMarginCheckFailed for below-floor margin, got %v", err)
	}

	// B. Missing front image SKU rejected
	reqNoImg := makeValidPackReq(env, "PACK-NO-IMG", 100000)
	reqNoImg.DraftPool.Items[2].SKUID = env.skuNoImg.ID
	noImgPack, _ := env.packSvc.CreatePack(ctx, env.op, reqNoImg, "req-ni")
	if _, err := env.packSvc.Publish(ctx, env.op, noImgPack.ID, PublishPackRequest{}, "req-pub-ni"); !errors.Is(err, ErrSKUMissingImage) {
		t.Fatalf("expected ErrSKUMissingImage, got %v", err)
	}

	// C. Missing site price SKU rejected
	reqNoPrice := makeValidPackReq(env, "PACK-NO-PRICE", 100000)
	reqNoPrice.DraftPool.Items[2].SKUID = env.skuUnpriced.ID
	noPricePack, _ := env.packSvc.CreatePack(ctx, env.op, reqNoPrice, "req-np")
	if _, err := env.packSvc.Publish(ctx, env.op, noPricePack.ID, PublishPackRequest{}, "req-pub-np"); !errors.Is(err, ErrSKUPriceInvalid) {
		t.Fatalf("expected ErrSKUPriceInvalid, got %v", err)
	}

	// D. Expired site price rejected (advance clock +49h)
	validPack, _ := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-EXP-PRICE", 100000), "req-ep")
	*env.now = env.now.Add(49 * time.Hour)
	if _, err := env.packSvc.Publish(ctx, env.op, validPack.ID, PublishPackRequest{}, "req-pub-ep"); !errors.Is(err, ErrSKUPriceInvalid) {
		t.Fatalf("expected ErrSKUPriceInvalid for expired price, got %v", err)
	}
	*env.now = env.now.Add(-49 * time.Hour)

	// E. Spot stock <= 5 rejected
	if _, err := env.whSvc.AdjustPoolAllocation(ctx, env.op, env.wh.ID, warehouse.AdjustAllocationRequest{
		SKUID:     env.skuRare.ID,
		Direction: warehouse.AllocDirectionRecall,
		Qty:       5, // 10 -> 5 (<= 5 threshold)
	}, "req-rec5"); err != nil {
		t.Fatalf("recall before publish should succeed: %v", err)
	}
	if _, err := env.packSvc.Publish(ctx, env.op, validPack.ID, PublishPackRequest{}, "req-pub-lowstk"); !errors.Is(err, ErrSupplyNotReady) {
		t.Fatalf("expected ErrSupplyNotReady when spot stock <= 5, got %v", err)
	}

	// F. Manual mode with 0 weight or weight sum != 1e8 rejected
	reqBadW := makeValidPackReq(env, "PACK-BAD-W", 100000)
	reqBadW.DraftPool.WeightMode = WeightModeManual
	reqBadW.DraftPool.Items[0].ManualWeight = 0
	reqBadW.DraftPool.Items[1].ManualWeight = 50_000_000
	reqBadW.DraftPool.Items[2].ManualWeight = 50_000_000
	badWPack, _ := env.packSvc.CreatePack(ctx, env.op, reqBadW, "req-bw")
	if _, err := env.packSvc.Publish(ctx, env.op, badWPack.ID, PublishPackRequest{}, "req-pub-bw"); !errors.Is(err, ErrPoolWeights) {
		t.Fatalf("expected ErrPoolWeights for 0-weight SKU, got %v", err)
	}
}

func TestS24LifecycleImmutabilityEmergencyHaltGraceRevokeAndRelist(t *testing.T) {
	env := setupPackMemoryEnv(t)
	ctx := context.Background()

	// 1. Pure draft (never published, draw_count=0) CAN be soft-deleted
	draftOnly, err := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-DRAFT-DEL", 100000), "req-d1")
	if err != nil {
		t.Fatalf("CreatePack draft: %v", err)
	}
	if err := env.packSvc.DeleteDraft(ctx, env.op, draftOnly.ID, "req-del1"); err != nil {
		t.Fatalf("DeleteDraft on pure draft failed: %v", err)
	}
	if _, err := env.packSvc.GetPack(ctx, env.op, draftOnly.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted draft should return ErrNotFound, got %v", err)
	}

	// 2. Publish v1, simulate 1 draw, verify DELETE returns 409 ErrHistoryImmutable & v1 pool_hash untouched
	p, err := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-LIFE-01", 100000), "req-l1")
	if err != nil {
		t.Fatalf("CreatePack: %v", err)
	}
	v1, err := env.packSvc.Publish(ctx, env.op, p.ID, PublishPackRequest{ExpectedRevision: p.Revision}, "req-lv1")
	if err != nil {
		t.Fatalf("Publish v1: %v", err)
	}
	if err := env.packRepo.IncrementDrawCountForTest(ctx, p.ID, 1); err != nil {
		t.Fatalf("IncrementDrawCountForTest: %v", err)
	}
	if err := env.packSvc.DeleteDraft(ctx, env.op, p.ID, "req-del-fail"); !errors.Is(err, ErrHistoryImmutable) {
		t.Fatalf("expected ErrHistoryImmutable when deleting drawn/published pack, got %v", err)
	}

	// 3. Normal relist to v2 -> v1 becomes SUPERSEDED with 30s grace window
	updReq := makeValidPackReq(env, "PACK-LIFE-01", 120000)
	updReq.ExpectedRevision = v1.Pack.Revision
	pUpd, err := env.packSvc.UpdatePack(ctx, env.op, p.ID, updReq, "req-upd2")
	if err != nil {
		t.Fatalf("UpdatePack: %v", err)
	}
	v2, err := env.packSvc.Relist(ctx, env.op, p.ID, RelistPackRequest{ExpectedRevision: pUpd.Revision}, "req-lv2")
	if err != nil || v2.PoolVersion.VersionNo != 2 {
		t.Fatalf("Relist v2 failed: %+v err=%v", v2, err)
	}
	// Within 15s, old expected_version=1 is still accepted under 30s normal grace window
	if _, err := env.packSvc.ValidateDrawVersion(ctx, p.ID, "TH", 1, env.now.Add(15*time.Second)); err != nil {
		t.Fatalf("expected v1 valid within 30s normal grace window, got %v", err)
	}
	// After 31s, v1 grace window expires
	if _, err := env.packSvc.ValidateDrawVersion(ctx, p.ID, "TH", 1, env.now.Add(31*time.Second)); !errors.Is(err, ErrPoolHalted) {
		t.Fatalf("expected v1 expired after 31s, got %v", err)
	}

	// 4. EMERGENCY_HALT immediately revokes v2 AND v1 grace window, hides from public lobby
	halted, err := env.packSvc.Unpublish(ctx, env.op, p.ID, UnpublishPackRequest{
		ExpectedRevision: v2.Pack.Revision,
		Mode:             UnpublishEmergencyHalt,
		Reason:           "ORACLE_PRICE_ANOMALY_TEST",
	}, "req-halt")
	if err != nil || halted.Status != PackStatusDisabledRisk {
		t.Fatalf("EMERGENCY_HALT failed: status=%s err=%v", halted.Status, err)
	}
	// Immediately at t+1s: BOTH v1 and v2 draw validations fail with ErrPoolHalted (409)!
	if _, err := env.packSvc.ValidateDrawVersion(ctx, p.ID, "TH", 2, env.now.Add(1*time.Second)); !errors.Is(err, ErrPoolHalted) {
		t.Fatalf("expected v2 immediately halted after EMERGENCY_HALT, got %v", err)
	}
	if _, err := env.packSvc.ValidateDrawVersion(ctx, p.ID, "TH", 1, env.now.Add(1*time.Second)); !errors.Is(err, ErrPoolHalted) {
		t.Fatalf("expected v1 grace window immediately revoked after EMERGENCY_HALT, got %v", err)
	}
	// Public lobby hides pack immediately
	if _, err := env.packSvc.GetPublicPackDetail(ctx, "TH", p.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("halted pack must disappear from public detail immediately, got %v", err)
	}
	// Historical v1 & v2 remain immutable with original pool_hash
	vers, err := env.packSvc.ListPoolVersions(ctx, env.op, p.ID)
	if err != nil || len(vers) != 2 {
		t.Fatalf("expected 2 immutable pool versions preserved, got %d err=%v", len(vers), err)
	}
	if vers[0].VersionNo != 2 || vers[0].Status != PoolStatusDisabledRisk || !vers[0].ManualResumeRequired || vers[0].PoolHash != v2.PoolVersion.PoolHash {
		t.Fatalf("v2 audit state unexpected: %+v", vers[0])
	}
	if vers[1].VersionNo != 1 || vers[1].SupersededGraceUntil != nil || vers[1].PoolHash != v1.PoolVersion.PoolHash {
		t.Fatalf("v1 grace must be cleared and hash preserved: %+v", vers[1])
	}

	// 5. Revise to bad margin -> Relist rejected; revise to valid price -> Relist creates v3!
	badReq := makeValidPackReq(env, "PACK-LIFE-01", 50000) // too cheap
	badReq.ExpectedRevision = halted.Revision
	pBad, _ := env.packSvc.UpdatePack(ctx, env.op, p.ID, badReq, "req-bad")
	if _, err := env.packSvc.Relist(ctx, env.op, p.ID, RelistPackRequest{ExpectedRevision: pBad.Revision}, "req-relist-fail"); !errors.Is(err, ErrMarginCheckFailed) {
		t.Fatalf("expected Relist blocked by margin floor, got %v", err)
	}

	goodReq := makeValidPackReq(env, "PACK-LIFE-01", 130000)
	goodReq.ExpectedRevision = pBad.Revision
	pGood, _ := env.packSvc.UpdatePack(ctx, env.op, p.ID, goodReq, "req-good")
	v3, err := env.packSvc.Relist(ctx, env.op, p.ID, RelistPackRequest{ExpectedRevision: pGood.Revision}, "req-lv3")
	if err != nil || v3.PoolVersion.VersionNo != 3 || v3.Pack.Status != PackStatusPublished {
		t.Fatalf("Relist v3 failed: %+v err=%v", v3, err)
	}
	if _, err := env.packSvc.GetPublicPackDetail(ctx, "TH", p.ID); err != nil {
		t.Fatalf("relisted v3 pack should be visible in public detail, got %v", err)
	}
}

func TestMySQLPackStudioIntegrationAndLockOrderConcurrency(t *testing.T) {
	rawDSN := os.Getenv("TEST_MYSQL_DSN")
	if rawDSN == "" {
		rawDSN = os.Getenv("LUCKPLAY_TEST_MYSQL_DSN")
	}
	if rawDSN == "" {
		t.Skip("TEST_MYSQL_DSN not set; skipping MySQL 8 packstudio integration test")
	}

	ctx := context.Background()
	normDSN, err := db.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	conn, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = conn.Close() }()
	if err := db.VerifySessionUTC(ctx, conn); err != nil {
		t.Fatalf("VerifySessionUTC: %v", err)
	}

	gen, _ := idgen.NewGenerator(6)
	now := func() time.Time { return time.Now().UTC() }
	authRepo := adminauth.NewMySQLRepository(conn)
	authSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{AllowDevDualCoSign: true, Clock: now})
	siteRepo := siteconfig.NewMySQLRepository(conn)
	siteSvc := siteconfig.NewService(siteRepo, gen, authSvc, now)
	fxRepo := fxrates.NewMySQLRepository(conn, true)
	fxSvc := fxrates.NewService(fxRepo, siteSvc, authSvc, gen, now)
	catRepo := catalog.NewMySQLRepository(conn)
	objStore, err := mediastore.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("mediastore: %v", err)
	}
	catSvc := catalog.NewService(catRepo, objStore, siteRepo, gen, authSvc, "", now)
	whRepo := warehouse.NewMySQLRepository(conn)
	packRepo := NewMySQLRepository(conn)
	whSvc := warehouse.NewService(whRepo, siteRepo, gen, authSvc, packRepo, now)
	packSvc := NewService(packRepo, catRepo, catSvc, whRepo, siteRepo, gen, authSvc, now)

	op := adminauth.Operator{ID: idgen.ID(9006), Username: "mysql_ps_admin", IsSuperAdmin: true, AllowedSites: []string{"TH"}}
	// Ensure operator row exists for sys_audit_logs FK
	_, _ = conn.ExecContext(ctx, `
		INSERT IGNORE INTO sys_operators (id, username, display_name, password_hash, allowed_sites_json, is_super_admin, is_enabled, create_by, update_by)
		VALUES (?, 'mysql_ps_admin', 'MySQL Test Admin', 'test-hash', JSON_ARRAY('TH'), 1, 1, 'sys:test', 'sys:test')`, op.ID)

	if _, err := siteRepo.GetSite(ctx, "TH"); err != nil {
		_, err = siteSvc.CreateSite(ctx, op, siteconfig.UpsertSiteRequest{
			SiteCode:        "TH",
			SiteNameI18n:    json.RawMessage(`{"en":"Thailand"}`),
			Currency:        "THB",
			DisplaySymbol:   "฿",
			DisplayDecimals: 2,
			IANATimezone:    "Asia/Bangkok",
			Languages:       []string{"th", "en"},
			DefaultLanguage: "th",
			SettlementMode:  siteconfig.SettlementLocalCurrency,
			IsEnabled:       true,
		}, "req-s")
		if err != nil {
			t.Fatalf("CreateSite: %v", err)
		}
	}
	if _, ok, _ := siteRepo.GetActivePolicy(ctx, "TH", siteconfig.PurposePackMargin); !ok {
		_, err = siteSvc.PublishPolicy(ctx, op, "TH", siteconfig.PurposePackMargin, siteconfig.PublishPolicyRequest{
			ExpectedVersion: 0,
			ConfigJSON:      json.RawMessage(`{"max_deposit_fee_permille":30,"rebate_envelope_permille":24,"min_target_margin_permille":55,"cashout_rate_permille":900,"sellback_rate_permille":930}`),
		}, "req-pm")
		if err != nil {
			t.Fatalf("PublishPolicy: %v", err)
		}
	}
	if _, ok, _ := fxRepo.GetActiveRate(ctx, "TH"); !ok {
		_, err = fxSvc.PublishRate(ctx, op, "TH", fxrates.PublishRateRequest{
			ExpectedVersion: 0,
			BuyRateMicro:    35_000_000,
			SellRateMicro:   35_000_000,
		}, "req-fx")
		if err != nil {
			t.Fatalf("PublishRate: %v", err)
		}
	}

	sfx := fmt.Sprintf("%d", time.Now().UnixNano()%1000000)
	tr := true
	ip, err := catSvc.CreateIP(ctx, op, catalog.UpsertIPRequest{IPCode: "P" + sfx, NameEN: "Poke " + sfx, IsActive: &tr})
	if err != nil {
		t.Fatalf("CreateIP: %v", err)
	}
	wh, err := whSvc.CreateWarehouse(ctx, op, warehouse.CreateWarehouseRequest{
		WarehouseCode: "TH-PS-" + sfx,
		WarehouseName: "PS Vault " + sfx,
		CountryCode:   "TH",
		IANATimezone:  "Asia/Bangkok",
		SiteCode:      "TH",
	}, "req-w")
	if err != nil {
		t.Fatalf("CreateWarehouse: %v", err)
	}
	bin, err := whSvc.CreateBin(ctx, op, wh.ID, warehouse.CreateBinRequest{BinCode: "B-" + sfx, ZoneLabel: "VAULT"}, "req-b")
	if err != nil {
		t.Fatalf("CreateBin: %v", err)
	}

	createReadySKU := func(tag string, fmvMinor, fmvUSD uint64) catalog.SKU {
		m, err := catSvc.UploadMedia(ctx, op, "TH", "SKU_FRONT", tag+".png", tinyPNG, true)
		if err != nil {
			t.Fatalf("UploadMedia: %v", err)
		}
		sku, err := catSvc.CreateSKU(ctx, op, catalog.UpsertSKURequest{
			SKUCode:       "SKU-" + tag + "-" + sfx,
			OwnerSiteCode: "TH",
			IPID:          ip.ID,
			SKUType:       catalog.SKUTypeRawCard,
			DisplayName:   "Card " + tag,
			FrontImageURL: m.StorageKey,
		})
		if err != nil {
			t.Fatalf("CreateSKU: %v", err)
		}
		_, err = catSvc.ApproveSitePrice(ctx, op, sku.ID, catalog.ApprovePriceRequest{
			SiteCode:            "TH",
			ApprovedFMVMinor:    fmvMinor,
			ApprovedFMVMicroUSD: fmvUSD,
			ValidUntilUTC:       time.Now().UTC().Add(48 * time.Hour).Format(time.RFC3339),
		}, "req-ap-"+tag)
		if err != nil {
			t.Fatalf("ApproveSitePrice: %v", err)
		}
		_, err = whSvc.RecordIntake(ctx, op, wh.ID, warehouse.RecordIntakeRequest{
			Mode:              warehouse.IntakeModeSpot,
			SKUID:             sku.ID,
			BinID:             bin.ID,
			IntakeRef:         "IN-" + tag + "-" + sfx,
			IdempotencyKey:    "idem-" + tag + "-" + sfx,
			Qty:               12,
			AllocateToPoolQty: 12,
			CostCurrency:      "THB",
			UnitCostMinor:     fmvMinor / 2,
		}, "", "req-in-"+tag)
		if err != nil {
			t.Fatalf("RecordIntake: %v", err)
		}
		_, err = whSvc.SelectSupplySource(ctx, op, wh.ID, warehouse.SelectSupplySourceRequest{
			SKUID:          sku.ID,
			SelectedSource: warehouse.SupplySourceInVault,
		}, "req-sel-"+tag)
		if err != nil {
			t.Fatalf("SelectSupplySource: %v", err)
		}
		return sku
	}

	s1 := createReadySKU("C1", 500000, 142_857_143)
	s2 := createReadySKU("R1", 120000, 34_285_714)
	s3 := createReadySKU("B1", 50000, 14_285_714)

	// Upload custom cover media and test tmp/ -> perm/ promotion
	coverM, err := catSvc.UploadMedia(ctx, op, "TH", "PACK_COVER", "cover.png", tinyPNG, true)
	if err != nil {
		t.Fatalf("UploadMedia cover: %v", err)
	}
	pack, err := packSvc.CreatePack(ctx, op, UpsertPackRequest{
		PackCode:             "PACK-MY-" + sfx,
		OwnerSiteCode:        "TH",
		IPID:                 ip.ID,
		PackMode:             PackModeVending,
		DisplayName:          "MySQL Pack " + sfx,
		UnboxContainerType:   ContainerFoilPouch,
		TemplateCode:         CustomMediaTemplate,
		CoverImageURL:        coverM.StorageKey,
		BasePriceMicroUSD:    28_571_428,
		TargetMarginPermille: 55,
		DraftPool: DraftPoolConfig{
			WeightMode: WeightModeInverseValue,
			Tiers: []DraftTier{
				{TierCode: "CHASE", Label: "Chase", SortOrder: 1, TargetWeight: 1_000_000},
				{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 15_000_000},
				{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 84_000_000},
			},
			Items: []DraftPoolItem{
				{SKUID: s1.ID, WarehouseID: wh.ID, TierCode: "CHASE"},
				{SKUID: s2.ID, WarehouseID: wh.ID, TierCode: "RARE"},
				{SKUID: s3.ID, WarehouseID: wh.ID, TierCode: "BASE"},
			},
		},
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFixedLocal, LocalPriceMinor: 100000, SortOrder: 5},
		},
	}, "req-cp")
	if err != nil {
		t.Fatalf("CreatePack mysql: %v", err)
	}
	if pack.CoverImageKey == "" || pack.CoverImageKey[:5] != "perm/" {
		t.Fatalf("expected promoted perm/ cover key, got %q", pack.CoverImageKey)
	}

	// Publish v1 in MySQL
	pub1, err := packSvc.Publish(ctx, op, pack.ID, PublishPackRequest{ExpectedRevision: pack.Revision}, "req-pub-my")
	if err != nil {
		t.Fatalf("Publish mysql v1: %v", err)
	}

	// Concurrent stress test: warehouse AdjustPoolAllocation (Layer 3 -> Layer 4 ActivePoolChecker)
	// racing with packstudio Relist (Layer 3 -> Layer 4) must produce ZERO MySQL deadlocks (Error 1213)!
	var wg sync.WaitGroup
	errCh := make(chan error, 12)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := whSvc.AdjustPoolAllocation(ctx, op, wh.ID, warehouse.AdjustAllocationRequest{
				SKUID:     s2.ID,
				Direction: warehouse.AllocDirectionRecall,
				Qty:       8, // 12 -> 4 (blocked by ActivePoolChecker)
			}, fmt.Sprintf("req-conc-wh-%d", idx))
			if err != nil && !errors.Is(err, warehouse.ErrActivePoolExists) {
				errCh <- fmt.Errorf("unexpected warehouse err: %w", err)
			}
		}(i)
	}
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := packSvc.Relist(ctx, op, pack.ID, RelistPackRequest{}, fmt.Sprintf("req-conc-rel-%d", idx))
			if err != nil && !errors.Is(err, ErrVersionConflict) && !errors.Is(err, ErrConflict) {
				errCh <- fmt.Errorf("unexpected relist err: %w", err)
			}
		}(i)
	}
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatalf("concurrency error (potential deadlock): %v", e)
	}

	// Emergency halt then verify public detail returns ErrNotFound and ActivePoolChecker now releases!
	if _, err := packSvc.Unpublish(ctx, op, pack.ID, UnpublishPackRequest{
		Mode:   UnpublishEmergencyHalt,
		Reason: "MYSQL_TEST_HALT",
	}, "req-halt-my"); err != nil {
		t.Fatalf("Unpublish mysql: %v", err)
	}
	if _, err := packSvc.GetPublicPackDetail(ctx, "TH", pack.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected halted pack invisible on public detail, got %v", err)
	}
	// After halt, warehouse recall to 4 now succeeds because no active pool references s2!
	if _, err := whSvc.AdjustPoolAllocation(ctx, op, wh.ID, warehouse.AdjustAllocationRequest{
		SKUID:     s2.ID,
		Direction: warehouse.AllocDirectionRecall,
		Qty:       8,
	}, "req-rec-after-halt"); err != nil {
		t.Fatalf("expected recall after halt to succeed, got %v", err)
	}
	_ = pub1
}

func TestAuditRegressionsP0AndP1(t *testing.T) {
	env := setupPackMemoryEnv(t)
	ctx := context.Background()

	// === P0-1: UpdatePack MUST NOT overwrite live PUBLISHED local_price_minor before Relist passes ===
	p, err := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-P01-LIVE", 100000), "req-p01-c")
	if err != nil {
		t.Fatalf("CreatePack P0-1: %v", err)
	}
	pub, err := env.packSvc.Publish(ctx, env.op, p.ID, PublishPackRequest{ExpectedRevision: p.Revision}, "req-p01-pub")
	if err != nil {
		t.Fatalf("Publish P0-1: %v", err)
	}
	// Attempt to edit live price down to 1 THB (100 minor)
	tamperReq := makeValidPackReq(env, "PACK-P01-LIVE", 100)
	tamperReq.ExpectedRevision = pub.Pack.Revision
	updated, err := env.packSvc.UpdatePack(ctx, env.op, p.ID, tamperReq, "req-p01-upd")
	if err != nil {
		t.Fatalf("UpdatePack staged edit on live pack should succeed safely, got %v", err)
	}
	// Live listing & public endpoint MUST STILL serve 100000 (1,000 THB), NEVER 100!
	if updated.Listings[0].LocalPriceMinor != 100000 {
		t.Fatalf("P0-1 regression: live listing price mutated before relist! got %d want 100000", updated.Listings[0].LocalPriceMinor)
	}
	pubDetail, err := env.packSvc.GetPublicPackDetail(ctx, "TH", p.ID)
	if err != nil || pubDetail.Pack.LocalPriceMinor != 100000 {
		t.Fatalf("P0-1 regression: public detail leaked unverified price %d (err=%v)", pubDetail.Pack.LocalPriceMinor, err)
	}
	// Relist with staged 1 THB price MUST be rejected by 5.5% margin floor
	if _, err := env.packSvc.Relist(ctx, env.op, p.ID, RelistPackRequest{ExpectedRevision: updated.Revision}, "req-p01-rel"); !errors.Is(err, ErrMarginCheckFailed) {
		t.Fatalf("P0-1 regression: expected Relist to fail margin check on staged 1 THB price, got %v", err)
	}
	// Still live at 100000!
	if pubDetail2, err := env.packSvc.GetPublicPackDetail(ctx, "TH", p.ID); err != nil || pubDetail2.Pack.LocalPriceMinor != 100000 {
		t.Fatalf("P0-1 regression: public detail changed after rejected relist: %+v err=%v", pubDetail2, err)
	}

	// === P0-2: FX_FROM_USD compiled local_price_minor MUST be persisted to listing & served on :9999 ===
	fxReq := makeValidPackReq(env, "PACK-P02-FX", 100) // placeholder 1 THB
	fxReq.BasePriceMicroUSD = 30_000_000              // $30 USD * 35 THB = 1,050.00 THB (105000 minor)
	fxReq.Listings[0].PricingMode = PricingModeFXFromUSD
	pFX, err := env.packSvc.CreatePack(ctx, env.op, fxReq, "req-p02-c")
	if err != nil {
		t.Fatalf("CreatePack P0-2: %v", err)
	}
	pubFX, err := env.packSvc.Publish(ctx, env.op, pFX.ID, PublishPackRequest{ExpectedRevision: pFX.Revision}, "req-p02-pub")
	if err != nil {
		t.Fatalf("Publish P0-2: %v", err)
	}
	if pubFX.Pack.Listings[0].LocalPriceMinor != 105000 {
		t.Fatalf("P0-2 regression: expected persisted FX_FROM_USD price 105000, got %d", pubFX.Pack.Listings[0].LocalPriceMinor)
	}
	pubFXDetail, err := env.packSvc.GetPublicPackDetail(ctx, "TH", pFX.ID)
	if err != nil || pubFXDetail.Pack.LocalPriceMinor != 105000 {
		t.Fatalf("P0-2 regression: public endpoint returned %d instead of compiled 105000 (err=%v)", pubFXDetail.Pack.LocalPriceMinor, err)
	}

	// === P0-3: Non-super-admin GLOBAL pack cross-site isolation ===
	_, _ = env.siteSvc.CreateSite(ctx, env.op, siteconfig.UpsertSiteRequest{
		SiteCode:        "MY",
		SiteNameI18n:    json.RawMessage(`{"en":"Malaysia"}`),
		Currency:        "MYR",
		DisplaySymbol:   "RM",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Kuala_Lumpur",
		Languages:       []string{"en"},
		DefaultLanguage: "en",
		SettlementMode:  siteconfig.SettlementLocalCurrency,
		IsEnabled:       true,
	}, "req-my-site")
	myGlobalReq := makeValidPackReq(env, "PACK-P03-MYONLY", 100000)
	myGlobalReq.OwnerSiteCode = "GLOBAL"
	myGlobalReq.Listings = []SiteListingInput{{SiteCode: "MY", PricingMode: PricingModeFixedLocal, LocalPriceMinor: 15000, SortOrder: 10}}
	pMYOnly, err := env.packSvc.CreatePack(ctx, env.op, myGlobalReq, "req-p03-c")
	if err != nil {
		t.Fatalf("CreatePack GLOBAL MY-only: %v", err)
	}
	thOps := adminauth.Operator{ID: idgen.ID(200), Username: "th_ops_only", IsSuperAdmin: false, AllowedSites: []string{"TH"}}
	if _, err := env.packSvc.GetPack(ctx, thOps, pMYOnly.ID); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("P0-3 regression: TH-only op must NOT read MY-only GLOBAL pack, got %v", err)
	}
	if _, err := env.packSvc.ListPoolVersions(ctx, thOps, pMYOnly.ID); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("P0-3 regression: TH-only op must NOT list versions of MY-only GLOBAL pack, got %v", err)
	}
	thList, err := env.packSvc.ListPacks(ctx, thOps, "", PackFilter{})
	if err != nil {
		t.Fatalf("ListPacks thOps: %v", err)
	}
	for _, item := range thList {
		if item.ID == pMYOnly.ID {
			t.Fatalf("P0-3 regression: MY-only GLOBAL pack leaked into TH-only ListPacks!")
		}
	}

	// === P1-1: Singleton qty=1 PREORDER_QUOTA forbidden in VENDING infinite pack ===
	mImg, _ := env.catSvc.UploadMedia(ctx, env.op, "TH", "SKU_FRONT", "single.png", tinyPNG, true)
	skuSingle, _ := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "SKU-SINGLE-01",
		OwnerSiteCode: "TH",
		IPID:          env.ip.ID,
		SKUType:       catalog.SKUTypeRawCard,
		DisplayName:   "One of One Singleton",
		FrontImageURL: mImg.StorageKey,
	})
	_, _ = env.catSvc.ApproveSitePrice(ctx, env.op, skuSingle.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    50000,
		ApprovedFMVMicroUSD: 14_285_714,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-s-p")
	qRec, err := env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:           warehouse.IntakeModePreorderQuota,
		SKUID:          skuSingle.ID,
		IntakeRef:      "Q-SINGLE-1",
		IdempotencyKey: "idem-q-single-1",
		Qty:            1,
		BudgetCurrency: "THB",
		MaxBudgetMinor: 50000,
	}, "", "req-qs")
	if err != nil {
		t.Fatalf("RecordIntake singleton quota: %v", err)
	}
	_, _ = env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:               skuSingle.ID,
		SelectedSource:      warehouse.SupplySourcePreorderQuota,
		ActiveQuotaRevision: qRec.Quota.SupplyRevision,
	}, "req-sel-s")
	reqSingle := makeValidPackReq(env, "PACK-P11-SINGLE", 100000)
	reqSingle.DraftPool.Items[2].SKUID = skuSingle.ID
	pSingle, _ := env.packSvc.CreatePack(ctx, env.op, reqSingle, "req-p11-c")
	if _, err := env.packSvc.Publish(ctx, env.op, pSingle.ID, PublishPackRequest{}, "req-p11-pub"); !errors.Is(err, ErrSupplyNotReady) {
		t.Fatalf("P1-1 regression: qty=1 PREORDER_QUOTA singleton MUST be blocked from VENDING pool, got %v", err)
	}

	// === P1-2: Unmapped foreign lot cost currency (JPY) MUST fail closed instead of understating C_max ===
	mJpy, _ := env.catSvc.UploadMedia(ctx, env.op, "TH", "SKU_FRONT", "jpy.png", tinyPNG, true)
	skuJpy, _ := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "SKU-JPY-COST",
		OwnerSiteCode: "TH",
		IPID:          env.ip.ID,
		SKUType:       catalog.SKUTypeRawCard,
		DisplayName:   "JPY Cost Card",
		FrontImageURL: mJpy.StorageKey,
	})
	_, _ = env.catSvc.ApproveSitePrice(ctx, env.op, skuJpy.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    50000,
		ApprovedFMVMicroUSD: 14_285_714,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-jpy-p")
	_, _ = env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:              warehouse.IntakeModeSpot,
		SKUID:             skuJpy.ID,
		BinID:             env.bin.ID,
		IntakeRef:         "S-JPY-1",
		IdempotencyKey:    "idem-jpy-1",
		Qty:               10,
		AllocateToPoolQty: 10,
		CostCurrency:      "JPY",
		UnitCostMinor:     50000,
	}, "", "req-jpy-in")
	_, _ = env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:          skuJpy.ID,
		SelectedSource: warehouse.SupplySourceInVault,
	}, "req-jpy-sel")
	reqJpy := makeValidPackReq(env, "PACK-P12-JPY", 100000)
	reqJpy.DraftPool.Items[2].SKUID = skuJpy.ID
	pJpy, _ := env.packSvc.CreatePack(ctx, env.op, reqJpy, "req-p12-c")
	if _, err := env.packSvc.Publish(ctx, env.op, pJpy.ID, PublishPackRequest{}, "req-p12-pub"); !errors.Is(err, ErrSiteNotConfigured) {
		t.Fatalf("P1-2 regression: unmapped JPY lot cost must fail closed with ErrSiteNotConfigured, got %v", err)
	}

	// === P1-5: Unpublish on DRAFT pack rejected, unknown site_codes rejected ===
	pDraft, _ := env.packSvc.CreatePack(ctx, env.op, makeValidPackReq(env, "PACK-P15-DRAFT", 100000), "req-p15-c")
	if _, err := env.packSvc.Unpublish(ctx, env.op, pDraft.ID, UnpublishPackRequest{
		Mode:   UnpublishGracefulOffline,
		Reason: "cannot unpublish draft",
	}, "req-p15-u1"); !errors.Is(err, ErrConflict) {
		t.Fatalf("P1-5 regression: unpublishing DRAFT pack must return ErrConflict, got %v", err)
	}
	if _, err := env.packSvc.Unpublish(ctx, env.op, p.ID, UnpublishPackRequest{
		Mode:      UnpublishGracefulOffline,
		Reason:    "bad site code",
		SiteCodes: []string{"NOPE"},
	}, "req-p15-u2"); !errors.Is(err, adminauth.ErrSiteForbidden) && !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("P1-5 regression: unknown site_code must be rejected, got %v", err)
	}
}

func TestEqualInTierWeightDistribution(t *testing.T) {
	cfg := DraftPoolConfig{
		WeightMode: WeightModeEqualInTier,
		Tiers: []DraftTier{
			{TierCode: "CHASE", Label: "Chase", SortOrder: 1, TargetWeight: 1_000_000},
			{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 19_000_000},
			{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 80_000_000},
		},
		Items: []DraftPoolItem{
			{SKUID: idgen.ID(101), WarehouseID: idgen.ID(1), TierCode: "CHASE"},
			{SKUID: idgen.ID(102), WarehouseID: idgen.ID(1), TierCode: "CHASE"},
			{SKUID: idgen.ID(103), WarehouseID: idgen.ID(1), TierCode: "CHASE"},
			{SKUID: idgen.ID(201), WarehouseID: idgen.ID(1), TierCode: "RARE"},
			{SKUID: idgen.ID(202), WarehouseID: idgen.ID(1), TierCode: "RARE"},
			{SKUID: idgen.ID(301), WarehouseID: idgen.ID(1), TierCode: "BASE"},
			{SKUID: idgen.ID(302), WarehouseID: idgen.ID(1), TierCode: "BASE"},
		},
	}
	weights, err := DistributeInverseValueWeights(cfg, nil)
	if err != nil {
		t.Fatalf("DistributeInverseValueWeights EQUAL_IN_TIER failed: %v", err)
	}
	// 1_000_000 / 3 = 333_333 rem 1 -> sku 101 gets 333_334, sku 102 & 103 get 333_333
	if weights[whSKUKey(1, 101)] != 333_334 || weights[whSKUKey(1, 102)] != 333_333 || weights[whSKUKey(1, 103)] != 333_333 {
		t.Fatalf("unexpected CHASE equal split: %+v", weights)
	}
	if weights[whSKUKey(1, 201)] != 9_500_000 || weights[whSKUKey(1, 202)] != 9_500_000 {
		t.Fatalf("unexpected RARE equal split: %+v", weights)
	}
	if weights[whSKUKey(1, 301)] != 40_000_000 || weights[whSKUKey(1, 302)] != 40_000_000 {
		t.Fatalf("unexpected BASE equal split: %+v", weights)
	}
	var sum int64
	for _, w := range weights {
		sum += w
	}
	if sum != 100_000_000 {
		t.Fatalf("expected total 100_000_000, got %d", sum)
	}
}

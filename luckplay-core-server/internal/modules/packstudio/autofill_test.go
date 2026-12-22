package packstudio

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/fxrates"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/warehouse"
	"luckplay-core-server/internal/platform/idgen"
)

func u64Ptr(v uint64) *uint64 { return &v }
func u16Ptr(v uint16) *uint16 { return &v }

func TestS2_6_AutofillDraft_ReadOnly_HardFilters_OverlapDedup_EmptyTierWarn(t *testing.T) {
	env := setupPackMemoryEnv(t)
	ctx := context.Background()

	// Helper to upload a tiny valid PNG and return its pending storage key
	uploadImg := func(tag string) string {
		m, err := env.catSvc.UploadMedia(ctx, env.op, "TH", "SKU_FRONT", tag+".png", tinyPNG, true)
		if err != nil {
			t.Fatalf("UploadMedia %s: %v", tag, err)
		}
		return m.StorageKey
	}

	// Create additional SKUs to verify every single hard filter boundary:
	// 1. Graded eligible SKU (PSA 10, FMV = 3500 THB)
	psa := "PSA"
	grade10 := uint16(100)
	skuGraded, err := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "PKM-GRADED-01",
		OwnerSiteCode: "TH",
		IPID:          env.ip.ID,
		SKUType:       catalog.SKUTypeGradedCard,
		DisplayName:   "PSA 10 Pikachu",
		FrontImageURL: uploadImg("graded"),
		GradeEntity:   &psa,
		GradeScore:    &grade10,
	})
	if err != nil {
		t.Fatalf("CreateSKU graded: %v", err)
	}
	_, err = env.catSvc.ApproveSitePrice(ctx, env.op, skuGraded.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    350_000,
		ApprovedFMVMicroUSD: 100_000_000,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-p-graded")
	if err != nil {
		t.Fatalf("ApproveSitePrice graded: %v", err)
	}
	_, err = env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:              warehouse.IntakeModeSpot,
		SKUID:             skuGraded.ID,
		BinID:             env.bin.ID,
		IntakeRef:         "S-GRADED",
		IdempotencyKey:    "idem-graded-1",
		Qty:               8,
		AllocateToPoolQty: 8,
		CertNumbers:       []string{"90000001", "90000002", "90000003", "90000004", "90000005", "90000006", "90000007", "90000008"},
		CostCurrency:      "THB",
		UnitCostMinor:     150_000,
	}, "", "req-s-graded")
	if err != nil {
		t.Fatalf("RecordIntake graded: %v", err)
	}
	_, err = env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:          skuGraded.ID,
		SelectedSource: warehouse.SupplySourceInVault,
	}, "req-sel-graded")
	if err != nil {
		t.Fatalf("SelectSupplySource graded: %v", err)
	}

	// 2. Unselected source SKU (has stock=10, approved price, image, but selected_source == NULL)
	skuUnselected, err := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "PKM-UNSEL-01",
		OwnerSiteCode: "TH",
		IPID:          env.ip.ID,
		SKUType:       catalog.SKUTypeRawCard,
		DisplayName:   "Unselected Source Card",
		FrontImageURL: uploadImg("unsel"),
	})
	if err != nil {
		t.Fatalf("CreateSKU unsel: %v", err)
	}
	_, _ = env.catSvc.ApproveSitePrice(ctx, env.op, skuUnselected.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    150_000,
		ApprovedFMVMicroUSD: 42_000_000,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-p-unsel")
	_, _ = env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:              warehouse.IntakeModeSpot,
		SKUID:             skuUnselected.ID,
		BinID:             env.bin.ID,
		IntakeRef:         "S-UNSEL",
		IdempotencyKey:    "idem-unsel-1",
		Qty:               10,
		AllocateToPoolQty: 10,
		CostCurrency:      "THB",
		UnitCostMinor:     50_000,
	}, "", "req-s-unsel")

	// 3. Low stock SKU (spot avail = 5 <= 5 hard stop)
	skuLowStock, err := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "PKM-LOW-01",
		OwnerSiteCode: "TH",
		IPID:          env.ip.ID,
		SKUType:       catalog.SKUTypeRawCard,
		DisplayName:   "Low Stock Card",
		FrontImageURL: uploadImg("low"),
	})
	if err != nil {
		t.Fatalf("CreateSKU low: %v", err)
	}
	_, _ = env.catSvc.ApproveSitePrice(ctx, env.op, skuLowStock.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    140_000,
		ApprovedFMVMicroUSD: 40_000_000,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-p-low")
	_, _ = env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:              warehouse.IntakeModeSpot,
		SKUID:             skuLowStock.ID,
		BinID:             env.bin.ID,
		IntakeRef:         "S-LOW",
		IdempotencyKey:    "idem-low-1",
		Qty:               5,
		AllocateToPoolQty: 5,
		CostCurrency:      "THB",
		UnitCostMinor:     50_000,
	}, "", "req-s-low")
	_, _ = env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:          skuLowStock.ID,
		SelectedSource: warehouse.SupplySourceInVault,
	}, "req-sel-low")

	// 4. Singleton preorder quota SKU (qty=1)
	skuQuotaSingle, err := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "PKM-QSINGLE-01",
		OwnerSiteCode: "TH",
		IPID:          env.ip.ID,
		SKUType:       catalog.SKUTypeRawCard,
		DisplayName:   "Quota Singleton Card",
		FrontImageURL: uploadImg("qsingle"),
	})
	if err != nil {
		t.Fatalf("CreateSKU qsingle: %v", err)
	}
	_, _ = env.catSvc.ApproveSitePrice(ctx, env.op, skuQuotaSingle.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    130_000,
		ApprovedFMVMicroUSD: 37_000_000,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-p-qsingle")
	qRec, _ := env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:           warehouse.IntakeModePreorderQuota,
		SKUID:          skuQuotaSingle.ID,
		IntakeRef:      "Q-SINGLE",
		IdempotencyKey: "idem-qsingle-1",
		Qty:            1,
		BudgetCurrency: "THB",
		MaxBudgetMinor: 130_000,
	}, "", "req-q-single")
	_, _ = env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:               skuQuotaSingle.ID,
		SelectedSource:      warehouse.SupplySourcePreorderQuota,
		ActiveQuotaRevision: qRec.Quota.SupplyRevision,
	}, "req-sel-qsingle")

	// 5. Cross-IP SKU (OP) that must NEVER enter a PKM pack
	tr := true
	opIP, err := env.catSvc.CreateIP(ctx, env.op, catalog.UpsertIPRequest{IPCode: "OP", NameEN: "One Piece", IsActive: &tr})
	if err != nil {
		t.Fatalf("CreateIP OP: %v", err)
	}
	skuOP, err := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
		SKUCode:       "OP-LUFFY-01",
		OwnerSiteCode: "TH",
		IPID:          opIP.ID,
		SKUType:       catalog.SKUTypeRawCard,
		DisplayName:   "Luffy Gear 5",
		FrontImageURL: uploadImg("op"),
	})
	if err != nil {
		t.Fatalf("CreateSKU OP: %v", err)
	}
	_, _ = env.catSvc.ApproveSitePrice(ctx, env.op, skuOP.ID, catalog.ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    600_000,
		ApprovedFMVMicroUSD: 170_000_000,
		ValidUntilUTC:       env.now.Add(48 * time.Hour).Format(time.RFC3339),
	}, "req-p-op")
	_, _ = env.whSvc.RecordIntake(ctx, env.op, env.wh.ID, warehouse.RecordIntakeRequest{
		Mode:              warehouse.IntakeModeSpot,
		SKUID:             skuOP.ID,
		BinID:             env.bin.ID,
		IntakeRef:         "S-OP",
		IdempotencyKey:    "idem-op-1",
		Qty:               10,
		AllocateToPoolQty: 10,
		CostCurrency:      "THB",
		UnitCostMinor:     200_000,
	}, "", "req-s-op")
	_, _ = env.whSvc.SelectSupplySource(ctx, env.op, env.wh.ID, warehouse.SelectSupplySourceRequest{
		SKUID:          skuOP.ID,
		SelectedSource: warehouse.SupplySourceInVault,
	}, "req-sel-op")

	// 6. Create a second site SG & unmapped warehouse to verify cross-site/warehouse isolation
	_, err = env.siteSvc.CreateSite(ctx, env.op, siteconfig.UpsertSiteRequest{
		SiteCode:        "SG",
		SiteNameI18n:    json.RawMessage(`{"en":"Singapore"}`),
		Currency:        "SGD",
		DisplaySymbol:   "S$",
		DisplayDecimals: 2,
		IANATimezone:    "Asia/Singapore",
		Languages:       []string{"en"},
		DefaultLanguage: "en",
		SettlementMode:  siteconfig.SettlementLocalCurrency,
		IsEnabled:       true,
	}, "req-sg")
	if err != nil {
		t.Fatalf("CreateSite SG: %v", err)
	}
	whSG, err := env.whSvc.CreateWarehouse(ctx, env.op, warehouse.CreateWarehouseRequest{
		WarehouseCode: "SG-WH-01",
		WarehouseName: "SG Vault",
		CountryCode:   "SG",
		IANATimezone:  "Asia/Singapore",
		SiteCode:      "SG",
	}, "req-wh-sg")
	if err != nil {
		t.Fatalf("CreateWarehouse SG: %v", err)
	}

	// Create an empty DRAFT PKM pack (no items yet)
	pack, err := env.packSvc.CreatePack(ctx, env.op, UpsertPackRequest{
		PackCode:             "PKM-AF-TEST",
		OwnerSiteCode:        "TH",
		IPID:                 env.ip.ID,
		PackMode:             PackModeVending,
		DisplayName:          "Autofill Test Pack",
		UnboxContainerType:   ContainerFoilPouch,
		TemplateCode:         "lux-gold-01",
		BasePriceMicroUSD:    28_571_428,
		TargetMarginPermille: 55,
		DraftPool: DraftPoolConfig{
			WeightMode: WeightModeInverseValue,
			Tiers: []DraftTier{
				{TierCode: "CHASE", Label: "Chase", SortOrder: 1, TargetWeight: 1_000_000},
				{TierCode: "EPIC", Label: "Epic", SortOrder: 2, TargetWeight: 5_000_000},
				{TierCode: "RARE", Label: "Rare", SortOrder: 3, TargetWeight: 14_000_000},
				{TierCode: "BASE", Label: "Base", SortOrder: 4, TargetWeight: 80_000_000},
			},
			Items: []DraftPoolItem{},
		},
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFixedLocal, LocalPriceMinor: 100_000, SortOrder: 10},
		},
	}, "req-pack-af")
	if err != nil {
		t.Fatalf("CreatePack: %v", err)
	}
	revBefore := pack.Revision
	statusBefore := pack.Status
	versBefore, _ := env.packSvc.ListPoolVersions(ctx, env.op, pack.ID)

	// Guard: warehouse not mapped to TH must be rejected
	_, err = env.packSvc.AutofillDraft(ctx, env.op, pack.ID, AutofillDraftRequest{
		SiteCode:    "TH",
		WarehouseID: whSG.ID,
		FormFilter:  AutofillFormAll,
		Mode:        AutofillModeReplace,
		TierRules: []AutofillTierRule{
			{TierCode: "BASE", FMVMinMinor: 1, MaxCount: 5},
		},
	})
	if !errors.Is(err, ErrSupplyNotReady) {
		t.Fatalf("expected ErrSupplyNotReady for unmapped SG warehouse, got %v", err)
	}

	// Guard: unauthorized non-super operator for TH cannot call AutofillDraft
	sgOp := adminauth.Operator{ID: idgen.ID(202), Username: "sg_ops", IsSuperAdmin: false, AllowedSites: []string{"SG"}}
	_, err = env.packSvc.AutofillDraft(ctx, sgOp, pack.ID, AutofillDraftRequest{
		SiteCode:    "TH",
		WarehouseID: env.wh.ID,
		TierRules:   []AutofillTierRule{{TierCode: "BASE", FMVMinMinor: 1, MaxCount: 5}},
	})
	if !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden for SG operator on TH pack, got %v", err)
	}

	// Overlapping FMV rules + an impossible MEGA tier (0 hits -> must warn, never silent fold):
	// Eligible TH PKM SKUs in env:
	// - skuChase: 500,000 minor (RAW)
	// - skuGraded: 350,000 minor (GRADED)
	// - skuRare: 120,000 minor (RAW)
	// - skuBase: 50,000 minor (RAW)
	res, err := env.packSvc.AutofillDraft(ctx, env.op, pack.ID, AutofillDraftRequest{
		SiteCode:    "TH",
		WarehouseID: env.wh.ID,
		FormFilter:  AutofillFormAll,
		Mode:        AutofillModeReplace,
		TierRules: []AutofillTierRule{
			{TierCode: "MEGA", FMVMinMinor: 9_000_000, MaxCount: 2},                                // 0 hits -> explicit empty warning
			{TierCode: "CHASE", FMVMinMinor: 300_000, FMVMaxMinor: u64Ptr(600_000), MaxCount: 2},  // overlaps with EPIC (300k..400k) -> takes skuChase(500k), skuGraded(350k)
			{TierCode: "EPIC", FMVMinMinor: 100_000, FMVMaxMinor: u64Ptr(400_000), MaxCount: 5},   // must NOT duplicate skuGraded -> takes only skuRare(120k)
			{TierCode: "BASE", FMVMinMinor: 1, FMVMaxMinor: u64Ptr(99_999), MaxCount: 5},          // takes skuBase(50k)
		},
	})
	if err != nil {
		t.Fatalf("AutofillDraft: %v", err)
	}

	// Verify 1: Zero DB write side-effects (read-only guarantee)
	packAfter, err := env.packSvc.GetPack(ctx, env.op, pack.ID)
	if err != nil {
		t.Fatalf("GetPack after autofill: %v", err)
	}
	versAfter, _ := env.packSvc.ListPoolVersions(ctx, env.op, pack.ID)
	if packAfter.Revision != revBefore || packAfter.Status != statusBefore || len(versAfter) != len(versBefore) {
		t.Fatalf("autofill mutated pack state! rev %d->%d status %s->%s vers %d->%d",
			revBefore, packAfter.Revision, statusBefore, packAfter.Status, len(versBefore), len(versAfter))
	}
	for _, l := range packAfter.Listings {
		if l.IsPublished {
			t.Fatalf("autofill unexpectedly published listing %s", l.SiteCode)
		}
	}

	// Verify 2: Exact overlap deduplication & cross-IP exclusion
	seen := make(map[idgen.ID]string)
	for _, it := range res.Items {
		if it.SKUID == skuOP.ID {
			t.Fatalf("cross-IP OP SKU leaked into PKM autofill")
		}
		if prevTier, dup := seen[it.SKUID]; dup {
			t.Fatalf("SKU %s duplicated in both %s and %s", it.SKUID, prevTier, it.TierCode)
		}
		seen[it.SKUID] = it.TierCode
	}
	if res.TierCounts["MEGA"] != 0 || res.TierCounts["CHASE"] != 2 || res.TierCounts["EPIC"] != 1 || res.TierCounts["BASE"] != 1 {
		t.Fatalf("unexpected tier counts: %+v", res.TierCounts)
	}
	if seen[env.skuChase.ID] != "CHASE" || seen[skuGraded.ID] != "CHASE" || seen[env.skuRare.ID] != "EPIC" || seen[env.skuBase.ID] != "BASE" {
		t.Fatalf("unexpected tier assignments: %+v", seen)
	}

	// Verify 3: Explicit empty-tier warning emitted for MEGA
	foundMegaWarn := false
	for _, w := range res.TierWarnings {
		if strings.Contains(w, "MEGA") && strings.Contains(w, "0") {
			foundMegaWarn = true
			break
		}
	}
	if !foundMegaWarn {
		t.Fatalf("expected explicit empty-tier warning for MEGA, got %v", res.TierWarnings)
	}

	// Verify 4: Excluded stats accounted for every ineligible SKU
	if res.ExcludedStats.MissingImage < 1 || res.ExcludedStats.PriceExpired < 1 ||
		res.ExcludedStats.UnselectedSource < 1 || res.ExcludedStats.LowStockOrSingleton < 2 {
		t.Fatalf("expected all excluded categories populated, got %+v", res.ExcludedStats)
	}

	// Verify 5: Form filter GRADED returns ONLY skuGraded
	gradedRes, err := env.packSvc.AutofillDraft(ctx, env.op, pack.ID, AutofillDraftRequest{
		SiteCode:    "TH",
		WarehouseID: env.wh.ID,
		FormFilter:  AutofillFormGraded,
		Mode:        AutofillModeReplace,
		TierRules:   []AutofillTierRule{{TierCode: "CHASE", FMVMinMinor: 1, MaxCount: 10}},
	})
	if err != nil {
		t.Fatalf("AutofillDraft GRADED: %v", err)
	}
	if len(gradedRes.Items) != 1 || gradedRes.Items[0].SKUID != skuGraded.ID {
		t.Fatalf("expected only graded SKU, got %+v", gradedRes.Items)
	}

	// Verify 6: HTTP endpoint works cleanly with JSON decode
	h := NewHTTPHandler(env.packSvc, "TH")
	bodyBytes, _ := json.Marshal(AutofillDraftRequest{
		SiteCode:    "TH",
		WarehouseID: env.wh.ID,
		FormFilter:  AutofillFormRaw,
		Mode:        AutofillModeMerge,
		TierRules:   []AutofillTierRule{{TierCode: "BASE", FMVMinMinor: 1, MaxCount: 10}},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/packs/"+pack.ID.String()+"/autofill-draft", bytes.NewReader(bodyBytes))
	req.SetPathValue("pack_id", pack.ID.String())
	req = req.WithContext(adminauth.WithAuthContext(req.Context(), adminauth.AuthContext{Operator: env.op}))
	rec := httptest.NewRecorder()
	h.handleAutofillDraft(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("HTTP autofill expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), skuGraded.SKUCode) {
		t.Fatalf("RAW filter HTTP response unexpectedly included GRADED SKU")
	}
}

func TestS2_6_SuggestedPrice_PureBigInt_ClosedLoop_Decimals0And2_AndFXMode(t *testing.T) {
	env := setupPackMemoryEnv(t)
	ctx := context.Background()

	// Update TH PACK_MARGIN to include a non-zero fixed deposit fee (5.00 THB = 500 minor) + 3.0% fee + 2.4% rebate
	_, err := env.siteSvc.PublishPolicy(ctx, env.op, "TH", siteconfig.PurposePackMargin, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 1,
		ConfigJSON: json.RawMessage(`{
			"max_deposit_fee_permille": 30,
			"max_deposit_fee_fixed_minor": 500,
			"rebate_envelope_permille": 24,
			"min_target_margin_permille": 55,
			"cashout_rate_permille": 900,
			"sellback_rate_permille": 930
		}`),
	}, "req-pol-fixed")
	if err != nil {
		t.Fatalf("PublishPolicy TH fixed fee: %v", err)
	}

	// Create 0-decimal currency site (ID / IDR, display_decimals=0, 1 USD = 16,000 IDR with spread buy=15900, sell=16100)
	_, err = env.siteSvc.CreateSite(ctx, env.op, siteconfig.UpsertSiteRequest{
		SiteCode:        "ID",
		SiteNameI18n:    json.RawMessage(`{"en":"Indonesia"}`),
		Currency:        "IDR",
		DisplaySymbol:   "Rp",
		DisplayDecimals: 0,
		IANATimezone:    "Asia/Jakarta",
		Languages:       []string{"id", "en"},
		DefaultLanguage: "id",
		SettlementMode:  siteconfig.SettlementLocalCurrency,
		IsEnabled:       true,
	}, "req-site-id")
	if err != nil {
		t.Fatalf("CreateSite ID: %v", err)
	}
	_, err = env.siteSvc.PublishPolicy(ctx, env.op, "ID", siteconfig.PurposePackMargin, siteconfig.PublishPolicyRequest{
		ExpectedVersion: 0,
		ConfigJSON: json.RawMessage(`{
			"max_deposit_fee_permille": 35,
			"max_deposit_fee_fixed_minor": 2500,
			"rebate_envelope_permille": 24,
			"min_target_margin_permille": 55,
			"cashout_rate_permille": 900,
			"sellback_rate_permille": 930
		}`),
	}, "req-pol-id")
	if err != nil {
		t.Fatalf("PublishPolicy ID: %v", err)
	}
	_, err = env.fxSvc.PublishRate(ctx, env.op, "ID", fxrates.PublishRateRequest{
		ExpectedVersion: 0,
		BuyRateMicro:    15_900_000_000,
		SellRateMicro:   16_100_000_000,
	}, "req-fx-id")
	if err != nil {
		t.Fatalf("PublishRate ID: %v", err)
	}
	whID, err := env.whSvc.CreateWarehouse(ctx, env.op, warehouse.CreateWarehouseRequest{
		WarehouseCode: "ID-WH-01",
		WarehouseName: "Jakarta Vault",
		CountryCode:   "ID",
		IANATimezone:  "Asia/Jakarta",
		SiteCode:      "ID",
	}, "req-wh-id")
	if err != nil {
		t.Fatalf("CreateWarehouse ID: %v", err)
	}
	binID, err := env.whSvc.CreateBin(ctx, env.op, whID.ID, warehouse.CreateBinRequest{BinCode: "ID-A-01", ZoneLabel: "VAULT"}, "req-bin-id")
	if err != nil {
		t.Fatalf("CreateBin ID: %v", err)
	}

	draft := DraftPoolConfig{
		WeightMode: WeightModeInverseValue,
		Tiers: []DraftTier{
			{TierCode: "CHASE", Label: "Chase", SortOrder: 1, TargetWeight: 1_000_000},
			{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 15_000_000},
			{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 84_000_000},
		},
		Items: []DraftPoolItem{
			{SKUID: env.skuChase.ID, WarehouseID: env.wh.ID, TierCode: "CHASE"},
			{SKUID: env.skuRare.ID, WarehouseID: env.wh.ID, TierCode: "RARE"},
			{SKUID: env.skuBase.ID, WarehouseID: env.wh.ID, TierCode: "BASE"},
		},
	}

	// Case A: TH (2 decimals + fixed deposit fee 500 minor) underpriced at 400.00 THB (40,000 minor) with target 16.0% (160 permille)
	packTH, err := env.packSvc.CreatePack(ctx, env.op, UpsertPackRequest{
		PackCode:             "TH-SUG-PRICE",
		OwnerSiteCode:        "TH",
		IPID:                 env.ip.ID,
		PackMode:             PackModeVending,
		DisplayName:          "TH Suggested Price Test",
		UnboxContainerType:   ContainerFoilPouch,
		TemplateCode:         "lux-gold-01",
		BasePriceMicroUSD:    11_428_571,
		TargetMarginPermille: 160,
		DraftPool:            draft,
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFixedLocal, LocalPriceMinor: 40_000, SortOrder: 10},
		},
	}, "req-pack-sug-th")
	if err != nil {
		t.Fatalf("CreatePack TH: %v", err)
	}

	preFail, err := env.packSvc.PreviewCompile(ctx, env.op, packTH.ID, PreviewCompileRequest{
		TargetMarginPermille: u16Ptr(160),
	})
	if err != nil {
		t.Fatalf("PreviewCompile underpriced: %v", err)
	}
	if preFail.Eligible {
		t.Fatalf("expected underpriced pack to fail eligibility")
	}
	if len(preFail.SiteProofs) != 1 || preFail.SiteProofs[0].SuggestedPriceMinor <= 40_000 {
		t.Fatalf("expected suggested_price_minor > 40000 even when margin fails, got %+v", preFail.SiteProofs)
	}
	sugMinor := uint64(preFail.SiteProofs[0].SuggestedPriceMinor)

	// Plug suggested_price_minor back into PreviewCompile -> MUST pass 100% with >= 160 permille!
	prePass, err := env.packSvc.PreviewCompile(ctx, env.op, packTH.ID, PreviewCompileRequest{
		TargetMarginPermille: u16Ptr(160),
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFixedLocal, LocalPriceMinor: sugMinor, SortOrder: 10},
		},
	})
	if err != nil {
		t.Fatalf("PreviewCompile with suggested price: %v", err)
	}
	if !prePass.Eligible {
		t.Fatalf("expected suggested price %d to PASS CompilePoolVersion, got blocks: %v", sugMinor, prePass.BlockReasons)
	}
	if prePass.SiteProofs[0].ActualNetMarginPermille < 160 || prePass.SiteProofs[0].ActualNetMarginUSDPermille < 160 {
		t.Fatalf("expected both local & USD net margin >= 160, got local=%d usd=%d",
			prePass.SiteProofs[0].ActualNetMarginPermille, prePass.SiteProofs[0].ActualNetMarginUSDPermille)
	}

	// Case B: FX_FROM_USD mode on TH -> plugging SuggestedPriceMicroUSD as BasePriceMicroUSD MUST pass!
	preFXFail, err := env.packSvc.PreviewCompile(ctx, env.op, packTH.ID, PreviewCompileRequest{
		TargetMarginPermille: u16Ptr(120),
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFXFromUSD, LocalPriceMinor: 40_000, SortOrder: 10},
		},
	})
	if err != nil {
		t.Fatalf("PreviewCompile FX_FROM_USD fail: %v", err)
	}
	if preFXFail.Eligible || len(preFXFail.SiteProofs) != 1 || preFXFail.SiteProofs[0].SuggestedPriceMicroUSD <= 0 {
		t.Fatalf("expected FX_FROM_USD underpriced pack to return SuggestedPriceMicroUSD, got %+v", preFXFail)
	}
	sugUSD := uint64(preFXFail.SiteProofs[0].SuggestedPriceMicroUSD)
	preFXPass, err := env.packSvc.PreviewCompile(ctx, env.op, packTH.ID, PreviewCompileRequest{
		BasePriceMicroUSD:    &sugUSD,
		TargetMarginPermille: u16Ptr(120),
		Listings: []SiteListingInput{
			{SiteCode: "TH", PricingMode: PricingModeFXFromUSD, LocalPriceMinor: uint64(preFXFail.SiteProofs[0].SuggestedPriceMinor), SortOrder: 10},
		},
	})
	if err != nil {
		t.Fatalf("PreviewCompile FX_FROM_USD pass: %v", err)
	}
	if !preFXPass.Eligible {
		t.Fatalf("expected FX_FROM_USD suggested micro_usd %d to PASS, blocks: %v", sugUSD, preFXPass.BlockReasons)
	}

	// Case C: 0-decimal currency (IDR) with FX spread + fixed deposit fee 2500 IDR
	mkIDSKU := func(code string, fmvIDR, fmvUSD uint64) catalog.SKU {
		m, _ := env.catSvc.UploadMedia(ctx, env.op, "ID", "SKU_FRONT", code+".png", tinyPNG, true)
		sk, err := env.catSvc.CreateSKU(ctx, env.op, catalog.UpsertSKURequest{
			SKUCode: code, OwnerSiteCode: "ID", IPID: env.ip.ID, SKUType: catalog.SKUTypeRawCard,
			DisplayName: code, FrontImageURL: m.StorageKey,
		})
		if err != nil {
			t.Fatalf("CreateSKU ID %s: %v", code, err)
		}
		_, err = env.catSvc.ApproveSitePrice(ctx, env.op, sk.ID, catalog.ApprovePriceRequest{
			SiteCode: "ID", ApprovedFMVMinor: fmvIDR, ApprovedFMVMicroUSD: fmvUSD,
			ValidUntilUTC: env.now.Add(48 * time.Hour).Format(time.RFC3339),
		}, "req-p-"+code)
		if err != nil {
			t.Fatalf("ApproveSitePrice ID %s: %v", code, err)
		}
		_, _ = env.whSvc.RecordIntake(ctx, env.op, whID.ID, warehouse.RecordIntakeRequest{
			Mode: warehouse.IntakeModeSpot, SKUID: sk.ID, BinID: binID.ID, IntakeRef: "S-" + code,
			IdempotencyKey: "idem-" + code, Qty: 10, AllocateToPoolQty: 10, CostCurrency: "IDR", UnitCostMinor: fmvIDR / 2,
		}, "", "req-s-"+code)
		_, _ = env.whSvc.SelectSupplySource(ctx, env.op, whID.ID, warehouse.SelectSupplySourceRequest{
			SKUID: sk.ID, SelectedSource: warehouse.SupplySourceInVault,
		}, "req-sel-"+code)
		return sk
	}
	idChase := mkIDSKU("ID-CHASE", 2_000_000, 125_000_000)
	idRare := mkIDSKU("ID-RARE", 400_000, 25_000_000)
	idBase := mkIDSKU("ID-BASE", 100_000, 6_250_000)

	packID, err := env.packSvc.CreatePack(ctx, env.op, UpsertPackRequest{
		PackCode: "ID-SUG-PRICE", OwnerSiteCode: "ID", IPID: env.ip.ID, PackMode: PackModeVending,
		DisplayName: "ID 0-Decimal Pack", UnboxContainerType: ContainerFoilPouch, TemplateCode: "lux-gold-01",
		BasePriceMicroUSD: 10_000_000, TargetMarginPermille: 80,
		DraftPool: DraftPoolConfig{
			WeightMode: WeightModeInverseValue,
			Tiers: []DraftTier{
				{TierCode: "CHASE", Label: "Chase", SortOrder: 1, TargetWeight: 1_000_000},
				{TierCode: "RARE", Label: "Rare", SortOrder: 2, TargetWeight: 15_000_000},
				{TierCode: "BASE", Label: "Base", SortOrder: 3, TargetWeight: 84_000_000},
			},
			Items: []DraftPoolItem{
				{SKUID: idChase.ID, WarehouseID: whID.ID, TierCode: "CHASE"},
				{SKUID: idRare.ID, WarehouseID: whID.ID, TierCode: "RARE"},
				{SKUID: idBase.ID, WarehouseID: whID.ID, TierCode: "BASE"},
			},
		},
		Listings: []SiteListingInput{{SiteCode: "ID", PricingMode: PricingModeFixedLocal, LocalPriceMinor: 50_000, SortOrder: 10}},
	}, "req-pack-id")
	if err != nil {
		t.Fatalf("CreatePack ID: %v", err)
	}
	preIDFail, err := env.packSvc.PreviewCompile(ctx, env.op, packID.ID, PreviewCompileRequest{
		TargetMarginPermille: u16Ptr(80),
	})
	if err != nil {
		t.Fatalf("PreviewCompile ID fail: %v", err)
	}
	if preIDFail.Eligible || len(preIDFail.SiteProofs) != 1 || preIDFail.SiteProofs[0].SuggestedPriceMinor <= 50_000 {
		t.Fatalf("expected ID underpriced pack to return SuggestedPriceMinor > 50000, got %+v", preIDFail)
	}
	sugIDR := uint64(preIDFail.SiteProofs[0].SuggestedPriceMinor)
	preIDPass, err := env.packSvc.PreviewCompile(ctx, env.op, packID.ID, PreviewCompileRequest{
		TargetMarginPermille: u16Ptr(80),
		Listings:             []SiteListingInput{{SiteCode: "ID", PricingMode: PricingModeFixedLocal, LocalPriceMinor: sugIDR, SortOrder: 10}},
	})
	if err != nil {
		t.Fatalf("PreviewCompile ID pass: %v", err)
	}
	if !preIDPass.Eligible {
		t.Fatalf("expected ID suggested price %d IDR to PASS, blocks: %v", sugIDR, preIDPass.BlockReasons)
	}
	if preIDPass.SiteProofs[0].ActualNetMarginPermille < 80 || preIDPass.SiteProofs[0].ActualNetMarginUSDPermille < 80 {
		t.Fatalf("expected ID local & USD margin >= 80, got local=%d usd=%d",
			preIDPass.SiteProofs[0].ActualNetMarginPermille, preIDPass.SiteProofs[0].ActualNetMarginUSDPermille)
	}

	// Case D: Infeasible margin target (960 permille + 30 fee + 24 rebate = 1014 >= 1000) returns 0 + warning
	preInfeas, err := env.packSvc.PreviewCompile(ctx, env.op, packTH.ID, PreviewCompileRequest{
		TargetMarginPermille: u16Ptr(960),
	})
	if err != nil {
		t.Fatalf("PreviewCompile infeasible: %v", err)
	}
	if preInfeas.Eligible || len(preInfeas.SiteProofs) != 1 {
		t.Fatalf("expected infeasible preview to be blocked with proof diagnostic, got %+v", preInfeas)
	}
	if preInfeas.SiteProofs[0].SuggestedPriceMinor != 0 || preInfeas.SiteProofs[0].SuggestedPriceWarning == "" {
		t.Fatalf("expected SuggestedPriceMinor=0 and warning for infeasible margin, got %+v", preInfeas.SiteProofs[0])
	}
}

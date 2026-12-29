package catalog

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

func tinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 12))
	img.Set(0, 0, color.RGBA{R: 37, G: 99, B: 235, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func setupCatalogTest(t *testing.T) (*Service, *MemoryRepository, *time.Time, adminauth.Operator) {
	t.Helper()
	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
	gen, err := idgen.NewGenerator(1)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	store, err := mediastore.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("mediastore: %v", err)
	}
	siteRepo := siteconfig.NewMemoryRepository()
	_, _ = siteRepo.CreateSite(context.Background(), siteconfig.Site{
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
	}, "sys:test")
	repo := NewMemoryRepository()
	svc := NewService(repo, store, siteRepo, gen, nil, "https://media.luckplay.test", func() time.Time { return now })
	op := adminauth.Operator{
		ID:           1001,
		Username:     "admin",
		IsSuperAdmin: true,
		AllowedSites: []string{"TH"},
	}
	return svc, repo, &now, op
}

func TestS21AllSKUTypesAndShippingInvariants(t *testing.T) {
	svc, _, _, op := setupCatalogTest(t)
	ctx := context.Background()

	ip, err := svc.CreateIP(ctx, op, UpsertIPRequest{IPCode: "PKM", NameEN: "Pokemon"})
	if err != nil {
		t.Fatalf("CreateIP failed: %v", err)
	}
	if ip.ID == 0 || ip.IPCode != "PKM" {
		t.Fatalf("expected Snowflake ID on IP, got %+v", ip)
	}

	// Box with wrong shipping mode MUST fail
	badSlots := uint8(5)
	if _, err := svc.CreateSKU(ctx, op, UpsertSKURequest{
		SKUCode:             "BOX-BAD",
		OwnerSiteCode:       "TH",
		IPID:                ip.ID,
		SKUType:             SKUTypeSealedBox,
		DisplayName:         "SV4a Box",
		ShippingBillingMode: ShippingSlotBox,
		SlotUnits:           &badSlots,
	}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for box with SLOT_BOX, got %v", err)
	}

	// Non-graded card requesting AUTO_SLAB MUST fail
	if _, err := svc.CreateSKU(ctx, op, UpsertSKURequest{
		SKUCode:        "RAW-BAD-SLAB",
		OwnerSiteCode:  "TH",
		IPID:           ip.ID,
		SKUType:        SKUTypeRawCard,
		DisplayName:    "Raw Pikachu",
		CardRenderMode: RenderModeAutoSlab,
	}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for raw card with AUTO_SLAB, got %v", err)
	}

	psa := "PSA"
	s100 := uint16(100)
	std := "Standard"

	cases := []struct {
		code      string
		typ       SKUType
		render    CardRenderMode
		entity    *string
		score     *uint16
		label     *string
		wantShip  ShippingBillingMode
		wantSlots uint8
	}{
		{"SKU-RAW-1", SKUTypeRawCard, RenderModeDirectPhoto, nil, nil, nil, ShippingSlotBox, 1},
		{"SKU-STD-1", SKUTypeStandardCard, RenderModeDirectPhoto, nil, nil, nil, ShippingSlotBox, 1},
		{"SKU-GRD-AUTO", SKUTypeGradedCard, RenderModeAutoSlab, &psa, &s100, &std, ShippingSlotBox, 5},
		{"SKU-GRD-DIRECT", SKUTypeGradedCard, RenderModeDirectPhoto, &psa, &s100, &std, ShippingSlotBox, 5},
		{"SKU-PACK-1", SKUTypeSealedPack, RenderModeDirectPhoto, nil, nil, nil, ShippingSlotBox, 5},
		{"SKU-BOX-1", SKUTypeSealedBox, RenderModeDirectPhoto, nil, nil, nil, ShippingPerPiece, 0},
		{"SKU-CASE-1", SKUTypeSealedCase, RenderModeDirectPhoto, nil, nil, nil, ShippingPerPiece, 0},
	}

	for _, tc := range cases {
		created, err := svc.CreateSKU(ctx, op, UpsertSKURequest{
			SKUCode:        tc.code,
			OwnerSiteCode:  "TH",
			IPID:           ip.ID,
			SKUType:        tc.typ,
			DisplayName:    tc.code,
			CardRenderMode: tc.render,
			GradeEntity:    tc.entity,
			GradeScore:     tc.score,
			GradeLabel:     tc.label,
			AttributesJSON: json.RawMessage(`{"year":"2024","internal_condition":"NM_MINUS_INTERNAL"}`),
		})
		if err != nil {
			t.Fatalf("CreateSKU(%s) failed: %v", tc.code, err)
		}
		if created.ShippingBillingMode != tc.wantShip || created.SlotUnits != tc.wantSlots {
			t.Fatalf("%s shipping mismatch: got (%s,%d) want (%s,%d)", tc.code, created.ShippingBillingMode, created.SlotUnits, tc.wantShip, tc.wantSlots)
		}
		if created.CardRenderMode != tc.render {
			t.Fatalf("%s render mode mismatch: got %s want %s", tc.code, created.CardRenderMode, tc.render)
		}
		// Missing back image MUST return empty string and public projection MUST strip internal_condition
		pub := ToPublicSKU(created)
		if pub.BackImageURL != "" {
			t.Fatalf("expected empty back_image_url when absent, got %q", pub.BackImageURL)
		}
		if strings.Contains(string(pub.AttributesJSON), "internal_condition") {
			t.Fatalf("public SKU leaked internal_condition: %s", string(pub.AttributesJSON))
		}
	}
}

func TestS21MediaPromotionIsolationAndOrphanGC(t *testing.T) {
	svc, repo, now, op := setupCatalogTest(t)
	ctx := context.Background()

	// 1. Upload two images: one will be bound & promoted, one stays unsubmitted (orphan)
	frontMedia, err := svc.UploadMedia(ctx, op, "TH", "SKU_FRONT", "charizard.png", tinyPNG(t), true)
	if err != nil {
		t.Fatalf("upload front failed: %v", err)
	}
	if frontMedia.Status != MediaStatusPending || !strings.HasPrefix(frontMedia.StorageKey, "tmp/TH/") {
		t.Fatalf("expected PENDING tmp/ media, got %+v", frontMedia)
	}

	orphanMedia, err := svc.UploadMedia(ctx, op, "TH", "SKU_FRONT", "abandoned.png", tinyPNG(t), true)
	if err != nil {
		t.Fatalf("upload orphan failed: %v", err)
	}

	// 2. Before form submit: :9443 admin preview works, :9999 public read MUST return ErrNotFound
	if _, rc, err := svc.OpenAdminMedia(ctx, op, frontMedia.ID); err != nil {
		t.Fatalf("admin preview should allow PENDING: %v", err)
	} else {
		_ = rc.Close()
	}
	if _, _, err := svc.OpenPublicMedia(ctx, frontMedia.StorageKey); !errors.Is(err, ErrNotFound) {
		t.Fatalf("public read MUST reject PENDING tmp/ media, got %v", err)
	}

	// 3. Submit SKU referencing tmp/ key -> promotes to perm/ ACTIVE & stores relative key
	ip, err := svc.CreateIP(ctx, op, UpsertIPRequest{IPCode: "OP", NameEN: "One Piece"})
	if err != nil {
		t.Fatalf("CreateIP: %v", err)
	}
	sku, err := svc.CreateSKU(ctx, op, UpsertSKURequest{
		SKUCode:       "SKU-OP-LUFFY",
		OwnerSiteCode: "TH",
		IPID:          ip.ID,
		SKUType:       SKUTypeRawCard,
		DisplayName:   "Monkey D. Luffy",
		FrontImageURL: frontMedia.StorageKey,
	})
	if err != nil {
		t.Fatalf("CreateSKU with tmp media failed: %v", err)
	}
	if !strings.HasPrefix(sku.FrontImageKey, "perm/TH/") {
		t.Fatalf("expected promoted perm/ key on SKU, got %q", sku.FrontImageKey)
	}
	if sku.FrontImageURL != "https://media.luckplay.test/"+sku.FrontImageKey {
		t.Fatalf("expected R2 base URL resolved, got %q", sku.FrontImageURL)
	}

	// Public read now succeeds on perm/ ACTIVE key
	if _, rc, err := svc.OpenPublicMedia(ctx, sku.FrontImageKey); err != nil {
		t.Fatalf("public read should allow promoted ACTIVE media: %v", err)
	} else {
		_ = rc.Close()
	}

	// 4. Advance clock past 24h and run orphan GC -> orphan deleted from disk + DB; ACTIVE survives!
	*now = now.Add(25 * time.Hour)
	cleaned, err := svc.CleanupExpiredPendingMedia(ctx, 100)
	if err != nil {
		t.Fatalf("CleanupExpiredPendingMedia failed: %v", err)
	}
	if cleaned != 1 {
		t.Fatalf("expected 1 orphan cleaned, got %d", cleaned)
	}
	if _, err := repo.GetMediaByID(ctx, orphanMedia.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected orphan PENDING row hard-deleted, got err=%v", err)
	}
	if activeRow, err := repo.GetMediaByID(ctx, frontMedia.ID); err != nil || activeRow.Status != MediaStatusActive {
		t.Fatalf("ACTIVE media must NEVER be deleted by GC, got %+v err=%v", activeRow, err)
	}
}

func TestS21SitePriceApprovalAndExpiryGate(t *testing.T) {
	svc, _, now, op := setupCatalogTest(t)
	ctx := context.Background()

	ip, _ := svc.CreateIP(ctx, op, UpsertIPRequest{IPCode: "PKM", NameEN: "Pokemon"})
	sku, err := svc.CreateSKU(ctx, op, UpsertSKURequest{
		SKUCode:       "SKU-PRICE-TEST",
		OwnerSiteCode: "TH",
		IPID:          ip.ID,
		SKUType:       SKUTypeRawCard,
		DisplayName:   "Pikachu Promo",
	})
	if err != nil {
		t.Fatalf("CreateSKU: %v", err)
	}
	if sku.EffectivePricingStatus != PricingStatusUnresolved {
		t.Fatalf("unpriced SKU must be UNRESOLVED, got %s", sku.EffectivePricingStatus)
	}

	// Approve TH price valid for 2 hours
	validUTC := now.Add(2 * time.Hour).Format(time.RFC3339)
	price, err := svc.ApproveSitePrice(ctx, op, sku.ID, ApprovePriceRequest{
		SiteCode:            "TH",
		ApprovedFMVMinor:    350000,      // 3,500.00 THB
		ApprovedFMVMicroUSD: 100_000_000, // $100.00
		ValidUntilUTC:       validUTC,
	}, "req-1")
	if err != nil {
		t.Fatalf("ApproveSitePrice: %v", err)
	}
	if price.EffectiveStatus != PricingStatusApproved || price.Currency != "THB" {
		t.Fatalf("expected APPROVED THB price, got %+v", price)
	}

	// ListSKUs shows APPROVED before expiry
	items, _, err := svc.ListSKUs(ctx, op, "TH", SKUFilter{IPCode: "PKM"})
	if err != nil || len(items) != 1 || items[0].EffectivePricingStatus != PricingStatusApproved {
		t.Fatalf("expected APPROVED in ListSKUs, got %+v err=%v", items, err)
	}

	// Advance clock past valid_until -> dynamically flips to UNRESOLVED (blocks pool inclusion!)
	*now = now.Add(3 * time.Hour)
	itemsAfter, _, err := svc.ListSKUs(ctx, op, "TH", SKUFilter{IPCode: "PKM"})
	if err != nil || len(itemsAfter) != 1 || itemsAfter[0].EffectivePricingStatus != PricingStatusUnresolved {
		t.Fatalf("expired price MUST evaluate to UNRESOLVED, got %+v err=%v", itemsAfter, err)
	}
}

type pickerSupply bool

func (ready pickerSupply) LookupSKUSupplyBatch(_ context.Context, _ string, _ idgen.ID, ids []idgen.ID) (map[idgen.ID]SKUSupplySnapshot, error) {
	out := map[idgen.ID]SKUSupplySnapshot{}
	for _, id := range ids {
		if ready {
			out[id] = SKUSupplySnapshot{Ready: true, SelectedSource: "IN_VAULT", AvailableQty: 6}
		}
	}
	return out, nil
}

func TestS25SKUPickerPaginationAndMultiFilters(t *testing.T) {
	svc, _, now, op := setupCatalogTest(t)
	ctx := context.Background()

	pkm, _ := svc.CreateIP(ctx, op, UpsertIPRequest{IPCode: "PKM", NameEN: "Pokemon"})
	opIP, _ := svc.CreateIP(ctx, op, UpsertIPRequest{IPCode: "OP", NameEN: "One Piece"})
	validUTC := now.Add(24 * time.Hour).Format(time.RFC3339)

	// Upload one valid front image so eligibility can be tested
	tinyPNG := []byte{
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
	media, err := svc.UploadMedia(ctx, op, "TH", "SKU_FRONT", "card.png", tinyPNG, true)
	if err != nil {
		t.Fatalf("UploadMedia: %v", err)
	}

	psa := "PSA"
	bgs := "BGS"
	score10 := uint16(100)
	setSV := "SV4a"
	card1 := "215/203"

	// Create 12 PKM SKUs (8 graded PSA, 2 graded BGS, 2 raw) + 2 OP SKUs
	for i := 1; i <= 12; i++ {
		req := UpsertSKURequest{
			SKUCode:       "SKU-PKM-" + string(rune('A'+i-1)),
			OwnerSiteCode: "TH",
			IPID:          pkm.ID,
			DisplayName:   "Charizard Variant " + string(rune('A'+i-1)),
			SetCode:       &setSV,
			CardNo:        &card1,
		}
		if i == 1 {
			req.FrontImageURL = media.StorageKey
		}
		switch {
		case i <= 8:
			req.SKUType = SKUTypeGradedCard
			req.GradeEntity = &psa
			req.GradeScore = &score10
		case i <= 10:
			req.SKUType = SKUTypeGradedCard
			req.GradeEntity = &bgs
			req.GradeScore = &score10
		default:
			req.SKUType = SKUTypeRawCard
		}
		sku, err := svc.CreateSKU(ctx, op, req)
		if err != nil {
			t.Fatalf("CreateSKU %d: %v", i, err)
		}
		_, err = svc.ApproveSitePrice(ctx, op, sku.ID, ApprovePriceRequest{
			SiteCode:            "TH",
			ApprovedFMVMinor:    uint64(i * 10000), // 100..1200 THB
			ApprovedFMVMicroUSD: uint64(i * 3_000_000),
			ValidUntilUTC:       validUTC,
		}, "req-p")
		if err != nil {
			t.Fatalf("ApproveSitePrice %d: %v", i, err)
		}
	}
	// OP SKU must not show when filtering PKM
	if _, err := svc.CreateSKU(ctx, op, UpsertSKURequest{
		SKUCode:       "SKU-OP-LUFFY",
		OwnerSiteCode: "TH",
		IPID:          opIP.ID,
		SKUType:       SKUTypeRawCard,
		DisplayName:   "Monkey D Luffy",
	}); err != nil {
		t.Fatalf("CreateSKU OP: %v", err)
	}

	// Default page_size = 10
	p1, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{IPCode: "PKM"})
	if err != nil || p1.Total != 12 || len(p1.Items) != 10 || p1.Page != 1 || p1.PageSize != 10 {
		t.Fatalf("expected 10/12 on page 1, got total=%d len=%d page=%d ps=%d err=%v", p1.Total, len(p1.Items), p1.Page, p1.PageSize, err)
	}
	// Page 2 returns remaining 2
	p2, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{IPCode: "PKM", Page: 2, PageSize: 10})
	if err != nil || p2.Total != 12 || len(p2.Items) != 2 {
		t.Fatalf("expected 2/12 on page 2, got total=%d len=%d err=%v", p2.Total, len(p2.Items), err)
	}
	// page_size > 50 rejected
	if _, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{IPCode: "PKM", PageSize: 51}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for page_size=51, got %v", err)
	}
	// Combined filter: FMV 50000..100000 + graded + BGS -> items 9, 10 (2 items)
	minFMV, maxFMV := uint64(50000), uint64(100000)
	bgsRes, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{
		IPCode:      "PKM",
		Keyword:     "SV4a",
		FMVMinMinor: &minFMV,
		FMVMaxMinor: &maxFMV,
		IsGraded:    "true",
		GradeEntity: "BGS",
		PageSize:    50,
	})
	if err != nil || bgsRes.Total != 2 || len(bgsRes.Items) != 2 {
		t.Fatalf("expected 2 BGS SKUs in FMV range, got total=%d len=%d err=%v", bgsRes.Total, len(bgsRes.Items), err)
	}
	// Raw filter ignores grade_entity -> items 11, 12 (2 items)
	rawRes, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{
		IPCode:      "PKM",
		IsGraded:    "false",
		GradeEntity: "PSA",
		PageSize:    20,
	})
	if err != nil || rawRes.Total != 2 {
		t.Fatalf("expected 2 raw SKUs when is_graded=false, got total=%d err=%v", rawRes.Total, err)
	}
	// Only the oldest SKU has a photo. It must surface on page one after filtering.
	svc.SetSupplyLookup(pickerSupply(true))
	for _, tc := range []struct {
		mode       string
		total      int64
		page, size int
	}{{"eligible", 1, 1, 1}, {"ineligible", 11, 1, 10}, {"ineligible", 11, 2, 1}, {"all", 12, 2, 2}} {
		res, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{IPCode: "PKM", Eligibility: tc.mode, Page: tc.page})
		if err != nil || res.Total != tc.total || len(res.Items) != tc.size {
			t.Fatalf("filter %+v: got %d/%d err=%v", tc, len(res.Items), res.Total, err)
		}
		for _, item := range res.Items {
			if tc.mode != "all" && *item.GachaEligible != (tc.mode == "eligible") {
				t.Fatalf("unexpected eligibility %s", item.SKUCode)
			}
		}
	}
	svc.SetSupplyLookup(pickerSupply(false))
	if res, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{IPCode: "PKM", Eligibility: "eligible"}); err != nil || res.Total != 0 {
		t.Fatalf("missing supply: %d %v", res.Total, err)
	}
	if _, err := svc.ListSKUsPaged(ctx, op, "TH", 0, SKUPagedFilter{Eligibility: "invalid"}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("bad mode: %v", err)
	}
	// Cross-site isolation: MY operator cannot query TH picker
	myOp := adminauth.Operator{ID: 99, Username: "my_ops", AllowedSites: []string{"MY"}}
	if _, err := svc.ListSKUsPaged(ctx, myOp, "TH", 0, SKUPagedFilter{IPCode: "PKM"}); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden for MY operator querying TH picker, got %v", err)
	}
}

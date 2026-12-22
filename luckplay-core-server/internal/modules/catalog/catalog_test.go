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

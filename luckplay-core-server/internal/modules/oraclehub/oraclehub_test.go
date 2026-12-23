package oraclehub_test

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/oraclehub"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
)

func TestFiveSourceAdjudicationRules(t *testing.T) {
	now := time.Date(2026, 6, 15, 0, 5, 0, 0, time.UTC)
	ts := now.Format(time.RFC3339)

	// 1. EN One Piece Raw: A ($18) cheaper than B ($25) MUST STILL select A!
	opRaw := oraclehub.SKUProfile{ID: 1, IPCode: "OP", SKUType: "RAW_CARD", PrintLang: "EN", PricingMode: "ORACLE_SYNC"}
	res := oraclehub.AdjudicateSKU(opRaw, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourceRenaiss, QuoteCurrency: "USD", RawPriceMinor: 2500, NormalizedMicroUSD: 25_000_000, ConditionGrade: "B", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourceRenaiss, QuoteCurrency: "USD", RawPriceMinor: 1800, NormalizedMicroUSD: 18_000_000, ConditionGrade: "A", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourcePriceCharting, QuoteCurrency: "USD", RawPriceMinor: 3000, NormalizedMicroUSD: 30_000_000, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if !res.Resolved || res.SelectedSource != oraclehub.SourceRenaiss || res.ResolvedMicroUSD != 18_000_000 {
		t.Fatalf("expected Renaiss Raw A ($18) even when cheaper than B, got %+v", res)
	}

	// 1b. EN One Piece Raw cascades to B when A is LOW_MANUAL_ONLY or stale
	resCascade := oraclehub.AdjudicateSKU(opRaw, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourceRenaiss, QuoteCurrency: "USD", RawPriceMinor: 1800, NormalizedMicroUSD: 18_000_000, ConditionGrade: "A", ConfidenceTier: "LOW_MANUAL_ONLY", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourceRenaiss, QuoteCurrency: "USD", RawPriceMinor: 2200, NormalizedMicroUSD: 22_000_000, ConditionGrade: "B", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if !resCascade.Resolved || resCascade.ResolvedMicroUSD != 22_000_000 {
		t.Fatalf("expected Renaiss Raw cascade to B ($22), got %+v", resCascade)
	}

	// 2. EN One Piece Graded: Black label NEVER matches Gold label across ANY source (including PC/Collectr); exact match required
	opBlack := oraclehub.SKUProfile{ID: 2, IPCode: "OP", SKUType: "GRADED_CARD", PrintLang: "EN", GradeEntity: "BGS", GradeScore: 100, GradeLabel: "Black", PricingMode: "ORACLE_SYNC"}
	resBlack := oraclehub.AdjudicateSKU(opBlack, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourceRenaiss, QuoteCurrency: "USD", RawPriceMinor: 50000, NormalizedMicroUSD: 500_000_000, GradeEntity: "BGS", GradeScore: 100, GradeLabel: "Gold", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourcePriceCharting, QuoteCurrency: "USD", RawPriceMinor: 85000, NormalizedMicroUSD: 850_000_000, GradeEntity: "BGS", GradeScore: 100, GradeLabel: "Gold", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourcePriceCharting, QuoteCurrency: "USD", RawPriceMinor: 90000, NormalizedMicroUSD: 900_000_000, GradeEntity: "BGS", GradeScore: 100, GradeLabel: "Black", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourceCollectr, QuoteCurrency: "USD", RawPriceMinor: 95000, NormalizedMicroUSD: 950_000_000, GradeEntity: "BGS", GradeScore: 100, GradeLabel: "Black", ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if !resBlack.Resolved || resBlack.SelectedSource != oraclehub.SourceCollectr || resBlack.ResolvedMicroUSD != 950_000_000 {
		t.Fatalf("Black label must reject Gold across all sources and pick matching Collectr ($950), got %+v", resBlack)
	}
	if resBlack.Observations[1].Status != oraclehub.StatusRejected || resBlack.Observations[1].RejectReason != "GRADE_OR_LABEL_MISMATCH" {
		t.Fatalf("PRICECHARTING Gold must be rejected for BGS Black SKU, got %+v", resBlack.Observations[1])
	}

	// 3. JP Raw: Yuyu-tei out-of-stock falls back to PC/Collectr tie -> PRICECHARTING
	jpRaw := oraclehub.SKUProfile{ID: 3, IPCode: "PKM", SKUType: "RAW_CARD", PrintLang: "JA", PricingMode: "ORACLE_SYNC"}
	resJP := oraclehub.AdjudicateSKU(jpRaw, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourceYuyuTei, QuoteCurrency: "JPY", RawPriceMinor: 3000, NormalizedMicroUSD: 20_000_000, InStock: false, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourceCollectr, QuoteCurrency: "USD", RawPriceMinor: 2500, NormalizedMicroUSD: 25_000_000, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourcePriceCharting, QuoteCurrency: "USD", RawPriceMinor: 2500, NormalizedMicroUSD: 25_000_000, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if !resJP.Resolved || resJP.SelectedSource != oraclehub.SourcePriceCharting {
		t.Fatalf("expected OOS Yuyu-tei fallback tie to select PRICECHARTING, got %+v", resJP)
	}

	// 4. JP Graded: SNKRDUNK listing_count < 2 rejected; >= 2 selects lowest ask
	jpGraded := oraclehub.SKUProfile{ID: 4, IPCode: "PKM", SKUType: "GRADED_CARD", PrintLang: "JA", GradeEntity: "PSA", GradeScore: 100, GradeLabel: "Standard", PricingMode: "ORACLE_SYNC"}
	resSnkr := oraclehub.AdjudicateSKU(jpGraded, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourceSnkrdunk, QuoteCurrency: "JPY", RawPriceMinor: 15000, NormalizedMicroUSD: 100_000_000, GradeEntity: "PSA", GradeScore: 100, GradeLabel: "Standard", ListingCount: 1, InStock: true, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
		{SourceCode: oraclehub.SourceSnkrdunk, QuoteCurrency: "JPY", RawPriceMinor: 18000, NormalizedMicroUSD: 120_000_000, GradeEntity: "PSA", GradeScore: 100, GradeLabel: "Standard", ListingCount: 3, InStock: true, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if !resSnkr.Resolved || resSnkr.SelectedSource != oraclehub.SourceSnkrdunk || resSnkr.ResolvedMicroUSD != 120_000_000 {
		t.Fatalf("expected SNKRDUNK with >=2 listings ($120), got %+v", resSnkr)
	}

	// 5. Sealed Box exempt & Manual lock preserved
	sealed := oraclehub.SKUProfile{ID: 5, IPCode: "PKM", SKUType: "SEALED_BOX", PrintLang: "JA", PricingMode: "ORACLE_SYNC"}
	resSealed := oraclehub.AdjudicateSKU(sealed, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourcePriceCharting, QuoteCurrency: "USD", RawPriceMinor: 8000, NormalizedMicroUSD: 80_000_000, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if resSealed.Resolved || resSealed.Observations[0].Status != oraclehub.StatusIgnoredNonCard {
		t.Fatalf("sealed box must be IGNORED_NON_CARD, got %+v", resSealed)
	}

	manualCard := oraclehub.SKUProfile{ID: 6, IPCode: "PKM", SKUType: "RAW_CARD", PrintLang: "EN", PricingMode: "MANUAL_APPROVED"}
	resMan := oraclehub.AdjudicateSKU(manualCard, []oraclehub.RawQuote{
		{SourceCode: oraclehub.SourcePriceCharting, QuoteCurrency: "USD", RawPriceMinor: 4000, NormalizedMicroUSD: 40_000_000, ConfidenceTier: "HIGH", ObservedAtUTC: ts},
	}, now)
	if !resMan.ManualLocked || resMan.Observations[0].Status != oraclehub.StatusIgnoredManual {
		t.Fatalf("MANUAL_APPROVED SKU must mark IGNORED_MANUAL without overwriting FMV, got %+v", resMan)
	}
}

type fakeHub struct {
	quotes []oraclehub.RawQuote
	failed map[string]string
}

func (f fakeHub) ListSources(_ context.Context) (oraclehub.SourcesOverviewDTO, error) {
	return oraclehub.SourcesOverviewDTO{StreamName: oraclehub.StreamOracleQuotes}, nil
}

func (f fakeHub) FetchBatch(_ context.Context, req oraclehub.FetchBatchRequest) (oraclehub.FetchBatchResponse, error) {
	return oraclehub.FetchBatchResponse{
		BatchNo:       req.BatchNo,
		StreamName:    oraclehub.StreamOracleQuotes,
		Quotes:        f.quotes,
		FailedSources: f.failed,
	}, nil
}

func TestMySQLOracleBatchMappingsAndFaultIsolation(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL oraclehub test")
	}
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		t.Fatalf("NormalizeMySQLUTCDSN: %v", err)
	}
	db, err := sql.Open("mysql", normDSN)
	if err != nil {
		t.Fatalf("sql.Open: %v", err)
	}
	defer func() { _ = db.Close() }()

	ctx := context.Background()
	if _, err := platformdb.ApplyUp(ctx, db, filepath.Join("..", "..", "..", "migrations")); err != nil {
		t.Fatalf("ApplyUp: %v", err)
	}

	now := time.Date(2026, 6, 15, 0, 5, 0, 0, time.UTC)
	gen, _ := idgen.NewGenerator(41)
	clock := func() time.Time { return now }

	// Seed IP + 1 JP Raw Card SKU
	ipID, _ := gen.NextID()
	ipCode := fmt.Sprintf("PKM%d", uint64(ipID)%10000)
	_, err = db.ExecContext(ctx, `
		INSERT INTO cnf_catalog_ips (id, ip_code, name_en, name_i18n, is_active, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'Pokemon', JSON_OBJECT('en','Pokemon'), 1, 0, 'test', 'test', ?, ?)`, uint64(ipID), ipCode, now, now)
	if err != nil {
		t.Fatalf("seed ip: %v", err)
	}
	skuID, _ := gen.NextID()
	skuCode := fmt.Sprintf("ORC-JP-%d", uint64(skuID)%100000)
	pubID := fmt.Sprintf("SKU%010d", uint64(skuID)%10000000000)
	_, err = db.ExecContext(ctx, `
		INSERT INTO bd_skus (
			id, public_id, sku_code, owner_site_code, ip_id, ip_code, sku_type, delivery_mode, print_lang,
			display_name, display_name_i18n, front_image_url, back_image_url, card_render_mode,
			pricing_mode, base_fmv_micro_usd, shipping_billing_mode, slot_units, disabled_for_gacha,
			attributes_json, revision, is_delete, create_by, update_by, created_at, updated_at
		) VALUES (
			?, ?, ?, 'GLOBAL', ?, ?, 'RAW_CARD', 'FIXED', 'JA',
			'Pikachu JP Raw', JSON_OBJECT('en','Pikachu JP Raw'), 'perm/test/f.png', '', 'DIRECT_PHOTO',
			'ORACLE_SYNC', 20000000, 'SLOT_BOX', 1, 0,
			JSON_OBJECT(), 1, 0, 'test', 'test', ?, ?
		)`, uint64(skuID), pubID, skuCode, uint64(ipID), ipCode, now, now)
	if err != nil {
		t.Fatalf("seed sku: %v", err)
	}

	authRepo := adminauth.NewMySQLRepository(db)
	adminSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{Clock: clock})
	skuStr := strconv.FormatUint(uint64(skuID), 10)
	hub := fakeHub{
		quotes: []oraclehub.RawQuote{
			{
				SKUID: skuStr, SourceCode: oraclehub.SourceYuyuTei, QuoteCurrency: "JPY",
				RawPriceMinor: 3300, FXRateMicro: 150_000_000, NormalizedMicroUSD: 22_000_000,
				ConditionGrade: "A", InStock: true, ConfidenceTier: "HIGH", ObservedAtUTC: now.Format(time.RFC3339),
			},
		},
		failed: map[string]string{
			oraclehub.SourceSnkrdunk: "upstream 503 isolated",
		},
	}
	svc := oraclehub.NewService(db, gen, adminSvc, hub, false, clock)

	m, err := svc.UpsertMapping(ctx, "adm:test", oraclehub.UpsertMappingInput{
		SKUID:       skuStr,
		SourceCode:  oraclehub.SourceYuyuTei,
		ExternalKey: "sv2a/025",
	})
	if err != nil || m.ExternalKey != "sv2a/025" {
		t.Fatalf("UpsertMapping failed: %+v err=%v", m, err)
	}

	batch, err := svc.RunFetchBatch(ctx, oraclehub.RunBatchInput{
		TriggerSource: "MANUAL",
		SourceScope:   oraclehub.SourceYuyuTei,
		Actor:         "adm:test",
	})
	if err != nil {
		t.Fatalf("RunFetchBatch failed: %v", err)
	}
	if batch.Status != "PARTIAL_FAILED" || batch.ObservedCount != 1 || batch.ResolvedCount != 1 {
		t.Fatalf("expected PARTIAL_FAILED with 1 observed & 1 resolved, got %+v", batch)
	}
	obs, err := svc.ListObservations(ctx, batch.ID, skuStr, oraclehub.SourceYuyuTei, oraclehub.StatusSelected, 10)
	if err != nil || len(obs) != 1 || obs[0].NormalizedMicroUSD != 22_000_000 {
		t.Fatalf("ListObservations mismatch: %+v err=%v", obs, err)
	}
}

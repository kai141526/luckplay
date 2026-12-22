package warehouse

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

type stubPoolChecker struct {
	mu     sync.Mutex
	active map[whSKUKey]bool
}

func (s *stubPoolChecker) set(whID, skuID idgen.ID, v bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.active == nil {
		s.active = make(map[whSKUKey]bool)
	}
	s.active[whSKUKey{whID: whID, skuID: skuID}] = v
}

func (s *stubPoolChecker) HasActivePools(_ context.Context, _ DBTX, whID, skuID idgen.ID) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.active[whSKUKey{whID: whID, skuID: skuID}], nil
}

type testHarness struct {
	svc         *Service
	catalogSvc  *catalog.Service
	authRepo    *adminauth.MemoryRepository
	poolChecker *stubPoolChecker
	superOp     adminauth.Operator
	wh          Warehouse
	bin         WarehouseBin
	emptyBin    WarehouseBin
	gradedSKU   catalog.SKU
	rawSKU      catalog.SKU
	sealedSKU   catalog.SKU
}

func newMemoryHarness(t *testing.T) *testHarness {
	t.Helper()
	ctx := context.Background()
	gen, err := idgen.NewGenerator(2)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	now := func() time.Time { return time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC) }

	authRepo := adminauth.NewMemoryRepository()
	authSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{Clock: now})

	siteRepo := siteconfig.NewMemoryRepository()
	_, _ = siteRepo.CreateSite(ctx, siteconfig.Site{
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

	catRepo := catalog.NewMemoryRepository()
	objStore, err := mediastore.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("mediastore: %v", err)
	}
	catSvc := catalog.NewService(catRepo, objStore, siteRepo, gen, authSvc, "", now)

	superOp := adminauth.Operator{
		ID:           idgen.ID(1001),
		Username:     "root_admin",
		IsSuperAdmin: true,
		AllowedSites: []string{"TH"},
	}

	// Seed IP + media + 3 SKUs (GRADED_CARD, RAW_CARD, SEALED_BOX)
	tr := true
	ip, err := catSvc.CreateIP(ctx, superOp, catalog.UpsertIPRequest{
		IPCode:   "PKM",
		NameEN:   "Pokemon",
		NameI18n: json.RawMessage(`{"en":"Pokemon"}`),
		IsActive: &tr,
	})
	if err != nil {
		t.Fatalf("CreateIP: %v", err)
	}
	pngBytes := []byte{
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
	uploadKey := func() string {
		m, err := catSvc.UploadMedia(ctx, superOp, "TH", "SKU_FRONT", "card.png", pngBytes, true)
		if err != nil {
			t.Fatalf("UploadMedia: %v", err)
		}
		return m.StorageKey
	}

	psa := "PSA"
	sc10 := uint16(100)
	std := "Standard"
	gradedSKU, err := catSvc.CreateSKU(ctx, superOp, catalog.UpsertSKURequest{
		SKUCode:       "PKM-PSA10-CHAR",
		OwnerSiteCode: "TH",
		IPID:          ip.ID,
		SKUType:       catalog.SKUTypeGradedCard,
		PrintLang:     "JP",
		DisplayName:   "Charizard ex PSA 10",
		FrontImageURL: uploadKey(),
		GradeEntity:   &psa,
		GradeScore:    &sc10,
		GradeLabel:    &std,
	})
	if err != nil {
		t.Fatalf("CreateSKU graded: %v", err)
	}

	rawSKU, err := catSvc.CreateSKU(ctx, superOp, catalog.UpsertSKURequest{
		SKUCode:       "PKM-RAW-PIKA",
		OwnerSiteCode: "TH",
		IPID:          ip.ID,
		SKUType:       catalog.SKUTypeRawCard,
		PrintLang:     "JP",
		DisplayName:   "Pikachu AR Raw",
		FrontImageURL: uploadKey(),
	})
	if err != nil {
		t.Fatalf("CreateSKU raw: %v", err)
	}

	sealedSKU, err := catSvc.CreateSKU(ctx, superOp, catalog.UpsertSKURequest{
		SKUCode:       "PKM-BOX-SV2A",
		OwnerSiteCode: "TH",
		IPID:          ip.ID,
		SKUType:       catalog.SKUTypeSealedBox,
		PrintLang:     "JP",
		DisplayName:   "Pokemon 151 Booster Box",
		FrontImageURL: uploadKey(),
	})
	if err != nil {
		t.Fatalf("CreateSKU sealed: %v", err)
	}

	checker := &stubPoolChecker{}
	whRepo := NewMemoryRepository(catRepo)
	whSvc := NewService(whRepo, siteRepo, gen, authSvc, checker, now)

	wh, err := whSvc.CreateWarehouse(ctx, superOp, CreateWarehouseRequest{
		WarehouseCode: "TH-BKK-MAIN",
		WarehouseName: "Bangkok Main Vault",
		CountryCode:   "TH",
		IANATimezone:  "Asia/Bangkok",
		SiteCode:      "TH",
	}, "req-init-wh")
	if err != nil {
		t.Fatalf("CreateWarehouse: %v", err)
	}
	bin, err := whSvc.CreateBin(ctx, superOp, wh.ID, CreateBinRequest{
		BinCode:   "A-01-01",
		ZoneLabel: "VAULT",
	}, "req-init-bin1")
	if err != nil {
		t.Fatalf("CreateBin 1: %v", err)
	}
	emptyBin, err := whSvc.CreateBin(ctx, superOp, wh.ID, CreateBinRequest{
		BinCode:   "B-02-01",
		ZoneLabel: "SEALED",
	}, "req-init-bin2")
	if err != nil {
		t.Fatalf("CreateBin 2: %v", err)
	}

	return &testHarness{
		svc:         whSvc,
		catalogSvc:  catSvc,
		authRepo:    authRepo,
		poolChecker: checker,
		superOp:     superOp,
		wh:          wh,
		bin:         bin,
		emptyBin:    emptyBin,
		gradedSKU:   gradedSKU,
		rawSKU:      rawSKU,
		sealedSKU:   sealedSKU,
	}
}

func TestSpotIntakeDuplicateCertAndCertLookup(t *testing.T) {
	ctx := context.Background()
	h := newMemoryHarness(t)
	prec0 := uint8(0)

	// 1. Missing certs on GRADED_CARD must fail
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.gradedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-G-001",
		IdempotencyKey: "idem-g-missing",
		Qty:            2,
		CostCurrency:   "JPY",
		UnitCostMinor:  45000,
		CostPrecision:  &prec0,
	}, "", "req-1"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for missing certs, got %v", err)
	}

	// 2. Intra-batch duplicate cert must fail
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.gradedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-G-002",
		IdempotencyKey: "idem-g-intradup",
		Qty:            2,
		CertNumbers:    []string{"99001122", "99001122"},
		CostCurrency:   "JPY",
		UnitCostMinor:  45000,
		CostPrecision:  &prec0,
	}, "", "req-2"); !errors.Is(err, ErrDuplicateCert) {
		t.Fatalf("expected ErrDuplicateCert for intra-batch duplicate, got %v", err)
	}

	// 3. Valid 2-unit graded intake succeeds
	rec, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.gradedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-G-003",
		IdempotencyKey: "idem-g-ok",
		Qty:            2,
		CertNumbers:    []string{"99001122", "99001123"},
		CostCurrency:   "JPY",
		UnitCostMinor:  45000,
		CostPrecision:  &prec0,
	}, "", "req-3")
	if err != nil {
		t.Fatalf("valid graded intake failed: %v", err)
	}
	if rec.Replayed || rec.Ledger.PhysicalOnHand != 2 || rec.Ledger.Unallocated != 2 {
		t.Fatalf("unexpected ledger after intake: %+v", rec.Ledger)
	}
	if rec.State.SelectedSource != nil {
		t.Fatalf("intake must NEVER auto-select selected_source, got %v", *rec.State.SelectedSource)
	}

	// 4. Cross-batch duplicate cert strictly rejected, stock unchanged
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.gradedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-G-004",
		IdempotencyKey: "idem-g-dup2",
		Qty:            1,
		CertNumbers:    []string{"99001122"},
		CostCurrency:   "JPY",
		UnitCostMinor:  46000,
		CostPrecision:  &prec0,
	}, "", "req-4"); !errors.Is(err, ErrDuplicateCert) {
		t.Fatalf("expected ErrDuplicateCert on cross-batch duplicate cert, got %v", err)
	}

	// 5. Non-graded SKU must reject cert_numbers
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.rawSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-R-001",
		IdempotencyKey: "idem-r-cert",
		Qty:            1,
		CertNumbers:    []string{"88887777"},
		CostCurrency:   "THB",
		UnitCostMinor:  35000,
	}, "", "req-5"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for cert on raw card, got %v", err)
	}

	// 6. Cert lookup finds exact physical lot; raw cert never appears in audit logs (T0-6)
	lot, err := h.svc.LookupLotByCert(ctx, h.superOp, h.wh.ID, "PSA", "99001123", "req-6")
	if err != nil {
		t.Fatalf("LookupLotByCert failed: %v", err)
	}
	if lot.SKUID != h.gradedSKU.ID || lot.BinCode != "A-01-01" || lot.UnitCostMinor != 45000 || lot.CostCurrency != "JPY" {
		t.Fatalf("unexpected lot from cert lookup: %+v", lot)
	}
	audits := h.authRepo.AuditLogs()
	for _, a := range audits {
		if strings.Contains(string(a.AfterJSON), "99001122") || strings.Contains(string(a.AfterJSON), "99001123") {
			t.Fatalf("T0-6 violation: raw cert_number leaked into sys_audit_logs: %s", string(a.AfterJSON))
		}
	}
}

func TestIdempotentReplaySpotAndQuota(t *testing.T) {
	ctx := context.Background()
	h := newMemoryHarness(t)

	spotReq := RecordIntakeRequest{
		Mode:              IntakeModeSpot,
		SKUID:             h.rawSKU.ID,
		BinID:             h.bin.ID,
		IntakeRef:         "INT-RAW-100",
		IdempotencyKey:    "idem-raw-100",
		Qty:               8,
		AllocateToPoolQty: 6,
		CostCurrency:      "THB",
		UnitCostMinor:     15000,
	}
	r1, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, spotReq, "", "req-1")
	if err != nil {
		t.Fatalf("first spot intake failed: %v", err)
	}
	if r1.Replayed || r1.Ledger.PhysicalOnHand != 8 || r1.Ledger.Unallocated != 2 || r1.Ledger.PoolAllocatedAvailable != 6 {
		t.Fatalf("unexpected first spot ledger: %+v", r1.Ledger)
	}

	// Exact replay must return Replayed=true and NEVER double-add stock
	r2, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, spotReq, "idem-raw-100", "req-2")
	if err != nil {
		t.Fatalf("replay spot intake failed: %v", err)
	}
	if !r2.Replayed || r2.Ledger.PhysicalOnHand != 8 || r2.Ledger.PoolAllocatedAvailable != 6 {
		t.Fatalf("replay double-added stock or failed flag: replayed=%v ledger=%+v", r2.Replayed, r2.Ledger)
	}

	// Same idempotency key with mutated qty must fail with ErrIdempotencyMismatch
	mutated := spotReq
	mutated.Qty = 9
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, mutated, "", "req-3"); !errors.Is(err, ErrIdempotencyMismatch) {
		t.Fatalf("expected ErrIdempotencyMismatch for mutated qty, got %v", err)
	}

	// Same idempotency key with mutated allocate_to_pool_qty must fail with ErrIdempotencyMismatch (P1-2)
	mutAlloc := spotReq
	mutAlloc.AllocateToPoolQty = 2
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, mutAlloc, "", "req-3b"); !errors.Is(err, ErrIdempotencyMismatch) {
		t.Fatalf("expected ErrIdempotencyMismatch for mutated allocate_to_pool_qty, got %v", err)
	}

	// Reusing a SPOT idempotency_key for PREORDER_QUOTA must fail with ErrIdempotencyMismatch (P1-2)
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModePreorderQuota,
		SKUID:          h.rawSKU.ID,
		IntakeRef:      "QTA-CROSS-MODE",
		IdempotencyKey: spotReq.IdempotencyKey,
		Qty:            10,
		BudgetCurrency: "USD",
		MaxBudgetMinor: 1000,
	}, "", "req-3c"); !errors.Is(err, ErrIdempotencyMismatch) {
		t.Fatalf("expected ErrIdempotencyMismatch on cross-mode idempotency key reuse, got %v", err)
	}

	// UnitCostMinor > MaxInt64 must fail with ErrInvalidInput (P2-2)
	overCost := spotReq
	overCost.IntakeRef = "INT-OVERCOST"
	overCost.IdempotencyKey = "idem-overcost"
	overCost.UnitCostMinor = uint64(math.MaxInt64) + 1
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, overCost, "", "req-3d"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for unit_cost_minor > MaxInt64, got %v", err)
	}

	// Same intake_ref with DIFFERENT idempotency key must fail with ErrIntakeRefConflict
	dupRef := spotReq
	dupRef.IdempotencyKey = "idem-raw-100-new"
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, dupRef, "", "req-4"); !errors.Is(err, ErrIntakeRefConflict) {
		t.Fatalf("expected ErrIntakeRefConflict, got %v", err)
	}

	// Quota intake + replay
	prec0 := uint8(0)
	quotaReq := RecordIntakeRequest{
		Mode:            IntakeModePreorderQuota,
		SKUID:           h.rawSKU.ID,
		IntakeRef:       "QTA-RAW-001",
		IdempotencyKey:  "idem-qta-001",
		Qty:             50,
		BudgetCurrency:  "JPY",
		MaxBudgetMinor:  6800,
		BudgetPrecision: &prec0,
	}
	q1, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, quotaReq, "", "req-5")
	if err != nil {
		t.Fatalf("first quota intake failed: %v", err)
	}
	if q1.Replayed || q1.Quota.SupplyRevision != 1 || q1.State.SelectedSource != nil || q1.State.LatestQuotaRevision != 1 {
		t.Fatalf("unexpected quota receipt: %+v", q1)
	}
	q2, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, quotaReq, "", "req-6")
	if err != nil {
		t.Fatalf("replay quota intake failed: %v", err)
	}
	if !q2.Replayed || q2.Quota.SupplyRevision != 1 || q2.State.LatestQuotaRevision != 1 {
		t.Fatalf("quota replay incremented revision: %+v", q2)
	}
}

func TestUnselectedSourceGateAndActivePoolSwitchBlock(t *testing.T) {
	ctx := context.Background()
	h := newMemoryHarness(t)

	// Intake 10 units and allocate all 10 to pool
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:              IntakeModeSpot,
		SKUID:             h.rawSKU.ID,
		BinID:             h.bin.ID,
		IntakeRef:         "INT-GATE-01",
		IdempotencyKey:    "idem-gate-01",
		Qty:               10,
		AllocateToPoolQty: 10,
		CostCurrency:      "THB",
		UnitCostMinor:     10000,
	}, "", "req-1"); err != nil {
		t.Fatalf("spot intake: %v", err)
	}
	// Also create preorder quota rev 1
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModePreorderQuota,
		SKUID:          h.rawSKU.ID,
		IntakeRef:      "QTA-GATE-01",
		IdempotencyKey: "idem-qgate-01",
		Qty:            20,
		BudgetCurrency: "USD",
		MaxBudgetMinor: 1200,
	}, "", "req-2"); err != nil {
		t.Fatalf("quota intake: %v", err)
	}

	// Boundary #3: Unselected SKU with 10 pool-allocated spot units MUST be blocked from pool publishing
	if _, err := h.svc.CheckPoolPublishEligibility(ctx, h.wh.ID, h.rawSKU.ID); !errors.Is(err, ErrSupplySourceNotSelected) {
		t.Fatalf("expected ErrSupplySourceNotSelected before explicit selection, got %v", err)
	}

	// Explicitly select IN_VAULT -> now pool publish eligible
	st, err := h.svc.SelectSupplySource(ctx, h.superOp, h.wh.ID, SelectSupplySourceRequest{
		SKUID:          h.rawSKU.ID,
		SelectedSource: SupplySourceInVault,
	}, "req-3")
	if err != nil {
		t.Fatalf("SelectSupplySource IN_VAULT: %v", err)
	}
	if st.SelectedSource == nil || *st.SelectedSource != SupplySourceInVault {
		t.Fatalf("unexpected selected_source: %+v", st)
	}
	if _, err := h.svc.CheckPoolPublishEligibility(ctx, h.wh.ID, h.rawSKU.ID); err != nil {
		t.Fatalf("expected eligible after IN_VAULT selection, got %v", err)
	}

	// Mark active pools referencing this SKU
	h.poolChecker.set(h.wh.ID, h.rawSKU.ID, true)

	// Switching source while active pool exists MUST fail with ErrActivePoolExists
	if _, err := h.svc.SelectSupplySource(ctx, h.superOp, h.wh.ID, SelectSupplySourceRequest{
		SKUID:               h.rawSKU.ID,
		SelectedSource:      SupplySourcePreorderQuota,
		ActiveQuotaRevision: 1,
	}, "req-4"); !errors.Is(err, ErrActivePoolExists) {
		t.Fatalf("expected ErrActivePoolExists when switching with active pool, got %v", err)
	}

	// Recalling pool stock down to <= 5 (10 - 5 = 5) while active pool exists MUST fail with ErrActivePoolExists
	if _, err := h.svc.AdjustPoolAllocation(ctx, h.superOp, h.wh.ID, AdjustAllocationRequest{
		SKUID:     h.rawSKU.ID,
		Direction: AllocDirectionRecall,
		Qty:       5,
	}, "req-5"); !errors.Is(err, ErrActivePoolExists) {
		t.Fatalf("expected ErrActivePoolExists recalling to <=5 with active pool, got %v", err)
	}

	// Recalling 4 (leaving 6 > 5) is allowed and preserves conservation
	led, err := h.svc.AdjustPoolAllocation(ctx, h.superOp, h.wh.ID, AdjustAllocationRequest{
		SKUID:     h.rawSKU.ID,
		Direction: AllocDirectionRecall,
		Qty:       4,
	}, "req-6")
	if err != nil {
		t.Fatalf("recall 4 failed: %v", err)
	}
	if led.PhysicalOnHand != 10 || led.Unallocated != 4 || led.PoolAllocatedAvailable != 6 || led.ToKernelRow().ValidateConservation() != nil {
		t.Fatalf("broken conservation after recall: %+v", led)
	}

	// Stop active pools -> switching to PREORDER_QUOTA rev 1 now succeeds
	h.poolChecker.set(h.wh.ID, h.rawSKU.ID, false)
	st2, err := h.svc.SelectSupplySource(ctx, h.superOp, h.wh.ID, SelectSupplySourceRequest{
		SKUID:               h.rawSKU.ID,
		SelectedSource:      SupplySourcePreorderQuota,
		ActiveQuotaRevision: 1,
	}, "req-7")
	if err != nil {
		t.Fatalf("SelectSupplySource PREORDER_QUOTA after stopping pools failed: %v", err)
	}
	if st2.SelectedSource == nil || *st2.SelectedSource != SupplySourcePreorderQuota || st2.ActiveQuotaRevision != 1 {
		t.Fatalf("unexpected state after switch: %+v", st2)
	}
}

func TestSealedBoxAntiSplitAndBinDisableGuard(t *testing.T) {
	ctx := context.Background()
	h := newMemoryHarness(t)

	// Intake 5 sealed boxes into bin A-01-01 (whole units, never split into packs)
	rec, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.sealedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-BOX-01",
		IdempotencyKey: "idem-box-01",
		Qty:            5,
		CostCurrency:   "THB",
		UnitCostMinor:  240000,
	}, "", "req-1")
	if err != nil {
		t.Fatalf("sealed box intake failed: %v", err)
	}
	if len(rec.Lots) != 5 || rec.Ledger.PhysicalOnHand != 5 || rec.Ledger.Unallocated != 5 {
		t.Fatalf("expected 5 whole-unit sealed box lots, got lots=%d ledger=%+v", len(rec.Lots), rec.Ledger)
	}
	for _, l := range rec.Lots {
		if l.SKUID != h.sealedSKU.ID || l.CertNumber != nil {
			t.Fatalf("sealed box lot must keep exact sealed SKU and nil cert: %+v", l)
		}
	}

	// Disabling occupied bin A-01-01 MUST fail with ErrBinNotEmpty
	f := false
	if _, err := h.svc.UpdateBin(ctx, h.superOp, h.wh.ID, h.bin.ID, UpdateBinRequest{IsEnabled: &f}, "req-2"); !errors.Is(err, ErrBinNotEmpty) {
		t.Fatalf("expected ErrBinNotEmpty when disabling occupied bin, got %v", err)
	}

	// Disabling empty bin B-02-01 succeeds
	disabled, err := h.svc.UpdateBin(ctx, h.superOp, h.wh.ID, h.emptyBin.ID, UpdateBinRequest{IsEnabled: &f}, "req-3")
	if err != nil || disabled.IsEnabled {
		t.Fatalf("disabling empty bin failed: err=%v bin=%+v", err, disabled)
	}

	// Reusing disabled bin_code B-02-01 MUST be rejected permanently
	if _, err := h.svc.CreateBin(ctx, h.superOp, h.wh.ID, CreateBinRequest{BinCode: "B-02-01"}, "req-4"); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict reusing disabled bin_code, got %v", err)
	}

	// Re-enabling retired bin B-02-01 MUST also be rejected permanently (P2-2)
	tr := true
	if _, err := h.svc.UpdateBin(ctx, h.superOp, h.wh.ID, h.emptyBin.ID, UpdateBinRequest{IsEnabled: &tr}, "req-4b"); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict re-enabling retired bin, got %v", err)
	}

	// Intaking into disabled bin B-02-01 MUST fail with ErrBinDisabled
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.sealedSKU.ID,
		BinID:          h.emptyBin.ID,
		IntakeRef:      "INT-BOX-02",
		IdempotencyKey: "idem-box-02",
		Qty:            1,
		CostCurrency:   "THB",
		UnitCostMinor:  240000,
	}, "", "req-5"); !errors.Is(err, ErrBinDisabled) {
		t.Fatalf("expected ErrBinDisabled intaking into disabled bin, got %v", err)
	}
}

func TestCrossSiteIsolationAndSharedWarehouseSecurity(t *testing.T) {
	ctx := context.Background()
	h := newMemoryHarness(t)

	// Add site MY to siteconfig repository via super admin helper
	myOp := adminauth.Operator{
		ID:           idgen.ID(2002),
		Username:     "my_operator",
		IsSuperAdmin: false,
		AllowedSites: []string{"MY"},
	}

	// P0-1: Non-super-admin MY operator MUST NOT hijack TH's warehouse via MapSiteWarehouse
	if _, err := h.svc.MapSiteWarehouse(ctx, myOp, "MY", MapSiteWarehouseRequest{
		WarehouseID: h.wh.ID,
		IsDefault:   true,
	}, "req-hijack"); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("P0-1 regression: non-super-admin hijacked warehouse via MapSiteWarehouse, got %v", err)
	}

	// Seed a TH-private graded card into the warehouse
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.gradedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-TH-PRIV-01",
		IdempotencyKey: "idem-th-priv-01",
		Qty:            1,
		CertNumbers:    []string{"abc-12345"},
		CostCurrency:   "THB",
		UnitCostMinor:  50000,
	}, "", "req-th-seed"); err != nil {
		t.Fatalf("seed TH graded lot: %v", err)
	}

	// Case-insensitive cert duplicate (ABC-12345 == abc-12345) must be rejected (P2-2)
	if _, err := h.svc.RecordIntake(ctx, h.superOp, h.wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          h.gradedSKU.ID,
		BinID:          h.bin.ID,
		IntakeRef:      "INT-TH-PRIV-02",
		IdempotencyKey: "idem-th-priv-02",
		Qty:            1,
		CertNumbers:    []string{"ABC-12345"},
		CostCurrency:   "THB",
		UnitCostMinor:  50000,
	}, "", "req-th-dup-ci"); !errors.Is(err, ErrDuplicateCert) {
		t.Fatalf("expected case-insensitive ErrDuplicateCert, got %v", err)
	}

	// Now SuperAdmin legitimately shares the warehouse with site MY
	if _, err := h.svc.sites.CreateSite(ctx, siteconfig.Site{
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
	}, "sys:test"); err != nil {
		t.Fatalf("create MY site: %v", err)
	}
	if _, err := h.svc.MapSiteWarehouse(ctx, h.superOp, "MY", MapSiteWarehouseRequest{
		WarehouseID: h.wh.ID,
		IsDefault:   true,
	}, "req-share-my"); err != nil {
		t.Fatalf("SuperAdmin share warehouse with MY: %v", err)
	}

	// P0-2: MY operator in shared warehouse MUST NOT see TH-private SKU inventory
	mySummaries, err := h.svc.ListInventorySummaries(ctx, myOp, h.wh.ID, nil)
	if err != nil {
		t.Fatalf("MY ListInventorySummaries: %v", err)
	}
	if len(mySummaries) != 0 {
		t.Fatalf("P0-2 regression: MY operator saw %d TH-private SKUs in shared warehouse", len(mySummaries))
	}

	// P0-2: MY operator MUST NOT lookup TH-private graded cert
	if _, err := h.svc.LookupLotByCert(ctx, myOp, h.wh.ID, "PSA", "ABC-12345", "req-my-cert"); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("P0-2 regression: MY operator looked up TH-private cert, got %v", err)
	}

	// P0-2: MY operator MUST NOT mutate TH-private SKU via intake/allocate/select
	if _, err := h.svc.AdjustPoolAllocation(ctx, myOp, h.wh.ID, AdjustAllocationRequest{
		SKUID:     h.gradedSKU.ID,
		Direction: AllocDirectionAllocate,
		Qty:       1,
	}, "req-my-alloc"); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("P0-2 regression: MY operator mutated TH-private SKU allocation, got %v", err)
	}
	if _, err := h.svc.SelectSupplySource(ctx, myOp, h.wh.ID, SelectSupplySourceRequest{
		SKUID:          h.gradedSKU.ID,
		SelectedSource: SupplySourceInVault,
	}, "req-my-sel"); !errors.Is(err, adminauth.ErrSiteForbidden) {
		t.Fatalf("P0-2 regression: MY operator mutated TH-private SKU supply source, got %v", err)
	}

	// P2-NEW: Wildcard ("*") non-super-admin operator (e.g. checker role) must retain all-site visibility
	wildcardOp := adminauth.Operator{
		ID:           idgen.ID(2003),
		Username:     "wildcard_checker",
		IsSuperAdmin: false,
		AllowedSites: []string{"*"},
	}
	wcSummaries, err := h.svc.ListInventorySummaries(ctx, wildcardOp, h.wh.ID, nil)
	if err != nil || len(wcSummaries) != 1 {
		t.Fatalf("P2-NEW regression: wildcard operator expected 1 visible SKU, got err=%v len=%d", err, len(wcSummaries))
	}
}

func TestMySQLWarehouseConcurrentIntakeAndDeadlockFree(t *testing.T) {
	rawDSN := strings.TrimSpace(os.Getenv("MYSQL_DSN"))
	if rawDSN == "" {
		t.Skip("MYSQL_DSN not set; skipping live MySQL S2.2 concurrency test")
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

	gen, err := idgen.NewGenerator(3)
	if err != nil {
		t.Fatalf("idgen: %v", err)
	}
	now := func() time.Time { return time.Now().UTC() }

	authRepo := adminauth.NewMySQLRepository(conn)
	authSvc := adminauth.NewService(authRepo, gen, adminauth.ServiceConfig{Clock: now})
	siteRepo := siteconfig.NewMySQLRepository(conn)
	catRepo := catalog.NewMySQLRepository(conn)
	objStore, err := mediastore.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("mediastore: %v", err)
	}
	catSvc := catalog.NewService(catRepo, objStore, siteRepo, gen, authSvc, "", now)
	whRepo := NewMySQLRepository(conn)
	whSvc := NewService(whRepo, siteRepo, gen, authSvc, nil, now)

	// Ensure TH site exists in test DB
	if _, err := siteRepo.GetSite(ctx, "TH"); err != nil {
		_, _ = siteRepo.CreateSite(ctx, siteconfig.Site{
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
	}

	op := adminauth.Operator{
		ID:           idgen.ID(9001),
		Username:     "test_wh_admin",
		IsSuperAdmin: true,
		AllowedSites: []string{"TH"},
	}

	suffix := fmt.Sprintf("%d", time.Now().UnixNano()%1000000)
	wh, err := whSvc.CreateWarehouse(ctx, op, CreateWarehouseRequest{
		WarehouseCode: "TH-TST-" + suffix,
		WarehouseName: "Test Vault " + suffix,
		CountryCode:   "TH",
		IANATimezone:  "Asia/Bangkok",
		SiteCode:      "TH",
	}, "req-my-wh")
	if err != nil {
		t.Fatalf("CreateWarehouse mysql: %v", err)
	}
	bin, err := whSvc.CreateBin(ctx, op, wh.ID, CreateBinRequest{BinCode: "T-" + suffix, ZoneLabel: "VAULT"}, "req-my-bin")
	if err != nil {
		t.Fatalf("CreateBin mysql: %v", err)
	}

	// Ensure test IP & SKU exist
	tr := true
	ip, err := catSvc.CreateIP(ctx, op, catalog.UpsertIPRequest{
		IPCode:   "T" + suffix[len(suffix)-4:],
		NameEN:   "Test IP " + suffix,
		NameI18n: json.RawMessage(`{"en":"Test IP"}`),
		IsActive: &tr,
	})
	if err != nil {
		t.Fatalf("CreateIP mysql: %v", err)
	}
	pngBytes := []byte{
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
	m, err := catSvc.UploadMedia(ctx, op, "TH", "SKU_FRONT", "card.png", pngBytes, true)
	if err != nil {
		t.Fatalf("UploadMedia mysql: %v", err)
	}
	psa := "PSA"
	sc10 := uint16(100)
	std := "Standard"
	sku, err := catSvc.CreateSKU(ctx, op, catalog.UpsertSKURequest{
		SKUCode:       "SKU-CONC-" + suffix,
		OwnerSiteCode: "TH",
		IPID:          ip.ID,
		SKUType:       catalog.SKUTypeGradedCard,
		PrintLang:     "JP",
		DisplayName:   "Concurrency Graded Card",
		FrontImageURL: m.StorageKey,
		GradeEntity:   &psa,
		GradeScore:    &sc10,
		GradeLabel:    &std,
	})
	if err != nil {
		t.Fatalf("CreateSKU mysql: %v", err)
	}

	// 1. Fire 8 concurrent spot intakes on the brand-new (warehouse_id, sku_id) — MUST have 0 deadlocks!
	const workers = 8
	errCh := make(chan error, workers)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := whSvc.RecordIntake(ctx, op, wh.ID, RecordIntakeRequest{
				Mode:           IntakeModeSpot,
				SKUID:          sku.ID,
				BinID:          bin.ID,
				IntakeRef:      fmt.Sprintf("CONC-%s-%d", suffix, idx),
				IdempotencyKey: fmt.Sprintf("idem-conc-%s-%d", suffix, idx),
				Qty:            1,
				CertNumbers:    []string{fmt.Sprintf("CERT-%s-%d", suffix, idx)},
				CostCurrency:   "JPY",
				UnitCostMinor:  50000,
			}, "", fmt.Sprintf("req-conc-%d", idx))
			errCh <- err
		}(i)
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		if err != nil {
			t.Fatalf("concurrent MySQL intake failed (possible deadlock): %v", err)
		}
	}

	// Verify exact conservation in MySQL (H=8, U=8, P=0)
	sums, err := whSvc.ListInventorySummaries(ctx, op, wh.ID, &sku.ID)
	if err != nil || len(sums) != 1 {
		t.Fatalf("ListInventorySummaries mysql: err=%v len=%d", err, len(sums))
	}
	if sums[0].Ledger.PhysicalOnHand != workers || sums[0].Ledger.Unallocated != workers || sums[0].State.SelectedSource != nil {
		t.Fatalf("unexpected MySQL state/ledger after %d concurrent intakes: %+v", workers, sums[0])
	}

	// 2. Fire 6 concurrent IDENTICAL retries of a GRADED_CARD intake (P1-1 + P1-2 regression):
	// MUST return 0 errors (no stale MVCC ErrDuplicateCert), 1 fresh + 5 replays, exact AllocatedToPoolQty=1,
	// and PhysicalOnHand incremented by ONLY +1 (total 9).
	const replayWorkers = 6
	type replayRes struct {
		rec IntakeReceipt
		err error
	}
	repCh := make(chan replayRes, replayWorkers)
	sharedCert := fmt.Sprintf("CERT-REPLAY-%s", suffix)
	sharedIdem := fmt.Sprintf("idem-replay-%s", suffix)
	sharedRef := fmt.Sprintf("CONC-REPLAY-%s", suffix)
	for i := 0; i < replayWorkers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			rec, err := whSvc.RecordIntake(ctx, op, wh.ID, RecordIntakeRequest{
				Mode:              IntakeModeSpot,
				SKUID:             sku.ID,
				BinID:             bin.ID,
				IntakeRef:         sharedRef,
				IdempotencyKey:    sharedIdem,
				Qty:               1,
				AllocateToPoolQty: 1,
				CertNumbers:       []string{sharedCert},
				CostCurrency:      "JPY",
				UnitCostMinor:     55000,
			}, "", fmt.Sprintf("req-rep-%d", idx))
			repCh <- replayRes{rec: rec, err: err}
		}(i)
	}
	wg.Wait()
	close(repCh)
	freshCount := 0
	replayCount := 0
	for res := range repCh {
		if res.err != nil {
			t.Fatalf("P1-1 concurrent identical graded replay failed: %v", res.err)
		}
		if res.rec.AllocatedToPoolQty != 1 {
			t.Fatalf("P1-2 expected AllocatedToPoolQty=1 on replay receipt, got %d (replayed=%v)", res.rec.AllocatedToPoolQty, res.rec.Replayed)
		}
		if res.rec.Replayed {
			replayCount++
		} else {
			freshCount++
		}
	}
	if freshCount != 1 || replayCount != replayWorkers-1 {
		t.Fatalf("expected 1 fresh + %d replays, got fresh=%d replay=%d", replayWorkers-1, freshCount, replayCount)
	}

	// Verify exact conservation in MySQL (H=9, U=8, P=1)
	sums2, err := whSvc.ListInventorySummaries(ctx, op, wh.ID, &sku.ID)
	if err != nil || len(sums2) != 1 || sums2[0].Ledger.PhysicalOnHand != workers+1 || sums2[0].Ledger.PoolAllocatedAvailable != 1 {
		t.Fatalf("unexpected MySQL ledger after concurrent identical graded replay: err=%v sums=%+v", err, sums2)
	}

	// Cross-mode idempotency key reuse on MySQL MUST fail with ErrIdempotencyMismatch
	if _, err := whSvc.RecordIntake(ctx, op, wh.ID, RecordIntakeRequest{
		Mode:           IntakeModePreorderQuota,
		SKUID:          sku.ID,
		IntakeRef:      "QTA-XMODE-" + suffix,
		IdempotencyKey: sharedIdem,
		Qty:            5,
		BudgetCurrency: "JPY",
		MaxBudgetMinor: 60000,
	}, "", "req-xmode"); !errors.Is(err, ErrIdempotencyMismatch) {
		t.Fatalf("expected ErrIdempotencyMismatch on cross-mode MySQL key reuse, got %v", err)
	}

	// 3. Duplicate cert across DB constraint uq_inv_lot_cert rejected
	if _, err := whSvc.RecordIntake(ctx, op, wh.ID, RecordIntakeRequest{
		Mode:           IntakeModeSpot,
		SKUID:          sku.ID,
		BinID:          bin.ID,
		IntakeRef:      "CONC-DUP-" + suffix,
		IdempotencyKey: "idem-dup-" + suffix,
		Qty:            1,
		CertNumbers:    []string{fmt.Sprintf("CERT-%s-0", suffix)},
		CostCurrency:   "JPY",
		UnitCostMinor:  50000,
	}, "", "req-dup"); !errors.Is(err, ErrDuplicateCert) {
		t.Fatalf("expected ErrDuplicateCert from MySQL uq_inv_lot_cert, got %v", err)
	}

	// 4. Multi-SKU concurrent SPOT + QUOTA intakes (P1-NEW regression: 0 InnoDB Error 1213 gap-lock deadlocks!)
	const distinctSKUs = 6
	multiSKUs := make([]catalog.SKU, distinctSKUs)
	for i := 0; i < distinctSKUs; i++ {
		mItem, err := catSvc.UploadMedia(ctx, op, "TH", "SKU_FRONT", "card.png", pngBytes, true)
		if err != nil {
			t.Fatalf("UploadMedia multi[%d]: %v", i, err)
		}
		sItem, err := catSvc.CreateSKU(ctx, op, catalog.UpsertSKURequest{
			SKUCode:       fmt.Sprintf("SKU-MSKU-%s-%d", suffix, i),
			OwnerSiteCode: "TH",
			IPID:          ip.ID,
			SKUType:       catalog.SKUTypeRawCard,
			PrintLang:     "JP",
			DisplayName:   fmt.Sprintf("Multi-SKU Card %d", i),
			FrontImageURL: mItem.StorageKey,
		})
		if err != nil {
			t.Fatalf("CreateSKU multi[%d]: %v", i, err)
		}
		multiSKUs[i] = sItem
	}

	multiSpotErrCh := make(chan error, distinctSKUs)
	for i := 0; i < distinctSKUs; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := whSvc.RecordIntake(ctx, op, wh.ID, RecordIntakeRequest{
				Mode:           IntakeModeSpot,
				SKUID:          multiSKUs[idx].ID,
				BinID:          bin.ID,
				IntakeRef:      fmt.Sprintf("MSPOT-%s-%d", suffix, idx),
				IdempotencyKey: fmt.Sprintf("idem-mspot-%s-%d", suffix, idx),
				Qty:            2,
				CostCurrency:   "THB",
				UnitCostMinor:  12000,
			}, "", fmt.Sprintf("req-mspot-%d", idx))
			multiSpotErrCh <- err
		}(i)
	}
	wg.Wait()
	close(multiSpotErrCh)
	for err := range multiSpotErrCh {
		if err != nil {
			t.Fatalf("P1-NEW concurrent multi-SKU SPOT intake deadlocked or failed: %v", err)
		}
	}

	multiQuotaErrCh := make(chan error, distinctSKUs)
	for i := 0; i < distinctSKUs; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := whSvc.RecordIntake(ctx, op, wh.ID, RecordIntakeRequest{
				Mode:           IntakeModePreorderQuota,
				SKUID:          multiSKUs[idx].ID,
				IntakeRef:      fmt.Sprintf("MQTA-%s-%d", suffix, idx),
				IdempotencyKey: fmt.Sprintf("idem-mqta-%s-%d", suffix, idx),
				Qty:            10,
				BudgetCurrency: "JPY",
				MaxBudgetMinor: 4000,
			}, "", fmt.Sprintf("req-mqta-%d", idx))
			multiQuotaErrCh <- err
		}(i)
	}
	wg.Wait()
	close(multiQuotaErrCh)
	for err := range multiQuotaErrCh {
		if err != nil {
			t.Fatalf("P1-NEW concurrent multi-SKU QUOTA intake deadlocked or failed: %v", err)
		}
	}

	// 5. Disabling occupied bin fails with ErrBinNotEmpty in MySQL
	f := false
	if _, err := whSvc.UpdateBin(ctx, op, wh.ID, bin.ID, UpdateBinRequest{IsEnabled: &f}, "req-dis"); !errors.Is(err, ErrBinNotEmpty) {
		t.Fatalf("expected ErrBinNotEmpty in MySQL, got %v", err)
	}

	// Clean up test rows via sql check (verify DB CHECK constraint holds)
	var sumCheck int64
	if err := conn.QueryRowContext(ctx, `
		SELECT physical_on_hand - (unallocated + pool_allocated_available + order_pre_reserved + granted_shippable + locked_in_transfer_or_ship)
		FROM br_inv_supply_ledger
		WHERE warehouse_id = ? AND sku_id = ?
	`, wh.ID, sku.ID).Scan(&sumCheck); err != nil && !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("conservation query: %v", err)
	}
	if sumCheck != 0 {
		t.Fatalf("MySQL conservation delta non-zero: %d", sumCheck)
	}
}

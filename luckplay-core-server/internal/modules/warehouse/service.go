package warehouse

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/platform/idgen"
)

type Service struct {
	repo        Repository
	sites       siteconfig.Repository
	idgen       *idgen.Generator
	auth        *adminauth.Service
	poolChecker ActivePoolChecker
	clock       func() time.Time
}

func NewService(
	repo Repository,
	sites siteconfig.Repository,
	gen *idgen.Generator,
	authSvc *adminauth.Service,
	poolChecker ActivePoolChecker,
	clock func() time.Time,
) *Service {
	if poolChecker == nil {
		poolChecker = NoopActivePoolChecker{}
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		repo:        repo,
		sites:       sites,
		idgen:       gen,
		auth:        authSvc,
		poolChecker: poolChecker,
		clock:       clock,
	}
}

// SetActivePoolChecker allows wiring the S2.3 pool checker after Service construction.
func (s *Service) SetActivePoolChecker(checker ActivePoolChecker) {
	if checker == nil {
		s.poolChecker = NoopActivePoolChecker{}
		return
	}
	s.poolChecker = checker
}

func buildOperatorScope(op adminauth.Operator) OperatorScope {
	allowed := make(map[string]struct{}, len(op.AllowedSites))
	for _, s := range op.AllowedSites {
		code := strings.ToUpper(strings.TrimSpace(s))
		if code != "" {
			allowed[code] = struct{}{}
		}
	}
	return OperatorScope{
		IsSuperAdmin: op.IsSuperAdmin,
		AllowedSites: allowed,
	}
}

func (s *Service) authorizeWarehouse(ctx context.Context, op adminauth.Operator, whID idgen.ID) (Warehouse, string, error) {
	wh, err := s.repo.GetWarehouse(ctx, whID)
	if err != nil {
		return Warehouse{}, "", err
	}
	if op.IsSuperAdmin {
		if len(wh.MappedSites) > 0 {
			return wh, wh.MappedSites[0].SiteCode, nil
		}
		return wh, "GLOBAL", nil
	}
	for _, sw := range wh.MappedSites {
		if sw.IsEnabled && op.CanAccessSite(sw.SiteCode) {
			return wh, sw.SiteCode, nil
		}
	}
	return Warehouse{}, "", adminauth.ErrSiteForbidden
}

func (s *Service) ListWarehouses(ctx context.Context, op adminauth.Operator, siteCode string) ([]Warehouse, error) {
	site := normalizeCode(siteCode, 16)
	if site != "" && !op.CanAccessSite(site) {
		return nil, adminauth.ErrSiteForbidden
	}
	all, err := s.repo.ListWarehouses(ctx, site)
	if err != nil {
		return nil, err
	}
	if op.IsSuperAdmin {
		return all, nil
	}
	filtered := make([]Warehouse, 0, len(all))
	for _, w := range all {
		visibleSites := make([]SiteWarehouse, 0, len(w.MappedSites))
		hasAccess := false
		for _, sw := range w.MappedSites {
			if op.CanAccessSite(sw.SiteCode) {
				visibleSites = append(visibleSites, sw)
				if sw.IsEnabled {
					hasAccess = true
				}
			}
		}
		if hasAccess {
			w.MappedSites = visibleSites
			filtered = append(filtered, w)
		}
	}
	return filtered, nil
}

func (s *Service) CreateWarehouse(ctx context.Context, op adminauth.Operator, req CreateWarehouseRequest, requestID string) (Warehouse, error) {
	code := normalizeCode(req.WarehouseCode, 32)
	if code == "" {
		return Warehouse{}, fmt.Errorf("%w: warehouse_code is required (max 32 chars)", ErrInvalidInput)
	}
	name := strings.TrimSpace(req.WarehouseName)
	if name == "" || len(name) > 128 {
		return Warehouse{}, fmt.Errorf("%w: warehouse_name is required (max 128 chars)", ErrInvalidInput)
	}
	country := normalizeCode(req.CountryCode, 2)
	if len(country) != 2 {
		return Warehouse{}, fmt.Errorf("%w: country_code must be ISO-3166 alpha-2", ErrInvalidInput)
	}
	ianaTZ := strings.TrimSpace(req.IANATimezone)
	if ianaTZ == "" || len(ianaTZ) > 64 {
		return Warehouse{}, fmt.Errorf("%w: iana_timezone is required", ErrInvalidInput)
	}
	if _, err := time.LoadLocation(ianaTZ); err != nil {
		return Warehouse{}, fmt.Errorf("%w: invalid iana_timezone %q", ErrInvalidInput, ianaTZ)
	}

	var mapping *SiteWarehouse
	auditSite := "GLOBAL"
	if strings.TrimSpace(req.SiteCode) != "" {
		siteCode := normalizeCode(req.SiteCode, 16)
		if siteCode == "" {
			return Warehouse{}, fmt.Errorf("%w: invalid site_code", ErrInvalidInput)
		}
		if !op.CanAccessSite(siteCode) {
			return Warehouse{}, adminauth.ErrSiteForbidden
		}
		if s.sites != nil {
			if _, err := s.sites.GetSite(ctx, siteCode); err != nil {
				return Warehouse{}, fmt.Errorf("%w: site %q not found", ErrNotFound, siteCode)
			}
		}
		isDef := true
		if req.IsDefault != nil {
			isDef = *req.IsDefault
		}
		mapping = &SiteWarehouse{
			SiteCode:  siteCode,
			IsDefault: isDef,
			Priority:  100,
			IsEnabled: true,
		}
		auditSite = siteCode
	} else if !op.IsSuperAdmin {
		return Warehouse{}, adminauth.ErrSiteForbidden
	}

	id, err := s.idgen.NextID()
	if err != nil {
		return Warehouse{}, err
	}
	if mapping != nil {
		mapping.WarehouseID = id
	}
	created, err := s.repo.CreateWarehouse(ctx, Warehouse{
		ID:            id,
		WarehouseCode: code,
		WarehouseName: name,
		CountryCode:   country,
		IANATimezone:  ianaTZ,
		IsEnabled:     true,
	}, mapping, op.ActorTag())
	if err != nil {
		return Warehouse{}, err
	}

	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_CREATE", "WAREHOUSE", created.ID.String(), requestID, nil, map[string]any{
			"warehouse_id":   created.ID.String(),
			"warehouse_code": created.WarehouseCode,
			"country_code":   created.CountryCode,
			"iana_timezone":  created.IANATimezone,
		})
	}
	return created, nil
}

func (s *Service) MapSiteWarehouse(ctx context.Context, op adminauth.Operator, siteCode string, req MapSiteWarehouseRequest, requestID string) (SiteWarehouse, error) {
	// SECURITY (T0-6): Binding or sharing an existing warehouse across sites is a cross-site
	// topology privilege restricted to SuperAdmin to prevent cross-site warehouse hijacking.
	if !op.IsSuperAdmin {
		return SiteWarehouse{}, adminauth.ErrSiteForbidden
	}
	site := normalizeCode(siteCode, 16)
	if site == "" {
		return SiteWarehouse{}, fmt.Errorf("%w: site_code is required", ErrInvalidInput)
	}
	if req.WarehouseID == 0 {
		return SiteWarehouse{}, fmt.Errorf("%w: warehouse_id is required", ErrInvalidInput)
	}
	if s.sites != nil {
		if _, err := s.sites.GetSite(ctx, site); err != nil {
			return SiteWarehouse{}, fmt.Errorf("%w: site %q not found", ErrNotFound, site)
		}
	}
	if _, err := s.repo.GetWarehouse(ctx, req.WarehouseID); err != nil {
		return SiteWarehouse{}, err
	}

	priority := req.Priority
	if priority <= 0 {
		priority = 100
	}
	enabled := true
	if req.IsEnabled != nil {
		enabled = *req.IsEnabled
	}
	if req.IsDefault && !enabled {
		return SiteWarehouse{}, fmt.Errorf("%w: disabled site-warehouse mapping cannot be marked is_default=true", ErrInvalidInput)
	}
	out, err := s.repo.UpsertSiteWarehouse(ctx, SiteWarehouse{
		SiteCode:    site,
		WarehouseID: req.WarehouseID,
		IsDefault:   req.IsDefault,
		Priority:    priority,
		IsEnabled:   enabled,
	}, op.ActorTag())
	if err != nil {
		return SiteWarehouse{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, site, "SITE_WAREHOUSE_MAP", "SITE_WAREHOUSE", site+":"+req.WarehouseID.String(), requestID, nil, map[string]any{
			"site_code":    out.SiteCode,
			"warehouse_id": out.WarehouseID.String(),
			"is_default":   out.IsDefault,
			"priority":     out.Priority,
			"is_enabled":   out.IsEnabled,
		})
	}
	return out, nil
}

func (s *Service) ListBins(ctx context.Context, op adminauth.Operator, whID idgen.ID, includeDisabled bool) ([]WarehouseBin, error) {
	if _, _, err := s.authorizeWarehouse(ctx, op, whID); err != nil {
		return nil, err
	}
	return s.repo.ListBins(ctx, whID, includeDisabled)
}

func (s *Service) CreateBin(ctx context.Context, op adminauth.Operator, whID idgen.ID, req CreateBinRequest, requestID string) (WarehouseBin, error) {
	_, auditSite, err := s.authorizeWarehouse(ctx, op, whID)
	if err != nil {
		return WarehouseBin{}, err
	}
	binCode := normalizeCode(req.BinCode, 32)
	if binCode == "" {
		return WarehouseBin{}, fmt.Errorf("%w: bin_code is required (max 32 chars)", ErrInvalidInput)
	}
	zone := normalizeCode(req.ZoneLabel, 32)
	if zone == "" {
		zone = "MAIN"
	}
	desc := strings.TrimSpace(req.Description)
	if len(desc) > 255 {
		return WarehouseBin{}, fmt.Errorf("%w: description max 255 chars", ErrInvalidInput)
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return WarehouseBin{}, err
	}
	created, err := s.repo.CreateBin(ctx, WarehouseBin{
		ID:          id,
		WarehouseID: whID,
		BinCode:     binCode,
		ZoneLabel:   zone,
		Description: desc,
		IsEnabled:   true,
	}, op.ActorTag())
	if err != nil {
		return WarehouseBin{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_BIN_CREATE", "WAREHOUSE_BIN", created.ID.String(), requestID, nil, map[string]any{
			"warehouse_id": whID.String(),
			"bin_id":       created.ID.String(),
			"bin_code":     created.BinCode,
			"zone_label":   created.ZoneLabel,
		})
	}
	return created, nil
}

func (s *Service) UpdateBin(ctx context.Context, op adminauth.Operator, whID, binID idgen.ID, req UpdateBinRequest, requestID string) (WarehouseBin, error) {
	_, auditSite, err := s.authorizeWarehouse(ctx, op, whID)
	if err != nil {
		return WarehouseBin{}, err
	}
	updated, err := s.repo.UpdateBin(ctx, whID, binID, req, op.ActorTag())
	if err != nil {
		return WarehouseBin{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_BIN_UPDATE", "WAREHOUSE_BIN", updated.ID.String(), requestID, nil, map[string]any{
			"warehouse_id": whID.String(),
			"bin_id":       updated.ID.String(),
			"bin_code":     updated.BinCode,
			"zone_label":   updated.ZoneLabel,
			"is_enabled":   updated.IsEnabled,
		})
	}
	return updated, nil
}

// RecordIntake records either a SPOT intake (with original currency cost triple, global cert uniqueness,
// and whole-unit anti-split enforcement) or a PREORDER_QUOTA intake (with original currency budget cap).
// Intake NEVER auto-selects selected_source.
func (s *Service) RecordIntake(ctx context.Context, op adminauth.Operator, whID idgen.ID, req RecordIntakeRequest, headerIdemKey, requestID string) (IntakeReceipt, error) {
	_, auditSite, err := s.authorizeWarehouse(ctx, op, whID)
	if err != nil {
		return IntakeReceipt{}, err
	}
	if req.SKUID == 0 {
		return IntakeReceipt{}, fmt.Errorf("%w: sku_id is required", ErrInvalidInput)
	}
	intakeRef := strings.TrimSpace(req.IntakeRef)
	if intakeRef == "" || len(intakeRef) > 64 {
		return IntakeReceipt{}, fmt.Errorf("%w: intake_ref is required (max 64 chars)", ErrInvalidInput)
	}
	idemKey := strings.TrimSpace(req.IdempotencyKey)
	hdrKey := strings.TrimSpace(headerIdemKey)
	if hdrKey != "" && idemKey != "" && hdrKey != idemKey {
		return IntakeReceipt{}, fmt.Errorf("%w: Idempotency-Key header conflicts with body idempotency_key", ErrInvalidInput)
	}
	if idemKey == "" {
		idemKey = hdrKey
	}
	if idemKey == "" || len(idemKey) > 128 {
		return IntakeReceipt{}, fmt.Errorf("%w: idempotency_key is required (max 128 chars)", ErrInvalidInput)
	}
	if req.Qty <= 0 {
		return IntakeReceipt{}, fmt.Errorf("%w: qty must be positive", ErrInvalidInput)
	}

	mode := IntakeMode(strings.ToUpper(strings.TrimSpace(string(req.Mode))))
	switch mode {
	case IntakeModeSpot:
		if req.Qty > MaxIntakeBatchQty {
			return IntakeReceipt{}, fmt.Errorf("%w: spot intake qty exceeds single batch limit (%d)", ErrInvalidInput, MaxIntakeBatchQty)
		}
		if req.BinID == 0 {
			return IntakeReceipt{}, fmt.Errorf("%w: bin_id is required for SPOT intake", ErrInvalidInput)
		}
		if req.AllocateToPoolQty < 0 || req.AllocateToPoolQty > req.Qty {
			return IntakeReceipt{}, fmt.Errorf("%w: allocate_to_pool_qty must be between 0 and qty", ErrInvalidInput)
		}
		costCcy, ok := normalizeCurrency(req.CostCurrency)
		if !ok {
			return IntakeReceipt{}, fmt.Errorf("%w: cost_currency must be 3-letter ISO-4217 code", ErrInvalidInput)
		}
		if req.UnitCostMinor == 0 || req.UnitCostMinor > math.MaxInt64 {
			return IntakeReceipt{}, fmt.Errorf("%w: unit_cost_minor must be in 1..MaxInt64", ErrInvalidInput)
		}
		costPrec := uint8(2)
		if req.CostPrecision != nil {
			if *req.CostPrecision > 6 {
				return IntakeReceipt{}, fmt.Errorf("%w: cost_precision must be 0..6", ErrInvalidInput)
			}
			costPrec = *req.CostPrecision
		}

		// Normalize (case-insensitive parity with MySQL utf8mb4_0900_ai_ci) and check intra-batch duplicates.
		certs := make([]string, 0, len(req.CertNumbers))
		seenCert := make(map[string]struct{}, len(req.CertNumbers))
		for _, raw := range req.CertNumbers {
			c := normalizeCertNumber(raw)
			if c == "" || len(c) > 64 {
				return IntakeReceipt{}, fmt.Errorf("%w: cert_number must be non-empty (max 64 chars)", ErrInvalidInput)
			}
			if _, dup := seenCert[c]; dup {
				return IntakeReceipt{}, ErrDuplicateCert
			}
			seenCert[c] = struct{}{}
			certs = append(certs, c)
		}

		// Pre-generate monotonically ascending Snowflake IDs for br_inv_stock_lots (T0-1).
		lotIDs := make([]idgen.ID, req.Qty)
		for i := int64(0); i < req.Qty; i++ {
			id, err := s.idgen.NextID()
			if err != nil {
				return IntakeReceipt{}, err
			}
			lotIDs[i] = id
		}

		receipt, err := s.repo.RecordSpotIntakeTx(ctx, SpotIntakeParams{
			WarehouseID:       whID,
			SKUID:             req.SKUID,
			BinID:             req.BinID,
			IntakeRef:         intakeRef,
			IdempotencyKey:    idemKey,
			Qty:               req.Qty,
			AllocateToPoolQty: req.AllocateToPoolQty,
			CertNumbers:       certs,
			CostCurrency:      costCcy,
			UnitCostMinor:     req.UnitCostMinor,
			CostPrecision:     costPrec,
			LotIDs:            lotIDs,
			Actor:             op.ActorTag(),
			Scope:             buildOperatorScope(op),
		})
		if err != nil {
			return IntakeReceipt{}, err
		}

		// SECURITY (T0-6): Never write raw cert_numbers to sys_audit_logs.
		if !receipt.Replayed && s.auth != nil {
			_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_SPOT_INTAKE", "INV_SUPPLY", whID.String()+":"+req.SKUID.String(), requestID, nil, map[string]any{
				"warehouse_id":          whID.String(),
				"sku_id":                req.SKUID.String(),
				"bin_id":                req.BinID.String(),
				"intake_ref":            intakeRef,
				"qty":                   req.Qty,
				"allocate_to_pool_qty":  req.AllocateToPoolQty,
				"lot_count":             len(receipt.Lots),
				"cost_currency":         costCcy,
				"unit_cost_minor":       req.UnitCostMinor,
				"cost_precision":        costPrec,
			})
		}
		return receipt, nil

	case IntakeModePreorderQuota:
		budgetCcy, ok := normalizeCurrency(req.BudgetCurrency)
		if !ok {
			return IntakeReceipt{}, fmt.Errorf("%w: budget_currency must be 3-letter ISO-4217 code", ErrInvalidInput)
		}
		if req.MaxBudgetMinor == 0 || req.MaxBudgetMinor > math.MaxInt64 {
			return IntakeReceipt{}, fmt.Errorf("%w: max_budget_minor must be in 1..MaxInt64", ErrInvalidInput)
		}
		budgetPrec := uint8(2)
		if req.BudgetPrecision != nil {
			if *req.BudgetPrecision > 6 {
				return IntakeReceipt{}, fmt.Errorf("%w: budget_precision must be 0..6", ErrInvalidInput)
			}
			budgetPrec = *req.BudgetPrecision
		}

		receipt, err := s.repo.RecordQuotaIntakeTx(ctx, QuotaIntakeParams{
			WarehouseID:     whID,
			SKUID:           req.SKUID,
			IntakeRef:       intakeRef,
			IdempotencyKey:  idemKey,
			Qty:             req.Qty,
			BudgetCurrency:  budgetCcy,
			MaxBudgetMinor:  req.MaxBudgetMinor,
			BudgetPrecision: budgetPrec,
			Actor:           op.ActorTag(),
			Scope:           buildOperatorScope(op),
		})
		if err != nil {
			return IntakeReceipt{}, err
		}
		if !receipt.Replayed && s.auth != nil && receipt.Quota != nil {
			_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_QUOTA_INTAKE", "INV_QUOTA", whID.String()+":"+req.SKUID.String(), requestID, nil, map[string]any{
				"warehouse_id":     whID.String(),
				"sku_id":           req.SKUID.String(),
				"intake_ref":       intakeRef,
				"supply_revision":  receipt.Quota.SupplyRevision,
				"quota_total":      receipt.Quota.QuotaTotal,
				"budget_currency":  budgetCcy,
				"max_budget_minor": req.MaxBudgetMinor,
				"budget_precision": budgetPrec,
			})
		}
		return receipt, nil

	default:
		return IntakeReceipt{}, fmt.Errorf("%w: mode must be SPOT or PREORDER_QUOTA", ErrInvalidInput)
	}
}

func (s *Service) AdjustPoolAllocation(ctx context.Context, op adminauth.Operator, whID idgen.ID, req AdjustAllocationRequest, requestID string) (SupplyLedger, error) {
	_, auditSite, err := s.authorizeWarehouse(ctx, op, whID)
	if err != nil {
		return SupplyLedger{}, err
	}
	if req.SKUID == 0 {
		return SupplyLedger{}, fmt.Errorf("%w: sku_id is required", ErrInvalidInput)
	}
	if req.Qty <= 0 {
		return SupplyLedger{}, fmt.Errorf("%w: qty must be positive", ErrInvalidInput)
	}
	dir := AllocationDirection(strings.ToUpper(strings.TrimSpace(string(req.Direction))))
	if dir != AllocDirectionAllocate && dir != AllocDirectionRecall {
		return SupplyLedger{}, fmt.Errorf("%w: direction must be ALLOCATE or RECALL", ErrInvalidInput)
	}
	ledger, err := s.repo.AdjustPoolAllocationTx(ctx, AdjustAllocationParams{
		WarehouseID: whID,
		SKUID:       req.SKUID,
		Direction:   dir,
		Qty:         req.Qty,
		Actor:       op.ActorTag(),
		Scope:       buildOperatorScope(op),
		PoolChecker: s.poolChecker,
	})
	if err != nil {
		return SupplyLedger{}, err
	}
	if s.auth != nil {
		_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_ALLOCATION_ADJUST", "INV_SUPPLY", whID.String()+":"+req.SKUID.String(), requestID, nil, map[string]any{
			"warehouse_id":             whID.String(),
			"sku_id":                   req.SKUID.String(),
			"direction":                dir,
			"qty":                      req.Qty,
			"physical_on_hand":         ledger.PhysicalOnHand,
			"unallocated":              ledger.Unallocated,
			"pool_allocated_available": ledger.PoolAllocatedAvailable,
		})
	}
	return ledger, nil
}

func (s *Service) SelectSupplySource(ctx context.Context, op adminauth.Operator, whID idgen.ID, req SelectSupplySourceRequest, requestID string) (SKUSupplyState, error) {
	_, auditSite, err := s.authorizeWarehouse(ctx, op, whID)
	if err != nil {
		return SKUSupplyState{}, err
	}
	if req.SKUID == 0 {
		return SKUSupplyState{}, fmt.Errorf("%w: sku_id is required", ErrInvalidInput)
	}
	src := SupplySource(strings.ToUpper(strings.TrimSpace(string(req.SelectedSource))))
	if src != SupplySourceInVault && src != SupplySourcePreorderQuota {
		return SKUSupplyState{}, fmt.Errorf("%w: selected_source must be IN_VAULT or PREORDER_QUOTA", ErrInvalidInput)
	}
	res, err := s.repo.SelectSupplySourceTx(ctx, SelectSupplyParams{
		WarehouseID:         whID,
		SKUID:               req.SKUID,
		SelectedSource:      src,
		ActiveQuotaRevision: req.ActiveQuotaRevision,
		Actor:               op.ActorTag(),
		Scope:               buildOperatorScope(op),
		PoolChecker:         s.poolChecker,
	})
	if err != nil {
		return SKUSupplyState{}, err
	}
	if s.auth != nil {
		var beforeMap map[string]any
		if res.Before != nil {
			beforeMap = map[string]any{
				"selected_source":       res.Before.SelectedSource,
				"active_quota_revision": res.Before.ActiveQuotaRevision,
			}
		}
		_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_SUPPLY_SELECT", "INV_SUPPLY_STATE", whID.String()+":"+req.SKUID.String(), requestID, beforeMap, map[string]any{
			"warehouse_id":          whID.String(),
			"sku_id":                req.SKUID.String(),
			"selected_source":       res.After.SelectedSource,
			"active_quota_revision": res.After.ActiveQuotaRevision,
			"version":               res.After.Version,
		})
	}
	return res.After, nil
}

func (s *Service) ListInventorySummaries(ctx context.Context, op adminauth.Operator, whID idgen.ID, skuID *idgen.ID) ([]SKUInventorySummary, error) {
	if _, _, err := s.authorizeWarehouse(ctx, op, whID); err != nil {
		return nil, err
	}
	items, err := s.repo.ListInventorySummaries(ctx, whID, skuID)
	if err != nil {
		return nil, err
	}
	scope := buildOperatorScope(op)
	if scope.IsSuperAdmin {
		return items, nil
	}
	visible := make([]SKUInventorySummary, 0, len(items))
	for _, it := range items {
		if scope.CanAccessOwnerSite(it.OwnerSiteCode) {
			visible = append(visible, it)
		}
	}
	return visible, nil
}

// CheckPoolPublishEligibility validates that a SKU in a warehouse has an explicitly selected
// supply source and sufficient available supply.
// NOTE for S2.3: This helper is a non-locking pre-flight check; S2.3's pool-publish transaction
// MUST re-verify br_inv_sku_supply_state and br_inv_supply_ledger under FOR UPDATE inside its own tx
// following T0-1 Layer 3 -> Layer 4 lock order.
func (s *Service) CheckPoolPublishEligibility(ctx context.Context, whID, skuID idgen.ID) (SKUInventorySummary, error) {
	items, err := s.repo.ListInventorySummaries(ctx, whID, &skuID)
	if err != nil {
		return SKUInventorySummary{}, err
	}
	if len(items) == 0 || items[0].State.SelectedSource == nil {
		return SKUInventorySummary{}, ErrSupplySourceNotSelected
	}
	if !items[0].PoolPublishReady {
		return items[0], fmt.Errorf("%w: %s", ErrInsufficientStock, items[0].PoolPublishBlockReason)
	}
	return items[0], nil
}

// ListLotsBySKU returns physical stock lots (including restricted grade cert numbers) for a single SKU
// inside an authorized warehouse. Strictly guarded by operator site scope & warehouse:lot:read.
func (s *Service) ListLotsBySKU(ctx context.Context, op adminauth.Operator, whID, skuID idgen.ID, status string, limit int) ([]StockLot, error) {
	if _, _, err := s.authorizeWarehouse(ctx, op, whID); err != nil {
		return nil, err
	}
	if skuID == 0 {
		return nil, fmt.Errorf("%w: sku_id is required", ErrInvalidInput)
	}
	lots, err := s.repo.ListLotsBySKU(ctx, whID, skuID, status, limit)
	if err != nil {
		return nil, err
	}
	scope := buildOperatorScope(op)
	out := make([]StockLot, 0, len(lots))
	for _, lot := range lots {
		if scope.CanAccessOwnerSite(lot.SKUOwnerSiteCode) {
			out = append(out, lot)
		}
	}
	return out, nil
}

// LookupLotByCert returns a physical stock lot by (grade_entity, cert_number) strictly for
// authorized warehouse operators whose site scope covers the SKU's owner_site_code.
// Never logs raw cert_number into audit records (T0-6).
func (s *Service) LookupLotByCert(ctx context.Context, op adminauth.Operator, whID idgen.ID, gradeEntity, certNumber, requestID string) (StockLot, error) {
	_, auditSite, err := s.authorizeWarehouse(ctx, op, whID)
	if err != nil {
		return StockLot{}, err
	}
	ge := normalizeCode(gradeEntity, 16)
	cert := normalizeCertNumber(certNumber)
	if ge == "" || cert == "" || len(cert) > 64 {
		return StockLot{}, fmt.Errorf("%w: grade_entity and cert_number are required", ErrInvalidInput)
	}
	lot, err := s.repo.LookupLotByCert(ctx, whID, ge, cert)
	scope := buildOperatorScope(op)
	if err == nil && !scope.CanAccessOwnerSite(lot.SKUOwnerSiteCode) {
		if s.auth != nil {
			_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_CERT_LOOKUP", "INV_LOT", whID.String(), requestID, nil, map[string]any{
				"warehouse_id": whID.String(),
				"grade_entity": ge,
				"found":        false,
				"denied":       true,
			})
		}
		return StockLot{}, adminauth.ErrSiteForbidden
	}
	if s.auth != nil {
		meta := map[string]any{
			"warehouse_id": whID.String(),
			"grade_entity": ge,
			"found":        err == nil,
		}
		if err == nil {
			meta["lot_id"] = lot.ID.String()
			meta["sku_id"] = lot.SKUID.String()
		}
		_ = s.auth.RecordAudit(ctx, op, auditSite, "WAREHOUSE_CERT_LOOKUP", "INV_LOT", whID.String(), requestID, nil, meta)
	}
	if err != nil {
		return StockLot{}, err
	}
	return lot, nil
}

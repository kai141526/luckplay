package warehouse

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/platform/idgen"
)

type whSKUKey struct {
	whID  idgen.ID
	skuID idgen.ID
}

type quotaKey struct {
	whID  idgen.ID
	skuID idgen.ID
	rev   uint32
}

type certKey struct {
	entity string
	cert   string
}

type MemoryRepository struct {
	mu           sync.Mutex
	catalogRepo  catalog.Repository
	warehouses   map[idgen.ID]Warehouse
	whByCode     map[string]idgen.ID
	siteMap      map[string]map[idgen.ID]SiteWarehouse
	bins         map[idgen.ID]WarehouseBin
	binByCode    map[string]idgen.ID // "<whID>:<binCode>"
	states       map[whSKUKey]SKUSupplyState
	ledgers      map[whSKUKey]SupplyLedger
	quotas       map[quotaKey]FuturesQuotaLedger
	quotaByIdem  map[string]quotaKey
	quotaByRef   map[string]quotaKey // "<whID>:<intakeRef>"
	lots         map[idgen.ID]StockLot
	lotByCert    map[certKey]idgen.ID
	lotsByIdem   map[string][]idgen.ID
	lotRefUsed   map[string]bool // "<whID>:<intakeRef>"
}

func NewMemoryRepository(catalogRepo catalog.Repository) *MemoryRepository {
	return &MemoryRepository{
		catalogRepo: catalogRepo,
		warehouses:  make(map[idgen.ID]Warehouse),
		whByCode:    make(map[string]idgen.ID),
		siteMap:     make(map[string]map[idgen.ID]SiteWarehouse),
		bins:        make(map[idgen.ID]WarehouseBin),
		binByCode:   make(map[string]idgen.ID),
		states:      make(map[whSKUKey]SKUSupplyState),
		ledgers:     make(map[whSKUKey]SupplyLedger),
		quotas:      make(map[quotaKey]FuturesQuotaLedger),
		quotaByIdem: make(map[string]quotaKey),
		quotaByRef:  make(map[string]quotaKey),
		lots:        make(map[idgen.ID]StockLot),
		lotByCert:   make(map[certKey]idgen.ID),
		lotsByIdem:  make(map[string][]idgen.ID),
		lotRefUsed:  make(map[string]bool),
	}
}

func (m *MemoryRepository) ListWarehouses(_ context.Context, siteCode string) ([]Warehouse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Warehouse, 0)
	for _, w := range m.warehouses {
		sites := m.sitesForWarehouseLocked(w.ID)
		if siteCode != "" {
			matched := false
			for _, s := range sites {
				if s.SiteCode == siteCode && s.IsEnabled {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
		}
		cp := w
		cp.MappedSites = sites
		out = append(out, cp)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (m *MemoryRepository) GetWarehouse(_ context.Context, whID idgen.ID) (Warehouse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	w, ok := m.warehouses[whID]
	if !ok {
		return Warehouse{}, ErrNotFound
	}
	w.MappedSites = m.sitesForWarehouseLocked(whID)
	return w, nil
}

func (m *MemoryRepository) ListWarehouseSites(_ context.Context, whID idgen.ID) ([]SiteWarehouse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sitesForWarehouseLocked(whID), nil
}

func (m *MemoryRepository) sitesForWarehouseLocked(whID idgen.ID) []SiteWarehouse {
	out := make([]SiteWarehouse, 0)
	for _, wm := range m.siteMap {
		if sw, ok := wm[whID]; ok {
			out = append(out, sw)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SiteCode < out[j].SiteCode })
	return out
}

func (m *MemoryRepository) CreateWarehouse(_ context.Context, wh Warehouse, siteMapping *SiteWarehouse, actor string) (Warehouse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.whByCode[wh.WarehouseCode]; exists {
		return Warehouse{}, fmt.Errorf("%w: warehouse_code %q already exists", ErrConflict, wh.WarehouseCode)
	}
	now := time.Now().UTC()
	wh.CreateBy = actor
	wh.UpdateBy = actor
	wh.CreatedAt = now
	wh.UpdatedAt = now
	m.warehouses[wh.ID] = wh
	m.whByCode[wh.WarehouseCode] = wh.ID
	if siteMapping != nil {
		m.upsertSiteLocked(*siteMapping, actor, now)
	}
	wh.MappedSites = m.sitesForWarehouseLocked(wh.ID)
	return wh, nil
}

func (m *MemoryRepository) UpsertSiteWarehouse(_ context.Context, mapping SiteWarehouse, actor string) (SiteWarehouse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.warehouses[mapping.WarehouseID]; !ok {
		return SiteWarehouse{}, ErrNotFound
	}
	now := time.Now().UTC()
	return m.upsertSiteLocked(mapping, actor, now), nil
}

func (m *MemoryRepository) upsertSiteLocked(mapping SiteWarehouse, actor string, now time.Time) SiteWarehouse {
	if m.siteMap[mapping.SiteCode] == nil {
		m.siteMap[mapping.SiteCode] = make(map[idgen.ID]SiteWarehouse)
	}
	if mapping.IsDefault {
		for whID, existing := range m.siteMap[mapping.SiteCode] {
			if whID != mapping.WarehouseID && existing.IsDefault {
				existing.IsDefault = false
				existing.UpdateBy = actor
				existing.UpdatedAt = now
				m.siteMap[mapping.SiteCode][whID] = existing
			}
		}
	}
	if prev, ok := m.siteMap[mapping.SiteCode][mapping.WarehouseID]; ok {
		mapping.CreateBy = prev.CreateBy
		mapping.CreatedAt = prev.CreatedAt
	} else {
		mapping.CreateBy = actor
		mapping.CreatedAt = now
	}
	mapping.UpdateBy = actor
	mapping.UpdatedAt = now
	m.siteMap[mapping.SiteCode][mapping.WarehouseID] = mapping
	return mapping
}

func (m *MemoryRepository) ListBins(_ context.Context, whID idgen.ID, includeDisabled bool) ([]WarehouseBin, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]WarehouseBin, 0)
	for _, b := range m.bins {
		if b.WarehouseID != whID {
			continue
		}
		if !includeDisabled && !b.IsEnabled {
			continue
		}
		b.ActiveLotCount = m.activeLotsInBinLocked(b.ID)
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].BinCode < out[j].BinCode })
	return out, nil
}

func (m *MemoryRepository) CreateBin(_ context.Context, bin WarehouseBin, actor string) (WarehouseBin, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	wh, ok := m.warehouses[bin.WarehouseID]
	if !ok {
		return WarehouseBin{}, ErrNotFound
	}
	if !wh.IsEnabled {
		return WarehouseBin{}, ErrWarehouseDisabled
	}
	key := fmt.Sprintf("%d:%s", bin.WarehouseID, bin.BinCode)
	if _, exists := m.binByCode[key]; exists {
		return WarehouseBin{}, fmt.Errorf("%w: bin_code %q already exists in this warehouse", ErrConflict, bin.BinCode)
	}
	now := time.Now().UTC()
	bin.IsEnabled = true
	bin.CreateBy = actor
	bin.UpdateBy = actor
	bin.CreatedAt = now
	bin.UpdatedAt = now
	m.bins[bin.ID] = bin
	m.binByCode[key] = bin.ID
	return bin, nil
}

func (m *MemoryRepository) UpdateBin(_ context.Context, whID, binID idgen.ID, req UpdateBinRequest, actor string) (WarehouseBin, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.bins[binID]
	if !ok || b.WarehouseID != whID {
		return WarehouseBin{}, ErrNotFound
	}
	activeCount := m.activeLotsInBinLocked(binID)
	if req.ZoneLabel != nil {
		z := normalizeCode(*req.ZoneLabel, 32)
		if z == "" {
			return WarehouseBin{}, fmt.Errorf("%w: invalid zone_label", ErrInvalidInput)
		}
		b.ZoneLabel = z
	}
	if req.Description != nil {
		d := strings.TrimSpace(*req.Description)
		if len(d) > 255 {
			return WarehouseBin{}, fmt.Errorf("%w: description max 255 chars", ErrInvalidInput)
		}
		b.Description = d
	}
	if req.IsEnabled != nil {
		if !b.IsEnabled && *req.IsEnabled {
			return WarehouseBin{}, fmt.Errorf("%w: retired bin cannot be re-enabled; disabled bin_code is permanently retired", ErrConflict)
		}
		if !*req.IsEnabled && activeCount > 0 {
			return WarehouseBin{}, ErrBinNotEmpty
		}
		b.IsEnabled = *req.IsEnabled
	}
	b.UpdateBy = actor
	b.UpdatedAt = time.Now().UTC()
	m.bins[binID] = b
	b.ActiveLotCount = activeCount
	return b, nil
}

func (m *MemoryRepository) activeLotsInBinLocked(binID idgen.ID) int64 {
	var cnt int64
	for _, lot := range m.lots {
		if lot.BinID == binID && isActiveLotStatus(lot.Status) {
			cnt++
		}
	}
	return cnt
}

func (m *MemoryRepository) loadSKULocked(ctx context.Context, whID, skuID idgen.ID, scope OperatorScope) (SKUBasic, error) {
	wh, ok := m.warehouses[whID]
	if !ok {
		return SKUBasic{}, ErrNotFound
	}
	if !wh.IsEnabled {
		return SKUBasic{}, ErrWarehouseDisabled
	}
	if m.catalogRepo == nil {
		return SKUBasic{}, ErrNotFound
	}
	sku, err := m.catalogRepo.GetSKUByID(ctx, skuID)
	if err != nil {
		return SKUBasic{}, ErrNotFound
	}
	if !scope.CanAccessOwnerSite(sku.OwnerSiteCode) {
		return SKUBasic{}, adminauth.ErrSiteForbidden
	}
	if sku.OwnerSiteCode != "GLOBAL" {
		sm := m.siteMap[sku.OwnerSiteCode]
		sw, ok := sm[whID]
		if !ok || !sw.IsEnabled {
			return SKUBasic{}, ErrSKUSiteMismatch
		}
	}
	return SKUBasic{
		ID:            sku.ID,
		SKUCode:       sku.SKUCode,
		OwnerSiteCode: sku.OwnerSiteCode,
		IPCode:        sku.IPCode,
		SKUType:       sku.SKUType,
		DisplayName:   sku.DisplayName,
		GradeEntity:   sku.GradeEntity,
		GradeScore:    sku.GradeScore,
		GradeLabel:    sku.GradeLabel,
	}, nil
}

func (m *MemoryRepository) ensureStateAndLedgerLocked(whID, skuID idgen.ID, actor string, now time.Time) (SKUSupplyState, SupplyLedger) {
	k := whSKUKey{whID: whID, skuID: skuID}
	st, ok := m.states[k]
	if !ok {
		st = SKUSupplyState{WarehouseID: whID, SKUID: skuID, Version: 1, UpdateBy: actor, UpdatedAt: now}
		m.states[k] = st
	}
	l, ok := m.ledgers[k]
	if !ok {
		l = SupplyLedger{WarehouseID: whID, SKUID: skuID, Version: 1, UpdateBy: actor, UpdatedAt: now}
		m.ledgers[k] = l
	}
	return st, l
}

func (m *MemoryRepository) RecordSpotIntakeTx(ctx context.Context, p SpotIntakeParams) (IntakeReceipt, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	bin, ok := m.bins[p.BinID]
	if !ok || bin.WarehouseID != p.WarehouseID || !bin.IsEnabled {
		return IntakeReceipt{}, ErrBinDisabled
	}
	sku, err := m.loadSKULocked(ctx, p.WarehouseID, p.SKUID, p.Scope)
	if err != nil {
		return IntakeReceipt{}, err
	}
	if err := validateSpotCertsForSKU(sku, p.Qty, p.CertNumbers); err != nil {
		return IntakeReceipt{}, err
	}

	if _, crossMode := m.quotaByIdem[p.IdempotencyKey]; crossMode {
		return IntakeReceipt{}, ErrIdempotencyMismatch
	}
	if existingIDs, ok := m.lotsByIdem[p.IdempotencyKey]; ok && len(existingIDs) > 0 {
		existing := make([]StockLot, 0, len(existingIDs))
		for _, id := range existingIDs {
			existing = append(existing, m.lots[id])
		}
		if !matchSpotReplay(existing, p) {
			return IntakeReceipt{}, ErrIdempotencyMismatch
		}
		k := whSKUKey{whID: p.WarehouseID, skuID: p.SKUID}
		st := m.states[k]
		l := m.ledgers[k]
		return IntakeReceipt{
			Mode:               IntakeModeSpot,
			Replayed:           true,
			WarehouseID:        p.WarehouseID,
			SKUID:              p.SKUID,
			IntakeRef:          p.IntakeRef,
			IdempotencyKey:     p.IdempotencyKey,
			Qty:                p.Qty,
			AllocatedToPoolQty: existing[0].AllocatedToPoolQty,
			State:              st,
			Ledger:             &l,
			Lots:               existing,
		}, nil
	}

	refKey := fmt.Sprintf("%d:%s", p.WarehouseID, p.IntakeRef)
	if m.lotRefUsed[refKey] {
		return IntakeReceipt{}, ErrIntakeRefConflict
	}

	// Pre-check global cert uniqueness before mutating state
	if sku.SKUType == catalog.SKUTypeGradedCard {
		ge := *sku.GradeEntity
		for _, cert := range p.CertNumbers {
			if _, exists := m.lotByCert[certKey{entity: ge, cert: normalizeCertNumber(cert)}]; exists {
				return IntakeReceipt{}, ErrDuplicateCert
			}
		}
	}

	now := time.Now().UTC()
	st, ledger := m.ensureStateAndLedgerLocked(p.WarehouseID, p.SKUID, p.Actor, now)
	row := ledger.ToKernelRow()
	row, err = row.IntakeSpot(p.Qty)
	if err != nil {
		return IntakeReceipt{}, mapKernelSupplyErr(err)
	}
	if p.AllocateToPoolQty > 0 {
		row, err = row.AllocateToPool(p.AllocateToPoolQty)
		if err != nil {
			return IntakeReceipt{}, mapKernelSupplyErr(err)
		}
	}
	if err := row.ValidateConservation(); err != nil {
		return IntakeReceipt{}, mapKernelSupplyErr(err)
	}

	nextLedger := FromKernelRow(row)
	nextLedger.UpdateBy = p.Actor
	nextLedger.UpdatedAt = now
	m.ledgers[whSKUKey{whID: p.WarehouseID, skuID: p.SKUID}] = nextLedger

	inserted := make([]StockLot, 0, p.Qty)
	lotIDs := make([]idgen.ID, 0, p.Qty)
	for i := int64(0); i < p.Qty; i++ {
		var gePtr, certPtr *string
		if sku.SKUType == catalog.SKUTypeGradedCard {
			ge := *sku.GradeEntity
			c := normalizeCertNumber(p.CertNumbers[i])
			gePtr = &ge
			certPtr = &c
			m.lotByCert[certKey{entity: ge, cert: c}] = p.LotIDs[i]
		}
		lot := StockLot{
			ID:                 p.LotIDs[i],
			WarehouseID:        p.WarehouseID,
			SKUID:              p.SKUID,
			BinID:              p.BinID,
			BinCode:            bin.BinCode,
			SKUCode:            sku.SKUCode,
			SKUDisplayName:     sku.DisplayName,
			SKUOwnerSiteCode:   sku.OwnerSiteCode,
			GradeEntity:        gePtr,
			CertNumber:         certPtr,
			IntakeRef:          p.IntakeRef,
			IdempotencyKey:     p.IdempotencyKey,
			UnitSeq:            uint32(i + 1),
			AllocatedToPoolQty: p.AllocateToPoolQty,
			CostCurrency:       p.CostCurrency,
			UnitCostMinor:      p.UnitCostMinor,
			CostPrecision:      p.CostPrecision,
			Status:             LotStatusInStock,
			CreateBy:           p.Actor,
			CreatedAt:          now,
			UpdatedAt:          now,
		}
		m.lots[lot.ID] = lot
		inserted = append(inserted, lot)
		lotIDs = append(lotIDs, lot.ID)
	}
	m.lotsByIdem[p.IdempotencyKey] = lotIDs
	m.lotRefUsed[refKey] = true

	return IntakeReceipt{
		Mode:               IntakeModeSpot,
		Replayed:           false,
		WarehouseID:        p.WarehouseID,
		SKUID:              p.SKUID,
		IntakeRef:          p.IntakeRef,
		IdempotencyKey:     p.IdempotencyKey,
		Qty:                p.Qty,
		AllocatedToPoolQty: p.AllocateToPoolQty,
		State:              st,
		Ledger:             &nextLedger,
		Lots:               inserted,
	}, nil
}

func (m *MemoryRepository) RecordQuotaIntakeTx(ctx context.Context, p QuotaIntakeParams) (IntakeReceipt, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if _, err := m.loadSKULocked(ctx, p.WarehouseID, p.SKUID, p.Scope); err != nil {
		return IntakeReceipt{}, err
	}
	if _, crossMode := m.lotsByIdem[p.IdempotencyKey]; crossMode {
		return IntakeReceipt{}, ErrIdempotencyMismatch
	}

	if qk, ok := m.quotaByIdem[p.IdempotencyKey]; ok {
		existing := m.quotas[qk]
		if !matchQuotaReplay(existing, p) {
			return IntakeReceipt{}, ErrIdempotencyMismatch
		}
		st := m.states[whSKUKey{whID: p.WarehouseID, skuID: p.SKUID}]
		return IntakeReceipt{
			Mode:           IntakeModePreorderQuota,
			Replayed:       true,
			WarehouseID:    p.WarehouseID,
			SKUID:          p.SKUID,
			IntakeRef:      p.IntakeRef,
			IdempotencyKey: p.IdempotencyKey,
			Qty:            p.Qty,
			State:          st,
			Quota:          &existing,
		}, nil
	}

	refKey := fmt.Sprintf("%d:%s", p.WarehouseID, p.IntakeRef)
	if _, exists := m.quotaByRef[refKey]; exists {
		return IntakeReceipt{}, ErrIntakeRefConflict
	}

	now := time.Now().UTC()
	st, _ := m.ensureStateAndLedgerLocked(p.WarehouseID, p.SKUID, p.Actor, now)
	nextRev := st.LatestQuotaRevision + 1
	st.LatestQuotaRevision = nextRev
	st.Version++
	st.UpdateBy = p.Actor
	st.UpdatedAt = now
	m.states[whSKUKey{whID: p.WarehouseID, skuID: p.SKUID}] = st

	qk := quotaKey{whID: p.WarehouseID, skuID: p.SKUID, rev: nextRev}
	q := FuturesQuotaLedger{
		WarehouseID:     p.WarehouseID,
		SKUID:           p.SKUID,
		SupplyRevision:  nextRev,
		IntakeRef:       p.IntakeRef,
		IdempotencyKey:  p.IdempotencyKey,
		QuotaTotal:      p.Qty,
		QuotaAvailable:  p.Qty,
		BudgetCurrency:  p.BudgetCurrency,
		MaxBudgetMinor:  p.MaxBudgetMinor,
		BudgetPrecision: p.BudgetPrecision,
		Status:          QuotaStatusActive,
		Version:         1,
		CreateBy:        p.Actor,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	m.quotas[qk] = q
	m.quotaByIdem[p.IdempotencyKey] = qk
	m.quotaByRef[refKey] = qk

	return IntakeReceipt{
		Mode:           IntakeModePreorderQuota,
		Replayed:       false,
		WarehouseID:    p.WarehouseID,
		SKUID:          p.SKUID,
		IntakeRef:      p.IntakeRef,
		IdempotencyKey: p.IdempotencyKey,
		Qty:            p.Qty,
		State:          st,
		Quota:          &q,
	}, nil
}

func (m *MemoryRepository) AdjustPoolAllocationTx(ctx context.Context, p AdjustAllocationParams) (SupplyLedger, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if _, err := m.loadSKULocked(ctx, p.WarehouseID, p.SKUID, p.Scope); err != nil {
		return SupplyLedger{}, err
	}
	now := time.Now().UTC()
	_, ledger := m.ensureStateAndLedgerLocked(p.WarehouseID, p.SKUID, p.Actor, now)

	row := ledger.ToKernelRow()
	var err error
	switch p.Direction {
	case AllocDirectionAllocate:
		row, err = row.AllocateToPool(p.Qty)
	case AllocDirectionRecall:
		row, err = row.RecallFromPool(p.Qty)
		if err == nil && row.PoolAllocatedAvailable <= supply.LowStockHardStopThreshold && p.PoolChecker != nil {
			active, checkErr := p.PoolChecker.HasActivePools(ctx, nil, p.WarehouseID, p.SKUID)
			if checkErr != nil {
				return SupplyLedger{}, checkErr
			}
			if active {
				return SupplyLedger{}, ErrActivePoolExists
			}
		}
	default:
		return SupplyLedger{}, fmt.Errorf("%w: unsupported allocation direction %q", ErrInvalidInput, p.Direction)
	}
	if err != nil {
		return SupplyLedger{}, mapKernelSupplyErr(err)
	}
	next := FromKernelRow(row)
	next.UpdateBy = p.Actor
	next.UpdatedAt = now
	m.ledgers[whSKUKey{whID: p.WarehouseID, skuID: p.SKUID}] = next
	return next, nil
}

func (m *MemoryRepository) SelectSupplySourceTx(ctx context.Context, p SelectSupplyParams) (SelectSupplyResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if _, err := m.loadSKULocked(ctx, p.WarehouseID, p.SKUID, p.Scope); err != nil {
		return SelectSupplyResult{}, err
	}
	now := time.Now().UTC()
	st, ledger := m.ensureStateAndLedgerLocked(p.WarehouseID, p.SKUID, p.Actor, now)

	switch p.SelectedSource {
	case SupplySourceInVault:
		if p.ActiveQuotaRevision != 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: active_quota_revision must be 0 when selected_source is IN_VAULT", ErrInvalidInput)
		}
		if ledger.PhysicalOnHand <= 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: cannot select IN_VAULT with zero physical stock", ErrInsufficientStock)
		}
	case SupplySourcePreorderQuota:
		if p.ActiveQuotaRevision == 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: active_quota_revision is required when selected_source is PREORDER_QUOTA", ErrInvalidInput)
		}
		q, ok := m.quotas[quotaKey{whID: p.WarehouseID, skuID: p.SKUID, rev: p.ActiveQuotaRevision}]
		if !ok {
			return SelectSupplyResult{}, fmt.Errorf("%w: quota revision %d not found", ErrNotFound, p.ActiveQuotaRevision)
		}
		if q.Status != QuotaStatusActive {
			return SelectSupplyResult{}, fmt.Errorf("%w: quota revision %d is closed", ErrConflict, p.ActiveQuotaRevision)
		}
		if q.ComputeAvailable() <= 0 {
			return SelectSupplyResult{}, fmt.Errorf("%w: quota revision %d exhausted", ErrInsufficientStock, p.ActiveQuotaRevision)
		}
	default:
		return SelectSupplyResult{}, fmt.Errorf("%w: invalid selected_source %q", ErrInvalidInput, p.SelectedSource)
	}

	isSwitch := st.SelectedSource != nil &&
		(*st.SelectedSource != p.SelectedSource ||
			(p.SelectedSource == SupplySourcePreorderQuota && st.ActiveQuotaRevision != p.ActiveQuotaRevision))
	if isSwitch && p.PoolChecker != nil {
		active, checkErr := p.PoolChecker.HasActivePools(ctx, nil, p.WarehouseID, p.SKUID)
		if checkErr != nil {
			return SelectSupplyResult{}, checkErr
		}
		if active {
			return SelectSupplyResult{}, ErrActivePoolExists
		}
	}

	before := st
	src := p.SelectedSource
	st.SelectedSource = &src
	st.ActiveQuotaRevision = p.ActiveQuotaRevision
	st.Version++
	st.UpdateBy = p.Actor
	st.UpdatedAt = now
	m.states[whSKUKey{whID: p.WarehouseID, skuID: p.SKUID}] = st

	return SelectSupplyResult{Before: &before, After: st, Ledger: ledger}, nil
}

func (m *MemoryRepository) ListInventorySummaries(ctx context.Context, whID idgen.ID, skuID *idgen.ID) ([]SKUInventorySummary, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	out := make([]SKUInventorySummary, 0)
	for k, st := range m.states {
		if k.whID != whID {
			continue
		}
		if skuID != nil && k.skuID != *skuID {
			continue
		}
		sku, err := m.catalogRepo.GetSKUByID(ctx, k.skuID)
		if err != nil {
			continue
		}
		ledger := m.ledgers[k]
		quotas := make([]FuturesQuotaLedger, 0)
		for qk, q := range m.quotas {
			if qk.whID == whID && qk.skuID == k.skuID {
				q.QuotaAvailable = q.ComputeAvailable()
				quotas = append(quotas, q)
			}
		}
		sort.Slice(quotas, func(i, j int) bool { return quotas[i].SupplyRevision > quotas[j].SupplyRevision })
		ready, reason := EvaluatePoolPublishReadiness(st, ledger, quotas)
		out = append(out, SKUInventorySummary{
			SKUID:                  sku.ID,
			SKUCode:                sku.SKUCode,
			OwnerSiteCode:          sku.OwnerSiteCode,
			IPCode:                 sku.IPCode,
			SKUType:                sku.SKUType,
			DisplayName:            sku.DisplayName,
			GradeEntity:            sku.GradeEntity,
			GradeScore:             sku.GradeScore,
			GradeLabel:             sku.GradeLabel,
			State:                  st,
			Ledger:                 ledger,
			Quotas:                 quotas,
			PoolPublishReady:       ready,
			PoolPublishBlockReason: reason,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SKUID < out[j].SKUID })
	return out, nil
}

func (m *MemoryRepository) ListInventorySummariesBySKUs(ctx context.Context, whID idgen.ID, skuIDs []idgen.ID) ([]SKUInventorySummary, error) {
	if len(skuIDs) == 0 {
		return []SKUInventorySummary{}, nil
	}
	want := make(map[idgen.ID]bool, len(skuIDs))
	for _, id := range skuIDs {
		want[id] = true
	}
	all, err := m.ListInventorySummaries(ctx, whID, nil)
	if err != nil {
		return nil, err
	}
	out := make([]SKUInventorySummary, 0, len(skuIDs))
	for _, item := range all {
		if want[item.SKUID] {
			out = append(out, item)
		}
	}
	return out, nil
}

func (m *MemoryRepository) ListMaxInStockCostsBySKUs(_ context.Context, whID idgen.ID, skuIDs []idgen.ID) (map[idgen.ID][]MaxInStockCostGroup, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[idgen.ID][]MaxInStockCostGroup, len(skuIDs))
	if len(skuIDs) == 0 {
		return out, nil
	}
	want := make(map[idgen.ID]bool, len(skuIDs))
	for _, id := range skuIDs {
		want[id] = true
	}
	type cKey struct {
		skuID idgen.ID
		ccy   string
		prec  uint8
	}
	maxMap := make(map[cKey]uint64)
	for _, lot := range m.lots {
		if lot.WarehouseID != whID || lot.Status != LotStatusInStock || !want[lot.SKUID] {
			continue
		}
		k := cKey{skuID: lot.SKUID, ccy: lot.CostCurrency, prec: lot.CostPrecision}
		if lot.UnitCostMinor > maxMap[k] {
			maxMap[k] = lot.UnitCostMinor
		}
	}
	for k, maxAmt := range maxMap {
		out[k.skuID] = append(out[k.skuID], MaxInStockCostGroup{
			SKUID:         k.skuID,
			CostCurrency:  k.ccy,
			CostPrecision: k.prec,
			MaxUnitMinor:  maxAmt,
		})
	}
	return out, nil
}

func (m *MemoryRepository) ListLotsBySKU(_ context.Context, whID, skuID idgen.ID, status string, limit int) ([]StockLot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	wantStatus := strings.ToUpper(strings.TrimSpace(status))
	out := make([]StockLot, 0)
	for _, lot := range m.lots {
		if lot.WarehouseID != whID || lot.SKUID != skuID {
			continue
		}
		if wantStatus != "" && wantStatus != "ALL" && string(lot.Status) != wantStatus {
			continue
		}
		out = append(out, lot)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (m *MemoryRepository) LookupLotByCert(_ context.Context, whID idgen.ID, gradeEntity, certNumber string) (StockLot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	lotID, ok := m.lotByCert[certKey{entity: gradeEntity, cert: normalizeCertNumber(certNumber)}]
	if !ok {
		return StockLot{}, ErrNotFound
	}
	lot := m.lots[lotID]
	if lot.WarehouseID != whID {
		return StockLot{}, ErrNotFound
	}
	return lot, nil
}

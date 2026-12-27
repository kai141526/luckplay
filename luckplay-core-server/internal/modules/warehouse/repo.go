package warehouse

import (
	"context"

	"luckplay-core-server/internal/platform/idgen"
)

type SpotIntakeParams struct {
	WarehouseID       idgen.ID
	SKUID             idgen.ID
	BinID             idgen.ID
	IntakeRef         string
	IdempotencyKey    string
	Qty               int64
	AllocateToPoolQty int64
	CertNumbers       []string
	CostCurrency      string
	UnitCostMinor     uint64
	CostPrecision     uint8
	LotIDs            []idgen.ID
	Actor             string
	Scope             OperatorScope
}

type QuotaIntakeParams struct {
	WarehouseID     idgen.ID
	SKUID           idgen.ID
	IntakeRef       string
	IdempotencyKey  string
	Qty             int64
	BudgetCurrency  string
	MaxBudgetMinor  uint64
	BudgetPrecision uint8
	Actor           string
	Scope           OperatorScope
}

type AdjustAllocationParams struct {
	WarehouseID idgen.ID
	SKUID       idgen.ID
	Direction   AllocationDirection
	Qty         int64
	Actor       string
	Scope       OperatorScope
	PoolChecker ActivePoolChecker
}

type SelectSupplyParams struct {
	WarehouseID         idgen.ID
	SKUID               idgen.ID
	SelectedSource      SupplySource
	ActiveQuotaRevision uint32
	Actor               string
	Scope               OperatorScope
	PoolChecker         ActivePoolChecker
}

type SelectSupplyResult struct {
	Before *SKUSupplyState
	After  SKUSupplyState
	Ledger SupplyLedger
}

type Repository interface {
	ListWarehouses(ctx context.Context, siteCode string) ([]Warehouse, error)
	GetWarehouse(ctx context.Context, whID idgen.ID) (Warehouse, error)
	CreateWarehouse(ctx context.Context, wh Warehouse, siteMapping *SiteWarehouse, actor string) (Warehouse, error)
	UpsertSiteWarehouse(ctx context.Context, mapping SiteWarehouse, actor string) (SiteWarehouse, error)
	ListWarehouseSites(ctx context.Context, whID idgen.ID) ([]SiteWarehouse, error)

	ListBins(ctx context.Context, whID idgen.ID, includeDisabled bool) ([]WarehouseBin, error)
	CreateBin(ctx context.Context, bin WarehouseBin, actor string) (WarehouseBin, error)
	UpdateBin(ctx context.Context, whID, binID idgen.ID, req UpdateBinRequest, actor string) (WarehouseBin, error)

	RecordSpotIntakeTx(ctx context.Context, p SpotIntakeParams) (IntakeReceipt, error)
	RecordQuotaIntakeTx(ctx context.Context, p QuotaIntakeParams) (IntakeReceipt, error)
	AdjustPoolAllocationTx(ctx context.Context, p AdjustAllocationParams) (SupplyLedger, error)
	SelectSupplySourceTx(ctx context.Context, p SelectSupplyParams) (SelectSupplyResult, error)

	ListInventorySummaries(ctx context.Context, whID idgen.ID, skuID *idgen.ID) ([]SKUInventorySummary, error)
	ListInventorySummariesBySKUs(ctx context.Context, whID idgen.ID, skuIDs []idgen.ID) ([]SKUInventorySummary, error)
	ListMaxInStockCostsBySKUs(ctx context.Context, whID idgen.ID, skuIDs []idgen.ID) (map[idgen.ID][]MaxInStockCostGroup, error)
	ListLotsBySKU(ctx context.Context, whID, skuID idgen.ID, status string, limit int) ([]StockLot, error)
	LookupLotByCert(ctx context.Context, whID idgen.ID, gradeEntity, certNumber string) (StockLot, error)
}

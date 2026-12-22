package warehouse

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/supply"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/platform/idgen"
)

var (
	ErrInvalidInput            = errors.New("invalid warehouse input")
	ErrNotFound                = errors.New("warehouse resource not found")
	ErrConflict                = errors.New("warehouse resource conflict")
	ErrBinNotEmpty             = errors.New("bin still contains active or in-transit stock lots and cannot be disabled")
	ErrDuplicateCert           = errors.New("duplicate grading certificate number already exists in vault")
	ErrIdempotencyMismatch     = errors.New("idempotency_key already used with a different payload")
	ErrIntakeRefConflict       = errors.New("intake_ref already exists in this warehouse")
	ErrActivePoolExists        = errors.New("active pool versions reference this SKU in this warehouse; stop pools before changing supply")
	ErrSupplySourceNotSelected = errors.New("SKU supply source is not explicitly selected (T0-4)")
	ErrInsufficientStock       = errors.New("insufficient stock or quota")
	ErrWarehouseDisabled       = errors.New("warehouse is disabled")
	ErrBinDisabled             = errors.New("bin is disabled or does not belong to this warehouse")
	ErrSKUSiteMismatch         = errors.New("SKU owner site is not mapped to this warehouse")
)

const MaxIntakeBatchQty = 500

type SupplySource string

const (
	SupplySourceInVault       SupplySource = "IN_VAULT"
	SupplySourcePreorderQuota SupplySource = "PREORDER_QUOTA"
)

type IntakeMode string

const (
	IntakeModeSpot          IntakeMode = "SPOT"
	IntakeModePreorderQuota IntakeMode = "PREORDER_QUOTA"
)

type AllocationDirection string

const (
	AllocDirectionAllocate AllocationDirection = "ALLOCATE"
	AllocDirectionRecall   AllocationDirection = "RECALL"
)

type QuotaStatus string

const (
	QuotaStatusActive QuotaStatus = "ACTIVE"
	QuotaStatusClosed QuotaStatus = "CLOSED"
)

type LotStatus string

const (
	LotStatusInStock     LotStatus = "IN_STOCK"
	LotStatusPreReserved LotStatus = "PRE_RESERVED"
	LotStatusGranted     LotStatus = "GRANTED"
	LotStatusLockedShip  LotStatus = "LOCKED_SHIP"
	LotStatusShippedOut  LotStatus = "SHIPPED_OUT"
	LotStatusWrittenOff  LotStatus = "WRITTEN_OFF"
)

// DBTX is satisfied by both *sql.DB and *sql.Tx so Layer-4 pool checks execute on the caller's
// open transaction (strict T0-1 Layer 3 -> Layer 4 lock order, zero connection-pool deadlock).
type DBTX interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// ActivePoolChecker is implemented by the S2.3 pool module to block unsafe supply source switches
// or recalling spot stock below the low-stock hard-stop threshold while active pools reference the SKU.
// When called from a MySQL repository transaction, q is the active *sql.Tx.
type ActivePoolChecker interface {
	HasActivePools(ctx context.Context, q DBTX, warehouseID, skuID idgen.ID) (bool, error)
}

type NoopActivePoolChecker struct{}

func (NoopActivePoolChecker) HasActivePools(context.Context, DBTX, idgen.ID, idgen.ID) (bool, error) {
	return false, nil
}

// OperatorScope carries site-level authorization into transactional repository checks
// so non-super-admin operators cannot access or mutate another site's private SKUs in a shared warehouse.
type OperatorScope struct {
	IsSuperAdmin bool
	AllowedSites map[string]struct{}
}

func (s OperatorScope) CanAccessOwnerSite(ownerSiteCode string) bool {
	code := strings.ToUpper(strings.TrimSpace(ownerSiteCode))
	if code == "GLOBAL" || s.IsSuperAdmin {
		return true
	}
	if _, all := s.AllowedSites["*"]; all {
		return true
	}
	_, ok := s.AllowedSites[code]
	return ok
}

type Warehouse struct {
	ID            idgen.ID        `json:"id"`
	WarehouseCode string          `json:"warehouse_code"`
	WarehouseName string          `json:"warehouse_name"`
	CountryCode   string          `json:"country_code"`
	IANATimezone  string          `json:"iana_timezone"`
	IsEnabled     bool            `json:"is_enabled"`
	MappedSites   []SiteWarehouse `json:"mapped_sites,omitempty"`
	CreateBy      string          `json:"create_by"`
	UpdateBy      string          `json:"update_by"`
	CreatedAt     time.Time       `json:"created_at"`
	UpdatedAt     time.Time       `json:"updated_at"`
}

type SiteWarehouse struct {
	SiteCode    string    `json:"site_code"`
	WarehouseID idgen.ID  `json:"warehouse_id"`
	IsDefault   bool      `json:"is_default"`
	Priority    int       `json:"priority"`
	IsEnabled   bool      `json:"is_enabled"`
	CreateBy    string    `json:"create_by"`
	UpdateBy    string    `json:"update_by"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type WarehouseBin struct {
	ID             idgen.ID  `json:"id"`
	WarehouseID    idgen.ID  `json:"warehouse_id"`
	BinCode        string    `json:"bin_code"`
	ZoneLabel      string    `json:"zone_label"`
	Description    string    `json:"description"`
	IsEnabled      bool      `json:"is_enabled"`
	ActiveLotCount int64     `json:"active_lot_count"`
	CreateBy       string    `json:"create_by"`
	UpdateBy       string    `json:"update_by"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type SKUSupplyState struct {
	WarehouseID         idgen.ID      `json:"warehouse_id"`
	SKUID               idgen.ID      `json:"sku_id"`
	SelectedSource      *SupplySource `json:"selected_source"`
	ActiveQuotaRevision uint32        `json:"active_quota_revision"`
	LatestQuotaRevision uint32        `json:"latest_quota_revision"`
	Version             uint64        `json:"version"`
	UpdateBy            string        `json:"update_by"`
	UpdatedAt           time.Time     `json:"updated_at"`
}

type SupplyLedger struct {
	WarehouseID            idgen.ID  `json:"warehouse_id"`
	SKUID                  idgen.ID  `json:"sku_id"`
	PhysicalOnHand         int64     `json:"physical_on_hand"`
	Unallocated            int64     `json:"unallocated"`
	PoolAllocatedAvailable int64     `json:"pool_allocated_available"`
	OrderPreReserved       int64     `json:"order_pre_reserved"`
	GrantedShippable       int64     `json:"granted_shippable"`
	LockedInTransferOrShip int64     `json:"locked_in_transfer_or_ship"`
	Version                uint64    `json:"version"`
	UpdateBy               string    `json:"update_by"`
	UpdatedAt              time.Time `json:"updated_at"`
}

func (l SupplyLedger) ToKernelRow() supply.SupplyRow {
	return supply.SupplyRow{
		WarehouseID:            int64(l.WarehouseID),
		SKUId:                  int64(l.SKUID),
		PhysicalOnHand:         l.PhysicalOnHand,
		Unallocated:            l.Unallocated,
		PoolAllocatedAvailable: l.PoolAllocatedAvailable,
		OrderPreReserved:       l.OrderPreReserved,
		GrantedShippable:       l.GrantedShippable,
		LockedInTransferOrShip: l.LockedInTransferOrShip,
		Version:                int64(l.Version),
	}
}

func FromKernelRow(r supply.SupplyRow) SupplyLedger {
	return SupplyLedger{
		WarehouseID:            idgen.ID(r.WarehouseID),
		SKUID:                  idgen.ID(r.SKUId),
		PhysicalOnHand:         r.PhysicalOnHand,
		Unallocated:            r.Unallocated,
		PoolAllocatedAvailable: r.PoolAllocatedAvailable,
		OrderPreReserved:       r.OrderPreReserved,
		GrantedShippable:       r.GrantedShippable,
		LockedInTransferOrShip: r.LockedInTransferOrShip,
		Version:                uint64(r.Version),
	}
}

type FuturesQuotaLedger struct {
	WarehouseID     idgen.ID    `json:"warehouse_id"`
	SKUID           idgen.ID    `json:"sku_id"`
	SupplyRevision  uint32      `json:"supply_revision"`
	IntakeRef       string      `json:"intake_ref"`
	IdempotencyKey  string      `json:"idempotency_key"`
	QuotaTotal      int64       `json:"quota_total"`
	QuotaReserved   int64       `json:"quota_reserved"`
	QuotaGranted    int64       `json:"quota_granted"`
	QuotaFulfilled  int64       `json:"quota_fulfilled"`
	QuotaAvailable  int64       `json:"quota_available"`
	BudgetCurrency  string      `json:"budget_currency"`
	MaxBudgetMinor  uint64      `json:"max_budget_minor"`
	BudgetPrecision uint8       `json:"budget_precision"`
	Status          QuotaStatus `json:"status"`
	Version         uint64      `json:"version"`
	CreateBy        string      `json:"create_by"`
	CreatedAt       time.Time   `json:"created_at"`
	UpdatedAt       time.Time   `json:"updated_at"`
}

func (q FuturesQuotaLedger) ComputeAvailable() int64 {
	avail := q.QuotaTotal - q.QuotaReserved - q.QuotaGranted - q.QuotaFulfilled
	if avail < 0 {
		return 0
	}
	return avail
}

// StockLot represents a single physical unit inside a warehouse.
// SECURITY (T0-6): CertNumber is restricted to warehouse operators (:9443) and MUST NEVER
// be exposed on :9999 public routes or written to audit/app logs.
type StockLot struct {
	ID                   idgen.ID  `json:"id"`
	WarehouseID          idgen.ID  `json:"warehouse_id"`
	SKUID                idgen.ID  `json:"sku_id"`
	BinID                idgen.ID  `json:"bin_id"`
	BinCode              string    `json:"bin_code,omitempty"`
	SKUCode              string    `json:"sku_code,omitempty"`
	SKUDisplayName       string    `json:"sku_display_name,omitempty"`
	GradeEntity          *string   `json:"grade_entity,omitempty"`
	CertNumber           *string   `json:"cert_number,omitempty"`
	IntakeRef            string    `json:"intake_ref"`
	IdempotencyKey       string    `json:"idempotency_key"`
	UnitSeq              uint32    `json:"unit_seq"`
	AllocatedToPoolQty   int64     `json:"-"`
	SKUOwnerSiteCode     string    `json:"-"`
	CostCurrency         string    `json:"cost_currency"`
	UnitCostMinor        uint64    `json:"unit_cost_minor"`
	CostPrecision        uint8     `json:"cost_precision"`
	AllocatedVaultItemID *idgen.ID `json:"allocated_vault_item_id,omitempty"`
	Status               LotStatus `json:"status"`
	CreateBy             string    `json:"create_by"`
	CreatedAt            time.Time `json:"created_at"`
	UpdatedAt            time.Time `json:"updated_at"`
}

type SKUBasic struct {
	ID            idgen.ID
	SKUCode       string
	OwnerSiteCode string
	IPCode        string
	SKUType       catalog.SKUType
	DisplayName   string
	GradeEntity   *string
	GradeScore    *uint16
	GradeLabel    *string
}

type SKUInventorySummary struct {
	SKUID                  idgen.ID             `json:"sku_id"`
	SKUCode                string               `json:"sku_code"`
	OwnerSiteCode          string               `json:"owner_site_code"`
	IPCode                 string               `json:"ip_code"`
	SKUType                catalog.SKUType      `json:"sku_type"`
	DisplayName            string               `json:"display_name"`
	GradeEntity            *string              `json:"grade_entity,omitempty"`
	GradeScore             *uint16              `json:"grade_score,omitempty"`
	GradeLabel             *string              `json:"grade_label,omitempty"`
	State                  SKUSupplyState       `json:"state"`
	Ledger                 SupplyLedger         `json:"ledger"`
	Quotas                 []FuturesQuotaLedger `json:"quotas"`
	PoolPublishReady       bool                 `json:"pool_publish_ready"`
	PoolPublishBlockReason string               `json:"pool_publish_block_reason,omitempty"`
}

// EvaluatePoolPublishReadiness enforces T0-4: an unselected SKU (selected_source == NULL)
// is strictly forbidden from pool publishing even when physical stock exists.
func EvaluatePoolPublishReadiness(state SKUSupplyState, ledger SupplyLedger, quotas []FuturesQuotaLedger) (bool, string) {
	if state.SelectedSource == nil {
		return false, "SUPPLY_SOURCE_NOT_SELECTED"
	}
	switch *state.SelectedSource {
	case SupplySourceInVault:
		if ledger.PoolAllocatedAvailable <= supply.LowStockHardStopThreshold {
			return false, "INSUFFICIENT_POOL_ALLOCATED_STOCK"
		}
		return true, ""
	case SupplySourcePreorderQuota:
		if state.ActiveQuotaRevision == 0 {
			return false, "NO_ACTIVE_QUOTA_REVISION"
		}
		for _, q := range quotas {
			if q.SupplyRevision == state.ActiveQuotaRevision {
				if q.Status != QuotaStatusActive {
					return false, "QUOTA_REVISION_CLOSED"
				}
				if q.ComputeAvailable() <= 0 {
					return false, "QUOTA_EXHAUSTED"
				}
				if q.QuotaTotal <= 1 || q.ComputeAvailable() <= 1 {
					return false, "SINGLETON_FORBIDDEN_IN_VENDING"
				}
				return true, ""
			}
		}
		return false, "QUOTA_REVISION_NOT_FOUND"
	default:
		return false, "INVALID_SUPPLY_SOURCE"
	}
}

type MaxInStockCostGroup struct {
	SKUID         idgen.ID
	CostCurrency  string
	CostPrecision uint8
	MaxUnitMinor  uint64
}

type CreateWarehouseRequest struct {
	WarehouseCode string `json:"warehouse_code"`
	WarehouseName string `json:"warehouse_name"`
	CountryCode   string `json:"country_code"`
	IANATimezone  string `json:"iana_timezone"`
	SiteCode      string `json:"site_code,omitempty"`
	IsDefault     *bool  `json:"is_default,omitempty"`
}

type MapSiteWarehouseRequest struct {
	WarehouseID idgen.ID `json:"warehouse_id"`
	IsDefault   bool     `json:"is_default"`
	Priority    int      `json:"priority"`
	IsEnabled   *bool    `json:"is_enabled,omitempty"`
}

type CreateBinRequest struct {
	BinCode     string `json:"bin_code"`
	ZoneLabel   string `json:"zone_label"`
	Description string `json:"description"`
}

type UpdateBinRequest struct {
	ZoneLabel   *string `json:"zone_label,omitempty"`
	Description *string `json:"description,omitempty"`
	IsEnabled   *bool   `json:"is_enabled,omitempty"`
}

type RecordIntakeRequest struct {
	Mode               IntakeMode `json:"mode"`
	SKUID              idgen.ID   `json:"sku_id"`
	BinID              idgen.ID   `json:"bin_id,omitempty"`
	IntakeRef          string     `json:"intake_ref"`
	IdempotencyKey     string     `json:"idempotency_key"`
	Qty                int64      `json:"qty"`
	AllocateToPoolQty  int64      `json:"allocate_to_pool_qty,omitempty"`
	CertNumbers        []string   `json:"cert_numbers,omitempty"`
	CostCurrency       string     `json:"cost_currency,omitempty"`
	UnitCostMinor      uint64     `json:"unit_cost_minor,omitempty"`
	CostPrecision      *uint8     `json:"cost_precision,omitempty"`
	BudgetCurrency     string     `json:"budget_currency,omitempty"`
	MaxBudgetMinor     uint64     `json:"max_budget_minor,omitempty"`
	BudgetPrecision    *uint8     `json:"budget_precision,omitempty"`
}

type IntakeReceipt struct {
	Mode               IntakeMode          `json:"mode"`
	Replayed           bool                `json:"replayed"`
	WarehouseID        idgen.ID            `json:"warehouse_id"`
	SKUID              idgen.ID            `json:"sku_id"`
	IntakeRef          string              `json:"intake_ref"`
	IdempotencyKey     string              `json:"idempotency_key"`
	Qty                int64               `json:"qty"`
	AllocatedToPoolQty int64               `json:"allocated_to_pool_qty,omitempty"`
	State              SKUSupplyState      `json:"state"`
	Ledger             *SupplyLedger       `json:"ledger,omitempty"`
	Quota              *FuturesQuotaLedger `json:"quota,omitempty"`
	Lots               []StockLot          `json:"lots,omitempty"`
}

type AdjustAllocationRequest struct {
	SKUID     idgen.ID            `json:"sku_id"`
	Direction AllocationDirection `json:"direction"`
	Qty       int64               `json:"qty"`
}

type SelectSupplySourceRequest struct {
	SKUID               idgen.ID     `json:"sku_id"`
	SelectedSource      SupplySource `json:"selected_source"`
	ActiveQuotaRevision uint32       `json:"active_quota_revision,omitempty"`
}

type LookupCertRequest struct {
	GradeEntity string `json:"grade_entity"`
	CertNumber  string `json:"cert_number"`
}

func normalizeCertNumber(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

func normalizeCurrency(raw string) (string, bool) {
	c := strings.ToUpper(strings.TrimSpace(raw))
	if len(c) != 3 {
		return "", false
	}
	for i := 0; i < 3; i++ {
		if c[i] < 'A' || c[i] > 'Z' {
			return "", false
		}
	}
	return c, true
}

func normalizeCode(raw string, maxLen int) string {
	s := strings.ToUpper(strings.TrimSpace(raw))
	if len(s) > maxLen {
		return ""
	}
	return s
}

func isActiveLotStatus(st LotStatus) bool {
	return st == LotStatusInStock || st == LotStatusPreReserved || st == LotStatusGranted || st == LotStatusLockedShip
}

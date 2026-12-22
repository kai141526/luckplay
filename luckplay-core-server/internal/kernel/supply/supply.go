package supply

import (
	"errors"
	"math"
	"time"
)

const (
	// LowStockHardStopThreshold equals the max multi-draw batch size (5x).
	// When a spot SKU's PoolAllocatedAvailable drops to <= 5, all active pools using it must hard-stop (T0-4).
	LowStockHardStopThreshold int64 = 5
	SupersededGraceWindow           = 30 * time.Second
)

var (
	ErrInvalidKey               = errors.New("supply: warehouse_id and sku_id must be positive")
	ErrInvalidQuantity          = errors.New("supply: quantity must be positive")
	ErrIntegerOverflow          = errors.New("supply: integer overflow")
	ErrSupplyConservationBroken = errors.New("supply: 5-state physical_on_hand conservation violated (T0-4)")
	ErrInsufficientStock        = errors.New("supply: insufficient stock in source state")
	ErrDualHoldConflict         = errors.New("supply: vault item cannot simultaneously hold physical stock and preorder quota (T0-4)")
	ErrPoolVersionExpired       = errors.New("supply: pool version superseded past 30s grace window (409)")
	ErrPoolVersionRiskStopped   = errors.New("supply: pool version hard-stopped as DISABLED_RISK (grace revoked, 409)")
)

// SupplyKey uniquely identifies a SKU's inventory ledger inside a specific warehouse (zero hardcoded vault names).
type SupplyKey struct {
	WarehouseID int64
	SKUId       int64
}

// SupplyRow enforces the T0-4 5-state conservation equation:
// PhysicalOnHand == Unallocated + PoolAllocatedAvailable + OrderPreReserved + GrantedShippable + LockedInTransferOrShip.
type SupplyRow struct {
	WarehouseID            int64
	SKUId                  int64
	PhysicalOnHand         int64
	Unallocated            int64
	PoolAllocatedAvailable int64
	OrderPreReserved       int64
	GrantedShippable       int64
	LockedInTransferOrShip int64
	Version                int64
}

func (r SupplyRow) ValidateConservation() error {
	if r.WarehouseID <= 0 || r.SKUId <= 0 {
		return ErrInvalidKey
	}
	if r.PhysicalOnHand < 0 ||
		r.Unallocated < 0 ||
		r.PoolAllocatedAvailable < 0 ||
		r.OrderPreReserved < 0 ||
		r.GrantedShippable < 0 ||
		r.LockedInTransferOrShip < 0 {
		return ErrSupplyConservationBroken
	}
	sum, err := checkedAdd(r.Unallocated, r.PoolAllocatedAvailable)
	if err != nil {
		return ErrSupplyConservationBroken
	}
	if sum, err = checkedAdd(sum, r.OrderPreReserved); err != nil {
		return ErrSupplyConservationBroken
	}
	if sum, err = checkedAdd(sum, r.GrantedShippable); err != nil {
		return ErrSupplyConservationBroken
	}
	if sum, err = checkedAdd(sum, r.LockedInTransferOrShip); err != nil {
		return ErrSupplyConservationBroken
	}
	if r.PhysicalOnHand != sum {
		return ErrSupplyConservationBroken
	}
	return nil
}

// IntakeSpot adds newly received physical stock into Unallocated while preserving conservation.
func (r SupplyRow) IntakeSpot(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	next := r
	var err error
	if next.PhysicalOnHand, err = checkedAdd(next.PhysicalOnHand, qty); err != nil {
		return r, err
	}
	if next.Unallocated, err = checkedAdd(next.Unallocated, qty); err != nil {
		return r, err
	}
	next.Version++
	return next, next.ValidateConservation()
}

// AllocateToPool moves stock from Unallocated -> PoolAllocatedAvailable.
func (r SupplyRow) AllocateToPool(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	if r.Unallocated < qty {
		return r, ErrInsufficientStock
	}
	next := r
	next.Unallocated -= qty
	var err error
	if next.PoolAllocatedAvailable, err = checkedAdd(next.PoolAllocatedAvailable, qty); err != nil {
		return r, err
	}
	next.Version++
	return next, next.ValidateConservation()
}

// RecallFromPool moves stock from PoolAllocatedAvailable -> Unallocated while preserving conservation.
func (r SupplyRow) RecallFromPool(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	if r.PoolAllocatedAvailable < qty {
		return r, ErrInsufficientStock
	}
	next := r
	next.PoolAllocatedAvailable -= qty
	var err error
	if next.Unallocated, err = checkedAdd(next.Unallocated, qty); err != nil {
		return r, err
	}
	next.Version++
	return next, next.ValidateConservation()
}

// ReserveForDraw conditionally decrements PoolAllocatedAvailable >= qty into OrderPreReserved.
// Returns lowStockHardStop=true whenever remaining PoolAllocatedAvailable <= LowStockHardStopThreshold (5).
func (r SupplyRow) ReserveForDraw(qty int64) (next SupplyRow, lowStockHardStop bool, err error) {
	if err := r.ValidateConservation(); err != nil {
		return r, false, err
	}
	if qty <= 0 {
		return r, false, ErrInvalidQuantity
	}
	if r.PoolAllocatedAvailable < qty {
		return r, false, ErrInsufficientStock
	}
	next = r
	next.PoolAllocatedAvailable -= qty
	if next.OrderPreReserved, err = checkedAdd(next.OrderPreReserved, qty); err != nil {
		return r, false, err
	}
	next.Version++
	if err := next.ValidateConservation(); err != nil {
		return r, false, err
	}
	return next, next.PoolAllocatedAvailable <= LowStockHardStopThreshold, nil
}

// SettleDrawGrant moves OrderPreReserved -> GrantedShippable when a draw commits into a player's vault.
func (r SupplyRow) SettleDrawGrant(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	if r.OrderPreReserved < qty {
		return r, ErrInsufficientStock
	}
	next := r
	next.OrderPreReserved -= qty
	var err error
	if next.GrantedShippable, err = checkedAdd(next.GrantedShippable, qty); err != nil {
		return r, err
	}
	next.Version++
	return next, next.ValidateConservation()
}

// ReleaseGrantedBackToPool returns a vault item's single held unit from GrantedShippable -> PoolAllocatedAvailable
// ONLY when VaultItemHold.ReleasePhysicalOnce() flipped 1 -> 0 in the same transaction.
func (r SupplyRow) ReleaseGrantedBackToPool(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	if r.GrantedShippable < qty {
		return r, ErrInsufficientStock
	}
	next := r
	next.GrantedShippable -= qty
	var err error
	if next.PoolAllocatedAvailable, err = checkedAdd(next.PoolAllocatedAvailable, qty); err != nil {
		return r, err
	}
	next.Version++
	return next, next.ValidateConservation()
}

// LockForShipment moves GrantedShippable -> LockedInTransferOrShip.
func (r SupplyRow) LockForShipment(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	if r.GrantedShippable < qty {
		return r, ErrInsufficientStock
	}
	next := r
	next.GrantedShippable -= qty
	var err error
	if next.LockedInTransferOrShip, err = checkedAdd(next.LockedInTransferOrShip, qty); err != nil {
		return r, err
	}
	next.Version++
	return next, next.ValidateConservation()
}

// ConfirmShippedOut decrements both LockedInTransferOrShip and PhysicalOnHand when parcel leaves warehouse.
func (r SupplyRow) ConfirmShippedOut(qty int64) (SupplyRow, error) {
	if err := r.ValidateConservation(); err != nil {
		return r, err
	}
	if qty <= 0 {
		return r, ErrInvalidQuantity
	}
	if r.LockedInTransferOrShip < qty || r.PhysicalOnHand < qty {
		return r, ErrInsufficientStock
	}
	next := r
	next.LockedInTransferOrShip -= qty
	next.PhysicalOnHand -= qty
	next.Version++
	return next, next.ValidateConservation()
}

// VaultItemHold models the T0-4 mutually exclusive hold bits on br_vault_items.
// HoldsPhysicalStock and HoldsPreorderQuota MUST NEVER both be true.
type VaultItemHold struct {
	VaultItemID        int64
	HoldsPhysicalStock bool
	HoldsPreorderQuota bool
}

func (h VaultItemHold) Validate() error {
	if h.HoldsPhysicalStock && h.HoldsPreorderQuota {
		return ErrDualHoldConflict
	}
	return nil
}

// ReleasePhysicalOnce atomically flips HoldsPhysicalStock from true -> false exactly once (anti-double-release).
func (h VaultItemHold) ReleasePhysicalOnce() (next VaultItemHold, released bool, err error) {
	if err := h.Validate(); err != nil {
		return h, false, err
	}
	if !h.HoldsPhysicalStock {
		return h, false, nil
	}
	next = h
	next.HoldsPhysicalStock = false
	return next, true, nil
}

// ReleasePreorderQuotaOnce atomically flips HoldsPreorderQuota from true -> false exactly once.
func (h VaultItemHold) ReleasePreorderQuotaOnce() (next VaultItemHold, released bool, err error) {
	if err := h.Validate(); err != nil {
		return h, false, err
	}
	if !h.HoldsPreorderQuota {
		return h, false, nil
	}
	next = h
	next.HoldsPreorderQuota = false
	return next, true, nil
}

type PoolVersionStatus string

const (
	PoolStatusActive       PoolVersionStatus = "ACTIVE"
	PoolStatusSuperseded   PoolVersionStatus = "SUPERSEDED"
	PoolStatusDisabledRisk PoolVersionStatus = "DISABLED_RISK"
)

type PoolVersionSnapshot struct {
	PoolVersionID        int64
	VersionNo            int64
	Status               PoolVersionStatus
	SupersededGraceUntil *time.Time
}

// ValidatePoolVersionForDraw enforces T0-5: ACTIVE is allowed, SUPERSEDED allows 30s grace window,
// and DISABLED_RISK immediately revokes grace window and rejects with ErrPoolVersionRiskStopped.
func ValidatePoolVersionForDraw(snap PoolVersionSnapshot, nowUTC time.Time) error {
	switch snap.Status {
	case PoolStatusActive:
		return nil
	case PoolStatusSuperseded:
		if nowUTC.IsZero() {
			return ErrPoolVersionExpired
		}
		if snap.SupersededGraceUntil != nil && nowUTC.UTC().Before(snap.SupersededGraceUntil.UTC()) {
			return nil
		}
		return ErrPoolVersionExpired
	case PoolStatusDisabledRisk:
		return ErrPoolVersionRiskStopped
	default:
		return ErrPoolVersionExpired
	}
}

func checkedAdd(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, ErrIntegerOverflow
	}
	return a + b, nil
}

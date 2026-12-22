package supply

import (
	"errors"
	"testing"
	"time"
)

func TestFiveStateConservationAndLowStockHardStop(t *testing.T) {
	row := SupplyRow{WarehouseID: 1, SKUId: 42}
	var err error
	if row, err = row.IntakeSpot(10); err != nil {
		t.Fatalf("IntakeSpot failed: %v", err)
	}
	if row, err = row.AllocateToPool(7); err != nil {
		t.Fatalf("AllocateToPool failed: %v", err)
	}
	if row, err = row.RecallFromPool(1); err != nil {
		t.Fatalf("RecallFromPool failed: %v", err)
	}
	if row.Unallocated != 4 || row.PoolAllocatedAvailable != 6 {
		t.Fatalf("unexpected buckets after RecallFromPool: %+v", row)
	}
	if row, err = row.AllocateToPool(1); err != nil {
		t.Fatalf("re-AllocateToPool failed: %v", err)
	}

	// Reserve 1 -> remaining available 6 (> 5, no hard stop yet)
	row, hardStop, err := row.ReserveForDraw(1)
	if err != nil || hardStop {
		t.Fatalf("expected no hard stop at available=6, got hardStop=%t err=%v", hardStop, err)
	}

	// Reserve 1 -> remaining available 5 (<= 5, triggers cross-pool hard stop!)
	row, hardStop, err = row.ReserveForDraw(1)
	if err != nil || !hardStop {
		t.Fatalf("expected lowStockHardStop=true at available=5, got hardStop=%t err=%v", hardStop, err)
	}

	// Settle draw -> Lock shipment -> Confirm shipped out
	if row, err = row.SettleDrawGrant(2); err != nil {
		t.Fatalf("SettleDrawGrant failed: %v", err)
	}
	if row, err = row.LockForShipment(1); err != nil {
		t.Fatalf("LockForShipment failed: %v", err)
	}
	if row, err = row.ConfirmShippedOut(1); err != nil {
		t.Fatalf("ConfirmShippedOut failed: %v", err)
	}
	if row.PhysicalOnHand != 9 || row.ValidateConservation() != nil {
		t.Fatalf("broken conservation after full lifecycle: %+v", row)
	}

	// Broken conservation or negative bucket must fail
	bad := row
	bad.Unallocated = -1
	if err := bad.ValidateConservation(); !errors.Is(err, ErrSupplyConservationBroken) {
		t.Fatalf("expected ErrSupplyConservationBroken for negative bucket, got %v", err)
	}
	bad2 := row
	bad2.PhysicalOnHand++
	if err := bad2.ValidateConservation(); !errors.Is(err, ErrSupplyConservationBroken) {
		t.Fatalf("expected ErrSupplyConservationBroken for sum mismatch, got %v", err)
	}
}

func TestVaultHoldMutualExclusionAndSingleRelease(t *testing.T) {
	dual := VaultItemHold{VaultItemID: 1, HoldsPhysicalStock: true, HoldsPreorderQuota: true}
	if err := dual.Validate(); !errors.Is(err, ErrDualHoldConflict) {
		t.Fatalf("expected ErrDualHoldConflict, got %v", err)
	}
	if _, _, err := dual.ReleasePhysicalOnce(); !errors.Is(err, ErrDualHoldConflict) {
		t.Fatalf("expected ErrDualHoldConflict on release, got %v", err)
	}

	hold := VaultItemHold{VaultItemID: 2, HoldsPhysicalStock: true}
	next, released1, err := hold.ReleasePhysicalOnce()
	if err != nil || !released1 || next.HoldsPhysicalStock {
		t.Fatalf("expected first release to flip 1->0, got released=%t next=%+v err=%v", released1, next, err)
	}
	// Second release is a no-op (prevents double-releasing stock!)
	_, released2, err := next.ReleasePhysicalOnce()
	if err != nil || released2 {
		t.Fatalf("expected second release to return released=false, got released=%t err=%v", released2, err)
	}
}

func TestPoolVersionGraceAndRiskRevocation(t *testing.T) {
	now := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	grace := now.Add(30 * time.Second)

	if err := ValidatePoolVersionForDraw(PoolVersionSnapshot{Status: PoolStatusSuperseded, SupersededGraceUntil: &grace}, now.Add(10*time.Second)); err != nil {
		t.Fatalf("expected superseded within 30s grace to pass, got %v", err)
	}
	if err := ValidatePoolVersionForDraw(PoolVersionSnapshot{Status: PoolStatusSuperseded, SupersededGraceUntil: &grace}, now.Add(30*time.Second)); !errors.Is(err, ErrPoolVersionExpired) {
		t.Fatalf("expected superseded at grace boundary to fail, got %v", err)
	}
	if err := ValidatePoolVersionForDraw(PoolVersionSnapshot{Status: PoolStatusDisabledRisk, SupersededGraceUntil: &grace}, now.Add(1*time.Second)); !errors.Is(err, ErrPoolVersionRiskStopped) {
		t.Fatalf("expected DISABLED_RISK to revoke grace immediately, got %v", err)
	}
	// Zero nowUTC must fail closed on SUPERSEDED
	if err := ValidatePoolVersionForDraw(PoolVersionSnapshot{Status: PoolStatusSuperseded, SupersededGraceUntil: &grace}, time.Time{}); !errors.Is(err, ErrPoolVersionExpired) {
		t.Fatalf("expected zero nowUTC to fail closed with ErrPoolVersionExpired, got %v", err)
	}
}

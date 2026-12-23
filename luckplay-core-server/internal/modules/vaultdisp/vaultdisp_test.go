package vaultdisp

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/warehouse"
)

func TestVaultDispStateMachineAndSingleReleaseInvariant(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	base := VaultItem{
		ID:                 1001,
		SiteCode:           "TH",
		OwnerUserID:        2001,
		SKUID:              3001,
		WarehouseID:        4001,
		SupplySource:       warehouse.SupplySourceInVault,
		HoldsPhysicalStock: true,
		HoldsPreorderQuota: false,
		Status:             StatusKept,
		OriginLineage:      ledger.LineagePaid,
		ReleaseUnlocked:    true,
		ShipDeadlineAt:     now.Add(7 * 24 * time.Hour),
		Version:            1,
	}

	// 1. CASHOUT_LOCKED MUST NOT release physical stock early (T0-4)
	locked, delta, err := ApplyTransitionPure(base, StatusCashoutLocked, "BUYBACK:9001", "usr:LP1", now)
	if err != nil {
		t.Fatalf("CASHOUT_LOCKED failed: %v", err)
	}
	if !locked.HoldsPhysicalStock || delta.ReleasedPhysicalStock {
		t.Fatalf("CASHOUT_LOCKED must keep holds_physical_stock=true and not release early")
	}

	// 2. CASHOUT_COMPLETED flips holds_physical_stock 1 -> 0 exactly once
	completed, delta2, err := ApplyTransitionPure(locked, StatusCashoutCompleted, "BUYBACK:9001", "sys:payout", now)
	if err != nil {
		t.Fatalf("CASHOUT_COMPLETED failed: %v", err)
	}
	if completed.HoldsPhysicalStock || !delta2.ReleasedPhysicalStock {
		t.Fatalf("CASHOUT_COMPLETED must release physical stock once: item=%+v delta=%+v", completed, delta2)
	}

	// 3. Terminal item cannot transition again
	if _, _, err := ApplyTransitionPure(completed, StatusSoldBack, "SB:1", "usr:LP1", now); !errors.Is(err, ErrInvalidTransition) {
		t.Fatalf("expected ErrInvalidTransition from terminal CASHOUT_COMPLETED, got %v", err)
	}

	// 4. Ship expiry releases once; subsequent sellback succeeds WITHOUT double-releasing stock (S3.3 boundary #3)
	expiredAt := base.ShipDeadlineAt.Add(time.Second)
	expiredItem, expDelta, err := ApplyShipExpiryPure(base, "sys:expiry", expiredAt)
	if err != nil {
		t.Fatalf("ApplyShipExpiryPure failed: %v", err)
	}
	if !expiredItem.ShipExpired || expiredItem.HoldsPhysicalStock || !expDelta.ReleasedPhysicalStock {
		t.Fatalf("expected expiry to release stock once: item=%+v delta=%+v", expiredItem, expDelta)
	}
	// Shipping after expiry must be blocked
	if _, _, err := ApplyTransitionPure(expiredItem, StatusShipPaymentPending, "SHIP:1", "usr:LP1", expiredAt); !errors.Is(err, ErrShipWindowExpired) {
		t.Fatalf("expected ErrShipWindowExpired, got %v", err)
	}
	// Sellback after expiry is allowed and MUST NOT release stock a second time
	soldAfterExp, sellDelta, err := ApplyTransitionPure(expiredItem, StatusSoldBack, "SB:2", "usr:LP1", expiredAt)
	if err != nil {
		t.Fatalf("sellback after ship expiry should succeed: %v", err)
	}
	if sellDelta.ReleasedPhysicalStock || sellDelta.ReleasedPreorderQuota {
		t.Fatalf("sellback after ship expiry MUST NOT double release stock: %+v", sellDelta)
	}
	if soldAfterExp.Status != StatusSoldBack {
		t.Fatalf("expected SOLD_BACK, got %s", soldAfterExp.Status)
	}

	// 5. Terminal SHIPPED_OUT & SHORTAGE_COMPENSATED clear hold bits to 0 WITHOUT triggering pool-return ReleaseDelta (P1-3)
	shipLocked, shipLockDelta, err := ApplyTransitionPure(base, StatusShipLocked, "SHIP:100", "usr:LP1", now)
	if err != nil || !shipLocked.HoldsPhysicalStock || shipLockDelta.ReleasedPhysicalStock {
		t.Fatalf("SHIP_LOCKED must keep hold bit without release: item=%+v delta=%+v err=%v", shipLocked, shipLockDelta, err)
	}
	shippedOut, shippedDelta, err := ApplyTransitionPure(shipLocked, StatusShippedOut, "SHIP:100", "sys:3pl", now)
	if err != nil || shippedOut.HoldsPhysicalStock || shippedDelta.ReleasedPhysicalStock || shippedDelta.ReleasedPreorderQuota {
		t.Fatalf("SHIPPED_OUT must clear hold bit without pool-return delta: item=%+v delta=%+v err=%v", shippedOut, shippedDelta, err)
	}
	shortageComp, compDelta, err := ApplyTransitionPure(shipLocked, StatusShortageCompensated, "COMP:100", "sys:proc", now)
	if err != nil || shortageComp.HoldsPhysicalStock || compDelta.ReleasedPhysicalStock || compDelta.ReleasedPreorderQuota {
		t.Fatalf("SHORTAGE_COMPENSATED must clear hold bit without pool-return delta: item=%+v delta=%+v err=%v", shortageComp, compDelta, err)
	}
}

func TestVaultDispFreeLockedAndDualHoldGuards(t *testing.T) {
	now := time.Date(2026, 12, 23, 12, 0, 0, 0, time.UTC)
	lockedPromo := VaultItem{
		ID:                 1002,
		OriginLineage:      ledger.LineageFreeLocked,
		ReleaseUnlocked:    false,
		Status:             StatusKept,
		HoldsPhysicalStock: true,
		ShipDeadlineAt:     now.Add(7 * 24 * time.Hour),
		Version:            1,
	}
	if _, _, err := ApplyTransitionPure(lockedPromo, StatusCashoutLocked, "B:1", "usr:LP1", now); !errors.Is(err, ErrFreeLockedDenied) {
		t.Fatalf("expected ErrFreeLockedDenied for cashout on un-unlocked FREE_LOCKED, got %v", err)
	}
	if _, _, err := ApplyTransitionPure(lockedPromo, StatusShipPaymentPending, "S:1", "usr:LP1", now); !errors.Is(err, ErrFreeLockedDenied) {
		t.Fatalf("expected ErrFreeLockedDenied for ship on un-unlocked FREE_LOCKED, got %v", err)
	}
	if _, _, err := ApplyTransitionPure(lockedPromo, StatusSoldBack, "SB:1", "usr:LP1", now); err != nil {
		t.Fatalf("sellback on un-unlocked FREE_LOCKED should be allowed: %v", err)
	}

	dual := lockedPromo
	dual.HoldsPreorderQuota = true
	if _, _, err := ApplyTransitionPure(dual, StatusSoldBack, "SB:2", "usr:LP1", now); !errors.Is(err, ErrDualHoldInvariant) {
		t.Fatalf("expected ErrDualHoldInvariant when both hold bits are true, got %v", err)
	}
}

func TestBuildItemSnapshotStripsInternalConditionAndCert(t *testing.T) {
	sku := catalog.SKU{
		DeliveryMode:        catalog.DeliveryModeFixed,
		CardRenderMode:      catalog.RenderModeAutoSlab,
		FrontImageKey:       "perm/TH/sku/front.webp",
		BackImageKey:        "",
		ShippingBillingMode: catalog.ShippingSlotBox,
		SlotUnits:           5,
		AttributesJSON:      json.RawMessage(`{"year":2024,"card_rarity":"SAR","internal_condition":"NM_MINT_9","cert_number":"88812345"}`),
	}
	snap, raw, err := BuildItemSnapshot(sku)
	if err != nil {
		t.Fatalf("BuildItemSnapshot failed: %v", err)
	}
	if strings.Contains(string(raw), "internal_condition") || strings.Contains(string(raw), "88812345") {
		t.Fatalf("snapshot leaked restricted fields: %s", string(raw))
	}
	if snap.FrontImageURL != "perm/TH/sku/front.webp" || snap.BackImageURL != "" {
		t.Fatalf("unexpected image urls: %+v", snap)
	}
}

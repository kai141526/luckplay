package ledger

import (
	"errors"
	"testing"
)

func TestThreeBucketDebitAndFreeLockedNoMix(t *testing.T) {
	acc := Account{
		UserID:                  1,
		SiteCode:                "TH",
		Currency:                "THB",
		PaidMinor:               6000,
		PaidMicroUSD:            6000,
		FreeMinor:               3000,
		FreeMicroUSD:            3000,
		FreeLockedMinor:         20000,
		FreeLockedMicroUSD:      20000,
		FreshPaidRemainingMinor: 4000,
	}

	t.Run("mixing paid/free with free_locked is rejected with zero partial debit", func(t *testing.T) {
		// Paid+Free = 9000, FreeLocked = 20000, cost = 25000 -> combined 29000 >= 25000, must return ErrFreeLockedNoMix!
		after, _, err := ApplyPackDrawDebit(acc, 25000, 25000)
		if !errors.Is(err, ErrFreeLockedNoMix) {
			t.Fatalf("expected ErrFreeLockedNoMix, got %v", err)
		}
		if after != acc {
			t.Fatalf("account mutated on rejected no-mix debit: before=%+v after=%+v", acc, after)
		}
	})

	t.Run("debit order PAID -> FREE without touching FREE_LOCKED", func(t *testing.T) {
		after, plan, err := ApplyPackDrawDebit(acc, 8000, 8000)
		if err != nil {
			t.Fatalf("ApplyPackDrawDebit failed: %v", err)
		}
		if plan.PaidUsedMinor != 6000 || plan.FreeUsedMinor != 2000 || plan.FreeLockedUsedMinor != 0 || plan.FreshPaidUsedMinor != 4000 {
			t.Fatalf("unexpected plan: %+v", plan)
		}
		if plan.GrantedLineage != LineageFreePostTopup {
			t.Fatalf("expected FREE_POST_TOPUP lineage, got %s", plan.GrantedLineage)
		}
		if after.PaidMinor != 0 || after.FreeMinor != 1000 || after.FreeLockedMinor != 20000 || after.FreshPaidRemainingMinor != 0 {
			t.Fatalf("unexpected post-debit account: %+v", after)
		}
	})

	t.Run("covered solely by FREE_LOCKED debits only FREE_LOCKED", func(t *testing.T) {
		after, plan, err := ApplyPackDrawDebit(acc, 15000, 15000)
		if err != nil {
			t.Fatalf("ApplyPackDrawDebit failed: %v", err)
		}
		if plan.FreeLockedUsedMinor != 15000 || plan.PaidUsedMinor != 0 || plan.FreeUsedMinor != 0 || plan.GrantedLineage != LineageFreeLocked {
			t.Fatalf("unexpected free_locked plan: %+v", plan)
		}
		if after.PaidMinor != 6000 || after.FreeMinor != 3000 || after.FreeLockedMinor != 5000 {
			t.Fatalf("unexpected balances after free_locked debit: %+v", after)
		}
	})
}

func TestSellbackFreshPaidAndFirstDepositUnlock(t *testing.T) {
	acc := Account{
		UserID:                  2,
		SiteCode:                "SG",
		Currency:                "SGD",
		FreeLockedMinor:         5000,
		FreeLockedMicroUSD:      5000,
		FreshPaidRemainingMinor: 0,
	}

	// Un-unlocked FREE_LOCKED forbids cashout and shipping, allows sellback back to FREE_LOCKED.
	if err := ValidateVaultDisposition(LineageFreeLocked, false, DispositionCashBuyback); !errors.Is(err, ErrFreeLockedDispositionDenied) {
		t.Fatalf("expected ErrFreeLockedDispositionDenied for cashout, got %v", err)
	}
	if err := ValidateVaultDisposition(LineageFreeLocked, false, DispositionPhysicalShip); !errors.Is(err, ErrFreeLockedDispositionDenied) {
		t.Fatalf("expected ErrFreeLockedDispositionDenied for shipping, got %v", err)
	}
	if err := ValidateVaultDisposition(LineageFreeLocked, false, DispositionCreditBuyback); err != nil {
		t.Fatalf("expected credit buyback allowed on FREE_LOCKED, got %v", err)
	}

	// Sellback into PAID must NOT increment FreshPaidRemainingMinor.
	afterSell, bucket, err := ApplySellbackCredit(acc, LineagePaid, 9300, 9300)
	if err != nil || bucket != BucketPaid || afterSell.PaidMinor != 9300 || afterSell.FreshPaidRemainingMinor != 0 {
		t.Fatalf("sellback into PAID violated fresh_paid invariant: bucket=%s acc=%+v err=%v", bucket, afterSell, err)
	}

	// First qualifying paid topup increments FreshPaidRemainingMinor AND migrates FREE_LOCKED -> FREE.
	unlockedAcc, delta, err := ApplyExternalPaidTopup(afterSell, 10000, 10000, RailFiat, true)
	if err != nil || !delta.Unlocked || delta.MigratedMinor != 5000 {
		t.Fatalf("unexpected unlock delta: %+v err=%v", delta, err)
	}
	if unlockedAcc.FreeLockedMinor != 0 || unlockedAcc.FreeMinor != 5000 || unlockedAcc.FreshPaidRemainingMinor != 10000 || unlockedAcc.ActivePrimaryRail != RailFiat {
		t.Fatalf("unexpected account after first deposit unlock: %+v", unlockedAcc)
	}

	// Sellback of a previously FREE_LOCKED item AFTER first deposit must go to FREE (never trapped in FREE_LOCKED)
	postUnlockSell, targetBucket, err := ApplySellbackCredit(unlockedAcc, LineageFreeLocked, 2000, 2000)
	if err != nil || targetBucket != BucketFree || postUnlockSell.FreeLockedMinor != 0 || postUnlockSell.FreeMinor != 7000 {
		t.Fatalf("expected post-unlock sellback to route to FREE, got bucket=%s acc=%+v err=%v", targetBucket, postUnlockSell, err)
	}

	// Unknown origin lineage fails closed in ValidateVaultDisposition
	if err := ValidateVaultDisposition(OriginLineage("UNKNOWN"), true, DispositionCashBuyback); !errors.Is(err, ErrInvalidStateTransition) {
		t.Fatalf("expected ErrInvalidStateTransition for unknown lineage, got %v", err)
	}
}

func TestCashoutWaterfallDualFeeAndInflightBlock(t *testing.T) {
	fiat := RailWatermarkState{SettledRemainingMinor: 100_000, SettledRemainingMicroUSD: 100_000}

	// 1) Inflight primary rail reservation blocks overflow order
	fiatInflight := fiat
	fiatInflight.InflightReservedMinor = 60_000
	fiatInflight.InflightReservedMicroUSD = 60_000
	_, err := PlanCashoutWaterfall(CashoutWaterfallRequest{
		PrimaryRail:           RailFiat,
		PreferredOverflowRail: RailCryptoUSDT,
		GrossMinor:            50_000, // > avail 40_000 while inflight 60_000 > 0
		FiatWatermark:         fiatInflight,
		FiatFeeMinor:          1_000,
		USDTFeeMinor:          2_000,
	})
	if !errors.Is(err, ErrPrimaryRailSettlementInflight) {
		t.Fatalf("expected ErrPrimaryRailSettlementInflight, got %v", err)
	}

	// 2) Clean 2-leg split charges BOTH channel fees
	plan, err := PlanCashoutWaterfall(CashoutWaterfallRequest{
		PrimaryRail:           RailFiat,
		PreferredOverflowRail: RailCryptoUSDT,
		GrossMinor:            150_000,
		FiatWatermark:         fiat,
		FiatFeeMinor:          1_000,
		USDTFeeMinor:          2_500,
	})
	if err != nil {
		t.Fatalf("PlanCashoutWaterfall failed: %v", err)
	}
	if len(plan.Legs) != 2 || plan.Legs[0].GrossMinor != 100_000 || plan.Legs[1].GrossMinor != 50_000 || plan.TotalFeeMinor != 3_500 || plan.TotalNetMinor != 146_500 {
		t.Fatalf("unexpected 2-leg waterfall plan: %+v", plan)
	}

	// 3) Chargeback deficit absorbs subsequent deposit before becoming spendable
	cb, err := fiat.ApplyChargebackReversal(130_000, 130_000, true)
	if err != nil || cb.SettledRemainingMinor != 0 || cb.ChargebackDeficitMinor != 30_000 {
		t.Fatalf("unexpected chargeback state: %+v err=%v", cb, err)
	}
	cb, _ = cb.ApplyDepositCooldown(50_000)
	cb, err = cb.ApplyDepositMatured(50_000, 50_000)
	if err != nil || cb.ChargebackDeficitMinor != 0 || cb.SettledRemainingMinor != 20_000 {
		t.Fatalf("expected deficit to absorb 30k leaving 20k settled, got %+v err=%v", cb, err)
	}

	// 4) Matured chargeback arriving while a payout leg is inflight must NOT brick RailWatermarkState
	inflightCb, err := fiat.ApplyLegReserved(60_000, 60_000)
	if err != nil {
		t.Fatalf("ApplyLegReserved failed: %v", err)
	}
	inflightCb, err = inflightCb.ApplyChargebackReversal(80_000, 80_000, true)
	if err != nil || inflightCb.SettledRemainingMinor != 20_000 || inflightCb.InflightReservedMinor != 60_000 {
		t.Fatalf("unexpected inflight chargeback state: %+v err=%v", inflightCb, err)
	}
	if inflightCb.AvailableToReserveMinor() != 0 {
		t.Fatalf("expected clamped AvailableToReserveMinor=0, got %d", inflightCb.AvailableToReserveMinor())
	}
	// Settling the inflight leg cleanly converts the uncovered 40k into ChargebackDeficit
	settledAfterCb, err := inflightCb.ApplyLegSettled(60_000, 60_000)
	if err != nil || settledAfterCb.InflightReservedMinor != 0 || settledAfterCb.SettledRemainingMinor != 0 || settledAfterCb.ChargebackDeficitMinor != 40_000 {
		t.Fatalf("ApplyLegSettled after concurrent chargeback failed: %+v err=%v", settledAfterCb, err)
	}

	// 5) Same-rail merged overflow exposes exact WatermarkReserveMinor
	sameRailPlan, err := PlanCashoutWaterfall(CashoutWaterfallRequest{
		PrimaryRail:           RailFiat,
		PreferredOverflowRail: RailFiat,
		GrossMinor:            150_000,
		FiatWatermark:         fiat,
		FiatFeeMinor:          1_000,
		USDTFeeMinor:          2_500,
	})
	if err != nil || len(sameRailPlan.Legs) != 1 || sameRailPlan.Legs[0].WatermarkReserveMinor != 100_000 || !sameRailPlan.Legs[0].IsOverflow {
		t.Fatalf("unexpected same-rail overflow plan: %+v err=%v", sameRailPlan, err)
	}
}

package ledger

// PackDrawDebitPlan describes the exact bucket breakdown for a single pack draw order (1x or 2x..5x).
type PackDrawDebitPlan struct {
	PaidUsedMinor          int64
	PaidUsedMicroUSD       int64
	FreeUsedMinor          int64
	FreeUsedMicroUSD       int64
	FreeLockedUsedMinor    int64
	FreeLockedUsedMicroUSD int64
	FreshPaidUsedMinor     int64
	GrantedLineage         OriginLineage
}

// FirstDepositUnlockDelta reports the free_locked -> free migration triggered by a user's first qualifying paid top-up.
type FirstDepositUnlockDelta struct {
	Unlocked               bool
	MigratedMinor          int64
	MigratedMicroUSD       int64
	UnlockVaultFreeLocked  bool
}

// ForbidDirectWalletWithdrawal enforces T0-2 closed-loop playable wallet invariant.
func ForbidDirectWalletWithdrawal() error {
	return ErrDirectWalletWithdrawForbidden
}

// PlanPackDrawDebit computes the atomic debit plan following T0-2 rules:
//  1. Debit order: PAID -> FREE -> FREE_LOCKED.
//  2. A single draw order (1x or multi-draw) MUST NEVER mix FREE_LOCKED with PAID/FREE.
//     If PAID+FREE alone cannot cover cost AND FREE_LOCKED alone cannot cover cost,
//     return ErrFreeLockedNoMix when combined balance >= cost, otherwise ErrInsufficientBalance.
func PlanPackDrawDebit(acc Account, costMinor, costMicroUSD int64) (PackDrawDebitPlan, error) {
	if err := acc.Validate(); err != nil {
		return PackDrawDebitPlan{}, err
	}
	if costMinor <= 0 || costMicroUSD <= 0 {
		return PackDrawDebitPlan{}, ErrInvalidAmount
	}

	unlockedMinor, err := checkedAdd(acc.PaidMinor, acc.FreeMinor)
	if err != nil {
		return PackDrawDebitPlan{}, err
	}
	unlockedMicro, err := checkedAdd(acc.PaidMicroUSD, acc.FreeMicroUSD)
	if err != nil {
		return PackDrawDebitPlan{}, err
	}

	// Path 1: Covered entirely by PAID + FREE (never touches FREE_LOCKED).
	if unlockedMinor >= costMinor && unlockedMicro >= costMicroUSD {
		paidMinor := min(acc.PaidMinor, costMinor)
		paidMicro := min(acc.PaidMicroUSD, costMicroUSD)
		freeMinor := costMinor - paidMinor
		freeMicro := costMicroUSD - paidMicro

		lineage := LineagePaid
		if freeMinor > 0 || freeMicro > 0 {
			lineage = LineageFreePostTopup
		}
		return PackDrawDebitPlan{
			PaidUsedMinor:      paidMinor,
			PaidUsedMicroUSD:   paidMicro,
			FreeUsedMinor:      freeMinor,
			FreeUsedMicroUSD:   freeMicro,
			FreshPaidUsedMinor: min(acc.FreshPaidRemainingMinor, paidMinor),
			GrantedLineage:     lineage,
		}, nil
	}

	// Path 2: Covered entirely by FREE_LOCKED alone (never mixes PAID/FREE).
	if acc.FreeLockedMinor >= costMinor && acc.FreeLockedMicroUSD >= costMicroUSD {
		return PackDrawDebitPlan{
			FreeLockedUsedMinor:    costMinor,
			FreeLockedUsedMicroUSD: costMicroUSD,
			GrantedLineage:         LineageFreeLocked,
		}, nil
	}

	// Distinguish FREE_LOCKED_NO_MIX (total playable enough only if mixed) vs pure insufficient balance.
	combinedMinor, err := checkedAdd(unlockedMinor, acc.FreeLockedMinor)
	if err != nil {
		return PackDrawDebitPlan{}, err
	}
	combinedMicro, err := checkedAdd(unlockedMicro, acc.FreeLockedMicroUSD)
	if err != nil {
		return PackDrawDebitPlan{}, err
	}
	if (unlockedMinor > 0 || unlockedMicro > 0) && (acc.FreeLockedMinor > 0 || acc.FreeLockedMicroUSD > 0) &&
		combinedMinor >= costMinor && combinedMicro >= costMicroUSD {
		return PackDrawDebitPlan{}, ErrFreeLockedNoMix
	}
	return PackDrawDebitPlan{}, ErrInsufficientBalance
}

// ApplyPackDrawDebit validates and returns a new Account state without mutating the input on failure.
func ApplyPackDrawDebit(acc Account, costMinor, costMicroUSD int64) (Account, PackDrawDebitPlan, error) {
	plan, err := PlanPackDrawDebit(acc, costMinor, costMicroUSD)
	if err != nil {
		return acc, PackDrawDebitPlan{}, err
	}
	next := acc
	next.PaidMinor -= plan.PaidUsedMinor
	next.PaidMicroUSD -= plan.PaidUsedMicroUSD
	next.FreeMinor -= plan.FreeUsedMinor
	next.FreeMicroUSD -= plan.FreeUsedMicroUSD
	next.FreeLockedMinor -= plan.FreeLockedUsedMinor
	next.FreeLockedMicroUSD -= plan.FreeLockedUsedMicroUSD
	next.FreshPaidRemainingMinor -= plan.FreshPaidUsedMinor
	next.Version++
	return next, plan, nil
}

// ApplyExternalPaidTopup credits a qualifying external real-money deposit into PAID and FreshPaidRemainingMinor.
// Shipping-fee payments and redeem codes MUST NOT set qualifiesFirstDeposit=true (Invariant T0-2).
func ApplyExternalPaidTopup(acc Account, amountMinor, amountMicroUSD int64, rail Rail, qualifiesFirstDeposit bool) (Account, FirstDepositUnlockDelta, error) {
	if err := acc.Validate(); err != nil {
		return acc, FirstDepositUnlockDelta{}, err
	}
	if !ValidActiveRail(rail) {
		return acc, FirstDepositUnlockDelta{}, ErrInvalidRail
	}
	if amountMinor <= 0 || amountMicroUSD <= 0 {
		return acc, FirstDepositUnlockDelta{}, ErrInvalidAmount
	}

	next := acc
	var err error
	if next.PaidMinor, err = checkedAdd(next.PaidMinor, amountMinor); err != nil {
		return acc, FirstDepositUnlockDelta{}, err
	}
	if next.PaidMicroUSD, err = checkedAdd(next.PaidMicroUSD, amountMicroUSD); err != nil {
		return acc, FirstDepositUnlockDelta{}, err
	}
	if next.FreshPaidRemainingMinor, err = checkedAdd(next.FreshPaidRemainingMinor, amountMinor); err != nil {
		return acc, FirstDepositUnlockDelta{}, err
	}
	if _, err = next.PlayableBalanceMinor(); err != nil {
		return acc, FirstDepositUnlockDelta{}, err
	}

	var delta FirstDepositUnlockDelta
	if qualifiesFirstDeposit && !next.FirstDepositCompleted {
		next.FirstDepositCompleted = true
		if next.ActivePrimaryRail == "" || next.ActivePrimaryRail == RailNone {
			next.ActivePrimaryRail = rail
		}
		if next.FreeLockedMinor > 0 || next.FreeLockedMicroUSD > 0 {
			if next.FreeMinor, err = checkedAdd(next.FreeMinor, next.FreeLockedMinor); err != nil {
				return acc, FirstDepositUnlockDelta{}, err
			}
			if next.FreeMicroUSD, err = checkedAdd(next.FreeMicroUSD, next.FreeLockedMicroUSD); err != nil {
				return acc, FirstDepositUnlockDelta{}, err
			}
			delta.MigratedMinor = next.FreeLockedMinor
			delta.MigratedMicroUSD = next.FreeLockedMicroUSD
			next.FreeLockedMinor = 0
			next.FreeLockedMicroUSD = 0
		}
		delta.Unlocked = true
		delta.UnlockVaultFreeLocked = true
	}
	next.Version++
	return next, delta, nil
}

// ApplySellbackCredit returns instant-sellback value to the item's original bucket.
// Invariant T0-2: Sellback into PAID NEVER increments FreshPaidRemainingMinor;
// un-unlocked FREE_LOCKED items return strictly to FREE_LOCKED.
func ApplySellbackCredit(acc Account, origin OriginLineage, amountMinor, amountMicroUSD int64) (Account, Bucket, error) {
	if err := acc.Validate(); err != nil {
		return acc, "", err
	}
	if amountMinor <= 0 || amountMicroUSD <= 0 {
		return acc, "", ErrInvalidAmount
	}

	next := acc
	var target Bucket
	var err error
	switch origin {
	case LineagePaid:
		target = BucketPaid
		if next.PaidMinor, err = checkedAdd(next.PaidMinor, amountMinor); err != nil {
			return acc, "", err
		}
		if next.PaidMicroUSD, err = checkedAdd(next.PaidMicroUSD, amountMicroUSD); err != nil {
			return acc, "", err
		}
	case LineageFreePostTopup:
		target = BucketFree
		if next.FreeMinor, err = checkedAdd(next.FreeMinor, amountMinor); err != nil {
			return acc, "", err
		}
		if next.FreeMicroUSD, err = checkedAdd(next.FreeMicroUSD, amountMicroUSD); err != nil {
			return acc, "", err
		}
	case LineageFreeLocked:
		// If the user has already unlocked via first qualifying paid deposit, route sellback into FREE
		// so unlocked items are never trapped back inside FreeLockedMinor.
		if next.FirstDepositCompleted {
			target = BucketFree
			if next.FreeMinor, err = checkedAdd(next.FreeMinor, amountMinor); err != nil {
				return acc, "", err
			}
			if next.FreeMicroUSD, err = checkedAdd(next.FreeMicroUSD, amountMicroUSD); err != nil {
				return acc, "", err
			}
		} else {
			target = BucketFreeLocked
			if next.FreeLockedMinor, err = checkedAdd(next.FreeLockedMinor, amountMinor); err != nil {
				return acc, "", err
			}
			if next.FreeLockedMicroUSD, err = checkedAdd(next.FreeLockedMicroUSD, amountMicroUSD); err != nil {
				return acc, "", err
			}
		}
	default:
		return acc, "", ErrInvalidStateTransition
	}

	if _, err = next.PlayableBalanceMinor(); err != nil {
		return acc, "", err
	}
	next.Version++
	return next, target, nil
}

// ValidateVaultDisposition enforces T0-2: un-unlocked FREE_LOCKED vault items cannot cashout or ship,
// and may only be sold back into the FREE_LOCKED bucket. Fails closed on unknown origin lineages.
func ValidateVaultDisposition(origin OriginLineage, releaseUnlocked bool, action DispositionAction) error {
	switch origin {
	case LineagePaid, LineageFreePostTopup, LineageFreeLocked:
	default:
		return ErrInvalidStateTransition
	}
	switch action {
	case DispositionCreditBuyback:
		return nil
	case DispositionCashBuyback, DispositionPhysicalShip:
		if origin == LineageFreeLocked && !releaseUnlocked {
			return ErrFreeLockedDispositionDenied
		}
		return nil
	default:
		return ErrInvalidStateTransition
	}
}

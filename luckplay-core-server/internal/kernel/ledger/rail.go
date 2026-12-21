package ledger

// RailWatermarkState tracks a player's per-rail net deposit principal (Invariant T0-3).
// Non-negative settled + deficit columns ensure an uncovered chargeback absorbs future deposits
// before any new principal becomes eligible for same-rail return.
type RailWatermarkState struct {
	CoolingMinor              int64
	SettledRemainingMinor     int64
	SettledRemainingMicroUSD  int64
	InflightReservedMinor     int64
	InflightReservedMicroUSD  int64
	ChargebackDeficitMinor    int64
	ChargebackDeficitMicroUSD int64
}

func (s RailWatermarkState) Validate() error {
	// Note: InflightReserved may temporarily exceed SettledRemaining if a matured chargeback reversal
	// arrives while a payout leg is already inflight; ApplyLegSettled handles any shortfall via ChargebackDeficit.
	if s.CoolingMinor < 0 ||
		s.SettledRemainingMinor < 0 || s.SettledRemainingMicroUSD < 0 ||
		s.InflightReservedMinor < 0 || s.InflightReservedMicroUSD < 0 ||
		s.ChargebackDeficitMinor < 0 || s.ChargebackDeficitMicroUSD < 0 {
		return ErrInvalidStateTransition
	}
	return nil
}

func (s RailWatermarkState) AvailableToReserveMinor() int64 {
	if s.SettledRemainingMinor <= s.InflightReservedMinor {
		return 0
	}
	return s.SettledRemainingMinor - s.InflightReservedMinor
}

func (s RailWatermarkState) AvailableToReserveMicroUSD() int64 {
	if s.SettledRemainingMicroUSD <= s.InflightReservedMicroUSD {
		return 0
	}
	return s.SettledRemainingMicroUSD - s.InflightReservedMicroUSD
}

func addSignedPrincipal(settled, deficit, amount int64) (nextSettled, nextDeficit int64, err error) {
	paidDeficit := min(deficit, amount)
	nextDeficit = deficit - paidDeficit
	nextSettled, err = checkedAdd(settled, amount-paidDeficit)
	return nextSettled, nextDeficit, err
}

func subSignedPrincipal(settled, deficit, amount int64) (nextSettled, nextDeficit int64, err error) {
	covered := min(settled, amount)
	nextSettled = settled - covered
	nextDeficit, err = checkedAdd(deficit, amount-covered)
	return nextSettled, nextDeficit, err
}

func (s RailWatermarkState) ApplyDepositCooldown(minor int64) (RailWatermarkState, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	if minor <= 0 {
		return s, ErrInvalidAmount
	}
	next := s
	var err error
	if next.CoolingMinor, err = checkedAdd(next.CoolingMinor, minor); err != nil {
		return s, err
	}
	return next, nil
}

func (s RailWatermarkState) ApplyDepositMatured(minor, microUSD int64) (RailWatermarkState, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	if minor <= 0 || microUSD <= 0 {
		return s, ErrInvalidAmount
	}
	if s.CoolingMinor < minor {
		return s, ErrInsufficientBalance
	}
	next := s
	next.CoolingMinor -= minor
	var err error
	if next.SettledRemainingMinor, next.ChargebackDeficitMinor, err = addSignedPrincipal(next.SettledRemainingMinor, next.ChargebackDeficitMinor, minor); err != nil {
		return s, err
	}
	if next.SettledRemainingMicroUSD, next.ChargebackDeficitMicroUSD, err = addSignedPrincipal(next.SettledRemainingMicroUSD, next.ChargebackDeficitMicroUSD, microUSD); err != nil {
		return s, err
	}
	return next, nil
}

func (s RailWatermarkState) ApplyLegReserved(minor, microUSD int64) (RailWatermarkState, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	if minor <= 0 || microUSD <= 0 {
		return s, ErrInvalidAmount
	}
	if s.AvailableToReserveMinor() < minor || s.AvailableToReserveMicroUSD() < microUSD {
		return s, ErrInsufficientBalance
	}
	next := s
	var err error
	if next.InflightReservedMinor, err = checkedAdd(next.InflightReservedMinor, minor); err != nil {
		return s, err
	}
	if next.InflightReservedMicroUSD, err = checkedAdd(next.InflightReservedMicroUSD, microUSD); err != nil {
		return s, err
	}
	return next, nil
}

func (s RailWatermarkState) ApplyLegReleased(minor, microUSD int64) (RailWatermarkState, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	if minor <= 0 || microUSD <= 0 {
		return s, ErrInvalidAmount
	}
	if s.InflightReservedMinor < minor || s.InflightReservedMicroUSD < microUSD {
		return s, ErrInvalidStateTransition
	}
	next := s
	next.InflightReservedMinor -= minor
	next.InflightReservedMicroUSD -= microUSD
	return next, nil
}

func (s RailWatermarkState) ApplyLegSettled(minor, microUSD int64) (RailWatermarkState, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	if minor <= 0 || microUSD <= 0 {
		return s, ErrInvalidAmount
	}
	if s.InflightReservedMinor < minor || s.InflightReservedMicroUSD < microUSD {
		return s, ErrInvalidStateTransition
	}
	next := s
	next.InflightReservedMinor -= minor
	next.InflightReservedMicroUSD -= microUSD
	var err error
	if next.SettledRemainingMinor, next.ChargebackDeficitMinor, err = subSignedPrincipal(next.SettledRemainingMinor, next.ChargebackDeficitMinor, minor); err != nil {
		return s, err
	}
	if next.SettledRemainingMicroUSD, next.ChargebackDeficitMicroUSD, err = subSignedPrincipal(next.SettledRemainingMicroUSD, next.ChargebackDeficitMicroUSD, microUSD); err != nil {
		return s, err
	}
	return next, nil
}

func (s RailWatermarkState) ApplyChargebackReversal(minor, microUSD int64, alreadyMatured bool) (RailWatermarkState, error) {
	if err := s.Validate(); err != nil {
		return s, err
	}
	if minor <= 0 || microUSD <= 0 {
		return s, ErrInvalidAmount
	}
	next := s
	if !alreadyMatured {
		if next.CoolingMinor < minor {
			return s, ErrInsufficientBalance
		}
		next.CoolingMinor -= minor
		return next, nil
	}
	var err error
	if next.SettledRemainingMinor, next.ChargebackDeficitMinor, err = subSignedPrincipal(next.SettledRemainingMinor, next.ChargebackDeficitMinor, minor); err != nil {
		return s, err
	}
	if next.SettledRemainingMicroUSD, next.ChargebackDeficitMicroUSD, err = subSignedPrincipal(next.SettledRemainingMicroUSD, next.ChargebackDeficitMicroUSD, microUSD); err != nil {
		return s, err
	}
	return next, nil
}

type CashoutLegPlan struct {
	LegIndex              int
	Rail                  Rail
	GrossMinor            int64
	WatermarkReserveMinor int64 // Exact amount to reserve against RailWatermarkState.ApplyLegReserved
	FeeMinor              int64
	NetMinor              int64
	IsOverflow            bool
}

type CashoutWaterfallRequest struct {
	PrimaryRail           Rail
	PreferredOverflowRail Rail
	GrossMinor            int64
	FiatWatermark         RailWatermarkState
	USDTWatermark         RailWatermarkState
	FiatFeeMinor          int64
	USDTFeeMinor          int64
}

type CashoutWaterfallPlan struct {
	Legs          []CashoutLegPlan
	TotalFeeMinor int64
	TotalNetMinor int64
}

func feeForRail(rail Rail, fiatFee, usdtFee int64) (int64, error) {
	switch rail {
	case RailFiat:
		if fiatFee < 0 {
			return 0, ErrInvalidAmount
		}
		return fiatFee, nil
	case RailCryptoUSDT:
		if usdtFee < 0 {
			return 0, ErrInvalidAmount
		}
		return usdtFee, nil
	default:
		return 0, ErrInvalidRail
	}
}

// PlanCashoutWaterfall computes the 1~2 leg return-to-source cashout split and channel fees (Invariant T0-3):
//   - Prioritizes active primary rail settled principal.
//   - Rejects overflow with ErrPrimaryRailSettlementInflight if an earlier order holds inflight primary reservation.
//   - Charges each actual payout channel's fee once per leg (2 fees if split across 2 channels; 1 fee if single channel).
func PlanCashoutWaterfall(req CashoutWaterfallRequest) (CashoutWaterfallPlan, error) {
	if req.GrossMinor <= 0 {
		return CashoutWaterfallPlan{}, ErrInvalidAmount
	}
	if !ValidActiveRail(req.PreferredOverflowRail) {
		return CashoutWaterfallPlan{}, ErrInvalidRail
	}
	if err := req.FiatWatermark.Validate(); err != nil {
		return CashoutWaterfallPlan{}, err
	}
	if err := req.USDTWatermark.Validate(); err != nil {
		return CashoutWaterfallPlan{}, err
	}

	buildLeg := func(idx int, rail Rail, gross, reserveMinor int64, overflow bool) (CashoutLegPlan, error) {
		fee, err := feeForRail(rail, req.FiatFeeMinor, req.USDTFeeMinor)
		if err != nil {
			return CashoutLegPlan{}, err
		}
		if gross <= fee {
			return CashoutLegPlan{}, ErrInsufficientNetPayout
		}
		return CashoutLegPlan{
			LegIndex:              idx,
			Rail:                  rail,
			GrossMinor:            gross,
			WatermarkReserveMinor: reserveMinor,
			FeeMinor:              fee,
			NetMinor:              gross - fee,
			IsOverflow:            overflow,
		}, nil
	}

	if req.PrimaryRail == "" || req.PrimaryRail == RailNone {
		leg, err := buildLeg(1, req.PreferredOverflowRail, req.GrossMinor, 0, true)
		if err != nil {
			return CashoutWaterfallPlan{}, err
		}
		return CashoutWaterfallPlan{
			Legs:          []CashoutLegPlan{leg},
			TotalFeeMinor: leg.FeeMinor,
			TotalNetMinor: leg.NetMinor,
		}, nil
	}
	if !ValidActiveRail(req.PrimaryRail) {
		return CashoutWaterfallPlan{}, ErrInvalidRail
	}

	primaryState := req.FiatWatermark
	if req.PrimaryRail == RailCryptoUSDT {
		primaryState = req.USDTWatermark
	}
	availPrimary := primaryState.AvailableToReserveMinor()

	// T0-3: If overflow would occur while a prior order holds inflight primary principal, reject!
	if req.GrossMinor > availPrimary && primaryState.InflightReservedMinor > 0 {
		return CashoutWaterfallPlan{}, ErrPrimaryRailSettlementInflight
	}

	// Single leg on primary rail if covered OR if preferred overflow rail is the same rail.
	if req.GrossMinor <= availPrimary || (availPrimary > 0 && req.PreferredOverflowRail == req.PrimaryRail) {
		reserve := min(req.GrossMinor, availPrimary)
		leg, err := buildLeg(1, req.PrimaryRail, req.GrossMinor, reserve, req.GrossMinor > availPrimary)
		if err != nil {
			return CashoutWaterfallPlan{}, err
		}
		return CashoutWaterfallPlan{
			Legs:          []CashoutLegPlan{leg},
			TotalFeeMinor: leg.FeeMinor,
			TotalNetMinor: leg.NetMinor,
		}, nil
	}

	// Primary rail fully exhausted -> single leg on preferred overflow rail.
	if availPrimary == 0 {
		leg, err := buildLeg(1, req.PreferredOverflowRail, req.GrossMinor, 0, true)
		if err != nil {
			return CashoutWaterfallPlan{}, err
		}
		return CashoutWaterfallPlan{
			Legs:          []CashoutLegPlan{leg},
			TotalFeeMinor: leg.FeeMinor,
			TotalNetMinor: leg.NetMinor,
		}, nil
	}

	// 2-leg waterfall split across PrimaryRail + PreferredOverflowRail: charge BOTH channel fees.
	leg1, err := buildLeg(1, req.PrimaryRail, availPrimary, availPrimary, false)
	if err != nil {
		return CashoutWaterfallPlan{}, err
	}
	leg2, err := buildLeg(2, req.PreferredOverflowRail, req.GrossMinor-availPrimary, 0, true)
	if err != nil {
		return CashoutWaterfallPlan{}, err
	}
	totalFee, err := checkedAdd(leg1.FeeMinor, leg2.FeeMinor)
	if err != nil {
		return CashoutWaterfallPlan{}, err
	}
	totalNet, err := checkedAdd(leg1.NetMinor, leg2.NetMinor)
	if err != nil {
		return CashoutWaterfallPlan{}, err
	}
	return CashoutWaterfallPlan{
		Legs:          []CashoutLegPlan{leg1, leg2},
		TotalFeeMinor: totalFee,
		TotalNetMinor: totalNet,
	}, nil
}

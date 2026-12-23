package cashout

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/modules/siteconfig"
	"luckplay-core-server/internal/modules/vaultdisp"
	"luckplay-core-server/internal/platform/idgen"
)

// CreateQuote computes an authoritative, immutable 1~2 leg return-to-source waterfall cashout quote (S4.1).
// Never trusts any client-supplied amount or fee; freezes FX rate snapshot, policy version, and quote_digest.
func (s *Service) CreateQuote(ctx context.Context, siteCode string, userID idgen.ID, userPublicUID string, req QuoteRequest) (CashoutQuoteResponse, error) {
	siteCode = strings.ToUpper(strings.TrimSpace(siteCode))
	if userID == 0 || siteCode == "" || len(req.VaultItemIDs) == 0 {
		return CashoutQuoteResponse{}, ErrInvalidInput
	}
	now := s.clock().UTC().Truncate(time.Microsecond)

	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return CashoutQuoteResponse{}, ErrSiteUnavailable
	}
	pol, policyVer, ok, err := s.cfg.GetActiveCashoutPolicy(ctx, siteCode, now)
	if err != nil {
		return CashoutQuoteResponse{}, err
	}
	if !ok {
		return CashoutQuoteResponse{}, ErrCashoutClosed
	}
	fx, ok, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return CashoutQuoteResponse{}, err
	}
	if !ok {
		return CashoutQuoteResponse{}, ErrFXUnavailable
	}

	itemIDs := dedupSortedIDs(req.VaultItemIDs)
	if len(itemIDs) == 0 || int64(len(itemIDs)) > pol.MaxBatchItems {
		return CashoutQuoteResponse{}, fmt.Errorf("%w: vault_item_ids must contain 1..%d items", ErrInvalidInput, pol.MaxBatchItems)
	}

	// Read user, watermarks, vault items, accounts, and 24h velocity snapshots
	snap, err := s.repo.LoadQuoteContext(ctx, siteCode, userID, itemIDs, now)
	if err != nil {
		return CashoutQuoteResponse{}, err
	}
	if snap.KillSwitchTripped {
		return CashoutQuoteResponse{}, ErrKillSwitchTripped
	}
	if snap.IsFrozen {
		return CashoutQuoteResponse{}, ErrAccountFrozen
	}
	if !snap.FirstDepositCompleted {
		return CashoutQuoteResponse{}, ErrFirstDepositRequired
	}

	calc, err := ComputeCashoutPlan(PlanInput{
		Site:              site,
		Policy:            pol,
		PolicyVersion:     policyVer,
		FX:                fx,
		UserID:            userID,
		AccountMode:       snap.AccountMode,
		PrimaryRail:       snap.ActivePrimaryRail,
		FiatWatermark:     snap.FiatWatermark,
		USDTWatermark:     snap.USDTWatermark,
		Items:             snap.Items,
		Accounts:          snap.Accounts,
		PrimaryAccountID:  req.PrimaryAccountID,
		OverflowAccountID: req.OverflowAccountID,
		User24hUsedMicro:  snap.User24hUsedMicroUSD,
		Dest24hUsedMap:    snap.Dest24hUsedMicroUSD,
		SiteDailyOutflow:  snap.SiteDailyOutflowMicroUSD,
	})
	if err != nil {
		return CashoutQuoteResponse{}, err
	}

	quoteID, err := s.idgen.NextID()
	if err != nil {
		return CashoutQuoteResponse{}, err
	}
	expiresAt := now.Add(time.Duration(pol.QuoteTTLSeconds) * time.Second)
	payloadBytes, err := json.Marshal(calc.Payload)
	if err != nil {
		return CashoutQuoteResponse{}, err
	}
	actor := "usr:" + strings.TrimSpace(userPublicUID)
	stored := StoredQuote{
		ID:               quoteID,
		SiteCode:         siteCode,
		UserID:           userID,
		Currency:         site.Currency,
		FXRateSnapshotID: fx.ID,
		PolicyVersion:    policyVer,
		ItemCount:        len(itemIDs),
		GrossMinor:       calc.GrossMinor,
		GrossMicroUSD:    calc.GrossMicroUSD,
		TotalFeeMinor:    calc.TotalFeeMinor,
		TotalNetMinor:    calc.TotalNetMinor,
		LegCount:         len(calc.Legs),
		QuoteDigest:      calc.QuoteDigest,
		PayloadJSON:      payloadBytes,
		Status:           "ACTIVE",
		ExpiresAt:        expiresAt,
	}
	if err := s.repo.SaveQuote(ctx, stored, actor, now); err != nil {
		return CashoutQuoteResponse{}, err
	}

	return CashoutQuoteResponse{
		QuoteID:               quoteID,
		QuoteDigest:           calc.QuoteDigest,
		SiteCode:              siteCode,
		Currency:              site.Currency,
		DisplaySymbol:         site.DisplaySymbol,
		DisplayDecimals:       site.DisplayDecimals,
		FXRateSnapshotID:      fx.ID,
		FXRateVersion:         fx.Version,
		PolicyVersion:         policyVer,
		ItemCount:             len(itemIDs),
		VaultItemIDs:          itemIDs,
		GrossMinor:            calc.GrossMinor,
		GrossMicroUSD:         calc.GrossMicroUSD,
		TotalFeeMinor:         calc.TotalFeeMinor,
		TotalNetMinor:         calc.TotalNetMinor,
		Legs:                  calc.Legs,
		User24hUsedMicroUSD:   snap.User24hUsedMicroUSD,
		EstimatedApprovalTier: calc.ApprovalTier,
		ExpiresAt:             expiresAt,
	}, nil
}

// PlanInput bundles authoritative DB data for pure deterministic cashout waterfall & fee planning.
// Shared by BOTH S4.1 CreateQuote AND S4.2 CreateOrderTx (inside transaction lock!) for tamper-proof recalculation.
type PlanInput struct {
	Site              SiteContext
	Policy            siteconfig.CashoutPolicyConfig
	PolicyVersion     uint64
	FX                FXSnapshot
	UserID            idgen.ID
	AccountMode       string
	PrimaryRail       ledger.Rail
	FiatWatermark     ledger.RailWatermarkState
	USDTWatermark     ledger.RailWatermarkState
	Items             []vaultdisp.VaultItem
	Accounts          []PayoutAccount
	PrimaryAccountID  idgen.ID
	OverflowAccountID idgen.ID
	User24hUsedMicro  int64
	Dest24hUsedMap    map[string]int64
	SiteDailyOutflow  int64
}

type PlanResult struct {
	ItemIDs       []idgen.ID
	GrossMinor    int64
	GrossMicroUSD int64
	TotalFeeMinor int64
	TotalNetMinor int64
	Legs          []QuoteLegPlan
	Payload       QuotePayloadSnapshot
	QuoteDigest   string
	ApprovalTier  ApprovalTier
	RiskFlags     []string
}

func ComputeCashoutPlan(in PlanInput) (PlanResult, error) {
	if len(in.Items) == 0 {
		return PlanResult{}, ErrItemUnavailable
	}
	var grossMinor, grossMicroUSD int64
	itemIDs := make([]idgen.ID, 0, len(in.Items))
	for _, it := range in.Items {
		if it.SiteCode != in.Site.SiteCode || it.Currency != in.Site.Currency || it.Status != vaultdisp.StatusKept {
			return PlanResult{}, ErrItemUnavailable
		}
		if err := ledger.ValidateVaultDisposition(it.OriginLineage, it.ReleaseUnlocked, ledger.DispositionCashBuyback); err != nil {
			return PlanResult{}, ErrFreeLockedDenied
		}
		if it.CompiledMaxCashMinor == 0 || it.CompiledMaxCashMicroUSD == 0 {
			return PlanResult{}, ErrItemUnavailable
		}
		grossMinor += int64(it.CompiledMaxCashMinor)
		grossMicroUSD += int64(it.CompiledMaxCashMicroUSD)
		itemIDs = append(itemIDs, it.ID)
	}
	sort.Slice(itemIDs, func(i, j int) bool { return itemIDs[i] < itemIDs[j] })

	accByID := make(map[idgen.ID]PayoutAccount, len(in.Accounts))
	var defaultFiat, defaultUSDT *PayoutAccount
	for i := range in.Accounts {
		a := in.Accounts[i]
		if a.Status != "ACTIVE" {
			continue
		}
		accByID[a.ID] = a
		if a.Rail == ledger.RailFiat {
			if defaultFiat == nil || a.IsDefault {
				cp := a
				defaultFiat = &cp
			}
		} else if a.Rail == ledger.RailCryptoUSDT {
			if defaultUSDT == nil || a.IsDefault {
				cp := a
				defaultUSDT = &cp
			}
		}
	}

	pickAccountForRail := func(rail ledger.Rail, preferredID idgen.ID) (PayoutAccount, error) {
		if preferredID != 0 {
			a, ok := accByID[preferredID]
			if !ok {
				return PayoutAccount{}, ErrAccountNotFound
			}
			if a.Rail != rail {
				return PayoutAccount{}, fmt.Errorf("%w: selected payout account does not match rail %s", ErrInvalidInput, rail)
			}
			return a, nil
		}
		if rail == ledger.RailFiat && defaultFiat != nil {
			return *defaultFiat, nil
		}
		if rail == ledger.RailCryptoUSDT && defaultUSDT != nil {
			return *defaultUSDT, nil
		}
		return PayoutAccount{}, fmt.Errorf("%w: no active %s payout account bound", ErrAccountNotFound, rail)
	}

	// Determine overflow / preferred account
	var overflowAcc PayoutAccount
	if in.OverflowAccountID != 0 {
		a, ok := accByID[in.OverflowAccountID]
		if !ok {
			return PlanResult{}, ErrAccountNotFound
		}
		overflowAcc = a
	} else if in.PrimaryRail == ledger.RailCryptoUSDT && defaultUSDT != nil {
		overflowAcc = *defaultUSDT
	} else if defaultFiat != nil {
		overflowAcc = *defaultFiat
	} else if defaultUSDT != nil {
		overflowAcc = *defaultUSDT
	} else {
		return PlanResult{}, fmt.Errorf("%w: please bind at least one payout account", ErrAccountNotFound)
	}

	// Determine primary account if primary rail has available watermark
	var primaryAcc PayoutAccount
	hasPrimaryAvail := false
	if in.PrimaryRail == ledger.RailFiat && in.FiatWatermark.AvailableToReserveMinor() > 0 {
		hasPrimaryAvail = true
	} else if in.PrimaryRail == ledger.RailCryptoUSDT && in.USDTWatermark.AvailableToReserveMinor() > 0 {
		hasPrimaryAvail = true
	}
	if hasPrimaryAvail {
		pref := in.PrimaryAccountID
		if pref == 0 && overflowAcc.Rail == in.PrimaryRail {
			pref = overflowAcc.ID
		}
		var err error
		primaryAcc, err = pickAccountForRail(in.PrimaryRail, pref)
		if err != nil {
			return PlanResult{}, err
		}
	}

	// Compute fees for FIAT and CRYPTO_USDT using the exact network of each rail's concrete account (P2-4 fix)
	fiatFee, err := ComputeChannelFeeMinor(ledger.RailFiat, "", in.FX, in.Site.DisplayDecimals)
	if err != nil {
		return PlanResult{}, err
	}
	usdtNet := "TRC20"
	if hasPrimaryAvail && primaryAcc.Rail == ledger.RailCryptoUSDT && primaryAcc.Network != "" {
		usdtNet = primaryAcc.Network
	} else if overflowAcc.Rail == ledger.RailCryptoUSDT && overflowAcc.Network != "" {
		usdtNet = overflowAcc.Network
	}
	usdtFee, err := ComputeChannelFeeMinor(ledger.RailCryptoUSDT, usdtNet, in.FX, in.Site.DisplayDecimals)
	if err != nil {
		return PlanResult{}, err
	}

	wfPlan, err := ledger.PlanCashoutWaterfall(ledger.CashoutWaterfallRequest{
		PrimaryRail:           in.PrimaryRail,
		PreferredOverflowRail: overflowAcc.Rail,
		GrossMinor:            grossMinor,
		FiatWatermark:         in.FiatWatermark,
		USDTWatermark:         in.USDTWatermark,
		FiatFeeMinor:          fiatFee,
		USDTFeeMinor:          usdtFee,
	})
	if err != nil {
		if errors.Is(err, ledger.ErrPrimaryRailSettlementInflight) {
			return PlanResult{}, ErrPrimaryRailInflight
		}
		if errors.Is(err, ledger.ErrInsufficientNetPayout) {
			return PlanResult{}, ErrSplitUnsatisfiable
		}
		return PlanResult{}, err
	}

	if grossMicroUSD < int64(len(wfPlan.Legs)) {
		return PlanResult{}, ErrSplitUnsatisfiable
	}

	// Build each leg with exact channel policy checks, proportional gross_micro_usd allocation (exact sum!), and wire amounts.
	legs := make([]QuoteLegPlan, 0, len(wfPlan.Legs))
	var allocatedMicro int64
	var maxDestAfterMicro int64
	destAdded := make(map[string]int64, len(wfPlan.Legs))

	for idx, lp := range wfPlan.Legs {
		var acc PayoutAccount
		var pRail PrincipalRail
		if lp.WatermarkReserveMinor > 0 {
			acc = primaryAcc
			if lp.Rail == ledger.RailFiat {
				pRail = PrincipalFiat
			} else {
				pRail = PrincipalCryptoUSDT
			}
		} else {
			acc = overflowAcc
			pRail = PrincipalOverflow
		}

		chCfg, enabled := in.Policy.FindEnabledChannel(acc.ChannelCode)
		if !enabled {
			return PlanResult{}, ErrAccountChannelDisabled
		}
		if lp.GrossMinor < chCfg.MinPayoutMinor {
			return PlanResult{}, fmt.Errorf("%w: leg %d gross %d below channel %s min_payout_minor %d",
				ErrSplitUnsatisfiable, lp.LegIndex, lp.GrossMinor, chCfg.ChannelCode, chCfg.MinPayoutMinor)
		}
		if chCfg.MaxPayoutMinor > 0 && lp.GrossMinor > chCfg.MaxPayoutMinor {
			return PlanResult{}, fmt.Errorf("%w: leg %d gross %d exceeds channel %s max_payout_minor %d",
				ErrSplitUnsatisfiable, lp.LegIndex, lp.GrossMinor, chCfg.ChannelCode, chCfg.MaxPayoutMinor)
		}
		// Recompute exact fee using THIS leg's concrete account network
		legFee, err := ComputeChannelFeeMinor(lp.Rail, acc.Network, in.FX, in.Site.DisplayDecimals)
		if err != nil {
			return PlanResult{}, err
		}
		if lp.GrossMinor <= legFee {
			return PlanResult{}, ErrSplitUnsatisfiable
		}
		legNet := lp.GrossMinor - legFee
		wireCur, wireAmt, err := ComputeWireAmount(lp.Rail, in.Site.Currency, legNet, in.FX, in.Site.DisplayDecimals)
		if err != nil {
			return PlanResult{}, err
		}

		// Exact proportional split of grossMicroUSD across legs so sum(leg.GrossMicroUSD) == grossMicroUSD
		var legMicro int64
		if idx == len(wfPlan.Legs)-1 {
			legMicro = grossMicroUSD - allocatedMicro
		} else {
			q := new(big.Int).Mul(big.NewInt(grossMicroUSD), big.NewInt(lp.GrossMinor))
			q.Quo(q, big.NewInt(grossMinor))
			legMicro = q.Int64()
			if legMicro <= 0 {
				legMicro = 1
			}
			allocatedMicro += legMicro
		}

		// Watermark reserve micro_usd capped strictly by available watermark micro_usd
		var wmReserveMicro int64
		if lp.WatermarkReserveMinor > 0 {
			var wmState ledger.RailWatermarkState
			if lp.Rail == ledger.RailFiat {
				wmState = in.FiatWatermark
			} else {
				wmState = in.USDTWatermark
			}
			availMinor := wmState.AvailableToReserveMinor()
			availMicro := wmState.AvailableToReserveMicroUSD()
			if availMicro <= 0 {
				return PlanResult{}, ErrQuoteStale
			}
			if lp.WatermarkReserveMinor >= availMinor {
				wmReserveMicro = availMicro
			} else {
				q := new(big.Int).Mul(big.NewInt(availMicro), big.NewInt(lp.WatermarkReserveMinor))
				q.Quo(q, big.NewInt(availMinor))
				wmReserveMicro = q.Int64()
				if wmReserveMicro <= 0 {
					wmReserveMicro = 1
				}
			}
		}

		usedDest := in.Dest24hUsedMap[acc.DestHMAC]
		destAdded[acc.DestHMAC] += legMicro
		if after := usedDest + destAdded[acc.DestHMAC]; after > maxDestAfterMicro {
			maxDestAfterMicro = after
		}

		legs = append(legs, QuoteLegPlan{
			LegSeq:                   lp.LegIndex,
			Rail:                     lp.Rail,
			PrincipalRail:            pRail,
			WatermarkReserveMinor:    lp.WatermarkReserveMinor,
			WatermarkReserveMicroUSD: wmReserveMicro,
			PayoutAccountID:          acc.ID,
			ChannelCode:              acc.ChannelCode,
			Network:                  acc.Network,
			MaskedLabel:              acc.MaskedLabel,
			DestHMAC:                 acc.DestHMAC,
			ProviderTokenRef:         acc.ProviderTokenRef,
			GrossMinor:               lp.GrossMinor,
			GrossMicroUSD:            legMicro,
			FeeMinor:                 legFee,
			NetMinor:                 legNet,
			WireCurrency:             wireCur,
			WireAmountMinor:          wireAmt,
			Dest24hUsedMicroUSD:      usedDest,
		})
	}

	var totalFee, totalNet int64
	for _, l := range legs {
		totalFee += l.FeeMinor
		totalNet += l.NetMinor
	}
	if totalFee+totalNet != grossMinor || totalNet <= 0 {
		return PlanResult{}, ErrSplitUnsatisfiable
	}

	tier, riskFlags := EvaluateApprovalTier(
		in.AccountMode,
		grossMicroUSD,
		in.User24hUsedMicro+grossMicroUSD,
		maxDestAfterMicro,
		in.SiteDailyOutflow+grossMicroUSD,
		in.Policy,
		len(legs) == 2,
	)

	digest := ComputeQuoteDigest(
		in.Site.SiteCode, in.UserID, in.Site.Currency, in.FX.ID, in.PolicyVersion,
		itemIDs, grossMinor, grossMicroUSD, totalFee, totalNet, legs,
	)
	payload := QuotePayloadSnapshot{
		VaultItemIDs:         itemIDs,
		PrimaryRail:          string(in.PrimaryRail),
		PrimaryAccountID:     primaryAcc.ID,
		OverflowAccountID:    overflowAcc.ID,
		FXRateVersion:        in.FX.Version,
		SellRateMicro:        in.FX.SellRateMicro,
		FiatPayoutFeeMinor:   in.FX.FiatPayoutFeeMinor,
		USDTTRC20FeeMicroUSD: in.FX.USDTTRC20FeeMicroUSD,
		USDTBEP20FeeMicroUSD: in.FX.USDTBEP20FeeMicroUSD,
		Legs:                 legs,
	}

	return PlanResult{
		ItemIDs:       itemIDs,
		GrossMinor:    grossMinor,
		GrossMicroUSD: grossMicroUSD,
		TotalFeeMinor: totalFee,
		TotalNetMinor: totalNet,
		Legs:          legs,
		Payload:       payload,
		QuoteDigest:   digest,
		ApprovalTier:  tier,
		RiskFlags:     riskFlags,
	}, nil
}

func dedupSortedIDs(ids []idgen.ID) []idgen.ID {
	seen := make(map[idgen.ID]bool, len(ids))
	out := make([]idgen.ID, 0, len(ids))
	for _, id := range ids {
		if id == 0 || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

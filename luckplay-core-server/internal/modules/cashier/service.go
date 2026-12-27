package cashier

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/modules/marketing/mktport"
	"luckplay-core-server/internal/platform/idgen"
)

// ShippingCallbackHandler handles SHIPPING_FEE payin callbacks routed from NATS JetStream Pull (S5.3).
type ShippingCallbackHandler func(ctx context.Context, attempt PaymentAttempt, cb PayinCallbackMessage, paidAtUTC time.Time) (SettlementOutcome, error)

type Service struct {
	repo            Repository
	cfg             ConfigProvider
	hub             PayinHubClient
	idGen           *idgen.Generator
	clock           func() time.Time
	shippingHandler ShippingCallbackHandler
	benefitPort     mktport.TopupBenefitPort
}

func (s *Service) SetShippingCallbackHandler(fn ShippingCallbackHandler) {
	s.shippingHandler = fn
}

func (s *Service) SetBenefitPort(p mktport.TopupBenefitPort) {
	s.benefitPort = p
	if mr, ok := s.repo.(*MySQLRepository); ok {
		mr.SetBenefitPort(p)
	}
}

func NewService(repo Repository, cfg ConfigProvider, hub PayinHubClient, idGen *idgen.Generator, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if mysql, ok := repo.(*MySQLRepository); ok {
		mysql.deadlineGen = idGen
	}
	return &Service{
		repo:  repo,
		cfg:   cfg,
		hub:   hub,
		idGen: idGen,
		clock: clock,
	}
}

func generateAttemptNo(nowUTC time.Time) (string, error) {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return fmt.Sprintf("PAY%s%s", nowUTC.UTC().Format("20060102"), strings.ToUpper(hex.EncodeToString(b[:]))), nil
}

// GetWalletSummary returns the player's single merged playable balance (100% Zone 2 MySQL read).
func (s *Service) GetWalletSummary(ctx context.Context, userID idgen.ID) (WalletSummary, error) {
	siteCode, homeCur, isFrozen, firstDep, primaryRail, err := s.repo.GetUserSummaryState(ctx, userID)
	if err != nil {
		return WalletSummary{}, err
	}
	if isFrozen {
		return WalletSummary{}, ErrAccountFrozen
	}
	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return WalletSummary{}, ErrSiteUnavailable
	}
	acc, exists, err := s.repo.GetWalletAccount(ctx, userID)
	if err != nil {
		return WalletSummary{}, err
	}
	var playable int64
	if exists {
		playable, err = acc.PlayableBalanceMinor()
		if err != nil {
			return WalletSummary{}, err
		}
	}
	return WalletSummary{
		SiteCode:              siteCode,
		Currency:              homeCur,
		DisplaySymbol:         site.DisplaySymbol,
		DisplayDecimals:       site.DisplayDecimals,
		PlayableBalanceMinor:  playable,
		FirstDepositCompleted: firstDep,
		ActivePrimaryRail:     primaryRail,
	}, nil
}

// ListTopups returns cursor-paginated top-up attempts for the player (0 JOIN, no OFFSET).
func (s *Service) ListTopups(ctx context.Context, siteCode string, userID idgen.ID, cursorID idgen.ID, limit int) ([]PaymentAttempt, error) {
	items, err := s.repo.ListTopupAttemptsCursor(ctx, strings.ToUpper(strings.TrimSpace(siteCode)), userID, cursorID, limit)
	now := s.clock().UTC()
	for i := range items {
		a := &items[i]
		if (a.Status == StatusInitiated || a.Status == StatusPendingPay) && !now.Before(a.PayExpiresAt) {
			a.Status = StatusExpired
			a.CashierURL = ""
		}
	}
	return items, err
}

type CreateTopupInput struct {
	UserID            idgen.ID
	UserPublicUID     string
	SiteCode          string
	ChannelCode       string
	CreditAmountMinor int64
	VoucherID         *idgen.ID
	IdempotencyKey    string
}

type QuoteTopupInput struct {
	UserID            idgen.ID
	SiteCode          string
	ChannelCode       string
	CreditAmountMinor int64
	VoucherID         *idgen.ID
}

// QuoteTopup previews wire amount, frozen micro_usd, and best-of marketing bonus (S7.1) without locking any state.
func (s *Service) QuoteTopup(ctx context.Context, in QuoteTopupInput) (TopupQuoteResult, error) {
	siteCode := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	now := s.clock().UTC()
	uSite, uCur, isFrozen, firstDep, _, err := s.repo.GetUserSummaryState(ctx, in.UserID)
	if err != nil {
		return TopupQuoteResult{}, err
	}
	if isFrozen {
		return TopupQuoteResult{}, ErrAccountFrozen
	}
	if !strings.EqualFold(uSite, siteCode) {
		return TopupQuoteResult{}, ErrSiteUnavailable
	}
	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return TopupQuoteResult{}, ErrSiteUnavailable
	}
	topupPol, ok, err := s.cfg.GetActiveTopupPolicy(ctx, siteCode, now)
	if err != nil {
		return TopupQuoteResult{}, err
	}
	if !ok || !topupPol.Enabled {
		return TopupQuoteResult{}, ErrTopupPolicyClosed
	}
	ch, ok := findEnabledChannel(topupPol, in.ChannelCode)
	if !ok || !ledger.ValidActiveRail(ch.Rail) {
		return TopupQuoteResult{}, ErrTopupPolicyClosed
	}
	if in.CreditAmountMinor < ch.MinCreditMinor || in.CreditAmountMinor > ch.MaxCreditMinor {
		return TopupQuoteResult{}, ErrInvalidAmount
	}
	fx, ok, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return TopupQuoteResult{}, err
	}
	if !ok {
		return TopupQuoteResult{}, ErrFXRateUnavailable
	}
	wireMinor, frozenMicroUSD, err := ComputeQuoteAmounts(ch.Rail, uCur, site.DisplayDecimals, ch.WireCurrency, in.CreditAmountMinor, fx)
	if err != nil {
		return TopupQuoteResult{}, err
	}
	var benefit mktport.TopupBenefitQuote
	if s.benefitPort != nil {
		benefit, err = s.benefitPort.QuoteTopupBenefit(ctx, mktport.TopupBenefitQuoteInput{
			SiteCode:              siteCode,
			Currency:              uCur,
			UserID:                in.UserID,
			CreditAmountMinor:     in.CreditAmountMinor,
			FirstDepositCompleted: firstDep,
			VoucherID:             in.VoucherID,
			NowUTC:                now,
		})
		if err != nil {
			return TopupQuoteResult{}, err
		}
	}
	return TopupQuoteResult{
		SiteCode:          siteCode,
		ChannelCode:       strings.ToUpper(strings.TrimSpace(ch.ChannelCode)),
		Rail:              string(ch.Rail),
		WireCurrency:      strings.ToUpper(strings.TrimSpace(ch.WireCurrency)),
		WireAmountMinor:   wireMinor,
		CreditCurrency:    uCur,
		CreditAmountMinor: in.CreditAmountMinor,
		FrozenMicroUSD:    frozenMicroUSD,
		Benefit:           benefit,
	}, nil
}

func findEnabledChannel(pol TopupPolicyConfig, channelCode string) (TopupChannelConfig, bool) {
	want := strings.ToUpper(strings.TrimSpace(channelCode))
	for _, ch := range pol.Channels {
		if strings.EqualFold(strings.TrimSpace(ch.ChannelCode), want) && ch.Enabled {
			return ch, true
		}
	}
	return TopupChannelConfig{}, false
}

func findChannelAnyStatus(pol TopupPolicyConfig, channelCode string) (TopupChannelConfig, bool) {
	want := strings.ToUpper(strings.TrimSpace(channelCode))
	for _, ch := range pol.Channels {
		if strings.EqualFold(strings.TrimSpace(ch.ChannelCode), want) {
			return ch, true
		}
	}
	return TopupChannelConfig{}, false
}

// CreateTopup follows §5.10.3 strictly:
// Phase 1: short DB tx to validate policy/FX and persist INITIATED attempt (release all locks).
// Phase 2: lock-free S2S call to external-hub :18712 (6s hard timeout).
// Phase 3: short DB tx to transition INITIATED -> PENDING_PAY.
func (s *Service) CreateTopup(ctx context.Context, in CreateTopupInput) (PaymentAttempt, error) {
	idemKey := strings.TrimSpace(in.IdempotencyKey)
	if idemKey == "" {
		return PaymentAttempt{}, ErrInvalidIdempotencyKey
	}
	siteCode := strings.ToUpper(strings.TrimSpace(in.SiteCode))
	now := s.clock().UTC()

	// Verify user state & site
	uSite, uCur, isFrozen, _, _, err := s.repo.GetUserSummaryState(ctx, in.UserID)
	if err != nil {
		return PaymentAttempt{}, err
	}
	if isFrozen {
		return PaymentAttempt{}, ErrAccountFrozen
	}
	if !strings.EqualFold(uSite, siteCode) {
		return PaymentAttempt{}, ErrSiteUnavailable
	}
	site, err := s.cfg.GetActiveSite(ctx, siteCode)
	if err != nil {
		return PaymentAttempt{}, ErrSiteUnavailable
	}
	if !strings.EqualFold(uCur, site.Currency) {
		return PaymentAttempt{}, ErrSiteUnavailable
	}

	// Verify TOPUP policy & channel (Unconfigured = Closed)
	topupPol, ok, err := s.cfg.GetActiveTopupPolicy(ctx, siteCode, now)
	if err != nil {
		return PaymentAttempt{}, err
	}
	if !ok || !topupPol.Enabled {
		return PaymentAttempt{}, ErrTopupPolicyClosed
	}
	ch, ok := findEnabledChannel(topupPol, in.ChannelCode)
	if !ok || !ledger.ValidActiveRail(ch.Rail) {
		return PaymentAttempt{}, ErrTopupPolicyClosed
	}
	if ch.MinCreditMinor <= 0 || ch.MaxCreditMinor <= 0 || ch.MinCreditMinor > ch.MaxCreditMinor {
		return PaymentAttempt{}, ErrTopupPolicyClosed
	}
	if in.CreditAmountMinor < ch.MinCreditMinor || in.CreditAmountMinor > ch.MaxCreditMinor {
		return PaymentAttempt{}, ErrInvalidAmount
	}

	// Lock active FX version (zero default fallback!)
	fx, ok, err := s.cfg.GetActiveFXRate(ctx, siteCode, now)
	if err != nil {
		return PaymentAttempt{}, err
	}
	if !ok {
		return PaymentAttempt{}, ErrFXRateUnavailable
	}

	wireMinor, frozenMicroUSD, err := ComputeQuoteAmounts(ch.Rail, uCur, site.DisplayDecimals, ch.WireCurrency, in.CreditAmountMinor, fx)
	if err != nil {
		return PaymentAttempt{}, err
	}

	ttlSec := topupPol.QuoteTTLSeconds
	if ttlSec <= 0 {
		ttlSec = DefaultQuoteTTLSeconds
	}

	attID, err := s.idGen.NextID()
	if err != nil {
		return PaymentAttempt{}, err
	}
	attNo, err := generateAttemptNo(now)
	if err != nil {
		return PaymentAttempt{}, err
	}
	fxID := fx.ID
	actor := "usr:" + strings.TrimSpace(in.UserPublicUID)

	// Phase 1: short DB transaction — persist INITIATED and release locks before any external HTTP.
	createdRes, err := s.repo.CreateInitiatedAttemptTx(ctx, PaymentAttempt{
		ID:                attID,
		AttemptNo:         attNo,
		SiteCode:          siteCode,
		UserID:            in.UserID,
		Purpose:           PurposeTopup,
		Rail:              string(ch.Rail),
		ChannelCode:       strings.ToUpper(strings.TrimSpace(ch.ChannelCode)),
		IdempotencyKey:    idemKey,
		FXRateSnapshotID:  &fxID,
		WireCurrency:      strings.ToUpper(strings.TrimSpace(ch.WireCurrency)),
		WireAmountMinor:   wireMinor,
		CreditCurrency:    uCur,
		CreditAmountMinor: in.CreditAmountMinor,
		FrozenMicroUSD:    frozenMicroUSD,
		FeeMinor:          0,
		Status:            StatusInitiated,
		AppliedVoucherID:  in.VoucherID,
		PayExpiresAt:      now.Add(time.Duration(ttlSec) * time.Second).Truncate(time.Microsecond),
		CreatedAt:         now,
		UpdatedAt:         now,
	}, actor)
	if err != nil {
		return PaymentAttempt{}, err
	}
	if createdRes.Existing {
		if createdRes.Attempt.Status == StatusPendingPay && !now.Before(createdRes.Attempt.PayExpiresAt) {
			return PaymentAttempt{}, ErrAttemptExpired
		}
		if createdRes.Attempt.Status != StatusInitiated {
			return createdRes.Attempt, nil
		}
		if !now.Before(createdRes.Attempt.PayExpiresAt.UTC()) {
			_ = s.repo.MarkAttemptExpiredTx(ctx, createdRes.Attempt.ID, "sys:cashier", now)
			return PaymentAttempt{}, ErrAttemptExpired
		}
		return PaymentAttempt{}, ErrIdempotencyInProgress
	}
	att := createdRes.Attempt

	// Phase 2: lock-free outbound S2S call to external-hub :18712 (6s hard timeout)
	if s.hub == nil {
		_ = s.repo.MarkAttemptCreateFailedTx(ctx, att.ID, "HUB_CLIENT_UNCONFIGURED", "sys:cashier", s.clock().UTC())
		return PaymentAttempt{}, ErrProviderUnavailable
	}
	hubResp, err := s.hub.CreatePayin(ctx, HubCreatePayinRequest{
		AttemptNo:       att.AttemptNo,
		SiteCode:        att.SiteCode,
		Purpose:         att.Purpose,
		Rail:            att.Rail,
		ChannelCode:     att.ChannelCode,
		WireCurrency:    att.WireCurrency,
		WireAmountMinor: att.WireAmountMinor,
		PayExpiresAtUTC: att.PayExpiresAt.UTC().Format(time.RFC3339),
	})
	if err != nil {
		_ = s.repo.MarkAttemptCreateFailedTx(ctx, att.ID, "HUB_CREATE_FAILED", "sys:cashier", s.clock().UTC())
		return PaymentAttempt{}, fmt.Errorf("%w: %v", ErrProviderUnavailable, err)
	}

	// Phase 3: short DB transaction — transition INITIATED -> PENDING_PAY
	return s.repo.MarkAttemptPendingPayTx(ctx, att.ID, hubResp.ProviderCode, hubResp.ProviderOrderNo, hubResp.CashierURL, "sys:cashier", s.clock().UTC())
}

// ProcessPayinCallback handles a pulled callback message from NATS JetStream idempotently.
func (s *Service) ProcessPayinCallback(ctx context.Context, cb PayinCallbackMessage) (SettlementOutcome, error) {
	status := strings.ToUpper(strings.TrimSpace(cb.Status))
	if status != "SUCCEEDED" && status != "FAILED" {
		return SettlementOutcome{}, fmt.Errorf("%w: unsupported status %q", ErrInvalidCallback, cb.Status)
	}
	cb.Status = status
	if status == "SUCCEEDED" && (strings.TrimSpace(cb.ProviderCode) == "" || strings.TrimSpace(cb.ProviderTxID) == "") {
		return SettlementOutcome{}, fmt.Errorf("%w: SUCCEEDED callback requires non-empty provider_code and provider_tx_id", ErrInvalidCallback)
	}

	now := s.clock().UTC()
	var paidAt time.Time
	if rawPaid := strings.TrimSpace(cb.PaidAtUTC); rawPaid != "" {
		parsed, err := time.Parse(time.RFC3339, rawPaid)
		if err != nil {
			parsed, err = time.Parse(time.RFC3339Nano, rawPaid)
		}
		if err != nil {
			return SettlementOutcome{}, fmt.Errorf("%w: invalid paid_at_utc", ErrInvalidCallback)
		}
		paidAt = parsed.UTC()
	} else if status == "SUCCEEDED" {
		return SettlementOutcome{}, fmt.Errorf("%w: missing paid_at_utc on SUCCEEDED callback", ErrInvalidCallback)
	} else {
		paidAt = now
	}

	att, err := s.repo.FindAttemptByNo(ctx, cb.AttemptNo)
	if err != nil {
		return SettlementOutcome{}, err
	}
	if att.Purpose == PurposeShippingFee {
		if s.shippingHandler == nil {
			return SettlementOutcome{}, fmt.Errorf("%w: shipping callback handler not registered", ErrInvalidCallback)
		}
		return s.shippingHandler(ctx, att, cb, paidAt)
	}
	if att.Purpose != PurposeTopup {
		return SettlementOutcome{}, fmt.Errorf("%w: unsupported attempt purpose %q", ErrInvalidCallback, att.Purpose)
	}

	// Determine first-deposit qualification & channel cooldown from active site policies (fail-closed on DB errors & unconfigured).
	pol, polOK, err := s.cfg.GetActiveTopupPolicy(ctx, att.SiteCode, now)
	if err != nil {
		return SettlementOutcome{}, err
	}
	var cooldownSec int64
	if polOK {
		if ch, found := findChannelAnyStatus(pol, att.ChannelCode); found && ch.CooldownSeconds > 0 {
			cooldownSec = ch.CooldownSeconds
		}
	}

	// T0-6 Unconfigured = Closed: require an active, enabled FIRST_DEPOSIT policy to trigger first-deposit unlock.
	fdPol, fdOK, err := s.cfg.GetActiveFirstDepositPolicy(ctx, att.SiteCode, now)
	if err != nil {
		return SettlementOutcome{}, err
	}
	qualifiesFirstDep := att.Purpose == PurposeTopup && fdOK && fdPol.Enabled &&
		(fdPol.MinQualifyingMinor <= 0 || att.CreditAmountMinor >= fdPol.MinQualifyingMinor)

	return s.repo.SettlePayinCallbackTx(ctx, SettleAttemptParams{
		AttemptID:             att.ID,
		Callback:              cb,
		PaidAtUTC:             paidAt,
		NowUTC:                now,
		QualifiesFirstDeposit: qualifiesFirstDep,
		CooldownSeconds:       cooldownSec,
		Actor:                 "sys:payin_pull_worker",
		NewID:                 s.idGen.NextID,
	})
}

func (s *Service) SeedTreasuryReserve(ctx context.Context, siteCode string, rail ledger.Rail, addMicroUSD int64, actor string) (TreasurySeedResult, error) {
	code := strings.ToUpper(strings.TrimSpace(siteCode))
	if _, err := s.cfg.GetActiveSite(ctx, code); err != nil {
		return TreasurySeedResult{}, ErrSiteUnavailable
	}
	return s.repo.SeedTreasuryReserveTx(ctx, code, rail, addMicroUSD, strings.TrimSpace(actor), s.clock().UTC())
}

// GetTreasurySummary returns real-time site & platform-wide reserve breakdown across FIAT and CRYPTO_USDT rails.
func (s *Service) GetTreasurySummary(ctx context.Context, siteCode string, canAccessSite func(string) bool) (TreasurySummaryResponse, error) {
	code := strings.ToUpper(strings.TrimSpace(siteCode))
	siteMeta, err := s.cfg.GetActiveSite(ctx, code)
	if err != nil {
		// Allow viewing treasury even if site is disabled; fill sensible defaults
		siteMeta = SiteContext{
			SiteCode:        code,
			Currency:        "USD",
			DisplaySymbol:   "$",
			DisplayDecimals: 2,
		}
	}
	fx, fxOK, _ := s.cfg.GetActiveFXRate(ctx, code, s.clock().UTC())

	allSites, allRails, err := s.repo.ListTreasurySnapshots(ctx)
	if err != nil {
		return TreasurySummaryResponse{}, err
	}

	siteMap := make(map[string]solvency.SiteState, len(allSites))
	for _, st := range allSites {
		sc := strings.ToUpper(strings.TrimSpace(st.SiteCode))
		siteMap[sc] = st
	}
	railMap := make(map[string]map[string]solvency.RailCoverBucket)
	for _, rb := range allRails {
		sc := strings.ToUpper(strings.TrimSpace(rb.SiteCode))
		if railMap[sc] == nil {
			railMap[sc] = make(map[string]solvency.RailCoverBucket)
		}
		railMap[sc][strings.ToUpper(string(rb.Rail))] = rb
	}

	curSite := siteMap[code]
	curLiab, _ := curSite.TotalCashLiabilityMicroUSD()
	siteBps, siteInf, siteHealthy := ComputeTreasuryCoverBps(curSite.UnencumberedReserveMicroUSD, curLiab)

	buildRailView := func(sc string, rName string) TreasuryRailSummary {
		rb := railMap[sc][rName]
		bps, inf, ok := ComputeTreasuryCoverBps(rb.UnencumberedReserveMicroUSD, rb.CommittedLiabilityMicroUSD)
		return TreasuryRailSummary{
			Rail:                        rName,
			UnencumberedReserveMicroUSD: rb.UnencumberedReserveMicroUSD,
			CommittedLiabilityMicroUSD:  rb.CommittedLiabilityMicroUSD,
			CoverBps:                    bps,
			Infinite:                    inf,
			Healthy:                     ok,
		}
	}

	curRails := []TreasuryRailSummary{
		buildRailView(code, string(ledger.RailFiat)),
		buildRailView(code, string(ledger.RailCryptoUSDT)),
	}

	// Aggregate platform totals across all sites this operator is authorized to view
	seenSites := make(map[string]bool)
	siteCodes := make([]string, 0, len(siteMap)+1)
	for sc := range siteMap {
		if !seenSites[sc] && (canAccessSite == nil || canAccessSite(sc)) {
			seenSites[sc] = true
			siteCodes = append(siteCodes, sc)
		}
	}
	for sc := range railMap {
		if !seenSites[sc] && (canAccessSite == nil || canAccessSite(sc)) {
			seenSites[sc] = true
			siteCodes = append(siteCodes, sc)
		}
	}
	if !seenSites[code] && (canAccessSite == nil || canAccessSite(code)) {
		seenSites[code] = true
		siteCodes = append(siteCodes, code)
	}
	// Deterministic sort
	for i := 0; i < len(siteCodes); i++ {
		for j := i + 1; j < len(siteCodes); j++ {
			if siteCodes[j] < siteCodes[i] {
				siteCodes[i], siteCodes[j] = siteCodes[j], siteCodes[i]
			}
		}
	}

	platform := TreasuryPlatformTotals{
		BySite: make([]TreasurySiteBreakdown, 0, len(siteCodes)),
	}
	for _, sc := range siteCodes {
		st := siteMap[sc]
		liab, _ := st.TotalCashLiabilityMicroUSD()
		fiatRes := railMap[sc][string(ledger.RailFiat)].UnencumberedReserveMicroUSD
		usdtRes := railMap[sc][string(ledger.RailCryptoUSDT)].UnencumberedReserveMicroUSD
		bps, inf, ok := ComputeTreasuryCoverBps(st.UnencumberedReserveMicroUSD, liab)

		platform.TotalReserveMicroUSD += st.UnencumberedReserveMicroUSD
		platform.FiatReserveMicroUSD += fiatRes
		platform.CryptoUSDTReserveMicroUSD += usdtRes
		platform.TotalCashLiabilityMicroUSD += liab
		platform.BySite = append(platform.BySite, TreasurySiteBreakdown{
			SiteCode:                   sc,
			TotalReserveMicroUSD:       st.UnencumberedReserveMicroUSD,
			FiatReserveMicroUSD:        fiatRes,
			CryptoUSDTReserveMicroUSD:  usdtRes,
			TotalCashLiabilityMicroUSD: liab,
			ReconcileOnly:              st.ReconcileOnly,
			CoverBps:                   bps,
			Infinite:                   inf,
			Healthy:                    ok,
		})
	}
	platform.SiteCount = len(platform.BySite)

	resp := TreasurySummaryResponse{
		SiteCode:                          code,
		Currency:                          siteMeta.Currency,
		DisplaySymbol:                     siteMeta.DisplaySymbol,
		DisplayDecimals:                   siteMeta.DisplayDecimals,
		UnencumberedReserveMicroUSD:       curSite.UnencumberedReserveMicroUSD,
		TotalCashLiabilityMicroUSD:        curLiab,
		EligibleKeptCeilingMicroUSD:       curSite.EligibleKeptCeilingMicroUSD,
		LockedPromoCeilingMicroUSD:        curSite.LockedPromoCeilingMicroUSD,
		OrderPreReservedMicroUSD:          curSite.OrderPreReservedMicroUSD,
		InflightPayoutsMicroUSD:           curSite.InflightPayoutsMicroUSD,
		HoldPayablesMicroUSD:              curSite.HoldPayablesMicroUSD,
		UnprocuredFuturesExposureMicroUSD: curSite.UnprocuredFuturesExposureMicroUSD,
		ReconcileOnly:                     curSite.ReconcileOnly,
		SiteCoverBps:                      siteBps,
		Infinite:                          siteInf,
		Healthy:                           siteHealthy,
		Rails:                             curRails,
		PlatformTotals:                    platform,
	}
	if fxOK {
		resp.BuyRateMicro = fx.BuyRateMicro
		resp.SellRateMicro = fx.SellRateMicro
	}
	return resp, nil
}

// Helper for verifying errors outside package
func IsDuplicateProviderTx(err error) bool {
	return errors.Is(err, ErrProviderTxDuplicate)
}

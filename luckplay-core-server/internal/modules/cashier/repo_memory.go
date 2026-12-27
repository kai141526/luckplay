package cashier

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/kernel/ledger"
	"luckplay-core-server/internal/kernel/solvency"
	"luckplay-core-server/internal/platform/idgen"
)

type memUserState struct {
	PublicUID             string
	SiteCode              string
	HomeCurrency          string
	IsFrozen              bool
	FirstDepositCompleted bool
	ActivePrimaryRail     string
	FirstDepositRail      string
}

// MemoryRepository is a concurrency-safe in-memory Repository for pure unit tests and no-DB local runs.
type MemoryRepository struct {
	mu                 sync.RWMutex
	users              map[idgen.ID]*memUserState
	wallets            map[idgen.ID]*ledger.Account
	lotEntries         []WalletLotEntry
	railNets           map[string]*ledger.RailWatermarkState
	railEvents         []RailDepositEvent
	attemptsByID       map[idgen.ID]*PaymentAttempt
	attemptByNo        map[string]idgen.ID
	attemptIdem        map[string]idgen.ID
	providerTxs        map[string]idgen.ID
	solvencyMap        map[string]*solvency.SiteState
	railCovers         map[string]*solvency.RailCoverBucket
	outboxEvents       []OutboxEventRow
	anomalyResolutions map[idgen.ID]*PaymentAnomalyResolution
}

func NewMemoryRepository() *MemoryRepository {
	return &MemoryRepository{
		users:              make(map[idgen.ID]*memUserState),
		wallets:            make(map[idgen.ID]*ledger.Account),
		railNets:           make(map[string]*ledger.RailWatermarkState),
		attemptsByID:       make(map[idgen.ID]*PaymentAttempt),
		attemptByNo:        make(map[string]idgen.ID),
		attemptIdem:        make(map[string]idgen.ID),
		providerTxs:        make(map[string]idgen.ID),
		solvencyMap:        make(map[string]*solvency.SiteState),
		railCovers:         make(map[string]*solvency.RailCoverBucket),
		anomalyResolutions: make(map[idgen.ID]*PaymentAnomalyResolution),
	}
}

// SeedUser registers a user in memory for tests (in MySQL mode bd_users comes from S1.2).
func (m *MemoryRepository) SeedUser(userID idgen.ID, publicUID, siteCode, homeCurrency string, isFrozen bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.users[userID] = &memUserState{
		PublicUID:    publicUID,
		SiteCode:     siteCode,
		HomeCurrency: homeCurrency,
		IsFrozen:     isFrozen,
	}
}

// SeedFreeLockedBalance seeds an initial FREE_LOCKED balance to test first-deposit unlock migration.
func (m *MemoryRepository) SeedFreeLockedBalance(userID idgen.ID, siteCode, currency string, minor, microUSD int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	acc, ok := m.wallets[userID]
	if !ok {
		acc = &ledger.Account{UserID: int64(userID), SiteCode: siteCode, Currency: ledger.Currency(currency), Version: 1}
		m.wallets[userID] = acc
	}
	acc.FreeLockedMinor += minor
	acc.FreeLockedMicroUSD += microUSD
}

func (m *MemoryRepository) GetWalletAccount(_ context.Context, userID idgen.ID) (ledger.Account, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	acc, ok := m.wallets[userID]
	if !ok {
		return ledger.Account{}, false, nil
	}
	return *acc, true, nil
}

func (m *MemoryRepository) GetUserSummaryState(_ context.Context, userID idgen.ID) (string, string, bool, bool, string, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	u, ok := m.users[userID]
	if !ok {
		return "", "", false, false, "", ErrAttemptNotFound
	}
	return u.SiteCode, u.HomeCurrency, u.IsFrozen, u.FirstDepositCompleted, u.ActivePrimaryRail, nil
}

func (m *MemoryRepository) ListTopupAttemptsCursor(_ context.Context, siteCode string, userID idgen.ID, cursorID idgen.ID, limit int) ([]PaymentAttempt, error) {
	if limit <= 0 || limit > MaxTopupListLimit {
		limit = DefaultTopupListLimit
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	var list []PaymentAttempt
	for _, a := range m.attemptsByID {
		if a.SiteCode == siteCode && a.UserID == userID && a.Purpose == PurposeTopup {
			if cursorID == 0 || a.ID < cursorID {
				list = append(list, *a)
			}
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].ID > list[j].ID })
	if len(list) > limit {
		list = list[:limit]
	}
	return list, nil
}

func (m *MemoryRepository) FindAttemptByNo(_ context.Context, attemptNo string) (PaymentAttempt, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	id, ok := m.attemptByNo[strings.TrimSpace(attemptNo)]
	if !ok {
		return PaymentAttempt{}, ErrAttemptNotFound
	}
	return *m.attemptsByID[id], nil
}

func (m *MemoryRepository) CreateInitiatedAttemptTx(_ context.Context, attempt PaymentAttempt, _ string) (CreateAttemptResult, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	idemKey := fmt.Sprintf("%d:%s:%s", attempt.UserID, attempt.Purpose, attempt.IdempotencyKey)
	if existingID, ok := m.attemptIdem[idemKey]; ok {
		existing := *m.attemptsByID[existingID]
		if !sameAttemptIdemParams(existing, attempt) {
			return CreateAttemptResult{}, ErrIdempotencyConflict
		}
		return CreateAttemptResult{Attempt: existing, Existing: true}, nil
	}
	cp := attempt
	cp.Status = StatusInitiated
	cp.Version = 1
	m.attemptsByID[cp.ID] = &cp
	m.attemptByNo[cp.AttemptNo] = cp.ID
	m.attemptIdem[idemKey] = cp.ID
	return CreateAttemptResult{Attempt: cp, Existing: false}, nil
}

func (m *MemoryRepository) MarkAttemptPendingPayTx(_ context.Context, attemptID idgen.ID, providerCode, providerOrderNo, cashierURL, _ string, nowUTC time.Time) (PaymentAttempt, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.attemptsByID[attemptID]
	if !ok {
		return PaymentAttempt{}, ErrAttemptNotFound
	}
	if a.Status == StatusInitiated {
		a.Status = StatusPendingPay
		a.ProviderCode = providerCode
		a.ProviderOrderNo = providerOrderNo
		a.CashierURL = cashierURL
		a.Version++
		a.UpdatedAt = nowUTC.UTC()
		return *a, nil
	}
	if a.Status == StatusPendingPay {
		return *a, nil
	}
	return PaymentAttempt{}, fmt.Errorf("%w: attempt status transitioned to %s concurrently", ErrProviderUnavailable, a.Status)
}

func (m *MemoryRepository) MarkAttemptCreateFailedTx(_ context.Context, attemptID idgen.ID, reason, _ string, nowUTC time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if a, ok := m.attemptsByID[attemptID]; ok && a.Status == StatusInitiated {
		a.Status = StatusFailed
		a.FailureReason = reason
		a.Version++
		a.UpdatedAt = nowUTC.UTC()
	}
	return nil
}

func (m *MemoryRepository) MarkAttemptExpiredTx(_ context.Context, attemptID idgen.ID, _ string, nowUTC time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if a, ok := m.attemptsByID[attemptID]; ok && (a.Status == StatusInitiated || a.Status == StatusPendingPay) {
		a.Status = StatusExpired
		a.FailureReason = "PAY_WINDOW_EXPIRED"
		a.Version++
		a.UpdatedAt = nowUTC.UTC()
	}
	return nil
}

func (m *MemoryRepository) SettlePayinCallbackTx(_ context.Context, p SettleAttemptParams) (SettlementOutcome, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	att, ok := m.attemptsByID[p.AttemptID]
	if !ok {
		return SettlementOutcome{}, ErrAttemptNotFound
	}
	u, ok := m.users[att.UserID]
	if !ok {
		return SettlementOutcome{}, ErrAttemptNotFound
	}

	cbStatus := strings.ToUpper(strings.TrimSpace(p.Callback.Status))
	cbProvCode := strings.TrimSpace(p.Callback.ProviderCode)
	provTxID := strings.TrimSpace(p.Callback.ProviderTxID)

	switch att.Status {
	case StatusSettled, StatusLatePaidRefundPending, StatusAmountMismatchHold:
		if cbStatus == "SUCCEEDED" && provTxID != "" && att.ProviderTxID != "" && provTxID != att.ProviderTxID {
			return SettlementOutcome{}, ErrConflictingSecondPayment
		}
		return SettlementOutcome{
			AttemptID:        att.ID,
			AttemptNo:        att.AttemptNo,
			FinalStatus:      att.Status,
			AlreadyProcessed: true,
		}, nil
	case StatusFailed:
		if cbStatus == "FAILED" {
			return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: att.Status, AlreadyProcessed: true}, nil
		}
		return SettlementOutcome{}, ErrConflictingSecondPayment
	case StatusExpired:
		if cbStatus == "FAILED" {
			return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: att.Status, AlreadyProcessed: true}, nil
		}
	case StatusInitiated, StatusPendingPay:
	default:
		return SettlementOutcome{}, fmt.Errorf("%w: unexpected attempt status %s", ErrInvalidCallback, att.Status)
	}

	identityMismatch := strings.TrimSpace(p.Callback.AttemptNo) != att.AttemptNo ||
		!strings.EqualFold(strings.TrimSpace(p.Callback.SiteCode), att.SiteCode) ||
		!strings.EqualFold(strings.TrimSpace(p.Callback.Rail), att.Rail) ||
		!strings.EqualFold(strings.TrimSpace(p.Callback.ChannelCode), att.ChannelCode) ||
		(att.ProviderCode != "" && !strings.EqualFold(cbProvCode, att.ProviderCode))

	effectiveProvCode := att.ProviderCode
	if effectiveProvCode == "" {
		effectiveProvCode = cbProvCode
	}
	txKey := effectiveProvCode + ":" + provTxID
	if provTxID != "" {
		if claimedBy, exists := m.providerTxs[txKey]; exists && claimedBy != att.ID {
			return SettlementOutcome{}, ErrProviderTxDuplicate
		}
	}

	if cbStatus == "FAILED" {
		if identityMismatch || effectiveProvCode == "" {
			return SettlementOutcome{}, fmt.Errorf("%w: FAILED callback identity mismatch", ErrInvalidCallback)
		}
		att.Status = StatusFailed
		att.ProviderCode = effectiveProvCode
		att.ProviderTxID = provTxID
		att.FailureReason = strings.TrimSpace(p.Callback.FailureReason)
		att.Version++
		att.UpdatedAt = p.NowUTC.UTC()
		if provTxID != "" {
			m.providerTxs[txKey] = att.ID
		}
		return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: StatusFailed}, nil
	}

	if cbStatus != "SUCCEEDED" || effectiveProvCode == "" || provTxID == "" {
		return SettlementOutcome{}, fmt.Errorf("%w: SUCCEEDED callback missing provider_code or provider_tx_id", ErrInvalidCallback)
	}
	if p.PaidAtUTC.UTC().Before(att.CreatedAt.UTC().Add(-5 * time.Second)) {
		return SettlementOutcome{}, fmt.Errorf("%w: paid_at_utc precedes attempt created_at", ErrInvalidCallback)
	}

	// §5.10.4 cross-verification
	amountOrCurMismatch := !strings.EqualFold(strings.TrimSpace(p.Callback.WireCurrency), att.WireCurrency) ||
		p.Callback.WireAmountMinor != att.WireAmountMinor
	if identityMismatch || amountOrCurMismatch {
		att.Status = StatusAmountMismatchHold
		att.ProviderCode = effectiveProvCode
		att.ProviderTxID = provTxID
		t := p.PaidAtUTC.UTC()
		att.PaidAt = &t
		att.FailureReason = "CROSS_VERIFY_MISMATCH"
		att.Version++
		att.UpdatedAt = p.NowUTC.UTC()
		m.providerTxs[txKey] = att.ID
		return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: StatusAmountMismatchHold}, nil
	}

	// Late-paid check (provider timestamp OR Zone 2 server clock past expiry OR already EXPIRED)
	if att.Status == StatusExpired || !p.PaidAtUTC.UTC().Before(att.PayExpiresAt.UTC()) || !p.NowUTC.UTC().Before(att.PayExpiresAt.UTC()) {
		att.Status = StatusLatePaidRefundPending
		att.ProviderCode = effectiveProvCode
		att.ProviderTxID = provTxID
		t := p.PaidAtUTC.UTC()
		att.PaidAt = &t
		att.FailureReason = "PAID_AFTER_15M_EXPIRY"
		att.Version++
		att.UpdatedAt = p.NowUTC.UTC()
		m.providerTxs[txKey] = att.ID
		return SettlementOutcome{AttemptID: att.ID, AttemptNo: att.AttemptNo, FinalStatus: StatusLatePaidRefundPending}, nil
	}

	// Solvency check
	solv, ok := m.solvencyMap[att.SiteCode]
	if !ok {
		solv = &solvency.SiteState{SiteCode: att.SiteCode, Version: 1}
		m.solvencyMap[att.SiteCode] = solv
	}
	if solv.ReconcileOnly {
		return SettlementOutcome{}, ErrReconcileOnlyFreeze
	}
	rail := ledger.Rail(att.Rail)
	rcKey := att.SiteCode + ":" + att.Rail
	rc, ok := m.railCovers[rcKey]
	if !ok {
		rc = &solvency.RailCoverBucket{SiteCode: att.SiteCode, Rail: solvency.Rail(att.Rail), Version: 1}
		m.railCovers[rcKey] = rc
	}

	wAcc, ok := m.wallets[att.UserID]
	if !ok {
		wAcc = &ledger.Account{UserID: int64(att.UserID), SiteCode: u.SiteCode, Currency: ledger.Currency(u.HomeCurrency), Version: 1}
		m.wallets[att.UserID] = wAcc
	}
	wAcc.FirstDepositCompleted = u.FirstDepositCompleted
	wAcc.ActivePrimaryRail = ledger.Rail(u.ActivePrimaryRail)

	rnKey := fmt.Sprintf("%d:%s", att.UserID, att.Rail)
	rn, ok := m.railNets[rnKey]
	if !ok {
		rn = &ledger.RailWatermarkState{}
		m.railNets[rnKey] = rn
	}

	maturedNow := p.CooldownSeconds <= 0
	qualifiesNow := p.QualifiesFirstDeposit && maturedNow && att.Purpose == PurposeTopup

	nextWallet, unlockDelta, err := ledger.ApplyExternalPaidTopup(*wAcc, att.CreditAmountMinor, att.FrozenMicroUSD, rail, qualifiesNow)
	if err != nil {
		return SettlementOutcome{}, err
	}
	nextRN, err := rn.ApplyDepositCooldown(att.CreditAmountMinor)
	if err != nil {
		return SettlementOutcome{}, err
	}
	if maturedNow {
		nextRN, err = nextRN.ApplyDepositMatured(att.CreditAmountMinor, att.FrozenMicroUSD)
		if err != nil {
			return SettlementOutcome{}, err
		}
	}
	nextSiteRes, err := checkedAddInt64(solv.UnencumberedReserveMicroUSD, att.FrozenMicroUSD)
	if err != nil {
		return SettlementOutcome{}, err
	}
	nextRailRes, err := checkedAddInt64(rc.UnencumberedReserveMicroUSD, att.FrozenMicroUSD)
	if err != nil {
		return SettlementOutcome{}, err
	}

	outID, err := p.NewID()
	if err != nil {
		return SettlementOutcome{}, err
	}
	lotID, err := p.NewID()
	if err != nil {
		return SettlementOutcome{}, err
	}
	payloadBytes, _ := json.Marshal(map[string]any{
		"attempt_id":             att.ID,
		"attempt_no":             att.AttemptNo,
		"site_code":              att.SiteCode,
		"user_id":                att.UserID,
		"public_uid":             u.PublicUID,
		"rail":                   att.Rail,
		"credit_amount_minor":    att.CreditAmountMinor,
		"frozen_micro_usd":       att.FrozenMicroUSD,
		"first_deposit_unlocked": unlockDelta.Unlocked,
	})

	// Commit in-memory state atomically
	*wAcc = nextWallet
	*rn = nextRN
	solv.UnencumberedReserveMicroUSD = nextSiteRes
	solv.Version++
	rc.UnencumberedReserveMicroUSD = nextRailRes
	rc.Version++
	if maturedNow && att.Purpose == PurposeTopup && u.ActivePrimaryRail == "" {
		u.ActivePrimaryRail = att.Rail
	}
	if unlockDelta.Unlocked {
		u.FirstDepositCompleted = true
		if u.ActivePrimaryRail == "" {
			u.ActivePrimaryRail = att.Rail
		}
		if u.FirstDepositRail == "" {
			u.FirstDepositRail = att.Rail
		}
	}
	att.Status = StatusSettled
	att.ProviderCode = effectiveProvCode
	att.ProviderTxID = provTxID
	pt := p.PaidAtUTC.UTC()
	st := p.NowUTC.UTC()
	att.PaidAt = &pt
	att.SettledAt = &st
	att.Version++
	att.UpdatedAt = st
	if provTxID != "" {
		m.providerTxs[txKey] = att.ID
	}

	m.lotEntries = append(m.lotEntries, WalletLotEntry{
		ID:                lotID,
		SiteCode:          att.SiteCode,
		UserID:            att.UserID,
		EntryType:         "TOPUP_PAID",
		Bucket:            "PAID",
		Direction:         "CREDIT",
		Currency:          att.CreditCurrency,
		AmountMinor:       att.CreditAmountMinor,
		AmountMicroUSD:    att.FrozenMicroUSD,
		BalanceAfterMinor: nextWallet.PaidMinor,
		FXRateSnapshotID:  att.FXRateSnapshotID,
		RefType:           "PAYMENT_ATTEMPT",
		RefID:             att.ID.String(),
		IdempotencyKey:    "wallet:topup:" + att.ID.String(),
		CreatedAt:         st,
	})
	if unlockDelta.MigratedMinor > 0 {
		if dID, err := p.NewID(); err == nil {
			m.lotEntries = append(m.lotEntries, WalletLotEntry{
				ID: dID, SiteCode: att.SiteCode, UserID: att.UserID,
				EntryType: "FIRST_DEPOSIT_UNLOCK", Bucket: "FREE_LOCKED", Direction: "DEBIT",
				Currency: att.CreditCurrency, AmountMinor: unlockDelta.MigratedMinor, AmountMicroUSD: unlockDelta.MigratedMicroUSD,
				BalanceAfterMinor: nextWallet.FreeLockedMinor, FXRateSnapshotID: att.FXRateSnapshotID,
				RefType: "PAYMENT_ATTEMPT", RefID: att.ID.String(), IdempotencyKey: "wallet:unlock:debit:" + att.ID.String(), CreatedAt: st,
			})
		}
		if cID, err := p.NewID(); err == nil {
			m.lotEntries = append(m.lotEntries, WalletLotEntry{
				ID: cID, SiteCode: att.SiteCode, UserID: att.UserID,
				EntryType: "FIRST_DEPOSIT_UNLOCK", Bucket: "FREE", Direction: "CREDIT",
				Currency: att.CreditCurrency, AmountMinor: unlockDelta.MigratedMinor, AmountMicroUSD: unlockDelta.MigratedMicroUSD,
				BalanceAfterMinor: nextWallet.FreeMinor, FXRateSnapshotID: att.FXRateSnapshotID,
				RefType: "PAYMENT_ATTEMPT", RefID: att.ID.String(), IdempotencyKey: "wallet:unlock:credit:" + att.ID.String(), CreatedAt: st,
			})
		}
	}
	m.outboxEvents = append(m.outboxEvents, OutboxEventRow{
		ID:             outID,
		SiteCode:       att.SiteCode,
		AggregateType:  "PAYMENT_ATTEMPT",
		AggregateID:    att.ID.String(),
		EventType:      EventTopupSettled,
		IdempotencyKey: "topup:settled:" + att.ID.String(),
		PayloadJSON:    payloadBytes,
		OccurredAt:     st,
	})

	return SettlementOutcome{
		AttemptID:        att.ID,
		AttemptNo:        att.AttemptNo,
		FinalStatus:      StatusSettled,
		WalletCredited:   true,
		FirstDepUnlocked: unlockDelta.Unlocked,
		OutboxEventID:    outID,
	}, nil
}

func (m *MemoryRepository) SeedTreasuryReserveTx(_ context.Context, siteCode string, rail ledger.Rail, addMicroUSD int64, _ string, _ time.Time) (TreasurySeedResult, error) {
	if !solvency.ValidSiteCode(siteCode) || !ledger.ValidActiveRail(rail) || addMicroUSD <= 0 {
		return TreasurySeedResult{}, ErrInvalidSeedRequest
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	solv, ok := m.solvencyMap[siteCode]
	if !ok {
		solv = &solvency.SiteState{SiteCode: siteCode, Version: 1}
		m.solvencyMap[siteCode] = solv
	}
	if solv.ReconcileOnly {
		return TreasurySeedResult{}, ErrReconcileOnlyFreeze
	}
	rcKey := siteCode + ":" + string(rail)
	rc, ok := m.railCovers[rcKey]
	if !ok {
		rc = &solvency.RailCoverBucket{SiteCode: siteCode, Rail: solvency.Rail(rail), Version: 1}
		m.railCovers[rcKey] = rc
	}
	ns, err := checkedAddInt64(solv.UnencumberedReserveMicroUSD, addMicroUSD)
	if err != nil {
		return TreasurySeedResult{}, err
	}
	nr, err := checkedAddInt64(rc.UnencumberedReserveMicroUSD, addMicroUSD)
	if err != nil {
		return TreasurySeedResult{}, err
	}
	beforeSite := solv.UnencumberedReserveMicroUSD
	beforeRail := rc.UnencumberedReserveMicroUSD
	solv.UnencumberedReserveMicroUSD = ns
	solv.Version++
	rc.UnencumberedReserveMicroUSD = nr
	rc.Version++
	return TreasurySeedResult{
		BeforeSiteReserveMicroUSD: beforeSite,
		BeforeRailReserveMicroUSD: beforeRail,
		SiteState:                 *solv,
		RailBucket:                *rc,
	}, nil
}

func (m *MemoryRepository) GetRailWatermark(_ context.Context, userID idgen.ID, rail ledger.Rail) (ledger.RailWatermarkState, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	st, ok := m.railNets[fmt.Sprintf("%d:%s", userID, string(rail))]
	if !ok {
		return ledger.RailWatermarkState{}, false, nil
	}
	return *st, true, nil
}

func (m *MemoryRepository) ListOutboxEventsByAggregate(_ context.Context, aggregateType, aggregateID string) ([]OutboxEventRow, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var out []OutboxEventRow
	for _, ev := range m.outboxEvents {
		if ev.AggregateType == aggregateType && ev.AggregateID == aggregateID {
			out = append(out, ev)
		}
	}
	return out, nil
}

func (m *MemoryRepository) GetTreasurySnapshot(siteCode string, rail ledger.Rail) (solvency.SiteState, solvency.RailCoverBucket) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var s solvency.SiteState
	var r solvency.RailCoverBucket
	if sv, ok := m.solvencyMap[siteCode]; ok {
		s = *sv
	}
	if rv, ok := m.railCovers[siteCode+":"+string(rail)]; ok {
		r = *rv
	}
	return s, r
}

func (m *MemoryRepository) ListTreasurySnapshots(_ context.Context) ([]solvency.SiteState, []solvency.RailCoverBucket, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	sites := make([]solvency.SiteState, 0, len(m.solvencyMap))
	for _, sv := range m.solvencyMap {
		sites = append(sites, *sv)
	}
	rails := make([]solvency.RailCoverBucket, 0, len(m.railCovers))
	for _, rv := range m.railCovers {
		rails = append(rails, *rv)
	}
	return sites, rails, nil
}

func (m *MemoryRepository) FindAttemptByID(_ context.Context, attemptID idgen.ID) (PaymentAttempt, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	att, ok := m.attemptsByID[attemptID]
	if !ok {
		return PaymentAttempt{}, ErrAttemptNotFound
	}
	return *att, nil
}

func (m *MemoryRepository) ListAdminPaymentAnomalies(_ context.Context, filter ListPaymentAnomaliesFilter, nowUTC time.Time) ([]PaymentAnomalyItem, PaymentAnomalySummary, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var summary PaymentAnomalySummary
	cutoff24h := nowUTC.UTC().Add(-24 * time.Hour)
	kw := strings.ToLower(strings.TrimSpace(filter.Keyword))

	all := make([]PaymentAnomalyItem, 0)
	for _, att := range m.attemptsByID {
		if att.SiteCode != filter.SiteCode {
			continue
		}
		res := m.anomalyResolutions[att.ID]
		if att.Status == StatusLatePaidRefundPending && res == nil {
			summary.PendingLatePaidCount++
		}
		if att.Status == StatusAmountMismatchHold && res == nil {
			summary.PendingMismatchCount++
		}
		if res != nil {
			summary.ResolvedCount++
		}
		if (att.Status == StatusFailed || att.Status == StatusExpired) && !att.CreatedAt.Before(cutoff24h) {
			summary.FailedOrExpired24hCount++
		}

		// Filter status
		switch filter.Status {
		case "ALL_ANOMALIES":
			if att.Status != StatusLatePaidRefundPending && att.Status != StatusAmountMismatchHold {
				continue
			}
		case StatusLatePaidRefundPending, StatusAmountMismatchHold, StatusFailed, StatusExpired:
			if att.Status != filter.Status {
				continue
			}
		}
		if filter.Resolution == "UNRESOLVED" && res != nil {
			continue
		}
		if filter.Resolution == "RESOLVED" && res == nil {
			continue
		}
		if filter.Purpose != "ALL" && att.Purpose != filter.Purpose {
			continue
		}
		if filter.CursorID > 0 && att.ID >= filter.CursorID {
			continue
		}
		pubUID := ""
		if u, ok := m.users[att.UserID]; ok {
			pubUID = u.PublicUID
		}
		if kw != "" {
			if !strings.Contains(strings.ToLower(att.AttemptNo), kw) &&
				!strings.Contains(strings.ToLower(att.ProviderTxID), kw) &&
				!strings.Contains(strings.ToLower(pubUID), kw) {
				continue
			}
		}
		var resCopy *PaymentAnomalyResolution
		if res != nil {
			cp := *res
			resCopy = &cp
		}
		all = append(all, PaymentAnomalyItem{
			Attempt:       *att,
			UserPublicUID: pubUID,
			Resolution:    resCopy,
		})
	}
	sort.Slice(all, func(i, j int) bool { return all[i].Attempt.ID > all[j].Attempt.ID })
	limit := filter.Limit
	if limit <= 0 || limit > MaxTopupListLimit {
		limit = DefaultTopupListLimit
	}
	if len(all) > limit {
		all = all[:limit]
	}
	return all, summary, nil
}

func (m *MemoryRepository) CreatePaymentAnomalyResolutionTx(_ context.Context, rec PaymentAnomalyResolution) (PaymentAnomalyResolution, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	att, ok := m.attemptsByID[rec.PaymentAttemptID]
	if !ok {
		return PaymentAnomalyResolution{}, ErrAttemptNotFound
	}
	if !isResolvableAnomalyStatus(att.Status) {
		return PaymentAnomalyResolution{}, ErrAttemptNotAnomalous
	}
	if _, exists := m.anomalyResolutions[rec.PaymentAttemptID]; exists {
		return PaymentAnomalyResolution{}, ErrAnomalyAlreadyResolved
	}
	rec.SiteCode = att.SiteCode
	rec.AttemptNo = att.AttemptNo
	rec.AnomalyStatusSnapshot = att.Status
	cp := rec
	m.anomalyResolutions[rec.PaymentAttemptID] = &cp
	return rec, nil
}

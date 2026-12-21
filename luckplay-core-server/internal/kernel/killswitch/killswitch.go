package killswitch

import (
	"context"
	"errors"
	"strconv"
	"sync/atomic"
	"time"

	"luckplay-core-server/internal/kernel/outbox"
)

const defaultLockTimeout = 3 * time.Second

var (
	ErrKillSwitchTripped         = errors.New("killswitch: system kill switch is tripped")
	ErrConfigVersionStale        = errors.New("killswitch: order bound config_version is stale")
	ErrEmptySwitchKey            = errors.New("killswitch: switch_key is required")
	ErrUnknownSwitchKey          = errors.New("killswitch: unknown or unregistered switch_key")
	ErrLockTimeout               = errors.New("killswitch: lock acquisition timed out or context cancelled")
	ErrDistinctSignersRequired   = errors.New("killswitch: distinct dual operators, key IDs, and physical public keys required")
	ErrDuplicateHardwarePubKey   = errors.New("killswitch: hardware public key or key_id already registered")
	ErrUnknownOrRevokedSignerKey = errors.New("killswitch: signer hardware key unknown or revoked")
	ErrInvalidCoSignTarget       = errors.New("killswitch: invalid co-sign target parameters, site_code, currency, or dest_hash")
	ErrInvalidSignature          = errors.New("killswitch: cryptographic hardware signature verification failed")
	ErrUnsupportedKeyAlgorithm   = errors.New("killswitch: unsupported hardware key algorithm")
)

type rwLeaseGate struct {
	mu      chan struct{}
	stateCh chan struct{}
	readers int
	writing bool
}

func newRWLeaseGate() rwLeaseGate {
	ch := make(chan struct{}, 1)
	ch <- struct{}{}
	return rwLeaseGate{
		mu:      ch,
		stateCh: make(chan struct{}),
	}
}

func (g *rwLeaseGate) lockMu(ctx context.Context, timer *time.Timer) error {
	select {
	case <-g.mu:
		return nil
	case <-ctx.Done():
		return ErrLockTimeout
	case <-timer.C:
		return ErrLockTimeout
	}
}

func (g *rwLeaseGate) unlockMu() {
	g.mu <- struct{}{}
}

func (g *rwLeaseGate) notifyLocked() {
	close(g.stateCh)
	g.stateCh = make(chan struct{})
}

func (g *rwLeaseGate) rLock(ctx context.Context, timeout time.Duration) error {
	if ctx == nil {
		ctx = context.Background()
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		if err := g.lockMu(ctx, timer); err != nil {
			return err
		}
		if !g.writing {
			g.readers++
			g.unlockMu()
			return nil
		}
		wait := g.stateCh
		g.unlockMu()
		select {
		case <-wait:
		case <-ctx.Done():
			return ErrLockTimeout
		case <-timer.C:
			return ErrLockTimeout
		}
	}
}

func (g *rwLeaseGate) rUnlock() {
	<-g.mu
	g.readers--
	if g.readers == 0 {
		g.notifyLocked()
	}
	g.unlockMu()
}

func (g *rwLeaseGate) wLock(ctx context.Context, timeout time.Duration) error {
	if ctx == nil {
		ctx = context.Background()
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		if err := g.lockMu(ctx, timer); err != nil {
			return err
		}
		if !g.writing && g.readers == 0 {
			g.writing = true
			g.unlockMu()
			return nil
		}
		wait := g.stateCh
		g.unlockMu()
		select {
		case <-wait:
		case <-ctx.Done():
			return ErrLockTimeout
		case <-timer.C:
			return ErrLockTimeout
		}
	}
}

func (g *rwLeaseGate) wUnlock() {
	<-g.mu
	g.writing = false
	g.notifyLocked()
	g.unlockMu()
}

type SwitchKey string

const (
	SwitchGlobalWrite    SwitchKey = "GLOBAL_WRITE"
	SwitchCashierDeposit SwitchKey = "CASHIER_DEPOSIT"
	SwitchPackDraw       SwitchKey = "PACK_DRAW"
	SwitchCashBuyback    SwitchKey = "CASH_BUYBACK"
	SwitchPhysicalShip   SwitchKey = "PHYSICAL_SHIP"
)

type ReadOrRecoveryPath string

const (
	PathOrderStatusQuery      ReadOrRecoveryPath = "ORDER_STATUS_QUERY"
	PathSignedReceiptRecovery ReadOrRecoveryPath = "SIGNED_RECEIPT_RECOVERY"
	PathDisasterReconcile     ReadOrRecoveryPath = "DISASTER_RECONCILE"
)

type SwitchState struct {
	SwitchKey     SwitchKey
	IsTripped     bool
	ConfigVersion int64
	ReasonCode    string
	UpdatedAt     time.Time
}

type Manager struct {
	gate          rwLeaseGate
	lockTimeoutNs atomic.Int64
	outboxStore   *outbox.Store
	switches      map[SwitchKey]SwitchState
	keys          map[string]HardwareKey
	pubKeyToID    map[string]string
	approvals     map[string]ApprovalRecord
	nextAppID     int64
}

func NewManager(outboxStore *outbox.Store) *Manager {
	if outboxStore == nil {
		outboxStore = outbox.NewStore()
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	m := &Manager{
		gate:        newRWLeaseGate(),
		outboxStore: outboxStore,
		switches:    make(map[SwitchKey]SwitchState),
		keys:        make(map[string]HardwareKey),
		pubKeyToID:  make(map[string]string),
		approvals:   make(map[string]ApprovalRecord),
		nextAppID:   1,
	}
	m.lockTimeoutNs.Store(int64(defaultLockTimeout))
	for _, k := range []SwitchKey{
		SwitchGlobalWrite,
		SwitchCashierDeposit,
		SwitchPackDraw,
		SwitchCashBuyback,
		SwitchPhysicalShip,
	} {
		m.switches[k] = SwitchState{SwitchKey: k, ConfigVersion: 1, UpdatedAt: now}
	}
	return m
}

func (m *Manager) SetLockTimeout(d time.Duration) {
	if d > 0 {
		m.lockTimeoutNs.Store(int64(d))
	}
}

func (m *Manager) getLockTimeout() time.Duration {
	return time.Duration(m.lockTimeoutNs.Load())
}

func (m *Manager) GetSwitch(key SwitchKey) SwitchState {
	if err := m.gate.rLock(context.Background(), m.getLockTimeout()); err != nil {
		return SwitchState{SwitchKey: key}
	}
	defer m.gate.rUnlock()
	st, ok := m.switches[key]
	if !ok {
		return SwitchState{SwitchKey: key, ConfigVersion: 1}
	}
	return st
}

func (m *Manager) TripSwitch(key SwitchKey, reasonCode string, now time.Time) (SwitchState, error) {
	return m.TripSwitchContext(context.Background(), key, reasonCode, now)
}

func (m *Manager) TripSwitchContext(ctx context.Context, key SwitchKey, reasonCode string, now time.Time) (SwitchState, error) {
	if key == "" {
		return SwitchState{}, ErrEmptySwitchKey
	}
	if err := m.gate.wLock(ctx, m.getLockTimeout()); err != nil {
		return SwitchState{}, err
	}
	defer m.gate.wUnlock()

	st, ok := m.switches[key]
	if !ok {
		st = SwitchState{SwitchKey: key, ConfigVersion: 1}
	}
	next := st
	next.IsTripped = true
	next.ConfigVersion++
	next.ReasonCode = reasonCode
	next.UpdatedAt = now.UTC().Truncate(time.Microsecond)

	buf := outbox.NewTxBuffer()
	idem := "outbox:killswitch:trip:" + string(key) + ":v" + strconv.FormatInt(next.ConfigVersion, 10)
	if err := buf.Stage("KILLSWITCH", string(key), "KILLSWITCH_TRIPPED", idem, map[string]any{
		"switch_key":     key,
		"config_version": next.ConfigVersion,
		"reason_code":    reasonCode,
	}, next.UpdatedAt); err != nil {
		return SwitchState{}, err
	}
	if _, err := m.outboxStore.CommitBuffer(buf); err != nil {
		return SwitchState{}, err
	}

	m.switches[key] = next
	return next, nil
}

func (m *Manager) ResetSwitch(key SwitchKey, now time.Time) (SwitchState, error) {
	return m.ResetSwitchContext(context.Background(), key, now)
}

func (m *Manager) ResetSwitchContext(ctx context.Context, key SwitchKey, now time.Time) (SwitchState, error) {
	if key == "" {
		return SwitchState{}, ErrEmptySwitchKey
	}
	if err := m.gate.wLock(ctx, m.getLockTimeout()); err != nil {
		return SwitchState{}, err
	}
	defer m.gate.wUnlock()

	st, ok := m.switches[key]
	if !ok {
		st = SwitchState{SwitchKey: key, ConfigVersion: 1}
	}
	st.IsTripped = false
	st.ConfigVersion++
	st.ReasonCode = ""
	st.UpdatedAt = now.UTC().Truncate(time.Microsecond)
	m.switches[key] = st
	return st, nil
}

// AcquireSwitchCommitLease holds a reader lease across commit so TripSwitch cannot interleave mid-commit.
// Fails closed on unknown or unregistered switch keys (Invariant T0-6).
func (m *Manager) AcquireSwitchCommitLease(ctx context.Context, switchKey string, boundConfigVersion int64) (func(), error) {
	nop := func() {}
	if switchKey == "" {
		return nop, ErrEmptySwitchKey
	}
	if err := m.gate.rLock(ctx, m.getLockTimeout()); err != nil {
		return nop, err
	}
	key := SwitchKey(switchKey)
	if gw, ok := m.switches[SwitchGlobalWrite]; ok && gw.IsTripped {
		m.gate.rUnlock()
		return nop, ErrKillSwitchTripped
	}
	st, ok := m.switches[key]
	if !ok {
		m.gate.rUnlock()
		return nop, ErrUnknownSwitchKey
	}
	if st.IsTripped {
		m.gate.rUnlock()
		return nop, ErrKillSwitchTripped
	}
	if boundConfigVersion > 0 && st.ConfigVersion != boundConfigVersion {
		m.gate.rUnlock()
		return nop, ErrConfigVersionStale
	}
	return m.gate.rUnlock, nil
}

func (m *Manager) VerifyCommitPhaseWriteAllowed(key SwitchKey, boundConfigVersion int64) error {
	rel, err := m.AcquireSwitchCommitLease(context.Background(), string(key), boundConfigVersion)
	if err != nil {
		return err
	}
	rel()
	return nil
}

func (m *Manager) VerifyReadOrReconcileAllowed(path ReadOrRecoveryPath) error {
	switch path {
	case PathOrderStatusQuery, PathSignedReceiptRecovery, PathDisasterReconcile:
		return nil
	default:
		return ErrKillSwitchTripped
	}
}

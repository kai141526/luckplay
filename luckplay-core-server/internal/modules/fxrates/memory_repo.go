package fxrates

import (
	"context"
	"sync"
	"time"

	"luckplay-core-server/internal/kernel/killswitch"
	"luckplay-core-server/internal/modules/adminauth"
)

type MemoryRepository struct {
	mu                 sync.RWMutex
	authRepo           adminauth.Repository
	allowDevDualCoSign bool
	bySite             map[string][]RateVersion
}

func NewMemoryRepository(authRepo adminauth.Repository, allowDevDualCoSign bool) *MemoryRepository {
	return &MemoryRepository{
		authRepo:           authRepo,
		allowDevDualCoSign: allowDevDualCoSign,
		bySite:             make(map[string][]RateVersion),
	}
}

func (m *MemoryRepository) GetActiveRate(_ context.Context, siteCode string) (RateVersion, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	list := m.bySite[siteCode]
	if len(list) == 0 {
		return RateVersion{}, false, nil
	}
	return list[len(list)-1], true, nil
}

func (m *MemoryRepository) GetRateAt(_ context.Context, siteCode string, at time.Time) (RateVersion, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	list := m.bySite[siteCode]
	for i := len(list) - 1; i >= 0; i-- {
		if !list[i].EffectiveAt.After(at) {
			return list[i], true, nil
		}
	}
	return RateVersion{}, false, nil
}

func (m *MemoryRepository) ListRateHistory(_ context.Context, siteCode string, limit int) ([]RateVersion, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	list := m.bySite[siteCode]
	out := make([]RateVersion, 0, len(list))
	for i := len(list) - 1; i >= 0; i-- {
		out = append(out, list[i])
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (m *MemoryRepository) PublishVersion(
	ctx context.Context,
	rate RateVersion,
	expectedVersion uint64,
	target killswitch.CoSignTarget,
	targetDigest string,
	nowUTC time.Time,
	actor string,
) (RateVersion, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	list := m.bySite[rate.SiteCode]
	var currentMax uint64
	if len(list) > 0 {
		currentMax = list[len(list)-1].Version
	}
	if currentMax != expectedVersion {
		return RateVersion{}, false, ErrVersionConflict
	}

	cutoff := nowUTC.Add(-SwingWindow)
	baselines := make([]RateVersion, 0)
	var anchor *RateVersion
	for i := len(list) - 1; i >= 0; i-- {
		rv := list[i]
		if !rv.CreatedAt.Before(cutoff) {
			baselines = append(baselines, rv)
		} else {
			cp := rv
			anchor = &cp
			break
		}
	}
	if anchor != nil {
		baselines = append(baselines, *anchor)
	}

	cosignUsed := false
	if NeedsCoSign(baselines, rate.BuyRateMicro, rate.SellRateMicro) {
		if rate.ApprovalID == nil || rate.ApprovalID.IsZero() {
			return RateVersion{}, false, ErrCoSignRequired
		}
		if m.authRepo == nil {
			return RateVersion{}, false, ErrInvalidCoSign
		}
		if _, err := m.authRepo.ConsumeApproval(ctx, *rate.ApprovalID, target.SiteCode, target.ActionType, targetDigest, m.allowDevDualCoSign, nowUTC, actor); err != nil {
			return RateVersion{}, false, ErrInvalidCoSign
		}
		cosignUsed = true
	} else {
		rate.ApprovalID = nil
	}

	rate.Version = currentMax + 1
	m.bySite[rate.SiteCode] = append(list, rate)
	return rate, cosignUsed, nil
}

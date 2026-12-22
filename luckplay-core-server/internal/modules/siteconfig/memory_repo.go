package siteconfig

import (
	"context"
	"sort"
	"sync"

	"luckplay-core-server/internal/modules/adminauth"
)

type MemoryRepository struct {
	mu       sync.RWMutex
	sites    map[string]Site
	policies map[string][]SitePolicy // key: site_code + ":" + purpose
}

func NewMemoryRepository() *MemoryRepository {
	return &MemoryRepository{
		sites:    make(map[string]Site),
		policies: make(map[string][]SitePolicy),
	}
}

func (m *MemoryRepository) ListSites(_ context.Context) ([]Site, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Site, 0, len(m.sites))
	for _, s := range m.sites {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SiteCode < out[j].SiteCode })
	return out, nil
}

func (m *MemoryRepository) GetSite(_ context.Context, siteCode string) (Site, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	s, ok := m.sites[siteCode]
	if !ok {
		return Site{}, ErrSiteNotFound
	}
	return s, nil
}

func (m *MemoryRepository) CreateSite(_ context.Context, site Site, _ string) (Site, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.sites[site.SiteCode]; exists {
		return Site{}, adminauth.ErrConflict
	}
	site.Version = 1
	m.sites[site.SiteCode] = site
	return site, nil
}

func (m *MemoryRepository) UpdateSite(_ context.Context, site Site, expectedVersion uint64, _ string) (Site, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	existing, ok := m.sites[site.SiteCode]
	if !ok {
		return Site{}, ErrSiteNotFound
	}
	if existing.Version != expectedVersion {
		return Site{}, ErrVersionConflict
	}
	site.Version = existing.Version + 1
	m.sites[site.SiteCode] = site
	return site, nil
}

func policyKey(siteCode string, purpose PolicyPurpose) string {
	return siteCode + ":" + string(purpose)
}

func (m *MemoryRepository) GetActivePolicy(_ context.Context, siteCode string, purpose PolicyPurpose) (SitePolicy, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	list := m.policies[policyKey(siteCode, purpose)]
	for i := len(list) - 1; i >= 0; i-- {
		if list[i].IsActive {
			return list[i], true, nil
		}
	}
	return SitePolicy{}, false, nil
}

func (m *MemoryRepository) ListActivePolicies(_ context.Context, siteCode string) ([]SitePolicy, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]SitePolicy, 0)
	for _, p := range AllPolicyPurposes {
		list := m.policies[policyKey(siteCode, p)]
		for i := len(list) - 1; i >= 0; i-- {
			if list[i].IsActive {
				out = append(out, list[i])
				break
			}
		}
	}
	return out, nil
}

func (m *MemoryRepository) ListPolicyHistory(_ context.Context, siteCode string, purpose PolicyPurpose, limit int) ([]SitePolicy, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	list := m.policies[policyKey(siteCode, purpose)]
	out := make([]SitePolicy, 0, len(list))
	for i := len(list) - 1; i >= 0; i-- {
		out = append(out, list[i])
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (m *MemoryRepository) PublishPolicy(_ context.Context, policy SitePolicy, expectedVersion uint64, _ string) (SitePolicy, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.sites[policy.SiteCode]; !ok {
		return SitePolicy{}, ErrSiteNotFound
	}
	k := policyKey(policy.SiteCode, policy.Purpose)
	list := m.policies[k]
	var currentMax uint64
	for i := range list {
		if list[i].Version > currentMax {
			currentMax = list[i].Version
		}
	}
	if currentMax != expectedVersion {
		return SitePolicy{}, ErrVersionConflict
	}
	for i := range list {
		list[i].IsActive = false
	}
	policy.Version = currentMax + 1
	policy.IsActive = true
	m.policies[k] = append(list, policy)
	return policy, nil
}

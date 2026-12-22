package auth

import (
	"context"
	"sync"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

// MemoryRepository is a concurrency-safe in-memory Repository for unit tests and local no-DB runs.
type MemoryRepository struct {
	mu               sync.RWMutex
	users            map[idgen.ID]*User
	identityToUserID map[string]idgen.ID
	identities       map[idgen.ID]Identity
	claims           []VerificationClaim
	sessionsByHash   map[string]*Session
	sessionsByID     map[idgen.ID]*Session
}

func NewMemoryRepository() *MemoryRepository {
	return &MemoryRepository{
		users:            make(map[idgen.ID]*User),
		identityToUserID: make(map[string]idgen.ID),
		identities:       make(map[idgen.ID]Identity),
		sessionsByHash:   make(map[string]*Session),
		sessionsByID:     make(map[idgen.ID]*Session),
	}
}

func (m *MemoryRepository) FindUserByIdentity(_ context.Context, providerNamespace, subjectKey string) (*User, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	uid, ok := m.identityToUserID[providerNamespace+":"+subjectKey]
	if !ok {
		return nil, ErrNotFound
	}
	u, ok := m.users[uid]
	if !ok {
		return nil, ErrNotFound
	}
	cp := *u
	return &cp, nil
}

func (m *MemoryRepository) FindUserByID(_ context.Context, userID idgen.ID) (*User, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	u, ok := m.users[userID]
	if !ok {
		return nil, ErrNotFound
	}
	cp := *u
	return &cp, nil
}

func (m *MemoryRepository) CreateUserWithIdentityAndClaimTx(_ context.Context, user User, identity Identity, claim VerificationClaim) (*User, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	key := identity.ProviderNamespace + ":" + identity.SubjectKey
	if existingUID, exists := m.identityToUserID[key]; exists {
		cp := *m.users[existingUID]
		return &cp, false, nil
	}
	uCopy := user
	m.users[user.ID] = &uCopy
	m.identityToUserID[key] = user.ID
	m.identities[identity.ID] = identity
	m.claims = append(m.claims, claim)
	ret := uCopy
	return &ret, true, nil
}

func (m *MemoryRepository) CreateSession(_ context.Context, s Session, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := s
	cp.SignKeyCipher = append([]byte(nil), s.SignKeyCipher...)
	m.sessionsByHash[s.TokenHash] = &cp
	m.sessionsByID[s.ID] = &cp
	return nil
}

func (m *MemoryRepository) FindActiveSessionByTokenHash(_ context.Context, tokenHash string) (*Session, *User, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	s, ok := m.sessionsByHash[tokenHash]
	if !ok {
		return nil, nil, ErrNotFound
	}
	u, ok := m.users[s.UserID]
	if !ok {
		return nil, nil, ErrNotFound
	}
	sCopy := *s
	sCopy.SignKeyCipher = append([]byte(nil), s.SignKeyCipher...)
	if s.RevokedAt != nil {
		t := *s.RevokedAt
		sCopy.RevokedAt = &t
	}
	uCopy := *u
	return &sCopy, &uCopy, nil
}

func (m *MemoryRepository) TouchSessionIdle(_ context.Context, sessionID idgen.ID, newIdleExpiresAt, nowUTC time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessionsByID[sessionID]
	if !ok || s.RevokedAt != nil {
		return nil
	}
	s.IdleExpiresAt = newIdleExpiresAt.UTC()
	s.LastTouchedAt = nowUTC.UTC()
	return nil
}

func (m *MemoryRepository) RevokeSession(_ context.Context, sessionID idgen.ID, _ string, nowUTC time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessionsByID[sessionID]
	if !ok || s.RevokedAt != nil {
		return nil
	}
	t := nowUTC.UTC()
	s.RevokedAt = &t
	return nil
}

func (m *MemoryRepository) RevokeAllUserSessions(_ context.Context, userID idgen.ID, _ string, nowUTC time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	t := nowUTC.UTC()
	for _, s := range m.sessionsByID {
		if s.UserID == userID && s.RevokedAt == nil {
			tc := t
			s.RevokedAt = &tc
		}
	}
	return nil
}

func (m *MemoryRepository) SetUserFrozen(_ context.Context, userID idgen.ID, frozen bool, _ string, nowUTC time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	u, ok := m.users[userID]
	if !ok {
		return ErrNotFound
	}
	u.IsFrozen = frozen
	u.UpdatedAt = nowUTC.UTC()
	if frozen {
		t := nowUTC.UTC()
		for _, s := range m.sessionsByID {
			if s.UserID == userID && s.RevokedAt == nil {
				tc := t
				s.RevokedAt = &tc
			}
		}
	}
	return nil
}

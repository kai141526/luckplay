package adminauth

import (
	"context"
	"encoding/json"
	"sort"
	"strings"
	"sync"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

// MemoryRepository is a concurrency-safe in-memory Repository used for deterministic unit tests.
type MemoryRepository struct {
	mu            sync.RWMutex
	operatorsByID map[idgen.ID]Operator
	opRoles       map[idgen.ID][]string
	rolePerms     map[string][]MenuItem
	sessionsByID  map[idgen.ID]Session
	sessionsByH   map[string]idgen.ID
	approvalsByID map[idgen.ID]Approval
	auditLogs     []AuditLogEntry
}

func NewMemoryRepository() *MemoryRepository {
	defaultMenus := []MenuItem{
		{ID: 2002, ParentID: 2001, MenuCode: "site_config_page", PermCode: "site:config:read", MenuType: "MENU", TitleI18n: json.RawMessage(`{"zh-Hans":"多国站点配置","en":"Site Config"}`), RoutePath: "/sites/config", SortOrder: 11},
		{ID: 2003, ParentID: 2002, MenuCode: "site_config_edit", PermCode: "site:config:write", MenuType: "ACTION", TitleI18n: json.RawMessage(`{"zh-Hans":"编辑站点配置","en":"Edit Site Config"}`), SortOrder: 12},
		{ID: 2004, ParentID: 2001, MenuCode: "site_policy_page", PermCode: "site:policy:read", MenuType: "MENU", TitleI18n: json.RawMessage(`{"zh-Hans":"业务策略管理","en":"Site Policies"}`), RoutePath: "/sites/policies", SortOrder: 20},
		{ID: 2005, ParentID: 2004, MenuCode: "site_policy_edit", PermCode: "site:policy:write", MenuType: "ACTION", TitleI18n: json.RawMessage(`{"zh-Hans":"发布策略版本","en":"Publish Policy"}`), SortOrder: 21},
		{ID: 2006, ParentID: 2001, MenuCode: "fx_rate_page", PermCode: "fx:rate:read", MenuType: "MENU", TitleI18n: json.RawMessage(`{"zh-Hans":"双边汇率管理","en":"FX Rates"}`), RoutePath: "/sites/fx-rates", SortOrder: 30},
		{ID: 2007, ParentID: 2006, MenuCode: "fx_rate_edit", PermCode: "fx:rate:write", MenuType: "ACTION", TitleI18n: json.RawMessage(`{"zh-Hans":"发布汇率版本","en":"Publish FX Rate"}`), SortOrder: 31},
		{ID: 2008, ParentID: 2001, MenuCode: "approval_page", PermCode: "approval:cosign:read", MenuType: "MENU", TitleI18n: json.RawMessage(`{"zh-Hans":"双签审批台","en":"Co-Sign Approvals"}`), RoutePath: "/sites/approvals", SortOrder: 40},
		{ID: 2009, ParentID: 2008, MenuCode: "approval_confirm", PermCode: "approval:cosign:write", MenuType: "ACTION", TitleI18n: json.RawMessage(`{"zh-Hans":"发起/复核双签","en":"Confirm Co-Sign"}`), SortOrder: 41},
	}
	return &MemoryRepository{
		operatorsByID: make(map[idgen.ID]Operator),
		opRoles:       make(map[idgen.ID][]string),
		rolePerms: map[string][]MenuItem{
			"SUPER_ADMIN":    defaultMenus,
			"SITE_OPS":       defaultMenus,
			"RISK_APPROVER":  {defaultMenus[4], defaultMenus[6], defaultMenus[7]},
			"FINANCE_VIEWER": {defaultMenus[0], defaultMenus[2], defaultMenus[4]},
		},
		sessionsByID:  make(map[idgen.ID]Session),
		sessionsByH:   make(map[string]idgen.ID),
		approvalsByID: make(map[idgen.ID]Approval),
	}
}

func (m *MemoryRepository) CreateOperator(_ context.Context, op Operator, roleCodes []string, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, existing := range m.operatorsByID {
		if strings.EqualFold(existing.Username, op.Username) {
			return ErrConflict
		}
	}
	m.operatorsByID[op.ID] = op
	m.opRoles[op.ID] = append([]string(nil), roleCodes...)
	return nil
}

func (m *MemoryRepository) GetOperatorByUsername(_ context.Context, username string) (Operator, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, op := range m.operatorsByID {
		if op.Username == username {
			return op, nil
		}
	}
	return Operator{}, ErrNotFound
}

func (m *MemoryRepository) GetOperatorByID(_ context.Context, id idgen.ID) (Operator, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	op, ok := m.operatorsByID[id]
	if !ok {
		return Operator{}, ErrNotFound
	}
	return op, nil
}

func (m *MemoryRepository) UpdateOperatorStatus(_ context.Context, id idgen.ID, status OperatorStatus, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	op, ok := m.operatorsByID[id]
	if !ok {
		return ErrNotFound
	}
	op.Status = status
	m.operatorsByID[id] = op
	return nil
}

func (m *MemoryRepository) UpdateOperatorLastLogin(_ context.Context, id idgen.ID, at time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	op, ok := m.operatorsByID[id]
	if !ok {
		return ErrNotFound
	}
	t := at.UTC()
	op.LastLoginAt = &t
	m.operatorsByID[id] = op
	return nil
}

func (m *MemoryRepository) ListOperatorMenusAndPerms(_ context.Context, operatorID idgen.ID, isSuperAdmin bool) ([]MenuItem, map[string]bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	seen := make(map[idgen.ID]MenuItem)
	if isSuperAdmin {
		for _, item := range m.rolePerms["SUPER_ADMIN"] {
			seen[item.ID] = item
		}
	} else {
		for _, role := range m.opRoles[operatorID] {
			for _, item := range m.rolePerms[role] {
				seen[item.ID] = item
			}
		}
	}
	menus := make([]MenuItem, 0, len(seen))
	perms := make(map[string]bool, len(seen))
	for _, item := range seen {
		menus = append(menus, item)
		if item.PermCode != "" {
			perms[item.PermCode] = true
		}
	}
	sort.Slice(menus, func(i, j int) bool { return menus[i].SortOrder < menus[j].SortOrder })
	return menus, perms, nil
}

func (m *MemoryRepository) CreateSession(_ context.Context, sess Session, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sessionsByID[sess.ID] = sess
	m.sessionsByH[sess.TokenHash] = sess.ID
	return nil
}

func (m *MemoryRepository) GetSessionByTokenHash(_ context.Context, tokenHash string) (Session, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	id, ok := m.sessionsByH[tokenHash]
	if !ok {
		return Session{}, ErrNotFound
	}
	return m.sessionsByID[id], nil
}

func (m *MemoryRepository) TouchSession(_ context.Context, sessionID idgen.ID, newIdleExpiresAt, seenAt time.Time, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessionsByID[sessionID]
	if !ok {
		return ErrNotFound
	}
	s.IdleExpiresAt = newIdleExpiresAt
	s.LastSeenAt = seenAt
	m.sessionsByID[sessionID] = s
	return nil
}

func (m *MemoryRepository) RevokeSession(_ context.Context, sessionID idgen.ID, reason string, revokedAt time.Time, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessionsByID[sessionID]
	if !ok {
		return ErrNotFound
	}
	t := revokedAt.UTC()
	s.RevokedAt = &t
	s.RevokeReason = reason
	m.sessionsByID[sessionID] = s
	return nil
}

func (m *MemoryRepository) RevokeAllOperatorSessions(_ context.Context, operatorID idgen.ID, reason string, revokedAt time.Time, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	t := revokedAt.UTC()
	for id, s := range m.sessionsByID {
		if s.OperatorID == operatorID && s.RevokedAt == nil {
			s.RevokedAt = &t
			s.RevokeReason = reason
			m.sessionsByID[id] = s
		}
	}
	return nil
}

func (m *MemoryRepository) CreateApproval(_ context.Context, appr Approval, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, existing := range m.approvalsByID {
		isOpen := (existing.Status == ApprovalPendingChecker || existing.Status == ApprovalApproved) &&
			appr.MakerSignedAt.Before(existing.ExpiresAt)
		if isOpen && existing.SiteCode == appr.SiteCode && existing.ActionType == appr.ActionType &&
			existing.TargetOrderID == appr.TargetOrderID && existing.TargetDigest == appr.TargetDigest {
			return ErrConflict
		}
	}
	m.approvalsByID[appr.ID] = appr
	return nil
}

func (m *MemoryRepository) GetApprovalByID(_ context.Context, id idgen.ID) (Approval, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	a, ok := m.approvalsByID[id]
	if !ok {
		return Approval{}, ErrNotFound
	}
	return a, nil
}

func (m *MemoryRepository) ListApprovals(_ context.Context, siteCode string, limit int) ([]Approval, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Approval, 0)
	for _, a := range m.approvalsByID {
		if a.SiteCode == siteCode {
			out = append(out, a)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (m *MemoryRepository) ConfirmApprovalChecker(_ context.Context, id, checkerID idgen.ID, signedAt time.Time, _ string) (Approval, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.approvalsByID[id]
	if !ok {
		return Approval{}, ErrApprovalInvalid
	}
	if a.AuthMode != AuthModeDevDualOperator {
		return Approval{}, ErrApprovalInvalid
	}
	if a.MakerOperatorID == checkerID {
		return Approval{}, ErrSameOperatorCoSign
	}
	if a.Status != ApprovalPendingChecker || !signedAt.UTC().Before(a.ExpiresAt.UTC()) {
		return Approval{}, ErrApprovalInvalid
	}
	cid := checkerID
	ts := signedAt.UTC()
	a.CheckerOperatorID = &cid
	a.CheckerSignedAt = &ts
	a.Status = ApprovalApproved
	m.approvalsByID[id] = a
	return a, nil
}

func (m *MemoryRepository) ConsumeApproval(_ context.Context, id idgen.ID, siteCode, actionType, targetDigest string, allowDevDualCoSign bool, now time.Time, _ string) (Approval, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.approvalsByID[id]
	if !ok {
		return Approval{}, ErrApprovalInvalid
	}
	if a.AuthMode == AuthModeDevDualOperator && !allowDevDualCoSign {
		return Approval{}, ErrApprovalInvalid
	}
	if a.Status != ApprovalApproved ||
		a.ConsumedAt != nil ||
		a.CheckerOperatorID == nil ||
		*a.CheckerOperatorID == a.MakerOperatorID ||
		a.SiteCode != siteCode ||
		a.ActionType != actionType ||
		a.TargetDigest != targetDigest ||
		!now.UTC().Before(a.ExpiresAt.UTC()) {
		return Approval{}, ErrApprovalInvalid
	}
	ts := now.UTC()
	a.Status = ApprovalConsumed
	a.ConsumedAt = &ts
	m.approvalsByID[id] = a
	return a, nil
}

func (m *MemoryRepository) AppendAuditLog(_ context.Context, entry AuditLogEntry) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.auditLogs = append(m.auditLogs, entry)
	return nil
}

func (m *MemoryRepository) AuditLogs() []AuditLogEntry {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return append([]AuditLogEntry(nil), m.auditLogs...)
}

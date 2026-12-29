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
	rolesByID     map[idgen.ID]RoleSummary
	menusByID     map[idgen.ID]MenuAdminItem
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
		{ID: 2111, ParentID: 0, MenuCode: "sys_rbac_dir", PermCode: "sys:operator:read", MenuType: "DIR", TitleI18n: json.RawMessage(`{"zh-Hans":"系统与权限管理","en":"System & RBAC"}`), RoutePath: "/sys", SortOrder: 90},
		{ID: 2112, ParentID: 2111, MenuCode: "sys_rbac_page", PermCode: "sys:operator:read", MenuType: "MENU", TitleI18n: json.RawMessage(`{"zh-Hans":"管理员与权限管理","en":"Operators, Roles & Menus"}`), RoutePath: "/sys/rbac", SortOrder: 91},
	}
	menuIDsAll := make([]idgen.ID, 0, len(defaultMenus))
	menusByID := make(map[idgen.ID]MenuAdminItem, len(defaultMenus))
	for _, dm := range defaultMenus {
		menuIDsAll = append(menuIDsAll, dm.ID)
		menusByID[dm.ID] = MenuAdminItem{MenuItem: dm, IsEnabled: true, Protected: isProtectedMenuCode(dm.MenuCode)}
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
		rolesByID: map[idgen.ID]RoleSummary{
			1001: {ID: 1001, RoleCode: "SUPER_ADMIN", RoleName: "超级管理员", Description: "全站与系统级配置最高权限角色", IsEnabled: true, Builtin: true, MenuIDs: menuIDsAll},
			1002: {ID: 1002, RoleCode: "SITE_OPS", RoleName: "站点运营", Description: "授权站点配置、策略与汇率维护角色", IsEnabled: true, MenuIDs: menuIDsAll},
			1003: {ID: 1003, RoleCode: "RISK_APPROVER", RoleName: "风控复核员", Description: "异员双签复核与风控审批角色", IsEnabled: true, MenuIDs: []idgen.ID{2006, 2008, 2009}},
			1005: {ID: 1005, RoleCode: "FINANCE_VIEWER", RoleName: "财务只读", Description: "站点报表与汇率只读查询角色", IsEnabled: true, MenuIDs: []idgen.ID{2002, 2004, 2006}},
		},
		menusByID:     menusByID,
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
	// 角色旁路兜底：内置 SUPER_ADMIN 角色仅允许绑定到超管账号本身
	for _, rc := range roleCodes {
		if rc == "SUPER_ADMIN" && !op.IsSuperAdmin {
			return ErrSuperAdminRequired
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
		for _, item := range m.menusByID {
			if item.IsEnabled {
				seen[item.ID] = item.MenuItem
			}
		}
	} else {
		for _, roleCode := range m.opRoles[operatorID] {
			var found *RoleSummary
			for _, r := range m.rolesByID {
				if r.RoleCode == roleCode && r.IsEnabled {
					rc := r
					found = &rc
					break
				}
			}
			if found != nil {
				for _, mid := range found.MenuIDs {
					if mi, ok := m.menusByID[mid]; ok && mi.IsEnabled {
						seen[mi.ID] = mi.MenuItem
					}
				}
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

func (m *MemoryRepository) CreateApproval(_ context.Context, appr Approval, _ string, _ *idgen.Generator) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, existing := range m.approvalsByID {
		isOpen := (existing.Status == ApprovalPendingChecker || existing.Status == ApprovalApproved) &&
			appr.MakerSignedAt.Before(existing.ExpiresAt)
		if isOpen && existing.SiteCode == appr.SiteCode && existing.ActionType == appr.ActionType &&
			existing.TargetOrderID == appr.TargetOrderID && existing.TargetDigest == appr.TargetDigest {
			return errOpenApprovalExists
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

func (m *MemoryRepository) countActiveSuperLocked() int {
	n := 0
	for _, o := range m.operatorsByID {
		if o.IsSuperAdmin && o.Status == OperatorActive {
			n++
		}
	}
	return n
}

func (m *MemoryRepository) ListOperators(_ context.Context, search, status string) ([]OperatorSummary, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	q := strings.ToLower(strings.TrimSpace(search))
	st := strings.ToUpper(strings.TrimSpace(status))
	out := make([]OperatorSummary, 0, len(m.operatorsByID))
	for _, op := range m.operatorsByID {
		if st != "" && st != "ALL" && string(op.Status) != st {
			continue
		}
		roles := append([]string(nil), m.opRoles[op.ID]...)
		if q != "" {
			match := strings.Contains(strings.ToLower(op.Username), q) ||
				strings.Contains(strings.ToLower(op.DisplayName), q) ||
				strings.Contains(strings.ToLower(strings.Join(roles, ",")), q)
			if !match {
				continue
			}
		}
		op.PasswordHash = ""
		out = append(out, OperatorSummary{Operator: op, RoleCodes: roles})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (m *MemoryRepository) GetOperatorRoleCodes(_ context.Context, id idgen.ID) ([]string, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if _, ok := m.operatorsByID[id]; !ok {
		return nil, ErrNotFound
	}
	return append([]string(nil), m.opRoles[id]...), nil
}

func (m *MemoryRepository) UpdateOperator(_ context.Context, op Operator, roleCodes []string, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cur, ok := m.operatorsByID[op.ID]
	if !ok {
		return ErrNotFound
	}
	if cur.IsSuperAdmin && cur.Status == OperatorActive && !op.IsSuperAdmin && m.countActiveSuperLocked() <= 1 {
		return ErrLastSuperAdmin
	}
	// 角色旁路兜底：内置 SUPER_ADMIN 角色仅允许绑定到超管账号本身
	for _, rc := range roleCodes {
		if rc == "SUPER_ADMIN" && !op.IsSuperAdmin {
			return ErrSuperAdminRequired
		}
	}
	for _, rc := range roleCodes {
		found := false
		for _, r := range m.rolesByID {
			if r.RoleCode == rc {
				found = true
				break
			}
		}
		if !found {
			return ErrInvalidInput
		}
	}
	cur.DisplayName = op.DisplayName
	cur.IsSuperAdmin = op.IsSuperAdmin
	cur.AllowedSites = append([]string(nil), op.AllowedSites...)
	cur.PreferredLocale = op.PreferredLocale
	m.operatorsByID[op.ID] = cur
	m.opRoles[op.ID] = append([]string(nil), roleCodes...)
	return nil
}

func (m *MemoryRepository) UpdateOperatorPassword(_ context.Context, id idgen.ID, passwordHash, revokeReason string, revokedAt time.Time, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	op, ok := m.operatorsByID[id]
	if !ok {
		return ErrNotFound
	}
	op.PasswordHash = passwordHash
	m.operatorsByID[id] = op
	t := revokedAt.UTC()
	for sid, s := range m.sessionsByID {
		if s.OperatorID == id && s.RevokedAt == nil {
			s.RevokedAt = &t
			s.RevokeReason = revokeReason
			m.sessionsByID[sid] = s
		}
	}
	return nil
}

func (m *MemoryRepository) UpdateOperatorStatusWithRevoke(_ context.Context, id idgen.ID, status OperatorStatus, revokeReason string, revokedAt time.Time, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	op, ok := m.operatorsByID[id]
	if !ok {
		return ErrNotFound
	}
	if op.IsSuperAdmin && op.Status == OperatorActive && status != OperatorActive && m.countActiveSuperLocked() <= 1 {
		return ErrLastSuperAdmin
	}
	op.Status = status
	m.operatorsByID[id] = op
	if status != OperatorActive {
		t := revokedAt.UTC()
		for sid, s := range m.sessionsByID {
			if s.OperatorID == id && s.RevokedAt == nil {
				s.RevokedAt = &t
				s.RevokeReason = revokeReason
				m.sessionsByID[sid] = s
			}
		}
	}
	return nil
}

func (m *MemoryRepository) ListRoles(_ context.Context) ([]RoleSummary, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	counts := make(map[string]int)
	for _, rcs := range m.opRoles {
		for _, rc := range rcs {
			counts[rc]++
		}
	}
	out := make([]RoleSummary, 0, len(m.rolesByID))
	for _, r := range m.rolesByID {
		rc := r
		rc.OperatorCount = counts[r.RoleCode]
		rc.MenuIDs = append([]idgen.ID(nil), r.MenuIDs...)
		out = append(out, rc)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (m *MemoryRepository) CreateRole(_ context.Context, role RoleSummary, _ string) (RoleSummary, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, existing := range m.rolesByID {
		if strings.EqualFold(existing.RoleCode, role.RoleCode) {
			return RoleSummary{}, ErrConflict
		}
	}
	role.Builtin = role.RoleCode == "SUPER_ADMIN"
	role.MenuIDs = []idgen.ID{}
	m.rolesByID[role.ID] = role
	return role, nil
}

func (m *MemoryRepository) UpdateRole(_ context.Context, role RoleSummary, _ string) (RoleSummary, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cur, ok := m.rolesByID[role.ID]
	if !ok {
		return RoleSummary{}, ErrNotFound
	}
	if cur.Builtin {
		return RoleSummary{}, ErrProtectedResource
	}
	cur.RoleName = role.RoleName
	cur.Description = role.Description
	cur.IsEnabled = role.IsEnabled
	m.rolesByID[role.ID] = cur
	return cur, nil
}

func (m *MemoryRepository) ReplaceRoleMenus(_ context.Context, roleID idgen.ID, menuIDs []idgen.ID, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cur, ok := m.rolesByID[roleID]
	if !ok {
		return ErrNotFound
	}
	if cur.Builtin {
		return ErrProtectedResource
	}
	valid := make([]idgen.ID, 0, len(menuIDs))
	seen := make(map[idgen.ID]bool, len(menuIDs))
	for _, mid := range menuIDs {
		if _, exists := m.menusByID[mid]; exists && !seen[mid] {
			seen[mid] = true
			valid = append(valid, mid)
		}
	}
	cur.MenuIDs = valid
	m.rolesByID[roleID] = cur
	return nil
}

func (m *MemoryRepository) ListAllMenus(_ context.Context) ([]MenuAdminItem, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]MenuAdminItem, 0, len(m.menusByID))
	for _, item := range m.menusByID {
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].SortOrder != out[j].SortOrder {
			return out[i].SortOrder < out[j].SortOrder
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func (m *MemoryRepository) UpdateMenu(_ context.Context, id idgen.ID, titleI18n json.RawMessage, sortOrder int, isEnabled bool, _ string) (MenuAdminItem, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cur, ok := m.menusByID[id]
	if !ok {
		return MenuAdminItem{}, ErrNotFound
	}
	if cur.Protected && !isEnabled {
		return MenuAdminItem{}, ErrProtectedResource
	}
	if len(titleI18n) > 0 {
		cur.TitleI18n = append(json.RawMessage(nil), titleI18n...)
	}
	cur.SortOrder = sortOrder
	cur.IsEnabled = isEnabled
	m.menusByID[id] = cur
	return cur, nil
}

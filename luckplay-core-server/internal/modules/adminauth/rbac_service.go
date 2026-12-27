package adminauth

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"luckplay-core-server/internal/platform/idgen"
)

var (
	reOperatorUsername = regexp.MustCompile(`^[a-zA-Z0-9_.-]{3,32}$`)
	reRoleCode         = regexp.MustCompile(`^[A-Z][A-Z0-9_]{2,40}$`)
)

type CreateOperatorInput struct {
	Username        string   `json:"username"`
	DisplayName     string   `json:"display_name"`
	Password        string   `json:"password"`
	IsSuperAdmin    bool     `json:"is_super_admin"`
	AllowedSites    []string `json:"allowed_sites"`
	RoleCodes       []string `json:"role_codes"`
	PreferredLocale string   `json:"preferred_locale"`
}

type UpdateOperatorInput struct {
	DisplayName     string   `json:"display_name"`
	IsSuperAdmin    bool     `json:"is_super_admin"`
	AllowedSites    []string `json:"allowed_sites"`
	RoleCodes       []string `json:"role_codes"`
	PreferredLocale string   `json:"preferred_locale"`
}

type SaveRoleInput struct {
	RoleCode    string `json:"role_code"`
	RoleName    string `json:"role_name"`
	Description string `json:"description"`
	IsEnabled   bool   `json:"is_enabled"`
}

type UpdateMenuInput struct {
	TitleI18n json.RawMessage `json:"title_i18n"`
	SortOrder int             `json:"sort_order"`
	IsEnabled bool            `json:"is_enabled"`
}

func normalizeSites(sites []string) []string {
	seen := make(map[string]bool, len(sites))
	out := make([]string, 0, len(sites))
	for _, s := range sites {
		u := strings.ToUpper(strings.TrimSpace(s))
		if u == "" || seen[u] {
			continue
		}
		seen[u] = true
		out = append(out, u)
	}
	return out
}

func normalizeLocale(loc string) string {
	switch strings.TrimSpace(loc) {
	case "zh-Hans", "zh-Hant", "en":
		return strings.TrimSpace(loc)
	default:
		return "zh-Hans"
	}
}

func normalizeRoles(codes []string) []string {
	seen := make(map[string]bool, len(codes))
	out := make([]string, 0, len(codes))
	for _, c := range codes {
		u := strings.ToUpper(strings.TrimSpace(c))
		if u == "" || seen[u] {
			continue
		}
		seen[u] = true
		out = append(out, u)
	}
	return out
}

func ensureNoSiteEscalation(actor Operator, isSuper bool, sites []string) error {
	if actor.IsSuperAdmin {
		return nil
	}
	if isSuper {
		return ErrSuperAdminRequired
	}
	for _, s := range sites {
		if s == "*" || !actor.CanAccessSite(s) {
			return ErrSiteForbidden
		}
	}
	return nil
}

// ensureNoBuiltinRoleEscalation 堵住「绑定内置 SUPER_ADMIN 角色即可事实提权」的旁路：
// 角色编码含 SUPER_ADMIN 时，仅超管操作者可授予，且目标账号自身必须是超管（repo 层同步兜底）。
func ensureNoBuiltinRoleEscalation(actor Operator, isTargetSuper bool, roleCodes []string) error {
	for _, rc := range roleCodes {
		if rc != "SUPER_ADMIN" {
			continue
		}
		if !actor.IsSuperAdmin || !isTargetSuper {
			return ErrSuperAdminRequired
		}
	}
	return nil
}

// filterAssignableMenuIDs 全量校验并归一目标菜单 ID 列表：
// 去重、拒绝不存在的节点（显式报错而非静默跳过）、非超管不得分配 sys:* 高危权限点（P1-2 自制全权限角色防线）。
func (s *Service) filterAssignableMenuIDs(ctx context.Context, actor Operator, roleID idgen.ID, menuIDs []idgen.ID) ([]idgen.ID, error) {
	menus, err := s.repo.ListAllMenus(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[idgen.ID]MenuAdminItem, len(menus))
	for _, m := range menus {
		byID[m.ID] = m
	}
	seen := make(map[idgen.ID]bool, len(menuIDs))
	out := make([]idgen.ID, 0, len(menuIDs))
	for _, mid := range menuIDs {
		if seen[mid] {
			continue
		}
		seen[mid] = true
		item, ok := byID[mid]
		if !ok {
			return nil, fmt.Errorf("%w: menu_id %d does not exist", ErrInvalidInput, mid)
		}
		if !actor.IsSuperAdmin && strings.HasPrefix(strings.ToLower(strings.TrimSpace(item.PermCode)), "sys:") {
			return nil, fmt.Errorf("%w: non-super admin cannot grant high-risk perm %q (role %d)", ErrSuperAdminRequired, item.PermCode, roleID)
		}
		out = append(out, mid)
	}
	return out, nil
}

func (s *Service) ListOperators(ctx context.Context, search, status string) ([]OperatorSummary, error) {
	return s.repo.ListOperators(ctx, search, status)
}

func (s *Service) CreateOperatorByAdmin(ctx context.Context, actor Operator, in CreateOperatorInput, requestID string) (OperatorSummary, error) {
	username := strings.TrimSpace(in.Username)
	displayName := strings.TrimSpace(in.DisplayName)
	if !reOperatorUsername.MatchString(username) {
		return OperatorSummary{}, fmt.Errorf("%w: username must be 3-32 chars of letters, digits, _, ., -", ErrInvalidInput)
	}
	if displayName == "" || len([]rune(displayName)) > 64 {
		return OperatorSummary{}, fmt.Errorf("%w: display_name is required (max 64 chars)", ErrInvalidInput)
	}
	if err := ValidatePasswordStrength(in.Password, username); err != nil {
		return OperatorSummary{}, err
	}
	sites := normalizeSites(in.AllowedSites)
	if in.IsSuperAdmin {
		sites = []string{"*"}
	}
	if err := ensureNoSiteEscalation(actor, in.IsSuperAdmin, sites); err != nil {
		return OperatorSummary{}, err
	}
	roles := normalizeRoles(in.RoleCodes)
	if err := ensureNoBuiltinRoleEscalation(actor, in.IsSuperAdmin, roles); err != nil {
		return OperatorSummary{}, err
	}
	hash, err := HashPassword(in.Password)
	if err != nil {
		return OperatorSummary{}, err
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return OperatorSummary{}, err
	}
	op := Operator{
		ID:              id,
		Username:        username,
		DisplayName:     displayName,
		PasswordHash:    hash,
		Status:          OperatorActive,
		IsSuperAdmin:    in.IsSuperAdmin,
		AllowedSites:    sites,
		PreferredLocale: normalizeLocale(in.PreferredLocale),
	}
	if err := s.repo.CreateOperator(ctx, op, roles, actor.ActorTag()); err != nil {
		return OperatorSummary{}, err
	}
	op.PasswordHash = ""
	res := OperatorSummary{Operator: op, RoleCodes: roles}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "OPERATOR_CREATE", "OPERATOR", op.ID.String(), requestID, nil, map[string]any{
		"username":         op.Username,
		"display_name":     op.DisplayName,
		"is_super_admin":   op.IsSuperAdmin,
		"allowed_sites":    op.AllowedSites,
		"role_codes":       roles,
		"preferred_locale": op.PreferredLocale,
	})
	return res, nil
}

func (s *Service) UpdateOperatorByAdmin(ctx context.Context, actor Operator, targetID idgen.ID, in UpdateOperatorInput, requestID string) (OperatorSummary, error) {
	displayName := strings.TrimSpace(in.DisplayName)
	if displayName == "" || len([]rune(displayName)) > 64 {
		return OperatorSummary{}, fmt.Errorf("%w: display_name is required (max 64 chars)", ErrInvalidInput)
	}
	before, err := s.repo.GetOperatorByID(ctx, targetID)
	if err != nil {
		return OperatorSummary{}, err
	}
	beforeRoles, err := s.repo.GetOperatorRoleCodes(ctx, targetID)
	if err != nil {
		return OperatorSummary{}, err
	}
	if before.IsSuperAdmin && !actor.IsSuperAdmin {
		return OperatorSummary{}, ErrSuperAdminRequired
	}
	if targetID == actor.ID && before.IsSuperAdmin && !in.IsSuperAdmin {
		return OperatorSummary{}, ErrCannotDisableSelf
	}
	sites := normalizeSites(in.AllowedSites)
	if in.IsSuperAdmin {
		sites = []string{"*"}
	}
	if err := ensureNoSiteEscalation(actor, in.IsSuperAdmin, sites); err != nil {
		return OperatorSummary{}, err
	}
	roles := normalizeRoles(in.RoleCodes)
	if err := ensureNoBuiltinRoleEscalation(actor, in.IsSuperAdmin, roles); err != nil {
		return OperatorSummary{}, err
	}
	next := Operator{
		ID:              targetID,
		Username:        before.Username,
		DisplayName:     displayName,
		Status:          before.Status,
		IsSuperAdmin:    in.IsSuperAdmin,
		AllowedSites:    sites,
		PreferredLocale: normalizeLocale(in.PreferredLocale),
		LastLoginAt:     before.LastLoginAt,
	}
	if err := s.repo.UpdateOperator(ctx, next, roles, actor.ActorTag()); err != nil {
		return OperatorSummary{}, err
	}
	res := OperatorSummary{Operator: next, RoleCodes: roles}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "OPERATOR_UPDATE", "OPERATOR", targetID.String(), requestID, map[string]any{
		"display_name":     before.DisplayName,
		"is_super_admin":   before.IsSuperAdmin,
		"allowed_sites":    before.AllowedSites,
		"role_codes":       beforeRoles,
		"preferred_locale": before.PreferredLocale,
	}, map[string]any{
		"display_name":     next.DisplayName,
		"is_super_admin":   next.IsSuperAdmin,
		"allowed_sites":    next.AllowedSites,
		"role_codes":       roles,
		"preferred_locale": next.PreferredLocale,
	})
	return res, nil
}

func (s *Service) SetOperatorStatusByAdmin(ctx context.Context, actor Operator, targetID idgen.ID, status OperatorStatus, requestID string) (Operator, error) {
	if status != OperatorActive && status != OperatorDisabled {
		return Operator{}, fmt.Errorf("%w: status must be ACTIVE or DISABLED", ErrInvalidInput)
	}
	if targetID == actor.ID && status != OperatorActive {
		return Operator{}, ErrCannotDisableSelf
	}
	before, err := s.repo.GetOperatorByID(ctx, targetID)
	if err != nil {
		return Operator{}, err
	}
	if before.IsSuperAdmin && !actor.IsSuperAdmin {
		return Operator{}, ErrSuperAdminRequired
	}
	if err := s.repo.UpdateOperatorStatusWithRevoke(ctx, targetID, status, "OPERATOR_DISABLED", s.nowUTC(), actor.ActorTag()); err != nil {
		return Operator{}, err
	}
	before.Status = status
	before.PasswordHash = ""
	action := "OPERATOR_ENABLE"
	if status != OperatorActive {
		action = "OPERATOR_DISABLE"
	}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", action, "OPERATOR", targetID.String(), requestID, nil, map[string]any{
		"username":         before.Username,
		"new_status":       status,
		"sessions_revoked": status != OperatorActive,
	})
	return before, nil
}

func (s *Service) ResetOperatorPasswordBySuperAdmin(ctx context.Context, actor Operator, targetID idgen.ID, newPassword, requestID string) error {
	if !actor.IsSuperAdmin {
		return ErrSuperAdminRequired
	}
	target, err := s.repo.GetOperatorByID(ctx, targetID)
	if err != nil {
		return err
	}
	if err := ValidatePasswordStrength(newPassword, target.Username); err != nil {
		return err
	}
	hash, err := HashPassword(newPassword)
	if err != nil {
		return err
	}
	if err := s.repo.UpdateOperatorPassword(ctx, targetID, hash, "PASSWORD_RESET", s.nowUTC(), actor.ActorTag()); err != nil {
		return err
	}
	// Strictly zero password or hash in audit log
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "OPERATOR_RESET_PWD", "OPERATOR", targetID.String(), requestID, nil, map[string]any{
		"username":         target.Username,
		"sessions_revoked": true,
	})
	return nil
}

func (s *Service) ListRoles(ctx context.Context) ([]RoleSummary, error) {
	return s.repo.ListRoles(ctx)
}

func (s *Service) CreateRole(ctx context.Context, actor Operator, in SaveRoleInput, requestID string) (RoleSummary, error) {
	code := strings.ToUpper(strings.TrimSpace(in.RoleCode))
	name := strings.TrimSpace(in.RoleName)
	if !reRoleCode.MatchString(code) {
		return RoleSummary{}, fmt.Errorf("%w: role_code must match ^[A-Z][A-Z0-9_]{2,40}$", ErrInvalidInput)
	}
	if name == "" || len([]rune(name)) > 64 {
		return RoleSummary{}, fmt.Errorf("%w: role_name is required (max 64 chars)", ErrInvalidInput)
	}
	id, err := s.idgen.NextID()
	if err != nil {
		return RoleSummary{}, err
	}
	created, err := s.repo.CreateRole(ctx, RoleSummary{
		ID:          id,
		RoleCode:    code,
		RoleName:    name,
		Description: strings.TrimSpace(in.Description),
		IsEnabled:   true,
	}, actor.ActorTag())
	if err != nil {
		return RoleSummary{}, err
	}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "ROLE_CREATE", "ROLE", created.RoleCode, requestID, nil, created)
	return created, nil
}

func (s *Service) UpdateRole(ctx context.Context, actor Operator, roleID idgen.ID, in SaveRoleInput, requestID string) (RoleSummary, error) {
	name := strings.TrimSpace(in.RoleName)
	if name == "" || len([]rune(name)) > 64 {
		return RoleSummary{}, fmt.Errorf("%w: role_name is required (max 64 chars)", ErrInvalidInput)
	}
	updated, err := s.repo.UpdateRole(ctx, RoleSummary{
		ID:          roleID,
		RoleName:    name,
		Description: strings.TrimSpace(in.Description),
		IsEnabled:   in.IsEnabled,
	}, actor.ActorTag())
	if err != nil {
		return RoleSummary{}, err
	}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "ROLE_UPDATE", "ROLE", updated.RoleCode, requestID, nil, map[string]any{
		"role_name":   updated.RoleName,
		"description": updated.Description,
		"is_enabled":  updated.IsEnabled,
	})
	return updated, nil
}

func (s *Service) ReplaceRoleMenus(ctx context.Context, actor Operator, roleID idgen.ID, menuIDs []idgen.ID, requestID string) error {
	effective, err := s.filterAssignableMenuIDs(ctx, actor, roleID, menuIDs)
	if err != nil {
		return err
	}
	if err := s.repo.ReplaceRoleMenus(ctx, roleID, effective, actor.ActorTag()); err != nil {
		return err
	}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "ROLE_MENUS_UPDATE", "ROLE", roleID.String(), requestID, nil, map[string]any{
		"menu_count": len(effective),
		"menu_ids":   effective,
	})
	return nil
}

func (s *Service) ListAllMenus(ctx context.Context) ([]MenuAdminItem, error) {
	return s.repo.ListAllMenus(ctx)
}

func (s *Service) UpdateMenu(ctx context.Context, actor Operator, menuID idgen.ID, in UpdateMenuInput, requestID string) (MenuAdminItem, error) {
	if len(in.TitleI18n) > 0 && !json.Valid(in.TitleI18n) {
		return MenuAdminItem{}, fmt.Errorf("%w: title_i18n must be valid JSON", ErrInvalidInput)
	}
	updated, err := s.repo.UpdateMenu(ctx, menuID, in.TitleI18n, in.SortOrder, in.IsEnabled, actor.ActorTag())
	if err != nil {
		return MenuAdminItem{}, err
	}
	_ = s.RecordAudit(ctx, actor, "GLOBAL", "MENU_UPDATE", "MENU", updated.MenuCode, requestID, nil, map[string]any{
		"sort_order": updated.SortOrder,
		"is_enabled": updated.IsEnabled,
	})
	return updated, nil
}

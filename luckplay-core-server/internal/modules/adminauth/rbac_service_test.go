package adminauth

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"luckplay-core-server/internal/platform/idgen"
)

func newRBACTestService() (*Service, *MemoryRepository) {
	gen, _ := idgen.NewGenerator(1)
	repo := NewMemoryRepository()
	svc := NewService(repo, gen, ServiceConfig{
		AllowDevDualCoSign: true,
		Clock:              func() time.Time { return time.Date(2026, 12, 27, 8, 0, 0, 0, time.UTC) },
	})
	return svc, repo
}

func mustBootstrapSuper(t *testing.T, svc *Service, username string) Operator {
	t.Helper()
	op, err := svc.BootstrapOperator(context.Background(), username, "Super "+username, "SuperPass123!", true, []string{"*"}, []string{"SUPER_ADMIN"})
	if err != nil {
		t.Fatalf("bootstrap super %s failed: %v", username, err)
	}
	return op
}

// 1) 密码强度与弱密码拦截：长度/字符类/黑名单/连续序列/含用户名 一律 WEAK_PASSWORD。
func TestValidatePasswordStrengthPolicy(t *testing.T) {
	username := "th_ops_somchai"
	weak := []string{
		"Short1!ab",            // 少于 10 位
		"ALLUPPERCASE123!",     // 缺小写
		"alllowercase123!",     // 缺大写
		"NoDigitsHere!!",       // 缺数字
		"NoSymbols1234",        // 缺符号
		"Admin@123456",         // 弱密码黑名单
		"Password123!",         // 弱密码黑名单
		"Qwerty123!",           // 含 qwerty 键盘序列
		"Abcdefgh123!",         // abcdefg 升序连续 5+
		"th_ops_somchaiXy9!",   // 含用户名（大小写不敏感）
		"Has Space 1!Aa",       // 含空白字符
		strings.Repeat("a", 65) + "A1!", // 超过 64 位
	}
	for _, pw := range weak {
		if err := ValidatePasswordStrength(pw, username); !errors.Is(err, ErrWeakPassword) {
			t.Errorf("expected ErrWeakPassword for %q, got %v", pw, err)
		}
	}
	strong := []string{
		"ThB#Ops_2026xY", // 正常强密码
		"Xy9!kQ2$vLmp",   // 无字典命中
	}
	for _, pw := range strong {
		if err := ValidatePasswordStrength(pw, username); err != nil {
			t.Errorf("expected strong password %q to pass, got %v", pw, err)
		}
	}
}

// 2) 非超管越权提权与越站授权拦截。
func TestCreateOperatorNoPrivilegeEscalation(t *testing.T) {
	svc, _ := newRBACTestService()
	mustBootstrapSuper(t, svc, "root_admin")
	thOps, err := svc.BootstrapOperator(context.Background(), "th_leader", "TH Leader", "ThLeader#2026", false, []string{"TH"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("bootstrap th_leader failed: %v", err)
	}

	// 非超管创建超管 -> SUPER_ADMIN_REQUIRED
	if _, err := svc.CreateOperatorByAdmin(context.Background(), thOps, CreateOperatorInput{
		Username: "evil_super", DisplayName: "Evil", Password: "EvilPass#2026x", IsSuperAdmin: true,
	}, "req-1"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired, got %v", err)
	}
	// 非超管授予全站通配 -> SITE_FORBIDDEN
	if _, err := svc.CreateOperatorByAdmin(context.Background(), thOps, CreateOperatorInput{
		Username: "wild_sites", DisplayName: "Wild", Password: "WildPass#2026x", AllowedSites: []string{"*"},
	}, "req-2"); !errors.Is(err, ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden for *, got %v", err)
	}
	// 非超管授予超出自身范围的站点 -> SITE_FORBIDDEN
	if _, err := svc.CreateOperatorByAdmin(context.Background(), thOps, CreateOperatorInput{
		Username: "my_ops", DisplayName: "MY", Password: "MyOpsPass#2026x", AllowedSites: []string{"MY"},
	}, "req-3"); !errors.Is(err, ErrSiteForbidden) {
		t.Fatalf("expected ErrSiteForbidden for MY, got %v", err)
	}
	// 超管创建普通账号（范围内）成功且站点归一化
	res, err := svc.CreateOperatorByAdmin(context.Background(), thOps, CreateOperatorInput{
		Username: "th_rookie", DisplayName: "Rookie", Password: "Rookie#2026xY", AllowedSites: []string{"th", "TH", ""}, RoleCodes: []string{"SITE_OPS"},
	}, "req-4")
	if err != nil {
		t.Fatalf("expected in-scope create to succeed, got %v", err)
	}
	if len(res.AllowedSites) != 1 || res.AllowedSites[0] != "TH" {
		t.Fatalf("expected normalized [TH], got %v", res.AllowedSites)
	}
	// 弱密码创建 -> WEAK_PASSWORD
	if _, err := svc.CreateOperatorByAdmin(context.Background(), thOps, CreateOperatorInput{
		Username: "weak_pw", DisplayName: "Weak", Password: "Admin@123456", AllowedSites: []string{"TH"},
	}, "req-5"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("expected ErrWeakPassword, got %v", err)
	}
}

// 3) 超管重置密码：权限强校验、会话吊销、审计零明文/零哈希。
func TestResetPasswordSuperAdminOnlyAndSessionRevoke(t *testing.T) {
	svc, repo := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")
	victim, err := svc.BootstrapOperator(context.Background(), "victim_op", "Victim", "Victim#2026xY", false, []string{"TH"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("bootstrap victim failed: %v", err)
	}
	login, err := svc.Login(context.Background(), "victim_op", "Victim#2026xY")
	if err != nil {
		t.Fatalf("login victim failed: %v", err)
	}

	// 非超管（伪造请求）重置 -> SUPER_ADMIN_REQUIRED
	if err := svc.ResetOperatorPasswordBySuperAdmin(context.Background(), Operator{ID: victim.ID + 999, IsSuperAdmin: false}, victim.ID, "NewPass#2026xY", "req-1"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired, got %v", err)
	}
	// 超管重置弱密码 -> WEAK_PASSWORD
	if err := svc.ResetOperatorPasswordBySuperAdmin(context.Background(), super, victim.ID, "123", "req-2"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("expected ErrWeakPassword, got %v", err)
	}
	// 超管重置成功
	if err := svc.ResetOperatorPasswordBySuperAdmin(context.Background(), super, victim.ID, "NewPass#2026xY", "req-3"); err != nil {
		t.Fatalf("reset failed: %v", err)
	}
	// 旧会话立即失效
	if _, err := svc.Authenticate(context.Background(), login.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("expected old session revoked, got %v", err)
	}
	// 新密码可登录
	if _, err := svc.Login(context.Background(), "victim_op", "NewPass#2026xY"); err != nil {
		t.Fatalf("login with new password failed: %v", err)
	}
	// 审计日志零明文密码、零哈希
	for _, entry := range repo.AuditLogs() {
		if entry.Action != "OPERATOR_RESET_PWD" {
			continue
		}
		blob := string(entry.BeforeJSON) + string(entry.AfterJSON)
		if strings.Contains(blob, "NewPass#2026xY") || strings.Contains(blob, "password") || strings.Contains(blob, "$argon2") {
			t.Fatalf("audit log leaks password material: %s", blob)
		}
	}
}

// 4) 停用账号：防自停、防停最后超管、停用即吊销会话。
func TestSetOperatorStatusGuardsAndSessionRevoke(t *testing.T) {
	svc, _ := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")

	// 防自停
	if _, err := svc.SetOperatorStatusByAdmin(context.Background(), super, super.ID, OperatorDisabled, "req-1"); !errors.Is(err, ErrCannotDisableSelf) {
		t.Fatalf("expected ErrCannotDisableSelf, got %v", err)
	}
	// 防停系统最后一个活跃超管（换一个非超管操作者视角也不行：非超管动超管 -> SUPER_ADMIN_REQUIRED）
	victim, _ := svc.BootstrapOperator(context.Background(), "leaver", "Leaver", "Leaver#2026xY", false, []string{"TH"}, []string{"SITE_OPS"})
	login, _ := svc.Login(context.Background(), "leaver", "Leaver#2026xY")

	// 普通停用：立即吊销会话
	if _, err := svc.SetOperatorStatusByAdmin(context.Background(), super, victim.ID, OperatorDisabled, "req-2"); err != nil {
		t.Fatalf("disable leaver failed: %v", err)
	}
	if _, err := svc.Authenticate(context.Background(), login.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("expected revoked session after disable, got %v", err)
	}
	// 重新启用后旧会话不恢复，须重新登录
	if _, err := svc.SetOperatorStatusByAdmin(context.Background(), super, victim.ID, OperatorActive, "req-3"); err != nil {
		t.Fatalf("re-enable leaver failed: %v", err)
	}
	if _, err := svc.Authenticate(context.Background(), login.Token); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("old session must stay revoked after re-enable, got %v", err)
	}
	// 非法状态值 -> INVALID_INPUT
	if _, err := svc.SetOperatorStatusByAdmin(context.Background(), super, victim.ID, OperatorStatus("LOCKED"), "req-4"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput, got %v", err)
	}
}

// 5) 防停/防降级最后活跃超管。
func TestLastActiveSuperAdminProtected(t *testing.T) {
	svc, repo := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")
	super2 := mustBootstrapSuper(t, svc, "backup_admin")

	// 仅剩的活跃超管不能自我降级：先命中「禁止操作本人」护栏
	if _, err := svc.UpdateOperatorByAdmin(context.Background(), super, super.ID, UpdateOperatorInput{
		DisplayName: "root_admin", IsSuperAdmin: false, AllowedSites: []string{"*"},
	}, "req-0"); !errors.Is(err, ErrCannotDisableSelf) {
		t.Fatalf("expected ErrCannotDisableSelf on self-demote, got %v", err)
	}
	// 双超管在列：backup 降级 root 合法
	if _, err := svc.UpdateOperatorByAdmin(context.Background(), super2, super.ID, UpdateOperatorInput{
		DisplayName: "root_admin", IsSuperAdmin: false, AllowedSites: []string{"*"},
	}, "req-1"); err != nil {
		t.Fatalf("two-super demote should succeed, got %v", err)
	}
	// root 已非超管：其尝试停用 backup -> SUPER_ADMIN_REQUIRED（超管目标仅超管可动）
	freshRoot, err := repo.GetOperatorByID(context.Background(), super.ID)
	if err != nil {
		t.Fatalf("GetOperatorByID failed: %v", err)
	}
	if _, err := svc.SetOperatorStatusByAdmin(context.Background(), freshRoot, super2.ID, OperatorDisabled, "req-2"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired, got %v", err)
	}
	// 仓储层兜底：仅剩 1 个活跃超管时禁用/降级一律 LAST_SUPER_ADMIN（防任何路径绕过 service 护栏）
	now := time.Date(2026, 12, 27, 9, 0, 0, 0, time.UTC)
	if err := repo.UpdateOperatorStatusWithRevoke(context.Background(), super2.ID, OperatorDisabled, "OPERATOR_DISABLED", now, "test"); !errors.Is(err, ErrLastSuperAdmin) {
		t.Fatalf("expected ErrLastSuperAdmin at repo layer, got %v", err)
	}
	if err := repo.UpdateOperator(context.Background(), Operator{ID: super2.ID, DisplayName: "backup_admin", IsSuperAdmin: false, AllowedSites: []string{"*"}}, nil, "test"); !errors.Is(err, ErrLastSuperAdmin) {
		t.Fatalf("expected ErrLastSuperAdmin on repo demote, got %v", err)
	}
}

// 6) 内置 SUPER_ADMIN 角色与受保护菜单防锁死。
func TestProtectedRoleAndMenuGuards(t *testing.T) {
	svc, _ := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")

	roles, err := svc.ListRoles(context.Background())
	if err != nil {
		t.Fatalf("ListRoles failed: %v", err)
	}
	var superRoleID idgen.ID
	for _, r := range roles {
		if r.RoleCode == "SUPER_ADMIN" {
			superRoleID = r.ID
		}
	}
	if superRoleID == 0 {
		t.Fatal("SUPER_ADMIN role not seeded")
	}
	// 编辑内置角色 -> PROTECTED_RESOURCE
	if _, err := svc.UpdateRole(context.Background(), super, superRoleID, SaveRoleInput{RoleName: "x"}, "req-1"); !errors.Is(err, ErrProtectedResource) {
		t.Fatalf("expected ErrProtectedResource updating SUPER_ADMIN, got %v", err)
	}
	// 全量替换内置角色菜单 -> PROTECTED_RESOURCE
	if err := svc.ReplaceRoleMenus(context.Background(), super, superRoleID, []idgen.ID{2002}, "req-2"); !errors.Is(err, ErrProtectedResource) {
		t.Fatalf("expected ErrProtectedResource replacing SUPER_ADMIN menus, got %v", err)
	}
	// 停用受保护菜单（site_config_page 2002 为登录必需节点）-> PROTECTED_RESOURCE
	menus, err := svc.ListAllMenus(context.Background())
	if err != nil {
		t.Fatalf("ListAllMenus failed: %v", err)
	}
	var protectedID idgen.ID
	for _, m := range menus {
		if m.MenuCode == "site_config_page" {
			if !m.Protected {
				t.Fatal("site_config_page must be flagged protected")
			}
			protectedID = m.ID
		}
	}
	if _, err := svc.UpdateMenu(context.Background(), super, protectedID, UpdateMenuInput{SortOrder: 11, IsEnabled: false}, "req-3"); !errors.Is(err, ErrProtectedResource) {
		t.Fatalf("expected ErrProtectedResource disabling protected menu, got %v", err)
	}
	// 非保护菜单可正常调整排序与标题
	if _, err := svc.UpdateMenu(context.Background(), super, 2004, UpdateMenuInput{
		TitleI18n: json.RawMessage(`{"zh-Hans":"业务策略管理","zh-Hant":"業務策略管理","en":"Site Policies"}`), SortOrder: 20, IsEnabled: true,
	}, "req-4"); err != nil {
		t.Fatalf("updating normal menu failed: %v", err)
	}
}

// 7) 角色 CRUD：编码规范化、重复冲突、计数正确。
func TestRoleCreateUpdateAndCounts(t *testing.T) {
	svc, _ := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")

	created, err := svc.CreateRole(context.Background(), super, SaveRoleInput{
		RoleCode: "th_site_admin", RoleName: "泰国站长", Description: "仅限 TH 站点", IsEnabled: true,
	}, "req-1")
	if err != nil {
		t.Fatalf("CreateRole failed: %v", err)
	}
	if created.RoleCode != "TH_SITE_ADMIN" {
		t.Fatalf("expected uppercase normalized code, got %s", created.RoleCode)
	}
	if created.Builtin {
		t.Fatal("new role must not be builtin")
	}
	// 重复编码 -> CONFLICT
	if _, err := svc.CreateRole(context.Background(), super, SaveRoleInput{RoleCode: "TH_SITE_ADMIN", RoleName: "dup"}, "req-2"); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict, got %v", err)
	}
	// 非法编码 -> INVALID_INPUT
	if _, err := svc.CreateRole(context.Background(), super, SaveRoleInput{RoleCode: "bad code!", RoleName: "x"}, "req-3"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput, got %v", err)
	}
	// 绑定给一个操作员后计数为 1
	op, err := svc.CreateOperatorByAdmin(context.Background(), super, CreateOperatorInput{
		Username: "th_boss", DisplayName: "TH Boss", Password: "ThBoss#2026xY", AllowedSites: []string{"TH"}, RoleCodes: []string{"TH_SITE_ADMIN"},
	}, "req-4")
	if err != nil {
		t.Fatalf("CreateOperator failed: %v", err)
	}
	roles, _ := svc.ListRoles(context.Background())
	for _, r := range roles {
		if r.RoleCode == "TH_SITE_ADMIN" && r.OperatorCount != 1 {
			t.Fatalf("expected operator_count=1, got %d", r.OperatorCount)
		}
	}
	_ = op
	// 全量替换自定义角色菜单：去重后仅保留有效节点；未知节点显式报错
	if err := svc.ReplaceRoleMenus(context.Background(), super, created.ID, []idgen.ID{2002, 2002}, "req-5"); err != nil {
		t.Fatalf("ReplaceRoleMenus failed: %v", err)
	}
	roles, _ = svc.ListRoles(context.Background())
	for _, r := range roles {
		if r.RoleCode == "TH_SITE_ADMIN" {
			if len(r.MenuIDs) != 1 || r.MenuIDs[0] != 2002 {
				t.Fatalf("expected deduped valid menus [2002], got %v", r.MenuIDs)
			}
		}
	}
	if err := svc.ReplaceRoleMenus(context.Background(), super, created.ID, []idgen.ID{999999}, "req-6"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for unknown menu, got %v", err)
	}
}

// 8) P1-1 角色旁路：非超管不得绑定内置 SUPER_ADMIN 角色，超管也不得把该角色绑给非超管账号（service+repo 双护栏）。
func TestBuiltinSuperAdminRoleBindingGuard(t *testing.T) {
	svc, repo := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")
	thOps, err := svc.BootstrapOperator(context.Background(), "th_leader", "TH Leader", "ThLeader#2026", false, []string{"TH"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("bootstrap th_leader failed: %v", err)
	}

	// 非超管给自己绑定 SUPER_ADMIN 角色 -> SUPER_ADMIN_REQUIRED
	if _, err := svc.UpdateOperatorByAdmin(context.Background(), thOps, thOps.ID, UpdateOperatorInput{
		DisplayName: "TH Leader", IsSuperAdmin: false, AllowedSites: []string{"TH"}, RoleCodes: []string{"SITE_OPS", "SUPER_ADMIN"},
	}, "req-1"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired on self-grant SUPER_ADMIN role, got %v", err)
	}
	// 非超管新建账号直接带 SUPER_ADMIN 角色 -> SUPER_ADMIN_REQUIRED
	if _, err := svc.CreateOperatorByAdmin(context.Background(), thOps, CreateOperatorInput{
		Username: "rogue", DisplayName: "Rogue", Password: "Xk9#Qv2mLp7", IsSuperAdmin: true, AllowedSites: []string{"*"}, RoleCodes: []string{"SUPER_ADMIN"},
	}, "req-2"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired creating super, got %v", err)
	}
	// 超管把 SUPER_ADMIN 角色绑给非超管账号 -> 双护栏均拒绝
	if _, err := svc.CreateOperatorByAdmin(context.Background(), super, CreateOperatorInput{
		Username: "mixed", DisplayName: "Mixed", Password: "Wm3$Rt8xQy2", AllowedSites: []string{"TH"}, RoleCodes: []string{"SUPER_ADMIN"},
	}, "req-3"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired binding SUPER_ADMIN role to non-super op, got %v", err)
	}
	if err := repo.CreateOperator(context.Background(), Operator{
		ID: 900001, Username: "direct", DisplayName: "Direct", Status: OperatorActive, IsSuperAdmin: false, AllowedSites: []string{"TH"},
	}, []string{"SUPER_ADMIN"}, "test"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected repo-level ErrSuperAdminRequired, got %v", err)
	}
	// 超管账号绑定 SUPER_ADMIN 角色：合法
	if _, err := svc.CreateOperatorByAdmin(context.Background(), super, CreateOperatorInput{
		Username: "second_admin", DisplayName: "Second", Password: "Jh5!Np2vKz8", IsSuperAdmin: true, AllowedSites: []string{"*"}, RoleCodes: []string{"SUPER_ADMIN"},
	}, "req-4"); err != nil {
		t.Fatalf("super op with SUPER_ADMIN role must succeed, got %v", err)
	}
}

// 9) P1-2 高危权限点分配：非超管给自定义角色挂 sys:* 权限点 -> SUPER_ADMIN_REQUIRED；超管不受限。
func TestReplaceRoleMenusHighRiskPermGuard(t *testing.T) {
	svc, _ := newRBACTestService()
	super := mustBootstrapSuper(t, svc, "root_admin")
	thOps, err := svc.BootstrapOperator(context.Background(), "th_leader", "TH Leader", "ThLeader#2026", false, []string{"TH"}, []string{"SITE_OPS"})
	if err != nil {
		t.Fatalf("bootstrap th_leader failed: %v", err)
	}
	role, err := svc.CreateRole(context.Background(), thOps, SaveRoleInput{
		RoleCode: "TH_CS", RoleName: "泰国客服", Description: "TH CS", IsEnabled: true,
	}, "req-1")
	if err != nil {
		t.Fatalf("CreateRole failed: %v", err)
	}
	// 非超管尝试给自定义角色挂 sys_rbac 页面（sys:operator:read）-> SUPER_ADMIN_REQUIRED
	if err := svc.ReplaceRoleMenus(context.Background(), thOps, role.ID, []idgen.ID{2112, 2002}, "req-2"); !errors.Is(err, ErrSuperAdminRequired) {
		t.Fatalf("expected ErrSuperAdminRequired granting sys:* perm, got %v", err)
	}
	// 普通业务权限点仍可分配
	if err := svc.ReplaceRoleMenus(context.Background(), thOps, role.ID, []idgen.ID{2002, 2004}, "req-3"); err != nil {
		t.Fatalf("expected business perms assignable, got %v", err)
	}
	// 超管不受限
	if err := svc.ReplaceRoleMenus(context.Background(), super, role.ID, []idgen.ID{2112}, "req-4"); err != nil {
		t.Fatalf("super admin must be able to grant sys:* perms, got %v", err)
	}
}

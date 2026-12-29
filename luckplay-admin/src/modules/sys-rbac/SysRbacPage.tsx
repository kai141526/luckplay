import { useCallback, useEffect, useMemo, useState } from 'react';
import { hasPerm, type Operator, type Site } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import {
  createOperatorApi,
  createRoleApi,
  evaluatePasswordPolicy,
  fetchMenus,
  fetchOperators,
  fetchRoles,
  formatMenuTitle,
  generateStrongPassword,
  replaceRoleMenusApi,
  resetOperatorPasswordApi,
  setOperatorStatusApi,
  updateMenuApi,
  updateOperatorApi,
  updateRoleApi,
  type MenuAdminItemDTO,
  type OperatorSummaryDTO,
  type RoleSummaryDTO,
} from './sysRbacApi';
import { collectCollapsibleParentIds, filterMenusByKeyword, groupMenuChildren } from './roleMenuTree';

interface SysRbacPageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  locale: string;
}

type RbacTab = 'operators' | 'roles' | 'menus';

export function SysRbacPage({ operator, perms, sites, locale }: SysRbacPageProps) {
  const { confirm, notify } = useAdminFeedback();
  const canWriteOp = hasPerm(operator, perms, 'sys:operator:write');
  const canResetPwd = operator.is_super_admin && hasPerm(operator, perms, 'sys:operator:reset_pwd');
  const canWriteRole = hasPerm(operator, perms, 'sys:role:write');
  const canWriteMenu = hasPerm(operator, perms, 'sys:menu:write');

  const [tab, setTab] = useState<RbacTab>('operators');
  const [operators, setOperators] = useState<OperatorSummaryDTO[]>([]);
  const [roles, setRoles] = useState<RoleSummaryDTO[]>([]);
  const [menus, setMenus] = useState<MenuAdminItemDTO[]>([]);
  const [loading, setLoading] = useState(false);

  const [opSearch, setOpSearch] = useState('');
  const [opStatusFilter, setOpStatusFilter] = useState('ALL');
  const [menuSearch, setMenuSearch] = useState('');
  const [menuTypeFilter, setMenuTypeFilter] = useState('ALL');

  // Operator create/edit modal
  const [opModal, setOpModal] = useState<{ mode: 'create' | 'edit'; target?: OperatorSummaryDTO } | null>(null);
  const [fUsername, setFUsername] = useState('');
  const [fDisplayName, setFDisplayName] = useState('');
  const [fPassword, setFPassword] = useState('');
  const [fPassword2, setFPassword2] = useState('');
  const [fIsSuper, setFIsSuper] = useState(false);
  const [fRoleCodes, setFRoleCodes] = useState<string[]>([]);
  const [fAllowedSites, setFAllowedSites] = useState<string[]>([]);
  const [fLocale, setFLocale] = useState('zh-Hans');
  const [saving, setSaving] = useState(false);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<OperatorSummaryDTO | null>(null);
  const [rstPwd, setRstPwd] = useState('');
  const [rstPwd2, setRstPwd2] = useState('');

  // Role modal
  const [roleModal, setRoleModal] = useState<{ mode: 'create' | 'edit'; target?: RoleSummaryDTO } | null>(null);
  const [rCode, setRCode] = useState('');
  const [rName, setRName] = useState('');
  const [rDesc, setRDesc] = useState('');

  // Role menu assignment modal
  const [permRole, setPermRole] = useState<RoleSummaryDTO | null>(null);
  const [permSelectedIds, setPermSelectedIds] = useState<string[]>([]);
  const [permKeyword, setPermKeyword] = useState('');
  const [permCollapsed, setPermCollapsed] = useState<Record<string, boolean>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [opRes, roleRes, menuRes] = await Promise.all([
        fetchOperators(opSearch, opStatusFilter),
        fetchRoles(),
        fetchMenus(),
      ]);
      setOperators(opRes.items ?? []);
      setRoles(roleRes.items ?? []);
      setMenus(menuRes.items ?? []);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '加载权限数据失败');
    } finally {
      setLoading(false);
    }
  }, [opSearch, opStatusFilter, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSuperCount = useMemo(
    () => operators.filter((o) => o.is_super_admin && o.status === 'ACTIVE').length,
    [operators],
  );
  const activeCount = useMemo(() => operators.filter((o) => o.status === 'ACTIVE').length, [operators]);
  const disabledCount = useMemo(() => operators.filter((o) => o.status !== 'ACTIVE').length, [operators]);

  const filteredMenus = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return menus.filter((m) => {
      if (menuTypeFilter !== 'ALL' && m.menu_type !== menuTypeFilter) return false;
      if (!q) return true;
      const titleZh = m.title_i18n?.['zh-Hans'] ?? '';
      const titleEn = m.title_i18n?.en ?? '';
      return (
        m.menu_code.toLowerCase().includes(q) ||
        m.perm_code.toLowerCase().includes(q) ||
        titleZh.toLowerCase().includes(q) ||
        titleEn.toLowerCase().includes(q)
      );
    });
  }, [menus, menuSearch, menuTypeFilter]);

  const createPwdEval = useMemo(() => evaluatePasswordPolicy(fPassword, fUsername), [fPassword, fUsername]);
  const resetPwdEval = useMemo(
    () => evaluatePasswordPolicy(rstPwd, resetTarget?.username ?? ''),
    [rstPwd, resetTarget?.username],
  );

  function openCreateOperator() {
    setOpModal({ mode: 'create' });
    setFUsername('');
    setFDisplayName('');
    setFPassword('');
    setFPassword2('');
    setFIsSuper(false);
    setFRoleCodes(['SITE_OPS']);
    setFAllowedSites(sites[0] ? [sites[0].site_code] : ['TH']);
    setFLocale('zh-Hans');
  }

  function openEditOperator(target: OperatorSummaryDTO) {
    setOpModal({ mode: 'edit', target });
    setFUsername(target.username);
    setFDisplayName(target.display_name);
    setFIsSuper(target.is_super_admin);
    setFRoleCodes([...(target.role_codes ?? [])]);
    setFAllowedSites([...(target.allowed_sites ?? [])]);
    setFLocale(target.preferred_locale || 'zh-Hans');
  }

  async function handleSaveOperator() {
    if (!opModal) return;
    const displayName = fDisplayName.trim();
    if (!displayName) {
      notify('err', '请填写管理员展示名称');
      return;
    }
    if (opModal.mode === 'create') {
      const uname = fUsername.trim();
      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(uname)) {
        notify('err', '用户名须为 3~32 位字母、数字、下划线或点号');
        return;
      }
      if (!createPwdEval.valid) {
        notify('err', '密码未满足强密码策略，请按规则提示修改');
        return;
      }
      if (fPassword !== fPassword2) {
        notify('err', '两次输入的密码不一致');
        return;
      }
      setSaving(true);
      try {
        await createOperatorApi({
          username: uname,
          display_name: displayName,
          password: fPassword,
          is_super_admin: fIsSuper,
          allowed_sites: fIsSuper ? ['*'] : fAllowedSites,
          role_codes: fRoleCodes,
          preferred_locale: fLocale,
        });
        notify('ok', `管理员「${uname}」创建成功`);
        setOpModal(null);
        await loadAll();
      } catch (err) {
        notify('err', err instanceof Error ? err.message : '创建管理员失败');
      } finally {
        setSaving(false);
      }
      return;
    }

    const target = opModal.target;
    if (!target) return;
    setSaving(true);
    try {
      await updateOperatorApi(target.id, {
        display_name: displayName,
        is_super_admin: fIsSuper,
        allowed_sites: fIsSuper ? ['*'] : fAllowedSites,
        role_codes: fRoleCodes,
        preferred_locale: fLocale,
      });
      notify('ok', `已更新「${target.username}」的角色与授权站点`);
      setOpModal(null);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '更新管理员失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleOperatorStatus(target: OperatorSummaryDTO) {
    const disabling = target.status === 'ACTIVE';
    const ok = await confirm({
      tone: disabling ? 'danger' : 'primary',
      title: disabling ? `确认停用账号「${target.username}」？` : `确认启用账号「${target.username}」？`,
      message: disabling
        ? `停用后将立即吊销「${target.display_name}」全部活跃会话（适用于离职/调岗），无法再登录或双签。`
        : '启用后不自动恢复历史会话，该账号须重新登录。',
      confirmText: disabling ? '确认停用并踢出' : '确认启用',
    });
    if (!ok) return;
    try {
      await setOperatorStatusApi(target.id, disabling ? 'DISABLED' : 'ACTIVE');
      notify(disabling ? 'warn' : 'ok', `${disabling ? '已停用并踢出会话' : '已重新启用'}：${target.username}`);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '变更账号状态失败');
    }
  }

  async function handleConfirmResetPassword() {
    if (!resetTarget) return;
    if (!resetPwdEval.valid) {
      notify('err', '新密码未满足强密码策略，禁止提交弱密码');
      return;
    }
    if (rstPwd !== rstPwd2) {
      notify('err', '两次输入的新密码不一致');
      return;
    }
    const ok = await confirm({
      tone: 'danger',
      title: `确认重置「${resetTarget.username}」的密码？`,
      message: '提交后将立即吊销该账号全部活跃会话，目标账号必须使用新密码重新登录。审计日志不记录任何明文密码。',
      confirmText: '确认重置并踢出会话',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await resetOperatorPasswordApi(resetTarget.id, rstPwd);
      notify('ok', `已重置「${resetTarget.username}」密码并吊销全部会话`);
      setResetTarget(null);
      setRstPwd('');
      setRstPwd2('');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '重置密码失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRole() {
    if (!roleModal) return;
    const name = rName.trim();
    if (!name) {
      notify('err', '请填写角色名称');
      return;
    }
    setSaving(true);
    try {
      if (roleModal.mode === 'create') {
        const code = rCode.trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9_]{2,40}$/.test(code)) {
          notify('err', '角色编码须为 3~41 位大写字母/数字/下划线');
          return;
        }
        await createRoleApi({ role_code: code, role_name: name, description: rDesc.trim() });
        notify('ok', `新建角色「${code}」成功`);
      } else if (roleModal.target) {
        await updateRoleApi(roleModal.target.id, {
          role_name: name,
          description: rDesc.trim(),
          is_enabled: roleModal.target.is_enabled,
        });
        notify('ok', `角色「${roleModal.target.role_code}」已更新`);
      }
      setRoleModal(null);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '保存角色失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleRole(role: RoleSummaryDTO) {
    if (role.builtin) return;
    const nextEnabled = !role.is_enabled;
    const ok = await confirm({
      tone: nextEnabled ? 'primary' : 'danger',
      title: `${nextEnabled ? '确认启用' : '确认停用'}角色「${role.role_name}」？`,
      message: nextEnabled ? '启用后关联管理员将恢复继承该角色权限。' : '停用后关联管理员将立即不再继承该角色权限。',
      confirmText: nextEnabled ? '确认启用' : '确认停用',
    });
    if (!ok) return;
    try {
      await updateRoleApi(role.id, { role_name: role.role_name, description: role.description, is_enabled: nextEnabled });
      notify('ok', `角色状态已更新：${role.role_code}`);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '变更角色状态失败');
    }
  }

  function closePermModal() {
    setPermRole(null);
    setPermKeyword('');
    setPermCollapsed({});
  }

  // 授权树：真实 parent_id 层级 + 折叠 + 前端关键字过滤
  const permChildrenMap = useMemo(() => groupMenuChildren(menus), [menus]);
  const permFiltered = useMemo(() => filterMenusByKeyword(menus, permKeyword), [menus, permKeyword]);
  const permCollapsible = useMemo(() => collectCollapsibleParentIds(menus), [menus]);
  const permSearching = permKeyword.trim() !== '';

  function renderMenuRow(m: MenuAdminItemDTO, depth: number): React.ReactNode {
    const kids = permChildrenMap.get(m.id) ?? [];
    const hasKids = kids.length > 0;
    const collapsed = !permSearching && !!permCollapsed[m.id];
    const checked = permSelectedIds.includes(m.id);
    const bCls = m.menu_type === 'DIR' ? 'blue' : m.menu_type === 'MENU' ? 'green' : 'amber';
    return (
      <div key={m.id}>
        <label
          className="luka-rp-tree-row"
          style={{ paddingLeft: 6 + depth * 18, cursor: permRole?.builtin || !canWriteRole ? 'default' : 'pointer' }}
        >
          {hasKids ? (
            <button
              type="button"
              className={`luka-tree-toggle${collapsed ? '' : ' open'}`}
              aria-expanded={!collapsed}
              title={collapsed ? '展开' : '折叠'}
              onClick={(e) => {
                e.preventDefault();
                setPermCollapsed((prev) => ({ ...prev, [m.id]: !prev[m.id] }));
              }}
            >
              ▸
            </button>
          ) : (
            <span className="luka-tree-toggle is-spacer" />
          )}
          <input
            type="checkbox"
            checked={checked}
            disabled={permRole?.builtin || !canWriteRole}
            onChange={() =>
              setPermSelectedIds((prev) =>
                prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id],
              )
            }
          />
          <span className={`l-badge ${bCls}`}>{m.menu_type}</span>
          <strong>{formatMenuTitle(m.title_i18n, locale)}</strong>
          <span className="mono" style={{ color: '#64748b', fontSize: 11.5, marginLeft: 'auto' }}>
            {m.perm_code}
          </span>
        </label>
        {hasKids && !collapsed && kids.map((k) => renderMenuRow(k, depth + 1))}
      </div>
    );
  }

  async function handleSaveRoleMenus() {
    if (!permRole || permRole.builtin) return;
    setSaving(true);
    try {
      await replaceRoleMenusApi(permRole.id, permSelectedIds);
      notify('ok', `已保存「${permRole.role_code}」的 ${permSelectedIds.length} 项权限授权（实时生效）`);
      closePermModal();
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '保存角色菜单授权失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleMenu(item: MenuAdminItemDTO) {
    if (item.protected) return;
    const nextEnabled = !item.is_enabled;
    const label = formatMenuTitle(item.title_i18n, locale);
    const ok = await confirm({
      tone: nextEnabled ? 'primary' : 'danger',
      title: `${nextEnabled ? '确认启用' : '确认停用'}菜单节点「${label}」？`,
      message: nextEnabled ? '启用后已授权角色将重新可见该节点。' : '停用后所有非超管角色将隐藏该菜单或失去对应权限点。',
      confirmText: nextEnabled ? '确认启用' : '确认停用',
    });
    if (!ok) return;
    try {
      await updateMenuApi(item.id, { sort_order: item.sort_order, is_enabled: nextEnabled });
      notify('ok', `菜单节点状态已更新：${item.menu_code}`);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '更新菜单节点失败');
    }
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>
            管理员与权限管理 <span className="l-badge orange">S10.1</span>
          </h1>
          <p>管理后台操作员账号、授权国家站点白名单、角色菜单权限点与菜单字典；变更全程写入不可篡改审计记录。</p>
        </div>
        <button type="button" className="luka-btn" onClick={() => void loadAll()} disabled={loading}>
          {loading ? '刷新中...' : '刷新'}
        </button>
      </div>

      <div className="luka-tab-bar" style={{ marginBottom: 14 }}>
        <button
          type="button"
          className={`luka-tab-btn${tab === 'operators' ? ' active' : ''}`}
          onClick={() => setTab('operators')}
        >
          管理员与授权站点 ({operators.length})
        </button>
        <button
          type="button"
          className={`luka-tab-btn${tab === 'roles' ? ' active' : ''}`}
          onClick={() => setTab('roles')}
        >
          角色与权限分配 ({roles.length})
        </button>
        <button
          type="button"
          className={`luka-tab-btn${tab === 'menus' ? ' active' : ''}`}
          onClick={() => setTab('menus')}
        >
          菜单与权限点字典 ({menus.length})
        </button>
      </div>

      {tab === 'operators' && (
        <>
          <div className="luka-kpi-grid">
            <div className="luka-kpi-card">
              <span className="luka-kpi-label">管理员总数</span>
              <strong className="luka-kpi-val num">{operators.length}</strong>
              <span className="luka-kpi-sub">含已停用 / 离职账号</span>
            </div>
            <div className="luka-kpi-card">
              <span className="luka-kpi-label">正常启用中</span>
              <strong className="luka-kpi-val num" style={{ color: '#166534' }}>
                {activeCount}
              </strong>
              <span className="luka-kpi-sub">3h 空闲 / 12h 绝对上限</span>
            </div>
            <div className="luka-kpi-card">
              <span className="luka-kpi-label">已停用 / 离职</span>
              <strong className="luka-kpi-val num" style={{ color: '#b91c1c' }}>
                {disabledCount}
              </strong>
              <span className="luka-kpi-sub">停用即刻吊销全部会话</span>
            </div>
            <div className="luka-kpi-card">
              <span className="luka-kpi-label">活跃超级管理员</span>
              <strong className="luka-kpi-val num" style={{ color: '#1d4ed8' }}>
                {activeSuperCount}
              </strong>
              <span className="luka-kpi-sub">防误停最后一个超管</span>
            </div>
          </div>

          <div className="luka-card">
            <div className="luka-alert info" style={{ marginBottom: 12 }}>
              <strong>多国家权限说明：</strong>当前模型为「统一超管管全站 + 普通管理员按站点白名单隔离」。勾选{' '}
              <code>超级管理员</code> 将放行所有国家站点与全局配置；若要设立<strong>单国站长（如仅限 TH）</strong>
              ，请保持普通账号并授予角色与站点白名单。
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="luka-input"
                  style={{ width: 240 }}
                  placeholder="搜索账号、姓名或角色..."
                  value={opSearch}
                  onChange={(e) => setOpSearch(e.target.value)}
                />
                <select
                  className="luka-select"
                  style={{ width: 140 }}
                  value={opStatusFilter}
                  onChange={(e) => setOpStatusFilter(e.target.value)}
                >
                  <option value="ALL">全部状态</option>
                  <option value="ACTIVE">正常启用</option>
                  <option value="DISABLED">已停用 / 离职</option>
                </select>
              </div>
              {canWriteOp && (
                <button type="button" className="luka-btn primary" onClick={openCreateOperator}>
                  + 新建管理员
                </button>
              )}
            </div>

            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>账号 / ID</th>
                    <th>展示名称</th>
                    <th>账号级别</th>
                    <th>绑定角色</th>
                    <th>授权站点</th>
                    <th>状态</th>
                    <th>最近登录 (UTC)</th>
                    <th className="is-sticky-act">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {operators.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', color: '#737373', padding: 24 }}>
                        暂无符合条件的管理员账号
                      </td>
                    </tr>
                  ) : (
                    operators.map((op) => {
                      const isSelf = op.id === operator.id;
                      return (
                        <tr key={op.id} className={op.status !== 'ACTIVE' ? 'is-row-disabled' : ''}>
                          <td className="mono">
                            <strong>{op.username}</strong>
                            <br />
                            <small style={{ color: '#737373' }}>op:{op.id}</small>
                          </td>
                          <td>
                            <strong>{op.display_name}</strong>{' '}
                            {isSelf && <span className="l-badge amber">当前登录</span>}
                          </td>
                          <td>
                            {op.is_super_admin ? (
                              <span className="l-badge orange">SUPER_ADMIN</span>
                            ) : (
                              <span className="l-badge gray">普通管理员</span>
                            )}
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {op.role_codes.length > 0 ? (
                                op.role_codes.map((rc) => (
                                  <span key={rc} className="l-badge blue">
                                    {rc}
                                  </span>
                                ))
                              ) : (
                                <span className="l-badge gray">未绑定</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {op.is_super_admin ? (
                                <span className="l-badge blue">全站放行 (*)</span>
                              ) : op.allowed_sites.length > 0 ? (
                                op.allowed_sites.map((sc) => (
                                  <span key={sc} className="l-badge gray">
                                    {sc}
                                  </span>
                                ))
                              ) : (
                                <span className="l-badge red">无站点</span>
                              )}
                            </div>
                          </td>
                          <td>
                            {op.status === 'ACTIVE' ? (
                              <span className="l-badge green">启用中</span>
                            ) : (
                              <span className="l-badge red">已停用</span>
                            )}
                          </td>
                          <td className="mono" style={{ color: '#525252', whiteSpace: 'nowrap' }}>
                            {op.last_login_at ? op.last_login_at.replace('T', ' ').slice(0, 19) : '从未登录'}
                          </td>
                          <td className="is-sticky-act">
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap' }}>
                              {canWriteOp && (
                                <button type="button" className="luka-btn sm" onClick={() => openEditOperator(op)}>
                                  编辑角色/站点
                                </button>
                              )}
                              {canResetPwd && (
                                <button
                                  type="button"
                                  className="luka-btn sm"
                                  onClick={() => {
                                    setResetTarget(op);
                                    setRstPwd('');
                                    setRstPwd2('');
                                  }}
                                >
                                  重置密码
                                </button>
                              )}
                              {canWriteOp && (
                                <button
                                  type="button"
                                  className={`luka-btn sm ${op.status === 'ACTIVE' ? 'danger-ghost' : 'primary'}`}
                                  disabled={isSelf && op.status === 'ACTIVE'}
                                  title={isSelf && op.status === 'ACTIVE' ? '禁止停用当前登录账号' : undefined}
                                  onClick={() => void handleToggleOperatorStatus(op)}
                                >
                                  {op.status === 'ACTIVE' ? '停用' : '启用'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'roles' && (
        <div className="luka-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <span style={{ fontSize: 13, color: '#525252' }}>
              修改角色绑定的菜单与权限点后，在线账号将在下次请求时<strong>实时生效</strong>（无需重新登录）。
            </span>
            {canWriteRole && (
              <button
                type="button"
                className="luka-btn primary"
                onClick={() => {
                  setRoleModal({ mode: 'create' });
                  setRCode('');
                  setRName('');
                  setRDesc('');
                }}
              >
                + 新建角色
              </button>
            )}
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>角色编码</th>
                  <th>角色名称</th>
                  <th>职责说明</th>
                  <th style={{ textAlign: 'right' }}>绑定人数</th>
                  <th style={{ textAlign: 'right' }}>已授权节点</th>
                  <th>状态</th>
                  <th className="is-sticky-act">操作</th>
                </tr>
              </thead>
              <tbody>
                {roles.map((role) => (
                  <tr key={role.id}>
                    <td className="mono">
                      <strong>{role.role_code}</strong> {role.builtin && <span className="l-badge orange">内置</span>}
                    </td>
                    <td>
                      <strong>{role.role_name}</strong>
                    </td>
                    <td style={{ color: '#525252' }}>{role.description || '—'}</td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      {role.operator_count}
                    </td>
                    <td className="num" style={{ textAlign: 'right' }}>
                      <strong>{role.menu_ids.length}</strong> / {menus.length}
                    </td>
                    <td>
                      {role.is_enabled ? <span className="l-badge green">已启用</span> : <span className="l-badge gray">已停用</span>}
                    </td>
                    <td className="is-sticky-act">
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap' }}>
                        <button
                          type="button"
                          className="luka-btn sm primary"
                          onClick={() => {
                            setPermRole(role);
                            setPermSelectedIds([...role.menu_ids]);
                            setPermKeyword('');
                            setPermCollapsed({});
                          }}
                        >
                          {role.builtin ? '查看权限' : '分配菜单/权限'}
                        </button>
                        {canWriteRole && (
                          <>
                            <button
                              type="button"
                              className="luka-btn sm"
                              disabled={role.builtin}
                              onClick={() => {
                                setRoleModal({ mode: 'edit', target: role });
                                setRCode(role.role_code);
                                setRName(role.role_name);
                                setRDesc(role.description);
                              }}
                            >
                              编辑
                            </button>
                            {!role.builtin && (
                              <button
                                type="button"
                                className="luka-btn sm danger-ghost"
                                onClick={() => void handleToggleRole(role)}
                              >
                                {role.is_enabled ? '停用' : '启用'}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'menus' && (
        <div className="luka-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="text"
                className="luka-input"
                style={{ width: 240 }}
                placeholder="搜索编码、权限码或标题..."
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
              />
              <select
                className="luka-select"
                style={{ width: 150 }}
                value={menuTypeFilter}
                onChange={(e) => setMenuTypeFilter(e.target.value)}
              >
                <option value="ALL">全部节点类型</option>
                <option value="DIR">DIR 目录</option>
                <option value="MENU">MENU 页面</option>
                <option value="ACTION">ACTION 权限点</option>
              </select>
            </div>
            <span className="l-badge gray">共 {filteredMenus.length} 条（受保护核心节点禁停用）</span>
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>菜单/节点名称</th>
                  <th>类型</th>
                  <th>菜单编码</th>
                  <th>权限码</th>
                  <th>前端路由</th>
                  <th style={{ textAlign: 'right' }}>排序</th>
                  <th>状态</th>
                  <th className="is-sticky-act">控制</th>
                </tr>
              </thead>
              <tbody>
                {filteredMenus.map((item) => {
                  const indent = item.menu_type === 'DIR' ? 0 : item.menu_type === 'MENU' ? 18 : 36;
                  const prefix = item.menu_type === 'DIR' ? '▾ ' : item.menu_type === 'MENU' ? '├ ' : '└ ';
                  const bCls = item.menu_type === 'DIR' ? 'blue' : item.menu_type === 'MENU' ? 'green' : 'amber';
                  return (
                    <tr key={item.id}>
                      <td>
                        <div style={{ paddingLeft: indent }}>
                          <strong>
                            {prefix}
                            {formatMenuTitle(item.title_i18n, locale)}
                          </strong>{' '}
                          <small style={{ color: '#737373' }}>{item.title_i18n?.en ?? ''}</small>{' '}
                          {item.protected && <span className="l-badge orange">受保护</span>}
                        </div>
                      </td>
                      <td>
                        <span className={`l-badge ${bCls}`}>{item.menu_type}</span>
                      </td>
                      <td className="mono">{item.menu_code}</td>
                      <td className="mono" style={{ color: '#1e40af' }}>
                        {item.perm_code}
                      </td>
                      <td className="mono" style={{ color: '#525252' }}>
                        {item.route_path || '—'}
                      </td>
                      <td className="num" style={{ textAlign: 'right' }}>
                        {item.sort_order}
                      </td>
                      <td>
                        {item.is_enabled ? <span className="l-badge green">已启用</span> : <span className="l-badge gray">已停用</span>}
                      </td>
                      <td className="is-sticky-act">
                        {canWriteMenu && (
                          <button
                            type="button"
                            className={`luka-btn sm ${item.is_enabled ? 'danger-ghost' : 'primary'}`}
                            disabled={item.protected}
                            title={item.protected ? '受保护核心节点禁止停用' : undefined}
                            onClick={() => void handleToggleMenu(item)}
                          >
                            {item.is_enabled ? '停用' : '启用'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Create / Edit Operator */}
      {opModal && (
        <div className="luka-dialog-backdrop" role="dialog" aria-modal="true">
          <div className="luka-dialog" style={{ maxWidth: 600, width: '96%' }}>
            <div className="luka-modal-head">
              <h3>{opModal.mode === 'create' ? '新建管理员账号' : `编辑管理员 · ${opModal.target?.username}`}</h3>
              <button type="button" className="luka-icon-btn" onClick={() => setOpModal(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              <div className="luka-form-grid luka-form-grid-2">
                <div className="luka-field">
                  <label>
                    <span className="luka-req">*</span>登录用户名
                  </label>
                  <input
                    type="text"
                    className="luka-input mono"
                    value={fUsername}
                    disabled={opModal.mode === 'edit'}
                    placeholder="如 th_ops_nina"
                    onChange={(e) => setFUsername(e.target.value)}
                  />
                </div>
                <div className="luka-field">
                  <label>
                    <span className="luka-req">*</span>展示名称
                  </label>
                  <input
                    type="text"
                    className="luka-input"
                    value={fDisplayName}
                    placeholder="如 Nina (泰国运营)"
                    onChange={(e) => setFDisplayName(e.target.value)}
                  />
                </div>
              </div>

              {opModal.mode === 'create' && (
                <>
                  <div className="luka-field" style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <label style={{ margin: 0 }}>
                        <span className="luka-req">*</span>初始密码（强密码校验）
                      </label>
                      <button
                        type="button"
                        className="luka-btn sm"
                        onClick={() => {
                          const p = generateStrongPassword();
                          setFPassword(p);
                          setFPassword2(p);
                          notify('ok', '已生成符合策略的强密码并填入确认框');
                        }}
                      >
                        生成合规强密码
                      </button>
                    </div>
                    <input
                      type="text"
                      className="luka-input mono"
                      value={fPassword}
                      placeholder="至少 10 位，含大小写字母、数字与常规符号"
                      autoComplete="new-password"
                      onChange={(e) => setFPassword(e.target.value)}
                    />
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: '4px 10px',
                        marginTop: 6,
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: '1px solid #e5e5e5',
                        background: '#fafafa',
                        fontSize: 11.5,
                      }}
                    >
                      {createPwdEval.rules.map((r) => (
                        <span
                          key={r.key}
                          style={{
                            color: !fPassword ? '#737373' : r.ok ? '#166534' : '#b91c1c',
                            fontWeight: fPassword ? 600 : 400,
                          }}
                        >
                          {!fPassword ? '○' : r.ok ? '✓' : '✕'} {r.label}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="luka-field" style={{ marginTop: 10 }}>
                    <label>
                      <span className="luka-req">*</span>确认初始密码
                    </label>
                    <input
                      type="password"
                      className="luka-input mono"
                      value={fPassword2}
                      placeholder="再次输入初始密码"
                      autoComplete="new-password"
                      onChange={(e) => setFPassword2(e.target.value)}
                    />
                  </div>
                </>
              )}

              <div className="luka-tonal-well" style={{ marginTop: 12 }}>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={fIsSuper}
                    disabled={!operator.is_super_admin || (opModal.mode === 'edit' && opModal.target?.id === operator.id)}
                    onChange={(e) => setFIsSuper(e.target.checked)}
                  />
                  <span>
                    <strong>超级管理员（is_super_admin）</strong>
                    <br />
                    <small style={{ color: '#525252' }}>
                      勾选后将放行所有国家站点与全部功能权限。若设立单国负责人，请保持不勾选并分配角色与指定站点。
                    </small>
                  </span>
                </label>
              </div>

              <div className="luka-field" style={{ marginTop: 12 }}>
                <label>分配角色（多选）</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {roles
                    // P1-1 防线：内置 SUPER_ADMIN 角色仅超管可见可选（服务端双护栏兜底）
                    .filter((r) => r.is_enabled && (operator.is_super_admin || r.role_code !== 'SUPER_ADMIN'))
                    .map((r) => {
                      const checked = fRoleCodes.includes(r.role_code);
                      return (
                        <label
                          key={r.role_code}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '5px 10px',
                            borderRadius: 8,
                            border: '1px solid #d4d4d4',
                            background: checked ? '#eff6ff' : '#fff',
                            fontSize: 12.5,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFRoleCodes((prev) =>
                                prev.includes(r.role_code) ? prev.filter((x) => x !== r.role_code) : [...prev, r.role_code],
                              )
                            }
                          />
                          <span>
                            {r.role_name} <small className="mono">({r.role_code})</small>
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>

              {!fIsSuper && (
                <div className="luka-field" style={{ marginTop: 12 }}>
                  <label>授权站点白名单（数据权限）</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {sites.map((s) => {
                      const checked = fAllowedSites.includes(s.site_code);
                      return (
                        <label
                          key={s.site_code}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '5px 10px',
                            borderRadius: 8,
                            border: '1px solid #d4d4d4',
                            background: checked ? '#eff6ff' : '#fff',
                            fontSize: 12.5,
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFAllowedSites((prev) =>
                                prev.includes(s.site_code) ? prev.filter((x) => x !== s.site_code) : [...prev, s.site_code],
                              )
                            }
                          />
                          <span>
                            {s.site_code} · {s.currency}
                          </span>
                        </label>
                      );
                    })}
                    {operator.is_super_admin && (
                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '5px 10px',
                          borderRadius: 8,
                          border: '1px solid #d4d4d4',
                          background: fAllowedSites.includes('*') ? '#eff6ff' : '#fff',
                          fontSize: 12.5,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={fAllowedSites.includes('*')}
                          onChange={() =>
                            setFAllowedSites((prev) => (prev.includes('*') ? prev.filter((x) => x !== '*') : ['*']))
                          }
                        />
                        <span>* · 全部站点通配</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              <div className="luka-field" style={{ marginTop: 12, maxWidth: 200 }}>
                <label>默认界面语言</label>
                <select className="luka-select" value={fLocale} onChange={(e) => setFLocale(e.target.value)}>
                  <option value="zh-Hans">简体中文</option>
                  <option value="zh-Hant">繁體中文</option>
                  <option value="en">English</option>
                </select>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setOpModal(null)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" disabled={saving} onClick={() => void handleSaveOperator()}>
                {saving ? '提交中...' : opModal.mode === 'create' ? '创建管理员' : '保存变更'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Reset Password (Super Admin only) */}
      {resetTarget && (
        <div className="luka-dialog-backdrop" role="dialog" aria-modal="true">
          <div className="luka-dialog" style={{ maxWidth: 520, width: '96%' }}>
            <div className="luka-modal-head">
              <h3>重置密码（超管专用）· {resetTarget.username}</h3>
              <button type="button" className="luka-icon-btn" onClick={() => setResetTarget(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              <div className="luka-alert warn" style={{ marginBottom: 12 }}>
                重置成功后将<strong>立即吊销「{resetTarget.display_name}」全部活跃会话</strong>
                ，该账号必须用新密码重新登录。审计日志零明文记录。
              </div>
              <div className="luka-field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label style={{ margin: 0 }}>
                    <span className="luka-req">*</span>新密码（强密码校验）
                  </label>
                  <button
                    type="button"
                    className="luka-btn sm"
                    onClick={() => {
                      const p = generateStrongPassword();
                      setRstPwd(p);
                      setRstPwd2(p);
                      notify('ok', '已生成合规新密码并填入确认框');
                    }}
                  >
                    生成合规强密码
                  </button>
                </div>
                <input
                  type="text"
                  className="luka-input mono"
                  value={rstPwd}
                  placeholder="至少 10 位，含大小写字母、数字与常规符号"
                  autoComplete="new-password"
                  onChange={(e) => setRstPwd(e.target.value)}
                />
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: '4px 10px',
                    marginTop: 6,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: '1px solid #e5e5e5',
                    background: '#fafafa',
                    fontSize: 11.5,
                  }}
                >
                  {resetPwdEval.rules.map((r) => (
                    <span
                      key={r.key}
                      style={{
                        color: !rstPwd ? '#737373' : r.ok ? '#166534' : '#b91c1c',
                        fontWeight: rstPwd ? 600 : 400,
                      }}
                    >
                      {!rstPwd ? '○' : r.ok ? '✓' : '✕'} {r.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="luka-field" style={{ marginTop: 10 }}>
                <label>
                  <span className="luka-req">*</span>确认新密码
                </label>
                <input
                  type="password"
                  className="luka-input mono"
                  value={rstPwd2}
                  placeholder="再次输入新密码"
                  autoComplete="new-password"
                  onChange={(e) => setRstPwd2(e.target.value)}
                />
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setResetTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className="luka-btn danger"
                disabled={saving}
                onClick={() => void handleConfirmResetPassword()}
              >
                {saving ? '提交中...' : '确认重置并踢出会话'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create / Edit Role */}
      {roleModal && (
        <div className="luka-dialog-backdrop" role="dialog" aria-modal="true">
          <div className="luka-dialog" style={{ maxWidth: 480, width: '96%' }}>
            <div className="luka-modal-head">
              <h3>{roleModal.mode === 'create' ? '新建自定义角色' : `编辑角色 · ${roleModal.target?.role_code}`}</h3>
              <button type="button" className="luka-icon-btn" onClick={() => setRoleModal(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              <div className="luka-field">
                <label>
                  <span className="luka-req">*</span>角色编码（大写字母/数字/下划线）
                </label>
                <input
                  type="text"
                  className="luka-input mono"
                  value={rCode}
                  disabled={roleModal.mode === 'edit'}
                  placeholder="如 TH_COUNTRY_LEAD"
                  onChange={(e) => setRCode(e.target.value.toUpperCase())}
                />
              </div>
              <div className="luka-field" style={{ marginTop: 10 }}>
                <label>
                  <span className="luka-req">*</span>角色名称
                </label>
                <input
                  type="text"
                  className="luka-input"
                  value={rName}
                  placeholder="如 泰国国家负责人"
                  onChange={(e) => setRName(e.target.value)}
                />
              </div>
              <div className="luka-field" style={{ marginTop: 10 }}>
                <label>职责说明</label>
                <input
                  type="text"
                  className="luka-input"
                  value={rDesc}
                  placeholder="简述该角色负责的业务范围"
                  onChange={(e) => setRDesc(e.target.value)}
                />
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setRoleModal(null)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" disabled={saving} onClick={() => void handleSaveRole()}>
                {saving ? '保存中...' : '保存角色'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Assign Role Menus */}
      {permRole && (
        <div className="luka-dialog-backdrop" role="dialog" aria-modal="true">
          <div className="luka-dialog" style={{ maxWidth: 720, width: '96%' }}>
            <div className="luka-modal-head">
              <h3>
                {permRole.builtin ? '查看内置角色权限' : '分配菜单与权限点'} · {permRole.role_name} ({permRole.role_code})
              </h3>
              <button type="button" className="luka-icon-btn" onClick={closePermModal}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              {permRole.builtin && (
                <div className="luka-alert info" style={{ marginBottom: 10 }}>
                  内置 <strong>SUPER_ADMIN</strong> 角色默认拥有全部权限且不可修改，防止系统失去最高管理入口。
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <input
                  type="search"
                  className="luka-input"
                  style={{ flex: 1 }}
                  placeholder="前端过滤：标题 / 权限码 / 节点编码..."
                  value={permKeyword}
                  onChange={(e) => setPermKeyword(e.target.value)}
                />
                <button type="button" className="luka-btn sm" onClick={() => setPermCollapsed({})}>
                  全部展开
                </button>
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => {
                    const next: Record<string, boolean> = {};
                    permCollapsible.forEach((id) => {
                      next[id] = true;
                    });
                    setPermCollapsed(next);
                  }}
                >
                  全部收起
                </button>
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>
                已选 <strong>{permSelectedIds.length}</strong> 项 · 共 {menus.length} 个节点
                {permSearching && (
                  <>
                    {' '}
                    · 命中 <strong>{permFiltered.length}</strong> 个
                  </>
                )}
              </div>
              <div
                style={{
                  maxHeight: 380,
                  overflowY: 'auto',
                  border: '1px solid #e5e5e5',
                  borderRadius: 8,
                  padding: '10px 12px',
                  background: '#fafafa',
                  display: 'grid',
                  gap: 6,
                  alignContent: 'start',
                }}
              >
                {permSearching
                  ? permFiltered.map((m) => renderMenuRow(m, 0))
                  : (permChildrenMap.get('0') ?? []).map((m) => renderMenuRow(m, 0))}
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={closePermModal}>
                {permRole.builtin ? '关闭' : '取消'}
              </button>
              {!permRole.builtin && canWriteRole && (
                <button
                  type="button"
                  className="luka-btn primary"
                  disabled={saving}
                  onClick={() => void handleSaveRoleMenus()}
                >
                  {saving ? '保存中...' : '确认保存授权'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

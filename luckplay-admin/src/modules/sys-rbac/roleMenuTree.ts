import type { MenuAdminItemDTO } from './sysRbacApi';

/**
 * 角色授权树的纯逻辑助手（与 SysRbacPage 授权弹窗配套，供轻量边界单测）：
 * 按真实 parent_id 构建层级树，支持关键字过滤与可折叠父节点收集。
 */

/** 按 parent_id 归组子节点并按 sort_order 稳定排序（同序时按 id 兜底，保证渲染确定性）。 */
export function groupMenuChildren(menus: MenuAdminItemDTO[]): Map<string, MenuAdminItemDTO[]> {
  const map = new Map<string, MenuAdminItemDTO[]>();
  for (const m of menus) {
    const pid = m.parent_id || '0';
    const arr = map.get(pid);
    if (arr) arr.push(m);
    else map.set(pid, [m]);
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
  }
  return map;
}

/**
 * 关键字过滤：命中当前语言标题 / 权限码 / 节点编码（均不区分大小写）；
 * keyword 为空白时返回全量，保证调用方无需特判。
 */
export function filterMenusByKeyword(menus: MenuAdminItemDTO[], keyword: string): MenuAdminItemDTO[] {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return menus;
  // 过滤跨全部语言标题（zh-Hans/zh-Hant/en 任一命中即可），与当前显示语言无关
  return menus.filter((m) => {
    const titles = Object.values(m.title_i18n ?? {})
      .map((t) => (t ?? '').toLowerCase())
      .join('\n');
    return (
      titles.includes(kw) ||
      m.perm_code.toLowerCase().includes(kw) ||
      m.menu_code.toLowerCase().includes(kw)
    );
  });
}

/** 收集可折叠的父节点 id（DIR/MENU 且实际拥有子节点）；ACTION 永不可折叠。 */
export function collectCollapsibleParentIds(menus: MenuAdminItemDTO[]): Set<string> {
  const parentIds = new Set<string>();
  for (const m of menus) {
    if (m.parent_id) parentIds.add(m.parent_id);
  }
  const collapsible = new Set<string>();
  for (const m of menus) {
    if ((m.menu_type === 'DIR' || m.menu_type === 'MENU') && parentIds.has(m.id)) {
      collapsible.add(m.id);
    }
  }
  return collapsible;
}

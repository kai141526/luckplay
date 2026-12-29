import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectCollapsibleParentIds,
  filterMenusByKeyword,
  groupMenuChildren,
} from '../src/modules/sys-rbac/roleMenuTree';
import type { MenuAdminItemDTO } from '../src/modules/sys-rbac/sysRbacApi';

function menu(partial: Partial<MenuAdminItemDTO> & { id: string }): MenuAdminItemDTO {
  return {
    parent_id: '0',
    menu_code: `code_${partial.id}`,
    perm_code: `perm:${partial.id}`,
    menu_type: 'ACTION',
    title_i18n: { 'zh-Hans': `节点${partial.id}` },
    route_path: '',
    sort_order: 0,
    is_enabled: true,
    protected: false,
    ...partial,
  };
}

test('授权树分组：按 parent_id 归组并按 sort_order 稳定排序', () => {
  const menus = [
    menu({ id: 'b', parent_id: 'root', sort_order: 2 }),
    menu({ id: 'a', parent_id: 'root', sort_order: 1 }),
    menu({ id: 'root', menu_type: 'DIR', sort_order: 1 }),
    menu({ id: 'c', parent_id: 'root', sort_order: 1 }), // 与 a 同序，按 id 兜底
  ];
  const map = groupMenuChildren(menus);
  assert.deepEqual(
    (map.get('0') ?? []).map((m) => m.id),
    ['root'],
  );
  assert.deepEqual(
    (map.get('root') ?? []).map((m) => m.id),
    ['a', 'c', 'b'],
  );
});

test('授权树过滤：标题(多语言)/权限码/节点编码不区分大小写，空白关键词返回全量', () => {
  const menus = [
    menu({ id: '1', perm_code: 'approval:cosign:write', title_i18n: { 'zh-Hans': '发起/复核双签' } }),
    menu({ id: '2', menu_code: 'Pack_Studio_Page', title_i18n: { 'zh-Hans': 'Pack Studio 组包' } }),
    menu({ id: '3', title_i18n: { en: 'Co-Sign Approvals' } }),
  ];
  assert.equal(filterMenusByKeyword(menus, '').length, 3);
  assert.deepEqual(
    filterMenusByKeyword(menus, 'COSIGN').map((m) => m.id),
    ['1'],
  );
  assert.deepEqual(
    filterMenusByKeyword(menus, 'pack_studio').map((m) => m.id),
    ['2'],
  );
  assert.deepEqual(
    filterMenusByKeyword(menus, '双签').map((m) => m.id),
    ['1'],
  );
  // 当前语言缺标题时回退 zh-Hans
  assert.deepEqual(
    filterMenusByKeyword(menus, 'co-sign').map((m) => m.id),
    ['3'],
  );
});

test('授权树折叠集合：仅 DIR/MENU 且有子节点可折叠，ACTION 永不可折叠', () => {
  const menus = [
    menu({ id: 'dir1', menu_type: 'DIR' }),
    menu({ id: 'menu1', parent_id: 'dir1', menu_type: 'MENU' }),
    menu({ id: 'act1', parent_id: 'menu1', menu_type: 'ACTION' }),
    menu({ id: 'act2', parent_id: 'dir1', menu_type: 'ACTION' }),
    menu({ id: 'lonely-menu', menu_type: 'MENU' }), // 无子节点不可折叠
    menu({ id: 'act3', menu_type: 'ACTION' }), // 无子节点不可折叠
  ];
  const collapsible = collectCollapsibleParentIds(menus);
  assert.deepEqual([...collapsible].sort(), ['dir1', 'menu1']);
});

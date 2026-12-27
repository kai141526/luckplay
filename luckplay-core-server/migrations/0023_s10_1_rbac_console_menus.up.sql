-- 0023_s10_1_rbac_console_menus.up.sql
-- S10.1 管理员、角色、菜单与授权站点管理页：补充「系统与权限管理」目录、菜单与权限点种子，并绑定 SUPER_ADMIN(1001)
-- 零新建表、零 ALTER TABLE：完全复用 0001 既有 sys_menus / sys_role_menus

INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2111, 0,    'sys_rbac_dir',      'sys:operator:read',  'DIR',    JSON_OBJECT('zh-Hans','系统与权限管理','zh-Hant','系統與權限管理','en','System & RBAC'), '/sys', 90, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2112, 2111, 'sys_rbac_page',     'sys:operator:read',  'MENU',   JSON_OBJECT('zh-Hans','管理员与权限管理','zh-Hant','管理員與權限管理','en','Operators, Roles & Menus'), '/sys/rbac', 91, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2113, 2112, 'sys_op_write',      'sys:operator:write', 'ACTION', JSON_OBJECT('zh-Hans','新建/编辑/停用管理员','zh-Hant','新建/編輯/停用管理員','en','Manage Operators'), '', 92, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2114, 2112, 'sys_op_reset_pwd',  'sys:operator:reset_pwd', 'ACTION', JSON_OBJECT('zh-Hans','超管重置他人密码','zh-Hant','超管重置他人密碼','en','Reset Operator Password'), '', 93, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2115, 2112, 'sys_role_read',     'sys:role:read',      'ACTION', JSON_OBJECT('zh-Hans','查询角色列表','zh-Hant','查詢角色列表','en','List Roles'), '', 94, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2116, 2112, 'sys_role_write',    'sys:role:write',     'ACTION', JSON_OBJECT('zh-Hans','编辑角色与分配菜单','zh-Hant','編輯角色與分配菜單','en','Manage Roles & Menus'), '', 95, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2117, 2112, 'sys_menu_read',     'sys:menu:read',      'ACTION', JSON_OBJECT('zh-Hans','查询菜单与权限点字典','zh-Hant','查詢菜單與權限點字典','en','List Menu Dict'), '', 96, 1, 'sys:migration_0023', 'sys:migration_0023'),
    (2118, 2112, 'sys_menu_write',    'sys:menu:write',     'ACTION', JSON_OBJECT('zh-Hans','维护菜单与权限点字典','zh-Hant','維護菜單與權限點字典','en','Manage Menu Dict'), '', 97, 1, 'sys:migration_0023', 'sys:migration_0023');

-- SUPER_ADMIN(1001) 为内置全量权限角色，绑定本组全部节点（含读写权限点，防锁死保护由代码 isProtectedMenuCode 兜底）
INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2111, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2112, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2113, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2114, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2115, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2116, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2117, 'sys:migration_0023', 'sys:migration_0023'),
    (1001, 2118, 'sys:migration_0023', 'sys:migration_0023');

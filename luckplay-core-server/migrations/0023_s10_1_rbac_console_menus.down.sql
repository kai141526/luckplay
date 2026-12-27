-- 0023_s10_1_rbac_console_menus.down.sql

DELETE FROM sys_role_menus WHERE menu_id IN (2111, 2112, 2113, 2114, 2115, 2116, 2117, 2118);
DELETE FROM sys_menus WHERE id IN (2111, 2112, 2113, 2114, 2115, 2116, 2117, 2118);

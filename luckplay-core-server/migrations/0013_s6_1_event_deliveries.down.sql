-- 0013_s6_1_event_deliveries.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2051, 2052, 2053);
DELETE FROM sys_menus WHERE id IN (2053, 2052, 2051);
DROP TABLE IF EXISTS br_event_deliveries;

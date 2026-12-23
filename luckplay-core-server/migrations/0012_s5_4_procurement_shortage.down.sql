-- 0012_s5_4_procurement_shortage.down.sql
DELETE FROM sys_role_menus WHERE menu_id BETWEEN 2043 AND 2046;
DELETE FROM sys_menus WHERE id BETWEEN 2043 AND 2046;

DROP TABLE IF EXISTS br_compensation_payables;
DROP TABLE IF EXISTS br_procurement_tasks;

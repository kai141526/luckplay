-- 0010_s5_1_shipping_zones_addr.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2041, 2042);
DELETE FROM sys_menus WHERE id IN (2041, 2042);

DROP TABLE IF EXISTS bd_user_addresses;
DROP TABLE IF EXISTS cnf_shipping_zones;

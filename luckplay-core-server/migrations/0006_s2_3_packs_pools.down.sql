-- 0006_s2_3_packs_pools.down.sql
DELETE FROM sys_role_menus WHERE (role_id = 1003 AND menu_id = 2011) OR menu_id IN (2021, 2022, 2023, 2024);
DELETE FROM sys_menus WHERE id IN (2021, 2022, 2023, 2024);

DROP TABLE IF EXISTS bd_pool_version_items;
DROP TABLE IF EXISTS bd_pool_versions;
DROP TABLE IF EXISTS bd_pack_site_listings;
DROP TABLE IF EXISTS bd_packs;

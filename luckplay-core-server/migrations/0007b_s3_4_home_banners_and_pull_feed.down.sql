-- 0007b_s3_4_home_banners_and_pull_feed.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2025, 2026, 2027);
DELETE FROM sys_menus WHERE id IN (2025, 2026, 2027);
DROP TABLE IF EXISTS mkt_cms_banners;
DROP TABLE IF EXISTS br_public_pull_feed;

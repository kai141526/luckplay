-- 0014_s6_3_reporting_wide.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2054, 2055);
DELETE FROM sys_menus WHERE id IN (2055, 2054);
DROP TABLE IF EXISTS rpt_applied_events;
DROP TABLE IF EXISTS rpt_pack_stats_hourly;
DROP TABLE IF EXISTS rpt_site_stats_hourly;

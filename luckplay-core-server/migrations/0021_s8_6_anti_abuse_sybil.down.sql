-- 0021_s8_6_anti_abuse_sybil.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2105, 2106, 2107, 2108);
DELETE FROM sys_menus WHERE id IN (2105, 2106, 2107, 2108);
DELETE FROM sys_notification_templates WHERE id = 84010;
DELETE FROM sys_job_runs WHERE job_code = 'risk_sybil_cluster_scan';
DELETE FROM sys_job_schedules WHERE id = 83012;

DROP TABLE IF EXISTS br_risk_signal_events;
DROP TABLE IF EXISTS br_user_device_fingerprints;
DROP TABLE IF EXISTS bd_user_risk_profiles;

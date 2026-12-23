-- 0019_s8_4_admin_notifications.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2091, 2092, 2093, 2094);
DELETE FROM sys_menus WHERE id IN (2091, 2092, 2093, 2094);

DROP TABLE IF EXISTS sys_notification_dispatches;
DROP TABLE IF EXISTS sys_notification_reads;
DROP TABLE IF EXISTS sys_notification_channels;
DROP TABLE IF EXISTS sys_notification_templates;

ALTER TABLE sys_risk_alerts
    DROP FOREIGN KEY fk_sys_alerts_acked_by,
    DROP KEY idx_sys_alerts_sev_status,
    DROP KEY idx_sys_alerts_dedup,
    DROP COLUMN resolve_note,
    DROP COLUMN acked_at,
    DROP COLUMN acked_by,
    DROP COLUMN dedup_key,
    DROP COLUMN target_params_json,
    DROP COLUMN target_view,
    DROP COLUMN body_snapshot,
    DROP COLUMN title_snapshot,
    DROP COLUMN template_code;

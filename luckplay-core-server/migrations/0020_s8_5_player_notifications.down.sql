-- 0020_s8_5_player_notifications.down.sql
DELETE FROM sys_role_menus WHERE menu_id BETWEEN 2101 AND 2104;
DELETE FROM sys_menus WHERE id BETWEEN 2101 AND 2104;

DROP TABLE IF EXISTS mkt_cms_popup_dismissals;
DROP TABLE IF EXISTS mkt_cms_popup_targets;
DROP TABLE IF EXISTS br_user_notifications;
DROP TABLE IF EXISTS mkt_player_message_batches;
DROP TABLE IF EXISTS mkt_cms_popups;

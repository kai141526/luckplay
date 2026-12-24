-- 0022_s4_3_payment_anomaly_resolutions.down.sql

DELETE FROM sys_role_menus WHERE menu_id IN (2109, 2110);
DELETE FROM sys_menus WHERE id IN (2109, 2110);
DROP TABLE IF EXISTS br_payment_anomaly_resolutions;

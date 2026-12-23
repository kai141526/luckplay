-- 0009_s4_2_cashout_orders.down.sql
DELETE FROM sys_role_menus WHERE menu_id BETWEEN 2028 AND 2033;
DELETE FROM sys_menus WHERE id BETWEEN 2028 AND 2033;

DROP TABLE IF EXISTS br_payout_velocity_events;
DROP TABLE IF EXISTS br_payout_velocity_locks;
DROP TABLE IF EXISTS br_payout_attempts;
DROP TABLE IF EXISTS br_payout_legs;
DROP TABLE IF EXISTS br_buyback_order_items;
DROP TABLE IF EXISTS br_buyback_orders;

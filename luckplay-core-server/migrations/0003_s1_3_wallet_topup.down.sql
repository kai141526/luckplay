-- 0003_s1_3_wallet_topup.down.sql
-- 回滚 S1.3 钱包、水位线、支付尝试单、偿付储备、托管预算与 Outbox 表

DELETE FROM sys_role_menus WHERE menu_id = 2010;
DELETE FROM sys_menus WHERE id = 2010;

DROP TABLE IF EXISTS br_outbox_events;
DROP TABLE IF EXISTS br_treasury_escrow_reservations;
DROP TABLE IF EXISTS br_treasury_escrow_pools;
DROP TABLE IF EXISTS br_rail_cover_buckets;
DROP TABLE IF EXISTS br_treasury_solvency;
DROP TABLE IF EXISTS br_payment_attempts;
DROP TABLE IF EXISTS br_user_rail_net_deposit_events;
DROP TABLE IF EXISTS br_user_rail_net_deposits;
DROP TABLE IF EXISTS br_wallet_lot_entries;
DROP TABLE IF EXISTS br_wallet_accounts;

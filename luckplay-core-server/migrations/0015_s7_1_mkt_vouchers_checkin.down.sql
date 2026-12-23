-- 0015_s7_1_mkt_vouchers_checkin.down.sql
DELETE FROM sys_role_menus WHERE menu_id IN (2061, 2062, 2063, 2064, 2065, 2066, 2067, 2068, 2069);
DELETE FROM sys_menus WHERE id IN (2069, 2068, 2067, 2066, 2065, 2064, 2063, 2062, 2061);
DROP TABLE IF EXISTS mkt_admin_grants;
DROP TABLE IF EXISTS mkt_redeem_code_claims;
DROP TABLE IF EXISTS mkt_redeem_codes;
DROP TABLE IF EXISTS mkt_weekly_login_claims;
DROP TABLE IF EXISTS mkt_weekly_login_weeks;
DROP TABLE IF EXISTS mkt_campaigns;
DROP TABLE IF EXISTS mkt_reward_grants;
DROP TABLE IF EXISTS mkt_user_vouchers;
DROP TABLE IF EXISTS mkt_voucher_templates;

-- 0016_s7_2_s7_3_referral_faq_profile.down.sql
-- 按外键逆序安全回滚 S7.2 + S7.3 全部 7 张新表与 RBAC 菜单种子 2071~2075

DELETE FROM sys_role_menus WHERE menu_id BETWEEN 2071 AND 2075;
DELETE FROM sys_menus WHERE id BETWEEN 2071 AND 2075;

DROP TABLE IF EXISTS bd_user_profiles;
DROP TABLE IF EXISTS mkt_cms_faqs;
DROP TABLE IF EXISTS mkt_referral_accruals;
DROP TABLE IF EXISTS mkt_referral_monthly_quotas;
DROP TABLE IF EXISTS mkt_referral_bindings;
DROP TABLE IF EXISTS mkt_referral_codes;
DROP TABLE IF EXISTS mkt_referral_configs;

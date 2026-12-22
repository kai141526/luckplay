-- 0001_s1_1_sys_and_cnf.down.sql
-- 按外键依赖严格逆序回滚 0001 迁移全部 15 张表，保证 up -> down -> up 往返无残渣

DROP TABLE IF EXISTS cnf_fx_rate_versions;
DROP TABLE IF EXISTS cnf_site_policies;
DROP TABLE IF EXISTS cnf_sites;
DROP TABLE IF EXISTS sys_audit_logs;
DROP TABLE IF EXISTS sys_risk_alerts;
DROP TABLE IF EXISTS sys_kill_switches;
DROP TABLE IF EXISTS sys_maker_checker_approvals;
DROP TABLE IF EXISTS sys_webauthn_challenges;
DROP TABLE IF EXISTS sys_webauthn_credentials;
DROP TABLE IF EXISTS sys_role_menus;
DROP TABLE IF EXISTS sys_operator_roles;
DROP TABLE IF EXISTS sys_menus;
DROP TABLE IF EXISTS sys_roles;
DROP TABLE IF EXISTS sys_operator_sessions;
DROP TABLE IF EXISTS sys_operators;

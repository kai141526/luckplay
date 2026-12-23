-- 回滚 S8.1 + S8.3（按外键逆序清理菜单种子与 5 张新建表）
DELETE FROM sys_role_menus WHERE menu_id BETWEEN 2081 AND 2084;
DELETE FROM sys_menus WHERE id BETWEEN 2081 AND 2084;

DROP TABLE IF EXISTS sys_job_runs;
DROP TABLE IF EXISTS sys_job_schedules;
DROP TABLE IF EXISTS br_oracle_observations;
DROP TABLE IF EXISTS br_oracle_batches;
DROP TABLE IF EXISTS br_oracle_sku_mappings;

-- 0007_s3_1_draw_vault.down.sql
-- 按外键依赖逆序回滚 S3.1 表结构

DROP TABLE IF EXISTS br_vault_items;
DROP TABLE IF EXISTS br_pack_draw_orders;
DROP TABLE IF EXISTS bd_user_fairness_seeds;

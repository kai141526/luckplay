-- 0005_s2_2_warehouse_inv.down.sql
-- 回滚 S2.2 实体仓库、库位、库存五态总账、选源状态、先挂配额、实物明细表与仓管权限种子

DELETE FROM sys_role_menus WHERE menu_id IN (2016, 2017, 2018, 2019, 2020);
DELETE FROM sys_menus WHERE id IN (2016, 2017, 2018, 2019, 2020);

DROP TABLE IF EXISTS br_inv_stock_lots;
DROP TABLE IF EXISTS br_inv_futures_quota_ledger;
DROP TABLE IF EXISTS br_inv_supply_ledger;
DROP TABLE IF EXISTS br_inv_sku_supply_state;
DROP TABLE IF EXISTS bd_warehouse_bins;
DROP TABLE IF EXISTS cnf_site_warehouses;
DROP TABLE IF EXISTS bd_warehouses;

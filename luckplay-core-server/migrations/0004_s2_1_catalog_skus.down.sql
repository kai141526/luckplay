-- 0004_s2_1_catalog_skus.down.sql
-- 回滚 S2.1 通用媒体表、IP 字典表、统一商品 SKU 主表、SKU 站点核准价表与权限种子

DELETE FROM sys_role_menus WHERE menu_id IN (2011, 2012, 2013, 2014, 2015);
DELETE FROM sys_menus WHERE id IN (2011, 2012, 2013, 2014, 2015);

DROP TABLE IF EXISTS bd_sku_site_prices;
DROP TABLE IF EXISTS bd_skus;
DROP TABLE IF EXISTS cnf_catalog_ips;
DROP TABLE IF EXISTS bd_public_media;

-- 0005_s2_2_warehouse_inv.up.sql
-- S2.2: 实体仓库、站点仓库映射、库位、显式选源状态、五态库存守恒总账、先挂配额账本、实物证号明细表与仓管权限种子
-- 遵循 T0-1 锁序、T0-4 五态守恒 (H = U + P + R + G + T) 与证号唯一、蓝图 §1.4/§1.5/§1.6 规范

-- 1. 实体仓库主表
CREATE TABLE bd_warehouses (
    id             BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    warehouse_code VARCHAR(32)     NOT NULL COMMENT '仓库唯一业务编码(如TH-BKK-MAIN)',
    warehouse_name VARCHAR(128)    NOT NULL COMMENT '仓库名称',
    country_code   CHAR(2)         NOT NULL COMMENT '仓库所在国家编码(ISO-3166两位)',
    iana_timezone  VARCHAR(64)     NOT NULL COMMENT '仓库本地IANA时区(如Asia/Bangkok)',
    is_enabled     TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否启用：1启用 0停用',
    is_delete      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>，禁存明文PII)',
    update_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_bd_warehouses_code (warehouse_code),
    CONSTRAINT chk_bd_wh_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_bd_wh_is_del  CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='实体主仓基础配置表(库存绑定仓库而非国家)';

-- 2. 多国站点与实体仓库履约映射表
CREATE TABLE cnf_site_warehouses (
    site_code    VARCHAR(16)     NOT NULL COMMENT '关联站点编码(cnf_sites.site_code)',
    warehouse_id BIGINT UNSIGNED NOT NULL COMMENT '关联仓库主键ID(bd_warehouses.id)',
    is_default   TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否为该站点默认履约主仓：1是 0否',
    priority     INT             NOT NULL DEFAULT 100 COMMENT '履约优先级(越小越优先)',
    is_enabled   TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '映射是否启用：1启用 0停用',
    is_delete    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (site_code, warehouse_id),
    KEY idx_cnf_site_wh_lookup (site_code, is_enabled, is_delete, priority ASC),
    CONSTRAINT chk_cnf_site_wh_def     CHECK (is_default IN (0, 1)),
    CONSTRAINT chk_cnf_site_wh_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_cnf_site_wh_is_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_cnf_site_wh_site FOREIGN KEY (site_code)    REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_cnf_site_wh_wh   FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多国站点与实体仓库履约映射表';

-- 3. 实体仓库库位管理表（停用库位编码永久不可复用；有货或在途禁止停用）
CREATE TABLE bd_warehouse_bins (
    id           BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    warehouse_id BIGINT UNSIGNED NOT NULL COMMENT '所属仓库主键ID(bd_warehouses.id)',
    bin_code     VARCHAR(32)     NOT NULL COMMENT '仓内永久唯一库位编码(如A-01-01，停用后严禁复用)',
    zone_label   VARCHAR(32)     NOT NULL DEFAULT 'MAIN' COMMENT '库区标签(如VAULT/SEALED/QUARANTINE)',
    description  VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '库位备注说明',
    is_enabled   TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否启用：1启用 0停用(有货或在途禁停用)',
    is_delete    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_wh_bin_code (warehouse_id, bin_code),
    KEY idx_wh_bin_list (warehouse_id, is_delete, is_enabled, bin_code),
    CONSTRAINT chk_wh_bin_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_wh_bin_is_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_wh_bin_wh FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='实体仓库库位管理表';

-- 4. 仓库 SKU 在售供给来源显式选源状态表（T0-1 锁序先于 br_inv_supply_ledger）
CREATE TABLE br_inv_sku_supply_state (
    warehouse_id          BIGINT UNSIGNED NOT NULL COMMENT '仓库主键ID(bd_warehouses.id)',
    sku_id                BIGINT UNSIGNED NOT NULL COMMENT '商品主键ID(bd_skus.id)',
    selected_source       ENUM('IN_VAULT','PREORDER_QUOTA') NULL COMMENT '显式选定的当前在售供给来源(NULL表示未选源，禁止入池)',
    active_quota_revision INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '当selected_source=PREORDER_QUOTA时生效的配额修订号',
    latest_quota_revision INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '该SKU在当前仓库已建账的最大先挂配额修订号',
    version               BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁与并发控制版本号',
    is_delete             TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by             VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by             VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (warehouse_id, sku_id),
    KEY idx_inv_supply_state_src (warehouse_id, selected_source, is_delete),
    CONSTRAINT chk_inv_state_quota_rev CHECK (
        ((selected_source IS NULL OR selected_source = 'IN_VAULT') AND active_quota_revision = 0)
        OR (selected_source = 'PREORDER_QUOTA' AND active_quota_revision > 0 AND active_quota_revision <= latest_quota_revision)
    ),
    CONSTRAINT chk_inv_state_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_inv_state_wh  FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id),
    CONSTRAINT fk_inv_state_sku FOREIGN KEY (sku_id)       REFERENCES bd_skus(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='仓库SKU在售供给来源显式选源状态表(未选源禁入池)';

-- 5. 现货五态库存守恒总账表（T0-4 强制 H = U + P + R + G + T）
CREATE TABLE br_inv_supply_ledger (
    warehouse_id               BIGINT UNSIGNED NOT NULL COMMENT '仓库主键ID(bd_warehouses.id)',
    sku_id                     BIGINT UNSIGNED NOT NULL COMMENT '商品主键ID(bd_skus.id)',
    physical_on_hand           BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '物理在库总件数H(必须严格等于U+P+R+G+T)',
    unallocated                BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '未划拨现货U(入库尚未划拨入池的现货)',
    pool_allocated_available   BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已划拨可抽现货P(<=5触发关联活跃池硬停)',
    order_pre_reserved         BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包事务预占中R',
    granted_shippable          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已授予玩家藏品可提货G',
    locked_in_transfer_or_ship BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '发货或移库锁定中T',
    version                    BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete                  TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by                  VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by                  VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                 DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                 DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (warehouse_id, sku_id),
    KEY idx_inv_ledger_avail (warehouse_id, pool_allocated_available, sku_id),
    CONSTRAINT chk_inv_ledger_conservation CHECK (
        physical_on_hand = unallocated + pool_allocated_available + order_pre_reserved + granted_shippable + locked_in_transfer_or_ship
    ),
    CONSTRAINT chk_inv_ledger_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_inv_ledger_wh  FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id),
    CONSTRAINT fk_inv_ledger_sku FOREIGN KEY (sku_id)       REFERENCES bd_skus(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='现货五态库存守恒总账表(T0-4硬约束H=U+P+R+G+T)';

-- 6. 先挂后采配额修订账本表（含原币单件采购预算上限与全局幂等键）
CREATE TABLE br_inv_futures_quota_ledger (
    warehouse_id     BIGINT UNSIGNED NOT NULL COMMENT '仓库主键ID(bd_warehouses.id)',
    sku_id           BIGINT UNSIGNED NOT NULL COMMENT '商品主键ID(bd_skus.id)',
    supply_revision  INT UNSIGNED    NOT NULL COMMENT '配额修订版本号(同仓同SKU从1递增)',
    intake_ref       VARCHAR(64)     NOT NULL COMMENT '配额建账批次号',
    idempotency_key  VARCHAR(128)    NOT NULL COMMENT '配额入账全局幂等键(防断线重放重复入账)',
    quota_total      BIGINT UNSIGNED NOT NULL COMMENT '本修订配额总件数',
    quota_reserved   BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包预占中配额件数',
    quota_granted    BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已授予玩家藏品待采购配额件数',
    quota_fulfilled  BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已采购签收核销件数',
    budget_currency  CHAR(3)         NOT NULL COMMENT '单件采购预算原币种(ISO-4217，如JPY/USD/THB)',
    max_budget_minor BIGINT UNSIGNED NOT NULL COMMENT '单件最高采购预算原币整数金额(最小货币单位)',
    budget_precision TINYINT UNSIGNED NOT NULL DEFAULT 2 COMMENT '预算原币小数精度(0~6)',
    status           ENUM('ACTIVE','CLOSED') NOT NULL DEFAULT 'ACTIVE' COMMENT '状态：ACTIVE有效 CLOSED已关闭',
    version          BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (warehouse_id, sku_id, supply_revision),
    UNIQUE KEY uq_inv_quota_idem (idempotency_key),
    UNIQUE KEY uq_inv_quota_intake_ref (warehouse_id, intake_ref),
    KEY idx_inv_quota_status (warehouse_id, sku_id, status, supply_revision DESC),
    CONSTRAINT chk_inv_quota_bounds CHECK (quota_total > 0 AND quota_reserved + quota_granted + quota_fulfilled <= quota_total),
    CONSTRAINT chk_inv_quota_budget CHECK (max_budget_minor > 0 AND budget_precision <= 6),
    CONSTRAINT chk_inv_quota_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_inv_quota_wh  FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id),
    CONSTRAINT fk_inv_quota_sku FOREIGN KEY (sku_id)       REFERENCES bd_skus(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='先挂后采配额修订账本表(含原币单件采购预算上限)';

-- 7. 现货实物明细与评级证号台账表（仅仓管侧可见，证号全局唯一防重且严禁泄至玩家端）
CREATE TABLE br_inv_stock_lots (
    id                      BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    warehouse_id            BIGINT UNSIGNED NOT NULL COMMENT '所属仓库主键ID(bd_warehouses.id)',
    sku_id                  BIGINT UNSIGNED NOT NULL COMMENT '关联商品主键ID(bd_skus.id)',
    bin_id                  BIGINT UNSIGNED NOT NULL COMMENT '当前存放库位主键ID(bd_warehouse_bins.id)',
    grade_entity            VARCHAR(16)     NULL COMMENT '评级机构(仅评级卡填写，与cert_number组合全局防重)',
    cert_number             VARCHAR(64)     NULL COMMENT '评级证书编号(受限仓管敏感字段，严禁进入玩家DTO与日志)',
    intake_ref              VARCHAR(64)     NOT NULL COMMENT '入库批次单号(如INT-TH-20261222-001)',
    idempotency_key         VARCHAR(128)    NOT NULL COMMENT '入库请求幂等键(与unit_seq联合防断线重放重复入账)',
    unit_seq                INT UNSIGNED    NOT NULL COMMENT '同批次内单件序号(从1开始)',
    allocated_to_pool_qty   INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '同批次同步划拨入池件数(用于幂等一致性校验与回执复现)',
    cost_currency           CHAR(3)         NOT NULL COMMENT '采购原币种(ISO-4217，如JPY/USD/THB)',
    unit_cost_minor         BIGINT UNSIGNED NOT NULL COMMENT '单件采购原币整数成本(最小货币单位)',
    cost_precision          TINYINT UNSIGNED NOT NULL DEFAULT 2 COMMENT '成本原币小数精度(0~6)',
    allocated_vault_item_id BIGINT UNSIGNED NULL COMMENT '当前绑定的玩家藏品记录ID(br_vault_items.id，未绑定为NULL)',
    status                  ENUM('IN_STOCK','PRE_RESERVED','GRANTED','LOCKED_SHIP','SHIPPED_OUT','WRITTEN_OFF') NOT NULL DEFAULT 'IN_STOCK' COMMENT '实物状态：IN_STOCK在库 PRE_RESERVED预占 GRANTED已授予 LOCKED_SHIP发货锁定 SHIPPED_OUT已出库 WRITTEN_OFF已核损',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_inv_lot_cert (grade_entity, cert_number),
    UNIQUE KEY uq_inv_lot_idem_seq (idempotency_key, unit_seq),
    UNIQUE KEY uq_inv_lot_intake_seq (warehouse_id, intake_ref, unit_seq),
    KEY idx_inv_lot_bin_status (bin_id, status, is_delete),
    KEY idx_inv_lot_wh_sku_status (warehouse_id, sku_id, status, is_delete, id DESC),
    CONSTRAINT chk_inv_lot_cert_pair CHECK ((grade_entity IS NULL AND cert_number IS NULL) OR (grade_entity IS NOT NULL AND cert_number IS NOT NULL AND cert_number <> '')),
    CONSTRAINT chk_inv_lot_cost      CHECK (unit_cost_minor > 0 AND cost_precision <= 6),
    CONSTRAINT chk_inv_lot_seq       CHECK (unit_seq >= 1),
    CONSTRAINT chk_inv_lot_is_del    CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_inv_lot_wh  FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id),
    CONSTRAINT fk_inv_lot_sku FOREIGN KEY (sku_id)       REFERENCES bd_skus(id),
    CONSTRAINT fk_inv_lot_bin FOREIGN KEY (bin_id)       REFERENCES bd_warehouse_bins(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='现货实物明细与评级证号台账表(仅仓管侧可见，证号全局防重)';

-- 8. 补充 S2.2 主仓、库位、入库与选源权限菜单种子（sys_menus 2016~2020）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2016, 2011, 'warehouse_wms_page',   'warehouse:bin:read',    'MENU',   JSON_OBJECT('zh-Hans','主仓与库位WMS','zh-Hant','主倉與庫位WMS','en','Warehouse & Bins'), '/catalog/warehouse', 65, 1, 'sys:migration_0005', 'sys:migration_0005'),
    (2017, 2016, 'warehouse_bin_edit',   'warehouse:bin:write',   'ACTION', JSON_OBJECT('zh-Hans','维护仓库与库位','zh-Hant','維護倉庫與庫位','en','Manage Warehouses & Bins'), '', 66, 1, 'sys:migration_0005', 'sys:migration_0005'),
    (2018, 2016, 'warehouse_intake_act', 'warehouse:intake:write','ACTION', JSON_OBJECT('zh-Hans','现货入库与配额建账','zh-Hant','現貨入庫與配額建帳','en','Record Spot & Quota Intake'), '', 67, 1, 'sys:migration_0005', 'sys:migration_0005'),
    (2019, 2016, 'warehouse_supply_act', 'warehouse:supply:write','ACTION', JSON_OBJECT('zh-Hans','划拨库存与显式选源','zh-Hant','劃撥庫存與顯式選源','en','Allocate Stock & Select Source'), '', 68, 1, 'sys:migration_0005', 'sys:migration_0005'),
    (2020, 2016, 'warehouse_lot_lookup', 'warehouse:lot:read',    'ACTION', JSON_OBJECT('zh-Hans','评级证号精确反查','zh-Hant','評級證號精確反查','en','Lookup Lot by Cert'), '', 69, 1, 'sys:migration_0005', 'sys:migration_0005');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2016, 'sys:migration_0005', 'sys:migration_0005'),
    (1001, 2017, 'sys:migration_0005', 'sys:migration_0005'),
    (1001, 2018, 'sys:migration_0005', 'sys:migration_0005'),
    (1001, 2019, 'sys:migration_0005', 'sys:migration_0005'),
    (1001, 2020, 'sys:migration_0005', 'sys:migration_0005'),
    (1002, 2016, 'sys:migration_0005', 'sys:migration_0005'),
    (1002, 2017, 'sys:migration_0005', 'sys:migration_0005'),
    (1002, 2018, 'sys:migration_0005', 'sys:migration_0005'),
    (1002, 2019, 'sys:migration_0005', 'sys:migration_0005'),
    (1002, 2020, 'sys:migration_0005', 'sys:migration_0005'),
    (1004, 2016, 'sys:migration_0005', 'sys:migration_0005'),
    (1004, 2017, 'sys:migration_0005', 'sys:migration_0005'),
    (1004, 2018, 'sys:migration_0005', 'sys:migration_0005'),
    (1004, 2019, 'sys:migration_0005', 'sys:migration_0005'),
    (1004, 2020, 'sys:migration_0005', 'sys:migration_0005'),
    (1005, 2016, 'sys:migration_0005', 'sys:migration_0005');

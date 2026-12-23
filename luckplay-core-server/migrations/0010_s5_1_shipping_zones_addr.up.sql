-- 0010_s5_1_shipping_zones_addr.up.sql
-- S5.1: 多国邮编区间扁平运区费率配置表、零 PII 加密玩家地址簿与运区管理权限种子
-- 严格遵守 T0-1 锁序、T0-6 零明文 PII 与未配置即关闭原则，表与字段全量中文 COMMENT

CREATE TABLE cnf_shipping_zones (
    id                      BIGINT UNSIGNED  NOT NULL COMMENT '雪花主键ID(遵循T0-1第2层按id ASC加锁)',
    site_code               VARCHAR(16)      NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    warehouse_id            BIGINT UNSIGNED  NOT NULL COMMENT '关联主仓主键ID(关联bd_warehouses.id)',
    zone_code               VARCHAR(32)      NOT NULL COMMENT '运区唯一编码(同站主仓启用行唯一，如TH_BKK/TH_REGIONAL/TH_REMOTE)',
    zone_name               VARCHAR(96)      NOT NULL COMMENT '运区默认显示名称',
    zone_name_i18n          JSON             NOT NULL COMMENT '运区四语显示名称JSON(en/th/zh-Hans/zh-Hant)',
    postal_start            VARCHAR(16)      NOT NULL COMMENT '起始邮编(字符串保留前导零，闭区间左端)',
    postal_end              VARCHAR(16)      NOT NULL COMMENT '结束邮编(字符串保留前导零，闭区间右端，约束postal_start<=postal_end)',
    box_slot_capacity       TINYINT UNSIGNED NOT NULL DEFAULT 15 COMMENT '单卡箱格数容量(默认15格，裸卡1格/评级卡与散包5格)',
    currency                CHAR(3)          NOT NULL COMMENT '计费币种ISO代码(必须与所属站点本币一致)',
    card_box_fee_minor      BIGINT UNSIGNED  NULL COMMENT '每卡箱基础运费(最小货币单位整数含小数，NULL表示不支持卡箱档，绝不静默填0)',
    sealed_piece_fee_minor  BIGINT UNSIGNED  NULL COMMENT '原封盒/原封整箱按件运费(最小货币单位整数含小数，NULL表示不支持按件大件档)',
    insurance_rate_bps      INT UNSIGNED     NOT NULL DEFAULT 150 COMMENT '保价费率(万分比bps，如150表示1.50%，0表示免收保价及最低保价额)',
    insurance_min_minor     BIGINT UNSIGNED  NOT NULL DEFAULT 0 COMMENT '最低保价额(最小货币单位整数，insurance_rate_bps=0时豁免)',
    gateway_fee_config_json JSON             NULL COMMENT '可选外部支付通道附加费配置JSON(NULL表示0通道费)',
    version                 BIGINT UNSIGNED  NOT NULL DEFAULT 1 COMMENT '乐观锁版本号(每次保存递增，用于报价摘要防漂移校验)',
    is_active               TINYINT(1)       NOT NULL DEFAULT 1 COMMENT '是否启用：1启用 0停用',
    active_zone_key         VARCHAR(128)     GENERATED ALWAYS AS (IF(is_delete = 0 AND is_active = 1, CONCAT(site_code, ':', warehouse_id, ':', zone_code), NULL)) STORED COMMENT '生成列：硬性保障同站主仓启用态zone_code唯一',
    is_delete               TINYINT(1)       NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by               VARCHAR(64)      NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>，禁存明文PII)',
    update_by               VARCHAR(64)      NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at              DATETIME(6)      NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)      NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_ship_zone_active_key (active_zone_key),
    KEY idx_ship_zone_lookup (site_code, warehouse_id, is_active, is_delete, postal_start, postal_end),
    CONSTRAINT chk_ship_zone_code  CHECK (zone_code <> '' AND zone_name <> ''),
    CONSTRAINT chk_ship_zone_range CHECK (postal_start <> '' AND postal_end <> '' AND postal_start <= postal_end),
    CONSTRAINT chk_ship_zone_cap   CHECK (box_slot_capacity >= 1 AND box_slot_capacity <= 100),
    CONSTRAINT chk_ship_zone_ins   CHECK (insurance_rate_bps <= 2000),
    CONSTRAINT chk_ship_zone_flags CHECK (is_active IN (0, 1) AND is_delete IN (0, 1)),
    CONSTRAINT fk_ship_zone_site   FOREIGN KEY (site_code)    REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_ship_zone_wh     FOREIGN KEY (warehouse_id) REFERENCES bd_warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多国邮编区间扁平运区与运费费率配置表(保存前校验同仓启用行邮编零重叠)';

CREATE TABLE bd_user_addresses (
    id              BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    site_code       VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    user_id         BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    postal_code     VARCHAR(16)     NOT NULL COMMENT '收件邮编(字符串保留前导零，供运区匹配与运费试算)',
    label           VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '地址标签(如Home/Office/自定义，不含明文PII)',
    cipher_blob     VARBINARY(2048) NOT NULL COMMENT 'AES-256-GCM加密地址载荷密文(含姓名/手机/街道/省市，数据库与Admin全程零明文PII)',
    key_version     INT UNSIGNED    NOT NULL DEFAULT 1 COMMENT '加密密钥版本号',
    is_default      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否默认收件地址：1是 0否',
    default_user_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_delete = 0 AND is_default = 1, user_id, NULL)) STORED COMMENT '生成列：原子保障每名玩家最多仅1条默认收件地址',
    is_delete       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>，禁存明文PII)',
    update_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_user_addr_default (default_user_id),
    KEY idx_user_addr_list (site_code, user_id, is_delete, is_default DESC, id DESC),
    CONSTRAINT chk_user_addr_postal CHECK (postal_code <> ''),
    CONSTRAINT chk_user_addr_flags  CHECK (is_default IN (0, 1) AND is_delete IN (0, 1)),
    CONSTRAINT fk_user_addr_site    FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_user_addr_user    FOREIGN KEY (user_id)   REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家零PII加密收件地址簿表(每人上限10条，仅本人会话内存解密回显)';

-- S5.1 运区配置权限与菜单种子（独立编号段 2041~2042）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2041, 0,    'shipping_zones_page', 'shipping:zone:read',  'MENU',   JSON_OBJECT('zh-Hans','邮编运区与运费','zh-Hant','郵編運區與運費','en','Shipping Zones'), '/fulfillment/shipping-zones', 60, 1, 'sys:migration_0010', 'sys:migration_0010'),
    (2042, 2041, 'shipping_zones_edit', 'shipping:zone:write', 'ACTION', JSON_OBJECT('zh-Hans','编辑邮编运区费率','zh-Hant','編輯郵編運區費率','en','Edit Shipping Zones'), '', 61, 1, 'sys:migration_0010', 'sys:migration_0010');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2041, 'sys:migration_0010', 'sys:migration_0010'),
    (1001, 2042, 'sys:migration_0010', 'sys:migration_0010'),
    (1002, 2041, 'sys:migration_0010', 'sys:migration_0010'),
    (1002, 2042, 'sys:migration_0010', 'sys:migration_0010'),
    (1004, 2041, 'sys:migration_0010', 'sys:migration_0010'),
    (1004, 2042, 'sys:migration_0010', 'sys:migration_0010'),
    (1005, 2041, 'sys:migration_0010', 'sys:migration_0010');

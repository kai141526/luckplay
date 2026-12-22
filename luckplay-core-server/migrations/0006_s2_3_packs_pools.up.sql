-- 0006_s2_3_packs_pools.up.sql
-- S2.3 / S2.4: 卡包主表、Steam式多国站点上架表、不可变概率池版本表、概率池明细票表及 Pack Studio 权限种子
-- 遵循 T0-1 锁序、T0-5 1e8 票权与 5.5% 毛利地板、蓝图 §1.4/§1.5/§1.6 与 §4 全库单列相对媒体路径规范

-- 1. 卡包主表（存本体配置、外观模板/自定义封面相对路径、草稿奖池配置与当前活跃版本指针）
CREATE TABLE bd_packs (
    id                      BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    pack_code               VARCHAR(64)     NOT NULL COMMENT '卡包可读唯一业务编码(如PACK-TH-PKM-CROWN)',
    owner_site_code         VARCHAR(16)     NOT NULL COMMENT '归属站点编码(一期单国填TH，未来跨国共享填GLOBAL)',
    ip_id                   BIGINT UNSIGNED NOT NULL COMMENT '关联IP主键ID(cnf_catalog_ips.id)',
    ip_code                 VARCHAR(32)     NOT NULL COMMENT '冗余IP编码(用于卡包筛选与0 JOIN直出)',
    pack_mode               ENUM('VENDING','ORIPA') NOT NULL DEFAULT 'VENDING' COMMENT '卡包模式：VENDING无限抽池 ORIPA一番赏',
    display_name            VARCHAR(128)    NOT NULL COMMENT '卡包规范英文主名',
    display_name_i18n       JSON            NOT NULL COMMENT '卡包多语言补充名JSON(en/th/zh-Hans/zh-Hant)',
    tag_label               VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '展示角标标签(如HOT/CHASE/NEW，可空串)',
    unbox_container_type    ENUM('FOIL_POUCH','MYSTERY_BOX','TREASURE_CRATE','ENVELOPE') NOT NULL DEFAULT 'FOIL_POUCH' COMMENT '开箱3D容器类型：FOIL_POUCH铝箔卡包 MYSTERY_BOX盲盒 TREASURE_CRATE宝箱 ENVELOPE信封',
    template_code           VARCHAR(64)     NOT NULL COMMENT '静态包面模板编号(对应@luckplay/render-kit清单，或CUSTOM_MEDIA表示自定义上传封面)',
    cover_image_url         VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '自定义封面相对路径(perm/...，仅template_code=CUSTOM_MEDIA时非空，不含域名)',
    cover_config_json       JSON            NOT NULL COMMENT '封面合成配置JSON(0~3张前景卡x/y/scale/rot/z、showTitleOnCover等)',
    draft_pool_json         JSON            NOT NULL COMMENT '可编辑奖池草稿配置JSON(档位定义、权重分配模式INVERSE_VALUE/MANUAL、SKU与仓库绑定明细)',
    active_pool_version_id  BIGINT UNSIGNED NULL COMMENT '当前生效概率池版本ID(bd_pool_versions.id，草稿或全停售时可为NULL)',
    latest_version_no       INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '该卡包已发布的最高概率池版本号(0表示从未发布过，>0严禁删除)',
    base_price_micro_usd    BIGINT UNSIGNED NOT NULL COMMENT '美元基准参考售价(micro_usd，1USD=1000000，供USD锚定校验与FX_FROM_USD派生)',
    target_margin_permille  SMALLINT UNSIGNED NOT NULL DEFAULT 55 COMMENT '卡包目标净毛利千分比(内核硬地板>=55即5.5%，上限<1000)',
    draw_count              BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '累计历史开包抽数(>0永久禁止删除)',
    status                  ENUM('DRAFT','PUBLISHED','UNPUBLISHED','DISABLED_RISK') NOT NULL DEFAULT 'DRAFT' COMMENT '卡包状态：DRAFT草稿 PUBLISHED已上架 UNPUBLISHED正常下架 DISABLED_RISK风控/紧急停售',
    revision                INT UNSIGNED    NOT NULL DEFAULT 1 COMMENT '乐观锁版本号(防并发覆盖编辑与发布)',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(仅允许draw_count=0且latest_version_no=0的纯草稿删除)',
    active_pack_code        VARCHAR(64)     GENERATED ALWAYS AS (IF(is_delete = 0, pack_code, NULL)) STORED COMMENT '生成列：仅未删除卡包保持pack_code唯一',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>，禁存明文PII)',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_bd_packs_active_code (active_pack_code),
    KEY idx_bd_packs_owner_status (owner_site_code, is_delete, status, ip_code, id DESC),
    KEY idx_bd_packs_ip_id (ip_id),
    CONSTRAINT chk_bd_packs_price   CHECK (base_price_micro_usd > 0),
    CONSTRAINT chk_bd_packs_margin  CHECK (target_margin_permille >= 55 AND target_margin_permille < 1000),
    CONSTRAINT chk_bd_packs_cover   CHECK (
        (template_code = 'CUSTOM_MEDIA' AND cover_image_url <> '')
        OR (template_code <> 'CUSTOM_MEDIA' AND template_code <> '')
    ),
    CONSTRAINT chk_bd_packs_del_imm CHECK (is_delete = 0 OR (draw_count = 0 AND latest_version_no = 0)),
    CONSTRAINT chk_bd_packs_is_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_bd_packs_ip       FOREIGN KEY (ip_id) REFERENCES cnf_catalog_ips(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='卡包本体定义与可编辑草稿主表';

-- 2. Steam 式多国站点卡包上架与定价表（小表驱动公共大厅列表，支持分站定价与独立上下架）
CREATE TABLE bd_pack_site_listings (
    pack_id           BIGINT UNSIGNED NOT NULL COMMENT '关联卡包主键ID(bd_packs.id)',
    site_code         VARCHAR(16)     NOT NULL COMMENT '上架站点编码(cnf_sites.site_code)',
    pricing_mode      ENUM('FIXED_LOCAL','FX_FROM_USD') NOT NULL DEFAULT 'FIXED_LOCAL' COMMENT '定价模式：FIXED_LOCAL站点固定本币整数价 FX_FROM_USD按美元基准与汇率派生',
    currency          CHAR(3)         NOT NULL COMMENT '站点结算币种(ISO-4217三位大写，与cnf_sites一致)',
    local_price_minor BIGINT UNSIGNED NOT NULL COMMENT '站点本地单抽售价(最小货币整数单位minor，如THB萨当/分)',
    is_published      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否在该站点上架可见：1已上架 0未上架/已下架',
    sort_order        INT             NOT NULL DEFAULT 100 COMMENT '站点大厅展示排序权重(越小越靠前)',
    published_at      DATETIME(6)     NULL COMMENT '最近一次上架时间(UTC)',
    unpublished_at    DATETIME(6)     NULL COMMENT '最近一次下架时间(UTC)',
    unpublish_reason  VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '最近一次下架/停售原因(运维与风控留痕)',
    is_delete         TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by         VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by         VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (pack_id, site_code),
    KEY idx_pack_listing_public (site_code, is_published, is_delete, sort_order ASC, pack_id ASC),
    CONSTRAINT chk_pack_listing_price  CHECK (local_price_minor > 0),
    CONSTRAINT chk_pack_listing_pub    CHECK (is_published IN (0, 1)),
    CONSTRAINT chk_pack_listing_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_pack_listing_pack    FOREIGN KEY (pack_id)   REFERENCES bd_packs(id),
    CONSTRAINT fk_pack_listing_site    FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多国站点卡包上架与定价映射表(Steam式区服解耦)';

-- 3. 不可变概率池版本快照表（只增不删，永久保留 pool_hash 供离线公平验真）
CREATE TABLE bd_pool_versions (
    id                      BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    pack_id                 BIGINT UNSIGNED NOT NULL COMMENT '所属卡包主键ID(bd_packs.id)',
    version_no              INT UNSIGNED    NOT NULL COMMENT '同一卡包内严格递增版本号(从1开始)',
    pack_mode               ENUM('VENDING','ORIPA') NOT NULL DEFAULT 'VENDING' COMMENT '编译时冻结的卡包模式：VENDING无限抽池 ORIPA一番赏',
    pool_hash               CHAR(64)        NOT NULL COMMENT '规范化概率池SHA-256摘要(全局唯一不可篡改，供Provably Fair验真)',
    status                  ENUM('ACTIVE','SUPERSEDED','DISABLED_RISK','UNPUBLISHED') NOT NULL DEFAULT 'ACTIVE' COMMENT '池状态：ACTIVE当前生效 SUPERSEDED已被新版替代(享30s宽限窗) DISABLED_RISK风险/紧急硬停(废止宽限窗) UNPUBLISHED正常下架',
    total_weight            BIGINT UNSIGNED NOT NULL DEFAULT 100000000 COMMENT '总票权刻度(VENDING恒为100000000)',
    expected_cost_micro_usd BIGINT UNSIGNED NOT NULL COMMENT '编译冻结的单抽期望C_max成本(micro_usd，1USD=1000000)',
    superseded_grace_until  DATETIME(6)     NULL COMMENT '正常切版宽限截止时间(UTC，切版时置now+30s；风险硬停/紧急下架必须置NULL立即废止)',
    halt_reason             VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '停售或风控硬停原因码及说明',
    manual_resume_required  TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否需要人工介入修订重上：1是(绝不自动复活) 0否',
    margin_proof_json       JSON            NOT NULL COMMENT '逐上架站点精确*big.Int净毛利证明快照JSON(含售价/通道费/期望成本/返利/汇率与策略版本)',
    tier_summary_json       JSON            NOT NULL COMMENT '预聚合档位概率摘要JSON(供公共详情0重算直出)',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变历史表，应用层严禁置1)',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '发布人标识(op:<id>/sys:<worker>，禁存明文PII)',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后状态更新人标识(禁存明文PII)',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '发布时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_pool_ver_pack_no (pack_id, version_no),
    UNIQUE KEY uq_pool_ver_hash (pool_hash),
    KEY idx_pool_ver_pack_status (pack_id, status, version_no DESC),
    KEY idx_pool_ver_status (status, id),
    CONSTRAINT chk_pool_ver_no     CHECK (version_no >= 1),
    CONSTRAINT chk_pool_ver_weight CHECK (
        (pack_mode = 'ORIPA' AND total_weight >= 0)
        OR (pack_mode = 'VENDING' AND total_weight = 100000000)
    ),
    CONSTRAINT chk_pool_ver_resume CHECK (manual_resume_required IN (0, 1)),
    CONSTRAINT chk_pool_ver_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_pool_ver_pack    FOREIGN KEY (pack_id) REFERENCES bd_packs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='不可变概率池版本快照表(永久只增不删，存pool_hash与毛利证明)';

-- 4. 不可变概率池明细票表（冻结单卡1e8票号闭区间[ticket_start, ticket_end]与多币成本上限）
CREATE TABLE bd_pool_version_items (
    id                             BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    pool_version_id                BIGINT UNSIGNED NOT NULL COMMENT '所属概率池版本ID(bd_pool_versions.id)',
    sku_id                         BIGINT UNSIGNED NOT NULL COMMENT '关联商品主键ID(bd_skus.id)',
    warehouse_id                   BIGINT UNSIGNED NOT NULL COMMENT '履约主仓主键ID(bd_warehouses.id)',
    supply_source                  ENUM('IN_VAULT','PREORDER_QUOTA') NOT NULL COMMENT '发布时冻结的供给来源：IN_VAULT主仓现货 PREORDER_QUOTA先挂后采配额',
    quota_revision                 INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '发布时冻结的先挂配额修订号(仅PREORDER_QUOTA>0)',
    tier_code                      VARCHAR(32)     NOT NULL COMMENT '所属概率档位编码(如CHASE/EPIC/RARE/BASE，支持3~6档)',
    weight                         BIGINT UNSIGNED NOT NULL COMMENT '该SKU在本池中的整数票权(必须>=1且全池和=100000000)',
    ticket_start                   BIGINT UNSIGNED NOT NULL COMMENT '1-based票号区间起(含，无隙连续覆盖[1,100000000])',
    ticket_end                     BIGINT UNSIGNED NOT NULL COMMENT '1-based票号区间止(含，等于ticket_start+weight-1)',
    fmv_snapshot_currency          CHAR(3)         NOT NULL COMMENT '参考站点FMV快照币种(ISO-4217)',
    fmv_snapshot_minor             BIGINT UNSIGNED NOT NULL COMMENT '发布时冻结的参考站点核准FMV(最小货币整数单位minor)',
    approved_price_version         INT UNSIGNED    NOT NULL DEFAULT 1 COMMENT '发布时冻结的站点核价版本号(valuation_version)',
    c_max_micro_usd                BIGINT UNSIGNED NOT NULL COMMENT '该SKU四路径最大成本上界C_max(micro_usd，1USD=1000000)',
    compiled_max_cash_micro_usd    BIGINT UNSIGNED NOT NULL COMMENT '编译冻结的折现现金上限(micro_usd)',
    compiled_max_credit_micro_usd  BIGINT UNSIGNED NOT NULL COMMENT '编译冻结的卖回积分上限(micro_usd)',
    out_of_stock_comp_micro_usd    BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '先挂缺货保证赔付底价(micro_usd，仅PREORDER_QUOTA>0)',
    currency_caps_json             JSON            NOT NULL COMMENT '各上架站点币种本地最小单位成本上限JSON(对应kernel/margin.CurrencyItemCap数组)',
    is_delete                      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变历史表，应用层严禁置1)',
    create_by                      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by                      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_pool_item_ver_sku_wh (pool_version_id, sku_id, warehouse_id),
    UNIQUE KEY uq_pool_item_ver_ticket (pool_version_id, ticket_start),
    KEY idx_pool_item_wh_sku (warehouse_id, sku_id, pool_version_id),
    KEY idx_pool_item_sku (sku_id, pool_version_id),
    CONSTRAINT chk_pool_item_weight  CHECK (weight >= 1 AND weight <= 100000000),
    CONSTRAINT chk_pool_item_tickets CHECK (ticket_start >= 1 AND ticket_end = ticket_start + weight - 1 AND ticket_end <= 100000000),
    CONSTRAINT chk_pool_item_quota   CHECK (
        (supply_source = 'IN_VAULT' AND quota_revision = 0)
        OR (supply_source = 'PREORDER_QUOTA' AND quota_revision > 0)
    ),
    CONSTRAINT chk_pool_item_fmv     CHECK (fmv_snapshot_minor > 0 AND c_max_micro_usd > 0),
    CONSTRAINT chk_pool_item_is_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_pool_item_ver      FOREIGN KEY (pool_version_id) REFERENCES bd_pool_versions(id),
    CONSTRAINT fk_pool_item_sku      FOREIGN KEY (sku_id)          REFERENCES bd_skus(id),
    CONSTRAINT fk_pool_item_wh       FOREIGN KEY (warehouse_id)    REFERENCES bd_warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='不可变概率池单卡票表与成本上限快照表';

-- 5. 补充 S2.3 / S2.4 Pack Studio 权限菜单种子（sys_menus 2021~2024）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2021, 2011, 'pack_studio_page',      'pack:studio:read',      'MENU',   JSON_OBJECT('zh-Hans','Pack Studio 组包','zh-Hant','Pack Studio 組包','en','Pack Studio'), '/catalog/packs', 70, 1, 'sys:migration_0006', 'sys:migration_0006'),
    (2022, 2021, 'pack_studio_edit',      'pack:studio:write',     'ACTION', JSON_OBJECT('zh-Hans','编辑卡包草稿与预演','zh-Hant','編輯卡包草稿與預演','en','Edit Pack Drafts & Preview'), '', 71, 1, 'sys:migration_0006', 'sys:migration_0006'),
    (2023, 2021, 'pack_studio_publish',   'pack:studio:publish',   'ACTION', JSON_OBJECT('zh-Hans','发布与重新上架卡包','zh-Hant','發布與重新上架卡包','en','Publish & Relist Packs'), '', 72, 1, 'sys:migration_0006', 'sys:migration_0006'),
    (2024, 2021, 'pack_studio_unpublish', 'pack:studio:unpublish', 'ACTION', JSON_OBJECT('zh-Hans','紧急停售与下架卡包','zh-Hant','緊急停售與下架卡包','en','Emergency Halt & Unpublish Packs'), '', 73, 1, 'sys:migration_0006', 'sys:migration_0006');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2021, 'sys:migration_0006', 'sys:migration_0006'),
    (1001, 2022, 'sys:migration_0006', 'sys:migration_0006'),
    (1001, 2023, 'sys:migration_0006', 'sys:migration_0006'),
    (1001, 2024, 'sys:migration_0006', 'sys:migration_0006'),
    (1002, 2021, 'sys:migration_0006', 'sys:migration_0006'),
    (1002, 2022, 'sys:migration_0006', 'sys:migration_0006'),
    (1002, 2023, 'sys:migration_0006', 'sys:migration_0006'),
    (1002, 2024, 'sys:migration_0006', 'sys:migration_0006'),
    (1003, 2011, 'sys:migration_0006', 'sys:migration_0006'),
    (1003, 2021, 'sys:migration_0006', 'sys:migration_0006'),
    (1003, 2024, 'sys:migration_0006', 'sys:migration_0006'),
    (1004, 2021, 'sys:migration_0006', 'sys:migration_0006'),
    (1005, 2021, 'sys:migration_0006', 'sys:migration_0006');

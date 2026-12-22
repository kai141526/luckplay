-- 0004_s2_1_catalog_skus.up.sql
-- S2.1: 通用公开媒体表、IP 字典表、统一商品 SKU 主表、SKU 站点核准价表及后台权限种子
-- 遵循蓝图 §1.4 (雪花 BIGINT UNSIGNED id 主键)、§1.5 (审计软删，PENDING 临时孤儿图例外可物理清理)、§1.6 (全中文注释)

-- 1. 通用公开媒体元数据表（支持图片/视频/SVG图标/文档，不存二进制 BLOB；本地磁盘与 Cloudflare R2 统一索引）
CREATE TABLE bd_public_media (
    id                 BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    owner_site_code    VARCHAR(16)     NOT NULL COMMENT '归属站点编码(单国如TH，跨国共享GLOBAL)',
    media_type         ENUM('IMAGE','VIDEO','ICON','DOCUMENT') NOT NULL DEFAULT 'IMAGE' COMMENT '媒体大类：IMAGE图片 VIDEO视频 ICON图标/SVG DOCUMENT文档',
    biz_tag            VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '业务用途标签(如SKU_FRONT/SKU_BACK/IP_BACK/PACK_COVER/BANNER/BRAND_VIDEO)',
    source_type        ENUM('MANUAL_UPLOAD','ORACLE_FETCH','SYSTEM_ASSET') NOT NULL DEFAULT 'MANUAL_UPLOAD' COMMENT '来源类型：MANUAL_UPLOAD人工上传 ORACLE_FETCH抓价拉取 SYSTEM_ASSET系统预置',
    is_manual_priority TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否人工图优先：1覆盖抓价图 0普通',
    storage_key        VARCHAR(255)    NOT NULL COMMENT '对象存储相对路径键(未提交tmp/...，转正后perm/...，不含域名，全局唯一)',
    mime_type          VARCHAR(64)     NOT NULL COMMENT 'MIME类型(白名单校验，SVG已剥离脚本)',
    byte_size          INT UNSIGNED    NOT NULL COMMENT '文件字节大小(通用上限<=50MB，具体按media_type由业务层校验)',
    sha256             CHAR(64)        NOT NULL COMMENT '文件内容SHA-256十六进制摘要',
    meta_json          JSON            NOT NULL COMMENT '扩展元数据JSON(图片存宽高、视频存宽高时长、图标可空对象)',
    status             ENUM('PENDING','ACTIVE','DISABLED') NOT NULL DEFAULT 'PENDING' COMMENT '状态：PENDING待提交临时态 ACTIVE已转正正式态 DISABLED已停用(保留防裂图)',
    expires_at         DATETIME(6)     NULL COMMENT '临时态过期时间(UTC，PENDING默认+24h超期连同物理文件物理清理，转正ACTIVE置NULL)',
    is_delete          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>，禁存明文PII)',
    update_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_bd_media_key (storage_key),
    KEY idx_bd_media_gc (status, expires_at, id),
    KEY idx_bd_media_site_sha (owner_site_code, sha256, is_delete),
    KEY idx_bd_media_site_type (owner_site_code, media_type, status, is_delete, id DESC),
    CONSTRAINT chk_bd_media_manual CHECK (is_manual_priority IN (0, 1)),
    CONSTRAINT chk_bd_media_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_bd_media_size   CHECK (byte_size > 0 AND byte_size <= 52428800)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='通用公开媒体元数据表(支持图片视频图标文档，对接本地磁盘与Cloudflare R2)';

-- 2. 商品 IP 字典配置表（统一雪花 id 主键 + 逻辑删除感知的 ip_code 唯一键）
CREATE TABLE cnf_catalog_ips (
    id                     BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    ip_code                VARCHAR(32)     NOT NULL COMMENT 'IP可读唯一编码(如PKM、OP、YGO)',
    name_en                VARCHAR(128)    NOT NULL COMMENT 'IP规范英文名',
    name_i18n              JSON            NOT NULL COMMENT 'IP多语言名称JSON(如{"th":"...","zh-Hans":"..."})',
    icon_url               VARCHAR(255)    NOT NULL DEFAULT '' COMMENT 'IP图标相对路径(perm/...，不含域名，空串表示无图标)',
    default_back_image_url VARCHAR(255)    NOT NULL DEFAULT '' COMMENT 'IP默认卡背图相对路径(perm/...，不含域名，空串表示无默认背图)',
    sort_order             INT             NOT NULL DEFAULT 100 COMMENT '排序权重(越小越靠前)',
    is_active              TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否启用：1启用 0停用',
    is_delete              TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    active_ip_code         VARCHAR(32)     GENERATED ALWAYS AS (IF(is_delete = 0, ip_code, NULL)) STORED COMMENT '生成列：仅未删除记录保持ip_code唯一',
    create_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_cnf_ip_active_code (active_ip_code),
    KEY idx_cnf_ip_active_sort (is_active, is_delete, sort_order ASC, id ASC),
    CONSTRAINT chk_cnf_ip_active CHECK (is_active IN (0, 1)),
    CONSTRAINT chk_cnf_ip_is_del CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='商品IP字典配置表';

-- 3. 统一商品 SKU 主表（单卡 + 评级卡 + 散卡标品 + 原封包/盒/箱，含 5 个高频筛选列与单列相对图片路径）
CREATE TABLE bd_skus (
    id                    BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    sku_code              VARCHAR(64)     NOT NULL COMMENT '运营可读唯一SKU编码(如SKU-PKM-SV4A-PSA10)',
    public_id             VARCHAR(32)     NOT NULL COMMENT '对外稳定公开编号(防遍历展示用)',
    owner_site_code       VARCHAR(16)     NOT NULL COMMENT '归属站点编码(一期单国填TH，跨国共享填GLOBAL)',
    ip_id                 BIGINT UNSIGNED NOT NULL COMMENT '关联IP主键ID(cnf_catalog_ips.id)',
    ip_code               VARCHAR(32)     NOT NULL COMMENT '冗余IP编码(用于单表多条件组合索引筛选与0 JOIN直出)',
    sku_type              ENUM('RAW_CARD','GRADED_CARD','STANDARD_CARD','SEALED_PACK','SEALED_BOX','SEALED_CASE') NOT NULL COMMENT '商品类型：RAW_CARD裸卡 GRADED_CARD评级卡 STANDARD_CARD随机散卡标品 SEALED_PACK原封散包 SEALED_BOX原封盒 SEALED_CASE原封整箱',
    delivery_mode         ENUM('FIXED','RANDOM') NOT NULL DEFAULT 'FIXED' COMMENT '交付模式：FIXED指定单品 RANDOM同类随机交付',
    print_lang            VARCHAR(16)     NOT NULL DEFAULT '' COMMENT '卡面印刷语言(如JP/EN/TH/ZH，标品或通用可空串)',
    display_name          VARCHAR(255)    NOT NULL COMMENT '规范英文主名(全站统一展示名)',
    display_name_i18n     JSON            NOT NULL COMMENT '多语言补充展示名JSON',
    front_image_url       VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '正面主图相对路径(perm/...，不含域名，后端统一拼PUBLIC_MEDIA_BASE_URL)',
    back_image_url        VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '背面图相对路径(perm/...，不含域名，空串表示无背图禁止翻面)',
    card_render_mode      ENUM('AUTO_SLAB','DIRECT_PHOTO') NOT NULL DEFAULT 'DIRECT_PHOTO' COMMENT '渲染模式：AUTO_SLAB评级裸图自动套壳 DIRECT_PHOTO原图直出(防带壳整图重复套壳)',
    set_code              VARCHAR(64)     NULL COMMENT '高频筛选列1：系列/扩展包编号(如SV4a、OP09)',
    card_no               VARCHAR(64)     NULL COMMENT '高频筛选列2：卡面编号(如215/203)',
    grade_entity          VARCHAR(16)     NULL COMMENT '高频筛选列3：评级机构(PSA/BGS/CGC/SGC/TAG/ARS，非评级卡为NULL)',
    grade_score           SMALLINT UNSIGNED NULL COMMENT '高频筛选列4：评级分数整数(100=10分 95=9.5分 105=ARS10+)',
    grade_label           VARCHAR(32)     NULL COMMENT '高频筛选列5：评级标系(Standard/Black/Gold/Silver/Pristine/Perfect)',
    pricing_mode          ENUM('MANUAL_APPROVED','ORACLE_SYNC') NOT NULL DEFAULT 'MANUAL_APPROVED' COMMENT '定价模式：MANUAL_APPROVED人工核价 ORACLE_SYNC抓价同步(Phase3)',
    base_fmv_micro_usd    BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '全球统一基准估值(micro_usd，1USD=1000000，0表示未估值)',
    shipping_billing_mode ENUM('SLOT_BOX','PER_PIECE') NOT NULL COMMENT '运费计费模式：SLOT_BOX按卡槽装箱 PER_PIECE大件按件',
    slot_units            TINYINT UNSIGNED NOT NULL COMMENT '占箱槽位数(裸卡/标品=1 评级卡/原封散包=5 原封盒/箱=0)',
    disabled_for_gacha    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否禁止入抽卡池：1禁入 0允许',
    attributes_json       JSON            NOT NULL COMMENT '低频扩展属性JSON(year/card_rarity/internal_condition等，玩家侧白名单过滤internal_condition)',
    revision              INT UNSIGNED    NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete             TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    active_sku_code       VARCHAR(64)     GENERATED ALWAYS AS (IF(is_delete = 0, sku_code, NULL)) STORED COMMENT '生成列：仅未删除记录保持sku_code唯一',
    create_by             VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by             VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_bd_skus_public_id (public_id),
    UNIQUE KEY uq_bd_skus_active_code (active_sku_code),
    KEY idx_bd_skus_filter (owner_site_code, is_delete, ip_code, sku_type, grade_entity, grade_score, grade_label, id DESC),
    KEY idx_bd_skus_set_card (owner_site_code, is_delete, ip_code, set_code, card_no, id DESC),
    KEY idx_bd_skus_ip_id (ip_id),
    CONSTRAINT chk_bd_skus_gacha  CHECK (disabled_for_gacha IN (0, 1)),
    CONSTRAINT chk_bd_skus_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_bd_skus_ship   CHECK (
        (sku_type IN ('SEALED_BOX','SEALED_CASE') AND shipping_billing_mode = 'PER_PIECE' AND slot_units = 0)
        OR (sku_type IN ('RAW_CARD','STANDARD_CARD') AND shipping_billing_mode = 'SLOT_BOX' AND slot_units = 1)
        OR (sku_type IN ('GRADED_CARD','SEALED_PACK') AND shipping_billing_mode = 'SLOT_BOX' AND slot_units = 5)
    ),
    CONSTRAINT chk_bd_skus_grade  CHECK (
        (sku_type = 'GRADED_CARD' AND grade_entity IS NOT NULL AND grade_score IS NOT NULL)
        OR (sku_type <> 'GRADED_CARD' AND grade_entity IS NULL AND grade_score IS NULL AND grade_label IS NULL AND card_render_mode = 'DIRECT_PHOTO')
    ),
    CONSTRAINT fk_bd_skus_ip FOREIGN KEY (ip_id) REFERENCES cnf_catalog_ips(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='统一商品SKU主表(覆盖单卡、评级卡、标品与原封包盒箱)';

-- 4. SKU 站点核准价表（复合主键 (sku_id, site_code)，核价 != 上架）
CREATE TABLE bd_sku_site_prices (
    sku_id                 BIGINT UNSIGNED NOT NULL COMMENT '关联商品主键ID(bd_skus.id)',
    site_code              VARCHAR(16)     NOT NULL COMMENT '关联站点编码(cnf_sites.site_code)',
    currency               CHAR(3)         NOT NULL COMMENT '站点币种(ISO-4217，与cnf_sites一致)',
    approved_fmv_minor     BIGINT UNSIGNED NOT NULL COMMENT '人工核准站点FMV(最小货币整数单位，如THB萨当/分)',
    approved_fmv_micro_usd BIGINT UNSIGNED NOT NULL COMMENT '对应美元基准FMV(micro_usd，1USD=1000000)',
    pricing_status         ENUM('APPROVED','UNRESOLVED') NOT NULL DEFAULT 'APPROVED' COMMENT '核价状态：APPROVED已核准 UNRESOLVED未核准/失效(读取时若valid_until过期也视为UNRESOLVED)',
    valid_until            DATETIME(6)     NOT NULL COMMENT '核价有效期截止时间(UTC，过期后禁止入池)',
    valuation_version      INT UNSIGNED    NOT NULL DEFAULT 1 COMMENT '站点核价乐观锁与修订版本号',
    is_delete              TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (sku_id, site_code),
    KEY idx_bd_sku_price_site_status (site_code, pricing_status, valid_until, is_delete),
    CONSTRAINT chk_bd_sku_price_amt    CHECK (approved_fmv_minor > 0 AND approved_fmv_micro_usd > 0),
    CONSTRAINT chk_bd_sku_price_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_bd_sku_price_sku     FOREIGN KEY (sku_id)    REFERENCES bd_skus(id),
    CONSTRAINT fk_bd_sku_price_site    FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='商品SKU站点核准价表(多国独立核价与有效期门禁)';

-- 5. 补充 S2.1 商品库、IP 字典与核价权限菜单种子（sys_menus 2011~2015）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2011, 0,    'tcg_catalog_dir',    'catalog:sku:read',   'DIR',    JSON_OBJECT('zh-Hans','TCG商品与仓配','zh-Hant','TCG商品與倉配','en','TCG Catalog & WMS'), '/catalog', 60, 1, 'sys:migration_0004', 'sys:migration_0004'),
    (2012, 2011, 'catalog_ip_manage',  'catalog:ip:write',   'ACTION', JSON_OBJECT('zh-Hans','维护IP字典','zh-Hant','維護IP字典','en','Manage IP Catalog'), '', 61, 1, 'sys:migration_0004', 'sys:migration_0004'),
    (2013, 2011, 'catalog_sku_page',   'catalog:sku:read',   'MENU',   JSON_OBJECT('zh-Hans','商品库与评级卡','zh-Hant','商品庫與評級卡','en','TCG SKU Catalog'), '/catalog/skus', 62, 1, 'sys:migration_0004', 'sys:migration_0004'),
    (2014, 2013, 'catalog_sku_edit',   'catalog:sku:write',  'ACTION', JSON_OBJECT('zh-Hans','建档/编辑SKU与上传媒体','zh-Hant','建檔/編輯SKU與上傳媒體','en','Edit SKUs & Media'), '', 63, 1, 'sys:migration_0004', 'sys:migration_0004'),
    (2015, 2013, 'catalog_price_edit', 'catalog:price:write','ACTION', JSON_OBJECT('zh-Hans','人工核准站点FMV','zh-Hant','人工核准站點FMV','en','Approve Site FMV'), '', 64, 1, 'sys:migration_0004', 'sys:migration_0004');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2011, 'sys:migration_0004', 'sys:migration_0004'),
    (1001, 2012, 'sys:migration_0004', 'sys:migration_0004'),
    (1001, 2013, 'sys:migration_0004', 'sys:migration_0004'),
    (1001, 2014, 'sys:migration_0004', 'sys:migration_0004'),
    (1001, 2015, 'sys:migration_0004', 'sys:migration_0004'),
    (1002, 2011, 'sys:migration_0004', 'sys:migration_0004'),
    (1002, 2012, 'sys:migration_0004', 'sys:migration_0004'),
    (1002, 2013, 'sys:migration_0004', 'sys:migration_0004'),
    (1002, 2014, 'sys:migration_0004', 'sys:migration_0004'),
    (1002, 2015, 'sys:migration_0004', 'sys:migration_0004'),
    (1004, 2011, 'sys:migration_0004', 'sys:migration_0004'),
    (1004, 2013, 'sys:migration_0004', 'sys:migration_0004'),
    (1005, 2011, 'sys:migration_0004', 'sys:migration_0004'),
    (1005, 2013, 'sys:migration_0004', 'sys:migration_0004');

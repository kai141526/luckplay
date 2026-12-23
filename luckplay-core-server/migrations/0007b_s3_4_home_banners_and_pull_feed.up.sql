-- 0007b_s3_4_home_banners_and_pull_feed.up.sql
-- S3.4: 公开脱敏开奖展示流表、多国首页轮播图配置表与 CMS 菜单权限种子
-- 严格遵守 T0-6 零明文 PII（br_public_pull_feed 绝不存 user_id/邮箱/IP/证号）、单列相对路径与雪花主键规范

-- 1. 公开脱敏开奖展示流表（独立只追加，零扫 br_vault_items，支撑 24h 神卡榜与实时动态 + Redis 短缓存）
CREATE TABLE br_public_pull_feed (
    id                BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    site_code         VARCHAR(16)     NOT NULL COMMENT '所属站点编码(严格按国家隔离展示)',
    draw_order_id     BIGINT UNSIGNED NOT NULL COMMENT '来源抽包订单ID(关联br_pack_draw_orders.id，用于防重幂等)',
    draw_seq          TINYINT UNSIGNED NOT NULL COMMENT '同笔连抽内序号(0~4，与draw_order_id联合唯一防重)',
    masked_player_uid VARCHAR(32)     NOT NULL COMMENT '脱敏玩家展示号(如LP42***NPP，严禁存真实user_id/邮箱/IP)',
    pack_id           BIGINT UNSIGNED NOT NULL COMMENT '来源卡包ID(供前端点击直达卡包详情)',
    pack_name         VARCHAR(128)    NOT NULL COMMENT '冗余冻结来源卡包规范英文名(0 JOIN)',
    sku_id            BIGINT UNSIGNED NOT NULL COMMENT '中奖商品ID(bd_skus.id)',
    sku_name          VARCHAR(255)    NOT NULL COMMENT '冗余冻结中奖商品规范英文名(0 JOIN)',
    ip_code           VARCHAR(32)     NOT NULL COMMENT '冗余冻结IP编码',
    sku_type          ENUM('RAW_CARD','GRADED_CARD','STANDARD_CARD','SEALED_PACK','SEALED_BOX','SEALED_CASE') NOT NULL COMMENT '商品形态',
    card_render_mode  ENUM('AUTO_SLAB','DIRECT_PHOTO','PLAIN_RAW') NOT NULL DEFAULT 'PLAIN_RAW' COMMENT '前端卡面渲染模式(AUTO_SLAB程序套壳/DIRECT_PHOTO直拍/PLAIN_RAW裸卡或标品)',
    front_image_url   VARCHAR(512)    NOT NULL DEFAULT '' COMMENT '商品正面图相对路径(perm/...，单列相对路径0 JOIN直出)',
    display_meta_json JSON            NOT NULL COMMENT '脱敏卡面展示元信息JSON(仅含公开评级公司/等级/标牌色/系列卡号，严禁含证号与内部品相)',
    tier_code         VARCHAR(32)     NOT NULL COMMENT '中奖档位编码(BASE/RARE/EPIC/CHASE/GRAIL；24h神卡榜严格过滤tier_code<>BASE)',
    currency          CHAR(3)         NOT NULL COMMENT '站点估值币种ISO代码',
    fmv_minor         BIGINT UNSIGNED NOT NULL COMMENT '开出时冻结FMV估值本币金额(最小货币单位整数含小数，>0)',
    pulled_at         DATETIME(6)     NOT NULL COMMENT '真实开出时间(UTC，供24h滚动窗口筛选)',
    is_delete         TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by         VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(sys:draw，禁存明文PII)',
    update_by         VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '写入时间(UTC)',
    updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_pull_feed_draw_seq (draw_order_id, draw_seq),
    KEY idx_pull_feed_live   (site_code, is_delete, id DESC),
    KEY idx_pull_feed_top24h (site_code, is_delete, pulled_at, fmv_minor DESC),
    CONSTRAINT chk_pull_feed_seq    CHECK (draw_seq <= 4),
    CONSTRAINT chk_pull_feed_fmv    CHECK (fmv_minor > 0),
    CONSTRAINT chk_pull_feed_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_pull_feed_order   FOREIGN KEY (draw_order_id) REFERENCES br_pack_draw_orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='首页公开脱敏开奖展示流表(零PII零user_id，驱动24h神卡榜与实时开卡动态)';

-- 2. 多国首页轮播图配置表（每站最多启用 5 张，图片走 mediastore tmp/->perm/ 单列相对路径）
CREATE TABLE mkt_cms_banners (
    id            BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    site_code     VARCHAR(16)     NOT NULL COMMENT '归属站点编码(关联cnf_sites.site_code，按国家严格隔离)',
    title         VARCHAR(128)    NOT NULL COMMENT '轮播图英文主标题(运营识别与回退文案)',
    title_i18n    JSON            NOT NULL COMMENT '轮播图多语言标题JSON(en/th/zh-Hans/zh-Hant)',
    subtitle_i18n JSON            NOT NULL COMMENT '轮播图多语言副标题JSON(en/th/zh-Hans/zh-Hant)',
    image_url     VARCHAR(512)    NOT NULL COMMENT '轮播横幅图片相对路径(perm/...，由mediastore转正持久化)',
    link_type     ENUM('NONE','PACK','CASHIER','ROUTE','EXTERNAL') NOT NULL DEFAULT 'NONE' COMMENT '点击跳转类型：NONE无跳转 PACK卡包详情 CASHIER充值收银台 ROUTE站内路由 EXTERNAL外部白名单链接',
    link_target   VARCHAR(512)    NOT NULL DEFAULT '' COMMENT '跳转目标值(PACK填pack_id、ROUTE填/vault等白名单路由、EXTERNAL填https链接)',
    sort_order    INT             NOT NULL DEFAULT 100 COMMENT '排序权重(升序，越小越靠前)',
    starts_at     DATETIME(6)     NULL COMMENT '定时上架生效时间(UTC，NULL表示立即生效)',
    ends_at       DATETIME(6)     NULL COMMENT '定时下架失效时间(UTC，NULL表示长期有效)',
    is_enabled    TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '启用状态：0停用 1启用(同站点启用数<=5由应用层校验)',
    version       BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>)',
    update_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>)',
    created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    KEY idx_cms_banners_site_active (site_code, is_enabled, is_delete, sort_order, id),
    CONSTRAINT chk_cms_banners_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_cms_banners_is_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_cms_banners_window  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT fk_cms_banners_site     FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多国站点首页轮播图CMS配置表(单站最多启用5张)';

-- 3. 补充 S3.4 首页轮播图 CMS 菜单与权限种子（sys_menus 2025~2027）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2025, 0,    'cms_marketing_dir', 'cms:banner:read',  'DIR',    JSON_OBJECT('zh-Hans','营销与内容 CMS','zh-Hant','營銷與內容 CMS','en','Marketing & CMS'), '/cms', 40, 1, 'sys:migration_0007b', 'sys:migration_0007b'),
    (2026, 2025, 'cms_banners_page',  'cms:banner:read',  'MENU',   JSON_OBJECT('zh-Hans','首页轮播图配置','zh-Hant','首頁輪播圖配置','en','Home Hero Banners'), '/cms/banners', 41, 1, 'sys:migration_0007b', 'sys:migration_0007b'),
    (2027, 2026, 'cms_banners_edit',  'cms:banner:write', 'ACTION', JSON_OBJECT('zh-Hans','编辑与发布轮播图','zh-Hant','編輯與發布輪播圖','en','Manage Home Banners'), '', 42, 1, 'sys:migration_0007b', 'sys:migration_0007b');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2025, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1001, 2026, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1001, 2027, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1002, 2025, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1002, 2026, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1002, 2027, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1005, 2025, 'sys:migration_0007b', 'sys:migration_0007b'),
    (1005, 2026, 'sys:migration_0007b', 'sys:migration_0007b');

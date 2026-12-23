-- 0007_s3_1_draw_vault.up.sql
-- S3.1: 玩家公平性种子与轮换历史表、原子抽包主订单表、玩家藏品资产主表（33 列黄金平衡 + item_snapshot_json 0 JOIN 快照）
-- 遵循 T0-1 锁序、T0-2 三桶禁混扣、T0-4 唯一互斥释库位、T0-5 1e8 公平算奖、蓝图 §1.4/§1.5/§1.6 及 §4 单列相对媒体路径规范
-- 金额口径：所有 *_minor 字段均为最小货币单位整数(含小数部分，如 THB 199.50 存为 19950，精度由 cnf_sites.display_decimals 决定)

-- 1. 玩家公平性种子与轮换揭晓历史表
CREATE TABLE bd_user_fairness_seeds (
    id                 BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    user_id            BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    site_code          VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    server_seed_cipher VARBINARY(256)  NOT NULL COMMENT '服务端高熵随机种子AES-256-GCM密文(活跃期严禁明文暴露)',
    server_seed_hash   CHAR(64)        NOT NULL COMMENT '服务端种子SHA-256十六进制承诺摘要(抽前公开，全局唯一)',
    server_seed_plain  VARCHAR(128)    NULL COMMENT '服务端种子明文(仅玩家主动轮换状态置REVEALED后写入，供永久离线验真)',
    client_seed        VARCHAR(64)     NOT NULL COMMENT '客户端自定义随机种子(玩家可改，仅影响后续新抽)',
    next_nonce         BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '下一次抽包使用的递增计数器(从0开始，连抽N次原子占用[nonce,nonce+N-1])',
    status             ENUM('ACTIVE','REVEALED') NOT NULL DEFAULT 'ACTIVE' COMMENT '种子状态：ACTIVE当前活跃 REVEALED已轮换揭晓(永久只读)',
    active_user_id     BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_delete = 0 AND status = 'ACTIVE', user_id, NULL)) STORED COMMENT '生成列：硬性保障每名玩家任意时刻最多仅1条ACTIVE活跃种子',
    revealed_at        DATETIME(6)     NULL COMMENT '种子轮换并揭晓明文时间(UTC，ACTIVE态为NULL)',
    version            BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(已揭晓历史种子严禁软删)',
    create_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_fairness_active_user (active_user_id),
    UNIQUE KEY uq_fairness_server_hash (server_seed_hash),
    KEY idx_fairness_user_history (user_id, is_delete, id DESC),
    CONSTRAINT chk_fairness_reveal_state CHECK (
        (status = 'ACTIVE'   AND server_seed_plain IS NULL AND revealed_at IS NULL)
        OR (status = 'REVEALED' AND server_seed_plain IS NOT NULL AND server_seed_plain <> '' AND revealed_at IS NOT NULL)
    ),
    CONSTRAINT chk_fairness_client_seed CHECK (client_seed <> ''),
    CONSTRAINT chk_fairness_is_del      CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_fairness_user         FOREIGN KEY (user_id) REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家公平性种子与轮换揭晓历史表(每玩家仅1条ACTIVE，轮换后永久保留离线验真)';

-- 2. 玩家抽包原子主订单表（不可变交易记录，支持 S3.3 Pulls 订单页 0 JOIN 单表游标分页）
CREATE TABLE br_pack_draw_orders (
    id                          BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    order_no                    VARCHAR(40)     NOT NULL COMMENT '对外可读抽包订单号(如DRW20261222XXXXXXXX，全局唯一)',
    site_code                   VARCHAR(16)     NOT NULL COMMENT '所属站点编码(单币隔离)',
    user_id                     BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    pack_id                     BIGINT UNSIGNED NOT NULL COMMENT '卡包主键ID(关联bd_packs.id)',
    pack_code                   VARCHAR(64)     NOT NULL COMMENT '冗余冻结卡包业务编码(供订单页0 JOIN展示)',
    pack_display_name           VARCHAR(128)    NOT NULL COMMENT '冗余冻结卡包规范英文名(供订单页0 JOIN展示)',
    pool_version_id             BIGINT UNSIGNED NOT NULL COMMENT '本次开奖使用的不可变概率池版本ID(关联bd_pool_versions.id)',
    pool_version_no             INT UNSIGNED    NOT NULL COMMENT '本次开奖冻结的概率池版本号',
    pool_hash                   CHAR(64)        NOT NULL COMMENT '本次开奖冻结的概率池SHA-256摘要(防篡改验真凭证)',
    fairness_seed_id            BIGINT UNSIGNED NOT NULL COMMENT '本次开奖使用的公平性种子ID(关联bd_user_fairness_seeds.id)',
    quantity                    TINYINT UNSIGNED NOT NULL COMMENT '本次连抽次数(严格1~5)',
    currency                    CHAR(3)         NOT NULL COMMENT '本次扣款站点本币ISO代码(如THB/MYR/USD)',
    unit_price_minor            BIGINT UNSIGNED NOT NULL COMMENT '单抽本币售价(最小货币单位整数含小数，如THB 199.50存19950，>0)',
    total_price_minor           BIGINT UNSIGNED NOT NULL COMMENT '订单总本币售价(最小货币单位整数，等于unit_price_minor*quantity)',
    total_price_micro_usd       BIGINT UNSIGNED NOT NULL COMMENT '订单总价美元基准估值(micro_usd，1USD=1000000，>0)',
    fx_rate_snapshot_id         BIGINT UNSIGNED NULL COMMENT '关联汇率版本快照ID(关联cnf_fx_rate_versions.id，可空)',
    paid_debit_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '从PAID实付桶扣除的本币金额(最小货币单位整数含小数)',
    paid_debit_micro_usd        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '从PAID实付桶扣除的基准估值(micro_usd)',
    free_debit_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '从FREE已解锁赠金桶扣除的本币金额(最小货币单位整数含小数)',
    free_debit_micro_usd        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '从FREE已解锁赠金桶扣除的基准估值(micro_usd)',
    free_locked_debit_minor     BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '从FREE_LOCKED体验金桶扣除的本币金额(最小货币单位整数，严禁与PAID/FREE混扣)',
    free_locked_debit_micro_usd BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '从FREE_LOCKED体验金桶扣除的基准估值(micro_usd)',
    fresh_paid_used_minor       BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '本次消耗的合格外部实付额度(最小货币单位整数，<=paid_debit_minor)',
    granted_lineage             ENUM('PAID','FREE_POST_TOPUP','FREE_LOCKED') NOT NULL COMMENT '产出藏品血统归属：PAID纯实付 FREE_POST_TOPUP含已解锁赠金 FREE_LOCKED纯体验金',
    server_seed_hash            CHAR(64)        NOT NULL COMMENT '下单时冻结的服务端种子SHA-256摘要',
    client_seed                 VARCHAR(64)     NOT NULL COMMENT '下单时冻结的客户端随机种子',
    nonce_start                 BIGINT UNSIGNED NOT NULL COMMENT '本次订单起始nonce(第k张藏品对应nonce_start+k)',
    algo_id                     VARCHAR(64)     NOT NULL DEFAULT 'HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8' COMMENT '公平算奖算法唯一标识(与Web离线验真字节一致)',
    idempotency_key             VARCHAR(128)    NOT NULL COMMENT '客户端抽包幂等键(同用户唯一，防重复扣款与并发重放)',
    is_delete                   TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变交易订单表，业务层严禁软删)',
    create_by                   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>，禁存明文PII)',
    update_by                   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_draw_order_no (order_no),
    UNIQUE KEY uq_draw_order_user_idem (user_id, idempotency_key),
    KEY idx_draw_order_user_cursor (site_code, user_id, is_delete, id DESC),
    KEY idx_draw_order_pack_cursor (pack_id, id DESC),
    KEY idx_draw_order_seed (fairness_seed_id, nonce_start),
    CONSTRAINT chk_draw_order_qty CHECK (quantity >= 1 AND quantity <= 5),
    CONSTRAINT chk_draw_order_price CHECK (
        unit_price_minor > 0
        AND total_price_minor = unit_price_minor * quantity
        AND total_price_micro_usd > 0
    ),
    CONSTRAINT chk_draw_order_debit_sum CHECK (
        paid_debit_minor + free_debit_minor + free_locked_debit_minor = total_price_minor
        AND paid_debit_micro_usd + free_debit_micro_usd + free_locked_debit_micro_usd = total_price_micro_usd
        AND fresh_paid_used_minor <= paid_debit_minor
    ),
    CONSTRAINT chk_draw_order_no_mix CHECK (
        (free_locked_debit_minor = 0 AND free_locked_debit_micro_usd = 0)
        OR (paid_debit_minor = 0 AND paid_debit_micro_usd = 0 AND free_debit_minor = 0 AND free_debit_micro_usd = 0)
    ),
    CONSTRAINT chk_draw_order_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_draw_order_user    FOREIGN KEY (user_id)          REFERENCES bd_users(id),
    CONSTRAINT fk_draw_order_pack    FOREIGN KEY (pack_id)          REFERENCES bd_packs(id),
    CONSTRAINT fk_draw_order_pool    FOREIGN KEY (pool_version_id)  REFERENCES bd_pool_versions(id),
    CONSTRAINT fk_draw_order_seed    FOREIGN KEY (fairness_seed_id) REFERENCES bd_user_fairness_seeds(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家抽包原子主订单表(不可变账实与公平性凭证，支撑0 JOIN单表游标查询)';

-- 3. 玩家藏品资产主表（33 列黄金平衡：独立筛选/状态/冻结契约列 + item_snapshot_json 0 JOIN 快照）
-- 业务铁律(D-011/D-012/D-098/TH-P2)：抽中即契约冻结 FMV、卖回/折现上限与发货截止(默认站点7天)，后续行情抓价绝不回写已入库藏品
CREATE TABLE br_vault_items (
    id                          BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    item_no                     VARCHAR(40)     NOT NULL COMMENT '对外可读藏品编号(如VLT20261222XXXXXXXX，全局唯一)',
    site_code                   VARCHAR(16)     NOT NULL COMMENT '所属站点编码(单币隔离)',
    owner_user_id               BIGINT UNSIGNED NOT NULL COMMENT '藏品归属玩家主键ID(关联bd_users.id)',
    sku_id                      BIGINT UNSIGNED NOT NULL COMMENT '关联商品主键ID(bd_skus.id)',
    warehouse_id                BIGINT UNSIGNED NOT NULL COMMENT '履约主仓主键ID(bd_warehouses.id)',
    sku_code                    VARCHAR(64)     NOT NULL COMMENT '冗余筛选列：运营SKU编码(支持盒柜按货号检索与0 JOIN直出)',
    sku_name                    VARCHAR(255)    NOT NULL COMMENT '冗余筛选列：规范英文商品名(支持盒柜按卡名检索与0 JOIN直出)',
    ip_code                     VARCHAR(32)     NOT NULL COMMENT '冗余筛选列：IP编码(支持盒柜按IP筛选与0 JOIN直出)',
    sku_type                    ENUM('RAW_CARD','GRADED_CARD','STANDARD_CARD','SEALED_PACK','SEALED_BOX','SEALED_CASE') NOT NULL COMMENT '冗余筛选列：商品类型(支持盒柜按形态筛选与0 JOIN直出)',
    source_draw_id              BIGINT UNSIGNED NOT NULL COMMENT '来源抽包订单ID(关联br_pack_draw_orders.id)',
    source_pool_version_id      BIGINT UNSIGNED NOT NULL COMMENT '来源概率池版本ID(关联bd_pool_versions.id)',
    fairness_seed_id            BIGINT UNSIGNED NOT NULL COMMENT '来源公平性种子ID(关联bd_user_fairness_seeds.id)',
    tier_code                   VARCHAR(32)     NOT NULL COMMENT '中奖档位编码(如GRAIL/EPIC/RARE/BASE，支持按奖级筛选)',
    ticket_no                   BIGINT UNSIGNED NOT NULL COMMENT '本次算奖落入的1-based精确票号(1~100000000)',
    draw_nonce                  BIGINT UNSIGNED NOT NULL COMMENT '该张藏品对应的抽包nonce',
    supply_source               ENUM('IN_VAULT','PREORDER_QUOTA') NOT NULL COMMENT '中奖时冻结的供给来源：IN_VAULT主仓现货 PREORDER_QUOTA先挂后采配额',
    quota_revision              INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '中奖时冻结的先挂配额修订号(仅PREORDER_QUOTA>0，供精确释回原修订行)',
    holds_physical_stock        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT 'T0-4唯一实物占用位：1占用主仓现货 0已释放或非现货(与holds_preorder_quota严格互斥)',
    holds_preorder_quota        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT 'T0-4唯一先挂配额占用位：1占用先挂配额 0已释放或非先挂(与holds_physical_stock严格互斥)',
    status                      ENUM('KEPT','SOLD_BACK','CASHOUT_LOCKED','CASHOUT_COMPLETED','SHIP_PAYMENT_PENDING','SHIP_LOCKED','SHIPPED_OUT','SHORTAGE_COMPENSATED') NOT NULL DEFAULT 'KEPT' COMMENT '藏品状态：KEPT库中持有 SOLD_BACK已卖回积分 CASHOUT_LOCKED折现审批/派发中 CASHOUT_COMPLETED已折现终态 SHIP_PAYMENT_PENDING发货待付运费 SHIP_LOCKED已备货/采购中 SHIPPED_OUT已发货出库 SHORTAGE_COMPENSATED缺货已赔付终态',
    origin_lineage              ENUM('PAID','FREE_POST_TOPUP','FREE_LOCKED') NOT NULL COMMENT '资金来源血统(决定卖回退桶与折现/发货权限，防洗桶)',
    release_unlocked            TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否已解锁折现与发货资格：1已解锁 0未解锁(仅未首充FREE_LOCKED抽中为0，首充后置1)',
    ship_deadline_at            DATETIME(6)     NOT NULL COMMENT '不可顺延的实体发货申请截止时间(UTC，按站点PACK_MARGIN.ship_deadline_days冻结，默认7天；超期释库后仍可卖回/折现)',
    ship_expired                TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否已超过发货截止并释回库存：0未超期 1已超期',
    currency                    CHAR(3)         NOT NULL COMMENT '冻结估值与处分结算币种ISO代码',
    frozen_fmv_minor            BIGINT UNSIGNED NOT NULL COMMENT '抽中冻结的站点核准FMV本币金额(最小货币单位整数含小数，如THB 100.50存10050，不随行情改写)',
    compiled_max_cash_minor     BIGINT UNSIGNED NOT NULL COMMENT '抽中冻结的折现现金上限本币金额(最小货币单位整数含小数，不随行情改写)',
    compiled_max_credit_minor   BIGINT UNSIGNED NOT NULL COMMENT '抽中冻结的卖回积分上限本币金额(最小货币单位整数含小数，不随行情改写)',
    compiled_max_cash_micro_usd BIGINT UNSIGNED NOT NULL COMMENT '抽中冻结的折现现金上限美元基准(micro_usd，供br_treasury_solvency精确核销负债)',
    out_of_stock_comp_micro_usd BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '抽中冻结的先挂缺货保证赔付底价(micro_usd，仅PREORDER_QUOTA>0)',
    item_snapshot_json          JSON            NOT NULL COMMENT '纯只读渲染与算箱静态快照JSON(delivery_mode/card_render_mode/front_image_url/back_image_url/shipping_billing_mode/slot_units/脱敏评级与系列卡号，严禁含internal_condition与证号)',
    disposed_ref                VARCHAR(96)     NOT NULL DEFAULT '' COMMENT '处分关联业务单据引用(如SELLBACK:<id>/BUYBACK:<id>/SHIP:<id>/EXPIRY:<id>)',
    disposed_at                 DATETIME(6)     NULL COMMENT '进入终态处分完成时间(UTC)',
    version                     BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'vaultdisp乐观锁版本号(每次状态或释库位翻转+1)',
    is_delete                   TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(资产账本表，业务层严禁软删)',
    create_by                   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by                   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '入库时间(UTC)',
    updated_at                  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_vault_item_no (item_no),
    UNIQUE KEY uq_vault_draw_nonce (source_draw_id, draw_nonce),
    KEY idx_vault_owner_status_cursor (site_code, owner_user_id, status, is_delete, id DESC),
    KEY idx_vault_owner_filter (site_code, owner_user_id, status, ip_code, sku_type, tier_code, id DESC),
    KEY idx_vault_owner_fmv (site_code, owner_user_id, status, frozen_fmv_minor DESC, id DESC),
    KEY idx_vault_ship_deadline (status, ship_expired, ship_deadline_at),
    CONSTRAINT chk_vault_ticket       CHECK (ticket_no >= 1 AND ticket_no <= 100000000),
    CONSTRAINT chk_vault_quota_rev    CHECK (
        (supply_source = 'IN_VAULT' AND quota_revision = 0)
        OR (supply_source = 'PREORDER_QUOTA' AND quota_revision > 0)
    ),
    CONSTRAINT chk_vault_hold_mutex   CHECK (
        holds_physical_stock IN (0, 1)
        AND holds_preorder_quota IN (0, 1)
        AND NOT (holds_physical_stock = 1 AND holds_preorder_quota = 1)
    ),
    CONSTRAINT chk_vault_unlock_flag  CHECK (release_unlocked IN (0, 1)),
    CONSTRAINT chk_vault_ship_expired CHECK (ship_expired IN (0, 1)),
    CONSTRAINT chk_vault_amounts      CHECK (frozen_fmv_minor > 0),
    CONSTRAINT chk_vault_is_del       CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_vault_user          FOREIGN KEY (owner_user_id)          REFERENCES bd_users(id),
    CONSTRAINT fk_vault_sku           FOREIGN KEY (sku_id)                 REFERENCES bd_skus(id),
    CONSTRAINT fk_vault_wh            FOREIGN KEY (warehouse_id)           REFERENCES bd_warehouses(id),
    CONSTRAINT fk_vault_draw          FOREIGN KEY (source_draw_id)         REFERENCES br_pack_draw_orders(id),
    CONSTRAINT fk_vault_pool          FOREIGN KEY (source_pool_version_id) REFERENCES bd_pool_versions(id),
    CONSTRAINT fk_vault_seed          FOREIGN KEY (fairness_seed_id)       REFERENCES bd_user_fairness_seeds(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家藏品资产主表(冻结契约估值、互斥释库位、高频筛选列与0 JOIN渲染快照)';

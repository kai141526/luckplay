-- 0007a_s3_3_sellback_orders.up.sql
-- S3.3: 藏品卖回积分主订单表与明细表（主从两表防大批量 JSON 膨胀，数据库层硬锁单卡永不重复卖回）
-- 金额口径：所有 *_minor 字段均为最小货币单位整数(含小数，如 THB 199.50 存为 19950)

-- 1. 藏品卖回积分主订单表（极瘦行、0 大字段，支撑 Buyback 订单页 0 JOIN 游标秒查）
CREATE TABLE br_sellback_orders (
    id                           BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    order_no                     VARCHAR(40)     NOT NULL COMMENT '对外可读卖回订单号(如SBK20261223XXXXXXXX，全局唯一)',
    site_code                    VARCHAR(16)     NOT NULL COMMENT '所属站点编码(单币隔离)',
    user_id                      BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    item_count                   SMALLINT UNSIGNED NOT NULL COMMENT '本次批量卖回藏品张数(严格1~200)',
    currency                     CHAR(3)         NOT NULL COMMENT '结算站点本币ISO代码(如THB/MYR/USD)',
    total_fmv_minor              BIGINT UNSIGNED NOT NULL COMMENT '本次卖回藏品冻结FMV合计本币金额(最小货币单位整数含小数，>0)',
    total_credit_minor           BIGINT UNSIGNED NOT NULL COMMENT '本次实际入账钱包合计本币金额(最小货币单位整数含小数，>0)',
    paid_credit_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '退回PAID实付桶的本币金额(最小货币单位整数，绝不增加fresh_paid)',
    free_credit_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '退回FREE已解锁赠金桶的本币金额(最小货币单位整数)',
    free_locked_credit_minor     BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '退回FREE_LOCKED未解锁体验金桶的本币金额(最小货币单位整数，绝不洗桶)',
    total_credit_micro_usd       BIGINT UNSIGNED NOT NULL COMMENT '本次入账合计美元基准估值(micro_usd，1USD=1000000，>0)',
    fx_rate_snapshot_id          BIGINT UNSIGNED NULL COMMENT '关联汇率版本快照ID(关联cnf_fx_rate_versions.id，可空)',
    cover_sku_name               VARCHAR(255)    NOT NULL COMMENT '折叠列表态展示的首张代表卡规范英文名(0 JOIN)',
    cover_front_image_url        VARCHAR(512)    NOT NULL DEFAULT '' COMMENT '折叠列表态展示的首张代表卡正面相对路径(perm/...，0 JOIN)',
    idempotency_key              VARCHAR(128)    NOT NULL COMMENT '客户端卖回幂等键(同用户唯一，防并发重放与重复入账)',
    is_delete                    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变交易表，业务层严禁软删)',
    create_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>，禁存明文PII)',
    update_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '卖回入账时间(UTC)',
    updated_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sellback_order_no (order_no),
    UNIQUE KEY uq_sellback_user_idem (user_id, idempotency_key),
    KEY idx_sellback_user_cursor (site_code, user_id, is_delete, id DESC),
    CONSTRAINT chk_sellback_item_count CHECK (item_count >= 1 AND item_count <= 200),
    CONSTRAINT chk_sellback_amounts    CHECK (
        total_fmv_minor > 0
        AND total_credit_minor > 0
        AND total_credit_micro_usd > 0
        AND paid_credit_minor + free_credit_minor + free_locked_credit_minor = total_credit_minor
    ),
    CONSTRAINT chk_sellback_is_del     CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sellback_user        FOREIGN KEY (user_id) REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家藏品卖回积分主订单表(极瘦行0 JOIN列表，严格按血统分桶回账)';

-- 2. 藏品卖回积分订单明细表（每张卖回藏品 1 行，展开详情按需分页，UNIQUE(vault_item_id) 防双卖）
CREATE TABLE br_sellback_order_items (
    id                 BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    sellback_order_id  BIGINT UNSIGNED NOT NULL COMMENT '所属卖回主订单ID(关联br_sellback_orders.id)',
    vault_item_id      BIGINT UNSIGNED NOT NULL COMMENT '关联藏品主键ID(关联br_vault_items.id，全局唯一硬锁单卡不可重复卖回)',
    item_no            VARCHAR(40)     NOT NULL COMMENT '冗余藏品对外可读编号(供明细0 JOIN展示)',
    sku_id             BIGINT UNSIGNED NOT NULL COMMENT '关联商品主键ID(bd_skus.id)',
    sku_name           VARCHAR(255)    NOT NULL COMMENT '冗余冻结商品名(供明细0 JOIN展示)',
    ip_code            VARCHAR(32)     NOT NULL COMMENT '冗余冻结IP编码',
    sku_type           ENUM('RAW_CARD','GRADED_CARD','STANDARD_CARD','SEALED_PACK','SEALED_BOX','SEALED_CASE') NOT NULL COMMENT '冗余冻结商品形态',
    tier_code          VARCHAR(32)     NOT NULL COMMENT '冗余冻结中奖档位编码',
    origin_lineage     ENUM('PAID','FREE_POST_TOPUP','FREE_LOCKED') NOT NULL COMMENT '该卡资金血统(决定退回的目标钱包桶)',
    currency           CHAR(3)         NOT NULL COMMENT '结算本币ISO代码',
    frozen_fmv_minor   BIGINT UNSIGNED NOT NULL COMMENT '该卡冻结FMV本币金额(最小货币单位整数含小数，>0)',
    credit_minor       BIGINT UNSIGNED NOT NULL COMMENT '该卡实际卖回入账本币金额(最小货币单位整数含小数，>0)',
    item_snapshot_json JSON            NOT NULL COMMENT '单卡极轻只读渲染快照JSON(仅含公开渲染字段，绝不含internal_condition与证号)',
    is_delete          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变交易明细表禁软删)',
    create_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>，禁存明文PII)',
    update_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sellback_item_vault (vault_item_id),
    KEY idx_sellback_items_order (sellback_order_id, id ASC),
    CONSTRAINT chk_sellback_item_amt    CHECK (frozen_fmv_minor > 0 AND credit_minor > 0),
    CONSTRAINT chk_sellback_item_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sellback_item_order   FOREIGN KEY (sellback_order_id) REFERENCES br_sellback_orders(id),
    CONSTRAINT fk_sellback_item_vault   FOREIGN KEY (vault_item_id)     REFERENCES br_vault_items(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家藏品卖回积分订单明细表(单卡只读快照与唯一防重卖约束)';

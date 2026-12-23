-- 0008_s4_1_payout_accounts.up.sql
-- S4.1: 玩家零 PII 统一收款账户主表、折现不可变锁价报价单表
-- 严格遵守 T0-1 锁序、T0-2 零浮点、T0-3 原路退本、T0-6 零明文 PII、蓝图 §1.4/§1.5/§1.6 规范

CREATE TABLE bd_user_payout_accounts (
    id                 BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID(遵循T0-1第2层按id ASC加锁)',
    site_code          VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code，单币隔离)',
    user_id            BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    rail               ENUM('FIAT','CRYPTO_USDT') NOT NULL COMMENT '收款轨道：FIAT本地法币 CRYPTO_USDT稳定币',
    channel_code       VARCHAR(32)     NOT NULL COMMENT '收款渠道编码(如TH_PROMPTPAY/TH_BANK/USDT_TRC20/USDT_BEP20)',
    bank_code          VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '银行或电子钱包机构代码(仅FIAT使用，如KBANK/SCB/PROMPTPAY，严禁存明文姓名)',
    network            VARCHAR(16)     NULL COMMENT '链网络标识(仅CRYPTO_USDT必填：TRC20/BEP20，FIAT为NULL)',
    masked_label       VARCHAR(96)     NOT NULL COMMENT '前端展示脱敏标签(如KBANK ****4821 或 TRC20 TQn9***x8Kp，严禁含完整账号或持卡人姓名)',
    dest_hmac          CHAR(64)        NOT NULL COMMENT '规范化收款目标HMAC-SHA256摘要(64位小写Hex，全局唯一拦截跨账号女巫绑定)',
    provider_token_ref VARCHAR(255)    NOT NULL COMMENT '受限通道令牌或加密引用(供Zone3代付使用，Zone2核心库零明文PII)',
    is_default         TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否该轨道默认收款账户：0否 1是',
    status             ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE' COMMENT '账户状态：ACTIVE有效可用 DISABLED已解绑停用(同用户可重新激活，不同用户永久拦截)',
    version            BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>，禁存明文PII)',
    update_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_payout_acc_dest_hmac (dest_hmac),
    KEY idx_payout_acc_user_rail (site_code, user_id, rail, status, is_delete, id DESC),
    CONSTRAINT chk_payout_acc_network CHECK (
        (rail = 'FIAT' AND network IS NULL)
        OR (rail = 'CRYPTO_USDT' AND network IN ('TRC20', 'BEP20'))
    ),
    CONSTRAINT chk_payout_acc_default CHECK (is_default IN (0, 1)),
    CONSTRAINT chk_payout_acc_is_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_payout_acc_site     FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_payout_acc_user     FOREIGN KEY (user_id)   REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家统一零PII收款账户表(合并法币银行/电子钱包与USDT，每轨最多5个有效账户)';

CREATE TABLE br_cashout_quotes (
    id                  BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID(对外作为quote_id)',
    site_code           VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id             BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID',
    currency            CHAR(3)         NOT NULL COMMENT '折现结算站点本币ISO代码',
    fx_rate_snapshot_id BIGINT UNSIGNED NOT NULL COMMENT '报价锁定的汇率与通道费版本ID(关联cnf_fx_rate_versions.id)',
    policy_version      BIGINT UNSIGNED NOT NULL COMMENT '报价锁定的站点CASHOUT策略版本号',
    item_count          INT UNSIGNED    NOT NULL COMMENT '本报价包含的藏品件数(1~200)',
    gross_minor         BIGINT UNSIGNED NOT NULL COMMENT '整单折现毛额本币整数(选定藏品compiled_max_cash_minor之和)',
    gross_micro_usd     BIGINT UNSIGNED NOT NULL COMMENT '整单折现毛额美元基准估值(micro_usd，1USD=1000000)',
    total_fee_minor     BIGINT UNSIGNED NOT NULL COMMENT '1~2条leg合计通道手续费本币整数(拆双轨两费全收)',
    total_net_minor     BIGINT UNSIGNED NOT NULL COMMENT '整单预计实收净额本币整数(gross_minor - total_fee_minor)',
    leg_count           TINYINT UNSIGNED NOT NULL COMMENT '拆单打款腿数量(严格1或2)',
    quote_digest        CHAR(64)        NOT NULL COMMENT '报价不可变防篡改SHA-256摘要(覆盖用户/藏品/汇率/腿明细/费用/收款目标)',
    payload_json        JSON            NOT NULL COMMENT '冻结的完整报价快照JSON(vault_item_ids与1~2条leg明细，零明文PII)',
    status              ENUM('ACTIVE','CONSUMED','EXPIRED') NOT NULL DEFAULT 'ACTIVE' COMMENT '报价状态：ACTIVE有效待下单 CONSUMED已建单核销 EXPIRED已过期',
    expires_at          DATETIME(6)     NOT NULL COMMENT '报价与锁价截止时间(UTC)',
    consumed_order_id   BIGINT UNSIGNED NULL COMMENT '核销该报价生成的折现订单ID',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(usr:<public_uid>)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    KEY idx_cashout_quotes_user (site_code, user_id, status, expires_at),
    CONSTRAINT chk_cashout_quote_legs   CHECK (leg_count IN (1, 2)),
    CONSTRAINT chk_cashout_quote_amt    CHECK (item_count >= 1 AND gross_minor > 0 AND gross_micro_usd > 0 AND total_net_minor > 0 AND total_fee_minor + total_net_minor = gross_minor),
    CONSTRAINT chk_cashout_quote_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_cashout_quote_site    FOREIGN KEY (site_code)           REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_cashout_quote_user    FOREIGN KEY (user_id)             REFERENCES bd_users(id),
    CONSTRAINT fk_cashout_quote_fx      FOREIGN KEY (fx_rate_snapshot_id) REFERENCES cnf_fx_rate_versions(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='藏品折现不可变锁价报价单表(建单时一次性校验quote_digest与实时费率并核销)';

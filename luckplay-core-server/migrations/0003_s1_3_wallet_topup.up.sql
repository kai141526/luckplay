-- 0003_s1_3_wallet_topup.up.sql
-- S1.3 三桶钱包、原路退本水位线、充值尝试单、全站/分轨偿付储备、托管预算池与 Outbox 发件箱

CREATE TABLE br_wallet_accounts (
    user_id                       BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '玩家主键ID(1对1关联bd_users.id，遵循T0-1全局锁序)',
    site_code                     VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code，单币隔离)',
    currency                      CHAR(3)         NOT NULL COMMENT '钱包结算币种ISO代码(如THB/MYR/USD)',
    paid_balance_minor            BIGINT          NOT NULL DEFAULT 0 COMMENT 'PAID实付桶余额(最小货币整数单位，>=0)',
    paid_balance_micro_usd        BIGINT          NOT NULL DEFAULT 0 COMMENT 'PAID实付桶基准估值(micro_usd，1USD=1000000，>=0)',
    free_balance_minor            BIGINT          NOT NULL DEFAULT 0 COMMENT 'FREE已解锁赠金桶余额(最小货币整数单位，>=0)',
    free_balance_micro_usd        BIGINT          NOT NULL DEFAULT 0 COMMENT 'FREE已解锁赠金桶基准估值(micro_usd，>=0)',
    free_locked_balance_minor     BIGINT          NOT NULL DEFAULT 0 COMMENT 'FREE_LOCKED未解锁体验金桶余额(最小货币整数单位，禁与PAID/FREE混扣，>=0)',
    free_locked_balance_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT 'FREE_LOCKED未解锁体验金桶基准估值(micro_usd，>=0)',
    fresh_paid_remaining_minor    BIGINT          NOT NULL DEFAULT 0 COMMENT '合格外部实付剩余额度(最小货币整数单位，仅合格充值递增、卖回绝不递增，>=0)',
    version                       BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号(每次变动+1)',
    is_delete                     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by                     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by                     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    created_at                    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_wallet_accounts_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_wallet_accounts_nonneg CHECK (
        paid_balance_minor >= 0 AND paid_balance_micro_usd >= 0 AND
        free_balance_minor >= 0 AND free_balance_micro_usd >= 0 AND
        free_locked_balance_minor >= 0 AND free_locked_balance_micro_usd >= 0 AND
        fresh_paid_remaining_minor >= 0
    ),
    KEY idx_br_wallet_accounts_site (site_code, is_delete, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家三桶闭环可玩钱包账户表(前端仅展示单一合并总余额，禁直提)';

CREATE TABLE br_wallet_lot_entries (
    id                  BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code           VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id             BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    entry_type          VARCHAR(32)     NOT NULL COMMENT '流水业务类型：TOPUP_PAID充值入账/FIRST_DEPOSIT_UNLOCK首充解锁迁移/PACK_DRAW开包扣款/SELLBACK_CREDIT卖回入账/COMPENSATION缺货补偿',
    bucket              ENUM('PAID','FREE','FREE_LOCKED') NOT NULL COMMENT '变动资金桶：PAID实付/FREE已解锁赠金/FREE_LOCKED未解锁体验金',
    direction           ENUM('CREDIT','DEBIT') NOT NULL COMMENT '记账方向：CREDIT入账 DEBIT扣减',
    currency            CHAR(3)         NOT NULL COMMENT '流水币种ISO代码',
    amount_minor        BIGINT          NOT NULL COMMENT '本次变动金额(最小货币整数单位，严格>0)',
    amount_micro_usd    BIGINT          NOT NULL COMMENT '本次变动基准估值(micro_usd，严格>0)',
    balance_after_minor BIGINT          NOT NULL COMMENT '本次变动后该桶余额(最小货币整数单位，>=0)',
    fx_rate_snapshot_id BIGINT UNSIGNED NULL COMMENT '关联汇率版本快照ID(关联cnf_fx_rate_versions.id，可空)',
    ref_type            VARCHAR(32)     NOT NULL COMMENT '关联业务单据类型(如PAYMENT_ATTEMPT/PACK_DRAW_ORDER/VAULT_ITEM)',
    ref_id              VARCHAR(64)     NOT NULL COMMENT '关联业务单据标识',
    idempotency_key     VARCHAR(128)    NOT NULL COMMENT '全局唯一幂等键(防重复记账，永久不可复用)',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变账本表，业务层严禁软删)',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_wallet_lot_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_wallet_lot_amt CHECK (amount_minor > 0 AND amount_micro_usd > 0 AND balance_after_minor >= 0),
    UNIQUE KEY uq_br_wallet_lot_idem (idempotency_key),
    KEY idx_br_wallet_lot_user_cursor (site_code, user_id, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家钱包不可变资金流水账表(只增不改不删，支持双币审计)';

CREATE TABLE br_user_rail_net_deposits (
    user_id                      BIGINT UNSIGNED NOT NULL COMMENT '玩家主键ID(关联bd_users.id)',
    rail                         ENUM('FIAT','CRYPTO_USDT') NOT NULL COMMENT '资金轨道：FIAT本地法币 CRYPTO_USDT稳定币',
    site_code                    VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    currency                     CHAR(3)         NOT NULL COMMENT '本币ISO代码',
    cooling_minor                BIGINT          NOT NULL DEFAULT 0 COMMENT '冷却期未成熟净充值本金(最小货币整数单位，>=0)',
    settled_remaining_minor      BIGINT          NOT NULL DEFAULT 0 COMMENT '已成熟待原路退本剩余水位(最小货币整数单位，>=0)',
    settled_remaining_micro_usd  BIGINT          NOT NULL DEFAULT 0 COMMENT '已成熟待原路退本剩余水位基准估值(micro_usd，>=0)',
    inflight_reserved_minor      BIGINT          NOT NULL DEFAULT 0 COMMENT '在途折现单已预占主轨水位(最小货币整数单位，>=0)',
    inflight_reserved_micro_usd  BIGINT          NOT NULL DEFAULT 0 COMMENT '在途折现单已预占主轨水位基准估值(micro_usd，>=0)',
    chargeback_deficit_minor     BIGINT          NOT NULL DEFAULT 0 COMMENT '拒付/撤单产生的本金赤字(最小货币整数单位，优先吸收后续充值，>=0)',
    chargeback_deficit_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT '拒付/撤单产生的本金赤字基准估值(micro_usd，>=0)',
    version                      BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete                    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (user_id, rail),
    CONSTRAINT chk_br_rail_net_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_rail_net_nonneg CHECK (
        cooling_minor >= 0 AND settled_remaining_minor >= 0 AND settled_remaining_micro_usd >= 0 AND
        inflight_reserved_minor >= 0 AND inflight_reserved_micro_usd >= 0 AND
        chargeback_deficit_minor >= 0 AND chargeback_deficit_micro_usd >= 0
    ),
    KEY idx_br_rail_net_site (site_code, rail, is_delete)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家分轨净充值原路退本水位线表(按user_id+rail隔离法币与USDT本金)';

CREATE TABLE br_user_rail_net_deposit_events (
    id               BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code        VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id          BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID',
    rail             ENUM('FIAT','CRYPTO_USDT') NOT NULL COMMENT '资金轨道：FIAT本地法币 CRYPTO_USDT稳定币',
    event_type       VARCHAR(32)     NOT NULL COMMENT '水位事件类型：DEPOSIT_COOLDOWN入冷却/DEPOSIT_MATURED成熟/LEG_RESERVED折现预占/LEG_RELEASED释放/LEG_SETTLED清偿/CHARGEBACK_REVERSAL拒付冲回',
    currency         CHAR(3)         NOT NULL COMMENT '币种ISO代码',
    amount_minor     BIGINT          NOT NULL COMMENT '变动金额(最小货币整数单位，>0)',
    amount_micro_usd BIGINT          NOT NULL COMMENT '变动基准估值(micro_usd，>=0)',
    ref_type         VARCHAR(32)     NOT NULL COMMENT '关联业务单据类型',
    ref_id           VARCHAR(64)     NOT NULL COMMENT '关联业务单据标识',
    idempotency_key  VARCHAR(128)    NOT NULL COMMENT '全局唯一幂等键(防重复记账)',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变历史表禁软删)',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_rail_ev_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_rail_ev_amt CHECK (amount_minor > 0 AND amount_micro_usd >= 0),
    UNIQUE KEY uq_br_rail_ev_idem (idempotency_key),
    KEY idx_br_rail_ev_user (site_code, user_id, rail, id DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家分轨净充值水位线变更流水表(不可变审计账)';

CREATE TABLE br_payment_attempts (
    id                  BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    attempt_no          VARCHAR(40)     NOT NULL COMMENT '对外可读支付单号(如PAYxxxxxxxx，供收银台与对账使用，全局唯一)',
    site_code           VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id             BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID',
    purpose             ENUM('TOPUP','SHIPPING_FEE') NOT NULL DEFAULT 'TOPUP' COMMENT '支付用途：TOPUP钱包充值 SHIPPING_FEE运费支付(预留S5.3复用，运费不算首充)',
    rail                ENUM('FIAT','CRYPTO_USDT') NOT NULL COMMENT '支付轨道：FIAT法币 CRYPTO_USDT稳定币',
    channel_code        VARCHAR(32)     NOT NULL COMMENT '支付渠道编码(如TH_PROMPTPAY/USDT_TRC20/USDT_BEP20)',
    provider_code       VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '外部通道商编码(如MOCK_PAYIN/TH_PSP)',
    provider_order_no   VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '外部通道返回的预下单号',
    provider_tx_id      VARCHAR(128)    NULL COMMENT '外部通道终态交易流水号(结合provider_code全局唯一防重回调)',
    idempotency_key     VARCHAR(128)    NOT NULL COMMENT '客户端下单幂等键(同一用户+用途+幂等键唯一)',
    fx_rate_snapshot_id BIGINT UNSIGNED NULL COMMENT '锁定的15分钟汇率版本ID(关联cnf_fx_rate_versions.id)',
    wire_currency       CHAR(3)         NOT NULL COMMENT '外部实付币种ISO代码(如THB/USD)',
    wire_amount_minor   BIGINT          NOT NULL COMMENT '外部通道应收整数金额(最小货币整数单位，>0)',
    credit_currency     CHAR(3)         NOT NULL COMMENT '站内入账币种ISO代码(与玩家home_currency一致)',
    credit_amount_minor BIGINT          NOT NULL COMMENT '站内钱包应入整数金额(最小货币整数单位，>0)',
    frozen_micro_usd    BIGINT          NOT NULL COMMENT '锁汇冻结的全局基准估值(micro_usd，>0)',
    fee_minor           BIGINT          NOT NULL DEFAULT 0 COMMENT '预估/实收通道手续费(最小货币整数单位，>=0)',
    status              ENUM('INITIATED','PENDING_PAY','SETTLED','FAILED','EXPIRED','LATE_PAID_REFUND_PENDING','AMOUNT_MISMATCH_HOLD') NOT NULL DEFAULT 'INITIATED' COMMENT '支付单状态：INITIATED已建单/PENDING_PAY待支付/SETTLED已入账/FAILED失败/EXPIRED超时/LATE_PAID_REFUND_PENDING超时迟付待退/AMOUNT_MISMATCH_HOLD金额不符挂起',
    cashier_url         VARCHAR(512)    NOT NULL DEFAULT '' COMMENT '外部收银台跳转链接',
    pay_expires_at      DATETIME(6)     NOT NULL COMMENT '支付及锁汇截止时间(UTC，默认下单+15分钟)',
    paid_at             DATETIME(6)     NULL COMMENT '外部通道回报实付时间(UTC)',
    settled_at          DATETIME(6)     NULL COMMENT 'Zone2完成落账时间(UTC)',
    failure_reason      VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '失败/挂起原因说明',
    version             BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_pay_att_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_pay_att_amt CHECK (wire_amount_minor > 0 AND credit_amount_minor > 0 AND frozen_micro_usd > 0 AND fee_minor >= 0),
    CONSTRAINT chk_br_pay_att_prov_tx CHECK (provider_tx_id IS NULL OR provider_tx_id <> ''),
    CONSTRAINT chk_br_pay_att_settled_prov CHECK (status <> 'SETTLED' OR (provider_code <> '' AND provider_tx_id IS NOT NULL)),
    UNIQUE KEY uq_br_pay_att_no (attempt_no),
    UNIQUE KEY uq_br_pay_att_idem (user_id, purpose, idempotency_key),
    UNIQUE KEY uq_br_pay_att_provider_tx (provider_code, provider_tx_id),
    KEY idx_br_pay_att_user_cursor (site_code, user_id, purpose, is_delete, id DESC),
    KEY idx_br_pay_att_status_exp (status, pay_expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='支付尝试与锁汇快照表(承接钱包充值与运费支付，支持单表游标查询与幂等防重)';

CREATE TABLE br_treasury_solvency (
    site_code                             VARCHAR(16)     NOT NULL PRIMARY KEY COMMENT '站点编码(按国家独立核算110% Cover，遵循T0-1锁序)',
    unencumbered_reserve_micro_usd        BIGINT          NOT NULL DEFAULT 0 COMMENT '无负担现金储备余额(micro_usd，>=0)',
    eligible_kept_ceiling_micro_usd       BIGINT          NOT NULL DEFAULT 0 COMMENT '可折现藏品现金负债上限(micro_usd，>=0)',
    locked_promo_ceiling_micro_usd        BIGINT          NOT NULL DEFAULT 0 COMMENT '未解锁体验金藏品潜在负债上限(micro_usd，>=0)',
    order_pre_reserved_micro_usd          BIGINT          NOT NULL DEFAULT 0 COMMENT '开包事务预占最坏负债增量(micro_usd，>=0)',
    inflight_payouts_micro_usd            BIGINT          NOT NULL DEFAULT 0 COMMENT '在途折现代付负债(micro_usd，>=0)',
    hold_payables_micro_usd               BIGINT          NOT NULL DEFAULT 0 COMMENT '缺货/异常挂起应付款负债(micro_usd，>=0)',
    unprocured_futures_exposure_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT '先挂未采购敞口负债(micro_usd，>=0)',
    reconcile_only                        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '对账只读冻结标记：0正常 1仅对账冻结全部资金写操作',
    version                               BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete                             TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by                             VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by                             VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_solvency_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_solvency_reconcile CHECK (reconcile_only IN (0, 1)),
    CONSTRAINT chk_br_solvency_nonneg CHECK (
        unencumbered_reserve_micro_usd >= 0 AND eligible_kept_ceiling_micro_usd >= 0 AND
        locked_promo_ceiling_micro_usd >= 0 AND order_pre_reserved_micro_usd >= 0 AND
        inflight_payouts_micro_usd >= 0 AND hold_payables_micro_usd >= 0 AND
        unprocured_futures_exposure_micro_usd >= 0
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='全站原子偿付能力总账表(支撑T0-2全站110% Cover强校验)';

CREATE TABLE br_rail_cover_buckets (
    site_code                      VARCHAR(16)     NOT NULL COMMENT '站点编码',
    rail                           ENUM('FIAT','CRYPTO_USDT') NOT NULL COMMENT '资金轨道：FIAT法币 CRYPTO_USDT稳定币',
    unencumbered_reserve_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT '该轨道无负担储备余额(micro_usd，>=0)',
    committed_liability_micro_usd  BIGINT          NOT NULL DEFAULT 0 COMMENT '该轨道已承诺现金负债(micro_usd，>=0)',
    version                        BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete                      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by                      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by                      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (site_code, rail),
    CONSTRAINT chk_br_rail_cover_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_rail_cover_nonneg CHECK (unencumbered_reserve_micro_usd >= 0 AND committed_liability_micro_usd >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='站点分轨偿付储备桶表(支撑T0-2双轨110% Cover强校验)';

CREATE TABLE br_treasury_escrow_pools (
    pool_code              VARCHAR(64)     NOT NULL PRIMARY KEY COMMENT '托管预算池唯一编码(如TH_PROMO_BONUS_2026Q4，遵循T0-1锁序)',
    site_code              VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    currency               CHAR(3)         NOT NULL COMMENT '预算池币种ISO代码',
    budget_total_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT '预算总额(micro_usd，>=0)',
    reserved_micro_usd     BIGINT          NOT NULL DEFAULT 0 COMMENT '已预占未核销金额(micro_usd，>=0)',
    consumed_micro_usd     BIGINT          NOT NULL DEFAULT 0 COMMENT '已正式核销金额(micro_usd，>=0)',
    status                 ENUM('ACTIVE','PAUSED','CLOSED') NOT NULL DEFAULT 'ACTIVE' COMMENT '预算池状态：ACTIVE启用 PAUSED暂停 CLOSED关闭',
    version                BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete              TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_escrow_pool_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_escrow_pool_nonneg CHECK (
        budget_total_micro_usd >= 0 AND reserved_micro_usd >= 0 AND consumed_micro_usd >= 0 AND
        reserved_micro_usd + consumed_micro_usd <= budget_total_micro_usd
    ),
    KEY idx_br_escrow_pool_site (site_code, status, is_delete)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='活动与赠金托管预算池表(隔离营销赠金敞口，防超发)';

CREATE TABLE br_treasury_escrow_reservations (
    id               BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    pool_code        VARCHAR(64)     NOT NULL COMMENT '所属托管预算池编码(关联br_treasury_escrow_pools.pool_code)',
    site_code        VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id          BIGINT UNSIGNED NOT NULL COMMENT '受益玩家主键ID',
    ref_type         VARCHAR(32)     NOT NULL COMMENT '关联业务类型(如TOPUP_BONUS/WEEKLY_CHECKIN/REDEEM_CODE)',
    ref_id           VARCHAR(64)     NOT NULL COMMENT '关联业务单据标识',
    amount_micro_usd BIGINT          NOT NULL COMMENT '预占/核销金额(micro_usd，>0)',
    status           ENUM('RESERVED','CONSUMED','RELEASED') NOT NULL DEFAULT 'RESERVED' COMMENT '预占状态：RESERVED已预占 CONSUMED已核销 RELEASED已释放',
    idempotency_key  VARCHAR(128)    NOT NULL COMMENT '全局唯一幂等键(防重复扣减预算池)',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_escrow_res_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_br_escrow_res_amt CHECK (amount_micro_usd > 0),
    UNIQUE KEY uq_br_escrow_res_idem (idempotency_key),
    KEY idx_br_escrow_res_pool (pool_code, status, is_delete, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='托管预算池预占与核销明细表';

CREATE TABLE br_outbox_events (
    id              BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code       VARCHAR(16)     NOT NULL DEFAULT '' COMMENT '所属站点编码(全局事件为空串)',
    aggregate_type  VARCHAR(64)     NOT NULL COMMENT '聚合根类型(如PAYMENT_ATTEMPT/PACK_DRAW/BUYBACK_ORDER)',
    aggregate_id    VARCHAR(64)     NOT NULL COMMENT '聚合根标识',
    event_type      VARCHAR(64)     NOT NULL COMMENT '领域事件类型(如TOPUP_SETTLED/PACK_DRAWN/CASHOUT_PAID)',
    idempotency_key VARCHAR(128)    NOT NULL COMMENT '全局唯一事件幂等键(防重复埋点)',
    payload_json    JSON            NOT NULL COMMENT '事件载荷JSON(严禁包含明文PII)',
    occurred_at     DATETIME(6)     NOT NULL COMMENT '业务发生时间(UTC)',
    dispatched_at   DATETIME(6)     NULL COMMENT '扇出至br_event_deliveries完成时间(UTC，NULL待扇出)',
    is_delete       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变事件表禁软删)',
    create_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(禁存明文PII)',
    update_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_br_outbox_is_delete CHECK (is_delete IN (0, 1)),
    UNIQUE KEY uq_br_outbox_idem (idempotency_key),
    KEY idx_br_outbox_dispatch (dispatched_at, id),
    KEY idx_br_outbox_site_type (site_code, event_type, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='核心业务事务性事件发件箱主表(供S6事件中心扇出与宽表消费)';

-- 补充 S1.3 资金储备注资权限菜单种子(仅授权SUPER_ADMIN)
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2010, 2001, 'treasury_reserve_seed', 'treasury:reserve:write', 'ACTION', JSON_OBJECT('zh-Hans','注资偿付储备','zh-Hant','注資償付儲備','en','Seed Treasury Reserve'), '', 50, 1, 'sys:migration_0003', 'sys:migration_0003');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2010, 'sys:migration_0003', 'sys:migration_0003');

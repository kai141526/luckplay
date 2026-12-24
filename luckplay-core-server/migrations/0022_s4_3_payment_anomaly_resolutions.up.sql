-- 0022_s4_3_payment_anomaly_resolutions.up.sql
-- 入款异常单人工查证与原路退款核销归档表（零 ALTER TABLE 零侵入 br_payment_attempts）
-- 覆盖 LATE_PAID_REFUND_PENDING（超时迟到付款）与 AMOUNT_MISMATCH_HOLD（实付金额/币种不符挂起）的人工查证闭环

CREATE TABLE br_payment_anomaly_resolutions (
    id                           BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    payment_attempt_id           BIGINT UNSIGNED NOT NULL COMMENT '关联异常支付尝试单主键ID(关联br_payment_attempts.id，全局唯一防重复核销/双退)',
    attempt_no                   VARCHAR(40)     NOT NULL COMMENT '对外可读支付单号冗余快照(如PAYxxxxxxxx，便于0 JOIN审计排查)',
    site_code                    VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    anomaly_status_snapshot      ENUM('LATE_PAID_REFUND_PENDING','AMOUNT_MISMATCH_HOLD') NOT NULL COMMENT '核销前异常状态快照：LATE_PAID_REFUND_PENDING迟付待退 AMOUNT_MISMATCH_HOLD金额不符挂起',
    resolution_action            ENUM('MANUAL_REFUND_COMPLETED','FALSE_ALARM_CLOSED','DISPUTE_WRITEOFF') NOT NULL COMMENT '人工核销结论：MANUAL_REFUND_COMPLETED已完成原路退款 FALSE_ALARM_CLOSED原单查证未扣款误报关单 DISPUTE_WRITEOFF争议调账核销',
    refund_tx_ref                VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '第三方通道退款流水号或链上退款TxHash(MANUAL_REFUND_COMPLETED必填，禁存明文PII)',
    refund_currency              CHAR(3)         NOT NULL DEFAULT '' COMMENT '实退币种ISO代码(如THB/USD，与原单外部实付币种一致)',
    refund_amount_minor          BIGINT          NOT NULL DEFAULT 0 COMMENT '实退金额(最小货币整数单位，>=0；原路退款完成时严格>0)',
    resolution_note              VARCHAR(500)    NOT NULL COMMENT '财务/风控查证与核销说明(5~500字，禁存明文PII)',
    provider_query_snapshot_json JSON            NULL COMMENT '核销前经Zone 3原单查证返回的通道状态快照JSON(可空，禁存明文PII)',
    resolved_by_operator_id      BIGINT UNSIGNED NOT NULL COMMENT '执行核销的管理员主键ID(关联sys_operators.id)',
    resolved_at                  DATETIME(6)     NOT NULL COMMENT '完成核销结案时间(UTC)',
    is_delete                    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变核销留痕表禁软删)',
    create_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>，禁存明文PII)',
    update_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(禁存明文PII)',
    created_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_pay_anom_res_attempt (payment_attempt_id),
    KEY idx_pay_anom_res_site_time (site_code, resolved_at DESC, id DESC),
    KEY idx_pay_anom_res_attempt_no (attempt_no),
    CONSTRAINT chk_pay_anom_res_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_pay_anom_res_amt CHECK (refund_amount_minor >= 0),
    CONSTRAINT chk_pay_anom_res_refund_req CHECK (
        resolution_action <> 'MANUAL_REFUND_COMPLETED'
        OR (refund_tx_ref <> '' AND refund_currency <> '' AND refund_amount_minor > 0)
    ),
    CONSTRAINT fk_pay_anom_res_attempt FOREIGN KEY (payment_attempt_id) REFERENCES br_payment_attempts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='入款异常单人工查证与原路退款核销表(单笔异常单仅可核销一次，防止重复退款)';

-- 补充「异常单与退款查证」菜单种子（挂载在 2028「风控与折现审批」目录下，复用 cashout:read 与 cashout:reconcile 权限）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2109, 2028, 'anomaly_audit_page',   'cashout:read',      'MENU',   JSON_OBJECT('zh-Hans','异常单与退款查证','zh-Hant','異常單與退款查證','en','Anomaly & Refunds'), '/finance/anomaly-audit', 59, 1, 'sys:migration_0022', 'sys:migration_0022'),
    (2110, 2109, 'anomaly_resolve_act',  'cashout:reconcile', 'ACTION', JSON_OBJECT('zh-Hans','异常单原单查证与核销退款','zh-Hant','異常單原單查證與核銷退款','en','Query Provider & Resolve Anomaly'), '', 60, 1, 'sys:migration_0022', 'sys:migration_0022');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2109, 'sys:migration_0022', 'sys:migration_0022'),
    (1001, 2110, 'sys:migration_0022', 'sys:migration_0022'),
    (1003, 2109, 'sys:migration_0022', 'sys:migration_0022'),
    (1003, 2110, 'sys:migration_0022', 'sys:migration_0022'),
    (1005, 2109, 'sys:migration_0022', 'sys:migration_0022');

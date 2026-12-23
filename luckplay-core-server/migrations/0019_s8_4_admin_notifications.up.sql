-- 0019_s8_4_admin_notifications.up.sql
-- S8.4: Admin 固定顶栏与统一通知告警中心（复用扩展 sys_risk_alerts + 模板/个人已读/外部通道与探活/异步投递流水）
-- 规范：雪花主键id + 逻辑删除与操作人审计列 + 全中文COMMENT + UTC DATETIME(6) + 零明文PII/零明文密钥

-- 1. 增量扩展既有 sys_risk_alerts（100% 向后兼容 S1~S8 已写入告警与历史单测）
ALTER TABLE sys_risk_alerts
    ADD COLUMN template_code      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '命中的通知模板编码(空时按category回退匹配)' AFTER category,
    ADD COLUMN title_snapshot     VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '告警产生时渲染的默认标题快照(零明文PII)' AFTER ref_id,
    ADD COLUMN body_snapshot      TEXT            NULL                COMMENT '告警产生时渲染的默认正文快照(零明文PII)' AFTER title_snapshot,
    ADD COLUMN target_view        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT 'Admin深链跳转视图ID(如pack-studio/tcg-catalog/event-center)' AFTER body_snapshot,
    ADD COLUMN target_params_json JSON            NULL                COMMENT 'Admin深链定位参数JSON(如{"pack_id":"...","sku_id":"..."})' AFTER target_view,
    ADD COLUMN dedup_key          VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '冷却防刷去重键(同键在cooldown_sec内合并外部推送)' AFTER target_params_json,
    ADD COLUMN acked_by           BIGINT UNSIGNED NULL                COMMENT '认领跟进人管理员ID(sys_operators.id)' AFTER status,
    ADD COLUMN acked_at           DATETIME(6)     NULL                COMMENT '认领跟进时间(UTC)' AFTER acked_by,
    ADD COLUMN resolve_note       VARCHAR(500)    NOT NULL DEFAULT '' COMMENT '处理关闭闭环备注(全团队可见并记审计)' AFTER resolved_at,
    ADD KEY idx_sys_alerts_dedup (site_code, dedup_key, created_at DESC),
    ADD KEY idx_sys_alerts_sev_status (site_code, is_delete, severity, status, id DESC),
    ADD CONSTRAINT fk_sys_alerts_acked_by FOREIGN KEY (acked_by) REFERENCES sys_operators(id);

-- 2. Admin 后台通知模板与人群/通道配置表（系统预置编码与跳转视图锁定只读，超管可编辑三语/冷却/人群/通道）
CREATE TABLE sys_notification_templates (
    id                      BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    template_code           VARCHAR(64)     NOT NULL COMMENT '唯一通知模板编码(系统预置只读，如ORACLE_CRASH_STOP)',
    display_name            VARCHAR(128)    NOT NULL COMMENT '模板中文展示名称',
    severity                ENUM('INFO','WARN','CRITICAL') NOT NULL COMMENT '默认告警级别：INFO提示 WARN警告 CRITICAL严重熔断',
    target_view             VARCHAR(64)     NOT NULL COMMENT '预设Admin跳转视图ID(系统锁定只读，防配错跳空页)',
    allowed_vars_json       JSON            NOT NULL COMMENT '允许使用的占位符变量清单JSON数组(如["sku_code","drop_pct"])',
    title_i18n              JSON            NOT NULL COMMENT '三语标题模板JSON(zh-Hans/zh-Hant/en，纯文本占位符)',
    body_i18n               JSON            NOT NULL COMMENT '三语正文模板JSON(zh-Hans/zh-Hant/en，零玩家PII)',
    cooldown_sec            INT UNSIGNED    NOT NULL DEFAULT 300 COMMENT '同去重键外部推送冷却防刷秒数(默认300秒，借鉴Luka)',
    visible_roles_json      JSON            NOT NULL COMMENT '通知人群①：RBAC角色编码数组JSON(复用sys_roles，必含SUPER_ADMIN)',
    extra_operator_ids_json JSON            NOT NULL COMMENT '通知人群②：额外指定抄送管理员ID字符串数组JSON(跨岗补充，受站点白名单约束)',
    external_channels_json  JSON            NOT NULL COMMENT '同步外推的外部通道编码数组JSON(如["WHATSAPP","TELEGRAM"])',
    is_locked_enabled       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否强制开启不可停用：1锁定(严重熔断类) 0可停用',
    is_enabled              TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '模板启用状态：1启用 0停用',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uk_sys_notif_tpl_code (template_code),
    CONSTRAINT chk_sys_notif_tpl_locked  CHECK (is_locked_enabled IN (0, 1)),
    CONSTRAINT chk_sys_notif_tpl_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_sys_notif_tpl_delete  CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Admin后台通知与告警模板配置表';

-- 3. 管理员个人通知已读回执表（个人已读未读与团队OPEN/ACKED/RESOLVED彻底解耦）
CREATE TABLE sys_notification_reads (
    operator_id BIGINT UNSIGNED NOT NULL COMMENT '管理员ID(sys_operators.id)',
    alert_id    BIGINT UNSIGNED NOT NULL COMMENT '告警通知ID(sys_risk_alerts.id)',
    read_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '标记已读时间(UTC)',
    is_delete   TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0已读 1撤销恢复未读',
    create_by   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>)',
    update_by   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>)',
    created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (operator_id, alert_id),
    KEY idx_sys_notif_reads_alert (alert_id),
    CONSTRAINT chk_sys_notif_reads_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_notif_reads_op    FOREIGN KEY (operator_id) REFERENCES sys_operators(id),
    CONSTRAINT fk_sys_notif_reads_alert FOREIGN KEY (alert_id)    REFERENCES sys_risk_alerts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='管理员个人通知已读回执表';

-- 4. 外部手机/群推送通道配置表（预留WhatsApp/Telegram/Slack/飞书/邮件，严禁落库明文Secret）
CREATE TABLE sys_notification_channels (
    id               BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    channel_code     VARCHAR(32)     NOT NULL COMMENT '外部通道唯一编码(WHATSAPP/TELEGRAM/SLACK/LARK/EMAIL)',
    display_name     VARCHAR(128)    NOT NULL COMMENT '通道展示名称',
    provider_note    VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '对接方式与Zone3出口说明',
    adapter_mode     ENUM('RESERVED','MOCK_SANDBOX','LIVE') NOT NULL DEFAULT 'RESERVED' COMMENT '运行模式：RESERVED预留 MOCK_SANDBOX演练 LIVE实网',
    min_severity     ENUM('INFO','WARN','CRITICAL') NOT NULL DEFAULT 'WARN' COMMENT '允许外推的最低告警级别',
    target_summary   VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '接收群组或值班人脱敏备注(禁存完整手机号/密钥)',
    config_json      JSON            NOT NULL COMMENT '非敏感路由参数JSON(密钥统一托管于Zone 3环境变量/Secret)',
    is_enabled       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否启用外推：1启用 0停用(探活失败时自动回退为0)',
    health_status    ENUM('UNCHECKED','READY','UNAVAILABLE') NOT NULL DEFAULT 'UNCHECKED' COMMENT '通道健康态：UNCHECKED未检测 READY可用 UNAVAILABLE不可用',
    health_error     VARCHAR(500)    NOT NULL DEFAULT '' COMMENT '不可用或探活失败脱敏原因(如缺失环境变量名，禁含密钥值)',
    last_checked_at  DATETIME(6)     NULL COMMENT '最近一次环境与连通性探活时间(UTC)',
    last_test_at     DATETIME(6)     NULL COMMENT '最近一次测试推送时间(UTC)',
    last_test_status VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '最近测试状态(OK/MOCK_OK/FAILED)',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uk_sys_notif_ch_code (channel_code),
    CONSTRAINT chk_sys_notif_ch_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_sys_notif_ch_delete  CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Admin外部推送通道预留与健康态配置表';

-- 5. 外部通道异步投递与冷却合并流水表
CREATE TABLE sys_notification_dispatches (
    id            BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    alert_id      BIGINT UNSIGNED NOT NULL COMMENT '关联告警ID(sys_risk_alerts.id)',
    channel_code  VARCHAR(32)     NOT NULL COMMENT '外部通道编码(WHATSAPP/TELEGRAM/SLACK/LARK/EMAIL)',
    status        ENUM('PENDING','SENT','MOCK_SENT','COOLDOWN_DEDUPED','FAILED','SKIPPED') NOT NULL COMMENT '外推状态',
    attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已尝试外推次数',
    error_summary VARCHAR(500)    NOT NULL DEFAULT '' COMMENT '失败脱敏摘要(零密钥零PII)',
    sent_at       DATETIME(6)     NULL COMMENT '实际或模拟送达时间(UTC)',
    is_delete     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uk_sys_notif_disp_alert_ch (alert_id, channel_code),
    KEY idx_sys_notif_disp_ch_status (channel_code, status, id DESC),
    CONSTRAINT fk_sys_notif_disp_alert FOREIGN KEY (alert_id) REFERENCES sys_risk_alerts(id),
    CONSTRAINT chk_sys_notif_disp_delete CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Admin告警外部通道异步投递与冷却合并流水表';

-- 6. 预置 9 套高频业务与风控通知模板种子（84001~84009）
INSERT INTO sys_notification_templates (
    id, template_code, display_name, severity, target_view, allowed_vars_json,
    title_i18n, body_i18n, cooldown_sec, visible_roles_json, extra_operator_ids_json,
    external_channels_json, is_locked_enabled, is_enabled, create_by, update_by
) VALUES
    (84001, 'ORACLE_CRASH_STOP', '单卡行情暴跌熔断停池', 'CRITICAL', 'pack-studio',
     JSON_ARRAY('sku_code', 'sku_name', 'drop_pct', 'pack_name', 'pack_id', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【暴跌熔断】{{sku_name}} 触发暴跌保护，关联卡包已硬停',
         'zh-Hant', '【暴跌熔斷】{{sku_name}} 觸發暴跌保護，關聯卡包已硬停',
         'en', '[Crash Halt] {{sku_name}} triggered price-crash guard — pack halted'
     ),
     JSON_OBJECT(
         'zh-Hans', 'SKU {{sku_code}}（{{ref_id}}）触发夜间行情暴跌熔断（幅度 {{drop_pct}}），关联卡包 {{pack_name}} 已硬停并废止 30s 宽限窗，请核价后人工重上。',
         'zh-Hant', 'SKU {{sku_code}}（{{ref_id}}）觸發夜間行情暴跌熔斷（幅度 {{drop_pct}}），關聯卡包 {{pack_name}} 已硬停並廢止 30s 寬限窗，請核價後人工重上。',
         'en', 'SKU {{sku_code}} ({{ref_id}}) triggered crash guard ({{drop_pct}}). Affected pack {{pack_name}} was hard-halted with 30s grace revoked.'
     ),
     300, JSON_ARRAY('SUPER_ADMIN', 'SITE_OPS', 'RISK_APPROVER'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP', 'TELEGRAM'), 1, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84002, 'ORACLE_SURGE_HOLD', '单卡行情暴涨冻价/停先挂', 'WARN', 'ops-oracle',
     JSON_ARRAY('sku_code', 'sku_name', 'surge_pct', 'supply_mode', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【暴涨防护】{{sku_name}} 触发暴涨冻价/停先挂防护',
         'zh-Hant', '【暴漲防護】{{sku_name}} 觸發暴漲凍價/停先掛防護',
         'en', '[Surge Guard] {{sku_name}} triggered surge freeze/halt protection'
     ),
     JSON_OBJECT(
         'zh-Hans', 'SKU {{sku_code}}（{{ref_id}}）涨幅 {{surge_pct}} 触发暴涨对称防护（供货模式：{{supply_mode}}），已冻结旧核价并拦截先挂风险，请前往行情台核查凭证。',
         'zh-Hant', 'SKU {{sku_code}}（{{ref_id}}）漲幅 {{surge_pct}} 觸發暴漲對稱防護（供貨模式：{{supply_mode}}），已凍結舊核價並攔截先掛風險，請前往行情台核查憑證。',
         'en', 'SKU {{sku_code}} ({{ref_id}}) surged {{surge_pct}} ({{supply_mode}}). Previous FMV frozen, please review oracle evidence.'
     ),
     300, JSON_ARRAY('SUPER_ADMIN', 'SITE_OPS', 'RISK_APPROVER'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP'), 0, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84003, 'LOW_STOCK_STOP', '现货扣空触发卡包自动下架', 'CRITICAL', 'tcg-stock',
     JSON_ARRAY('sku_code', 'sku_name', 'remain_qty', 'pack_name', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【现货耗尽下架】{{sku_name}} 余量不足，关联卡包已停售',
         'zh-Hant', '【現貨耗盡下架】{{sku_name}} 餘量不足，關聯卡包已停售',
         'en', '[Stock-Out Halt] {{sku_name}} depleted — affected pack halted'
     ),
     JSON_OBJECT(
         'zh-Hans', '抽卡命中现货 {{sku_code}}（关联单/对象 {{ref_id}}）时可售余量不足（剩余 {{remain_qty}}），系统已原子回滚退款并自动硬停关联卡包，请补仓或修订卡池。',
         'zh-Hant', '抽卡命中現貨 {{sku_code}}（關聯單/對象 {{ref_id}}）時可售餘量不足（剩餘 {{remain_qty}}），系統已原子回滾退款並自動硬停關聯卡包，請補倉或修訂卡池。',
         'en', 'Draw hit depleted vault SKU {{sku_code}} (ref {{ref_id}}, remaining {{remain_qty}}). Order rolled back and pool halted.'
     ),
     180, JSON_ARRAY('SUPER_ADMIN', 'SITE_OPS', 'WAREHOUSE_OPS'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP', 'TELEGRAM'), 1, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84004, 'STRATEGY_A_UNSOLVABLE', '策略 A 夜间切版无解告警', 'CRITICAL', 'pack-studio',
     JSON_ARRAY('pack_id', 'pack_name', 'reason', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【切版无解】卡包 {{pack_name}} 无法满足 5.5% 毛利地板',
         'zh-Hant', '【切版無解】卡包 {{pack_name}} 無法滿足 5.5% 毛利地板',
         'en', '[Strategy A Unsolvable] Pack {{pack_name}} failed 5.5% margin floor'
     ),
     JSON_OBJECT(
         'zh-Hans', '卡包 {{pack_id}}（{{ref_id}}）夜间策略 A 重算失败：{{reason}}。系统已拒绝产出坏池，请人工调整售价或保底档配置。',
         'zh-Hant', '卡包 {{pack_id}}（{{ref_id}}）夜間策略 A 重算失敗：{{reason}}。系統已拒絕產出壞池，請人工調整售價或保底檔配置。',
         'en', 'Pack {{pack_id}} ({{ref_id}}) Strategy A rebalance failed: {{reason}}. No invalid pool hash was published.'
     ),
     600, JSON_ARRAY('SUPER_ADMIN', 'SITE_OPS'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP', 'TELEGRAM'), 1, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84005, 'PACK_AUTO_UNPUBLISHED', '卡包异常/人工紧急下架通知', 'WARN', 'pack-studio',
     JSON_ARRAY('pack_id', 'pack_name', 'operator_name', 'reason', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【卡包下架】{{pack_name}} 已停售下架',
         'zh-Hant', '【卡包下架】{{pack_name}} 已停售下架',
         'en', '[Pack Unpublished] {{pack_name}} has been taken offline'
     ),
     JSON_OBJECT(
         'zh-Hans', '卡包 {{pack_id}}（{{ref_id}}）已停售（操作人：{{operator_name}}，原因：{{reason}}），历史抽卡与公平验真快照保持不可变。',
         'zh-Hant', '卡包 {{pack_id}}（{{ref_id}}）已停售（操作人：{{operator_name}}，原因：{{reason}}），歷史抽卡與公平驗真快照保持不可變。',
         'en', 'Pack {{pack_id}} ({{ref_id}}) unpublished by {{operator_name}} ({{reason}}). Historical fairness proofs remain intact.'
     ),
     120, JSON_ARRAY('SUPER_ADMIN', 'SITE_OPS'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP'), 0, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84006, 'EVENT_DEAD_LETTER', '异步事件重试耗尽进入死信', 'WARN', 'event-center',
     JSON_ARRAY('event_type', 'business_no', 'consumer_name', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【事件死信】{{event_type}}（{{business_no}}）3 次重试失败',
         'zh-Hant', '【事件死信】{{event_type}}（{{business_no}}）3 次重試失敗',
         'en', '[Event Dead Letter] {{event_type}} ({{business_no}}) exhausted retries'
     ),
     JSON_OBJECT(
         'zh-Hans', '异步消费者 {{consumer_name}} 处理单号 {{business_no}}（投递ID {{ref_id}}）连续 3 次重试失败已转死信，请前往事件中心排查并手动重试。',
         'zh-Hant', '異步消費者 {{consumer_name}} 處理單號 {{business_no}}（投遞ID {{ref_id}}）連續 3 次重試失敗已轉死信，請前往事件中心排查並手動重試。',
         'en', 'Consumer {{consumer_name}} failed 3 retries for {{business_no}} (delivery {{ref_id}}) and entered DEAD_LETTER.'
     ),
     300, JSON_ARRAY('SUPER_ADMIN', 'SITE_OPS', 'FINANCE_VIEWER'), JSON_ARRAY(),
     JSON_ARRAY('TELEGRAM'), 0, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84007, 'COVER_RATIO_LOW', '资金偿付覆盖率跌破 110% 警报', 'CRITICAL', 'treasury',
     JSON_ARRAY('rail', 'cover_pct', 'site_code', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【偿付红线】{{site_code}} 站 {{rail}} 覆盖率降至 {{cover_pct}}',
         'zh-Hant', '【償付紅線】{{site_code}} 站 {{rail}} 覆蓋率降至 {{cover_pct}}',
         'en', '[Solvency Alert] {{site_code}} {{rail}} cover dropped to {{cover_pct}}'
     ),
     JSON_OBJECT(
         'zh-Hans', '{{site_code}} 站 {{rail}} 当前偿付覆盖率 {{cover_pct}} 低于 110% 安全底线，新折现出款已受保护挂起，请立即核查准备金并注资。',
         'zh-Hant', '{{site_code}} 站 {{rail}} 目前償付覆蓋率 {{cover_pct}} 低於 110% 安全底線，新折現出款已受保護掛起，請立即核查準備金並注資。',
         'en', '{{site_code}} {{rail}} cover ratio {{cover_pct}} is below the 110% invariant. Please inspect treasury reserves immediately.'
     ),
     300, JSON_ARRAY('SUPER_ADMIN', 'FINANCE_VIEWER', 'RISK_APPROVER'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP', 'TELEGRAM'), 1, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84008, 'CASHOUT_2ND_SIGN_PENDING', '大额折现待双签复核提醒', 'WARN', 'cashout-review',
     JSON_ARRAY('order_no', 'amount_display', 'first_signer', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【待双签】折现单 {{order_no}}（{{amount_display}}）等待复核放行',
         'zh-Hant', '【待雙簽】折現單 {{order_no}}（{{amount_display}}）等待覆核放行',
         'en', '[2nd Sign Pending] Cashout {{order_no}} ({{amount_display}}) awaiting co-sign'
     ),
     JSON_OBJECT(
         'zh-Hans', '大额折现单 {{order_no}}（{{amount_display}}）已由 {{first_signer}} 完成初审，正等待另一位有权限风控管理员执行异员双签。',
         'zh-Hant', '大額折現單 {{order_no}}（{{amount_display}}）已由 {{first_signer}} 完成初審，正等待另一位有權限風控管理員執行異員雙簽。',
         'en', 'Cashout {{order_no}} ({{amount_display}}) passed 1st sign by {{first_signer}} and awaits a distinct second signer.'
     ),
     300, JSON_ARRAY('SUPER_ADMIN', 'RISK_APPROVER', 'FINANCE_VIEWER'), JSON_ARRAY(),
     JSON_ARRAY('WHATSAPP'), 0, 1, 'sys:migration_0019', 'sys:migration_0019'),

    (84009, 'SHORTAGE_COMPENSATION_OPEN', '履约缺货待赔付/退差提醒', 'INFO', 'procurement',
     JSON_ARRAY('parcel_no', 'sku_name', 'comp_amount', 'ref_id'),
     JSON_OBJECT(
         'zh-Hans', '【缺货赔付】包裹 {{parcel_no}} 生成缺货现金赔付单（{{comp_amount}}）',
         'zh-Hant', '【缺貨賠付】包裹 {{parcel_no}} 生成缺貨現金賠付單（{{comp_amount}}）',
         'en', '[Shortage Comp] Parcel {{parcel_no}} queued cash compensation ({{comp_amount}})'
     ),
     JSON_OBJECT(
         'zh-Hans', '包裹 {{parcel_no}} 中先挂卡 {{sku_name}} 缺货，已自动生成应付赔付单 {{comp_amount}}（关联 {{ref_id}}），请同步跟进剩余卡牌发运与出款审核。',
         'zh-Hant', '包裹 {{parcel_no}} 中先掛卡 {{sku_name}} 缺貨，已自動生成應付賠付單 {{comp_amount}}（關聯 {{ref_id}}），請同步跟進剩餘卡牌發運與出款審核。',
         'en', 'Pre-order SKU {{sku_name}} in parcel {{parcel_no}} is short, compensation {{comp_amount}} (ref {{ref_id}}) has been queued.'
     ),
     600, JSON_ARRAY('SUPER_ADMIN', 'WAREHOUSE_OPS', 'FINANCE_VIEWER'), JSON_ARRAY(),
     JSON_ARRAY(), 0, 1, 'sys:migration_0019', 'sys:migration_0019');

-- 7. 预置 5 套外部手机/群推送通道种子（84101~84105，严禁写明文密钥）
INSERT INTO sys_notification_channels (
    id, channel_code, display_name, provider_note, adapter_mode, min_severity,
    target_summary, config_json, is_enabled, health_status, health_error, create_by, update_by
) VALUES
    (84101, 'WHATSAPP', 'WhatsApp 商业通知', 'Meta WhatsApp Cloud API（Zone 3 统一出口，凭据托管于环境变量）', 'MOCK_SANDBOX', 'WARN',
     '泰国站核心值班群（脱敏别名）', JSON_OBJECT('route_alias', 'th-ops-core'), 1, 'READY', '', 'sys:migration_0019', 'sys:migration_0019'),
    (84102, 'TELEGRAM', 'Telegram Bot 群组', 'Telegram Bot API（Zone 3 统一出口，凭据托管于环境变量）', 'MOCK_SANDBOX', 'CRITICAL',
     'Luckplay Risk & Ops 告警群', JSON_OBJECT('route_alias', 'th-risk-bot'), 1, 'READY', '', 'sys:migration_0019', 'sys:migration_0019'),
    (84103, 'SLACK', 'Slack Webhook（对齐 Luka）', 'Slack Incoming Webhook（Zone 3 统一出口，凭据托管于环境变量）', 'RESERVED', 'WARN',
     '#ops-alerts-th（待接入）', JSON_OBJECT('route_alias', 'ops-alerts-th'), 0, 'UNCHECKED', '', 'sys:migration_0019', 'sys:migration_0019'),
    (84104, 'LARK', '飞书 / Lark 机器人', 'Lark Custom Bot Webhook + HMAC（Zone 3 统一出口）', 'RESERVED', 'WARN',
     '运营风控应急群（待接入）', JSON_OBJECT('route_alias', 'lark-ops'), 0, 'UNCHECKED', '', 'sys:migration_0019', 'sys:migration_0019'),
    (84105, 'EMAIL', '值班邮箱告警', 'SMTP / Resend（复用 Zone 3 邮件出口）', 'RESERVED', 'CRITICAL',
     'ops-duty@luckplay.internal', JSON_OBJECT('route_alias', 'duty-mail'), 0, 'UNCHECKED', '', 'sys:migration_0019', 'sys:migration_0019');

-- 8. S8.4 RBAC 菜单与权限点种子（独立编号段 2091~2094，挂于运维监控目录 2051 下）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2091, 2051, 'ops_notifications_page',      'ops:notif:read',           'MENU',   JSON_OBJECT('zh-Hans','通知与告警中心','zh-Hant','通知與告警中心','en','Notifications & Alerts'), '/analytics/notifications', 80, 1, 'sys:migration_0019', 'sys:migration_0019'),
    (2092, 2091, 'ops_notifications_handle',    'ops:notif:handle',         'ACTION', JSON_OBJECT('zh-Hans','认领与解决告警通知','zh-Hant','認領與解決告警通知','en','Acknowledge & Resolve Alerts'), '', 81, 1, 'sys:migration_0019', 'sys:migration_0019'),
    (2093, 2091, 'ops_notifications_tpl_write', 'ops:notif:template:write', 'ACTION', JSON_OBJECT('zh-Hans','超管维护通知模板与人群','zh-Hant','超管維護通知模板與人群','en','Manage Notification Templates'), '', 82, 1, 'sys:migration_0019', 'sys:migration_0019'),
    (2094, 2091, 'ops_notifications_ch_write',  'ops:notif:channel:write',  'ACTION', JSON_OBJECT('zh-Hans','超管维护外部推送通道与探活','zh-Hant','超管維護外部推送通道與探活','en','Manage External Push Channels'), '', 83, 1, 'sys:migration_0019', 'sys:migration_0019');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2091, 'sys:migration_0019', 'sys:migration_0019'),
    (1001, 2092, 'sys:migration_0019', 'sys:migration_0019'),
    (1001, 2093, 'sys:migration_0019', 'sys:migration_0019'),
    (1001, 2094, 'sys:migration_0019', 'sys:migration_0019'),
    (1002, 2091, 'sys:migration_0019', 'sys:migration_0019'),
    (1002, 2092, 'sys:migration_0019', 'sys:migration_0019'),
    (1003, 2091, 'sys:migration_0019', 'sys:migration_0019'),
    (1003, 2092, 'sys:migration_0019', 'sys:migration_0019'),
    (1004, 2091, 'sys:migration_0019', 'sys:migration_0019'),
    (1004, 2092, 'sys:migration_0019', 'sys:migration_0019'),
    (1005, 2091, 'sys:migration_0019', 'sys:migration_0019');

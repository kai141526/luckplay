-- 0013_s6_1_event_deliveries.up.sql
-- S6.1 + S6.2: 异步事件消费者投递与3次自动重试追踪表 + 事件中心 RBAC 菜单权限种子
-- 规范：雪花主键id(§1.4) + 逻辑删除与操作人审计字段(§1.5) + 全表全字段中文COMMENT(§1.6) + UTC DATETIME(6)

CREATE TABLE br_event_deliveries (
    id             BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    event_id       BIGINT UNSIGNED NOT NULL COMMENT '关联发件箱事件ID(br_outbox_events.id)',
    site_code      VARCHAR(16)     NOT NULL DEFAULT '' COMMENT '所属站点编码(全局事件为空串，用于Admin站点权限隔离)',
    event_type     VARCHAR(64)     NOT NULL COMMENT '领域事件类型(TOPUP_SETTLED/PACK_DRAWN/BUYBACK_SOLD/CASHOUT_PAID/PARCEL_SHIPPED/SHORTAGE_COMPENSATED等)',
    aggregate_type VARCHAR(64)     NOT NULL COMMENT '冗余聚合根类型(如PAYMENT_ATTEMPT/PACK_DRAW/BUYBACK_ORDER/SHIPMENT_PARCEL)',
    aggregate_id   VARCHAR(64)     NOT NULL COMMENT '冗余聚合根标识(支持0 JOIN按聚合根ID秒查)',
    business_no    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '冗余可读业务单号(扇出提取order_no/attempt_no/parcel_ref/payable_no，空则回退aggregate_id)',
    consumer_name  VARCHAR(64)     NOT NULL COMMENT '订阅消费者唯一名称(如reporting_site_hourly/reporting_pack_hourly)',
    status         ENUM('PENDING','PROCESSING','SUCCEEDED','RETRY_WAIT','DEAD_LETTER') NOT NULL DEFAULT 'PENDING' COMMENT '投递状态：PENDING待执行 PROCESSING处理中 SUCCEEDED已成功 RETRY_WAIT待自动重试 DEAD_LETTER死信待人工介入',
    retry_count    TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '当前轮已自动重试次数(首次失败变1，达max_retries转DEAD_LETTER；手动重试归零)',
    max_retries    TINYINT UNSIGNED NOT NULL DEFAULT 3 COMMENT '最大自动重试次数(默认3次，退避10s->1m->5m)',
    total_attempts INT UNSIGNED     NOT NULL DEFAULT 0 COMMENT '历史累计执行总次数(含首次、自动重试与手动重试，永不归零)',
    next_retry_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '下次允许认领执行时间(UTC)',
    locked_until   DATETIME(6)     NULL COMMENT 'PROCESSING锁租约截止时间(UTC，超时由僵尸锁回收机制回退)',
    last_error     TEXT            NULL COMMENT '最近一次执行失败错误摘要(严禁含明文PII与密钥)',
    completed_at   DATETIME(6)     NULL COMMENT '最终成功消费完成时间(UTC)',
    is_delete      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(事件投递追踪表业务层禁软删)',
    create_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(sys:eventbus/op:<id>)',
    update_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(sys:eventbus/op:<id>)',
    created_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_br_ev_del_event_consumer (event_id, consumer_name),
    KEY idx_br_ev_del_poll (status, next_retry_at, id),
    KEY idx_br_ev_del_zombie (status, locked_until),
    KEY idx_br_ev_del_site_filter (site_code, status, event_type, consumer_name, id DESC),
    KEY idx_br_ev_del_site_agg (site_code, aggregate_id, id DESC),
    KEY idx_br_ev_del_site_bizno (site_code, business_no, id DESC),
    KEY idx_br_ev_del_archive (status, created_at),
    CONSTRAINT chk_br_ev_del_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_br_ev_del_event FOREIGN KEY (event_id) REFERENCES br_outbox_events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='异步事件消费者投递与3次自动重试追踪表(支撑0 JOIN事件中心查询与死信隔离)';

-- S6.1 + S6.2 权限菜单种子（独立预留编号段 2051~2053）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2051, 0,    'sys_monitor_dir',      'event:delivery:read',  'DIR',    JSON_OBJECT('zh-Hans','事件与经营宽表','zh-Hant','事件與經營寬表','en','Events & P&L'), '/analytics', 80, 1, 'sys:migration_0013', 'sys:migration_0013'),
    (2052, 2051, 'event_center_page',    'event:delivery:read',  'MENU',   JSON_OBJECT('zh-Hans','异步事件中心','zh-Hant','異步事件中心','en','Async Event Center'), '/analytics/events', 81, 1, 'sys:migration_0013', 'sys:migration_0013'),
    (2053, 2052, 'event_delivery_retry', 'event:delivery:retry', 'ACTION', JSON_OBJECT('zh-Hans','手动重试事件投递','zh-Hant','手動重試事件投遞','en','Retry Event Deliveries'), '', 82, 1, 'sys:migration_0013', 'sys:migration_0013');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2051, 'sys:migration_0013', 'sys:migration_0013'),
    (1001, 2052, 'sys:migration_0013', 'sys:migration_0013'),
    (1001, 2053, 'sys:migration_0013', 'sys:migration_0013'),
    (1002, 2051, 'sys:migration_0013', 'sys:migration_0013'),
    (1002, 2052, 'sys:migration_0013', 'sys:migration_0013'),
    (1003, 2051, 'sys:migration_0013', 'sys:migration_0013'),
    (1003, 2052, 'sys:migration_0013', 'sys:migration_0013'),
    (1005, 2051, 'sys:migration_0013', 'sys:migration_0013'),
    (1005, 2052, 'sys:migration_0013', 'sys:migration_0013');

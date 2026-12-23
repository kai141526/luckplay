-- 0014_s6_3_reporting_wide.up.sql
-- S6.3: 全站与单包 UTC 小时聚合统计宽表、事件消费事务级幂等防重表与财务报表权限种子
-- 规范：零浮点整数最小单位(T0-2) + 公共审计列(§1.5) + 全表全字段中文COMMENT(§1.6)

CREATE TABLE rpt_site_stats_hourly (
    site_code                    VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    biz_hour_utc                 DATETIME(0)     NOT NULL COMMENT 'UTC整点小时桶(如2026-12-23 16:00:00，查询端按任意整点时区动态切日)',
    currency                     CHAR(3)         NOT NULL COMMENT '站点本币ISO-4217三位大写码(如THB)',
    topup_count                  BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '实付充值入账笔数',
    topup_fiat_minor             BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '法币轨道实付充值本币总额(minor)',
    topup_crypto_minor           BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'USDT轨道实付充值本币入账总额(minor)',
    topup_total_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '实付充值入账本币总额(minor)',
    topup_total_micro_usd        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '实付充值入账美元基准总额(micro_usd)',
    draw_order_count             BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包订单笔数',
    draw_pack_qty                BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包总抽数(张/包)',
    draw_paid_minor              BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包实付PAID桶流水(minor)',
    draw_free_minor              BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包已解锁赠金FREE桶流水(minor)',
    draw_free_locked_minor       BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包体验金FREE_LOCKED桶流水(minor)',
    draw_gross_minor             BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包总流水(minor，等于三桶之和)',
    draw_gross_micro_usd         BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包总流水美元基准(micro_usd)',
    draw_fmv_out_minor           BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '开包抽出藏品冻结FMV本币总值(minor)',
    sellback_count               BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '93%卖回订单笔数',
    sellback_paid_minor          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '卖回回流PAID桶本币总额(minor)',
    sellback_free_minor          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '卖回回流FREE桶本币总额(minor)',
    sellback_free_locked_minor   BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '卖回回流FREE_LOCKED桶本币总额(minor)',
    cashout_count                BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '折现终态成功出金订单笔数',
    cashout_fiat_minor           BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '法币轨道折现毛额(minor)',
    cashout_crypto_minor         BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'USDT轨道折现毛额(minor)',
    cashout_gross_minor          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '折现总毛额(minor)',
    cashout_fee_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '折现累计收取手续费(minor)',
    cashout_net_minor            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '折现实际净出金本币总额(minor)',
    cashout_net_micro_usd        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '折现实际净出金美元基准总额(micro_usd)',
    ship_parcel_count            BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已发出实体包裹单数',
    ship_fee_collected_minor     BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '实收运费与盒费本币总额(minor)',
    ship_insurance_reserve_minor BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '实收保价准备金本币总额(minor)',
    ship_cogs_micro_usd          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已发实物货值与采购COGS美元基准(micro_usd，防多币混加)',
    ship_3pl_cost_micro_usd      BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已发承运商3PL实付运费美元基准(micro_usd，防多币混加)',
    shortage_comp_micro_usd      BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '先挂缺货赔付成本美元基准(micro_usd，不与payable_id折现重复计损)',
    is_delete                    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(统计聚合表禁软删)',
    create_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(sys:reporting)',
    update_by                    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(sys:reporting)',
    created_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at                   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (site_code, biz_hour_utc, currency),
    KEY idx_rpt_site_hourly_range (site_code, currency, biz_hour_utc),
    CONSTRAINT chk_rpt_site_hourly_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_rpt_site_hourly_site FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='全站经营与资金流UTC小时聚合统计宽表(支持查询端动态切换任意整点时区)';

CREATE TABLE rpt_pack_stats_hourly (
    site_code               VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    biz_hour_utc            DATETIME(0)     NOT NULL COMMENT 'UTC整点小时桶(如2026-12-23 16:00:00)',
    pack_id                 BIGINT UNSIGNED NOT NULL COMMENT '卡包雪花主键ID(关联bd_packs.id)',
    currency                CHAR(3)         NOT NULL COMMENT '站点本币ISO-4217三位大写码(如THB)',
    pack_code               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '冗余卡包唯一编码(供0 JOIN展示)',
    pack_display_name       VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '冗余卡包展示名称(供0 JOIN展示)',
    draw_order_count        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包开包订单笔数',
    draw_qty                BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包开包总抽数',
    paid_sales_minor        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包实付PAID桶开包流水(minor)',
    free_sales_minor        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包已解锁赠金FREE桶开包流水(minor)',
    free_locked_sales_minor BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包体验金FREE_LOCKED桶开包流水(minor)',
    gross_sales_minor       BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包开包总流水(minor)',
    gross_sales_micro_usd   BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包开包总流水美元基准(micro_usd)',
    fmv_granted_minor       BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包抽出藏品冻结FMV本币总值(minor，用于计算Realised RTP)',
    theo_cost_micro_usd     BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '单包理论最大成本上界美元基准(micro_usd)',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(统计聚合表禁软删)',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(sys:reporting)',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(sys:reporting)',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (site_code, biz_hour_utc, pack_id, currency),
    KEY idx_rpt_pack_hourly_range (site_code, currency, biz_hour_utc, pack_id),
    CONSTRAINT chk_rpt_pack_hourly_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_rpt_pack_hourly_site FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='单包开包流水与Realised RTP UTC小时聚合统计宽表(对齐Luka统计口径)';

CREATE TABLE rpt_applied_events (
    consumer_name VARCHAR(64)     NOT NULL COMMENT '统计消费者唯一名称(reporting_site_hourly/reporting_pack_hourly)',
    event_id      BIGINT UNSIGNED NOT NULL COMMENT '已成功入账的发件箱事件ID(关联br_outbox_events.id)',
    site_code     VARCHAR(16)     NOT NULL DEFAULT '' COMMENT '事件所属站点编码',
    event_type    VARCHAR(64)     NOT NULL COMMENT '领域事件类型',
    applied_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '入账完成时间(UTC)',
    is_delete     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(幂等账本禁软删)',
    create_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(sys:reporting)',
    update_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(sys:reporting)',
    created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (consumer_name, event_id),
    KEY idx_rpt_applied_site_time (site_code, applied_at DESC),
    CONSTRAINT chk_rpt_applied_is_del CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_rpt_applied_event FOREIGN KEY (event_id) REFERENCES br_outbox_events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='统计宽表事件消费事务级幂等防重表(确保重试与回补100%守恒不双算)';

-- S6.3 财务与经营宽表权限菜单种子（独立预留编号段 2054~2055）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2054, 2051, 'report_financial_page', 'report:financial:read', 'MENU',   JSON_OBJECT('zh-Hans','经营损益宽表','zh-Hant','經營損益寬表','en','P&L Analytics'), '/analytics/pnl', 83, 1, 'sys:migration_0014', 'sys:migration_0014'),
    (2055, 2054, 'report_pack_rtp_view',  'report:financial:read', 'ACTION', JSON_OBJECT('zh-Hans','查看单包RTP报表','zh-Hant','查看單包RTP報表','en','View Pack RTP Report'), '', 84, 1, 'sys:migration_0014', 'sys:migration_0014');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2054, 'sys:migration_0014', 'sys:migration_0014'),
    (1001, 2055, 'sys:migration_0014', 'sys:migration_0014'),
    (1002, 2054, 'sys:migration_0014', 'sys:migration_0014'),
    (1002, 2055, 'sys:migration_0014', 'sys:migration_0014'),
    (1003, 2054, 'sys:migration_0014', 'sys:migration_0014'),
    (1003, 2055, 'sys:migration_0014', 'sys:migration_0014'),
    (1005, 2054, 'sys:migration_0014', 'sys:migration_0014'),
    (1005, 2055, 'sys:migration_0014', 'sys:migration_0014');

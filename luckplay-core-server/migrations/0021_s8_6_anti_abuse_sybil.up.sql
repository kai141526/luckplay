-- 0021_s8_6_anti_abuse_sybil.up.sql
-- S8.6: 防羊毛与反作弊风控闭环（手机强验门禁、一次性邮箱拦截、设备/碰撞女巫聚类评分）
-- 严格遵守蓝图 §1.4 (雪花/1:1主键)、§1.5 (审计软删)、§1.6 (全中文COMMENT)、T0-6 (零明文PII)，零 ALTER TABLE 历史表

-- 1. 玩家防羊毛与反作弊风控画像表（与 bd_users 1:1）
CREATE TABLE bd_user_risk_profiles (
    user_id            BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '玩家主键ID(1:1关联bd_users.id)',
    site_code          VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    phone_verified     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否已完成唯一手机号核验：0未核验 1已核验',
    phone_verified_at  DATETIME(6)     NULL COMMENT '首次完成手机号核验时间(UTC)',
    phone_reauth_at    DATETIME(6)     NULL COMMENT '最近一次手机号OTP核验/二次验证时间(UTC，用于绑收款账户30m窗口)',
    phone_masked       VARCHAR(24)     NOT NULL DEFAULT '' COMMENT '前端脱敏手机号展示(如+66****5678，严禁存完整明文)',
    is_internal_exempt TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否内部测试/运营豁免号：0否 1是(豁免手机门禁与女巫自动限制)',
    sybil_score        INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '最新反作弊女巫风险总分(纯整数，>=策略阈值自动标红)',
    flagged_sybil      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否标红疑似女巫/羊毛号：0正常 1已标红',
    sybil_reasons_json JSON            NOT NULL COMMENT '命中风险规则明细JSON数组(零PII，含rule/points/detail)',
    sybil_reviewed     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '人工复核白名单：0未白名单 1已审核放行(不再被定时任务重复限制)',
    promo_restricted   TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否限制营销福利与邀请返佣：0正常 1已限制',
    auto_restricted    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否被反作弊任务自动触发限制：0否 1是',
    restriction_reason VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '限制或标红说明(脱敏摘要，严禁含PII)',
    last_scored_at     DATETIME(6)     NULL COMMENT '最近一次女巫聚类评分时间(UTC)',
    version            BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    KEY idx_urp_site_flagged (site_code, flagged_sybil, sybil_reviewed, is_delete, sybil_score DESC, user_id DESC),
    KEY idx_urp_site_promo   (site_code, promo_restricted, is_delete, user_id DESC),
    CONSTRAINT chk_urp_phone_ver   CHECK (phone_verified IN (0, 1)),
    CONSTRAINT chk_urp_exempt      CHECK (is_internal_exempt IN (0, 1)),
    CONSTRAINT chk_urp_flagged     CHECK (flagged_sybil IN (0, 1)),
    CONSTRAINT chk_urp_reviewed    CHECK (sybil_reviewed IN (0, 1)),
    CONSTRAINT chk_urp_promo_rest  CHECK (promo_restricted IN (0, 1)),
    CONSTRAINT chk_urp_auto_rest   CHECK (auto_restricted IN (0, 1)),
    CONSTRAINT chk_urp_is_delete   CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_urp_user         FOREIGN KEY (user_id)   REFERENCES bd_users(id),
    CONSTRAINT fk_urp_site         FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家防羊毛与反作弊风控画像表(1:1扩展bd_users，零明文PII)';

-- 2. 玩家脱敏设备与风险IP指纹台账表（供女巫聚类扫描）
CREATE TABLE br_user_device_fingerprints (
    id             BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code      VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id        BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    device_id_hash CHAR(64)        NOT NULL COMMENT '客户端设备ID的HMAC-SHA256摘要(64位小写Hex)',
    risk_ip_hash   CHAR(64)        NOT NULL DEFAULT '' COMMENT 'Zone1注入的脱敏风险IP哈希(严禁明文IP)',
    client_type    VARCHAR(16)     NOT NULL DEFAULT 'WEB' COMMENT '客户端类型：WEB/IOS/ANDROID',
    hit_count      INT UNSIGNED    NOT NULL DEFAULT 1 COMMENT '该设备累计登录或活跃次数',
    first_seen_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '首次出现时间(UTC)',
    last_seen_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '最近活跃时间(UTC)',
    is_delete      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_udf_site_user_dev (site_code, user_id, device_id_hash),
    KEY idx_udf_site_dev_users      (site_code, device_id_hash, is_delete, user_id),
    KEY idx_udf_site_ip_users       (site_code, risk_ip_hash, is_delete, user_id),
    KEY idx_udf_user_recent         (site_code, user_id, is_delete, last_seen_at DESC),
    CONSTRAINT chk_udf_is_delete    CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_udf_site          FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_udf_user          FOREIGN KEY (user_id)   REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家脱敏设备与风险IP指纹台账表(供女巫团伙聚类扫描，零明文PII)';

-- 3. 风控碰撞与反作弊拦截信号流水表
CREATE TABLE br_risk_signal_events (
    id               BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code        VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    user_id          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '触发玩家ID(登录前拦截如一次性邮箱为0)',
    signal_type      VARCHAR(32)     NOT NULL COMMENT '信号类型：PAYOUT_DEST_COLLISION/PHONE_COLLISION/DISPOSABLE_EMAIL_BLOCKED/DEVICE_SYBIL_INHERIT/REFERRAL_DEVICE_CLUSTER',
    fingerprint_hash CHAR(64)        NOT NULL DEFAULT '' COMMENT '碰撞凭证或域名脱敏摘要(零明文PII)',
    peer_user_id     BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '关联原持有玩家ID(未知为0)',
    points_hint      INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '建议风险分值权重',
    meta_json        JSON            NOT NULL COMMENT '脱敏上下文JSON(严禁含邮箱/手机/卡号/IP明文)',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    KEY idx_rse_site_user_type (site_code, user_id, signal_type, is_delete, id DESC),
    KEY idx_rse_site_type_time (site_code, signal_type, is_delete, id DESC),
    KEY idx_rse_fingerprint    (site_code, fingerprint_hash, is_delete, id DESC),
    CONSTRAINT chk_rse_type      CHECK (signal_type IN ('PAYOUT_DEST_COLLISION','PHONE_COLLISION','DISPOSABLE_EMAIL_BLOCKED','DEVICE_SYBIL_INHERIT','REFERRAL_DEVICE_CLUSTER')),
    CONSTRAINT chk_rse_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_rse_site       FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='风控碰撞与反作弊信号流水表(记录跨号碰撞、一次性邮箱拦截与设备风险继承)';

-- 4. 挂载 S8.3 受控后台批处理任务：30 分钟女巫团伙聚类评分扫描（83012）
INSERT INTO sys_job_schedules (
    id, job_code, job_tier, domain_code, title_i18n, desc_i18n,
    is_enabled, schedule_mode, daily_hhmm, interval_minutes, min_interval_minutes, iana_timezone,
    last_status, last_stats_json, create_by, update_by
) VALUES (
    83012, 'risk_sybil_cluster_scan', 'BUSINESS_MANAGED', 'RISK',
    JSON_OBJECT('zh-Hans','防羊毛与女巫团伙聚类评分','zh-Hant','防羊毛與女巫團夥聚類評分','en','Anti-Abuse Sybil Cluster Scan'),
    JSON_OBJECT('zh-Hans','每 30 分钟按同设备/同卡碰撞/拉新同设备等规则纯整数打分、留主限小并仅对新标红账号发告警','zh-Hant','每 30 分鐘按同設備/同卡碰撞/拉新同設備等規則純整數打分、留主限小並僅對新標紅帳號發告警','en','Scores shared-device, collision, and referral-ring accounts every 30m, keeps primary account, restricts duplicates, and alerts new flags'),
    1, 'INTERVAL_MINUTES', '00:00', 30, 15, 'Asia/Bangkok',
    'IDLE', JSON_OBJECT(), 'sys:migration_0021', 'sys:migration_0021'
);

-- 5. 挂载 S8.4 告警通知模板：女巫团伙新标红告警（84010）
INSERT INTO sys_notification_templates (
    id, template_code, display_name, severity, target_view, allowed_vars_json,
    title_i18n, body_i18n, cooldown_sec, visible_roles_json, extra_operator_ids_json,
    external_channels_json, is_locked_enabled, is_enabled, create_by, update_by
) VALUES (
    84010, 'SYBIL_CLUSTER_FLAGGED', '疑似羊毛/女巫团伙标红告警', 'WARN', 'risk-anti-abuse',
    JSON_ARRAY('public_uid', 'sybil_score', 'reason_summary', 'restricted_flag', 'ref_id'),
    JSON_OBJECT(
        'zh-Hans', '【反作弊标红】玩家 {{public_uid}} 女巫评分 {{sybil_score}} 分',
        'zh-Hant', '【反作弊標紅】玩家 {{public_uid}} 女巫評分 {{sybil_score}} 分',
        'en', '[Anti-Abuse Flag] Player {{public_uid}} scored {{sybil_score}}'
    ),
    JSON_OBJECT(
        'zh-Hans', '玩家 {{public_uid}}（编号 {{ref_id}}）命中反作弊规则（{{reason_summary}}），总分 {{sybil_score}}，自动限制状态：{{restricted_flag}}。请前往「防羊毛与反作弊中心」复核并决定放行或冻结。',
        'zh-Hant', '玩家 {{public_uid}}（編號 {{ref_id}}）命中反作弊規則（{{reason_summary}}），總分 {{sybil_score}}，自動限制狀態：{{restricted_flag}}。請前往「防羊毛與反作弊中心」覆核並決定放行或凍結。',
        'en', 'Player {{public_uid}} (ref {{ref_id}}) triggered anti-abuse rules ({{reason_summary}}), score={{sybil_score}}, restricted={{restricted_flag}}. Review in Anti-Abuse Center.'
    ),
    300, JSON_ARRAY('SUPER_ADMIN', 'RISK_APPROVER', 'SITE_OPS'), JSON_ARRAY(),
    JSON_ARRAY('WHATSAPP', 'TELEGRAM'), 0, 1, 'sys:migration_0021', 'sys:migration_0021'
);

-- 6. RBAC 权限菜单种子（编号段 2105~2108，挂载在 2028「风控与折现审批」目录下）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2105, 2028, 'risk_anti_abuse_page',     'risk:anti_abuse:read',  'MENU',   JSON_OBJECT('zh-Hans','防羊毛与反作弊中心','zh-Hant','防羊毛與反作弊中心','en','Anti-Abuse & Sybil'), '/risk/anti-abuse', 55, 1, 'sys:migration_0021', 'sys:migration_0021'),
    (2106, 2105, 'risk_anti_abuse_review',   'risk:anti_abuse:write', 'ACTION', JSON_OBJECT('zh-Hans','复核女巫白名单与限制','zh-Hant','覆核女巫白名單與限制','en','Review Sybil Flags & Restrictions'), '', 56, 1, 'sys:migration_0021', 'sys:migration_0021'),
    (2107, 2105, 'risk_phone_admin_override','risk:phone:override',   'ACTION', JSON_OBJECT('zh-Hans','人工豁免与手机验证调整','zh-Hant','人工豁免與手機驗證調整','en','Phone Gate Exempt & Override'), '', 57, 1, 'sys:migration_0021', 'sys:migration_0021'),
    (2108, 2105, 'risk_anti_abuse_policy',   'risk:policy:write',     'ACTION', JSON_OBJECT('zh-Hans','调整站点防羊毛开关策略','zh-Hant','調整站點防羊毛開關策略','en','Configure Site Anti-Abuse Policy'), '', 58, 1, 'sys:migration_0021', 'sys:migration_0021');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2105, 'sys:migration_0021', 'sys:migration_0021'),
    (1001, 2106, 'sys:migration_0021', 'sys:migration_0021'),
    (1001, 2107, 'sys:migration_0021', 'sys:migration_0021'),
    (1001, 2108, 'sys:migration_0021', 'sys:migration_0021'),
    (1002, 2105, 'sys:migration_0021', 'sys:migration_0021'),
    (1002, 2106, 'sys:migration_0021', 'sys:migration_0021'),
    (1002, 2108, 'sys:migration_0021', 'sys:migration_0021'),
    (1003, 2105, 'sys:migration_0021', 'sys:migration_0021'),
    (1003, 2106, 'sys:migration_0021', 'sys:migration_0021'),
    (1003, 2107, 'sys:migration_0021', 'sys:migration_0021'),
    (1005, 2105, 'sys:migration_0021', 'sys:migration_0021');

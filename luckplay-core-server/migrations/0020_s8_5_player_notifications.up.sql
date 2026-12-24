-- 0020_s8_5_player_notifications.up.sql
-- S8.5: C-End Player Notification Center (br_user_notifications + mkt_player_message_batches)
--       & Announcement Popups (mkt_cms_popups + mkt_cms_popup_targets + mkt_cms_popup_dismissals)
--       + RBAC sys_menus 2101~2104 under CMS directory 2025.
-- Strictly isolated from Admin internal risk alerts (sys_*).

-- 1. C 端运营公告与活动弹窗主表（多国站点隔离、四语文案、定时生效、可选同步站内信）
CREATE TABLE mkt_cms_popups (
    id                BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code         VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    popup_code        VARCHAR(48)     NOT NULL COMMENT '弹窗业务编号(如POP-TH-20261224-01)',
    popup_kind        VARCHAR(24)     NOT NULL COMMENT '弹窗类型：ANNOUNCEMENT图文公告 CAMPAIGN_POSTER活动海报 MAINTENANCE维护提醒',
    target_scope      VARCHAR(16)     NOT NULL DEFAULT 'ALL_USERS' COMMENT '受众范围：ALL_USERS全站含游客 LOGGED_IN仅登录玩家 TARGETED指定玩家白名单',
    title_en          VARCHAR(200)    NOT NULL COMMENT '英文主标题',
    title_i18n        JSON            NOT NULL COMMENT '四语标题JSON(en/th/zh-Hans/zh-Hant)',
    body_en           TEXT            NOT NULL COMMENT '英文主正文(纯文本，严禁HTML脚本)',
    body_i18n         JSON            NOT NULL COMMENT '四语正文JSON(en/th/zh-Hans/zh-Hant)',
    cta_label_en      VARCHAR(80)     NOT NULL DEFAULT '' COMMENT '可选行动按钮英文文案(空则不显示跳转按钮)',
    cta_label_i18n    JSON            NULL COMMENT '可选行动按钮四语文案JSON(en/th/zh-Hans/zh-Hant)',
    image_url         VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '可选海报图相对存储路径(仅perm/相对路径，零域名)',
    redirect_route    VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '点击CTA跳转的站内白名单路由(必须以/开头)',
    display_frequency VARCHAR(24)     NOT NULL DEFAULT 'ONCE' COMMENT '弹出频次：ONCE关闭一次不再弹 DAILY_ONCE按站点本地自然日每天弹一次',
    priority          INT             NOT NULL DEFAULT 100 COMMENT '展示排序权重(越小越先弹出)',
    starts_at         DATETIME(6)     NOT NULL COMMENT '生效开始时间(UTC，后台按站点本地时区换算落库)',
    ends_at           DATETIME(6)     NOT NULL COMMENT '生效结束时间(UTC，后台按站点本地时区换算落库)',
    status            VARCHAR(16)     NOT NULL DEFAULT 'DRAFT' COMMENT '发布状态：DRAFT草稿 PUBLISHED已发布 ARCHIVED已下架',
    sync_to_inbox     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '发布时是否同步下发一条站内信：0否 1是',
    version           BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete         TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by         VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by         VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_popup_code  (popup_code),
    KEY idx_mkt_popup_active      (site_code, status, is_delete, starts_at, ends_at, priority, id),
    CONSTRAINT chk_mkt_popup_kind  CHECK (popup_kind IN ('ANNOUNCEMENT','CAMPAIGN_POSTER','MAINTENANCE')),
    CONSTRAINT chk_mkt_popup_scope CHECK (target_scope IN ('ALL_USERS','LOGGED_IN','TARGETED')),
    CONSTRAINT chk_mkt_popup_freq  CHECK (display_frequency IN ('ONCE','DAILY_ONCE')),
    CONSTRAINT chk_mkt_popup_stat  CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
    CONSTRAINT chk_mkt_popup_sync  CHECK (sync_to_inbox IN (0, 1)),
    CONSTRAINT chk_mkt_popup_time  CHECK (ends_at > starts_at),
    CONSTRAINT chk_mkt_popup_del   CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_popup_site   FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='C端运营公告与活动弹窗配置表(多国站点隔离、四语文案与定时生效)';

-- 2. 运营主动发信批次台账表（单人/批量指定UID/全站群发广播，全站经 S6.1 eventbus 异步分片扇出）
CREATE TABLE mkt_player_message_batches (
    id               BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    batch_no         VARCHAR(48)     NOT NULL COMMENT '发信批次业务编号(如PMB-TH-20261224-01)',
    site_code        VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    send_scope       VARCHAR(24)     NOT NULL COMMENT '发送范围：SINGLE单人 BATCH_UIDS批量指定UID ALL_SITE_USERS全站群发',
    category         VARCHAR(24)     NOT NULL DEFAULT 'SYSTEM' COMMENT '消息分类：SYSTEM系统公告 REWARD福利返佣 ACTION_REQUIRED待办操作 ORDER订单履约 WALLET资金折现',
    priority         VARCHAR(16)     NOT NULL DEFAULT 'NORMAL' COMMENT '提醒级别：URGENT强提醒 NORMAL常规',
    title_en         VARCHAR(200)    NOT NULL COMMENT '英文主标题',
    title_i18n       JSON            NOT NULL COMMENT '四语标题JSON(en/th/zh-Hans/zh-Hant)',
    body_en          TEXT            NOT NULL COMMENT '英文主正文(纯文本)',
    body_i18n        JSON            NOT NULL COMMENT '四语正文JSON(en/th/zh-Hans/zh-Hant)',
    action_route     VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '点击跳转站内白名单路由(必须以/开头)',
    source_popup_id  BIGINT UNSIGNED NULL COMMENT '可选关联触发的C端公告弹窗ID(mkt_cms_popups.id)',
    target_uids_json JSON            NULL COMMENT '目标玩家public_uid列表快照(仅SINGLE/BATCH_UIDS记录，零PII)',
    target_count     INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '计划发送玩家总数',
    delivered_count  INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '实际成功落库站内信条数',
    status           VARCHAR(16)     NOT NULL DEFAULT 'QUEUED' COMMENT '批次状态：QUEUED排队中 SENDING发送中 COMPLETED已完成 FAILED失败',
    idempotency_key  VARCHAR(128)    NOT NULL COMMENT '运营提交防重幂等键',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '操作员标识(op:<id>)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_pmb_no   (batch_no),
    UNIQUE KEY uq_mkt_pmb_idem (idempotency_key),
    KEY idx_mkt_pmb_site_list  (site_code, is_delete, id DESC),
    CONSTRAINT chk_mkt_pmb_scope CHECK (send_scope IN ('SINGLE','BATCH_UIDS','ALL_SITE_USERS')),
    CONSTRAINT chk_mkt_pmb_cat   CHECK (category IN ('ACTION_REQUIRED','ORDER','WALLET','REWARD','SYSTEM')),
    CONSTRAINT chk_mkt_pmb_prio  CHECK (priority IN ('URGENT','NORMAL')),
    CONSTRAINT chk_mkt_pmb_stat  CHECK (status IN ('QUEUED','SENDING','COMPLETED','FAILED')),
    CONSTRAINT chk_mkt_pmb_del   CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_pmb_site   FOREIGN KEY (site_code)       REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_mkt_pmb_popup  FOREIGN KEY (source_popup_id) REFERENCES mkt_cms_popups(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='C端运营主动发信批次台账表(单人/批量/全站广播与弹窗联动发信审计)';

-- 3. C 端玩家站内信消息流水表（Web 铃铛抽屉 + 未来原生 App 唯一真相源，0 JOIN 游标查询）
CREATE TABLE br_user_notifications (
    id               BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code        VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    user_id          BIGINT UNSIGNED NOT NULL COMMENT '接收玩家主键ID(关联bd_users.id)',
    category         VARCHAR(24)     NOT NULL COMMENT '消息分类：ACTION_REQUIRED待办操作 ORDER订单履约 WALLET资金折现 REWARD福利返佣 SYSTEM系统公告',
    notif_type       VARCHAR(48)     NOT NULL COMMENT '稳定消息事件类型编码(如SHORTAGE_CHOICE_REQUIRED/CASHOUT_LEG_FAILED/PARCEL_SHIPPED)',
    priority         VARCHAR(16)     NOT NULL DEFAULT 'NORMAL' COMMENT '提醒优先级：URGENT强提醒待办 NORMAL常规消息',
    title_key        VARCHAR(96)     NOT NULL DEFAULT '' COMMENT '静态四语标题词典Key(系统自动消息必填，运营自定义消息为空)',
    body_key         VARCHAR(96)     NOT NULL DEFAULT '' COMMENT '静态四语正文词典Key(系统自动消息必填，运营自定义消息为空)',
    params_json      JSON            NOT NULL COMMENT '模板渲染脱敏参数JSON(如单号/金额/运单号，严禁明文PII与证号)',
    title_i18n       JSON            NULL COMMENT '运营自定义四语标题JSON(en/th/zh-Hans/zh-Hant，系统模板消息为NULL)',
    body_i18n        JSON            NULL COMMENT '运营自定义四语正文JSON(en/th/zh-Hans/zh-Hant，系统模板消息为NULL)',
    action_route     VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '点击跳转站内白名单路径(必须以/开头，如/orders或/rewards)',
    action_params    JSON            NULL COMMENT '前端深链定位参数JSON(如tab/order_id/parcel_id/open_shortage)',
    ref_type         VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '关联业务实体类型(如PARCEL/BUYBACK_ORDER/TOPUP/GRANT/POPUP/BATCH)',
    ref_id           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '关联业务编号或ID字符串',
    batch_id         BIGINT UNSIGNED NULL COMMENT '可选关联运营主动发信批次ID(mkt_player_message_batches.id)',
    idempotency_key  VARCHAR(128)    NOT NULL COMMENT '幂等防重键(事件重试不重复发信)',
    is_read          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否已读：0未读 1已读',
    read_at          DATETIME(6)     NULL COMMENT '玩家标记已读时间(UTC)',
    expires_at       DATETIME(6)     NULL COMMENT '可选展示过期时间(UTC，NULL表示不过期)',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(sys:eventbus/op:<id>)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_br_unotif_idem  (idempotency_key),
    KEY idx_br_unotif_user_feed   (site_code, user_id, is_delete, id DESC),
    KEY idx_br_unotif_user_cat    (site_code, user_id, is_delete, category, id DESC),
    KEY idx_br_unotif_user_unread (site_code, user_id, is_delete, is_read, priority, id DESC),
    KEY idx_br_unotif_batch       (batch_id, id DESC),
    CONSTRAINT chk_br_unotif_cat  CHECK (category IN ('ACTION_REQUIRED','ORDER','WALLET','REWARD','SYSTEM')),
    CONSTRAINT chk_br_unotif_prio CHECK (priority IN ('URGENT','NORMAL')),
    CONSTRAINT chk_br_unotif_read CHECK (is_read IN (0, 1)),
    CONSTRAINT chk_br_unotif_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_br_unotif_site  FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_br_unotif_user  FOREIGN KEY (user_id)   REFERENCES bd_users(id),
    CONSTRAINT fk_br_unotif_batch FOREIGN KEY (batch_id)  REFERENCES mkt_player_message_batches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='C端玩家站内信消息流水表(异步事件驱动与运营主动发信，支持单/批量已读与软删清空)';

-- 4. 定向弹窗目标玩家白名单表（多对多复合主键，零 PII）
CREATE TABLE mkt_cms_popup_targets (
    popup_id   BIGINT UNSIGNED NOT NULL COMMENT '关联弹窗主键ID(mkt_cms_popups.id)',
    user_id    BIGINT UNSIGNED NOT NULL COMMENT '目标玩家主键ID(bd_users.id)',
    site_code  VARCHAR(16)     NOT NULL COMMENT '所属站点编码(冗余用于站点隔离校验)',
    is_delete  TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by  VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by  VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (popup_id, user_id),
    KEY idx_mkt_popup_tgt_user (site_code, user_id, is_delete, popup_id),
    CONSTRAINT chk_mkt_popup_tgt_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_popup_tgt_popup FOREIGN KEY (popup_id)  REFERENCES mkt_cms_popups(id),
    CONSTRAINT fk_mkt_popup_tgt_user  FOREIGN KEY (user_id)   REFERENCES bd_users(id),
    CONSTRAINT fk_mkt_popup_tgt_site  FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='C端定向公告弹窗目标玩家白名单表(零PII)';

-- 5. 玩家关闭/已读弹窗记录表（单表支持 ONCE 永久关闭与 DAILY_ONCE 站点本地日去重）
CREATE TABLE mkt_cms_popup_dismissals (
    popup_id       BIGINT UNSIGNED NOT NULL COMMENT '关联弹窗主键ID(mkt_cms_popups.id)',
    user_id        BIGINT UNSIGNED NOT NULL COMMENT '玩家主键ID(bd_users.id)',
    dismiss_bucket VARCHAR(16)     NOT NULL DEFAULT 'ONCE' COMMENT '关闭去重桶：ONCE永久关闭 或 YYYY-MM-DD站点本地自然日',
    site_code      VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    dismissed_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '玩家关闭确认时间(UTC)',
    is_delete      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (popup_id, user_id, dismiss_bucket),
    KEY idx_mkt_popup_dis_user (site_code, user_id, is_delete, popup_id),
    CONSTRAINT chk_mkt_popup_dis_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_popup_dis_popup FOREIGN KEY (popup_id)  REFERENCES mkt_cms_popups(id),
    CONSTRAINT fk_mkt_popup_dis_user  FOREIGN KEY (user_id)   REFERENCES bd_users(id),
    CONSTRAINT fk_mkt_popup_dis_site  FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='C端玩家公告弹窗关闭记录表(支持永久关闭与按站点自然日去重)';

-- 6. RBAC 权限菜单种子（编号段 2101~2104，挂载在 2025 内容管理 CMS 目录下）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2101, 2025, 'cms_popups_page',       'cms:popup:read',         'MENU',   JSON_OBJECT('zh-Hans','C端公告与玩家消息','zh-Hant','C端公告與玩家消息','en','Player Popups & Inbox'), '/cms/popups', 57, 1, 'sys:migration_0020', 'sys:migration_0020'),
    (2102, 2101, 'cms_popups_write',      'cms:popup:write',        'ACTION', JSON_OBJECT('zh-Hans','编辑与发布C端弹窗','zh-Hant','編輯與發佈C端彈窗','en','Manage & Publish Popups'), '', 58, 1, 'sys:migration_0020', 'sys:migration_0020'),
    (2103, 2101, 'cms_player_notif_read', 'cms:player_notif:read',  'ACTION', JSON_OBJECT('zh-Hans','查看主动发信台账','zh-Hant','查看主動發信台帳','en','View Player Inbox Batches'), '', 59, 1, 'sys:migration_0020', 'sys:migration_0020'),
    (2104, 2101, 'cms_player_notif_send', 'cms:player_notif:write', 'ACTION', JSON_OBJECT('zh-Hans','主动发送玩家站内信','zh-Hant','主動發送玩家站內信','en','Send Player Inbox Messages'), '', 60, 1, 'sys:migration_0020', 'sys:migration_0020');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2101, 'sys:migration_0020', 'sys:migration_0020'),
    (1001, 2102, 'sys:migration_0020', 'sys:migration_0020'),
    (1001, 2103, 'sys:migration_0020', 'sys:migration_0020'),
    (1001, 2104, 'sys:migration_0020', 'sys:migration_0020'),
    (1002, 2101, 'sys:migration_0020', 'sys:migration_0020'),
    (1002, 2102, 'sys:migration_0020', 'sys:migration_0020'),
    (1002, 2103, 'sys:migration_0020', 'sys:migration_0020'),
    (1002, 2104, 'sys:migration_0020', 'sys:migration_0020'),
    (1005, 2101, 'sys:migration_0020', 'sys:migration_0020'),
    (1005, 2103, 'sys:migration_0020', 'sys:migration_0020');

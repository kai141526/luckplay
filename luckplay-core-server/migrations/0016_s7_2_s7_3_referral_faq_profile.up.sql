-- 0016_s7_2_s7_3_referral_faq_profile.up.sql
-- S7.2 C2C 好友一级邀请返佣与同源四语 FAQ + S7.3 独立玩家资料表（昵称/像素头像/风控匿名屏蔽）
-- 严格遵守：全雪花 BIGINT UNSIGNED id(§1.4)、审计软删(§1.5)、全表全字段中文 COMMENT(§1.6)、零浮点、零明文 PII、零 ALTER TABLE 既有表

-- 1. 站点 C2C 一级好友邀请配置表（未配置即关闭，复用 S7.1 司库托管预算池）
CREATE TABLE mkt_referral_configs (
    id                       BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code                VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    currency                 CHAR(3)         NOT NULL COMMENT '站点结算币种ISO代码',
    is_enabled               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否启用邀请返佣：0关闭 1开启',
    rebate_bps               INT UNSIGNED    NOT NULL DEFAULT 200 COMMENT '好友实付消费返佣万分比(1~2000，如200表示2.00%)',
    monthly_friend_cap       INT UNSIGNED    NOT NULL DEFAULT 20 COMMENT '邀请人单自然月最多计奖好友人数上限',
    monthly_rebate_cap_minor BIGINT          NOT NULL DEFAULT 0 COMMENT '邀请人单自然月最高返佣封顶金额(本币最小单位，>0生效)',
    escrow_pool_code         VARCHAR(64)     NOT NULL COMMENT '绑定司库托管预算池编码(关联br_treasury_escrow_pools.pool_code)',
    version                  BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete                TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by                VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by                VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at               DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at               DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_ref_cfg_site (site_code),
    CONSTRAINT chk_mkt_ref_cfg_enabled CHECK (is_enabled IN (0, 1)),
    CONSTRAINT chk_mkt_ref_cfg_bps     CHECK (rebate_bps BETWEEN 1 AND 2000),
    CONSTRAINT chk_mkt_ref_cfg_fcap    CHECK (monthly_friend_cap >= 1),
    CONSTRAINT chk_mkt_ref_cfg_rcap    CHECK (monthly_rebate_cap_minor >= 0),
    CONSTRAINT chk_mkt_ref_cfg_del     CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_ref_cfg_site     FOREIGN KEY (site_code)        REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_mkt_ref_cfg_pool     FOREIGN KEY (escrow_pool_code) REFERENCES br_treasury_escrow_pools(pool_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='站点好友一级邀请返佣配置表(每站一条，未配置即关闭)';

-- 2. 玩家专属邀请码主表（1:1 永久稳定，换邮不变）
CREATE TABLE mkt_referral_codes (
    id            BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    user_id       BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    site_code     VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    referral_code VARCHAR(16)     NOT NULL COMMENT '全局唯一8位大写邀请码(去易混字符0/O/1/I)',
    is_delete     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_ref_code_user (user_id),
    UNIQUE KEY uq_mkt_ref_code_val  (referral_code),
    KEY idx_mkt_ref_code_site (site_code, id),
    CONSTRAINT chk_mkt_ref_code_del  CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_ref_code_user  FOREIGN KEY (user_id)   REFERENCES bd_users(id),
    CONSTRAINT fk_mkt_ref_code_site  FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家专属邀请码主表(一人一码，永久有效且换邮保留)';

-- 3. 好友一级邀请绑定关系表（被邀人终身仅可绑一次，注册5分钟内且未首充前有效）
CREATE TABLE mkt_referral_bindings (
    id              BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code       VARCHAR(16)     NOT NULL COMMENT '所属站点编码(禁跨站互邀)',
    inviter_user_id BIGINT UNSIGNED NOT NULL COMMENT '邀请人玩家主键ID(关联bd_users.id)',
    invitee_user_id BIGINT UNSIGNED NOT NULL COMMENT '被邀请好友玩家主键ID(关联bd_users.id)',
    referral_code   VARCHAR(16)     NOT NULL COMMENT '绑定时使用的邀请码快照',
    bound_at        DATETIME(6)     NOT NULL COMMENT '完成绑定时间(UTC)',
    is_delete       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_ref_bind_invitee (invitee_user_id),
    KEY idx_mkt_ref_bind_inviter (site_code, inviter_user_id, id DESC),
    CONSTRAINT chk_mkt_ref_bind_noself CHECK (inviter_user_id <> invitee_user_id),
    CONSTRAINT chk_mkt_ref_bind_del    CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_ref_bind_site    FOREIGN KEY (site_code)       REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_mkt_ref_bind_inviter FOREIGN KEY (inviter_user_id) REFERENCES bd_users(id),
    CONSTRAINT fk_mkt_ref_bind_invitee FOREIGN KEY (invitee_user_id) REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='C2C好友一级邀请绑定关系表(禁自邀/互邀/跨站，终身仅绑一次)';

-- 4. 邀请人自然月配额行锁表（行锁严格守卫月度计奖好友人数上限与月度返佣金额封顶）
CREATE TABLE mkt_referral_monthly_quotas (
    id                      BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code               VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    inviter_user_id         BIGINT UNSIGNED NOT NULL COMMENT '邀请人玩家主键ID(关联bd_users.id)',
    month_key               CHAR(7)         NOT NULL COMMENT '站点时区自然月标识(格式YYYY-MM，如2026-12)',
    currency                CHAR(3)         NOT NULL COMMENT '站点结算币种ISO代码',
    qualified_friends_count INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '当月已产生有效计奖返佣的好友人数',
    accrued_rebate_minor    BIGINT          NOT NULL DEFAULT 0 COMMENT '当月累计已计提并发放的返佣总额(本币最小单位)',
    version                 BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_ref_mq_inviter_month (site_code, inviter_user_id, month_key),
    CONSTRAINT chk_mkt_ref_mq_accrued CHECK (accrued_rebate_minor >= 0),
    CONSTRAINT chk_mkt_ref_mq_del     CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_ref_mq_site     FOREIGN KEY (site_code)       REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_mkt_ref_mq_inviter  FOREIGN KEY (inviter_user_id) REFERENCES bd_users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='邀请人自然月返佣人数与金额双封顶行锁表(并发计提防超额)';

-- 5. 好友返佣增量计提与领取不可变明细表（关联 S7.1 mkt_reward_grants 统一发放总账）
CREATE TABLE mkt_referral_accruals (
    id              BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    accrual_no      VARCHAR(32)     NOT NULL COMMENT '返佣领取流水号(如REF20261223XXXX)',
    site_code       VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    month_key       CHAR(7)         NOT NULL COMMENT '站点时区自然月标识(YYYY-MM)',
    inviter_user_id BIGINT UNSIGNED NOT NULL COMMENT '邀请人玩家主键ID(关联bd_users.id)',
    invitee_user_id BIGINT UNSIGNED NOT NULL COMMENT '贡献返佣的一级好友玩家主键ID(关联bd_users.id)',
    binding_id      BIGINT UNSIGNED NOT NULL COMMENT '关联绑定关系ID(mkt_referral_bindings.id)',
    currency        CHAR(3)         NOT NULL COMMENT '结算币种ISO代码',
    base_minor      BIGINT          NOT NULL COMMENT '本次增量计奖基数(min(实付净充值, 实付开包)扣减历史已计提部分)',
    rebate_bps      INT UNSIGNED    NOT NULL COMMENT '领取时生效返佣万分比快照',
    rebate_minor    BIGINT          NOT NULL COMMENT '本次实际入账返佣金额(本币最小单位，>0)',
    cost_micro_usd  BIGINT          NOT NULL COMMENT '折合托管池消耗微美元(1 USD = 1,000,000)',
    credit_bucket   VARCHAR(16)     NOT NULL COMMENT '实际入账免费桶：FREE 或 FREE_LOCKED',
    grant_id        BIGINT UNSIGNED NOT NULL COMMENT '关联S7.1统一营销发放总账ID(mkt_reward_grants.id)',
    idempotency_key VARCHAR(128)    NOT NULL COMMENT '幂等防重键',
    is_delete       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    UNIQUE KEY uq_mkt_ref_acc_no   (accrual_no),
    UNIQUE KEY uq_mkt_ref_acc_idem (idempotency_key),
    KEY idx_mkt_ref_acc_inviter_month (site_code, inviter_user_id, month_key, invitee_user_id),
    CONSTRAINT chk_mkt_ref_acc_base   CHECK (base_minor > 0),
    CONSTRAINT chk_mkt_ref_acc_rebate CHECK (rebate_minor > 0),
    CONSTRAINT chk_mkt_ref_acc_cost   CHECK (cost_micro_usd > 0),
    CONSTRAINT chk_mkt_ref_acc_del    CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_ref_acc_site    FOREIGN KEY (site_code)       REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_mkt_ref_acc_inviter FOREIGN KEY (inviter_user_id) REFERENCES bd_users(id),
    CONSTRAINT fk_mkt_ref_acc_invitee FOREIGN KEY (invitee_user_id) REFERENCES bd_users(id),
    CONSTRAINT fk_mkt_ref_acc_bind    FOREIGN KEY (binding_id)      REFERENCES mkt_referral_bindings(id),
    CONSTRAINT fk_mkt_ref_acc_grant   FOREIGN KEY (grant_id)        REFERENCES mkt_reward_grants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='好友一级返佣增量计提不可变明细表(关联S7.1统一发放总账与托管池)';

-- 6. 同源四语帮助中心 FAQ 表（英文主列 + 四语 JSON + 动态站点参数占位符）
CREATE TABLE mkt_cms_faqs (
    id            BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    site_code     VARCHAR(16)     NOT NULL COMMENT '所属站点编码(关联cnf_sites.site_code)',
    category      VARCHAR(32)     NOT NULL COMMENT '分类编码：GENERAL常规 TOPUP充值 SHIPPING发货 CASHOUT折现 FAIRNESS公平性',
    question_en   VARCHAR(255)    NOT NULL COMMENT '英文主问题标题',
    answer_en     TEXT            NOT NULL COMMENT '英文主回答正文(支持白名单动态占位符如{{currency}})',
    question_i18n JSON            NOT NULL COMMENT '四语问题JSON(en/th/zh-Hans/zh-Hant)',
    answer_i18n   JSON            NOT NULL COMMENT '四语回答JSON(en/th/zh-Hans/zh-Hant，发布时强校验必填语言齐平)',
    show_on_home  TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否首页精选展示：0否 1是',
    show_in_vault TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否藏品库快捷帮助展示：0否 1是',
    sort_order    INT             NOT NULL DEFAULT 100 COMMENT '排序权重(越小越靠前)',
    status        VARCHAR(16)     NOT NULL DEFAULT 'DRAFT' COMMENT '状态：DRAFT草稿 PUBLISHED已发布 ARCHIVED已下架',
    version       BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    KEY idx_mkt_faq_site_pub (site_code, status, sort_order, id),
    CONSTRAINT chk_mkt_faq_home   CHECK (show_on_home IN (0, 1)),
    CONSTRAINT chk_mkt_faq_vault  CHECK (show_in_vault IN (0, 1)),
    CONSTRAINT chk_mkt_faq_status CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
    CONSTRAINT chk_mkt_faq_del    CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_mkt_faq_site    FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='同源四语帮助中心FAQ表(首页精选/全站公开/藏品库同源更新)';

-- 7. S7.3 独立玩家公开资料表（1:1 关联 bd_users，不改 bd_users 热表，零明文 PII）
CREATE TABLE bd_user_profiles (
    user_id                BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '玩家主键ID(1:1关联bd_users.id)',
    site_code              VARCHAR(16)     NOT NULL COMMENT '所属站点编码',
    nickname               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '玩家展示昵称(允许重名，<=32字符NFC校验，禁PII)',
    nickname_hidden        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否被风控屏蔽匿名：0正常 1已屏蔽(玩家改合规名后自动解除)',
    nickname_hidden_reason VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '风控屏蔽原因记录',
    avatar_kind            VARCHAR(16)     NOT NULL DEFAULT 'PRESET' COMMENT '头像类型：PRESET内置像素头像 UPLOAD上传头像',
    avatar_preset_id       VARCHAR(32)     NOT NULL DEFAULT 'px-01' COMMENT '内置20枚像素头像编号(px-01..px-20)',
    avatar_media_key       VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '上传头像相对存储路径(仅perm/相对路径，零完整URL)',
    version                BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本号',
    is_delete              TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识',
    update_by              VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识',
    created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    KEY idx_bd_up_site_hidden (site_code, nickname_hidden, user_id),
    CONSTRAINT chk_bd_up_hidden CHECK (nickname_hidden IN (0, 1)),
    CONSTRAINT chk_bd_up_kind   CHECK (avatar_kind IN ('PRESET','UPLOAD')),
    CONSTRAINT chk_bd_up_del    CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_bd_up_user    FOREIGN KEY (user_id)   REFERENCES bd_users(id),
    CONSTRAINT fk_bd_up_site    FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='玩家公开展示资料表(昵称、20枚像素头像与风控匿名屏蔽，独立于bd_users热表)';

-- 8. S7.2 + S7.3 RBAC 权限菜单种子（独立编号段 2071~2075，绝不与 S7.1 2061~2069 冲突）
INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2071, 2025, 'mkt_referral_page',   'marketing:referral:read',  'MENU',   JSON_OBJECT('zh-Hans','好友邀请返佣','zh-Hant','好友邀請返傭','en','C2C Referrals'), '/marketing/referrals', 52, 1, 'sys:migration_0016', 'sys:migration_0016'),
    (2072, 2071, 'mkt_referral_write',  'marketing:referral:write', 'ACTION', JSON_OBJECT('zh-Hans','配置好友邀请规则','zh-Hant','配置好友邀請規則','en','Configure Referral Rules'), '', 53, 1, 'sys:migration_0016', 'sys:migration_0016'),
    (2073, 2025, 'cms_faq_page',        'cms:faq:read',             'MENU',   JSON_OBJECT('zh-Hans','四语帮助中心FAQ','zh-Hant','四語幫助中心FAQ','en','4-Language FAQ'), '/cms/faqs', 54, 1, 'sys:migration_0016', 'sys:migration_0016'),
    (2074, 2073, 'cms_faq_write',       'cms:faq:write',            'ACTION', JSON_OBJECT('zh-Hans','编辑与发布FAQ','zh-Hant','編輯與發佈FAQ','en','Manage & Publish FAQs'), '', 55, 1, 'sys:migration_0016', 'sys:migration_0016'),
    (2075, 2025, 'user_profile_mod',    'user:profile:moderate',    'ACTION', JSON_OBJECT('zh-Hans','风控屏蔽玩家昵称','zh-Hant','風控屏蔽玩家暱稱','en','Hide Player Nickname'), '', 56, 1, 'sys:migration_0016', 'sys:migration_0016');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2071, 'sys:migration_0016', 'sys:migration_0016'),
    (1001, 2072, 'sys:migration_0016', 'sys:migration_0016'),
    (1001, 2073, 'sys:migration_0016', 'sys:migration_0016'),
    (1001, 2074, 'sys:migration_0016', 'sys:migration_0016'),
    (1001, 2075, 'sys:migration_0016', 'sys:migration_0016'),
    (1002, 2071, 'sys:migration_0016', 'sys:migration_0016'),
    (1002, 2072, 'sys:migration_0016', 'sys:migration_0016'),
    (1002, 2073, 'sys:migration_0016', 'sys:migration_0016'),
    (1002, 2074, 'sys:migration_0016', 'sys:migration_0016'),
    (1002, 2075, 'sys:migration_0016', 'sys:migration_0016'),
    (1003, 2071, 'sys:migration_0016', 'sys:migration_0016'),
    (1003, 2075, 'sys:migration_0016', 'sys:migration_0016'),
    (1005, 2071, 'sys:migration_0016', 'sys:migration_0016'),
    (1005, 2073, 'sys:migration_0016', 'sys:migration_0016');

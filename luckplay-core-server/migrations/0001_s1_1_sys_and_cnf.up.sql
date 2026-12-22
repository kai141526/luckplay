-- 0001_s1_1_sys_and_cnf.up.sql
-- 范围：后台RBAC/会话/双签/熔断/风控告警/审计日志 + 多国站点/分用途策略/不可变双边汇率
-- 规范：雪花主键id(§1.4) + 逻辑删除与操作人审计字段(§1.5) + 全表全字段中文COMMENT(§1.6) + UTC DATETIME(6) + 零浮点零明文PII

CREATE TABLE sys_operators (
    id                 BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    username           VARCHAR(64)     NOT NULL COMMENT '管理员登录用户名(非明文玩家PII)',
    display_name       VARCHAR(128)    NOT NULL COMMENT '管理员后台展示名称',
    password_hash      VARCHAR(255)    NOT NULL COMMENT '密码哈希串(Argon2id格式，严禁存明文)',
    status             ENUM('ACTIVE','DISABLED','LOCKED') NOT NULL DEFAULT 'ACTIVE' COMMENT '账号状态：ACTIVE正常 DISABLED停用 LOCKED锁定',
    is_super_admin     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否超级管理员：0否 1是',
    allowed_sites_json JSON            NOT NULL COMMENT '授权可访问站点编码白名单JSON数组，如["TH"]或["*"]',
    preferred_locale   VARCHAR(16)     NOT NULL DEFAULT 'zh-Hans' COMMENT '后台工作界面默认语言：zh-Hans简中 zh-Hant繁中 en英文',
    last_login_at      DATETIME(6)     NULL COMMENT '最近一次成功登录时间(UTC)',
    is_delete          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    active_username    VARCHAR(64)     GENERATED ALWAYS AS (IF(is_delete = 0, username, NULL)) STORED COMMENT '未删除态用户名生成列(用于软删后允许重建唯一索引)',
    create_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>，禁存明文PII)',
    update_by          VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>，禁存明文PII)',
    created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_operators_active_username (active_username),
    KEY idx_sys_operators_status (is_delete, status),
    CONSTRAINT chk_sys_operators_is_delete CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台管理员主表';

CREATE TABLE sys_operator_sessions (
    id                  BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    operator_id         BIGINT UNSIGNED NOT NULL COMMENT '关联管理员ID(sys_operators.id)',
    token_hash          CHAR(64)        NOT NULL COMMENT '256位Opaque会话令牌的SHA-256十六进制摘要(永久唯一，不存明文Token)',
    idle_expires_at     DATETIME(6)     NOT NULL COMMENT '空闲滑动过期时间(UTC，无操作满3小时失效)',
    absolute_expires_at DATETIME(6)     NOT NULL COMMENT '会话绝对寿命上限时间(UTC，签发后满12小时强制失效)',
    revoked_at          DATETIME(6)     NULL COMMENT '主动吊销时间(UTC，非空表示已失效)',
    revoke_reason       VARCHAR(64)     NULL COMMENT '吊销原因码(如LOGOUT/OPERATOR_DISABLED/ADMIN_KICK)',
    last_seen_at        DATETIME(6)     NOT NULL COMMENT '最近一次活跃访问时间(UTC)',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_op_sessions_token_hash (token_hash),
    KEY idx_sys_op_sessions_op_active (operator_id, is_delete, revoked_at, idle_expires_at),
    CONSTRAINT chk_sys_op_sessions_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_op_sessions_operator FOREIGN KEY (operator_id) REFERENCES sys_operators(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台管理员有状态会话表(3小时滑动/12小时绝对上限)';

CREATE TABLE sys_roles (
    id               BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    role_code        VARCHAR(64)     NOT NULL COMMENT '角色唯一编码(如SUPER_ADMIN/SITE_OPS/RISK_APPROVER)',
    role_name        VARCHAR(128)    NOT NULL COMMENT '角色中文或展示名称',
    description      VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '角色职责说明',
    is_enabled       TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '启用状态：0停用 1启用',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    active_role_code VARCHAR(64)     GENERATED ALWAYS AS (IF(is_delete = 0, role_code, NULL)) STORED COMMENT '未删除态角色编码生成列(用于软删后允许重建唯一索引)',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_roles_active_code (active_role_code),
    CONSTRAINT chk_sys_roles_is_delete CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台RBAC角色字典表';

CREATE TABLE sys_menus (
    id               BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    parent_id        BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '父级菜单ID(sys_menus.id，顶级节点为0)',
    menu_code        VARCHAR(64)     NOT NULL COMMENT '菜单节点唯一编码',
    perm_code        VARCHAR(128)    NOT NULL COMMENT '接口鉴权权限码(如site:config:write/fx:rate:write)',
    menu_type        ENUM('DIR','MENU','ACTION') NOT NULL COMMENT '节点类型：DIR目录 MENU页面菜单 ACTION按钮或接口权限点',
    title_i18n       JSON            NOT NULL COMMENT '菜单多语言标题JSON(zh-Hans/zh-Hant/en)',
    route_path       VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '前端路由路径(ACTION类型可为空)',
    sort_order       INT             NOT NULL DEFAULT 0 COMMENT '同级排序权重(升序排列)',
    is_enabled       TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '启用状态：0停用 1启用',
    is_delete        TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    active_menu_code VARCHAR(64)     GENERATED ALWAYS AS (IF(is_delete = 0, menu_code, NULL)) STORED COMMENT '未删除态菜单编码生成列(用于软删后允许重建唯一索引)',
    create_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by        VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_menus_active_code (active_menu_code),
    KEY idx_sys_menus_parent (is_delete, parent_id, sort_order),
    KEY idx_sys_menus_perm (is_delete, perm_code),
    CONSTRAINT chk_sys_menus_is_delete CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台RBAC菜单与权限点字典表';

CREATE TABLE sys_operator_roles (
    operator_id BIGINT UNSIGNED NOT NULL COMMENT '管理员ID(sys_operators.id)',
    role_id     BIGINT UNSIGNED NOT NULL COMMENT '角色ID(sys_roles.id)',
    is_delete   TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1已解除关联',
    create_by   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (operator_id, role_id),
    KEY idx_sys_op_roles_active (operator_id, is_delete),
    CONSTRAINT chk_sys_op_roles_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_op_roles_operator FOREIGN KEY (operator_id) REFERENCES sys_operators(id),
    CONSTRAINT fk_sys_op_roles_role     FOREIGN KEY (role_id)     REFERENCES sys_roles(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='管理员与角色多对多关联表';

CREATE TABLE sys_role_menus (
    role_id    BIGINT UNSIGNED NOT NULL COMMENT '角色ID(sys_roles.id)',
    menu_id    BIGINT UNSIGNED NOT NULL COMMENT '菜单/权限点ID(sys_menus.id)',
    is_delete  TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1已解除关联',
    create_by  VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by  VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (role_id, menu_id),
    KEY idx_sys_role_menus_active (role_id, is_delete),
    CONSTRAINT chk_sys_role_menus_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_role_menus_role FOREIGN KEY (role_id) REFERENCES sys_roles(id),
    CONSTRAINT fk_sys_role_menus_menu FOREIGN KEY (menu_id) REFERENCES sys_menus(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='角色与菜单权限多对多关联表';

CREATE TABLE sys_webauthn_credentials (
    id                  BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    credential_id       VARCHAR(128)    NOT NULL COMMENT 'WebAuthn硬件凭证外部唯一标识',
    operator_id         BIGINT UNSIGNED NOT NULL COMMENT '归属管理员ID(sys_operators.id)',
    algorithm           ENUM('ED25519','ECDSA_P256') NOT NULL COMMENT '硬件公钥签名算法：ED25519或ECDSA_P256',
    public_key_der      VARBINARY(512)  NOT NULL COMMENT '硬件公钥字节数据(DER/原始公钥)',
    pub_key_fingerprint CHAR(64)        NOT NULL COMMENT '公钥SHA-256指纹(永久唯一，严禁同一物理钥匙绑定多人)',
    label               VARCHAR(128)    NOT NULL DEFAULT '' COMMENT '硬件钥匙备注名(如YubiKey-主钥匙)',
    sign_count          BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '硬件防克隆签名递增计数器',
    revoked_at          DATETIME(6)     NULL COMMENT '凭证吊销时间(UTC，非空表示已作废)',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_webauthn_cred_id (credential_id),
    UNIQUE KEY uq_sys_webauthn_fp (pub_key_fingerprint),
    KEY idx_sys_webauthn_op (operator_id, is_delete, revoked_at),
    CONSTRAINT chk_sys_webauthn_cred_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_webauthn_operator FOREIGN KEY (operator_id) REFERENCES sys_operators(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='管理员硬件双签公钥凭证表(Phase 3对接真实YubiKey)';

CREATE TABLE sys_webauthn_challenges (
    id              BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    challenge_code  CHAR(36)        NOT NULL COMMENT '一次性签名挑战UUID编号',
    operator_id     BIGINT UNSIGNED NOT NULL COMMENT '发起挑战的管理员ID(sys_operators.id)',
    site_code       VARCHAR(16)     NOT NULL COMMENT '关联站点编码(如TH)',
    action_type     VARCHAR(64)     NOT NULL COMMENT '高危动作类型(如FX_RATE_PUBLISH/CASHOUT_APPROVE)',
    target_digest   CHAR(64)        NOT NULL COMMENT '绑定的业务目标摘要SHA-256十六进制串',
    challenge_bytes VARBINARY(128)  NOT NULL COMMENT '高熵随机挑战字节串',
    expires_at      DATETIME(6)     NOT NULL COMMENT '挑战过期时间(UTC)',
    consumed_at     DATETIME(6)     NULL COMMENT '挑战核销消费时间(UTC，一次性防重放)',
    is_delete       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_challenges_code (challenge_code),
    KEY idx_sys_challenges_exp (expires_at),
    CONSTRAINT chk_sys_challenges_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_challenges_operator FOREIGN KEY (operator_id) REFERENCES sys_operators(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='硬件双签一次性挑战防重放表';

CREATE TABLE sys_maker_checker_approvals (
    id                  BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID(全局锁序T0-1第5层按id ASC加锁)',
    approval_no         VARCHAR(64)     NOT NULL COMMENT '对外可读双签审批单号(如APR-20261222-...)',
    site_code           VARCHAR(16)     NOT NULL COMMENT '业务归属站点编码(如TH)',
    action_type         VARCHAR(64)     NOT NULL COMMENT '高危审批动作类型(FX_RATE_PUBLISH/CASHOUT_APPROVE/CASHOUT_REROUTE等)',
    target_order_id     VARCHAR(128)    NOT NULL COMMENT '绑定的目标业务单号或资源版本键',
    amount_minor        BIGINT          NOT NULL COMMENT '绑定的金额或核心数值(正整数最小单位，汇率调幅场景存标尺整数)',
    currency            CHAR(3)         NOT NULL COMMENT 'ISO-4217三位大写币种编码(如THB/USD)',
    dest_hash           CHAR(64)        NOT NULL COMMENT '目标收款/业务载荷SHA-256摘要(64位小写十六进制，严禁明文PII)',
    target_digest       CHAR(64)        NOT NULL COMMENT '内核kernel/killswitch.ComputeTargetDigest计算的完整防篡改摘要',
    auth_mode           ENUM('DEV_DUAL_OPERATOR','WEBAUTHN_HARDWARE') NOT NULL COMMENT '双签模式：DEV_DUAL_OPERATOR开发双人确认 WEBAUTHN_HARDWARE生产硬件双签',
    maker_operator_id   BIGINT UNSIGNED NOT NULL COMMENT '发起人(第一签)管理员ID(sys_operators.id)',
    maker_key_id        VARCHAR(128)    NULL COMMENT '第一签硬件凭证ID(Dev模式可为空)',
    maker_signature     VARBINARY(512)  NULL COMMENT '第一签密码学签名数据',
    maker_signed_at     DATETIME(6)     NOT NULL COMMENT '第一签确认时间(UTC)',
    checker_operator_id BIGINT UNSIGNED NULL COMMENT '复核人(第二签)管理员ID，强制不等于maker_operator_id',
    checker_key_id      VARCHAR(128)    NULL COMMENT '第二签硬件凭证ID(Dev模式可为空)',
    checker_signature   VARBINARY(512)  NULL COMMENT '第二签密码学签名数据',
    checker_signed_at   DATETIME(6)     NULL COMMENT '第二签确认时间(UTC)',
    status              ENUM('PENDING_CHECKER','APPROVED','CONSUMED','REJECTED','EXPIRED') NOT NULL DEFAULT 'PENDING_CHECKER' COMMENT '审批状态：PENDING_CHECKER待复核 APPROVED已通过待消费 CONSUMED已一次性消费 REJECTED已驳回 EXPIRED已过期',
    expires_at          DATETIME(6)     NOT NULL COMMENT '审批有效期截止时间(UTC)',
    consumed_at         DATETIME(6)     NULL COMMENT '被目标写事务原子核销的时间(UTC，严禁二次消费)',
    open_target_digest  CHAR(64)        GENERATED ALWAYS AS (IF(status IN ('PENDING_CHECKER','APPROVED'), target_digest, NULL)) STORED COMMENT '未终态目标摘要生成列(过期或驳回后允许重新发起同目标双签)',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变历史表，应用层禁置1)',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_sys_mc_approval_no (approval_no),
    UNIQUE KEY uq_sys_mc_open_target_digest (site_code, action_type, target_order_id, open_target_digest),
    KEY idx_sys_mc_site_status (site_code, status, expires_at),
    CONSTRAINT chk_sys_mc_is_delete    CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_sys_mc_distinct_ops CHECK (checker_operator_id IS NULL OR checker_operator_id <> maker_operator_id),
    CONSTRAINT chk_sys_mc_amount_pos   CHECK (amount_minor > 0),
    CONSTRAINT fk_sys_mc_maker   FOREIGN KEY (maker_operator_id)   REFERENCES sys_operators(id),
    CONSTRAINT fk_sys_mc_checker FOREIGN KEY (checker_operator_id) REFERENCES sys_operators(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='异员2/2双签审批记录表(不可变历史表)';

CREATE TABLE sys_kill_switches (
    site_code      VARCHAR(16)     NOT NULL DEFAULT 'GLOBAL' COMMENT '生效范围：GLOBAL全站或具体站点编码(如TH)',
    switch_key     VARCHAR(64)     NOT NULL COMMENT '熔断开关名(GLOBAL_WRITE/CASHIER_DEPOSIT/PACK_DRAW/CASH_BUYBACK/PHYSICAL_SHIP)',
    is_tripped     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否已熔断：0正常放行 1熔断拦截',
    config_version BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '递增配置版本号(防在途事务跨越熔断重置)',
    reason_code    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '触发熔断原因码',
    is_delete      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (site_code, switch_key),
    CONSTRAINT chk_sys_ks_is_delete CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='全站及分站点熔断开关状态表';

CREATE TABLE sys_risk_alerts (
    id          BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    site_code   VARCHAR(16)     NOT NULL COMMENT '告警归属站点编码(GLOBAL或具体国家码如TH)',
    category    VARCHAR(64)     NOT NULL COMMENT '告警分类(LOW_STOCK_STOP/ORACLE_CRASH_STOP/STRATEGY_A_UNSOLVABLE/FX_SWING_GUARD等)',
    severity    ENUM('INFO','WARN','CRITICAL') NOT NULL COMMENT '告警级别：INFO提示 WARN警告 CRITICAL严重熔断',
    ref_type    VARCHAR(64)     NOT NULL COMMENT '关联业务对象类型(SKU/PACK/FX/ORDER等)',
    ref_id      VARCHAR(128)    NOT NULL COMMENT '关联业务对象ID或编码',
    detail_json JSON            NOT NULL COMMENT '告警结构化上下文JSON(严禁包含玩家明文PII)',
    status      ENUM('OPEN','ACKED','RESOLVED') NOT NULL DEFAULT 'OPEN' COMMENT '处理状态：OPEN未处理 ACKED已确认 RESOLVED已解决',
    resolved_by BIGINT UNSIGNED NULL COMMENT '处理关闭人管理员ID(sys_operators.id)',
    resolved_at DATETIME(6)     NULL COMMENT '处理关闭时间(UTC)',
    is_delete   TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by   VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    KEY idx_sys_alerts_site_status (site_code, is_delete, status, id DESC),
    CONSTRAINT chk_sys_alerts_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_alerts_resolved_by FOREIGN KEY (resolved_by) REFERENCES sys_operators(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='内部风控与熔断告警记录表';

CREATE TABLE sys_audit_logs (
    id            BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    operator_id   BIGINT UNSIGNED NOT NULL COMMENT '执行操作的管理员ID(sys_operators.id)',
    site_code     VARCHAR(16)     NOT NULL COMMENT '操作归属站点编码(GLOBAL或具体国家码)',
    action        VARCHAR(64)     NOT NULL COMMENT '操作动作编码(如SITE_UPDATE/POLICY_PUBLISH/FX_PUBLISH)',
    resource_type VARCHAR(64)     NOT NULL COMMENT '被操作资源类型(SITE/POLICY/FX_RATE/APPROVAL等)',
    resource_id   VARCHAR(128)    NOT NULL COMMENT '被操作资源主键或编码',
    request_id    VARCHAR(64)     NOT NULL COMMENT '关联HTTP请求链路追踪ID(X-Request-ID)',
    before_json   JSON            NULL COMMENT '变更前脱敏快照JSON(禁存玩家明文PII)',
    after_json    JSON            NULL COMMENT '变更后脱敏快照JSON(禁存玩家明文PII)',
    is_delete     TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变历史表，应用层禁置1)',
    create_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>)',
    update_by     VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>)',
    created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '操作发生时间(UTC)',
    updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    KEY idx_sys_audit_site_time (site_code, created_at DESC, id DESC),
    KEY idx_sys_audit_operator  (operator_id, id DESC),
    CONSTRAINT chk_sys_audit_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_sys_audit_operator FOREIGN KEY (operator_id) REFERENCES sys_operators(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台全量操作审计日志表(只追加不可变)';

CREATE TABLE cnf_sites (
    site_code        VARCHAR(16)      NOT NULL COMMENT '国家/站点唯一业务主键(如TH/MY/SG/GLOBAL)',
    site_name_i18n   JSON             NOT NULL COMMENT '站点多语言名称JSON(en/th/zh-Hans/zh-Hant)',
    currency         CHAR(3)          NOT NULL COMMENT '站点交易主币种ISO-4217三位大写码(如THB/USD)',
    display_symbol   VARCHAR(16)      NOT NULL COMMENT '货币展示符号(如฿/$)',
    display_decimals TINYINT UNSIGNED NOT NULL DEFAULT 2 COMMENT '货币小数精度位数(2表示1主单位=100最小整数单位minor，0表示无小数)',
    iana_timezone    VARCHAR(64)      NOT NULL COMMENT '站点官方IANA时区(如Asia/Bangkok，供Admin运营零换算与日切)',
    calendar_type    ENUM('GREGORIAN') NOT NULL DEFAULT 'GREGORIAN' COMMENT '站点历法类型：固定GREGORIAN公历',
    languages_json   JSON             NOT NULL COMMENT '前端语言菜单有序数组JSON，如["th","en","zh-Hans","zh-Hant"]',
    default_language VARCHAR(16)      NOT NULL COMMENT '站点默认前端语言码(如th)',
    settlement_mode  ENUM('LOCAL_CURRENCY','USD_BASE') NOT NULL DEFAULT 'LOCAL_CURRENCY' COMMENT '结算模式：LOCAL_CURRENCY本币记账 USD_BASE美元记账展示换算',
    is_enabled       TINYINT(1)       NOT NULL DEFAULT 0 COMMENT '站点开放开关：0关闭 1启用(默认关闭，遵循未配置即关闭红线)',
    version          BIGINT UNSIGNED  NOT NULL DEFAULT 1 COMMENT '乐观锁递增版本号(防并发覆盖)',
    is_delete        TINYINT(1)       NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by        VARCHAR(64)      NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/sys:<worker>)',
    update_by        VARCHAR(64)      NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/sys:<worker>)',
    created_at       DATETIME(6)      NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at       DATETIME(6)      NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (site_code),
    KEY idx_cnf_sites_enabled (is_delete, is_enabled),
    CONSTRAINT chk_cnf_sites_is_delete CHECK (is_delete IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多国站点基础主配置表';

CREATE TABLE cnf_site_policies (
    id           BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    site_code    VARCHAR(16)     NOT NULL COMMENT '归属站点编码(cnf_sites.site_code)',
    purpose      VARCHAR(32)     NOT NULL COMMENT '策略用途分类(TOPUP充值/FIRST_DEPOSIT首充/CASHOUT折现/SHIPPING发货/PACK_MARGIN毛利/WRITEOFF核损)',
    version      BIGINT UNSIGNED NOT NULL COMMENT '同一(site_code,purpose)下严格递增版本号(乐观锁校验)',
    is_active    TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '是否当前生效版本：0历史归档 1当前生效(未配置即关闭)',
    config_json  JSON            NOT NULL COMMENT '该用途的完整策略参数JSON(通道开关/限额/秒付及双签门槛/目标毛利等)',
    effective_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '策略生效时间(UTC)',
    is_delete    TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '发布人标识(op:<id>)',
    update_by    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>)',
    created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_cnf_site_policies_ver (site_code, purpose, version),
    KEY idx_cnf_site_policies_active (site_code, purpose, is_delete, is_active, version DESC),
    CONSTRAINT chk_cnf_policies_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT fk_cnf_policies_site FOREIGN KEY (site_code) REFERENCES cnf_sites(site_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多国分用途版本化业务策略表(未配置即关闭)';

CREATE TABLE cnf_fx_rate_versions (
    id                       BIGINT UNSIGNED NOT NULL COMMENT '雪花主键ID',
    site_code                VARCHAR(16)     NOT NULL COMMENT '归属站点编码(cnf_sites.site_code)',
    currency                 CHAR(3)         NOT NULL COMMENT '站点本币ISO-4217三位大写码(如THB)',
    version                  BIGINT UNSIGNED NOT NULL COMMENT '该站点严格递增的不可变汇率版本号',
    buy_rate_micro           BIGINT          NOT NULL COMMENT '买入汇率整数(1USD对应本币主单位*1000000，如34.5678THB存34567800，平台收USD)',
    sell_rate_micro          BIGINT          NOT NULL COMMENT '卖出汇率整数(1USD对应本币主单位*1000000，约束sell_rate_micro>=buy_rate_micro)',
    fiat_payout_fee_minor    BIGINT          NOT NULL DEFAULT 0 COMMENT '本地法币渠道单笔代付手续费(站点本币最小整数单位minor)',
    usdt_trc20_fee_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT 'USDT-TRC20单笔提现链上手续费(micro_usd，1USD=1000000)',
    usdt_bep20_fee_micro_usd BIGINT          NOT NULL DEFAULT 0 COMMENT 'USDT-BEP20单笔提现链上手续费(micro_usd，1USD=1000000)',
    approval_id              BIGINT UNSIGNED NULL COMMENT '关联双签审批ID(sys_maker_checker_approvals.id，单次或24h累计调幅>5%时必填)',
    effective_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '汇率版本生效时间(UTC)',
    is_delete                TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除(不可变历史表，应用层禁置1)',
    create_by                VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '发布人标识(op:<id>)',
    update_by                VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>)',
    created_at               DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at               DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    PRIMARY KEY (id),
    UNIQUE KEY uq_cnf_fx_site_ver (site_code, version),
    UNIQUE KEY uq_cnf_fx_approval (approval_id),
    KEY idx_cnf_fx_site_effective (site_code, effective_at DESC, version DESC),
    CONSTRAINT chk_cnf_fx_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_cnf_fx_spread    CHECK (buy_rate_micro > 0 AND sell_rate_micro >= buy_rate_micro),
    CONSTRAINT chk_cnf_fx_fees      CHECK (fiat_payout_fee_minor >= 0 AND usdt_trc20_fee_micro_usd >= 0 AND usdt_bep20_fee_micro_usd >= 0),
    CONSTRAINT fk_cnf_fx_site     FOREIGN KEY (site_code)   REFERENCES cnf_sites(site_code),
    CONSTRAINT fk_cnf_fx_approval FOREIGN KEY (approval_id) REFERENCES sys_maker_checker_approvals(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='站点不可变手动双边汇率与通道费用版本表(不可变历史表)';

-- 初始系统种子数据：全站熔断开关 + 基础角色与S1.1菜单权限
INSERT INTO sys_kill_switches (site_code, switch_key, is_tripped, config_version, reason_code, create_by, update_by) VALUES
    ('GLOBAL', 'GLOBAL_WRITE',    0, 1, '', 'sys:migration_0001', 'sys:migration_0001'),
    ('GLOBAL', 'CASHIER_DEPOSIT', 0, 1, '', 'sys:migration_0001', 'sys:migration_0001'),
    ('GLOBAL', 'PACK_DRAW',       0, 1, '', 'sys:migration_0001', 'sys:migration_0001'),
    ('GLOBAL', 'CASH_BUYBACK',    0, 1, '', 'sys:migration_0001', 'sys:migration_0001'),
    ('GLOBAL', 'PHYSICAL_SHIP',   0, 1, '', 'sys:migration_0001', 'sys:migration_0001');

INSERT INTO sys_roles (id, role_code, role_name, description, is_enabled, create_by, update_by) VALUES
    (1001, 'SUPER_ADMIN',    '超级管理员', '全站与系统级配置最高权限角色', 1, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 'SITE_OPS',       '站点运营',   '授权站点配置、策略与汇率维护角色', 1, 'sys:migration_0001', 'sys:migration_0001'),
    (1003, 'RISK_APPROVER',  '风控复核员', '异员双签复核与风控审批角色', 1, 'sys:migration_0001', 'sys:migration_0001'),
    (1004, 'WAREHOUSE_OPS',  '仓管运营',   '主仓入库与发货履约角色', 1, 'sys:migration_0001', 'sys:migration_0001'),
    (1005, 'FINANCE_VIEWER', '财务只读',   '站点报表与汇率只读查询角色', 1, 'sys:migration_0001', 'sys:migration_0001');

INSERT INTO sys_menus (id, parent_id, menu_code, perm_code, menu_type, title_i18n, route_path, sort_order, is_enabled, create_by, update_by) VALUES
    (2001, 0,    'sys_sites_dir',    'site:config:read',      'DIR',    JSON_OBJECT('zh-Hans','站点与配置','zh-Hant','站點與配置','en','Sites & Config'), '/sites', 10, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2002, 2001, 'site_config_page', 'site:config:read',      'MENU',   JSON_OBJECT('zh-Hans','多国站点配置','zh-Hant','多國站點配置','en','Site Config'), '/sites/config', 11, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2003, 2002, 'site_config_edit', 'site:config:write',     'ACTION', JSON_OBJECT('zh-Hans','编辑站点配置','zh-Hant','編輯站點配置','en','Edit Site Config'), '', 12, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2004, 2001, 'site_policy_page', 'site:policy:read',      'MENU',   JSON_OBJECT('zh-Hans','业务策略管理','zh-Hant','業務策略管理','en','Site Policies'), '/sites/policies', 20, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2005, 2004, 'site_policy_edit', 'site:policy:write',     'ACTION', JSON_OBJECT('zh-Hans','发布策略版本','zh-Hant','發布策略版本','en','Publish Policy'), '', 21, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2006, 2001, 'fx_rate_page',     'fx:rate:read',          'MENU',   JSON_OBJECT('zh-Hans','双边汇率管理','zh-Hant','雙邊匯率管理','en','FX Rates'), '/sites/fx-rates', 30, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2007, 2006, 'fx_rate_edit',     'fx:rate:write',         'ACTION', JSON_OBJECT('zh-Hans','发布汇率版本','zh-Hant','發布匯率版本','en','Publish FX Rate'), '', 31, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2008, 2001, 'approval_page',    'approval:cosign:read',  'MENU',   JSON_OBJECT('zh-Hans','双签审批台','zh-Hant','雙簽審批台','en','Co-Sign Approvals'), '/sites/approvals', 40, 1, 'sys:migration_0001', 'sys:migration_0001'),
    (2009, 2008, 'approval_confirm', 'approval:cosign:write', 'ACTION', JSON_OBJECT('zh-Hans','发起/复核双签','zh-Hant','發起/覆核雙簽','en','Confirm Co-Sign'), '', 41, 1, 'sys:migration_0001', 'sys:migration_0001');

INSERT INTO sys_role_menus (role_id, menu_id, create_by, update_by) VALUES
    (1001, 2001, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2002, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2003, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2004, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2005, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2006, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2007, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2008, 'sys:migration_0001', 'sys:migration_0001'),
    (1001, 2009, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2001, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2002, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2003, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2004, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2005, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2006, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2007, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2008, 'sys:migration_0001', 'sys:migration_0001'),
    (1002, 2009, 'sys:migration_0001', 'sys:migration_0001'),
    (1003, 2001, 'sys:migration_0001', 'sys:migration_0001'),
    (1003, 2006, 'sys:migration_0001', 'sys:migration_0001'),
    (1003, 2008, 'sys:migration_0001', 'sys:migration_0001'),
    (1003, 2009, 'sys:migration_0001', 'sys:migration_0001'),
    (1005, 2001, 'sys:migration_0001', 'sys:migration_0001'),
    (1005, 2002, 'sys:migration_0001', 'sys:migration_0001'),
    (1005, 2004, 'sys:migration_0001', 'sys:migration_0001'),
    (1005, 2006, 'sys:migration_0001', 'sys:migration_0001');

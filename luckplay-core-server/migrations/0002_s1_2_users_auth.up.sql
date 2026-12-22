-- 0002_s1_2_users_auth.up.sql
-- S1.2 玩家零 PII 主档、多通道身份、双端 Opaque 会话与核验声明
-- 严格遵守蓝图 §1.4 (雪花 BIGINT UNSIGNED id，禁 AUTO_INCREMENT)、§1.5 (审计软删)、§1.6 (全中文 COMMENT)、T0-6 (零明文 PII)

CREATE TABLE bd_users (
    id                      BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    public_uid              VARCHAR(32)     NOT NULL COMMENT '对外稳定玩家编号(如LPxxxxxxxx，全局永久唯一，禁含PII)',
    site_code               VARCHAR(16)     NOT NULL COMMENT '注册锁定的所属站点编码(关联cnf_sites.site_code，单币隔离)',
    home_currency           CHAR(3)         NOT NULL COMMENT '注册锁定的主结算币种ISO代码(如THB/MYR/USD)',
    account_mode            VARCHAR(32)     NOT NULL DEFAULT 'NORMAL' COMMENT '账号风控模式：NORMAL正常 RISK_WATCH观察',
    is_frozen               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否冻结：0正常 1冻结(冻结即秒级拦截并吊销全端会话)',
    first_deposit_completed TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '是否已完成首充解锁：0未完成 1已完成(仅合格外部实付充值置1)',
    active_primary_rail     VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '当前激活的原路退本主轨(空串未定/FIAT/CRYPTO_USDT)',
    first_deposit_rail      VARCHAR(32)     NOT NULL DEFAULT '' COMMENT '首次合格充值轨道(空串未定/FIAT/CRYPTO_USDT)',
    is_delete               TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by               VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    created_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at              DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_bd_users_is_delete CHECK (is_delete IN (0, 1)),
    CONSTRAINT chk_bd_users_is_frozen CHECK (is_frozen IN (0, 1)),
    CONSTRAINT chk_bd_users_first_dep CHECK (first_deposit_completed IN (0, 1)),
    UNIQUE KEY uq_bd_users_public_uid (public_uid),
    KEY idx_bd_users_site_frozen (site_code, is_frozen, is_delete, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='玩家基础主表(零明文邮箱/手机号/IP，按site_code锁定本币)';

CREATE TABLE bd_user_identities (
    id                  BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    user_id             BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    provider_namespace  VARCHAR(32)     NOT NULL COMMENT '登录通道命名空间：EMAIL_OTP邮箱OTP，预留WHATSAPP_OTP/PHONE_SMS_OTP/GOOGLE_OIDC/LINE_OIDC',
    subject_key         CHAR(64)        NOT NULL COMMENT '规范化登录标识的HMAC-SHA256摘要(64位小写Hex，严禁存明文邮箱/手机号)',
    active_identity_key VARCHAR(98) GENERATED ALWAYS AS (IF(is_delete = 0, CONCAT(provider_namespace, ':', subject_key), NULL)) STORED COMMENT '有效身份唯一生成列(支持S7.3换邮逻辑软删后重建不冲突)',
    verified_at         DATETIME(6)     NULL COMMENT '该登录通道最近核验通过时间(UTC)',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_bd_user_identities_is_delete CHECK (is_delete IN (0, 1)),
    UNIQUE KEY uq_bd_user_identities_active (active_identity_key),
    KEY idx_bd_user_identities_user (user_id, provider_namespace, is_delete)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='玩家多通道登录身份映射表(零明文PII，预留多OTP与OIDC扩展)';

CREATE TABLE bd_user_sessions (
    id                  BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    user_id             BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    site_code           VARCHAR(16)     NOT NULL COMMENT '会话绑定站点编码(与bd_users.site_code一致)',
    token_hash          CHAR(64)        NOT NULL COMMENT '高熵Opaque会话令牌的SHA-256摘要(64位小写Hex，严禁存明文Token)',
    sign_key_cipher     VARBINARY(128)  NOT NULL COMMENT '每会话独立256位写请求签名密钥(session_sign_key)的AES-256-GCM密文(含Nonce与Tag)',
    device_id           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '客户端设备标识(UUID，用于写请求Nonce域隔离与审计)',
    client_type         ENUM('WEB','IOS','ANDROID') NOT NULL COMMENT '客户端形态：WEB网页Cookie承载 IOS/ANDROID原生App Bearer承载',
    idle_expires_at     DATETIME(6)     NOT NULL COMMENT '7天无操作滑动过期时间(UTC，活跃请求按1小时节流顺延)',
    absolute_expires_at DATETIME(6)     NOT NULL COMMENT '30天绝对寿命过期上限(UTC，不可顺延)',
    last_touched_at     DATETIME(6)     NOT NULL COMMENT '最近一次写库续期时间(UTC，用于1小时续期节流判断)',
    revoked_at          DATETIME(6)     NULL COMMENT '主动登出/全端踢下线/冻结吊销时间(UTC，NULL表示有效)',
    is_delete           TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by           VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_bd_user_sessions_is_delete CHECK (is_delete IN (0, 1)),
    UNIQUE KEY uq_bd_user_sessions_token_hash (token_hash),
    KEY idx_bd_user_sessions_user_active (user_id, revoked_at, is_delete, idle_expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='玩家双端有状态Opaque会话表(7天滑动/30天绝对过期与秒级吊销)';

CREATE TABLE bd_user_verification_claims (
    id              BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID',
    user_id         BIGINT UNSIGNED NOT NULL COMMENT '所属玩家主键ID(关联bd_users.id)',
    claim_type      VARCHAR(32)     NOT NULL COMMENT '核验声明类型(如EMAIL_VERIFIED/PHONE_VERIFIED/RISK_KYC_TIER)',
    claim_hmac      CHAR(64)        NOT NULL COMMENT '核验内容HMAC-SHA256摘要(64位小写Hex，零明文PII)',
    assurance_level VARCHAR(16)     NOT NULL DEFAULT 'LOW' COMMENT '核验置信等级：LOW基础 MEDIUM中级 HIGH高级',
    verified_at     DATETIME(6)     NOT NULL COMMENT '核验完成时间(UTC)',
    is_delete       TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
    create_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    update_by       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
    created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
    updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)',
    CONSTRAINT chk_bd_user_claims_is_delete CHECK (is_delete IN (0, 1)),
    KEY idx_bd_user_claims_user_type (user_id, claim_type, is_delete, verified_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='玩家零明文PII核验声明表(记录脱敏凭证摘要与核验等级)';

ALTER TABLE cnf_otp_provider_configs
  ADD COLUMN config_json JSON NOT NULL
    DEFAULT (JSON_OBJECT())
    COMMENT '供应商非敏感扩展配置，禁止存储任何凭据及密钥'
    AFTER manual_deny_codes,
  ADD CONSTRAINT chk_otp_provider_config_object
    CHECK (JSON_TYPE(config_json) = 'OBJECT');

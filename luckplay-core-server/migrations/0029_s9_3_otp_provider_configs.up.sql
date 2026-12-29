CREATE TABLE cnf_otp_provider_configs (
  id BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '供应商配置雪花主键',
  channel VARCHAR(24) NOT NULL COMMENT '验证码通道编码，如SMS',
  provider_code VARCHAR(32) NOT NULL COMMENT '全局供应商编码，如UEASYTEL',
  is_enabled TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '供应商开关，零关闭一启用',
  auto_sync_sites TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '是否自动纳入已启用站点的有效区号',
  manual_allow_codes JSON NOT NULL COMMENT '手动增加的国际区号数组，含加号',
  manual_deny_codes JSON NOT NULL COMMENT '手动禁用的国际区号数组，优先于所有允许项',
  version BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '乐观锁版本，从一开始',
  is_delete TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '删除标志，零正常一删除',
  create_by VARCHAR(64) NOT NULL COMMENT '创建者',
  update_by VARCHAR(64) NOT NULL COMMENT '更新者',
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间，协调世界时',
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间，协调世界时',
  UNIQUE KEY uk_otp_provider (channel,provider_code),
  CONSTRAINT chk_otp_provider_flags CHECK (is_enabled IN (0,1) AND auto_sync_sites IN (0,1) AND is_delete IN (0,1)),
  CONSTRAINT chk_otp_provider_arrays CHECK (JSON_TYPE(manual_allow_codes)='ARRAY' AND JSON_TYPE(manual_deny_codes)='ARRAY')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='全局验证码供应商开关及国际区号覆盖规则';

INSERT INTO cnf_otp_provider_configs
  (id,channel,provider_code,is_enabled,auto_sync_sites,manual_allow_codes,manual_deny_codes,create_by,update_by)
VALUES
  (131280645883293725,'SMS','UEASYTEL',1,1,JSON_ARRAY(),JSON_ARRAY(),'sys:migration_0029','sys:migration_0029');

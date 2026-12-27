ALTER TABLE mkt_referral_configs
  ADD COLUMN invitee_bonus_enabled TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '受邀好友首充加赠开关，1 开启，0 关闭',
  ADD COLUMN invitee_bonus_bps INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '受邀好友首充加赠比例，基点，100 表示百分之一',
  ADD COLUMN invitee_bonus_cap_minor BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '受邀好友首充加赠上限，站点币种最小单位';

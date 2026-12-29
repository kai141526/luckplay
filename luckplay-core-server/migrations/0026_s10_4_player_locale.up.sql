ALTER TABLE bd_user_profiles ADD COLUMN preferred_locale VARCHAR(16) NULL DEFAULT NULL COMMENT '玩家主动选择的语言，未设置或未知时使用英文' AFTER site_code;

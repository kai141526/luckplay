ALTER TABLE cnf_otp_provider_configs
  DROP CHECK chk_otp_provider_config_object,
  DROP COLUMN config_json;

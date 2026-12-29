ALTER TABLE sys_scheduled_tasks
  MODIFY COLUMN domain_code VARCHAR(32) NOT NULL COMMENT '业务域编码，如支付、物流或藏品域',
  MODIFY COLUMN task_type VARCHAR(64) NOT NULL COMMENT '域内到期动作编码，须注册对应处理器';

UPDATE sys_job_schedules SET
  desc_i18n=JSON_OBJECT('zh-Hans','充值关单、运费查证与藏品发货期限。仅可调整扫描间隔。','zh-Hant','充值關單、運費查證與藏品發貨期限。僅可調整掃描間隔。','en','Top-ups, shipping payments and item shipping deadlines. Only the polling interval is editable.'),
  version=version+1,update_by='sys:migration_0027'
 WHERE job_code='core_shipping_timeout_sweeper';

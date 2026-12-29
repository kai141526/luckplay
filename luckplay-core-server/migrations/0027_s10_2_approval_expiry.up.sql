ALTER TABLE sys_scheduled_tasks
  MODIFY COLUMN domain_code VARCHAR(32) NOT NULL COMMENT '业务域编码：PAYMENTS 支付、SHIPPING 物流、VAULT 藏品、ADMINAUTH 管理员审批',
  MODIFY COLUMN task_type VARCHAR(64) NOT NULL COMMENT '到期动作：TOPUP_EXPIRE 充值关单、SHIPPING_EXPIRE 运费查证、SHIP_DEADLINE 藏品发货资格到期、APPROVAL_EXPIRE 通用双签审批到期';

UPDATE sys_job_schedules SET
  desc_i18n=JSON_OBJECT('zh-Hans','充值关单、运费查证、藏品发货期限与通用双签审批到期。仅可调整扫描间隔。','zh-Hant','充值關單、運費查證、藏品發貨期限與通用雙簽審批到期。僅可調整掃描間隔。','en','Top-ups, shipping payments, item shipping deadlines and dual approval expiry. Only the polling interval is editable.'),
  version=version+1,update_by='sys:migration_0027'
 WHERE job_code='core_shipping_timeout_sweeper';

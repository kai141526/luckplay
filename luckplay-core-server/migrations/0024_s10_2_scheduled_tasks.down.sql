UPDATE sys_job_schedules SET domain_code='SHIPPING',
 title_i18n=JSON_OBJECT('zh-Hans','发货运费 30 分钟超时清扫','zh-Hant','發貨運費 30 分鐘超時清掃','en','Shipping Payment 30m Sweeper'),
 desc_i18n=JSON_OBJECT('zh-Hans','自动核查超期未付运费包裹并释放锁定藏品（底座保护不可页面停用）','zh-Hant','自動核查超期未付運費包裹並釋放鎖定藏品','en','Reconciles expired shipping fee attempts and releases locked vault items (read-only)'),
 last_run_at=NULL,last_status='HEALTHY',version=version+1,update_by='sys:rollback_0024'
 WHERE job_code='core_shipping_timeout_sweeper';
ALTER TABLE sys_job_schedules DROP COLUMN poll_interval_seconds;
DROP TABLE IF EXISTS sys_scheduled_tasks;

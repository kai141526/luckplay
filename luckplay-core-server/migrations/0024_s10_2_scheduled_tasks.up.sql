CREATE TABLE sys_scheduled_tasks (
  id BIGINT UNSIGNED NOT NULL COMMENT '雪花主键，接口序列化为字符串',
  site_code VARCHAR(16) NOT NULL COMMENT '归属站点编码，必须与业务对象一致',
  domain_code VARCHAR(32) NOT NULL COMMENT '业务域编码，如支付、物流或藏品域',
  task_type VARCHAR(64) NOT NULL COMMENT '域内到期动作编码，须注册对应处理器',
  business_id BIGINT UNSIGNED NOT NULL COMMENT '所属业务记录的雪花主键',
  execute_at DATETIME(6) NOT NULL COMMENT '业务计划执行时间，UTC，重试不改此值',
  next_run_at DATETIME(6) NOT NULL COMMENT '下次可领取时间，UTC，首次等于计划执行时间',
  version BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '任务代次，改期、取消及重新排程时递增',
  status ENUM('PENDING','PROCESSING','RETRY_WAIT','SUCCEEDED','CANCELLED','DEAD_LETTER') NOT NULL DEFAULT 'PENDING' COMMENT '状态：待执行、执行中、等待重试、成功、取消、死信',
  lease_token BIGINT UNSIGNED NULL COMMENT '本次领取的唯一雪花令牌，阻止旧执行者回写',
  locked_until DATETIME(6) NULL COMMENT '执行租约截止时间，UTC，超时可回收',
  retry_count INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '本代任务累计重试次数',
  last_error VARCHAR(255) NOT NULL DEFAULT '' COMMENT '最近一次脱敏错误摘要，禁止写入个人信息和密钥',
  finished_at DATETIME(6) NULL COMMENT '本代任务成功、取消或进入死信的时间，UTC',
  create_by VARCHAR(64) NOT NULL COMMENT '创建人或系统任务的脱敏标识',
  update_by VARCHAR(64) NOT NULL COMMENT '最后修改人或系统任务的脱敏标识',
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间，UTC',
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '最后修改时间，UTC',
  PRIMARY KEY (id),
  UNIQUE KEY uq_scheduled_business (site_code,domain_code,task_type,business_id),
  KEY idx_scheduled_due (status,next_run_at,id),
  KEY idx_scheduled_lease (status,locked_until,id),
  KEY idx_scheduled_site (site_code,status,next_run_at,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='统一到期任务，按业务对象排程、改期、取消与补偿';

ALTER TABLE sys_job_schedules
  ADD COLUMN poll_interval_seconds SMALLINT UNSIGNED NULL
  COMMENT '常驻到期扫描器的空闲轮询秒数，其他任务为空，不改变业务有效期'
  AFTER interval_minutes;

UPDATE sys_job_schedules SET domain_code='SCHEDULED', poll_interval_seconds=1,
 title_i18n=JSON_OBJECT('zh-Hans','统一到期扫描器','zh-Hant','統一到期掃描器','en','Deadline worker'),
 desc_i18n=JSON_OBJECT('zh-Hans','充值关单、运费查证与藏品发货期限。仅可调整扫描间隔。','zh-Hant','充值關單、運費查證與藏品發貨期限。僅可調整掃描間隔。','en','Top-ups, shipping payments and item shipping deadlines. Only the polling interval is editable.'),
 last_run_at=NULL,last_status='IDLE',version=version+1,update_by='sys:migration_0024'
 WHERE job_code='core_shipping_timeout_sweeper';

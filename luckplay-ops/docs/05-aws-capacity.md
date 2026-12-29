# Luckplay 泰国站 · 托管优先与分阶段部署

2026-12-29 · [工作流总入口](index.html#budget) · [开发索引](INDEX.md) · [安全边界 T0-6](00-top0-invariants.md#t0-6气隙边界pull-only-与零明文-pii)

**开发准则：能用托管就用托管，按阶段开通。** 优先降低安全、故障恢复和维护风险。五个 Zone 表示信任边界，主机数量按实际需求确定。原六台 EC2 方案及每月 $423.26 仅作历史比较。本页为设计预算，未采购、未部署、未经容量验证。

## 什么时候开通

| 阶段 | 先做什么 | 后续投入的依据 |
|---|---|---|
| 首批数据写入前 | 确定 RDS MySQL 版本、字符集与迁移脚本，开通隔离的测试库和私有 S3 测试桶。确定对象路径、域名、密钥与备份策略。及早申请支付、邮件、物流等账号和沙箱 | 先验证数据导出、恢复、回调签名、重复通知、退款和对账。生产数据直接进最终库和桶，禁止先落到临时自建生产库再搬迁 |
| 约 300 日活，峰值约 20 并发 | 按下表启用托管入口、双区核心 API 与 Hub、RDS 主备、分区缓存、监控与审计。抓价限并发随 Hub，过期任务由现有 Worker 执行 | 真实资金上线前完成双签、恢复演练、回调去重和告警验收。真实物流按 S9.2 单独隔离，不等日活达标 |
| 约 2,000 日活 | 复测交易与采集混合负载。若抓价影响支付则独立部署，外联缓存需容灾时加副本。验证多实例后开启按指标扩缩 | 抓价独立常驻 0.5 核 / 1 GiB 约 +$20.24，外联副本 +$12.85/月。只启用这两项时约 $862.44/月，其他扩容另计 |
| 更高并发或活动前 | 按瓶颈评估数据库升配、只读副本、队列分流和灾备。先压测再调整容量上限 | API P95、错误率、数据库慢查询与锁等待、队列最老消息年龄、到期任务延迟和恢复目标优先于日活数字 |

日活是复盘时间点，不触发自动采购。可提前扩容，也可保持现有规格。生产和测试均全天运行，不定时开关机。参考 Luka 的 Fargate 小规格多副本部署。先验证任务幂等与数据库连接预算，再试 Core API 2–6、Hub 2–4，CPU 目标分别 60% 和 65%，扩容冷却 60 秒、缩容 300 秒，按实测校准。Worker 按积压和处理时长扩缩。RDS 算力单独变更，存储建议从 100 GB 自动增至最多 300 GB，扩后不自动缩小。

## 哪些能力继续复用

- [S10.2 到期任务](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.2-scheduled-tasks-and-expiry.md) 已有充值过期、运费过期、藏品发货期限和审批过期。沿用业务表截止时间、持久化任务和 [Core Worker](../../luckplay-core-server/cmd/server/main.go) 的处理逻辑。首期不另开 EventBridge Scheduler，不重复投递同一业务动作。发布前验收重启补跑、并发领取和只释放一次。
- 现有 NATS JetStream 保持可用。首次生产接入前选定托管队列，优先比较兼容 JetStream 的托管服务和 SQS。SQS 需适配并验证主动拉取、确认、顺序、重投、死信、回放及账本幂等。切换前核对未消费消息和回滚路径，单一消费者链路生效。未通过验收不得直接切换。
- 新增第三方依赖时，在对应切片写明托管候选、数据归属、可导出格式、区域、权限、费用、故障降级和退出路径。自建例外说明兼容性或隔离原因及维护人。沙箱先行，付费及生产权限按上线计划审批。

## VPC 与安全边界

生产、测试各自独立 VPC，无默认互通，角色、密钥、桶、队列、日志和数据分开。生产跨两个可用区，容器均无公网 IP。安全组按调用方与端口授权，公网入口与私网接口分开。

| 边界 | 允许路径与上线检查 |
|---|---|
| Zone 1 | Cloudflare → AWS WAF / ALB → Core 玩家端口 9999 或 Hub 回调端口 18711。仅允许授权回源，默认拒绝其他路由。验证源站 mTLS、IP 哈希、CSP 和限流。ALB 无法承担的逻辑保留在受控边缘或应用中，验证前不下线现有代理 |
| Zone 2 | 隔离子网不配公网或 NAT 默认路由，禁正向代理，限制 DNS。仅走私网访问核心 RDS、独立缓存、Hub 签名接口 18712、主动拉取队列和必要 AWS 端点。外联无核心库凭据，禁止反向写入 |
| Zone 3 / 4 | 每可用区一个 NAT，支付方登记两组出口 IP。限制外联目的地，NAT 仅作地址转换。Hub 多副本须验证抓价互斥。真实仓配启用前执行 [S9.2](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md) 的 Zone 4 独立隔离验收 |
| Zone 5 | 管理员经身份验证、MFA 和私有通道访问内网 9443，保留 mTLS 与业务双签。公网 ALB 禁止管理路由。日常 AI 只读脱敏指标，变更需列出 Terraform plan、价差、回退方案，经批准后使用短期角色并审计 |

## 约 300 日活的月费基线

泰国 ap-southeast-7，每月 730 小时，Linux x86 按需，美元税前。以下沿用 12 月讨论的预算单价。先核实账号区域、服务与规格可用性，再报价。

| 生产项目 | 规格与计算口径 | 美元/月 |
|---|---|---:|
| ECS Fargate | Core API ×2、Core Worker ×1、Hub ×2，各 0.5 核 / 1 GiB。管理连接器 ×2，各 0.25 核 / 0.5 GiB | 121.44 |
| RDS MySQL | db.t4g.medium，2 核 / 4 GiB，Multi-AZ，计算 133.59，100 GB gp3 主备 24.80。开启加密、删除保护、14 天备份和时间点恢复 | 158.39 |
| ElastiCache | Valkey cache.t4g.micro，核心主备、外联单节点，独立 ACL 与 TLS。验证 Lua、锁、故障切换和外联单点降级 | 38.55 |
| 入口和出口 | ALB 16.57、容量预留 5、双 NAT 73.22、4 个公网 IPv4 14.60 | 109.39 |
| 私网端点 | ECR API、ECR Docker、Logs、Secrets Manager、SQS 各两区，另配 S3 网关端点 | 85.41 |
| 安全与监控 | WAF 15、Secrets Manager 6、KMS 3、CloudTrail 3、GuardDuty 10、CloudWatch 15 | 52.00 |
| 存储和其他 | S3 5、备份 10、CF Workers 5、ECR 3、队列暂按 SQS 2、流量 20 | 45.00 |
| **生产小计** | | **610.18** |
| 测试计算 | API 和 Hub 各 0.5 核 / 1 GiB，Worker 和管理连接器各 0.25 核 / 0.5 GiB，均单副本 | 60.72 |
| 测试数据 | 单可用区 RDS db.t4g.small 50 GB 39.78，两套单节点 Valkey 25.70 | 65.48 |
| 测试网络及其他 | 单 NAT 与 IPv4 40.26、五个单区接口端点 42.71、日志与存储等 10。私有入口，无公网 ALB | 92.97 |
| **测试小计** | | **219.17** |
| **合计** | 预算汇率 7.2，约 ¥5,971/月 | **829.35** |

如仅用 Mock 且已验证管理连接器、镜像拉取和日志等均无需测试公网出口，可减 $40.26 至 $789.09/月。此前约 ¥5,681 的估算仅适用于该条件。真实通道前按 [S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md) 在授权沙箱联调，禁止测试使用生产密钥或真实资金。

以上为预算，不封顶。未含独立物流、托管 NATS 实际报价差额、私有通道许可、额外端点、DNS 防火墙、回调公网入口、税费与超额用量。采购前复核 [Fargate](https://aws.amazon.com/fargate/pricing/)、[RDS](https://aws.amazon.com/rds/mysql/pricing/)、[ElastiCache](https://aws.amazon.com/elasticache/pricing/)、[VPC](https://aws.amazon.com/vpc/pricing/) 和 [PrivateLink](https://aws.amazon.com/privatelink/pricing/)。

## 验收与回退

按 [S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md) 的实际品类映射统计采集量，模拟 1 万、5 万、10 万 SKU。先测交易基线，再叠加夜间采集回放、批量维护、价格裁决和 20 并发交易。压测使用隔离数据与模拟渠道。独立限制抓价并发与消费批次，优先处理支付回调。记录完成窗口、队列最老消息年龄、交易 P95、锁等待、慢 SQL、IOPS 和 CPU 积分。测试环境用于功能验证，容量结论需同规格复测。

演练单区故障、数据库主备切换、连接重试、缓存丢失、过期任务补跑与备份恢复。恢复库或 Redis 丢失时进入 RECONCILE_ONLY，完成对账与双签后解冻。回退应用保留新账本。监控交易失败率、备份、存储与成本，明确告警接收人。

## 媒体发布

本地保留 LocalFSStore。生产与测试各用独立私有桶，开启阻止公共访问，备份另桶。Zone 2 只经内网请求 Zone 3，禁止公网出口。Zone 3 用ECS 任务角色获取临时凭证，仅授权本环境媒体前缀所需对象操作。变量见 [配置 §4](03-prod-env-and-third-party-config.md)。Cloudflare 代理独立媒体子域名（示例 `media.example.com`），设置 `PUBLIC_MEDIA_BASE_URL` 指向该 HTTPS 域名。客户端仅使用稳定的自定义域名，禁止直接读取私有桶。数据库只存相对路径。

### Cloudflare 图片缓存（待部署）

- 测试与生产分别绑定代理域名与桶。只允许 GET/HEAD 读取已发布的公开图片，规范化路径后校验 `perm/` 及图片类型，拒绝草稿、暂存、私密文件和备份。仅缓存成功的公开图片响应。上传继续由 Zone 3 执行。
- 建议用 Cloudflare Worker 在签名前查边缘缓存，未命中时通过 OIDC 换取 AWS STS 临时凭证，签名访问固定区域的 S3 HTTPS API。只授予本环境媒体桶 `perm/*` 的 `s3:GetObject`。上线前验证账户功能及请求配额。仅开启 DNS 代理无法读取私有桶。
- 缓存键区分环境与对象版本，排除回源签名。换图使用新对象路径，撤回时先禁止回源并清除 CF 缓存。验证重复访问命中、未授权直读失败、撤回后不可读。按字节命中率估算回源量，S3 存储、GET、AWS 公网出站和 Worker 用量单独核算。
- 参考 [Cloudflare 缓存](https://developers.cloudflare.com/workers/reference/how-the-cache-works/) 和 [AWS 身份联合](https://developers.cloudflare.com/workers/configuration/federated-credentials/aws/)。

### 建议流程（待实现）：先把待转正内容由 tmp/ 复制到不可公开的 staging/，校验成功后核心事务提交 ACTIVE、业务引用及持久化发布任务。提交后复核状态，经 Zone 3 幂等复制至 perm/，校验后清理暂存。失败保留重试，监控发布延迟，避免缓存未发布时的 404。撤回时删除公开副本并失效 CDN 缓存。tmp/ 设置 1 天生命周期，另按任务状态回收无引用 staging/，禁止误删待重试文件。验收覆盖回滚、重试、撤回及跨环境拒绝。

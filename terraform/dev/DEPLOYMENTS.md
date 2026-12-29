# DEV 测试环境 · 资源与变更记录

2026-12-29 · 泰国 ap-southeast-7 · 支付沙盒准备。已部署 DEV 文件桶、主机与网络，基础服务已部署，业务应用待发布。

| 项目 | 目标 | 实际资源标识 / 验收 |
|---|---|---|
| 文件桶 | luckplay-th-test-media-736378566829，私有，SSE-S3 | 已验证泰国区、四项公共访问阻止、BucketOwnerEnforced、AES256 和 DEV 标签 |
| 网络 | 独立 VPC 10.20.0.0/16，单子网，固定公网 IPv4 | vpc-0250abd89d58cf26d，subnet-0931e3786e9ac62c3，eipalloc-0da602bf2554fce71，43.210.228.186 |
| 主机 | Ubuntu 24.04，t3.large，2 核 8 GiB，全天运行 | ap-southeast-7a，ami-039a50ff3b88dd80c，i-083da85053d8cf076，10.20.1.146。SSM 在线，已验证 Run Command |
| 加密磁盘 | gp3 系统 20 GB、数据 100 GB | 系统 vol-07819824f61629a38，数据 vol-0e6de7218018b088b，均已加密并连接。数据盘已按 UUID 挂载 /data，ext4，fstab 校验通过 |
| 应用 | Nginx、Web、Admin、Core、Hub、MySQL、Redis、NATS | MySQL 8.4、Redis 7、NATS JetStream、Nginx 健康，业务应用未发布，公网入口关闭 |
| DNS | play-k7x、core-k7x、hub-k7x、desk-k7x、res-k7x | 见 [DEV 域名配置单](../../luckplay-ops/docs/DEV-cloudflare-handoff.md)，待主域名与源站准备 |
| 通道 | 测试支付回调、S3 上传与 Worker 受限读取 | 待适配和联调，创建桶不代表应用已接入 |

预算按 730 小时估算，EC2、两块盘和公网 IPv4 约 $83.37/月，另预留 S3、备份和流量各 $5，合计约 $98.37/月，未含税和超额用量。实际费用以账单为准。单机仅用于 DEV，存在单点故障。

## 变更流水

| 日期 | 范围 | 操作与结果 | 费用变化 | 验证与回退 |
|---|---|---|---|---|
| 2026-12-29 | DEV | 新建 Terraform 配置与交接记录，未 apply | $0 | 首次部署前核对账号、资源及状态 |
| 2026-12-29 | DEV 权限预检 | CLI 身份为 luckplay-ai-ops，泰国 EC2 和 EIP 及账号桶列表为空。两套配置 validate 通过。媒体计划 4 项新增，执行首项 CreateBucket 返回 403，CreateVpc 仅 DryRun 被拒 | $0 | 未创建资源。核准[测试桶专用策略](../../luckplay-ops/deploy/aws/LuckplayDevMediaTerraform.json)后重新 plan。主机权限另审 |
| 2026-12-29 | IAM | luckplay-ai-access v2 已安装，巡检可用。DevMedia 代入被拒，桶列表仅有 CloudFormation 模板桶 | 无新增业务资源 | 旧单桶策略方案已由角色替代。v3 单图测试模板本地检查通过，待管理员更新 |
| 2026-12-29 | DEV S3 | DevBundle 两角色均可代入。LuckplayDevMedia 执行 dev/media，新增 4 项，无修改或删除。上传 smoke/luckplay.png（9841 字节） | S3 按用量，本次预计低于 $0.01 | 15 分钟签名 GET 200，SHA-256 一致，匿名 GET 403。未创建主机。恢复 Locked 可关闭部署权限，清理对象需管理员另行操作 |
| 2026-12-29 | DEV 主机 | LuckplayDevHost 执行 dev/host，新增 10 项，无修改或删除。实例 running，系统、实例、EBS 三项检查通过 | 按 730 小时约 $83.37/月 | sg-073b5b9c98ea1a280 无入站，仅 TCP 443 出站。关闭授权不会停止计费，回退前另行确认备份和资源释放 |
| 2026-12-30 | DEV SSM | LuckplayDevOps 只读验收通过，命令 fff24879-a8b1-4850-9f9e-3c14364f7c04，UID 0 | 无新增资源 | DevHost、DevMedia 代入被拒。负责人沿用原截止时间，具体时间未核实。需要提前关闭时切换 Locked |
| 2026-12-30 | DEV 初始化 | LuckplayDevOps 经 SSM 完成数据盘初始化、Docker 29.1.3、Compose 2.40.3、[运行配置与发布脚本](runtime/README.md) | 使用现有主机和磁盘 | 四容器健康，日志轮转已核实。每日泰国 03:15 同盘备份保留 7 天。空库隔离恢复通过，JetStream 暂无流。Cloudflare 及真实业务发布待验收 |

后续逐次追加日期、执行角色、代码版本、计划摘要、资源标识、月费变化、验收结果与回退依据。只记录非敏感标识，不粘贴凭证、原始状态、用户数据或含密钥的命令输出。

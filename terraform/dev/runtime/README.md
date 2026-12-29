# Luckplay 泰国 DEV 单机运维

2026-12-30 · i-083da85053d8cf076 · Ubuntu 24.04 · SSM DevOps。通过 [授权流程](../../access/README.md) 操作。只在该测试机以管理员身份执行已审查的命令。不要将密码、完整环境、数据库内容或含敏感参数的日志发送到 SSM 输出。

## 路径与首次安装

- `first-boot.sh` 是新盘首次初始化记录，会格式化指定卷。当前主机已执行初始化，日常部署禁止重复执行。数据盘按 UUID 挂载至 /data。Docker 的 systemd 单元检查挂载点，容器日志与业务数据位于数据盘。Ubuntu 的 containerd 镜像缓存仍需关注系统盘余量。
- 服务器 /opt/luckplay 存放本目录运行文件。bootstrap.sh 在新机启动四个基础服务。主机仅在本地 /data/luckplay/secrets 生成认证材料，父目录仅 root 可进入。不得提交或打印这些文件。MySQL 初始化后不得简单重建密码文件。应用接入前须另行授权并按服务分配最小权限。Redis 仅用内存。
- 日常检查用 `cd /opt/luckplay && bash verify.sh`。Docker Compose 自动重启策略 unless-stopped。日志为 local 驱动，每容器 10 MiB × 5，使用 `docker compose logs --tail 50 服务名` 在受控环境排查，输出前脱敏。
- Nginx 只在主机 127.0.0.1:8088 暴露 /healthz，其余 403。此配置仅供离线验收。接入前按 [Cloudflare 交接单](../../../luckplay-ops/docs/DEV-cloudflare-handoff.md) 准备证书、回源验证、真实域名、后台 Access 和专用回调路径，接入项目边缘风控逻辑并验收。核心服务不可直接加入公网网络，需通过独立的内部代理网络和受控路由接入。公网入站另行审批。

## 发布与回退

在 /data/luckplay/releases/版本号/ 下暂存管理员审查的 compose.yaml。版本号不可复用。只部署可信构建的不可变镜像，使用完整 @sha256 摘要、健康检查和独立应用项目 luckplay-app。检查外部网络实际名称。core、worker 仅允许 luckplay-dev_core 和 luckplay-dev_bridge，hub 使用 bridge 和 edge，web、admin 使用 edge。发布器限制常见危险配置，不能替代人工审查镜像、网络和 secrets。不要在清单内写明文凭证。

1. `bash /opt/luckplay/release.sh check 版本号` 做静态检查。发布前检查磁盘、备份、迁移兼容和回退方案。
2. 获批后 `bash /opt/luckplay/release.sh deploy 版本号`。拉取成功再更新，健康检查失败尝试恢复前一版本，首次失败关闭该应用项目。
3. `bash /opt/luckplay/release.sh rollback` 切换至 previous。发布日志用 `journalctl -t luckplay-release`。数据库迁移独立管理，应用回退不恢复数据库。当前尚未部署业务镜像，未实测业务回滚。

## 备份与恢复

- luckplay-backup.timer 每天 20:15 UTC（泰国次日 03:15）执行。检查 `systemctl list-timers luckplay-backup.timer` 和 `journalctl -u luckplay-backup.service`。手动运行 `systemctl start luckplay-backup.service`。保留七天，失败时不清旧备份。定期检查磁盘空间和最近成功时间。
- /data/luckplay/backups/UTC时间戳 含 MySQL 一致性逻辑备份、JetStream 流清单及存在时的流与消费者备份、基础配置及 SHA256SUMS。Redis 不备份。凭据不在压缩包中。此为同盘备份，整盘故障无法恢复，尚未开通异地备份和告警通知。
- 在备份目录运行 `sha256sum -c SHA256SUMS`。用 `bash /opt/luckplay/verify-restore.sh` 将最新备份临时恢复到隔离的无网络 MySQL，退出时清理临时容器和匿名卷。先检查系统盘是否可容纳解压后的库。正式恢复需停写、保留现场、另行批准，在隔离环境验证后切换。禁止直接覆盖现有库。

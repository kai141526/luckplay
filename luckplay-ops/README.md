# luckplay-ops

Luckplay 运维编排、Zone 1 边缘网关配置、自动化验收脚本与全局设计文档仓库。

## 目录说明
- `docs/`：全局真相源（Top-0 红线、架构规范、DB/i18n 蓝图、`INDEX.md` 总览、Phase 0～3 大小切片）
- `deploy/edge/`：Zone 1 Nginx + njs 反代、站点硬注入（`X-Site-Country`）、双窗口 IP 哈希与 CSP 配置
- `deploy/compose/`：本地 5-Zone 开发拓扑编排（MySQL 8 / Redis 7 / NATS JetStream / 各服务）
- `scripts/`：大切片及 Phase 级端到端验证、迁移检查与回归脚本

快速入口：打开 [docs/INDEX.md](docs/INDEX.md)。

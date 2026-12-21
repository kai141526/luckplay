# luckplay-core-server

Luckplay Zone 2 气隙核心服务 + Zone 5 内网 `:9443` 管理端 API（Go 1.25 + MySQL 8 + RAM-only Redis 7）。

## 架构铁律
- 物理/逻辑断公网，严禁在核心服务中直接访问外部第三方 HTTP API（统一经 `luckplay-external-hub` Pull-Only 交互）。
- 严格遵循 `../luckplay-ops/docs/00-top0-invariants.md`（防死锁全局锁序、零浮点账本、`Cash Cover >= 110%`、五态库存、`1e8` 票权、5.5% 净毛利、零明文 PII）。
- 数据表按 `sys_` / `cnf_` / `bd_` / `br_`（库存 `br_inv_*`）分组，迁移文件严格按小切片逐片递增落库。

## 目录结构
- `cmd/server/`：服务启动入口与公共/管理端双监听器装配
- `internal/kernel/`：跨切片纯领域内核（margin / killswitch / ledger / solvency / supply / outbox / riskip）
- `internal/platform/`：数据库、Redis、NATS Puller、多国配置读取、i18n 解析与中间件
- `internal/modules/`：按业务切片拆分的模块服务
- `migrations/`：按小切片顺序落盘的成对 `.up.sql` / `.down.sql`

> 开工前请先阅读 `../luckplay-ops/AGENTS.md` 与 `../luckplay-ops/docs/INDEX.md`，并执行 **Plan-Before-Code** 对齐。

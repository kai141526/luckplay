# luckplay-external-hub

Luckplay 外围交互与盲发物流整合服务（前期合并 Zone 3 + Zone 4；生产可零改造拆分为独立节点）。

## 内部解耦分包
- `internal/otp/`：邮箱 OTP 发送中继（Phase 1 为本地 Mock + 测试查询接口，Phase 3 切真实邮件服务）
- `internal/payment/`：法币/USDT 代收代付适配器与 Phase 1 Mock 收银台/代付模拟器（经 NATS JetStream 缓冲，供 Zone 2 主动 `Pull`）
- `internal/oracle/`：五源夜间抓价 Worker（Phase 3 接入 Yuyu-tei / SNKRDUNK / Renaiss / PriceCharting / Collectr）
- `internal/media/`：内存级 `libvips` 脱敏与遮码网关（Phase 3）
- `internal/logistics/`：`:8444` 盲发物流核销端（Phase 1 为 Mock X25519 解密与一次性 `SHP-` 核销，生产独立拆出至 Zone 4）

## 安全边界
- 本服务严禁持有 Zone 2 核心数据库直连凭据或管理后台路由。
- 开工前请先阅读 `../luckplay-ops/AGENTS.md` 与 `../luckplay-ops/docs/INDEX.md`。

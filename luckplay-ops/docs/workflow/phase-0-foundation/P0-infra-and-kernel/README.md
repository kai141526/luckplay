# Phase 0 · 大切片 P0：基础设施、5-Zone 本地拓扑与多国内核

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
搭建 5 个仓库的可构建工程骨架与本地 5-Zone Docker Compose 拓扑，并精选移植老仓 `sea-packdraw/backend/internal/kernel/` 的纯数学/守恒算法，彻底去除 MY 硬编码，为 Phase 1 业务切片提供干净稳固的底座。

## 子切片顺序
1. [P0.1 仓库骨架与本地 5-Zone 编排](P0.1-repos-and-5zone-docker.md)（`NORMAL`）
2. [P0.2 老内核纯算法移植与多国化](P0.2-kernel-port-and-multicountry.md)（`HIGH`）

## 大切片串联验收
- `docker compose up -d` 正常拉起 MySQL 8、RAM-only Redis 7、NATS JetStream、Zone 1 Nginx 反代与双 Go 服务健康探针；
- `luckplay-core-server` 纯内核单测全绿（零浮点、多国 5.5% 地板、五态库存守恒、三桶扣款与 Cover 110%）。

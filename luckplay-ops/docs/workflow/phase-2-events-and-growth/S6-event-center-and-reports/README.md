# Phase 2 · 大切片 S6：统一事件中心、3 次重试 Worker 与首批统计宽表

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
紧接 Phase 1 核心主链路跑通后落地：消费 Phase 1 各核心事务已埋点写入的 `br_outbox_events`，通过独立的消费投递追踪表 `br_event_deliveries` 实现“多消费者解耦 + `SKIP LOCKED` 并发安全扫描 + 自动退避重试 3 次 + 死信告警 + Admin 事件查询与手动重试”，并基于此幂等构建首批 `rpt_*` 统计宽表，彻底杜绝后台报表对交易大表做慢 JOIN。

## 子切片顺序
1. [S6.1 事件投递表与 3 次自动重试 Worker](S6.1-event-deliveries-and-retry-worker.md)（`HIGH` · 迁移 `0013`）
2. [S6.2 Admin 事件中心查询与手动重试](S6.2-admin-event-console.md)（`NORMAL`）
3. [S6.3 首批经营与单包损益统计宽表](S6.3-reporting-wide-tables.md)（`NORMAL` · 迁移 `0014`）

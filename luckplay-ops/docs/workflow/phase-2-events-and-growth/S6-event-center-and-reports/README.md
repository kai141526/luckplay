# Phase 2 · 大切片 S6：统一事件中心、3 次重试 Worker 与首批统计宽表

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
随着 Phase 1（`S1~S5`）6 类核心领域事件（`TOPUP_SETTLED` / `PACK_DRAWN` / `BUYBACK_SOLD` / `CASHOUT_PAID` / `PARCEL_SHIPPED` / `SHORTAGE_COMPENSATED`）全部就绪，**整个 `S6`（`S6.1 + S6.2 + S6.3`）合并为一个批次顺次落地**：
1. **事件底座与观测台（`S6.1 + S6.2` · 迁移 `0013`）**：紧接 `br_outbox_events` 落地消费投递追踪表 `br_event_deliveries`（含冗余 `business_no` 支持按可读单号 0 JOIN 秒查）、扇出器、**固定并发 `fixedDelay` + 有货连抽 + 异常退避**的 `SKIP LOCKED` 3 次自动重试 Worker、僵尸锁回收、死信告警、历史回补（Backfill）与 Admin「系统监控 → 事件中心」查询及手动重试。
2. **统计宽表与财务总览（`S6.3` · 迁移 `0014`）**：按 **UTC 小时桶（`biz_hour_utc`）** 落地纯统计聚合宽表（`rpt_site_stats_hourly` + `rpt_pack_stats_hourly` + `rpt_applied_events`），查询端可按任意整点时区（如马来总部 `UTC+8`、泰国站点 `UTC+7` 或 `UTC`）动态切日零重算；通过 `S6.1` `BackfillConsumer` 一次性回补 `S1~S5` 历史事件；参考 Luka 真实架构**不建综合订单大宽表 `rpt_order_wide`**（各业务订单列表直查各自单表游标索引，保持实时强一致）。

## 子切片顺序（可整批合并执行）
1. [S6.1 事件投递表与 3 次自动重试 Worker](S6.1-event-deliveries-and-retry-worker.md)（`HIGH` · 迁移 `0013` · 权限 `2051~2053`）
2. [S6.2 Admin 事件中心查询与手动重试](S6.2-admin-event-console.md)（`NORMAL` · 复用 `0013` 权限种子）
3. [S6.3 全站与单包小时统计宽表及财务总览](S6.3-reporting-wide-tables.md)（`NORMAL` · 迁移 `0014` · 权限 `2054~2055` · 含历史回补）

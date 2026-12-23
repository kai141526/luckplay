# Phase 2 · 大切片 S6：统一事件中心、3 次重试 Worker 与首批统计宽表

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
采用**「事件底座前置、统计宽表滞后」**两段式落地策略：
1. **事件底座与观测台（`S6.1 + S6.2` 合并前置）**：紧接 `S1.3` 已建成的 `br_outbox_events` 即可随时启动，落地消费投递追踪表 `br_event_deliveries`、扇出器、`SKIP LOCKED` 3 次自动退避重试 Worker、僵尸锁回收、死信告警与 Admin「系统监控 → 事件中心」查询及手动重试，使 `S3~S5` 与 `S7` 后续新增的各类领域事件从首日起即可实时观测与兜底重试，并内置新消费者历史回补（Backfill）能力。
2. **统计宽表与财务总览（`S6.3` 滞后至 Phase 1 完结后落地）**：待 `S3~S5` 全部 5 类核心业务事件齐备后，按 **UTC 小时桶（`biz_hour_utc`）** 落地纯统计聚合宽表（`rpt_site_stats_hourly` + `rpt_pack_stats_hourly` + `rpt_applied_events`），查询端可按任意整点时区（如马来总部 `UTC+8`、泰国站点 `UTC+7` 或 `UTC`）动态切日零重算；参考 Luka 真实架构**不建综合订单大宽表 `rpt_order_wide`**（各业务订单列表直查各自单表游标索引，保持实时强一致）。

## 子切片顺序
1. [S6.1 事件投递表与 3 次自动重试 Worker](S6.1-event-deliveries-and-retry-worker.md)（`HIGH` · 迁移 `0013` · 可与 `S6.2` 合并前置）
2. [S6.2 Admin 事件中心查询与手动重试](S6.2-admin-event-console.md)（`NORMAL` · 与 `S6.1` 同批落地）
3. [S6.3 全站与单包小时统计宽表及财务总览](S6.3-reporting-wide-tables.md)（`NORMAL` · 迁移 `0014` · 滞后至 `S3~S5` 完结后落地）

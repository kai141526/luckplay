# Phase 3 · 大切片 S8：五源夜间抓价、策略 A 切版与内存脱敏图床

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
在主业务和事件中心稳定运行后，将人工定价升级为五源自动采集参考体系（完整复用泰国站 D-090 / D-098 规则：Yuyu-tei / SNKRDUNK / Renaiss / PriceCharting / Collectr），接入 `libvips` 内存级实拍脱敏，启用策略 A 夜间自动切版与暴涨暴跌对称熔断，并补齐 Admin 分级后台任务运维调度台（底层核心 Worker 严格只读健康态 + 业务批处理按源启停/安全调时/手动触发）。

## 子切片顺序
1. [S8.1 五源夜间采集接入](S8.1-five-source-collectors.md)（`NORMAL`）
2. [S8.2 策略 A 自动切版与 `libvips` 内存脱敏](S8.2-strategy-a-and-libvips.md)（`HIGH`）
3. [S8.3 后台任务与 Worker 运维调度台](S8.3-worker-scheduler-console.md)（`NORMAL`）
4. [S8.4 Admin 固定顶栏与统一通知告警中心（含外部推送预留）](S8.4-admin-notification-center.md)（`NORMAL`）
5. [S8.5 C 端玩家消息中心与运营公告弹窗（站内信铃铛 + 定向弹窗 + 异步事件驱动）](S8.5-player-notifications-and-popups.md)（`NORMAL`）
6. [S8.6 防羊毛与反作弊风控闭环（手机强验门禁、一次性邮箱拦截与女巫聚类评分）](S8.6-anti-abuse-phone-gate-and-sybil.md)（`HIGH`）

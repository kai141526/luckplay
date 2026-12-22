# Phase 1 · 大切片 S3：选包、5 步开包揭晓、验真、藏品库与卖回

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
打通玩家核心体验闭环：在 Web 大厅按 IP 浏览卡包与精确概率 → 1x~5x 付费抽包（扣款 + Cover/库存预占 + `1e8` 公平算奖 + 快照入藏品库）→ 体验 5 步 3D 炫酷揭晓动画与离线验真 → 在藏品库留存或一键 93% 卖回秒入余额，并能在订单页查看历史记录。

## 子切片顺序
1. [S3.1 原子抽包引擎、公平算奖与藏品入库](S3.1-draw-engine-and-fairness.md)（`HIGH` · 迁移 `0007`）
2. [S3.2 Web 大厅、奖池、5 步开包动画与验真](S3.2-web-lobby-and-5step-reveal.md)（`NORMAL`）
3. [S3.3 藏品库、一键 93% 卖回与订单 5 页签外壳](S3.3-vault-sellback-and-orders.md)（`HIGH`）
4. [S3.4 首页轮播、24 小时神卡榜与实时开卡动态](S3.4-home-banners-top24h-and-live-feed.md)（`NORMAL` · 迁移 `0007b`）

## 大切片串联验收（`luckplay-ops/scripts/verify-s3.*`）
1. 玩家充值后在 Web 大厅选包 → 查奖池与概率 → 抽 1x 与 3x 连抽 → 观看 5 步开包动画并核对离线验真 `pool_hash`；
2. 1 张留存藏品库、1 张在揭晓页一键卖回、1 张在藏品库批量卖回 → 校验余额精确增加、五态库存精确回补、`br_outbox_events` 记录完整。

# Phase 1 · 大切片 S5：运区配置、邮费计算引擎、发货支付与 Mock 盲发履约

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
打通实体履约全闭环：Admin 配置按国**邮编区间/前缀运区**与方案 B 混合费率（15 格卡箱 + 大件独立按件 + 保价）；落地独立的**邮费计算与试算引擎**（参考 Luka 整单取整 + 最大余数法逐卡分摊）；玩家维护零 PII 加密地址簿 → 藏品库进发货模式下单走 Mock 运费支付（或 0 应付免付）→ 先挂卡进待买清单两步签收 → 齐货后投递 `external-hub` `:8444` Mock 盲发核销发运；同步跑通缺货赔付与原路退差。

## 子切片顺序
1. [S5.1 邮编运区费率配置与零 PII 加密地址簿](S5.1-shipping-zones-and-addresses.md)（`NORMAL` · 迁移 `0010`）
2. [S5.2 邮费计算与试算引擎（方案 B + Luka 逐卡分摊）](S5.2-shipping-fee-calculator.md)（`HIGH` · 独立纯引擎 + 试算 API）
3. [S5.3 藏品发货下单、0 元免付与 Mock 运费支付](S5.3-parcel-checkout-and-mock-pay.md)（`HIGH` · 迁移 `0011`）
4. [S5.4 待买签收、Mock `:8444` 盲发与缺货退差](S5.4-procurement-blind3pl-shortage.md)（`HIGH` · 迁移 `0012`）

## 大切片串联验收（`luckplay-ops/scripts/verify-s5.*` + `verify-phase1-e2e.*`）
1. Admin 配泰国 5 位邮编区间运区（如曼谷都市圈 / 外府 / 偏远府，各含卡箱价 + 大件件费 + 保价率/最低额）→ 玩家勾选“1 裸卡 + 1 散包 + 1 原封盒”混装试算 → 核对 6 格=1 卡箱 + 1 大件 + 整单一次取整保价（最大余数法逐卡分摊和等于整单）→ Mock 支付运费成功；
2. 先挂件走买手确认已买 → 主仓到仓验码签收 → 齐货核销 Mock `:8444` 盲发单 → 录运单号发出 → 玩家订单可见运单号；
3. 另测 1 笔部分缺货单，验证积分/现金赔付、原路退多付运费/保价差额与 `br_outbox_events` 一致。

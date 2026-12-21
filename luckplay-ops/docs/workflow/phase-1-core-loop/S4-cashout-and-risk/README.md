# Phase 1 · 大切片 S4：藏品折现、风控审批与 Mock 打款

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
打通藏品外部变现闭环：玩家绑定零明文银行卡/电子钱包/USDT 收款账户 → 发起单卡或批量 85% 折现（原路退本瀑布 1～2 leg 拆单 + 双通道各计费）→ 经 24h 双独立防拆单计数与四级审批（自动 / 1/1 / Dev 模拟 2/2 双签）→ 派发至 `luckplay-external-hub` Mock 代付控制台，验证成功、明确失败改付、未知查单与终态释库。

## 子切片顺序
1. [S4.1 收款账户绑定与原路退本瀑布报价](S4.1-payout-accounts-and-quote.md)（`HIGH` · 迁移 `0008`）
2. [S4.2 折现下单、24h 计数与模拟双签审批](S4.2-cashout-order-and-approval.md)（`HIGH` · 迁移 `0009`）
3. [S4.3 Mock 代付执行、失败改付与未知查单](S4.3-mock-payout-and-reconcile.md)（`HIGH`）

## 大切片串联验收（`luckplay-ops/scripts/verify-s4.*`）
1. 绑定本地银行账户与 USDT 地址 → 发起小额自动秒付单、中额 1/1 审批单、超额 2/2 模拟双签单以及法币+USDT 溢出拆单（核对两笔各扣各费）；
2. 在 `external-hub` Mock 控制台分别触发成功、明确失败（走用户确认+双签改付）与超时未知查单，核对净充值水位线、24h 计数、库存仅在 `COMPLETED` 释回与 `br_outbox_events` 完整。

# Phase 2 · 大切片 S7：营销域底座、运营活动、C2C 邀请、FAQ 与个人资料

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标与执行策略
按**「单体内模块化营销域（`internal/modules/marketing`）+ 两批执行」**策略落地全部增长、运营配置与用户资料能力：
1. **第 1 批（`S7.1` 单打 · `Risk: HIGH` · 迁移 `0015`）**：建立反烟囱可扩展营销域底座（复用司库 `br_treasury_escrow_*` 托管预算池，新建统一卡券模板库 `mkt_voucher_templates`、通用卡券包 `mkt_user_vouchers`、统一发放总账 `mkt_reward_grants`、统一策略活动 `mkt_campaigns`、7 日周签、单轨兑换码与 2/2 异员双签定向发奖），并通过极薄端口接通 `cashier` 择优加赠与 `S5` 发货用券及缺货退补闭环；Admin 侧同步拆出独立「营销中心」与「内容管理 CMS」分组。
2. **第 2 批（`S7.2 + S7.3` 合并 · `Risk: NORMAL` · 迁移 `0016`）**：在营销域下扩展 `marketing/referral`（复用托管池与 `mkt_reward_grants`，基于源表增量核算零强依赖 `S6.1`）、补齐四语共用 FAQ，并同步交付 `bd_user_profiles` 昵称/像素头像/风控匿名屏蔽与双步换邮。

## 子切片顺序
1. [S7.1 营销域底座、卡券模板、首充/周签/策略活动与兑换码](S7.1-vouchers-and-checkin.md)（`HIGH` · 迁移 `0015` · 单批执行）
2. [S7.2 C2C 邀请与四语 FAQ](S7.2-referral-and-faq.md)（`NORMAL` · 迁移 `0016` · 与 `S7.3` 合批）
3. [S7.3 个人资料、头像与双步换邮](S7.3-profile-and-account-security.md)（`NORMAL` · 与 `S7.2` 合批）

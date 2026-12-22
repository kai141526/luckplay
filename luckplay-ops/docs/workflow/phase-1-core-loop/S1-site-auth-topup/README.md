# Phase 1 · 大切片 S1：多国站点配置、Mock OTP 登录与模拟充值

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
打通主流程起点：Admin 能配置多国站点（首发 TH 测试站）、策略版本与双边汇率；玩家在 Web 能用 Mock 邮箱 OTP 完成注册/登录、切换 4 语，并通过 Mock 收银台经由标准 Pull-Only 回调完成法币（THB）与 USDT 模拟充值入账。

## 子切片顺序
1. [S1.1 后台 RBAC 与多国站点/策略/汇率配置](S1.1-admin-rbac-and-site-config.md)（`HIGH` · 迁移 `0001`）
2. [S1.2 玩家 Mock OTP 注册登录与会话](S1.2-mock-otp-auth.md)（`NORMAL` · 迁移 `0002`）
3. [S1.3 三桶钱包、水位线与 Mock 充值入账](S1.3-wallet-and-mock-topup.md)（`HIGH` · 迁移 `0003`）
4. [S1.4 Web 消费端壳、4 语切换与登录/充值联调](S1.4-web-shell-i18n-and-cashier.md)（`NORMAL`）
5. [S1.5 Admin Luka 风格侧边栏壳与公共配置菜单升级](S1.5-admin-luka-shell-and-config-menus.md)（`NORMAL`）

## 大切片串联验收（`luckplay-ops/scripts/verify-s1.*`）
1. Admin 登录 → 启用 `TH` 站点 → 配置充值策略与双边汇率（`THB per 1 USDT`）→ 注资站点测试储备；
2. Web 游客态切泰/英/简/繁四语 → 邮箱 Mock OTP 注册登录 → 进入收银台分别模拟 THB 与 USDT 充值成功；
3. 核对玩家顶部合并总余额、充值订单记录、账户法币/USDT 净充值水位线与 `br_outbox_events` 埋点全部一致。

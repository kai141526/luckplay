# Phase 3 · 大切片 S10：Admin 常规迭代

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
承接主业务闭环与上线前后的管理后台常规体验及治理迭代，沉淀高频、独立、低耦合的后台功能补齐与安全增强切片（不破坏既有 `P0~S9` 编号，遵循「只增不重排」规则）。

## 子切片顺序
1. [S10.1 管理员、角色、菜单与授权站点管理页](S10.1-admin-rbac-operators-roles-menus.md)（`HIGH`）

2. [S10.2 统一到期任务、订单过期与调度中心](S10.2-scheduled-tasks-and-expiry.md)（HIGH，迁移 0024、0027，含 Web、Admin 与双端原型）

3. [S10.3 邀请链接、受邀人首充礼与赠金解锁提示](S10.3-invite-and-first-deposit.md)（HIGH，迁移 0025，含营销预算汇率修正）

4. [S10.4 玩家语言偏好与公共消息翻译](S10.4-player-i18n.md)（HIGH，迁移 0026，Core、Web 与 C 端原型）

5. [S10.5 拆卡编号验真与服务器种子历史](S10.5-draw-fairness.md)（NORMAL，无迁移，Core、Web 与 C 端原型）

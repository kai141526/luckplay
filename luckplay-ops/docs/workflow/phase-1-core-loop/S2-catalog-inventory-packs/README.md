# Phase 1 · 大切片 S2：统一建品、主仓入库与卡包概率发布

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
打通运营供给端闭环：在 Admin 维护 IP 字典、媒体正背图、统一商品 SKU（覆盖单卡与标品/原封件）与人工核准价；在主仓完成现货入库（带原币成本与评级证号防重）或先挂配额建账并显式选定在售来源；在 Pack Studio 配置 `1e8` 概率池、通过 5.5% 净毛利校验发布上线，并支持线上发现问题时的安全下架、修订与重上。

## 子切片顺序
1. [S2.0a 双端共享渲染包底座与评级卡外壳域](S2.0a-shared-render-kit-slab.md)（`NORMAL` · 无迁移）
2. [S2.0b 双端共享卡包静态模板库与 WebGL 容器域](S2.0b-shared-render-kit-pack-webgl.md)（`NORMAL` · 无迁移）
3. [S2.1 IP 字典、媒体库与统一 SKU 建档核价](S2.1-ip-media-and-sku.md)（`NORMAL` · 迁移 `0004`）
4. [S2.2 主仓库位、现货入库与先挂配额](S2.2-warehouse-and-intake.md)（`HIGH` · 迁移 `0005`）
5. [S2.3 Pack Studio 概率组包、5.5% 毛利与发布](S2.3-pack-studio-and-publish.md)（`HIGH` · 迁移 `0006`）
6. [S2.4 卡包/商品下架停售、修订与重新上架](S2.4-pack-unpublish-relist.md)（`HIGH`）
7. [S2.5 Pack Studio 独立分页表格 SKU 选择弹窗与多条件筛选](S2.5-pack-sku-picker-modal.md)（`NORMAL` · 无迁移）
8. [S2.6 Pack Studio 草稿规则一键填充助手与建议售价试算](S2.6-pack-draft-autofill-and-price-hint.md)（`NORMAL` · 无迁移 · 纯草稿辅助不自动发布）
9. [S2.7 五源抓价数据初始化导入（luka SKU CSV → 抓价 SKU/映射/历史价基线）](S2.7-sku-csv-import.md)（`NORMAL` · 无迁移 · `cmd/skuimport` 数据维护 CLI · Admin 入口留后续）

## 大切片串联验收（`luckplay-ops/scripts/verify-s2.*`）
1. Admin 建好 PKM / OP 两个 IP、上传正背图、建齐裸卡 + PSA 10 评级卡 + 随机散卡标品 + 原封盒 SKU 并人工核准 THB 价格；
2. 主仓建库位 → 录现货入库（含证号）与先挂配额 → 显式选定在售来源；
3. Pack Studio 组包 → 自动按 `INVERSE_VALUE` 分 `1e8` 票 → 通过 5.5% 毛利校验发布到 TH 站点 → 下架修改奖池再重新发布新版本，验证历史版本保留且公共接口只返回最新有效版。

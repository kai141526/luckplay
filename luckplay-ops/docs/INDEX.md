# Luckplay 工作流总览与快速检索地图（`INDEX.md`）

> **每次新开会话或修改某个小功能，先看本页 + [PROGRESS.md（当前断点日志）](PROGRESS.md)，3 秒定位进度与唯一小切片。**
> [工作流总入口](index.html) · [AWS 采购清单与月费](index.html#budget) · [部署与容量规划](05-aws-capacity.md) · **能用托管就用托管，按阶段启用**。数据落地与第三方沙箱提前准备，约 300 / 2,000 日活复盘。到期任务复用 S10.2。
> **[UEasyTel 短信上线清单](06-ueasytel-sms-runbook.md#release)** · [本地 Mock 发码与取码](06-ueasytel-sms-runbook.md#mock) · [新版限流测试](06-ueasytel-sms-runbook.md#core)
> 必读常驻文档：[Top-0 红线](00-top0-invariants.md) · [5-Zone 架构与审查规范](01-architecture-and-repos.md) · [DB 与多语言蓝图](02-schema-and-i18n-blueprint.md) · [生产环境变量与第三方配置总目录](03-prod-env-and-third-party-config.md) · [全切片核心测试用例与验收总览](04-test-cases-and-qa-catalog.md)
> [运营实战操作说明书](luckplay-operations-manual.html) · [前后台业务闭环与到期问题速查](luckplay-operations-manual.html#sec-bridge)
> 仓库内 UI 原型（Web/Admin 独立 HTML，先改原型再动代码）：[demo-ui/web/index.html](../../demo-ui/web/index.html) · [demo-ui/admin/index.html](../../demo-ui/admin/index.html) · **[生产环境变量与第三方对接配置总目录](03-prod-env-and-third-party-config.md)**

---

## 当前进度断点（一秒捡起）

- **当前进行中**：[S9.3 公共验证码通道、限流与监控中心](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.3-shared-otp-controls.md)（HIGH · 0028～0030、三通道记录及供应商配置已实现，独立短信测试待授权联调）。真实 OTP 启用前完成公共限流，S9.1 支付可独立推进。
- **最近已完成**：[S2.7 五源抓价数据初始化导入](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.7-sku-csv-import.md)（无迁移 · `cmd/skuimport` 数据维护 CLI）
- **进行中需求变更**：`无`
- **阶段完成度**：`Phase 0: 2/2` ｜ `Phase 1: 25/25` ｜ `Phase 2: 6/6` ｜ `Phase 3: 11/14`（总计 `44/47`）

---

## 一、全链路 Phase → 大切片 → 原子小切片总览表

> 状态图例：`⬜ 待开工` ｜ `🟡 对齐中` ｜ `🔵 开发中` ｜ `🟣 审查中` ｜ `✅ 已完成` ｜ `🟠 变更返工中`

### Phase 0 · 基础设施与多国内核
| 切片 | 风险 | 模块 | 新建表/迁移 | 说明 | 状态 |
|---|---|---|---|---|---|
| **[P0 总览](workflow/phase-0-foundation/P0-infra-and-kernel/README.md)** | — | ops / core / hub | — | 5-Zone 本地拓扑与纯算法内核移植 | `✅ 已完成` |
| [P0.1 仓库骨架与本地 5-Zone 编排](workflow/phase-0-foundation/P0-infra-and-kernel/P0.1-repos-and-5zone-docker.md) | `NORMAL` | ops / core / hub / web / admin | 无 | Go/Vite 工程初始化、MySQL/Redis/NATS/Nginx Compose | `✅ 已完成` |
| [P0.2 老内核纯算法移植与多国化](workflow/phase-0-foundation/P0-infra-and-kernel/P0.2-kernel-port-and-multicountry.md) | `HIGH` | core | 无 | 移植 margin/killswitch/ledger/solvency/supply/riskip 并去 MY 硬编码 | `✅ 已完成` |

### Phase 1 · 无第三方核心业务主链路（优先启动）
| 切片 | 风险 | 模块 | 新建表/迁移 | 说明 | 状态 |
|---|---|---|---|---|---|
| **[S1 总览](workflow/phase-1-core-loop/S1-site-auth-topup/README.md)** | — | 全部 4 业务仓 | `0001`~`0003` | 多国站点配置 + Mock OTP 登录 + 模拟充值入账 + Admin Luka 壳 | `✅ 已完成` |
| [S1.1 后台 RBAC 与多国站点/策略/汇率配置](workflow/phase-1-core-loop/S1-site-auth-topup/S1.1-admin-rbac-and-site-config.md) | `HIGH` | core / admin | `0001`: `sys_*`, `cnf_sites/policies/fx` | 管理员权限、站点配置、策略版本（未配即关）、手动双边汇率 | `✅ 已完成` |
| [S1.2 玩家 Mock OTP 注册登录与双端会话](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) | `NORMAL` | core / hub | `0002`: `bd_users`, `bd_user_identities`, `bd_user_sessions`, `bd_user_verification_claims` | 零 PII 注册、Mock OTP、7d 滑动/30d 绝对 Opaque Token 与 `session_sign_key` | `✅ 已完成` |
| [S1.3 三桶钱包、水位线与 Mock 充值入账](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) | `HIGH` | core / hub | `0003`: `br_wallet*`, `br_user_rail_net*`, `br_payment_attempts`, `br_treasury*`, `br_outbox_events` | Mock Cashier 回调 → NATS → Zone 2 Pull 入账与 Cover 守恒 | `✅ 已完成` |
| [S1.4 Web 消费端壳、4 语切换与登录/充值联调](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md) | `NORMAL` | web | 无 | 游客态、泰/英/简/繁静态包、Mock OTP 弹窗与模拟收银台对接 | `✅ 已完成` |
| [S1.5 Admin Luka 风格侧边栏壳与公共配置菜单升级](workflow/phase-1-core-loop/S1-site-auth-topup/S1.5-admin-luka-shell-and-config-menus.md) | `NORMAL` | admin | 无 | 移植 `luka-admin.css` 左侧分组侧边栏、单行顶栏与「站点与公共配置」4 子页 | `✅ 已完成` |
| **[S2 总览](workflow/phase-1-core-loop/S2-catalog-inventory-packs/README.md)** | — | ops / core / web / admin | `0004`~`0006` | 共享渲染包 + 统一建品 + 主仓入库 + 概率组包与上下架 | `✅ 已完成` |
| [S2.0a 双端共享渲染包底座与评级卡外壳域](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.0a-shared-render-kit-slab.md) | `NORMAL` | ops / web / admin | 无 | `@luckplay/render-kit/slab`：6 家评级壳 + SVG 脱敏标牌 + `AUTO_SLAB`/`DIRECT_PHOTO` | `✅ 已完成` |
| [S2.0b 双端共享卡包静态模板库与 WebGL 容器域](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.0b-shared-render-kit-pack-webgl.md) | `NORMAL` | ops / web / admin | 无 | `@luckplay/render-kit/pack` & `containers`：200 套静态清单 + 叠层合成 + `FOIL_POUCH` WebGL | `✅ 已完成` |
| [S2.1 IP 字典、媒体库与统一 SKU 建档核价](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md) | `NORMAL` | core / admin | `0004`: `cnf_catalog_ips`, `bd_public_media`, `bd_skus`, `bd_sku_site_prices` | 单卡 + 标品统一建档、正背图与套壳预览、5 列高频筛选与站点核价 | `✅ 已完成` |
| [S2.2 主仓库位、现货入库与先挂配额](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.2-warehouse-and-intake.md) | `HIGH` | core / admin | `0005`: `bd_warehouses/bins`, `cnf_site_warehouses`, `br_inv_*` | 库位管理、原币成本入库、评级证号防重、五态库存与显式选源 | `✅ 已完成` |
| [S2.3 Pack Studio 概率组包、5.5% 毛利与发布](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.3-pack-studio-and-publish.md) | `HIGH` | core / admin | `0006`: `bd_packs`, `bd_pack_site_listings`, `bd_pool_versions/items` | 3~6 档 `1e8` 票表、5.5% 地板校验、Steam 式站点上架 | `✅ 已完成` |
| [S2.4 卡包/商品下架停售、修订与重新上架](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.4-pack-unpublish-relist.md) | `HIGH` | core / admin | 无 | 线上发现问题紧急下架、保留历史快照禁物理删除、修订发新版重上 | `✅ 已完成` |
| [S2.5 Pack Studio 独立分页表格 SKU 选择弹窗与多条件筛选](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.5-pack-sku-picker-modal.md) | `NORMAL` | core / admin | 无 | 默认仅可组包，可切换不可组包或全部，绑定卡包 IP、10~50/页分页表、卡名/FMV 范围/评级/评级公司筛选、翻页清空与选中快捷清空 | `✅ 已完成` |
| [S2.6 Pack Studio 草稿规则一键填充助手与建议售价试算](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.6-pack-draft-autofill-and-price-hint.md) | `NORMAL` | core / admin | 无 | 仅回填草稿供人工审查（绝不自动发布、禁动态绑池、空档显式告警）+ 纯整数建议售价 | `✅ 已完成` |
| [S2.7 五源抓价数据初始化导入](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.7-sku-csv-import.md) | `NORMAL` | core | 无 | luka SKU CSV → 抓价 SKU/五源映射/PriceCharting 历史价基线（`cmd/skuimport` CLI，幂等可重跑，Admin 入口留后续） | `✅ 已完成` |
| **[S3 总览](workflow/phase-1-core-loop/S3-draw-vault-buyback/README.md)** | — | core / web / admin | `0007`~`0007b` | 选包开包 + 5 步揭晓验真 + 藏品库卖回 + 首页轮播与动态 | `✅ 已完成` |
| [S3.1 原子抽包引擎、公平算奖与藏品入库](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.1-draw-engine-and-fairness.md) | `HIGH` | core | `0007`: `bd_user_fairness_seeds`, `br_pack_draw_orders`, `br_vault_items` | 锁序扣款、Cover/库存/配额预占、无偏 53-bit `1e8` 算奖、换种揭晓与 Outbox 埋点 | `✅ 已完成` |
| [S3.2 Web 大厅、奖池、5 步开包动画与验真](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.2-web-lobby-and-5step-reveal.md) | `NORMAL` | web | 无 | IP/类型筛选大厅、奖池概率、WebGL2 5 步开包动画、Provably Fair 验真 | `✅ 已完成` |
| [S3.3 藏品库、一键 93% 卖回与订单 5 页签外壳](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.3-vault-sellback-and-orders.md) | `HIGH` | core / web | `0007a`: `br_sellback_orders`, `br_sellback_order_items` | 藏品库单/批量卖回回原桶与释库、主从两表防大 JSON、单表游标订单记录 | `✅ 已完成` |
| [S3.4 首页轮播、24 小时神卡榜与实时开卡动态](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.4-home-banners-top24h-and-live-feed.md) | `NORMAL` | core / web / admin | `0007b`: `br_public_pull_feed`, `mkt_cms_banners` | 独立脱敏开奖流表 + Redis 短缓存、首页轮播 CMS 与 3 列玩法引导（零扫资产表） | `✅ 已完成` |
| **[S4 总览](workflow/phase-1-core-loop/S4-cashout-and-risk/README.md)** | — | 全部 4 业务仓 | `0008`~`0009` | 折现拆单 + 风控审核 + Mock 代付 | `✅ 已完成` |
| [S4.1 收款账户绑定与原路退本瀑布报价](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.1-payout-accounts-and-quote.md) | `HIGH` | core / web | `0008`: `bd_user_payout_accounts`, `br_cashout_quotes` | 银行/电子钱包/USDT 绑定、1~2 leg 瀑布拆单与双通道计费试算 | `✅ 已完成` |
| [S4.2 折现下单、24h 计数与模拟双签审批](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.2-cashout-order-and-approval.md) | `HIGH` | core / web / admin | `0009`: `br_buyback_orders*`, `br_payout_*` | 不可逆状态机、24h 双独立锁、风控抽屉与 Dev 双人审批 | `✅ 已完成` |
| [S4.3 Mock 代付执行、失败改付与未知查单](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.3-mock-payout-and-reconcile.md) | `HIGH` | core / hub / admin | 无 | External Hub Mock 代付控制台、原单查证、终态释库与水位结算 | `✅ 已完成` |
| **[S5 总览](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/README.md)** | — | 全部 4 业务仓 | `0010`~`0012` | 邮编运区 + 邮费计算引擎 + 发货支付 + Mock 盲发 | `✅ 已完成` |
| [S5.1 邮编运区费率配置与零 PII 加密地址簿](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.1-shipping-zones-and-addresses.md) | `NORMAL` | core / web / admin | `0010`: `cnf_shipping_zones`, `bd_user_addresses` | 扁平单表邮编区间运费（默认只读+二次确认）、零 PII 加密地址簿 | `✅ 已完成` |
| [S5.2 邮费计算与试算引擎（15 格分箱 + 原封按件 + 逐卡保价分摊）](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.2-shipping-fee-calculator.md) | `HIGH` | core | 无 | `1/5/15` 卡箱 + 原封盒按件、整单取整/最大余数法分摊、退差重算 | `✅ 已完成` |
| [S5.3 藏品发货下单、0 元免付与 Mock 运费支付](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.3-parcel-checkout-and-mock-pay.md) | `HIGH` | core / hub / web | `0011`: `br_shipment_parcels`, `br_shipment_parcel_items` | 藏品库发货模式、锁卡锁价、0 元免付直通、30m 超时查单 | `✅ 已完成` |
| [S5.4 待买签收、Mock `:8444` 盲发与缺货退差](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.4-procurement-blind3pl-shortage.md) | `HIGH` | core / hub / web / admin | `0012`: `br_procurement_tasks`, `br_compensation_payables` | 先挂卡两步签收、Mock 盲发核销、录运单号与缺货赔付退差 | `✅ 已完成` |

### Phase 2 · 异步事件中心宽表 + 运营增长
| 切片 | 风险 | 模块 | 新建表/迁移 | 说明 | 状态 |
|---|---|---|---|---|---|
| **[S6 总览](workflow/phase-2-events-and-growth/S6-event-center-and-reports/README.md)** | — | core / admin | `0013`~`0014` | 事件底座前置（`S6.1+S6.2`）+ UTC 小时桶统计宽表滞后（`S6.3`） | `✅ 已完成` |
| [S6.1 事件投递表与 3 次自动重试 Worker](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.1-event-deliveries-and-retry-worker.md) | `HIGH` | core | `0013`: `br_event_deliveries` | 扇出、`SKIP LOCKED` 3 次重试、僵尸锁回收、死信告警与 Backfill 回补（可前置） | `✅ 已完成` |
| [S6.2 Admin 事件中心查询与手动重试](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.2-admin-event-console.md) | `NORMAL` | core / admin | 无 | 0 JOIN 按单号/状态游标查询、脱敏载荷、单条/批量（<=50）手动重试（与 S6.1 同批） | `✅ 已完成` |
| [S6.3 全站与单包小时统计宽表及财务总览](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.3-reporting-wide-tables.md) | `NORMAL` | core / admin | `0014`: `rpt_site_stats_hourly`, `rpt_pack_stats_hourly`, `rpt_applied_events` | UTC 小时桶动态切时区、单包 Realised RTP（对齐 Luka、砍 `rpt_order_wide`、滞后落地） | `✅ 已完成` |
| **[S7 总览](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/README.md)** | — | core / web / admin | `0015`~`0016` | 营销域底座与策略引擎（`S7.1` 单批）+ 邀请/FAQ/资料换邮（`S7.2+S7.3` 合批） | `✅ 已完成` |
| [S7.1 营销域底座、卡券模板、首充/周签/策略活动与兑换码](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.1-vouchers-and-checkin.md) | `HIGH` | core / web / admin | `0015`: `mkt_voucher_templates`, `mkt_user_vouchers`, `mkt_reward_grants`, `mkt_campaigns`, `mkt_weekly_*`, `mkt_redeem_*`, `mkt_admin_grants` | 0改表策略扩展、司库托管池联动、双签定向发奖与 S5 退补券闭环 | `✅ 已完成` |
| [S7.2 C2C 邀请与四语 FAQ](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.2-referral-and-faq.md) | `NORMAL` | core / web / admin | `0016`: `mkt_referral_*`, `mkt_cms_faqs` | 归入营销域复用托管池与发放总账、注册期绑码、同源四语 FAQ | `✅ 已完成` |
| [S7.3 个人资料、头像与双步换邮](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.3-profile-and-account-security.md) | `NORMAL` | core / web / admin | `0016`: `bd_user_profiles` | 昵称校验与风控屏蔽、像素头像、在途折现锁定换邮（与 S7.2 合批） | `✅ 已完成` |

### Phase 3 · 真实第三方接入与生产硬化
| 切片 | 风险 | 模块 | 新建表/迁移 | 说明 | 状态 |
|---|---|---|---|---|---|
| **[S8 总览](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/README.md)** | — | hub / core / web / admin | `0017`~`0021` | 外部行情采集与比价 + 策略 A 三档自动切版 + 内存脱敏图床 + 任务调度 + Admin 告警 + C 端消息 + 防羊毛反作弊 | `✅ 已完成` |
| [S8.1 五源夜间采集接入](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md) | `NORMAL` | hub / core / admin | `0017`: `br_oracle_*` | 五源插件化底座 + 独立行情流 + 裁决引擎（待后续插拔 5 源实网 Adapter，见文档 §7） | `✅ 已完成（底座）` |
| [S8.2 策略 A 自动切版与 `libvips` 内存脱敏](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.2-strategy-a-and-libvips.md) | `HIGH` | hub / core / admin | `0018`: 历史行情索引 | 三档安全控制（默认仅告警）、暴跌/期货暴涨硬停池、SKU 多源历史走势图、证书/条码内存脱敏 | `✅ 已完成` |
| [S8.3 后台任务与 Worker 运维调度台](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.3-worker-scheduler-console.md) | `NORMAL` | core / hub / admin | `0017`: `sys_job_schedules`, `sys_job_runs` | 底层核心 Worker 严格只读健康态 + 业务批处理（抓价/切版/回补）安全调时、启停与防重入手动触发 | `✅ 已完成` |
| [S8.4 Admin 固定顶栏与统一通知告警中心（含外部推送预留）](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.4-admin-notification-center.md) | `NORMAL` | core / hub / admin | `0019`: 扩展 `sys_risk_alerts` + `sys_notification_*` | 吸顶顶栏铃铛、个人已读/团队处置、深链跳业务页、超管 9 套三语模板、WhatsApp/TG/Slack 外部通道预留与冷却防刷 | `✅ 已完成` |
| [S8.5 C 端玩家消息中心与运营公告弹窗（站内信铃铛 + 定向弹窗）](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.5-player-notifications-and-popups.md) | `NORMAL` | core / web / admin | `0020`: `br_user_notifications`, `mkt_cms_popups*`, `mkt_player_message_batches` | Web 顶栏铃铛抽屉（批量已读/删除清空）、7 类异步业务通知、四语全站/定向弹窗与 Admin 单人/批量/全站广播主动发信 | `✅ 已完成` |
| [S8.6 防羊毛与反作弊风控闭环（手机强验门禁、一次性邮箱拦截与女巫聚类评分）](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.6-anti-abuse-phone-gate-and-sybil.md) | `HIGH` | core / hub / web / admin | `0021`: `bd_user_risk_profiles`, `br_user_device_fingerprints`, `br_risk_signal_events` | 按站点开关写前强验唯一手机（WhatsApp/SMS）、30m 绑卡二次验证、一次性邮箱拦截、30m 女巫聚类留主限小与风控审核台 | `✅ 已完成` |
| **[S9 总览](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/README.md)** | — | 全部 5 仓 | 无 | 真实外部通道替换与 5-Zone 生产部署 | `🔵 开发中` |
| [S9.1 真邮件 OTP、Cloudflare Turnstile 与泰国官方零资金充值/代付](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md) | `HIGH` | hub / core / web | 无 | 替换 Mock OTP / Captcha（Turnstile）与 Mock 支付，跑通官方零资金对账闭环 | `⬜ 待开工` |
| [S9.2 真 YubiKey 双签与 5-Zone 生产硬化部署](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md) | `HIGH` | 全部 5 仓 | 无 | 关闭 Dev 开关、拆出 Zone 4 物流节点、气隙防火墙与压测 | `⬜ 待开工` |
| [S9.3 公共验证码通道、限流与监控中心](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.3-shared-otp-controls.md) | `HIGH` | admin / core / hub / web | 0028～0030 · 3 表 | 公共监控、UEasyTel 区号与紧急停发 | `🔵 开发中` |
| **[S10 总览](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/README.md)** | — | core / admin / web | `0023～0026` | Admin 常规迭代（后台 RBAC、到期调度、邀请与首充权益、玩家语言、拆卡验真） | `✅ 已完成` |
| [S10.1 管理员、角色、菜单与授权站点管理页](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.1-admin-rbac-operators-roles-menus.md) | `HIGH` | core / admin | `0023`: `sys_menus` 种子 | 菜单/角色/管理员三页签、新建账号分配角色与站点、强密码校验、超管重置密码与离职停用踢会话 | `✅ 已完成` |
| [S10.2 统一到期任务与调度中心](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.2-scheduled-tasks-and-expiry.md) | HIGH | core / admin / web | 0024、0027 | 充值、运费、藏品发货期限、通用双签 APPROVAL_EXPIRE、改期、补偿、秒级调频 | ✅ 已完成，本机已验证 0027 |
| [S10.3 邀请链接、受邀人首充礼与赠金解锁提示](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.3-invite-and-first-deposit.md) | HIGH | core / admin / web / demo-ui | 0025 | 受邀首充择优、开关、动态门槛、有效汇率 | ✅ 已完成 |
| [S10.4 玩家语言偏好与公共消息翻译](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.4-player-i18n.md) | HIGH | core / web / demo-ui | 0026 | 语言偏好、公共翻译与玩家错误提示 | ✅ 已完成 |
| [S10.5 拆卡编号验真与服务器种子历史](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.5-draw-fairness.md) | NORMAL | core / web / demo-ui | 无 | 拆卡编号查单、逐抽验真、轮换历史和跨页防重 | ✅ 已完成 |

---

## 二、按功能 / 数据表快速反查表（改小功能只开对应 1 份文档）

| 你要改什么业务 / 表 | 直接打开这 1 份小切片 |
|---|---|
| **生产上线环境变量 / 密钥示例 / 第三方对接总目录（TopPay 泰国支付、USDT、邮件 OTP、Turnstile、S3 图床、五源行情、WhatsApp/TG/Slack 告警、X25519 盲发）** | **[03-prod-env-and-third-party-config.md](03-prod-env-and-third-party-config.md)** |
| 防死锁锁序 / 5.5% 地板 / Cover 110% | [00-top0-invariants.md](00-top0-invariants.md) |
| 管理员账号/菜单权限 / 站点开关 / 汇率（`sys_*`, `cnf_sites/policies/fx`） | [S1.1](workflow/phase-1-core-loop/S1-site-auth-topup/S1.1-admin-rbac-and-site-config.md) |
| 玩家 Mock OTP 登录 / 会话（`bd_users`, `bd_user_identities`） | [S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) |
| 钱包三桶 / 模拟充值入账 / 净充值水位（`br_wallet*`, `br_payment_attempts`） | [S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) |
| 玩家端 4 语菜单 / 收银台前端 | [S1.4](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md) |
| Admin Luka 风格侧边栏壳 / 站点与公共配置菜单 / 储备注资 | [S1.5](workflow/phase-1-core-loop/S1-site-auth-topup/S1.5-admin-luka-shell-and-config-menus.md) |
| 评级卡外壳 / 脱敏标牌 / `AUTO_SLAB` 与 `DIRECT_PHOTO`（共享渲染包） | [S2.0a](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.0a-shared-render-kit-slab.md) |
| 卡包静态 200 套模板清单 / 前景卡叠加 / WebGL 开箱容器扩展 | [S2.0b](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.0b-shared-render-kit-pack-webgl.md) |
| IP 字典 / 正背图 / 统一 `bd_skus` 筛选与核价 | [S2.1](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md) |
| 仓库 / 库位 / 现货入库 / 评级证号 / 先挂配额（`br_inv_*`） | [S2.2](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.2-warehouse-and-intake.md) |
| 卡包概率配置 / `1e8` 票表 / 上架国家（`bd_packs`, `bd_pack_site_listings`） | [S2.3](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.3-pack-studio-and-publish.md) |
| 卡包/商品下架停售、修改再重上 | [S2.4](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.4-pack-unpublish-relist.md) |
| Pack Studio 独立分页表格选 SKU 弹窗（10~50/页、FMV 范围、评级筛选） | [S2.5](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.5-pack-sku-picker-modal.md) |
| Pack Studio 草稿规则一键填充助手与建议售价试算（仅填草稿不自动发布） | [S2.6](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.6-pack-draft-autofill-and-price-hint.md) |
| 五源抓价数据初始化导入（luka CSV → 抓价 SKU/映射/历史价基线，`cmd/skuimport` CLI） | [S2.7](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.7-sku-csv-import.md) |
| 抽包扣款 / 公平算奖 / 藏品入库（`br_pack_draw_orders`, `br_vault_items`） | [S3.1](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.1-draw-engine-and-fairness.md) |
| 首页大厅 / 5 步开包动画 / 离线验真 | [S3.2](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.2-web-lobby-and-5step-reveal.md) |
| 藏品库 / 一键 93% 卖回 / 订单 5 页签列表 | [S3.3](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.3-vault-sellback-and-orders.md) |
| 首页轮播图 / 24h 神卡榜 / 实时开卡动态（`br_public_pull_feed`, `mkt_cms_banners`） | [S3.4](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.4-home-banners-top24h-and-live-feed.md) |
| 收款方式绑定 / 折现拆单报价（`bd_user_payout_accounts`） | [S4.1](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.1-payout-accounts-and-quote.md) |
| 折现下单 / 24h 计数 / 审批与模拟双签（`br_buyback_orders*`, `br_payout_*`） | [S4.2](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.2-cashout-order-and-approval.md) |
| Mock 代付 / 失败改收款 / 未知查单 | [S4.3](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.3-mock-payout-and-reconcile.md) |
| 邮编运费扁平表 / 零 PII 加密地址簿（`cnf_shipping_zones`, `bd_user_addresses`） | [S5.1](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.1-shipping-zones-and-addresses.md) |
| 邮费计算公式（15 格分箱 + 原封按件、最大余数法逐卡保价分摊、退差重算） | [S5.2](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.2-shipping-fee-calculator.md) |
| 藏品发货下单 / 0 元免付 / Mock 运费支付（`br_shipment_parcels*`） | [S5.3](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.3-parcel-checkout-and-mock-pay.md) |
| 待买清单 / Mock `:8444` 盲发核销 / 缺货赔付执行（`br_procurement_tasks`） | [S5.4](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.4-procurement-blind3pl-shortage.md) |
| 异步事件重试 Worker / Admin 事件中心 / `rpt_*` 统计宽表 | [S6.1](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.1-event-deliveries-and-retry-worker.md) · [S6.2](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.2-admin-event-console.md) · [S6.3](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.3-reporting-wide-tables.md) |
| 营销域底座 / 卡券 / 首充周签 / 限时加赠 / 兑换码（`mkt_*`） | [S7.1](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.1-vouchers-and-checkin.md) |
| C2C 一级邀请返佣 / 四语动态 FAQ / 个人资料头像与双步换邮（`mkt_referral_*`, `mkt_cms_faqs`, `bd_user_profiles`） | [S7.2](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.2-referral-and-faq.md) · [S7.3](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.3-profile-and-account-security.md) |
| 五源夜间抓价 / 策略 A 自动切版 / 实拍图内存脱敏 / 分级 Worker 运维调度台（`br_oracle_*`, `sys_job_*`） | [S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md) · [S8.2](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.2-strategy-a-and-libvips.md) · [S8.3](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.3-worker-scheduler-console.md) |
| Admin 固定顶栏铃铛 / 统一告警通知中心 / 三语模板 / WhatsApp 等外推通道预留（`sys_risk_alerts`, `sys_notification_*`） | [S8.4](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.4-admin-notification-center.md) |
| C 端玩家站内信铃铛 / 缺货与打款异步提醒 / 四语全站与定向公告弹窗（`br_user_notifications`, `mkt_cms_popups*`） | [S8.5](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.5-player-notifications-and-popups.md) |
| 防羊毛反作弊 / 手机强验门禁 / 一次性邮箱拦截 / 女巫设备聚类评分（`bd_user_risk_profiles`, `br_user_device_fingerprints`, `br_risk_signal_events`） | [S8.6](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.6-anti-abuse-phone-gate-and-sybil.md) |
| 管理员账号 CRUD / 角色权限分配 / 菜单字典 / 授权站点白名单 / 强密码与重置密码 / 离职停用（复用 `sys_operators`, `sys_roles`, `sys_menus`） | [S10.1](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.1-admin-rbac-operators-roles-menus.md) |

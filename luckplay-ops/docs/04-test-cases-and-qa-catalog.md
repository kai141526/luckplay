# Luckplay 全切片核心测试用例与验收总览（终版目录 · `04-test-cases-and-qa-catalog.md`）

> **覆盖范围**：截至 S10.3，已完成 `41/43` 片。S9.1、S9.2 待启动。
> **截至 S8.6 的历史验收**：全仓自动化测试套件均已在本地实跑全绿，含本机 MySQL 8 `0001~0021` 迁移往返验收、全流程浏览器 E2E 实点验收、以及 5 大高并发资金+边补库存边抽卡真库连续 3 轮零死锁压测。
> **上级总入口**：[INDEX.md](INDEX.md) · [00-top0-invariants.md](00-top0-invariants.md) · [03-prod-env-and-third-party-config.md](03-prod-env-and-third-party-config.md)

---

## 目录

1. [一、全局测试资产总览与一键回归命令](#一全局测试资产总览与一键回归命令)
2. [二、Phase 0 · 基础设施与多国内核（`P0.1 ~ P0.2`）](#二phase-0--基础设施与多国内核p01--p02)
3. [三、Phase 1 · 核心业务主链路（`S1 ~ S5`）](#三phase-1--核心业务主链路s1--s5)
   - [3.1 S1：站点配置、玩家登录与充值入账（`S1.1 ~ S1.5`）](#31-s1站点配置玩家登录与充值入账s11--s15)
   - [3.2 S2：共享渲染包、SKU 建档、主仓 WMS 与 Pack Studio（`S2.0a ~ S2.6`）](#32-s2共享渲染包sku-建档主仓-wms-与-pack-studios20a--s26)
   - [3.3 S3：抽包公平算奖、藏品库卖回与首页动态（`S3.1 ~ S3.4`）](#33-s3抽包公平算奖藏品库卖回与首页动态s31--s34)
   - [3.4 S4：藏品折现、原路退本拆单与 Mock 代付（`S4.1 ~ S4.3`）](#34-s4藏品折现原路退本拆单与-mock-代付s41--s43)
   - [3.5 S5：邮编运区、15 格运费计算、发货支付与盲发履约（`S5.1 ~ S5.4`）](#35-s5邮编运区15-格运费计算发货支付与盲发履约s51--s54)
4. [四、Phase 2 · 异步事件宽表与营销增长（`S6 ~ S7`）](#四phase-2--异步事件宽表与营销增长s6--s7)
   - [4.1 S6：异步事件重试总线、事件中心与 UTC 小时宽表（`S6.1 ~ S6.3`）](#41-s6异步事件重试总线事件中心与-utc-小时宽表s61--s63)
   - [4.2 S7：营销域卡券/周签/兑换码、邀请返佣、四语 FAQ 与资料换邮（`S7.1 ~ S7.3`）](#42-s7营销域卡券周签兑换码邀请返佣四语-faq-与资料换邮s71--s73)
5. [五、Phase 3 · S8 与 S10.1](#phase3-qa)
6. [六、Top-0 红线覆盖矩阵与 `S9` 待补验收项](#六top-0-红线覆盖矩阵与-s9-待补验收项)

---

## 一、全局测试资产总览与一键回归命令

| 仓库 / 模块 | 测试文件数 | 顶层测试声明数 | 核心覆盖维度 | 一键运行命令（Windows PowerShell） |
|---|---:|---:|---|---|
| **`luckplay-core-server`**（Zone 2） | 56 | 146 | 纯算法内核、管理员权限与会话、业务与平台包、§1.4~§1.6 DDL 审计、`0001~0020` MySQL 往返、并发零死锁 | `Set-Location luckplay-core-server; go vet ./...; go test -count=1 ./...` |
| **`luckplay-external-hub`**（Zone 3/4） | 10 | 16 | 3 端口物理隔离（`:18711`/`:18712`/`:8444`）、S2S 防重放、Mock 支付/OTP/盲发、内存图脱敏、外推探活零密钥泄露 | `Set-Location luckplay-external-hub; go vet ./...; go test -count=1 ./...` |
| **`luckplay-ops/shared/render-kit`** | 1 | 9 | 6 家评级壳 12 变体、SVG 脱敏去证号、200 套 3D 卡包资产完整性、20 次 WebGL 挂载销毁零泄漏 | `Set-Location luckplay-ops/shared/render-kit; npm test` |
| **`luckplay-web`**（C 端门户） | 9 | 22 | 4 语词典 100% 键齐平、WebCrypto 离线验真黄金向量、卖回/折现/发货/福利/通知白名单路由、切号清零 | `Set-Location luckplay-web; npm test; npm run typecheck; npm run build` |
| **`luckplay-admin`**（管理后台） | 12 | 34 | 强密码、RBAC 与 3 语键齐平、Pack Studio 选卡/填充、折现 2/2 门禁、邮编运区防重叠、事件/宽表/营销/调度/双端通知校验 | `Set-Location luckplay-admin; npm test; npm run typecheck; npm run build` |
| **合计（已实现 `39/41` 片）** | **88** | **227** | 按 `4e371bf` 已跟踪的 `*_test.go` 和 `tests/*.test.ts` 中顶层 `func Test…`、`test(…)` 静态统计，不代表本次实跑数 | 实库回归加 `$env:MYSQL_DSN='root:root@tcp(127.0.0.1:3306)/luckplay_local?parseTime=true&loc=UTC&time_zone=%27%2B00%3A00%27'` |

---

## 二、Phase 0 · 基础设施与多国内核（`P0.1 ~ P0.2`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **P0.1** | `luckplay-core-server/internal/platform/httpx/{envelope,router}_test.go` | `TestMiddlewareAndEnvelope`、`TestDenyByDefaultRouterPanicsOnMisconfiguration` | 统一响应信封与 `X-Server-Time-Ms`；默认拒绝路由（公开端口注册 `/admin/*` 启动即 `panic`） |
| **P0.1** | `luckplay-core-server/internal/platform/signing/signing_test.go`、`luckplay-external-hub/internal/s2s/verifier_test.go` | `TestS2SMiddlewareBoundaries`、`TestClientWriteMiddlewareBoundaries`、`TestMiddlewareVerifiesAndBlocksReplay` | HMAC-SHA256 写签名、±300s 时窗、Nonce 防重放、防篡改 |
| **P0.1** | `luckplay-core-server/internal/platform/{tz,db,idgen}/` | `TestBangkokRoundTripAndDayBounds`、`TestSiteMonthBoundsUTC`、`TestRejectLocalAndInvalidTimezone`、`TestNormalizeMySQLUTCDSN`、`TestIDJSONStringSerializationAndSQLScan`、`TestGeneratorUniquenessAndClockRollbackProtection` | IANA 时区切日/切月、MySQL 强锁 UTC+0、雪花 `idgen.ID` JSON 字符串化防 JS 丢精度与时钟回拨保护 |
| **P0.2** | `luckplay-core-server/internal/kernel/ledger/ledger_test.go` | `TestThreeBucketDebitAndFreeLockedNoMix`、`TestSellbackFreshPaidAndFirstDepositUnlock`、`TestCashoutWaterfallDualFeeAndInflightBlock` | 三桶扣款顺序、`FREE_LOCKED` 禁混扣、首充解锁、原路退本瀑布拆单与双渠道计费 |
| **P0.2** | `luckplay-core-server/internal/kernel/margin/margin_test.go` | `TestCompilePoolVersionMultiCountryFloorAndTarget`、`TestStrategyAZeroDenominatorAndSubOneTicketGuard`、`TestOracleSymmetricGateAndProvablyFairMapping` | `1e8` 票权无隙连续、逐国 `>=5.5%` 净毛利硬地板、策略 A 防零分母/防 0 票、暴涨暴跌对称门控 |
| **P0.2** | `luckplay-core-server/internal/kernel/solvency/solvency_test.go`、`supply/supply_test.go` | `TestDualCoverSiteAndRailBoundaries`、`TestMaxOutcomeLiabilityDeltaAndConcurrentChecks`、`TestFiveStateConservationAndLowStockHardStop`、`TestVaultHoldMutualExclusionAndSingleRelease`、`TestPoolVersionGraceAndRiskRevocation` | 全站 + 分轨双 `110% Cover`、五态库存守恒、低库存 `<=5` 跨包硬停、唯一释库位、风险硬停废止 30s 宽限 |
| **P0.2** | `luckplay-core-server/internal/kernel/{killswitch,outbox,riskip}/` | `TestCoSignTargetDigestCrossSiteAndFieldIsolation`、`TestDualCoSignAndKillSwitchLease`、`TestOutboxIdempotencyAndSiteIsolation`、`TestMiddlewareRejectsRawIPLeakAndMissingSite`、`TestSybilCorrelatorAcrossSaltRotation` | 异员双签摘要防跨站篡改、Outbox 幂等、严禁明文 IP 泄露与双盐女巫关联 |

---

## 三、Phase 1 · 核心业务主链路（`S1 ~ S5`）

### 3.1 S1：站点配置、玩家登录与充值入账（`S1.1 ~ S1.5`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S1.1** | `core-server/cmd/server/app_test.go`、`internal/modules/adminauth/adminauth_test.go` | `TestDualListenerRouteIsolationAndAdminEndToEnd`、`TestSessionIdle3hAbsolute12hAndInstantDisable`、`TestDevDualCoSignDistinctOperatorAndSingleConsume` | `:9999` 零 Admin 路由泄露、Admin 3h 空闲/12h 绝对登出、停号秒级失效、异员双签单次消耗 |
| **S1.1** | `core-server/internal/modules/{siteconfig,fxrates}/`、`internal/platform/db/migrations_test.go` | `TestSiteIsolationUnconfiguredClosedAndOptimisticLock`、`TestPackMarginPolicySanityValidation`、`TestFXRatesSpreadSwingCoSignAndOptimisticLock`、`TestMigration0001Standards`、`TestMigrationRoundTripLocalMySQL` | 未配置即关闭（T0-6）、超 5% 汇率波动强双签、全库 `0001~0020` §1.4~§1.6 静态标准与 MySQL `up→down→up` 往返 |
| **S1.2** | `core-server/internal/modules/auth/auth_test.go`、`external-hub/cmd/hub/app_test.go`、`internal/{otp,captcha}/` | `TestZeroPIIAndEmailNormalization`、`TestOTPExpiryAndMaxAttemptsLockout`、`TestCaptchaFailClosedAnd4DimRateLimits`、`TestDualTransportOriginCSRFWriteHMACFreezeAndExpiry`、`TestHTTPHubClientS2SSigningAndTimeout`、`TestMySQLRepositoryRoundTripLocalMySQL`、`TestHubThreePortIsolationAndS2SFlow` | 零明文 PII、OTP 5m/5 次锁死、Captcha Fail-Closed、4 维防刷、Web Cookie+Origin+HMAC 与 App Bearer 双端鉴权、Hub 三端口隔离 |
| **S1.3** | `core-server/internal/modules/cashier/cashier_test.go`、`external-hub/internal/payment/mock_payin_test.go` | `TestZeroFloatQuoteAmounts`、`TestTopupIdempotency5xDuplicateLatePaidMismatchAndDualRails`、`TestMySQLCashierConcurrentTopupsAndIdempotency`、`TestTop0AuditRegressionsCallbacksExpiryClockAndPrimaryRail`、`TestMySQLMultiUserFreshSiteZeroDeadlock`、`TestLiveNATSJetStreamPullSettlement`、`TestMockPayinCreateAndSimulateScenarios` | 零浮点 `*big.Int` 锁汇、5 次重复回调幂等、迟到付款/错金额拦截、多用户并发零死锁、NATS JetStream Pull 入账 |
| **S1.4 / S1.5** | `luckplay-web/tests/web-core.test.ts`、`luckplay-admin/tests/pack-studio.test.ts` | `Web 4 语静态词典 100% 键齐平且参数插值正常`、`Web 会话写签名密钥切号彻底清零与服务端单调时钟校准`、`Admin RBAC hasPerm、金额格式化与 3 语词典键齐平` | 4 语/3 语词典齐平、切号零残留、服务端单调时钟防客户端改时间、Admin 权限门禁 |

### 3.2 S2：共享渲染包、SKU 建档、主仓 WMS 与 Pack Studio（`S2.0a ~ S2.6`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S2.0a / S2.0b** | `luckplay-ops/shared/render-kit/tests/render-kit.test.ts` | 9 个完整单测（6 家机构 12 变体解析、中性灰标降级、`DIRECT_PHOTO` 不重复套壳、SVG 去证号去子分、200 套 3D 卡包资产落盘核验、`CUSTOM_MEDIA` 512×740 合成、20 次 WebGL 挂载销毁零泄漏） | 双端共享渲染一致性、评级证号零外泄、WebGL 显存释放 |
| **S2.1 / S2.5** | `core-server/internal/modules/catalog/catalog_test.go`、`internal/platform/mediastore/store_test.go` | `TestS21AllSKUTypesAndShippingInvariants`、`TestS21MediaPromotionIsolationAndOrphanGC`、`TestS21SitePriceApprovalAndExpiryGate`、`TestS25SKUPickerPaginationAndMultiFilters`、`TestValidateAndSniffMediaTypes`、`TestLocalFSStoreLifecycleAndPathSafety` | 6 类 SKU 槽位强校验、魔数/SVG XSS 拦截、`tmp/→perm/` 转正与孤儿清理、价格过期门禁、10~50/页组合筛选 |
| **S2.2** | `core-server/internal/modules/warehouse/warehouse_test.go` | `TestSpotIntakeDuplicateCertAndCertLookup`、`TestIdempotentReplaySpotAndQuota`、`TestUnselectedSourceGateAndActivePoolSwitchBlock`、`TestSealedBoxAntiSplitAndBinDisableGuard`、`TestCrossSiteIsolationAndSharedWarehouseSecurity`、`TestMySQLWarehouseConcurrentIntakeAndDeadlockFree` | 评级证号大小写归一防重、原封盒禁拆零、有货禁停库位、活跃池禁切源、多 SKU 并发入库零死锁 |
| **S2.3 / S2.4** | `core-server/internal/modules/packstudio/packstudio_test.go` | `TestS23CompilePublishHashDeterminismAndPublicVisibility`、`TestS23PublishHardRejectsMarginImagePriceStockAndZeroWeight`、`TestS24LifecycleImmutabilityEmergencyHaltGraceRevokeAndRelist`、`TestMySQLPackStudioIntegrationAndLockOrderConcurrency`、`TestAuditRegressionsP0AndP1` | `pool_hash` 确定性、5.5% 毛利地板/缺图/价过期/孤品硬拒、历史版本不可变、紧急下架立废 30s 宽限 |
| **S2.5 / S2.6** | `core-server/internal/modules/packstudio/autofill_test.go`、`luckplay-admin/tests/pack-studio.test.ts` | `TestS2_6_AutofillDraft_ReadOnly_HardFilters_OverlapDedup_EmptyTierWarn`、`TestS2_6_SuggestedPrice_PureBigInt_ClosedLoop_Decimals0And2_AndFXMode` + Admin 前端选卡与填充 3 个单测 | 纯只读回填草稿绝不自动发布、空档显式告警、`*big.Int` 建议售价闭环（兼容 0/2 位小数与 FX 模式） |

### 3.3 S3：抽包公平算奖、藏品库卖回与首页动态（`S3.1 ~ S3.4`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S3.1** | `core-server/internal/modules/draw/draw_test.go`、`vaultdisp/vaultdisp_test.go` | `TestDrawProbabilityDistributionAndGoldenVectors`（10 万次卡方检验）、`TestSeedCipherAndWalletBookRatioDebit`、`TestMySQL0007MigrationAndFullDrawInvariants`、`TestVaultDispStateMachineAndSingleReleaseInvariant`、`TestVaultDispFreeLockedAndDualHoldGuards`、`TestBuildItemSnapshotStripsInternalConditionAndCert` | 无偏 53-bit `1e8` 算奖、三段锁序 20 并发零死锁、缺货回滚停池不重抽、唯一释库位、藏品快照剥离品相分档与证号 |
| **S3.2** | `luckplay-web/tests/fairness-and-pack.test.ts` | `WebCrypto Provably Fair derivation matches Go kernel golden vectors byte-for-byte`、`Pool ticket binary search, 1x..5x total price, weight formatting, and tier rank boundaries` | 前端 WebCrypto 离线验真与 Go 内核黄金向量字节级一致 |
| **S3.3** | `core-server/internal/modules/vault/vault_test.go`、`luckplay-web/tests/vault-and-home.test.ts` | `TestPureUnitConversionsAndCursors`、`TestSellbackInputValidationGuards`、`TestVaultSellbackIntegrationAndConcurrency` + Web 批量卖回汇总与倒计时单测 | 1~200 张批量卖回、10 并发双卖单释库、冷却期准确归属、禁洗 `FREE_LOCKED` 桶 |
| **S3.4** | `core-server/internal/modules/lobbyfeed/lobbyfeed_test.go`、`luckplay-admin/tests/cms-banners.test.ts`、`luckplay-web/tests/vault-and-home.test.ts` | `TestMaskPlayerUIDAndBannerLinkValidation`、`TestLobbyFeedAndBannersMySQLIntegration`、`validateBannerDraft`（5 张上限/防钓鱼链接）、`mergeLivePulls` | 24h 神卡榜过滤 `BASE`、零 PII 脱敏流、5 张轮播图上限与排期白名单校验 |

### 3.4 S4：藏品折现、原路退本拆单与 Mock 代付（`S4.1 ~ S4.3`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S4.1 ~ S4.3** | `core-server/internal/modules/cashout/cashout_test.go`、`siteconfig/cashout_policy_test.go`、`external-hub/internal/payment/mock_payout_test.go` | `TestPureCryptoFeesAndWaterfallBoundaries`、`TestCashoutFullLifecycleLiveMySQL`、`TestParseAndValidateCashoutPolicy`、`TestMockPayoutDispatchSimulateAndQuery` | 零 PII 收款账户 `UNIQUE(dest_hmac)` 反女巫、原路退本 1~2 leg 瀑布拆单、24h 双锁、`first_dispatched_at` 不可逆闸门、失败改付异员双签、仅全腿 `COMPLETED` 释库一次 |
| **S4.1 ~ S4.3** | `luckplay-web/tests/cashout.test.ts`、`luckplay-admin/tests/cashout-review.test.ts` | Web 4 个单测（币种/微美元无浮点、银行/TRC20/BEP20 边界、主轨失败改付禁跨轨、未配即关）+ Admin 3 个单测（推荐模板、不可逆门禁与异员双签） | 前后端口径 100% 对齐 T0-3 与 T0-6 |

### 3.5 S5：邮编运区、15 格运费计算、发货支付与盲发履约（`S5.1 ~ S5.4`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S5.1 / S5.2** | `core-server/internal/modules/shipping/calculator/calculator_test.go`、`shipping/shipping_test.go`、`luckplay-admin/tests/s5-fulfillment.test.ts` | `TestSlotBoundaryAndMixedParcel`、`TestLargestRemainderConservationAndDeterminism`、`TestZoneMatchingErrorsGuardsAndDigest`、`TestShortageRefundDeltaS52Spec`、`TestS51ZonesOverlapLeadingZeroAndZeroPIIAddresses` + Admin 运区防重叠/前导零/NULL 保真单测 | 15 格分箱 + 原封按件、最大余数法保价分摊守恒、邮编前导零保真与区间防重叠、AES-256-GCM 零 PII 地址簿 |
| **S5.3 / S5.4** | `core-server/internal/modules/shipping/shipping_test.go`、`fulfillment/fulfillment_test.go`、`external-hub/internal/logistics/blind3pl_test.go`、`luckplay-web/tests/shipping.test.ts` | `TestS53ParcelCheckoutZeroFeePaidTimeoutLateRefundAndConcurrency`、`TestS54ProcurementTwoStepUnlockBlindRedeemShipAndShortageCreditCash`、`TestBlind3PLRedeemIdempotencyAndConflict` + Web 可发货门禁与分箱可视化单测 | 0 元免付直通、运费仅走外部现金不解首充、30m 超时查单与迟到原路退款、采购两步验码签收、X25519 `:8444` 盲发核销、缺货等值积分/现金赔付双 `110% Cover` 守卫 |

---

## 四、Phase 2 · 异步事件宽表与营销增长（`S6 ~ S7`）

### 4.1 S6：异步事件重试总线、事件中心与 UTC 小时宽表（`S6.1 ~ S6.3`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S6.1 / S6.2** | `core-server/internal/platform/eventbus/eventbus_test.go`、`internal/modules/eventadmin/eventadmin_test.go`、`luckplay-admin/tests/s6-events-reports.test.ts` | `TestExtractBusinessNoAndRedactPayload`、`TestEventBusFanoutRetryDeadLetterZombieBackfillAndConcurrencyMySQL`、`TestEventAdminSiteIsolationRetryGuardsAndCursorPaginationMySQL` + Admin 重试状态与批量上限 `1..50` 单测 | 5 并发 `SKIP LOCKED` 无重消费、1+3 次退避转死信告警、僵尸锁回收、PII/证号脱敏、0 JOIN 游标查询与跨站隔离 |
| **S6.3** | `core-server/internal/modules/reporting/reporting_test.go`、`luckplay-admin/tests/s6-events-reports.test.ts` | `TestComputeRatioAndCoverBpsPureInteger`、`TestReportingIdempotencyTimezoneCutoffMultiCurrencyAndNoDoubleLossMySQL`、`TestReportingLegacyParcelShippedBackfillNetFeesMySQL` + Admin 跨时区切日与无浮点格式化单测 | `rpt_applied_events` 幂等防双算、缺货现金赔付不双计损、任意整点时区（UTC+7/UTC+8）动态切日零重算、单包 Realised RTP |

### 4.2 S7：营销域卡券/周签/兑换码、邀请返佣、四语 FAQ 与资料换邮（`S7.1 ~ S7.3`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S7.1** | `core-server/internal/modules/marketing/{marketing_test.go,marketing_mysql_test.go}`、`siteconfig/first_deposit_policy_test.go`、`luckplay-web/tests/rewards.test.ts`、`luckplay-admin/tests/marketing.test.ts` | 13 个 Go 单元+MySQL 并发套件（托管池并发守恒、缺货原券退回与幂等 7 天补发、周签跨日与作废释预留、双签审批竞态零双发、`SAVEPOINT` 防预算耗尽阻断实付充值、纯 `*big.Int` 择优、HMAC 口令防重）+ Web 3 单测（0 卡箱禁券）+ Admin 3 单测（零表名文案） | 托管池↔钱包 100% 守恒、零超发零死锁、主实付交易绝不被营销预算耗尽拖垮 |
| **S7.2** | `core-server/internal/modules/referral/referral_test.go`、`cms/cms_test.go` | `TestReferralMathAndMonthBounds`、`TestMySQLReferralBindingGuardsAndConcurrentMonthlyCap`、`TestFAQPlaceholderValidationAndRendering`、`TestMySQLFAQPublishGateDynamicRenderAndArchiveSync` | 严格一级返佣、5 分钟首充前绑码、双用户升序锁防互邀死锁、月封顶并发不超发、四语 FAQ 缺语种拒发与全站/首页/藏品库同源更新 |
| **S7.3** | `core-server/internal/modules/profile/profile_test.go`、`luckplay-web/tests/s7-growth-profile.test.ts` | `TestNicknameValidationAndAvatarWhitelist`、`TestMySQLProfileModerationAndTwoStepEmailChange`、`S7.3 provides exactly 20 deterministic built-in pixel SVG avatars` | NFC 昵称与风控匿名屏蔽、20 枚内置像素头像、在途折现锁死双步换邮且保留原 UID/资产并吊销旧会话 |

---

<a id="phase3-qa"></a>

## 五、Phase 3 · 行情、调度、通知、反作弊与后台权限（`S8.1 ~ S8.6`、`S10.1`）

| 切片 | 测试文件 | 核心测试用例 | 重点验证的不变量与边界 |
|---|---|---|---|
| **S8.1** | `core-server/internal/modules/oraclehub/oraclehub_test.go`、`external-hub/internal/oracle/oracle_test.go` | `TestFiveSourceAdjudicationRules`、`TestMySQLOracleBatchMappingsAndFaultIsolation`、`TestOracleStreamIsolationAndFaultIsolation`、`TestUnauthorizedSourcesZeroOutboundCalls` | 五源纯整数裁决（含黑标严校与 `Raw A→D` 顺延）、独立行情 NATS 流与支付回调物理隔离、未授权源零外网请求、单源故障隔离 |
| **S8.2** | `core-server/internal/modules/oraclehub/cutover_test.go`、`external-hub/internal/media/media_test.go`、`luckplay-admin/tests/jobops.test.ts` | `TestS82CutoverAndHistoryMySQL`、`TestPureGoRedactor_StripsEXIFAndDestroysPSABarcode`、`TestPureGoRedactor_StripsPNGChunksAndAppliesExplicitRect`、`TestPureGoRedactor_RejectsInvalidAndCorruptPayloads` + Admin 90 天走势跨度门禁 | 三档安全控制（默认 `ALERT_ONLY`）、暴跌/期货暴涨硬停池与立废宽限、绝不自动复活硬停包、实拍图 100% 剥离 EXIF/GPS/XMP 并毁掉条码/证号 |
| **S8.3** | `core-server/internal/modules/jobops/jobops_test.go`、`luckplay-admin/tests/jobops.test.ts` | `TestScheduleValidationAndTimezoneMath`、`TestMySQLJobOpsReadOnlyGuardScheduleAndAntiReentrancy` + Admin `CORE_READONLY` 只读保护单测 | 底层核心 Worker `403` 硬锁防误关、业务批处理 `>=60m` 安全调频、MySQL `GET_LOCK` 防重入手动触发 |
| **S8.4** | `core-server/internal/modules/adminnotif/adminnotif_test.go`、`external-hub/internal/notify/notify_test.go`、`luckplay-admin/tests/notifications.test.ts` | `TestEmitAlertBestEffortNeverFailsOrPanicsCaller`、`TestMySQLAdminNotificationsEndToEnd`、`TestProbeMissingEnvVarsNeverLeaksValues`、`TestProbeAndDispatchLiveAdapterSuccessAndFailure`、`TestDispatchRejectsPlayerPIIAndSupportsMockSandbox` + Admin 4 个模板/深链/状态单测 | 独立短事务+panic 恢复绝不反噬主业务、个人已读与团队处置解耦、熔断模板硬锁、探活只报缺失变量名不漏密钥、外推零 PII 拦截与冷却防刷 |
| **S8.5** | `core-server/internal/modules/playernotif/playernotif_test.go`、`luckplay-web/tests/notifications.test.ts`、`luckplay-admin/tests/cms-popups.test.ts` | `TestValidateWhitelistRoute`、`TestFlexibleTimestampBangkokAndUIDNorm`、`TestMySQLPlayerNotificationsEndToEnd` + Web 3 单测（白名单路由/无浮点模板/游客去重桶）+ Admin 3 单测（UID 解析/单人批量全站校验/四语缺项拦截） | 与 Admin `sys_*` 物理隔离、7 类事件消费幂等、跨用户防 IDOR、全逻辑软删 `is_delete=1`、`DAILY_ONCE` 按泰国自然日次日重弹、单人/批量/全站广播异步分片扇出 |
| **S8.6** | `core-server/internal/modules/antiabuse/antiabuse_test.go`、`external-hub/internal/otp/provider_test.go`、`luckplay-web/tests/anti-abuse.test.ts`、`luckplay-admin/tests/anti-abuse.test.ts` | `TestDisposableEmailAndPhoneNormalization`、`TestFailClosedWriteAllowlist`、`TestMySQLAntiAbuseEndToEnd`、`TestMockPhoneOTPWhatsAppAndSMS` + Web 4 语手机验证/反作弊错误码齐平单测 + Admin 策略参数与规则标签单测 | 100+ 一次性邮箱拦截、Fail-Closed 写前强验唯一手机门禁、30m 绑卡二次验证、一机一号与收款账户跨号碰撞 `+50` 标红、拥挤设备留主限小与人工白名单不复发、折现强制 `2/2` 双签、`0001~0021` 往返通过 |
| **S10.1** | `luckplay-core-server/internal/modules/adminauth/rbac_service_test.go`、`luckplay-admin/tests/sys-rbac.test.ts` | 后端新增 9 项，前端新增 3 项 | 强密码、站点授权、内置角色与高危权限分配限制、重置密码与停用后会话吊销、最后超管保护、菜单标题回退 |

### S10.1 交接复核（2026-12-27）

- 对照提交 `4e371bf`，核对 11 个管理接口及迁移 `0023` 的上下行脚本。菜单节点 `2111~2118` 绑定角色 `SUPER_ADMIN(1001)`，不改表结构。
- 本次实跑：Core 的 `go test -count=1 -v ./internal/modules/adminauth/...` 通过 11/11，`go vet ./...` 通过。Admin 的 `npm test` 通过 34/34，类型检查与构建通过，构建提示主包超过 500 kB。
- 原交接记录注明本地 MySQL 迁移 `0023` 往返和两轮独立审查已通过。本次未重跑迁移或浏览器 E2E。非 `sys:` 全局权限点的分级治理仍待后续处理。

---

## 六、Top-0 红线覆盖矩阵与 `S9` 待补验收项

| 红线 / 维度 | 现状结论 | 关键证据与待办备注 |
|---|---|---|
| **T0-1 全局锁序与零死锁** | ✅ 已在实库高并发压测 3/3 轮全绿 | `cmd/server/stress_concurrency_mysql_test.go`（`TestMySQLFullFinancialAndRestockConcurrencyStress`：24 玩家并发抽卡+6 仓管并发补货同 SKU、20 玩家 60 重放充值+30 抽卡+40 卖回/折现双花竞态、20 并发抢 5 份兑换码、紧缺库存 `<=5` 低水位硬熔断+并发补货、单账号 20 线程透支攻击）连续 3 轮真库 MySQL 8 **0 死锁（1213）/ 0 锁超时（1205）/ 100% 账本+五态库存+偿付能力守恒**；且各模块均自带独立 MySQL 并发单测 |
| **T0-2 零浮点账本、三桶隔离、`Cover>=110%`** | ✅ 全链路自动化守卫 | `0001~0021` 零 `FLOAT`/`DOUBLE` 静态门禁 + `*big.Int` 单测 + `solvency`/`ledger` 守卫 |
| **T0-3 原路退本与折现不可逆** | ✅ 完整闭环验证 | `cashout` 实库生命周期测试 + Admin/Web 门禁单测 |
| **T0-4 五态库存守恒与唯一释库** | ✅ 完整闭环验证 | `supply` / `vaultdisp` / `draw` / `vault` / `cashout` / `fulfillment` 全覆盖 |
| **T0-5 `1e8` 票权、5.5% 地板与离线验真** | ✅ 10 万次卡方 + 双端黄金向量一致 | `draw` 卡方检验 + `luckplay-web` WebCrypto 黄金向量字节级一致 |
| **T0-6 气隙隔离、零明文 PII、C 端零 Admin 切口** | ✅ 全链路已审计 | `:9999` 路由测试、`:18711` 禁 `/internal/v1/*` 测试、且已实扫确认 **`luckplay-web/src` 零后台切换入口** |
| **Linux `go test -race` 竞态扫描** | ⏳ 待 Linux CI / 预发环境补跑 | 本机 Windows 无 `gcc`/CGO，上 Linux 构建机后执行 `go test -race ./...` |
| **`S9.1` 真实第三方零资金联调** | ⏳ 待正式商户号与测试环境 | TopPay TH（RSA 加签/回调/查单）、Resend 邮件、Cloudflare Turnstile、R2、USDT 托管 |
| **`S9.2` 真 YubiKey 双签与 5-Zone 生产硬化** | ⏳ 待上线前预发/生产主机到位 | 真 WebAuthn/YubiKey、独立 Zone 4 `:8444`、`nftables` 气隙防火墙、去特征构建与压测 |

## S10.2 到期任务专项回归（2026-12-27）

- MySQL 8 独立测试库完成 0024 up/down/up。DEADLINE_TEST_DSN 仅指向空闲的 lpqa_s102_ 专库，执行 go test -count=1 -v ./internal/platform/deadline。验证两实例单次领取、到期前不执行、提前与延长、取消后重挂、旧令牌拒绝、崩溃租约回收、重试耗尽死信。一次本机模拟启动处理 32 条已逾期空业务任务约 504 ms，不含渠道延迟，不代表生产吞吐。
- MYSQL_DSN 指向独立测试库运行 cashier、shipping、cashout、draw、vaultdisp、jobops 等包。验证充值关单和重复回调、渠道未确认不回库、明确未付恢复原期限、补登记重跑、旧租约回滚、现货只释放一次、扫描间隔越界和旧版本冲突。独立审查后补充锁后取时、渠道响应单号校验、折现撤销及临时锁定与补登记并发保护。
- Chromium 实际登录隔离 Admin，调整 1 → 3 → 1 秒，两次 PUT 均为 200，页面可见测试死信和降级。两个独立 Worker 进程同时启动，对同一条测试死信仅生成 1 条 DEADLINE_FAILED 告警。Web 使用模拟会话和待支付记录，停留跨过截止点由待支付变成已过期，刷新后保持。Go 全量测试与 vet、双端测试、类型检查、构建和 demo JS 语法检查通过。未连接真实第三方，未做生产容量压测。

## S10.3 邀请与首充权益专项回归

- 测试库运行 TestMySQLInviteeQuoteEligibility，覆盖未绑定、低于门槛、等于门槛、封顶、已完成首充、总开关、子开关、风控拦截与复核、普通欢迎礼同时启用。TestFutureVersionDoesNotDisplaceEffectiveRate 和 TestNoBudgetConversionWithoutFX 覆盖版本生效边界、无可用汇率拒绝换算。
- Web 和 Admin 分别执行 npm test、npm run typecheck、npm run build。以 [S10.3](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.3-invite-and-first-deposit.md) 的流程验证链接注册、可清除、手机续绑、老账号、重复回调、关停及预算耗尽。详见 [营销核验记录](QA-20261227-marketing.md)。

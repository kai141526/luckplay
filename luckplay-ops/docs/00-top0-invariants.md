# Top-0 置顶红线与全局不变量（`00-top0-invariants.md`）

> 本文件是整个 Luckplay 体系的最高约束层。所有 Phase、大切片、小切片与代码改动一律不得突破以下 6 条 Top-0 红线。`Risk: HIGH` 级小切片在验收前，必须由独立只读 Reviewer 对照本文件逐条审计。

---

## T0-1：防死锁全局锁序（Global Lock Order）

所有跨表写事务（开包、卖回、折现建单/审批/改付、发货、采购、补偿、退款、核损）必须**先无锁收齐全部待锁主键集合，再严格按以下从上到下的单向顺序加 `FOR UPDATE` 锁（同表按主键升序）**；持后序锁后严禁回查或补锁前序可变表，发现遗漏键必须回滚重取：

1. **玩家与钱包层**
   `bd_users(id ASC)` → `bd_user_fairness_seeds(id ASC)` → `br_wallet_accounts(user_id ASC)` → `br_user_rail_net_deposits(user_id, rail ASC)` → `br_payout_velocity_locks(USER 先于 DEST_HASH ASC)`
2. **收款、充值与履约订单层**
   `bd_user_payout_accounts(id ASC)` → `br_payment_attempts(id ASC)` → `cnf_shipping_zones(id ASC)` → `br_shipment_parcels(id ASC)` → `br_shipment_parcel_items(id ASC)` → `br_procurement_tasks(id ASC)` → `br_compensation_payables(id ASC)` → `br_buyback_orders(id ASC)` → `br_payout_legs(id ASC)` → `br_payout_attempts(id ASC)`
3. **藏品与商品库存层**
   `br_vault_items(id ASC)` → `bd_skus(id ASC)` → `bd_sku_site_prices(sku_id, site_code ASC)` → `br_inv_sku_supply_state(warehouse_id, sku_id ASC)` → `br_inv_supply_ledger(warehouse_id, sku_id ASC)` → `br_inv_futures_quota_ledger(warehouse_id, sku_id, supply_revision ASC)` → `br_inv_stock_lots(id ASC)`
4. **卡包与概率池层**
   `bd_packs(id ASC)` → `bd_pack_site_listings(pack_id, site_code ASC)` → `bd_pool_versions(id ASC)`
5. **全站偿付、双签与托管层**
   `br_treasury_solvency(site_code ASC)` → `br_rail_cover_buckets(site_code, rail ASC)` → `sys_maker_checker_approvals(id ASC)` → `br_treasury_escrow_pools(pool_code ASC)`

> **高频避坑铁律**：缺货等值积分补偿等涉及入账钱包的场景，**必须先锁 `bd_users` 和 `br_wallet_accounts`，再锁包裹与藏品**；严禁拿着包裹/藏品锁回头补锁钱包！

---

## T0-2：零浮点整数账本、三桶隔离与 `Cash Cover >= 110%`

1. **零浮点记账**：所有金额均用整数最小单位 `BIGINT`（`minor` + 站点币种 `currency` + 精度 `display_decimals`）与全球统一风控基准 `micro_usd`（`1 USD = 1,000,000 micro_usd`）表示；汇率换算与毛利比较一律用 `*big.Int` 精确交叉相乘，严禁 `float64` 参与记账。
2. **三桶单总余额与禁混扣**：
   - 前端只展示 1 个合并可玩总余额（`paid + free + free_locked`）；可玩余额仅限站内消费，严禁直提，真钱出金唯一出口为藏品折现。
   - 底层扣款顺序 `paid → free → free_locked`；**单笔开包订单（无论 1x 或 2x～5x）严禁将 `free_locked` 与 `paid/free` 混扣**（不足覆盖返回 `409 FREE_LOCKED_NO_MIX`）。
   - `fresh_paid_remaining_minor` 仅由合格外部实付充值递增；卖回入 `paid` 不增加此值。
   - 未首充解锁的 `FREE_LOCKED` 体验卡，解锁前**同时禁止折现与发货**（支付运费和兑换码不算首充），卖回仅回 `free_locked` 桶。
3. **双轨 + 站点全站原子偿付锁（`Cover >= 110%`）**：
   - 唯一现金负债分母（按 `site_code` 独立核算）：
     $$\text{TotalCashLiability} = \text{EligibleKeptCashCeiling} + \text{LockedPromoCashCeiling} + \text{OrderPreReserved} + \text{InflightPayouts} + \text{HoldPayables} + \text{UnprocuredFuturesExposure}$$
   - 开包消耗 `nonce` 前与折现换轨前，同事务必须同时满足 **站点全站 Cover `>= 110%` ∧ 目标轨 Cover `>= 110%`**（即 `10 × unencumbered_reserve >= 11 × committed_liability`）；不满足直接 `503 SOLVENCY_GUARD_HOLD` 零扣款零耗 `nonce`。

---

## T0-3：账户净充值原路退本水位线 & 折现不可逆状态机

1. **原路退本与瀑布拆单**：
   - 账户维护 `br_user_rail_net_deposits (FIAT / CRYPTO_USDT)` 净充值水位线与 `active_primary_rail`。
   - 折现优先按已清偿主轨水位原路退本；溢出瀑布最多拆为 2 条逻辑 `br_payout_legs`。
   - **按实际打款渠道分别计费**：本地渠道扣本地费，USDT 扣所选链费；**拆成两笔时两费全收**，同渠道多卡合并仅收一次（重试不重复扣费）。
   - 前单占用主轨在途尚未终态导致后单溢出时，直接返 `409 PRIMARY_RAIL_SETTLEMENT_INFLIGHT` 拒建未定态单。
2. **订单级不可逆状态机**：
   - 持久化 `br_buyback_orders.first_dispatched_at`：**一旦任一 leg 下发（`first_dispatched_at IS NOT NULL`），整单永久不可逆**，禁止驳回退卡与撤单；仅对明确失败（`FAILED_CONFIRMED`）的 leg 按原业务键重试或经「用户确认新费用/实收 + 异员双签」改收款；`UNKNOWN` 状态只查原单不重发。
3. **24h 双独立滚动计数与四级审批**：
   - 建折现单同事务锁 `br_payout_velocity_locks`（先 `USER` 后全部 leg `DEST_HASH ASC`），按滚动 24h 窗口累计毛额（含在途），按站点策略阈值执行四级优先级裁决：
     1. 硬拒 / `ON_HOLD`（冻结、未解锁、Cover `< 110%`、单日净流出熔断、外盘偏离 `> 1.5%`）
     2. `2/2` 异员双签（超双签门槛 / 高危标签 / 失败改收款）
     3. `AUTO` 自动秒付（单笔及双 24h 均达秒付阈值且 `LOW` 风险）
     4. `1/1` 单人复核（其余合法单）

---

## T0-4：五态库存守恒 & 唯一释库铁律

1. **五态守恒方程**（主键 `(warehouse_id, sku_id)`）：
   $$\text{PhysicalOnHand} = \text{Unallocated} + \text{PoolAllocatedAvailable} + \text{OrderPreReserved} + \text{GrantedShippable} + \text{LockedInTransferOrShip}$$
2. **现货条件扣减与低水位跨包硬停**：
   - 抽中现货必须条件扣减 `available >= 1`；扣不到直接**整单回滚退款**（独立短事务写停抽告警），**严禁重抽篡改公示概率**。
   - 任一现货 SKU 可用量降至 `<= 5`（最大单次连抽数）时，同事务将**所有引用该 SKU 的活跃 `bd_pool_versions` 硬停为 `DISABLED_RISK`**（废止 30s 宽限窗，需人工介入恢复）。
3. **唯一释库位（防双释库）**：
   - `br_vault_items` 设互斥位 `holds_physical_stock` 与 `holds_preorder_quota`（严禁同时为 1）。
   - 仅当事务内将对应占用位从 `1 → 0` 原子翻转时，才允许释回 1 件库存/配额（唯一合法触发点：提货过期无在途单 / 卖回入账 / 折现整单达终态 `COMPLETED`）。**折现在途期间必须保占，严禁建单即提前释放**。
4. **实物不可拆零**：原封包/原封盒/原封整箱按各自独立 SKU 整件入出库，严禁把 1 盒拆成散包扣库存。

---

## T0-5：公平性、`1e8` 票权真相、5.5% 净毛利底线与策略 A

1. **`100,000,000` 整数票权唯一真相**：
   - 每个 `bd_pool_versions` 总权重恒为 `100,000,000`（区间 `1..100,000,000` 无隙连续），每个入池 SKU 必有 `weight >= 1`（硬拒 0 票与 `qty=1` 孤品进无限包）。
   - 开奖按 `HMAC-SHA256(server_seed, client_seed + ":" + nonce)` 映射票号；历史 `bd_pool_versions` 与 `pool_hash` 永久只增不删供离线验真。已发布或已有抽卡记录（`draw_count > 0`）的卡包严禁物理删除（仅可下架停售，修改后发新版本重上）。
2. **5.5% 净毛利硬地板（逐上架国家精确校验）**：
   - 对每件入池商品 $i$，取玩家全部可选处置路径的最大成本上界：
     $$C_{\max}(i) = \max\big(\text{实物到仓交付成本},\; \text{折现现金上限},\; \text{卖回积分上限},\; \text{先挂缺货保证赔付}\big)$$
   - 对该卡包每一个上架站点的本币售价 $P_c$，在最终 `1e8` 票表上用 `*big.Int` 精确校验：
     $$P_c - \text{MaxDepositFee}(P_c) - \sum_i \frac{w_i}{10^8} C_{\max}(i) - r_{\text{rebate}} \cdot P_c \ge m_{\text{target}} \cdot P_c$$
     其中净毛利地板 **$m_{\text{target}} \ge 5.5\%$** 为不可突破的内核硬红线（站点/卡包可配置更高目标毛利，返利信封默认 `2.4%` 可按站点配置）。
3. **版本校验与 30 秒宽限窗**：
   - 实抽必须校验 `expected_pool_version`、`unit_price` 与 `idempotency_key`。正常切版旧版享 30s 宽限窗；风险硬停（低库存/暴跌/先挂暴涨/人工停售）**立即废止宽限窗**并返回 `409`，零扣款零耗 `nonce`。
4. **策略 A 与对称价格熔断（Phase 3 接五源抓价启用）**：
   - 暴跌（$V_{\text{new}} \le 0.70 V_{\text{prev}}$ 或 $\le 0.60 V_{\text{peak,3d}}$）立即停抽关联池；
   - 暴涨（$V_{\text{new}} \ge 1.30 V_{\text{prev}}$ 或 $\ge 1.50 V_{\text{trough,3d}}$）现货冻结原价核价、先挂后采立即停入池；
   - 正常区间经单一原子发布锁按策略 A 整数向下取整公式配平（余票归最低成本保底卡 $f$），无解直接停切告警，绝不自动复活硬停包。

---

## T0-6：气隙边界、Pull-Only 与零明文 PII

1. **气隙隔离**：Zone 2（`luckplay-core-server`）物理/逻辑断公网、禁开正向代理；所有外部支付回调、抓价结果均经 Zone 3 缓冲池由 Zone 2 主动 `Pull`。
2. **核心库零明文 PII**：`luckplay-core-server` 的 MySQL 严禁存储明文 IP、明文银行卡号、持卡人姓名、明文收件人姓名/手机/详细地址或证件原图；地址簿由客户端加密存储并在发货时重加密为盲发信封供 `:8444` 核销端打印面单；评级证号仅存 `br_inv_stock_lots` 受限仓管侧，严禁进入玩家端 DTO、公开图片与日志。
3. **未配置即关闭**：多国站点任一业务用途（通道、门槛、运区、费率）未配置有效版本时，服务端直接拒绝/关闭对应交易入口，严禁跨国套用默认值。
4. **第三方密钥仅通过运行环境注入**：所有供应商 AccessKey、AccessSecret、AppKey、API Key、Token、私钥等只通过所属服务的环境变量读取，可由密钥管理服务在运行时注入。禁止将真实值写入代码库、示例、原型、数据库、构建产物、日志、截图或工单。仓库模板只留变量名与空值。凭据在文档中只记录环境变量名和注入位置。生产部署时须重新向项目负责人索取生产凭据，不得从开发机、测试环境或历史对话复制。短信等公网供应商凭据仅向 Zone 3 Hub 注入，不传给 Core、Admin 或 Web。供应商网关必须校验证书与主机名，缺凭据时关闭通道。

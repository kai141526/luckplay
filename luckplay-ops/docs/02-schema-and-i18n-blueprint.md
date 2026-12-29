# 数据库前缀规范、多国/Steam 扩展与多语言蓝图（`02-schema-and-i18n-blueprint.md`）

> **核心策略：全局画蓝图，迁移按小切片逐片落库。**
> P0 不一次性建完所有表；每张表在其归属的原子小切片中**按终态结构一次性建对**，彻底杜绝僵尸表和老仓式反复 `ALTER TABLE` 打补丁。
> **表结构与可执行 DDL 双交付铁律**：每个涉及建表的小切片开工对齐后，必须同时做到 ① 在本小切片文档第 2 节写清每张表的字段、索引与表间关系解释（便于快速阅读定位）；② 在 `luckplay-core-server/migrations/000X_*.{up,down}.sql` 生成可直接执行入库的完整 MySQL 8 DDL SQL 文件（含清晰注释）。

---

## 1. 表前缀规范（4 类核心前缀 + 2 类二期预留）

| 前缀 | 归属域 | 典型表 |
|---|---|---|
| **`sys_`** | 后台账号、RBAC 菜单权限、会话、双签、熔断与风控审计 | `sys_operators`, `sys_operator_sessions`, `sys_roles`, `sys_menus`, `sys_operator_roles`, `sys_role_menus`, `sys_webauthn_*`, `sys_maker_checker_approvals`, `sys_kill_switches`, `sys_risk_alerts`, `sys_audit_logs` |
| **`cnf_`** | 多国站点、版本化策略、仓库映射、运区、汇率与 IP 字典 | `cnf_sites`, `cnf_site_policies`, `cnf_site_warehouses`, `cnf_shipping_zones`, `cnf_fx_rate_versions`, `cnf_catalog_ips` |
| **`bd_`** | 基础主数据（玩家、认证、公平种子、收款/地址、仓库/库位、媒体、统一商品 SKU、卡包与概率池定义） | `bd_users`, `bd_user_identities`, `bd_user_verification_claims`, `bd_user_fairness_seeds`, `bd_user_payout_accounts`, `bd_user_addresses`, `bd_warehouses`, `bd_warehouse_bins`, `bd_public_media`, `bd_skus`, `bd_sku_site_prices`, `bd_packs`, `bd_pack_site_listings`, `bd_pool_versions`, `bd_pool_version_items` |
| **`br_`** | 所有业务流水、库存实物账（`br_inv_*`）、资金账本、订单与异步事件 | `br_inv_*`, `br_wallet_*`, `br_user_rail_net_deposits*`, `br_treasury_*`, `br_rail_cover_buckets`, `br_payment_attempts`, `br_pack_draw_orders`, `br_vault_items`, `br_buyback_orders*`, `br_payout_*`, `br_shipment_*`, `br_procurement_tasks`, `br_compensation_payables`, `br_outbox_events`, `br_event_deliveries` |
| **`mkt_`** *(Phase 2)* | 营销域活动、卡券模板与卡券包、发放总账、周签、兑换码、双签工单、C2C 邀请与 CMS | `mkt_voucher_templates`, `mkt_user_vouchers`, `mkt_reward_grants`, `mkt_campaigns`, `mkt_weekly_login_*`, `mkt_redeem_*`, `mkt_admin_grants`, `mkt_referral_*`, `mkt_cms_*` |
| **`rpt_`** *(Phase 2)* | 异步事件消费写入的 UTC 小时桶统计宽表（零大表 JOIN、动态切时区） | `rpt_site_stats_hourly`, `rpt_pack_stats_hourly`, `rpt_applied_events` |

---

## 1.4 主键统一规范（方案 A：雪花 `id` 主键 + 可读对外编号 + JSON 强类型防丢精度）

1. **全库单列主键统一命名 `id`（雪花 `BIGINT UNSIGNED`，非自增）**：
   - 所有单列代理主键表一律采用 **`id BIGINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '雪花主键ID'`**，由平台包 `luckplay-core-server/internal/platform/idgen` 生成（时间趋势递增，天然贴合 MySQL 8 InnoDB B+ 树顺序写，跨库迁移与多实例生成永不冲突）。
   - **天然多对多/维度映射表保留复合业务主键**（无需强塞代理 `id`）：如 `sys_operator_roles(operator_id, role_id)`、`bd_sku_site_prices(sku_id, site_code)`、`bd_pack_site_listings(pack_id, site_code)`、`br_inv_supply_ledger(warehouse_id, sku_id)`、`br_treasury_solvency(site_code)` 等。
2. **对外业务编号紧跟 `id` 下方，内部表间关联统一走 `id`**：
   - 玩家/商品/卡包/订单等实体在 `id` 紧下方配置**带语义前缀的唯一可读业务编号**（如 `public_uid`、`sku_code`、`pack_code`、`order_no`、`parcel_ref`、`intake_ref`），专门用于前端展示、客服查单、支付/物流外部通道对账与防遍历；
   - **内部表间外键关联一律使用 `BIGINT UNSIGNED` 指向目标表主键 `id`**，列名统一为 `<实体>_id`（如 `user_id`、`sku_id`、`pack_id`、`buyback_order_id`、`parcel_id`），彻底避免二级索引回表膨胀与两套 ID 混淆。
3. **雪花发号器防撞号与前端防丢精度铁律**：
   - **节点唯一与防时钟回拨**：每台部署实例配置唯一 `SNOWFLAKE_NODE_ID`（`0~1023`，单机默认 `1`，泰国双活分别为 `1`/`2`）；`idgen` 内置时钟回拨保护（轻微回拨 `<= 50ms` 短暂等待追平，大回拨直接报错拒发，绝不重复发号）。
   - **编译期防 JS 精度丢失（禁止裸露 `int64/uint64` ID）**：64 位雪花 ID 超过前端 JS 安全整数上限（`2^53 - 1 = 9007199254740991`），`internal/platform/idgen` 定义强类型 **`idgen.ID`**（底层 `uint64`，`MarshalJSON` **强制输出为 JSON 字符串**如 `"1870745238912345601"`，`UnmarshalJSON` 解析字符串并校验边界，同时实现 `driver.Valuer` / `sql.Scanner` 直连 MySQL `BIGINT UNSIGNED`）。所有 HTTP 请求/响应 DTO 的 ID 字段必须使用 `idgen.ID`，前端 TypeScript 一律按 `string` 处理，从类型层根绝漏加 `,string` 导致丢精度的事故。

---

## 1.5 公共审计与逻辑删除标准字段（全库强制规范，自 `0001` 起适用）

所有 `sys_` / `cnf_` / `bd_` / `br_` / `mkt_` 关键表**禁止物理 `DELETE`**，建表 DDL 必须统一包含以下标准字段（带 `CHECK (is_delete IN (0, 1))`）：

```sql
is_delete  TINYINT(1)  NOT NULL DEFAULT 0 COMMENT '逻辑删除：0正常 1删除',
create_by  VARCHAR(64) NOT NULL DEFAULT '' COMMENT '创建人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
update_by  VARCHAR(64) NOT NULL DEFAULT '' COMMENT '最后更新人标识(op:<id>/usr:<public_uid>/sys:<worker>，禁存明文PII)',
created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间(UTC)',
updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间(UTC)'
```

**4 条配套执行细则（防踩坑）**：
1. **操作人格式与零 PII 红线**：`create_by` / `update_by` **严禁写入明文邮箱、姓名或手机号**，统一写入脱敏稳定标识：`op:<operator_id>`（后台操作员）、`usr:<public_uid>`（玩家本人）、`sys:<worker_name>`（系统任务/回调）。
2. **不可变历史表禁软删**：资金流水（`br_wallet_lot_entries`）、事件发件箱（`br_outbox_events`）、概率池快照（`bd_pool_versions`）、双签审批（`sys_maker_checker_approvals`）、审计日志（`sys_audit_logs`）、汇率版本（`cnf_fx_rate_versions`）保留 `is_delete DEFAULT 0` 与 `create_by`，但**业务层严禁将其更新为 `is_delete = 1`**，确保账实与公平性历史不可篡改。
3. **软删与 `UNIQUE` 唯一索引防冲突**：
   - 允许“逻辑删除后重建”的唯一键（如账号名、角色码、草稿编码、地址/收款绑定），采用 MySQL 8 生成列唯一索引：`GENERATED ALWAYS AS (IF(is_delete = 0, <col>, NULL)) STORED`；
   - 永久不可复用的安全/历史唯一键（`public_uid`、`pool_hash`、`idempotency_key`、`(grade_entity, cert_number)`、已停用库位 `bin_code`），保持全局 `UNIQUE`（软删也不允许复用）。
4. **查询与索引配合**：所有常规 `SELECT` 强制带 `is_delete = 0`，核心列表复合索引视查询选择度纳入 `is_delete`。
5. **唯一允许物理清理的纯草稿例外**：`bd_public_media` 中**从未被任何业务表引用且已超过 `expires_at`（24h）的 `status = 'PENDING'` 临时孤儿上传记录**，允许后台清理任务在删除 `tmp/` 临时文件后同步物理 `DELETE` 该行，防止媒体表被废弃草稿膨胀；**已转正的 `ACTIVE` 正式媒体仍严禁物理删除**（最多标 `DISABLED`，保护历史藏品不裂图）。

---

## 1.6 表与字段强制中文 `COMMENT` 规范（全库 DDL 验收硬门槛）

自 `0001` 迁移起，所有 `luckplay-core-server/migrations/*.up.sql` 必须满足：
1. **每张表**的 `CREATE TABLE ...` 末尾必须带中文表注释 `COMMENT='表中文名称与核心用途'`；
2. **每个字段**必须带清晰的中文 `COMMENT '...'`，不得留空或仅写英文缩写，且必须写明：
   - **枚举取值含义**（如 `COMMENT '逻辑删除：0正常 1删除'`、`COMMENT '渲染模式：AUTO_SLAB自动套壳 DIRECT_PHOTO原图直出'`）；
   - **金额/数量/分数单位**（如 `COMMENT '本地售价(最小货币整数单位，如THB萨当/分)'`、`COMMENT '基准估值(micro_usd，1USD=1000000)'`、`COMMENT '评级分数整数(100=10分，95=9.5分)'`）；
   - **时区与敏感口径**（如 `COMMENT '创建时间(UTC)'`、`COMMENT '邮箱HMAC-SHA256摘要，严禁明文PII'`）。
3. **切片文档同步**：每个建表切片开工对齐时，文档第 2 节同步列出表与关键字段中文解释，确保库内 `SHOW CREATE TABLE` 与文档口径一致。

---

## 2. 防慢 SQL 与零/少 JOIN 铁律

1. **最多 JOIN 1 张小表，且必须小表驱动大表**；高频列表优先单表查出本页 20 条 ID 再 `IN (...)` 批量补齐关联信息。
2. **历史与交易单强制“快照冗余”**：`br_vault_items`、`br_buyback_order_items`、`br_shipment_parcel_items` 写入时直接冗余冻结 `sku_name`、`ip_code`、`sku_type`、`front_media_id`、`fmv_minor`、`currency`——玩家查藏品库和订单 5 页签 **100% 单表索引扫描（0 JOIN）**。
3. **严禁深分页 `OFFSET`**：所有交易、订单、流水、事件列表统一游标分页（`(site_code, user_id, status, id DESC)` 或 `(created_at, id)`）。
4. **统计报表零拖慢交易库**：所有交易事务顺手向 `br_outbox_events` 写一行事件，由 Phase 2 事件中心消费并幂等落盘 `rpt_*` 宽表。

---

## 3. 多国配置与未来 Steam 式跨区扩展设计

1. **取消一切币种/国别硬编码 ENUM/CHECK**：全库统一 `site_code VARCHAR(16)` + `currency CHAR(3)`，由 `cnf_sites` 定义各国法币、精度、时区（如 `Asia/Bangkok`）、公历、语言菜单顺序与结算模式（`settlement_mode ENUM('LOCAL_CURRENCY','USD_BASE')`）。
2. **商品/卡包本体与站点发布解耦（Steam 模型）**：
   - `bd_skus` 与 `bd_packs` / `bd_pool_versions` 存全球统一资产定义与 `micro_usd` 基准价，带 `owner_site_code`（一期单国填 `TH` 严格数据隔离，未来共享填 `GLOBAL`）。
   - **`bd_pack_site_listings (pack_id, site_code)`**：决定卡包上架到哪些国家，支持 `FIXED_LOCAL`（区服固定本币价）与 `FX_FROM_USD`（按 USD 基准 × 区域汇率展示换算价，支付结算美金/本币）。
   - **`bd_sku_site_prices (sku_id, site_code)`**：支持各国独立核准本币价，或未来按 `base_fmv_micro_usd` 汇率派生。
3. **库存绑定仓库（`warehouse_id`）而非国家**：`br_inv_supply_ledger` 主键 `(warehouse_id, sku_id)`，通过 `cnf_site_warehouses` 映射。一期 TH 独享唯一主仓；未来多国共用中心仓零改造。
4. **账本双币记录**：钱包、流水、抽单、藏品同时记录 `(currency, *_minor)` 与 `(*_micro_usd, fx_snapshot_id)`，未来切 USD 结算无缝兼容。
5. **跨国共享 Box 资金隔离与双演进模式（核心铁律：货/包可共享，人/钱/账按 `site_code` 严格单币隔离）**：
   - **模式 A · 多本币独立站共享同一 Box（如 `TH` 记 `THB`、`MY` 记 `MYR`）**：
     - 卡包本体（`bd_packs.owner_site_code = 'GLOBAL'`）与 `bd_pool_versions`（单一 `1e8` 票表与 `pool_hash`）跨国共享，发布时由 `kernel/margin` 对全部上架国家逐国校验 `>= 5.5%` 净毛利；`bd_pack_site_listings` 支持逐国独立定价（`FIXED_LOCAL` 固定本币整数价，或 `FX_FROM_USD` 按美元基准乘实时汇率派生）与独立上下架。
     - 玩家注册即锁定站点 `site_code` 与 `home_currency`：三桶钱包（`paid / free / free_locked`）、`br_user_rail_net_deposits` 原路退本水位线与 `br_treasury_solvency(site_code)` 110% Cover 全部按本站点单币核算；中奖入库 `br_vault_items` 当场冻结本站点 `currency` 与 `fmv_snapshot_minor`，绝不发生同账号跨币串账。
   - **模式 B · 美元结算国际站（Steam 展示换算模式）**：
     - 未来如需「按用户地区展示换算价、实际按美金结算」，仅需在 `cnf_sites` 新增 `site_code = 'GLOBAL', currency = 'USD', settlement_mode = 'USD_BASE'` 站点：三桶钱包、水位线、藏品 FMV 与折现全用纯 `USD` 整数美分记账，前端展示层按地区汇率换算提示，三桶与水位线核心算法零改动。
   - **未来扩展仅需 3 处轻增量**：① Admin 左上角为总部超管增加 `GLOBAL` 视角维护共享 SKU/Box 并勾选发布国家（单国运营仅限本国定价与上下架）；② 共享物理仓跨国发货在目标国 `cnf_shipping_zones` 配置跨境邮编运价；③ 启用 `FX_FROM_USD` 时在汇率版本发布后触发 `kernel/margin` 5.5% 毛利复检。

---

## 4. 统一 `bd_skus` 单表 + JSON 模型（消灭多品类扩展表）

- **高频筛选/排序/计费列直接放 `bd_skus` 主表**：
  - 归属与分类：`id`（雪花主键）, `sku_code`, `public_id`, `owner_site_code`, `ip_code`（关联 `cnf_catalog_ips`）, `sku_type`（`RAW_CARD` / `GRADED_CARD` / `STANDARD_CARD` / `SEALED_PACK` / `SEALED_BOX` / `SEALED_CASE`）, `delivery_mode`（`FIXED` / `RANDOM`）, `print_lang`（可空）
  - 公共展示：`display_name`（规范英文主名）, `display_name_i18n JSON`, `front_image_url`, `back_image_url`, `card_render_mode`（`AUTO_SLAB` 评级裸图自动套壳 / `DIRECT_PHOTO` 原图直出，防带壳整图重复渲染评级壳）
  - **5 个高频卡牌/评级筛选列（可空，走组合索引）**：`set_code`, `card_no`, `grade_entity`（`PSA`/`BGS`/`CGC`等）, `grade_score`（整数如 `100=10分`、`95=9.5分`）, `grade_label`（如 `BLACK_LABEL`/`GOLD_LABEL`）
  - 定价与运费计量：`pricing_mode`, `base_fmv_micro_usd`, `shipping_billing_mode`（`SLOT_BOX` / `PER_PIECE`）, `slot_units`（裸卡/散卡标品 1、评级卡/原封散包 5、原封盒/整箱 0）
- **低频/品类专属属性统一放 `attributes_json JSON`**：如 `year`、`card_rarity`、`internal_condition`（后台分档，前台统一展示流通品相）、`package_unit`、`contained_qty`、`random_scope`、`show_image_disclaimer`、`extra_note_i18n` 及未来新商类扩展字段。（如后期某 JSON 字段变高频查询，直接用 MySQL 8 虚拟生成列 + 索引即可，零拆表。）
- **评级证号不进 `bd_skus`**：同一评级 SKU 可对应多张实物，证号严格落在 **`br_inv_stock_lots`** 并建 `UNIQUE(grade_entity, cert_number)`，支持毫秒级证号反查与全生命周期追踪。
- **全局公开媒体单列相对路径铁律（全库适用：SKU / IP / 卡包封面 / 轮播图 / 活动素材等）**：`bd_public_media` 支持图片/视频/SVG 图标/文档，以 `UNIQUE(storage_key)` 为索引承载归属站点校验、`PENDING → ACTIVE` 转正、`meta_json` 与 `is_manual_priority`；**所有业务表一律仅存 1 列相对路径 `*_url`（如 `bd_skus.front_image_url`、`bd_packs.cover_image_url`、`cnf_catalog_ips.default_back_image_url`，仅存 `perm/...` 不含域名，0 JOIN 直出，严禁再建冗余 `*_media_id` 列）**，后端按 `PUBLIC_MEDIA_BASE_URL` 统一拼域名（本地走 `LocalFSStore`，生产切 Amazon S3 + CDN）；超时未提交的 `PENDING` 孤儿图随 `tmp/` 文件物理清理。

---

## 5. 多语言存储与兜底方案（一期 `th / en / zh-Hans / zh-Hant`）

1. **系统固定 UI 文案、枚举状态、错误码**：**不存数据库**。玩家语言偏好存于 `bd_user_profiles.preferred_locale`，首次及未知语言均使用英文。S10.4 后服务端通过 `internal/platform/i18n` 输出稳定 `code/reason` 与翻译后的安全消息，后台任务可复用。前端未知错误只展示通用文案，固定 UI 查静态语言包 `src/i18n/{en,th,zh-Hans,zh-Hant}.json`，缺失自动回退英文。
2. **后台运营动态内容（IP 名、商品补充说明、活动、FAQ）**：同表存**英文主列 + `*_i18n JSON`**（0 JOIN）。服务端按 `请求语言 → en → 英文主列` 兜底返回，绝不返回空串或裸 key；Admin 编辑接口返回完整 JSON。
3. **规范卡名与卡包名**：统一使用单一规范英文名（`display_name`）。
4. **含动态数值文案**：模板存占位符，服务端下发真实生效数值，禁止把金额写死进多语文本。

---

## 6. 全局表归属与按片迁移顺序总表

| 迁移顺序 | 归属小切片 | 本片新建表（一次性按终态建对） |
|---|---|---|
| `0001` | `S1.1` | `sys_operators`, `sys_operator_sessions`, `sys_roles`, `sys_menus`, `sys_operator_roles`, `sys_role_menus`, `sys_webauthn_credentials`, `sys_webauthn_challenges`, `sys_maker_checker_approvals`, `sys_kill_switches`, `sys_risk_alerts`, `sys_audit_logs`, `cnf_sites`, `cnf_site_policies`, `cnf_fx_rate_versions` |
| `0002` | `S1.2` | `bd_users`, `bd_user_identities`, `bd_user_sessions`, `bd_user_verification_claims` |
| `0003` | `S1.3` | `br_wallet_accounts`, `br_wallet_lot_entries`, `br_user_rail_net_deposits`, `br_user_rail_net_deposit_events`, `br_payment_attempts`, `br_treasury_solvency`, `br_rail_cover_buckets`, `br_treasury_escrow_pools`, `br_treasury_escrow_reservations`, `br_outbox_events` |
| `0004` | `S2.1` | `cnf_catalog_ips`, `bd_public_media`, `bd_skus`, `bd_sku_site_prices` |
| `0005` | `S2.2` | `bd_warehouses`, `bd_warehouse_bins`, `cnf_site_warehouses`, `br_inv_supply_ledger`, `br_inv_sku_supply_state`, `br_inv_futures_quota_ledger`, `br_inv_stock_lots` |
| `0006` | `S2.3` | `bd_packs`, `bd_pack_site_listings`, `bd_pool_versions`, `bd_pool_version_items` |
| `0007` | `S3.1` | `bd_user_fairness_seeds`, `br_pack_draw_orders`, `br_vault_items` |
| `0007a` | `S3.3` | `br_sellback_orders`, `br_sellback_order_items` |
| `0007b` | `S3.4` | `br_public_pull_feed`, `mkt_cms_banners` |
| `0008` | `S4.1` | `bd_user_payout_accounts` |
| `0009` | `S4.2` | `br_buyback_orders`, `br_buyback_order_items`, `br_payout_legs`, `br_payout_attempts`, `br_payout_velocity_locks`, `br_payout_velocity_events` |
| `0010` | `S5.1` | `cnf_shipping_zones`, `bd_user_addresses` |
| `0011` | `S5.3` | `br_shipment_parcels`, `br_shipment_parcel_items` |
| `0012` | `S5.4` | `br_procurement_tasks`, `br_compensation_payables` |
| `0013` | `S6.1` | `br_event_deliveries` |
| `0014` | `S6.3` | `rpt_site_stats_hourly`, `rpt_pack_stats_hourly`, `rpt_applied_events` |
| `0015` | `S7.1` | `mkt_voucher_templates`, `mkt_user_vouchers`, `mkt_reward_grants`, `mkt_campaigns`, `mkt_weekly_login_weeks`, `mkt_weekly_login_claims`, `mkt_redeem_codes`, `mkt_redeem_code_claims`, `mkt_admin_grants` |
| `0016` | `S7.2 + S7.3` | `mkt_referral_codes`, `mkt_referral_bindings`, `mkt_referral_monthly_quotas`, `mkt_referral_accruals`, `mkt_cms_faqs`, `bd_user_profiles` |
| `0017` | `S8.1 + S8.3` | `br_oracle_sku_mappings`, `br_oracle_source_quotes`, `br_oracle_adjudications`, `sys_job_schedules`, `sys_job_runs` |
| `0018` | `S8.2` | `br_oracle_observations` 历史行情倒序复合索引（`idx_br_oracle_obs_sku_obs_id`） |
| `0019` | `S8.4` | 扩展 `sys_risk_alerts` + `sys_notification_templates`, `sys_notification_reads`, `sys_notification_channels`, `sys_notification_dispatches` |
| `0020` | `S8.5` | `br_user_notifications`, `mkt_cms_popups`, `mkt_cms_popup_targets`, `mkt_cms_popup_dismissals`, `mkt_player_message_batches` |

## 统一到期任务表与唯一例外（0024）

[完整 DDL 与接入规则](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.2-scheduled-tasks-and-expiry.md)。sys_job_schedules 描述扫描器，poll_interval_seconds 只控制空闲扫描频率。sys_scheduled_tasks 存放每个业务动作的当前排程，业务唯一键为 (site_code, domain_code, task_type, business_id)。主键由 Go 雪花生成器分配，接口用字符串表示。保留 create_by、update_by、created_at、updated_at。仅这张表免 is_delete，取消必须显式写 CANCELLED；成功、死信和取消均保留记录。其他表沿用 §1.4～§1.6。

execute_at 与业务截止时间精确到 UTC 微秒。next_run_at 为可领取时间，重试不会改变业务期限。改期在业务事务中递增 version 并作废旧令牌，同一时刻重复登记不重置完成状态。禁止在该表存储渠道凭据、PII 或原始错误报文。新增到期动作必须接入统一表，复用状态、到期、租约和站点索引。

每次新增或变更到期动作，必须在同一变更中更新 S10.2 §1 业务清单（domain_code、task_type、业务主键、权威截止字段、适用状态、到期副作用和取消条件），同步 §2 DDL、数据库字段中文 COMMENT、调度页三语说明及 Admin 原型。使用新增的可回滚迁移，保留历史迁移。同步注册 Kind、Handler、存量查漏条件，验证同事务排程与取消、截止边界、重复执行和旧租约回滚。

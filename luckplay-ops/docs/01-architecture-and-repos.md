# 5-Zone 架构、5 仓库边界与 Mango-Lite 协作规范（`01-architecture-and-repos.md`）

> **生产选型准则（2026-12-29）**：能用托管就用托管，按阶段开通。五区定义访问边界，保留本地 Compose 与网关契约。生产优先 Fargate、ALB/WAF、RDS、ElastiCache、私有 S3 和分区 VPC。迁移前验证入口安全、消息语义和缓存兼容性。现有 S10.2 继续负责业务到期。见[容量规划](05-aws-capacity.md)。

> 架构完全继承 V1 的 5-Zone 气隙解耦设计，前期整合 Zone 3 与 Zone 4 降低运维负担，第三方全部通过标准 SPI + Mock Adapter 隔离，确保后期切换真实服务商零重构。

---

## 1. 5 个独立仓库与 5-Zone 架构映射

| 仓库名 | 对应安全域 | 技术栈与定位 | 严格禁止事项 |
|---|---|---|---|
| **`luckplay-ops`** | **Zone 1（配置）+ 运维控制面 + 前端共享渲染包** | Nginx + njs 边缘反代配置（`deploy/edge/`）、本地 5-Zone Docker Compose（`deploy/compose/`）、全局真相源文档（`docs/`）、端到端验证脚本（`scripts/`）、双端共享静态渲染包（`shared/render-kit`，即 `@luckplay/render-kit`）。 | 不放任何服务端业务源码或生产私钥。 |
| **`luckplay-core-server`** | **Zone 2（气隙核心）+ Zone 5 后端（`:9443`）** | Go 1.25 + MySQL 8 + RAM-only Redis 7。承载多国配置、账本/钱包、商品/主仓、卡包概率引擎、开包/藏品/折现/发货、内网 `:9443` Admin API、Outbox 与事件重试 Worker。 | **零公网直连**；严禁直接调用第三方支付/邮件/爬虫公网 API；严禁落盘明文 PII。 |
| **`luckplay-external-hub`** | **Zone 3 + Zone 4 整合（前期）** | Go 服务，内部严格按 `otp/`、`payment/`、`oracle/`、`media/`、`logistics/` 分包：承接外部 OTP、收付回调缓冲（NATS JetStream）、5 源抓价、内存图床脱敏、以及 `:8444` 盲发物流核销；Phase 1 内置全套 Mock 模拟器。 | **零核心 DB 凭据、零管理后台路由**；严禁主动直连 Zone 2 核心写接口（统一由 Zone 2 `Pull` 或受控白名单调用）。 |
| **`luckplay-web`** | **Zone 0/1 消费端** | React Router v7 + Vite + TypeScript。复用 HTML Demo 视觉与 WebGL2 开包资产，4 语静态包（`en / th / zh-Hans / zh-Hant`）。 | 严禁前端自行计算资金资格或绕过服务端定价；严禁引入第三方统计 SDK。 |
| **`luckplay-admin`** | **Zone 5 管理前端** | Vite + React + TypeScript。工作语言简中/繁中/英，玩家动态内容编辑支持英/泰/简/繁四语，仅经 `:9443` 接入。 | 严禁跨 `site_code` 越权操作；严禁展示玩家明文 PII 或借演示态充当权限。 |

> **生产拆分路径**：Phase 3 上生产时，只需把 `luckplay-external-hub` 里的 `logistics/` 独立编译部署至 Zone 4 节点，其余模块部署至 Zone 3 节点，**业务代码与通信协议零改动**。

---

## 2. Phase 1 Mock SPI 隔离边界（严禁在核心业务里写 `if isDev`）

| 能力 | 接口边界（Zone 2 ↔ External Hub） | Phase 1 Mock 实现 | Phase 3 真实替换 |
|---|---|---|---|
| **邮箱 OTP 登录（预留 WhatsApp / SMS / Google OIDC）** | `POST /internal/v1/otp/send` | 打印 6 位验证码至日志并暴露 dev 查询端点（或支持配置测试码）；`core-server` 走完整过期/4 维限流/防暴破逻辑；`bd_user_identities.provider_namespace` 预留 `WHATSAPP_OTP` / `PHONE_SMS_OTP` / `GOOGLE_OIDC` / `LINE_OIDC` | 替换 `otp/` 驱动为真实邮件通道；按需启用 WhatsApp / Google 通道 |
| **人机校验（防脚本刷登录）** | `POST /internal/v1/captcha/verify`（Zone 2 严禁直连外网） | `CAPTCHA_PROVIDER=MOCK`（校验契约与 `X-Captcha-Response` 请求头预埋，支持模拟通过/拒绝） | 切 CF 域名后启用真实 **Cloudflare Turnstile Managed**（`TURNSTILE_SECRET_KEY` 仅驻留 Zone 3，Fail-Closed） |
| **法币/USDT 充值 & 运费支付** | `POST /internal/v1/payin/create` + NATS 回调队列（Zone 2 `Pull`） | `external-hub` 提供极简 **Mock Cashier 页面**（支持模拟“成功 / 失败 / 超时迟付 / 重复回调”） | 替换 `payment/` 适配器为泰国官方通道与 USDT 托管 |
| **折现代付** | `POST /internal/v1/payout/dispatch` + `GET /query` | `external-hub` 提供 **Mock Payout 控制台**（支持模拟“成功 / 明确失败 / 超时未知”） | 替换真实代付通道 |
| **盲发物流 `:8444`** | `POST /internal/v1/logistics/parcels` + 核销回执 | `logistics/` 本地模拟 X25519 解密与一次性 `SHP-` 核销回执 | 独立部署到真实 Zone 4 仓配节点 |
| **异员双签（YubiKey）** | `sys_maker_checker_approvals` + 完整 `target_digest` | 受构建/环境开关隔离的 Dev 双人账号确认签发器（必须两名不同管理员账号分别确认） | 关闭 Dev 开关，启用真实 WebAuthn / YubiKey |

---

## 3. 老仓可复用内核与前端资产清单

1. **从 `sea-packdraw/backend/internal/` 精选移植并多国化改造**：
   - `kernel/margin`（`1e8` 票表编译、多国 5.5% 毛利精确检验、策略 A —— 核心逻辑近乎直接复用）
   - `kernel/killswitch`（熔断开关 + `CoSignTarget` 摘要计算）
   - `kernel/ledger` / `kernel/solvency` / `kernel/supply`（保留三桶扣款、净水位线、110% Cover、五态库存守恒算法；去掉 MYR/IDR/USD 枚举硬编码，补充 `site_code` 隔离与 `br_inv_*` 表名适配）
   - `foundation/riskip`（双窗口 IP 哈希）
   - **明确不复用**：老仓 `S01/S02` 的 MY 24pay 粘合代码、旧四源硬编码及所有 MY 历史迁移回放脚本。
2. **从 `Luckplay-TH-V12.1` 复用前端纯视觉资产**：
   - Brand Kit V2 Logo/图标、100 张 3D 铝箔卡包封面、WebGL2 5 步开包动画与音效引擎、3D 玻璃奖品素材、Style B 双主题 CSS 变量与四语静态词典基础。

---

## 4. Mango-Lite 开发、测试与审查纪律

### 4.1 开工前对齐（Plan-Before-Code）
每个小切片开始写代码前，先输出 1 屏精简实现方案（本次建/改表字段、接口入参/出参、计划改动目录、异常边界），经负责人确认或微调文档后再动手编码。

### 4.2 小切片可随时追加（只增不重排）
开发中发现漏项功能（如新增下架/重上、新校验规则），直接在对应大切片目录下顺延新增小切片（如 `S2.4`、`S2.5`），同步更新 `INDEX.md` 和该大切片 `README.md`，**绝不重排后续大切片编号**。

### 4.3 两层轻量测试 + 风险分级审查
- **每个 L2 小切片标明风险级别**：
  - **`Risk: HIGH`**（资金、库存、1e8 概率与毛利、全局锁序、双签、零 PII）：必跑迁移 `up → down → up` 往返 + 3～5 条致命边界单测（含并发/幂等）+ **1 次独立只读 Reviewer 对照 `00-top0-invariants.md` 的 Diff 审计**。
  - **`Risk: NORMAL`**（普通配置/CRUD/UI/Mock 页面）：必跑构建、类型检查与本片主路径验证，免重审查快速过片。
- **范围守卫（Scope Check）**：每片提交前检查 `git diff --stat`，严禁越界修改非本片声明的目录。
- **大切片 / Phase 串联验收**：每个大切片及 Phase 结束跑 1 次 `luckplay-ops/scripts/` 端到端串联脚本，保证主业务闭环持续畅通。

---

## 5. 全局平台协议（Phase 0 固化，全链路与 Web/App 共用）

### 5.1 多国时区与运营零换算
- **存储与计算全 UTC**：MySQL 会话强制 `UTC+0`，所有时间列存 UTC `DATETIME(6)`；临界判断（付款窗、发货截止、锁汇）统一以服务端/DB 时钟为准。
- **运营零换算 + 多国隔离**：Admin 按当前选中站点的 `cnf_sites.iana_timezone`（如 `Asia/Bangkok`）显示与录入时间（运营在泰国站选 `12:00`，后端自动按曼谷时区转 UTC 落库并绑定 `site_code`）；不同国家活动倒计时天然隔离，切换玩家语言绝不改变时区和截止时刻。
- **滚动窗 vs 自然日**：24h 折现计数、30m 付款窗、7 天发货截止按精确 UTC 毫秒窗计算；周签/自然月/日统计宽表按站点 `iana_timezone` + 公历 `GREGORIAN` 切分。

### 5.2 统一下发服务器时间戳（Web/App 防篡改倒计时）
- **全局 HTTP 响应头**：所有响应必带 `X-Server-Time-Ms`（UTC 13 位毫秒整数）。
- **统一 JSON 信封**：`{"code":"OK","message":"","server_time_ms":1797839088123,"request_id":"...","data":{...}}`。
- **客户端校时**：Web/App 拦截器结合单调时钟 `performance.now()` 记录 `(anchorServerMs, anchorPerfMs)`，所有倒计时统一按 `serverNowMs()` 计算，彻底免疫修改手机本地系统时间。

### 5.3 三层传输签名与防重放规范（Web 与未来原生 App 100% 复用）
1. **内部 S2S（`core-server` ↔ `external-hub`）及第三方回调**：强制 `X-Key-Id` + `X-Timestamp-Ms`（`±300s`）+ `X-Nonce` + `X-Signature`（`HMAC-SHA256(secret, METHOD\nPATH\nTS\nNONCE\nSHA256(raw_body))`）；生产叠加 WireGuard + mTLS。
2. **Admin 高危动作（`:9443`）**：WireGuard + mTLS + 业务目标摘要签名 `CoSignTarget` / `target_digest`。
3. **Web / 原生 App 客户端写请求（`POST / PUT / PATCH / DELETE`）**：
   - 禁止在前端/App 中硬编码静态全局 `AppSecret`；登录成功随会话下发每会话独立的 **`session_sign_key`**（256-bit 随机密钥，随登出/过期销毁）。
   - 所有写请求统一携带：`X-Timestamp-Ms`（取自 `serverNowMs()`，服务端强校验 `±60s` 窗）、`X-Nonce`（UUID，Redis 60s 去重防重放）、`X-Device-Id`（UUID）、`X-Signature`（`HMAC-SHA256(session_sign_key, METHOD\nPATH\nTS\nNONCE\nSHA256(raw_body))`）。
   - 高危交易（抽包/折现/发货）叠加服务端私密签发的不可伪造 `quote_digest` / `expected_pool_version`。

### 5.4 有状态高熵 Opaque Session Token（取代纯无状态 JWT）
- **令牌形态**：256-bit CSPRNG 不透明随机串，服务端数据库与 Redis **仅存 `SHA-256(token)` 哈希**（不泄露载荷、库泄露不可伪造）。
- **双端承载（参考 Luka）**：
  - **Web 端**：通过 `__Host-luckplay_session` Cookie 下发（`HttpOnly + Secure + Path=/ + SameSite=Strict` + 服务端校验 `Origin` 白名单），彻底免疫 XSS 窃取 Token。
  - **原生 App 端**：通过 `Authorization: Bearer <token>` 请求头承载（存 Keychain / Keystore），共用同一认证中间件。
- **过期与强吊销策略**：
  - **玩家端（`bd_user_sessions`）**：无操作 **7 天滑动过期**（活跃请求最多每 1 小时写库续期一次）+ **30 天绝对寿命上限**；登出、换邮、风控冻结账号（`is_frozen = 1`）**秒级吊销全部关联会话**。
  - **Admin 管理端（`sys_operator_sessions`）**：无操作 **3 小时滑动过期** + **12 小时绝对寿命上限**；禁用账号或登出秒级失效。

### 5.5 数据库访问选型与声明式鉴权框架（Go 等价 Shiro 规范）
1. **数据库访问层（禁重型 ORM）**：
   - `luckplay-core-server` 统一采用 **Go 标准库 `database/sql` + `go-sql-driver/mysql`**（可按需搭配轻量 `sqlx` 减少 Scan 样板，或 `sqlc` 编译期生成强类型代码）；**不引入 `GORM` 等重型反射 ORM**。
   - 原因：零反射性能最高、100% 手控精确 SQL 与 `SELECT ... FOR UPDATE` 全局锁序（T0-1）、杜绝隐式 N+1/多表 JOIN、原生贴合 `is_delete = 0` 逻辑删除规范、100% 参数化防注入。
2. **默认拒绝（Deny-by-Default）路由注册器（等价 Shiro `FilterChain`）**：
   - 严禁业务模块裸调 `mux.HandleFunc`；统一通过平台注册器显式声明访问级别：
     - 玩家公共口（`:9999`）：`RegisterPublicRoute(method, path, AuthLevel /* ANON | AUTH_PLAYER */, handler)`
     - 内网管理口（`:9443`）：`RegisterAdminRoute(method, path, RequiredPerm /* 如 "site:policy:write" */, handler)`
   - 缺省鉴权声明、路由冲突、或将 `/admin/*` 注册到 `:9999` 时，**服务启动期直接报错退出**，彻底杜绝遗漏鉴权导致接口裸奔。
3. **显式中间件责任链（不引重型 `Casbin`）**：
   - 公共口 `:9999` 顺序：`Recovery → RequestID → ServerTimeEnvelope(X-Server-Time-Ms) → Origin/CORS白名单 → RiskIPHash → Redis限流 → Auth(Cookie/Bearer + 冻结拦截) → 写请求HMAC验签(±60s + Nonce) → Handler`。
   - 管理口 `:9443` 顺序：`Recovery → RequestID → ServerTimeEnvelope → AdminAuth(3h/12h Opaque Token) → RBAC权限码校验(Redis缓存+改权秒删) → SiteCode隔离校验 → AuditLog → Handler`。

### 5.6 端口隔离规范（弃用常见默认 `8080`/`8081`/`8082`，全部支持环境变量覆写）
| 服务与监听面 | 环境变量 | 默认端口 | 隔离说明 |
|---|---|---|---|
| `luckplay-core-server` 公共 API 监听 | `CORE_PUBLIC_ADDR` | **`:9999`** | 仅经 Zone 1 Nginx 反代暴露，严禁注册任何 `/admin/*` 路由 |
| `luckplay-core-server` 内网 Admin 监听 | `CORE_ADMIN_ADDR` | **`:9443`** | 仅限 Zone 5 内网/mTLS 访问，严禁公网暴露 |
| `luckplay-external-hub` 对外 Webhook / Mock 监听 | `HUB_PUBLIC_ADDR` | **`:18711`** | 仅挂载 `/healthz`、公网 Webhook（生产经 Nginx `:443` 反代到本机）与 `DEV_MOCK=true` 的 `/mock/*` 控制台；**绝不挂载 `/internal/v1/*`** |
| `luckplay-external-hub` 内部 S2S 监听 | `HUB_INTERNAL_ADDR` | **`:18712`** | 独占 `/internal/v1/*`（全量强制 S2S `HMAC-SHA256` ±300s + Nonce 验签），生产防火墙仅放行 Zone 2 IP |
| `luckplay-external-hub` 盲发物流监听 | `HUB_LOGISTICS_ADDR` | **`:8444`** | Zone 4 盲发核销端点（生产独立拆出至仓配节点） |

### 5.7 Phase 1 全接口准入级别速查矩阵
| 准入标签 | 覆盖接口清单（Phase 1） |
|---|---|
| **`ANON`**（匿名可访，仅限流与站点注入） | `GET /healthz`、`GET /api/v1/public/site-bootstrap`、`GET /api/v1/public/media/{id}`、`POST /api/v1/auth/otp/request`、`POST /api/v1/auth/otp/verify`、`GET /api/v1/packs`、`GET /api/v1/packs/{pack_id}`、`GET /api/v1/public/lobby/highlights`、`GET /api/v1/public/cms/{banners,faqs}` |
| **`AUTH_PLAYER`**（需玩家登录；写请求自动叠加 `session_sign_key` HMAC + Nonce） | `GET /api/v1/auth/me`、`POST /api/v1/auth/logout{,-all}`、`GET /api/v1/wallet/{summary,topups}`、`POST /api/v1/cashier/topups`、`POST /api/v1/packs/{pack_id}/draw`、`GET /api/v1/draws/{draw_id}/fairness`、`GET /api/v1/vault/items`、`POST /api/v1/vault/sell-back`、`GET /api/v1/orders/{tab}`、`/api/v1/account/{payout-accounts,addresses}`、`POST /api/v1/cashout/{quote,orders}`、`POST /api/v1/shipping/{quote,parcels}`、`POST /api/v1/orders/shipping/{parcel_id}/shortage-choice` |
| **`AUTH_ADMIN + PERM(code)`**（仅 `:9443`；仅 `POST /api/v1/admin/auth/login` 与 `GET /admin/healthz` 除外） | 全部 `/api/v1/admin/*` 接口均强制绑定具体权限码与 `site_code` 归属（如 `site:config:write`、`fx:rate:write`、`catalog:sku:write`、`warehouse:intake:write`、`pack:publish`、`cashout:approve`、`fulfillment:dispatch`） |
| **`INTERNAL_S2S`**（S2S `HMAC-SHA256` ±300s） | `core-server` ↔ `external-hub` 全部 `/internal/v1/{otp,captcha,payin,payout,logistics}/*` 内部接口 |

### 5.8 双端共享静态渲染工具包（`@luckplay/render-kit`，零库表同步）
- **定位**：位于 `luckplay-ops/shared/render-kit/`，由 `luckplay-web` 与 `luckplay-admin` 通过本地包依赖共同引入（等价 Java 多模块公共依赖包），彻底避免 Web 与 Admin 各自维护一套渲染逻辑导致展示漂移。
- **内部数据类型严格隔离**：
  - `slab/`（`S2.0a`）：6 家评级机构 12 套透明实拍底壳 WebP + 动态 SVG 脱敏标牌（假二维码/假条码 + `REDACTED`，绝不展示真实证书号）+ 三级联动规则 + `AUTO_SLAB` / `DIRECT_PHOTO` 切换；
  - `pack/`（`S2.0b`）：静态写死内置模板清单（100 套 3D 典藏 + 100 款程序化底纹）与 0~3 张前景卡合成器，**不建数据库模板表**，杜绝代码与 DB 双份同步债；支持 `template_code = 'CUSTOM_MEDIA'` 复用 `cover_media_id` 兜底运营临时上传图；
  - `containers/`（`S2.0b`）：按 `unbox_container_type` 隔离不同 3D/WebGL 开箱容器，Phase 1 实现 `FOIL_POUCH`（铝箔撕包），未来扩展随机箱（`MYSTERY_BOX`）、宝箱（`TREASURE_CRATE`）等仅需在工具包新增独立子模块注册。
- **稳定性与性能红线**：
  - 已下线模板仅标 `deprecated: true`（在 Admin 选择器隐藏但保留历史渲染映射），未知编号自动降级安全默认封面/中性灰标，历史卡包与记录永不白屏；
  - Admin 模板选择列表走前端内存分页 + 普通 `<img>` 缩略图懒加载，右侧仅 1 个轻量 2D 合成预览，点击「预览 3D 开包」弹窗才按需挂载单实例 WebGL 并在关闭时调用 `loseContext()` 释放显存。

### 5.9 极简单库与同区多实例高可用纪律（如泰国双部署防单点）
- **定位**：前期严守**单 MySQL 主库 + 单 Redis + 单套二进制**，不做过度分布式拆分；仅通过以下 4 条零额外中间件的轻量纪律，确保 `luckplay-core-server` 与 `luckplay-external-hub` 可随时在泰国同区双活部署（防单机故障 + 负载均衡），未来若多洲大流量再按 `site_code` 单元化演进：
  1. **API 纯无状态**：写请求 Nonce 去重（`signing.NonceStore`）、OTP 验证码、4 维发码频控与 RBAC 权限缓存**生产一律走 Redis**（`MemoryNonceStore` 仅限单测），严禁在 Go 进程内存存放跨请求状态；时间生死线裁决统一以 MySQL `UTC_TIMESTAMP(6)` 为准。
  2. **单二进制角色开关 + MySQL 防重跑（参考 Luka `gacha-worker` 咨询锁）**：`core-server` 支持 `--role=all|api|worker`（默认 `all` 本地单进程全跑）；多实例同时运行时，行级扫描任务（如 `S6.1` 事件重试、超时关单）统一走 **MySQL `FOR UPDATE SKIP LOCKED`**，全站周期任务统一走 **MySQL `GET_LOCK('luckplay:job:<name>', 0)`** 抢锁互斥，主节点宕机连接断开自动放锁、备节点自动接管。
  3. **队列消费防重复**：Zone 2 订阅 Zone 3 NATS JetStream 回调统一使用 **Durable Queue Group**（同组多实例竞争消费，单条消息仅派发 1 个实例），叠加业务库唯一幂等键（如 `(provider_code, provider_tx_id)`）双重兜底。
  4. **Cloudflare → Zone 1 真实 IP 透传**：切入 Cloudflare 后，Zone 1 Edge Nginx 须配置 `set_real_ip_from <CF IP段>` 与 `real_ip_header CF-Connecting-IP`，确保 njs 对玩家真实 IP 做双窗口 HMAC-SHA256，防止全站撞同一 CF 节点 IP 误触限流（且 Zone 2 仍保持零明文 IP 红线）。

### 5.10 Zone 2 → Zone 3 单向调用安全边界与防穿透铁律
1. **单向可达 + 端口/IP 白名单**：仅允许 Zone 2（`luckplay-core-server`）经内网/WireGuard + mTLS + S2S `HMAC-SHA256`（`±300s` + `Nonce`）主动调用 Zone 3（`luckplay-external-hub`）的 `/internal/v1/*`；**严禁 Zone 3 配置或主动反向请求 Zone 2 任何接口**（所有外部异步回调一律写入 NATS JetStream，由 Zone 2 主动 `Pull`）。Zone 3 生产部署须隔离公网 Webhook 端口与仅对 Zone 2 IP 放行的内部端口。
2. **禁止玩家轮询穿透第三方**：
   - Web 端查询支付/充值/运费状态 **100% 只读 Zone 2 本地 MySQL**，绝不每次刷新同步穿透 `Zone 2 → Zone 3 → 第三方`；
   - 回调丢失或延迟由 **Zone 2 后台定时补查 Worker** 低频限流向 Zone 3 查单回写本地库（若提供玩家手动核实按钮，须加单笔订单 `>= 30s` 冷却锁）；
   - 仅低频受控场景允许同步调用 Zone 3：申请 OTP / 人机校验（已有冷却与 4 维限流）、创建支付单获取收银台链接、以及 Admin `:9443` 验权后触发异常单 `UNKNOWN` 原单查证（`Reconcile`）；代付派发由审批后后台 Worker 异步发起。
3. **三段式防持锁调外部 HTTP（防 DB 锁雪崩）**：**严禁在 MySQL `FOR UPDATE` 事务持锁期间向 Zone 3 发起任何 HTTP 调用**；一律拆为「短事务 1 落单置状态并释放锁 → 带 `5~8s` 超时调 Zone 3 → 短事务 2 按结果幂等推进状态」。
4. **半可信域交叉复核**：Zone 2 接收 Zone 3 查单响应或 NATS 回调消息时，必须强制核对 `attempt_id`、`currency`、`amount_minor` 与本地冻结记录完全一致才允许入账，防止 Zone 3 被控后伪造金额回执。
5. **Zone 2 / Zone 3 存储与缓存物理隔离**：Zone 3 严禁持有 Zone 2 MySQL 或 Zone 2 Redis 任何凭据与网络可达性；Zone 3 自身防重/限流/缓冲所需的 Redis 通过独立环境变量 `HUB_REDIS_ADDR` / `HUB_REDIS_PASSWORD` / `HUB_REDIS_DB` 接入独立实例（本地单机开发暂以 `REDIS_DB=0` 与 `HUB_REDIS_DB=1` 分库隔离，生产部署须物理拆分为各自独立 Redis 实例）。

### 5.11 公开媒体对象存储模块、Amazon S3 演进与 `tmp/` → `perm/` 孤儿图治理
1. **统一 `ObjectStore` 接口（不自建 MinIO，本地文件与生产 S3 共用接口）**：
   - 平台层 `luckplay-core-server/internal/platform/mediastore` 抽象统一 `ObjectStore` 接口（`Put / Move / Open / Delete`）。
   - **本地开发**（Windows/Linux 原生）：`MEDIA_STORAGE_DRIVER=local` 走 `LocalFSStore` 写入本机 `MEDIA_STORAGE_DIR`，零额外中间件；
   - **生产部署**：确定使用 Amazon S3 私有桶。使用 Cloudflare 代理媒体子域名并缓存已发布图片，未命中时签名回源。Zone 3 驱动及发布流程待实现，见 [部署规划](05-aws-capacity.md)。
   - **契合 5-Zone 气隙边界**：生产上线后 Zone 2 依然不直连公网，S3 读写走 Zone 3（`luckplay-external-hub`）单向 S2S 媒体代理，并在 Phase 3 `S8.2` 顺势串联 `libvips` 内存去 EXIF 与评级证号遮蔽。
2. **单列相对路径 0 JOIN 读路径（业务表不冗余 `*_media_id`，严禁存带域名 URL）**：
   - **`bd_public_media` 通用媒体管理表**：统一承接图片（PNG/JPEG/WebP/GIF/AVIF）、图标/矢量（ICO/SVG，自动拦截脚本防 XSS）、视频（MP4/WebM）与文档上传；每次上传落 1 条记录（`UNIQUE(storage_key)`、`media_type`、`biz_tag`、`mime_type`、`byte_size`、`sha256`、`meta_json`、`is_manual_priority`、`status`、`expires_at`，不存二进制 BLOB）。
   - **业务表仅存 1 列相对路径（无 `*_media_id` 冗余，0 额外查表）**：`cnf_catalog_ips.default_back_image_url`、`bd_skus.front_image_url` / `back_image_url` 及后续卡包封面、轮播图等字段均只存相对路径 `perm/{site}/{yyyy}/{mm}/{id}.{ext}`（绝不含域名或 `http://`）。表单提交时后端拿前端传入的相对路径走 `uq_bd_media_key` 精确校验归属站点与状态并转正（杜绝路径穿越与跨站盗用）；查商品列表/奖池/藏品时 **100% 单表直出、0 JOIN、0 额外查媒体表**。
   - **后端统一拼域名输出**：返回 JSON 时后端按 `PUBLIC_MEDIA_BASE_URL` 统一拼完整可用 URL（本地开发留空拼 `/api/v1/public/media/<rel_key>`；生产 S3 拼 `https://media.<domain>/<rel_key>`），前端拿到 `front_image_url` 直接渲染。
3. **`tmp/` → `perm/` 两阶段转正与差异化清理（防媒体表膨胀）**：
   - **上传阶段（`PENDING`）**：后台选图/视频即上传（按 `media_type` 校验魔数、安全规则与大小上限：图片 `<=10MB`、图标/SVG `<=2MB`、视频 `<=50MB`），文件落 `tmp/{site}/{yyyy}/{mm}/{id}.{ext}`，`bd_public_media.status = 'PENDING'`、`expires_at = UTC_TIMESTAMP(6) + 24h`。
   - **访问严格隔离**：Admin 内网预览（`:9443 GET /api/v1/admin/media/{id}`）放行 `PENDING + ACTIVE`；玩家公网读（`:9999 GET /api/v1/public/media/{key...}`）及生产 S3 公开读**仅放行 `perm/` 下的 `ACTIVE`**，未提交草稿绝不外泄；SVG 响应头强加 `Content-Security-Policy: sandbox` 与 `X-Content-Type-Options: nosniff`。
   - **表单提交转正（`ACTIVE`）**：校验站点归属。本地沿用 `os.Rename`。S3 与 MySQL 无跨服务原子事务，按 [发布流程](05-aws-capacity.md) 在数据库事务内更新媒体状态、最终相对路径和业务引用，提交后由 Zone 3 幂等发布并清理临时对象。
   - **两类差异化清理策略**：
     - **超时未提交的 `PENDING` 临时孤儿图**（从未被任何业务引用）：后台定时清理任务（每小时 `LIMIT 500` + MySQL `GET_LOCK` 防多实例重跑）删除 `tmp/` 物理文件（幂等兼容 S3 桶 `tmp/` **1 天自动过期 Lifecycle Rule**）后，**直接物理 `DELETE` 掉该条无效草稿记录**，确保 `bd_public_media` 体积始终与真实有效商品数成正比、绝不因草稿膨胀；
     - **已转正的 `ACTIVE` 正式图**：**永不物理删除**（商品换图或下架最多标 `DISABLED`），保障历史藏品快照与中奖记录永不裂图。

## 跨域统一到期任务（S10.2）

业务有明确的截止时间且到点需写库时，统一使用 [S10.2](workflow/phase-3-integrations-and-hardening/S10-admin-regular-iterations/S10.2-scheduled-tasks-and-expiry.md) 的 sys_scheduled_tasks。当前包括充值关单、包裹运费查证、藏品发货资格到期和通用双签审批到期。完整业务与 task_type 清单见 S10.2 §1，扩展时同步更新该清单及数据库中文备注。后续限时 Pack、限时返佣和拍卖等新增域注册 Kind、Handler 与存量查漏条件，不另开每秒扫描业务表的定时器。纯时间窗展示、凭证有效性继续在读写时校验。周期报表、媒体 GC 和 Outbox 保持各自职责。

1. 业务表保存权威 UTC 截止时间。持有业务锁并校验版本后，将创建、改期或取消写入同一事务。已发布对象改期也走此路径。截止点按 now >= deadline 判断，前端根据校准时间即时禁用支付，后端独立校验。改扫描频率不延长有效期。
2. Worker 在 all / worker 角色运行。各实例必须使用不同的 SNOWFLAKE_NODE_ID。使用 MySQL 8 索引、短事务及 SKIP LOCKED 领取任务，每实例 4 个执行槽，空闲轮询默认 1 秒。查单等外部请求在事务外进行。入账或回库先遵循 T0-1 加业务锁，复查原单、归属、状态和截止时间，再由 Finish 校验任务版本及租约。失败回滚全部业务写入。消费者按至少一次投递设计。
3. 启动时及每 15 分钟分批补缺，过期租约 60 秒后回收。单次执行超时 25 秒，失败按 10、60、300 秒退避。耗尽后保留死信并在调度中心降级，每 30 秒检查缺失告警。处理死信先核对渠道、订单、库存及账本，禁止按超时猜测支付结果。后续延迟消息或时间轮可作为唤醒方式，保留 MySQL 作为持久化与补偿依据。

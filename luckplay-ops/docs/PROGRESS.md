# Luckplay 开发进度与断点交接日志（`PROGRESS.md`）

> **每次新开会话第一步先读本文件 + [INDEX.md](INDEX.md) 顶部面板**，3 秒接回上次进度，彻底不怕忘做到哪。
> 每次结束工作（无论小切片完成还是改到一半中断），Agent 必须更新本页「当前断点」并追加 1 条精简流水。

---

## 一、当前断点（Live Checkpoint）

- **当前主线位置**：`Phase 1 进行中（S1 大切片 5/5 全部完成，总进度 7/33，下一片待启动：S2.0a）`
- **进行中的局部需求变更**：`无`
- **上次停下的位置**：已完成 `S1.5`（`luckplay-admin` Luka Shadcn Light 风格侧边栏壳与「站点与公共配置」4 子页联调验收，S1 全闭环）
- **下次开场直接做什么**：提交并推送 `S1.5` 与文档变更后，启动 [S2.0a 双端共享渲染包底座与评级卡外壳域](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.0a-shared-render-kit-slab.md)（`Risk: NORMAL`）开工对齐简报

---

## 二、执行与变更流水（倒序，最新在最上面）

| 日期 | 切片 / 变更 | 状态 | 本次完成内容与验证结果 | 下一步 / 遗留断点 |
|---|---|---|---|---|
| 2026-12-22 | `S1.5` Admin Luka 风格侧边栏壳与公共配置菜单升级 | ✅ 已完成 | 按 `luka-demo-ui/shared/prototype/styles/luka-admin.css` 落地 `luckplay-admin` Luka Shadcn Light 管理台：复制 Brand Kit SVG 图标、搭建 `232px` 可折叠分组侧边栏 + `58px` 单行顶栏（授权站点选择器/状态胶囊/UTC 时钟/3 语切换）+ 底部操作员/退出区；新增「站点与公共配置」一级菜单组并实连 `:9443` 4 个子页（多国站点配置、业务策略版本、双边汇率与双签、资金储备注资），同时按 Luka 5 组结构预留 `S2~S7` 业务菜单槽位并按操作员 RBAC 权限过滤写操作；升级 Luka 登录卡片页并消除历史表窄列横向裁切；`npm run typecheck && npm run build` 与本地 `http://localhost:5174` 真连 `:9443` 浏览器走查（0 console/500 错误）全绿 | **S1 大切片 5/5 全部收官**；待用户确认提交后进入 `S2.0a` 开工对齐 |
| 2026-12-22 | `S1.4` Web 消费端壳、4 语切换与登录/充值联调 | ✅ 已完成 | 同步补充 `GET /api/v1/public/site-bootstrap` 的只读 `topup_channels` 字段至 `S1.1`/`S1.4` 文档与 `siteconfig` 模块；复制 Brand Kit V2 图标与登录视觉资产至 `luckplay-web/public/assets/`；落地 Style B 双主题（Dark/Light/Auto）、顶栏导航壳（Packs/Vault/Rewards/Top Up）、4 语静态词典（`en/th/zh-Hans/zh-Hant` 96 键 100% 齐平，按站点配置排序且切语不改币种）、分屏 Mock 邮箱 OTP 登录弹窗（含 `getCaptchaToken()` 槽位、60s 服务端倒计时、WebCrypto `session_sign_key` 自动 HMAC 写签名与切号零残留清理）及两步收银台（未配即关深链拦截、15m 锁汇倒计时、Mock Cashier 跳转与游标充值记录）；`luckplay-web` `npm run typecheck && npm run build`（933ms）与 `core-server` 18/18 包测试全绿 | **S1 大切片全部完成**；可提交 `S1.3+S1.4` 并启动 `S2.0a` 开工对齐 |
| 2026-12-22 | `S1.3` 三桶钱包、水位线与 Mock 充值入账 | ✅ 已完成 | 本机安装原生 `nats-server v2.10.24`；落盘 `0003_s1_3_wallet_topup.{up,down}.sql`（10 张资金/偿付/托管/Outbox 表 + `treasury:reserve:write` 权限种子，全雪花/复合主键+`utf8mb4_0900_ai_ci`+`§1.5`/`§1.6` 规范）并通过本机 MySQL 8 `luckplay_local` `up→down→up`（0.78s）；落地 `external-hub/internal/payment/`（`:18712` S2S 下单、`:18711` Mock 收银台 5 场景模拟与 NATS JetStream 发布器）及 `core-server/internal/modules/cashier/`（严格 T0-1 锁序、零浮点 `*big.Int` 锁汇、§5.10 三段式无锁下单与交叉复核、NATS Durable Pull 消费者、Admin 注资与审计日志）；独立只读 Top-0 Reviewer 审计发现 8 项边界（2 P0 + 4 P1 + 2 P2）并全部修复补测复核 `PASS`；18/18 `core-server` + 5/5 `external-hub` 包、MySQL 18 并发与 6 用户新站零死锁压测及真实 `nats-server -js` Pull 测试全绿 | 启动 `S1.4`（Web 消费端壳、4 语切换与登录/充值联调）开工前方案对齐 |
| 2026-12-22 | `S1.2` 玩家 Mock OTP 注册登录与双端会话 | ✅ 已完成 | 同步固化 Zone 3 冷门三端口（`:18711` 对外/Mock、`:18712` 内部 S2S、`:8444` 盲发）至架构文档、S1.2/S1.3/S4.3 切片、`.env.example` 与 `probe-local.ps1`；落盘 `0002_s1_2_users_auth.{up,down}.sql`（4 表全雪花 `id`+`§1.5` 审计软删+`§1.6` 全中文注释+零明文 PII）并通过本机 MySQL 8 `luckplay_local` `up→down→up`（0.62s）及真实仓储读写测试；落地 `external-hub` `s2s/captcha/otp` 与三端口监听、`core-server` `auth` 模块（6s 硬超时单向 S2S、Fail-Closed 人机校验、4 维防刷限流、5m/5 次防暴破 OTP、AES-256-GCM 会话签名密钥、Web Cookie+`Origin` 白名单+App Bearer 双端鉴权与自动写签名）及 `go-redis/v9` 适配器；17/17 `core-server` + 4/4 `external-hub` 包测试与 5 监听面 13 项实测探活全绿 | 启动 `S1.3`（`Risk: HIGH`）开工前方案与 `0003` DDL 对齐 |
| 2026-12-22 | `S1.1` 后台 RBAC 与多国站点/策略/汇率配置 | ✅ 已完成 | 落盘 `0001_s1_1_sys_and_cnf.{up,down}.sql`（15 表全雪花 `id`+`§1.5` 审计软删+`§1.6` 全中文注释）并在本机 MySQL 8 `luckplay_local` 通过 `up→down→up` 往返验收（0.96s，UTC+0 校验通过）；落地 `idgen`、`httpx` 默认拒绝路由器（`:9999`/`:9443`）、`adminauth`/`siteconfig`/`fxrates`（纯 `database/sql`）与 `luckplay-admin` 管理台；16/16 Go 包测试、`probe-local.ps1`、`luckplay-admin` 构建及独立 Reviewer 两轮审计复核均 `PASS` | 启动 `S1.2` 开工前方案与 `0002` DDL 对齐 |
| 2026-12-21 | `P0.2` 老内核纯算法移植与多国化 | ✅ 已完成 | 移植并多国化 7 个纯内核包（`outbox`/`riskip`/`killswitch`/`margin`/`ledger`/`solvency`/`supply`），彻底移除 `MYR/IDR/USD` 与 `KL_VAULT` 硬编码；独立只读 Reviewer 审计发现 10 项边界问题并全部修复补测复核 `PASS`；`go vet ./...` 与 `go test -v -count=1 ./...` 12/12 包全绿（注：本机 Windows 无 `gcc`，后续在 Linux 环境或安装 MinGW 后补跑 `-race`） | 进入 Phase 1，启动 `S1.1` 开工前方案与 `0001` DDL 对齐 |
| 2026-12-21 | `P0.1` 仓库骨架与本地 5-Zone 编排 | ✅ 已完成 | 落盘 5-Zone Compose/Zone 1 Nginx 模板（`clean_risk_headers` + njs/Windows 本地配置）、`core-server` 双监听 `:8080`/`:9443` + `httpx`/`tz`/`signing`/`db` 平台库、`external-hub` `:8081`/`:8444` + S2S 签名器、`web`/`admin` Vite React TS 骨架；`go test -v ./...`、`probe-local.ps1` 与双端 `npm run build` 全绿 | 启动 `P0.2` 开工前方案对齐（`Risk: HIGH`） |
| 2026-12-21 | 初始化骨架与文档 | ✅ 已完成 | 创建 5 个仓库、Top-0 红线、5-Zone/时区/签名/会话协议、DB 蓝图、4 Phase 29 个原子小切片（0 断链） | 启动 `P0.1` 开工前方案对齐 |

# Luckplay 工作区总指引（`AGENTS.md`）

本工作区包含 5 个业务/运维模块（`luckplay-ops`、`luckplay-core-server`、`luckplay-external-hub`、`luckplay-web`、`luckplay-admin`）及仓库内唯一 UI 原型目录 `demo-ui/`（已拆分为 `demo-ui/web/index.html` 与 `demo-ui/admin/index.html` 两张独立 HTML，严禁在 C 端出现后台切换入口；**后续所有页面与交互调整一律以仓库内 `demo-ui/` 为唯一基准并同步更新业务代码，仓库外历史目录 `luka-demo-ui/` 已废弃不再使用**）。

## AWS 采购与变更审批

日常使用只读身份。新建云产品、产生额外费用、手动升配、提高自动伸缩上限、开放网络入口或修改授权前，按 [审批流程](terraform/access/README.md) 列出环境、资源规格、月费增量、风险和回退办法，取得负责人对本次范围的明确同意。安装权限栈、登录、历史审批均不代表本次采购授权。已批准区间内的 AWS 自动伸缩按既定策略运行。不得自行开锁或代替负责人审批。

## 一、开场自动唤醒协议（当用户说「我要开发 luckplay」/「继续开发」时）
收到用户开启开发指令后，**第一步自动读取以下文件**（无需用户手动指定）：
1. `luckplay-ops/docs/PROGRESS.md`（当前进度断点与上次停下位置）
2. `luckplay-ops/docs/INDEX.md`（各 Phase 完成度与下一片路径）
3. 当前待进行（或上次中断）的 L2 小切片文档
4. 关联红线：`luckplay-ops/docs/00-top0-invariants.md`

随后**禁止直接闷头写代码**，先向用户输出结构化「开工对齐简报」：
1. **当前进度**：已完成统计、上次停下的断点、当前所处 **Phase**
2. **本次目标**：要进行的 **大分片** 与 **小分片**（含 `Risk: HIGH | NORMAL` 级别）
3. **本片功能清单**：做什么、不做什么、关键接口与改动目录（Scope）
4. **表结构与 DDL 草案**：若本片涉及建表/改表，列出每张表的用途、表间关系简短解释与可直接执行的 MySQL 8 DDL 草案（无建表则标明「本片无新增表」）
5. **询问确认**：等待用户确认或微调后再落盘 DDL SQL 与编写业务代码。

## 二、开发与收尾铁律（详见 `luckplay-ops/AGENTS.md`）
- **DDL 双交付、雪花主键、单列媒体路径与中文注释铁律**：凡涉及建表的小切片，同步在小切片文档第 2 节补全表结构/关系解释，并在 `luckplay-core-server/migrations/000X_*.{up,down}.sql` 落盘可执行 DDL；严格遵守 `02-schema-and-i18n-blueprint.md` §1.4~§1.6 与 §4：① 单列主键统一为雪花 `id BIGINT UNSIGNED NOT NULL PRIMARY KEY`（对外编号紧跟其下，HTTP DTO 必用强类型 `idgen.ID` 强制 JSON 字符串化防 JS 丢精度）；② 必带 `is_delete`（`0` 正常 / `1` 删除）、`create_by`、`update_by`、`created_at`、`updated_at`；③ **每张表与每个字段必须带完整中文 `COMMENT`**；④ **全库所有公开媒体字段一律只存单列相对路径 `*_url`（如 `front_image_url`、`cover_image_url`，存 `perm/...` 不含域名、0 JOIN 直出、严禁建冗余 `*_media_id`）**，统一由 `bd_public_media(storage_key)` 做上传转正与孤儿清理。
- **小切片只增不重排**：补漏功能直接在对应大切片目录下顺延追加（如 `S2.5`），不改后续编号。
- **Mango-Lite 分级验收**：`Risk: HIGH` 必须跑迁移往返 + 核心单测 + 1 次独立只读 Reviewer 对照 `00-top0-invariants.md` 审计 Diff。
- **前后端轻量边界单测铁律**：每个切片开发完毕后，除 Go 服务端关键边界单测（`go test ./...`）外，凡改动前端（`luckplay-admin`、`luckplay-web`、`luckplay-ops/shared/render-kit`）的关键参数换算、表单校验、合并去重、权限门禁、时区时钟或词典逻辑时，必须同步在对应 `tests/*.test.ts` 补充轻量边界单测，并执行 `npm test`、`npm run typecheck`、`npm run build` 全绿验收。
- **Git 中文提交备注铁律**：所有 `git commit` 提交备注必须使用**简体中文**，清晰列出切片范围、核心改动与验收结果。
- **收尾强制 3 处同步打标**：完成或中途暂停时，必须同步更新「小切片 `Status`」「`luckplay-ops/docs/INDEX.md` 状态与计数」「`luckplay-ops/docs/PROGRESS.md` 当前断点与流水」。

## 三、数据库环境隔离铁律（local / dev / prod）
- 本机只读查询优先使用项目 MCP `luckplay_mysql`（`tables`、`columns`、`lookup`）。若从父目录打开或项目未加载 MCP，在 `luckplay/` 下用 PowerShell 直接调用同一入口。例如 `& .\.codex\mysql-local.ps1 lookup '{"table":"br_vault_items","columns":["item_no","status","source_draw_id"],"where":{"item_no":"VLT示例编号"}}'`。连接限定为 `127.0.0.1:3306/luckplay_local`，需在原 Windows 用户上下文中运行。配置和加密凭据仅存本机，若脚本不存在请勿假设其他机器也有此配置。
- **当前阶段仅允许操作 `local` 本地数据库**（如本地 MySQL 或 Docker Compose MySQL）；
- 严禁未经负责人显式授权连接或写入 `dev`；**严禁 Agent 直接对 `prod` 生产库执行任何写/删/DDL 操作**。

## S10.2 全局到期任务规范

需在指定时间持久化变更状态或释放资源的业务，统一复用 sys_scheduled_tasks 与 internal/platform/deadline。仅此表用状态机替代 is_delete，保留雪花主键和四个审计字段。新增业务遵循 01 架构、02 表规范及 S10.2 切片中的事务、改期、补偿与幂等约定。

每次新增或变更到期动作，必须在同一变更中更新 S10.2 §1 业务清单（domain_code、task_type、业务主键、权威截止字段、适用状态、到期副作用和取消条件），同步 §2 DDL、数据库字段中文 COMMENT、调度页三语说明及 Admin 原型。使用新增的可回滚迁移，保留历史迁移。同步注册 Kind、Handler、存量查漏条件，验证同事务排程与取消、截止边界、重复执行和旧租约回滚。

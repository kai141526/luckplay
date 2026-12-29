# Luckplay 新项目协作铁律（`AGENTS.md`）

本仓库属于 Luckplay 5 仓库体系（`luckplay-ops`、`luckplay-core-server`、`luckplay-external-hub`、`luckplay-web`、`luckplay-admin`）。任何 Agent 或开发者开工前必须遵守以下规则：

## 1. 开场自动唤醒协议（每次新开会话必执行）
当用户说「我要开发 luckplay」/「继续开发」时，先自动读取：
1. [docs/PROGRESS.md](docs/PROGRESS.md) + [docs/INDEX.md](docs/INDEX.md) 顶部进度面板
2. 当前待启动或上次中断的 L2 小切片文档
3. [docs/00-top0-invariants.md](docs/00-top0-invariants.md)（全局红线）、[docs/01-architecture-and-repos.md](docs/01-architecture-and-repos.md)、[docs/02-schema-and-i18n-blueprint.md](docs/02-schema-and-i18n-blueprint.md)

并主动按固定格式向用户汇报：**① 当前进度与所处 Phase → ② 本次要开发的大分片与小分片（含 Risk 级别）→ ③ 本片功能清单与 Scope → ④ 涉及表关系简短解释与 DDL 草案**，确认后再动手编码。

## 1.5 数据库环境隔离铁律（local / dev / prod）
- 当前阶段 **仅允许操作 `local` 本地数据库**；操作前必须确认目标连接明确为 `local`（本地或本地 Docker MySQL）。
- 未经负责人显式授权禁止触碰 `dev`；**严禁 Agent 直接对 `prod` 执行写/删/DDL 操作**。

## 2. 开工前 30 秒对齐铁律（Plan-Before-Code）
在为任何小切片编写业务代码前，**禁止直接闷头写代码**，必须先用 1 屏精简摘要向负责人确认：
1. 本次要新建/修改的数据表完整字段、索引、表间关系说明与迁移编号；
2. 接口路径、核心入参/出参与状态流转；
3. 本次计划改动的文件目录范围（Scope）；
4. 关键异常与测试边界。
负责人确认无误后：凡涉及建表的小切片，**必须同步在小切片文档第 2 节补全表结构/关系解释，并在 `luckplay-core-server/migrations/` 落盘可直接执行的标准 MySQL 8 `.up.sql` / `.down.sql` DDL 文件**（严格遵循 `02-schema-and-i18n-blueprint.md` §1.4~§1.6 与 §4：雪花 `id` 主键、关键表统一带 `is_delete` [0正常/1删除]/`create_by`/`update_by`/`created_at`/`updated_at`、全表全字段中文 `COMMENT`、**所有公开媒体字段一律只存单列相对路径 `*_url` 且严禁建冗余 `*_media_id`**、禁存明文 PII），再执行业务编码。

## 3. 小切片只增不重排
发现遗漏功能时，直接在对应大切片目录下顺延追加小切片（如 `S2.4-xxx.md`），并同步更新 `docs/INDEX.md` 与该大切片 `README.md`；**严禁重排其他大切片编号**。

## 4. Mango-Lite 风险分级验收
- **`Risk: HIGH`**（资金/库存/1e8 概率/毛利/锁序/双签/零 PII）：必须通过迁移往返测试 + 核心边界单测 + **1 次独立只读 Reviewer 对照 `00-top0-invariants.md` 的 Diff 审计**。
- **`Risk: NORMAL`**（普通 CRUD/UI/Mock 模拟器）：通过构建、类型检查与本片主路径验证即可。
- 禁止越界修改本小切片声明范围之外的目录。
- **收尾强制打标与记断点**：每完成一个小切片，或修改某个需求中途暂停，**必须同步更新 3 处**：
  1. 本小切片文档顶部的 `Status`（改为 `✅ 已完成` 或 `🔵 开发中` / `🟠 变更返工中`）；
  2. `docs/INDEX.md` 的状态列与顶部「当前进度断点」计数；
  3. `docs/PROGRESS.md` 的「当前断点」和倒序流水表（写清“本次做完什么 + 下次直接从哪一步继续”）。

## 5. 参考代码隔离铁律
老仓 `sea-packdraw` 的内核纯算法经审查可精选移植改造；严禁直接导入或运行时调用任何外部参考代码（Luka / CardYES）。

## S10.2 全局到期任务规范

需在指定时间持久化变更状态或释放资源的业务，统一复用 sys_scheduled_tasks 与 internal/platform/deadline。仅此表用状态机替代 is_delete，保留雪花主键和四个审计字段。新增业务遵循 01 架构、02 表规范及 S10.2 切片中的事务、改期、补偿与幂等约定。

每次新增或变更到期动作，必须在同一变更中更新 S10.2 §1 业务清单（domain_code、task_type、业务主键、权威截止字段、适用状态、到期副作用和取消条件），同步 §2 DDL、数据库字段中文 COMMENT、调度页三语说明及 Admin 原型。使用新增的可回滚迁移，保留历史迁移。同步注册 Kind、Handler、存量查漏条件，验证同事务排程与取消、截止边界、重复执行和旧租约回滚。

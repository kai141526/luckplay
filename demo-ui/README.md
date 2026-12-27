# Luckplay 仓库内代码对齐 UI 原型（`luckplay/demo-ui/`）

> **工作流铁律**：后续任意前端页面调整，一律**先改本目录原型确认交互与视觉效果，再同步落地到 `luckplay-web` / `luckplay-admin` 业务代码**。

## 两个物理分离的独立入口（以当前生产代码样式为基准，零缺失样式）
- **Admin 管理后台原型**：[admin/index.html](admin/index.html)
  - 直接复用 `luckplay-admin/src/styles/luka-admin.css` 与全部 7 组 26 个生产菜单结构。
  - 严禁包含任何 C 端玩家壳或跳转入口。
- **Web 玩家端原型**：[web/index.html](web/index.html)
  - 直接复用 `luckplay-web/src/styles/theme.css`（Velvet Smoked Glass 暗/亮双主题）与生产端布局。
  - 严禁包含任何 Admin 切换入口。
- **总导航页**：[index.html](index.html)

## 目录结构
- `admin/`: `index.html`、`luka-admin.css`、`demo-admin.js`、`assets/brands/`
- `web/`: `index.html`、`theme.css`、`demo-web.js`、`assets/brands/`
- `shared/prototype/assets/`: 复用的高清实体卡牌与卡包素材图

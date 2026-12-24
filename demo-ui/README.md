# Luckplay 仓库内 UI 原型目录（`luckplay/demo-ui/`）

> **工作流铁律**：后续任意前端页面调整，一律**先改本目录原型确认交互与视觉效果，再同步落地到 `luckplay-web` / `luckplay-admin` 业务代码**。

## 两个物理分离的独立 HTML 入口（互不加载对方脚本，严禁互切）
- **总导航页**：[index.html](index.html)
- **C 端玩家门户原型**：[web/index.html](web/index.html) → [shared/prototype/web-portal.html](shared/prototype/web-portal.html)
  - 仅挂载 `#player-app` 与玩家端通知/弹窗壳，**彻底移除所有 Admin 按钮与管理端脚本**。
- **Admin 管理后台原型**：[admin/index.html](admin/index.html) → [shared/prototype/admin-console.html](shared/prototype/admin-console.html)
  - 仅挂载 `#admin-app` 与后台确认/风控抽屉，**彻底移除「返回消费端前台」按钮与玩家端壳**。

## 目录结构
- `web/index.html`：C 端独立入口
- `admin/index.html`：Admin 独立入口
- `shared/prototype/web-portal.html`：C 端门户完整原型页
- `shared/prototype/admin-console.html`：Admin 后台完整原型页
- `shared/prototype/{assets,styles,scripts}/`：双端共享静态资源、样式与原型交互脚本
- `shared/samples/`：CSV 导入示例文件

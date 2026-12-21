# luckplay-web

Luckplay 玩家消费端 Web 应用（React Router v7 + Vite + TypeScript）。

## 核心规范
- 多语言：静态 UI 文案与枚举使用 `src/i18n/{en,th,zh-Hans,zh-Hant}.json`，菜单显示顺序由站点配置驱动，切语言绝不改变交易站点与币种。
- 视觉与动效资产：沿用 Style B 双主题、Brand Kit V2、3D 铝箔卡包封面、WebGL2 5 步开包动画与 3D 卡面检视（状态与数据全部由 `luckplay-core-server` API 驱动）。
- 严格遵循 `../luckplay-ops/AGENTS.md` 的 **Plan-Before-Code** 对齐规范。

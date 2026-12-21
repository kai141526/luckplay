# luckplay-admin

Luckplay 内网运营管理台（Vite + React + TypeScript，仅经 Zone 5 `:9443` 接入）。

## 核心规范
- 工作语言支持简中（默认）、繁中、英文；玩家内容/商品补充说明/FAQ 编辑支持英、泰、简、繁四语。
- 后台所有读写按操作员授权的 `site_code` 严格隔离，全界面零明文玩家 PII / 银行卡号 / 收件地址。
- 严格遵循 `../luckplay-ops/AGENTS.md` 的 **Plan-Before-Code** 对齐规范。

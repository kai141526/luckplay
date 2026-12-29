# Luckplay ｜ DEV 测试环境 ｜ Cloudflare 域名与安全配置单

2026-12-29 · 仅限 DEV 支付沙盒申请及联调 · 待配置，未上线

**给域名管理员**：请先确认下列 5 个单级子域名可用，反馈完整域名和现有规则冲突。仅修改这 5 个主机名，不改根域、通配符、生产记录或全站安全策略。名称冲突时先反馈，不覆盖已有记录。本文不包含任何账号凭据。

## 一、开通前交接

| 变量 | 谁提供 | 当前状态 |
|---|---|---|
| BASE | 域名管理员 | 待填实际主域名。表中 BASE 是占位符，DNS 的 Name 只填左侧短名称 |
| EIP | AWS 运维 | 43.210.228.186（已核对泰国 DEV 单机固定公网 IPv4）。当前入站关闭，源站验收后再切流。文件域名使用 Worker，不指向此 IP |
| 回调路径、方法、来源范围 | 开发与支付方 | 待双方确认。确认前回调入口默认拒绝，不把健康检查当支付回调 |
| 后台允许人员 | 项目负责人 | 待提供测试组或邮箱白名单。Access 策略生效前不开放后台 |
| 文件 Worker | Cloudflare 与 AWS 运维 | 待部署并验证私有桶授权。禁止直接 CNAME 到 S3 或公开桶 |

## 二、DNS 工单

前 4 项同一台 EC2，由 Nginx 按 Host 分流。均开启 Cloudflare 代理（橙云），TTL 自动。最后一项由 Worker 绑定生成 DNS 和边缘证书。

| DNS Name | 完整域名 | 类型与目标 | 用途 |
|---|---|---|---|
| `play-k7x` | `play-k7x.BASE` | A → EIP | 玩家 Web、申请审核页、后续公开分享页 |
| `core-k7x` | `core-k7x.BASE` | A → EIP | 玩家 API，仅开放已批准的公开业务路由 |
| `hub-k7x` | `hub-k7x.BASE` | A → EIP | 第三方支付沙盒通知，仅已登记的回调路径 |
| `desk-k7x` | `desk-k7x.BASE` | A → EIP | 管理后台及其同源管理接口，受 Access 保护 |
| `res-k7x` | `res-k7x.BASE` | Workers → Settings → Domains & Routes → Custom Domain | 通用公开文件，含图片、视频、文档等。不要先建 A 或 CNAME |

DEV 测试环境统一使用“业务短词-k7x”，后缀仅用于区分环境。证书和公开页面可能暴露域名，所有权限由访问策略与应用验证。

## 三、Cloudflare 规则

所有规则按完整 Host 精确匹配。检查现有重定向、Cache Everything、WAF、Bot、Access 和防盗链规则，确保没有后续规则覆盖。功能受套餐限制时先反馈，禁止全站放行。

| 主机 | 缓存 | 安全及路由 |
|---|---|---|
| play-k7x | 默认绕过缓存。仅带内容哈希的公开 JS/CSS 等静态文件按源站 Cache-Control 缓存，建议边缘 7 天。HTML、登录态和动态分享页不缓存 | HTTPS。审核页与公开分享页允许匿名读取，不弹登录或人机挑战。DEV 页面返回 X-Robots-Tag: noindex，禁止泄露真实用户数据 |
| core-k7x | 全部 Bypass cache，应用返回 Cache-Control: no-store | 登录、验证码按接口限速，API 不返回交互式挑战。浏览器跨域只允许实际玩家站来源，携带凭证时不得用星号。禁止管理、内部及 Mock 路由 |
| hub-k7x | 全部 Bypass cache，禁止缓存应答 | 仅批准的 HTTPS 路径及方法。不得改写路径、查询参数或请求体，不做跳转、JS 挑战、验证码或 Access 登录。仅对冲突规则做最小例外，保留应用验签、防重放、幂等与异常告警 |
| desk-k7x | 全部 Bypass cache，返回 no-store | 先建立 Cloudflare Access 自托管应用，覆盖整台主机所有路径，限定测试组并强制 MFA，其他人默认拒绝。后台自身登录、权限和双签继续保留 |
| res-k7x | 由 Worker 控制缓存，见下节 | 禁止目录浏览、上传和任意 URL 代理。公开文件不设置 Referer 必填、不要求 Cookie、不发挑战。关闭此主机的图片防盗链冲突规则，避免 App 和分享预览失败 |

**回源要求**：Nginx 四个域名使用有效源站证书，Cloudflare 回源 Full (strict)。若需调整整个区域的 TLS 模式，先反馈，不直接修改全站。源站 443 仅允许 Cloudflare 官方网段，校验回源身份和 Host，未知域名默认拒绝。后台源站另验证 Access JWT 的签名、受众和有效期。不要暴露数据库、Redis、NATS、管理端口、内部 API 或 Mock 控制台。回调方需要出站白名单时由 AWS 运维提供实际出站 IP，不使用 Cloudflare 解析出的边缘 IP。

## 四、文件、App 与分享预览

1. 开发设置 `PUBLIC_MEDIA_BASE_URL=https://res-k7x.BASE`，数据库保存相对路径。Web、原生 App 和分享卡片统一使用稳定的 HTTPS 地址，例如 `https://res-k7x.BASE/perm/posters/a1b2c3.webp`。客户端不持有 AWS 密钥。
2. S3 四项公共访问阻止保持开启。Worker 用 Cloudflare OIDC 换取 AWS 短期凭证并签名回源，信任策略限定本账号及 DEV Worker 身份。只允许对 DEV 媒体桶已发布公开前缀执行 GetObject，禁止列桶、写入和删除。桶创建权限与 Worker 读取权限分别授予。
3. 公开前缀 `perm/` 只放允许匿名访问的已发布文件。规范化路径并校验类型，再查缓存。拒绝路径穿越、草稿、临时文件、用户私件、备份。私有下载另走业务鉴权和短时授权，禁止放入公开缓存。禁止在公开域执行不可信 HTML、SVG 或脚本，下载文件使用安全的 Content-Type、nosniff 和合适的 Content-Disposition。
4. 公开文件支持 GET/HEAD，需要跨域预检时仅允许必要 OPTIONS。浏览器匿名公开资源可返回 Access-Control-Allow-Origin: *，不允许凭证。视频和大文件测试 Range/206，部分响应不能覆盖完整文件缓存。仅缓存完整成功的公开 GET，首期建议边缘 24 小时、浏览器 5 分钟。拒绝和错误应答不缓存。换文件用新版本路径，撤回先禁止回源再清除对应缓存。
5. 分享页应用首个 HTML 响应直接输出公开标题、摘要和绝对 HTTPS 的 og:image，避免依赖爬虫执行 JavaScript。用无登录、无 Referer 的请求测试分享页和预览图。第三方平台可能独立缓存预览，不对外分享敏感文件。

## 五、交付验收

- [ ] 域名管理员返回 5 个完整域名、代理状态、证书状态和规则配置结果，不发送密码、Token 或私钥。
- [ ] 玩家网页与 API 联通，访问未知域名、源站 IP、内部路由及 Mock 入口无法绕过访问控制。未授权人无法读取后台。
- [ ] 支付方收到真实 HTTPS 回调地址。开发核验测试签名、无效签名、重复回调及查单。沙盒适配未完成时标注待联调，不返回伪造的成功应答。
- [ ] Web、App、分享爬虫均可匿名读取公开样例。重复 GET 验证边缘命中，撤回后不可再取。匿名直读 S3、草稿与私有文件均失败。
- [ ] API、后台、回调未命中共享缓存。确认生产域名及既有规则未受影响。

配置参考：[Worker 自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [AWS 身份联合](https://developers.cloudflare.com/workers/configuration/federated-credentials/aws/) · [Cloudflare 缓存规则](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/) · [S3 公共访问阻止](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)

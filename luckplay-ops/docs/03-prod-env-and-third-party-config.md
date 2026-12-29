# 生产环境变量与第三方对接配置总目录（`03-prod-env-and-third-party-config.md`）

> **接入顺序**：按[托管优先规划](05-aws-capacity.md)在首次落库、上传或对外联调前确定服务商、区域、导出与恢复方式，先开独立测试资源和授权沙箱。生产凭据由任务角色按需读取，切换前验证回调、幂等与回退。

> **用途**：将分散在 Phase 0 ~ Phase 3 各个切片中的**全部环境变量、密钥示例、第三方渠道接入规范与上线开关**集中收口到这一页。生产部署、换环境移植或对接第三方（支付、邮件、人机校验、图床、抓价、告警推送、盲发仓配）时，直接查本页即可，并可一键跳转至对应业务切片查看详细流程。
>
> **状态图例**：
> - `✅ 代码已读取`：当前代码已支持读取该变量，配置即生效
> - `🟡 契约已预留`：接口/探活/槽位已落地，待填入真实凭据并切 `LIVE`
> - `⬜ S9 待实网接入`：行业标准命名（参考 Luka 与官方 API 文档约定），供 `S9.1` / `S9.2` 落地实网适配器时统一沿用

---

## 0. 5-Zone 密钥与配置边界铁律（上线必读）

| 部署域 / 服务 | 角色定位 | 可存放的敏感凭据 | 严禁出现的内容 |
|---|---|---|---|
| **Zone 1 · Edge Nginx (`luckplay-ops/deploy/edge`)** | 边缘反代、站点路由、`njs` 双窗口 IP 哈希 | `RISK_IP_SECRET_CURR` / `PREV`、Cloudflare Origin mTLS 证书 | 数据库凭据、支付密钥、Admin 路由 |
| **Zone 2 · `luckplay-core-server`** | 气隙核心账本、业务与 `:9443` Admin API | `MYSQL_DSN`、Zone 2 Redis、`PII_HMAC_KEY`、`SESSION_KEY_ENCRYPTION_KEY`、`S2S_SHARED_SECRET`、盲发 **公钥** `WAREHOUSE_BLIND_X25519_PUB_HEX` | **任何第三方公网 API Key/私钥**、盲发私钥、直接外网连接 |
| **Zone 3 · `luckplay-external-hub`** | 唯一公网外联与 Webhook 缓冲桥（`:18711` 公网 / `:18712` 内网 S2S） | 支付私钥/公钥（TopPay TH / USDT）、邮件 OTP API Key、Turnstile Secret、S3 媒体桶角色临时凭证、五源行情 Key/Proxy、WhatsApp/TG/Slack/飞书 Token、`S2S_SHARED_SECRET`、Zone 3 独立 Redis | **Zone 2 MySQL / Redis 凭据**、玩家资产账本、Admin 接口 |
| **Zone 4 · Blind-3PL 物流节点（`:8444`）** | 物理隔离的仓配面单打印核销端 | 盲发 **私钥** `WAREHOUSE_BLIND_X25519_PRIV_HEX`、`S2S_SHARED_SECRET`（物流专用） | 支付密钥、核心数据库凭据 |
| **前端构建期 (`luckplay-web` / `luckplay-admin`)** | 浏览器静态产物（公开可见） | 仅可放公开 Site Key（如 `VITE_TURNSTILE_SITE_KEY`）、默认站点标识 | **任何私钥、Secret、Token**（浏览器代码等于全网公开） |
| **Admin 后台数据库（`cnf_*` / `sys_*`）** | 运营可热改的业务策略 | 站点开关、费率、毛利底线、汇率、运区邮费、卡券活动、通知模板（零密钥） | **严禁把任何 API Key / 私钥 / Webhook Secret 存进数据库** |

> **生产上线强制红线（4 个开关必须核对）**：
> 1. `APP_ENV=production`（或 `staging`）
> 2. `DEV_MOCK=false`（Zone 3，关闭 `/mock/*` 全部模拟控制台，返回 `404`）
> 3. `ALLOW_DEV_DUAL_COSIGN=false`（Zone 2，关闭本地模拟双签，启用真 YubiKey/WebAuthn）
> 4. `CAPTCHA_REQUIRED=true` 且 `ADMIN_SECURE_COOKIE=true`，同时**严禁设置** `BOOTSTRAP_ADMIN_PASSWORD`。

---

## 一、第三方对接配置分类清单（含变量名、示例与切片入口）

### 1. 法币与加密货币支付 / 代付（TopPay 泰国 THB + USDT）

> **关联切片**：[S1.3 钱包与充值](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) · [S4.1~S4.3 折现与代付](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.3-mock-payout-and-reconcile.md) · [S5.3 发货运费支付](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.3-parcel-checkout-and-mock-pay.md) · [S9.1 真通道接入](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)

#### 1.1 TopPay 泰国（THB）官方接口要点速记

> 官方文档：`https://tl-api-doc.toppay.asia/thailand/` ｜ 商户后台：`https://tl-merchant.toppayment.com/`

- **统一请求规范**：全部接口为 `HTTP POST` + `Content-Type: application/json`；**所有请求参数值中严禁出现中文字符**（订单备注、姓名、商品名等须为英文/数字/泰文允许字符）。
- **核心网关地址（`TOPPAY_TH_BASE_URL=https://tl-openapi.toppay.asia`）**：
  - 代收预下单（充值 / 运费支付收银台）：`POST /gateway/prepaidOrder`
  - 代付下发（藏品折现打款）：`POST /gateway/cash`
  - 统一订单查询（代收/代付共用原单查证）：`POST /gateway/query`
  - 商户余额查询（财务水位对账）：`POST /gateway/interface/getBalance`
- **RSA 非对称签名与回调验签**：
  1. **请求加签（`sign`）**：将所有非空请求参数的 `key` 按 **ASCII 码从小到大排序**，仅拼接对应的 **参数值（不包含 key）** 得到待签字符串，用 **商户 RSA 私钥（PKCS#8）** 计算 `sign`。
  2. **回调验签（`platSign`）**：TopPay 异步推送至 `notifyUrl`（含 `code="00"`、`status` 取值 `SUCCESS / INIT_ORDER / NO_PAY / PAY_CANCEL / PAY_ERROR`、`platOrderNum`、`orderNum`、`payMoney`、`payFee`、`platSign`）；Zone 3 必须用商户后台下载的 **TopPay 平台 RSA 公钥** 验签通过后再写入 NATS JetStream（`LUCKPLAY_PAYIN_CALLBACKS` / `LUCKPLAY_PAYOUT_CALLBACKS`），处理受理后按规范返回 `SUCCESS`。
- **商户后台上线必配 3 件事**：
  1. 登录 `https://tl-merchant.toppayment.com/` 绑定 Google Authenticator，在「个人中心 → 个人信息」复制 `merchantCode`（形如 `S820211021094748000001`）；
  2. 在「收付款配置 → API 配置」上传我方生成的 **商户 RSA 公钥**，并下载保存 **TopPay 平台公钥**；
  3. 联系客户经理或在商户后台将 **Zone 3 固定公网出口 IP** 加入 API **IP 白名单**（否则代收/代付请求会被网关拒绝）。
- **真通道异常单与原路退款查证联动**：当真实回调触发 `LATE_PAID_REFUND_PENDING`（迟到付款）或 `AMOUNT_MISMATCH_HOLD`（金额/币种不符挂起）时，财务须在 Admin「异常单与退款查证」先触发经 Zone 3 的 `/gateway/query` 单次原单查证，再在通道后台/对公渠道完成原路退款（USDT 须避开交易所共享热钱包地址）后登记退款流水号核销闭环（详细操作 SOP 见 [S9.1 §3.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)）。

#### 1.2 TopPay 泰国 & USDT 环境变量清单（仅驻留 Zone 3 `luckplay-external-hub`）

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与对应切片 |
|---|---|---|---|---|
| `PAYMENT_PROVIDER_TH` | `⬜ S9` | Zone 3 (`hub`) | `TOPPAY_TH`（本地为 `MOCK`） | 泰国 THB 收付驱动切换开关（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TOPPAY_TH_BASE_URL` | `⬜ S9` | Zone 3 (`hub`) | `https://tl-openapi.toppay.asia` | TopPay 泰国网关根地址（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TOPPAY_TH_MERCHANT_CODE` | `⬜ S9` | Zone 3 (`hub`) | `S820211021094748000001` | 商户后台「个人信息」获取的唯一商户号 `merchantCode`（[S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) / [S4.3](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.3-mock-payout-and-reconcile.md)） |
| `TOPPAY_TH_MCH_PRIVATE_KEY_B64` | `⬜ S9` | Zone 3 (`hub`) | `MIIEvQIBADANBgkqhkiG...`（PKCS#8 RSA 私钥 Base64 或单行 PEM） | 用于请求 `sign` 加签，**严禁落库或进 Git**（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TOPPAY_TH_PLAT_PUBLIC_KEY_B64` | `⬜ S9` | Zone 3 (`hub`) | `MIIBIjANBgkqhkiG9w0B...`（平台 RSA 公钥 Base64） | 用于校验响应及回调 `platSign`（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TOPPAY_TH_NOTIFY_BASE_URL` | `⬜ S9` | Zone 3 (`hub`) | `https://hook.luckplay.example.com` | 拼接代收/代付 `notifyUrl`（映射到 Zone 3 `:18711` 公网反代）（[S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) / [S4.3](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.3-mock-payout-and-reconcile.md)） |
| `TOPPAY_TH_RETURN_URL` | `⬜ S9` | Zone 3 (`hub`) | `https://th.luckplay.example.com/orders?tab=top-up` | 玩家在收银台支付完成后的前端回跳地址（[S1.4](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md)） |
| `TOPPAY_TH_ORDER_TYPE` | `⬜ S9` | Zone 3 (`hub`) | `0`（按商户后台泰铢通道说明填写） | 代收下单 `orderType` / 默认支付方式编码（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TOPPAY_TH_CALLBACK_IP_ALLOWLIST` | `⬜ S9` | Zone 3 (`hub`) | `203.0.113.10,203.0.113.11`（可选，向客服索取） | 回调来源 IP 白名单二次拦截（与 `platSign` 双重防伪）（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TOPPAY_TH_HTTP_TIMEOUT_MS` | `⬜ S9` | Zone 3 (`hub`) | `8000`（上限建议 `10000`） | 调 TopPay 网关的 HTTP 超时，遵循三段式无锁规范（[S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md)） |
| `USDT_PROVIDER` | `⬜ S9` | Zone 3 (`hub`) | `MOCK` / 实际托管服务商编码 | USDT（TRC20 / BEP20）托管通道开关（[S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) / [S4.1](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.1-payout-accounts-and-quote.md)） |
| `USDT_API_BASE_URL` | `⬜ S9` | Zone 3 (`hub`) | `https://api.usdt-custody.example.com` | USDT 托管服务商网关地址（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `USDT_API_KEY` | `⬜ S9` | Zone 3 (`hub`) | `usdt_live_ak_xxxxxxxx` | USDT 托管接口鉴权 Key（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `USDT_API_SECRET` | `⬜ S9` | Zone 3 (`hub`) | `usdt_live_sk_xxxxxxxx` | USDT 请求加签私钥（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `USDT_WEBHOOK_SECRET` | `⬜ S9` | Zone 3 (`hub`) | `whsec_xxxxxxxxxxxxxxxx` | USDT 入金/出金回执验签密钥（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |

---

### 2. 邮件 OTP 登录与身份扩展（Resend / SMTP + 预留 WhatsApp / Google）

> **关联切片**：[S1.2 玩家 OTP 注册登录](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) · [S7.3 个人资料与双步换邮](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.3-profile-and-account-security.md) · [S9.1 真通道接入](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)
> 命名参考 Luka（`RESEND_API_KEY` / `RESEND_FROM_EMAIL` / `GOOGLE_CLIENT_ID` 等行业通用命名）。

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与对应切片 |
|---|---|---|---|---|
| `OTP_EMAIL_PROVIDER` | `⬜ S9` | Zone 3 (`hub`) | `RESEND` 或 `SMTP` 或 `SES`（本地为 `MOCK`） | 邮件 OTP 驱动选择（[S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) / [S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `RESEND_API_KEY` | `⬜ S9` | Zone 3 (`hub`) | `<RESEND_API_KEY>`（形如 `re_<token>`） | Resend 事务邮件 API Key（推荐首选，参考 Luka）（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `RESEND_FROM_EMAIL` | `⬜ S9` | Zone 3 (`hub`) | `Luckplay <no-reply@mail.luckplay.example.com>` | 发件人地址（须在 Resend/DNS 完成 SPF + DKIM + DMARC 认证）（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `OTP_SMTP_HOST` / `OTP_SMTP_PORT` | `⬜ S9` | Zone 3 (`hub`) | `smtp.postmarkapp.com` / `587` | 备选标准 SMTP 协议发信主机与端口（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `OTP_SMTP_USERNAME` / `OTP_SMTP_PASSWORD` | `⬜ S9` | Zone 3 (`hub`) | `apikey` / `pm_live_xxxxxxxx` | 备选标准 SMTP 凭据（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `WATI_API_URL` / `WATI_API_TOKEN` / `WATI_OTP_TEMPLATE` | `⬜ 预留` | Zone 3 (`hub`) | `https://live-mt-server.wati.io` / `Bearer ...` / `phone_number_verification` | 按需扩展 `WHATSAPP_OTP` 手机验证码通道（参考 Luka）（[S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md)） |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | `⬜ 预留` | Zone 3 (`hub`) | `<CLIENT_ID>.apps.googleusercontent.com` / `<GOOGLE_CLIENT_SECRET>` | 按需扩展 `GOOGLE_OIDC` 一键登录（参考 Luka）（[S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md)） |

---

快速定位：[UEasyTel 服务器上线与回滚](06-ueasytel-sms-runbook.md#release) · [本地 Mock 取码](06-ueasytel-sms-runbook.md#mock)

### 2.1 UEasyTel 手机短信（S9.3，Zone 3 Hub）

[短信 V2](https://cloud.ueasytel.com/document/sms/mt-sending-v2) · [鉴权](https://cloud.ueasytel.com/document/common/interface-contract)。POST /api/sms/mtsend_v2 使用接口专属 bizType=3、action=mtsend、SHA-256，按原始 JSON 字节签名。受理不等于送达。当前公开配置仅提供 HTTP，须取得证书有效的正式 HTTPS 地址，禁止跳过校验。

| 运行时环境变量 | 用途 |
|---|---|
| OTP_SMS_PROVIDER / OTP_SMS_ENABLED | UEASYTEL 且明确启用才可发送；DEV_MOCK 必须关闭。开发模拟选择 MOCK 并开启 DEV_MOCK。 |
| UEASYTEL_API_BASE_URL | 经供应商确认的 HTTPS 根地址，禁止路径、查询串及重定向 |
| UEASYTEL_ACCESS_KEY / UEASYTEL_ACCESS_SECRET | 账号级鉴权凭据，缺一拒绝投递 |
| UEASYTEL_APP_KEY | 短信应用标识，独立于账号 AccessKey |
| UEASYTEL_SENDER_ID | 可选，1 至 20 位英文字母或数字，须符合当地报备要求 |

凭据在文档中只记录环境变量名和注入位置。生产部署时须重新向项目负责人索取生产凭据，不得从开发机、测试环境或历史对话复制。先迁移至 0030。玩家单号须同时符合站点与 UEasyTel 全局区号规则。Core 要求已发布 ANTI_ABUSE 策略选中 PHONE_SMS_OTP，sms_paused 为 false。Hub 凭据仅从环境注入，不要把真实值填入版本库模板。邮箱实际投递与人机验证未完成前不切换生产登录。环境变量轮换后滚动重启 Hub，后台限额变更不需重启。

### 3. 人机校验（Cloudflare Turnstile Managed）

> **关联切片**：[S1.2 玩家 OTP 登录](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) · [S1.4 Web 登录壳](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md) · [S9.1 真通道接入](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与对应切片 |
|---|---|---|---|---|
| `CAPTCHA_REQUIRED` | `✅ 已读取` | Zone 2 (`core`) | 生产必填 `true`（`local` 默认 `false`） | 强制发码/登录携带 `X-Captcha-Response` 头，缺失直接 `400`（[S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md)） |
| `CAPTCHA_PROVIDER` | `✅ 已读取` | Zone 3 (`hub`) | `TURNSTILE`（本地为 `MOCK`；未实现值默认 Fail-Closed） | 选择人机校验驱动（[S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) / [S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TURNSTILE_SECRET_KEY` | `⬜ S9` | Zone 3 (`hub`) | `0x4AAAAAAAxxxxxxxxxxxxxxxxxxxxxxxx` | Cloudflare Turnstile 服务端私钥，调 `siteverify` 核验一次性 Token，**绝不落入 Zone 2 或前端**（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `TURNSTILE_VERIFY_URL` | `⬜ S9` | Zone 3 (`hub`) | `https://challenges.cloudflare.com/turnstile/v0/siteverify` | 可选覆写核验地址（默认官方地址）（[S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |
| `VITE_TURNSTILE_SITE_KEY` | `✅ 已读取` | Web 前端构建 (`luckplay-web`) | `0x4AAAAAAAyyyyyyyyyyyyyyyy` | 公开 Site Key；留空走 Mock Token，配置后自动挂载 Turnstile 组件（[S1.4](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md) / [S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |

---

### 4. 公开媒体对象存储（Amazon S3）与实拍图内存脱敏

> **关联切片**：[S2.1 媒体库与 SKU](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md) · [S3.4 首页轮播](workflow/phase-1-core-loop/S3-draw-vault-buyback/S3.4-home-banners-top24h-and-live-feed.md) · [S7.3 头像上传](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.3-profile-and-account-security.md) · [S8.2 实拍图内存脱敏](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.2-strategy-a-and-libvips.md) · [S8.5 公告海报](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.5-player-notifications-and-popups.md)

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与对应切片 |
|---|---|---|---|---|
| `MEDIA_STORAGE_DRIVER` | `🟡 预留` | Zone 2 / Zone 3 | `s3`（本地开发 `local`） | 切换对象存储后端；生产 S3 经 Zone 3 S2S 代理避免 Zone 2 直连公网（[S2.1](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md)） |
| `MEDIA_STORAGE_DIR` | `✅ 已读取` | Zone 2 (`core`) | `./data/media` | `local` 模式本地落盘根目录（[S2.1](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md)） |
| `PUBLIC_MEDIA_BASE_URL` | `✅ 已读取` | Zone 2 (`core`) | `https://media.luckplay.example.com`（本地留空拼 `/api/v1/public/media/...`） | 后端统一拼接公开图完整 CDN URL（DB 仅存 `perm/...` 相对路径）（[S2.1](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md)） |
| `AWS_REGION` | 🟡 预留 | Zone 3 | `ap-southeast-7` | 与媒体桶区域一致 |
| `S3_MEDIA_BUCKET` | 🟡 预留 | Zone 3 | `luckplay-prod-media-<唯一后缀>` | 私有桶，测试独立，见 [发布流程](05-aws-capacity.md) |
| `MEDIA_REDACTOR_BACKEND` | `🟡 预留` | Zone 3 (`hub`) | `go`（默认纯 Go 无 CGO）或 `libvips`（Linux 生产可选加速） | 实拍图内存去 EXIF/GPS 与评级证号/条码遮蔽引擎（[S8.2](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.2-strategy-a-and-libvips.md)） |

---

### 5. 五源夜间行情抓价（Oracle 外部数据源）

> **关联切片**：[S8.1 五源夜间采集接入](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md) · [S8.2 策略 A 自动切版](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.2-strategy-a-and-libvips.md) · [S8.3 任务调度台](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.3-worker-scheduler-console.md)
> 全部凭据**仅驻留 Zone 3**；未配置/未授权来源默认 `DISABLED`，**零外网请求**。

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与对应切片 |
|---|---|---|---|---|
| `PRICECHARTING_API_KEY` | `🟡 预留` | Zone 3 (`hub`) | `pc_live_xxxxxxxxxxxxxxxxxxxxxxxx` | PriceCharting 官方 API/CSV 密钥（英文宝可梦及兜底源）（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |
| `COLLECTR_API_TOKEN` | `🟡 预留` | Zone 3 (`hub`) | `col_tok_xxxxxxxxxxxxxxxxxxxxxxxx` | Collectr 官方/合作接口鉴权 Token（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |
| `COLLECTR_API_BASE_URL` | `🟡 预留` | Zone 3 (`hub`) | `https://api.getcollectr.com/v1` | Collectr 接口基址（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |
| `RENAISS_API_KEY` / `RENAISS_API_SECRET` | `🟡 预留` | Zone 3 (`hub`) | `rn_ak_xxxxxxxx` / `rn_sk_xxxxxxxx` | Renaiss 签名 API（英文海贼王主源，裸卡 `Raw A→D` 与评级卡黑/金标严校）（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |
| `YUYUTEI_PROXY_URL` | `🟡 预留` | Zone 3 (`hub`) | `http://user:pass@jp-proxy.example.com:8080` | Yuyu-tei 日版裸卡合规抓取代理地址（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |
| `SNKRDUNK_PROXY_URL` | `🟡 预留` | Zone 3 (`hub`) | `http://user:pass@jp-proxy.example.com:8080` | SNKRDUNK 日版评级卡合规抓取代理地址（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |
| `ORACLE_SOURCE_<CODE>_MODE` | `⬜ S9` | Zone 3 (`hub`) | `DISABLED` / `MOCK_REPLAY` / `LIVE`（`<CODE>` 为 `PRICECHARTING` / `COLLECTR` / `RENAISS` / `YUYUTEI` / `SNKRDUNK`） | 单源切流开关，单源故障隔离互不影响（[S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)） |

---

### 6. Admin 外部告警推送通道（WhatsApp / Telegram / Slack / 飞书 / 运维邮件）

> **关联切片**：[S8.4 Admin 统一通知告警中心](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.4-admin-notification-center.md) · [S9.1 真通道接入](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)
> 以下变量名已在 `luckplay-external-hub/internal/notify/types.go` 的 `RequiredEnvVars()` 中**精确固化**！在 Admin 后台点击「检测连通性 / 启用」时，Zone 3 会自动核对缺了哪个变量并只回传变量名（绝不泄露密钥值）。

| 通道 (`channel_code`) | 变量名（代码精确校验） | 状态 | 归属服务 | 示例值 / 格式说明 |
|---|---|---|---|---|
| `WHATSAPP` | `WA_CLOUD_ACCESS_TOKEN` | `✅ 探活已读` | Zone 3 (`hub`) | `<META_SYSTEM_USER_TOKEN>`（Meta WhatsApp Cloud API 永久系统用户 Token） |
| `WHATSAPP` | `WA_PHONE_NUMBER_ID` | `✅ 探活已读` | Zone 3 (`hub`) | `<WA_PHONE_NUMBER_ID>`（Meta 开发者后台发信号码 ID） |
| `WHATSAPP` | `WA_DEFAULT_TO` | `✅ 探活已读` | Zone 3 (`hub`) | `66812345678`（默认值班接收号码 E.164 纯数字，不含 `+`） |
| `TELEGRAM` | `TG_BOT_TOKEN` | `✅ 探活已读` | Zone 3 (`hub`) | `<BOT_ID>:<BOT_TOKEN>`（`@BotFather` 创建） |
| `TELEGRAM` | `TG_CHAT_ID` | `✅ 探活已读` | Zone 3 (`hub`) | `-1001987654321`（运维告警超级群组 Chat ID） |
| `SLACK` | `SLACK_OPS_WEBHOOK_URL` | `✅ 探活已读` | Zone 3 (`hub`) | `https://hooks.slack.com/services/<WORKSPACE_ID>/<CHANNEL_ID>/<TOKEN>` |
| `LARK`（飞书） | `LARK_BOT_WEBHOOK_URL` | `✅ 探活已读` | Zone 3 (`hub`) | `https://open.feishu.cn/open-apis/bot/v2/hook/<HOOK_UUID>` |
| `LARK`（飞书） | `LARK_BOT_WEBHOOK_SECRET` | `✅ 探活已读` | Zone 3 (`hub`) | `<LARK_SIGN_SECRET>`（飞书自定义机器人签名校验密钥） |
| `EMAIL`（运维告警） | `SMTP_HOST` | `✅ 探活已读` | Zone 3 (`hub`) | `smtp.resend.com` 或 `smtp.mailgun.org` |
| `EMAIL`（运维告警） | `SMTP_API_KEY` | `✅ 探活已读` | Zone 3 (`hub`) | `<SMTP_API_KEY>` |
| `EMAIL`（运维告警） | `OPS_ALERT_EMAIL_TO` | `✅ 探活已读` | Zone 3 (`hub`) | `oncall@luckplay.example.com,risk@luckplay.example.com` |
| *深链拼装* | `ADMIN_BASE_URL` | `✅ 已读取` | Zone 2 (`core`) | `https://admin.luckplay.internal`（用于拼接手机告警跳转深链，仍强制后台鉴权） |

---

### 7. 盲发物流与 X25519 非对称加密信封（Zone 4 `:8444`）

> **关联切片**：[S5.1 加密地址簿](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.1-shipping-zones-and-addresses.md) · [S5.3 发货下单](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.3-parcel-checkout-and-mock-pay.md) · [S5.4 盲发核销](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.4-procurement-blind3pl-shortage.md) · [S9.2 拆出 Zone 4](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与安全铁律 |
|---|---|---|---|---|
| `WAREHOUSE_BLIND_X25519_PUB_HEX` | `✅ 已读取` | Zone 2 (`core`) | 64 位小写 Hex（32 字节 X25519 **公钥**） | Zone 2 仅持公钥将收件人明文封进盲发信封，**Zone 2 与 Admin 永远无法解密** |
| `WAREHOUSE_BLIND_X25519_PRIV_HEX` | `✅ 已读取` | Zone 4 (`logistics` `:8444`) | 64 位小写 Hex（32 字节 X25519 **私钥**） | 非 dev 环境必填（缺即启动失败 Fail-Closed）；仅 Zone 4 打印面单瞬间内存解密 |
| `CORE_HUB_LOGISTICS_BASE_URL` | `✅ 已读取` | Zone 2 (`core`) | 生产：`https://10.40.0.10:8444`（本地：`http://127.0.0.1:8444`） | Zone 2 单向调用 Zone 4 盲发核销接口地址 |
| `HUB_LOGISTICS_ADDR` | `✅ 已读取` | Zone 4 (`logistics`) | `:8444` | Zone 4 盲发核销监听地址（生产须拆出为独立节点并叠加 WireGuard/mTLS） |

---

### 8. 硬件双签（YubiKey / WebAuthn）与 C 端原生 Push（后续扩展预留）

> **关联切片**：[S4.2 折现双签](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.2-cashout-order-and-approval.md) · [S8.5 玩家消息中心](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.5-player-notifications-and-popups.md) · [S9.2 真 YubiKey 双签](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)

| 变量名 | 状态 | 归属服务 | 示例值 / 格式说明 | 用途与对应切片 |
|---|---|---|---|---|
| `ALLOW_DEV_DUAL_COSIGN` | `✅ 已读取` | Zone 2 (`core`) | **生产必须 `false`**（仅 `local` 默认 `true`） | 关闭 Dev 模拟双人密码双签，强制启用真硬件双签（[S4.2](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.2-cashout-order-and-approval.md) / [S9.2](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)） |
| `WEBAUTHN_RP_ID` | `⬜ S9.2` | Zone 2 (`core`) | `admin.luckplay.internal` | WebAuthn Relying Party 域名（须与管理员访问域名完全匹配）（[S9.2](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)） |
| `WEBAUTHN_RP_NAME` | `⬜ S9.2` | Zone 2 (`core`) | `Luckplay Risk Console` | YubiKey 弹窗展示的应用名（[S9.2](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)） |
| `WEBAUTHN_RP_ORIGINS` | `⬜ S9.2` | Zone 2 (`core`) | `https://admin.luckplay.internal` | 允许发起 WebAuthn 签名的 HTTPS Origin 白名单（[S9.2](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)） |
| `FCM_SERVICE_ACCOUNT_JSON_B64` / `APNS_KEY_P8_B64` | `⬜ 未来 App` | Zone 3 (`hub`) | Firebase / Apple Push 凭据 Base64 | 原生 App 阶段新增 `player_push_dispatch` 消费者复用 `br_user_notifications`（[S8.5](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.5-player-notifications-and-popups.md)） |

---

### 9. 平台基础架构、跨区密钥、风控 IP 哈希、事件总线与前端变量（全部 `✅ 代码已读取`）

> 对应模板文件：[luckplay-ops/deploy/compose/.env.example](../deploy/compose/.env.example)

#### 9.1 Zone 1 · Edge Nginx（[P0.1](workflow/phase-0-foundation/P0-infra-and-kernel/P0.1-repos-and-5zone-docker.md) · [S9.2](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md)）

| 变量名 | 默认/示例值 | 说明 |
|---|---|---|
| `EDGE_HTTP_PORT` | `8088`（生产经 CF 为 `443`） | Zone 1 Edge Nginx 监听端口 |
| `RISK_IP_SECRET_CURR` | `64 位随机 Hex`（每 12h/定期轮换） | njs 当前窗口 IP HMAC-SHA256 盐值（Zone 2 同配仅作直连兜底） |
| `RISK_IP_SECRET_PREV` | `上一轮 64 位随机 Hex` | 双窗口平滑轮换旧盐值，确保 24h 频控不掉桶 |

#### 9.2 Zone 2 · `luckplay-core-server`（[P0.1](workflow/phase-0-foundation/P0-infra-and-kernel/P0.1-repos-and-5zone-docker.md) · [S1.1](workflow/phase-1-core-loop/S1-site-auth-topup/S1.1-admin-rbac-and-site-config.md) · [S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) · [S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) · [S6.1](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.1-event-deliveries-and-retry-worker.md)）

| 变量名 | 默认/示例值 | 生产强制要求与说明 |
|---|---|---|
| `APP_ENV` | `production`（本地 `local`） | 环境标识；非 `local/dev/test` 时全部密钥禁止回退默认开发值 |
| `SERVER_ROLE` | `all` / `api` / `worker` | 单二进制多实例角色开关（多副本部署可拆 `api` 与 `worker`） |
| `MIGRATIONS_DIR` | `migrations` | SQL 迁移脚本目录（上线前独立执行 `-migrate`） |
| `SNOWFLAKE_NODE_ID` | `1`（多实例严格唯一：`0~1023`） | 雪花主键节点号，**多副本绝不可重复** |
| `CORE_PUBLIC_ADDR` / `CORE_ADMIN_ADDR` | `:9999` / `:9443` | 玩家公共监听 / 内网 Admin 监听（防火墙仅对 Zone 5 放行 `:9443`） |
| `DEFAULT_SITE_COUNTRY` | `TH` | 未命中域名映射时的回退站点（生产由 Zone 1 Nginx 强注入 `X-Site-Country`） |
| `MYSQL_DSN` | `user:pass@tcp(10.20.0.20:3306)/luckplay_prod?parseTime=true&loc=UTC&time_zone=%27%2B00%3A00%27&charset=utf8mb4&multiStatements=false` | **强制 UTC+0 且 `multiStatements=false`**，启动自动验 `@@session.time_zone` |
| `REDIS_ADDR` / `REDIS_PASSWORD` / `REDIS_DB` | `10.20.0.21:6379` / `<强密码>` / `0` | **Zone 2 独占 RAM-only Redis**（禁 RDB/AOF），绝不与 Zone 3 共用实例 |
| `NATS_URL` | `nats://10.30.0.15:4222`（生产加 NKey/TLS 凭据） | Zone 2 主动 `Pull` 消费回调与行情流的 NATS JetStream 地址 |
| `CORE_HUB_INTERNAL_BASE_URL` | `https://10.30.0.10:18712`（本地 `http://127.0.0.1:18712`） | Zone 2 单向调用 Zone 3 S2S 内部接口地址 |
| `S2S_KEY_ID` / `S2S_SHARED_SECRET` | `hub-prod-2026q4` / `>=32 字节高熵随机串` | Zone 2 ↔ Zone 3/4 内部 `HMAC-SHA256` 签名凭据（两端须一致） |
| `PII_HMAC_KEY` | `>=32 字节高熵随机串` | 玩家邮箱/收款账号/兑换码的不可逆盲索引 HMAC 密钥（**上线后严禁随意更改**，否则历史索引失配） |
| `SESSION_KEY_ENCRYPTION_KEY` | `精确 32 字节高熵密钥`（AES-256-GCM） | 加密 `bd_user_sessions.session_sign_key`、加密地址簿与收款密文（**务必纳入 KMS 备份**） |
| `PLAYER_ALLOWED_ORIGINS` | `https://th.luckplay.example.com,https://sg.luckplay.example.com` | 逗号分隔浏览器 Origin 白名单（防 CSRF 与 Cookie 跨域盗用） |
| `ADMIN_SECURE_COOKIE` | `true`（`local` 默认 `false`） | Admin 会话 Cookie 强制 `Secure`（仅 HTTPS 传输） |
| `EVENTBUS_WORKERS` | `2`（范围 `1~8`） | `S6.1` 异步事件投递并发 Worker 数 |
| `EVENTBUS_POLL_INTERVAL` | `2s`（范围 `1s~5s`） | `S6.1` 事件轮询间隔 |
| `EVENTBUS_BACKFILL_ON_BOOT` | 生产默认 `false`（`local` 默认 `true`） | 启动时是否自动回补历史未消费事件（生产仅手动运维时按需短开） |
| `BOOTSTRAP_ADMIN_PASSWORD` | **生产严禁设置（留空）** | 仅 `APP_ENV=local` 生效的本地快速引导密码 |

#### 9.3 Zone 3 · `luckplay-external-hub`（[P0.1](workflow/phase-0-foundation/P0-infra-and-kernel/P0.1-repos-and-5zone-docker.md) · [S1.2](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) · [S1.3](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) · [S8.1](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md)）

| 变量名 | 默认/示例值 | 生产强制要求与说明 |
|---|---|---|
| `APP_ENV` | `production` | 环境标识 |
| `DEV_MOCK` | **`false`**（仅 `local` 默认 `true`） | **生产必关**，确保 `/mock/*` 全部返回 `404` |
| `HUB_PUBLIC_ADDR` | `:18711` | 对外公网 Webhook 回调监听（经反代 `:443` 暴露，绝不挂 `/internal/v1/*`） |
| `HUB_PUBLIC_BASE_URL` | `https://hook.luckplay.example.com` | Hub 对外可达基址 |
| `HUB_INTERNAL_ADDR` | `:18712` | 内部 S2S 独占端口（防火墙仅放行 Zone 2 WireGuard IP） |
| `HUB_REDIS_ADDR` / `HUB_REDIS_PASSWORD` / `HUB_REDIS_DB` | `10.30.0.21:6379` / `<强密码>` / `0` | **Zone 3 独立 Redis 实例**（S2S Nonce 防重放，绝不与 Zone 2 共享） |
| `NATS_URL` | `nats://10.30.0.15:4222` | 推送 `LUCKPLAY_PAYIN_CALLBACKS`、`LUCKPLAY_PAYOUT_CALLBACKS`、`LUCKPLAY_ORACLE_QUOTES` |
| `S2S_KEY_ID` / `S2S_SHARED_SECRET` | 与 Zone 2 完全一致 | S2S `HMAC-SHA256` ±300s + Nonce 验签凭据 |

#### 9.4 前端构建期变量（`luckplay-web` / `luckplay-admin`）

| 变量名 | 状态 | 归属仓库 | 示例值 | 说明 |
|---|---|---|---|---|
| `VITE_SITE_COUNTRY` | `✅ 已读取` | `luckplay-web` | `TH`（可选，生产由域名决定） | 本地或单站点构建时的默认站点标识（[S1.4](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md)） |
| `VITE_TURNSTILE_SITE_KEY` | `✅ 已读取` | `luckplay-web` | `0x4AAAAAAA...` | Cloudflare Turnstile 公开 Site Key（[S1.4](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md) / [S9.1](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md)） |

---

## 二、按切片反查矩阵（哪些切片依赖哪些外部配置）

| 切片 | 涉及的环境变量 / 第三方通道 | 文档直达 |
|---|---|---|
| **P0.1** | `MYSQL_DSN`, `REDIS_*`, `HUB_REDIS_*`, `NATS_URL`, `CORE_*_ADDR`, `HUB_*_ADDR`, `RISK_IP_SECRET_*`, `S2S_*`, `SNOWFLAKE_NODE_ID` | [P0.1 仓库骨架与 5-Zone 编排](workflow/phase-0-foundation/P0-infra-and-kernel/P0.1-repos-and-5zone-docker.md) |
| **S1.1** | `APP_ENV`, `ADMIN_SECURE_COOKIE`, `ALLOW_DEV_DUAL_COSIGN`, `DEFAULT_SITE_COUNTRY`（站点/策略/汇率均在 Admin DB 配置） | [S1.1 RBAC 与多国站点策略](workflow/phase-1-core-loop/S1-site-auth-topup/S1.1-admin-rbac-and-site-config.md) |
| **S1.2** | `PII_HMAC_KEY`, `SESSION_KEY_ENCRYPTION_KEY`, `PLAYER_ALLOWED_ORIGINS`, `CAPTCHA_REQUIRED`, `CAPTCHA_PROVIDER`, `TURNSTILE_SECRET_KEY`, `OTP_EMAIL_PROVIDER`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | [S1.2 玩家 OTP 登录与会话](workflow/phase-1-core-loop/S1-site-auth-topup/S1.2-mock-otp-auth.md) |
| **S1.3** | `NATS_URL`, `DEV_MOCK`, `PAYMENT_PROVIDER_TH`, `TOPPAY_TH_*`, `USDT_*` | [S1.3 三桶钱包与充值入账](workflow/phase-1-core-loop/S1-site-auth-topup/S1.3-wallet-and-mock-topup.md) |
| **S1.4** | `VITE_SITE_COUNTRY`, `VITE_TURNSTILE_SITE_KEY`, `TOPPAY_TH_RETURN_URL` | [S1.4 Web 消费端壳与收银台](workflow/phase-1-core-loop/S1-site-auth-topup/S1.4-web-shell-i18n-and-cashier.md) |
| **S2.1** | `MEDIA_STORAGE_DRIVER`, `MEDIA_STORAGE_DIR`, `PUBLIC_MEDIA_BASE_URL`, `AWS_REGION`, `S3_MEDIA_BUCKET` | [S2.1 IP 字典、媒体库与 SKU](workflow/phase-1-core-loop/S2-catalog-inventory-packs/S2.1-ip-media-and-sku.md) |
| **S4.1~S4.3** | `PII_HMAC_KEY`, `SESSION_KEY_ENCRYPTION_KEY`, `ALLOW_DEV_DUAL_COSIGN`, `TOPPAY_TH_*`（`/gateway/cash` + `/gateway/query`）, `USDT_*` | [S4.1](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.1-payout-accounts-and-quote.md) · [S4.2](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.2-cashout-order-and-approval.md) · [S4.3](workflow/phase-1-core-loop/S4-cashout-and-risk/S4.3-mock-payout-and-reconcile.md) |
| **S5.1~S5.4** | `SESSION_KEY_ENCRYPTION_KEY`, `WAREHOUSE_BLIND_X25519_PUB_HEX`, `WAREHOUSE_BLIND_X25519_PRIV_HEX`, `CORE_HUB_LOGISTICS_BASE_URL`, `HUB_LOGISTICS_ADDR`, `TOPPAY_TH_*`（运费支付） | [S5.1](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.1-shipping-zones-and-addresses.md) · [S5.3](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.3-parcel-checkout-and-mock-pay.md) · [S5.4](workflow/phase-1-core-loop/S5-shipping-and-fulfillment/S5.4-procurement-blind3pl-shortage.md) |
| **S6.1** | `EVENTBUS_WORKERS`, `EVENTBUS_POLL_INTERVAL`, `EVENTBUS_BACKFILL_ON_BOOT`, `SERVER_ROLE` | [S6.1 事件投递与重试 Worker](workflow/phase-2-events-and-growth/S6-event-center-and-reports/S6.1-event-deliveries-and-retry-worker.md) |
| **S7.3** | `PII_HMAC_KEY`, `OTP_EMAIL_PROVIDER` / `RESEND_*`, `MEDIA_STORAGE_*` / `S3_MEDIA_BUCKET`（头像上传） | [S7.3 个人资料与双步换邮](workflow/phase-2-events-and-growth/S7-campaigns-and-profile/S7.3-profile-and-account-security.md) |
| **S8.1** | `PRICECHARTING_API_KEY`, `COLLECTR_API_TOKEN`, `COLLECTR_API_BASE_URL`, `RENAISS_API_KEY`, `RENAISS_API_SECRET`, `YUYUTEI_PROXY_URL`, `SNKRDUNK_PROXY_URL`, `ORACLE_SOURCE_*_MODE` | [S8.1 五源夜间采集接入](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.1-five-source-collectors.md) |
| **S8.2** | `MEDIA_REDACTOR_BACKEND`（`go` / `libvips`） | [S8.2 策略 A 与内存脱敏](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.2-strategy-a-and-libvips.md) |
| **S8.4** | `ADMIN_BASE_URL`, `WA_CLOUD_ACCESS_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_DEFAULT_TO`, `TG_BOT_TOKEN`, `TG_CHAT_ID`, `SLACK_OPS_WEBHOOK_URL`, `LARK_BOT_WEBHOOK_URL`, `LARK_BOT_WEBHOOK_SECRET`, `SMTP_HOST`, `SMTP_API_KEY`, `OPS_ALERT_EMAIL_TO` | [S8.4 Admin 统一告警中心](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.4-admin-notification-center.md) |
| **S8.5** | `PUBLIC_MEDIA_BASE_URL` / `S3_MEDIA_BUCKET`（弹窗海报）；后续原生 App 预留 `FCM_*` / `APNS_*` | [S8.5 C 端玩家消息与弹窗](workflow/phase-3-integrations-and-hardening/S8-oracle-and-media-redaction/S8.5-player-notifications-and-popups.md) |
| **S9.1** | 全量实网第三方通道切换（TopPay TH + USDT + 邮件 OTP + Cloudflare Turnstile） | [S9.1 真通道与官方零资金对账](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.1-real-otp-and-th-psp.md) |
| **S9.2** | `ALLOW_DEV_DUAL_COSIGN=false`, `WEBAUTHN_RP_*`, 拆出 Zone 4 `:8444`, 气隙防火墙与压测 | [S9.2 真 YubiKey 与 5-Zone 硬化](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.2-real-yubikey-and-5zone-deploy.md) |

---

## 三、生产上线前核对清单与密钥生成命令

### 3.1 密钥生成速查（Linux / macOS / Git Bash）

```bash
# 1. 生成 32 字节高熵随机密钥（用于 S2S_SHARED_SECRET / PII_HMAC_KEY / RISK_IP_SECRET_*）
openssl rand -hex 32

# 2. 生成精确 32 字节密钥（用于 SESSION_KEY_ENCRYPTION_KEY；若传 32 字节原始串或按代码解析规范生成）
openssl rand -base64 24   # 32 ASCII chars

# 3. 生成 TopPay 商户 RSA 2048 密钥对（PKCS#8 私钥 + 公钥上传商户后台）
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out toppay_mch_private_pkcs8.pem
openssl rsa -in toppay_mch_private_pkcs8.pem -pubout -out toppay_mch_public.pem
# 转单行 Base64 写入 TOPPAY_TH_MCH_PRIVATE_KEY_B64（严禁把 .pem 提交到 Git！）
grep -v "BEGIN\|END" toppay_mch_private_pkcs8.pem | tr -d '\n'

# 4. 生成 Zone 4 盲发 X25519 公私钥对（32 字节 Hex；公钥给 Zone 2，私钥仅留 Zone 4）
openssl genpkey -algorithm X25519 -out blind3pl_x25519_priv.pem
openssl pkey -in blind3pl_x25519_priv.pem -text -noout
```

### 3.2 生产上线前 10 项必检（Pre-Flight Checklist）

1. [ ] **环境与调试锁死**：`APP_ENV=production`、`DEV_MOCK=false`、`ALLOW_DEV_DUAL_COSIGN=false`、`ADMIN_SECURE_COOKIE=true`、`CAPTCHA_REQUIRED=true`、`BOOTSTRAP_ADMIN_PASSWORD` 未设置。
2. [ ] **密钥独立与防复用**：`PII_HMAC_KEY`、`SESSION_KEY_ENCRYPTION_KEY`、`S2S_SHARED_SECRET`、`RISK_IP_SECRET_CURR` 全部独立高熵生成，无一使用 `.env.example` 占位符。
3. [ ] **数据库与缓存隔离**：MySQL 8 强制 `UTC+0` 且 `multiStatements=false`；Zone 2 Redis（RAM-only）与 Zone 3 `HUB_REDIS_*` 物理独立。
4. [ ] **多实例雪花 ID**：每个 `luckplay-core-server` 副本分配互不相同的 `SNOWFLAKE_NODE_ID`。
5. [ ] **TopPay 泰国 3 件套齐备**：`TOPPAY_TH_MERCHANT_CODE`、商户 PKCS#8 私钥、TopPay 平台公钥、商户后台 IP 白名单与 `/gateway/query` 零资金对账验收通过。
6. [ ] **邮件与人机校验**：Resend/SMTP 发信域名 SPF+DKIM+DMARC 通过；Turnstile `VITE_TURNSTILE_SITE_KEY`（Web）与 `TURNSTILE_SECRET_KEY`（Zone 3）配对生效。
7. [ ] **S3 媒体**：Zone 3 使用 ECS 任务角色（EC2 部署使用实例角色），验证桶直读与 CDN 草稿访问被拒绝、发布可重试、孤儿图可回收，配置 `PUBLIC_MEDIA_BASE_URL` 为 Cloudflare 代理的媒体子域名，验证缓存命中和撤回清缓存。
8. [ ] **盲发密钥异区隔离**：Zone 2 仅配 `WAREHOUSE_BLIND_X25519_PUB_HEX`，Zone 4 `:8444` 独占 `WAREHOUSE_BLIND_X25519_PRIV_HEX`。
9. [ ] **运维告警通道探活**：在 Admin「通知与告警中心 → 外部推送通道」点击探活，确认目标通道显示 `READY`（零缺失变量）且测试推送到达值班群。
10. [ ] **Admin 业务政策就绪（未配置即关闭 T0-6）**：泰国站点 `cnf_sites`、`TOPUP` / `PACK_MARGIN` / `CASHOUT` / `FIRST_DEPOSIT` 策略版本、双边 `FX` 汇率、邮编运区 `cnf_shipping_zones` 与司库储备均已在 Admin 后台完成发布。

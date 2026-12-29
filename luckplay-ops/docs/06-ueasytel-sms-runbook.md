# UEasyTel 短信接入、服务器上线与本地 Mock

[工作流](INDEX.md) · [S9 第三方总览](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/README.md) · [S9.3 实施记录及表结构](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.3-shared-otp-controls.md) · [环境变量总目录](03-prod-env-and-third-party-config.md)

**2026-12-29 状态**　Hub 已有 V2 适配，离线测试通过，尚未验证真实受理和到达。凭据在文档中只记录环境变量名和注入位置。生产部署时须重新向项目负责人索取生产凭据，不得从开发机、测试环境或历史对话复制。正式短信保持关闭。

| 目的 | 操作入口 | 是否会产生费用 |
|---|---|---|
| 本地业务测试 | [继续用 Mock](#mock) | 不调用供应商 |
| 验证新增限流和报表 | [新版 Core 与 Admin](#core) | 使用 Mock 时免费，照常计数 |
| 服务器发布 | [上线清单](#release) | 开通后可能计费 |
| 单条 HTTP 测试 | [独立工具边界](#probe) | 可能计费，禁止用于业务验证码 |

<a id="mock"></a>
## 1. 本地 Mock 与取码

先查本机健康状态，无需重启正在使用的服务。

```powershell
(Invoke-RestMethod 'http://127.0.0.1:18711/healthz').data | Select-Object env,dev_mock
```

本机应为 local、True。新开 Hub 时，在 luckplay-external-hub 目录的独立 PowerShell 窗口执行以下设置。已有同端口服务时不要重复启动。确保本地 S2S 配置与 Core 一致。

```powershell
$env:APP_ENV = 'local'
$env:DEV_MOCK = 'true'
$env:OTP_SMS_PROVIDER = 'MOCK'
$env:OTP_SMS_ENABLED = 'false'
$env:CAPTCHA_PROVIDER = 'MOCK'
go run ./cmd/hub
```

上述值仅影响当前窗口的新进程。无需删除 UEasyTel 环境变量。开发模式下短信供应商留空或选 MOCK 都走模拟；若显式指定 UEASYTEL 且 DEV_MOCK=true，则拒绝发送，不会自动回退。OTP_SMS_ENABLED=false 关闭真实适配，不影响 MOCK。

从玩家端点击获取验证码，再按实际通道取返回的 data.code。手机号里的 + 要编码成 %2B。以下仅为虚构测试数据。

```powershell
$mock = 'http://127.0.0.1:18711/mock/otp/latest'
$phone = [uri]::EscapeDataString('+66812345678')
(Invoke-RestMethod "${mock}?email=alice%40example.com").data.code
(Invoke-RestMethod "${mock}?channel=PHONE_SMS_OTP&phone=$phone").data.code
(Invoke-RestMethod "${mock}?channel=WHATSAPP_OTP&phone=$phone").data.code
```

- 三行按需选一。只传 phone 默认查 WhatsApp。查短信必须传 PHONE_SMS_OTP。邮箱登录和手机验证各自独立。
- OTP_NOT_FOUND 时先查站点通道、号码编码、是否已过期或重启过 Hub。模拟记录只在接收请求的 Hub 实例内存中。查询不代表通过 Core 校验。
- 接口仅供本地开发。不要把 18711 上的 /mock/* 暴露到公网。测试只用虚构数据，勿分享包含验证码的终端输出。

<a id="core"></a>
## 2. 测试新版限流与监控

1. 先确认 MYSQL_DSN 指向本地开发库。依次核对 [S9.3 生产迁移基准 §2.1、§2.2、§2.5](workflow/phase-3-integrations-and-hardening/S9-real-providers-and-prod/S9.3-shared-otp-controls.md) 和迁移文件。先执行 [0028 上迁移](../../luckplay-core-server/migrations/0028_s9_3_otp_delivery.up.sql)，再执行 [0029 上迁移](../../luckplay-core-server/migrations/0029_s9_3_otp_provider_configs.up.sql)，最后执行 [0030 上迁移](../../luckplay-core-server/migrations/0030_s9_3_otp_provider_json.up.sql)。在 luckplay-core-server 目录使用 go run ./cmd/server -migrate 会应用所有待执行迁移，执行前核对清单。2026-12-29 本地基准库 127.0.0.1:3306/luckplay_local 已执行至 0030，复跑无待执行项。避免在该库运行会回滚或重建表的测试。
2. Core 需要 REDIS_ADDR（本地常用 127.0.0.1:6379）、MYSQL_DSN、匹配 Hub 的 S2S 配置和 CORE_HUB_INTERNAL_BASE_URL（本地默认 http://127.0.0.1:18712）。以当前源码启动 Core、Hub 和 Admin。旧进程不会动态加载新代码。
3. 在 Admin 防羊毛与反作弊中心发布当前站点 ANTI_ABUSE 策略。手机通道选 PHONE_SMS_OTP，短信未停发，允许 +66。新策略默认 WHATSAPP_OTP，旧站点已发布限额不会自动改成 5。玩家要先登录，使用带设备 ID 的会话。
4. 进入「事件与经营宽表 → 验证码监控中心 → 手机短信」。读权限 risk:anti_abuse:read，发布权限 risk:policy:write。Mock 同样经过 Core 日限额、冷却和统计。新策略默认号码、账号、设备各 5 次/日，60 秒冷却，通道 300 次/日。保存后下次请求采用新规则，不清除当日计数。TH 站按 Asia/Bangkok 自然日重置。
5. Redis 未配置、策略未发布、缺设备 ID 或缺迁移都可能导致发码失败。若 Redis 当日额度丢失且数据库已有当日投递，系统暂停发码。不要清库重置限额。检查 Redis 与记录并人工核对，或等下一自然日。页面日统计和实际额度预占可能不同。

<a id="release"></a>
## 3. 服务器上线清单

[供应商 V2 文档](https://cloud.ueasytel.com/document/sms/mt-sending-v2) · [签名规则](https://cloud.ueasytel.com/document/common/interface-contract) · [Hub 适配器](../../luckplay-external-hub/internal/otp/sms.go) · [启动配置](../../luckplay-external-hub/cmd/hub/main.go) · [环境模板](../deploy/compose/.env.example)

**上线阻断项**　仍缺证书有效的 HTTPS 网关、真实邮件登录及人机验证联调。当前 DEV_MOCK=false 时没有可用的邮件或 WhatsApp 真实适配器。不要为了测试短信在日常登录环境直接关闭 Mock。

生产上线前重新向项目负责人索取三项凭据，仅向 Zone 3 Hub 服务进程注入下列变量，区分测试与生产。真实值只从运行环境或密钥管理系统获取。禁止写入文档、代码、模板、Admin、Web、日志及镜像。

| 环境变量 | 发布要求 |
|---|---|
| APP_ENV / DEV_MOCK | production / false，检查所有 /mock/* 返回 404 |
| OTP_SMS_PROVIDER / OTP_SMS_ENABLED | UEASYTEL / false 先部署，验收后才改 true |
| UEASYTEL_API_BASE_URL | 供应商确认的 HTTPS 根地址。不得带接口路径、查询串或用户信息。校验证书和域名，不跟随重定向 |
| UEASYTEL_ACCESS_KEY | 账号标识，必填 |
| UEASYTEL_ACCESS_SECRET | 账号签名密钥，必填，仅用于本地签名，不发送原值 |
| UEASYTEL_APP_KEY | 短信应用标识，必填，与 AccessKey 不同 |
| UEASYTEL_SENDER_ID | 可选，1–20 位英文字母或数字，确认泰国报备要求 |

- [ ] 先在授权测试环境核对 0028 → 0029 → 0030、非分片 Redis 主节点、站点策略和权限。确认商户已开目标地区验证码通道、余额和费用上限、出口 IP 白名单、Sender ID 与模板。超管在短信监控 → UEasyTel → 管理区号核对站点同步和手动禁用。测试马来西亚可手动加 +60，保存后选择发送测试短信，无需修改 TH 玩家策略。测试结束后按需禁用 +60。后台真实测试仍需有效 HTTPS。
- [ ] 检查服务器时钟同步。V2 使用 POST /api/sms/mtsend_v2、JSON、bizType=3、action=mtsend、毫秒时间戳与 SHA-256。签名使用发送的原始 JSON 字节。供应商收到的号码去掉前导 +。
- [ ] 注入变量后滚动重启 Hub。检查健康状态、Mock 路由关闭、登录可用。先在测试环境由授权号码验证受理、手机到达、一次性校验、限流及停发。明确授权后再放量。不得仅凭 HTTP 200 判断成功，code 为字符串 0 且有 messageid 才视为受理。送达回执尚未接入。
- [ ] 回滚先从 Admin 停发，再设 OTP_SMS_ENABLED=false 并滚动重启 Hub。生产禁止切回 Mock。结果未知时先查供应商控制台，不自动重发。凭据轮换先验证新值再撤销旧值。

<a id="probe"></a>
## 4. 独立 HTTP 工具边界

[本机测试工具](../../luckplay-external-hub/cmd/ueasytel-probe/main.go)仅限 APP_ENV=local。文档地址 http://api.ueasytel.com 仅供此工具使用。需要专用测试凭据、UEASYTEL_TEST_PHONE 指定的单个授权泰国测试号码与显式 -send-one-http-test 参数。它发送一条固定非验证码文本，绕过业务限额和后台停发，可能收费。HTTP 暴露号码、标识和内容，无法确认对端身份。禁止使用生产凭据或真实玩家数据。日常本地测试只用第 1 节。

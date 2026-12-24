// Admin Notification & Alert Center Prototype (S8.4 Preview)
// Scope: Admin-only internal operations & risk alerts (strictly separated from C-end player inbox).
// Features: Sticky Topbar Bell + Unread Badge + Quick Popover + Deep-Link Business Jump +
//           Per-Operator Read/Unread + Team OPEN/ACKED/RESOLVED + Mobile Quick-Triage +
//           Super-Admin 3-Lang Templates + Pluggable External Push Channels (WhatsApp/Telegram/Slack/Lark/Email).
window.PV_ADMIN_NOTIFICATIONS = (function () {
  'use strict';

  const VIEW_LABELS = {
    'tcg-packs': '典藏卡包配置',
    'tcg-stock': '卡牌库',
    'ops-oracle': '外部行情与比价',
    'ops-jobs': '后台任务调度',
    'risk-cashouts': '折现审批队列',
    'fin-overview': '资金与损益总览',
    'fin-fx': '手动汇率与通道配置',
    'ful-procurement': '采购清单',
    'ful-shipments': '发货工作台'
  };

  const ROLE_OPTIONS = [
    { code: 'SUPER_ADMIN', label: '超级管理员' },
    { code: 'SITE_OPS', label: '站点运营' },
    { code: 'RISK_APPROVER', label: '风控复核员' },
    { code: 'WAREHOUSE_OPS', label: '仓管运营' },
    { code: 'FINANCE_VIEWER', label: '财务只读' }
  ];

  const OPERATOR_OPTIONS = [
    { id: '10001', name: '管理员-A（老板/超管）', roleLabel: 'SUPER_ADMIN' },
    { id: '10002', name: '运营-B（泰国站负责人）', roleLabel: 'SITE_OPS' },
    { id: '10003', name: '风控-C（双签复核）', roleLabel: 'RISK_APPROVER' },
    { id: '10004', name: '仓配-D（主仓履约）', roleLabel: 'WAREHOUSE_OPS' },
    { id: '10005', name: '财务-E（资金对账）', roleLabel: 'FINANCE_VIEWER' }
  ];

  const CHANNEL_META = [
    { code: 'WHATSAPP', name: 'WhatsApp 商业通知', short: 'WhatsApp', badge: 'green', desc: '适合东南亚运营/老板手机实时接收熔断与大额双签提醒，点击链接进后台快捷处置' },
    { code: 'TELEGRAM', name: 'Telegram Bot 群组', short: 'Telegram', badge: 'blue', desc: '适合技术与风控值班群接收严重告警与死信提醒' },
    { code: 'SLACK', name: 'Slack Webhook（对齐 Luka）', short: 'Slack', badge: 'gray', desc: '复用 Luka 运维告警通道模式，按 5 分钟冷却防刷屏推送' },
    { code: 'LARK', name: '飞书 / Lark 机器人', short: '飞书', badge: 'blue', desc: '支持交互卡片展示告警摘要与后台深链直达' },
    { code: 'EMAIL', name: '值班邮箱告警', short: '邮件', badge: 'gray', desc: '用于日终汇总与高危审计留底（不承载敏感凭据）' }
  ];

  const QUICK_RESOLVE_PRESETS = [
    '已核对行情凭证，人工重上新版本',
    '已完成补仓并恢复卡包发售',
    '已完成复核/双签放行',
    '确认误报或已手动兜底处理'
  ];

  const SEV_META = {
    CRITICAL: { label: '严重熔断', badgeClass: 'red', dotColor: '#DC2626' },
    WARN: { label: '业务警告', badgeClass: 'amber', dotColor: '#D97706' },
    INFO: { label: '运行提示', badgeClass: 'blue', dotColor: '#2563EB' }
  };

  const STATUS_META = {
    OPEN: { label: '待处理', badgeClass: 'red' },
    ACKED: { label: '跟进中', badgeClass: 'amber' },
    RESOLVED: { label: '已解决', badgeClass: 'green' }
  };

  function buildDefaultChannels() {
    return [
      {
        code: 'WHATSAPP',
        name: 'WhatsApp 商业通知',
        provider: 'Meta WhatsApp Cloud API（Zone 3 统一出口）',
        mode: 'MOCK_SANDBOX',
        enabled: true,
        healthStatus: 'READY',
        healthError: '',
        requiredEnvVars: ['WA_CLOUD_ACCESS_TOKEN', 'WA_PHONE_NUMBER_ID', 'WA_DEFAULT_TO'],
        envConfigured: false,
        targetLabel: '泰国站核心值班群（+66 ***-***-8812 等 3 人）',
        minSeverity: 'WARN',
        endpointMasked: 'wa_phone_id: ****9421 · 走 Zone 3 External Hub 签发',
        lastTestAt: '2026-12-23 22:18（模拟送达）'
      },
      {
        code: 'TELEGRAM',
        name: 'Telegram Bot 群组',
        provider: 'Telegram Bot API（Zone 3 统一出口）',
        mode: 'MOCK_SANDBOX',
        enabled: true,
        healthStatus: 'READY',
        healthError: '',
        requiredEnvVars: ['TG_BOT_TOKEN', 'TG_CHAT_ID'],
        envConfigured: false,
        targetLabel: 'Luckplay TH Risk & Ops 告警群 (-100****319)',
        minSeverity: 'CRITICAL',
        endpointMasked: 'bot_token: ****:AAH9***（托管于 Zone 3 Secret）',
        lastTestAt: '2026-12-23 21:54（模拟送达）'
      },
      {
        code: 'SLACK',
        name: 'Slack Webhook（对齐 Luka）',
        provider: 'Slack Incoming Webhook',
        mode: 'RESERVED',
        enabled: false,
        healthStatus: 'UNAVAILABLE',
        healthError: '缺少 Zone 3 环境变量：SLACK_OPS_WEBHOOK_URL',
        requiredEnvVars: ['SLACK_OPS_WEBHOOK_URL'],
        envConfigured: false,
        targetLabel: '#ops-alerts-th（未绑定）',
        minSeverity: 'WARN',
        endpointMasked: '待 Zone 3 注入 SLACK_OPS_WEBHOOK_URL',
        lastTestAt: '尚未测试'
      },
      {
        code: 'LARK',
        name: '飞书 / Lark 机器人',
        provider: 'Lark Custom Bot Webhook + HMAC 签名',
        mode: 'RESERVED',
        enabled: false,
        healthStatus: 'UNCHECKED',
        healthError: '',
        requiredEnvVars: ['LARK_BOT_WEBHOOK_URL', 'LARK_BOT_WEBHOOK_SECRET'],
        envConfigured: false,
        targetLabel: '运营风控应急群（未绑定）',
        minSeverity: 'WARN',
        endpointMasked: '待 Zone 3 注入 LARK_BOT_WEBHOOK_*',
        lastTestAt: '尚未测试'
      },
      {
        code: 'EMAIL',
        name: '值班邮箱告警',
        provider: 'SMTP / Resend（Zone 3）',
        mode: 'RESERVED',
        enabled: false,
        healthStatus: 'UNCHECKED',
        healthError: '',
        requiredEnvVars: ['SMTP_HOST', 'SMTP_API_KEY', 'OPS_ALERT_EMAIL_TO'],
        envConfigured: false,
        targetLabel: 'ops-duty@luckplay.internal',
        minSeverity: 'CRITICAL',
        endpointMasked: '复用 S9.1 Zone 3 邮件环境变量',
        lastTestAt: '尚未测试'
      }
    ];
  }

  function buildDefaultTemplates() {
    return [
      {
        code: 'ORACLE_CRASH_STOP',
        name: '单卡行情暴跌熔断停池',
        severity: 'CRITICAL',
        targetView: 'tcg-packs',
        targetHint: '跳转至典藏卡包配置并高亮关联卡包',
        lockedEnabled: true,
        enabled: true,
        cooldownSec: 300,
        roles: ['SUPER_ADMIN', 'SITE_OPS', 'RISK_APPROVER'],
        extraOperatorIds: ['10002'],
        externalChannels: ['WHATSAPP', 'TELEGRAM'],
        vars: ['sku_code', 'sku_name', 'drop_pct', 'pack_name', 'pack_id'],
        sampleVars: {
          sku_code: 'PKM-JP-PSA10-CHARIZARD',
          sku_name: '喷火龙 ex SAR PSA10（日版）',
          drop_pct: '-34.2%',
          pack_name: '宝可梦 151 典藏红盒',
          pack_id: 'PACK-TH-001'
        },
        titleI18n: {
          'zh-Hans': '【暴跌熔断】{{sku_name}} 跌幅 {{drop_pct}}，关联卡包已硬停',
          'zh-Hant': '【暴跌熔斷】{{sku_name}} 跌幅 {{drop_pct}}，關聯卡包已硬停',
          en: '[Crash Halt] {{sku_name}} dropped {{drop_pct}} — affected pack halted'
        },
        bodyI18n: {
          'zh-Hans': 'SKU {{sku_code}} 最新五源裁决价较前价变动 {{drop_pct}}，已触发对称熔断保护。卡包「{{pack_name}}」({{pack_id}}) 已立即停售并废止 30s 宽限窗，请运营核价后人工重上。',
          'zh-Hant': 'SKU {{sku_code}} 最新五源裁決價較前價變動 {{drop_pct}}，已觸發對稱熔斷保護。卡包「{{pack_name}}」({{pack_id}}) 已立即停售並廢止 30s 寬限窗，請營運核價後人工重上。',
          en: 'SKU {{sku_code}} changed {{drop_pct}} in nightly oracle adjudication. Pack "{{pack_name}}" ({{pack_id}}) has been hard-halted with 30s grace revoked. Please review FMV before relisting.'
        }
      },
      {
        code: 'ORACLE_SURGE_HOLD',
        name: '单卡行情暴涨冻价/停先挂',
        severity: 'WARN',
        targetView: 'ops-oracle',
        targetHint: '跳转至外部行情与比价核查五源证据',
        lockedEnabled: false,
        enabled: true,
        cooldownSec: 300,
        roles: ['SUPER_ADMIN', 'SITE_OPS', 'RISK_APPROVER'],
        extraOperatorIds: [],
        externalChannels: ['WHATSAPP'],
        vars: ['sku_code', 'sku_name', 'surge_pct', 'supply_mode'],
        sampleVars: {
          sku_code: 'OP-EN-PSA10-LUFFY-MANGA',
          sku_name: '路飞漫画背景 SEC PSA10（英版）',
          surge_pct: '+38.5%',
          supply_mode: '先挂后采'
        },
        titleI18n: {
          'zh-Hans': '【暴涨防护】{{sku_name}} 涨幅 {{surge_pct}}（{{supply_mode}}）',
          'zh-Hant': '【暴漲防護】{{sku_name}} 漲幅 {{surge_pct}}（{{supply_mode}}）',
          en: '[Surge Guard] {{sku_name}} surged {{surge_pct}} ({{supply_mode}})'
        },
        bodyI18n: {
          'zh-Hans': 'SKU {{sku_code}} 较前价暴涨 {{surge_pct}}，已冻结旧核价；因该卡含「{{supply_mode}}」供货来源，已自动移出可抽池防止倒挂亏损，请前往行情台复核外部凭证。',
          'zh-Hant': 'SKU {{sku_code}} 較前價暴漲 {{surge_pct}}，已凍結舊核價；因該卡含「{{supply_mode}}」供貨來源，已自動移出可抽池防止倒掛虧損，請前往行情台覆核外部憑證。',
          en: 'SKU {{sku_code}} jumped {{surge_pct}}. Previous FMV is frozen and {{supply_mode}} pool entry is paused pending manual verification.'
        }
      },
      {
        code: 'LOW_STOCK_STOP',
        name: '现货扣空触发卡包自动下架',
        severity: 'CRITICAL',
        targetView: 'tcg-stock',
        targetHint: '跳转至卡牌库查看低库存与补货状态',
        lockedEnabled: true,
        enabled: true,
        cooldownSec: 180,
        roles: ['SUPER_ADMIN', 'SITE_OPS', 'WAREHOUSE_OPS'],
        extraOperatorIds: ['10004'],
        externalChannels: ['WHATSAPP', 'TELEGRAM'],
        vars: ['sku_code', 'sku_name', 'remain_qty', 'pack_name'],
        sampleVars: {
          sku_code: 'PKM-JP-RAW-PIKACHU-151',
          sku_name: '皮卡丘 AR 151（日版裸卡）',
          remain_qty: '0',
          pack_name: '宝可梦 151 典藏红盒'
        },
        titleI18n: {
          'zh-Hans': '【现货耗尽下架】{{sku_name}} 可售余量 {{remain_qty}}，关联卡包停售',
          'zh-Hant': '【現貨耗盡下架】{{sku_name}} 可售餘量 {{remain_qty}}，關聯卡包停售',
          en: '[Stock-Out Halt] {{sku_name}} remaining {{remain_qty}} — pack unpublished'
        },
        bodyI18n: {
          'zh-Hans': '玩家抽包命中现货 {{sku_code}} 时库存不足（当前可用 {{remain_qty}}），系统已原子回滚退款并自动停售「{{pack_name}}」，请补仓或修订卡池后重新发布。',
          'zh-Hant': '玩家抽包命中現貨 {{sku_code}} 時庫存不足（目前可用 {{remain_qty}}），系統已原子回滾退款並自動停售「{{pack_name}}」，請補倉或修訂卡池後重新發布。',
          en: 'Draw hit depleted vault SKU {{sku_code}} (available {{remain_qty}}). Order rolled back cleanly and "{{pack_name}}" has been halted.'
        }
      },
      {
        code: 'STRATEGY_A_UNSOLVABLE',
        name: '策略 A 夜间切版无解告警',
        severity: 'CRITICAL',
        targetView: 'tcg-packs',
        targetHint: '跳转至典藏卡包配置调整档位与售价',
        lockedEnabled: true,
        enabled: true,
        cooldownSec: 600,
        roles: ['SUPER_ADMIN', 'SITE_OPS'],
        extraOperatorIds: [],
        externalChannels: ['WHATSAPP', 'TELEGRAM'],
        vars: ['pack_id', 'pack_name', 'reason'],
        sampleVars: {
          pack_id: 'PACK-TH-003',
          pack_name: '海贼王新世界顶配盲盒',
          reason: '保底档成本高于 5.5% 毛利地板目标期望成本'
        },
        titleI18n: {
          'zh-Hans': '【切版无解】卡包「{{pack_name}}」无法满足 5.5% 毛利地板',
          'zh-Hant': '【切版無解】卡包「{{pack_name}}」無法滿足 5.5% 毛利地板',
          en: '[Strategy A Unsolvable] Pack "{{pack_name}}" failed 5.5% margin floor'
        },
        bodyI18n: {
          'zh-Hans': '夜间自动配平卡包 {{pack_id}} 失败，原因：{{reason}}。系统已拒绝产出新版本并保持原停售/隔离状态，请人工调整售价或替换保底卡。',
          'zh-Hant': '夜間自動配平卡包 {{pack_id}} 失敗，原因：{{reason}}。系統已拒絕產出新版本並維持隔離狀態，請人工調整售價或替換保底卡。',
          en: 'Nightly Strategy A rebalance failed for {{pack_id}} ({{reason}}). No invalid pool hash was published.'
        }
      },
      {
        code: 'PACK_AUTO_UNPUBLISHED',
        name: '卡包异常/人工紧急下架通知',
        severity: 'WARN',
        targetView: 'tcg-packs',
        targetHint: '跳转至典藏卡包配置核对下架原因',
        lockedEnabled: false,
        enabled: true,
        cooldownSec: 120,
        roles: ['SUPER_ADMIN', 'SITE_OPS'],
        extraOperatorIds: [],
        externalChannels: ['WHATSAPP'],
        vars: ['pack_id', 'pack_name', 'operator_name', 'reason'],
        sampleVars: {
          pack_id: 'PACK-TH-002',
          pack_name: '宝可梦闪耀伊布礼盒',
          operator_name: '运营-B',
          reason: '封套素材待替换，暂停发售'
        },
        titleI18n: {
          'zh-Hans': '【卡包下架】「{{pack_name}}」已停售（操作人：{{operator_name}}）',
          'zh-Hant': '【卡包下架】「{{pack_name}}」已停售（操作人：{{operator_name}}）',
          en: '[Pack Unpublished] "{{pack_name}}" taken offline by {{operator_name}}'
        },
        bodyI18n: {
          'zh-Hans': '卡包 {{pack_id}} 已从前台下架停售，原因：{{reason}}。历史抽卡快照与公平验真凭证继续永久保留。',
          'zh-Hant': '卡包 {{pack_id}} 已從前台下架停售，原因：{{reason}}。歷史抽卡快照與公平驗真憑證繼續永久保留。',
          en: 'Pack {{pack_id}} was unpublished ({{reason}}). Historical draw snapshots and fairness proofs remain intact.'
        }
      },
      {
        code: 'EVENT_DEAD_LETTER',
        name: '异步事件重试耗尽进入死信',
        severity: 'WARN',
        targetView: 'ops-jobs',
        targetHint: '跳转至后台任务与事件运维排查重试',
        lockedEnabled: false,
        enabled: true,
        cooldownSec: 300,
        roles: ['SUPER_ADMIN', 'SITE_OPS', 'FINANCE_VIEWER'],
        extraOperatorIds: [],
        externalChannels: ['TELEGRAM'],
        vars: ['event_type', 'business_no', 'consumer_name'],
        sampleVars: {
          event_type: 'PACK_DRAWN',
          business_no: 'DRW-20261223-00419',
          consumer_name: '小时宽表统计消费者'
        },
        titleI18n: {
          'zh-Hans': '【事件死信】{{event_type}}（{{business_no}}）3 次重试失败',
          'zh-Hant': '【事件死信】{{event_type}}（{{business_no}}）3 次重試失敗',
          en: '[Event Dead Letter] {{event_type}} ({{business_no}}) failed 3 retries'
        },
        bodyI18n: {
          'zh-Hans': '消费者 {{consumer_name}} 处理单号 {{business_no}} 连续 3 次自动重试失败，已转入死信队列。请排查根因后发起手动重试。',
          'zh-Hant': '消費者 {{consumer_name}} 處理單號 {{business_no}} 連續 3 次自動重試失敗，已轉入死信佇列。請排查根因後發起手動重試。',
          en: 'Consumer {{consumer_name}} exhausted 3 retries for {{business_no}} and moved to DEAD_LETTER.'
        }
      },
      {
        code: 'COVER_RATIO_LOW',
        name: '资金偿付覆盖率跌破 110% 警报',
        severity: 'CRITICAL',
        targetView: 'fin-overview',
        targetHint: '跳转至资金与损益总览查看分轨 Cover',
        lockedEnabled: true,
        enabled: true,
        cooldownSec: 300,
        roles: ['SUPER_ADMIN', 'FINANCE_VIEWER', 'RISK_APPROVER'],
        extraOperatorIds: ['10005'],
        externalChannels: ['WHATSAPP', 'TELEGRAM'],
        vars: ['rail', 'cover_pct', 'site_code'],
        sampleVars: {
          rail: 'USDT 轨道',
          cover_pct: '108.4%',
          site_code: 'TH'
        },
        titleI18n: {
          'zh-Hans': '【偿付红线】{{site_code}} 站 {{rail}} 覆盖率降至 {{cover_pct}}',
          'zh-Hant': '【償付紅線】{{site_code}} 站 {{rail}} 覆蓋率降至 {{cover_pct}}',
          en: '[Solvency Alert] {{site_code}} {{rail}} cover dropped to {{cover_pct}}'
        },
        bodyI18n: {
          'zh-Hans': '{{site_code}} 站 {{rail}} 当前偿付覆盖率为 {{cover_pct}}，已低于 110% Top-0 安全底线。系统已自动挂起新折现出款，请财务立即核查准备金并注资。',
          'zh-Hant': '{{site_code}} 站 {{rail}} 目前償付覆蓋率為 {{cover_pct}}，已低於 110% Top-0 安全底線。系統已自動掛起新折現出款，請財務立即核查準備金並注資。',
          en: '{{site_code}} {{rail}} cover ratio is {{cover_pct}} (<110% invariant). New payouts on this rail are held pending treasury top-up.'
        }
      },
      {
        code: 'CASHOUT_2ND_SIGN_PENDING',
        name: '大额折现待双签复核提醒',
        severity: 'WARN',
        targetView: 'risk-cashouts',
        targetHint: '跳转至折现审批队列完成第二签',
        lockedEnabled: false,
        enabled: true,
        cooldownSec: 300,
        roles: ['SUPER_ADMIN', 'RISK_APPROVER', 'FINANCE_VIEWER'],
        extraOperatorIds: [],
        externalChannels: ['WHATSAPP'],
        vars: ['order_no', 'amount_display', 'first_signer'],
        sampleVars: {
          order_no: 'SB-TH-20261223-018',
          amount_display: '฿ 48,500',
          first_signer: '风控-C'
        },
        titleI18n: {
          'zh-Hans': '【待双签】大额折现单 {{order_no}}（{{amount_display}}）等待复核',
          'zh-Hant': '【待雙簽】大額折現單 {{order_no}}（{{amount_display}}）等待覆核',
          en: '[2nd Sign Pending] Cashout {{order_no}} ({{amount_display}}) awaiting co-sign'
        },
        bodyI18n: {
          'zh-Hans': '折现单 {{order_no}} 金额 {{amount_display}} 已由 {{first_signer}} 完成初审一签，正等待另一位有权限管理员执行双签放行。',
          'zh-Hant': '折現單 {{order_no}} 金額 {{amount_display}} 已由 {{first_signer}} 完成初審一簽，正等待另一位有權限管理員執行雙簽放行。',
          en: 'Cashout order {{order_no}} ({{amount_display}}) passed 1st approval by {{first_signer}} and requires a second distinct signer.'
        }
      },
      {
        code: 'SHORTAGE_COMPENSATION_OPEN',
        name: '履约缺货待赔付/退差提醒',
        severity: 'INFO',
        targetView: 'ful-procurement',
        targetHint: '跳转至采购清单处理缺货赔付单',
        lockedEnabled: false,
        enabled: true,
        cooldownSec: 600,
        roles: ['SUPER_ADMIN', 'WAREHOUSE_OPS', 'FINANCE_VIEWER'],
        extraOperatorIds: [],
        externalChannels: [],
        vars: ['parcel_no', 'sku_name', 'comp_amount'],
        sampleVars: {
          parcel_no: 'SHP-TH-88412',
          sku_name: '奇树 SAR（日版裸卡）',
          comp_amount: '฿ 3,200'
        },
        titleI18n: {
          'zh-Hans': '【缺货赔付】包裹 {{parcel_no}} 触发 100% 现金赔付（{{comp_amount}}）',
          'zh-Hant': '【缺貨賠付】包裹 {{parcel_no}} 觸發 100% 現金賠付（{{comp_amount}}）',
          en: '[Shortage Comp] Parcel {{parcel_no}} queued for {{comp_amount}} cash payout'
        },
        bodyI18n: {
          'zh-Hans': '包裹 {{parcel_no}} 中先挂卡「{{sku_name}}」采购缺货，已自动生成应付赔付单 {{comp_amount}} 并进入出款审核队列，请同步跟进剩余卡牌发运。',
          'zh-Hant': '包裹 {{parcel_no}} 中先掛卡「{{sku_name}}」採購缺貨，已自動生成應付賠付單 {{comp_amount}} 並進入出款審核佇列，請同步跟進剩餘卡牌發運。',
          en: 'Pre-order SKU "{{sku_name}}" in parcel {{parcel_no}} is short. Cash compensation {{comp_amount}} has been queued.'
        }
      }
    ];
  }

  function buildInitialAlerts() {
    return [
      {
        id: 'NTF-9001',
        siteCode: 'TH',
        templateCode: 'ORACLE_CRASH_STOP',
        severity: 'CRITICAL',
        refType: 'PACK',
        refId: 'PACK-TH-001',
        refLabel: '宝可梦 151 典藏红盒',
        vars: {
          sku_code: 'PKM-JP-PSA10-CHARIZARD',
          sku_name: '喷火龙 ex SAR PSA10（日版）',
          drop_pct: '-34.2%',
          pack_name: '宝可梦 151 典藏红盒',
          pack_id: 'PACK-TH-001'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' },
          { channel: 'WHATSAPP', status: 'MOCK_SENT' },
          { channel: 'TELEGRAM', status: 'MOCK_SENT' }
        ],
        status: 'OPEN',
        readByMe: false,
        handlerName: '',
        resolveNote: '',
        createdAt: '2026-12-23 22:18',
        relativeTime: '6 分钟前'
      },
      {
        id: 'NTF-9002',
        siteCode: 'TH',
        templateCode: 'LOW_STOCK_STOP',
        severity: 'CRITICAL',
        refType: 'SKU',
        refId: 'PKM-JP-RAW-PIKACHU-151',
        refLabel: '皮卡丘 AR 151（日版裸卡）',
        vars: {
          sku_code: 'PKM-JP-RAW-PIKACHU-151',
          sku_name: '皮卡丘 AR 151（日版裸卡）',
          remain_qty: '0',
          pack_name: '宝可梦 151 典藏红盒'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' },
          { channel: 'WHATSAPP', status: 'MOCK_SENT' },
          { channel: 'TELEGRAM', status: 'MOCK_SENT' }
        ],
        status: 'OPEN',
        readByMe: false,
        handlerName: '',
        resolveNote: '',
        createdAt: '2026-12-23 21:54',
        relativeTime: '30 分钟前'
      },
      {
        id: 'NTF-9003',
        siteCode: 'TH',
        templateCode: 'CASHOUT_2ND_SIGN_PENDING',
        severity: 'WARN',
        refType: 'CASHOUT',
        refId: 'SB-TH-20261223-018',
        refLabel: 'SB-TH-20261223-018',
        vars: {
          order_no: 'SB-TH-20261223-018',
          amount_display: '฿ 48,500',
          first_signer: '风控-C'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' },
          { channel: 'WHATSAPP', status: 'MOCK_SENT' }
        ],
        status: 'OPEN',
        readByMe: false,
        handlerName: '',
        resolveNote: '',
        createdAt: '2026-12-23 21:20',
        relativeTime: '1 小时前'
      },
      {
        id: 'NTF-9004',
        siteCode: 'TH',
        templateCode: 'ORACLE_SURGE_HOLD',
        severity: 'WARN',
        refType: 'SKU',
        refId: 'OP-EN-PSA10-LUFFY-MANGA',
        refLabel: '路飞漫画背景 SEC PSA10',
        vars: {
          sku_code: 'OP-EN-PSA10-LUFFY-MANGA',
          sku_name: '路飞漫画背景 SEC PSA10（英版）',
          surge_pct: '+38.5%',
          supply_mode: '先挂后采'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' },
          { channel: 'WHATSAPP', status: 'COOLDOWN_DEDUPED' }
        ],
        status: 'ACKED',
        readByMe: false,
        handlerName: '运营-B',
        resolveNote: '',
        createdAt: '2026-12-23 20:42',
        relativeTime: '2 小时前'
      },
      {
        id: 'NTF-9005',
        siteCode: 'TH',
        templateCode: 'EVENT_DEAD_LETTER',
        severity: 'WARN',
        refType: 'EVENT',
        refId: 'DRW-20261223-00419',
        refLabel: 'DRW-20261223-00419',
        vars: {
          event_type: 'PACK_DRAWN',
          business_no: 'DRW-20261223-00419',
          consumer_name: '小时宽表统计消费者'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' },
          { channel: 'TELEGRAM', status: 'MOCK_SENT' }
        ],
        status: 'OPEN',
        readByMe: true,
        handlerName: '',
        resolveNote: '',
        createdAt: '2026-12-23 19:15',
        relativeTime: '3 小时前'
      },
      {
        id: 'NTF-9006',
        siteCode: 'TH',
        templateCode: 'PACK_AUTO_UNPUBLISHED',
        severity: 'WARN',
        refType: 'PACK',
        refId: 'PACK-TH-002',
        refLabel: '宝可梦闪耀伊布礼盒',
        vars: {
          pack_id: 'PACK-TH-002',
          pack_name: '宝可梦闪耀伊布礼盒',
          operator_name: '运营-B',
          reason: '封套素材待替换，暂停发售'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' },
          { channel: 'WHATSAPP', status: 'MOCK_SENT' }
        ],
        status: 'RESOLVED',
        readByMe: true,
        handlerName: '运营-B',
        resolveNote: '已换新封套并发布 v4 重新上架',
        createdAt: '2026-12-23 17:30',
        relativeTime: '5 小时前'
      },
      {
        id: 'NTF-9007',
        siteCode: 'TH',
        templateCode: 'SHORTAGE_COMPENSATION_OPEN',
        severity: 'INFO',
        refType: 'PARCEL',
        refId: 'SHP-TH-88412',
        refLabel: 'SHP-TH-88412',
        vars: {
          parcel_no: 'SHP-TH-88412',
          sku_name: '奇树 SAR（日版裸卡）',
          comp_amount: '฿ 3,200'
        },
        dispatches: [
          { channel: 'IN_APP', status: 'SENT' }
        ],
        status: 'ACKED',
        readByMe: true,
        handlerName: '仓配-D',
        resolveNote: '',
        createdAt: '2026-12-23 15:10',
        relativeTime: '7 小时前'
      }
    ];
  }

  function ensureStore(state) {
    if (!state._notifStore) {
      state._notifStore = {
        templates: buildDefaultTemplates(),
        channels: buildDefaultChannels(),
        alerts: buildInitialAlerts(),
        popoverOpen: false,
        popoverTab: 'unread',
        pageTab: 'inbox',
        filterSev: 'ALL',
        filterStatus: 'ALL',
        filterRead: 'ALL',
        searchQuery: '',
        editingTemplateCode: '',
        editLang: 'zh-Hans',
        editDraft: null,
        editConfirmStep: false,
        editingChannelCode: '',
        channelEditDraft: null,
        channelConfirmStep: false,
        togglingChannelCode: '',
        resolvingAlertId: '',
        resolveDraftNote: '',
        mobilePreviewAlertId: '',
        mobilePreviewChannel: 'WHATSAPP',
        jumpBanner: null,
        toast: '',
        toastType: 'info',
        simSeq: 1
      };
    }
    return state._notifStore;
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function interpolate(tpl, vars) {
    return String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, function (_, k) {
      return vars && vars[k] != null ? String(vars[k]) : '{{' + k + '}}';
    });
  }

  function getTemplate(store, code) {
    return store.templates.find(function (t) { return t.code === code; }) || store.templates[0];
  }

  function channelShortName(code) {
    if (code === 'IN_APP') return '站内';
    const found = CHANNEL_META.find(function (c) { return c.code === code; });
    return found ? found.short : code;
  }

  function renderDispatchPills(dispatches) {
    if (!dispatches || dispatches.length === 0) return '';
    return dispatches.map(function (d) {
      const name = channelShortName(d.channel);
      if (d.status === 'SENT') return `<span class="luka-ch-pill is-ok">${esc(name)} ✓</span>`;
      if (d.status === 'MOCK_SENT') return `<span class="luka-ch-pill is-wa">${esc(name)} 已推(模拟)</span>`;
      if (d.status === 'COOLDOWN_DEDUPED') return `<span class="luka-ch-pill is-muted">${esc(name)} 冷却合并</span>`;
      return `<span class="luka-ch-pill is-muted">${esc(name)} 待接入</span>`;
    }).join('');
  }

  function renderAlertCopy(store, alert, lang) {
    const tpl = getTemplate(store, alert.templateCode);
    const loc = (lang === 'en' || lang === 'zh-Hant') ? lang : 'zh-Hans';
    const titleTpl = (tpl && tpl.titleI18n && (tpl.titleI18n[loc] || tpl.titleI18n['zh-Hans'])) || alert.templateCode;
    const bodyTpl = (tpl && tpl.bodyI18n && (tpl.bodyI18n[loc] || tpl.bodyI18n['zh-Hans'])) || '';
    return {
      title: interpolate(titleTpl, alert.vars),
      body: interpolate(bodyTpl, alert.vars),
      targetView: tpl ? tpl.targetView : 'ops-notifications',
      targetLabel: tpl ? (VIEW_LABELS[tpl.targetView] || tpl.targetView) : '通知中心',
      tplName: tpl ? tpl.name : alert.templateCode
    };
  }

  function getCounts(state) {
    const store = ensureStore(state);
    let unread = 0;
    let criticalOpen = 0;
    let acked = 0;
    let resolved = 0;
    for (const a of store.alerts) {
      if (!a.readByMe) unread++;
      if (a.severity === 'CRITICAL' && a.status === 'OPEN') criticalOpen++;
      if (a.status === 'ACKED') acked++;
      if (a.status === 'RESOLVED') resolved++;
    }
    return { unread: unread, criticalOpen: criticalOpen, acked: acked, resolved: resolved, total: store.alerts.length };
  }

  function renderTopbarBell(state) {
    const store = ensureStore(state);
    const counts = getCounts(state);
    const lang = state.adminLang || 'zh-Hans';
    const hasCrit = counts.criticalOpen > 0;
    const badgeCls = hasCrit ? 'is-critical' : 'is-warn';

    let popoverHtml = '';
    if (store.popoverOpen) {
      const list = store.alerts.filter(function (a) {
        if (store.popoverTab === 'unread') return !a.readByMe;
        if (store.popoverTab === 'critical') return a.severity === 'CRITICAL' && a.status !== 'RESOLVED';
        return true;
      }).slice(0, 6);

      popoverHtml = `<div class="luka-notif-popover" id="luka-notif-popover" role="dialog" aria-label="系统通知与告警">
        <div class="luka-notif-pop-head">
          <div style="display:flex;align-items:center;gap:6px">
            <strong>系统通知中心</strong>
            ${counts.criticalOpen > 0 ? `<span class="l-badge red">${counts.criticalOpen} 条严重待处理</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            <button type="button" class="luka-btn sm" data-notif-action="mark-all-read" ${counts.unread === 0 ? 'disabled' : ''}>全部已读</button>
            <button type="button" class="luka-icon-btn" style="width:26px;height:26px" data-notif-action="close-popover" aria-label="关闭通知弹窗">✕</button>
          </div>
        </div>
        <div class="luka-notif-pop-tabs">
          <button type="button" class="luka-notif-tab ${store.popoverTab === 'unread' ? 'active' : ''}" data-notif-ptab="unread">未读 (${counts.unread})</button>
          <button type="button" class="luka-notif-tab ${store.popoverTab === 'critical' ? 'active' : ''}" data-notif-ptab="critical">严重熔断 (${counts.criticalOpen})</button>
          <button type="button" class="luka-notif-tab ${store.popoverTab === 'all' ? 'active' : ''}" data-notif-ptab="all">全部 (${counts.total})</button>
        </div>
        <div class="luka-notif-pop-list">
          ${list.length === 0 ? `<div class="luka-notif-empty">当前分类下暂无通知 🎉</div>` : list.map(function (a) {
            const copy = renderAlertCopy(store, a, lang);
            const sev = SEV_META[a.severity] || SEV_META.INFO;
            const st = STATUS_META[a.status] || STATUS_META.OPEN;
            return `<div class="luka-notif-item ${a.readByMe ? 'is-read' : 'is-unread'}" data-notif-jump="${esc(a.id)}">
              <div class="luka-notif-item-top">
                <span style="display:inline-flex;align-items:center;gap:6px;min-width:0">
                  <span class="luka-notif-dot ${a.readByMe ? 'read' : ''}" style="background:${a.readByMe ? '#D4D4D4' : sev.dotColor}"></span>
                  <span class="l-badge ${sev.badgeClass}">${sev.label}</span>
                  <span class="l-badge ${st.badgeClass}">${st.label}</span>
                </span>
                <span class="luka-notif-time">${esc(a.relativeTime)}</span>
              </div>
              <div class="luka-notif-title">${esc(copy.title)}</div>
              <div class="luka-notif-body">${esc(copy.body)}</div>
              <div class="luka-notif-foot">
                <span style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap">${renderDispatchPills(a.dispatches)}</span>
                <span class="luka-notif-jump-cta">去${esc(copy.targetLabel)} →</span>
              </div>
            </div>`;
          }).join('')}
        </div>
        <div class="luka-notif-pop-foot">
          <button type="button" class="luka-btn sm" data-notif-action="simulate-crash">⚡ 模拟熔断+手机推</button>
          <button type="button" class="luka-btn primary sm" data-notif-action="open-center">进入通知中心与通道配置 →</button>
        </div>
      </div>`;
    }

    return `<div class="luka-bell-wrap" id="luka-bell-wrap">
      <button type="button" class="luka-bell-btn ${hasCrit ? 'has-critical' : ''}" id="luka-bell-btn" aria-label="打开通知中心" aria-expanded="${store.popoverOpen ? 'true' : 'false'}" title="系统通知与风控告警">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
        </svg>
        ${counts.unread > 0 ? `<span class="luka-bell-badge num ${badgeCls}">${counts.unread > 99 ? '99+' : counts.unread}</span>` : ''}
      </button>
      ${popoverHtml}
    </div>`;
  }

  function renderJumpBanner(state, currentView) {
    const store = ensureStore(state);
    const jb = store.jumpBanner;
    if (!jb || jb.targetView !== currentView) return '';
    const sev = SEV_META[jb.severity] || SEV_META.INFO;
    return `<div class="luka-jump-banner ${jb.severity === 'CRITICAL' ? 'is-critical' : ''}" role="status">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0">
        <span class="l-badge ${sev.badgeClass}">${sev.label}</span>
        <strong>已从通知定位关联对象：</strong>
        <code class="luka-mono" style="background:rgba(0,0,0,0.06);padding:1px 6px;border-radius:5px">${esc(jb.refId)}</code>
        <span style="color:#404040">${esc(jb.title)}</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
        <button type="button" class="luka-btn sm" data-notif-action="back-to-center">返回通知中心</button>
        <button type="button" class="luka-icon-btn" style="width:26px;height:26px" data-notif-action="dismiss-banner" aria-label="关闭提示">✕</button>
      </div>
    </div>`;
  }

  function renderInboxTab(store, state) {
    const lang = state.adminLang || 'zh-Hans';
    const counts = getCounts(state);
    const q = (store.searchQuery || '').trim().toLowerCase();

    const filtered = store.alerts.filter(function (a) {
      if (store.filterSev !== 'ALL' && a.severity !== store.filterSev) return false;
      if (store.filterStatus !== 'ALL' && a.status !== store.filterStatus) return false;
      if (store.filterRead === 'UNREAD' && a.readByMe) return false;
      if (store.filterRead === 'READ' && !a.readByMe) return false;
      if (q) {
        const copy = renderAlertCopy(store, a, lang);
        const hay = (a.id + ' ' + a.refId + ' ' + a.templateCode + ' ' + copy.title + ' ' + copy.body).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    return `<div class="luka-kpi-grid">
      <div class="luka-kpi-card">
        <div class="luka-kpi-label">我的未读通知</div>
        <div class="luka-kpi-val num" style="color:${counts.unread > 0 ? '#D97706' : '#171717'}">${counts.unread}</div>
        <div class="luka-kpi-sub">管理员个人维度独立计数</div>
      </div>
      <div class="luka-kpi-card">
        <div class="luka-kpi-label">待处理严重熔断</div>
        <div class="luka-kpi-val num" style="color:${counts.criticalOpen > 0 ? '#DC2626' : '#16A34A'}">${counts.criticalOpen}</div>
        <div class="luka-kpi-sub">同步外推 WhatsApp / Telegram</div>
      </div>
      <div class="luka-kpi-card">
        <div class="luka-kpi-label">团队跟进中</div>
        <div class="luka-kpi-val num">${counts.acked}</div>
        <div class="luka-kpi-sub">手机点链接进来一键认领防撞车</div>
      </div>
      <div class="luka-kpi-card">
        <div class="luka-kpi-label">已解决归档</div>
        <div class="luka-kpi-val num" style="color:#16A34A">${counts.resolved}</div>
        <div class="luka-kpi-sub">保留处理人、时间与闭环备注</div>
      </div>
    </div>

    <div class="luka-card">
      <div class="luka-notif-filter-bar">
        <select class="luka-select" id="notif-filter-sev" aria-label="按级别筛选">
          <option value="ALL" ${store.filterSev === 'ALL' ? 'selected' : ''}>全部级别</option>
          <option value="CRITICAL" ${store.filterSev === 'CRITICAL' ? 'selected' : ''}>严重熔断</option>
          <option value="WARN" ${store.filterSev === 'WARN' ? 'selected' : ''}>业务警告</option>
          <option value="INFO" ${store.filterSev === 'INFO' ? 'selected' : ''}>运行提示</option>
        </select>
        <select class="luka-select" id="notif-filter-status" aria-label="按处理状态筛选">
          <option value="ALL" ${store.filterStatus === 'ALL' ? 'selected' : ''}>全部处理状态</option>
          <option value="OPEN" ${store.filterStatus === 'OPEN' ? 'selected' : ''}>待处理</option>
          <option value="ACKED" ${store.filterStatus === 'ACKED' ? 'selected' : ''}>跟进中</option>
          <option value="RESOLVED" ${store.filterStatus === 'RESOLVED' ? 'selected' : ''}>已解决</option>
        </select>
        <select class="luka-select" id="notif-filter-read" aria-label="按已读筛选">
          <option value="ALL" ${store.filterRead === 'ALL' ? 'selected' : ''}>全部阅读态</option>
          <option value="UNREAD" ${store.filterRead === 'UNREAD' ? 'selected' : ''}>仅看未读</option>
          <option value="READ" ${store.filterRead === 'READ' ? 'selected' : ''}>已读</option>
        </select>
        <input type="search" class="luka-input" id="notif-search-input" style="flex:1;min-width:200px" placeholder="搜卡包号 / SKU / 单号 / 通知关键词…" value="${esc(store.searchQuery)}">
        <button type="button" class="luka-btn" data-notif-action="mark-all-read" ${counts.unread === 0 ? 'disabled' : ''}>全部标为已读</button>
      </div>

      ${filtered.length === 0 ? `<div class="luka-notif-empty" style="padding:36px 12px">没有符合筛选条件的通知记录。</div>` : `<div class="luka-notif-cards">
        ${filtered.map(function (a) {
          const copy = renderAlertCopy(store, a, lang);
          const sev = SEV_META[a.severity] || SEV_META.INFO;
          const st = STATUS_META[a.status] || STATUS_META.OPEN;
          return `<article class="luka-notif-row ${a.readByMe ? 'is-read' : 'is-unread'}">
            <div class="luka-notif-row-main">
              <div class="luka-notif-row-meta">
                <span class="luka-notif-dot ${a.readByMe ? 'read' : ''}" style="background:${a.readByMe ? '#D4D4D4' : sev.dotColor}" title="${a.readByMe ? '已读' : '未读'}"></span>
                <span class="l-badge ${sev.badgeClass}">${sev.label}</span>
                <span class="l-badge ${st.badgeClass}">${st.label}${a.handlerName ? ' · ' + esc(a.handlerName) : ''}</span>
                <span class="l-badge gray">${esc(a.siteCode)} 站</span>
                <code class="luka-mono" style="font-size:12px;color:#525252">${esc(a.refId)}</code>
                <span style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap">${renderDispatchPills(a.dispatches)}</span>
                <span style="font-size:12px;color:#737373;margin-left:auto">${esc(a.createdAt)}（${esc(a.relativeTime)}）</span>
              </div>
              <h3 class="luka-notif-row-title">${esc(copy.title)}</h3>
              <p class="luka-notif-row-body">${esc(copy.body)}</p>
              ${a.resolveNote ? `<div class="luka-notif-resolve-note">处理闭环备注：${esc(a.resolveNote)}</div>` : ''}
            </div>
            <div class="luka-notif-row-actions">
              <button type="button" class="luka-btn primary sm" data-notif-jump="${esc(a.id)}">去${esc(copy.targetLabel)} →</button>
              ${a.status === 'OPEN' ? `<button type="button" class="luka-btn sm" data-notif-ack="${esc(a.id)}">我来跟进</button>` : ''}
              ${a.status !== 'RESOLVED' ? `<button type="button" class="luka-btn sm" data-notif-open-resolve="${esc(a.id)}">快捷解决</button>` : ''}
              <button type="button" class="luka-btn sm" data-notif-mobile-preview="${esc(a.id)}" title="查看手机端收到的 WhatsApp 推送样式">📱 手机推送预览</button>
              <button type="button" class="luka-btn sm" data-notif-toggle-read="${esc(a.id)}">${a.readByMe ? '标为未读' : '标为已读'}</button>
            </div>
          </article>`;
        }).join('')}
      </div>`}
    </div>`;
  }

  function renderTemplatesTab(store) {
    return `<div class="luka-card" style="background:#F8FAFC;border-color:#DBEAFE">
      <div style="font-size:0.84rem;color:#1E3A8A;line-height:1.55">
        <strong>超管模板管理规则：</strong>系统已预置 9 套高频业务与风控告警模板。<strong>事件编码与业务跳转目标页由系统锁定只读</strong>（防配错跳空页）；超管可维护三语标题/正文、防刷冷却时长、可见角色，以及勾选需要同步推送的<strong>外部手机通道（如 WhatsApp / Telegram / Slack）</strong>。严重熔断类模板强制开启，不可关闭。
      </div>
    </div>

    <div class="luka-card" style="padding:0;overflow:hidden">
      <div class="luka-table-wrap">
        <table class="luka-table">
          <thead>
            <tr>
              <th>模板名称 / 编码</th>
              <th>告警级别</th>
              <th>预设跳转页（只读）</th>
              <th>触达通道（站内 + 外部）</th>
              <th>防刷冷却</th>
              <th>通知人群（角色 + 指定人）</th>
              <th>状态</th>
              <th style="text-align:right">操作</th>
            </tr>
          </thead>
          <tbody>
            ${store.templates.map(function (tpl) {
              const sev = SEV_META[tpl.severity] || SEV_META.INFO;
              const roleLabels = tpl.roles.map(function (rc) {
                const found = ROLE_OPTIONS.find(function (r) { return r.code === rc; });
                return found ? found.label : rc;
              }).join('、');
              const extPills = (tpl.externalChannels || []).map(function (ch) {
                return `<span class="luka-ch-pill is-wa">${esc(channelShortName(ch))}</span>`;
              }).join('');
              const extraCount = (tpl.extraOperatorIds || []).length;
              return `<tr>
                <td>
                  <div style="font-weight:700;color:#171717">${esc(tpl.name)}</div>
                  <code class="luka-mono" style="font-size:11.5px;color:#737373">${esc(tpl.code)}</code>
                </td>
                <td><span class="l-badge ${sev.badgeClass}">${sev.label}</span></td>
                <td><span class="l-badge gray">🔒 ${esc(VIEW_LABELS[tpl.targetView] || tpl.targetView)}</span></td>
                <td>
                  <div style="display:flex;flex-wrap:wrap;gap:4px">
                    <span class="luka-ch-pill is-ok">站内必达</span>
                    ${extPills || '<span class="luka-ch-pill is-muted">仅站内</span>'}
                  </div>
                </td>
                <td class="luka-num-nowrap">${tpl.cooldownSec} 秒</td>
                <td style="max-width:210px;font-size:12px;color:#404040">
                  <div>${esc(roleLabels)}</div>
                  ${extraCount > 0 ? `<div style="color:#1D4ED8;margin-top:2px">+ 指定抄送 ${extraCount} 人</div>` : ''}
                </td>
                <td>
                  ${tpl.lockedEnabled
                    ? `<span class="l-badge green">强制开启 🔒</span>`
                    : (tpl.enabled ? `<span class="l-badge green">已启用</span>` : `<span class="l-badge gray">已停用</span>`)}
                </td>
                <td style="text-align:right;white-space:nowrap">
                  <button type="button" class="luka-btn sm" data-notif-edit-tpl="${esc(tpl.code)}">编辑模板</button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function renderChannelsTab(store) {
    return `<div class="luka-card" style="background:#F0FDF4;border-color:#BBF7D0">
      <div style="font-size:0.84rem;color:#14532D;line-height:1.58">
        <strong>外部通道安全边界与运维管理（吸收 Luka 冷却防刷 + Zone 3 密钥隔离）：</strong>
        所有 <strong>API Key / Bot Token / Webhook URL 凭据固定托管于 Zone 3 环境变量/密钥库</strong>，严禁落数据库、后台不可见也不可修改；超管在后台仅维护<strong>启用/停用开关、运行模式、最低外推级别与接收组别名</strong>（均需二次确认并记审计）。<br>
        <strong>手机安全红线：</strong>外推消息<strong>零玩家明文 PII、零免登操作口令</strong>，仅带脱敏摘要与后台深链，点开经登录鉴权后即可在站内快捷处置。
      </div>
    </div>

    <div class="luka-card" style="padding:0;overflow:hidden">
      <div class="luka-table-wrap">
        <table class="luka-table">
          <thead>
            <tr>
              <th>外部推送通道</th>
              <th>Zone 3 凭据与安全边界（只读）</th>
              <th>运行模式</th>
              <th>启用与健康态（含失败原因）</th>
              <th>接收群组 / 值班人（脱敏）</th>
              <th>最低外推级别</th>
              <th style="text-align:right">操作</th>
            </tr>
          </thead>
          <tbody>
            ${store.channels.map(function (ch) {
              const modeBadge = ch.mode === 'LIVE'
                ? `<span class="l-badge green">实网推送</span>`
                : (ch.mode === 'MOCK_SANDBOX'
                  ? `<span class="l-badge blue">模拟演练</span>`
                  : `<span class="l-badge gray">预留待接入</span>`);
              const healthBadge = ch.healthStatus === 'UNAVAILABLE'
                ? `<span class="l-badge red">不可用</span>`
                : (ch.enabled ? `<span class="l-badge green">已启用 · 可用</span>` : `<span class="l-badge gray">已停用</span>`);
              const sevMeta = SEV_META[ch.minSeverity] || SEV_META.WARN;
              return `<tr>
                <td>
                  <div style="font-weight:700;color:#171717">${esc(ch.name)}</div>
                  <code class="luka-mono" style="font-size:11.5px;color:#737373">${esc(ch.code)}</code>
                </td>
                <td style="font-size:12px;color:#404040">
                  <div>🔒 ${esc(ch.provider)}</div>
                  <div style="color:#737373;margin-top:2px">${esc(ch.endpointMasked)}</div>
                </td>
                <td>${modeBadge}</td>
                <td style="max-width:230px">
                  <div>${healthBadge}</div>
                  ${ch.healthError ? `<div style="font-size:11.5px;color:#B91C1C;margin-top:3px;line-height:1.35">${esc(ch.healthError)}</div>` : ''}
                </td>
                <td style="font-size:12.5px;color:#171717">
                  <div>${esc(ch.targetLabel)}</div>
                  <div style="font-size:11px;color:#737373;margin-top:2px">最近测试：${esc(ch.lastTestAt)}</div>
                </td>
                <td><span class="l-badge ${sevMeta.badgeClass}">≥ ${sevMeta.label}</span></td>
                <td style="text-align:right;white-space:nowrap">
                  <div style="display:inline-flex;gap:6px">
                    <button type="button" class="luka-btn sm" data-notif-probe-ch="${esc(ch.code)}">检测连通</button>
                    <button type="button" class="luka-btn sm" data-notif-edit-ch="${esc(ch.code)}">编辑配置</button>
                    <button type="button" class="luka-btn sm ${ch.enabled ? 'danger-ghost' : ''}" data-notif-ask-toggle-ch="${esc(ch.code)}">${ch.enabled ? '停用' : '启用'}</button>
                    <button type="button" class="luka-btn primary sm" data-notif-test-ch="${esc(ch.code)}">📱 预览</button>
                  </div>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function renderMobilePreviewModal(store, state) {
    if (!store.mobilePreviewAlertId) return '';
    const alert = store.alerts.find(function (a) { return a.id === store.mobilePreviewAlertId; }) || store.alerts[0];
    if (!alert) return '';
    const copy = renderAlertCopy(store, alert, state.adminLang || 'zh-Hans');
    const sev = SEV_META[alert.severity] || SEV_META.INFO;
    const chCode = store.mobilePreviewChannel || 'WHATSAPP';
    const chName = channelShortName(chCode);
    const deepLink = 'https://admin.luckplay.internal/ops/notifications?alert=' + alert.id + '&goto=' + copy.targetView;

    return `<div class="luka-modal-backdrop" id="notif-mobile-modal">
      <div class="luka-modal" role="dialog" aria-modal="true" aria-label="外部手机推送效果预览" style="max-width:480px">
        <div class="luka-modal-head">
          <div>
            <h3 style="margin:0">📱 手机端推送预览（${esc(chName)}）</h3>
            <div style="font-size:12px;color:#737373;margin-top:2px">零玩家 PII · 含脱敏摘要与后台深链 · 点开直达站内快捷处理</div>
          </div>
          <button type="button" class="luka-icon-btn" data-notif-action="close-mobile-preview">✕</button>
        </div>
        <div class="luka-modal-body" style="display:grid;gap:12px">
          <div class="luka-wa-phone">
            <div class="luka-wa-head">
              <span style="font-weight:700">Luckplay 告警机器人 · ${esc(chName)}</span>
              <span style="font-size:11px;opacity:0.85">Zone 3 统一出口</span>
            </div>
            <div class="luka-wa-bubble">
              <div style="font-weight:700;color:#171717;margin-bottom:4px">[${esc(sev.label)} · ${esc(alert.siteCode)}站] ${esc(copy.title)}</div>
              <div style="font-size:0.8rem;color:#374151;line-height:1.45;margin-bottom:8px">${esc(copy.body)}</div>
              <div style="font-size:11.5px;color:#525252;border-top:1px dashed #D4D4D4;padding-top:6px;display:grid;gap:3px">
                <div>关联编号：<code class="luka-mono">${esc(alert.refId)}</code> · 时间：${esc(alert.createdAt)} (TH)</div>
                <div>后台快捷处理链接：<span style="color:#1D4ED8;text-decoration:underline;word-break:break-all">${esc(deepLink)}</span></div>
              </div>
              <div style="text-align:right;font-size:10.5px;color:#6B7280;margin-top:4px">22:18 ✓✓</div>
            </div>
          </div>
          <div style="font-size:12px;color:#525252;line-height:1.45">
            操作流程：管理员在手机上收到该条消息 → 点击深链通过后台鉴权 → 直接落到站内通知卡片（支持移动端单手点「我来跟进」或「去${esc(copy.targetLabel)}」）。
          </div>
        </div>
        <div class="luka-modal-foot">
          <button type="button" class="luka-btn" data-notif-action="close-mobile-preview">关闭</button>
          <button type="button" class="luka-btn primary" data-notif-jump="${esc(alert.id)}">模拟从手机点击深链 → 去${esc(copy.targetLabel)}</button>
        </div>
      </div>
    </div>`;
  }

  function renderResolveModal(store) {
    if (!store.resolvingAlertId) return '';
    const alert = store.alerts.find(function (a) { return a.id === store.resolvingAlertId; });
    if (!alert) return '';
    return `<div class="luka-modal-backdrop" id="notif-resolve-modal">
      <div class="luka-modal" role="dialog" aria-modal="true" aria-label="快捷标记告警已解决" style="max-width:480px">
        <div class="luka-modal-head">
          <h3>快捷标记已解决 · ${esc(alert.refId)}</h3>
          <button type="button" class="luka-icon-btn" data-notif-action="close-resolve">✕</button>
        </div>
        <div class="luka-modal-body" style="display:grid;gap:12px">
          <div style="font-size:0.82rem;color:#525252">支持手机端一键选用常用处置结论，或手工补充备注（将同步给全团队并落审计日志）：</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            ${QUICK_RESOLVE_PRESETS.map(function (txt) {
              return `<button type="button" class="luka-var-chip" data-notif-resolve-preset="${esc(txt)}">${esc(txt)}</button>`;
            }).join('')}
          </div>
          <label style="display:grid;gap:6px;font-size:0.82rem;font-weight:600">
            <span>处理闭环备注</span>
            <textarea class="luka-textarea" id="notif-resolve-note" rows="3" placeholder="点击上方快捷短语或输入处理结果…">${esc(store.resolveDraftNote)}</textarea>
          </label>
        </div>
        <div class="luka-modal-foot">
          <button type="button" class="luka-btn" data-notif-action="close-resolve">取消</button>
          <button type="button" class="luka-btn primary" data-notif-action="confirm-resolve">确认标记已解决</button>
        </div>
      </div>
    </div>`;
  }

  function renderTemplateModal(store) {
    if (!store.editingTemplateCode || !store.editDraft) return '';
    const tpl = getTemplate(store, store.editingTemplateCode);
    const d = store.editDraft;
    const loc = store.editLang || 'zh-Hans';
    const previewTitle = interpolate(d.titleI18n[loc] || '', tpl.sampleVars);
    const previewBody = interpolate(d.bodyI18n[loc] || '', tpl.sampleVars);

    return `<div class="luka-modal-backdrop" id="notif-tpl-modal">
      <div class="luka-modal" role="dialog" aria-modal="true" aria-label="编辑通知模板" style="max-width:700px">
        <div class="luka-modal-head">
          <div>
            <h3 style="margin:0">编辑通知模板 · ${esc(tpl.name)}</h3>
            <div style="font-size:12px;color:#737373;margin-top:2px">编码：<code class="luka-mono">${esc(tpl.code)}</code> · 跳转目标：🔒 ${esc(VIEW_LABELS[tpl.targetView] || tpl.targetView)}（系统锁定只读）</div>
          </div>
          <button type="button" class="luka-icon-btn" data-notif-action="close-tpl-modal">✕</button>
        </div>
        <div class="luka-modal-body" style="display:grid;gap:14px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <div class="luka-tab-bar" style="margin:0">
              <button type="button" class="luka-tab-btn ${loc === 'zh-Hans' ? 'active' : ''}" data-notif-edit-lang="zh-Hans">简体中文</button>
              <button type="button" class="luka-tab-btn ${loc === 'zh-Hant' ? 'active' : ''}" data-notif-edit-lang="zh-Hant">繁體中文</button>
              <button type="button" class="luka-tab-btn ${loc === 'en' ? 'active' : ''}" data-notif-edit-lang="en">English</button>
            </div>
            <div style="font-size:12px;color:#525252">点击下方变量芯片可快速插入正文</div>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
            <span style="font-size:12px;color:#525252;font-weight:600">可用占位符：</span>
            ${tpl.vars.map(function (v) {
              return `<button type="button" class="luka-var-chip" data-notif-insert-var="${esc(v)}">{{${esc(v)}}}</button>`;
            }).join('')}
          </div>

          <label style="display:grid;gap:5px;font-size:0.82rem;font-weight:600">
            <span>通知标题模板（${loc === 'zh-Hans' ? '简体中文' : loc === 'zh-Hant' ? '繁體中文' : 'English'}）</span>
            <input type="text" class="luka-input" id="tpl-edit-title" value="${esc(d.titleI18n[loc] || '')}">
          </label>

          <label style="display:grid;gap:5px;font-size:0.82rem;font-weight:600">
            <span>通知正文模板</span>
            <textarea class="luka-textarea" id="tpl-edit-body" rows="3">${esc(d.bodyI18n[loc] || '')}</textarea>
          </label>

          <div class="luka-tpl-preview">
            <div style="font-size:11.5px;font-weight:700;color:#1D4ED8;margin-bottom:4px">实时渲染预览（站内通知 & 手机 WhatsApp 共用脱敏正文）</div>
            <div style="font-size:0.86rem;font-weight:700;color:#171717;margin-bottom:3px">${esc(previewTitle)}</div>
            <div style="font-size:0.8rem;color:#404040;line-height:1.45">${esc(previewBody)}</div>
          </div>

          <div style="display:grid;gap:6px">
            <div style="font-size:0.82rem;font-weight:600;color:#404040">触达通道配置（站内必达 + 外部手机通道可插拔）</div>
            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
              <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.82rem;color:#166534;font-weight:600;cursor:not-allowed">
                <input type="checkbox" checked disabled><span>站内通知中心（必选）</span>
              </label>
              ${CHANNEL_META.map(function (ch) {
                const checked = (d.externalChannels || []).indexOf(ch.code) !== -1;
                return `<label style="display:inline-flex;align-items:center;gap:5px;font-size:0.82rem;cursor:pointer;color:#262626">
                  <input type="checkbox" data-tpl-channel="${esc(ch.code)}" ${checked ? 'checked' : ''}>
                  <span>${esc(ch.short)}</span>
                </label>`;
              }).join('')}
            </div>
          </div>

          <div class="luka-form-grid luka-form-grid-2">
            <label>
              <span>防刷屏冷却时长（秒，借鉴 Luka 默认 300 秒）</span>
              <input type="number" class="luka-input" id="tpl-edit-cooldown" min="0" max="86400" value="${esc(d.cooldownSec)}">
            </label>
            <label>
              <span>模板启用状态</span>
              <div style="height:34px;display:flex;align-items:center;gap:8px">
                ${tpl.lockedEnabled
                  ? `<span class="l-badge green">严重熔断类强制开启 🔒</span>`
                  : `<label style="display:inline-flex;flex-direction:row;align-items:center;gap:6px;cursor:pointer;font-weight:600"><input type="checkbox" id="tpl-edit-enabled" ${d.enabled ? 'checked' : ''}><span>启用本模板告警派发</span></label>`}
              </div>
            </label>
          </div>

          <div style="display:grid;gap:6px">
            <div style="font-size:0.82rem;font-weight:600;color:#404040">通知人群 ① · 按 RBAC 角色接收（主力配置，自动叠加站点权限边界）</div>
            <div style="display:flex;flex-wrap:wrap;gap:10px">
              ${ROLE_OPTIONS.map(function (r) {
                const checked = d.roles.indexOf(r.code) !== -1;
                const locked = r.code === 'SUPER_ADMIN';
                return `<label style="display:inline-flex;align-items:center;gap:5px;font-size:0.82rem;cursor:${locked ? 'not-allowed' : 'pointer'};color:#262626">
                  <input type="checkbox" data-tpl-role="${esc(r.code)}" ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''}>
                  <span>${esc(r.label)}${locked ? '（必选）' : ''}</span>
                </label>`;
              }).join('')}
            </div>
          </div>

          <div style="display:grid;gap:6px">
            <div style="font-size:0.82rem;font-weight:600;color:#404040">通知人群 ② · 额外指定管理员（多选补充，用于跨岗抄送或临时值班）</div>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              ${OPERATOR_OPTIONS.map(function (op) {
                const checked = (d.extraOperatorIds || []).indexOf(op.id) !== -1;
                return `<label style="display:inline-flex;align-items:center;gap:5px;font-size:0.8rem;padding:4px 8px;border:1px solid ${checked ? '#93C5FD' : '#E5E5E5'};background:${checked ? '#EFF6FF' : '#FAFAFA'};border-radius:7px;cursor:pointer;color:#262626">
                  <input type="checkbox" data-tpl-extra-op="${esc(op.id)}" ${checked ? 'checked' : ''}>
                  <span>${esc(op.name)}</span>
                </label>`;
              }).join('')}
            </div>
          </div>

          ${store.editConfirmStep ? `<div class="luka-toast" style="margin:0;background:#FFFBEB;border-color:#FCD34D;color:#92400E">
            二次确认：保存后将立即生效于后续新触发的站内通知及勾选的外部手机通道，并写入后台操作审计日志。确认保存吗？
          </div>` : ''}
        </div>
        <div class="luka-modal-foot">
          <button type="button" class="luka-btn" data-notif-action="close-tpl-modal">取消</button>
          ${store.editConfirmStep
            ? `<button type="button" class="luka-btn primary" data-notif-action="save-tpl-final">确认保存模板</button>`
            : `<button type="button" class="luka-btn primary" data-notif-action="save-tpl-step1">保存配置</button>`}
        </div>
      </div>
    </div>`;
  }

  function renderChannelEditModal(store) {
    if (!store.editingChannelCode || !store.channelEditDraft) return '';
    const ch = store.channels.find(function (c) { return c.code === store.editingChannelCode; });
    if (!ch) return '';
    const d = store.channelEditDraft;
    return `<div class="luka-modal-backdrop" id="notif-ch-edit-modal">
      <div class="luka-modal" role="dialog" aria-modal="true" aria-label="编辑外部推送通道配置" style="max-width:560px">
        <div class="luka-modal-head">
          <div>
            <h3 style="margin:0">编辑外部通道 · ${esc(ch.name)}</h3>
            <div style="font-size:12px;color:#737373;margin-top:2px">通道编码：<code class="luka-mono">${esc(ch.code)}</code> · API Key / Token 托管于 Zone 3 环境变量（后台不可见不可改）</div>
          </div>
          <button type="button" class="luka-icon-btn" data-notif-action="close-ch-modal">✕</button>
        </div>
        <div class="luka-modal-body" style="display:grid;gap:12px">
          <div style="padding:9px 11px;border-radius:8px;background:#F8FAFC;border:1px solid #E2E8F0;font-size:12px;color:#334155">
            🔒 <strong>凭据隔离状态：</strong>${esc(ch.endpointMasked)}（由运维通过环境变量注入，后台仅读就绪状态，禁止页面录入明文密钥）
          </div>
          <div class="luka-form-grid luka-form-grid-2">
            <label>
              <span>运行模式</span>
              <select class="luka-select" id="ch-edit-mode">
                <option value="RESERVED" ${d.mode === 'RESERVED' ? 'selected' : ''}>预留待接入（不外推）</option>
                <option value="MOCK_SANDBOX" ${d.mode === 'MOCK_SANDBOX' ? 'selected' : ''}>模拟演练（沙箱回执）</option>
                <option value="LIVE" ${d.mode === 'LIVE' ? 'selected' : ''}>实网推送（需 Zone 3 密钥就绪）</option>
              </select>
            </label>
            <label>
              <span>最低外推告警级别</span>
              <select class="luka-select" id="ch-edit-minsev">
                <option value="CRITICAL" ${d.minSeverity === 'CRITICAL' ? 'selected' : ''}>仅严重熔断 (CRITICAL)</option>
                <option value="WARN" ${d.minSeverity === 'WARN' ? 'selected' : ''}>警告及以上 (WARN+)</option>
                <option value="INFO" ${d.minSeverity === 'INFO' ? 'selected' : ''}>全部级别 (INFO+)</option>
              </select>
            </label>
          </div>
          <label style="display:grid;gap:5px;font-size:0.82rem;font-weight:600">
            <span>接收群组 / 值班组脱敏备注（不含完整手机号/密钥）</span>
            <input type="text" class="luka-input" id="ch-edit-target" value="${esc(d.targetLabel)}" placeholder="例如：泰国站核心值班群（+66 ***-***-8812 等 3 人）">
          </label>
          <label style="display:inline-flex;align-items:center;gap:7px;font-size:0.83rem;font-weight:600;cursor:pointer">
            <input type="checkbox" id="ch-edit-enabled" ${d.enabled ? 'checked' : ''}>
            <span>启用本外部通道外推（停用后即使模板勾选也跳过外发，站内通知不受影响）</span>
          </label>
          ${store.channelConfirmStep ? `<div class="luka-toast" style="margin:0;background:#FFFBEB;border-color:#FCD34D;color:#92400E">
            二次确认：修改将立即影响后续告警的外推路由，并写入后台审计日志。确认保存吗？
          </div>` : ''}
        </div>
        <div class="luka-modal-foot">
          <button type="button" class="luka-btn" data-notif-action="close-ch-modal">取消</button>
          ${store.channelConfirmStep
            ? `<button type="button" class="luka-btn primary" data-notif-action="save-ch-final">确认保存通道配置</button>`
            : `<button type="button" class="luka-btn primary" data-notif-action="save-ch-step1">保存配置</button>`}
        </div>
      </div>
    </div>`;
  }

  function renderChannelToggleModal(store) {
    if (!store.togglingChannelCode) return '';
    const ch = store.channels.find(function (c) { return c.code === store.togglingChannelCode; });
    if (!ch) return '';
    const nextEn = !ch.enabled;
    return `<div class="luka-modal-backdrop" id="notif-ch-toggle-modal">
      <div class="luka-modal" role="dialog" aria-modal="true" aria-label="确认启停外部推送通道" style="max-width:440px">
        <div class="luka-modal-head">
          <h3>${nextEn ? '确认启用' : '确认停用'}外部通道 · ${esc(ch.name)}</h3>
          <button type="button" class="luka-icon-btn" data-notif-action="close-ch-toggle">✕</button>
        </div>
        <div class="luka-modal-body" style="font-size:0.84rem;color:#404040;line-height:1.55">
          ${nextEn
            ? `启用后，命中「≥ ${esc((SEV_META[ch.minSeverity] || SEV_META.WARN).label)}」且模板勾选了 <strong>${esc(ch.name)}</strong> 的新告警将按当前模式（${ch.mode === 'RESERVED' ? '自动切为模拟演练' : esc(ch.mode)}）异步外推，并记录审计日志。`
            : `停用后，系统将暂停向 <strong>${esc(ch.name)}</strong> 发送手机/群推送（站内通知中心与铃铛不受影响），适合通道故障止血或维护期使用。确认停用吗？`}
        </div>
        <div class="luka-modal-foot">
          <button type="button" class="luka-btn" data-notif-action="close-ch-toggle">取消</button>
          <button type="button" class="luka-btn ${nextEn ? 'primary' : 'danger'}" data-notif-action="confirm-ch-toggle">${nextEn ? '确认启用' : '确认停用'}</button>
        </div>
      </div>
    </div>`;
  }

  function renderPage(state) {
    const store = ensureStore(state);
    return `<div class="luka-page-head">
      <div>
        <h1>通知与告警中心</h1>
        <p>承接价格熔断、现货扣空下架、事件死信与大额双签通知；支持站内快捷处置 + 外部 WhatsApp / Telegram / Slack 手机触达预留。</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <button type="button" class="luka-btn" data-notif-action="simulate-crash">⚡ 模拟新熔断通知（含手机外推）</button>
      </div>
    </div>

    ${store.toast ? `<div class="luka-toast ${store.toastType === 'err' ? 'is-err' : 'is-info'}">${esc(store.toast)}</div>` : ''}

    <div class="luka-tab-bar">
      <button type="button" class="luka-tab-btn ${store.pageTab === 'inbox' ? 'active' : ''}" data-notif-tab="inbox">通知与告警记录 (${store.alerts.length})</button>
      <button type="button" class="luka-tab-btn ${store.pageTab === 'templates' ? 'active' : ''}" data-notif-tab="templates">通知模板配置 · 超管 (${store.templates.length})</button>
      <button type="button" class="luka-tab-btn ${store.pageTab === 'channels' ? 'active' : ''}" data-notif-tab="channels">外部推送通道 · WhatsApp 等 (${store.channels.length})</button>
    </div>

    ${store.pageTab === 'templates'
      ? renderTemplatesTab(store)
      : (store.pageTab === 'channels' ? renderChannelsTab(store) : renderInboxTab(store, state))}
    ${renderResolveModal(store)}
    ${renderTemplateModal(store)}
    ${renderChannelEditModal(store)}
    ${renderChannelToggleModal(store)}
    ${renderMobilePreviewModal(store, state)}`;
  }

  function triggerJump(store, state, alertId, rerender) {
    const alert = store.alerts.find(function (a) { return a.id === alertId; });
    if (!alert) return;
    alert.readByMe = true;
    const copy = renderAlertCopy(store, alert, state.adminLang || 'zh-Hans');
    store.popoverOpen = false;
    store.mobilePreviewAlertId = '';
    store.jumpBanner = {
      alertId: alert.id,
      severity: alert.severity,
      refId: alert.refId,
      targetView: copy.targetView,
      title: copy.title
    };
    state.adminView = copy.targetView;
    state.opsToast = '';
    state.opsToastType = '';
    rerender();
  }

  function simulateNewAlert(store) {
    const seq = store.simSeq++;
    const samples = [
      {
        templateCode: 'ORACLE_CRASH_STOP',
        severity: 'CRITICAL',
        refType: 'PACK',
        refId: 'PACK-TH-00' + (seq + 3),
        vars: {
          sku_code: 'PKM-JP-PSA10-UMBREON',
          sku_name: '月亮伊布 VMAX PSA10（日版）',
          drop_pct: '-36.8%',
          pack_name: '暗夜伊布高阶典藏包 #' + seq,
          pack_id: 'PACK-TH-00' + (seq + 3)
        }
      },
      {
        templateCode: 'COVER_RATIO_LOW',
        severity: 'CRITICAL',
        refType: 'TREASURY',
        refId: 'RAIL-USDT-TH',
        vars: {
          rail: 'USDT 轨道',
          cover_pct: '107.2%',
          site_code: 'TH'
        }
      }
    ];
    const pick = samples[(seq - 1) % samples.length];
    const tpl = getTemplate(store, pick.templateCode);
    const dispatches = [{ channel: 'IN_APP', status: 'SENT' }];
    (tpl.externalChannels || []).forEach(function (chCode) {
      const ch = store.channels.find(function (c) { return c.code === chCode; });
      if (ch && ch.enabled) dispatches.push({ channel: chCode, status: 'MOCK_SENT' });
    });
    store.alerts.unshift({
      id: 'NTF-SIM-' + (9100 + seq),
      siteCode: 'TH',
      templateCode: pick.templateCode,
      severity: pick.severity,
      refType: pick.refType,
      refId: pick.refId,
      refLabel: pick.refId,
      vars: pick.vars,
      dispatches: dispatches,
      status: 'OPEN',
      readByMe: false,
      handlerName: '',
      resolveNote: '',
      createdAt: '2026-12-23 22:47',
      relativeTime: '刚刚'
    });
    const pushedExt = dispatches.filter(function (d) { return d.channel !== 'IN_APP'; }).map(function (d) { return channelShortName(d.channel); }).join(' + ');
    store.toast = '已模拟触发严重熔断告警：站内已入队' + (pushedExt ? '，并同步模拟外推至 ' + pushedExt + '（可点「📱 手机推送预览」查看手机收到效果）' : '') + '。';
    store.toastType = 'info';
  }

  function bindEvents(mount, state, rerender) {
    const store = ensureStore(state);

    const bellBtn = mount.querySelector('#luka-bell-btn');
    if (bellBtn) {
      bellBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        store.popoverOpen = !store.popoverOpen;
        rerender();
      });
    }

    if (store.popoverOpen) {
      const closeOutside = function (ev) {
        const wrap = mount.querySelector('#luka-bell-wrap');
        if (wrap && !wrap.contains(ev.target)) {
          store.popoverOpen = false;
          document.removeEventListener('click', closeOutside);
          rerender();
        }
      };
      setTimeout(function () {
        document.addEventListener('click', closeOutside, { once: true });
      }, 0);
    }

    mount.querySelectorAll('[data-notif-ptab]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        store.popoverTab = btn.getAttribute('data-notif-ptab');
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        store.pageTab = btn.getAttribute('data-notif-tab');
        store.toast = '';
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-jump]').forEach(function (el) {
      el.addEventListener('click', function (ev) {
        ev.stopPropagation();
        triggerJump(store, state, el.getAttribute('data-notif-jump'), rerender);
      });
    });

    mount.querySelectorAll('[data-notif-ack]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const a = store.alerts.find(function (x) { return x.id === btn.getAttribute('data-notif-ack'); });
        if (a) {
          a.status = 'ACKED';
          a.readByMe = true;
          a.handlerName = '管理员-A';
          store.toast = '已认领告警 ' + a.refId + '，全团队可见「跟进中 · 管理员-A」。';
          store.toastType = 'info';
          rerender();
        }
      });
    });

    mount.querySelectorAll('[data-notif-toggle-read]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const a = store.alerts.find(function (x) { return x.id === btn.getAttribute('data-notif-toggle-read'); });
        if (a) {
          a.readByMe = !a.readByMe;
          rerender();
        }
      });
    });

    mount.querySelectorAll('[data-notif-open-resolve]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        store.resolvingAlertId = btn.getAttribute('data-notif-open-resolve');
        store.resolveDraftNote = '';
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-resolve-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        store.resolveDraftNote = btn.getAttribute('data-notif-resolve-preset');
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-mobile-preview]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        store.mobilePreviewAlertId = btn.getAttribute('data-notif-mobile-preview');
        store.mobilePreviewChannel = 'WHATSAPP';
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-probe-ch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const ch = store.channels.find(function (c) { return c.code === btn.getAttribute('data-notif-probe-ch'); });
        if (!ch) return;
        if (ch.mode === 'MOCK_SANDBOX') {
          ch.healthStatus = 'READY';
          ch.healthError = '';
          store.toast = '通道「' + ch.name + '」沙箱适配器探活通过（状态：可用）。';
          store.toastType = 'info';
        } else if (!ch.envConfigured) {
          ch.healthStatus = 'UNAVAILABLE';
          ch.enabled = false;
          ch.healthError = '缺少 Zone 3 环境变量：' + (ch.requiredEnvVars || []).join(', ');
          store.toast = '通道「' + ch.name + '」探活失败，已自动置为「不可用」：' + ch.healthError + '（不影响主业务与站内通知）。';
          store.toastType = 'err';
        } else {
          ch.healthStatus = 'READY';
          ch.healthError = '';
          store.toast = '通道「' + ch.name + '」环境变量与连通性检测通过（状态：可用）。';
          store.toastType = 'info';
        }
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-edit-ch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const ch = store.channels.find(function (c) { return c.code === btn.getAttribute('data-notif-edit-ch'); });
        if (!ch) return;
        store.editingChannelCode = ch.code;
        store.channelConfirmStep = false;
        store.channelEditDraft = {
          mode: ch.mode,
          minSeverity: ch.minSeverity,
          targetLabel: ch.targetLabel,
          enabled: ch.enabled
        };
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-ask-toggle-ch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        store.togglingChannelCode = btn.getAttribute('data-notif-ask-toggle-ch');
        rerender();
      });
    });

    const chModeSel = mount.querySelector('#ch-edit-mode');
    if (chModeSel && store.channelEditDraft) {
      chModeSel.addEventListener('change', function () {
        store.channelEditDraft.mode = chModeSel.value;
        store.channelConfirmStep = false;
      });
    }
    const chSevSel = mount.querySelector('#ch-edit-minsev');
    if (chSevSel && store.channelEditDraft) {
      chSevSel.addEventListener('change', function () {
        store.channelEditDraft.minSeverity = chSevSel.value;
        store.channelConfirmStep = false;
      });
    }
    const chTgtInp = mount.querySelector('#ch-edit-target');
    if (chTgtInp && store.channelEditDraft) {
      chTgtInp.addEventListener('input', function () {
        store.channelEditDraft.targetLabel = chTgtInp.value;
        store.channelConfirmStep = false;
      });
    }
    const chEnChk = mount.querySelector('#ch-edit-enabled');
    if (chEnChk && store.channelEditDraft) {
      chEnChk.addEventListener('change', function () {
        store.channelEditDraft.enabled = !!chEnChk.checked;
        store.channelConfirmStep = false;
      });
    }

    mount.querySelectorAll('[data-notif-test-ch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const code = btn.getAttribute('data-notif-test-ch');
        const ch = store.channels.find(function (c) { return c.code === code; });
        if (ch) ch.lastTestAt = '2026-12-23 22:48（测试预览）';
        store.mobilePreviewChannel = code;
        store.mobilePreviewAlertId = store.alerts[0] ? store.alerts[0].id : '';
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-edit-tpl]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tpl = getTemplate(store, btn.getAttribute('data-notif-edit-tpl'));
        if (!tpl) return;
        store.editingTemplateCode = tpl.code;
        store.editLang = 'zh-Hans';
        store.editConfirmStep = false;
        store.editDraft = {
          titleI18n: Object.assign({}, tpl.titleI18n),
          bodyI18n: Object.assign({}, tpl.bodyI18n),
          cooldownSec: tpl.cooldownSec,
          enabled: tpl.enabled,
          roles: tpl.roles.slice(),
          extraOperatorIds: (tpl.extraOperatorIds || []).slice(),
          externalChannels: (tpl.externalChannels || []).slice()
        };
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-edit-lang]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        store.editLang = btn.getAttribute('data-notif-edit-lang');
        rerender();
      });
    });

    mount.querySelectorAll('[data-notif-insert-var]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!store.editDraft) return;
        const v = '{{' + btn.getAttribute('data-notif-insert-var') + '}}';
        const loc = store.editLang || 'zh-Hans';
        store.editDraft.bodyI18n[loc] = (store.editDraft.bodyI18n[loc] || '') + v;
        rerender();
      });
    });

    const titleInp = mount.querySelector('#tpl-edit-title');
    if (titleInp && store.editDraft) {
      titleInp.addEventListener('input', function () {
        store.editDraft.titleI18n[store.editLang || 'zh-Hans'] = titleInp.value;
        store.editConfirmStep = false;
        const preview = mount.querySelector('.luka-tpl-preview');
        if (preview) {
          const tpl = getTemplate(store, store.editingTemplateCode);
          preview.children[1].textContent = interpolate(titleInp.value, tpl.sampleVars);
        }
      });
    }

    const bodyInp = mount.querySelector('#tpl-edit-body');
    if (bodyInp && store.editDraft) {
      bodyInp.addEventListener('input', function () {
        store.editDraft.bodyI18n[store.editLang || 'zh-Hans'] = bodyInp.value;
        store.editConfirmStep = false;
        const preview = mount.querySelector('.luka-tpl-preview');
        if (preview) {
          const tpl = getTemplate(store, store.editingTemplateCode);
          preview.children[2].textContent = interpolate(bodyInp.value, tpl.sampleVars);
        }
      });
    }

    const coolInp = mount.querySelector('#tpl-edit-cooldown');
    if (coolInp && store.editDraft) {
      coolInp.addEventListener('input', function () {
        store.editDraft.cooldownSec = Math.max(0, parseInt(coolInp.value || '0', 10) || 0);
        store.editConfirmStep = false;
      });
    }

    const enInp = mount.querySelector('#tpl-edit-enabled');
    if (enInp && store.editDraft) {
      enInp.addEventListener('change', function () {
        store.editDraft.enabled = !!enInp.checked;
        store.editConfirmStep = false;
      });
    }

    mount.querySelectorAll('[data-tpl-channel]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        if (!store.editDraft) return;
        const ch = chk.getAttribute('data-tpl-channel');
        if (chk.checked) {
          if (store.editDraft.externalChannels.indexOf(ch) === -1) store.editDraft.externalChannels.push(ch);
        } else {
          store.editDraft.externalChannels = store.editDraft.externalChannels.filter(function (c) { return c !== ch; });
        }
        store.editConfirmStep = false;
      });
    });

    mount.querySelectorAll('[data-tpl-role]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        if (!store.editDraft) return;
        const role = chk.getAttribute('data-tpl-role');
        if (chk.checked) {
          if (store.editDraft.roles.indexOf(role) === -1) store.editDraft.roles.push(role);
        } else {
          store.editDraft.roles = store.editDraft.roles.filter(function (r) { return r !== role; });
        }
        store.editConfirmStep = false;
      });
    });

    mount.querySelectorAll('[data-tpl-extra-op]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        if (!store.editDraft) return;
        const opId = chk.getAttribute('data-tpl-extra-op');
        if (chk.checked) {
          if (store.editDraft.extraOperatorIds.indexOf(opId) === -1) store.editDraft.extraOperatorIds.push(opId);
        } else {
          store.editDraft.extraOperatorIds = store.editDraft.extraOperatorIds.filter(function (id) { return id !== opId; });
        }
        store.editConfirmStep = false;
        rerender();
      });
    });

    const resNote = mount.querySelector('#notif-resolve-note');
    if (resNote) {
      resNote.addEventListener('input', function () {
        store.resolveDraftNote = resNote.value;
      });
    }

    const fSev = mount.querySelector('#notif-filter-sev');
    if (fSev) fSev.addEventListener('change', function () { store.filterSev = fSev.value; rerender(); });
    const fSt = mount.querySelector('#notif-filter-status');
    if (fSt) fSt.addEventListener('change', function () { store.filterStatus = fSt.value; rerender(); });
    const fRd = mount.querySelector('#notif-filter-read');
    if (fRd) fRd.addEventListener('change', function () { store.filterRead = fRd.value; rerender(); });
    const fSrch = mount.querySelector('#notif-search-input');
    if (fSrch) fSrch.addEventListener('input', function () { store.searchQuery = fSrch.value; rerender(); });

    mount.querySelectorAll('[data-notif-action]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const act = btn.getAttribute('data-notif-action');
        if (act === 'close-popover') {
          store.popoverOpen = false;
        } else if (act === 'mark-all-read') {
          store.alerts.forEach(function (a) { a.readByMe = true; });
          store.toast = '已将全部通知标为已读。';
          store.toastType = 'info';
        } else if (act === 'open-center' || act === 'back-to-center') {
          store.popoverOpen = false;
          state.adminView = 'ops-notifications';
        } else if (act === 'dismiss-banner') {
          store.jumpBanner = null;
        } else if (act === 'simulate-crash') {
          simulateNewAlert(store);
        } else if (act === 'close-mobile-preview') {
          store.mobilePreviewAlertId = '';
        } else if (act === 'close-ch-modal') {
          store.editingChannelCode = '';
          store.channelEditDraft = null;
          store.channelConfirmStep = false;
        } else if (act === 'save-ch-step1') {
          if (store.channelEditDraft && store.channelEditDraft.mode === 'LIVE') {
            store.toast = '提示：当前环境为演练阶段，切换至「实网推送」时服务端会校验 Zone 3 环境变量密钥已就绪（演示中允许继续确认）。';
            store.toastType = 'info';
          }
          store.channelConfirmStep = true;
        } else if (act === 'save-ch-final') {
          const ch = store.channels.find(function (c) { return c.code === store.editingChannelCode; });
          if (ch && store.channelEditDraft) {
            ch.mode = store.channelEditDraft.mode;
            ch.minSeverity = store.channelEditDraft.minSeverity;
            ch.targetLabel = (store.channelEditDraft.targetLabel || '').trim() || ch.targetLabel;
            if (store.channelEditDraft.enabled && ch.mode === 'LIVE' && !ch.envConfigured) {
              ch.enabled = false;
              ch.healthStatus = 'UNAVAILABLE';
              ch.healthError = '缺少 Zone 3 环境变量：' + (ch.requiredEnvVars || []).join(', ');
              store.toast = '通道「' + ch.name + '」实网探活失败，已自动置为「不可用」：' + ch.healthError + '（已保存其余非密钥项，绝不影响业务）。';
              store.toastType = 'err';
            } else {
              ch.enabled = !!store.channelEditDraft.enabled;
              if (ch.enabled) {
                ch.healthStatus = 'READY';
                ch.healthError = '';
              }
              store.toast = '外部通道「' + ch.name + '」配置已保存（密钥保持托管于 Zone 3，变更已落审计日志）。';
              store.toastType = 'info';
            }
          }
          store.editingChannelCode = '';
          store.channelEditDraft = null;
          store.channelConfirmStep = false;
        } else if (act === 'close-ch-toggle') {
          store.togglingChannelCode = '';
        } else if (act === 'confirm-ch-toggle') {
          const ch = store.channels.find(function (c) { return c.code === store.togglingChannelCode; });
          if (ch) {
            const wantEnable = !ch.enabled;
            if (wantEnable && ch.mode === 'LIVE' && !ch.envConfigured) {
              ch.enabled = false;
              ch.healthStatus = 'UNAVAILABLE';
              ch.healthError = '缺少 Zone 3 环境变量：' + (ch.requiredEnvVars || []).join(', ');
              store.toast = '启用失败：通道「' + ch.name + '」已置为「不可用」— ' + ch.healthError;
              store.toastType = 'err';
            } else if (wantEnable && ch.mode === 'RESERVED' && !ch.envConfigured) {
              ch.enabled = false;
              ch.healthStatus = 'UNAVAILABLE';
              ch.healthError = '尚未配置 Zone 3 环境变量：' + (ch.requiredEnvVars || []).join(', ') + '（如需演练请先编辑切换为「模拟演练」模式）';
              store.toast = '启用探活未通过：通道「' + ch.name + '」当前为「不可用」— ' + ch.healthError;
              store.toastType = 'err';
            } else {
              ch.enabled = wantEnable;
              if (wantEnable) {
                ch.healthStatus = 'READY';
                ch.healthError = '';
              }
              store.toast = '外部通道「' + ch.name + '」已' + (ch.enabled ? '探活通过并启用' : '停用') + '（已记入审计日志）。';
              store.toastType = 'info';
            }
          }
          store.togglingChannelCode = '';
        } else if (act === 'close-resolve') {
          store.resolvingAlertId = '';
        } else if (act === 'confirm-resolve') {
          const a = store.alerts.find(function (x) { return x.id === store.resolvingAlertId; });
          if (a) {
            a.status = 'RESOLVED';
            a.readByMe = true;
            a.handlerName = '管理员-A';
            a.resolveNote = (store.resolveDraftNote || '').trim() || '已完成人工核查并处理关闭';
            store.toast = '告警 ' + a.refId + ' 已标记为已解决。';
            store.toastType = 'info';
          }
          store.resolvingAlertId = '';
        } else if (act === 'close-tpl-modal') {
          store.editingTemplateCode = '';
          store.editDraft = null;
          store.editConfirmStep = false;
        } else if (act === 'save-tpl-step1') {
          store.editConfirmStep = true;
        } else if (act === 'save-tpl-final') {
          const tpl = getTemplate(store, store.editingTemplateCode);
          if (tpl && store.editDraft) {
            tpl.titleI18n = Object.assign({}, store.editDraft.titleI18n);
            tpl.bodyI18n = Object.assign({}, store.editDraft.bodyI18n);
            tpl.cooldownSec = store.editDraft.cooldownSec;
            if (!tpl.lockedEnabled) tpl.enabled = store.editDraft.enabled;
            tpl.roles = store.editDraft.roles.slice();
            tpl.extraOperatorIds = (store.editDraft.extraOperatorIds || []).slice();
            tpl.externalChannels = store.editDraft.externalChannels.slice();
            store.toast = '模板「' + tpl.name + '」已保存生效（含外部推送通道配置，并已记入审计日志）。';
            store.toastType = 'info';
          }
          store.editingTemplateCode = '';
          store.editDraft = null;
          store.editConfirmStep = false;
        }
        rerender();
      });
    });
  }

  return {
    getCounts: getCounts,
    renderTopbarBell: renderTopbarBell,
    renderJumpBanner: renderJumpBanner,
    renderPage: renderPage,
    bindEvents: bindEvents
  };
})();

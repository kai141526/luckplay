import type { AdminLocale } from '../i18n';

export type AdminViewId =
  | 'sites'
  | 'policies'
  | 'fx-rates'
  | 'treasury'
  | 'tcg-catalog'
  | 'tcg-stock'
  | 'pack-studio'
  | 'cashout-review'
  | 'anomaly-audit'
  | 'shipping-zones'
  | 'procurement'
  | 'cms-banners'
  | 'promo-codes'
  | 'cms-faq'
  | 'event-center'
  | 'pnl-wide';

export interface NavItemConfig {
  id: AdminViewId;
  label: Record<AdminLocale, string>;
  status: 'live' | 'planned';
  sliceTag: string;
  requiredPerm?: string;
  plannedSummary?: Record<AdminLocale, string>;
}

export interface NavGroupConfig {
  id: string;
  label: Record<AdminLocale, string>;
  defaultOpen?: boolean;
  items: NavItemConfig[];
}

export const ADMIN_NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'config',
    label: {
      'zh-Hans': '站点与公共配置',
      'zh-Hant': '站點與公共配置',
      en: 'Site & Common Config',
    },
    defaultOpen: true,
    items: [
      {
        id: 'sites',
        label: {
          'zh-Hans': '多国站点配置',
          'zh-Hant': '多國站點配置',
          en: 'Multi-Site Config',
        },
        status: 'live',
        sliceTag: 'S1.1',
        requiredPerm: 'site:config:read',
      },
      {
        id: 'policies',
        label: {
          'zh-Hans': '业务策略版本',
          'zh-Hant': '業務策略版本',
          en: 'Policy Versions',
        },
        status: 'live',
        sliceTag: 'S1.1',
        requiredPerm: 'site:policy:read',
      },
      {
        id: 'fx-rates',
        label: {
          'zh-Hans': '双边汇率与双签',
          'zh-Hant': '雙邊匯率與雙簽',
          en: 'FX Rates & Cosign',
        },
        status: 'live',
        sliceTag: 'S1.1',
        requiredPerm: 'fx:rate:read',
      },
      {
        id: 'treasury',
        label: {
          'zh-Hans': '资金储备注资',
          'zh-Hant': '資金儲備注資',
          en: 'Treasury Reserve',
        },
        status: 'live',
        sliceTag: 'S1.3',
        requiredPerm: 'treasury:reserve:write',
      },
    ],
  },
  {
    id: 'tcg',
    label: {
      'zh-Hans': 'TCG 商品与仓配',
      'zh-Hant': 'TCG 商品與倉配',
      en: 'TCG Catalog & Packs',
    },
    defaultOpen: false,
    items: [
      {
        id: 'tcg-catalog',
        label: {
          'zh-Hans': '商品库与评级卡',
          'zh-Hant': '商品庫與評級卡',
          en: 'TCG SKU Catalog',
        },
        status: 'planned',
        sliceTag: 'S2.1',
        plannedSummary: {
          'zh-Hans': '维护分级卡/原盒 SKU、市场指导价与 FMV 校验基准，待 S2.1 切片接入。',
          'zh-Hant': '維護分級卡/原盒 SKU、市場指導價與 FMV 校驗基準，待 S2.1 切片接入。',
          en: 'Manage graded slabs, sealed boxes, and FMV pricing references. Unlocked in S2.1.',
        },
      },
      {
        id: 'tcg-stock',
        label: {
          'zh-Hans': '主仓与库位 WMS',
          'zh-Hant': '主倉與庫位 WMS',
          en: 'Warehouse & Bins',
        },
        status: 'planned',
        sliceTag: 'S2.2',
        plannedSummary: {
          'zh-Hans': '入库质检、库位管理、实物条码绑定与库存核销，待 S2.2 切片接入。',
          'zh-Hant': '入庫質檢、庫位管理、實物條碼綁定與庫存核銷，待 S2.2 切片接入。',
          en: 'Warehouse intake, bin assignment, slab certification binding, and stock ledger. Unlocked in S2.2.',
        },
      },
      {
        id: 'pack-studio',
        label: {
          'zh-Hans': 'Pack Studio 组包',
          'zh-Hant': 'Pack Studio 組包',
          en: 'Pack Studio',
        },
        status: 'planned',
        sliceTag: 'S2.3',
        plannedSummary: {
          'zh-Hans': '1 亿离散精度卡包配置、5.5% EV 毛利门禁校验与热发布，待 S2.3 切片接入。',
          'zh-Hant': '1 億離散精度卡包配置、5.5% EV 毛利門禁校驗與熱發布，待 S2.3 切片接入。',
          en: 'Configure 100M-scale pack weights, 5.5% EV margin gate, and hot publishing. Unlocked in S2.3.',
        },
      },
    ],
  },
  {
    id: 'finance',
    label: {
      'zh-Hans': '资金与风控审批',
      'zh-Hant': '資金與風控審批',
      en: 'Finance & Risk',
    },
    defaultOpen: false,
    items: [
      {
        id: 'cashout-review',
        label: {
          'zh-Hans': '折现审批与风控抽屉',
          'zh-Hant': '折現審批與風控抽屜',
          en: 'Cashout & Risk Drawer',
        },
        status: 'planned',
        sliceTag: 'S4.2',
        plannedSummary: {
          'zh-Hans': '出金审批队列、右侧滑出风控档案抽屉与异员双签放款，待 S4.2 切片接入。',
          'zh-Hant': '出金審批隊列、右側滑出風控檔案抽屜與異員雙簽放款，待 S4.2 切片接入。',
          en: 'Cashout review queue, slide-over risk dossier drawer, and maker-checker payout release. Unlocked in S4.2.',
        },
      },
      {
        id: 'anomaly-audit',
        label: {
          'zh-Hans': '异常单与退款查证',
          'zh-Hant': '異常單與退款查證',
          en: 'Anomaly & Refunds',
        },
        status: 'planned',
        sliceTag: 'S4.3',
        plannedSummary: {
          'zh-Hans': '迟到付款、错币种/篡改回调与争议单据人工核销，待 S4.3 切片接入。',
          'zh-Hant': '遲到付款、錯幣種/篡改回調與爭議單據人工核銷，待 S4.3 切片接入。',
          en: 'Investigate late-paid deposits, tampered callbacks, and manual reconciliation cases. Unlocked in S4.3.',
        },
      },
    ],
  },
  {
    id: 'fulfillment',
    label: {
      'zh-Hans': '履约与采购',
      'zh-Hant': '履約與採購',
      en: 'Fulfillment & Supply',
    },
    defaultOpen: false,
    items: [
      {
        id: 'shipping-zones',
        label: {
          'zh-Hans': '邮编运区与运费',
          'zh-Hant': '郵編運區與運費',
          en: 'Shipping Zones',
        },
        status: 'planned',
        sliceTag: 'S5.1',
        plannedSummary: {
          'zh-Hans': '多国邮编前缀分区分级运费模板与禁运区控制，待 S5.1 切片接入。',
          'zh-Hant': '多國郵編前綴分區分級運費模板與禁運區控制，待 S5.1 切片接入。',
          en: 'Postal-prefix shipping zones, tiered delivery rates, and embargo rules. Unlocked in S5.1.',
        },
      },
      {
        id: 'procurement',
        label: {
          'zh-Hans': '待买签收与缺货赔付',
          'zh-Hant': '待買簽收與缺貨賠付',
          en: 'Procurement & Claims',
        },
        status: 'planned',
        sliceTag: 'S5.4',
        plannedSummary: {
          'zh-Hans': '缺货待采购任务、签收核验与按 FMV 赔付处理，待 S5.4 切片接入。',
          'zh-Hant': '缺貨待採購任務、簽收核驗與按 FMV 賠付處理，待 S5.4 切片接入。',
          en: 'Backorder procurement tasks, blind-3PL intake, and shortage FMV compensation. Unlocked in S5.4.',
        },
      },
    ],
  },
  {
    id: 'marketing',
    label: {
      'zh-Hans': '营销与内容 CMS',
      'zh-Hant': '營銷與內容 CMS',
      en: 'Marketing & CMS',
    },
    defaultOpen: false,
    items: [
      {
        id: 'cms-banners',
        label: {
          'zh-Hans': '首页轮播图配置',
          'zh-Hant': '首頁輪播圖配置',
          en: 'Home Hero Banners',
        },
        status: 'planned',
        sliceTag: 'S3.4',
        plannedSummary: {
          'zh-Hans': '多站点四语首页 Hero 轮播图、跳转路由、排序与上下线排期，待 S3.4 切片接入。',
          'zh-Hant': '多站點四語首頁 Hero 輪播圖、跳轉路由、排序與上下線排期，待 S3.4 切片接入。',
          en: 'Multi-site 4-language hero carousel banners, deep links, ordering, and scheduling. Unlocked in S3.4.',
        },
      },
      {
        id: 'promo-codes',
        label: {
          'zh-Hans': '卡券周签与兑换码',
          'zh-Hant': '卡券週簽與兌換碼',
          en: 'Vouchers & Codes',
        },
        status: 'planned',
        sliceTag: 'S7.1',
        plannedSummary: {
          'zh-Hans': '周签任务、限时优惠券与批量兑换码发放审计，待 S7.1 切片接入。',
          'zh-Hant': '週簽任務、限時優惠券與批量兌換碼發放審計，待 S7.1 切片接入。',
          en: 'Weekly check-in rewards, vouchers, and promo code campaigns. Unlocked in S7.1.',
        },
      },
      {
        id: 'cms-faq',
        label: {
          'zh-Hans': 'C2C 邀请与四语 FAQ',
          'zh-Hant': 'C2C 邀請與四語 FAQ',
          en: 'Referrals & FAQ',
        },
        status: 'planned',
        sliceTag: 'S7.2',
        plannedSummary: {
          'zh-Hans': '邀请返佣规则、站点公告与四语帮助中心文章管理，待 S7.2 切片接入。',
          'zh-Hant': '邀請返傭規則、站點公告與四語幫助中心文章管理，待 S7.2 切片接入。',
          en: 'Referral incentives, site notices, and 4-language FAQ articles. Unlocked in S7.2.',
        },
      },
    ],
  },
  {
    id: 'analytics',
    label: {
      'zh-Hans': '事件与经营宽表',
      'zh-Hant': '事件與經營寬表',
      en: 'Events & P&L',
    },
    defaultOpen: false,
    items: [
      {
        id: 'event-center',
        label: {
          'zh-Hans': '异步事件中心',
          'zh-Hant': '異步事件中心',
          en: 'Async Event Center',
        },
        status: 'planned',
        sliceTag: 'S6.2',
        plannedSummary: {
          'zh-Hans': 'Outbox 投递监控、NATS JetStream 死信检索与幂等重放，待 S6.2 切片接入。',
          'zh-Hant': 'Outbox 投遞監控、NATS JetStream 死信檢索與冪等重放，待 S6.2 切片接入。',
          en: 'Outbox delivery monitoring, JetStream DLQ inspection, and idempotent replay. Unlocked in S6.2.',
        },
      },
      {
        id: 'pnl-wide',
        label: {
          'zh-Hans': '经营损益宽表',
          'zh-Hant': '經營損益寬表',
          en: 'P&L Analytics',
        },
        status: 'planned',
        sliceTag: 'S6.3',
        plannedSummary: {
          'zh-Hans': '站点级充值、抽卡毛利、回购与履约成本宽表分析，待 S6.3 切片接入。',
          'zh-Hant': '站點級充值、抽卡毛利、回購與履約成本寬表分析，待 S6.3 切片接入。',
          en: 'Site-level topup, pack margin, buyback, and fulfillment P&L analytics. Unlocked in S6.3.',
        },
      },
    ],
  },
];

export function findNavItem(id: AdminViewId): { group: NavGroupConfig; item: NavItemConfig } | null {
  for (const group of ADMIN_NAV_GROUPS) {
    const item = group.items.find((it) => it.id === id);
    if (item) return { group, item };
  }
  return null;
}

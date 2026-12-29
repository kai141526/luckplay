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
  | 'risk-anti-abuse'
  | 'anomaly-audit'
  | 'shipping-zones'
  | 'procurement'
  | 'fulfillment'
  | 'mkt-overview'
  | 'mkt-campaigns'
  | 'mkt-vouchers'
  | 'mkt-redeem'
  | 'growth-c2c'
  | 'cms-banners'
  | 'cms-faq'
  | 'cms-popups'
  | 'event-center'
  | 'pnl-wide'
  | 'ops-otp'
  | 'ops-notifications'
  | 'ops-oracle'
  | 'ops-jobs'
  | 'sys-rbac';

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
    defaultOpen: true,
    items: [
      {
        id: 'tcg-catalog',
        label: {
          'zh-Hans': '商品库与评级卡',
          'zh-Hant': '商品庫與評級卡',
          en: 'TCG SKU Catalog',
        },
        status: 'live',
        sliceTag: 'S2.1',
        requiredPerm: 'catalog:sku:read',
      },
      {
        id: 'tcg-stock',
        label: {
          'zh-Hans': '主仓与库位 WMS',
          'zh-Hant': '主倉與庫位 WMS',
          en: 'Warehouse & Bins',
        },
        status: 'live',
        sliceTag: 'S2.2',
        requiredPerm: 'warehouse:bin:read',
      },
      {
        id: 'pack-studio',
        label: {
          'zh-Hans': 'Pack Studio 组包',
          'zh-Hant': 'Pack Studio 組包',
          en: 'Pack Studio',
        },
        status: 'live',
        sliceTag: 'S2.3',
        requiredPerm: 'pack:studio:read',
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
    defaultOpen: true,
    items: [
      {
        id: 'cashout-review',
        label: {
          'zh-Hans': '折现审批与风控抽屉',
          'zh-Hant': '折現審批與風控抽屜',
          en: 'Cashout & Risk Drawer',
        },
        status: 'live',
        sliceTag: 'S4.2',
        requiredPerm: 'cashout:read',
      },
      {
        id: 'risk-anti-abuse',
        label: {
          'zh-Hans': '防羊毛与反作弊中心',
          'zh-Hant': '防羊毛與反作弊中心',
          en: 'Anti-Abuse & Sybil',
        },
        status: 'live',
        sliceTag: 'S8.6',
        requiredPerm: 'risk:anti_abuse:read',
      },
      {
        id: 'anomaly-audit',
        label: {
          'zh-Hans': '异常单与退款查证',
          'zh-Hant': '異常單與退款查證',
          en: 'Anomaly & Refunds',
        },
        status: 'live',
        sliceTag: 'S4.3',
        requiredPerm: 'cashout:read',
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
    defaultOpen: true,
    items: [
      {
        id: 'shipping-zones',
        label: {
          'zh-Hans': '邮编运区与运费',
          'zh-Hant': '郵編運區與運費',
          en: 'Shipping Zones',
        },
        status: 'live',
        sliceTag: 'S5.1',
        requiredPerm: 'shipping:zone:read',
      },
      {
        id: 'procurement',
        label: {
          'zh-Hans': '待买清单与签收',
          'zh-Hant': '待買清單與簽收',
          en: 'Procurement Tasks',
        },
        status: 'live',
        sliceTag: 'S5.4',
        requiredPerm: 'procurement:task:read',
      },
      {
        id: 'fulfillment',
        label: {
          'zh-Hans': '发货工作台',
          'zh-Hant': '發貨工作台',
          en: 'Fulfillment Workbench',
        },
        status: 'live',
        sliceTag: 'S5.4',
        requiredPerm: 'fulfillment:parcel:read',
      },
    ],
  },
  {
    id: 'marketing',
    label: {
      'zh-Hans': '营销中心',
      'zh-Hant': '營銷中心',
      en: 'Marketing Center',
    },
    defaultOpen: true,
    items: [
      {
        id: 'mkt-overview',
        label: {
          'zh-Hans': '概览与托管预算池',
          'zh-Hant': '概覽與託管預算池',
          en: 'Escrow & Overview',
        },
        status: 'live',
        sliceTag: 'S7.1',
        requiredPerm: 'marketing:read',
      },
      {
        id: 'mkt-campaigns',
        label: {
          'zh-Hans': '活动与周签排期',
          'zh-Hant': '活動與週簽排期',
          en: 'Campaigns & Weekly',
        },
        status: 'live',
        sliceTag: 'S7.1',
        requiredPerm: 'marketing:read',
      },
      {
        id: 'mkt-vouchers',
        label: {
          'zh-Hans': '卡券与定向直发',
          'zh-Hant': '卡券與定向直發',
          en: 'Vouchers & Grants',
        },
        status: 'live',
        sliceTag: 'S7.1',
        requiredPerm: 'marketing:read',
      },
      {
        id: 'mkt-redeem',
        label: {
          'zh-Hans': '口令兑换码',
          'zh-Hant': '口令兌換碼',
          en: 'Redeem Codes',
        },
        status: 'live',
        sliceTag: 'S7.1',
        requiredPerm: 'marketing:read',
      },
      {
        id: 'growth-c2c',
        label: {
          'zh-Hans': '好友邀请返佣',
          'zh-Hant': '好友邀請返傭',
          en: 'C2C Referrals',
        },
        status: 'live',
        sliceTag: 'S7.2',
        requiredPerm: 'marketing:referral:read',
      },
    ],
  },
  {
    id: 'cms',
    label: {
      'zh-Hans': '内容管理 CMS',
      'zh-Hant': '內容管理 CMS',
      en: 'Content CMS',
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
        status: 'live',
        sliceTag: 'S3.4',
        requiredPerm: 'cms:banner:read',
      },
      {
        id: 'cms-faq',
        label: {
          'zh-Hans': '四语帮助中心 FAQ',
          'zh-Hant': '四語幫助中心 FAQ',
          en: '4-Language FAQ',
        },
        status: 'live',
        sliceTag: 'S7.2',
        requiredPerm: 'cms:faq:read',
      },
      {
        id: 'cms-popups',
        label: {
          'zh-Hans': 'C 端公告与玩家消息',
          'zh-Hant': 'C 端公告與玩家消息',
          en: 'Player Popups & Inbox',
        },
        status: 'live',
        sliceTag: 'S8.5',
        requiredPerm: 'cms:popup:read',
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
    defaultOpen: true,
    items: [
      {
        id: 'ops-otp',
        label: { 'zh-Hans': '验证码监控中心', 'zh-Hant': '驗證碼監控中心', en: 'OTP Monitor' },
        status: 'live', sliceTag: 'S9.3', requiredPerm: 'risk:anti_abuse:read',
      },
      {
        id: 'ops-notifications',
        label: {
          'zh-Hans': '通知与告警中心',
          'zh-Hant': '通知與告警中心',
          en: 'Notifications & Alerts',
        },
        status: 'live',
        sliceTag: 'S8.4',
        requiredPerm: 'ops:notif:read',
      },
      {
        id: 'event-center',
        label: {
          'zh-Hans': '异步事件中心',
          'zh-Hant': '異步事件中心',
          en: 'Async Event Center',
        },
        status: 'live',
        sliceTag: 'S6.2',
        requiredPerm: 'event:delivery:read',
      },
      {
        id: 'pnl-wide',
        label: {
          'zh-Hans': '经营损益宽表',
          'zh-Hant': '經營損益寬表',
          en: 'P&L Analytics',
        },
        status: 'live',
        sliceTag: 'S6.3',
        requiredPerm: 'report:financial:read',
      },
      {
        id: 'ops-oracle',
        label: {
          'zh-Hans': '外部行情与比价',
          'zh-Hant': '外部行情與比價',
          en: 'External Quotes & Pricing',
        },
        status: 'live',
        sliceTag: 'S8.1+S8.2',
        requiredPerm: 'oracle:config:read',
      },
      {
        id: 'ops-jobs',
        label: {
          'zh-Hans': '后台任务调度',
          'zh-Hant': '後台任務排程',
          en: 'Background Job Scheduler',
        },
        status: 'live',
        sliceTag: 'S8.3',
        requiredPerm: 'ops:jobs:read',
      },
    ],
  },
  {
    id: 'system',
    label: {
      'zh-Hans': '系统与权限管理',
      'zh-Hant': '系統與權限管理',
      en: 'System & RBAC',
    },
    defaultOpen: true,
    items: [
      {
        id: 'sys-rbac',
        label: {
          'zh-Hans': '管理员与权限管理',
          'zh-Hant': '管理員與權限管理',
          en: 'Operators, Roles & Menus',
        },
        status: 'live',
        sliceTag: 'S10.1',
        requiredPerm: 'sys:operator:read',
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

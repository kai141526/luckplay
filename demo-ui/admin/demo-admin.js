/* Luckplay Admin Console — Code-Aligned Standalone Prototype (Zone 5)
 * Strictly aligned with luckplay-admin React codebase (menuConfig.ts + luka-admin.css).
 * Zero external network calls; runs directly via file:// or http://.
 */
(function () {
  'use strict';

  var T1E8 = 100000000;
  var IMG_BASE = '../shared/prototype/assets/';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function r2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
  function fmtNum(n) { return Number(n || 0).toLocaleString('en-US'); }
  function fmtMoney(v, cur) {
    var sym = cur === 'MYR' ? 'RM ' : '฿';
    return sym + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function randCode(len) {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
    for (var i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }
  function todayCompact() {
    var d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  function largestRemainderAlloc(rawShares, totalInt, skus) {
    var floors = rawShares.map(function (v) { return Math.max(1, Math.floor(v)); });
    var rem = totalInt - floors.reduce(function (s, v) { return s + v; }, 0);
    var order = rawShares.map(function (v, i) {
      return { i: i, frac: v - Math.floor(v), key: String((skus[i] && (skus[i].sku_code || skus[i].id)) || i) };
    }).sort(function (a, b) { return (b.frac - a.frac) || a.key.localeCompare(b.key); });
    var idx = 0;
    while (rem !== 0 && order.length) {
      var t = order[idx % order.length].i;
      if (rem > 0) { floors[t] += 1; rem -= 1; }
      else if (floors[t] > 1) { floors[t] -= 1; rem += 1; }
      idx += 1;
      if (idx > order.length * 8 && rem < 0) break;
    }
    return floors;
  }

  // Exact 7 groups & 26 live menus from luckplay-admin/src/app/menuConfig.ts
  var NAV_GROUPS = [
    {
      id: 'config', defaultOpen: true,
      label: { 'zh-Hans': '站点与公共配置', 'zh-Hant': '站點與公共配置', en: 'Site & Common Config' },
      items: [
        { id: 'sites', sliceTag: 'S1.1', label: { 'zh-Hans': '多国站点配置', 'zh-Hant': '多國站點配置', en: 'Multi-Site Config' } },
        { id: 'policies', sliceTag: 'S1.1', label: { 'zh-Hans': '业务策略版本', 'zh-Hant': '業務策略版本', en: 'Policy Versions' } },
        { id: 'fx-rates', sliceTag: 'S1.1', label: { 'zh-Hans': '双边汇率与双签', 'zh-Hant': '雙邊匯率與雙簽', en: 'FX Rates & Cosign' } },
        { id: 'treasury', sliceTag: 'S1.3', label: { 'zh-Hans': '资金储备注资', 'zh-Hant': '資金儲備注資', en: 'Treasury Reserve' } },
      ],
    },
    {
      id: 'tcg', defaultOpen: true,
      label: { 'zh-Hans': 'TCG 商品与仓配', 'zh-Hant': 'TCG 商品與倉配', en: 'TCG Catalog & Packs' },
      items: [
        { id: 'tcg-catalog', sliceTag: 'S2.1', label: { 'zh-Hans': '商品库与评级卡', 'zh-Hant': '商品庫與評級卡', en: 'TCG SKU Catalog' } },
        { id: 'tcg-stock', sliceTag: 'S2.2', label: { 'zh-Hans': '主仓与库位 WMS', 'zh-Hant': '主倉與庫位 WMS', en: 'Warehouse & Bins' } },
        { id: 'pack-studio', sliceTag: 'S2.3', label: { 'zh-Hans': 'Pack Studio 组包', 'zh-Hant': 'Pack Studio 組包', en: 'Pack Studio' } },
      ],
    },
    {
      id: 'finance', defaultOpen: true,
      label: { 'zh-Hans': '资金与风控审批', 'zh-Hant': '資金與風控審批', en: 'Finance & Risk' },
      items: [
        { id: 'cashout-review', sliceTag: 'S4.2', label: { 'zh-Hans': '折现审批与风控抽屉', 'zh-Hant': '折現審批與風控抽屜', en: 'Cashout & Risk Drawer' } },
        { id: 'risk-anti-abuse', sliceTag: 'S8.6', label: { 'zh-Hans': '防羊毛与反作弊中心', 'zh-Hant': '防羊毛與反作弊中心', en: 'Anti-Abuse & Sybil' } },
        { id: 'anomaly-audit', sliceTag: 'S4.3', label: { 'zh-Hans': '异常单与退款查证', 'zh-Hant': '異常單與退款查證', en: 'Anomaly & Refunds' } },
      ],
    },
    {
      id: 'fulfillment', defaultOpen: true,
      label: { 'zh-Hans': '履约与采购', 'zh-Hant': '履約與採購', en: 'Fulfillment & Supply' },
      items: [
        { id: 'shipping-zones', sliceTag: 'S5.1', label: { 'zh-Hans': '邮编运区与运费', 'zh-Hant': '郵編運區與運費', en: 'Shipping Zones' } },
        { id: 'procurement', sliceTag: 'S5.4', label: { 'zh-Hans': '待买清单与签收', 'zh-Hant': '待買清單與簽收', en: 'Procurement Tasks' } },
        { id: 'fulfillment', sliceTag: 'S5.4', label: { 'zh-Hans': '发货工作台', 'zh-Hant': '發貨工作台', en: 'Fulfillment Workbench' } },
      ],
    },
    {
      id: 'marketing', defaultOpen: false,
      label: { 'zh-Hans': '营销中心', 'zh-Hant': '營銷中心', en: 'Marketing Center' },
      items: [
        { id: 'mkt-overview', sliceTag: 'S7.1', label: { 'zh-Hans': '概览与托管预算池', 'zh-Hant': '概覽與託管預算池', en: 'Escrow & Overview' } },
        { id: 'mkt-campaigns', sliceTag: 'S7.1', label: { 'zh-Hans': '活动与周签排期', 'zh-Hant': '活動與週簽排期', en: 'Campaigns & Weekly' } },
        { id: 'mkt-vouchers', sliceTag: 'S7.1', label: { 'zh-Hans': '卡券与定向直发', 'zh-Hant': '卡券與定向直發', en: 'Vouchers & Grants' } },
        { id: 'mkt-redeem', sliceTag: 'S7.1', label: { 'zh-Hans': '口令兑换码', 'zh-Hant': '口令兌換碼', en: 'Redeem Codes' } },
        { id: 'growth-c2c', sliceTag: 'S10.3', label: { 'zh-Hans': '好友邀请返佣', 'zh-Hant': '好友邀請返傭', en: 'C2C Referrals' } },
      ],
    },
    {
      id: 'cms', defaultOpen: false,
      label: { 'zh-Hans': '内容管理 CMS', 'zh-Hant': '內容管理 CMS', en: 'Content CMS' },
      items: [
        { id: 'cms-banners', sliceTag: 'S3.4', label: { 'zh-Hans': '首页轮播图配置', 'zh-Hant': '首頁輪播圖配置', en: 'Home Hero Banners' } },
        { id: 'cms-faq', sliceTag: 'S7.2', label: { 'zh-Hans': '四语帮助中心 FAQ', 'zh-Hant': '四語幫助中心 FAQ', en: '4-Language FAQ' } },
        { id: 'cms-popups', sliceTag: 'S8.5', label: { 'zh-Hans': 'C 端公告与玩家消息', 'zh-Hant': 'C 端公告與玩家消息', en: 'Player Popups & Inbox' } },
      ],
    },
    {
      id: 'analytics', defaultOpen: true,
      label: { 'zh-Hans': '事件与经营宽表', 'zh-Hant': '事件與經營寬表', en: 'Events & P&L' },
      items: [
        { id: 'ops-otp', sliceTag: 'S9.3', label: { 'zh-Hans': '验证码监控中心', 'zh-Hant': '驗證碼監控中心', en: 'OTP Monitor' } },
        { id: 'ops-notifications', sliceTag: 'S8.4', label: { 'zh-Hans': '通知与告警中心', 'zh-Hant': '通知與告警中心', en: 'Notifications & Alerts' } },
        { id: 'event-center', sliceTag: 'S6.2', label: { 'zh-Hans': '异步事件中心', 'zh-Hant': '異步事件中心', en: 'Async Event Center' } },
        { id: 'pnl-wide', sliceTag: 'S6.3', label: { 'zh-Hans': '经营损益宽表', 'zh-Hant': '經營損益寬表', en: 'P&L Analytics' } },
        { id: 'ops-oracle', sliceTag: 'S8.1+S8.2', label: { 'zh-Hans': '外部行情与比价', 'zh-Hant': '外部行情與比價', en: 'External Quotes & Pricing' } },
        { id: 'ops-jobs', sliceTag: 'S8.3', label: { 'zh-Hans': '后台任务调度', 'zh-Hant': '後台任務排程', en: 'Background Job Scheduler' } },
      ],
    },
    {
      id: 'system', defaultOpen: true,
      label: { 'zh-Hans': '系统与权限管理', 'zh-Hant': '系統與權限管理', en: 'System & RBAC' },
      items: [
        { id: 'sys-rbac', sliceTag: 'S10.1', label: { 'zh-Hans': '管理员与权限管理', 'zh-Hant': '管理員與權限管理', en: 'Operators, Roles & Menus' } },
      ],
    },
  ];

  // Realistic Mock Data aligned with luckplay_local TH site
  var DATA = {
    sites: [
      { site_code: 'TH', name: 'Thailand', currency: 'THB', iana_timezone: 'Asia/Bangkok', is_enabled: true, first_topup_min: 100, buyback_bps: 9000, cashout_bps: 8500, fee_bps: 210 },
      { site_code: 'MY', name: 'Malaysia', currency: 'MYR', iana_timezone: 'Asia/Kuala_Lumpur', is_enabled: false, first_topup_min: 30, buyback_bps: 9000, cashout_bps: 8500, fee_bps: 210 },
    ],
    ips: [
      { ip_code: 'PKM', name_en: 'Pokémon', name_zh: '宝可梦', name_th: 'โปเกมอน', name_hant: '寶可夢', sort_order: 10, is_enabled: true, seeded: true },
      { ip_code: 'OP', name_en: 'One Piece', name_zh: '海贼王', name_th: 'วันพีซ', name_hant: '航海王', sort_order: 20, is_enabled: true, seeded: true },
      { ip_code: 'OTHER', name_en: 'Other', name_zh: '其他', name_th: '', name_hant: '', sort_order: 30, is_enabled: true, seeded: false },
    ],
    skus: [
      { id: 'sku-1', sku_code: 'PKM-PSA10-S6A-095', ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: 'PSA 10 Umbreon VMAX Alt #095', tier: 'CHASE', grade_entity: 'PSA', grade_score: '10', print_lang: 'JP', fmv_thb: 2600, oracle_usd: 74.80, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 2, stock_alloc: 6, drawn_count: 14, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-umbreon.png', certs: ['91847201', '91847202', '91847203', '91847204', '91847205', '91847206', '91847207', '91847208'] },
      { id: 'sku-2', sku_code: 'PKM-PSA10-SVP-085', ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: 'PSA 10 Pikachu Grey Felt Hat', tier: 'CHASE', grade_entity: 'PSA', grade_score: '10', print_lang: 'EN', fmv_thb: 1850, oracle_usd: 53.20, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 3, stock_alloc: 8, drawn_count: 19, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-felt-hat.png', certs: ['88310411', '88310412', '88310413', '88310414', '88310415', '88310416'] },
      { id: 'sku-3', sku_code: 'PKM-PSA10-S12-110', ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: 'PSA 10 Lugia V Alt #110', tier: 'CHASE', grade_entity: 'PSA', grade_score: '10', print_lang: 'JP', fmv_thb: 1680, oracle_usd: 48.50, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 1, stock_alloc: 4, drawn_count: 11, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-lugia.png', certs: ['90211301', '90211302', '90211303', '90211304', '90211305'] },
      { id: 'sku-4', sku_code: 'PKM-CGC10-SV4A-347', ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: 'CGC 10 Mew ex SAR #347', tier: 'EPIC', grade_entity: 'CGC', grade_score: '10', print_lang: 'JP', fmv_thb: 690, oracle_usd: 19.90, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 5, stock_alloc: 12, drawn_count: 38, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-mew.png', certs: ['140100991', '140100992', '140100993', '140100994', '140100995'] },
      { id: 'sku-5', sku_code: 'PKM-PSA10-SV4A-349', ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: 'PSA 10 Charizard ex SAR #349', tier: 'EPIC', grade_entity: 'PSA', grade_score: '10', print_lang: 'JP', fmv_thb: 540, oracle_usd: 15.60, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 6, stock_alloc: 14, drawn_count: 42, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-charizard.png', certs: ['92330101', '92330102', '92330103', '92330104', '92330105'] },
      { id: 'sku-6', sku_code: 'PKM-PSA9-SV2A-169', ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: 'PSA 9 Charmeleon AR #169', tier: 'EPIC', grade_entity: 'PSA', grade_score: '9', print_lang: 'JP', fmv_thb: 380, oracle_usd: 11.00, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 4, stock_alloc: 15, drawn_count: 35, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-charmeleon.png', certs: ['92440101', '92440102', '92440103'] },
      { id: 'sku-7', sku_code: 'PKM-RAW-S12A-221', ip_code: 'PKM', sku_type: 'RAW_CARD', display_name: 'Mewtwo VSTAR SAR (Raw NM)', tier: 'RARE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 145, oracle_usd: 4.20, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 18, stock_alloc: 40, drawn_count: 112, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-mewtwo.png', certs: [] },
      { id: 'sku-8', sku_code: 'PKM-RAW-S8B-245', ip_code: 'PKM', sku_type: 'RAW_CARD', display_name: 'Umbreon VMAX CSR (Raw NM)', tier: 'RARE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 115, oracle_usd: 3.30, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 20, stock_alloc: 45, drawn_count: 138, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-umbreon-csr.png', certs: [] },
      { id: 'sku-9', sku_code: 'PKM-RAW-SV2A-173', ip_code: 'PKM', sku_type: 'RAW_CARD', display_name: 'Pikachu 151 AR (Raw NM)', tier: 'BASE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 48, oracle_usd: 1.40, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 60, stock_alloc: 180, drawn_count: 486, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-pikachu151.png', certs: [] },
      { id: 'sku-10', sku_code: 'PKM-RAW-SV5A-078', ip_code: 'PKM', sku_type: 'RAW_CARD', display_name: 'Eevee Crimson Haze AR (Raw NM)', tier: 'BASE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 42, oracle_usd: 1.20, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 75, stock_alloc: 200, drawn_count: 533, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-eevee.png', certs: [] },
      { id: 'sku-11', sku_code: 'OP-BGS95-OP05-119', ip_code: 'OP', sku_type: 'GRADED_CARD', display_name: 'BGS 9.5 Gear 5 Luffy Manga', tier: 'CHASE', grade_entity: 'BGS', grade_score: '9.5', print_lang: 'JP', fmv_thb: 3200, oracle_usd: 92.50, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 1, stock_alloc: 6, drawn_count: 9, supply_mode: 'PREORDER_QUOTA', img: IMG_BASE + 'raw-card-manga.png', certs: ['0016882911', '0016882912'] },
      { id: 'sku-12', sku_code: 'OP-PSA10-OP01-120', ip_code: 'OP', sku_type: 'GRADED_CARD', display_name: 'PSA 10 Shanks Manga OP-01', tier: 'CHASE', grade_entity: 'PSA', grade_score: '10', print_lang: 'JP', fmv_thb: 2890, oracle_usd: 83.40, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 2, stock_alloc: 6, drawn_count: 12, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-shanks.png', certs: ['91008811', '91008812', '91008813'] },
      { id: 'sku-13', sku_code: 'OP-PSA10-OP01-016', ip_code: 'OP', sku_type: 'GRADED_CARD', display_name: 'PSA 10 Nami Alt Art OP01-016', tier: 'EPIC', grade_entity: 'PSA', grade_score: '10', print_lang: 'JP', fmv_thb: 620, oracle_usd: 17.90, oracle_src: 'PriceCharting', valid_until: '2027-01-15', stock_unalloc: 5, stock_alloc: 14, drawn_count: 45, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-nami.png', certs: ['91009911', '91009912'] },
      { id: 'sku-14', sku_code: 'OP-RAW-OP05-098', ip_code: 'OP', sku_type: 'RAW_CARD', display_name: 'Enel SP Alt Art (Raw NM)', tier: 'RARE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 160, oracle_usd: 4.60, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 18, stock_alloc: 42, drawn_count: 120, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-enel.png', certs: [] },
      { id: 'sku-15', sku_code: 'OP-RAW-OP01-025', ip_code: 'OP', sku_type: 'RAW_CARD', display_name: 'Roronoa Zoro SR (Raw NM)', tier: 'BASE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 55, oracle_usd: 1.60, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 50, stock_alloc: 150, drawn_count: 340, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-zoro.png', certs: [] },
      { id: 'sku-16', sku_code: 'OP-RAW-EB01-006', ip_code: 'OP', sku_type: 'RAW_CARD', display_name: 'Tony Tony Chopper SR (Raw NM)', tier: 'BASE', grade_entity: '', grade_score: '', print_lang: 'JP', fmv_thb: 46, oracle_usd: 1.35, oracle_src: 'TCGPlayer', valid_until: '2027-01-15', stock_unalloc: 55, stock_alloc: 160, drawn_count: 366, supply_mode: 'IN_VAULT', img: IMG_BASE + 'raw-card-chopper.png', certs: [] },
    ],
    warehouses: [
      { id: 'wh-th-main', code: 'TH-BKK-MAIN', name: '曼谷主履约仓' },
      { id: 'wh-th-vip', code: 'TH-BKK-VAULT', name: '曼谷高值恒温金库' },
    ],
    templates: [
      { code: 'TPL-GOLD-01', name: '皇冠鎏金', family: 'LUXURY', img: IMG_BASE + 'cut-pack-crown-gold.png' },
      { code: 'TPL-SLV-02', name: '银霜星耀', family: 'CLASSIC', img: IMG_BASE + 'cut-pack-pkm-silver.png' },
      { code: 'TPL-CRM-03', name: '绯红四皇', family: 'ANIME', img: IMG_BASE + 'cut-pack-onepiece-crimson.png' },
      { code: 'TPL-NEO-04', name: '赛博炫紫', family: 'NEON', img: IMG_BASE + 'cut-pack-crown-gold.png' },
      { code: 'TPL-OBS-05', name: '黑曜鎏银', family: 'LUXURY', img: IMG_BASE + 'cut-pack-pkm-silver.png' },
      { code: 'TPL-EMR-06', name: '翡翠幻境', family: 'CLASSIC', img: IMG_BASE + 'cut-pack-onepiece-crimson.png' },
      { code: 'TPL-SUN-07', name: '烈阳炽金', family: 'ANIME', img: IMG_BASE + 'cut-pack-crown-gold.png' },
      { code: 'TPL-ICE-08', name: '极地冰晶', family: 'NEON', img: IMG_BASE + 'cut-pack-pkm-silver.png' },
    ],
    packs: [
      {
        id: 'pack-crown-chase',
        pack_code: 'PACK-TH-PKM-20261220-C8G1',
        display_name: 'Crown Chase Gold',
        ip_code: 'PKM',
        warehouse_id: 'wh-th-main',
        pack_mode: 'VENDING',
        pricing_mode: 'FIXED_LOCAL',
        price_thb: 95,
        base_price_usd: 2.75,
        target_margin_pct: 12.0,
        container_type: 'FOIL_POUCH',
        sort_order: 10,
        status: 'PUBLISHED',
        version_no: 14,
        revision: 22,
        sold_count: 1428,
        remaining_stock: 524,
        tag_label: 'PSA 10 Chase',
        template_code: 'TPL-GOLD-01',
        cover_url: IMG_BASE + 'cut-pack-crown-gold.png',
        custom_cover: false,
        show_title_on_cover: true,
        cover_layers: [
          { sku_id: 'sku-1', img: IMG_BASE + 'raw-card-umbreon.png', x: 50, y: 46, scale: 1.0, rot: 0 },
          { sku_id: 'sku-2', img: IMG_BASE + 'raw-card-felt-hat.png', x: 24, y: 52, scale: 0.85, rot: -12 },
        ],
        allocMode: 'EQUAL_IN_TIER',
        defaultTiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2400000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12000000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85300000 },
        ],
        tiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2400000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12000000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85300000 },
        ],
        poolItems: [
          { sku_id: 'sku-1', tier_code: 'CHASE' },
          { sku_id: 'sku-2', tier_code: 'CHASE' },
          { sku_id: 'sku-3', tier_code: 'CHASE' },
          { sku_id: 'sku-4', tier_code: 'EPIC' },
          { sku_id: 'sku-5', tier_code: 'EPIC' },
          { sku_id: 'sku-6', tier_code: 'EPIC' },
          { sku_id: 'sku-7', tier_code: 'RARE' },
          { sku_id: 'sku-8', tier_code: 'RARE' },
          { sku_id: 'sku-9', tier_code: 'BASE' },
          { sku_id: 'sku-10', tier_code: 'BASE' },
        ],
        skuWeightsMap: {},
        lockedSkus: {},
      },
      {
        id: 'pack-pkm-starter',
        pack_code: 'PACK-TH-PKM-20261221-S5T2',
        display_name: 'Pokémon Raw & Graded',
        ip_code: 'PKM',
        warehouse_id: 'wh-th-main',
        pack_mode: 'VENDING',
        pricing_mode: 'FIXED_LOCAL',
        price_thb: 75,
        base_price_usd: 2.15,
        target_margin_pct: 10.0,
        container_type: 'FOIL_POUCH',
        sort_order: 20,
        status: 'PUBLISHED',
        version_no: 8,
        revision: 12,
        sold_count: 3190,
        remaining_stock: 499,
        tag_label: '热门入门',
        template_code: 'TPL-SLV-02',
        cover_url: IMG_BASE + 'cut-pack-pkm-silver.png',
        custom_cover: false,
        show_title_on_cover: true,
        cover_layers: [
          { sku_id: 'sku-2', img: IMG_BASE + 'raw-card-felt-hat.png', x: 50, y: 46, scale: 1.0, rot: 0 },
        ],
        allocMode: 'EQUAL_IN_TIER',
        defaultTiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 200000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 1800000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 10000000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 88000000 },
        ],
        tiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 200000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 1800000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 10000000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 88000000 },
        ],
        poolItems: [
          { sku_id: 'sku-2', tier_code: 'CHASE' },
          { sku_id: 'sku-4', tier_code: 'EPIC' },
          { sku_id: 'sku-5', tier_code: 'EPIC' },
          { sku_id: 'sku-7', tier_code: 'RARE' },
          { sku_id: 'sku-8', tier_code: 'RARE' },
          { sku_id: 'sku-9', tier_code: 'BASE' },
          { sku_id: 'sku-10', tier_code: 'BASE' },
        ],
        skuWeightsMap: {},
        lockedSkus: {},
      },
      {
        id: 'pack-op-yonko',
        pack_code: 'PACK-TH-OP-20261222-Y9M4',
        display_name: 'One Piece Yonko Manga',
        ip_code: 'OP',
        warehouse_id: 'wh-th-vip',
        pack_mode: 'VENDING',
        pricing_mode: 'FIXED_LOCAL',
        price_thb: 110,
        base_price_usd: 3.15,
        target_margin_pct: 12.0,
        container_type: 'FOIL_POUCH',
        sort_order: 30,
        status: 'PUBLISHED',
        version_no: 6,
        revision: 9,
        sold_count: 892,
        remaining_stock: 378,
        tag_label: 'Manga Chase',
        template_code: 'TPL-CRM-03',
        cover_url: IMG_BASE + 'cut-pack-onepiece-crimson.png',
        custom_cover: false,
        show_title_on_cover: true,
        cover_layers: [
          { sku_id: 'sku-11', img: IMG_BASE + 'raw-card-manga.png', x: 50, y: 46, scale: 1.0, rot: 0 },
        ],
        allocMode: 'EQUAL_IN_TIER',
        defaultTiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2500000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12200000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85000000 },
        ],
        tiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2500000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12200000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85000000 },
        ],
        poolItems: [
          { sku_id: 'sku-11', tier_code: 'CHASE' },
          { sku_id: 'sku-12', tier_code: 'CHASE' },
          { sku_id: 'sku-13', tier_code: 'EPIC' },
          { sku_id: 'sku-14', tier_code: 'RARE' },
          { sku_id: 'sku-15', tier_code: 'BASE' },
          { sku_id: 'sku-16', tier_code: 'BASE' },
        ],
        skuWeightsMap: {},
        lockedSkus: {},
      },
      {
        id: 'pack-pkm-draft',
        pack_code: 'PACK-TH-PKM-20261225-D4F8',
        display_name: 'Scarlet & Violet Winter Draft',
        ip_code: 'PKM',
        warehouse_id: 'wh-th-main',
        pack_mode: 'VENDING',
        pricing_mode: 'FIXED_LOCAL',
        price_thb: 88,
        base_price_usd: 2.55,
        target_margin_pct: 10.0,
        container_type: 'FOIL_POUCH',
        sort_order: 40,
        status: 'DRAFT',
        version_no: 0,
        revision: 2,
        sold_count: 0,
        remaining_stock: 465,
        tag_label: '待上架草稿',
        template_code: 'TPL-OBS-05',
        cover_url: IMG_BASE + 'cut-pack-pkm-silver.png',
        custom_cover: false,
        show_title_on_cover: true,
        cover_layers: [],
        allocMode: 'EQUAL_IN_TIER',
        defaultTiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2200000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12500000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85000000 },
        ],
        tiers: [
          { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
          { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2200000 },
          { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12500000 },
          { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85000000 },
        ],
        poolItems: [
          { sku_id: 'sku-1', tier_code: 'CHASE' },
          { sku_id: 'sku-5', tier_code: 'EPIC' },
          { sku_id: 'sku-7', tier_code: 'RARE' },
          { sku_id: 'sku-9', tier_code: 'BASE' },
          { sku_id: 'sku-10', tier_code: 'BASE' },
        ],
        skuWeightsMap: {},
        lockedSkus: {},
      },
    ],
    notifications: [
      { id: 'ntf-1', severity: 'CRITICAL', title: '价格熔断预警 · PSA 10 Umbreon VMAX 外部行情波动 -14.2%', targetView: 'ops-oracle', createdAt: '10 分钟前', read: false },
      { id: 'ntf-2', severity: 'HIGH', title: '大额折现待 2/2 异员双签 · PBO-20261225-0082 (฿4,250.00)', targetView: 'cashout-review', createdAt: '28 分钟前', read: false },
      { id: 'ntf-3', severity: 'MEDIUM', title: '先挂配额采购单 SLA < 24h · PRC-202612-03 (BGS 9.5 Luffy)', targetView: 'procurement', createdAt: '1 小时前', read: true },
    ],
    cashouts: [
      { id: 'PBO-20261225-0082', uid: 'USR-8B21C4', cards: 'PSA 10 Umbreon VMAX + 2 张', gross: 4250, fee: 25, net: 4225, rail: 'FIAT + USDT', routing: '2/2 异员双签', signer1: 'ops_bkk_1', status: 'PENDING_COSIGN', risk: 'MEDIUM' },
      { id: 'PBO-20261225-0079', uid: 'USR-7F3A91', cards: 'PSA 10 Charizard ex SAR', gross: 459, fee: 10, net: 449, rail: 'PromptPay', routing: '1/1 单签复核', signer1: '', status: 'PENDING_REVIEW', risk: 'LOW' },
      { id: 'PBO-20261225-0061', uid: 'USR-9D44E1', cards: 'CGC 10 Mew ex SAR', gross: 586.5, fee: 10, net: 576.5, rail: 'PromptPay', routing: '风控拦截', signer1: '', status: 'ON_HOLD', risk: 'HIGH' },
    ],
    shippingZones: [
      { id: 'zn-bkk', name: '曼谷都会区 (BKK Metro)', zipRanges: '10100-10900, 11000-11150, 12000-12150', boxFee: 65, sealedFee: 120, insRate: 1.5, insMin: 15, eta: '1-2 工作日' },
      { id: 'zn-prov', name: '泰国其他府 (Upcountry)', zipRanges: '13000-96220', boxFee: 95, sealedFee: 160, insRate: 1.5, insMin: 20, eta: '2-4 工作日' },
    ],
    // S10.1 RBAC Management Mock Data (reuses sys_operators / sys_roles / sys_menus)
    sysMenus: [
      { id: '2001', parent_id: '0', menu_code: 'sys_sites_dir', perm_code: 'site:config:read', menu_type: 'DIR', title_zh: '站点与公共配置', title_en: 'Sites & Config', route_path: '/sites', sort_order: 10, enabled: true, protected: false },
      { id: '2002', parent_id: '2001', menu_code: 'site_config_page', perm_code: 'site:config:read', menu_type: 'MENU', title_zh: '多国站点配置', title_en: 'Multi-Site Config', route_path: '/sites/config', sort_order: 11, enabled: true, protected: false },
      { id: '2003', parent_id: '2002', menu_code: 'site_config_edit', perm_code: 'site:config:write', menu_type: 'ACTION', title_zh: '编辑站点配置', title_en: 'Edit Site Config', route_path: '', sort_order: 12, enabled: true, protected: false },
      { id: '2006', parent_id: '2001', menu_code: 'fx_rate_page', perm_code: 'fx:rate:read', menu_type: 'MENU', title_zh: '双边汇率管理', title_en: 'FX Rates', route_path: '/sites/fx-rates', sort_order: 30, enabled: true, protected: false },
      { id: '2007', parent_id: '2006', menu_code: 'fx_rate_edit', perm_code: 'fx:rate:write', menu_type: 'ACTION', title_zh: '发布汇率版本', title_en: 'Publish FX Rate', route_path: '', sort_order: 31, enabled: true, protected: false },
      { id: '2008', parent_id: '2001', menu_code: 'cosign_page', perm_code: 'approval:cosign:read', menu_type: 'MENU', title_zh: '双签审批台', title_en: 'Co-Sign Approvals', route_path: '/sites/cosign', sort_order: 40, enabled: true, protected: false },
      { id: '2009', parent_id: '2008', menu_code: 'cosign_write', perm_code: 'approval:cosign:write', menu_type: 'ACTION', title_zh: '发起/复核双签', title_en: 'Confirm Co-Sign', route_path: '', sort_order: 41, enabled: true, protected: false },
      { id: '2021', parent_id: '0', menu_code: 'tcg_dir', perm_code: 'catalog:sku:read', menu_type: 'DIR', title_zh: 'TCG 商品与仓配', title_en: 'TCG Catalog & Packs', route_path: '/tcg', sort_order: 20, enabled: true, protected: false },
      { id: '2022', parent_id: '2021', menu_code: 'tcg_catalog_page', perm_code: 'catalog:sku:read', menu_type: 'MENU', title_zh: '商品库与评级卡', title_en: 'SKU Catalog', route_path: '/tcg/catalog', sort_order: 21, enabled: true, protected: false },
      { id: '2023', parent_id: '2021', menu_code: 'pack_studio_page', perm_code: 'pack:studio:read', menu_type: 'MENU', title_zh: 'Pack Studio 组包', title_en: 'Pack Studio', route_path: '/tcg/packs', sort_order: 22, enabled: true, protected: false },
      { id: '2024', parent_id: '2023', menu_code: 'pack_studio_write', perm_code: 'pack:studio:write', menu_type: 'ACTION', title_zh: '编辑与发布卡包', title_en: 'Publish Pack', route_path: '', sort_order: 23, enabled: true, protected: false },
      { id: '2028', parent_id: '0', menu_code: 'finance_dir', perm_code: 'cashout:review:read', menu_type: 'DIR', title_zh: '资金与风控审批', title_en: 'Finance & Risk', route_path: '/finance', sort_order: 30, enabled: true, protected: false },
      { id: '2029', parent_id: '2028', menu_code: 'cashout_review_page', perm_code: 'cashout:review:read', menu_type: 'MENU', title_zh: '折现审批与风控抽屉', title_en: 'Cashout Review', route_path: '/finance/cashout', sort_order: 31, enabled: true, protected: false },
      { id: '2030', parent_id: '2029', menu_code: 'cashout_approve', perm_code: 'cashout:review:write', menu_type: 'ACTION', title_zh: '折现审批与双签', title_en: 'Approve Cashout', route_path: '', sort_order: 32, enabled: true, protected: false },
      { id: '2054', parent_id: '0', menu_code: 'reports_dir', perm_code: 'report:financial:read', menu_type: 'DIR', title_zh: '事件与经营宽表', title_en: 'Events & P&L', route_path: '/reports', sort_order: 60, enabled: true, protected: false },
      { id: '2055', parent_id: '2054', menu_code: 'pnl_wide_page', perm_code: 'report:financial:read', menu_type: 'MENU', title_zh: '经营损益宽表', title_en: 'P&L Analytics', route_path: '/reports/pnl', sort_order: 61, enabled: true, protected: false },
      { id: '2111', parent_id: '0', menu_code: 'sys_rbac_dir', perm_code: 'sys:operator:read', menu_type: 'DIR', title_zh: '系统与权限管理', title_en: 'System & RBAC', route_path: '/sys', sort_order: 90, enabled: true, protected: true },
      { id: '2112', parent_id: '2111', menu_code: 'sys_rbac_page', perm_code: 'sys:operator:read', menu_type: 'MENU', title_zh: '管理员与权限管理', title_en: 'Operators, Roles & Menus', route_path: '/sys/rbac', sort_order: 91, enabled: true, protected: true },
      { id: '2113', parent_id: '2112', menu_code: 'sys_op_write', perm_code: 'sys:operator:write', menu_type: 'ACTION', title_zh: '新建/编辑/停用管理员', title_en: 'Manage Operators', route_path: '', sort_order: 92, enabled: true, protected: true },
      { id: '2114', parent_id: '2112', menu_code: 'sys_op_reset_pwd', perm_code: 'sys:operator:reset_pwd', menu_type: 'ACTION', title_zh: '超管重置他人密码', title_en: 'Reset Operator Password', route_path: '', sort_order: 93, enabled: true, protected: true },
      { id: '2115', parent_id: '2112', menu_code: 'sys_role_write', perm_code: 'sys:role:write', menu_type: 'ACTION', title_zh: '编辑角色与分配菜单', title_en: 'Manage Roles & Menus', route_path: '', sort_order: 94, enabled: true, protected: true },
      { id: '2116', parent_id: '2112', menu_code: 'sys_menu_write', perm_code: 'sys:menu:write', menu_type: 'ACTION', title_zh: '维护菜单与权限点字典', title_en: 'Manage Menu Dict', route_path: '', sort_order: 95, enabled: true, protected: true },
    ],
    roles: [
      { id: '1001', role_code: 'SUPER_ADMIN', role_name: '超级管理员', description: '全站与系统级配置最高权限角色（内置保留）', is_enabled: true, builtin: true, menu_ids: ['2001','2002','2003','2006','2007','2008','2009','2021','2022','2023','2024','2028','2029','2030','2054','2055','2111','2112','2113','2114','2115','2116'] },
      { id: '1002', role_code: 'SITE_OPS', role_name: '站点运营', description: '授权站点配置、商品与 Pack Studio 维护角色', is_enabled: true, builtin: false, menu_ids: ['2001','2002','2003','2006','2007','2008','2009','2021','2022','2023','2024'] },
      { id: '1003', role_code: 'RISK_APPROVER', role_name: '风控复核员', description: '异员双签复核与折现风控审批角色', is_enabled: true, builtin: false, menu_ids: ['2006','2008','2009','2028','2029','2030'] },
      { id: '1004', role_code: 'WAREHOUSE_OPS', role_name: '仓管运营', description: '主仓入库与发货履约角色', is_enabled: true, builtin: false, menu_ids: ['2021','2022'] },
      { id: '1005', role_code: 'FINANCE_VIEWER', role_name: '财务只读', description: '授权站点报表与汇率只读查询角色', is_enabled: true, builtin: false, menu_ids: ['2001','2002','2006','2008','2054','2055'] },
    ],
    operators: [
      { id: '1', username: 'admin', display_name: 'Super Admin', status: 'ACTIVE', is_super_admin: true, allowed_sites: ['*'], role_codes: ['SUPER_ADMIN'], preferred_locale: 'zh-Hans', last_login_at: '2026-12-27 05:12 UTC', is_self: true },
      { id: '10002', username: 'th_ops_somchai', display_name: 'Somchai (TH 站长)', status: 'ACTIVE', is_super_admin: false, allowed_sites: ['TH'], role_codes: ['SITE_OPS', 'FINANCE_VIEWER'], preferred_locale: 'en', last_login_at: '2026-12-27 04:40 UTC', is_self: false },
      { id: '10003', username: 'risk_checker_lin', display_name: '林风控 (异员复核)', status: 'ACTIVE', is_super_admin: false, allowed_sites: ['TH', 'MY'], role_codes: ['RISK_APPROVER'], preferred_locale: 'zh-Hans', last_login_at: '2026-12-26 15:22 UTC', is_self: false },
      { id: '10004', username: 'former_wh_alex', display_name: 'Alex (已离职)', status: 'DISABLED', is_super_admin: false, allowed_sites: ['TH'], role_codes: ['WAREHOUSE_OPS'], preferred_locale: 'en', last_login_at: '2026-11-30 09:05 UTC', is_self: false },
    ],
  };

  function getInitialView() {
    try {
      var p = new URLSearchParams(window.location.search);
      var v = p.get('view') || p.get('adminView');
      if (v) {
        for (var i = 0; i < NAV_GROUPS.length; i++) {
          for (var j = 0; j < NAV_GROUPS[i].items.length; j++) {
            if (NAV_GROUPS[i].items[j].id === v) return v;
          }
        }
      }
    } catch (_) {}
    return 'pack-studio';
  }

  var state = {
    locale: 'zh-Hans',
    activeSite: 'TH',
    activeView: getInitialView(),
    sidebarOpen: true,
    openGroups: { config: true, tcg: true, finance: true, fulfillment: true, marketing: false, cms: false, analytics: true, system: true },
    notifOpen: false,
    toasts: [],
    confirmDialog: null,
    // View sub-states
    editingFlags: { sites: false, policies: false, fx: false, shipping: false, antiAbuse: false },
    policyTab: 'BUYBACK',
    catalogTab: 'skus', // skus | ips | create-sku
    catalogPricingSkuId: null,
    catalogDraft: {
      ip_code: 'PKM', sku_type: 'GRADED_CARD', display_name: '', grade_entity: 'PSA', grade_score: '10',
      print_lang: 'JP', set_code: 'SV4A', card_no: '349', condition: 'NM', fmv_thb: '',
      sku_code: 'PKM-PSA10-SV4A-349-' + randCode(4), media: [IMG_BASE + 'raw-card-charizard.png'],
    },
    wmsTab: 'inventory', // inventory | intake | bins | cert
    wmsWhId: 'wh-th-main',
    wmsBins: [
      { id: 'bin-a01', bin_code: 'BIN-A01', zone_label: '未分配现货区', active_lot_count: 2799 },
      { id: 'bin-a02', bin_code: 'BIN-A02', zone_label: '高值恒温区', active_lot_count: 12 },
    ],
    wmsLotsSkuId: null,
    wmsLotsSearch: '',
    wmsTransferSkuId: null,
    wmsTransferDir: 'ALLOCATE',
    wmsTransferQty: 2,
    wmsInbound: { editing: false, mode: 'SPOT', skuId: 'sku-1', qty: 1, ref: 'INT-20261228-DEMO', binId: 'bin-a01', allocQty: 0, costCur: 'THB', unitCost: '', budgetCur: 'THB', maxBudget: '', certs: [], certDraft: '' },
    wmsLastReceipt: null,
    wmsCertLookup: { cert: '', result: null },
    // Pack Studio state (List <-> Editor, aligned 1:1 with production PackStudioPage.tsx + user refinements)
    psMode: 'editor', // list | editor
    psIsCreating: false,
    psEditable: true,
    psSnapshot: null, // JSON snapshot of pack on entering editor for dirty detection & safe revert
    psSnapshotCompiledMap: {}, // sku_id -> initial w1e8 for PUBLISHED diff tagging
    psSearch: '',
    psIpFilter: 'ALL',
    psStatusFilter: 'ALL',
    psActivePackId: 'pack-crown-chase',
    psTierFilter: 'ALL',
    psPreviewOpen: false,
    psUnboxOpen: false,
    psTplFamily: 'ALL',
    psPicker: { open: false, q: '', minFmv: '', maxFmv: '', graded: 'ALL', entity: 'ALL', page: 1, pageSize: 10, selected: [] },
    skuPick: { open: false, target: '', q: '', minFmv: '', maxFmv: '', graded: 'ALL', entity: 'ALL', mode: 'ALL', page: 1, pageSize: 10, selectedId: '' },
    // Cashout modal
    cashoutDetailId: null,
    // S10.1 RBAC Management state
    rbacTab: 'operators', // operators | roles | menus
    rbacSearch: '',
    rbacStatusFilter: 'ALL',
    rbacMenuTypeFilter: 'ALL',
    rbacMenuSearch: '',
    rbacOpModal: null, // null | { mode: 'create' | 'edit', opId?: string }
    rbacResetModal: null, // null | { opId: string }
    rbacRoleModal: null, // null | { mode: 'create' | 'edit', roleId?: string }
    rbacRolePermModal: null, // null | { roleId: string }
    rbacRpSearch: '', // 授权树前端过滤关键词
    rbacRpCollapsed: {}, // 授权树折叠节点集合 { id: true }
  };

  function capturePackSnapshot(pack) {
    if (!pack) { state.psSnapshot = null; state.psSnapshotCompiledMap = {}; return; }
    state.psSnapshot = JSON.stringify(pack);
    var map = {};
    compilePack(pack).rows.forEach(function (r) { map[r.sku.id] = { w1e8: r.w1e8, tier_code: r.tier_code }; });
    state.psSnapshotCompiledMap = map;
  }

  function isPackDirty(pack) {
    if (!pack || !state.psEditable || state.psMode !== 'editor') return false;
    if (!state.psSnapshot) return false;
    return JSON.stringify(pack) !== state.psSnapshot;
  }

  function revertPackFromSnapshot(pack) {
    if (!pack) return;
    if (state.psIsCreating) {
      DATA.packs = DATA.packs.filter(function (x) { return x.id !== pack.id; });
      state.psActivePackId = DATA.packs[0] ? DATA.packs[0].id : '';
      state.psIsCreating = false;
      state.psSnapshot = null;
      state.psSnapshotCompiledMap = {};
      return;
    }
    if (state.psSnapshot) {
      try {
        var orig = JSON.parse(state.psSnapshot);
        Object.keys(pack).forEach(function (k) { delete pack[k]; });
        Object.assign(pack, orig);
      } catch (_) {}
    }
  }

  function guardUnsavedLeave(onProceed) {
    var pack = DATA.packs.find(function (p) { return p.id === state.psActivePackId; });
    if (state.activeView === 'pack-studio' && state.psMode === 'editor' && isPackDirty(pack)) {
      var isPub = pack && pack.status === 'PUBLISHED';
      askConfirm({
        tone: 'warning',
        title: '存在未保存的修改，确认离开？',
        message: isPub
          ? '您对在售卡包「' + (pack.display_name || pack.pack_code) + '」进行了微调但尚未发布新版本，离开后本次修改将被放弃，线上在售版本 v' + pack.version_no + ' 不受影响。'
          : '您对当前卡包草稿有尚未保存的修改，确认放弃这些改动并离开吗？',
        detail: '提示：如需保留改动，请点击「继续编辑」并提交发布' + (isPub ? '。' : '或保存草稿。'),
        cancelText: '继续编辑',
        okText: '放弃改动并返回',
        danger: true,
        onOk: function () {
          revertPackFromSnapshot(pack);
          onProceed();
        },
      });
      return;
    }
    if (state.activeView === 'pack-studio' && state.psMode === 'editor' && state.psIsCreating) {
      revertPackFromSnapshot(pack);
    }
    onProceed();
  }

  var savedSidebarScroll = 0;

  function findNav(id) {
    for (var i = 0; i < NAV_GROUPS.length; i++) {
      for (var j = 0; j < NAV_GROUPS[i].items.length; j++) {
        if (NAV_GROUPS[i].items[j].id === id) return { group: NAV_GROUPS[i], item: NAV_GROUPS[i].items[j] };
      }
    }
    return { group: NAV_GROUPS[0], item: NAV_GROUPS[0].items[0] };
  }

  function ipLabel(code) {
    var ip = DATA.ips.find(function (x) { return x.ip_code === code; });
    if (!ip) return code;
    return ip.name_en + ' (' + ip.name_zh + ')';
  }

  function pushToast(text, tone) {
    var id = 't-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    state.toasts.push({ id: id, text: text, tone: tone || 'ok' });
    renderToastsOnly();
    setTimeout(function () {
      state.toasts = state.toasts.filter(function (x) { return x.id !== id; });
      renderToastsOnly();
    }, 5000);
  }

  function askConfirm(opts) {
    state.confirmDialog = opts;
    render();
  }

  // ===== Pack Studio Compilation Engine (3~6 Dynamic Tiers + Default EQUAL_IN_TIER + INVERSE_VALUE + CUSTOM_SKU) =====
  function compilePack(pack) {
    var tiers = (pack.tiers && pack.tiers.length) ? pack.tiers : [];
    var tierByCode = {};
    tiers.forEach(function (t) { tierByCode[t.tier_code] = t; });
    var fallbackCode = tiers.length ? tiers[tiers.length - 1].tier_code : 'BASE';

    var items = (pack.poolItems || []).map(function (it) {
      var sku = DATA.skus.find(function (s) { return s.id === it.sku_id; });
      if (!sku) return null;
      var tc = tierByCode[it.tier_code] ? it.tier_code : fallbackCode;
      return { sku: sku, tier_code: tc };
    }).filter(Boolean);

    var tierSkuCounts = {};
    var tierTickets = {};
    tiers.forEach(function (t) { tierSkuCounts[t.tier_code] = 0; tierTickets[t.tier_code] = 0; });
    items.forEach(function (it) { tierSkuCounts[it.tier_code] = (tierSkuCounts[it.tier_code] || 0) + 1; });

    var rawTierWeightSum = tiers.reduce(function (s, t) { return s + (Number(t.target_weight) || 0); }, 0);
    var allocMode = pack.allocMode || 'EQUAL_IN_TIER';

    if (!items.length) {
      return {
        rows: [],
        meta: {
          ev: 0, rtpPct: 0, netMarginPct: 0, suggestedPrice: 0,
          totalTickets: 0, deltaTickets: -T1E8, sumValid: false, invalidSkuCount: 0,
          allocMode: allocMode, rawTierWeightSum: rawTierWeightSum,
          tierSkuCounts: tierSkuCounts, tierTickets: tierTickets,
          feePct: 2.1, rebatePct: 2.0,
        },
      };
    }

    var w1e8;
    if (allocMode === 'CUSTOM_SKU' && pack.skuWeightsMap) {
      w1e8 = items.map(function (it) {
        var raw = Number(pack.skuWeightsMap[it.sku.id]);
        return (!Number.isFinite(raw) || raw < 0) ? 0 : Math.round(raw);
      });
    } else {
      // Fold empty tiers' weight into the last non-empty tier (usually BASE) so 1e8 stays closed
      var effW = {};
      var fold = 0;
      tiers.forEach(function (t) {
        var tw = Math.max(0, Number(t.target_weight) || 0);
        if (tierSkuCounts[t.tier_code] > 0) {
          effW[t.tier_code] = tw;
        } else {
          effW[t.tier_code] = 0;
          fold += tw;
        }
      });
      var lastNonEmpty = null;
      for (var ti = tiers.length - 1; ti >= 0; ti--) {
        if (tierSkuCounts[tiers[ti].tier_code] > 0) { lastNonEmpty = tiers[ti].tier_code; break; }
      }
      if (lastNonEmpty) effW[lastNonEmpty] = (effW[lastNonEmpty] || 0) + fold;

      var rawShares;
      if (allocMode === 'INVERSE_VALUE') {
        var invSum = {};
        items.forEach(function (it) {
          invSum[it.tier_code] = (invSum[it.tier_code] || 0) + (1 / Math.max(1, it.sku.fmv_thb));
        });
        rawShares = items.map(function (it) {
          var tw = effW[it.tier_code] || 0;
          return tw * ((1 / Math.max(1, it.sku.fmv_thb)) / (invSum[it.tier_code] || 1));
        });
      } else {
        // Default: EQUAL_IN_TIER
        rawShares = items.map(function (it) {
          var tw = effW[it.tier_code] || 0;
          return tw / Math.max(1, tierSkuCounts[it.tier_code]);
        });
      }
      var sumRaw = rawShares.reduce(function (s, v) { return s + v; }, 0) || 1;
      w1e8 = largestRemainderAlloc(
        rawShares.map(function (v) { return (v / sumRaw) * T1E8; }),
        T1E8,
        items.map(function (it) { return it.sku; }),
      );
    }

    var totalTickets = w1e8.reduce(function (s, v) { return s + v; }, 0);
    var invalidSkuCount = w1e8.filter(function (v) { return v < 1; }).length;
    var sumValid = totalTickets === T1E8 && invalidSkuCount === 0 && (allocMode === 'CUSTOM_SKU' || rawTierWeightSum === T1E8);
    var cursor = 1, ev = 0;
    var rows = items.map(function (it, idx) {
      var w = w1e8[idx];
      tierTickets[it.tier_code] = (tierTickets[it.tier_code] || 0) + w;
      var start = cursor, end = w > 0 ? cursor + w - 1 : cursor;
      ev += it.sku.fmv_thb * (w / T1E8);
      if (w > 0) cursor = end + 1;
      return {
        sku: it.sku,
        tier_code: it.tier_code,
        w1e8: w,
        pctStr: (w / 1000000).toFixed(4),
        oneIn: w > 0 ? Math.max(1, Math.round(T1E8 / w)) : 0,
        tStart: start,
        tEnd: end,
        ticketsStr: w > 0 ? (fmtNum(start) + ' .. ' + fmtNum(end)) : '无效 (0 票)',
      };
    });
    var feePct = 2.1;
    var rtpPct = pack.price_thb > 0 ? r2((ev / pack.price_thb) * 100) : 0;
    var netMarginPct = r2(100 - rtpPct - feePct);
    var reqMargin = Math.max(5.5, Number(pack.target_margin_pct) || 5.5);
    var denom = Math.max(0.2, 1 - ((reqMargin + feePct) / 100));
    var suggestedPrice = Math.max(10, Math.ceil(ev / denom));
    return {
      rows: rows,
      meta: {
        ev: r2(ev),
        rtpPct: rtpPct,
        netMarginPct: netMarginPct,
        reqMarginPct: reqMargin,
        suggestedPrice: suggestedPrice,
        totalTickets: totalTickets,
        deltaTickets: totalTickets - T1E8,
        sumValid: sumValid,
        invalidSkuCount: invalidSkuCount,
        allocMode: allocMode,
        rawTierWeightSum: rawTierWeightSum,
        tierSkuCounts: tierSkuCounts,
        tierTickets: tierTickets,
        feePct: feePct,
        rebatePct: 2.0,
      },
    };
  }

  function snapshotCustom(pack) {
    if (pack.allocMode !== 'CUSTOM_SKU') {
      var compiled = compilePack(pack);
      var map = {};
      compiled.rows.forEach(function (r) { map[r.sku.id] = r.w1e8; });
      pack.skuWeightsMap = map;
      pack.allocMode = 'CUSTOM_SKU';
    }
  }

  function syncTierWeightsFromCompiled(pack) {
    var compiled = compilePack(pack);
    pack.tiers.forEach(function (t) {
      t.target_weight = compiled.meta.tierTickets[t.tier_code] || 0;
    });
  }

  function rebalancePackTo1e8(pack) {
    snapshotCustom(pack);
    var compiled = compilePack(pack);
    var rows = compiled.rows;
    if (!rows.length) return;
    var locked = pack.lockedSkus || {};
    var lockedSum = 0, unlocked = [];
    rows.forEach(function (r) {
      var w = Math.max(1, Number(pack.skuWeightsMap[r.sku.id] || 0));
      pack.skuWeightsMap[r.sku.id] = w;
      if (locked[r.sku.id]) lockedSum += w;
      else unlocked.push(r);
    });
    if (!unlocked.length) {
      pushToast('所有 SKU 均已锁定，无法自动平账！请至少取消锁定 1 张 SKU。', 'err');
      return;
    }
    var targetUnlocked = T1E8 - lockedSum;
    if (targetUnlocked < unlocked.length) {
      pushToast('已锁定 SKU 票权合计已达 ' + fmtNum(lockedSum) + '，剩余空间不足，请调低锁定卡概率。', 'err');
      return;
    }
    var lastTierCode = pack.tiers.length ? pack.tiers[pack.tiers.length - 1].tier_code : 'BASE';
    var unlockedBase = unlocked.filter(function (r) { return r.tier_code === lastTierCode; });
    var unlockedSum = unlocked.reduce(function (s, r) { return s + pack.skuWeightsMap[r.sku.id]; }, 0);
    var diff = targetUnlocked - unlockedSum;
    if (unlockedBase.length > 0) {
      var baseSum = unlockedBase.reduce(function (s, r) { return s + pack.skuWeightsMap[r.sku.id]; }, 0);
      if (baseSum + diff >= unlockedBase.length) {
        var nextBaseTotal = baseSum + diff;
        var alloc = largestRemainderAlloc(
          unlockedBase.map(function (r) { return (pack.skuWeightsMap[r.sku.id] / Math.max(1, baseSum)) * nextBaseTotal; }),
          nextBaseTotal,
          unlockedBase.map(function (r) { return r.sku; }),
        );
        unlockedBase.forEach(function (r, i) { pack.skuWeightsMap[r.sku.id] = alloc[i]; });
        syncTierWeightsFromCompiled(pack);
        pushToast('已将差额 ' + (diff >= 0 ? '+' : '') + fmtNum(diff) + ' 票平账至 ' + unlockedBase.length + ' 张未锁定基础档 SKU，总票权严格闭合 100,000,000！', 'ok');
        return;
      }
    }
    var allocAll = largestRemainderAlloc(
      unlocked.map(function (r) { return (pack.skuWeightsMap[r.sku.id] / Math.max(1, unlockedSum)) * targetUnlocked; }),
      targetUnlocked,
      unlocked.map(function (r) { return r.sku; }),
    );
    unlocked.forEach(function (r, i) { pack.skuWeightsMap[r.sku.id] = allocAll[i]; });
    syncTierWeightsFromCompiled(pack);
    pushToast('已按比例平账至 ' + unlocked.length + ' 张未锁定 SKU，总票权严格闭合 100,000,000！', 'ok');
  }

  function helpTip(text) {
    return '<span class="demo-help-tip" tabindex="0">?<span class="demo-help-bubble">' + esc(text) + '</span></span>';
  }

  function tierBadge(tk) {
    var up = String(tk || 'BASE').toUpperCase();
    var map = {
      CHASE: ['orange', '大奖档 Chase'],
      EPIC: ['blue', '史诗档 Epic'],
      RARE: ['green', '稀有档 Rare'],
      BASE: ['gray', '基础档 Base'],
    };
    var cfg = map[up] || ['blue', up];
    return '<span class="l-badge ' + cfg[0] + '">' + esc(cfg[1]) + '</span>';
  }

  // ===== Page Renderers =====
  function renderPackStudio() {
    if (state.psMode === 'list') {
      var q = state.psSearch.trim().toLowerCase();
      var list = DATA.packs.filter(function (p) {
        if (state.psIpFilter !== 'ALL' && p.ip_code !== state.psIpFilter) return false;
        if (state.psStatusFilter !== 'ALL' && p.status !== state.psStatusFilter) return false;
        if (q && (p.display_name + ' ' + p.pack_code + ' ' + (p.tag_label || '')).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
      var pubCnt = DATA.packs.filter(function (p) { return p.status === 'PUBLISHED'; }).length;
      var draftCnt = DATA.packs.filter(function (p) { return p.status === 'DRAFT'; }).length;
      var totalDraws = DATA.packs.reduce(function (s, p) { return s + (p.sold_count || 0); }, 0);

      return '<div class="luka-page-head">' +
        '<div><h1>Pack Studio 卡包管理与组包发布（' + esc(state.activeSite) + '）</h1>' +
          '<p>默认展示当前站点卡包总览表；点击「+ 新建卡包」或行内「查看 / 编辑」进入双栏组包工作台。</p></div>' +
        '<div class="luka-actions-row">' +
          '<button type="button" class="luka-btn primary" id="ps-btn-new">+ 新建卡包</button>' +
        '</div>' +
      '</div>' +
      '<div class="luka-kpi-3" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">' +
        '<div><div class="luka-kpi-label">本站卡包总数</div><div class="luka-kpi-val">' + DATA.packs.length + ' 款</div></div>' +
        '<div><div class="luka-kpi-label">在售中 (PUBLISHED)</div><div class="luka-kpi-val" style="color:#166534">' + pubCnt + ' 款</div></div>' +
        '<div><div class="luka-kpi-label">草稿 / 已停售</div><div class="luka-kpi-val">' + draftCnt + ' 草稿 · ' + (DATA.packs.length - pubCnt - draftCnt) + ' 停售</div></div>' +
        '<div><div class="luka-kpi-label">累计售出总抽数</div><div class="luka-kpi-val">' + fmtNum(totalDraws) + ' 抽</div></div>' +
      '</div>' +
      '<div class="luka-card">' +
        '<div class="luka-card-head"><h2 class="luka-card-title">卡包列表（当前展示 ' + list.length + ' / ' + DATA.packs.length + ' 款）</h2>' +
          '<span class="l-badge gray">只读列表态 · 点击行操作进入详情或编辑</span></div>' +
        '<div class="luka-filter-bar">' +
          '<label style="min-width:220px;flex:1 1 220px"><span>关键词搜索（名称 / 编码 / 角标）</span><input class="luka-input" id="ps-list-q" placeholder="搜索卡包名或编码..." value="' + esc(state.psSearch) + '"></label>' +
          '<label style="min-width:140px"><span>归属 IP</span><select class="luka-select" id="ps-list-ip"><option value="ALL">全部 IP</option>' +
            DATA.ips.map(function (ip) { return '<option value="' + esc(ip.ip_code) + '"' + (state.psIpFilter === ip.ip_code ? ' selected' : '') + '>' + esc(ip.name_en + ' (' + ip.ip_code + ')') + '</option>'; }).join('') +
          '</select></label>' +
          '<label style="min-width:150px"><span>上架状态</span><select class="luka-select" id="ps-list-st">' +
            '<option value="ALL"' + (state.psStatusFilter === 'ALL' ? ' selected' : '') + '>全部状态</option>' +
            '<option value="PUBLISHED"' + (state.psStatusFilter === 'PUBLISHED' ? ' selected' : '') + '>在售中</option>' +
            '<option value="DRAFT"' + (state.psStatusFilter === 'DRAFT' ? ' selected' : '') + '>草稿/已停售</option>' +
          '</select></label>' +
        '</div>' +
        '<div class="luka-table-wrap"><table class="luka-table">' +
          '<thead><tr><th>封面与卡包名称</th><th>IP / 模式</th><th>状态 / 池版本</th><th>单抽售价 &amp; 目标毛利</th><th>卡池 SKU 数</th><th>累计售出 / 剩余可抽库存</th><th>排序</th><th class="is-sticky-act">操作</th></tr></thead>' +
          '<tbody>' + list.map(function (p) {
            var sh = compilePack(p);
            var remainSum = sh.rows.reduce(function (s, r) { return s + r.sku.stock_alloc; }, 0);
            var minAvail = sh.rows.length ? Math.min.apply(null, sh.rows.map(function (r) { return r.sku.stock_alloc; })) : 0;
            var modeTxt = p.allocMode === 'CUSTOM_SKU' ? '单卡自由微调' : (p.allocMode === 'INVERSE_VALUE' ? '按卡价反比' : '档内均分');
            return '<tr>' +
              '<td><div style="display:flex;align-items:center;gap:10px"><img class="demo-pack-thumb" src="' + esc(p.cover_url) + '" alt=""><div><div style="font-weight:700">' + esc(p.display_name) +
                (p.tag_label ? ' <span class="l-badge blue" style="margin-left:4px">' + esc(p.tag_label) + '</span>' : '') +
              '</div><div class="luka-field-hint luka-mono">' + esc(p.pack_code) + '</div></div></div></td>' +
              '<td><span class="l-badge blue">' + esc(p.ip_code) + '</span> <span class="l-badge gray">' + esc(p.pack_mode) + '</span></td>' +
              '<td><span class="l-badge ' + (p.status === 'PUBLISHED' ? 'green' : 'amber') + '">' + (p.status === 'PUBLISHED' ? '在售中' : '草稿/停售') + '</span>' +
                '<div class="luka-field-hint luka-mono">' + (p.version_no > 0 ? ('池版本 v' + p.version_no) : '未发布版本') + '</div></td>' +
              '<td class="luka-num-nowrap"><div><strong>' + fmtMoney(p.price_thb, 'THB') + ' THB</strong></div>' +
                '<div class="luka-field-hint luka-mono">$' + Number(p.base_price_usd).toFixed(2) + ' · 目标毛利 ' + Number(p.target_margin_pct).toFixed(1) + '%（实算 ' + sh.meta.netMarginPct.toFixed(1) + '%）</div></td>' +
              '<td class="luka-num-nowrap"><strong>' + p.poolItems.length + ' 张</strong><div class="luka-field-hint">' + modeTxt + '</div></td>' +
              '<td class="luka-num-nowrap"><div>已售 <strong>' + fmtNum(p.sold_count) + '</strong> 抽</div>' +
                '<div class="luka-field-hint"><span style="color:' + (minAvail <= 5 ? '#B45309' : '#166534') + '">池余 ' + fmtNum(remainSum) + ' 件（单卡最低 ' + minAvail + '）</span></div></td>' +
              '<td class="luka-num-nowrap luka-mono">' + (p.sort_order || 100) + '</td>' +
              '<td class="is-sticky-act"><div class="luka-actions-row">' +
                '<button type="button" class="luka-btn sm" data-ps-view="' + esc(p.id) + '">查看</button>' +
                '<button type="button" class="luka-btn sm primary" data-ps-edit="' + esc(p.id) + '">编辑</button>' +
                (p.status === 'PUBLISHED' ? '<button type="button" class="luka-btn sm danger-ghost" data-ps-unpub="' + esc(p.id) + '">下架</button>' : '') +
              '</div></td>' +
            '</tr>';
          }).join('') + '</tbody>' +
        '</table></div>' +
      '</div>';
    }

    // ===== Editor View (1:1 Aligned with Production PackStudioPage.tsx + User Refinements) =====
    var pack = DATA.packs.find(function (p) { return p.id === state.psActivePackId; }) || DATA.packs[0];
    if (!state.psSnapshot && pack) capturePackSnapshot(pack);
    var compiled = compilePack(pack);
    var meta = compiled.meta;
    var editable = !!state.psEditable;
    var isCreating = !!state.psIsCreating;
    var isPublishedPack = !isCreating && pack.status === 'PUBLISHED';
    var isDirty = isPackDirty(pack);
    var isCustom = meta.allocMode === 'CUSTOM_SKU';
    var showAutofillBtn = editable && (isCreating || pack.poolItems.length === 0);
    var canPublish = compiled.rows.length > 0 && meta.sumValid && meta.netMarginPct >= 5.5 && meta.netMarginPct >= meta.reqMarginPct;
    var visibleRows = state.psTierFilter === 'ALL'
      ? compiled.rows
      : compiled.rows.filter(function (r) { return r.tier_code === state.psTierFilter; });
    var activeTplList = DATA.templates.filter(function (t) { return state.psTplFamily === 'ALL' || t.family === state.psTplFamily; });

    return '<div class="luka-subpage-bar">' +
        '<div class="luka-subpage-bar-left">' +
          '<button type="button" class="luka-back-btn" id="ps-back-list">← 返回上一级（卡包列表）</button>' +
          '<span class="luka-subpage-title">' + (isCreating ? '新建卡包草稿' : ('卡包详情与编辑：' + esc(pack.pack_code))) + '</span>' +
        '</div>' +
        '<div class="luka-actions-row">' +
          (isDirty ? '<span class="l-badge amber">有未提交改动</span>' : '') +
          '<span class="l-badge ' + (editable ? 'blue' : 'gray') + '">' + (editable ? '编辑中' : '只读查看') + '</span>' +
        '</div>' +
      '</div>' +

      '<div class="luka-page-head">' +
        '<div><h1>Pack Studio 卡包管理与组包发布（' + esc(state.activeSite) + '）</h1>' +
          '<p>左列基础信息 + 奖池档位配置，右列 2D 封面实时合成；下方全宽展示奖池 SKU 明细、实时毛利与发布核验。</p></div>' +
        '<div class="luka-actions-row">' +
          '<button type="button" class="luka-btn primary" id="ps-btn-new">+ 新建卡包</button>' +
        '</div>' +
      '</div>' +

      // Editor Top Status & Protection Strip (exact production component + clear live vs draft rule)
      '<div class="luka-readonly-strip' + (editable ? ' is-editing' : '') + '">' +
        '<div class="luka-actions-row">' +
          '<strong>' + (isCreating ? '正在新建卡包草稿' : esc(pack.display_name || pack.pack_code)) + '</strong>' +
          (!isCreating ? (
            '<span class="l-badge ' + (isPublishedPack ? 'green' : 'amber') + '">' + (isPublishedPack ? '在售中 (PUBLISHED)' : '草稿/停售 (' + esc(pack.status) + ')') + '</span>' +
            '<span class="l-badge gray">池版本：v' + pack.version_no + '</span>' +
            '<span class="l-badge gray">累计抽数：' + fmtNum(pack.sold_count) + '</span>'
          ) : '<span class="l-badge amber">新建草稿</span>') +
          (isPublishedPack && editable ? '<span style="font-size:12px;color:#92400E">· 当前展示<strong>线上在售 v' + pack.version_no + '</strong>，微调后点击发布生成 v' + (pack.version_no + 1) + '（在售包不存中间草稿，防双版本混淆）</span>' : '') +
        '</div>' +
        '<div class="luka-actions-row">' +
          (!isCreating && !editable ? '<button type="button" class="luka-btn primary sm" id="ps-unlock-edit">解锁进入编辑</button>' : '') +
          (!isCreating && editable ? '<button type="button" class="luka-btn sm" id="ps-lock-readonly">取消编辑（恢复只读）</button>' : '') +
          (isPublishedPack ? '<button type="button" class="luka-btn sm danger-ghost" data-ps-unpub="' + esc(pack.id) + '">下架 / 紧急停售</button>' : '') +
        '</div>' +
      '</div>' +

      // Top Row: Classic Production Two-Column .luka-studio-grid (Left = Basic Info + Tiers Table; Right = 2D Cover Studio)
      '<div class="luka-studio-grid" style="margin-bottom:14px">' +
        // ===== LEFT COLUMN: Basic Info + ① Tiers Config Card (fills the empty space cleanly!) =====
        '<div style="display:grid;gap:14px;align-content:start">' +
          '<section class="luka-card" style="margin-bottom:0">' +
            '<div class="luka-card-head">' +
              '<h2 class="luka-card-title">' + (isCreating ? '新建卡包草稿' : ('编辑卡包：' + esc(pack.pack_code))) + '</h2>' +
              (!isCreating ? '<span class="l-badge blue">乐观锁 rev ' + (pack.revision || 1) + '</span>' : '') +
            '</div>' +
            '<div class="luka-form-grid luka-form-grid-2">' +
              '<label>' +
                '<span class="luka-label-row" style="justify-content:space-between;width:100%">' +
                  '<span class="luka-label-row"><span>卡包唯一编码</span><span class="luka-req">*</span>' + helpTip('系统按「PACK-站点-IP-日期-随机码」自动生成不重复编码，切换 IP 时联动更新；您也可以手动微调。') + '</span>' +
                  (isCreating && editable ? '<button type="button" class="luka-btn sm" id="ps-regen-code" style="height:22px;padding:0 7px;font-size:11px">换一个编码</button>' : '') +
                '</span>' +
                '<input class="luka-input luka-mono" id="ps-f-code" value="' + esc(pack.pack_code) + '"' + (editable ? '' : ' disabled') + ' required>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>卡包规范名称（玩家端展示名）</span><span class="luka-req">*</span></span>' +
                '<input class="luka-input" id="ps-f-name" value="' + esc(pack.display_name) + '" placeholder="例如：Crown Chase Series"' + (editable ? '' : ' disabled') + ' required>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>归属 IP</span><span class="luka-req">*</span>' + helpTip('切换归属 IP 将清空原奖池中不匹配的选卡，确保同包同 IP。') + '</span>' +
                '<select class="luka-select" id="ps-f-ip"' + (editable ? '' : ' disabled') + '>' +
                  DATA.ips.map(function (ip) { return '<option value="' + esc(ip.ip_code) + '"' + (ip.ip_code === pack.ip_code ? ' selected' : '') + '>' + esc(ip.name_en + ' (' + ip.ip_code + ')') + '</option>'; }).join('') +
                '</select>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>履约主仓</span><span class="luka-req">*</span>' + helpTip('用于装包选卡及发货履约的实体主仓。') + '</span>' +
                '<select class="luka-select" id="ps-f-wh"' + (editable ? '' : ' disabled') + '>' +
                  DATA.warehouses.map(function (w) { return '<option value="' + esc(w.id) + '"' + (w.id === pack.warehouse_id ? ' selected' : '') + '>' + esc(w.code + ' · ' + w.name) + '</option>'; }).join('') +
                '</select>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>站点定价模式（' + esc(state.activeSite) + '）</span><span class="luka-req">*</span></span>' +
                '<select class="luka-select" id="ps-f-pmode"' + (editable ? '' : ' disabled') + '>' +
                  '<option value="FIXED_LOCAL"' + (pack.pricing_mode === 'FIXED_LOCAL' ? ' selected' : '') + '>站点固定本币售价（FIXED_LOCAL）</option>' +
                  '<option value="FX_FROM_USD"' + (pack.pricing_mode === 'FX_FROM_USD' ? ' selected' : '') + '>按美元基准 × 汇率派生（FX_FROM_USD）</option>' +
                '</select>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>单抽本币售价（THB）</span><span class="luka-req">*</span></span>' +
                '<input type="number" step="1" min="5" class="luka-input luka-num-nowrap" id="ps-f-price" value="' + pack.price_thb + '"' + (editable ? '' : ' disabled') + ' required>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>美元基准参考价（USD）</span><span class="luka-req">*</span></span>' +
                '<input type="number" step="0.05" min="0.1" class="luka-input luka-num-nowrap" id="ps-f-usd" value="' + Number(pack.base_price_usd).toFixed(2) + '"' + (editable ? '' : ' disabled') + ' required>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>目标净毛利率（% · 红线 ≥ 5.5%）</span><span class="luka-req">*</span>' + helpTip('直接输入百分比即可（如 12 表示 12.0%，系统自动换算为 120‰）。不可低于平台 5.5% 净毛利底线；与下方实时毛利栏双向联动。') + '</span>' +
                '<input type="number" step="0.5" min="5.5" max="50" class="luka-input luka-num-nowrap" id="ps-f-margin" value="' + Number(pack.target_margin_pct).toFixed(1) + '"' + (editable ? '' : ' disabled') + ' required>' +
              '</label>' +
              '<label>' +
                '<span class="luka-label-row"><span>3D 开箱容器类型</span><span class="luka-req">*</span></span>' +
                '<select class="luka-select" id="ps-f-container"' + (editable ? '' : ' disabled') + '>' +
                  '<option value="FOIL_POUCH"' + (pack.container_type === 'FOIL_POUCH' ? ' selected' : '') + '>FOIL_POUCH · 铝箔撕拉卡包</option>' +
                  '<option value="SLAB_BOX"' + (pack.container_type === 'SLAB_BOX' ? ' selected' : '') + '>SLAB_BOX · 评级砖礼盒（预留）</option>' +
                '</select>' +
              '</label>' +
              '<label>' +
                '<span>角标（选填） / 排序权重</span>' +
                '<div style="display:flex;gap:6px">' +
                  '<input class="luka-input" id="ps-f-tag" style="flex:1" value="' + esc(pack.tag_label || '') + '" placeholder="HOT / CHASE"' + (editable ? '' : ' disabled') + '>' +
                  '<input type="number" class="luka-input" id="ps-f-sort" style="width:88px" value="' + (pack.sort_order || 100) + '"' + (editable ? '' : ' disabled') + '>' +
                '</div>' +
              '</label>' +
            '</div>' +
          '</section>' +

          // ① Tiers Configuration Card tucked neatly under Basic Info (zero blank gap, compact fit!)
          '<section class="luka-card" style="margin-bottom:0">' +
            '<div class="luka-card-head" style="margin-bottom:8px">' +
              '<h2 class="luka-card-title">① 奖池档位配置（' + pack.tiers.length + ' 档 · 3~6 档）' + helpTip('后台分组管理用（3~6 档）。C 端页面将隐藏档位总概率，仅公开每张 SKU 的精确单卡概率。在「单卡手工自由微调」模式下，此处实时汇总各档下所有 SKU 的概率合计。') + '</h2>' +
              '<div class="luka-actions-row">' +
                (editable && pack.tiers.length < 6 ? '<button type="button" class="luka-btn sm" id="ps-add-tier">+ 新增档位</button>' : '') +
              '</div>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
              '<div style="display:inline-flex;align-items:center;gap:6px">' +
                '<span style="font-size:12px;color:#525252;display:inline-flex;align-items:center;white-space:nowrap;flex-shrink:0">分票方式' + helpTip('决定 1 亿总票权如何分配到每张 SKU：\n① 档内均分（默认）：先按档位分配总概率，同档内每张卡均分，可随时在下方单卡表格直接微调；\n② 按卡价反比自动分票：同档内越贵的卡概率越低、越便宜的卡概率越高；\n③ 单卡手工自由微调：修改下方任意一张卡的概率或票权后自动进入此模式，只要总票权=1亿且净毛利≥5.5%即可发布。') + '</span>' +
                '<select class="luka-select" id="ps-alloc-mode" style="height:28px;font-size:12px;min-width:198px"' + (editable ? '' : ' disabled') + '>' +
                  '<option value="EQUAL_IN_TIER"' + (meta.allocMode === 'EQUAL_IN_TIER' ? ' selected' : '') + '>档内均分（默认，可单卡微调）</option>' +
                  '<option value="INVERSE_VALUE"' + (meta.allocMode === 'INVERSE_VALUE' ? ' selected' : '') + '>按卡价反比自动分票</option>' +
                  '<option value="CUSTOM_SKU"' + (meta.allocMode === 'CUSTOM_SKU' ? ' selected' : '') + '>单卡手工自由微调</option>' +
                '</select>' +
              '</div>' +
              '<span class="l-badge ' + (meta.sumValid ? 'green' : 'red') + ' luka-num-nowrap">' +
                (isCustom ? ('单卡汇总：' + fmtNum(meta.totalTickets)) : ('档位合计：' + fmtNum(meta.rawTierWeightSum))) + ' / 1亿' +
              '</span>' +
            '</div>' +
            '<div class="luka-table-wrap">' +
              '<table class="luka-table demo-compact-table">' +
                '<thead><tr><th>档位编码</th><th>显示名</th><th>档位票权 (1e8)</th><th style="text-align:right">占比</th><th style="text-align:right">SKU</th><th class="is-sticky-act">操作</th></tr></thead>' +
                '<tbody>' + pack.tiers.map(function (t, idx) {
                  var shownW = isCustom ? (meta.tierTickets[t.tier_code] || 0) : (Number(t.target_weight) || 0);
                  var cnt = meta.tierSkuCounts[t.tier_code] || 0;
                  return '<tr>' +
                    '<td><input class="luka-input luka-mono" style="height:26px;width:78px;padding:0 6px;font-size:12px" data-tier-code="' + idx + '" value="' + esc(t.tier_code) + '"' + (editable ? '' : ' disabled') + '></td>' +
                    '<td><input class="luka-input" style="height:26px;width:108px;padding:0 6px;font-size:12px" data-tier-label="' + idx + '" value="' + esc(t.label) + '"' + (editable ? '' : ' disabled') + '></td>' +
                    '<td><input type="number" step="10000" min="1" max="100000000" class="luka-input luka-num-nowrap" style="height:26px;width:110px;padding:0 6px;font-size:12px;' + (isCustom ? 'background:#f8fafc;color:#1e40af' : '') + '" data-tier-weight="' + idx + '" value="' + shownW + '" title="' + (isCustom ? '单卡微调汇总值；修改此数将重新按档内均分分配' : '修改档位 1e8 票权') + '"' + (editable ? '' : ' disabled') + '></td>' +
                    '<td class="luka-num-nowrap" style="text-align:right;font-weight:700;font-size:12px">' + (shownW / 1000000).toFixed(2) + '%</td>' +
                    '<td class="luka-num-nowrap" style="text-align:right"><span class="l-badge ' + (cnt > 0 ? 'blue' : 'gray') + '">' + cnt + '</span></td>' +
                    '<td class="is-sticky-act">' + (editable && pack.tiers.length > 3 ? '<button type="button" class="luka-btn sm danger-ghost" data-tier-rm="' + idx + '" style="height:24px;padding:0 6px">移除</button>' : '<span style="font-size:11px;color:#737373">保留</span>') + '</td>' +
                  '</tr>';
                }).join('') + '</tbody>' +
              '</table>' +
            '</div>' +
          '</section>' +
        '</div>' +

        // ===== RIGHT: Exact Production 2D PackCoverView + Template Grid + 3D Preview =====
        '<section class="luka-card" style="margin-bottom:0">' +
          '<div class="luka-card-head">' +
            '<h2 class="luka-card-title">2D 封面实时合成与前景卡拖拽（0~3 张）</h2>' +
            '<button type="button" class="luka-btn sm primary" id="ps-open-3d">预览 3D 开包</button>' +
          '</div>' +

          '<div style="display:flex;justify-content:center;margin-bottom:12px">' +
            '<div class="demo-cover-stage">' +
              '<img class="demo-cover-bg" src="' + esc(pack.cover_url || (IMG_BASE + 'cut-pack-crown-gold.png')) + '" alt="">' +
              (pack.cover_layers || []).map(function (ly) {
                return '<img class="demo-cover-layer" src="' + esc(ly.img) + '" style="left:' + ly.x + '%;top:' + ly.y + '%;transform:translate(-50%,-50%) scale(' + ly.scale + ') rotate(' + ly.rot + 'deg)" alt="">';
              }).join('') +
              (pack.show_title_on_cover ? '<div class="demo-cover-title-overlay">' + esc(pack.display_name || pack.pack_code) + '</div>' : '') +
            '</div>' +
          '</div>' +

          '<div class="luka-actions-row" style="justify-content:space-between;margin-bottom:10px">' +
            '<label class="luka-check-row"><input type="checkbox" id="ps-show-title"' + (pack.show_title_on_cover ? ' checked' : '') + (editable ? '' : ' disabled') + '><span>封面叠印标题</span></label>' +
            (editable && (pack.cover_layers || []).length > 0 ? '<button type="button" class="luka-btn sm danger-ghost" id="ps-clear-layers">清空前景卡层 (' + pack.cover_layers.length + '/3)</button>' : '') +
          '</div>' +

          (editable ? '<div style="display:grid;gap:10px">' +
            '<div class="luka-tonal-well" style="padding:10px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">' +
                '<span style="font-size:12px;font-weight:600">自定义卡包封面（可选 · ' + (pack.custom_cover ? '1' : '0') + '/1 张）' + helpTip('不上传时使用下方所选模板自动生成封面；上传自定义图片后最多保留 1 张，随时可删除切回模板。') + '</span>' +
              '</div>' +
              '<div style="display:flex;gap:6px;align-items:center">' +
                '<button type="button" class="luka-btn sm" id="ps-upload-cover"' + (pack.custom_cover ? ' disabled' : '') + '>上传自定义封面</button>' +
                (pack.custom_cover ? '<button type="button" class="luka-btn sm danger-ghost" id="ps-del-cover">✕ 删除并恢复模板</button>' : '<span style="font-size:11.5px;color:#737373">支持 PNG / JPG / WebP</span>') +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px">' +
              '<select class="luka-select" id="ps-tpl-fam" style="flex:1;height:30px;font-size:12px">' +
                '<option value="ALL"' + (state.psTplFamily === 'ALL' ? ' selected' : '') + '>全部模板家族</option>' +
                '<option value="LUXURY"' + (state.psTplFamily === 'LUXURY' ? ' selected' : '') + '>奢华鎏金 (LUXURY)</option>' +
                '<option value="CLASSIC"' + (state.psTplFamily === 'CLASSIC' ? ' selected' : '') + '>经典星耀 (CLASSIC)</option>' +
                '<option value="ANIME"' + (state.psTplFamily === 'ANIME' ? ' selected' : '') + '>热血动漫 (ANIME)</option>' +
                '<option value="NEON"' + (state.psTplFamily === 'NEON' ? ' selected' : '') + '>霓虹赛博 (NEON)</option>' +
              '</select>' +
            '</div>' +
            '<div class="luka-tpl-grid">' +
              activeTplList.map(function (tpl) {
                var act = !pack.custom_cover && pack.template_code === tpl.code;
                return '<button type="button" class="luka-tpl-tile' + (act ? ' is-active' : '') + '" data-ps-tpl="' + esc(tpl.code) + '" title="' + esc(tpl.name) + '">' +
                  '<img src="' + esc(tpl.img) + '" alt="' + esc(tpl.name) + '">' +
                  '<span>' + esc(tpl.name) + '</span>' +
                '</button>';
              }).join('') +
            '</div>' +
          '</div>' : '') +
        '</section>' +
      '</div>' +

      // ===== FULL-WIDTH ROW 2: ② Detailed SKU Table + Live Margin + Bottom Actions =====
      '<div style="display:grid;gap:14px">' +

          '<section class="luka-card">' +
            '<div class="luka-card-head" style="margin-bottom:10px">' +
              '<h2 class="luka-card-title">② 奖池 SKU 明细与单卡概率微调（共 ' + compiled.rows.length + ' 张）</h2>' +
              '<div class="luka-actions-row">' +
                (editable ? '<button type="button" class="luka-btn sm primary" id="ps-open-picker">+ 新增 SKU</button>' : '') +
                (showAutofillBtn ? '<button type="button" class="luka-btn sm" id="ps-open-autofill" title="仅新建/空池草稿提供，只读筛选回填草稿，绝不直接发布">✨ 按规则批量装卡</button>' : '') +
                (editable && compiled.rows.length > 0 ? '<button type="button" class="luka-btn sm ' + (!meta.sumValid ? 'primary' : '') + '" id="ps-rebalance"' + (meta.sumValid ? ' disabled' : '') + '>⚖️ 一键平账至 1 亿</button>' : '') +
                (editable && compiled.rows.length > 0 ? '<button type="button" class="luka-btn sm" id="ps-reset-equal">恢复档内均分</button>' : '') +
              '</div>' +
            '</div>' +

            // Tier filter pills so operator can focus on one tier or view all
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
              '<div class="demo-tier-pills">' +
                '<button type="button" class="demo-tier-pill' + (state.psTierFilter === 'ALL' ? ' active' : '') + '" data-ps-tfilter="ALL">全部 (' + compiled.rows.length + ')</button>' +
                pack.tiers.map(function (t) {
                  var c = meta.tierSkuCounts[t.tier_code] || 0;
                  return '<button type="button" class="demo-tier-pill' + (state.psTierFilter === t.tier_code ? ' active' : '') + '" data-ps-tfilter="' + esc(t.tier_code) + '">' + esc(t.label) + ' (' + c + ')</button>';
                }).join('') +
              '</div>' +
              (!isCreating && editable ? '<span style="font-size:11.5px;color:#737373">补卡请点「+ 新增 SKU」安全追加；放弃本次修改点底部「取消」即可恢复原状。</span>' : '') +
            '</div>' +

            '<div class="luka-table-wrap">' +
              '<table class="luka-table">' +
                '<thead><tr>' +
                  '<th style="width:40px;text-align:center" title="锁定后，点「一键平账至 1 亿」不会变动该卡概率">锁</th>' +
                  '<th style="min-width:190px">SKU / 卡牌名称</th>' +
                  '<th style="width:118px">归属档位</th>' +
                  '<th style="text-align:right;white-space:nowrap">FMV 价值</th>' +
                  '<th style="text-align:right;white-space:nowrap">库存 / 已抽 / 剩余可抽</th>' +
                  '<th style="text-align:right;width:108px">单卡概率 (%)</th>' +
                  '<th style="text-align:right;width:138px">1e8 票权 &amp; 区间</th>' +
                  '<th style="white-space:nowrap">前景叠层' + helpTip('把热门卡面实拍图叠印到右侧 2D 卡包封面上展示（最多 3 张），吸引 C 端玩家一眼看到本包核心大奖。') + '</th>' +
                  '<th class="is-sticky-act">操作</th>' +
                '</tr></thead>' +
                '<tbody>' + (visibleRows.length === 0
                  ? '<tr><td colspan="9" style="text-align:center;padding:24px;color:#525252">' +
                      (compiled.rows.length === 0
                        ? '尚未配置奖池 SKU，请点击表格右上角「+ 新增 SKU」或「✨ 按规则批量装卡」添加归属 ' + esc(pack.ip_code) + ' 的 SKU。'
                        : '当前筛选档位下暂无 SKU，可切换「全部」或点击「+ 新增 SKU」。') +
                    '</td></tr>'
                  : visibleRows.map(function (r) {
                    var s = r.sku;
                    var isLocked = !!(pack.lockedSkus && pack.lockedSkus[s.id]);
                    var isZero = r.w1e8 < 1;
                    var totalStock = s.stock_alloc + (s.drawn_count || 0);
                    var lowStock = s.stock_alloc <= 5;
                    var onCover = (pack.cover_layers || []).some(function (l) { return l.sku_id === s.id; });
                    var snapInfo = state.psSnapshotCompiledMap[s.id];
                    var diffTag = '';
                    if (isPublishedPack && editable) {
                      if (!snapInfo) diffTag = ' <span class="l-badge blue" style="font-size:10px;padding:0 5px">本次新增</span>';
                      else if (snapInfo.w1e8 !== r.w1e8 || snapInfo.tier_code !== r.tier_code) diffTag = ' <span class="l-badge amber" style="font-size:10px;padding:0 5px">已微调</span>';
                    }
                    return '<tr style="' + (isZero ? 'background:#fef2f2' : (isLocked ? 'background:#f8fafc' : '')) + '">' +
                      '<td style="text-align:center"><input type="checkbox" data-ps-lock="' + esc(s.id) + '"' + (isLocked ? ' checked' : '') + (editable ? '' : ' disabled') + '></td>' +
                      '<td><div style="display:flex;align-items:center;gap:8px"><img class="demo-card-thumb" src="' + esc(s.img) + '" alt=""><div>' +
                        '<div style="font-weight:600;line-height:1.3">' + esc(s.display_name) + diffTag + '</div>' +
                        '<div class="luka-mono" style="font-size:11px;color:#737373">' + esc(s.sku_code) + ' ' +
                          (s.grade_entity ? '<span class="l-badge blue" style="font-size:10px;padding:0 5px">' + esc(s.grade_entity + ' ' + s.grade_score) + '</span>' : '<span class="l-badge gray" style="font-size:10px;padding:0 5px">裸卡</span>') +
                        '</div>' +
                      '</div></div></td>' +
                      '<td><select class="luka-select" style="height:28px;font-size:12px;width:110px" data-ps-sku-tier="' + esc(s.id) + '"' + (editable ? '' : ' disabled') + '>' +
                        pack.tiers.map(function (t) { return '<option value="' + esc(t.tier_code) + '"' + (t.tier_code === r.tier_code ? ' selected' : '') + '>' + esc(t.tier_code) + '</option>'; }).join('') +
                      '</select></td>' +
                      '<td class="luka-num-nowrap" style="text-align:right;font-weight:700">' + fmtMoney(s.fmv_thb, 'THB') + '</td>' +
                      '<td class="luka-num-nowrap" style="text-align:right">' +
                        '<div style="font-size:12.5px">总 <strong>' + totalStock + '</strong> · 已抽 ' + (s.drawn_count || 0) + '</div>' +
                        '<div style="font-size:12px;font-weight:700;color:' + (lowStock ? '#B45309' : '#166534') + '">剩余可抽：' + s.stock_alloc + (lowStock ? ' ⚠' : '') + '</div>' +
                      '</td>' +
                      '<td><div class="demo-input-cell">' +
                        '<input type="number" step="0.01" min="0.0001" max="99.9999" class="luka-input demo-sku-input" style="width:92px;' + (isZero ? 'border-color:#dc2626' : '') + '" data-ps-pct="' + esc(s.id) + '" value="' + r.pctStr + '"' + (editable ? '' : ' disabled') + '>' +
                        '<div class="demo-cell-sub">≈ 1/' + (r.oneIn ? fmtNum(r.oneIn) : '-') + '</div>' +
                      '</div></td>' +
                      '<td><div class="demo-input-cell">' +
                        '<input type="number" step="1000" min="1" max="100000000" class="luka-input luka-mono demo-sku-input" style="width:120px;' + (isZero ? 'border-color:#dc2626' : '') + '" data-ps-w="' + esc(s.id) + '" value="' + r.w1e8 + '"' + (editable ? '' : ' disabled') + '>' +
                        '<div class="demo-cell-sub luka-mono' + (meta.sumValid ? '' : ' is-err') + '">' + (meta.sumValid ? ('[' + esc(r.ticketsStr) + ']') : '待平账') + '</div>' +
                      '</div></td>' +
                      '<td style="white-space:nowrap">' +
                        (editable && !onCover && (pack.cover_layers || []).length < 3
                          ? '<button type="button" class="luka-btn sm" data-ps-layer="' + esc(s.id) + '">+ 叠上封面</button>'
                          : (onCover ? '<span class="l-badge green">已叠封面</span>' : '<span style="font-size:11px;color:#737373">已满 3 张</span>')) +
                      '</td>' +
                      '<td class="is-sticky-act">' + (editable ? '<button type="button" class="luka-btn sm danger-ghost" data-ps-rm="' + esc(s.id) + '">移除</button>' : '<span style="color:#737373">—</span>') + '</td>' +
                    '</tr>';
                  }).join('')) +
                '</tbody>' +
                (compiled.rows.length > 0 ? '<tfoot><tr style="' + (meta.sumValid ? '' : 'background:#fef2f2;color:#991b1b') + '">' +
                  '<td colspan="5"><strong>1 亿整数票权总和校验</strong> ' +
                    (meta.sumValid ? '（严格闭合 1 .. 100,000,000 ✓）' : ('（差额 ' + (meta.deltaTickets >= 0 ? '+' : '') + fmtNum(meta.deltaTickets) + ' 票，请点击「⚖️ 一键平账至 1 亿」）')) +
                  '</td>' +
                  '<td class="luka-num-nowrap" style="text-align:right;font-weight:700">' + (meta.totalTickets / 1000000).toFixed(4) + '%</td>' +
                  '<td class="luka-num-nowrap luka-mono" style="text-align:right;font-weight:700">' + fmtNum(meta.totalTickets) + '</td>' +
                  '<td colspan="2" style="text-align:right;font-weight:700">' + (meta.sumValid ? '1 亿闭合 ✓' : '未闭合 ✕') + '</td>' +
                '</tr></tfoot>' : '') +
              '</table>' +
            '</div>' +

            // Live Margin & Pricing Bar right below SKU Table (allows tweaking price & target margin directly while adjusting SKU odds!)
            '<div class="luka-tonal-well" style="margin-top:12px;display:grid;gap:10px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12.5px">' +
                  '<strong>实时毛利与售价微调</strong>' +
                  '<label style="display:inline-flex;align-items:center;gap:5px">单抽售价 (฿)：<input type="number" step="1" min="5" class="luka-input luka-num-nowrap" id="ps-q-price" style="width:82px;height:28px;font-weight:700" value="' + pack.price_thb + '"' + (editable ? '' : ' disabled') + '></label>' +
                  '<label style="display:inline-flex;align-items:center;gap:5px">目标净毛利 (%)：<input type="number" step="0.5" min="5.5" max="50" class="luka-input luka-num-nowrap" id="ps-q-margin" style="width:72px;height:28px;font-weight:700" value="' + Number(pack.target_margin_pct).toFixed(1) + '"' + (editable ? '' : ' disabled') + '></label>' +
                  (editable && compiled.rows.length > 0 ? '<button type="button" class="luka-btn sm" id="ps-adopt-sug">采用反推建议价 ฿' + meta.suggestedPrice + '</button>' : '') +
                '</div>' +
                '<span class="l-badge ' + (canPublish ? 'green' : 'red') + '">' +
                  (!compiled.rows.length ? '奖池为空'
                    : !meta.sumValid ? '票权未闭合（需=1亿）'
                    : meta.netMarginPct < 5.5 ? '净毛利低于 5.5% 红线'
                    : meta.netMarginPct < meta.reqMarginPct ? ('低于目标毛利 ' + meta.reqMarginPct.toFixed(1) + '%')
                    : 'PASS · 满足 1 亿票权与毛利门禁') +
                '</span>' +
              '</div>' +
              '<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;background:#ffffff;padding:10px 12px;border-radius:8px;border:1px solid #e5e5e5">' +
                '<div><div style="font-size:11.5px;color:#737373">预期卡值 (EV)</div><strong class="luka-num-nowrap" style="font-size:15px">' + fmtMoney(meta.ev, 'THB') + '</strong></div>' +
                '<div><div style="font-size:11.5px;color:#737373">理论返还率 (RTP)</div><strong class="luka-num-nowrap" style="font-size:15px;color:#1e40af">' + meta.rtpPct.toFixed(2) + '%</strong></div>' +
                '<div><div style="font-size:11.5px;color:#737373">通道费估算</div><strong class="luka-num-nowrap" style="font-size:15px;color:#525252">' + meta.feePct.toFixed(1) + '%</strong></div>' +
                '<div><div style="font-size:11.5px;color:#737373">实算净毛利（红线 ≥ 5.5%）</div><strong class="luka-num-nowrap" style="font-size:15px;color:' + (meta.netMarginPct >= Math.max(5.5, meta.reqMarginPct) ? '#15803d' : '#b91c1c') + '">' + meta.netMarginPct.toFixed(2) + '%</strong></div>' +
              '</div>' +
            '</div>' +

            // Bottom Action Row: Draft/Unpublished allows Save Draft; Published only allows Direct Publish v(N+1) or Cancel!
            '<div class="luka-actions-row" style="margin-top:14px;padding-top:12px;border-top:1px solid #f0f0f0">' +
              (editable && !isPublishedPack ? '<button type="button" class="luka-btn primary" id="ps-save-draft">' + (isCreating ? '保存新草稿' : '保存草稿') + '</button>' : '') +
              (editable && isPublishedPack ? '<button type="button" class="luka-btn ' + (canPublish ? 'primary' : 'danger') + '" id="ps-publish-btn">修订重验并发布新版本 (v' + (pack.version_no + 1) + ')</button>' : '') +
              '<button type="button" class="luka-btn" id="ps-cancel-back">取消</button>' +
              (editable ? '<span style="display:inline-flex;align-items:center;gap:2px"><button type="button" class="luka-btn" id="ps-preview-compile">试算毛利与发布核验</button>' + helpTip('仅做只读试算（绝不修改或发布线上数据）：提前核验 1 亿票权闭合、折算真实汇率与最高支付通道费后的净毛利（≥5.5%）、反推建议售价以及拟冻结的 Pool Hash。') + '</span>' : '') +
              (editable && !isPublishedPack ? '<button type="button" class="luka-btn ' + (canPublish ? 'primary' : 'danger') + '" id="ps-publish-btn" style="margin-left:auto">' +
                (pack.version_no === 0 ? '原子校验并发布上架 (v1)' : ('修订重验并重新上架 (v' + (pack.version_no + 1) + ')')) +
              '</button>' : '') +
            '</div>' +
          '</section>' +

          // Optional Preview Compile Output Card (exact production style, zero slice tags)
          (state.psPreviewOpen ? '<section class="luka-card">' +
            '<div class="luka-card-head">' +
              '<h2 class="luka-card-title">试算核验结果（拟生成 v' + (pack.version_no + 1) + ' · 只读试算，尚未发布）</h2>' +
              '<span class="l-badge ' + (canPublish ? 'green' : 'red') + '">' + (canPublish ? 'PASS · 满足 ≥ 5.5% 净毛利与 1 亿票权门禁' : 'BLOCKED · 发布将被拦截') + '</span>' +
            '</div>' +
            (canPublish ? '<div class="luka-mono" style="font-size:12px;color:#404040;margin-bottom:10px;word-break:break-all"><strong>Pool Hash (SHA-256):</strong> e84b92c47f10a39d8c52b1f49a6e7701d92f3b8c04e1a6b3...（发布时冻结写入不可变版本快照）</div>' : '') +
            '<div class="luka-table-wrap"><table class="luka-table">' +
              '<thead><tr><th>站点</th><th>售价</th><th>最高通道费</th><th>期望卡值</th><th>要求净毛利</th><th>实际净毛利</th><th>反推建议售价</th></tr></thead>' +
              '<tbody><tr>' +
                '<td><strong>' + esc(state.activeSite) + '</strong> (THB)</td>' +
                '<td class="luka-num-nowrap">' + fmtMoney(pack.price_thb, 'THB') + '</td>' +
                '<td class="luka-num-nowrap">' + fmtMoney(r2(pack.price_thb * 0.021), 'THB') + '</td>' +
                '<td class="luka-num-nowrap">' + fmtMoney(meta.ev, 'THB') + '</td>' +
                '<td class="luka-num-nowrap">' + meta.reqMarginPct.toFixed(1) + '%</td>' +
                '<td class="luka-num-nowrap" style="font-weight:700;color:' + (meta.netMarginPct >= meta.reqMarginPct ? '#15803d' : '#b91c1c') + '">' + meta.netMarginPct.toFixed(2) + '%</td>' +
                '<td class="luka-num-nowrap"><strong>THB ' + meta.suggestedPrice + '.00</strong> <button type="button" class="luka-btn sm" id="ps-adopt-sug-2" style="margin-left:6px">采用建议价</button></td>' +
              '</tr></tbody></table></div>' +
          '</section>' : '') +
      '</div>' +

      // 3D Unbox Preview Modal
      (state.psUnboxOpen ? '<div class="luka-dialog-backdrop" id="unbox-backdrop"><div class="luka-dialog" style="max-width:520px;width:96%">' +
        '<div class="luka-modal-head"><h3>3D 开包动画预览 · ' + esc(pack.display_name) + '</h3><button type="button" class="luka-icon-btn" id="unbox-close">✕</button></div>' +
        '<div class="luka-modal-body" style="text-align:center;background:#0b0f19;color:#fff;padding:28px 18px">' +
          '<img src="' + esc(pack.cover_url) + '" style="width:180px;border-radius:12px;box-shadow:0 0 40px rgba(245,158,11,0.45)" alt="">' +
          '<p style="margin:14px 0 0;font-size:13px;color:#cbd5e1">容器类型：<strong>' + esc(pack.container_type) + '</strong> · 关闭弹窗自动释放 WebGL2 显存</p>' +
        '</div>' +
        '<div class="luka-modal-foot"><button type="button" class="luka-btn primary" id="unbox-ok">关闭预览</button></div>' +
      '</div></div>' : '') +

      renderSkuPickerModal(pack);
  }

  function poolBlockReason(s) {
    if (s.disabled_for_gacha) return '禁止入池';
    if (!s.img) return '缺少正面图';
    if (!(s.fmv_thb > 0) || !s.valid_until || Date.parse(s.valid_until + 'T23:59:59+07:00') <= Date.now()) return '缺核准价/已过期';
    if (s.supply_mode === 'IN_VAULT') return s.stock_alloc > 5 ? '' : '可抽现货不足（≤5）';
    if (s.supply_mode === 'PREORDER_QUOTA') return s.stock_alloc > 1 ? '' : '先挂配额不足';
    return '未选供给来源';
  }

  function renderSkuPickerModal(pack) {
    var pk = state.psPicker;
    var mode = pk.eligibility || "eligible";
    if (!pk.open) return '';
    var q = pk.q.trim().toLowerCase();
    var minV = pk.minFmv !== '' ? Number(pk.minFmv) : null;
    var maxV = pk.maxFmv !== '' ? Number(pk.maxFmv) : null;
    var filtered = DATA.skus.filter(function (s) {
      if (s.ip_code !== pack.ip_code) return false;
      if (mode !== 'all' && (mode === 'eligible') !== !poolBlockReason(s)) return false;
      if (q && (s.display_name + ' ' + s.sku_code).toLowerCase().indexOf(q) < 0) return false;
      if (minV != null && !isNaN(minV) && s.fmv_thb < minV) return false;
      if (maxV != null && !isNaN(maxV) && s.fmv_thb > maxV) return false;
      if (pk.graded === 'GRADED' && !s.grade_entity) return false;
      if (pk.graded === 'RAW' && s.grade_entity) return false;
      if (pk.entity !== 'ALL' && s.grade_entity !== pk.entity) return false;
      return true;
    });
    var totalPages = Math.max(1, Math.ceil(filtered.length / pk.pageSize));
    pk.page = Math.min(Math.max(1, pk.page), totalPages);
    var pageRows = filtered.slice((pk.page - 1) * pk.pageSize, pk.page * pk.pageSize);
    var selSet = new Set(pk.selected);
    var inSet = new Set((pack.poolItems || []).map(function (it) { return it.sku_id; }));

    return '<div class="luka-dialog-backdrop" id="pk-backdrop"><div class="luka-dialog" style="max-width:940px;width:96%">' +
      '<div class="luka-modal-head"><h3>新增奖池 SKU（自动锁定 IP：' + esc(ipLabel(pack.ip_code)) + ' · 自动去重追加，不覆盖已有卡）</h3><button type="button" class="luka-icon-btn" id="pk-close">✕</button></div>' +
      '<div class="luka-modal-body">' +
        '<div style="display:grid;grid-template-columns:2fr 1.2fr 1fr 1fr auto;gap:8px;margin-bottom:10px">' +
          '<input class="luka-input" id="pk-q" placeholder="卡名 / SKU 模糊搜索..." value="' + esc(pk.q) + '">' +
          '<div style="display:flex;gap:4px;align-items:center"><input type="number" class="luka-input" id="pk-min" placeholder="最低FMV" value="' + esc(pk.minFmv) + '"><span>~</span><input type="number" class="luka-input" id="pk-max" placeholder="最高FMV" value="' + esc(pk.maxFmv) + '"></div>' +
          '<select class="luka-select" id="pk-graded"><option value="ALL"' + (pk.graded === 'ALL' ? ' selected' : '') + '>全部形态</option><option value="GRADED"' + (pk.graded === 'GRADED' ? ' selected' : '') + '>仅评级卡</option><option value="RAW"' + (pk.graded === 'RAW' ? ' selected' : '') + '>仅裸卡</option></select>' +
          '<select class="luka-select" id="pk-entity"' + (pk.graded === 'RAW' ? ' disabled' : '') + '><option value="ALL">全部公司</option><option value="PSA"' + (pk.entity === 'PSA' ? ' selected' : '') + '>PSA</option><option value="BGS"' + (pk.entity === 'BGS' ? ' selected' : '') + '>BGS</option><option value="CGC"' + (pk.entity === 'CGC' ? ' selected' : '') + '>CGC</option></select>' +
          '<button type="button" class="luka-btn sm" id="pk-reset">重置</button>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:8px;background:#eff6ff;border:1px solid #bfdbfe;margin-bottom:10px;font-size:13px">' +
          '<div>入池状态 ' + ['eligible','ineligible','all'].map(function (v,i) {
            return '<button type="button" data-pk-mode="' + v + '" class="luka-btn sm' + (mode === v ? ' primary' : '') + '">' + ['可组包','不可组包','全部'][i] + '</button>';
          }).join(' ') + '</div>' +
          '<div>已选择了 <strong>' + selSet.size + '</strong> 张 SKU ' + (selSet.size ? '<button type="button" class="luka-btn sm" id="pk-clear" style="margin-left:8px">快捷清空</button>' : '') + '</div>' +
          '<span style="color:#1d4ed8">翻页自动清空上一页选中 · 当前卡包已有 ' + inSet.size + ' 张</span>' +
        '</div>' +
        '<div class="luka-table-wrap"><table class="luka-table"><thead><tr><th style="width:36px">选</th><th>SKU</th><th>卡牌名称</th><th>评级</th><th>建议档位</th><th style="text-align:right">核准 FMV</th><th style="text-align:right">剩余可抽库存</th></tr></thead><tbody>' +
          (!pageRows.length ? '<tr><td colspan="7">暂无符合条件的 SKU ' + (mode !== 'all' ? '<button type="button" data-pk-mode="all" class="luka-btn sm">查看全部状态</button>' : '') + '</td></tr>' : '') +
          pageRows.map(function (s) {
            var reason = poolBlockReason(s);
            return '<tr><td><input type="checkbox"' + (reason ? ' disabled' : '') + ' data-pk-id="' + esc(s.id) + '"' + (selSet.has(s.id) ? ' checked' : '') + '></td>' +
              '<td class="luka-mono">' + esc(s.sku_code) + '</td>' +
              '<td><strong>' + esc(s.display_name) + '</strong> ' + (inSet.has(s.id) ? '<span class="l-badge green">已在池中</span>' : '') + '</td>' +
              '<td>' + (s.grade_entity ? '<span class="l-badge blue">' + esc(s.grade_entity + ' ' + s.grade_score) + '</span>' : '<span class="l-badge gray">裸卡</span>') + '</td>' +
              '<td>' + tierBadge(s.tier) + '</td>' +
              '<td class="luka-num-nowrap" style="text-align:right">' + fmtMoney(s.fmv_thb, 'THB') + '</td>' +
              '<td class="luka-num-nowrap" style="text-align:right"><span class="l-badge ' + (reason ? 'amber' : 'green') + '">' + (reason || (s.supply_mode === 'IN_VAULT' ? '现货 ' : '先挂配额 ') + s.stock_alloc) + '</span></td></tr>';
          }).join('') +
        '</tbody></table></div>' +
      '</div>' +
      '<div class="luka-modal-foot">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-right:auto;font-size:12px">共 ' + filtered.length + ' 条 · 第 ' + pk.page + '/' + totalPages + ' 页 ' +
          '<select class="luka-select" id="pk-psize" style="width:84px;height:28px"><option value="10"' + (pk.pageSize === 10 ? ' selected' : '') + '>10/页</option><option value="20"' + (pk.pageSize === 20 ? ' selected' : '') + '>20/页</option><option value="50"' + (pk.pageSize === 50 ? ' selected' : '') + '>50/页</option></select>' +
        '</div>' +
        '<button type="button" class="luka-btn" id="pk-cancel">取消</button>' +
        '<button type="button" class="luka-btn primary" id="pk-apply"' + (!selSet.size ? ' disabled' : '') + '>追加加入卡包 (' + selSet.size + ')</button>' +
      '</div></div></div>';
  }

  function renderSingleSkuPickerModal() {
    var pk = state.skuPick;
    if (!pk.open) return '';
    var q = pk.q.trim().toLowerCase();
    var minV = pk.minFmv !== '' ? Number(pk.minFmv) : null;
    var maxV = pk.maxFmv !== '' ? Number(pk.maxFmv) : null;
    var filtered = DATA.skus.filter(function (s) {
      if (q && (s.display_name + ' ' + s.sku_code + ' ' + s.ip_code).toLowerCase().indexOf(q) < 0) return false;
      if (minV != null && !isNaN(minV) && s.fmv_thb < minV) return false;
      if (maxV != null && !isNaN(maxV) && s.fmv_thb > maxV) return false;
      if (pk.graded === 'GRADED' && !s.grade_entity) return false;
      if (pk.graded === 'RAW' && s.grade_entity) return false;
      if (pk.entity !== 'ALL' && s.grade_entity !== pk.entity) return false;
      if (pk.mode !== 'ALL' && s.supply_mode !== pk.mode) return false;
      return true;
    });
    var totalPages = Math.max(1, Math.ceil(filtered.length / pk.pageSize));
    pk.page = Math.min(Math.max(1, pk.page), totalPages);
    var pageRows = filtered.slice((pk.page - 1) * pk.pageSize, pk.page * pk.pageSize);
    var selSku = pk.selectedId ? DATA.skus.find(function (s) { return s.id === pk.selectedId; }) : null;
    var pageNumbers = [];
    var startP = Math.max(1, pk.page - 2);
    var endP = Math.min(totalPages, startP + 4);
    for (var pn = startP; pn <= endP; pn++) pageNumbers.push(pn);

    return '<div class="luka-dialog-backdrop" id="skp-backdrop">' +
      '<div class="luka-dialog luka-sku-picker-dialog" role="dialog" aria-modal="true">' +
      '<div class="luka-sku-picker-head">' +
        '<div class="luka-actions-row"><h2 style="margin:0;font-size:1rem;font-weight:700">选择 SKU（单选 · 分页筛选）</h2><span class="l-badge blue">替代 SKU 下拉框，大目录不卡死</span></div>' +
        '<button type="button" class="luka-btn sm" id="skp-close" aria-label="关闭弹窗">✕</button>' +
      '</div>' +
      '<div class="luka-sku-picker-filters" style="grid-template-columns:1.4fr 1.2fr 0.9fr 0.9fr 0.9fr auto">' +
        '<label><span>卡名 / SKU / IP</span><input type="search" class="luka-input" id="skp-q" placeholder="输入卡名、SKU、IP..." value="' + esc(pk.q) + '"></label>' +
        '<label><span>FMV 范围（THB）</span><div class="luka-sku-picker-range"><input type="number" min="0" step="any" class="luka-input" id="skp-min" placeholder="最低" value="' + esc(pk.minFmv) + '"><span style="color:#737373">~</span><input type="number" min="0" step="any" class="luka-input" id="skp-max" placeholder="最高" value="' + esc(pk.maxFmv) + '"></div></label>' +
        '<label><span>是否评级</span><select class="luka-select" id="skp-graded"><option value="ALL"' + (pk.graded === 'ALL' ? ' selected' : '') + '>全部形态</option><option value="GRADED"' + (pk.graded === 'GRADED' ? ' selected' : '') + '>仅已评级（评级卡）</option><option value="RAW"' + (pk.graded === 'RAW' ? ' selected' : '') + '>仅未评级（裸卡/标品）</option></select></label>' +
        '<label><span>评级公司</span><select class="luka-select" id="skp-entity"' + (pk.graded === 'RAW' ? ' disabled' : '') + '><option value="ALL">全部评级公司</option><option value="PSA"' + (pk.entity === 'PSA' ? ' selected' : '') + '>PSA</option><option value="BGS"' + (pk.entity === 'BGS' ? ' selected' : '') + '>BGS</option><option value="CGC"' + (pk.entity === 'CGC' ? ' selected' : '') + '>CGC</option></select></label>' +
        '<label><span>供给模式</span><select class="luka-select" id="skp-mode"><option value="ALL">全部供给</option><option value="IN_VAULT"' + (pk.mode === 'IN_VAULT' ? ' selected' : '') + '>现货在库</option><option value="PREORDER_QUOTA"' + (pk.mode === 'PREORDER_QUOTA' ? ' selected' : '') + '>先挂配额</option></select></label>' +
        '<div style="display:flex;align-items:flex-end"><button type="button" class="luka-btn" id="skp-reset">重置筛选</button></div>' +
      '</div>' +
      '<div class="luka-sku-picker-body">' +
        '<div class="luka-sku-picker-selbar' + (selSku ? ' has-selection' : '') + '">' +
          '<div class="luka-actions-row">' +
            (selSku
              ? '<img src="' + esc(selSku.img) + '" alt="" class="luka-sku-picker-thumb"><span>当前选择：<strong>' + esc(selSku.display_name) + '</strong> <span class="luka-mono" style="font-size:12px;color:#525252">' + esc(selSku.sku_code) + '</span></span>'
              : '<span style="font-size:12px;color:#525252">（点击列表左侧单选框选择一张 SKU，翻页不影响已选）</span>') +
          '</div>' +
          '<span style="font-size:12px;color:#525252">共匹配 <strong>' + filtered.length + '</strong> 张</span>' +
        '</div>' +
        '<div class="luka-table-wrap"><table class="luka-table"><thead><tr>' +
          '<th style="width:38px;text-align:center">选</th><th>SKU 编码</th><th>卡牌名称</th><th>归属 IP</th><th>评级状态 / 公司</th><th>建议档位</th><th style="text-align:right">核准 FMV (THB)</th><th>供给模式</th><th style="text-align:right">剩余可抽库存</th>' +
        '</tr></thead><tbody>' +
          (pageRows.length ? pageRows.map(function (s) {
            var isSel = pk.selectedId === s.id;
            return '<tr class="' + (isSel ? 'is-row-selected' : '') + '">' +
              '<td style="text-align:center"><input type="radio" name="skp-row" data-skp-id="' + esc(s.id) + '"' + (isSel ? ' checked' : '') + '></td>' +
              '<td class="luka-mono" style="white-space:nowrap">' + esc(s.sku_code) + '</td>' +
              '<td><div style="display:flex;align-items:center;gap:8px;min-width:180px"><img src="' + esc(s.img) + '" alt="" loading="lazy" class="luka-sku-picker-thumb"><div><div style="font-weight:700">' + esc(s.display_name) + '</div><div style="font-size:12px;color:#525252">' + esc(s.sku_type) + '</div></div></div></td>' +
              '<td><span class="l-badge gray">' + esc(s.ip_code) + '</span></td>' +
              '<td>' + (s.grade_entity ? '<span class="l-badge blue">' + esc(s.grade_entity + ' ' + s.grade_score) + '</span>' : '<span class="l-badge gray">未评级</span>') + '</td>' +
              '<td>' + tierBadge(s.tier) + '</td>' +
              '<td class="luka-num-nowrap" style="text-align:right;font-weight:700">' + fmtMoney(s.fmv_thb, 'THB') + '</td>' +
              '<td>' + (s.supply_mode === 'PREORDER_QUOTA' ? '<span class="l-badge amber">先挂配额</span>' : '<span class="l-badge green">现货在库</span>') + '</td>' +
              '<td class="luka-num-nowrap" style="text-align:right"><span class="l-badge green">剩余 ' + s.stock_alloc + '</span></td></tr>';
          }).join('') : '<tr><td colspan="9" style="text-align:center;padding:24px;color:#525252">当前筛选条件下暂无 SKU</td></tr>') +
        '</tbody></table></div>' +
      '</div>' +
      '<div class="luka-sku-picker-foot">' +
        '<div class="luka-actions-row">' +
          '<span style="font-size:0.78rem;color:#525252">共 <strong>' + filtered.length + '</strong> 条 · 第 <strong>' + pk.page + '</strong> / ' + totalPages + ' 页</span>' +
          '<label style="display:inline-flex;align-items:center;gap:4px;font-size:0.78rem">每页<select class="luka-select" id="skp-psize" style="height:28px;padding:0 6px;font-size:0.76rem"><option value="10"' + (pk.pageSize === 10 ? ' selected' : '') + '>10 条</option><option value="20"' + (pk.pageSize === 20 ? ' selected' : '') + '>20 条</option><option value="50"' + (pk.pageSize === 50 ? ' selected' : '') + '>50 条</option></select></label>' +
          '<button type="button" class="luka-btn sm" id="skp-prev"' + (pk.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
          pageNumbers.map(function (p) { return '<button type="button" class="luka-btn sm' + (p === pk.page ? ' primary' : '') + '" data-skp-page="' + p + '">' + p + '</button>'; }).join('') +
          '<button type="button" class="luka-btn sm" id="skp-next"' + (pk.page >= totalPages ? ' disabled' : '') + '>下一页</button>' +
        '</div>' +
        '<div class="luka-actions-row">' +
          '<button type="button" class="luka-btn sm" id="skp-cancel">取消</button>' +
          '<button type="button" class="luka-btn sm primary" id="skp-apply"' + (!pk.selectedId ? ' disabled' : '') + '>确认选择</button>' +
        '</div>' +
      '</div>' +
    '</div></div>';
  }

  function renderCatalog() {
    if (state.catalogTab === 'create-sku') {
      var d = state.catalogDraft;
      return '<div class="luka-subpage-bar">' +
        '<button type="button" class="luka-btn" id="cat-back">← 返回上一级（商品库列表）</button>' +
        '<span class="luka-subpage-title">新建 TCG 商品 SKU</span>' +
      '</div>' +
      '<div class="luka-card">' +
        '<div class="luka-form-grid luka-form-grid-3">' +
          '<div class="luka-field"><label><span class="luka-req">*</span>SKU 编码（自动拼接生成，可微调）</label><div style="display:flex;gap:6px"><input class="luka-input mono" id="cat-f-code" value="' + esc(d.sku_code) + '" required><button type="button" class="luka-btn sm" id="cat-regen">换随机后缀</button></div></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>归属 IP</label><select class="luka-select" id="cat-f-ip">' + DATA.ips.map(function (ip) { return '<option value="' + esc(ip.ip_code) + '"' + (ip.ip_code === d.ip_code ? ' selected' : '') + '>' + esc(ip.name_en + ' (' + ip.name_zh + ')') + '</option>'; }).join('') + '</select></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>商品类型</label><select class="luka-select" id="cat-f-type"><option value="GRADED_CARD"' + (d.sku_type === 'GRADED_CARD' ? ' selected' : '') + '>评级卡 (GRADED_CARD)</option><option value="RAW_CARD"' + (d.sku_type === 'RAW_CARD' ? ' selected' : '') + '>裸卡 (RAW_CARD)</option></select></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>卡牌规范名称</label><input class="luka-input" id="cat-f-name" placeholder="如 PSA 10 Charizard ex SAR #349" value="' + esc(d.display_name) + '" required></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>印刷语言</label><select class="luka-select" id="cat-f-lang"><option value="JP"' + (d.print_lang === 'JP' ? ' selected' : '') + '>日语 (JP)</option><option value="EN"' + (d.print_lang === 'EN' ? ' selected' : '') + '>英语 (EN)</option><option value="ZH"' + (d.print_lang === 'ZH' ? ' selected' : '') + '>简体中文 (ZH)</option><option value="TH"' + (d.print_lang === 'TH' ? ' selected' : '') + '>泰语 (TH)</option></select></div>' +
          '<div class="luka-field"><label>评级公司</label><select class="luka-select" id="cat-f-ent"><option value="PSA">PSA</option><option value="BGS">BGS</option><option value="CGC">CGC</option><option value="SGC">SGC</option></select></div>' +
          '<div class="luka-field"><label>评级分数</label><select class="luka-select" id="cat-f-score"><option value="10">10 (Gem Mint)</option><option value="9.5">9.5</option><option value="9">9 (Mint)</option><option value="8.5">8.5</option></select></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>初始核准 FMV (THB)</label><input type="number" class="luka-input num" id="cat-f-fmv" placeholder="如 540" value="' + esc(d.fmv_thb) + '" required></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>卡面实拍图（已上传 ' + d.media.length + ' / 2 张）</label>' +
            '<div style="display:flex;gap:6px;align-items:center"><button type="button" class="luka-btn sm" id="cat-add-img"' + (d.media.length >= 2 ? ' disabled' : '') + '>+ 选择卡图</button><span style="font-size:12px;color:#737373">正/背面最多 2 张</span></div>' +
            '<div class="demo-media-grid">' + d.media.map(function (u, i) { return '<div class="demo-media-item"><img src="' + esc(u) + '" alt=""><button type="button" class="demo-media-del" data-cat-del-img="' + i + '">✕</button></div>'; }).join('') + '</div></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">' +
          '<button type="button" class="luka-btn" id="cat-cancel">取消</button>' +
          '<button type="button" class="luka-btn primary" id="cat-save">保存并入库 SKU</button>' +
        '</div>' +
      '</div>';
    }

    var pricingSku = state.catalogPricingSkuId ? DATA.skus.find(function (s) { return s.id === state.catalogPricingSkuId; }) : null;
    var fxSell = 34.65;
    return '<div class="luka-page-head">' +
      '<div><h1>商品库与评级卡 (S2.1)</h1><p>管理 TCG 实体卡牌 SKU、IP 多语言字典与站点人工核价（支持外部 Oracle 行情比价与一键填入）。</p></div>' +
      '<div style="display:flex;gap:8px">' +
        '<button type="button" class="luka-btn ' + (state.catalogTab === 'skus' ? 'primary' : '') + '" id="cat-tab-skus">SKU 商品库 (' + DATA.skus.length + ')</button>' +
        '<button type="button" class="luka-btn ' + (state.catalogTab === 'ips' ? 'primary' : '') + '" id="cat-tab-ips">IP 字典管理 (' + DATA.ips.length + ')</button>' +
        '<button type="button" class="luka-btn primary" id="cat-btn-new">+ 新建 SKU</button>' +
      '</div>' +
    '</div>' +
    (state.catalogTab === 'ips'
      ? '<div class="luka-card"><h2 class="luka-card-title">IP 字典管理（含多语回退说明）</h2>' +
          '<div class="luka-alert info" style="margin-bottom:12px">系统初始化预置的 <strong>PKM</strong> 与 <strong>OP</strong> 自带英/简/繁/泰四语；后台新建的 IP（如 <strong>OTHER</strong>）若未填写泰文名，C 端切换泰语时自动优雅回退至英文规范名。</div>' +
          '<div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>IP 编码</th><th>英文规范名 (EN)</th><th>简体中文 (zh-Hans)</th><th>泰文 (th)</th><th>繁体 (zh-Hant)</th><th>排序</th><th>状态</th></tr></thead><tbody>' +
            DATA.ips.map(function (ip) {
              return '<tr><td class="mono"><strong>' + esc(ip.ip_code) + '</strong></td><td>' + esc(ip.name_en) + '</td><td>' + esc(ip.name_zh) + '</td>' +
                '<td>' + (ip.name_th ? esc(ip.name_th) : '<span class="l-badge gray">未填（回退 EN）</span>') + '</td>' +
                '<td>' + (ip.name_hant ? esc(ip.name_hant) : '<span class="l-badge gray">未填（回退 EN）</span>') + '</td>' +
                '<td class="num">' + ip.sort_order + '</td><td><span class="l-badge green">已启用</span></td></tr>';
            }).join('') +
          '</tbody></table></div></div>'
      : '<div class="luka-card"><div class="luka-table-wrap"><table class="luka-table">' +
          '<thead><tr><th>SKU 编码</th><th>卡牌名称</th><th>归属 IP</th><th>形态/评级</th><th style="text-align:right">核准 FMV (THB)</th><th style="text-align:right">外部参考价</th><th>核价有效期</th><th class="is-sticky-act">操作</th></tr></thead>' +
          '<tbody>' + DATA.skus.map(function (s) {
            return '<tr><td class="mono">' + esc(s.sku_code) + '</td>' +
              '<td><div style="display:flex;align-items:center;gap:8px"><img class="demo-card-thumb" src="' + esc(s.img) + '" alt=""><strong>' + esc(s.display_name) + '</strong></div></td>' +
              '<td><span class="l-badge blue">' + esc(ipLabel(s.ip_code)) + '</span></td>' +
              '<td>' + (s.grade_entity ? '<span class="l-badge blue">' + esc(s.grade_entity + ' ' + s.grade_score) + '</span>' : '<span class="l-badge gray">裸卡 NM</span>') + '</td>' +
              '<td class="num" style="text-align:right;font-weight:700">' + fmtMoney(s.fmv_thb, 'THB') + '</td>' +
              '<td class="num" style="text-align:right;color:#525252">$' + s.oracle_usd.toFixed(2) + ' <small>(' + esc(s.oracle_src) + ')</small></td>' +
              '<td class="mono">' + esc(s.valid_until) + '</td>' +
              '<td class="is-sticky-act"><button type="button" class="luka-btn sm primary" data-cat-price="' + esc(s.id) + '">站点核价</button></td></tr>';
          }).join('') + '</tbody></table></div></div>') +
    (pricingSku ? '<div class="luka-dialog-backdrop" id="pr-backdrop"><div class="luka-dialog" style="max-width:540px;width:96%">' +
      '<div class="luka-modal-head"><h3>站点人工核价 · ' + esc(pricingSku.display_name) + '</h3><button type="button" class="luka-icon-btn" id="pr-close">✕</button></div>' +
      '<div class="luka-modal-body">' +
        '<div class="luka-tonal-well" style="margin-bottom:12px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<div><div style="font-size:12px;color:#525252">外部行情参考（' + esc(pricingSku.oracle_src) + ' × 汇率 ' + fxSell + '）</div><strong class="num" style="font-size:16px">$' + pricingSku.oracle_usd.toFixed(2) + ' ≈ ' + fmtMoney(Math.round(pricingSku.oracle_usd * fxSell), 'THB') + '</strong></div>' +
            '<button type="button" class="luka-btn sm primary" id="pr-fill-ref" data-ref-val="' + Math.round(pricingSku.oracle_usd * fxSell) + '">一键填入参考价</button>' +
          '</div>' +
        '</div>' +
        '<div class="luka-form-grid luka-form-grid-2">' +
          '<div class="luka-field"><label><span class="luka-req">*</span>核准 FMV 金额 (THB)</label><input type="number" class="luka-input num" id="pr-fmv-in" value="' + pricingSku.fmv_thb + '" required></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>核价有效期截止 ' + helpTip('超过截止日期后，该 SKU 自动触发风控暂停抽卡，强制要求运营重新核对市场价，防止陈旧高价导致资金穿仓。') + '</label><input type="date" class="luka-input" id="pr-exp-in" value="' + esc(pricingSku.valid_until) + '" required></div>' +
        '</div>' +
      '</div>' +
      '<div class="luka-modal-foot"><button type="button" class="luka-btn" id="pr-cancel">取消</button><button type="button" class="luka-btn primary" id="pr-save">确认保存核价</button></div>' +
    '</div></div>' : '');
  }

  function genWmsRef(mode) {
    return (mode === 'SPOT' ? 'INT' : 'QTA') + '-20261228-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function renderWarehouse() {
    var lotsSku = state.wmsLotsSkuId ? DATA.skus.find(function (s) { return s.id === state.wmsLotsSkuId; }) : null;
    var trSku = state.wmsTransferSkuId ? DATA.skus.find(function (s) { return s.id === state.wmsTransferSkuId; }) : null;
    var inbound = state.wmsInbound;
    var wh = DATA.warehouses.find(function (w) { return w.id === state.wmsWhId; }) || DATA.warehouses[0];
    var inSku = DATA.skus.find(function (s) { return s.id === inbound.skuId; });
    var totalOnHand = DATA.skus.reduce(function (a, s) { return a + s.stock_unalloc + s.stock_alloc; }, 0);
    var totalPoolAvail = DATA.skus.reduce(function (a, s) { return a + s.stock_alloc; }, 0);
    var readyCount = DATA.skus.filter(function (s) { return s.stock_alloc > 5; }).length;
    var TABS = [
      { id: 'inventory', label: '库存总账与选源 (' + DATA.skus.length + ')' },
      { id: 'intake', label: '现货入库 / 先挂配额' },
      { id: 'bins', label: '仓库与库位管理 (' + DATA.warehouses.length + ')' },
      { id: 'cert', label: '评级证号反查 (仓管受限)' },
    ];
    return '<div class="luka-page-head">' +
      '<div><h1>主仓与库位 WMS</h1><p>管理实体仓库、货架库位、现货入库 / 先挂配额与商品可抽库存划拨；鼠标悬浮表头 <strong>?</strong> 可随时查看仓配术语解释。</p></div>' +
      '<div class="luka-actions-row">' +
        '<select class="luka-select" id="wms-wh" style="min-width:230px;width:auto">' + DATA.warehouses.map(function (w) { return '<option value="' + esc(w.id) + '"' + (w.id === state.wmsWhId ? ' selected' : '') + '>' + esc(w.code + ' · ' + w.name) + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="luka-btn" id="wms-refresh">刷新</button>' +
      '</div>' +
    '</div>' +
    '<div class="luka-kpi-3">' +
      '<div><div class="luka-kpi-label">主仓已建账 SKU / 可入池数</div><div class="luka-kpi-val">' + DATA.skus.length + ' 种 <span style="font-size:13px;color:#166534">（' + readyCount + ' 种可入池）</span></div></div>' +
      '<div><div class="luka-kpi-label">实物在库总件数 / 可抽现货件数</div><div class="luka-kpi-val">' + totalOnHand + ' 件 <span style="font-size:13px;color:#1D4ED8">（可抽 ' + totalPoolAvail + ' 件）</span></div></div>' +
      '<div><div class="luka-kpi-label">当前主仓启用库位数</div><div class="luka-kpi-val">' + state.wmsBins.length + ' / ' + state.wmsBins.length + ' 个</div></div>' +
    '</div>' +
    '<div class="luka-tab-bar" role="tablist">' + TABS.map(function (t) {
      var act = state.wmsTab === t.id;
      return '<div class="luka-tab-item-wrap' + (act ? ' active' : '') + '"><button type="button" role="tab" class="luka-tab-btn' + (act ? ' active' : '') + '" id="wms-t-' + t.id + '">' + esc(t.label) + '</button></div>';
    }).join('') + '</div>' +

    (state.wmsTab === 'inventory'
      ? '<div class="luka-card"><div class="luka-card-head"><h2 class="luka-card-title">库存总账（在库 / 可抽 / 占用）· ' + esc(wh.code) + '</h2></div>' +
          '<div class="luka-table-wrap"><table class="luka-table">' +
          '<thead><tr><th>SKU 编码</th><th>卡牌名称</th><th>供给模式</th><th style="text-align:right">主仓未分配</th><th style="text-align:right">奖池已划拨</th><th style="text-align:right">实录证号数</th><th class="is-sticky-act">操作</th></tr></thead>' +
          '<tbody>' + DATA.skus.map(function (s) {
            return '<tr><td class="mono">' + esc(s.sku_code) + '</td>' +
              '<td><strong>' + esc(s.display_name) + '</strong></td>' +
              '<td><span class="l-badge ' + (s.supply_mode === 'PREORDER_QUOTA' ? 'amber' : 'green') + '">' + (s.supply_mode === 'PREORDER_QUOTA' ? '先挂配额' : '现货在库') + '</span></td>' +
              '<td class="num" style="text-align:right">' + s.stock_unalloc + '</td>' +
              '<td class="num" style="text-align:right;font-weight:700;color:#1e40af">' + s.stock_alloc + '</td>' +
              '<td class="num" style="text-align:right">' + (s.certs.length ? s.certs.length + ' 个' : '裸卡无证号') + '</td>' +
              '<td class="is-sticky-act"><div style="display:flex;gap:6px">' +
                '<button type="button" class="luka-btn sm primary" data-wms-tr="' + esc(s.id) + '">划拨/退回</button>' +
                (s.grade_entity ? '<button type="button" class="luka-btn sm" data-wms-lots="' + esc(s.id) + '">实物/证号明细</button>' : '') +
              '</div></td></tr>';
          }).join('') + '</tbody></table></div></div>'
      : '') +

    (state.wmsTab === 'intake'
      ? '<div style="display:flex;flex-direction:column;gap:16px">' +
        '<div class="luka-card">' +
          '<div class="luka-card-head"><div><h2 class="luka-card-title">入库与先挂配额建账 · ' + esc(wh.code) + '</h2></div>' +
            '<div class="luka-actions-row">' +
              (!inbound.editing
                ? '<span class="l-badge gray">只读保护态</span><button type="button" class="luka-btn primary sm" id="wms-in-start">+ 发起入库 / 配额登记</button>'
                : '<span class="l-badge amber">登记填报中（带红色 * 号为必填项）</span><button type="button" class="luka-btn sm" id="wms-in-regen">重新生成批次号</button>') +
            '</div></div>' +
          (!inbound.editing
            ? '<div class="luka-empty">为防止误操作重复入库，表单默认处于只读保护态。点击右上角「+ 发起入库 / 配额登记」即可录入新批次（防重幂等键由系统后台自动生成，无需手动填写）。</div>'
            : '<div>' +
              '<div class="luka-form-grid luka-form-grid-3">' +
                '<label><span class="luka-label-row"><span>入账模式</span><span class="luka-req">*</span></span>' +
                  '<select class="luka-select" id="wms-in-mode"><option value="SPOT"' + (inbound.mode === 'SPOT' ? ' selected' : '') + '>现货实物入库（SPOT）</option><option value="PREORDER_QUOTA"' + (inbound.mode === 'PREORDER_QUOTA' ? ' selected' : '') + '>先挂后采配额（PREORDER_QUOTA）</option></select></label>' +
                '<label><span class="luka-label-row"><span>商品 SKU</span><span class="luka-req">*</span></span>' +
                  '<button type="button" id="wms-in-pick" style="display:flex;align-items:center;gap:8px;width:100%;padding:3px 8px;border:1px solid ' + (inSku ? '#93c5fd' : '#e5e5e5') + ';border-radius:8px;background:' + (inSku ? '#eff6ff' : '#fff') + ';cursor:pointer;text-align:left;font-family:inherit">' +
                    (inSku
                      ? '<img src="' + esc(inSku.img) + '" alt="" class="luka-sku-picker-thumb" style="width:24px;height:32px;border:1px solid #e5e5e5">' +
                        '<span style="flex:1;min-width:0"><strong style="display:block;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(inSku.display_name) + '</strong>' +
                        '<span style="display:block;font-size:11px;color:#525252" class="luka-mono">' + esc(inSku.sku_code) + '</span></span>' +
                        '<span class="l-badge blue">更换</span>'
                      : '<span style="flex:1;color:#a3a3a3;font-size:12px">点击选择 SKU...</span><span class="l-badge blue">选择</span>') +
                  '</button></label>' +
                '<label><span class="luka-label-row"><span>入库件数（整件）</span><span class="luka-req">*</span></span>' +
                  '<input class="luka-input luka-mono" type="number" min="1" max="500" id="wms-in-qty" value="' + inbound.qty + '"></label>' +
                '<label><span class="luka-label-row"><span>入库批次单号</span><span class="luka-req">*</span></span>' +
                  '<input class="luka-input luka-mono" id="wms-in-ref" value="' + esc(inbound.ref) + '"></label>' +
                (inbound.mode === 'SPOT'
                  ? '<label><span class="luka-label-row"><span>目标启用库位</span><span class="luka-req">*</span></span>' +
                      '<select class="luka-select" id="wms-in-bin">' + state.wmsBins.map(function (b) { return '<option value="' + esc(b.id) + '"' + (b.id === inbound.binId ? ' selected' : '') + '>' + esc(b.bin_code + ' (' + b.zone_label + ') · 当前 ' + b.active_lot_count + ' 件') + '</option>'; }).join('') + '</select></label>' +
                    '<label><span class="luka-label-row"><span>同步划拨入可抽池件数</span></span>' +
                      '<input class="luka-input luka-mono" type="number" min="0" max="' + inbound.qty + '" id="wms-in-alloc" value="' + inbound.allocQty + '"></label>' +
                    '<label><span class="luka-label-row"><span>采购原币种</span><span class="luka-req">*</span></span>' +
                      '<select class="luka-select" id="wms-in-costcur">' + ['THB', 'JPY', 'USD'].map(function (c) { return '<option value="' + c + '"' + (c === inbound.costCur ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label>' +
                    '<label><span class="luka-label-row"><span>单件采购原币成本 (' + esc(inbound.costCur) + ')</span><span class="luka-req">*</span></span>' +
                      '<input class="luka-input luka-mono" id="wms-in-cost" placeholder="如 100.00" value="' + esc(inbound.unitCost) + '"></label>'
                  : '<label><span class="luka-label-row"><span>预算原币种</span><span class="luka-req">*</span></span>' +
                      '<select class="luka-select" id="wms-in-budgetcur">' + ['THB', 'JPY', 'USD'].map(function (c) { return '<option value="' + c + '"' + (c === inbound.budgetCur ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label>' +
                    '<label><span class="luka-label-row"><span>单件最高采购预算 (' + esc(inbound.budgetCur) + ')</span><span class="luka-req">*</span></span>' +
                      '<input class="luka-input luka-mono" id="wms-in-budget" placeholder="如 5000" value="' + esc(inbound.maxBudget) + '"></label>') +
              '</div>' +
              (inbound.mode === 'SPOT' && inSku && inSku.grade_entity
                ? '<div class="luka-field" style="margin-top:14px"><label><span class="luka-req">*</span>评级证书编号标签（输入后回车或点 + 添加，当前 ' + inbound.certs.length + ' / ' + inbound.qty + ' 张）</label>' +
                  '<div style="display:flex;gap:6px"><input class="luka-input mono" id="wms-cert-in" placeholder="输入 ' + esc(inSku.grade_entity) + ' 评级编号如 91847304..." value="' + esc(inbound.certDraft) + '"><button type="button" class="luka-btn sm primary" id="wms-cert-add">+ 添加编号</button></div>' +
                  '<div class="demo-chip-list">' + inbound.certs.map(function (c, i) { return '<span class="demo-chip mono">#' + esc(c) + ' <button type="button" data-wms-del-cert="' + i + '">×</button></span>'; }).join('') + '</div></div>'
                : '') +
              '<div class="luka-actions-row" style="margin-top:16px">' +
                '<button type="button" class="luka-btn primary" id="wms-in-submit">确认提交' + (inbound.mode === 'SPOT' ? '现货入库' : '先挂配额建账') + '</button>' +
                '<button type="button" class="luka-btn" id="wms-in-cancel">取消</button>' +
              '</div>' +
            '</div>') +
        '</div>' +
        (state.wmsLastReceipt
          ? '<div class="luka-card"><div class="luka-card-head"><h2 class="luka-card-title">最近一次入库回执 · ' + esc(state.wmsLastReceipt.ref) + ' <span class="l-badge green">已入账</span></h2></div>' +
            '<div class="luka-readonly-grid">' +
              '<div class="luka-readonly-cell"><div class="luka-readonly-cell-label">批次号</div><div class="luka-readonly-cell-val luka-mono">' + esc(state.wmsLastReceipt.ref) + '</div></div>' +
              '<div class="luka-readonly-cell"><div class="luka-readonly-cell-label">入库数量</div><div class="luka-readonly-cell-val">' + state.wmsLastReceipt.qty + ' 件</div></div>' +
              '<div class="luka-readonly-cell"><div class="luka-readonly-cell-label">最新在库 / 未划拨 / 可抽</div><div class="luka-readonly-cell-val">' + state.wmsLastReceipt.onHand + ' / ' + state.wmsLastReceipt.unalloc + ' / ' + state.wmsLastReceipt.pool + ' 件</div></div>' +
            '</div></div>'
          : '') +
        '</div>'
      : '') +

    (state.wmsTab === 'bins'
      ? '<div style="display:flex;flex-direction:column;gap:16px">' +
        '<div class="luka-card"><div class="luka-card-head"><h2 class="luka-card-title">已配置实体主仓（' + DATA.warehouses.length + '）</h2></div>' +
          '<div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>仓库编码</th><th>仓库名称</th><th style="text-align:right">启用库位数</th><th>状态</th></tr></thead><tbody>' +
            DATA.warehouses.map(function (w) {
              return '<tr><td class="luka-mono"><strong>' + esc(w.code) + '</strong></td><td>' + esc(w.name) + '</td>' +
                '<td class="luka-num-nowrap" style="text-align:right">' + (w.id === 'wh-th-main' ? state.wmsBins.length : 0) + '</td>' +
                '<td><span class="l-badge green">启用中</span></td></tr>';
            }).join('') +
          '</tbody></table></div></div>' +
        '<div class="luka-card"><div class="luka-card-head"><h2 class="luka-card-title">货架库位台账 · ' + esc(wh.code) + '</h2></div>' +
          '<div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>库位编码</th><th>区域</th><th style="text-align:right">当前在库件数</th><th>状态</th></tr></thead><tbody>' +
            state.wmsBins.map(function (b) {
              return '<tr><td class="luka-mono"><strong>' + esc(b.bin_code) + '</strong></td><td>' + esc(b.zone_label) + '</td>' +
                '<td class="luka-num-nowrap" style="text-align:right">' + b.active_lot_count + ' 件</td>' +
                '<td><span class="l-badge green">启用</span></td></tr>';
            }).join('') +
          '</tbody></table></div></div>' +
        '</div>'
      : '') +

    (state.wmsTab === 'cert'
      ? '<div class="luka-card"><div class="luka-card-head"><h2 class="luka-card-title">评级证号反查（仓管受限 · 玩家端不可见）</h2></div>' +
          '<div class="luka-form-grid luka-form-grid-3">' +
            '<label><span class="luka-label-row"><span>评级机构</span></span><select class="luka-select" id="wms-cert-entity"><option>PSA</option><option>BGS</option><option>CGC</option></select></label>' +
            '<label><span class="luka-label-row"><span>证书编号</span></span><input class="luka-input luka-mono" id="wms-cert-no" placeholder="输入完整证号..." value="' + esc(state.wmsCertLookup.cert) + '"></label>' +
            '<label><span class="luka-label-row"><span>&nbsp;</span></span><button type="button" class="luka-btn primary" id="wms-cert-go">反查存放库位</button></label>' +
          '</div>' +
          (state.wmsCertLookup.result
            ? (state.wmsCertLookup.result.ok
              ? '<div style="margin-top:14px;padding:10px 12px;border-radius:8px;background:#FAFAFA;border:1px solid #E5E5E5;font-size:0.85rem"><strong>反查结果：</strong>' + esc(state.wmsCertLookup.result.text) + '</div>'
              : '<div class="luka-toast is-err" style="margin-top:14px;position:static">' + esc(state.wmsCertLookup.result.text) + '</div>')
            : '') +
        '</div>'
      : '') +

    (lotsSku ? '<div class="luka-dialog-backdrop" id="lots-backdrop"><div class="luka-dialog" style="max-width:680px;width:96%">' +
      '<div class="luka-modal-head"><h3>实物/证号明细 · ' + esc(lotsSku.display_name) + '</h3><button type="button" class="luka-icon-btn" id="lots-close">✕</button></div>' +
      '<div class="luka-modal-body">' +
        '<input class="luka-input" id="lots-q" placeholder="搜索评级证书编号..." value="' + esc(state.wmsLotsSearch) + '" style="margin-bottom:10px">' +
        '<div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>评级证书编号</th><th>评级</th><th>所属库位</th><th>状态</th></tr></thead><tbody>' +
          lotsSku.certs.filter(function (c) { return !state.wmsLotsSearch || c.indexOf(state.wmsLotsSearch.trim()) >= 0; }).map(function (c, i) {
            return '<tr><td class="mono"><strong>#' + esc(c) + '</strong></td><td><span class="l-badge blue">' + esc(lotsSku.grade_entity + ' ' + lotsSku.grade_score) + '</span></td><td>' + (i < lotsSku.stock_unalloc ? 'BIN-A01 未分配' : 'POOL-B01 奖池在售') + '</td><td><span class="l-badge green">在库完好</span></td></tr>';
          }).join('') +
        '</tbody></table></div></div>' +
      '<div class="luka-modal-foot"><button type="button" class="luka-btn primary" id="lots-ok">关闭</button></div>' +
    '</div></div>' : '') +
    (trSku ? '<div class="luka-dialog-backdrop" id="tr-backdrop"><div class="luka-dialog" style="max-width:480px;width:96%">' +
      '<div class="luka-modal-head"><h3>库存划拨 / 退回 · ' + esc(trSku.display_name) + '</h3><button type="button" class="luka-icon-btn" id="tr-close">✕</button></div>' +
      '<div class="luka-modal-body">' +
        "<div style=\"margin-bottom:12px;padding:10px 12px;border-radius:8px;background:#FAFAFA;border:1px solid #E5E5E5;display:flex;justify-content:space-between\"><span>主仓未分配：<strong>" + trSku.stock_unalloc + '</strong></span><span>奖池已划拨：<strong style="color:#1e40af">' + trSku.stock_alloc + '</strong></span></div>' +
        '<div class="luka-form-grid luka-form-grid-2">' +
          '<div class="luka-field"><label><span class="luka-req">*</span>操作方向</label><select class="luka-select" id="tr-dir"><option value="ALLOCATE"' + (state.wmsTransferDir === 'ALLOCATE' ? ' selected' : '') + '>划拨至奖池 (+奖池)</option><option value="REVERSE"' + (state.wmsTransferDir === 'REVERSE' ? ' selected' : '') + '>退回主仓 (-奖池)</option></select></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>数量</label><input type="number" min="1" class="luka-input num" id="tr-qty" value="' + state.wmsTransferQty + '"></div>' +
        '</div></div>' +
      '<div class="luka-modal-foot"><button type="button" class="luka-btn" id="tr-cancel">取消</button><button type="button" class="luka-btn primary" id="tr-submit">确认执行</button></div>' +
    '</div></div>' : '') +

    renderSingleSkuPickerModal();
  }

  function renderGenericAlignedPage(viewId) {
    var nav = findNav(viewId);
    var site = DATA.sites.find(function (s) { return s.site_code === state.activeSite; }) || DATA.sites[0];
    if (viewId === 'sites') {
      var ed = state.editingFlags.sites;
      return '<div class="luka-page-head"><div><h1>多国站点配置 (S1.1)</h1><p>所有表单默认只读展示，点击「编辑配置」后方可修改，防止误触。</p></div>' +
        '<button type="button" class="luka-btn ' + (ed ? 'primary' : '') + '" data-toggle-edit="sites">' + (ed ? '保存站点配置' : '编辑配置') + '</button></div>' +
        '<div class="luka-card"><div class="luka-form-grid luka-form-grid-3">' +
          '<div class="luka-field"><label><span class="luka-req">*</span>站点代码</label><input class="luka-input mono" value="' + esc(site.site_code) + '" readonly></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>结算币种</label><input class="luka-input" value="' + esc(site.currency) + '" readonly></div>' +
          '<div class="luka-field"><label><span class="luka-req">*</span>首充解锁门槛 (' + esc(site.currency) + ')</label><input class="luka-input num" value="' + site.first_topup_min + '"' + (ed ? '' : ' disabled') + '></div>' +
          '<div class="luka-field"><label>回充回购比例 (%)</label><input class="luka-input num" value="' + (site.buyback_bps / 100).toFixed(2) + '"' + (ed ? '' : ' disabled') + '></div>' +
          '<div class="luka-field"><label>现金折现比例 (%)</label><input class="luka-input num" value="' + (site.cashout_bps / 100).toFixed(2) + '"' + (ed ? '' : ' disabled') + '></div>' +
          '<div class="luka-field"><label>运营时区</label><input class="luka-input mono" value="' + esc(site.iana_timezone) + '"' + (ed ? '' : ' disabled') + '></div>' +
        '</div></div>';
    }
    if (viewId === 'policies') {
      var edP = state.editingFlags.policies;
      return '<div class="luka-page-head"><div><h1>业务策略版本 (S1.1)</h1><p>可视化表单配置（告别手写 JSON），带「?」气泡字段解释；新版本需审核通过并到达生效时间后自动接管。</p></div>' +
        '<button type="button" class="luka-btn ' + (edP ? 'primary' : '') + '" data-toggle-edit="policies">' + (edP ? '提交审核版本' : '编辑策略') + '</button></div>' +
        '<div class="luka-card"><div class="luka-form-grid luka-form-grid-3">' +
          '<div class="luka-field"><label>平台回充折扣率 (%) ' + helpTip('玩家在藏品库选择「卖回余额」时，按卡面核准 FMV 折算回游戏余额的比例，默认 90%。') + '</label><input class="luka-input num" value="90.00"' + (edP ? '' : ' disabled') + '></div>' +
          '<div class="luka-field"><label>现金折现折扣率 (%) ' + helpTip('玩家选择「折现提现到银行卡/USDT」时，按 FMV 折算的毛金额比例，默认 85%。') + '</label><input class="luka-input num" value="85.00"' + (edP ? '' : ' disabled') + '></div>' +
          '<div class="luka-field"><label>最小净毛利红线 (%) ' + helpTip('Pack Studio 发布任何卡包时强制校验的最低净毛利率，低于 5.50% 系统硬拦截。') + '</label><input class="luka-input num" value="5.50"' + (edP ? '' : ' disabled') + '></div>' +
        '</div></div>';
    }
    if (viewId === 'fx-rates' || viewId === 'treasury') {
      return '<div class="luka-page-head"><div><h1>' + esc(nav.item.label[state.locale]) + ' (' + esc(nav.item.sliceTag) + ')</h1><p>正常金额输入（自动换算最小货币单位），透明呈现法币与 USDT 双轨储备与 110% 偿付率。</p></div></div>' +
        '<div class="luka-kpi-grid">' +
          '<div class="luka-kpi"><div class="luka-kpi-label">法币储备池 (THB)</div><div class="luka-kpi-val num">฿1,250,000.00</div></div>' +
          '<div class="luka-kpi"><div class="luka-kpi-label">USDT 储备池 (折合 THB)</div><div class="luka-kpi-val num">฿866,250.00</div></div>' +
          '<div class="luka-kpi"><div class="luka-kpi-label">当前玩家总负债</div><div class="luka-kpi-val num">฿428,900.00</div></div>' +
          '<div class="luka-kpi"><div class="luka-kpi-label">全平台综合偿付率</div><div class="luka-kpi-val num" style="color:#166534">493.4% ✓</div></div>' +
        '</div>' +
        '<div class="luka-card"><h2 class="luka-card-title">当前生效双边汇率 (USD / THB)</h2>' +
          '<div class="luka-form-grid luka-form-grid-3">' +
            '<div class="luka-field"><label>买入汇率（玩家充 USDT 换 THB） ' + helpTip('玩家用 USDT 充值换取站点 THB 余额时采用，略低于市场中价以覆盖兑换与波动成本。') + '</label><input class="luka-input num" value="34.20" disabled></div>' +
            '<div class="luka-field"><label>卖出汇率（玩家提现 THB 换 USDT） ' + helpTip('玩家将 THB 折现提走 USDT 时采用，略高于买入价以防止无风险套利。') + '</label><input class="luka-input num" value="34.65" disabled></div>' +
            '<div class="luka-field"><label>双签状态</label><input class="luka-input" value="已生效 · 2/2 异员双签通过 (FX-20261225-01)" readonly></div>' +
          '</div></div>';
    }
    if (viewId === 'cashout-review') {
      return '<div class="luka-page-head"><div><h1>折现审批与风控抽屉 (S4.2)</h1><p>支持 1/1 单签与大额 2/2 异员双签，详情采用居中弹窗，操作列固定右侧。</p></div></div>' +
        '<div class="luka-card"><div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>折现单号</th><th>玩家 UID</th><th>卡牌明细</th><th style="text-align:right">实付金额</th><th>通道</th><th>审批路由</th><th>状态</th><th class="is-sticky-act">操作</th></tr></thead><tbody>' +
          DATA.cashouts.map(function (c) {
            return '<tr><td class="mono"><strong>' + esc(c.id) + '</strong></td><td class="mono">' + esc(c.uid) + '</td><td>' + esc(c.cards) + '</td><td class="num" style="text-align:right;font-weight:700">' + fmtMoney(c.net, 'THB') + '</td><td>' + esc(c.rail) + '</td><td><span class="l-badge ' + (c.risk === 'HIGH' ? 'red' : 'amber') + '">' + esc(c.routing) + '</span></td><td><span class="l-badge ' + (c.status === 'APPROVED' ? 'green' : (c.status === 'ON_HOLD' ? 'red' : 'amber')) + '">' + esc(c.status) + '</span></td>' +
              '<td class="is-sticky-act"><button type="button" class="luka-btn sm primary" data-co-approve="' + esc(c.id) + '"' + (c.status === 'APPROVED' ? ' disabled' : '') + '>' + (c.status === 'APPROVED' ? '已批准' : '审核批准') + '</button></td></tr>';
          }).join('') +
        '</tbody></table></div></div>';
    }
    if (viewId === 'shipping-zones') {
      var edS = state.editingFlags.shipping;
      return '<div class="luka-page-head"><div><h1>邮编运区与运费 (S5.1)</h1><p>扁平按箱计费（每箱 15 槽位），动态表格编辑邮编区间与运费，默认只读点击编辑生效。</p></div>' +
        '<button type="button" class="luka-btn ' + (edS ? 'primary' : '') + '" data-toggle-edit="shipping">' + (edS ? '保存运区规则' : '编辑运区') + '</button></div>' +
        '<div class="luka-card"><div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>运区名称</th><th>邮编覆盖范围</th><th style="text-align:right">每箱运费 (฿)</th><th style="text-align:right">原封盒运费 (฿)</th><th style="text-align:right">保价费率 (%)</th><th style="text-align:right">最低保价 (฿)</th><th>预计时效</th></tr></thead><tbody>' +
          DATA.shippingZones.map(function (z) {
            return '<tr><td><strong>' + esc(z.name) + '</strong></td><td class="mono">' + esc(z.zipRanges) + '</td>' +
              '<td class="num" style="text-align:right"><input class="luka-input num" style="width:84px;text-align:right" value="' + z.boxFee + '"' + (edS ? '' : ' disabled') + '></td>' +
              '<td class="num" style="text-align:right"><input class="luka-input num" style="width:84px;text-align:right" value="' + z.sealedFee + '"' + (edS ? '' : ' disabled') + '></td>' +
              '<td class="num" style="text-align:right"><input class="luka-input num" style="width:74px;text-align:right" value="' + z.insRate + '"' + (edS ? '' : ' disabled') + '></td>' +
              '<td class="num" style="text-align:right"><input class="luka-input num" style="width:74px;text-align:right" value="' + z.insMin + '"' + (edS ? '' : ' disabled') + '></td>' +
              '<td>' + esc(z.eta) + '</td></tr>';
          }).join('') +
        '</tbody></table></div></div>';
    }
    if (viewId === 'ops-otp') return '<div id="otp-center"></div>';
    if (viewId === 'ops-notifications') {
      return '<div class="luka-page-head"><div><h1>通知与告警中心 (S8.4)</h1><p>统一汇聚价格熔断、大额双签、库存不足与履约 SLA 告警，支持一键已读与深链直达处理。</p></div>' +
        '<button type="button" class="luka-btn primary" id="ntf-read-all">全部标记已读</button></div>' +
        '<div class="luka-card"><div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>级别</th><th>通知内容</th><th>时间</th><th>状态</th><th class="is-sticky-act">快捷处理</th></tr></thead><tbody>' +
          DATA.notifications.map(function (n) {
            return '<tr><td><span class="l-badge ' + (n.severity === 'CRITICAL' ? 'red' : (n.severity === 'HIGH' ? 'orange' : 'amber')) + '">' + esc(n.severity) + '</span></td>' +
              '<td><strong>' + esc(n.title) + '</strong></td><td>' + esc(n.createdAt) + '</td>' +
              '<td><span class="l-badge ' + (n.read ? 'gray' : 'blue') + '">' + (n.read ? '已读' : '未读') + '</span></td>' +
              '<td class="is-sticky-act"><button type="button" class="luka-btn sm primary" data-ntf-jump="' + esc(n.targetView) + '" data-ntf-id="' + esc(n.id) + '">直达处理 →</button></td></tr>';
          }).join('') +
        '</tbody></table></div></div>';
    }
    // Rich summary card for remaining live modules (all styled identically to production)
    return '<div class="luka-page-head"><div><h1>' + esc(nav.item.label[state.locale]) + ' (' + esc(nav.item.sliceTag) + ')</h1><p>与生产代码 <code>luckplay-admin</code> 样式与菜单结构 100% 对齐的独立静态原型视图。</p></div>' +
      '<span class="l-badge green">已对齐生产样式 · Zone 5</span></div>' +
      '<div class="luka-kpi-grid">' +
        '<div class="luka-kpi"><div class="luka-kpi-label">当前站点</div><div class="luka-kpi-val">' + esc(state.activeSite) + ' · ' + esc(site.currency) + '</div></div>' +
        '<div class="luka-kpi"><div class="luka-kpi-label">运行状态</div><div class="luka-kpi-val" style="color:#166534">健康运行</div></div>' +
        '<div class="luka-kpi"><div class="luka-kpi-label">今日处理笔数</div><div class="luka-kpi-val num">128</div></div>' +
        '<div class="luka-kpi"><div class="luka-kpi-label">待办告警</div><div class="luka-kpi-val num">' + DATA.notifications.filter(function (x) { return !x.read; }).length + '</div></div>' +
      '</div>' +
      '<div class="luka-card"><h2 class="luka-card-title">' + esc(nav.item.label[state.locale]) + ' · 快捷导航</h2>' +
        '<p style="color:#525252;margin-bottom:12px">本模块与生产环境样式、权限点、字段约束保持完全一致；可点击下方按钮快速前往本轮重点审查的核心配置页：</p>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button type="button" class="luka-btn primary" data-nav="pack-studio">前往 Pack Studio（单卡概率微调审查）</button>' +
          '<button type="button" class="luka-btn" data-nav="tcg-catalog">前往商品库与核价</button>' +
          '<button type="button" class="luka-btn" data-nav="tcg-stock">前往主仓与库位 WMS</button>' +
          '<button type="button" class="luka-btn" data-nav="cashout-review">前往折现双签审批</button>' +
        '</div></div>';
  }

  function renderMainContent() {
    if (state.activeView === 'pack-studio') return renderPackStudio();
    if (state.activeView === 'tcg-catalog') return renderCatalog();
    if (state.activeView === 'tcg-stock') return renderWarehouse();
    if (state.activeView === 'growth-c2c') {
      var cfg = window.inviteDemo.read();
      return '<section class="luka-card" style="padding:22px"><h2>好友邀请返佣</h2><p>原型演示 · 与同源玩家页面共享设置。首充门槛沿用站点策略。</p>' +
        '<form id="invite-demo" style="display:grid;gap:14px;max-width:460px">' +
        '<label><input name="enabled" type="checkbox" '+(cfg.enabled?'checked':'')+'> 开放好友邀请</label>' +
        '<label><input name="bonus" type="checkbox" '+(cfg.bonus?'checked':'')+'> 受邀人首充加赠</label>' +
        [['rebate','邀请人返佣 %'],['rate','受邀人加赠 %'],['cap','加赠上限 ฿'],['min','模拟站点首充门槛 ฿']].map(function(row){
          return '<label>'+row[1]+'<input type="number" class="luka-input" required min="0.01" step="0.01" '+(row[0]==='rate'?'max="100"':row[0]==='rebate'?'max="20"':'')+' name="'+row[0]+'" value="'+Number(cfg[row[0]])+'"></label>';
        }).join('')+'<small>首充达标后与其他充值优惠择优，不叠加。关闭后停止展示和发放。</small><button class="luka-btn primary">保存演示设置</button></form></section>';
    }
    if (state.activeView === 'ops-jobs') return '<section class="luka-card" style="padding:22px"><h2>后台任务调度</h2><h3>统一到期扫描器 · 运行中</h3><p>充值关单 · 运费查证 · 藏品发货期限 · 通用双签审批到期</p><p>待执行 12　已逾期 0　重试 0　死信 0</p><p>每 ' + (state.expirySeconds || 1) + ' 秒扫描 · 仅调整扫描频率，不改变业务有效期</p><button class="luka-btn" id="expiry-edit">调整频率</button><dialog id="expiry-dialog"><form method="dialog"><h3>调整扫描频率</h3><label>扫描间隔（秒） <input type="number" min="1" max="5" required id="expiry-seconds" value="' + (state.expirySeconds || 1) + '"></label><p>允许 1～5 秒，对所有站点生效</p><button formnovalidate value="cancel">取消</button><button value="save">确认保存</button></form></dialog></section>';
    if (state.activeView === 'sys-rbac') return renderSysRbac();
    return renderGenericAlignedPage(state.activeView);
  }

  // ===== S10.1 RBAC Management: Operators / Roles / Menus & Site Scope =====
  var WEAK_PWD_LIST = ['password123!', 'password@123', 'p@ssword123', 'p@ssw0rd123', 'admin@123456', 'admin123456!', 'admin@12345', 'qwerty12345!', 'qwerty@12345', 'qwerty123!', 'luckplay@2026', 'luckplay123!', 'luckplay@123', '1234567890a!', 'abc1234567!', 'welcome123!', 'test@123456'];
  function evalPasswordPolicy(pwd, username) {
    var s = String(pwd || '');
    var lower = s.toLowerCase();
    var u = String(username || '').trim().toLowerCase();
    function seqRun(str, minRun) {
      if (str.length < minRun) return false;
      var asc = 1, desc = 1;
      for (var i = 1; i < str.length; i++) {
        var prev = str.charCodeAt(i - 1), curr = str.charCodeAt(i);
        var sameClass = (prev >= 48 && prev <= 57 && curr >= 48 && curr <= 57) || (prev >= 97 && prev <= 122 && curr >= 97 && curr <= 122);
        if (sameClass && curr === prev + 1) { asc += 1; desc = 1; }
        else if (sameClass && prev === curr + 1) { desc += 1; asc = 1; }
        else { asc = 1; desc = 1; }
        if (asc >= minRun || desc >= minRun) return true;
      }
      return false;
    }
    var rules = [
      { key: 'len', ok: s.length >= 10 && s.length <= 64 && !/\s/.test(s), label: '长度 10~64 位（无空格）' },
      { key: 'upper', ok: /[A-Z]/.test(s), label: '含大写字母 (A-Z)' },
      { key: 'lower', ok: /[a-z]/.test(s), label: '含小写字母 (a-z)' },
      { key: 'digit', ok: /[0-9]/.test(s), label: '含数字 (0-9)' },
      { key: 'sym', ok: /[^A-Za-z0-9\s]/.test(s), label: '含常规符号 (!@#$...)' },
      { key: 'weak', ok: s.length > 0 && WEAK_PWD_LIST.indexOf(lower) < 0 && !seqRun(lower, 5) && !/(qwerty|asdfgh|zxcvbn)/i.test(lower), label: '非弱密码/连续序列' },
      { key: 'user', ok: s.length > 0 && (u.length < 3 || lower.indexOf(u) < 0), label: '不包含账号用户名' },
    ];
    return { valid: rules.every(function (r) { return r.ok; }), rules: rules };
  }
  function renderPwdRulesHtml(pwd, username) {
    var res = evalPasswordPolicy(pwd, username);
    return res.rules.map(function (r) {
      var cls = !pwd ? '' : (r.ok ? ' is-ok' : ' is-err');
      var icon = !pwd ? '○' : (r.ok ? '✓' : '✕');
      return '<span class="demo-pwd-rule' + cls + '">' + icon + ' ' + esc(r.label) + '</span>';
    }).join('');
  }
  function genStrongPassword() {
    var uppers = 'ABCDEFGHJKLMNPQRSTUVWXYZ', lowers = 'abcdefghijkmnopqrstuvwxyz', digits = '23456789', syms = '!@#$%^&*_-+=';
    var pick = function (p) { return p[Math.floor(Math.random() * p.length)]; };
    var all = uppers + lowers + digits + syms;
    var arr = [pick(uppers), pick(lowers), pick(digits), pick(syms)];
    for (var i = 0; i < 10; i++) arr.push(pick(all));
    for (var j = arr.length - 1; j > 0; j--) {
      var k = Math.floor(Math.random() * (j + 1));
      var tmp = arr[j]; arr[j] = arr[k]; arr[k] = tmp;
    }
    return arr.join('');
  }
  function countActiveSuperAdmins() {
    return DATA.operators.filter(function (o) { return o.is_super_admin && o.status === 'ACTIVE'; }).length;
  }
  function renderSysRbac() {
    var activeCount = DATA.operators.filter(function (o) { return o.status === 'ACTIVE'; }).length;
    var disabledCount = DATA.operators.filter(function (o) { return o.status !== 'ACTIVE'; }).length;
    var superCount = countActiveSuperAdmins();
    var q = state.rbacSearch.trim().toLowerCase();
    var filteredOps = DATA.operators.filter(function (o) {
      if (state.rbacStatusFilter !== 'ALL' && o.status !== state.rbacStatusFilter) return false;
      if (!q) return true;
      return o.username.toLowerCase().indexOf(q) >= 0 || o.display_name.toLowerCase().indexOf(q) >= 0 || o.role_codes.join(',').toLowerCase().indexOf(q) >= 0;
    });
    var mq = state.rbacMenuSearch.trim().toLowerCase();
    var filteredMenus = DATA.sysMenus.filter(function (m) {
      if (state.rbacMenuTypeFilter !== 'ALL' && m.menu_type !== state.rbacMenuTypeFilter) return false;
      if (!mq) return true;
      return m.menu_code.toLowerCase().indexOf(mq) >= 0 || m.perm_code.toLowerCase().indexOf(mq) >= 0 || m.title_zh.toLowerCase().indexOf(mq) >= 0 || m.title_en.toLowerCase().indexOf(mq) >= 0;
    });

    var bodyHtml = '';
    if (state.rbacTab === 'operators') {
      bodyHtml =
        '<div class="luka-kpi-grid">' +
          '<div class="luka-kpi-card"><span class="luka-kpi-label">管理员总数</span><strong class="luka-kpi-val num">' + DATA.operators.length + '</strong><span class="luka-kpi-sub">含已离职/停用记录</span></div>' +
          '<div class="luka-kpi-card"><span class="luka-kpi-label">正常启用中</span><strong class="luka-kpi-val num" style="color:#166534">' + activeCount + '</strong><span class="luka-kpi-sub">会话 3h 空闲 / 12h 绝对上限</span></div>' +
          '<div class="luka-kpi-card"><span class="luka-kpi-label">已停用 / 离职</span><strong class="luka-kpi-val num" style="color:#b91c1c">' + disabledCount + '</strong><span class="luka-kpi-sub">停用即刻吊销全部会话</span></div>' +
          '<div class="luka-kpi-card"><span class="luka-kpi-label">活跃超级管理员</span><strong class="luka-kpi-val num" style="color:#1d4ed8">' + superCount + '</strong><span class="luka-kpi-sub">防误停最后一个超管</span></div>' +
        '</div>' +
        '<div class="luka-card">' +
          '<div class="luka-alert info" style="margin-bottom:12px"><strong>多国家权限模型说明：</strong>当前采用「<strong>统一超管管全站 + 普通管理员按站点白名单隔离</strong>」。勾选 <code>超级管理员</code> 将放行所有国家与全局配置；若要设立<strong>泰国站长（仅限 TH）</strong>，请保持普通账号并授予对应角色与授权站点 <code>["TH"]</code>。</div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
              '<input type="text" class="luka-input" id="rbac-op-search" placeholder="搜索账号、姓名或角色..." value="' + esc(state.rbacSearch) + '" style="width:240px">' +
              '<select class="luka-select" id="rbac-op-status" style="width:140px">' +
                '<option value="ALL"' + (state.rbacStatusFilter === 'ALL' ? ' selected' : '') + '>全部状态</option>' +
                '<option value="ACTIVE"' + (state.rbacStatusFilter === 'ACTIVE' ? ' selected' : '') + '>正常启用</option>' +
                '<option value="DISABLED"' + (state.rbacStatusFilter === 'DISABLED' ? ' selected' : '') + '>已停用/离职</option>' +
              '</select>' +
            '</div>' +
            '<button type="button" class="luka-btn primary" id="rbac-op-create">+ 新建管理员</button>' +
          '</div>' +
          '<div class="luka-table-wrap"><table class="luka-table">' +
            '<thead><tr><th>ID / 账号</th><th>展示名称</th><th>账号级别</th><th>绑定角色</th><th>授权站点范围</th><th>状态</th><th>最近登录</th><th class="is-sticky-act">操作</th></tr></thead>' +
            '<tbody>' + (filteredOps.length ? filteredOps.map(function (o) {
              var siteHtml = o.is_super_admin
                ? '<span class="l-badge blue">全站放行 (*)</span>'
                : (o.allowed_sites.length ? o.allowed_sites.map(function (sc) { return '<span class="l-badge gray">' + esc(sc) + '</span>'; }).join(' ') : '<span class="l-badge red">未授权站点</span>');
              var roleHtml = o.role_codes.length ? o.role_codes.map(function (rc) { return '<span class="l-badge blue">' + esc(rc) + '</span>'; }).join(' ') : '<span class="l-badge gray">无角色</span>';
              return '<tr class="' + (o.status !== 'ACTIVE' ? 'is-row-disabled' : '') + '">' +
                '<td class="mono"><strong>' + esc(o.username) + '</strong><br><small style="color:#737373">op:' + esc(o.id) + '</small></td>' +
                '<td><strong>' + esc(o.display_name) + '</strong>' + (o.is_self ? ' <span class="l-badge amber">当前登录</span>' : '') + '</td>' +
                '<td>' + (o.is_super_admin ? '<span class="l-badge orange">SUPER_ADMIN</span>' : '<span class="l-badge gray">普通管理员</span>') + '</td>' +
                '<td>' + roleHtml + '</td>' +
                '<td>' + siteHtml + '</td>' +
                '<td>' + (o.status === 'ACTIVE' ? '<span class="l-badge green">启用中</span>' : '<span class="l-badge red">已停用</span>') + '</td>' +
                '<td class="mono" style="color:#525252;white-space:nowrap">' + esc(o.last_login_at || '从未登录') + '</td>' +
                '<td class="is-sticky-act"><div style="display:flex;gap:6px;flex-wrap:nowrap">' +
                  '<button type="button" class="luka-btn sm" data-rbac-op-edit="' + esc(o.id) + '">编辑角色/站点</button>' +
                  '<button type="button" class="luka-btn sm" data-rbac-op-reset="' + esc(o.id) + '">重置密码</button>' +
                  (o.status === 'ACTIVE'
                    ? '<button type="button" class="luka-btn sm danger-ghost" data-rbac-op-toggle="' + esc(o.id) + '"' + (o.is_self ? ' disabled title="禁止停用当前登录账号"' : '') + '>停用</button>'
                    : '<button type="button" class="luka-btn sm primary" data-rbac-op-toggle="' + esc(o.id) + '">启用</button>') +
                '</div></td></tr>';
            }).join('') : '<tr><td colspan="8" style="text-align:center;color:#737373;padding:24px">无匹配的管理员账号</td></tr>') + '</tbody>' +
          '</table></div>' +
        '</div>';
    } else if (state.rbacTab === 'roles') {
      bodyHtml =
        '<div class="luka-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">' +
            '<span style="font-size:13px;color:#525252">修改角色绑定的菜单与权限点后，在线账号将在下次请求时<strong>实时生效</strong>（无需重登）。</span>' +
            '<button type="button" class="luka-btn primary" id="rbac-role-create">+ 新建角色</button>' +
          '</div>' +
          '<div class="luka-table-wrap"><table class="luka-table">' +
            '<thead><tr><th>角色编码</th><th>角色名称</th><th>职责说明</th><th style="text-align:right">绑定人数</th><th style="text-align:right">已授权节点</th><th>状态</th><th class="is-sticky-act">操作</th></tr></thead>' +
            '<tbody>' + DATA.roles.map(function (r) {
              var opCnt = DATA.operators.filter(function (o) { return o.role_codes.indexOf(r.role_code) >= 0; }).length;
              return '<tr>' +
                '<td class="mono"><strong>' + esc(r.role_code) + '</strong>' + (r.builtin ? ' <span class="l-badge orange">内置</span>' : '') + '</td>' +
                '<td><strong>' + esc(r.role_name) + '</strong></td>' +
                '<td style="color:#525252">' + esc(r.description) + '</td>' +
                '<td class="num" style="text-align:right">' + opCnt + '</td>' +
                '<td class="num" style="text-align:right"><strong>' + r.menu_ids.length + '</strong> / ' + DATA.sysMenus.length + '</td>' +
                '<td>' + (r.is_enabled ? '<span class="l-badge green">已启用</span>' : '<span class="l-badge gray">已停用</span>') + '</td>' +
                '<td class="is-sticky-act"><div style="display:flex;gap:6px;flex-wrap:nowrap">' +
                  '<button type="button" class="luka-btn sm primary" data-rbac-role-perm="' + esc(r.id) + '">' + (r.builtin ? '查看权限' : '分配菜单/权限') + '</button>' +
                  '<button type="button" class="luka-btn sm" data-rbac-role-edit="' + esc(r.id) + '"' + (r.builtin ? ' disabled' : '') + '>编辑</button>' +
                  (!r.builtin ? '<button type="button" class="luka-btn sm danger-ghost" data-rbac-role-toggle="' + esc(r.id) + '">' + (r.is_enabled ? '停用' : '启用') + '</button>' : '') +
                '</div></td></tr>';
            }).join('') + '</tbody>' +
          '</table></div>' +
        '</div>';
    } else {
      bodyHtml =
        '<div class="luka-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              '<input type="text" class="luka-input" id="rbac-menu-search" placeholder="搜索编码、权限码或标题..." value="' + esc(state.rbacMenuSearch) + '" style="width:240px">' +
              '<select class="luka-select" id="rbac-menu-type" style="width:140px">' +
                '<option value="ALL"' + (state.rbacMenuTypeFilter === 'ALL' ? ' selected' : '') + '>全部节点类型</option>' +
                '<option value="DIR"' + (state.rbacMenuTypeFilter === 'DIR' ? ' selected' : '') + '>DIR 目录</option>' +
                '<option value="MENU"' + (state.rbacMenuTypeFilter === 'MENU' ? ' selected' : '') + '>MENU 页面</option>' +
                '<option value="ACTION"' + (state.rbacMenuTypeFilter === 'ACTION' ? ' selected' : '') + '>ACTION 权限点</option>' +
              '</select>' +
            '</div>' +
            '<span class="l-badge gray">共 ' + filteredMenus.length + ' 条（受保护节点禁停用防锁死）</span>' +
          '</div>' +
          '<div class="luka-table-wrap"><table class="luka-table">' +
            '<thead><tr><th>菜单/节点名称</th><th>类型</th><th>编码 (menu_code)</th><th>权限码 (perm_code)</th><th>前端路由</th><th style="text-align:right">排序</th><th>状态</th><th class="is-sticky-act">控制</th></tr></thead>' +
            '<tbody>' + filteredMenus.map(function (m) {
              var indent = m.menu_type === 'DIR' ? 0 : (m.menu_type === 'MENU' ? 18 : 36);
              var prefix = m.menu_type === 'DIR' ? '▾ ' : (m.menu_type === 'MENU' ? '├ ' : '└ ');
              var badgeCls = m.menu_type === 'DIR' ? 'blue' : (m.menu_type === 'MENU' ? 'green' : 'amber');
              return '<tr>' +
                '<td><div style="padding-left:' + indent + 'px"><strong>' + prefix + esc(m.title_zh) + '</strong> <small style="color:#737373">' + esc(m.title_en) + '</small>' + (m.protected ? ' <span class="l-badge orange">受保护</span>' : '') + '</div></td>' +
                '<td><span class="l-badge ' + badgeCls + '">' + esc(m.menu_type) + '</span></td>' +
                '<td class="mono">' + esc(m.menu_code) + '</td>' +
                '<td class="mono" style="color:#1e40af">' + esc(m.perm_code) + '</td>' +
                '<td class="mono" style="color:#525252">' + esc(m.route_path || '—') + '</td>' +
                '<td class="num" style="text-align:right">' + m.sort_order + '</td>' +
                '<td>' + (m.enabled ? '<span class="l-badge green">已启用</span>' : '<span class="l-badge gray">已停用</span>') + '</td>' +
                '<td class="is-sticky-act"><button type="button" class="luka-btn sm ' + (m.enabled ? 'danger-ghost' : 'primary') + '" data-rbac-menu-toggle="' + esc(m.id) + '"' + (m.protected ? ' disabled title="核心权限菜单禁止停用"' : '') + '>' + (m.enabled ? '停用' : '启用') + '</button></td>' +
              '</tr>';
            }).join('') + '</tbody>' +
          '</table></div>' +
        '</div>';
    }

    // Modal: Create / Edit Operator
    var opModalHtml = '';
    if (state.rbacOpModal) {
      var isEdit = state.rbacOpModal.mode === 'edit';
      var editOp = isEdit ? DATA.operators.find(function (x) { return x.id === state.rbacOpModal.opId; }) : null;
      var selRoles = editOp ? editOp.role_codes : ['SITE_OPS'];
      var selSites = editOp ? editOp.allowed_sites : ['TH'];
      opModalHtml =
        '<div class="luka-dialog-backdrop" id="rbac-op-backdrop"><div class="luka-dialog" style="max-width:600px;width:96%">' +
          '<div class="luka-modal-head"><h3>' + (isEdit ? '编辑管理员 · ' + esc(editOp.username) : '新建管理员账号') + '</h3><button type="button" class="luka-icon-btn" id="rbac-op-close">✕</button></div>' +
          '<div class="luka-modal-body">' +
            '<div class="luka-form-grid luka-form-grid-2">' +
              '<div class="luka-field"><label><span class="luka-req">*</span>登录用户名</label><input type="text" class="luka-input mono" id="rbac-f-user" value="' + esc(editOp ? editOp.username : '') + '"' + (isEdit ? ' disabled' : ' placeholder="如 th_ops_nina"') + '></div>' +
              '<div class="luka-field"><label><span class="luka-req">*</span>展示名称</label><input type="text" class="luka-input" id="rbac-f-name" value="' + esc(editOp ? editOp.display_name : '') + '" placeholder="如 Nina (泰国运营)"></div>' +
            '</div>' +
            (!isEdit ? (
              '<div class="luka-field" style="margin-top:12px">' +
                '<div style="display:flex;justify-content:space-between;align-items:center"><label style="margin:0"><span class="luka-req">*</span>初始密码（强密码校验）</label><button type="button" class="luka-btn sm" id="rbac-f-genpwd">生成合规强密码</button></div>' +
                '<input type="text" class="luka-input mono" id="rbac-f-pwd" placeholder="至少 10 位，含大小写字母、数字与常规符号" autocomplete="new-password">' +
                '<div class="demo-pwd-rules" id="rbac-f-pwd-rules">' + renderPwdRulesHtml('', '') + '</div>' +
              '</div>' +
              '<div class="luka-field" style="margin-top:10px"><label><span class="luka-req">*</span>确认密码</label><input type="password" class="luka-input mono" id="rbac-f-pwd2" placeholder="再次输入初始密码" autocomplete="new-password"></div>'
            ) : '') +
            '<div class="luka-tonal-well" style="margin-top:12px">' +
              '<label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;font-size:13px">' +
                '<input type="checkbox" id="rbac-f-super"' + (editOp && editOp.is_super_admin ? ' checked' : '') + (editOp && editOp.is_self ? ' disabled' : '') + '>' +
                '<span><strong>超级管理员（is_super_admin）</strong><br><small style="color:#525252">勾选后将拥有全部功能权限并<strong>放行所有国家站点</strong>（忽略站点白名单）。若为单国负责人请保持不勾选，改用下方角色 + 站点限制。</small></span>' +
              '</label>' +
            '</div>' +
            '<div class="luka-field" style="margin-top:12px"><label>分配角色（多选）</label><div class="demo-check-grid">' +
              DATA.roles.filter(function (r) { return r.is_enabled; }).map(function (r) {
                return '<label class="demo-check-pill"><input type="checkbox" name="rbac-f-role" value="' + esc(r.role_code) + '"' + (selRoles.indexOf(r.role_code) >= 0 ? ' checked' : '') + '><span>' + esc(r.role_name) + ' <small class="mono" style="color:#737373">(' + esc(r.role_code) + ')</small></span></label>';
              }).join('') +
            '</div></div>' +
            '<div class="luka-field" style="margin-top:12px"><label>授权站点白名单（数据权限）</label><div class="demo-check-grid">' +
              DATA.sites.map(function (s) {
                return '<label class="demo-check-pill"><input type="checkbox" name="rbac-f-site" value="' + esc(s.site_code) + '"' + (selSites.indexOf(s.site_code) >= 0 ? ' checked' : '') + '><span>' + esc(s.site_code + ' · ' + s.name) + '</span></label>';
              }).join('') +
              '<label class="demo-check-pill"><input type="checkbox" name="rbac-f-site" value="*"' + (selSites.indexOf('*') >= 0 ? ' checked' : '') + '><span>* · 全部站点通配</span></label>' +
            '</div></div>' +
          '</div>' +
          '<div class="luka-modal-foot"><button type="button" class="luka-btn" id="rbac-op-cancel">取消</button><button type="button" class="luka-btn primary" id="rbac-op-save">' + (isEdit ? '保存变更' : '创建管理员') + '</button></div>' +
        '</div></div>';
    }

    // Modal: Super Admin Reset Password
    var resetModalHtml = '';
    if (state.rbacResetModal) {
      var targetOp = DATA.operators.find(function (x) { return x.id === state.rbacResetModal.opId; });
      if (targetOp) {
        resetModalHtml =
          '<div class="luka-dialog-backdrop" id="rbac-rst-backdrop"><div class="luka-dialog" style="max-width:520px;width:96%">' +
            '<div class="luka-modal-head"><h3>重置密码（超管专用）· ' + esc(targetOp.username) + '</h3><button type="button" class="luka-icon-btn" id="rbac-rst-close">✕</button></div>' +
            '<div class="luka-modal-body">' +
              '<div class="luka-alert warn" style="margin-bottom:12px">重置后将<strong>立即吊销「' + esc(targetOp.display_name) + '」全部活跃会话</strong>，该账号须使用新密码重新登录。密码仅以 Argon2id 哈希存库，审计日志零明文记录。</div>' +
              '<div class="luka-field">' +
                '<div style="display:flex;justify-content:space-between;align-items:center"><label style="margin:0"><span class="luka-req">*</span>新密码（强密码校验）</label><button type="button" class="luka-btn sm" id="rbac-rst-genpwd">生成合规强密码</button></div>' +
                '<input type="text" class="luka-input mono" id="rbac-rst-pwd" placeholder="至少 10 位，含大小写字母、数字与常规符号" autocomplete="new-password">' +
                '<div class="demo-pwd-rules" id="rbac-rst-pwd-rules">' + renderPwdRulesHtml('', targetOp.username) + '</div>' +
              '</div>' +
              '<div class="luka-field" style="margin-top:10px"><label><span class="luka-req">*</span>确认新密码</label><input type="password" class="luka-input mono" id="rbac-rst-pwd2" placeholder="再次输入新密码" autocomplete="new-password"></div>' +
            '</div>' +
            '<div class="luka-modal-foot"><button type="button" class="luka-btn" id="rbac-rst-cancel">取消</button><button type="button" class="luka-btn danger" id="rbac-rst-save">确认重置并踢出会话</button></div>' +
          '</div></div>';
      }
    }

    // Modal: Create / Edit Role
    var roleModalHtml = '';
    if (state.rbacRoleModal) {
      var isRoleEdit = state.rbacRoleModal.mode === 'edit';
      var editRole = isRoleEdit ? DATA.roles.find(function (r) { return r.id === state.rbacRoleModal.roleId; }) : null;
      roleModalHtml =
        '<div class="luka-dialog-backdrop" id="rbac-role-backdrop"><div class="luka-dialog" style="max-width:480px;width:96%">' +
          '<div class="luka-modal-head"><h3>' + (isRoleEdit ? '编辑角色 · ' + esc(editRole.role_code) : '新建自定义角色') + '</h3><button type="button" class="luka-icon-btn" id="rbac-role-close">✕</button></div>' +
          '<div class="luka-modal-body">' +
            '<div class="luka-field"><label><span class="luka-req">*</span>角色编码（大写字母/下划线）</label><input type="text" class="luka-input mono" id="rbac-rf-code" value="' + esc(editRole ? editRole.role_code : '') + '"' + (isRoleEdit ? ' disabled' : ' placeholder="如 TH_COUNTRY_LEAD"') + '></div>' +
            '<div class="luka-field" style="margin-top:10px"><label><span class="luka-req">*</span>角色名称</label><input type="text" class="luka-input" id="rbac-rf-name" value="' + esc(editRole ? editRole.role_name : '') + '" placeholder="如 泰国国家负责人"></div>' +
            '<div class="luka-field" style="margin-top:10px"><label>职责说明</label><input type="text" class="luka-input" id="rbac-rf-desc" value="' + esc(editRole ? editRole.description : '') + '" placeholder="简述该角色负责的业务范围"></div>' +
          '</div>' +
          '<div class="luka-modal-foot"><button type="button" class="luka-btn" id="rbac-role-cancel">取消</button><button type="button" class="luka-btn primary" id="rbac-role-save">保存角色</button></div>' +
        '</div></div>';
    }

    // Modal: Assign Role Menus/Perms（树形可折叠 + 前端过滤搜索）
    var rolePermHtml = '';
    if (state.rbacRolePermModal) {
      var permRole = DATA.roles.find(function (r) { return r.id === state.rbacRolePermModal.roleId; });
      if (permRole) {
        var rpQ = (state.rbacRpSearch || '').trim().toLowerCase();
        var childrenMap = {};
        DATA.sysMenus.forEach(function (m) {
          var pid = m.parent_id || '0';
          (childrenMap[pid] = childrenMap[pid] || []).push(m);
        });
        var rpMatch = function (m) {
          if (!rpQ) return true;
          return (m.title_zh + ' ' + m.title_en + ' ' + m.perm_code + ' ' + m.menu_code).toLowerCase().indexOf(rpQ) >= 0;
        };
        var rpFiltered = DATA.sysMenus.filter(rpMatch);
        var rpRow = function (m, depth) {
          var kids = childrenMap[m.id] || [];
          var hasKids = kids.length > 0;
          var collapsed = !!state.rbacRpCollapsed[m.id];
          var chk = permRole.menu_ids.indexOf(m.id) >= 0;
          var bCls = m.menu_type === 'DIR' ? 'blue' : (m.menu_type === 'MENU' ? 'green' : 'amber');
          var html = '<div class="demo-menu-tree-row" style="padding-left:' + (6 + depth * 18) + 'px">' +
            (hasKids
              ? '<button type="button" class="demo-tree-toggle' + (collapsed ? '' : ' open') + '" data-rbac-rp-toggle="' + esc(m.id) + '" title="' + (collapsed ? '展开' : '折叠') + '" aria-expanded="' + (!collapsed) + '">▸</button>'
              : '<span class="demo-tree-toggle is-spacer"></span>') +
            '<input type="checkbox" name="rbac-rp-menu" value="' + esc(m.id) + '"' + (chk ? ' checked' : '') + (permRole.builtin ? ' disabled' : '') + '>' +
            '<span class="l-badge ' + bCls + '">' + esc(m.menu_type) + '</span>' +
            '<strong>' + esc(m.title_zh) + '</strong>' +
            '<span class="mono" style="color:#64748b;font-size:11.5px;margin-left:auto">' + esc(m.perm_code) + '</span>' +
          '</div>';
          if (hasKids && !collapsed) {
            kids.forEach(function (k) { html += rpRow(k, depth + 1); });
          }
          return html;
        };
        var rpTreeHtml;
        if (rpQ) {
          // 搜索态：扁平展示所有命中行（忽略折叠），便于跨层级定位权限点
          rpTreeHtml = rpFiltered.map(function (m) { return rpRow(m, 0); }).join('');
        } else {
          rpTreeHtml = (childrenMap['0'] || []).map(function (m) { return rpRow(m, 0); }).join('');
        }
        rolePermHtml =
          '<div class="luka-dialog-backdrop" id="rbac-rp-backdrop"><div class="luka-dialog" style="max-width:720px;width:96%">' +
            '<div class="luka-modal-head"><h3>' + (permRole.builtin ? '查看内置角色权限' : '分配菜单与权限点') + ' · ' + esc(permRole.role_name) + ' (' + esc(permRole.role_code) + ')</h3><button type="button" class="luka-icon-btn" id="rbac-rp-close">✕</button></div>' +
            '<div class="luka-modal-body">' +
              (permRole.builtin ? '<div class="luka-alert info" style="margin-bottom:10px">内置 <strong>SUPER_ADMIN</strong> 角色默认拥有全部权限且不可修改，防止系统失去最高管理入口。</div>' : '') +
              '<div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">' +
                '<input class="luka-input" id="rbac-rp-q" placeholder="前端过滤：标题 / 权限码 / 节点编码..." value="' + esc(state.rbacRpSearch) + '" style="flex:1">' +
                '<button type="button" class="luka-btn sm" id="rbac-rp-expand">全部展开</button>' +
                '<button type="button" class="luka-btn sm" id="rbac-rp-collapse">全部收起</button>' +
              '</div>' +
              '<div style="font-size:12px;color:#64748b;margin-bottom:6px">已选 <strong>' + permRole.menu_ids.length + '</strong> 项 · 共 ' + DATA.sysMenus.length + ' 个节点' +
                (rpQ ? ' · 命中 <strong>' + rpFiltered.length + '</strong> 个' : '') + '</div>' +
              '<div class="demo-menu-tree-box">' + rpTreeHtml + '</div>' +
            '</div>' +
            '<div class="luka-modal-foot"><button type="button" class="luka-btn" id="rbac-rp-cancel">' + (permRole.builtin ? '关闭' : '取消') + '</button>' +
            (!permRole.builtin ? '<button type="button" class="luka-btn primary" id="rbac-rp-save">确认保存授权</button>' : '') + '</div>' +
          '</div></div>';
      }
    }

    return '<div class="luka-page-head">' +
      '<div><h1>管理员与权限管理 <span class="l-badge orange">S10.1</span></h1>' +
      '<p>统一管理后台操作员账号、授权国家站点白名单、角色菜单权限点与菜单字典（复用既有 RBAC 表，零新建表；变更全程留审计日志）。</p></div>' +
    '</div>' +
    '<div class="luka-tab-bar" style="margin-bottom:14px">' +
      '<button type="button" class="luka-tab-btn' + (state.rbacTab === 'operators' ? ' active' : '') + '" data-rbac-tab="operators">管理员与授权站点 (' + DATA.operators.length + ')</button>' +
      '<button type="button" class="luka-tab-btn' + (state.rbacTab === 'roles' ? ' active' : '') + '" data-rbac-tab="roles">角色与权限分配 (' + DATA.roles.length + ')</button>' +
      '<button type="button" class="luka-tab-btn' + (state.rbacTab === 'menus' ? ' active' : '') + '" data-rbac-tab="menus">菜单与权限点字典 (' + DATA.sysMenus.length + ')</button>' +
    '</div>' + bodyHtml + opModalHtml + resetModalHtml + roleModalHtml + rolePermHtml;
  }

  function renderToastsOnly() {
    var stack = document.getElementById('demo-toast-stack');
    if (!stack) return;
    stack.innerHTML = state.toasts.map(function (t) {
      var cls = t.tone === 'err' ? 'is-err' : (t.tone === 'warn' ? 'is-warn' : 'is-ok');
      var icon = t.tone === 'err' ? '!' : (t.tone === 'warn' ? '!' : '✓');
      return '<div class="luka-float-toast ' + cls + '">' +
        '<span class="luka-float-toast-icon">' + icon + '</span>' +
        '<span class="luka-float-toast-text">' + esc(t.text) + '</span>' +
      '</div>';
    }).join('');
  }

  function utcStr() {
    var d = new Date();
    return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ':' + String(d.getUTCSeconds()).padStart(2, '0');
  }

  document.addEventListener('submit', function(e){
    if (e.target.id !== 'invite-demo') return;
    e.preventDefault();
    if (!confirm('确认保存好友邀请规则？')) return;
    var f=new FormData(e.target);
    window.inviteDemo.save({enabled:f.has('enabled'),bonus:f.has('bonus'),rebate:Number(f.get('rebate')),rate:Number(f.get('rate')),cap:Number(f.get('cap')),min:Number(f.get('min')),code:window.inviteDemo.sample.code});
    render();
  });
  function render() {
    var oldNav = document.querySelector('.luka-sb-nav');
    if (oldNav) savedSidebarScroll = oldNav.scrollTop;

    var curNav = findNav(state.activeView);
    var unreadCount = DATA.notifications.filter(function (n) { return !n.read; }).length;
    var curSite = DATA.sites.find(function (s) { return s.site_code === state.activeSite; }) || DATA.sites[0];

    var root = document.getElementById('root');
    root.innerHTML =
      '<div class="luka-shell">' +
        '<aside class="luka-sidebar' + (state.sidebarOpen ? '' : ' collapsed') + '" aria-label="Admin Navigation">' +
          '<div class="luka-sb-head">' +
            '<div class="luka-brand"><img src="./assets/brands/luckplay-symbol-cobalt.svg" alt="Luckplay"><span>Luckplay</span><span class="luka-brand-tag">Zone 5</span></div>' +
            '<button type="button" class="luka-icon-btn" id="sb-collapse" title="收起侧边栏">‹</button>' +
          '</div>' +
          '<nav class="luka-sb-nav">' +
            NAV_GROUPS.map(function (g) {
              var open = !!state.openGroups[g.id];
              return '<div>' +
                '<button type="button" class="luka-grp-btn" data-grp="' + esc(g.id) + '" aria-expanded="' + open + '">' +
                  '<span class="luka-nav-left">' + esc(g.label[state.locale]) + '</span>' +
                  '<span class="luka-chevron' + (open ? ' open' : '') + '">▸</span>' +
                '</button>' +
                (open ? '<div class="luka-grp-children">' + g.items.map(function (it) {
                  var act = it.id === state.activeView;
                  return '<button type="button" class="luka-nav-btn' + (act ? ' active' : '') + '" data-nav="' + esc(it.id) + '">' +
                    '<span class="luka-nav-left"><span class="luka-live-dot"></span><span>' + esc(it.label[state.locale]) + '</span></span>' +
                    (it.id === 'ops-notifications' && unreadCount > 0 ? '<span class="luka-amber-badge luka-num-nowrap">' + unreadCount + '</span>' : '') +
                  '</button>';
                }).join('') + '</div>' : '') +
              '</div>';
            }).join('') +
          '</nav>' +
          '<div class="luka-sb-foot">' +
            '<div class="luka-op-box"><span class="luka-op-name">Super Admin (admin)</span><span class="luka-op-meta">SUPER_ADMIN · op:1 · 独立原型</span></div>' +
            '<button type="button" class="luka-btn danger-ghost sm" id="demo-logout">退出</button>' +
          '</div>' +
        '</aside>' +

        '<div class="luka-main-wrap">' +
          '<header class="luka-topbar">' +
            '<div class="luka-top-left">' +
              (!state.sidebarOpen ? '<button type="button" class="luka-icon-btn" id="sb-expand" title="展开侧边栏">☰</button>' : '') +
              '<div class="luka-top-crumb"><span>' + esc(curNav.group.label[state.locale]) + '</span><span>/</span><strong>' + esc(curNav.item.label[state.locale]) + '</strong></div>' +
            '</div>' +
            '<div class="luka-top-right">' +
              '<select class="luka-scope-select" id="top-site">' +
                DATA.sites.map(function (s) { return '<option value="' + esc(s.site_code) + '"' + (s.site_code === state.activeSite ? ' selected' : '') + '>' + esc(s.site_code + ' · ' + s.currency + ' (' + s.iana_timezone + ')') + '</option>'; }).join('') +
              '</select>' +
              '<span class="luka-solvency-pill">' + esc(curSite.site_code) + ' · ' + (curSite.is_enabled ? '已启用' : '未启用') + '</span>' +
              '<span class="luka-solvency-pill is-neutral luka-num-nowrap" id="demo-utc">UTC ' + utcStr() + '</span>' +
              '<div style="position:relative">' +
                '<button type="button" class="luka-icon-btn" id="top-bell" title="通知中心">🔔' + (unreadCount ? '<span class="luka-amber-badge" style="position:absolute;top:-5px;right:-6px;font-size:10px">' + unreadCount + '</span>' : '') + '</button>' +
                (state.notifOpen ? '<div class="luka-card" style="position:absolute;right:0;top:38px;width:340px;z-index:80;box-shadow:0 16px 36px rgba(15,23,42,0.18);padding:12px">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>最新告警通知 (' + unreadCount + ' 未读)</strong><button type="button" class="luka-btn sm" data-nav="ops-notifications">全部</button></div>' +
                  DATA.notifications.map(function (n) {
                    return '<div style="padding:8px 0;border-top:1px solid #f0f0f0;font-size:12px"><div style="font-weight:600">' + esc(n.title) + '</div><div style="display:flex;justify-content:space-between;margin-top:4px;color:#737373"><span>' + esc(n.createdAt) + '</span><button type="button" class="luka-btn sm" data-ntf-jump="' + esc(n.targetView) + '" data-ntf-id="' + esc(n.id) + '">处理 →</button></div></div>';
                  }).join('') +
                '</div>' : '') +
              '</div>' +
              '<div class="luka-lang-group">' +
                ['zh-Hans', 'zh-Hant', 'en'].map(function (loc) {
                  return '<button type="button" class="luka-lang-btn' + (loc === state.locale ? ' active' : '') + '" data-loc="' + loc + '">' + (loc === 'zh-Hans' ? '简' : (loc === 'zh-Hant' ? '繁' : 'EN')) + '</button>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</header>' +
          '<main class="luka-content">' + renderMainContent() + '</main>' +
        '</div>' +
      '</div>' +
      '<div class="luka-float-toast-stack" id="demo-toast-stack"></div>' +
      '<button type="button" class="demo-back-top-btn" id="demo-back-top" title="回到页面顶部">↑ 回到顶部</button>' +
      (state.confirmDialog ? (function () {
        var c = state.confirmDialog;
        var tone = c.tone || (c.danger ? 'danger' : 'primary');
        var iconTxt = tone === 'danger' ? '!' : (tone === 'warning' ? '⚠' : '?');
        return '<div class="luka-confirm-backdrop" id="cfm-backdrop" role="dialog" aria-modal="true"><div class="luka-confirm-card">' +
          '<div class="luka-confirm-head">' +
            '<div class="luka-confirm-icon is-' + tone + '">' + iconTxt + '</div>' +
            '<div class="luka-confirm-head-text">' +
              '<h3 class="luka-confirm-title">' + esc(c.title) + '</h3>' +
              '<p class="luka-confirm-msg">' + esc(c.message) + '</p>' +
              (c.detail ? '<div class="luka-confirm-detail">' + esc(c.detail) + '</div>' : '') +
            '</div>' +
          '</div>' +
          '<div class="luka-confirm-foot">' +
            '<button type="button" class="luka-btn" id="cfm-cancel">' + esc(c.cancelText || '取消') + '</button>' +
            '<button type="button" class="luka-btn ' + (c.danger ? 'danger' : 'primary') + '" id="cfm-ok">' + esc(c.okText || '确认') + '</button>' +
          '</div>' +
        '</div></div>';
      })() : '');

    var newNav = document.querySelector('.luka-sb-nav');
    if (newNav) newNav.scrollTop = savedSidebarScroll;
    renderToastsOnly();
    enhanceDraggableColumns();
    bindEvents();
    syncBackTopVisibility();
  }

  function syncBackTopVisibility() {
    var btn = document.getElementById('demo-back-top');
    if (!btn) return;
    var y = window.scrollY || document.documentElement.scrollTop || 0;
    if (y > 160) btn.classList.add('is-visible');
    else btn.classList.remove('is-visible');
  }
  window.addEventListener('scroll', syncBackTopVisibility, { passive: true });

  function enhanceDraggableColumns() {
    document.querySelectorAll('.luka-table th').forEach(function (th) {
      if (th.querySelector('.demo-col-resizer')) return;
      var handle = document.createElement('span');
      handle.className = 'demo-col-resizer';
      handle.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var startX = e.clientX, startW = th.offsetWidth;
        var onMove = function (ev) { th.style.width = Math.max(60, startW + ev.clientX - startX) + 'px'; };
        var onUp = function () { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
      th.appendChild(handle);
    });
  }

  function bindEvents() {
    var $ = function (id) { return document.getElementById(id); };
    if ($('expiry-edit')) {
      $('expiry-edit').onclick = function () { $('expiry-dialog').showModal(); };
      $('expiry-dialog').onclose = function () {
        if (this.returnValue === 'save') { state.expirySeconds = Number($('expiry-seconds').value); render(); }
      };
    }
    if ($('sb-collapse')) $('sb-collapse').onclick = function () { state.sidebarOpen = false; render(); };
    if ($('sb-expand')) $('sb-expand').onclick = function () { state.sidebarOpen = true; render(); };
    if ($('top-site')) $('top-site').onchange = function (e) { state.activeSite = e.target.value; pushToast('已切换站点上下文至 ' + state.activeSite, 'ok'); render(); };
    if ($('top-bell')) $('top-bell').onclick = function () { state.notifOpen = !state.notifOpen; render(); };
    if ($('demo-logout')) $('demo-logout').onclick = function () {
      askConfirm({ title: '确认退出管理后台？', message: '退出后将清除当前 Zone 5 会话凭证（原型模式仅做演示确认）。', danger: true, okText: '确认退出', onOk: function () { pushToast('已演示退出流程，保持原型在线浏览。', 'ok'); } });
    };
    document.querySelectorAll('[data-grp]').forEach(function (b) {
      b.onclick = function () { var id = b.getAttribute('data-grp'); state.openGroups[id] = !state.openGroups[id]; render(); };
    });
    document.querySelectorAll('[data-nav]').forEach(function (b) {
      b.onclick = function () {
        var nextView = b.getAttribute('data-nav');
        if (nextView === state.activeView && state.psMode !== 'editor') return;
        guardUnsavedLeave(function () {
          state.activeView = nextView; state.notifOpen = false;
          if (nextView === 'pack-studio') { state.psMode = 'list'; state.psSnapshot = null; }
          window.scrollTo({ top: 0 }); render();
        });
      };
    });
    document.querySelectorAll('[data-loc]').forEach(function (b) {
      b.onclick = function () { state.locale = b.getAttribute('data-loc'); render(); };
    });
    document.querySelectorAll('[data-ntf-jump]').forEach(function (b) {
      b.onclick = function () {
        var nid = b.getAttribute('data-ntf-id'), tv = b.getAttribute('data-ntf-jump');
        var found = DATA.notifications.find(function (x) { return x.id === nid; });
        if (found) found.read = true;
        state.activeView = tv; state.notifOpen = false; render();
      };
    });
    if ($('otp-center')) window.mountOtpCenter($('otp-center'), state.activeSite);
    if ($('ntf-read-all')) $('ntf-read-all').onclick = function () { DATA.notifications.forEach(function (n) { n.read = true; }); pushToast('全部告警已标记为已读。', 'ok'); render(); };
    document.querySelectorAll('[data-toggle-edit]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-toggle-edit');
        if (state.editingFlags[k]) {
          askConfirm({ title: '确认保存配置变更？', message: '提交后将进入审计记录并即时同步到当前站点。', okText: '确认保存', onOk: function () { state.editingFlags[k] = false; pushToast('配置保存成功（已写入审计记录）。', 'ok'); render(); } });
        } else { state.editingFlags[k] = true; render(); }
      };
    });
    document.querySelectorAll('[data-co-approve]').forEach(function (b) {
      b.onclick = function () {
        var cid = b.getAttribute('data-co-approve');
        var row = DATA.cashouts.find(function (c) { return c.id === cid; });
        if (!row) return;
        askConfirm({ title: '确认审核批准折现单 ' + cid + '？', message: '批准后将按锁定汇率与通道发起打款（大额单需异员 2 签）。', okText: '确认批准', onOk: function () { row.status = 'APPROVED'; pushToast('折现单 ' + cid + ' 已审核批准！', 'ok'); render(); } });
      };
    });

    // Confirm modal
    if ($('cfm-cancel')) $('cfm-cancel').onclick = function () { state.confirmDialog = null; render(); };
    if ($('cfm-ok')) $('cfm-ok').onclick = function () { var fn = state.confirmDialog && state.confirmDialog.onOk; state.confirmDialog = null; if (fn) fn(); else render(); };

    if ($('demo-back-top')) $('demo-back-top').onclick = function () { window.scrollTo({ top: 0, behavior: 'smooth' }); };

    // Pack Studio events
    if ($('ps-list-q')) $('ps-list-q').oninput = function (e) { state.psSearch = e.target.value; render(); };
    if ($('ps-list-ip')) $('ps-list-ip').onchange = function (e) { state.psIpFilter = e.target.value; render(); };
    if ($('ps-list-st')) $('ps-list-st').onchange = function (e) { state.psStatusFilter = e.target.value; render(); };
    if ($('ps-btn-new')) $('ps-btn-new').onclick = function () {
      guardUnsavedLeave(function () {
        var np = {
          id: 'pack-' + Date.now().toString(36),
          pack_code: 'PACK-' + state.activeSite + '-PKM-' + todayCompact() + '-' + randCode(4),
          display_name: '',
          ip_code: 'PKM', warehouse_id: 'wh-th-main', pack_mode: 'VENDING', pricing_mode: 'FIXED_LOCAL',
          price_thb: 95, base_price_usd: 2.75, target_margin_pct: 12.0, container_type: 'FOIL_POUCH', sort_order: 100,
          status: 'DRAFT', version_no: 0, revision: 1, sold_count: 0, remaining_stock: 0, tag_label: 'NEW',
          template_code: 'TPL-GOLD-01', cover_url: IMG_BASE + 'cut-pack-crown-gold.png', custom_cover: false,
          show_title_on_cover: true, cover_layers: [], allocMode: 'EQUAL_IN_TIER',
          defaultTiers: [
            { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
            { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2400000 },
            { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12000000 },
            { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85300000 },
          ],
          tiers: [
            { tier_code: 'CHASE', label: '大奖档 Chase', color: '#EA580C', target_weight: 300000 },
            { tier_code: 'EPIC', label: '史诗档 Epic', color: '#2563EB', target_weight: 2400000 },
            { tier_code: 'RARE', label: '稀有档 Rare', color: '#16A34A', target_weight: 12000000 },
            { tier_code: 'BASE', label: '基础档 Base', color: '#525252', target_weight: 85300000 },
          ],
          poolItems: [], skuWeightsMap: {}, lockedSkus: {},
        };
        DATA.packs.unshift(np);
        state.psActivePackId = np.id;
        state.psIsCreating = true;
        state.psEditable = true;
        state.psMode = 'editor';
        state.psTierFilter = 'ALL';
        state.psPreviewOpen = false;
        capturePackSnapshot(np);
        window.scrollTo({ top: 0 });
        pushToast('已进入新建卡包草稿（支持「+ 新增 SKU」或「✨ 按规则批量装卡」快速搭池）。', 'ok');
        render();
      });
    };
    document.querySelectorAll('[data-ps-view]').forEach(function (b) {
      b.onclick = function () {
        var pid = b.getAttribute('data-ps-view');
        var target = DATA.packs.find(function (p) { return p.id === pid; });
        state.psActivePackId = pid;
        state.psIsCreating = false; state.psEditable = false; state.psMode = 'editor'; state.psTierFilter = 'ALL'; state.psPreviewOpen = false;
        capturePackSnapshot(target);
        window.scrollTo({ top: 0 }); render();
      };
    });
    document.querySelectorAll('[data-ps-edit]').forEach(function (b) {
      b.onclick = function () {
        var pid = b.getAttribute('data-ps-edit');
        var target = DATA.packs.find(function (p) { return p.id === pid; });
        state.psActivePackId = pid;
        state.psIsCreating = false; state.psEditable = true; state.psMode = 'editor'; state.psTierFilter = 'ALL'; state.psPreviewOpen = false;
        capturePackSnapshot(target);
        window.scrollTo({ top: 0 }); render();
      };
    });
    document.querySelectorAll('[data-ps-unpub]').forEach(function (b) {
      b.onclick = function () {
        var pid = b.getAttribute('data-ps-unpub');
        var p = DATA.packs.find(function (x) { return x.id === pid; });
        if (!p) return;
        function showApproval() {
          var a = p.demoApproval;
          var expired = a && Date.now() >= a.expires;
          var step = !a || expired ? 1 : a.approved ? 3 : 2;
          askConfirm({
            title: '双签下架演示 · ' + (p.display_name || p.pack_code),
            message: step === 1 ? (expired ? '已过期，请重新发起 1签。' : '发起后 30 分钟内须完成异员复核和下架。')
              : a.no + (step === 2 ? ' · 待另一名审核员复核' : ' · 已通过，确认执行下架？'),
            detail: step === 1 ? '' : '截止 ' + new Date(a.expires).toLocaleString() + '，二签不延长有效期。',
            expiresAt: step === 1 ? null : a.expires, onExpire: showApproval,
            danger: step === 3, okText: ['','发起 1签','模拟异员 2签','确认下架'][step],
            onOk: function () {
              if (step > 1 && Date.now() >= a.expires) return showApproval();
              if (step === 1) p.demoApproval = { no: 'APR-' + Date.now(), expires: Date.now() + 1800000 };
              else if (step === 2) a.approved = true;
              else {
                delete p.demoApproval;
                p.status = 'DRAFT';
                pushToast('已核销审批单并下架卡包。', 'ok');
                return render();
              }
              showApproval();
            }
          });
        }
        showApproval();
      };
    });
    var pack = DATA.packs.find(function (p) { return p.id === state.psActivePackId; });
    if (pack && state.activeView === 'pack-studio' && state.psMode === 'editor') {
      var backToList = function (msg) {
        guardUnsavedLeave(function () {
          state.psMode = 'list'; state.psIsCreating = false; state.psPreviewOpen = false; state.psSnapshot = null;
          window.scrollTo({ top: 0 });
          if (msg) pushToast(msg, 'ok');
          render();
        });
      };
      if ($('ps-back-list')) $('ps-back-list').onclick = function () { backToList(); };
      if ($('ps-cancel-back')) $('ps-cancel-back').onclick = function () { backToList('已取消编辑，返回卡包列表。'); };
      if ($('ps-unlock-edit')) $('ps-unlock-edit').onclick = function () { state.psEditable = true; capturePackSnapshot(pack); render(); };
      if ($('ps-lock-readonly')) $('ps-lock-readonly').onclick = function () {
        guardUnsavedLeave(function () {
          state.psEditable = false; capturePackSnapshot(pack); pushToast('已恢复只读保护态。', 'ok'); render();
        });
      };
      if ($('ps-regen-code')) $('ps-regen-code').onclick = function () { pack.pack_code = 'PACK-' + state.activeSite + '-' + pack.ip_code + '-' + todayCompact() + '-' + randCode(4); render(); };
      if ($('ps-f-code')) $('ps-f-code').onchange = function (e) { pack.pack_code = e.target.value.trim().toUpperCase(); render(); };
      if ($('ps-f-name')) $('ps-f-name').onchange = function (e) { pack.display_name = e.target.value.trim(); render(); };
      if ($('ps-f-wh')) $('ps-f-wh').onchange = function (e) { pack.warehouse_id = e.target.value; };
      if ($('ps-f-pmode')) $('ps-f-pmode').onchange = function (e) { pack.pricing_mode = e.target.value; };
      if ($('ps-f-container')) $('ps-f-container').onchange = function (e) { pack.container_type = e.target.value; };
      if ($('ps-f-tag')) $('ps-f-tag').onchange = function (e) { pack.tag_label = e.target.value.trim(); };
      if ($('ps-f-sort')) $('ps-f-sort').onchange = function (e) { pack.sort_order = Number(e.target.value) || 100; };
      if ($('ps-f-usd')) $('ps-f-usd').onchange = function (e) { pack.base_price_usd = Math.max(0.1, Number(e.target.value) || 1); render(); };
      var syncPrice = function (val) {
        pack.price_thb = Math.max(5, Math.round(Number(val) || 50));
        pack.base_price_usd = r2(pack.price_thb / 34.65);
        render();
      };
      var syncMargin = function (val) {
        pack.target_margin_pct = Math.max(5.5, Math.min(50, Number(val) || 5.5));
        render();
      };
      if ($('ps-f-price')) $('ps-f-price').onchange = function (e) { syncPrice(e.target.value); };
      if ($('ps-q-price')) $('ps-q-price').onchange = function (e) { syncPrice(e.target.value); };
      if ($('ps-f-margin')) $('ps-f-margin').onchange = function (e) { syncMargin(e.target.value); };
      if ($('ps-q-margin')) $('ps-q-margin').onchange = function (e) { syncMargin(e.target.value); };
      var adoptSuggested = function () {
        var m = compilePack(pack).meta;
        if (!m.suggestedPrice) return;
        pack.price_thb = m.suggestedPrice;
        pack.base_price_usd = r2(pack.price_thb / 34.65);
        pushToast('已采用反推建议售价：' + fmtMoney(pack.price_thb, 'THB') + '（满足目标毛利 ' + m.reqMarginPct.toFixed(1) + '%）。', 'ok');
        render();
      };
      if ($('ps-adopt-sug')) $('ps-adopt-sug').onclick = adoptSuggested;
      if ($('ps-adopt-sug-2')) $('ps-adopt-sug-2').onclick = adoptSuggested;

      if ($('ps-f-ip')) $('ps-f-ip').onchange = function (e) {
        pack.ip_code = e.target.value;
        pack.poolItems = []; pack.cover_layers = []; pack.skuWeightsMap = {}; pack.lockedSkus = {};
        pack.allocMode = 'EQUAL_IN_TIER'; state.psTierFilter = 'ALL';
        pushToast('已切换归属 IP 为 ' + pack.ip_code + '，为防跨 IP 混池已自动清空原奖池选卡与前景卡层。', 'ok');
        render();
      };

      // Allocation mode dropdown (plain Chinese)
      if ($('ps-alloc-mode')) $('ps-alloc-mode').onchange = function (e) {
        var next = e.target.value;
        if (next === 'CUSTOM_SKU') {
          snapshotCustom(pack);
          pushToast('已切换为「单卡手工自由微调」，可直接修改任意 SKU 的概率或 1e8 票权。', 'ok');
        } else {
          pack.allocMode = next;
          pack.skuWeightsMap = {};
          pushToast('已切换为「' + (next === 'INVERSE_VALUE' ? '按卡价反比自动分票' : '档内均分（默认）') + '」。', 'ok');
        }
        render();
      };

      // Tiers table controls (+ Add Tier right on Tiers table!)
      if ($('ps-add-tier')) $('ps-add-tier').onclick = function () {
        if (pack.tiers.length >= 6) return;
        var n = pack.tiers.length + 1;
        pack.tiers.push({ tier_code: 'TIER_' + n, label: '自定义档位 ' + n, color: '#7C3AED', target_weight: 1000000 });
        if (pack.allocMode === 'CUSTOM_SKU') { pack.allocMode = 'EQUAL_IN_TIER'; pack.skuWeightsMap = {}; }
        pushToast('已新增第 ' + n + ' 档（请调整各档票权使合计等于 100,000,000）。', 'ok');
        render();
      };
      document.querySelectorAll('[data-tier-code]').forEach(function (inp) {
        inp.onchange = function () {
          var i = Number(inp.getAttribute('data-tier-code'));
          var oldCode = pack.tiers[i].tier_code;
          var nextCode = inp.value.trim().toUpperCase() || oldCode;
          pack.tiers[i].tier_code = nextCode;
          pack.poolItems.forEach(function (it) { if (it.tier_code === oldCode) it.tier_code = nextCode; });
          if (state.psTierFilter === oldCode) state.psTierFilter = nextCode;
          render();
        };
      });
      document.querySelectorAll('[data-tier-label]').forEach(function (inp) {
        inp.onchange = function () {
          var i = Number(inp.getAttribute('data-tier-label'));
          pack.tiers[i].label = inp.value.trim() || pack.tiers[i].tier_code;
          render();
        };
      });
      document.querySelectorAll('[data-tier-weight]').forEach(function (inp) {
        inp.onchange = function () {
          var i = Number(inp.getAttribute('data-tier-weight'));
          var val = Math.max(1, Math.min(T1E8, Math.round(Number(inp.value) || 0)));
          if (pack.allocMode === 'CUSTOM_SKU') {
            syncTierWeightsFromCompiled(pack);
            pack.allocMode = 'EQUAL_IN_TIER';
            pack.skuWeightsMap = {};
          }
          pack.tiers[i].target_weight = val;
          render();
        };
      });
      document.querySelectorAll('[data-tier-rm]').forEach(function (b) {
        b.onclick = function () {
          if (pack.tiers.length <= 3) return;
          var i = Number(b.getAttribute('data-tier-rm'));
          var removed = pack.tiers[i];
          pack.tiers.splice(i, 1);
          var fallback = pack.tiers[pack.tiers.length - 1].tier_code;
          pack.poolItems.forEach(function (it) { if (it.tier_code === removed.tier_code) it.tier_code = fallback; });
          if (state.psTierFilter === removed.tier_code) state.psTierFilter = 'ALL';
          pushToast('已移除档位「' + removed.label + '」，其下 SKU 已移入 ' + fallback + '。', 'ok');
          render();
        };
      });

      // SKU table toolbar & row events
      document.querySelectorAll('[data-ps-tfilter]').forEach(function (b) {
        b.onclick = function () { state.psTierFilter = b.getAttribute('data-ps-tfilter'); render(); };
      });
      if ($('ps-rebalance')) $('ps-rebalance').onclick = function () { rebalancePackTo1e8(pack); render(); };
      if ($('ps-reset-equal')) $('ps-reset-equal').onclick = function () {
        if (pack.defaultTiers) pack.tiers = pack.defaultTiers.map(function (t) { return Object.assign({}, t); });
        pack.allocMode = 'EQUAL_IN_TIER'; pack.skuWeightsMap = {}; pack.lockedSkus = {};
        pushToast('已恢复默认档位配比并执行「档内均分」，锁定已清空。', 'ok'); render();
      };
      document.querySelectorAll('[data-ps-sku-tier]').forEach(function (sel) {
        sel.onchange = function () {
          var sid = sel.getAttribute('data-ps-sku-tier');
          var item = pack.poolItems.find(function (x) { return x.sku_id === sid; });
          if (item) item.tier_code = sel.value;
          if (pack.allocMode === 'CUSTOM_SKU') syncTierWeightsFromCompiled(pack);
          render();
        };
      });
      document.querySelectorAll('[data-ps-lock]').forEach(function (chk) {
        chk.onchange = function () {
          var sid = chk.getAttribute('data-ps-lock');
          if (chk.checked) pack.lockedSkus[sid] = true; else delete pack.lockedSkus[sid];
          render();
        };
      });
      document.querySelectorAll('[data-ps-pct]').forEach(function (inp) {
        inp.onchange = function (e) {
          snapshotCustom(pack);
          var sid = inp.getAttribute('data-ps-pct');
          var pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
          pack.skuWeightsMap[sid] = Math.round(pct * 1000000);
          syncTierWeightsFromCompiled(pack);
          render();
        };
      });
      document.querySelectorAll('[data-ps-w]').forEach(function (inp) {
        inp.onchange = function (e) {
          snapshotCustom(pack);
          var sid = inp.getAttribute('data-ps-w');
          pack.skuWeightsMap[sid] = Math.max(0, Math.min(T1E8, Math.round(Number(e.target.value) || 0)));
          syncTierWeightsFromCompiled(pack);
          render();
        };
      });
      document.querySelectorAll('[data-ps-layer]').forEach(function (b) {
        b.onclick = function () {
          var sid = b.getAttribute('data-ps-layer');
          var sku = DATA.skus.find(function (s) { return s.id === sid; });
          if (!sku || pack.cover_layers.length >= 3) return;
          var presets = [
            { x: 50, y: 46, scale: 1.0, rot: 0 },
            { x: 24, y: 52, scale: 0.85, rot: -12 },
            { x: 76, y: 52, scale: 0.85, rot: 12 },
          ];
          var pr = presets[pack.cover_layers.length] || presets[0];
          pack.cover_layers.push({ sku_id: sku.id, img: sku.img, x: pr.x, y: pr.y, scale: pr.scale, rot: pr.rot });
          pushToast('已将「' + sku.display_name + '」叠上右侧 2D 封面！', 'ok');
          render();
        };
      });
      document.querySelectorAll('[data-ps-rm]').forEach(function (b) {
        b.onclick = function () {
          var sid = b.getAttribute('data-ps-rm');
          pack.poolItems = pack.poolItems.filter(function (x) { return x.sku_id !== sid; });
          delete pack.skuWeightsMap[sid]; delete pack.lockedSkus[sid];
          if (pack.allocMode === 'CUSTOM_SKU') syncTierWeightsFromCompiled(pack);
          render();
        };
      });

      // Right panel 2D cover & 3D preview events
      if ($('ps-show-title')) $('ps-show-title').onchange = function (e) { pack.show_title_on_cover = e.target.checked; render(); };
      if ($('ps-clear-layers')) $('ps-clear-layers').onclick = function () { pack.cover_layers = []; render(); };
      if ($('ps-upload-cover')) $('ps-upload-cover').onclick = function () { pack.custom_cover = true; pack.cover_url = IMG_BASE + 'cut-pack-crown-gold.png'; pushToast('自定义封面已上传（1/1 张）。', 'ok'); render(); };
      if ($('ps-del-cover')) $('ps-del-cover').onclick = function () { pack.custom_cover = false; var tpl = DATA.templates.find(function (t) { return t.code === pack.template_code; }) || DATA.templates[0]; pack.cover_url = tpl.img; pushToast('已删除自定义封面并恢复所选模板。', 'ok'); render(); };
      if ($('ps-tpl-fam')) $('ps-tpl-fam').onchange = function (e) { state.psTplFamily = e.target.value; render(); };
      document.querySelectorAll('[data-ps-tpl]').forEach(function (b) {
        b.onclick = function () {
          var code = b.getAttribute('data-ps-tpl');
          var tpl = DATA.templates.find(function (t) { return t.code === code; });
          if (!tpl) return;
          pack.template_code = tpl.code; pack.custom_cover = false; pack.cover_url = tpl.img; render();
        };
      });
      if ($('ps-open-3d')) $('ps-open-3d').onclick = function () { state.psUnboxOpen = true; render(); };
      if ($('unbox-close')) $('unbox-close').onclick = function () { state.psUnboxOpen = false; render(); };
      if ($('unbox-ok')) $('unbox-ok').onclick = function () { state.psUnboxOpen = false; render(); };

      // Bottom Save / Preview / Publish actions
      if ($('ps-save-draft')) $('ps-save-draft').onclick = function () {
        if (!pack.pack_code || !pack.display_name) { pushToast('请填写必填项：卡包唯一编码与卡包规范名称！', 'err'); return; }
        pack.revision = (pack.revision || 1) + 1;
        state.psIsCreating = false;
        capturePackSnapshot(pack);
        pushToast('卡包草稿「' + pack.display_name + '」已保存（版本 rev ' + pack.revision + '）。', 'ok');
        render();
      };
      if ($('ps-preview-compile')) $('ps-preview-compile').onclick = function () {
        state.psPreviewOpen = true;
        var sh = compilePack(pack);
        if (sh.meta.sumValid && sh.meta.netMarginPct >= sh.meta.reqMarginPct) {
          pushToast('试算核验通过！100,000,000 票权严格闭合，实算净毛利 ' + sh.meta.netMarginPct.toFixed(2) + '%（尚未发布）。', 'ok');
        } else {
          pushToast('试算核验发现拦截项，请查看下方试算结果并平账或调整售价。', 'err');
        }
        render();
      };
      if ($('ps-publish-btn')) $('ps-publish-btn').onclick = function () {
        var sh = compilePack(pack);
        if (!pack.display_name) { pushToast('发布被阻断：请先填写卡包规范名称！', 'err'); return; }
        if (!sh.rows.length) { pushToast('发布被阻断：奖池为空！', 'err'); return; }
        if (!sh.meta.sumValid) { pushToast('发布被阻断：总票权必须严格等于 100,000,000（当前差额 ' + (sh.meta.deltaTickets >= 0 ? '+' : '') + fmtNum(sh.meta.deltaTickets) + '），请先点「⚖️ 一键平账至 1 亿」。', 'err'); return; }
        if (sh.meta.netMarginPct < 5.5) { pushToast('发布被阻断：净毛利 ' + sh.meta.netMarginPct.toFixed(2) + '% 低于 5.50% 红线！', 'err'); return; }
        if (sh.meta.netMarginPct < sh.meta.reqMarginPct) { pushToast('发布被阻断：净毛利 ' + sh.meta.netMarginPct.toFixed(2) + '% 低于您设定的目标毛利 ' + sh.meta.reqMarginPct.toFixed(1) + '%，可点击「采用反推建议价」或调低目标毛利。', 'err'); return; }
        askConfirm({
          tone: 'primary',
          title: '确认发布并锁定新版本 v' + (pack.version_no + 1) + '？',
          message: '将冻结 ' + sh.rows.length + ' 张 SKU 的 100,000,000 精确票段与 PoolHash（实算净毛利 ' + sh.meta.netMarginPct.toFixed(2) + '%），C 端隐藏档位汇总，仅公开单 SKU 精确概率。',
          detail: pack.status === 'PUBLISHED' ? ('发布后线上版本将由 v' + pack.version_no + ' 原子切换至 v' + (pack.version_no + 1) + '，旧版本封存进历史记录供玩家永久验真。') : '发布后卡包将立即上线 C 端开售。',
          okText: '确认原子发布',
          onOk: function () {
            pack.version_no += 1; pack.status = 'PUBLISHED'; state.psIsCreating = false;
            capturePackSnapshot(pack);
            pushToast('原子发布成功：' + pack.display_name + ' v' + pack.version_no + ' 已上线！', 'ok');
            render();
          },
        });
      };

      // Add SKU Picker & New-Only Rule Autofill
      if ($('ps-open-picker')) $('ps-open-picker').onclick = function () { state.psPicker.open = true; state.psPicker.eligibility = 'eligible'; state.psPicker.selected = []; state.psPicker.page = 1; render(); };
      if ($('ps-open-autofill')) $('ps-open-autofill').onclick = function () {
        var matching = DATA.skus.filter(function (s) { return s.ip_code === pack.ip_code; });
        var tierCodes = pack.tiers.map(function (t) { return t.tier_code; });
        var fallback = tierCodes[tierCodes.length - 1] || 'BASE';
        pack.poolItems = matching.map(function (s) {
          return { sku_id: s.id, tier_code: tierCodes.indexOf(s.tier) >= 0 ? s.tier : fallback };
        });
        pack.allocMode = 'EQUAL_IN_TIER'; pack.skuWeightsMap = {}; pack.lockedSkus = {};
        pushToast('已按 IP 规则批量装入 ' + pack.poolItems.length + ' 张可入池 SKU（默认档内均分，尚未发布）。', 'ok');
        render();
      };
      // Picker Modal bindings
      if ($('pk-close')) $('pk-close').onclick = function () { state.psPicker.open = false; render(); };
      if ($('pk-cancel')) $('pk-cancel').onclick = function () { state.psPicker.open = false; render(); };
      document.querySelectorAll('[data-pk-mode]').forEach(function (btn) {
        btn.onclick = function () { state.psPicker.eligibility = btn.dataset.pkMode; state.psPicker.page = 1; state.psPicker.selected = []; render(); };
      });
      if ($('pk-q')) $('pk-q').oninput = function (e) { state.psPicker.q = e.target.value; state.psPicker.page = 1; state.psPicker.selected = []; render(); };
      if ($('pk-min')) $('pk-min').oninput = function (e) { state.psPicker.minFmv = e.target.value; state.psPicker.page = 1; state.psPicker.selected = []; render(); };
      if ($('pk-max')) $('pk-max').oninput = function (e) { state.psPicker.maxFmv = e.target.value; state.psPicker.page = 1; state.psPicker.selected = []; render(); };
      if ($('pk-graded')) $('pk-graded').onchange = function (e) { state.psPicker.graded = e.target.value; if (e.target.value === 'RAW') state.psPicker.entity = 'ALL'; state.psPicker.selected = []; render(); };
      if ($('pk-entity')) $('pk-entity').onchange = function (e) { state.psPicker.entity = e.target.value; state.psPicker.selected = []; render(); };
      if ($('pk-psize')) $('pk-psize').onchange = function (e) { state.psPicker.pageSize = Number(e.target.value) || 10; state.psPicker.page = 1; state.psPicker.selected = []; render(); };
      if ($('pk-reset')) $('pk-reset').onclick = function () { state.psPicker = { open: true, q: '', minFmv: '', maxFmv: '', graded: 'ALL', entity: 'ALL', page: 1, pageSize: 10, selected: [] }; render(); };
      if ($('pk-clear')) $('pk-clear').onclick = function () { state.psPicker.selected = []; render(); };
      document.querySelectorAll('[data-pk-id]').forEach(function (chk) {
        chk.onchange = function () {
          var sid = chk.getAttribute('data-pk-id'), set = new Set(state.psPicker.selected);
          if (chk.checked) set.add(sid); else set.delete(sid);
          state.psPicker.selected = Array.from(set); render();
        };
      });
      if ($('pk-apply')) $('pk-apply').onclick = function () {
        var exist = new Set(pack.poolItems.map(function (it) { return it.sku_id; }));
        var tierCodes = pack.tiers.map(function (t) { return t.tier_code; });
        var fallback = tierCodes[tierCodes.length - 1] || 'BASE';
        var addedCount = 0;
        state.psPicker.selected.forEach(function (id) {
          if (exist.has(id)) return;
          var s = DATA.skus.find(function (x) { return x.id === id; });
          if (!s) return;
          pack.poolItems.push({ sku_id: s.id, tier_code: tierCodes.indexOf(s.tier) >= 0 ? s.tier : fallback });
          exist.add(id);
          addedCount += 1;
        });
        if (pack.allocMode !== 'CUSTOM_SKU') pack.skuWeightsMap = {};
        state.psPicker.open = false; state.psPicker.selected = [];
        pushToast('已安全追加 ' + addedCount + ' 张 SKU（已去重，原有奖池不受覆盖）。', 'ok');
        render();
      };
    }

    // Catalog events
    if ($('cat-tab-skus')) $('cat-tab-skus').onclick = function () { state.catalogTab = 'skus'; render(); };
    if ($('cat-tab-ips')) $('cat-tab-ips').onclick = function () { state.catalogTab = 'ips'; render(); };
    if ($('cat-btn-new')) $('cat-btn-new').onclick = function () { state.catalogTab = 'create-sku'; render(); };
    if ($('cat-back')) $('cat-back').onclick = function () { state.catalogTab = 'skus'; render(); };
    if ($('cat-cancel')) $('cat-cancel').onclick = function () { state.catalogTab = 'skus'; render(); };
    if ($('cat-regen')) $('cat-regen').onclick = function () { state.catalogDraft.sku_code = state.catalogDraft.ip_code + '-PSA10-SV4A-' + randCode(4); render(); };
    if ($('cat-add-img')) $('cat-add-img').onclick = function () { if (state.catalogDraft.media.length < 2) { state.catalogDraft.media.push(IMG_BASE + 'card-back-pokemon.png'); render(); } };
    document.querySelectorAll('[data-cat-del-img]').forEach(function (b) {
      b.onclick = function () { state.catalogDraft.media.splice(Number(b.getAttribute('data-cat-del-img')), 1); render(); };
    });
    if ($('cat-save')) $('cat-save').onclick = function () {
      var name = ($('cat-f-name') && $('cat-f-name').value.trim()) || '';
      var fmv = Number(($('cat-f-fmv') && $('cat-f-fmv').value) || 0);
      if (!name || fmv <= 0) { pushToast('请填写必填项：卡牌规范名称与初始核准 FMV！', 'err'); return; }
      DATA.skus.unshift({
        id: 'sku-' + Date.now().toString(36), sku_code: $('cat-f-code').value.trim(),
        ip_code: $('cat-f-ip').value, sku_type: $('cat-f-type').value, display_name: name, tier: fmv >= 1500 ? 'chase' : (fmv >= 350 ? 'epic' : (fmv >= 100 ? 'rare' : 'base')),
        grade_entity: $('cat-f-type').value === 'GRADED_CARD' ? $('cat-f-ent').value : '', grade_score: $('cat-f-type').value === 'GRADED_CARD' ? $('cat-f-score').value : '',
        print_lang: $('cat-f-lang').value, fmv_thb: fmv, oracle_usd: r2(fmv / 34.65), oracle_src: '人工核价', valid_until: '2027-01-31',
        stock_unalloc: 5, stock_alloc: 10, supply_mode: 'IN_VAULT', img: state.catalogDraft.media[0] || (IMG_BASE + 'raw-card-charizard.png'), certs: [],
      });
      state.catalogTab = 'skus'; pushToast('新建 SKU「' + name + '」已保存！', 'ok'); render();
    };
    document.querySelectorAll('[data-cat-price]').forEach(function (b) { b.onclick = function () { state.catalogPricingSkuId = b.getAttribute('data-cat-price'); render(); }; });
    if ($('pr-close')) $('pr-close').onclick = function () { state.catalogPricingSkuId = null; render(); };
    if ($('pr-cancel')) $('pr-cancel').onclick = function () { state.catalogPricingSkuId = null; render(); };
    if ($('pr-fill-ref')) $('pr-fill-ref').onclick = function () { var inp = $('pr-fmv-in'); if (inp) inp.value = $('pr-fill-ref').getAttribute('data-ref-val'); };
    if ($('pr-save')) $('pr-save').onclick = function () {
      var sku = DATA.skus.find(function (s) { return s.id === state.catalogPricingSkuId; });
      if (sku) { sku.fmv_thb = Math.max(1, Number($('pr-fmv-in').value) || sku.fmv_thb); sku.valid_until = $('pr-exp-in').value || sku.valid_until; }
      state.catalogPricingSkuId = null; pushToast('站点人工核价已更新！', 'ok'); render();
    };

    // Warehouse events
    if ($('wms-wh')) $('wms-wh').onchange = function (e) { state.wmsWhId = e.target.value; render(); };
    if ($('wms-refresh')) $('wms-refresh').onclick = function () { pushToast('已刷新主仓与库位数据（演示数据）', 'ok'); render(); };
    ['inventory', 'intake', 'bins', 'cert'].forEach(function (t) { var el = $('wms-t-' + t); if (el) el.onclick = function () { state.wmsTab = t; render(); }; });
    if ($('wms-in-start')) $('wms-in-start').onclick = function () { state.wmsInbound.editing = true; state.wmsInbound.ref = genWmsRef(state.wmsInbound.mode); state.wmsInbound.certs = []; state.wmsInbound.certDraft = ''; render(); };
    if ($('wms-in-regen')) $('wms-in-regen').onclick = function () { state.wmsInbound.ref = genWmsRef(state.wmsInbound.mode); render(); };
    if ($('wms-in-mode')) $('wms-in-mode').onchange = function (e) { state.wmsInbound.mode = e.target.value; state.wmsInbound.ref = genWmsRef(e.target.value); state.wmsInbound.certs = []; state.wmsInbound.certDraft = ''; render(); };
    if ($('wms-in-ref')) $('wms-in-ref').oninput = function (e) { state.wmsInbound.ref = e.target.value; };
    if ($('wms-in-bin')) $('wms-in-bin').onchange = function (e) { state.wmsInbound.binId = e.target.value; };
    if ($('wms-in-alloc')) $('wms-in-alloc').onchange = function (e) { state.wmsInbound.allocQty = Math.min(state.wmsInbound.qty, Math.max(0, Number(e.target.value) || 0)); render(); };
    if ($('wms-in-costcur')) $('wms-in-costcur').onchange = function (e) { state.wmsInbound.costCur = e.target.value; render(); };
    if ($('wms-in-cost')) $('wms-in-cost').oninput = function (e) { state.wmsInbound.unitCost = e.target.value; };
    if ($('wms-in-budgetcur')) $('wms-in-budgetcur').onchange = function (e) { state.wmsInbound.budgetCur = e.target.value; render(); };
    if ($('wms-in-budget')) $('wms-in-budget').oninput = function (e) { state.wmsInbound.maxBudget = e.target.value; };
    if ($('wms-in-cancel')) $('wms-in-cancel').onclick = function () { state.wmsInbound.editing = false; render(); };
    if ($('wms-cert-go')) $('wms-cert-go').onclick = function () {
      var no = ($('wms-cert-no') && $('wms-cert-no').value.trim()) || '';
      if (!no) { pushToast('请输入证书编号。', 'err'); return; }
      var hit = null;
      DATA.skus.forEach(function (s) { if (s.certs.indexOf(no) >= 0) hit = s; });
      state.wmsCertLookup.cert = no;
      state.wmsCertLookup.result = hit
        ? { ok: true, text: '已定位实物批次（SKU：' + hit.sku_code + ' ' + hit.display_name + '，存放库位：BIN-A01 未分配现货区，状态：在库完好）' }
        : { ok: false, text: '未找到证书编号 #' + no + '，请核对评级机构与编号是否正确（演示数据仅含目录内证号）。' };
      render();
    };
    if ($('wms-in-pick')) $('wms-in-pick').onclick = function () {
      state.skuPick = { open: true, target: 'wms-inbound', q: '', minFmv: '', maxFmv: '', graded: 'ALL', entity: 'ALL', mode: 'ALL', page: 1, pageSize: 10, selectedId: state.wmsInbound.skuId };
      render();
    };
    // 单选 SKU 选择弹窗事件（通用组件，按 target 写回业务字段）
    if ($('skp-close')) $('skp-close').onclick = function () { state.skuPick.open = false; render(); };
    if ($('skp-cancel')) $('skp-cancel').onclick = function () { state.skuPick.open = false; render(); };
    if ($('skp-q')) $('skp-q').oninput = function (e) { state.skuPick.q = e.target.value; state.skuPick.page = 1; render(); };
    if ($('skp-min')) $('skp-min').oninput = function (e) { state.skuPick.minFmv = e.target.value; state.skuPick.page = 1; render(); };
    if ($('skp-max')) $('skp-max').oninput = function (e) { state.skuPick.maxFmv = e.target.value; state.skuPick.page = 1; render(); };
    if ($('skp-graded')) $('skp-graded').onchange = function (e) { state.skuPick.graded = e.target.value; if (e.target.value === 'RAW') state.skuPick.entity = 'ALL'; render(); };
    if ($('skp-entity')) $('skp-entity').onchange = function (e) { state.skuPick.entity = e.target.value; render(); };
    if ($('skp-mode')) $('skp-mode').onchange = function (e) { state.skuPick.mode = e.target.value; state.skuPick.page = 1; render(); };
    if ($('skp-psize')) $('skp-psize').onchange = function (e) { state.skuPick.pageSize = Number(e.target.value) || 10; state.skuPick.page = 1; render(); };
    if ($('skp-prev')) $('skp-prev').onclick = function () { state.skuPick.page = Math.max(1, state.skuPick.page - 1); render(); };
    if ($('skp-next')) $('skp-next').onclick = function () { state.skuPick.page += 1; render(); };
    document.querySelectorAll('[data-skp-page]').forEach(function (b) { b.onclick = function () { state.skuPick.page = Number(b.getAttribute('data-skp-page')) || 1; render(); }; });
    if ($('skp-reset')) $('skp-reset').onclick = function () { var t = state.skuPick.target, sel = state.skuPick.selectedId; state.skuPick = { open: true, target: t, q: '', minFmv: '', maxFmv: '', graded: 'ALL', entity: 'ALL', mode: 'ALL', page: 1, pageSize: 10, selectedId: sel }; render(); };
    document.querySelectorAll('[data-skp-id]').forEach(function (r) { r.onchange = function () { state.skuPick.selectedId = r.getAttribute('data-skp-id'); render(); }; });
    if ($('skp-apply')) $('skp-apply').onclick = function () {
      var selId = state.skuPick.selectedId, target = state.skuPick.target;
      var sku = DATA.skus.find(function (s) { return s.id === selId; });
      if (!sku) { pushToast('请先在列表中选择一张 SKU。', 'err'); return; }
      if (target === 'wms-inbound') state.wmsInbound.skuId = selId;
      // 后续新场景在此追加：else if (target === 'xxx') state.yyy = selId;
      state.skuPick.open = false;
      pushToast('已选择 SKU「' + sku.display_name + '」', 'ok');
      render();
    };
    if ($('wms-in-qty')) $('wms-in-qty').onchange = function (e) { state.wmsInbound.qty = Math.max(1, Number(e.target.value) || 1); render(); };
    if ($('wms-cert-add')) $('wms-cert-add').onclick = function () {
      var val = ($('wms-cert-in') && $('wms-cert-in').value.trim()) || '';
      if (!val) return;
      if (state.wmsInbound.certs.indexOf(val) >= 0) { pushToast('该证书编号已存在，请勿重复录入。', 'err'); return; }
      state.wmsInbound.certs.push(val); state.wmsInbound.certDraft = ''; render();
    };
    document.querySelectorAll('[data-wms-del-cert]').forEach(function (b) { b.onclick = function () { state.wmsInbound.certs.splice(Number(b.getAttribute('data-wms-del-cert')), 1); render(); }; });
    if ($('wms-in-submit')) $('wms-in-submit').onclick = function () {
      var ib = state.wmsInbound;
      var sku = DATA.skus.find(function (s) { return s.id === ib.skuId; });
      if (!sku) { pushToast('请先选择商品 SKU。', 'err'); return; }
      if (ib.mode === 'SPOT') {
        if (!ib.unitCost) { pushToast('请填写单件采购原币成本。', 'err'); return; }
        if (sku.grade_entity && ib.certs.length !== ib.qty) { pushToast('评级卡入库要求证号数与件数一致（当前 ' + ib.certs.length + ' / ' + ib.qty + '）。', 'err'); return; }
        sku.stock_unalloc += ib.qty;
        ib.certs.forEach(function (c) { if (sku.certs.indexOf(c) < 0) sku.certs.push(c); });
        var alloc = Math.min(ib.allocQty, ib.qty);
        sku.stock_unalloc -= alloc; sku.stock_alloc += alloc;
        sku.supply_mode = 'IN_VAULT';
      } else {
        if (!ib.maxBudget) { pushToast('请填写单件最高采购预算。', 'err'); return; }
        sku.supply_mode = 'PREORDER_QUOTA';
      }
      state.wmsLastReceipt = { ref: ib.ref, qty: ib.qty, onHand: sku.stock_unalloc + sku.stock_alloc, unalloc: sku.stock_unalloc, pool: sku.stock_alloc };
      var modeTxt = ib.mode === 'SPOT' ? '现货入库' : '先挂配额建账';
      ib.editing = false; ib.certs = []; ib.certDraft = ''; ib.unitCost = ''; ib.maxBudget = ''; ib.allocQty = 0;
      pushToast(modeTxt + '成功（防重幂等键已自动生成），共 ' + state.wmsLastReceipt.qty + ' 件！', 'ok');
      render();
    };
    document.querySelectorAll('[data-wms-lots]').forEach(function (b) { b.onclick = function () { state.wmsLotsSkuId = b.getAttribute('data-wms-lots'); state.wmsLotsSearch = ''; render(); }; });
    if ($('lots-close')) $('lots-close').onclick = function () { state.wmsLotsSkuId = null; render(); };
    if ($('lots-ok')) $('lots-ok').onclick = function () { state.wmsLotsSkuId = null; render(); };
    if ($('lots-q')) $('lots-q').oninput = function (e) { state.wmsLotsSearch = e.target.value; render(); };
    document.querySelectorAll('[data-wms-tr]').forEach(function (b) {
      b.onclick = function () {
        var sid = b.getAttribute('data-wms-tr');
        var sku = DATA.skus.find(function (s) { return s.id === sid; });
        state.wmsTransferSkuId = sid;
        state.wmsTransferDir = (sku && sku.stock_unalloc > 0) ? 'ALLOCATE' : 'REVERSE';
        state.wmsTransferQty = 1; render();
      };
    });
    if ($('tr-close')) $('tr-close').onclick = function () { state.wmsTransferSkuId = null; render(); };
    if ($('tr-cancel')) $('tr-cancel').onclick = function () { state.wmsTransferSkuId = null; render(); };
    if ($('tr-dir')) $('tr-dir').onchange = function (e) { state.wmsTransferDir = e.target.value; };
    if ($('tr-qty')) $('tr-qty').onchange = function (e) { state.wmsTransferQty = Math.max(1, Number(e.target.value) || 1); };
    if ($('tr-submit')) $('tr-submit').onclick = function () {
      var sku = DATA.skus.find(function (s) { return s.id === state.wmsTransferSkuId; });
      var qty = Math.max(1, Number($('tr-qty').value) || 1), dir = $('tr-dir').value;
      if (dir === 'ALLOCATE') {
        if (sku.stock_unalloc < qty) { pushToast('主仓未分配余额不足（当前仅 ' + sku.stock_unalloc + ' 张）！', 'err'); return; }
        sku.stock_unalloc -= qty; sku.stock_alloc += qty;
      } else {
        if (sku.stock_alloc < qty) { pushToast('奖池已划拨余额不足（当前仅 ' + sku.stock_alloc + ' 张）！', 'err'); return; }
        sku.stock_alloc -= qty; sku.stock_unalloc += qty;
      }
      state.wmsTransferSkuId = null;
      pushToast('库存' + (dir === 'ALLOCATE' ? '划拨至奖池' : '退回主仓') + ' ' + qty + ' 张成功！', 'ok');
      render();
    };

    // S10.1 RBAC Management events
    document.querySelectorAll('[data-rbac-tab]').forEach(function (b) {
      b.onclick = function () { state.rbacTab = b.getAttribute('data-rbac-tab'); render(); };
    });
    if ($('rbac-op-search')) $('rbac-op-search').oninput = function (e) { state.rbacSearch = e.target.value; render(); };
    if ($('rbac-op-status')) $('rbac-op-status').onchange = function (e) { state.rbacStatusFilter = e.target.value; render(); };
    if ($('rbac-menu-search')) $('rbac-menu-search').oninput = function (e) { state.rbacMenuSearch = e.target.value; render(); };
    if ($('rbac-menu-type')) $('rbac-menu-type').onchange = function (e) { state.rbacMenuTypeFilter = e.target.value; render(); };

    if ($('rbac-op-create')) $('rbac-op-create').onclick = function () { state.rbacOpModal = { mode: 'create' }; render(); };
    document.querySelectorAll('[data-rbac-op-edit]').forEach(function (b) {
      b.onclick = function () { state.rbacOpModal = { mode: 'edit', opId: b.getAttribute('data-rbac-op-edit') }; render(); };
    });
    var closeOpModal = function () { state.rbacOpModal = null; render(); };
    if ($('rbac-op-close')) $('rbac-op-close').onclick = closeOpModal;
    if ($('rbac-op-cancel')) $('rbac-op-cancel').onclick = closeOpModal;
    var syncCreatePwdRules = function () {
      var box = $('rbac-f-pwd-rules');
      if (box) box.innerHTML = renderPwdRulesHtml(($('rbac-f-pwd') && $('rbac-f-pwd').value) || '', ($('rbac-f-user') && $('rbac-f-user').value) || '');
    };
    if ($('rbac-f-pwd')) $('rbac-f-pwd').oninput = syncCreatePwdRules;
    if ($('rbac-f-user')) $('rbac-f-user').oninput = syncCreatePwdRules;
    if ($('rbac-f-genpwd')) $('rbac-f-genpwd').onclick = function () {
      var p = genStrongPassword();
      if ($('rbac-f-pwd')) $('rbac-f-pwd').value = p;
      if ($('rbac-f-pwd2')) $('rbac-f-pwd2').value = p;
      syncCreatePwdRules();
      pushToast('已生成符合策略的强密码并填入确认框，请妥善保存。', 'ok');
    };
    if ($('rbac-op-save')) $('rbac-op-save').onclick = function () {
      var modal = state.rbacOpModal;
      if (!modal) return;
      var name = ($('rbac-f-name') && $('rbac-f-name').value.trim()) || '';
      var isSuper = !!($('rbac-f-super') && $('rbac-f-super').checked);
      var roles = Array.prototype.slice.call(document.querySelectorAll('input[name="rbac-f-role"]:checked')).map(function (c) { return c.value; });
      var sites = Array.prototype.slice.call(document.querySelectorAll('input[name="rbac-f-site"]:checked')).map(function (c) { return c.value; });
      if (!name) { pushToast('请填写管理员展示名称。', 'err'); return; }
      if (modal.mode === 'create') {
        var user = ($('rbac-f-user') && $('rbac-f-user').value.trim()) || '';
        var pwd = ($('rbac-f-pwd') && $('rbac-f-pwd').value) || '';
        var pwd2 = ($('rbac-f-pwd2') && $('rbac-f-pwd2').value) || '';
        if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(user)) { pushToast('用户名须为 3~32 位字母/数字/下划线。', 'err'); return; }
        if (DATA.operators.some(function (o) { return o.username.toLowerCase() === user.toLowerCase(); })) { pushToast('该用户名已存在，请更换。', 'err'); return; }
        if (!evalPasswordPolicy(pwd, user).valid) { pushToast('密码未满足强密码策略（含大小写字母/数字/符号、≥10 位且非弱密码/不含用户名）。', 'err'); return; }
        if (pwd !== pwd2) { pushToast('两次输入的密码不一致。', 'err'); return; }
        DATA.operators.unshift({
          id: String(10005 + Math.floor(Math.random() * 8000)),
          username: user, display_name: name, status: 'ACTIVE',
          is_super_admin: isSuper, allowed_sites: isSuper ? ['*'] : sites,
          role_codes: roles, preferred_locale: 'zh-Hans', last_login_at: '从未登录', is_self: false,
        });
        state.rbacOpModal = null;
        pushToast('管理员「' + user + '」创建成功（已写入审计日志，密码以 Argon2id 哈希存库）。', 'ok');
        render();
      } else {
        var target = DATA.operators.find(function (x) { return x.id === modal.opId; });
        if (!target) return;
        if (target.is_super_admin && !isSuper && countActiveSuperAdmins() <= 1) { pushToast('禁止取消系统最后一个活跃超级管理员的超管身份。', 'err'); return; }
        target.display_name = name;
        target.is_super_admin = isSuper;
        target.role_codes = roles;
        target.allowed_sites = isSuper ? ['*'] : sites;
        state.rbacOpModal = null;
        pushToast('已更新「' + target.username + '」的角色与授权站点（下次请求实时生效）。', 'ok');
        render();
      }
    };

    document.querySelectorAll('[data-rbac-op-reset]').forEach(function (b) {
      b.onclick = function () { state.rbacResetModal = { opId: b.getAttribute('data-rbac-op-reset') }; render(); };
    });
    var closeRst = function () { state.rbacResetModal = null; render(); };
    if ($('rbac-rst-close')) $('rbac-rst-close').onclick = closeRst;
    if ($('rbac-rst-cancel')) $('rbac-rst-cancel').onclick = closeRst;
    var syncRstRules = function () {
      var target = state.rbacResetModal && DATA.operators.find(function (x) { return x.id === state.rbacResetModal.opId; });
      var box = $('rbac-rst-pwd-rules');
      if (box) box.innerHTML = renderPwdRulesHtml(($('rbac-rst-pwd') && $('rbac-rst-pwd').value) || '', target ? target.username : '');
    };
    if ($('rbac-rst-pwd')) $('rbac-rst-pwd').oninput = syncRstRules;
    if ($('rbac-rst-genpwd')) $('rbac-rst-genpwd').onclick = function () {
      var p = genStrongPassword();
      if ($('rbac-rst-pwd')) $('rbac-rst-pwd').value = p;
      if ($('rbac-rst-pwd2')) $('rbac-rst-pwd2').value = p;
      syncRstRules();
      pushToast('已生成合规新密码并填入确认框。', 'ok');
    };
    if ($('rbac-rst-save')) $('rbac-rst-save').onclick = function () {
      var target = state.rbacResetModal && DATA.operators.find(function (x) { return x.id === state.rbacResetModal.opId; });
      if (!target) return;
      var p1 = ($('rbac-rst-pwd') && $('rbac-rst-pwd').value) || '';
      var p2 = ($('rbac-rst-pwd2') && $('rbac-rst-pwd2').value) || '';
      if (!evalPasswordPolicy(p1, target.username).valid) { pushToast('新密码未满足强密码策略，禁止提交弱密码。', 'err'); return; }
      if (p1 !== p2) { pushToast('两次输入的新密码不一致。', 'err'); return; }
      state.rbacResetModal = null;
      askConfirm({
        tone: 'danger', danger: true,
        title: '确认重置「' + target.username + '」的密码？',
        message: '操作成功后将立即吊销该账号全部活跃会话（revoked_reason=PASSWORD_RESET），员工须使用新密码重新登录。',
        detail: '提示：仅记录脱敏审计事件（OPERATOR_RESET_PWD），绝不记录明文密码或哈希。',
        okText: '确认重置',
        onOk: function () { pushToast('已重置「' + target.username + '」密码并强制踢出全部在线会话！', 'ok'); render(); },
      });
    };

    document.querySelectorAll('[data-rbac-op-toggle]').forEach(function (b) {
      b.onclick = function () {
        var target = DATA.operators.find(function (x) { return x.id === b.getAttribute('data-rbac-op-toggle'); });
        if (!target) return;
        if (target.is_self) { pushToast('安全拦截：禁止停用当前登录者本人账号。', 'err'); return; }
        var disabling = target.status === 'ACTIVE';
        if (disabling && target.is_super_admin && countActiveSuperAdmins() <= 1) {
          pushToast('安全拦截：禁止停用系统最后一个活跃超级管理员。', 'err'); return;
        }
        askConfirm({
          tone: disabling ? 'danger' : 'primary', danger: disabling,
          title: disabling ? '确认停用账号「' + target.username + '」？' : '确认重新启用账号「' + target.username + '」？',
          message: disabling
            ? '适用于员工离职或调岗：停用后将秒级吊销「' + target.display_name + '」的全部在线会话，无法再登录或审批双签。'
            : '启用后不自动恢复历史会话，该账号须凭原密码或重置后重新登录。',
          okText: disabling ? '确认停用并踢出' : '确认启用',
          onOk: function () {
            target.status = disabling ? 'DISABLED' : 'ACTIVE';
            pushToast((disabling ? '已停用并吊销会话：' : '已重新启用：') + target.username, disabling ? 'warn' : 'ok');
            render();
          },
        });
      };
    });

    if ($('rbac-role-create')) $('rbac-role-create').onclick = function () { state.rbacRoleModal = { mode: 'create' }; render(); };
    document.querySelectorAll('[data-rbac-role-edit]').forEach(function (b) {
      b.onclick = function () { state.rbacRoleModal = { mode: 'edit', roleId: b.getAttribute('data-rbac-role-edit') }; render(); };
    });
    var closeRoleModal = function () { state.rbacRoleModal = null; render(); };
    if ($('rbac-role-close')) $('rbac-role-close').onclick = closeRoleModal;
    if ($('rbac-role-cancel')) $('rbac-role-cancel').onclick = closeRoleModal;
    if ($('rbac-role-save')) $('rbac-role-save').onclick = function () {
      var m = state.rbacRoleModal; if (!m) return;
      var name = ($('rbac-rf-name') && $('rbac-rf-name').value.trim()) || '';
      var desc = ($('rbac-rf-desc') && $('rbac-rf-desc').value.trim()) || '';
      if (!name) { pushToast('请填写角色名称。', 'err'); return; }
      if (m.mode === 'create') {
        var code = (($('rbac-rf-code') && $('rbac-rf-code').value.trim()) || '').toUpperCase();
        if (!/^[A-Z][A-Z0-9_]{2,40}$/.test(code)) { pushToast('角色编码须为大写字母/数字/下划线（3~41 位）。', 'err'); return; }
        if (DATA.roles.some(function (r) { return r.role_code === code; })) { pushToast('该角色编码已存在。', 'err'); return; }
        DATA.roles.push({ id: String(1010 + DATA.roles.length), role_code: code, role_name: name, description: desc || '自定义角色', is_enabled: true, builtin: false, menu_ids: [] });
        pushToast('新建角色「' + code + '」成功！请点击「分配菜单/权限」授权。', 'ok');
      } else {
        var r = DATA.roles.find(function (x) { return x.id === m.roleId; });
        if (r) { r.role_name = name; r.description = desc; }
        pushToast('角色信息已更新。', 'ok');
      }
      state.rbacRoleModal = null; render();
    };
    document.querySelectorAll('[data-rbac-role-perm]').forEach(function (b) {
      b.onclick = function () {
        state.rbacRolePermModal = { roleId: b.getAttribute('data-rbac-role-perm') };
        state.rbacRpSearch = '';
        state.rbacRpCollapsed = {};
        render();
      };
    });
    var closeRp = function () { state.rbacRolePermModal = null; state.rbacRpSearch = ''; state.rbacRpCollapsed = {}; render(); };
    if ($('rbac-rp-q')) $('rbac-rp-q').oninput = function (e) { state.rbacRpSearch = e.target.value; render(); };
    document.querySelectorAll('[data-rbac-rp-toggle]').forEach(function (b) {
      b.onclick = function (e) {
        e.preventDefault();
        var id = b.getAttribute('data-rbac-rp-toggle');
        state.rbacRpCollapsed[id] = !state.rbacRpCollapsed[id];
        render();
      };
    });
    if ($('rbac-rp-expand')) $('rbac-rp-expand').onclick = function () { state.rbacRpCollapsed = {}; render(); };
    if ($('rbac-rp-collapse')) $('rbac-rp-collapse').onclick = function () {
      var c = {};
      DATA.sysMenus.forEach(function (m) {
        if ((m.menu_type === 'DIR' || m.menu_type === 'MENU') && DATA.sysMenus.some(function (k) { return k.parent_id === m.id; })) c[m.id] = true;
      });
      state.rbacRpCollapsed = c;
      render();
    };
    if ($('rbac-rp-close')) $('rbac-rp-close').onclick = closeRp;
    if ($('rbac-rp-cancel')) $('rbac-rp-cancel').onclick = closeRp;
    if ($('rbac-rp-save')) $('rbac-rp-save').onclick = function () {
      var r = state.rbacRolePermModal && DATA.roles.find(function (x) { return x.id === state.rbacRolePermModal.roleId; });
      if (!r || r.builtin) return;
      var ids = Array.prototype.slice.call(document.querySelectorAll('input[name="rbac-rp-menu"]:checked')).map(function (c) { return c.value; });
      r.menu_ids = ids;
      state.rbacRolePermModal = null;
      pushToast('已更新角色「' + r.role_code + '」的 ' + ids.length + ' 项菜单/权限授权（在线账号实时生效）。', 'ok');
      render();
    };
    document.querySelectorAll('[data-rbac-role-toggle]').forEach(function (b) {
      b.onclick = function () {
        var r = DATA.roles.find(function (x) { return x.id === b.getAttribute('data-rbac-role-toggle'); });
        if (!r || r.builtin) return;
        askConfirm({
          tone: r.is_enabled ? 'danger' : 'primary', danger: r.is_enabled,
          title: (r.is_enabled ? '确认停用角色「' : '确认启用角色「') + r.role_name + '」？',
          message: r.is_enabled ? '停用后，拥有该角色的管理员将不再继承其菜单与接口权限。' : '启用后，关联管理员将恢复继承该角色权限。',
          okText: r.is_enabled ? '确认停用' : '确认启用',
          onOk: function () { r.is_enabled = !r.is_enabled; pushToast('角色状态已更新：' + r.role_code, 'ok'); render(); },
        });
      };
    });
    document.querySelectorAll('[data-rbac-menu-toggle]').forEach(function (b) {
      b.onclick = function () {
        var m = DATA.sysMenus.find(function (x) { return x.id === b.getAttribute('data-rbac-menu-toggle'); });
        if (!m || m.protected) return;
        askConfirm({
          tone: m.enabled ? 'danger' : 'primary', danger: m.enabled,
          title: (m.enabled ? '确认停用菜单节点「' : '确认启用菜单节点「') + m.title_zh + '」？',
          message: m.enabled ? '停用后所有非超管角色将隐藏该菜单或失去对应权限点。' : '启用后已授权角色将重新可见。',
          okText: m.enabled ? '确认停用' : '确认启用',
          onOk: function () { m.enabled = !m.enabled; pushToast('菜单节点状态已更新：' + m.menu_code, 'ok'); render(); },
        });
      };
    });
  }

  setInterval(function () {
    var dialog = state.confirmDialog;
    if (dialog && dialog.expiresAt && Date.now() >= dialog.expiresAt) dialog.onExpire();
    var el = document.getElementById('demo-utc');
    if (el) el.textContent = 'UTC ' + utcStr();
  }, 1000);

  render();
})();

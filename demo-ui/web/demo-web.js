/* Luckplay C-End Web Portal — Code-Aligned Standalone Prototype
 * Strictly aligned with luckplay-web React codebase (theme.css + ShellLayout + Lobby + PackDetail + AccountDrawer).
 * Highlights per-SKU exact probability & hides tier aggregate probabilities for user review.
 * Zero admin entries; works offline via file:// or http://.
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
  function fmtNum(n) { return Number(n || 0).toLocaleString('en-US'); }
  function fmtMoney(v) { return '฿' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  var I18N = {
    'zh-Hans': {
      packs: '卡包', vault: '藏品库', rewards: '福利', topUp: '充值',
      hotPacks: '精选典藏卡包', sortPopular: '排序：热门优先', sortPriceAsc: '价格：从低到高', sortPriceDesc: '价格：从高到低',
      fairness: '公平验真', allIps: '全部 IP', allModes: '全部模式', vending: '无限抽池', oripa: '有限赏池',
      top24h: '24H 顶级命中', livePulls: '实时开包动态', liveRealOnly: '真实开包',
      howTitle: '如何透明开包与履约',
      s1t: '挑选实体 TCG 卡包', s1d: '每张入池卡牌公开核准 FMV 与单 SKU 精确 1 亿票段概率。',
      s2t: '公平验真', s2d: '通过拆卡编号核对开奖票号和抽到的卡，无需额外设置。',
      s3t: '藏品自由处置', s3d: '抽中即入库，随时 90% 卖回余额、85% 现金折现或合箱包邮寄送。',
      faqTitle: '常见问题 FAQ', backLobby: '返回卡包大厅',
      oddsTitle: '奖池单卡精确概率明细', ticketTable: '查看票段表',
      openPack: '立即开包', demoTry: '免费试抽体验', demoNote: '免费试抽不扣余额、不入库，与实抽共享同一套 1 亿票段概率表。',
      drawerAccount: '我的账户', walletBal: '可用余额', deposit: '充值', cashout: '藏品折现',
      orders: '订单与开包记录', payouts: '提现收款方式', addresses: '收货地址簿',
      theme: '外观主题', signOut: '退出登录',
      notifs: '消息通知', markAllRead: '全部已读', clearAll: '清空已读',
    },
    'zh-Hant': {
      packs: '卡包', vault: '收藏庫', rewards: '福利', topUp: '儲值',
      hotPacks: '精選典藏卡包', sortPopular: '排序：熱門優先', sortPriceAsc: '價格：由低到高', sortPriceDesc: '價格：由高到低',
      fairness: '公平驗真', allIps: '全部 IP', allModes: '全部模式', vending: '無限抽池', oripa: '有限賞池',
      top24h: '24H 頂級命中', livePulls: '即時開包動態', liveRealOnly: '真實開包',
      howTitle: '如何透明開包與履約',
      s1t: '挑選實體 TCG 卡包', s1d: '每張入池卡牌公開核准 FMV 與單 SKU 精確 1 億票段機率。',
      s2t: '100% 離線公平驗真', s2d: '開包前鎖定伺服器種子雜湊與卡池 PoolHash，隨時複算校驗。',
      s3t: '藏品自由處置', s3d: '抽中即入庫，隨時 90% 賣回餘額、85% 現金折現或合箱寄送。',
      faqTitle: '常見問題 FAQ', backLobby: '返回卡包大廳',
      oddsTitle: '獎池單卡精確機率明細', ticketTable: '查看票段表',
      openPack: '立即開包', demoTry: '免費試抽體驗', demoNote: '免費試抽不扣餘額、不入庫，與實抽共享同一套 1 億票段機率表。',
      drawerAccount: '我的帳戶', walletBal: '可用餘額', deposit: '儲值', cashout: '藏品折現',
      orders: '訂單與開包紀錄', payouts: '提現收款方式', addresses: '收貨地址簿',
      theme: '外觀主題', signOut: '登出',
      notifs: '消息通知', markAllRead: '全部已讀', clearAll: '清空已讀',
    },
    en: {
      packs: 'Packs', vault: 'Vault', rewards: 'Rewards', topUp: 'Top Up',
      hotPacks: 'Featured Collector Packs', sortPopular: 'Sort: Popular', sortPriceAsc: 'Price: Low to High', sortPriceDesc: 'Price: High to Low',
      fairness: 'Provably Fair', allIps: 'All IPs', allModes: 'All Modes', vending: 'Vending Pool', oripa: 'Oripa Box',
      top24h: 'Top 24H Hits', livePulls: 'Live Pulls', liveRealOnly: 'Real Opens',
      howTitle: 'How Luckplay Works',
      s1t: 'Pick Verified TCG Packs', s1d: 'Every card publishes its audited FMV and exact per-SKU odds across 100M tickets.',
      s2t: 'Provably Fair 1e8 Verification', s2d: 'Server seed hash and PoolHash are locked before every pull for offline verification.',
      s3t: 'Keep, Sell Back, Cash Out or Ship', s3d: 'Instant 90% credit buyback, 85% cashout, or insured slab shipping anytime.',
      faqTitle: 'Frequently Asked Questions', backLobby: 'Back to Packs',
      oddsTitle: 'What\'s Inside · Per-SKU Exact Odds', ticketTable: 'Ticket Table',
      openPack: 'Open Pack', demoTry: 'Free Demo Try', demoNote: 'Demo mode uses the exact same 100M ticket pool with zero balance charge.',
      drawerAccount: 'Account', walletBal: 'Playable Balance', deposit: 'Deposit', cashout: 'Cashout',
      orders: 'Orders & Pull History', payouts: 'Payout Accounts', addresses: 'Shipping Addresses',
      theme: 'Appearance', signOut: 'Sign Out',
      notifs: 'Notifications', markAllRead: 'Mark All Read', clearAll: 'Clear Read',
    },
    th: {
      packs: 'แพ็กการ์ด', vault: 'คลังการ์ด', rewards: 'รางวัล', topUp: 'เติมเงิน',
      hotPacks: 'แพ็กสะสมยอดนิยม', sortPopular: 'เรียงตาม: ยอดนิยม', sortPriceAsc: 'ราคา: ต่ำไปสูง', sortPriceDesc: 'ราคา: สูงไปต่ำ',
      fairness: 'ตรวจผลยุติธรรม', allIps: 'ทุก IP', allModes: 'ทุกโหมด', vending: 'สุ่มไม่จำกัด', oripa: 'ตู้จำกัดจำนวน',
      top24h: 'การ์ดแรร์ 24 ชม.', livePulls: 'เปิดแพ็กแบบเรียลไทม์', liveRealOnly: 'ผลจริงเท่านั้น',
      howTitle: 'วิธีเปิดซองและรับการ์ดจริง',
      s1t: 'เลือกแพ็ก TCG แท้', s1d: 'เปิดเผย FMV และโอกาสของการ์ดแต่ละใบอย่างแม่นยำจาก 100 ล้านหมายเลข',
      s2t: 'ตรวจสอบผลได้ 100%', s2d: 'ล็อกแฮชเซิร์ฟเวอร์และ PoolHash ล่วงหน้าก่อนเปิดทุกครั้ง',
      s3t: 'เก็บ ขายคืน ถอนเงิน หรือจัดส่ง', s3d: 'ขายคืนเครดิต 90% ถอนเงินสด 85% หรือสั่งส่งการ์ดจริงถึงบ้านได้ทุกเมื่อ',
      faqTitle: 'คำถามที่พบบ่อย FAQ', backLobby: 'กลับไปหน้าแพ็กการ์ด',
      oddsTitle: 'รายการการ์ดและโอกาสแต่ละใบ', ticketTable: 'ตารางช่วงหมายเลข',
      openPack: 'เปิดแพ็กเลย', demoTry: 'ทดลองเปิดฟรี', demoNote: 'โหมดทดลองใช้ตาราง 100 ล้านหมายเลขเดียวกันโดยไม่หักยอดเงิน',
      drawerAccount: 'บัญชีของฉัน', walletBal: 'ยอดเงินคงเหลือ', deposit: 'เติมเงิน', cashout: 'ถอนเงินจากการ์ด',
      orders: 'ประวัติเปิดแพ็กและคำสั่งซื้อ', payouts: 'บัญชีรับเงิน', addresses: 'ที่อยู่จัดส่ง',
      theme: 'ธีมหน้าจอ', signOut: 'ออกจากระบบ',
      notifs: 'การแจ้งเตือน', markAllRead: 'อ่านทั้งหมด', clearAll: 'ล้างที่อ่านแล้ว',
    },
  };

  function tr(key) {
    var d = I18N[state.locale] || I18N.en;
    return d[key] || I18N.en[key] || key;
  }

  // Matches real GET /api/v1/public/ips (PKM & OP seeded with 4 langs; OTHER has en + zh-Hans -> falls back to EN on Thai)
  var PUBLIC_IPS = [
    { ip_code: 'PKM', name_en: 'Pokémon', name_i18n: { en: 'Pokémon', th: 'โปเกมอน', 'zh-Hans': '宝可梦', 'zh-Hant': '寶可夢' } },
    { ip_code: 'OP', name_en: 'One Piece', name_i18n: { en: 'One Piece', th: 'วันพีซ', 'zh-Hans': '海贼王', 'zh-Hant': '航海王' } },
    { ip_code: 'OTHER', name_en: 'Other', name_i18n: { en: 'Other', 'zh-Hans': '其他' } },
  ];

  function resolveIpLabel(code) {
    var ip = PUBLIC_IPS.find(function (x) { return x.ip_code === code; });
    if (!ip) return code;
    return (ip.name_i18n && ip.name_i18n[state.locale]) || ip.name_en || code;
  }

  var SKUS = {
    s1: { id: 's1', code: 'PKM-PSA10-S6A-095', name: 'PSA 10 Umbreon VMAX Alt #095', ip: 'PKM', tier: 'chase', rank: 3, fmv: 2600, year: 2021, grade: 'PSA 10 · GEM MT', rarity: 'Alt Art', type: '评级卡 · PSA 10', img: IMG_BASE + 'raw-card-umbreon.png' },
    s2: { id: 's2', code: 'PKM-PSA10-SVP-085', name: 'PSA 10 Pikachu Grey Felt Hat', ip: 'PKM', tier: 'chase', rank: 3, fmv: 1850, year: 2023, grade: 'PSA 10 · GEM MT', rarity: 'Promo', type: '评级卡 · PSA 10', img: IMG_BASE + 'raw-card-felt-hat.png' },
    s3: { id: 's3', code: 'PKM-PSA10-S12-110', name: 'PSA 10 Lugia V Alt #110', ip: 'PKM', tier: 'chase', rank: 3, fmv: 1680, year: 2022, grade: 'PSA 10 · GEM MT', rarity: 'Alt Art', type: '评级卡 · PSA 10', img: IMG_BASE + 'raw-card-lugia.png' },
    s4: { id: 's4', code: 'PKM-CGC10-SV4A-347', name: 'CGC 10 Mew ex SAR #347', ip: 'PKM', tier: 'epic', rank: 2, fmv: 690, year: 2023, grade: 'CGC 10 · PRISTINE', rarity: 'SAR', type: '评级卡 · CGC 10', img: IMG_BASE + 'raw-card-mew.png' },
    s5: { id: 's5', code: 'PKM-PSA10-SV4A-349', name: 'PSA 10 Charizard ex SAR #349', ip: 'PKM', tier: 'epic', rank: 2, fmv: 540, year: 2023, grade: 'PSA 10 · GEM MT', rarity: 'SAR', type: '评级卡 · PSA 10', img: IMG_BASE + 'raw-card-charizard.png' },
    s6: { id: 's6', code: 'PKM-PSA9-SV2A-169', name: 'PSA 9 Charmeleon AR #169', ip: 'PKM', tier: 'epic', rank: 2, fmv: 380, year: 2023, grade: 'PSA 9 · MINT', rarity: 'AR', type: '评级卡 · PSA 9', img: IMG_BASE + 'raw-card-charmeleon.png' },
    s7: { id: 's7', code: 'PKM-RAW-S12A-221', name: 'Mewtwo VSTAR SAR (Raw NM)', ip: 'PKM', tier: 'rare', rank: 1, fmv: 145, year: 2022, grade: '裸卡 · 流通品相', rarity: 'SAR', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-mewtwo.png' },
    s8: { id: 's8', code: 'PKM-RAW-S8B-245', name: 'Umbreon VMAX CSR (Raw NM)', ip: 'PKM', tier: 'rare', rank: 1, fmv: 115, year: 2021, grade: '裸卡 · 流通品相', rarity: 'CSR', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-umbreon-csr.png' },
    s9: { id: 's9', code: 'PKM-RAW-SV2A-173', name: 'Pikachu 151 AR (Raw NM)', ip: 'PKM', tier: 'base', rank: 0, fmv: 48, year: 2023, grade: '裸卡 · 流通品相', rarity: 'AR', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-pikachu151.png' },
    s10: { id: 's10', code: 'PKM-RAW-SV5A-078', name: 'Eevee Crimson Haze AR (Raw NM)', ip: 'PKM', tier: 'base', rank: 0, fmv: 42, year: 2024, grade: '裸卡 · 流通品相', rarity: 'AR', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-eevee.png' },
    s11: { id: 's11', code: 'OP-BGS95-OP05-119', name: 'BGS 9.5 Gear 5 Luffy Manga', ip: 'OP', tier: 'chase', rank: 3, fmv: 3200, year: 2023, grade: 'BGS 9.5 · GEM MT', rarity: 'Manga', type: '评级卡 · BGS 9.5', img: IMG_BASE + 'raw-card-manga.png' },
    s12: { id: 's12', code: 'OP-PSA10-OP01-120', name: 'PSA 10 Shanks Manga OP-01', ip: 'OP', tier: 'chase', rank: 3, fmv: 2890, year: 2022, grade: 'PSA 10 · GEM MT', rarity: 'Manga', type: '评级卡 · PSA 10', img: IMG_BASE + 'raw-card-shanks.png' },
    s13: { id: 's13', code: 'OP-PSA10-OP01-016', name: 'PSA 10 Nami Alt Art OP01-016', ip: 'OP', tier: 'epic', rank: 2, fmv: 620, year: 2022, grade: 'PSA 10 · GEM MT', rarity: 'Alt Art', type: '评级卡 · PSA 10', img: IMG_BASE + 'raw-card-nami.png' },
    s14: { id: 's14', code: 'OP-RAW-OP05-098', name: 'Enel SP Alt Art (Raw NM)', ip: 'OP', tier: 'rare', rank: 1, fmv: 160, year: 2023, grade: '裸卡 · 流通品相', rarity: 'SP', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-enel.png' },
    s15: { id: 's15', code: 'OP-RAW-OP01-025', name: 'Roronoa Zoro SR (Raw NM)', ip: 'OP', tier: 'base', rank: 0, fmv: 55, year: 2022, grade: '裸卡 · 流通品相', rarity: 'SR', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-zoro.png' },
    s16: { id: 's16', code: 'OP-RAW-EB01-006', name: 'Tony Tony Chopper SR (Raw NM)', ip: 'OP', tier: 'base', rank: 0, fmv: 46, year: 2024, grade: '裸卡 · 流通品相', rarity: 'SR', type: '裸卡 · NM', img: IMG_BASE + 'raw-card-chopper.png' },
  };

  function buildEqualSplitPool(entries) {
    // entries: [{ skuId, w1e8 }] summing to 100,000,000
    var cur = 1;
    return entries.map(function (e) {
      var sku = SKUS[e.skuId];
      var start = cur, end = cur + e.w1e8 - 1;
      cur = end + 1;
      return { sku: sku, w1e8: e.w1e8, pctStr: (e.w1e8 / 1000000).toFixed(4) + '%', start: start, end: end };
    });
  }

  var PACKS = [
    {
      id: 'pack-crown-chase', name: 'Crown Chase Gold', ip: 'PKM', mode: 'VENDING', price: 95,
      version: 14, poolHash: 'a94f3c8e72d10b4c5e91f8a2c3d4e5f6', tag: 'PSA 10 Chase',
      cover: IMG_BASE + 'cut-pack-crown-gold.png', pulls: 1428,
      // Equal split inside each tier (3 Chase @ 0.1000%, 3 Epic @ 0.8000%, 2 Rare @ 6.0000%, 2 Base @ 42.6500%)
      pool: buildEqualSplitPool([
        { skuId: 's1', w1e8: 100000 }, { skuId: 's2', w1e8: 100000 }, { skuId: 's3', w1e8: 100000 },
        { skuId: 's4', w1e8: 800000 }, { skuId: 's5', w1e8: 800000 }, { skuId: 's6', w1e8: 800000 },
        { skuId: 's7', w1e8: 6000000 }, { skuId: 's8', w1e8: 6000000 },
        { skuId: 's9', w1e8: 42650000 }, { skuId: 's10', w1e8: 42650000 },
      ]),
    },
    {
      id: 'pack-pkm-starter', name: 'Pokémon Raw & Graded', ip: 'PKM', mode: 'VENDING', price: 75,
      version: 8, poolHash: '7b2e19c408f3d6a1b5c9e0f2a3b4c5d6', tag: '热门入门',
      cover: IMG_BASE + 'cut-pack-pkm-silver.png', pulls: 3190,
      pool: buildEqualSplitPool([
        { skuId: 's2', w1e8: 200000 },
        { skuId: 's4', w1e8: 900000 }, { skuId: 's5', w1e8: 900000 },
        { skuId: 's7', w1e8: 5000000 }, { skuId: 's8', w1e8: 5000000 },
        { skuId: 's9', w1e8: 44000000 }, { skuId: 's10', w1e8: 44000000 },
      ]),
    },
    {
      id: 'pack-op-yonko', name: 'One Piece Yonko Manga', ip: 'OP', mode: 'VENDING', price: 110,
      version: 6, poolHash: '3d91a5f082c7b1e4d6a8c0f3b2e1d9a4', tag: 'Manga Chase',
      cover: IMG_BASE + 'cut-pack-onepiece-crimson.png', pulls: 892,
      pool: buildEqualSplitPool([
        { skuId: 's11', w1e8: 150000 }, { skuId: 's12', w1e8: 150000 },
        { skuId: 's13', w1e8: 2500000 },
        { skuId: 's14', w1e8: 12200000 },
        { skuId: 's15', w1e8: 42500000 }, { skuId: 's16', w1e8: 42500000 },
      ]),
    },
  ];

  var BANNERS = [
    { id: 'bn-1', img: IMG_BASE + 'hero-banner.webp', title: 'Crown Chase Gold · 单卡精确概率全公开', sub: 'PSA 10 Umbreon VMAX / 灰毡帽皮卡丘领衔，1 亿票段独立验真', packId: 'pack-crown-chase' },
    { id: 'bn-2', img: IMG_BASE + 'hero-banner.webp', title: 'One Piece Yonko Manga 赏池热卖中', sub: 'BGS 9.5 五档路飞漫画卡 · 抽中即入藏品库，支持 85% 秒折现', packId: 'pack-op-yonko' },
  ];

  var TOP_HITS = [
    { id: 'th-1', sku: SKUS.s11, uid: 'u_9f2a', packId: 'pack-op-yonko', packName: 'One Piece Yonko Manga' },
    { id: 'th-2', sku: SKUS.s1, uid: 'u_7c14', packId: 'pack-crown-chase', packName: 'Crown Chase Gold' },
    { id: 'th-3', sku: SKUS.s2, uid: 'u_4b81', packId: 'pack-crown-chase', packName: 'Crown Chase Gold' },
  ];

  var LIVE_PULLS = [
    { id: 'lv-1', sku: SKUS.s2, uid: 'u_6k31', packId: 'pack-crown-chase', packName: 'Crown Chase Gold' },
    { id: 'lv-2', sku: SKUS.s5, uid: 'u_3d19', packId: 'pack-crown-chase', packName: 'Crown Chase Gold' },
    { id: 'lv-3', sku: SKUS.s12, uid: 'u_2m90', packId: 'pack-op-yonko', packName: 'One Piece Yonko Manga' },
    { id: 'lv-4', sku: SKUS.s4, uid: 'u_8a02', packId: 'pack-pkm-starter', packName: 'Pokémon Raw & Graded' },
    { id: 'lv-5', sku: SKUS.s7, uid: 'u_5c44', packId: 'pack-pkm-starter', packName: 'Pokémon Raw & Graded' },
  ];

  var FAQS = [
    { q: '为什么卡包页面只展示每张卡的精确概率？', a: '平台主打透明的单 SKU 概率机制：奖池内每一张入池卡牌都对应唯一的 1 亿票段区间与 4 位小数精确概率，不以模糊的档位汇总混淆视线。' },
    { q: '如何验证开包结果？', a: '在订单的「拆卡记录」中点击「公平验真」，确认拆卡编号后点击「去验证」。浏览器会核对平台承诺、票号和商品。个人随机码已自动设置，无需手动修改。' },
    { q: '抽中的卡牌支持哪些处置方式？', a: '卡牌进入您的藏品库后，可随时选择：1) 保留收藏；2) 90% FMV 一键卖回游戏余额；3) 85% FMV 折现提现至泰国银行卡/USDT；4) 申请合箱保价寄送实体卡。' },
    { q: '为什么先挂配额卡也能发货？', a: '对于高价值稀缺评级卡，平台支持先挂配额模式并承诺履约 SLA，确认发货后由专业采购团队按评级标准采购并验真合箱寄出。' },
  ];

  function initialRoute() {
    try {
      var p = new URLSearchParams(window.location.search);
      var v = p.get('view');
      if (v === 'pack' || v === 'stage') return { page: 'pack', packId: p.get('packId') || 'pack-crown-chase' };
      if (v === 'vault' || v === 'rewards' || v === 'cashier' || v === 'orders') return { page: v, packId: 'pack-crown-chase' };
    } catch (_) {}
    return { page: 'packs', packId: 'pack-crown-chase' };
  }

  var initR = initialRoute();
  var state = {
    locale: (function () {
      try {
        var lang = new URLSearchParams(location.search).get('lang') || localStorage.getItem('luckplay_demo_locale');
        return Object.hasOwn(I18N, lang) ? lang : 'en';
      } catch { return 'en'; }
    })(),
    theme: 'dark',
    page: initR.page, // packs | pack | vault | rewards | cashier | orders
    activePackId: initR.packId,
    selectedIp: 'ALL',
    selectedMode: 'ALL',
    sortBy: 'popular',
    bannerIdx: 0,
    topHitIdx: 0,
    drawQty: 1,
    balance: 1850.00,
    drawerOpen: false,
    bellOpen: false,
    fairnessOpen: location.hash === '#fairness',
    inspectItem: null,
    inspectBack: false,
    revealState: null, // { items, isDemo, pack }
    vaultSelected: {},
    vaultActionTab: 'sellback', // sellback | cashout | ship
    cashierRail: 'FIAT', // FIAT | USDT
    checkinClaimed: false,
    toast: '',
    vault: [
      { id: 'v-1', sku: SKUS.s9, ticket: 39272870, packName: 'Crown Chase Gold', pulledAt: '今天 14:12', status: 'KEPT' },
      { id: 'v-2', sku: SKUS.s16, ticket: 57798298, packName: 'One Piece Yonko Manga', pulledAt: '昨天 21:08', status: 'KEPT' },
    ],
    notifications: [
      { id: 'wn-1', title: '欢迎体验新版单卡精确概率展示', body: '所有卡包已切换为单 SKU 精确概率公开模式，点击任意卡包可查看 1 亿票段映射。', time: '刚刚', read: false },
      { id: 'wn-2', title: '首充 100% 加赠福利生效中', body: '首次充值满 ฿'+Number(window.inviteDemo.read().min)+' 即可领取加赠体验金与免运费券。', time: '2 小时前', read: false },
    ],
  };

  var MSG_ICONS = {
    success: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m8.5 12.5 2.4 2.4 4.8-5.2"/></svg>',
    info: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
    warning: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    error: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  };

  var toastTimer = null;
  function showToast(msg, type) {
    state.toast = msg;
    state.toastType = type || 'success';
    renderToast();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { state.toast = ''; renderToast(); }, 3600);
  }
  function renderToast() {
    var old = document.getElementById('demo-web-msg-root');
    if (old) old.remove();
    if (!state.toast) return;
    var kind = state.toastType || 'info';
    var root = document.createElement('div');
    root.id = 'demo-web-msg-root';
    root.className = 'lp-msg-root';
    root.innerHTML = '<div class="lp-msg-item is-' + esc(kind) + '" role="status"><span class="lp-msg-icon">' + (MSG_ICONS[kind] || MSG_ICONS.info) + '</span><span class="lp-msg-text">' + esc(state.toast) + '</span></div>';
    root.onclick = function () { state.toast = ''; renderToast(); };
    document.body.appendChild(root);
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    document.documentElement.lang = state.locale;
  }

  // Prototype only. All records and seed changes stay in this tab.
  const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  const randomCode = n => hex(crypto.getRandomValues(new Uint8Array(n)));
  const encode = s => new TextEncoder().encode(s);
  const digest = async s => hex(await crypto.subtle.digest('SHA-256', encode(s)));
  async function ticketFor(key, code, nonce) {
    const k = await crypto.subtle.importKey('raw', encode(key), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
    for (let i=0; i<1000; i++) {
      const msg = code + ':' + nonce + (i ? ':' + i : '');
      const d = new DataView(await crypto.subtle.sign('HMAC', k, encode(msg)));
      const v = (d.getUint32(0) >>> 11) * 4294967296 + d.getUint32(4);
      if (v < 9007199200000000) return v % T1E8 + 1;
    }
    throw Error('无法计算票号');
  }
  let personal = 'LP-demo-7H2K';
  let round = {key:'16e5de8ecc0025ab443abd580d4860ccd89c44cdb4fc2566', hash:'bb5a00b8ec0a0f48e6d0d867c66b9a4937114148391f51df8a3692bf54043783', next:1};
  const previous = {key:'685d80f12aa09b52c753311ba774895052afb23c5b984229', hash:'213e3c81e23dc4f214d37c492580e517614e6e2aab0389dbe9c59b89e720bfcc', revealed:true,next:1,ended:'昨天 21:10'};
  function record(v, pack, batch, nonce, no, code) {
    return Object.assign(v, {pack, batch, nonce, no, code, version:pack.version});
  }
  record(state.vault[0], PACKS[0], round, 0, 'DRW-DEMO-1028', personal);
  record(state.vault[1], PACKS[2], previous, 0, 'DRW-DEMO-1027', personal);
  let chosen = null, ticketsOnly = false, busy = false, drawing = false;
  const group = v => state.vault.filter(x => x.no === v.no).sort((a,b)=>a.nonce-b.nonce);
  const fairLink = v => '<button class="fv-link" data-fair-id="'+esc(v.id)+'">公平验真 ↗</button>';
  function openFair(v) {
    ticketsOnly = false;
    chosen = null; orderInput = v?.no || ''; showingHistory = false; rotationNote = '';
    state.fairnessOpen = true;
    state.drawerOpen = false;
    render();
  }
  function fairItem(v) {
    return '<img src="'+esc(v.sku.img)+'" alt=""><span class="fv-info"><strong>'+esc(v.sku.name)+'</strong><small>'+esc(v.packName)+' · v'+v.version+'</small></span>';
  }
  const historyRounds = [previous];
  let orderInput = '', showingHistory = false, rotationNote = '';
  async function rotateRound(batch) {
    if (batch !== round || batch.revealed) return;
    const key = randomCode(24);
    const hash = await digest(key);
    batch.revealed = true;
    batch.ended = new Date().toLocaleString('zh-CN',{hour12:false});
    historyRounds.unshift(batch);
    round = {key,hash,next:0};
    rotationNote = '已揭晓第 ' + historyRounds.length + ' 轮，共 ' + batch.next + ' 抽。新一轮从 0 抽开始。';
  }
  function seedPanel() {
    return '<details class="fv-fold" id="fv-seeds" '+(showingHistory?'open':'')+'><summary>服务器种子与轮换历史 <small>本轮 '+round.next+' 抽</small></summary>'+
      '<p>每开一包记 1 抽，五连抽记 5 抽。轮换会公开旧种子，保留原有记录，新种子从 0 抽开始。</p>'+
      '<div class="fv-seed-box"><div class="fv-label">第 '+(historyRounds.length+1)+' 轮 · 使用中 <b>'+round.next+' 抽</b></div>'+
      '<small>当前种子保密，仅展示开奖前的承诺摘要（SHA-256）</small><code>'+round.hash+'</code>'+
      '<button class="lp-btn lp-btn-secondary" id="fv-rotate">轮换并揭晓旧服务器种子</button></div>'+
      '<div class="fv-label">最近揭晓的种子（最多 30 轮） <small>共 '+historyRounds.length+' 轮</small></div>'+
      historyRounds.slice(0,30).map((r,i)=>'<details class="fv-past" '+(showingHistory && i===0?'open':'')+'><summary>第 '+(historyRounds.length-i)+' 轮 · '+r.next+' 抽 <small>'+esc(r.ended)+'</small></summary>'+
        '<small>已揭晓的服务器种子</small><code>'+r.key+'</code><small>开奖前的承诺摘要（SHA-256）</small><code>'+r.hash+'</code></details>').join('')+'</details>';
  }
  function orderHint() {
    const item = state.vault.find(v=>v.no===orderInput.trim().toUpperCase());
    if (!orderInput.trim()) return '从「拆卡记录」进入可自动填入单号，也可在这里粘贴其他拆卡编号。';
    if (!item) return '请输入当前演示中的 DRW 拆卡编号。';
    return item.batch.revealed ? '本单的服务器种子已揭晓，可以直接复算。' :
      '验证此单将同时轮换并揭晓本轮服务器种子。不会重新抽卡，也不影响藏品和余额。';
  }
  function fairBody() {
    const actions = '<details class="fv-fold"><summary>公平验真是怎么做的？</summary><p>开包前，平台先公布服务器种子的摘要。服务器种子、个人随机码和开奖序号共同决定票号，每张卡对应一段票号。</p><p>浏览器会核对已揭晓的种子与摘要，重算票号，再检查票号对应的卡。抽数用于核对每轮记录，本身不能证明开奖公平。</p></details>'+
      seedPanel()+
      '<details class="fv-fold"><summary>高级验证设置</summary><p>系统已自动设置个人随机码。修改只影响后续开包，不会提高中奖概率，也不会清零本轮抽数。</p>'+
      '<label for="fv-code">个人随机码（可选）</label><div class="fv-form"><input id="fv-code" maxlength="64" value="'+esc(personal)+'"><button id="fv-random">随机生成</button></div>'+
      '<button class="lp-btn lp-btn-secondary" id="fv-save">保存修改</button> <small id="fv-msg" role="status"></small></details>';
    let content = '<div class="fv-label"><label for="fv-order">拆卡编号</label><button class="fv-link" id="fv-orders">前往拆卡记录 ↗</button></div>'+
      '<div class="fv-form"><input id="fv-order" autocomplete="off" spellcheck="false" maxlength="64" placeholder="输入或粘贴 DRW 开头的拆卡编号" value="'+esc(orderInput)+'"><button id="fv-clear">清空</button></div>'+
      '<p class="fv-note" id="fv-hint">'+orderHint()+'</p><button class="lp-btn lp-btn-primary fv-main" id="fv-check" '+(!orderInput.trim()?'disabled':'')+'>去验证</button>'+
      '<small role="status" id="fv-feedback">'+esc(rotationNote)+'</small>';
    if (chosen) {
      const items = group(chosen), ok = items.every(v=>v.check.ok);
      content += '<div id="fv-result">'+
        '<div role="status" class="fv-status '+(ok?'':'fv-bad')+'"><strong>'+(ok?'✓　验证结果一致':'请核对异常记录')+'</strong><small>'+(ok?'平台承诺摘要、开奖票号和命中商品均与记录一致。':'有记录未通过核对，请保留订单信息。')+'</small></div>'+
        '<div class="fv-label">拆卡编号 <small>'+esc(chosen.no)+'</small></div>'+
        items.map(v=>{
          const r = v.check;
          return '<section class="fv-card"><div class="fv-row">'+fairItem(v)+'<strong>'+fmtMoney(v.sku.fmv)+'</strong></div>'+
          (r ? '<div class="fv-numbers"><span>原始票号<b>'+fmtNum(v.ticket)+'</b></span><span>重算票号<b>'+fmtNum(r.ticket)+'</b></span></div>'+
            '<details class="fv-tech"><summary>查看验证详情</summary><p>平台承诺摘要 '+(r.hashOK?'一致':'不一致')+' · 票号 '+(r.ticket===v.ticket?'一致':'不一致')+' · 商品 '+(r.hitOK?'一致':'不一致')+'</p><p>重算命中　'+esc(r.hit?.sku.name || '无匹配')+'<br>票号区间　'+(r.hit?fmtNum(r.hit.start)+' – '+fmtNum(r.hit.end)+' · '+r.hit.pctStr:'—')+'</p><p>本单个人随机码　'+esc(v.code)+'<br>开奖序号　'+v.nonce+'</p>平台承诺摘要 · SHA-256<code>'+v.batch.hash+'</code>已揭晓的服务器种子<code>'+v.batch.key+'</code></details>' : '')+'</section>';
        }).join('')+
        '<button class="lp-btn lp-btn-secondary fv-main" id="fv-done">完成</button></div>';
    }
    return '<div class="lp-modal-backdrop" id="fair-backdrop"><div role="dialog" aria-modal="true" aria-label="公平验真" class="lp-fairness-modal fv"><header><span>'+SHIELD_SVG+'</span><h3>公平验真</h3><small>演示数据</small><button class="lp-icon-btn" id="fair-close" aria-label="关闭">✕</button></header>'+content+actions+'</div></div>';
  }
  function bindFair() {
    document.querySelectorAll('[data-fair-id]').forEach(b=>b.onclick=()=>openFair(state.vault.find(v=>v.id===b.dataset.fairId)));
    const by = id => document.getElementById(id);
    document.querySelectorAll('[data-copy-order]').forEach(b=>b.onclick=async()=>{
      try { await navigator.clipboard.writeText(b.dataset.copyOrder); b.textContent='已复制'; }
      catch { const r=document.createRange();r.selectNodeContents(b.previousElementSibling);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(r);b.textContent='请手动复制'; }
    });
    if (!by('fv-code')) return;
    const input=by('fv-order'), feedback=by('fv-feedback');
    by('fv-orders').onclick=()=>{
      state.inspectItem=null; state.fairnessOpen=false; state.page='orders'; render(); window.scrollTo(0,0);
    };
    input.oninput=()=>{
      orderInput=input.value; chosen=null; rotationNote='';
      by('fv-result')?.remove(); feedback.textContent='';
      by('fv-hint').textContent=orderHint();
      by('fv-check').disabled=!orderInput.trim();
    };
    by('fv-clear').onclick=()=>{input.value='';input.oninput();input.focus();};
    input.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing) by('fv-check').click();};
    by('fv-rotate').onclick=async function(){
      if (busy || drawing) return;
      busy=true;this.disabled=true;
      try {
        await rotateRound(round);
        showingHistory=true;
        if (this.isConnected) render();
      } catch {this.disabled=false;feedback.textContent='轮换失败，请用 localhost 或 HTTPS 打开演示。';}
      finally {busy=false;}
    };
    if (by('fv-done')) by('fv-done').onclick = ()=>by('fair-close').click();
    by('fv-random').onclick = ()=>{by('fv-code').value=randomCode(8);by('fv-msg').textContent='尚未保存';};
    by('fv-code').oninput = ()=>by('fv-msg').textContent='尚未保存';
    by('fv-save').onclick = ()=>{
      const s=by('fv-code').value.trim();
      if (!/^[!-~]{1,64}$/.test(s)) {by('fv-msg').textContent='请输入 1–64 个半角可见字符，不含空格';return;}
      personal=s;
      by('fv-msg').textContent='已保存，仅用于本页后续开包';
    };
    if (by('fv-check')) by('fv-check').onclick = async function () {
      if (busy || drawing) return;
      const target=state.vault.find(v=>v.no===orderInput.trim().toUpperCase());
      if (!target) { feedback.textContent='找不到这笔演示订单，请从拆卡记录复制编号。'; input.focus(); return; }
      orderInput=target.no;
      showingHistory=false; rotationNote='';
      input.disabled=true; by('fv-clear').disabled=true;
      busy=true;this.disabled=true;this.textContent='正在核对…';
      try {
        const batch=target.batch;
        const hashOK=(await digest(batch.key))===batch.hash;
        if (!batch.revealed) await rotateRound(batch);
        for(const v of group(target)) {
          const ticket=await ticketFor(batch.key,v.code,v.nonce);
          const hit=v.pack.pool.find(r=>ticket>=r.start && ticket<=r.end);
          const hitOK=hit?.sku.id===v.sku.id;
          v.check={ticket,hit,hashOK,hitOK,ok:hashOK && hitOK && ticket===v.ticket};
        }
        if (this.isConnected && state.fairnessOpen) {chosen=target;render();}
      } catch {
        input.disabled=false;by('fv-clear').disabled=false;this.disabled=false;this.textContent='重新验证';
        showToast('当前浏览器无法复算，请使用 localhost 或 HTTPS 打开原型。','warning');
      } finally {busy=false;}
    };
  }
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && state.fairnessOpen) document.getElementById('fair-close')?.click();
  });

  async function runDraw(pack, isDemo) {
    if (drawing || busy) return;
    var totalCost = pack.price * state.drawQty;
    if (!isDemo) {
      if (state.balance < totalCost) {
        showToast('余额不足（需要 ' + fmtMoney(totalCost) + '），请先前往充值中心。', 'warning');
        return;
      }
    }
    const batch = round, code = personal, qty = state.drawQty;
    const no = 'DRW-DEMO-' + Date.now();
    let tickets;
    drawing = true;
    try {
      tickets = await Promise.all(Array.from({length:qty}, (_,i)=> isDemo ? Math.floor(Math.random()*T1E8)+1 : ticketFor(batch.key,code,batch.next+i)));
    } catch {
      showToast('请通过 localhost 或 HTTPS 打开原型后再开包。','warning');
      return;
    } finally { drawing=false; }
    if (!isDemo) {
      state.balance = Math.round((state.balance - totalCost) * 100) / 100;
    }
    var results = [];
    for (var i = 0; i < qty; i++) {
      var ticket = tickets[i];
      var hit = pack.pool[pack.pool.length - 1];
      for (var j = 0; j < pack.pool.length; j++) {
        if (ticket >= pack.pool[j].start && ticket <= pack.pool[j].end) { hit = pack.pool[j]; break; }
      }
      var rec = { id: 'pull-' + Date.now() + '-' + i, sku: hit.sku, pctStr: hit.pctStr, ticket: ticket, packName: pack.name, pulledAt: '刚刚', status: 'KEPT' };
      results.push(rec);
      if (!isDemo) {
        record(rec, pack, batch, batch.next++, no, code);
        state.vault.unshift(rec);
        LIVE_PULLS.unshift({ id: 'lv-' + Date.now() + '-' + i, sku: hit.sku, uid: 'u_you88', packId: pack.id, packName: pack.name });
        if (LIVE_PULLS.length > 10) LIVE_PULLS.pop();
      }
    }
    if (window.LP_DEMO_THEATER && typeof window.LP_DEMO_THEATER.open === 'function') {
      render();
      window.LP_DEMO_THEATER.open({
        pack: pack,
        items: results,
        isDemo: isDemo,
        locale: state.locale,
        onVerify: isDemo ? null : function () { openFair(results[0]); },
        verifyLabel: tr('fairness'),
        onSellBack: function (vid) {
          var item = state.vault.find(function (x) { return x.id === vid; });
          if (!item || item.status === 'SOLD_BACK') return;
          item.status = 'SOLD_BACK';
          var credit = Math.round(item.sku.fmv * 0.9 * 100) / 100;
          state.balance = Math.round((state.balance + credit) * 100) / 100;
        },
        onDrawAgain: function (p, demoFlag) {
          runDraw(p, demoFlag);
        },
        onClose: function (goVault) {
          if (goVault) state.page = 'vault';
          render();
        },
      });
      return;
    }
    state.revealState = { items: results, isDemo: isDemo, pack: pack };
    render();
  }

  function renderLobby() {
    var filtered = PACKS.filter(function (p) {
      if (state.selectedIp !== 'ALL' && p.ip !== state.selectedIp) return false;
      if (state.selectedMode !== 'ALL' && p.mode !== state.selectedMode) return false;
      return true;
    }).slice();
    if (state.sortBy === 'priceAsc') filtered.sort(function (a, b) { return a.price - b.price; });
    if (state.sortBy === 'priceDesc') filtered.sort(function (a, b) { return b.price - a.price; });

    var curBn = BANNERS[state.bannerIdx % BANNERS.length];
    var curHit = TOP_HITS[state.topHitIdx % TOP_HITS.length];

    return '<div class="lp-lobby-page">' +
      '<div class="lp-lobby-layout">' +
        '<div class="lp-lobby-main">' +
          '<section class="lp-hero-carousel">' +
            '<div class="lp-hero-slide is-clickable" id="hero-slide-click" data-open-pack="' + esc(curBn.packId) + '">' +
              '<img src="' + esc(curBn.img) + '" alt="" class="lp-hero-slide-img">' +
              '<div class="lp-hero-slide-overlay"><h2>' + esc(curBn.title) + '</h2><p>' + esc(curBn.sub) + '</p></div>' +
            '</div>' +
            '<button type="button" class="lp-hero-nav is-prev" id="hero-prev">‹</button>' +
            '<button type="button" class="lp-hero-nav is-next" id="hero-next">›</button>' +
            '<div class="lp-hero-dots">' + BANNERS.map(function (b, i) {
              return '<button type="button" class="lp-hero-dot' + (i === state.bannerIdx ? ' is-active' : '') + '" data-hero-dot="' + i + '"></button>';
            }).join('') + '</div>' +
          '</section>' +

          '<section class="lp-home-sec">' +
            '<div class="lp-sec-head lp-packs-head">' +
              '<div class="lp-sec-title-wrap"><h1>' + esc(tr('hotPacks')) + '</h1></div>' +
              '<div class="lp-packs-head-tools">' +
                '<select class="lp-select-pill" id="home-sort">' +
                  '<option value="popular"' + (state.sortBy === 'popular' ? ' selected' : '') + '>' + esc(tr('sortPopular')) + '</option>' +
                  '<option value="priceAsc"' + (state.sortBy === 'priceAsc' ? ' selected' : '') + '>' + esc(tr('sortPriceAsc')) + '</option>' +
                  '<option value="priceDesc"' + (state.sortBy === 'priceDesc' ? ' selected' : '') + '>' + esc(tr('sortPriceDesc')) + '</option>' +
                '</select>' +
                '<button type="button" class="lp-btn-ghost lp-fair-pill-btn" id="open-fairness">🛡 ' + esc(tr('fairness')) + '</button>' +
              '</div>' +
            '</div>' +

            '<div class="lp-filter-bar">' +
              '<div class="lp-filter-chips" role="tablist">' +
                '<button type="button" class="lp-filter-chip' + (state.selectedIp === 'ALL' ? ' is-active' : '') + '" data-ip="ALL">' + esc(tr('allIps')) + '</button>' +
                PUBLIC_IPS.map(function (ip) {
                  return '<button type="button" class="lp-filter-chip' + (state.selectedIp === ip.ip_code ? ' is-active' : '') + '" data-ip="' + esc(ip.ip_code) + '">' + esc(resolveIpLabel(ip.ip_code)) + '</button>';
                }).join('') +
              '</div>' +
              '<div class="lp-filter-chips">' +
                [['ALL', tr('allModes')], ['VENDING', tr('vending')], ['ORIPA', tr('oripa')]].map(function (m) {
                  return '<button type="button" class="lp-filter-chip' + (state.selectedMode === m[0] ? ' is-active' : '') + '" data-mode="' + m[0] + '">' + esc(m[1]) + '</button>';
                }).join('') +
              '</div>' +
            '</div>' +

            (filtered.length === 0
              ? '<div class="lp-empty-box"><h3>暂无符合筛选条件的卡包</h3><p class="lp-muted">请切换 IP 分类或清空筛选条件。</p></div>'
              : '<div class="lp-pack-grid">' + filtered.map(function (p) {
                  // Clean card: hides tier aggregate odds (no CHASE · 0.30% line!), highlights cover + title + price + per-SKU count
                  return '<a href="javascript:void(0)" class="lp-pack-card" data-open-pack="' + esc(p.id) + '">' +
                    (p.tag ? '<span class="lp-pack-promo-pill">' + esc(p.tag) + '</span>' : '') +
                    '<div class="lp-pack-card-media"><img class="demo-pack-cover-img" src="' + esc(p.cover) + '" alt="' + esc(p.name) + '"></div>' +
                    '<div class="lp-pack-card-caption">' +
                      '<div class="lp-pack-card-badges"><span class="lp-chip">' + esc(resolveIpLabel(p.ip)) + '</span><span class="lp-chip">' + p.pool.length + ' 款单卡公开概率</span></div>' +
                      '<h2 class="lp-pack-card-title">' + esc(p.name) + '</h2>' +
                      '<div class="lp-pack-card-price num">' + fmtMoney(p.price) + '</div>' +
                    '</div>' +
                  '</a>';
                }).join('') + '</div>') +
          '</section>' +
        '</div>' +

        // Sticky Right Rail: Top 24H Hits right beside Hero Carousel, directly above Live Pulls
        '<div class="lp-lobby-rail">' +
          '<section class="lp-top-hits-rail">' +
            '<header class="lp-trophy-head">' +
              '<div class="lp-trophy-title-row"><span class="lp-trophy-dot"></span><h3>' + esc(tr('top24h')) + '</h3></div>' +
              '<div class="lp-trophy-ranks">' + TOP_HITS.map(function (h, i) {
                return '<button type="button" class="lp-trophy-rank-btn num' + (i === state.topHitIdx ? ' is-active' : '') + '" data-hit-idx="' + i + '">#' + (i + 1) + '</button>';
              }).join('') + '</div>' +
            '</header>' +
            '<article class="lp-trophy-card is-tier-' + curHit.sku.rank + '">' +
              '<button type="button" class="lp-trophy-art" data-inspect-sku="' + esc(curHit.sku.id) + '" data-inspect-pack="' + esc(curHit.packId) + '" data-inspect-note="' + esc(curHit.uid + ' · ' + curHit.packName) + '"><img class="demo-slab-img" src="' + esc(curHit.sku.img) + '" alt=""></button>' +
              '<div class="lp-trophy-flags"><span class="lp-rank-badge num">#' + (state.topHitIdx + 1) + '</span><span class="lp-trophy-uid mono">' + esc(curHit.uid) + '</span></div>' +
              '<div class="lp-trophy-name">' + esc(curHit.sku.name) + '</div>' +
              '<div class="lp-trophy-fmv num"><small>FMV</small> ' + fmtMoney(curHit.sku.fmv) + '</div>' +
              '<a href="javascript:void(0)" class="lp-trophy-open-btn" data-open-pack="' + esc(curHit.packId) + '"><span>' + esc(curHit.packName) + '</span><span>→</span></a>' +
            '</article>' +
          '</section>' +

          '<aside class="lp-live-rail">' +
            '<div class="lp-live-rail-head"><div class="lp-live-dot-row"><span class="lp-live-dot"></span><h3>' + esc(tr('livePulls')) + '</h3></div><span class="lp-micro-tag">' + esc(tr('liveRealOnly')) + '</span></div>' +
            '<div class="lp-live-list">' + LIVE_PULLS.map(function (it) {
              return '<div class="lp-live-row is-tier-' + it.sku.rank + '">' +
                '<button type="button" class="lp-live-thumb" data-inspect-sku="' + esc(it.sku.id) + '" data-inspect-pack="' + esc(it.packId) + '" data-inspect-note="' + esc(it.uid + ' · ' + it.packName) + '"><img src="' + esc(it.sku.img) + '" alt=""></button>' +
                '<div class="lp-live-meta">' +
                  '<div class="lp-live-row-top"><span class="lp-chip">' + esc(resolveIpLabel(it.sku.ip)) + '</span><span class="lp-live-uid mono">' + esc(it.uid) + '</span></div>' +
                  '<button type="button" class="lp-live-sku" data-inspect-sku="' + esc(it.sku.id) + '" data-inspect-pack="' + esc(it.packId) + '" data-inspect-note="' + esc(it.uid + ' · ' + it.packName) + '">' + esc(it.sku.name) + '</button>' +
                  '<div class="lp-live-row-bot"><strong class="num">' + fmtMoney(it.sku.fmv) + '</strong><a href="javascript:void(0)" class="lp-link-inline" data-open-pack="' + esc(it.packId) + '">' + esc(it.packName) + '</a></div>' +
                '</div>' +
              '</div>';
            }).join('') + '</div>' +
          '</aside>' +
        '</div>' +
      '</div>' +

      '<div class="lp-lobby-lower">' +
        '<section class="lp-how-section">' +
          '<div class="lp-sec-head"><div class="lp-sec-title-wrap"><h2>' + esc(tr('howTitle')) + '</h2></div></div>' +
          '<div class="lp-how-grid">' +
            [['01', tr('s1t'), tr('s1d')], ['02', tr('s2t'), tr('s2d')], ['03', tr('s3t'), tr('s3d')]].map(function (s) {
              return '<article class="lp-how-card"><div class="lp-how-card-head"><span class="lp-how-step-badge num">' + s[0] + '</span></div><h3>' + esc(s[1]) + '</h3><p class="lp-muted">' + esc(s[2]) + '</p></article>';
            }).join('') +
          '</div>' +
        '</section>' +

        '<section class="lp-faq-section" style="margin-top:28px">' +
          '<div class="lp-sec-head"><div class="lp-sec-title-wrap"><h2>' + esc(tr('faqTitle')) + '</h2></div></div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px">' +
            FAQS.map(function (f) {
              return '<details class="lp-card" style="padding:16px;cursor:pointer"><summary style="font-weight:700;list-style:none">' + esc(f.q) + '</summary><p class="lp-muted" style="margin:10px 0 0;line-height:1.6">' + esc(f.a) + '</p></details>';
            }).join('') +
          '</div>' +
        '</section>' +
      '</div>' +
    '</div>';
  }

  var SHIELD_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';
  var BACK_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';

  function renderOpticalCardHtml(sku, uid) {
    var tier = sku.tier || 'base';
    var isRaw = (sku.type || '').indexOf('裸卡') !== -1;
    var pathId = 'demo-rim-' + uid;
    return '<div class="lp-optical-frame' + (isRaw ? ' is-raw-card' : '') + '" data-finish="' + esc(tier) + '">' +
      '<img class="demo-slab-img" src="' + esc(sku.img) + '" alt="' + esc(sku.name) + '" draggable="false">' +
      '<span class="lp-optical-facet" aria-hidden="true"></span>' +
      '<svg class="lp-optical-orbit" aria-hidden="true" focusable="false">' +
        '<defs><rect id="' + pathId + '" x="0" y="0" width="100%" height="100%" rx="9" ry="9" pathLength="100"/></defs>' +
        '<g class="lp-optical-beam" stroke-linecap="round" fill="none">' +
          '<use href="#' + pathId + '" stroke="var(--lp-ray)" stroke-width="4" stroke-opacity=".30" stroke-dasharray="15 39 7 39"/>' +
          '<use href="#' + pathId + '" stroke="var(--lp-ray)" stroke-width="2.4" stroke-opacity=".62" stroke-dasharray="10 42 5 43"/>' +
          '<use href="#' + pathId + '" stroke="white" stroke-width="1.4" stroke-opacity=".85" stroke-dasharray="7 44 3 46"/>' +
          '<use href="#' + pathId + '" stroke="white" stroke-width="2.2" stroke-dasharray="3 97"/>' +
        '</g>' +
      '</svg>' +
    '</div>';
  }

  function renderFanStack(pack, qty) {
    var n = Math.min(5, Math.max(1, Number(qty) || 1));
    var mid = (n - 1) / 2;
    var units = '';
    for (var i = 0; i < n; i++) {
      var off = i - mid;
      var rot = n === 1 ? 0 : +(off * (n <= 3 ? 8 : 6.5)).toFixed(1);
      var y = n === 1 ? 0 : Math.round(off * off * (n <= 3 ? 6 : 4.5));
      var z = 10 - Math.abs(Math.round(off * 2));
      units += '<div class="lp-stage-fan-unit" style="--fan-rot:' + rot + 'deg;--fan-y:' + y + 'px;z-index:' + z + '">' +
        '<div class="lp-stage-fan-float"><img class="demo-pack-cover-img" src="' + esc(pack.cover) + '" alt="' + esc(pack.name) + '" draggable="false"></div>' +
      '</div>';
    }
    return '<div class="lp-stage-fan qty-' + n + '" id="stage-pack-fan"><div class="lp-stage-fan-row">' + units + '</div></div>';
  }

  function renderPackDetail() {
    var pack = PACKS.find(function (p) { return p.id === state.activePackId; }) || PACKS[0];
    var totalCost = pack.price * state.drawQty;
    var isZh = state.locale === 'zh-Hans' || state.locale === 'zh-Hant';

    return '<div class="lp-pack-detail-page">' +
      // 1. TOP: Cinema Stage (Fanned 1x-5x Foil Stack + Draw Controls)
      '<section class="lp-cinema-stage">' +
        '<div class="lp-stage-header">' +
          '<button type="button" class="lp-stage-back" id="pd-back">' + BACK_SVG + '<span>' + esc(tr('backLobby')) + '</span></button>' +
          '<div class="lp-stage-heading"><h1>' + esc(pack.name) + '</h1></div>' +
          '<div class="lp-stage-top-spacer" aria-hidden="true"></div>' +
        '</div>' +

        '<div class="lp-stage-meta">' +
          (pack.tag ? '<span class="lp-stage-tag-pill">' + esc(pack.tag) + '</span>' : '') +
          '<span class="lp-chip">' + esc(resolveIpLabel(pack.ip)) + '</span>' +
          '<span class="lp-chip">v' + pack.version + '</span>' +
          '<span class="lp-chip mono">Pool ' + esc(pack.poolHash.slice(0, 10)) + '…</span>' +
        '</div>' +

        '<div class="lp-stage-arena" id="stage-arena-mount">' + renderFanStack(pack, state.drawQty) + '</div>' +

        '<div class="lp-stage-controls">' +
          '<div class="lp-qty-pill-bar" role="group" aria-label="Draw quantity">' +
            [1, 2, 3, 4, 5].map(function (q) {
              return '<button type="button" class="lp-qty-chip num' + (state.drawQty === q ? ' is-active' : '') + '" data-qty="' + q + '" aria-pressed="' + (state.drawQty === q) + '">' + (isZh ? (q + ' 包') : (q + 'x')) + '</button>';
            }).join('') +
          '</div>' +
          '<button type="button" class="lp-btn lp-btn-primary lp-stage-paid-btn" id="pd-paid-draw">' + esc(tr('openPack')) + ' (' + state.drawQty + 'x) · ' + fmtMoney(totalCost) + '</button>' +
          '<button type="button" class="lp-btn lp-stage-demo-btn" id="pd-demo-draw">' + esc(tr('demoTry')) + ' (' + state.drawQty + 'x)</button>' +
          '<button type="button" class="lp-stage-fair-btn" id="open-fairness" title="' + esc(tr('fairness')) + '" aria-label="' + esc(tr('fairness')) + '">' + SHIELD_SVG + '</button>' +
          '<p class="lp-stage-note">' + esc(tr('demoNote')) + '</p>' +
        '</div>' +
      '</section>' +

      // 2. BOTTOM: Full-Width 6-Col Museum Vitrine (Per-SKU Exact Odds + Rarity Special Card Borders; Tier Totals Hidden)
      '<section class="lp-contents-section">' +
        '<div class="lp-contents-head">' +
          '<div class="lp-contents-title-grp">' +
            '<span class="lp-contents-thumb"><img src="' + esc(pack.cover) + '" alt=""></span>' +
            '<h2>' + esc(tr('oddsTitle')) + '</h2>' +
            '<span class="lp-contents-count-pill num">' + pack.pool.length + '</span>' +
            '<span class="lp-muted num" style="font-size:0.8rem">100,000,000 票段</span>' +
          '</div>' +
          '<button type="button" class="lp-contents-ticket-btn" id="pd-ticket-table">' + SHIELD_SVG + '<span>' + esc(tr('ticketTable')) + '</span></button>' +
        '</div>' +

        '<div class="lp-contents-grid">' +
          pack.pool.map(function (item, idx) {
            var tier = item.sku.tier || 'base';
            return '<button type="button" class="lp-pool-tile" data-tier="' + esc(tier) + '" data-inspect-idx="' + idx + '">' +
              '<span class="lp-pool-labels">' +
                '<span class="lp-tier-chip">' + esc(tier.toUpperCase()) + '</span>' +
                '<span class="lp-sku-odds-badge num">' + esc(item.pctStr) + '</span>' +
              '</span>' +
              '<span class="lp-pool-art-wrap">' + renderOpticalCardHtml(item.sku, 'pd-' + idx) + '</span>' +
              '<span class="lp-pool-tile-name">' + esc(item.sku.name) + '</span>' +
              '<span class="lp-pool-tile-foot">' +
                '<strong class="lp-pool-tile-fmv num"><small class="lp-fmv-label">FMV</small>' + fmtMoney(item.sku.fmv) + '</strong>' +
                '<span class="lp-sku-ticket-sub mono">#' + fmtNum(item.start) + '–' + fmtNum(item.end) + '</span>' +
                '<span class="lp-pool-item-tags"><span class="lp-micro-tag">' + esc(item.sku.type) + '</span></span>' +
              '</span>' +
            '</button>';
          }).join('') +
        '</div>' +
      '</section>' +
    '</div>';
  }

  function renderVault() {
    var kept = state.vault.filter(function (x) { return x.status === 'KEPT'; });
    var selectedList = kept.filter(function (x) { return Boolean(state.vaultSelected[x.id]); });
    var selFmv = selectedList.reduce(function (acc, x) { return acc + (x.sku.fmv || 0); }, 0);
    var selSlots = selectedList.reduce(function (acc, x) { return acc + ((x.sku.type || '').indexOf('评级') !== -1 ? 5 : 1); }, 0);
    var boxes = selSlots > 0 ? Math.ceil(selSlots / 15) : 0;
    var sellCredit = Math.round(selFmv * 0.9 * 100) / 100;
    var cashNet = Math.round(selFmv * 0.85 * 100) / 100;
    var shipFee = boxes * 120;

    return '<div class="lp-vault-page">' +
      '<div class="lp-sec-head" style="margin-bottom:16px">' +
        '<div><h1>' + esc(tr('vault')) + ' <span class="lp-contents-count-pill num">' + kept.length + '</span></h1><p class="lp-muted" style="margin:4px 0 0">勾选藏品即可在右侧一键 90% 卖回余额、85% 现金折现或按 15 槽位合箱邮寄。</p></div>' +
        '<button type="button" class="lp-btn lp-btn-primary" data-go="packs">继续开包 →</button>' +
      '</div>' +
      (kept.length === 0
        ? '<div class="lp-card"><div class="lp-empty-box"><p class="lp-muted">藏品库暂无卡牌，去挑一包开开手气吧！</p></div></div>'
        : '<div class="lp-demo-vault-layout">' +
            '<div class="lp-card" style="padding:16px">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;gap:8px;flex-wrap:wrap">' +
                '<label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;font-weight:600">' +
                  '<input type="checkbox" id="vault-sel-all"' + (selectedList.length === kept.length && kept.length > 0 ? ' checked' : '') + '> 全选当前 ' + kept.length + ' 张藏品' +
                '</label>' +
                '<span class="lp-muted num" style="font-size:12.5px">已选 ' + selectedList.length + ' 张 · FMV ' + fmtMoney(selFmv) + '</span>' +
              '</div>' +
              kept.map(function (v) {
                var checked = Boolean(state.vaultSelected[v.id]);
                var tier = v.sku.tier || 'base';
                var slots = (v.sku.type || '').indexOf('评级') !== -1 ? 5 : 1;
                return '<div class="lp-demo-vault-row' + (checked ? ' is-checked' : '') + '">' +
                  '<input type="checkbox" data-vault-chk="' + esc(v.id) + '"' + (checked ? ' checked' : '') + '>' +
                  '<button type="button" style="border:0;background:transparent;padding:0;cursor:pointer" data-vault-id="' + esc(v.id) + '" data-inspect-sku="' + esc(v.sku.id) + '" data-inspect-note="' + esc(v.packName + ' · #' + fmtNum(v.ticket)) + '" title="3D 检视">' +
                    '<img src="' + esc(v.sku.img) + '" alt="" style="width:52px;height:70px;object-fit:contain;border-radius:6px;display:block">' +
                  '</button>' +
                  '<div style="min-width:0">' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px">' +
                      '<span class="lp-tier-chip bt-tier-chip is-' + esc(tier) + '">' + esc(tier.toUpperCase()) + '</span>' +
                      '<span class="lp-chip">' + esc(v.sku.type) + '</span>' +
                      '<span class="lp-micro-tag">' + slots + ' 槽位</span>' +
                    '</div>' +
                    '<div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(v.sku.name) + '</div>' +
                    '<div class="lp-muted mono" style="font-size:11.5px;margin-top:2px">' + esc(v.packName) + ' · #' + fmtNum(v.ticket) + ' · ' + esc(v.pulledAt) + '</div>' +
                  '</div>' +
                  '<div style="text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:6px">' +
                    '<strong class="num" style="font-size:15px">' + fmtMoney(v.sku.fmv) + '</strong>' +
                    '<button type="button" class="lp-btn lp-btn-secondary lp-btn-sm" data-buyback="' + esc(v.id) + '">卖回 ' + fmtMoney(v.sku.fmv * 0.9) + '</button>' +
                  '</div>' +
                '</div>';
              }).join('') +
            '</div>' +

            '<aside class="lp-card" style="padding:16px;position:sticky;top:82px;display:grid;gap:12px">' +
              '<div class="lp-qty-pill-bar" style="grid-template-columns:repeat(3,minmax(0,1fr));display:grid">' +
                [['sellback', '90% 卖回'], ['cashout', '85% 折现'], ['ship', '合箱发货']].map(function (tab) {
                  return '<button type="button" class="lp-qty-chip' + (state.vaultActionTab === tab[0] ? ' is-active' : '') + '" data-vault-tab="' + tab[0] + '">' + tab[1] + '</button>';
                }).join('') +
              '</div>' +
              '<div style="display:grid;gap:6px;font-size:13px">' +
                '<div style="display:flex;justify-content:space-between"><span class="lp-muted">已选藏品</span><strong class="num">' + selectedList.length + ' 张</strong></div>' +
                '<div style="display:flex;justify-content:space-between"><span class="lp-muted">冻结 FMV 合计</span><strong class="num">' + fmtMoney(selFmv) + '</strong></div>' +
                (state.vaultActionTab === 'sellback'
                  ? '<div style="display:flex;justify-content:space-between;border-top:1px solid var(--border-hairline);padding-top:8px"><span>预计秒到余额 (90%)</span><strong class="num" style="color:var(--accent-link);font-size:16px">' + fmtMoney(sellCredit) + '</strong></div>'
                  : state.vaultActionTab === 'cashout'
                    ? '<div style="display:flex;justify-content:space-between;border-top:1px solid var(--border-hairline);padding-top:8px"><span>预计折现打款 (85%)</span><strong class="num" style="color:var(--accent-link);font-size:16px">' + fmtMoney(cashNet) + '</strong></div>'
                    : '<div style="border-top:1px solid var(--border-hairline);padding-top:8px">' +
                        '<div style="display:flex;justify-content:space-between;margin-bottom:4px"><span class="lp-muted">15 槽位箱体占用</span><strong class="num">' + selSlots + ' / ' + Math.max(15, boxes * 15) + ' (' + boxes + ' 箱)</strong></div>' +
                        '<div class="lp-demo-slot-strip">' + Array.from({ length: 15 }, function (_, si) {
                          return '<span class="lp-demo-slot-cell' + (si < Math.min(15, selSlots) ? ' is-filled' : '') + '"></span>';
                        }).join('') + '</div>' +
                        '<div style="display:flex;justify-content:space-between"><span>预估邮费 (按箱计价)</span><strong class="num">' + fmtMoney(shipFee) + '</strong></div>' +
                      '</div>') +
              '</div>' +
              '<button type="button" class="lp-btn lp-btn-primary" id="vault-batch-submit"' + (selectedList.length === 0 ? ' disabled' : '') + '>' +
                (state.vaultActionTab === 'sellback' ? '批量 90% 卖回入余额' : state.vaultActionTab === 'cashout' ? '提交 85% 现金折现单' : '提交合箱发货单') +
              '</button>' +
            '</aside>' +
          '</div>') +
    '</div>';
  }

  function renderSimpleSubpage(kind) {
    var offer=window.inviteDemo.read();
    var unlock='单笔充值满 ฿'+Number(offer.min)+' 后解锁体验金藏品的折现与发货。未解锁时可抽包，卖回仍是锁定赠金。';
    var referral = offer.enabled ? '<div class="lp-card" style="padding:18px"><h3>好友邀请返佣</h3><p>好友实付开包，邀请人可领 '+Number(offer.rebate)+'% 返佣。</p>'+
      (offer.bonus?'<p>受邀好友首充满 ฿'+Number(offer.min)+' 加赠 '+Number(offer.rate)+'%，最高 ฿'+Number(offer.cap)+'。充值优惠择优不叠加。</p>':'')+
      '<button class="lp-btn lp-btn-primary" id="demo-copy-invite">复制邀请链接</button><p>注册预填示例 <input maxlength="8" value="'+esc(new URLSearchParams(location.search).get('ref') || '')+'" placeholder="邀请码（选填）"></p></div>':'';

    if (kind === 'rewards') {
      var days = [
        { d: 'Day 1', amt: '฿5', done: true },
        { d: 'Day 2', amt: '฿8', done: true },
        { d: 'Day 3', amt: '฿10', done: true },
        { d: 'Day 4', amt: '฿15', today: !state.checkinClaimed, done: state.checkinClaimed },
        { d: 'Day 5', amt: '฿20' },
        { d: 'Day 6', amt: '฿30' },
        { d: 'Day 7', amt: '฿50' },
      ];
      return '<div style="display:grid;gap:18px">' +
        '<div class="lp-card" style="padding:20px">' +
          '<div class="lp-sec-head" style="margin-bottom:8px"><h1>' + esc(tr('rewards')) + '</h1><span class="lp-chip">泰国站 · TH</span></div>' +
          referral + '<p class="lp-muted">'+unlock+'</p>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px">' +
            '<div class="lp-card" style="padding:18px;background:radial-gradient(circle at 12% 8%,rgba(245,158,11,0.18),transparent 62%),var(--vg-well)">' +
              '<span class="lp-stage-tag-pill">限时新人礼遇</span>' +
              '<h3 style="margin:10px 0 6px">首充 100% 加赠 + 免运费券</h3>' +
              '<p class="lp-muted" style="font-size:13px;margin:0 0 14px">首次充值满 ฿'+Number(offer.min)+' 最高赠 ฿500 体验金，并附赠 1 张单箱免邮券。</p>' +
              '<button type="button" class="lp-btn lp-btn-primary lp-btn-sm" data-go="cashier">前往充值领取 →</button>' +
            '</div>' +
            '<div class="lp-card" style="padding:18px;background:radial-gradient(circle at 12% 8%,rgba(47,91,249,0.2),transparent 62%),var(--vg-well)">' +
              '<span class="lp-chip">口令兑换码</span>' +
              '<h3 style="margin:10px 0 6px">输入活动口令即时领券</h3>' +
              '<div style="display:flex;gap:8px;margin-top:10px"><input type="text" id="demo-promo-input" class="lp-input" placeholder="试试输入 LUCK888" style="flex:1;min-width:0"><button type="button" class="lp-btn lp-btn-primary lp-btn-sm" id="demo-promo-redeem">兑换</button></div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="lp-card" style="padding:20px">' +
          '<div class="lp-sec-head"><div><h2 style="margin:0;font-size:18px">连续 7 日签到礼</h2><p class="lp-muted" style="margin:4px 0 0;font-size:13px">已连续签到 ' + (state.checkinClaimed ? 4 : 3) + ' 天，满 7 天额外解锁 ฿50 体验金。</p></div>' +
          '<button type="button" class="lp-btn lp-btn-primary lp-btn-sm" id="claim-checkin"' + (state.checkinClaimed ? ' disabled' : '') + '>' + (state.checkinClaimed ? '今日已签到 ✓' : '领取今日 ฿15') + '</button></div>' +
          '<div class="lp-demo-streak-grid">' + days.map(function (d) {
            var cls = d.today ? ' is-today' : (d.done ? ' is-done' : '');
            return '<div class="lp-demo-streak-day' + cls + '"' + (d.today ? ' id="claim-checkin-tile"' : '') + '>' +
              '<div style="font-weight:600;opacity:0.85">' + d.d + '</div>' +
              '<div class="num" style="font-size:15px;font-weight:800;margin-top:4px">' + d.amt + '</div>' +
              '<div style="font-size:11px;margin-top:3px">' + (d.done ? '已领' : (d.today ? '点我领' : '待解锁')) + '</div>' +
            '</div>';
          }).join('') + '</div>' +
        '</div>' +
      '</div>';
    }
    if (kind === 'cashier') {
      if (!state.exampleDeadline) state.exampleDeadline = Date.now() + 15000;
      return '<div class="lp-card" style="padding:22px;max-width:720px;margin:0 auto">' +
        '<div class="lp-sec-head" style="margin-bottom:14px"><div><h1 style="margin:0">充值中心</h1><p>'+unlock+'</p><p class="lp-muted" style="margin:4px 0 0">双轨充值（PromptPay 泰铢法币 / USDT TRC20），资金原子入账。</p></div><div style="text-align:right"><div class="lp-muted" style="font-size:12px">当前可用余额</div><strong class="num" style="font-size:20px">' + fmtMoney(state.balance) + '</strong></div></div>' +
        '<div class="lp-qty-pill-bar" style="display:grid;grid-template-columns:1fr 1fr;margin-bottom:16px">' +
          '<button type="button" class="lp-qty-chip' + (state.cashierRail === 'FIAT' ? ' is-active' : '') + '" data-cashier-rail="FIAT">PromptPay · THB 法币</button>' +
          '<button type="button" class="lp-qty-chip' + (state.cashierRail === 'USDT' ? ' is-active' : '') + '" data-cashier-rail="USDT">USDT · TRC20 / BEP20</button>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">' +
          '<div style="grid-column:1/-1">最近充值记录 · TH_PROMPTPAY <strong id="demo-expiry">已过期</strong></div>' +
          [100, 300, 500, 1000, 3000].map(function (amt) {
            return '<button type="button" class="lp-btn lp-btn-secondary" data-topup="' + amt + '" style="height:52px;font-weight:800">+ ' + fmtMoney(amt) + (state.cashierRail === 'USDT' ? ' (≈$' + (amt / 34).toFixed(1) + ')' : '') + '</button>';
          }).join('') +
        '</div>' +
      '</div>';
    }
    const uniqueOrders = Array.from(new Map(state.vault.map(v=>[v.no,v])).values());
    return '<div class="lp-card" style="padding:20px"><h1>'+esc(tr('orders'))+'</h1>'+
      '<h2 class="fv-orders-title">拆卡记录</h2>'+
      uniqueOrders.map(v=>'<div class="fv-order-row"><img src="'+esc(v.sku.img)+'" alt="">'+
        '<div><strong>'+esc(v.packName)+'</strong><small>'+group(v).length+' 抽 · v'+v.version+' · '+esc(v.pulledAt)+'</small>'+
        '<div class="fv-copy"><span>'+esc(v.no)+'</span><button class="fv-link" data-copy-order="'+esc(v.no)+'">复制</button></div></div>'+
        fairLink(v)+'</div>').join('')+'<p class="lp-muted">运费支付 · 已过期，等待查证</p></div>';
  }

  var FLIP_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8m0 5v1a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-6"/><path d="M3.7 9.4C2.6 10 2 10.8 2 11.6 2 14 6.5 16 12 16s10-2 10-4.4c0-.7-.5-1.4-1.3-2m-10 3.6 3 2.8-3 2.6"/></svg>';

  function renderModals() {
    var html = '';
    if (state.inspectItem) {
      var it = state.inspectItem;
      var sku = it.sku;
      var tier = sku.tier || 'base';
      var isRaw = (sku.type || '').indexOf('裸卡') !== -1;
      var backSrc = sku.ip === 'OP' ? IMG_BASE + 'card-back-onepiece.png' : IMG_BASE + 'card-back-pokemon.png';
      var activeSrc = state.inspectBack ? backSrc : sku.img;
      var tags = [];
      if (sku.year) tags.push('<span class="lp-vi-tag">' + esc(sku.year) + '</span>');
      if (sku.grade || sku.type) tags.push('<span class="lp-vi-tag' + (!isRaw ? ' is-graded' : '') + '">' + esc(sku.grade || sku.type) + '</span>');
      if (sku.rarity) tags.push('<span class="lp-vi-tag">' + esc(sku.rarity) + '</span>');
      if (it.pctStr) tags.push('<span class="lp-vi-tag is-graded mono">' + esc(it.pctStr) + '</span>');
      if (it.start != null && it.end != null) tags.push('<span class="lp-vi-tag mono">#' + fmtNum(it.start) + '–' + fmtNum(it.end) + '</span>');

      html += '<div class="lp-modal-backdrop lp-vi-backdrop" id="ins-backdrop">' +
        '<div class="lp-vi-card" data-tier="' + esc(tier) + '" id="ins-card">' +
          '<div class="lp-vi-head"><h3 class="lp-vi-title">' + esc(sku.name) + '</h3><button type="button" class="lp-vi-close" id="ins-close" aria-label="Close">✕</button></div>' +
          '<div class="lp-vi-sub">' + tags.join('') + '</div>' +
          '<div class="lp-vi-view">' +
            '<div class="lp-vi-arena" id="ins-arena">' +
              '<div class="lp-vi-rig" id="ins-rig">' +
                '<div class="lp-vi-shadow" aria-hidden="true"></div>' +
                '<div class="lp-vi-object">' +
                  '<span class="lp-optical-frame lp-vi-optical' + (isRaw ? ' is-raw-card' : '') + '" data-finish="' + esc(tier) + '">' +
                    '<img class="demo-slab-img" src="' + esc(activeSrc) + '" alt="' + esc(sku.name) + '" draggable="false">' +
                    '<span class="lp-optical-facet" aria-hidden="true"></span>' +
                  '</span>' +
                  '<div class="lp-vi-holo-sheen" aria-hidden="true"></div>' +
                '</div>' +
              '</div>' +
              '<div class="lp-vi-hint" id="ins-hint">移动鼠标或拖动倾斜卡片</div>' +
              '<button type="button" class="lp-vi-turn" id="ins-flip" title="' + (state.inspectBack ? '查看正面' : '查看背面') + '" aria-label="' + (state.inspectBack ? '查看正面' : '查看背面') + '">' + FLIP_SVG + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="lp-vi-info">' +
            '<div class="lp-vi-value-row"><span class="lp-vi-fmv-lbl">FMV</span><strong class="lp-vi-fmv-val num' + (tier === 'chase' ? ' is-chase' : '') + '">' + fmtMoney(sku.fmv) + '</strong></div>' +
            (it.vault ? '<div class="lp-vi-foot-row"><span class="lp-muted">开包单号　' + esc(it.vault.no) + '</span>' + fairLink(it.vault) + '</div>' : '') +
            (it.note || it.packId
              ? '<div class="lp-vi-foot-row">' +
                  (it.note ? '<p class="lp-vi-note">' + esc(it.note) + '</p>' : '') +
                  (it.packId ? '<a href="javascript:void(0)" class="lp-vi-verify-link" id="ins-open-pack" data-pack-id="' + esc(it.packId) + '">前往该卡包 ↗</a>' : '') +
                '</div>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }
    if (state.revealState) {
      var rs = state.revealState;
      html += '<div class="lp-modal-backdrop" id="rev-backdrop"><div class="lp-inspect-modal" style="max-width:720px">' +
        '<div class="lp-modal-head"><div><h3>' + (rs.isDemo ? '免费试抽揭晓（不扣余额）' : '恭喜开包命中！已存入藏品库') + '</h3><p class="lp-muted">' + esc(rs.pack.name) + ' · 共 ' + rs.items.length + ' 张</p></div><button type="button" class="lp-icon-btn" id="rev-close">✕</button></div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:14px 0">' +
          rs.items.map(function (r) {
            return '<div class="lp-pool-item-card is-tier-' + r.sku.rank + '" style="cursor:default"><div class="lp-pool-item-top" style="justify-content:space-between"><span class="demo-sku-odds-badge">' + esc(r.pctStr) + '</span><span class="lp-muted mono" style="font-size:11px">#' + fmtNum(r.ticket) + '</span></div><div class="lp-pool-item-art"><img class="demo-slab-img" style="max-height:130px" src="' + esc(r.sku.img) + '" alt=""></div><div class="lp-pool-item-name">' + esc(r.sku.name) + '</div><div class="lp-pool-item-fmv num">FMV ' + fmtMoney(r.sku.fmv) + '</div></div>';
          }).join('') +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap">' +
          '<button type="button" class="lp-btn lp-btn-secondary" id="rev-again">再来 ' + state.drawQty + ' 抽</button>' +
          (!rs.isDemo ? '<button type="button" class="lp-btn lp-btn-primary" id="rev-vault">前往藏品库处置 →</button>' : '<button type="button" class="lp-btn lp-btn-primary" id="rev-close-ok">关闭</button>') +
        '</div>' +
      '</div></div>';
    }
    if (state.fairnessOpen && !ticketsOnly) html += fairBody();
    if (state.fairnessOpen && ticketsOnly) {
      var curPack = PACKS.find(function (p) { return p.id === state.activePackId; }) || PACKS[0];
      html += '<div class="lp-modal-backdrop" id="fair-backdrop"><div class="lp-inspect-modal" style="max-width:720px">' +
        '<div class="lp-modal-head"><div><h3>' + esc(tr('fairness')) + ' · 100,000,000 票段公开表</h3><p class="lp-muted mono">' + esc(curPack.name) + ' v' + curPack.version + ' · PoolHash ' + esc(curPack.poolHash) + '</p></div><button type="button" class="lp-icon-btn" id="fair-close">✕</button></div>' +
        '<div style="max-height:52vh;overflow:auto;margin-top:10px;display:grid;gap:6px">' +
          curPack.pool.map(function (r) {
            return '<div style="display:grid;grid-template-columns:1fr auto auto;gap:12px;align-items:center;padding:8px 10px;border-radius:10px;border:1px solid var(--border-hairline);font-size:13px"><strong>' + esc(r.sku.name) + '</strong><span class="demo-sku-odds-badge">' + esc(r.pctStr) + '</span><span class="mono lp-muted">#' + fmtNum(r.start) + ' – #' + fmtNum(r.end) + '</span></div>';
          }).join('') +
        '</div>' +
      '</div></div>';
    }
    return html;
  }

  function renderDrawer() {
    if (!state.drawerOpen) return '';
    return '<div class="lp-drawer-scrim open" id="drw-scrim"></div>' +
      '<aside class="lp-account-drawer open" role="dialog" aria-modal="true">' +
        '<div class="lp-drw-head"><h2>' + esc(tr('drawerAccount')) + '</h2><button type="button" class="lp-drw-close-btn" id="drw-close">✕</button></div>' +
        '<div class="lp-drw-body">' +
          '<div class="lp-drw-wallet-card">' +
            '<div class="lp-drw-id-row"><span class="lp-avatar-btn lp-drw-avatar" style="display:grid;place-items:center;font-weight:800">LP</span><span class="lp-drw-user-meta"><span class="lp-drw-user-handle">collector_th_88</span><span class="lp-drw-user-sub mono">UID USR-7F3A91 · TH</span></span></div>' +
            '<div><div class="lp-drw-micro-lbl">' + esc(tr('walletBal')) + '</div><div class="lp-drw-balance-val num">' + fmtMoney(state.balance) + '</div></div>' +
            '<div class="lp-drw-qa-grid">' +
              '<button type="button" class="lp-drw-qa-tile" data-go="cashier"><div><span class="lp-drw-qa-kicker">' + esc(tr('deposit')) + '</span><span class="lp-drw-qa-label">THB · USDT</span></div></button>' +
              '<button type="button" class="lp-drw-qa-tile" data-go="vault"><div><span class="lp-drw-qa-kicker">' + esc(tr('cashout')) + '</span><span class="lp-drw-qa-label">85% 秒折现</span></div></button>' +
            '</div>' +
          '</div>' +
          '<nav class="lp-drw-nav">' +
            '<button type="button" class="lp-drw-row" data-go="orders"><span class="lp-drw-row-left"><span>' + esc(tr('orders')) + '</span></span></button>' +
            '<button type="button" class="lp-drw-row" id="drw-fair"><span class="lp-drw-row-left"><span>' + esc(tr('fairness')) + '</span></span></button>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;padding:12px 6px"><span>' + esc(tr('theme')) + '</span><div class="lp-theme-seg">' +
              '<button type="button" class="lp-theme-btn' + (state.theme === 'dark' ? ' active' : '') + '" data-theme-set="dark">暗色</button>' +
              '<button type="button" class="lp-theme-btn' + (state.theme === 'light' ? ' active' : '') + '" data-theme-set="light">亮色</button>' +
            '</div></div>' +
          '</nav>' +
        '</div>' +
      '</aside>';
  }

  window.addEventListener('storage',function(e){if(e.key==='lp.demo.invite.v1')render()});
  function render() {
    applyTheme();
    var logo = state.theme === 'light' ? './assets/brands/luckplay-lockup-light.svg' : './assets/brands/luckplay-lockup-dark.svg';
    var unread = state.notifications.filter(function (n) { return !n.read; }).length;
    var keptCount = state.vault.filter(function (x) { return x.status === 'KEPT'; }).length;

    document.getElementById('root').innerHTML =
      '<div class="lp-app">' +
        '<header class="lp-topbar"><div class="lp-topbar-inner">' +
          '<div class="lp-header-left"><a href="javascript:void(0)" class="lp-brand" data-go="packs"><img src="' + logo + '" alt="Luckplay"></a></div>' +
          '<nav class="lp-nav">' +
            '<a href="javascript:void(0)" class="lp-nav-link' + (state.page === 'packs' || state.page === 'pack' ? ' active' : '') + '" data-go="packs"><span>' + esc(tr('packs')) + '</span></a>' +
            '<a href="javascript:void(0)" class="lp-nav-link' + (state.page === 'vault' ? ' active' : '') + '" data-go="vault"><span>' + esc(tr('vault')) + '</span><span class="lp-nav-count num">' + keptCount + '</span></a>' +
            '<a href="javascript:void(0)" class="lp-nav-link' + (state.page === 'rewards' ? ' active' : '') + '" data-go="rewards"><span>' + esc(tr('rewards')) + '</span><span class="lp-nav-ready-dot"></span></a>' +
          '</nav>' +
          '<div class="lp-actions">' +
            '<div class="lp-lang-pill"><select class="lp-lang-select" id="web-lang" aria-label="Language">' +
              '<option value="zh-Hans"' + (state.locale === 'zh-Hans' ? ' selected' : '') + '>简体中文</option>' +
              '<option value="zh-Hant"' + (state.locale === 'zh-Hant' ? ' selected' : '') + '>繁體中文</option>' +
              '<option value="en"' + (state.locale === 'en' ? ' selected' : '') + '>English</option>' +
              '<option value="th"' + (state.locale === 'th' ? ' selected' : '') + '>ไทย</option>' +
            '</select></div>' +
            '<div class="lp-wallet-glass-group">' +
              '<button type="button" class="lp-balance-pill num" data-go="cashier"><span>' + fmtMoney(state.balance) + '</span></button>' +
              '<button type="button" class="lp-deposit-cta is-first-perk" data-go="cashier">' + esc(tr('topUp')) + '</button>' +
            '</div>' +
            '<div style="position:relative">' +
              '<button type="button" class="lp-icon-btn" id="web-bell" title="' + esc(tr('notifs')) + '">🔔' + (unread ? '<span class="lp-nav-count num" style="position:absolute;top:-4px;right:-4px">' + unread + '</span>' : '') + '</button>' +
              (state.bellOpen ? '<div class="lp-card" style="position:absolute;right:0;top:46px;width:320px;z-index:80;padding:14px">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><strong>' + esc(tr('notifs')) + '</strong><div style="display:flex;gap:6px"><button type="button" class="lp-btn lp-btn-ghost lp-btn-sm" id="bell-read-all">' + esc(tr('markAllRead')) + '</button><button type="button" class="lp-btn lp-btn-ghost lp-btn-sm" id="bell-clear">' + esc(tr('clearAll')) + '</button></div></div>' +
                (state.notifications.length === 0 ? '<p class="lp-muted">暂无消息</p>' : state.notifications.map(function (n) {
                  return '<div style="padding:8px 0;border-top:1px solid var(--border-hairline);font-size:12px"><div style="font-weight:700">' + (n.read ? '' : '● ') + esc(n.title) + '</div><div class="lp-muted" style="margin-top:3px">' + esc(n.body) + '</div></div>';
                }).join('')) +
              '</div>' : '') +
            '</div>' +
            '<button type="button" class="lp-avatar-btn" id="open-drawer" title="Account" style="display:grid;place-items:center;font-weight:800;font-size:12px">LP</button>' +
          '</div>' +
        '</div></header>' +

        '<main class="lp-main">' +
          (state.page === 'packs' ? renderLobby()
            : state.page === 'pack' ? renderPackDetail()
            : state.page === 'vault' ? renderVault()
            : renderSimpleSubpage(state.page)) +
        '</main>' +

        '<footer class="lp-site-footer">' +
          '<div class="lp-footer-brand-zone"><img src="' + logo + '" alt="Luckplay" class="lp-footer-logo"><span class="lp-footer-region-tag mono">TH · THB</span></div>' +
          '<nav class="lp-footer-nav">' +
            '<button type="button" class="lp-footer-link" data-go="packs">' + esc(tr('packs')) + '</button>' +
            '<button type="button" class="lp-footer-link" data-go="vault">' + esc(tr('vault')) + '</button>' +
            '<button type="button" class="lp-footer-link" data-go="rewards">' + esc(tr('rewards')) + '</button>' +
            '<button type="button" class="lp-footer-link" id="foot-fair">' + esc(tr('fairness')) + '</button>' +
          '</nav>' +
          '<div class="lp-footer-tools"><div class="lp-theme-seg">' +
            '<button type="button" class="lp-theme-btn' + (state.theme === 'dark' ? ' active' : '') + '" data-theme-set="dark">暗色</button>' +
            '<button type="button" class="lp-theme-btn' + (state.theme === 'light' ? ' active' : '') + '" data-theme-set="light">亮色</button>' +
          '</div></div>' +
        '</footer>' +
      '</div>' +
      renderDrawer() +
      renderModals();

    renderToast();
    bindEvents();
  }

  function bindEvents() {
    bindFair();
    var $ = function (id) { return document.getElementById(id); };
    if ($('demo-copy-invite')) $('demo-copy-invite').onclick=async function(){
      var url=new URL(location.href);url.searchParams.set('view','rewards');url.searchParams.set('ref',window.inviteDemo.read().code);
      try { await navigator.clipboard.writeText(url.href);showToast('邀请链接已复制'); } catch { prompt('复制邀请链接',url.href); }
    };
    if ($('web-lang')) $('web-lang').onchange = function (e) { state.locale = e.target.value; try { localStorage.setItem('luckplay_demo_locale', state.locale); } catch {} render(); };
    if ($('web-bell')) $('web-bell').onclick = function () { state.bellOpen = !state.bellOpen; render(); };
    if ($('bell-read-all')) $('bell-read-all').onclick = function () { state.notifications.forEach(function (n) { n.read = true; }); render(); };
    if ($('bell-clear')) $('bell-clear').onclick = function () { state.notifications = state.notifications.filter(function (n) { return !n.read; }); render(); };
    if ($('open-drawer')) $('open-drawer').onclick = function () { state.drawerOpen = true; state.bellOpen = false; render(); };
    if ($('drw-scrim')) $('drw-scrim').onclick = function () { state.drawerOpen = false; render(); };
    if ($('drw-close')) $('drw-close').onclick = function () { state.drawerOpen = false; render(); };
    if ($('drw-fair')) $('drw-fair').onclick = function () { openFair(); };
    if ($('open-fairness')) $('open-fairness').onclick = function () { openFair(); };
    if ($('pd-ticket-table')) $('pd-ticket-table').onclick = function () { ticketsOnly = true; state.fairnessOpen = true; render(); };
    if ($('foot-fair')) $('foot-fair').onclick = function () { openFair(); };
    if ($('fair-close')) $('fair-close').onclick = function () { state.fairnessOpen = false; render(); };
    if ($('fair-backdrop')) $('fair-backdrop').onclick = function (e) { if (e.target.id === 'fair-backdrop') { state.fairnessOpen = false; render(); } };
    if ($('ins-close')) $('ins-close').onclick = function () { state.inspectItem = null; state.inspectBack = false; render(); };
    if ($('ins-backdrop')) $('ins-backdrop').onclick = function (e) { if (e.target.id === 'ins-backdrop') { state.inspectItem = null; state.inspectBack = false; render(); } };
    if ($('ins-flip')) $('ins-flip').onclick = function (e) { e.stopPropagation(); state.inspectBack = !state.inspectBack; render(); };
    if ($('ins-open-pack')) $('ins-open-pack').onclick = function () {
      var pid = $('ins-open-pack').getAttribute('data-pack-id');
      state.inspectItem = null; state.inspectBack = false;
      if (pid) { state.activePackId = pid; state.page = 'pack'; window.scrollTo({ top: 0 }); }
      render();
    };
    if ($('ins-arena') && $('ins-rig')) {
      var arena = $('ins-arena'), rig = $('ins-rig'), hint = $('ins-hint');
      arena.onpointermove = function (e) {
        var r = arena.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        var ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
        arena.classList.add('is-tilting');
        rig.classList.add('is-active-tilt');
        rig.style.setProperty('--prx', (-ny * 15).toFixed(2) + 'deg');
        rig.style.setProperty('--pry', (nx * 17).toFixed(2) + 'deg');
        rig.style.setProperty('--pgx', Math.round(50 + nx * 42) + '%');
        rig.style.setProperty('--pgy', Math.round(50 + ny * 42) + '%');
        if (hint) hint.classList.add('is-used');
      };
      arena.onpointerleave = function () {
        arena.classList.remove('is-tilting');
        rig.classList.remove('is-active-tilt');
        rig.style.setProperty('--prx', '0deg');
        rig.style.setProperty('--pry', '0deg');
      };
    }
    if ($('rev-close')) $('rev-close').onclick = function () { state.revealState = null; render(); };
    if ($('rev-close-ok')) $('rev-close-ok').onclick = function () { state.revealState = null; render(); };
    if ($('rev-vault')) $('rev-vault').onclick = function () { state.revealState = null; state.page = 'vault'; render(); };
    if ($('rev-again')) $('rev-again').onclick = function () { var rs = state.revealState; state.revealState = null; if (rs) runDraw(rs.pack, rs.isDemo); };

    document.querySelectorAll('[data-theme-set]').forEach(function (b) {
      b.onclick = function () { state.theme = b.getAttribute('data-theme-set'); render(); };
    });
    document.querySelectorAll('[data-go]').forEach(function (el) {
      el.onclick = function () { state.page = el.getAttribute('data-go'); state.drawerOpen = false; state.bellOpen = false; window.scrollTo({ top: 0 }); render(); };
    });
    document.querySelectorAll('[data-open-pack]').forEach(function (el) {
      el.onclick = function () { state.activePackId = el.getAttribute('data-open-pack'); state.page = 'pack'; window.scrollTo({ top: 0 }); render(); };
    });
    document.querySelectorAll('[data-ip]').forEach(function (b) {
      b.onclick = function () { state.selectedIp = b.getAttribute('data-ip'); render(); };
    });
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      b.onclick = function () { state.selectedMode = b.getAttribute('data-mode'); render(); };
    });
    if ($('home-sort')) $('home-sort').onchange = function (e) { state.sortBy = e.target.value; render(); };
    if ($('hero-prev')) $('hero-prev').onclick = function () { state.bannerIdx = (state.bannerIdx - 1 + BANNERS.length) % BANNERS.length; render(); };
    if ($('hero-next')) $('hero-next').onclick = function () { state.bannerIdx = (state.bannerIdx + 1) % BANNERS.length; render(); };
    document.querySelectorAll('[data-hero-dot]').forEach(function (b) { b.onclick = function () { state.bannerIdx = Number(b.getAttribute('data-hero-dot')); render(); }; });
    document.querySelectorAll('[data-hit-idx]').forEach(function (b) { b.onclick = function () { state.topHitIdx = Number(b.getAttribute('data-hit-idx')); render(); }; });
    if ($('pd-back')) $('pd-back').onclick = function () { state.page = 'packs'; window.scrollTo({ top: 0 }); render(); };
    document.querySelectorAll('[data-qty]').forEach(function (b) { b.onclick = function () { state.drawQty = Number(b.getAttribute('data-qty')) || 1; render(); }; });

    var curPack = PACKS.find(function (p) { return p.id === state.activePackId; }) || PACKS[0];
    if ($('pd-paid-draw')) $('pd-paid-draw').onclick = function () { runDraw(curPack, false); };
    if ($('pd-demo-draw')) $('pd-demo-draw').onclick = function () { runDraw(curPack, true); };
    document.querySelectorAll('[data-inspect-idx]').forEach(function (b) {
      b.onclick = function () { state.inspectBack = false; state.inspectItem = curPack.pool[Number(b.getAttribute('data-inspect-idx'))] || null; render(); };
    });
    document.querySelectorAll('[data-inspect-sku]').forEach(function (b) {
      b.onclick = function () {
        var sku = SKUS[b.getAttribute('data-inspect-sku')];
        if (!sku) return;
        state.inspectBack = false;
        state.inspectItem = { sku: sku, vault: state.vault.find(v=>v.id===b.dataset.vaultId), packId: b.getAttribute('data-inspect-pack') || '', note: b.getAttribute('data-inspect-note') || '' };
        render();
      };
    });
    if ($('vault-sel-all')) $('vault-sel-all').onchange = function (e) {
      var on = e.target.checked;
      state.vaultSelected = {};
      if (on) state.vault.forEach(function (v) { if (v.status === 'KEPT') state.vaultSelected[v.id] = true; });
      render();
    };
    document.querySelectorAll('[data-vault-chk]').forEach(function (el) {
      el.onchange = function (e) {
        var id = el.getAttribute('data-vault-chk');
        if (e.target.checked) state.vaultSelected[id] = true; else delete state.vaultSelected[id];
        render();
      };
    });
    document.querySelectorAll('[data-vault-tab]').forEach(function (b) {
      b.onclick = function () { state.vaultActionTab = b.getAttribute('data-vault-tab'); render(); };
    });
    if ($('vault-batch-submit')) $('vault-batch-submit').onclick = function () {
      var kept = state.vault.filter(function (v) { return v.status === 'KEPT' && state.vaultSelected[v.id]; });
      if (!kept.length) return;
      var fmv = kept.reduce(function (a, v) { return a + v.sku.fmv; }, 0);
      if (state.vaultActionTab === 'sellback') {
        var credit = Math.round(fmv * 0.9 * 100) / 100;
        kept.forEach(function (v) { v.status = 'SOLD_BACK'; });
        state.balance = Math.round((state.balance + credit) * 100) / 100;
        state.vaultSelected = {};
        showToast('已批量 90% 卖回 ' + kept.length + ' 张藏品，入账 +' + fmtMoney(credit) + '！');
      } else if (state.vaultActionTab === 'cashout') {
        var net = Math.round(fmv * 0.85 * 100) / 100;
        // Demo fixture only. Live limits come from the site payout policy.
        var minimum = 100;
        if (net < minimum) {
          var messages = {
            "en": "This payout is {actual}. The minimum is {limit}. Select more items and try again.",
            "th": "ยอดจ่ายครั้งนี้ {actual} ขั้นต่ำ {limit} กรุณาเลือกของสะสมเพิ่มแล้วลองอีกครั้ง",
            "zh-Hans": "本笔出款金额为 {actual}，最低出款金额为 {limit}。请选择更多藏品后重试。",
            "zh-Hant": "本筆出款金額為 {actual}，最低出款金額為 {limit}。請選擇更多藏品後重試。"
          };
          showToast((messages[state.locale] || messages.en).replace('{actual}', fmtMoney(net)).replace('{limit}', fmtMoney(minimum)));
          return;
        }
        kept.forEach(function (v) { v.status = 'CASHED_OUT'; });
        state.vaultSelected = {};
        showToast('已提交 85% 现金折现单（' + kept.length + ' 张），预计打款 ' + fmtMoney(net) + '！');
      } else {
        kept.forEach(function (v) { v.status = 'SHIPPING'; });
        state.vaultSelected = {};
        showToast('已提交 ' + kept.length + ' 张藏品合箱发货申请！');
      }
      render();
    };
    clearInterval(state.expiryTimer);
    var expiry = document.getElementById('demo-expiry');
    if (expiry) {
      var tickExpiry = function () {
        var left = Math.ceil((state.exampleDeadline - Date.now()) / 1000);
        expiry.textContent = left > 0 ? '待支付 · ' + left + 's' : '已过期';
        if (left <= 0) clearInterval(state.expiryTimer);
      };
      state.expiryTimer = setInterval(tickExpiry, 1000); tickExpiry();
    }
    document.querySelectorAll('[data-cashier-rail]').forEach(function (b) {
      b.onclick = function () { state.cashierRail = b.getAttribute('data-cashier-rail'); render(); };
    });
    if ($('demo-promo-redeem')) $('demo-promo-redeem').onclick = function () {
      var code = ($('demo-promo-input') && $('demo-promo-input').value || '').trim().toUpperCase();
      if (!code) { showToast('请输入兑换码（例如 LUCK888）', 'warning'); return; }
      state.balance = Math.round((state.balance + 25) * 100) / 100;
      showToast('兑换码 ' + code + ' 成功！已发放 ฿25.00 体验金！');
      render();
    };
    function doCheckin() {
      if (state.checkinClaimed) return;
      state.checkinClaimed = true;
      state.balance = Math.round((state.balance + 15) * 100) / 100;
      showToast('签到成功！已领取 ฿15.00 体验金！');
      render();
    }
    if ($('claim-checkin')) $('claim-checkin').onclick = doCheckin;
    if ($('claim-checkin-tile')) $('claim-checkin-tile').onclick = doCheckin;
    document.querySelectorAll('[data-buyback]').forEach(function (b) {
      b.onclick = function () {
        var vid = b.getAttribute('data-buyback');
        var item = state.vault.find(function (x) { return x.id === vid; });
        if (!item) return;
        item.status = 'SOLD_BACK';
        var credit = Math.round(item.sku.fmv * 0.9 * 100) / 100;
        state.balance = Math.round((state.balance + credit) * 100) / 100;
        showToast('已 90% 卖回余额 +' + fmtMoney(credit) + '！');
        render();
      };
    });
    document.querySelectorAll('[data-topup]').forEach(function (b) {
      b.onclick = function () {
        var amt = Number(b.getAttribute('data-topup')) || 100;
        state.balance = Math.round((state.balance + amt) * 100) / 100;
        showToast('模拟充值成功 +' + fmtMoney(amt) + '！');
        render();
      };
    });
  }

  render();
})();

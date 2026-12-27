// V10.8 PURE-TCG SHARED DATA STORE (15 Pure-TCG Foil Packs · 18 TCG SKUs · 1e8 INVERSE_VALUE Compiler · Bilateral FX · Treasury Cover · Zero Oripa/Digital/3C/KOL/Consignee)
window.PV_DATA = (function () {
  const T1E8 = 100000000;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  const ICONS = {
    packs: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M5 7h14M5 17h14"/></svg>',
    vault: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="12" cy="12" r="3.4"/><path d="M12 8.6V6.5M12 17.5v-2.1M8.6 12H6.5M17.5 12h-2.1"/></svg>',
    rewards: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v12M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/><path d="M12 8H8.5a2 2 0 1 1 0-4C11 4 12 8 12 8Zm0 0h3.5a2 2 0 1 0 0-4C13 4 12 8 12 8Z"/></svg>',
    shield: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v5.5c0 4.6 3 8.5 7 9.8 4-1.3 7-5.2 7-9.8V6l-7-3Z"/><path d="m9.2 12.2 2 2 3.8-4"/></svg>',
    sound: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9.5 9.5 0 0 1 0 14"/></svg>',
    mute: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m22 9-6 6m0-6 6 6"/></svg>',
    globe: '<svg class="icon" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14.5 14.5 0 0 0 0 18M12 3a14.5 14.5 0 0 1 0 18"/></svg>',
    wallet: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h12.5v3H20a1.5 1.5 0 0 1 1.5 1.5v8A2.5 2.5 0 0 1 19 20H6a2.5 2.5 0 0 1-2.5-2.5v-10Z"/><circle cx="16.5" cy="13.5" r="1.2"/></svg>',
    user: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>',
    menu: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    close: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    arrow: '<svg class="icon" style="width:14px;height:14px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>',
    back: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>',
    eye: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    zap: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z"/></svg>',
    coins: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="9" r="5"/><path d="M14.8 9.2A5 5 0 1 1 9.2 14.8"/></svg>',
    truck: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z"/><circle cx="7.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/></svg>',
    key: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l2.5 2.5"/></svg>',
    lock: '<svg class="icon" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
    search: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    chev: '<svg class="icon" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
    panel: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
    basket: '<svg class="icon" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10h12l-1.5 9h-9L6 10Z"/><path d="m9 10 3-5 3 5"/></svg>',
    download: '<svg class="icon" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 19h16"/></svg>',
    alert: '<svg class="icon" style="width:15px;height:15px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/></svg>',
    whatsapp: '<svg class="icon" style="width:16px;height:16px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21"/><path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1Zm0 0a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"/></svg>'
  };
  const SHIPPING_CONFIG = Object.freeze({});
  const FX_CONFIG = {
    minFiatCashoutRM: 50, minUsdtCashout: 10,
    version: 'FX-20261209-01', buyRate: 4.42, sellRate: 4.48, trc20FeeUsdt: 1.50, bep20FeeUsdt: 0.50, fiatCashoutFeeRM: 1.00,
    extRefRate: 4.45, extDeviationPct: 0.67, usdtPausedByDev: false, last24hDeltaPct: 0.45, updatedAt: '2026-12-09 01:30 MYT',
    history: [
      { ver: 'FX-20261209-01', buy: 4.42, sell: 4.48, by: '管理员-A', at: '2026-12-09 01:30', note: '常规微调 · 调幅 0.45%' },
      { ver: 'FX-20261208-01', buy: 4.40, sell: 4.46, by: '管理员-A', at: '2026-12-08 09:00', note: '日间锚定 · 调幅 0.22%' }
    ]
  };
  const REFERRAL_CONFIG = {
    enabled: true, inviterPct: 3, inviteeBonusPct: 5, inviteeBonusCapRM: 250, minQualifyingTopupRM: 20, perFriendCapRM: 300, monthlyFriendLimit: 20, monthlyCapRM: 1500, windowDays: 30, scheduledMonthlyFriendLimit: 20, scheduledMonthlyCapRM: 1500, scheduledEffectiveMonth: '2027-01', coolingDays: 7, escrowPoolRM: 50000, escrowUsedRM: 4120,
    myOwnCode: 'LP-8F4K', boundCode: '', boundAt: '', firstTopupBonusUsed: false,
    invitedFriends: [
      { uid: 'USR-8B21C4', handle: 'ahmad_tcg', status: 'Qualified · Topped Up', topupRM: 650, rewardRM: 13.50, date: '2026-12-07', risk: 'OK' },
      { uid: 'USR-4C81D2', handle: 'weijie_151', status: 'Qualified · Topped Up', topupRM: 500, rewardRM: 15.00, date: '2026-12-06', risk: 'OK' },
      { uid: 'USR-6E02A9', handle: 'nurul_op05', status: 'Qualified · Topped Up', topupRM: 300, rewardRM: 9.00, date: '2026-12-05', risk: 'OK' },
      { uid: 'USR-9D44E2', handle: 'kl_farm_02', status: 'Sybil Hold · Blocked', topupRM: 20, rewardRM: 0, date: '2026-12-08', risk: 'SYBIL' }
    ],
    earningsLedger: [
      { id: 'REF-9041', inviterUid: 'USR-7F3A91', uid: 'USR-8B21C4', friend: 'ahmad_tcg', source: 'Fresh Paid Draws RM 450.00', pct: '3%', rewardRM: 13.50, pendingCommRM: 0, bucket: 'FREE (Claimable)', status: 'SETTLED' },
      { id: 'REF-9028', inviterUid: 'USR-7F3A91', uid: 'USR-4C81D2', friend: 'weijie_151', source: 'Fresh Paid Draws RM 500.00', pct: '3%', rewardRM: 15.00, pendingCommRM: 0, bucket: 'FREE (Claimable)', status: 'SETTLED' },
      { id: 'REF-8994', inviterUid: 'USR-7F3A91', uid: 'USR-6E02A9', friend: 'nurul_op05', source: 'Fresh Paid Draws RM 300.00', pct: '3%', rewardRM: 9.00, pendingCommRM: 0, bucket: 'FREE (Claimable)', status: 'SETTLED' },
      { id: 'REF-9012', inviterUid: 'USR-8B21C4', uid: 'USR-5A19F0', friend: 'farah_tcg', source: 'Fresh Paid Draws RM 520.00', pct: '3%', rewardRM: 15.60, pendingCommRM: 0, bucket: 'FREE (Claimable)', status: 'SETTLED' },
      { id: 'REF-8988', inviterUid: 'USR-8B21C4', uid: 'USR-2D77C1', friend: 'daniel_pkm', source: 'Fresh Paid Draws RM 400.00', pct: '3%', rewardRM: 12.00, pendingCommRM: 0, bucket: 'FREE (Claimable)', status: 'SETTLED' },
      { id: 'REF-8975', inviterUid: 'USR-4C81D2', uid: 'USR-6F40B8', friend: 'jason_op01', source: 'Fresh Paid Draws RM 350.00', pct: '3%', rewardRM: 10.50, pendingCommRM: 0, bucket: 'FREE (Claimable)', status: 'SETTLED' }
    ]
  };
  Object.defineProperty(REFERRAL_CONFIG, 'inviterCommPct', { enumerable: true, get: function () { return REFERRAL_CONFIG.inviterPct; }, set: function (v) { REFERRAL_CONFIG.inviterPct = v; } });
  REFERRAL_CONFIG.syncEffective = function () {
    const current = window.PV_PROMOS && window.PV_PROMOS.getClockDate ? window.PV_PROMOS.getClockDate().slice(0, 7) : '2026-12';
    if (this.scheduledEffectiveMonth && current >= this.scheduledEffectiveMonth) {
      this.monthlyFriendLimit = this.scheduledMonthlyFriendLimit; this.monthlyCapRM = this.scheduledMonthlyCapRM;
      const p = current.split('-').map(Number), next = p[1] === 12 ? (p[0] + 1) + '-01' : p[0] + '-' + String(p[1] + 1).padStart(2, '0');
      this.scheduledEffectiveMonth = next; this.scheduledMonthlyFriendLimit = this.monthlyFriendLimit; this.scheduledMonthlyCapRM = this.monthlyCapRM;
    }
    return this;
  };
  const REF_RECORDS = [
    { id: 'REF-9041', uid: 'USR-8B21C4', friend: 'ahmad_tcg', code: 'LP-8F4K', freshPaidSpendRM: 450.00, commRM: 13.50, pendingCommRM: 0, settledRM: 13.50, status: 'SETTLED', coolingEndsAt: '2026-12-07', monthKey: '2026-12', inviterPctSnapshot: 3, windowDaysSnapshot: 30, perFriendCapSnapshot: 300 },
    { id: 'REF-9028', uid: 'USR-4C81D2', friend: 'weijie_151', code: 'LP-8F4K', freshPaidSpendRM: 500.00, commRM: 15.00, pendingCommRM: 0, settledRM: 15.00, status: 'SETTLED', coolingEndsAt: '2026-12-06', monthKey: '2026-12', inviterPctSnapshot: 3, windowDaysSnapshot: 30, perFriendCapSnapshot: 300 },
    { id: 'REF-8994', uid: 'USR-6E02A9', friend: 'nurul_op05', code: 'LP-8F4K', freshPaidSpendRM: 300.00, commRM: 9.00, pendingCommRM: 0, settledRM: 9.00, status: 'SETTLED', coolingEndsAt: '2026-12-05', monthKey: '2026-12', inviterPctSnapshot: 3, windowDaysSnapshot: 30, perFriendCapSnapshot: 300 }
  ];
  REFERRAL_CONFIG.records = REF_RECORDS;
  const SITES = {
    th: {
      get freshPaidBalance(){return this.freshPaidPoolRM??this.paidBalance;},
      set freshPaidBalance(value){this.freshPaidPoolRM=value;},
      code:'TH',name:'Thailand',symbol:'฿',tz:'Asia/Bangkok',displayDecimals:2,rateFromRM:1,
      shipDeadlineDays:7,fee:1,firstTopup:null,txCap:500,dayUsed:357,
      balance:1280.50,paidBalance:1050.50,freeBalance:180,freeLockedBalance:50,
      tiers:[],providers:[],banks:[],zones:[],baseBoxFee:null
    },
    my: {
      get freshPaidBalance() { return this.freshPaidPoolRM ?? this.paidBalance; },
      set freshPaidBalance(value) { this.freshPaidPoolRM = value; },
      code: 'MY', name: 'Malaysia', shipDeadlineDays: 7, symbol: 'RM', tz: 'Asia/Kuala_Lumpur', displayDecimals: 2, rateFromRM: 1, fee: 1.00, firstTopup: 20, txCap: 500, dayUsed: 357.00,
      balance: 1280.50, paidBalance: 1050.50, freeBalance: 180.00, freeLockedBalance: 50.00, tiers: [20, 50, 100, 250, 500], baseBoxFee: 18,
      providers: [
        { id: 'duitnow', busiCode: '111009', rail: 'FIAT', enabled: true, name: 'DuitNow', desc: 'Instant MYR', subs: ['DuitNow Instant'] },
        { id: 'qrscan', busiCode: '111003', rail: 'FIAT', enabled: true, name: 'Malaysia QR Scan', desc: "DuitNow QR · Touch 'n Go · GrabPay", subs: ['DuitNow QR', "Touch 'n Go / GrabPay"] },
        { id: 'fpxbank', busiCode: '111001', rail: 'FIAT', enabled: true, name: 'Online Banking', desc: 'Maybank · Public Bank · RHB · HLB & 4 more', subs: ['Choose at checkout'] },
        { id: 'usdt', rail: 'USDT', enabled: true, name: 'USDT', desc: 'TRC20 / BEP20 · Exchange rate held for 15 minutes', subs: ['USDT · TRC20', 'USDT · BEP20'] },
        { id: 'giftcard', rail: 'CODE', enabled: true, name: 'Promo Redeem Code', desc: 'Bonus credits · Does not count toward first deposit', subs: ['Promo Redeem Code'] }
      ],
      banks: ['Maybank2u · **** 4821 (ARIF RAHMAN)', 'CIMB Bank · **** 7703 (ARIF RAHMAN)'], zones: ['West Malaysia (Peninsular · 1-2d)', 'East Malaysia (Sabah & Sarawak · 3-5d)']
    },
    id: { code: 'ID', name: 'Indonesia (Coming Soon)', symbol: 'Rp', tz: 'Asia/Jakarta', displayDecimals: 0, rateFromRM: 3500, fee: 6500, firstTopup: 50000, txCap: 1500000, dayUsed: 0, balance: 4480000, paidBalance: 4000000, freeBalance: 480000, freeLockedBalance: 0, tiers: [50000, 150000, 350000, 850000, 1500000], baseBoxFee: 63000, providers: [{ id: 'qris', rail: 'FIAT', enabled: true, name: 'QRIS Instant', desc: 'Coming Soon', subs: ['QRIS Dynamic'] }], banks: ['BCA · **** 9910'], zones: ['Jabodetabek'] }
  };
  const TREASURY = { fiatReserveRM: 196800.00, fiatLiabilityRM: 150000.00, usdtReserveRM: 85260.00, usdtLiabilityRM: 70000.00 };
  const USER_WATERMARK = { uid: 'USR-7F3A91', primaryRail: 'FIAT', fiatNetRM: 1200.00, usdtNetRM: 450.00, freshPaidSpendRM: 1620.00, user24hCashoutRM: 357.00, dest24hCashoutRM: 357.00, paidDrawCount: 42, personalRtpPct: 84.5, fiatCoverPct: 131.2, usdtCoverPct: 121.8, globalCoverPct: 128.2 };
  Object.defineProperties(USER_WATERMARK, {
    fiatNetInRM: { get: function () { return USER_WATERMARK.fiatNetRM; }, set: function (v) { USER_WATERMARK.fiatNetRM = v; } },
    usdtNetInRM: { get: function () { return USER_WATERMARK.usdtNetRM; }, set: function (v) { USER_WATERMARK.usdtNetRM = v; } },
    used24hRM: { get: function () { return USER_WATERMARK.user24hCashoutRM; }, set: function (v) { USER_WATERMARK.user24hCashoutRM = v; } }
  });
  function recomputeCover() {
    const fL = Math.max(1, TREASURY.fiatLiabilityRM), uL = Math.max(1, TREASURY.usdtLiabilityRM);
    USER_WATERMARK.fiatCoverPct = r2((TREASURY.fiatReserveRM / fL) * 100);
    USER_WATERMARK.usdtCoverPct = r2((TREASURY.usdtReserveRM / uL) * 100);
    USER_WATERMARK.globalCoverPct = r2(((TREASURY.fiatReserveRM + TREASURY.usdtReserveRM) / (fL + uL)) * 100);
    return USER_WATERMARK;
  }
  function syncSingleTotalBalance(siteKey) {
    const s=SITES[siteKey];if(!s)return null;
    s.paidBalance = r2(Math.max(0, s.paidBalance || 0)); s.freeBalance = r2(Math.max(0, s.freeBalance || 0)); s.freeLockedBalance = r2(Math.max(0, s.freeLockedBalance || 0));
    s.balance = r2(s.paidBalance + s.freeBalance + s.freeLockedBalance); return s.balance;
  }
  function localUnit(rmAmount, siteKey) {
    const s=SITES[siteKey];if(!s)return null;
    let v = Number(rmAmount || 0) * s.rateFromRM;
    if (s.displayDecimals === 0) v = Math.round(v / 1000) * 1000;
    return s.displayDecimals === 0 ? Math.max(0, Math.round(v)) : r2(v);
  }
  function fmtLocal(localAmount, siteKey) {
    const s=SITES[siteKey];if(!s)return '—';
    const dec = s.displayDecimals != null ? s.displayDecimals : 2;
    return s.symbol + (s.code==='TH'?'':' ') + Number(localAmount || 0).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  function fmtMoney(rmAmount, siteKey) { return fmtLocal(localUnit(rmAmount, siteKey), siteKey); }
  function fmtPackPrice(rmAmount, siteKey) {
    const s=SITES[siteKey];if(!s)return '—';
    if (s.displayDecimals===2 && Math.round(rmAmount * 100) % 100) return fmtMoney(rmAmount, siteKey);
    let v = Math.round(Number(rmAmount || 0) * s.rateFromRM);
    if (s.displayDecimals === 0) v = Math.round(v / 1000) * 1000;
    return s.symbol + (s.code==='TH'?'':' ') + v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
  function fmt(rmAmount, siteKey) { return fmtMoney(rmAmount, siteKey); }
  function esc(str) { return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  const MASTER_CARDS = [
    { id: 'mc-luffy', ip: '海贼王 One Piece', cat: 'op', year: 2023, set: 'OP-05 新时代的领航者', number: 'OP05-119', lang: 'JP 日版', printing: 'Manga Alt 漫画异画', title: 'Gear 5 Luffy Manga', rawArt: './assets/raw-card-manga.png', rawRM: 1450, gradedRM: { 'PSA 10': 3650, 'BGS 9.5': 3200, 'CGC 10': 2980, 'PSA 9': 1720 }, certDemo: '84920118' },
    { id: 'mc-pika-hat', ip: '宝可梦 Pokémon', cat: 'pkm', year: 2023, set: 'SVP 梵高联名特典', number: 'SVP-085', lang: 'EN 美版', printing: 'Promo 灰毡帽特典', title: 'Pikachu Grey Felt Hat', rawArt: './assets/raw-card-felt-hat.png', rawRM: 680, gradedRM: { 'PSA 10': 1850, 'BGS 9.5': 1560, 'CGC 10': 1620, 'PSA 9': 820 }, certDemo: '77310442' },
    { id: 'mc-zard', ip: '宝可梦 Pokémon', cat: 'pkm', year: 2023, set: 'SV4a 闪色宝藏 ex', number: 'SV4a-349', lang: 'JP 日版', printing: 'SAR 异画闪', title: 'Charizard ex SAR #349', rawArt: './assets/raw-card-charizard.png', rawRM: 195, gradedRM: { 'PSA 10': 420, 'BGS 9.5': 380, 'CGC 10': 390, 'PSA 9': 230 }, certDemo: '99482015' },
    { id: 'mc-moonbreon', ip: '宝可梦 Pokémon', cat: 'pkm', year: 2021, set: 'S6a 伊布英雄', number: 'S6a-095', lang: 'JP 日版', printing: 'HR 月亮伊布大异画', title: 'Umbreon VMAX Alt #095', rawArt: './assets/raw-card-umbreon.png', rawRM: 1380, gradedRM: { 'PSA 10': 2600, 'BGS 9.5': 2350, 'CGC 10': 2400, 'PSA 9': 1520 }, certDemo: '66190488' },
    { id: 'mc-sabo', ip: '海贼王 One Piece', cat: 'op', year: 2023, set: 'OP-04 谋略之王国', number: 'OP04-083', lang: 'JP 日版', printing: 'Manga 萨博漫画异画', title: 'Sabo Manga OP-04', rawArt: '', rawRM: 720, gradedRM: { 'PSA 10': 1680, 'BGS 9.5': 1480, 'CGC 10': 1510, 'PSA 9': 860 }, certDemo: '55019283' },
    { id: 'mc-shanks', ip: '海贼王 One Piece', cat: 'op', year: 2022, set: 'OP-01 冒险的黎明', number: 'OP01-120', lang: 'JP 日版', printing: 'Manga 香克斯漫画异画', title: 'Shanks Manga OP-01', rawArt: './assets/raw-card-shanks.png', rawRM: 1120, gradedRM: { 'PSA 10': 2890, 'BGS 9.5': 2580, 'CGC 10': 2640, 'PSA 9': 1450 }, certDemo: '72819044' },
    { id: 'mc-lugia', ip: '宝可梦 Pokémon', cat: 'pkm', year: 2022, set: 'S12 思辨触发', number: 'S12-110', lang: 'JP 日版', printing: 'SA 洛奇亚 V 异画', title: 'Lugia V Alt #110', rawArt: './assets/raw-card-lugia.png', rawRM: 620, gradedRM: { 'PSA 10': 1480, 'BGS 9.5': 1310, 'CGC 10': 1350, 'PSA 9': 760 }, certDemo: '61940288' },
    { id: 'mc-mew', ip: '宝可梦 Pokémon', cat: 'pkm', year: 2023, set: 'SV4a 闪色宝藏 ex', number: 'SV4a-347', lang: 'JP 日版', printing: 'SAR 泡泡梦幻', title: 'Mew ex SAR #347', rawArt: './assets/raw-card-mew.png', rawRM: 290, gradedRM: { 'PSA 10': 690, 'BGS 9.5': 610, 'CGC 10': 640, 'PSA 9': 340 }, certDemo: '88120341' }
  ];

  const PACKS = [
    { id: 'pkm-starter', cat: 'pkm', vol: 'low', published: true, poolMode: 'AUTO_BAND', stageTheme: 'cobalt', foilSkin: 'sport-tricolor-wave', title: 'Pokémon Raw & Graded', priceRM: 25, topRM: 2600, pulls: 21200, img: './assets/cut-pack-pkm-silver.png', poolVer: 'v14', weights: { chase: 0.08, epic: 0.90, rare: 6.00, base: 93.02 }, tag: 'Starter · High Hit', desc: 'High hit-rate entry pack with Mint AR/SAR cards & PSA 10 chases.', coverLayers: [{ skuId: 'i10', img: './assets/raw-card-charmeleon.png', x: 34, y: 63, scale: 0.86, rot: -11, z: 1 }, { skuId: 'i9', img: './assets/raw-card-pikachu151.png', x: 62, y: 60, scale: 0.98, rot: 7, z: 2 }] },
    { id: 'crown-chase', cat: 'pkm', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'gold', foilSkin: 'lux-obsidian-24k', title: 'Crown Chase Gold', priceRM: 45, topRM: 2600, pulls: 14900, img: './assets/cut-pack-crown-gold.png', poolVer: 'v14', weights: { chase: 0.3, epic: 2.4, rare: 12.0, base: 85.3 }, tag: 'PSA 10 大奖卡', desc: 'Flagship PSA 10 grails anchored to verified SNKRDUNK & Yuyu-tei comps.', coverLayers: [{ skuId: 'i2', img: './assets/raw-card-felt-hat.png', x: 30, y: 63, scale: 0.80, rot: -12, z: 1 }, { skuId: 'i16', img: './assets/raw-card-lugia.png', x: 70, y: 63, scale: 0.80, rot: 12, z: 2 }, { skuId: 'i18', img: './assets/raw-card-umbreon.png', x: 50, y: 59, scale: 0.98, rot: 0, z: 3 }] },
    { id: 'pkm-dragon', promo: {enabled: true, rev: 1, type: 'DISCOUNT', promoPriceRM: 63.75, startsAt: '2026-12-09', endsAt: '2026-12-13', syncRewards: false},
      cat: 'pkm', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'crimson', foilSkin: 'moto-corsa-stripe', title: 'Charizard Grail Slab', priceRM: 75, topRM: 2600, pulls: 11400, img: './assets/cut-pack-crown-gold.png', poolVer: 'v10', weights: { chase: 0.65, epic: 4.2, rare: 18.0, base: 77.15 }, tag: 'PSA 10 Dragon Pool', desc: 'Curated Charizard & Dragon-type graded slabs with instant liquidity.', coverLayers: [{ skuId: 'i3', img: './assets/raw-card-charizard.png', x: 50, y: 60, scale: 1.08, rot: -2, z: 2 }] },
    { id: 'pkm-vintage', cat: 'pkm', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'gold', foilSkin: 'gem-aurora-opal', title: '151 Masterball Vault', priceRM: 55, topRM: 2600, pulls: 9800, img: './assets/cut-pack-pkm-silver.png', poolVer: 'v12', weights: { chase: 0.45, epic: 3.0, rare: 14.5, base: 82.05 }, tag: 'JP 151 · PSA 10', desc: 'Japanese 151 Masterball Reverse & Pikachu Van Gogh graded pool.', coverLayers: [{ skuId: 'i6', img: './assets/raw-card-mewtwo.png', x: 35, y: 62, scale: 0.84, rot: -10, z: 1 }, { skuId: 'i2', img: './assets/raw-card-felt-hat.png', x: 63, y: 60, scale: 0.96, rot: 7, z: 2 }] },
    { id: 'op-yonko', promo: {enabled: true, rev: 1, type: 'EVENT', startsAt: '2026-12-09', endsAt: '2026-12-13', syncRewards: true, headline: 'BGS 9.5 Gear 5 Luffy & OP-01 Shanks', desc: 'Japanese Manga slabs · Sell Back at 93% of FMV'},
      cat: 'op', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'crimson', foilSkin: 'lux-saddle-amber', title: 'One Piece Yonko Manga', priceRM: 60, topRM: 3200, pulls: 8900, img: './assets/cut-pack-onepiece-crimson.png', poolVer: 'v09', weights: { chase: 0.4, epic: 3.1, rare: 15.0, base: 81.5 }, tag: 'BGS 9.5 / PSA 10', desc: 'Gear 5 Luffy Manga Alt Art & OP-05 Japanese graded chases.', coverLayers: [{ skuId: 'i15', img: './assets/raw-card-shanks.png', x: 34, y: 63, scale: 0.88, rot: -9, z: 1 }, { skuId: 'i1', img: './assets/raw-card-manga.png', x: 64, y: 59, scale: 0.98, rot: 6, z: 2 }] },
    { id: 'op-paramount', cat: 'op', vol: 'mid', published: true, poolMode: 'AUTO_BAND', stageTheme: 'crimson', foilSkin: 'lux-bordeaux-gilt', title: 'Grand Line Leaders', priceRM: 35, topRM: 3200, pulls: 7400, img: './assets/cut-pack-onepiece-crimson.png', poolVer: 'v08', weights: { chase: 0.16, epic: 1.60, rare: 10.00, base: 88.24 }, tag: 'Alt Art Leaders', desc: 'Balanced One Piece alt-art leader slabs & Japanese booster hits.', coverLayers: [{ skuId: 'i1', img: './assets/raw-card-manga.png', x: 50, y: 60, scale: 1.05, rot: 2, z: 2 }] },
    { id: 'emerald-eevee', cat: 'pkm', vol: 'mid', published: true, poolMode: 'AUTO_BAND', stageTheme: 'cobalt', foilSkin: 'lux-crown-emerald', title: 'Eevee Heroes Emerald', priceRM: 40, topRM: 2600, pulls: 6600, img: './assets/cut-pack-pkm-silver.png', poolVer: 'v07', weights: { chase: 0.25, epic: 2.2, rare: 12.5, base: 85.05 }, tag: 'Alt Art Evolution', desc: 'Umbreon & Eeveelution Japanese special art graded & raw hits.', coverLayers: [{ skuId: 'i18', img: './assets/raw-card-umbreon.png', x: 36, y: 62, scale: 0.86, rot: -10, z: 1 }, { skuId: 'i12', img: './assets/raw-card-eevee.png', x: 64, y: 60, scale: 0.94, rot: 9, z: 2 }] },
    { id: 'pkm-sv4a', cat: 'pkm', vol: 'low', published: true, poolMode: 'AUTO_BAND', stageTheme: 'cobalt', foilSkin: 'gem-royal-sapphire', title: 'Shiny Treasure ex JP', priceRM: 30, topRM: 2600, pulls: 5900, img: './assets/cut-pack-pkm-silver.png', poolVer: 'v06', weights: { chase: 0.12, epic: 1.20, rare: 8.50, base: 90.18 }, tag: 'SV4a · SAR Pool', desc: 'Bubble Mew & Charizard ex SAR Japanese high-class box pulls.', coverLayers: [{ skuId: 'i14', img: './assets/raw-card-mew.png', x: 38, y: 62, scale: 0.86, rot: -8, z: 1 }, { skuId: 'i3', img: './assets/raw-card-charizard.png', x: 64, y: 60, scale: 0.94, rot: 6, z: 2 }] },
    { id: 'op-romance', cat: 'op', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'crimson', foilSkin: 'game-boss-crimson', title: 'OP-01 Shanks Manga', priceRM: 80, topRM: 3200, pulls: 5200, img: './assets/cut-pack-onepiece-crimson.png', poolVer: 'v05', weights: { chase: 0.65, epic: 4.5, rare: 17.5, base: 77.35 }, tag: 'OP-01 · First Print', desc: 'Hunt OP-01 Shanks Manga PSA 10 & Gear 5 Luffy BGS 9.5.', coverLayers: [{ skuId: 'i15', img: './assets/raw-card-shanks.png', x: 50, y: 59, scale: 1.06, rot: -3, z: 2 }] },
    { id: 'pkm-vstar', cat: 'pkm', vol: 'mid', published: true, poolMode: 'AUTO_BAND', stageTheme: 'gold', foilSkin: 'lux-champagne-fluted', title: 'VSTAR Universe Gold', priceRM: 45, topRM: 2600, pulls: 4700, img: './assets/cut-pack-crown-gold.png', poolVer: 'v05', weights: { chase: 0.3, epic: 2.5, rare: 13.0, base: 84.2 }, tag: 'S12a · God Pack', desc: 'Mewtwo VSTAR SAR, AR/SAR Japanese chases & graded slabs.', coverLayers: [{ skuId: 'i6', img: './assets/raw-card-mewtwo.png', x: 50, y: 60, scale: 1.04, rot: 3, z: 2 }] },
    { id: 'pkm-van-gogh', cat: 'pkm', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'gold', foilSkin: 'lux-lapis-lazuli', title: 'Pikachu Promo Vault', priceRM: 95, topRM: 2600, pulls: 4300, img: './assets/cut-pack-crown-gold.png', poolVer: 'v04', weights: { chase: 0.85, epic: 5.0, rare: 19.0, base: 75.15 }, tag: 'PSA 10 Exclusive', desc: 'High-roller Pikachu Grey Felt Hat & Moonbreon PSA 10 showcase.', coverLayers: [{ skuId: 'i2', img: './assets/raw-card-felt-hat.png', x: 50, y: 59, scale: 1.08, rot: -1, z: 2 }] },
    { id: 'op-kingdoms', cat: 'op', vol: 'low', published: true, poolMode: 'AUTO_BAND', stageTheme: 'cobalt', foilSkin: 'moto-sky-papaya', title: 'OP-05 Awakening Pack', priceRM: 20, topRM: 3200, pulls: 3900, img: './assets/cut-pack-onepiece-crimson.png', poolVer: 'v04', weights: { chase: 0.06, epic: 0.50, rare: 4.50, base: 94.94 }, tag: 'Entry · RM 20', desc: 'Accessible RM 20 One Piece entry pull with real PSA/BGS upside.', coverLayers: [{ skuId: 'i15', img: './assets/raw-card-shanks.png', x: 50, y: 60, scale: 1.02, rot: -4, z: 2 }] },
    { id: 'pkm-obsidian', cat: 'pkm', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'crimson', foilSkin: 'lux-opera-crimson', title: 'Silver Tempest Grail', priceRM: 65, topRM: 2600, pulls: 3500, img: './assets/cut-pack-pkm-silver.png', poolVer: 'v03', weights: { chase: 0.52, epic: 3.6, rare: 16.0, base: 79.88 }, tag: 'S12 · PSA 10', desc: 'Lugia V Alt #110 PSA 10 & Dragon-class graded slab lineup.', coverLayers: [{ skuId: 'i16', img: './assets/raw-card-lugia.png', x: 50, y: 60, scale: 1.05, rot: 2, z: 2 }] },
    { id: 'op-emperors', cat: 'op', vol: 'high', published: true, poolMode: 'AUTO_BAND', stageTheme: 'gold', foilSkin: 'game-solar-armor', title: 'Emperors High-Roller', priceRM: 120, topRM: 3200, pulls: 3100, img: './assets/cut-pack-crown-gold.png', poolVer: 'v03', weights: { chase: 1.15, epic: 6.2, rare: 22.0, base: 70.65 }, tag: 'High-Roller · BGS 9.5', desc: 'Top-tier One Piece Manga slabs only: Luffy, Shanks & Sabo chases.', coverLayers: [{ skuId: 'i1', img: './assets/raw-card-manga.png', x: 35, y: 62, scale: 0.88, rot: -10, z: 1 }, { skuId: 'i15', img: './assets/raw-card-shanks.png', x: 64, y: 59, scale: 0.96, rot: 8, z: 2 }] },
    { id: 'pkm-kl-elite', cat: 'pkm', vol: 'low', published: true, poolMode: 'AUTO_BAND', stageTheme: 'cobalt', foilSkin: 'gem-tourmaline-mint', title: 'Collector Mini Pack', priceRM: 15, topRM: 1850, pulls: 2800, img: './assets/cut-pack-pkm-silver.png', poolVer: 'v02', weights: { chase: 0.01, epic: 0.10, rare: 1.00, base: 98.89 }, tag: 'Mini · RM 15', desc: 'Fast RM 15 Pokémon AR/SAR chase pack with 93% instant buyback.', coverLayers: [{ skuId: 'i9', img: './assets/raw-card-pikachu151.png', x: 50, y: 60, scale: 1.04, rot: -3, z: 2 }] }
  ];

  // Ace and Sabo keep the explicit pending-art state until matching images are available.
  const POOL_ITEMS = [
    { id: 'i1', sku: 'OP-05-119M-B95', cats: ['op'], tier: 'chase', tierLabel: 'CHASE', year: 2023, gradeEntity: 'BGS', gradeScore: '9.5', title: 'BGS 9.5 Gear 5 Luffy Manga', valRM: 3200, peak3dRM: 3260, prevRM: 3220, unitCostRM: 2680, oracleSource: 'SNKRDUNK BGS 9.5', supplyMode: 'IN_VAULT', stockQty: 10, bin: 'KL-BOX-A01', rawArt: './assets/raw-card-manga.png', img: './assets/raw-card-manga.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i15', sku: 'OP-01-120M-P10', cats: ['op'], tier: 'chase', tierLabel: 'CHASE', year: 2022, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Shanks Manga OP-01', valRM: 2890, peak3dRM: 2920, prevRM: 2880, unitCostRM: 2410, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 10, bin: 'KL-BOX-A02', rawArt: './assets/raw-card-shanks.png', img: './assets/raw-card-shanks.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i18', sku: 'PKM-S6A-095-P10', cats: ['pkm'], tier: 'chase', tierLabel: 'CHASE', year: 2021, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Umbreon VMAX Alt #095', valRM: 2600, peak3dRM: 2640, prevRM: 2600, cMaxRM: 2450, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'PREORDER_QUOTA', stockQty: 0, futuresQuota: 3, futuresHeld: 1, bin: 'PREORDER_QUOTA', rawArt: './assets/raw-card-umbreon.png', img: './assets/raw-card-umbreon.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i2', sku: 'PKM-SVP-085-P10', cats: ['pkm'], tier: 'chase', tierLabel: 'CHASE', year: 2023, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Pikachu Grey Felt Hat', valRM: 1850, peak3dRM: 1880, prevRM: 1860, unitCostRM: 1490, oracleSource: 'SNKRDUNK + Collectr PSA 10', supplyMode: 'IN_VAULT', stockQty: 12, bin: 'KL-BOX-V01', rawArt: './assets/raw-card-felt-hat.png', img: './assets/raw-card-felt-hat.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i16', sku: 'PKM-S12-110-P10', cats: ['pkm'], tier: 'chase', tierLabel: 'CHASE', year: 2022, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Lugia V Alt #110', valRM: 1480, peak3dRM: 1510, prevRM: 1470, unitCostRM: 1210, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 11, bin: 'KL-BOX-V02', rawArt: './assets/raw-card-lugia.png', img: './assets/raw-card-lugia.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i14', sku: 'PKM-SV4A-347-C10', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'CGC', gradeScore: '10', title: 'CGC 10 Mew ex SAR #347', valRM: 690, peak3dRM: 710, prevRM: 685, unitCostRM: 540, oracleSource: 'Collectr CGC 10', supplyMode: 'IN_VAULT', stockQty: 6, bin: 'KL-BOX-B01', rawArt: './assets/raw-card-mew.png', img: './assets/raw-card-mew.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i3', sku: 'PKM-SV4A-349-P10', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Charizard ex SAR #349', valRM: 420, peak3dRM: 430, prevRM: 422, unitCostRM: 335, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 8, bin: 'KL-BOX-A03', rawArt: './assets/raw-card-charizard.png', img: './assets/raw-card-charizard.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i17', sku: 'OP-05-060-P10', cats: ['op'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Monkey D. Luffy Leader Alt', valRM: 510, peak3dRM: 525, prevRM: 505, unitCostRM: 410, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 13, bin: 'KL-BOX-B02', rawArt: './assets/raw-card-luffy-leader.png', img: './assets/raw-card-luffy-leader.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i4', sku: 'OP-05-119-P9', cats: ['op'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'PSA', gradeScore: '9', title: 'PSA 9 Gear 5 Luffy SEC Alt', valRM: 310, peak3dRM: 320, prevRM: 308, unitCostRM: 245, oracleSource: 'SNKRDUNK PSA 9', supplyMode: 'IN_VAULT', stockQty: 9, bin: 'KL-BOX-B03', rawArt: './assets/raw-card-luffy-sec.png', img: './assets/raw-card-luffy-sec.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i20', sku: 'OP-02-013-P10', cats: ['op'], tier: 'epic', tierLabel: 'EPIC', year: 2022, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Portgas D. Ace Alt #013', valRM: 620, peak3dRM: 440, prevRM: 440, cMaxRM: 560, oracleSource: 'SNKRDUNK (+40.9% 暴涨停入池)', supplyMode: 'PREORDER_QUOTA', stockQty: 0, futuresQuota: 2, futuresHeld: 0, bin: 'PREORDER_QUOTA', rawArt: '', img: '', slots: 5, wh: 'KL_VAULT', disabledForGacha: true, surgePaused: true, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i5', sku: 'OP-01-016-P9', cats: ['op'], tier: 'rare', tierLabel: 'RARE', year: 2022, gradeEntity: 'PSA', gradeScore: '9', title: 'PSA 9 Nami Alt Art OP01-016', valRM: 140, peak3dRM: 145, prevRM: 140, unitCostRM: 108, oracleSource: 'SNKRDUNK PSA 9', supplyMode: 'IN_VAULT', stockQty: 14, bin: 'KL-BOX-R01', rawArt: './assets/raw-card-nami.png', img: './assets/raw-card-nami.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i6', sku: 'PKM-S12A-221-RAW', cats: ['pkm'], tier: 'rare', tierLabel: 'RARE', year: 2022, title: 'Mewtwo VSTAR SAR (Raw NM)', valRM: 95, peak3dRM: 98, prevRM: 96, unitCostRM: 72, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 18, bin: 'KL-RAW-R04', img: './assets/raw-card-mewtwo.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i7', sku: 'PKM-S8B-245-RAW', cats: ['pkm'], tier: 'rare', tierLabel: 'RARE', year: 2021, title: 'Umbreon VMAX CSR (Raw NM)', valRM: 68, peak3dRM: 70, prevRM: 69, unitCostRM: 51, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 22, bin: 'KL-RAW-R05', img: './assets/raw-card-umbreon-csr.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i8', sku: 'OP-05-098-RAW', cats: ['op'], tier: 'rare', tierLabel: 'RARE', year: 2023, title: 'Enel Leader Alt Art (Raw NM)', valRM: 78, peak3dRM: 82, prevRM: 79, unitCostRM: 58, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 16, bin: 'KL-RAW-O02', img: './assets/raw-card-enel.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i9', sku: 'PKM-SV2A-173-RAW', cats: ['pkm'], tier: 'base', tierLabel: 'BASE', year: 2023, title: 'Pikachu 151 AR (Raw NM)', valRM: 32, peak3dRM: 34, prevRM: 33, unitCostRM: 24, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 45, bin: 'KL-RAW-R01', img: './assets/raw-card-pikachu151.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i10', sku: 'PKM-SV2A-169-RAW', cats: ['pkm'], tier: 'base', tierLabel: 'BASE', year: 2023, title: 'Charmeleon AR JP (Raw NM)', valRM: 18, peak3dRM: 19, prevRM: 18, unitCostRM: 12.50, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 64, bin: 'KL-RAW-R02', img: './assets/raw-card-charmeleon.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i11', sku: 'OP-05-067-RAW', cats: ['op'], tier: 'base', tierLabel: 'BASE', year: 2023, title: 'Zoro SR Foil JP (Raw NM)', valRM: 22, peak3dRM: 24, prevRM: 22, unitCostRM: 15, oracleSource: 'Manual Lock (Aging >7d)', manualLock: true, manualAgeDays: 9, supplyMode: 'IN_VAULT', stockQty: 58, bin: 'KL-RAW-O03', img: './assets/raw-card-zoro.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-11-30 14:00' },
    { id: 'i12', sku: 'PKM-PRM-006-RAW', cats: ['pkm'], tier: 'base', tierLabel: 'BASE', year: 2024, title: 'Eevee Promo Holo (Raw NM)', valRM: 6, peak3dRM: 6, prevRM: 6, unitCostRM: 3.80, oracleSource: 'PriceCharting Raw NM', supplyMode: 'IN_VAULT', stockQty: 180, bin: 'KL-RAW-R09', img: './assets/raw-card-eevee.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i21', sku: 'OP-05-007-RAW', cats: ['op'], tier: 'base', tierLabel: 'BASE', year: 2024, title: 'Chopper Promo Foil JP (Raw NM)', valRM: 6, peak3dRM: 6, prevRM: 6, unitCostRM: 3.80, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 180, bin: 'KL-RAW-O09', img: './assets/raw-card-chopper.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i19', sku: 'OP-04-PRM-P9', cats: ['op'], tier: 'rare', tierLabel: 'RARE', year: 2023, gradeEntity: 'PSA', gradeScore: '9', title: 'PSA 9 Sabo Promo Alt #083', valRM: 108, peak3dRM: 190, prevRM: 175, unitCostRM: 142, oracleSource: 'SNKRDUNK PSA 9 (3d -43.2%)', supplyMode: 'IN_VAULT', stockQty: 3, bin: 'KL-BOX-B04', rawArt: '', img: '', slots: 5, wh: 'KL_VAULT', disabledForGacha: true, crashPaused: true, lastPriceAt: '2026-12-09 01:10' },
    { id: 'i22', sku: 'PKM-SV2A-201-B10B', cats: ['pkm'], tier: 'chase', tierLabel: 'CHASE', year: 2023, gradeEntity: 'BGS', gradeScore: '10', gradeLabel: 'Black', title: 'BGS 10 Black Charizard ex SAR #201', valRM: 4200, peak3dRM: 4300, prevRM: 4180, unitCostRM: 3500, oracleSource: 'SNKRDUNK BGS 10 Black', supplyMode: 'IN_VAULT', stockQty: 7, bin: 'KL-BOX-V03', rawArt: './assets/raw-card-charizard.png', img: './assets/raw-card-charizard.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i23', sku: 'PKM-S6A-095-B95', cats: ['pkm'], tier: 'chase', tierLabel: 'CHASE', year: 2021, gradeEntity: 'BGS', gradeScore: '9.5', gradeLabel: 'Gold', title: 'BGS 9.5 Umbreon VMAX Alt #095', valRM: 2150, peak3dRM: 2200, prevRM: 2140, unitCostRM: 1780, oracleSource: 'SNKRDUNK BGS 9.5', supplyMode: 'IN_VAULT', stockQty: 9, bin: 'KL-BOX-V04', rawArt: './assets/raw-card-umbreon.png', img: './assets/raw-card-umbreon.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i24', sku: 'PKM-SVP-085-C10P', cats: ['pkm'], tier: 'chase', tierLabel: 'CHASE', year: 2023, gradeEntity: 'CGC', gradeScore: '10', gradeLabel: 'Pristine', title: 'CGC 10 Pristine Pikachu Grey Felt Hat', valRM: 2350, peak3dRM: 2400, prevRM: 2320, unitCostRM: 1920, oracleSource: 'Collectr CGC 10 Pristine', supplyMode: 'IN_VAULT', stockQty: 8, bin: 'KL-BOX-V05', rawArt: './assets/raw-card-felt-hat.png', img: './assets/raw-card-felt-hat.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i25', sku: 'PKM-S12-110-S10', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2022, gradeEntity: 'SGC', gradeScore: '10', title: 'SGC 10 Lugia V Alt #110', valRM: 1180, peak3dRM: 1210, prevRM: 1170, unitCostRM: 950, oracleSource: 'PriceCharting SGC 10', supplyMode: 'IN_VAULT', stockQty: 11, bin: 'KL-BOX-B05', rawArt: './assets/raw-card-lugia.png', img: './assets/raw-card-lugia.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i26', sku: 'PKM-SV4A-347-T10', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'TAG', gradeScore: '10', title: 'TAG 10 Mew ex SAR #347', valRM: 740, peak3dRM: 760, prevRM: 735, unitCostRM: 590, oracleSource: 'Collectr TAG 10', supplyMode: 'IN_VAULT', stockQty: 10, bin: 'KL-BOX-B06', rawArt: './assets/raw-card-mew.png', img: './assets/raw-card-mew.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i27', sku: 'PKM-SV2A-173-A10P', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'ARS', gradeScore: '10+', title: 'ARS 10+ Pikachu 151 AR #173', valRM: 580, peak3dRM: 595, prevRM: 575, unitCostRM: 460, oracleSource: 'SNKRDUNK ARS 10+', supplyMode: 'IN_VAULT', stockQty: 12, bin: 'KL-BOX-B07', rawArt: './assets/raw-card-pikachu151.png', img: './assets/raw-card-pikachu151.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i28', sku: 'PKM-S12A-221-P10', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2022, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Mewtwo VSTAR SAR #221', valRM: 360, peak3dRM: 372, prevRM: 358, unitCostRM: 280, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 16, bin: 'KL-BOX-B08', rawArt: './assets/raw-card-mewtwo.png', img: './assets/raw-card-mewtwo.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i29', sku: 'PKM-S8B-245-P10', cats: ['pkm'], tier: 'epic', tierLabel: 'EPIC', year: 2021, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Umbreon VMAX CSR #245', valRM: 310, peak3dRM: 320, prevRM: 308, unitCostRM: 240, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 14, bin: 'KL-BOX-B09', rawArt: './assets/raw-card-umbreon-csr.png', img: './assets/raw-card-umbreon-csr.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i30', sku: 'PKM-SV2A-169-P9', cats: ['pkm'], tier: 'rare', tierLabel: 'RARE', year: 2023, gradeEntity: 'PSA', gradeScore: '9', title: 'PSA 9 Charmeleon AR JP #169', valRM: 125, peak3dRM: 130, prevRM: 124, unitCostRM: 92, oracleSource: 'SNKRDUNK PSA 9', supplyMode: 'IN_VAULT', stockQty: 19, bin: 'KL-BOX-R02', rawArt: './assets/raw-card-charmeleon.png', img: './assets/raw-card-charmeleon.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i31', sku: 'PKM-SV4A-349-RAW', cats: ['pkm'], tier: 'rare', tierLabel: 'RARE', year: 2023, title: 'Charizard ex SAR #349 (Raw NM)', valRM: 165, peak3dRM: 170, prevRM: 164, unitCostRM: 128, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 24, bin: 'KL-RAW-R06', img: './assets/raw-card-charizard.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i32', sku: 'PKM-SV4A-347-RAW', cats: ['pkm'], tier: 'rare', tierLabel: 'RARE', year: 2023, title: 'Mew ex SAR #347 (Raw NM)', valRM: 210, peak3dRM: 218, prevRM: 208, unitCostRM: 162, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 20, bin: 'KL-RAW-R07', img: './assets/raw-card-mew.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i33', sku: 'PKM-S12-110-RAW', cats: ['pkm'], tier: 'rare', tierLabel: 'RARE', year: 2022, title: 'Lugia V Alt #110 (Raw NM)', valRM: 460, peak3dRM: 475, prevRM: 458, unitCostRM: 365, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 12, bin: 'KL-RAW-R08', img: './assets/raw-card-lugia.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i34', sku: 'PKM-PRM-006-C9', cats: ['pkm'], tier: 'base', tierLabel: 'BASE', year: 2024, gradeEntity: 'CGC', gradeScore: '9', title: 'CGC 9 Eevee Promo Holo', valRM: 42, peak3dRM: 45, prevRM: 42, unitCostRM: 30, oracleSource: 'Collectr CGC 9', supplyMode: 'IN_VAULT', stockQty: 32, bin: 'KL-BOX-R03', rawArt: './assets/raw-card-eevee.png', img: './assets/raw-card-eevee.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i35', sku: 'PKM-SV2A-173-RAW2', cats: ['pkm'], tier: 'base', tierLabel: 'BASE', year: 2023, title: 'Pikachu 151 Reverse Holo (Raw NM)', valRM: 12, peak3dRM: 13, prevRM: 12, unitCostRM: 8, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 140, bin: 'KL-RAW-R10', img: './assets/raw-card-pikachu151.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i36', sku: 'OP-05-119-C10', cats: ['op'], tier: 'chase', tierLabel: 'CHASE', year: 2023, gradeEntity: 'CGC', gradeScore: '10', gradeLabel: 'Pristine', title: 'CGC 10 Pristine Gear 5 Luffy Manga', valRM: 3450, peak3dRM: 3520, prevRM: 3430, unitCostRM: 2860, oracleSource: 'Collectr CGC 10 Pristine', supplyMode: 'IN_VAULT', stockQty: 8, bin: 'KL-BOX-A04', rawArt: './assets/raw-card-manga.png', img: './assets/raw-card-manga.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i37', sku: 'OP-05-067-P10', cats: ['op'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Roronoa Zoro SR Alt #067', valRM: 290, peak3dRM: 300, prevRM: 288, unitCostRM: 225, oracleSource: 'SNKRDUNK PSA 10', supplyMode: 'IN_VAULT', stockQty: 15, bin: 'KL-BOX-B10', rawArt: './assets/raw-card-zoro.png', img: './assets/raw-card-zoro.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i38', sku: 'OP-05-098-B95', cats: ['op'], tier: 'epic', tierLabel: 'EPIC', year: 2023, gradeEntity: 'BGS', gradeScore: '9.5', gradeLabel: 'Gold', title: 'BGS 9.5 Enel Leader Alt Art', valRM: 410, peak3dRM: 420, prevRM: 405, unitCostRM: 320, oracleSource: 'SNKRDUNK BGS 9.5', supplyMode: 'IN_VAULT', stockQty: 11, bin: 'KL-BOX-B11', rawArt: './assets/raw-card-enel.png', img: './assets/raw-card-enel.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i39', sku: 'OP-01-016-RAW', cats: ['op'], tier: 'rare', tierLabel: 'RARE', year: 2022, title: 'Nami Alt Art OP01-016 (Raw NM)', valRM: 65, peak3dRM: 68, prevRM: 65, unitCostRM: 48, oracleSource: 'Yuyu-tei Raw NM', supplyMode: 'IN_VAULT', stockQty: 26, bin: 'KL-RAW-O04', img: './assets/raw-card-nami.png', slots: 1, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' },
    { id: 'i40', sku: 'OP-05-007-A10', cats: ['op'], tier: 'rare', tierLabel: 'RARE', year: 2024, gradeEntity: 'ARS', gradeScore: '10', title: 'ARS 10 Chopper Promo Foil JP', valRM: 155, peak3dRM: 160, prevRM: 154, unitCostRM: 118, oracleSource: 'SNKRDUNK ARS 10', supplyMode: 'IN_VAULT', stockQty: 13, bin: 'KL-BOX-R04', rawArt: './assets/raw-card-chopper.png', img: './assets/raw-card-chopper.png', slots: 5, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: '2026-12-22 01:10' }
  ];

  const HOME_BANNERS = [
    { id: 'bn-1', presetKey: 'crown', badge: 'THAILAND · TCG VAULT', title: 'PSA 10 Graded Slabs', sub: 'Sell Back · 93% of FMV', cta: 'Open Crown Chase Gold · ฿45', linkType: 'pack', linkTarget: 'crown-chase', customDataUrl: '' },
    { id: 'bn-2', presetKey: 'welcome', badge: 'NEW COLLECTOR PERKS', title: 'First deposit', sub: 'Promotion awaiting approval', cta: 'View details', linkType: 'modal', linkTarget: 'welcome', customDataUrl: '' },
    { id: 'bn-3', presetKey: 'yonko', badge: 'ONE PIECE MANGA VAULT', title: 'Gear 5 Luffy BGS 9.5 & Shanks OP-01 PSA 10', sub: '100% Authenticated Physical TCG Slabs', cta: 'Open Yonko Manga · ฿60', linkType: 'pack', linkTarget: 'op-yonko', customDataUrl: '' },
    { id: 'bn-4', presetKey: 'eevee', badge: 'JAPANESE 151 & EEVEE', title: 'Moonbreon PSA 10 & Pikachu Grey Felt Hat', sub: '5-Step Cinema Reveal · Inspect each card in 3D', cta: 'Open 151 Masterball · ฿55', linkType: 'pack', linkTarget: 'pkm-vintage', customDataUrl: '' }
  ];
  // Preserve the original CMS IDs. Runtime copy and locale-specific overrides have one owner.
  const FAQ_ITEMS = Array.from({length:8}, (_,i)=>({id:'fq-'+(i+1)}));
  const CMS_CONFIG = {welcomeEnabled:false,announcementText:'',waNumber:'',waLabel:'WhatsApp',waGreeting:''};

  // Deterministic 1e8 ticket engine (positional FNV-1a avalanche hash -> INVERSE_VALUE 1/valRM weighting & largest remainder)
  function rollTicket(nonce, clientSeed, subIdx) {
    const msg = 'PV-MY-V1|' + String(clientSeed || '') + '|' + (Number(nonce) || 1) + '|' + (Number(subIdx) || 0);
    let h = 2166136261;
    for (let i = 0; i < msg.length; i++) { h ^= msg.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 16; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
    return ((h >>> 0) % T1E8) + 1;
  }
  function pickByTicket(pool, ticket) { for (let i = 0; i < pool.length; i++) if (ticket >= pool[i]._tStart && ticket <= pool[i]._tEnd) return pool[i]; return pool[pool.length - 1]; }
  function largestRemainderAlloc(rawShares, totalInt, skus) {
    const floors = rawShares.map(function (v) { return Math.max(1, Math.floor(v)); });
    let rem = totalInt - floors.reduce(function (s, v) { return s + v; }, 0), idx = 0;
    const order = rawShares.map(function (v, i) { return { i: i, frac: v - Math.floor(v), sku: String(skus[i].sku || skus[i].id) }; }).sort(function (a, b) { return (b.frac - a.frac) || a.sku.localeCompare(b.sku); });
    while (rem !== 0 && order.length) {
      const t = order[idx % order.length].i;
      if (rem > 0) { floors[t] += 1; rem -= 1; } else if (floors[t] > 1) { floors[t] -= 1; rem += 1; }
      idx += 1; if (idx > order.length * 6 && rem < 0) break;
    }
    return floors;
  }
  function getCandidateSkus(pack, formFilter, poolMode) {
    const cat = pack.cat || 'pkm';
    return POOL_ITEMS.filter(function (it) {
      const avail = it.supplyMode === 'PREORDER_QUOTA' ? Math.max(0, (it.futuresQuota || 0) - (it.futuresHeld || 0)) : (it.stockQty == null ? 1 : it.stockQty);
      if (it.disabledForGacha || it.surgePaused || it.reviewRequired || avail <= 0 ||
          (it.supplyMode === 'IN_VAULT' && avail <= 5)) return false;
      if (formFilter === 'GRADED' && !it.gradeEntity) return false;
      if (formFilter === 'RAW' && it.gradeEntity) return false;
      if (poolMode === 'CURATED') return Array.isArray(pack.curatedSkus) ? pack.curatedSkus.indexOf(it.id) >= 0 : false;
      return !it.cats || it.cats.indexOf(cat) >= 0;
    });
  }
  function buildCompiledRows(pack, weights, formFilter, poolMode) {
    const cands = getCandidateSkus(pack, formFilter, poolMode);
    if (!cands.length) {
      return {
        rows: [],
        meta: {
          evRM: 0, rtpPct: 0, netMarginPct: 0,
          totalTickets: 0, deltaTickets: -T1E8, sumValid: false, invalidSkuCount: 0,
          allocMode: (pack && pack.allocMode) || 'EQUAL_IN_TIER',
          tierTotals: { chase: 0, epic: 0, rare: 0, base: 0 }
        }
      };
    }
    const tiers = { base: [], rare: [], epic: [], chase: [] };
    const tierMap = poolMode === 'CURATED' && pack && pack.curatedTierMap ? pack.curatedTierMap : null;
    const tierOf = function (it) {
      const t = (tierMap && tierMap[it.id]) || it.tier;
      return tiers[t] ? t : 'base';
    };
    const tierLabels = { chase: '大奖档 Chase', epic: '史诗档 Epic', rare: '稀有档 Rare', base: '基础档 Base' };
    cands.forEach(function (it) { tiers[tierOf(it)].push(it); });
    const allocMode = (pack && pack.allocMode) || 'EQUAL_IN_TIER';
    const customMap = allocMode === 'CUSTOM_SKU' && pack && pack.skuWeightsMap ? pack.skuWeightsMap : null;

    let w1e8;
    if (customMap) {
      w1e8 = cands.map(function (it) {
        const raw = Number(customMap[it.id]);
        if (!Number.isFinite(raw) || raw < 0) return 0;
        return Math.round(raw);
      });
    } else {
      const effW = Object.assign({ chase: 0.3, epic: 2.4, rare: 12.0, base: 85.3 }, weights || pack.weights || {});
      let fold = 0;
      ['chase', 'epic', 'rare'].forEach(function (tk) { if (!tiers[tk].length) { fold += Number(effW[tk] || 0); effW[tk] = 0; } });
      effW.base = Math.max(0, Number(effW.base || 0) + fold);
      let rawP;
      if (allocMode === 'INVERSE_FMV') {
        const invSum = {};
        Object.keys(tiers).forEach(function (tk) { invSum[tk] = tiers[tk].reduce(function (s, it) { return s + 1 / Math.max(1, it.valRM); }, 0) || 1; });
        rawP = cands.map(function (it) { const tk = tierOf(it); return (Math.max(0, Number(effW[tk] || 0)) / 100) * ((1 / Math.max(1, it.valRM)) / invSum[tk]); });
      } else {
        // Default: EQUAL_IN_TIER (equal split across SKUs inside each tier)
        rawP = cands.map(function (it) {
          const tk = tierOf(it);
          const cnt = tiers[tk].length || 1;
          return (Math.max(0, Number(effW[tk] || 0)) / 100) / cnt;
        });
      }
      const sumP = rawP.reduce(function (s, v) { return s + v; }, 0) || 1;
      w1e8 = largestRemainderAlloc(rawP.map(function (p) { return (p / sumP) * T1E8; }), T1E8, cands);
    }

    const totalTickets = w1e8.reduce(function (s, v) { return s + v; }, 0);
    const invalidSkuCount = w1e8.filter(function (v) { return v < 1; }).length;
    const sumValid = totalTickets === T1E8 && invalidSkuCount === 0;
    const tierTickets = { chase: 0, epic: 0, rare: 0, base: 0 };
    let cursor = 1, evRM = 0;
    const rows = cands.map(function (it, i) {
      const tk = tierOf(it);
      const w = w1e8[i];
      tierTickets[tk] = (tierTickets[tk] || 0) + w;
      const start = cursor;
      const end = w > 0 ? (cursor + w - 1) : cursor;
      evRM += it.valRM * (w / T1E8);
      const row = Object.assign({}, it, {
        tier: tk,
        tierLabel: tierLabels[tk] || it.tierLabel || tk,
        _w1e8: w,
        _tStart: start,
        _tEnd: end,
        odds: (w / 1000000).toFixed(4) + '%',
        tickets: w > 0 ? (start.toLocaleString('en-US') + ' - ' + end.toLocaleString('en-US')) : '无效 (0 票)'
      });
      if (w > 0) cursor = end + 1;
      return row;
    });
    const tierTotals = {
      chase: r2((tierTickets.chase / T1E8) * 100),
      epic: r2((tierTickets.epic / T1E8) * 100),
      rare: r2((tierTickets.rare / T1E8) * 100),
      base: r2((tierTickets.base / T1E8) * 100)
    };
    const rtpPct = pack.priceRM > 0 ? r2((evRM / pack.priceRM) * 100) : 0;
    return {
      rows: rows,
      meta: {
        evRM: r2(evRM),
        rtpPct: rtpPct,
        netMarginPct: r2(100 - rtpPct - 2.1),
        totalTickets: totalTickets,
        deltaTickets: totalTickets - T1E8,
        sumValid: sumValid,
        invalidSkuCount: invalidSkuCount,
        allocMode: allocMode,
        tierTotals: tierTotals
      }
    };
  }
  function compilePackPool(pack, weights, formFilter, poolMode) {
    const effForm = formFilter || pack.formFilter || 'ALL';
    const effMode = poolMode || pack.poolMode || 'AUTO_BAND';
    pack.formFilter = effForm; pack.poolMode = effMode;
    const out = buildCompiledRows(pack, weights, effForm, effMode);
    pack.compiledPool = out.rows.slice(); pack._compiledMeta = Object.assign({}, out.meta);
    if (weights) pack.weights = Object.assign({}, weights);
    recomputePackTops('my'); return pack.compiledPool;
  }
  function getPoolForPack(packId) {
    const p = PACKS.find(function (x) { return x.id === packId; });
    if(!p)return [];
    const effForm = p.formFilter || 'ALL', effMode = p.poolMode || 'AUTO_BAND';
    if (p.compiledPool && p.compiledPool.length) return p.compiledPool;
    const out = buildCompiledRows(p, p.weights, effForm, effMode);
    p.compiledPool = out.rows.slice(); p._compiledMeta = Object.assign({}, out.meta); return p.compiledPool;
  }
  function recomputePackTops() { PACKS.forEach(function (p) { const pl = p.compiledPool && p.compiledPool.length ? p.compiledPool : getPoolForPack(p.id); if (pl.length) p.topRM = Math.max.apply(null, pl.map(function (i) { return i.valRM; })); }); }

  const TOP_OPENS = [
    { id: 'top-1', title: 'BGS 9.5 Gear 5 Luffy Manga', valRM: 3200, tier: 'chase', user: 'u_9f2a', ago: '12m ago', rawArt: './assets/raw-card-manga.png', img: './assets/raw-card-manga.png', sourceKind: 'pack', packId: 'op-yonko', sourceTitle: 'One Piece Yonko Manga' },
    { id: 'top-2', title: 'PSA 10 Umbreon VMAX Alt #095', valRM: 2600, tier: 'chase', user: 'u_7c14', ago: '28m ago', rawArt: './assets/raw-card-umbreon.png', img: './assets/raw-card-umbreon.png', sourceKind: 'pack', packId: 'crown-chase', sourceTitle: 'Crown Chase Gold' },
    { id: 'top-3', title: 'PSA 10 Pikachu Grey Felt Hat', valRM: 1850, tier: 'chase', user: 'u_4b81', ago: '41m ago', rawArt: './assets/raw-card-felt-hat.png', img: './assets/raw-card-felt-hat.png', sourceKind: 'pack', packId: 'pkm-vintage', sourceTitle: '151 Masterball Vault' }
  ];
  const LIVE_OPENS = [
    { id: 'lv-1', title: 'PSA 10 Pikachu Grey Felt Hat', valRM: 1850, tier: 'chase', ago: 'Just now', user: 'u_6k31', rawArt: './assets/raw-card-felt-hat.png', img: './assets/raw-card-felt-hat.png', sourceKind: 'pack', packId: 'pkm-vintage', sourceTitle: '151 Masterball Vault' },
    { id: 'lv-2', title: 'PSA 10 Charizard ex SAR #349', valRM: 420, tier: 'epic', ago: '5s ago', user: 'u_3d19', rawArt: './assets/raw-card-charizard.png', img: './assets/raw-card-charizard.png', sourceKind: 'pack', packId: 'crown-chase', sourceTitle: 'Crown Chase Gold' },
    { id: 'lv-3', title: 'PSA 10 Shanks Manga OP-01', valRM: 2890, tier: 'chase', ago: '11s ago', user: 'u_2m90', rawArt: './assets/raw-card-shanks.png', img: './assets/raw-card-shanks.png', sourceKind: 'pack', packId: 'op-romance', sourceTitle: 'OP-01 Shanks Manga' },
    { id: 'lv-4', title: 'CGC 10 Mew ex SAR #347', valRM: 690, tier: 'epic', ago: '18s ago', user: 'u_8a02', rawArt: './assets/raw-card-mew.png', img: './assets/raw-card-mew.png', sourceKind: 'pack', packId: 'pkm-sv4a', sourceTitle: 'Shiny Treasure ex JP' },
    { id: 'lv-5', title: 'Mewtwo VSTAR SAR (Raw NM)', valRM: 95, tier: 'rare', ago: '26s ago', user: 'u_5c44', img: './assets/raw-card-mewtwo.png', sourceKind: 'pack', packId: 'pkm-starter', sourceTitle: 'Pokémon Raw & Graded' },
    { id: 'lv-6', title: 'Umbreon VMAX CSR (Raw NM)', valRM: 68, tier: 'rare', ago: '34s ago', user: 'u_9d12', img: './assets/raw-card-umbreon-csr.png', sourceKind: 'pack', packId: 'emerald-eevee', sourceTitle: 'Eevee Heroes Emerald' },
    { id: 'lv-7', title: 'Pikachu 151 AR (Raw NM)', valRM: 32, tier: 'base', ago: '43s ago', user: 'u_1e77', img: './assets/raw-card-pikachu151.png', sourceKind: 'pack', packId: 'pkm-starter', sourceTitle: 'Pokémon Raw & Graded' }
  ];
  // Seed new review examples relative to the demo day, then keep their individual timestamps fixed.
  const fixtureDay=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const fixtureDeadline=(days,hm)=>new Date(Date.parse(fixtureDay+'T'+hm+':00Z')+days*86400000).toISOString();
  const VAULT_ITEMS = [
    { id: 'v1', historyId: 'UNB-42091', skuId: 'i3', tab: 'cards', status: 'IN_VAULT', tier: 'epic', year: 2023, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Charizard ex SAR #349', valRM: 420, rawArt: './assets/raw-card-charizard.png', img: './assets/raw-card-charizard.png', slots: 5, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', holdsPhysicalStock: true, originBucket: 'paid', isFreeLocked: false, shipEligible: true, cashoutEligible: true, selected: false, shipDeadlineAt:fixtureDeadline(1,'06:12'), pulledAt: '2026-12-08 14:12' },
    { id: 'v2', historyId: 'UNB-42089', skuId: 'i2', tab: 'cards', status: 'IN_VAULT', tier: 'chase', year: 2023, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Pikachu Grey Felt Hat', valRM: 1850, rawArt: './assets/raw-card-felt-hat.png', img: './assets/raw-card-felt-hat.png', slots: 5, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', holdsPhysicalStock: true, originBucket: 'paid', isFreeLocked: false, shipEligible: true, cashoutEligible: true, selected: false, shipDeadlineAt:fixtureDeadline(1,'05:50'), pulledAt: '2026-12-08 13:50' },
    { id: 'v3', historyId: 'UNB-42087', skuId: 'i6', tab: 'cards', status: 'IN_VAULT', tier: 'rare', year: 2022, title: 'Mewtwo VSTAR SAR (Raw NM)', valRM: 95, img: './assets/raw-card-mewtwo.png', slots: 1, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', holdsPhysicalStock: true, originBucket: 'paid', isFreeLocked: false, shipEligible: true, cashoutEligible: true, selected: false, shipDeadlineAt:fixtureDeadline(1,'05:48'), pulledAt: '2026-12-08 13:48' },
    { id: 'v4', skuId: 'i18', tab: 'cards', status: 'IN_VAULT', tier: 'chase', year: 2021, gradeEntity: 'PSA', gradeScore: '10', title: 'PSA 10 Umbreon VMAX Alt #095', valRM: 2600, rawArt: './assets/raw-card-umbreon.png', img: './assets/raw-card-umbreon.png', slots: 5, wh: 'KL_VAULT', whLabel: 'KL Vault · Pre-Order Quota', supplyMode: 'PREORDER_QUOTA', holdsPreorderQuota: true, originBucket: 'paid', isFreeLocked: false, shipEligible: true, cashoutEligible: true, selected: false, shipDeadlineAt:fixtureDeadline(1,'00:50'), pulledAt: '2026-12-08 08:50' },
    { id: 'v5', skuId: 'i9', tab: 'cards', status: 'IN_VAULT', tier: 'base', year: 2023, title: 'Pikachu 151 AR (Raw NM)', valRM: 32, img: './assets/raw-card-pikachu151.png', slots: 1, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', holdsPhysicalStock: true, originBucket: 'paid', isFreeLocked: false, shipEligible: true, cashoutEligible: true, selected: false, shipDeadlineAt:fixtureDeadline(0,'11:20'), pulledAt: '2026-12-07 19:20' }
  ];
  const SELLBACK_ROWS = [
    { id: 'PBO-88412', country: 'MY', uid: 'USR-7F3A91', handle: 'col***_88', createdAt: '2026-12-09 01:42', fxVersion: 'FX-20261209-01', sellRate: 4.48, _countedIn24h: false, cards: [{ title: 'CGC 10 Mew ex SAR #347', valRM: 310 }, { title: 'PSA 9 Nami Alt Art OP01-016', valRM: 140 }, { title: 'Mewtwo VSTAR SAR (Raw NM)', valRM: 160 }], grossRM: 518.50, feeRM: 1.00, netRM: 517.50, routing: '1/1', reason: '单笔 > RM 500 · 1/1 单人复核', ruleHits: ['RC-PAY-01', 'RC-RAIL-05'], status: 'PENDING_APPROVAL', badge: 'orange', firstDispatchedAt: '', payoutLegs: [{ legId: 'L1', rail: 'FIAT', grossRM: 518.50, feeRM: 1.00, amountRM: 517.50, destMasked: 'Maybank2u ****4821', feeNote: 'RM 1.00 flat', status: 'PENDING' }], vaultedBackup: [{ id: 'v-88412-1', skuId: 'i14', tier: 'epic', year: 2023, gradeEntity: 'CGC', gradeScore: '10', title: 'CGC 10 Mew ex SAR #347', valRM: 310, rawArt: './assets/raw-card-mew.png', img: './assets/raw-card-mew.png', slots: 5, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', originBucket: 'paid' }, { id: 'v-88412-2', skuId: 'i5', tier: 'rare', year: 2022, gradeEntity: 'PSA', gradeScore: '9', title: 'PSA 9 Nami Alt Art OP01-016', valRM: 140, rawArt: './assets/raw-card-nami.png', img: './assets/raw-card-nami.png', slots: 5, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', originBucket: 'paid' }, { id: 'v-88412-3', skuId: 'i6', tier: 'rare', year: 2022, title: 'Mewtwo VSTAR SAR (Raw NM)', valRM: 160, img: './assets/raw-card-mewtwo.png', slots: 1, wh: 'KL_VAULT', whLabel: 'KL Vault Hub · In-Vault', supplyMode: 'IN_VAULT', originBucket: 'paid' }] },
    { id: 'PBO-88407', country: 'MY', uid: 'USR-8B21C4', handle: 'ahm***_tcg', createdAt: '2026-12-08 23:40', fxVersion: 'FX-20261208-01', sellRate: 4.46, cards: [{ title: 'BGS 9.5 Gear 5 Luffy Manga', valRM: 3200 }], grossRM: 2720.00, feeRM: 7.69, netRM: 2712.31, routing: '2/2', needDualSign: true, signer1: '', signer2: '', reason: '大额 > RM 2,000 · 2/2 YubiKey 异员双签', ruleHits: ['RC-PAY-02'], status: 'PENDING_APPROVAL', badge: 'orange', firstDispatchedAt: '', payoutLegs: [{ legId: 'L1', rail: 'FIAT', grossRM: 1500.00, feeRM: 1.00, amountRM: 1499.00, destMasked: 'CIMB ****3301', feeNote: 'RM 1.00', status: 'PENDING' }, { legId: 'L2', rail: 'USDT', grossRM: 1220.00, feeRM: 6.69, amountRM: 1213.31, grossUsdt: 273.54, feeUsdt: 1.50, amountUsdt: 272.04, network: 'TRC20', destMasked: 'TQx9...8k2M', feeNote: '1.50 USDT TRC20', status: 'PENDING' }], vaultedBackup: [] },
    { id: 'PBO-88401', country: 'MY', uid: 'USR-9D44E1', handle: 'kl_***_01', createdAt: '2026-12-08 21:15', fxVersion: 'FX-20261208-01', sellRate: 4.46, cards: [{ title: 'PSA 10 Charizard ex SAR #349', valRM: 420 }], grossRM: 357.00, feeRM: 1.00, netRM: 356.00, routing: 'ON_HOLD', reason: '女巫簇 CLU-MY-041 命中 · 自动挂起', ruleHits: ['RC-SYB-01'], status: 'ON_HOLD', badge: 'red', holdReason: 'SYBIL_CONFIRMED', firstDispatchedAt: '', payoutLegs: [{ legId: 'L1', rail: 'FIAT', amountRM: 356.00, destMasked: 'Maybank2u ****9104', status: 'HELD' }], vaultedBackup: [] },
    { id: 'PBO-88395', country: 'MY', uid: 'USR-4C81D2', handle: 'wei***_151', createdAt: '2026-12-08 18:05', fxVersion: 'FX-20261208-01', sellRate: 4.46, cards: [{ title: 'PSA 10 Pikachu Grey Felt Hat', valRM: 1850 }], grossRM: 1572.50, feeRM: 7.69, netRM: 1564.81, routing: '1/1', reason: 'L2 链上回执超时 (UNKNOWN) · 待 Reconcile', ruleHits: ['RC-FIN-03'], status: 'DISPATCHING', badge: 'amber', firstDispatchedAt: '2026-12-08 18:08', payoutLegs: [{ legId: 'L1', rail: 'FIAT', grossRM: 1001.00, feeRM: 1.00, amountRM: 1000.00, destMasked: 'Public Bank ****1190', feeNote: 'RM 1.00', status: 'PAID' }, { legId: 'L2', rail: 'USDT', grossRM: 571.50, feeRM: 6.69, amountRM: 564.81, grossUsdt: 128.13, feeUsdt: 1.50, amountUsdt: 126.63, network: 'TRC20', destMasked: 'TLm4...9p7X', feeNote: '1.50 USDT TRC20', status: 'UNKNOWN' }], vaultedBackup: [] },
    { id: 'PBO-88390', country: 'MY', uid: 'USR-7F3A91', handle: 'col***_88', createdAt: '2026-12-08 13:20', fxVersion: 'FX-20261208-01', sellRate: 4.46, cards: [{ title: 'PSA 10 Charizard ex SAR #349', valRM: 420 }], grossRM: 357.00, feeRM: 1.00, netRM: 356.00, routing: 'AUTO', reason: '自动秒付阈值内 (<= RM 500)', ruleHits: [], status: 'COMPLETED', badge: 'green', firstDispatchedAt: '2026-12-08 13:20', payoutLegs: [{ legId: 'L1', rail: 'FIAT', amountRM: 356.00, destMasked: 'Maybank2u ****4821', status: 'PAID' }], vaultedBackup: [] }
  ];
  const PROCUREMENT_ORDERS = [
    { id: 'PRC-202612-03', parcelId: 'PKG-20261208-0207', country: 'MY', uid: 'USR-8B21C4', skuId: 'i18', title: 'PSA 10 Umbreon VMAX Alt #095', gradeTarget: 'PSA 10', soldAtRM: 2600, cMaxRM: 2450, liveMarketRM: 2560, actualCostRM: 0, slaHoursLeft: 51, status: 'TO_BUY', buyer: '', boughtAt: '', certNo: '', verifiedGrade: '', resolution: '' },
    { id: 'PRC-202612-02', parcelId: 'PKG-20261206-0181', country: 'MY', uid: 'USR-3F19A0', skuId: 'i18', title: 'PSA 10 Umbreon VMAX Alt #095', gradeTarget: 'PSA 10', soldAtRM: 2600, cMaxRM: 2450, liveMarketRM: 2560, actualCostRM: 2410, slaHoursLeft: 30, status: 'BOUGHT', buyer: '采购-B', boughtAt: '2026-12-08 16:20', certNo: '', verifiedGrade: '', resolution: '' },
    { id: 'PRC-202612-01', parcelId: 'PKG-20261205-0155', country: 'MY', uid: 'USR-4C81D2', skuId: 'i18', title: 'PSA 10 Umbreon VMAX Alt #095', gradeTarget: 'PSA 10', soldAtRM: 2600, cMaxRM: 2450, liveMarketRM: 2520, actualCostRM: 2380, slaHoursLeft: 0, status: 'ARRIVED_VERIFIED', buyer: '采购-A', boughtAt: '2026-12-05 14:10', certNo: '89210447', verifiedGrade: 'PSA 10', resolution: '已验 PSA 10 入 KL 仓合箱' }
  ];
  const SHIPMENT_ROWS = [
    { id: 'PKG-20261208-0207', country: 'MY', uid: 'USR-8B21C4', handle: 'ahm***_tcg', zone: 'WEST', slotsUsed: 10, boxFeeRM: 18.00, insFeeRM: 45.30, insuranceRatePct: 1.5, insuranceMinRM: 1, feePaidRM: 63.30, shpRef: 'SHP-KLV-7A9C1207', status: 'WAITING_BUY', pendingProcCount: 1, items: [{ skuId: 'i3', title: 'PSA 10 Charizard ex SAR #349', valRM: 420, slots: 5, ready: true }, { skuId: 'i18', title: 'PSA 10 Umbreon VMAX Alt #095', valRM: 2600, slots: 5, ready: false }], trackingNo: '', carrier: '', actualCarrierCostRM: 0, cogsRM: 0 },
    { id: 'PKG-20261206-0181', country: 'MY', uid: 'USR-3F19A0', handle: 'lim***_90', zone: 'WEST', slotsUsed: 5, boxFeeRM: 18.00, insFeeRM: 39.00, insuranceRatePct: 1.5, insuranceMinRM: 1, feePaidRM: 57.00, shpRef: 'SHP-KLV-3F190181', status: 'WAITING_BUY', pendingProcCount: 1, items: [{ skuId: 'i18', title: 'PSA 10 Umbreon VMAX Alt #095', valRM: 2600, slots: 5, ready: false }], trackingNo: '', carrier: '', actualCarrierCostRM: 0, cogsRM: 0 },
    { id: 'PKG-20261207-0201', country: 'MY', uid: 'USR-7F3A91', handle: 'col***_88', zone: 'WEST', slotsUsed: 6, feePaidRM: 25.50, shpRef: 'SHP-KLV-4B8E9201', status: 'READY_TO_SHIP', pendingProcCount: 0, items: [{ title: 'PSA 10 Charizard ex SAR #349', slots: 5, ready: true }, { title: 'Mewtwo VSTAR SAR (Raw NM)', slots: 1, ready: true }], trackingNo: '', carrier: '', actualCarrierCostRM: 0, cogsRM: 0 },
    { id: 'PKG-20261207-0194', country: 'MY', uid: 'USR-7F3A91', handle: 'col***_88', zone: 'WEST', slotsUsed: 11, feePaidRM: 53.00, shpRef: 'SHP-KLV-9F2D4194', status: 'DISPATCHED', pendingProcCount: 0, items: [{ title: 'PSA 10 Pikachu Grey Felt Hat', slots: 5, ready: true }, { title: 'PSA 10 Charizard ex SAR #349', slots: 5, ready: true }, { title: 'Pikachu 151 AR (Raw NM)', slots: 1, ready: true }], trackingNo: 'DHL-MY-60849194', carrier: 'DHL eCommerce MY', actualCarrierCostRM: 15.80, cogsRM: 1849.00 }
  ];
  const ORDERS = [
    { id: 'PKG-20261207-0201', date: '2026-12-07', kind: 'shipment', label: '15-Slot Shipment', detail: 'West MY · 6/15 Slots · 1 Box', amountRM: 25.50, status: 'Ready to Ship', chip: 'muted', shpRef: 'SHP-KLV-4B8E9201' },
    { id: 'PKG-20261207-0194', date: '2026-12-07', kind: 'shipment', label: '15-Slot Shipment', detail: 'West MY · 11/15 Slots · 1 Box', amountRM: 53.00, status: 'Dispatched · DHL MY', chip: 'ok', trackingNo: 'DHL-MY-60849194', shpRef: 'SHP-KLV-9F2D4194' },
    { id: 'PBO-88412', date: '2026-12-09', kind: 'payout', label: 'Mall Cashout (85%)', detail: '3 Cards · Maybank2u ****4821', sub: 'Total Value ฿610.00 · 85% RM 518.50 − Fee RM 1.00', amountRM: 517.50, status: 'Pending 1/1 Review', chip: 'warn', cancelable: true, payoutLegs: SELLBACK_ROWS[0].payoutLegs },
    { id: 'PBO-88390', date: '2026-12-08', sourceRollId: 'UNB-42072', kind: 'payout', label: 'Mall Cashout (85%)', detail: 'PSA 10 Charizard ex SAR #349 -> Maybank2u ****4821', sub: 'Value ฿420.00 · 85% RM 357.00 − Fee RM 1.00', amountRM: 356.00, status: 'Completed · Instant Transfer', chip: 'ok', payoutLegs: SELLBACK_ROWS[4].payoutLegs }
  ];
  const USER_PROFILES = [
    { uid: 'USR-7F3A91', handle: 'col***_88', fullHandle: 'collector_kl_88', ageDays: 41, level: '12 级 · 白银 II', riskLevel: 'LOW', sybil: 'CLEAN', primaryRail: 'FIAT', fiatNetRM: 1200.00, usdtNetRM: 450.00, firstDepositCompleted: true, destMasked: '—', linkedUids: [], frozen: false, isLivePlayer: true },
    { uid: 'USR-8B21C4', handle: 'ahm***_tcg', fullHandle: 'ahmad_tcg', ageDays: 29, level: '9 级 · 青铜 II', riskLevel: 'LOW', sybil: 'CLEAN', primaryRail: 'FIAT', fiatNetRM: 2200.00, usdtNetRM: 1400.00, firstDepositCompleted: true, destMasked: '—', linkedUids: [], frozen: false, isLivePlayer: false },
    { uid: 'USR-4C81D2', handle: 'wei***_151', fullHandle: 'weijie_151', ageDays: 18, level: '6 级 · 青铜 I', riskLevel: 'MEDIUM', sybil: 'CLEAN', primaryRail: 'USDT', fiatNetRM: 1000.00, usdtNetRM: 980.00, firstDepositCompleted: true, destMasked: '—', linkedUids: [], frozen: false, isLivePlayer: false },
    { uid: 'USR-9D44E1', handle: 'kl_***_01', fullHandle: 'kl_farm_01', ageDays: 3, level: '2 级 · 入门', riskLevel: 'HIGH', sybil: 'SYBIL_CONFIRMED', primaryRail: 'FIAT', fiatNetRM: 100.00, usdtNetRM: 0.00, firstDepositCompleted: false, destMasked: '—', linkedUids: ['USR-9D44E2', 'USR-9D44E3', 'USR-9D44E4'], frozen: true, isLivePlayer: false }
  ];
  const DEPOSITS = [
    { id: 'DEP-20261208-904', snapshotSite: 'my', date: '2026-12-08', rail: 'FIAT', method: 'DuitNow', rm: 250.00, status: 'Completed', chip: 'ok' },
    { id: 'DEP-20261208-881', snapshotSite: 'my', date: '2026-12-08', rail: 'USDT', method: 'USDT · TRC20 (50.00 USDT, Rate 4.40)', rm: 220.00, usdt: 50.00, network: 'TRC20', rate: 4.40, fxVer: 'FX-20261208-01', status: 'Completed', chip: 'ok' },
    { id: 'RDM-20261206-710', snapshotSite: 'my', date: '2026-12-06', rail: 'CODE', method: 'Promo Redeem Code (****)', rm: 10.00, status: 'Redeemed', chip: 'ok' }
  ];
  const PACK_HISTORY = [
    { id: 'UNB-42091', date: '2026-12-08', nonce: 1, subIdx: 0, seed: 'collector-kl-20261207', ticket: 1507686, packId: 'crown-chase', pack: 'Crown Chase Gold', skuId: 'i3', item: 'PSA 10 Charizard ex SAR #349', costRM: 45, valRM: 420.00, disposition: 'KEPT (Vault)', time: '14:12' },
    { id: 'UNB-42089', date: '2026-12-08', nonce: 41, subIdx: 0, seed: 'collector-kl-20261207', ticket: 240865, packId: 'pkm-vintage', pack: '151 Masterball Vault', skuId: 'i2', item: 'PSA 10 Pikachu Grey Felt Hat', costRM: 90, valRM: 1850.00, disposition: 'KEPT (Vault)', time: '13:50' },
    { id: 'UNB-42087', date: '2026-12-08', nonce: 34, subIdx: 0, seed: 'collector-kl-20261207', ticket: 2652774, packId: 'pkm-starter', pack: 'Pokémon Raw & Graded', skuId: 'i6', item: 'Mewtwo VSTAR SAR (Raw NM)', costRM: 25, valRM: 95.00, disposition: 'KEPT (Vault)', time: '13:48' },
    { id: 'UNB-42081', date: '2026-12-08', nonce: 30, subIdx: 0, seed: 'collector-kl-20261207', ticket: 25599001, packId: 'pkm-starter', pack: 'Pokémon Raw & Graded', skuId: 'i10', item: 'Charmeleon AR JP (Raw NM)', costRM: 25, valRM: 18.00, disposition: '社区回购 93%', time: '11:24' },
    { id: 'UNB-42072', date: '2026-12-07', nonce: 29, subIdx: 0, seed: 'collector-kl-20261207', ticket: 1959166, packId: 'crown-chase', pack: 'Crown Chase Gold', skuId: 'i3', item: 'PSA 10 Charizard ex SAR #349', costRM: 45, valRM: 420.00, disposition: '商城折现 85% (PBO-88390)', time: '21:05' },
    { id: 'UNB-42068', date: '2026-12-07', nonce: 13, subIdx: 0, seed: 'collector-kl-20261207', ticket: 17627831, packId: 'crown-chase', pack: 'Crown Chase Gold', skuId: 'i9', item: 'Pikachu 151 AR (Raw NM)', costRM: 45, valRM: 32.00, disposition: '社区回购 93%', time: '19:42' }
  ];
  const REVENUE_STATS = { depositsFiatRM: 196200.00, depositsUsdtRM: 72200.00, depositsRM: 268400.00, cashoutsFiatRM: 37000.00, cashoutsUsdtRM: 14480.00, cashoutsRM: 51480.00, paidSpendRM: 184200.00, freeSpendRM: 28750.00, packsRM: 212950.00, paidOpens: 3680, freeOpens: 530, packsOpens: 4210, buybackPaidRM: 62400.00, buybackFreeRM: 11200.00, shipRM: 2632.00, shipParcels: 214, insuranceReserveRM: 1840.00, freightExpenseRM: 3443.00, shippedCogsRM: 19850.00, procurementPaidRM: 0, damageWriteoffRM: 320.00, fxSpreadRM: 2680.00 };

  function recordFreightExpense(actualFreightRM, cogsRM, parcelId) {
    REVENUE_STATS.freightExpenseRM = r2(REVENUE_STATS.freightExpenseRM + (Number(actualFreightRM) || 0));
    REVENUE_STATS.shippedCogsRM = r2(REVENUE_STATS.shippedCogsRM + (Number(cogsRM) || 0));
    const sh = SHIPMENT_ROWS.find(function (x) { return x.id === parcelId; });
    if (sh) { sh.actualCarrierCostRM = r2(actualFreightRM); sh.cogsRM = r2(cogsRM); }
  }
  function releaseSupplyOnce(items) {
    (items || []).forEach(function (it) {
      if (!it || it._quotaReleased) return;
      const sku = POOL_ITEMS.find(function (p) { return p.id === it.skuId || p.title === it.title; });
      if (it.holdsPreorderQuota || (sku && sku.supplyMode === 'PREORDER_QUOTA' && it.holdsPreorderQuota !== false)) { if (sku) sku.futuresHeld = Math.max(0, (sku.futuresHeld || 1) - 1); it.holdsPreorderQuota = false; it._quotaReleased = true; }
      else if (it.holdsPhysicalStock && sku && sku.stockQty != null) { sku.stockQty += 1; it.holdsPhysicalStock = false; it._quotaReleased = true; }
    });
  }
  function syncValAcrossSurfaces(oldTitle, newValRM, skuId) {
    const matchObj = function (x) { return skuId ? (x.skuId ? x.skuId === skuId : x.title === oldTitle) : x.title === oldTitle; };
    const source = POOL_ITEMS.find(matchObj);
    if (source) source.valRM = Number(newValRM) || source.valRM;
    PROCUREMENT_ORDERS.forEach(function (p) { if (matchObj(p)) p.liveMarketRM = Number(newValRM) || p.liveMarketRM; });
    PACKS.forEach(function (p) { if (p.published === false && p.poolMode !== 'CURATED') p.compiledPool = null; });
    recomputePackTops();
  }
  function unlockBonusVaultItems() {
    let cnt = 0;
    window.PV_PROMO_WALLETS.myVaultItems(VAULT_ITEMS).forEach(function (x) {
      if (x.tab === 'locked' || x.isFreeLocked || x.originBucket === 'free_locked') {
        x.tab = 'cards'; x.status = 'IN_VAULT'; x.isFreeLocked = false; x.originBucket = 'free'; x.shipEligible = true; x.cashoutEligible = true;
        x.wh = x.wh || 'TH_MAIN'; x.whLabel = x.whLabel || 'Main warehouse'; cnt += 1;
      }
    });
    const s = SITES.th;
    if (s.freeLockedBalance > 0) { s.freeBalance = r2(s.freeBalance + s.freeLockedBalance); s.freeLockedBalance = 0; syncSingleTotalBalance('th'); }
    return cnt;
  }
  function cancelPayoutOrder(orderId) {
    const o = ORDERS.find(function (x) { return x.id === orderId; }), ar = SELLBACK_ROWS.find(function (r) { return r.id === orderId; });
    if (!o || o.cancelled || !o.cancelable || !ar || (o.uid || 'USR-7F3A91') !== ar.uid || ar.firstDispatchedAt
      || ['COMPLETED','PARTIALLY_PAID','REJECTED','CANCELLED_UNEXECUTED'].includes(ar.status)
      || ar.payoutLegs?.some(l=>['PAID','UNKNOWN','FAILED','FAILED_CONFIRMED'].includes(l.status))) return false;
    o.cancelled = true; o.cancelable = false; o.status = 'Cancelled · Cards Restored'; o.chip = '';
    window.PV_ORDER_HISTORY.restore(ar, o.vaultedBackup?.length ? o.vaultedBackup : ar.vaultedBackup || []);
    if (ar) {
      ar.status = 'CANCELLED_UNEXECUTED'; ar.badge = 'gray';
      (ar.payoutLegs || []).forEach(function (l) { l.status = 'CANCELLED'; });
      if (ar.uid === USER_WATERMARK.uid && ar._countedIn24h !== false) {
        const dec = r2(ar.grossRM || ar.netRM || o.amountRM || 0);
        USER_WATERMARK.user24hCashoutRM = Math.max(0, r2(USER_WATERMARK.user24hCashoutRM - dec));
        USER_WATERMARK.dest24hCashoutRM = Math.max(0, r2(USER_WATERMARK.dest24hCashoutRM - dec));
        SITES.th.dayUsed = USER_WATERMARK.user24hCashoutRM;ar._countedIn24h=false;
      }
    }
    return true;
  }
  recomputeCover(); recomputePackTops();
  return { T1E8, ICONS, SITES, SHIPPING_CONFIG, FX_CONFIG, REFERRAL_CONFIG, REF_RECORDS, TREASURY, USER_WATERMARK, MASTER_CARDS, recomputeCover, syncSingleTotalBalance, localUnit, fmtLocal, fmtMoney, fmtPackPrice, fmt, esc, PACKS, POOL_ITEMS, HOME_BANNERS, FAQ_ITEMS, CMS_CONFIG, rollTicket, pickByTicket, largestRemainderAlloc, buildCompiledRows, compilePackPool, getPoolForPack, recomputePackTops, recordFreightExpense, releaseSupplyOnce, syncValAcrossSurfaces, unlockBonusVaultItems, cancelPayoutOrder, TOP_OPENS, LIVE_OPENS, VAULT_ITEMS, SELLBACK_ROWS, SHIPMENT_ROWS, PROCUREMENT_ORDERS, USER_PROFILES, ORDERS, DEPOSITS, PACK_HISTORY, REVENUE_STATS };
})();

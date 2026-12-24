// V10.8 NATIVE IDIOMATIC COPY PACKS (EN / BM / 简中 / 繁中 FOR PURE-TCG STOREFRONT + ADMIN LOCALE ENGINE)
window.PV_I18N_CONTENT = (function () {
  function cfgVals() {
    const D = window.PV_DATA || {}, PR = window.PV_PROMOS;
    const rc = D.REFERRAL_CONFIG, s=D.SITES?.th;
    let gp = null;
    try { if (PR && typeof PR.currentPeriod === 'function') gp = PR.currentPeriod(); } catch (_) {}
    const finite = function (v) { return typeof v==='number' && Number.isFinite(v) && v>=0 ? v : null; };
    const fPct = function (v) { const n = finite(v); return n == null ? null : String(Math.round(n * 100) / 100); };
    const minTop = finite(s?.firstTopup);
    const maxBox=window.LP_RULES?.maxBox();
    const refOn = rc && typeof rc.enabled === 'boolean' ? rc.enabled : null;
    const referralReady = refOn !== null && (refOn === false || [finite(rc.minQualifyingTopupRM), fPct(rc.inviterPct), fPct(rc.inviteeBonusPct), finite(rc.inviteeBonusCapRM), finite(rc.coolingDays)].every(function (v) { return v != null; }));
    const siteReady = !!s && minTop != null;
    const shippingReady=!!window.LP_RULES?.firstReady()&&LP_RULES.plugged('CMP-FIRST-TOPUP');
    const globalReady = gp?.active===true && !!PR.getActiveGlobalPeriod(true) && [finite(gp.bonusPermille), finite(gp.minTopupRM), finite(gp.bonusCapRM), finite(gp.maxUsesPerUser)].every(function (v) { return v != null; });
    const weekly = PR && PR.WEEKLY_LOGIN;
    return {
      minTop,maxBox,
      invPct: fPct(rc && rc.inviterPct), bonPct: fPct(rc && rc.inviteeBonusPct),
      bonCap: finite(rc && rc.inviteeBonusCapRM), coolDays: finite(rc && rc.coolingDays), refOn: refOn,
      referralReady: referralReady, siteReady: siteReady, shippingReady: shippingReady,
      limit: globalReady ? PR.bonusLimit(gp) : null,
      gpPct: gp && fPct(gp.bonusPermille / 10), gpMin: gp && finite(gp.minTopupRM), gpCap: gp && finite(gp.bonusCapRM), gpUses: gp && finite(gp.maxUsesPerUser), globalReady: globalReady,
      weeklyOn: weekly ? !!PR.weeklyOpen?.() : false
    };
  }
  function buildBannerCopy(bn, lang) {
    const D = window.PV_DATA || {}, c = cfgVals(), lg = lang || 'en';
    const pk = bn.linkType === 'pack' && D.PACKS
      ? (D.PACKS.find(function (p) { return p.id === bn.linkTarget && p.published !== false; }) || null) : null;
    const resolveCta = function () {
      if (bn.linkType === 'none') return '';
      if (bn.linkType === 'view') {
        const isV = bn.linkTarget === 'vault';
        return lg === 'th' ? (isV?'เปิดคลังการ์ด':'ดูรางวัล') : lg === 'ms' ? (isV ? 'Buka Koleksi' : 'Lihat Ganjaran') : (lg === 'zh-Hans' ? (isV ? '进入藏品库' : '查看福利') : (lg === 'zh-Hant' ? (isV ? '前往藏品庫' : '查看福利') : (isV ? 'Open Vault' : 'Explore Rewards')));
      }
      if (bn.linkType === 'modal') {
        const isDep = bn.linkTarget === 'deposit' || bn.linkTarget === 'welcome';
        return lg === 'th' ? (isDep?'เติมเงิน':'รับสิทธิ์') : lg === 'ms' ? (isDep ? 'Deposit Sekarang' : 'Tebus Ganjaran Baru') : (lg === 'zh-Hans' ? (isDep ? '立即充值' : '领取新人礼包') : (lg === 'zh-Hant' ? (isDep ? '立即儲值' : '領取新手禮包') : (isDep ? 'Deposit Now' : 'Claim Starter Perks')));
      }
      const nm = pk ? (D.packName ? D.packName(pk) : pk.title) : null;
      let pr = null;
      try { if (pk && window.PV_PACK_PROMO && typeof window.PV_PACK_PROMO.getEffectivePackPriceRM === 'function') pr = window.PV_PACK_PROMO.getEffectivePackPriceRM(pk); } catch (_) {}
      if (bn.linkType === 'pack' && (!pk || nm == null || pr == null)) return '';
      if (lg === 'th') return `เปิด ${nm} · ฿${pr}`;
      if (lg === 'zh-Hans') return `开启 ${nm} · ฿${pr}`;
      if (lg === 'zh-Hant') return `開啟 ${nm} · ฿${pr}`;
      return `Open ${nm} · ฿${pr}`;
    };
    const key = bn.presetKey || 'crown';
    if (key === 'crown') {
      const m = {
        en: { badge: 'THAILAND · TCG VAULT', title: 'PSA 10 Graded Slabs', sub: 'Sell Back · 93% of FMV' },
        th: { badge: 'คลังการ์ด TCG', title: 'การ์ดเกรด PSA 10', sub: 'ขายคืน · 93% ของ FMV' },
        'zh-Hans': { badge: '泰国 TCG 实卡金库', title: 'PSA 10 评级卡', sub: '一键卖回 · FMV 的 93%' },
        'zh-Hant': { badge: '泰國 TCG 實卡金庫', title: 'PSA 10 鑑定卡', sub: '一鍵賣回 · FMV 的 93%' }
      }[lg] || {};
      return Object.assign({}, m, { cta: resolveCta() });
    }
    if (key === 'welcome') {
      if (!c.siteReady || !c.shippingReady || !c.referralReady || c.refOn == null) return null;
      const min=window.PV_CASHIER_DETAIL.minimum(lg,c.minTop);
      if(!min)return null;
      const enSub = c.refOn === true ? `Deposit ${min}. Sign up via a friend link for +${c.bonPct}% bonus (cap ฿${c.bonCap}). Insurance is extra.` : `Deposit ${min} to cover up to ฿${c.maxBox} base shipping. Insurance is extra.`;
      const msSub = c.refOn === true ? `Deposit ${min}. Daftar melalui pautan kawan untuk bonus +${c.bonPct}% (had ฿${c.bonCap}). Insurans dicaj berasingan.` : `Deposit ${min} untuk baucar pos asas hingga ฿${c.maxBox}. Insurans dicaj berasingan.`;
      const scSub = c.refOn === true ? `通过好友链接注册首充另享 ${c.bonPct}% 加赠（最高 ฿${c.bonCap}）· 最高抵 ฿${c.maxBox} 基础运费` : `运费抵扣券最高抵 ฿${c.maxBox} 基础运费 · 运输保价费另付`;
      const tcSub = c.refOn === true ? `透過好友連結註冊首儲另享 ${c.bonPct}% 加贈（最高 ฿${c.bonCap}）· 最高折抵 ฿${c.maxBox} 基礎運費` : `運費折抵券最高折抵 ฿${c.maxBox} 基礎運費 · 運輸保價費另付`;
      const m = {
        en: { badge: 'NEW COLLECTOR PERKS', title: "First Deposit: One Box's Base Shipping Covered", sub: enSub },
        th: { badge: 'สิทธิ์สำหรับสมาชิกใหม่', title: 'เติมเงินครั้งแรก', sub: 'ดูเงื่อนไขค่าจัดส่ง' },
        ms: { badge: 'GANJARAN AHLI BARU', title: 'Deposit Pertama: Pos Asas 1 Kotak Ditanggung', sub: msSub },
        'zh-Hans': { badge: '大马新藏家首充礼遇', title: `首充满 ${min} 送 1 箱基础运费抵扣券`, sub: scSub },
        'zh-Hant': { badge: '大馬新藏家首儲禮遇', title: `首儲滿 ${min} 贈 1 箱基礎運費折抵券`, sub: tcSub }
      }[lg] || {};
      return Object.assign({}, m, { cta: resolveCta() });
    }
    if (key === 'yonko') {
      const m = {
        en: { badge: 'ONE PIECE MANGA VAULT', title: 'Gear 5 Luffy BGS 9.5 & Shanks OP-01 PSA 10', sub: '100% Authenticated Physical TCG Slabs' },
        th: { badge: 'การ์ดมังงะ ONE PIECE', title: 'Gear 5 Luffy BGS 9.5 & Shanks OP-01 PSA 10', sub: 'การ์ดเกรดของแท้ 100%' },
        ms: { badge: 'PETI BESI MANGA ONE PIECE', title: 'Gear 5 Luffy BGS 9.5 & Shanks OP-01 PSA 10', sub: '100% Slab TCG Fizikal Tulen' },
        'zh-Hans': { badge: '海贼王漫画异画专场', title: '五档路飞 BGS 9.5 & 红发 OP-01 PSA 10', sub: '100% 正品实体评级卡' },
        'zh-Hant': { badge: '航海王漫畫異畫專場', title: '五檔魯夫 BGS 9.5 & 紅髮 OP-01 PSA 10', sub: '100% 正品實體鑑定卡' }
      }[lg] || {};
      return Object.assign({}, m, { cta: resolveCta() });
    }
    if (key === 'eevee') {
      const m = {
        en: { badge: 'JAPANESE 151 & EEVEE', title: 'Moonbreon PSA 10 & Pikachu Grey Felt Hat', sub: '5-Step Cinema Reveal · Inspect each card in 3D' },
        th: { badge: '151 และอีวุยญี่ปุ่น', title: 'Moonbreon PSA 10 & Pikachu Grey Felt Hat', sub: 'เปิดซอง 5 ขั้นตอน · ดูการ์ดแบบ 3 มิติ' },
        ms: { badge: 'JP 151 & EEVEE HEROES', title: 'Moonbreon PSA 10 & Pikachu Grey Felt Hat', sub: 'Dedahan Sinema 5 Langkah · Lihat setiap kad dalam 3D' },
        'zh-Hans': { badge: '日版 151 与伊布英雄', title: '月亮伊布 PSA 10 & 灰毡帽皮卡丘特典', sub: '沉浸开包 · 3D 看卡' },
        'zh-Hant': { badge: '日版 151 與伊布英雄', title: '月亮伊布 PSA 10 & 灰氈帽皮卡丘特典', sub: '沉浸開包 · 3D 看卡' }
      }[lg] || {};
      return Object.assign({}, m, { cta: resolveCta() });
    }
    return null;
  }
  const HOW_STEPS = {
    en: [
      { num: '1', kind: 'packs', title: 'Pick a pack', desc: 'Check the odds for each card or try a free demo.', footIcon: 'packs', footTitle: 'Pokémon & One Piece', footSub: 'Physical trading cards' },
      { num: '2', kind: 'reveal', title: 'Reveal your card', desc: 'Watch the reveal or skip straight to the cards.', footIcon: 'shield', footTitle: 'Verifiable draws', footSub: 'Check each result in your account' },
      { num: '3', kind: 'vault', title: 'Sell Back or keep', desc: 'Sell a card in one tap or keep it in your Vault.', footIcon: 'coins', footTitle: 'Sell Back · 93% of FMV', footSub: 'Cashout and shipping in Vault' }
    ],
    ms: [
      { num: '1', kind: 'packs', title: 'Pilih pek', desc: 'Semak peluang setiap kad atau cuba demo percuma.', footIcon: 'packs', footTitle: 'Pokémon & One Piece', footSub: 'Kad koleksi fizikal' },
      { num: '2', kind: 'reveal', title: 'Buka pek', desc: 'Tonton pembukaan atau terus lihat kad anda.', footIcon: 'shield', footTitle: 'Cabutan boleh disahkan', footSub: 'Semak keputusan dalam akaun' },
      { num: '3', kind: 'vault', title: 'Jual balik atau simpan', desc: 'Jual kad dengan satu ketikan atau simpan dalam Koleksi.', footIcon: 'coins', footTitle: 'Jual Balik · 93% FMV', footSub: 'Tunai dan penghantaran di Koleksi' }
    ],
    'zh-Hans': [
      { num: '1', kind: 'packs', title: '选卡包', desc: '先看每张卡的抽中概率，也可以免费试抽。', footIcon: 'packs', footTitle: '宝可梦与海贼王', footSub: '实体收藏卡' },
      { num: '2', kind: 'reveal', title: '开包', desc: '逐张揭晓，也可以跳过动画，直接看结果。', footIcon: 'shield', footTitle: '每次开包都可验真', footSub: '在账户里核对抽卡结果' },
      { num: '3', kind: 'vault', title: '卖回或收藏', desc: '单张卡可一键卖回，也可以先放进藏品库。', footIcon: 'coins', footTitle: '卖回 · FMV 的 93%', footSub: '折现和发货在藏品库办理' }
    ],
    'zh-Hant': [
      { num: '1', kind: 'packs', title: '選卡包', desc: '先看每張卡的抽中機率，也可以免費試抽。', footIcon: 'packs', footTitle: '寶可夢與航海王', footSub: '實體收藏卡' },
      { num: '2', kind: 'reveal', title: '開包', desc: '逐張揭曉，也可以略過動畫，直接看結果。', footIcon: 'shield', footTitle: '每次開包都能驗證', footSub: '在帳戶裡核對抽卡結果' },
      { num: '3', kind: 'vault', title: '賣回或收藏', desc: '單張卡可一鍵賣回，也可以先放進藏品庫。', footIcon: 'coins', footTitle: '賣回 · FMV 的 93%', footSub: '折現及出貨請到藏品庫辦理' }
    ]
  };
  // Shared FAQ entries are keyed by ID across the storefront and Vault.
  function extraFaq(lang) {
    const c = cfgVals(), pick = (...a) => window.PV_VAULT_UI.pick({lang}, ...a);
    const unavailable = pick('Information unavailable. Try again later.','Maklumat tidak tersedia. Cuba lagi nanti.','信息暂不可用，请稍后重试。','資訊暫時無法取得，請稍後再試。');
    return [
      {id:'fq-3', q:pick('Which deposit channels are available?','Apakah saluran deposit yang tersedia?','目前有哪些充值通道？','目前有哪些儲值管道？'),a:'{methods}'},
      {id:'fq-6', q:pick('How do I verify a draw?','Bagaimana cara menyemak cabutan?','如何验证抽卡结果？','如何驗證抽卡結果？'),
        a:pick('Go to Account → Provably Fair. After the server seed is revealed, check its hash against the original. Use both seeds and the draw number to recalculate the ticket.',
          'Buka Akaun → Bukti Adil. Selepas benih pelayan didedahkan, semak hashnya. Gunakan kedua-dua benih dan nombor cabutan untuk mengira semula tiket.',
          '打开「账户 → 公平验真」。服务端种子公开后，先核对哈希，再用两端的种子和开包序号复算票号。',
          '打開「帳戶 → 公平驗證」。伺服器種子公開後，先核對雜湊，再用兩端的種子和開包序號重算籤號。')},
    ];
  }
  function getDynamicAnnouncement(lang) {
    const c = cfgVals(), lg = lang || 'en';
    if (!c.globalReady) return null;
    const weekly = c.weeklyOn === true;
    if(lg==='th')return `โบนัสเติมเงิน +${c.gpPct}% เมื่อเติมตั้งแต่ ฿${c.gpMin} สูงสุด ฿${c.gpCap} จำกัด ${c.gpUses} ครั้งต่อคน`;
    if (lg === 'ms') return `Masa Terhad: Bonus Deposit Global +${c.gpPct}% (฿${c.gpMin}+, had ฿${c.gpCap} · ${c.gpUses}x/pengguna)${weekly ? ' · Daftar Mingguan dibuka' : ''}`;
    if (lg === 'zh-Hans') return `限时全站充值加赠 +${c.gpPct}%（฿${c.gpMin}+，封顶 ฿${c.gpCap}，每人 ${c.gpUses} 次）${weekly ? ' · 每周签到进行中' : ''}`;
    if (lg === 'zh-Hant') return `限時全站儲值加贈 +${c.gpPct}%（฿${c.gpMin}+，封頂 ฿${c.gpCap}，每人 ${c.gpUses} 次）${weekly ? ' · 每週簽到進行中' : ''}`;
    return `Limited-Time Top-Up Bonus: +${c.gpPct}% on ฿${c.gpMin}+ deposits (cap ฿${c.gpCap}, ${c.gpUses} ${c.gpUses === 1 ? 'use' : 'uses'}/user)${weekly ? ' · Weekly Check-In live' : ''}`;
  }
  const REVIEW_ADMIN = [
    ["运费、保价与发货期限","運費、保價與寄送期限","Shipping, insurance & deadline"], ["最低保价费","最低保價費","Minimum insurance"], ["保价费率","保價費率","Insurance rate"],
    ["发货申请期限（3–7 天）","寄送申請期限（3–7 天）","Request window (3–7 days)"],
    ["支付状态说明","付款狀態說明","Payment status"], ["运费设置已保存，已有包裹保留原价。","運費設定已儲存，既有包裹保留原價。","Saved. Existing shipments keep their original price."], ["保存并同步前台","儲存並同步前台","Save and apply"],
    ["保留卡和券，核对原单","保留卡和券，核對原單","Keep cards and vouchers. Check the original payment."], ["卡退回藏品库，迟到款原路退回","卡退回藏品庫，逾期款原路退回","Cards return to the vault. Refund any late payment."], ["30 分钟窗口内到账，正常履约","30 分鐘內入帳，正常出貨","Paid within 30 minutes. Proceed."],
    ["确认移除缺货卡","確認移除缺貨卡","Remove unavailable card"], ["已登记缺货","已登記缺貨","Shortage logged"], ["卡片赔付","卡片賠付","Card compensation"],
    ["按较高 FMV","按較高 FMV","Higher FMV"], ["退运费","退運費","Shipping refund"], ["退保价费","退保價費","Insurance refund"],
    ["券去向","券處理","Voucher"], ["赔付手续费由平台承担。运费和保价费原路退回。","賠付手續費由平台承擔。運費和保價費原路退回。","Luckplay covers the transfer fee. Refund shipping and insurance to the original payment method."], ["提交处理","提交處理","Submit"],
    ["已取消 · 退款处理中","已取消 · 退款處理中","Cancelled · Refunding"], ["等待用户确认","等待用戶確認","Awaiting customer"], ["更换收款方式","更換收款方式","Change payment method"],
    ["请用户确认","請用戶確認","Request confirmation"], ["用户已确认 · 待双签","用戶已確認 · 待雙簽","Confirmed by customer · Two approvals needed"], ["改用本地账户 · 先由用户确认","改用本地帳戶 · 先由用戶確認","Local payout · Request confirmation first"],
    ["重试","重試","Retry"], ["按原金额重试","依原金額重試","Retry original amount"], ["本地手续费","本地手續費","Local fee"],
    ["已发起更换请求。用户确认后才能双签。","已送出更換請求。用戶確認後才能雙簽。","Requested. Wait for the customer before signing."], ["沿用原报价，不重复扣费。","沿用原報價，不重複扣費。","Original quote. No additional fee."], ["初签 · 管理员 A","初簽 · 管理員 A","First approval · Admin A"],
    ["原网络费不再收取。新合计手续费","原網路費不再收取。新合計手續費","Old fee removed. New total fee"], ["整单实收","整單實收","Total net"], ["复签并提交 · 财务 B","複簽並提交 · 財務 B","Approve and submit · Finance B"],
    ["无券","無券","No voucher"],
  ];
  const ADMIN_HANT_PAIRS = [
    ...REVIEW_ADMIN.map(x=>[x[0],x[1]]),
    ["顶栏首充礼遇提醒开关", "頂欄首儲禮遇提醒開關"], ["活动展示与首充提醒", "活動展示與首儲提醒"], ["每周签到配置", "每週簽到設定"],
    ["充值加码与发券", "儲值加碼與發券"], ["兑换码与直发", "兌換碼與直發"], ["在线展示", "上線展示"],
    ["已下线", "已下線"], ["下线隐藏", "下線隱藏"], ["挂载上线", "上線"],
    ["适用充值上限 (THB)", "適用儲值上限 (THB)"], ["最高赠金 (THB)", "最高贈金 (THB)"], ["抵扣上限 (THB)", "折抵上限 (THB)"],
    ["赠金 (THB)", "贈金 (THB)"], ["指定包免费抽（即将上线）", "指定包免費抽（即將上線）"], ["精选卡包", "精選卡包"],
    ["示例账号", "範例帳號"], ["加赠比例 (%)", "加贈比例 (%)"], ["保存", "儲存"],
    ['Luckplay 中文控台', 'Luckplay 營運後台'], ['财务与核心指标', '財務與核心指標'], ['资金与损益总览', '資金與損益總覽'],
    ['双边汇率与法币/USDT台账', '雙邊匯率與法幣/USDT台帳'], ['商品图鉴与金库 WMS', '商品圖鑑與金庫倉儲'], ['库存台账与四步入库', '庫存台帳與四步入庫'],
    ['图鉴参考价与熔断', '圖鑑行情與熔斷保護'], ['待采买手台', '待採買手工作台'], ['典藏卡包配置', '典藏卡包配置'],
    ['用户档案与女巫风控', '會員檔案與女巫風控'], ['C2C 邀新试点', 'C2C 邀新試點'], ['折现审批与对账', '折現審批與對帳'],
    ['发货包裹与运费配置', '出貨包裹與運費設定'], ['支付渠道与充值制卡', '金流通道與儲值製卡'], ['返回消费端前台', '返回玩家前台'],
    ['维护模式', '維護模式'], ['暂停折现', '暫停折現'], ['偿付覆盖率', '備付覆蓋率'], ['充值', '儲值'], ['提现', '提領'], ['余额', '餘額']
  ];
  const ADMIN_EN_PAIRS = [
    ...REVIEW_ADMIN.map(x=>[x[0],x[2]]),
    ["顶栏首充礼遇提醒开关", "Header first-deposit reminder"], ["活动展示与首充提醒", "Campaigns & deposit reminder"], ["每周签到配置", "Weekly check-in"],
    ["充值加码与发券", "Deposit bonuses & vouchers"], ["兑换码与直发", "Redeem codes & grants"], ["在线展示", "Online"],
    ["已下线", "Offline"], ["下线隐藏", "Take offline"], ["挂载上线", "Publish"],
    ["适用充值上限 (THB)", "Maximum deposit (THB)"], ["最高赠金 (THB)", "Bonus cap (THB)"], ["抵扣上限 (THB)", "Shipping cap (THB)"],
    ["赠金 (THB)", "Credits (THB)"], ["指定包免费抽（即将上线）", "Free pack opening (coming soon)"], ["精选卡包", "Featured pack"],
    ["示例账号", "Sample account"], ["加赠比例 (%)", "Bonus rate (%)"], ["保存", "Save"],
    ['Luckplay 中文控台', 'Luckplay Ops Console'], ['财务与核心指标', 'Finance & Core KPIs'], ['资金与损益总览', 'Cashflow & P&L Overview'],
    ['双边汇率与法币/USDT台账', 'Bilateral FX & Treasury Ledger'], ['商品图鉴与金库 WMS', 'Catalog & Vault WMS'], ['库存台账与四步入库', 'Stock Ledger & 4-Step Intake'],
    ['图鉴参考价与熔断', 'Market Oracle & Circuit Breaker'], ['待采买手台', '72h Buyer Procurement Desk'], ['典藏卡包配置', 'Pure-TCG Pack Studio'],
    ['用户档案与女巫风控', 'User Risk & Sybil Dossier'], ['C2C 邀新试点', 'C2C Referral Pilot'], ['折现审批与对账', '85% Cashout Review & Reconcile'],
    ['发货包裹与运费配置', '15-Slot Parcels & Shipping Rates'], ['支付渠道与充值制卡', 'Payment Rails & Prepaid Batches'],
    ['返回消费端前台', 'Back to MY Storefront'], ['维护模式', 'Maintenance'], ['暂停折现', 'Pause Cashouts'], ['偿付覆盖率', 'Solvency Cover']
  ];
  function getLocalizedBanner(bn, lang) {
    if (!bn || bn.customDataUrl) return bn;
    const dyn = buildBannerCopy(bn, lang || 'en');
    return dyn ? Object.assign({}, bn, dyn) : bn.presetKey==='welcome' ? {...bn,unavailable:true} : bn;
  }
  function getHowSteps(lang) {
    if (lang==='th') return HOW_STEPS.en.map((step,i)=>{
      const [title,desc,footTitle,footSub]=[["เลือกซอง", "ดูโอกาสได้การ์ดแต่ละใบหรือลองเปิดฟรี", "Pokémon & One Piece", "การ์ดสะสมจริง"], ["ดูการ์ดที่ได้", "ดูการเปิดซองหรือข้ามไปดูการ์ดได้เลย", "ตรวจสอบผลได้", "ดูผลแต่ละครั้งในบัญชีของคุณ"], ["ขายคืนหรือเก็บไว้", "แตะเพื่อขายคืนหรือเก็บไว้ในคลังการ์ด", "ขายคืน · 93% ของ FMV", "ถอนเงินและขอจัดส่งในคลังการ์ด"]][i];
      return {...step,title,desc,footTitle,footSub};
    });
    return HOW_STEPS[lang] || HOW_STEPS.en; }
  function getFaqItems(baseItems, lang) {
    const rows=window.PV_VAULT_FAQ?.entries?.({lang:lang||'en',site:'th'},'site') || [];
    return (baseItems||[]).map(item=>rows.find(r=>r.id===item?.id)).filter(Boolean);
  }
  function getCampaignCopy(mod, lang) {
    const c = cfgVals(), lg = lang || 'en';
    if (mod && mod.id === 'CMP-GLOBAL-TOPUP') {
      if (!c.globalReady) return {...mod, unavailable:true, title:'', headline:'', desc:''};
      const m = {
        th:{title:`โบนัสเติมเงิน +${c.gpPct}%`,headline:`เติมตั้งแต่ ฿${c.gpMin} รับเพิ่ม ${c.gpPct}%`,desc:`สูงสุด ฿${c.gpCap} จำกัด ${c.gpUses} ครั้งต่อคน`},
        en: { title: `Limited-Time +${c.gpPct}% Top-Up Bonus`, headline: `Deposit ฿${c.gpMin}+ for +${c.gpPct}%`, desc: `Up to ฿${c.gpCap} bonus · Best eligible offer applies (${c.gpUses} ${c.gpUses === 1 ? 'use' : 'uses'}/user).` },
        ms: { title: `Bonus Deposit Masa Terhad +${c.gpPct}%`, headline: `Deposit ฿${c.gpMin}+ untuk +${c.gpPct}%`, desc: `Bonus sehingga ฿${c.gpCap} · Tawaran terbaik digunakan (${c.gpUses} kali/pengguna).` },
        'zh-Hans': { title: `限时全站充值 +${c.gpPct}%`, headline: `单笔充值满 ฿${c.gpMin} 加赠 ${c.gpPct}%`, desc: `最高赠 ฿${c.gpCap} · 多项优惠按最高赠额发放（每人限 ${c.gpUses} 次）。` },
        'zh-Hant': { title: `限時全站儲值 +${c.gpPct}%`, headline: `單筆儲值滿 ฿${c.gpMin} 加贈 ${c.gpPct}%`, desc: `最高贈 ฿${c.gpCap} · 多項優惠按最高贈額發放（每人限 ${c.gpUses} 次）。` }
      }[lg];
      if (m && c.limit.limited) {
        const {cap}=c.limit;
        const terms={
          th:[`ยอดเติมขั้นต่ำ ฿${c.gpMin}`,`โบนัสสูงสุด ฿${cap} หากโบนัสที่คำนวณเกินวงเงิน จะไม่ได้รับโบนัสนี้ โปรดตรวจสอบก่อนยืนยัน (จำกัด ${c.gpUses} ครั้งต่อคน)`],
          en:[`Minimum deposit ฿${c.gpMin}`,`Up to ฿${cap}. If the calculated bonus exceeds this amount, this offer won’t apply. Check before confirming (${c.gpUses} per user).`],
          'zh-Hans':[`单笔充值门槛 ฿${c.gpMin}`,`当前最高可赠 ฿${cap}。算出的赠金超过此金额时，本活动不发放。请在充值前核对，每人限 ${c.gpUses} 次。`],
          'zh-Hant':[`單筆儲值門檻 ฿${c.gpMin}`,`目前最高可贈 ฿${cap}。算出的贈金超過此金額時，本活動不發放。請在儲值前核對，每人限 ${c.gpUses} 次。`]
        }[lg];
        if(terms) [m.headline,m.desc]=terms;
      }
      return m ? Object.assign({}, mod, m) : mod;
    }
    return mod;
  }
  function restoreBaseNodes(root, key) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    while (walker.nextNode()) {
      const nd = walker.currentNode;
      if (nd[key] !== undefined && nd.nodeValue !== nd[key]) nd.nodeValue = nd[key];
    }
  }
  function replaceTextNodes(root, pairs, baseKey) {
    const k = baseKey || '_origEn';
    if (!root) return;
    if (!pairs || !pairs.length) { restoreBaseNodes(root, k); return; }
    const sorted = pairs._pvSorted || pairs.slice().sort(function (a, b) {
      const ra = typeof a[0] !== 'string', rb = typeof b[0] !== 'string';
      if (ra !== rb) return ra ? -1 : 1;
      return ra ? 0 : b[0].length - a[0].length;
    });
    pairs._pvSorted = sorted;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (nd) {
      if (nd.parentElement && nd.parentElement.closest && nd.parentElement.closest('[data-no-i18n]')) return;
      if (nd[k] === undefined) nd[k] = nd.nodeValue;
      let v = baseKey === '_origEn' ? nd[k].replace(/\bMy Vault\b/g, 'Vault') : nd[k];
      if (!v || !v.trim()) return;
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        if (p[2] === 2) {
          p[0].lastIndex = 0;
          if (p[0].test(v)) { p[0].lastIndex = 0; v = v.replace(p[0], p[1]); }
        } else if (p[2] === 1) {
          if (v.trim() === p[0]) { v = v.replace(p[0], p[1]); break; }
        } else if (v.indexOf(p[0]) >= 0) {
          v = v.split(p[0]).join(p[1]);
        }
      }
      if (v !== nd.nodeValue) nd.nodeValue = v;
    });
  }
  const PLAYER_MS_PAIRS = [
    ['Buyback History', 'Rekod Jual Balik'], ['Cashout History', 'Rekod Tunai'], ['Top-Up History', 'Rekod Deposit'], ['Shipping History', 'Rekod Penghantaran'], ['Pull History', 'Rekod Buka Pek'],
    ['Profile & Security', 'Profil & Keselamatan'], ['Payout Methods', 'Kaedah Pembayaran'], ['Shipping Addresses', 'Alamat Penghantaran'],
    ['Activity & Orders', 'Aktiviti & Pesanan'], ['Provably Fair Verification', 'Pengesahan Bukti Adil'], ['First Deposit Bonus Settled', 'Bonus Deposit Pertama Selesai'],
    ['Locked Bilateral Buy Rate', 'Kadar Beli Dua Hala Terkunci'], ['Community Buyback 93%', 'Jual Balik 93%'],
    ['Invite Friends', 'Jemput Kawan'], ['Provably Fair', 'Bukti Adil'], ['My Vouchers', 'Baucar Saya'],
    ['First Deposit Bonus', 'Bonus Deposit Pertama'], ['Email OTP Login', 'Log Masuk OTP E-mel'], ['WALLET BALANCE', 'BAKI DOMPET'],
    ['Edit Avatar', 'Tukar Avatar'], ['Switch Email (OTP)', 'Tukar E-mel (OTP)'], ['Email Verified', 'E-mel Disahkan'],
    ['Playable Balance', 'Baki Tersedia'], ['Security & Privacy', 'Keselamatan & Privasi'],
    ['Claimable Rewards', 'Ganjaran Boleh Ditebus'], ['Qualified Volume', 'Jumlah Layak'], ['History', 'Rekod', 1],
    ['Verify Ticket', 'Sahkan Tiket'], ['Copy Hash', 'Salin Hash'], ['Vault', 'Koleksi', 1],
    ['My Cards (', 'Kad Saya ('], ['Pending Bonus (', 'Bonus Tertunda ('],
    ['Batch Ship', 'Pos Pukal', 1], ['Batch Sell', 'Jual Pukal', 1], ["Today's Available Cashout", 'Had Tunai Hari Ini'],
    ['Community Buyback (93%)', 'Jual Balik (93%)'], ['Buyback (93%)', 'Jual Balik (93%)'], ['Mall Cashout (85%)', 'Tunai (85%)'], ['Buyback 93%', 'Jual Balik 93%'], ['Mall Cashout 85%', 'Tunai 85%'],
    ['3D Card View', 'Lihat 3D'], ['Confirm Mall Cashout', 'Sahkan Tunai'], ['Batch Ship · 15-Slot Box', 'Pos Pukal · Kotak 15-Slot'],
    ['Claimed', 'Ditebus', 1], ['Tomorrow', 'Esok', 1], ['Locked', 'Terkunci', 1], ['Today', 'Hari Ini', 1], ['Missed', 'Terlepas', 1],
    ['Profile', 'Profil', 1], ['Orders', 'Pesanan', 1], ['Activity', 'Aktiviti', 1], ['Payouts', 'Bayaran', 1], ['Addresses', 'Alamat', 1], ['Vouchers', 'Baucar', 1], ['Invite', 'Jemput', 1], ['Fairness', 'Adil', 1],
    ['ACCOUNT', 'AKAUN', 1], ['ACTIVITY', 'AKTIVITI', 1], ['PERKS & TRUST', 'GANJARAN & AMANAH', 1], ['DEPOSIT', 'DEPOSIT', 1], ['CASHOUT', 'TUNAI KELUAR', 1],
    ['Save Seed', 'Simpan Benih', 1], ['Client Seed', 'Benih Klien', 1], ['Active Server Seed Hash (SHA-256)', 'Hash Benih Pelayan Aktif (SHA-256)'],
    ['Pending Review', 'Menunggu Semakan', 1], ['Processing', 'Diproses', 1], ['Credited', 'Dikreditkan', 1], ['Cancel', 'Batal', 1],
    ['PACK · GRAIL', 'PEK · UTAMA'], ['PACK · HIT', 'PEK · EPIK'], ['Just now', 'Baru tadi']
  ];
  const PLAYER_HANS_PAIRS = [
    ['Buyback History', '卖回记录'], ['Cashout History', '折现记录'], ['Top-Up History', '充值记录'], ['Shipping History', '发货记录'], ['Pull History', '拆卡记录'],
    ['Profile & Security', '个人资料与安全'], ['Payout Methods', '收款方式'], ['Shipping Addresses', '收件地址簿'],
    ['Activity & Orders', '资产动态与订单'], ['First Deposit Bonus Settled', '首充礼遇已发放'], ['Locked Bilateral Buy Rate', '锁定买入汇率'],
    ['Invite Friends', '邀请好友'], ['Provably Fair Verification', '公平性验真'], ['Provably Fair', '公平验真'], ['My Vouchers', '我的卡券'],
    ['First Deposit Bonus', '首充礼遇'], ['Email OTP Login', '邮箱验证码登录'], ['WALLET BALANCE', '可用余额'],
    ['Edit Avatar', '更换头像'], ['Switch Email (OTP)', '切换邮箱'], ['Email Verified', '邮箱已验证'],
    ['Playable Balance', '可用余额'], ['Security & Privacy', '账户安全与隐私'], ['Claimable Rewards', '可领返佣'],
    ['Qualified Volume', '好友有效充值'], ['History', '记录', 1], ['Verify Any Roll Offline', '离线复算票号'],
    ['Verify Ticket', '立即复算'], ['Copy Hash', '复制哈希'], ['Copy Link', '复制链接'], ['Encrypted', '端到端加密'],
    ['My Account', '我的账户'], ['Perks & Trust', '福利与验真'], ['Manage →', '管理 →'], ['+ Deposit →', '+ 充值 →'], ['+ Deposit', '+ 充值'],
    ['Vault', '藏品库', 1], ['My Cards (', '我的卡牌 ('], ['Pending Bonus (', '待解锁赠品 ('],
    ['Batch Ship', '批量发货', 1], ['Batch Sell', '批量卖回 / 折现', 1], ['Batch Sell →', '批量卖回 / 折现 →'], ["Today's Available Cashout", '今日可折现金额'],
    ['Buyback (93%)', '卖回 (93%)'], ['Community Buyback 93%', '卖回 93%'], ['Buyback 93%', '卖回 93%'],
    ['Mall Cashout (85%)', '折现 (85%)'], ['Mall Cashout 85%', '折现 85%'], ['3D Card View', '3D 检视'],
    ['Batch Ship · 15-Slot Box', '批量发货 · 15 格标准箱'], ['Confirm Mall Cashout', '确认折现'],
    ['Thai bank accounts (', '泰国银行账户 ('], ['USDT Payout Addresses (', 'USDT 收款地址 ('],
    ['+ Bind Bank Card', '+ 绑定银行卡'], ['+ Bind USDT Address', '+ 绑定 USDT 地址'], ['Set Default', '设为默认'], ['Remove', '解绑'],
    ['Claimed', '已领取', 1], ['Tomorrow', '明日可领', 1], ['Locked', '待解锁', 1], ['Today', '今天', 1], ['Missed', '已错过', 1],
    ['Profile', '资料', 1], ['Orders', '订单', 1], ['Activity', '动态', 1], ['Payouts', '收款', 1], ['Addresses', '地址', 1], ['Vouchers', '卡券', 1], ['Invite', '邀请', 1], ['Fairness', '验真', 1],
    ['ACCOUNT', '账户管理', 1], ['ACTIVITY', '资产记录', 1], ['PERKS & TRUST', '福利与验真', 1], ['DEPOSIT', '充值', 1], ['CASHOUT', '折现', 1],
    ['Save Seed', '保存种子', 1], ['Client Seed', '客户端种子', 1], ['Active Server Seed Hash (SHA-256)', '服务端种子哈希 (SHA-256)'],
    ['Pending Review', '审核中', 1], ['Processing', '打款中', 1], ['Credited', '已入账', 1], ['Cancel', '取消', 1],
    ['PACK · GRAIL', '典藏包 · 神卡'], ['PACK · HIT', '典藏包 · 大奖'], ['Just now', '刚刚']
  ];
  const PLAYER_HANT_PAIRS = [
    ['Buyback History', '賣回紀錄'], ['Cashout History', '折現紀錄'], ['Top-Up History', '儲值紀錄'], ['Shipping History', '出貨紀錄'], ['Pull History', '拆卡紀錄'],
    ['Profile & Security', '個人資料與安全'], ['Payout Methods', '收款方式'], ['Shipping Addresses', '收件地址簿'],
    ['Activity & Orders', '資產動態與訂單'], ['First Deposit Bonus Settled', '首儲禮遇已發放'], ['Locked Bilateral Buy Rate', '鎖定買入匯率'],
    ['Invite Friends', '邀請好友'], ['Provably Fair Verification', '公平性驗證'], ['Provably Fair', '公平驗證'], ['My Vouchers', '我的卡券'],
    ['First Deposit Bonus', '首儲禮遇'], ['Email OTP Login', '信箱驗證碼登入'], ['WALLET BALANCE', '可用餘額'],
    ['Edit Avatar', '更換頭像'], ['Switch Email (OTP)', '切換信箱'], ['Email Verified', '信箱已驗證'],
    ['Playable Balance', '可用餘額'], ['Security & Privacy', '帳戶安全與隱私'], ['Claimable Rewards', '可領回饋'],
    ['Qualified Volume', '好友有效儲值'], ['History', '紀錄', 1], ['Verify Any Roll Offline', '離線複算籤號'],
    ['Verify Ticket', '立即複算'], ['Copy Hash', '複製雜湊'], ['Copy Link', '複製連結'], ['Encrypted', '端到端加密'],
    ['My Account', '我的帳戶'], ['Perks & Trust', '福利與驗證'], ['Manage →', '管理 →'], ['+ Deposit →', '+ 儲值 →'], ['+ Deposit', '+ 儲值'],
    ['Vault', '藏品庫', 1], ['My Cards (', '我的卡牌 ('], ['Pending Bonus (', '待解鎖贈品 ('],
    ['Batch Ship', '批量出貨', 1], ['Batch Sell', '批量賣回 / 折現', 1], ['Batch Sell →', '批量賣回 / 折現 →'], ["Today's Available Cashout", '今日可折現金額'],
    ['Buyback (93%)', '賣回 (93%)'], ['Community Buyback 93%', '賣回 93%'], ['Buyback 93%', '賣回 93%'],
    ['Mall Cashout (85%)', '折現 (85%)'], ['Mall Cashout 85%', '折現 85%'], ['3D Card View', '3D 檢視'],
    ['Batch Ship · 15-Slot Box', '批量出貨 · 15 格標準箱'], ['Confirm Mall Cashout', '確認折現'],
    ['Thai bank accounts (', '泰國銀行帳戶 ('], ['USDT Payout Addresses (', 'USDT 收款地址 ('],
    ['+ Bind Bank Card', '+ 綁定銀行卡'], ['+ Bind USDT Address', '+ 綁定 USDT 地址'], ['Set Default', '設為預設'], ['Remove', '解綁'],
    ['Claimed', '已領取', 1], ['Tomorrow', '明日開放', 1], ['Locked', '待解鎖', 1], ['Today', '今天', 1], ['Missed', '已錯過', 1],
    ['Profile', '資料', 1], ['Orders', '訂單', 1], ['Activity', '動態', 1], ['Payouts', '收款', 1], ['Addresses', '地址', 1], ['Vouchers', '卡券', 1], ['Invite', '邀請', 1], ['Fairness', '驗證', 1],
    ['ACCOUNT', '帳戶管理', 1], ['ACTIVITY', '資產紀錄', 1], ['PERKS & TRUST', '福利與驗證', 1], ['DEPOSIT', '儲值', 1], ['CASHOUT', '折現', 1],
    ['Save Seed', '儲存種子', 1], ['Client Seed', '客戶端種子', 1], ['Active Server Seed Hash (SHA-256)', '伺服器種子雜湊 (SHA-256)'],
    ['Pending Review', '審核中', 1], ['Processing', '撥款中', 1], ['Credited', '已入帳', 1], ['Cancel', '取消', 1],
    ['PACK · GRAIL', '典藏包 · 神卡'], ['PACK · HIT', '典藏包 · 大獎'], ['Just now', '剛剛']
  ];
  const MERGED = {};
  function mergedPairs(lang, base) {
    if (MERGED[lang]) return MERGED[lang];
    const X = window.PV_I18N_DETAIL || {};
    MERGED[lang] = (base || []).concat(X[lang] || []);
    return MERGED[lang];
  }
  function localizePlayerDom(root, lang) {
    if (!root || !lang) return;
    if (root.id === 'view-rewards-mount') window.PV_UI_UX.updateRewards(root, lang);
    if (root.id === 'player-app') window.PV_I18N.localizeHeaderLabels(root, lang);
    const phMap = {
      '#bk-f-num': { th:'เลขบัญชีที่เลือก','zh-Hant':'請輸入收款帳號','zh-Hans':'请输入收款账号' },
      '#addr-f-st': { th:'เลขที่ อาคาร ถนน', ms: 'Unit, bangunan, nama jalan', 'zh-Hant': '門牌號、樓棟與街道地址', 'zh-Hans': '门牌号、楼栋及街道地址' },
      '#addr-f-rec': { th:'ชื่อและนามสกุลผู้รับ', ms: 'Nama penuh penerima', 'zh-Hant': '收件人全名', 'zh-Hans': '收件人全名' },
      '#dep-gift-code': { th:'ใส่รหัส', ms: 'Masukkan kod', 'zh-Hant': '請輸入兌換碼', 'zh-Hans': '请输入兑换码' },
      '#dep-ref-in': { th:'ใส่รหัสชวนเพื่อน', ms: 'Masukkan kod jemputan kawan', 'zh-Hant': '輸入好友邀請碼', 'zh-Hans': '输入好友邀请码' },
      '#usdt-f-addr': {
        th:'T... (34 ตัวอักษร)', ms: 'T... (34 aksara)', 'zh-Hant': '以 T 開頭的 34 位地址', 'zh-Hans': '以 T 开头的 34 位地址'
      }
    };
    if (lang === 'en') {
      restoreBaseNodes(root, '_origEn');
      const enMap = mergedPairs('en', []);
      if (enMap.length) replaceTextNodes(root, enMap, '_origEn');
      Object.keys(phMap).forEach(function (sel) {
        const el = root.querySelector && root.querySelector(sel);
        if (el && el._origPh !== undefined) el.placeholder = el._origPh;
      });
      return;
    }
    const base = lang === 'th' ? [["Pick a pack", "เลือกซอง", 1], ["Check the odds for each card or try a free demo.", "ดูโอกาสได้การ์ดแต่ละใบหรือลองเปิดฟรี", 1], ["Physical trading cards", "การ์ดสะสมจริง", 1], ["Reveal your card", "ดูการ์ดที่ได้", 1], ["Watch the reveal or skip straight to the cards.", "ดูการเปิดซองหรือข้ามไปดูการ์ดได้เลย", 1], ["Verifiable draws", "ตรวจสอบผลได้", 1], ["Check each result in your account", "ดูผลแต่ละครั้งในบัญชีของคุณ", 1], ["Sell Back or keep", "ขายคืนหรือเก็บไว้", 1], ["Sell a card in one tap or keep it in your Vault.", "แตะเพื่อขายคืนหรือเก็บไว้ในคลังการ์ด", 1], ["Sell Back · 93% of FMV", "ขายคืน · 93% ของ FMV", 1], ["Cashout and shipping in Vault", "ถอนเงินและขอจัดส่งในคลังการ์ด", 1], ["Profile & Security", "โปรไฟล์และความปลอดภัย", 1], ["Payout Methods", "ช่องทางรับเงิน", 1], ["Shipping Addresses", "ที่อยู่จัดส่ง", 1], ["Activity & Orders", "ประวัติและคำสั่งซื้อ", 1], ["Invite Friends", "ชวนเพื่อน", 1], ["Provably Fair", "ตรวจสอบผลสุ่ม", 1], ["My Vouchers", "คูปองของฉัน", 1], ["Sign Out", "ออกจากระบบ", 1], ["Account", "บัญชี", 1], ["Theme", "ธีม", 1], ["Language", "ภาษา", 1], ["Light", "สว่าง", 1], ["Dark", "มืด", 1], ["System", "ระบบ", 1], ["English", "English", 1], ["Orders", "คำสั่งซื้อ", 1], ["EVENT", "กิจกรรม", 1]] : lang === 'ms' ? PLAYER_MS_PAIRS : (lang === 'zh-Hant' ? PLAYER_HANT_PAIRS : (lang === 'zh-Hans' ? PLAYER_HANS_PAIRS : null));
    if (base) replaceTextNodes(root, mergedPairs(lang, base), '_origEn');
    Object.keys(phMap).forEach(function (sel) {
      const el = root.querySelector && root.querySelector(sel);
      if (!el) return;
      if (el._origPh === undefined) el._origPh = el.placeholder;
      if (sel === '#usdt-f-addr' && String(el._origPh || '').indexOf('0x') === 0) {
        el.placeholder = lang === 'th'?'0x... (42 ตัวอักษร)':lang === 'ms' ? '0x... (42 aksara hex)' : (lang === 'zh-Hant' ? '0x 後接 40 位十六進位字元' : '0x 后接 40 位十六进制字符');
      } else {
        el.placeholder = phMap[sel][lang] || el._origPh;
      }
    });
  }
  function localizeAdminDom(root, adminLang) {
    if (!root || !adminLang || adminLang === 'zh-Hans') { restoreBaseNodes(root, '_origZh'); return; }
    replaceTextNodes(root, adminLang === 'zh-Hant' ? ADMIN_HANT_PAIRS : ADMIN_EN_PAIRS, '_origZh');
  }
  return { extraFaq, getLocalizedBanner, getHowSteps, getFaqItems, getCampaignCopy, getDynamicAnnouncement, localizePlayerDom, localizeAdminDom };
})();

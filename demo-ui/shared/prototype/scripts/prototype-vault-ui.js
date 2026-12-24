// UI helpers for the Vault. Monetary quotes and submission remain in PV_LEDGER.
window.PV_VAULT_UI = (function () {
  'use strict';
  const D = window.PV_DATA, L = window.PV_LEDGER, W = window.PV_PROMO_WALLETS;
  const esc = D.esc, day = 86400000;
  // Only newly drawn cards consume the current setting.
  function shipDays(state) {
    const days = D.SITES[state.site]?.shipDeadlineDays;
    return Number.isInteger(days) && days >= 3 && days <= 7 ? days : null;
  }
  function snapshot(granted, state) {
    const days = shipDays(state);
    if (!days || !Number.isFinite(granted)) return null;
    return new Date(granted + day * days).toISOString();
  }
  const vaultTh={
    'Select':'เลือก','Payouts':'รับเงิน','Which deposit channels are available?':'เปิดให้เติมเงินผ่านช่องทางใดบ้าง','Top-Up':'เติมเงิน','Check-In':'เช็กอิน','All':'ทั้งหมด','Vault':'คลังการ์ด','Select all':'เลือกทั้งหมด','Sell Back':'ขายคืน','Sold':'ขายคืนแล้ว','Cashout':'ถอนเงิน','Cancel':'ยกเลิก','FAQ':'คำถามที่พบบ่อย','Ship':'จัดส่ง','Ship cards':'ขอจัดส่ง','Payout methods':'ช่องทางรับเงิน','Locked bonus':'ของรางวัลที่ยังล็อก','Raw':'ไม่เกรด','Over limit':'เกินวงเงิน','Unavailable':'ยังไม่พร้อมใช้','Combine':'รวมรายการ','Pre-order · 72h sourcing':'พรีออเดอร์ · จัดหาภายใน 72 ชม.','Review shipping':'ตรวจสอบการจัดส่ง','Sell selected':'ขายคืนที่เลือก','Back':'กลับ','Slots':'ช่อง','View':'ดู','View front':'ดูด้านหน้า','View back':'ดูด้านหลัง','Inspect in 3D':'ดูแบบ 3 มิติ','Image unavailable':'ไม่มีรูปภาพ','FMV at order':'FMV เมื่อสั่งซื้อ','Review your selection again.':'โปรดตรวจสอบรายการอีกครั้ง','Shipping closed':'ปิดรับคำขอจัดส่งแล้ว','Shipping date unavailable':'ไม่ทราบวันจัดส่ง','You receive':'ยอดสุทธิ','Review Cashout':'ตรวจสอบการถอนเงิน','Bank / eWallet':'ธนาคาร / กระเป๋าเงินอิเล็กทรอนิกส์','Original method required':'ใช้ช่องทางเดิมเท่านั้น','Link USDT for later':'ผูกบัญชี USDT ไว้ใช้ภายหลัง','Account':'บัญชี','+ Add account':'+ เพิ่มบัญชี','Bank / eWallet fee':'ค่าธรรมเนียมธนาคาร / กระเป๋าเงิน','Confirm Cashout':'ยืนยันการถอนเงิน','Confirm shipping':'ยืนยันการจัดส่ง','Delivery address':'ที่อยู่จัดส่ง','Manage':'จัดการ','Payment method':'ช่องทางชำระเงิน','No payment method available.':'ยังไม่มีช่องทางชำระเงิน','Base shipping':'ค่าจัดส่งพื้นฐาน','Insurance':'ประกัน','Waived':'ยกเว้น','Total due':'ยอดชำระ','Pay':'ชำระ','What is FMV?':'FMV คืออะไร','Confirm':'ยืนยัน','Default':'ค่าเริ่มต้น','Add account':'เพิ่มบัญชี','Shipping':'การจัดส่ง','Sell':'ขายคืน','Sell back':'ขายคืน','Selected':'เลือกแล้ว','Close':'ปิด'
  };
  const thaiCopy=en=>{
    if(typeof en!=='string')return '';
    if(vaultTh[en])return vaultTh[en];
    const x=en.match(/^([\d/]+) (selected|cards?|slots?|boxes|box)$/);
    if(x)return x[2]==='selected'?'เลือกแล้ว '+x[1]+' ใบ':x[1]+' '+(x[2].startsWith('card')?'ใบ':x[2].startsWith('box')?'กล่อง':'ช่อง');
    if(en.startsWith('Cashout ·'))return en.replace('Cashout','ถอนเงิน');
    return '';
  };


  const pick = (state, en, ms, hans, hant) =>
    window.PV_I18N.pick(state.lang, { en, ms, th:thaiCopy(en), 'zh-Hans': hans, 'zh-Hant': hant });
  const money = (state, amount) => D.fmtMoney(amount, state.site);
  // Remove only catalogue codes. Keep legitimate parenthetical names and language suffixes.
  const name = it => String(it?.title||'').replace(/\s*\(\s*Raw[\s_]+(?:NM|LP|MP|HP|DMG)\s*\)/gi,'').trim();
  const title = it => name(it).replace(/^(PSA|BGS|SGC|TAG|CGC|ARS)\s+[\d.]+\+?\s+/i, '');
  function rawLabel(it,lang) {
    if(it.reviewSpec || !/^RAW(?:_[A-Z]+)?$/.test(it.condition||''))return '';
    return {th:'การ์ดไม่เกรด · สภาพผ่านการใช้งาน','zh-Hans':'裸卡 · 流通品相','zh-Hant':'裸卡 · 流通品相'}[lang]||'Raw · Circulated';
  }
  function playerTitle(it,lang) {
    const label=rawLabel(it,lang);
    return label ? name(it)+' ('+label+')' : name(it);
  }
  const locked = it => !!(it.isFreeLocked || it.originBucket === 'free_locked' || it.tab === 'locked');
  const canSell = it => !locked(it) && it.status !== 'BASKETED' && it.tab === 'cards' && it.sellbackEligible !== false;
  const owned = (items, state) => state.isAuthenticated && items.length > 0 &&
    items.every(it => W.ownedVaultItem(it.id) === it) && new Set(items.map(it => it.id)).size === items.length;
  const sum = (items, rate = 1) => L.round2(items.reduce((a, it) => a + L.round2(it.valRM * rate), 0));
  const cards = (state, n) => pick(state, `${n} ${n === 1 ? 'card' : 'cards'}`, `${n} kad`, `${n} 张`, `${n} 張`);
  const sold = state => pick(state, 'Sold', 'Terjual', '已卖回', '已賣回');
  const sell = state => pick(state, 'Sell Back', 'Jual Balik', '卖回', '賣回');
  const cash = state => pick(state, 'Cashout', 'Tunai', '折现', '折現');
  const cancel = state => pick(state, 'Cancel', 'Batal', '取消', '取消');
  const review = state => pick(state, 'Review your selection again.', 'Semak semula pilihan.', '请重新核对所选卡片。', '請重新核對所選卡片。');
  function cashoutMinimums() {
    const min=window.PV_PAYOUT_ROUTING.minimums();
    return min ? {fiatRM:min.fiat,usdt:min.usdt} : null;
  }
  function minimumText(state,rail) {
    const min=cashoutMinimums();
    if (!min) return null;
    return rail==='USDT' ? min.usdt.toFixed(2)+' USDT' : money(state,min.fiatRM);
  }
  const quoteChanged = state => pick(state,'The Cashout quote changed. Review it again.',
    'Sebut harga Tunai berubah. Semak semula.', '折现报价已变化，请重新核对。','折現報價已變更，請重新核對。');
  // The local prototype uses the promotion simulator's Bangkok calendar, including its QA date picker.
  const initialMs = Date.now();
  const now = () => Date.parse(window.PV_PROMOS.getClockDate() + 'T12:00:00+07:00') + (Date.now() - initialMs);
  function remember(it) {
    // Missing snapshots stay unavailable; never derive a historical deadline from live config.
    if (it && !it.shipDeadlineAt && it.ship_deadline_at) it.shipDeadlineAt = it.ship_deadline_at;
  }
  const deadline = it => Date.parse(it.shipDeadlineAt || it.ship_deadline_at || '');
  const expired = it => !!(it.shipExpired || it.ship_expired || deadline(it) <= now());
  const shippable = it => !locked(it) && it.status !== 'BASKETED' && it.shipEligible !== false &&
    Number.isFinite(deadline(it)) && !expired(it) && !!window.LP_CAPACITY.line(it);
  const deadlineGone = state => pick(state, 'Shipping closed', 'Tempoh penghantaran tamat', '发货已截止', '發貨已截止');
  const deadlineUnavailable = state => pick(state, 'Shipping date unavailable', 'Tarikh penghantaran tidak tersedia', '发货日期不可用', '發貨日期不可用');
  function deadlineFormat(state) {
    return new Intl.DateTimeFormat(({ en:'en-GB', th:'th-TH', 'zh-Hans':'zh-CN', 'zh-Hant':'zh-TW' })[state.lang],
      {timeZone:'Asia/Bangkok',calendar:'gregory', month:'short', day:'numeric', hourCycle:'h23', hour:'2-digit', minute:'2-digit'});
  }
  function stamp(ms, state) {
    return deadlineFormat(state).format(ms)+' ICT';
  }
  function deadlineText(it, state) {
    if (!W.ownedVaultItem(it.id) || it.tab !== 'cards' || locked(it)) return '';
    if (expired(it)) return deadlineGone(state);
    if (!Number.isFinite(deadline(it))) return deadlineUnavailable(state);
    if (!shippable(it)) return '';
    return pick(state,'Request shipping by', 'Mohon penghantaran sebelum', '发货截止', '發貨截止') + ' ' + stamp(deadline(it),state);
  }
  // Keep the warehouse's sourcing period separate from the player's application deadline.
  function listDeadline(it,state,shipping) {
    if(locked(it)||it.tab!=='cards'||!W.ownedVaultItem(it.id))return null;
    const label=(en,th,hans,hant)=>({th,'zh-Hans':hans,'zh-Hant':hant})[state.lang]??en;
    if(expired(it))return {closed:true,text:label('Shipping requests closed','ปิดรับคำขอจัดส่งแล้ว','发货申请已截止','發貨申請已截止')};
    const end=deadline(it);
    if(!Number.isFinite(end))return shipping?{text:label('Deadline unavailable','ไม่พบกำหนดเวลาขอจัดส่ง','发货日期不可用','發貨日期不可用')}:null;
    if(!shippable(it))return null;
    const left=end-now();
    if(shipping){
      const prefix=label('Request shipping by','ขอจัดส่งภายใน','发货申请截止','發貨申請截止');
      const parts=deadlineFormat(state).formatToParts(end);
      const hh=parts.findIndex(p=>p.type==='hour');
      const date=parts.slice(0,hh).map(p=>p.value).join('');
      const time=parts.slice(hh).map(p=>p.value).join('')+' ICT';
      return {text:prefix+' ',date,time,soon:left<=day};
    }
    if(left>day)return null;
    // Round the displayed minutes up, never the actual eligibility deadline.
    const total=Math.max(1,Math.ceil(left/60000));
    const hours=left>=3600000?Math.floor(total/60):0;
    const minutes=total-hours*60;
    const time=[
      hours && hours+label('h',' ชม.',' 小时',' 小時'),
      minutes && minutes+label('m',' นาที',' 分钟',' 分鐘')
    ].filter(Boolean).join(' ');
    return {text:label('Request shipping within ','กรุณาขอจัดส่งภายใน ','请在 ','請在 '),time,
      after:label('','','内申请发货','內申請發貨')};
  }
  // Wake at a visible change. The list does not need a once-a-second polling loop.
  function nextChange(it,shipping) {
    if(!shippable(it))return Infinity;
    const left=deadline(it)-now();
    if(left>day)return left-day;
    if(shipping)return left;
    if(left===3600000)return 1;
    return left%60000||60000;
  }
  function blockedShipping(it,state) {
    if(expired(it))return deadlineGone(state);
    if(!Number.isFinite(deadline(it)))return deadlineUnavailable(state);
    return {th:'ยังขอจัดส่งไม่ได้','zh-Hans':'暂不可发货','zh-Hant':'暫不可發貨'}[state.lang]||'Shipping unavailable';
  }
  function reason(err, state) {
    const t = (...labels) => pick(state, ...labels);
    switch (err) {
      case 'FIRST_DEPOSIT_REQUIRED': return t('Complete a qualifying first deposit to unlock Cashout.', 'Buat deposit pertama yang layak untuk menggunakan Tunai.', '完成符合条件的首充后即可折现。', '完成符合條件的首儲後即可折現。');
      case 'DAILY': return t('Cashout needs review before it can be paid.', 'Tunai perlu disemak sebelum dibayar.',
        '折现需先审核后才能付款。', '折現需先審核後才能付款。');
      case 'CASHOUT_SPLIT_UNSATISFIABLE':
        { const fiat=minimumText(state,'FIAT'), usdt=minimumText(state,'USDT');
          return fiat&&usdt ? t(`Select more cards. Minimum per payout is ${fiat} or ${usdt}.`, `Pilih lagi kad. Minimum ${fiat} atau ${usdt} setiap bayaran.`,
            `可多选合并折现，每笔收款最低 ${fiat} 或 ${usdt}。`, `可多選合併折現，每筆收款最低 ${fiat} 或 ${usdt}。`) : t('Cashout quote unavailable. Try again later.', 'Sebut harga Tunai tidak tersedia. Cuba lagi nanti.', '折现报价暂不可用，请稍后重试。', '折現報價暫不可用，請稍後再試。'); }
      case 'CASHOUT_CONFIG_UNAVAILABLE': return t('Cashout quote unavailable. Try again later.', 'Sebut harga Tunai tidak tersedia. Cuba lagi nanti.', '折现报价暂不可用，请稍后重试。', '折現報價暫不可用，請稍後再試。');
      case 'EXCEEDS_WATERMARK_HEADROOM': return t('Over your available cashout amount.', 'Melebihi jumlah tunai tersedia.', '超过当前可折现金额。', '超過目前可折現金額。');
      case 'PRIMARY_RAIL_SETTLEMENT_INFLIGHT': return t('Wait for your pending payout.', 'Tunggu bayaran selesai.', '上一笔折现仍在处理中。', '上一筆折現仍在處理中。');
      case 'FREE_LOCKED_BLOCKED': return t('Some cards are ineligible.', 'Sesetengah kad tidak layak.', '部分卡片暂不可折现。', '部分卡片暫不可折現。');
      case 'ACCOUNT_FROZEN': return t('Account restricted.', 'Akaun disekat.', '账户受限。', '帳戶受限。');
      case 'KILL_SWITCH_PAUSED': return t('Cashout paused.', 'Tunai dijeda.', '折现已暂停。', '折現已暫停。');
      case 'BELOW_CHANNEL_FEE': case 'BELOW_CHAIN_FEE':
        return t('Amount below fee.', 'Jumlah kurang daripada caj.', '金额不足以支付手续费。', '金額不足以支付手續費。');
      default: return review(state);
    }
  }
  function cashPlan(items, state, opts) {
    const plan = L.planMallCashout(items, state, opts);
    if (['KILL_SWITCH_PAUSED','FREE_LOCKED_BLOCKED','ACCOUNT_FROZEN'].includes(plan.err)) return plan;
    return plan;
  }
  const line = (label, value, cls='') => `<div class="vc-line ${cls}"><span>${esc(label)}</span><strong class="num">${esc(value)}</strong></div>`;
  function breakdown(items, state, rate) {
    return items.map(it => `<div class="vc-item"><span>${esc(it.title)}</span><b class="num">${money(state, sum([it],rate))}</b></div>`).join('');
  }
  return { pick, money, title, locked, canSell, owned, sum, cards, sell, sold, cash, cancel, review, quoteChanged, cashoutMinimums, minimumText, shipDays, snapshot, now,
    playerTitle, rawLabel, nextChange, blockedShipping,
    remember, deadline, expired, deadlineGone, deadlineUnavailable, shippable, stamp, deadlineText, listDeadline, reason, cashPlan, line, breakdown };
})();

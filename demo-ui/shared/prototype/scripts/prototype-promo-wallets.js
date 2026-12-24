// Demo wallets are separate per signed-in account. Only first-deposit vouchers survive a reload.
window.PV_PROMO_WALLETS = (function () {
  const seed = 'collector_kl@luckplay.my';
  const owner = () => window.PV_DATA.REFERRAL_CONFIG.walletKey || seed;
  const ownsVaultItem = item => !!item && (item.owner || seed) === owner();
  const myVaultItems = items => items.filter(ownsVaultItem);
  const ownedVaultItem = id => window.PV_DATA.VAULT_ITEMS.find(item => item.id === id && ownsVaultItem(item));
  function resolveVaultSelection(input) {
    const rows = (Array.isArray(input) ? input : [input]).filter(Boolean);
    if (!rows.length) return {err:'EMPTY'};
    const items = [], ids = new Set();
    for (const row of rows) {
      const id = typeof row === 'string' ? row : row.id;
      if (!id || ids.has(id)) return {err:'DUPLICATE_ITEM'};
      const item = ownedVaultItem(id);
      if (!item) return {err:'ITEM_NOT_IN_VAULT'};
      ids.add(id);
      items.push(item);
    }
    return {items};
  }
  const seedVouchers = [];
  const accounts = new Map();
  function emailForUid(uid) {
    if (!uid) return null;
    if (uid === 'USR-7F3A91') return seed;
    const D = window.PV_DATA, rc = D.REFERRAL_CONFIG;
    if (rc.activeUid === uid && rc.activeEmail) return rc.walletKey || rc.activeEmail;
    try {
      const registry = JSON.parse(localStorage.getItem('pv_acct_registry_my') || '{}');
      const email = Object.keys(registry).find(key => registry[key]?.uid === uid);
      if (email) return registry[email].walletKey || email;
    } catch (_) {}
    if (D.USER_PROFILES.some(profile => profile.uid === uid)) return uid.toLowerCase() + '@demo.luckplay.my';
    return null;
  }
  function balanceSnapshot(site) {
    const {paidBalance, freeBalance, freeLockedBalance} = site;
    return {paidBalance, freeBalance, freeLockedBalance, freshPaidBalance: site.freshPaidBalance ?? paidBalance};
  }
  const seedBalances = balanceSnapshot(window.PV_DATA.SITES.th);
  window.PV_DATA.SITES.th.freshPaidBalance = seedBalances.freshPaidBalance;
  function switchAccountBalances(prevEmail, nextEmail) {
    const D = window.PV_DATA, site = D.SITES.th;
    forAccount(prevEmail || seed).balances = balanceSnapshot(site);
    Object.assign(site, forAccount(nextEmail).balances);
    D.syncSingleTotalBalance('th');
  }
  function forAccount(email = owner()) {
    if (!accounts.has(email)) accounts.set(email, {
      balances: email === seed ? {...seedBalances} : {paidBalance:0, freeBalance:0, freeLockedBalance:0, freshPaidBalance:0},
      cashoutBasket: [], vouchers: email === seed ? seedVouchers : [], periodUses: new Map(), weeks: new Map()
    });
    return accounts.get(email);
  }
  function getAccountBalances(uid) {
    const email = emailForUid(uid);
    if (!email) return null;
    const b = email === owner() ? window.PV_DATA.SITES.th : forAccount(email).balances;
    return {paid:b.paidBalance, free:b.freeBalance, locked:b.freeLockedBalance};
  }
  function adjustAccountBalance(uid, {paid = 0, free = 0, locked = 0}) {
    const email = emailForUid(uid);
    if (!email) return false;
    const D = window.PV_DATA, account = forAccount(email);
    const b = email === owner() ? D.SITES.th : account.balances;
    const sum = (a, delta) => Math.round((a + delta) * 100) / 100;
    b.paidBalance = sum(b.paidBalance, paid);
    b.freeBalance = sum(b.freeBalance, free);
    b.freeLockedBalance = sum(b.freeLockedBalance, locked);
    if (email === owner()) {
      D.syncSingleTotalBalance('th');
      account.balances = balanceSnapshot(b);
    }
    return true;
  }
  const active = () => forAccount().vouchers;
  const all = () => Array.from(accounts.values()).flatMap(account => account.vouchers);
  function issue(voucher, email, earnedAt) {
    voucher.uid ||= window.PV_DATA.REFERRAL_CONFIG.activeUid || 'USR-7F3A91';
    voucher.site ??= 'TH';
    Object.assign(voucher, {owner:email, earnedAt});
    forAccount(email).vouchers.unshift(voucher);
    return voucher;
  }
  function grantAdminVoucher(data, ownerEmail, earnedAt, expiresAt, shipReserveFor) {
    if (!window.PV_ADMIN_PROMOS?.checkGrant(data) || ownerEmail !== emailForUid(data.uid) || expiresAt !== data.expiresAt)
      return {ok:false, msg:'发券信息已失效，请重新提交'};
    const {uid, type, days, maxDiscountRM, bonusPermille = 0, minTopupRM = 0, maxTopupRM = 0} = data;
    const user = window.PV_DATA.USER_PROFILES.find(profile => profile.uid === uid);
    if (!ownerEmail || user?.frozen) return {ok:false, msg:'目标用户不存在或已冻结'};
    const case_ref = String(data.case_ref || '').trim().toUpperCase();
    if (!case_ref || all().some(v => v.case_ref === case_ref)) return {ok:false, msg:'请填写唯一工单号，该工单可能已发券'};
    const shipping = type === 'SHIPPING_BASE_WAIVER';
    if (!Number.isSafeInteger(days) || days < 1 || !expiresAt || !Number.isFinite(maxDiscountRM) || maxDiscountRM < 0)
      return {ok: false, msg: '请检查有效天数与抵扣上限'};
    if (!shipping && (type !== 'TOPUP_BONUS' || !Number.isInteger(bonusPermille) || bonusPermille <= 0 || bonusPermille > 1000
      || !Number.isFinite(minTopupRM) || !Number.isFinite(maxTopupRM) || minTopupRM < 0 || maxTopupRM < minTopupRM || maxTopupRM <= 0 || maxDiscountRM <= 0))
      return {ok: false, msg: '加码券须填写有效比例、充值范围与最高赠金'};
    const oneBox = shipping && data.shipMode==='full' && maxDiscountRM===0;
    if(shipping&&!oneBox&&!(maxDiscountRM>0))return {ok:false,msg:'请核对运费券类型和抵扣上限'};
    const reservedRM = shipping ? shipReserveFor(maxDiscountRM) : maxDiscountRM;
    if(!(reservedRM>0))return {ok:false,msg:'缺少有效的运费保障额度'};
    const code = 'VCH-ADM-' + (all().length + 1);
    const voucher = issue({id: 'VCH-ADM-CASE-' + case_ref, code, uid, case_ref, type, oneBox, reservedRM, maxDiscountRM, bonusPermille, minTopupRM, maxTopupRM,
      title: shipping ? (maxDiscountRM ? '฿' + maxDiscountRM + ' Off Base Shipping' : 'One Free Base Box') : '+' + bonusPermille / 10 + '% Top-Up Bonus',
      source: 'ADMIN_GRANT', approval: {...data.approval}, expiresAt, status: 'AVAILABLE'}, ownerEmail, earnedAt);
    return {ok:true, voucher};
  }
  function topupEscrow(periods, closedAttempts, r2) {
    const pending = new Map();
    const rc = window.PV_DATA.REFERRAL_CONFIG;
    rc.escrowReservedRM ??= 0;
    const poolFor = win => win.source === 'REFERRAL_FIRST' ? rc : periods.find(p => p.id === win.refId);
    const remaining = pool => r2((pool.escrowCapRM ?? pool.escrowPoolRM) - pool.escrowUsedRM - (pool.escrowReservedRM || 0));
    const pendingUses = (source, refId) => [...pending.values()].filter(q =>
      q.owner === owner() && q.source === source && q.refId === refId).length;
    const matches = (win, key) => {
      const q = pending.get(key);
      return !!q && q.owner === owner() && q.source === win.source && q.refId === win.refId && q.bonusRM === win.bonusRM;
    };
    function reserveTopupBonus(win, attemptId) {
      const key = String(attemptId ?? '');
      if (!win) return true;
      if (!key || closedAttempts.has(key) || win.owner !== owner() || !Number.isFinite(win.bonusRM) || win.bonusRM <= 0) return false;
      if (pending.has(key)) return matches(win, key);
      if(win.source==='USER_VOUCHER'){
        const voucher=active().find(v=>v.id===win.refId&&v.type==='TOPUP_BONUS'&&v.status==='AVAILABLE'&&
          v.site==='TH'&&v.owner===owner()&&v.reservedRM>=win.bonusRM&&v.expiresAt>=PV_PROMOS.getClockDate());
        if(!voucher)return false;
        voucher.status='LOCKED_INFLIGHT';voucher.lockedBy=key;
        pending.set(key,{...win,owner:owner(),voucher});return true;
      }
      const pool = poolFor(win), uses = pendingUses(win.source, win.refId);
      if (!pool || win.bonusRM > remaining(pool)) return false;
      if (win.source === 'GLOBAL_PERIOD' ? periodUses(pool) + uses >= pool.maxUsesPerUser
        : uses || rc.firstTopupBonusUsed || rc.boundCode !== win.refId) return false;
      pool.escrowReservedRM = r2((pool.escrowReservedRM || 0) + win.bonusRM);
      pending.set(key, {owner:owner(), source:win.source, refId:win.refId, bonusRM:win.bonusRM});
      return true;
    }
    function releaseTopupBonusReservation(attemptId) {
      const key = String(attemptId ?? '');
      const q = pending.get(key);
      if (!q) return;
      if(q.voucher){
        if(q.voucher.lockedBy!==key)return;
        delete q.voucher.lockedBy;
        q.voucher.status='AVAILABLE';
      }else{
        const pool=poolFor(q);
        pool.escrowReservedRM=r2(pool.escrowReservedRM-q.bonusRM);
      }
      pending.delete(key);
      closedAttempts.add(key);
    }
    function settleReferralQuote(win, state, key) {
      const held = matches(win, key);
      if (win.owner !== owner() || rc.boundCode !== win.refId || rc.firstTopupBonusUsed ||
        (!held && (state.firstDepositCompleted || pendingUses(win.source, win.refId))))
        return {ok:false, err:'REFERRAL_UNAVAILABLE'};
      releaseTopupBonusReservation(key);
      const {inviteeBonusRM} = window.PV_GROWTH.settleReferralOnPaidTopup(win.depositRM, 'Deposit',
        {meetsFirstMin:true, quotedInviteeBonusRM:win.bonusRM});
      if (inviteeBonusRM && key) closedAttempts.add(key);
      return {ok:!!inviteeBonusRM, bonusRM:inviteeBonusRM};
    }
    return {settleReferralQuote, remaining, pendingUses, matches, has:key => pending.has(key), reserveTopupBonus, releaseTopupBonusReservation};
  }
  function periodUses(period, email) { return forAccount(email).periodUses.get(period.id) || 0; }
  function weeklyWindow(login, options) {
    return window.PV_WEEKLY_LEDGER(login, {...options, owner, seed, forAccount});
  }
  // The local review never imports a prior site's voucher or shares its award with another tab.
  const preview=new URLSearchParams(location.search).get('campaignDemo')==='local';
  function key(email) { return 'pv_first_vch_th_' + email; }
  function read(email) {
    if(preview)return structuredClone(forAccount(email).firstReceipt||null);
    try { return JSON.parse(localStorage.getItem(key(email))); }
    catch (_) { return null; }
  }
  function saved(email = owner()) { return read(email); }
  function updatePreviewFirst(email, change){
    if(!preview)return null;
    const next=change(read(email));
    if(!next||next.site!=='TH'||next.owner!==email||!next.uid)return null;
    forAccount(email).firstReceipt=structuredClone(next);
    return next;
  }
  let idbPromise = null;
  function openIdb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return idbPromise ||= new Promise(resolve => {
      try {
        const req = indexedDB.open('pv_promo_wallets_db', 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('first_vch')) req.result.createObjectStore('first_vch'); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }
  let localQueue = Promise.resolve();
  async function idbUpdateFirst(email, change) {
    const db = await openIdb(), k = key(email);
    if (!db) {
      const run = () => {
        const next = change(read(email));
        if (!next) return null;
        try { localStorage.setItem(k, JSON.stringify(next)); } catch (_) {}
        return next;
      };
      const out = localQueue.then(run, run);
      localQueue = out.catch(() => null);
      return out;
    }
    return new Promise(resolve => {
      let result = null;
      const tx = db.transaction('first_vch', 'readwrite'), store = tx.objectStore('first_vch');
      const getReq = store.get(k);
      getReq.onsuccess = () => {
        const next = change(getReq.result || read(email));
        if (!next) return;
        result = next;
        store.put(next, k);
        try { localStorage.setItem(k, JSON.stringify(next)); } catch (_) {}
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => resolve(null);
    });
  }
  async function readSavedAsync(email = owner()) {
    const ls = read(email);
    if (preview||ls) return ls;
    const db = await openIdb();
    if (!db) return null;
    return new Promise(resolve => {
      const tx = db.transaction('first_vch', 'readonly'), req = tx.objectStore('first_vch').get(key(email));
      req.onsuccess = () => {
        if (req.result) { try { localStorage.setItem(key(email), JSON.stringify(req.result)); } catch (_) {} }
        resolve(req.result || null);
      };
      req.onerror = () => resolve(null);
    });
  }
  // Every writer to the account record compares and writes atomically (Web Locks in secure contexts, IndexedDB readwrite tx on plain HTTP LAN).
  async function updateFirst(email, change) {
    if(preview)return updatePreviewFirst(email,change);
    try {
      if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
        return await navigator.locks.request(key(email), () => {
          const next = change(read(email));
          if (!next) return null;
          localStorage.setItem(key(email), JSON.stringify(next));
          return next;
        });
      }
      return await idbUpdateFirst(email, change);
    } catch (_) { return null; }
  }
  function formatVoucherTitle(v, lang) {
    if (!v) return '';
    const I = window.PV_I18N, t = (en, th, hans, hant) => I ? I.pick(lang || 'en', {en, th, 'zh-Hans': hans, 'zh-Hant': hant}) : en;
    if (v.type === 'SHIPPING_BASE_WAIVER') return t('Shipping Voucher', 'คูปองค่าส่ง', '运费券', '運費券');
    if (v.type === 'TOPUP_BONUS' && Number(v.bonusPermille) > 0) { const pct = Number(v.bonusPermille) / 10; return t(`+${pct}% Top-Up Bonus`, `โบนัสเติมเงิน +${pct}%`, `充值加赠券 +${pct}%`, `儲值加贈券 +${pct}%`); }
    return v.title || '';
  }
  function voucherTerms(v, state) {
    const D = window.PV_DATA, lang = state.lang || 'en', t = (en, th, hans, hant) => window.PV_I18N.pick(lang, {en, th, 'zh-Hans': hans, 'zh-Hant': hant});
    if (v.type === 'SHIPPING_BASE_WAIVER') { const max = Number(v.maxDiscountRM || 0), amount = D.fmtMoney(max, state.site).replace(' ', '\u00a0');
      return max > 0 ? t(`1 card box (15 slots) · Base shipping up to ${amount} off`, `กล่องการ์ด 1 กล่อง (15 ช่อง) · ลดค่าส่งพื้นฐานสูงสุด ${amount}`, `1 个卡箱（15 格）· 基础运费最高减免 ${amount}`, `1 個卡箱（15 格）· 基礎運費最高減免 ${amount}`)
        : t('1 card box (15 slots) · Base shipping covered', 'กล่องการ์ด 1 กล่อง (15 ช่อง) · ฟรีค่าส่งพื้นฐาน', '1 个卡箱（15 格）· 基础运费全免', '1 個卡箱（15 格）· 基礎運費全免'); }
    const min = D.fmtMoney(v.minTopupRM, state.site).replace(' ', '\u00a0'), max = D.fmtMoney(v.maxDiscountRM || 15, state.site).replace(' ', '\u00a0'); return t(`Min ${min} · Max bonus ${max}`, `เติมขั้นต่ำ ${min} · โบนัสสูงสุด ${max}`, `最低充值 ${min} · 最高赠金 ${max}`, `最低儲值 ${min} · 最高贈金 ${max}`);
  }
  function renderShippingVoucherPicker(state, eligible) {
    const D = window.PV_DATA, avail = eligible || [];
    if (!avail.length) return '';
    const t = (en, th, hans, hant) => window.PV_I18N.pick(state.lang || 'en', {en,th,'zh-Hans':hans,'zh-Hant':hant});
    const name = t('One card box','คูปองกล่องการ์ด 1 กล่อง','限抵一个卡箱','限抵一個卡箱');
    const rule = t('Choose one','เลือกได้ 1 ใบต่อคำสั่งซื้อ','每单限用一张','每單限用一張');
    if (state.selectedShipVoucherId === undefined) state.selectedShipVoucherId = avail[0].id;
    return `<div class="shp-vouchers" role="group" aria-label="${D.esc(name)}">${avail.length > 1 ? `<small>${D.esc(rule)}</small>` : ''}
      ${avail.map(v => {
        const amount = D.fmtMoney(v.maxDiscountRM || 0, state.site).replace(' ', '\u00a0');
        const terms = v.maxDiscountRM > 0
          ? t(`Up to ${amount} off`, `ลดสูงสุด ${amount}`, `最高抵 ${amount}`, `最高抵 ${amount}`)
          : t('One free box', 'ฟรีค่าส่ง 1 กล่อง', '免一箱基础运费', '免一箱基礎運費');
        const exp = t('Expires','ใช้ได้ถึง','有效期至','有效期至'), selected = state.selectedShipVoucherId === v.id;
        return `<button type="button" class="shp-voucher" style="min-height:44px" data-ship-vch="${D.esc(v.id)}" aria-pressed="${selected}">
          <span class="shp-voucher-art">${window.PV_PRIZE.image(v.type,{decorative:true})}</span>
          <span><strong>${D.esc(name)} · ${D.esc(terms)}</strong>${v.expiresAt?`<small>${D.esc(exp)} ${D.esc(v.expiresAt)}</small>`:''}</span>
          <i aria-hidden="true">${selected?'✓':''}</i>
        </button>`;
      }).join('')}</div>`;
  }
  function renderMyVouchersCard(state) {
    const D = window.PV_DATA;
    window.PV_PROMOS.releaseExpiredVouchers();
    const P=window.PV_PROMOS;
    const usable=new Set([...P.getAvailableShippingVouchers(),...P.getAvailableTopupVouchers()]);
    const avail=active().filter(v=>usable.has(v));
    if (!avail.length) {
      return window.PV_UI_UX.renderEmpty('vouchers', state.lang);
    }
    return `<div class="vch-flat-list">${avail.map(function (v) {
      const isShip = v.type === 'SHIPPING_BASE_WAIVER';
      const t = (en, th, hans, hant) => window.PV_I18N.pick(state.lang || 'en', {en, th, 'zh-Hans': hans, 'zh-Hant': hant}), dates = t(`Earned ${v.earnedAt}`, `ได้รับเมื่อ ${v.earnedAt}`, `领取于 ${v.earnedAt}`, `領取於 ${v.earnedAt}`), expires = t(`Exp ${v.expiresAt}`, `ใช้ได้ถึง ${v.expiresAt}`, `有效期至 ${v.expiresAt}`, `有效期至 ${v.expiresAt}`), cta = isShip ? t('Go to Shipping', 'ไปจัดส่ง', '前往发货', '前往出貨') : t('Go Deposit', 'ไปเติมเงิน', '去充值', '去儲值');
      return `<article class="vch-flat-row"><header class="reward-head"><div class="vch-flat-title">${D.esc(formatVoucherTitle(v, state.lang))}</div>${window.PV_PRIZE.chip(expires)}</header><div class="vch-flat-ico ${isShip ? 'is-ship' : ''}" aria-hidden="true">${window.PV_PRIZE.image(v.type, {decorative: true})}</div><div class="vch-flat-main"><div class="vch-flat-meta num">${D.esc(voucherTerms(v, state))}</div><div class="vch-flat-dates num">${D.esc(dates)}</div></div><button type="button" class="btn-cobalt" style="min-height:44px;padding:0 14px;font-size:0.82rem" data-vch-id="${D.esc(v.id)}" data-vch-use="${isShip ? 'vault' : 'deposit'}">${D.esc(cta)}</button></article>`;
    }).join('')}</div>`;
  }
  return {renderShippingVoucherPicker, renderMyVouchersCard, owner, seed, emailForUid, ownsVaultItem, myVaultItems, ownedVaultItem, resolveVaultSelection, getAccountBalances, adjustAccountBalance, topupEscrow, grantAdminVoucher, switchAccountBalances, forAccount, active, all, issue, periodUses, weeklyWindow, saved, readSavedAsync, updatePreviewFirst, updateFirst, formatVoucherTitle};
})();

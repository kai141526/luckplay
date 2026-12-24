// Login addresses can change. Wallet ownership and the collector UID stay stable.
window.PV_ACCOUNT_SESSION = (() => {
  const D = window.PV_DATA;
  const ACCT_KEY = 'pv_acct_registry_my', SEED_EMAIL = 'collector_kl@luckplay.my', SEED_UID = 'USR-7F3A91';
  const WM_KEYS = ['fiatNetRM', 'usdtNetRM', 'freshPaidSpendRM', 'paidDrawCount', 'user24hCashoutRM', 'dest24hCashoutRM'];
  const snapWm = w => ({...Object.fromEntries(WM_KEYS.map(k => [k, Number(w[k]) || 0])),
    uid:w.uid, primaryRail:w.primaryRail || 'NONE'});
  const watermarks = new Map([[SEED_UID, snapWm(D.USER_WATERMARK)]]);
  function switchWatermark(nextUid) {
    const W = D.USER_WATERMARK, prevUid = W.uid || SEED_UID;
    watermarks.set(prevUid, snapWm(W));
    const next = watermarks.get(nextUid) || Object.fromEntries(WM_KEYS.map(k => [k, 0]));
    watermarks.set(nextUid, next);
    W.uid = nextUid;
    W.primaryRail = next.primaryRail || 'NONE';
    WM_KEYS.forEach(k => { W[k] = next[k]; });
    if (D.SITES?.th) D.SITES.th.dayUsed = W.user24hCashoutRM;
  }
  function watermarkForUid(uid) {
    if (!uid) return null;
    if (uid === D.USER_WATERMARK.uid) return D.USER_WATERMARK;
    return watermarks.get(uid) || null;
  }
  function readReg() { try { const r = JSON.parse(window.localStorage.getItem(ACCT_KEY) || '{}'); return (r && typeof r === 'object') ? r : {}; } catch (_) { return {}; } }
  function writeReg(m) { try { window.localStorage.setItem(ACCT_KEY, JSON.stringify(m)); } catch (_) {} }
  function uidForEmail(em) {
    const demo = /^usr-([a-f0-9]{6})@demo\.luckplay\.my$/i.exec(em);
    if (demo) return 'USR-' + demo[1].toUpperCase();
    if (em === SEED_EMAIL) return 'USR-7F3A91';
    let h = 2166136261; for (let i = 0; i < em.length; i++) { h ^= em.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 'USR-' + (h >>> 0).toString(16).toUpperCase().padStart(6, '0').slice(0, 6);
  }
  // Only the prototype stores local profile samples. Never derive a public name from an email.
  const nicknameLimit = 32;
  function nameFor(rec) {
    if (!rec || rec.handleHidden) return '';
    if (rec.handleVersion && rec.handle) return rec.handle;
    return D.USER_PROFILES.find(u => u.uid === rec.uid)?.fullHandle || 'Collector';
  }
  function displayHandle(uid) {
    return nameFor(Object.values(readReg()).find(rec => rec?.uid === uid));
  }
  function maskHandle(value) {
    const text = String(value || '').split(' -> ')[0];
    if (text.includes('***')) return text;
    if (!Intl.Segmenter) return '***';
    const letters = Array.from(new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(text), part => part.segment);
    return letters.length > 2 ? letters[0] + '***' + letters.at(-1) : '***';
  }
  function handleStatus(uid) {
    const rec = Object.values(readReg()).find(r => r?.uid === uid);
    return rec && {revision:rec.handleVersion || 0, hidden:!!rec.handleHidden};
  }
  // Only linked demo accounts can be moderated. No staff editing or restoration.
  const nameKey=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[ ._-]/g,'');
  function hideHandle(state, uid, revision) {
    const reg = readReg(), rec = Object.values(reg).find(r => r?.uid === uid);
    if (state.surface !== 'admin' || state.adminView !== 'risk-users' || state.adminScope === 'ID' ||
        !rec || rec.handleHidden || (rec.handleVersion || 0) !== revision) return false;
    rec.hiddenNames=[...new Set([...(rec.hiddenNames||[]),nameKey(nameFor(rec))])];
    rec.handleHidden = true;
    rec.handleVersion = revision + 1;
    try { localStorage.setItem(ACCT_KEY, JSON.stringify(reg)); } catch { return false; }
    if (uid === state.userUid) projectHandle(state, rec);
    return true;
  }
  function refreshHandle(state) {
    if (!state.isAuthenticated) return false;
    const rec = readReg()[state.userEmail.toLowerCase()];
    if (rec?.uid !== state.userUid || !(rec.handleVersion > state.handleVersion)) return false;
    projectHandle(state, rec);
    return true;
  }
  function restrictedHandle(uid, sample) {
    const record = Object.values(readReg()).find(rec => rec?.uid === uid);
    if (record?.handleHidden) return '匿名';
    return maskHandle(record?.handleVersion ? record.handle : sample);
  }
  // Registered local recipients must also be visible to operators checking a grant.
  function registerRewardProfiles(registry) {
    const known = new Set(D.USER_PROFILES.map(u => u.uid));
    for (const rec of Object.values(registry)) {
      if (!/^USR-[A-Z0-9]{6}$/.test(rec?.uid || '') || known.has(rec.uid)) continue;
      if (rec.site && String(rec.site).toUpperCase() !== 'TH') continue;
      D.USER_PROFILES.push({
        uid:rec.uid, handle:rec.handleHidden ? '匿名' : maskHandle(nameFor(rec)), site:'TH',
        firstDepositCompleted:!!rec.firstDepositCompleted, frozen:!!rec.frozen,
        linkedUids:[], level:'—', destMasked:'', ageDays:0, fiatNetRM:0, usdtNetRM:0
      });
      known.add(rec.uid);
    }
  }
  // Project only the same masked identity used by the Admin user directory.
  function rewardAccounts() {
    const users = new Map(), registered = new Set();
    for (const u of D.USER_PROFILES) {
      users.set(u.uid,{uid:u.uid,handle:restrictedHandle(u.uid,u.handle),site:u.site?.toUpperCase(),
        frozen:!!u.frozen, conflict:users.has(u.uid),firstDepositCompleted:u.firstDepositCompleted});
    }
    for (const rec of Object.values(readReg())) {
      if (!/^USR-[A-Z0-9]{6}$/.test(rec?.uid || '')) continue;
      const old=users.get(rec.uid);
      const user=old || {uid:rec.uid,handle:rec.handleHidden?'匿名':maskHandle(nameFor(rec)),site:rec.site?.toUpperCase()};
      user.frozen=!!(user.frozen || rec.frozen);
      user.conflict=!!(user.conflict || registered.has(rec.uid));
      user.firstDepositCompleted=rec.firstDepositCompleted ?? user.firstDepositCompleted;
      users.set(user.uid,user);
      registered.add(user.uid);
    }
    return [...users.values()];
  }
  function projectHandle(state, rec) {
    state.handleHidden = !!rec.handleHidden;
    state.userHandle = state.handleHidden
      ? ({ms:'Tanpa nama', 'zh-Hans':'匿名', 'zh-Hant':'匿名'}[state.lang] || 'Anonymous')
      : nameFor(rec);
    state.handleVersion = rec.handleVersion || 0;
    D.REFERRAL_CONFIG.activeHandle = rec.handleHidden ? '' : state.userHandle;
    const row = D.USER_PROFILES.find(u => u.uid === rec.uid);
    if (row && rec.handleVersion) row.handle = maskHandle(state.userHandle);
  }
  // Review fixtures stand in for moderation and traffic signals. No client cooldown.
  const cleanName = value => value.replace(/^ +| +$/g, '').normalize('NFC');
  function nameError(value) {
    if (!value) return 'empty';
    if (value.length > nicknameLimit) return 'long';
    if (/\p{Default_Ignorable_Code_Point}/u.test(value) ||
        !/^(?:\p{L}\p{M}*|[\p{N} ._-])+$/u.test(value)) return 'chars';
    const compact = value.normalize('NFKC').toLowerCase().replace(/[ ._-]/g,'');
    if (/luckplay|^admin$|^official$|^support$|官方|客服|管理员|管理員|^pentadbir$|^rasmi$/.test(compact)) return 'reserved';
    if (/^scam$|^fraud$|^penipu$|诈骗|詐騙/.test(compact)) return 'sensitive';
    return '';
  }
  function saveHandle(state, uid, version, value) {
    value = cleanName(value);
    const em = state.userEmail.trim().toLowerCase(), reg = readReg(), rec = reg[em];
    if (!state.isAuthenticated || state.accountFrozen || state.userUid !== uid || rec?.uid !== uid ||
        D.REFERRAL_CONFIG.activeUid !== uid || D.USER_PROFILES.find(u => u.uid === uid)?.frozen) return 'locked';
    const invalid = nameError(value);
    if (invalid) return invalid;
    const current = rec.handleVersion || 0;
    if (Number.isSafeInteger(version) && version >= 0 && (version === current || version === current - 1) && value === nameFor(rec)) { projectHandle(state, rec); return ''; }
    if (version !== (rec.handleVersion || 0)) { projectHandle(state, rec); return 'conflict'; }
    if (rec.hiddenNames?.includes(nameKey(value)))return 'sensitive';
    if (rec.handleHidden && value.normalize('NFKC').toLowerCase().replace(/[ ._-]/g,'') ===
        String(rec.handle || D.USER_PROFILES.find(u => u.uid === uid)?.fullHandle || 'Collector').normalize('NFKC').toLowerCase().replace(/[ ._-]/g,'')) return 'sensitive';
    rec.handleHidden = false;
    rec.handle = value;
    rec.handleVersion = version + 1;
    try {
      localStorage.setItem(ACCT_KEY, JSON.stringify(reg));
      const row = readReg()[em];
      if (row?.uid !== uid || row.handle !== value || row.handleVersion !== rec.handleVersion) return 'failed';
      projectHandle(state, row);
      return '';
    } catch { return 'failed'; }
  }
  function syncAccountSession(state, opts) {
    const o = opts || {}, rc = D.REFERRAL_CONFIG, nowMs = Date.now(), em = String((state && state.userEmail) || SEED_EMAIL).trim().toLowerCase(), reg = readReg();
    let rec = reg[em];
    if (!rec && em === SEED_EMAIL && reg['collector_kl@packvault.my']) { rec = reg['collector_kl@packvault.my']; reg[em] = rec; delete reg['collector_kl@packvault.my']; writeReg(reg); }
    if (rec && !rec.walletKey && em.endsWith('@demo.luckplay.my') && rec.uid !== uidForEmail(em)) { rec.uid = uidForEmail(em); writeReg(reg); }
    const isNew = !rec;
    // The returning demo collector already has completed deposits. A new player does not.
    const seededPaid = !!D.USER_PROFILES.find(u => u.uid === uidForEmail(em))?.firstDepositCompleted;
    if (isNew) {
      // Demo history includes a first deposit long before the current voucher window.
      const eligible=o.forceFirstDep===true || !seededPaid;
      rec = { firstVoucherEligible:eligible, uid: uidForEmail(em), registeredAtMs: em === SEED_EMAIL ? (nowMs - 41 * 86400000) : nowMs, firstDepositCompleted: o.forceFirstDep ?? seededPaid, firstTopupBonusUsed: false, boundCode: '', boundAt: '', boundRegisteredAtMs: 0 };
      reg[em] = rec; writeReg(reg);
    } else if (o.forceFirstDep !== undefined) { rec.firstDepositCompleted = !!o.forceFirstDep; rec.firstVoucherEligible = !!o.forceFirstDep; reg[em] = rec; writeReg(reg); }
    registerRewardProfiles(reg);
    if (state) {
      if(state.userUid && state.userUid!==rec.uid){
        if(state.isAuthenticated&&!state.freshGuestLogin){state.returnTab='';state.pendingUrlRef='';}
        state.acctTab='profile';state.addrDraft=null;state.editingAddrId='';state.addrFormOpen=false;
        state.affClaimed=false;state.addrDeleteId='';state.selectedAddrId='';state.shipAddressId='';state._pfLastQuery='';
        state.unrevealedQueue=[];state.activePull=null;state.multiPulls=[];state.selectedShipVoucherId=undefined;
      }
      projectHandle(state, rec);
      state.accountFrozen = !!(rec.frozen || D.USER_PROFILES.find(u => u.uid === rec.uid)?.frozen);
      state.userUid = rec.uid; state.registeredAtMs = Number(rec.registeredAtMs || nowMs); state.signupWindowClosed = (nowMs - state.registeredAtMs) > 300000;
      state.firstVoucherEligible = rec.firstVoucherEligible; state.firstDepositCompleted = o.forceFirstDep !== undefined ? !!o.forceFirstDep : !!rec.firstDepositCompleted; state.boundRefCode = rec.boundCode || '';
    }
    window.PV_PROMO_WALLETS?.switchAccountBalances(rc.walletKey, rec.walletKey || em);
    switchWatermark(rec.uid);
    window.PV_GROWTH?.switchAddressBook(rec.uid);
    window.PV_BANKS?.switchOwner(rec.uid, state);
    rc.walletKey = rec.walletKey || em; rc.activeUid = rec.uid; rc.activeEmail = em; rc.activeHandle = rec.handleHidden ? '' : (state && state.userHandle) || 'collector_kl_88'; rc.activeRegisteredAtMs = Number(rec.registeredAtMs || nowMs);
    rc.myOwnCode = rec.uid === SEED_UID ? 'LP-8F4K' : ('LP-' + rec.uid.slice(-4));
    rc.boundCode = rec.boundCode || ''; rc.boundAt = rec.boundAt || ''; rc.boundRegisteredAtMs = Number(rec.boundRegisteredAtMs || (rec.boundCode ? rec.registeredAtMs : 0)); rc.firstTopupBonusUsed = !!rec.firstTopupBonusUsed;
    let voucherReady;
    if (state && window.PV_PROMOS) {
      state.selectedShipVoucherId = undefined;
      voucherReady = window.PV_PROMOS.hydrateFirstDepositVoucher(state, o.forceFirstDep ? '1' : '');
    }
    return { isNew, rec, voucherReady };
  }
  function saveAccountSession(state) {
    const rc = D.REFERRAL_CONFIG, em = String((state && state.userEmail) || rc.activeEmail || SEED_EMAIL).trim().toLowerCase(), reg = readReg();
    const prev = reg[em] || { uid: (state && state.userUid) || rc.activeUid || uidForEmail(em), registeredAtMs: Number((state && state.registeredAtMs) || rc.activeRegisteredAtMs || Date.now()) };
    reg[em] = Object.assign({}, prev, { firstVoucherEligible: state?.firstVoucherEligible ?? prev.firstVoucherEligible, firstDepositCompleted: state ? !!state.firstDepositCompleted : !!prev.firstDepositCompleted, firstTopupBonusUsed: !!rc.firstTopupBonusUsed, boundCode: rc.boundCode || '', boundAt: rc.boundAt || '', boundRegisteredAtMs: Number(rc.boundRegisteredAtMs || prev.boundRegisteredAtMs || 0) });
    writeReg(reg);
  }
  const retired = (registry, email) => Object.values(registry).some(rec => rec.previousEmails?.includes(email));
  // A review link can use only the bundled collector. Normal navigation keeps its
  // remembered login. Never reassign a saved receipt or accept an account ID.
  function sampleCollector(params) {
    return params.get('guest') === '0' && params.get('reviewSample') === 'collector';
  }
  function initialEmail() {
    const registry = readReg();
    if (sampleCollector(new URLSearchParams(location.search))) {
      return Object.keys(registry).find(key => registry[key].uid === SEED_UID) || SEED_EMAIL;
    }
    let email;
    try { email = sessionStorage.getItem('pv_login_email_my'); } catch (_) {}
    if (email && registry[email]) return email;
    const entries = Object.entries(registry);
    return entries.find(([,rec]) => rec.previousEmails?.includes(email))?.[0]
      || entries.find(([,rec]) => rec.uid === 'USR-7F3A91')?.[0] || SEED_EMAIL;
  }
  function rememberEmail(email) {
    try { sessionStorage.setItem('pv_login_email_my', email); } catch (_) {}
  }
  function setGuest(guest, clearPreview = true) {
    try {
      if (guest) sessionStorage.setItem('pv_guest_mode_my', '1');
      else sessionStorage.removeItem('pv_guest_mode_my');
    } catch (_) {}
    const url = new URL(location.href);
    if (clearPreview && url.searchParams.has('guest')) {
      url.searchParams.delete('guest');
      history.replaceState(null, '', url);
    }
  }
  function initialAuth(params) {
    if (sampleCollector(params)) return true;
    const value = params.get('guest');
    if (value === '1' || value === '0') { setGuest(value === '1', false); return value === '0'; }
    try { return sessionStorage.getItem('pv_guest_mode_my') !== '1'; } catch (_) { return true; }
  }
  function changeEmail(state, next) {
    const registry = readReg(), old = state.userEmail.toLowerCase(), rec = registry[old];
    if (!rec || rec.uid !== state.userUid || registry[next]) return false;
    if (retired(registry, next) && !rec.previousEmails?.includes(next)) return false;
    // A different tab may have renamed this UID after the email dialog opened.
    registry[next] = {...rec, walletKey: rec.walletKey || old, previousEmails: [...(rec.previousEmails || []).filter(email => email !== next), old]};
    delete registry[old];
    localStorage.setItem(ACCT_KEY, JSON.stringify(registry));
    state.userEmail = D.REFERRAL_CONFIG.activeEmail = next;
    projectHandle(state, registry[next]);
    rememberEmail(next);
    return true;
  }
  function accountHasDeposited(email) {
    const registry = readReg();
    return (registry[email] || Object.values(registry).find(rec => rec.walletKey === email))?.firstDepositCompleted;
  }
  return {rewardAccounts, handleStatus, hideHandle, refreshHandle, nicknameLimit, cleanName, displayHandle, restrictedHandle, maskHandle, nameError, saveHandle, syncAccountSession, saveAccountSession, initialEmail, initialAuth, setGuest, rememberEmail, changeEmail,
    watermarkForUid, isRetired: email => retired(readReg(), email), accountHasDeposited};
})();

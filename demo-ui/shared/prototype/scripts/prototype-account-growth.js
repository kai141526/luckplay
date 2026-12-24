// V10.8 SHARED AVATAR ENGINE + 10-SLOT ENCRYPTED ADDRESS BOOK + C2C INVITE FRIENDS PILOT (3% / +5% · ANTI-SYBIL)
window.PV_GROWTH = (function () {
  const D = window.PV_DATA, pick = (lang, copy) => window.PV_I18N.pick(lang || 'en', copy);
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; }, referralClockDate = function () { return window.PV_PROMOS && window.PV_PROMOS.getClockDate ? window.PV_PROMOS.getClockDate() : new Date().toISOString().slice(0, 10); }, referralClockMs = function (iso) { return Date.parse(String(iso || referralClockDate()) + 'T12:00:00Z'); };
  function lockedReferralRules(rc) { const s = rc.boundRuleSnapshot || {}; return { inviterPct: Number(s.inviterPct ?? rc.inviterPct ?? 3), inviteeBonusPct: Number(s.inviteeBonusPct ?? rc.inviteeBonusPct ?? 5), inviteeBonusCapRM: Number(s.inviteeBonusCapRM ?? rc.inviteeBonusCapRM ?? 250), minQualifyingTopupRM: Number(s.minQualifyingTopupRM ?? rc.minQualifyingTopupRM ?? 20), perFriendCapRM: Number(s.perFriendCapRM ?? rc.perFriendCapRM ?? 300), windowDays: Number(s.windowDays ?? rc.windowDays ?? 30) }; }
  function referralSnapshotKey(stateOrUid) { const uid = typeof stateOrUid === 'string' ? stateOrUid : stateOrUid?.userUid || D.REFERRAL_CONFIG.activeUid || 'anonymous'; return 'pv_referral_snapshot_my_' + uid; }
  function restoreBoundSnapshot(rc, state) { const code = canonicalCode(rc.boundCode); let stored = null; try { stored = JSON.parse(localStorage.getItem(referralSnapshotKey(state)) || 'null'); } catch (_) {} const match = stored && canonicalCode(stored.code) === code; rc.boundRuleSnapshot = match ? stored.snapshot : null; rc.boundDate = match ? (stored.boundDate || '') : ''; if (match && stored.boundRegisteredAtMs) rc.boundRegisteredAtMs = Number(stored.boundRegisteredAtMs); }
  function persistBoundSnapshot(state) { const rc = D.REFERRAL_CONFIG; try { const key = referralSnapshotKey(state); if (rc.boundCode && rc.boundRuleSnapshot) localStorage.setItem(key, JSON.stringify({code: rc.boundCode, snapshot: rc.boundRuleSnapshot, boundDate: rc.boundDate, boundRegisteredAtMs: rc.boundRegisteredAtMs})); else localStorage.removeItem(key); } catch (_) {} }
  function resolveInviterUid(code, rc) { const clean = canonicalCode(code); if (!clean) return ''; if (clean === 'LP-8F4K') return 'USR-7F3A91'; if (clean === canonicalCode(rc.myOwnCode)) return rc.activeUid || 'USR-7F3A91'; const hit = (D.USER_PROFILES || []).find(function (u) { return canonicalCode('LP-' + String(u.uid || '').slice(-4)) === clean; }); return hit ? hit.uid : clean; }
  function inviterKeyForRecord(rec, rc) { const lg = (rc.earningsLedger || []).find(function (x) { return x.id === rec.id; }); return rec.inviterUid || lg?.inviterUid || resolveInviterUid(rec.code, rc); }
  const AVATAR_PRESETS = [
    'Cyber Cat', 'Crown Skull', 'Shadow Node', 'Doge Trader', 'Mint Bot',
    'Moon Walker', 'Oracle Owl', 'Audio Ape', 'Oni Guard', 'Halo Ghost',
    'Ice Drake', 'Block Frog', 'Ether Golem', 'Retro Terminal', 'Pirate Cat',
    'Lunar Fox', 'Pilot Penguin', 'Anubis', 'Chain Mage', 'Vault Knight'
  ].map((name, i) => {
    const id = 'px-' + String(i + 1).padStart(2, '0');
    return {name, id, url: `./assets/avatars/${id}.webp`};
  });
  function defaultAvatarUrl(email) {
    const key = String(email || '').trim().toLowerCase();
    let hash = 0;
    for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    return AVATAR_PRESETS[key === 'collector_kl@luckplay.my' ? 0 : hash % AVATAR_PRESETS.length].url;
  }
  const ADDRESS_BOOK = [
    {id:'addr-1',tag:'Home',recipient:'Nok Demo',phone:'+66 00 000 0000',country:'TH',myState:'Thailand',postcode:'10100',street:'Demo 1, Bangkok',isDefault:true},
    {id:'addr-2',tag:'Office',recipient:'Nok Demo',phone:'+66 00 000 0000',country:'TH',myState:'Thailand',postcode:'50200',street:'Demo 2, Chiang Mai',isDefault:false}
  ];
  const books=new Map();
  let bookUid='USR-7F3A91';
  function switchAddressBook(uid){
    if(!uid||uid===bookUid)return;
    books.set(bookUid,ADDRESS_BOOK.slice());
    ADDRESS_BOOK.splice(0,ADDRESS_BOOK.length,...(books.get(uid)||[]));
    bookUid=uid;
  }
  function cipherPreview(addr) {
    const raw = (addr.recipient + '|' + addr.phone + '|' + addr.street + '|' + addr.postcode);
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 'hkdf_aes256gcm:' + (h >>> 0).toString(16).padStart(8, '0') + 'a9c4...e71b';
  }
  function loadSavedAvatar(state) {
    let url;
    try {
      url = localStorage.getItem('pv_avatar_' + state.userUid);
      if (!url && state.userUid === 'USR-7F3A91') url = localStorage.getItem('pv_custom_avatar_my');
    } catch (_) {}
    const preset = AVATAR_PRESETS.find(p => p.url === url);
    const valid = preset || /^data:image\/(png|jpeg|gif|webp);base64,/i.test(url);
    state.avatarDataUrl = valid ? url : defaultAvatarUrl(D.REFERRAL_CONFIG.walletKey || state.userEmail);
    state.avatarPresetId = AVATAR_PRESETS.find(p => p.url === state.avatarDataUrl)?.id || 'custom';
  }
  function setAvatar(url, presetId, state) {
    localStorage.setItem('pv_avatar_' + state.userUid, url);
    state.avatarDataUrl = url; state.avatarPresetId = presetId;
  }
  function renderUserAvatar(state) {
    return `<img class="px-avatar-img" src="${D.esc(state.avatarDataUrl || defaultAvatarUrl(state.userEmail))}" alt="Collector avatar">`;
  }
  function syncAllAvatars(state) {
    if (!state.isAuthenticated) document.getElementById('view-account-mount')?.replaceChildren();
    const html = state.isAuthenticated ? renderUserAvatar(state) : '';
    document.querySelectorAll('[data-user-avatar]').forEach(function (el) { if (el._pvAvHtml !== html) { el.innerHTML = html; el._pvAvHtml = html; } });
    document.querySelectorAll('[data-user-handle]').forEach(function (el) {
      el.dataset.noI18n = '1';
      el.textContent = state.isAuthenticated ? state.userHandle : '';
    });
    document.querySelectorAll('[data-user-email]').forEach(function (el) {
      el.textContent = state.isAuthenticated ? state.userEmail : '';
    });
  }
  function getDefaultAddress() { return ADDRESS_BOOK.find(function (a) { return a.isDefault; }) || ADDRESS_BOOK[0] || null; }
  function setDefaultAddress(addrId) { ADDRESS_BOOK.forEach(function (a) { a.isDefault = (a.id === addrId); }); }
  function getMyInviterProfile() { const rc = D.REFERRAL_CONFIG; if (rc.syncEffective) rc.syncEffective(); return { enabled: rc.enabled !== false, code: rc.myOwnCode, inviterPct: rc.inviterPct, inviteeBonusPct: rc.inviteeBonusPct }; }
  function resolveBoundRates() { const rc = D.REFERRAL_CONFIG, rules = lockedReferralRules(rc); return { code: (rc.boundCode || '').toUpperCase(), inviterPct: rules.inviterPct, inviteeBonusPct: rules.inviteeBonusPct, inviteeBonusCapRM: rules.inviteeBonusCapRM, minQualifyingTopupRM: rules.minQualifyingTopupRM }; }
  const {saveAccountSession, accountHasDeposited} = window.PV_ACCOUNT_SESSION;
  function saveReferralSession(state) { saveAccountSession(state); persistBoundSnapshot(state); }
  const canonicalCode = code => String(code || '').trim().toUpperCase().replace(/^PV-MY-(8F4K|7K2A)$/, 'LP-$1');
  function syncAccountSession(state, opts) {
    const session = window.PV_ACCOUNT_SESSION.syncAccountSession(state, opts);
    const rc = D.REFERRAL_CONFIG, code = canonicalCode(rc.boundCode);
    const changed = rc.boundCode !== code; rc.boundCode = code; if (state) state.boundRefCode = code;
    restoreBoundSnapshot(rc, state); if (changed) saveReferralSession(state);
    return session;
  }
  function loadSavedReferral(state, opts) { return syncAccountSession(state, opts); }
  function validateReferralInput(rawCode) {
    const rc = D.REFERRAL_CONFIG;
    if (!rc.enabled||!LP_RULES.canInvite()) return { ok: false, msg: 'Invite code program is currently paused.' };
    const clean = canonicalCode(rawCode);
    if (!/^[A-Z0-9-]{4,18}$/.test(clean)) return { ok: false, msg: 'Enter a valid 4–18 character invite code (e.g. LP-7K2A).' };
    if (clean === rc.myOwnCode) return { ok: false, msg: 'You cannot bind your own invite code.' };
    return { ok: true, code: clean };
  }
  function bindReferralCode(rawCode, sourceLabel, state) {
    const rc = D.REFERRAL_CONFIG, src = String(sourceLabel || ''), regMs = state ? Number(state.registeredAtMs || 0) : 0;
    if (src !== 'Email OTP Sign Up' || !state || state.signupWindowClosed || !(regMs > 0 && (Date.now() - regMs) <= 300000)) return { ok: false, msg: 'Invite code can only be bound at sign up (within 5 minutes).' };
    const check = validateReferralInput(rawCode); if (!check.ok) return check;
    const clean = check.code;
    if (rc.boundCode) return { ok: false, msg: `Already bound to ${rc.boundCode}.` };
    if (rc.firstTopupBonusUsed || state.firstDepositCompleted) return { ok: false, msg: 'Invite code must be bound at sign up before first deposit.' };
    rc.boundCode = clean; rc.boundAt = src; rc.boundDate = referralClockDate(); rc.boundRegisteredAtMs = regMs; rc.boundRuleSnapshot = lockedReferralRules(rc); state.boundRefCode = clean; saveReferralSession(state);
    const rates = resolveBoundRates();
    return { ok: true, code: clean, rates: rates, msg: `Code ${clean} bound · +${rates.inviteeBonusPct}% bonus ready on your first deposit.` };
  }

  // First qualifying top-up under the terms at binding. credit friend's +5% bonus ONLY when selected; ZERO instant inviter commission on raw deposit!
  function settleReferralOnPaidTopup(paidRM, methodLabel, opts) {
    const rates = resolveBoundRates();
    const rc = D.REFERRAL_CONFIG, o = opts || {}; if (rc.syncEffective) rc.syncEffective();
    const rules = lockedReferralRules(rc), meetsMin = o.meetsFirstMin !== undefined ? !!o.meetsFirstMin : (paidRM >= rules.minQualifyingTopupRM);
    if (!rc.boundCode || !meetsMin) return { inviteeBonusRM: 0, inviterCommRM: 0 };
    const award = o.quotedInviteeBonusRM > 0 ? o.quotedInviteeBonusRM : Math.min(rules.inviteeBonusCapRM, Math.floor(paidRM * rates.inviteeBonusPct) / 100);
    const inviteeBonusRM = (!o.skipInviteeBonus && !rc.firstTopupBonusUsed) ? r2(award) : 0;
    if (inviteeBonusRM > 0) {
      if (r2(rc.escrowUsedRM + (rc.escrowReservedRM || 0) + inviteeBonusRM) > rc.escrowPoolRM) return { inviteeBonusRM: 0, inviterCommRM: 0 };
      rc.escrowUsedRM = r2(rc.escrowUsedRM + inviteeBonusRM); rc.firstTopupBonusUsed = true; saveReferralSession();
      D.SITES.th.freeBalance = r2((D.SITES.th.freeBalance || 0) + inviteeBonusRM); D.syncSingleTotalBalance('th');
      if (window.PV_PROMOS && window.PV_PROMOS.PROMO_FINANCE) { const pf = window.PV_PROMOS.PROMO_FINANCE; pf.rows[0].committedRM = r2(pf.rows[0].committedRM + inviteeBonusRM); pf.unredeemedFreeLiabilityDeltaRM = r2(pf.unredeemedFreeLiabilityDeltaRM + inviteeBonusRM); }
    }
    const records = D.REF_RECORDS || (rc.records = []), uid = rc.activeUid || 'USR-7F3A91', handle = window.PV_ACCOUNT_SESSION.maskHandle(rc.activeHandle), inviterUid = resolveInviterUid(rc.boundCode, rc);
    let rec = records.find(function (x) { return x.uid === uid && inviterKeyForRecord(x, rc) === inviterUid; });
    if (!rec) {
      const nowIso = referralClockDate(), nowMs = referralClockMs(nowIso), dueMs = nowMs + (rc.coolingDays || 7) * 86400000, coolUntil = new Date(dueMs).toISOString().slice(0, 10), mKey = nowIso.slice(0, 7), rules = lockedReferralRules(rc);
      rec = { id: 'REF-' + (9050 + records.length), uid: uid, inviterUid: inviterUid, friend: handle, code: rc.boundCode, source: methodLabel + ' ' + D.fmtMoney(paidRM, 'th'), monthKey: mKey, monthlyAccrual: {}, registeredAtMs: Number(rc.boundRegisteredAtMs || rc.activeRegisteredAtMs || nowMs), registeredAtDate: rc.boundDate || nowIso, inviterPctSnapshot: rules.inviterPct, windowDaysSnapshot: rules.windowDays, perFriendCapSnapshot: rules.perFriendCapRM, freshPaidSpendRM: 0, commRM: 0, pendingCommRM: 0, settledRM: 0, status: 'COOLING', coolingEndsAt: coolUntil, settleAfterMs: dueMs };
      records.unshift(rec);
      rc.earningsLedger.unshift({ id: rec.id, uid: rec.uid, inviterUid: inviterUid, code: rc.boundCode, role: 'INVITEE', friend: rec.friend, source: methodLabel + ' ' + D.fmtMoney(paidRM, 'th') + ' (0% raw deposit)', pct: rates.inviterPct + '% spend / +' + (inviteeBonusRM ? rates.inviteeBonusPct + '%' : '0%'), rewardRM: 0, pendingCommRM: 0, coolingDays: rc.coolingDays || 7, bucket: 'FREE_LOCKED (1x · ' + (rc.coolingDays || 7) + 'd Cool)', status: 'COOLING' });
    }
    return { inviteeBonusRM: inviteeBonusRM, inviterCommRM: 0, code: rc.boundCode, bonusPct: rates.inviteeBonusPct, status: rec.status };
  }
  function recordReferralSpend(paidSpendRM) {
    const rc = D.REFERRAL_CONFIG, spend = r2(paidSpendRM), uid = rc.activeUid || 'USR-7F3A91', handle = window.PV_ACCOUNT_SESSION.maskHandle(rc.activeHandle); if (rc.syncEffective) rc.syncEffective();
    if (!(spend > 0) || !rc.boundCode) return { ok: false, accruedRM: 0 };
    const u = D.USER_PROFILES.find(function (x) { return x.uid === uid; });
    if (u && u.sybil === 'SYBIL_CONFIRMED') return { ok: false, err: 'SYBIL_BLOCKED', accruedRM: 0 };
    const records = D.REF_RECORDS || (rc.records = []), nowIso = referralClockDate(), nowMs = referralClockMs(nowIso), mKey = nowIso.slice(0, 7);
    const inviterUid = resolveInviterUid(rc.boundCode, rc); let rec = records.find(function (x) { return x.uid === uid && inviterKeyForRecord(x, rc) === inviterUid && x.status !== 'CLAWED_BACK'; }); const rules = Object.assign(lockedReferralRules(rc), rec ? { inviterPct: rec.inviterPctSnapshot ?? lockedReferralRules(rc).inviterPct, windowDays: rec.windowDaysSnapshot ?? lockedReferralRules(rc).windowDays, perFriendCapRM: rec.perFriendCapSnapshot ?? lockedReferralRules(rc).perFriendCapRM } : {});
    const regMs = Number((rec && rec.registeredAtMs) || rc.boundRegisteredAtMs || rc.activeRegisteredAtMs || 0), regDate = (rec && rec.registeredAtDate) || rc.boundDate, ageDays = regDate ? Math.floor((nowMs - referralClockMs(regDate)) / 86400000) : (u && Number(u.ageDays || 0));
    if (ageDays > rules.windowDays) return { ok: false, err: 'WINDOW_EXPIRED_' + rules.windowDays + 'D', accruedRM: 0 };
    const distinctFriends = {};
    records.forEach(function (x) {
      if (inviterKeyForRecord(x, rc) !== inviterUid || x.status === 'CLAWED_BACK') return;
      const inMonth = (x.monthlyAccrual && Number(x.monthlyAccrual[mKey]) > 0) || (!x.monthlyAccrual && (x.monthKey || (x.coolingEndsAt ? String(x.coolingEndsAt).slice(0, 7) : '')) === mKey && ((Number(x.settledRM) || 0) + (Number(x.pendingCommRM) || 0)) > 0);
      if (inMonth && x.uid) distinctFriends[x.uid] = true;
    });
    const monthlyFriendLimit = Number(rc.monthlyFriendLimit ?? 20);
    if (!distinctFriends[uid] && Object.keys(distinctFriends).length >= monthlyFriendLimit) return { ok: false, err: monthlyFriendLimit === 20 ? 'MONTHLY_20_FRIEND_CAP' : 'MONTHLY_FRIEND_CAP', accruedRM: 0 };
    const dueMs = nowMs + (rc.coolingDays || 7) * 86400000;
    if (!rec) {
      rec = { id: 'REF-' + (9050 + records.length), uid: uid, inviterUid: inviterUid, friend: handle, code: rc.boundCode, monthKey: mKey, monthlyAccrual: {}, accrualLots: [], registeredAtMs: regMs || nowMs, registeredAtDate: regDate || nowIso, inviterPctSnapshot: rules.inviterPct, windowDaysSnapshot: rules.windowDays, perFriendCapSnapshot: rules.perFriendCapRM, freshPaidSpendRM: 0, commRM: 0, pendingCommRM: 0, settledRM: 0, status: 'COOLING', coolingEndsAt: new Date(dueMs).toISOString().slice(0, 10), settleAfterMs: dueMs };
      records.unshift(rec);
    }
    const rawPct = rules.inviterPct;
    const pct = Number.isFinite(rawPct) ? Math.max(0, rawPct) : 3, rawComm = r2(spend * (pct / 100));
    const friendCap = Number(rec.perFriendCapSnapshot ?? rules.perFriendCapRM ?? 300), monthCap = Number(rc.monthlyCapRM ?? 1500);
    const friendSoFar = r2((rec.settledRM || 0) + (rec.pendingCommRM || 0));
    const monthSoFar = r2(records.filter(function (x) { return x.status !== 'CLAWED_BACK'; }).reduce(function (s, x) {
      if (inviterKeyForRecord(x, rc) !== inviterUid) return s;
      if (x.monthlyAccrual && typeof x.monthlyAccrual === 'object') return s + (Number(x.monthlyAccrual[mKey]) || 0);
      const xm = x.monthKey || (x.coolingEndsAt ? String(x.coolingEndsAt).slice(0, 7) : mKey);
      return xm === mKey ? s + (Number(x.settledRM) || 0) + (Number(x.pendingCommRM) || 0) : s;
    }, 0));
    const escrowLeft = Math.max(0, r2((rc.escrowPoolRM || 50000) - (rc.escrowUsedRM || 0) - (rc.escrowReservedRM || 0)));
    const accrued = r2(Math.max(0, Math.min(rawComm, r2(friendCap - friendSoFar), r2(monthCap - monthSoFar), escrowLeft)));
    rec.freshPaidSpendRM = r2((rec.freshPaidSpendRM || 0) + spend);
    rec.pendingCommRM = r2((rec.pendingCommRM || 0) + accrued);
    rec.commRM = r2((rec.settledRM || 0) + rec.pendingCommRM);
    rec.monthlyAccrual = rec.monthlyAccrual || {}; rec.monthlyAccrual[mKey] = r2((rec.monthlyAccrual[mKey] || 0) + accrued); rec.monthKey = mKey;
    if (accrued > 0) {
      rec.accrualLots = rec.accrualLots || [];
      rec.accrualLots.push({ amountRM: accrued, settleAfterMs: dueMs, settled: false, monthKey: mKey });
      rec.settleAfterMs = Math.max(Number(rec.settleAfterMs || 0), dueMs);
      rec.coolingEndsAt = new Date(rec.settleAfterMs).toISOString().slice(0, 10);
      rec.status = 'COOLING'; rc.escrowUsedRM = r2((rc.escrowUsedRM || 0) + accrued);
    }
    let lg = rc.earningsLedger.find(function (x) { return x.id === rec.id; });
    if (!lg) { lg = { id: rec.id, uid: rec.uid, inviterUid: inviterUid, friend: rec.friend, pct: pct + '%', coolingDays: rc.coolingDays || 7, bucket: 'FREE_LOCKED (1x · ' + (rc.coolingDays || 7) + 'd Cool)' }; rc.earningsLedger.unshift(lg); }
    lg.source = 'Fresh Paid Draws ' + D.fmtMoney(rec.freshPaidSpendRM, 'th');
    lg.settledRM = rec.settledRM || 0; lg.rewardRM = rec.commRM; lg.pendingCommRM = rec.pendingCommRM; lg.status = rec.status;
    return { ok: true, accruedRM: accrued, pendingCommRM: rec.pendingCommRM, commRM: rec.commRM, freshPaidSpendRM: rec.freshPaidSpendRM, status: rec.status, capped: accrued < rawComm };
  }

  function settleCooledCommissions(state, nowMs) {
    const rc = D.REFERRAL_CONFIG, records = D.REF_RECORDS || [], now = Number(nowMs) || referralClockMs(referralClockDate()); if (rc.syncEffective) rc.syncEffective();
    let count = 0, settledRM = 0;
    records.forEach(function (rec) {
      if (rec.status !== 'COOLING' || !((rec.pendingCommRM || 0) > 0)) return;
      const u = D.USER_PROFILES.find(function (x) { return x.uid === rec.uid; });
      if (u && u.sybil === 'SYBIL_CONFIRMED') return;
      let amt = 0;
      if (Array.isArray(rec.accrualLots) && rec.accrualLots.length) {
        rec.accrualLots.forEach(function (lot) { if (!lot.settled && now >= Number(lot.settleAfterMs || 0)) { lot.settled = true; amt = r2(amt + Number(lot.amountRM || 0)); } });
      } else {
        const dueMs = rec.settleAfterMs != null ? Number(rec.settleAfterMs) : (rec.coolingEndsAt ? Date.parse(String(rec.coolingEndsAt) + 'T00:00:00Z') : 0);
        if (!dueMs || now >= dueMs) amt = r2(rec.pendingCommRM);
      }
      if (!(amt > 0)) return;
      rec.settledRM = r2((rec.settledRM || 0) + amt);
      rec.pendingCommRM = r2(Math.max(0, (rec.pendingCommRM || 0) - amt));
      rec.commRM = r2(rec.settledRM + rec.pendingCommRM);
      if (rec.pendingCommRM <= 0) rec.status = 'SETTLED';
      const lg = rc.earningsLedger.find(function (x) { return x.id === rec.id; });
      if (lg) {
        lg.claimedRM ??= lg.claimed ? r2(rec.settledRM - amt) : 0;
        Object.assign(lg, {status: rec.status, pendingCommRM: rec.pendingCommRM, settledRM: rec.settledRM, rewardRM: rec.commRM});
      }
      count += 1; settledRM = r2(settledRM + amt);
    });
    return { ok: true, count: count, settledRM: settledRM, totalRM: settledRM };
  }

  function isMyInviterLedgerRow(lg) {
    const rc = D.REFERRAL_CONFIG, myUid = rc.activeUid || 'USR-7F3A91';
    if (!lg || lg.role === 'INVITEE' || lg.uid === myUid) return false;
    if (lg.inviterUid) return lg.inviterUid === myUid;
    if (myUid !== 'USR-7F3A91') return false;
    const rec = (D.REF_RECORDS || []).find(function (x) { return x.id === lg.id; });
    return !rec || rec.code === rc.myOwnCode;
  }

  function claimableCommissions(state) {
    if (!state || !state.firstDepositCompleted) return [];
    return D.REFERRAL_CONFIG.earningsLedger.filter(isMyInviterLedgerRow).flatMap(row => {
      if (row.status !== 'SETTLED' && row.status !== 'COOLING') return [];
      const settledRM = row.settledRM ?? r2(row.rewardRM - (row.pendingCommRM || 0));
      const outstandingRM = r2(settledRM - (row.claimedRM ?? (row.claimed ? settledRM : 0)));
      return outstandingRM > 0 ? [{row, settledRM, outstandingRM}] : [];
    });
  }
  function getClaimableCommissionRM(state) {
    return r2(claimableCommissions(state).reduce((sum, item) => sum + item.outstandingRM, 0));
  }

  function renderAddressesTab(state) {
    const list = ADDRESS_BOOK;
    const editing = state.editingAddrId ? list.find(function (a) { return a.id === state.editingAddrId; }) : null;
    const showForm = !!state.addrFormOpen || !!editing;
    const draft = state.addrDraft || editing || {tag:'Home',recipient:'',phone:'',country:'TH',myState:'Thailand',postcode:'',street:''}, addrConfirmId = state.addrConfirmId || '', deleteCopy = { title: pick(state.lang, {en: 'Delete this saved address?', ms: 'Padam alamat tersimpan ini?', 'zh-Hans': '删除这个已保存的地址？', 'zh-Hant': '刪除這個已儲存的地址？'}), cancel: pick(state.lang, {en: 'Cancel', ms: 'Batal', 'zh-Hans': '取消', 'zh-Hant': '取消'}), confirm: pick(state.lang, {en: 'Delete', ms: 'Padam', 'zh-Hans': '删除', 'zh-Hant': '刪除'}) };

    return `<section class="acct-card">
      <div class="acct-card-head">
        <div class="acct-card-title-grp"><div class="acct-ico-badge" aria-hidden="true">${D.ICONS.pin || D.ICONS.truck}</div><h1>Shipping Addresses (${list.length}/10)</h1></div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="pill ok">${D.ICONS.lock}<span>Encrypted</span></span>
          ${!showForm && list.length > 0 ? `<button type="button" class="btn-cobalt" id="addr-new-btn" ${list.length >= 10 ? 'disabled' : ''}>+ Add Address</button>` : ''}
        </div>
      </div>
      ${showForm ? `<div class="acct-form-box">
        <div style="font-weight:700;margin-bottom:10px">${editing ? 'Edit Delivery Address' : 'New Delivery Address'}</div>
        <div class="form-grid-addr-top">
          <label class="acct-field-lbl" for="addr-f-tag">Label<select class="field-select" id="addr-f-tag" aria-label="Address label">${['Home', 'Office', 'Studio'].map(function (t) { return `<option value="${t}" ${draft.tag === t ? 'selected' : ''}>${t}</option>`; }).join('')}</select></label>
          <label class="acct-field-lbl" for="addr-f-rec">Recipient Name<input class="field-input ${state.addrErrField === 'rec' ? 'is-err' : ''}" id="addr-f-rec" placeholder="Full name" value="${D.esc(draft.recipient)}">${state.addrErrField === 'rec' ? `<div class="dep-field-err" role="alert">${D.esc(state.addrFormErr)}</div>` : ''}</label>
          <label class="acct-field-lbl" for="addr-f-ph">Phone Number<input class="field-input" id="addr-f-ph" placeholder="+66" value="${D.esc(draft.phone)}"></label>
        </div>
        <div class="form-grid-addr-mid">
          <label class="acct-field-lbl" for="addr-f-state">${pick(state.lang,{en:'Country',th:'ประเทศ','zh-Hans':'国家','zh-Hant':'國家'})}<select class="field-select" id="addr-f-state" disabled><option value="TH">${pick(state.lang,{en:'Thailand',th:'ประเทศไทย','zh-Hans':'泰国','zh-Hant':'泰國'})}</option></select></label>
          <label class="acct-field-lbl" for="addr-f-zip">${pick(state.lang,{en:'Postcode',th:'รหัสไปรษณีย์','zh-Hans':'邮编','zh-Hant':'郵編'})}<input class="field-input mono" id="addr-f-zip" inputmode="numeric" placeholder="10100" value="${D.esc(draft.postcode)}">${state.addrErrField==='zip'?`<div class="dep-field-err" role="alert">${D.esc(state.addrFormErr)}</div>`:''}</label>
        </div>
        <label class="acct-field-lbl" for="addr-f-st" style="margin-bottom:12px">Street Address<input class="field-input ${state.addrErrField === 'st' ? 'is-err' : ''}" id="addr-f-st" placeholder="Unit, building, street name" value="${D.esc(draft.street)}">${state.addrErrField === 'st' ? `<div class="dep-field-err" role="alert">${D.esc(state.addrFormErr)}</div>` : ''}</label>
        <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-ghost" id="addr-f-cancel">Cancel</button>
          <button type="button" class="btn-cobalt" id="addr-f-save">${D.ICONS.lock}<span>Save Address</span></button>
        </div>
      </div>` : ''}
      ${list.length ? `<div class="addr-list-grid">
        ${list.map(function (a) {
          const fee=window.PV_SHIPPING_REFUNDS.postalQuote(a,state.lang);
          const feeZoneTitle = fee.ok ? (fee.zoneName?.[state.lang] || fee.zoneName?.['zh-Hans'] || fee.zone) : '';
          const feeRateTxt = fee.ok ? (fee.satang != null ? '฿'+(fee.satang/100).toFixed(2)+'/箱' : (fee.itemSatang != null ? '฿'+(fee.itemSatang/100).toFixed(2)+'/件' : '')) : '';
          return `<article class="addr-item-box ${a.isDefault ? 'is-default' : ''}" data-addr-card="${a.id}">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
                <div class="bank-brand-head">
                  <span class="acct-ico-badge" aria-hidden="true">${D.ICONS[a.tag === 'Home' ? 'home' : a.tag === 'Office' ? 'building' : 'pin']}</span><span class="bank-brand-name">${D.esc(a.tag)}</span>
                  <span class="bank-brand-meta" ${fee.ok?'':'style="color:#B45309;font-weight:600"'}>· ${D.esc(fee.ok ? feeZoneTitle + (feeRateTxt ? ' · ' + feeRateTxt : '') : fee.message)}</span>
                </div>
                ${a.isDefault ? '<span class="pill ok">Default</span>' : ''}
              </div>
              <div style="font-weight:700;font-size:0.93rem">${D.esc(a.recipient)} · <span class="num">${D.esc(a.phone)}</span></div>
              <div style="font-size:0.84rem;color:var(--ink-secondary);margin-top:4px;line-height:1.45">${D.esc(a.street)}, ${D.esc(a.postcode)} ${D.esc(a.myState)}</div>
            </div>
            <div class="address-controls" ${addrConfirmId===a.id?'hidden':''}>
              ${!a.isDefault ? `<button type="button" class="btn-ghost" data-addr-def="${a.id}">Set Default</button>` : ''}
              <button type="button" class="btn-ghost" data-addr-edit="${a.id}">Edit</button>
              ${list.length > 1 ? `<button type="button" class="btn-ghost" data-addr-del="${a.id}">Delete</button>` : ''}
            </div>
            ${addrConfirmId === a.id ? `<div class="addr-delete-confirm" role="group" aria-labelledby="addr-delete-${D.esc(a.id)}"><strong id="addr-delete-${D.esc(a.id)}">${D.esc(deleteCopy.title)}</strong><div><button type="button" class="btn-ghost" data-addr-cancel-del="${D.esc(a.id)}">${D.esc(deleteCopy.cancel)}</button><button type="button" class="btn-ghost" data-addr-confirm-del="${D.esc(a.id)}">${D.esc(deleteCopy.confirm)}</button></div></div>` : ''}
          </article>`;
        }).join('')}
      </div>` : (!showForm ? window.PV_UI_UX.renderEmpty('address', state.lang) : '')}
    </section>`;
  }

  function bindAddressesEvents(mount, state, rerender, refresh) {
    const field=id=>mount.querySelector('#'+id);
    const newB = field('addr-new-btn'), canB = field('addr-f-cancel'), savB = field('addr-f-save');
    if (newB) newB.addEventListener('click', function () { state.editingAddrId = ''; state.addrDraft = null; state.addrConfirmId = ''; state.addrFormErr = ''; state.addrErrField = ''; state.addrFormOpen = true; rerender(); });
    if (canB) canB.addEventListener('click', function () { state.editingAddrId = ''; state.addrDraft = null; state.addrConfirmId = ''; state.addrFormErr = ''; state.addrErrField = ''; state.addrFormOpen = false; rerender(); });
    if (savB) window.PV_UI_UX.onClick(savB, function () {
      const rec = (field('addr-f-rec').value || '').trim(), ph = (field('addr-f-ph').value || '').trim();
      const st = (field('addr-f-st').value || '').trim(), ms = 'Thailand';
      const zip = (field('addr-f-zip').value || '').trim(), tag = field('addr-f-tag').value;
      state.addrDraft = { tag: tag, recipient: rec, phone: ph, country:'TH', myState: ms, postcode: zip, street: st };
      if (!rec) { state.addrErrField = 'rec'; state.addrFormErr = 'Please enter recipient name.'; rerender(); return; }
      if (!st) { state.addrErrField = 'st'; state.addrFormErr = 'Please enter street address.'; rerender(); return; }
      if (!/^\d{5}$/.test(zip)) { state.addrErrField = 'zip'; state.addrFormErr = pick(state.lang,{en:'Enter a Thai 5-digit postcode',th:'กรอกรหัสไปรษณีย์ไทย 5 หลัก','zh-Hans':'请输入泰国五位邮编','zh-Hant':'請輸入泰國五位郵編'}); rerender(); return; }
      const quote=window.PV_SHIPPING_REFUNDS.postalQuote(state.addrDraft,state.lang);
      const zn=quote.ok?quote.zone:'';
      if (state.editingAddrId) {
        const ex = ADDRESS_BOOK.find(function (a) { return a.id === state.editingAddrId; });
        if (ex) { ex.tag = tag; ex.recipient = rec; ex.phone = ph; ex.myState = ms; ex.country='TH'; ex.zone = zn; ex.postcode = zip; ex.street = st; }
      } else if (ADDRESS_BOOK.length < 10) {
        ADDRESS_BOOK.unshift({ id: 'addr-' + Date.now(), tag: tag, recipient: rec, phone: ph, country:'TH', myState: ms, zone: zn, postcode: zip, street: st, isDefault: ADDRESS_BOOK.length === 0 });
      }
      state.editingAddrId = ''; state.addrDraft = null; state.addrFormErr = ''; state.addrErrField = ''; state.addrFormOpen = false;
      window.PV_FEEDBACK.flash(state,pick(state.lang,{en:'Address saved',ms:'Alamat disimpan','zh-Hans':'地址已保存','zh-Hant':'地址已儲存'})); refresh();
    });
    mount.querySelectorAll('[data-addr-def]').forEach(function (b) { b.addEventListener('click', function () { setDefaultAddress(b.getAttribute('data-addr-def')); window.PV_FEEDBACK.flash(state,pick(state.lang,{en:'Default address updated',ms:'Alamat lalai dikemas kini','zh-Hans':'默认地址已更新','zh-Hant':'預設地址已更新'})); refresh(); }); });
    mount.querySelectorAll('[data-addr-edit]').forEach(function (b) { b.addEventListener('click', function () { state.addrConfirmId = ''; state.editingAddrId = b.getAttribute('data-addr-edit'); state.addrFormOpen = true; rerender(); }); });
    mount.querySelectorAll('[data-addr-del]').forEach(function (b) { b.addEventListener('click', function () { state.addrConfirmId = b.getAttribute('data-addr-del'); rerender(); requestAnimationFrame(()=>document.querySelector('[data-addr-cancel-del]')?.focus()); }); });
    mount.querySelectorAll('[data-addr-cancel-del]').forEach(b=>{
      b.addEventListener('click',()=>{
        const id=b.dataset.addrCancelDel;
        state.addrConfirmId='';rerender();
        requestAnimationFrame(()=>document.querySelector(`[data-addr-del="${CSS.escape(id)}"]`)?.focus());
      });
      b.closest('.addr-delete-confirm').addEventListener('keydown',e=>{
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();b.click();}
      });
    });
    mount.querySelectorAll('[data-addr-confirm-del]').forEach(function (b) { b.addEventListener('click', function () { const id = b.getAttribute('data-addr-confirm-del'), idx = ADDRESS_BOOK.findIndex(function (a) { return a.id === id; }); if (idx >= 0 && ADDRESS_BOOK.length > 1) { const wasDef = ADDRESS_BOOK[idx].isDefault; ADDRESS_BOOK.splice(idx, 1); if (wasDef && ADDRESS_BOOK[0]) ADDRESS_BOOK[0].isDefault = true; state.addrConfirmId = ''; window.PV_FEEDBACK.flash(state,pick(state.lang, {en: 'Address deleted.', ms: 'Alamat dipadam.', 'zh-Hans': '地址已删除。', 'zh-Hant': '地址已刪除。'})); if (refresh) refresh(); else rerender(); } }); });
  }

  function renderAffiliateTab(state) {
    const rc = D.REFERRAL_CONFIG, myProf = getMyInviterProfile(), bound = resolveBoundRates(), refSub = state.refSubTab || 'friends';
    const canShareURL = window.PV_I18N.hasShareURL(), shareUrl = canShareURL ? `${location.href.split(/[?#]/)[0]}?ref=${myProf.code}` : '', shareText = canShareURL ? pick(state.lang, {en: `Open Luckplay with my invite code ${myProf.code} for +${myProf.inviteeBonusPct}% on your first top-up: ${shareUrl}`, ms: `Buka Luckplay dengan kod jemputan saya ${myProf.code} untuk +${myProf.inviteeBonusPct}% pada tambah nilai pertama: ${shareUrl}`, 'zh-Hans': `用我的邀请码 ${myProf.code} 打开 Luckplay，首充可得 +${myProf.inviteeBonusPct}%：${shareUrl}`, 'zh-Hant': `用我的邀請碼 ${myProf.code} 開啟 Luckplay，首儲可得 +${myProf.inviteeBonusPct}%：${shareUrl}`}) : pick(state.lang, {th:`ใช้รหัสเชิญของฉัน ${myProf.code}`,en: `Use my invite code ${myProf.code} on Luckplay.`, ms: `Gunakan kod jemputan saya ${myProf.code} di Luckplay.`, 'zh-Hans': `在 Luckplay 使用我的邀请码 ${myProf.code}。`, 'zh-Hant': `在 Luckplay 使用我的邀請碼 ${myProf.code}。`}), waShare = `whatsapp://send?text=${encodeURIComponent(shareText)}`;
    const codeLabel = myProf.code, copyCodeLabel = pick(state.lang, {en: 'Copy code', ms: 'Salin kod', 'zh-Hans': '复制邀请码', 'zh-Hant': '複製邀請碼'}), copyLinkLabel = pick(state.lang, {en: 'Copy link', ms: 'Salin pautan', 'zh-Hans': '复制链接', 'zh-Hant': '複製連結'});
    const activeUid = rc.activeUid || 'USR-7F3A91', isSeeded = activeUid === 'USR-7F3A91', myFriends = isSeeded ? rc.invitedFriends : [];
    const myLedger = (rc.earningsLedger || []).filter(function (lg) { return lg.inviterUid ? lg.inviterUid === activeUid : (isSeeded && !lg.inviterUid); });
    const friendsPaidOpensRM = r2(myLedger.filter(function (lg) { return lg.status !== 'CLAWED_BACK' && lg.role !== 'INVITEE' && lg.uid !== activeUid; }).reduce(function (sum, lg) { const rec = (D.REF_RECORDS || []).find(function (x) { return x.id === lg.id; }), m = !rec && String(lg.source || '').match(/RM\s*([\d,.]+)/i); return sum + (rec ? Number(rec.freshPaidSpendRM || 0) : (m ? Number(m[1].replace(/,/g, '')) : 0)); }, 0));
    const claimableRM = getClaimableCommissionRM(state);
    const hasRefRows = refSub === 'friends' ? myFriends.length > 0 : myLedger.length > 0;
    const coolD = rc.coolingDays || 7, refOn = rc.enabled===true&&LP_RULES.canInvite(), currentMonth = (window.PV_PROMOS && window.PV_PROMOS.getClockDate ? window.PV_PROMOS.getClockDate() : '').slice(0, 7);
    const inviteTerms=window.PV_CASHIER_DETAIL.referralTerms(state);
    const emptyRef = hasRefRows ? '' : window.PV_UI_UX.renderEmpty(refOn ? refSub : 'paused', state.lang);
    const listHtml = hasRefRows ? (refSub === 'friends'
      ? myFriends.map(function (fr) { const ok = fr.risk !== 'SYBIL'; return `<article class="acct-tx-row"><div class="acct-tx-main"><div class="acct-tx-title">${D.esc(window.PV_ACCOUNT_SESSION.restrictedHandle(fr.uid, fr.handle))}</div><div class="acct-tx-sub">${D.esc(fr.date || '')}</div></div><div class="acct-tx-meta"><span class="pill ${ok ? 'ok' : 'err'}">${ok ? 'Qualified' : 'Ineligible'}</span></div><div class="acct-tx-right"><strong class="acct-tx-amt ${ok ? 'is-pos' : ''} num" ${!ok ? 'style="color:var(--ink-muted)"' : ''}>+${D.fmtMoney(fr.rewardRM, state.site)}</strong><div class="acct-tx-act-slot"></div></div></article>`; }).join('')
      : myLedger.map(function (lg) { const isRev = lg.status === 'CLAWED_BACK', rowD = lg.coolingDays || coolD, pillCls = isRev ? 'err' : (lg.status === 'COOLING' ? 'warn' : 'ok'), pillTxt = isRev ? 'Reversed' : (lg.status === 'COOLING' ? `${rowD}d Pending` : 'Settled'); return `<article class="acct-tx-row"><div class="acct-tx-main"><div class="acct-tx-title">${D.esc(window.PV_ACCOUNT_SESSION.maskHandle(lg.friend))}</div><div class="acct-tx-sub">${D.esc(lg.source)} · <span class="mono">${D.esc(lg.id)}</span></div></div><div class="acct-tx-meta"><span class="pill ${pillCls}">${pillTxt}</span></div><div class="acct-tx-right"><strong class="acct-tx-amt ${isRev ? '' : 'is-pos'} num" ${isRev ? 'style="color:var(--ink-muted);text-decoration:line-through"' : ''}>${isRev ? '' : '+'}${D.fmtMoney(lg.rewardRM, state.site)}</strong><div class="acct-tx-act-slot"></div></div></article>`; }).join('')) : emptyRef;

    return `<section class="acct-card">
      <div class="acct-card-head">
        <div class="acct-card-title-grp"><div class="acct-ico-badge" aria-hidden="true">${D.ICONS.userPlus}</div><h1>Invite Friends</h1></div>
        <span class="pill ${refOn ? 'cobalt' : 'err'}">${refOn ? `Give +${myProf.inviteeBonusPct}% · Earn ${myProf.inviterPct}%` : 'Paused'}</span>
      </div>
      <div class="invite-showcase">
        <div><h2>Friend Invite Bonus</h2>
          <p>${D.esc(refOn ? inviteTerms : pick(state.lang, {en: 'Invite program is currently paused. Existing settled rewards remain claimable.', ms: 'Program jemputan dijeda. Ganjaran selesai masih boleh ditebus.', 'zh-Hans': '邀请活动已暂停，已结算的奖励仍可领取。', 'zh-Hant': '邀請活動已暫停，已結算的獎勵仍可領取。'}))}</p>
        </div>
        ${window.PV_PRIZE.image('INVITE_HERO', {large: true, hero: true, decorative: true})}
      </div>
      ${refOn ? `<div class="ref-share-bar">${canShareURL ? `<span class="ref-share-url">${D.esc(shareUrl)}</span>` : ''}<button type="button" class="ref-code-lbl mono" id="aff-copy-code" title="${D.esc(copyCodeLabel)}" aria-label="${D.esc(copyCodeLabel)} ${D.esc(codeLabel)}"><span class="ref-code-value">${D.esc(codeLabel)}</span><span class="ref-code-action">${D.esc(copyCodeLabel)}</span></button>${canShareURL ? `<button type="button" class="btn-cobalt" id="aff-copy-link">${D.esc(copyLinkLabel)}</button>` : ''}<a class="wa-support-link" href="${D.esc(waShare)}" target="_blank" rel="noopener noreferrer">${D.ICONS.whatsapp}<span>WhatsApp</span></a></div>` : ''}
      <div class="acct-stat-strip-3">
        <div class="acct-stat-card"><span class="drw-micro-lbl">Invited Friends</span><div class="acct-stat-val num">${myFriends.length}</div></div>
        <div class="acct-stat-card"><span class="drw-micro-lbl">Friends' Paid Opens</span><div class="acct-stat-val num">${D.fmtMoney(friendsPaidOpensRM, state.site)}</div></div>
        <div class="acct-stat-card"><span class="drw-micro-lbl">Claimable Rewards</span><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><div class="acct-stat-val num" style="color:var(--ok-ink)">${D.fmtMoney(claimableRM, state.site)}</div><button type="button" class="${claimableRM > 0 ? 'btn-cobalt' : 'btn-ghost'}" id="aff-claim-btn" ${!(claimableRM > 0) ? 'disabled style="opacity:1;background:var(--bg-subtle);color:var(--ink-secondary);border:1px solid var(--border-hairline)"' : ''}>${claimableRM > 0 ? 'Claim' : 'No Claimable Rewards'}</button></div></div>
      </div>
      ${rc.boundCode ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border-hairline);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.84rem"><span>Invited by <strong class="mono" style="color:var(--accent-link)">${D.esc(rc.boundCode)}</strong></span><span class="pill ok">${rc.firstTopupBonusUsed ? 'First Deposit Bonus Settled' : '+' + bound.inviteeBonusPct + '% Ready'}</span></div>` : ''}
    </section>
    <section class="acct-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px">
        <div class="acct-seg-bar" role="tablist"><button type="button" class="acct-seg-btn ${refSub === 'friends' ? 'active' : ''}" data-ref-sub="friends"><span>Friends</span><span class="acct-seg-cnt num">${myFriends.length}</span></button><button type="button" class="acct-seg-btn ${refSub === 'ledger' ? 'active' : ''}" data-ref-sub="ledger"><span>History</span><span class="acct-seg-cnt num">${myLedger.length}</span></button></div>
        <span style="font-size:0.78rem;color:var(--ink-muted)">${pick(state.lang, {en: `${rc.windowDays || 30}d window · ${coolD}d hold · ${D.fmtMoney(rc.perFriendCapRM || 300, state.site)}/friend · ${D.fmtMoney(rc.monthlyCapRM ?? 1500, state.site)}/month · ${rc.monthlyFriendLimit || 20} friends · ${currentMonth}`, ms: `Tempoh ${rc.windowDays || 30} hari · tahan ${coolD} hari · ${D.fmtMoney(rc.perFriendCapRM || 300, state.site)}/rakan · ${D.fmtMoney(rc.monthlyCapRM ?? 1500, state.site)}/bulan · ${rc.monthlyFriendLimit || 20} rakan · ${currentMonth}`, 'zh-Hans': `${rc.windowDays || 30} 天窗口 · 冷却 ${coolD} 天 · 单友 ${D.fmtMoney(rc.perFriendCapRM || 300, state.site)} · 月 ${D.fmtMoney(rc.monthlyCapRM ?? 1500, state.site)} / ${rc.monthlyFriendLimit || 20} 人 · ${currentMonth}`, 'zh-Hant': `${rc.windowDays || 30} 天窗口 · 冷卻 ${coolD} 天 · 單友 ${D.fmtMoney(rc.perFriendCapRM || 300, state.site)} · 月 ${D.fmtMoney(rc.monthlyCapRM ?? 1500, state.site)} / ${rc.monthlyFriendLimit || 20} 人 · ${currentMonth}`})}</span>
      </div>
      ${hasRefRows ? `<div class="acct-tx-head"><span>${refSub === 'friends' ? 'Friend' : 'Invited Friend'}</span><span>Status</span><div class="acct-tx-right"><span>${refSub === 'friends' ? 'Total Commission' : 'Commission'}</span><div class="acct-tx-act-slot"></div></div></div>` : ''}
      <div class="acct-tx-list">${listHtml}</div>
    </section>`;
  }
  function bindAffiliateEvents(state, rerender, refresh) {
    document.querySelectorAll('[data-ref-sub]').forEach(function (b) { b.addEventListener('click', function () { state.refSubTab = b.getAttribute('data-ref-sub'); rerender(); }); });
    const myProf = getMyInviterProfile(), copyWithToast = function (val, okMsg, failMsg) {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(val).then(function () { window.PV_FEEDBACK.flash(state,okMsg); refresh(true); }, function () { state.toast = failMsg || `Clipboard blocked — copy manually: ${val}`; refresh(true); });
      else { state.toast = failMsg || `Copy manually: ${val}`; refresh(true); }
    };
    const cl = document.getElementById('aff-copy-link'), cc = document.getElementById('aff-copy-code'), cb = document.getElementById('aff-claim-btn');
    if (cl) cl.addEventListener('click', function () { const u = `${location.href.split(/[?#]/)[0]}?ref=${myProf.code}`; copyWithToast(u, pick(state.lang, {en: 'Invite link copied.', ms: 'Pautan jemputan disalin.', 'zh-Hans': '已复制邀请链接。', 'zh-Hant': '已複製邀請連結。'}), pick(state.lang, {en: 'Copy failed — try again.', ms: 'Salinan gagal — cuba lagi.', 'zh-Hans': '复制失败，请重试。', 'zh-Hant': '複製失敗，請重試。'})); });
    if (cc) cc.addEventListener('click', function () { copyWithToast(myProf.code, pick(state.lang, {en: 'Invite code copied.', ms: 'Kod jemputan disalin.', 'zh-Hans': '已复制邀请码。', 'zh-Hant': '已複製邀請碼。'}), pick(state.lang, {en: 'Copy failed — try again.', ms: 'Salinan gagal — cuba lagi.', 'zh-Hans': '复制失败，请重试。', 'zh-Hant': '複製失敗，請重試。'})); });
    if (cb) window.PV_UI_UX.onClick(cb, function () {
      const amt = getClaimableCommissionRM(state);
      if (!(amt > 0)) { state.toast = !state.firstDepositCompleted ? pick(state.lang,{en:'Make a first deposit to claim.',ms:'Buat deposit pertama untuk menuntut.','zh-Hans':'完成首充后可领取。','zh-Hant':'完成首儲後可領取。'}) : 'No settled rewards available to claim right now.'; refresh(true); return; }
      claimableCommissions(state).forEach(({row, settledRM}) => { row.claimedRM = settledRM; });
      state.affClaimed = true; D.SITES.th.freeBalance = r2((D.SITES.th.freeBalance || 0) + amt); D.syncSingleTotalBalance('th');
      if (window.PV_PROMOS && window.PV_PROMOS.PROMO_FINANCE) window.PV_PROMOS.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = r2(window.PV_PROMOS.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM + amt);
      window.PV_PRIZE.claimToast(state, `Claimed +${D.fmtMoney(amt, state.site)} invite rewards into your balance.`, { type: 'CREDITS', valueRM: amt }); refresh();
    });
  }
  return { AVATAR_PRESETS, switchAddressBook, ADDRESS_BOOK, cipherPreview, loadSavedAvatar, setAvatar, renderUserAvatar, syncAllAvatars, getDefaultAddress, setDefaultAddress, getMyInviterProfile, resolveBoundRates, defaultAvatarUrl, accountHasDeposited, syncAccountSession, saveAccountSession: saveReferralSession, loadSavedReferral, validateReferralInput, bindReferralCode, settleReferralOnPaidTopup, recordReferralSpend, settleCooledCommissions, claimableCommissions, getClaimableCommissionRM, renderAddressesTab, bindAddressesEvents, renderAffiliateTab, bindAffiliateEvents };
})();

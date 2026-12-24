// V10.9 V1 PROMOS ENGINE (D-037 · A + 2A + 3A + 4A · Round-3 Hardened: Atomic Escrow · Per-Week Isolation · Dual-Rail Gate · Reserve Conservation · Rolling 7d Parity · Persistence)
window.PV_PROMOS = (function () {
  'use strict';
  const D = window.PV_DATA;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  function weeklyMessage(key, params) { return {key: key, params: params || {}}; }
  let clockDateStr = new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const closedAttempts = new Set(), issuedVoucherApprovals = new Set();
  function parseIsoDate(s) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); const ms = m ? Date.parse(s + 'T00:00:00Z') : NaN; return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === s ? ms : NaN; }
  function getClockDate() { return clockDateStr; }
  function getWeekStartFor(iso) { const ms = parseIsoDate(iso); return isNaN(ms) ? '2026-12-07' : new Date(ms - ((new Date(ms).getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10); }
  function getDayNoFor(iso) { const ms = parseIsoDate(iso); return isNaN(ms) ? 3 : ((new Date(ms).getUTCDay() + 6) % 7) + 1; }
  function isNotExpired(expIso) { const e = parseIsoDate(expIso), n = parseIsoDate(clockDateStr); return !isNaN(e) && !isNaN(n) && e >= n; }
  function addDays(iso, days) {
    const date = new Date(parseIsoDate(iso) + days * 86400000), year = date.getUTCFullYear();
    return year >= 0 && year <= 9999 ? date.toISOString().slice(0, 10) : '';
  }
  function maxBoxFeeRM(){return window.LP_RULES?.maxBox()??null;}
  function shipReserveFor(maxDiscRM) { return maxDiscRM > 0 ? r2(maxDiscRM) : r2(maxBoxFeeRM()); }
  const wallets = window.PV_PROMO_WALLETS;
  // The offline fixture is relative to Bangkok on open. Never roll a published
  // period forward after the operator disables it or the clock changes.
  const params=new URLSearchParams(location.search);
  const emptyReview=params.get('sample')==='awaiting'||params.get('empty')==='1';
  const localCampaign=!emptyReview && params.get('campaignDemo')==='local';
  const monday=getWeekStartFor(clockDateStr), sunday=addDays(monday,6);
  const GLOBAL_BONUS_PERIODS = [
    { id: 'GBP-TH-'+monday, title: 'Limited-Time +5% Top-Up Bonus', zhTitle: '限时全站充值 +5%', bonusPermille: 50, minTopupRM: 100, maxTopupRM: 500, bonusCapRM: 25, maxUsesPerUser: 1, startsAt: monday, endsAt: sunday, endsIn: monday+' – '+sunday, escrowCapRM: 60000, escrowUsedRM: 19200, escrowReservedRM: 0, active: localCampaign }
  ];
  const escrow = wallets.topupEscrow(GLOBAL_BONUS_PERIODS, closedAttempts, r2);
  const WEEKLY_LOGIN = {
    enabled: !emptyReview, weekStart: monday, tz: 'Asia/Bangkok (ICT)', endsIn: 'Mon–Sun ICT',
    minTopupRM: 250, userWeeklyNetTopupRM: 150, todayDayNo: getDayNoFor(clockDateStr), maxBudgetRM: 45000, usedBudgetRM: 12480,
    days: [
      { dayNo: 1, dow: 'Mon', zhDow: '周一', type: 'CREDITS', valueRM: 1.00, label: '฿1.00', subLabel: 'Credits', zhLabel: '฿1.00 赠金', claimed: false },
      { dayNo: 2, dow: 'Tue', zhDow: '周二', type: 'TOPUP_BONUS', validDays: 30, bonusPermille: 50, minTopupRM: 50, maxTopupRM: 60, label: '5%', subLabel: 'Top-Up Bonus', zhLabel: '5% 充值加赠', claimed: false },
      { dayNo: 3, dow: 'Wed', zhDow: '周三', type: 'CREDITS', valueRM: 1.50, label: '฿1.50', subLabel: 'Credits', zhLabel: '฿1.50 赠金', claimed: false },
      { dayNo: 4, dow: 'Thu', zhDow: '周四', type: 'CREDITS', valueRM: 1.00, label: '฿1.00', subLabel: 'Credits', zhLabel: '฿1.00 赠金', claimed: false },
      { dayNo: 5, dow: 'Fri', zhDow: '周五', type: 'TOPUP_BONUS', validDays: 30, bonusPermille: 50, minTopupRM: 50, maxTopupRM: 60, label: '5%', subLabel: 'Top-Up Bonus', zhLabel: '5% 充值加赠', claimed: false },
      { dayNo: 6, dow: 'Sat', zhDow: '周六', type: 'CREDITS', valueRM: 1.00, label: '฿1.00', subLabel: 'Credits', zhLabel: '฿1.00 赠金', claimed: false },
      { dayNo: 7, isGrandPrize: true, dow: 'Sun', zhDow: '周日', type: 'SHIPPING_VOUCHER', validDays: 30, maxDiscountRM: 14, label: '฿14', subLabel: 'Shipping Voucher', zhLabel: '฿14 运费抵扣券', claimed: false }
    ]
  };

  function dayMaxCapRM(d) {
    if (!d) return 0;
    if (d.type === 'CREDITS') return r2(d.valueRM || 0);
    if (d.type === 'TOPUP_BONUS') return r2(Math.min(d.bonusCapRM ?? Infinity, d.maxTopupRM * d.bonusPermille / 1000));
    return d.type === 'SHIPPING_VOUCHER' ? shipReserveFor(d.maxDiscountRM || 0) : 0;
  }
  const week = wallets.weeklyWindow(WEEKLY_LOGIN, {getCurrentWeekStart: () => getWeekStartFor(clockDateStr), getDayNo: getDayNoFor, addDays, dayMaxCapRM});
  function syncWeekWindow() { week.sync(getWeekStartFor(clockDateStr), getDayNoFor(clockDateStr)); }
  function setClockDate(isoDate) { if (!isNaN(parseIsoDate(isoDate))) { clockDateStr = isoDate; currentPeriod(); syncWeekWindow(); releaseExpiredVouchers(); window.dispatchEvent(new Event('promo-clock-change')); } return clockDateStr; }
  function releaseExpiredVouchers() {
    wallets.all().forEach(function (v) {
      if (v.status !== 'AVAILABLE') return;
      const stored = v.source === 'FIRST_TOPUP' && wallets.saved(v.owner);
      if (stored && stored.status !== 'AVAILABLE') v.status = stored.status;
      else if (!isNotExpired(v.expiresAt)) {
        v.status = 'EXPIRED';
        if (stored) wallets.updateFirst(v.owner, current => current?.status === 'AVAILABLE' && {...current, status: 'EXPIRED'});
      } else return;
      releaseReserve(v);
    });
  }
  function releaseReserve(v) {
    const shipping = v.type === 'SHIPPING_BASE_WAIVER', row = PROMO_FINANCE.rows[shipping ? 1 : 0];
    const reserved = v.reservedRM ?? (shipping ? shipReserveFor(v.maxDiscountRM) : v.maxDiscountRM);
    row.escrowReservedRM = Math.max(0, r2(row.escrowReservedRM - reserved));
    if (shipping) row.committedRM = Math.max(0, r2(row.committedRM - reserved));
  }
  function revalueShippingVouchers() {
    releaseExpiredVouchers();
    const newMax=maxBoxFeeRM();if(!(newMax>0))return;
    wallets.all().forEach(function (v) {
      if (v.type !== 'SHIPPING_BASE_WAIVER' || v.status !== 'AVAILABLE' || v.maxDiscountRM > 0) return;
      const diff = r2(newMax - r2(v.reservedRM || 0)); if (diff === 0) return;
      v.reservedRM = newMax; PROMO_FINANCE.rows[1].escrowReservedRM = Math.max(0, r2(PROMO_FINANCE.rows[1].escrowReservedRM + diff)); PROMO_FINANCE.rows[1].committedRM = Math.max(0, r2(PROMO_FINANCE.rows[1].committedRM + diff));
    });
  }
  function recordFreeCashoutEconCost(freePayoutRM) {
    const amt = r2(freePayoutRM); if (!(amt > 0)) return;
    PROMO_FINANCE.rows[0].actualEconCostRM = r2(PROMO_FINANCE.rows[0].actualEconCostRM + amt);
    PROMO_FINANCE.rolling7dEconCosts.push({ date: clockDateStr, rm: amt });
  }

  // The former MY redeem codes are not entitlements on this site.
  const REDEEM_CODES = localCampaign ? [
    {id:'RDM-TH-01',site:'TH',code:'LUCKTH',mask:'LU****',rewardRM:10,maxUses:100,usedCount:0,
      claimants:new Map(),minPaidTopupRequired:false,expiresAt:sunday,status:'ACTIVE'}
  ] : [];
  const ADMIN_GIFTS = [
    { id: 'GFT-901', uid: 'USR-7F3A91', amountRM: 15.00, reason: '发货包装延迟关怀补偿', ref: 'CASE-20261208-19', dualSign: '管理员-A (YK#7C91) + 财务-B (YK#9A2E)', at: '2026-12-08 16:40' }
  ];
  const PROMO_FINANCE = {
    redeemEscrowCapRM: 15000.00,
    redeemEscrowUsedRM: 2865.00,
    rolling7dDeposits: [
      { date: '2026-12-04', rm: 42100 }, { date: '2026-12-05', rm: 48600 }, { date: '2026-12-06', rm: 44300 },
      { date: '2026-12-07', rm: 49200 }, { date: '2026-12-08', rm: 53800 }, { date: '2026-12-09', rm: 48400 }
    ],
    rolling7dEconCosts: [
      { date: '2026-12-04', rm: 1380 }, { date: '2026-12-05', rm: 1620 }, { date: '2026-12-06', rm: 1490 },
      { date: '2026-12-07', rm: 1580 }, { date: '2026-12-08', rm: 1690 }, { date: '2026-12-09', rm: 1460 }
    ],
    unredeemedFreeLiabilityDeltaRM: 1240.00,
    alertPromoRatePct: 3.5,
    alertWeeklyMaxSubsidyPct: 10.0,
    rows: [
      { category: '充值加码与邀新首充赠金（已履约归因）', sourceTag: '全站加码 / 好友首充', committedRM: 5820.00, escrowReservedRM: 1150.00, actualEconCostRM: 3940.00 },
      { category: '15 格运费抵扣券盒费减收（核销时单次计入）', sourceTag: '首充 / 每周签到', committedRM: 2880.00, escrowReservedRM: 540.00, actualEconCostRM: 1620.00 },
      { category: '每周签到直接赠金（仅 CREDITS，发券不双算）', sourceTag: '每周充值签到', committedRM: 2150.00, escrowReservedRM: 420.00, actualEconCostRM: 1480.00 },
      { category: '单轨兑换码与 2/2 客诉直发（已履约归因）', sourceTag: '运营兑换码 / 直发', committedRM: 1490.00, escrowReservedRM: 0.00, actualEconCostRM: 1060.00 },
      { category: 'C2C 好友邀新 3% 返佣结算', sourceTag: 'C2C 独立托管池', committedRM: 4120.00, escrowReservedRM: 680.00, actualEconCostRM: 1120.00 }
    ]
  };

  // The demo clock samples noon ICT on the selected day. Date-only windows include the full last day.
  function hoursLeft(period) {
    return (parseIsoDate(period.endsAt) - parseIsoDate(clockDateStr)) / 3600000
      + (period.endsHourICT ?? 24) - 12;
  }
  function isPeriodOpen(p) {
    if (!p || !p.active) return false;
    const nowMs = parseIsoDate(clockDateStr);
    if (p.startsAt && parseIsoDate(p.startsAt) > nowMs) return false;
    if (p.endsAt && !(hoursLeft(p) > 0)) return false;
    return true;
  }
  function isDateRangeOpen(start, end) { return Number.isFinite(parseIsoDate(start)) && Number.isFinite(parseIsoDate(end)) && start <= clockDateStr && clockDateStr <= end; }
  function periodStatus(gp) {
    if (hoursLeft(gp) <= 0) return 'ENDED';
    if (!gp.active) return 'PAUSED';
    return gp.startsAt > clockDateStr ? 'SCHEDULED' : 'ACTIVE';
  }
  function periodOverlaps(candidate, original) {
    return candidate.active && hoursLeft(candidate) > 0 && GLOBAL_BONUS_PERIODS.some(p => p !== original && p.active
      && hoursLeft(p) > 0 && candidate.startsAt <= p.endsAt && p.startsAt <= candidate.endsAt);
  }
  function currentPeriod() {
    const remembered = GLOBAL_BONUS_PERIODS.find(p => p.id === window.PV_PROMOS.lastCmsPeriodId && isPeriodOpen({...p, active:true}));
    if (!remembered) window.PV_PROMOS.lastCmsPeriodId = null;
    const active = GLOBAL_BONUS_PERIODS.find(isPeriodOpen);
    if (active || remembered) return active || remembered;
    const paused = GLOBAL_BONUS_PERIODS.filter(p => !p.active && isPeriodOpen({...p,active:true}));
    return paused.length === 1 ? paused[0] : null;
  }
  function campaignOpen(module) { return !!module && isPeriodOpen({...module, active: module.plugged}); }
  function weeklyOpen() {
    return WEEKLY_LOGIN.configured !== false && WEEKLY_LOGIN.enabled && campaignOpen(D.CAMPAIGN_MODULES.find(m => m.id === 'CMP-WEEKLY-LOGIN'));
  }
  const getAvailableShippingVouchers = () => availableVouchers('SHIPPING_BASE_WAIVER');
  function availableVouchers(type) {
    releaseExpiredVouchers();
    const uid=D.REFERRAL_CONFIG.activeUid;
    return wallets.active().filter(v=>v.site==='TH'&&v.uid===uid&&v.owner===wallets.owner()&&v.type===type&&
      v.status==='AVAILABLE'&&isNotExpired(v.expiresAt)&&(type!=='SHIPPING_BASE_WAIVER'||LP_CAPACITY.voucherLimit(v)>0));
  }
  const getAvailableTopupVouchers = () => availableVouchers('TOPUP_BONUS');
  const bonusFor = (gp, amount) => r2(Math.min(gp.bonusCapRM, Math.floor(Math.min(amount, gp.maxTopupRM) * gp.bonusPermille / 10) / 100));
  const usesLeft = gp => wallets.periodUses(gp) + escrow.pendingUses('GLOBAL_PERIOD', gp.id) < gp.maxUsesPerUser;
  function eligiblePeriod(gp) { return isPeriodOpen(gp) && usesLeft(gp) && campaignOpen(D.CAMPAIGN_MODULES.find(m => m.id === 'CMP-GLOBAL-TOPUP')); }
  function periodBonus(gp, amount = gp.minTopupRM) {
    if (!eligiblePeriod(gp) || amount < gp.minTopupRM) return 0;
    const bonus = bonusFor(gp, amount);
    return bonus <= escrow.remaining(gp) ? bonus : 0;
  } function getActiveGlobalPeriod(guest = false) {
    return GLOBAL_BONUS_PERIODS.find(gp => (guest ? isPeriodOpen(gp) : eligiblePeriod(gp)) && bonusFor(gp, gp.maxTopupRM) >= .01
      && escrow.remaining(gp) >= Math.max(.01, bonusFor(gp, gp.minTopupRM))) || null;
  }
  function pickBestTopupBonus(expectedRM, state, opts) {
    const amt = r2(expectedRM), rc = D.REFERRAL_CONFIG, o = opts || {}, cands = [];
    for (const gp of GLOBAL_BONUS_PERIODS) {
      const val = periodBonus(gp, amt);
      if (val) cands.push({ source: 'GLOBAL_PERIOD', prio: 1, refId: gp.id, revision:gp.revision||0, label: gp.title, bonusRM: val,
        owner: wallets.owner(), depositRM: amt, permille: gp.bonusPermille, minRM: gp.minTopupRM,
        maxRM: gp.maxTopupRM, capRM: gp.bonusCapRM, exp: gp.endsAt || '9999-12-31' });
    }
    const bound = window.PV_GROWTH && window.PV_GROWTH.resolveBoundRates ? window.PV_GROWTH.resolveBoundRates() : {}, refMin = bound.minQualifyingTopupRM ?? rc.minQualifyingTopupRM;
    const refMinOk = o.rail === 'USDT' ? D.SITES.th.firstTopupUsdt>0&&r2(o.usdtAmt)>=D.SITES.th.firstTopupUsdt : refMin>0&&amt>=refMin;
    if (state && !state.firstDepositCompleted && rc.boundCode && !rc.firstTopupBonusUsed && refMinOk&&LP_RULES.canInvite()&&LP_RULES.plugged('CMP-C2C-REFERRAL')) {
      const pct=Number(bound.inviteeBonusPct??rc.inviteeBonusPct),cap=Number(bound.inviteeBonusCapRM??rc.inviteeBonusCapRM);
      const val = pct > 0 ? r2(Math.min(cap, Math.floor(amt * (pct / 100) * 100) / 100)) : 0;
      if (val > 0 && val <= escrow.remaining(rc) && !escrow.pendingUses('REFERRAL_FIRST', rc.boundCode)) {
        cands.push({ source: 'REFERRAL_FIRST', owner: wallets.owner(), depositRM: amt, prio: 2, refId: rc.boundCode, label: 'Friend Invite +' + pct + '% First Top-Up', bonusRM: val, permille: pct * 10, minRM: refMin, maxRM: cap * 20, capRM: cap, exp: '9999-12-31' });
      }
    }
    getAvailableTopupVouchers().forEach(function (uv) {
      if (amt >= uv.minTopupRM && uv.maxTopupRM > 0 && uv.maxDiscountRM>0 && uv.reservedRM>=uv.maxDiscountRM) {
        const val = r2(Math.min(uv.maxDiscountRM, Math.floor((Math.min(amt, uv.maxTopupRM) * uv.bonusPermille) / 1000 * 100) / 100));
        if (val > 0) cands.push({ source: 'USER_VOUCHER', owner:wallets.owner(), prio: 3, refId: uv.id, label: uv.title, bonusRM: val, permille: uv.bonusPermille, minRM: uv.minTopupRM, maxRM: uv.maxTopupRM, capRM: uv.maxDiscountRM, exp: uv.expiresAt || '9999-12-31' });
      }
    });
    cands.sort(function (a, b) { return b.bonusRM !== a.bonusRM ? b.bonusRM - a.bonusRM : (a.prio !== b.prio ? a.prio - b.prio : String(a.exp).localeCompare(String(b.exp))); });
    return cands[0] || null;
  }
  function settleTopupBonus(win, state, attemptId) {
    if (!win || !Number.isFinite(win.bonusRM) || win.bonusRM <= 0) return { ok: false, err: 'NO_BONUS' };
    const key = String(attemptId ?? '');
    if (key && closedAttempts.has(key)) return { ok: false, err: 'DUPLICATE_ATTEMPT' };
    const held = escrow.matches(win, key);
    if (escrow.has(key) && !held) return {ok:false, err:'QUOTE_MISMATCH'};
    if (win.source === 'GLOBAL_PERIOD') {
      const gp = GLOBAL_BONUS_PERIODS.find(function (p) { return p.id === win.refId; });
      if (!gp || win.owner !== wallets.owner() || r2(gp.escrowUsedRM + win.bonusRM) > gp.escrowCapRM
        || (!held && (!usesLeft(gp) || win.bonusRM > escrow.remaining(gp)))) return { ok: false, err: 'PERIOD_UNAVAILABLE' };
      escrow.releaseTopupBonusReservation(key);
      wallets.forAccount().periodUses.set(gp.id, wallets.periodUses(gp) + 1);
      gp.escrowUsedRM = r2(gp.escrowUsedRM + win.bonusRM);
    } else if (win.source === 'USER_VOUCHER') {
      const uv = wallets.active().find(v=>v.id===win.refId&&v.owner===wallets.owner()&&v.site==='TH'&&v.type==='TOPUP_BONUS'&&
        (held?v.status==='LOCKED_INFLIGHT'&&v.lockedBy===key:v.status==='AVAILABLE'&&isNotExpired(v.expiresAt)));
      if (!uv) return { ok: false, err: 'VOUCHER_UNAVAILABLE' };
      if(held)escrow.releaseTopupBonusReservation(key);
      uv.status = 'CONSUMED';
      const rel = uv.reservedRM != null ? uv.reservedRM : (uv.maxDiscountRM || win.bonusRM);
      PROMO_FINANCE.rows[0].escrowReservedRM = Math.max(0, r2(PROMO_FINANCE.rows[0].escrowReservedRM - rel));
    } else if (win.source === 'REFERRAL_FIRST') {
      return escrow.settleReferralQuote(win, state, key);
    }
    if (key) closedAttempts.add(key);
    const s = D.SITES[state.site];
    s.freeBalance = r2((s.freeBalance || 0) + win.bonusRM);
    D.syncSingleTotalBalance(state.site);
    PROMO_FINANCE.rows[0].committedRM = r2(PROMO_FINANCE.rows[0].committedRM + win.bonusRM);
    PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = r2(PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM + win.bonusRM);
    return { ok: true, bonusRM: win.bonusRM };
  }
  function recordQualifiedTopupForWeekly(paidRM) {
    syncWeekWindow();
    const amt = r2(paidRM), wasQual = WEEKLY_LOGIN.userWeeklyNetTopupRM >= WEEKLY_LOGIN.minTopupRM;
    WEEKLY_LOGIN.userWeeklyNetTopupRM = r2(WEEKLY_LOGIN.userWeeklyNetTopupRM + amt);
    week.save();
    PROMO_FINANCE.rolling7dDeposits.push({ date: clockDateStr, rm: amt });
    return { nowQualified: weeklyOpen() && WEEKLY_LOGIN.userWeeklyNetTopupRM >= WEEKLY_LOGIN.minTopupRM, justUnlocked: weeklyOpen() && !wasQual && WEEKLY_LOGIN.userWeeklyNetTopupRM >= WEEKLY_LOGIN.minTopupRM };
  }
  function isWeeklyQualified() { syncWeekWindow(); return weeklyOpen() && WEEKLY_LOGIN.userWeeklyNetTopupRM >= WEEKLY_LOGIN.minTopupRM; }
  function availablePrize(d) {
    if(!d||!['CREDITS','TOPUP_BONUS','SHIPPING_VOUCHER'].includes(d.type))return false;
    if(d.type==='TOPUP_BONUS'&&!LP_RULES.topupReady())return false;
    if(d.type==='SHIPPING_VOUCHER'&&(!(maxBoxFeeRM()>0)||(!(d.maxDiscountRM>0)&&d.oneBox!==true)))return false;
    return dayMaxCapRM(d)>0;
  }
  function prizeUnavailable(d,wl){
    if(!d||!availablePrize(d))return 'terms';
    if(r2(wl.usedBudgetRM+dayMaxCapRM(d))>wl.maxBudgetRM)return 'budget';
    return '';
  }
  function hasWeeklyReward() {
    const wl=WEEKLY_LOGIN;
    return weeklyOpen() && wl.days.some(d => d.dayNo >= wl.todayDayNo && !d.claimed && !prizeUnavailable(d,wl));
  }
  function bonusLimit(gp) {
    const max = bonusFor(gp,gp.maxTopupRM), remaining = escrow.remaining(gp);
    return {limited:remaining<max,cap:Math.max(0,Math.min(max,remaining))};
  }
  function isTodayClaimable() {
    syncWeekWindow();
    const d=WEEKLY_LOGIN.days.find(day=>day.dayNo===WEEKLY_LOGIN.todayDayNo);
    return !prizeUnavailable(d,WEEKLY_LOGIN)&&!d.claimed&&isWeeklyQualified();
  }
  function isTodayClaimed() { syncWeekWindow(); const d = WEEKLY_LOGIN.days.find(function (x) { return x.dayNo === WEEKLY_LOGIN.todayDayNo; }); return !!(d && d.claimed); }
  function claimWeeklyToday(state, expected) {
    if(!state.isAuthenticated||state.site!=='th'||state.accountFrozen||!state.userUid||state.userUid!==D.REFERRAL_CONFIG.activeUid)
      return {ok:false,msg:weeklyMessage('weeklyRewardUnavailable')};
    syncWeekWindow();
    const d = WEEKLY_LOGIN.days.find(day => day.dayNo === WEEKLY_LOGIN.todayDayNo);
    const newDate = expected?.weekStart !== WEEKLY_LOGIN.weekStart || expected?.dayNo !== WEEKLY_LOGIN.todayDayNo;
    if (newDate || !d || expected.rewardType !== d.type || Number(expected.revision) !== WEEKLY_LOGIN.revision
      || expected.rewardDigest !== week.api.rewardDigest(WEEKLY_LOGIN,d))
      return {ok:false, code:newDate ? 'DAY_CHANGED' : 'REWARD_CHANGED', msg:weeklyMessage('weeklyDayChanged')};
    if (!weeklyOpen()) return {ok: false, msg: weeklyMessage('weeklyPaused')};
    if (!isWeeklyQualified()) return {ok: false, msg: weeklyMessage('weeklyTopupRemaining', {
      amount: r2(WEEKLY_LOGIN.minTopupRM - WEEKLY_LOGIN.userWeeklyNetTopupRM).toFixed(2)
    })};
    if (!d || d.claimed) return {ok: false, msg: weeklyMessage('weeklyAlreadyClaimed')};
    if(!availablePrize(d))return {ok:false,msg:weeklyMessage('weeklyRewardUnavailable')};
    const capCost = dayMaxCapRM(d);
    if (r2(WEEKLY_LOGIN.usedBudgetRM + capCost) > WEEKLY_LOGIN.maxBudgetRM) return {ok: false, msg: weeklyMessage('weeklyBudgetExhausted')};
    const payouts = week.ledger[WEEKLY_LOGIN.weekStart].payouts;
    payouts.push({id: 'WL-' + WEEKLY_LOGIN.weekStart + '-' + (payouts.length + 1), uid: state.userUid || D.REFERRAL_CONFIG.activeUid || 'USR-7F3A91',
      dayNo:d.dayNo, dow:d.dow, rewardLabel:d.zhLabel, costRM:capCost, at:clockDateStr + ' 12:00', reward:Object.freeze({...d}),
      revision:WEEKLY_LOGIN.revision, rewardDigest:expected.rewardDigest, balanceBucket:d.type !== 'CREDITS' ? null : state.firstDepositCompleted ? 'free' : 'free_locked'});
    d.claimed = true;
    WEEKLY_LOGIN.usedBudgetRM = r2(WEEKLY_LOGIN.usedBudgetRM + capCost);
    week.save();
    const s = D.SITES[state.site];
    if (d.type === 'CREDITS') {
      if (state.firstDepositCompleted) s.freeBalance = r2((s.freeBalance || 0) + d.valueRM);
      else s.freeLockedBalance = r2((s.freeLockedBalance || 0) + d.valueRM);
      D.syncSingleTotalBalance(state.site);
      PROMO_FINANCE.rows[2].committedRM = r2(PROMO_FINANCE.rows[2].committedRM + d.valueRM);
      PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = r2(PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM + d.valueRM);
    } else if (d.type === 'TOPUP_BONUS') {
      wallets.issue({ id: 'VCH-TOP-' + payouts.at(-1).id, code: 'TOP-WL-D' + d.dayNo, sourceRef:payouts.at(-1).id, type: 'TOPUP_BONUS', title: '+' + (d.bonusPermille / 10) + '% Top-Up Bonus', maxDiscountRM: capCost, reservedRM: capCost, minTopupRM: d.minTopupRM, maxTopupRM: d.maxTopupRM, bonusPermille: d.bonusPermille, source: 'WEEKLY_LOGIN', expiresAt: addDays(clockDateStr, d.validDays), status: 'AVAILABLE' }, wallets.owner(), clockDateStr);
      PROMO_FINANCE.rows[0].escrowReservedRM = r2(PROMO_FINANCE.rows[0].escrowReservedRM + capCost);
    } else if (d.type === 'SHIPPING_VOUCHER') {
      wallets.issue({ id: 'VCH-SHP-' + payouts.at(-1).id, code: 'SHP-WL-D' + d.dayNo, type: 'SHIPPING_BASE_WAIVER', dayNo: d.dayNo, sourceRef:payouts.at(-1).id, title: d.maxDiscountRM ? '฿' + d.maxDiscountRM + ' Off Base Shipping' : 'One Free Base Box', oneBox:d.oneBox===true, maxDiscountRM: d.maxDiscountRM || 0, reservedRM: capCost, minTopupRM: 0, maxTopupRM: 0, bonusPermille: 0, source: 'WEEKLY_LOGIN', expiresAt: addDays(clockDateStr, d.validDays), status: 'AVAILABLE' }, wallets.owner(), clockDateStr);
      PROMO_FINANCE.rows[1].committedRM = r2(PROMO_FINANCE.rows[1].committedRM + capCost);
      PROMO_FINANCE.rows[1].escrowReservedRM = r2(PROMO_FINANCE.rows[1].escrowReservedRM + capCost);
    }
    return { ok: true, day: d, msg: 'Day ' + d.dayNo + ' (' + d.dow + ') claimed: ' + d.label + '!' };
  }
  function redeemCodeError(rec, state) {
    if(rec.site!=='TH'||state.site!=='th'||!state.isAuthenticated||state.accountFrozen||state.killMaint||
      !state.userUid||state.userUid!==D.REFERRAL_CONFIG.activeUid||!Number.isFinite(rec.rewardRM)||rec.rewardRM<=0)
      return {reason:'CLOSED'};
    if (rec.status === 'DISABLED') return { reason: 'CLOSED', msg: 'This redeem code is disabled.' };
    if (rec.status !== 'ACTIVE' || rec.usedCount >= rec.maxUses || !isNotExpired(rec.expiresAt)) return { reason: 'CLOSED', msg: 'Code exhausted or expired.' };
    if (state.isAuthenticated !== false && rec.claimants?.has(wallets.owner())) return { reason: 'USED', msg: 'You have already redeemed ' + rec.mask + '.' };
    if(state.isAuthenticated!==false&&rec.minPaidTopupRequired&&!state.firstDepositCompleted)
      return {reason:'FIRST',msg:window.PV_I18N.pick(state.lang,{en:'A qualifying first top-up is required.',th:'ต้องเติมเงินครั้งแรกตามเงื่อนไขก่อน','zh-Hans':'完成符合条件的首充后才可兑换。','zh-Hant':'完成符合條件的首儲後才可兌換。'})};
    if (r2(PROMO_FINANCE.redeemEscrowUsedRM + rec.rewardRM) > PROMO_FINANCE.redeemEscrowCapRM) return { reason: 'CLOSED', msg: 'Redeem escrow pool exhausted.' };
    return null;
  }
  function hasRedeemableCode(state) { return REDEEM_CODES.some(rec => !redeemCodeError(rec, state)); }

  function redeemPromoCode(rawCode, state) {
    const code = String(rawCode || '').trim().toUpperCase();
    const rec = REDEEM_CODES.find(function (c) { return c.code === code; });
    if (!rec) return { ok: false, msg: 'Invalid redeem code. Check and try again.' };
    const error = redeemCodeError(rec, state);
    if (error) return { ok: false, ...error };
    rec.usedCount += 1;
    (rec.claimants ||= new Map()).set(wallets.owner(), state.userUid || D.REFERRAL_CONFIG.activeUid || 'USR-7F3A91');
    PROMO_FINANCE.redeemEscrowUsedRM = r2(PROMO_FINANCE.redeemEscrowUsedRM + rec.rewardRM);
    const s = D.SITES[state.site];
    if (state.firstDepositCompleted) s.freeBalance = r2((s.freeBalance || 0) + rec.rewardRM);
    else s.freeLockedBalance = r2((s.freeLockedBalance || 0) + rec.rewardRM);
    D.syncSingleTotalBalance(state.site);
    PROMO_FINANCE.rows[3].committedRM = r2(PROMO_FINANCE.rows[3].committedRM + rec.rewardRM);
    PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = r2(PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM + rec.rewardRM);
    // A masked bonus receipt is visible in history. No paid currency, credit to principal or weekly progress.
    const receiptId='RDM-'+clockDateStr.replaceAll('-','')+'-'+(D.DEPOSITS.length+1);
    D.DEPOSITS.unshift({id:receiptId,snapshotSite:'th',uid:state.userUid,rail:'CODE',date:clockDateStr,
      credit_currency:'THB',credit_minor:Math.round(rec.rewardRM*100),method:'Redeem Code ('+rec.mask+')',
      status:state.firstDepositCompleted?'REDEEMED':'LOCKED BONUS'});
    return { ok: true, mask: rec.mask, rewardRM: rec.rewardRM, locked: !state.firstDepositCompleted, msg: 'Redeemed ' + rec.mask + ': +' + D.fmtMoney(rec.rewardRM, state.site) + (state.firstDepositCompleted ? ' (1x playable bonus)' : ` (locked until an eligible first top-up)`) };
  }
  // This is the existing simulated cashier's reward receipt. Nothing in this flow calls a gateway.
  const receipts=new WeakMap();
  function quoteRewards(state,channel,paid,credit) {
    const site=D.SITES.th,uid=D.REFERRAL_CONFIG.activeUid;
    if(!state.isAuthenticated||state.site!=='th'||state.userUid!==uid||emptyReview)return null;
    syncWeekWindow();
    const offer=pickBestTopupBonus(credit,state,{rail:channel.rail,usdtAmt:channel.rail==='USDT'?paid:0});
    const threshold=channel.rail==='USDT'?site.firstTopupUsdt:site.firstTopup;
    const first=localCampaign&&site.firstRewardApproved===true&&!state.firstDepositCompleted&&threshold>0&&paid>=threshold;
    const mod=D.CAMPAIGN_MODULES.find(m=>m.id==='CMP-FIRST-TOPUP');
    const shipping=first&&campaignOpen(mod)&&LP_RULES.firstReady()&&!wallets.saved() ? maxBoxFeeRM():0;
    const current=WEEKLY_LOGIN.configured?WEEKLY_LOGIN.weekStart:null;
    return {owner:wallets.owner(),uid,credit,offer,first,shipping,current,revision:mod?.revision,
      gate:first?threshold:null,day:clockDateStr,version:offer?D.CAMPAIGN_MODULES.find(m=>m.id==='CMP-GLOBAL-TOPUP')?.revision:null};
  }
  function reserveRewards(row,q) {
    if(!q)return true;
    if(q.uid!==row.uid||q.owner!==wallets.owner()||receipts.has(row))return false;
    const first=D.CAMPAIGN_MODULES.find(m=>m.id==='CMP-FIRST-TOPUP');
    if(q.shipping&&!(first.escrowRM>=q.shipping))return false;
    if(!escrow.reserveTopupBonus(q.offer,row.id))return false;
    if(q.shipping)first.escrowRM=r2(first.escrowRM-q.shipping);
    receipts.set(row,q);
    return true;
  }
  function cancelRewards(row){
    const q=receipts.get(row);
    if(!q)return;
    escrow.releaseTopupBonusReservation(row.id);
    if(q.shipping){
      const mod=D.CAMPAIGN_MODULES.find(m=>m.id==='CMP-FIRST-TOPUP');
      mod.escrowRM=r2(mod.escrowRM+q.shipping);
    }
    receipts.delete(row);
    releaseExpiredVouchers();
  }
  function postRewards(state,row,reverse){
    const q=receipts.get(row);
    if(!q)return !row.bonusMinor;
    if(q.owner!==wallets.owner()||q.uid!==D.REFERRAL_CONFIG.activeUid||q.uid!==row.uid||r2(q.credit)!==row.credit_minor/100)return false;
    syncWeekWindow();
    if(reverse){
      // Keep a principal reversal under review if it would require reclaiming an entitlement.
      if(q.offer||q.first||q.payoutCount!==WEEKLY_LOGIN.payouts.length||q.creditedWeek!==WEEKLY_LOGIN.weekStart)return false;
      if(q.counted)recordQualifiedTopupForWeekly(-q.credit);
      receipts.delete(row);
      return true;
    }
    if(q.first&&(state.firstDepositCompleted||wallets.saved()))return false;
    if(q.offer&&!settleTopupBonus(q.offer,state,row.id).ok)return false;
    if(q.first){
      const site=D.SITES.th;
      site.freeBalance=r2((site.freeBalance||0)+(site.freeLockedBalance||0));
      site.freeLockedBalance=0;
      D.DEPOSITS.filter(d=>d.uid===q.uid&&d.snapshotSite==='th'&&d.rail==='CODE'&&d.status==='LOCKED BONUS')
        .forEach(d=>{d.status='REDEEMED';d.unlockedBy=row.id;});
      state.firstDepositCompleted=true;
      state.firstVoucherEligible=!!q.shipping;
      wallets.forAccount(q.owner).paidFirst={uid:q.uid,order:row.id,shipping:!!q.shipping};
      if(q.shipping){
        const v=firstVoucher({sourceRef:row.id});
        v.reservedRM=Math.max(q.shipping,v.reservedRM);
        const issued=wallets.updatePreviewFirst(q.owner,prev=>!prev&&v);
        if(issued){attachFirstVoucher(issued);row.shippingRewardId=issued.id;}
      }
    }
    q.creditedWeek=WEEKLY_LOGIN.weekStart;
    q.payoutCount=WEEKLY_LOGIN.payouts.length;
    q.counted=WEEKLY_LOGIN.configured;
    if(q.counted)recordQualifiedTopupForWeekly(q.credit);
    return true;
  }
  function attachFirstVoucher(v) {
    if (wallets.forAccount(v.owner).vouchers.some(row => row.source === 'FIRST_TOPUP')) return;
    wallets.issue(v, v.owner, v.earnedAt);
    const finance = PROMO_FINANCE.rows[1];
    finance.committedRM = r2(finance.committedRM + v.reservedRM);
    finance.escrowReservedRM = r2(finance.escrowReservedRM + v.reservedRM);
    releaseExpiredVouchers();
  }
  function firstVoucher(saved = {}) {
    const expiresAt = saved.expiresAt || addDays(clockDateStr, 30);
    return { id: 'VCH-SHP-FIRST-' + D.REFERRAL_CONFIG.activeUid, code: 'SHP-TH-FIRST', site:'TH', uid:D.REFERRAL_CONFIG.activeUid, oneBox:true,
      type: 'SHIPPING_BASE_WAIVER', title: 'First-Deposit Free 15-Slot Box', maxDiscountRM: 0,
      minTopupRM: 0, maxTopupRM: 0, bonusPermille: 0, source: 'FIRST_TOPUP', status: 'AVAILABLE',
      ...saved, owner: wallets.owner(), reservedRM: shipReserveFor(0), expiresAt,
      earnedAt: saved.earnedAt || (saved.expiresAt ? addDays(expiresAt, -30) : clockDateStr) };
  }
  function hydrateFirstDepositVoucher(state) {
    syncWeekWindow();
    // A review-tab receipt belongs only to the same stable user and wallet, even after signing out.
    const first=localCampaign&&wallets.forAccount().paidFirst;
    if(first&&state?.userUid===first.uid&&D.REFERRAL_CONFIG.activeUid===first.uid){
      state.firstDepositCompleted=true;
      state.firstVoucherEligible=first.shipping;
    }
    if (!state?.firstDepositCompleted) return;
    const acct = wallets.owner(), hydrateFrom = saved => {
      if (wallets.owner() !== acct) return;
      if(saved&&(saved.site!=='TH'||saved.owner!==acct||saved.uid!==D.REFERRAL_CONFIG.activeUid||saved.source!=='FIRST_TOPUP'))return;
      if (saved?.status === 'AVAILABLE') {
        const v = firstVoucher(saved);
        if (saved.expiresAt) attachFirstVoucher(v);
        else return wallets.updateFirst(v.owner, cur => cur?.status === 'AVAILABLE' && {...v, ...cur, expiresAt: cur.expiresAt || v.expiresAt, earnedAt: cur.earnedAt || v.earnedAt}).then(x => { if (x) attachFirstVoucher(x); });
      }
    };
    return wallets.saved(acct) ? hydrateFrom(wallets.saved(acct)) : wallets.readSavedAsync(acct).then(hydrateFrom);
  }
  async function grantFirstDepositShippingVoucher() {
    if (!LP_RULES.firstReady()||!campaignOpen(D.CAMPAIGN_MODULES.find(m => m.id === 'CMP-FIRST-TOPUP'))) return null;
    if(!(maxBoxFeeRM()>0))return null;
    const v = firstVoucher();
    const issued = await wallets.updateFirst(v.owner, current => !current && v);
    if (issued) attachFirstVoucher(issued);
    else {
      const current = wallets.saved(v.owner);
      if (current?.status === 'AVAILABLE') attachFirstVoucher({...v, ...current});
    }
    return issued;
  }
  const idScopeError = () => ({ok:false, msg:'请切回泰国站后操作'});
  function issueAdminVoucher(data) {
    const key = data?.approval?.requestId;
    if (!window.PV_ADMIN_PROMOS?.checkGrant(data) || issuedVoucherApprovals.has(key)) return {ok:false, msg:'请由另一位管理员复核有效工单'};
    const owner = wallets.emailForUid(data.uid), expiresAt = data.expiresAt;
    const result = wallets.grantAdminVoucher(data, owner, clockDateStr, expiresAt, shipReserveFor);
    if (!result.ok) return result; issuedVoucherApprovals.add(key); const {voucher} = result;
    const {reservedRM} = voucher, shipping = voucher.type === 'SHIPPING_BASE_WAIVER';
    const row = PROMO_FINANCE.rows[shipping ? 1 : 0];
    row.escrowReservedRM = r2(row.escrowReservedRM + reservedRM);
    if (shipping) row.committedRM = r2(row.committedRM + reservedRM);
    return result;
  }
  async function revokeVoucher(idOrVoucher, site) {
    if (site === 'ID') return idScopeError();
    const v = wallets.all().find(row => row === idOrVoucher || row.id === idOrVoucher);
    releaseExpiredVouchers();
    if (!v || v.status !== 'AVAILABLE') return {ok: false, msg: '仅可作废可用券'};
    if (v.source === 'FIRST_TOPUP' && !await wallets.updateFirst(v.owner, cur => cur?.status === 'AVAILABLE' && {...cur, status: 'REVOKED'}))
      return {ok: false, msg: '券状态已变更，请刷新'};
    if (v.status === 'AVAILABLE') releaseReserve(v);
    v.status = 'REVOKED';
    return {ok: true};
  }
  // Synthetic shipment receipts retain both the voucher owner and the applied amount.
  function restoreShipmentVoucher(s,outcome) {
    if(!s || s.country!=='TH' || !s.id || s.voucherReturn || !s.voucherId || s.uid!==D.REFERRAL_CONFIG.activeUid)return null;
    const wallet=wallets.owner();
    const matches=wallets.active().filter(x=>x.owner===wallet&&x.uid===s.uid&&x.site==='TH'&&x.id===s.voucherId);
    if(matches.length!==1)return null;
    const v=matches[0], used=v.usedForShipment;
    if(!used || used.order!==s.id || used.uid!==s.uid || used.owner!==wallet ||
       v.status!=='CONSUMED' || v.type!=='SHIPPING_BASE_WAIVER' || used.face!==s.voucherFaceRM ||
       used.discount!==s.voucherDiscountRM || used.until!==s.voucherUntil || v.expiresAt!==used.until ||
       !Number.isFinite(used.face)||!Number.isFinite(used.discount)||!(used.discount>0)||
       used.oneBox!==(v.oneBox===true)||used.oneBox!==(s.voucherOneBox===true)||v.maxDiscountRM!==used.face||
       (used.oneBox?used.face!==0||!(v.reservedRM>=used.discount):used.discount>used.face))return null;
    const expired=!isNotExpired(used.until);
    if(outcome!==(expired?'reissued':'returned'))return null;
    const key='TH-RETURN-'+s.id+'-'+v.id;
    if(wallets.all().some(x=>x.id===key))return null;
    const reserve=used.oneBox?Math.max(used.discount,v.reservedRM,maxBoxFeeRM()||0):used.face;
    if(!Number.isFinite(reserve)||reserve<used.discount)return null;
    const receipt={id:v.id,oneBox:used.oneBox,originalFace:used.face,status:outcome,days:expired?7:null,
      resultId:expired?key:v.id,expiresAt:expired?addDays(clockDateStr,7):used.until};
    const restore=()=>{
      if(expired)wallets.issue({id:key,code:key,source:'SHIPMENT_RETURN',title:'Shipping voucher',
        uid:s.uid,type:v.type,site:'TH',reservedRM:reserve,maxDiscountRM:used.face,oneBox:used.oneBox,
        status:'AVAILABLE',originalId:v.id,parcelId:s.id,expiresAt:receipt.expiresAt},wallet,clockDateStr);
      else Object.assign(v,{status:'AVAILABLE',reservedRM:reserve});
      delete v.usedForShipment;
      const row=PROMO_FINANCE.rows[1];
      row.escrowReservedRM=r2(row.escrowReservedRM+reserve);
      row.committedRM=r2(row.committedRM+reserve-used.discount);
      row.actualEconCostRM=r2(row.actualEconCostRM-used.discount);
      PROMO_FINANCE.rolling7dEconCosts.push({date:clockDateStr,rm:-used.discount});
    };
    if(v.source==='FIRST_TOPUP'&&!expired&&localCampaign){
      const saved=wallets.updatePreviewFirst(wallet,cur=>cur?.status==='CONSUMED'&&cur.usedForShipment?.order===s.id&&
        cur.id===v.id&&cur.uid===s.uid&&{...cur,status:'AVAILABLE',reservedRM:reserve,usedForShipment:null});
      if(!saved)return null;
      restore();
    }else if(v.source==='FIRST_TOPUP'&&!expired){
      // A first-deposit voucher also has a durable receipt. Never expose a second live copy.
      receipt.status='pending';
      wallets.updateFirst(wallet,cur=>cur?.status==='CONSUMED'&&cur.usedForShipment?.order===s.id&&cur.id===v.id
        && {...cur,status:'AVAILABLE',usedForShipment:null}).then(ok=>{
          if(!ok||v.usedForShipment!==used)return;
          restore();receipt.status='returned';
        });
    }else restore();
    return receipt;
  }
  async function consumeShippingVoucher(voucherId, discountRM, quoteCurrent = () => true, order, apply=()=>{}) {
    releaseExpiredVouchers();
    const v=getAvailableShippingVouchers().find(x=>x.id===voucherId);
    if (!v || !order || !Number.isFinite(discountRM) || !(discountRM>0) ||
        Math.round(discountRM*100)>LP_CAPACITY.voucherLimit(v) || !quoteCurrent())return null;
    const usedForShipment = Object.freeze({order,owner:v.owner,uid:v.uid,discount:discountRM,until:v.expiresAt,
      oneBox:v.oneBox===true,face:v.maxDiscountRM});
    if (v.source === 'FIRST_TOPUP'&&localCampaign) {
      if(!wallets.updatePreviewFirst(v.owner,current=>current?.id===v.id&&current.uid===v.uid&&current.status==='AVAILABLE'&&
        current.expiresAt===v.expiresAt&&{...v,usedForShipment,status:'CONSUMED'}))return null;
    } else if (v.source === 'FIRST_TOPUP') {
      const consumed = await wallets.updateFirst(v.owner, current =>
        quoteCurrent() && v.status === 'AVAILABLE' && current?.status === 'AVAILABLE' && wallets.owner() === v.owner && isNotExpired(current.expiresAt || v.expiresAt)
          && {...v, ...current, usedForShipment, status: 'CONSUMED'});
      if (!consumed) { releaseExpiredVouchers(); return null; }
    }
    apply();
    v.usedForShipment=usedForShipment;
    v.status = 'CONSUMED';
    const dRM = r2(discountRM || 0), resRM = v.reservedRM != null ? r2(v.reservedRM) : shipReserveFor(v.maxDiscountRM || 0);
    if (dRM > 0) { PROMO_FINANCE.rows[1].actualEconCostRM = r2(PROMO_FINANCE.rows[1].actualEconCostRM + dRM); PROMO_FINANCE.rolling7dEconCosts.push({ date: clockDateStr, rm: dRM }); }
    PROMO_FINANCE.rows[1].escrowReservedRM = Math.max(0, r2(PROMO_FINANCE.rows[1].escrowReservedRM - resRM));
    PROMO_FINANCE.rows[1].committedRM = Math.max(0, r2(PROMO_FINANCE.rows[1].committedRM + (dRM - resRM)));
    return v;
  }
  function sumWindow7d(entries) {
    const nowMs = parseIsoDate(clockDateStr), minMs = nowMs - 6 * 86400000;
    return r2((entries || []).reduce(function (sum, e) { const ms = parseIsoDate(e.date); return (!isNaN(ms) && ms >= minMs && ms <= nowMs) ? sum + (Number(e.rm) || 0) : sum; }, 0));
  }
  function getRolling7dDepositsRM() { return sumWindow7d(PROMO_FINANCE.rolling7dDeposits); }
  function getRolling7dEconCostRM() { return sumWindow7d(PROMO_FINANCE.rolling7dEconCosts); }
  function getPromoFinanceSummary() {
    releaseExpiredVouchers();
    const committed = r2(PROMO_FINANCE.rows.reduce(function (s, x) { return s + x.committedRM; }, 0));
    const reserved = r2(PROMO_FINANCE.rows.reduce(function (s, x) { return s + x.escrowReservedRM; }, 0));
    const actualCost = r2(PROMO_FINANCE.rows.reduce(function (s, x) { return s + x.actualEconCostRM; }, 0));
    const dep7d = getRolling7dDepositsRM(), cost7d = getRolling7dEconCostRM();
    const ratePct = dep7d > 0 ? r2((cost7d / dep7d) * 100) : (cost7d > 0 ? null : 0);
    const rateAlert = (dep7d <= 0 && cost7d > 0) || (ratePct != null && ratePct > PROMO_FINANCE.alertPromoRatePct);
    return {committed, reserved, actualCost, dep7d, cost7d, ratePct, rateAlert, ...week.api.getWeekSubsidySummary(WEEKLY_LOGIN)};
  }
  return {
    get USER_VOUCHERS() { return wallets.active(); }, GLOBAL_BONUS_PERIODS, WEEKLY_LOGIN, WEEKLY_LEDGER: week.ledger, ...week.api, weeklyOpen, prizeUnavailable, hasWeeklyReward, bonusLimit, periodStatus, periodOverlaps, lastCmsPeriodId:null, editableCurrentPeriod:currentPeriod, addDays, shipReserveFor, revokeVoucher, currentPeriod, campaignOpen, periodBonus, REDEEM_CODES, ADMIN_GIFTS, PROMO_FINANCE,
    getClockDate, setClockDate, hoursLeft, isPeriodOpen, isDateRangeOpen, dayMaxCapRM, syncWeekWindow, releaseExpiredVouchers, revalueShippingVouchers, recordFreeCashoutEconCost,
    quoteRewards, reserveRewards, postRewards, cancelRewards,
    hydrateFirstDepositVoucher, issueAdminVoucher, getAvailableShippingVouchers, getAvailableTopupVouchers, getActiveGlobalPeriod,
    reserveTopupBonus: escrow.reserveTopupBonus, releaseTopupBonusReservation: escrow.releaseTopupBonusReservation, pickBestTopupBonus, settleTopupBonus, recordQualifiedTopupForWeekly, isWeeklyQualified, isTodayClaimable, isTodayClaimed, claimWeeklyToday,
    hasRedeemableCode, redeemPromoCode, grantFirstDepositShippingVoucher, consumeShippingVoucher, restoreShipmentVoucher,
    getRolling7dDepositsRM, getRolling7dEconCostRM, getPromoFinanceSummary, renderShippingVoucherPicker: wallets.renderShippingVoucherPicker, renderMyVouchersCard: wallets.renderMyVouchersCard, openWeeklyCheckinModal: (...args) => window.PV_REWARDS.openWeeklyCheckinModal(...args)
  };
})();

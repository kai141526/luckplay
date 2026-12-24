window.PV_WEEKLY_LEDGER = function weeklyWindow(login, {forAccount, owner, seed, getCurrentWeekStart, getDayNo, addDays, dayMaxCapRM}) {
  const ledger = Object.create(null);
  // Only legacy templates without a term get the original 30-day period.
  const legacyTerm = 30;
  const normalizeTerm = (day, previous) => {
    const next = {...day};
    if (next.type === 'CREDITS') delete next.validDays;
    else if (next.validDays == null) next.validDays = previous?.validDays ?? legacyTerm;
    return next;
  };
  const validTerm = (d, start) => d.type === 'CREDITS' || (Number.isSafeInteger(d.validDays) && d.validDays > 0
    && !!addDays(start, d.dayNo - 1 + d.validDays));
  function rewardDigest(wl,d) {
    // Client snapshot for detecting stale displays in this demo.
    return encodeURIComponent(JSON.stringify([wl.weekStart, wl.revision, wl.minTopupRM, wl.enabled, d.dayNo, d.type,
      d.isGrandPrize === true, d.valueRM, d.bonusPermille, d.minTopupRM, d.maxTopupRM, d.bonusCapRM,
      d.maxDiscountRM, d.validDays, d.assetId, dayMaxCapRM(d), window.PV_DATA.REFERRAL_CONFIG.activeUid]));
  }
  const defaultDays = login.days.map(day => ({...normalizeTerm(day), isGrandPrize:false, claimed:false}));
  const addWeeks = (start, n) => addDays(start, n * 7);
  const getNextWeekStart = () => addWeeks(getCurrentWeekStart(), 1);
  const empty = weekStart => ({weekStart, configured: false, enabled: false, minTopupRM: 250,
    maxBudgetRM: 45000, usedBudgetRM: 0, revision: 0, days: [], payouts: []});
  const getWeekRecord = start => ledger[start] || empty(start);
  const fail = (msg, status = 409) => ({ok: false, status, msg});
  const monday = start => /^\d{4}-\d{2}-\d{2}$/.test(start) && addDays(start, 0) === start && getDayNo(start) === 1;
  function seedWeek(start, maxBudgetRM, usedBudgetRM) {
    const days = defaultDays.map((day,i) => ({...day,isGrandPrize:start===login.weekStart && login.days[i].isGrandPrize===true}));
    const payouts = days.slice(0,start===login.weekStart?Math.min(2,login.todayDayNo-1):2).map((d, i) => ({
      id: 'WL-' + start + '-' + (i + 1), uid: ['USR-8B21C4','USR-4C81D2'][i], dayNo: d.dayNo,
      dow: d.dow, rewardLabel: d.zhLabel, costRM: dayMaxCapRM(d), at: addDays(start, i) + [' 09:14',' 17:32'][i]
    }));
    ledger[start] = {...empty(start), configured: true, enabled: true, revision: 1, maxBudgetRM, usedBudgetRM, days, payouts};
  }
  // Seed only at page creation. Advancing a week must read the actual admin schedule.
  seedWeek(addWeeks(login.weekStart,-1),40000,31240);
  if(login.enabled)seedWeek(login.weekStart,45000,12480);
  forAccount(seed).weeks.set(login.weekStart, {netTopupRM: login.userWeeklyNetTopupRM, claimedDays: []});
  let currentOwner;
  function sync(start, today) {
    login.todayDayNo = today;
    const rec = getWeekRecord(start);
    if (login.weekStart === start && currentOwner === owner() && login.revision === rec.revision) return;
    currentOwner = owner();
    const progress = forAccount().weeks.get(start);
    Object.assign(login, rec, {userWeeklyNetTopupRM: progress?.netTopupRM || 0,
      days: rec.days.map(day => ({...day, claimed: !!progress?.claimedDays.includes(day.dayNo)}))});
  }
  function save() {
    if (ledger[login.weekStart]) ledger[login.weekStart].usedBudgetRM = login.usedBudgetRM;
    forAccount(currentOwner).weeks.set(login.weekStart, {netTopupRM: login.userWeeklyNetTopupRM,
      claimedDays: login.days.filter(day => day.claimed).map(day => day.dayNo)});
  }
  function weekDayClaimed(start, dayNo) {
    if (dayNo === undefined) return weekDayClaimed(getCurrentWeekStart(), start);
    return getWeekRecord(start).payouts.some(row => row.dayNo === dayNo);
  }
  function listWeekStarts() {
    const start = getCurrentWeekStart();
    return [...new Set([addWeeks(start, -1), start, getNextWeekStart(), ...Object.keys(ledger)])].sort();
  }
  function schedule(to, source) {
    if (!monday(to) || to <= getCurrentWeekStart()) return fail('仅可为未来周一创建排期');
    if (getWeekRecord(to).configured) return fail('该周已有排期，请查看原配置。');
    const rows = source.configured && Array.isArray(source.days) ? source.days.slice().sort((a,b)=>a?.dayNo-b?.dayNo) : [];
    if (rows.length !== 7 || Array.from(rows).some((d,i)=>d?.dayNo!==i+1)) return fail('来源周须包含 7 个不同的日期');
    const days = rows.map(day=>({...normalizeTerm(day),isGrandPrize:day.isGrandPrize===true,claimed:false}));
    if (!days.every(d => validTerm(d, to))) return fail('请检查券的有效天数', 422);
    ledger[to] = {...empty(to), configured:true, enabled:true, revision:getWeekRecord(to).revision+1,
      minTopupRM:source.minTopupRM, maxBudgetRM:source.maxBudgetRM, days};
    return {ok: true};
  }
  function saveWeekMeta(start, patch) {
    const rec = getWeekRecord(start), meta = {...rec, ...patch};
    if (start < getCurrentWeekStart()) return fail('已结束历史周不可修改');
    if (!rec.configured) return fail('请先配置该周七日模板');
    if (!Number.isFinite(meta.minTopupRM) || meta.minTopupRM < 0 || !Number.isFinite(meta.maxBudgetRM)
      || meta.maxBudgetRM < Math.max(1000, rec.usedBudgetRM) || typeof meta.enabled !== 'boolean')
      return fail('门槛须为非负金额，预算须至少 ฿1,000 并覆盖已用金额', 422);
    Object.assign(rec, {minTopupRM: meta.minTopupRM, maxBudgetRM: meta.maxBudgetRM, enabled: meta.enabled});
    return publish(rec);
  }
  function publish(rec) {
    rec.revision++; if (rec.weekStart === getCurrentWeekStart()) sync(rec.weekStart, login.todayDayNo);
    return {ok: true};
  }
  function updateWeekDay(start, dayNo, updater) {
    const rec = getWeekRecord(start), current = getCurrentWeekStart();
    if (start < current) return fail('已结束历史周不可修改');
    if (start === current && dayNo < login.todayDayNo) return fail('已过去或已有用户领取的自然日已锁定');
    const oldIndex = rec.days.findIndex(d => d.dayNo === dayNo), old = rec.days[oldIndex];
    if (!old) return fail('请先配置该周七日模板');
    if (old.claimed === true || weekDayClaimed(start, dayNo)) return fail('已有用户领取的自然日已锁定');
    const draft = {...old}, result = updater(draft);
    const day = normalizeTerm(result && typeof result === 'object' ? result : draft, old);
    if (!validTerm({...day, dayNo}, start)) return fail('请检查券的有效天数', 422);
    const positive = value => Number.isFinite(value) && value > 0;
    const valid = day.type === 'CREDITS' ? positive(day.valueRM)
      : day.type === 'SHIPPING_VOUCHER' ? Number.isFinite(day.maxDiscountRM) && day.maxDiscountRM >= 0
      : day.type === 'TOPUP_BONUS' && Number.isInteger(day.bonusPermille) && day.bonusPermille > 0 && day.bonusPermille <= 1000
        && Number.isFinite(day.minTopupRM) && day.minTopupRM >= 0 && positive(day.maxTopupRM) && day.maxTopupRM >= day.minTopupRM
        && (day.bonusCapRM == null || positive(day.bonusCapRM));
    if (!valid || (day.isGrandPrize!==undefined && typeof day.isGrandPrize!=='boolean')) return fail('请检查奖励类型、金额与封顶', 422);
    rec.days[oldIndex] = {...day, isGrandPrize:day.isGrandPrize ?? (old.isGrandPrize === true), dayNo, dow: old.dow, zhDow: old.zhDow, claimed: false};
    return publish(rec);
  }
  function getWeekSubsidySummary(rec) {
    const weekMaxValue = Math.round(rec.days.reduce((sum, day) => sum + dayMaxCapRM(day), 0) * 100) / 100;
    const pct = rec.minTopupRM ? weekMaxValue / rec.minTopupRM * 100 : null;
    return {weekMaxValue, weekSubsidyPct: pct, weekAlert: pct !== null && Math.round(weekMaxValue * 100) * 10 > Math.round(rec.minTopupRM * 100)};
  }
  sync(login.weekStart, login.todayDayNo);
  return {ledger, sync, save, api: {rewardDigest, getCurrentWeekStart, getNextWeekStart, addWeeks, getWeekRecord, listWeekStarts,
    copyWeekConfig: (from, to) => schedule(to, getWeekRecord(from)), weekDayClaimed, saveWeekMeta, updateWeekDay,
    setupDefaultWeek: to => schedule(to, {...empty(to), configured: true, days: defaultDays.map(({dayNo,dow,zhDow})=>({dayNo,dow,zhDow,type:'CREDITS',valueRM:1,label:'฿1.00',subLabel:'Credits',zhLabel:'฿1.00 赠金',isGrandPrize:false}))}), getWeekSubsidySummary}};
};

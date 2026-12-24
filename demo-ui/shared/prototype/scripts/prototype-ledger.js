window.PV_LEDGER = (function () {
  const D = window.PV_DATA, wallets = () => window.PV_PROMO_WALLETS, basket = () => wallets().forAccount().cashoutBasket;
  const round2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  const nowStr = function () { return new Date(Date.now()+7*3600000).toISOString().slice(0, 16).replace('T', ' '); };
  const getActiveUser = function () { return D.USER_PROFILES.find(function (u) { return u.uid === D.USER_WATERMARK.uid; }); };
  function resolveSelection(input) {
    const result = wallets().resolveVaultSelection(input); return result.err === 'DUPLICATE_ITEM' ? { err: 'DUPLICATE_VAULT_ITEM_ID' } : result;
  }
  function buybackRatePct() { const n=Number(D.SITE_RULES&&D.SITE_RULES.buybackPct); return Number.isFinite(n)&&n>0&&n<=100?Math.round(n*100)/100:93; }
  const minor=value=>Math.round((Number(value)||0)*100), buybackCreditRM=(value,pct)=>round2(Math.round(minor(value)*pct)/10000);
  function buybackItemSnapshot(item) { return {id:String(item.id),owner:String(item.owner||wallets().owner()),title:String(item.title||''),valueMinor:minor(item.valRM),originBucket:String(item.originBucket||'paid'),isFreeLocked:!!item.isFreeLocked,historyId:String(item.historyId||''),packId:String(item.packId||''),orderId:String(item.orderId||''),status:String(item.status||''),tab:String(item.tab||'cards'),sellbackEligible:item.sellbackEligible!==false}; }
  function quoteCommunityBuyback(itemsOrIds,state) { const selection=resolveSelection(itemsOrIds); if(selection.err)return {ok:false,err:selection.err}; const ratePct=buybackRatePct(),items=selection.items,itemQuotes=items.map(item=>Object.assign(buybackItemSnapshot(item),{creditRM:buybackCreditRM(item.valRM,ratePct),ref:item})); return {ok:true,count:items.length,ratePct,creditRM:round2(itemQuotes.reduce((sum,item)=>sum+item.creditRM,0)),itemQuotes,itemRefs:items.slice(),owner:String(wallets().owner()),uid:String((state&&state.userUid)||(D.USER_WATERMARK&&D.USER_WATERMARK.uid)||'')}; }
  function isBuybackQuoteFresh(quote,state) { if(!quote||!quote.ok||quote.ratePct!==buybackRatePct())return false; const uid=String((state&&state.userUid)||(D.USER_WATERMARK&&D.USER_WATERMARK.uid)||''); if(quote.uid!==uid||quote.owner!==String(wallets().owner()))return false; const selection=resolveSelection((quote.itemQuotes||[]).map(item=>item.id)); if(selection.err||selection.items.length!==(quote.itemQuotes||[]).length)return false; return selection.items.every((item,index)=>{const expected=quote.itemQuotes[index],ref=quote.itemRefs&&quote.itemRefs[index],snap=Object.assign({},expected);delete snap.creditRM;delete snap.ref;return item===ref&&JSON.stringify(buybackItemSnapshot(item))===JSON.stringify(snap)&&buybackCreditRM(item.valRM,quote.ratePct)===expected.creditRM;}); }
  function getBasketItems() {
    const ids = basket(), items = [], seen = new Set();
    ids.forEach(function (id) {
      const item = wallets().ownedVaultItem(id);
      if (item?.tab === 'cards' && !seen.has(item.id)) { seen.add(item.id); items.push(item); }
    });
    ids.splice(0, ids.length, ...items.map(it => it.id)); return items;
  }
  function addToBasket(id) {
    const it = wallets().ownedVaultItem(id), ids = basket();
    if (it?.tab !== 'cards') return {ok:false, err:'NOT_FOUND'};
    if (it.isFreeLocked || it.originBucket === 'free_locked') return {ok:false, err:'FREE_LOCKED_BLOCKED'};
    if (!ids.includes(id)) ids.push(id);
    it.status = 'BASKETED';
    return {ok:true, count:ids.length};
  }
  function removeFromBasket(id) {
    const ids = basket(), i = ids.indexOf(id), it = wallets().ownedVaultItem(id);
    if (i >= 0) ids.splice(i, 1);
    if (it?.status === 'BASKETED') it.status = 'IN_VAULT';
    return {ok:true, count:ids.length};
  }
  function clearBasket() { basket().slice().forEach(removeFromBasket); }
  function deductForDraw(opts) {
    const pack = opts.pack, qty = Math.min(5, Math.max(1, parseInt(opts.qty, 10) || 1)), state = opts.state || {};
    if(state.site!=='th')return {ok:false,err:'SITE_UNAVAILABLE'};
    if (state.killMaint) return { ok: false, err: 'MAINTENANCE' };
    if (state.killNewDraws) return { ok: false, err: 'DRAWS_PAUSED' };
    if (state.accountFrozen || (getActiveUser() && getActiveUser().frozen)) return { ok: false, err: 'ACCOUNT_FROZEN' };
    if(!window.PV_PACKS.sufficientCover())return {ok:false,err:'COVER_LOW'};
    if (!pack || !window.PV_PACKS.onSale(pack)) return { ok: false, err: 'PACK_UNPUBLISHED' };
    const quote = window.PV_PACK_PROMO.quoteOpen(pack, qty, opts);
    if (!quote.ok) return quote;
    const unit = quote.unit, s = D.SITES.th, need = round2(unit * qty);
    let pBal = round2(s.paidBalance || 0), fBal = round2(s.freeBalance || 0), lBal = round2(s.freeLockedBalance || 0);
    const unlocked = round2(pBal + fBal), packBuckets = [];
    let paidUsed = 0, freeUsed = 0, lockedUsed = 0;
    if (unlocked >= need - 1e-6) {
      for (let i = 0; i < qty; i++) {
        const useP = round2(Math.min(pBal, unit));
        const useF = round2(Math.max(0, unit - useP));
        pBal = round2(pBal - useP); fBal = round2(fBal - useF);
        paidUsed = round2(paidUsed + useP); freeUsed = round2(freeUsed + useF);
        packBuckets.push(useF > 1e-6 ? 'free' : 'paid');
      }
    } else if (lBal >= need - 1e-6) {
      lBal = round2(lBal - need); lockedUsed = need;
      for (let i = 0; i < qty; i++) packBuckets.push('free_locked');
    } else if (round2(unlocked + lBal) >= need - 1e-6) {
      return { ok: false, err: 'NO_MIX_LOCKED_AND_UNLOCKED', needRM: need };
    } else {
      return { ok: false, err: 'INSUFFICIENT_BALANCE', needRM: need };
    }
    const freshPool0 = round2(s.freshPaidPoolRM ?? s.paidBalance);
    const freshPaidSpentRM = round2(Math.min(paidUsed, Math.max(0, freshPool0)));
    if (quote.isLimited) pack.promo.limitedLeft -= qty;
    s.freshPaidPoolRM = round2(Math.max(0, freshPool0 - freshPaidSpentRM));
    s.paidBalance = pBal; s.freeBalance = fBal; s.freeLockedBalance = lBal;
    D.syncSingleTotalBalance('th');
    D.REVENUE_STATS.paidSpendRM = round2(D.REVENUE_STATS.paidSpendRM + paidUsed);
    D.REVENUE_STATS.freeSpendRM = round2(D.REVENUE_STATS.freeSpendRM + freeUsed + lockedUsed);
    if (freeUsed + lockedUsed > 0 && window.PV_PROMOS && window.PV_PROMOS.PROMO_FINANCE) {
      const pf = window.PV_PROMOS.PROMO_FINANCE;
      pf.unredeemedFreeLiabilityDeltaRM = Math.max(0, round2(pf.unredeemedFreeLiabilityDeltaRM - (freeUsed + lockedUsed)));
    }
    D.REVENUE_STATS.packsRM = round2(D.REVENUE_STATS.packsRM + need);
    const paidCnt = packBuckets.filter(function (b) { return b === 'paid'; }).length;
    D.REVENUE_STATS.paidOpens = (D.REVENUE_STATS.paidOpens || 0) + paidCnt; D.REVENUE_STATS.freeOpens = (D.REVENUE_STATS.freeOpens || 0) + (qty - paidCnt); D.REVENUE_STATS.packsOpens = D.REVENUE_STATS.paidOpens + D.REVENUE_STATS.freeOpens;
    D.USER_WATERMARK.freshPaidSpendRM = round2(D.USER_WATERMARK.freshPaidSpendRM + freshPaidSpentRM); D.USER_WATERMARK.paidDrawCount += paidCnt;
    return { ok: true, unitPriceRM: unit, needRM: need, paidUsed: paidUsed, paidSpentRM: paidUsed, freshPaidSpentRM: freshPaidSpentRM, freeUsed: freeUsed, lockedUsed: lockedUsed, packBuckets: packBuckets, originBucket: packBuckets[0] || 'paid' };
  }
  // Legacy shortcuts cannot create a new deposit. The TH cashier requires a current quote.
  function depositFiat(_amount,_method,state) {return {ok:false,err:state?.site==='th'?'QUOTE_REQUIRED':'SITE_UNAVAILABLE'};}
  function depositUsdt(_amount,_network,state) {return {ok:false,err:state?.site==='th'?'QUOTE_REQUIRED':'SITE_UNAVAILABLE'};}
  // 93% Community Buyback (0 fee, returns to original bucket: paid -> paid, free -> free, free_locked -> free_locked)
  function executeCommunityBuyback(itemsOrIds, state, expectedQuote) {
    if(state?.site!=='th')return {ok:false,err:'SITE_UNAVAILABLE'};
    const selection=resolveSelection(itemsOrIds); if(selection.err)return {ok:false,err:selection.err};
    const quote=expectedQuote&&expectedQuote.quote?expectedQuote.quote:expectedQuote; if(quote&&(state.accountFrozen||(getActiveUser()&&getActiveUser().frozen)))return {ok:false,err:'BUYBACK_NOT_AVAILABLE'};
    if(quote&&!isBuybackQuoteFresh(quote,state))return {ok:false,err:'QUOTE_STALE_REFRESH_REQUIRED',freshQuote:quoteCommunityBuyback(itemsOrIds,state)};
    const items = selection.items;
    const s = D.SITES.th;
    s.freshPaidPoolRM ??= round2(s.paidBalance || 0);
    const ratePct = buybackRatePct();
    let totalCredit = 0, paidCred = 0, freeCred = 0;
    items.forEach(function (it) {
      const cr = buybackCreditRM(it.valRM, ratePct);
      totalCredit = round2(totalCredit + cr);
      if (it.originBucket === 'free_locked' || it.isFreeLocked) { s.freeLockedBalance = round2(s.freeLockedBalance + cr); freeCred = round2(freeCred + cr); }
      else if (it.originBucket === 'free') { s.freeBalance = round2(s.freeBalance + cr); freeCred = round2(freeCred + cr); }
      else { s.paidBalance = round2(s.paidBalance + cr); paidCred = round2(paidCred + cr); }
      removeFromBasket(it.id);
      const idx = D.VAULT_ITEMS.indexOf(it);
      if (idx >= 0) D.VAULT_ITEMS.splice(idx, 1);
      window.PV_ORDER_HISTORY.sell(it,state.userUid || D.USER_WATERMARK.uid,cr,ratePct,state.site);
    });
    D.syncSingleTotalBalance('th');
    D.releaseSupplyOnce(items);
    D.REVENUE_STATS.buybackPaidRM = round2(D.REVENUE_STATS.buybackPaidRM + paidCred);
    D.REVENUE_STATS.buybackFreeRM = round2(D.REVENUE_STATS.buybackFreeRM + freeCred);
    if (freeCred > 0 && window.PV_PROMOS && window.PV_PROMOS.PROMO_FINANCE) {
      const pf = window.PV_PROMOS.PROMO_FINANCE;
      pf.unredeemedFreeLiabilityDeltaRM = round2(pf.unredeemedFreeLiabilityDeltaRM + freeCred);
    }
    return { ok: true, count: items.length, creditRM: totalCredit };
  }
  function getPendingReservations(uid) {
    let fiatRM = 0, usdtRM = 0; D.SELLBACK_ROWS.forEach(function (r) {
      if (r.country!=='TH'||r.uid !== uid || r._settled || r.status === 'COMPLETED' || r.status === 'REJECTED' || r.status === 'CANCELLED_UNEXECUTED') return;
      const legs = r.payoutLegs || [];
      legs.forEach(function (l) {
        if (l.status === 'CANCELLED' || l.status === 'PAID' || l.principalRail==='NONE') return;
        const g = Number(l.grossRM != null ? l.grossRM : (legs.length === 1 && r.grossRM ? r.grossRM : l.amountRM)) || 0;
        if (l.rail === 'USDT') usdtRM = round2(usdtRM + g); else fiatRM = round2(fiatRM + g);
      });
    });
    return { fiatRM: fiatRM, usdtRM: usdtRM };
  }
  // 85% Mall Cashout Planner (Headroom Cap + Pending Reservation + One Fee per Used Rail + Real Bound Destinations + C-06 Gross Routing)
  function planMallCashout(itemsInput, state, opts) {
    if(state?.site!=='th')return {ok:false,err:'SITE_UNAVAILABLE'};
    const o = opts || {};
    const selection = resolveSelection(itemsInput); if (selection.err) return { ok: false, err: selection.err };
    const items = selection.items;
    if (state.killSellback) return { ok: false, err: 'KILL_SWITCH_PAUSED' };
    const activeU = D.USER_PROFILES.find(u=>u.uid===D.USER_WATERMARK.uid);
    if (state.accountFrozen || (activeU && activeU.frozen)) return { ok: false, err: 'ACCOUNT_FROZEN' };
    if (items.some(function (x) { return x.isFreeLocked || x.originBucket === 'free_locked' || x.cashoutEligible === false; })) return { ok: false, err: 'FREE_LOCKED_BLOCKED' };
    const FX = D.FX_CONFIG, W = D.USER_WATERMARK;
    const resv = getPendingReservations(W.uid);
    const quote = window.PV_PAYOUT_ROUTING.quote(items,state,resv,o);
    if (!quote.ok) return quote;
    const {grossRM,payoutLegs:legs} = quote;
    const cover = D.recomputeCover(), hasUsdt = legs.some(function (l) { return l.rail === 'USDT'; }), rules = [];
    const projU24 = round2(W.user24hCashoutRM + grossRM), projD24 = round2(W.dest24hCashoutRM + grossRM);
    const turnRatio = W.freshPaidSpendRM / Math.max(1, W.fiatNetRM + W.usdtNetRM);
    const usedFiat = legs.some(function (l) { return l.rail === 'FIAT'; });
    const usedUsdt = legs.some(function (l) { return l.rail === 'USDT'; });
    const lowCover = cover.globalCoverPct < 110 || (usedFiat && cover.fiatCoverPct < 110) || (usedUsdt && cover.usdtCoverPct < 110);
    const isSybil = !!(activeU && activeU.sybil === 'SYBIL_CONFIRMED');
    const {reviewMinor,doubleMinor}=LP_TH_PAY.payout;
    const level=Math.round(Math.max(grossRM,projU24,projD24)*100);
    const baseRouting=level>doubleMinor?'2/2':level>reviewMinor?'1/1':'AUTO';
    let routing=baseRouting,reason='演示金额在自动处理范围内',holdReason='';
    if (isSybil) {
      routing = 'ON_HOLD';
      holdReason = 'SYBIL_CONFIRMED'; reason = '确认女巫关联 · 挂起，解除后须 2/2 异员双签'; rules.push('RC-ID-01');
      if (turnRatio < 1.0) rules.push('RC-RAIL-05');
    } else if (lowCover || (hasUsdt && FX.usdtPausedByDev)) {
      routing = 'ON_HOLD'; holdReason = FX.usdtPausedByDev && hasUsdt ? 'USDT_DEV_PAUSED' : 'LOW_COVER';
      reason = FX.usdtPausedByDev && hasUsdt ? '外盘偏离 >1.5% 熔断 · USDT 自动挂起' : '本单使用轨道 Cover < 110% · 自动挂起'; rules.push('RC-RAIL-03');
    } else if (turnRatio < 1.0) {
      routing = baseRouting === 'AUTO' ? '1/1' : baseRouting;
      reason = '有效流水低于 1 倍 · 进入人工复核'; rules.push('RC-RAIL-05');
    } else if (baseRouting === '2/2') {
      reason = '达到本次演示的双签门槛 · 2/2 异员双签'; rules.push('RC-PAY-02');
    } else if (baseRouting === '1/1') {
      reason = '达到本次演示的复核门槛 · 1/1 单人复核'; rules.push('RC-PAY-01');
    }
    return { ...quote, inFlightRM:round2(resv.fiatRM+resv.usdtRM),termsVersion:JSON.stringify(LP_TH_PAY.payout),routing, preHoldRouting: isSybil || baseRouting === '2/2' ? '2/2' : '1/1', needDualSign: routing === '2/2', holdReason: holdReason, reason: reason, ruleHits: rules };
  }
  function submitMallCashout(itemsInput, planInput, state, opts) {
    if(state?.site!=='th')return {ok:false,err:'SITE_UNAVAILABLE'};
    if(!LP_TH_PAY.payoutReady(state,planInput))return {ok:false,err:'QUOTE_STALE_REFRESH_REQUIRED'};
    const selection = resolveSelection(itemsInput);
    if (selection.err) return {ok:false, err:selection.err};
    const items = selection.items;
    const plan = planMallCashout(items, state, opts);
    if (!plan.ok) return plan;
    if (!state.isAuthenticated || !planInput || plan.termsVersion!==planInput.termsVersion||!LP_TH_PAY.payoutReady(state,plan)||!window.PV_PAYOUT_ROUTING.matches(planInput,plan)) {
      return { ok: false, err:'QUOTE_STALE_REFRESH_REQUIRED', freshPlan:plan };
    }
    if (plan.needsBank) {
      const bank = window.PV_BANKS.getBanks().find(b => b.id === plan.payoutLegs.find(l => l.rail === 'FIAT').destId);
      if (!bank || !window.PV_BANKS.isValidMyPhone(bank.phone)) return {ok:false,err:'NO_BOUND_DESTINATION'};
    }
    const W = D.USER_WATERMARK, s = D.SITES.th;
    const ordId = 'PBO-' + (88430 + D.SELLBACK_ROWS.length * 7);
    const backup = items.map(function (x) { return Object.assign({}, x); });
    items.forEach(function (it) {
      removeFromBasket(it.id);
      const idx = D.VAULT_ITEMS.indexOf(it);
      if (idx >= 0) D.VAULT_ITEMS.splice(idx, 1);
      window.PV_ORDER_HISTORY.reserve(it,state.userUid || W.uid,ordId);
    });
    const isAuto = plan.routing === 'AUTO', isHold = plan.routing === 'ON_HOLD';
    const legs = plan.payoutLegs.map(function (l) { return Object.assign({}, l, { status: isAuto ? 'PAID' : (isHold ? 'HELD' : 'PENDING') }); });
    const status = isAuto ? 'COMPLETED' : (isHold ? 'ON_HOLD' : 'PENDING_APPROVAL');
    const row = {
      id: ordId, snapshotSite:state.site,country: s.code, uid: state.userUid || W.uid, handle: 'col***_88', createdAt: nowStr(), fxVersion: plan.fxVersion, sellRate: plan.sellRate, fxConfig:{...plan.fxConfig},
      cards: items.map(function (x) { return { ...window.PV_VAULT_INSPECT.publicCard(x), id: x.id, historyId: x.historyId, skuId:x.skuId, title: x.title, valRM: x.valRM }; }),
      grossRM: plan.grossRM, feeRM: plan.feeRM, netRM: plan.netRM, routing: plan.routing, preHoldRouting: plan.preHoldRouting || (minor(plan.grossRM)>LP_TH_PAY.payout.doubleMinor ? '2/2' : '1/1'), needDualSign: plan.routing === '2/2', signer1: '', signer2: '',
      holdReason: plan.holdReason || '', reason: plan.reason, ruleHits:plan.ruleHits,_countedIn24h:true,ruleSnapshot:structuredClone(LP_TH_PAY.payout),
      status: status, badge: isAuto ? 'green' : (isHold ? 'red' : 'orange'), firstDispatchedAt: isAuto ? nowStr() : '', payoutLegs: legs, vaultedBackup: backup
    };
    D.SELLBACK_ROWS.unshift(row);
    W.user24hCashoutRM = round2(W.user24hCashoutRM + plan.grossRM);
    W.dest24hCashoutRM = round2(W.dest24hCashoutRM + plan.grossRM);
    s.dayUsed = W.user24hCashoutRM;
    if (isAuto) settleCashoutFinancials(row);
    const destSummary = legs.map(function (l) { return l.rail + ' ' + (l.network ? l.network + ' · ' : '') + l.destMasked; }).join(' + ');
    D.ORDERS.unshift({
      id: ordId, snapshotSite:state.site,date:window.PV_PROMOS.getClockDate(), uid: state.userUid || W.uid, kind: 'payout', label: 'Mall Cashout (85%) · ' + items.length + ' card(s)', detail: destSummary, amountRM: plan.netRM,
      grossRM:plan.grossRM, feeRM:plan.feeRM, fxVersion:plan.fxVersion, sellRate:plan.sellRate, fxConfig:{...plan.fxConfig},
      status: isAuto ? 'Completed · Instant Transfer' : (isHold ? 'On Hold · Risk Review' : 'Pending ' + plan.routing + ' Review'),
      chip: isAuto ? 'ok' : 'warn', cancelable: !isAuto, payoutLegs: legs, vaultedBackup: backup
    });
    return { ok: true, orderId: ordId, netRM: plan.netRM, status: status, routing: plan.routing, row: row };
  }
  function settleCashoutFinancials(row) {
    let settledAny = false;
    (row.payoutLegs || []).forEach(function (l) {
      if (l.status !== 'PAID' || l._settled) return;
      const wmDec = l.grossRM != null ? l.grossRM : l.amountRM, wm = window.PV_ACCOUNT_SESSION?.watermarkForUid?.(row.uid) || (row.uid === D.USER_WATERMARK.uid ? D.USER_WATERMARK : null);
      if (l.rail === 'USDT') {
        D.REVENUE_STATS.cashoutsUsdtRM = round2(D.REVENUE_STATS.cashoutsUsdtRM + l.amountRM);
        D.TREASURY.usdtReserveRM = round2(Math.max(0, D.TREASURY.usdtReserveRM - l.amountRM));
        D.TREASURY.usdtLiabilityRM = round2(Math.max(0, D.TREASURY.usdtLiabilityRM - l.amountRM));
        if (wm && l.principalRail!=='NONE') wm.usdtNetRM = round2(Math.max(0, wm.usdtNetRM - wmDec));
      } else {
        D.REVENUE_STATS.cashoutsFiatRM = round2(D.REVENUE_STATS.cashoutsFiatRM + l.amountRM);
        D.TREASURY.fiatReserveRM = round2(Math.max(0, D.TREASURY.fiatReserveRM - l.amountRM));
        D.TREASURY.fiatLiabilityRM = round2(Math.max(0, D.TREASURY.fiatLiabilityRM - l.amountRM));
        if (wm && l.principalRail!=='NONE') wm.fiatNetRM = round2(Math.max(0, wm.fiatNetRM - wmDec));
      }
      if (wm) window.PV_PAYOUT_ROUTING.syncPrincipal(wm);
      l._settled = true; settledAny = true;
    });
    row._settled = (row.payoutLegs || []).length > 0 && (row.payoutLegs || []).every(function (l) { return l.status === 'PAID' && l._settled; });
    D.REVENUE_STATS.cashoutsRM = round2(D.REVENUE_STATS.cashoutsFiatRM + D.REVENUE_STATS.cashoutsUsdtRM);
    if (row._settled && !row._supplyReleased) {
      const freeVal = (row.vaultedBackup || []).filter(function (it) { return it && (it.originBucket === 'free' || it.originBucket === 'free_locked'); }).reduce(function (s, it) { return s + round2((Number(it.valRM) || 0) * 0.85); }, 0);
      if (freeVal > 0 && window.PV_PROMOS && window.PV_PROMOS.recordFreeCashoutEconCost) window.PV_PROMOS.recordFreeCashoutEconCost(Math.min(row.netRM || freeVal, freeVal));
      D.releaseSupplyOnce(row.vaultedBackup || []); row._supplyReleased = true;
    }
    D.recomputeCover();
    return settledAny;
  }
  function completeCashoutOrder(r, label) {
    if ((r.payoutLegs || []).some(function (l) { return l.status === 'UNKNOWN' || l.status === 'FAILED' || l.status === 'FAILED_CONFIRMED'; })) return false;
    (r.payoutLegs || []).forEach(function (l) { if (l.status !== 'PAID') l.status = 'PAID'; });
    r.firstDispatchedAt = r.firstDispatchedAt || nowStr();
    r.status = 'COMPLETED'; r.badge = 'green'; settleCashoutFinancials(r);
    const o = D.ORDERS.find(function (x) { return x.id === r.id; });
    if (o) { o.status = 'Completed · ' + label; o.chip = 'ok'; o.cancelable = false; }
    return true;
  }
  function releaseHold(orderId) {
    const r = D.SELLBACK_ROWS.find(function (x) { return x.id === orderId; });
    if (!r) return { ok: false, err: 'NOT_FOUND' };
    if (r.status !== 'ON_HOLD') return { ok: false, err: 'NOT_ON_HOLD' };
    const u = D.USER_PROFILES.find(function (x) { return x.uid === r.uid; });
    if (u && u.frozen) return { ok: false, err: 'USER_FROZEN_UNFREEZE_FIRST' };
    const wasSybil = !!(u && u.sybil === 'SYBIL_CONFIRMED') || r.holdReason === 'SYBIL_CONFIRMED' || (r.ruleHits || []).indexOf('RC-ID-01') >= 0 || (r.ruleHits || []).indexOf('RC-SYB-01') >= 0;
    r.holdReason = ''; r.signer1 = ''; r.signer2 = ''; r.status = 'PENDING_APPROVAL'; r.badge = 'orange';
    const wmH = window.PV_ACCOUNT_SESSION?.watermarkForUid?.(r.uid) || (r.uid === D.USER_WATERMARK.uid ? D.USER_WATERMARK : null), cum24 = wmH ? Math.max(wmH.user24hCashoutRM || 0, wmH.dest24hCashoutRM || 0) : 0;
    const need22 = wasSybil || r.preHoldRouting === '2/2' || r.routing === '2/2' || minor(Math.max(r.grossRM||0,cum24))>(r.ruleSnapshot?.doubleMinor??0);
    r.routing = need22 ? '2/2' : '1/1';
    r.needDualSign = need22;
    (r.payoutLegs || []).forEach(function (l) { if (l.status === 'HELD') l.status = 'PENDING'; });
    const o = D.ORDERS.find(function (x) { return x.id === orderId; });
    if (o) { o.status = 'Pending ' + r.routing + ' Review'; o.chip = 'warn'; }
    return { ok: true, status: 'PENDING_APPROVAL', routing: r.routing, row: r };
  }
  function approveCashout(orderId, stateOrNote, optsIn) {
    const opts = (optsIn && typeof optsIn === 'object') ? optsIn : (stateOrNote && typeof stateOrNote === 'object' && ('signer1' in stateOrNote || 'signer2' in stateOrNote || 'signer' in stateOrNote) ? stateOrNote : {});
    const noteStr = typeof stateOrNote === 'string' ? stateOrNote : '', r = D.SELLBACK_ROWS.find(function (x) { return x.id === orderId; });
    if (!r) return { ok: false, err: 'NOT_FOUND' };
    if (r.status === 'COMPLETED' || r.status === 'REJECTED' || r.status === 'CANCELLED_UNEXECUTED') return { ok: false, err: 'INVALID_STATE' };
    if (r.status === 'ON_HOLD') return { ok:false,err:'MUST_RELEASE_HOLD_FIRST' };
    if(r.country!=='TH'||!['PENDING_APPROVAL','PENDING_2ND_SIGN'].includes(r.status)||!r.payoutLegs?.length||
       r.payoutLegs.some(l=>!['PENDING','HELD'].includes(l.status)))return {ok:false,err:'CHECK_ORIGINAL_ORDER'};
    const u = D.USER_PROFILES.find(function (x) { return x.uid === r.uid; });
    if (u && u.frozen) return { ok: false, err: 'USER_FROZEN_UNFREEZE_FIRST' };
    if (D.FX_CONFIG.usdtPausedByDev && (r.payoutLegs || []).some(function (l) { return l.rail === 'USDT'; })) return { ok: false, err: 'USDT_DEV_PAUSED' };
    const isDual = r.routing === '2/2' || !!r.needDualSign;
    if (isDual) {
      if (r.status === 'PENDING_APPROVAL' && !r.signer1) {
        r.signer1 = String(opts.signer1 || opts.signer || noteStr || '管理员-A · YK#7C91').trim(); r.status = 'PENDING_2ND_SIGN'; r.badge = 'blue';
        const o1 = D.ORDERS.find(function (x) { return x.id === orderId; }); if (o1) { o1.status = 'Pending 2nd YubiKey Sign'; o1.chip = 'warn'; }
        return { ok: true, step: 1, status: 'PENDING_2ND_SIGN', signer1: r.signer1, row: r };
      }
      if (r.status !== 'PENDING_2ND_SIGN' || !r.signer1) return { ok: false, err: 'INVALID_SIGNING_STATE' };
      const s2 = String(opts.signer2 || opts.signer || noteStr || '').trim();
      if (!s2 || s2 === r.signer1) return { ok: false, err: 'DISTINCT_SECOND_SIGNER_REQUIRED', signer1: r.signer1 };
      r.signer2 = s2; r.approvedBy = r.signer1 + ' + ' + s2;
    } else {
      if (r.status !== 'PENDING_APPROVAL') return { ok: false, err: 'INVALID_REVIEW_STATE' };
      r.approvedBy = String(opts.signer1 || opts.signer || noteStr || '管理员-A · 1/1 批准').trim();
    }
    if(!completeCashoutOrder(r,r.approvedBy))return {ok:false,err:'CHECK_ORIGINAL_ORDER'};
    return { ok: true, step: isDual ? 2 : 1, status: 'COMPLETED', row: r };
  }
  function rejectCashout(orderId, reasonOrState, maybeReason) {
    const reason = typeof reasonOrState === 'string' ? reasonOrState : (typeof maybeReason === 'string' ? maybeReason : '风控驳回退卡'), r = D.SELLBACK_ROWS.find(function (x) { return x.id === orderId; });
    if (!r) return { ok: false, err: 'NOT_FOUND' };
    if (r.firstDispatchedAt || (r.payoutLegs || []).some(function (l) { return ['PAID', 'UNKNOWN', 'FAILED', 'FAILED_CONFIRMED'].indexOf(l.status) >= 0; })) return { ok: false, err: 'IRREVERSIBLE_ALREADY_DISPATCHED' };
    if (r.status === 'COMPLETED' || r.status === 'REJECTED' || r.status === 'CANCELLED_UNEXECUTED') return { ok: false, err: 'INVALID_STATE' };
    r.status = 'REJECTED'; r.badge = 'red'; r.rejectReason = reason; (r.payoutLegs || []).forEach(function (l) { l.status = 'CANCELLED'; });
    const wmR = window.PV_ACCOUNT_SESSION?.watermarkForUid?.(r.uid) || (r.uid === D.USER_WATERMARK.uid ? D.USER_WATERMARK : null);
    if (wmR && r._countedIn24h !== false) {
      const dec = round2(r.grossRM || r.netRM || 0); wmR.user24hCashoutRM = Math.max(0, round2(wmR.user24hCashoutRM - dec));
      wmR.dest24hCashoutRM = Math.max(0, round2(wmR.dest24hCashoutRM - dec)); if (wmR === D.USER_WATERMARK) D.SITES.th.dayUsed = wmR.user24hCashoutRM;
    }
    r._countedIn24h=false;
    const o = D.ORDERS.find(function (x) { return x.id === orderId; }), backup = (o && o.vaultedBackup && o.vaultedBackup.length) ? o.vaultedBackup : (r.vaultedBackup || []);
    window.PV_ORDER_HISTORY.restore(r, backup);
    if (o) { o.rejectedByOps = true; o.cancelable = false; o.status = 'Rejected · Cards Restored'; o.chip = ''; }
    return { ok: true, row: r };
  }
  function retryOrRerouteLeg(orderId, legRef, modeOrBool, state, proof) {
    const r = D.SELLBACK_ROWS.find(function (x) { return x.id === orderId; }), legs = (r && r.payoutLegs) || [];
    const l = typeof legRef === 'number' ? legs[legRef] : legs.find(function (x) { return x.legId === legRef; });
    if (!r || !l) return { ok: false, err: 'NOT_FOUND' };
    if (l.status === 'UNKNOWN') return { ok: false, err: 'UNKNOWN_LEG_MUST_RECONCILE_FIRST' };
    if (l.status !== 'FAILED_CONFIRMED') return { ok: false, err: 'LEG_NOT_FAILED_CONFIRMED' };
    const mode=String(modeOrBool||'').toLowerCase(), change=modeOrBool===true||['reroute','reroute_fiat','reroute_usdt','fiat'].includes(mode);
    const requested=proof?.target || (['fiat','reroute_fiat'].includes(mode)?{rail:'FIAT'}:mode==='reroute_usdt'?{rail:'USDT'}:null);
    const recovery = window.PV_PAYOUT_RECOVERY;
    const plan = recovery.propose(r, l, change, state, getPendingReservations(r.uid), requested);
    if (!plan.ok || proof?.preview) return plan;
    return recovery.commit(r, l, plan, proof, nowStr());
  }
  function reconcileUnknownLegs(rowId, state, forcedOutcome) {
    const outcome = forcedOutcome === 'PAID' ? 'PAID' : forcedOutcome === 'FAILED_CONFIRMED' ? 'FAILED_CONFIRMED' : '', targets = rowId ? D.SELLBACK_ROWS.filter(function (x) { return x.id === rowId; }) : D.SELLBACK_ROWS;
    if (rowId && !targets.length) return { ok: false, err: 'NOT_FOUND' };
    if (!rowId && outcome) return 0;
    if (!outcome) return rowId ? { ok: true, resolved: 0, outcome: 'UNKNOWN', row: targets[0] } : 0;
    let fixed = 0;
    targets.forEach(function (r) {
      let touched = false;
      (r.payoutLegs || []).forEach(function (l) { if (l.status === 'UNKNOWN') { l.status = outcome; fixed += 1; touched = true; } });
      if (!touched) return;
      if ((r.payoutLegs || []).every(function (x) { return x.status === 'PAID'; })) completeCashoutOrder(r, 'Reconciled');
      else if ((r.payoutLegs || []).some(function (x) { return x.status === 'FAILED_CONFIRMED'; })) {
        r.status = (r.payoutLegs || []).some(function (x) { return x.status === 'PAID'; }) ? 'PARTIALLY_PAID' : 'DISPATCHING'; r.badge = 'amber';
        const o = D.ORDERS.find(function (x) { return x.id === r.id; }); if (o) { o.status = r.status === 'PARTIALLY_PAID' ? 'Partially Paid · Leg Failed Confirmed' : 'Failed Confirmed · Retryable'; o.chip = 'warn'; }
      }
    });
    return rowId ? { ok: true, resolved: fixed, outcome: outcome, row: targets[0] } : fixed;
  }
  function toggleFreezeUser(uid, state) { const u = D.USER_PROFILES.find(function (x) { return x.uid === uid; }); if (!u) return false; u.frozen = !u.frozen; if (state?.userUid === uid) state.accountFrozen = u.frozen; return u.frozen; }
  return { round2, get CASHOUT_BASKET() { return basket(); }, getBasketItems, addToBasket, removeFromBasket, clearBasket, deductForDraw, depositFiat, depositUsdt,
    buybackRatePct, buybackCreditRM, quoteCommunityBuyback, isBuybackQuoteFresh, executeCommunityBuyback,
    planMallCashout, submitMallCashout, releaseHold, approveCashout, rejectCashout, retryOrRerouteLeg, reconcileUnknownLegs, toggleFreezeUser };
})();

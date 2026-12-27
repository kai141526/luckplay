// V10.8 PACK STAGE (V10.7 Cinema Stage + Fanned 1x-5x Foil Stack + 1e8 Odds Bar + Zero-Modal Direct Paid Open -> Binance 5-Step Theater + 6-Col Architectural Vitrine)
window.PV_PACKS = (function () {
  const D = window.PV_DATA, I = window.PV_I18N, M = window.PV_MODALS, L = window.PV_LEDGER, SL = window.PV_SLAB, LR = window.PV_LIVE_RAIL;

  function renderRailCardHtml(d, state, opts) { return LR.renderRailCardHtml(d, state, opts); }
  function openRailDropTarget(el, state, refresh) { return LR.openRailDropTarget(el, state, refresh); }
  function bindRailClicks(root, state, refresh) { return LR.bindRailClicks(root, state, refresh); }
  function liveDropsInnerHtml(state, maxCount) { return LR.liveDropsInnerHtml(state, maxCount); }
  function renderLiveRail(state, opts) { return LR.renderLiveRail(state, opts); }

  function renderCampaignSlot(state) {
    if (!state.campaignPlugged) return '';
    const IC = window.PV_I18N_CONTENT, cmsTxt = D.CMS_CONFIG && D.CMS_CONFIG.announcementText;
    const txt = (D.CMS_CONFIG && D.CMS_CONFIG._announcementEdited && cmsTxt) ? cmsTxt : (IC && IC.getDynamicAnnouncement ? IC.getDynamicAnnouncement(state.lang) : I.t(state.lang, 'liveEventText'));
    if(!txt)return '';
    return `<div class="campaign-plug-slot">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="pill warn">${D.esc(I.t(state.lang, 'liveEventTag'))}</span><strong style="font-size:0.88rem">${D.esc(txt)}</strong></div>
      <button type="button" class="btn-cobalt" data-jump-view="rewards" style="min-height:32px;padding:0 13px;font-size:0.8rem">${D.esc(I.t(state.lang, 'claimPerks'))}</button>
    </div>`;
  }

  function renderMaintBanner(state) {
    if (!state.killMaint && !state.killNewDraws && !state.accountFrozen) return '';
    const copy=state.accountFrozen
      ? ['账号状态待核对，暂不能开包和折现。','帳號狀態待核對，暫不能開包與折現。','Account under review. Paid opens and payouts are paused.','บัญชีอยู่ระหว่างตรวจสอบ งดเปิดแพ็กแบบชำระเงินและถอนเงินชั่วคราว']
      :state.killMaint
        ? ['维护中，暂不能开包。','維護中，暫不能開包。','Maintenance in progress. Paid opens are paused.','กำลังปิดปรับปรุง งดเปิดแพ็กแบบชำระเงินชั่วคราว']
        : ['已暂停开新包，原有藏品仍可查看。','已暫停開新包，仍可查看原有藏品。','New opens paused. Your collection is still available.','งดเปิดแพ็กใหม่ชั่วคราว ยังดูคอลเลกชันได้'];
    return `<div class="maint-glass-banner" role="status">${copy[['zh-Hans','zh-Hant','en','th'].indexOf(state.lang)]||copy[2]}</div>`;
  }
  function missing(lang) {
    return {en:'This pack is unavailable.',th:'แพ็กนี้ยังไม่พร้อมใช้งาน','zh-Hans':'该卡包暂不可用。','zh-Hant':'此卡包暫不可用。'}[lang]||'Pack unavailable.';
  }

  // Matte black-gold crimped collector foil pouch SVG (shared with PV_CEREMONY)
  function packSvg(pack, uid) {
    const id = String(uid || (pack && pack.id) || 'pv').replace(/[^a-zA-Z0-9_-]/g, '');
    const title = D.esc(((pack && pack.title) || 'LUCKPLAY').toUpperCase().slice(0, 18));
    const sub = 'VERIFIED TCG';
    let zigTop = 'M 10 18', zigBot = '';
    for (let x = 10; x < 230; x += 10) zigTop += ` L ${x + 5} 12 L ${x + 10} 18`;
    for (let x = 230; x > 10; x -= 10) zigBot += ` L ${x - 5} 328 L ${x - 10} 322`;
    return `<svg class="pvs-foil-svg" viewBox="0 0 240 340" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="bg-${id}" x1="12" y1="12" x2="228" y2="328" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#1E2434"/><stop offset="38%" stop-color="#0B0E17"/><stop offset="72%" stop-color="#141824"/><stop offset="100%" stop-color="#080A11"/></linearGradient>
        <linearGradient id="au-${id}" x1="0" y1="0" x2="240" y2="340" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FEF08A"/><stop offset="45%" stop-color="#F59E0B"/><stop offset="78%" stop-color="#FDE68A"/><stop offset="100%" stop-color="#B45309"/></linearGradient>
        <linearGradient id="sh-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.22"/><stop offset="42%" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="100%" stop-color="#FDE68A" stop-opacity="0.16"/></linearGradient>
      </defs>
      <path d="${zigTop} L 230 322${zigBot} Z" fill="url(#bg-${id})" stroke="url(#au-${id})" stroke-width="2.2"/>
      <rect x="14" y="22" width="212" height="16" fill="rgba(245,158,11,0.14)"/><rect x="14" y="302" width="212" height="16" fill="rgba(245,158,11,0.14)"/>
      <line x1="14" y1="40" x2="226" y2="40" stroke="url(#au-${id})" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.72"/>
      <line x1="14" y1="300" x2="226" y2="300" stroke="url(#au-${id})" stroke-width="1.2" opacity="0.5"/>
      <rect x="24" y="54" width="192" height="232" rx="12" fill="url(#sh-${id})" stroke="url(#au-${id})" stroke-opacity="0.45" stroke-width="1.4"/>
      <polygon points="120,104 166,130 166,184 120,210 74,184 74,130" fill="rgba(245,158,11,0.11)" stroke="url(#au-${id})" stroke-width="2.2"/>
      <path d="M120 128V184M99 150L120 128L141 150" stroke="url(#au-${id})" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="120" y="84" text-anchor="middle" fill="#FEF08A" font-family="Chakra Petch,system-ui,sans-serif" font-size="14" font-weight="800" letter-spacing="1.6">${title}</text>
      <text x="120" y="246" text-anchor="middle" fill="#FFFFFF" font-family="Chakra Petch,system-ui,sans-serif" font-size="11.5" font-weight="700" letter-spacing="2.4">LUCKPLAY</text>
      <text x="120" y="266" text-anchor="middle" fill="#FCD34D" font-family="JetBrains Mono,monospace" font-size="9.5" font-weight="700" letter-spacing="1.2">${sub}</text>
    </svg>`;
  }

  function tierOdds(pool) {
    const order = [{ key: 'chase', label: 'Chase', cls: 'is-chase' }, { key: 'epic', label: 'Epic', cls: 'is-epic' }, { key: 'rare', label: 'Rare', cls: 'is-rare' }, { key: 'base', label: 'Base', cls: 'is-base' }];
    const sum = { chase: 0, epic: 0, rare: 0, base: 0 };
    (pool || []).forEach(function (it) { const k = sum[it.tier] != null ? it.tier : 'base'; sum[k] += Number(it._w1e8 || 0); });
    return order.map(function (t) {
      const w = sum[t.key], pct = (w / D.T1E8) * 100, oneIn = pct > 0 ? Math.max(1, Math.round(100 / pct)) : 0;
      return { key: t.key, label: t.label, cls: t.cls, w1e8: w, pct: pct, pctStr: pct >= 10 ? pct.toFixed(1) + '%' : pct.toFixed(2) + '%', oneInStr: oneIn > 0 ? '≈ 1/' + oneIn.toLocaleString('en-US') : '—' };
    });
  }

  function renderFanStackHtml(pack, qty) {
    const F = window.PV_FOIL, n = Math.min(5, Math.max(1, Number(qty) || 1)), mid = (n - 1) / 2;
    let units = '';
    for (let i = 0; i < n; i++) {
      const off = i - mid, rot = n === 1 ? 0 : +(off * (n <= 3 ? 8 : 6.5)).toFixed(1);
      const y = n === 1 ? 0 : Math.round(off * off * (n <= 3 ? 6 : 4.5)), z = 10 - Math.abs(Math.round(off * 2));
      const foil = F ? F.renderFullBleedPack(pack, { noTilt: n > 1, hideTitle: n > 1 && i !== Math.floor(n / 2) }) : packSvg(pack, pack.id + '-' + i);
      units += `<div class="pvs-fan-unit" style="--fan-rot:${rot}deg;--fan-y:${y}px;z-index:${z}">${foil}</div>`;
    }
    return `<div class="pvs-fan qty-${n} stage-qty-swap" id="stage-pack-fan"><div class="pvs-fan-row">${units}</div></div>`;
  }

  function openPackStage(packId, state, refresh) {
    const p = D.PACKS.find(function (x) { return x.id === packId && x.published !== false; });
    if(!p){state.toast=missing(state.lang);refresh();return;}
    state.activePackId = p.id; state.drawQty = Math.min(5, Math.max(1, state.drawQty || 1)); state.hasResult = false; state.view = 'stage';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    refresh();
  }

  function rollDemoPulls(pack, qty, state) {
    const pool = D.getPoolForPack(pack.id), n = Math.min(5, Math.max(1, Number(qty) || 1)), pulls = [];
    state.demoNonce = (state.demoNonce || 900) + 1;
    for (let i = 0; i < n; i++) {
      const tkt = D.rollTicket(state.demoNonce, state.clientSeed, i), base = D.pickByTicket(pool, tkt);
      pulls.push(Object.assign({}, base, { id: 'demo-' + state.demoNonce + '-' + i, skuId: base.id, packId: pack.id, cardIp: window.PV_CARD_BACK.ipFor(base, pack), nonce: state.demoNonce, ticket: tkt, isDemo: true }));
    }
    return pulls;
  }

  function launchTheater(opts) {
    const C = window.PV_CEREMONY;
    if (C && typeof C.openBinanceTheater === 'function') { C.openBinanceTheater(opts); return; }
    if (M && typeof M.openPostPullModal === 'function') M.openPostPullModal(opts.pulls, opts.state, opts.refresh, { isDemo: !!opts.isDemo, pack: opts.pack });
  }

  // Keep published odds immutable. A blocked card pauses the whole referenced version.
  const review=()=>window.PV_PRICE_REVIEW;
  function pauseReason(pack, pool) {
    if(!pool?.length||review()?.block(pool))return true;
    const stock = pool.map(row => D.POOL_ITEMS.find(it=>it.id===row.id));
    stock.forEach(it => {
      if (it?.supplyMode === 'IN_VAULT' && it.stockQty <= 5) it.reviewRequired = true;
    });
    return stock.some(it=>!it || it.disabledForGacha || it.surgePaused || it.reviewRequired || !skuAvail(it));
  }
  function sufficientCover(){
    const t=D.TREASURY,rail=D.USER_WATERMARK.primaryRail;
    const values=[t.fiatReserveRM,t.usdtReserveRM,t.fiatLiabilityRM,t.usdtLiabilityRM];
    if(!values.every(n=>Number.isFinite(n)&&n>=0))return false;
    const [fi,coin,fiDebt,coinDebt]=values.map(n=>Math.round(n*100));
    return (fi+coin)*10>=(fiDebt+coinDebt)*11&&
      (rail==='FIAT'?fi*10>=fiDebt*11:rail==='USDT'&&coin*10>=coinDebt*11);
  }
  function onSale(pack){
    return !!pack&&pack.published!==false&&!pauseReason(pack,D.getPoolForPack(pack.id));
  }
  function skuAvail(sku) {
    if (!sku || sku.disabledForGacha || sku.surgePaused) return 0;
    return sku.supplyMode === 'PREORDER_QUOTA'
      ? Math.max(0, (sku.futuresQuota || 0) - (sku.futuresHeld || 0))
      : Math.max(0, sku.stockQty == null ? 0 : sku.stockQty);
  }

  function recompileLivePool(rows) {
    const live = rows.filter(function (r) {
      const src = D.POOL_ITEMS.find(function (x) { return x.id === r.id; });
      return skuAvail(src) > 0;
    });
    if (!live.length) return [];
    const sumW = live.reduce(function (s, r) { return s + Math.max(1, Number(r._w1e8) || 1); }, 0) || 1;
    const w1e8 = D.largestRemainderAlloc(live.map(function (r) { return (Math.max(1, Number(r._w1e8) || 1) / sumW) * D.T1E8; }), D.T1E8, live);
    let cur = 1;
    return live.map(function (r, idx) {
      const end = cur + w1e8[idx] - 1;
      const out = Object.assign({}, r, { _w1e8: w1e8[idx], _tStart: cur, _tEnd: end, odds: (w1e8[idx] / 1000000).toFixed(4) + '%', tickets: cur.toLocaleString('en-US') + ' - ' + end.toLocaleString('en-US') });
      cur = end + 1; return out;
    });
  }

  const PP = window.PV_PACK_PROMO;
  function executePaidOpen(pack, qty, state, refresh, show) {
    if (!state.isAuthenticated) return window.PV_AUTH_SHIP.openAuthBindModal(state, refresh, {
      mode: 'login', onSuccess: () => executePaidOpen(pack, qty, state, refresh, show)
    });
    const n = Math.min(5, Math.max(1, Math.trunc(Number(qty)) || 1)), pool = D.getPoolForPack(pack.id);
    if (!pool.length) { state.toast = 'Prize pool temporarily paused by stock safeguard.'; refresh(); return { ok: false, err: 'EMPTY_POOL' }; }
    if (!sufficientCover()||D.PACKS.find(p=>p.id===pack.id)!==pack||pack.published === false || pauseReason(pack,pool)) {
      state.toast = review()?.block(pool) ? review().reason(review().block(pool),state.lang) : I.t(state.lang,'stockGuard'); refresh(); return {ok:false,err:'DISABLED_RISK'};
    }
    const totalAvail = pool.reduce(function (sum, row) {
      const src = D.POOL_ITEMS.find(function (x) { return x.id === row.id; });
      return sum + skuAvail(src);
    }, 0);
    if (totalAvail < n) {
      state.toast = `Insufficient pool stock (${totalAvail} unit(s) available, ${n} requested).`;
      refresh(); return { ok: false, err: 'INSUFFICIENT_POOL_STOCK', avail: totalAvail, need: n };
    }
    const PF = window.PV_FAIRNESS, FC = window.PV_FAIRNESS_CORE;
    if (!PF || typeof PF.prepareOrderRolls !== 'function' || typeof PF.commitOrderRolls !== 'function') {
      state.toast = 'Provably Fair engine unavailable — paid open cancelled before debit.';
      refresh(); return { ok: false, err: 'FAIRNESS_UNAVAILABLE' };
    }
    const liveCommit = (FC && typeof FC.ensurePoolCommitment === 'function')
      ? FC.ensurePoolCommitment(pack, pool)
      : { packId: pack.id, poolVer: pack.poolVer || 'v14', poolHash: PF.computePoolHash ? PF.computePoolHash(pool) : '' };
    const staged = (state && state._stageRenderedPool && state._stageRenderedPool.packId === pack.id) ? state._stageRenderedPool : null;
    const expVer = (show && show.expectedPoolVer) || (staged && staged.poolVer) || '';
    const expHash = (show && show.expectedPoolHash) || (staged && staged.poolHash) || '';
    if ((expVer && liveCommit.poolVer !== expVer) || (expHash && liveCommit.poolHash !== expHash)) {
      state.toast = `Pool odds updated — stage refreshed before charging. Review updated odds and try again.`;
      refresh();
      return { ok: false, err: 'POOL_VERSION_MISMATCH', expectedPoolVer: expVer, livePoolVer: liveCommit.poolVer, expectedPoolHash: expHash, livePoolHash: liveCommit.poolHash };
    }
    const displayedHash = expHash || liveCommit.poolHash;
    const skuAvailById = function (sid) {
      const src = D.POOL_ITEMS.find(function (x) { return x.id === sid; });
      return skuAvail(src);
    };
    const plan = PF.prepareOrderRolls(pack, pool, n, state, displayedHash, skuAvailById);
    if (!plan || !plan.ok) {
      const pErr = {
        INVALID_CLIENT_SEED: 'Invalid client seed — update your seed before opening.',
        INSUFFICIENT_POOL_STOCK: 'Displayed pool stock cannot fulfill this order — halted before charging.',
        POOL_HASH_MISMATCH: 'Pool odds version changed — please review updated Ticket Table.'
      };
      state.toast = pErr[plan && plan.err] || 'Order halted before charging.';
      refresh(); return plan || { ok: false, err: 'PREPARE_FAILED' };
    }
    const ded = L.deductForDraw({ pack: pack, qty: n, state, expectedUnitPriceRM: show?.expectedUnitPriceRM ?? staged?.unitPriceRM, expectedLimited: show?.expectedLimited ?? staged?.limited,
      expectedPromoRev: show?.expectedPromoRev ?? staged?.stagePromoRev, expectedPromoType: show?.expectedPromoType ?? staged?.stagePromoType });
    if (!ded.ok) {
      if (ded.err === 'INSUFFICIENT_BALANCE') {
        const required = D.fmtMoney(ded.needRM,state.site);
        state.toast = window.PV_I18N.pick(state.lang,{th:'ยอดไม่พอ ต้องใช้ '+required,en:'Insufficient balance. Required amount '+required,'zh-Hans':'余额不足，本次需要 '+required,'zh-Hant':'餘額不足，本次需要 '+required});
        refresh(true); M.openDepositModal(state, refresh);
      } else {
        const errMap = { PROMO_CHANGED: PP.label('promoChange', state.lang), PRICE_CHANGED: PP.label('priceChange', state.lang), LIMIT_CHANGED: PP.label('stockChange', state.lang), MAINTENANCE: 'Vault Maintenance active · paid opens paused in Admin.', DRAWS_PAUSED: 'New paid draws paused by Risk Ops in Admin.', ACCOUNT_FROZEN: 'Account frozen by Risk Ops · contact support or unfreeze in Admin.', PACK_UNPUBLISHED: 'This pack is currently unpublished in Admin.', NO_MIX_LOCKED_AND_UNLOCKED: `Cannot mix FREE_LOCKED and unlocked balance in one multi-pull. Reduce quantity or top up RM ${D.SITES[state.site].firstTopup}+ to unlock.` };
        state.toast = errMap[ded.err] || ('Paid open blocked: ' + ded.err); refresh();
      }
      return ded;
    }

    PF.commitOrderRolls(plan);
    pack.pulls += n;
    state.nonce += 1;
    const winners = [], nowDate = window.PV_PROMOS.getClockDate();
    plan.rolls.forEach(function (roll, i) {
      const tkt = roll.ticket, base = roll.picked, useNonce = roll.nonce, histId = roll.histId, orderId = roll.orderId;
      const srcSku = D.POOL_ITEMS.find(function (x) { return x.id === base.id; });
      const isFut = srcSku && srcSku.supplyMode === 'PREORDER_QUOTA';
      if (isFut) srcSku.futuresHeld = (srcSku.futuresHeld || 0) + 1;
      else if (srcSku && srcSku.stockQty > 0) {
        srcSku.stockQty -= 1;
        if (srcSku.stockQty <= 5) srcSku.reviewRequired = true;
      }

      const bucket = (ded.packBuckets && ded.packBuckets[i]) || ded.originBucket || 'paid', isLocked = bucket === 'free_locked';
      const vItem = {
        ...window.PV_CARD_BACK.snapshot(base),
        snapshotSite:state.site,revision:base.revision,owner: window.PV_PROMO_WALLETS.owner(),
        id: 'vp-' + orderId + '-' + (i + 1), historyId: histId, orderId: orderId, skuId: base.id, tab: 'cards', status: 'IN_VAULT',
        packId: pack.id, cardIp: window.PV_CARD_BACK.ipFor(base, pack), sku: base.sku, condition: base.condition || srcSku?.condition,
        ...window.PV_HOLDER_PHOTO.fields(pool.find(it=>it.id===base.id)||base,srcSku),
        tier: base.tier, year: base.year, setCode: base.setCode, cardRarity: base.cardRarity, gradeEntity: base.gradeEntity, gradeScore: base.gradeScore,
        title: base.title, valRM: base.valRM, rawArt: base.rawArt, img: base.img, slots:base.slots,reviewSpec:structuredClone(base.reviewSpec),condition:base.condition,revision:base.revision,sku:base.sku, wh: 'TH_MAIN',
        whLabel: isFut ? 'Main warehouse · Pre-order' : 'Main warehouse · In stock', supplyMode: srcSku ? srcSku.supplyMode : 'IN_VAULT',
        ...(isFut?{cMaxRM:srcSku.cMaxRM,guaranteeRM:srcSku.cMaxRM,supplyRevision:'TH-'+histId}:{costRevision:'TH-'+histId,unitCostRM:srcSku?.unitCostRM}),
        costCurrency:'THB',holdsPreorderQuota: !!isFut, holdsPhysicalStock: !isFut, originBucket: bucket, isFreeLocked: isLocked,
        shipEligible: !isLocked, cashoutEligible: !isLocked, selected: false, pulledAt: 'Just now',
        shipDeadlineAt: window.PV_VAULT_UI.snapshot(window.PV_VAULT_UI.now(), state), nonce: useNonce, ticket: tkt
      };
      if(vItem.approvedReverse?.copy){
        vItem.copyKey=vItem.approvedReverse.copy='issued/'+histId;
      }
      window.PV_CARD_BACK.registerSource(vItem);
      D.VAULT_ITEMS.unshift(vItem);
      // Preserve face and back selection in every view without mutating the fairness snapshot.
      const { skuId, sku, cardIp, condition, gradeEntity, gradeScore, gradeSub, gradeLabel, year, setCode, cardRarity } = vItem;
      const print = { revision:vItem.revision,rawArt:vItem.rawArt,img:vItem.img,...window.PV_CARD_BACK.snapshot(vItem), skuId, sku, cardIp, condition, gradeEntity, gradeScore, gradeSub, gradeLabel, year, setCode, cardRarity };
      D.PACK_HISTORY.unshift({ ...print, snapshotSite:state.site, id: histId, uid: state.userUid || D.USER_WATERMARK.uid, orderId: orderId, date: nowDate, seqNo: i + 1, nonce: useNonce, subIdx: i, seed: roll.clientSeed, serverSeedId: roll.serverSeedId, serverSeedHash: roll.serverSeedHash, poolVer: roll.poolVer, poolHash: roll.poolHash, poolSnapshot: roll.poolSnapshot, ticket: tkt, packId: pack.id, pack: pack.title, item: base.title, costRM: ded.unitPriceRM, valRM: base.valRM, disposition: 'KEPT (Vault)', time: 'Just now', _pfHydrated: true });
      D.LIVE_OPENS.unshift({ id: 'lv-p-' + Date.now() + '-' + i, ...print, title: base.title, valRM: base.valRM, tier: base.tier, ago: 'Just now', agoSec: 0, rawArt: base.rawArt, img: base.img, sourceKind: 'pack', packId: pack.id, sourceTitle: pack.title });
      if (base.valRM >= 400 || base.tier === 'chase') D.TOP_OPENS.unshift({ id: 'top-p-' + Date.now() + '-' + i, ...print, title: base.title, valRM: base.valRM, tier: base.tier, ago: 'Just now', rawArt: base.rawArt, img: base.img, sourceKind: 'pack', packId: pack.id, sourceTitle: pack.title });
      window.PV_PRICE_REVIEW?.trackWin?.(vItem,D.PACK_HISTORY[0],D.LIVE_OPENS[0],(base.valRM>=400||base.tier==='chase')?D.TOP_OPENS[0]:null);
      winners.push(vItem);
    });

    const freshSpent = ded.freshPaidSpentRM != null ? ded.freshPaidSpentRM : 0;
    if (freshSpent > 0 && window.PV_GROWTH && typeof window.PV_GROWTH.recordReferralSpend === 'function') {
      window.PV_GROWTH.recordReferralSpend(freshSpent, state);
    }
    state.lastRunDemo = false; state.activePull = winners[0]; state.multiPulls = winners; state.lastPaidPulls = winners; state.hasResult = true;
    refresh(true);
    const guardPlayAgain = function (p, qtyNext, quote) {
      executePaidOpen(p, qtyNext, state, refresh, { ...quote, expectedPoolVer: plan.poolVer, expectedPoolHash: plan.poolHash });
    };
    launchTheater(Object.assign({ pack: pack, pulls: winners, isDemo: false, state: state, refresh: refresh, onOpenReal: guardPlayAgain }, show || {}));
    return { ok: true, pulls: winners, ded: ded };
  }

  function runDemoOpen(pack, qty, state, refresh, show) {
    if(review()?.block(D.getPoolForPack(pack.id)))return {ok:false,err:'DISABLED_RISK'};
    if (!D.getPoolForPack(pack.id).length) return { ok: false, err: 'EMPTY_POOL' };
    const pulls = rollDemoPulls(pack, qty, state);
    state.lastRunDemo = true; state.activePull = pulls[0]; state.multiPulls = pulls;
    launchTheater(Object.assign({ pack: pack, pulls: pulls, isDemo: true, state: state, refresh: refresh, onOpenReal: function (p, n, quote) { executePaidOpen(p, n, state, refresh, quote); } }, show || {}));
    return { ok: true, pulls: pulls };
  }

  function renderStage(state, refresh) {
    state.drawQty = Math.min(5, Math.max(1, state.drawQty || 1));
    const mount = document.getElementById('view-stage-mount');
    const pack = D.PACKS.find(function (p) { return p.id === state.activePackId; });
    if(!pack||pack.published===false){
      delete state._stageRenderedPool;
      mount.innerHTML=`<p role="status" style="text-align:center;padding:36px 16px">${missing(state.lang)}</p>`;
      return;
    }
    const pool = D.getPoolForPack(pack.id);
    const FC = window.PV_FAIRNESS_CORE, PF = window.PV_FAIRNESS;
    const stageCommit = (FC && typeof FC.ensurePoolCommitment === 'function')
      ? FC.ensurePoolCommitment(pack, pool)
      : { packId: pack.id, poolVer: pack.poolVer || 'v14', poolHash: (PF && PF.computePoolHash) ? PF.computePoolHash(pool) : '' };
    const stagePoolVer = stageCommit.poolVer, stagePoolHash = stageCommit.poolHash;
    const promo = PP.getActivePackPromo(pack, state.lang), unitPriceRM = promo?.effectivePriceRM ?? pack.priceRM;
    const stagePromoRev = promo?.promoRev ?? 0, stagePromoType = promo?.promoType ?? '';
    state._stageRenderedPool = { stagePromoRev, stagePromoType, unitPriceRM, limited: !!promo?.isLimited, packId: pack.id, poolVer: stagePoolVer, poolHash: stagePoolHash };
    const owned = (state.isAuthenticated && Array.isArray(state.unrevealedQueue) ? state.unrevealedQueue : []).filter(function (c) { return c && D.VAULT_ITEMS.some(function (v) { return v.id === c.id && window.PV_PROMO_WALLETS.ownsVaultItem(v); }); });
    if (state.isAuthenticated) state.unrevealedQueue = owned;
    const unrev = owned.filter(c=>c.packId===pack.id);
    const locked = !sufficientCover()||pauseReason(pack,pool);
    const isPackPaused = pack.published === false || locked, isPoolEmpty = pool.length === 0, isFrozen = state.isAuthenticated && !!state.accountFrozen;
    const paidBlocked = state.killMaint || state.killNewDraws || isPackPaused || isPoolEmpty || isFrozen;
    const isZh = state.lang === 'zh-Hans' || state.lang === 'zh-Hant';
    const fmtPaidCta = function (n) {
      const tot = D.fmtPackPrice(unitPriceRM * n, state.site).replace(/^RM /,'฿');
      return isZh ? ((state.lang === 'zh-Hant' ? '開 ' : '开 ') + n + ' 包 · ' + tot) : (`${I.t(state.lang, 'openFor')} ${n}x · ${tot}`);
    };
    const paidLabel = isFrozen ? 'Account Frozen' : state.killMaint ? 'Maintenance Active' : state.killNewDraws ? 'Draws Paused' : review()?.block(pool) ? review().reason(review().block(pool),state.lang) : locked ? I.t(state.lang,'stockGuard') : isPackPaused ? 'Pack Paused' : isPoolEmpty ? 'Pool Paused' : fmtPaidCta(state.drawQty);
    const fairTitle = I.t(state.lang, 'navFair');

    const packDispName = D.packName ? D.packName(pack, state.lang) : pack.title;

    mount.innerHTML = `${renderMaintBanner(state)}
    ${unrev.length ? `<div class="pvs-unrevealed"><strong>${D.esc(packDispName)}</strong><button type="button" class="btn-cobalt" id="stage-resume-unrev" style="min-height:34px;padding:0 14px;font-size:0.82rem">${I.t(state.lang, 'resumeUnrevealed')} (${unrev.length}) →</button></div>` : ''}
    <div class="cinema-stage ${pack.stageTheme ? 'theme-' + pack.stageTheme : ''}">
      <div class="stage-header">
        <button type="button" class="stage-back" id="stage-back-btn">${D.ICONS.back}<span>${I.t(state.lang, 'backPacks')}</span></button>
        <div class="stage-heading">
          <h1 data-no-i18n="1">${D.esc(packDispName)}</h1>
        </div>
        <div class="stage-top-actions" aria-hidden="true"></div>
      </div>

      <div id="stage-arena-mount">${renderFanStackHtml(pack, state.drawQty, state.lang)}</div>

      ${PP.strip(promo, state)}
      <div class="compact-stage-controls">
        <div class="qty-pill-bar" role="group" aria-label="${D.esc(I.pick(state.lang,{en:'Pack quantity',ms:'Bilangan pek','zh-Hans':'开包数量','zh-Hant':'開包數量'}))}">
          ${[1, 2, 3, 4, 5].map(function (n) { return `<button type="button" class="qty-chip num ${state.drawQty === n ? 'active' : ''}" data-set-qty="${n}" aria-pressed="${state.drawQty === n}">${isZh ? (n + ' 包') : (n + 'x')}</button>`; }).join('')}
        </div>
        <button type="button" class="btn-cobalt" id="paid-open-btn" aria-live="polite" aria-atomic="true" style="min-height:44px;padding:0 24px;font-size:0.94rem" ${paidBlocked ? 'disabled' : ''}>${paidLabel}</button>
        <button type="button" class="btn-ghost" id="demo-open-btn" style="min-height:44px;padding:0 18px" ${isPoolEmpty || review()?.block(pool) ? 'disabled' : ''}>${I.t(state.lang, 'demo')}</button>
        <button type="button" class="icon-btn" id="stage-fair-jump" style="width:44px;height:44px" title="${D.esc(fairTitle)}" aria-label="${D.esc(fairTitle)}">${D.ICONS.shield}</button>
      </div>
    </div>

    <div class="contents-head">
      <div class="contents-title-grp">
        <img class="contents-thumb" src="${D.esc(pack.customCoverUrl || (window.PV_FOIL ? window.PV_FOIL.getSwatchFoilDataUrl(pack.foilSkin || 'lux-obsidian-24k') : pack.img))}" alt="${D.esc(packDispName)}" style="object-fit:contain">
        <h2 style="margin:0;font-family:var(--font-display);font-size:1.12rem">${I.t(state.lang, 'whatsInside')}</h2>
        <span class="pill num">${pool.length}</span>
        <span class="pill" data-no-i18n="1" style="font-size:0.72rem">${I.pick(state.lang, { en: 'Per-Card Exact Odds', th: 'เปิดเผยโอกาสการ์ดแต่ละใบ', ms: 'Peluang Tepat Setiap Kad', 'zh-Hans': '单卡精确概率公开', 'zh-Hant': '單卡精確機率公開' })}</span>
      </div>
      <button type="button" class="btn-ghost" id="stage-ticket-table-btn" style="min-height:44px;padding:0 12px;font-size:0.8rem" data-no-i18n="1">${D.ICONS.shield}<span>${I.pick(state.lang, { en: 'Ticket Table', th:'ตารางช่วงหมายเลข', ms: 'Jadual Tiket', 'zh-Hans': '查看票段表', 'zh-Hant': '查看票段表' })}</span></button>
    </div>
    <div class="contents-grid">
      ${pool.map(function (it) {
        return `<button type="button" class="catalog-tile pool-tile" data-tier="${D.esc(it.tier)}" data-prod-id="${D.esc(it.id)}">
          <span class="pool-labels is-sku-odds-only"><span class="pool-sku-odds num">${D.esc(it.odds)}</span></span>
          <span class="catalog-art" aria-hidden="true">${SL.renderPrizeArt(it, 'sz-grid')}</span>
          <span class="catalog-name">${D.esc(PV_VAULT_UI.playerTitle(it,state.lang))}</span>
          <strong class="catalog-value num"><small class="fmv-label">${review().standard(it)?.note?D.esc(review().standard(it).note):'FMV'}</small> ${['expired','invalid'].includes(review()?.reviews.get(it.id))?'—':D.fmtMoney(it.valRM, state.site).replace(/^RM /,'฿')}</strong>
        </button>`;
      }).join('')}
    </div>`;

    if (window.PV_FOIL) window.PV_FOIL.bindHover3D(mount);
    function bindFanHover() {
      const fan = document.getElementById('stage-pack-fan');
      if (fan && window.PV_FOIL) window.PV_FOIL.bindHover3D(fan);
    }
    bindFanHover();

    mount.querySelectorAll('[data-admin-jump]').forEach(function (b) { b.addEventListener('click', function () { state.surface = 'admin'; state.adminView = b.getAttribute('data-admin-jump'); refresh(); }); });
    const resBtn = document.getElementById('stage-resume-unrev');
    if (resBtn) resBtn.addEventListener('click', function () {
      window.PV_CEREMONY?.resumeUnrevealed({pack,state,refresh});
    });
    document.getElementById('stage-back-btn').addEventListener('click', function () { state.view = 'home'; refresh(); });
    document.getElementById('stage-fair-jump').addEventListener('click', function () {
      if (window.PV_FAIRNESS && window.PV_FAIRNESS.openClientSeedModal) window.PV_FAIRNESS.openClientSeedModal(state, refresh, pack, pool);
      else { state.view = 'account'; state.acctTab = 'fairness'; refresh(); }
    });
    const ttBtn = document.getElementById('stage-ticket-table-btn');
    if (ttBtn) ttBtn.addEventListener('click', function () { if (window.PV_FAIRNESS) window.PV_FAIRNESS.openPackTicketTableModal(pack, pool, state); });
    mount.querySelectorAll('[data-set-qty]').forEach(function (b) {
      b.addEventListener('click', function () {
        const n = Math.min(5, Math.max(1, Number(b.getAttribute('data-set-qty')) || 1));
        const bar=b.closest('.qty-pill-bar'), old=bar.querySelector('.active');
        if(n===state.drawQty)return;
        state.drawQty = n;
        mount.querySelectorAll('[data-set-qty]').forEach(function (c) { c.classList.toggle('active', c===b);c.setAttribute('aria-pressed',String(c===b)); });
        const pb = document.getElementById('paid-open-btn');
        if (pb && !paidBlocked) pb.textContent = fmtPaidCta(n);
        const arena = document.getElementById('stage-arena-mount');
        if (arena) { arena.innerHTML = renderFanStackHtml(pack, n); bindFanHover(); window.PV_CONTINUITY.pack(bar,old,b,arena); }
      });
    });
    document.getElementById('demo-open-btn').addEventListener('click', function () { runDemoOpen(pack, state.drawQty, state, refresh); });
    document.getElementById('paid-open-btn').addEventListener('click', function () {
      if (!paidBlocked) executePaidOpen(pack, state.drawQty, state, refresh, { expectedUnitPriceRM: unitPriceRM, expectedLimited: !!promo?.isLimited, expectedPromoRev: stagePromoRev, expectedPromoType: stagePromoType, expectedPoolVer: stagePoolVer, expectedPoolHash: stagePoolHash });
    });
    mount.querySelectorAll('[data-prod-id]').forEach(function (el) { el.addEventListener('click', function () { const it = pool.find(function (x) { return x.id === el.getAttribute('data-prod-id'); }); if (it) window.PV_VAULT_INSPECT.open(it,state,{public:true,pack}); }); });
    if (window.PV_I18N_CONTENT) window.PV_I18N_CONTENT.localizePlayerDom(mount, state.lang);
  }

  function retainUnrevealed(s) {
    const queued = s.state.unrevealedQueue || [], ids = new Set(queued.map(c=>c.id));
    s.pulls.forEach((c,i)=>{
      if (s.dec[i] || c.isDemo || ids.has(c.id) || !c.packId) return;
      const current = D.VAULT_ITEMS.find(v=>v.id===c.id && window.PV_PROMO_WALLETS.ownsVaultItem(v));
      if (current) { queued.push({...current,packId:c.packId}); ids.add(c.id); }
    });
    s.state.unrevealedQueue = queued;
  }
  function resumeUnrevealed({state,pack,refresh}) {
    if (!state?.isAuthenticated || !pack || window.PV_CEREMONY.isOpen()) return false;
    const queued = state.unrevealedQueue || [];
    const items = queued.filter(c=>c.packId===pack.id).map(c=>D.VAULT_ITEMS.find(v=>v.id===c.id &&
      v.packId===c.packId && window.PV_PROMO_WALLETS.ownsVaultItem(v))).filter(Boolean);
    if (!items.length) return false;
    const pulls=items.filter(c=>c.orderId===items[0].orderId).slice(0,5);
    const played=window.PV_CEREMONY.openBinanceTheater({pack,pulls,isDemo:false,state,refresh});
    if (played) state.unrevealedQueue=queued.filter(c=>!pulls.some(v=>v.id===c.id));
    return played;
  }
  return { pauseReason,sufficientCover,onSale,retainUnrevealed, resumeUnrevealed, renderMaintBanner, renderCampaignSlot, renderRailCardHtml, openRailDropTarget, bindRailClicks, liveDropsInnerHtml, renderLiveRail, openPackStage, renderStage, executePaidOpen, runDemoOpen, rollDemoPulls, tierOdds, packSvg };
})();

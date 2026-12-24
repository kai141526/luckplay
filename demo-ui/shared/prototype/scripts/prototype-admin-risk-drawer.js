// V10.8 共享零明文 PII 风控体检侧抽屉（可从 ⑤/⑥/⑦/⑧ 任意页面打开 · 双轨水位 + 4 桶台账 + 6 子标签 + 双 24h 计数器 + 逐 leg 运维 + 1/1 & 2/2 硬件双签 + 不可逆驳回锁）
window.PV_ADMIN_RISK_DRAWER = (function () {
  const D = window.PV_DATA;
  const L = window.PV_LEDGER;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  let curUid = 'USR-7F3A91', curOrderId = '', curTab = 'overview', drawerMsg = '', drawerErr = '';
  let lastState = null, lastRerender = null, wiredGlobal = false;

  function close() {
    const bd = document.getElementById('luka-drawer-backdrop');
    if (bd) bd.classList.add('hidden');
  }

  function ensureGlobalClose() {
    if (wiredGlobal) return;
    wiredGlobal = true;
    const bd = document.getElementById('luka-drawer-backdrop');
    if (bd) bd.addEventListener('click', function (e) { if (e.target === bd) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  }

  const SEEDED_UID_RECORDS = {
    'USR-8B21C4': {
      cards: [
        { title: 'PSA 10 Shanks Manga OP-01', originBucket: 'paid', status: 'IN_VAULT', valRM: 2890 },
        { title: 'PSA 10 Lugia V Alt #110', originBucket: 'paid', status: 'IN_VAULT', valRM: 1480 }
      ],
      draws: [
        { id: 'UNB-8B21-19', nonce: 19, pack: 'One Piece Yonko Manga', item: 'BGS 9.5 Gear 5 Luffy Manga', ticket: 184210, disposition: '折现 85% (PBO-88407)' },
        { id: 'UNB-8B21-18', nonce: 18, pack: 'Crown Chase Gold', item: 'PSA 10 Umbreon VMAX Alt #095', ticket: 492011, disposition: '15格发货 (PKG-20261208-0207)' }
      ],
      deposits: [
        { id: 'DEP-8B21-01', rail: 'FIAT', method: 'THB · Demo', rm: 2200.00 },
        { id: 'DEP-8B21-02', rail: 'USDT', method: 'USDT · TRC20 (42 U @ 33.00)', rm: 1386.00 }
      ]
    },
    'USR-4C81D2': {
      cards: [
        { title: 'CGC 10 Mew ex SAR #347', originBucket: 'paid', status: 'IN_VAULT', valRM: 690 },
        { title: 'Umbreon VMAX CSR (Raw NM)', originBucket: 'paid', status: 'IN_VAULT', valRM: 68 }
      ],
      draws: [
        { id: 'UNB-4C81-11', nonce: 11, pack: '151 Masterball Vault', item: 'PSA 10 Pikachu Grey Felt Hat', ticket: 291044, disposition: '折现 85% (PBO-88395)' },
        { id: 'UNB-4C81-10', nonce: 10, pack: 'Shiny Treasure ex JP', item: 'CGC 10 Mew ex SAR #347', ticket: 1924810, disposition: 'KEPT (Vault)' }
      ],
      deposits: [
        { id: 'DEP-4C81-01', rail: 'FIAT', method: 'THB · Demo', rm: 1000.00 },
        { id: 'DEP-4C81-02', rail: 'USDT', method: 'USDT · TRC20 (30 U @ 33.00)', rm: 990.00 }
      ]
    },
    'USR-9D44E1': {
      cards: [
        { title: 'Eevee Promo Holo (Raw NM)', originBucket: 'free_locked', isFreeLocked: true, status: 'FROZEN', valRM: 6 }
      ],
      draws: [
        { id: 'UNB-9D44-04', nonce: 4, pack: 'Crown Chase Gold', item: 'PSA 10 Charizard ex SAR #349', ticket: 882190, disposition: 'ON_HOLD 挂起 (PBO-88401)' },
        { id: 'UNB-9D44-01', nonce: 1, pack: 'Pokemon Raw & Graded', item: 'Eevee Promo Holo (Raw NM)', ticket: 74910220, disposition: 'FREE_LOCKED (Sybil)' }
      ],
      deposits: [
        { id: 'DEP-9D44-01', rail: 'FIAT', method: 'THB · Demo · 同 IP 簇 CLU-TH-041', rm: 100.00 }
      ]
    }
  };

  function getUserData(uid) {
    const u = D.USER_PROFILES.find(function (x) { return x.uid === uid; }) || {
      uid: uid, handle: 'usr***', ageDays: 12, level: 'Lv.4 Collector', riskLevel: 'MEDIUM', sybil: 'CLEAN',
      primaryRail: 'FIAT', fiatNetRM: 300, usdtNetRM: 0, destMasked: '—', linkedUids: [], frozen: false, isLivePlayer: false
    };
    const isLive = !!u.isLivePlayer;
    const balances = window.PV_PROMO_WALLETS.getAccountBalances(uid);
    const W = D.USER_WATERMARK;
    const {paid, free, locked} = balances || {paid:0, free:0, locked:0};
    const fresh = isLive ? r2(W.freshPaidSpendRM) : r2((u.fiatNetRM + u.usdtNetRM) * 1.15);
    const fiatNet = isLive ? r2(W.fiatNetRM) : r2(u.fiatNetRM);
    const usdtNet = isLive ? r2(W.usdtNetRM) : r2(u.usdtNetRM);
    const u24 = isLive ? r2(W.user24hCashoutRM) : r2(D.SELLBACK_ROWS.filter(function (r) { return r.uid === u.uid && r.status !== 'REJECTED' && r.status !== 'CANCELLED_UNEXECUTED'; }).reduce(function (a, r) { return a + (r.grossRM || r.netRM || 0); }, 0));
    const d24 = isLive ? r2(W.dest24hCashoutRM) : u24;
    const turnover = r2(fresh / Math.max(1, fiatNet + usdtNet));
    const rtp = isLive ? W.personalRtpPct : (u.sybil === 'SYBIL_CONFIRMED' ? 112.4 : 83.2);
    const draws = isLive ? W.paidDrawCount : (u.frozen ? 4 : 28);
    return { u: u, paid: paid, free: free, locked: locked, fresh: fresh, fiatNet: fiatNet, usdtNet: usdtNet, u24: u24, d24: d24, turnover: turnover, rtp: rtp, draws: draws };
  }

  function fmtTitleZh(t) { return String(t || '').replace(/\s*\(Raw NM\)/ig, '（裸卡 · 近全新 · NM）'); }
  function renderSubTab(ud) {
    const u = ud.u, seeded = SEEDED_UID_RECORDS[u.uid] || null;
    if (curTab === 'cards') {
      const list = u.isLivePlayer
        ? D.VAULT_ITEMS.filter(function (v) { return !v.uid || v.uid === u.uid; })
        : (seeded ? seeded.cards : D.VAULT_ITEMS.filter(function (v) { return v.uid === u.uid; }));
      return list.length ? `<div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>卡牌 (${D.esc(u.uid)})</th><th>资金来源 · 卡牌状态</th><th style="text-align:right">当前 FMV</th></tr></thead>
        <tbody>${list.map(function (v) { const bk = v.isFreeLocked || v.originBucket === 'free_locked' ? '锁定赠金' : (v.originBucket === 'free' ? '可用赠金' : '实付本金'); const st = v.status === 'FROZEN' ? '已冻结' : '在藏品库'; return `<tr><td><strong>${D.esc(fmtTitleZh(v.title))}</strong></td><td style="white-space:nowrap"><span style="color:#404040">${bk}</span> <span class="l-badge ${v.isFreeLocked ? 'amber' : 'green'}" style="margin-left:5px">${st}</span></td><td class="num luka-num-nowrap" style="text-align:right">${D.fmtMoney(v.valRM, 'th')}</td></tr>`; }).join('')}</tbody>
      </table></div>` : `<div style="font-size:0.8rem;color:#525252">该用户 (${D.esc(u.uid)}) 暂无在库 TCG 卡牌记录。</div>`;
    }
    if (curTab === 'draws') {
      const list = u.isLivePlayer
        ? D.PACK_HISTORY.filter(function (h) { return h.snapshotSite!=='my'&&h.uid===u.uid; })
        : (seeded ? seeded.draws : D.PACK_HISTORY.filter(function (h) { return h.uid === u.uid; }));
      return list.length ? `<div style="font-size:var(--ui-caption, 12px);color:#6B7280;margin-bottom:5px">仅展示近期重点抽卡样本（共 ${list.length} 条；累计实付开包次数 ${ud.draws} 次）</div><div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>单号 / 抽卡序号</th><th>抽中卡牌及所属卡包</th><th>处置</th></tr></thead>
        <tbody>${list.map(function (h) { const dispZh = /KEPT\s*\(Vault\)/i.test(h.disposition) ? '已存入藏品库' : h.disposition; return `<tr><td class="mono">${D.esc(h.id)} (#${h.nonce})</td><td><strong>${D.esc(fmtTitleZh(h.item))}</strong><div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(h.pack)} · 票号 ${h.ticket}</div></td><td>${D.esc(dispZh)}</td></tr>`; }).join('')}</tbody>
      </table></div>` : `<div style="font-size:0.8rem;color:#525252">该 UID (${D.esc(u.uid)}) 暂无开包抽卡记录。</div>`;
    }
    if (curTab === 'deposits') {
      const list = u.isLivePlayer
        ? D.DEPOSITS.filter(function (d) { return d.snapshotSite==='th'&&d.uid===u.uid; })
        : (seeded ? seeded.deposits : D.DEPOSITS.filter(function (d) { return d.snapshotSite==='th'&&d.uid===u.uid; }));
      const isRdmItem = function (d) { return String(d.id || '').indexOf('RDM-') === 0 || /Redeem|兑换码/i.test(String(d.method || '')); };
      const depositLine=d=>{
        const posted=['PAID','COMPLETED','SUCCESS','SETTLED'].includes(d.status);
        if(isRdmItem(d)&&d.snapshotSite==='th'){
          const gift=window.LP_TH_PAY.creditSnapshot(d);
          return gift?.site==='th'?D.fmtMoney(gift.amount,gift.site)+(d.status==='LOCKED BONUS'?' · 待解锁':' · 已兑换'):'待核对原单';
        }
        const nominal=Number.isSafeInteger(d.paidMinor)&&['USDT','THB'].includes(d.paidCurrency)?(d.paidMinor/100).toFixed(2)+' '+d.paidCurrency:'—';
        const status=({PROCESSING:'处理中',UNKNOWN:'待查原单',REFUNDING:'退款中',REFUNDED:'已退款',REVERSED:'已冲正',REVERSAL_REVIEW:'冲正待核',CLOSED_UNPAID:'未付款'})[d.status];
        const credit=window.LP_TH_PAY.creditSnapshot(d);
        return nominal+'<br>'+(posted&&credit?.site==='th'?'已入账 '+D.fmtMoney(credit.amount,credit.site):(status||'待核对原单'));
      };
      const paidList = list.filter(function (d) { return !isRdmItem(d); });
      const promoList = list.filter(isRdmItem);
      const fmtCh = function (m) { return String(m || '').replace(/^Redeem Code\s*\(([^)]+)\)$/i, '$1').replace(/^USDT\s*·\s*(\w+)\s*\(([\d.]+)\s*USDT,\s*Rate\s*([\d.]+)\)$/i, '$1 · $2 USDT · 汇率 $3').replace(/^USDT\s*·\s*/i, ''); };
      const paidHtml = paidList.length ? `<div style="font-size:var(--ui-caption, 12px);color:#6B7280;margin-bottom:5px">最近 ${paidList.length} 笔实付充值（历史累计净入金见上方双轨水位）</div><div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>单号</th><th>实付充值渠道</th><th style="text-align:right">原币金额 / 入账状态</th></tr></thead>
        <tbody>${paidList.map(function (d) { const isUsdt = d.rail === 'USDT'; const srcBadge = isUsdt ? '<span class="l-badge blue">USDT 充值</span>' : '<span class="l-badge green">法币充值</span>'; return `<tr><td class="mono">${D.esc(d.id)}</td><td>${srcBadge} ${D.esc(fmtCh(d.method))}</td><td class="num luka-num-nowrap" style="text-align:right">${depositLine(d)}</td></tr>`; }).join('')}</tbody>
      </table></div>` : `<div style="font-size:0.8rem;color:#525252">该 UID (${D.esc(u.uid)}) 暂无实付充值记录。</div>`;
      const promoHtml = promoList.length ? `<div style="margin-top:10px"><div style="font-size:0.76rem;font-weight:700;color:#525252;margin-bottom:5px">赠金入账（非实付充值）</div><div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>单号</th><th>赠金来源</th><th style="text-align:right">入账金额 (THB)</th></tr></thead>
        <tbody>${promoList.map(function (d) { return `<tr><td class="mono">${D.esc(d.id)}</td><td><span class="l-badge amber">兑换码赠金</span> ${D.esc(fmtCh(d.method))}</td><td class="num luka-num-nowrap" style="text-align:right">${depositLine(d)}</td></tr>`; }).join('')}</tbody>
      </table></div></div>` : '';
      return paidHtml + promoHtml;
    }
    if (curTab === 'cashouts') {
      const rows = D.SELLBACK_ROWS.filter(function (r) { return r.country==='TH'&&r.uid===u.uid; });
      const stMap = { COMPLETED: '已完成', ON_HOLD: '已挂起', PENDING_2ND_SIGN: '待异员复签', PENDING_APPROVAL: '待单人复核', DISPATCHING: '派发中', PARTIALLY_PAID: '部分已入账 · 待重试', REJECTED: '已驳回', CANCELLED_UNEXECUTED: '已撤回' };
      const rtMap = { '1/1': '单人复核', '2/2': '双人双签', AUTO: '自动放行', ON_HOLD: '风控挂起' };
      return rows.length ? `<div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>折现单 / 时间</th><th>审批状态</th><th>24 小时累计口径（费前）</th><th style="text-align:right">净付金额</th><th>操作</th></tr></thead>
        <tbody>${rows.map(function (r) { const isCur = r.id === curOrderId; const gTxt = ['REJECTED','CANCELLED_UNEXECUTED'].includes(r.status)?'已释放':r.status === 'COMPLETED' ? D.fmtMoney(r.grossRM || r.netRM, 'th') + '（已计入）' : (isCur ? D.fmtMoney(r.grossRM || r.netRM, 'th') + '（已占用，待审批）' : '未计入'); const stTxt = stMap[r.status] || r.status; const rtTxt = rtMap[r.routing] || r.routing; const badgeTxt = (r.status === 'PENDING_APPROVAL' || r.status === 'PENDING_2ND_SIGN' || stTxt.indexOf(rtTxt) >= 0) ? stTxt : (rtTxt + ' · ' + stTxt); return `<tr><td class="mono"><strong>${D.esc(r.id)}</strong><div style="font-size:var(--ui-caption, 12px);color:#6B7280">${D.esc(r.createdAt || '—')}</div></td><td><span class="l-badge ${D.esc(r.badge || 'gray')}">${D.esc(badgeTxt)}</span></td><td class="num" style="font-size:0.75rem;color:${r.status === 'COMPLETED' ? '#166534' : (isCur ? '#92400E' : '#6B7280')}">${D.esc(gTxt)}</td><td class="num luka-num-nowrap" style="text-align:right">${D.fmtMoney(r.netRM, 'th')}</td><td>${isCur ? '<span class="l-badge blue">当前单</span>' : `<button type="button" class="luka-btn sm" data-drw-pickord="${D.esc(r.id)}">查看此单</button>`}</td></tr>`; }).join('')}</tbody>
      </table></div>` : '<div style="font-size:0.8rem;color:#525252">该用户暂无折现记录。</div>';
    }
    if (curTab === 'shipments') {
      const rows = D.SHIPMENT_ROWS.filter(function (s) { return s.country==='TH'&&s.uid===u.uid; });
      const shMap = { DISPATCHED: '已发运', READY_TO_SHIP: '待交接快递', WAITING_BUY: '待采买', CANCELLED_REFUNDED: '已退单', CANCELLED_REFUND_PENDING: '退款处理中' };
      return rows.length ? `<div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>包裹号 / 发货凭证</th><th>状态</th><th>运单号</th></tr></thead>
        <tbody>${rows.map(function (s) { return `<tr><td class="mono">${D.esc(s.id)}<div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(s.shpRef)}</div></td><td><span class="l-badge ${s.status === 'DISPATCHED' ? 'green' : s.status === 'READY_TO_SHIP' ? 'blue' : 'amber'}">${shMap[s.status] || D.esc(s.status)}</span></td><td class="mono" style="color:${s.trackingNo ? '#171717' : '#737373'}">${D.esc(s.trackingNo || '暂无运单号')}</td></tr>`; }).join('')}</tbody>
      </table></div>` : '<div style="font-size:0.8rem;color:#525252">该用户暂无发货包裹记录。</div>';
    }
    return `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;font-size:0.78rem">
      <div class="luka-tonal-well"><div style="color:#525252">有效流水倍数</div><strong class="num" style="font-size:1rem;color:${ud.turnover < 1 ? '#991B1B' : '#166534'}">${ud.turnover.toFixed(2)} 倍</strong></div>
      <div class="luka-tonal-well"><div style="color:#525252">个人历史返还率</div><strong class="num" style="font-size:1rem">${ud.rtp.toFixed(1)}%</strong></div>
      <div class="luka-tonal-well"><div style="color:#525252">付费开包总抽次</div><strong class="num" style="font-size:1rem">${ud.draws} 次</strong></div>
    </div>
    <div style="font-size:0.78rem;color:#525252;margin-top:6px">脱敏收款目标：<strong class="mono" style="color:#171717">${D.esc(u.destMasked)}</strong></div>`;
  }

  function render() { const drawerBody = document.getElementById('luka-drawer-body'), before = drawerBody && drawerBody.querySelector('.luka-drawer-scroll'), tabBefore = drawerBody && drawerBody.querySelector('.luka-tab-bar'), focusEl = document.activeElement, scrollTop = before ? before.scrollTop : 0, tabScrollLeft = tabBefore ? tabBefore.scrollLeft : 0, focusTab = focusEl && focusEl.getAttribute('data-drw-tab'), focusUid = focusEl && focusEl.getAttribute('data-drw-uid'), focusOrder = focusEl && focusEl.getAttribute('data-drw-pickord');
    ensureGlobalClose();
    const bd = document.getElementById('luka-drawer-backdrop'), body = document.getElementById('luka-drawer-body');
    if (!bd || !body) return;
    const ud = getUserData(curUid), u = ud.u;
    const names = window.PV_ACCOUNT_SESSION;
    const profile = window.PV_ADMIN_GROWTH.reviewTarget(lastState, curOrderId, curUid);
    const ord = curOrderId ? D.SELLBACK_ROWS.find(function (x) { return x.id === curOrderId && x.uid === curUid; }) : null;
    const totNet = Math.max(1, ud.fiatNet + ud.usdtNet);
    const fiatPct = Math.min(100, Math.round((ud.fiatNet / totNet) * 100));
    const usdtPct = Math.min(100, Math.round((ud.usdtNet / totNet) * 100));
    const isPendingOrd = !!(ord && ord.status !== 'COMPLETED' && ord.status !== 'REJECTED' && ord.status !== 'CANCELLED_UNEXECUTED');
    const curOrdGross = isPendingOrd ? r2(ord.grossRM || ord.netRM || 0) : 0;
    const counted=ord?._countedIn24h===true, current=counted?curOrdGross:0;
    const u24Before=r2(Math.max(0,ud.u24-current)),d24Before=r2(Math.max(0,ud.d24-current));
    const u24After=r2(u24Before+curOrdGross),d24After=r2(d24Before+curOrdGross);
    const rules=ord?.ruleSnapshot||LP_TH_PAY.payout;
    const dual=rules.enabled?rules.doubleMinor/100:null,review=rules.enabled?rules.reviewMinor/100:null;
    const reviewLabel=review?D.fmtMoney(review,'th'):'未设置',dualLabel=dual?D.fmtMoney(dual,'th'):'未设置';
    const ratio=dual&&review?Math.min(100,review*100/dual):0;
    const unresolved=ord?.payoutLegs?.some(l=>['UNKNOWN','FAILED','FAILED_CONFIRMED'].includes(l.status));
    const u24Pct = Math.min(100, Math.round((dual ? u24After / dual : 0) * 1000) / 10);
    const d24Pct = Math.min(100, Math.round((dual ? d24After / dual : 0) * 1000) / 10);
    const riskCls = u.riskLevel === 'HIGH' ? 'red' : u.riskLevel === 'MEDIUM' ? 'amber' : 'green';
    const riskZh = u.riskLevel === 'HIGH' ? '账号风险高' : u.riskLevel === 'MEDIUM' ? '账号风险中' : '账号风险低';
    const sybilZh = u.sybil === 'SYBIL_CONFIRMED' ? '确认女巫簇' : '账号正常';
    const ordNeedsReview = !!(ord && (ord.status === 'PENDING_APPROVAL' || ord.status === 'PENDING_2ND_SIGN' || ord.status === 'ON_HOLD'));
    const ordStZh = ord ? ({ COMPLETED: '已完成', ON_HOLD: '已挂起', PENDING_2ND_SIGN: '待异员复签', PENDING_APPROVAL: '待单人复核', DISPATCHING: '付款处理中', PARTIALLY_PAID: '部分到账', REJECTED: '已驳回', CANCELLED_UNEXECUTED: '已撤回' }[ord.status] || ord.status) : '';
    const rtZh = ord ? ({ '1/1': '单人复核', '2/2': '双人双签', AUTO: '自动放行', ON_HOLD: '风控挂起' }[ord.routing] || ord.routing) : '';
    const ruleZh = function (rk) { return ({ 'RC-PAY-01': curOrdGross ? `本单费前 ${D.fmtMoney(curOrdGross, 'th')}，超过 THB 500 单笔门槛` : '单笔超过 THB 500 门槛', 'RC-PAY-02': '大额双人硬件复签', 'RC-RAIL-05': `有效流水 ${ud.turnover.toFixed(2)} 倍，低于 1 倍 · 人工复核`, 'RC-ID-01': '确认女巫关联簇 · 需双签', 'RC-SYB-01': '确认女巫关联簇 · 需双签', 'RC-FIN-03': '链上回执超时待对账' }[rk] || rk); };
    const headRuleSummary = ord?.payoutLegs?.some(l=>l.status==='FAILED_CONFIRMED') ? '部分打款失败，请核对下方分笔明细' : (ord && ord.ruleHits && ord.ruleHits.length) ? ord.ruleHits.map(ruleZh).join('；') : '';
    const ordDestSummary = ord ? (ord.payoutLegs || []).map(function (l) { return (l.rail === 'USDT' ? 'USDT ' + (l.network || '') + ' · ' : 'THB · ') + l.destMasked; }).join(' + ') : '';
    const legStZh = function (s) { return s==='CANCELLED'?'已取消，已释放':s === 'PAID' ? '已入账' : s === 'HELD' ? '已挂起' : s === 'UNKNOWN' ? '结果待确认' : s === 'FAILED_CONFIRMED' ? '已确认失败' : s === 'FAILED' ? '历史失败（不可重试）' : '待处理'; };
    const isDual = !!(ord && (ord.routing === '2/2' || ord.needDualSign));
    const canReject = ord && !ord.firstDispatchedAt && ord.status !== 'COMPLETED' && ord.status !== 'REJECTED' && ord.status !== 'CANCELLED_UNEXECUTED';

    body.innerHTML = `<div class="luka-drawer-head">
      <div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <strong style="font-size:1.05rem">${ord ? `审批 <span class="mono">${D.esc(ord.id)}</span> · 净付 <span class="num">${window.PV_PAYOUT_ROUTING.rmText(ord.netRM)}</span>` : `<span class="mono">${D.esc(u.uid)}</span> 用户风控档案`}</strong>
          ${ordNeedsReview ? '<span class="l-badge amber">本单需人工复核</span>' : (ord ? `<span class="l-badge ${D.esc(ord.badge || 'green')}">${D.esc(ordStZh)}</span>` : '')}
          ${u.frozen ? '<span class="l-badge red">已冻结</span>' : ''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:0.76rem;color:#525252;margin-top:4px"><span class="mono">${D.esc(u.uid)}</span>${(u.riskLevel === 'LOW' && u.sybil !== 'SYBIL_CONFIRMED' && !u.frozen) ? '<span>· 账户风险低 · 账号可用</span>' : `<span class="l-badge ${riskCls}">${riskZh}</span><span class="l-badge ${u.sybil === 'SYBIL_CONFIRMED' ? 'red' : 'green'}">${sybilZh}</span>`}<span>· ${D.esc(window.PV_ACCOUNT_SESSION.restrictedHandle(u.uid, u.handle))} · 账龄 ${u.ageDays} 天 · 脱敏标识</span></div>
        ${headRuleSummary ? `<div style="margin-top:5px;padding:4px 8px;border-radius:6px;background:#FEF3C7;color:#92400E;font-size:0.75rem;font-weight:600">复核原因：${D.esc(headRuleSummary)}</div>` : ''}
        ${ord ? `<div class="num" style="margin-top:4px;padding:4px 8px;border-radius:6px;background:#F8FAFC;border:1px solid #E5E7EB;font-size:var(--ui-caption, 12px);color:#404040">本单通道：<strong class="mono" style="color:#171717">${D.esc(ordDestSummary)}</strong> · 费前 <strong>${window.PV_PAYOUT_ROUTING.rmText(ord.grossRM)}</strong> − 手续费 ${window.PV_PAYOUT_ROUTING.rmText(ord.feeRM)} ＝ 净付 <strong style="color:#171717">${window.PV_PAYOUT_ROUTING.rmText(ord.netRM)}</strong></div>` : ''}
      </div>
      <button type="button" class="luka-icon-btn" id="drw-close-x" aria-label="关闭体检抽屉">${D.ICONS.close}</button>
    </div>

    <div class="luka-drawer-scroll">
      ${window.PV_ADMIN_GROWTH.nameReview(profile, curUid, u.handle)}
      ${drawerMsg ? `<div class="luka-toast" style="margin-bottom:0">${D.esc(drawerMsg)}</div>` : ''}
      ${drawerErr ? `<div class="luka-toast is-err" style="margin-bottom:0">${D.esc(drawerErr)}</div>` : ''}

      <div class="luka-card" style="margin-bottom:0">
        <h3 class="luka-card-title">1. 双轨净入金水位与三桶钱包余额</h3>
        <div class="luka-form-grid luka-form-grid-2" style="margin-bottom:10px;font-size:0.78rem">
          <div>
            <div style="display:flex;justify-content:space-between"><span>法币净入金水位</span><strong class="num">${D.fmtMoney(ud.fiatNet, 'th')} (${fiatPct}%)</strong></div>
            <div class="luka-water-bar"><div class="luka-water-fill" style="width:${fiatPct}%"></div></div>
          </div>
          <div>
            <div style="display:flex;justify-content:space-between"><span>USDT 净入金水位</span><strong class="num">${D.fmtMoney(ud.usdtNet, 'th')} (${usdtPct}%)</strong></div>
            <div class="luka-water-bar"><div class="luka-water-fill" style="width:${usdtPct}%;background:#0F766E"></div></div>
          </div>
        </div>
        <div class="luka-kpi-3" style="margin-bottom:6px">
          <div><div style="font-size:var(--ui-caption, 12px);color:#525252">本金余额</div><strong class="num">${D.fmtMoney(ud.paid, 'th')}</strong></div>
          <div><div style="font-size:var(--ui-caption, 12px);color:#525252">可用赠金</div><strong class="num" style="color:#1E40AF">${D.fmtMoney(ud.free, 'th')}</strong></div>
          <div><div style="font-size:var(--ui-caption, 12px);color:#525252">锁定赠金</div><strong class="num" style="color:#92400E">${D.fmtMoney(ud.locked, 'th')}</strong></div>
        </div>
        <div style="font-size:0.75rem;color:#525252">附属流水指标：累计实付开包金额 <strong class="num" style="color:#166534">${D.fmtMoney(ud.fresh, 'th')}</strong>（用于核验 1 倍有效流水，非钱包余额）</div>
      </div>

      <div class="luka-card" style="margin-bottom:0">
        <h3 class="luka-card-title">2. 用户记录</h3>
        <div class="luka-tab-bar" style="margin-bottom:8px">
          ${[['overview', '概览'], ['cards', '卡牌'], ['draws', '抽卡'], ['deposits', '充值'], ['cashouts', '折现'], ['shipments', '发货']].map(function (t) {
            return `<button type="button" class="luka-tab-btn ${curTab === t[0] ? 'active' : ''}" data-drw-tab="${t[0]}" style="padding:4px 9px;font-size:0.76rem">${t[1]}</button>`;
          }).join('')}
        </div>
        ${renderSubTab(ud)}
      </div>

      <div class="luka-card" style="margin-bottom:0">
        <h3 class="luka-card-title">3. 双维度 24 小时折现累计与命中规则</h3>
        <div style="display:grid;gap:7px;margin-bottom:10px;font-size:0.76rem">
          <div style="display:grid;grid-template-columns:82px repeat(4,minmax(0,1fr));gap:6px;font-size:var(--ui-caption, 12px);color:#6B7280;font-weight:600;padding-bottom:2px;border-bottom:1px solid #F3F4F6"><span>维度</span><span style="text-align:right">此前累计</span><span style="text-align:right">本单费前额</span><span style="text-align:right">计入后</span><span style="text-align:right">复核门槛</span></div>
          <div>
            <div class="num" style="display:grid;grid-template-columns:82px repeat(4,minmax(0,1fr));gap:6px;align-items:baseline"><strong>按用户</strong><span style="text-align:right">${D.fmtMoney(u24Before, 'th')}</span><span style="text-align:right">${D.fmtMoney(curOrdGross, 'th')}</span><strong style="text-align:right">${D.fmtMoney(u24After, 'th')}</strong><span style="text-align:right;color:#525252">${reviewLabel}</span></div>
            <div class="luka-water-bar"><div class="luka-water-fill ${dual && u24After > dual ? 'is-red' : review && u24After > review ? 'is-warn' : ''}" style="width:${u24Pct}%"></div><span class="luka-water-tick" style="left:${ratio}%" title="${reviewLabel} 单人复核门槛"></span></div>
          </div>
          <div>
            <div class="num" style="display:grid;grid-template-columns:82px repeat(4,minmax(0,1fr));gap:6px;align-items:baseline"><strong>按收款目标</strong><span style="text-align:right">${D.fmtMoney(d24Before, 'th')}</span><span style="text-align:right">${D.fmtMoney(curOrdGross, 'th')}</span><strong style="text-align:right">${D.fmtMoney(d24After, 'th')}</strong><span style="text-align:right;color:#525252">${reviewLabel}</span></div>
            <div class="luka-water-bar"><div class="luka-water-fill ${dual && d24After > dual ? 'is-red' : review && d24After > review ? 'is-warn' : ''}" style="width:${d24Pct}%"></div><span class="luka-water-tick" style="left:${ratio}%" title="${reviewLabel} 单人复核门槛"></span></div>
          </div>
          <div style="position:relative;height:18px;font-size:var(--ui-caption, 12px);font-weight:700;margin-top:-2px"><span style="position:absolute;left:${ratio}%;transform:translateX(-50%);color:#92400E;white-space:nowrap">▲ 复核 ${reviewLabel}</span><span style="position:absolute;right:0;color:#171717;white-space:nowrap">双签 ${dualLabel}</span></div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:0.76rem">
          <span>规则命中：</span>
          ${ord && ord.ruleHits && ord.ruleHits.length ? ord.ruleHits.map(function (rk) { return `<span class="l-badge ${rk.indexOf('SYB') >= 0 || rk === 'RC-ID-01' ? 'red' : 'amber'}">${D.esc(ruleZh(rk))}</span>`; }).join('') : '<span class="l-badge green">无高危规则命中</span>'}
          <span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap"><span>关联账号：</span>${(u.linkedUids && u.linkedUids.length) ? u.linkedUids.map(function (lu) { return `<button type="button" class="luka-uid-link mono" data-drw-uid="${D.esc(lu)}">${D.esc(lu)}</button>`; }).join(' ') : '<span style="color:#525252">无关联账号</span>'}</span>
        </div>
      </div>

      ${ord ? `<div class="luka-card" style="margin-bottom:0">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <h3 class="luka-card-title" style="margin:0">4. 折现单明细 · <span class="mono">${D.esc(ord.id)}</span></h3>
          <span class="l-badge ${D.esc(ord.badge || 'gray')}">${D.esc(ordStZh.indexOf(rtZh) >= 0 ? ordStZh : (rtZh + ' · ' + ordStZh))}</span>
        </div>
        <div style="font-size:0.78rem;color:#404040;margin-bottom:6px">
          冻结汇率：<strong class="mono">${D.esc(window.PV_PAYOUT_ROUTING.snapshotText(ord))}</strong> · 折现总额 ${window.PV_PAYOUT_ROUTING.rmText(ord.grossRM)} · 通道费 ${window.PV_PAYOUT_ROUTING.rmText(ord.feeRM)} · <strong>${ord.status==='COMPLETED'?'实付净额':['CANCELLED_UNEXECUTED','REJECTED'].includes(ord.status)?'原报价净额':'应付净额'} ${window.PV_PAYOUT_ROUTING.rmText(ord.netRM)}</strong>
        </div>
        <div style="font-size:var(--ui-caption, 12px);color:#6B7280;margin-bottom:6px">以下金额为 <span class="mono">${D.esc(ord.createdAt || '2026-12-09 01:42')}</span> ICT 下单冻结的 FMV（可能与上方当前 FMV不同）：</div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px">
          ${(ord.cards || []).map(function (c) { return `<span class="l-badge gray risk-card-quote">${D.esc(fmtTitleZh(c.title))}（下单冻结 ${D.fmtMoney(c.valRM, 'th')}）</span>`; }).join('')}
        </div>
        <div style="display:grid;gap:7px">
          ${(ord.payoutLegs || []).map(function (l, idx) {
            const bill=window.PV_PAYOUT_ROUTING.receipt(l,ord), isUnk=l.status==='UNKNOWN', isFail=l.status==='FAILED_CONFIRMED';
            return `<div class="luka-tonal-well" style="padding:9px 11px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:0.78rem">
              <div>
                <strong>第 ${idx + 1} 笔 · ${l.rail === 'USDT' ? 'USDT' : '法币 THB'}</strong> · <span class="mono">${D.esc(l.destMasked)}</span>
                <div class="num" style="color:#525252">${D.esc(bill.gross)} · ${D.esc(bill.feeName)} ${D.esc(bill.fee)} · 净额 ${D.esc(bill.net)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px">
                <span class="l-badge ${l.status === 'PAID' ? 'green' : isUnk ? 'amber' : isFail || l.status === 'HELD' ? 'red' : 'blue'}">${legStZh(l.status)}</span>
                ${isUnk ? `<button type="button" class="luka-btn sm primary" data-drw-reconcile="${idx}">核对回执</button>` : ''}
                ${isFail ? `<button type="button" class="luka-btn sm primary" data-drw-retry="${idx}">重试</button>` : ''}
                ${isFail ? `<button type="button" class="luka-btn sm" data-drw-change="${idx}">更换收款方式</button>` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>
        ${ord.status === 'PENDING_2ND_SIGN' ? `<div style="margin-top:8px;padding:7px 10px;border-radius:7px;background:#DBEAFE;color:#1E40AF;font-size:0.76rem;font-weight:600">双签进度 (1/2)：已由 ${D.esc(ord.signer1 || '管理员-A · YK#7C91')} 初签，等待财务复核-B 异员复签放款。</div>` : ''}
        ${ord.firstDispatchedAt ? `<div style="margin-top:8px;padding:7px 10px;border-radius:7px;background:#FEF3C7;color:#92400E;font-size:0.76rem;font-weight:600">不可逆锁：首笔打款已于 ${D.esc(ord.firstDispatchedAt)} 派发，已禁止「驳回退卡」以防双重兑付。</div>` : ''}
      </div>` : ''}
    </div>

    <div class="luka-drawer-foot">
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        ${ord ? `<span class="l-badge blue mono">${isPendingOrd?'当前审批单':'折现记录'} ${D.esc(ord.id)}</span>` : ''}
        ${unresolved?'请先核对原单各笔结果。':ord && ord.status === 'ON_HOLD' ? `
          <button type="button" class="luka-btn primary" id="drw-act-release">解除挂起 → 转审批队列</button>
        ` : ord && ord.status === 'PENDING_APPROVAL' && isDual ? `
          <button type="button" class="luka-btn primary" id="drw-act-2of2-s1">${D.ICONS.key}<span>① 管理员-A 初签 · ${window.PV_PAYOUT_ROUTING.rmText(ord.netRM)}</span></button>
        ` : ord && ord.status === 'PENDING_2ND_SIGN' ? `
          <button type="button" class="luka-btn primary" id="drw-act-2of2-s2">${D.ICONS.key}<span>② 复签放款 ${window.PV_PAYOUT_ROUTING.rmText(ord.netRM)}</span></button>
          <button type="button" class="luka-btn sm" id="drw-act-dup">模拟同人双签</button>
        ` : ord && ord.status === 'PENDING_APPROVAL' ? `
          <button type="button" class="luka-btn primary" id="drw-act-1of1">批准放款 ${window.PV_PAYOUT_ROUTING.rmText(ord.netRM)}</button>
        ` : ''}
        ${ord && (ord.status === 'PENDING_APPROVAL' || ord.status === 'PENDING_2ND_SIGN') ? '<button type="button" class="luka-btn" id="drw-act-hold">挂起本单</button>' : ''}
        ${canReject ? `
          <button type="button" class="luka-btn danger" id="drw-act-reject">驳回退卡</button>
        ` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:6px;padding-left:10px;border-left:1px solid #E5E5E5">
        <span style="font-size:var(--ui-caption, 12px);color:#6B7280">账号管控</span>
        <button type="button" class="luka-btn ${u.frozen ? 'primary' : 'danger-ghost'}" id="drw-act-freeze">${u.frozen ? '解冻账号' : '冻结账号'}</button>
      </div>
    </div>`;

    bd.classList.remove('hidden'); let focusTarget = focusTab ? body.querySelector('[data-drw-tab="' + focusTab + '"]') : focusOrder ? body.querySelector('[data-drw-pickord="' + focusOrder + '"]') : focusUid ? body.querySelector('[data-drw-uid="' + focusUid + '"]') : null; if (!focusTarget) focusTarget = body.querySelector('[data-drw-tab="' + curTab + '"]'); if (focusTarget) focusTarget.focus({ preventScroll: true }); const after = body.querySelector('.luka-drawer-scroll'); if (after) after.scrollTop = scrollTop; const tabAfter = body.querySelector('.luka-tab-bar'); if (tabAfter) tabAfter.scrollLeft = tabScrollLeft;
    document.getElementById('drw-close-x').onclick = close;
    window.PV_ADMIN_GROWTH.bindNameReview(body, profile, () => {
      const ok = names.hideHandle(lastState, u.uid, profile.revision);
      drawerErr = ok ? '' : '未屏蔽。请核对最新昵称和权限后重试。';
      drawerMsg = ok ? '已屏蔽违规昵称。' : '';
      if (ok && lastRerender) lastRerender();
      render();
    });
    body.querySelectorAll('[data-drw-tab]').forEach(function (b) { b.onclick = function () { curTab = b.getAttribute('data-drw-tab'); render(); }; });
    if(lastState?.adminLang && lastState.adminLang!=='zh-Hans')window.PV_I18N_CONTENT.localizeAdminDom(body,lastState.adminLang);
    body.querySelectorAll('[data-drw-uid]').forEach(function (b) { b.onclick = function () { curUid = b.getAttribute('data-drw-uid'); curOrderId = ''; curTab = 'overview'; drawerMsg = ''; drawerErr = ''; render(); }; });
    body.querySelectorAll('[data-drw-pickord]').forEach(function (b) { b.onclick = function () { curOrderId = b.getAttribute('data-drw-pickord'); drawerMsg = ''; drawerErr = ''; render(); }; });
    body.querySelectorAll('[data-drw-reconcile]').forEach(function (b) {
      b.onclick = function () {
        const res = L.reconcileUnknownLegs(curOrderId, lastState);
        if (res && res.ok === false) { drawerMsg = ''; drawerErr = `核对回执失败 (${res.err})！`; render(); return; }
        drawerErr = '';
        drawerMsg = res && res.outcome === 'PAID'
          ? '核对回执完成：已有终态证据，leg 已入账。'
          : res && res.outcome === 'FAILED_CONFIRMED'
            ? '核对回执完成：已有失败终态证据，现可按角色执行重试。'
            : '对账扫描完成：未取得终态证据，仍为 UNKNOWN；不可重试或改路由。';
        if (lastRerender) lastRerender(); render();
      };
    });
    window.PV_PAYOUT_RECOVERY.bind(body,curOrderId,lastState,res=>{
      drawerMsg = res?.requested ? '已发起更换请求。用户确认后才能双签。' : res?.ok ? '已提交，等待付款回执。' : '';
      drawerErr = res?.ok ? '' : '金额、账户或审批状态已变化，请重新核对。';
      if (lastRerender) lastRerender(); render();
    });
    const b1 = document.getElementById('drw-act-1of1'), b2s1 = document.getElementById('drw-act-2of2-s1'), b2s2 = document.getElementById('drw-act-2of2-s2');
    const bRel = document.getElementById('drw-act-release'), bHold = document.getElementById('drw-act-hold'), bDup = document.getElementById('drw-act-dup'), bRej = document.getElementById('drw-act-reject'), bFrz = document.getElementById('drw-act-freeze');
    if (b1) b1.onclick = function () {
      const res = L.approveCashout(curOrderId, lastState, { signer1: '管理员-A · YK#7C91' });
      if (!res || !res.ok) { drawerMsg = ''; drawerErr = `审批失败 (${res && res.err || 'INVALID_STATE'})！`; render(); return; }
      drawerErr = ''; drawerMsg = `折现单 ${curOrderId} 已 1/1 批准放款，储备水位与消费端状态已实时同步！`;
      if (lastRerender) lastRerender(); render();
    };
    if (b2s1) b2s1.onclick = function () {
      const res = L.approveCashout(curOrderId, lastState, { signer1: '管理员-A · YK#7C91' });
      if (!res || !res.ok) { drawerMsg = ''; drawerErr = `初签失败 (${res && res.err || 'INVALID_STATE'})！`; render(); return; }
      drawerErr = ''; drawerMsg = `① 管理员-A (YK#7C91) 初签 (1/2) 完成 -> ${curOrderId} 已进入 PENDING_2ND_SIGN，等待财务复核-B 异员复签！`;
      if (lastRerender) lastRerender(); render();
    };
    if (b2s2) b2s2.onclick = function () {
      const res = L.approveCashout(curOrderId, lastState, { signer2: '财务复核-B · YK#9D42' });
      if (!res || !res.ok) { drawerMsg = ''; drawerErr = `异员双签失败 (${res && res.err || 'INVALID_STATE'})！`; render(); return; }
      drawerErr = ''; drawerMsg = `② 财务复核-B (YK#9D42) 异员双签 (2/2) 通过 -> ${curOrderId} 已原子放款并释放占库配额！`;
      if (lastRerender) lastRerender(); render();
    };
    if (bRel) bRel.onclick = function () {
      const res = L.releaseHold(curOrderId, lastState);
      if (!res || !res.ok) { drawerMsg = ''; drawerErr = `解除挂起失败 (${res && res.err || 'INVALID_STATE'})！`; render(); return; }
      drawerErr = ''; drawerMsg = `已解除 ON_HOLD 挂起 -> ${curOrderId} 已转入审批队列 (PENDING_APPROVAL · ${res.routing || '1/1'})，请继续执行审批！`;
      if (lastRerender) lastRerender(); render();
    };
    if (bDup) bDup.onclick = function () {
      const sameSigner = (ord && ord.signer1) || '管理员-A · YK#7C91';
      const res = L.approveCashout(curOrderId, lastState, { signer2: sameSigner });
      drawerMsg = ''; drawerErr = `403 COSIGN_DISTINCT_SIGNERS_REQUIRED (${res && res.err || 'DISTINCT_SECOND_SIGNER_REQUIRED'})：禁止同一管理员证书 (${sameSigner}) 完成 2/2 硬件双签！`;
      render();
    };
    if (bHold && ord) bHold.onclick = function () {
      const dlg = document.getElementById('luka-dialog-backdrop'), dBody = document.getElementById('luka-dialog-body');
      if (!dlg || !dBody) return;
      dBody.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0;font-size:1.05rem">挂起折现单 · ${D.esc(ord.id)}</h2><button type="button" class="luka-icon-btn" id="hld-x">${D.ICONS.close}</button></div><label style="display:grid;gap:5px;font-size:0.82rem;margin-bottom:10px">挂起原因（仅挂起本单，不冻结账号）<input type="text" class="luka-input" id="hld-rsn" placeholder="如：需补充核验同收款卡历史流水"></label><div class="luka-field-err" id="hld-err" style="min-height:18px;margin-bottom:8px"></div><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="luka-btn" id="hld-can">取消</button><button type="button" class="luka-btn primary" id="hld-ok">确认挂起</button></div>`;
      dlg.classList.remove('hidden');
      document.getElementById('hld-x').onclick = document.getElementById('hld-can').onclick = function () { dlg.classList.add('hidden'); };
      document.getElementById('hld-ok').onclick = function () { const rsn = String((document.getElementById('hld-rsn') || {}).value || '').trim(); if (!rsn) { document.getElementById('hld-err').textContent = '请填写挂起原因。'; return; } ord.status = 'ON_HOLD'; ord.badge = 'red'; ord.holdReason = rsn; (ord.payoutLegs || []).forEach(function (l) { if (l.status === 'PENDING') l.status = 'HELD'; }); dlg.classList.add('hidden'); drawerErr = ''; drawerMsg = `折现单 ${ord.id} 已挂起（${rsn}），卡牌与额度保持占用，账号未冻结。`; if (lastRerender) lastRerender(); render(); };
    };
    if (bRej) bRej.onclick = function () {
      const res = L.rejectCashout(curOrderId, '风控体检驳回退卡');
      if (!res.ok) { drawerErr = `驳回被拦截 (${res.err})：首笔 leg 已派发不可退卡！`; render(); return; }
      drawerErr = ''; drawerMsg = `折现单 ${curOrderId} 已驳回，原卡牌已退回消费端「My Vault」！`;
      if (lastRerender) lastRerender(); render();
    };
    if (bFrz) bFrz.onclick = function () {
      const nowFrozen = L.toggleFreezeUser(curUid, lastState);
      drawerErr = ''; drawerMsg = `账号 ${curUid} 已${nowFrozen ? '冻结（消费端开包与折现已立即锁定）' : '解冻（消费端恢复交易权限）'}！`;
      if (lastRerender) lastRerender(); render();
    };
  }

  function open(uid, orderId, state, rerender) {
    curUid = uid || 'USR-7F3A91'; curOrderId = orderId || ''; curTab = 'overview';
    drawerMsg = ''; drawerErr = ''; lastState = state; lastRerender = rerender;
    render();
    const recovery = document.querySelector('#luka-drawer-body [data-drw-retry]');
    if (recovery) requestAnimationFrame(()=>recovery.scrollIntoView({block:'center',behavior:'instant'}));
  }

  return { open: open, close: close };
})();

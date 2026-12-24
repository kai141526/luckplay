// V10.8 页面 ⑤ 商城折现审批队列（反无脑放款横幅 · Reconcile 超时对账 · 2-Leg 水线状态 · 逐单拉起风控体检抽屉）
window.PV_ADMIN_CASHOUTS = (function () {
  const D = window.PV_DATA;
  const L = window.PV_LEDGER;

  function hasUnknownLeg(r) {
    return (r.payoutLegs || []).some(function (l) { return l.status === 'UNKNOWN'; });
  }
  function hasRetryableLeg(r) {
    return (r.payoutLegs || []).some(function (l) { return l.status === 'FAILED_CONFIRMED'; });
  }

  function statusLabel(r) {
    if (r.status === 'COMPLETED') return '已完成';
    if (r.status === 'ON_HOLD') return '已挂起';
    if (r.status === 'PENDING_2ND_SIGN') return '待第二人复签（1/2）';
    if (r.status === 'PARTIALLY_PAID') return hasUnknownLeg(r) ? '部分到账 · 待核对' : (hasRetryableLeg(r) ? '部分到账 · 可重试' : '部分到账');
    if (r.status === 'DISPATCHING') return hasUnknownLeg(r) ? '结果待确认' : (hasRetryableLeg(r) ? '已确认失败 · 可重试' : '派发中');
    if (r.status === 'REJECTED') return '已驳回退卡';
    if (r.status === 'CANCELLED_UNEXECUTED') return '玩家已撤回';
    return r.routing === '2/2' ? '待首人签核（0/2）' : '待单人复核';
  }
  function legStatusZh(s) {
    return s==='CANCELLED'?'已取消，已释放':s === 'PAID' ? '已入账' : s === 'HELD' ? '已挂起' : s === 'UNKNOWN' ? '结果待确认' : s === 'FAILED_CONFIRMED' ? '已确认失败' : s === 'FAILED' ? '历史失败（不可重试）' : '待处理';
  }
  function ruleReasonZh(rk) {
    const map = { 'RC-PAY-01': '单笔大额复核', 'RC-PAY-02': '大额须双人签核', 'RC-RAIL-05': '流水低于 1 倍 · 人工复核', 'RC-ID-01': '确认女巫簇 · 需双签', 'RC-SYB-01': '确认女巫簇 · 需双签', 'RC-FIN-03': '链上回执超时' };
    return map[rk] || rk;
  }

  function renderCashouts(byScope, state) {
    const allRows = byScope(D.SELLBACK_ROWS);
    const tab = state.cashTab || 'all';
    const pendRows = allRows.filter(function (r) { return r.status === 'PENDING_APPROVAL' || r.status === 'PENDING_2ND_SIGN'; });
    const holdRows = allRows.filter(function (r) { return r.status === 'ON_HOLD'; });
    const unkRows = allRows.filter(function (r) { return hasUnknownLeg(r); });
    const doneRows = allRows.filter(function (r) { return r.status === 'COMPLETED'; });
    const pendSum = pendRows.reduce(function (s, r) { return s + (Number(r.netRM) || 0); }, 0);
    const doneSum = doneRows.reduce(function (s, r) { return s + (Number(r.netRM) || 0); }, 0);

    const sybilPending = allRows.filter(function (r) {
      if (r.status === 'COMPLETED' || r.status === 'REJECTED' || r.status === 'CANCELLED_UNEXECUTED') return false;
      const u = D.USER_PROFILES.find(function (x) { return x.uid === r.uid; });
      return (u && u.sybil === 'SYBIL_CONFIRMED') || r.holdReason === 'SYBIL_CONFIRMED';
    });

    const rows = allRows.filter(function (r) {
      if (tab === 'pending') return r.status === 'PENDING_APPROVAL' || r.status === 'PENDING_2ND_SIGN';
      if (tab === 'hold') return r.status === 'ON_HOLD';
      if (tab === 'unknown') return hasUnknownLeg(r);
      if (tab === 'done') return r.status === 'COMPLETED';
      return true;
    });

    return `<div class="luka-page-head">
      <div>
        <h1>折现审批队列</h1>
        <p>原型仅演示审批、对账和账单状态；不发真实款。</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="l-badge blue">命中规则须人工复核</span>
        <button type="button" class="luka-btn primary" id="csh-reconcile-btn">超时回执对账扫描</button>
      </div>
    </div>

    ${sybilPending.length ? `<div class="luka-toast is-err" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <span><strong>高危关联预警：</strong><strong>${sybilPending.length}</strong> 笔折现申请已因关联风险挂起（${sybilPending.map(function (x) { return D.esc(x.id); }).join('、')}）。</span>
      <button type="button" class="luka-btn sm danger" data-open-risk="${D.esc(sybilPending[0].uid)}|${D.esc(sybilPending[0].id)}">查看 ${D.esc(sybilPending[0].id)} 挂起原因</button>
    </div>` : ''}

    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}

    <div class="luka-kpi-3 luka-kpi-4">
      <div><div style="font-size:0.76rem;color:#525252">待审批队列</div><div class="num" style="font-size:1.18rem;font-weight:700;color:#9A3412">${pendRows.length} 笔 · ${D.fmtMoney(pendSum, 'th')}</div></div>
      <div><div style="font-size:0.76rem;color:#525252">已挂起（熔断 / 风控）</div><div class="num" style="font-size:1.18rem;font-weight:700;color:#991B1B">${holdRows.length} 笔</div></div>
      <div><div style="font-size:0.76rem;color:#525252">结果待确认（回执超时）</div><div class="num" style="font-size:1.18rem;font-weight:700;color:#92400E">${unkRows.length} 笔</div></div>
      <div><div style="font-size:0.76rem;color:#525252">已完成整单净付合计</div><div class="num" style="font-size:1.18rem;font-weight:700;color:#166534">${doneRows.length} 笔 · ${D.fmtMoney(doneSum, 'th')}</div></div>
    </div>

    <div class="luka-tab-bar" role="tablist">
      ${[['all', '全部 (' + allRows.length + ')'], ['pending', '待审批 (' + pendRows.length + ')'], ['hold', '已挂起 (' + holdRows.length + ')'], ['unknown', '结果待确认 (' + unkRows.length + ')'], ['done', '已完成 (' + doneRows.length + ')']].map(function (t) {
        return `<button type="button" class="luka-tab-btn ${tab === t[0] ? 'active' : ''}" data-cash-tab="${t[0]}">${t[1]}</button>`;
      }).join('')}
    </div>

    <div class="luka-card" style="padding:0">
      <div class="luka-table-wrap"><table class="luka-table payout-table">
        <thead><tr><th>折现单号 / 冻结汇率</th><th style="white-space:nowrap">匿名 UID</th><th style="min-width:190px">合并卡牌与净额</th><th>各通道打款状态</th><th>命中规则</th><th>整单状态</th><th>操作</th></tr></thead>
        <tbody>${rows.length === 0 ? '<tr><td colspan="7" style="text-align:center;color:#525252;padding:20px">当前筛选状态下暂无折现记录。</td></tr>' : rows.map(function (r) {
          const cards = r.cards || [];
          const firstTitle = cards[0] ? cards[0].title : (r.item || 'TCG Card');
          const safeTitleHtml = D.esc(firstTitle).replace(/\s+(#\d+)/g, '&nbsp;$1');
          const legsHtml = (r.payoutLegs || []).map(function (l) {
            const lc = l.status === 'PAID' ? 'green' : (l.status === 'UNKNOWN' || l.status === 'FAILED_CONFIRMED') ? 'amber' : l.status === 'HELD' ? 'red' : 'blue';
            const bill=window.PV_PAYOUT_ROUTING.receipt(l,r);
            return `<div class="payout-part"><span class="l-badge ${lc}">${D.esc(bill.method)} · ${legStatusZh(l.status)}</span>
              <div class="num">${bill.gross==='—'||bill.fee==='—'?'明细未记录':D.esc(bill.gross)+' − '+D.esc(bill.fee)} <strong>→ ${D.esc(bill.net)}</strong></div></div>`;
          }).join(' ');
          const rulesHtml = (r.ruleHits && r.ruleHits.length) ? r.ruleHits.map(function (rk) { return `<span class="l-badge ${rk.indexOf('SYB') >= 0 || rk === 'RC-ID-01' ? 'red' : 'gray'}">${D.esc(ruleReasonZh(rk))}</span>`; }).join(' ') : '<span class="l-badge green">自动放行</span>';
          const isHeld = r.status === 'ON_HOLD', isUnk = hasUnknownLeg(r), isRetryable = hasRetryableLeg(r);
          const isAct = r.status === 'PENDING_APPROVAL' || r.status === 'PENDING_2ND_SIGN' || isHeld || isUnk || isRetryable;
          const actTxt = isHeld ? '查看挂起原因' : (isUnk ? '核对付款回执' : (isRetryable ? '处理已确认失败' : (isAct ? '审核此单' : '查看记录')));
          return `<tr>
            <td style="white-space:nowrap"><div class="mono"><strong>${D.esc(r.id)}</strong></div><div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(window.PV_PAYOUT_ROUTING.snapshotText(r))}</div>${r.createdAt ? `<div style="font-size:var(--ui-caption, 12px);color:#6B7280">${D.esc(r.createdAt.slice(5))} ICT</div>` : ''}</td>
            <td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" style="white-space:nowrap" data-open-risk="${D.esc(r.uid)}|${D.esc(r.id)}">${D.esc(r.uid)}</button><div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(r.handle || '')}</div></td>
            <td><strong>${safeTitleHtml}</strong>${cards.length > 1 ? ` <span class="l-badge gray">+${cards.length - 1} 张</span>` : ''}<div class="num luka-num-nowrap" style="font-size:0.78rem;color:${r.status === 'COMPLETED' ? '#166534' : '#404040'};font-weight:700">${r.status==='COMPLETED'?'实付净额':['CANCELLED_UNEXECUTED','REJECTED'].includes(r.status)?'原报价净额':'应付净额'} ${window.PV_PAYOUT_ROUTING.rmText(r.netRM)}</div>
              <span class="payout-cost">${['CANCELLED_UNEXECUTED','REJECTED'].includes(r.status)?'原报价费用':'费用合计'} ${window.PV_PAYOUT_ROUTING.rmText(r.feeRM)}</span></td>
            <td><div style="display:flex;flex-wrap:wrap;gap:4px">${legsHtml}</div></td>
            <td><div style="display:flex;flex-wrap:wrap;gap:4px">${rulesHtml}</div></td>
            <td><span class="l-badge ${D.esc(r.badge || 'gray')}">${D.esc(statusLabel(r))}</span></td>
            <td style="white-space:nowrap"><button type="button" class="luka-btn sm ${isAct && !isHeld ? 'primary' : ''}" data-open-risk="${D.esc(r.uid)}|${D.esc(r.id)}">${actTxt}</button></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function bindEvents(mount, state, rerender) {
    mount.querySelectorAll('[data-cash-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.cashTab = b.getAttribute('data-cash-tab'); rerender(); });
    });
    const recB = document.getElementById('csh-reconcile-btn');
    if (recB) recB.addEventListener('click', function () {
      const n = L && L.reconcileUnknownLegs ? L.reconcileUnknownLegs() : 0;
      state.opsToastType = n > 0 ? '' : 'info';
      state.opsToast = n > 0
        ? `Reconcile 对账完成：${n} 条 leg 已取得终态证据并更新。`
        : 'Reconcile 对账扫描完成：未取得终态证据，UNKNOWN 仍待确认，不能重试或改路由。';
      rerender();
    });
  }

  return { renderCashouts: renderCashouts, bindEvents: bindEvents };
})();

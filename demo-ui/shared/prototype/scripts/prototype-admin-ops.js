// V10.8 页面 ⑦ 待买清单（先挂后采两步履约 · 1440px 零裁剪紧凑操作列 · 逐单追加授权）& 页面 ⑧ 发货工作台（2-Tab · 可折叠运费条 · Zone 4 盲打单与 COGS/运费回写财务）
window.PV_ADMIN_OPS = (function () {
  const D = window.PV_DATA;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  function nowStr() { return new Date().toISOString().slice(0, 16).replace('T', ' '); }
  const isGradedTarget = function (target) { return /^(PSA|BGS|CGC|ARS|TAG|SGC)\b/i.test(String(target || '')); };
  function lineId(item) { return item && (item.vaultItemId || item.itemId || item.id) || ''; }
  function rowLineId(row) { return row && (row.vaultItemId || row.itemId) || ''; }
  function findParcelLine(items, row) {
    const lines = (items || []).filter(function (it) { return it && it.status !== 'CANCELLED_FALLBACK'; });
    const id = rowLineId(row);
    if (id) {
      const exact = lines.filter(function (it) { return lineId(it) === id; });
      if (exact.length === 1) return exact[0];
      if (exact.length || lines.some(function (it) { return lineId(it); })) return null;
    }
    const equivalent = lines.filter(function (it) {
      return row.skuId && it.skuId ? row.skuId === it.skuId : (!row.skuId && it.title === row.title) || (!it.skuId && it.title === row.title);
    });
    return equivalent.length === 1 ? equivalent[0] : null;
  }
  function findProcurement(id, source) {
    const parcelId = source && source.getAttribute('data-proc-parcel'), uid = source && source.getAttribute('data-proc-uid');
    return D.PROCUREMENT_ORDERS.find(function (x) { return x.id === id && (!parcelId || x.parcelId === parcelId) && (!uid || x.uid === uid); });
  }
  const procAttrs = function (r) { return `data-proc-parcel="${D.esc(r.parcelId)}" data-proc-uid="${D.esc(r.uid)}"`; };
  const PAYMENT_DEMOS = [
    {badge: 'green', title: '已支付', note: '30 分钟窗口内到账，正常履约'},
    {badge: 'amber', title: '未知支付', note: '保留卡和券，核对原单'},
    {badge: 'red', title: '逾期未付', note: '卡退回藏品库，迟到款原路退回'}
  ];


  const { budgetText } = window.PV_BUDGET_LANGUAGE;
  const openBudget = window.PV_BUDGET_DIALOG(nowStr, recordProcurementPaidOnce);

  function renderProcurement(byScope, state) {
    const tab = state.procTab || 'active', all = byScope(D.PROCUREMENT_ORDERS);
    const activeRows = all.filter(p=>['TO_BUY','BOUGHT','WAITING_CHOICE','REPLACEMENT_REQUESTED'].includes(p.status));
    const doneRows = all.filter(function (p) { return p.status === 'ARRIVED_VERIFIED' || ['FALLBACK_REFUNDED','FALLBACK_REFUND_PENDING'].includes(p.status); });
    const rows = tab === 'active' ? activeRows : doneRows;
    return `<div class="luka-page-head">
      <div><h1>采购清单</h1><p>采购后送主仓验级，再按原包裹合箱发货。</p></div>
      <button type="button" class="luka-btn" id="proc-export-csv">${D.ICONS.download}<span>导出采购单 CSV</span></button>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <div class="luka-tab-bar" role="tablist">
      <button type="button" class="luka-tab-btn ${tab === 'active' ? 'active' : ''}" data-proc-tab="active">待采购与待到仓 (${activeRows.length})</button>
      <button type="button" class="luka-tab-btn ${tab === 'done' ? 'active' : ''}" data-proc-tab="done">已到仓结单 (${doneRows.length})</button>
    </div>
    <div class="luka-card" style="padding:0">
      <style>
      @media(max-width:760px){
        #admin-app .procurement-grid table.luka-table{display:block!important;min-width:0!important;width:100%!important}
        #admin-app .procurement-grid thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
        #admin-app .procurement-grid tbody{display:block}
        #admin-app .procurement-grid tbody tr{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:10px;padding:16px;border-bottom:1px solid #ddd}
        #admin-app .procurement-grid tbody tr td{display:block;padding:0!important;border:0;white-space:normal!important;text-align:left!important;min-width:0;width:auto!important;overflow-wrap:anywhere;grid-column:1/-1}
        #admin-app .procurement-grid tbody tr td:first-child{grid-column:1;grid-row:1}
        #admin-app .procurement-grid tbody tr td:nth-child(5){grid-column:2;grid-row:1}
        #admin-app .procurement-grid tbody tr td:nth-child(4):has(>span:only-child){display:none}
        #admin-app .procurement-grid [data-proc-budget]{width:100%;min-height:40px}
      }
    </style>
    <div class="luka-table-wrap procurement-grid"><table class="luka-table">
        <thead><tr><th>采购单号 / 包裹号 / 用户编号</th><th>目标卡牌与评级</th><th style="text-align:right">预算上限与 FMV</th><th style="text-align:right">实采成本</th><th>状态</th><th style="width:280px">两步履约作业</th></tr></thead>
        <tbody>${rows.length === 0 ? '<tr><td colspan="6" style="text-align:center;color:#525252;padding:18px">当前队列暂无采购记录。</td></tr>' : rows.map(function (r) {
          const graded = isGradedTarget(r.gradeTarget), attrs = procAttrs(r);
          const stBadge = r.status==='WAITING_CHOICE' ? '<span class="l-badge amber">待玩家选择</span>'
            : r.status==='REPLACEMENT_REQUESTED'?'<span class="l-badge blue">待核对替代</span>'
            : r.status === 'TO_BUY'
            ? '<span class="l-badge orange">'+D.esc(budgetText(r._budgetLabel||'待采购',state.adminLang))+'</span>'
            : r.status === 'BOUGHT'
              ? '<span class="l-badge blue">待到仓</span>'
              : ['FALLBACK_REFUNDED','FALLBACK_REFUND_PENDING'].includes(r.status)
                ? '<span class="l-badge red">已登记缺货</span>'
                : '<span class="l-badge green">已验收入仓</span>';
          let actHtml = `<div style="font-size:0.75rem;color:#166534">${D.esc(r.resolution || '已完成')}</div>`;
          if (r.status === 'TO_BUY') {
            actHtml = `<button type="button" class="luka-btn sm primary" data-proc-budget="${D.esc(r.id)}" ${attrs}>${D.esc(budgetText(r._budgetLabel?'查看采购详情':'报价与采购授权',state.adminLang))}</button>`;
          } else if (r.status === 'BOUGHT') {
            const draftCert = r._draftCert !== undefined ? r._draftCert : (r.certNo || '');
            const canArr = graded ? /^\d{6,10}$/.test(String(draftCert).trim()) && !!r._draftChk : !!r._draftChk;
            const certField = graded ? `<input type="text" class="luka-input mono ${r._certErr ? 'is-err' : ''}" data-proc-cert="${D.esc(r.id)}" placeholder="6-10位证号" value="${D.esc(draftCert)}" style="width:104px;height:28px">` : '<span class="luka-field-hint">裸卡：仅核对 SKU、品相、数量</span>';
            const sealed=LP_CAPACITY.label('zh-Hans',r.reviewSpec?.unit);
            const verifyText = sealed ? '已核对 '+sealed+'的货号、版次、数量和原封完好' : graded ? `已核对 ${D.esc(r.gradeTarget)} 评级与证号` : '已核对 SKU、品相、数量';
            const hint = sealed?'错货或破封请隔离，不可入仓。':graded ? `填写 6–10 位证号，并核对 ${D.esc(r.gradeTarget)} 评级后可入仓` : '无需证号；核对 SKU、品相、数量后可入仓';
            actHtml = `<div class="luka-proc-act"><div class="luka-proc-row">${certField.replace('data-proc-cert=', `${attrs} data-proc-cert=`)}<label style="display:inline-flex;align-items:center;gap:4px;font-size:var(--ui-caption, 12px);cursor:pointer;white-space:nowrap"><input type="checkbox" data-proc-chk="${D.esc(r.id)}" ${attrs} ${r._draftChk ? 'checked' : ''}><span>${verifyText}</span></label></div>${r._certErr ? `<div class="luka-field-err">${D.esc(r._certErr)}</div>` : (!canArr ? `<div class="luka-field-hint">${hint}</div>` : '')}<div class="luka-proc-row"><button type="button" class="luka-btn sm primary" data-proc-arrive="${D.esc(r.id)}" ${attrs} ${canArr ? '' : 'disabled'}>② 到仓验收</button></div></div>`;
          }
          return `<tr><td style="white-space:nowrap"><div class="mono"><strong>${D.esc(r.id)}</strong></div><div class="mono" style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(r.parcelId)}</div><button type="button" class="luka-uid-link mono" style="font-size:var(--ui-caption, 12px)" data-open-risk="${D.esc(r.uid)}">${D.esc(r.uid)}</button></td><td><strong>${D.esc(r.title)}</strong><div style="margin-top:3px;display:flex;gap:5px;flex-wrap:wrap"><span class="l-badge gray">${D.esc(r.gradeTarget)}</span>${r.slaHoursLeft > 0 ? `<span class="l-badge ${r.slaHoursLeft <= 24 ? 'red' : 'amber'}">采购 SLA 剩余 ${r.slaHoursLeft} 小时</span>` : ''}</div></td><td class="num luka-num-nowrap" style="text-align:right"><strong style="color:#171717">预算上限 ${D.fmtMoney(r.cMaxRM, 'th')}</strong><div style="font-size:var(--ui-caption, 12px);color:#525252;margin-top:2px">当前 FMV ${D.fmtMoney(r.liveMarketRM, 'th')}${r.liveMarketRM > r.cMaxRM ? ' <span class="l-badge amber">FMV 超预算</span>' : ''}</div></td><td class="num luka-num-nowrap" style="text-align:right">${r.actualCostRM > 0 ? '<strong>实采 ' + D.fmtMoney(r.actualCostRM, 'th') + '</strong>' : '<span style="color:#737373">—</span>'}</td><td>${stBadge}</td><td>${actHtml}</td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function renderShipments(byScope, state) {
    const tab = state.shipTab || 'pending';
    const all = byScope(D.SHIPMENT_ROWS);
    const pendRows = all.filter(function (s) { return s.status !== 'DISPATCHED' && !['CANCELLED_REFUNDED','CANCELLED_REFUND_PENDING'].includes(s.status); });
    const dispRows = all.filter(function (s) { return s.status === 'DISPATCHED' || ['CANCELLED_REFUNDED','CANCELLED_REFUND_PENDING'].includes(s.status); });
    const rows = tab === 'pending' ? pendRows : dispRows;

    return `<div class="luka-page-head">
      <div>
        <h1>发货工作台</h1>
      </div>
      <span class="l-badge green">收件信息已加密隐藏</span>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}

    <details class="luka-collapse">
      <summary>
        <span>运费、保价与发货期限</span>
        <span aria-hidden="true">⌄</span>
      </summary>
      <div class="luka-collapse-body">
        ${LP_DELIVERY.rates(state)}
      </div>
    </details>
    <div class="luka-card" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 12px"><strong>支付状态说明</strong>${PAYMENT_DEMOS.map(function (d) { return `<span class="l-badge ${d.badge}">${d.title}</span><span style="font-size:0.75rem;color:#525252">${d.note}</span>`; }).join('')}</div>

    <div class="luka-tab-bar" role="tablist">
      <button type="button" class="luka-tab-btn ${tab === 'pending' ? 'active' : ''}" data-ship-tab="pending">待发货包裹 (${pendRows.length})</button>
      <button type="button" class="luka-tab-btn ${tab === 'dispatched' ? 'active' : ''}" data-ship-tab="dispatched">已发货 / 已退单 (${dispRows.length})</button>
    </div>

    <div class="luka-card" style="padding:0">
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>包裹号 / 发货凭证</th><th>用户编号 / 脱敏昵称</th><th>区域与格数</th><th>内含商品</th><th style="text-align:right">玩家实付</th><th>货齐状态</th><th>操作</th></tr></thead>
        <tbody>${rows.length === 0 ? '<tr><td colspan="7" style="text-align:center;color:#525252;padding:18px">当前标签暂无包裹。</td></tr>' : rows.map(function (p) {
          const linkedProcs = D.PROCUREMENT_ORDERS.filter(function (pr) { return pr.parcelId === p.id && pr.uid === p.uid && (pr.status === 'TO_BUY' || pr.status === 'BOUGHT'); });
          const activeItems = (p.items || []).filter(function (it) { return it && it.status !== 'CANCELLED_FALLBACK'; });
          const allItemsReady = activeItems.length > 0 && activeItems.every(function (it) { return it.ready === true; });
          const onlyInTransit = p.status === 'WAITING_BUY' && linkedProcs.length > 0 && linkedProcs.every(function (pr) { return pr.status === 'BOUGHT'; });
          const canDispatch = p.status === 'READY_TO_SHIP' && allItemsReady&&LP_DELIVERY.verifiedForShop(p);
          const stHtml = p.awaitingChoices?.length?'<span class="l-badge amber">待玩家选择</span>':p.status === 'DISPATCHED'
            ? `<span class="l-badge green">已发运 · ${D.esc(p.trackingNo)}</span><div style="font-size:var(--ui-caption, 12px);color:#525252" class="num">实付运费 ${D.fmtMoney(p.actualCarrierCostRM || 0, 'th')} · 卡牌成本 ${D.fmtMoney(p.cogsRM || 0, 'th')}</div>`
            : ['CANCELLED_REFUNDED','CANCELLED_REFUND_PENDING'].includes(p.status)
            ? '<span class="l-badge red">已取消 · 退款处理中</span>'
            : canDispatch
            ? '<span class="l-badge green">齐货可发</span>'
            : p.status === 'READY_TO_SHIP'
            ? '<span class="l-badge amber">待核对货齐 · 禁止发运</span>'
            : onlyInTransit
            ? `<span class="l-badge blue">待到仓（${p.pendingProcCount || linkedProcs.length}）</span>`
            : `<span class="l-badge amber">待采购（${p.pendingProcCount || 1}）</span>`;
          const actBtn = p.status === 'WAITING_BUY'
            ? `<button type="button" class="luka-btn sm" data-goto="ful-procurement">${onlyInTransit ? '前往验级入仓 →' : '处理待采购卡牌 →'}</button>`
            : canDispatch
            ? `<button type="button" class="luka-btn sm primary" data-ship-open="${D.esc(p.id)}" data-ship-uid="${D.esc(p.uid)}">打印面单并发运</button>`
            : p.status === 'READY_TO_SHIP'
            ? '<span style="font-size:0.75rem;color:#92400E;font-weight:600">未齐货，不能发运</span>'
            : ['CANCELLED_REFUNDED','CANCELLED_REFUND_PENDING'].includes(p.status)
            ? '<span style="font-size:0.75rem;color:#991B1B;font-weight:600">已阻断发运 · 退款处理中</span>'
            : `<span style="font-size:0.75rem;color:#525252">${D.esc(p.carrier || '—')}</span>`;
          return `<tr>
            <td style="white-space:nowrap"><div class="mono"><strong>${D.esc(p.id)}</strong></div><div class="mono" style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(p.shpRef)}</div></td>
            <td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(p.uid)}">${D.esc(p.uid)}</button><div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(p.handle || '')}</div></td>
            <td style="white-space:nowrap"><strong>${D.esc(p.zone||'—')}</strong><div class="num" style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(LP_CAPACITY.summary(state.adminLang||'zh-Hans',p.slotsUsed,p.unitsUsed||0))}</div></td>
            <td>${(p.items || []).map(function (it) { return it.status === 'CANCELLED_FALLBACK' ? `<div style="font-size:0.76rem;color:#991B1B;text-decoration:line-through">已退回 · ${D.esc(it.title)}</div>` : `<div style="font-size:0.76rem">${it.ready ? '✓ ' : `<span class="l-badge ${onlyInTransit ? 'blue' : 'amber'}" style="font-size:var(--ui-caption, 12px);padding:1px 5px;margin-right:4px">${onlyInTransit ? '待到仓' : '待采购'}</span>`}${D.esc(it.title)}${it.reviewSpec?' · '+D.esc(it.sku)+' × 1':''}</div>`; }).join('')}</td>
            <td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmtMoney(p.feePaidRM || 0, 'th')}</strong></td>
            <td>${stHtml}</td>
            <td style="white-space:nowrap">${actBtn}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function calcParcelCogs(p) {
    const src = (Array.isArray(p.itemsMeta) && p.itemsMeta.length ? p.itemsMeta : (p.items || []))
      .filter(function (it) { return it && it.status !== 'CANCELLED_FALLBACK'; });
    const usedProc = {};
    return src.map(function (it) {
      const skuId = it.skuId || '';
      const proc = D.PROCUREMENT_ORDERS.find(function (pr) {
        if (usedProc[pr.id] || pr.parcelId !== p.id || pr.uid !== p.uid || ['FALLBACK_REFUNDED','FALLBACK_REFUND_PENDING'].includes(pr.status) || !(Number(pr.actualCostRM) > 0)) return false;
        return pr.status==='ARRIVED_VERIFIED'&&pr.costCurrency==='THB'&&pr.vaultItemId===it.id&&pr.skuId===skuId;
      });
      if (proc) { usedProc[proc.id] = true; return { title: it.title, src: '先挂实采价 (' + proc.id + ')', costRM: r2(proc.actualCostRM) }; }
      if(it.costCurrency==='THB'&&it.costRevision&&Number.isFinite(it.unitCostRM)&&it.unitCostRM>0)
        return {title:it.title,src:'入库凭据 '+it.costRevision,costRM:it.unitCostRM};
      return {title:it.title,src:'缺原币入库凭据',costRM:null};
    });
  }

  function recordProcurementPaidOnce(r) {
    if (!r || r._procPaidRecorded || !(Number(r.actualCostRM) > 0)) return;
    r._procPaidRecorded = true;
    D.REVENUE_STATS.procurementPaidRM = r2((D.REVENUE_STATS.procurementPaidRM || 0) + r2(r.actualCostRM));
  }

  function openZone4ShipModal(p, state, rerender) {
    const activeItems = (p && p.items || []).filter(function (it) { return it && it.status !== 'CANCELLED_FALLBACK'; });
    if (!LP_DELIVERY.verifiedForShop(p)||p.awaitingChoices?.length||p.status !== 'READY_TO_SHIP' || !activeItems.length || !activeItems.every(function (it) { return it.ready === true; })) {
      if (state) { state.opsToastType = 'err'; state.opsToast = '未齐货，禁止发运；请先完成所有采购卡到仓验收。'; rerender(); }
      return;
    }
    const bd = document.getElementById('luka-dialog-backdrop'), body = document.getElementById('luka-dialog-body');
    const cogsLines = calcParcelCogs(p);
    const validCost=()=>cogsLines.length===activeItems.length&&cogsLines.every(c=>c.costRM>0);
    if(!validCost()){state.opsToastType='err';state.opsToast='待补逐件入库成本，未发运。';rerender();return}
    const frozen=JSON.stringify([p,cogsLines]);
    const totalCogs = r2(cogsLines.reduce(function (s, x) { return s + x.costRM; }, 0));
    const defAwb='';

    body.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <div><h2 style="margin:0;font-size:1.1rem">Zone 4 盲打单与发运 · <span class="mono">${D.esc(p.id)}</span></h2>
      <div style="font-size:0.78rem;color:#525252">X25519 盲发凭证：<strong class="mono">${D.esc(p.shpRef)}</strong> · 零明文收件人/地址/手机号暴露</div></div>
      <button type="button" class="luka-icon-btn" id="z4-x">${D.ICONS.close}</button>
    </div>
    <div class="luka-form-grid luka-form-grid-3" style="margin-bottom:12px">
      <label>运单号 (Tracking No.)<input type="text" class="luka-input mono" id="z4-awb" value="${defAwb}"></label>
      <label>3PL 实付运费 (THB)<input type="number" step="0.01" min="0.01" class="luka-input num" id="z4-cost" required></label>
      <label>承运商 (Carrier)<select class="luka-select" id="z4-car"><option value="">请选择</option><option value="TH-DEMO">泰国演示承运商</option></select></label>
    </div>
    <div class="luka-table-wrap" style="margin-bottom:14px"><table class="luka-table">
      <thead><tr><th>装箱商品</th><th>COGS 成本来源</th><th style="text-align:right">成本 (THB)</th></tr></thead>
      <tbody>${cogsLines.map(function (c) { return `<tr><td><strong>${D.esc(c.title)}</strong></td><td>${D.esc(c.src)}</td><td class="num" style="text-align:right">THB ${c.costRM.toFixed(2)}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td colspan="2">本包裹卡牌 COGS 合计（发运后同步写入财务 P&amp;L）</td><td class="num" style="text-align:right">THB ${totalCogs.toFixed(2)}</td></tr></tfoot>
    </table></div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="luka-btn" id="z4-cancel">取消</button>
      <button type="button" class="luka-btn primary" id="z4-confirm">确认交 3PL 发运并计入财务成本</button>
    </div>`;
    bd.classList.remove('hidden');
    document.getElementById('z4-x').onclick = document.getElementById('z4-cancel').onclick = function () { bd.classList.add('hidden'); };
    document.getElementById('z4-confirm').onclick = function () {
      const awb = (document.getElementById('z4-awb').value || defAwb).trim();
      const cost=document.getElementById('z4-cost'),carCost=cost.valueAsNumber;
      const car=document.getElementById('z4-car').value;
      const invalid=msg=>{let error=body.querySelector('[role=alert]');if(!error){error=document.createElement('p');error.setAttribute('role','alert');body.append(error)}error.textContent=msg;};
      if(!awb||/\s/.test(awb)||!car||!cost.validity.valid||!(carCost>0)||!/^\d+(\.\d{1,2})?$/.test(cost.value)||
        D.SHIPMENT_ROWS.some(r=>r.trackingNo?.trim().toUpperCase()===awb.toUpperCase()&&r.carrier===car))
        return invalid('请核对唯一运单号、承运商和原币实付运费。');
      if(!D.SHIPMENT_ROWS.includes(p)||!LP_DELIVERY.verifiedForShop(p)||JSON.stringify([p,calcParcelCogs(p)])!==frozen)
        return invalid('包裹或付款信息已变化。请关闭并重新核对。');
      p.status = 'DISPATCHED'; p.trackingNo = awb; p.carrier = car;
      D.recordFreightExpense(carCost, totalCogs, p.id);
      const ord = D.ORDERS.find(function (o) { return o.id === p.id&&o.uid===p.uid&&o.snapshotSite==='th'; });
      if (ord) { ord.status = 'Dispatched · ' + car; ord.trackingNo = awb; ord.chip = 'ok'; }
      else D.ORDERS.unshift({ id: p.id,uid:p.uid,snapshotSite:'th',kind: 'shipment', label: 'Shipment', detail:p.zone+' · '+LP_CAPACITY.summary('en',p.slotsUsed,p.unitsUsed), amountRM: p.feePaidRM, status: 'Dispatched · ' + car, chip: 'ok', trackingNo: awb, shpRef: p.shpRef });
      bd.classList.add('hidden');
      state.opsToastType = '';
      state.opsToast = `包裹 ${p.id} 已发运（${car} · ${awb}），已回写财务运费支出 +THB ${carCost.toFixed(2)}、COGS +THB ${totalCogs.toFixed(2)} 并同步前台！`;
      rerender();
    };
  }

  function releaseParcelBlock(r) {
    const sh = D.SHIPMENT_ROWS.find(function (s) { return s.id === r.parcelId && s.uid === r.uid; });
    const line = sh && findParcelLine(sh.items, r);
    if (!LP_DELIVERY.verifiedForShop(sh)||!line||line.ready||r.country!=='TH'||line.id!==r.vaultItemId) return false;
    if(r.skuId!==line.skuId||line.sku!==r.sku||line.revision!==r.revision||
       JSON.stringify(r.reviewSpec)!==JSON.stringify(line.reviewSpec)||line.sealBroken||r.sealBroken||!LP_CAPACITY.line(line))return false;
    line.ready = true;
    const metaLine = findParcelLine(sh.itemsMeta, r);
    if (metaLine) metaLine.ready = true;
    sh.pendingProcCount = Math.max(0, (sh.pendingProcCount || 1) - 1);
    const activeItems = (sh.items || []).filter(function (it) { return it && it.status !== 'CANCELLED_FALLBACK'; });
    const allReady = activeItems.length > 0 && activeItems.every(function (it) { return it.ready === true; });
    if (sh.pendingProcCount === 0 && sh.status === 'WAITING_BUY' && allReady) sh.status = 'READY_TO_SHIP';
    return true;
  }

  function bindEvents(mount, state, rerender) {
    mount.querySelectorAll('[data-proc-tab]').forEach(function (b) { b.addEventListener('click', function () { state.procTab = b.getAttribute('data-proc-tab'); rerender(); }); });
    mount.querySelectorAll('[data-ship-tab]').forEach(function (b) { b.addEventListener('click', function () { state.shipTab = b.getAttribute('data-ship-tab'); rerender(); }); });

    const expCsv = document.getElementById('proc-export-csv');
    if (expCsv) expCsv.addEventListener('click', function () {
      const lines = ['id,parcelId,uid,title,gradeTarget,cMaxRM,liveMarketRM,status'].concat(
        D.PROCUREMENT_ORDERS.map(function (r) { return [r.id, r.parcelId, r.uid, '"' + r.title + '"', r.gradeTarget, r.cMaxRM, r.liveMarketRM, r.status].join(','); })
      ).join('\n');
      const bd = document.getElementById('luka-dialog-backdrop'), body = document.getElementById('luka-dialog-body');
      body.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0;font-size:1.08rem">采购单 CSV 导出预览 (零明文 PII)</h2><button type="button" class="luka-icon-btn" id="pcsv-x">${D.ICONS.close}</button></div>
      <textarea readonly class="mono" style="width:100%;height:170px;padding:10px;border-radius:8px;border:1px solid #D4D4D4;font-size:0.78rem;box-sizing:border-box">${D.esc(lines)}</textarea>
      <div style="display:flex;justify-content:flex-end;margin-top:10px"><button type="button" class="luka-btn primary" id="pcsv-ok">完成关闭</button></div>`;
      bd.classList.remove('hidden');
      document.getElementById('pcsv-x').onclick = document.getElementById('pcsv-ok').onclick = function () { bd.classList.add('hidden'); };
    });

    mount.querySelectorAll('[data-proc-cert]').forEach(function (inEl) {
      inEl.addEventListener('input', function () {
        const id = inEl.getAttribute('data-proc-cert'), r = findProcurement(id, inEl);
        if (!r) return;
        r._draftCert = inEl.value; r._certErr = '';
        const rowBox = inEl.closest('.luka-proc-act'), btn = rowBox?.querySelector('[data-proc-arrive]'), chk = rowBox?.querySelector('[data-proc-chk]');
        if (btn) btn.disabled = !(isGradedTarget(r.gradeTarget) ? /^\d{6,10}$/.test(String(inEl.value).trim()) && chk && chk.checked : chk && chk.checked);
      });
    });
    mount.querySelectorAll('[data-proc-chk]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        const id = chk.getAttribute('data-proc-chk'), r = findProcurement(id, chk);
        if (!r) return;
        r._draftChk = chk.checked; r._certErr = '';
        const rowBox = chk.closest('.luka-proc-act'), btn = rowBox?.querySelector('[data-proc-arrive]'), cIn = rowBox?.querySelector('[data-proc-cert]');
        if (btn) btn.disabled = !(isGradedTarget(r.gradeTarget) ? /^\d{6,10}$/.test(String(cIn ? cIn.value : '').trim()) && chk.checked : chk.checked);
      });
    });

    const refunds = window.PV_SHIPPING_REFUNDS;
    function runProcFallback(r,expected) {
      if (!refunds) {
        state.opsToastType = 'err'; state.opsToast = '缺少缺货结算模块，未执行任何变更。'; rerender(); return;
      }
      refunds.run(r, state, rerender, expected);
    }
    mount.querySelectorAll('[data-proc-budget]').forEach(function (b) {
      b.addEventListener('click', function () {
        const r = findProcurement(b.dataset.procBudget, b);
        if (r) openBudget(r,b,rerender,showShortage,state.adminLang)
      })
    })
    function showShortage(r) {
        if(r.status!=='TO_BUY'||r._budget?.unknown||!['draft','declined'].includes(r._budget?.state)) return
        const bd = document.getElementById('luka-dialog-backdrop'), body = document.getElementById('luka-dialog-body');
        const sh0 = D.SHIPMENT_ROWS.find(function (s) { return s.id === r.parcelId && s.uid === r.uid; });
        const next = sh0 && refunds?.preview(r, sh0);
        if (!bd || !body || !next) {
          state.opsToastType='err'; state.opsToast='请核对包裹明细和原始金额。'; rerender(); return;
        }
        const expected = JSON.stringify(next);
        body.innerHTML = refunds.confirmation(r, sh0, next);
        if(state.adminLang && state.adminLang!=='zh-Hans')window.PV_I18N_CONTENT.localizeAdminDom(body,state.adminLang);
        bd.classList.remove('hidden');
        document.getElementById('proc-fb-x').onclick = document.getElementById('proc-fb-cancel').onclick = function () { bd.classList.add('hidden'); };
        document.getElementById('proc-confirm-fb').onclick = function () { bd.classList.add('hidden'); runProcFallback(r,expected); };
    }

    mount.querySelectorAll('[data-proc-arrive]').forEach(function (b) {
      b.addEventListener('click', function () {
        const id = b.getAttribute('data-proc-arrive'), r = findProcurement(id, b), rowBox = b.closest('.luka-proc-act');
        const certIn = rowBox?.querySelector('[data-proc-cert]'), chk = rowBox?.querySelector('[data-proc-chk]');
        const cert = String(certIn ? certIn.value : '').trim();
        if (!r || r.status!=='BOUGHT') return;
        const graded = isGradedTarget(r.gradeTarget),sealed=LP_CAPACITY.label('zh-Hans',r.reviewSpec?.unit);
        if(graded&&D.PROCUREMENT_ORDERS.some(other=>other!==r&&other.certNo===cert&&other.gradeTarget?.split(' ')[0]===r.gradeTarget?.split(' ')[0])){r._certErr='该机构证号已绑定其他实物。';rerender();return;}
        if (graded && !/^\d{6,10}$/.test(cert)) { r._certErr = '请输入有效的 6–10 位纯数字评级证号！'; rerender(); return; }
        if (!chk || !chk.checked) { r._certErr = graded ? `请勾选确认实物评级与目标 ${r.gradeTarget} 完全一致！` : '请核实货号、规格、数量和完好状态。'; rerender(); return; }
        if (!releaseParcelBlock(r)) { r._certErr = '请核对原单、商品、包装与到仓状态。错货或破封请隔离。'; rerender(); return; }
        r._certErr = ''; r.certNo = graded ? cert : ''; r.verifiedGrade = graded ? r.gradeTarget : (sealed||'RAW'); r.status = 'ARRIVED_VERIFIED';
        r.resolution = graded ? `已验 ${r.gradeTarget} (证号 #${cert}) 入主仓合箱` : sealed?'已验 '+sealed+' 原封和规格入主仓':'已验 SKU、品相、数量入主仓合箱';
        recordProcurementPaidOnce(r);
        const sku = D.POOL_ITEMS.find(function (x) { return x.id === r.skuId; });
        if (sku) { sku.futuresQuota = Math.max(0, (sku.futuresQuota || 1) - 1); sku.futuresHeld = Math.max(0, (sku.futuresHeld || 1) - 1); }
        state.opsToastType = ''; state.opsToast = graded ? `到仓验评级通过（#${cert} · ${r.gradeTarget}）：包裹 ${r.parcelId} 已${D.SHIPMENT_ROWS.find(function (s) { return s.id === r.parcelId && s.uid === r.uid; })?.status === 'READY_TO_SHIP' ? '齐货，可发运' : '记录到仓，但仍有未齐卡牌，禁止发运'}！` : `${sealed||'裸卡'}到仓验收通过：包裹 ${r.parcelId} 已${D.SHIPMENT_ROWS.find(function (s) { return s.id === r.parcelId && s.uid === r.uid; })?.status === 'READY_TO_SHIP' ? '齐货，可发运' : '记录到仓，但仍有未齐卡牌，禁止发运'}！`;
        rerender();
      });
    });

    LP_DELIVERY.bind(state,rerender);

    mount.querySelectorAll('[data-ship-open]').forEach(function (b) {
      b.addEventListener('click', function () {
        const p = D.SHIPMENT_ROWS.find(function (x) { return x.id === b.getAttribute('data-ship-open') && x.uid === b.getAttribute('data-ship-uid'); });
        if (p) openZone4ShipModal(p, state, rerender);
      });
    });
  }

  return { renderProcurement: renderProcurement, renderShipments: renderShipments, bindEvents: bindEvents };
})();

window.PV_ADMIN_PROMOS = (function () {
  'use strict';
  const D = window.PV_DATA, PR = window.PV_PROMOS, wallets = window.PV_PROMO_WALLETS;
  const money = value => D.fmtMoney(value, 'th'), r2 = value => Math.round(value * 100) / 100;
  const periodStates = {ACTIVE:['进行中','blue'], SCHEDULED:['待生效','gray'], PAUSED:['已暂停','gray'], ENDED:['已结束','gray']};
  const voucherStates = {LOCKED_INFLIGHT:'待原单确认', AVAILABLE:'可用', EXPIRED:'已过期', CONSUMED:'已使用', REVOKED:'已作废'};
  const sources = {WEEKLY_LOGIN:'每周签到', FIRST_TOPUP:'首充礼遇', ADMIN_GRANT:'后台补发', SHIPMENT_RETURN:'缺货退补'};
  const operators = ['管理员-A', '运营总监-C', '财务-B', '风控官-D'];
  const recipients = window.PV_REWARD_RECIPIENTS;
  const live = () => D.USER_PROFILES.find(u => u.isLivePlayer);
  const badge = (label, color) => `<span class="l-badge ${color}">${label}</span>`;
  // Simulate two seats in one tab. Production verifies both signatures on the server.
  let signing = null;
  const grantReserve = d => d.type === 'SHIPPING_BASE_WAIVER' ? PR.shipReserveFor(d.maxDiscountRM) : d.maxDiscountRM;
  const voucherHash = d => JSON.stringify([d.site, d.scope, d.uid, d.type, d.case_ref, d.days, d.expiresAt, d.reserveRM,
    d.rateProof,d.maxDiscountRM, d.bonusPermille, d.minTopupRM, d.maxTopupRM, d.maker, d.shipMode]);
  function checkGrant(data) {
    if (!data || data !== signing)return false;
    if(data.type==='SHIPPING_BASE_WAIVER'&&(!(LP_RULES.maxBox()>0)||data.rateProof!==JSON.stringify(PV_SHIPPING_REFUNDS.tariffs)))return false;
    const {requestId, maker, checker, summaryHash, snapshot} = data.approval;
    return requestId === data.case_ref && data.site === 'TH' && ['TH','ALL'].includes(data.scope)
      && maker === data.maker && operators.includes(maker) && operators.includes(checker) && maker !== checker
      && recipients.usable(recipients.find({adminScope:data.scope}, data.uid)) && ['SHIPPING_BASE_WAIVER','TOPUP_BONUS'].includes(data.type)
      && data.expiresAt === PR.addDays(PR.getClockDate(), data.days) && data.reserveRM === grantReserve(data)
      && summaryHash === voucherHash(data) && summaryHash === voucherHash(snapshot);
  }
  function voucherSummary(d) {
    const type = d.type === 'SHIPPING_BASE_WAIVER' ? '运费抵扣券' : '充值加码券';
    const condition = d.type === 'SHIPPING_BASE_WAIVER' ? (d.maxDiscountRM ? `基础运费最高抵扣 ${money(d.maxDiscountRM)}` : '免一箱基础运费') : `充值 ${money(d.minTopupRM)}–${money(d.maxTopupRM)} · 加赠 ${d.bonusPermille / 10}%`;
    const amount = money(d.reserveRM);
    return `<dl data-voucher-summary>
      <div><dt class="luka-field-hint">站点</dt><dd class="mono" style="margin:2px 0 0"><strong>${D.esc(d.site)}</strong></dd></div><div><dt class="luka-field-hint">目标用户</dt><dd class="mono" style="margin:2px 0 0"><strong>${D.esc(d.uid)}</strong> · ${D.esc(recipients.find({adminScope:d.scope},d.uid)?.handle || '用户不可用')}</dd></div>
      <div><dt class="luka-field-hint">类型</dt><dd style="margin:2px 0 0"><strong>${type}</strong></dd></div><div><dt class="luka-field-hint">条件</dt><dd style="margin:2px 0 0;overflow-wrap:anywhere">${condition}</dd></div>
      <div><dt class="luka-field-hint">预留金额</dt><dd class="num" style="margin:2px 0 0"><strong>${amount}</strong></dd></div><div><dt class="luka-field-hint">到期日</dt><dd class="num" style="margin:2px 0 0"><strong>${D.esc(d.expiresAt)} · ${D.esc(d.days)} 天</strong></dd></div>
      <div><dt class="luka-field-hint">发起人</dt><dd style="margin:2px 0 0">${D.esc(d.maker)}</dd></div>
      <div><dt class="luka-field-hint">工单</dt><dd class="mono" style="margin:2px 0 0;overflow-wrap:anywhere">${D.esc(d.case_ref)}</dd></div>
    </dl>`;
  }
  function readGrant(form, state) {
    const raw = Object.fromEntries(new FormData(form)), type = raw.type, site = state.adminScope || 'ALL', target = recipients.find(state,raw.uid);
    if (!['TH','ALL'].includes(site)) return {ok:false, msg:'当前范围未开放发券'};
    if (!recipients.usable(target)) return {ok:false, msg:'请选择可用的目标用户'};
    if (!['SHIPPING_BASE_WAIVER', 'TOPUP_BONUS'].includes(type)) return {ok:false, msg:'人工发券仅支持运费抵扣券或充值加码券'};
    const d = {site:'TH', scope:site, uid:String(raw.uid || '').trim(), type, days:Number(raw.days), case_ref:String(raw.case_ref || '').trim().toUpperCase(), shipMode:raw.shipMode || '', maxDiscountRM:Number(raw.maxDiscountRM), bonusPermille:Math.round(Number(raw.pct || 0) * 10), minTopupRM:Number(raw.minTopupRM || 0), maxTopupRM:Number(raw.maxTopupRM || 0)};
    if (!d.case_ref || d.case_ref.length > 128 || !Number.isSafeInteger(d.days) || d.days < 1 || d.days > 3650) return {ok:false, msg:'请填写唯一工单号与 1–3650 天的有效期'};
    if(type==='SHIPPING_BASE_WAIVER'){
      if(!(LP_RULES.maxBox()>0))return {ok:false,msg:'请先到发货管理设置泰国运区和卡箱运费。'};
      if(d.shipMode==='full')d.maxDiscountRM=0;
      d.rateProof=JSON.stringify(PV_SHIPPING_REFUNDS.tariffs);
    }
    if (type === 'SHIPPING_BASE_WAIVER' && d.shipMode !== 'full' && !(d.maxDiscountRM > 0)) return {ok:false, msg:'请填写有效的运费抵扣上限'};
    if (type === 'TOPUP_BONUS' && (!(d.bonusPermille > 0 && d.bonusPermille <= 1000) || d.minTopupRM < 0 || !(d.maxTopupRM > 0 && d.maxTopupRM >= d.minTopupRM) || !(d.maxDiscountRM > 0))) return {ok:false, msg:'请检查加赠比例、充值范围与最高赠金'};
    if (recipients.used(d.case_ref,state)) return {ok:false, msg:`工单 ${d.case_ref} 已使用，请换一个唯一工单号`};
    d.reserveRM = grantReserve(d);
    d.expiresAt = PR.addDays(PR.getClockDate(), d.days);
    return {ok:true, data:d};
  }
  function field(name, label, value, type = 'number', attrs = 'min=".01" step=".01"') {
    return `<label>${label}<input class="luka-input num" type="${type}" name="${name}" value="${D.esc(value)}" ${attrs} required></label>`;
  }
  const dateField = (name, label, date) => field(name, label, date, 'date', '');
  const countField = (name, label, count) => field(name, label, count, 'number', 'min="1" step="1"');
  function savePeriod(id, patch) {
    const periods = PR.GLOBAL_BONUS_PERIODS, old = periods.find(p => p.id === id);
    if (id && !old) return {ok:false, msg:'所选时段不存在'};
    const gp = {active:true, ...old, ...patch, escrowUsedRM:old?.escrowUsedRM || 0, escrowReservedRM:old?.escrowReservedRM || 0};
    if (old && gp.endsAt !== old.endsAt) delete gp.endsHourICT;
    const validDate = value => value && PR.addDays(value, 0) === value;
    if (!validDate(gp.startsAt) || !validDate(gp.endsAt) || gp.endsAt < gp.startsAt)
      return {ok:false, msg:'结束日期须等于或晚于开始日期'};
    if (![gp.bonusPermille, gp.minTopupRM, gp.maxTopupRM, gp.bonusCapRM, gp.escrowCapRM].every(v => Number.isFinite(v) && v > 0)
      || !Number.isInteger(gp.bonusPermille) || gp.bonusPermille > 1000 || !Number.isSafeInteger(gp.maxUsesPerUser) || gp.maxUsesPerUser < 1
      || gp.maxTopupRM < gp.minTopupRM || gp.escrowCapRM < r2(gp.escrowUsedRM + gp.escrowReservedRM))
      return {ok:false, msg:'请检查充值范围、比例、限次和预算；预算须覆盖已用金额及待支付预留'};
    if (PR.periodOverlaps(gp, old))
      return {ok:false, msg:'日期与已启用的充值时段重叠，请调整日期后重试'};
    gp.revision=(old?.revision||0)+1;
    const pct = gp.bonusPermille / 10;
    Object.assign(gp, {title:'Limited-Time +' + pct + '% Top-Up Bonus', zhTitle:'限时全站充值 +' + pct + '%',
      endsIn:gp.startsAt + ' – ' + gp.endsAt, id:old?.id || 'GBP-' + (periods.length + 1)});
    if (old && PR.isPeriodOpen(old) && !gp.active) PR.lastCmsPeriodId = old.id;
    else if (PR.isPeriodOpen(gp)) PR.lastCmsPeriodId = null;
    if (old) {
      if (gp.endsAt !== old.endsAt) delete old.endsHourICT;
      Object.assign(old, gp);
    } else periods.push(gp);
    return {ok:true, period:gp};
  }
  function periodForm(gp) {
    return `<form class="luka-form-grid promo-form" data-period-form="${gp.id || ''}">
      ${dateField('startsAt','开始日期（ICT）',gp.startsAt)}${dateField('endsAt',`结束日期（截至 ${gp.endsHourICT != null ? String(gp.endsHourICT).padStart(2,'0') + ':00' : '23:59'} ICT）`,gp.endsAt)}
      ${field('pct','加赠比例 %',gp.bonusPermille / 10,'number','min=".1" max="100" step=".1"')}
      ${field('minTopupRM','最低充值 THB',gp.minTopupRM)}${field('maxTopupRM','适用上限 THB',gp.maxTopupRM)}
      ${field('bonusCapRM','最高赠金 THB',gp.bonusCapRM)}${countField('maxUsesPerUser','每人限次',gp.maxUsesPerUser)}
      ${field('escrowCapRM','预算上限 THB',gp.escrowCapRM)}
      <div><button class="luka-btn primary">${gp.id ? '保存并同步' : '创建时段'}</button></div><output class="promo-error" role="alert"></output></form>`;
  }
  function periodCard(state) {
    const periods = PR.GLOBAL_BONUS_PERIODS, create = state.periodEdit === 'new';
    const saturday = PR.addDays(PR.getCurrentWeekStart(), 5);
    const start = saturday > PR.getClockDate() ? saturday : PR.addWeeks(saturday, 1);
    const gp = create ? {startsAt:start, endsAt:PR.addDays(start,3), bonusPermille:50, minTopupRM:50,
      maxTopupRM:500, bonusCapRM:25, maxUsesPerUser:1, escrowCapRM:10000}
      : periods.find(p => p.id === state.periodEdit) || PR.currentPeriod() || periods[0];
    return `<section class="luka-card"><div class="promo-toolbar"><h2 class="luka-card-title">1. 全站限时充值加码时段</h2>
      <button class="luka-btn sm" data-period-edit="new">+ 新建排期时段</button></div>
      <p class="luka-field-hint">全站加码、好友首充与个人加码券取实际赠金最高的一项。</p>
      ${gp ? `<strong>${create ? '新建排期' : '编辑 ' + D.esc(gp.id)}</strong>${periodForm(gp)}` : ''}
      <div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>时段 / ICT</th><th>加赠比例</th><th>计奖口径</th><th style="text-align:right">最高赠金</th><th>每人限次</th><th style="text-align:right">已用 / 预算</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${periods.map(p => `<tr><td><strong class="mono">${D.esc(p.id)}</strong><div class="num">${p.startsAt} 至 ${p.endsAt}${p.endsHourICT != null ? ' ' + String(p.endsHourICT).padStart(2,'0') + ':00' : ''}</div></td>
        <td class="num">${p.bonusPermille / 10}%</td><td class="num">满 ${money(p.minTopupRM)} · 计奖封顶 ${money(p.maxTopupRM)}</td><td class="num" style="text-align:right">${money(p.bonusCapRM)}</td>
        <td class="num">${p.maxUsesPerUser} 次<div class="luka-field-hint">当前玩家已用 ${wallets.periodUses(p)} 次</div></td><td class="num" style="text-align:right">${money(p.escrowUsedRM)} / ${money(p.escrowCapRM)}</td><td>${badge(...periodStates[PR.periodStatus(p)])}</td>
        <td><div class="promo-actions"><button class="luka-btn sm" data-period-edit="${p.id}">编辑</button>
        <button class="luka-btn sm" data-period-toggle="${p.id}" ${PR.periodStatus(p) === 'ENDED' ? 'disabled' : ''}>${p.active ? '暂停' : '启用'}</button></div></td></tr>`).join('')}</tbody></table></div></section>`;
  }
  function grantFields(shipping) {
    const days = countField('days','有效天数',30);
    if (shipping) {
      const fullCap=LP_RULES.maxBox();
      return `<label>运费保障<select class="luka-select" name="shipMode"><option value="full">${fullCap?'免一卡箱基础运费（最高 ฿'+fullCap+'）':'未配置卡箱运费，暂不可发券'}</option>
        <option value="custom">自定义抵扣上限 THB</option></select></label>` +
        field('maxDiscountRM','抵扣上限 THB',fullCap??'','number','min=".01" step=".01" disabled') + days;
    }
    return field('pct','加赠比例 %',8,'number','min=".1" max="100" step=".1"') +
      field('minTopupRM','最低充值 THB',50,'number','min="0" step=".01"') + field('maxTopupRM','适用上限 THB',250) + field('maxDiscountRM','最高赠金 THB',20) + days;
  }
  function voucherCard(state) {
    const blocked = !recipients.allowed(state), pending = state.pendingVoucher;
    if (!blocked) PR.releaseExpiredVouchers();
    const vouchers = blocked ? [] : wallets.all().filter(v=>v.site==='TH'), prefix = 'VCH-CASE-' + PR.getClockDate().replaceAll('-','') + '-';
    let n = 1;
    while (recipients.used(prefix + String(n).padStart(2,'0'),state)) n++;
    const checker = state.voucherCheckerSel || '';
    return `<section class="luka-card"><h2 class="luka-card-title">2. 个人发券台</h2>
      <p class="luka-field-hint">人工发券需两人确认，自动发券不受影响。<span class="mono">原型演示</span></p>
      ${pending ? `<div class="luka-tonal-well" style="padding:10px;margin-bottom:10px;border:1px solid #CBD5E1"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap"><div><strong>1/2 · 待复核</strong><div class="luka-field-hint">请核对下列发券信息。</div></div><span class="l-badge amber">尚未发券</span></div>
        ${voucherSummary(pending)}<div style="display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap;margin-top:10px"><label>第二位确认人<select class="luka-select" data-voucher-checker aria-label="第二位确认人"><option value="" ${checker ? '' : 'selected'}>选择复核人</option>${operators.map(op => `<option ${op===pending.maker?'disabled':''} value="${D.esc(op)}" ${op === checker ? 'selected' : ''}>${D.esc(op)}</option>`).join('')}</select></label>
        <button type="button" class="luka-btn sm primary" data-voucher-approve ${!checker || checker===pending.maker ? 'disabled' : ''}>确认并发券</button><button type="button" class="luka-btn sm" data-voucher-close>撤回</button><button type="button" class="luka-btn sm danger-ghost" data-voucher-reject>拒绝</button></div><output class="promo-error" data-voucher-error role="alert"></output></div>` : `<form class="luka-form-grid promo-form" id="adm-grant">${recipients.field(state)}
      <label>券类型<select class="luka-select" name="type"><option value="SHIPPING_BASE_WAIVER">运费抵扣券</option><option value="TOPUP_BONUS">充值加码券</option></select></label>
      <div class="promo-fields" data-grant-fields>${grantFields(true)}</div>
      ${field('case_ref','唯一工单号',prefix + String(n).padStart(2,'0'),'text','maxlength="128"')}
      <label>第一位发起人<select class="luka-select" name="maker" data-voucher-maker aria-label="第一位发起人">${operators.map(op => `<option value="${D.esc(op)}">${D.esc(op)}</option>`).join('')}</select></label>
      ${blocked ? '<p class="luka-field-hint">印尼站点 (ID) 即将开放，当前无可操作账户与券记录</p>' : ''}
      <div><button class="luka-btn primary" data-voucher-request disabled>提交复核</button></div><output class="promo-error" role="alert"></output></form>`}
      <div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>券码</th><th>收券人 UID</th><th>类型</th><th>权益说明</th><th style="text-align:right">最高封顶</th><th>来源 / 工单</th><th>有效期</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${vouchers.map(v => {
        const ship = v.type === 'SHIPPING_BASE_WAIVER';
        const cap = v.maxDiscountRM || v.reservedRM;
        const terms = ship ? (v.maxDiscountRM ? '抵扣基础运费' : '免一箱基础运费')
          : `加赠 ${v.bonusPermille / 10}% · ${money(v.minTopupRM)}–${money(v.maxTopupRM)}`;
        return `<tr><td class="mono">${D.esc(v.code)}</td><td class="mono">${D.esc(v.uid || live().uid)}</td><td>${ship ? '运费抵扣券' : '充值加码券'}</td>
          <td>${terms}</td><td class="num luka-num-nowrap" style="text-align:right">${money(cap)}</td><td>${D.esc(sources[v.source] || v.source)}${v.case_ref||v.parcelId||v.sourceRef?'<div>'+D.esc(v.case_ref||v.parcelId||v.sourceRef)+'</div>':''}</td><td class="num">${v.expiresAt}</td>
          <td>${badge(voucherStates[v.status] || D.esc(v.status),v.status === 'AVAILABLE' ? 'blue' : 'gray')}</td>
          <td>${v.status === 'AVAILABLE' ? `<button class="luka-btn sm danger-ghost" data-revoke="${D.esc(v.id)}">作废</button>` : '—'}</td></tr>`;
      }).join('') || '<tr><td colspan="9">暂无已发券</td></tr>'}</tbody></table></div></section>`;
  }
  function renderTopupBonusTab(state = {}) { return periodCard(state) + voucherCard(state); }
  function renderCodes(state) {
    return `<section class="luka-card"><div class="promo-toolbar"><h2 class="luka-card-title">1. 运营口令兑换码</h2>
      <span class="l-badge gray num">托管池已用 ${money(PR.PROMO_FINANCE.redeemEscrowUsedRM)} / ${money(PR.PROMO_FINANCE.redeemEscrowCapRM)}</span></div>
      <details class="promo-details"><summary class="luka-btn sm"><span class="sum-closed">+ 新建兑换码</span><span class="sum-open">收起新建表单</span></summary>
        <form class="luka-form-grid promo-form" id="adm-code-form">${field('code','口令码（大写字母或数字）','','text','pattern="[A-Z0-9]+"')}
        ${field('rewardRM','单次赠金 THB',8)}${countField('maxUses','总次数上限',100)}${dateField('expiresAt','有效期（ICT）',PR.addDays(PR.getClockDate(),30))}
        <div class="promo-actions"><label><input type="checkbox" name="first">须已首充</label><button class="luka-btn primary">创建兑换码</button></div>
        <output class="promo-error" role="alert"></output></form></details>
      <div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>口令码</th><th style="text-align:right">单次赠金</th><th>核销人数 / 上限</th><th>首充门槛</th><th>有效期</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${PR.REDEEM_CODES.map(c => {
        const shown = state.rdmReveal?.[c.id], active = c.status === 'ACTIVE';
        const ended=c.expiresAt<PR.getClockDate(), used=c.usedCount>=c.maxUses;
        const uids = [...(c.claimants?.values() || [])];
        return `<tr><td><strong class="mono">${D.esc(shown ? c.code : c.mask)}</strong> <button class="luka-btn sm" data-rdm-reveal="${c.id}">${shown ? '隐藏' : '查看明码'}</button></td>
          <td class="num luka-num-nowrap" style="text-align:right"><span style="display:flex; justify-content:flex-end; align-items:center; gap:6px;">${window.PV_PRIZE.image('CREDITS',{valueRM:c.rewardRM, decorative:true})}${money(c.rewardRM)}</span></td>
          <td class="num"><details class="redeem-audit"><summary class="luka-btn sm">查看核销记录 (${c.usedCount}/${c.maxUses})</summary>
            <div class="redeem-audit-list">${uids.map(uid => `<div class="mono">${D.esc(uid)}</div>`).join('')}${c.usedCount > uids.length ? `（其余 ${c.usedCount - uids.length} 笔为历史归档记录）` : !c.usedCount ? '暂无核销记录' : ''}</div></details></td>
          <td>${c.minPaidTopupRequired ? '须已首充' : '无需首充 · 首充前赠金锁定'}</td><td class="num">${c.expiresAt}</td>
          <td>${badge(ended?'已过期':used?'已兑完':active?'已启用':'已停用',active&&!ended&&!used?'blue':'gray')}</td><td><button class="luka-btn sm" data-code-toggle="${c.id}" ${ended || used ? 'disabled' : ''}>${ended || used ? '已结束' : active ? '停用' : '启用'}</button></td></tr>`;
      }).join('')}</tbody></table></div></section>`;
  }
  function bindPromoForms(mount, state, rerender) {
    function finish(result, message, form) {
      if (!result.ok && form) { form.querySelector('output').textContent = result.msg; return; }
      state.opsToastType = result.ok ? '' : 'err'; state.opsToast = result.ok ? message : result.msg; rerender();
    }
    mount.querySelectorAll('[data-period-edit]').forEach(b => b.onclick = () => {
      state.periodEdit = b.dataset.periodEdit; state.opsToast = ''; rerender();
      mount.querySelector('[data-period-form] input')?.focus();
    });
    mount.querySelectorAll('[data-period-form]').forEach(f => f.onsubmit = e => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f));
      for (const key of ['minTopupRM','maxTopupRM','bonusCapRM','maxUsesPerUser','escrowCapRM']) data[key] = Number(data[key]);
      data.bonusPermille = Math.round(Number(data.pct) * 10); delete data.pct;
      const result = savePeriod(f.dataset.periodForm, data);
      if (result.ok) state.periodEdit = result.period.id;
      finish(result, '充值加码时段已保存', f);
    });
    mount.querySelectorAll('[data-period-toggle]').forEach(b => b.onclick = () => {
      const gp = PR.GLOBAL_BONUS_PERIODS.find(p => p.id === b.dataset.periodToggle);
      finish(savePeriod(gp.id, {active:!gp.active}), '时段状态已更新');
    });
    const grant = mount.querySelector('#adm-grant');
    if (grant) {
      const selectedUser=recipients.bind(grant,state);
      grant.elements.type.onchange = () => {
        grant.querySelector('[data-grant-fields]').innerHTML = grantFields(grant.elements.type.value === 'SHIPPING_BASE_WAIVER');
        grant.querySelector('output').textContent = '';
      };
      grant.onchange = e => {
        if (e.target.name !== 'shipMode') return;
        const cap = grant.elements.maxDiscountRM;
        cap.disabled = e.target.value === 'full';
        if (cap.disabled) cap.value = cap.defaultValue;
      };
      grant.onsubmit = e => {
        e.preventDefault();
        if (!grant.isConnected || state.pendingVoucher) return;
        if(!selectedUser())return;
        const read = readGrant(grant, state);
        if (!read.ok) return finish(read, '', grant);
        const data = {...read.data, maker:String(grant.elements.maker.value || '').trim()};
        state.pendingVoucher = Object.freeze({...data, requestId:data.case_ref, summaryHash:voucherHash(data), snapshot:Object.freeze(data)});
        state.voucherCheckerSel = '';
        state.opsToastType = 'info'; state.opsToast = `${data.maker} 已提交，等待另一位管理员复核。`; rerender();
      };
    }
    const approval = state.pendingVoucher, approve = mount.querySelector('[data-voucher-approve]');
    if (approve && approval) {
      const error = msg => { const out = mount.querySelector('[data-voucher-error]'); if (out) out.textContent = msg; };
      const current = () => approve.isConnected && state.pendingVoucher === approval;
      const clear = (msg, type = 'info') => { if (!current()) return; state.pendingVoucher = null; state.voucherCheckerSel = ''; state.opsToastType = type; state.opsToast = msg; rerender(); };
      const close = mount.querySelector('[data-voucher-close]'), reject = mount.querySelector('[data-voucher-reject]'), checker = mount.querySelector('[data-voucher-checker]');
      if (checker) checker.onchange = e => { if (current()) { state.voucherCheckerSel = e.target.value; approve.disabled=!operators.includes(e.target.value)||e.target.value===approval.maker; error(''); } };
      if (close) close.onclick = () => clear(`已撤回工单 ${approval.case_ref}，未发券。`);
      if (reject) reject.onclick = () => clear(`已拒绝工单 ${approval.case_ref}，未发券。`, 'err');
      approve.onclick = () => {
        if (!current()) return;
        const selected = String((checker || {}).value || ''), target = recipients.find(state,approval.uid), scope = state.adminScope || 'ALL';
        if (scope !== approval.scope || approval.expiresAt !== PR.addDays(PR.getClockDate(), approval.days)
          || grantReserve(approval) !== approval.reserveRM) return clear('站点、日期或预留金额已变动，请重新提交。', 'err');
        if (!operators.includes(selected) || selected === approval.maker) return error(`发起人不能复核自己的工单，请换一位管理员。`);
        if (!recipients.usable(target)) return clear('目标账户不存在或已冻结，已阻断发券。', 'err');
        if (recipients.used(approval.case_ref,state,approval)) return clear('工单已占用，未发券。','err');
        const data = {...approval, approval:{requestId:approval.requestId, maker:approval.maker, checker:selected, snapshot:approval.snapshot, summaryHash:approval.summaryHash}};
        let result;
        signing = data;
        try { result = PR.issueAdminVoucher(data); } finally { signing = null; }
        if (!result.ok) return error(result.msg || '发券被阻断，请重新核对摘要。');
        clear(`已发券 · ${approval.uid} · ${approval.case_ref} · ${money(result.voucher.reservedRM)} 已预留。`, '');
      };
    }
    mount.querySelectorAll('[data-revoke]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      finish(await PR.revokeVoucher(b.dataset.revoke, state.adminScope || 'ALL'), '券已作废并释放托管预留');
    });
    mount.querySelectorAll('[data-code-toggle]').forEach(b => b.onclick = () => {
      const c = PR.REDEEM_CODES.find(item => item.id === b.dataset.codeToggle);
      if (!c || c.expiresAt<PR.getClockDate() || c.usedCount>=c.maxUses) return rerender();
      c.status = c.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE'; finish({ok:true}, '兑换码状态已同步');
    });
    const f = mount.querySelector('#adm-code-form');
    if (f) f.onsubmit = e => {
      e.preventDefault();
      const code = f.elements.code.value.trim(), rewardRM = f.elements.rewardRM.valueAsNumber;
      const maxUses = f.elements.maxUses.valueAsNumber, expiresAt = f.elements.expiresAt.value;
      if (!/^[A-Z0-9]+$/.test(code) || PR.REDEEM_CODES.some(c => c.code === code))
        return finish({ok:false,msg:'口令须为唯一的大写字母或数字组合'}, '', f);
      if (!(rewardRM > 0) || !Number.isSafeInteger(maxUses) || maxUses < 1 || expiresAt < PR.getClockDate())
        return finish({ok:false,msg:'请检查金额、次数与有效期'}, '', f);
      PR.REDEEM_CODES.unshift({site:'TH',id:'RDM-' + (PR.REDEEM_CODES.length + 1), code, mask:(code.length > 4 ? code.slice(0,2) : '') + '****', rewardRM,
        maxUses, usedCount:0, expiresAt, minPaidTopupRequired:f.elements.first.checked, status:'ACTIVE'});
      finish({ok:true}, '兑换码已创建并启用');
    };
  }
  const giftOperators = ['管理员-A (YK#7C91)', '运营总监-C (YK#4E12)', '财务-B (YK#9A2E)', '风控官-D (YK#3B88)'];
  function renderDirectGiftCard(state) {
    const st = state || {}, pg = st.pendingGift;
    const prefix='CASE-'+PR.getClockDate().replaceAll('-','')+'-';
    let n=1;
    while(recipients.used(prefix+String(n).padStart(2,'0'),st)) n++;
    const options=giftOperators.map(op => `<option value="${D.esc(op)}" ${pg?.maker===op?'disabled':''}>${D.esc(op)}</option>`).join('');
    return `<section class="luka-card">
      <h2 class="luka-card-title">后台直发赠金（2/2 异员双签）</h2>
      <p class="luka-field-hint">由另一位管理员复核。未首充的用户收到锁定赠金（FREE_LOCKED），已首充入 FREE。此处仅模拟双人确认。</p>
      ${pg ? `<div id="adm-gift-review">
        <div class="luka-tonal-well">待复核 · ${D.esc(pg.ref)} · 目标用户 <strong class="mono">${D.esc(pg.uid)}</strong> · ${D.esc(recipients.find(st,pg.uid)?.handle || '用户不可用')}<br>
          直发 ${money(pg.amountRM)} · ${D.esc(pg.reason)} · 发起人 ${D.esc(pg.maker)}</div>
        <div class="promo-actions">
          <label>复核人 <select class="luka-select" id="adm-gift-checker" aria-label="复核操作员"><option value="" selected>选择复核人</option>${options}</select></label>
          <button type="button" class="luka-btn primary" id="adm-new-gift" disabled>复核并发放 ${money(pg.amountRM)}</button>
          <button type="button" class="luka-btn" id="adm-cancel-gift">撤销</button>
        </div>
        <output class="promo-error" role="alert" data-gift-error></output>
      </div>` : `<form class="luka-form-grid promo-form" id="adm-gift-form" novalidate>
        ${recipients.field(st)}
        <label>直发金额 THB<input class="luka-input num" id="adm-gift-amount" type="number" min=".01" step=".01" placeholder="输入金额" required></label>
        <label>发起人<select class="luka-select" id="adm-gift-maker">${options}</select></label>
        <label class="gift-reason">直发原因<input type="text" class="luka-input" id="adm-gift-reason" maxlength="120" required placeholder="填写补发原因"></label>
        <label>唯一工单号<input type="text" class="luka-input mono" id="adm-gift-ref" value="${prefix+String(n).padStart(2,'0')}" maxlength="128" required></label>
        <div><button type="submit" class="luka-btn primary" id="adm-new-gift" disabled>提交复核</button></div>
        <output class="promo-error" role="alert" data-gift-error></output>
      </form>`}
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>单号</th><th>目标用户编号</th><th style="text-align:right">金额</th><th>业务单号与原因</th><th>发起人与复核人</th><th>时间</th></tr></thead>
        <tbody>${PR.ADMIN_GIFTS.map(function (g) {
          return `<tr><td class="mono">${D.esc(g.id)}</td><td class="mono">${D.esc(g.uid)}</td><td class="num luka-num-nowrap" style="text-align:right">${D.fmtMoney(g.amountRM, 'th')}</td><td>${D.esc(g.ref)} · ${D.esc(g.reason)}</td><td><span class="l-badge blue">${D.esc(g.dualSign)}</span></td><td class="num">${D.esc(g.at)}</td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </section>`;
  }
  function renderRedeemCodesTab(state) {
    const st = state || {};
    return renderCodes(st) + renderDirectGiftCard(st);
  }

  function bindEvents(mount, state, rerender) {
    const PR = window.PV_PROMOS;
    window.PV_ADMIN_WEEKLY.bindWeeklyEvents(mount, state, rerender);
    bindPromoForms(mount, state, rerender);
    mount.querySelectorAll('[data-rdm-reveal]').forEach(function (b) {
      b.addEventListener('click', function () {
        const rid = b.getAttribute('data-rdm-reveal');
        state.rdmReveal = state.rdmReveal || {}; state.rdmReveal[rid] = !state.rdmReveal[rid]; rerender();
      });
    });
    const form = mount.querySelector('#adm-gift-form');
    const error = message => { mount.querySelector('[data-gift-error]').textContent = message; };
    if (form) {
      const selectedUser=recipients.bind(form,state);
      form.onsubmit = e => {
        e.preventDefault();
        if(!form.isConnected || state.pendingGift) return;
        const user=selectedUser();
        if(!user)return;
        const ref = form.querySelector('#adm-gift-ref').value.trim().toUpperCase();
        const amount = form.querySelector('#adm-gift-amount');
        const reason = form.querySelector('#adm-gift-reason').value.trim();
        const maker = form.querySelector('#adm-gift-maker').value;
        if(!ref || ref.length>128) return error('请填写唯一工单号。');
        if(recipients.used(ref,state)) return error('该工单已使用或待复核，请核对原单。');
        const amountRM=amount.valueAsNumber;
        if(!amount.validity.valid || !(amountRM>0) || !Number.isSafeInteger(Math.round(amountRM*100)) || r2(amountRM)!==amountRM)
          return error('请输入大于零且最多两位小数的泰铢金额。');
        if(!reason) return error('请填写直发原因。');
        if(!giftOperators.includes(maker))return error('请选择发起人。');
        state.pendingGift=Object.freeze({ref,maker,amountRM,uid:user.uid,reason,scope:state.adminScope || 'ALL'});
        state.opsToast=''; rerender();
      };
    }
    const pg=state.pendingGift, check=mount.querySelector('#adm-gift-checker');
    if (!pg || !check) return;
    const confirm=mount.querySelector('#adm-new-gift');
    const current=()=>confirm.isConnected && state.pendingGift===pg;
    const canCheck=()=>giftOperators.includes(check.value)&&check.value!==pg.maker;
    check.onchange=()=>{confirm.disabled=!canCheck(); error(confirm.disabled?'发起人不能复核自己的工单。':'');};
    mount.querySelector('#adm-cancel-gift').onclick=()=>{
      if (!current())return;
      state.pendingGift=null;state.opsToastType='info';state.opsToast='已撤销待复核直发工单。';rerender();
    };
    confirm.onclick=()=>{
      if (!current() || !canCheck())return;
      const target=recipients.find(state,pg.uid);
      if(!recipients.usable(target) || pg.scope!==(state.adminScope||'ALL')) return error('用户或站点已变化，未发放。请撤销后重新核对。');
      if(recipients.used(pg.ref,state,pg))return error('该工单已占用，未发放。请核对原单。');
      const {amountRM,maker,reason,ref,uid}=pg, checker=check.value, pool=PR.PROMO_FINANCE;
      if(r2(pool.redeemEscrowUsedRM+amountRM)>pool.redeemEscrowCapRM)return error('托管池余额不足，未发放。');
      const owner=wallets.emailForUid(uid);
      const unlocked=owner===wallets.owner()?state.firstDepositCompleted:
        (PV_ACCOUNT_SESSION.accountHasDeposited(owner) ?? target.firstDepositCompleted);
      if(!wallets.adjustAccountBalance(uid,unlocked?{free:amountRM}:{locked:amountRM}))return error('当前无法核对收款人。');
      state.pendingGift=null;
      PR.ADMIN_GIFTS.unshift({id:'GFT-'+(902+PR.ADMIN_GIFTS.length),uid,amountRM,reason,ref,dualSign:maker+' + '+checker,
        at:PR.getClockDate()+' '+new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Bangkok'}).format(new Date())});
      pool.redeemEscrowUsedRM=r2(pool.redeemEscrowUsedRM+amountRM);
      pool.rows[3].committedRM=r2(pool.rows[3].committedRM+amountRM);
      pool.unredeemedFreeLiabilityDeltaRM=r2(pool.unredeemedFreeLiabilityDeltaRM+amountRM);
      state.opsToastType=''; state.opsToast=`已向 ${uid} 发放 ${money(amountRM)}${unlocked?'可用':'锁定'}赠金 · ${ref}`;
      rerender();
    };
  }

  return { checkGrant, renderPeriodCard: periodCard, renderVoucherCard: voucherCard, renderCodesCard: renderCodes, renderDirectGiftCard, renderTopupBonusTab, renderWeeklyCheckinTab: window.PV_ADMIN_WEEKLY.renderWeeklyCheckinTab, savePeriod, renderRedeemCodesTab, bindEvents };
})();

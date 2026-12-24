window.PV_ADMIN_WEEKLY = (function () {
  'use strict';
  const PR = window.PV_PROMOS, D = window.PV_DATA, prize = window.PV_PRIZE;
  const money = amount => D.fmtMoney(amount, 'th');
  const typeName = {CREDITS: '赠金', TOPUP_BONUS: '充值加码券', SHIPPING_VOUCHER: '运费抵扣券'};
  const voucherTypes = new Set(['TOPUP_BONUS', 'SHIPPING_VOUCHER']);
  const isVoucherType = type => voucherTypes.has(type);
  const validDaysFor = day => Number.isSafeInteger(day?.validDays) && day.validDays > 0 ? day.validDays : 30;
  const templates = new Map();
  for (const {dayNo, dow, zhDow, claimed, isGrandPrize, ...reward} of PR.getWeekRecord(PR.addWeeks(PR.getCurrentWeekStart(),-1)).days) {
    if (isVoucherType(reward.type) && (!Number.isSafeInteger(reward.validDays) || reward.validDays < 1)) reward.validDays = 30;
    if (!templates.has(reward.type)) templates.set(reward.type, reward);
  }
  const rewardTemplate = type => {
    const reward = templates.get(type);
    if (!reward) return reward;
    const copy = {...reward};
    if (isVoucherType(type)) copy.validDays = validDaysFor(copy); else delete copy.validDays;
    return copy;
  };
  const range = start => [start, PR.addDays(start, 6)].map(d => d.slice(5).replace('-', '/')).join('–');
  const badge = (label, color) => `<span class="l-badge ${color}">${label}</span>`;
  function weekBadge(rec, current) {
    if (rec.weekStart < current) return badge('已结束', 'gray');
    if (!rec.configured) return badge('未配置', 'amber');
    if (!rec.enabled) return badge('已暂停', 'gray');
    return rec.weekStart === current ? badge('进行中', 'blue') : badge('待生效', 'gray');
  }
  function selector(selected, current, next) {
    const previous = PR.addWeeks(current, -1);
    return `<div class="luka-card"><div class="promo-toolbar" aria-label="选择自然周">
      ${PR.listWeekStarts().map(start => {
        const rec = PR.getWeekRecord(start);
        const prefix = start === current ? '本周' : start === next ? '下周' : start === previous ? '上周' : '';
        const status = start < current ? '只读归档' : start === current && rec.enabled ? '进行中' : rec.enabled ? '已排期' : rec.configured ? '已暂停' : '未配置';
        const color = start < current || !rec.enabled && rec.configured ? 'gray' : rec.configured ? 'blue' : 'amber';
        return `<button type="button" class="luka-btn sm" aria-pressed="${start === selected}" data-week-view="${start}">
          ${prefix} ${range(start)} ${badge(status,color)}</button>`;
      }).join('')}<button type="button" class="luka-btn sm" id="adm-week-add">+ 排期未来周</button>
    </div></div>`;
  }
  function scheduleWarning(next, current, selected) {
    if (selected === next) return '';
    const rec = PR.getWeekRecord(next);
    if (rec.enabled && rec.configured) return '';
    if (rec.configured) return `<div class="luka-toast promo-toolbar is-info">
      <span>下周（${range(next)}）已暂停，原奖励和预算已保留。</span>
      <button type="button" class="luka-btn sm" data-week-view="${next}">查看原排期</button>
    </div>`;
    const urgent = PR.WEEKLY_LOGIN.todayDayNo >= 5;
    return `<div class="luka-toast promo-toolbar ${urgent ? 'is-err' : 'is-info'}">
      <span>${urgent ? `预警：下周（${range(next)}）尚未排期启用，周一 00:00 ICT 将自动关闭周签防误发。`
        : `提示：下周（${range(next)}）尚未配置排期，届时周一 00:00 ICT 将自动关闭周签。`}</span>
      <button type="button" class="luka-btn sm" data-week-copy="${next}" ${PR.getWeekRecord(current).configured ? '' : 'disabled'}>复制本周并排期下周（${range(next)}）</button>
    </div>`;
  }
  function rewardPicker(d, start, locked) {
    const image = reward => prize.image(reward.type, {...reward, decorative: true});
    const current = image(d) + typeName[d.type];
    if (locked) return current;
    return `<details class="admin-prize-picker"><summary aria-label="${d.zhDow}奖励类型">${current}</summary>
      ${[...templates.keys()].map(type => { const reward = rewardTemplate(type); return `<button class="luka-btn admin-prize-choice" data-week="${start}" data-prize-day="${d.dayNo}" data-prize-type="${reward.type}">
        ${image(reward)}${typeName[reward.type]}</button>`; }).join('')}
    </details>`;
  }
  function amountEditor(d, start) {
    const field = (name, label, value, step = '0.01', min=step) => `<label>${label}<input class="luka-input num" type="number"
      name="${name}" value="${value}" min="${min}" step="${step}" required></label>`;
    const validity = isVoucherType(d.type) ? field('validDays', '有效天数', validDaysFor(d), '1') : '';
    const fields = d.type === 'TOPUP_BONUS'
      ? field('pct','加赠比例 %',d.bonusPermille / 10, '0.1') + field('minimum','最低充值 THB',d.minTopupRM,'0.01',0) + field('maximum','适用上限 THB',d.maxTopupRM) + field('cap','最高赠金 THB',d.bonusCapRM ?? PR.dayMaxCapRM(d)) + validity
      : d.type === 'CREDITS' ? field('amount','赠金 THB',d.valueRM)
      : field('amount','抵扣 THB（0 免一箱）',d.maxDiscountRM,'0.01',0) + validity;
    return `<form class="weekly-edit" data-edit-day="${d.dayNo}" data-week="${start}">${fields}<button class="luka-btn sm">保存</button></form>`;
  }
  function payoutCard(rec) {
    return `<section class="luka-card"><h2 class="luka-card-title">该周发放统计与领取记录</h2>
      <p class="promo-toolbar num">已用预算 ${money(rec.usedBudgetRM)} · 剩余 ${money(rec.maxBudgetRM - rec.usedBudgetRM)} · 最近领取 ${rec.payouts.length} 笔</p>
      <div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>单号</th><th>玩家 UID</th><th>日期 / 星期</th><th>奖励内容</th><th>成本上限</th><th>时间（ICT）</th></tr></thead>
      <tbody>${rec.payouts.slice().sort((a,b) => b.at.localeCompare(a.at)).map(p => `<tr><td class="mono">${D.esc(p.id)}</td><td class="mono">${D.esc(p.uid)}</td>
        <td>${PR.addDays(rec.weekStart, p.dayNo - 1)} · ${rec.days[p.dayNo - 1].zhDow}</td><td>${D.esc(p.rewardLabel)}</td>
        <td class="num">${money(p.costRM)}</td><td class="num">${D.esc(p.at)}</td></tr>`).join('') || '<tr><td colspan="6">该周暂无领取记录</td></tr>'}</tbody></table></div></section>`;
  }
  function featureControl(day, start, locked) {
    const selected=day.isGrandPrize===true;
    return `<label class="weekly-grand" title="${locked?'已锁定':'在签到页突出显示这份奖励'}">
      <input type="checkbox" aria-label="${D.esc(day.zhDow)}大奖" data-week="${start}" data-grand-day="${day.dayNo}" ${selected?'checked':''} ${locked?'disabled':''}>
      ${window.PV_CHECKIN.mark()}
    </label>`;
  }
  function renderWeeklyCheckinTab(state = {}) {
    PR.syncWeekWindow();
    const current = PR.getCurrentWeekStart(), next = PR.getNextWeekStart();
    const start = state.weekView || current, rec = PR.getWeekRecord(start), past = start < current;
    const header = selector(start, current, next) + scheduleWarning(next, current, start);
    if (!rec.configured) return header + `<section class="luka-card"><h2 class="luka-card-title">${range(start)} 周签未配置</h2>
      <p>该周福利页将隐藏周签。</p>${start > current ? `<div class="promo-toolbar"><button class="luka-btn primary" data-week-copy="${start}" ${PR.getWeekRecord(current).configured ? '' : 'disabled'}>复制本周配置并排期（${range(start)}）</button>
        <button class="luka-btn" data-week-default="${start}">启用默认模板（每天 THB 1 赠金）</button></div>` : ''}</section>`;
    const {weekMaxValue, weekSubsidyPct, weekAlert} = PR.getWeekSubsidySummary(rec);
    const isCurrent = start === current;
    const playerState = d => {
      const day = PR.WEEKLY_LOGIN.days[d.dayNo - 1];
      const issue = day && !day.claimed && day.dayNo >= PR.WEEKLY_LOGIN.todayDayNo && PR.prizeUnavailable(day,PR.WEEKLY_LOGIN);
      if (issue) return issue==='budget'?'已领完':'待配置';
      const status = window.PV_REWARDS.dayStatus(day, PR.WEEKLY_LOGIN.todayDayNo, PR.isWeeklyQualified(), PR.isTodayClaimable());
      return {Claimed:'已领取', Missed:'已错过', Locked:'未达门槛', Ready:'今日可领', Unavailable:'暂不可领', Upcoming:'待开放'}[status];
    };
    const preview=state.weekPreview===true;
    const rate = weekSubsidyPct === null ? '免费周 · 按绝对预算封顶' : `满签补贴率 ${weekSubsidyPct.toFixed(2)}%${weekAlert ? ' · 超过 10% 红线' : ''}`;
    return header + `<section class="luka-card"><div class="promo-toolbar"><h2 class="luka-card-title">${range(start)} 每周签到配置</h2>
      ${weekBadge(rec,current)}${past ? badge('只读归档','gray') : ''}${badge(rate,weekAlert ? 'red' : 'blue')}
      <button type="button" class="luka-btn sm" data-week-preview aria-expanded="${preview}" aria-controls="weekly-visual">${preview?'收起预览':'预览效果'}</button></div>
      <div class="weekly-visual checkin-pass" id="weekly-visual" ${preview?'':'hidden'}>${preview?window.PV_CHECKIN.preview(rec):''}</div>
      <form class="luka-form-grid promo-form" data-week-meta="${start}">
        <label>累计实付充值门槛 THB<input class="luka-input num" type="number" name="min" value="${rec.minTopupRM}" min="0" step=".01" ${past ? 'disabled' : ''} required></label>
        <label>该周预算上限 THB<input class="luka-input num" type="number" name="cap" value="${rec.maxBudgetRM}" min="${Math.max(1000,rec.usedBudgetRM)}" step=".01" ${past ? 'disabled' : ''} required></label>
        <button class="luka-btn primary" ${past ? 'disabled' : ''}>保存并同步测算</button>
        <button type="button" class="luka-btn" data-week-toggle="${start}" ${past ? 'disabled' : ''}>${rec.enabled ? '暂停' : '启用'}该周</button></form>
      <div class="luka-table-wrap"><table class="luka-table"><thead><tr><th>自然日</th><th>奖励类型</th><th class="weekly-grand-head" title="勾选后突出展示该日奖品，不改变奖额">大奖</th><th>权益与限额</th><th style="text-align:right">最高成本</th><th>配置状态</th>${isCurrent ? '<th>当前玩家</th>' : ''}</tr></thead>
      <tbody>${rec.days.map(d => {
        const locked = past || (start === current && (d.dayNo < PR.WEEKLY_LOGIN.todayDayNo || PR.weekDayClaimed(start, d.dayNo)));
        const validity = isVoucherType(d.type) ? ` · 有效 ${validDaysFor(d)} 天` : '';
        const terms = d.type === 'TOPUP_BONUS' ? `满 ${money(d.minTopupRM)} 加赠 ${d.bonusPermille / 10}%，最高按 ${money(d.maxTopupRM)} 计算${validity}` : D.esc(d.zhLabel) + validity;
        return `<tr><td>${d.zhDow}</td><td>${rewardPicker(d,start,locked)}</td><td class="weekly-grand-cell">${featureControl(d,start,locked)}</td><td><div class="weekly-terms"><span>${terms}</span>${locked ? '' : `<details class="weekly-edit-pop"><summary class="luka-btn sm">修改数值</summary>${amountEditor(d,start)}</details>`}</div></td>
          <td class="num luka-num-nowrap" style="text-align:right">${money(PR.dayMaxCapRM(d))}</td><td>${badge(locked ? '已锁定' : '可编辑',locked ? 'gray' : 'blue')}</td>${isCurrent ? '<td>' + playerState(d) + '</td>' : ''}</tr>`;
      }).join('')}</tbody><tfoot><tr><td colspan="4">7 日满签最高成本</td><td class="num" style="text-align:right">${money(weekMaxValue)}</td><td></td>
        ${isCurrent ? `<td>累计实付 ${money(PR.WEEKLY_LOGIN.userWeeklyNetTopupRM)}</td>` : ''}</tr></tfoot></table></div></section>${payoutCard(rec)}`;
  }
  function bindWeeklyEvents(mount, state, rerender) {
    const finish = (result, message, target) => {
      state.opsToastType = result.ok ? '' : 'err';
      state.opsToast = result.ok ? message : result.msg;
      if (result.ok && target) state.weekView = target;
      rerender();
    };
    mount.querySelectorAll('[data-week-view]').forEach(b => b.onclick = () => {
      state.weekView = b.dataset.weekView; state.opsToast = ''; rerender();
    });
    const add = mount.querySelector('#adm-week-add');
    if (add) add.onclick = () => {
      const start = PR.addWeeks(PR.listWeekStarts().at(-1), 1);
      PR.WEEKLY_LEDGER[start] = PR.getWeekRecord(start);
      state.weekView = start; state.opsToast = ''; rerender();
    };
    mount.querySelectorAll('[data-week-copy], [data-week-default]').forEach(b => b.onclick = () => {
      const start = b.dataset.weekCopy || b.dataset.weekDefault;
      const result = b.dataset.weekCopy ? PR.copyWeekConfig(PR.getCurrentWeekStart(), start) : PR.setupDefaultWeek(start);
      finish(result, '该周已排期，请核对七日权益和预算。', start);
    });
    mount.querySelectorAll('[data-week-meta]').forEach(f => f.onsubmit = e => {
      e.preventDefault();
      finish(PR.saveWeekMeta(f.dataset.weekMeta, {minTopupRM: f.elements.min.valueAsNumber, maxBudgetRM: f.elements.cap.valueAsNumber}), '门槛与预算已更新');
    });
    mount.querySelectorAll('[data-week-toggle]').forEach(b => b.onclick = () => {
      const start = b.dataset.weekToggle;
      finish(PR.saveWeekMeta(start, {enabled: !PR.getWeekRecord(start).enabled}), '该周状态已更新');
    });
    const panel=mount.querySelector('#weekly-visual'), preview=mount.querySelector('[data-week-preview]');
    const draw=()=>{ if (panel && !panel.hidden) panel.innerHTML=window.PV_CHECKIN.preview(PR.getWeekRecord(state.weekView||PR.getCurrentWeekStart())); };
    if (preview) preview.onclick=()=>{
      state.weekPreview=panel.hidden;
      panel.hidden=!state.weekPreview;
      preview.textContent=panel.hidden?'预览效果':'收起预览';
      preview.setAttribute('aria-expanded',String(!panel.hidden));
      if(panel.hidden)panel.replaceChildren();else draw();
    };
    mount.querySelectorAll('[data-grand-day]').forEach(input=>input.onchange=()=>{
      const {week,grandDay}=input.dataset;
      const result=PR.updateWeekDay(week,Number(grandDay),d=>{d.isGrandPrize=input.checked;});
      if(!result.ok){input.checked=!input.checked;finish(result,'');return;}
      draw();
    });
    mount.querySelectorAll('[data-prize-day]').forEach(b => b.onclick = () => {
      const reward=rewardTemplate(b.dataset.prizeType);
      if(!reward)return finish({ok:false,msg:'奖励模板不可用，请重新核对排期。'},'');
      finish(PR.updateWeekDay(b.dataset.week,Number(b.dataset.prizeDay),()=>reward),'奖励类型已更新');
    });
    mount.querySelectorAll('[data-edit-day]').forEach(f => f.onsubmit = e => {
      e.preventDefault();
      const {week, editDay} = f.dataset, number = key => f.elements[key].valueAsNumber;
      const day = PR.getWeekRecord(week).days[Number(editDay) - 1];
      const validDays = isVoucherType(day.type) ? number('validDays') : null;
      if (isVoucherType(day.type) && (!Number.isSafeInteger(validDays) || validDays < 1))
        return finish({ok:false, msg:'券有效天数须为正整数'}, '');
      if (day.type === 'TOPUP_BONUS' && (number('pct') > 100 || number('minimum') < 0 || number('maximum') < number('minimum')))
        return finish({ok:false, msg:'加赠比例须在 100% 以内，适用上限须达到最低充值额'}, '');
      finish(PR.updateWeekDay(week, Number(editDay), d => {
        if (d.type === 'TOPUP_BONUS') Object.assign(d, {bonusPermille: Math.round(number('pct') * 10),
          minTopupRM:number('minimum'), maxTopupRM: number('maximum'), bonusCapRM: number('cap'), label: number('pct') + '%'});
        else Object.assign(d, {[d.type === 'CREDITS' ? 'valueRM' : 'maxDiscountRM']: number('amount'), label: money(number('amount'))});
        if(d.type==='SHIPPING_VOUCHER')d.oneBox=d.maxDiscountRM===0;
        if (isVoucherType(d.type)) d.validDays = validDays; else delete d.validDays;
        d.zhLabel = d.type === 'SHIPPING_VOUCHER' && d.maxDiscountRM===0 ? '免一箱基础运费' : d.label + ' ' + typeName[d.type];
      }), '奖励条件已保存');
    });
  }
  return {renderWeeklyCheckinTab, bindWeeklyEvents};
})();

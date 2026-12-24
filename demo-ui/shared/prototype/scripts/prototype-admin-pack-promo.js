window.PV_ADMIN_PACK_PROMO = (() => {
  const D = window.PV_DATA, PP = window.PV_PACK_PROMO;
  const types = {EVENT:'限时专场', DISCOUNT:'限时特惠价', LIMITED:'限量发售', GRAIL_UP:'大奖加码'};
  function locationsBadge(pack) {
    const active = PP.getActivePackPromo(pack);
    const label = active ? '首页角标 · 抽奖页' + (active.syncRewards ? ' · 福利页' : '') : '当前未展示';
    return `<span class="l-badge ${active ? 'blue' : 'gray'}">${label}</span>`;
  }
  function render(pack, open) {
    const p = pack.promo || {}, today = window.PV_PROMOS.getClockDate();
    const check = (key, title) => `<label><input type="checkbox" name="${key}" ${p[key] ? 'checked' : ''}> ${title}</label>`;
    const input = (key, title, type = 'text', attrs = '', fallback = '') => `<label>${title}
      <input class="luka-input" name="${key}" type="${type}" value="${D.esc(p[key] ?? fallback)}" ${attrs}></label>`;
    return `<details class="luka-card pack-promo-editor" ${open ? 'open' : ''}>
      <summary>活动卡包设置（同步首页角标 · 抽奖页 · 福利页）</summary>
      <form>
        <div style="display:flex; align-items:center; gap:8px">${check('enabled', '启用卡包活动')}<span data-locations>${locationsBadge(pack)}</span></div>
        <div class="luka-form-grid luka-form-grid-2">
          <label>活动类型<select class="luka-select" name="type">${Object.entries(types).map(([key,title]) =>
            `<option value="${key}" ${p.type === key ? 'selected' : ''}>${title}</option>`).join('')}</select></label>
          ${input('badge', '短角标（可选）', 'text', 'maxlength="14"')}
        </div>
        <div data-fields="DISCOUNT">${input('promoPriceRM', '活动单价 THB', 'number', 'min=".01" step=".01" required')}</div>
        <div class="luka-form-grid luka-form-grid-2" data-fields="LIMITED">
          ${input('limitedTotal', '限量总数', 'number', 'min="1" step="1" required')}
          ${input('limitedLeft', '剩余包数', 'number', 'min="0" step="1" required')}
        </div>
        <div class="luka-form-grid luka-form-grid-2">
          ${input('startsAt', '开始日期（ICT）', 'date', 'required', today)}
          ${input('endsAt', '结束日期（含当日，ICT）', 'date', 'required', today)}
          ${input('headline', '福利页标题（可选）')}${input('desc', '活动说明（可选）')}
          ${check('pinToTop', '首页置顶')}${check('syncRewards', '同步展示到福利活动页')}
        </div>
        <output aria-live="polite"></output>
        <div><button class="luka-btn primary" type="submit">保存活动设置</button></div>
      </form></details>`;
  }
  function bind(mount, pack, ps) {
    const section = mount.querySelector('.pack-promo-editor');
    if (!section) return;
    const form = section.querySelector('form'), f = form.elements, status = form.querySelector('output');
    section.ontoggle = () => { ps.promoOpen = section.open; };
    function sync() {
      form.querySelector('[type="submit"]').textContent = f.enabled.checked ? '保存并启用活动' : '保存未启用配置';
      form.noValidate = !f.enabled.checked;
      form.querySelectorAll('[data-fields]').forEach(group => {
        group.hidden = group.dataset.fields !== f.type.value;
        group.querySelectorAll('input').forEach(el => el.disabled = group.hidden);
      });
    }
    form.onchange = sync;
    sync();
    form.onsubmit = e => {
      e.preventDefault();
      const p = {enabled:f.enabled.checked, type:f.type.value, badge:f.badge.value.trim(), headline:f.headline.value.trim(),
        desc:f.desc.value.trim(), startsAt:f.startsAt.value, endsAt:f.endsAt.value,
        pinToTop:f.pinToTop.checked, syncRewards:f.syncRewards.checked};
      if (p.type === 'LIMITED') {
        p.limitedTotal = f.limitedTotal.valueAsNumber;
        p.limitedLeft = f.limitedLeft.valueAsNumber;
      }
      if (p.type === 'DISCOUNT') p.promoPriceRM = f.promoPriceRM.valueAsNumber;
      if (p.enabled && p.endsAt < p.startsAt) status.textContent = '结束日期须等于或晚于开始日期。';
      else if (p.enabled && p.type === 'DISCOUNT' && !PP.safeDiscount(pack, p.promoPriceRM))
        status.textContent = '活动单价须低于原价，且按当前奖池计算的净毛利须达到 5.5%。';
      else if (p.enabled && p.type === 'LIMITED' && p.limitedLeft > p.limitedTotal)
        status.textContent = '剩余包数不能超过限量总数。';
      else {
        p.rev = (pack.promo?.rev ?? (pack.promo?.enabled ? 1 : 0)) + 1;
        pack.promo = p;
        section.querySelector('[data-locations]').innerHTML = locationsBadge(pack);
        status.textContent = '活动设置已保存。';
      }
    };
  }
  return {render, bind};
})();

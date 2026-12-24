// Offline Rewards prototype. The input is a query. Only a chosen UID can receive an award.
window.PV_REWARD_RECIPIENTS = (() => {
  'use strict';
  const D = window.PV_DATA;
  const allowed = state => ['TH', 'ALL'].includes(state.adminScope || 'ALL');
  function recipients(state) {
    if (!allowed(state)) return [];
    const directory = new Map();
    for (const row of window.PV_ACCOUNT_SESSION.rewardAccounts()) {
      if (row.site && row.site !== 'TH') continue;
      const frozen = row.frozen || (row.uid === state.userUid && state.accountFrozen);
      directory.set(row.uid, {...row, frozen, current:row.uid === state.userUid});
    }
    return [...directory.values()];
  }
  const find = (state, uid) => recipients(state).find(u => u.uid === uid);
  const usable = u => u && !u.frozen && !u.conflict && !!PV_PROMO_WALLETS.emailForUid(u.uid);
  function used(ref, state, own) {
    const key = s => String(s || '').trim().toUpperCase();
    const same = s => key(s) === key(ref);
    return PV_PROMOS.ADMIN_GIFTS.some(g => same(g.ref)) || PV_PROMO_WALLETS.all().some(v => same(v.case_ref)) ||
      [state.pendingVoucher,state.pendingGift,state.pendingUserAdj].some(p => p && p !== own && same(p.case_ref || p.ref));
  }
  function field(state) {
    return `<div class="reward-recipient">
      <label for="reward-user-search">目标用户</label>
      <input id="reward-user-search" class="luka-input" type="search" role="combobox" autocomplete="off"
        aria-autocomplete="list" aria-expanded="false" aria-controls="reward-candidates" aria-describedby="reward-selection"
        placeholder="搜索 UID 或脱敏昵称" ${allowed(state) ? '' : 'disabled'}>
      <input type="hidden" name="uid">
      <div role="listbox" aria-label="匹配用户" id="reward-candidates" hidden></div>
      <span id="reward-selection" class="luka-field-hint" role="status">${allowed(state) ? '' : '当前站点不可发放'}</span>
    </div>`;
  }
  function bind(form, state) {
    const q = form.querySelector('#reward-user-search'), uid = form.elements.uid;
    const list = form.querySelector('#reward-candidates'), note = form.querySelector('#reward-selection');
    const submit = form.querySelector('[data-voucher-request],#adm-new-gift');
    let chosen = '', active = -1, rows = [];
    function close() {
      list.hidden = true;
      q.setAttribute('aria-expanded','false');
      q.removeAttribute('aria-activedescendant');
      active = -1;
    }
    function clear() {
      chosen = uid.value = '';
      submit.disabled = true;
      form.querySelector('output').textContent = '';
    }
    function choose(index) {
      const u = find(state, rows[index]?.uid);
      if (!usable(u)) { clear(); close(); note.textContent='此用户不可发放，请重新选择'; return; }
      chosen = uid.value = q.value = u.uid;
      note.textContent = '已选 · ' + u.handle + (u.current ? '（当前玩家）' : '');
      submit.disabled = false;
      close();
      q.focus({preventScroll:true});
      q.select();
    }
    function search() {
      close();
      const term = q.value.trim().toLowerCase();
      rows = recipients(state).filter(u => [u.uid,u.handle].some(v => v.toLowerCase().includes(term)));
      const total = rows.length;
      rows = rows.slice(0,8);
      if (!total) { note.textContent='找不到用户，请核对 UID 或脱敏昵称'; return; }
      note.textContent = total>8 ? '仅显示前 8 人，请细化搜索' : '请选择一位用户';
      list.innerHTML = rows.map((u,i) => {
        const flag = u.conflict ? '账号待核对' : u.frozen ? '已冻结' : u.current ? '当前玩家' : '';
        return `<div id="reward-option-${i}" role="option" data-index="${i}" aria-disabled="${!usable(u)}" aria-selected="false">
          <span class="mono">${D.esc(u.uid)}</span><span>${D.esc(u.handle)}</span>${flag?`<small>${flag}</small>`:''}</div>`;
      }).join('');
      q.setAttribute('aria-expanded','true');
      list.hidden = false;
    }
    q.onfocus = q.onclick = () => { if (!chosen && list.hidden) search(); };
    q.oninput = () => {clear(); search();};
    q.onblur = close;
    list.onmousedown = event => event.preventDefault();
    list.onclick = event => {
      const opt=event.target.closest('[role=option]');
      if (opt && !list.hidden && opt.getAttribute('aria-disabled')==='false') choose(Number(opt.dataset.index));
    };
    q.onkeydown = event => {
      if(event.isComposing)return;
      if(event.key==='Escape') {
        event.preventDefault();
        if(list.hidden && chosen){clear(); q.value=''; note.textContent='已取消选择';}
        close();
      } else if (event.key==='Enter') {
        event.preventDefault();
        if (!list.hidden && active>=0) choose(active);
        else if (!chosen) search();
      } else if (['ArrowDown','ArrowUp'].includes(event.key)) {
        event.preventDefault();
        if (chosen) { clear(); q.value=''; }
        if (list.hidden) search();
        const step=event.key==='ArrowDown'?1:-1;
        for (let n=0;n<rows.length;n++){
          active = ((active<0 && step<0 ? 0 : active)+step+rows.length)%rows.length;
          if (usable(rows[active])) break;
        }
        if (!usable(rows[active])) { active=-1; return; }
        [...list.children].forEach((opt,i)=>opt.setAttribute('aria-selected',String(i===active)));
        const option=list.children[active];
        q.setAttribute('aria-activedescendant',option.id);
        option.scrollIntoView({block:'nearest'});
      }
    };
    return () => {
      const who = find(state,chosen);
      if (chosen && chosen===q.value && chosen===uid.value && usable(who)) return who;
      clear(); note.textContent='请重新选择可用用户';
      return null;
    };
  }
  return {field,bind,find,usable,used,allowed};
})();

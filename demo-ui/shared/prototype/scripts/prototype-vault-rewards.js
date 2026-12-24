// Vault. Single-card Sell Back is immediate. Multi-card decisions pass through a review step.
window.PV_VAULT_REWARDS = (function () {
  'use strict';
  const D=window.PV_DATA, L=window.PV_LEDGER, M=window.PV_MODALS, U=window.PV_VAULT_UI;
  const W=window.PV_PROMO_WALLETS, SL=window.PV_SLAB, AS=window.PV_AUTH_SHIP, esc=D.esc;
  const buybackQuote=(items,state)=>L.quoteCommunityBuyback(items,state);
  const buybackAmount=(items,state)=>{const q=buybackQuote(items,state);return q.ok?q.creditRM:U.sum(items,.93);};
  const staleText=state=>U.pick(state,'The Sell Back quote changed. Review this card again.','Sebut harga Jual Balik berubah. Semak kad ini semula.','卖回报价已变化，请重新核对这张卡。','賣回報價已變更，請重新核對這張卡。');
  const icon = {
    help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.55 2.55 0 1 1 4.1 2.1C12.6 11.8 12 12 12 13.6M12 17h.01"/>',
    ship:'<path d="m3 7 9-4.8L21 7v10l-9 4.8L3 17zM3 7l9 4.8L21 7m-9 4.8v10M7.5 4.6l9 4.8v4"/>',
    check:'<path d="m5 12 4.5 4.5L19 7"/>',
    arrow:'<path d="M19 12H5m7-7-7 7 7 7"/>',
    next:'<path d="m9 5 7 7-7 7"/>'
  };
  const glyph = k => `<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icon[k]}</svg>`;
  const modalOpen = () => !document.getElementById('pv-modal-backdrop').classList.contains('hidden');
  let refreshWindow, afterDialog, lastOwner, shippingPicks=new WeakSet();
  function renderVault(state,refresh) {
    clearTimeout(refreshWindow);
    afterDialog?.disconnect();
    const mount=document.getElementById('view-vault-mount');
    const t=(...a)=>U.pick(state,...a), money=n=>U.money(state,n);
    const items=W.myVaultItems(D.VAULT_ITEMS), locked=items.filter(U.locked);
    const cards=items.filter(it=>it.tab==='cards' && !U.locked(it));
    // The ordinary selection belongs to the Sell Back review. Never write a
    // shipping choice into it, even when the same card has both rights.
    const owner=state.isAuthenticated?(state.userUid||D.USER_WATERMARK.uid):null;
    if (owner!==lastOwner) {
      if(lastOwner!==undefined)items.forEach(it=>{it.selected=false;});
      lastOwner=owner;
      shippingPicks=new WeakSet();
    }
    const $=sel=>mount.querySelector(sel);
    const guarded=fn=>e=>{
      if (modalOpen() || !e.currentTarget.isConnected || state.view!=='vault') return;
      fn(e);
    };
    const faq=t('FAQ','Soalan lazim','常见问题','常見問題');
    const methodsButton=`<button type="button" id="v-methods" aria-label="${t('Payout methods','Kaedah bayaran','收款方式','收款方式')}">${D.ICONS.wallet}<span>${t('Payouts','Bayaran','收款方式','收款方式')}</span></button>`;
    const faqButton=`<button type="button" id="v-faq">${glyph('help')}<span>${faq}</span></button>`;
    function bindTools(){
      if($('#v-methods'))$('#v-methods').onclick=guarded(()=>window.PV_VAULT_CHECKOUT.methods(state,refresh));
      $('#v-faq').onclick=guarded(()=>window.PV_VAULT_FAQ.open(state));
    }
    if (!state.isAuthenticated || (!cards.length && !locked.length)) {
      const guest=!state.isAuthenticated;
      const sent=!guest && state.lastShipmentOrder && D.ORDERS.some(o=>o.id===state.lastShipmentOrder &&
        o.kind==='shipment' && o.uid===(state.userUid||D.USER_WATERMARK.uid));
      const kind=guest?'guest':sent?'sent':'vault';
      const empty=window.PV_UI_UX.renderEmpty(kind,state.lang);
      mount.innerHTML=`<section class="vl" data-no-i18n="1">
        <div class="vl-tools">${guest?'':methodsButton}${faqButton}</div>${empty}</section>`;
      bindTools();
      $('.acct-empty-cta').onclick=guarded(()=>{
        if (guest) return AS.openAuthBindModal(state,refresh,{mode:'login'});
        if(sent){
          state.view='account';state.acctTab='activity';state.activitySub='shipments';
          refresh();window.scrollTo({top:0,behavior:'instant'});
          window.PV_VAULT_FOCUS.focusView('#view-account-mount');return;
        }
        state.view='home';refresh();window.scrollTo({top:0,behavior:'instant'});
      });
      return;
    }
    if (cards.length) state.lastShipmentOrder=null;
    for (const it of cards) U.remember(it,state);
    if (!cards.length) state.vaultTab='locked';
    if (!locked.length || state.vaultTab!=='locked') state.vaultTab='cards';
    const bonus=state.vaultTab==='locked';
    const shipping=!bonus && state.vaultCheckoutMode==='ship';
    const rows=bonus ? locked : cards;
    const eligible=bonus ? [] : cards.filter(it => shipping ? U.shippable(it) : U.canSell(it));
    if(shipping)for(const it of cards)if(!U.shippable(it))shippingPicks.delete(it);
    const picked=it=>shipping ? shippingPicks.has(it) : it.selected;
    const mark=(it,checked)=>{
      if(!shipping)it.selected=checked;
      else if(checked)shippingPicks.add(it);
      else shippingPicks.delete(it);
    };
    const chosen=eligible.filter(picked), n=chosen.length;
    const selection=!!n || shipping;
    const label=t('Vault','Koleksi','藏品库','藏品庫');
    const ship=t('Ship','Hantar','发货','發貨');
    const all=t('Select all','Pilih semua','全选','全選');
    const mode=bonus?'locked':shipping?'shipping':selection?'batch':'single';
    const moneyOf=(it,p)=>money(U.sum([it],p));
    const data=(it)=>esc(it.id);
    const onlyLocked=t('Locked bonus','Bonus terkunci','待解锁赠品','待解鎖贈品');
    const selCount=t(`${n} selected`,`${n} dipilih`,`已选 ${n} 张`,`已選 ${n} 張`);
    const selectTitle = n ? selCount : all;
    const slots = it => it.slots===0?LP_CAPACITY.one(state.lang):t(`${it.slots} ${it.slots===1?'slot':'slots'}`,`${it.slots} slot`,`${it.slots} 格`,`${it.slots} 格`);
    function cashAction(it) {
      const plan=U.cashPlan([it],state);
      const small=plan.err==='CASHOUT_SPLIT_UNSATISFIABLE';
      const blocked=!(plan.ok || plan.err==='NO_BOUND_DESTINATION' || small);
      const why = blocked ? U.reason(plan.err,state) : '';
      const over=plan.err==='EXCEEDS_WATERMARK_HEADROOM';
      const caption=over ? t('Over limit','Lebih had','超出限额','超出限額') :
        small ? t('Combine','Gabung','需合并','需合併') :
        blocked ? t('Unavailable','Tidak tersedia','暂不可用','暫不可用') : moneyOf(it,.85);
      return `<button type="button" class="vl-cash" data-v-cash85="${data(it)}" ${blocked?'aria-disabled="true"':''}
        aria-label="${esc(`${U.cash(state)} ${U.playerTitle(it,state.lang)} · ${why||caption}`)}" title="${esc(why||U.cash(state))}">
        <span>${U.cash(state)}</span><span class="num">${esc(caption)}</span>
      </button>`;
    }
    function row(it) {
      const id=data(it), delay=it.supplyMode==='PREORDER_QUOTA';
      const buyback=buybackAmount([it],state);
      const grade=(it.gradeEntity||it.grade_entity)&&(it.gradeScore||it.grade_score)&&SL.parseGrade(it);
      const standard=window.PV_PRICE_REVIEW.standard(it);
      const condition=standard ? '' : LP_CAPACITY.label(state.lang,it.reviewSpec?.unit)||
        (grade ? window.PV_VAULT_INSPECT.gradeText(it) : U.rawLabel(it,state.lang));
      const year=!standard && it.year;
      const enabled=eligible.includes(it), checked=enabled && picked(it);
      const note=U.listDeadline(it,state,shipping);
      const when=note?.date
        ? `<span class="vl-when">${esc(note.date)}${note.soon?`<b>${esc(note.time)}</b>`:esc(note.time)}</span>`
        : note?.time?`<b>${esc(note.time)}</b>${esc(note.after||'')}`:'';
      const extra=delay&&!bonus ? t('Pre-order · 72h sourcing','Pratempah · 72j perolehan','预购 · 采购时限 72 小时','預購 · 採購時限 72 小時') : '';
      const plainName=U.title(it);
      // Keep the full approved disclosure on the SKU, including the inspection view.
      const namedRandomRaw=it.reviewSpec?.unit==='raw' && it.reviewSpec.mode==='random' &&
        /随机|隨機|สุ่ม|\brandom\b/i.test(plainName);
      const listNotice=!namedRandomRaw && standard?.note;
      const cta = `<button type="button" class="vl-sell" data-v-bb93="${id}" ${(!enabled||state.accountFrozen)?'disabled':''}
        aria-label="${esc(`${U.sell(state)} ${U.playerTitle(it,state.lang)} +${money(buyback)}`)}"><span>${U.sell(state)}</span><b class="num">+${money(buyback)}</b></button>`;
      const shipNote=shipping && !enabled && !note ? U.blockedShipping(it,state) : '';
      const describe=[listNotice&&'note',extra&&'preorder',(note||shipNote)&&'time']
        .filter(Boolean).map(k=>'vl-'+k+'-'+id).join(' ');
      return `<li class="vl-row ${checked?'is-checked':''}" data-row="${id}">
        ${bonus?'':`<label class="vl-hit"><input type="checkbox" data-v-chk="${id}"${checked?' checked':''}${enabled?'':' disabled'} aria-label="${esc(`${t('Select','Pilih','选择','選擇')} ${U.playerTitle(it,state.lang)}`)}"></label>`}
        <button type="button" class="vl-card" data-v-preview="${id}"${describe?` aria-describedby="${describe}"`:''} aria-label="${esc(`${t('View','Lihat','查看','查看')} ${U.playerTitle(it,state.lang)}`)}">
          <span class="vl-art" aria-hidden="true">${SL.renderPrizeArt(it,'sz-vault')}</span>
          <span class="vl-copy"><strong>${esc(plainName)}</strong>
            ${condition||year?`<span class="vl-meta">
              ${condition?`<span class="vl-chip${grade?' vl-grade':''}">${esc(condition)}</span>`:''}
              ${year?`<span class="vl-chip vl-year">${esc(String(year))}</span>`:''}
            </span>`:''}
            ${extra?`<span class="vl-flag" id="vl-preorder-${id}">${esc(extra)}</span>`:''}
            ${listNotice?`<span class="vl-note" id="vl-note-${id}">${esc(listNotice)}</span>`:''}
            ${note||shipNote?`<span id="vl-time-${id}" class="vl-window${note?.closed?' is-closed':''}">${esc(note?.text??shipNote)}${when}</span>`:''}
          </span>
        </button>
        <span class="vl-price num"><small class="fmv-label">FMV</small> ${money(it.valRM)}</span>
        ${bonus ? '' : shipping ? `<b class="vl-units">${esc(slots(it))}</b>` : n ?
          `<b class="vl-quote num">+${money(buyback)}</b>`:
          `<div class="vl-actions">${cta}${cashAction(it)}</div>`}
      </li>`;
    }
    function dock() {
      if (!n || bonus) return '';
      if (shipping) {
        const zone = window.PV_GROWTH?.getDefaultAddress();
        const q=AS.quoteShipping(chosen,zone,state);
        const count=q.totalBoxes, used=q.totalSlots+'/'+(count*15);
        const boxes=t(count+(count===1?' box':' boxes'),count+' kotak',count+' 箱',count+' 箱');
        const units=t(used+' slots',used+' slot',used+' 格',used+' 格');
        return `<aside class="vl-dock vl-ship-dock">
          <div class="vl-boxes"><span aria-hidden="true">${window.PV_PRIZE.image('DELIVERY',{decorative:true})}</span>
            <div><strong>${esc(q.totalUnits?LP_CAPACITY.summary(state.lang,q.totalSlots,q.totalUnits):boxes)}</strong><span>${q.totalUnits?'':esc(units)}</span></div></div>
          <button type="button" class="vl-sell" id="v-ship-go">${t('Review shipping','Semak penghantaran','核对发货','核對發貨')}${glyph('next')}</button>
        </aside>`;
      }
      const plan=U.cashPlan(chosen,state);
      const buyback=buybackAmount(chosen,state);
      const blocked=!plan.ok && plan.err!=='NO_BOUND_DESTINATION';
      return `<aside class="vl-dock">
        <div class="vl-tally"><b>${esc(selCount)}</b><span>FMV ${money(U.sum(chosen))}</span></div>
        <div class="vl-batch">
          <button type="button" class="vl-sell" id="v-bulk-bb93" ${state.accountFrozen?'disabled':''}><span>${t('Sell selected','Jual pilihan','批量卖回','批量賣回')}</span><b class="num">+${money(buyback)}</b></button>
          <button type="button" class="vl-cash" id="v-bulk-ca85" ${blocked?'aria-disabled="true"':''}><span>${U.cash(state)}</span><span class="num">${money(U.sum(chosen,.85))}</span></button>
        </div>
        ${blocked?`<small role="status">${esc(U.reason(plan.err,state))}</small>`:''}
      </aside>`;
    }
    const selectBox=bonus ? `<span>${esc(onlyLocked)}</span>` :
      `<label class="vl-all"><input type="checkbox" id="v-sel-all" ${eligible.length?'':'disabled'} ${n&&n===eligible.length?'checked':''}>
        <span>${esc(selectTitle)}</span></label>`;
    const heading='FMV';
    const headingAction=shipping?t('Slots','Slot','占格','佔格') : n?U.sell(state):'';
    mount.innerHTML=`<section class="vl" data-mode="${mode}" data-no-i18n="1">
      <div class="vl-heading">
        <h1 tabindex="-1">${esc(shipping?t('Ship cards','Hantar kad','申请发货','申請發貨'):label)}</h1>
        <div class="vl-tools">
          ${locked.length&&cards.length?`<button type="button" data-vtab="${bonus?'cards':'locked'}">${bonus?label:`${onlyLocked} (${locked.length})`}</button>`:''}
          ${shipping||bonus?'':methodsButton}
          ${faqButton}
          ${bonus?'':`<button type="button" class="vl-toggle" data-vmode="${shipping?'sell':'ship'}">${glyph(shipping?'arrow':'ship')}${shipping?t('Back','Kembali','返回','返回'):ship}</button>`}
        </div>
      </div>
      ${shipping?`<p class="vl-ship-guide">${t('Apply before the deadline on each card.', 'Mohon sebelum tarikh akhir pada setiap kad.', '请在每张卡的截止时间前申请发货。', '請在每張卡的截止時間前申請發貨。')}</p>`:''}
      ${bonus?`<p class="vl-ship-guide">${t('Unlock with a qualifying first deposit.','Buka dengan deposit pertama yang layak.','完成符合条件的首充后解锁。','完成符合條件的首儲後解鎖。')} <button type="button" data-v-unlock>${t('Deposit','Deposit','充值','儲值')}</button></p>`:''}
      <div class="vl-surface">
        <div class="vl-cols">${selectBox}<span>${heading}</span>${bonus?'':`<span>${headingAction}</span>`}</div>
        <ul class="vl-list">${rows.map(row).join('')}</ul>
      </div>
      ${dock()}<div id="v-live" role="status" aria-live="polite"></div>
    </section>`;
    const rerender=(selector)=>{
      renderVault(state,refresh);
      if(selector) {
        const input=$(selector);
        input?.focus({preventScroll:true});
        if(input?.type==='checkbox')window.PV_CONTINUITY.select(input,n===0);
      }
    };
    const toggle = $('[data-vmode]');
    if (toggle) toggle.onclick=guarded(()=>{
      state.vaultCheckoutMode=shipping?'sell':'ship';
      shippingPicks=new WeakSet(shipping?[]:chosen.filter(U.shippable));
      rerender('[data-vmode]');
    });
    bindTools();
    const tab=$('[data-vtab]');
    if(tab) tab.onclick=guarded(()=>{state.vaultTab=tab.dataset.vtab;rerender('[data-vtab]');});
    const first=$('[data-v-unlock]');
    if(first) first.onclick=guarded(()=>M.openDepositModal(state,refresh));
    const master=$('#v-sel-all');
    if(master) {
      master.indeterminate=n>0&&n<eligible.length;
      master.onchange=guarded(()=>{ eligible.forEach(it=>mark(it,master.checked));rerender('#v-sel-all'); });
    }
    const report=(msg,where)=>{
      const msgBox=$('#v-live');
      msgBox.textContent=msg;
      if (where) where.after(msgBox);
    };
    const single=(it,el,e,quote)=>{
      if (e.detail>1 || n || shipping || el.disabled) return;
      if (!U.owned([it],state) || !U.canSell(it) || state.accountFrozen) return report(U.review(state),el);
      el.disabled=true;
      const result=L.executeCommunityBuyback(it,state,quote);
      if(!result.ok) {
        el.disabled=false;
        if(result.err==='QUOTE_STALE_REFRESH_REQUIRED'){state.toast=staleText(state);refresh(true);}
        else report(U.review(state),el);
        return;
      }
      const old=el.closest('.vl-row'), name=U.title(it);
      old.className='vl-row vl-done';
      old.innerHTML=`<span class="vl-receipt" role="status" tabindex="-1">${glyph('check')}<span>${esc(name)} · ${U.sold(state)}</span><b class="num">+${money(result.creditRM)}</b></span>`;
      old.querySelector('.vl-receipt').focus({preventScroll:true});
      state.toast='';refresh(true);
      window.PV_CONTINUITY.receipt(old);
      cards.splice(cards.indexOf(it),1);
      eligible.splice(eligible.indexOf(it),1);
      if (!eligible.length && master) master.disabled=true;
      setTimeout(()=>{
        if (!old.isConnected || state.view!=='vault') return;
        const wasReceipt=old.contains(document.activeElement);
        if (!cards.length) {
          window.PV_FEEDBACK.flash(state,`${U.sold(state)} +${money(result.creditRM)}`);
          refresh();window.PV_VAULT_FOCUS.focusView('#view-vault-mount');return;
        }
        const next=old.nextElementSibling?.querySelector('[data-v-preview]') || old.previousElementSibling?.querySelector('[data-v-preview]');
        window.PV_CONTINUITY.settle(old);
        if (wasReceipt && !modalOpen()) next?.focus({preventScroll:true});
      },950);
    };
    rows.forEach(it=>{
      const id=CSS.escape(it.id), el=$(`[data-row="${id}"]`);
      el.querySelector('[data-v-preview]').onclick=guarded(()=>M.openProductDetails(it,state));
      const chk=el.querySelector('input');
      if(chk) chk.onchange=guarded(()=>{mark(it,chk.checked);rerender(`[data-v-chk="${id}"]`);});
      const buy=el.querySelector('[data-v-bb93]'), payout=el.querySelector('[data-v-cash85]');
      if(buy) {
        const quote=buybackQuote(it,state);
        buy.onclick=guarded(e=>single(it,buy,e,quote));
      }
      if(payout) payout.onclick=guarded(()=>{
        const plan=U.cashPlan([it],state);
        if (plan.err==='CASHOUT_SPLIT_UNSATISFIABLE') {
          it.selected=true;
          rerender(`[data-v-chk="${id}"]`);return;
        }
        if(!plan.ok && plan.err!=='NO_BOUND_DESTINATION') return report(U.reason(plan.err,state),el);
        M.openMallCashoutConfirm([it],state,refresh);
      });
    });
    const bulk=$('#v-bulk-bb93'), pay=$('#v-bulk-ca85'), send=$('#v-ship-go');
    if(bulk) bulk.onclick=guarded(()=>window.PV_VAULT_CHECKOUT.sell(chosen,state,refresh));
    if(pay) pay.onclick=guarded(()=>{
      const plan=U.cashPlan(chosen,state);
      if(!plan.ok && plan.err!=='NO_BOUND_DESTINATION') return rerender('#v-bulk-ca85');
      M.openMallCashoutConfirm(chosen,state,refresh);
    });
    if(send) send.onclick=guarded(()=>{
      const blocked=chosen.find(it=>!U.shippable(it));
      if(blocked) {
        rerender(chosen.some(U.shippable)?'#v-ship-go':'[data-vmode]');
        return report(U.blockedShipping(blocked,state));
      }
      AS.openShippingCheckoutModal(chosen,state,refresh);
      if(modalOpen())onReturn();
    });
    if(bonus)return;
    const next=Math.min(...cards.map(it=>U.nextChange(it,shipping)));
    if(!Number.isFinite(next))return;
    function onReturn(){
      // Re-evaluate item eligibility when review ends, including changes before the next tick.
      afterDialog?.disconnect();
      afterDialog=new MutationObserver(()=>{
        if(!modalOpen()){afterDialog.disconnect();updateWindow();}
      });
      afterDialog.observe(document.getElementById('pv-modal-backdrop'),{attributes:true,attributeFilter:['class']});
    }
    function updateWindow(){
      if(state.view!=='vault'||!mount.isConnected)return;
      if(modalOpen())return onReturn();
      const active=document.activeElement;
      let target='';
      if(mount.contains(active)){
        const key=[...active.attributes].find(a=>a.name.startsWith('data-v'));
        if(active.id)target='#'+CSS.escape(active.id);
        else if(key)target='['+key.name+'="'+CSS.escape(key.value)+'"]';
      }
      renderVault(state,refresh);
      if(target){
        const control=$(target);
        const fallback=active.dataset.vChk&&$('[data-v-preview="'+CSS.escape(active.dataset.vChk)+'"]');
        (control&&!control.disabled?control:fallback||$('[data-vmode]'))?.focus({preventScroll:true});
      }
    }
    refreshWindow=setTimeout(updateWindow,Math.max(1,next));
  }
  function renderRewards(state, refresh) { if (window.PV_REWARDS) window.PV_REWARDS.renderRewards(state, refresh); }
  return { renderVault, renderRewards };
})();

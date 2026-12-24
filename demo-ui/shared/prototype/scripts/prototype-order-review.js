// UX36. A focused review shares the standard player dialog, focus trap and return target.
// A close only dismisses this view. The calling order owns every actual state change.
window.PV_ORDER_REVIEW=(function(){
  'use strict';
  const D=window.PV_DATA, esc=D.esc;
  const glyph=path=>`<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  function side(icon,label,detail) {
    return `<div class="or-stop"><div aria-hidden="true" class="or-logo">${icon}</div>
      <b>${label}</b>${detail?`<span>${detail}</span>`:''}</div>`;
  }
  function change(from,to){
    return `<div class="or-route">${side(...from)}
      <span class="or-journey" aria-hidden="true">${glyph('M5 12h14m-6-6 6 6-6 6')}</span>
      ${side(...to)}</div>`;
  }
  function price(label,value,help=''){
    return `<div class="or-price"><span>${label}</span><strong class="num">${value}</strong></div>${help?`<p class="or-caption">${help}</p>`:''}`;
  }
  function line(k,v){
    return `<div class="or-line"><span>${k}</span><strong class="num">${v}</strong></div>`;
  }
  function details(label,lines,id){
    return `<details class="or-more"><summary>${label}${glyph('M6 9l6 6 6-6')}</summary>
      <div class="or-facts">${lines}<span class="mono">${esc(id)}</span></div></details>`;
  }
  function response(label,mode='pending'){
    const symbol={paid:'M7 12l3 3 7-7',pending:'M12 7v5l3 2',blocked:'M12 7v6m0 3v.1',rejected:'M9 9l6 6m0-6-6 6'}[mode];
    return `<p class="or-status" role="status">${glyph('M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 '+symbol)}${label}</p>`;
  }
  function button(attr,label,primary=true){
    return `<button type="button" class="${primary?'btn-cobalt':'btn-ghost'}" ${attr}>${label}</button>`;
  }
  function launch(state,trigger,rerender,build){
    const M=window.PV_MODALS;
    let dirty=false;
    const heading=document.getElementById('pv-modal-title');
    const opened=state.userUid, back=trigger.dataset.orderReview;
    const onClose=()=>{
      const body=document.getElementById('pv-modal-body');
      heading.removeAttribute('tabindex');
      if(body.querySelector('.or-sheet'))body.replaceChildren();
      if(dirty && opened===state.userUid)rerender(`[data-order-review="${CSS.escape(back)}"]`);
    };
    function show(update=false){
      dirty ||= update;
      const view=trigger.isConnected && state.isAuthenticated && state.surface==='player' && opened===state.userUid && build(update);
      if(!view) {M.close();return;}
      const ok=window.PV_VAULT_UI.pick(state,'Done','Selesai','完成','完成');
      const controls=view.actions || button('data-or-done',ok);
      M.open(view.title,`<section class="or-sheet" data-no-i18n="1" ${view.attrs}>
        <div class="or-scroll" tabindex="0" aria-labelledby="pv-modal-title">${view.body}</div>
        <div class="or-actions">${controls}</div></section>`,false,onClose);
      const root=document.querySelector('#pv-modal-body .or-sheet');
      const done=root.querySelector('[data-or-done]');
      if(done)done.onclick=()=>M.close();
      const more=root.querySelector('details');
      if(more)more.ontoggle=()=>{
        if(more.open && more.isConnected){
          const scroll=root.querySelector('.or-scroll');
          const shift=more.getBoundingClientRect().bottom-scroll.getBoundingClientRect().bottom;
          if(shift>0)scroll.scrollTop+=Math.min(shift+5,more.getBoundingClientRect().top-scroll.getBoundingClientRect().top);
        }
      };
      view.bind?.(root,(changed=true)=>show(changed));
      heading.tabIndex=-1;
      heading.focus({preventScroll:true});
      if(update) {
        const result=root.querySelector('[role="status"],[role="alert"]');
        if(result){result.setAttribute("aria-live","polite");result.tabIndex=-1;result.focus({preventScroll:true});}
      }
    }
    show();
  }
  function action(key,label,urgent) {
    return `<button type="button" data-order-review="${esc(key)}" class="ord-action or-open ${urgent?'btn-cobalt':'btn-ghost'}">${esc(label)}</button>`;
  }
  return {launch,action,change,price,line,details,response,button};
})();

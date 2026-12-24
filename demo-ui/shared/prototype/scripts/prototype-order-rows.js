// Player history. Thumbnails and the viewer share the same read-only order snapshot.
window.PV_ORDER_ROWS = (function () {
  'use strict';
  const D=window.PV_DATA, esc=D.esc, views=new Map();
  const svg=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const down=svg('<path d="m6 9 6 6 6-6"/>');
  const tick=svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>');
  const clock=svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
  const stop=svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 12h7"/>');
  const cube=svg('<path d="M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10"/>');
  const pick=(state,...v)=>window.PV_VAULT_UI.pick(state,...v);
  function resolve(card,model) {
    const title=card.title||card.item, key=card.skuId;
    const archived=card.poolSnapshot?.find(x=>x.id===key && x.title===title && (!card.sku||x.sku===card.sku));
    const snap={...card,title,sku:card.sku||archived?.sku,snapshotSite:card.snapshotSite||model.snapshotSite,
      img:card.img||archived?.img,rawArt:card.rawArt||archived?.rawArt,valRM:card.valRM??card.frozenRefRM??null};
    if(!snap.img && !snap.rawArt && !window.PV_PRICE_REVIEW.standard(snap))return null;
    return snap;
  }
  function visual(item) {
    if(!item)return '';
    const html=window.PV_SLAB.renderPrizeArt(item,'sz-mini');
    return html.includes('lp-art-pending')?'':html;
  }
  function art(cards,model) {
    const images=cards.slice(0,3).map(c=>visual(resolve(c,model))).filter(Boolean).reverse();
    return `<span class="ch-art" aria-hidden="true">${images.map(img=>`<span>${img}</span>`).join('')||D.ICONS.packs}</span>`;
  }
  function status(txt,kind) {
    const mark=kind==='ok'?tick:kind==='err'||kind==='void'?stop:clock;
    return `<span class="ch-state is-${kind}">${mark}<span>${esc(txt)}</span></span>`;
  }
  function cards(entries, model, state) {
    if(!entries.length)return '';
    const inspect=pick(state,'Inspect in 3D','Lihat dalam 3D','3D 检视','3D 檢視');
    const unavail=pick(state,'Image unavailable','Imej tidak tersedia','暂无图片','暫無圖片');
    return `<ul class="ch-cards">${entries.map(c=>{
      const snap=resolve(c,model), img=visual(snap), price=c.valRM??c.frozenRefRM;
      const standard=window.PV_PRICE_REVIEW.standard(c);
      const name=esc(window.PV_VAULT_UI.playerTitle({title:c.title||c.item},state.lang)+(standard?.note?' · '+standard.note:''));
      const value=Number.isFinite(price)?`<span class="ch-card-value num">FMV ${esc(D.fmtMoney(price,c.snapshotSite||model.snapshotSite||state.site))}</span>`:'';
      if(!img)return `<li><div class="ch-card"><span class="ch-thumb">${D.ICONS.packs}</span><span>${name}${value}</span><small>${unavail}</small></div></li>`;
      const i=String(views.size);
      views.set(i,snap);
      return `<li><button type="button" class="ch-card" data-ord-view="${i}" aria-haspopup="dialog">
        <span class="ch-thumb" aria-hidden="true">${img}</span><span class="ch-card-name">${name}${value}</span>
        <span class="ch-inspect" aria-hidden="true">${cube}3D</span><span class="sr-only">${inspect}</span>
      </button></li>`;
    }).join('')}</ul>`;
  }
  function begin(){views.clear();}
  function bind(mount,state) {
    const uid=state.userUid;
    mount.querySelectorAll('[data-ord-view]').forEach(b=>{
      const item=views.get(b.dataset.ordView);
      b.onclick=()=>{
        if(!item || !b.isConnected || state.view!=='account' || state.userUid!==uid || !state.isAuthenticated)return;
        b.focus({preventScroll:true});
        const top=window.scrollY;
        window.PV_VAULT_INSPECT.open(item,state,{result:true,history:true,onClose(){
          if(!b.isConnected || state.userUid!==uid)return;
          b.focus({preventScroll:true});
          if(Math.abs(window.scrollY-top)>1)window.scrollTo({top,behavior:'instant'});
        }});
      };
    });
  }
  function displayDate(input) {
    if (typeof input!=='string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(input) || !Number.isFinite(Date.parse(input))) return input;
    const parts=new Intl.DateTimeFormat('en-GB',{calendar:'gregory',timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(input));
    const t=Object.fromEntries(parts.map(p=>[p.type,p.value]));
    return t.year+'-'+t.month+'-'+t.day+' '+t.hour+':'+t.minute+' ICT';
  }
  function row({id,kind,thumb,title,meta,date,amount,label,tag,tone,detail,action='',hint='',amtClass=''}) {
    const attrs=kind==='cashout'?`data-cashout-receipt="${esc(id)}"`:'';
    return `<article class="ord-card ch-row is-${kind}" data-entry="${esc(id)}" role="listitem" data-no-i18n="1">
      <details class="${kind==='shipment'?'ord-shipment-cards':'ch-entry'}">
        <summary class="ch-main" ${attrs}>
          ${thumb}
          <span class="ch-info"><strong>${esc(title)}</strong><span class="ch-meta">${meta}</span><time>${esc(displayDate(date)||'')}</time></span>
          <span class="ch-result">
            ${amount?`<strong class="ch-amount num ${amtClass}" aria-label="${esc([label,amount].filter(Boolean).join(' '))}">${esc(amount)}</strong>`:''}
            ${status(tag,tone)}
          </span><span class="ch-arrow">${down}</span>
        </summary>
        <div class="ch-detail">${detail}</div>
      </details>
      ${action?`<div class="ch-action"><span>${hint}</span>${action}</div>`:''}
    </article>`;
  }
  function foot(refs,action='') {
    return `<div class="ch-foot"><div class="ch-refs">${refs.filter(Boolean).map(v=>`<span class="mono">${esc(v)}</span>`).join('')}</div>${action}</div>`;
  }
  return {art,begin,bind,cards,foot,row,status};
})();

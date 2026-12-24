// Separate page permissions, same synthetic SKU identities as the receipt editor.
window.LP_ACCESS=()=>{
  const params=new URLSearchParams(location.search),role=params.get('workRole');
  const known=!role||['both','warehouse','catalog'].includes(role);
  const allowed=known&&!params.has('previewRole');
  return {stock:allowed&&role!=='warehouse',warehouse:allowed&&role!=='catalog'};
};
window.LP_CATALOG=function(state,t,data,flags){
  const esc=window.PV_DATA.esc,site=window.LP_ACCESS(),f=state.stockFilter||'all';
  const filters=state.skuFacets||={ip:'',kind:'',supply:''};
  const text=(state.stockQuery||'').normalize('NFKC').trim().toLowerCase();
  const pending=site.warehouse?state.receiving?.draft:null;
  const busy=pending&&['entry','check','unknown'].includes(pending.screen)?pending.product:'';
  const all=t('全部','全部','All');
  const names={
    ip:t('所属 IP','所屬 IP','IP'),kind:t('商品类型','商品類型','Product type'),
    supply:t('供货方式','供貨方式','Supply'),any:t('全部状态','全部狀態','All statuses'),
    alert:t('仅异常','僅異常','Exceptions'),clear:t('重置','重設','Reset'),
    raw:t('裸卡','裸卡','Raw card'),graded:t('评级卡','評級卡','Graded card'),
    box:t('原封盒','原封盒','Sealed box'),pack:t('原封散包','原封散包','Sealed pack'),case:t('原封箱','原封箱','Sealed case'),
    random:t('随机裸卡','隨機裸卡','Random raw card'),randomGraded:t('随机评级卡','隨機評級卡','Random graded card'),
    fixed:t('固定款散卡','固定款散卡','Fixed loose card'),pkm:t('宝可梦','寶可夢','Pokémon'),op:t('海贼王','航海王','One Piece'),
    IN_VAULT:t('现货','現貨','In stock'),PREORDER_QUOTA:t('先挂后采','先掛後採','Procure on demand')
  };
  const demo=['demo','read'].includes(new URLSearchParams(location.search).get('bins'));
  const supplied=p=>Object.values(state.receiptBook||{}).filter(r=>r.product===p.id).reduce((n,r)=>n+Number(r.qty),0);
  // The receipt demo's two existing invoices are also visible before the warehouse is opened.
  const delivery=[...window.LP_SKUS(t),...window.LP_ADDITIONAL(t)].map(p=>{
    const n=state.warehouse?supplied(p):demo?({'20151':8,'20152':12}[p.id]||0):0;
    return {ref:p,sku:p.id,title:p.title,stockQty:n,supplyMode:n?'IN_VAULT':'',id:'delivery-'+p.id};
  });
  const category=it=>{
    if(it.ref)return {ips:[it.ref.ip],kind:it.ref.type==='card'?'raw':it.ref.type};
    if(window.PV_PRICE_REVIEW.standard(it)){
      const s=it.reviewSpec||{};
      const unit=['pack','box','case'].includes(s.unit)?s.unit:s.unit==='raw'?(s.mode==='random'?'random':'fixed'):s.unit==='graded'&&s.mode==='random'?'randomGraded':'';
      return {ips:[s.ip],kind:unit};
    }
    const graded=it.condType==='GRADED'||it.condition==='GRADED'||(it.gradeEntity&&it.gradeScore);
    const raw=it.condType==='RAW'||['RAW_NM','RAW'].includes(it.condition)||(!it.gradeEntity&&!it.gradeScore&&/-RAW$/.test(it.sku||''));
    return {ips:it.cats||[],kind:graded&&!raw?'graded':raw&&!graded?'raw':''};
  };
  const base=delivery.concat(data.POOL_ITEMS).filter(it=>{
    const x=category(it);
    if(filters.ip&&!x.ips.includes(filters.ip))return false;
    if(filters.kind&&x.kind!==filters.kind)return false;
    if(filters.supply&&it.supplyMode!==filters.supply)return false;
    return !text||LP_MATCH.has(LP_MATCH.aliases(it),text);
  });
  const signal=it=>it.ref?{expired:!it.ref.approved}:flags(it);
  const keys=['crash','surge','low','aged'];
  const counts=Object.fromEntries(keys.map(k=>[k,base.filter(it=>signal(it)[k]).length]));
  const list=base.filter(it=>f==='all'||(f==='anom'?(signal(it).expired||keys.some(k=>signal(it)[k])):signal(it)[f]));
  const select=(k,values)=>`<label>${names[k]}<select class="luka-input" data-pv-select-raw="1" id="cat-${k}">${['',...values].map(x=>`<option value="${x}" ${filters[k]===x?'selected':''}>${names[x]||all}</option>`).join('')}</select></label>`;
  function toolbar(){
    return `<div class="cat-filters" data-no-i18n="1">
      <label>${t('查找商品','查找商品','Search')}<input class="luka-input" type="search" id="stk-search-in" value="${esc(state.stockQuery||'')}" placeholder="${t('货号、名称或系列','貨號、名稱或系列','SKU, name or set')}"></label>
      ${select('ip',['pkm','op'])}${select('kind',['graded','raw','randomGraded','random','fixed','pack','box','case'])}
      ${select('supply',['IN_VAULT','PREORDER_QUOTA'])}
      <button class="luka-btn" type="button" id="cat-reset">${names.clear}</button></div>
      <p id="np-matches" hidden data-no-i18n="1" role="status"></p>
      <div class="cat-tally" data-no-i18n="1"><span>${t('匹配记录','符合紀錄','Matching records')} · ${list.length}</span>
      <button class="luka-btn sm ${f!=='all'?'primary':''}" data-stk-filt="${f==='all'?'anom':'all'}">${f==='all'?names.alert:names.any}</button></div>
      ${busy?`<p role="status" data-no-i18n="1">${t('请先到主仓作业处理未完成的到货单','請先到主倉作業處理未完成的到貨單','Finish the open receipt in Warehouse first')} · SKU ${esc(busy)}</p>`:''}
      ${list.length?'':`<p role="status" id="cat-empty" data-no-i18n="1">${t('没有匹配记录。请修改条件或重置。','沒有符合紀錄。請修改條件或重設。','No matches. Adjust or reset the filters.')}</p>`}`;
  }
  function incoming(it){
    const p=it.ref;
    return `<tr data-supply-row="${it.id}" data-no-i18n="1">
      <td class="mono">${p.id}</td><td><strong>${p.title}</strong><small>${p.spec}</small></td>
      <td>${names[it.supplyMode]||t('尚无供货','尚無供貨','No supply')}</td>
      <td class="num">${p.approved?'฿'+p.approved.toLocaleString('en-US',{minimumFractionDigits:2}):'—'}</td>
      <td class="num">${t('未入池','未入池','Not allocated')}</td>
      <td>${p.approved?t('已核价','已核價','Price approved'):t('已过期','已過期','Expired')}</td>
      <td>${p.noDoc||['20151','20152'].includes(p.id)?`<button type="button" class="luka-btn sm" data-reprice="${p.id}">${t('调价','調價','Reprice')}</button> `:''}${p.noDoc?'':site.warehouse?`<button type="button" class="luka-btn sm" data-receive="${p.id}" ${busy&&busy!==p.id?'disabled':''}>${busy===p.id?t('继续处理','繼續處理','Resume'):t('登记到货','登記到貨','Receive')}</button>`:'—'}</td></tr>`;
  }
  return {list,toolbar,incoming,counts,filt:f,names,blocked:id=>!!busy&&busy!==id};
};
window.LP_LINKS=function(mount,state,refresh){
  const access=window.LP_ACCESS();
  function go(view,id='',create=false){
    const from=state.adminView;
    if(view==='ful-warehouse'&&!access.warehouse||view==='tcg-stock'&&!access.stock)return;
    if(view==='ful-warehouse'&&id){
      const draft=state.receiving?.draft;
      if(draft&&['entry','check','unknown'].includes(draft.screen)&&draft.product!==id)return;
      state.receiveLookup=id;
    }
    if(view==='tcg-stock'&&from==='ful-warehouse'&&state.receiving?.draft.product){
      state.stockQuery=state.receiving.draft.product;delete state.skuFacets;state.stockFilter='all';
    }
    if(create&&state.receiving?.draft.screen==='search'){
      state.stockQuery=state.receiving.draft.query;delete state.skuFacets;state.stockFilter='all';
    }
    state.adminView=view;state.opsToast='';refresh();
    if(create)mount.querySelector('#gs-create')?.click();
    else {const h=mount.querySelector('main h1');if(h){h.tabIndex=-1;h.focus()}}
  }
  const by=id=>mount.querySelector('#'+id);
  if(by('go-catalog'))by('go-catalog').onclick=()=>go('tcg-stock');
  if(by('go-warehouse'))by('go-warehouse').onclick=()=>go('ful-warehouse');
  mount.querySelectorAll('[data-receive]').forEach(btn=>btn.onclick=()=>go('ful-warehouse',btn.dataset.receive));
  for(const key of ['ip','kind','supply']){
    const input=by('cat-'+key);if(input)input.onchange=()=>{state.skuFacets[key]=input.value;refresh()};
  }
  if(by('cat-reset'))by('cat-reset').onclick=()=>{
    state.stockFilter='all';delete state.skuFacets;state.stockQuery='';refresh();by('stk-search-in')?.focus();
  };
  return {catalog:()=>go('tcg-stock','',true)};
};

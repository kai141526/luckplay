window.LP_SKUS=t=>{
  const series=t('宝可梦 151','寶可夢 151','Pokémon 151');
  const products=[
    ['20151',series,t('日版 · 原封盒 · 每盒 20 包','日版 · 原封盒 · 每盒 20 包','Japanese · Sealed box · 20 packs'),t('盒','盒','box'),3850,'box','SV2a'],
    ['20152',series,t('日版 · 原封散包 · 每包 7 张','日版 · 原封散包 · 每包 7 張','Japanese · Sealed pack · 7 cards'),t('包','包','pack'),225,'pack','SV2a'],
    ['50119',t('海贼王 · 路飞','海賊王 · 魯夫','One Piece · Luffy'),t('日版 · 裸卡 · NM · 漫画异画','日版 · 裸卡 · NM · 漫畫異畫','Japanese · Raw · NM · Manga art'),t('张','張','card'),4800,'card','OP05-119'],
    ['20153',series,t('英文版 · 原封盒 · 每盒 6 包','英文版 · 原封盒 · 每盒 6 包','English · Sealed box · 6 packs'),t('盒','盒','box'),null,'box','MEW']
  ].map(([id,title,spec,unit,approved,type,set])=>({id,title,spec,unit,approved,type,set}));
  return products.map(p=>({...p,ip:p.id==='50119'?'op':'pkm'}));
};
// Approved catalog records without a receipt document in the demo.
window.LP_ADDITIONAL=t=>{
  const name=t('宝可梦 151','寶可夢 151','Pokémon 151');
  return [
    ['TH-RANDOM-JP-1',t('随机日文裸卡 ×1','隨機日文裸卡 ×1','Random Japanese raw card ×1'),t('宝可梦 · 日版 · NM','寶可夢 · 日版 · NM','Pokémon · Japanese · NM'),95,'random',''],
    ['TH-PACK-151',name,t('日版 · 原封散包 · 每包 5 张','日版 · 原封散包 · 每包 5 張','Japanese · Sealed pack · 5 cards'),89,'pack','151'],
    ['TH-CASE-151',name,t('日版 · 原封整箱 · 每箱 12 盒','日版 · 原封整箱 · 每箱 12 盒','Japanese · Sealed case · 12 boxes'),14900,'case','151']
  ].map(([id,title,spec,approved,type,set])=>({id,ip:'pkm',title,spec,approved,type,set,noDoc:true}));
};
// Local S03 interaction tests. Fixture documents represent reviewed delivery lines.
window.LP_RECEIVE = function (root, state, t, links, rerender) {
  const esc = window.PV_DATA.esc;
  const get = id => root.querySelector('#'+id);
  const demoTools=new URLSearchParams(location.search).get('demoTools')==='1';
  const scope=()=>[state.adminScope||'ALL',state.adminRole||'',new URLSearchParams(location.search).get('previewRole')||''].join('/');
  const session=scope();
  const rawSelect='data-pv-select-raw="1"';
  const allowed=()=>root.isConnected && session===scope() && ['TH','ALL'].includes(state.adminScope||'ALL') &&
    !new URLSearchParams(location.search).has('previewRole');
  const names = {
    search:t('查货','查貨','Find item'), entry:t('登记到货','登記到貨','Receive stock'),
    check:t('预览确认','預覽確認','Review receipt'), done:t('已入库','已入庫','Received'),
    unknown:t('结果待查','結果待查','Receipt pending'),
    paper:t('到货凭据','到貨憑據','Delivery document'),cost:t('单位成本','單位成本','Unit cost'),
    price:t('核准价','核准價','Approved price'),loc:t('主仓库位','主倉庫位','Location'),
    qty:t('实到数量','實到數量','Units received'), none:t('待定位','待定位','Unassigned'),
    choose:t('选择','選擇','Select'),sum:t('本批成本','本批成本','Batch cost'),
    next:t('预览入库','預覽入庫','Review receipt'), back:t('返回修改','返回修改','Edit receipt'),
    reset:t('继续查货','繼續查貨','Find another item'),expired:t('核准价已过期','核准價已過期','Price expired'),
    match:t('商品与规格','商品與規格','Item and specification'), reason:t('待核价','待核價','Awaiting pricing')
  };
  const known=window.LP_EXISTING,products=[...window.LP_SKUS(t),...known.singles(t)];
  const invoices={
    20151:[['TH-081',8,'THB',284000],['JP-082',5,'JPY',9800]],
    20152:[['TH-083',12,'THB',15800]],50119:[['JP-084',1,'JPY',14500]],20153:[['TH-085',1,'THB',132000]]
  };

  for(const x of known.docs)invoices[x.sku]=[[x.doc,x.qty,'THB',x.minor]];
  const fresh=()=>({screen:'search',query:'',rows:[],doc:'',qty:'',product:'',fail:false});
  // A permission switch clears the editor, without cancelling simulated warehouse postings.
  if(!state.receiptBook)state.receiptBook=Object.create(null);
  if(!state.receiving||state.receiving.session!==session)state.receiving={session,draft:fresh(),posted:state.receiptBook};
  const store=state.receiving;
  const bins=window.LP_LOCATIONS(root,state,t,allowed,(id,n)=>units(products.find(p=>p.id===id),n));
  const fileButton=document.getElementById('wms-csv-demo-btn');
  if(fileButton)fileButton.onclick=()=>LP_RECEIPT_FILE({root,state,t,allowed,products,invoices,bins,rerender});
  const locations=()=>[...bins.active().map(b=>b.code),''];
  let a=store.draft;
  if(state.receiveLookup){
    if(products.some(p=>p.id===state.receiveLookup)){
      if(a.screen==='done'&&a.product!==state.receiveLookup){a=fresh();save()}
      if(a.screen==='search')a.query=state.receiveLookup;
    }
    delete state.receiveLookup;
  }
  const item=()=>products.find(p=>p.id===a.product);
  const documentRow=()=>invoices[a.product]?.find(v=>v[0]===a.doc);
  const button=(id,label,primary=false,extra='')=>`<button type="button" id="${id}" class="luka-btn${primary?' primary':''}" ${extra}>${label}</button>`;
  const money=(minor,cur)=>new Intl.NumberFormat('en-US',{style:'currency',currency:cur,currencyDisplay:'code'}).format(minor/(cur==='JPY'?1:100));
  const units=(p,n)=>n+' '+(n>1 && state.adminLang==='en' ? ({box:'boxes',pack:'packs',card:'cards'})[p.type]:p.unit);
  const fmt=p=>p.approved?'฿'+p.approved.toLocaleString('en-US',{minimumFractionDigits:2}):names.expired;
  const line=(label,value)=>`<div class="lp-line"><span>${label}</span><strong>${value}</strong></div>`;
  const symbol=type=>`<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round">${{
    box:'<path d="M4 9 16 3l12 6v14l-12 6-12-6ZM4 9l12 6 12-6M16 15v14M10 6l12 6v5"/>',
    pack:'<path d="M7 3h18v26H7ZM7 7h18M7 25h18M12 3v4m4-4v4m4-4v4M12 25v4m4-4v4m4-4v4"/>',
    card:'<rect x="7" y="3" width="18" height="26" rx="2"/><path d="M11 8h10v10H11zM11 22h10M11 25h6"/>'
  }[type]}</svg>`;
  const describe=p=>`<div class="lp-product">${symbol(p.type)}<div><strong>${p.title}</strong><small>${p.spec}</small></div></div>`;
  const meta=p=>`<small>SKU ${p.id}${p.source?' / '+p.source.number:''} · ${p.set}</small>`;
  function viewSearch(){
    return `<label class="lp-search"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="8" cy="8" r="6"/><path d="m12.5 12.5 5 5"/></svg>
      <input type="search" id="arr-query" aria-label="${names.search}" placeholder="${t('扫描或输入货号、卡号、名称或系列','掃描或輸入貨號、卡號、名稱或系列','Scan or type an SKU, card number, name or set')}" value="${esc(a.query)}" autocomplete="off"></label>
      <div id="arr-results"></div>`;
  }
  function supply(p){
    const received=Object.values(store.posted).reduce((n,v)=>v.product===p.id?n+Number(v.qty):n,0);
    if(!received)return '';
    return `<small data-total="${p.id}">${names.done} ${units(p,received)} · ${t('未选来源，不可入池','未選來源，不可入池','No supply selected. Not eligible for pools.')}</small>`;
  }
  function list(){
    const q=a.query.trim().toLowerCase();
    const hits=products.filter(p=>LP_MATCH.has(LP_MATCH.aliases(p),q));
    const extra=window.LP_ADDITIONAL(t).map(p=>({sku:p.id,title:p.title+' · '+p.spec}));
    const applications=(state.standardApplications||[]).filter(x=>q&&LP_MATCH.has([x.sku,x.title,x.spec,x.summary],q))
      .map(x=>({sku:x.sku,title:[x.title,x.grade||x.spec||x.summary].filter(Boolean).join(' · '),pending:true}));
    const other=[...window.PV_DATA.POOL_ITEMS,...extra,...applications].filter(it=>it.sku&&!products.some(p=>p.id===it.sku)&&
      (q?LP_MATCH.has(LP_MATCH.aliases(it),q):it.supplyMode==='PREORDER_QUOTA'));
    const rows=other.map(it=>{
      const quota=it.supplyMode==='PREORDER_QUOTA';
      const msg=it.pending?t('商品待审，暂不可收货','商品待審，暫不可收貨','Pending review. Receiving unavailable.'):quota?t('先挂后采','先掛後採','Procure on demand'):t('已有货号，暂无到货凭据','已有貨號，暫無到貨憑據','On file. No delivery document yet.');
      return `<div class="lp-cols"><div class="lp-product"><div><strong>${esc(it.title)}</strong><small>${msg}</small></div></div><small>SKU ${esc(it.sku)}</small><small>—</small>
        ${quota?button('arr-quota-'+it.id,t('先挂配额','先掛配額','Set quota'),false,'data-quota="'+esc(it.id)+'"'):''}</div>`;
    }).join('');
    get('arr-results').innerHTML=hits.length?`<div class="lp-cols lp-cap"><span>${names.match}</span><span>SKU</span><span>${names.price}</span><span></span></div>`+
      hits.map(p=>`<div class="lp-cols">${describe(p)}<div>${meta(p)}${supply(p)}</div><strong class="${p.approved?'':'lp-warn'}">${fmt(p)}</strong>${button('arr-pick-'+p.id,names.choose,false,'data-item="'+p.id+'" aria-label="'+names.choose+' '+p.title+' '+p.spec+'"')}</div>`).join('')+rows:rows||
      `<p role="status">${t('没有匹配商品。请核对货号，或由运营新增商品。','沒有符合商品。請核對貨號，或由營運新增商品。','No matches. Check the SKU or ask operations to create one.')}</p>${window.LP_ACCESS().stock?button('arr-create',t('去卡牌库新增商品','到卡牌庫新增商品','Add in catalog')):''}`;
  }
  const qty=(id,v,label)=>`<input id="${id}" inputmode="numeric" autocomplete="off" maxlength="6" value="${esc(String(v))}" aria-label="${label}">`;
  function editor(p){
    const doc=documentRow();
    const priceNote=p.type==='card'?t('参考价暂缺 · 仍在核准有效期','參考價暫缺 · 仍在核准有效期','No reference price · Approval valid'):t('人工核价 · 不自动调价','人工核價 · 不自動調價','Manual price · No automatic updates');
    return `<div class="lp-identity">${describe(p)}${meta(p)}</div><div class="lp-split"><div>
      <div class="lp-fields"><label>${names.paper}<select ${rawSelect} id="arr-document">
        <option value="">${t('选择本批凭据','選擇本批憑據','Select document')}</option>
        ${invoices[p.id].map(([code,n,c])=>`<option value="${code}" ${a.doc===code?'selected':''}>${code} · ${c} · ${units(p,n)}${store.posted[code]?' · '+names.done:''}</option>`).join('')}</select></label>
        <label>${names.qty} (${p.unit})${qty('arr-total',a.qty,names.qty)}</label></div>
      ${p.source?.master?`<label>${t('评级证号','評級證號','Certificate number')}<input id="arr-cert" value="${esc(a.cert||'')}" autocomplete="off" maxlength="64" placeholder="${t('样例','樣例','Sample')} 61940288"></label>`:''}
      <div class="lp-row"><strong>${names.loc}</strong>${button('arr-add',t('增加库位','增加庫位','Add location'),false,a.rows.length>=locations().length?'disabled':'')}</div>
      ${a.rows.map((row,i)=>`<div class="lp-fields lp-bin"><select ${rawSelect} aria-label="${names.loc} ${i+1}" id="arr-bin-${i}"><option disabled value="?" ${row.loc==='?'?'selected':''}>${t('选择库位','選擇庫位','Select location')}</option>${locations().map(l=>`<option value="${l}" ${row.loc===l?'selected':''}>${l?esc(l+' · '+bins.name(bins.locate(l))):names.none}</option>`).join('')}</select>
        ${qty('arr-count-'+i,row.n,names.qty+' '+(i+1))}
        ${a.rows.length>1?button('arr-del-'+i,t('移除','移除','Remove'),false,'data-remove="'+i+'"'):''}
        ${bins.canManage()&&row.loc==='?'?button('arr-new-bin-'+i,t('新建库位','新增庫位','New location'),false,'data-location-row="'+i+'"'):''}</div>`).join('')}
      <div id="arr-balance" role="status"></div>
      <div id="arr-error" role="alert"></div>
      <div class="lp-actions">${button('arr-preview',names.next,true,(!p.approved||!doc||store.posted[a.doc])?'disabled':'')}${button('arr-back',names.search)}</div>
      </div><aside>${p.source?button('wms-prev-zoom',t('核对卡图','核對卡圖','Inspect image')):''}${line(names.price,fmt(p))}${line(names.cost,doc?money(doc[3],doc[2]):'—')}
      <small>${p.approved?priceNote:t('仅可暂填。请先复核价格，再预览入库。','僅可暫填。請先複核價格，再預覽入庫。','Draft only. Review pricing before retrying.')}</small>
      <small>${p.type==='card'?t('图版已核验 · 保留内部品相档','圖版已核驗 · 保留內部品相檔','Images verified · Internal grade retained'):t('正面已审 · 暂无背图','正面已審 · 暫無背圖','Front approved · No back image')}</small>
      </aside></div>`;
  }
  const valid=n=>/^[1-9]\d{0,5}$/.test(n);
  function balance(){
    const n=a.rows.reduce((s,r)=>s+(valid(r.n)?+r.n:0),0);
    get('arr-balance').textContent=`${t('已分配','已分配','Allocated')} ${n} / ${units(item(),valid(a.qty)?a.qty:'—')}`;
  }
  function error(id,why){
    const el=get(id);el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby','arr-error');
    get('arr-error').textContent=why;el.focus();
  }
  function preview(){
    const doc=documentRow();
    if(!doc||!item().approved||store.posted[a.doc])return;
    if(item().source&&!known.isCurrent(item().source))return error('arr-document',t('请重新核对货号和核准价','請重新核對貨號和核准價','Check the SKU and approved price again.'));
    if(!known.certificate(item().source,a.cert,state))return error('arr-cert',t('请核对证号、图鉴与评级。已入库证号不能重复使用。','請核對證號、圖鑑與評級。已入庫證號不能重複使用。','Check the certificate, card and grade. Certificates cannot be reused.'));
    if(!valid(a.qty)||Number(a.qty)!==doc[1])return error('arr-total',t('实到数须与凭据一致。如有破损，先隔离并更正原单。','實到數須與憑據一致。如有破損，先隔離並更正原單。','Count differs from the document. Isolate damage and correct the original.'));
    const seen=new Set();
    for(const [i,r] of a.rows.entries()){
      if(r.loc==='?'||r.loc&&!bins.locate(r.loc)||seen.has(r.loc))return error('arr-bin-'+i,t('请选择库位，同一库位请合并填写。','請選擇庫位，相同庫位請合併填寫。','Select a location and combine duplicate rows.'));
      seen.add(r.loc);
      const place=bins.locate(r.loc);r.binId=place?.id;r.version=place?.version;r.atReceipt=place?bins.name(place):'';
      if(!valid(r.n))return error('arr-count-'+i,t('件数必须是正整数。','件數必須是正整數。','Enter whole units greater than zero.'));
    }
    if(a.rows.reduce((s,r)=>s+Number(r.n),0)!==Number(a.qty))return error('arr-count-'+(a.rows.length-1),t('库位合计与实到数量不符，请重新分配。','庫位合計與實到數量不符，請重新分配。','Allocated counts must equal the quantity received.'));
    a.screen='check';draw('arr-title');
  }
  function summary(p){
    const doc=documentRow(),review=a.screen==='check',lost=a.screen==='unknown';
    return `<div class="lp-split"><div>${describe(p)}${meta(p)}
      ${line(names.paper,a.doc)}${line(names.qty,units(p,a.qty))}${line(names.loc,a.rows.map(r=>`${r.loc||names.none} × ${r.n}`).join(' · '))}
      ${line(names.cost,money(doc[3],doc[2]))}${line(names.sum,money(doc[3]*Number(a.qty),doc[2]))}
      </div><aside><strong>${lost?t('回执未收到','回執未收到','Receipt not returned'):review?t('待确认','待確認','Ready for review'):names.done+' · '+a.doc}</strong>
      ${line(names.price,fmt(p))}<p>${lost?t('请查原单确认结果，切勿再次入库。','請查原單確認結果，切勿再次入庫。','Check the original receipt before continuing.'):t('只登记主仓现货，保留原核价。未选供给来源，不自动上架。','只登記主倉現貨，保留原核價。未選供給來源，不自動上架。','Records stock only. Pricing stays unchanged. No automatic sourcing or listing.')}</p>
      ${review&&demoTools?`<label class="lp-sim"><input type="checkbox" id="arr-fail" ${a.fail?'checked':''}>${t('模拟确认后断线','模擬確認後斷線','Simulate a lost response')}</label>`:''}</aside></div>
      <div class="lp-actions">${review?button('arr-confirm',t('确认入库','確認入庫','Confirm receipt'),true)+button('arr-edit',names.back):lost?button('arr-status',t('查询原单','查詢原單','Check original receipt'),true):button('arr-reset',names.reset,true)}</div>`;
  }
  function draw(focus){
    if(!allowed()){root.textContent=t('当前角色不可登记到货','目前角色不可登記到貨','Receiving is unavailable for this role');return}
    const p=item();
    if(fileButton)fileButton.disabled=a.screen!=='search';
    root.innerHTML=`<div class="lp-row lp-heading"><h2 id="arr-title" tabindex="-1">${a.screen==='search'?names.entry:names[a.screen]}</h2>
      <div class="lp-tools-row"><small>${t('主仓 · 模拟凭据','主倉 · 模擬憑據','Main warehouse · Sample documents')}</small>
      ${a.screen==='search'&&bins.recount.able()?button('arr-pending',bins.recount.L.pending)+button('arr-recount',bins.recount.L.error):''}
      ${['search','entry'].includes(a.screen)?button('arr-locations',t('库位管理','庫位管理','Locations')):''}</div></div>
      ${a.screen==='search'?viewSearch():a.screen==='entry'?editor(p):summary(p)}`;
    if(a.screen==='search')list();
    if(a.screen==='entry')balance();
    if(focus)get(focus)?.focus();
  }
  function save(){store.draft=a}
  function manage(trigger,index,start){
    bins.open(trigger,(code,ref)=>{
      if(!allowed())return;
      const old=a.rows.findIndex(r=>r.loc&&r.loc!=='?'&&!bins.locate(r.loc));
      a.rows.forEach(r=>{if(r.loc&&r.loc!=='?'&&!bins.locate(r.loc))r.loc='?'});
      if(code&&a.rows[index]?.loc==='?')a.rows[index].loc=code;
      draw(code?'arr-bin-'+index:ref.id);
      if(old>=0)error('arr-bin-'+old,t('库位已停用，请重新选择。','庫位已停用，請重新選擇。','Location inactive. Select a different one.'));
    },index!==undefined,start);
  }
  root.oninput=e=>{
    const el=e.target;
    if(!allowed())return;
    if(el.id==='arr-query'){a.query=el.value;list();return}
    if(a.screen!=='entry')return;
    if(el.id==='arr-cert')a.cert=el.value.trim();
    if(el.id==='arr-total')a.qty=el.value;
    if(el.id.startsWith('arr-count-'))a.rows[+el.id.split('-').pop()].n=el.value;
    if(el.id.startsWith('arr-bin-')){
      a.rows[+el.id.split('-').pop()].loc=el.value;
      if(el.value!=='?')get('arr-new-bin-'+el.id.split('-').pop())?.remove();
    }
    root.querySelectorAll('[aria-invalid]').forEach(f=>{f.removeAttribute('aria-invalid');f.removeAttribute('aria-describedby')});
    get('arr-error').textContent='';balance();
  };
  root.onchange=e=>{
    const el=e.target;
    if(!allowed())return;
    if(el.id.startsWith('arr-bin-')){root.oninput(e);return}
    if(demoTools&&el.id==='arr-fail')a.fail=el.checked;
    if(el.id!=='arr-document')return;
    const first=!a.doc&&!!el.value;
    a.doc=el.value;
    if(store.posted[a.doc]){a=structuredClone(store.posted[a.doc]);a.screen='done';save();draw('arr-title');return}
    a.qty=String(documentRow()?.[1]||'');
    if(!first)a.rows=[{loc:'?',n:a.qty}];
    else if(a.rows.length===1&&!a.rows[0].n)a.rows[0].n=a.qty;
    draw('arr-bin-0');
  };
  root.onclick=e=>{
    const b=e.target.closest('button');
    if(!b||!b.isConnected||b.disabled||!allowed())return;
    if(b.id==='wms-prev-zoom'&&item()?.source)return known.zoom(item().source,t);
    if(b.id==='arr-locations')return manage(b);
    if(b.id==='arr-pending'||b.id==='arr-recount')return manage(b,undefined,b.id.slice(4));
    if(b.dataset.locationRow!==undefined)return manage(b,+b.dataset.locationRow);
    if(b.dataset.quota){
      const selected=window.PV_DATA.POOL_ITEMS.find(it=>it.id===b.dataset.quota);
      if(selected)known.quota(state,t,selected);
      return;
    }
    if(b.dataset.item){
      a={...fresh(),product:b.dataset.item,query:a.query,screen:'entry',rows:[{loc:'?',n:''}]};save();draw('arr-document');return;
    }
    if(b.dataset.remove!==undefined){a.rows.splice(+b.dataset.remove,1);draw('arr-add');return}
    switch(b.id){
      case 'arr-create': links?.catalog();break;
      case 'arr-back': a={...fresh(),query:a.query};save();draw('arr-query');break;
      case 'arr-add': a.rows.push({loc:'?',n:''});draw('arr-bin-'+(a.rows.length-1));break;
      case 'arr-preview':preview();break;
      case 'arr-edit':a.screen='entry';a.fail=false;draw('arr-total');break;
      case 'arr-confirm':
        if(a.screen!=='check'||!documentRow()||!item().approved||store.posted[a.doc])return;
        if(item().source&&(!known.isCurrent(item().source)||!known.certificate(item().source,a.cert,state))){
          a.screen='entry';draw('arr-document');return;
        }
        if(a.rows.some(r=>r.loc&&bins.locate(r.loc)?.version!==r.version)){
          a.screen='entry';draw('arr-title');return;
        }
        b.disabled=true;store.posted[a.doc]=structuredClone(a);
        a.screen=demoTools&&a.fail?'unknown':'done';draw('arr-title');break;
      case 'arr-status':
        if(a.screen==='unknown'&&store.posted[a.doc]){a.screen='done';draw('arr-title')}break;
      case 'arr-reset':a=fresh();save();draw('arr-query');break;
    }
  };
  draw();
  if(bins.auto&&!state.locationsOpened&&get('arr-locations')){
    state.locationsOpened=true;manage(get('arr-locations'));
  }
};

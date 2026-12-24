// S03 1.1B · isolated sample for the existing warehouse. No network or persistence.
window.LP_LOCATIONS=function(root,state,t,allowed,unitText) {
  const esc=window.PV_DATA.esc, params=new URLSearchParams(location.search);
  const example=params.get('bins'), canManage=()=>allowed()&&example!=='read';
  const normalize=v=>v.normalize('NFKC').trim().toUpperCase();
  const initial=[
    ['A01',t('一区 · 上层','一區 · 上層','Zone 1 · Upper shelf')],
    ['B02',t('二区 · 中层','二區 · 中層','Zone 2 · Middle shelf')],
    ['C03',t('待上架区','待上架區','Staging area')],
    ['D04',t('旧货架','舊貨架','Former shelf'),true],
    ['E05',t('周转区','周轉區','Transfer zone')]
  ];
  if(!state.warehouse){
    const bins=initial.map(([code,name,off],i)=>({id:i+1,code,name,off:!!off,note:'',version:1,history:[]}));
    state.warehouse={bins};
    if(allowed() && ['demo','read'].includes(example)){
      for(const [doc,product,qty,rows] of [['TH-081','20151','8',[['A01','5'],['B02','3']]],['TH-083','20152','12',[['','12']]]]){
        state.receiptBook[doc]={doc,product,qty,query:'',screen:'done',fail:false,rows:rows.map(([loc,n])=>{
          const bin=bins.find(b=>b.code===loc);return {loc,n,binId:bin?.id,atReceipt:bin?.name};
        })};
      }
    }
  }
  const bins=state.warehouse.bins;
  const active=()=>bins.filter(b=>!b.off);
  const locate=code=>active().find(b=>b.code===code);
  const moves=window.LP_MOVES({state,example,params,t,active,locate,name:b=>name(b),canManage,unitText});
  const recount=window.LP_RECOUNT({state,params,example,t,active,locate,name:b=>name(b),canManage,unitText});
  const records=bin=>recount.rows(bin,moves.rows(bin,Object.values(state.receiptBook).flatMap(d=>d.rows.filter(r=>bin?bin.id===r.binId:!r.loc)
    .map(r=>({doc:d.doc,sku:d.product,n:+r.n,atReceipt:r.atReceipt})))));
  const refs=b=>[...moves.refs(b),...(b.code==='E05'?['MV-014']:[])];
  const empty=b=>!records(b).length&&!refs(b).length&&!recount.busy(b).length;
  const name=b=>!b.renamed&&b.id<=initial.length ? initial[b.id-1][1]:b.name;
  const labels={
    title:t('库位管理','庫位管理','Locations'),create:t('新建库位','新增庫位','New location'),name:t('名称','名稱','Name'),
    code:t('库位编码','庫位編碼','Code'),note:t('备注（选填）','備註（選填）','Notes (optional)'),
    stop:t('停用库位','停用庫位','Deactivate'),edit:t('编辑','編輯','Edit'),save:t('保存','儲存','Save'),
    active:t('使用中','使用中','Active'),disabled:t('已停用','已停用','Inactive'),
    pending:t('待定位','待定位','Unassigned'),back:t('返回','返回','Back'),close:t('关闭','關閉','Close'),
    clear:t('暂无实物','暫無實物','No stock here'),busy:t('有在途单','有在途單','In transit'),
    available:t('空闲','空閒','Vacant'),count:t('实物数','實物數','On hand'),
    history:t('变更记录','變更紀錄','History'),detail:t('查看','檢視','Details')
  };
  const open=(trigger,complete,inline=false,start='')=>{
    if(!allowed() || (inline&&!canManage()) || root.querySelector('#lp-locations'))return;
    const box=document.createElement('dialog');box.id='lp-locations';
    box.setAttribute('aria-labelledby','loc-title');box.setAttribute('data-no-i18n','1');
    let q='',filter='active',current=null,screen='',snapshot=0;
    const element=id=>box.querySelector('#loc-'+id);
    const btn=(id,title,primary=false,extra='')=>`<button type="button" id="loc-${id}" class="luka-btn${primary?' primary':''}" ${extra}>${title}</button>`;
    const transfer=moves.control({element,btn,inside,focus:id=>focus(id),error,detail});
    const correction=recount.control({element,btn,inside,focus:id=>focus(id),error,list,transit:b=>{
      current=b;screen='detail';snapshot=b.version;transfer.click('loc-resume',b);
    }});
    const stock=b=>records(b).map(r=>`<div class="loc-row"><div><strong>SKU ${r.sku}</strong><small>${r.doc}${r.atReceipt?' · '+esc(r.atReceipt):''}</small></div><div class="mv-action"><b>${unitText(r.sku,r.n)}</b>${transfer.action(b,r)}</div></div>`).join('')||`<p>${labels.clear}</p>`;
    const focus=id=>element(id)?.focus();
    function inside(title,body,foot=''){
      box.innerHTML=`<div class="loc-head"><h2 id="loc-title" tabindex="-1">${title}</h2>
        <button id="loc-close" type="button" aria-label="${labels.close}" class="luka-icon-btn"><svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 3l10 10M3 13 13 3"/></svg></button></div>
        <div id="loc-body">${body}</div>${foot?`<div class="loc-foot">${foot}</div>`:''}`;
      if(!box.open)box.showModal();
      box.scrollTop=0;
    }
    function showRows(){
      const raw=normalize(q),needle=raw.replace(/^SKU\s*(?=\d)/,'');
      const matchSku=!!needle&&Object.values(state.receiptBook).some(d=>d.product.includes(needle));
      const byLocation=b=>[b.code,name(b)].some(s=>normalize(s).includes(raw));
      const matching=b=>records(b).filter(r=>byLocation(b)||r.sku.includes(needle));
      if(filter==='pending'){
        const pending=records(null).filter(r=>[r.sku,r.doc].some(v=>v.includes(needle)));
        element('rows').innerHTML=`<small>${t('按原单复核实物后再定位','按原單複核實物後再定位','Verify the original delivery before assigning a location.')}</small>`+
          (pending.map(r=>`<div class="loc-row"><strong>SKU ${r.sku} · ${r.doc}</strong><div class="mv-action"><b>${unitText(r.sku,r.n)}</b>${correction.placement(r)}</div></div>`).join('')||`<p>${labels.clear}</p>`);
        return;
      }
      const shown=bins.filter(b=>b.off===(filter==='disabled') &&
        (byLocation(b)||matching(b).length)).sort((x,y)=>Number(y.code===raw)-Number(x.code===raw));
      element('rows').innerHTML=shown.length?`<div class="loc-cols loc-cap"><span>${labels.code} · ${labels.name}</span><span>${matchSku?t('匹配数','符合數','Matched'):labels.count}</span><span></span></div>`+
        shown.map(b=>{
          const bySku=new Map();
          for(const r of matching(b))bySku.set(r.sku,(bySku.get(r.sku)||0)+r.n);
          const total=bySku.size>1?bySku.size+' '+t('款','款','SKUs'):bySku.values().next().value||0;
          const items=Array.from(bySku,([sku,n])=>`<small>SKU ${sku} · ${unitText(sku,n)}</small>`).join('');
          const reason=matchSku&&byLocation(b)?`<small>${b.code===raw?t('编码匹配','編碼符合','Code match'):t('库位匹配','庫位符合','Location match')}</small>`:'';
          const status=b.off?labels.disabled:recount.busy(b).length?t('另有占用件','另有占用件','Reserved item'):refs(b).length?labels.busy:bySku.size?'':labels.available;
          return `<div class="loc-cols"><div><strong>${b.code} · ${esc(name(b))}</strong>${reason}${items}${status?`<small>${status}</small>`:''}</div>
            <strong id="loc-qty-${b.code}">${total}</strong>${btn('open-'+b.code,labels.detail,false,'data-open-bin="'+b.id+'" aria-label="'+labels.detail+' '+b.code+'"')}</div>`;
        }).join(''):`<p role="status">${t('没有匹配的库位','沒有符合的庫位','No matching locations')}</p>`;
    }
    function list(focusOn='search'){
      screen='list';current=null;
      inside(labels.title,`<div class="loc-filters">
        <input type="search" id="loc-search" aria-label="${labels.title}" placeholder="${t('编码、名称或 SKU','編碼、名稱或 SKU','Code, name or SKU')}" value="${esc(q)}">
        <select data-pv-select-raw="1" id="loc-filter" aria-label="${t('库位状态','庫位狀態','Location status')}">${['active','disabled','pending'].map(k=>`<option value="${k}" ${k===filter?'selected':''}>${labels[k]}</option>`).join('')}</select>
        ${canManage()?btn('new',labels.create,true):''}</div><div id="loc-rows"></div>`);
      showRows();focus(element(focusOn)?focusOn:'search');
    }
    function detail(b){
      current=b;snapshot=b.version;screen='detail';
      const free=empty(b);
      inside(b.code+' · '+esc(name(b)),`<small>${b.off?labels.disabled:labels.active}${b.note?' · '+esc(b.note):''}</small>
        <h3>${t('当前实物','當前實物','Current stock')}</h3><div id="loc-stock">${stock(b)}</div>
        ${correction.info(b)}${transfer.history(b)}
        ${refs(b).filter(v=>v==='MV-014').map(v=>`<p>${labels.busy} · ${v}</p>`).join('')}
        ${!free&&!b.off?`<p class="loc-warn">${t('有实物或在途单，暂不能停用。','有實物或在途單，暫不能停用。','Move the stock or resolve the transfer before deactivating.')}</p>`:''}
        ${b.history.length?`<h3>${labels.history}</h3>${b.history.map(h=>`<small>${esc(h)}</small>`).join('')}`:''}`,
        btn('back',labels.back)+(b.off||!canManage()?'':btn('edit',labels.edit)+btn('stop',labels.stop,false,free?'':'disabled')));
      focus('title');
    }
    function form(b){
      screen='edit';current=b;snapshot=b?.version;
      inside(b?labels.edit+' · '+b.code:labels.create,`<form id="loc-form">
        <label>${labels.code}<input id="loc-code" autocomplete="off" value="${b?.code||''}" ${b?'readonly':''}></label>
        <small>${t('保存后编码固定，停用后不复用。','儲存後編碼固定，停用後不重用。','Codes stay fixed, even after deactivation.')}</small>
        <label>${labels.name}<input id="loc-name" autocomplete="off" value="${b?esc(name(b)):''}"></label>
        <label>${labels.note}<input id="loc-note" value="${esc(b?.note||'')}"></label><div id="loc-error" role="alert"></div></form>`,
        btn('back',labels.back)+btn('save',inline?t('保存并选用','儲存並選用','Save and select'):labels.save,true));
      focus(b?'name':'code');
    }
    function error(id,text){
      element('error').textContent=text;element(id).setAttribute('aria-invalid','true');
      element(id).setAttribute('aria-describedby','loc-error');focus(id);
    }
    function save(){
      if(!canManage()||screen!=='edit')return;
      const code=normalize(element('code').value),title=element('name').value.trim(),note=element('note').value.trim();
      if(!current&&(!code||!/^[A-Z0-9_-]+$/.test(code)))return error('code',t('请填写字母、数字、短横线或下划线组成的编码。','請填寫英數、連字號或底線組成的編碼。','Use letters, digits, dashes or underscores.'));
      if(!current&&bins.some(b=>b.code===code))return error('code',t('编码已使用或已停用。请换一个编码。','編碼已使用或已停用。請改用其他編碼。','That code is in use or retired. Choose another.'));
      if(!title)return error('name',t('请填写库位名称。','請填寫庫位名稱。','Enter a location name.'));
      if(current){
        if(current.off||current.version!==snapshot)return detail(current);
        const rename=name(current)!==title;
        if(rename){
          current.history.push(name(current)+' → '+title);
          current.name=title;current.renamed=true;
        }
        const changed=note!==current.note;
        if(changed){
          current.history.push(t('备注','備註','Notes')+' · '+(current.note||'—')+' → '+(note||'—'));
          current.note=note;
        }
        if(changed||rename)current.version++;
        detail(current);
      }else{
        const b={id:bins.length+1,code,name:title,version:1,note,history:[],off:false};
        bins.push(b);filter='active';q='';
        if(inline)return close(code);
        detail(b);
      }
    }
    function close(code){
      box.close();box.remove();if(allowed())complete(code,trigger);
    }
    function back(){
      if(transfer.back()||correction.back())return;
      if(inline||screen==='list')return close();
      if((screen==='edit'||screen==='stop')&&current)return detail(current);
      if(current?.off)filter='disabled';
      list(current?'open-'+current.code:'new');
    }
    box.onkeydown=e=>{
      if(e.key==='Escape'&&!e.isComposing&&!e.defaultPrevented){
        e.preventDefault();e.stopPropagation();if(!e.repeat)back();
      }
    };
    box.oncancel=e=>{e.preventDefault();back()};
    box.oninput=e=>{
      e.stopPropagation();
      if(['loc-actual','loc-piece','loc-destination'].includes(e.target.id)&&element('physical'))element('physical').checked=false;
      if(e.target.id==='loc-counted'&&element('verified'))element('verified').checked=false;
      if(e.target.id==='loc-search'){q=e.target.value;showRows()}
      if(element('error')){element('error').textContent='';e.target.removeAttribute('aria-invalid');e.target.removeAttribute('aria-describedby')}
    };
    box.onchange=e=>{
      e.stopPropagation();transfer.change(e.target);if(e.target.id==='loc-filter'){filter=e.target.value;showRows()}
    };
    box.onsubmit=e=>{e.preventDefault();save()};
    box.onclick=e=>{
      e.stopPropagation();const button=e.target.closest('button');
      if(!button||!button.isConnected||button.disabled||!allowed())return;
      const id=button.id;
      if(id==='loc-close')return close();
      if(id==='loc-back')return back();
      if(button.dataset.openBin)return detail(bins.find(b=>b.id===+button.dataset.openBin));
      if(!canManage())return;
      if(transfer.click(id,current)||correction.click(id))return;
      if(id==='loc-new')return form(null);
      if(id==='loc-edit')return form(current);
      if(id==='loc-save')return save();
      if(id==='loc-stop'&&empty(current)){
        screen='stop';
        inside(labels.stop+' · '+current.code,`<p>${t('停用后不能再登记新到货，历史记录保留。','停用後無法再登記新到貨，歷史記錄保留。','No new receipts will use this location. History will be retained.')}</p>`,btn('back',labels.back)+btn('confirm',labels.stop,true));focus('back');
      }
      if(id==='loc-confirm'&&current&&screen==='stop'){
        if(!current.off&&current.version===snapshot&&empty(current)){
          current.off=true;current.version++;current.history.push(labels.disabled);
        }
        detail(current);
      }
    };
    root.append(box);
    if(start==='pending'){filter='pending';list('filter')}
    else if(start==='recount')correction.board();
    else if(inline)form(null);
    else if(params.get('openMove')==='1'&&!state.moveOpened&&example==='demo'&&locate('A01')){
      state.moveOpened=true;detail(locate('A01'));element('move')?.click();
    }else list();
  };
  return {open,locate,active,name,canManage,recount,auto:params.get('openBins')==='1'};
};

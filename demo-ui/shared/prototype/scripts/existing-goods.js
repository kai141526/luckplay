// Only these synthetic delivery documents have a verified link to a catalog item.
window.LP_EXISTING=(()=>{
  const docs=[
    {item:'i16',number:'61016',sku:'PKM-S12-110-P10',doc:'TH-086',qty:1,minor:118000,master:'mc-lugia',grade:'PSA 10'},
    {item:'i9',number:'61009',sku:'PKM-SV2A-173-RAW',doc:'TH-087',qty:4,minor:2400,grade:'NM'}
  ];
  const data=window.PV_DATA,esc=data.esc, price=x=>'฿'+Number(x).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  function matches(x){
    const all=data.POOL_ITEMS.filter(y=>y.sku===x.sku),card=all[0];
    if(all.length!==1||card.id!==x.item||card.supplyMode!=='IN_VAULT'||!card.cats.includes('pkm')||
      (x.master?card.gradeEntity+' '+card.gradeScore!==x.grade:!!card.gradeEntity||!card.sku.endsWith('-RAW')))return null;
    return card;
  }
  const serial=x=>x.master?data.MASTER_CARDS.find(m=>m.id===x.master)?.certDemo:'';
  function isCurrent(x){
    const item=matches(x);return !!item&&item.valRM>0&&!item.reviewRequired&&!item.disabledForGacha&&!!(item.rawArt||(!x.master&&item.img));
  }
  function singles(t){
    return docs.filter(matches).map(x=>{
      const item=matches(x);
      return {id:x.sku,ip:'pkm',type:'card',unit:t('张','張','card'),set:x.master?'S12-110':'SV2a-173',title:item.title,
        approved:isCurrent(x)?item.valRM:null,spec:t('日版','日版','Japanese')+' · '+x.grade,source:x};
    });
  }
  const sampleRows=()=>docs.map(x=>({
    sku:x.sku,cat:'pkm',title:matches(x)?.title,mode:'IN_VAULT',qty:x.qty,cost:x.minor/100,rm:matches(x)?.valRM,
    bin:'C03',...(x.master?{ent:'PSA',scr:'10',cert:serial(x),slots:5}:{condition:'RAW_NM',slots:1})
  }));
  function validate(rows){
    const result=window.PV_WMS_VALIDATION.validateImportRows(rows,data);
    if(!result.ok||!result.rows.length)return false;
    const ids=new Set();
    return result.rows.every(r=>{
      const x=docs.find(x=>r.sku===x.sku);
      if(!x||!isCurrent(x)||ids.has(x.sku)||r.cat!=='pkm'||r.mode!=='IN_VAULT'||r.qty!==x.qty||
        r.unitCost!==x.minor/100||r.rm!==matches(x).valRM||r.bin!=='C03')return false;
      ids.add(x.sku);
      return x.master?!r.isRaw&&r.entity+' '+r.score===x.grade&&!!serial(x)&&r.cert===serial(x):r.isRaw&&r.cert==='';
    });
  }
  function certificate(x,value,state){
    if(!x||!x.master)return true;
    if(!value||value!==serial(x)||Object.values(state.receiptBook).some(a=>a.cert===value))return false;
    return validate(sampleRows().filter(r=>r.sku===x.sku));
  }
  function zoom(x,t){
    const item=matches(x);if(!item||!isCurrent(x))return;
    const dlg=document.createElement('dialog'), cfg=window.PV_WMS_LABEL.options3D(false);
    cfg.flip=[t('查看背面','查看背面','View back'),t('查看正面','查看正面','View front')];
    dlg.className='luka-dialog np-inspect';
    dlg.innerHTML=`<h2>${esc(item.title)}</h2><div class="wms-slab-stage">${window.PV_SLAB.render3DPrizeStage(item,cfg)}</div>
      <button class="luka-btn primary" id="wms-zm-ok">${t('完成','完成','Done')}</button>`;
    document.getElementById('lp-arrival').append(dlg);
    dlg.querySelector('#wms-zm-ok').onclick=()=>dlg.close();
    dlg.onclose=()=>{dlg.remove();document.getElementById('wms-prev-zoom')?.focus()};
    dlg.showModal();window.PV_SLAB.bindPrize3D(dlg.querySelector('.wms-slab-stage'),cfg);
  }
  function quota(state,t,item){
    const bd=document.getElementById('luka-dialog-backdrop'),body=document.getElementById('luka-dialog-body'),scope=state.adminScope;
    const key=item.sku,originView=state.adminView,trigger=document.activeElement;
    const can=()=>window.LP_ACCESS().warehouse&&state.adminScope===scope&&['TH','ALL'].includes(scope||'ALL')&&
      state.adminView===originView&&(originView==='tcg-stock'?window.LP_ACCESS().stock:originView==='ful-warehouse'&&state.receiving?.draft.screen==='search')&&
      item.supplyMode==='PREORDER_QUOTA'&&item.sku===key&&data.POOL_ITEMS.filter(x=>x.sku===key).length===1&&data.POOL_ITEMS.includes(item);
    if(!can())return;
    const notes=state.quotaProposals||={};
    let qty='',budget='';
    const fmt=()=>`${qty} × ${price(budget)}`;
    function view(step){
      const edit=step==='edit',confirm=step==='confirm';
      body.innerHTML=`<section class="np-panel" data-no-i18n="1"><h2>${t('先挂配额','先掛配額','Procurement quota')}</h2>
        <strong>${esc(key)}</strong><p>${esc(item.title)}</p>
        ${edit?`<div class="np-grade"><label>${t('配额','配額','Quantity')}<input class="luka-input" id="wms-qty-in" value="${esc(qty)}" inputmode="numeric"></label>
        <label>${t('单份预算上限','單份預算上限','Unit budget')} (THB)<input class="luka-input" id="wms-cmax-in" value="${esc(budget)}" inputmode="decimal"></label></div>`:
        `<p id="${confirm?'quota-check':'quota-receipt'}" role="status">${fmt()}</p>`}
        <p>${t('预算须另行审批，不增加现货或可用量。','預算須另行審批，不增加現貨或可用量。','Budget needs separate approval. No stock or availability is added.')}</p>
        <div class="np-actions"><button class="luka-btn" id="quota-edit">${confirm?t('返回修改','返回修改','Edit'):t('关闭','關閉','Close')}</button>
        ${step==='done'?'':`<button class="luka-btn primary" id="${confirm?'quota-confirm':'wms-commit-intake'}">${confirm?t('确认配额','確認配額','Confirm quota'):t('预览配额','預覽配額','Review quota')}</button>`}</div></section>`;
      bd.classList.remove('hidden');body.scrollTop=0;
      const q=id=>body.querySelector('#'+id);
      q('quota-edit').onclick=()=>{if(confirm)return view('edit');bd.classList.add('hidden');body.replaceChildren();trigger?.focus()};
      if(edit){
        const next=q('wms-commit-intake');
        function update(){
          qty=q('wms-qty-in').value;budget=q('wms-cmax-in').value;
          next.disabled=!/^[1-9]\d{0,5}$/.test(qty)||!/^\d{1,10}(\.\d{1,2})?$/.test(budget)||Number(budget)<=0;
        }
        q('wms-qty-in').oninput=q('wms-cmax-in').oninput=update;update();
        next.onclick=()=>{if(can()&&next.isConnected&&!next.disabled)view('confirm')};q('wms-qty-in').focus();
      }else{
        q('quota-edit').focus();
        if(confirm)q('quota-confirm').onclick=e=>{
          if(!can()||!e.currentTarget.isConnected||bd.classList.contains('hidden')||notes[key])return;
          notes[key]={qty,budget};view('done');
        };
      }
    }
    if(notes[key])({qty,budget}=notes[key]);
    view(notes[key]?'done':'edit');
  }
  return {docs,singles,isCurrent,certificate,validate,zoom,quota};
})();


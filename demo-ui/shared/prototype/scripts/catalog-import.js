// Product drafts stay local until the operator explicitly sends complete items for review.
window.LP_IMPORT_CARDS=(state,t,showRequests)=>{
  const root=document.getElementById('luka-dialog-body'),bd=document.getElementById('luka-dialog-backdrop');
  const trigger=document.getElementById('catalog-csv'),site=state.adminScope;
  const allowed=()=>trigger?.isConnected&&LP_ACCESS().stock&&state.adminView==='tcg-stock'&&
    state.adminScope===site&&['TH','ALL'].includes(site||'ALL');
  if(!allowed())return;
  const esc=PV_DATA.esc, q=id=>root.querySelector('#'+id);
  const header='ip,number,language,grade';
  const example=['pkm,SV4a-349,ja,PSA 10','pkm,SV4a349,ja,BGS 10 Black','pkm,SV4a-349,ja,BGS 10 Black','op,OP05-119,ja,PSA 9','pkm,20151,ja,BOX'].join('\r\n');
  const labels={existing:t('已有货号','已有貨號','On file'),pending:t('已送审','已送審','Pending'),repeat:t('同批重复','同批重複','Repeated'),
    draft:t('待补资料','待補資料','Incomplete'),choose:t('选版次','選版本','Choose edition'),new:t('草稿','草稿','Draft')};
  root.innerHTML=`<section class="np-panel lp-file" data-no-i18n="1">
    <div class="np-head"><h2 id="catalog-title" tabindex="-1">${t('CSV 匹配商品','CSV 比對商品','Match products from CSV')}</h2>
    <button class="luka-icon-btn" id="catalog-close" aria-label="${t('关闭','關閉','Close')}">${PV_DATA.ICONS.close}</button></div>
    <p>${t('已有商品直接复用。新品先存草稿，审核通过再到主仓补货。','已有商品直接沿用。新品先存草稿，審核通過再到主倉補貨。','Reuse existing SKUs. Review new drafts before receiving stock in Warehouse.')}</p>
    <div class="csv-picker"></div>
    <details><summary>${t('怎么填这四列？','如何填這四欄？','How to fill the four columns')}</summary>
      <p>${t('IP 填 pkm 或 op，卡号带系列和前导零，印刷语言填 ja 或 en。规格填 NM、PSA 10 或 BGS 10 Black 等。原封商品填已有货号和 PACK、BOX 或 CASE。','IP 填 pkm 或 op，卡號含系列及開頭的零，印刷語言填 ja 或 en。規格填 NM、PSA 10 或 BGS 10 Black 等。原封商品填已有貨號及 PACK、BOX 或 CASE。','Use pkm or op, the full card number including leading zeros, ja or en, and a grade such as NM, PSA 10 or BGS 10 Black. Use the existing SKU and PACK, BOX or CASE for sealed goods.')}</p>
      <code>${header}</code><p>${t('仅在本页暂存。刷新会清空，重新选文件会替换这一批。','僅在本頁暫存。重新整理會清空，重新選檔會替換這批。','This preview is local. Refresh clears it. A new file replaces this batch.')}</p></details>
    <div id="lp-csv-state" role="status"></div>
    <div id="csv-edit"></div>
    <div id="catalog-note" role="status"></div>
    <label class="csv-agree" hidden><input id="catalog-agree" type="checkbox">${t('我已核对版次和规格，只送审新增草稿','我已核對版本和規格，只送審新增草稿','I checked each edition and grade. Submit new drafts only.')}</label>
    <div class="np-actions"><button class="luka-btn" id="catalog-save">${t('关闭','關閉','Close')}</button>
    <button class="luka-btn primary" id="catalog-submit" disabled>${t('送审','送審','Submit for review')}</button></div></section>`;
  bd.classList.remove('hidden');root.scrollTop=0;q('catalog-title').focus();
  const panel=q('lp-csv-state'),btn=q('catalog-submit'),agree=q('catalog-agree'),edit=q('csv-edit'),note=q('catalog-note');
  let rows=[],validated='',editing=false;
  function close(){bd.classList.add('hidden');root.replaceChildren();trigger.focus()}
  q('catalog-save').onclick=q('catalog-close').onclick=close;
  function reset(){
    editing=false;btn.disabled=true;validated='';agree.checked=false;agree.parentElement.hidden=true;
    note.textContent='';edit.replaceChildren();rows=[];
  }
  const check=()=>LP_MATCH.classify(rows,state,t);
  const signature=result=>JSON.stringify(result.map(x=>[x.row,x.type,x.msg,x.identity,x.rev,x.grade&&LP_QUOTES.note(x.c,x.grade,t)]));
  function paint(focus=-1){
    editing=false;edit.replaceChildren();agree.checked=false;btn.disabled=true;
    if(!allowed()){reset();panel.textContent=t('请重新核对权限。','請重新核對權限。','Check your permissions.');return}
    const list=check();validated=signature(list);
    const counts=k=>list.filter(x=>x.type===k).length;
    const amount=counts('new'),errors=counts('draft')+counts('choose');
    state.catalogDraft=rows;
    panel.dataset.read='yes';
    panel.innerHTML=`<div class="csv-summary">${t('共 '+list.length+' 行','共 '+list.length+' 行',list.length+' rows')} · ${labels.new} ${amount} · ${t('待处理','待處理','To check')} ${errors}</div>`+
      list.map(({row:r,type,msg,c,grade},i)=>`<div class="csv-line" data-match="${type}"><div><small>${t('行','行','Line')} ${r.start} · ${esc(({ja:t('日版','日版','JP'),jp:t('日版','日版','JP'),en:t('英文版','英文版','EN')})[LP_MATCH.norm(r.language)]||r.language)} · ${esc(({op:t('海贼王','航海王','One Piece'),pkm:t('宝可梦','寶可夢','Pokémon')})[LP_MATCH.norm(r.ip)]||r.ip)}</small>
        <strong>${esc(r.number)} · ${esc(r.grade)}</strong>
        <small>${esc(c?c.title+' · ':'')}${esc(msg)}</small>${c&&grade?`<small>${esc(LP_QUOTES.note(c,grade,t))}</small>`:''}</div>
        ${type==='draft'||type==='choose'||type==='new'?`<button class="luka-btn sm" data-fix="${i}" aria-label="${t('核对','核對','Check')} ${esc(r.number)}">${type==='new'?t('修改','修改','Edit'):labels[type]}</button>`:`<span>${labels[type]}</span>`}</div>`).join('');
    panel.querySelectorAll('[data-fix]').forEach(b=>b.onclick=()=>fix(Number(b.dataset.fix),list));
    note.textContent=errors?t('请先处理标出的行。其他行已保留。','請先處理標示的行。其他行已保留。','Check the marked rows. The others are saved.'):
      amount?t(amount+' 份新草稿，送审后不会增加库存。',amount+' 份新草稿，送審後不增加庫存。',amount+' drafts. Sending for review adds no stock.'):
      t('没有需要新建的商品。已审核的货号可去主仓补货。','沒有需要新建的商品。已審核的貨號可到主倉補貨。','No new drafts. Approved SKUs can be received in Warehouse.');
    agree.parentElement.hidden=!amount||!!errors;
    if(focus>=0)(panel.querySelector('[data-fix="'+focus+'"]')||q('catalog-title')).focus();
  }
  function fix(i,list){
    if(!allowed()||!btn.isConnected)return;
    const item=list[i],r=item.row;
    const choices=item.choices||LP_MATCH.definitions();
    const opt=(id,label,selected)=>`<option value="${esc(id)}" ${selected?'selected':''}>${esc(label)}</option>`;
    editing=true;btn.disabled=true;agree.checked=false;agree.parentElement.hidden=true;
    if(item.standard){
      const x=item.standard;
      edit.innerHTML=`<strong>${esc(x.id+' · '+x.title)}</strong><p>${esc(x.spec)}</p>
        <div class="np-actions"><button class="luka-btn" id="match-back">${t('取消修改','取消修改','Cancel edit')}</button>
        <button class="luka-btn primary" id="match-standard">${t('采用此货号和规格','採用此貨號和規格','Use this SKU and specification')}</button></div>`;
      note.textContent=t('如非这件商品，请更正文件的货号。','如非這件商品，請更正檔案的貨號。','For a different product, correct the SKU in the file.');
      q('match-back').onclick=()=>paint(i);
      q('match-standard').onclick=()=>{rows[i]={...r,...item.family};paint(i)};
      q('match-back').focus();return;
    }
    edit.innerHTML=`<label>${t('选择准确版次','選擇正確版本','Select the exact printing')} · ${esc(r.number)}
      <select class="luka-input" id="match-master" data-pv-select-raw="1"><option value="">${t('请选择','請選擇','Select')}</option>
      ${choices.map(c=>opt(c.id,[c.number,c.code,c.printing,c.title].join(' · '),item.c?.id===c.id)).join('')}</select></label>
      <label>${t('品相或评级','品相或評級','Condition or grade')}<select class="luka-input" id="match-grade" data-pv-select-raw="1"><option value="">—</option>
      ${LP_MATCH.grades().map(g=>opt(g,g,g.toUpperCase()===r.grade.trim().toUpperCase())).join('')}</select></label>
      <div class="np-actions"><button class="luka-btn" id="match-back">${t('取消修改','取消修改','Cancel edit')}</button>
      <button class="luka-btn primary" id="match-save">${t('重新匹配','重新比對','Match again')}</button></div>`;
    const showReference=()=>{
      const selected=choices.find(c=>c.id===q('match-master').value);
      note.textContent=LP_QUOTES.note(selected,q('match-grade').value,t)||
        t('没有正确版次时保留草稿，等图鉴补齐。','沒有正確版本時保留草稿，待圖鑑補齊。','Keep the draft if the right edition is missing.');
    };
    q('match-master').onchange=q('match-grade').onchange=showReference;
    showReference();
    q('match-master').focus();
    q('match-back').onclick=()=>paint(i);
    q('match-save').onclick=()=>{
      const mc=choices.find(c=>c.id===q('match-master').value),grade=q('match-grade').value;
      if(!mc||!grade){q(!mc?'match-master':'match-grade').focus();return}
      rows[i]={...r,number:mc.number,chosen:mc.id,grade,ip:mc.cat,language:mc.code};paint(i);
    };
  }
  LP_FILE.mount({body:root,t,header,example,name:'luckplay-products',reset,suspend:()=>{btn.disabled=true;agree.checked=false},cancel:()=>{if(state.catalogDraft?.length){rows=state.catalogDraft;paint()}},receive:items=>{rows=items;paint()},
    reason:t('请用四列商品模板，补货请到主仓作业。','請用四欄商品範本，補貨請到主倉作業。','Use the four-column product template. Receive stock in Warehouse.')});
  agree.onchange=()=>{btn.disabled=!allowed()||editing||agree.parentElement.hidden||!agree.checked};
  btn.onclick=()=>{
    if(!btn.isConnected||bd.classList.contains('hidden')||!allowed()||editing||btn.disabled||!agree.checked)return;
    const list=check();
    if(signature(list)!==validated||list.some(x=>['draft','choose'].includes(x.type))){paint();return}
    btn.disabled=true;
    for(const item of list.filter(x=>x.type==='new')){
      const {c,grade}=item;
      LP_MATCH.request(c,grade,[c.lang,c.printing,grade].join(' · '),state,t);
    }
    delete state.catalogDraft;showRequests();
  };
  if(state.catalogDraft?.length){rows=state.catalogDraft;paint()}
};

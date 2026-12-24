// The creation flow records a review request. It never posts a physical receipt.
window.LP_NEW_PRODUCT=function(state,t,openStandard,openPending) {
  const data=window.PV_DATA, labels=window.PV_WMS_LABEL, esc=data.esc;
  const root=document.getElementById('luka-dialog-body'), backdrop=document.getElementById('luka-dialog-backdrop');
  const opener=document.getElementById('gs-create'), scope=state.adminScope;
  const allowed=()=>opener?.isConnected && window.LP_ACCESS().stock && scope===state.adminScope &&
    ['TH','ALL'].includes(scope||'ALL') && state.adminView==='tcg-stock';
  if(!allowed())return;
  const pending=state.standardApplications||=[];
  const q=k=>root.querySelector('#new-'+k);
  const types={
    graded:[t('评级卡','評級卡','Graded card'),t('从图鉴选卡，填写评级机构和分数','從圖鑑選卡，填寫評級機構和分數','Choose a card, grading company and score'),
      '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 8h14M8 5h5"/><rect x="8" y="11" width="8" height="8" rx="1"/>'],
    raw:[t('裸卡','裸卡','Raw card'),t('从图鉴选卡，确认品相','從圖鑑選卡，確認品相','Choose a card and its condition'),
      '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="m12 8 3 4-3 4-3-4z"/>'],
    random:[t('随机标品','隨機標品','Random loose card'),t('按规格交付一张散卡，也可选固定款','按規格交付一張散卡，也可選固定款','One card by specification. Fixed options available.'),
      '<rect x="8" y="5" width="12" height="16" rx="2"/><path d="M5 18H4a1 1 0 0 1-1-1V4a2 2 0 0 1 2-2h10M12 11a2 2 0 1 1 3 1.7Q14 13 14 14m0 3h.01"/>'],
    sealed:[t('原封商品','原封商品','Sealed goods'),t('按散包、盒或整箱建品','按散包、盒或整箱建品','Sealed packs, boxes or cases'),
      '<path d="M3 7 12 2l9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4"/>']
  };
  const close=t('关闭','關閉','Close'),back=t('返回选择','返回選擇','Choose another type');
  function leave(){backdrop.classList.add('hidden');root.replaceChildren();opener.focus()}
  function shell(title,html){
    root.innerHTML=`<section data-no-i18n="1" class="np-panel">
    <div class="np-head"><h2 tabindex="-1" id="new-title">${title}</h2>
      <button type="button" class="luka-icon-btn" id="new-close" aria-label="${close}">${data.ICONS.close}</button>
    </div>${html}</section>`;
    backdrop.classList.remove('hidden');root.scrollTop=0;
    q('close').onclick=leave;
    q('title').focus();
  }
  function choose(){
    shell(t('新增商品','新增商品','Add product'),`<div class="np-choices">${Object.entries(types).map(([key,[title,detail,icon]])=>
      `<button type="button" data-new-kind="${key}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>
       <span><strong>${title}</strong><small>${detail}</small></span>
       <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`).join('')}</div>`);
    root.querySelectorAll('[data-new-kind]').forEach(b=>b.onclick=()=>{
      if(!allowed()||!b.isConnected)return;
      const k=b.dataset.newKind;
      if(k==='sealed'||k==='random')openStandard(k,choose);else single(k);
    });
  }
  function single(kind){
    const graded=kind==='graded';
    const options=(rows,placeholder)=>`<option value="">${placeholder}</option>`+rows.map(([id,x])=>`<option value="${esc(id)}">${esc(x)}</option>`).join('');
    const pick=t('请选择','請選擇','Choose');
    const select=(key,title,choices,placeholder=pick)=>`<label>${title}<select id="new-${key}" class="luka-select" data-pv-select-raw="1">${options(choices,placeholder)}</select></label>`;
    const ipNames={pkm:t('宝可梦','寶可夢','Pokémon'),op:t('海贼王','海賊王','One Piece')};
    const search=t('卡号、名称或系列','卡號、名稱或系列','Number, name or set');
    const source=t('图鉴单卡','圖鑑單卡','Catalog card');
    const gradeFields=select('company',t('评级机构','評級機構','Grading company'),labels.intakeEntities().map(x=>[x,x]))+
      select('score',t('分数','分數','Score'),['10','9.5','9'].map(x=>[x,x]))+'<div id="new-tier" hidden></div>';
    shell(types[kind][0],`<form id="new-form" novalidate>
      <div class="np-find">${select('ip','IP',Object.entries(ipNames),t('全部','全部','All'))}
      <label>${search}<input class="luka-input" type="search" id="new-search" autocomplete="off" placeholder="${t('例如 SV4a-349','例如 SV4a-349','e.g. SV4a-349')}"></label></div>
      ${select('card',source,[])}<small id="new-empty" hidden role="status">${t('没有匹配的卡，请检查卡号或切换 IP。','沒有符合的卡，請檢查卡號或切換 IP。','No match. Check the number or change IP.')}</small>
      <small id="new-known" data-no-i18n="1" role="status" hidden></small>
      <div class="np-grade">${graded?gradeFields:select('condition',t('内部品相','內部品相','Internal condition'),[['NM',t('NM · 近全新','NM · 近全新','NM · Near mint')]])}</div>
      <div id="new-summary" class="luka-tonal-well" hidden><div id="new-art"></div><div><strong id="new-edition"></strong><small id="new-spec"></small><div id="new-price" data-no-i18n="1" role="status"></div></div></div>
      <p id="new-status" role="status"></p>
      <div class="np-actions"><button class="luka-btn" id="new-back" type="button">${back}</button>
      <button class="luka-btn primary" id="new-submit" type="submit" disabled>${t('提交审核','提交審核','Submit for review')}</button></div></form>`);
    const val=k=>q(k)?.value||'';
    q('ip').value=state.skuFacets?.ip||'';
    const term=state.stockQuery||'';
    if(term&&LP_QUOTES.catalog().some(c=>LP_MATCH.has([c.number,c.set,c.title],term)))q('search').value=term;
    const norm=LP_MATCH.norm;
    const choices=()=>LP_QUOTES.catalog().filter(c=>(!val('ip')||val('ip')===c.cat)&&[c.title,c.set,c.number,c.printing,c.lang].some(x=>norm(x).includes(norm(val('search')))));
    const matched=()=>choices().find(c=>c.id===val('card'));
    const mark=()=>labels.options(val('company'),val('score'));
    function tiers(){
      if(!graded)return;
      const entries=mark();
      q('tier').hidden=!entries.length;
      q('tier').innerHTML=entries.length?select('label',t('标型','標型','Label'),entries.map(([v,text])=>[v,state.adminLang==='en'?v:text])):'';
    }
    function reset(){
      if(graded){q('company').value='';q('score').value='';tiers()}else q('condition').value='';
      refresh();
    }
    function list(){
      const cards=choices();
      q('card').innerHTML=options(cards.map(c=>[c.id,c.number+' · '+c.title+' · '+c.lang]),t('选择准确版本','選擇準確版本','Select the exact printing'));
      q('empty').hidden=!!cards.length;q('card').disabled=!cards.length;
      reset();
    }
    function refresh(){
      const mc=matched(),org=val('company'),score=val('score'),label=val('label'),condition=val('condition');
      const ready=!!mc&&(graded?labels.intakeEntities().includes(org)&&['10','9.5','9'].includes(score)&&(!mark().length||labels.normalize(org,score,label)!==''):condition==='NM');
      const grade=graded?[org,score,label].filter(Boolean).join(' '):condition;
      const key=mc&&[mc.id,mc.lang,mc.printing,kind,grade].join('|');
      const exists=ready&&window.LP_CARD_IDENTITY(mc,grade);
      const ambiguous=ready&&mc.id==='mc-mew'&&org==='CGC'&&score==='10'&&data.POOL_ITEMS.some(it=>it.id==='i14'&&!it.gradeLabel);
      const prior=ready&&pending.find(r=>r.identity===key);
      const canPrice=!!mc&&exists!==null&&(!graded||ready);
      const descr=mc?[ipNames[mc.cat],mc.lang,mc.set,mc.printing,grade].filter(Boolean).join(' · '):'';
      q('summary').hidden=!mc;
      q('known').textContent=mc?LP_MATCH.known(mc,state,t):'';
      q('known').hidden=!q('known').textContent;
      const art=q('art');art.replaceChildren();
      if(mc){
        q('edition').textContent=mc.number+' · '+mc.title;
        q('spec').textContent=descr;
        if(mc.rawArt){const img=new Image();img.alt=mc.title;img.onerror=()=>{if(img.isConnected)art.textContent=t('待补图','待補圖','No image')};img.src=mc.rawArt;art.append(img)}
        else art.textContent=t('待补图','待補圖','No image');
      }
      q('price').textContent=canPrice?LP_QUOTES.note(mc,graded?grade:'RAW',t):'';
      q('status').textContent=exists===null?t('原商品资料已变，请重核版次和规格。','原商品資料已變，請重核版本和規格。','The original product changed. Recheck the printing and grade.'):ambiguous?t('已有同分商品，须先核对标型。','已有同分商品，須先核對標型。','Check the label on the existing card first.'):exists?t('已有相同商品，请使用货号 ','已有相同商品，請使用貨號 ','Already in catalog. Use SKU ')+exists:
        prior?t('已送审，请查看商品待审 ','已送審，請查看商品待審 ','Already submitted. See pending request ')+prior.sku:
        graded?t('证号在到货时核对。建品不会增加库存。','證號在到貨時核對。建品不會增加庫存。','Check the certificate on receipt. No stock is added.'):
        !condition?t('请选择实物品相。参考价不代表品相。','請選擇實物品相。參考價不代表品相。','Select the card’s condition separately from the reference price.'):
        t('品相用于核价和验货。建品不会增加库存。','品相用於核價和驗貨。建品不會增加庫存。','Condition is for pricing and inspection. No stock is added.');
      q('submit').disabled=!allowed()||!ready||ambiguous||exists!==''||!!prior;
      return {mc,grade,descr};
    }
    q('search').oninput=q('ip').onchange=list;
    q('card').onchange=reset;
    if(graded){
      q('company').onchange=()=>{q('score').value='';tiers();refresh()};
      q('score').onchange=()=>{tiers();refresh()};
    }
    q('form').onchange=refresh;
    q('back').onclick=choose;
    q('form').onsubmit=e=>{
      e.preventDefault();
      if(!allowed()||!e.currentTarget.isConnected||backdrop.classList.contains('hidden'))return;
      const {mc,grade,descr}=refresh();if(q('submit').disabled)return;
      q('submit').disabled=true;
      if(!LP_MATCH.request(mc,grade,descr,state,t))return;
      openPending();
    };
    list();
  }
  choose();
};
// Explicit fixture bindings. A number alone does not identify its printing.
window.LP_CARD_IDENTITY=(mc,grade)=>{
  const bindings={
    'mc-luffy':{'BGS 9.5':'i1',NM:'50119'},'mc-shanks':{'PSA 10':'i15'},
    'mc-moonbreon':{'PSA 10':'i18'},'mc-pika-hat':{'PSA 10':'i2'},
    'mc-lugia':{'PSA 10':'i16'},'mc-zard':{'PSA 10':'i3'},'mc-mew':{}
  };
  const id=bindings[mc.id]?.[grade];
  if(id==='50119')return id;
  if(!id)return '';
  // Null marks a conflicting existing binding, never a new SKU.
  const it=window.PV_DATA.POOL_ITEMS.find(x=>x.id===id);
  if(!it||LP_QUOTES.stockLine(it)!==grade||it.cardIp!==mc.cat||it.year!==mc.year||
     (mc.lang.startsWith('JP')?'ja':'en')!==it.printLanguage||
     LP_MATCH.norm(mc.number)!==LP_MATCH.norm(it.setCode+it.number))return null;
  return it.sku;
};

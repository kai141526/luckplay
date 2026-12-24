// V12.0 页面 ③ 卡牌库（4 项可点击异常预警 + 1 键行情抓取 + 3D <CardFrame /> 极速入库 + CSV 批量导入 + 破损核销 · 仅现货与先挂后采）
window.PV_ADMIN_WMS = (function () {
  const D = window.PV_DATA;
  const SL = window.PV_SLAB, labels = window.PV_WMS_LABEL;

  const bahtSample=n=>'฿'+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  function nowStr() { return new Date().toISOString().slice(0, 16).replace('T', ' '); }
  // Synthetic operator session. Production capability and per-request checks belong to CT01 / GS01.
  const canReviewImages=state=>['ALL','TH'].includes(state.adminScope||'ALL')&&
    state.imageReviewAccess===true&&!new URLSearchParams(location.search).has('previewRole');
  function startImageSession(state,root,close){
    const scope=state.adminScope;
    const invalidate=()=>{
      if(root.isConnected&&(!canReviewImages(state)||state.adminScope!==scope))close();
      if(!root.isConnected)stop();
    };
    const scopeChanged=event=>{if(event.target.id==='luka-scope-sel')close();};
    function stop(){
      document.removeEventListener('change',scopeChanged,true);
      window.removeEventListener('pagehide',close);
      window.removeEventListener('image-access-changed',invalidate);
    }
    window.addEventListener('image-access-changed',invalidate);
    window.addEventListener('pagehide',close);
    document.addEventListener('change',scopeChanged,true);
    return stop;
  }
  function compareImageVersions(root,t,original,render){
    const bar=document.createElement('div');
    bar.style.cssText='display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin:6px 0';
    const stage=document.createElement('div');
    stage.className='wms-slab-stage';
    stage.style.cssText='position:relative;width:100%;min-width:0';
    const current=t('当前生效','目前生效','Current'),draft=t('待审核','待審核','Pending');
    const select=version=>{
      for(const btn of bar.children){
        const selected=btn.dataset.version===version;
        btn.setAttribute('aria-pressed',String(selected));
        btn.classList.toggle('primary',selected);
      }
      render(stage,version==='draft');
    };
    if(original){
      for(const [name,label] of [['current',current],['draft',draft]]){
        const button=document.createElement('button');button.type='button';
        button.className='luka-btn sm';button.dataset.version=name;button.textContent=label;
        button.onclick=()=>select(name);bar.append(button);
      }
    }
    root.replaceChildren(...(original?[bar]:[]),stage);select('draft');
  }
  function pendingText(t){
    return t('待审核，仅后台可见','待審核，僅後台可見','Pending review · Staff only');
  }
  function privateStage(root,t,item,back){
    root.style.position='relative';
    root.tabIndex=-1;
    const options={compact:true,hint:'',sizeClass:'sz-inspector',privateReverse:back,
      flip:[t('查看背面','查看背面','View back'),t('查看正面','查看正面','View front')],
      onBackError:()=>{root.focus();root.append(document.createTextNode(t('背面加载失败，已回到正面','背面載入失敗，已回到正面','Back failed to load. Front restored.')));}};
    root.innerHTML=SL.render3DPrizeStage(item,options);
    SL.bindPrize3D(root,options);
  }

  function invalidateAutoBandCaches() {
    D.PACKS.forEach(function (p) {
      if (p.published !== false) return;
      if (p.poolMode !== 'CURATED') p.compiledPool = null;
      const pool = D.getPoolForPack(p.id);
      if (pool.length) p.topRM = Math.max.apply(null, pool.map(function (item) { return item.valRM; }));
    });
    return [];
  }
  function flagsOf(it) {
    return { crash: !!(it.crashPaused || (it.disabledForGacha && !it.surgePaused)), surge: !!it.surgePaused, low: it.supplyMode === 'IN_VAULT' && (it.stockQty || 0) <= 5, aged: !!it.manualLock && (it.manualAgeDays || 0) > 7 };
  }
  // GS01. Local only. Drafts are separate from catalogue stock and the market queue.
  const skuText=state=>(cn,tw,en)=>state.adminLang==='en'?en:state.adminLang==='zh-Hant'?tw:cn;
  function skuDialog(state,mode,item,group,backToTypes) {
    const bd=document.getElementById('luka-dialog-backdrop'),body=document.getElementById('luka-dialog-body');
    const t=skuText(state),esc=D.esc;
    const pending=state.standardApplications ||= [];
    const demo=mode==='example',edit=!!item;
    const q=id=>body.querySelector('#gs-'+id);
    const title=group==='sealed'?t('原封商品','原封商品','Sealed goods'):group==='random'?t('散卡标品','散卡標品','Loose card SKU'):t('自建标品','自建標品','Create standard SKU');
    const upload=t('上传正面示意图','上傳正面示意圖','Upload illustration');
    const review=t('商品待审','商品待審','Pending products');
    const close=t('关闭','關閉','Close');
    const playerLang=state.adminLang||'zh-Hans';
    const names=print=>print==='ja'
      ?{'zh-Hans':'随机日文裸卡 ×1','zh-Hant':'隨機日文裸卡 ×1',en:'Random Japanese raw card ×1',th:'การ์ดญี่ปุ่นสุ่ม 1 ใบ'}
      :{'zh-Hans':'随机英文裸卡 ×1','zh-Hant':'隨機英文裸卡 ×1',en:'Random English raw card ×1',th:'การ์ดอังกฤษสุ่ม 1 ใบ'};
    const note={'zh-Hans':'图片仅供参考，实际卡面随机','zh-Hant':'圖片僅供參考，實際卡面隨機',en:'Illustration only · Actual card varies',th:'ภาพประกอบเท่านั้น · สุ่มลายการ์ด'};
    const ipNames={pkm:t('宝可梦','寶可夢','Pokémon'),op:t('海贼王','海賊王','One Piece')};
    const languages={ja:t('日文','日文','Japanese'),en:t('英文','英文','English')};
    const msg=t('仅本页演示，刷新后清空。','僅本頁示範，重新整理後清空。','Local demo. Reload to clear.');
    const options={...labels.options3D(true),flip:[t('查看背面','查看背面','View back'),t('查看正面','查看正面','View front')]};
    function shell(heading,content) {
      body.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
        <h2 id="gs-heading" tabindex="-1" style="margin:0;font-size:1.08rem">${heading}</h2>
        <button type="button" id="gs-close" class="luka-icon-btn" aria-label="${close}">${D.ICONS.close}</button>
      </div>${content}`;
      q('close').onclick=()=>bd.classList.add('hidden');
      bd.classList.remove('hidden');
      body.scrollTop=0;
    }
    function preview(root,src,name) {
      if(!src){root.textContent=t('尚无正面图','尚無正面圖','No front image yet');return;}
      const record={standardPreview:true,title:name,condition:'RAW_NM',slots:1,rawArt:src};
      root.innerHTML=SL.render3DPrizeStage(record,options);
      SL.bindPrize3D(root,options);
    }
    function receipts() {
      shell(review,`<div id="gs-receipt" style="display:grid;gap:10px;overflow-wrap:anywhere">
        ${pending.map(x=>x.task?`<section class="luka-tonal-well" style="padding:14px;display:grid;gap:6px">
          <div><span class="l-badge amber">${esc(x.caption)}</span> <strong>${esc(x.sku)}</strong></div>
          <span>${esc(x.title)}</span><strong>${esc(x.summary)}</strong><span>${esc(x.basis)}</span></section>`:`<section class="luka-tonal-well" style="padding:14px;display:grid;gap:7px;font-size:.86rem">
          <div><span class="l-badge amber">${t('待核价','待核價','Pending review')}</span> <strong class="mono">${esc(x.sku)} · v${x.rev}</strong></div>
          <strong>${esc(x.names[playerLang])}</strong>
          ${x.back?'<span>'+t('背面待审 · 暂不对外展示','背面待審 · 暫不對外展示','Back pending · Private')+'</span>':''}
          <span>${ipNames[x.ip]} · ${languages[x.print]} · ${esc(x.spec)}${x.qty?" × "+esc(x.qty):""}</span>
          <div class="wms-slab-stage"></div>
          <span>${esc(x.hint)} ${esc(x.detail[playerLang]||'')}</span>
          <strong>${t('人工标品价','人工標品價','Proposed price')}　฿${esc(x.price)}</strong>
          <span>${t('单位成本','單位成本','Unit cost')}　${esc(x.currency)} ${esc(x.cost)} · ${esc(x.basis)}</span>
          <span>${x.rev===1?t('未入库，未上架','未入庫，未上架','No stock or listing'):t('原版继续生效','原版繼續生效','Current version unchanged')}</span>
        </section>`).join('')}
        <small>${msg}</small></div>`);
      const cards=pending.filter(x=>!x.task);body.querySelectorAll('.wms-slab-stage').forEach((root,i)=>cards[i].front?preview(root,cards[i].front,cards[i].names[playerLang]):root.remove());
      q('heading').focus();
    }
    if(mode==='pending')return receipts();
    const original=edit?item.rawArt:demo?'./assets/raw-card-pikachu151.png':'';
    const fields={names:names('ja'),detail:{},front:original};
    const values=(obj)=>Object.entries(obj).map(([key,value])=>`<option value="${key}">${value}</option>`).join('');
    const field=(label,id,value,attrs='')=>`<label style="display:grid;min-width:0;gap:5px">${label}<input style="width:100%;min-width:0" class="luka-input" id="gs-${id}" value="${esc(value)}" ${attrs}></label>`;
    const select=(label,id,obj)=>`<label style="min-width:0;display:grid;gap:5px">${label}<select style="width:100%;max-width:100%;min-width:0;text-overflow:ellipsis" data-pv-select-raw="1" class="luka-select" id="gs-${id}">${values(obj)}</select></label>`;
    const row='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(139px,45%),1fr));gap:8px';
    const val=id=>q(id).value.trim();
    const money=(v,scale)=>new RegExp('^\\d+'+(scale?'(?:\\.\\d{1,2})?':'')+'$').test(v) && BigInt(v.replace('.',''))>0n;
    const unitLabels={raw:t('散卡','散卡','Loose card'),pack:t('原封散包','原封散包','Pack'),box:t('原封盒','原封盒','Box'),case:t('原封整箱','原封整箱','Case')};
    const flows={new:t('新建标品','新建標品','New SKU'),restock:t('已有商品补货','已有商品補貨','Restock'),price:t('调整标品价','調整標品價','Change price')};
    const intent=()=>select(t('操作','操作','Task'),'intent',window.LP_ACCESS().warehouse?flows:{new:flows.new,price:flows.price});
    const approved=[...window.LP_ADDITIONAL(t),...window.LP_SKUS(t).filter(p=>['20151','20152'].includes(p.id))]
      .map(p=>[p.id,p.title+' · '+p.spec,p.approved.toFixed(2)]);
    const empty=t('选择已核准的 SKU','選擇已核准的 SKU','Choose an approved SKU');
    const chooseTask=()=>{
      if(!q('intent'))return;
      q('intent').onchange=()=>{
        if(q('intent').value==='new')return document.getElementById('gs-create').click();
        skuDialog(state,q('intent').value,q('sku')?.value?{sku:q('sku').value}:null);
      };
    };
    const limit=t('数量须为正整数','數量須為正整數','Enter a positive whole quantity');
    const countOK=v=>/^[1-9]\d*$/.test(v)&&Number.isSafeInteger(Number(v));
    const priceKey=v=>{const [whole,part='']=v.split('.');return BigInt(whole)*100n+BigInt(part.padEnd(2,'0'));};
    const footer=label=>`<div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px"><small style="color:#525252;flex:1">${msg}</small>
      <button type="button" class="luka-btn" id="gs-cancel">${t('取消','取消','Cancel')}</button>
      <button class="luka-btn primary" id="gs-submit" type="submit" disabled>${label}</button></div>`;
    if(mode==='restock'||mode==='price'){
      const incoming=mode==='restock';
      if(incoming&&!window.LP_ACCESS().warehouse)return;
      shell(flows[mode],`<form id="gs-form" style="display:grid;gap:14px;grid-template-columns:minmax(0,1fr);font-size:.88rem" novalidate>
        ${intent()}
        ${select(t('已审商品','已審商品','Approved product'),'sku',{'':empty,...Object.fromEntries(approved.map(([id,name])=>[id,esc(id+' · '+name)]))})}
        <div class="luka-tonal-well" style="padding:13px;line-height:1.65;overflow-wrap:anywhere" id="gs-current"></div>
        ${incoming?`<div class="luka-form-grid" style="${row}">${field(t('本批件数','本批件數','Batch units'),'qty','','inputmode="numeric"')}${select(t('成本原币','成本原幣','Cost currency'),'currency',{THB:'THB',JPY:'JPY',USD:'USD'})}</div>
          ${field(t('本批单位成本','本批單位成本','Unit cost for this batch'),'cost','','inputmode="decimal"')}`:
          field(t('新标品价 THB','新標品價 THB','New price THB'),'price','','inputmode="decimal"')}
        ${field(incoming?t('批次凭据','批次憑據','Batch reference'):t('调价依据','調價依據','Price evidence'),'basis','')}
        <small role="status" id="gs-status"></small>
        ${footer(incoming?t('送交验货','送交驗貨','Send to intake'):t('提交核价','提交核價','Request review'))}
      </form>`);
      q('intent').value=mode;chooseTask();q('cancel').onclick=q('close').onclick;
      const find=()=>approved.find(row=>row[0]===val('sku'));
      let sent=false;
      function validate(){
        const record=find();
        q('current').textContent=record?t('现行核准价','現行核准價','Current price')+' ฿'+Number(record[2]).toLocaleString('en-US',{minimumFractionDigits:2})+' · '+(incoming?
          t('沿用已审图价，验货通过后入库','沿用已審圖價，驗貨通過後入庫','Approved image and price retained. Stock follows inspection.'):
          t('审核及复算通过前，继续用有效原价','審核及重算通過前，繼續用有效原價','Current price stays while valid, pending review and recalculation.')):empty;
        const ref=val('basis').normalize('NFKC').toUpperCase();
        const repeated=pending.some(x=>x.task===mode&&x.sku===val('sku')&&(!incoming||x.ref===ref));
        const reason=!record?empty:repeated?t('该申请已在待审列表，请勿重复提交','該申請已在待審列表，請勿重複提交','Already pending. Check the original request.'):
          incoming&&!countOK(val('qty'))?limit:
          !money(val(incoming?'cost':'price'),!incoming||val('currency')!=='JPY')?t('请填写有效金额','請填寫有效金額','Enter a valid amount'):
          !incoming&&priceKey(val('price'))===priceKey(record[2])?t('新旧价格相同，无需送审','新舊價格相同，無需送審','Unchanged price. No review needed.'):
          !ref?t('请填写依据','請填寫依據','Add a reference'):'';
        q('status').textContent=reason;q('submit').disabled=sent||!!reason;
        return ref;
      }
      q('sku').onchange=()=>{for(const id of ['qty','price','basis','cost'])if(q(id))q(id).value='';validate();};
      q('form').oninput=validate;
      q('form').onsubmit=e=>{
        e.preventDefault();
        if(!e.currentTarget.isConnected||bd.classList.contains('hidden')||!window.LP_ACCESS().stock||(incoming&&!window.LP_ACCESS().warehouse))return;
        const ref=validate();if(sent||q('submit').disabled)return;
        sent=true;
        const [sku,title,price]=find();
        pending.unshift({task:mode,sku,title,ref,basis:val('basis'),caption:incoming?t('待验货','待驗貨','Pending intake'):t('待核价','待核價','Pending price'),
          summary:incoming?val('qty')+' × '+val('currency')+' '+val('cost')+' · '+t('库存未变','庫存未變','Stock unchanged'):'฿'+price+' → ฿'+val('price')+' · '+t('原价仍有效','原價仍有效','Current price retained')});
        document.getElementById('gs-pending').style.display='';receipts();
      };
      if(item?.sku)q('sku').value=item.sku;
      validate();return;
    }
    const existing=demo;
    const basis=t('采购单 DEMO-01','採購單 DEMO-01','Purchase DEMO-01');
    shell(edit?t('管理标品图片','管理標品圖片','Manage SKU images'):title,`<form id="gs-form" novalidate style="display:grid;gap:10px;grid-template-columns:minmax(0,1fr)">
      <div style="display:flex;align-items:end;gap:12px;font-size:.82rem;flex-wrap:wrap">
        ${edit?esc(item.sku):`<div style="min-width:120px;flex:0 1 155px">${intent()}</div>`}<span id="gs-policy" style="color:#525252;flex:1 1 180px"></span>
      </div>
      <div class="luka-form-grid" style="${row}">
        ${select(t('交付单位','交付單位','Unit'),'unit',unitLabels)}
        ${select(t('款式','款式','Fulfilment'),'mode',{random:t('随机款','隨機款','Random'),fixed:t('固定款','固定款','Fixed')})}
        ${select('IP','ip',ipNames)}
        ${select(t('实物语言','實物語言','Print language'),'print',languages)}
        ${field(t('裸卡品相','裸卡品相','Condition'),'condition',existing?'NM':'','required placeholder="NM"')}
        ${field('<span id="gs-series-title"></span>','series','','maxlength="64"')}
        ${field('<span id="gs-inside-title"></span>','inside','','inputmode="numeric"')}
        </div>
      <details id="gs-copy" style="font-size:.83rem"><summary style="cursor:pointer;line-height:1.8">${t('编辑四语名称和补充说明','編輯四語名稱和補充說明','Edit translated names and details')}</summary>
      <div class="luka-form-grid" style="display:grid;grid-template-columns:minmax(0,.65fr) minmax(0,1.6fr);gap:9px">
        ${select(t('商品文案','商品文案','Listing language'),'lang',{'zh-Hans':'简体中文','zh-Hant':'繁體中文',th:'ไทย',en:'English'})}
        ${field(t('商品名称','商品名稱','Product name'),'name',fields.names[playerLang],'required')}
        <div style="grid-column:1/-1">${field(t('补充说明','補充說明','More details'),'detail','',`placeholder="${t('选填','選填','Optional')}"`)}</div>
      </div>
      </details>
      <div class="luka-tonal-well" style="padding:10px;display:flex;align-items:center;flex-wrap:wrap;gap:12px">
        <div id="gs-preview" class="wms-slab-stage" style="flex:1 1 205px;min-width:0;text-align:center;font-size:.82rem"></div>
        <div style="display:grid;gap:8px;flex:1 1 235px;min-width:0;font-size:.82rem">
          <strong id="gs-caption" style="overflow-wrap:anywhere"></strong>
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="gs-hint">${t('图片仅供参考','圖片僅供參考','Illustration only')}</label>
          <span id="gs-note" style="overflow-wrap:anywhere"></span>
          <div style="display:flex;gap:6px;flex-wrap:wrap"><button id="gs-choose" class="luka-btn" style="justify-self:start" type="button">${upload}</button>
          <button id="gs-back-choose" class="luka-btn" type="button">${t('上传背面（选填）','上傳背面（選填）','Add back (optional)')}</button></div>
          <input id="gs-back-file" type="file" hidden accept="image/png,image/jpeg,image/webp">
          <span id="gs-back-status" hidden role="status"></span>
          <input id="gs-file" hidden type="file" accept="image/png,image/jpeg,image/webp" style="width:100%;font-size:.8rem" aria-label="${upload}">
          <span id="gs-status" role="status"></span>
          <button id="gs-existing" class="luka-btn" style="justify-self:start" type="button" hidden>${t('转到已有商品补货','轉到已有商品補貨','Restock existing SKU')}</button>
        </div>
      </div>
      <div class="luka-form-grid" style="grid-template-columns:minmax(0,.85fr) minmax(0,1fr) minmax(0,1.3fr)">
        ${select(t('成本原币','成本原幣','Currency'),'currency',{THB:'THB',JPY:'JPY',USD:'USD'})}
        ${field(t('单位成本','單位成本','Unit cost'),'cost',existing?'72.00':'','required inputmode="decimal"')}
        ${field(t('标品价 THB','標品價 THB','Price THB'),'price',existing?'95.00':'','required inputmode="decimal"')}
      </div>
      <div class="luka-form-grid" style="grid-template-columns: minmax(0,1fr) minmax(0,2fr)">
        ${field(t('预报件数（选填）','預報件數（選填）','Expected units (optional)'),'qty','','inputmode="numeric"')}
        ${field(t('核价依据','核價依據','Pricing evidence'),'basis',existing?basis:'','required')}
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <small style="color:#525252;flex:1">${msg}</small>
        <button type="button" class="luka-btn" id="gs-cancel">${t('取消','取消','Cancel')}</button>
        <button type="submit" id="gs-submit" class="luka-btn primary" disabled>${t('提交审核','提交審核','Submit for review')}</button>
      </div>
    </form>`);
    const form=q('form'), file=q('file'), status=q('status');
    const currentIp=()=>context();
    let active=playerLang,modified=false,reading=false,closed=false,sent=false,seq=0;
    const release=()=>{if(fields.front.startsWith('blob:'))URL.revokeObjectURL(fields.front);};
    const watch=new MutationObserver(()=>{
      if(!bd.classList.contains('hidden')&&form.isConnected)return;
      watch.disconnect();closed=true;stopSession();clearBack();release();
      if(form.isConnected)body.replaceChildren();
    });
    watch.observe(bd,{attributes:true,attributeFilter:['class']});watch.observe(body,{childList:true});
    const stopSession=startImageSession(state,form,()=>{
      closed=true;stopSession();clearBack();release();
      if(form.isConnected){bd.classList.add('hidden');body.replaceChildren();}
    });
    let backSeq=0,backBusy=false,backUrl='';
    const backFile=q('back-file'),backStatus=q('back-status');
    function clearBack(){
      if(backUrl)URL.revokeObjectURL(backUrl);
      backUrl='';backSeq++;backBusy=false;fields.back=null;backFile.value='';
      if(!closed&&form.isConnected)draw();
      backStatus.removeAttribute('data-ready');backStatus.hidden=true;backStatus.textContent='';
    }
    q('back-choose').disabled=q('choose').disabled=!canReviewImages(state);
    q('back-choose').onclick=()=>backFile.click();
    backFile.onchange=async()=>{
      const f=backFile.files[0];if(!f||!canReviewImages(state))return;
      clearBack();const ticket=backSeq,key=context();
      backBusy=true;update();
      const src=URL.createObjectURL(f);
      try{
        if(!['image/png','image/webp','image/jpeg'].includes(f.type))throw Error();
        const image=new Image();image.src=src;await image.decode();
        if(closed||ticket!==backSeq||key!==context()||!form.isConnected||!canReviewImages(state))return;
        backUrl=src;fields.back=true;backStatus.dataset.ready='1';backStatus.hidden=false;
        backStatus.textContent=pendingText(t)+' ';
        const discard=document.createElement('button');discard.type='button';discard.className='luka-btn';
        discard.textContent=t('移除','移除','Remove');discard.onclick=()=>{clearBack();update();q('back-choose').focus();};
        backStatus.append(discard);
      }catch{
        if(!closed&&ticket===backSeq){
          backStatus.hidden=false;backStatus.textContent=t('背面未添加，请重选有效图片。','背面未添加，請重選有效圖片。','Back skipped. Choose a valid image.');
        }
      }finally{
        if(src!==backUrl)URL.revokeObjectURL(src);
        if(!closed&&ticket===backSeq){backBusy=false;draw();update();}
      }
    };
    function draw(){
      const root=q('preview'),title=fields.names[active],draft=backUrl||modified;
      if(!draft||!canReviewImages(state)){
        if(edit&&item?.approvedReverse)privateStage(root,t,{...item,standardPreview:true,condition:'RAW_NM'},'');
        else preview(root,fields.front,title);
        return;
      }
      compareImageVersions(root,t,edit,(stage,next)=>{
        if(!canReviewImages(state)||closed)return;
        const front=next?fields.front:original;
        if(!front){
          const attachment=new Image();attachment.src=backUrl;attachment.alt=pendingText(t);
          attachment.style.cssText='width:112px;height:152px;object-fit:contain';
          stage.replaceChildren(attachment);
        }else{
          const current=edit?item:{};
          privateStage(stage,t,{...current,standardPreview:true,title,condition:'RAW_NM',slots:1,rawArt:front},next?backUrl:'');
        }
      });
      if(!backUrl)root.prepend(document.createTextNode(pendingText(t)));
    }
    function update(){
      fields.names[active]=val('name');
      fields.detail[active]=val('detail');
      q('caption').textContent=fields.names[active];
      q('note').textContent=random()?standardNote(active):'';
      if(!random()&&q('hint').checked)q('note').textContent=standardNote(active);
      q('note').style.display=random()?'':'none';
      q('hint').closest('label').style.display=random()?'none':'flex';
      const costOK=money(val('cost'),val('currency')!=='JPY'),priceOK=money(val('price'),true);
      const match=()=>{
        if(edit||val('ip')!=='pkm')return '';
        if(loose())return random()&&val('condition').toUpperCase()==='NM'&&val('print')==='ja'?'TH-RANDOM-JP-1':'';
        if(random()||!/^(SV[- ]?)?151$/i.test(val('series').normalize('NFKC')))return '';
        const spec=[val('print'),val('unit'),val('inside')].join('/');
        return {'ja/pack/5':'TH-PACK-151','ja/pack/7':'20152','ja/box/20':'20151','ja/case/12':'TH-CASE-151','en/box/6':'20153'}[spec]||'';
      };
      const existingSku=match(),restock=existingSku&&existingSku!=='20153'&&window.LP_ACCESS().warehouse;
      q('existing').hidden=!restock;q('existing').style.display=restock?'':'none';
      q('existing').onclick=()=>{if(restock&&window.LP_ACCESS().warehouse)skuDialog(state,'restock',{sku:existingSku});};
      const reason=existingSku?t('已有相同规格，请核对','已有相同規格，請核對','Matching SKU found. Check before restocking.')+' · '+existingSku:
        !fields.front?t('请选择正面图片','請選擇正面圖片','Choose a front image'):
        edit&&(!item.reviewSpec||!item.revision||item.sku!==editSku||item.revision!==editRevision||context()!==editKey)?t('原图版已变更，请重新打开','原圖版已變更，請重新開啟','Version changed. Reopen the editor.'):
        edit&&!modified&&!fields.back?t('换图送审前保留原图','換圖送審前保留原圖','Choose a new image to request a review'):
        edit?'':
        !edit&&pending.some(x=>x.identity===context())?t('同规格已送审，请查看商品待审','同規格已送審，請查看商品待審','Already pending for this specification'):
        (!loose()||!random())&&!val('series')?required:
        !loose()&&random()&&seriesKeys().length<2?t('请至少填写两个可交付系列','請至少填寫兩個可交付系列','Specify at least two distinct series'):
        !loose()&&!countOK(val('inside'))||val('qty')&&!countOK(val('qty'))?limit:
        loose()&&!val('condition')?t('请填写品相','請填寫品相','Enter condition'):
        !Object.values(fields.names).every(Boolean)?t('请补全四语名称','請補全四語名稱','Add a name in each language'):
        !costOK?t('请按原币填写有效单位成本','請按原幣填寫有效單位成本','Enter the unit cost in its original currency'):
        !priceOK?t('请填写正数泰铢金额，最多两位小数','請填寫正數泰銖金額，最多兩位小數','Enter a positive THB amount with up to two decimals'):
        !val('basis')?t('请填写核价依据','請填寫核價依據','Provide pricing evidence'):'';
      q('submit').disabled=!canReviewImages(state)||sent||closed||reading||backBusy||!!reason||status.hasAttribute('data-invalid');
      if(!status.hasAttribute('data-invalid'))status.textContent=reading?t('正在读取图片','正在讀取圖片','Reading image…'):
        reason||t('等待独立审核，送审不增加库存。','等待獨立審核，送審不增加庫存。','Independent review required. Stock stays unchanged.');
    }
    function showLanguage(){
      active=val('lang');
      q('name').value=fields.names[active];q('detail').value=fields.detail[active]||'';
      update();
    }
    const loose=()=>val('unit')==='raw';
    const random=()=>val('mode')==='random';
    const required=t('请填写交付规格','請填寫交付規格','Add product specifications');
    const seriesKeys=()=>[...new Set(val('series').normalize('NFKC').split(',').map(x=>x.trim().toUpperCase()).filter(Boolean))].sort();
    const context=()=>JSON.stringify([val('ip'),val('print'),val('unit'),val('mode'),
      !loose()&&random()?seriesKeys():val('series').normalize('NFKC').toUpperCase(),loose()?val('condition').toUpperCase():val('inside')]);
    const standardNote=lang=>{
      if(random()&&loose())return note[lang];
      if(!random()&&!q('hint').checked)return '';
      return (random()?{'zh-Hans':'图片仅供参考，实际系列随机','zh-Hant':'圖片僅供參考，實際系列隨機',en:'Illustration only · Series varies',th:'ภาพตัวอย่างเท่านั้น · สุ่มชุดสินค้า'}:{'zh-Hans':'图片仅供参考','zh-Hant':'圖片僅供參考',en:'Image for reference only',th:'ภาพประกอบเท่านั้น'})[lang];
    };
    const unitNames={
      pack:['原封散包','原封散包','Sealed pack','ซองซีล'],
      box:['原封盒','原封盒','Sealed box','กล่องซีล'],
      case:['原封整箱','原封整箱','Sealed case','ลังซีล'],
      raw:['裸卡','裸卡','raw card','การ์ดไม่เกรด']};
    function defaultNames(){
      const src=names(val('print')), spec=val('series');
      if(loose()&&random()&&!spec)return src;
      const language=val('print')==='ja'?['日文','日文','Japanese','ญี่ปุ่น']:['英文','英文','English','อังกฤษ'];
      return Object.fromEntries(['zh-Hans','zh-Hant','en','th'].map((key,i)=>{
        const run=random()?['随机','隨機','Random ','สุ่ม '][i]:'';
        const cnt=loose()||!countOK(val('inside'))?'':' ('+val('inside')+' '+({pack:['张','張','cards','ใบ'],box:['包','包','packs','ซอง'],case:['盒','盒','boxes','กล่อง']}[val('unit')][i])+')';
        return [key,[(val('ip')==='pkm'?'Pokémon':'ONE PIECE'),spec,run+language[i]+(i>=2?' ':'')+unitNames[val('unit')][i]+cnt+' ×1'].filter(Boolean).join(' ')];
      }));
    }
    let generated={...fields.names};
    function template(reset=false){
      const next=defaultNames();
      for(const key of Object.keys(next))if(reset||fields.names[key]===generated[key])fields.names[key]=next[key];
      generated=next;
      q('name').value=fields.names[active];
    }
    function displayFields(){
      const hide=(id,off)=>{q(id).closest('label').style.display=off?'none':'';q(id).disabled=off;};
      hide('condition',!loose());hide('inside',loose());hide('series',loose()&&random());
      q('hint').disabled=random()||edit;q('hint').checked=random();
      q('series-title').textContent=loose()?t('固定规格','固定規格','Specification'):random()?t('可交付系列（逗号分隔）','可交付系列（逗號分隔）','Eligible series, comma separated'):t('系列与版本','系列與版本','Series and edition');
      q('inside-title').textContent=({pack:t('每包张数','每包張數','Cards per pack'),box:t('每盒包数','每盒包數','Packs per box'),case:t('每箱盒数','每箱盒數','Boxes per case')})[val('unit')]||'';
      q('policy').textContent=loose()?t('每份一张。指定卡号请选裸卡或评级卡。','每份一張。指定卡號請選裸卡或評級卡。','One card per unit. Choose a raw or graded card for a specific number.'):
        t('整件交付，不拆零。内容随机、系列确定时选固定款。','整件交付，不拆零。內容隨機、系列確定時選固定款。','Ship intact. A known series is fixed even if the contents vary.');
      q('policy').textContent+=' '+LP_CAPACITY.hint(state.adminLang||'zh-Hans',val('unit'));
    }
    function keyChange(){
      clearBack();
      seq++;reading=false;release();fields.front='';file.value='';status.removeAttribute('data-invalid');modified=false;
      if(this===q('unit'))q('mode').value=loose()?'random':'fixed';
      for(const id of ['series','inside','condition','price','basis','cost','qty'])q(id).value='';
      fields.detail={};displayFields();template(true);showLanguage();draw();
    }
    q('lang').value=playerLang;
    q('lang').onchange=showLanguage;
    q('print').onchange=q('ip').onchange=q('unit').onchange=q('mode').onchange=keyChange;
    for(const id of ['condition','series','inside'])q(id).oninput=()=>{
      if(edit)return;
      seq++;reading=false;modified=false;release();fields.front='';file.value='';
      status.removeAttribute('data-invalid');clearBack();template();draw();update();
    };
    const editSku=item?.sku,editRevision=item?.revision;
    if(edit){
      for(const key of ['unit','mode','ip','print','condition','series','inside'])q(key).value=item.reviewSpec?.[key]||'';
      for(const key of Object.keys(fields.names))fields.names[key]=item.title;
      q('copy').hidden=true;
      for(const field of ['currency','qty'])q(field).closest('.luka-form-grid').style.display='none';
    }
    const editKey=context();
    displayFields();chooseTask();
    q('cancel').onclick=q('close').onclick;
    if(edit){
      q('hint').checked=random()||!!item.reviewSpec?.reference;
      q('policy').textContent=item.title;
      q('inside').closest('label').style.display='none';
    }
    if(edit)for(const id of ['series','inside','unit','mode','qty','ip','print','condition','name','detail','cost','price','currency','basis'])q(id).disabled=true;
    form.addEventListener('input',e=>{if(e.target!==file&&e.target!==q('lang'))update();});
    q('currency').onchange=update;
    q('choose').onclick=()=>file.click();
    file.onchange=async()=>{
      const f=file.files[0];if(!f||!canReviewImages(state))return;
      const ticket=++seq,context=currentIp();
      status.removeAttribute('data-invalid');reading=true;update();
      const src=URL.createObjectURL(f);
      try{
        if(!['image/png','image/webp','image/jpeg'].includes(f.type))throw Error();
        const image=new Image();image.src=src;await image.decode();
        if(closed||ticket!==seq||context!==currentIp()||!form.isConnected||!canReviewImages(state))return;
        release();fields.front=src;modified=true;draw();
      } catch {
        if(!closed&&ticket===seq){
          status.setAttribute('data-invalid','');file.value='';
          status.textContent=t('无法读取图片，请重选 PNG、JPG 或 WebP。','無法讀取圖片，請重選 PNG、JPG 或 WebP。','Choose a valid PNG, JPG or WebP file.');
        }
      } finally {
        if(fields.front!==src)URL.revokeObjectURL(src);
        if(!closed&&ticket===seq){reading=false;update();}
      }
    };
    form.onsubmit=e=>{
      e.preventDefault();if(closed||sent||!form.isConnected||bd.classList.contains('hidden')||!window.LP_ACCESS().stock)return;
      update();if(q('submit').disabled)return;
      sent=true;
      const sku=edit?item.sku:'TH-STD-'+String(1+pending.filter(x=>x.rev===1).length).padStart(4,'0');
      if(edit){
        const sides=[modified?t('正面待审','正面待審','Front pending'):'',fields.back?t('背面待审','背面待審','Back pending'):''].filter(Boolean);
        pending.unshift({task:'media',sku:editSku,rev:editRevision,title:item.title,frontChanged:modified,backChanged:!!fields.back,
          caption:sides.join(' · '),summary:unitLabels[val('unit')]+' · '+languages[val('print')]+' · v'+editRevision,
          basis:t('原版继续生效','原版繼續生效','Current version unchanged')});
      }else pending.unshift({...fields,front:fields.front.startsWith('blob:')?'':fields.front,sku,identity:context(),hint:standardNote(playerLang),qty:val('qty'),spec:[unitLabels[val('unit')],val('mode')==='fixed'?t('固定','固定','Fixed'):t('随机','隨機','Random'),val('series'),loose()?val('condition'):q('inside-title').textContent+' '+val('inside')].filter(Boolean).join(' · '),rev:edit?2:1,ip:val('ip'),print:val('print'),condition:val('condition'),
        currency:val('currency'),cost:val('cost'),price:val('price'),basis:val('basis')});
      document.getElementById('gs-pending').style.display='';
      receipts();
    };
    if(group){
      if(group==='sealed'){
        q('unit').querySelector('option[value=raw]').remove();
        q('unit').value='pack';q('mode').value='fixed';
      }else{
        q('unit').value='raw';q('unit').closest('label').style.display='none';
      }
      if(state.skuFacets?.ip)q('ip').value=state.skuFacets.ip;
      q('intent').closest('label').style.display='none';
      q('intent').parentElement.style.display='none';
      q('cancel').textContent=t('返回选择','返回選擇','Choose another type');
      q('cancel').onclick=backToTypes;
      displayFields();template(true);
      q('heading').focus();
    }
    showLanguage();draw();
  }
  function bindSku(mount,state) {
    // This offline operator has a separate image-review grant. Other review roles are denied.
    state.imageReviewAccess ??= !new URLSearchParams(location.search).has('previewRole');
    const create=mount.querySelector('#gs-create'),pending=mount.querySelector('#gs-pending');
    if(!create)return;
    const t=skuText(state);
    const body=document.getElementById('luka-dialog-body'),bg=document.getElementById('luka-dialog-backdrop');
    function guardFocus(trigger){
      const restore=new MutationObserver(()=>{
        if(!bg.classList.contains('hidden'))return;
        restore.disconnect();body.removeEventListener('keydown',guard,true);
        if(trigger.isConnected)trigger.focus();
      });
      function guard(e){
        if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();bg.classList.add('hidden');return}
        if(e.key!=='Tab')return;
        const targets=[...body.querySelectorAll('button,input,select,summary,textarea,a[href]')].filter(x=>!x.disabled&&x.offsetWidth);
        if(!targets.length)return;
        const i=targets.indexOf(document.activeElement);
        if(i<0||(e.shiftKey?i===0:i===targets.length-1)){
          e.preventDefault();targets[e.shiftKey?targets.length-1:0].focus();
        }
      }
      body.addEventListener('keydown',guard,true);
      restore.observe(bg,{attributes:true,attributeFilter:['class']});
    }
    create.onclick=()=>{
      guardFocus(create);
      window.LP_NEW_PRODUCT(state,t,(group,back)=>skuDialog(state,'new',null,group,back),()=>skuDialog(state,'pending'));
    };
    const importer=mount.querySelector('#catalog-csv');
    if(importer)importer.onclick=()=>{
      guardFocus(importer);LP_IMPORT_CARDS(state,t,()=>skuDialog(state,'pending'));
    };
    pending.onclick=()=>{guardFocus(pending);skuDialog(state,'pending')};
    for(const btn of mount.querySelectorAll('[data-reprice]'))btn.onclick=()=>{
      guardFocus(btn);skuDialog(state,'price',{sku:btn.dataset.reprice});
    };
    const edit=mount.querySelector('[data-sku-front]');
    if(edit)edit.onclick=()=>{
      const item=D.POOL_ITEMS.find(x=>x.id===edit.dataset.skuFront);
      if(state.standardApplications?.some(x=>x.sku===item.sku))pending.click();
      else skuDialog(state,'edit',item);
    };
    if(state.skuOpened)return;
    state.skuOpened=true;
    const example=new URLSearchParams(location.search).get('skuForm');
    if(['restock','price','pack'].includes(example)){
      create.focus();skuDialog(state,example==='pack'?'new':example,example==='pack'?undefined:{sku:'20151'});
      if(example==='pack'){const u=document.getElementById('gs-unit');u.value='pack';u.onchange();}
    }
    if(example==='new')create.click();
    if(example==='edit')edit?.click();
    if(example==='example'){create.focus();skuDialog(state,'example');}
  }

  // Restricted review model. The browser never promotes an operator file to an approved card.
  function frontDialog(state,item,mode='',side='front',selection='') {
    const isBack=side==='back';
    const t=skuText(state),esc=D.esc;
    const bd=document.getElementById('luka-dialog-backdrop'),body=document.getElementById('luka-dialog-body');
    const graded=!!item.gradeEntity,missing=['revoked','mismatch','offline'].includes(window.PV_PRICE_REVIEW?.reviews.get(item.id))||['missing','slabMissing'].includes(mode);
    const attachment=graded?(selection?'DEMO-0'+selection:''):'raw';
    const active=!!attachment&&(!graded||attachment==='DEMO-01');
    const revision=item.revision||'demo-v2';
    const manual=active&&['manual','slabManual','none'].includes(mode);
    const verified=active&&!missing&&isBack&&(!graded||item.copyKey==='stock/'+item.id+'/'+selection.padStart(2,'0'))&&window.PV_CARD_BACK?.approvedBack(item,graded);
    const current=!active?'':isBack?(verified?.src||''):missing?'':item.rawArt||item.img||'';
    // The offline back example only carries the reviewed version label, never a surrogate photo.
    const present=!!current;
    const auto=manual&&mode!=='none'&&(present||(isBack&&mode==='slabManual'));
    const requests=state.frontRequests ||= new Map();
    const q=id=>body.querySelector('#front-'+id);
    const heading=t('正背面管理','正背面管理','Card images');
    const claim=t('申请恢复自动图','申請恢復自動圖','Request automatic image');
    const send=t('提交审核','提交審核','Submit for review');
    const replace=present?t('上传替换图','上傳替換圖','Upload replacement'):isBack?t('补传背面图','補傳背面圖','Add back image'):t('补传正面图','補傳正面圖','Add front image');
    const scope=graded?t('按实物和证书逐件核对','按實物和證書逐件核對','Match the exact copy and certificate'):t('裸卡 · 同一印刷版及品相','裸卡 · 同一印刷版及品相','Raw card · Same printing and condition');
    const privacy=t('公开前须遮挡证号、条码并复核。原图不在此展示。','公開前須遮擋證號、條碼並複核。原圖不在此展示。','Hide the certificate number and barcode before review. Originals stay private.');
    const missingText=isBack?t('没有核准背图时只显示正面，不影响上架。','沒有核准背圖時只顯示正面，不影響上架。','With no approved back, only the front appears. Listing is unaffected.'):t('无有效正面图，待审期间不可上架或新抽。','無有效正面圖，待審期間不可上架或新抽。','No valid front. Listing and new draws stay off.');
    const keep=t('待审期间沿用仍有效的旧图。换图不改价或历史订单。','待審期間沿用仍有效的舊圖。換圖不改價或歷史訂單。','Keep the valid image during review. Prices and past orders stay unchanged.');
    const policy=t('审核通过后人工图优先，后续抓图只留候选。','審核通過後人工圖優先，後續抓圖只留候選。','Approved manual images take priority. New imports stay candidates.');
    const glyph=graded?item.gradeEntity+' '+item.gradeScore:'';
    const copies=graded&&item.supplyMode==='IN_VAULT'?Math.min(2,item.stockQty||0):0;
    const languageCode=item.printLanguage||(item.id==='i2'?'en':'ja');
    const language=languageCode==='en'?t('英文版','英文版','English print'):t('日版','日版','Japanese print');
    const fixture=['i6','i17','i2'].includes(item.id);
    const bound=fixture||!!(item.setCode&&item.printLanguage&&['ja','en'].includes(item.printLanguage));
    const source=manual?t('人工图优先','人工圖優先','Manual image active'):t('自动图','自動圖','Automatic image');
    const close=t('关闭','關閉','Close');
    body.innerHTML=`<section id="front-editor" style="display:grid;gap:14px;font-size:.86rem;line-height:1.5;overflow-wrap:anywhere">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="font-size:1.08rem;margin:0">${heading}</h2>
      <select id="front-side" data-pv-select-raw="1" class="luka-select" aria-label="${t('图片面别','圖片面別','Image side')}" style="margin-left:auto;width:auto">
        <option value="front">${t('正面','正面','Front')}</option><option value="back">${t('背面','背面','Back')}</option></select>
      <button id="front-close"  type="button" aria-label="${close}" class="luka-icon-btn">${D.ICONS.close}</button></div>
      <div><strong>${esc(item.title)}</strong><div style="color:#525252">${esc(item.sku)} · ${bound?language:t('印刷版待核','印刷版待核','Printing unverified')} · ${scope}</div></div>
      ${graded?`<div class="luka-form-grid"><label>${t('实物与证书','實物與證書','Copy and certificate')}
       <select id="front-copy" data-pv-select-raw="1" class="luka-select"><option value="">${copies?t('选择实物','選擇實物','Choose copy'):t('尚无实物证书','尚無實物證書','No verified copy')}</option>
       ${Array.from({length:copies},(_,i)=>`<option value="${i+1}">DEMO-0${i+1} · ${esc(glyph)} · ••••0${i+1}</option>`).join('')}</select></label>
       <span>${privacy}</span></div>`:''}
      <div class="luka-tonal-well" style="display:flex;gap:16px;align-items:center;padding:14px;flex-wrap:wrap">
        ${current?`<img data-active-front alt="${source}" src="${esc(current)}" style="width:105px;max-height:156px;object-fit:contain;border-radius:6px">`:''}
        <div style="display:grid;gap:7px;flex:1 1 176px;min-width:0">
          <strong>${present?source:graded&&!attachment?t('请先选择实物','請先選擇實物','Choose a copy first'):isBack?t('暂无已核准背图','暫無已核准背圖','No approved back image'):t('暂无已核准正图','暫無已核准正圖','No approved front image')}</strong><span>${present?keep:missingText}</span>
          ${manual?`<span>${auto?t('自动候选 v3 · 恢复须复核','自動候選 v3 · 恢復須複核','Auto v3 · Review required'):t('无有效自动候选','無有效自動候選','No valid automatic candidate')}</span>
            <button type="button" id="front-restore" class="luka-btn" style="justify-self:start">${claim}</button>`:''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><button id="front-choose" type="button" class="luka-btn">${replace}</button>
      <input id="front-file" type="file" hidden accept="image/png,image/jpeg,image/webp"><span id="front-draft" role="status"></span></div>
      <div class="luka-form-grid"><label>${t('图片来源与授权依据','圖片來源與授權依據','Source and permission reference')}
        <input id="front-source" class="luka-input" placeholder="${t('填写凭据编号','填寫憑據編號','Enter reference')}" autocomplete="off"></label></div>
      <div id="front-status" role="status"></div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <small style="flex:1;color:#525252">${t('仅本页演示，不上传原件。','僅本頁示範，不上傳原件。','Local demo. No file leaves this page.')}</small>
        <button class="luka-btn primary" type="button" id="front-send">${send}</button>
      </div></section>`;
    bd.classList.remove('hidden');body.scrollTop=0;
    const root=q('editor'),file=q('file'),draft=q('draft'),status=q('status');
    let seq=0,url='',busy=false;
    const key=()=>['TH',side,item.id,item.sku,item.printLanguage||languageCode,item.gradeEntity,item.gradeScore,revision,attachment].join('/');
    const clear=()=>{
      seq++;busy=false;
      if(url)URL.revokeObjectURL(url);url='';file.value='';draft.replaceChildren();draft.removeAttribute('data-error');draft.removeAttribute('data-draft');
    };
    const cleanup=new MutationObserver(()=>{
      if(!bd.classList.contains('hidden')&&root.isConnected)return;
      cleanup.disconnect();stopSession();clear();if(root.isConnected)body.replaceChildren();
    });
    cleanup.observe(bd,{attributes:true,attributeFilter:['class']});cleanup.observe(body,{childList:true});
    const stopSession=startImageSession(state,root,()=>{
      stopSession();clear();if(root.isConnected){bd.classList.add('hidden');body.replaceChildren();}
    });
    function update(){
      const pending=requests.get(key());
      const canUse=canReviewImages(state)&&bound&&(!graded||q('copy').value)&&!pending;
      q('choose').disabled=q('source').disabled=!canUse||busy;
      q('send').disabled=!canUse||busy||!url||!q('source').value.trim();
      if(q('restore'))q('restore').disabled=!canUse||!auto||busy||!!url;
      status.removeAttribute('data-pending');
      if(pending){
        status.dataset.pending=pending;
        status.textContent=(pending==='restore'?t('恢复自动图待审','恢復自動圖待審','Automatic image request pending'):t('人工图待审','人工圖待審','Manual image pending'))+' · '+t('请等待复核，无需重复提交','請等待複核，無需重複提交','Await review. No further submission needed.');
      }else status.textContent=!bound?t('请先核实印刷版','請先核實印刷版','Verify the printing first'):policy;
    }
    function request(type) {
      update();
      if(q(type==='restore'?'restore':'send').disabled)return;
      requests.set(key(),type);clear();q('source').value='';update();
    }
    q('side').value=side;
    q('side').onchange=()=>{
      const next=q('side').value;stopSession();cleanup.disconnect();clear();
      frontDialog(state,item,mode,next,selection);q('side').focus();
    };
    q('close').onclick=()=>bd.classList.add('hidden');
    if(graded){
      q('copy').value=selection;
      q('copy').onchange=()=>{
        const next=q('copy').value;stopSession();cleanup.disconnect();clear();
        frontDialog(state,item,mode,side,next);q('copy').focus();
      };
    }
    q('choose').onclick=()=>file.click();
    q('source').oninput=update;
    q('send').onclick=()=>request('upload');
    if(q('restore'))q('restore').onclick=()=>request('restore');
    file.onchange=async()=>{
      const f=file.files[0];if(!f||!canReviewImages(state)||q('choose').disabled)return;
      clear();const ticket=seq;
      const candidate=URL.createObjectURL(f);busy=true;update();
      try{
        if(!['image/jpeg','image/png','image/webp'].includes(f.type))throw Error();
        const image=new Image();image.src=candidate;await image.decode();
        if(seq!==ticket||!root.isConnected||!canReviewImages(state))return;
        url=candidate;draft.setAttribute('data-draft','');
        if(graded)draft.textContent=t('已选原件，待脱敏复核','已選原件，待脫敏複核','Selected. Redaction review pending.');
        else {
          draft.style.cssText='display:block;flex:1 0 100%;width:100%;min-width:0';
          const front=!missing&&(item.rawArt||item.img);
          compareImageVersions(draft,t,!!front,(stage,next)=>{
            if(!canReviewImages(state)||seq!==ticket)return;
            if(!front&&isBack){
              image.style.cssText='width:96px;max-height:140px;object-fit:contain';image.alt=replace;stage.replaceChildren(image);
              return;
            }
            privateStage(stage,t,{...item,standardPreview:true,condition:'RAW_NM',slots:1,
              rawArt:!isBack&&next?url:front},isBack&&next?url:'');
          });
          draft.prepend(document.createTextNode(pendingText(t)));
        }
      }catch{
        if(seq===ticket){draft.setAttribute('data-error','');draft.textContent=t('文件不可用，请重选图片','檔案不可用，請重選圖片','Invalid image. Choose another.');}
      }finally{
        if(url!==candidate)URL.revokeObjectURL(candidate);
        if(seq===ticket){busy=false;update();}
      }
    };
    update();
  }
  function bindFront(mount,state) {
    for(const btn of mount.querySelectorAll('[data-single-front]')){
      btn.onclick=()=>{
        const it=D.POOL_ITEMS.find(x=>x.id===btn.dataset.singleFront);
        frontDialog(state,it,state.frontDemo?.[it.id]||'');
      };
    }
    if(state.frontOpened)return;
    state.frontOpened=true;
    const mode=new URLSearchParams(location.search).get('frontCase');
    if(!['raw','slab','missing','slabMissing','manual','slabManual','none'].includes(mode))return;
    const id=mode.startsWith('slab')?'i17':'i6';
    state.frontDemo={[id]:mode};
    const opener=mount.querySelector('[data-single-front="'+id+'"]');
    if(opener){
      opener.closest('details').open=true;opener.click();
      if(new URLSearchParams(location.search).get('face')==='back'){
        const side=document.getElementById('front-side');
        if(side){side.value='back';side.onchange();}
      }
    }
  }


  // Keep the sample review and catalog in sync without modifying the published player fixtures.
  function priceRow(it) {
    const engine=window.PV_PRICE_REVIEW,old=it.valRM;
    const quote=LP_QUOTES.review(it),next=quote?.baht??null;
    const mode=engine.block([it]) || (it.crashPaused?'crash':it.surgePaused?'future':
      it.disabledForGacha||it.reviewRequired||!LP_QUOTES.stockLine(it)?'invalid':it.id==='i8'?'expired':'');
    const kind=mode || (it.manualLock?'locked':!quote?'missing':
      ['i17','i1'].includes(it.id)?'pending':engine.band(old,old,old,next,it.supplyMode==='PREORDER_QUOTA'));
    const stamp=JSON.stringify([it.sku,it.identityKey,it.gradeLabel,it.revision,it.manualLock,it.supplyMode,kind,old,quote]);
    return {id:it.id,old,next,quote,kind,title:it.title,item:it,status:'',rev:1,stamp};
  }
  function priceQueue(state) {
    const old=state.thQueue||[];
    const ids=old.length?old.map(x=>x.id):['i17','i3','i18','i4','i5','i1','i8','i11'];
    state.thQueue=ids.map(id=>D.POOL_ITEMS.find(it=>it.id===id)).filter(Boolean).map(it=>{
      const current=priceRow(it),previous=old.find(x=>x.id===it.id);
      return previous?.stamp===current.stamp&&previous.item===it?previous:current;
    });
    return state.thQueue;
  }
  function pausedFor(it) {
    const kind=priceRow(it).kind;
    return ['expired','future','crash','invalid','mismatch','revoked'].includes(kind)?kind:'';
  }
  function catalogFlags(it) {
    const fl=flagsOf(it),stop=pausedFor(it);
    return {...fl,expired:!!stop,crash:fl.crash||stop==='crash',surge:fl.surge||stop==='future'};
  }
  function renderStockPage(state) {
    const gsText=skuText(state);
    const access=window.LP_ACCESS();
    if(state.adminView==='ful-warehouse')return `<div class="luka-page-head" data-no-i18n="1">
      <div><h1>${gsText('主仓作业','主倉作業','Warehouse')}</h1><p>${gsText('泰国 · 到货与库位','泰國 · 到貨與庫位','Thailand · Receiving and locations')}</p></div>
      <div class="wh-links">
        ${access.stock?`<button type="button" class="luka-btn" id="go-catalog">${gsText('查看卡牌库','查看卡牌庫','Card catalog')}</button>`:''}
        <button type="button" class="luka-btn" id="wms-csv-demo-btn" data-no-i18n="1">${gsText('CSV 批量补货','CSV 批次補貨','Receive stock from CSV')}</button>
      </div>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <section id="lp-arrival" class="luka-card" data-no-i18n="1"></section>
    `;
    const catalog=window.LP_CATALOG(state,gsText,D,catalogFlags);
    const {counts,list,filt}=catalog;
    return `<div class="luka-page-head">
      <div>
        <h1 data-no-i18n="1">${gsText('卡牌库','卡牌庫','Card inventory')}</h1>
        <p data-no-i18n="1">${gsText('商品资料、图片与核价','商品資料、圖片與核價','Products, images and pricing')}</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button type="button" class="luka-btn" id="ora-crawl-btn" data-no-i18n="1">${gsText('抓取最新 TCG 行情','抓取最新 TCG 行情','Fetch TCG prices')}</button>
        <button type="button" class="luka-btn primary" id="gs-create" data-no-i18n="1">${gsText('新增商品','新增商品','Add product')}</button>
        <button type="button" class="luka-btn" id="catalog-csv" data-no-i18n="1">${gsText('CSV 匹配商品','CSV 比對商品','Match CSV products')}</button>
        <button type="button" class="luka-btn" id="gs-pending" style="${state.standardApplications?.length?'':'display:none'}" data-no-i18n="1">${gsText('商品待审','商品待審','Pending products')}</button>
        <button type="button" class="luka-btn" id="ora-review" data-no-i18n="1">${gsText('核价待办','核價待辦','Price reviews')}</button>
        ${access.warehouse?`<button type="button" id="go-warehouse" class="luka-btn" data-no-i18n="1">${gsText('主仓作业','主倉作業','Warehouse')}</button>`:''}
        <details class="lp-tools"><summary data-no-i18n="1">${gsText('行情测试','行情測試','Price scenarios')}</summary><div>
      
        <button type="button" class="luka-btn sm" id="ora-sim-crash" data-no-i18n="1">${gsText('模拟暴跌 -42% 熔断','模擬暴跌 -42% 熔斷','Test 42% drop')}</button>
        <button type="button" class="luka-btn sm" id="ora-sim-surge" data-no-i18n="1">${gsText('模拟先挂暴涨 +35% 停入池','模擬先掛暴漲 +35% 停入池','Test 35% rise')}</button></div></details>
      </div>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}

    <div class="luka-alert-bar" role="group" aria-label="4 项可点击异常筛选条">
      <button type="button" class="luka-alert-chip is-red ${filt === 'crash' ? 'active' : ''}" data-stk-filt="crash"><span data-no-i18n="1">${gsText('暴跌熔断','暴跌熔斷','Price drop alert')}</span><strong class="num">${counts.crash}</strong></button>
      <button type="button" class="luka-alert-chip is-orange ${filt === 'surge' ? 'active' : ''}" data-stk-filt="surge"><span data-no-i18n="1">${gsText('先挂暴涨停入池 (+30%)','先掛暴漲停入池 (+30%)','Preorders on hold (+30%)')}</span><strong class="num">${counts.surge}</strong></button>
      <button type="button" class="luka-alert-chip is-amber ${filt === 'low' ? 'active' : ''}" data-stk-filt="low"><span data-no-i18n="1">${gsText('现货不超过 5 张','現貨不超過 5 張','5 cards or fewer')}</span><strong class="num">${counts.low}</strong></button>
      <button type="button" class="luka-alert-chip is-blue ${filt === 'aged' ? 'active' : ''}" data-stk-filt="aged"><span data-no-i18n="1">${gsText('手工价超过 7 天待复核','手動價超過 7 天待複核','Recheck manual prices over 7 days old')}</span><strong class="num">${counts.aged}</strong></button>
    </div>

    <div class="luka-card">
      ${catalog.toolbar()}
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>货号与预览</th><th>卡牌名称与行情源</th><th>供货方式、成本或预算上限</th><th style="text-align:right">当前 FMV</th><th style="text-align:right">可用供给</th><th>状态</th><th>运维操作</th></tr></thead>
        <tbody>${list.map(function (it) {
          if(it.ref)return catalog.incoming(it);
          const isPre = it.supplyMode === 'PREORDER_QUOTA', fl = flagsOf(it);
          const avail = isPre ? Math.max(0, (it.futuresQuota || 0) - (it.futuresHeld || 0)) : (it.stockQty || 0);
          if(window.PV_PRICE_REVIEW.standard(it)){
            return `<tr data-supply-row="${D.esc(it.id)}"><td>${SL.renderPrizeArt(it,'sz-mini')} ${D.esc(it.sku)}</td>
              <td><strong>${D.esc(it.title)}</strong><div>${gsText('人工标品价','人工標品價','Manual price')}</div></td>
              <td>${catalog.names[it.supplyMode]||'—'}</td>
              <td style="text-align:right">฿${it.valRM.toFixed(2)}</td><td style="text-align:right">${avail}</td>
              <td>${gsText('已核准','已核准','Approved')}</td>
              <td><button type="button" class="luka-btn sm" data-sku-front="${D.esc(it.id)}">${gsText('管理图片','管理圖片','Manage images')}</button></td></tr>`;
          }
          const stop=pausedFor(it);
          const stBadge = stop==='expired'?`<span data-no-i18n="1" class="l-badge red">${gsText('核准已过期 · 停抽','核准已過期 · 停抽','Approval expired · Draws paused')}</span>`:
            stop&& !['future','crash'].includes(stop)?`<span data-no-i18n="1" class="l-badge red">${gsText('待核实 · 停抽','待核實 · 停抽','Checking · Draws paused')}</span>`:
            stop==='crash'?'<span class="l-badge red">暴跌熔断</span>':stop==='future'?'<span class="l-badge red">先挂暴涨停池</span>':fl.crash ? '<span class="l-badge red">暴跌熔断</span>' : fl.surge ? '<span class="l-badge orange">先挂暴涨停池</span>' : it.disabledForGacha ? '<span class="l-badge red">已停池</span>' : fl.aged ? '<span class="l-badge blue">手工价 &gt;7d</span>' : fl.low ? '<span class="l-badge amber">库存低 · 停抽</span>' : it.reviewRequired ? '<span class="l-badge amber">待复核</span>' : '<span class="l-badge green">在线可抽</span>';
          return `<tr data-supply-row="${D.esc(it.id)}">
            <td style="white-space:nowrap"><div style="display:flex;align-items:center;gap:8px">${SL.renderPrizeArt(it, 'sz-mini')}<span class="mono" style="font-size:0.76rem;white-space:nowrap">${D.esc(it.sku || it.id)}</span></div></td>
            <td><strong>${D.esc(it.title)}</strong><div style="font-size:var(--ui-caption, 12px);color:#525252">${[it.year, it.setCode, it.cardRarity].filter(Boolean).length ? D.esc([it.year, it.setCode, it.cardRarity].filter(Boolean).join(' · ')) + ' · ' : ''}${D.esc(LP_QUOTES.published(it,gsText))} · ${D.esc(it.lastPriceAt || '—')}</div></td>
            <td><span class="l-badge ${isPre ? 'blue' : 'green'}">${isPre ? '先挂后采' : '现货'}</span><div class="num luka-num-nowrap" style="font-size:0.75rem;color:#404040;margin-top:2px">${isPre ? '预算上限 ' + bahtSample(it.cMaxRM || 0) : '单位成本 ' + bahtSample(it.unitCostRM || 0) + ' · ' + D.esc((it.bin || '主仓').replace(/^KL-/,''))}</div></td>
            <td class="num luka-num-nowrap" style="text-align:right"><strong>${bahtSample(it.valRM)}</strong></td>
            <td class="num" style="text-align:right">${isPre ? `${avail} / ${it.futuresQuota || 0} (占 ${it.futuresHeld || 0})` : `${avail} 张`}</td>
            <td>${stBadge}</td>
            <td style="white-space:nowrap"><div style="display:inline-flex;gap:5px;align-items:center">
              <button type="button" class="luka-btn sm ${it.manualLock ? 'primary' : ''}" data-ora-lock="${it.id}">${it.manualLock ? '已锁价' : '核价'}</button>
              <details class="luka-more-menu">
                <summary class="luka-btn sm">更多 ▾</summary>
                <div class="luka-more-pop">
                  ${isPre&&access.warehouse?`<button type="button" class="luka-more-item" data-quota="${D.esc(it.id)}">${gsText('先挂配额','先掛配額','Procurement quota')}</button>`:''}
                  ${access.warehouse&&window.LP_EXISTING.docs.some(x=>x.item===it.id)?`<button type="button" class="luka-more-item" data-receive="${D.esc(it.sku)}" ${catalog.blocked(it.sku)?'disabled':''}>${gsText('登记到货','登記到貨','Receive')}</button>`:''}
                  <button type="button" class="luka-more-item" data-single-front="${D.esc(it.id)}">${gsText('正背面管理','正背面管理','Card images')}</button>
                  <button type="button" class="luka-more-item" data-ora-toggle="${it.id}" ${stop?'disabled data-no-i18n="1"':''}>${stop?gsText('停抽待复核','停抽待複核','Paused for review'):fl.low ? '待补货' : it.disabledForGacha || it.reviewRequired ? '复核恢复' : '停池下线'}</button>
                  ${access.warehouse && !isPre && avail > 0 ? `<button type="button" class="luka-more-item" disabled data-stk-dmg="${it.id}">${gsText('核损未开放 · 须先核单和审批','核損未開放 · 須先核單和審批','Write-off paused • review required')}</button>` : ''}
                </div>
              </details>
            </div></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }
  function parseCsvAndImport(input) {
    // Read-only preview. Only the reviewed receipt dialog can commit a batch.
    const ok=window.LP_EXISTING.validate(input);
    return {ok,count:0,items:[],errors:ok?[]:['请核对已建货号、到货凭据与原批规格。']};
  }
  function bindEvents(mount, state, rerender) {
    const arrival=mount.querySelector('#lp-arrival');
    if(!mount.querySelector('#gs-create')&&!arrival)return;
    const links=window.LP_LINKS(mount,state,rerender);
    bindSku(mount,state);
    if(!arrival)LP_MATCH.refresh(state,skuText(state));
    bindFront(mount,state);
    if(arrival){
      window.LP_RECEIVE(arrival,state,skuText(state),links,rerender);
      return;
    }
    mount.querySelectorAll('[data-stk-filt]').forEach(function (b) { b.addEventListener('click', function () { const next = b.getAttribute('data-stk-filt'); state.stockFilter = (state.stockFilter === next && next !== 'all') ? 'all' : next; rerender(); }); });
    const sIn = document.getElementById('stk-search-in');
    if (sIn) sIn.addEventListener('input', function (e) { state.stockQuery = e.target.value; rerender(); });
    const msg=skuText(state);
    mount.querySelectorAll('[data-quota]').forEach(b=>b.onclick=()=>{
      const item=D.POOL_ITEMS.find(it=>it.id===b.dataset.quota);
      if(item&&b.isConnected)window.LP_EXISTING.quota(state,msg,item);
    });
    const engine=window.PV_PRICE_REVIEW;
    const sell={
      pending:msg('普通待审 · 沿用原价','普通待審 · 沿用原價','Pending · Current price kept'),
      held:msg('现货暴涨 · 冻结原价','現貨暴漲 · 凍結原價','In stock · Price frozen'),
      future:msg('先挂暴涨 · 停抽','先掛暴漲 · 停抽','Preorder surge · Draws paused'),
      crash:msg('暴跌 · 停抽','暴跌 · 停抽','Price drop · Draws paused'),
      expired:msg('核准已过期 · 停抽','核准已過期 · 停抽','Approval expired · Draws paused'),
      night:msg('正常 · 夜间复算','正常 · 夜間複算','Normal · Nightly update'),
      missing:msg('缺报 · 沿用有效原价','缺報 · 沿用有效原價','No quote · Valid price kept'),
      locked:msg('人工锁价 · 仅供参考','人工鎖價 · 僅供參考','Locked · Reference only')
    };
    // Synthetic prices use whole baht in this local walkthrough. Never mutate the published pool.
    const queue=()=>priceQueue(state);
    function reviewDialog(rows) {
      const bd=document.getElementById('luka-dialog-backdrop'),body=document.getElementById('luka-dialog-body');
      const opener=document.activeElement;
      const stamp=rows.map(x=>x.rev);
      const fmt=n=>n===null?'—':'฿'+n.toLocaleString('en-US');
      const closeText=msg('关闭','關閉','Close'),applyText=msg('确认核价','確認核價','Confirm prices');
      const outcomes={risk:msg('待风险复核','待風險複核','Risk review required'),dual:msg('待双签','待雙簽','Two approvals required'),approved:msg('已核准 · 待发布','已核准 · 待發佈','Approved · Awaiting publication')};
      const headline=x=>x.kind==='pending'&&x.status?
        msg('在售仍按原价','在售仍按原價','Current price kept'):
        sell[x.kind]||msg('待核实 · 停抽','待核實 · 停抽','Checking · Draws paused');
      const decision=x=>!x.status?'':outcomes[x.status]+' · '+
        (x.status==='approved'?msg('核准金额','核准金額','Approved amount'):msg('拟批','擬批','Proposed'))+
        ' ฿'+Number(x.proposed).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
      body.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between"><h2 style="margin:0;font-size:1.08rem">${msg('核价待办 · 泰国站','核價待辦 · 泰國站','Price reviews · Thailand')}</h2><button type="button" class="luka-icon-btn" aria-label="${closeText}" id="ora-x">${D.ICONS.close}</button></div>
      <p style="font-size:.82rem">${msg('较上次核准价涨跌 ≥30%，或较 72 小时高点跌 ≥40%、低点涨 ≥50% 时触发保护。','較上次核准價漲跌 ≥30%，或較 72 小時高點跌 ≥40%、低點漲 ≥50% 時觸發保護。','Protection starts at ±30% from the approved price, 40% below the 72-hour high or 50% above the 72-hour low.')}</p>
      <div style="max-height:52vh;overflow:auto" tabindex="0" aria-label="${msg('待审条目','待審項目','Review items')}">
      ${rows.map((x,i)=>{
        const choice=!!x.quote&&!x.item.manualLock&&['pending','crash','held','future','expired'].includes(x.kind)&&!x.status;
        const change=x.next==null?msg('暂无报价','暫無報價','No quote'):((x.next>x.old?'+':'')+((x.next-x.old)*100/x.old).toFixed(1)+'%');
        return `<div style="border-top:1px solid #e5e7eb;padding:10px 0;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;flex:1 1 240px;min-width:0">
        <input type="checkbox" data-price-id="${x.id}" ${choice?'':'disabled'}>
        <span style="font-size:.84rem"><strong>${D.esc(x.title)}</strong><br>${msg('原价','原價','Approved')} ${fmt(x.old)} · ${msg('参考','參考','Reference')} ${fmt(x.next)} · ${change}<br>${x.next===null?'':D.esc(LP_QUOTES.details(x.quote,msg))+'<br>'}<span data-rule="${i}" class="l-badge ${pausedFor(x.item)?'red':x.kind==='held'?'orange':'blue'}">${headline(x)}</span></span></label>
        ${choice?`<label style="font-size:.8rem">${msg('拟批','擬批','Proposed')} ฿ <input class="luka-input" style="width:90px" inputmode="decimal" data-amount="${i}" value="${x.next}" aria-label="${D.esc(x.title)} ${msg('拟批泰铢','擬批泰銖','Proposed THB')}"></label>`:''}
        <span data-result="${i}" style="font-size:.8rem" role="status">${D.esc(decision(x))}</span></div>`;
      }).join('')}</div>
      <p id="ora-note" style="font-size:.8rem" role="status">${msg('核价不直接改动在售包。风险停抽须另行解封。','核價不直接改動在售包。風險停抽須另行解封。','Price approval leaves live packs unchanged. Resume draws separately.')}</p>
      <div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="luka-btn" id="ora-cancel">${closeText}</button><button class="luka-btn primary" type="button" id="ora-apply" disabled>${applyText}</button></div>`;
      bd.classList.remove('hidden');
      const find=id=>body.querySelector(id),apply=find('#ora-apply');
      function close(){bd.classList.add('hidden');body.onkeydown=null;opener?.focus();}
      find('#ora-x').onclick=find('#ora-cancel').onclick=close;
      body.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();close();}};
      const boxes=[...body.querySelectorAll('[data-price-id]')];
      const refresh=()=>{const n=boxes.filter(x=>x.checked&&!x.disabled).length;apply.disabled=!n;apply.textContent=n?applyText+' ('+n+')':applyText;};
      boxes.forEach(x=>x.onchange=refresh);
      apply.onclick=()=>{
        boxes.forEach((box,i)=>{
          if(!box.checked||box.disabled)return;
          const x=rows[i],input=find('[data-amount="'+i+'"]'),v=input.value.trim(),result=find('[data-result="'+i+'"]');
          if(!/^(?:0|[1-9][0-9]{0,7})(?:[.][0-9]{1,2})?$/.test(v)||Number(v)<=0){result.textContent=msg('请输入有效金额','請輸入有效金額','Enter a valid amount');return;}
          const current=D.POOL_ITEMS.find(it=>it.id===x.id);
          if(stamp[i]!==x.rev||current!==x.item||current.manualLock||x.stamp!==priceRow(current).stamp){input.disabled=true;result.textContent=msg('版本已变化，请重新打开','版本已變更，請重新開啟','The version changed. Reopen this review.');box.checked=false;box.disabled=true;return;}
          const proposed=engine.band(x.old*100,x.old*100,x.old*100,Math.round(Number(v)*100),x.kind==='future');
          x.status=['held','future','crash'].includes(x.kind)||proposed!=='night'?'risk':x.id==='i1'?'dual':'approved';
          x.proposed=v;x.rev++;result.textContent=decision(x);find('[data-rule="'+i+'"]').textContent=headline(x);
          input.disabled=true;box.checked=false;box.disabled=true;
        });
        refresh();find('#ora-note').textContent=msg('已按行处理。在售版本未变，停抽未解除。','已按行處理。在售版本未變，停抽未解除。','Reviewed individually. Live versions and draw restrictions remain unchanged.');
      };
      find('#ora-x').focus();
    }
    document.getElementById('ora-review').onclick=()=>reviewDialog(queue());
    document.getElementById('ora-crawl-btn').onclick=()=>{
      queue();state.opsToastType='info'; state.opsToast=msg('已重读示例行情。例外请查看核价待办。','已重讀示範行情。例外請查看核價待辦。','Sample quotes reloaded. See price reviews for exceptions.');rerender();
    };
    function simulate(kind) {
      const row=queue().find(x=>x.kind===kind);
      engine.reviews.set(row.id,kind);
      state.opsToastType='err';state.opsToast=row.title+' · '+sell[kind]+'，已成交权益不变。';rerender();
    }
    document.getElementById('ora-sim-crash').onclick=()=>simulate('crash');
    document.getElementById('ora-sim-surge').onclick=()=>simulate('future');
    mount.querySelectorAll('[data-ora-lock]').forEach(btn=>btn.onclick=()=>{
      const it=D.POOL_ITEMS.find(x=>x.id===btn.dataset.oraLock);
      let row=queue().find(x=>x.id===it.id);
      if(!row){row=priceRow(it);queue().push(row);}
      reviewDialog([row]);
    });
    mount.querySelectorAll('[data-ora-toggle]').forEach(function (b) { b.addEventListener('click', function () { const it = D.POOL_ITEMS.find(function (x) { return x.id === b.getAttribute('data-ora-toggle'); }); if (it) {
        if(pausedFor(it)||it.crashPaused||it.surgePaused){state.opsToastType='err';state.opsToast='须单独复核解封。';rerender();return;}
        if (flagsOf(it).low) { state.opsToastType='error'; state.opsToast='库存不超过 5 张，补货后再复核。'; rerender(); return; }
        it.disabledForGacha = !(it.disabledForGacha || it.reviewRequired); it.reviewRequired = false; if (!it.disabledForGacha) { it.crashPaused = false; it.surgePaused = false; } const paused = invalidateAutoBandCaches(); state.opsToastType = paused.length ? 'err' : ''; state.opsToast = `${it.title} 已${it.disabledForGacha ? '停池下线' : '审核恢复入池'}并刷新未发布草稿卡包；已发布快照保留。${paused.length ? ` 其中 ${paused.length} 款卡包跌破净毛利红线 (<5.5%) 已自动暂停上架：${paused.join('、')}。` : ''}`; rerender(); } }); });
    // No TH write-off policy has been approved for this fixture.
  }

  return { renderStockPage: renderStockPage, bindEvents: bindEvents, parseCsvAndImport: parseCsvAndImport };
})();

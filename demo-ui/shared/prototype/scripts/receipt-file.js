// Preview numbers belong to the TH warehouse, independent of printed catalogue codes.
// A file can reference a line, but never provides its own price, currency or posting identity.
window.LP_RECEIPT_FILE=({root,state,t,allowed,products,invoices,bins,rerender})=>{
  if(!allowed()||!LP_ACCESS().warehouse)return;
  const bd=document.getElementById('luka-dialog-backdrop'),body=document.getElementById('luka-dialog-body');
  const trigger=document.getElementById('wms-csv-demo-btn'),book=state.receiptBook;
  const q=id=>body.querySelector('#'+id),esc=PV_DATA.esc;
  const header='sku,mode,qty,cost,cMax,bin,cert,note';
  const example='61016,IN_VAULT,1,1180,,C03,61940288,"TH-086"\r\n61009,IN_VAULT,4,24.00,,C03,,TH-087';
  const enabled=()=>allowed()&&LP_ACCESS().warehouse&&state.adminView==='ful-warehouse'&&
    root.isConnected&&trigger?.isConnected&&book===state.receiptBook&&state.receiving?.draft.screen==='search';
  if(!enabled())return;
  function pending(){
    const ids=state.receiptPending;
    if(!ids)return;
    bd.classList.remove('hidden');
    body.innerHTML=`<section class="np-panel lp-file" data-no-i18n="1"><h2>${t('回执待查','回執待查','Receipt pending')}</h2>
      <p>${esc(ids.join(' / '))}</p><p>${t('发出后连接中断，请查原单，不要重传。','送出後連線中斷，請查原單，請勿重傳。','Connection lost after submission. Check the original batch without uploading again.')}</p>
      <button class="luka-btn primary" id="wms-csv-query">${t('查原单','查原單','Check original batch')}</button></section>`;
    q('wms-csv-query').focus();
    q('wms-csv-query').onclick=()=>{
      if(!enabled()||!ids.every(id=>book[id]?.screen==='done'))return;
      delete state.receiptPending;
      body.innerHTML=`<section class="np-panel lp-file" data-no-i18n="1"><h2>${t('已入库','已入庫','Received')}</h2>
        <p>${esc(ids.join(' / '))}</p><button class="luka-btn primary" id="wms-csv-done">${t('完成','完成','Done')}</button></section>`;
      q('wms-csv-done').onclick=()=>{close();rerender()};q('wms-csv-done').focus();
    };
  }
  if(state.receiptPending)return pending();
  body.innerHTML=`<section class="np-panel lp-file" data-no-i18n="1">
    <div class="np-head"><h2 id="receive-csv-title" tabindex="-1">${t('CSV 批量补货','CSV 批次補貨','Receive stock from CSV')}</h2></div>
    <p>${t('只收已有货号。逐行核对到货单、数量和库位，确认后整批入库。','只收已有貨號。逐行核對到貨單、數量和庫位，確認後整批入庫。','Existing SKUs only. Check the receipt, quantity and location for each row before posting the batch.')}</p>
    <div class="csv-picker"></div>
    <details><summary>${t('找不到货号？','找不到貨號？','Missing an SKU?')}</summary><p>${t('请在卡牌库匹配商品。这里填数字货号，单位成本按到货单原币，证号保留开头的零。先挂额度另审。','請在卡牌庫比對商品。這裡填數字貨號，單位成本按到貨單原幣，證號保留開頭的零。先掛額度另審。','Find the numeric SKU in Card catalog. Use the invoice currency and retain leading zeros on certificates. Quotas are reviewed separately.')}</p><code>${header}</code></details>
    <div id="lp-csv-state" role="status"></div><div id="csv-issue" role="alert"></div>
    <label><input type="checkbox" id="wms-csv-lost">${t('演示提交后断线','示範送出後斷線','Simulate a lost receipt')}</label>
    <div class="np-actions"><button class="luka-btn" id="wms-csv-x">${t('取消','取消','Cancel')}</button>
    <button class="luka-btn primary" id="wms-csv-commit" disabled>${t('确认入库','確認入庫','Confirm receipt')}</button></div></section>`;
  bd.classList.remove('hidden');body.scrollTop=0;q('receive-csv-title').focus();
  const btn=q('wms-csv-commit'),panel=q('lp-csv-state'),notice=q('csv-issue');
  let input=[],accepted='';
  function reset(){btn.disabled=true;accepted='';input=[];notice.textContent=''}
  function close(){bd.classList.add('hidden');body.replaceChildren();trigger.focus()}
  q('wms-csv-x').onclick=close;
  const inMinor=(s,cur)=>{
    if(!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(s)||s.length>20)return -1;
    const [whole,fraction='']=s.split('.');
    if(cur==='JPY'&&fraction)return -1;
    const n=Number(cur==='JPY'?whole:whole+fraction.padEnd(2,'0'));
    return Number.isSafeInteger(n)&&n>0?n:-1;
  };
  const already=t('已登记，请核对原单','已登記，請核對原單','Already received. Check original');
  function inspect(){
    const lineIds=new Set(),certs=new Set();
    return input.map(row=>{
      const fail=msg=>({line:row.start,msg});
      if(row.mode!=='IN_VAULT')return fail(t('仅收现货。先挂请在货号旁申请配额。','僅收現貨。先掛請在貨號旁申請配額。','Stock only. Request a quota from the SKU row.'));
      const onFile=products.filter(p=>(p.source?.number||p.id)===row.sku);
      if(onFile.length!==1||!/^[1-9]\d*$/.test(row.sku))return fail(t('数字货号未匹配。请到卡牌库核对。','數字貨號未匹配。請到卡牌庫核對。','Check the numeric SKU in Card catalog.'));
      const p=onFile[0],source=p.source;
      if(!p.approved||source&&!LP_EXISTING.isCurrent(source))return fail(t('请先核对图版与核准价。','請先核對圖版與核准價。','Check images and the approved price.'));
      const available=invoices[p.id]||[];
      const hints=String(row.note||'').normalize('NFKC').toUpperCase().match(/\b[A-Z]{2,5}-\d{3,}\b/g)||[];
      const exact=available.filter(([doc,qty,cur,minor])=>hints.every(s=>s===doc)&&row.qty===String(qty)&&!row.cMax&&inMinor(row.cost,cur)===minor);
      if(exact.length!==1)return fail(t('到货单无法唯一匹配，请核对数量和原币单位成本。','到貨單無法唯一比對，請核對數量和原幣單位成本。','Check quantity and invoice unit cost. No unique receipt.'));
      const [doc,qty,cur,minor]=exact[0];
      if(book[doc])return fail(doc+' · '+already);
      if(lineIds.has(doc))return fail(doc+' · '+t('同一到货行重复','同一到貨列重複','Duplicate receipt line'));
      lineIds.add(doc);
      const bin=bins.locate(row.bin);
      if(!bin||!row.bin)return fail(t('请选择使用中的主仓库位。','請選擇使用中的主倉庫位。','Choose an active location.'));
      if(source?.master){
        if(!LP_EXISTING.certificate(source,row.cert,state)||certs.has(row.cert))
          return fail(t('请核对证号和已有记录。','請核對證號和已有紀錄。','Check the certificate against existing records.'));
        certs.add(row.cert);
      }else if(row.cert)return fail(t('此商品不填证号。','此商品不填證號。','Leave the certificate empty.'));
      const item=source&&PV_DATA.POOL_ITEMS.find(i=>i.id===source.item);
      return {line:row.start,doc,qty,cur,minor,price:item?item.valRM:p.approved,revision:item?.revision,front:item?.front_media_id,
        number:row.sku,product:p.id,title:p.title,grade:p.spec,loc:bin.code,binId:bin.id,version:bin.version,atReceipt:bin.name,cert:row.cert};
    });
  }
  const problem=t('请修正后重新选择文件。本批未入库。','請修正後重新選擇檔案。本批未入庫。','Correct the file and select it again. No stock was added.');
  const refresh=t('请重新核对权限、单据和库位，再预览。','請重新核對權限、單據和庫位，再預覽。','Check access, receipts and locations. Preview again.');
  function preview(rows){
    input=rows;
    if(!enabled()){reset();panel.textContent=refresh;return}
    const result=inspect();
    const valid=result.every(x=>!x.msg);
    panel.innerHTML=result.map(x=>{
      const line=t('第 '+x.line+' 行','第 '+x.line+' 行','Line '+x.line);
      if(x.msg)return `<div class="csv-line" data-match="draft"><div><strong>${line}</strong>${esc(x.msg)}</div></div>`;
      return `<div class="csv-line"><div><small>${line} · SKU ${esc(x.number)} · ${esc(x.doc)}</small>
        <strong>${esc(x.title)} × ${x.qty}</strong>
        <small>${esc(x.grade)} · ${esc(x.loc)} · ${t('单位成本','單位成本','Unit cost')} ${new Intl.NumberFormat('en-US',{style:'currency',currency:x.cur,currencyDisplay:'code'}).format(x.minor/(x.cur==='JPY'?1:100))}</small></div></div>`;
    }).join('');
    btn.disabled=!valid;
    notice.textContent=!valid?problem:'';
    if(valid)accepted=JSON.stringify(result);
  }
  LP_FILE.mount({body,t,header,example,name:'luckplay-receive',reset,receive:preview,
    reason:t('请用八列补货模板，选择 UTF-8 文件。','請用八欄補貨範本，選擇 UTF-8 檔案。','Use the eight-column UTF-8 receipt template.')});
  btn.onclick=()=>{
    if(!btn.isConnected||bd.classList.contains('hidden')||btn.disabled)return;
    btn.disabled=true;
    if(!enabled()||!accepted||!input.length){notice.textContent=refresh;return}
    const rows=inspect();
    if(rows.some(x=>x.msg)||JSON.stringify(rows)!==accepted){notice.textContent=refresh;return}
    const staged=Object.fromEntries(rows.map(x=>[x.doc,{doc:x.doc,screen:'done',query:'',product:x.product,qty:String(x.qty),
      cert:x.cert,rows:[{loc:x.loc,n:String(x.qty),binId:x.binId,version:x.version,atReceipt:x.atReceipt}]}]));
    Object.assign(book,staged);
    for(const code of new Set(rows.map(x=>x.loc)))bins.locate(code).version++;
    const refs=rows.map(x=>x.doc).join(' / ');
    if(q('wms-csv-lost').checked){state.receiptPending=rows.map(x=>x.doc);return pending()}
    state.opsToast=t('已入库','已入庫','Received')+' · '+refs;
    close();rerender();
  };
};

// D-067 – D-070. Local order summaries only. Confirming requests a review and never simulates a bank transfer.
window.PV_COMPENSATION=(function(){
  'use strict';
  const D=window.PV_DATA, esc=D.esc;
  const own=(o,s)=>o && s.surface==='player' && s.isAuthenticated && s.userUid && s.userUid===o.uid && s.site==='th'&&o.snapshotSite==='th';
  const money=v=>esc(D.fmtMoney(v,'th'));
  const R=window.PV_ORDER_REVIEW;
  const valid=(o,s)=>own(o,s) && o.shortageSummary &&
    ['cardRM','freightRM','insuranceRM'].every(k=>Number.isFinite(o.shortageSummary[k]) && o.shortageSummary[k]>=0);
  const quote=o=>JSON.stringify([o.uid,o.id,o.shortageSummary,o.compensationChoice,o.missingLines,o.frozenRefRM,o.liveMarketRM,o.paymentMethod,o.amountRM,o.boxChange]);
  const status=o=>o.accountReview?.status==='pending'?o.accountReview:null;
  const eligible=b=>window.PV_BANKS.MY_BANKS.some(entry=>['bank','ewallet'].includes(b.kind) &&
    entry.code===b.bankCode && b.kind===entry.kind && b.id && b.masked);
  const marked=b=>b.shortBank==='Touch \'n Go eWallet'?"Touch 'n Go":b.shortBank||b.bank;
  function render(o,s) {
    if(!valid(o,s))return null;
    const t=(...v)=>window.PV_VAULT_UI.pick(s,...v);
    const card=t('Card compensation','Pampasan kad','卡片赔付','卡片賠付');
    if(o.offer && o.compensationChoice!=='cash'){
      const pending=!!o.compensationChoice, swap=o.compensationChoice==='replacement';
      const action=R.action('ship-'+o.id,pending?t('View details','Lihat butiran','查看详情','查看詳情'):t('Choose','Pilih','选择方式','選擇方式'),!pending);
      const label=pending?(swap?t('Replacement','Penggantian','替代发货','替代寄出'):t('Account credit','Kredit akaun','等值积分','等值積分')):card;
      return {action,label,price:swap?'':money(o.shortageSummary.cardRM),state:pending?
        t('Requested','Diminta','已申请','已申請'):t('Action needed','Perlu tindakan','待选择','待選擇')};
    }
    const review=status(o), active=o.compensationChoice==='cash' && !review;
    const action=active?t('Check account','Semak akaun','核对账户','核對帳戶'):t('View details','Lihat butiran','查看详情','查看詳情');
    const state=review?t('Under review','Dalam semakan','待审核','待審核'):active?
      t('Action needed','Perlu tindakan','待确认','待確認'):t('Pending','Diproses','处理中','處理中');
    return {action:R.action('ship-'+o.id,action,active),state,label:card,price:money(o.shortageSummary.cardRM)};
  }
  function story(o,t) {
    const a=o.shortageSummary;
    const art=kind=>window.PV_PRIZE.image(kind,{decorative:true});
    const parcel=()=>art('DELIVERY'), voucher=()=>art('SHIPPING_VOUCHER');
    const boxes=n=>t(n===1?'1 box':n+' boxes',n+' kotak',n+' 箱',n+' 箱');
    const phrase=o.voucherReturn?.status==='pending'?t('Checking voucher return','','退券核对中','退券核對中'):{
      retained:t('Voucher still applied','Baucar kekal digunakan','运费券继续抵扣','運費券繼續抵扣'),
      returned:t('Original voucher','Baucar asal','退回原运费券','退回原運費券'),
      reissued:t('Replacement shipping voucher · Same value · 7 days','Nilai sama · 7 hari','补发同额运费券 · 有效 7 天','補發同額運費券 · 有效 7 天')
    }[a.voucher]||'';
    const cancel=t('Parcel cancelled','Bungkusan dibatalkan','整包取消','整包取消');
    const countMissing=o.missingLines?.length || 0;
    const original=countMissing===1?t('1 card unavailable','1 kad tiada stok','1 张缺货','1 張缺貨'):t('Original shipment','Penghantaran asal','原发货单','原發貨單');
    if(a.cancelled){
      if(!phrase)return `<p class="or-reason">${cancel}</p>`;
      const replace=a.voucher==='reissued';
      const outcome=replace?t('New voucher','Baucar ganti','补发运费券', '補發運費券'):phrase;
      const desc=replace?t('Voucher expired','Baucar tamat tempoh','原券已过期','原券已過期'):original;
      return R.change([parcel(),cancel,desc],[voucher(),outcome,replace?phrase:'']);
    }
    const start=o.boxChange?.oldBoxes, end=o.boxChange?.newBoxes;
    if(!end&&o.boxChange?.newUnits>0){
      const kept=t('Sealed items will still ship','','原封件照常发货','原封件照常發貨');
      return '<p class="or-reason">'+kept+' · '+money(o.boxChange.itemFeeRM)+(phrase?'<br>'+phrase:'')+'</p>';
    }
    if(!start || !end || start===end)return `<p class="or-reason">${phrase}</p>`;
    const count=o.boxChange.remainingCardCount;
    const retained=t(count===1?'1 card ships':count+' cards ship',count+' kad dihantar',count+' 张照常发货',count+' 張照常發貨');
    const stack=start===2?`<div class="or-stack">${parcel()}${parcel()}</div>`:parcel();
    return R.change([stack,boxes(start),original],[parcel(),boxes(end),retained]);
  }
  // The order remains unmodified until the player confirms one outcome.
  const parcelFor=o=>D.SHIPMENT_ROWS.find(p=>p.uid===o.uid && p.id===o.id);
  const terms=o=>JSON.stringify([quote(o),o.offer,parcelFor(o)]);
  function choiceSheet(o,state,step,warning){
    const t=(...v)=>window.PV_VAULT_UI.pick(state,...v);
    const offer=o.offer, value=money(o.shortageSummary.cardRM), pending=o.compensationChoice;
    const title=t('Out of stock','Stok habis','商品缺货','商品缺貨');
    const choose=t('Choose an option','Pilih cara','选择处理方式','選擇處理方式');
    const back=t('Back','Kembali','返回','返回');
    const canSwap=offer.replacement?.verified && offer.replacement.skuId===offer.skuId;
    const options={
      ...(canSwap?{replacement:[
        t('Equivalent card','Kad setara','等效替代','等效替代'),
        t('Same card and grade. Ships with your order.','Kad dan gred sama. Dihantar bersama pesanan.',
          '同款同评级，随原包裹发货','同款同評級，隨原包裹寄出')]}:{}),
      credit:[t('Account credit','Kredit akaun','等值积分','等值積分'),
        value+t(' · Like Sell Back balance',' · Seperti baki Jual Balik',' · 和卖回余额一样使用',' · 和賣回餘額一樣使用')],
      cash:[t('Cash payout','Bayaran tunai','现金赔付','現金賠付'),
        value+t(' · Bank or eWallet',' · Bank atau e-dompet',' · 银行卡或电子钱包',' · 銀行卡或電子錢包')]
    };
    const item=D.POOL_ITEMS.find(i=>i.id===offer.skuId && i.title===o.missingLines[0].title);
    const hero=`<div class="or-product">${item?`<span class="vl-art" aria-hidden="true">${window.PV_SLAB.renderPrizeArt(item,'sz-vault')}</span>`:''}
      <div><b>${esc(window.PV_VAULT_UI.playerTitle(o.missingLines[0],state.lang))}</b><small class="mono">${esc(o.id)}</small></div></div>`;
    const snapshot=terms(o);
    const unchanged=root=>root.isConnected && own(o,state) && !state.accountFrozen && D.ORDERS.includes(o) &&
      !o.compensationChoice && snapshot===terms(o) && parcelFor(o)?.status==='WAITING_BUY';
    const attrs=`data-compensation="${esc(o.id)}" data-comp-choice`;
    if(pending==='replacement'|| step.mode==='replacement' && canSwap){
      const [label,caption]=options.replacement || [title,''];
      const tip=t('Your original shipping and insurance stay the same.','Caj pos dan insurans kekal.',
        '运费和保价费不变。','運費和保價費不變。');
      return {title:label,attrs,body:hero+`<p class="or-note">${caption} · ${tip}</p>`+
          (pending?R.response(t('Replacement requested','Penggantian diminta','已申请替代，待处理','已申請替代，待處理')):''),
        actions:pending?'':R.button('data-comp-back',back,false)+R.button('data-comp-swap',t('Confirm replacement','Sahkan penggantian','确认替代','確認替代')),
        bind(root,update){
          if(pending)return;
          root.querySelector('[data-comp-back]').onclick=()=>{step.mode='';update(false);};
          root.querySelector('[data-comp-swap]').onclick=()=>{
            if(!unchanged(root)){step.mode=step.selected='';update();return;}
            if(!recordChoice(o,'replacement'))step.mode=step.selected='';
            update();
          };
        }};
    }
    const conflict=warning?R.response(t('Order updated. Review again.','Pesanan berubah. Semak semula.','订单有变，请重新选择。','訂單有變，請重新選擇。'),'blocked'):'';
    const blocked=state.accountFrozen || parcelFor(o)?.status!=='WAITING_BUY';
    if(blocked)return {title,attrs,body:hero+R.response(t('Order on hold','Pesanan ditahan','暂不能提交，请稍后核对。','暫不能提交，請稍後核對。'),'blocked')};
    const body=hero+conflict+`<fieldset class="or-options"><legend>${choose}</legend>${Object.entries(options).map(([k,[label,sub]])=>
      `<label><input type="radio" name="or-method" value="${k}" ${step.selected===k?'checked':''}><span><b>${label}</b>${sub}</span></label>`).join('')}</fieldset>`;
    return {title,attrs,body,actions:R.button('data-comp-next'+(step.selected && options[step.selected]?'':' disabled'),t('Continue','Teruskan','继续','繼續')),
      bind(root,update){
        const next=root.querySelector('[data-comp-next]');
        root.querySelector('.or-options').onchange=()=>{next.disabled=false;};
        next.onclick=()=>{
          const selected=root.querySelector('input:checked')?.value;
          if(!Object.hasOwn(options,selected) || !unchanged(root)){step.mode=step.selected='';update();return;}
          step.mode=step.selected=selected;
          step.snapshot=snapshot;
          update(false);
        };
      }};
  }
  const recordChoice=(o,mode)=>window.PV_SHIPPING_REFUNDS.choose(o,mode);

  function sheet(o,state,warning,step) {
    if(!valid(o,state) || !D.ORDERS.includes(o))return null;
    if(window.PV_SHIPPING_REFUNDS.expiredWhileChoosing(o)){
      step.mode=step.selected='';
      warning=true;
    }
    const a=o.shortageSummary;
    const t=(...v)=>window.PV_VAULT_UI.pick(state,...v);
    const choosing=o.offer && !o.compensationChoice;
    if(choosing && step.mode && step.snapshot!==terms(o)){step.selected=step.mode='';warning=true;}
    if((choosing && !['cash','credit'].includes(step.mode)) || o.compensationChoice==='replacement')return choiceSheet(o,state,step,warning);
    const credit=(o.compensationChoice||step.mode)==='credit';
    const back=choosing?R.button('data-comp-back',t('Back','Kembali','返回','返回'),false):'';
    const review=status(o), snapshot=quote(o), drift=review && review.quote!==snapshot;
    const title=t('Out-of-stock compensation','Pampasan kehabisan stok','缺货赔付','缺貨賠付');
    const fee=t('Luckplay covers all fees','Caj ditanggung Luckplay','手续费由平台承担','手續費由平台承擔');
    const charged=t('Refund to original method','Bayaran balik ke kaedah asal','另退至原支付方式','另退至原支付方式');
    const amount=credit?t('Credit value','Nilai kredit','积分价值','積分價值'):t('Card compensation','Pampasan kad','卡片赔款','卡片賠款');
    const refund=a.freightRM+a.insuranceRM>0?R.line(charged,money(a.freightRM+a.insuranceRM)):'';
    const history=(o.missingLines||[]).map(item=>`<b>${esc(window.PV_VAULT_UI.playerTitle(item,state.lang))}</b>`+
      R.line(t('Original FMV','FMV asal','原 FMV','原 FMV'),money(item.frozenRefRM))+
      R.line(t('Current FMV','FMV semasa','当前 FMV','目前 FMV'),money(item.liveMarketRM))).join('');
    const policy=t('We pay the higher FMV. Your deposit principal stays unchanged.',
      'Kami membayar FMV yang lebih tinggi. Baki deposit kekal.',
      '按较高 FMV 赔付，不冲抵充值本金。','按較高 FMV 賠付，不抵扣儲值本金。');
    const prior=(o.priorChoices||[]).map(e=>{
      const paid=e.kind==='replacement'?t('Replacement requested','Penggantian diminta','已申请替代','已申請替代'):
        e.kind==='credit'?t('Credit requested','Kredit diminta','已申请积分','已申請積分'):esc(e.account?.dest||'');
      return `<b>${esc(e.line.title)}</b>`+R.line(paid,e.kind==='replacement'?'':money(e.summary.cardRM))+
        (e.kind==='replacement'?'':R.line(charged,money(e.summary.freightRM+e.summary.insuranceRM)));
    }).join('');
    const voucherValue=o.voucherReturn?.originalFace??parcelFor(o)?.voucherFaceRM;
    const lines=[
      history, `<p>${policy}</p>`,
      R.line(t('Originally paid','Bayaran asal','原运费及保价实付','原運費及保價實付'),money(o.amountRM)),
      o.paymentMethod && R.line(t('Refund to','Dikembalikan ke','退款去向','退款去向'),esc(o.paymentMethod)),
      ['returned','reissued'].includes(a.voucher)&&voucherValue>0&&R.line(t('Voucher value','','运费券面额','運費券面額'),money(voucherValue)),
      a.freightRM>0 && R.line(t('Freight refund','Pulangan penghantaran','退运费','退運費'),money(a.freightRM)),
      R.line(t('Insurance refund','Pulangan insurans','退保价费','退保價費'),money(a.insuranceRM)),prior
    ].filter(Boolean).join('');
    const breakdown=R.details(t('Payment breakdown','Butiran bayaran','赔付与退款明细','賠付與退款明細'),lines,o.id);
    const kept=a.voucher==='retained' && o.boxChange?.oldBoxes!==o.boxChange?.newBoxes?
      `<p class="or-reason">${t('Voucher still applied','Baucar kekal digunakan','运费券继续抵扣','運費券繼續抵扣')}</p>`:'';
    const BK=window.PV_BANKS, marks=window.PV_BRAND_ICONS;
    const banks=BK.getBanks().filter(eligible).map(b=>({id:b.id,short:marked(b)+'  '+b.masked.replace(/^\*+/,'•••• '),
      full:BK.bankDest(b),code:b.bankCode,main:b.isDefault}));
    const chosen=banks.find(b=>b.main) || banks[0];
    const label=t('Payout account','Akaun penerima','赔款收至','賠款收至');
    const submit=t('Confirm account','Sahkan akaun','确认收款账户','確認收款帳戶');
    const manage=t('Link account','Pautkan akaun','绑定收款账户','綁定收款帳戶');
    let actions='', chooser='', feedback='';
    if(state.accountFrozen && !review && (choosing || o.compensationChoice==='cash')){
      feedback=R.response(t('Account on hold','Akaun ditahan','账户受限，暂不能提交','帳戶受限，暫不能提交'),'blocked');
    }else if(credit){
      chooser=`<p class="or-note">${t('Spend like your Sell Back balance. This is not a deposit.','Gunakan seperti baki Jual Balik. Kredit ini bukan deposit.','积分和卖回余额一样使用，不算充值。','積分和賣回餘額一樣使用，不算儲值。')}</p>`;
      if(choosing)actions=R.button('data-comp-credit',t('Confirm credit','Sahkan kredit','确认收取积分','確認收取積分'));
      else feedback=R.response(t('Credit requested','Kredit diminta','已申请积分，待处理','已申請積分，待處理'));
    }else if(drift){
      feedback=R.response(t('Order updated. We’re checking your original request.','Pesanan berubah. Permintaan asal sedang disemak.',
        '订单有变，原申请正在核对。','訂單有變，原申請正在核對。'),'blocked');
    }else if(review) {
      feedback=R.response(t('Under review','Dalam semakan','待审核','待審核')+' · '+esc(review.dest));
    }else if((o.compensationChoice==='cash'|| choosing) && !state.accountFrozen){
      if(chosen) {
        const options=banks.map(b=>`<option value="${esc(b.id)}" ${b===chosen?'selected':''}>${esc(b.short)}</option>`).join('');
        chooser=`<div class="or-bank"><span>${label}</span><div class="or-field">
          <span class="or-emblem" aria-hidden="true">${marks.renderBankLogo(chosen.code,24)}</span>
          <select data-comp-bank id="or-dest" class="field-select" aria-label="${label}">${options}</select></div></div>`;
        actions=R.button('data-comp-confirm',submit);
      } else actions=R.button('data-compensation-bind',manage);
      if(warning)feedback=R.response(t('Check the updated details.','Semak butiran terkini.','信息有变，请重新核对。','資訊有變，請重新核對。'),'blocked');
    }else feedback=R.response(t('Pending review','Dalam semakan','待核对','待核對'));
    const body=feedback+story(o,t)+kept+`<div class="or-amounts">${R.price(amount,money(a.cardRM),credit?'':fee)}${refund}${breakdown}</div>${chooser}`;
    actions=back+actions;
    return {title:credit?t('Account credit','Kredit akaun','等值积分','等值積分'):title,attrs:`data-compensation="${esc(o.id)}"`,actions,body,bind(root,update){
      const previous=root.querySelector('[data-comp-back]');
      if(previous)previous.onclick=()=>{step.mode='';update(false);};
      const request=root.querySelector('[data-comp-credit]');
      if(request)request.onclick=()=>{
        if(root.isConnected && own(o,state) && !state.accountFrozen && D.ORDERS.includes(o) && step.snapshot===terms(o))recordChoice(o,'credit');
        update();
      };
      const link=root.querySelector('[data-compensation-bind]');
      if(link)link.onclick=()=>{
        if(!root.isConnected || !own(o,state))return;
        const resume=()=>{if(own(o,state))update(false);};
        BK.openQuickBindBankModal(state,resume,resume,true);
      };
      const confirm=root.querySelector('[data-comp-confirm]');
      if(!confirm)return;
      const select=root.querySelector('[data-comp-bank]');
      const sync=()=>{
        const bank=banks.find(b=>b.id===select.value);
        if(!bank)return;
        root.querySelector('.or-emblem').innerHTML=marks.renderBankLogo(bank.code,24);
        select.setAttribute('aria-label',label+' '+bank.short);
        window.PV_SELECT?.sync(select);
      };
      select.onchange=sync;
      sync();
      confirm.onclick=()=>{
        if(!root.isConnected || !own(o,state) || status(o) || !D.ORDERS.includes(o))return;
        const bank=BK.getBanks().find(b=>b.id===select.value && eligible(b));
        const original=banks.find(b=>b.id===select.value);
        if(bank && original && BK.bankDest(bank)===original.full && original.short===select.selectedOptions[0]?.textContent
           && snapshot===quote(o) && !state.accountFrozen &&
           (choosing ? step.snapshot===terms(o) && recordChoice(o,'cash') : o.compensationChoice==='cash')){
          confirm.disabled=true;
          o.accountReview={dest:original.short,bankId:original.id,quote:snapshot,status:'pending',
            requestedOn:window.PV_PROMOS.getClockDate(),revision:1};
        }
        update();
      };
    }};
  }
  function bind(mount,state,rerender){
    mount.querySelectorAll('[data-order-review^="ship-"]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.orderReview.slice(5);
        const o=D.ORDERS.find(o=>o.kind==='shipment' && o.id===id && valid(o,state));
        if(!o)return;
        const step={};
        R.launch(state,btn,selector=>{window.PV_SHIPPING_REFUNDS.resume(o);rerender(selector);},warning=>sheet(o,state,warning,step));
      };
    });
  }
  function seed(s,params){
    const demo=params.get('shipDemo');
    if(!s.isAuthenticated || s.userUid!=='USR-7F3A91' || params.get('acctTab')!=='claims' ||
       !['shortage','cancelled','options'].includes(demo))return;
    const all=demo==='cancelled',uid=s.userUid;
    const options=demo==='options';
    const id=options?'PKG-20261212-0069':all?'PKG-20261212-0068':'PKG-20261212-0067';
    if(D.ORDERS.some(x=>x.id===id))return;
    // Only the direct review scenarios add a linked eWallet. All binding rules still apply.
    // No auto-binding or import of legacy destinations.
    // Original snapshot. Voucher paid the first box. Cancelled example was one RM 5 card.
    const items=all?[['Chopper Promo Foil JP (Raw NM)',1,5]]:[['PSA 10 Charizard ex SAR #349',5,420],
      ['PSA 9 Nami Alt Art OP01-016',5,140],['PSA 9 Gear 5 Luffy SEC Alt',5,120],['Pikachu 151 AR (Raw NM)',1,32],['Zoro SR Foil JP (Raw NM)',1,28]];
    const shipment={id,uid,snapshotSite:'th',country:'TH',zone:'TH-01',slotsUsed:all?1:17,unitBoxRM:18,boxFeeRM:all?0:18,
      voucherDiscountRM:18,voucherExpired:all,insFeeRM:all?1:11.10,insurancePct:1.5,insuranceMinRM:1,
      feePaidRM:all?1:29.10,paymentMethod:'THB · Demo',shpRef:'SHP-TH-'+id.slice(-4),status:'WAITING_BUY',pendingProcCount:1,
      items:items.map(([title,slots,valRM],i)=>({id:'item-'+i,skuId:all?'i21':['i3','i5','i4','i9','i11'][i],title,slots,valRM,ready:!!i}))};
    const frozenRefRM=items[0][2],liveMarketRM=all?4.50:480;
    const next=window.PV_SHIPPING_REFUNDS.preview({uid,parcelId:id,vaultItemId:'item-0',status:'TO_BUY',frozenValRM:frozenRefRM,liveMarketRM},shipment);
    if(!next)return;
    const {cardRM,freightRM,insuranceRM,voucher,cancelled}=next;
    const summary={cardRM,freightRM,insuranceRM,voucher,cancelled};
    D.ORDERS.unshift({id,uid,snapshotSite:'th',kind:'shipment',date:'2026-12-12',status:all?'Cancelled':'Ready to Ship',
      amountRM:shipment.feePaidRM,paymentMethod:shipment.paymentMethod,detail:all?'TH-01 · 1/15 Slots · 1 Box':'TH-01 · 12/15 Slots · 1 Box',
      shortageSummary:summary,compensationChoice:'cash',frozenRefRM,liveMarketRM,boxChange:{oldBoxes:next.oldBoxes,newBoxes:next.newBoxes,remainingCardCount:next.remainingCardCount},
      missingLines:[{title:items[0][0],skuId:shipment.items[0].skuId,frozenRefRM,liveMarketRM}],shpRef:shipment.shpRef});
    if(options){
      Object.assign(D.ORDERS[0],{status:'Sourcing',detail:'TH-01 · 17/15 Slots · 2 Boxes',compensationChoice:null,shortageSummary:null});
      D.SHIPMENT_ROWS.unshift(shipment);
      const record={id:'PRC-0069',parcelId:id,vaultItemId:'item-0',skuId:'i3',uid,snapshotSite:'th',country:'TH',status:'TO_BUY',
        title:items[0][0],frozenValRM:frozenRefRM,liveMarketRM,replacement:{skuId:'i3',verified:true}};
      D.PROCUREMENT_ORDERS.unshift(record);
      window.PV_SHIPPING_REFUNDS.register(record,shipment,JSON.stringify(next));
      return;
    }
    D.SHIPMENT_ROWS.unshift({...shipment,status:all?'CANCELLED_REFUND_PENDING':'READY_TO_SHIP',
      pendingProcCount:0,slotsUsed:all?0:12,items:shipment.items.slice(1),boxFeeRM:next.newBoxPaid,
      insFeeRM:all?0:4.8,feePaidRM:all?0:4.8,shortageSummary:summary});
  }
  return {render,bind,seed};
})();

// Explicitly local review scenarios. These identifiers are not production URL or API inputs.
// The chosen scenario only seeds demo records. It never selects a user's real payout rail.
window.PV_REVIEW_STATES = (function () {
  const D = window.PV_DATA;
  // A TH-only offline payout receipt. Never rewrite an earlier market's order or destination.
  const reviewPayout='PBO-TH-REVIEW';
  function replacement(state,free,ops=false) {
    const W=D.USER_WATERMARK, b=window.PV_BANKS, owner='USR-7F3A91';
    if (!state.isAuthenticated || state.userUid!==owner || W.uid!==owner || state.site!=='th')return;
    const bank=b.getDefaultBank(),wallet=b.getDefaultUsdt(),fx={...D.FX_CONFIG};delete fx.history;
    if(!bank||wallet?.chain!=='TRC20'||fx.version!=='TH-FX-01'||D.SELLBACK_ROWS.some(r=>r.id===reviewPayout))return;
    const units=free?17:10,coin=units*3340/100,charge=fx.trc20FeeUsdt*3340/100;
    Object.assign(W,{primaryRail:free?'NONE':'USDT',fiatNetRM:0,usdtNetRM:free?0:coin});
    window.PV_PAYOUT_ROUTING.syncPrincipal(W);
    const legs=[];
    if(!free)legs.push({legId:'L1',rail:'FIAT',principalRail:'FIAT',minGross:fx.minFiatCashoutRM,minCurrency:'THB',
      grossRM:363,feeRM:fx.fiatCashoutFeeRM,amountRM:363-fx.fiatCashoutFeeRM,destId:bank.id,destMasked:b.bankDest(bank),status:'PAID',_settled:true});
    legs.push({legId:free?'L1':'L2',rail:'USDT',principalRail:free?'NONE':'USDT',minGross:fx.minUsdtCashout,minCurrency:'USDT',
      network:'TRC20',grossRM:coin,feeRM:charge,amountRM:Math.round((coin-charge)*100)/100,destId:wallet.id,
      grossUsdt:units,feeUsdt:fx.trc20FeeUsdt,amountUsdt:units-fx.trc20FeeUsdt,destMasked:wallet.masked,status:'FAILED_CONFIRMED'});
    const AMT=k=>legs.reduce((n,l)=>n+Math.round(l[k]*100),0)/100;
    const cards=[{id:'TH-TEST-01',title:'Demo · Pokémon',valRM:free?668:820,snapshotSite:'th'}];
    const row={id:reviewPayout,country:'TH',snapshotSite:'th',uid:owner,handle:state.userHandle,createdAt:'2026-12-14 09:00',
      fxVersion:fx.version,sellRate:fx.sellRate,fxConfig:fx,_countedIn24h:true,cards,grossRM:AMT('grossRM'),feeRM:AMT('feeRM'),
      netRM:AMT('amountRM'),status:free?'DISPATCHING':'PARTIALLY_PAID',firstDispatchedAt:'2026-12-14 09:02',routing:'2/2',
      ruleHits:[],badge:'amber',needDualSign:true,reason:free?'本金已退清，USDT 打款已确认失败':'首笔已到账，第二笔已确认失败',
      payoutLegs:legs,vaultedBackup:[]};
    D.SELLBACK_ROWS.unshift(row);
    D.ORDERS.unshift({id:row.id,uid:owner,kind:'payout',snapshotSite:'th',country:'TH',date:'2026-12-14',
      cards,payoutLegs:legs,feeRM:row.feeRM,amountRM:row.netRM,status:free?'Pending Settlement':'Partially Paid',
      chip:'warn',cancelable:false,detail:cards[0].title,sub:''});
    if(ops)return;
    const failed=legs.at(-1);
    const plan=window.PV_LEDGER.retryOrRerouteLeg(row.id,failed.legId,'reroute',state,{preview:true});
    if(plan.ok)window.PV_PAYOUT_RECOVERY.request(row,failed,plan);
  }
  // Local examples share the same parcel evidence the workbench already requires.
  const demoRoute = () => ({wh:'TH_MAIN',zone:'TH-01',tariffVersion:1,
    addressSnapshot:{country:'TH',zone:'TH-01',postcode:'10100',tariffVersion:1,addressId:'DEMO-TH-01'}});
  const demoBoxReceipt = () => ({costCurrency:'THB',costRevision:'TH-DEMO-BOX-1',unitCostRM:460});
  function readyExample(s) {
    const id='TH-READY-01',uid=s.userUid;
    if(!s.isAuthenticated||s.site!=='th'||uid!=='USR-7F3A91'||D.ORDERS.some(o=>o.id===id))return;
    const item={id:id+'-1',sku:'TH-SEAL-1',skuId:'TH-SEAL-1',revision:2,reviewSpec:{unit:'box',mode:'fixed'},
      title:'Pokémon 151 · '+LP_CAPACITY.label(s.lang,'box'),valRM:550,slots:0,ready:true,...demoBoxReceipt()};
    const order={id,uid,country:'TH',snapshotSite:'th',site:'th',shpRef:id,...demoRoute(),paymentStatus:'NOT_REQUIRED',feePaidRM:0};
    D.SHIPMENT_ROWS.unshift({...order,items:[item],status:'READY_TO_SHIP',slotsUsed:0,unitsUsed:1,
      unitBoxRM:0,unitItemRM:0,itemFeeRM:0,boxFeeRM:0,insFeeRM:0,pendingProcCount:0});
    D.ORDERS.unshift({...order,kind:'shipment',amountRM:0,date:PV_PROMOS.getClockDate(),status:'Ready to Ship',
      detail:'TH-01 · '+LP_CAPACITY.summary(s.lang,0,1)});
  }
  // D-095 synthetic paid order. Never use it to create an actual payment.
  function mixedOrder(s,expired){
    if(!s.isAuthenticated||s.site!=='th'||s.surface!=='player'||s.userUid!=='USR-7F3A91')return;
    const id='TH-SHORT-01',uid=s.userUid, W=window.PV_PROMO_WALLETS,P=window.PV_PROMOS;
    if(D.ORDERS.some(o=>o.id===id))return;
    const date=P.getClockDate(),until=P.addDays(date,expired?-1:3),code='TH-SHORT-COUPON';
    const owner=W.owner(), R=window.PV_SHIPPING_REFUNDS;
    const items=['pack','box'].map((unit,i)=>({
      id:id+'-'+i,skuId:'TH-SEAL-'+i,sku:'TH-SEAL-'+i,reviewSpec:{unit,mode:'fixed'},revision:2,
      title:'Pokémon 151 · '+LP_CAPACITY.label(s.lang,unit),valRM:i?550:95,slots:i?0:5,ready:!!i,...(i?demoBoxReceipt():{})}));
    const bundle={id,uid,site:'th',country:'TH',snapshotSite:'th',...demoRoute(),paymentProof:id,
      slotsUsed:5,unitsUsed:1,unitBoxRM:45,unitItemRM:60,itemFeeRM:60,boxFeeRM:75,
      paymentStatus:'PAID',feePaidRM:75,insurancePct:0,insuranceMinRM:0,insFeeRM:0,
      voucherDiscountRM:30,voucherFaceRM:30,voucherId:code,voucherUntil:until,
      items,status:'WAITING_BUY',pendingProcCount:1,shpRef:id,paymentMethod:'THB · Demo'};
    const purchase={id:'TH-PRC-01',uid,parcelId:id,vaultItemId:items[0].id,skuId:items[0].skuId,
      title:items[0].title,country:'TH',snapshotSite:'th',status:'TO_BUY',frozenValRM:95,liveMarketRM:95};
    const next=R.preview(purchase,bundle);if(!next)return;
    W.issue({id:code,uid,code,source:'DEMO',type:'SHIPPING_BASE_WAIVER',status:'CONSUMED',reservedRM:30,
      maxDiscountRM:30,expiresAt:until,usedForShipment:{order:id,owner,uid,until,discount:30,face:30,oneBox:false}},owner,P.addDays(date,-2));
    D.SHIPMENT_ROWS.unshift(bundle);D.PROCUREMENT_ORDERS.unshift(purchase);
    D.ORDERS.unshift({id,uid,snapshotSite:'th',kind:'shipment',date:P.addDays(date,-2),status:'Sourcing',
      amountRM:75,paymentMethod:bundle.paymentMethod,shpRef:id,detail:'TH-01 · '+LP_CAPACITY.summary(s.lang,5,1)});
    R.register(purchase,bundle,JSON.stringify(next));
  }
  // Offline TH examples. Published amounts and ticket tables stay untouched.
  const reviews=new Map();let engineSample=null;
  function band(prev,peak,low,current,futures) {
    if(![prev,peak,low,current].every(n=>Number.isSafeInteger(n)&&n>0)||low>peak)return 'invalid';
    const [p,h,l,n]=[prev,peak,low,current].map(BigInt);
    if(100n*n<=70n*p || 100n*n<=60n*h)return 'crash';
    if(100n*n>=130n*p || 100n*n>=150n*l)return futures?'future':'held';
    return 'night';
  }
  function block(rows) {
    for(const x of rows){
      const t=reviews.get(x.skuId||x.id);
      if(t==='standard'&&!x.rawArt)return 'invalid';
      if(['crash','future','expired','mismatch','revoked','invalid'].includes(t))return t;
    }
    return '';
  }
  function reason(t,lang) {
    const copy=t==='mismatch'||t==='revoked'
      ? {en:'Checking card',th:'กำลังตรวจสอบการ์ด','zh-Hans':'卡面核对中','zh-Hant':'卡面核對中'}
      : {en:'Price under review',th:'กำลังตรวจสอบราคา','zh-Hans':'价格复核中','zh-Hant':'價格複核中'};
    return window.PV_I18N.pick(lang,copy);
  }
  window.PV_PRICE_REVIEW={band,block,reason,reviews,standard:x=>reviews.get(x?.skuId||x?.id)==="standard"&&x?.sku===engineSample?.sku?engineSample:null};
  // Offline example, tied only to these two synthetic approved English print records.
  function sampleReverse(source,variant=''){
    const back='demo-en-reverse';
    return {sku:'TH-RANDOM-EN-1',front_media_id:'demo-front',back_media_id:variant==='duplicate'?'demo-front':back,
      revision:2,printLanguage:'en',identityKey:'pkm-en-raw:cohort-demo',fulfilment:'random',rangeSize:2,
      approvedReverse:{conflict:false,fulfilment:'random',status:variant==='pending'?'pending':'approved',revoked:variant==='revoked',side:'back',
        src:source,media:back,revision:variant==='stale'?1:2,sku:'TH-RANDOM-EN-1',lang:variant==='wrong'?'ja':'en',
        identity:'pkm-en-raw:cohort-demo',coverage:[back,variant==='mixed'?'other':back]}};
  }

  function before(state,params) {
    // Independent synthetic stock receipts. No estimate is inferred from a catalogue price.
    for(const it of D.VAULT_ITEMS){
      const unit={v1:335,v2:1490,v3:72,v5:24}[it.id];
      if(unit)Object.assign(it,{costRevision:'TH-R1-'+it.id,unitCostRM:unit,costCurrency:'THB'});
      if(it.id==='v4')Object.assign(it,{cMaxRM:2450,costCurrency:'THB',supplyRevision:'TH-G1',guaranteeRM:2450});
    }
    const rate=params.get('postalDemo');
    if(['ok','conflict','missing','free'].includes(rate)){
      const rows=window.PV_SHIPPING_REFUNDS.tariffs;
      rows.length=0;
      rows.push({wh:'TH_MAIN',active:true,approved:true,insurancePct:0,insuranceMinRM:0,postcode:'10100',zone:'TH-01',itemSatang:rate==='missing'?null:rate==='free'?0:6000,satang:rate==='missing'?null:rate==='free'?0:4500,rev:1});
      if(rate==='conflict')rows.push({...rows[0],zone:'TH-02'});
    }
    // Existing orders in this review dataset belong to the previous market.
    for(const records of [D.PACK_HISTORY,D.ORDERS,D.SELLBACK_ROWS,D.SHIPMENT_ROWS])
      for(const row of records||[])row.snapshotSite??='my';
    const lists=[D.POOL_ITEMS,...D.PACKS.map(p=>D.getPoolForPack(p.id))];
    window.LP_REVIEW_PAIRS.attach(D,lists);
    const sample=params.get('share')==='demo-en-v2'?'sku-en':params.get('sample');
    if(sample==='raw-en'){
      const raw=window.PV_CARD_BACK.rawFixture('hat');
      raw.title='Pikachu Grey Felt Hat (Raw NM)';
      for(const list of lists){
        const it=list.find(x=>x.id==='i6');
        if(it)Object.assign(it,structuredClone(raw));
      }
      const demo=D.VAULT_ITEMS.find(x=>x.id==='v3'&&x.skuId==='i6');
      if(demo)Object.assign(demo,structuredClone(raw),{historyId:'TH-DEMO-RAW'});
    }
    const lang=state.lang;
    const text=(en,th,zh,hant)=>({en,th,'zh-Hans':zh,'zh-Hant':hant}[lang]||en);
    if(['sku','sku-en','fixed','pack','pack-random','pack-note'].includes(sample)){
      const packaged=sample.startsWith('pack'),english=sample==='sku-en',random=english||sample==='sku'||sample==='pack-random';
      const active=english?'TH-RANDOM-EN-1':packaged?'TH-PACK-A':random?'TH-RANDOM-JP-1':'TH-FIXED-JP-1';
      const front=packaged?'./assets/cut-pack-pkm-silver.png':'./assets/raw-card-pikachu151.png';
      const copy={sku:active,version:2,status:'approved',
        'zh-Hans':packaged?'保留原厂封口，按整包交付。':'每份一张，按所示规格发货。',
        'zh-Hant':packaged?'保留原廠封口，按整包交付。':'每份一張，按所示規格發貨。',
        en:packaged?'Delivered as one factory-sealed pack.':'One card per unit, as specified.',
        th:packaged?'จัดส่งทั้งซองพร้อมซีลจากโรงงาน':'จัดส่ง 1 ใบตามสเปกที่ระบุ'};
      if(params.get('copy')==='pending')copy.status='pending';
      if(params.get('copy')==='other')copy.version=1;
      if(params.get('copy')==='empty')delete copy[lang];
      if(params.get('copy')==='none')copy.status='withdrawn';
      if(params.get('copy')==='otherSku')copy.sku='TH-OTHER';
      // Seed the offline records once. Locale changes may only update existing copy.
      let initial=true;
      const localized=new Set();
      const created=new Set();
      window.PV_PRICE_REVIEW.trackWin=(card,row,...updates)=>{
        if(card.sku!==active||row.sku!==active)return;
        const linked=[card,row,...updates.filter(x=>x&&x.sku===active&&x.revision===card.revision)];
        for(const x of linked)localized.add(x);
        created.add(linked);
      };
      window.PV_PRICE_REVIEW.refreshCopy=code=>{
        const local=(en,th,zh,hant)=>({en,th,'zh-Hans':zh,'zh-Hant':hant}[code]||en);
        const title=english?local('Random English raw card ×1','การ์ดอังกฤษสุ่ม 1 ใบ','随机英文裸卡 ×1','隨機英文裸卡 ×1'):packaged?(random?local('Random sealed pack A / B ×1','ซองซีลสุ่ม A / B ×1','随机原封散包 A / B ×1','隨機原封散包 A / B ×1'):local('Series A · sealed pack ×1','ชุด A · ซองซีล ×1','A 系列原封散包 ×1','A 系列原封散包 ×1')):
          random?local('Random Japanese raw card ×1','การ์ดญี่ปุ่นสุ่ม 1 ใบ','随机日文裸卡 ×1','隨機日文裸卡 ×1'):local('Japanese promo · A ×1','การ์ดโปรโมญี่ปุ่น A ×1','日文宣传裸卡 A 款 ×1','日文宣傳裸卡 A 款 ×1');
        const note=random?(packaged?local('Illustration only · Series varies','ภาพตัวอย่างเท่านั้น · สุ่มชุดสินค้า','图片仅供参考，实际系列随机','圖片僅供參考，實際系列隨機'):local('Illustration only · Actual card varies','ภาพประกอบเท่านั้น · สุ่มลายการ์ด','图片仅供参考，实际卡面随机','圖片僅供參考，實際卡面隨機')):
          sample==='pack-note'?local('Image for reference only','ภาพประกอบเท่านั้น','图片仅供参考','圖片僅供參考'):'';
        const sk={title,commitTitle:active,reviewSpec:{
          unit:packaged?'pack':'raw',mode:random?'random':'fixed',ip:'pkm',print:english?'en':'ja',
          condition:packaged?'':'NM',series:packaged?(random?'A, B':'A'):random?'':'A',
          reference:sample==='pack-note'},revision:2,condition:'RAW_NM',sku:active,snapshotSite:'th',img:front,rawArt:front,year:null,setCode:'',cardRarity:'',illustration:note,slots:packaged?5:1,shipEligible:true};
        if(!packaged) {
          const grant=sampleReverse('./assets/card-back-pokemon.png',params.get('reverse'));
          if(!english) {
            const identity='pkm-ja-'+active+':review';
            Object.assign(grant,{sku:active,identityKey:identity,printLanguage:'ja',fulfilment:random?'random':'fixed'});
            const media=active+'-back-v2';
            Object.assign(grant.approvedReverse,{sku:active,identity,lang:params.get('reverse')==='wrong'?'en':'ja',fulfilment:grant.fulfilment,
              media,coverage:[media,params.get('reverse')==='mixed'?'other':media]});
            if(params.get('reverse')!=='duplicate')grant.back_media_id=media;
          }
          const b=grant.approvedReverse;
          b.front=grant.front_media_id;b.face=front;
          if(random){
            grant.rangeMembers=[active+'/sample-1',active+'/sample-2'];
            b.members=grant.rangeMembers.slice();
          }else {delete grant.rangeSize;delete b.coverage}
          Object.assign(sk,grant);
        }
        const detail=copy.status==='approved'&&copy.sku===sk.sku&&copy.version===2?copy[code]||'':'';
        function bind(x,history=false,order=false){
          if(!x)return;
          if(initial){
            localized.add(x);
            for(const k of ['front_media_id','back_media_id','identityKey','printLanguage','copyKey','approvedReverse','fulfilment','number','cardIp','rangeSize'])delete x[k];
            Object.assign(x,structuredClone(sk));
          }else if(!localized.has(x)||x.sku!==active||x.revision!==sk.revision)return;
          x.title=title;x.illustration=note;
          if(history||order)x.item=title;
          if(order)x.detail=note;
        }
        bind(D.POOL_ITEMS.find(x=>x.id==='i6'));reviews.set('i6','standard');
        for(const pack of D.PACKS){
          const item=D.getPoolForPack(pack.id).find(x=>x.id==='i6');
          bind(item);
        }
        bind(D.VAULT_ITEMS.find(x=>x.id==='v3'&&x.skuId==='i6'));
        // This separate UI fixture does not borrow a single-card proof or mutate its receipt.
        const fixture='TH-DEMO-SKU';
        if(initial){
          D.PACK_HISTORY.unshift({id:fixture,orderId:fixture,skuId:'i6',packId:'pkm-starter',pack:'Pokémon Raw & Graded',
            date:'2026-12-08',time:'13:48',valRM:95,costRM:25,disposition:'KEPT (Vault)',demoOnly:true});
          const demoCard=D.VAULT_ITEMS.find(x=>x.id==='v3'&&x.skuId==='i6');
          if(demoCard)demoCard.historyId=fixture;
        }
        const receipt=D.PACK_HISTORY.find(x=>x.id===fixture);
        bind(receipt,true);
        if(initial&&english&&receipt)receipt.demoShare='demo-en-v2';
        for(const [card,row,...updates] of created){
          bind(card);bind(row,true);
          for(const x of updates)bind(x);
        }
        initial=false;
        engineSample={title,note,front,detail,packaged,sku:active};
      };
      window.PV_PRICE_REVIEW.refreshCopy(lang);
    }
    const parcel=params.get('parcel');
    if(['mixed','pieces','packs'].includes(parcel)&&sample==='pack'){
      const source=D.VAULT_ITEMS.find(x=>x.id==='v3');
      const codes=parcel==='mixed'?['pack','box','case']:parcel==='pieces'?['box','case']:['pack','pack','pack'];
      const goods=codes.map((unit,i)=>{
        if(unit==='pack'&&i===0)return source;
        const g=structuredClone(source),sku='TH-'+unit.toUpperCase()+'-A';
        for(const k of ['archiveProjection','rawArt','approvedReverse','back_media_id'])delete g[k];
        return Object.assign(g,{id:'TH-ITEM-'+i,sku,skuId:sku,historyId:'TH-ORDER-'+i,illustration:'',
          slots:unit==='pack'?5:0,title:'Pokémon 151 · '+LP_CAPACITY.label(lang,unit),revision:2,img:unit==='pack'?source.img:'',
          costRevision:'TH-DEMO-'+i,costCurrency:'THB',unitCostRM:unit==='pack'?72:unit==='box'?460:5400,
          valRM:unit==='pack'?95:unit==='box'?550:6300,
          reviewSpec:{unit,mode:'fixed',ip:'pkm',print:'ja',series:'A'}});
      });
      // Preserve the original single card with its own SKU and image, separate from the pack.
      if(parcel==='mixed'){
        const raw=D.VAULT_ITEMS.find(x=>x.id==='v5'&&x.skuId==='i9');
        goods.push({...raw,shipDeadlineAt:source.shipDeadlineAt});
      }
      D.VAULT_ITEMS.splice(0,D.VAULT_ITEMS.length,...goods);
      if(params.get('coupon')==='demo'){
        const W=window.PV_PROMO_WALLETS;
        W.issue({id:'TH-FREIGHT-DEMO',site:'TH',code:'TH-CARD-BOX',type:'SHIPPING_BASE_WAIVER',
          title:'Shipping voucher',maxDiscountRM:60,reservedRM:60,expiresAt:'2027-12-31',status:'AVAILABLE',
          source:'DEMO',uid:state.userUid},W.owner(),'2026-12-01');
      }
    }
    if(sample==='payments'){
      const names=['UNKNOWN','REFUNDING','REFUNDED','REVERSED','SUCCESS','PROCESSING'];
      const method=text('Deposit','เติมเงิน','充值','充值');
      D.DEPOSITS.unshift(...names.map((status,i)=>({id:'TH-DEMO-0'+(i+1),uid:state.userUid,date:'2026-12-19',rail:'FIAT',method,snapshotSite:'th',credit_currency:'THB',credit_minor:(i+1)*10000,status})));
    }
    const promo=window.PV_PROMOS;
    const awaiting=sample==='awaiting'||params.get('empty')==='1';
    const local=!awaiting&&params.get('campaignDemo')==='local';
    const first=D.CAMPAIGN_MODULES.find(m=>m.id==='CMP-FIRST-TOPUP');
    // Independent TH settings. Only the labelled review scenario has synthetic terms.
    if(local){
      Object.assign(D.SITES.th,{firstTopup:200,firstTopupUsdt:8,firstRewardApproved:true});
      Object.assign(D.REFERRAL_CONFIG,{minQualifyingTopupRM:200,inviteeBonusCapRM:100,
        perFriendCapRM:350,monthlyFriendLimit:20,monthlyCapRM:2000});
    }
    first.plugged=local&&LP_RULES.firstReady();
    state.firstTopupPromoOn=first.plugged;
    D.REFERRAL_CONFIG.termsApprovedTH=local;
    LP_RULES.setInvites(local&&LP_RULES.canInvite());
    const selected=D.PACKS.find(pack=>pack.id==='op-yonko');
    if(selected?.promo){
      const start=promo.getCurrentWeekStart();
      Object.assign(selected.promo,{startsAt:start,endsAt:promo.addDays(start,6),syncRewards:!awaiting,enabled:!awaiting});
    }
    promo.syncWeekWindow();
    if(params.get('tab')==='campaigns')state.cmsTab='campaigns';
    state.thExample=sample;
    D.POOL_ITEMS.forEach(window.PV_CARD_BACK.registerSource);
    const demo=params.get('priceDemo');
    if(['held','pending','future','crash','expired','mismatch','revoked','offline','missing','night'].includes(demo)){
      const id=demo==='future'?'i18':params.get('reviewSku')==='i3'?'i3':'i17';
      reviews.set(id,demo);
    }
    if(params.get('shipDemo')==='ready'&&state.surface==='admin'&&state.adminView==='ful-shipments')readyExample(state);
    if(params.get('acctTab')==='claims'&&['mixed','mixed-expired'].includes(params.get('shipDemo')))
      mixedOrder(state,params.get('shipDemo')==='mixed-expired');
    if(state.isAuthenticated && state.surface==='player')window.PV_COMPENSATION.seed(state,params);
    if(['confirm','change-free'].includes(params.get('payoutDemo')) && params.get('acctTab')==='payouts')replacement(state,params.get('payoutDemo')==='change-free');
    if (params.get('shipDemo')==='expired' && state.view==='vault') {
      // Relative to the seed day, v4 and v5 have expired by the next Bangkok noon.
      const promo=window.PV_PROMOS;
      promo.setClockDate(promo.addDays(promo.getClockDate(),1));
      state.vaultCheckoutMode='ship';
    }
    if (params.get('payoutDemo')==='failed' && state.surface==='admin' && state.adminView==='risk-cashouts') {
      replacement(state,false,true);
    }
    if(params.get('tab')==='weekly' && state.surface==='admin') {state.cmsTab='weekly';state.weekPreview=params.get('preview')==='1';}
    if(params.get('tab')==='faq' && state.surface==='admin'){state.cmsTab='faq';state.faqLang='zh-Hans';}
    if(state.view==='vault' && state.isAuthenticated && state.userUid==='USR-7F3A91') {
      // Explicitly isolated sample accounts. The application never accepts a rail override from the URL.
      const scenario=params.get('payoutDemo');
      if(['choice','usdt','split','empty'].includes(scenario)) {
        const W=D.USER_WATERMARK;
        if (scenario==='usdt'||scenario==='empty') W.primaryRail='USDT';
        if (scenario==='empty') window.PV_BANKS.USDT_WALLETS.splice(0);
        if (scenario==='split') {W.primaryRail='USDT'; W.usdtNetRM=224;}
        if (scenario==='choice') {
          W.primaryRail='NONE';W.usdtNetRM=0;W.fiatNetRM=0;
        }
        window.PV_PAYOUT_ROUTING.syncPrincipal(W);
      }
    }
    if(params.get('demo')==='sunday' && state.view==='rewards'){
      const day=promo.addDays(promo.getCurrentWeekStart(),6);
      // The explicit Sunday review opens with fresh sample inventory, never a live order.
      if(local){
        const delta=Date.parse(day)-Date.parse(promo.getClockDate());
        for(const item of D.VAULT_ITEMS)if(item.shipDeadlineAt&&/^v[1-5]$/.test(item.id))
          item.shipDeadlineAt=new Date(Date.parse(item.shipDeadlineAt)+delta).toISOString();
      }
      promo.setClockDate(day);
    }
    if(['ready','sunday'].includes(params.get('demo')) && state.isAuthenticated && state.view==='rewards'){
      const wl=window.PV_PROMOS.WEEKLY_LOGIN;
      window.PV_PROMOS.syncWeekWindow();
      if(wl.configured&&wl.userWeeklyNetTopupRM<wl.minTopupRM)promo.recordQualifiedTopupForWeekly(wl.minTopupRM-wl.userWeeklyNetTopupRM);
    }
  }
  function after(state,params,mp) {
    if (state.view==='home' && mp==='trophy' && innerWidth>1120) {
      const rank = ['1','2','3'].includes(params.get('rank')) ? params.get('rank') : '1';
      document.querySelector('.trophy [data-rank="'+rank+'"]')?.click();
      document.querySelector('.trophy-prize:not([hidden]) .public-card')?.click();
    }
    if(!mp && state.isAuthenticated && state.surface==='player' && state.view==='account') {
      const sample={payouts:{settled:'PBO-88390',cards:'PBO-88412'},claims:{cards:'PKG-20261207-0194'},
        history:{card:'UNB-42091'},buybacks:{card:'UNB-42081'},deposits:{transfer:'DEP-20261208-881'}};
      const keyForDemo=sample[params.get('acctTab')]?.[params.get('receipt')];
      if(typeof keyForDemo==='string' && !params.has('shipDemo') && !params.has('payoutDemo')) {
        const receipt=document.querySelector('[data-entry="'+keyForDemo+'"] details');
        if(receipt) {
          receipt.open=true;
          if(params.get('inspect')==='1')receipt.querySelector('[data-ord-view]')?.click();
        }
      }
      const key=['confirm','change-free'].includes(params.get('payoutDemo')) && params.get('acctTab')==='payouts'?'payout-'+reviewPayout:
        params.get('acctTab')==='claims'?{mixed:'ship-TH-SHORT-01','mixed-expired':'ship-TH-SHORT-01',options:'ship-PKG-20261212-0069',shortage:'ship-PKG-20261212-0067',cancelled:'ship-PKG-20261212-0068'}[params.get('shipDemo')]:null;
      if(key && typeof key==='string')document.querySelector('[data-order-review="'+key+'"]')?.click();
    }
    if (params.get('shipDemo')==='expired' && state.view==='vault') {
      document.fonts.ready.then(()=>document.querySelector('[data-v-preview="v5"]')?.scrollIntoView({block:'center',behavior:'instant'}));
    }
    if (state.view==='stage' && ['pool','inspect'].includes(mp) && !params.has('demo')) {
      const grid=document.querySelector('.contents-grid');
      const tile=Array.from(grid?.querySelectorAll('.pool-tile')||[]).find(el=>el.dataset.prodId===params.get('card')) ||
        !params.has('card')&&Array.from(grid?.querySelectorAll('.pool-tile')||[]).find(el=>el.dataset.tier===(params.get('tier')||'base'));
      const target=mp==='inspect'?tile:grid;
      if(target) {
        document.fonts.ready.then(()=>requestAnimationFrame(()=>{
          if(!target.isConnected) return;
          const offset=mp==='inspect' ? Math.max(80,(innerHeight-target.offsetHeight)/2) : 145;
          window.scrollTo({top:scrollY+target.getBoundingClientRect().top-offset,behavior:'instant'});
          if(mp==='inspect') {
            tile?.click();
            if(params.get('side')==='back')document.querySelector('.vi-inspect [data-turn]')?.click();
          }
        }));
      }
    }
    if (state.view==='vault' && mp==='methods') document.getElementById('v-methods')?.click();
    if (state.view==='home' && mp==='faq') {
      const trigger=document.querySelector('[data-open-site-faq]');
      trigger?.scrollIntoView({block:'center',behavior:'instant'});
      trigger?.focus({preventScroll:true});
      trigger?.click();
    }
    if (state.view==='vault' && mp==='faq') document.getElementById('v-faq')?.click();
    if (state.view==='vault' && mp==='inspect') {
      const id=params.get('card') || 'v5';
      [...document.querySelectorAll('[data-v-preview]')].find(btn=>btn.dataset.vPreview===id)?.click();
    }
    if (state.view==='vault' && mp==='cashout') document.querySelector('[data-v-cash85]')?.click();
  }
  function launchQaUnboxIfRequested(params, state, renderApp) {
    const shareSku = params.get('share');
    if (shareSku && state.surface === 'player' && window.PV_CEREMONY && window.PV_CEREMONY.openSharedPull) { window.PV_CEREMONY.openSharedPull(shareSku, params.get('pack'), state, renderApp); return; }
    const stepRaw = params.get('unboxStep');
    if ((!stepRaw && !params.has('unboxTime')) || state.surface !== 'player') return;
    const stepNum = Math.min(5, Math.max(1, parseInt(stepRaw, 10) || 1));
    const beatRaw = params.get('unboxBeat');
    const beatNum = beatRaw ? Math.min(3, Math.max(1, parseInt(beatRaw, 10) || 1)) : undefined;
    const reqTier = (params.get('tier') || '').toLowerCase();
    const pack = D.PACKS.find(function (p) { return p.id === state.activePackId; }) || D.PACKS[0];
    const pool = D.getPoolForPack(pack.id);
    const tierMatch = engineSample ? pool.find(x=>x.id==='i6') : reqTier ? (pool.find(function (x) { return x.tier === reqTier; }) || D.POOL_ITEMS.find(function (x) { return x.tier === reqTier; })) : null;
    const isDemoQa = params.get('demo') === '1';
    const pulls = [];
    for (let i = 0; i < state.drawQty; i++) {
      const base = isDemoQa
        ? (pool[0] && pool[0]._tStart ? D.pickByTicket(pool, D.rollTicket(1016 + i, 'demo-fair-preview', i)) : (pool[pool.length - 1] || D.POOL_ITEMS[0]))
        : ((i === 0 && tierMatch) ? tierMatch : (pool[i % pool.length] || D.POOL_ITEMS[0]));
      pulls.push(Object.assign({}, base, {
        id: 'qa-pull-' + (i + 1), skuId: base.id, tab: 'cards', status: 'IN_VAULT',
        originBucket: 'paid', isFreeLocked: false, shipEligible: true, cashoutEligible: true,
        nonce: state.nonce, ticket: base._tStart || 1842000
      }));
    }
    const C = window.PV_CEREMONY;
    if (C && typeof C.openBinanceTheater === 'function') {
      C.openBinanceTheater({
        pack: pack, pulls: pulls, isDemo: stepRaw === 'play' || params.get('demo') === '1' || !state.isAuthenticated,
        state: state, refresh: renderApp, startStep: stepNum, holdStep: stepRaw === 'play' ? null : stepNum, holdBeat: beatNum, unboxTime: params.get('unboxTime'), turbo: params.get('turbo') === '1'
      });
    }
  }

  return {before,after,launchQaUnboxIfRequested};
})();

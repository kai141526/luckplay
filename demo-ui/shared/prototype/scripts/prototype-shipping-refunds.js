// V12 shipping shortage settlement preview. The prototype records a pending
// snapshot only; it does not move money or emulate a payment provider.
window.PV_SHIPPING_REFUNDS = (function () {
  'use strict';

  const D = window.PV_DATA;
  const r2 = value => Math.round((Number(value) || 0) * 100) / 100;
  const money = value => D.fmtMoney(r2(value), 'th');
  const esc = value => D.esc(String(value == null ? '' : value));
  const voucherStates = ['retained', 'returned', 'reissued', 'none'];

  function lineId(item) {
    return item && (item.vaultItemId || item.itemId || item.id) || '';
  }

  function rowLineId(row) {
    return row && (row.vaultItemId || row.itemId) || '';
  }

  function equivalentLine(item, row) {
    return item && item.status !== 'CANCELLED_FALLBACK' &&
      (row.skuId && item.skuId ? item.skuId === row.skuId : (!row.skuId && item.title === row.title) || (!item.skuId && item.title === row.title));
  }

  function findLine(items, row) {
    const lines = (items || []).filter(item => item && item.status !== 'CANCELLED_FALLBACK');
    const id = rowLineId(row);
    if (id) {
      const exact = lines.filter(item => lineId(item) === id);
      if (exact.length === 1) return exact[0];
      if (exact.length || lines.some(item => lineId(item))) return null;
    }
    const equivalent = lines.filter(item => equivalentLine(item, row));
    return equivalent.length === 1 ? equivalent[0] : null;
  }

  function cardValue(row, item) {
    const frozen = Number(row.frozenValRM ?? row.soldAtRM ?? item?.valRM);
    const live = Number(row.liveMarketRM || 0);
    return r2(Math.max(frozen, live));
  }

  function insuranceFor(value, pct, floor) {
    if (!Number.isFinite(value) || value<0 || !Number.isFinite(pct) || pct<0) return null;
    if (pct===0 || value===0) return 0;
    if (!Number.isFinite(floor) || floor<0) return null;
    const cents=Math.round(value*100), bps=Math.round(pct*100), minimum=Math.round(floor*100);
    if (!Number.isSafeInteger(cents*bps) || !Number.isSafeInteger(minimum)) return null;
    return Math.max(minimum,Math.round(cents*bps/10000))/100;
  }

  function voucherState(shipment, cancelled) {
    const used = Number(shipment?.voucherDiscountRM || 0) > 0 || !!shipment?.voucherId;
    if (!used) return 'none';
    if (!cancelled) return 'retained';
    const expired = shipment.voucherUntil && shipment.voucherUntil.slice(0,10) < window.PV_PROMOS.getClockDate();
    return expired || shipment.voucherExpired === true ? 'reissued' : 'returned';
  }

  function preview(row, shipment) {
    const items = shipment?.items || [];
    const active = items.filter(item => item && item.status !== 'CANCELLED_FALLBACK');
    const target = findLine(items, row);
    const old=LP_CAPACITY.counts(active);
    const newItems=active.filter(item=>item!==target);
    const left=LP_CAPACITY.counts(newItems);
    if(!old||!left||!target||row.skuId&&target.skuId!==row.skuId||
       shipment.slotsUsed!=null&&shipment.slotsUsed!==old.slots||
       shipment.unitsUsed!=null&&shipment.unitsUsed!==old.pieces)return null;
    const oldSlots=old.slots,newSlots=left.slots,oldBoxes=old.boxes,newBoxes=left.boxes;
    const cancelled=newItems.length===0;
    const voucher=r2(shipment.voucherDiscountRM||0),oldBoxPaid=r2(shipment.boxFeeRM);
    // Only legacy, card-only receipts may infer a rate. Never infer it from a mixed charge.
    const unitBox=shipment.unitBoxRM??(old.pieces||!oldBoxes?0:(oldBoxPaid+voucher)/oldBoxes);
    const unitItem=shipment.unitItemRM;
    const calc=c=>LP_CAPACITY.price(c,Math.round(unitBox*100),unitItem==null?null:Math.round(unitItem*100),Math.round(voucher*100));
    const originalRate=calc(old),nextRate=calc(left);
    if(!originalRate||!nextRate||originalRate.net!==oldBoxPaid||originalRate.discount!==voucher||
       old.boxes&&old.pieces&&shipment.unitBoxRM==null)return null;
    const newBoxPaid=nextRate.net;
    const freightRM = r2(Math.max(0, oldBoxPaid - newBoxPaid));
    const pct = shipment?.insurancePct ?? shipment?.insuranceRatePct;
    const newValue = newItems.reduce((sum, item) => sum + Number(item?.valRM || 0), 0);
    const oldInsurance = r2(shipment?.insFeeRM);
    const terms = [unitBox, pct, shipment?.boxFeeRM, shipment?.insFeeRM, shipment?.feePaidRM, row.liveMarketRM,
      row.frozenValRM ?? row.soldAtRM ?? target?.valRM, ...active.map(item=>item.valRM)];
    if (!target || target.ready || row._fallbackRecorded || shipment.id !== row.parcelId || shipment.uid !== row.uid ||
        shipment.status!=='WAITING_BUY' || !['TO_BUY','BOUGHT'].includes(row.status) || !active.length ||
        !terms.every(n=>Number.isFinite(n) && n>=0) || !cardValue(row,target) ||
        Math.round((oldBoxPaid+oldInsurance)*100)!==Math.round(shipment.feePaidRM*100)) return null;
    const newIns=insuranceFor(newValue,pct,shipment.insuranceMinRM);
    if(newIns===null || newIns>oldInsurance || newBoxPaid>oldBoxPaid) return null;
    const insuranceRM = r2(oldInsurance - newIns);
    const original=shipment.paymentSnapshot?.feePaidRM ?? shipment.feePaidRM;
    const previous=shipment.shortageSummary;
    const reserved=(previous?.freightRM||0)+(previous?.insuranceRM||0);
    if(!Number.isFinite(original) || Math.round((shipment.feePaidRM+reserved)*100)!==Math.round(original*100) ||
       Math.round((reserved+freightRM+insuranceRM)*100)>Math.round(original*100))return null;
    return {
      cardRM: cardValue(row, target),
      freightRM,
      insuranceRM,
      voucher: voucherState(shipment, newBoxes===0),
      newSlots,newUnits:left.pieces,oldUnits:old.pieces,itemFeeRM:nextRate.sealed,
      cancelled,
      oldBoxes,
      newBoxes,
      oldBoxPaid,
      newBoxPaid,
      oldInsurance,
      remainingCardCount: newItems.length,
      target
    };
  }

  function mergeSummary(previous, next) {
    const prior = previous || {};
    const voucher = next.voucher !== 'none' ? next.voucher : (prior.voucher || 'none');
    return {
      cardRM: r2(Number(prior.cardRM || 0) + next.cardRM),
      freightRM: r2(Number(prior.freightRM || 0) + next.freightRM),
      insuranceRM: r2(Number(prior.insuranceRM || 0) + next.insuranceRM),
      voucher: voucherStates.includes(voucher) ? voucher : 'none',
      cancelled: !!prior.cancelled || next.cancelled
    };
  }

  const orderFor=p=>D.ORDERS.find(o=>o.id===p.id && o.uid===p.uid && o.kind==='shipment');
  const sampleRow=(r,p)=>({id:r.id, parcelId:p.id,uid:p.uid,vaultItemId:r.vaultItemId,skuId:r.skuId,
    title:r.title,liveMarketRM:r.liveMarketRM,frozenValRM:r.frozenValRM??r.soldAtRM, status:r.status});
  function openNext(p,o) {
    const item=p.awaitingChoices?.[0];
    if(!item || o.offer && !o.compensationChoice)return;
    const next=preview(item,p);
    if(!next)return;
    if(o.compensationChoice) {
      o.priorChoices||=[];
      o.priorChoices.push({kind:o.compensationChoice,line:o.missingLines[0],account:o.accountReview,
        summary:o.shortageSummary,caseId:o.offer.id});
    }
    const {cardRM,freightRM,insuranceRM,voucher,cancelled}=next;
    const frozen=item.frozenValRM ?? next.target.valRM;
    Object.assign(o,{offer:{id:item.id,skuId:item.skuId,replacement:item.replacement,expected:JSON.stringify(next)},
      compensationChoice:null,accountReview:null,shortageSummary:{cardRM,freightRM,insuranceRM,voucher,cancelled},
      missingLines:[{title:next.target.title||item.title,frozenRefRM:frozen,liveMarketRM:item.liveMarketRM}],
      boxChange:{oldBoxes:next.oldBoxes,newBoxes:next.newBoxes,remainingCardCount:next.remainingCardCount,newUnits:next.newUnits,itemFeeRM:next.itemFeeRM}});
  }
  // Refresh only the pending voucher wording. Never reprice a parcel or change the refund.
  function expiredWhileChoosing(o){
    if(!o?.offer||o.compensationChoice||o.shortageSummary?.voucher!=='returned')return false;
    const p=D.SHIPMENT_ROWS.find(p=>p.uid===o.uid&&p.id===o.id);
    const item=p?.awaitingChoices?.[0];
    if(!item||item.id!==o.offer.id||orderFor(p)!==o||!p.voucherUntil||p.voucherUntil>=PV_PROMOS.getClockDate())return false;
    const next=preview(item,p);
    if(next?.voucher!=='reissued'||next.target.ready||JSON.stringify({...next,voucher:'returned'})!==o.offer.expected||
      ['cardRM','freightRM','insuranceRM','cancelled'].some(key=>next[key]!==o.shortageSummary[key]))return false;
    o.offer={...o.offer,expected:JSON.stringify(next)};
    o.shortageSummary={...o.shortageSummary,voucher:next.voucher};
    return true;
  }
  function resume(o){
    const p=D.SHIPMENT_ROWS.find(p=>p.uid===o.uid && p.id===o.id);
    if(p?.awaitingChoices?.length && o.compensationChoice)openNext(p,o);
  }
  function register(row,p,expected) {
    if (!row || !p || row.parcelId !== p.id || row.uid !== p.uid) return false;
    const next=preview(row,p);
    if(!next || JSON.stringify(next)!==expected || !row.id || !p.uid || p.country!=='TH'||row.country!=='TH' ||
       p.paymentStatus && p.paymentStatus!=='PAID' && !(p.paymentStatus==='NOT_REQUIRED' && p.feePaidRM===0) || next.target.ready ||
       p.awaitingChoices?.some(c=>c.id===row.id || findLine(p.items,c)===next.target) ||
       D.PROCUREMENT_ORDERS.some(existing => existing !== row && existing.parcelId === p.id && existing.uid === p.uid &&
         ['TO_BUY','BOUGHT','WAITING_CHOICE','REPLACEMENT_REQUESTED'].includes(existing.status) && findLine(p.items,existing) === next.target))return false;
    let order=orderFor(p);
    if(!order && D.ORDERS.some(o=>o.id===p.id))return false;
    if(!order){
      order={id:p.id,uid:p.uid,kind:'shipment',date:window.PV_PROMOS.getClockDate(),status:'Sourcing',
        amountRM:p.feePaidRM,paymentMethod:p.paymentMethod,detail:'',shpRef:p.shpRef};
      D.ORDERS.unshift(order);
    }
    const issue=sampleRow(row,p);
    if(row.replacement?.verified && row.replacement.skuId===row.skuId)issue.replacement={...row.replacement};
    (p.awaitingChoices||=[]).push(issue);
    row.status='WAITING_CHOICE';
    row.resolution='待玩家选择处理方式';
    openNext(p,order);
    return true;
  }
  function choose(o,mode) {
    const p=D.SHIPMENT_ROWS.find(p=>p.uid===o.uid && p.id===o.id);
    const item=p?.awaitingChoices?.[0];
    if(!item || orderFor(p)!==o || o.compensationChoice || item.id!==o.offer?.id || !['cash','credit','replacement'].includes(mode))return false;
    const row=D.PROCUREMENT_ORDERS.find(r=>r.id===item.id && r.parcelId===p.id && r.uid===p.uid);
    if(!row || row.status!=='WAITING_CHOICE')return false;
    const next=preview(item,p), expected=o.offer.expected;
    if(!next || JSON.stringify(next)!==expected || next.target.ready || next.cardRM!==o.shortageSummary.cardRM ||
       next.freightRM!==o.shortageSummary.freightRM || next.insuranceRM!==o.shortageSummary.insuranceRM ||
       next.voucher!==o.shortageSummary.voucher || next.cancelled!==o.shortageSummary.cancelled)return false;
    if(mode==='replacement'){
      if(!row.replacement?.verified || row.replacement.skuId!==item.skuId || !o.offer.replacement?.verified)return false;
      row.status='REPLACEMENT_REQUESTED';
      row.resolution='待核对同款同评级替代卡';
    } else {
      if(!applyRecord(item,p,expected))return false;
      Object.assign(row,{status:item.status,_fallbackRecorded:true,refundUid:p.uid,
        refundRM:item.refundRM,resolution:item.resolution,compensationChoice:mode});
      if(p.voucherReturn)o.voucherReturn=p.voucherReturn;
      const area=p.zone;
      o.detail=next.cancelled?'':area+' · '+LP_CAPACITY.summary('en',p.slotsUsed,p.unitsUsed);
      o.status=next.cancelled?'Refund pending · original rail':p.status==='READY_TO_SHIP'?'Ready to Ship':'Sourcing';
      o.chip='warn';
    }
    p.awaitingChoices.shift();
    o.compensationChoice=mode;
    return true;
  }

  function applyRecord(row, shipment, expected) {
    const next = preview(row, shipment);
    if (!next || JSON.stringify(next)!==expected) return null;
    shipment.paymentSnapshot ||= {boxFeeRM:shipment.boxFeeRM,insFeeRM:shipment.insFeeRM,feePaidRM:shipment.feePaidRM,
      voucherId:shipment.voucherId, voucherDiscountRM:shipment.voucherDiscountRM, slotsUsed:shipment.slotsUsed};
    const line = next.target;
    if (!line || row._fallbackRecorded) return null;
    const returning = next.voucher==='returned'||next.voucher==='reissued';
    const receipt=returning?window.PV_PROMOS.restoreShipmentVoucher(shipment,next.voucher):null;
    if(returning&&!receipt)return null;
    line.status = 'CANCELLED_FALLBACK';
    line.ready = false;
    const metaLine = findLine(shipment.itemsMeta, row);
    if (metaLine) {
      metaLine.status = 'CANCELLED_FALLBACK';
      metaLine.ready = false;
    }
    row._fallbackRecorded = true;
    row.status = 'FALLBACK_REFUND_PENDING';
    row._overBudget = false;
    const sku = D.POOL_ITEMS.find(item => item.id === row.skuId);
    if (sku) sku.futuresHeld = Math.max(0, Number(sku.futuresHeld || 1) - 1);
    shipment.pendingProcCount = Math.max(0, Number(shipment.pendingProcCount || 1) - 1);
    shipment.slotsUsed=next.newSlots;
    shipment.unitsUsed=next.newUnits;
    shipment.itemFeeRM=next.itemFeeRM;
    if(receipt){
      shipment.voucherReturn=receipt;
      shipment.voucherId=null;shipment.voucherDiscountRM=0;
    }
    if (next.cancelled) {
      shipment.status = 'CANCELLED_REFUND_PENDING';
      shipment.boxFeeRM = 0;
      shipment.insFeeRM = 0;
      shipment.feePaidRM = 0;
    } else {
      shipment.boxFeeRM = next.newBoxPaid;
      shipment.insFeeRM = r2(next.oldInsurance - next.insuranceRM);
      shipment.feePaidRM = r2(shipment.boxFeeRM + shipment.insFeeRM);
      if (shipment.pendingProcCount === 0 && shipment.items.every(x=>x.ready || x.status==='CANCELLED_FALLBACK') && shipment.status === 'WAITING_BUY') shipment.status = 'READY_TO_SHIP';
    }
    const summary = mergeSummary(shipment.shortageSummary, next);
    shipment.shortageSummary = summary;
    // Only the current confirmed line contributes to this adjustment.
    row.refundUid = row.uid || shipment.uid || '';
    row.refundRM = r2(next.cardRM + next.freightRM + next.insuranceRM);
    row.resolution = `商品应补 ${money(next.cardRM)} · 原路应退 ${money(next.freightRM+next.insuranceRM)} · 处理中`;
    return {next, summary};
  }

  function confirmation(row, shipment, next) {
    const mode = next.cancelled ? '整包取消' : next.oldBoxes===next.newBoxes ? '移除缺货商品' : `${next.oldBoxes} 箱降为 ${next.newBoxes} 箱`;
    const voucherText = next.voucher === 'retained' ? '保留原券抵扣剩余箱'
      : next.voucher === 'reissued' ? '补同额券 · 7 天有效'
        : next.voucher === 'returned' ? '原券退回' : '无券';
    return `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h2 style="margin:0;font-size:1.05rem">登记缺货 · ${esc(row.id)}</h2>
        <button type="button" class="luka-icon-btn" id="proc-fb-x">${D.ICONS.close}</button>
      </div>
      <div class="luka-tonal-well" style="display:grid;gap:7px;font-size:0.82rem;margin-bottom:12px">
        <div>卡牌：<strong>${esc(row.title)}</strong> · 包裹 <strong class="mono">${esc(row.parcelId)}</strong></div>
        <div style="display:flex;justify-content:space-between;gap:10px">
          <span>赔付预估 · 按较高 FMV</span>
          <strong class="num">${money(next.cardRM)}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;gap:10px">
          <span>预计退运费</span><strong class="num">${money(next.freightRM)}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;gap:10px">
          <span>预计退保价费</span><strong class="num">${money(next.insuranceRM)}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;gap:10px"><span>券去向</span><strong>${esc(voucherText)}</strong></div>
      </div>
      <p class="luka-field-hint" style="margin:0 0 12px">
        玩家确认赔付后，${mode}。平台承担手续费，运费和保价差额原路退回。
      </p>
      <div style="display:flex;justify-content:flex-end;gap:8px">
        <button type="button" class="luka-btn" id="proc-fb-cancel">取消</button>
        <button type="button" class="luka-btn primary" id="proc-confirm-fb">通知玩家选择</button>
      </div>`;
  }

  function run(row, state, rerender, expected) {
    const shipment = row && D.SHIPMENT_ROWS.find(item => item.id === row.parcelId && item.uid === row.uid);
    const result = shipment && D.PROCUREMENT_ORDERS.includes(row) && register(row, shipment, expected);
    state.opsToastType = result ? 'info' : 'err';
    state.opsToast = result ? `${row.id} · 已登记缺货，待玩家选择`
      : '订单已变化或缺少原始金额，请重新核对。';
    rerender();
  }

  const tariffs=[
    {
      id:'ZN-TH-BKK', site:'TH', wh:'TH_MAIN', zone:'TH-BKK', active:true, approved:true, rev:1, until:'',
      boxSlotCapacity:15,
      zoneName:{'zh-Hans':'曼谷都会区',en:'Bangkok Metro',th:'กรุงเทพฯ และปริมณฑล','zh-Hant':'曼谷都會區'},
      postalStart:'10000', postalEnd:'12999',
      satang:4500, itemSatang:6000, insurancePct:1.5, insuranceMinRM:10
    },
    {
      id:'ZN-TH-PROV', site:'TH', wh:'TH_MAIN', zone:'TH-PROVINCE', active:true, approved:true, rev:1, until:'',
      boxSlotCapacity:15,
      zoneName:{'zh-Hans':'泰国主要外府',en:'Thailand Main Provinces',th:'ต่างจังหวัดหลัก','zh-Hant':'泰國主要外府'},
      postalStart:'13000', postalEnd:'79999',
      satang:6500, itemSatang:9000, insurancePct:1.5, insuranceMinRM:15
    },
    {
      id:'ZN-TH-REM', site:'TH', wh:'TH_MAIN', zone:'TH-REMOTE', active:true, approved:true, rev:1, until:'',
      boxSlotCapacity:15,
      zoneName:{'zh-Hans':'偏远府与海岛',en:'Remote Provinces & Islands',th:'พื้นที่ห่างไกลและเกาะ','zh-Hant':'偏遠府與海島'},
      postalStart:'80000', postalEnd:'96999',
      satang:9500, itemSatang:13000, insurancePct:1.5, insuranceMinRM:20
    }
  ];
  const postalCopy={
    invalid:['Enter a Thai 5-digit postcode','กรอกรหัสไปรษณีย์ไทย 5 หลัก','请输入泰国五位邮编','請輸入泰國五位郵編'],
    uncovered:['Shipping is not available for this postal code','พื้นที่รหัสไปรษณีย์นี้ยังไม่รองรับการจัดส่ง','当前邮编所在地区暂不支持配送','目前郵遞區號所在地區暫不支援配送'],
    conflict:['Delivery zones overlap','เขตจัดส่งซ้ำกัน','邮编匹配多个运区','郵編匹配多個運區'],
    rate:['Rate not available','ยังไม่กำหนดค่าส่ง','运费尚未确定','運費尚未確定']
  };
  function matchesPostalRule(rule, code) {
    if (!rule || rule.active === false) return false;
    if (typeof rule.postcode === 'string' && rule.postcode === code) return true;
    if (typeof rule.postalStart === 'string' && typeof rule.postalEnd === 'string' &&
        rule.postalStart.length === code.length && rule.postalEnd.length === code.length &&
        code >= rule.postalStart && code <= rule.postalEnd) return true;
    return false;
  }
  function postalQuote(addr,lang){
    const bad=code=>({ok:false,code,message:postalCopy[code][Math.max(0,['en','th','zh-Hans','zh-Hant'].indexOf(lang))]});
    if(addr?.country!=='TH'||typeof addr.postcode!=='string'||!/^\d{5}$/.test(addr.postcode))return bad('invalid');
    const rows=tariffs.filter(r=>matchesPostalRule(r,addr.postcode));
    if(rows.length!==1)return bad(rows.length?'conflict':'uncovered');
    const x=rows[0];
    if(!LP_DELIVERY.valid(x)||!x.zone||!x.rev||!LP_CAPACITY.rates(x.itemSatang)&&!LP_CAPACITY.rates(x.satang))return bad('rate');
    return {...x,postcode:addr.postcode,ok:true};
  }
  function quoteShipping(items, addr, state) {
    const eligible=(items||[]).filter(x=>x && !x.isFreeLocked && !x.sponsored && x.originBucket!=='free_locked' && x.originBucket!=='sponsored_creator' && x.shipEligible!==false && x.status!=='BASKETED');
    const postal=postalQuote(addr,state?.lang),lang=state?.lang||'en';
    const boxCap=Number.isSafeInteger(postal.boxSlotCapacity)&&postal.boxSlotCapacity>0?postal.boxSlotCapacity:15;
    const rawCount=LP_CAPACITY.counts(eligible);
    const count=rawCount?{...rawCount,boxes:rawCount.slots>0?Math.ceil(rawCount.slots/boxCap):0}:null;
    const totalSlots=count?.slots??0,totalUnits=count?.pieces??0,totalBoxes=count?.boxes??0;
    const unitBoxRM=LP_CAPACITY.rates(postal.satang)?postal.satang/100:null;
    const unitItemRM=LP_CAPACITY.rates(postal.itemSatang)?postal.itemSatang/100:null;
    if(postal.ok && !LP_CAPACITY.price(count,postal.satang,postal.itemSatang)){
      postal.ok=false;
      const reason=!count?['Check the item and its packaging','ตรวจสอบสินค้าและบรรจุภัณฑ์','商品规格待核对','商品規格待核對']:
        totalBoxes&&unitBoxRM==null?['Card and pack shipping rate unavailable for this zone','ยังไม่ได้กำหนดค่าส่งการ์ดและซองสำหรับพื้นที่นี้','该运区暂不支持卡与散包配送','該運區暫不支援卡與散包配送']:
        ['Sealed box and case rate unavailable for this zone','ยังไม่ได้กำหนดค่าส่งกล่องและลังซีลสำหรับพื้นที่นี้','该运区暂不支持原封盒与整箱配送','該運區暫不支援原封盒與整箱配送'];
      postal.code=!count?'invalid-item':'missing-rate';
      postal.message=reason[Math.max(0,['en','th','zh-Hans','zh-Hant'].indexOf(lang))];
    }
    const valRM = r2(eligible.reduce(function (s, x) { return s + (Number(x.valRM) || 0); }, 0));
    const P = window.PV_PROMOS;
    const availVchs = postal.ok&&totalBoxes>0&&postal.satang>0&&state?.isAuthenticated?(P?.getAvailableShippingVouchers?.()||[]).filter(v=>LP_CAPACITY.voucherLimit(v)>0&&(v.oneBox!==true||LP_CAPACITY.voucherLimit(v)>=postal.satang)):[];
    if (state && state.selectedShipVoucherId === undefined && availVchs.length) state.selectedShipVoucherId = availVchs[0].id;
    const activeVch = (state && state.selectedShipVoucherId) ? availVchs.find(function (v) { return v.id === state.selectedShipVoucherId; }) : null;
    const quote=postal.ok?LP_CAPACITY.price(count,postal.satang,postal.itemSatang,LP_CAPACITY.voucherLimit(activeVch)):null;
    const rawBoxRM=quote?.card??null, itemFeeRM=quote?.sealed??null, voucherDiscountRM=quote?.discount||0;
    const useVouch=voucherDiscountRM>0, boxFeeRM=quote?.net??null;
    const insurancePct=postal.insurancePct,insuranceMinRM=postal.insuranceMinRM;
    const insFeeRM=insuranceFor(valRM,insurancePct,insuranceMinRM);
    const priced=!!eligible.length&&eligible.length===items.length&&eligible.every(it=>Number.isFinite(it.valRM)&&it.valRM>0)&&!!quote&&insFeeRM!==null && Number.isFinite(boxFeeRM);
    const totalFeeRM=priced ? r2(boxFeeRM+insFeeRM) : null;
    const preorderCount = eligible.filter(function (x) { return x.supplyMode === 'PREORDER_QUOTA'; }).length;
    return { eligible, priced, totalUnits,unitItemRM,itemFeeRM,availVchs, insurancePct, insuranceMinRM, postal, unitBoxRM, totalSlots, totalBoxes, boxCap, valRM, useVouch, activeVch, rawBoxRM, voucherDiscountRM, boxFeeRM, insFeeRM, totalFeeRM, preorderCount };
  }

  return { tariffs,matchesPostalRule,postalQuote,quoteShipping, insuranceFor, preview, confirmation, run, resume, register, choose, expiredWhileChoosing };
})();

// Confirm the visible quote and card ownership before recording a demo shipment.
window.PV_VAULT_SHIPPING = (function () {
  'use strict';

  const D = window.PV_DATA;
  const I = window.PV_I18N;
  const G = window.PV_GROWTH;
  const pick = (lang, map) => I.pick(lang || 'en', map);
  const esc = value => D.esc(String(value == null ? '' : value));
  const U = window.PV_VAULT_UI;
  const PAYMENT_MINUTES=30;
  const paymentNote=state=>U.pick(state,`Pay within ${PAYMENT_MINUTES} minutes of creating the order. An unpaid order does not extend the original shipping deadline.`, `Bayar dalam ${PAYMENT_MINUTES} minit selepas pesanan dibuat. Pesanan belum dibayar tidak melanjutkan tempoh permohonan asal.`, `请在下单后 ${PAYMENT_MINUTES} 分钟内支付运费。未付款不会延长原来的发货申请期限。`, `請在下單後 ${PAYMENT_MINUTES} 分鐘內支付運費。未付款不會延長原來的發貨申請期限。`);
  const W = window.PV_PROMO_WALLETS;
  const t = (lang, en, ms, hans, hant) => pick(lang, {en, ms, 'zh-Hans': hans, 'zh-Hant': hant});
  const cards = (lang, count) => t(lang, count + (count === 1 ? ' card' : ' cards'), count + ' kad', count + ' 张卡', count + ' 張卡');
  const money = (st,n)=>'฿'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const modalOpen = () => !document.getElementById('pv-modal-backdrop').classList.contains('hidden');
  const addressKey = a => a ? JSON.stringify([a.id,a.country,a.recipient,a.street,a.postcode,a.myState,a.phone]) : '';
  const itemKey = items => JSON.stringify(items.map(x => [x.id,x.title,x.valRM,x.supplyMode,x.slots,x.sku,x.revision,x.reviewSpec,x.unitCostRM,x.costRevision,x.status,U.deadline(x)]));
  const resolve = items => W.resolveVaultSelection(items).items || [];

  function boxPlan(items, totalBoxes) {
    // Pack slabs first. Each card belongs to exactly one box.
    const boxes = [], assignment = [];
    const ordered = items.map((card,i) => ({i, slots: card.slots})).filter(x=>x.slots>0).sort((a,b) => b.slots-a.slots);
    for (const {i,slots} of ordered) {
      const found = boxes.findIndex(used => used + slots <= 15);
      const box = found < 0 ? boxes.length : found;
      boxes[box] = (boxes[box] || 0) + slots;
      assignment[i] = box+1;
    }
    // Only show a breakdown when it agrees with the shipping quote.
    return boxes.length === totalBoxes && boxes.every(n=>n<=15) ? {boxes,assignment} : null;
  }
  function quoteKey(q) {
    return [q.priced,q.postal.zone,q.postal.rev,q.postal.code, q.insurancePct, q.insuranceMinRM, q.unitBoxRM,q.unitItemRM,q.totalUnits,q.itemFeeRM,q.totalSlots, q.totalBoxes, q.rawBoxRM, q.voucherDiscountRM, q.boxFeeRM, q.insFeeRM, q.totalFeeRM, q.preorderCount, q.activeVch?.id,q.activeVch?.oneBox,q.activeVch?.maxDiscountRM,q.activeVch?.expiresAt,q.activeVch?.reservedRM].join('|');
  }

  function open(items, state, refresh, hooks) {
    const lang = state.lang || 'en';
    const initial = resolve(items);
    initial.forEach(item=>U.remember(item, state));
    const initialKey = itemKey(initial), initialOwner = W.owner();
    const initialOk = !state.accountFrozen && U.owned(initial,state) && initial.every(U.shippable);
    if (!initialOk) {
      state.toast = t(lang, 'Review the selected cards. Some are no longer available for shipping.', 'Semak kad pilihan. Sesetengah kad tidak lagi tersedia untuk penghantaran.', '请重新核对所选卡片，其中部分已不可发货。', '請重新核對所選卡片，其中部分已不可發貨。');
      if (refresh) refresh(true);
      return;
    }

    let addressId = (G.getDefaultAddress && G.getDefaultAddress()?.id) || G.ADDRESS_BOOK[0]?.id || '';
    const rails=()=>[]; // no approved TH payment route yet
    let payRail=rails()[0]?.id||'';
    const selectedRail=()=>rails().find(p=>p.id===payRail);
    const unavailable=t(lang,'No payment method available.','Tiada kaedah bayaran tersedia.','暂无可用的付款方式。','暫無可用的付款方式。');
    let errorMessage = '';
    let busy = false;
    let expanded = false;
    let quoteReviewPending = false;
    const tr = (...args) => t(lang,...args);
    const addressFor = id => G.ADDRESS_BOOK.find(a=>a.id===id);
    const labels = {
      title: t(lang, 'Confirm shipping', 'Sahkan penghantaran', '确认发货', '確認發貨'),
      address: t(lang, 'Delivery address', 'Alamat penghantaran', '收货地址', '收貨地址'),
      manage: t(lang, 'Manage', 'Urus', '管理', '管理'),
      default: t(lang, 'Default', 'Lalai', '默认', '預設'),
      payment: t(lang, 'Payment method', 'Kaedah bayaran', '支付渠道', '支付渠道'),
      shipping: t(lang, 'Base shipping', 'Penghantaran asas', '基础运费', '基礎運費'),
      discount: t(lang, 'Voucher discount', 'Diskaun baucar', '运费券减免', '運費券減免'),
      insurance: t(lang, 'Insurance', 'Insurans', '保价费', '保價費'),
      total: t(lang, 'Total due', 'Jumlah perlu dibayar', '应付合计', '應付合計'),
      available: t(lang, 'Available', 'Tersedia', '可用', '可用'),
      noAddress: t(lang, 'Add a delivery address to continue.', 'Tambah alamat penghantaran untuk meneruskan.', '请先添加收货地址。', '請先新增收貨地址。'),
      noVoucher: t(lang, 'This voucher is no longer available. Review the new total.', 'Baucar ini tidak lagi tersedia. Semak jumlah baharu.', '该运费券已不可用，请核对更新后的金额。', '此運費券已無法使用，請核對更新後的金額。'),
      changed: t(lang, 'Your selection or quote changed. Review it before paying.', 'Pilihan atau sebut harga berubah. Semak sebelum membayar.', '选择或报价已变化，请核对后再支付。', '選擇或報價已變化，請核對後再付款。'),
      confirmTotal: t(lang, 'Review total', 'Semak jumlah', '确认新金额', '確認新金額'),
    };
    const railText={};
    function selection() {
      const current = resolve(items), addr = addressFor(addressId);
      if (state.accountFrozen || W.owner()!==initialOwner || !U.owned(current,state) ||
          itemKey(current)!==initialKey || !current.every(U.shippable) || !addr) return null;
      return {current,addr};
    }
    function parcelInfo(q) {
      const {totalBoxes:count, totalSlots:slots} = q, plan = boxPlan(initial,count);
      const slotText = n => tr(`${n} ${n===1?'slot':'slots'}`,`${n} slot`,`${n} 格`,`${n} 格`);
      const box = i => tr(`Box ${i}`,`Kotak ${i}`,`第 ${i} 箱`,`第 ${i} 箱`);
      const boxes = tr(`${count} ${count===1?'box':'boxes'}`,`${count} kotak`,`${count} 箱`,`${count} 箱`);
      const first = Math.min(...initial.map(U.deadline));
      const cutoff = tr('Request by','Mohon sebelum','申请截止','申請截止');
      const pre = q.preorderCount, sourcing = tr(`${pre} pre-order${pre===1?'':'s'} · 72h to source`,`${pre} pra-tempahan · beli dalam 72j`,
        `${pre} 张预购 · 采购时限 72 小时`,`${pre} 張預購 · 採購時限 72 小時`);
      return `<details class="shp-details" ${expanded?'open':''}>
        <summary>
          <span class="shp-carton">${window.PV_PRIZE.image('DELIVERY',{decorative:true})}</span>
          <span><strong>${esc(LP_CAPACITY.summary(lang,slots,q.totalUnits))}</strong>
            ${Number.isFinite(first)?`<small>${esc(cutoff)} ${esc(U.stamp(first,state))}</small>`:''}
            ${pre?`<small>${esc(sourcing)}</small>`:''}</span>
        </summary>
        ${q.totalFeeRM===0?'':`<small class="shp-time-note">${esc(paymentNote(state))}</small>`}
        ${plan?`<div class="shp-boxes">${plan.boxes.map((n,i)=>`<span>${esc(box(i+1))} · ${esc(slotText(n+'/15'))}</span>`).join('')}</div>`:''}
        <ul>${initial.map((item,i)=>`<li><span>${esc(item.title.replace(/\s*\(Raw NM\)/i,''))}<small>${item.slots===0?esc(LP_CAPACITY.one(lang)):(plan?esc(box(plan.assignment[i]))+' · ':'')+esc(lang==='th'?item.slots+' ช่อง':slotText(item.slots))} · ${esc(U.stamp(U.deadline(item),state))}</small></span><b class="num"><span class="fmv-label">FMV</span> ${esc(money(state,item.valRM))}</b></li>`).join('')}</ul>
      </details>`;
    }
    function addressInfo(addr) {
      const tag = a => (a.tag==='Home'?tr('Home','Rumah','住宅','住宅'):a.tag==='Office'?tr('Office','Pejabat','公司','公司'):a.tag);
      const options = G.ADDRESS_BOOK.map(a=>`<option value="${esc(a.id)}" ${a.id===addressId?'selected':''}>${esc(a.recipient)} · ${esc(tag(a))}${a.isDefault?' ('+esc(labels.default)+')':''}</option>`).join('');
      return `<section class="shp-address">
        <div><h3>${esc(labels.address)}</h3><button type="button" id="shp-manage-addr">${esc(labels.manage)}</button></div>
        ${addr?`<select class="field-select" id="shp-addr-sel" aria-label="${esc(labels.address)}">${options}</select>
        <p>${esc(addr.street)}, ${esc(addr.postcode)} ${esc(addr.myState)}<br><span class="num">${esc(addr.phone)}</span></p>`:`<p>${esc(labels.noAddress)}</p>`}
      </section>`;
    }
    function railInfo(){
      const options=rails();
      const note=options.find(p=>p.id==='qrscan')?.desc;
      return `<section><h3>${esc(labels.payment)}</h3>
        ${options.length?`<div class="shp-payment-grid" role="group" aria-label="${esc(labels.payment)}">
          ${options.map(({id,name})=>`<button type="button" data-shp-rail="${esc(name)}" data-rail-id="${esc(id)}" aria-pressed="${payRail===id}"
            aria-label="${esc(railText[id]+' · '+labels.available)}" ${id==='qrscan'&&note?'aria-describedby="shp-qr-hint"':''}><span aria-hidden="true">${window.PV_BRAND_ICONS.renderChannelLogo(id,24)}</span>
            <strong>${esc(railText[id])}</strong></button>`).join('')}
        </div>`:`<p role="status">${esc(unavailable)}</p>`}
        ${note?`<p id="shp-qr-hint" class="shp-note" ${payRail==='qrscan'?'':'hidden'}>${esc(note)}</p>`:''}</section>`;
    }
    function fees(q) {
      const zone = q.postal.zone;
      const floor=money(state,q.insuranceMinRM), pct=q.insurancePct;
      const insLabel = pct===0 ? tr('Waived','Dikecualikan','免收','免收')
        : q.insFeeRM===q.insuranceMinRM && q.valRM*pct<q.insuranceMinRM*100
          ? tr('Min. ','Min. ','最低 ','最低 ')+floor : `FMV ${money(state,q.valRM)} × ${pct}%`;
      const row = (label,n,cls='',negative=false)=>`<div class="${cls}"><span>${esc(label)}</span><b class="num">${negative?'−':''}${esc(money(state,n))}</b></div>`;
      return `<section class="shp-fees" aria-label="${esc(labels.total)}">
        ${q.totalBoxes?row(labels.shipping+' · '+zone+' × '+q.totalBoxes, q.rawBoxRM):''}
        ${q.totalUnits?row(pick(lang,{en:'Sealed box or case',th:'กล่องหรือลังซีล','zh-Hans':'原封盒或整箱','zh-Hant':'原封盒或整箱'})+' · '+money(state,q.unitItemRM)+' × '+q.totalUnits,q.itemFeeRM):''}
        ${q.useVouch?row(labels.discount,q.voucherDiscountRM,'shp-discount',true):''}
        ${row(labels.insurance+' · '+insLabel,q.insFeeRM)}
        ${row(labels.total,q.totalFeeRM,'shp-total')}
      </section>`;
    }
    function manageAddresses(offset) {
      const model={...state,addrFormOpen:!G.ADDRESS_BOOK.length,editingAddrId:'',addrDraft:null,addrFormErr:'',addrErrField:''};
      const back=tr('Back to shipping','Kembali ke penghantaran','返回发货','返回發貨');
      const original = addressFor(addressId);
      const beforeQuote = original && hooks.quoteShipping(initial,original,state);
      let returned=false;
      function resume(id) {
        if(returned)return;
        returned=true;
        if(W.owner()!==initialOwner || !state.isAuthenticated){hooks.closeModal();refresh();return;}
        const current=G.getDefaultAddress()?.id;
        const preserved=addressFor(addressId)?.id;
        addressId=(id && addressFor(id)?.id)||preserved||current||'';
        const after=addressFor(addressId), afterQuote=after&&hooks.quoteShipping(initial,after,state);
        quoteReviewPending ||= !!beforeQuote && !!afterQuote && quoteKey(beforeQuote)!==quoteKey(afterQuote);
        errorMessage='';
        renderBody('#shp-manage-addr',offset);
      }
      function draw() {
        const editing=model.editingAddrId, first=G.ADDRESS_BOOK[0]?.id;
        hooks.openModal(labels.address,`<section class="shp-address-book">
          <button type="button" class="btn-ghost" id="shp-resume">← ${esc(back)}</button>
          ${G.renderAddressesTab(model)}
        </section>`,true,null,()=>{
          if(!returned && state.view==='vault' && state.isAuthenticated && W.owner()===initialOwner)resume();
        });
        const el=document.querySelector('#pv-modal-body .shp-address-book');
        el.querySelector('#shp-resume').onclick=()=>resume();
        const add=el.querySelector('[data-empty-act="add-addr"]');
        if(add)add.onclick=()=>{model.addrFormOpen=true;draw();};
        G.bindAddressesEvents(el,model,draw,()=>{
          if(!el.isConnected || !modalOpen())return;
          const added=G.ADDRESS_BOOK[0]?.id;
          resume(editing||(added!==first?added:''));
        });
      }
      draw();
    }
    function renderBody(focus,offset=0) {
      const addr=addressFor(addressId), q=hooks.quoteShipping(initial,addr,state);
      const shownAddress=addressKey(addr), shownQuote=quoteKey(q);
      const missing=tr('Shipping quote unavailable','Caj belum tersedia','运费暂不可用','運費暫不可用');
      const amount=q.priced ? money(state,q.totalFeeRM) : '—';
      const waived=q.priced && q.totalFeeRM===0;
      const pay=waived?labels.title:tr(`Pay ${amount}`,`Bayar ${amount}`,`支付 ${amount}`,`支付 ${amount}`);
      if (!selectedRail()) payRail=rails()[0]?.id||'';
      const ready=q.priced && !!selection() && (waived||selectedRail()) && !busy;
      hooks.openModal(labels.title,`<section class="shp-modal" data-no-i18n="1">
        <div class="shp-scroll">
          ${parcelInfo(q)}${addressInfo(addr)}${q.priced?W.renderShippingVoucherPicker(state,q.availVchs):''}${waived||!q.priced?'':railInfo()}
          
          ${q.priced?fees(q):`<section class="shp-fees" role="status">${esc(q.postal.message||missing)}</section>`}
        </div>
        <footer class="shp-footer">
          ${errorMessage?`<p tabindex="-1" id="shp-error" role="alert">${esc(errorMessage)}</p>`:''}
          <button type="button" class="btn-cobalt" id="shp-pay-dispatch-btn" data-review="${quoteReviewPending?'1':'0'}" ${ready?'':'disabled'}>${quoteReviewPending||waived?'':D.ICONS.lock}<span aria-live="polite">${esc(!q.priced?missing:quoteReviewPending?labels.confirmTotal+' '+amount:pay)}</span></button>
        </footer>
      </section>`,true);
      const root=document.querySelector('#pv-modal-card .shp-modal');
      const $=sel=>root.querySelector(sel), scroll=$('.shp-scroll');
      const submit=$('#shp-pay-dispatch-btn');
      scroll.scrollTop=offset;
      $('.shp-details').ontoggle=e=>{ if(root.isConnected) expanded=e.target.open; };
      const update=next=>{errorMessage=''; renderBody(next,scroll.scrollTop);};
      $('#shp-addr-sel')?.addEventListener('change',e=>{
        if (busy) return;
        const before=addressFor(addressId), beforeQuote=before&&hooks.quoteShipping(initial,before,state);
        addressId=e.target.value;
        const after=addressFor(addressId), afterQuote=after&&hooks.quoteShipping(initial,after,state);
        quoteReviewPending=!!beforeQuote&&!!afterQuote&&quoteKey(beforeQuote)!==quoteKey(afterQuote);
        update('.shp-address .pv-select-trigger, #shp-addr-sel:not([hidden]):not(.pv-native-select-hidden)');
      });
      root.querySelectorAll('[data-ship-vch]').forEach((btn,i)=>btn.onclick=()=>{
        if (busy) return;
        const id=btn.dataset.shipVch;
        state.selectedShipVoucherId=state.selectedShipVoucherId===id?null:id;
        update(i);
      });
      root.querySelectorAll('[data-shp-rail]').forEach(btn=>btn.onclick=()=>{
        if(busy || submit.disabled) return;
        payRail=btn.dataset.railId;
        const hint=$('#shp-qr-hint');if(hint)hint.hidden=payRail!=='qrscan';
        root.querySelectorAll('[data-shp-rail]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
      });
      $('#shp-manage-addr').onclick=()=>{
        if (busy) return;
        manageAddresses(scroll.scrollTop);
      };
      function retry(message) {
        busy=false;
        if(!root.isConnected || !modalOpen()) return;
        errorMessage=message;
        if (!selection() && addr) {
          hooks.closeModal(); state.toast=message; refresh(); return;
        }
        renderBody('#shp-error',scroll.scrollTop);
      }
      function quoteCurrent() {
        const live=selection();
        return root.isConnected && modalOpen() && live && (waived||selectedRail()) && addressKey(live.addr)===shownAddress &&
          quoteKey(hooks.quoteShipping(live.current,live.addr,state))===shownQuote;
      }
      window.PV_UI_UX.onClick(submit,async function () {
        if (busy) return;
        if (!q.priced || !quoteCurrent()) return retry(labels.changed);
        if (quoteReviewPending) {
          quoteReviewPending=false;
          renderBody('#shp-pay-dispatch-btn',scroll.scrollTop);
          return;
        }
        busy=true;
        const live=selection();
        const failed=tr('Shipping could not be completed. Try again.','Penghantaran gagal. Cuba lagi.','发货未完成，请重试。','發貨未完成，請重試。');
        let transaction;
        try {
          transaction=prepareRecord(live.current,q,waived?null:selectedRail().name,root,live.addr);
          if(!transaction)return retry(failed);
          if(q.activeVch) {
            const used=await window.PV_PROMOS.consumeShippingVoucher(q.activeVch.id,q.voucherDiscountRM,quoteCurrent,transaction.id,transaction.apply);
            if(!used)return retry(labels.noVoucher);
            state.selectedShipVoucherId=undefined;
          }else transaction.apply();
        } catch { transaction?.rollback();return retry(failed); }
        transaction.finish();
      });
      const target = typeof focus==='number'?root.querySelectorAll('[data-ship-vch]')[focus]:focus?$(focus):null;
      target?.focus({preventScroll:true});
    }
    function prepareRecord(selected,quoted,rail,mount,address) {
      // Build a reversible parcel transaction; the voucher is consumed only after apply succeeds.
      const tables=[D.VAULT_ITEMS,D.PROCUREMENT_ORDERS,D.SHIPMENT_ROWS,D.ORDERS,D.REVENUE_STATS];
      if(tables.some(t=>!Object.isExtensible(t)))return null;
      const date=window.PV_PROMOS.getClockDate();
      const ref = 'PKG-'+date.replaceAll('-','')+'-' + String(210 + D.SHIPMENT_ROWS.length), shpRef = 'SHP-TH-' + Math.random().toString(36).slice(2, 10).toUpperCase();
      const shipDeadlineAt = new Date(Math.min(...selected.map(U.deadline))).toISOString();
      const waived=quoted.totalFeeRM===0;
      const payExpiresAt = waived?null:new Date(Date.parse(date+'T12:00:00+07:00') + PAYMENT_MINUTES*60*1000).toISOString();
      const addressSnapshot = {addressId: address.id, tag: address.tag, country:'TH',zone: quoted.postal.zone,tariffVersion:quoted.postal.rev, recipient: address.recipient,
        street: address.street, postcode: address.postcode, myState: address.myState, phone: address.phone};
      const ids=new Set(selected.map(x=>x.id));
      const purchase=selected.filter(it=>it.supplyMode==='PREORDER_QUOTA').map((it,i)=>{
        const sku=D.POOL_ITEMS.find(p=>it.skuId ? p.id===it.skuId : p.title===it.title);
        const grade=window.PV_SLAB.parseGrade(it);
        const target=grade ? grade.entity+' '+grade.score : (it.condition || (it.slots===1?'RAW':''));
        return {id: 'PRC-'+date.slice(0,7).replace('-','')+'-' + String(10 + D.PROCUREMENT_ORDERS.length + i), parcelId: ref, vaultItemId: it.id, country: 'TH', uid: state.userUid, skuId: it.skuId || sku?.id || '', title: it.title,
          sku:it.sku,revision:it.revision,reviewSpec:structuredClone(it.reviewSpec),gradeTarget:LP_CAPACITY.label('zh-Hans',it.reviewSpec?.unit)||target, frozenValRM: it.valRM, soldAtRM: it.valRM, cMaxRM:it.cMaxRM,costCurrency:it.costCurrency,supplyRevision:it.supplyRevision,guaranteeRM:it.guaranteeRM,
          liveMarketRM: sku?.valRM, actualCostRM: 0, slaHoursLeft: 72, status: 'TO_BUY', buyer: '', boughtAt: '', certNo: '', verifiedGrade: '', resolution: ''};
      });
      if(purchase.some(o=>!o.supplyRevision||o.costCurrency!=='THB'||!(o.guaranteeRM>=o.cMaxRM&&o.cMaxRM>0)||!(o.liveMarketRM>0)))return null;
      const createdProc=purchase.length;
      const shipment={id: ref, tariffVersion:quoted.postal.rev,wh:quoted.postal.wh,snapshotSite:'th', country: 'TH', uid: state.userUid, handle: window.PV_ACCOUNT_SESSION.maskHandle(state.userHandle), zone: quoted.postal.zone, slotsUsed: quoted.totalSlots, unitBoxRM:quoted.unitBoxRM,unitItemRM:quoted.unitItemRM,unitsUsed:quoted.totalUnits,itemFeeRM:quoted.itemFeeRM,
        voucherId: quoted.useVouch ? quoted.activeVch.id : null, voucherUntil: quoted.useVouch ? quoted.activeVch.expiresAt : null,
        voucherFaceRM: quoted.useVouch ? quoted.activeVch.maxDiscountRM : null,
        voucherOneBox: quoted.useVouch && quoted.activeVch.oneBox===true,
        insurancePct: quoted.insurancePct, insuranceMinRM: quoted.insuranceMinRM, voucherDiscountRM: quoted.voucherDiscountRM || 0, boxFeeRM: quoted.boxFeeRM, insFeeRM: quoted.insFeeRM, feePaidRM: quoted.totalFeeRM,
        addressId: address.id, addressSnapshot, shipDeadlineAt, payExpiresAt, paymentStatus: waived?'NOT_REQUIRED':'PAID', paymentQueryStatus: 'NOT_REQUIRED',
        paymentWindowMinutes: waived?0:PAYMENT_MINUTES, latePaymentPolicy: waived?null:'REFUND_TO_ORIGINAL_RAIL',
        shpRef, paymentMethod: rail, status: createdProc > 0 ? 'WAITING_BUY' : 'READY_TO_SHIP', pendingProcCount: createdProc,
        items: selected.map(it => ({...window.PV_VAULT_INSPECT.publicCard(it), id: it.id, historyId: it.historyId, skuId: it.skuId || it.id, title: it.title, valRM: it.valRM, slots:it.slots,sku:it.sku,revision:it.revision,condition:it.condition,reviewSpec:structuredClone(it.reviewSpec),supplyMode: it.supplyMode || 'IN_VAULT', ready: it.supplyMode !== 'PREORDER_QUOTA'})),
        itemsMeta: selected.map(it => ({id: it.id,unitCostRM:it.unitCostRM,costRevision:it.costRevision,costCurrency:it.costCurrency, skuId: it.skuId || it.id, title: it.title, valRM: it.valRM, slots:it.slots,sku:it.sku,revision:it.revision,condition:it.condition,reviewSpec:structuredClone(it.reviewSpec),supplyMode: it.supplyMode || 'IN_VAULT'})),
        trackingNo: '', carrier: '', actualCarrierCostRM: 0, cogsRM: 0};
      const statusStr=createdProc?'Sourcing ('+createdProc+' · 72h)':'Ready to Ship';
      const order={id: ref, snapshotSite:'th',tariffVersion:quoted.postal.rev,wh:quoted.postal.wh,date, uid: state.userUid || D.USER_WATERMARK.uid, kind: 'shipment', paymentMethod: rail, label: '15-Slot Shipment',
        detail: quoted.postal.zone+' · '+LP_CAPACITY.summary(state.lang,quoted.totalSlots,quoted.totalUnits), amountRM: quoted.totalFeeRM, status: statusStr, chip: createdProc > 0 ? 'warn' : 'ok', shpRef,
        addressId: address.id, addressSnapshot, shipDeadlineAt, payExpiresAt, paymentStatus: waived?'NOT_REQUIRED':'PAID', paymentQueryStatus: 'NOT_REQUIRED', paymentWindowMinutes: waived?0:PAYMENT_MINUTES,
        latePaymentPolicy: waived?null:'REFUND_TO_ORIGINAL_RAIL'};
      const stats=D.REVENUE_STATS;
      const shipping=hooks.r2(stats.shipRM+quoted.boxFeeRM), insurance=hooks.r2((stats.insuranceReserveRM||0)+quoted.insFeeRM);
      const before = {vault:D.VAULT_ITEMS.slice(),procurement:D.PROCUREMENT_ORDERS.slice(),shipments:D.SHIPMENT_ROWS.slice(),orders:D.ORDERS.slice(),lastShipmentOrder:state.lastShipmentOrder,
        shipParcels:stats.shipParcels,shipRM:stats.shipRM,insuranceReserveRM:stats.insuranceReserveRM};
      const apply=()=>{
        for(let i=D.VAULT_ITEMS.length-1;i>=0;i--)if(ids.has(D.VAULT_ITEMS[i].id))D.VAULT_ITEMS.splice(i,1);
        D.PROCUREMENT_ORDERS.unshift(...purchase);
        D.SHIPMENT_ROWS.unshift(shipment);
        D.ORDERS.unshift(order);
        state.lastShipmentOrder=order.id;
        stats.shipParcels+=1;stats.shipRM=shipping;stats.insuranceReserveRM=insurance;
      };
      const rollback=()=>{
        const restore=(target,source)=>target.splice(0,target.length,...source);
        restore(D.VAULT_ITEMS,before.vault); restore(D.PROCUREMENT_ORDERS,before.procurement); restore(D.SHIPMENT_ROWS,before.shipments); restore(D.ORDERS,before.orders);
        state.lastShipmentOrder=before.lastShipmentOrder; stats.shipParcels=before.shipParcels; stats.shipRM=before.shipRM; stats.insuranceReserveRM=before.insuranceReserveRM;
      };
      const finish=()=>{
        if(modalOpen()&&mount.isConnected)hooks.closeModal();
        const paid=money(state,quoted.totalFeeRM);
        const action=tr('Shipping request submitted','Permohonan penghantaran dihantar','发货申请已提交','發貨申請已提交');
        window.PV_FEEDBACK.flash(state,waived?action:tr(
          action+' · Paid '+paid, action+' · Dibayar '+paid,
          action+' · 已付 '+paid, action+' · 已付 '+paid));
        refresh();
        window.PV_VAULT_FOCUS.focusView('#view-vault-mount');
      };
      return {id:ref,apply,rollback,finish};
    }
    renderBody();
  }

  return {open,paymentNote};
})();

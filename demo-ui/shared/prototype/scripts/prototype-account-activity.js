// Account order tabs share their layout. Each tab owns its receipt semantics.
window.PV_ACCOUNT_ACTIVITY = (function () {
  'use strict';
  const D = window.PV_DATA;
  const COPY_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const TX = {
    th: {cardsCnt:'{n} ใบ',cardsLabel:'การ์ด',legsCnt:'{n} รายการ',westMy:'มาเลเซียฝั่งตะวันตก',eastMy:'มาเลเซียฝั่งตะวันออก',slots:'{used}/{total} ช่อง',box:'{n} กล่อง',ariaBb:'ยอดขายคืน',ariaCo:'ยอดถอนสุทธิ',ariaShip:'ค่าส่ง',ariaPull:'ค่าเปิดซอง',stCompleted:'สำเร็จ',stPending:'รอดำเนินการ',stPendingFull:'รอตรวจสอบ · ยังไม่ได้จ่าย',stOnHold:'ระงับชั่วคราว',stProcessing:'กำลังดำเนินการ',stCancelled:'ยกเลิกและคืนแล้ว',stRejected:'ปฏิเสธและคืนแล้ว',stPaid:'จ่ายแล้ว',stHeld:'ระงับไว้',stFailed:'ไม่สำเร็จ',stExpired:'หมดอายุ',stReversed:'กลับรายการแล้ว',stRefunded:'คืนเงินแล้ว',stUnknown:'ไม่ทราบสถานะ',stRedeemed:'แลกแล้ว',stBonusLocked:'ล็อกอยู่',orders:'คำสั่งซื้อ',navAria:'ประเภทคำสั่งซื้อ',tBuybacks:'ประวัติขายคืน',sBuybacks:'ขายคืน',tCashouts:'ประวัติถอนเงิน',sCashouts:'ถอนเงิน',tDeposits:'ประวัติเติมเงิน',sDeposits:'เติมเงิน',tShipments:'ประวัติการจัดส่ง',sShipments:'จัดส่ง',tHistory:'ประวัติเปิดซอง',sHistory:'เปิดซอง',credited:'เข้าบัญชีแล้ว',stWorking:'กำลังดำเนินการ',stReady:'พร้อมส่ง',stDispatched:'จัดส่งแล้ว',stInVault:'อยู่ในคลัง',stBoughtBack:'ขายคืนแล้ว',stCashedOut:'ถอนแล้ว',verify:'ตรวจสอบ',cancel:'ยกเลิก',promoCode:'รหัสโปรโมชัน',promoBonus:'โบนัส',ariaDep:'ยอดเติมเงิน'},
    en: {
      orders: 'Orders', navAria: 'Order categories',
      tBuybacks: 'Sell Back History', sBuybacks: 'Sell Back',
      tCashouts: 'Cashout History', sCashouts: 'Cashout',
      tDeposits: 'Top-Up History', sDeposits: 'Top-Up',
      tShipments: 'Shipping History', sShipments: 'Shipping',
      tHistory: 'Pull History', sHistory: 'Pulls',
      creditedBal: 'Credited to Balance · 93%', credited: 'Credited',
      splitPayout: 'Cashout', legsCnt: '{n} payments', cardsCnt: '{n} Cards',
      stCompleted: 'Completed', stPending: 'Pending', stPendingFull: 'Pending Review · Unpaid',
      stOnHold: 'On Hold', stProcessing: 'Processing', stCancelled: 'Cancelled · Returned',
      stRejected: 'Rejected · Returned', stPaid: 'Paid', stHeld: 'Held', stFailed: 'Failed',
      stExpired: 'Expired', stReversed: 'Reversed', stRefunded: 'Refunded', stUnknown: 'Status unknown',
      stRedeemed: 'Redeemed', stBonusLocked: 'Locked', stWorking: 'Processing', stReady: 'Ready to Ship', stDispatched: 'Dispatched',
      stInVault: 'In Vault', stBoughtBack: 'Sold Back', stCashedOut: 'Cashed Out',
      cancel: 'Cancel', verify: 'Verify', pullRef: 'Pull {id}', cardVal: 'FMV {v}',
      awaitCourier: 'Awaiting courier pickup', copyTrack: 'Copy tracking number', copied: 'Copied',
      promoCode: 'Promo Code', promoBonus: 'Bonus',
      ariaBb: 'Sell Back credit', ariaCo: 'Net payout', ariaDep: 'Deposit amount', ariaShip: 'Shipping fee', ariaPull: 'Pull cost', bbMeta: 'FMV {v} · Sell Back 93%', westMy: 'West MY', eastMy: 'East MY', slots: '{used}/{total} slots', box: '{n} box', cardsLabel: 'Cards', stSourcing: 'Sourcing',
    },
    ms: {
      orders: 'Pesanan', navAria: 'Kategori pesanan',
      tBuybacks: 'Rekod Jual Balik', sBuybacks: 'Jual balik',
      tCashouts: 'Rekod Tunai', sCashouts: 'Tunai',
      tDeposits: 'Rekod Deposit', sDeposits: 'Deposit',
      tShipments: 'Rekod Penghantaran', sShipments: 'Pos',
      tHistory: 'Rekod Buka Pek', sHistory: 'Buka pek',
      creditedBal: 'Dikreditkan ke Baki · 93%', credited: 'Dikreditkan',
      splitPayout: 'Tunai', legsCnt: '{n} bayaran', cardsCnt: '{n} Kad',
      stCompleted: 'Selesai', stPending: 'Menunggu', stPendingFull: 'Menunggu Semakan · Belum Dibayar',
      stOnHold: 'Ditahan', stProcessing: 'Diproses', stCancelled: 'Dibatalkan · Dipulangkan',
      stRejected: 'Ditolak · Dipulangkan', stPaid: 'Dibayar', stHeld: 'Ditahan', stFailed: 'Gagal',
      stExpired: 'Tamat tempoh', stReversed: 'Dibalikkan', stRefunded: 'Dipulangkan', stUnknown: 'Belum diketahui',
      stRedeemed: 'Ditebus', stBonusLocked: 'Terkunci', stWorking: 'Diproses', stReady: 'Sedia Dihantar', stDispatched: 'Telah Dihantar',
      stInVault: 'Dalam Koleksi', stBoughtBack: 'Dijual Balik', stCashedOut: 'Ditunaikan',
      cancel: 'Batal', verify: 'Sahkan', pullRef: 'Bukaan {id}', cardVal: 'FMV {v}',
      awaitCourier: 'Menunggu kurier', copyTrack: 'Salin nombor penjejakan', copied: 'Disalin',
      promoCode: 'Kod Promosi', promoBonus: 'Bonus',
      ariaBb: 'Kredit jual balik', ariaCo: 'Bayaran bersih', ariaDep: 'Amaun deposit', ariaShip: 'Kos pos', ariaPull: 'Kos pek', bbMeta: 'FMV {v} · Jual balik 93%', westMy: 'Semenanjung', eastMy: 'Sabah/Sarawak', slots: '{used}/{total} slot', box: '{n} kotak', cardsLabel: 'Kad', stSourcing: 'Dalam perolehan',
    },
    'zh-Hans': {
      orders: '订单', navAria: '订单分类',
      tBuybacks: '卖回记录', sBuybacks: '卖回',
      tCashouts: '折现记录', sCashouts: '折现',
      tDeposits: '充值记录', sDeposits: '充值',
      tShipments: '发货记录', sShipments: '发货',
      tHistory: '拆卡记录', sHistory: '拆卡',
      creditedBal: '已入站内余额 · 93%', credited: '已入账',
      splitPayout: '折现', legsCnt: '{n} 笔打款', cardsCnt: '{n} 张卡',
      stCompleted: '已到账', stPending: '审核中', stPendingFull: '待审核 · 尚未打款',
      stOnHold: '等待核对', stProcessing: '打款中', stCancelled: '已取消 · 已退卡',
      stRejected: '已驳回 · 已退卡', stPaid: '已打款', stHeld: '已挂起', stFailed: '失败',
      stExpired: '已过期', stReversed: '已冲正', stRefunded: '已退款', stUnknown: '待核实',
      stRedeemed: '已兑换', stBonusLocked: '待解锁', stWorking: '处理中', stReady: '待出库', stDispatched: '已发出',
      stInVault: '在藏品库', stBoughtBack: '已卖回', stCashedOut: '已折现',
      cancel: '取消', verify: '验真', pullRef: '拆卡 {id}', cardVal: 'FMV {v}',
      awaitCourier: '等待快递揽收', copyTrack: '复制快递单号', copied: '已复制',
      promoCode: '兑换码', promoBonus: '赠金',
      ariaBb: '卖回入账', ariaCo: '折现净额', ariaDep: '充值金额', ariaShip: '运费支出', ariaPull: '拆卡支出', bbMeta: 'FMV {v} · 卖回 93%', westMy: '西马', eastMy: '东马', slots: '{used}/{total} 格', box: '{n} 箱', cardsLabel: '卡牌', stSourcing: '采购中',
    },
    'zh-Hant': {
      orders: '訂單', navAria: '訂單分類',
      tBuybacks: '賣回紀錄', sBuybacks: '賣回',
      tCashouts: '折現紀錄', sCashouts: '折現',
      tDeposits: '儲值紀錄', sDeposits: '儲值',
      tShipments: '出貨紀錄', sShipments: '出貨',
      tHistory: '拆卡紀錄', sHistory: '拆卡',
      creditedBal: '已入站內餘額 · 93%', credited: '已入帳',
      splitPayout: '折現', legsCnt: '{n} 筆付款', cardsCnt: '{n} 張卡',
      stCompleted: '已到帳', stPending: '審核中', stPendingFull: '待審核 · 尚未撥款',
      stOnHold: '等待核對', stProcessing: '撥款中', stCancelled: '已取消 · 已退卡',
      stRejected: '已駁回 · 已退卡', stPaid: '已撥款', stHeld: '已掛起', stFailed: '失敗',
      stExpired: '已過期', stReversed: '已沖正', stRefunded: '已退款', stUnknown: '待核實',
      stRedeemed: '已兌換', stBonusLocked: '待解鎖', stWorking: '處理中', stReady: '待出庫', stDispatched: '已出貨',
      stInVault: '在收藏庫', stBoughtBack: '已賣回', stCashedOut: '已折現',
      cancel: '取消', verify: '驗證', pullRef: '拆卡 {id}', cardVal: 'FMV {v}',
      awaitCourier: '等待快遞攬收', copyTrack: '複製快遞單號', copied: '已複製',
      promoCode: '兌換碼', promoBonus: '贈金',
      ariaBb: '賣回入帳', ariaCo: '折現淨額', ariaDep: '儲值金額', ariaShip: '運費支出', ariaPull: '拆卡支出', bbMeta: 'FMV {v} · 賣回 93%', westMy: '西馬', eastMy: '東馬', slots: '{used}/{total} 格', box: '{n} 箱', cardsLabel: '卡牌', stSourcing: '採購中',
    }
  };

  function L(state, key, vars) {
    const loc = TX[(state && state.lang) || 'en'] || TX.en;
    return String(loc[key] || TX.en[key] || key).replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
  }

  function normSub(raw) {
    if (raw === 'payouts' || raw === 'sales') return 'cashouts';
    return ['buybacks', 'cashouts', 'deposits', 'shipments', 'history'].indexOf(raw) >= 0 ? raw : 'buybacks';
  }
  function localizeShipmentDetail(raw, state) { return String(raw || '').split(/\s*·\s*/).map(function (part) { return part.replace(/^West MY$/i, L(state, 'westMy')).replace(/^East MY$/i, L(state, 'eastMy')).replace(/^(\d+)\s*\/\s*(\d+)\s*slots?$/i, function (_, used, total) { return L(state, 'slots', { used: used, total: total }); }).replace(/^(\d+)\s*box(?:es)?$/i, function (_, n) { return state.lang==='en' && Number(n)!==1 ? n+' boxes' : L(state, 'box', { n: n }); }).replace(/^Awaiting courier pickup$/i, L(state, 'awaitCourier')); }).join(' · '); }

  function cashoutStatus(o, ar, state) {
    const dispatched = !!(ar && ar.firstDispatchedAt);
    const rawSt = String((ar && ar.status) || o.status || '');
    if (o.rejectedByOps || rawSt === 'REJECTED') return { short: L(state, 'stRejected'), full: L(state, 'stRejected'), cls: 'err', amtCls: 'is-void', canCancel: false };
    if (o.cancelled || rawSt === 'CANCELLED_UNEXECUTED') return { short: L(state, 'stCancelled'), full: L(state, 'stCancelled'), cls: 'warn', amtCls: 'is-void', canCancel: false };
    if (rawSt === 'COMPLETED' || /^completed\b/i.test(rawSt)) return { short: L(state, 'stCompleted'), full: L(state, 'stCompleted'), cls: 'ok', amtCls: '', canCancel: false };
    if (rawSt === 'ON_HOLD' || /on\s*hold/i.test(rawSt)) return { short: L(state, 'stOnHold'), full: L(state, 'stOnHold'), cls: 'warn', amtCls: 'is-pending', canCancel: !!(o.cancelable && !dispatched) };
    if (rawSt === 'UNKNOWN' || (ar?.payoutLegs||[]).some(l=>l.status==='UNKNOWN')) {
      const note=window.PV_VAULT_UI.pick(state,'Verifying','Sedang disemak','核对中','核對中');
      return {short:note,full:note,cls:'warn',amtCls:'is-pending',canCancel:false};
    }
    if (['FAILED','FAILED_CONFIRMED'].includes(rawSt) || (ar?.payoutLegs||[]).some(l=>['FAILED','FAILED_CONFIRMED'].includes(l.status))) {
      const note=rawSt==='PARTIALLY_PAID'?window.PV_VAULT_UI.pick(state,'Partly failed','Sebahagian gagal','部分失败','部分失敗'):L(state,'stFailed');
      return {short:note,full:note,cls:'err',amtCls:'is-pending',canCancel:false};
    }
    if (rawSt === 'PARTIALLY_PAID') return window.PV_PAYOUT_ROUTING.orderStatus(state);
    if (rawSt === 'DISPATCHING' || dispatched) return { short: L(state, 'stProcessing'), full: L(state, 'stProcessing'), cls: 'cobalt', amtCls: 'is-pending', canCancel: false };
    return { short: L(state, 'stPending'), full: L(state, 'stPendingFull'), cls: 'warn', amtCls: 'is-pending', canCancel: !!(o.cancelable && !dispatched) };
  }

  function legStatusMeta(st, state) {
    const u = String(st || '').toUpperCase();
    if (u === 'PAID') return { txt: L(state, 'stPaid'), cls: 'ok' };
    if (u === 'FAILED' || u === 'FAILED_CONFIRMED') return { txt: L(state, 'stFailed'), cls: 'err' };
    if (u === 'CANCELLED' || u === 'CANCELLED_UNEXECUTED') return { txt: L(state, 'cancel'), cls: 'warn' };
    if (u === 'DISPATCHING' || u === 'SUBMITTED') return { txt: L(state, 'stProcessing'), cls: 'cobalt' };
    if (u === 'HELD') return { txt: L(state, 'stHeld'), cls: 'warn' };
    return { txt: L(state, 'stPending'), cls: 'warn' };
  }

  const V=window.PV_ORDER_ROWS, esc=D.esc;
  const pick=(s,...v)=>window.PV_VAULT_UI.pick(s,...v);
  const money=(n,s,row)=>Number.isFinite(n)?D.fmtMoney(n,row?.snapshotSite||s.site):'—';
  const groupName=(h,s)=>D.packName ? D.packName(h.packId||h.pack,s.lang) : (h.pack||'');
  const isSell=d=>/buyback|sell\s*back|卖回|賣回|回购|回購/i.test(d||'');
  function renderBuybacks(list,state) {
    if(!list.length)return window.PV_UI_UX.renderEmpty('buybacks',state.lang);
    return list.map(h=>{
      const d=String(h.disposition||''), stored=d.match(/\+RM\s*([\d,.]+)/), rate=d.match(/([\d.]+)%/);
      const pct=rate?Number(rate[1]):null;
      const credit=h.creditRM??(stored&&h.snapshotSite==='my'?Number(stored[1].replaceAll(',','')):null);
      const sub=[Number.isFinite(h.valRM)?'FMV '+money(h.valRM,state,{snapshotSite:h.saleSite||h.snapshotSite}):'',rate?rate[0]:''].filter(Boolean).join(' · ');
      const detail=V.cards([h],h,state)+V.foot([groupName(h,state),h.id]);
      return V.row({kind:'buyback',id:h.id,title:window.PV_VAULT_UI.playerTitle({title:h.item},state.lang),thumb:V.art([h],h),date:(h.soldOn||h.date||'')+((h.saleSite||h.snapshotSite)==='my'?' · MYR':''),
        meta:esc(sub),tag:Number.isFinite(credit)?L(state,'credited'):L(state,'stProcessing'),tone:Number.isFinite(credit)?'ok':'warn',label:L(state,'ariaBb'),
        amount:(Number.isFinite(credit)?'+':'')+money(credit,state,{snapshotSite:h.saleSite||h.snapshotSite}),detail});
    }).join('');
  }

  function renderCashouts(list, state) {
    if (!list.length) return window.PV_UI_UX.renderEmpty('cashouts', state.lang);
    return list.map(function (o) {
      const ar = D.SELLBACK_ROWS.find(r=>r.id===o.id && ownsRow(r,state));
      return window.PV_PAYOUT_RECOVERY.playerReview(ar,state) ||
        window.PV_CASHOUT_HISTORY.render(o,ar,state,L,cashoutStatus(o,ar,state),legStatusMeta);
    }).join('');
  }

  function paymentIcon(dep) {
    const brand=window.PV_BRAND_ICONS, method=String(dep.method||'');
    if(!brand)return D.ICONS.wallet;
    if(dep.rail==='USDT')return brand.renderChannelLogo('usdt',24);
    if(dep.channelId) {
      if(dep.channelId==='grabpay')return brand.renderBankLogo('grab',24);
      if(['fpxbank','tng','duitnow','qrscan','usdt'].includes(dep.channelId))return brand.renderChannelLogo(dep.channelId,24);
      return D.ICONS.wallet;
    }
    // Legacy rows have the readable method only. Never attribute an unknown rail to a named wallet.
    if(/\bfpx\b|online banking/i.test(method))return brand.renderChannelLogo('fpxbank',24);
    if(/qr\s*(?:scan|code)|touch.*grab|grab.*touch/i.test(method))return brand.renderChannelLogo('qrscan',24);
    if(/grab/i.test(method))return brand.renderBankLogo('grab',24);
    if(/touch|tng/i.test(method))return brand.renderChannelLogo('tng',24);
    if(/duitnow/i.test(method))return brand.renderChannelLogo('duitnow',24);
    return D.ICONS.wallet;
  }
  function renderDeposits(list, state) {
    if (!list.length) return window.PV_UI_UX.renderEmpty('deposits', state.lang);
    const site = state.site;
    return list.map(function (dep) {
      const credit=window.LP_TH_PAY.creditSnapshot(dep);
      if(!credit){
        const note=window.PV_I18N.pick(state.lang,{
          en:'Check the original order. Do not pay again.',th:'ตรวจสอบรายการเดิมเท่านั้น ไม่ต้องชำระซ้ำ',
          'zh-Hans':'请核对原单，勿重复付款','zh-Hant':'請核對原單，勿重複付款'
        });
        return V.row({kind:'deposit',id:dep.id,title:L(state,'sDeposits'),date:dep.date,
          tag:L(state,'stUnknown'),tone:'warn',label:L(state,'ariaDep'),amount:'—',
          meta:esc(note),detail:V.foot([dep.id||''])});
      }
      const mStr = String(dep.method || ''), isUsdt = dep.rail === 'USDT';
      const isCode = dep.rail === 'CODE' || /redeem|promo code|兑换码|兌換碼/i.test(mStr) || /^RDM-/i.test(String(dep.id || ''));
      const wellCls=isCode?'is-reward':'is-brand';
      const wellHtml=isCode?window.PV_PRIZE.image('REDEEM_CODE',{decorative:true}):paymentIcon(dep);
      let titleTxt = mStr, detailTxt = '';
      if (isUsdt) {
        const netM = mStr.match(/(TRC20|BEP20)/i);
        titleTxt = ['USDT',dep.network||netM?.[1].toUpperCase()].filter(Boolean).join(' · ');
        const uQty = dep.usdtAmt != null ? dep.usdtAmt : dep.usdt;
        const rateM = mStr.match(/(?:Rate|@)\s*([\d.]+)/i);
        const rateVal = dep.rate != null ? dep.rate : (rateM ? Number(rateM[1]) : null);
        if (uQty != null) detailTxt = Number(uQty).toFixed(2) + ' USDT' + (rateVal ? ((dep.credit_currency==='THB'?' @ ฿':' @ RM ')+ Number(rateVal).toFixed(2)) : '');
      } else if (isCode) {
        const cM = mStr.match(/\(([^)]+)\)/);
        titleTxt = L(state, 'promoCode');
        detailTxt = cM && /^[a-z0-9]{1,4}\*{4,}[a-z0-9]{0,2}$/i.test(cM[1]) ? cM[1] : L(state,'promoBonus');
      }
      const raw=dep.status==='LATE_PAID_REFUNDED'&&!dep.refundConfirmed?'REFUNDING':String(dep.status||'').trim().toUpperCase();
      const held=isCode && raw==='LOCKED BONUS';
      const done=['PAID','COMPLETED','SUCCESS','SETTLED'].includes(raw)
        || (isCode && (raw==='REDEEMED' || (held && state.firstDepositCompleted)));
      const failed=['FAILED','CLOSED_UNPAID','REJECTED','REVERSED'].includes(raw);
      const pending=['PENDING','CREATED','PROCESSING'].includes(raw);
      let key='stUnknown';
      if(done) key=isCode?'stRedeemed':'stCompleted';
      else if(held) key='stBonusLocked';
      else if(raw==='REVERSED') key='stReversed';
      else if(raw==='REFUNDED'||raw==='LATE_PAID_REFUNDED') key='stRefunded';
      else if(raw==='EXPIRED') key='stExpired';
      else if(failed) key='stFailed';
      else if(pending) key='stWorking';
      const thLabels={UNKNOWN:['Checking original order','กำลังตรวจสอบรายการเดิม','结果待查','結果待查'],REFUNDING:['Refund in progress','กำลังคืนเงิน','退款中','退款中'],REFUNDED:['Refunded','คืนเงินแล้ว','已退款','已退款'],REVERSED:['Reversed','ปรับยอดคืนแล้ว','已冲正','已沖正'],SUCCESS:['Credited','สำเร็จ','已到账','已到帳'],PROCESSING:['Processing','กำลังดำเนินการ','支付中','支付中']};
      const tag=dep.credit_currency==='THB'&&thLabels[raw]?thLabels[raw][['en','th','zh-Hans','zh-Hant'].indexOf(state.lang)]:L(state,key);
      const thumb=`<span class="ord-well ${wellCls}" aria-hidden="true">${wellHtml}</span>`;
      const isThb=credit.site==='th';
      const displayed=D.fmtMoney(credit.amount,credit.site);
      const info=detailTxt||(isUsdt?'USDT':isCode?'':L(state,'sDeposits')+(isThb?' · THB':' · MYR'));
      const id=isCode && !/^RDM-\d{8}-\d+$/.test(dep.id) ? '' : dep.id;
      const detail=(raw==='UNKNOWN'&&isThb?'<span role="status">'+esc(window.PV_I18N.pick(state.lang,{en:'Checking this order only. Do not pay again.',th:'ตรวจสอบรายการเดิมเท่านั้น ไม่ต้องชำระซ้ำ','zh-Hans':'仅查询原单，请勿重复付款','zh-Hant':'僅查詢原單，請勿重複付款'}))+'</span>':'')+V.foot([id || (isCode ? L(state,'promoBonus') : ''), isUsdt ? dep.fxVer : '']);
      return V.row({kind:'deposit',id,thumb,title:titleTxt,meta:esc(info),date:dep.date,tag,
        tone:done?'ok':failed?'err':'warn',label:L(state,'ariaDep'),
        amount:(done?'+':'')+displayed,detail});
    }).join('');
  }

  function renderShipments(list,state) {
    if(!list.length)return window.PV_UI_UX.renderEmpty('shipments',state.lang);
    const t=(...v)=>pick(state,...v);
    return list.map(sh=>{
      const parcel=D.SHIPMENT_ROWS?.find(r=>r.id===sh.id && ownsRow(r,state));
      const cards=(parcel?.items||[]).filter(c=>c?.title && c.status!=='CANCELLED_FALLBACK');
      const adjustment=window.PV_COMPENSATION.render(sh,state);
      const raw=String(sh.status||''), phase=parcel?.status||raw;
      const sent=/^(dispatch|delivered|shipped|in\s+transit)/i.test(phase);
      const buying=/^(sourcing|procurement|waiting_buy)/i.test(phase);
      const cancelled=/^cancel/i.test(phase)||sh.shortageSummary?.cancelled && !!sh.compensationChoice;
      const ready=/ready|unredeemed/i.test(phase);
      const tag=cancelled?t('Cancelled','Dibatalkan','已取消','已取消'):
        L(state,sent?'stDispatched':buying?'stSourcing':ready?'stReady':'stWorking');
      const tracking=parcel?.trackingNo||sh.trackingNo, carrier=parcel?.carrier||raw.split('·')[1]?.trim();
      const button=sent && tracking?`<button type="button" class="ord-tracking" data-copy-track="${esc(tracking)}"
        data-copied-lbl="${esc(L(state,'copied'))}" title="${esc(L(state,'copyTrack'))}"
        aria-label="${esc(L(state,'copyTrack')+' '+tracking)}"><span>${esc(tracking)}</span>${COPY_SVG}</button>`:'';
      const hasSealed=cards.some(item=>['pack','box','case'].includes(item.reviewSpec?.unit));
      const count=hasSealed?window.PV_I18N.pick(state.lang,{
        th:cards.length+' รายการ',en:cards.length+(cards.length===1?' item':' items'),
        'zh-Hans':cards.length+' 件商品','zh-Hant':cards.length+' 件商品'
      }):cards.length?L(state,'cardsCnt',{n:cards.length}):'';
      const route=cancelled?'':localizeShipmentDetail(sh.detail,state);
      const meta=esc([count,route].filter(Boolean).join(' · '));
      const missing=adjustment && sh.compensationChoice && sh.compensationChoice!=='replacement'?(sh.missingLines||[]):[];
      const removed=missing.length?`<p class="ch-note">${t('Out of stock','Stok habis','平台缺货','平台缺貨')}</p>`+V.cards(missing,sh,state):'';
      const note=sent?carrier:ready&&!cancelled?L(state,'awaitCourier'):'';
      const thumb=cards.length?V.art(cards,parcel):`<span class="ord-well is-reward" aria-hidden="true">${window.PV_PRIZE.image('DELIVERY',{decorative:true})}</span>`;
      const paid=Number.isFinite(sh.amountRM)?(sh.amountRM?'-':'')+money(sh.amountRM,state,sh):'—';
      const hint=adjustment?esc([adjustment.label,adjustment.price,adjustment.state].filter(Boolean).join(' · ')):'';
      return V.row({kind:'shipment',id:sh.id,thumb,title:sh.id,meta,date:(sh.date||'')+(sh.snapshotSite==='my'?' · MYR':''),
        tag,tone:cancelled?'void':sent?'ok':'warn',label:L(state,'ariaShip'),amount:paid,
        detail:V.cards(cards,parcel,state)+removed+V.foot([note,parcel?.paymentMethod],button),
        action:adjustment?.action,hint});
    }).join('');
  }

  function renderPulls(list,state) {
    if(!list.length)return window.PV_UI_UX.renderEmpty('pulls',state.lang);
    return list.map(h=>{
      const disposition=String(h.disposition||''), sold=isSell(disposition);
      const packageRow=D.SHIPMENT_ROWS?.find(p=>ownsRow(p,state) && p.items?.some(i=>i.historyId===h.id && i.status!=='CANCELLED_FALLBACK'));
      const payout=D.SELLBACK_ROWS?.find(o=>ownsRow(o,state) && (h.cashoutId ? o.id===h.cashoutId :
        disposition.includes('('+o.id+')') || (!disposition.includes('(PBO-') && o.cards?.some(c=>c.historyId===h.id))));
      const cashed=/折现|折現|cashout/i.test(disposition) && !['CANCELLED_UNEXECUTED','CANCELLED','REJECTED'].includes(payout?.status);
      const credited=cashed && payout?.status==='COMPLETED';
      const kept=!sold && !cashed && !packageRow;
      const tag=packageRow?L(state,packageRow.status==='DISPATCHED'?'stDispatched':packageRow.status==='WAITING_BUY'?'stSourcing':'stReady'):
        L(state,sold?'stBoughtBack':cashed?(credited?'stCashedOut':'stProcessing'):'stInVault');
      const tkt=h.ticket!=null?'#'+Number(h.ticket).toLocaleString('en-US'):'';
      const verify=tkt?`<button type="button" class="btn-ghost ord-action" data-verify-unb="${esc(h.id)}" aria-label="${esc(L(state,'verify')+' '+h.item)}">${esc(L(state,'verify'))}</button>`:'';
      const cost=Number.isFinite(h.costRM)?(h.costRM?'-':'')+money(h.costRM,state,h):'—';
      return V.row({kind:'pull',id:h.id,title:window.PV_VAULT_UI.playerTitle({title:h.item},state.lang),thumb:V.art([h],h),meta:esc(groupName(h,state)),date:(h.date||h.time||'')+(h.snapshotSite==='my'?' · MYR':''),
        amount:cost,label:L(state,'ariaPull'),tag,tone:kept||sold||credited||packageRow?.status==='DISPATCHED'?'ok':'warn',
        detail:V.cards([h],h,state)+V.foot([h.id,tkt],verify)});
    }).join('');
  }

  function ownsRow(r, state) {
    return r && (r.uid ? r.uid === state.userUid : state.userUid === 'USR-7F3A91');
  }
  function ownsCashout(o, state) { return o && o.kind === 'payout' && ownsRow(o, state); }

  function renderActivityTab(state) {
    V.begin();
    const sub = normSub(state.activitySub);
    state.activitySub = sub;
    const history = (D.PACK_HISTORY || []).filter(h => ownsRow(h, state));
    const buybacks = history.filter(h=>isSell(h.disposition)).sort((a,b)=>String(b.soldOn||b.date||'').localeCompare(String(a.soldOn||a.date||'')));
    const cashouts = (D.ORDERS || []).filter(o => ownsCashout(o, state));
    const deposits = (D.DEPOSITS || []).filter(d => ownsRow(d, state));
    const ships = (D.ORDERS || []).filter(function (o) { return o.kind === 'shipment' && ownsRow(o, state); });

    const tabs = [
      { id: 'buybacks', label: L(state, 'tBuybacks'), short: L(state, 'sBuybacks'), count: buybacks.length },
      { id: 'cashouts', label: L(state, 'tCashouts'), short: L(state, 'sCashouts'), count: cashouts.length },
      { id: 'deposits', label: L(state, 'tDeposits'), short: L(state, 'sDeposits'), count: deposits.length },
      { id: 'shipments', label: L(state, 'tShipments'), short: L(state, 'sShipments'), count: ships.length },
      { id: 'history', label: L(state, 'tHistory'), short: L(state, 'sHistory'), count: history.filter(h=>!/^BB-/.test(h.id)).length }
    ];

    let bodyHtml = '';
    if (sub === 'buybacks') bodyHtml = renderBuybacks(buybacks, state);
    else if (sub === 'cashouts') bodyHtml = renderCashouts(cashouts, state);
    else if (sub === 'deposits') bodyHtml = renderDeposits(deposits, state);
    else if (sub === 'shipments') bodyHtml = renderShipments(ships, state);
    else bodyHtml = renderPulls(history.filter(h=>!/^BB-/.test(h.id)), state);

    const hasRows = (sub === 'buybacks' ? buybacks : sub === 'cashouts' ? cashouts : sub === 'deposits' ? deposits : sub === 'shipments' ? ships : history.filter(h=>!/^BB-/.test(h.id))).length > 0;
    const navAria = L(state, 'navAria');

    return `<div class="ord-root" data-no-i18n="1"><h1 class="sr-only">${D.esc(L(state, 'orders'))}</h1>
    <div class="acct-seg-bar is-orders-nav" role="tablist" aria-label="${D.esc(navAria)}">
      ${tabs.map(function (t) {
        const on = sub === t.id;
        return `<button type="button" class="acct-seg-btn ${on ? 'active' : ''}" id="ord-tab-${t.id}" role="tab" aria-selected="${on}" aria-controls="ord-tabpanel" aria-label="${D.esc(t.label)} (${t.count})" tabindex="${on ? '0' : '-1'}" data-act-sub="${t.id}"><span class="ord-tab-full">${D.esc(t.label)}</span><span class="ord-tab-short" aria-hidden="true">${D.esc(t.short)}</span><span class="acct-seg-cnt num" aria-hidden="true">${t.count}</span></button>`;
      }).join('')}
    </div>
    <div class="orders-mob-dd">
      <select class="select-pill" id="orders-mob-sel" aria-label="${D.esc(navAria)}">
        ${tabs.map(function (t) { return `<option value="${t.id}" ${sub === t.id ? 'selected' : ''}>${D.esc(t.label)} (${t.count})</option>`; }).join('')}
      </select>
    </div>
    <section class="acct-card acct-orders-panel" id="ord-tabpanel" role="tabpanel" aria-labelledby="ord-tab-${sub}">
      ${hasRows ? `<div class="ord-list" role="list">${bodyHtml}</div>` : bodyHtml}
    </section></div>`;
  }

  function renderFairnessTab(state) {
    return window.PV_FAIRNESS ? window.PV_FAIRNESS.renderFairnessPage(state) : '';
  }

  return { renderActivityTab: renderActivityTab, renderFairnessTab: renderFairnessTab, normSub: normSub, ownsCashout: ownsCashout };
})();

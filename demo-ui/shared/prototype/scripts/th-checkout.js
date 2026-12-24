// The TH routes are page-local examples only. No network, bank details or transfer instructions.
window.LP_TH_CHECKOUT=function(state,refresh,open,close,suggested){
  const P=window.LP_TH_PAY,D=window.PV_DATA,fx=D.FX_CONFIG,uid=state.userUid;
  const t=(cn,tw,en,th)=>({en,th,'zh-Hans':cn,'zh-Hant':tw}[state.lang]||en);
  const title=PV_I18N.t(state.lang,'deposit'), $=s=>document.getElementById(s);
  const fmt=n=>(n/100).toFixed(2),label=t('本地演示，不会扣款','本機示範，不會扣款','Local demo • no transfer','ตัวอย่างเท่านั้น ไม่มีการโอนเงิน');
  const link=(id,text)=>`<button type="button" class="tier-pill-btn" id="${id}">${text}</button>`;
  const next=(id,text)=>`<button type="button" class="btn-cobalt dep-primary-action" style="width:100%;min-height:44px" id="${id}">${text}</button>`;
  const draw=body=>open(title,`<div data-no-i18n="1" style="display:grid;gap:14px;line-height:1.55;overflow-wrap:anywhere">${body}</div>`);
  const back=link('th-back',t('上一步','上一步','Back','ย้อนกลับ'));
  const chip=`<div class="dep-channel-heading">${label}</div>`;
  const credit=t('预计到账','預計到帳','Estimated credit','ยอดที่จะได้รับ');
  const quoteInfo=q=>`<div>${fmt(q.minor)} ${q.currency}${q.rate?' · '+network+'<br>1 USDT = ฿'+q.rate.toFixed(2)+' · '+D.esc(q.version):''}</div>
    <div>${t('手续费','手續費','Fee','ค่าธรรมเนียม')} ฿${fmt(q.fee)} · ${t('赠金','贈金','Bonus','โบนัส')} ฿${fmt(q.bonus)}</div>
    ${q.rewards?.shipping?`<div>${t('达标后发 1 张卡箱运费券','達標後發 1 張卡箱運費券','Includes one card-box shipping voucher','รับคูปองค่าส่งกล่องการ์ด 1 ใบเมื่อเติมถึงเกณฑ์')}</div>`:''}
    <strong>${credit} ฿${fmt(q.credited)}</strong>`;
  let raw=Number.isFinite(suggested)&&suggested>0?suggested.toFixed(2):'',network='',id='';
  const active=()=>uid===state.userUid&&state.isAuthenticated&&state.site==='th';
  function order(row){
    if(!active()||row.uid!==uid)return close();
    const waiting=['PROCESSING','UNKNOWN'].includes(row.status);
    const text={
      PROCESSING:t('处理中，请查原单','處理中，請查原單','Processing. Check the original order.','กำลังดำเนินการ ตรวจสอบรายการเดิม'),
      UNKNOWN:t('结果待确认，请勿重复支付','結果待確認，請勿重複支付','Still checking. Do not pay again.','กำลังตรวจสอบ โปรดอย่าจ่ายซ้ำ'),
      SUCCESS:t('已到账','已到帳','Credited','ได้รับเงินแล้ว'),
      REFUNDED:t('已原路退款','已原路退款','Refunded to original payment method','คืนเงินผ่านช่องทางเดิมแล้ว'),
      REVERSED:t('已冲正','已沖正','Credit reversed','ปรับยอดคืนแล้ว'),
      REVERSAL_REVIEW:t('冲正待核对，暂停新操作','沖正待核對，暫停新操作','Reversal under review','กำลังตรวจสอบการปรับยอด'),
      REFUNDING:t('迟付退款处理中','遲付退款處理中','Late payment • refund pending','ชำระล่าช้า อยู่ระหว่างคืนเงิน'),
      CLOSED_UNPAID:t('已关闭，未付款','已關閉，未付款','Closed unpaid','ปิดแล้ว ยังไม่ได้ชำระเงิน')
    };
    draw(chip+`<strong role="status">${text[row.status]}</strong><div>${D.esc(row.id)} · ${fmt(row.paidMinor)} ${row.paidCurrency}${row.network?' · '+row.network:''}</div>`+
      (row.status==='SUCCESS'&&row.bonusMinor?'<div>'+t('已发赠金','已發贈金','Bonus credited','ได้รับโบนัส')+' ฿'+fmt(row.bonusMinor)+'</div>':'')+
      (row.status==='SUCCESS'&&row.shippingRewardId?'<div>'+t('运费券已存入我的卡券','運費券已存入我的卡券','Shipping voucher added to My vouchers','เพิ่มคูปองค่าส่งในคูปองของฉันแล้ว')+'</div>':'')+
      (waiting?next('th-query',t('查原单','查原單','Check order','ตรวจสอบรายการเดิม')):'')+
      (waiting?`<div>${link('th-sim-ok',t('模拟成功','模擬成功','Simulate credit','จำลองการชำระสำเร็จ'))} ${link('th-sim-late',t('模拟迟付','模擬遲付','Simulate late payment','จำลองการชำระล่าช้า'))}</div>`:'')+
      (row.status==='REFUNDING'?next('th-sim-refund',t('查原单 · 模拟退款完成','查原單 · 模擬退款完成','Check order · simulate refund','ตรวจสอบรายการ · จำลองคืนเงิน')):'')+
      (row.status==='SUCCESS'?link('th-sim-reverse',t('模拟原单冲正','模擬原單沖正','Simulate reversal','จำลองการปรับยอดคืน')):'')+
      link('th-done',t('关闭','關閉','Close','ปิด')));
    $('th-done').onclick=close;
    if($('th-sim-refund'))$('th-sim-refund').onclick=()=>read('REFUNDED');
    if($('th-sim-reverse'))$('th-sim-reverse').onclick=()=>read('REVERSED');
    if(!waiting)return;
    function read(status){
      if(!active())return close();
      P.resolve(state,row,status); refresh(); order(row);
    }
    $('th-query').onclick=()=>read('UNKNOWN');
    $('th-sim-ok').onclick=()=>read('SUCCESS');
    $('th-sim-late').onclick=()=>read('REFUNDING');
  }
  // Reuse the cashier's code form and the current user's Rewards eligibility.
  const rewards=window.PV_PROMOS;
  const codeTitle=t('兑换码','兌換碼','Redeem code','แลกรหัส');
  function redeem(){
    if(!active())return close();
    const submit=t('兑换','兌換','Redeem','แลก');
    draw(chip+`<form id="th-code-form" style="display:grid;gap:12px">
      <label for="dep-gift-code">${codeTitle}</label>
      <input id="dep-gift-code" class="dep-amt-input" required autocomplete="off" autocapitalize="characters" spellcheck="false">
      <div role="alert" id="th-code-error"></div>
      <button id="th-redeem" class="btn-cobalt dep-primary-action" style="width:100%;min-height:44px">${submit}</button>
      </form>`+back);
    $('th-back').onclick=list;
    const form=$('th-code-form'),input=$('dep-gift-code');
    input.focus();
    form.onsubmit=e=>{
      e.preventDefault();
      if(!form.isConnected||!active()||$('th-redeem').disabled)return;
      $('th-redeem').disabled=true;
      const result=rewards.redeemPromoCode(input.value,state);
      if(!result.ok){
        $('th-code-error').textContent=result.reason==='FIRST'?result.msg:
          t('兑换码无效、已使用或暂不可用。','兌換碼無效、已使用或暫不可用。','Code invalid, already used or unavailable.','รหัสไม่ถูกต้อง ถูกใช้แล้ว หรือยังใช้ไม่ได้');
        $('th-redeem').disabled=false;input.select();return;
      }
      input.value='';refresh();
      const status=result.locked?t('已兑换，达标首充后解锁','已兌換，達標首儲後解鎖','Redeemed. Unlock with a qualifying first deposit.','แลกแล้ว ปลดล็อกเมื่อเติมเงินครั้งแรกตามเงื่อนไข'):
        t('赠金已到账','贈金已到帳','Bonus credited','ได้รับเครดิตโบนัสแล้ว');
      draw(chip+`<strong role="status">${status}</strong><div>${D.esc(result.mask)} · +฿${result.rewardRM.toFixed(2)}</div>`+
        link('th-done',t('关闭','關閉','Close','ปิด')));
      $('th-done').onclick=close;
    };
  }
  function list(){
    if(!active())return close();
    const existing=P.inFlight(state);
    if(existing)return order(existing);
    const options=P.channels(state);
    const canRedeem=rewards.hasRedeemableCode(state);
    if(!options.length&&!canRedeem)return draw(`<div class="dep-channel-heading" role="status">${t('充值暂未开放。已有订单可在充值记录里查询。','充值暫未開放。已有訂單可在充值紀錄裡查詢。','Deposits are unavailable. Check existing orders in deposit history.','ยังไม่เปิดให้เติมเงิน ดูรายการเดิมได้ในประวัติการเติมเงิน')}</div>`);
    draw(chip+options.map(x=>`<button type="button" class="dep-ch-row" data-dep-ch="${x.id}" style="grid-template-columns:minmax(0,1fr) 14px;min-height:64px">
      <span class="dep-ch-body"><strong>${x.currency}</strong><br>${x.id==='usdt'?PV_CASHIER_DETAIL.usdtDepositConfig('th').networks.join(' / ')+' · ฿'+fx.buyRate.toFixed(2):t('泰铢转账','泰銖轉帳','THB transfer','โอนเงินบาท')}</span><span aria-hidden="true">›</span></button>`).join('')+(canRedeem?link('th-go-code',codeTitle):''));
    if(canRedeem)$('th-go-code').onclick=redeem;
    document.querySelectorAll('#pv-modal-body [data-dep-ch]').forEach(el=>el.onclick=()=>{
      id=el.dataset.depCh;network='';raw=id==='usdt'?'':raw;amount();
    });
  }
  function amount(){
    if(!active())return close();
    const item=P.channels(state).find(x=>x.id===id);
    if(!item)return list();
    const cur=item.currency,lim=P.terms[cur],left=Math.max(0,lim.day-P.usage(uid,cur));
    const nets=id==='usdt'?PV_CASHIER_DETAIL.usdtDepositConfig('th').networks:[];
    network=nets.includes(network)?network:nets[0]||'';
    draw(chip+(nets.length?`<div>${nets.map(n=>`<button type="button" class="tier-pill-btn ${n===network?'active':''}" data-net="${n}" aria-pressed="${n===network}">${n}</button>`).join(' ')}<p>1 USDT = ฿${fx.buyRate.toFixed(2)}</p></div>`:'')+
      `<label for="dep-th-amount">${t('充值金额','充值金額','Amount','จำนวนเงิน')}</label>
       <div class="dep-amt-input-wrap"><span class="dep-amt-prefix">${cur}</span><input inputmode="decimal" class="dep-amt-input num" id="dep-th-amount" aria-describedby="th-limits th-credited" value="${D.esc(raw)}"></div>
       ${nets.length?'':`<div>${D.SITES.th.tiers.map(v=>`<button type="button" class="tier-pill-btn" data-th-tier="${v}" ${v*100>left?'disabled':''}>฿${v}</button>`).join(' ')}</div>`}
       <div id="th-limits">${t('单笔','單筆','Per order','ต่อรายการ')} ${fmt(lim.minimum)} – ${fmt(lim.single)} ${cur}<br>${t('今日剩余','今日剩餘','Remaining today','คงเหลือวันนี้')} ${fmt(left)} ${cur}</div>
       <div id="th-credited" role="status"></div>`+next('th-quote',t('核对金额','核對金額','Review amount','ตรวจสอบยอด'))+back);
    const input=$('dep-th-amount'),button=$('th-quote');
    function read(){
      raw=input.value.trim();
      const q=P.quote(state,id,raw,network);
      input.setAttribute('aria-invalid',String(!!raw&&!q));
      button.disabled=!q;
      $('th-credited').textContent=q?credit+' ฿'+fmt(q.credited):raw?t('请核对金额、限额和渠道','請核對金額、限額和渠道','Check amount, limits and channel','โปรดตรวจสอบจำนวนเงิน วงเงิน และช่องทาง'):'';
      return q;
    }
    input.oninput=read;read();
    document.querySelectorAll('#pv-modal-body [data-th-tier]').forEach(b=>b.onclick=()=>{input.value=b.dataset.thTier;read();});
    document.querySelectorAll('#pv-modal-body [data-net]').forEach(b=>b.onclick=()=>{network=b.dataset.net;amount();});
    button.onclick=()=>{const q=read();if(q)confirm(q);};
    $('th-back').onclick=list;
  }
  function confirm(q){
    const expires=new Date(q.until+7*3600000).toISOString().slice(11,19);
    draw(chip+quoteInfo(q)+`<div>${t('有效至','有效至','Valid until','ใช้ได้ถึง')} ${expires} ICT</div>`+
      next('th-confirm',t('确认模拟充值','確認模擬充值','Confirm demo deposit','ยืนยันการจำลองเติมเงิน'))+back);
    $('th-back').onclick=amount;
    $('th-confirm').onclick=()=>{
      if(!active())return close();
      const row=P.create(q,state,id,raw,network);
      if(row)return order(row);
      draw(`<div role="status">${t('金额或渠道已变化，请重新核对','金額或渠道已變化，請重新核對','Terms expired or changed. Check again.','เงื่อนไขเปลี่ยนหรือหมดอายุ โปรดตรวจสอบอีกครั้ง')}</div>`+
        next('th-refresh',t('重新核对','重新核對','Review again','ตรวจสอบใหม่')));
      $('th-refresh').onclick=()=>P.inFlight(state)?list():amount();
    };
  }
  const direct=state.depositDirectChannel==='redeem';
  if(direct)state.depositDirectChannel='';
  if(direct && rewards.hasRedeemableCode(state))redeem();else list();
};

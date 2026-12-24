// Order history uses the saved quote, even after rates or fees change.
window.PV_CASHOUT_HISTORY = (function () {
  'use strict';
  const D = window.PV_DATA, esc = D.esc;
  const V=window.PV_ORDER_ROWS, {art,status}=V;
  function destination(leg, full=false) {
    const B=window.PV_BRAND_ICONS, token=leg.rail==='USDT';
    const logo = token?B.renderUsdtLogo(16):B.renderBankLogo(leg.destMasked||'',16);
    const dest = String(leg.destMasked || '').replace(/\s+\([A-Z0-9_-]+\)\s+/,' ').replace(/[·\s]*\*{2,}\s*/,' ••');
    const name = token?['USDT',leg.network,full?dest:''].filter(Boolean).join(' · '):dest;
    return `<span class="ch-route"><span aria-hidden="true">${logo}</span>${esc(name || '—')}</span>`;
  }
  function pair(k,v,cls='') {
    return `<div class="ch-pair ${cls}"><dt>${esc(k)}</dt><dd class="num">${esc(v)}</dd></div>`;
  }
  function review(order,heading,caption,alert,link,iconLeg,paidText,state) {
    const cards=order.cards||[],pay=window.PV_PAYOUT_ROUTING;
    const headline=paidText||destination(iconLeg,true);
    const more=window.PV_VAULT_UI.pick(state,'Cards','Kad','卡牌','卡牌');
    const hint=esc(caption)+(paidText?' · '+headline:'');
    const meta=`<span>${esc(more)} ${cards.length}</span>${destination(iconLeg)}`;
    return V.row({id:order.id,kind:'cashout',thumb:art(cards,order),title:heading,meta,
      date:order.createdAt?.slice(0,10),amount:pay.receipt(iconLeg,order).net,tag:alert,tone:'pending',
      detail:V.cards(cards,order,state)+V.foot([order.id]),action:link,hint});
  }
  function render(o,ar,state,L,st,legStatus) {
    const pay = window.PV_PAYOUT_ROUTING, t=(...v)=>window.PV_VAULT_UI.pick(state,...v);
    const model = ar||o, legs = ar?.payoutLegs || o.payoutLegs || [];
    const split=legs.length>1, coin=legs.some(l=>l.rail==='USDT'), cards=model.cards||[];
    const fmvs=cards.map(c=>c.valRM), total=fmvs.length && fmvs.every(Number.isFinite)?fmvs.reduce((a,b)=>a+b,0):null;
    const local=n=>pay.rmText(n,model.snapshotSite||o.snapshotSite||state.site);
    const totalNet=model.netRM ?? o.amountRM;
    const title = cards.length>1?L(state,'cardsCnt',{n:cards.length}):window.PV_VAULT_UI.playerTitle(cards[0],state.lang)||L(state,'splitPayout');
    const fallback=String(o.detail||'').split(/\s*(?:->|→)\s*/);
    const via = legs.length?legs.map(l=>destination(l)).join(''):fallback.length>1?destination({destMasked:fallback.at(-1)}):'';
    const settled=st.cls==='ok', voided=st.amtCls==='is-void';
    const fee=t('Fee','Caj','手续费','手續費');
    const gross=t('Before fees','Sebelum caj','折现金额','折現金額');
    const net=settled?t('Received','Diterima','实际到账','實際到帳'):voided?t('Original net','Bersih asal','原报价净额','原報價淨額'):
      t('Expected net','Anggaran bersih','预计到账','預計到帳');
    const amount = (settled && Number.isFinite(totalNet)?'+':'')+local(totalNet);
    const missing = t('Verifying','Sedang disemak','核对中','核對中');
    const part = l=>{
      const q=pay.receipt(l,model), meta=legStatus(l.status,state);
      const feeRail=l.quotedFee||l, feeName=feeRail.rail==='USDT'?[feeRail.network,t('Network fee','Caj rangkaian','网络费','網絡費')].filter(Boolean).join(' '):fee;
      const value=l.status==='PAID'?t('Received','Diterima','已到账','已到帳'):t('Net','Bersih','净额','淨額');
      return `<li class="ch-leg">
        <div class="ch-leg-top">${destination(l,true)}${status(l.status==='UNKNOWN'?missing:meta.txt,meta.cls)}</div>
        <dl>${pair(gross,q.gross)}${pair(feeName,q.fee)}${pair(value,q.net,'ch-bold')}</dl>
      </li>`;
    };
    const routes = split||coin?`<ol class="ch-legs">${legs.map(part).join('')}</ol>`:'';
    const multi = V.cards(cards,model,state);
    const date = (o.date||model.createdAt||'').slice(0,10)+((model.snapshotSite||o.snapshotSite)==='my'?' · MYR':'');
    const receipt=legs.length>1||legs.some(l=>['PROCESSING','UNKNOWN','PENDING','IN_FLIGHT'].includes(l.status));
    const subtotal=paid=>legs.filter(l=>(l.status==='PAID')===paid && (paid||['PENDING','PROCESSING','UNKNOWN','SUBMITTED','IN_FLIGHT'].includes(l.status))).map(l=>l.rail==='USDT'?l.amountUsdt.toFixed(2)+' USDT':local(l.amountRM)).join(' + ')||'—';
    const calc = [receipt?pair(t('Received','Diterima','已完成','已完成'),subtotal(true))+pair(t('In progress','Diproses','在途','在途'),subtotal(false)):'',total!==null?pair('FMV',local(total)):'',
      pair(gross,local(model.grossRM)),pair(split?t('Total fees','Jumlah caj','手续费合计','手續費合計'):fee,local(model.feeRM)),
      pair(net,local(totalNet),'ch-bold')].join('');
    const refs = [o.id,o.sourceRollId?L(state,'pullRef',{id:o.sourceRollId}):''].filter(Boolean);
    const result=voided?'void':st.cls;
    const button=model.snapshotSite!=='my'&&st.canCancel?`<button type="button" data-acct-cancel="${esc(o.id)}" class="btn-ghost">${esc(t('Cancel request','Batalkan permohonan','撤销申请','撤銷申請'))}</button>`:'';
    return V.row({id:o.id,kind:'cashout',thumb:art(cards,model),title,meta:via,date,
      amount:(coin?'≈ ':'')+amount, label:net,tag:st.short,tone:result,amtClass:st.amtCls,
      detail:multi+`<dl class="ch-calculation">${calc}</dl>`+routes+V.foot(refs,button)});
  }
  return {render,review};
})();

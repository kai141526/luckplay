// V12.0 review-only recovery. Reuse a failed instruction or quote its replacement.
// Never turn an operator action into evidence from a payment provider.
window.PV_PAYOUT_RECOVERY = (function () {
  const D = window.PV_DATA;
  const rm = n => D.fmtMoney(n,'th');
  const fail = err => ({ok:false,err});
  const COVER_MIN_PCT = 110;
  const text = (state, messages) => {
    const lang = state?.adminLang || state?.lang || 'zh-Hans';
    return messages[lang] || messages.en || messages['zh-Hans'];
  };
  function checkMinimum(leg) {
    const min=leg.minGross,amount=leg.rail==='USDT'?leg.grossUsdt:leg.grossRM;
    // Legacy, already dispatched orders have no recorded business minimum. Never invent one.
    if (!Number.isFinite(amount)) return fail('MINIMUM_AMOUNT_MISSING');
    if (min===undefined && leg.minCurrency===undefined) return {ok:true};
    if (!window.PV_PAYOUT_ROUTING.isAmount(min) || leg.minCurrency!==(leg.rail==='USDT'?'USDT':'THB')) return fail('MINIMUM_CONFIG_MISSING');
    return amount>=min ? {ok:true}:fail('BELOW_MINIMUM_CASHOUT');
  }
  function coverCheck(rail) {
    const cover = typeof D.recomputeCover === 'function' ? D.recomputeCover() : null;
    const key = rail === 'USDT' ? 'usdtCoverPct' : 'fiatCoverPct';
    if (!cover || ![cover.globalCoverPct, cover.fiatCoverPct, cover.usdtCoverPct].every(Number.isFinite)) return fail('COVER_UNAVAILABLE');
    const snapshot = {globalCoverPct:Number(cover.globalCoverPct), fiatCoverPct:Number(cover.fiatCoverPct), usdtCoverPct:Number(cover.usdtCoverPct)};
    if (snapshot.globalCoverPct < COVER_MIN_PCT || snapshot[key] < COVER_MIN_PCT) return {ok:false,err:'LOW_COVER',cover:snapshot};
    return {ok:true,cover:snapshot};
  }
  function pendingReservations(uid) {
    let fiatRM = 0, usdtRM = 0;
    (D.SELLBACK_ROWS || []).forEach(function (row) {
      if (row.country!=='TH'||row.uid !== uid || row._settled || ['COMPLETED','REJECTED','CANCELLED_UNEXECUTED'].includes(row.status)) return;
      (row.payoutLegs || []).forEach(function (leg) {
        if (leg.status === 'CANCELLED' || leg.status === 'PAID' || leg.principalRail==='NONE') return;
        const gross = Number(leg.grossRM != null ? leg.grossRM : ((row.payoutLegs || []).length === 1 && row.grossRM ? row.grossRM : leg.amountRM)) || 0;
        if (leg.rail === 'USDT') usdtRM += gross; else fiatRM += gross;
      });
    });
    return {fiatRM,usdtRM};
  }
  function propose(order, leg, change, state, pending, requested) {
    if (leg.status === 'UNKNOWN') return fail('UNKNOWN_LEG_MUST_RECONCILE_FIRST');
    if (leg.status !== 'FAILED_CONFIRMED') return fail('LEG_NOT_FAILED_CONFIRMED');
    if (!order.payoutLegs.includes(leg) || order._settled || leg._settled || ['COMPLETED','CANCELLED_UNEXECUTED','REJECTED'].includes(order.status))return fail('REVIEW_BLOCKED');
    if (state?.adminScope === 'ID' || order.country !== 'TH' || state?.killMaint || state?.killSellback ||
        D.USER_PROFILES.find(x=>x.uid===order.uid)?.frozen) return fail('REVIEW_BLOCKED');
    if (!change && leg.rail === 'USDT' && D.FX_CONFIG?.usdtPausedByDev) return fail('USDT_DEV_PAUSED');
    if (!change && order.rerouteReview?.legId===leg.legId && ['waiting','accepted'].includes(order.rerouteReview.status))
      return fail('CHANGE_IN_REVIEW');
    // Older, single MYR payments stored gross and fee on the order. Do not reprice or guess a split.
    let next = {...leg};
    if (order.payoutLegs.length===1 && leg.rail==='FIAT') {
      next.grossRM ??= order.grossRM;
      next.feeRM ??= order.feeRM;
      next.amountRM ??= order.netRM;
      if (next.grossRM!==order.grossRM || next.feeRM!==order.feeRM || next.amountRM!==order.netRM) return fail('QUOTE_MISMATCH');
    }
    const originalMinimum = checkMinimum(next);
    if (!originalMinimum.ok) return originalMinimum;
    const principal=leg.principalRail;
    if(principal && principal!=='NONE'){
      if(principal!==leg.rail)return fail('ORIGINAL_RAIL_REQUIRED');
      const wm=window.PV_ACCOUNT_SESSION?.watermarkForUid(order.uid) || D.USER_PROFILES.find(x=>x.uid===order.uid);
      const remaining=principal==='USDT'?wm?.usdtNetRM:wm?.fiatNetRM;
      const reserved=principal==='USDT'?pending.usdtRM:pending.fiatRM;
      if(!Number.isFinite(remaining) || remaining+1e-6<reserved || reserved+1e-6<next.grossRM)return fail('REVIEW_PRINCIPAL');
    }
    if (change) {
      const alt=window.PV_PAYOUT_ROUTING.reprice(order,next,requested,state);
      if (!alt.ok)return alt;
      next=alt.next;
    }
    const destinationFingerprint=JSON.stringify([order.uid,next.rail,next.destId||null,next.destMasked,next.network||null]);
    const cover = coverCheck(next.rail);
    if (!cover.ok) return cover;
    const parts = order.payoutLegs.map(x=>x===leg?next:x);
    if (parts.some(x=>![x.grossRM,x.feeRM,x.amountRM].every(window.PV_PAYOUT_ROUTING.isAmount))) return fail('QUOTE_MISSING');
    if (parts.some(x=>x.amountRM<=0 || Math.round(x.grossRM*100)!==Math.round(x.feeRM*100)+Math.round(x.amountRM*100))) return fail('QUOTE_MISMATCH');
    const sum = key => parts.reduce((total,x)=>total+Math.round(x[key]*100),0);
    const gross = sum('grossRM'), cost = sum('feeRM'), net = sum('amountRM');
    if (gross !== net+cost || gross !== Math.round(order.grossRM*100)) return fail('QUOTE_MISMATCH');
    const coverFingerprint = JSON.stringify(cover.cover);
    const fingerprint = JSON.stringify([order.id,order.uid,order.status,order.grossRM,order.netRM,order.feeRM,order.payoutLegs,change,next,destinationFingerprint]);
    return {ok:true,change,next,feeRM:cost/100,netRM:net/100,destinationFingerprint,cover:cover.cover,coverFingerprint,fingerprint};
  }

  const accepted = (order, plan) => {
    const item = order.rerouteReview;
    return item?.status === 'accepted' && item.owner === order.uid && item.fingerprint === plan.fingerprint &&
      item.destinationFingerprint === plan.destinationFingerprint;
  };
  function request(order, leg, plan) {
    if (!plan.ok || !plan.change || leg.status !== 'FAILED_CONFIRMED') return fail('REFRESH_QUOTE');
    const old=order.rerouteReview;
    if (old?.fingerprint===plan.fingerprint && old.destinationFingerprint===plan.destinationFingerprint && ['waiting','accepted'].includes(old.status)) return {ok:true};
    const item={owner:order.uid, legId:leg.legId, status:'waiting', fingerprint:plan.fingerprint,
      destinationFingerprint:plan.destinationFingerprint, coverFingerprint:plan.coverFingerprint,
      target:{...plan.next}, feeRM:plan.feeRM, netRM:plan.netRM, revision:(old?.revision||0)+1};
    if(old) (order.pastReviews ||= []).push(old);
    order.rerouteReview=item;
    return {ok:true};
  }
  function belongs(order,state) {
    return order && state?.surface==='player' && state.isAuthenticated && order.uid===state.userUid
      && order.country==='TH' && state.site==='th' && order.rerouteReview?.owner===state.userUid;
  }
  function pendingPlan(order, state) {
    if(!belongs(order,state)) return null;
    const item=order.rerouteReview;
    const leg=order.payoutLegs.find(l=>l.legId===item.legId);
    if(!leg || state.accountFrozen || state.userUid!==D.USER_WATERMARK.uid) return null;
    const plan=window.PV_LEDGER.retryOrRerouteLeg(order.id,item.legId,'reroute',state,{preview:true,target:item.target});
    return plan.ok && plan.fingerprint===item.fingerprint ? plan : null;
  }
  function presentation(order,state) {
    if(!belongs(order,state))return null;
    const item=order.rerouteReview, esc=D.esc, R=window.PV_ORDER_REVIEW, B=window.PV_BRAND_ICONS;
    const at=order.payoutLegs.find(l=>l.legId===item.legId);
    if(!at)return null;
    const sent=item.status==='submitted', declined=item.status==='declined', agreed=item.status==='accepted';
    const original=sent?at.previousAttempt:at;
    if(!original || !item.target)return null;
    const target=sent?at:item.target;
    const pay=window.PV_PAYOUT_ROUTING, before=pay.receipt(original), after=pay.receipt(target);
    const t=(...v)=>window.PV_VAULT_UI.pick(state,...v);
    const stale=!sent && !declined && !pendingPlan(order,state);
    const active=!stale && item.status==='waiting';
    const title=t('Change payout method','Tukar cara bayaran','更换收款方式','更換收款方式');
    const review=t('Review','Semak','查看方案','查看方案');
    const more=t('View details','Lihat butiran','查看详情','查看詳情');
    const alert=stale?t('Awaiting a new quote','Menunggu sebut harga baharu','等待新报价','等待新報價'):
      declined?t('Change declined','Perubahan ditolak','已拒绝更换','已拒絕更換'):
      agreed?t('Awaiting review','Dalam semakan','待审核','待審核'):
      sent?({PAID:t('Paid','Dibayar','已到账','已到帳'),FAILED_CONFIRMED:t('Failed','Gagal','打款失败','打款失敗')}[at.status]
        ||t('Processing','Diproses','打款处理中','打款處理中')):t('Action needed','Perlu tindakan','待确认','待確認');
    const display=x=>{
      if(x.rail==='USDT')return [B.renderUsdtLogo(39),esc('USDT · '+x.network),esc(x.destMasked)];
      const name=x.destMasked.replace(/\s+\([A-Z0-9_-]+\)\s+/,' ').replace(/\*{3,}/,'•••• ');
      const tail=name.match(/(••••\s*\S+)$/)?.[1]||'';
      return [B.renderBankLogo(x.destMasked,39),esc(tail?name.slice(0,-tail.length).trim():name),esc(tail)];
    };
    const sourceUSDT=original.rail==='USDT', iconLeg=sent?target:original;
    const paid=order.payoutLegs.filter(l=>l!==at && l.status==='PAID');
    const paidLabel=t('Already paid','Telah dibayar','已到账','已到帳');
    const link=R.action('payout-'+order.id,active?review:more,active);
    const heading=active?title:t('Payout details','Butiran bayaran','打款详情','打款詳情');
    const old=order.originalQuote || order;
    const paidText=paid.length?paid.map(l=>esc(pay.receipt(l).net)).join(' + '):'';
    const teaser=paidText?paidLabel+' '+paidText.replaceAll(' ','\u00a0'):esc(original.destMasked);
    const caption=sent?[target.network,target.destMasked].filter(Boolean).join(' '):
      sourceUSDT?t('USDT transfer failed','Bayaran USDT gagal','USDT 打款失败','USDT 打款失敗'):
      t('Transfer failed','Bayaran gagal','打款失败','打款失敗');
    const intro=window.PV_CASHOUT_HISTORY.review(order,heading,caption,alert,link,iconLeg,paidText?teaser:'',state);
    const route=R.change(display(original),display(target));
    const headline=sent&&at.status==='PAID'?t('Paid to this account','Dibayar ke akaun ini','本笔已到账','本筆已到帳'):
        declined||stale?t('Previous offer','Tawaran dahulu','原更换方案','原更換方案'):
        t('You’ll receive','Anda akan terima','这笔预计到账','這筆預計到帳');
    const reason=target.protectedQuote?
      t('Your original quote stands. No extra fee.','Sebut harga asal kekal. Tiada caj tambahan.',
        '沿用原报价，不额外扣费。','沿用原報價，不額外扣費。'):
      original.principalRail==='USDT'?
      t('Your deposit must go to a USDT wallet. The failed transfer was free.',
        'Deposit mesti dipulangkan ke dompet USDT. Tiada caj untuk bayaran gagal.',
        '这笔本金退回 USDT 钱包，原打款未扣费。','這筆本金退回 USDT 錢包，原付款未扣費。'):
      t('The original transfer failed. No fee was charged.','Bayaran asal gagal. Tiada caj dikenakan.',
        '原打款失败，未扣手续费。','原付款失敗，未扣手續費。');
    const summary=R.price(headline,esc(after.net))+
      R.line(target.protectedQuote?t('Original fee','Caj asal','原报价手续费','原報價手續費'):(target.rail==='USDT'?t('Network fee','Caj rangkaian','网络费','網路費'):t('New fee','Caj baharu','新手续费','新手續費')),esc(after.fee));
    const total=(target.rail==='USDT'?t('Order equivalent','Nilai pesanan','全单预计折合','全單預計折合'):t('Order total','Jumlah pesanan','更换后预计合计','更換後預計合計'));
    const info=R.details(stale||declined||!paid.length?t('Order breakdown','Butiran pesanan','本单明细','本單明細'):
      `<span>${sent?t('Order equivalent','Nilai pesanan','整单折合','整單折合'):total}</span><b>${esc(rm(item.netRM))}</b>`,
      paid.map(l=>R.line(paidLabel+' · '+esc(l.destMasked),esc(pay.receipt(l).net))).join('')+
      R.line(t('Failed transfer','Bayaran gagal','失败的打款','失敗的打款'),esc(before.net))+
      (target.protectedQuote?'':R.line(t('Original fee waived','Caj asal dikecualikan','免收原手续费','免收原手續費'),esc(before.fee)))+
      (target.protectedQuote?'':R.line(t('Original net','Bersih asal','原报价净额','原報價淨額'),esc(rm(old.netRM))))+
      R.line(t('Before fees','Sebelum caj','本笔费前金额','本筆費前金額'),esc(after.gross))+
      (paid.length?R.line(t('Order before fees','Pesanan sebelum caj','全单费前金额','全單費前金額'),esc(rm(old.grossRM))):''),order.id);
    const stateLabel=stale?t('Details changed. Please wait for a new offer.','Butiran berubah. Tunggu tawaran baharu.',
      '收款信息已变化，请等待新报价。','收款資訊已變更，請等待新報價。'):
      agreed?t('Confirmed · Awaiting review','Disahkan · Dalam semakan','已确认，等待审核','已確認，等待審核'):alert;
    const status=active?'':R.response(stateLabel,stale || sent && at.status==='FAILED_CONFIRMED'?'blocked':declined?'rejected':sent && at.status==='PAID'?'paid':'pending');
    const actions=active?R.button('data-reroute-vote="declined"',t('Decline','Tolak','拒绝','拒絕'),false)+
      R.button('data-reroute-vote="accepted"',t('Confirm change','Sahkan perubahan','确认更换','確認更換')):'';
    const revision=item.revision;
    return {intro,title:heading,attrs:`data-reroute-order="${esc(order.id)}" data-revision="${revision}"`,
      body:status+route+`<p class="or-reason">${reason}</p><div class="or-amounts">${summary}${info}</div>`,
      actions,bind(root,update){
        root.querySelectorAll('[data-reroute-vote]').forEach(btn=>{
          btn.onclick=()=>{
            const result=btn.dataset.rerouteVote;
            if(!root.isConnected || !belongs(order,state) || !['accepted','declined'].includes(result))return;
            if(!D.SELLBACK_ROWS.includes(order) || item!==order.rerouteReview || item.status!=='waiting' ||
               item.revision!==revision || !pendingPlan(order,state)){update();return;}
            btn.disabled=true;
            item.status=result;
            update();
          };
        });
      }};
  }
  function playerReview(order,state){
    return presentation(order,state)?.intro || '';
  }
  function bindPlayer(mount,state,rerender){
    mount.querySelectorAll('[data-order-review^="payout-"]').forEach(btn=>{
      btn.onclick=()=>{
        const id=btn.dataset.orderReview.slice(7);
        const build=()=>presentation(D.SELLBACK_ROWS.find(o=>o.id===id && belongs(o,state)),state);
        if(build())window.PV_ORDER_REVIEW.launch(state,btn,rerender,build);
      };
    });
  }
  function commit(order,leg,plan,proof,stamp) {
    if (!proof?.confirmed || proof.fingerprint !== plan.fingerprint) return fail('QUOTE_STALE_REFRESH_REQUIRED');
    const fresh = propose(order,leg,!!plan.change,proof.state || null,pendingReservations(order.uid),plan.next);
    if (!fresh.ok) return fresh.err === 'LOW_COVER' || fresh.err === 'COVER_UNAVAILABLE' ? fail('COVER_RECHECK_REQUIRED') : fresh;
    if (fresh.fingerprint !== plan.fingerprint) return fail('QUOTE_STALE_REFRESH_REQUIRED');
    plan = fresh;
    const currentCover = coverCheck(plan.next.rail);
    if (!currentCover.ok || JSON.stringify(currentCover.cover) !== plan.coverFingerprint) return fail('COVER_RECHECK_REQUIRED');
    if (plan.change && (!accepted(order,plan) || order.rerouteReview.revision!==proof.revision)) return fail('USER_CONFIRMATION_REQUIRED');
    if (plan.change && (!proof.first || !proof.second || proof.first === proof.second)) return fail('REROUTE_REQUIRES_2OF2');
    if (plan.change) {
      order.originalQuote ||= {grossRM:order.grossRM,feeRM:order.feeRM,netRM:order.netRM,
        fxVersion:order.fxVersion,sellRate:order.sellRate,legs:order.payoutLegs.map(l=>({...l}))};
      order.rerouteReview.status='submitted';
      const archived = {...leg};
      Object.keys(leg).forEach(k=>delete leg[k]);
      Object.assign(leg,plan.next,{previousAttempt:archived,approvers:[proof.first,proof.second]});
      order.feeRM = plan.feeRM; order.netRM = plan.netRM;
    }
    if (!plan.change && order.payoutLegs.length===1 && leg.rail==='FIAT') {
      leg.grossRM ??= plan.next.grossRM; leg.feeRM ??= plan.next.feeRM; leg.amountRM ??= plan.next.amountRM;
    }
    leg.status = 'UNKNOWN';
    order.firstDispatchedAt ||= stamp;
    order.status = order.payoutLegs.some(x=>x.status==='PAID') ? 'PARTIALLY_PAID' : 'DISPATCHING';
    order.badge = 'amber';
    const o = D.ORDERS.find(x=>x.id===order.id && x.kind==='payout' && (x.uid || 'USR-7F3A91')===order.uid);
    if (o) Object.assign(o,{originalQuote:order.originalQuote,payoutLegs:order.payoutLegs,amountRM:order.netRM,feeRM:order.feeRM,
      detail:order.payoutLegs.map(x=>[x.rail,x.network,x.destMasked].filter(Boolean).join(' ')).join(' + '),
      status:order.status==='PARTIALLY_PAID'?'Partially Paid · Pending Settlement':'Pending Settlement',chip:'warn',cancelable:false});
    return {ok:true,row:order,leg};
  }
  function bind(panel,orderId,state,done) {
    const L=window.PV_LEDGER;
    panel.querySelectorAll('[data-drw-retry],[data-drw-change]').forEach(btn=>{
      let selected=null;
      btn.onclick=()=>{
        const change=btn.hasAttribute('data-drw-change');
        const i=Number(btn.dataset.drwChange ?? btn.dataset.drwRetry), mode=change?'reroute':'retry';
        const call=proof=>L.retryOrRerouteLeg(orderId,i,mode,state,{...proof,target:selected});
        const plan=call({preview:true});
        const row=btn.parentElement.parentElement;
        panel.querySelectorAll('[data-recovery]').forEach(x=>x.remove());
        const section=document.createElement('section');
        section.dataset.recovery='';section.setAttribute('aria-live','polite');
        section.style.cssText='width:100%;display:grid;gap:8px;overflow-wrap:anywhere';
        row.append(section);
        if(!plan.ok){
          const msg={CHANGE_IN_REVIEW:text(state,{en:'A payout change is already under review; the original transfer cannot be retried at the same time.',ms:'Pertukaran bayaran sedang disemak; pindahan asal tidak boleh dicuba serentak.','zh-Hans':'更换收款方式正在处理，不能同时重试原付款。','zh-Hant':'更換收款方式正在處理，不能同時重試原付款。'}),EXCEEDS_FIAT_HEADROOM:text(state,{en:'Available local payout headroom is not enough.',ms:'Ruang bayaran tempatan yang tersedia tidak mencukupi.','zh-Hans':'可用的本地打款额度不足。','zh-Hant':'可用的本地打款額度不足。'}),NO_BOUND_DESTINATION:text(state,{en:'Check a payout account bound to this user first.',ms:'Semak akaun bayaran yang dipautkan kepada pengguna ini dahulu.','zh-Hans':'请先核实该用户已绑定的收款账户。','zh-Hant':'請先核實該用戶已綁定的收款帳戶。'}),
            USDT_DEV_PAUSED:text(state,{en:'USDT is paused and cannot be retried now.',ms:'USDT dijeda dan tidak boleh dicuba semula sekarang.','zh-Hans':'USDT 已暂停，暂不能重试。','zh-Hant':'USDT 已暫停，暫不能重試。'}),REVIEW_BLOCKED:text(state,{en:'This site, user, or corridor cannot make this payout.',ms:'Tapak, pengguna atau koridor ini tidak boleh membuat bayaran.','zh-Hans':'当前站点、用户或通道无法付款。','zh-Hant':'目前站點、用戶或通道無法付款。'}),LOW_COVER:text(state,{en:'Solvency Cover is below the payout threshold; do not submit this change.',ms:'Cover solvency berada di bawah ambang bayaran; jangan hantar perubahan ini.','zh-Hans':'偿付 Cover 低于打款门槛，不能提交这次更换。','zh-Hant':'償付 Cover 低於打款門檻，不能提交這次更換。'}),COVER_UNAVAILABLE:text(state,{en:'Solvency Cover could not be verified; refresh before submitting.',ms:'Cover solvency tidak dapat disahkan; muat semula sebelum menghantar.','zh-Hans':'无法复验偿付 Cover，请刷新后再提交。','zh-Hant':'無法複驗償付 Cover，請重新整理後再提交。'}),MINIMUM_CONFIG_MISSING:text(state,{en:'The payout minimum is not configured; refresh before continuing.',ms:'Minimum bayaran belum dikonfigurasi; muat semula sebelum meneruskan.','zh-Hans':'最低折现金额尚未配置，请刷新后再继续。','zh-Hant':'最低折現金額尚未配置，請重新整理後再繼續。'}),BELOW_MINIMUM_CASHOUT:text(state,{en:'This payout leg is below the configured minimum.',ms:'Leg bayaran ini berada di bawah minimum yang dikonfigurasi.','zh-Hans':'这笔打款低于当前配置的最低金额。','zh-Hant':'這筆打款低於目前配置的最低金額。'}),COVER_RECHECK_REQUIRED:text(state,{en:'Solvency Cover or the quote changed; refresh and review again.',ms:'Cover solvency atau sebut harga berubah; muat semula dan semak semula.','zh-Hans':'偿付 Cover 或报价已变化，请刷新后重新核对。','zh-Hant':'償付 Cover 或報價已變更，請重新整理後重新核對。'})};
          section.textContent=({REVIEW_PRINCIPAL:'缺少可核实的原退本信息，请转人工核对。',ORIGINAL_RAIL_REQUIRED:'退本金只能更换同类收款账户。',MANUAL_REVIEW_REQUIRED:'无法按原条件打款，保留应付并转人工核对。'})[plan.err]||msg[plan.err]||text(state,{en:'Recheck the amount and bound payout account.',ms:'Semak semula jumlah dan akaun bayaran yang dipautkan.', 'zh-Hans':'需要重新核对金额和收款账户。','zh-Hant':'需要重新核對金額和收款帳戶。'});return;
        }
        const bill=window.PV_PAYOUT_ROUTING.receipt(plan.next);
        const order=D.SELLBACK_ROWS.find(r=>r.id===orderId), leg=order.payoutLegs[i];
        const item=order.rerouteReview, revision=item?.revision;
        const agreed=change && accepted(order,plan);
        const waiting=change && item?.status==='waiting' && item.fingerprint===plan.fingerprint;
        const first=!change?'确认重试':agreed?'初签 · 管理员 A':waiting?'等待用户确认':'请用户确认';
        const choices=change && !waiting && !agreed ? window.PV_PAYOUT_ROUTING.alternatives(order,leg):[];
        const picker=choices.length<2?'':`<label>新收款方式<select data-recover-dest class="luka-input">${choices.map((d,n)=>
          `<option value="${n}" ${d.destId===plan.next.destId && d.rail===plan.next.rail?'selected':''}>${D.esc([d.network,d.destMasked].filter(Boolean).join(' · '))}</option>`).join('')}</select></label>`;
        section.innerHTML=`<strong>${change?(agreed?'用户已确认 · 待双签':'更换收款方式 · 先由用户确认'):'按原金额重试'}</strong>${picker}
          <div>${D.esc([plan.next.network,plan.next.destMasked].filter(Boolean).join(' · '))} · ${D.esc(bill.feeName)} ${D.esc(bill.fee)} · 实收 ${D.esc(bill.net)}</div>
          <div>${plan.next.protectedQuote?'按原报价付给用户，通道成本差额由平台承担。':change?'原打款未扣费。新合计手续费 '+rm(plan.feeRM)+' · 整单实收 '+rm(plan.netRM):'沿用原报价，不重复扣费。'}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="luka-btn sm" data-recover-cancel>取消</button>
          <button type="button" class="luka-btn sm primary" data-recover-go>${first}</button></div>`;
        section.querySelector('[data-recover-cancel]').onclick=()=>{section.remove();btn.focus();};
        if(state.adminLang && state.adminLang!=='zh-Hans')window.PV_I18N_CONTENT.localizeAdminDom(section,state.adminLang);
        const pickerEl=section.querySelector('[data-recover-dest]');
        if(pickerEl)pickerEl.onchange=()=>{selected=choices[Number(pickerEl.value)];btn.click();};
        const go=section.querySelector('[data-recover-go]');
        if(waiting){go.disabled=true;return;}
        go.focus();let firstSigner='';
        go.onclick=()=>{
          if(change){
            const fresh=call({preview:true});
            if(!fresh.ok || fresh.fingerprint!==plan.fingerprint || order.rerouteReview?.revision!==revision){
              done(fail('QUOTE_STALE_REFRESH_REQUIRED'));return;
            }
            if(!agreed){
              go.disabled=true;
              const result=request(order,leg,fresh);
              done({...result,requested:result.ok});return;
            }
            if(!accepted(order,fresh)){done(fail('USER_CONFIRMATION_REQUIRED'));return;}
          }
          if(change&&!firstSigner){firstSigner='YK-7C91';go.textContent=state.adminLang==='en'?'Approve and submit · Finance B':
              state.adminLang==='zh-Hant'?'複簽並提交 · 財務 B':'复签并提交 · 财务 B';return;}
          go.disabled=true;
          const res=call({confirmed:true,revision,fingerprint:plan.fingerprint,first:firstSigner,second:change?'YK-9D42':'',state});
          done(res);
        };
      };
    });
  }
  return {propose,commit,bind,playerReview,bindPlayer,request};
})();

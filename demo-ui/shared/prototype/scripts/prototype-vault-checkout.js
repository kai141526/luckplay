// Confirm multi-card sales and cash payouts. Show the original payout method and let the quote determine when the user can choose.
window.PV_VAULT_CHECKOUT = (function () {
  'use strict';
  const U=window.PV_VAULT_UI, D=window.PV_DATA, M=window.PV_MODALS, L=window.PV_LEDGER;
  const esc=D.esc, $=id=>document.getElementById(id);
  const alive=btn=>btn.isConnected && !$('pv-modal-backdrop').classList.contains('hidden');
  const prices=items=>JSON.stringify(items.map(it=>[it.id,it.valRM,it.originBucket,it.title]));
  const staleText=state=>U.pick(state,'The Sell Back quote changed. Review it again before confirming.','Sebut harga Jual Balik berubah. Semak semula sebelum mengesahkan.','卖回报价已变化，请重新核对后确认。','賣回報價已變更，請重新核對後確認。');
  const buybackBreakdown=(items,state,quote)=>items.map((it,i)=>`<div class="vc-item"><span>${esc(it.title)}</span><b class="num">${U.money(state,quote.itemQuotes[i].creditRM)}</b></div>`).join('');
  const guarded=(btn,handler)=> {
    btn.onclick=()=>{
      if (!alive(btn) || btn.disabled) return;
      btn.disabled=true;
      try { handler(btn); }
      finally { if (alive(btn) && !btn.dataset.stale) btn.disabled=false; }
    };
  };
  function error(msg) {
    const e=$('vc-error');
    if (!e) return;
    e.textContent=msg; e.focus({preventScroll:false});
  }
  function footer(state,id,caption,enabled=true) {
    return `<p class="vc-error" role="alert" tabindex="-1" id="vc-error"></p>
      <div class="vc-footer"><button type="button" class="vc-cancel" id="vc-cancel">${U.cancel(state)}</button>
      <button type="button" class="btn-cobalt" id="${id}" ${enabled?'':'disabled'}>${esc(caption)}</button></div>`;
  }
  function sell(input,state,refresh) {
    const items=input.slice(), priceSnapshot=prices(items), quote=L.quoteCommunityBuyback(items,state), sum=quote.ok?quote.creditRM:U.sum(items,.93);
    const t=(...a)=>U.pick(state,...a);
    const valid=()=>U.owned(items,state) && items.every(it=>U.canSell(it)&&it.selected) &&
      state.vaultCheckoutMode==='sell'&&!state.accountFrozen && prices(items)===priceSnapshot && L.isBuybackQuoteFresh(quote,state);
    if (!valid()) return refresh();
    let stale=false;
    const stop=()=>{
      const btn=$('v-confirm-sell');
      stale=true;btn.dataset.stale='1';btn.disabled=true;
      $('vc-cancel').textContent=t('Back to Vault','Kembali ke Koleksi','返回藏品库','返回藏品庫');
      const changed=prices(items)!==priceSnapshot;
      error(changed?staleText(state):t('This selection changed. Check your cards again.','Pilihan telah berubah. Semak semula kad anda.','所选卡片的状态已变，请返回核对。','所選卡片的狀態已變，請返回核對。'));
    };
    const heading=t('Sell selected cards?', 'Jual kad terpilih?', '卖回所选卡片？','賣回所選卡片？');
    M.open(heading,`<section class="vc" data-no-i18n="1">
      <div class="vc-summary">${esc(U.cards(state,items.length))}</div>
      <div class="vc-items">${buybackBreakdown(items,state,quote)}</div>
      ${U.line(t('Added to balance','Masuk ke baki','计入余额','計入餘額'),`+${U.money(state,sum)}`,'vc-total')}
      ${footer(state,'v-confirm-sell',t('Confirm Sell Back','Sahkan jualan','确认卖回','確認賣回'))}
      </section>`,false,()=>{if(stale)refresh(true);});
    $('vc-cancel').onclick=M.close;
    guarded($('v-confirm-sell'),()=>{
      if(stale||!valid())return stop();
      const r=L.executeCommunityBuyback(items,state,quote);
      if (!r.ok) {
        if(r.err==='QUOTE_STALE_REFRESH_REQUIRED')return stop();
        return error(U.review(state));
      }
      M.close();
      window.PV_FEEDBACK.flash(state,`${U.sold(state)} · ${U.cards(state,r.count)}  +${U.money(state,r.creditRM)}`);
      refresh();
      window.PV_VAULT_FOCUS.focusView('#view-vault-mount');
    });
  }

  function methods(state,refresh) {
    const BK=window.PV_BANKS, t=(...labels)=>U.pick(state,...labels);
    if (!state.isAuthenticated) return;
    const title=t('Payout methods','Kaedah bayaran','收款方式','收款方式');
    const local=t('Bank / eWallet','Bank / eDompet','银行 / 电子钱包','銀行 / 電子錢包');
    const wallet=t('USDT wallet','Dompet USDT','USDT 钱包','USDT 錢包');
    const add=t('+ Add','+ Tambah','+ 添加','+ 新增');
    function show(linked) {
      const row=(type,icon,label,items,labelFor)=>{
        const count=items.length;
        return `<div class="vc-method">
          <div class="vc-caption"><span>${icon}${label} <small>${count}/5</small></span>
          ${count<5?`<button type="button" id="v-add-${type}" aria-label="${esc(add+' '+label)}">${add}</button>`:''}</div>
          ${items.map(x=>`<div class="vc-destination">${esc(labelFor(x))}
            ${x.isDefault?`<span>${t('Default','Lalai','默认','預設')}</span>`:''}</div>`).join('')}
        </div>`;
      };
      M.open(title,`<section class="vc vc-methods" data-no-i18n="1">
        ${linked?`<p class="vc-linked" role="status">${esc(t('Linked','Dipautkan','已绑定','已綁定')+' · '+linked.masked)}</p>`:''}
        ${row('bank',D.ICONS.wallet,local,BK.getBanks(),b=>(b.shortBank||b.bank)+' · '+b.masked)}
        ${row('usdt',window.PV_BRAND_ICONS.renderUsdtLogo(21),wallet,BK.getUsdtList(),w=>w.chain+' · '+w.masked)}
        <button type="button" class="btn-ghost" id="v-manage-methods">${t('Manage methods','Urus kaedah','管理收款方式','管理收款方式')}</button>
      </section>`,false);
      if($('v-add-bank'))$('v-add-bank').onclick=()=>BK.openQuickBindBankModal(state,show,()=>show(),true);
      if($('v-add-usdt'))$('v-add-usdt').onclick=()=>BK.openQuickBindUsdtModal(state,show,()=>show());
      $('v-manage-methods').onclick=()=>{
        M.close();state.view='account';state.acctTab='banks';refresh();window.scrollTo(0,0);
      };
    }
    show();
  }

  function cashout(input,state,refresh,opts={}) {
    const BK=window.PV_BANKS, items=Array.isArray(input)?input.slice():[input];
    if(!items.length || !U.owned(items,state)) return;
    const quote=prices(items), t=(...a)=>U.pick(state,...a), money=n=>state.thExample==='limits'?'฿'+n.toFixed(2):U.money(state,n);
    const quoteConfig=()=>JSON.stringify({terms:LP_TH_PAY.payout,version:D.FX_CONFIG?.version,sellRate:D.FX_CONFIG?.sellRate,
      fiatFee:D.FX_CONFIG?.fiatCashoutFeeRM,trcFee:D.FX_CONFIG?.trc20FeeUsdt,bepFee:D.FX_CONFIG?.bep20FeeUsdt,
      minFiat:D.FX_CONFIG?.minFiatCashoutRM,minUsdt:D.FX_CONFIG?.minUsdtCashout});
    const frozenQuoteConfig=quoteConfig();
    const title=t('Review Cashout','Semak tunai','确认折现','確認折現');
    const local=t('Bank / eWallet','Bank / eDompet','银行 / 电子钱包','銀行 / 電子錢包');
    const walletLabel=t('USDT wallet','Dompet USDT','USDT 钱包','USDT 錢包');
    const uid=state.userUid;
    let bankId=BK.getDefaultBank()?.id||'', walletId=BK.getDefaultUsdt()?.id||'', rail, finished=false;
    const getDest=()=>{
      const banks=BK.getBanks(), wallets=BK.getUsdtList();
      const bank=banks.find(b=>b.id===bankId), wallet=wallets.find(w=>w.id===walletId);
      const dest={bankId,walletId,rail};
      return {banks,wallets,bank,wallet,dest,plan:U.cashPlan(items,state,dest)};
    };
    const fresh=()=>state.userUid===uid && U.owned(items,state) && items.every(it=>it.cashoutEligible!==false && !U.locked(it)) &&
      prices(items)===quote && state.vaultCheckoutMode!=='ship' && quoteConfig()===frozenQuoteConfig;
    function render(focus,notice) {
      if(finished || uid!==state.userUid || !state.isAuthenticated)return;
      const before = focus && window.PV_CONTINUITY.beforeCash();
      const {banks,wallets,bank,wallet,plan}=getDest();
      const {needsBank,needsUsdt,freeChoice,allowFiat,allowUsdt}=plan;
      const split=needsBank && needsUsdt;
      const invalid=needsBank && bank && !BK.isValidMyPhone(bank.phone);
      const gates=LP_TH_PAY.payout,ready=LP_TH_PAY.payoutReady(state,plan);
      const canSubmit=ready&&!invalid&&fresh();
      const termsText=window.PV_I18N.pick(state.lang,gates.enabled?
        {en:'Demo only · Limit per order / 24h',th:'ตัวอย่าง · วงเงินต่อรายการ / 24 ชม.','zh-Hans':'演示 · 单笔 / 24 小时限额','zh-Hant':'示範 · 單筆 / 24 小時限額'}:
        {en:'Payouts paused. Limits and channels pending.',th:'ยังไม่เปิดถอนเงิน รอยืนยันวงเงินและช่องทาง','zh-Hans':'折现暂未开放，限额和渠道待确认。','zh-Hant':'折現暫未開放，限額和渠道待確認。'});
      const cap=gates.enabled?money(gates.limitMinor/100)+' / '+money(gates.dailyMinor/100):'';
      const linked=notice?`<p role="status" class="vc-linked">${esc(notice)}</p>`:'';
      const addButton=(type,list,active)=>{
        const label=type==='usdt' ?
          t('+ Link USDT','+ Paut USDT','+ 绑定 USDT','+ 綁定 USDT') :
          t('+ Add account','+ Akaun','+ 添加账户','+ 新增帳戶');
        const later=type==='usdt'?t('Link USDT for later','Paut USDT untuk nanti','预先绑定 USDT','預先綁定 USDT')
          :t('Link account for later','Paut akaun untuk nanti','预先添加账户','預先新增帳戶');
        if(list.length>=5) return active?'<span>5/5</span>':'';
        return `<button type="button" id="mc-bind-${type}">${active?label:later}</button>`;
      };
      const destRow=(type,list,selected,label)=>{
        const bankRail=type==='bank';
        const caption=b=>bankRail ? `${b.shortBank||b.bank} · ${b.masked}` : `${b.chain} · ${b.masked}`;
        const active=list.find(b=>b.id===selected);
        const display=list.length>1 || (!active && list.length) ?
          `<select class="field-select" id="mc-${type}-sel" aria-label="${esc(label)}">
            ${!active?`<option value="" selected disabled>${t('Choose','Pilih','请选择','請選擇')}</option>`:''}
            ${list.map(x=>`<option value="${esc(x.id)}" ${x.id===selected?'selected':''}>${esc(caption(x))}</option>`).join('')}
          </select>`:
          (active?`<strong>${esc(caption(active))}</strong>`:'');
        const icon=bankRail?(active?window.PV_BRAND_ICONS.renderBankLogo(active.bankCode,20):D.ICONS.wallet):window.PV_BRAND_ICONS.renderUsdtLogo(20);
        return `<div class="vc-dest"><div class="vc-caption"><span>${split?icon:''}${esc(label)}</span>
          ${addButton(type,list,true)}</div>${display}</div>`;
      };
      const channels=()=>{
        if (!needsBank && !needsUsdt)return '';
        if (split) return `<p class="vc-note">${t('Two payouts to your original methods. Each has its own fee.','Dua bayaran ke kaedah asal. Caj dikira berasingan.','原路分两笔到账，两笔分别计费','原路分兩筆到帳，兩筆分別計費')}</p>`;
        const option=(value,caption,icon,active,allowed)=>{
          const locked=!active && (!freeChoice || !allowed);
          return `<button type="button" id="mc-rail-${value}" data-cash-rail="${value}" aria-pressed="${!!active}"
            ${locked?'disabled aria-describedby="mc-rule"':''}>${icon}<span>${caption}</span>${locked?D.ICONS.lock:''}</button>`;
        };
        let reason='', extra='';
        if(!freeChoice) {
          reason=t('Original method required','Ikut kaedah deposit asal','本单需原路退回','本單需原路退回');
          if (needsBank ? bank : wallet) extra=needsBank ? addButton('usdt',wallets,false) : addButton('bank',banks,false);
        } else if (!allowFiat || !allowUsdt) {
          const fiatMin=U.minimumText(state,'FIAT'), usdtMin=U.minimumText(state,'USDT');
          reason=fiatMin&&usdtMin ? t(`Minimum payout: ${fiatMin} bank/eWallet · ${usdtMin} USDT`, `Minimum bayaran: ${fiatMin} bank/eDompet · ${usdtMin} USDT`,
            `最低收款：银行/电子钱包 ${fiatMin} · USDT ${usdtMin}`, `最低收款：銀行/電子錢包 ${fiatMin} · USDT ${usdtMin}`) : U.reason('CASHOUT_CONFIG_UNAVAILABLE',state);
        }
        return `<div class="vc-rails" role="group" aria-label="${t('Payout method','Kaedah bayaran','收款渠道','收款管道')}">
          ${option('FIAT',local,D.ICONS.wallet,needsBank,allowFiat)}
          ${option('USDT','USDT',window.PV_BRAND_ICONS.renderUsdtLogo(20),needsUsdt,allowUsdt)}
        </div>${reason?`<div class="vc-caption vc-rule" id="mc-rule"><span>${esc(reason)}</span>${extra}</div>`:''}`;
      };
      const rails=plan.payoutLegs || [];
      const allocation=split?rails.map(leg=>{
        const gross=leg.rail==='USDT'?money(leg.grossRM)+' → '+leg.grossUsdt.toFixed(2)+' USDT':money(leg.grossRM);
        return U.line(leg.rail==='USDT'?leg.network:local,gross,'vc-allocation');
      }).join(''):'';
      const result=rails.map(leg=>leg.rail==='USDT'?`${leg.amountUsdt.toFixed(2)} USDT`:money(leg.amountRM)).join(' + ');
      const bankRow=needsBank?destRow('bank',banks,bankId,split?local:t('Account','Akaun','收款账户','收款帳戶')):'';
      const walletRow=needsUsdt?destRow('usdt',wallets,walletId,walletLabel):'';
      const feeRows=rails.map(leg=>{
        const chain=leg.rail==='USDT';
        const label=chain ? leg.network+' '+t('network fee','caj rangkaian','网络费','網路費') :
          t('Bank / eWallet fee','Caj bank / eDompet','银行 / 电子钱包手续费','銀行 / 電子錢包手續費');
        const amount=chain?leg.feeUsdt:leg.feeRM;
        const fee=chain?amount.toFixed(2)+' USDT':money(amount);
        return U.line(label,(amount?'−':'')+fee,'vc-fee');
      }).join('');
      const alert=!gates.enabled?'':!ready&&plan.ok?window.PV_I18N.pick(state.lang,{en:'Check limits, current rate and payout channel.',th:'โปรดตรวจสอบวงเงิน อัตราแลกเปลี่ยน และช่องทาง','zh-Hans':'请核对限额、汇率及收款方式。','zh-Hant':'請核對限額、匯率及收款方式。'}):invalid ? t('Use a bank account with a valid phone number.', 'Pilih akaun dengan nombor telefon yang sah.', '请使用已绑定有效手机号的收款账户。','請使用已綁定有效手機號碼的收款帳戶。') :
        (!plan.ok && plan.err!=='NO_BOUND_DESTINATION') ? U.reason(plan.err,state) : '';
      M.open(title,`<section class="vc vc-cash" data-no-i18n="1">
        ${items.length===1 ? `<div class="vc-summary">${esc(items[0].title)}</div>` :
          `<details class="vc-itemlist"><summary>${esc(U.cards(state,items.length))}</summary>${U.breakdown(items,state,.85)}</details>`}
        ${channels()}${linked}
        ${plan.primaryRail==='USDT'?walletRow+bankRow:bankRow+walletRow}
        <div class="vc-amounts" aria-live="polite">
          ${U.line(t('Cashout · 85%','Tunai · 85%','折现金额 · 85%','折現金額 · 85%'),money(U.sum(items,.85)))}
          ${needsUsdt && plan.ok ? U.line(t('Exchange rate','Kadar tukaran','汇率','匯率'),`1 USDT = ${money(plan.sellRate)}`):''}
          ${allocation}${feeRows}
          <div id="payout-gate" role="status">${U.line(termsText,cap)}
          ${gates.enabled?U.line(window.PV_I18N.pick(state.lang,{en:'In progress',th:'กำลังดำเนินการ','zh-Hans':'在途','zh-Hant':'在途'}),money(plan.inFlightRM||0)):''}</div>
          ${plan.ok ? U.line(t('You receive','Anda terima','预计实收','預計實收'),result,'vc-total'+(split?' vc-split':'')):''}
        </div>
        ${alert?`<p role="alert">${esc(alert)}</p>`:''}
        ${footer(state,'mc-submit',t('Confirm Cashout','Sahkan tunai','确认折现','確認折現'),canSubmit)}
      </section>`,false,()=>{if(!finished)opts.onCancel?.();});
      $('vc-cancel').onclick=M.close;
      for(const btn of document.querySelectorAll('[data-cash-rail]')) {
        btn.onclick=()=>{
          if (!freeChoice || btn.disabled || btn.getAttribute('aria-pressed')==='true')return;
          rail=btn.dataset.cashRail;render(btn.id);
        };
      }
      const bankSel=$('mc-bank-sel'),usdtSel=$('mc-usdt-sel');
      if(bankSel)bankSel.onchange=()=>{bankId=bankSel.value;render('mc-bank-sel');};
      if(usdtSel)usdtSel.onchange=()=>{walletId=usdtSel.value;render('mc-usdt-sel');};
      const success=x=>t('Linked','Dipautkan','已绑定','已綁定')+' · '+x.masked;
      if($('mc-bind-bank')) $('mc-bind-bank').onclick=()=>BK.openQuickBindBankModal(state,b=>{
        if(b)bankId=b.id;render('mc-bank-sel',b && success(b));
      },()=>render('mc-bind-bank'),!needsBank);
      if($('mc-bind-usdt')) $('mc-bind-usdt').onclick=()=>BK.openQuickBindUsdtModal(state,w=>{
        if(w)walletId=w.id;render('mc-usdt-sel',w && success(w));
      },()=>render('mc-bind-usdt'));
      window.PV_CONTINUITY.cash(before,notice);
      const el=focus && $(focus);
      if(el)(el.closest('.pv-select-wrap')?.querySelector('button')||el).focus({preventScroll:true});
      guarded($('mc-submit'),()=>{
        if(!LP_TH_PAY.payoutReady(state,plan))return error(U.quoteChanged(state));
        const live=getDest();
        if (!fresh()) return error(U.quoteChanged(state));
        if (!live.plan.ok) return error(U.reason(live.plan.err,state));
        if (invalid || (needsBank && (!live.bank || !BK.isValidMyPhone(live.bank.phone)))) return error(U.review(state));
        if (!window.PV_PAYOUT_ROUTING.matches(plan,live.plan)) return error(U.quoteChanged(state));
        const result=L.submitMallCashout(items,plan,state,live.dest);
        if(!result.ok) return error(U.reason(result.err,state));
        finished=true; M.close();
        window.PV_FEEDBACK.flash(state,t('Cashout request submitted','Permohonan tunai dihantar','折现申请已提交','折現申請已提交'));
        opts.onDone?.(result); refresh();
        window.PV_VAULT_FOCUS.focusView('#view-vault-mount');
      });
    }
    render();
  }
  return {sell,cashout,methods};
})();

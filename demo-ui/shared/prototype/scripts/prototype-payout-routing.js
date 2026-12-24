// Simulation only. Use settled principal to choose the rail before subtracting pending reservations.
// A reservation can block a quote, but cannot turn it into profit or switch its destination.
window.PV_PAYOUT_ROUTING = (function () {
  'use strict';
  const D = window.PV_DATA;
  const cent = n => Math.round(Number(n) * 100);
  const money = cents => cents / 100;
  const bank = 'FIAT', crypto = 'USDT';
  const isAmount=n=>Number.isFinite(n) && n>=0 && Number.isSafeInteger(cent(n)) && cent(n)/100===n;
  function minimums(fx=D.FX_CONFIG) {
    const fiat = fx?.minFiatCashoutRM, usdt = fx?.minUsdtCashout;
    return isAmount(fiat) && isAmount(usdt) ? {fiat,usdt} : null;
  }
  const configSnapshot = fx => ({version:fx?.version,sellRate:fx?.sellRate,fiatCashoutFeeRM:fx?.fiatCashoutFeeRM,
    trc20FeeUsdt:fx?.trc20FeeUsdt,bep20FeeUsdt:fx?.bep20FeeUsdt,minFiatCashoutRM:fx?.minFiatCashoutRM,minUsdtCashout:fx?.minUsdtCashout});
  function primary(wm) {
    const f = cent(wm.fiatNetRM), u = cent(wm.usdtNetRM);
    if (!f && !u) return 'NONE';
    if (!f) return crypto;
    if (!u) return bank;
    if (wm.primaryRail === crypto || wm.primaryRail === 'CRYPTO_USDT') return crypto;
    if (wm.primaryRail === bank) return bank;
    const profile = D.USER_PROFILES.find(x => x.uid === wm.uid);
    return profile?.primaryRail === crypto || profile?.primaryRail === 'CRYPTO_USDT' ? crypto : bank;
  }
  function syncPrincipal(wm) {
    wm.primaryRail = primary(wm);
    const profile = D.USER_PROFILES.find(x => x.uid === wm.uid);
    if (profile) Object.assign(profile, {primaryRail:wm.primaryRail, fiatNetRM:wm.fiatNetRM, usdtNetRM:wm.usdtNetRM});
  }
  function quote(items, state, reservations, opts) {
    const wm = D.USER_WATERMARK, fx = D.FX_CONFIG, BK = window.PV_BANKS;
    const min = minimums(fx);
    const gross = items.reduce((sum, row) => sum + cent(row.valRM * .85), 0);
    const f = cent(wm.fiatNetRM), u = cent(wm.usdtNetRM);
    const pendingF = cent(reservations.fiatRM), pendingU = cent(reservations.usdtRM);
    const fail = (err, data = {}) => ({ok:false, err, ...data});
    if (!state.firstDepositCompleted) return fail('FIRST_DEPOSIT_REQUIRED');
    if ((state.userUid && state.userUid !== wm.uid) || ![gross,f,u,pendingF,pendingU].every(n => Number.isSafeInteger(n) && n >= 0) ||
        !fx?.version || !isAmount(fx.sellRate) || cent(fx.sellRate) <= 0) return fail('QUOTE_STALE_REFRESH_REQUIRED');
    if (!min) return fail('CASHOUT_CONFIG_UNAVAILABLE');
    const limits = {availFiat:money(Math.max(0,f-pendingF)), availUsdt:money(Math.max(0,u-pendingU)), grossRM:money(gross)};
    if (!Number.isFinite(wm.user24hCashoutRM)) return fail('QUOTE_STALE_REFRESH_REQUIRED');
    const fiatOK = n => n >= cent(min.fiat), usdtOK = n => Math.floor(n*100/cent(fx.sellRate)) >= cent(min.usdt);
    const primaryRail = primary(wm), freeChoice = primaryRail === 'NONE';
    const bankDest = opts.bankId === undefined ? BK.getDefaultBank() : BK.getBanks().find(x => x.id === opts.bankId);
    const wallet = opts.walletId === undefined ? BK.getDefaultUsdt() : BK.getUsdtList().find(x => x.id === opts.walletId);
    const allowFiat = fiatOK(gross), allowUsdt = usdtOK(gross);
    let fiat = 0, usdt = 0;
    if (freeChoice && (pendingF || pendingU)) return fail('PRIMARY_RAIL_SETTLEMENT_INFLIGHT',limits);
    if (freeChoice) {
      // No principal remains. Prefer a usable bound account until the user explicitly selects a rail.
      const preferred = opts.rail || (allowFiat && (bankDest || !wallet || !allowUsdt) ? bank : crypto);
      if (preferred === bank) fiat = gross;
      else if (preferred === crypto) usdt = gross;
      else return fail('QUOTE_STALE_REFRESH_REQUIRED');
    } else {
      if (primaryRail === bank) { fiat = Math.min(gross,f); usdt = gross - fiat; }
      else { usdt = Math.min(gross,u); fiat = gross - usdt; }
      if ((fiat && pendingF && fiat > f-pendingF) || (usdt && pendingU && usdt > u-pendingU)) {
        return fail('PRIMARY_RAIL_SETTLEMENT_INFLIGHT', limits);
      }
      if (gross > f+u) return fail('EXCEEDS_WATERMARK_HEADROOM',limits);
    }
    const meta = {...limits, primaryRail, freeChoice, allowFiat, allowUsdt, needsBank:!!fiat, needsUsdt:!!usdt,
      minFiatCashoutRM:min.fiat, minUsdtCashout:min.usdt};
    if (!gross || (fiat && !fiatOK(fiat)) || (usdt && !usdtOK(usdt))) return fail('CASHOUT_SPLIT_UNSATISFIABLE',meta);
    if ((fiat && !bankDest) || (usdt && !wallet)) return fail('NO_BOUND_DESTINATION',meta);
    if (usdt && !['TRC20','BEP20'].includes(wallet.chain)) return fail('QUOTE_STALE_REFRESH_REQUIRED',meta);
    const networkFee = !usdt ? 0 : wallet.chain === 'BEP20' ? fx.bep20FeeUsdt : fx.trc20FeeUsdt;
    // D-063. One fee on each used rail, regardless of how many cards fund it.
    // Match the existing MYR corridor: round wire units down, the MYR fee equivalent up.
    const bankFeeRM = fiat ? fx.fiatCashoutFeeRM : 0;
    if (![bankFeeRM,networkFee].every(isAmount)) return fail('QUOTE_STALE_REFRESH_REQUIRED',meta);
    const rate = cent(fx.sellRate), fFee = cent(bankFeeRM), paidUnits = cent(networkFee);
    const chainCost = paidUnits * rate;
    if (![chainCost,fFee,usdt*100,rate].every(Number.isSafeInteger)) return fail('QUOTE_STALE_REFRESH_REQUIRED',meta);
    const uFee = Math.ceil(chainCost/100), fee = fFee + uFee;
    const grossUnits = Math.floor(usdt*100/rate), netUnits = grossUnits-paidUnits;
    if ((fiat && fiat <= fFee) || (usdt && (usdt <= uFee || netUnits <= 0))) return fail('BELOW_CHANNEL_FEE',meta);
    const legs = [];
    if (fiat) legs.push({rail:bank, grossRM:money(fiat), feeRM:money(fFee), amountRM:money(fiat-fFee),
      destId:bankDest.id, destMasked:BK.bankDest(bankDest), status:'PENDING',
      feeNote:'฿' + money(fFee).toFixed(2)});
    if (usdt) legs.push({rail:crypto, grossRM:money(usdt), feeRM:money(uFee), amountRM:money(usdt-uFee),
      grossUsdt:money(grossUnits), feeUsdt:money(paidUnits), amountUsdt:money(netUnits), network:wallet.chain, destId:wallet.id,
      destMasked:wallet.masked, status:'PENDING', feeNote:money(paidUnits).toFixed(2)+' USDT '+wallet.chain});
    if (primaryRail === crypto && legs.length > 1) legs.reverse();
    legs.forEach((x,i) => { x.legId='L'+(i+1); x.fxVersion=fx.version; x.principalRail=freeChoice?'NONE':x.rail;
      x.minGross=x.rail===crypto ? min.usdt : min.fiat; x.minCurrency=x.rail===crypto ? 'USDT' : 'THB'; });
    return {ok:true, ...meta, feeRM:money(fee), netRM:money(gross-fee), payoutLegs:legs,
      networkFee, bankFeeRM, sellRate:fx.sellRate, fxVersion:fx.version, fxConfig:configSnapshot(fx),
      userUid:wm.uid, itemIds:items.map(x=>x.id).sort()};
  }
  const matches = (a,b) => a.ok && b.ok && ['userUid','itemIds','primaryRail','grossRM','feeRM','netRM',
    'fxVersion','sellRate','networkFee','bankFeeRM','fxConfig','minFiatCashoutRM','minUsdtCashout','payoutLegs','routing','holdReason'].every(key=>JSON.stringify(a[key])===JSON.stringify(b[key]));
  // Receipts and operations always read the same frozen leg. Never price an old order from live FX.
  const usdtText=n=>Number.isFinite(n)?n.toFixed(2)+' USDT':'—';
  const rmText=(n,site='th')=>Number.isFinite(n)?D.fmtMoney(n,site):'—';
  function receipt(leg,order) {
    const site=order?.snapshotSite==='my'||order?.country==='MY'||leg.minCurrency==='MYR'?'my':'th';
    const local=n=>rmText(n,site);
    const chain=leg.rail===crypto, fee=leg.quotedFee || leg;
    const native=fee.rail===crypto;
    const singleLocal=order?.payoutLegs?.length===1 && !chain && !native;
    const gross=leg.grossRM ?? (singleLocal?order.grossRM:null);
    const charge=fee.feeRM ?? (singleLocal?order.feeRM:null);
    return {
      method:chain ? (leg.network||'USDT') : (site==='th'?'THB':'MYR'),
      gross:chain ? usdtText(leg.grossUsdt) : local(gross),
      net:chain ? usdtText(leg.amountUsdt) : local(leg.amountRM),
      fee:native ? usdtText(fee.feeUsdt) : local(charge),
      feeName:native ? (fee.network||'USDT')+' 网络费':'本地手续费',
      equivalent:local(leg.amountRM)
    };
  }
  const snapshotText=row=>row.fxVersion && Number.isFinite(row.sellRate)?row.fxVersion+' @ '+row.sellRate.toFixed(2):'—';
  const status=(state,en,ms,zh,tw)=>window.PV_VAULT_UI.pick(state,en,ms,zh,tw);
  function orderStatus(state) {
    const label=status(state,'Partially paid','Dibayar sebahagian','部分到账','部分到帳');
    return {short:label,full:label,cls:'warn',amtCls:'is-pending',canCancel:false};
  }
  // A pending principal refund can only move to another destination of the SAME rail.
  // Never infer permission to cross rails from the user's current balance or the other leg.
  function alternatives(order,leg) {
    const bk=window.PV_BANKS, owner=order.uid, origin=leg.principalRail;
    if (!origin || !['NONE',leg.rail].includes(origin) || leg.status!=='FAILED_CONFIRMED')return [];
    const isAlternative=(a,rail)=>a.id && a.masked && (!a.uid||a.uid===owner) && a.active!==false &&
      (leg.rail!==rail || (leg.destId ? a.id!==leg.destId : !String(leg.destMasked||'').includes(a.masked)));
    const banks=(bk.banksForOwner(owner)||[]).filter(b=>isAlternative(b,bank) && bk.isValidMyPhone(b.phone))
      .map(b=>({rail:bank,destId:b.id,destMasked:bk.bankDest(b)}));
    const wallets=(bk.walletsForOwner(owner)||[]).filter(u=>isAlternative(u,crypto) && ['TRC20','BEP20'].includes(u.chain))
      .map(u=>({rail:crypto,destId:u.id,network:u.chain,destMasked:u.masked}));
    if (origin===bank) return banks;
    if (origin===crypto) return wallets;
    return leg.rail===crypto ? [...banks,...wallets] : [...wallets,...banks];
  }
  function reprice(order,leg,requested,state) {
    const fail=err=>({ok:false,err}), uid=order.uid;
    if (!uid || (state?.surface==='player' && (!state.isAuthenticated || state.userUid!==uid || D.USER_WATERMARK.uid!==uid)))
      return fail('REVIEW_BLOCKED');
    const choices=alternatives(order,leg), was=order.rerouteReview;
    const pinned=was?.legId===leg.legId && ['waiting','accepted'].includes(was.status) ? was.target:null;
    const desired=requested || pinned;
    if (!leg.principalRail) return fail('REVIEW_PRINCIPAL');
    if (desired?.rail && leg.principalRail!=='NONE' && desired.rail!==leg.principalRail) return fail('ORIGINAL_RAIL_REQUIRED');
    const dest=choices.find(x=>(!desired?.rail||x.rail===desired.rail)&&(!desired?.destId || x.destId===desired.destId));
    if (!dest)return fail('NO_BOUND_DESTINATION');
    if(leg.principalRail==='NONE' && dest.rail!==leg.rail) {
      const wm=window.PV_ACCOUNT_SESSION.watermarkForUid(uid);
      if(!wm || wm.fiatNetRM!==0 || wm.usdtNetRM!==0)return fail('ORIGINAL_RAIL_REQUIRED');
    }
    const fx=D.FX_CONFIG, chain=dest.rail===crypto;
    if(chain && fx?.usdtPausedByDev)return fail('USDT_DEV_PAUSED');
    if(!fx?.version || !isAmount(fx.sellRate) || fx.sellRate<=0 || !isAmount(leg.grossRM))return fail('QUOTE_MISSING');
    if(dest.rail===leg.rail) {
      // Same rail. Keep the original customer quote even if the current channel or FX costs change.
      if(!isAmount(leg.feeRM) || !isAmount(leg.amountRM) || leg.amountRM<=0 ||
        (chain && (![leg.grossUsdt,leg.amountUsdt,leg.feeUsdt].every(isAmount) || leg.amountUsdt<=0 ||
          cent(leg.grossUsdt)!==cent(leg.amountUsdt)+cent(leg.feeUsdt))))return fail('QUOTE_MISSING');
      if(!order.fxVersion || !Number.isFinite(leg.minGross))return fail('MANUAL_REVIEW_REQUIRED');
      const next={legId:leg.legId,principalRail:leg.principalRail,...dest,grossRM:leg.grossRM,feeRM:leg.feeRM,amountRM:leg.amountRM,
        fxVersion:leg.fxVersion||order.fxVersion,sellRate:leg.sellRate??order.sellRate,minCurrency:leg.minCurrency,minGross:leg.minGross,
        protectedQuote:true,feeNote:chain?leg.feeUsdt.toFixed(2)+' USDT '+dest.network:rmText(leg.feeRM)};
      if(chain)Object.assign(next,{grossUsdt:leg.grossUsdt,feeUsdt:leg.feeUsdt,amountUsdt:leg.amountUsdt});
      return {ok:true,next};
    }
    const fees=chain ? (dest.network==='BEP20'?fx.bep20FeeUsdt:fx.trc20FeeUsdt) : fx.fiatCashoutFeeRM;
    if (!isAmount(fees)) return fail('QUOTE_MISSING');
    const gross=cent(leg.grossRM), rate=cent(fx.sellRate), grossUnits=Math.floor(gross*100/rate);
    const cost=chain ? Math.ceil(cent(fees)*rate/100) : cent(fees);
    const min=chain ? fx.minUsdtCashout : fx.minFiatCashoutRM;
    if(!isAmount(min)) return fail('MINIMUM_CONFIG_MISSING');
    if((chain?grossUnits:gross)<cent(min) || gross<=cost || chain && grossUnits<=cent(fees))return fail('MANUAL_REVIEW_REQUIRED');
    const next={legId:leg.legId,principalRail:leg.principalRail,...dest,grossRM:leg.grossRM,feeRM:money(cost),amountRM:money(gross-cost),
      fxVersion:fx.version,sellRate:fx.sellRate,minCurrency:chain?'USDT':'THB',minGross:min,
      feeNote:chain?fees.toFixed(2)+' USDT '+dest.network:rmText(fees)};
    if(chain)Object.assign(next,{grossUsdt:money(grossUnits),feeUsdt:fees,amountUsdt:money(grossUnits-cent(fees))});
    return {ok:true,next};
  }
  return {quote, alternatives, reprice, minimums, isAmount, matches, syncPrincipal, receipt, snapshotText, orderStatus, rmText};
})();

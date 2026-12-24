// Interactive TH pricing fixture. Nothing here contacts or represents an approved payment provider.
window.LP_TH_PAY=(()=>{
  const D=window.PV_DATA,S=D.SITES.th,fx=D.FX_CONFIG;
  const params=new URLSearchParams(location.search);
  const sample=params.get('channels')==='demo';
  const scale=n=>Math.round(n*100);
  const example={site:'th',currency:'THB',minFiatCashoutRM:200,minUsdtCashout:10,
    version:'TH-FX-01',buyRate:33,sellRate:33.4,trc20FeeUsdt:1.5,bep20FeeUsdt:.5,fiatCashoutFeeRM:12,
    extRefRate:33.2,extDeviationPct:0,usdtPausedByDev:false,last24hDeltaPct:0,updatedAt:'2026-12-14 09:45 ICT',
    history:[{ver:'TH-FX-01',buy:33,sell:33.4,by:'TH · Demo',at:'2026-12-14 09:45',note:'THB / USDT'}]};
  const previous=structuredClone(fx);
  Object.assign(fx,example);
  S.providers=[
    {id:'thtransfer',rail:'FIAT',currency:'THB',name:'THB · Demo',enabled:sample},
    {id:'usdt',rail:'USDT',currency:'USDT',name:'USDT · Demo',enabled:sample,depositNetworks:{TRC20:true,BEP20:true}}
  ];
  S.tiers=[100,300,500,1000,2000];S.fee=fx.fiatCashoutFeeRM;
  // All numbers are example terms in minor units. Absence is distinct from zero.
  const terms={revision:1,THB:{minimum:10000,single:500000,day:1200000},USDT:{minimum:500,single:20000,day:50000}};
  function deviation(){
    const mid2=scale(fx.buyRate)+scale(fx.sellRate),ref2=Math.round(fx.extRefRate*200);
    const valid=ref2>0&&Number.isSafeInteger(ref2)&&Number.isSafeInteger(mid2);
    const difference=Math.abs(mid2-ref2);
    return {halt:!valid||difference*200>ref2*3,pct:valid?100*difference/ref2:NaN};
  }
  function rolling(){
    return fx.history.reduce((total,x)=>Number.isFinite(x.delta)&&x.atMs<=Date.now()&&x.atMs>Date.now()-86400000?total+x.delta:total,0);
  }
  const payout={enabled:params.get('payoutDemo')==='local',rev:1,currency:'THB',
    limitMinor:150000,dailyMinor:300000,reviewMinor:50000,doubleMinor:100000,networks:['TRC20','BEP20'],localBank:true};
  function payoutReady(state,q){
    if(!state.isAuthenticated||state.accountFrozen||state.killMaint||state.killSellback||
       state.site!=='th'||state.userUid!==D.USER_WATERMARK.uid||!payout.enabled||payout.currency!=='THB'||!payout.rev||
       fx.site!=='th'||fx.currency!=='THB'||!fx.version||!q?.ok||!q.payoutLegs?.length)return false;
    const {limitMinor,dailyMinor,reviewMinor,doubleMinor}=payout;
    if(![limitMinor,dailyMinor,reviewMinor,doubleMinor].every(n=>Number.isSafeInteger(n)&&n>0)||
      limitMinor>dailyMinor||reviewMinor>doubleMinor||doubleMinor>limitMinor)return false;
    const amount=scale(q.grossRM);
    const usage=Math.max(D.USER_WATERMARK.user24hCashoutRM,D.USER_WATERMARK.dest24hCashoutRM);
    if(!Number.isSafeInteger(amount)||amount<=0||amount>limitMinor||!Number.isFinite(usage)||usage<0||scale(usage)+amount>dailyMinor)return false;
    return q.payoutLegs.every(x=>x.rail==='FIAT'?payout.localBank===true&&x.minCurrency==='THB':
      x.rail==='USDT'&&x.minCurrency==='USDT'&&payout.networks?.includes(x.network)&&!fx.usdtPausedByDev&&!deviation().halt);
  }
  const orderKey=()=>[terms.revision,fx.version,S.code,fx.buyRate,fx.sellRate,fx.usdtPausedByDev];
  function channels(state){
    if(state.site!=='th'||!state.isAuthenticated||state.killMaint||state.accountFrozen||state.thExample==='payments'||
      S.code!=='TH'||fx.site!=='th'||fx.currency!=='THB')return [];
    return S.providers.filter(ch=>ch.enabled===true&&
      (ch.id==='thtransfer'&&ch.currency==='THB'||ch.id==='usdt'&&ch.currency==='USDT'&&
      !deviation().halt&&window.PV_CASHIER_DETAIL.usdtDepositConfig('th').networks.length)
      &&Object.values(terms[ch.currency]||{}).length===3&&
      Object.values(terms[ch.currency]).every(x=>Number.isSafeInteger(x)&&x>0));
  }
  const dateKey=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const usage=(uid,curr)=>D.DEPOSITS.filter(x=>x.uid===uid&&x.snapshotSite==='th'&&x.paidCurrency===curr&&
    x.date===dateKey()&&!['FAILED','REJECTED','CLOSED_UNPAID'].includes(x.status)).reduce((n,x)=>n+x.paidMinor,0);
  function quote(state,id,raw,network){
    const ch=channels(state).find(x=>x.id===id);
    if(!ch||!state.userUid)return null;
    const usdt=ch.rail==='USDT',cur=ch.currency,bounds=terms[cur];
    if(usdt&&(!PV_CASHIER_DETAIL.usdtDepositConfig('th').effective[network]||!fx.version))return null;
    if(!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(raw))return null;
    const [whole,cents='']=raw.split('.');
    const n=Number(whole+cents.padEnd(2,'0'));
    if(n<bounds.minimum||n>bounds.single||n+usage(state.userUid,cur)>bounds.day)return null;
    const credited=usdt?Math.floor(n*scale(fx.buyRate)/100):n;
    if(!Number.isSafeInteger(credited)||credited<=0)return null;
    const rewards=PV_PROMOS.quoteRewards(state,ch,n/100,credited/100);
    return {key:JSON.stringify([state.userUid,...orderKey(),id,network,terms[cur],dateKey(),n,credited,rewards]),currency:cur,
      minor:n,credited,rate:usdt?fx.buyRate:null,fee:0,bonus:scale(rewards?.offer?.bonusRM||0),rewards,version:fx.version,until:Date.now()+900000};
  }
  function inFlight(state){
    return D.DEPOSITS.find(r=>r.uid===state.userUid&&r.snapshotSite==='th'&&['PROCESSING','UNKNOWN','REFUNDING','REVERSAL_REVIEW'].includes(r.status));
  }
  // D-089 / D-096. Read the original credit snapshot only. Legacy rm is never a THB fallback.
  function creditSnapshot(row){
    if(row?.snapshotSite==='my'){
      if(row.credit_currency!=null||row.credit_minor!=null||row.creditedMinor!=null||
         !Number.isFinite(row.rm)||row.rm<0)return null;
      return {site:'my',amount:row.rm};
    }
    if(row?.snapshotSite!=='th'||row.credit_currency!=='THB'||
       !Number.isSafeInteger(row.credit_minor)||row.credit_minor<=0)return null;
    const actual=row.status==='REVERSED'?0:row.credit_minor;
    if(row.creditedMinor!==undefined&&row.creditedMinor!==actual)return null;
    return {site:'th',amount:row.credit_minor/100};
  }
  function create(q,state,id,raw,network){
    const fresh=quote(state,id,raw,network);
    if(!q||!fresh||q.posted||inFlight(state)||Date.now()>=q.until||fresh.key!==q.key)return null;
    const usdt=fresh.currency==='USDT';
    const row={id:'TH-LOCAL-'+(D.DEPOSITS.length+1),uid:state.userUid,snapshotSite:'th',date:dateKey(),
      status:'PROCESSING',method:usdt?'USDT · '+network:'THB',rail:usdt?'USDT':'FIAT',
      credit_currency:'THB',credit_minor:fresh.credited,paidMinor:fresh.minor,paidCurrency:fresh.currency,
      rate:fresh.rate,fxVer:fresh.version,feeMinor:fresh.fee,bonusMinor:fresh.bonus,until:q.until};
    if(!PV_PROMOS.reserveRewards(row,fresh.rewards))return null;
    if(usdt)Object.assign(row,{usdt:fresh.minor/100,network});
    q.posted=true;D.DEPOSITS.unshift(row);return row;
  }
  // A delayed signal reads the original simulated order. It never reprices or credits a second time.
  function resolve(state,row,result){
    if(!row||!D.DEPOSITS.includes(row)||row.uid!==state.userUid||row.snapshotSite!=='th'||state.site!=='th'||!state.isAuthenticated||
       D.USER_WATERMARK.uid!==row.uid||!row.id.startsWith('TH-LOCAL-'))return false;
    if(row.status==='REFUNDING'&&result==='REFUNDED'){
      row.status='REFUNDED';row.refundConfirmed=true;row.refundedMinor=row.paidMinor;return true;
    }
    const reverse=row.status==='SUCCESS'&&result==='REVERSED';
    if(!reverse){
      if(!['PROCESSING','UNKNOWN'].includes(row.status)||!['SUCCESS','UNKNOWN','REFUNDING','CLOSED_UNPAID'].includes(result))return false;
      if(result==='SUCCESS'&&Date.now()>=row.until)result='REFUNDING';
      if(result!=='SUCCESS'){
        if(result!=='UNKNOWN')PV_PROMOS.cancelRewards(row);
        row.status=result;return true;
      }
    }
    // A reversal after funds have moved requires reconciliation. Do not fabricate a negative balance.
    const rail=row.rail==='FIAT'?'fiat':'usdt';
    const entries=[[S,'freshPaidPoolRM'],[S,'paidBalance'],[D.USER_WATERMARK,rail+'NetRM'],
      [D.TREASURY,rail+'ReserveRM'],[D.TREASURY,rail+'LiabilityRM'],
      [D.REVENUE_STATS,'depositsRM'],[D.REVENUE_STATS,rail==='fiat'?'depositsFiatRM':'depositsUsdtRM']];
    const amount=row.credit_minor;
    if(!creditSnapshot(row)||reverse&&row.creditedMinor!==amount)return false;
    const totals=entries.map(([o,k])=>scale(o[k]??(k==='freshPaidPoolRM'?S.paidBalance:0))+(reverse?-1:1)*amount);
    if(totals.some(n=>n<0||!Number.isSafeInteger(n))||reverse&&row.afterCredit!==scale(S.freshPaidPoolRM)){
      if(reverse)row.status='REVERSAL_REVIEW';
      return false;
    }
    if(!PV_PROMOS.postRewards(state,row,reverse)){
      row.status=reverse?'REVERSAL_REVIEW':'UNKNOWN';return false;
    }
    entries.forEach(([obj,key],i)=>obj[key]=totals[i]/100);
    row.status=result;
    row.creditedMinor=reverse?0:amount;
    if(reverse)row.reversedMinor=amount;
    else row.afterCredit=scale(S.freshPaidPoolRM);
    row.rm=row.creditedMinor/100;
    D.syncSingleTotalBalance('th');
    const user=D.USER_PROFILES.find(x=>x.uid===state.userUid);
    if(user)user[rail+'NetRM']=D.USER_WATERMARK[rail+'NetRM'];
    window.PV_PAYOUT_ROUTING.syncPrincipal(D.USER_WATERMARK);D.recomputeCover();
    return true;
  }
  return {payout,payoutReady,inFlight,previous,terms,quote,usage,channels,create,resolve,creditSnapshot,deviation,rolling};
})();

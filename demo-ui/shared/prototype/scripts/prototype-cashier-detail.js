window.PV_CASHIER_DETAIL = (() => {
  function usdtDepositConfig(site='th'){
    const D=window.PV_DATA||{}, methods=D?.SITES?.[site]?.providers, p=Array.isArray(methods)?methods.find(x=>x?.id==='usdt'):null;
    const enabled=v=>site==='th'?v===true:v!==false;
    const configured=p?.depositNetworks||{}, totalEnabled=!!p && enabled(p.enabled), circuitOpen=D.FX_CONFIG?.usdtPausedByDev!==true && (site!=='th'||window.LP_TH_PAY?.deviation().halt===false);
    const effective={TRC20:totalEnabled&&circuitOpen&&enabled(configured.TRC20),BEP20:totalEnabled&&circuitOpen&&enabled(configured.BEP20)};
    return {provider:p,totalEnabled,circuitOpen,configured:{TRC20:enabled(configured.TRC20),BEP20:enabled(configured.BEP20)},effective,networks:Object.keys(effective).filter(n=>effective[n])};
  }
  // Mirror the demo's two distinct thresholds. Never advertise a paused rail.
  function minimum(lang,amount,site='th'){
    const D=window.PV_DATA, methods=D?.SITES?.[site]?.providers;
    if(!Array.isArray(methods))return '';
    const local=methods.some(p=>p?.rail==='FIAT' && p.enabled===true);
    const coin=usdtDepositConfig(site).networks.length>0;
    const sep=window.PV_I18N.pick(lang,{en:' or ',th:' หรือ ',ms:' atau ','zh-Hans':' 或 ','zh-Hant':' 或 '});
    if(site==='th'){
      const minCoin=D.SITES.th.firstTopupUsdt;
      return [local&&Number.isFinite(amount)&&amount>0&&'฿'+amount+'+',coin&&Number.isFinite(minCoin)&&minCoin>0&&minCoin+' USDT+'].filter(Boolean).join(sep);
    }
    return '';
  }
  function referralRules(){
    const D=window.PV_DATA||{}, r=D.REFERRAL_CONFIG||{};
    if(typeof r.syncEffective==='function')r.syncEffective();
    const number=function(){
      for(let i=0;i<arguments.length;i++){
        const n=arguments[i];
        if(Number.isFinite(n)&&n>=0)return n;
      }
      return null;
    };
    const clock=window.PV_PROMOS&&typeof window.PV_PROMOS.getClockDate==='function' ? window.PV_PROMOS.getClockDate() : '';
    return {
      enabled:r.enabled!==false,
      monthKey:String(clock||'').slice(0,7),
      inviteeBonusPct:number(r.inviteeBonusPct),
      inviteeBonusCapRM:number(r.inviteeBonusCapRM),
      inviterPct:number(r.inviterPct),
      perFriendCapRM:number(r.perFriendCapRM),
      windowDays:number(r.windowDays),
      monthlyFriendLimit:number(r.monthlyFriendLimit),
      monthlyCapRM:number(r.monthlyCapRM),
      minQualifyingTopupRM:number(r.minQualifyingTopupRM)
    };
  }
  function referralTerms(state){
    const D=window.PV_DATA, r=referralRules();
    if(!D || !r.enabled || ![r.inviteeBonusPct,r.inviteeBonusCapRM,r.inviterPct,r.perFriendCapRM,r.windowDays,r.monthlyFriendLimit,r.monthlyCapRM,r.minQualifyingTopupRM].every(n=>Number.isFinite(n) && n>=0))return '';
    const min=minimum(state.lang,r.minQualifyingTopupRM,state.site);
    if(!min)return '';
    const amt=`+${r.inviteeBonusPct}%`, cap=`฿${r.inviteeBonusCapRM}`, share=r.inviterPct+'%';
    const days=r.windowDays+' days', friends=r.monthlyFriendLimit+' friends', monthCap=`฿${r.monthlyCapRM}`;
    return window.PV_I18N.pick(state.lang,{
      th:`เพื่อนได้รับ ${amt} เมื่อเติมเงินครั้งแรกตั้งแต่ ${min} สูงสุด ${cap} คุณได้รับ ${share} จากการเปิดซองที่เข้าเกณฑ์ภายใน ${r.windowDays} วัน จำกัด ฿${r.perFriendCapRM} ต่อคน สูงสุด ${r.monthlyFriendLimit} คนต่อเดือน รวมไม่เกิน ${monthCap}`,
      en:`Friends get ${amt} on a first deposit of ${min} (up to ${cap}). Earn ${share} on eligible opens in their first ${days}. Earn up to ฿${r.perFriendCapRM} per friend and ${monthCap} across ${friends} per calendar month in Thailand. Make your first deposit to claim.`,
      ms:`Rakan dapat ${amt} untuk deposit pertama ${min} (hingga ${cap}). Dapat ${share} untuk pembukaan pek yang layak dalam ${r.windowDays} hari pertama. Had ฿${r.perFriendCapRM}/rakan, ${monthCap} dan ${r.monthlyFriendLimit} rakan setiap bulan kalendar Thailand. Tuntut selepas deposit pertama anda.`,
      'zh-Hans':`好友首充 ${min} 可获 ${amt}，最高 ${cap}。好友注册后 ${r.windowDays} 天内符合条件的实付开包，你可获得 ${share}。每人最高 ฿${r.perFriendCapRM}，每月最多 ${r.monthlyFriendLimit} 人、฿${r.monthlyCapRM}。本人首充后可领取。`,
      'zh-Hant':`好友首儲 ${min} 可獲 ${amt}，最高 ${cap}。好友註冊後 ${r.windowDays} 天內符合條件的實付開包，你可獲得 ${share}。每人最高 ฿${r.perFriendCapRM}，每月最多 ${r.monthlyFriendLimit} 人、฿${r.monthlyCapRM}。本人首儲後可領取。`
    });
  }
  return {usdtDepositConfig, minimum, referralRules, referralTerms};
})();

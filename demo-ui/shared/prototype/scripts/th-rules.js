// The storefront and both admin pages read one in-memory set of approved demo settings.
window.LP_RULES=(()=>{
  const data=()=>window.PV_DATA;
  const moduleOf=id=>data().CAMPAIGN_MODULES.find(m=>m.id===id);
  const plugged=id=>moduleOf(id)?.plugged===true;
  const positive=x=>Number.isFinite(x)&&x>0;
  function maxBox(){
    const l=(window.PV_SHIPPING_REFUNDS?.tariffs||[]).filter(r=>LP_DELIVERY.valid(r)&&LP_CAPACITY.rates(r.satang));
    return l.length?Math.max(...l.map(r=>r.satang))/100:null;
  }
  function topupReady(state={}){
    // Guests may see a promotion, but may never submit a deposit without signing in.
    return window.LP_TH_PAY.channels({...state,site:'th',isAuthenticated:true}).some(x=>x.currency==='THB');
  }
  function firstReady(){
    const box=maxBox();
    return topupReady()&&positive(data().SITES.th.firstTopup)&&data().SITES.th.firstRewardApproved===true&&
      positive(box)&&moduleOf('CMP-FIRST-TOPUP')?.escrowRM>=box;
  }
  function canInvite(){
    const cfg=data().REFERRAL_CONFIG;
    const r=window.PV_CASHIER_DETAIL.referralRules();
    return topupReady()&&cfg.termsApprovedTH===true&&[r.minQualifyingTopupRM,r.inviteeBonusPct,r.inviteeBonusCapRM,r.inviterPct,r.perFriendCapRM,
      r.windowDays,r.monthlyFriendLimit,r.monthlyCapRM].every(positive);
  }
  function setInvites(on){
    const m=moduleOf('CMP-C2C-REFERRAL');
    if(!m||on&&!canInvite())return false;
    m.plugged=on;data().REFERRAL_CONFIG.enabled=on;return true;
  }
  return {plugged,topupReady,firstReady,canInvite,setInvites,maxBox};
})();

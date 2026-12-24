// Check-in calendar presentation only. The rewards engine still owns status and claims.
window.PV_CHECKIN = (function () {
  'use strict';

  const D = window.PV_DATA;
  const I = window.PV_I18N;
  const PRIZE = window.PV_PRIZE;
  const locale=state=>['zh-Hans','zh-Hant','th','en'].includes(state.lang)?state.lang:'en';
  const WEEKLY_COPY = Object.freeze({
    weeklyCheckinTitle: ['Weekly Check-In', 'เช็กอินประจำสัปดาห์', '每周签到', '每週簽到'],
    weeklyDayChanged: ["The check-in window or today's reward just changed. Latest rewards loaded.", 'รอบเช็กอินหรือรางวัลวันนี้เปลี่ยนแล้ว โปรดตรวจสอบรางวัลล่าสุด', '签到时段或今天的奖励刚刚更新，已加载最新奖励。', '簽到時段或今天的獎勵剛剛更新，已載入最新獎勵。'],
    weeklyPaused: ['Weekly check-in is paused.', 'พักการเช็กอินประจำสัปดาห์', '每周签到已暂停。', '每週簽到已暫停。'],
    weeklyTopupRemaining: ['Top up ฿{amount} more this week to unlock check-in.', 'เติมเงินอีก ฿{amount} ในสัปดาห์นี้เพื่อปลดล็อกการเช็กอิน', '本周再充值 ฿{amount} 即可解锁签到。', '本週再儲值 ฿{amount} 即可解鎖簽到。'],
    weeklyAlreadyClaimed: ["Today's reward was already claimed.", 'รับรางวัลวันนี้แล้ว', '今天的奖励已领取。', '今天的獎勵已領取。'],
    weeklyRewardUnavailable: ['Reward unavailable.', 'ยังรับรางวัลนี้ไม่ได้', '奖品暂不可领。', '獎品暫不可領。'],
    weeklyBudgetExhausted: ['Weekly check-in budget pool exhausted.', 'รางวัลสัปดาห์นี้หมดแล้ว', '每周签到预算池已用尽。', '每週簽到預算池已用盡。']
  });
  const LOCALE_INDEX = {en: 0, th: 1, 'zh-Hans': 2, 'zh-Hant': 3};
  function translateWeeklyMessage(message, lang) {
    if (!message || typeof message !== 'object') return message || '';
    const copy = WEEKLY_COPY[message.key];
    if (!copy) return message.key || '';
    let text = copy[LOCALE_INDEX[lang] ?? 0] || copy[0];
    Object.keys(message.params || {}).forEach(function (name) { text = text.replace('{' + name + '}', message.params[name]); });
    return text;
  }
  const weeklyTitle = lang => translateWeeklyMessage({key:'weeklyCheckinTitle'}, lang);
  function phrase(lang, value) {
    if(lang==='th')return ({Mon:'จ.',Tue:'อ.',Wed:'พ.',Thu:'พฤ.',Fri:'ศ.',Sat:'ส.',Sun:'อา.'})[value]||value;
    const rows = window.PV_I18N_DETAIL && window.PV_I18N_DETAIL[lang];
    const row = rows && rows.find(function (item) { return item[0] === value; });
    return row && row[1] || value || '';
  }

  const labels={
    target:['Weekly top-up threshold','ยอดเติมเงินขั้นต่ำต่อสัปดาห์','本周充值门槛','本週儲值門檻'],
    grand:['Grand prize','รางวัลใหญ่','大奖','大獎'],
    today:['Today','วันนี้','今天','今天'],
    missed:['Missed','พลาดแล้ว','已错过','已錯過'],
    claimed:['Claimed ✓','รับแล้ว ✓','已领取 ✓','已領取 ✓'],
    unlocked:['Unlocked this week','ปลดล็อกแล้ว','本周已解锁','本週已解鎖'],
    terms:['Pending setup','รอกำหนดเงื่อนไข','待配置','待設定'],
    budget:['Out of budget','ครบจำนวนแล้ว','已领完','已領完'],
    unavailable:['Unavailable','ยังรับไม่ได้','暂不可领','暫不可領'],
    upcoming:['Upcoming','เร็ว ๆ นี้','待开放','待開放'],
    upcomingA11y:['Upcoming','ยังไม่ถึงวันรับ','待开放','待開放'],
    goal:['This week','สัปดาห์นี้','本周充值','本週儲值'],
    topup:['Top up','เติมเงิน','充值','儲值'],
    signIn:['Sign in','เข้าสู่ระบบ','登录','登入'],
    credits:['Credits','เครดิต','赠金','贈金'],
    topupLabel:['Top-up','เติมเงิน','充值','儲值'],
    voucher:['Top-up voucher','คูปองเติมเงิน','充值券','儲值券'],
    min:['Min.','ขั้นต่ำ','满','滿'],
    max:['Max.','สูงสุด','最高','最高'],
    shipping:['Shipping','ค่าส่ง','运费券','運費券'],
    shippingVoucher:['Shipping voucher','คูปองค่าส่ง','运费券','運費券'],
    claim:['Claim','รับ','领取','領取'],
    week:['Weekly rewards','รางวัลประจำสัปดาห์','本周奖励','本週獎勵'],
    details:['Reward conditions','เงื่อนไขรับรางวัล','奖励条件','獎勵條件'],
    topupBonus:['Top-up bonus','โบนัสเติมเงิน','充值加赠','儲值加贈'],
    cap:['Cap','สูงสุด','封顶','封頂'],
    appliesTo:['Applies up to','คำนวณจากยอดเติมไม่เกิน','适用最高充值','適用最高儲值'],
    voucherTerm:['Expires {n} days after claim','หมดอายุหลังรับ {n} วัน','领取后第 {n} 天到期','領取後第 {n} 天到期'],
    oneBox:['1 box','1 กล่อง','1 箱','1 箱'],
    baseShipping:['Free base shipping for one box','ฟรีค่าจัดส่งพื้นฐานสำหรับกล่องการ์ด 1 กล่อง','免一箱基础运费','免一箱基礎運費'],
    shippingMax:['Up to {amount} off base shipping','ลดค่าจัดส่งพื้นฐานสูงสุด {amount}','基础运费最高减免 {amount}','基礎運費最高減免 {amount}'],
    insuranceExcluded:['One card box only (15 slots). Sealed boxes, cases and insurance excluded.','เฉพาะกล่องการ์ด 1 กล่อง (15 ช่อง) ไม่รวมกล่องซีล ลัง และประกัน','限 1 个卡箱（15 格），不抵原封盒、整箱件费和保价费','限 1 個卡箱（15 格），不抵原封盒、整箱件費和保價費'],
    recorded:['Claimed','รับแล้ว','已领取','已領取'],
    locked:['Locked','ยังไม่ปลดล็อก','未解锁','未解鎖'],
    ready:['Ready','รับได้แล้ว','可领取','可領取'],
    success:['Claimed','รับแล้ว','已领取','已領取']
  };
  function label(lang,key){
    return labels[key][LOCALE_INDEX[lang]??0];
  }
  const compact=value=>String(Number(Number(value||0).toFixed(2)));
  const cash=value=>'฿'+Number(value||0).toFixed(2).replace(/\.00$/,'');
  function prize(day,lang) {
    const tr=k=>label(lang,k);
    if(day.type==='TOPUP_BONUS'){
      return ['+'+compact(day.bonusPermille/10)+'%',tr('topupLabel')];
    }
    if(day.type==='CREDITS')return [cash(day.valueRM),tr('credits')];
    if(day.type==='SHIPPING_VOUCHER'||day.type==='SHIPPING_BASE_WAIVER'){
      return [day.maxDiscountRM?cash(day.maxDiscountRM):tr('oneBox'),tr('shipping')];
    }
    return [phrase(lang,day.label),phrase(lang,day.subLabel)];
  }
  function condition(day,lang,pr) {
    const tr=k=>label(lang,k);
    if(day.type==='TOPUP_BONUS'){
      const cap=cash(pr.dayMaxCapRM(day));
      return `${tr('topupBonus')} +${compact(day.bonusPermille/10)}% · ${tr('min')} ${cash(day.minTopupRM)} · ${tr('cap')} ${cap} · ${tr('appliesTo')} ${cash(day.maxTopupRM)}`;
    }
    if(day.type==='SHIPPING_VOUCHER'||day.type==='SHIPPING_BASE_WAIVER'){
      const benefit=day.maxDiscountRM?tr('shippingMax').replace('{amount}',cash(day.maxDiscountRM)):tr('baseShipping');
      return `${benefit} · ${tr('insuranceExcluded')}`;
    }
    return '';
  }
  function details(wl,lang,pr,previewing) {
    const tr=k=>label(lang,k), groups=new Map();
    wl.days.forEach(day=>{
      if(!previewing&&!day.claimed&&pr.prizeUnavailable(day,wl))return;
      const terms=condition(day,lang,pr);
      const copy=terms && day.validDays ? terms+' · '+tr('voucherTerm').replace('{n}', day.validDays) : terms;
      if(!copy)return;
      if(!groups.has(copy))groups.set(copy,[]);
      groups.get(copy).push(phrase(lang,day.dow));
    });
    const rows=Array.from(groups,([copy,days])=>({copy,days:days.join(lang.startsWith('zh')?'、':', ')}));
    if(!rows.length)return '';
    return `<details class="ci-details"><summary><span>${D.esc(tr('details'))}</span></summary><ul>${rows.map(row=>`<li><strong>${D.esc(row.days)}</strong><span>${D.esc(row.copy)}</span></li>`).join('')}</ul></details>`;
  }
  function calendar(state,prefix) {
    const pr=window.PV_PROMOS;
    pr.syncWeekWindow();
    const wl=pr.WEEKLY_LOGIN, lang=locale(state), tr=k=>label(lang,k);
    const auth=state.isAuthenticated,unlocked=auth&&pr.isWeeklyQualified(),ready=unlocked&&pr.isTodayClaimable();
    const progress=auth?Math.max(0,Number(wl.userWeeklyNetTopupRM)||0):0;
    const goal=Math.max(0,Number(wl.minTopupRM)||0);
    const remaining=Math.max(0,goal-progress);
    const max=goal||1, value=goal?Math.min(goal,progress):(auth?1:0);
    const percent=value>=max?100:Math.min(99,Math.floor(100*value/max+1e-8));
    const today=wl.days.find(day=>day.dayNo===wl.todayDayNo);
    const giftState=!unlocked?'locked':today?.claimed?'claimed':ready?'ready':'unavailable';
    const giftText=tr(giftState==='claimed'?'recorded':giftState);
    const canUnlock=pr.hasWeeklyReward();
    const themeLabel=unlocked?tr('unlocked'):canUnlock?tr('goal'):
      tr(wl.days.some(d=>d.dayNo>=wl.todayDayNo&&!d.claimed&&pr.prizeUnavailable(d,wl)==='budget')?'budget':'unavailable');
    const action=unlocked||!canUnlock||!LP_RULES.topupReady(state)?'':`<button type="button" class="btn-cobalt ci-topup" id="${D.esc(prefix)}-topup">${D.esc(auth?tr('topup')+' '+cash(remaining):tr('signIn'))}</button>`;
    const key=[prefix,wl.weekStart,window.PV_PROMO_WALLETS.owner(),auth,goal].join('/');
    const amt=goal?`${cash(progress)} / ${cash(goal)}`:themeLabel;
    return `<div class="weekly-pass checkin-pass" data-no-i18n="1" data-progress-state="${giftState}">
      <div class="ci-gate">
        <div class="ci-header">
          <div class="ci-figures">
            <span>${D.esc(themeLabel)}</span>
            ${goal?`<div class="ci-money num"><strong>${cash(progress)}</strong> <span>/ ${cash(goal)}</span></div>`:''}
          </div>
          <div class="checkin-gift" data-gift-state="${giftState}" aria-hidden="true">${PRIZE.image('REWARD',{decorative:true})}</div>
        </div>
        <div class="ci-meter">
          <progress class="sr-only" value="${value}" max="${max}" aria-label="${D.esc(tr('target'))}" aria-valuetext="${D.esc(amt+', '+percent+'%, '+giftText)}"></progress>
          <div class="ci-track" aria-hidden="true" data-meter="${D.esc(key)}" data-ratio="${value/max*100}">
            <div class="ci-fill" style="width:${value/max*100}%"><i class="ci-trace"></i></div>
          </div>
          <span class="ci-ratio num" aria-hidden="true">${percent}%</span>
        </div>${action}
      </div>
      ${strip(wl,lang,prefix,auth,unlocked,ready)}
    </div>`;
  }
  function mark(name) {
    const crown=`<svg class="ci-crown" aria-hidden="true" viewBox="0 0 24 20" width="16" height="14">
      <path fill="currentColor" d="M1.6 5.2 7.5 9 12 2.1 16.5 9 22.4 5.2 20.2 15H3.8zM4 16.3h16v2.3H4z"/>
      <path fill="white" opacity=".88" d="m12 7 2 3-2 3-2-3z"/>
      <g fill="currentColor"><circle cx="1.9" cy="4.8" r="1.65"/><circle cx="12" cy="2" r="1.8"/><circle cx="22.1" cy="4.8" r="1.65"/></g>
    </svg>`;
    return name?`<span class="ci-medal" role="img" aria-label="${D.esc(name)}" title="${D.esc(name)}">${crown}</span>`:crown;
  }
  function shine(day) {
    const image=PRIZE.image(day.type,{...day,decorative:true});
    return `<span class="ci-gem" aria-hidden="true">
      ${image}<span class="ci-flares"><i></i><i></i><i></i></span>
    </span>`;
  }
  function preview(record) {
    return strip(record,'zh-Hans','preview',false,false,false,true);
  }
  function strip(wl,lang,prefix,auth,unlocked,ready,previewing=false) {
    const tr=k=>label(lang,k), pr=window.PV_PROMOS;
    return `<ol class="ci-days" aria-label="${D.esc(tr('week'))}">${wl.days.map(day=>{
        const current=!previewing && day.dayNo===wl.todayDayNo;
        const featured=day.isGrandPrize===true;
        const problem=!previewing&&!day.claimed&&day.dayNo>=wl.todayDayNo&&pr.prizeUnavailable(day,wl);
        const status=problem?'Unavailable':previewing?'Upcoming':window.PV_REWARDS.dayStatus(auth?day:{...day,claimed:false},wl.todayDayNo,unlocked,ready);
        const [amount,sub]=problem?[tr(problem),'']:prize(day,lang);
        const pieces=[`<strong class="num">${D.esc(amount)}</strong>`,`<span>${D.esc(sub)}</span>`];
        if(lang.startsWith('zh') || day.type==='TOPUP_BONUS')pieces.reverse();
        const dow=phrase(lang,day.dow), todayTxt=tr('today');
        const prizeText=[amount,sub,condition(day,lang,pr)].filter(Boolean).join(' · ');
        const claimLabel=lang==='th'?'รับรางวัลวัน'+dow+' '+prizeText:I.t(lang,'claimDayPrize',{day:dow,prize:prizeText});
        let tag='';
        if(status){
          const statusName=status==='Upcoming'?tr('upcomingA11y'):tr(status.toLowerCase());
          const visible=status==='Ready'||(status==='Locked'&&current)?todayTxt:lang==='th'&&status==='Locked'?'ล็อก':tr(status.toLowerCase());
          const accessible=status==='Ready'||(status==='Locked'&&current)?`${statusName} · ${todayTxt}`:statusName;
          tag=`<span class="ci-state" data-status="${D.esc(status)}" role="status" aria-label="${D.esc(accessible)}" title="${D.esc(statusName)}">${status==='Locked'?D.ICONS.lock:''}<span aria-hidden="true">${D.esc(visible)}</span></span>`;
        }
        const claim=auth&&status==='Ready';
        return `<li class="ci-day wl-day-tile${featured?' ci-grand':''}" data-weekday="${day.dayNo}" data-status="${status}" data-grand-prize="${featured}" ${current?'aria-current="date"':''}>
          <header><span class="ci-dow">${D.esc(dow)}${featured?mark(tr('grand')):''}</span>${tag}</header>
          ${featured?shine(day):PRIZE.image(day.type,{...day,decorative:true})}
          <div class="ci-prize">${pieces.join(' ')}</div>
          ${claim?`<button type="button" id="${D.esc(prefix)}-claim" class="day-claim" data-claim-week="${D.esc(wl.weekStart)}" data-claim-day="${day.dayNo}" data-claim-type="${D.esc(day.type)}" data-claim-revision="${wl.revision}" data-claim-digest="${D.esc(window.PV_PROMOS.rewardDigest(wl, day))}" aria-label="${D.esc((featured?tr('grand')+' · ':'')+claimLabel)}"><span class="ci-face" data-wait-face style="white-space:nowrap;min-width:68px"><span>${D.esc(tr('claim'))}</span></span></button>`:''}
        </li>`;
      }).join('')}</ol>${details(wl,lang,pr,previewing)}`;
  }
  function receipt(state,result) {
    if(!result.ok||!result.day) {
      return translateWeeklyMessage(result.msg, locale(state));
    }
    const lang=locale(state),[amount,sub]=prize(result.day,lang);
    const what=result.day.type==='TOPUP_BONUS'?label(lang,'voucher'):
      (result.day.type==='SHIPPING_VOUCHER'?label(lang,'shippingVoucher'):sub);
    if(result.day.type==='SHIPPING_VOUCHER' && result.day.maxDiscountRM===0)return label(lang,'success')+' '+label(lang,'baseShipping');
    return [label(lang,'success'),amount,what].join(' ');
  }
  return {calendar,receipt,mark,preview,weeklyTitle};
})();

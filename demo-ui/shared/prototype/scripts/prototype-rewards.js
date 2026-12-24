// V10.9.1 PURE EARN-REWARDS HUB (Reqs #13-#14: Strictly Earn Activities — Weekly Check-In · Global Top-Up Bonus & Featured Pack · First-Deposit, Invite & Redeem Code · Zero Owned Vouchers Here)
window.PV_REWARDS = (function () {
  'use strict';
  const D = window.PV_DATA, I = window.PV_I18N, kit = window.PV_PRIZE, M = window.PV_MODALS;

  (function initV1Campaigns() {
    if (!D.CAMPAIGN_MODULES || D.CAMPAIGN_MODULES.some(function (m) { return m.id === 'CMP-DAILY-QUESTS'; })) {
      D.CAMPAIGN_MODULES = [
        {
          id: 'CMP-GLOBAL-TOPUP', zone: 'limited', zoneZh: '全站加码',
          get plugged() { return Boolean(window.PV_PROMOS.currentPeriod()?.active); },
          set plugged(value) {
            const pr = window.PV_PROMOS, period = pr.editableCurrentPeriod();
            if (period && !pr.periodOverlaps({...period, active:value}, period)) {
              if (!value && period.active) pr.lastCmsPeriodId = period.id;
              period.active = value;
            }
          },
          posterTheme: 'poster-cobalt',
          hook: 'ON_TOPUP_SETTLE', rewardType: 'TOPUP_BONUS', escrowRM: 40800, escrowCapRM: 60000,
          title: 'Limited-Time Top-Up Event', zhTitle: '限时全站充值 +5%',
          headline: 'Check the available offer',
          desc: 'Check the available offer',
          action: 'deposit', cta: 'Go Deposit'
        },
        {
          id: 'CMP-WEEKLY-LOGIN', zone: 'checkin', zoneZh: '每周签到',
          get plugged() { return window.PV_PROMOS.WEEKLY_LOGIN.enabled; },
          set plugged(value) { const pr = window.PV_PROMOS; pr.saveWeekMeta(pr.getCurrentWeekStart(), {enabled: value}); },
          hook: 'ON_WEEKLY_TOPUP', escrowRM: 32520, escrowCapRM: 45000,
          title: 'Weekly Check-In', zhTitle: '每周充值签到',
          headline: 'Check the available offer',
          desc: 'Earn playable credits, +5% top-up vouchers & the configured shipping voucher.'
        },
        {
          id: 'CMP-FIRST-TOPUP', zone: 'starter', zoneZh: '新人与邀友', plugged: true,
          hook: 'FIRST_PAID_TOPUP', escrowRM: 51000, escrowCapRM: 75000,
          title: 'First Deposit Perk', zhTitle: '首充免邮礼遇',
          headline: 'Check the available offer',
          desc: 'Check the available offer'
        },
        {
          id: 'CMP-C2C-REFERRAL', zone: 'starter', zoneZh: '新人与邀友',
          get plugged() { return D.REFERRAL_CONFIG.enabled; },
          set plugged(value) { D.REFERRAL_CONFIG.enabled = value; },
          hook: 'ON_FRIEND_TOPUP', escrowRM: 45880, escrowCapRM: 50000,
          title: 'Invite Friends', zhTitle: '好友邀新返佣',
          headline: '3% Inviter Commission / +5% Friend Bonus',
          desc: 'Check the available offer'
        }
      ];
    }
  })();

  // Remember each kind of available reward independently. A new day or settlement can notify again.
  function syncNotice(state,shown) {
    if (!state.isAuthenticated) {
      document.querySelectorAll('[data-rewards-notice]').forEach(dot => {
        dot.classList.add('hidden'); dot.closest('button').setAttribute('aria-label', I.t(state.lang,'navRewards'));
      });
      return;
    }
    const pr = window.PV_PROMOS, growth = window.PV_GROWTH;
    const account = window.PV_PROMO_WALLETS.owner();
    const key = 'pv_rewards_seen_' + state.site + '_' + account;
    const day = pr.isTodayClaimable() ? pr.getClockDate() : '';
    const commissions = (D.REFERRAL_CONFIG.enabled&&LP_RULES.canInvite() ? growth.claimableCommissions(state) : []).map(({row, settledRM}) => row.id + '/' + settledRM);
    let seen = (state.seenRewards || {})[key];
    if (!seen) {
      try { seen = JSON.parse(sessionStorage.getItem(key)); } catch (_) {}
    }
    if (!seen) seen = {};
    if (state.view === 'rewards'&&shown) {
      if(shown.checkin)seen.day=day;
      if(shown.invite)seen.commissions=commissions;
      if (!state.seenRewards) state.seenRewards = {};
      state.seenRewards[key] = seen;
      try { sessionStorage.setItem(key, JSON.stringify(seen)); } catch (_) {}
    }
    const unread = (day && seen.day !== day) || commissions.some(function (id) {
      return !(seen.commissions || []).includes(id);
    });
    const readyLabel = I.pick(state.lang, { en: 'Reward available', th: 'มีรางวัลให้รับ', 'zh-Hans': '有奖励可领', 'zh-Hant': '有獎勵可領' });
    document.querySelectorAll('[data-rewards-notice]').forEach(function (dot) {
      dot.classList.toggle('hidden', !unread);
      const btn = dot.closest('button');
      btn.setAttribute('aria-label', I.t(state.lang, 'navRewards') + (unread ? ', ' + readyLabel : ''));
    });
  }

  function dayStatus(day, todayNo, unlocked, ready) {
    if (day.claimed) return 'Claimed';
    if (day.dayNo < todayNo) return 'Missed';
    if (!unlocked) return 'Locked';
    if (day.dayNo === todayNo) return ready ? 'Ready' : 'Unavailable';
    return 'Upcoming';
  }

  function claimExpectation(button) {
    const {claimWeek, claimDay, claimType, claimRevision, claimDigest} = button.dataset;
    return {weekStart: claimWeek, dayNo: Number(claimDay), rewardType: claimType, revision:claimRevision, rewardDigest:claimDigest};
  }

  function openWeeklyCheckinModal(state, refresh) {
    if (!state.isAuthenticated) return window.PV_AUTH_SHIP.openAuthBindModal(state, refresh, {mode:'login', onSuccess:() => openWeeklyCheckinModal(state, refresh)});
    const pr = window.PV_PROMOS, WEEKLY_LOGIN = pr.WEEKLY_LOGIN;
    pr.syncWeekWindow();
    if (!M || !pr.weeklyOpen()) return;
    M.open(window.PV_CHECKIN.weeklyTitle(state.lang), weeklyCalendar(state, 'wl-modal'), true);
    const bt = document.getElementById('wl-modal-topup'), bc = document.getElementById('wl-modal-claim');
    if (bt) bt.addEventListener('click', function () { M.close(); M.openDepositModal(state, refresh, WEEKLY_LOGIN.minTopupRM - WEEKLY_LOGIN.userWeeklyNetTopupRM); });
    if (bc) bc.addEventListener('click', function () { const r = pr.claimWeeklyToday(state, claimExpectation(bc)); window.PV_PRIZE.claimToast(state, window.PV_CHECKIN.receipt(state,r), r.day); if (r.ok) window.PV_GLASS_MOTION.claim(state,r.day); M.close(); if (refresh) refresh(); });
  }
  function weeklyCalendar(state,prefix) {
    window.PV_PROMOS.syncWeekWindow();
    return window.PV_CHECKIN.calendar(state,prefix);
  }

  function deadline(period, lang) {
    if (!period.endsAt) return '';
    const hours = window.PV_PROMOS.hoursLeft(period);
    const d = Math.floor(hours / 24), h = hours % 24;
    return kit.chip(I.pick(lang, {en: `${d}d ${h}h left`, th: `เหลือ ${d} วัน ${h} ชม.`,
      'zh-Hans': `剩 ${d}天${h}小时`, 'zh-Hant': `剩 ${d}天${h}小時`}));
  }


  function renderRewards(state, refresh) {
    const mount = document.getElementById('view-rewards-mount');
    const s = D.SITES[state.site], rc = D.REFERRAL_CONFIG, PR = window.PV_PROMOS;
    const wlOn = PR.weeklyOpen();
    const th=state.lang==='th';
    const channels=LP_RULES.topupReady(state);
    const timeRange=I.pick(state.lang,{en:'Mon–Sun · Bangkok',th:'จ.–อา. · เวลาไทย','zh-Hans':'周一至周日（曼谷时间）','zh-Hant':'週一至週日（曼谷時間）'});
    const wl = PR ? PR.WEEKLY_LOGIN : null;
    const gp = channels && PR.getActiveGlobalPeriod(!state.isAuthenticated);
    const activeMods = D.CAMPAIGN_MODULES.filter(function (m) {
      if (!PR.campaignOpen(m)) return false;
      if (m.id === 'CMP-GLOBAL-TOPUP' && (!gp || window.PV_I18N_CONTENT.getCampaignCopy(m,state.lang).unavailable))return false;
      return true;
    });
    const PP = window.PV_PACK_PROMO, featured = PP.featuredPacks(state.lang);
    const limitedMods = activeMods.filter(m => m.zone === 'limited');
    const posterCount = limitedMods.length + featured.length;
    const route=window.PV_SHIPPING_REFUNDS.postalQuote(window.PV_GROWTH?.getDefaultAddress?.(),state.lang);
    const boxRM=route.ok&&LP_CAPACITY.rates(route.satang)?route.satang/100:null;
    const firstMod = activeMods.find(function (m) { return m.id === 'CMP-FIRST-TOPUP'; });
    const refMod = activeMods.find(function (m) { return m.id === 'CMP-C2C-REFERRAL'; });
    const minimum=window.PV_CASHIER_DETAIL.minimum(state.lang,s.firstTopup,state.site);
    const firstOn=LP_RULES.firstReady()&&!!minimum && Number.isFinite(boxRM) && boxRM>=0 && (!state.isAuthenticated || !state.firstDepositCompleted) && firstMod && firstMod.plugged && state.firstTopupPromoOn !== false;
    const referralRM = state.isAuthenticated ? window.PV_GROWTH.getClaimableCommissionRM(state) : 0;
    const inviteActive = refMod && refMod.plugged && LP_RULES.canInvite() && channels;
    const inviteTerms=inviteActive && window.PV_CASHIER_DETAIL.referralTerms(state);
    const refOn=!!inviteTerms;
    const redeemOn = PR.hasRedeemableCode(state);

    const zones={all:true,checkin:wlOn,limited:posterCount>0,starter:!!(firstOn||refOn||redeemOn)};
    if(zones[state.rewZoneFilter]!==true)state.rewZoneFilter='all';
    const zFilter=state.rewZoneFilter;
    const showCheckin = (zFilter === 'all' || zFilter === 'checkin') && wlOn;
    const showLimited = (zFilter === 'all' || zFilter === 'limited') && posterCount > 0;
    const showStarter = (zFilter === 'all' || zFilter === 'starter') && (firstOn || refOn || redeemOn);
    const copy=(en,th,hans,hant)=>I.pick(state.lang,{en,th,'zh-Hans':hans,'zh-Hant':hant});
    const limitedLabel=limitedMods.length?copy('Top-Up','เติมเงิน','充值','儲值'):copy('Packs','ซอง','卡包','卡包');
    const limitedHeading=!limitedMods.length?copy('Featured Packs','ซองแนะนำ','精选卡包','精選卡包'):
      !featured.length?copy('Top-Up Bonus','โบนัสเติมเงิน','充值加赠','儲值加贈'):
      copy('Top-Up Bonus & Featured Packs','โบนัสเติมเงินและซองแนะนำ','充值加赠与旗舰卡包','儲值加贈與旗艦卡包');
    const firstTerms=copy(
      `First deposit of ${minimum} earns a voucher for one 15-slot card box (up to ฿${boxRM} off base shipping).`,
      `เติมเงินครั้งแรก ${minimum} รับคูปองลดค่าส่งพื้นฐานสำหรับกล่องการ์ด 15 ช่อง 1 กล่อง สูงสุด ฿${boxRM}`,
      `首充 ${minimum}，获 1 张 15 格卡箱运费券，最高抵 ฿${boxRM} 基础运费。`,
      `首儲 ${minimum}，獲 1 張 15 格卡箱運費券，最高抵 ฿${boxRM} 基礎運費。`);

    mount.innerHTML = `<div class="rew-hub-shell">
      <div class="rew-hub-top">
        <h1>${D.esc(I.t(state.lang, 'rewTitle'))}</h1>
        <div class="rew-zone-filters" role="group" aria-label="Rewards zones">
          ${[['all', 'All'], ['checkin', th?'เช็กอิน':'Check-In'], ['limited', limitedLabel], ['starter', 'Starter & Invite']].filter(([zone])=>zones[zone]).map(function (tab) {
            return `<button type="button" class="rew-filter-btn ${zFilter === tab[0] ? 'active' : ''}" aria-pressed="${zFilter === tab[0]}" data-rew-zone="${tab[0]}">${D.esc(tab[1])}</button>`;
          }).join('')}
        </div>
      </div>

      ${showCheckin ? `<section class="rew-zone-block">
        <div class="rew-zone-head">
          <div class="rew-zone-title">${D.ICONS.coins}<h2>${D.esc(window.PV_CHECKIN.weeklyTitle(state.lang))}</h2></div><span class="rew-time">${D.esc(timeRange)}</span>
        </div>
        <div class="panel weekly-panel">${weeklyCalendar(state, 'rew-wl')}</div>
      </section>` : ''}

      ${showLimited ? `<section class="rew-zone-block">
        <div class="rew-zone-head"><div class="rew-zone-title">${D.ICONS.rewards}<h2>${D.esc(limitedHeading)}</h2></div></div>
        <div class="rew-posters-grid ${posterCount === 1 ? 'is-single' : ''}">
          ${limitedMods.map(function (m) {
            const isGp = m.id === 'CMP-GLOBAL-TOPUP' && gp;
            const copy = window.PV_I18N_CONTENT.getCampaignCopy(m, state.lang);
            return `<article class="rew-event-poster">
              <header class="reward-head"><span class="rew-poster-meta">${D.esc(copy.title)}</span>${deadline(isGp ? gp : m, state.lang)}</header>
              <div class="rew-poster-copy">
                <h3>${D.esc(copy.headline)}</h3>
                <p class="rew-poster-desc">${D.esc(copy.desc)}</p>
                <button type="button" class="btn-ghost" data-plug-go="${D.esc(m.id)}">${th?'เติมเงิน':D.esc(m.cta)} →</button>
              </div>
              <div class="rew-poster-art">${kit.image(m.rewardType, {large:true})}</div>
            </article>`;
          }).join('')}
          ${featured.map(({pack, promo}) => `<article class="rew-event-poster">
            <header class="reward-head"><span class="rew-poster-meta">${D.esc(PP.label('featured', state.lang))}</span>${kit.chip(promo.timeLeftText)}</header>
            <div class="rew-poster-copy"><h3>${D.esc(promo.headline || pack.title)}</h3>
              <p class="rew-poster-desc">${D.esc((th && promo.desc==='Japanese Manga slabs · Sell Back at 93% of FMV'?'การ์ดมังงะญี่ปุ่นแบบเกรด · ขายคืนได้ 93% ของ FMV':promo.desc) || D.fmtPackPrice(promo.effectivePriceRM, state.site))}</p>
              <button type="button" class="btn-ghost" data-featured-pack="${D.esc(pack.id)}">${PP.label('open', state.lang)} →</button>
            </div><div class="rew-poster-art" data-art="pack-cover">${kit.coverImage({packId:pack.id, large:true, decorative:true}) || kit.image('REWARD', {large:true, decorative:true})}</div>
          </article>`).join('')}
        </div>
      </section>` : ''}

      ${showStarter ? `<section class="rew-zone-block">
        <div class="rew-zone-head"><div class="rew-zone-title">${D.ICONS.shield}<h2>${th?'สิทธิ์สมาชิกใหม่และการชวนเพื่อน':'Starter Perks &amp; Invite'}</h2></div></div>
        <div class="rew-growth-split">
          ${firstOn ? `<div class="rew-growth-card rew-first-card">
            <header class="reward-head"><h3>${th?'สิทธิ์เติมเงินครั้งแรก':'First Deposit Perk'}</h3>${kit.chip(th?'มีสิทธิ์':'Eligible')}</header>
            <div class="reward-copy">
              <p class="panel-desc">${D.esc(firstTerms)}</p>
              <button type="button" class="btn-ghost" id="rew-vouch-cta">${th?'เติมเงิน':'Go Deposit'} →</button>
            </div>
            <div class="rew-poster-art">${kit.image('FIRST_DEPOSIT_HERO', {large: true, hero: true})}</div>
          </div>` : ''}
          ${refOn ? `<div class="rew-growth-card rew-invite-card">
            <header class="reward-head"><h3>${th?'ชวนเพื่อน':'Invite Friends'}</h3>${kit.chip(referralRM ? D.fmtMoney(referralRM, state.site) : '+' + rc.inviteeBonusPct + '%', referralRM ? 'positive' : '')}</header>
            <div class="reward-copy">
              <p class="panel-desc">${D.esc(inviteTerms)}</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                ${state.isAuthenticated ? `<span class="pill mono">${D.esc(rc.myOwnCode)}</span>` : ''}
                <button type="button" class="btn-ghost" id="rew-ref-jump">${th?(referralRM?'รับรางวัล →':'ศูนย์ชวนเพื่อน →'):(referralRM?'Claim Rewards →':'Invite Center →')}</button>
              </div>
            </div>
            <div class="rew-poster-art">${kit.image('INVITE_HERO', {large: true, hero: true})}</div>
          </div>` : ''}
        </div>
        ${redeemOn ? `<div class="panel rew-redeem">
          <div style="display:flex;align-items:center;gap:12px;min-width:0">
            ${kit.image('REDEEM_CODE', {decorative: true})}
            <div>
              <strong style="font-size:0.95rem">${copy('Redeem Code','แลกรหัส','兑换码','兌換碼')}</strong>
              <div style="font-size:0.79rem;color:var(--ink-muted)">${copy('Enter a redeem code for bonus credits.','กรอกรหัสเพื่อรับเครดิตโบนัส','输入兑换码领取赠金。','輸入兌換碼領取贈金。')}</div>
            </div>
          </div>
          <button type="button" class="btn-ghost" id="rew-redeem-cta">${copy('Redeem Code','แลกรหัส','兑换','兌換')} →</button>
        </div>` : ''}
      </section>` : ''}
      ${!showCheckin && !showLimited && !showStarter ? `<p class="panel-desc">${D.esc(I.t(state.lang, 'emptyOffers'))}</p>` : ''}
    </div>`;

    syncNotice(state,{checkin:showCheckin,invite:showStarter&&refOn});
    mount.querySelectorAll('[data-rew-zone]').forEach(function (b) { b.addEventListener('click', function () { state.rewZoneFilter = b.getAttribute('data-rew-zone'); renderRewards(state, refresh); }); });
    const wlTop = document.getElementById('rew-wl-topup'), wlClm = document.getElementById('rew-wl-claim');
    if (wlTop) wlTop.addEventListener('click',()=>{
      if(!window.PV_PROMOS.hasWeeklyReward()||!LP_RULES.topupReady(state))return refresh();
      if(!state.isAuthenticated)return window.PV_AUTH_SHIP.openAuthBindModal(state,refresh,{mode:'login'});
      M.openDepositModal(state,refresh,Math.max(0,wl.minTopupRM-wl.userWeeklyNetTopupRM));
    });
    function bindAccountAction(button, action) {
      if (!button) return;
      button.onclick = () => {
        if (state.isAuthenticated) return action();
        window.PV_AUTH_SHIP.openAuthBindModal(state, refresh, {
          mode:'login', onSuccess:() => { refresh(); const next=button.id?document.getElementById(button.id):mount.querySelector('[data-plug-go]'); next?.click(); }
        });
      };
    }
    bindAccountAction(wlClm, () => {
      const result = PR.claimWeeklyToday(state, claimExpectation(wlClm));
      kit.claimToast(state, window.PV_CHECKIN.receipt(state,result), result.day); if (result.ok) window.PV_GLASS_MOTION.claim(state,result.day); refresh();
    });
    mount.querySelectorAll('[data-plug-go]').forEach(function (b) {
      bindAccountAction(b, () => {
        const mod = D.CAMPAIGN_MODULES.find(function (x) { return x.id === b.getAttribute('data-plug-go'); });
        if (!mod || !PR.campaignOpen(mod) || !LP_RULES.topupReady(state) || !PR.getActiveGlobalPeriod(!state.isAuthenticated))return refresh();
        if (mod.action === 'deposit') M.openDepositModal(state, refresh);
      });
    });
    mount.querySelectorAll('[data-featured-pack]').forEach(btn => btn.onclick = () => {
      const pack = D.PACKS.find(p => p.id === btn.dataset.featuredPack);
      if (PP.getActivePackPromo(pack)?.syncRewards) window.PV_PACKS.openPackStage(pack.id, state, refresh);
      else renderRewards(state, refresh);
    });
    const vcBtn = document.getElementById('rew-vouch-cta'), rdBtn = document.getElementById('rew-redeem-cta'), refBtn = document.getElementById('rew-ref-jump');
    bindAccountAction(vcBtn, () => {
      if(!LP_RULES.firstReady()||!firstMod?.plugged||state.firstDepositCompleted)return refresh();
      M.openDepositModal(state,refresh,s.firstTopup);
    });
    bindAccountAction(rdBtn, () => { if(!PR.hasRedeemableCode(state))return refresh();state.depositDirectChannel='redeem'; M.openDepositModal(state, refresh); });
    bindAccountAction(refBtn, () => { state.view = 'account'; state.acctTab = 'affiliate'; refresh(); });
    if (window.PV_I18N_CONTENT) window.PV_I18N_CONTENT.localizePlayerDom(mount, state.lang);
  }

  return {openWeeklyCheckinModal, claimExpectation, renderRewards, syncNotice, weeklyCalendar, dayStatus };
})();

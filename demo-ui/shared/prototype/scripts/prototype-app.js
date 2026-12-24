// V10.8.1 APP SHELL BOOTSTRAP (Unified Right Account Drawer · Custom Frosted Dropdowns · Beezie Email OTP · First-Deposit Badge · Live Pulls)
(function () {
  const D = window.PV_DATA, I = window.PV_I18N, M = window.PV_MODALS, P = window.PV_PACKS, H = window.PV_HOME;
  const VR = window.PV_VAULT_REWARDS, A = window.PV_ACCOUNT, AD = window.PV_ADMIN, G = window.PV_GROWTH, AS = window.PV_AUTH_SHIP;
  const params = new URLSearchParams(window.location.search), resolvedSite = 'th';
  const locRes = I.resolveInitialLocale(resolvedSite, params.get('lang'));
  const rawView = (params.get('view') || (params.get('acctTab') ? 'account' : 'home')).toLowerCase(), mappedView = rawView === 'packs' ? 'home' : rawView;
  const validViews = ['home', 'stage', 'vault', 'rewards', 'account'];
  const rawScope = (params.get('scope') || 'TH').toUpperCase(), safeScope = rawScope==='ALL'?'TH':rawScope;
  const reqTheme = (params.get('theme') || '').toLowerCase();
  let savedTheme = 'auto';
  try { savedTheme = window.localStorage.getItem('pv_theme_mode') || 'auto'; } catch (_) {}
  const initTheme = ['auto', 'dark', 'light'].indexOf(reqTheme) >= 0 ? reqTheme : (['auto', 'dark', 'light'].indexOf(savedTheme) >= 0 ? savedTheme : 'auto');
  const rawVTab = (params.get('vaultTab') || 'cards').toLowerCase(), initVTab = rawVTab === 'physical' ? 'cards' : (rawVTab === 'orders' ? 'shipments' : rawVTab);
  let savedFirstDep = false;
  try { savedFirstDep = window.localStorage.getItem('pv_first_deposit_done_th') === '1'; } catch (_) {}
  const initFirstDep = params.get('firstDeposited') === '1' ? true : (params.get('firstDeposited') === '0' ? false : savedFirstDep);
  const lockedSurface = (document.documentElement.dataset.demoSurface || '').toLowerCase();
  const initialSurface = (lockedSurface === 'player' || lockedSurface === 'admin')
    ? lockedSurface
    : (params.get('surface') === 'admin' || rawView === 'admin' ? 'admin' : 'player');
  const state = {
    surface: initialSurface, site: resolvedSite, lang: locRes.code, langSource: locRes.source,
    themeMode: initTheme, view: validViews.indexOf(mappedView) >= 0 ? mappedView : 'home',
    userHandle: 'collector_kl_88', userEmail: window.PV_ACCOUNT_SESSION.initialEmail(), avatarDataUrl: '', avatarPresetId: '', isAuthenticated: window.PV_ACCOUNT_SESSION.initialAuth(params),
    bannerIdx: 0, bannerPaused: false, openFaqs: {}, firstDepositCompleted: initFirstDep,
    catFilter: 'all', sortBy: 'popular', campaignPlugged: params.get('event') !== '0', firstTopupPromoOn: true, activePackId: params.get('pack') || 'crown-chase',
    drawQty: Math.min(5, Math.max(1, Number.isFinite(parseInt(params.get('qty') || '1', 10)) ? parseInt(params.get('qty') || '1', 10) : 1)),
    spoilerHold: false, hasResult: false, lastRunDemo: false,
    activePull: D.POOL_ITEMS[6], multiPulls: [D.POOL_ITEMS[6], D.POOL_ITEMS[8], D.POOL_ITEMS[9], D.POOL_ITEMS[2], D.POOL_ITEMS[5]], unrevealedQueue: [],
    nonce: 42, clientSeed: 'collector-kl-20261207',
    hmacOutput: 'Verified PASS · UNB-42091 · Ticket #1,842,000 / 100,000,000 -> PSA 10 Charizard ex SAR #349',
    vaultTab: ['cards', 'locked', 'shipments'].indexOf(initVTab) >= 0 ? initVTab : 'cards', vaultCheckoutMode: params.get('vaultMode') === 'ship' ? 'ship' : 'sell',
    useShipVoucher: true, day4Claimed: false, acctTab: params.get('acctTab') || 'profile', fairTab: params.get('fairTab') === 'seeds' ? 'seeds' : 'check', checkRollId: params.get('unboxingId') || undefined, activitySub: params.get('sub') === 'payouts' ? 'cashouts' : (['buybacks', 'cashouts', 'deposits', 'shipments', 'history'].indexOf(params.get('sub')) >= 0 ? params.get('sub') : 'buybacks'), refSubTab: 'friends',
    depositRail: (params.get('rail') || '').toUpperCase() === 'USDT' ? 'USDT' : 'FIAT', toast: '', soundOn: true,
    adminView: params.get('adminView') || 'metrics-overview', adminScope: safeScope, lukaCollapsed: false,
    lukaGroups: { g1: true, g2: true, g3: true, g4: true, g5: true }, killMaint: false, killNewDraws: false, killDdos: false, killSellback: false, accountFrozen: false, secondSigned: false, cosignMsg: ''
  };

  D.VAULT_ITEMS.forEach(it => window.PV_VAULT_UI.remember(it, state));
  const cancelPayoutOrder = D.cancelPayoutOrder;
  D.cancelPayoutOrder = function (orderId) {
    const order = D.ORDERS.find(o => o.id === orderId);
    return state.isAuthenticated && !!order && window.PV_ACCOUNT_ACTIVITY.ownsCashout(order, state) && cancelPayoutOrder(orderId);
  };

  let voucherReady;
  if (G) {
    const fdP = params.get('firstDeposited');
    voucherReady = G.syncAccountSession(state, { forceFirstDep: fdP === '1' ? true : (fdP === '0' ? false : undefined) }).voucherReady;
    G.loadSavedAvatar(state);
    const urlRef = (params.get('ref') || '').trim();
    if (urlRef) state.pendingUrlRef = urlRef.toUpperCase();
  }
  if (params.get('full') === '1') document.body.classList.add('full-capture');

  function refreshName() {
    if (state.surface !== 'player' || !window.PV_ACCOUNT_SESSION.refreshHandle(state)) return;
    G.syncAllAvatars(state);
    // Keep an in-progress draft and its original revision for the conflict check.
    if (document.getElementById('acct-name-edit') && !document.getElementById('acct-name-input')) A.render(state, renderApp);
  }
  window.addEventListener('storage', e => { if (e.key === 'pv_acct_registry_th') refreshName(); });
  window.addEventListener('focus', refreshName);

  function applyTheme() {
    let eff = state.themeMode;
    if (eff === 'auto') eff = (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
    if(document.documentElement.dataset.theme!==eff)document.documentElement.setAttribute('data-theme',eff);
    document.querySelectorAll('[data-theme-set]').forEach(function (btn) {
      const on = btn.getAttribute('data-theme-set') === state.themeMode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function setAccountDrawer(open, restoreFocus) {
    const drw = document.getElementById('account-drawer');
    const scrim = document.getElementById('account-drawer-scrim');
    const btn = document.getElementById('avatar-menu-btn');
    if (!drw || !scrim || !btn) return;
    const wasOpen = drw.classList.contains('open');
    const isOpen = state.isAuthenticated && !!open;
    if (isOpen && window.PV_PLAYER_NOTIFICATIONS) {
      window.PV_PLAYER_NOTIFICATIONS.setDrawerOpen(false, state, renderApp);
    }
    if (window.PV_SELECT) window.PV_SELECT.close();
    drw.classList.toggle('open', isOpen);
    scrim.classList.toggle('open', isOpen);
    drw.inert = !isOpen;
    drw.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    scrim.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    document.body.classList.toggle('drawer-open', isOpen);
    if (isOpen) {
      const closeBtn = document.getElementById('drawer-close-btn');
      if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (_) {} }
    } else if (wasOpen && restoreFocus) {
      try { btn.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function renderHeaderAndChrome() {
    applyTheme();
    const s = D.SITES[state.site];
    const BK = window.PV_BANKS;
    D.syncSingleTotalBalance(state.site);
    window.PV_STATE_LANG = state.lang;
    document.documentElement.lang = state.lang;
    const locOpts = I.getSiteLocales(state.site).map(function (loc) {
      return `<option value="${loc.code}">${loc.short}</option>`;
    }).join('');
    ['lang-switcher', 'drawer-lang-switcher'].forEach(function (id) {
      const sel = document.getElementById(id);
      if (sel) {
        if (sel._pvOptsKey !== locOpts) { sel.innerHTML = locOpts; sel._pvOptsKey = locOpts; }
        sel.value = state.lang;
        if (window.PV_SELECT) window.PV_SELECT.enhanceSelect(sel);
      }
    });

    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = I.t(state.lang, el.getAttribute('data-i18n'));
    });
    if (state.lang === 'ms') document.getElementById('guest-mobile-signin-btn').textContent = 'Masuk';

    const balStr = state.spoilerHold ? s.symbol + ' •••• (Revealing)' : D.fmtMoney(s.balance, state.site).replace(/^RM /,'฿');
    const hb = document.getElementById('header-balance'), db = document.getElementById('drawer-balance-val');
    if (hb && !(window.PV_BAL_ANIM && window.PV_BAL_ANIM.isAnimating())) hb.textContent = balStr;
    if (db && !(window.PV_BAL_ANIM && window.PV_BAL_ANIM.isAnimating())) db.textContent = D.fmtMoney(s.balance, state.site).replace(/^RM /,'฿');
    if (window.PV_BAL_ANIM) window.PV_BAL_ANIM.sync(s.balance, state);

    const refBadge = document.getElementById('drw-ref-badge');
    if (refBadge && D.REFERRAL_CONFIG) { const rOn = D.REFERRAL_CONFIG.enabled !== false; refBadge.classList.toggle('hidden', !rOn); if (rOn) refBadge.textContent = `+${D.REFERRAL_CONFIG.inviteeBonusPct}%`; }
    const tip = document.getElementById('header-locked-tip');
    if (tip) {
      if ((s.freeLockedBalance || 0) > 0) {
        const lkStr = D.fmtMoney(s.freeLockedBalance, state.site), mt = D.esc(I.qualifyingDeposit(state.lang,s));
        tip.classList.remove('hidden'); tip.setAttribute('data-no-i18n', '1');
        tip.innerHTML = s.firstTopup==null ? I.pick(state.lang,{
          en:`Locked bonus <strong>${lkStr}</strong>. Unlock terms pending.`,th:`โบนัสที่ล็อก <strong>${lkStr}</strong> รอยืนยันเงื่อนไขการปลดล็อก`,
          'zh-Hans':`含 <strong>${lkStr}</strong> 待解锁赠金，解锁条件待确认。`,'zh-Hant':`含 <strong>${lkStr}</strong> 待解鎖贈金，解鎖條件待確認。`})
        : I.pick(state.lang, { en: `<strong>${lkStr}</strong> bonus locked. First deposit of ${mt} to unlock.`, ms: `Bonus <strong>${lkStr}</strong> terkunci. Deposit pertama ${mt} untuk membuka kunci.`, 'zh-Hans': `含 <strong>${lkStr}</strong> 待解锁赠金，首充满 ${mt} 即解锁。`, 'zh-Hant': `含 <strong>${lkStr}</strong> 待解鎖贈金，首儲滿 ${mt} 即解鎖。` });
      } else { tip.classList.add('hidden'); tip.innerHTML = ''; }
    }

    document.querySelectorAll('[data-vault-count]').forEach(function (badge) {
      badge.classList.toggle('hidden', !state.isAuthenticated);
      badge.textContent = !state.isAuthenticated ? '' : String(window.PV_PROMO_WALLETS.myVaultItems(D.VAULT_ITEMS).length);
    });
    const fs = document.getElementById('footer-ddos');
    if (fs) fs.hidden = !state.killDdos;

    const waLink = document.getElementById('footer-wa-link'), waTxt = document.getElementById('footer-wa-text'), drwWa = document.getElementById('drawer-wa-link');
    const contact=H.buildWhatsAppUrl();
    for(const a of [waLink,drwWa].filter(Boolean)){
      a.hidden=!contact;a.style.display=contact?'':'none';
      if(contact)a.href=contact;else a.removeAttribute('href');
    }
    const waCustom=D.CMS_CONFIG.waLabel||'WhatsApp';
    if (waTxt) waTxt.textContent = waCustom; const drwWaTxt = document.getElementById('drawer-wa-text'); if (drwWaTxt) drwWaTxt.textContent = waCustom;

    document.querySelectorAll('[data-sound-toggle]').forEach(function (sb) {
      sb.classList.toggle('active-toggle', !state.soundOn);
      sb.setAttribute('aria-pressed', state.soundOn ? 'true' : 'false');
      sb.innerHTML = `<span data-icon="sound">${state.soundOn ? D.ICONS.sound : (D.ICONS.mute || D.ICONS.sound)}</span>`;
    });

    const isHomeView = state.surface === 'player' && state.view === 'home';
    document.body.classList.toggle('view-stage', state.surface === 'player' && state.view === 'stage');
    document.body.classList.toggle('view-home', isHomeView);
    window.PV_REWARDS.syncNotice(state);
    const showFirstPromo = LP_RULES.firstReady() && state.firstTopupPromoOn !== false && D.CMS_CONFIG.welcomeEnabled !== false && !state.firstDepositCompleted;
    const auth = state.isAuthenticated;
    document.body.classList.toggle('is-guest', !auth);
    document.getElementById('header-guest-actions').classList.toggle('hidden', auth);
    ['header-wallet-group', 'header-avatar-wrap'].forEach(id => document.getElementById(id).classList.toggle('hidden', !auth));
    if (window.PV_PLAYER_NOTIFICATIONS) window.PV_PLAYER_NOTIFICATIONS.syncHeader(state, renderApp);
    if (!auth) setAccountDrawer(false);
    document.getElementById('header-deposit-btn').classList.toggle('is-first-perk', auth && showFirstPromo);
    document.getElementById('deposit-perk-ico').classList.toggle('hidden', !auth || !showFirstPromo);
    if (auth && showFirstPromo) document.getElementById('deposit-label').innerHTML =
      `<span class="dep-lbl-desk">${I.t(state.lang,'firstPerk')}</span><span class="dep-lbl-mob">${I.t(state.lang,'firstPerkCompact')}</span>`;

    window.PV_FEEDBACK.render(state);

    document.querySelectorAll('[data-nav]').forEach(function (btn) {
      const target = btn.getAttribute('data-nav');
      const isAct = (target === state.view) || (target === 'home' && state.view === 'stage');
      if (!btn.classList.contains('brand-link')) {
        btn.classList.toggle('active', isAct);
        btn.setAttribute('aria-current', isAct ? 'page' : 'false');
      }
    });
    document.querySelectorAll('#account-drawer [data-acct-jump]').forEach(function (btn) {
      const jt = btn.getAttribute('data-acct-jump');
      const on = state.view === 'account' && (jt === state.acctTab || (jt === 'activity' && ['activity', 'orders', 'sales', 'deposits', 'claims', 'history'].indexOf(state.acctTab) >= 0));
      btn.classList.toggle('active', on);
    });
    if (G) G.syncAllAvatars(state);
  }

  window.addEventListener('promo-clock-change', () => renderApp());
  function renderApp(headerOnly) {
    state._appRefresh = renderApp;
    if (lockedSurface === 'player' || lockedSurface === 'admin') state.surface = lockedSurface;
    if (state.surface === 'admin' || state.view !== 'home') {
      if (H && H.stopBannerTimer) H.stopBannerTimer();
      if (window.PV_LIVE_RAIL && window.PV_LIVE_RAIL.stopLiveFeedTicker) window.PV_LIVE_RAIL.stopLiveFeedTicker();
      if (state._homeRailRO) { state._homeRailRO.disconnect(); state._homeRailRO = null; }
    }
    if (!state.isAuthenticated && state.view === 'account'){
      if(['profile','activity','orders','sales','deposits','claims','history','addresses','payouts','vouchers'].includes(state.acctTab))state.returnTab=state.acctTab;
      state.view='home';
    }
    if (state.view === 'packs') state.view = 'home';

    document.body.classList.toggle('surface-admin', state.surface === 'admin');
    const playerAppEl = document.getElementById('player-app');
    const adminAppEl = document.getElementById('admin-app');
    if (playerAppEl) playerAppEl.classList.toggle('hidden', state.surface === 'admin');
    if (adminAppEl) adminAppEl.classList.toggle('hidden', state.surface !== 'admin');

    if (state.surface === 'admin') {
      setAccountDrawer(false);
      if (window.PV_PLAYER_NOTIFICATIONS) window.PV_PLAYER_NOTIFICATIONS.setDrawerOpen(false, state, renderApp);
      document.body.classList.remove('view-home');
      if (AD) AD.render(state, renderApp);
      if (window.PV_SELECT && adminAppEl) window.PV_SELECT.enhanceAll(adminAppEl);
      return;
    }

    if (!playerAppEl) return;
    renderHeaderAndChrome();
    if (headerOnly) return;

    document.querySelectorAll('[data-view]').forEach(function (sec) { sec.classList.toggle('hidden', sec.getAttribute('data-view') !== state.view); });
    if (state.view === 'home') H.renderHome(state, renderApp); else if (state.view === 'stage') P.renderStage(state, renderApp); else if (state.view === 'vault') VR.renderVault(state, renderApp); else if (state.view === 'rewards') VR.renderRewards(state, renderApp); else if (state.view === 'account') A.render(state, renderApp);

    if (window.PV_I18N_CONTENT) {
      window.PV_I18N_CONTENT.localizePlayerDom(document.getElementById('player-app'), state.lang);
      const modalCard = document.getElementById('pv-modal-card');
      const modalBd = document.getElementById('pv-modal-backdrop');
      if (modalCard && modalBd && !modalBd.classList.contains('hidden')) {
        window.PV_I18N_CONTENT.localizePlayerDom(modalCard, state.lang);
      }
    }
    if (window.PV_SELECT) window.PV_SELECT.enhanceAll(document.getElementById('player-app'));
    if (G) G.syncAllAvatars(state);
  }

  document.addEventListener('DOMContentLoaded', async function () {
    if (voucherReady) await voucherReady;
    if (params.get('empty') === '1') {
      const rc = D.REFERRAL_CONFIG, banks = window.PV_BANKS;
      [D.VAULT_ITEMS, D.ORDERS, D.DEPOSITS, D.PACK_HISTORY, rc.invitedFriends, rc.earningsLedger, G.ADDRESS_BOOK,
        banks.BANK_CARDS, banks.USDT_WALLETS, window.PV_PROMOS.USER_VOUCHERS].forEach(rows => { rows.length = 0; });
      D.SITES[state.site].banks = []; state.hmacOutput = ''; state.checkRollId = ''; state.rewZoneFilter = 'limited';
      D.CAMPAIGN_MODULES.filter(m => m.zone === 'limited').forEach(m => { m.plugged = false; });
      D.PACKS.forEach(pack => { if (pack.promo) pack.promo.syncRewards = false; });
    }
    document.querySelectorAll('[data-icon]').forEach(function (el) {
      const k = el.getAttribute('data-icon');
      if (D.ICONS[k]) el.innerHTML = D.ICONS[k];
    });
    setAccountDrawer(false);

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      if (mq.addEventListener) mq.addEventListener('change', function () { if (state.themeMode === 'auto') applyTheme(); });
    }

    document.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const t = btn.getAttribute('data-nav');
        setAccountDrawer(false);
        if (window.PV_PLAYER_NOTIFICATIONS) window.PV_PLAYER_NOTIFICATIONS.setDrawerOpen(false, state, renderApp);
        state.toast = '';
        if (t === 'admin') {
          if (lockedSurface === 'player') return;
          state.surface = 'admin';
        }
        else { state.surface = 'player'; state.view = t === 'packs' ? 'home' : t; window.scrollTo({ top: 0, behavior: 'smooth' }); }
        renderApp();
      });
    });

    document.querySelectorAll('[data-acct-jump]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!state.isAuthenticated) return AS.openAuthBindModal(state, renderApp, {mode:'login', onSuccess:() => btn.click()});
        setAccountDrawer(false);
        state.surface = 'player';
        state.view = 'account';
        state.acctTab = btn.getAttribute('data-acct-jump');
        window.scrollTo(0,0); renderApp(); window.PV_VAULT_FOCUS.focusView('#view-account-mount');
      });
    });

    document.querySelectorAll('[data-theme-set]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.themeMode = btn.getAttribute('data-theme-set');
        try { window.localStorage.setItem('pv_theme_mode', state.themeMode); } catch (_) {}
        applyTheme();
      });
    });

    const drwSignout = document.getElementById('drawer-signin-demo');
    if (drwSignout) drwSignout.onclick = () => {
      state.pendingUrlRef='';state.returnTab='';state.acctTab='profile';state.unrevealedQueue=[];state.activePull=null;state.multiPulls=[];state.selectedShipVoucherId=undefined;state.addrDraft=null;state.editingAddrId='';state.addrFormOpen=false;
      state.isAuthenticated = false;
      window.PV_ACCOUNT_SESSION.setGuest(true);
      setAccountDrawer(false);
      state.view = 'home'; state.toast = '';
      renderApp();
    };
    ['guest-login-btn','guest-mobile-signin-btn','guest-signup-btn'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn || !AS) return;
      btn.onclick = () => AS.openAuthBindModal(state, renderApp, {mode: id === 'guest-signup-btn' ? 'signup' : 'login',onSuccess:()=>{
        const target=state.returnTab;state.returnTab='';state.pendingUrlRef='';
        if(target&&state.isAuthenticated){state.acctTab=target;state.view='account';renderApp();}
      }});
    });

    const drwDep = document.getElementById('drw-qa-deposit');
    if (drwDep && M) drwDep.addEventListener('click', function () { setAccountDrawer(false, true); M.openDepositModal(state, renderApp); });
    const drwCash = document.getElementById('drw-qa-cashout');
    if (drwCash) drwCash.addEventListener('click', function () {
      setAccountDrawer(false); state.surface = 'player'; state.view = 'vault'; state.vaultTab = 'cards'; state.vaultCheckoutMode = 'sell';
      window.scrollTo(0,0); renderApp(); if (window.PV_VAULT_FOCUS) window.PV_VAULT_FOCUS.focusView('#view-vault-mount');
    });

    const onLangChange = function (e) {
      state.lang = e.target.value; state.langSource = 'manual';
      I.saveManualLocale(state.site, state.lang);
      if (window.PV_PRICE_REVIEW) window.PV_PRICE_REVIEW.refreshCopy?.(state.lang);
      try{const url=new URL(location.href);url.searchParams.set('lang',state.lang);history.replaceState(history.state,'',url);}catch(_){}
      renderApp();
    };
    ['lang-switcher', 'drawer-lang-switcher'].forEach(function (id) {
      const sel = document.getElementById(id);
      if (sel) sel.addEventListener('change', onLangChange);
    });

    const hdrDep = document.getElementById('header-deposit-btn');
    if (hdrDep && M) hdrDep.addEventListener('click', function () { setAccountDrawer(false); M.openDepositModal(state, renderApp); });
    const hdrBal = document.getElementById('header-balance-btn');
    if (hdrBal && M) hdrBal.addEventListener('click', function () { setAccountDrawer(false); M.openDepositModal(state, renderApp); });
    const avBtn = document.getElementById('avatar-menu-btn');
    if (avBtn) avBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      const drw = document.getElementById('account-drawer');
      setAccountDrawer(!drw.classList.contains('open'));
    });
    const drwClose = document.getElementById('drawer-close-btn');
    if (drwClose) drwClose.addEventListener('click', function () { setAccountDrawer(false, true); });
    const drwScrim = document.getElementById('account-drawer-scrim');
    if (drwScrim) drwScrim.addEventListener('click', function () { setAccountDrawer(false, true); });

    document.addEventListener('click', function (ev) {
      const sndBtn = ev.target.closest && ev.target.closest('[data-sound-toggle]');
      if (!sndBtn) return;
      state.soundOn = !state.soundOn;
      if (window.PV_AUDIO_FX) window.PV_AUDIO_FX.setEnabled(state.soundOn);
      window.PV_FEEDBACK.flash(state, state.soundOn ? I.pick(state.lang,{en:'Sound on',ms:'Bunyi dihidupkan','zh-Hans':'音效已开启','zh-Hant':'音效已開啟'})
        : I.pick(state.lang,{en:'Sound off',ms:'Bunyi dimatikan','zh-Hans':'音效已关闭','zh-Hant':'音效已關閉'}));
      renderHeaderAndChrome();
    });

    let resizeTmr = null, settledW = window.innerWidth;
    window.addEventListener('resize', function () {
      if (resizeTmr) clearTimeout(resizeTmr);
      resizeTmr = setTimeout(function () {
        const curW = window.innerWidth, mount = document.getElementById('view-home-mount');
        const railMismatch = state.surface === 'player' && state.view === 'home' && mount && ((curW > 1120) !== !!mount.querySelector('[data-live-rail]'));
        if (curW === settledW && !railMismatch) return;
        const crossedBp = ((settledW <= 1120) !== (curW <= 1120)) || ((settledW <= 960) !== (curW <= 960));
        settledW = curW;
        if (state.surface !== 'player') return;
        if ((crossedBp || railMismatch) && state.view === 'home') { renderApp(); return; }
        renderHeaderAndChrome();
        if (state.view === 'home' && curW > 1120 && window.PV_LIVE_RAIL && window.PV_LIVE_RAIL.syncRailClip) window.PV_LIVE_RAIL.syncRailClip(mount, state);
      }, 140);
    });
    const toastClose = document.getElementById('toast-close');
    if (toastClose) toastClose.addEventListener('click', function () { state.toast = ''; renderHeaderAndChrome(); });
    const closePlayerModal = function () { if (M) M.close(); renderHeaderAndChrome(); };
    const pvClose = document.getElementById('pv-modal-close');
    if (pvClose) pvClose.addEventListener('click', closePlayerModal);
    const pvBd = document.getElementById('pv-modal-backdrop');
    if (pvBd) pvBd.addEventListener('click', function (e) { if (e.target === e.currentTarget) closePlayerModal(); });
    const lukaBd = document.getElementById('luka-dialog-backdrop');
    if (lukaBd) lukaBd.addEventListener('click', function (e) { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });
    document.addEventListener('keydown', function (e) {
      const drw = document.getElementById('account-drawer');
      if (e.key === 'Tab' && drw && drw.classList.contains('open')) {
        const focusables = Array.from(drw.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(function (el) { return el.offsetParent !== null; });
        if (focusables.length) { const first = focusables[0], last = focusables[focusables.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
      }
      if (e.key === 'Escape' && !e.defaultPrevented && state.surface !== 'admin') {
        const pPop = document.getElementById('player-popup-backdrop');
        const nDrw = document.getElementById('notif-drawer');
        if (pPop && !pPop.classList.contains('hidden')) {
          const xBtn = pPop.querySelector('#lp-popup-x');
          if (xBtn) xBtn.click();
        } else if (nDrw && nDrw.classList.contains('open') && window.PV_PLAYER_NOTIFICATIONS) {
          window.PV_PLAYER_NOTIFICATIONS.setDrawerOpen(false, state, renderApp);
        } else if (!document.getElementById('pv-modal-backdrop').classList.contains('hidden')) closePlayerModal();
        else if (drw?.classList.contains('open')) setAccountDrawer(false, true);
      }
    });

    if (window.PV_PLAYER_NOTIFICATIONS) window.PV_PLAYER_NOTIFICATIONS.bindGlobal(state, renderApp);
    window.PV_REVIEW_STATES.before(state,params);
    if(params.get('modal')==='ship' && state.isAuthenticated && state.view==='vault') state.vaultCheckoutMode='ship';
    renderApp();
    if (window.PV_PLAYER_NOTIFICATIONS) window.PV_PLAYER_NOTIFICATIONS.maybeAutoShowPopups(state, renderApp);
    if (state.surface === 'player' && window.PV_PLAYER_PHONE_GATE) window.PV_PLAYER_PHONE_GATE.syncBanner();
    if (params.get('drawer') === '1') setAccountDrawer(true);
    const mp = params.get('modal');
    if (mp === 'nickname-risk' && state.surface === 'admin' && state.adminView === 'risk-users')
      window.PV_ADMIN_RISK_DRAWER.open(state.userUid, '', state, renderApp);
    if (mp === 'luka-cosign' && state.surface === 'admin' && AD && AD.openDetailDialog) AD.openDetailDialog(params.get('payoutDemo')==='failed' ? D.SELLBACK_ROWS.find(x=>x.id==='PBO-88407') : D.SELLBACK_ROWS[0], state, renderApp);
    if (state.surface === 'player') {
      if (mp === 'auth') AS.openAuthBindModal(state, renderApp);
      if (state.isAuthenticated && mp === 'avatar') AS.openAvatarPickerModal(state, renderApp);
      if (mp === 'deposit') M.openDepositModal(state, renderApp);
      if (state.isAuthenticated && mp === 'ship') AS.openShippingCheckoutModal(window.PV_PROMO_WALLETS.myVaultItems(D.VAULT_ITEMS).filter(function (v) { return v.tab === 'cards' && !v.isFreeLocked && v.shipEligible !== false; }), state, renderApp);
      window.PV_REVIEW_STATES.launchQaUnboxIfRequested(params, state, renderApp);
      window.PV_REVIEW_STATES.after(state,params,mp);
    }
  });
})();

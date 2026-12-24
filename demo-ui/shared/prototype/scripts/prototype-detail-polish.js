// Account drawer icons and balance update feedback.
(function () {
  const D = window.PV_DATA;
  const svg = function (body, sw) {
    return `<svg class="icon drw-ico-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw || 1.9}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  };
  if (D && D.ICONS) {
    D.ICONS.chevR = svg('<path d="m9 6 6 6-6 6"/>', 2.1);
    D.ICONS.arrowIn = svg('<path d="M17 7 7 17M7 9v8h8"/>', 2.1);
    D.ICONS.arrowOut = svg('<path d="M7 17 17 7M9 7h8v8"/>', 2.1);
    D.ICONS.mail = svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>');
    D.ICONS.monitor = svg('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4m-5 0h10"/>');
    D.ICONS.home = svg('<path d="m3 10 9-7 9 7M5 9v12h14V9M10 21v-7h4v7"/>');
    D.ICONS.building = svg('<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 7h1m4 0h1m-6 4h1m4 0h1m-5 11v-6h4v6"/>');
    D.ICONS.pin = svg('<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.4"/>');
    D.ICONS.logout = svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>');
    D.ICONS.ticket = svg('<path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Z"/><path d="M10 6v12" stroke-dasharray="2 2"/>');
    D.ICONS.orders = svg('<path d="M5 3.5h14a1 1 0 0 1 1 1v16l-2.6-1.8-2.7 1.8L12 18.7l-2.7 1.8-2.7-1.8L4 20.5v-16a1 1 0 0 1 1-1Z"/><path d="M8.5 8.5h7M8.5 12.5h5"/>');
    D.ICONS.userPlus = svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M16 11h6"/>');
  }

  // Balance update motion: delayed 180ms replay on return from theater/modal, instant in-page
  let shownBal = null, currentShown = null, targetBal = null, wasCovered = false, lastState = null, delayTimer = 0, rafId = 0, syncRaf = 0, animActive = false;
  function cancelAnim(preserveMid) {
    clearTimeout(delayTimer); cancelAnimationFrame(rafId); delayTimer = 0; rafId = 0;
    if (animActive && preserveMid && currentShown != null) shownBal = Math.round(currentShown * 100) / 100;
    animActive = false;
    const hb = document.getElementById('header-balance'), pop = document.getElementById('header-balance-delta');
    const wg = hb ? hb.closest('.wallet-glass-group') : null;
    if (wg) wg.classList.remove('is-bal-flash-pos', 'is-bal-flash-neg');
    if (pop) { pop.classList.remove('is-on'); pop.setAttribute('aria-hidden', 'true'); }
  }
  function isOverlayOpen() {
    const th = document.getElementById('binance-theater-root');
    const md = document.getElementById('pv-modal-backdrop');
    return (th && !th.classList.contains('hidden')) || (md && !md.classList.contains('hidden'));
  }
  function triggerAnim(fromVal, toVal, siteCode, delayMs) {
    cancelAnim(); animActive = true; currentShown = fromVal; targetBal = toVal;
    const hb = document.getElementById('header-balance'), db = document.getElementById('drawer-balance-val');
    const wg = hb ? hb.closest('.wallet-glass-group') : null, pop = document.getElementById('header-balance-delta');
    const delta = Math.round((toVal - fromVal) * 100) / 100, isPos = delta > 0;
    const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (hb) hb.textContent = D.fmtMoney(fromVal, siteCode).replace(/^RM /,'฿');
    delayTimer = setTimeout(function () {
      if ((lastState && (lastState.surface !== 'player' || lastState.spoilerHold)) || isOverlayOpen()) { cancelAnim(); wasCovered = true; return; }
      const start = performance.now(), dur = reduced ? 0 : 650;
      if (wg) {
        wg.classList.remove('is-bal-flash-pos', 'is-bal-flash-neg');
        void wg.offsetWidth;
        wg.classList.add(isPos ? 'is-bal-flash-pos' : 'is-bal-flash-neg');
      }
      if (pop) {
        pop.textContent = (isPos ? '+' : '-') + D.fmtMoney(Math.abs(delta), siteCode).replace(/^RM /,'฿');
        pop.className = 'balance-delta-pop ' + (isPos ? 'is-pos' : 'is-neg');
        pop.setAttribute('aria-hidden', 'false');
        void pop.offsetWidth;
        pop.classList.add('is-on');
      }
      if (isPos && window.PV_AUDIO_FX && window.PV_AUDIO_FX.isEnabled && window.PV_AUDIO_FX.isEnabled() && window.PV_AUDIO_FX.playBalanceCredit) {
        window.PV_AUDIO_FX.playBalanceCredit();
      }
      function step(now) {
        if ((lastState && (lastState.surface !== 'player' || lastState.spoilerHold)) || isOverlayOpen()) { cancelAnim(true); wasCovered = true; return; }
        const t = dur <= 0 ? 1 : Math.min(1, (now - start) / dur);
        const eased = t >= 1 ? 1 : (1 - Math.pow(2, -10 * t));
        const cur = t >= 1 ? toVal : (fromVal + (toVal - fromVal) * eased);
        currentShown = cur;
        const txt = D.fmtMoney(cur, siteCode).replace(/^RM /,'฿');
        if (hb) hb.textContent = txt;
        if (db) db.textContent = txt;
        if (t < 1) { rafId = requestAnimationFrame(step); } else { animActive = false; currentShown = toVal; targetBal = toVal; }
      }
      rafId = requestAnimationFrame(step);
    }, delayMs || 0);
  }
  let visibleOwner;
  function flushBalance() {
    syncRaf = 0;
    const state = lastState;
    if (!state || !D || !D.SITES || !D.SITES[state.site || 'my']) return;
    if (state.surface !== 'player' || state.spoilerHold) { cancelAnim(true); wasCovered = true; return; }
    const val = Math.round((Number(D.SITES[state.site || 'my'].balance) || 0) * 100) / 100;
    const owner=state.isAuthenticated?state.userUid:'';
    if (owner!==visibleOwner) {
      visibleOwner=owner;cancelAnim(true);shownBal=currentShown=targetBal=val;wasCovered=false;
      return;
    }
    if (isOverlayOpen()) {
      cancelAnim(true);
      if (shownBal == null) { shownBal = val; currentShown = val; targetBal = val; }
      wasCovered = true; return;
    }
    if (shownBal == null) { shownBal = val; currentShown = val; targetBal = val; wasCovered = false; return; }
    if (animActive && targetBal != null && Math.abs(val - targetBal) < 0.01) { wasCovered = false; return; }
    const fromBase = animActive && currentShown != null ? Math.round(currentShown * 100) / 100 : shownBal;
    const delta = Math.round((val - fromBase) * 100) / 100;
    if (Math.abs(delta) >= 0.01) {
      const delay = wasCovered ? 180 : 0;
      shownBal = val; wasCovered = false;
      triggerAnim(fromBase, val, state.site || 'my', delay);
    } else {
      wasCovered = false;
    }
  }
  function syncBalance(newBal, state) {
    lastState = state || lastState;
    if (lastState && (lastState.surface !== 'player' || lastState.spoilerHold)) { cancelAnim(true); wasCovered = true; return; }
    if (shownBal == null && state && state.surface === 'player' && !state.spoilerHold && !isOverlayOpen()) {
      shownBal = Math.round((Number(newBal) || 0) * 100) / 100;
      currentShown = shownBal; targetBal = shownBal;
      return;
    }
    if (!syncRaf) syncRaf = requestAnimationFrame(flushBalance);
  }
  function watchOverlays() {
    if (typeof MutationObserver !== 'function') return;
    const obs = new MutationObserver(function () {
      if (isOverlayOpen()) { cancelAnim(true); wasCovered = true; return; }
      if (wasCovered && lastState && D && D.SITES && D.SITES[lastState.site || 'my']) {
        syncBalance(D.SITES[lastState.site || 'my'].balance, lastState);
      }
    });
    ['binance-theater-root', 'pv-modal-backdrop'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchOverlays);
  else watchOverlays();
  window.PV_BAL_ANIM = { sync: syncBalance, isAnimating: function () { return animActive; } };
})();

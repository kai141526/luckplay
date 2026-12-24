// V11.0 COURTYARD 2-STEP 24PAY CASHIER (5 Channels · Hosted Checkout Handoff · Idempotent Settlement) + 2-LEG CASHOUT MODAL
window.PV_MODALS = (function () {
  let activeOnClose = null;
  const pick = function (lg, m) { return (window.PV_I18N && window.PV_I18N.pick) ? window.PV_I18N.pick(lg || 'en', m) : m.en; };
  function open(title, bodyHtml, wide, onClose) {
    window.PV_VAULT_FOCUS.start();
    activeOnClose = typeof onClose === 'function' ? onClose : null;
    document.getElementById('pv-modal-title').textContent = title;
    document.getElementById('pv-modal-body').innerHTML = bodyHtml;
    const card = document.getElementById('pv-modal-card');
    card.classList.remove('is-auth-split'); card.classList.toggle('wide', !!wide);
    const closeEl = document.getElementById('pv-modal-close');
    if (closeEl && window.PV_I18N && window.PV_STATE_LANG) closeEl.setAttribute('aria-label', pick(window.PV_STATE_LANG, { en: 'Close', th:'ปิด', 'zh-Hans': '关闭', 'zh-Hant': '關閉' }));
    document.getElementById('pv-modal-backdrop').classList.remove('hidden');
    if (window.PV_I18N_CONTENT && window.PV_STATE_LANG) window.PV_I18N_CONTENT.localizePlayerDom(card, window.PV_STATE_LANG);
    if (window.PV_SELECT) window.PV_SELECT.enhanceAll(card);
    window.PV_VAULT_FOCUS.opened();
  }
  function close() {
    const cb = activeOnClose; activeOnClose = null;
    const card = document.getElementById('pv-modal-card');
    if (card) card.classList.remove('is-auth-split');
    document.getElementById('pv-modal-backdrop').classList.add('hidden');
    window.PV_VAULT_FOCUS.finish();
    if (typeof cb === 'function') cb();
  }
  function openProductDetails(item, state, pack) {
    window.PV_VAULT_INSPECT.open(item, state, {pack});
  }

  function openDepositModal(state, refresh, suggestedRM) {
    if (!state.isAuthenticated) return window.PV_AUTH_SHIP.openAuthBindModal(state, refresh, {
      mode:'login', onSuccess:() => openDepositModal(state, refresh, suggestedRM)
    });
    if(state.site==='th')return window.LP_TH_CHECKOUT(state,refresh,open,close,suggestedRM);
    close();
  }
  function openMallCashoutConfirm(items, state, refresh, opts) {
    window.PV_VAULT_CHECKOUT.cashout(items, state, refresh, opts);
  }

  return { open, close, openProductDetails, openDepositModal, openMallCashoutConfirm };
})();

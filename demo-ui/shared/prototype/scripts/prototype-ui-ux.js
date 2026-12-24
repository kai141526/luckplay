// Shared storefront states. The prize renderer supplies offline artwork in both themes.
window.PV_UI_UX = (() => {
  const dots = '<span class="bt-btn-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  const busy = new WeakSet();

  async function withButtonWait(btn, actionFn, delayMs = 360) {
    if (!btn || btn.disabled || busy.has(btn)) return;
    const label = btn.getAttribute('aria-label');
    const minWidth = btn.style.minWidth;
    const face = btn.querySelector('[data-wait-face]');
    const children = Array.from(btn.childNodes);
    busy.add(btn);
    btn.style.minWidth = btn.getBoundingClientRect().width + 'px';
    if (!label) btn.setAttribute('aria-label', btn.textContent.trim());
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.classList.add('is-btn-waiting');
    // A full-card hit target can have a smaller visible button. Keep that face in flow.
    if (face) face.insertAdjacentHTML('beforeend',dots);
    else btn.innerHTML = dots;
    try {
      if (!window.__PV_INSTANT_TEST) await new Promise(resolve => setTimeout(resolve, delayMs));
      if (btn.isConnected && !btn.closest('.hidden,[hidden]')) return await actionFn.call(btn);
    } finally {
      busy.delete(btn);
      if (btn.isConnected) {
        if (face) face.querySelector('.bt-btn-dots')?.remove();
        else if (btn.firstElementChild?.classList.contains('bt-btn-dots')) btn.replaceChildren(...children);
        btn.style.minWidth = minWidth;
        btn.disabled = false;
        btn.classList.remove('is-btn-waiting');
        btn.removeAttribute('aria-busy');
        if (label === null) btn.removeAttribute('aria-label');
      }
    }
  }

  function onClick(btn, action) {
    btn.addEventListener('click', () => withButtonWait(btn, action, 260));
  }

  function onSubmit(form, action) {
    form.addEventListener('submit', event => {
      event.preventDefault();
      return withButtonWait(event.submitter || form.querySelector('[type=submit]'), action, 260);
    });
  }

  // Rewards owns these two click handlers and mounts fresh buttons on each render.
  const forwarded = new WeakSet();
  document.addEventListener('click', event => {
    const btn = event.target.closest?.('#rew-wl-claim, #wl-modal-claim');
    if (!btn || forwarded.has(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    withButtonWait(btn, () => {
      const claim = new MouseEvent('click', {bubbles: true, cancelable: true});
      forwarded.add(claim);
      btn.dispatchEvent(claim);
    }, 260);
  }, true);

  const layouts = {
    guest: ['STEP_VAULT', 'signin'], vault: ['STEP_VAULT', 'packs'], sent: ['DELIVERY', 'order-shipments'],
    buybacks: ['SELLBACK', 'packs'], cashouts: ['WALLET', 'packs'],
    deposits: ['DEPOSIT', 'deposit'], shipments: ['DELIVERY', 'packs'],
    pulls: ['STEP_REVEAL', 'packs'], fairness: ['VERIFY', 'packs'],
    bank: ['BANK', 'add-bank'], usdt: ['WALLET', 'add-usdt'],
    address: ['ADDRESS', 'add-addr'], vouchers: ['VOUCHERS', 'rewards'],
    friends: ['INVITE', 'copy-ref'], ledger: ['INVITE', 'copy-ref'],
    paused: ['INVITE_HERO', 'packs'], filter: ['REWARD', 'reset'], offers: ['REWARD', 'packs']
  };

  function renderEmpty(kind, lang) {
    const [art, action] = layouts[kind];
    const [title, helper, cta] = window.PV_I18N.emptyCopy(kind, action, lang);
    const esc = window.PV_DATA.esc;
    const vault = kind === 'guest' || kind === 'vault' || kind === 'sent';
    const heading = vault ? 'h1' : 'h2';
    return `<section class="pv-empty-card acct-empty-state${vault ? ' guest-vault panel' : ''}" data-no-i18n="1">
      ${window.PV_PRIZE.image(art, {decorative: true, large: true})}
      <${heading} class="acct-empty-title">${esc(title)}</${heading}>
      ${helper?`<p class="acct-empty-desc">${esc(helper)}</p>`:''}
      <button type="button" class="btn-cobalt acct-empty-cta" data-empty-act="${action}"${kind === 'guest' ? ' id="vault-signin"' : ''}>${esc(cta)}</button>
    </section>`;
  }
  function updateRewards(root, lang) {
    const perks = root.querySelector('[data-rew-zone="starter"]');
    if (perks) perks.textContent = window.PV_I18N.t(lang, 'zoneStarter');
    const empty = root.querySelector('.rew-hub-shell > p.panel-desc');
    if (empty) {
      const all = root.querySelector('[data-rew-zone="all"]');
      const filtered = all.getAttribute('aria-pressed') !== 'true';
      empty.outerHTML = renderEmpty(filtered ? 'filter' : 'offers', lang);
      root.querySelector('[data-empty-act]').onclick = () => {
        if (filtered) all.click();
        else document.querySelector('[data-nav="packs"], [data-nav="home"]').click();
      };
    }
  }
  return {updateRewards, renderEmpty, withButtonWait, onClick, onSubmit};
})();

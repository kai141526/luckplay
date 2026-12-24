// V10.9.2 ACCOUNT INNER HUB (7-SECTION IMPECCABLE LAYOUT · RIGHT-ALIGNED STATUS TAGS · HEADER AVATAR DRAWER ONLY ON MOBILE)
window.PV_ACCOUNT = (function () {
  const D = window.PV_DATA, M = window.PV_MODALS, G = window.PV_GROWTH, AS = window.PV_AUTH_SHIP;
  const SECTIONS = [
    { grp: 'My Account', id: 'profile', label: 'Profile & Security', short: 'Profile', icon: 'user' },
    { grp: 'My Account', id: 'activity', label: 'Orders', short: 'Orders', icon: 'orders' },
    { grp: 'My Account', id: 'banks', label: 'Payout Methods', short: 'Payouts', icon: 'wallet' },
    { grp: 'My Account', id: 'addresses', label: 'Shipping Addresses', short: 'Addresses', icon: 'pin' },
    { grp: 'Perks & Trust', id: 'vouchers', label: 'My Vouchers', short: 'Vouchers', icon: 'ticket' },
    { grp: 'Perks & Trust', id: 'affiliate', label: 'Invite Friends', short: 'Invite', icon: 'userPlus' },
    { grp: 'Perks & Trust', id: 'fairness', label: 'Provably Fair', short: 'Fairness', icon: 'shield' }
  ];

  function normActSub(raw) {
    if (raw === 'payouts' || raw === 'sales') return 'cashouts';
    return ['buybacks', 'cashouts', 'deposits', 'shipments', 'history'].indexOf(raw) >= 0 ? raw : 'buybacks';
  }

  function resolveSection(state) {
    const raw = state.acctTab || 'profile', defSub = normActSub(state.activitySub);
    if (raw === 'security') return { sec: 'profile', sub: defSub };
    if (raw === 'sales' || raw === 'payouts') return { sec: 'activity', sub: 'cashouts' };
    if (raw === 'buybacks') return { sec: 'activity', sub: 'buybacks' };
    if (raw === 'deposits') return { sec: 'activity', sub: 'deposits' };
    if (raw === 'claims') return { sec: 'activity', sub: 'shipments' };
    if (raw === 'history') return { sec: 'activity', sub: 'history' };
    if (raw === 'activity' || raw === 'orders') return { sec: 'activity', sub: defSub };
    if (['profile', 'banks', 'addresses', 'vouchers', 'affiliate', 'fairness'].indexOf(raw) >= 0) {
      return { sec: raw, sub: defSub };
    }
    return { sec: 'profile', sub: defSub };
  }

  function renderProfileAndSecurity(state) {
    const s = D.SITES[state.site], BK = window.PV_BANKS;
    const bkCnt = BK ? BK.getBanks().length : 0, usdtCnt = BK && BK.getUsdtList ? BK.getUsdtList().length : 0;
    const email = state.userEmail || 'collector_kl@luckplay.my';

    return `<section class="acct-card">
      <div class="acct-hero-row">
        <div class="acct-hero-id">
          <div class="acct-avatar-wrap">
            <div class="avatar-btn" data-user-avatar="profile" style="width:62px;height:62px;font-size:1.15rem;pointer-events:none">${G.renderUserAvatar(state)}</div>
          </div>
          ${window.PV_MODALS_ACCOUNT.renderName(state)}
        </div>
        <div class="profile-settings">
          <button type="button" class="btn-ghost" id="acct-avatar-btn">Edit Avatar</button>
          <button type="button" class="btn-cobalt" id="acct-auth-btn">Change Login Email</button>
        </div>
      </div>
    </section>

    <div class="acct-stat-strip-3">
      <div class="acct-stat-card">
        <div class="acct-stat-card-top"><span class="drw-micro-lbl">Playable Balance</span><span class="acct-ico-badge" style="width:32px;height:32px;border-radius:9px" aria-hidden="true">${D.ICONS.wallet}</span></div>
        <div class="acct-stat-val num">${D.fmtMoney(s.balance, state.site)}</div>
        <button type="button" class="footer-link" id="acct-prof-dep" style="color:var(--accent-link);font-weight:700">+ Deposit →</button>
      </div>
      <div class="acct-stat-card">
        <div class="acct-stat-card-top"><span class="drw-micro-lbl">Payout Methods</span><span class="acct-ico-badge" style="width:32px;height:32px;border-radius:9px" aria-hidden="true">${D.ICONS.coins}</span></div>
        <div class="acct-stat-val num">${bkCnt} Banks · ${usdtCnt} USDT Wallets</div>
        <button type="button" class="footer-link" id="acct-prof-banks" style="color:var(--accent-link);font-weight:700">Manage →</button>
      </div>
      <div class="acct-stat-card">
        <div class="acct-stat-card-top"><span class="drw-micro-lbl">Shipping Addresses</span><span class="acct-ico-badge" style="width:32px;height:32px;border-radius:9px" aria-hidden="true">${D.ICONS.pin || D.ICONS.truck}</span></div>
        <div class="acct-stat-val num">${G.ADDRESS_BOOK.length} / 10 Saved</div>
        <button type="button" class="footer-link" id="acct-prof-addrs" style="color:var(--accent-link);font-weight:700">Manage →</button>
      </div>
    </div>

    <section class="acct-card">
      <div class="acct-card-head">
        <div class="acct-card-title-grp"><div class="acct-ico-badge" aria-hidden="true">${D.ICONS.shield}</div><h2>Security &amp; Privacy</h2></div>
      </div>
      <div class="acct-setting-list">
        <div class="acct-setting-row">
          <span class="acct-ico-badge" aria-hidden="true">${D.ICONS.mail}</span>
          <div><div class="acct-setting-title">Email OTP Sign-In</div><div class="acct-setting-desc">${D.esc(email)}</div></div>
          <span class="pill ok">Active</span>
        </div>
        <div class="acct-setting-row">
          <span class="acct-ico-badge" aria-hidden="true">${D.ICONS.monitor}</span>
          <div><div class="acct-setting-title">Current Browser Session</div><div class="acct-setting-desc">Chrome · Thailand</div></div>
          <span class="pill ok">Active Now</span>
        </div>
        <div class="acct-setting-row">
          <span class="acct-ico-badge" aria-hidden="true">${D.ICONS.lock}</span>
          <details class="acct-shipping-privacy">
            <summary style="cursor:pointer;font-weight:700;font-size:0.86rem;color:var(--ink-secondary)">How we protect shipping info</summary>
            <p class="acct-setting-desc" style="margin-top:8px;line-height:1.55">No ID uploads required. Saved addresses are encrypted locally and used solely for parcel delivery.</p>
          </details>
        </div>
      </div>
    </section>`;
  }

  function renderVouchersTab(state) {
    const PR = window.PV_PROMOS;
    const cnt = PR ? (PR.getAvailableShippingVouchers().length + PR.getAvailableTopupVouchers().length) : 0;
    if (cnt === 0) {
      return `<section class="acct-card">
        <h1 class="sr-only">My Vouchers</h1>
        ${window.PV_UI_UX.renderEmpty('vouchers', state.lang)}
      </section>`;
    }
    return `<section class="acct-card">
      <div class="acct-card-head">
        <div class="acct-card-title-grp">
          <div class="acct-ico-badge" aria-hidden="true">${D.ICONS.ticket}</div>
          <h1>My Vouchers</h1>
        </div>
        ${window.PV_PRIZE.chip(cnt + ' available', 'positive')}
      </div>
      ${PR ? PR.renderMyVouchersCard(state) : ''}
    </section>`;
  }

  function render(state, refresh) {
    const mount = document.getElementById('view-account-mount');
    const BK = window.PV_BANKS, ACT = window.PV_ACCOUNT_ACTIVITY, PR = window.PV_PROMOS;
    const resolved = resolveSection(state), activeSec = resolved.sec;
    state.activitySub = resolved.sub;

    function badgeFor(id) {
      if (id === 'affiliate' && D.REFERRAL_CONFIG && D.REFERRAL_CONFIG.enabled !== false) return `<span class="drw-badge is-accent">+${D.REFERRAL_CONFIG.inviteeBonusPct}%</span>`;
      return '';
    }

    function renderGroup(grp) {
      return `<div class="acct-grp-title">${grp}</div>` + SECTIONS.filter(function (x) { return x.grp === grp; }).map(function (t) {
        return `<button type="button" class="acct-tab-btn ${activeSec === t.id ? 'active' : ''}" data-atab="${t.id}" aria-current="${activeSec === t.id ? 'page' : 'false'}">
          <span class="acct-tab-btn-l">${D.ICONS[t.icon] || ''}<span>${t.label}</span></span>${badgeFor(t.id)}
        </button>`;
      }).join('');
    }

    let body = '';
    if (activeSec === 'profile') body = renderProfileAndSecurity(state);
    else if (activeSec === 'activity' && ACT) body = ACT.renderActivityTab(state);
    else if (activeSec === 'banks' && BK) body = BK.renderBanksTab(state, refresh);
    else if (activeSec === 'addresses') body = G.renderAddressesTab(state, refresh);
    else if (activeSec === 'vouchers') body = renderVouchersTab(state);
    else if (activeSec === 'affiliate') body = G.renderAffiliateTab(state, refresh);
    else if (activeSec === 'fairness' && ACT) body = ACT.renderFairnessTab(state);

    mount.innerHTML = `<div class="acct-shell">
      <nav class="acct-sidebar" aria-label="Account navigation">${renderGroup('My Account')}${renderGroup('Perks & Trust')}</nav>
      <div class="acct-main-col">${body}</div>
    </div>`;

    const lookup = mount.querySelector('#pf-lookup-form');
    if (lookup && !lookup.querySelector('input').value.trim()) {
      lookup.parentElement.insertAdjacentHTML('beforeend', window.PV_UI_UX.renderEmpty('fairness', state.lang));
    }

    const rerender = function (focusSel) {
      render(state, refresh); if (refresh) refresh(true);
      if (focusSel) requestAnimationFrame(function () { const el = mount.querySelector(focusSel); if (el) el.focus({ preventScroll: true }); });
    };
    mount.querySelectorAll('[data-atab]').forEach(function (b) {
      b.addEventListener('click', function () { state.acctTab = b.getAttribute('data-atab'); rerender('[data-atab="' + state.acctTab + '"]'); });
    });
    const orderTabs = Array.from(mount.querySelectorAll('[data-act-sub]'));
    orderTabs.forEach(function (b, idx) {
      b.addEventListener('click', function () { state.acctTab = 'activity'; state.activitySub = normActSub(b.getAttribute('data-act-sub')); rerender(); });
      b.addEventListener('keydown', function (e) {
        let next = -1;
        if (e.key === 'ArrowRight') next = (idx + 1) % orderTabs.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + orderTabs.length) % orderTabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = orderTabs.length - 1;
        if (next >= 0) {
          e.preventDefault();
          const tid = normActSub(orderTabs[next].getAttribute('data-act-sub'));
          state.acctTab = 'activity'; state.activitySub = tid; rerender();
          const el = document.getElementById('ord-tab-' + tid);
          if (el) el.focus({ preventScroll: true });
        }
      });
    });
    const ordersSel = document.getElementById('orders-mob-sel');
    if (ordersSel) {
      ordersSel.addEventListener('change', function () { state.acctTab = 'activity'; state.activitySub = normActSub(ordersSel.value); rerender(); });
    }
    mount.querySelectorAll('[data-copy-track]').forEach(function (b) {
      b.addEventListener('click', function () {
        const code = b.getAttribute('data-copy-track') || '', doneLbl = b.getAttribute('data-copied-lbl') || 'Copied';
        const flash = function (ok) {
          if (!ok || !b.isConnected) return;
          const sp = b.querySelector('span');
          b.classList.add('is-copied'); if (sp) sp.textContent = '✓ ' + doneLbl;
          setTimeout(function () { if (b.isConnected) { b.classList.remove('is-copied'); if (sp) sp.textContent = code; } }, 1600);
        };
        const fb = function () {
          try { const ta = document.createElement('textarea'); ta.value = code; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'; document.body.appendChild(ta); ta.select(); const ok = !!document.execCommand('copy'); ta.remove(); flash(ok); } catch (_) {}
        };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(function () { flash(true); }, fb);
        else fb();
      });
    });

    if (activeSec === 'profile') window.PV_MODALS_ACCOUNT.bindName(mount, state, refresh);
    const avB = document.getElementById('acct-avatar-btn'), avDot = document.getElementById('acct-avatar-dot'), auB = document.getElementById('acct-auth-btn');
    if (avB) avB.addEventListener('click', function () { AS.openAvatarPickerModal(state, refresh); });
    if (avDot) avDot.addEventListener('click', function () { AS.openAvatarPickerModal(state, refresh); });
    if (auB) auB.addEventListener('click', function () { AS.openChangeEmailModal(state, refresh); });

    const pDep = document.getElementById('acct-prof-dep'), pBk = document.getElementById('acct-prof-banks'), pAd = document.getElementById('acct-prof-addrs'), pRf = document.getElementById('acct-prof-ref');
    if (pDep) pDep.addEventListener('click', function () { M.openDepositModal(state, refresh); });
    if (pBk) pBk.addEventListener('click', function () { state.acctTab = 'banks'; rerender(); });
    if (pAd) pAd.addEventListener('click', function () { state.acctTab = 'addresses'; rerender(); });
    if (pRf) pRf.addEventListener('click', function () { state.acctTab = 'affiliate'; rerender(); });

    if (activeSec === 'addresses') G.bindAddressesEvents(mount, state, rerender, refresh);
    if (activeSec === 'banks' && BK) BK.bindBanksEvents(mount, state, rerender, refresh);
    if (activeSec === 'affiliate') G.bindAffiliateEvents(state, rerender, refresh);

    mount.querySelectorAll('[data-empty-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        const act = b.getAttribute('data-empty-act');
        if (act === 'vault-sell') { state.view = 'vault'; state.vaultTab = 'cards'; state.vaultCheckoutMode = 'sell'; refresh(); }
        else if (act === 'vault-ship') { state.view = 'vault'; state.vaultTab = 'cards'; state.vaultCheckoutMode = 'ship'; refresh(); }
        else if (act === 'deposit') { M.openDepositModal(state, refresh); }
        else if (act === 'packs') { state.view = 'home'; refresh(); }
        else if (act === 'rewards') { state.view = 'rewards'; refresh(); }
        else if (act === 'add-addr') { state.editingAddrId = ''; state.addrFormOpen = true; rerender(); }
        else if (act === 'add-bank') { state.bankFormOpen = true; rerender(); }
        else if (act === 'add-usdt') { state.usdtFormOpen = true; rerender(); }
        else if (act === 'copy-ref') {
          const I = window.PV_I18N, code = G.getMyInviterProfile().code;
          const link = I.hasShareURL();
          const u = link ? `${location.origin}${location.pathname}?ref=${encodeURIComponent(code)}` : code;
          const okMsg = link
            ? I.pick(state.lang, { en:'Link copied', ms:'Pautan disalin', 'zh-Hans':'已复制邀请链接', 'zh-Hant':'已複製邀請連結' })
            : I.pick(state.lang, { en:'Invite code copied', ms:'Kod disalin', 'zh-Hans':'已复制邀请码', 'zh-Hant':'已複製邀請碼' });
          const fbMsg = I.pick(state.lang, { en:'Copy manually', ms:'Salin secara manual', 'zh-Hans':'请手动复制', 'zh-Hant':'請手動複製' })+' · '+u;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(u).then(function () { window.PV_FEEDBACK.flash(state,okMsg); refresh(true); }, function () { state.toast = fbMsg; refresh(true); });
          } else { state.toast = fbMsg; refresh(true); }
        }
      });
    });

    if (activeSec==='activity') {
      window.PV_ORDER_ROWS.bind(mount,state);
      window.PV_PAYOUT_RECOVERY.bindPlayer(mount,state,rerender);
      window.PV_COMPENSATION?.bind(mount,state,rerender);
    }
    mount.querySelectorAll('[data-acct-cancel]').forEach(function (b) {
      window.PV_UI_UX.onClick(b, function () {
        const oid = b.getAttribute('data-acct-cancel');
        const t=(...words)=>window.PV_VAULT_UI.pick(state,...words);
        const uid=state.userUid;
        const order=D.ORDERS.find(o=>o.id===oid && o.kind==='payout');
        const payout=D.SELLBACK_ROWS.find(o=>o.id===oid);
        const total=order?.amountRM;
        const valid=()=>state.isAuthenticated && state.userUid===uid && state.view==='account' &&
          D.ORDERS.includes(order) && D.SELLBACK_ROWS.includes(payout) && uid===payout.uid &&
          order.amountRM===total && order.cancelable && !order.cancelled && !order.rejectedByOps &&
          !payout.firstDispatchedAt && !/DISPATCHING|COMPLETED|REJECTED|CANCELLED/.test(payout.status);
        if(!valid())return;
        M.open(t('Cancel Cashout?', 'Batalkan Tunai?', '撤销折现申请？','撤銷折現申請？'),
          `<section class="vc" data-no-i18n="1">
            <div class="vc-summary">${D.esc(oid)} · ${D.esc(D.fmtMoney(total,state.site))}</div>
            <p>${t('Your cards will return to the Vault.','Kad anda akan kembali ke Koleksi.','撤销后，卡片将退回藏品库。','撤銷後，卡片將退回藏品庫。')}</p>
            <div class="vc-footer"><button type="button" id="co-keep" class="vc-cancel">${t('Keep order','Kekalkan','保留申请','保留申請')}</button>
              <button type="button" class="btn-cobalt" id="co-withdraw">${t('Cancel Cashout','Batalkan Tunai','确认撤销','確認撤銷')}</button></div>
          </section>`,false,()=>{
            if (b.isConnected && uid===state.userUid) b.focus({preventScroll:true});
          });
        const keep=document.getElementById('co-keep'), confirm=document.getElementById('co-withdraw');
        keep.onclick=M.close;keep.focus({preventScroll:true});
        confirm.onclick=()=>{
          if(!confirm.isConnected||confirm.disabled||document.getElementById('pv-modal-backdrop').classList.contains('hidden'))return;
          confirm.disabled=true;
          const success=valid() && D.cancelPayoutOrder(oid);
          M.close();
          if(uid!==state.userUid)return;
          if (success) window.PV_FEEDBACK.flash(state,t('Cards returned to your Vault','Kad dikembalikan ke Koleksi','卡片已退回藏品库','卡片已退回藏品庫'));
          else state.toast=t('Can no longer cancel','Tidak lagi boleh dibatalkan','状态已变更，无法撤销','狀態已變更，無法撤銷');
          refresh();
          requestAnimationFrame(()=>{
            const receipt=Array.from(document.querySelectorAll('[data-cashout-receipt]')).find(x=>x.dataset.cashoutReceipt===oid);
            if (uid===state.userUid && receipt) receipt.focus({preventScroll:true});
          });
        };
      });
    });

    mount.querySelectorAll('[data-verify-unb]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.checkRollId = b.getAttribute('data-verify-unb');
        state._pfLastQuery = ''; state.fairTab = 'check'; state.fairPullIdx = 0; state.acctTab = 'fairness'; rerender();
      });
    });

    if (activeSec === 'fairness' && window.PV_FAIRNESS) window.PV_FAIRNESS.bindFairnessEvents(mount, state, rerender, refresh);

    const expRew = document.getElementById('vch-explore-rew');
    if (expRew) expRew.addEventListener('click', function () { state.view = 'rewards'; refresh(); });
    mount.querySelectorAll('[data-vch-use]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.getAttribute('data-vch-use') === 'vault') {
          const selected=window.PV_PROMOS.getAvailableShippingVouchers().find(v=>v.id===b.dataset.vchId);
          if(!selected||selected.uid!==state.userUid)return refresh();
          state.selectedShipVoucherId=selected.id;
          state.view = 'vault'; state.vaultTab = 'cards'; state.vaultCheckoutMode = 'ship'; refresh();
        }
        else { M.openDepositModal(state, refresh); }
      });
    });
    if (window.PV_I18N_CONTENT) window.PV_I18N_CONTENT.localizePlayerDom(mount, state.lang);
    if (window.PV_SELECT) window.PV_SELECT.enhanceAll(mount);
  }

  function verifyTicket(nonceVal, seedVal, rollId) {
    const C = window.PV_FAIRNESS_CORE;
    if (C) {
      C.initSeededHistoryOnce();
      const rid = String(rollId || '').trim().toUpperCase();
      let rec = null;
      if (rid) {
        const lu = C.lookupOrderPulls(rid);
        rec = lu.pulls[lu.matchedIndex] || null;
      } else {
        rec = window.PV_ORDER_HISTORY.pulls().find(function (h) { return Number(h.nonce) === Number(nonceVal) && (!seedVal || h.seed === seedVal); }) || null;
      }
      if (!rec) return { computed: null, recorded: null, matched: null, status: 'UNMATCHED' };
      const hasNonceArg = nonceVal !== undefined && nonceVal !== null;
      const hasSeedArg = seedVal !== undefined && seedVal !== null;
      const ev = C.evaluateProof(rec);
      const argsOk = (!hasNonceArg || (String(nonceVal).trim() !== '' && Number(nonceVal) === Number(rec.nonce))) && (!hasSeedArg || String(seedVal) === String(rec.seed));
      const isFail = !argsOk || !ev.hasCommitment || !ev.seedKnown || !ev.hasSnapshot || !ev.poolHashOk || !ev.rangeOk || (ev.revealed && (!ev.hashOk || !ev.rollOk));
      const passAll = argsOk && ev.allPass;
      const status = passAll ? 'PASS' : (isFail ? 'MISMATCH' : 'PENDING_REVEAL');
      return { computed: ev.computed, recorded: Number(rec.ticket), matched: passAll ? true : (isFail ? false : null), status: status };
    }
    return { computed: null, recorded: null, matched: null, status: 'UNMATCHED' };
  }

  return { render: render, verifyTicket: verifyTicket };
})();

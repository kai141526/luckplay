// V10.8.1 CUSTOM ACCESSIBLE FROSTED-GLASS & SHADCN DROPDOWN ENHANCER (ZERO NATIVE OS POPUPS ACROSS DESKTOP & MOBILE)
window.PV_SELECT = (function () {
  let activeMenu = null;
  let activeTrigger = null;
  let activeSelect = null;
  let portalEl = null;
  let globalBound = false;
  let observerBound = false;
  let syncQueued = false;

  const CHEV_SVG = '<svg class="pv-sel-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const CHK_SVG = '<svg class="pv-sel-chk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function ensurePortal() {
    if (portalEl && document.body.contains(portalEl)) return portalEl;
    portalEl = document.getElementById('pv-select-portal');
    if (!portalEl) {
      portalEl = document.createElement('div');
      portalEl.id = 'pv-select-portal';
      portalEl.className = 'pv-select-portal';
      document.body.appendChild(portalEl);
    }
    return portalEl;
  }

  function closeMenu(restoreFocus) {
    if (activeMenu && activeMenu.parentNode) activeMenu.parentNode.removeChild(activeMenu);
    if (activeTrigger) {
      activeTrigger.setAttribute('aria-expanded', 'false');
      activeTrigger.classList.remove('is-open');
      if (restoreFocus) {
        try { activeTrigger.focus(); } catch (_) {}
      }
    }
    activeMenu = null;
    activeTrigger = null;
    activeSelect = null;
  }

  function resolveVariant(sel) {
    if (sel.classList.contains('luka-select') || sel.classList.contains('luka-scope-select')) return 'admin';
    if (sel.classList.contains('lang-select')) return 'lang';
    if (sel.classList.contains('select-pill')) return 'pill';
    return 'field';
  }

  function getSelectedLabel(sel) {
    const opt = sel.options[sel.selectedIndex] || sel.options[0];
    return opt ? opt.textContent.trim() : '';
  }

  function syncTrigger(sel) {
    const trig = sel && sel._pvTrigger;
    if (!trig) return;
    const lbl = trig.querySelector('.pv-sel-label');
    const nextLbl = getSelectedLabel(sel);
    if (lbl && lbl.textContent !== nextLbl) lbl.textContent = nextLbl;
    const nextDis = !!sel.disabled;
    if (trig.disabled !== nextDis) trig.disabled = nextDis;
    const aria = sel.getAttribute('aria-label') || sel.getAttribute('title') || '';
    if (aria && trig.getAttribute('aria-label') !== aria) trig.setAttribute('aria-label', aria);
  }

  function positionMenu(trig, menu) {
    const rect = trig.getBoundingClientRect();
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const minW = Math.max(rect.width, trig.classList.contains('is-lang') ? 116 : 168);
    const maxW = Math.min(Math.max(340, Math.ceil(rect.width)), vw - 16);
    menu.style.minWidth = Math.min(minW, maxW) + 'px';
    menu.style.maxWidth = maxW + 'px';
    menu.style.left = '0px';
    menu.style.top = '0px';
    const mRect = menu.getBoundingClientRect();
    const menuH = Math.min(mRect.height || 240, 280);
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < Math.min(menuH, 180) && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(8, rect.top - Math.min(mRect.height, 280) - 6)
      : Math.min(vh - Math.min(mRect.height, 280) - 8, rect.bottom + 6);
    const alignRight = trig.classList.contains('is-lang') || (rect.left + mRect.width > vw - 10);
    let left = alignRight ? (rect.right - mRect.width) : rect.left;
    left = Math.max(8, Math.min(vw - mRect.width - 8, left));
    menu.style.top = Math.round(top) + 'px';
    menu.style.left = Math.round(left) + 'px';
    menu.classList.toggle('is-up', openUp);
  }

  function openMenu(sel, trig) {
    if (activeSelect === sel) { closeMenu(false); return; }
    closeMenu(false);
    if (sel.disabled) return;
    const portal = ensurePortal();
    const variant = resolveVariant(sel);
    const menu = document.createElement('div');
    menu.className = 'pv-select-menu' + (variant === 'admin' ? ' is-admin' : '') + (variant === 'lang' ? ' is-lang' : '');
    menu.setAttribute('role', 'listbox');
    const ariaLbl = sel.getAttribute('aria-label') || 'Options';
    menu.setAttribute('aria-label', ariaLbl);

    const opts = Array.from(sel.options);
    opts.forEach(function (opt, idx) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pv-select-opt' + (idx === sel.selectedIndex ? ' is-selected' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === sel.selectedIndex ? 'true' : 'false');
      btn.setAttribute('data-opt-idx', String(idx));
      if (opt.disabled) btn.disabled = true;
      const txt = document.createElement('span');
      txt.className = 'pv-sel-opt-txt';
      txt.textContent = opt.textContent.trim();
      btn.appendChild(txt);
      if (idx === sel.selectedIndex) {
        const chk = document.createElement('span');
        chk.className = 'pv-sel-chk-wrap';
        chk.innerHTML = CHK_SVG;
        btn.appendChild(chk);
      }
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (opt.disabled) return;
        const changed = sel.selectedIndex !== idx;
        sel.selectedIndex = idx;
        sel.value = opt.value;
        syncTrigger(sel);
        closeMenu(true);
        if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
      menu.appendChild(btn);
    });

    portal.appendChild(menu);
    activeMenu = menu;
    activeTrigger = trig;
    activeSelect = sel;
    trig.setAttribute('aria-expanded', 'true');
    trig.classList.add('is-open');
    positionMenu(trig, menu);

    const selBtn = menu.querySelector('.pv-select-opt.is-selected') || menu.querySelector('.pv-select-opt');
    if (selBtn) {
      try { selBtn.focus({ preventScroll: true }); } catch (_) {}
      if (selBtn.scrollIntoView) selBtn.scrollIntoView({ block: 'nearest' });
    }
  }

  function enhanceSelect(sel) {
    if (!sel || sel.tagName !== 'SELECT' || sel.multiple || Number(sel.size) > 1) return;
    if (sel.getAttribute('data-pv-select-raw') === '1') return;
    if (sel._pvEnhanced && sel._pvTrigger && sel._pvTrigger.parentNode) {
      syncTrigger(sel);
      return;
    }

    const variant = resolveVariant(sel);
    const trig = document.createElement('button');
    trig.type = 'button';
    trig.className = 'pv-select-trigger is-' + variant;
    if (sel.classList.contains('luka-scope-select')) trig.classList.add('is-scope');
    trig.setAttribute('aria-haspopup', 'listbox');
    trig.setAttribute('aria-expanded', 'false');
    if (sel.id) trig.setAttribute('data-for-select', sel.id);

    const inlineW = sel.style.width;
    if (inlineW) trig.style.width = inlineW;
    else if (variant === 'field' && !sel.classList.contains('luka-select')) trig.style.width = '100%';
    if (sel.style.height) trig.style.height = sel.style.height;
    if (sel.style.marginTop) trig.style.marginTop = sel.style.marginTop;
    if (sel.style.marginBottom) trig.style.marginBottom = sel.style.marginBottom;
    if (sel.style.flex) trig.style.flex = sel.style.flex;

    trig.innerHTML = '<span class="pv-sel-label"></span>' + CHEV_SVG;
    sel.classList.add('pv-native-select-hidden');
    sel.setAttribute('tabindex', '-1');
    sel.setAttribute('aria-hidden', 'true');
    sel.parentNode.insertBefore(trig, sel.nextSibling);

    sel._pvEnhanced = true;
    sel._pvTrigger = trig;
    syncTrigger(sel);

    trig.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openMenu(sel, trig);
    });
    trig.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        ev.stopPropagation();
        openMenu(sel, trig);
      }
    });
    sel.addEventListener('change', function () { syncTrigger(sel); });
  }

  function bindGlobal() {
    if (globalBound) return;
    globalBound = true;
    document.addEventListener('click', function (ev) {
      if (!activeMenu) return;
      if (activeMenu.contains(ev.target) || (activeTrigger && activeTrigger.contains(ev.target))) return;
      closeMenu(false);
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (!activeMenu) return;
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); closeMenu(true); return; }
      if (ev.key === 'Tab') { closeMenu(true); return; }
      const items = Array.from(activeMenu.querySelectorAll('.pv-select-opt:not(:disabled)'));
      if (!items.length) return;
      const curIdx = items.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(curIdx + 1) % items.length].focus(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(curIdx - 1 + items.length) % items.length].focus(); }
      else if (ev.key === 'Home') { ev.preventDefault(); items[0].focus(); }
      else if (ev.key === 'End') { ev.preventDefault(); items[items.length - 1].focus(); }
    }, true);
    window.addEventListener('resize', function () { if (activeMenu) closeMenu(false); });
    window.addEventListener('scroll', function (ev) {
      if (activeMenu && ev.target !== activeMenu && !activeMenu.contains(ev.target)) closeMenu(false);
    }, true);
  }

  function enhanceAll(root) {
    bindGlobal();
    if (activeSelect && !document.body.contains(activeSelect)) closeMenu(false);
    const scope = root || document;
    scope.querySelectorAll('select').forEach(enhanceSelect);
  }

  function queueEnhance() {
    if (syncQueued) return;
    syncQueued = true;
    window.requestAnimationFrame(function () {
      syncQueued = false;
      enhanceAll(document);
    });
  }

  function observeDom() {
    if (observerBound || typeof MutationObserver === 'undefined') return;
    observerBound = true;
    const obs = new MutationObserver(function (muts) {
      let needScan = false;
      for (let i = 0; i < muts.length; i++) {
        const t = muts[i].target;
        if (t && (t.id === 'pv-select-portal' || (t.closest && t.closest('.pv-select-trigger, #pv-select-portal')))) continue;
        if (t && t.tagName === 'SELECT') { syncTrigger(t); continue; }
        if (activeSelect && muts[i].removedNodes && muts[i].removedNodes.length && !document.body.contains(activeSelect)) {
          closeMenu(false);
        }
        const added = muts[i].addedNodes;
        for (let j = 0; added && j < added.length; j++) {
          const nd = added[j];
          if (nd.nodeType !== 1) continue;
          if (nd.tagName === 'SELECT' || (nd.querySelector && nd.querySelector('select'))) { needScan = true; break; }
        }
        if (needScan) break;
      }
      if (needScan) queueEnhance();
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  document.addEventListener('DOMContentLoaded', function () {
    enhanceAll(document);
    observeDom();
  });

  return { enhanceAll: enhanceAll, enhanceSelect: enhanceSelect, sync: syncTrigger, close: closeMenu };
})();

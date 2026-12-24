// V10.8 MERGED HOME = PACKS HALL (V10.7 Pure-Image Carousel + Unified Pure-TCG Filter Bar + 5-Col Borderless Foil Gallery + Non-Sticky Live Rail + 3-Col Standard + 2-Col FAQ)
window.PV_HOME = (function () {
  const D = window.PV_DATA, I = window.PV_I18N, F = window.PV_FOIL, M = window.PV_MODALS;
  const PP = window.PV_PACK_PROMO;
  let bannerTimer = null;
  function stopBannerTimer() { if (bannerTimer) { clearInterval(bannerTimer); bannerTimer = null; } }

  function buildWhatsAppUrl() {
    const num=String(D.CMS_CONFIG.waNumber||'').trim().replace(/^\+/,'');
    if(!/^66[1-9]\d{7,8}$/.test(num))return '';
    const txt=encodeURIComponent(D.CMS_CONFIG.waGreeting||'');
    return `whatsapp://send?phone=${num}&text=${txt}`;
  }

  function triggerBannerLink(bn, state, refresh) {
    if (!bn || !bn.linkType || bn.linkType === 'none') return;
    if (bn.linkType === 'pack') { window.PV_PACKS.openPackStage(bn.linkTarget || 'crown-chase', state, refresh); return; }
    if (bn.linkType === 'modal') {
      if (bn.linkTarget === 'deposit' || bn.linkTarget === 'welcome') M.openDepositModal(state, refresh);
      return;
    }
    if (bn.linkType === 'view') { state.view = bn.linkTarget || 'rewards'; refresh(); return; }
    if (bn.linkType === 'external' && bn.linkTarget) window.open(bn.linkTarget, '_blank', 'noopener,noreferrer');
  }

  function pushLiveOpenToDom(newDrop, state) { if (window.PV_LIVE_RAIL) window.PV_LIVE_RAIL.pushLiveOpenToDom(newDrop, state); }
  function nextSyntheticDrop(state) { return window.PV_LIVE_RAIL ? window.PV_LIVE_RAIL.nextSyntheticDrop(state) : null; }
  function startLiveFeedTicker(state) { if (window.PV_LIVE_RAIL) window.PV_LIVE_RAIL.startLiveFeedTicker(state); }

  const IP_ICONS = {
    all: '<span class="ip-chip-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg></span>',
    pkm: '<span class="ip-chip-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h6m6 0h6"/><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg></span>',
    op: '<span class="ip-chip-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 14a5.5 5.5 0 0 1 11 0"/><path d="M2.5 14.8c2.6 1.6 6 2.2 9.5 2.2s6.9-.6 9.5-2.2"/><path d="M7.2 12.2h9.6"/></svg></span>'
  };

  function filterPackList(state) {
    const list = D.PACKS.filter(function (p) {
      if (p.published === false) return false;
      if (state.catFilter && state.catFilter !== 'all' && p.cat !== state.catFilter) return false;
      return true;
    });
    if (state.sortBy === 'priceAsc') list.sort(function (a, b) { return PP.getEffectivePackPriceRM(a) - PP.getEffectivePackPriceRM(b); });
    else if (state.sortBy === 'priceDesc') list.sort(function (a, b) { return PP.getEffectivePackPriceRM(b) - PP.getEffectivePackPriceRM(a); });
    else if (state.sortBy === 'topChase') list.sort(function (a, b) { return b.topRM - a.topRM; });
    else list.sort(function (a, b) {
      const ao = a.sortOrder != null ? Number(a.sortOrder) : 999, bo = b.sortOrder != null ? Number(b.sortOrder) : 999;
      const pin = p => Number(!!PP.getActivePackPromo(p)?.pinToTop);
      return (pin(b) - pin(a)) || (ao - bo) || ((b.pulls || 0) - (a.pulls || 0));
    });
    return list;
  }

  function renderStdVisual(kind) {
    const glass = window.PV_GLASS_GL;
    if (glass && typeof glass.renderHowStep === 'function') {
      const illustration = glass.renderHowStep(kind);
      if (illustration) return illustration;
    }
    const SL = window.PV_SLAB;
    const p1 = D.PACKS.find(function (p) { return p.id === 'pkm-starter'; }) || D.PACKS[0];
    const p2 = D.PACKS.find(function (p) { return p.id === 'crown-chase'; }) || D.PACKS[1] || p1;
    const p3 = D.PACKS.find(function (p) { return p.id === 'op-yonko'; }) || D.PACKS[2] || p1;
    if (kind === 'packs') {
      return `<div class="std-visual-stage"><div class="std-fan-trio">
        <div class="std-fan-item is-left">${F.renderFullBleedPack(p1, { noTilt: true, hideTitle: true })}</div>
        <div class="std-fan-item is-center">${F.renderFullBleedPack(p2, { noTilt: true, hideTitle: true })}</div>
        <div class="std-fan-item is-right">${F.renderFullBleedPack(p3, { noTilt: true, hideTitle: true })}</div>
      </div></div>`;
    }
    const slabs = D.POOL_ITEMS.filter(function (x) { return x.tier === 'chase' || x.tier === 'epic'; }).slice(0, 3);
    if (kind === 'reveal') {
      const hero = slabs[0] || D.POOL_ITEMS[0];
      return `<div class="std-visual-stage"><div class="std-reveal-unit">
        <div class="std-reveal-slab-rise">${SL ? SL.renderPrizeArt(hero, 'sz-grid') : ''}</div>
        <div class="std-reveal-pouch-base"></div>
      </div></div>`;
    }
    return `<div class="std-visual-stage"><div class="std-vault-case">
      ${slabs.map(function (it) { return SL ? SL.renderPrizeArt(it, 'sz-std') : ''; }).join('')}
    </div></div>`;
  }

  function fmtOpens(pulls, lang) {
    const n = Number(pulls || 0);
    if (lang === 'zh-Hans' || lang === 'zh-Hant') {
      const pre = lang === 'zh-Hant' ? '已開 ' : '已开 ';
      if (n >= 10000) return pre + (n / 10000).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') + (lang === 'zh-Hant' ? ' 萬次' : ' 万次');
      return pre + n.toLocaleString('en-US') + ' 次';
    }
    return (n / 1000).toFixed(1) + (lang==='th'?'K ครั้ง':'K opens');
  }

  function renderPackSlotsHtml(list, site, lang) {
    if (!list.length) {
      return '<div class="panel" style="grid-column:1/-1;text-align:center;color:var(--ink-muted)">No TCG packs match this filter.</div>';
    }
    return list.map(function (p) {
      const pName = D.packName ? D.packName(p, lang) : p.title;
      const promo = PP.getActivePackPromo(p, lang), price = D.fmtPackPrice(promo?.effectivePriceRM ?? p.priceRM, site).replace(/^RM /,'฿');
      const available=window.PV_PACKS.onSale(p);
      return `<article class="pack-slot" data-open-pack="${D.esc(p.id)}" tabindex="0" role="button" aria-label="${PP.label('open', lang)} · ${D.esc(pName)} · ${price}${promo ? ' · ' + D.esc(promo.badgeText) : ''}">
        ${F.renderFullBleedPack(p, { showcase: true })}
        <div class="pack-slot-caption">${promo ? PP.pill(promo, lang, true) : ''}
        <div class="pack-slot-name" data-no-i18n="1">${D.esc(pName)}</div>
        <div class="pack-slot-price num">${price}${promo?.isDiscount ? ` <s>${D.fmtPackPrice(p.priceRM, site).replace(/^RM /,'฿')}</s>` : ''}</div>
        <div class="pack-slot-sub num">${D.esc(available?fmtOpens(p.pulls, lang):PV_I18N.t(lang,'stockGuard'))}</div></div>
      </article>`;
    }).join('');
  }

  function renderFaqItem(f, state) {
    const isOpen = !!state.openFaqs[f.id];
    return `<div class="faq-item ios-glass" data-no-i18n="1">
      <button type="button" class="faq-q-btn" data-faq-toggle="${D.esc(f.id)}" aria-controls="answer-${D.esc(f.id)}" aria-expanded="${isOpen}">
        <span class="faq-q-text">${D.esc(f.q)}</span>
        <span class="faq-chevron" aria-hidden="true">${D.ICONS.chev}</span>
      </button>
      <div class="faq-reveal" id="answer-${D.esc(f.id)}" aria-hidden="${!isOpen}" ${isOpen?'':'inert'}>
        <div><div class="faq-ans">${D.esc(f.a)}</div></div>
      </div>
    </div>`;
  }

  function renderBannerSlide(raw, lang, index, current, preview) {
    const bn = window.PV_I18N_CONTENT.getLocalizedBanner(raw, lang);
    if(bn.unavailable)return preview?'<span>配置待核对</span>':'';
    const prizeId = { crown: 'i18', welcome: 'i2', yonko: 'i1', eevee: 'i9' }[bn.presetKey];
    const art = D.POOL_ITEMS.find(card => card.id === prizeId) || D.POOL_ITEMS[0];
    const tag = preview || bn.linkType === 'none' ? 'div' : 'button';
    const content = bn.customDataUrl ? `<img class="banner-upload" src="${D.esc(bn.customDataUrl)}" alt="${D.esc(bn.title)}">` : `
      <span class="banner-copy"><strong>${D.esc(bn.title)}</strong>
        <span class="banner-detail">${D.esc(bn.sub)}</span>
        ${bn.cta && bn.linkType !== 'none' ? `<span class="banner-cta">${D.esc(bn.cta)} →</span>` : ''}
      </span>
      <span class="banner-prize" aria-hidden="true">${window.PV_SLAB.bannerDecoration(art)}${window.PV_SLAB.renderPrizeArt(art, 'sz-rail')}</span>`;
    return `<${tag} ${tag === 'button' ? 'type="button"' : ''} class="banner-slide" data-preset="${D.esc(bn.presetKey || 'crown')}" data-slide="${index}" ${index === current ? '' : 'inert'}>${content}</${tag}>`;
  }
  function renderHome(state, refresh) {
    state._appRefresh = refresh;
    stopBannerTimer();
    if (window.innerWidth > 1120) startLiveFeedTicker(state); else if (window.PV_LIVE_RAIL && window.PV_LIVE_RAIL.stopLiveFeedTicker) window.PV_LIVE_RAIL.stopLiveFeedTicker();
    const mount = document.getElementById('view-home-mount');
    const P = window.PV_PACKS;
    const banners = D.HOME_BANNERS.filter(function (bn) {
      if (bn.linkTarget === 'welcome') return !window.PV_I18N_CONTENT.getLocalizedBanner(bn,state.lang).unavailable && (!state.isAuthenticated || !state.firstDepositCompleted) && state.firstTopupPromoOn !== false;
      if (bn.linkType === 'pack') return D.PACKS.some(function (p) { return p.id === bn.linkTarget && p.published !== false; });
      return true;
    }).slice(0, 5);
    const bIdx = banners.length ? ((state.bannerIdx || 0) % banners.length) : 0;
    const curBn = banners[bIdx];
    state.bannerPaused = false;

    const matchingPacks = filterPackList(state);
    const cms = D.CMS_CONFIG;
    const waUrl = buildWhatsAppUrl();
    const IC = window.PV_I18N_CONTENT;
    const faqSource = window.PV_VAULT_FAQ.home(state);
    const faqAllLabel = I.pick(state.lang, { en: 'View all FAQs', th: 'ดูคำถามที่พบบ่อยทั้งหมด', 'zh-Hans': '查看全部常见问题', 'zh-Hant': '查看全部常見問題' });
    const howSteps = IC ? IC.getHowSteps(state.lang) : [];
    const leftFaqs = faqSource.filter(function (_, i) { return i % 2 === 0; });
    const rightFaqs = faqSource.filter(function (_, i) { return i % 2 === 1; });
    const sortLabels = {
      popular: I.pick(state.lang, { en: 'Sort: Popular', th: 'ยอดนิยม', 'zh-Hans': '排序：热门优先', 'zh-Hant': '排序：熱門優先' }),
      priceAsc: I.pick(state.lang, { en: 'Price: Low to High', th: 'ราคาต่ำไปสูง', 'zh-Hans': '价格：从低到高', 'zh-Hant': '價格：從低到高' }),
      priceDesc: I.pick(state.lang, { en: 'Price: High to Low', th: 'ราคาสูงไปต่ำ', 'zh-Hans': '价格：从高到低', 'zh-Hant': '價格：從高到低' }),
      topChase: I.pick(state.lang, { en: 'Highest FMV', th: 'FMV สูงสุด', 'zh-Hans': 'FMV 最高', 'zh-Hant': 'FMV 最高' })
    };

    const wide = window.innerWidth > 1120;
    mount.innerHTML = `${P.renderMaintBanner(state)}
    <div class="lobby-layout">
      <div class="lobby-main-col">
        ${curBn ? `<div class="home-carousel pure-banner-carousel" id="home-carousel-box">
          <div class="banner-plates">${banners.map((bn, index) => renderBannerSlide(bn, state.lang, index, bIdx)).join('')}</div>
          ${banners.length > 1 ? `
            <label class="carousel-nav-dots">
              ${banners.map((_, i) => `<span aria-hidden="true" class="c-dot ${i === bIdx ? 'active' : ''}"></span>`).join('')}
              <input type="range" aria-label="Banner slide" aria-valuetext="${bIdx + 1} / ${banners.length}" min="1" max="${banners.length}" value="${bIdx + 1}">
            </label>
          ` : ''}
        </div>` : ''}

        <section class="home-sec">
          <div class="sec-head">
            <div class="sec-title-wrap">
              ${D.ICONS.packs}
              <h2>${I.t(state.lang, 'hotPacks')}</h2>
            </div>
            <div class="home-sort">
              <select class="select-pill" id="home-sort-sel" aria-label="Sort packs">
                <option value="popular" ${state.sortBy === 'popular' ? 'selected' : ''}>${D.esc(sortLabels.popular)}</option>
                <option value="priceAsc" ${state.sortBy === 'priceAsc' ? 'selected' : ''}>${D.esc(sortLabels.priceAsc)}</option>
                <option value="priceDesc" ${state.sortBy === 'priceDesc' ? 'selected' : ''}>${D.esc(sortLabels.priceDesc)}</option>
                <option value="topChase" ${state.sortBy === 'topChase' ? 'selected' : ''}>${D.esc(sortLabels.topChase)}</option>
              </select>
            </div>
          </div>

          <div class="filter-unified home-filter-bar">
            <div class="cat-strip" role="tablist" aria-label="TCG Categories">
              <button type="button" class="cat-chip ${state.catFilter === 'all' ? 'active' : ''}" role="tab" aria-selected="${state.catFilter === 'all'}" data-home-cat="all">${IP_ICONS.all}<span>${I.t(state.lang, 'catAll')}</span></button>
              <button type="button" class="cat-chip ${state.catFilter === 'pkm' ? 'active' : ''}" role="tab" aria-selected="${state.catFilter === 'pkm'}" data-home-cat="pkm">${IP_ICONS.pkm}<span>Pokémon</span></button>
              <button type="button" class="cat-chip ${state.catFilter === 'op' ? 'active' : ''}" role="tab" aria-selected="${state.catFilter === 'op'}" data-home-cat="op">${IP_ICONS.op}<span>One Piece</span></button>
            </div>
          </div>

          <div class="hot-packs-grid" id="home-packs-grid">${renderPackSlotsHtml(matchingPacks, state.site, state.lang)}</div>
        </section>
      </div>
      ${wide ? P.renderLiveRail(state) : ''}
    </div>

    <section class="home-sec collector-std-sec">
      <div class="sec-head"><div class="sec-title-wrap">${D.ICONS.shield}<h2>${I.t(state.lang, 'howTitle')}</h2></div></div>
      <div class="std-grid-3">
        ${howSteps.map(function (hs) {
          return `<article class="std-card ios-glass" data-no-i18n="1">
            <div>
              <div class="std-card-head"><span class="std-step-badge num">${D.esc(hs.num || '')}</span><h3>${D.esc(hs.title)}</h3></div>
              <p class="std-card-desc">${D.esc(hs.desc)}</p>
            </div>
            ${renderStdVisual(hs.kind)}
            <div class="std-foot-bar">
              <span class="std-foot-ico" aria-hidden="true">${D.ICONS[hs.footIcon] || D.ICONS.shield}</span>
              <div><strong>${D.esc(hs.footTitle || '')}</strong><span>${D.esc(hs.footSub || '')}</span></div>
            </div>
          </article>`;
        }).join('')}
      </div>
    </section>

    <section class="home-sec" style="margin-bottom:8px">
      <div class="sec-head" style="justify-content:flex-start;gap:14px">
        <div class="sec-title-wrap"><h2>${I.t(state.lang, 'faqTitle')}</h2></div>
        ${waUrl?`<a class="wa-support-link" href="${D.esc(waUrl)}" target="_blank" rel="noopener noreferrer">${D.ICONS.whatsapp}<span>${D.esc(cms.waLabel)}</span></a>`:''}
      </div>
      <div class="faq-cols-2">
        <div class="faq-col">${leftFaqs.map(function (f) { return renderFaqItem(f, state); }).join('')}</div>
        <div class="faq-col">${rightFaqs.map(function (f) { return renderFaqItem(f, state); }).join('')}</div>
      </div>
      <div style="display:flex;justify-content:center;margin-top:14px">
        <button type="button" class="vf-all" data-open-site-faq data-no-i18n="1">${D.esc(faqAllLabel)} ${D.ICONS.chev}</button>
      </div>
    </section>`;

    function bindPackGrid(root) {
      F.bindHover3D(root);
      root.querySelectorAll('[data-open-pack]').forEach(function (el) {
        const openIt = function () { P.openPackStage(el.getAttribute('data-open-pack'), state, refresh); };
        el.addEventListener('click', openIt); el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); } });
      });
    }
    bindPackGrid(mount);
    if (banners.length > 1) {
      const box = document.getElementById('home-carousel-box');
      const syncBannerSlide = function () {
        const idx = ((state.bannerIdx || 0) % banners.length + banners.length) % banners.length; state.bannerIdx = idx;
        box.querySelectorAll('[data-slide]').forEach(function (slide, i) { slide.inert = i !== idx; });
        box.querySelectorAll('.c-dot').forEach((dot, i) => dot.classList.toggle('active', i === idx));
        picker.value = idx + 1;
        picker.setAttribute('aria-valuetext', (idx + 1) + ' / ' + banners.length);
      };
      bannerTimer = setInterval(function () { if (!document.hidden && !document.documentElement.classList.contains('v-dialog-open') && state.view === 'home' && state.surface === 'player' && !box.matches(':focus-within') && !state.bannerPaused && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !document.querySelector('#pv-select-portal .pv-select-menu')) { state.bannerIdx = ((state.bannerIdx || 0) + 1) % banners.length; syncBannerSlide(); } }, 5200);
      if (box) { box.addEventListener('pointerenter', function () { state.bannerPaused = true; }); box.addEventListener('pointerleave', function () { state.bannerPaused = false; }); }
      const picker = box.querySelector('input[type="range"]');
      picker.addEventListener('input', function () {
        state.bannerIdx = Number(picker.value) - 1;
        syncBannerSlide();
      });
      const plates = box.querySelector('.banner-plates');
      let touchStart;
      plates.addEventListener('touchstart', e => {
        touchStart = e.touches.length === 1 ? e.touches[0] : null;
      }, {passive: true});
      plates.addEventListener('touchcancel', () => { touchStart = null; });
      plates.addEventListener('touchend', e => {
        const end = e.changedTouches[0], start = touchStart;
        touchStart = null;
        if (!start || start.identifier !== end.identifier) return;
        const dx = end.clientX - start.clientX;
        if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(end.clientY - start.clientY)) return;
        e.preventDefault(); // Keep a swipe from also opening the banner link.
        state.bannerIdx -= Math.sign(dx);
        syncBannerSlide();
      }, {passive: false});
    }
    mount.querySelectorAll('button[data-slide]').forEach(function (slide) {
      slide.addEventListener('click', function () { triggerBannerLink(banners[Number(slide.dataset.slide)], state, refresh); });
    });
    mount.querySelectorAll('[data-home-cat]').forEach(function (b) { b.addEventListener('click', function () { state.catFilter = b.getAttribute('data-home-cat'); renderHome(state, refresh); }); });
    const sortSel = document.getElementById('home-sort-sel');
    if (sortSel) sortSel.addEventListener('change', function (e) { state.sortBy = e.target.value; renderHome(state, refresh); });
    P.bindRailClicks(mount, state, refresh);
    mount.querySelectorAll('[data-jump-view]').forEach(function (b) { b.addEventListener('click', function () { state.view = b.getAttribute('data-jump-view'); window.scrollTo({ top: 0, behavior: 'smooth' }); refresh(); }); });
    mount.querySelectorAll('[data-admin-jump]').forEach(function (b) { b.addEventListener('click', function () { state.surface = 'admin'; state.adminView = b.getAttribute('data-admin-jump'); refresh(); }); });
    mount.querySelectorAll('[data-open-site-faq]').forEach(function (b) { b.addEventListener('click', function () { window.PV_VAULT_FAQ.open(state, 'site'); }); });
    mount.querySelectorAll('[data-faq-toggle]').forEach(b=>b.onclick=()=>{
      const key=b.dataset.faqToggle, open=!state.openFaqs[key];
      state.openFaqs[key]=open;
      b.setAttribute('aria-expanded',String(open));
      const answer=b.nextElementSibling;
      answer.inert=!open;answer.setAttribute('aria-hidden',String(!open));
    });
    if (window.PV_I18N_CONTENT) window.PV_I18N_CONTENT.localizePlayerDom(mount, state.lang);
    if (window.PV_SELECT) window.PV_SELECT.enhanceAll(mount);
    if (window.PV_LIVE_RAIL && window.PV_LIVE_RAIL.observeRail) window.PV_LIVE_RAIL.observeRail(mount, state);
  }
  return { renderHome, renderBannerSlide, buildWhatsAppUrl, stopBannerTimer, pushLiveOpenToDom, nextSyntheticDrop };
})();

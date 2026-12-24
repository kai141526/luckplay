// V10.8 NON-STICKY NATURAL-FLOW RIGHT RAIL (100% PURE-TCG TOP HITS + DOWNWARD-STREAMING LIVE PULLS + 3D SCREEN-POP)
window.PV_LIVE_RAIL = (function () {
  const D = window.PV_DATA;
  const I = window.PV_I18N;
  const SL = window.PV_SLAB;

  let trophyTimer;
  let liveFeedTimer = null;
  const feedInterval = 3600;
  let feedCounter = 0;

  function resolveDropSource(d, lang) {
    const p = D.PACKS.find(function (x) { return x.id === (d && d.packId); });
    if (!p) return {ok:false};
    const pTitle = D.packName ? D.packName(p, lang || 'en') : ((d && d.sourceTitle) || p.title);
    return { kind: 'pack', id: p.id, badge: 'PACK', title: pTitle, ok: p.published !== false };
  }

  function fmtAgo(sec, lang) {
    if (sec <= 0) {
      if (lang === 'zh-Hans') return '刚刚开出';
      if (lang === 'zh-Hant') return '剛剛開出';
      if (lang === 'th') return 'เมื่อกี้';
      return 'Just now';
    }
    if (lang === 'zh-Hans' || lang === 'zh-Hant') return sec + '秒前';
    if (lang === 'th') return sec + ' วินาทีที่แล้ว';
    return sec + 's ago';
  }

  function renderRailCardHtml(d, state, opts) {
    const o = opts || {};
    const src = resolveDropSource(d, state && state.lang);
    if (!src.ok) return '';
    const age = parseInt(d.agoSec ?? d.ago, 10) || 0;
    if (!d.pulledAtMs) d.pulledAtMs = Date.now() - age * 1000;
    const meta = ` · <span class="drop-time-tag" data-pulled-at="${d.pulledAtMs}">${fmtAgo(Math.round((Date.now() - d.pulledAtMs) / 1000), state.lang)}</span>`;
    return `<article class="catalog-tile live-pull" data-tier="${D.esc(d.tier || 'base')}" ${o.arriving ? 'data-arriving' : ''} data-drop-uid="${D.esc(d.id || d.title)}">
      <span class="catalog-flags">${SL.tierBadge(d.tier, state.lang)}</span>
      ${window.PV_VAULT_INSPECT.publicButton(d,state,'live-stage',`<span class="catalog-art" aria-hidden="true">${SL.renderPrizeArt(d, 'sz-grid')}</span>`)}
      <span class="catalog-name">${D.esc(PV_VAULT_UI.playerTitle(d,state.lang))}</span>
      <strong class="catalog-value num"><small class="fmv-label">FMV</small> ${D.fmtMoney(d.valRM, state.site).replace(/^RM /,'฿')}</strong>
      <span class="catalog-meta"><button type="button" data-rail-pack="${D.esc(src.id)}" class="catalog-source" data-no-i18n="1">${D.esc(src.title)} →</button>${meta}</span>
    </article>`;
  }

  function openRailDropTarget(el, state, refresh) {
    if (!el || !refresh) return;
    const packId = el.getAttribute('data-rail-pack');
    if (packId && window.PV_PACKS && D.PACKS.some(p=>p.id===packId && p.published!==false)) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.PV_PACKS.openPackStage(packId, state, refresh);
    }
  }

  function bindRailClicks(root, state, refresh) {
    if (!root) return;
    const trophy = root.querySelector('.trophy');
    clearInterval(trophyTimer);
    if (trophy) {
      const buttons = [...trophy.querySelectorAll('[data-rank]')];
      const slides = trophy.querySelectorAll('.trophy-prize');
      let active = 0;
      const select = index => {
        active = index; state.topRank = index;
        slides.forEach((slide, i) => { slide.hidden = i !== active; });
        buttons.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i === active)));
      };
      buttons.forEach((btn, i) => btn.addEventListener('click', () => select(i)));
      select(Math.min(state.topRank || 0,buttons.length - 1));
      if (window.innerWidth > 1120 && buttons.length > 1) trophyTimer = setInterval(() => {
        if (!document.hidden && state.view === 'home' && !document.documentElement.classList.contains('v-dialog-open') && !trophy.matches(':hover,:focus-within') &&
            !matchMedia('(prefers-reduced-motion: reduce)').matches) select((active + 1) % buttons.length);
      }, 5000);
    }
    for (const group of root.querySelectorAll('.trophy,.rail-section-live')) {
      group.addEventListener('click', e => {
        const button=e.target.closest('[data-card-preview]');
        if (button) {
          const snapshot = button.dataset.cardPreview;
          return window.PV_VAULT_INSPECT.inspect(button,state,{onClose(){
            if (button.isConnected) return;
            // A breakpoint change remounts the lobby while the viewer is open.
            const same = Array.from(root.querySelectorAll('[data-card-preview]')).find(el =>
              el.dataset.cardPreview === snapshot && el.getClientRects().length && !el.closest('[inert]'));
            (same || root.querySelector('[data-home-cat].active'))?.focus({preventScroll:true});
          }});
        }
        openRailDropTarget(e.target.closest('[data-rail-pack]'), state, refresh);
      });
    }
  }

  function liveDropsInnerHtml(state, count, start = 0) {
    const base = D.LIVE_OPENS.filter(drop => resolveDropSource(drop, state.lang).ok);
    if (!base.length) return '';
    return Array.from({ length: count || base.length }, (_, i) => {
      const index = start + i;
      const sample = base[index % base.length];
      const drop = index < base.length ? sample : {
        ...sample, id: sample.id + '-history-' + index, pulledAtMs: 0, agoSec: 6 + index * 9
      };
      return renderRailCardHtml(drop, state);
    }).join('');
  }

  function renderTrophy(state) {
    const tops = D.TOP_OPENS.filter(d => D.PACKS.some(p => p.id === d.packId && p.published !== false))
      .sort((a, b) => b.valRM - a.valRM).slice(0, 3);
    if (!tops.length) return '';
    const open = I.pick(state.lang, {en:'Open', th:'เปิดซอง', 'zh-Hans':'开启', 'zh-Hant':'開啟'});
    return `<section class="rail-section trophy">
      <header class="rail-sec-head"><h2 class="rail-sec-title">${I.t(state.lang, 'topOpens')}</h2>
        <div class="trophy-ranks">${tops.map((_, i) =>
          `<button type="button" data-rank="${i+1}" aria-pressed="${i === 0}">#${i+1}</button>`).join('')}</div>
      </header>
      ${tops.map((d, i) => {
        const src = resolveDropSource(d, state.lang);
        return `<article class="trophy-prize" data-tier="${D.esc(d.tier)}" ${i ? 'hidden' : ''}>
          ${window.PV_VAULT_INSPECT.publicButton(d,state,'trophy-stage',`<span class="catalog-art" aria-hidden="true">${SL.renderPrizeArt(d, 'sz-grid')}</span>`)}
          <div class="catalog-flags"><b class="rail-rank">#${i+1}</b>${SL.tierBadge(d.tier, state.lang)}</div>
          <strong class="catalog-name">${D.esc(PV_VAULT_UI.playerTitle(d,state.lang))}</strong>
          <span class="catalog-value num"><small class="fmv-label">FMV</small> ${D.fmtMoney(d.valRM, state.site).replace(/^RM /,'฿')}</span>
          <button type="button" class="trophy-open" data-rail-pack="${D.esc(src.id)}">${open} <span data-no-i18n="1">${D.esc(src.title)}</span> →</button>
        </article>`;
      }).join('')}
    </section>`;
  }

  function renderLiveRail(state, opts) {
    return `<div class="live-rail-track"><aside class="live-rail" data-live-rail="1">
      ${renderTrophy(state)}
      <div class="rail-section rail-section-live">
        <div class="rail-sec-head">
          <span class="rail-sec-title"><span class="live-pulse-dot"></span><span>${I.t(state.lang, 'liveOpens')}</span></span>
        </div>
        <div class="live-window"><div class="rail-rows" data-live-opens-list="1">${liveDropsInnerHtml(state, opts?.maxLive)}</div></div>
      </div>
    </aside></div>`;
  }

  function syncRailClip(root, state) {
    const list = root?.querySelector('[data-live-opens-list]');
    if (!list?.firstElementChild?.offsetHeight) return;
    const height = list.parentElement.clientHeight;
    // During entry the whole list starts one card higher. Keep that much overflow.
    const target = height + list.firstElementChild.offsetHeight + parseFloat(getComputedStyle(list).rowGap);
    while (list.offsetHeight < target) {
      const count = Math.ceil((target - list.offsetHeight) / list.firstElementChild.offsetHeight);
      const html = liveDropsInnerHtml(state, count, list.childElementCount);
      if (!html) break;
      const fragment = document.createRange().createContextualFragment(html);
      for (const tile of fragment.children) window.PV_I18N_CONTENT.localizePlayerDom(tile, state.lang);
      list.append(fragment);
    }
    for (const tile of Array.from(list.children)) {
      if (tile.offsetTop >= target) tile.remove();
      else {
        const clipped = tile.offsetTop >= height;
        tile.inert = clipped;
        for (const button of tile.querySelectorAll('button')) {
          button.tabIndex = button.getBoundingClientRect().bottom > list.parentElement.getBoundingClientRect().bottom ? -1 : 0;
        }
      }
    }
  }

  function pushLiveOpenToDom(newDrop, state) {
    const list = document.querySelector('[data-live-opens-list]');
    if (!list?.closest('[data-live-rail]')?.offsetHeight) return;
    list.querySelector('[data-arriving]')?.removeAttribute('data-arriving');
    list.insertAdjacentHTML('afterbegin', renderRailCardHtml(newDrop, state, { arriving: true }));
    window.PV_I18N_CONTENT.localizePlayerDom(list.firstElementChild, state.lang);
    for (const time of list.querySelectorAll('[data-pulled-at]')) {
      time.textContent = fmtAgo(Math.round((Date.now() - Number(time.dataset.pulledAt)) / 1000), state.lang);
    }
    syncRailClip(document, state);
    if (list.children[1] && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      list.animate([{ transform: 'translateY(-' + list.children[1].offsetTop + 'px)' }, { transform: 'none' }],
        { duration: 440, easing: 'cubic-bezier(.22,.68,.2,1)' });
    }
  }

  function nextSyntheticDrop(state) {
    const sampleUsers = ['u_9f2a', 'u_4b81', 'u_7c14', 'u_2m90', 'u_6k31', 'u_5p18', 'u_8x04'];
    const packs = D.PACKS.filter(pack => pack.published !== false);
    let mp, pool;
    for (let i = 0; i < packs.length; i++) {
      mp = packs[(feedCounter + i) % packs.length];
      pool = D.getPoolForPack(mp.id).filter(row => row._w1e8 > 0);
      if (pool.length) break;
    }
    if (!pool?.length) return null;
    feedCounter += 1;
    const grails = pool.filter(row => row.tier === 'chase' && row.gradeEntity);
    const big = pool.filter(row => row.tier === 'chase' || row.tier === 'epic');
    const preferred = feedCounter === 1 && grails.length ? grails : feedCounter % 3 ? big : [];
    const candidates = preferred.length ? preferred : pool;
    const pick = candidates[(feedCounter * 3 + 1) % candidates.length];
    const drop = {
      id: 'lv-auto-' + Date.now() + '-' + feedCounter,
      ...window.PV_CARD_BACK.snapshot(pick),
      title: pick.title,
      skuId: pick.id, sku: pick.sku, cardIp: window.PV_CARD_BACK.ipFor(pick, mp),
      gradeEntity: pick.gradeEntity, gradeScore: pick.gradeScore, ...window.PV_HOLDER_PHOTO.fields(pick),
      condition: pick.condition, year: pick.year, setCode: pick.setCode, cardRarity: pick.cardRarity,
      valRM: pick.valRM,
      tier: pick.tier,
      ago: 'Just now',
      agoSec: 0,
      user: sampleUsers[feedCounter % sampleUsers.length],
      rawArt: pick.rawArt,
      img: pick.img,
      sourceKind: 'pack',
      packId: mp.id,
      sourceTitle: mp.title
    };
    D.LIVE_OPENS.unshift(drop);
    if (D.LIVE_OPENS.length > 12) D.LIVE_OPENS.length = 12;
    pushLiveOpenToDom(drop, state);
    return drop;
  }

  function stopLiveFeedTicker() {
    clearInterval(trophyTimer);
    if (liveFeedTimer) { clearInterval(liveFeedTimer); liveFeedTimer = null; }
  }

  function railPaused(state) {
    return state.view !== 'home' || document.documentElement.classList.contains('v-dialog-open') || document.querySelector('.live-window:is(:focus-within,:hover)') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function startLiveFeedTicker(state) {
    if (window.innerWidth <= 1120) { stopLiveFeedTicker(); return; }
    if (liveFeedTimer) return;
    liveFeedTimer = setInterval(function () {
      if (document.hidden || window.innerWidth <= 1120 || state.surface !== 'player' || state.spoilerHold || railPaused(state)) return;
      nextSyntheticDrop(state);
    }, feedInterval);
  }

  function observeRail(mount, state) {
    if (state && state._homeRailRO) { state._homeRailRO.disconnect(); state._homeRailRO = null; }
    if (!mount || window.innerWidth <= 1120 || !mount.querySelector('[data-live-rail]')) return;
    const doSync = function () { syncRailClip(mount, state); };
    doSync();
    const mainCol = mount.querySelector('.lobby-main-col');
    if (mainCol && typeof ResizeObserver === 'function' && state) {
      state._homeRailRO = new ResizeObserver(doSync);
      state._homeRailRO.observe(mainCol);
      state._homeRailRO.observe(mount.querySelector('.live-window'));
    }
  }

  return { renderTrophy, renderRailCardHtml, openRailDropTarget, bindRailClicks, liveDropsInnerHtml, renderLiveRail, syncRailClip, observeRail, pushLiveOpenToDom, nextSyntheticDrop, startLiveFeedTicker, stopLiveFeedTicker };
})();

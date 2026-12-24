// V11.0 FLAGSHIP 3D COLLECTOR FOIL SHOWCASE PHYSICS & SILHOUETTE-MASKED OPTICAL FX
window.PV_FOIL_3D_FX = (function () {
  'use strict';
  const COEFF = [[280, 30], [280, 30], [260, 23], [480, 32]];
  const TIER_GAIN = { t1: 0.38, t2: 0.54, t3: 0.72, t4: 0.86, t5: 0.98 };
  const MAT_RULES = [['gold', /sahara|wano|sunny|gold|bullion|amber|champagne|solar/], ['obsidian', /monaco|obsidian|elbaf|carbon|onyx/], ['ruby', /kyoto|cherish|yonko|ruby|crimson|bordeaux|corsa|boss/], ['sapphire', /glacier|aegean|lunar|strawhat|grandline|marineford|egghead|sapphire|lapis|sky/], ['emerald', /verona|poneglyph|emerald|mint|tourmaline/], ['amethyst', /shibuya|devilfruit|amethyst|opal|prism|holo/]];
  const alphaCache = Object.create(null), controllers = new Set();
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v), clamp01 = v => clamp(v, 0, 1);

  function resolveMaterial(skin) {
    const id = String((skin && (skin.seriesId || skin.id)) || '').toLowerCase();
    const tier = String((skin && skin.tier) || '').toLowerCase();
    const hit = (tier === 't1' && !/aegean|strawhat|sunny/.test(id)) ? null : MAT_RULES.find(function (r) { return r[1].test(id); });
    return { mat: hit ? hit[0] : 'satin', gain: TIER_GAIN[tier] || (skin && skin.is3dAsset ? 0.62 : 0.45) };
  }

  function renderShowcasePack(pack, skin, bgUrl, layers, opts) {
    const o = opts || {}, D = window.PV_DATA, esc = D ? D.esc : function (s) { return String(s || ''); };
    const isPhoto = !!(pack.customCoverUrl || (skin && (skin.is3dAsset || skin.isCustom || skin.imageUrl || skin.coverUrl)));
    const isCustom = !!(pack.customCoverUrl || (skin && skin.isCustom)), m = resolveMaterial(skin);
    const layersHtml = layers && layers.length ? `<div class="fx-prize-plane"><div class="foil-layers-stage">${layers.map(function (e) {
      const ly = e.ly, i = e.origIdx;
      return `<div class="foil-prize-layer" data-layer-idx="${i}" style="left:${ly.x}%;top:${ly.y}%;z-index:${ly.z || (i + 1)};transform:translate(-50%,-50%) rotate(${ly.rot || 0}deg) scale(${ly.scale || 1})"><img src="${esc(ly.img)}" alt="" draggable="false"></div>`;
    }).join('')}</div></div>` : '';
    const cls = `foil-pouch-card fx-pack ${isPhoto ? 'is-3d-cover' : ''} ${o.cls || ''}`;
    return `<div class="${cls}" data-tilt-card="pack" data-fx-mat="${m.mat}" data-fx-custom="${isCustom ? '1' : '0'}" style="--finish-gain:${m.gain}" aria-hidden="true" ${o.packAttr ? `data-open-pack="${esc(pack.id)}"` : ''}>
      <div class="fx-ground"></div>
      <div class="fx-camera"><div class="fx-body">
        <i class="fx-edge fx-mask"></i><i class="fx-edge fx-mask"></i><i class="fx-edge fx-mask"></i><i class="fx-edge fx-mask"></i>
        <div class="fx-face"><img class="foil-base-img" src="${esc(bgUrl)}" alt="" draggable="false"><div class="fx-film fx-mask"><i class="fx-shade"></i><i class="fx-grain"></i><i class="fx-softbox"></i><i class="fx-rim-sheen"></i></div></div>
        ${layersHtml}
      </div></div>
    </div>`;
  }

  function hasPouchAlpha(img, url) {
    if (alphaCache[url] !== undefined) return alphaCache[url];
    try {
      const w = 64, h = Math.max(32, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data, rows = [0.12, 0.30, 0.50, 0.70, 0.88];
      let hasOuterAlpha = false, minSpan = w, maxSpan = 0;
      for (let i = 0; i < rows.length; i++) {
        const y = Math.min(h - 1, Math.floor(rows[i] * h));
        let first = -1, last = -1;
        for (let x = 0; x < w; x++) {
          const a = data[(y * w + x) * 4 + 3];
          if (a < 24) hasOuterAlpha = true;
          if (a >= 128) { if (first < 0) first = x; last = x; }
        }
        if (first >= 0) { const sp = last - first; if (sp < minSpan) minSpan = sp; if (sp > maxSpan) maxSpan = sp; }
      }
      return (alphaCache[url] = hasOuterAlpha && maxSpan > 12 && (maxSpan - minSpan >= 1 || minSpan < w - 3));
    } catch (_) { return (alphaCache[url] = false); }
  }

  function hydrateMask(card) {
    const img = card.querySelector('.foil-base-img');
    if (!img) return;
    const apply = function () {
      if (!img.complete || !img.naturalWidth) return;
      let href = '';
      try {
        const u = new URL(img.currentSrc || img.src, document.baseURI);
        // A sibling file can render as an image, but Chromium treats it as an opaque origin for CSS masks.
        // Keep the original pack visible. Inlined and served assets still get the complete optics.
        if (u.protocol === 'file:') return;
        if (!((u.origin === location.origin && u.protocol === location.protocol) || u.protocol === 'blob:' || /^data:image\/(?:png|webp|jpeg);base64,/i.test(u.href))) return;
        href = u.href;
      } catch (_) { return; }
      if (card.dataset.fxCustom === '1' && !hasPouchAlpha(img, href)) { card.dataset.optics = 'photo'; return; }
      card.style.setProperty('--foil-mask', 'url(' + JSON.stringify(href) + ')');
      card.dataset.optics = 'ready';
    };
    if (img.complete && img.naturalWidth) apply();
    else img.addEventListener('load', apply, { once: true });
  }

  function advanceSpring(s, dtSec) {
    const dt = Math.min(1 / 30, Math.max(0, dtSec)), steps = Math.max(1, Math.ceil(dt * 120)), d = dt / steps;
    let moving = false;
    for (let j = 0; j < 4; j++) {
      const k = COEFF[j][0], c = COEFF[j][1];
      for (let i = 0; i < steps; i++) { s.v[j] += (k * (s.t[j] - s.x[j]) - c * s.v[j]) * d; s.x[j] += s.v[j] * d; }
      if (Math.abs(s.t[j] - s.x[j]) < 0.001 && Math.abs(s.v[j]) < 0.012) { s.x[j] = s.t[j]; s.v[j] = 0; }
      else moving = true;
    }
    return moving;
  }

  function paintCard(s) {
    const x = s.x[0], y = s.x[1], h = s.x[2], p = s.x[3];
    const hc = clamp01(h), pc = clamp01(p), mag = clamp01(Math.hypot(x, y) / Math.SQRT2), st = s.el.style;
    st.setProperty('--px', x.toFixed(4)); st.setProperty('--py', y.toFixed(4));
    st.setProperty('--hover', hc.toFixed(4)); st.setProperty('--press', pc.toFixed(4));
    st.setProperty('--tilt-mag', mag.toFixed(4)); st.setProperty('--sweep', s.sweep.toFixed(4));
    st.setProperty('--rx', (-1.5 * (1 - hc) - 13.5 * y + 2.5 * p).toFixed(3) + 'deg');
    st.setProperty('--ry', (2.5 * (1 - hc) + 15.5 * x - 2.0 * p).toFixed(3) + 'deg');
    st.setProperty('--lift', (18 * h - 8 * p).toFixed(3) + 'px'); st.setProperty('--rise', (-6 * h + 2.5 * p).toFixed(3) + 'px');
    st.setProperty('--zoom', (1 + 0.032 * h - 0.014 * p).toFixed(4));
    st.setProperty('--shx', (3 + 6 * h - 10 * x).toFixed(3) + 'px'); st.setProperty('--shy', (1 + 3 * h - 3 * y).toFixed(3) + 'px');
  }

  // A stage unit only reflects the pointer. The paid CTA owns the draw action.
  const boundFanUnits = new WeakSet();
  function bindStageFan(rootEl) {
    const units = rootEl.querySelectorAll('#stage-pack-fan .pvs-fan-unit');
    if (!units.length) return;
    const motion = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    units.forEach(function (unit) {
      if (boundFanUnits.has(unit)) return;
      boundFanUnits.add(unit);
      const card = unit.querySelector('.foil-pouch-card');
      if (!card) return;
      // The gallery's stronger tilt would otherwise also bind to a single pack.
      card.dataset.tiltCard = 'none';
      hydrateMask(card);
      unit.addEventListener('pointermove', function (event) {
        if (!motion.matches || event.pointerType === 'touch') return;
        const rect = unit.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = clamp01((event.clientX - rect.left) / rect.width);
        const y = clamp01((event.clientY - rect.top) / rect.height);
        unit.style.setProperty('--fan-pitch', (0.5 - y) * 8 + 'deg');
        unit.style.setProperty('--fan-yaw', (x - 0.5) * 10 + 'deg');
        unit.style.setProperty('--fan-sheen', (1 - x) * 100 + '%');
      });
      function reset() {
        unit.style.removeProperty('--fan-pitch');
        unit.style.removeProperty('--fan-yaw');
        unit.style.removeProperty('--fan-sheen');
      }
      unit.addEventListener('pointerleave', reset);
      unit.addEventListener('pointercancel', reset);
    });
  }

  function bind(rootEl) {
    if (!rootEl) return null;
    bindStageFan(rootEl);
    controllers.forEach(function (c) { if (!c.root.isConnected) c.destroy(); });
    const cards = Array.from(rootEl.querySelectorAll('.fx-pack[data-tilt-card="pack"]')).filter(function (el) {
      return !el.closest('.pvs-fan, .std-fan-trio, [data-tilt-card="none"]');
    });
    if (!cards.length) return null;
    controllers.forEach(function (c) {
      if (c.root === rootEl || rootEl.contains(c.root) || c.root.contains(rootEl)) c.destroy();
    });
    const mqR = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    const mqT = window.matchMedia && window.matchMedia('(hover: none)');
    const isReduced = () => !!(mqR && mqR.matches), isTouch = () => !!(mqT && mqT.matches);
    const states = [], active = new Set(), visible = new Set();
    let rafId = 0, lastTs = 0, scrollDirty = false, scrollOn = false, dead = false;
    const ac = typeof AbortController === 'function' ? new AbortController() : null, sig = ac ? { signal: ac.signal } : undefined;

    function wake() { if (!dead && !rafId && !isReduced()) rafId = requestAnimationFrame(tick); }
    function onScroll() { scrollDirty = true; wake(); }
    function syncScroll() {
      const need = !dead && !document.hidden && isTouch() && !isReduced() && visible.size > 0;
      if (need === scrollOn) return;
      scrollOn = need;
      window[need ? 'addEventListener' : 'removeEventListener']('scroll', onScroll, need ? { passive: true } : false);
    }
    function resetAll() {
      states.forEach(function (s) {
        s.pending = null; s.pid = -1; s.t.fill(0); s.sweep = 0;
        if (isReduced()) { s.x.fill(0); s.v.fill(0); paintCard(s); active.delete(s); } else active.add(s);
      });
      if (!isReduced() && active.size) wake();
    }
    function tick(ts) {
      rafId = 0;
      if (dead || !rootEl.isConnected) { destroy(); return; }
      const dt = lastTs ? (ts - lastTs) / 1000 : 1 / 60; lastTs = ts;
      const toRead = [], rects = new Map();
      active.forEach(function (s) { if (s.pending) toRead.push(s); });
      const sweepList = (scrollDirty && isTouch() && !isReduced()) ? Array.from(visible) : [];
      scrollDirty = false;
      toRead.forEach(function (s) { rects.set(s, s.el.getBoundingClientRect()); });
      sweepList.forEach(function (s) { if (!rects.has(s)) rects.set(s, s.el.getBoundingClientRect()); });
      toRead.forEach(function (s) {
        const r = rects.get(s);
        if (r && r.width > 0 && r.height > 0 && s.pending) {
          s.t[0] = clamp(((s.pending.x - r.left) / r.width) * 2 - 1, -1, 1);
          s.t[1] = clamp(((s.pending.y - r.top) / r.height) * 2 - 1, -1, 1);
        }
        s.pending = null;
      });
      if (sweepList.length) {
        const H = window.innerHeight || 800;
        sweepList.forEach(function (s) {
          const r = rects.get(s);
          if (!r || !r.height) return;
          s.sweep = clamp((H - 2 * r.top - r.height) / (H + r.height), -1, 1);
          s.el.style.setProperty('--sweep', s.sweep.toFixed(4));
        });
      }
      active.forEach(function (s) { if (!advanceSpring(s, dt)) active.delete(s); paintCard(s); });
      if (active.size > 0 || scrollDirty) rafId = requestAnimationFrame(tick); else lastTs = 0;
    }

    const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        const s = en.target._pvFxState;
        if (!s) return;
        if (en.isIntersecting) visible.add(s);
        else { visible.delete(s); if (s.sweep) { s.sweep = 0; s.el.style.setProperty('--sweep', '0'); } }
      });
      syncScroll();
      if (visible.size && isTouch() && !isReduced()) { scrollDirty = true; wake(); }
    }, { threshold: 0.01 }) : null;

    cards.forEach(function (el) {
      hydrateMask(el);
      const s = { el: el, x: [0, 0, 0, 0], v: [0, 0, 0, 0], t: [0, 0, 0, 0], pending: null, pid: -1, sweep: 0 };
      el._pvFxState = s; states.push(s);
      const slot = el.closest('.pack-slot') || el;
      const onPtr = function (e) { if (e.pointerType !== 'touch' && !isTouch() && !isReduced()) { s.pending = { x: e.clientX, y: e.clientY }; s.t[2] = 1; active.add(s); wake(); } };
      slot.addEventListener('pointerenter', onPtr, sig);
      slot.addEventListener('pointermove', onPtr, sig);
      slot.addEventListener('pointerdown', function (e) { if (e.button === 0 && !isReduced()) { s.pid = e.pointerId; s.t[3] = 1; active.add(s); wake(); } }, sig);
      slot.addEventListener('pointerleave', function () { s.pending = null; s.t.fill(0); active.add(s); wake(); }, sig);
      if (io) io.observe(el);
    });

    const onUp = function (e) { states.forEach(function (s) { if (s.pid === e.pointerId) { s.pid = -1; s.t[3] = 0; active.add(s); wake(); } }); };
    const onVis = function () { if (document.hidden) resetAll(); syncScroll(); };
    window.addEventListener('pointerup', onUp, sig); window.addEventListener('pointercancel', onUp, sig);
    window.addEventListener('blur', resetAll, sig); document.addEventListener('visibilitychange', onVis, sig);
    if (mqR && mqR.addEventListener) mqR.addEventListener('change', function () { resetAll(); syncScroll(); }, sig);
    if (mqT && mqT.addEventListener) mqT.addEventListener('change', syncScroll, sig);

    function destroy() {
      if (dead) return;
      dead = true;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (scrollOn) { window.removeEventListener('scroll', onScroll); scrollOn = false; }
      if (io) io.disconnect();
      if (ac) ac.abort();
      else { window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); window.removeEventListener('blur', resetAll); document.removeEventListener('visibilitychange', onVis); }
      active.clear(); visible.clear(); controllers.delete(ctrl);
    }
    const ctrl = { root: rootEl, destroy: destroy };
    controllers.add(ctrl);
    return ctrl;
  }

  const api = { bind: bind, mount: bind, unmount: function () { controllers.forEach(function (c) { c.destroy(); }); }, resolveMaterial: resolveMaterial, renderShowcasePack: renderShowcasePack };
  window.PV_FOIL_FX = api;
  return api;
})();

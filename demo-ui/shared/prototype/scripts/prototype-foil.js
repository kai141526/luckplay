// PROCEDURAL PBR COLLECTOR FOIL GENERATOR (Dual-Resolution Lazy Cache: 80x116 Swatches & 240x348 Full Pouches)
window.PV_FOIL = (function () {
  const CAT = window.PV_FOIL_CATALOG;
  const FOIL_SKINS = CAT ? CAT.SKINS : [];
  const fullCache = {};
  const swatchCache = {};
  const geomCache = {};
  const CUSTOM_KEY = 'luckplay_custom_foil_templates_v1';
  const retainedCustom = {};
  let fallbackCustom = null;

  function getF3() { return window.PV_FOIL_3D || null; }
  function loadFallbackCustom() {
    if (fallbackCustom) return fallbackCustom;
    try { const raw = window.localStorage && localStorage.getItem(CUSTOM_KEY); fallbackCustom = raw ? JSON.parse(raw) : []; } catch (_) { fallbackCustom = []; }
    if (!Array.isArray(fallbackCustom)) fallbackCustom = [];
    return fallbackCustom;
  }
  function saveFallbackCustom(list) {
    fallbackCustom = list;
    if (window.localStorage) localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
  }
  function getCustomTemplates() {
    const F3 = getF3();
    if (F3 && typeof F3.getCustomTemplates === 'function') return F3.getCustomTemplates() || [];
    if (F3 && Array.isArray(F3.CUSTOM_SKINS)) return F3.CUSTOM_SKINS;
    return loadFallbackCustom();
  }
  function addCustomTemplate(tpl) {
    const F3 = getF3();
    const item = Object.assign({ id: 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6), family: 'custom', isCustom: true, lightInk: false }, tpl);
    if (!item.zhName) item.zhName = item.name || '自定义模板';
    if (!item.name) item.name = item.zhName;
    if (!item.thumbUrl) item.thumbUrl = item.imageUrl;
    if (F3 && typeof F3.addCustomTemplate === 'function') {
      const saved = F3.addCustomTemplate(item);
      return (saved && saved.id) ? saved : item;
    }
    const list = [item].concat(loadFallbackCustom().filter(function (x) { return x.id !== item.id; }));
    saveFallbackCustom(list);
    return item;
  }
  function removeCustomTemplate(id) {
    const cur = getCustomTemplates().find(function (x) { return x.id === id; }) || null;
    if (cur) retainedCustom[id] = cur;
    const F3 = getF3();
    if (F3 && typeof F3.removeCustomTemplate === 'function') { F3.removeCustomTemplate(id); return cur; }
    if (F3 && typeof F3.deleteCustomTemplate === 'function') { F3.deleteCustomTemplate(id); return cur; }
    saveFallbackCustom(loadFallbackCustom().filter(function (x) { return x.id !== id; }));
    return cur;
  }
  function get3dSkins() {
    const F3 = getF3();
    if (!F3) return [];
    if (typeof F3.get3dSkins === 'function') return F3.get3dSkins() || [];
    if (Array.isArray(F3.SKINS_3D)) return F3.SKINS_3D;
    if (Array.isArray(F3.SKINS)) return F3.SKINS;
    return [];
  }
  function resolveSkin(skinId) {
    const F3 = getF3();
    if (F3 && typeof F3.resolveAnySkin === 'function') {
      const hit = F3.resolveAnySkin(skinId);
      if (hit) return hit;
    }
    const custom = getCustomTemplates().find(function (s) { return s.id === skinId; }) || retainedCustom[skinId];
    if (custom) return custom;
    const d3 = get3dSkins().find(function (s) { return s.id === skinId; });
    if (d3) return d3;
    return CAT ? CAT.resolveSkin(skinId) : (FOIL_SKINS[0] || { id: 'lux-obsidian-24k', pattern: 'brushed', c1: [160, 170, 185], c2: [70, 80, 95], c3: [235, 240, 248], lightInk: false });
  }
  function getAllFamilies() {
    const F3 = getF3();
    const base = (F3 && Array.isArray(F3.FAMILIES) && F3.FAMILIES.length)
      ? F3.FAMILIES.slice()
      : [{ id: '3d-pkm', name: '3D Studio · Pokémon', zh: '3D 典藏 · 宝可梦' }, { id: '3d-op', name: '3D Studio · One Piece', zh: '3D 典藏 · 海贼王' }];
    if (!base.some(function (f) { return f.id === 'custom'; })) base.push({ id: 'custom', name: 'Custom Uploads', zh: '自定义上传' });
    return base.concat(CAT ? CAT.FAMILIES : []);
  }
  function getAllSkins() {
    const seen = {}, out = [];
    const push = function (arr) { (arr || []).forEach(function (s) { if (s && s.id && !seen[s.id]) { seen[s.id] = 1; out.push(s); } }); };
    push(get3dSkins());
    push(getCustomTemplates());
    push(FOIL_SKINS);
    return out;
  }

  function getFoilGeom(W, H) {
    const k = W + 'x' + H;
    if (geomCache[k]) return geomCache[k];
    const hg = new Float32Array((W + 2) * (H + 2));
    for (let y = 0; y <= H + 1; y++) {
      const v = y / H;
      for (let x = 0; x <= W + 1; x++) hg[y * (W + 2) + x] = foilHeight(x / W, v);
    }
    const n = W * H, df = new Float32Array(n), sh = new Float32Array(n), eg = new Float32Array(n), sp = new Float32Array(n);
    const L1x = -0.26, L1y = -0.72, L1z = 0.643, H1x = -0.14, H1y = -0.40, H1z = 0.905, H2x = 0.52, H2y = 0.16, H2z = 0.839, bumpScale = 3.75;
    for (let y = 0; y < H; y++) {
      const v = y / H, row = (y + 1) * (W + 2);
      for (let x = 0; x < W; x++) {
        const u = x / W, p = y * W + x;
        const dhdx = (hg[row + x + 2] - hg[row + x]) * (W * 0.5) * 0.014 * bumpScale;
        const dhdy = (hg[row + W + 2 + x + 1] - hg[row - (W + 2) + x + 1]) * (H * 0.5) * 0.014 * bumpScale;
        let nx = -dhdx, ny = -dhdy, nz = 1.0;
        const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx *= invLen; ny *= invLen; nz *= invLen;
        const grain = 0.968 + 0.064 * (((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1);
        const ndl = Math.max(0, nx * L1x + ny * L1y + nz * L1z);
        const ndh1 = Math.max(0, nx * H1x + ny * H1y + nz * H1z);
        const ndh2 = Math.max(0, nx * H2x + ny * H2y + nz * H2z);
        const envCoord = (u + nx * 0.42) * 0.72 + (v + ny * 0.42) * 0.48;
        df[p] = (0.24 + 0.88 * ndl) * (0.72 + 0.28 * nz) * grain;
        sh[p] = Math.pow(ndh1, 12) * 0.52 + Math.pow(ndh2, 10) * 0.32;
        eg[p] = Math.exp(-Math.pow((envCoord - 0.54) / 0.16, 2));
        sp[p] = Math.pow(ndh1, 62) + Math.pow(ndh2, 38) * 0.48;
      }
    }
    return (geomCache[k] = { df: df, sh: sh, eg: eg, sp: sp });
  }

  function canvasToCompactUrl(cv, q) {
    let url = '';
    try { url = cv.toDataURL('image/webp', q || 0.86); } catch (_) {}
    if (!url || url.indexOf('data:image/') !== 0) { try { url = cv.toDataURL('image/png'); } catch (_) { return ''; } }
    if (typeof Blob === 'function' && window.URL && window.URL.createObjectURL) {
      try {
        const parts = url.split(','), mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
        const bin = atob(parts[1]), arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return window.URL.createObjectURL(new Blob([arr], { type: mime }));
      } catch (_) {}
    }
    return url;
  }

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function smoothstep(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  }
  function mix(a, b, t) { return a + (b - a) * t; }
  function mixRgb(cA, cB, t) { return [mix(cA[0], cB[0], t), mix(cA[1], cB[1], t), mix(cA[2], cB[2], t)]; }

  function tracePouchPath(ctx, W, H) {
    const mx = W * 0.044, my = H * 0.020, wx = W * 0.074;
    ctx.beginPath();
    ctx.moveTo(mx * 0.5, my * 0.8);
    ctx.bezierCurveTo(W * 0.28, my * 1.5, W * 0.72, my * 1.5, W - mx * 0.5, my * 0.8);
    ctx.bezierCurveTo(W - wx * 0.94, H * 0.13, W - wx * 0.60, H * 0.32, W - wx * 0.56, H * 0.50);
    ctx.bezierCurveTo(W - wx * 0.60, H * 0.68, W - wx * 0.94, H * 0.87, W - mx * 0.5, H - my * 0.8);
    ctx.bezierCurveTo(W * 0.72, H - my * 1.5, W * 0.28, H - my * 1.5, mx * 0.5, H - my * 0.8);
    ctx.bezierCurveTo(wx * 0.94, H * 0.87, wx * 0.60, H * 0.68, wx * 0.56, H * 0.50);
    ctx.bezierCurveTo(wx * 0.60, H * 0.32, wx * 0.94, H * 0.13, mx * 0.5, my * 0.8);
    ctx.closePath();
  }

  function foilHeight(u, v) {
    const sealTop = smoothstep(0.038, 0.064, v);
    const sealBot = smoothstep(0.038, 0.064, 1 - v);
    const sideL = smoothstep(0.042, 0.165, u);
    const sideR = smoothstep(0.042, 0.165, 1 - u);
    const domeT = smoothstep(0.055, 0.19, v) * smoothstep(0.055, 0.19, 1 - v);
    const domeS = sideL * sideR;
    let h = 0.76 * Math.pow(domeT * domeS, 0.54);
    const inFin = (1 - sealTop) + (1 - sealBot);
    if (inFin > 0.01) h += inFin * 0.018 * Math.sin(u * 230);
    const topTube = Math.exp(-Math.pow((v - 0.098) / 0.019, 2)) * smoothstep(0.11, 0.26, u) * smoothstep(0.11, 0.26, 1 - u);
    const botTube = Math.exp(-Math.pow((v - 0.912) / 0.022, 2)) * smoothstep(0.11, 0.26, u) * smoothstep(0.11, 0.26, 1 - u);
    h += 0.145 * topTube + 0.085 * botTube;
    const flankL = Math.exp(-Math.pow((u - 0.112 + 0.012 * Math.sin(v * 7.5)) / 0.038, 2)) * sealTop * sealBot;
    const flankR = Math.exp(-Math.pow((u - 0.888 + 0.014 * Math.cos(v * 6.8)) / 0.040, 2)) * sealTop * sealBot;
    const foldWaveL = Math.sin((u - 0.08) * 95 + 1.3 * Math.sin(v * 13)) * 0.6 + Math.sin(v * 31 + u * 24) * 0.4;
    const foldWaveR = Math.sin((0.92 - u) * 92 + 1.4 * Math.cos(v * 11)) * 0.62 + Math.cos(v * 29 - u * 22) * 0.38;
    h += flankL * (0.095 + 0.082 * foldWaveL) + flankR * (0.105 + 0.088 * foldWaveR);
    const corners = [[0.045, 0.035, 1, 1], [0.955, 0.035, -1, 1], [0.045, 0.965, 1, -1], [0.955, 0.965, -1, -1]];
    for (let i = 0; i < 4; i++) {
      const dx = (u - corners[i][0]) * corners[i][2], dy = (v - corners[i][1]) * corners[i][3];
      if (dx > -0.02 && dy > -0.02 && dx < 0.30 && dy < 0.28) {
        const dist = Math.sqrt(dx * dx + dy * dy), ang = Math.atan2(dy, dx);
        h += 0.082 * Math.sin(ang * 8.0) * Math.exp(-dist * 6.8);
      }
    }
    const crk1 = Math.sin(u * 11.5 + v * 8.2 + 0.7 * Math.sin(u * 5 - v * 6));
    const crk2 = Math.cos(u * 23.0 - v * 17.5 + 0.5 * Math.cos(v * 12));
    return h + (0.022 * crk1 + 0.011 * crk2) * domeS * sealTop * sealBot;
  }

  function samplePatternColor(skin, u, v) {
    const cx = u - 0.5, cy = v - 0.48, r = Math.sqrt(cx * cx + cy * cy), ang = Math.atan2(cy, cx), p = skin.pattern;
    if (p === 'sunburst') return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.22 + smoothstep(0.30, 0.70, 0.5 + 0.5 * Math.cos(ang * 18)) * 0.78)), skin.c3, Math.exp(-r * 3.2) * 0.42);
    if (p === 'arcwave') {
      const w = u * 0.82 + v * 0.52 + 0.17 * Math.sin(v * 5.2 - u * 2.4);
      if (w < 0.44) return mixRgb(skin.c2, skin.c3, smoothstep(0.35, 0.44, w));
      if (w < 0.57) return mixRgb(skin.c3, [238, 244, 252], Math.sin(((w - 0.44) / 0.13) * Math.PI) * 0.35);
      return w < 0.93 ? mixRgb(skin.c1, skin.c3, smoothstep(0.87, 0.93, w)) : mixRgb(skin.c2, skin.c1, 0.35);
    }
    if (p === 'racing') { const dMid = Math.abs(u - 0.5), stripe = (dMid > 0.022 && dMid < 0.072) ? 0.92 : (dMid <= 0.012 ? 0.35 : 0); return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.35 + (1 - r * 0.95))), skin.c3, stripe); }
    if (p === 'webbing') { const dMid = Math.abs(u - 0.5); return dMid < 0.048 ? skin.c3 : (dMid < 0.118 ? skin.c2 : mixRgb(skin.c1, [240, 236, 224], 0.15 * (1 - r))); }
    if (p === 'split') { const seam = u + 0.06 * Math.sin(v * 6.2) - 0.5; return Math.abs(seam) < 0.024 ? skin.c3 : (seam < 0 ? mixRgb(skin.c1, skin.c3, 0.14 * (1 - v)) : mixRgb(skin.c2, skin.c3, 0.14 * v)); }
    if (p === 'sixband') {
      const bands = [[96, 196, 72], [246, 204, 34], [242, 132, 24], [222, 42, 52], [142, 62, 168], [34, 148, 226]];
      if (v > 0.34 && v < 0.64) return bands[Math.min(5, Math.max(0, Math.floor(((v - 0.34) / 0.30) * 6)))];
      return mixRgb(skin.c2, skin.c1, clamp01(0.4 + (1 - r * 0.8)));
    }
    if (p === 'reddot') {
      if (Math.sqrt(Math.pow(u - 0.5, 2) + Math.pow((v - 0.30) * 1.45, 2)) < 0.085) return skin.c3;
      return mixRgb(skin.c2, skin.c1, 0.45 + (0.5 + 0.5 * Math.sin(u * 240)) * 0.15);
    }
    if (p === 'grooves') { const rib = 0.5 + 0.5 * Math.cos(u * Math.PI * 22); return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.26 + rib * 0.74)), skin.c3, Math.pow(rib, 4) * 0.38); }
    if (p === 'fluted') { const fl = Math.abs(Math.sin(ang * 36 + r * 8)); return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.32 + fl * 0.68)), skin.c3, Math.pow(fl, 5) * 0.46); }
    if (p === 'quilted') {
      const d = Math.abs(((u * 7.5 + v * 10.5) % 1) - 0.5) + Math.abs(((u * 7.5 - v * 10.5 + 4) % 1) - 0.5);
      const seam = 1 - smoothstep(0.04, 0.14, Math.abs(d - 0.5)), pillow = clamp01(1.1 - r * 1.05) * (0.72 + 0.28 * (1 - seam));
      return mixRgb(mixRgb(skin.c2, skin.c1, pillow), skin.c3, seam * 0.45);
    }
    if (p === 'checker') return mixRgb(((Math.floor(u * 10) % 2) ^ (Math.floor(v * 14) % 2)) ? skin.c1 : skin.c2, skin.c3, (v > 0.28 && v < 0.32) ? 0.75 : 0.08);
    if (p === 'hazard') { const diag = (u * 1.2 - v * 0.85 + 3) % 0.22, band = ((v > 0.28 && v < 0.36) || (v > 0.75 && v < 0.82)) && diag < 0.11 ? 0.88 : 0; return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.36 + (1 - r * 0.85))), skin.c3, band); }
    if (p === 'carbon') { const wv = 0.5 + 0.5 * Math.sin(u * 130 + v * 130) * Math.cos(u * 65 - v * 65); return mixRgb(mixRgb(skin.c2, skin.c1, 0.25 + wv * 0.65), skin.c3, Math.abs(u + v * 0.55 - 0.78) < 0.032 ? 0.88 : 0); }
    if (p === 'halftone') {
      const gx = ((u * 18) % 1) - 0.5, gy = ((v * 26) % 1) - 0.5;
      const dot = Math.sqrt(gx * gx + gy * gy) < (0.14 + 0.22 * v) ? 0.65 : 0;
      return mixRgb(mixRgb(skin.c1, skin.c2, dot), skin.c3, Math.abs(v - 0.28 - u * 0.12) < 0.022 ? 0.85 : 0);
    }
    if (p === 'luxgold') {
      const diag = Math.abs((u - 0.5) * 1.35) + Math.abs((v - 0.5) * 0.9), fine = 0.5 + 0.5 * Math.sin((u + v) * 44);
      const frame = smoothstep(0.46, 0.51, diag) * (1 - smoothstep(0.53, 0.58, diag));
      return mixRgb(mixRgb(skin.c1, [42, 44, 54], clamp01(0.85 - r) * 0.55 + fine * 0.12), mixRgb(skin.c2, skin.c3, 1 - v * 0.6), clamp01(frame * 0.92 + smoothstep(0.88, 0.99, fine) * 0.18));
    }
    if (p === 'prism') {
      const s1 = (u * 2.4 + v * 1.5) % 1, s2 = (u * 1.6 - v * 2.1 + 3) % 1;
      const shard = clamp01(Math.abs(s1 - 0.5) * 1.2 + Math.abs(s2 - 0.5) * 0.8 - 0.25);
      const weave = 0.5 + 0.5 * Math.sin(u * 90 + v * 90) * Math.sin(u * 90 - v * 90);
      return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.25 + shard * 0.85)), skin.c3, shard * 0.28 + weave * 0.08);
    }
    if (p === 'silk') { const flow = 0.5 + 0.5 * Math.sin(u * 6.5 - v * 4.8 + 1.4 * Math.sin(v * 4.2 + u * 3.1)); return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.22 + flow * 0.78)), skin.c3, Math.pow(flow, 3) * 0.36); }
    if (p === 'holo') {
      const hueT = (u * 0.68 + v * 0.58 + 0.15 * Math.sin(u * 8 + v * 6)) % 1;
      return hueT < 0.33 ? mixRgb(skin.c1, skin.c2, hueT / 0.33) : (hueT < 0.66 ? mixRgb(skin.c2, skin.c3, (hueT - 0.33) / 0.33) : mixRgb(skin.c3, skin.c1, (hueT - 0.66) / 0.34));
    }
    const hair = 0.5 + 0.5 * Math.sin(v * 310 + 0.4 * Math.sin(u * 25)), sheen = Math.exp(-Math.pow((u * 0.8 + v * 0.5 - 0.62) / 0.28, 2));
    return mixRgb(mixRgb(skin.c2, skin.c1, clamp01(0.30 + sheen * 0.70)), skin.c3, hair * 0.14 + sheen * 0.24);
  }

  function renderFoilAtSize(skinId, W, H, cacheMap) {
    const raw = resolveSkin(skinId);
    const skin = (raw && raw.pattern && raw.c1) ? raw : (CAT ? CAT.resolveSkin('lux-obsidian-24k') : (FOIL_SKINS[0] || { id: 'default', pattern: 'brushed', c1: [160, 170, 185], c2: [70, 80, 95], c3: [235, 240, 248] }));
    if (cacheMap && cacheMap[skin.id]) return cacheMap[skin.id];

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const gm = getFoilGeom(W, H), df = gm.df, sh = gm.sh, eg = gm.eg, sp = gm.sp;
    const img = ctx.createImageData(W, H), d = img.data;
    const specCap = skin.lightInk ? 132 : 232, envW = skin.lightInk ? 0.14 : 0.24;

    for (let y = 0; y < H; y++) {
      const v = y / H, rowP = y * W;
      for (let x = 0; x < W; x++) {
        const p = rowP + x, base = samplePatternColor(skin, x / W, v);
        const mult = df[p] + sh[p] + eg[p] * envW, chromeSpec = sp[p] * specCap, idx = p * 4;
        d[idx] = Math.min(255, base[0] * mult + chromeSpec);
        d[idx + 1] = Math.min(255, base[1] * mult + chromeSpec);
        d[idx + 2] = Math.min(255, base[2] * mult + chromeSpec);
        d[idx + 3] = 255;
      }
    }

    const tmp = document.createElement('canvas');
    tmp.width = W; tmp.height = H;
    tmp.getContext('2d').putImageData(img, 0, 0);

    ctx.clearRect(0, 0, W, H);
    ctx.save();
    tracePouchPath(ctx, W, H);
    ctx.clip();
    ctx.drawImage(tmp, 0, 0);

    const topGrad = ctx.createLinearGradient(0, 0, 0, H);
    topGrad.addColorStop(0, 'rgba(255,255,255,0.32)');
    topGrad.addColorStop(0.034, 'rgba(0,0,0,0.30)');
    topGrad.addColorStop(0.054, 'rgba(255,255,255,0.16)');
    topGrad.addColorStop(0.14, 'rgba(255,255,255,0)');
    topGrad.addColorStop(0.94, 'rgba(0,0,0,0)');
    topGrad.addColorStop(0.968, 'rgba(0,0,0,0.32)');
    topGrad.addColorStop(1, 'rgba(255,255,255,0.24)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, W, H);

    tracePouchPath(ctx, W, H);
    ctx.lineWidth = W < 120 ? 1.2 : 2.0;
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.stroke();
    ctx.restore();

    if (!cacheMap) return cv;
    const url = canvasToCompactUrl(cv, 0.86);
    cacheMap[skin.id] = url;
    return url;
  }

  function getBaseFoilDataUrl(skinId) {
    const skin = resolveSkin(skinId);
    if (skin && (skin.is3dAsset || skin.isCustom || skin.imageUrl || skin.coverUrl)) return skin.imageUrl || skin.coverUrl || '';
    return renderFoilAtSize(skinId, 240, 348, fullCache);
  }
  function getSwatchFoilDataUrl(skinId) {
    const skin = resolveSkin(skinId);
    if (skin && (skin.is3dAsset || skin.isCustom || skin.imageUrl || skin.coverUrl)) return skin.thumbUrl || skin.imageUrl || skin.coverUrl || '';
    return renderFoilAtSize(skinId, 80, 116, swatchCache);
  }

  function getPresetLayers(items, mode) {
    if (String(mode) === '0' || mode === 0) return [];
    const src = (items || []).slice(0, 3);
    if (!src.length) return [];
    if (mode === '1' || src.length === 1) return [{ skuId: src[0].id, img: src[0].rawArt || src[0].img, x: 50, y: 60, scale: 1.06, rot: -2, z: 2 }];
    if (mode === '2' || src.length === 2) {
      return [
        { skuId: src[1].id, img: src[1].rawArt || src[1].img, x: 35, y: 62, scale: 0.86, rot: -11, z: 1 },
        { skuId: src[0].id, img: src[0].rawArt || src[0].img, x: 64, y: 60, scale: 0.96, rot: 8, z: 2 }
      ];
    }
    return [
      { skuId: src[1].id, img: src[1].rawArt || src[1].img, x: 28, y: 63, scale: 0.78, rot: -13, z: 1 },
      { skuId: src[2].id, img: src[2].rawArt || src[2].img, x: 72, y: 63, scale: 0.78, rot: 13, z: 2 },
      { skuId: src[0].id, img: src[0].rawArt || src[0].img, x: 50, y: 59, scale: 0.96, rot: 0, z: 3 }
    ];
  }

  function renderFullBleedPack(pack, opts) {
    const o = opts || {}, D = window.PV_DATA, esc = D ? D.esc : function (s) { return String(s || ''); };
    const headingTxt = String(pack.title || '').toUpperCase(), longCls = headingTxt.length >= 18 ? ' is-long' : '';
    const skin = resolveSkin(pack.foilSkin || 'lux-obsidian-24k');
    const isPhoto = !!(pack.customCoverUrl || (skin && (skin.is3dAsset || skin.isCustom || skin.imageUrl || skin.coverUrl)));
    const bgUrl = pack.customCoverUrl || getBaseFoilDataUrl(skin.id);
    const showT = o.showTitleOnCover === true && !o.hideTitle && !(pack.customCoverUrl && pack.customCoverHasTitle);
    const layers = (Array.isArray(pack.coverLayers) ? pack.coverLayers : [])
      .map(function (ly, origIdx) { return { ly: ly, origIdx: origIdx }; })
      .sort(function (a, b) { return (a.ly.z || (a.origIdx + 1)) - (b.ly.z || (b.origIdx + 1)); });
    if (o.showcase && !o.noTilt && !o.editable && !o.tearing && !showT && window.PV_FOIL_3D_FX && window.PV_FOIL_3D_FX.renderShowcasePack) {
      return window.PV_FOIL_3D_FX.renderShowcasePack(pack, skin, bgUrl, layers, o);
    }
    const cls = `foil-pouch-card ${isPhoto ? 'is-3d-cover' : ''} ${o.cls || ''} ${o.tearing ? 'is-tearing' : ''}`;
    return `<div class="${cls}" data-tilt-card="${o.noTilt ? 'none' : 'pack'}" ${o.packAttr ? `data-open-pack="${esc(pack.id)}"` : ''}>
      <div class="foil-pouch-inner">
        <img class="foil-base-img" src="${esc(bgUrl)}" alt="${esc(pack.title)}">
        ${showT ? `<div class="foil-title-lockup ${(!pack.customCoverUrl && skin.lightInk) ? 'ink-dark' : ''}"><span class="foil-pack-heading${longCls}" data-no-i18n="1">${esc(headingTxt)}</span></div>` : ''}
        <div class="foil-layers-stage" ${o.editable ? 'data-foil-drag-stage="1"' : ''}>
          ${layers.map(function (e) {
            const ly = e.ly, i = e.origIdx, sel = o.selectedLayerIdx === i;
            return `<div class="foil-prize-layer ${o.editable ? 'is-draggable' : ''} ${sel ? 'is-active-layer' : ''}" data-layer-idx="${i}" style="left:${ly.x}%;top:${ly.y}%;z-index:${ly.z || (i + 1)};transform:translate(-50%,-50%) rotate(${ly.rot || 0}deg) scale(${ly.scale || 1})"><img src="${esc(ly.img)}" alt="" draggable="false"></div>`;
          }).join('')}
        </div>
        <div class="foil-sheen-coat"></div>
        <div class="tilt-glare-wrap"><div class="tilt-glare"></div></div>
      </div>
    </div>`;
  }

  function bindHover3D(rootEl) {
    if (!rootEl) return;
    if (window.PV_FOIL_3D_FX && typeof window.PV_FOIL_3D_FX.bind === 'function') window.PV_FOIL_3D_FX.bind(rootEl);
    const noHover = window.matchMedia && window.matchMedia('(hover: none)').matches;
    rootEl.querySelectorAll('[data-tilt-card="pack"],[data-tilt-card="prize"]').forEach(function (card) {
      if (card.classList.contains('fx-pack') || card._pvTiltBound) return;
      card._pvTiltBound = true;
      if (noHover) return;
      const inRail = !!(card.closest && card.closest('.live-rail, .rail-section'));
      const maxDeg = card.getAttribute('data-tilt-card') === 'pack' ? 17.5 : (inRail ? 5 : 13.5);
      const glare = card.querySelector('.tilt-glare');
      card.addEventListener('pointermove', function (e) {
        const r = card.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        const ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
        card.style.transform = `perspective(1000px) rotateX(${(-ny * maxDeg).toFixed(2)}deg) rotateY(${(nx * maxDeg).toFixed(2)}deg) scale3d(1,1,1)`;
        if (glare) {
          const ang = (Math.atan2(ny, nx) * (180 / Math.PI) + 90).toFixed(1);
          const dist = Math.min(1, Math.sqrt(nx * nx + ny * ny));
          glare.style.opacity = (0.08 + dist * 0.18).toFixed(3);
          glare.style.transform = `translate(-50%, -50%) rotate(${ang}deg)`;
        }
      });
      const resetTilt = function () {
        card.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1,1,1)';
        if (glare) glare.style.opacity = '0';
      };
      card.addEventListener('pointerleave', resetTilt);
      card.addEventListener('pointercancel', resetTilt);
    });
  }

  const cinemaBase = skin => renderFoilAtSize(skin || 'lux-obsidian-24k', 512, 740, null);
  const isRenderedCoverUrl = url => url.startsWith('blob:') && Object.values(fullCache).includes(url);
  return { isRenderedCoverUrl, cinemaBase, FOIL_SKINS: FOIL_SKINS, FAMILIES: CAT ? CAT.FAMILIES : [], resolveSkin: resolveSkin, getAllFamilies: getAllFamilies, getAllSkins: getAllSkins, getCustomTemplates: getCustomTemplates, addCustomTemplate: addCustomTemplate, removeCustomTemplate: removeCustomTemplate, canvasToCompactUrl: canvasToCompactUrl, getBaseFoilDataUrl: getBaseFoilDataUrl, getSwatchFoilDataUrl: getSwatchFoilDataUrl, getPresetLayers: getPresetLayers, renderFullBleedPack: renderFullBleedPack, bindHover3D: bindHover3D };
})();

// V10.9.7 · SKU-SET METADATA ENRICHMENT HELPER (Canonical Year / SetCode / CardRarity · Keeps tier strictly as Pack Prize Tier)
window.PV_SKU_META = (function () {
  'use strict';

  const SET_DEFAULTS = {
    'OP-01': { setCode: 'OP-01', year: 2022 },
    'OP-02': { setCode: 'OP-02', year: 2022 },
    'OP-04': { setCode: 'OP-04', year: 2023 },
    'OP-05': { setCode: 'OP-05', year: 2023 },
    'S6A': { setCode: 'S6a', year: 2021 },
    'S7R': { setCode: 'S7R', year: 2021 },
    'S8B': { setCode: 'S8b', year: 2021 },
    'S12': { setCode: 'S12', year: 2022 },
    'S12A': { setCode: 'S12a', year: 2022 },
    'SV2A': { setCode: 'SV2a', year: 2023 },
    'SV4A': { setCode: 'SV4a', year: 2023 },
    'SVP': { setCode: 'SVP', year: 2023 },
    'SV-P': { setCode: 'SV-P', year: 2024 },
    'PRM': { setCode: 'SV-P', year: 2024 }
  };

  // Canonical SKU-Set metadata keyed by POOL_ITEMS.id (independent of Pack Prize Tier)
  const SKU_CATALOG = {
    i1:  { year: 2023, setCode: 'OP-05', cardRarity: 'Manga Alt' },
    i15: { year: 2022, setCode: 'OP-01', cardRarity: 'Manga Alt' },
    i18: { year: 2021, setCode: 'S6a',   cardRarity: 'HR' },
    i2:  { year: 2023, setCode: 'SVP',   cardRarity: 'Promo' },
    i16: { year: 2022, setCode: 'S12',   cardRarity: 'SA' },
    i14: { year: 2023, setCode: 'SV4a',  cardRarity: 'SAR' },
    i3:  { year: 2023, setCode: 'SV4a',  cardRarity: 'SAR' },
    i17: { year: 2023, setCode: 'OP-05', cardRarity: 'Leader Alt' },
    i4:  { year: 2023, setCode: 'OP-05', cardRarity: 'SEC Alt' },
    i20: { year: 2022, setCode: 'OP-02', cardRarity: 'SR Alt' },
    i5:  { year: 2022, setCode: 'OP-01', cardRarity: 'R Alt' },
    i6:  { year: 2022, setCode: 'S12a',  cardRarity: 'SAR' },
    i7:  { year: 2021, setCode: 'S8b',   cardRarity: 'CSR' },
    i8:  { year: 2023, setCode: 'OP-05', cardRarity: 'Leader Alt' },
    i9:  { year: 2023, setCode: 'SV2a',  cardRarity: 'AR' },
    i10: { year: 2023, setCode: 'SV2a',  cardRarity: 'AR' },
    i11: { year: 2023, setCode: 'OP-05', cardRarity: 'SR' },
    i12: { year: 2024, setCode: 'SV-P',  cardRarity: 'Promo' },
    i21: { year: 2024, setCode: 'OP-05', cardRarity: 'Promo' },
    i19: { year: 2023, setCode: 'OP-04', cardRarity: 'SR Alt' }
  };

  function parseSetCode(raw) {
    const s = String(raw || '').toUpperCase();
    if (!s) return '';
    const opM = s.match(/\bOP-?(0[1-9]|[1-9]\d)\b/);
    if (opM) return 'OP-' + opM[1];
    const pkmM = s.match(/(?:^|[^A-Z0-9])(SV4A|SV2A|SV-P|SVP|S12A|S12|S8B|S7R|S6A|PRM)(?:[^A-Z0-9]|$)/);
    if (pkmM && SET_DEFAULTS[pkmM[1]]) return SET_DEFAULTS[pkmM[1]].setCode;
    return '';
  }

  function parseRarityFromPrinting(printing, title) {
    const src = String(printing || '') + ' ' + String(title || '');
    if (!src.trim()) return '';
    const rules = [
      [/\bManga(?:\s+Alt)?\b/i, 'Manga Alt'],
      [/\bSEC\s+Alt\b/i, 'SEC Alt'],
      [/\bLeader\s+Alt(?:\s+Art)?\b/i, 'Leader Alt'],
      [/\bSAR\b/i, 'SAR'],
      [/\bCSR\b/i, 'CSR'],
      [/\bHR\b/i, 'HR'],
      [/\bSA\b/, 'SA'],
      [/\bPromo\b/i, 'Promo'],
      [/\bAR\b/, 'AR'],
      [/\bSR\s+Alt\b/i, 'SR Alt'],
      [/\bSR\b/, 'SR'],
      [/\bAlt(?:\s+Art)?\b/i, 'Alt Art']
    ];
    for (let i = 0; i < rules.length; i++) {
      if (rules[i][0].test(src)) return rules[i][1];
    }
    return '';
  }

  function lookupMaster(ref) {
    const D = window.PV_DATA;
    const masters = (D && Array.isArray(D.MASTER_CARDS)) ? D.MASTER_CARDS : [];
    const obj = (ref && typeof ref === 'object') ? ref : { id: String(ref || '') };
    const idKey = obj.skuId || obj.id || '';
    if (idKey && SKU_CATALOG[idKey]) {
      const cat = SKU_CATALOG[idKey];
      const mByNum = masters.find(function (m) { return m.id === idKey || (obj.title && obj.title.toLowerCase().indexOf(m.title.toLowerCase()) >= 0); }) || null;
      return { year: cat.year, setCode: cat.setCode, cardRarity: cat.cardRarity, master: mByNum };
    }
    const skuStr = String(obj.sku || obj.number || '').toUpperCase();
    const titleStr = String(obj.title || obj.item || '').toLowerCase();
    let hit = masters.find(function (m) {
      if (obj.mcId && m.id === obj.mcId) return true;
      if (obj.id && m.id === obj.id) return true;
      if (skuStr && m.number && skuStr.indexOf(m.number.toUpperCase().replace(/^OP0/, 'OP-0')) >= 0) return true;
      if (skuStr && m.number && skuStr.replace(/-/g, '').indexOf(m.number.toUpperCase().replace(/-/g, '')) >= 0) return true;
      return !!(titleStr && m.title && titleStr.indexOf(m.title.toLowerCase()) >= 0);
    }) || null;

    if (hit) {
      const sc = hit.setCode || parseSetCode(hit.set) || parseSetCode(hit.number);
      const cr = hit.cardRarity || parseRarityFromPrinting(hit.printing, hit.title);
      return { year: Number(hit.year) || null, setCode: sc, cardRarity: cr, master: hit };
    }

    const sc = parseSetCode(obj.setCode || obj.set || obj.sku || obj.number || obj.title || obj.item);
    const def = sc ? SET_DEFAULTS[sc.toUpperCase()] : null;
    const cr = parseRarityFromPrinting(obj.printing, obj.title || obj.item);
    return { year: def ? def.year : null, setCode: sc, cardRarity: cr, master: null };
  }

  function enrichItem(item, opts) {
    if (!item || typeof item !== 'object') return item;
    const force = !!(opts && opts.force);
    const meta = lookupMaster(item);
    const curYear = Number(item.year);
    if ((force || !(curYear > 1990)) && meta.year) item.year = meta.year;
    if ((force || !item.setCode) && meta.setCode) item.setCode = meta.setCode;
    if ((force || !item.cardRarity) && meta.cardRarity) item.cardRarity = meta.cardRarity;
    return item;
  }

  function enrichAll() {
    const D = window.PV_DATA;
    if (!D) return false;
    [D.MASTER_CARDS, D.POOL_ITEMS, D.VAULT_ITEMS, D.PACK_HISTORY, D.TOP_OPENS, D.LIVE_OPENS].forEach(function (arr) {
      if (Array.isArray(arr)) arr.forEach(function (it) { enrichItem(it); });
    });
    if (Array.isArray(D.PACKS)) {
      D.PACKS.forEach(function (p) {
        if (p && Array.isArray(p.compiledPool)) p.compiledPool.forEach(function (r) { enrichItem(r); });
      });
    }
    return true;
  }

  enrichAll();
  return {
    enrichAll: enrichAll,
    enrichItem: enrichItem,
    lookupMaster: lookupMaster,
    parseRarityFromPrinting: parseRarityFromPrinting,
    parseSetCode: parseSetCode
  };
})();

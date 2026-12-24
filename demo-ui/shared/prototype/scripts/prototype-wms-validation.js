// V12.0 S02/S03 prototype-only validation. No network, pricing API or server contract.
window.PV_WMS_VALIDATION = (function () {
  'use strict';

  const GRADED_ENTITIES = Object.freeze(['PSA', 'BGS', 'CGC']);
  const GRADE_SCORES = Object.freeze(['10', '9.5', '9']);
  const CSV_FIELDS = new Set([
    'sku', 'cat', 'title', 'mode', 'rm', 'valRM', 'cost', 'unitCostRM', 'cMax', 'cMaxRM',
    'qty', 'bin', 'slots', 'ent', 'gradeEntity', 'scr', 'gradeScore', 'cert', 'certNo',
    'certNumber', 'condition', 'condType', 'year', 'setCode', 'cardRarity'
  ]);

  function text(value) { return String(value == null ? '' : value).trim(); }
  function present(value) { return text(value) !== ''; }
  function numberValue(value) {
    if (!present(value)) return null;
    const raw = text(value);
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
    const n = Number(raw.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  function positiveNumber(value) {
    const n = numberValue(value);
    return n !== null && n > 0 && Number.isSafeInteger(Math.round(n * 100)) && Number(n.toFixed(2)) === n ? n : null;
  }
  function firstField(row, names) {
    for (let i = 0; i < names.length; i++) {
      if (present(row[names[i]])) return row[names[i]];
    }
    return '';
  }
  function error(row, message) { return { row: row, message: message }; }
  function certKey(entity, cert) {
    const e = text(entity).toUpperCase(), c = text(cert).toUpperCase();
    return e && c ? e + '::' + c : '';
  }
  function itemCertKey(item) {
    return certKey(item && (item.gradeEntity || item.grade_entity), item && (item.certNumber || item.certNo || item.cert_number));
  }
  function parseCsvRows(csv) {
    const rows = [], errors = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < String(csv || '').length; i++) {
      const ch = String(csv || '')[i];
      if (quoted) {
        if (ch === '"' && String(csv || '')[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell.trim()); cell = ''; }
      else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && String(csv || '')[i + 1] === '\n') i++;
        row.push(cell.trim()); cell = '';
        if (row.some(present)) rows.push(row);
        row = [];
      } else cell += ch;
    }
    if (quoted) errors.push(error(0, 'CSV 引号未闭合，无法安全解析。'));
    row.push(cell.trim());
    if (row.some(present)) rows.push(row);
    return { rows: rows, errors: errors };
  }
  function csvObjects(csv) {
    const parsed = parseCsvRows(csv);
    if (parsed.errors.length || parsed.rows.length < 2) {
      return { rows: [], errors: parsed.errors.length ? parsed.errors : [error(0, 'CSV 至少需要表头和一行数据。')] };
    }
    const headers = parsed.rows[0].map(function (h) { return text(h).replace(/^\uFEFF/, ''); });
    if (new Set(headers).size !== headers.length || headers.some(h => !CSV_FIELDS.has(h))) {
      return { rows: [], errors: [error(1, '表头重复或含未支持的列。')] };
    }
    const rows = parsed.rows.slice(1).map(function (cols, i) {
      if (cols.length !== headers.length) parsed.errors.push(error(i + 2, '列数与表头不一致。'));
      const out = {};
      headers.forEach(function (key, index) { if (CSV_FIELDS.has(key)) out[key] = cols[index] == null ? '' : cols[index]; });
      return out;
    });
    return { rows: rows, errors: parsed.errors };
  }
  function existingCertKeys(data) {
    const keys = new Set();
    (data && data.POOL_ITEMS || []).forEach(function (item) {
      const key = itemCertKey(item); if (key) keys.add(key);
    });
    (data && data.PROCUREMENT_ORDERS || []).forEach(function (item) {
      const grade = text(item.verifiedGrade || item.gradeTarget), match = grade.match(/^([A-Z]+)\s+(.+)$/i);
      const key = certKey(match && match[1], item.certNo);
      if (key) keys.add(key);
    });
    return keys;
  }
  function normalizeRow(raw, rowNo, data) {
    const row = raw || {}, errors = [];
    const mode = text(row.mode) || 'IN_VAULT';
    const entity = text(row.ent || row.gradeEntity).toUpperCase();
    const score = text(row.scr || row.gradeScore);
    const cert = text(row.cert || row.certNo || row.certNumber);
    const condition = text(row.condition || row.condType).toUpperCase();
    const isRaw = condition === 'RAW' || condition === 'RAW_NM' || (!condition && !entity && !score && !cert);
    const sku = text(row.sku), title = text(row.title) || sku;
    if (condition && !['RAW', 'RAW_NM', 'GRADED'].includes(condition)) errors.push(error(rowNo, '品相无效。'));
    if (!sku && !title) errors.push(error(rowNo, 'SKU 或卡牌名称不能为空。'));
    if (text(row.cat).toLowerCase() !== 'pkm' && text(row.cat).toLowerCase() !== 'op') errors.push(error(rowNo, '仅允许纯 TCG 的 pkm / op 品类。'));
    if (mode !== 'IN_VAULT' && mode !== 'PREORDER_QUOTA') errors.push(error(rowNo, '供货模式无效，只能是 IN_VAULT 或 PREORDER_QUOTA。'));
    if (isRaw && (entity || score || cert)) errors.push(error(rowNo, 'Raw NM 不应填写评级机构、分数或证号。'));
    if (!isRaw) {
      if (GRADED_ENTITIES.indexOf(entity) < 0) errors.push(error(rowNo, '评级入库只准入 PSA、BGS、CGC；其他机构仅展示。'));
      if (GRADE_SCORES.indexOf(score) < 0) errors.push(error(rowNo, '评级分数必须为 10、9.5 或 9。'));
      if (!cert && mode === 'IN_VAULT') errors.push(error(rowNo, '现货评级卡必须填写评级证号。'));
      if (cert.length > 64 || /[\r\n,]/.test(cert)) errors.push(error(rowNo, '评级证号格式无效。'));
    }
    const priceRaw = firstField(row, ['rm', 'valRM']), price = positiveNumber(priceRaw);
    if (price === null) errors.push(error(rowNo, 'FMV 必须是有限且大于 0 的数值，缺价请先手工录价或复核。'));
    const qty = numberValue(row.qty);
    if (qty === null || !Number.isInteger(qty) || qty <= 0) errors.push(error(rowNo, '数量必须是有限且大于 0 的整数。'));
    if (mode === 'IN_VAULT' && !isRaw && qty !== 1) errors.push(error(rowNo, '现货评级卡一证一卡，每行数量应为 1。'));
    if (mode === 'PREORDER_QUOTA' && (cert || text(row.bin))) errors.push(error(rowNo, '先挂后采不填实物证号和库位。'));
    const yearRaw = row.year, year = present(yearRaw) ? numberValue(yearRaw) : null;
    if (present(yearRaw) && (year === null || !Number.isInteger(year) || year < 1996 || year > 2030)) errors.push(error(rowNo, '发行年份必须是 1996–2030 的有限整数。'));
    const slotsRaw = row.slots, slotsValue = present(slotsRaw) ? numberValue(slotsRaw) : null;
    if (present(slotsRaw) && (slotsValue === null || !Number.isInteger(slotsValue) || slotsValue <= 0)) errors.push(error(rowNo, 'slot 数必须是有限且大于 0 的整数。'));
    const costRaw = firstField(row, ['cost', 'unitCostRM']), cMaxRaw = firstField(row, ['cMax', 'cMaxRM']);
    const unitCost = mode === 'IN_VAULT' ? positiveNumber(costRaw) : null;
    const cMax = mode === 'PREORDER_QUOTA' ? positiveNumber(cMaxRaw) : null;
    if (mode === 'IN_VAULT' && unitCost === null) errors.push(error(rowNo, '现货必须填写有限且大于 0 的单位成本。'));
    if (mode === 'PREORDER_QUOTA' && cMax === null) errors.push(error(rowNo, '先挂后采必须填写有限且大于 0 的采购预算上限。'));
    return {
      rawArt: /^\.\/assets\/raw-card-[\w-]+\.png$/.test(row.rawArt || '') ? row.rawArt : '',
      rowNo: rowNo, errors: errors, sku: sku, title: title, cat: text(row.cat).toLowerCase(), mode: mode,
      isRaw: isRaw, entity: isRaw ? '' : entity, score: isRaw ? '' : score, cert: isRaw ? '' : cert,
      rm: price, qty: qty, year: year, setCode: text(row.setCode), cardRarity: text(row.cardRarity),
      unitCost: unitCost, cMax: cMax, bin: text(row.bin), slots: slotsValue || (isRaw ? 1 : 5)
    };
  }
  function validateImportRows(input, data) {
    const source = Array.isArray(input) ? { rows: input, errors: [] } : csvObjects(input);
    const errors = source.errors.slice(), rows = [];
    source.rows.forEach(function (raw, index) {
      const normalized = normalizeRow(raw, index + 2, data);
      normalized.errors.forEach(function (e) { errors.push(e); });
      rows.push(normalized);
    });
    const seen = existingCertKeys(data);
    rows.forEach(function (row) {
      const key = certKey(row.entity, row.cert);
      if (!key) return;
      if (seen.has(key)) errors.push(error(row.rowNo, '评级证号与已有库存或到仓记录冲突。'));
      if (seen.has('batch:' + key)) errors.push(error(row.rowNo, '本批 CSV 内有重复评级证号。'));
      seen.add('batch:' + key);
    });
    return { ok: errors.length === 0 && rows.length > 0, rows: rows, errors: errors };
  }
  function exactPrice(mc, entity, score) {
    const raw = mc && mc.gradedRM && mc.gradedRM[text(entity).toUpperCase() + ' ' + text(score)];
    const n = numberValue(raw);
    return n !== null && n > 0 ? n : null;
  }
  function validateIntake(w, mc, data) {
    const errors = [], graded = w && w.condType === 'GRADED', entity = text(w && w.entity).toUpperCase();
    const score = text(w && w.score), cert = text(w && w.certIn);
    if (graded) {
      if (GRADED_ENTITIES.indexOf(entity) < 0) errors.push('评级入库只准入 PSA、BGS、CGC；其他机构仅展示。');
      if (GRADE_SCORES.indexOf(score) < 0) errors.push('评级分数必须为 10、9.5 或 9。');
      if (w.supplyMode === 'IN_VAULT' && !cert) errors.push('现货评级卡必须填写评级证号。');
      if (cert.length > 64 || /[\r\n,]/.test(cert)) errors.push('评级证号格式无效。');
      const key = certKey(entity, cert), existing = existingCertKeys(data);
      if (key && existing.has(key)) errors.push('评级证号与已有库存或到仓记录冲突，请复核后再入库。');
    }
    if (!graded && cert) errors.push('裸卡不填评级证号。');
    const price = w && w.manualPrice ? positiveNumber(w.customRM) : (graded ? exactPrice(mc, entity, score) : positiveNumber(mc && mc.rawRM));
    if (price === null) errors.push('无同卡同机构同分档的已核实 FMV，请手工锁价或复核；不会用裸卡价倍数估算。');
    const qty = numberValue(w && w.qty);
    if (qty === null || !Number.isInteger(qty) || qty <= 0) errors.push('数量必须是有限且大于 0 的整数。');
    const year = present(w && w.year) ? numberValue(w.year) : null;
    if (present(w && w.year) && (year === null || !Number.isInteger(year) || year < 1996 || year > 2030)) errors.push('发行年份必须是 1996–2030 的有限整数。');
    const supply = w && w.supplyMode === 'PREORDER_QUOTA';
    if (!supply && graded && qty !== 1) errors.push('现货评级卡一证一卡，数量应为 1。');
    if (supply && cert) errors.push('先挂后采不填实物证号。');
    const budget = positiveNumber(supply ? w.cMaxRM : w.unitCostRM);
    if (budget === null) errors.push(supply ? '采购预算上限必须是有限且大于 0 的数值。' : '现货单位成本必须是有限且大于 0 的数值。');
    return { ok: errors.length === 0, errors: errors, price: price, cert: graded ? cert : '' };
  }
  function toPoolItem(row, timestamp, index) {
    const tier = row.rm >= 1000 ? 'chase' : row.rm >= 250 ? 'epic' : row.rm >= 60 ? 'rare' : 'base';
    return {
      id: 'csv-' + timestamp + '-' + index, sku: row.sku || ('CSV-' + timestamp + '-' + index), cats: [row.cat], tier: tier, tierLabel: tier.toUpperCase(),
      year: row.year, setCode: row.setCode, cardRarity: row.cardRarity, gradeEntity: row.entity, gradeScore: row.score,
      certNumber: row.cert, certNo: row.cert, title: row.title, valRM: row.rm, peak3dRM: row.rm, prevRM: row.rm,
      unitCostRM: row.mode === 'IN_VAULT' ? row.unitCost : 0, cMaxRM: row.mode === 'PREORDER_QUOTA' ? row.cMax : 0,
      oracleSource: 'CSV Batch · exact FMV', supplyMode: row.mode, stockQty: row.mode === 'IN_VAULT' ? row.qty : 0,
      futuresQuota: row.mode === 'PREORDER_QUOTA' ? row.qty : 0, futuresHeld: 0, bin: row.mode === 'PREORDER_QUOTA' ? '' : row.bin,
      rawArt: row.rawArt, img: row.rawArt, condition: row.isRaw ? 'RAW_NM' : 'GRADED', slots: row.slots, wh: 'KL_VAULT', disabledForGacha: false, lastPriceAt: new Date().toISOString().slice(0, 16).replace('T', ' ')
    };
  }
  function formatErrors(errors) {
    return (errors || []).map(function (e) { return (e.row ? '第 ' + e.row + ' 行：' : '') + e.message; });
  }
  return {
    money: positiveNumber,
    gradedEntities: function () { return GRADED_ENTITIES.slice(); },
    parseCsvRows: parseCsvRows,
    validateImportRows: validateImportRows,
    validateIntake: validateIntake,
    toPoolItem: toPoolItem,
    formatErrors: formatErrors,
    exactPrice: exactPrice
  };
})();

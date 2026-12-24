// Flat Single-Table Shipping Rates Config (Read-only by default -> Edit mode -> 2nd Confirmation Modal on Save)
window.LP_DELIVERY = (function () {
  'use strict';

  const D = window.PV_DATA;
  const esc = D.esc;
  const book = () => window.PV_SHIPPING_REFUNDS.tariffs;
  const day = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;

  function langHelper(s) {
    return (cn, tw, en) => (s.adminLang === 'en' ? en : s.adminLang === 'zh-Hant' ? tw : cn);
  }

  function zoneDisplayName(z, lang) {
    if (!z) return '—';
    const m = z.zoneName;
    if (m && typeof m === 'object') {
      return m[lang] || m['zh-Hans'] || m.en || m.th || z.zone;
    }
    return z.zone || '—';
  }

  function postalRangeText(z) {
    if (z.postalStart && z.postalEnd) {
      return z.postalStart === z.postalEnd ? z.postalStart : `${z.postalStart} ~ ${z.postalEnd}`;
    }
    return z.postcode || '—';
  }

  function toDraftRows(list) {
    return (list || []).map((z, idx) => ({
      id: z.id || ('ZN-' + (idx + 1)),
      zone: z.zone || ('TH-' + String(idx + 1).padStart(2, '0')),
      wh: z.wh || 'TH_MAIN',
      active: z.active !== false,
      rev: z.rev || 1,
      boxSlotCapacity: Number.isSafeInteger(z.boxSlotCapacity) && z.boxSlotCapacity > 0 ? z.boxSlotCapacity : 15,
      nameZh: z.zoneName?.['zh-Hans'] || z.zone || '',
      nameEn: z.zoneName?.en || '',
      nameTh: z.zoneName?.th || '',
      nameTw: z.zoneName?.['zh-Hant'] || '',
      postalStart: z.postalStart || z.postcode || '',
      postalEnd: z.postalEnd || z.postcode || '',
      rateBox: z.satang == null ? '' : String(z.satang / 100),
      rateItem: z.itemSatang == null ? '' : String(z.itemSatang / 100),
      insPct: z.insurancePct == null ? '0' : String(z.insurancePct),
      insMin: z.insuranceMinRM == null ? '0' : String(z.insuranceMinRM)
    }));
  }

  function ensureState(state) {
    if (!state.shipFlat) {
      state.shipFlat = {
        editing: false,
        rows: toDraftRows(book()),
        draftDays: D.SITES.th.shipDeadlineDays,
        dirty: false,
        error: '',
        conflictIds: []
      };
    }
    if (!state.shipTest) {
      state.shipTest = {
        postcode: '10110',
        rawCount: 3,
        gradedCount: 2,
        sealedCount: 1,
        fmv: 1200
      };
    }
  }

  // Validate all rows + site deadline (including cross-row postal overlap check among active rows)
  function validateFlatRows(rows, shipDays) {
    const days = parseInt(shipDays, 10);
    if (shipDays !== undefined && (!Number.isSafeInteger(days) || days < 3 || days > 7)) {
      return { ok: false, msg: '申请发货期限请填写 3 ～ 7 之间的整数天。', conflictIds: [] };
    }

    const normalized = [];
    const conflictSet = new Set();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const lineNo = i + 1;
      const nameZh = String(row.nameZh || '').trim();
      const s = String(row.postalStart || '').trim();
      const e = String(row.postalEnd || '').trim();
      const boxStr = String(row.rateBox ?? '').trim();
      const itemStr = String(row.rateItem ?? '').trim();
      const insPctStr = String(row.insPct ?? '').trim();
      const insMinStr = String(row.insMin ?? '').trim();

      if (!nameZh) {
        return { ok: false, msg: `第 ${lineNo} 行：请填写区域名称。`, conflictIds: [row.id] };
      }
      if (!/^\d{5}$/.test(s) || !/^\d{5}$/.test(e)) {
        return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：起始邮编和结束邮编都必须是 5 位数字（如 10000）。`, conflictIds: [row.id] };
      }
      if (s > e) {
        return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：起始邮编（${s}）不能大于结束邮编（${e}）。`, conflictIds: [row.id] };
      }
      if (boxStr === '' && itemStr === '') {
        return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：每箱运费和原封盒运费不能同时留空，请至少填一项。`, conflictIds: [row.id] };
      }

      const parseSatang = (raw, label) => {
        if (raw === '') return { ok: true, val: null };
        if (!/^\d+(\.\d{1,2})?$/.test(raw)) return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：${label}必须为非负数字（最多两位小数）。` };
        const n = Math.round(Number(raw) * 100);
        if (!Number.isSafeInteger(n) || n < 0) return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：${label}数值超出范围。` };
        return { ok: true, val: n };
      };

      const boxRes = parseSatang(boxStr, '每箱运费');
      if (!boxRes.ok) return { ok: false, msg: boxRes.msg, conflictIds: [row.id] };
      const itemRes = parseSatang(itemStr, '原封盒运费');
      if (!itemRes.ok) return { ok: false, msg: itemRes.msg, conflictIds: [row.id] };

      if (!/^\d+(\.\d{1,2})?$/.test(insPctStr) || Number(insPctStr) < 0 || Number(insPctStr) > 10) {
        return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：保价费率请在 0% ～ 10% 之间。`, conflictIds: [row.id] };
      }
      const insPct = Number(insPctStr);
      let insMin = 0;
      if (insPct > 0) {
        if (!/^\d+(\.\d{1,2})?$/.test(insMinStr) || Number(insMinStr) < 0) {
          return { ok: false, msg: `第 ${lineNo} 行（${nameZh}）：最低保价费必须为非负金额。`, conflictIds: [row.id] };
        }
        insMin = Number(insMinStr);
      }

      normalized.push({
        lineNo,
        id: row.id,
        site: 'TH',
        wh: row.wh || 'TH_MAIN',
        zone: row.zone || ('TH-' + String(lineNo).padStart(2, '0')),
        active: !!row.active,
        approved: true,
        rev: (row.rev || 0) + 1,
        until: '',
        boxSlotCapacity: 15,
        zoneName: {
          'zh-Hans': nameZh,
          en: String(row.nameEn || '').trim() || nameZh,
          th: String(row.nameTh || '').trim(),
          'zh-Hant': String(row.nameTw || '').trim()
        },
        postalStart: s,
        postalEnd: e,
        satang: boxRes.val,
        itemSatang: itemRes.val,
        insurancePct: insPct,
        insuranceMinRM: insMin
      });
    }

    // Cross-row overlap check among active rows
    const activeRows = normalized.filter(r => r.active);
    for (let i = 0; i < activeRows.length; i++) {
      for (let j = i + 1; j < activeRows.length; j++) {
        const a = activeRows[i];
        const b = activeRows[j];
        if (a.wh !== b.wh) continue;
        if (a.postalStart <= b.postalEnd && b.postalStart <= a.postalEnd) {
          conflictSet.add(a.id);
          conflictSet.add(b.id);
          return {
            ok: false,
            msg: `邮编范围重叠：第 ${a.lineNo} 行「${a.zoneName['zh-Hans']}」（${a.postalStart} ~ ${a.postalEnd}）与第 ${b.lineNo} 行「${b.zoneName['zh-Hans']}」（${b.postalStart} ~ ${b.postalEnd}）有交集，请修改后再保存。`,
            conflictIds: Array.from(conflictSet)
          };
        }
      }
    }

    return { ok: true, items: normalized, days: shipDays !== undefined ? days : D.SITES.th.shipDeadlineDays };
  }

  function summarizeChanges(oldList, newList, oldDays, newDays) {
    const oldMap = new Map((oldList || []).map(z => [z.id, z]));
    const newMap = new Map((newList || []).map(z => [z.id, z]));
    const added = [];
    const updated = [];
    const removed = [];

    newList.forEach(n => {
      const o = oldMap.get(n.id);
      if (!o) {
        added.push(n);
      } else {
        const changed =
          (o.zoneName?.['zh-Hans'] || '') !== (n.zoneName?.['zh-Hans'] || '') ||
          (o.zoneName?.en || '') !== (n.zoneName?.en || '') ||
          (o.zoneName?.th || '') !== (n.zoneName?.th || '') ||
          (o.zoneName?.['zh-Hant'] || '') !== (n.zoneName?.['zh-Hant'] || '') ||
          o.postalStart !== n.postalStart ||
          o.postalEnd !== n.postalEnd ||
          o.satang !== n.satang ||
          o.itemSatang !== n.itemSatang ||
          o.insurancePct !== n.insurancePct ||
          o.insuranceMinRM !== n.insuranceMinRM ||
          (o.active !== false) !== !!n.active;
        if (changed) updated.push({ old: o, next: n });
      }
    });
    (oldList || []).forEach(o => {
      if (!newMap.has(o.id)) removed.push(o);
    });

    return { added, updated, removed, daysChanged: oldDays !== newDays, oldDays, newDays };
  }

  function computeTestQuote(test, lang) {
    const code = String(test.postcode || '').trim();
    const rawN = Math.max(0, parseInt(test.rawCount, 10) || 0);
    const gradedN = Math.max(0, parseInt(test.gradedCount, 10) || 0);
    const sealedN = Math.max(0, parseInt(test.sealedCount, 10) || 0);
    const fmv = Math.max(0, Number(test.fmv) || 0);
    const totalCount = rawN + gradedN + sealedN;

    const postal = window.PV_SHIPPING_REFUNDS.postalQuote({ country: 'TH', postcode: code }, lang || 'zh-Hans');
    if (!postal.ok) {
      return { ok: false, code: postal.code, message: postal.message, postcode: code };
    }
    const totalSlots = rawN * 1 + gradedN * 5;
    const totalBoxes = totalSlots > 0 ? Math.ceil(totalSlots / 15) : 0;
    const totalPieces = sealedN;

    if (totalCount === 0) {
      return { ok: true, emptyItems: true, postal, totalSlots: 0, totalBoxes: 0, totalPieces: 0, boxFee: 0, itemFee: 0, insFee: 0, totalFee: 0 };
    }
    if (totalBoxes > 0 && postal.satang == null) {
      return {
        ok: false,
        code: 'missing-box-rate',
        message: `已匹配「${zoneDisplayName(postal, 'zh-Hans')}」，但该区域未配置卡箱运费，无法邮寄卡片或散包。`,
        postcode: code
      };
    }
    if (totalPieces > 0 && postal.itemSatang == null) {
      return {
        ok: false,
        code: 'missing-item-rate',
        message: `已匹配「${zoneDisplayName(postal, 'zh-Hans')}」，但该区域未配置原封盒运费，无法邮寄原封盒或整箱。`,
        postcode: code
      };
    }
    const boxFee = totalBoxes > 0 ? r2((totalBoxes * postal.satang) / 100) : 0;
    const itemFee = totalPieces > 0 ? r2((totalPieces * postal.itemSatang) / 100) : 0;
    const insFee = window.PV_SHIPPING_REFUNDS.insuranceFor(fmv, postal.insurancePct, postal.insuranceMinRM) || 0;
    const totalFee = r2(boxFee + itemFee + insFee);
    return {
      ok: true,
      emptyItems: false,
      postal,
      totalSlots,
      totalBoxes,
      totalPieces,
      boxFee,
      itemFee,
      insFee,
      totalFee,
      fmv
    };
  }

  // Compact read-only summary inside ful-shipments <details>
  function rates(state) {
    const t = langHelper(state);
    const zones = book();
    const activeCount = zones.filter(z => z.active !== false).length;
    return `<div data-no-i18n="1" style="display:grid;gap:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div style="font-size:0.82rem;color:#404040">
          ${t(
            `已配置 <strong>${zones.length}</strong> 条邮编运费（启用 <strong>${activeCount}</strong> 条）· 申请发货期限 <strong>${D.SITES.th.shipDeadlineDays} 天</strong>`,
            `已設定 <strong>${zones.length}</strong> 條郵編運費（啟用 <strong>${activeCount}</strong> 條）· 申請發貨期限 <strong>${D.SITES.th.shipDeadlineDays} 天</strong>`,
            `<strong>${zones.length}</strong> postal rate rows (<strong>${activeCount}</strong> active) · Request window <strong>${D.SITES.th.shipDeadlineDays} days</strong>`
          )}
        </div>
        <button type="button" class="luka-btn sm primary" data-goto="ful-shipping-zones">${t('去配置邮费 →', '去設定運費 →', 'Edit Shipping Rates →')}</button>
      </div>
      <div class="luka-table-wrap">
        <table class="luka-table">
          <thead><tr><th>区域名称</th><th>邮编范围</th><th style="text-align:right">每箱运费 (15格)</th><th style="text-align:right">原封盒 (按件)</th><th style="text-align:right">保价</th><th>状态</th></tr></thead>
          <tbody>
            ${zones.length ? zones.map(z => `<tr>
              <td><strong>${esc(zoneDisplayName(z, state.adminLang || 'zh-Hans'))}</strong></td>
              <td class="mono">${esc(postalRangeText(z))}</td>
              <td class="num" style="text-align:right">${z.satang == null ? '<span style="color:#737373">不支持</span>' : `฿${(z.satang / 100).toFixed(2)}`}</td>
              <td class="num" style="text-align:right">${z.itemSatang == null ? '<span style="color:#737373">不支持</span>' : `฿${(z.itemSatang / 100).toFixed(2)}`}</td>
              <td class="num" style="text-align:right">${z.insurancePct === 0 ? '免收' : `${z.insurancePct}%（最低 ฿${Number(z.insuranceMinRM || 0).toFixed(2)}）`}</td>
              <td>${z.active !== false ? '<span class="l-badge green">已启用</span>' : '<span class="l-badge gray">已停用</span>'}</td>
            </tr>`).join('') : '<tr><td colspan="6" style="text-align:center;color:#737373;padding:12px">暂未配置运费。</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function bind() {}

  function openI18nModal(row, state, rerender) {
    const bd = document.getElementById('luka-dialog-backdrop');
    const body = document.getElementById('luka-dialog-body');
    if (!bd || !body) return;
    body.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h2 style="margin:0;font-size:1.05rem">区域多语言名称 · ${esc(row.nameZh || '未命名')}</h2>
      <button type="button" class="luka-icon-btn" id="szi-x">${D.ICONS.close}</button>
    </div>
    <div style="display:grid;gap:10px;margin-bottom:14px">
      <label style="display:grid;gap:4px;font-size:0.8rem;font-weight:600">简体中文
        <input type="text" class="luka-input" id="szi-zh" value="${esc(row.nameZh)}">
      </label>
      <label style="display:grid;gap:4px;font-size:0.8rem;font-weight:600">English
        <input type="text" class="luka-input" id="szi-en" placeholder="Bangkok Metro" value="${esc(row.nameEn)}">
      </label>
      <label style="display:grid;gap:4px;font-size:0.8rem;font-weight:600">ภาษาไทย (泰文)
        <input type="text" class="luka-input" id="szi-th" placeholder="กรุงเทพฯ และปริมณฑล" value="${esc(row.nameTh)}">
      </label>
      <label style="display:grid;gap:4px;font-size:0.8rem;font-weight:600">繁體中文
        <input type="text" class="luka-input" id="szi-tw" placeholder="曼谷都會區" value="${esc(row.nameTw)}">
      </label>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px">
      <button type="button" class="luka-btn" id="szi-cancel">取消</button>
      <button type="button" class="luka-btn primary" id="szi-ok">确定</button>
    </div>`;
    bd.classList.remove('hidden');
    const close = () => bd.classList.add('hidden');
    document.getElementById('szi-x').onclick = close;
    document.getElementById('szi-cancel').onclick = close;
    document.getElementById('szi-ok').onclick = function () {
      row.nameZh = (document.getElementById('szi-zh').value || '').trim();
      row.nameEn = (document.getElementById('szi-en').value || '').trim();
      row.nameTh = (document.getElementById('szi-th').value || '').trim();
      row.nameTw = (document.getElementById('szi-tw').value || '').trim();
      state.shipFlat.dirty = true;
      close();
      rerender();
    };
  }

  function openSaveConfirmModal(validated, state, rerender) {
    const bd = document.getElementById('luka-dialog-backdrop');
    const body = document.getElementById('luka-dialog-body');
    if (!bd || !body) return;

    const diff = summarizeChanges(book(), validated.items, D.SITES.th.shipDeadlineDays, validated.days);
    const activeCount = validated.items.filter(x => x.active).length;
    const fmtRate = v => (v == null ? '不支持' : `฿${(v / 100).toFixed(2)}`);
    const changeLines = [];
    if (diff.daysChanged) {
      changeLines.push(`<li>申请发货期限：<strong>${diff.oldDays} 天 → ${diff.newDays} 天</strong></li>`);
    }
    diff.added.forEach(n => {
      changeLines.push(`<li><span class="l-badge green">新增</span> <strong>${esc(n.zoneName['zh-Hans'])}</strong>（${esc(n.postalStart)} ~ ${esc(n.postalEnd)}）· 每箱 ${fmtRate(n.satang)} · 原封盒 ${fmtRate(n.itemSatang)}</li>`);
    });
    diff.updated.forEach(({ next: n }) => {
      changeLines.push(`<li><span class="l-badge blue">修改</span> <strong>${esc(n.zoneName['zh-Hans'])}</strong>（${esc(n.postalStart)} ~ ${esc(n.postalEnd)}）· 每箱 ${fmtRate(n.satang)} · 原封盒 ${fmtRate(n.itemSatang)} · ${n.active ? '启用' : '停用'}</li>`);
    });
    diff.removed.forEach(o => {
      changeLines.push(`<li><span class="l-badge red">删除</span> <strong>${esc(zoneDisplayName(o, 'zh-Hans'))}</strong>（${esc(postalRangeText(o))}）</li>`);
    });

    body.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h2 style="margin:0;font-size:1.08rem">确认保存邮费配置？</h2>
      <button type="button" class="luka-icon-btn" id="szc-x">${D.ICONS.close}</button>
    </div>
    <div class="luka-tonal-well" style="display:grid;gap:8px;font-size:0.82rem;margin-bottom:12px">
      <div>保存后共生效 <strong>${activeCount}</strong> 条邮编运费（总计 ${validated.items.length} 条），申请发货期限 <strong>${validated.days} 天</strong>。</div>
      ${changeLines.length
        ? `<div style="font-weight:700;color:#262626">本次变更明细：</div><ul class="sz-confirm-list">${changeLines.join('')}</ul>`
        : '<div style="color:#525252">本次未检测到数值变化，确认后将退出编辑模式。</div>'}
    </div>
    <div class="sz-confirm-warn">
      ⚠️ <strong>生效提醒</strong>：确认保存后，新费率将<strong>立即影响所有新提交的发货订单</strong>；历史已下单包裹仍保留原运费不变。
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">
      <button type="button" class="luka-btn" id="szc-cancel">返回继续修改</button>
      <button type="button" class="luka-btn primary" id="szc-confirm">确认保存并生效</button>
    </div>`;

    bd.classList.remove('hidden');
    const close = () => bd.classList.add('hidden');
    document.getElementById('szc-x').onclick = close;
    document.getElementById('szc-cancel').onclick = close;
    document.getElementById('szc-confirm').onclick = function () {
      book().splice(0, book().length, ...validated.items);
      D.SITES.th.shipDeadlineDays = validated.days;
      state.shipFlat = {
        editing: false,
        rows: toDraftRows(book()),
        draftDays: D.SITES.th.shipDeadlineDays,
        dirty: false,
        error: '',
        conflictIds: []
      };
      if (window.PV_PROMOS && window.PV_PROMOS.revalueShippingVouchers) {
        window.PV_PROMOS.revalueShippingVouchers();
      }
      state.opsToastType = '';
      state.opsToast = `邮费配置已保存生效（共 ${validated.items.length} 条，启用 ${activeCount} 条），前台与下方试算已实时更新。`;
      close();
      rerender();
    };
  }

  // Clean Flat Single-Table Admin Page: ful-shipping-zones
  function renderPage(state) {
    ensureState(state);
    const t = langHelper(state);
    const sf = state.shipFlat;
    const isEdit = !!sf.editing;
    const displayRows = isEdit ? sf.rows : toDraftRows(book());
    const test = state.shipTest;
    const testRes = computeTestQuote(test, state.adminLang || 'zh-Hans');
    const conflictSet = new Set(sf.conflictIds || []);

    return `<div data-no-i18n="1">
      <div class="luka-page-head">
        <div>
          <h1>${t('邮费配置', '運費設定', 'Shipping Rates')}</h1>
          <p>${t(
            '按邮编范围配置运费：裸卡 1 格、评级卡/散包 5 格，每 15 格装 1 箱（发 1 张卡也按 1 箱起收）；原封盒/整箱单独按件收费。留空表示该项不支持配送，保价费率填 0 免收保价。',
            '依郵遞區號範圍設定運費：裸卡 1 格、評級卡/散包 5 格，每 15 格裝 1 箱（寄 1 張卡也按 1 箱起收）；原封盒/整箱單獨按件收費。',
            'Configure shipping by postal range: raw cards take 1 slot, slabs & packs take 5 slots (15 slots = 1 box, 1 box minimum); sealed boxes/cases are billed per piece.'
          )}</p>
        </div>
        <div class="sz-deadline-box">
          <span>申请发货期限：</span>
          ${isEdit
            ? `<input type="number" id="sz-site-days" class="luka-input num" min="3" max="7" step="1" value="${sf.draftDays}" style="width:58px;height:30px"><span>天</span>`
            : `<strong class="num">${D.SITES.th.shipDeadlineDays} 天</strong>`}
        </div>
      </div>

      ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${esc(state.opsToast)}</div>` : ''}
      ${sf.error ? `<div class="luka-toast is-err" role="alert">${esc(sf.error)}</div>` : ''}
      ${isEdit ? '<div class="sz-edit-banner">当前处于<strong>编辑模式</strong>：修改完成后请点击「保存配置」并二次确认，未保存前不会影响线上运费。</div>' : ''}

      <!-- Single Flat Table (Read-only by default, Editable after clicking 编辑配置) -->
      <section class="luka-card" style="padding:0;margin-bottom:14px">
        <div class="sz-card-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong>泰国邮编运费表（${displayRows.length} 条）</strong>
            ${isEdit
              ? (sf.dirty ? '<span class="l-badge amber">编辑中 · 有未保存修改</span>' : '<span class="l-badge blue">编辑模式</span>')
              : '<span class="l-badge green">当前生效中 · 只读展示</span>'}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${isEdit ? `
              <button type="button" class="luka-btn" id="sz-add-row">+ 添加一行</button>
              <button type="button" class="luka-btn" id="sz-cancel-edit">取消编辑</button>
              <button type="button" class="luka-btn primary" id="sz-save-all">保存配置</button>
            ` : `
              <button type="button" class="luka-btn primary" id="sz-enter-edit">编辑配置</button>
            `}
          </div>
        </div>

        <div class="luka-table-wrap">
          <table class="luka-table sz-flat-table">
            <thead>
              <tr>
                <th style="width:36px">#</th>
                <th style="min-width:190px">区域名称</th>
                <th style="min-width:205px">邮编范围（5 位数字）</th>
                <th style="width:132px;${isEdit ? '' : 'text-align:right'}">每箱运费 (฿)<div class="sz-th-sub">每 15 格 1 箱</div></th>
                <th style="width:132px;${isEdit ? '' : 'text-align:right'}">原封盒运费 (฿)<div class="sz-th-sub">按件计费</div></th>
                <th style="width:112px;${isEdit ? '' : 'text-align:right'}">保价费率 (%)<div class="sz-th-sub">填 0 免保价</div></th>
                <th style="width:115px;${isEdit ? '' : 'text-align:right'}">最低保价 (฿)<div class="sz-th-sub">保价保底额</div></th>
                <th style="width:76px;text-align:center">状态</th>
                ${isEdit ? '<th style="width:68px">操作</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${displayRows.length ? displayRows.map((row, idx) => {
                const isErr = isEdit && conflictSet.has(row.id);
                const insZero = Number(row.insPct) === 0;
                const i18nDone = [row.nameEn, row.nameTh, row.nameTw].filter(Boolean).length;

                if (!isEdit) {
                  const subNames = [row.nameEn, row.nameTh].filter(v => v && v !== row.nameZh).join(' · ');
                  return `<tr class="${!row.active ? 'sz-row-off' : ''}">
                    <td class="mono" style="color:#737373">${idx + 1}</td>
                    <td>
                      <strong>${esc(row.nameZh)}</strong>
                      ${subNames ? `<div style="font-size:0.73rem;color:#737373;margin-top:2px">${esc(subNames)}</div>` : ''}
                    </td>
                    <td class="mono"><strong>${esc(row.postalStart)} ~ ${esc(row.postalEnd)}</strong></td>
                    <td class="num" style="text-align:right">${row.rateBox === '' ? '<span style="color:#737373">不支持</span>' : `<strong>฿${Number(row.rateBox).toFixed(2)}</strong>`}</td>
                    <td class="num" style="text-align:right">${row.rateItem === '' ? '<span style="color:#737373">不支持</span>' : `<strong>฿${Number(row.rateItem).toFixed(2)}</strong>`}</td>
                    <td class="num" style="text-align:right">${insZero ? '<span class="l-badge green">免保价</span>' : `${Number(row.insPct).toFixed(2)}%`}</td>
                    <td class="num" style="text-align:right">${insZero ? '<span style="color:#737373">—</span>' : `฿${Number(row.insMin || 0).toFixed(2)}`}</td>
                    <td style="text-align:center">${row.active ? '<span class="l-badge green">已启用</span>' : '<span class="l-badge gray">已停用</span>'}</td>
                  </tr>`;
                }

                return `<tr class="${isErr ? 'sz-row-err' : ''} ${!row.active ? 'sz-row-off' : ''}">
                  <td class="mono" style="color:#737373">${idx + 1}</td>
                  <td>
                    <div class="sz-name-cell">
                      <input type="text" class="luka-input" data-sz-f="nameZh" data-sz-i="${idx}" placeholder="如：曼谷都会区" value="${esc(row.nameZh)}">
                      <button type="button" class="luka-btn sm sz-i18n-btn" data-sz-i18n="${idx}" title="配置英文、泰文、繁中名称">多语言${i18nDone ? ` (${i18nDone})` : ''}</button>
                    </div>
                  </td>
                  <td>
                    <div class="sz-zip-cell">
                      <input type="text" class="luka-input mono" data-sz-f="postalStart" data-sz-i="${idx}" maxlength="5" inputmode="numeric" placeholder="10000" value="${esc(row.postalStart)}">
                      <span style="color:#737373">~</span>
                      <input type="text" class="luka-input mono" data-sz-f="postalEnd" data-sz-i="${idx}" maxlength="5" inputmode="numeric" placeholder="12999" value="${esc(row.postalEnd)}">
                    </div>
                  </td>
                  <td>
                    <input type="number" class="luka-input num" data-sz-f="rateBox" data-sz-i="${idx}" min="0" step="0.01" placeholder="留空不支持" value="${esc(row.rateBox)}">
                  </td>
                  <td>
                    <input type="number" class="luka-input num" data-sz-f="rateItem" data-sz-i="${idx}" min="0" step="0.01" placeholder="留空不支持" value="${esc(row.rateItem)}">
                  </td>
                  <td>
                    <input type="number" class="luka-input num" data-sz-f="insPct" data-sz-i="${idx}" min="0" max="10" step="0.01" value="${esc(row.insPct)}">
                  </td>
                  <td>
                    <input type="number" class="luka-input num" data-sz-f="insMin" data-sz-i="${idx}" min="0" step="0.01" value="${esc(insZero ? '0' : row.insMin)}" ${insZero ? 'disabled' : ''}>
                  </td>
                  <td style="text-align:center">
                    <button type="button" role="switch" aria-checked="${!!row.active}" class="luka-switch ${row.active ? 'on' : ''}" data-sz-toggle="${idx}"><span class="luka-switch-thumb"></span></button>
                  </td>
                  <td>
                    <button type="button" class="luka-btn sm" data-sz-del="${idx}">删除</button>
                  </td>
                </tr>`;
              }).join('') : `<tr><td colspan="${isEdit ? 9 : 8}" style="text-align:center;color:#737373;padding:24px">暂无邮编运费，点击右上角「${isEdit ? '+ 添加一行' : '编辑配置'}」开始配置。</td></tr>`}
            </tbody>
          </table>
        </div>

        <div class="sz-table-foot">
          <span>说明：同一国家下已启用的邮编范围不能重叠；修改保存后仅对新申请的发货生效，历史已下单包裹保持原运费。</span>
        </div>
      </section>

      <!-- Clean Bottom Shipping Fee Calculator -->
      <section class="luka-card sz-tester-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>运费试算测试</strong>
          <span style="font-size:0.76rem;color:#737373">按当前已生效的运费表试算；例如输入 10110（曼谷）或 99999（未覆盖地区）</span>
        </div>
        <div class="sz-tester-inputs">
          <label>收件邮编<input type="text" id="sz-test-zip" class="luka-input mono" maxlength="5" inputmode="numeric" value="${esc(test.postcode)}" placeholder="如 10110"></label>
          <label>裸卡数量 (1格/张)<input type="number" id="sz-test-raw" class="luka-input num" min="0" max="100" value="${test.rawCount}"></label>
          <label>评级卡/散包 (5格/件)<input type="number" id="sz-test-graded" class="luka-input num" min="0" max="50" value="${test.gradedCount}"></label>
          <label>原封盒/整箱 (按件)<input type="number" id="sz-test-sealed" class="luka-input num" min="0" max="50" value="${test.sealedCount}"></label>
          <label>商品总价值 (฿)<input type="number" id="sz-test-fmv" class="luka-input num" min="0" step="10" value="${test.fmv}"></label>
        </div>
        ${testRes.ok ? `
          <div class="sz-test-result is-ok">
            <div class="sz-test-breakdown num">
              <span class="l-badge green">命中：${esc(zoneDisplayName(testRes.postal, state.adminLang || 'zh-Hans'))}</span>
              ${testRes.emptyItems
                ? '<span style="color:#525252">请至少填写 1 件商品查看运费</span>'
                : `<span>卡箱：${testRes.totalSlots} 格（${testRes.totalBoxes} 箱）<strong>฿${testRes.boxFee.toFixed(2)}</strong></span>
                   <span>原封盒：${testRes.totalPieces} 件 <strong>฿${testRes.itemFee.toFixed(2)}</strong></span>
                   <span>保价：${testRes.postal.insurancePct === 0 ? '<strong>免收</strong>' : `<strong>฿${testRes.insFee.toFixed(2)}</strong>`}</span>
                   <span class="sz-test-total">应付合计：<strong>฿${testRes.totalFee.toFixed(2)}</strong></span>`}
            </div>
          </div>
        ` : `
          <div class="sz-test-result is-err" role="alert">
            <span class="l-badge red">不可配送</span>
            <strong>${esc(testRes.message)}</strong>
            <span style="font-size:0.78rem;color:#7F1D1D">（玩家申请发货时将直接拦截提示）</span>
          </div>
        `}
      </section>
    </div>`;
  }

  function bindPage(mount, state, rerender) {
    if (state.adminView !== 'ful-shipping-zones') return;
    ensureState(state);
    const sf = state.shipFlat;
    const test = state.shipTest;

    // Enter edit mode
    const enterEditBtn = mount.querySelector('#sz-enter-edit');
    if (enterEditBtn) {
      enterEditBtn.onclick = function () {
        state.shipFlat = {
          editing: true,
          rows: toDraftRows(book()),
          draftDays: D.SITES.th.shipDeadlineDays,
          dirty: false,
          error: '',
          conflictIds: []
        };
        state.opsToast = '';
        rerender();
      };
    }

    // Cancel edit mode
    const cancelEditBtn = mount.querySelector('#sz-cancel-edit');
    if (cancelEditBtn) {
      cancelEditBtn.onclick = function () {
        state.shipFlat = {
          editing: false,
          rows: toDraftRows(book()),
          draftDays: D.SITES.th.shipDeadlineDays,
          dirty: false,
          error: '',
          conflictIds: []
        };
        state.opsToast = '';
        rerender();
      };
    }

    if (sf.editing) {
      // Site deadline input in edit mode
      const daysEl = mount.querySelector('#sz-site-days');
      if (daysEl) {
        daysEl.addEventListener('input', function () {
          sf.draftDays = daysEl.value;
          sf.dirty = true;
          sf.error = '';
        });
      }

      // Inline inputs binding
      mount.querySelectorAll('[data-sz-f]').forEach(el => {
        const idx = parseInt(el.getAttribute('data-sz-i'), 10);
        const field = el.getAttribute('data-sz-f');
        el.addEventListener('input', function () {
          const row = sf.rows[idx];
          if (!row) return;
          row[field] = el.value;
          sf.dirty = true;
          sf.error = '';
          sf.conflictIds = [];
          if (field === 'insPct') {
            const tr = el.closest('tr');
            const minEl = tr && tr.querySelector('[data-sz-f="insMin"]');
            if (minEl) {
              const isZero = Number(el.value) === 0;
              minEl.disabled = isZero;
              if (isZero) {
                minEl.value = '0';
                row.insMin = '0';
              }
            }
          }
        });
      });

      // Toggle active switch
      mount.querySelectorAll('[data-sz-toggle]').forEach(btn => {
        btn.onclick = function () {
          const idx = parseInt(btn.getAttribute('data-sz-toggle'), 10);
          const row = sf.rows[idx];
          if (!row) return;
          row.active = !row.active;
          sf.dirty = true;
          sf.error = '';
          sf.conflictIds = [];
          rerender();
        };
      });

      // Per-row i18n modal
      mount.querySelectorAll('[data-sz-i18n]').forEach(btn => {
        btn.onclick = function () {
          const idx = parseInt(btn.getAttribute('data-sz-i18n'), 10);
          const row = sf.rows[idx];
          if (row) openI18nModal(row, state, rerender);
        };
      });

      // Delete row
      mount.querySelectorAll('[data-sz-del]').forEach(btn => {
        btn.onclick = function () {
          const idx = parseInt(btn.getAttribute('data-sz-del'), 10);
          if (idx >= 0 && idx < sf.rows.length) {
            sf.rows.splice(idx, 1);
            sf.dirty = true;
            sf.error = '';
            sf.conflictIds = [];
            rerender();
          }
        };
      });

      // Add row
      const addBtn = mount.querySelector('#sz-add-row');
      if (addBtn) {
        addBtn.onclick = function () {
          const n = sf.rows.length + 1;
          sf.rows.push({
            id: 'ZN-' + Date.now() + '-' + n,
            zone: 'TH-Z' + String(n).padStart(2, '0'),
            wh: 'TH_MAIN',
            active: true,
            rev: 0,
            boxSlotCapacity: 15,
            nameZh: '',
            nameEn: '',
            nameTh: '',
            nameTw: '',
            postalStart: '',
            postalEnd: '',
            rateBox: '60',
            rateItem: '80',
            insPct: '1.5',
            insMin: '10'
          });
          sf.dirty = true;
          sf.error = '';
          sf.conflictIds = [];
          rerender();
          const lastIdx = sf.rows.length - 1;
          mount.querySelector(`[data-sz-f="nameZh"][data-sz-i="${lastIdx}"]`)?.focus();
        };
      }

      // Save -> Validate first -> Open 2nd confirmation modal
      const saveBtn = mount.querySelector('#sz-save-all');
      if (saveBtn) {
        saveBtn.onclick = function () {
          const res = validateFlatRows(sf.rows, sf.draftDays);
          if (!res.ok) {
            sf.error = res.msg;
            sf.conflictIds = res.conflictIds || [];
            state.opsToast = '';
            rerender();
            return;
          }
          sf.error = '';
          sf.conflictIds = [];
          openSaveConfirmModal(res, state, rerender);
        };
      }
    }

    // Bottom calculator inputs (always usable in both read-only and edit modes)
    const bindTestInput = (id, key, isNum) => {
      const el = mount.querySelector('#' + id);
      if (!el) return;
      el.addEventListener('input', function () {
        test[key] = isNum ? el.value : el.value.trim();
        rerender();
      });
    };
    bindTestInput('sz-test-zip', 'postcode', false);
    bindTestInput('sz-test-raw', 'rawCount', true);
    bindTestInput('sz-test-graded', 'gradedCount', true);
    bindTestInput('sz-test-sealed', 'sealedCount', true);
    bindTestInput('sz-test-fmv', 'fmv', true);
  }

  const valid = r =>
    r &&
    r.active !== false &&
    r.wh === 'TH_MAIN' &&
    r.approved === true &&
    Number.isSafeInteger(r.rev) &&
    r.rev > 0 &&
    (!r.until || (/^\d{4}-\d{2}-\d{2}$/.test(r.until) && r.until >= day())) &&
    [r.insurancePct, r.insuranceMinRM].every(x => Number.isFinite(x) && x >= 0);

  function verifiedForShop(p) {
    return (
      p?.country === 'TH' &&
      p?.snapshotSite === 'th' &&
      p.addressSnapshot?.country === 'TH' &&
      p.tariffVersion > 0 &&
      p.wh === 'TH_MAIN' &&
      ((p.paymentStatus === 'NOT_REQUIRED' && p.feePaidRM === 0) ||
        (p.paymentStatus === 'PAID' && p.feePaidRM > 0 && p.paymentProof === p.id))
    );
  }

  return { rates, bind, renderPage, bindPage, valid, verifiedForShop, day, validateFlatRows };
})();

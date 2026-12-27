// V10.8 页面 ④ 典藏卡包配置（纯 TCG 宝可梦/海贼王 · Base 自动补余 100% · 10,000 抽蒙特卡洛模拟 · 1e8 单卡权重表 · 完整保留 100 款包面与拖拽排版器）
window.PV_ADMIN_STUDIO = (function () {
  const D = window.PV_DATA;
  const F = window.PV_FOIL;
  const drafts = window.PV_ADMIN_STUDIO_DRAFTS;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  let draftSeq = 0;

  function copyWeights(w) {
    const c = r2(w && w.chase != null ? w.chase : 0.3), e = r2(w && w.epic != null ? w.epic : 2.4), r = r2(w && w.rare != null ? w.rare : 12.0);
    return { chase: c, epic: e, rare: r, base: r2(100 - c - e - r) };
  }
  function defaultOrder(pack) { return pack.sortOrder != null ? Number(pack.sortOrder) : (D.PACKS.indexOf(pack) + 1) * 10; }
  function copyCoverLayers(layers) {
    return Array.isArray(layers) ? layers.map(function (layer) { return Object.assign({}, layer); }) : [];
  }
  function defaultCoverLayers(pack) {
    return Array.isArray(pack.coverLayers)
      ? copyCoverLayers(pack.coverLayers)
      : copyCoverLayers(F.getPresetLayers(D.getPoolForPack(pack.id), '2'));
  }

  function ensurePackDraft(state) {
    if (!state.packStudio) {
      const p0 = D.PACKS.find(function (p) { return p.id === 'crown-chase'; }) || D.PACKS[0];
      state.packStudio = { packId: p0.id, targetMarginPct: 16, foilFamily: 'luxury', foilQuery: '', layerIdx: 0, showTable: true, simResult: null };
    }
    if (!state.packStudio.skuPicker) {
      state.packStudio.skuPicker = { open: false, query: '', fmvMin: '', fmvMax: '', graded: 'ALL', gradeEntity: 'ALL', page: 1, pageSize: 10, pageSelected: [] };
    }
    if (!state.packStudio.autofill) {
      state.packStudio.autofill = {
        open: false,
        formFilter: 'ALL',
        mode: 'REPLACE',
        rules: [
          { tier: 'chase', label: '大奖档 Chase', min: '1000', max: '', maxCount: 3 },
          { tier: 'epic', label: '史诗档 Epic', min: '250', max: '999', maxCount: 6 },
          { tier: 'rare', label: '稀有档 Rare', min: '60', max: '249', maxCount: 10 },
          { tier: 'base', label: '基础档 Base', min: '1', max: '59', maxCount: 15 }
        ]
      };
    }
    return state.packStudio;
  }

  function runAutofillPreview(cat, af) {
    const form = af.formFilter || 'ALL';
    const eligiblePool = [];
    let excludedCount = 0;
    D.POOL_ITEMS.forEach(function (it) {
      if (it.cats && it.cats.indexOf(cat) < 0) return;
      if (!skuEligibility(it).ok) { excludedCount += 1; return; }
      if (form === 'GRADED' && !it.gradeEntity) return;
      if (form === 'RAW' && it.gradeEntity) return;
      eligiblePool.push(it);
    });
    eligiblePool.sort(function (a, b) {
      if (Number(b.valRM || 0) !== Number(a.valRM || 0)) return Number(b.valRM || 0) - Number(a.valRM || 0);
      return String(a.id).localeCompare(String(b.id));
    });

    const used = new Set();
    const byTier = {};
    const matched = [];
    const warnings = [];
    const rules = Array.isArray(af.rules) ? af.rules : [];

    rules.forEach(function (r) {
      const minV = r.min !== '' && r.min != null ? Number(r.min) : null;
      const maxV = r.max !== '' && r.max != null ? Number(r.max) : null;
      const cap = Math.min(30, Math.max(1, parseInt(r.maxCount, 10) || 1));
      const hits = [];
      eligiblePool.forEach(function (it) {
        if (used.has(it.id) || hits.length >= cap) return;
        const val = Number(it.valRM || 0);
        if (minV != null && !Number.isNaN(minV) && val < minV) return;
        if (maxV != null && !Number.isNaN(maxV) && val > maxV) return;
        used.add(it.id);
        hits.push(it);
        matched.push({ item: it, tier: r.tier });
      });
      byTier[r.tier] = hits;
      if (hits.length === 0) {
        warnings.push(`${r.label} 命中 0 张可入池 SKU（绝不静默折叠概率，请放宽 FMV 区间或回填后手动补卡）`);
      } else if (hits.length < cap) {
        warnings.push(`${r.label} 上限 ${cap} 张，当前仅命中 ${hits.length} 张可入池 SKU`);
      }
    });

    return { matched: matched, byTier: byTier, warnings: warnings, excludedCount: excludedCount };
  }

  function renderAutofillModal(v, af) {
    if (!af || !af.open) return '';
    const cat = v.cat || 'pkm';
    const preview = runAutofillPreview(cat, af);
    const hasZeroTier = (af.rules || []).some(function (r) { return (preview.byTier[r.tier] || []).length === 0; });
    const ruleRows = (af.rules || []).map(function (r, idx) {
      const cnt = (preview.byTier[r.tier] || []).length;
      const tone = cnt === 0 ? 'red' : (cnt < (parseInt(r.maxCount, 10) || 1) ? 'amber' : 'green');
      return `<tr>
        <td><strong>${D.esc(r.label)}</strong></td>
        <td>
          <div class="luka-sku-picker-range">
            <input type="number" min="0" step="1" class="luka-input num" data-af-min="${idx}" value="${D.esc(r.min)}" placeholder="最低">
            <span style="color:#737373">~</span>
            <input type="number" min="0" step="1" class="luka-input num" data-af-max="${idx}" value="${D.esc(r.max)}" placeholder="不限">
          </div>
        </td>
        <td style="width:110px">
          <input type="number" min="1" max="30" step="1" class="luka-input num" data-af-cap="${idx}" value="${D.esc(r.maxCount)}">
        </td>
        <td><span class="l-badge ${tone}">命中 ${cnt} / ${D.esc(r.maxCount)} 张</span></td>
      </tr>`;
    }).join('');

    return `<div class="luka-dialog-backdrop" id="ps-af-backdrop" role="dialog" aria-modal="true" aria-labelledby="ps-af-title">
      <div class="luka-dialog" style="max-width:780px;max-height:88vh;display:flex;flex-direction:column">
        <div class="luka-sku-picker-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 id="ps-af-title" style="margin:0;font-size:1rem;font-weight:700">✨ 按规则一键填充草稿（S2.6 辅助工具）</h2>
            <span class="l-badge blue">自动锁定卡包 IP：${D.esc(ipDisplayName(cat))}</span>
          </div>
          <button type="button" class="luka-icon-btn" id="ps-af-close" aria-label="关闭弹窗">✕</button>
        </div>
        <div style="padding:12px 16px;overflow-y:auto;display:grid;gap:12px">
          <div style="padding:9px 12px;border-radius:8px;background:#EFF6FF;border:1px solid #BFDBFE;font-size:0.78rem;color:#1E3A8A;line-height:1.45">
            <strong>安全红线提示：</strong>本工具<strong>仅一次性筛选当前可入池 SKU 回填到草稿清单</strong>供运营逐卡审查与微调，<strong>绝不自动发布</strong>、<strong>绝不动态绑定线上奖池</strong>；未选源 / 现货 &lt;= 5 / 孤品 / 缺图价 SKU 已自动剔除（本次过滤 ${preview.excludedCount} 张不可入池 SKU）。
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <label style="display:grid;gap:4px;font-size:0.78rem;font-weight:600;color:#404040">卡牌形态筛选
              <select class="luka-select" id="ps-af-form">
                <option value="ALL" ${af.formFilter === 'ALL' ? 'selected' : ''}>全部形态（评级卡 + 裸卡）</option>
                <option value="GRADED" ${af.formFilter === 'GRADED' ? 'selected' : ''}>仅已评级（评级卡）</option>
                <option value="RAW" ${af.formFilter === 'RAW' ? 'selected' : ''}>仅未评级（裸卡）</option>
              </select>
            </label>
            <label style="display:grid;gap:4px;font-size:0.78rem;font-weight:600;color:#404040">草稿回填方式
              <select class="luka-select" id="ps-af-mode">
                <option value="REPLACE" ${af.mode === 'REPLACE' ? 'selected' : ''}>替换当前草稿 SKU 清单</option>
                <option value="MERGE" ${af.mode === 'MERGE' ? 'selected' : ''}>合并追加至当前草稿（自动去重）</option>
              </select>
            </label>
          </div>
          <div class="luka-table-wrap">
            <table class="luka-table">
              <thead><tr><th>目标档位（高档优先防重复）</th><th>核准 FMV 区间（THB）</th><th>最多拉取张数</th><th>实时可入池命中预览</th></tr></thead>
              <tbody>${ruleRows}</tbody>
            </table>
          </div>
          ${preview.warnings.length ? `<div style="padding:8px 11px;border-radius:8px;background:${hasZeroTier ? '#FEF2F2' : '#FFFBEB'};border:1px solid ${hasZeroTier ? '#FECACA' : '#FDE68A'};font-size:0.77rem;color:${hasZeroTier ? '#991B1B' : '#92400E'}">
            <strong>档位缺口提醒（严禁静默折叠概率）：</strong>
            <ul style="margin:4px 0 0;padding-left:16px">${preview.warnings.map(function (w) { return `<li>${D.esc(w)}</li>`; }).join('')}</ul>
          </div>` : ''}
          <div>
            <div style="font-size:0.78rem;font-weight:700;color:#171717;margin-bottom:6px">拟回填草稿明细预览（共 ${preview.matched.length} 张，回填后可在主界面逐卡删改）</div>
            <div style="display:flex;flex-wrap:wrap;gap:5px;max-height:110px;overflow-y:auto">
              ${preview.matched.length === 0 ? '<span style="font-size:0.78rem;color:#991B1B">当前规则未命中任何可入池 SKU，请放宽 FMV 区间。</span>' : preview.matched.map(function (m) {
                const tone = m.tier === 'chase' ? 'orange' : m.tier === 'epic' ? 'blue' : m.tier === 'rare' ? 'green' : 'gray';
                return `<span class="l-badge ${tone}">${D.esc(m.tier.toUpperCase())} · ${D.esc(m.item.title.slice(0, 18))} (฿${m.item.valRM})</span>`;
              }).join('')}
            </div>
          </div>
        </div>
        <div class="luka-sku-picker-foot">
          <span style="font-size:0.76rem;color:#525252">点击右侧按钮仅回填草稿，需人工审查并通过 5.5% 净毛利校验后手动发布。</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="luka-btn sm" id="ps-af-cancel">取消</button>
            <button type="button" class="luka-btn sm primary" id="ps-af-apply" ${preview.matched.length === 0 ? 'disabled' : ''}>回填到草稿供审查（不发布 · ${preview.matched.length} 张）</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function ipDisplayName(cat) {
    return cat === 'op' ? '海贼王 (OP)' : '宝可梦 (PKM)';
  }

  function skuAvail(it) {
    return it.supplyMode === 'PREORDER_QUOTA'
      ? Math.max(0, (it.futuresQuota || 0) - (it.futuresHeld || 0))
      : (it.stockQty == null ? 1 : it.stockQty);
  }

  function skuEligibility(it) {
    const avail = skuAvail(it);
    if (it.disabledForGacha || it.surgePaused) return { ok: false, label: '已熔断/停抽', tone: 'red' };
    if (it.reviewRequired) return { ok: false, label: '待复核', tone: 'amber' };
    if (avail <= 0) return { ok: false, label: '无可用库存', tone: 'red' };
    if (it.supplyMode === 'IN_VAULT' && avail <= 5) return { ok: false, label: '现货 <= 5 禁入池', tone: 'amber' };
    return {
      ok: true,
      label: it.supplyMode === 'PREORDER_QUOTA' ? ('先挂配额 ' + avail) : ('现货可用 ' + avail),
      tone: 'green'
    };
  }

  function filterPickerSkus(cat, pk) {
    const q = String(pk.query || '').trim().toLowerCase();
    const minVal = pk.fmvMin !== '' && pk.fmvMin != null ? Number(pk.fmvMin) : null;
    const maxVal = pk.fmvMax !== '' && pk.fmvMax != null ? Number(pk.fmvMax) : null;
    const graded = pk.graded || 'ALL';
    const entity = graded === 'RAW' ? 'ALL' : (pk.gradeEntity || 'ALL');
    return D.POOL_ITEMS.filter(function (it) {
      if (it.cats && it.cats.indexOf(cat) < 0) return false;
      if (q) {
        const hay = (String(it.title || '') + ' ' + String(it.sku || '') + ' ' + String(it.id || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      if (minVal != null && !Number.isNaN(minVal) && Number(it.valRM) < minVal) return false;
      if (maxVal != null && !Number.isNaN(maxVal) && Number(it.valRM) > maxVal) return false;
      const isGraded = !!it.gradeEntity;
      if (graded === 'GRADED' && !isGraded) return false;
      if (graded === 'RAW' && isGraded) return false;
      if (entity !== 'ALL' && String(it.gradeEntity || '').toUpperCase() !== entity) return false;
      return true;
    });
  }

  function renderPickerTableHtml(cat, pk, inPackIds) {
    const all = filterPickerSkus(cat, pk);
    const pageSize = [10, 20, 50].indexOf(Number(pk.pageSize)) >= 0 ? Number(pk.pageSize) : 10;
    const total = all.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    pk.page = Math.min(Math.max(1, Number(pk.page) || 1), totalPages);
    const start = (pk.page - 1) * pageSize;
    const rows = all.slice(start, start + pageSize);
    const selSet = new Set(pk.pageSelected || []);
    const inPackSet = new Set(inPackIds || []);
    const eligibleOnPage = rows.filter(function (it) { return skuEligibility(it).ok; });
    const allPageSelected = eligibleOnPage.length > 0 && eligibleOnPage.every(function (it) { return selSet.has(it.id); });

    const selBarHtml = selSet.size > 0
      ? `<div class="luka-sku-picker-selbar has-selection">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span>已选择了 <strong class="num" style="font-size:0.92rem">${selSet.size}</strong> 张 SKU</span>
            <button type="button" class="luka-btn sm" id="ps-pk-clear-top">快捷清空</button>
          </div>
          <span style="font-size:12px;color:#1D4ED8">当前卡包奖池已有 ${inPackSet.size} 张 · 翻页自动清空当前页选中</span>
        </div>`
      : `<div class="luka-sku-picker-selbar">
          <span>已选择了 <strong class="num">0</strong> 张 SKU（勾选左侧复选框可多选，翻页自动清空上一页选中）</span>
          <span style="font-size:12px;color:#525252">当前卡包奖池已有 <strong>${inPackSet.size}</strong> 张</span>
        </div>`;

    if (!rows.length) {
      return {
        total: 0, totalPages: 1, page: 1, pageSize: pageSize, selCount: selSet.size, inPackCount: inPackSet.size,
        tableHtml: selBarHtml + '<div class="luka-tonal-well" style="text-align:center;padding:28px 16px;color:#525252">当前筛选条件下暂无归属「' + D.esc(ipDisplayName(cat)) + '」的 SKU，请放宽卡名、FMV 范围或评级筛选条件。</div>'
      };
    }

    const bodyRows = rows.map(function (it) {
      const elig = skuEligibility(it);
      const checked = selSet.has(it.id);
      const alreadyIn = inPackSet.has(it.id);
      const gradeBadge = it.gradeEntity
        ? `<span class="l-badge blue">${D.esc(it.gradeEntity)} ${D.esc(it.gradeScore || '')}${it.gradeLabel ? ' · ' + D.esc(it.gradeLabel) : ''}</span>`
        : '<span class="l-badge gray">未评级 · 裸卡</span>';
      const tierTone = it.tier === 'chase' ? 'orange' : it.tier === 'epic' ? 'blue' : it.tier === 'rare' ? 'green' : 'gray';
      const thumb = it.rawArt || it.img || '';
      return `<tr class="luka-sku-picker-row ${checked ? 'is-selected' : ''} ${!elig.ok ? 'is-disabled' : ''}">
        <td style="width:36px;text-align:center"><input type="checkbox" data-pk-chk="${D.esc(it.id)}" ${checked ? 'checked' : ''} ${!elig.ok ? 'disabled title="不可入池"' : ''}></td>
        <td class="mono" style="white-space:nowrap">${D.esc(it.sku || it.id)}</td>
        <td>
          <div style="display:flex;align-items:center;gap:8px;min-width:180px">
            ${thumb ? `<img class="luka-sku-picker-thumb" src="${D.esc(thumb)}" alt="" loading="lazy">` : '<div class="luka-sku-picker-thumb"></div>'}
            <div style="min-width:0">
              <div style="font-weight:700;color:#171717;line-height:1.3;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span>${D.esc(it.title)}</span>
                ${alreadyIn ? '<span class="l-badge green">已在奖池</span>' : ''}
              </div>
              <div style="font-size:12px;color:#525252">${it.year ? D.esc(it.year) + ' · ' : ''}${D.esc(it.oracleSource || '人工核价')}</div>
            </div>
          </div>
        </td>
        <td><span class="l-badge gray">${D.esc(ipDisplayName(cat))}</span></td>
        <td>${gradeBadge}</td>
        <td><span class="l-badge ${tierTone}">${D.esc(it.tierLabel || it.tier)}</span></td>
        <td class="num" style="text-align:right;font-weight:700;white-space:nowrap">THB ${Number(it.valRM || 0).toLocaleString('en-US')}</td>
        <td><span class="l-badge ${elig.tone}">${D.esc(elig.label)}</span></td>
      </tr>`;
    }).join('');

    return {
      total: total, totalPages: totalPages, page: pk.page, pageSize: pageSize, selCount: selSet.size, inPackCount: inPackSet.size,
      tableHtml: `${selBarHtml}<div class="luka-table-wrap"><table class="luka-table">
        <thead><tr>
          <th style="width:36px;text-align:center"><input type="checkbox" id="ps-pk-check-all" ${allPageSelected ? 'checked' : ''} ${eligibleOnPage.length === 0 ? 'disabled' : ''} title="全选当前页可入池 SKU"></th>
          <th>SKU 编码</th>
          <th>卡牌名称</th>
          <th>归属 IP</th>
          <th>评级状态 / 公司</th>
          <th>默认档位</th>
          <th style="text-align:right">核准 FMV</th>
          <th>供给 / 入池状态</th>
        </tr></thead>
        <tbody>${bodyRows}</tbody>
      </table></div>`
    };
  }

  function renderPickerFootHtml(meta) {
    const pages = [];
    for (let p = 1; p <= meta.totalPages; p++) {
      pages.push(`<button type="button" class="luka-btn sm ${p === meta.page ? 'primary' : ''}" data-pk-page="${p}">${p}</button>`);
    }
    return `<div class="luka-sku-picker-pager">
      <span style="font-size:0.78rem;color:#525252">共 <strong>${meta.total}</strong> 条 · 第 <strong>${meta.page}</strong> / ${meta.totalPages} 页</span>
      <label style="display:inline-flex;align-items:center;gap:4px;font-size:0.78rem;color:#404040">每页
        <select class="luka-select" id="ps-pk-pagesize" style="height:27px;padding:0 6px;font-size:0.76rem">
          <option value="10" ${meta.pageSize === 10 ? 'selected' : ''}>10 条</option>
          <option value="20" ${meta.pageSize === 20 ? 'selected' : ''}>20 条</option>
          <option value="50" ${meta.pageSize === 50 ? 'selected' : ''}>50 条</option>
        </select>
      </label>
      <button type="button" class="luka-btn sm" id="ps-pk-prev" ${meta.page <= 1 ? 'disabled' : ''}>上一页</button>
      ${pages.join('')}
      <button type="button" class="luka-btn sm" id="ps-pk-next" ${meta.page >= meta.totalPages ? 'disabled' : ''}>下一页</button>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <button type="button" class="luka-btn sm" id="ps-pk-cancel">关闭</button>
      <button type="button" class="luka-btn sm primary" id="ps-pk-apply" ${meta.selCount === 0 ? 'disabled' : ''}>加入卡包奖池 (${meta.selCount})</button>
    </div>`;
  }

  function currentPackSkuIds(v) {
    if (v.poolMode === 'CURATED' && Array.isArray(v.curatedSkus)) return v.curatedSkus;
    return D.buildCompiledRows(v, v.weights, v.formFilter, 'AUTO_BAND').rows.map(function (x) { return x.id; });
  }

  function renderSkuPickerModal(v, pk) {
    if (!pk.open) return '';
    const cat = v.cat || 'pkm';
    const meta = renderPickerTableHtml(cat, pk, currentPackSkuIds(v));
    const isRawOnly = pk.graded === 'RAW';
    return `<div class="luka-dialog-backdrop" id="ps-pk-backdrop" role="dialog" aria-modal="true" aria-labelledby="ps-pk-title">
      <div class="luka-dialog luka-sku-picker-dialog">
        <div class="luka-sku-picker-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 id="ps-pk-title" style="margin:0;font-size:1rem;font-weight:700">配置卡包奖池 SKU（分页筛选）</h2>
            <span class="l-badge blue">自动锁定卡包 IP：${D.esc(ipDisplayName(cat))}</span>
          </div>
          <button type="button" class="luka-icon-btn" id="ps-pk-close" aria-label="关闭弹窗">✕</button>
        </div>
        <div class="luka-sku-picker-filters">
          <label>卡名 / SKU 编码模糊搜索
            <input type="search" class="luka-input" id="ps-pk-q" value="${D.esc(pk.query || '')}" placeholder="输入卡名或 SKU，如 Charizard / Pikachu / SV4a...">
          </label>
          <label>FMV 价格范围（THB）
            <div class="luka-sku-picker-range">
              <input type="number" min="0" step="1" class="luka-input num" id="ps-pk-min" value="${D.esc(pk.fmvMin)}" placeholder="最低">
              <span style="color:#737373">~</span>
              <input type="number" min="0" step="1" class="luka-input num" id="ps-pk-max" value="${D.esc(pk.fmvMax)}" placeholder="最高">
            </div>
          </label>
          <label>是否评级
            <select class="luka-select" id="ps-pk-graded">
              <option value="ALL" ${pk.graded === 'ALL' ? 'selected' : ''}>全部形态</option>
              <option value="GRADED" ${pk.graded === 'GRADED' ? 'selected' : ''}>仅已评级（评级卡）</option>
              <option value="RAW" ${pk.graded === 'RAW' ? 'selected' : ''}>仅未评级（裸卡）</option>
            </select>
          </label>
          <label>评级公司
            <select class="luka-select" id="ps-pk-entity" ${isRawOnly ? 'disabled' : ''}>
              <option value="ALL" ${pk.gradeEntity === 'ALL' ? 'selected' : ''}>全部评级公司</option>
              <option value="PSA" ${pk.gradeEntity === 'PSA' ? 'selected' : ''}>PSA</option>
              <option value="BGS" ${pk.gradeEntity === 'BGS' ? 'selected' : ''}>BGS</option>
              <option value="CGC" ${pk.gradeEntity === 'CGC' ? 'selected' : ''}>CGC</option>
              <option value="SGC" ${pk.gradeEntity === 'SGC' ? 'selected' : ''}>SGC</option>
              <option value="TAG" ${pk.gradeEntity === 'TAG' ? 'selected' : ''}>TAG</option>
              <option value="ARS" ${pk.gradeEntity === 'ARS' ? 'selected' : ''}>ARS</option>
            </select>
          </label>
          <button type="button" class="luka-btn" id="ps-pk-reset">重置筛选</button>
        </div>
        <div class="luka-sku-picker-body" id="ps-pk-body">${meta.tableHtml}</div>
        <div class="luka-sku-picker-foot" id="ps-pk-foot">${renderPickerFootHtml(meta)}</div>
      </div>
    </div>`;
  }

  function touchDraft(pack) {
    if (!pack._draft) {
      const initialIds = pack.poolMode === 'CURATED' && Array.isArray(pack.curatedSkus)
        ? pack.curatedSkus.slice()
        : D.buildCompiledRows(pack, pack.weights, pack.formFilter || 'ALL', pack.poolMode || 'AUTO_BAND').rows.map(function (x) { return x.id; });
      pack._draft = {
        title: pack.title || '', priceRM: Number(pack.priceRM) || 45, cat: pack.cat || 'pkm',
        poolMode: 'CURATED', formFilter: pack.formFilter || 'ALL',
        curatedSkus: initialIds, curatedTierMap: Object.assign({}, pack.curatedTierMap || {}),
        autoFilledReviewPending: false,
        allocMode: pack.allocMode || 'EQUAL_IN_TIER',
        skuWeightsMap: Object.assign({}, pack.skuWeightsMap || {}),
        lockedSkus: {},
        weights: copyWeights(pack.weights), tag: pack.tag || '', sortOrder: defaultOrder(pack),
        foilSkin: pack.foilSkin || '', customCoverUrl: pack.customCoverUrl || '',
        customCoverHasTitle: !!pack.customCoverHasTitle, coverLayers: defaultCoverLayers(pack)
      };
    } else {
      const d = pack._draft;
      if (!Object.prototype.hasOwnProperty.call(d, 'allocMode')) d.allocMode = pack.allocMode || 'EQUAL_IN_TIER';
      if (!Object.prototype.hasOwnProperty.call(d, 'skuWeightsMap')) d.skuWeightsMap = Object.assign({}, pack.skuWeightsMap || {});
      if (!Object.prototype.hasOwnProperty.call(d, 'lockedSkus')) d.lockedSkus = {};
      if (!Object.prototype.hasOwnProperty.call(d, 'foilSkin')) d.foilSkin = pack.foilSkin || '';
      if (!Object.prototype.hasOwnProperty.call(d, 'customCoverUrl')) d.customCoverUrl = pack.customCoverUrl || '';
      if (!Object.prototype.hasOwnProperty.call(d, 'customCoverHasTitle')) d.customCoverHasTitle = !!pack.customCoverHasTitle;
      if (!Object.prototype.hasOwnProperty.call(d, 'coverLayers')) d.coverLayers = defaultCoverLayers(pack);
    }
    return pack._draft;
  }

  function draftView(pack) {
    const d = pack._draft;
    return d
      ? Object.assign({}, pack, {
        title: d.title, priceRM: d.priceRM, cat: d.cat, poolMode: 'CURATED', formFilter: d.formFilter,
        curatedSkus: d.curatedSkus, curatedTierMap: Object.assign({}, d.curatedTierMap || {}),
        autoFilledReviewPending: !!d.autoFilledReviewPending,
        allocMode: d.allocMode || 'EQUAL_IN_TIER',
        skuWeightsMap: Object.assign({}, d.skuWeightsMap || {}),
        lockedSkus: Object.assign({}, d.lockedSkus || {}),
        weights: copyWeights(d.weights), tag: d.tag, sortOrder: d.sortOrder,
        foilSkin: Object.prototype.hasOwnProperty.call(d, 'foilSkin') ? d.foilSkin : pack.foilSkin,
        customCoverUrl: Object.prototype.hasOwnProperty.call(d, 'customCoverUrl') ? d.customCoverUrl : pack.customCoverUrl,
        customCoverHasTitle: Object.prototype.hasOwnProperty.call(d, 'customCoverHasTitle') ? !!d.customCoverHasTitle : !!pack.customCoverHasTitle,
        coverLayers: copyCoverLayers(Object.prototype.hasOwnProperty.call(d, 'coverLayers') ? d.coverLayers : defaultCoverLayers(pack)
        )
      })
      : Object.assign({}, pack, {
        poolMode: pack.poolMode || 'AUTO_BAND', formFilter: pack.formFilter || 'ALL', curatedSkus: pack.curatedSkus || [],
        curatedTierMap: Object.assign({}, pack.curatedTierMap || {}),
        autoFilledReviewPending: false,
        allocMode: pack.allocMode || 'EQUAL_IN_TIER',
        skuWeightsMap: Object.assign({}, pack.skuWeightsMap || {}),
        lockedSkus: {},
        weights: copyWeights(pack.weights), tag: pack.tag || '', sortOrder: defaultOrder(pack), coverLayers: defaultCoverLayers(pack)
      });
  }

  function snapshotSkuWeightsToCustom(pack) {
    const dr = touchDraft(pack);
    const v = draftView(pack);
    const cur = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
    const map = {};
    cur.rows.forEach(function (r) { map[r.id] = r._w1e8; });
    dr.skuWeightsMap = map;
    dr.allocMode = 'CUSTOM_SKU';
    return dr;
  }

  function syncDraftTierSummaryFromCustom(pack) {
    const v = draftView(pack);
    const sh = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
    if (pack._draft && sh.meta && sh.meta.tierTotals) {
      pack._draft.weights = Object.assign({}, sh.meta.tierTotals);
    }
    return sh;
  }

  function rebalanceCustomTickets(pack, state) {
    const dr = snapshotSkuWeightsToCustom(pack);
    const v = draftView(pack);
    const sh = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
    const rows = sh.rows;
    if (!rows.length) return;
    const locked = dr.lockedSkus || {};
    let lockedSum = 0;
    const unlocked = [];
    rows.forEach(function (r) {
      const w = Math.max(1, Number(dr.skuWeightsMap[r.id] || 0));
      dr.skuWeightsMap[r.id] = w;
      if (locked[r.id]) lockedSum += w;
      else unlocked.push(r);
    });
    if (!unlocked.length) {
      state.opsToastType = 'err';
      state.opsToast = '所有 SKU 均已锁定，无法自动平账！请至少取消锁定 1 张 SKU 后再试。';
      return;
    }
    const targetForUnlocked = D.T1E8 - lockedSum;
    if (targetForUnlocked < unlocked.length) {
      state.opsToastType = 'err';
      state.opsToast = `已锁定 SKU 票权合计已达 ${lockedSum.toLocaleString('en-US')} 票，剩余空间不足分配给未锁定 SKU，请调低部分锁定卡概率。`;
      return;
    }
    // Prefer absorbing delta into unlocked Base SKUs first if delta fits comfortably; otherwise scale all unlocked SKUs proportionally
    const unlockedBase = unlocked.filter(function (r) { return r.tier === 'base'; });
    const unlockedSum = unlocked.reduce(function (s, r) { return s + dr.skuWeightsMap[r.id]; }, 0);
    const diff = targetForUnlocked - unlockedSum;
    if (unlockedBase.length > 0) {
      const baseSum = unlockedBase.reduce(function (s, r) { return s + dr.skuWeightsMap[r.id]; }, 0);
      if (baseSum + diff >= unlockedBase.length) {
        const nextBaseTotal = baseSum + diff;
        const rawShares = unlockedBase.map(function (r) { return (dr.skuWeightsMap[r.id] / Math.max(1, baseSum)) * nextBaseTotal; });
        const alloc = D.largestRemainderAlloc(rawShares, nextBaseTotal, unlockedBase);
        unlockedBase.forEach(function (r, idx) { dr.skuWeightsMap[r.id] = alloc[idx]; });
        syncDraftTierSummaryFromCustom(pack);
        state.opsToastType = 'info';
        state.opsToast = `已将差额 ${diff >= 0 ? '+' : ''}${diff.toLocaleString('en-US')} 票平账至 ${unlockedBase.length} 张未锁定 Base 卡，总票权严格对齐 100,000,000（100.0000%）！`;
        return;
      }
    }
    const rawAll = unlocked.map(function (r) { return (dr.skuWeightsMap[r.id] / Math.max(1, unlockedSum)) * targetForUnlocked; });
    const allocAll = D.largestRemainderAlloc(rawAll, targetForUnlocked, unlocked);
    unlocked.forEach(function (r, idx) { dr.skuWeightsMap[r.id] = allocAll[idx]; });
    syncDraftTierSummaryFromCustom(pack);
    state.opsToastType = 'info';
    state.opsToast = `已按比例平账至 ${unlocked.length} 张未锁定 SKU，总票权严格对齐 100,000,000（100.0000%）！`;
  }

  function setTierWeight(pack, key, rawVal, ps) {
    const dr = touchDraft(pack);
    if (dr.allocMode === 'CUSTOM_SKU') {
      dr.allocMode = 'EQUAL_IN_TIER';
      dr.skuWeightsMap = {};
    }
    const others = ['chase', 'epic', 'rare'].filter(function (k) { return k !== key; }).reduce(function (s, k) { return s + Number(dr.weights[k] || 0); }, 0);
    const maxAllowed = Math.max(0.05, r2(99.5 - others));
    dr.weights[key] = r2(Math.max(0.01, Math.min(maxAllowed, Number(rawVal) || 0.01)));
    dr.weights.base = r2(100 - dr.weights.chase - dr.weights.epic - dr.weights.rare);
    ps.simResult = null;
  }

  function runSim10k(rows, priceRM) {
    if (!rows.length) return null;
    const hits = { chase: 0, epic: 0, rare: 0, base: 0 };
    let totalVal = 0;
    const N = 10000;
    for (let i = 1; i <= N; i++) {
      const ticket = D.rollTicket(i, 'studio-sim-10k-v108', i % 7);
      const picked = D.pickByTicket(rows, ticket);
      totalVal += picked.valRM;
      hits[picked.tier] = (hits[picked.tier] || 0) + 1;
    }
    const handle = N * priceRM;
    return { n: N, handleRM: handle, payoutRM: r2(totalVal), rtpPct: handle > 0 ? r2((totalVal / handle) * 100) : 0, hits: hits };
  }

  function renderPacksStudio(state) {
    const ps = ensurePackDraft(state);
    const pack = D.PACKS.find(function (p) { return p.id === ps.packId; }) || D.PACKS[0];
    ps.packId = pack.id;
    const hasDraft = !!pack._draft, v = draftView(pack);
    const layers = Array.isArray(v.coverLayers) ? v.coverLayers : [];
    ps.layerIdx = Math.min(Math.max(0, ps.layerIdx || 0), Math.max(0, layers.length - 1));
    const shadow = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
    const meta = shadow.meta;
    const isCustomSku = meta.allocMode === 'CUSTOM_SKU';
    const shownWeights = isCustomSku && meta.tierTotals ? meta.tierTotals : v.weights;
    const sumW = isCustomSku ? r2((meta.totalTickets / D.T1E8) * 100) : r2(shownWeights.chase + shownWeights.epic + shownWeights.rare + shownWeights.base);
    const tierCounts = { chase: 0, epic: 0, rare: 0, base: 0 };
    shadow.rows.forEach(function (r) { tierCounts[r.tier] = (tierCounts[r.tier] || 0) + 1; });
    const tierLabelMap = { chase: '大奖档 Chase', epic: '史诗档 Epic', rare: '稀有档 Rare', base: '基础档 Base' };
    const emptyActiveTiers = isCustomSku ? [] : ['chase', 'epic', 'rare', 'base'].filter(function (tk) {
      return Number(v.weights[tk] || 0) > 0 && tierCounts[tk] === 0;
    });
    const suggestedRM = shadow.rows.length > 0 ? Math.max(5, Math.ceil(meta.evRM / Math.max(0.4, 1 - ((ps.targetMarginPct + 2.1) / 100)))) : 0;
    const sugMargin = suggestedRM > 0 ? r2(100 - (meta.evRM / suggestedRM) * 100 - 2.1) : 0;
    const canPublish = shadow.rows.length > 0 && emptyActiveTiers.length === 0 && meta.sumValid && meta.netMarginPct >= 5.5;
    const canDeleteDraft = drafts.canDelete(pack);
    const confirmingDel = canDeleteDraft && ps.confirmDeleteId === pack.id;

    return `<div class="luka-page-head">
      <div>
        <h1>典藏卡包配置（纯 TCG · 100 款典藏包面）</h1>
        <p>仅支持宝可梦与海贼王实体 TCG 卡池。</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="luka-btn" id="ps-create-pack">+ 新建纯 TCG 卡包</button>
        <button type="button" class="luka-btn primary" id="ps-preview-pack">前往前台实测该卡包 →</button>
      </div>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}

    ${drafts.render(ps)}
    <div class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <h2 class="luka-card-title" style="margin:0">卡池与中奖概率</h2>
        <div id="ps-editor-actions" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${hasDraft ? `<span class="l-badge amber">有未发布草稿 · 需点击原子发布生效</span><button type="button" class="luka-btn sm" id="ps-discard-draft" data-ps-action="discard">放弃草稿</button>` : ''}
          ${confirmingDel ? `<span class="l-badge red">确认永久删除该未开抽草稿？</span><button type="button" class="luka-btn sm danger" id="ps-delete-draft-confirm" data-ps-action="confirm">确认删除草稿</button><button type="button" class="luka-btn sm" id="ps-delete-draft-cancel" data-ps-action="cancel">取消</button>` : (canDeleteDraft ? `<button type="button" class="luka-btn sm danger" id="ps-delete-draft" data-ps-action="delete">删除草稿</button>` : '')}
        </div>
      </div>
      <div class="luka-studio-layout" style="display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px;align-items:start;font-size:0.82rem">
        <div style="display:grid;gap:9px;min-width:0">
          <div class="luka-studio-pack-select-row" style="display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:8px">
            <select class="luka-select" id="ps-pack-sel" style="min-width:0;width:100%">
              ${D.PACKS.map(function (p) { const pZh = D.packName ? D.packName(p, 'zh-Hans') : p.title; return `<option value="${p.id}" ${p.id === pack.id ? 'selected' : ''}>${p.published === false ? '[草稿] ' : ''}${D.esc(pZh)} (THB ${p.priceRM}${p._draft ? ' · 未发布草稿' : ''})</option>`; }).join('')}
            </select>
            <select class="luka-select" id="ps-cat-sel">
              <option value="pkm" ${v.cat === 'pkm' ? 'selected' : ''}>宝可梦</option>
              <option value="op" ${v.cat === 'op' ? 'selected' : ''}>海贼王</option>
            </select>
            <button type="button" class="luka-btn ${pack.published !== false ? 'primary' : ''}" id="ps-pub-toggle" data-ps-action="toggle">${pack.published !== false ? (PV_PACKS.onSale(pack)?'● 上架中':'已暂停，点击下架') : '○ 草稿 / 已停抽'}</button>
          </div>
          <div class="luka-studio-pack-fields" style="display:grid;grid-template-columns:1fr 1fr 112px;gap:8px">
            <label style="display:grid;gap:3px;font-size:0.75rem;color:#525252">卡包名称（全语言统一英文）<input type="text" class="luka-input" id="ps-title-en" value="${D.esc(v.title || pack.title)}" placeholder="如 Pokemon Raw & Graded" style="height:28px"></label>
            <label style="display:grid;gap:3px;font-size:0.75rem;color:#525252">卡包标签<input type="text" class="luka-input" id="ps-tag-in" value="${D.esc(v.tag)}" placeholder="如 PSA 10 Chase" style="height:28px"></label>
            <label style="display:grid;gap:3px;font-size:0.75rem;color:#525252">排序权重<input type="number" min="0" step="1" class="luka-input num" id="ps-order-in" value="${v.sortOrder}" style="height:28px"></label>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="luka-btn sm" id="ps-open-autofill">✨ 按规则一键填充草稿（辅助）</button>
            <button type="button" class="luka-btn sm primary" id="ps-open-sku-picker">🔍 分页表格选 SKU（${currentPackSkuIds(v).length} 款）</button>
            <span class="l-badge gray" style="font-size:11px">显式草稿清单模式（绝不动态改线上池）</span>
          </div>
          <div class="luka-tonal-well" style="padding:8px 10px;display:grid;gap:6px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span style="font-size:12px;font-weight:700;color:#171717">当前草稿奖池 SKU 审查清单（${D.esc(ipDisplayName(v.cat))} · 共 ${currentPackSkuIds(v).length} 款）</span>
                ${v.autoFilledReviewPending ? '<span class="l-badge amber">✨ 规则辅助回填 · 待人工审查后再发布</span>' : ''}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="luka-btn sm" id="ps-open-sku-picker-inline">分页增删 SKU</button>
                ${currentPackSkuIds(v).length > 0 ? '<button type="button" class="luka-btn sm danger" id="ps-clear-draft-skus">清空草稿</button>' : ''}
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:5px">
              ${currentPackSkuIds(v).length === 0 ? '<span style="font-size:12px;color:#991B1B">当前草稿为空，请点击「✨ 按规则一键填充草稿」或「🔍 分页表格选 SKU」配置奖池。</span>' : currentPackSkuIds(v).slice(0, 10).map(function (id) {
                const it = D.POOL_ITEMS.find(function (x) { return x.id === id; });
                if (!it) return '';
                const effTier = (v.curatedTierMap && v.curatedTierMap[it.id]) || it.tier;
                const tone = effTier === 'chase' ? 'orange' : effTier === 'epic' ? 'blue' : effTier === 'rare' ? 'green' : 'gray';
                return `<span class="l-badge ${tone}" style="gap:5px">${D.esc(effTier.toUpperCase())} · ${D.esc(it.title.slice(0, 20))} · ฿${it.valRM} <button type="button" data-ps-rm-sku="${D.esc(it.id)}" aria-label="移除" style="border:0;background:transparent;color:inherit;cursor:pointer;padding:0;font-weight:700">×</button></span>`;
              }).join('')}
              ${currentPackSkuIds(v).length > 10 ? `<span class="l-badge gray">还有 ${currentPackSkuIds(v).length - 10} 款（展开下方 1e8 票表可逐张审查）</span>` : ''}
            </div>
            ${shadow.rows.length > 0 && emptyActiveTiers.length > 0 ? `<div style="padding:7px 10px;border-radius:6px;background:#FEF2F2;border:1px solid #FECACA;font-size:12px;color:#991B1B">
              <strong>空档阻断（绝不静默折叠概率）：</strong>${emptyActiveTiers.map(function (tk) { return tierLabelMap[tk]; }).join('、')} 权重 &gt; 0 但当前无候选卡，请通过分页选卡补齐或调整档位后才能发布。
            </div>` : ''}
          </div>

          <div class="luka-tonal-well">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
              <strong>档位快捷分配（${meta.allocMode === 'EQUAL_IN_TIER' ? '默认：档内均分' : (meta.allocMode === 'INVERSE_FMV' ? '按 FMV 反比' : '单卡自由微调模式')}）</strong>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="l-badge ${meta.sumValid ? 'blue' : 'red'} num">合计 ${sumW.toFixed(2)}%</span>
                <span class="l-badge gray" style="font-size:11px">C 端仅公开单 SKU 概率 · 隐藏档位概率</span>
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
              <button type="button" class="luka-btn sm ${meta.allocMode === 'EQUAL_IN_TIER' ? 'primary' : ''}" id="ps-mode-equal">默认：档内均分</button>
              <button type="button" class="luka-btn sm ${meta.allocMode === 'INVERSE_FMV' ? 'primary' : ''}" id="ps-mode-inv">按 FMV 反比</button>
              <button type="button" class="luka-btn sm ${meta.allocMode === 'CUSTOM_SKU' ? 'primary' : ''}" id="ps-mode-custom">单卡自由微调</button>
            </div>
            ${isCustomSku ? `<div style="margin-bottom:8px;padding:6px 9px;border-radius:6px;background:#EFF6FF;border:1px solid #BFDBFE;font-size:12px;color:#1E3A8A">
              当前处于<strong>单卡微调模式</strong>：下方四格显示各档单卡概率的实时汇总；直接编辑下方表格中的任意单卡概率/票权即可，只要总票权 = <strong>100,000,000</strong> 且净毛利 <strong>&ge; 5.50%</strong> 即可发布。
            </div>` : ''}
            <div class="luka-form-grid luka-form-grid-4">
              <label>大奖档 % (${tierCounts.chase} 款)
                <input type="number" step="0.05" min="0.01" max="50" class="luka-input num" data-ps-w="chase" value="${Number(shownWeights.chase || 0).toFixed(2)}">
              </label>
              <label>史诗档 % (${tierCounts.epic} 款)
                <input type="number" step="0.1" min="0.05" max="60" class="luka-input num" data-ps-w="epic" value="${Number(shownWeights.epic || 0).toFixed(2)}">
              </label>
              <label>稀有档 % (${tierCounts.rare} 款)
                <input type="number" step="0.5" min="0.5" max="80" class="luka-input num" data-ps-w="rare" value="${Number(shownWeights.rare || 0).toFixed(2)}">
              </label>
              <label>基础档${isCustomSku ? '实时汇总' : '自动补足'} (${tierCounts.base} 款)
                <input type="text" class="luka-input num" value="${Number(shownWeights.base || 0).toFixed(2)}%" readonly style="background:#F3F4F6;font-weight:700;color:#1E40AF">
              </label>
            </div>
          </div>
        </div>

        <div class="luka-tonal-well luka-studio-quote-well" style="display:grid;gap:9px;min-width:0">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
            <strong style="font-size:0.9rem">售价试算与发布</strong>
            <span class="l-badge blue mono">当前售价 THB ${pack.priceRM}</span>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span>目标净毛利率 %</span>
            <input type="number" class="luka-input num" id="ps-margin-in" value="${ps.targetMarginPct}" style="width:64px;height:30px">
            <button type="button" class="luka-btn sm" id="ps-apply-suggest" ${shadow.rows.length === 0 ? 'disabled' : ''}>${shadow.rows.length > 0 ? ('采用建议价 THB ' + suggestedRM) : '请先配置奖池试算建议价'}</button>
            ${shadow.rows.length > 0 ? `<span class="num" style="font-size:0.76rem;color:#525252">按 THB ${suggestedRM} 试算：净毛利率 ${sugMargin.toFixed(1)}%</span>` : ''}
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span>${hasDraft ? '草稿售价：' : '单抽售价：'}</span>
            <button type="button" class="luka-btn sm" id="ps-p-dn">- THB 5</button>
            <strong class="num" style="font-size:1.08rem">THB ${v.priceRM}</strong>
            <button type="button" class="luka-btn sm" id="ps-p-up">+ THB 5</button>
            <button type="button" class="luka-btn sm" id="ps-sim-10k" style="margin-left:auto">模拟 10,000 抽</button>
          </div>
          <div class="luka-studio-metrics" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;background:#FFFFFF;padding:9px 10px;border-radius:8px;border:1px solid #E5E5E5">
            <div><div style="font-size:var(--ui-caption, 12px);color:#525252">预期卡值</div><strong class="num">THB ${meta.evRM.toFixed(2)}</strong></div>
            <div><div style="font-size:var(--ui-caption, 12px);color:#525252">理论返还率</div><strong class="num" style="color:#1E40AF">${meta.rtpPct.toFixed(2)}%</strong></div>
            <div><div style="font-size:var(--ui-caption, 12px);color:#525252">净毛利率（底线 5.5%）</div><strong class="num" style="color:${meta.netMarginPct >= ps.targetMarginPct ? '#166534' : (meta.netMarginPct >= 5.5 ? '#92400E' : '#991B1B')}">${meta.netMarginPct.toFixed(2)}%</strong><div style="font-size:var(--ui-caption, 12px);color:${meta.netMarginPct < 5.5 ? '#991B1B' : (meta.netMarginPct < ps.targetMarginPct ? '#92400E' : '#166534')}">${meta.netMarginPct < 5.5 ? '低于 5.5% 底线' : (meta.netMarginPct < ps.targetMarginPct ? '低于 ' + ps.targetMarginPct + '% 目标 <span style="white-space:nowrap">' + (ps.targetMarginPct - meta.netMarginPct).toFixed(2) + ' 个百分点</span>' : '已达目标毛利')}</div></div>
          </div>
          ${ps.simResult ? `<div style="padding:8px 10px;border-radius:8px;background:#EFF6FF;border:1px solid #BFDBFE;font-size:0.77rem">
            <strong>10,000 抽确定性实测：</strong>总流水 THB ${ps.simResult.handleRM.toLocaleString('en-US')} · 产出 THB ${ps.simResult.payoutRM.toLocaleString('en-US')} · 实测 RTP <strong class="num" style="color:#1E40AF">${ps.simResult.rtpPct.toFixed(2)}%</strong><br>
            命中次数：Chase <strong>${ps.simResult.hits.chase}</strong> · Epic <strong>${ps.simResult.hits.epic}</strong> · Rare <strong>${ps.simResult.hits.rare}</strong> · Base <strong>${ps.simResult.hits.base}</strong>
          </div>` : ''}
          <button type="button" class="luka-btn luka-studio-publish ${canPublish ? 'primary' : 'danger'}" id="ps-compile-btn" style="justify-content:center;height:36px">
            ${shadow.rows.length === 0 ? '候选卡池为空（禁止发布）' : emptyActiveTiers.length > 0 ? '存在空档位（禁止静默折叠发布）' : !meta.sumValid ? (meta.invalidSkuCount > 0 ? '存在 0 票 SKU（请调整或移除后发布）' : `总票权需严格等于 100,000,000（当前差额 ${meta.deltaTickets >= 0 ? '+' : ''}${meta.deltaTickets.toLocaleString('en-US')}）`) : meta.netMarginPct < 5.5 ? '净毛利低于 5.5% 红线（禁止发布）' : '发布并锁定新版本（1 亿票段 · 单卡概率公开）'}
          </button>
        </div>
      </div>

      <div style="margin-top:12px;padding-top:12px;border-top:1px solid #E5E5E5">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="luka-btn sm" id="ps-toggle-1e8">${ps.showTable ? '▾ 收起' : '▸ 展开'}单 SKU 概率与 1 亿票权微调表（${shadow.rows.length} 款）</button>
            ${meta.sumValid
              ? `<span class="l-badge green num">✓ 合计 100,000,000 票 (100.0000%)</span>`
              : `<span class="l-badge red num">✕ 当前合计 ${meta.totalTickets.toLocaleString('en-US')} 票 · 差额 ${meta.deltaTickets >= 0 ? '+' : ''}${meta.deltaTickets.toLocaleString('en-US')} 票 (${meta.deltaTickets >= 0 ? '+' : ''}${(meta.deltaTickets / 1000000).toFixed(4)}%)</span>`}
            <span class="l-badge ${meta.netMarginPct >= 5.5 ? 'green' : 'red'} num">${meta.netMarginPct >= 5.5 ? '✓' : '✕'} 净毛利 ${meta.netMarginPct.toFixed(2)}% (底线 5.50%)</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <button type="button" class="luka-btn sm ${!meta.sumValid ? 'primary' : ''}" id="ps-rebalance-1e8" ${meta.sumValid || shadow.rows.length === 0 ? 'disabled' : ''}>⚖️ 一键平账至 1 亿</button>
            <button type="button" class="luka-btn sm" id="ps-reset-equal" ${shadow.rows.length === 0 ? 'disabled' : ''}>恢复档内均分</button>
          </div>
        </div>
        ${ps.showTable ? `<div class="luka-table-wrap" style="margin-top:10px"><table class="luka-table">
          <thead><tr>
            <th style="width:44px;text-align:center" title="锁定后，点「一键平账」不会修改该卡概率">锁定</th>
            <th>后台分组</th>
            <th>SKU</th>
            <th>卡牌名称</th>
            <th style="text-align:right">核准 FMV</th>
            <th style="text-align:right;width:136px">单卡精确概率 (%)</th>
            <th style="text-align:right;width:144px">1 亿整数票权</th>
            <th style="text-align:right">≈ 1/N</th>
            <th style="text-align:right">票段区间</th>
          </tr></thead>
          <tbody>${shadow.rows.map(function (r) {
            const pctVal = (r._w1e8 / 1000000).toFixed(4);
            const oneIn = r._w1e8 > 0 ? Math.max(1, Math.round(D.T1E8 / r._w1e8)).toLocaleString('en-US') : '-';
            const isLocked = !!(v.lockedSkus && v.lockedSkus[r.id]);
            const isZero = r._w1e8 < 1;
            return `<tr style="${isZero ? 'background:#FEF2F2' : (isLocked ? 'background:#F8FAFC' : '')}">
              <td style="text-align:center"><input type="checkbox" data-ps-lock-sku="${D.esc(r.id)}" ${isLocked ? 'checked' : ''} title="锁定该卡概率，避免一键平账改动"></td>
              <td><span class="l-badge ${r.tier === 'chase' ? 'orange' : r.tier === 'epic' ? 'blue' : r.tier === 'rare' ? 'green' : 'gray'}">${D.esc(r.tierLabel || r.tier)}</span></td>
              <td class="mono">${D.esc(r.sku || r.id)}</td>
              <td><strong>${D.esc(r.title)}</strong></td>
              <td class="num" style="text-align:right;white-space:nowrap">THB ${r.valRM.toLocaleString('en-US')}</td>
              <td style="text-align:right"><input type="number" step="0.01" min="0.0001" max="99.9999" class="luka-input num" data-ps-sku-pct="${D.esc(r.id)}" value="${pctVal}" style="height:28px;text-align:right;width:118px;font-weight:700;${isZero ? 'border-color:#DC2626' : ''}"></td>
              <td style="text-align:right"><input type="number" step="1000" min="1" max="100000000" class="luka-input num mono" data-ps-sku-w="${D.esc(r.id)}" value="${r._w1e8}" style="height:28px;text-align:right;width:128px;${isZero ? 'border-color:#DC2626' : ''}"></td>
              <td class="num" style="text-align:right;white-space:nowrap">≈ 1 / ${oneIn}</td>
              <td class="mono" style="text-align:right;white-space:nowrap;color:${meta.sumValid ? '#404040' : '#991B1B'}">${meta.sumValid ? D.esc(r.tickets) : '待平账至 1 亿'}</td>
            </tr>`;
          }).join('')}</tbody>
          <tfoot><tr style="${meta.sumValid ? '' : 'background:#FEF2F2;color:#991B1B'}">
            <td colspan="5"><strong>1 亿整数票权总和校验</strong> ${meta.sumValid ? '（通过：严格闭合 1 – 100,000,000）' : `（未闭合：差额 ${meta.deltaTickets >= 0 ? '+' : ''}${meta.deltaTickets.toLocaleString('en-US')} 票，点击上方「⚖️ 一键平账至 1 亿」可自动配平）`}</td>
            <td class="num" style="text-align:right;font-weight:700">${(meta.totalTickets / 1000000).toFixed(4)}%</td>
            <td class="num mono" style="text-align:right;font-weight:700">${meta.totalTickets.toLocaleString('en-US')}</td>
            <td colspan="2" style="text-align:right;font-weight:700">${meta.sumValid ? '1 - 100,000,000 ✓' : '禁止发布 ✕'}</td>
          </tr></tfoot>
        </table></div>` : ''}
      </div>
    </div>

    ${window.PV_ADMIN_PACK_PROMO.render(pack, ps.promoOpen)}
    ${window.PV_ADMIN_STUDIO_FOIL ? window.PV_ADMIN_STUDIO_FOIL.renderFoilSection(pack, ps, { view: v }) : ''}
    ${renderSkuPickerModal(v, ps.skuPicker)}
    ${renderAutofillModal(v, ps.autofill)}`;
  }

  function bindEvents(mount, state, rerender, refreshApp) {
    const ps = ensurePackDraft(state);
    const pack = D.PACKS.find(function (p) { return p.id === ps.packId; }) || D.PACKS[0];

    window.PV_ADMIN_PACK_PROMO.bind(mount, pack, ps);
    const pSel = document.getElementById('ps-pack-sel');
    if (pSel) pSel.addEventListener('change', function (e) {
      const next = D.PACKS.find(function (p) { return p.id === e.target.value; });
      if (next) { drafts.select(ps, next); rerender(); }
    });
    const syncOptText = function () {
      const view = draftView(pack), txt = `${pack.published === false ? '[草稿] ' : ''}${D.packName ? D.packName(view, 'zh-Hans') : view.title} (THB ${pack.priceRM}${pack._draft ? ' · 未发布草稿' : ''})`;
      const opt = pSel && pSel.querySelector(`option[value="${pack.id}"]`);
      if (opt) opt.textContent = txt;
      const rowName = mount.querySelector(`[data-ps-row="${CSS.escape(pack.id)}"] [data-ps-name]`);
      if (rowName) rowName.textContent = D.packName(draftView(pack));
      const trig = pSel && pSel.parentElement && pSel.parentElement.querySelector('.pv-select-label');
      if (trig) trig.textContent = txt;
    };
    const enIn = document.getElementById('ps-title-en');
    if (enIn) enIn.addEventListener('input', function (e) { touchDraft(pack).title = e.target.value; syncOptText(); const h = mount.querySelector('.foil-pack-heading'); if (h) { const up = String(e.target.value || '').toUpperCase(); h.textContent = up; h.classList.toggle('is-long', up.length >= 18); } });
    const cSel = document.getElementById('ps-cat-sel');
    if (cSel) cSel.addEventListener('change', function (e) {
      const dr = touchDraft(pack);
      dr.cat = e.target.value;
      dr.allocMode = 'EQUAL_IN_TIER';
      dr.skuWeightsMap = {};
      dr.lockedSkus = {};
      // Keep only curated SKUs belonging to the newly selected IP
      if (Array.isArray(dr.curatedSkus)) {
        dr.curatedSkus = dr.curatedSkus.filter(function (id) {
          const it = D.POOL_ITEMS.find(function (x) { return x.id === id; });
          return it && (!it.cats || it.cats.indexOf(dr.cat) >= 0);
        });
      }
      ps.skuPicker.page = 1;
      ps.simResult = null;
      rerender();
    });
    const tagIn = document.getElementById('ps-tag-in'), ordIn = document.getElementById('ps-order-in');
    if (tagIn) tagIn.addEventListener('input', function (e) { touchDraft(pack).tag = e.target.value; rerender(); });
    if (ordIn) ordIn.addEventListener('input', function (e) { touchDraft(pack).sortOrder = Math.max(0, parseInt(e.target.value, 10) || 0); rerender(); });
    function togglePublished(pack) {
      if (pack.published === false) {
        if (pack._draft || pack.isNewDraft || !pack.everPublished) {
          state.opsToastType = 'err'; state.opsToast = '存在未发布修改，请点击「发布并锁定新版本」后再恢复上架。';
          return;
        }
        const liveSh = D.buildCompiledRows(pack, pack.weights, pack.formFilter || 'ALL', pack.poolMode || 'AUTO_BAND');
        if(PV_PACKS.pauseReason(pack,D.getPoolForPack(pack.id))){
          state.opsToastType='err';state.opsToast='原奖池仍有图价或库存待核对，请先到卡牌库复核。';return;
        }
        if (!liveSh.rows.length || liveSh.meta.netMarginPct < 5.5) {
          state.opsToastType = 'err'; state.opsToast = `上架被阻断：净毛利需 >= 5.50% 且卡池非空（当前实算 ${liveSh.meta.netMarginPct.toFixed(2)}%），请修正并原子发布！`;
          return;
        }
      }
      if (pack.published !== false) {
        const okCoSign = window.confirm(
          `2/2 异员双签确认（pack:studio:unpublish）：\n卡包「${pack.title}」当前在售，确认已由 1签发起人提交申请并由异员 2签复核通过后执行下架停抽？`
        );
        if (!okCoSign) return;
      }
      pack.published = pack.published === false;
      if (pack.published) { pack.isNewDraft = false; pack.everPublished = true; }
      state.opsToastType = 'info'; state.opsToast = `卡包「${pack.title}」已${pack.published ? '上架恢复开抽' : '通过 2/2 异员双签下架停抽'}并同步消费端。`;
    }
    drafts.bind(mount, ps, state, togglePublished, rerender);
    const openAfBtn = document.getElementById('ps-open-autofill');
    if (openAfBtn) openAfBtn.addEventListener('click', function () {
      ps.autofill.open = true;
      rerender();
    });
    const clrDraftBtn = document.getElementById('ps-clear-draft-skus');
    if (clrDraftBtn) clrDraftBtn.addEventListener('click', function () {
      const dr = touchDraft(pack);
      dr.poolMode = 'CURATED';
      dr.curatedSkus = [];
      dr.curatedTierMap = {};
      dr.allocMode = 'EQUAL_IN_TIER';
      dr.skuWeightsMap = {};
      dr.lockedSkus = {};
      dr.autoFilledReviewPending = false;
      ps.simResult = null;
      rerender();
    });

    // Bind S2.6 Auto-Fill Draft Helper Modal (strictly populates draft only, NEVER auto-publishes)
    const afBackdrop = document.getElementById('ps-af-backdrop');
    if (afBackdrop) {
      const af = ps.autofill;
      const curCat = (draftView(pack).cat || 'pkm');
      const closeAf = function () { af.open = false; rerender(); };
      const afClose = document.getElementById('ps-af-close');
      const afCancel = document.getElementById('ps-af-cancel');
      if (afClose) afClose.addEventListener('click', closeAf);
      if (afCancel) afCancel.addEventListener('click', closeAf);
      afBackdrop.addEventListener('click', function (e) { if (e.target === afBackdrop) closeAf(); });
      const afForm = document.getElementById('ps-af-form');
      if (afForm) afForm.addEventListener('change', function (e) { af.formFilter = e.target.value; rerender(); });
      const afMode = document.getElementById('ps-af-mode');
      if (afMode) afMode.addEventListener('change', function (e) { af.mode = e.target.value; rerender(); });
      afBackdrop.querySelectorAll('[data-af-min]').forEach(function (el) {
        el.addEventListener('change', function (e) { af.rules[Number(el.getAttribute('data-af-min'))].min = e.target.value; rerender(); });
      });
      afBackdrop.querySelectorAll('[data-af-max]').forEach(function (el) {
        el.addEventListener('change', function (e) { af.rules[Number(el.getAttribute('data-af-max'))].max = e.target.value; rerender(); });
      });
      afBackdrop.querySelectorAll('[data-af-cap]').forEach(function (el) {
        el.addEventListener('change', function (e) { af.rules[Number(el.getAttribute('data-af-cap'))].maxCount = Math.min(30, Math.max(1, parseInt(e.target.value, 10) || 1)); rerender(); });
      });
      const afApply = document.getElementById('ps-af-apply');
      if (afApply) afApply.addEventListener('click', function () {
        const preview = runAutofillPreview(curCat, af);
        if (!preview.matched.length) return;
        const dr = touchDraft(pack);
        const pickedIds = preview.matched.map(function (m) { return m.item.id; });
        const nextTierMap = af.mode === 'MERGE' ? Object.assign({}, dr.curatedTierMap || {}) : {};
        preview.matched.forEach(function (m) { nextTierMap[m.item.id] = m.tier; });
        if (af.mode === 'MERGE') {
          const merged = new Set((dr.curatedSkus || []).slice());
          pickedIds.forEach(function (id) { merged.add(id); });
          dr.curatedSkus = Array.from(merged);
        } else {
          dr.curatedSkus = pickedIds;
        }
        dr.curatedTierMap = nextTierMap;
        dr.poolMode = 'CURATED';
        dr.allocMode = 'EQUAL_IN_TIER';
        dr.skuWeightsMap = {};
        dr.lockedSkus = {};
        dr.autoFilledReviewPending = true;
        af.open = false;
        ps.simResult = null;
        state.opsToastType = 'info';
        state.opsToast = `已按规则回填 ${pickedIds.length} 张 SKU 至草稿清单（尚未发布！请人工逐卡审查删改并点击「采用建议价」/「发布并锁定新版本」）。`;
        rerender();
      });
    }
    function openSkuPickerModal() {
      ps.skuPicker.pageSelected = [];
      ps.skuPicker.page = 1;
      ps.skuPicker.open = true;
      rerender();
    }
    const openPkBtn = document.getElementById('ps-open-sku-picker');
    const openPkInline = document.getElementById('ps-open-sku-picker-inline');
    if (openPkBtn) openPkBtn.addEventListener('click', openSkuPickerModal);
    if (openPkInline) openPkInline.addEventListener('click', openSkuPickerModal);
    mount.querySelectorAll('[data-ps-rm-sku]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dr = touchDraft(pack), id = btn.getAttribute('data-ps-rm-sku');
        dr.curatedSkus = (dr.curatedSkus || []).filter(function (x) { return x !== id; });
        if (dr.curatedTierMap) delete dr.curatedTierMap[id];
        if (dr.skuWeightsMap) delete dr.skuWeightsMap[id];
        if (dr.lockedSkus) delete dr.lockedSkus[id];
        ps.simResult = null; rerender();
      });
    });

    // Bind Paginated SKU Picker Modal (clears selection on page/pageSize/filter change, shows top count + quick clear)
    const pkBackdrop = document.getElementById('ps-pk-backdrop');
    if (pkBackdrop) {
      const pk = ps.skuPicker;
      const curView = draftView(pack);
      const curCat = curView.cat || 'pkm';
      const closePicker = function () { pk.open = false; pk.pageSelected = []; rerender(); };
      const refreshPickerRegion = function () {
        const meta = renderPickerTableHtml(curCat, pk, currentPackSkuIds(draftView(pack)));
        const bodyEl = document.getElementById('ps-pk-body');
        const footEl = document.getElementById('ps-pk-foot');
        if (bodyEl) bodyEl.innerHTML = meta.tableHtml;
        if (footEl) footEl.innerHTML = renderPickerFootHtml(meta);
        bindPickerDynamicControls();
      };
      const clearSelectionAndRefresh = function () {
        pk.pageSelected = [];
        refreshPickerRegion();
      };
      const bindPickerDynamicControls = function () {
        const bodyEl = document.getElementById('ps-pk-body');
        if (bodyEl) {
          const clrTop = document.getElementById('ps-pk-clear-top');
          if (clrTop) clrTop.addEventListener('click', clearSelectionAndRefresh);
          const chkAll = document.getElementById('ps-pk-check-all');
          if (chkAll) chkAll.addEventListener('change', function () {
            const set = new Set(pk.pageSelected || []);
            bodyEl.querySelectorAll('[data-pk-chk]:not(:disabled)').forEach(function (c) {
              const id = c.getAttribute('data-pk-chk');
              if (chkAll.checked) set.add(id); else set.delete(id);
            });
            pk.pageSelected = Array.from(set);
            refreshPickerRegion();
          });
          bodyEl.querySelectorAll('[data-pk-chk]').forEach(function (c) {
            c.addEventListener('change', function () {
              const set = new Set(pk.pageSelected || []), id = c.getAttribute('data-pk-chk');
              if (c.checked) set.add(id); else set.delete(id);
              pk.pageSelected = Array.from(set);
              refreshPickerRegion();
            });
          });
        }
        const psSel = document.getElementById('ps-pk-pagesize');
        if (psSel) psSel.addEventListener('change', function (e) { pk.pageSize = Number(e.target.value) || 10; pk.page = 1; clearSelectionAndRefresh(); });
        const prevBtn = document.getElementById('ps-pk-prev');
        if (prevBtn) prevBtn.addEventListener('click', function () { pk.page = Math.max(1, pk.page - 1); clearSelectionAndRefresh(); });
        const nextBtn = document.getElementById('ps-pk-next');
        if (nextBtn) nextBtn.addEventListener('click', function () { pk.page = pk.page + 1; clearSelectionAndRefresh(); });
        pkBackdrop.querySelectorAll('[data-pk-page]').forEach(function (pb) {
          pb.addEventListener('click', function () { pk.page = Number(pb.getAttribute('data-pk-page')) || 1; clearSelectionAndRefresh(); });
        });
        const canBtn = document.getElementById('ps-pk-cancel');
        if (canBtn) canBtn.addEventListener('click', closePicker);
        const appBtn = document.getElementById('ps-pk-apply');
        if (appBtn) appBtn.addEventListener('click', function () {
          const picked = pk.pageSelected || [];
          if (!picked.length) return;
          const dr = touchDraft(pack);
          const baseIds = dr.poolMode === 'CURATED' && Array.isArray(dr.curatedSkus)
            ? dr.curatedSkus.slice()
            : currentPackSkuIds(draftView(pack));
          const merged = new Set(baseIds.filter(function (id) {
            const it = D.POOL_ITEMS.find(function (x) { return x.id === id; });
            return it && (!it.cats || it.cats.indexOf(curCat) >= 0);
          }));
          let added = 0;
          picked.forEach(function (id) { if (!merged.has(id)) { merged.add(id); added += 1; } });
          dr.poolMode = 'CURATED';
          dr.curatedSkus = Array.from(merged);
          pk.pageSelected = [];
          pk.open = false;
          ps.simResult = null;
          state.opsToastType = 'info';
          state.opsToast = `本次勾选 ${picked.length} 张 SKU（新增 ${added} 张），当前「${ipDisplayName(curCat)}」奖池共 ${dr.curatedSkus.length} 张，已实时重算 1e8 票表与毛利率。`;
          rerender();
        });
      };
      const closeBtn = document.getElementById('ps-pk-close');
      if (closeBtn) closeBtn.addEventListener('click', closePicker);
      pkBackdrop.addEventListener('click', function (e) { if (e.target === pkBackdrop) closePicker(); });
      const qIn = document.getElementById('ps-pk-q');
      if (qIn) qIn.addEventListener('input', function (e) { pk.query = e.target.value; pk.page = 1; clearSelectionAndRefresh(); });
      const minIn = document.getElementById('ps-pk-min');
      if (minIn) minIn.addEventListener('input', function (e) { pk.fmvMin = e.target.value; pk.page = 1; clearSelectionAndRefresh(); });
      const maxIn = document.getElementById('ps-pk-max');
      if (maxIn) maxIn.addEventListener('input', function (e) { pk.fmvMax = e.target.value; pk.page = 1; clearSelectionAndRefresh(); });
      const grSel = document.getElementById('ps-pk-graded');
      const entSel = document.getElementById('ps-pk-entity');
      if (grSel) grSel.addEventListener('change', function (e) {
        pk.graded = e.target.value;
        if (pk.graded === 'RAW') { pk.gradeEntity = 'ALL'; if (entSel) { entSel.value = 'ALL'; entSel.disabled = true; } }
        else if (entSel) { entSel.disabled = false; }
        pk.page = 1;
        clearSelectionAndRefresh();
      });
      if (entSel) entSel.addEventListener('change', function (e) { pk.gradeEntity = e.target.value; pk.page = 1; clearSelectionAndRefresh(); });
      const rstBtn = document.getElementById('ps-pk-reset');
      if (rstBtn) rstBtn.addEventListener('click', function () {
        pk.query = ''; pk.fmvMin = ''; pk.fmvMax = ''; pk.graded = 'ALL'; pk.gradeEntity = 'ALL'; pk.page = 1;
        if (qIn) qIn.value = '';
        if (minIn) minIn.value = '';
        if (maxIn) maxIn.value = '';
        if (grSel) grSel.value = 'ALL';
        if (entSel) { entSel.value = 'ALL'; entSel.disabled = false; }
        clearSelectionAndRefresh();
      });
      bindPickerDynamicControls();
    }
    mount.querySelectorAll('[data-ps-w]').forEach(function (inEl) {
      inEl.addEventListener('change', function (e) { setTierWeight(pack, inEl.getAttribute('data-ps-w'), e.target.value, ps); rerender(); });
    });
    const modeEq = document.getElementById('ps-mode-equal');
    const modeInv = document.getElementById('ps-mode-inv');
    const modeCus = document.getElementById('ps-mode-custom');
    const rstEq = document.getElementById('ps-reset-equal');
    const rebalBtn = document.getElementById('ps-rebalance-1e8');
    const resetToEqual = function () {
      const dr = touchDraft(pack);
      dr.allocMode = 'EQUAL_IN_TIER';
      dr.skuWeightsMap = {};
      ps.simResult = null;
      state.opsToastType = 'info';
      state.opsToast = '已切换为「默认：档内均分」，各档位概率已平均分配至档内每张 SKU！';
      rerender();
    };
    if (modeEq) modeEq.addEventListener('click', resetToEqual);
    if (rstEq) rstEq.addEventListener('click', resetToEqual);
    if (modeInv) modeInv.addEventListener('click', function () {
      const dr = touchDraft(pack);
      dr.allocMode = 'INVERSE_FMV';
      dr.skuWeightsMap = {};
      ps.simResult = null;
      state.opsToastType = 'info';
      state.opsToast = '已切换为「按 FMV 反比」分配单卡概率。';
      rerender();
    });
    if (modeCus) modeCus.addEventListener('click', function () {
      snapshotSkuWeightsToCustom(pack);
      ps.showTable = true;
      ps.simResult = null;
      state.opsToastType = 'info';
      state.opsToast = '已进入「单卡自由微调」模式：可直接修改下方任意 SKU 的概率或整数票权。';
      rerender();
    });
    if (rebalBtn) rebalBtn.addEventListener('click', function () {
      rebalanceCustomTickets(pack, state);
      ps.simResult = null;
      rerender();
    });
    mount.querySelectorAll('[data-ps-lock-sku]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        const dr = touchDraft(pack);
        const id = chk.getAttribute('data-ps-lock-sku');
        if (!dr.lockedSkus) dr.lockedSkus = {};
        if (chk.checked) dr.lockedSkus[id] = true;
        else delete dr.lockedSkus[id];
        rerender();
      });
    });
    mount.querySelectorAll('[data-ps-sku-pct]').forEach(function (inp) {
      inp.addEventListener('change', function (e) {
        const dr = snapshotSkuWeightsToCustom(pack);
        const id = inp.getAttribute('data-ps-sku-pct');
        const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        dr.skuWeightsMap[id] = Math.round(pct * 1000000);
        syncDraftTierSummaryFromCustom(pack);
        ps.simResult = null;
        rerender();
      });
    });
    mount.querySelectorAll('[data-ps-sku-w]').forEach(function (inp) {
      inp.addEventListener('change', function (e) {
        const dr = snapshotSkuWeightsToCustom(pack);
        const id = inp.getAttribute('data-ps-sku-w');
        const w = Math.max(0, Math.min(D.T1E8, Math.round(Number(e.target.value) || 0)));
        dr.skuWeightsMap[id] = w;
        syncDraftTierSummaryFromCustom(pack);
        ps.simResult = null;
        rerender();
      });
    });
    const mIn = document.getElementById('ps-margin-in');
    if (mIn) mIn.addEventListener('change', function (e) { ps.targetMarginPct = Math.max(6, Math.min(45, Number(e.target.value) || 16)); rerender(); });
    const sugB = document.getElementById('ps-apply-suggest');
    if (sugB) sugB.addEventListener('click', function () {
      const dr = touchDraft(pack), v = draftView(pack), sh = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
      if (!sh.rows.length) return;
      dr.priceRM = Math.max(5, Math.ceil(sh.meta.evRM / Math.max(0.4, 1 - ((ps.targetMarginPct + 2.1) / 100))));
      ps.simResult = null; state.opsToastType = 'info'; state.opsToast = `草稿售价已按毛利 ${ps.targetMarginPct}% 反推为 THB ${dr.priceRM}（需点击原子发布生效）！`;
      rerender();
    });
    const pDn = document.getElementById('ps-p-dn'), pUp = document.getElementById('ps-p-up');
    if (pDn) pDn.addEventListener('click', function () { const dr = touchDraft(pack); dr.priceRM = Math.max(5, dr.priceRM - 5); ps.simResult = null; rerender(); });
    if (pUp) pUp.addEventListener('click', function () { const dr = touchDraft(pack); dr.priceRM += 5; ps.simResult = null; rerender(); });
    const simB = document.getElementById('ps-sim-10k');
    if (simB) simB.addEventListener('click', function () {
      const v = draftView(pack), sh = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
      ps.simResult = runSim10k(sh.rows, v.priceRM); rerender();
    });
    const tog1e8 = document.getElementById('ps-toggle-1e8');
    if (tog1e8) tog1e8.addEventListener('click', function () { ps.showTable = !ps.showTable; rerender(); });
    const cmpB = document.getElementById('ps-compile-btn');
    if (cmpB) cmpB.addEventListener('click', function () {
      const v = draftView(pack), sh = D.buildCompiledRows(v, v.weights, v.formFilter, v.poolMode);
      if (!sh.rows.length) { state.opsToastType = 'err'; state.opsToast = '发布被阻断：候选卡池为空，无法冻结 1e8 快照！'; rerender(); return; }
      const pubCounts = { chase: 0, epic: 0, rare: 0, base: 0 };
      sh.rows.forEach(function (r) { pubCounts[r.tier] = (pubCounts[r.tier] || 0) + 1; });
      const pubEmpty = sh.meta.allocMode === 'CUSTOM_SKU' ? [] : ['chase', 'epic', 'rare', 'base'].filter(function (tk) { return Number(v.weights[tk] || 0) > 0 && pubCounts[tk] === 0; });
      if (pubEmpty.length > 0) { state.opsToastType = 'err'; state.opsToast = `发布被阻断：${pubEmpty.join(', ')} 档位无候选卡（绝不静默折叠概率），请补齐后再发布！`; rerender(); return; }
      if (!sh.meta.sumValid) {
        state.opsToastType = 'err';
        state.opsToast = sh.meta.invalidSkuCount > 0
          ? '发布被阻断：存在票权为 0 的 SKU，请调整概率或移出卡池后再发布！'
          : `发布被阻断：单卡总票权为 ${sh.meta.totalTickets.toLocaleString('en-US')}（需严格等于 100,000,000，差额 ${sh.meta.deltaTickets >= 0 ? '+' : ''}${sh.meta.deltaTickets.toLocaleString('en-US')}），请微调或点「⚖️ 一键平账至 1 亿」！`;
        rerender(); return;
      }
      if(PV_PACKS.pauseReason(pack,sh.rows)){
        state.opsToastType='err';state.opsToast='无法发布。请先到卡牌库核对候选卡的图价和库存。';rerender();return;
      }
      if (pack.promo?.enabled && pack.promo.type === 'DISCOUNT' && !window.PV_PACK_PROMO.safeDiscount(v, pack.promo.promoPriceRM, sh.rows)) {
        state.opsToastType = 'err'; state.opsToast = '当前活动价无法通过新奖池或售价校验，请先调整活动设置。'; rerender(); return;
      }
      if (sh.meta.netMarginPct < 5.5) { state.opsToastType = 'err'; state.opsToast = `发布被阻断：净毛利 ${sh.meta.netMarginPct.toFixed(2)}% 低于 5.50% 安全红线，请调整售价或权重后重试！`; rerender(); return; }
      if (pack._draft) {
        const dr = pack._draft;
        pack.title = dr.title; pack.priceRM = dr.priceRM; pack.cat = dr.cat; pack.poolMode = dr.poolMode; pack.formFilter = dr.formFilter;
        pack.curatedSkus = dr.curatedSkus ? dr.curatedSkus.slice() : pack.curatedSkus;
        pack.curatedTierMap = Object.assign({}, dr.curatedTierMap || {});
        pack.allocMode = dr.allocMode || 'EQUAL_IN_TIER';
        pack.skuWeightsMap = Object.assign({}, dr.skuWeightsMap || {});
        pack.weights = copyWeights(sh.meta.tierTotals || dr.weights); pack.tag = dr.tag; pack.sortOrder = dr.sortOrder;
        pack.foilSkin = dr.foilSkin || pack.foilSkin;
        pack.customCoverUrl = dr.customCoverUrl || '';
        pack.customCoverHasTitle = !!dr.customCoverHasTitle;
        pack.coverLayers = Array.isArray(dr.coverLayers) ? copyCoverLayers(dr.coverLayers) : defaultCoverLayers(pack);
      }
      const nextVer = 'v' + String((parseInt(String(pack.poolVer || 'v14').replace(/\D/g, ''), 10) || 14) + 1).padStart(2, '0');
      const snap = D.compilePackPool(pack, pack.weights, pack.formFilter || 'ALL', pack.poolMode);
      pack.poolVer = nextVer; pack.published = true; pack.isNewDraft = false; pack.everPublished = true; delete pack._draft;
      state.opsToastType = ''; state.opsToast = `原子发布成功：${pack.title} (THB ${pack.priceRM}) 冻结 ${snap.length} 款 SKU (SUM=100,000,000)，已同步前台！`;
      rerender();
    });
    const newPackB = document.getElementById('ps-create-pack');
    if (newPackB) newPackB.addEventListener('click', function () {
      draftSeq += 1;
      const seq = D.PACKS.length + 1, id = 'tcg-pack-' + Date.now().toString(36) + '-' + draftSeq;
      const np = { id: id, cat: 'pkm', vol: 'high', published: false, isNewDraft: true, poolMode: 'CURATED', curatedSkus: [], formFilter: 'ALL', sortOrder: seq * 10, stageTheme: 'gold', foilSkin: 'moto-sky-papaya', title: 'TH Pure TCG Pack #' + seq, priceRM: 50, topRM: 0, pulls: 0, img: './assets/cut-pack-crown-gold.png', poolVer: 'v01', weights: { chase: 0.35, epic: 2.65, rare: 13.0, base: 84.0 }, tag: 'Pure TCG · Draft', desc: 'Created in Luckplay TCG Studio with 100-skin foil composer.', coverLayers: [] };
      D.PACKS.unshift(np); drafts.select(ps, np);
      ps.listFilter = 'drafts'; ps.listScroll = 0;
      state.opsToastType = 'info'; state.opsToast = `新卡包草稿「${np.title}」已创建（空白清单，绝不自动拉全库）。请点击「✨ 按规则一键填充草稿」或「🔍 分页表格选 SKU」配置奖池！`;
      rerender();
    });
    const prevB = document.getElementById('ps-preview-pack');
    if (prevB && refreshApp) prevB.addEventListener('click', function () { state.surface = 'player'; state.activePackId = pack.id; state.view = 'stage'; refreshApp(); });

    if (window.PV_ADMIN_STUDIO_FOIL) window.PV_ADMIN_STUDIO_FOIL.bindFoilEvents(mount, pack, ps, rerender, {
      getDraft: function () { return touchDraft(pack); },
      getView: function () { return draftView(pack); }
    });
  }

  return { renderPacksStudio: renderPacksStudio, bindEvents: bindEvents };
})();

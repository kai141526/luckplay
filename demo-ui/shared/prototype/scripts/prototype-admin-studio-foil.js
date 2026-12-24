// V11.0 ADMIN PACK STUDIO — FOIL COVER COMPOSER (3D Studio 100 + Custom Uploads + Classic 100 · 0–3 Card Layers)
window.PV_ADMIN_STUDIO_FOIL = (function () {
  const D = window.PV_DATA;
  const F = window.PV_FOIL;
  const LAYER_NAMES = { i1: '五档路飞', i2: '灰毡帽皮卡丘', i3: '喷火龙 ex', i6: '超梦 VSTAR', i9: '151 皮卡丘', i10: '火恐龙 AR', i12: '伊布特典', i14: '泡泡梦幻', i15: '红发漫画', i16: '洛奇亚 V', i18: '月亮伊布' };

  function is3dPkm(sk) {
    if (!sk || sk.isCustom || sk.family === 'custom') return false;
    const f = String(sk.family || '').toLowerCase(), id = String(sk.id || '').toLowerCase();
    return f === '3d-pkm' || f === '3d_pkm' || f === 'pkm-3d' || f === 'pokemon' || (sk.is3dAsset && (sk.cat === 'pkm' || sk.ip === 'pkm' || /pkm|poke/.test(f + ' ' + id)));
  }
  function is3dOp(sk) {
    if (!sk || sk.isCustom || sk.family === 'custom') return false;
    const f = String(sk.family || '').toLowerCase(), id = String(sk.id || '').toLowerCase();
    return f === '3d-op' || f === '3d_op' || f === 'op-3d' || f === 'onepiece' || (sk.is3dAsset && (sk.cat === 'op' || sk.ip === 'op' || /(^|[-_])op([-_]|$)|onepiece/.test(f + ' ' + id)));
  }
  function isCustomSkin(sk) { return !!(sk && (sk.isCustom || sk.family === 'custom')); }
  function packView(pack, options) {
    if (options && options.view) return options.view;
    return pack._draft ? Object.assign({}, pack, pack._draft) : pack;
  }

  function partitionLibrary() {
    const all = F.getAllSkins ? F.getAllSkins() : F.FOIL_SKINS;
    const pkm = [], op = [], custom = [], classic = [];
    all.forEach(function (sk) {
      if (isCustomSkin(sk)) custom.push(sk);
      else if (is3dPkm(sk)) pkm.push(sk);
      else if (is3dOp(sk)) op.push(sk);
      else classic.push(sk);
    });
    return { all: all, pkm: pkm, op: op, custom: custom, classic: classic };
  }

  function resolveInitialTab(pack, ps, lib, activeSkin) {
    if (ps.foilTab && ps._foilPackId === pack.id) return ps.foilTab;
    ps._foilPackId = pack.id;
    if (isCustomSkin(activeSkin)) return (ps.foilTab = 'custom');
    if (is3dOp(activeSkin)) return (ps.foilTab = '3d-op');
    if (is3dPkm(activeSkin)) return (ps.foilTab = '3d-pkm');
    if (lib.pkm.length || lib.op.length) return (ps.foilTab = pack.cat === 'op' ? '3d-op' : '3d-pkm');
    if (activeSkin && activeSkin.family) ps.foilFamily = activeSkin.family;
    return (ps.foilTab = 'classic');
  }

  function filterSkins(lib, ps) {
    const q = (ps.foilQuery || '').trim().toLowerCase();
    if (q) {
      return lib.all.filter(function (sk) {
        return String(sk.name || '').toLowerCase().indexOf(q) >= 0
          || String(sk.zhName || '').toLowerCase().indexOf(q) >= 0
          || String(sk.family || '').toLowerCase().indexOf(q) >= 0
          || String(sk.id || '').toLowerCase().indexOf(q) >= 0;
      });
    }
    if (ps.foilTab === '3d-pkm') return lib.pkm;
    if (ps.foilTab === '3d-op') return lib.op;
    if (ps.foilTab === 'custom') return lib.custom;
    const fam = ps.foilFamily || 'luxury';
    return lib.classic.filter(function (sk) { return sk.family === fam; });
  }

  function renderSwatchHtml(skins, activeId, isSearch) {
    if (!skins.length) {
      const msg = isSearch ? '未找到匹配包面模板，请尝试其他关键词。' : '当前分组暂无模板，可点击上方「上传封面模板」或切换其他分类。';
      return `<div class="ps-foil-empty" style="margin:6px">${msg}</div>`;
    }
    return skins.map(function (sk, idx) {
      const on = activeId === sk.id;
      const isPhoto = !!(sk.is3dAsset || sk.isCustom || sk.imageUrl || sk.coverUrl);
      const src = isPhoto ? (sk.thumbUrl || sk.imageUrl || sk.coverUrl) : (idx < 18 ? F.getSwatchFoilDataUrl(sk.id) : '');
      const label = sk.zhName || sk.name || sk.id;
      const parts = label.split(' · '), mainLbl = parts[0] || label, subLbl = parts[1] ? ((sk.tier ? String(sk.tier).toUpperCase() + ' ' : '') + parts[1]) : '';
      return `<div class="ps-foil-tile">
        <button type="button" class="foil-swatch-btn ${on ? 'active' : ''}" data-ps-skin="${D.esc(sk.id)}" title="${D.esc(label)}">
          ${on ? '<span class="ps-foil-chk" aria-hidden="true">✓</span>' : ''}
          <img ${src ? `src="${D.esc(src)}"` : `data-lazy-skin="${D.esc(sk.id)}"`} alt="${D.esc(label)}" loading="lazy" decoding="async">
          <span class="ps-foil-name">${D.esc(mainLbl)}</span>
          ${subLbl ? `<span style="font-size:var(--ui-caption, 12px);font-weight:700;color:#475569;line-height:1.1;white-space:nowrap">${D.esc(subLbl)}</span>` : ''}
        </button>
        ${isCustomSkin(sk) ? `<button type="button" class="ps-foil-del" data-ps-del-tpl="${D.esc(sk.id)}" aria-label="移除模板「${D.esc(label)}」" title="移除模板">×</button>` : ''}
      </div>`;
    }).join('');
  }

  function renderGridRegion(lib, ps, activeId) {
    const q = (ps.foilQuery || '').trim();
    const list = filterSkins(lib, ps);
    const meta = q ? `<div style="font-size:var(--ui-caption, 12px);color:#525252;margin-bottom:6px">全局搜索「${D.esc(q)}」· 共找到 <strong>${list.length}</strong> 款模板</div>` : '';
    const subChips = (!q && ps.foilTab === 'classic') ? `<div class="ps-foil-subchips">
      ${F.FAMILIES.map(function (fm) {
        const cnt = lib.classic.filter(function (s) { return s.family === fm.id; }).length;
        return `<button type="button" class="luka-btn sm ${(ps.foilFamily || 'luxury') === fm.id ? 'primary' : ''}" data-ps-fam="${fm.id}">${fm.zh} (${cnt})</button>`;
      }).join('')}
    </div>` : '';
    return `${subChips}${meta}<div class="ps-foil-grid" id="ps-foil-grid">${renderSwatchHtml(list, activeId, !!q)}</div>`;
  }

  function renderFoilSection(pack, ps, options) {
    const view = packView(pack, options);
    const layers = Array.isArray(view.coverLayers) ? view.coverLayers : [];
    const actLayer = layers[ps.layerIdx] || null;
    const lib = partitionLibrary();
    const activeSkin = F.resolveSkin ? F.resolveSkin(view.foilSkin) : F.FOIL_SKINS[0];
    const activeId = activeSkin ? activeSkin.id : '';
    const tab = resolveInitialTab(view, ps, lib, activeSkin);
    const poolLen = D.getPoolForPack(view.id).length;
    const tabs = [
      { id: '3d-pkm', label: `3D 典藏 · 宝可梦 (${lib.pkm.length})` },
      { id: '3d-op', label: `3D 典藏 · 海贼王 (${lib.op.length})` },
      { id: 'custom', label: `自定义上传 (${lib.custom.length})` },
      { id: 'classic', label: `经典程序化 (${lib.classic.length})` }
    ];

    return `<div class="luka-card" id="ps-foil-composer">
      <h2 class="luka-card-title">卡包封面（3D 典藏 · 自定义上传 · 经典程序化与 0–3 张图层排版）</h2>
      <div class="ps-foil-layout">
        <div style="min-width:0">
          <div class="ps-foil-tabs" role="tablist" aria-label="封面模板库">
            ${tabs.map(function (t) {
              return `<button type="button" role="tab" aria-selected="${tab === t.id}" class="ps-foil-tab ${tab === t.id ? 'active' : ''}" data-ps-tab="${t.id}">${t.label}</button>`;
            }).join('')}
          </div>
          <div class="ps-foil-toolbar">
            <input type="search" class="luka-input ps-foil-search" id="ps-foil-q" aria-label="搜索全部模板" placeholder="搜索全部 ${lib.all.length} 款模板（名称 / 系列 / ID）..." value="${D.esc(ps.foilQuery || '')}">
            <button type="button" class="luka-btn sm ${ps.uploadOpen ? 'primary' : ''}" id="ps-upload-toggle" aria-expanded="${!!ps.uploadOpen}">+ 上传封面模板</button>
          </div>
          ${ps.uploadOpen ? `<div class="ps-foil-upload-box" id="ps-upload-box">
            <div class="ps-foil-upload-row">
              <input type="text" class="luka-input" id="ps-up-name" value="${D.esc(ps.uploadName || '')}" placeholder="模板名称（可选，默认取文件名）" style="flex:1;min-width:150px;height:30px">
              <div style="display:inline-flex;align-items:center;gap:4px">
                <span style="color:#525252;font-size:var(--ui-caption, 12px)">标题字色</span>
                <button type="button" class="luka-btn sm ${!ps.uploadLightInk ? 'primary' : ''}" data-ps-upink="0">浅色字</button>
                <button type="button" class="luka-btn sm ${ps.uploadLightInk ? 'primary' : ''}" data-ps-upink="1">深色字</button>
              </div>
              <label class="luka-btn sm primary" style="cursor:pointer;margin:0">
                选择图片
                <input type="file" id="ps-up-file" accept="image/png,image/webp,image/jpeg,image/svg+xml" style="display:none">
              </label>
            </div>
            <div style="font-size:var(--ui-caption, 12px);color:#525252">支持 PNG / WebP / JPEG / SVG，自动压缩至 ≤600×870 并保留透明通道，立即存入「自定义上传」。</div>
            ${ps.uploadError ? `<div class="ps-foil-upload-err" id="ps-up-err">${D.esc(ps.uploadError)}</div>` : '<div class="ps-foil-upload-err" id="ps-up-err"></div>'}
          </div>` : ''}
          ${ps.lastRemovedTpl ? `<div class="ps-foil-undo-bar">
            <span>已移除模板「${D.esc(ps.lastRemovedTpl.zhName || ps.lastRemovedTpl.name)}」</span>
            <button type="button" class="luka-btn sm" id="ps-undo-tpl">撤销</button>
          </div>` : ''}
          <div id="ps-foil-results">${renderGridRegion(lib, ps, activeId)}</div>
        </div>

        <div class="luka-tonal-well">
          <div style="display:grid;gap:9px;margin-bottom:10px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
              <strong style="font-size:0.8rem">前景卡牌叠加</strong>
              <span style="font-size:var(--ui-caption, 12px);color:#525252">卡包名称展示在封面下方 · 封面专注 3D 质感与品牌徽标</span>
            </div>
            <div class="ps-foil-seg" role="group" aria-label="前景卡牌数量">
              <button type="button" class="luka-btn sm ${layers.length === 0 ? 'primary' : ''}" data-ps-preset="0">纯封面 (0 张)</button>
              <button type="button" class="luka-btn sm ${layers.length === 1 ? 'primary' : ''}" data-ps-preset="1" ${poolLen < 1 ? 'disabled' : ''}>1 张</button>
              <button type="button" class="luka-btn sm ${layers.length === 2 ? 'primary' : ''}" data-ps-preset="2" ${poolLen < 2 ? 'disabled' : ''}>2 张</button>
              <button type="button" class="luka-btn sm ${layers.length >= 3 ? 'primary' : ''}" data-ps-preset="3" ${poolLen < 3 ? 'disabled' : ''}>3 张</button>
            </div>
          </div>
          <div class="luka-cover-layout">
            <div class="luka-cover-swatch">
              <div style="width:150px;margin:0 auto">${F.renderFullBleedPack(view, { editable: layers.length > 0, noTilt: true, selectedLayerIdx: ps.layerIdx })}</div>
              <div style="color:#E2E8F0;font-size:var(--ui-caption, 12px);font-weight:600;margin-top:6px;line-height:1.3">${D.esc(activeSkin?.zhName || activeSkin?.name || view.foilSkin)}</div>
              ${layers.length > 0 ? '<div style="color:#94A3B8;font-size:var(--ui-caption, 12px);margin-top:3px">直接拖拽卡包上奖品图层</div>' : ''}
            </div>
            <div style="display:grid;gap:7px;font-size:0.8rem;min-width:0">
              ${layers.length === 0 ? `<div class="ps-foil-empty">当前为纯 3D 封面展示。<br>点击上方 <strong>1 / 2 / 3 张</strong> 可叠加可拖拽奖品卡。</div>` : `
                ${layers.map(function (ly, idx) {
                  const sn = LAYER_NAMES[ly.skuId] || ((D.POOL_ITEMS.find(function (x) { return x.id === ly.skuId; }) || {}).title || '').slice(0, 12);
                  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:4px;padding:4px 6px;border-radius:6px;background:${idx === ps.layerIdx ? '#DBEAFE' : '#FFFFFF'}">
                    <button type="button" data-ps-layer="${idx}" style="border:0;background:transparent;font-weight:700;cursor:pointer;text-align:left;font-size:0.75rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">图层 ${idx + 1}${sn ? ' · ' + D.esc(sn) : ''}</button>
                    <div style="display:flex;gap:3px">
                      <button type="button" class="luka-btn sm" data-ps-zup="${idx}" aria-label="上移图层" style="width:24px;height:22px;padding:0"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button>
                      <button type="button" class="luka-btn sm" data-ps-zdn="${idx}" aria-label="下移图层" style="width:24px;height:22px;padding:0"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg></button>
                    </div>
                  </div>`;
                }).join('')}
                ${actLayer ? `
                  <label style="display:flex;justify-content:space-between"><span>缩放 <span id="ps-lbl-sc">${Math.round((actLayer.scale || 1) * 100)}%</span></span><span id="ps-lbl-xy">横向 ${Math.round(actLayer.x)}% · 纵向 ${Math.round(actLayer.y)}%</span></label>
                  <input type="range" id="ps-rng-sc" min="0.55" max="1.35" step="0.03" value="${actLayer.scale || 1}">
                  <label style="display:flex;justify-content:space-between"><span>旋转角度</span><span id="ps-lbl-rot">${Math.round(actLayer.rot || 0)}°</span></label>
                  <input type="range" id="ps-rng-rot" min="-35" max="35" step="1" value="${actLayer.rot || 0}">
                ` : ''}
              `}
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function hydrateLazySwatches(root) {
    const grid = root && root.querySelector('#ps-foil-grid');
    if (!grid) return;
    const imgs = Array.from(grid.querySelectorAll('img[data-lazy-skin]'));
    if (!imgs.length) return;
    const loadImg = function (im) {
      const id = im.getAttribute('data-lazy-skin');
      if (!id) return;
      im.removeAttribute('data-lazy-skin');
      im.src = F.getSwatchFoilDataUrl(id);
    };
    if (typeof IntersectionObserver !== 'function') { imgs.forEach(loadImg); return; }
    const io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { loadImg(en.target); io.unobserve(en.target); } });
    }, { root: grid, rootMargin: '120px' });
    imgs.forEach(function (im) { io.observe(im); });
  }

  function processUploadedImage(file, ps, pack, rerender, editPack) {
    const okTypes = ['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml'];
    if (!file || (file.type && okTypes.indexOf(file.type) < 0)) { ps.uploadError = '仅支持 PNG、WebP、JPEG 或 SVG 图片文件。'; rerender(); return; }
    if (file.size > 8 * 1024 * 1024) { ps.uploadError = '图片体积超过 8MB 上限，请压缩后再上传。'; rerender(); return; }
    const reader = new FileReader();
    reader.onerror = function () { ps.uploadError = '读取本地图片失败，请重试。'; rerender(); };
    reader.onload = function () {
      const im = new Image();
      im.onerror = function () { ps.uploadError = '图片解码失败，请确认文件未损坏。'; rerender(); };
      im.onload = function () {
        const w = im.naturalWidth || 600, h = im.naturalHeight || 870;
        const sc = Math.min(1, 600 / w, 870 / h);
        const cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
        const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
        cv.getContext('2d').drawImage(im, 0, 0, cw, ch);
        let dataUrl = '';
        try { dataUrl = cv.toDataURL('image/webp', 0.86); } catch (_) {}
        if (!dataUrl || dataUrl.indexOf('data:image/webp') !== 0) {
          try { dataUrl = cv.toDataURL('image/png'); } catch (_) { ps.uploadError = '浏览器导出封面图失败。'; rerender(); return; }
        }
        const tsc = Math.min(1, 140 / w, 203 / h), tw = Math.max(1, Math.round(w * tsc)), th = Math.max(1, Math.round(h * tsc));
        const tcv = document.createElement('canvas'); tcv.width = tw; tcv.height = th;
        tcv.getContext('2d').drawImage(im, 0, 0, tw, th);
        let thumbUrl = dataUrl;
        try { const t = tcv.toDataURL('image/webp', 0.82); if (t && t.indexOf('data:image/') === 0) thumbUrl = t; } catch (_) {}
        const stem = (file.name || '自定义模板').replace(/\.[^.]+$/, '').slice(0, 24);
        const tplName = (ps.uploadName || '').trim() || stem || '自定义模板';
        try {
          const saved = F.addCustomTemplate({ name: tplName, zhName: tplName, imageUrl: dataUrl, thumbUrl: thumbUrl, lightInk: !!ps.uploadLightInk, isCustom: true, family: 'custom' });
          const target = editPack();
          target.foilSkin = saved.id;
          target.customCoverUrl = '';
          target.customCoverHasTitle = false;
          ps.foilTab = 'custom'; ps.foilQuery = ''; ps.uploadName = ''; ps.uploadError = ''; ps.uploadOpen = false; ps.lastRemovedTpl = null;
          rerender();
        } catch (err) {
          ps.uploadError = '本地存储空间不足，请先移除部分旧模板或上传更小尺寸图片。';
          rerender();
        }
      };
      im.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function bindFoilEvents(mount, pack, ps, rerender, options) {
    const composer = mount.querySelector('#ps-foil-composer');
    if (!composer) return;
    const editPack = function () { return options && options.getDraft ? options.getDraft() : pack; };
    const view = options && options.getView ? options.getView() : packView(pack, options);
    const layers = Array.isArray(view.coverLayers) ? view.coverLayers : [];
    hydrateLazySwatches(composer);

    composer.addEventListener('click', function (e) {
      const tabBtn = e.target.closest('[data-ps-tab]');
      if (tabBtn) { ps.foilTab = tabBtn.getAttribute('data-ps-tab'); ps.foilQuery = ''; rerender(); return; }
      const famBtn = e.target.closest('[data-ps-fam]');
      if (famBtn) { ps.foilFamily = famBtn.getAttribute('data-ps-fam'); ps.foilQuery = ''; rerender(); return; }
      const delBtn = e.target.closest('[data-ps-del-tpl]');
      if (delBtn) {
        const id = delBtn.getAttribute('data-ps-del-tpl');
        const removed = F.removeCustomTemplate ? F.removeCustomTemplate(id) : null;
        if (removed) ps.lastRemovedTpl = removed;
        rerender(); return;
      }
      const skinBtn = e.target.closest('[data-ps-skin]');
      if (skinBtn) {
        const target = editPack();
        target.foilSkin = skinBtn.getAttribute('data-ps-skin');
        target.customCoverUrl = '';
        target.customCoverHasTitle = false;
        rerender();
        return;
      }
      const preBtn = e.target.closest('[data-ps-preset]');
      if (preBtn && !preBtn.disabled) {
        const mode = preBtn.getAttribute('data-ps-preset');
        const target = editPack();
        target.coverLayers = mode === '0' ? [] : F.getPresetLayers(D.getPoolForPack(pack.id), mode);
        ps.layerIdx = 0; rerender(); return;
      }
      const inkBtn = e.target.closest('[data-ps-upink]');
      if (inkBtn) { ps.uploadLightInk = inkBtn.getAttribute('data-ps-upink') === '1'; rerender(); return; }
      const layBtn = e.target.closest('[data-ps-layer]');
      if (layBtn) { ps.layerIdx = Number(layBtn.getAttribute('data-ps-layer')); rerender(); return; }
      const zup = e.target.closest('[data-ps-zup]');
      if (zup) {
        const target = editPack();
        const l = (target.coverLayers || [])[Number(zup.getAttribute('data-ps-zup'))];
        if (l) { l.z = (l.z || 1) + 1; rerender(); }
        return;
      }
      const zdn = e.target.closest('[data-ps-zdn]');
      if (zdn) {
        const target = editPack();
        const l = (target.coverLayers || [])[Number(zdn.getAttribute('data-ps-zdn'))];
        if (l) { l.z = Math.max(1, (l.z || 1) - 1); rerender(); }
        return;
      }
      if (e.target.closest('#ps-upload-toggle')) { ps.uploadOpen = !ps.uploadOpen; ps.uploadError = ''; rerender(); return; }
      if (e.target.closest('#ps-undo-tpl') && ps.lastRemovedTpl) {
        try { F.addCustomTemplate(ps.lastRemovedTpl); ps.lastRemovedTpl = null; } catch (_) {}
        rerender();
      }
    });

    const fqIn = composer.querySelector('#ps-foil-q');
    if (fqIn) {
      let composing = false;
      const updateSearch = function () {
        ps.foilQuery = fqIn.value;
        const box = composer.querySelector('#ps-foil-results');
        const current = options && options.getView ? options.getView() : packView(pack, options);
        const act = F.resolveSkin ? F.resolveSkin(current.foilSkin) : null;
        if (box) { box.innerHTML = renderGridRegion(partitionLibrary(), ps, act ? act.id : ''); hydrateLazySwatches(composer); }
      };
      fqIn.addEventListener('compositionstart', function () { composing = true; });
      fqIn.addEventListener('compositionend', function () { composing = false; updateSearch(); });
      fqIn.addEventListener('input', function () { if (!composing) updateSearch(); });
    }

    const upName = composer.querySelector('#ps-up-name');
    if (upName) upName.addEventListener('input', function (e) { ps.uploadName = e.target.value; });
    const upFile = composer.querySelector('#ps-up-file');
    if (upFile) upFile.addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      if (file) processUploadedImage(file, ps, pack, rerender, editPack);
    });

    const actL = layers[ps.layerIdx || 0], rSc = document.getElementById('ps-rng-sc'), rRot = document.getElementById('ps-rng-rot');
    if (rSc && actL) rSc.addEventListener('input', function (e) {
      const target = editPack(), layer = (target.coverLayers || [])[ps.layerIdx || 0];
      if (!layer) return;
      layer.scale = Number(e.target.value);
      document.getElementById('ps-lbl-sc').textContent = Math.round(layer.scale * 100) + '%';
      const dom = mount.querySelector(`[data-layer-idx="${ps.layerIdx}"]`);
      if (dom) dom.style.transform = `translate(-50%,-50%) rotate(${layer.rot || 0}deg) scale(${layer.scale})`;
    });
    if (rRot && actL) rRot.addEventListener('input', function (e) {
      const target = editPack(), layer = (target.coverLayers || [])[ps.layerIdx || 0];
      if (!layer) return;
      layer.rot = Number(e.target.value);
      document.getElementById('ps-lbl-rot').textContent = layer.rot + '°';
      const dom = mount.querySelector(`[data-layer-idx="${ps.layerIdx}"]`);
      if (dom) dom.style.transform = `translate(-50%,-50%) rotate(${layer.rot}deg) scale(${layer.scale || 1})`;
    });
    const stageEl = composer.querySelector('[data-foil-drag-stage]');
    if (stageEl && layers.length) {
      let dragIdx = -1;
      stageEl.querySelectorAll('[data-layer-idx]').forEach(function (el) {
        el.addEventListener('pointerdown', function (e) { e.preventDefault(); dragIdx = Number(el.getAttribute('data-layer-idx')); ps.layerIdx = dragIdx; if (el.setPointerCapture) el.setPointerCapture(e.pointerId); });
      });
      stageEl.addEventListener('pointermove', function (e) {
        const target = dragIdx >= 0 ? editPack() : null, editLayers = target && target.coverLayers;
        if (dragIdx < 0 || !editLayers || !editLayers[dragIdx]) return;
        const rect = stageEl.getBoundingClientRect();
        editLayers[dragIdx].x = Math.round(Math.max(14, Math.min(86, ((e.clientX - rect.left) / rect.width) * 100)));
        editLayers[dragIdx].y = Math.round(Math.max(24, Math.min(86, ((e.clientY - rect.top) / rect.height) * 100)));
        const xy = document.getElementById('ps-lbl-xy'); if (xy) xy.textContent = '横向 ' + editLayers[dragIdx].x + '% · 纵向 ' + editLayers[dragIdx].y + '%';
        const dom = stageEl.querySelector(`[data-layer-idx="${dragIdx}"]`); if (dom) { dom.style.left = editLayers[dragIdx].x + '%'; dom.style.top = editLayers[dragIdx].y + '%'; }
      });
      stageEl.addEventListener('pointerup', function () { if (dragIdx >= 0) { dragIdx = -1; rerender(); } });
    }
  }

  return { renderFoilSection: renderFoilSection, bindFoilEvents: bindFoilEvents };
})();

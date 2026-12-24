// Equal projected area. Grade labels belong to slabs only. Optical tier belongs to the pack.
window.PV_SLAB = (function () {
  function escSvg(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // Structured catalogue values win. Explicit raw condition overrides a legacy title.
  function parseGrade(item) {
    if (!item || window.PV_HOLDER_VARIANT.isRaw(item)) return null;
    // A sparse history row may only retain its catalogue key. Do not re-grade snapshots.
    if (item.skuId && !item.title && !item.gradeEntity && !item.grade_entity && !item.grade &&
        !item.gradeScore && !item.grade_score && !/[-_]raw$/i.test(item.sku || '')) {
      const master = window.PV_DATA?.POOL_ITEMS?.find(x=>x.id===item.skuId||x.sku===item.skuId);
      if (master?.gradeEntity) item = {...item,gradeEntity:master.gradeEntity,gradeScore:master.gradeScore,...window.PV_HOLDER_PHOTO.fields(item,master)};
    }
    const legacy = String(item.grade || item.title || '').trim().match(/^(PSA|BGS|CGC|SGC|TAG|ARS)\s+(10\+?|[1-9](?:\.5)?)(?=\s|$)/i);
    const entity = String(item.gradeEntity || item.grade_entity || legacy?.[1] || '').trim().toUpperCase();
    const sc = String(item.gradeScore || item.grade_score || (entity === legacy?.[1].toUpperCase() ? legacy[2] : '')).trim();
    const numeric=/^(?:10|[1-9](?:\.5)?|(?:10|[1-9])\.0+)$/.test(sc);
    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(entity) || (!numeric && !(entity==='ARS' && sc==='10+'))) return null;
    const score = sc==='10+' ? sc : String(Number(sc));
    const explicit = String(item.gradeSub || item.grade_sub || '').trim().toUpperCase();
    const known = {PSA:{10:'Gem Mint',9:'Mint','8.5':'NM-MT+',8:'NM-MT'},BGS:{'9.5':'Gem Mint',9:'Mint'},SGC:{'9.5':'Mint+',9:'Mint'}};
    const sub = explicit === 'PRISTINE' && score === '10' && ['CGC','BGS'].includes(entity) ? 'Pristine'
      : explicit === 'GEM MINT' || explicit === 'GEM MT' ? 'Gem Mint' : known[entity]?.[score] || '';
    return window.PV_HOLDER_PHOTO.describe(item,{entity,score,sub});
  }

  // Resolve existing illustrations. A different card is never an acceptable fallback.
  function previewState(item) { 
    if(item?.standardPreview)return 'standard';
    if(item?.archiveProjection||item?.snapshotSite==='my')return undefined;
    const review=window.PV_PRICE_REVIEW, kind=review?.reviews.get(item?.skuId||item?.id);
    return kind==='standard'&&item?.sku&&!review.standard(item)?undefined:kind;
   }
  function resolveCardArtUrl(item) {
    const kind=previewState(item);
    if(kind==='standard')return item.rawArt || '';
    if(['mismatch','revoked','offline'].includes(kind))return '';
    if(item?.archiveProjection&&!item.front_media_id)return '';
    if(item?.fulfilment==='single'&&item.front_media_id)return item.rawArt||item.img||'';
    const title = String((item && item.title) || '');
    if (/felt hat/i.test(title)) return './assets/raw-card-felt-hat.png';
    if (/umbreon.*csr/i.test(title)) return './assets/raw-card-umbreon-csr.png';
    if (/umbreon/i.test(title)) return './assets/raw-card-umbreon.png';
    if (/charmeleon/i.test(title)) return './assets/raw-card-charmeleon.png';
    if (/charizard/i.test(title)) return './assets/raw-card-charizard.png';
    if (/lugia/i.test(title)) return './assets/raw-card-lugia.png';
    if (/mewtwo/i.test(title)) return './assets/raw-card-mewtwo.png';
    if (/mew\b/i.test(title)) return './assets/raw-card-mew.png';
    if (/chopper/i.test(title)) return './assets/raw-card-chopper.png';
    if (/nami/i.test(title)) return './assets/raw-card-nami.png';
    if (/zoro/i.test(title)) return './assets/raw-card-zoro.png';
    if (/shanks/i.test(title)) return './assets/raw-card-shanks.png';
    if (/enel/i.test(title)) return './assets/raw-card-enel.png';
    if (/luffy.*leader/i.test(title)) return './assets/raw-card-luffy-leader.png';
    if (/luffy.*sec/i.test(title)) return './assets/raw-card-luffy-sec.png';
    if (/luffy/i.test(title)) return './assets/raw-card-manga.png';
    if (/\b(?:sabo|ace)\b/i.test(title) && /raw-card-manga\.png/i.test(item.rawArt || item.img || '')) return '';
    if (/pikachu/i.test(title)) return './assets/raw-card-pikachu151.png';
    if (/eevee/i.test(title)) return './assets/raw-card-eevee.png';
    return item?.rawArt || item?.img || '';
  }

  // Direct face art stays uncropped. Printing, issue and grade belong on the label, not on the artwork.
  document.addEventListener('error', function(event) {
    const img=event.target;
    if(!img?.matches?.('img.slab-card-art, img.cutout-raw-img'))return;
    const art=img.closest('.prize-visual');
    if(!art || !window.PV_CARD_BACK || !window.PV_BRAND_ICONS)return;
    const area=art.closest('[data-prize-3d-stage]');
    if(area?.nextElementSibling?.matches('[data-turn]'))area.nextElementSibling.remove();
    area?.querySelector('[data-reverse]')?.remove();
    area?.querySelector('.lp-back')?.remove();
    area?.querySelector('.inspector-3d-object')?.classList.remove('is-reversed','can-flip');
    art.setAttribute('aria-hidden','false');
    art.dataset.placeholder='luckplay';
    img.outerHTML=window.PV_CARD_BACK.placeholder();
  },true);
  function renderCardFaceHtml(item, src) {
    return `<span class="slab-card-frame"><img class="slab-card-art" src="${escSvg(src)}" alt="" draggable="false"></span>`;
  }

  function labelInfo(item, g) {
    const info=window.PV_SKU_META?.lookupMaster?.(item)||{};
    const series=item.setCode||item.set_code||info.setCode||item.set||item.series||'';
    const printing=item.cardRarity||item.printing||info.cardRarity||'';
    const title=String(item.title||'').replace(/^(?:PSA|BGS|CGC|SGC|TAG|ARS)\s+[\d.+]+\s+/i,'').replace(/\s*#\d{2,4}\s*$/,'');
    return {year:item.year||info.year,series,printing,title};
  }

  let uidCounter = 0;

  // A short travelling reflection follows the round-edge path. Its centre never crosses the artwork.
  function reflection(uid, graded) {
    const path = 'lp-rim-' + uid;
    return `${graded ? '<span class="lp-facet" aria-hidden="true"></span>' : ''}
      <svg class="lp-orbit" aria-hidden="true" focusable="false">
        <defs><rect id="${path}" x="0" y="0" width="100%" height="100%" rx="7.5%" ry="${graded?'4.5%':'5.36%'}" class="lp-trajectory" pathLength="100"/></defs>
        <g class="lp-beam" stroke-linecap="round" fill="none">
          <use href="#${path}" stroke="var(--lp-ray)" stroke-width="4" stroke-opacity=".28" stroke-dasharray="15 39 7 39"/>
          <use href="#${path}" stroke="var(--lp-ray)" stroke-width="2.6" stroke-opacity=".58" stroke-dasharray="10 42 5 43"/>
          <use href="#${path}" stroke="white" stroke-width="1.5" stroke-opacity=".8" stroke-dasharray="7 44 3 46"/>
          <use href="#${path}" stroke="white" stroke-width="2.4" stroke-dasharray="3 97"/>
        </g>
      </svg>`;
  }

  // Separate composition for an already redacted, full-holder PSA scan. Never infer this
  // profile, the grade, or an inventory assignment from a filename, title or image size.
  async function renderMaskedPSA(item, data, sizeClass) {
    if (item?.scanProfile !== 'psa-masked-1200' || item.gradeEntity !== 'PSA' ||
        window.PV_HOLDER_VARIANT.isRaw(item) ||
        typeof data !== 'string' || data.length > 12*1024*1024 ||
        !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new TypeError('Invalid masked PSA input');
    const image = new Image();
    image.src = data;
    await image.decode();
    if (image.naturalWidth < 400 || image.naturalWidth > 3600 ||
        Math.abs(image.naturalHeight - image.naturalWidth * 2010/1200) > 1) throw new RangeError('Wrong scan profile');
    const grade = item.gradeScore == null || item.gradeScore === '' ? {entity:'PSA', score:'', sub:'',variant:'psa'} : parseGrade(item);
    if (!grade) throw new TypeError('Invalid grade');
    const label = window.PV_HOLDER_LABEL.render(labelInfo(item,grade),grade,++uidCounter);
    return `<div class="prize-visual ${escSvg(sizeClass || 'sz-inspector')} lp-case is-slab is-whole-scan" data-finish="base" ${window.PV_HOLDER.geometry({...grade,variant:null})} role="img" aria-label="${escSvg(item.title)}">
      <span class="lp-glass"><img class="lp-scan" alt="" draggable="false" src="${data}"><span class="lp-label">${label}</span></span>
    </div>`;
  }

  function renderPrizeArt(item, sizeClass) {
    const g = parseGrade(item), cls = escSvg(sizeClass || 'sz-md');
    const src = resolveCardArtUrl(item);
    if (!src && previewState(item)==='offline' && window.PV_CARD_BACK && window.PV_BRAND_ICONS) {
      const label=window.PV_I18N.pick(document.documentElement.lang,{en:'Illustration',th:'ภาพประกอบ','zh-Hans':'示意图','zh-Hant':'示意圖'});
      const title=item?.title;
      return `<div class="prize-visual ${cls} lp-case lp-back is-card-back is-bare-card" data-placeholder="luckplay" role="img" aria-label="${escSvg(title)} · ${label}"><span class="lp-paper"><span class="lp-window">${window.PV_CARD_BACK.placeholder()}</span></span></div>`;
    }
    if (!src) {
      const label = window.PV_I18N.pick(document.documentElement.lang, {en:'Art pending',th:'รอรูปภาพ','zh-Hans':'待补图','zh-Hant':'待補圖'});
      return `<div class="prize-visual ${cls} lp-art-pending" role="img" aria-label="${escSvg(item?.title)} · ${label}"><span>${label}</span></div>`;
    }
    const raw = item && (item.slots === 1 || /raw-card-/.test(item.rawArt || item.img) || item.condition === 'RAW_NM');
    if (!g && !raw) {
      return `<div class="prize-visual ${cls} is-cutout"><img class="cutout-raw-img" src="${escSvg(src)}" alt="${escSvg(item && item.title)}"></div>`;
    }
    const uid = ++uidCounter;
    const tier = ['base','rare','epic','chase'].includes(item.tier) ? item.tier : 'base';
    const kind = g ? 'is-slab slab-' + escSvg(g.entity.toLowerCase()) : 'is-cutout is-bare-card';
    const H = window.PV_HOLDER;
    const label = g ? window.PV_HOLDER_LABEL.render(labelInfo(item,g),g,uid) : '';
    const lit = ['sz-grid','sz-inspector','sz-hero','sz-vault'].includes(cls);
    return `<div class="prize-visual ${cls} lp-case ${kind}" data-finish="${tier}" ${g ? H.geometry(g) : ''} role="img" aria-label="${escSvg(item.title)}">
      <span class="${g ? 'lp-glass' : 'lp-paper'}">
        ${g ? `<span class="lp-label">${label}</span>` : ''}
        <span class="lp-window">${renderCardFaceHtml(item,src)}<span class="slab-holo-foil"></span></span>
        ${g ? H.material(g) : ''}
        ${lit ? reflection(uid,g) : ''}
      </span>
    </div>`;
  }

  function render3DPrizeStage(item, opts) {
    const o = opts || {};
    const front = renderPrizeArt(item, o.sizeClass || 'sz-inspector');
    const fitRaw=item?.fulfilment==='single' && !item.standardPreview &&
      previewState(item)!=='standard' && window.PV_HOLDER_VARIANT.isRaw(item);
    const draft=o.privateReverse&&item.standardPreview&&item.condition==='RAW_NM'&&!parseGrade(item)
      ?window.PV_CARD_BACK.draftSurface(o.privateReverse,o.sizeClass||'sz-inspector'):'';
    const reversible = o.flip && (draft||window.PV_CARD_BACK.approvedBack(item,parseGrade(item))) && !front.includes('data-placeholder') && !front.includes('lp-art-pending') && front.includes('lp-case');
    return `<div class="inspector-3d-arena ${o.compact ? 'is-compact' : ''}" data-prize-3d-stage>
      <div class="inspector-3d-rig" data-prize-3d-rig>
        <div class="inspector-3d-shadow"></div>
        <div class="inspector-3d-object"${fitRaw?' data-raw-fit':''}><span class="lp-edge" aria-hidden="true"><i></i><i></i><i></i><i></i></span>${front}<div class="inspector-holo-sheen"></div>
          ${reversible ? `<template data-reverse>${draft||renderCardBack(item,o.sizeClass || 'sz-inspector',o.pack)}</template>` : ''}
        </div>
      </div>
      ${o.hint === '' ? '' : `<div class="inspector-3d-hint" data-prize-tilt-hint>${escSvg(o.hint || 'Drag to tilt')}</div>`}
    </div>${reversible ? `<button type="button" data-turn ${draft?'':'data-grant="'+escSvg(window.PV_CARD_BACK.keyFor(item.approvedReverse))+'"'} class="vi-turn"  aria-label="${escSvg(o.flip[0])}" title="${escSvg(o.flip[0])}">
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8m0 5v1a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-6"/><path d="M3.7 9.4C2.6 10 2 10.8 2 11.6 2 14 6.5 16 12 16s10-2 10-4.4c0-.7-.5-1.4-1.3-2m-10 3.6 3 2.8-3 2.6"/></svg>
    </button>` : ''}`;
  }

  // Fit the verified face inside the original 5:7 footprint. The reverse inherits
  // this rectangle, never a second measurement, so a turn cannot move the frame.
  function fitRawFace(rig) {
    const object=rig.querySelector('[data-raw-fit]');
    const art=object?.querySelector('.is-bare-card:not(.lp-back) img.slab-card-art');
    if (!art) return;
    const fit=()=>{
      if (!art.naturalWidth || !art.naturalHeight) {
        object.style.removeProperty('--raw-inset');
        return;
      }
      const ratio=(art.naturalWidth / art.naturalHeight)/(5/7);
      const x=50*Math.max(0,1-ratio);
      const y=50*(1-.9165/Math.max(1,ratio));
      object.style.setProperty('--raw-inset',`${y}% ${x}%`);
    };
    art.addEventListener('load',fit);
    art.addEventListener('error',fit);
    if(art.complete)fit();
  }

  function bindPrize3D(root, options = {}) {
    const arena = root?.querySelector('.inspector-3d-arena');
    if (!arena || arena.dataset.tiltReady) return;
    const rig = root.querySelector('[data-prize-3d-rig]');
    const hint = root.querySelector('.inspector-3d-hint');
    const quiet = matchMedia('(prefers-reduced-motion: reduce)');
    if (!rig) return;
    fitRawFace(rig);
    const turn = root.querySelector('[data-turn]');
    if (turn && options.flip) {
      const object=rig.querySelector('.inspector-3d-object');
      const front=object.querySelector('.lp-case');
      object.classList.add('can-flip');
      const failBack=()=>{
        const restore=turn===document.activeElement;
        object.classList.remove('can-flip','is-reversed');
        object.querySelector('.lp-back')?.remove();
        object.querySelector('template[data-reverse]')?.remove();
        front.setAttribute('aria-hidden','false');
        turn.remove();
        if(options.onBackError){options.onBackError(restore);return;}
        if(restore)(root.closest('#pv-modal-card,#luka-dialog-body')?.querySelector('#pv-modal-close,#gs-close,#front-close')||root.querySelector('summary,button'))?.focus();
      };
      turn.addEventListener('reverse-withdrawn',failBack,{once:true});
      object.addEventListener('error',event=>{
        if(event.target?.matches?.('img.slab-back-svg,img.slab-card-art,img.cutout-raw-img'))failBack();
      },true);
      turn.addEventListener('click',()=>{
        const template=object.querySelector('template[data-reverse]');
        if(template) {
          template.replaceWith(template.content.cloneNode(true));
          // Resolve the incoming face's starting pose before the first turn.
          void object.querySelector('.lp-back').offsetWidth;
        }
        window.PV_HOLDER.release();
        const back=object.classList.toggle('is-reversed');
        front.setAttribute('aria-hidden',String(back));
        object.querySelector('.lp-back').setAttribute('aria-hidden',String(!back));
        turn.title=options.flip[back?1:0];turn.setAttribute('aria-label',turn.title);
      });
    }
    if(quiet.matches){arena.dataset.tiltReady='true';return;}
    arena.dataset.tiltReady = 'true';
    if(!options.compact) arena.tabIndex = 0;
    arena.setAttribute('aria-label', options.hint || '方向键倾斜，Home 复位');
    arena.setAttribute('aria-keyshortcuts','ArrowLeft ArrowRight ArrowUp ArrowDown Home');
    if (hint) { hint.id = 'vi-inspect-hint'; arena.setAttribute('aria-describedby', hint.id); }
    let pointerId = null;
    let frame = 0;
    let from, to;

    function setTilt(x, y) {
      if (quiet.matches) return;
      rig.classList.add('is-active-tilt');
      window.PV_HOLDER.light(rig,x,y);
      rig.style.setProperty('--prx', (-y * 16).toFixed(2) + 'deg');
      rig.style.setProperty('--pry', (x * 18).toFixed(2) + 'deg');
      rig.style.setProperty('--pgx', Math.round(50 + x * 43) + '%');
      rig.style.setProperty('--pgy', Math.round(50 + y * 43) + '%');
      if (!arena.classList.contains('is-used')) {
        options.onUse?.();
        arena.classList.add('is-used');
        if (hint) hint.classList.add('is-used');
      }
    }
    function move(e) {
      if (quiet.matches) return;
      if (pointerId !== null ? pointerId !== e.pointerId : e.pointerType !== 'mouse') return;
      from = e.clientX; to = e.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const rect = arena.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const norm = v => Math.max(-1, Math.min(1, v * 2 - 1));
        setTilt(norm((from - rect.left) / rect.width), norm((to - rect.top) / rect.height));
      });
    }
    function stop(event) {
      if (pointerId !== null && event?.pointerId != null && event.pointerId !== pointerId) return;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      pointerId = null;
      arena.classList.remove('is-dragging','is-used');
      window.PV_HOLDER.release();
      rig.classList.remove('is-active-tilt');
      for (const name of ['--prx','--pry','--pgx','--pgy']) rig.style.removeProperty(name);
    }
    arena.addEventListener('pointerdown', event => {
      if (quiet.matches || pointerId !== null || event.button !== 0 || options.compact) return;
      pointerId = event.pointerId;
      try { arena.setPointerCapture?.(pointerId); }
      catch(error) {
        // A touch can already have ended when the event reaches a newly mounted viewer.
        if(error.name!=='NotFoundError')throw error;
      }
      arena.classList.add('is-dragging');
      move(event);
    });
    arena.addEventListener('pointermove',move);
    for (const name of ['pointerup','pointercancel','lostpointercapture','blur']) arena.addEventListener(name,stop);
    arena.addEventListener('pointerleave', () => {
      if (pointerId===null || !arena.hasPointerCapture?.(pointerId)) stop();
    });
    arena.addEventListener('keydown', event => {
      if (quiet.matches) return;
      const keys = { ArrowLeft: [-.8,0], ArrowRight: [.8,0], ArrowUp: [0,-.8], ArrowDown: [0,.8] };
      if (event.key === 'Home') {event.preventDefault(); stop(); return;}
      if (!keys[event.key]) return;
      event.preventDefault();
      setTilt(...keys[event.key]);
    });
  }

  function render3DFoilPack(pack, opts) {
    const o = opts || {}, presetTilt = ['tilt-tl', 'tilt-tr', 'tilt-bl', 'tilt-br'].indexOf(o.presetTilt) >= 0 ? o.presetTilt : '';
    const foilHtml = window.PV_FOIL ? window.PV_FOIL.renderFullBleedPack(pack, { noTilt: true, tearing: !!o.tearing }) : '';
    return `<div class="pack-3d-stage" data-pack-3d-stage><div class="pack-3d-rig ${presetTilt} ${o.tearing ? 'is-tearing' : ''}" id="${o.id || 'pack-3d-rig'}" style="width:206px;height:298px"><div class="pack-3d-shadow"></div><div style="width:100%;height:100%">${foilHtml}</div><div class="foil-specular-glare" style="border-radius:14px"></div></div></div>`;
  }

  function bind3DTilt(rootEl, onRipClick) {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-pack-3d-stage]').forEach(function (stageEl) {
      const rig = stageEl.querySelector('.pack-3d-rig'); if (!rig) return;
      stageEl.addEventListener('pointermove', function (e) {
        const rect = rig.getBoundingClientRect(); if (!rect.width || !rect.height) return;
        const nx = Math.max(-1, Math.min(1, (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2))), ny = Math.max(-1, Math.min(1, (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2)));
        rig.style.setProperty('--rx', +(-ny * 18).toFixed(2) + 'deg'); rig.style.setProperty('--ry', +(nx * 18).toFixed(2) + 'deg');
      });
      stageEl.addEventListener('pointerleave', function () { rig.style.setProperty('--rx', '0deg'); rig.style.setProperty('--ry', '0deg'); });
      if (onRipClick) rig.addEventListener('click', onRipClick);
    });
  }

  function bannerDecoration(item){
    const g=parseGrade(item);
    return window.PV_CARD_BACK.banner(item,g,g?labelInfo(item,g):null);
  }
  function renderCardBack(item, sizeClass, pack) {
    const g=parseGrade(item);
    return window.PV_CARD_BACK.render(item, g, sizeClass || 'sz-hero', pack, g ? labelInfo(item,g) : null);
  }

  function tierLabel(tier, lang) {
    const labels = {
      base: ['Base', 'Asas', '基础', '基礎'], rare: ['Rare', 'Jarang', '稀有', '稀有'],
      epic: ['Epic', 'Epik', '史诗', '史詩'], chase: ['Grail', 'Grail', '传说', '傳說']
    };
    return (labels[tier] || labels.base)[{ ms: 1, 'zh-Hans': 2, 'zh-Hant': 3 }[lang] || 0];
  }

  function tierBadge(tier, lang) {
    const crown = tier === 'chase' ? '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="m1 4 4 3 3-5 3 5 4-3-2 8H3zm2 9h10v1H3z"/></svg>' : '';
    return `<span class="tier-chip">${crown}${tierLabel(tier, lang)}</span>`;
  }

  return { bannerDecoration, tierBadge, tierLabel, parseGrade, renderMaskedPSA, renderPrizeArt, renderCardBack, render3DPrizeStage, bindPrize3D, render3DFoilPack, bind3DTilt };
})();

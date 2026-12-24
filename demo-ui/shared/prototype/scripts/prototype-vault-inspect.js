// Vault card inspection: one card, one clear path, no transaction controls.
window.PV_VAULT_INSPECT = (function () {
  'use strict';

  const COPY = {
    en: { condition: 'Condition', printing: 'Printing', series: 'Series', year: 'Year', pull: 'Pull record', verify: 'Verify pull', hint: 'Move to inspect', owned: 'In Vault', raw: 'Raw · NM', unknown: 'Not available' },
    th: { condition:'สภาพ', printing:'ระดับความหายาก', series:'ชุด', year:'ปี', pull:'ประวัติการเปิด', verify:'ตรวจสอบการเปิด', hint:'เลื่อนเพื่อดู', owned:'ในคลัง', raw:'การ์ดดิบ · ใกล้เคียงของใหม่', unknown:'ไม่มีข้อมูล' },
    ms: { condition: 'Keadaan', printing: 'Cetakan', series: 'Siri', year: 'Tahun', pull: 'Rekod tarikan', verify: 'Sahkan tarikan', hint: 'Gerak untuk lihat', owned: 'Dalam Koleksi', raw: 'Mentah · NM', unknown: 'Tidak tersedia' },
    'zh-Hans': { condition: '品相', printing: '印刷稀有度', series: '系列', year: '年份', pull: '开包记录', verify: '去验真', hint: '移动查看', owned: '已在藏品库', raw: '裸卡 · 流通品相', unknown: '暂无资料' },
    'zh-Hant': { condition: '品相', printing: '印刷稀有度', series: '系列', year: '年份', pull: '拆卡紀錄', verify: '去驗證', hint: '移動查看', owned: '已在收藏庫', raw: '裸卡 · 流通品相', unknown: '暫無資料' }
  };

  function esc(value) {
    if (window.PV_DATA && typeof window.PV_DATA.esc === 'function') return window.PV_DATA.esc(value);
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function text(lang) { return COPY[lang] || COPY.en; }

  function cardName(item) {
    return String((item && item.title) || '').replace(/^\s*(?:PSA|BGS|CGC|SGC|TAG|ARS)\s+(?:10\+?|[1-9](?:\.5)?)\s+/i, '').replace(/\s*\(Raw\s+NM\)\s*$/i, '').trim();
  }

  function lookupMeta(item) {
    const helper = window.PV_SKU_META;
    if (!helper || typeof helper.lookupMaster !== 'function') return {};
    try { return helper.lookupMaster(item) || {}; } catch (err) { return {}; }
  }

  function gradeText(item) {
    const slab = window.PV_SLAB;
    const parsed = slab && typeof slab.parseGrade === 'function' ? slab.parseGrade(item) : null;
    if (parsed && parsed.entity && parsed.score) {
      const label = {black:'Black', gold:'Gold', perfect:'Perfect', pristine:'Pristine', sgc10:'Pristine'}[parsed.variant];
      return parsed.entity + ' ' + parsed.score + (label ? ' · ' + label : '');
    }
    if (item && item.condition) return String(item.condition);
    if (item && /\(Raw\s+NM\)/i.test(String(item.title || ''))) return 'RAW_NM';
    return '';
  }

  function isOwned(item) {
    return !!(item && (item.tab === 'cards' || item.isHeld === true || item.owner || item.historyId));
  }

  function money(item, state) {
    if (!isOwned(item) && ['expired','invalid'].includes(window.PV_PRICE_REVIEW?.reviews.get(item?.id))) return '—';
    if (!item || item.valRM == null || !isFinite(Number(item.valRM))) return '';
    const D = window.PV_DATA;
    if (D && typeof D.fmtMoney === 'function') return D.fmtMoney(item.valRM,item.snapshotSite||state?.site);
    return '—';
  }

  function findPull(item) {
    const D = window.PV_DATA || {};
    const id = item && item.historyId;
    if (!id || !Array.isArray(D.PACK_HISTORY)) return null;
    return D.PACK_HISTORY.find(function (entry) { return entry && entry.id === id; }) || null;
  }

  function deadline(item, state) {
    if (!isOwned(item) || !window.PV_VAULT_UI || typeof window.PV_VAULT_UI.deadlineText !== 'function') return '';
    try { return String(window.PV_VAULT_UI.deadlineText(item, state) || '').trim(); } catch (err) { return ''; }
  }

  let learned = false;
  function goVerify(state, pullId) {
    if (!pullId) return;
    if (typeof window.PV_MODALS.close === 'function') window.PV_MODALS.close();
    state.view = 'account'; state.acctTab = 'fairness'; state.fairTab = 'check'; state.checkRollId = pullId;
    state._pfLastQuery = ''; state.fairPullIdx = 0;
    if (typeof state._appRefresh === 'function') state._appRefresh();
  }

  // Public previews cannot inherit custody or payment metadata, even from a Vault row.
  function publicCard(item) {
    const keys = ['snapshotSite','archiveProjection','id','skuId','sku','title','cardIp','packId','cat','ip','year','setCode','set_code',
      'cardRarity','condition','gradeEntity','gradeScore','grade','grade_entity','grade_score',
      'tier','rawArt','img','valRM','slots'];
    const card = Object.fromEntries(keys.filter(k => item[k] != null).map(k => [k,item[k]]));
    if (window.PV_HOLDER_VARIANT.isRaw(item) && !card.condition) card.condition = 'RAW_NM';
    for(const key of ['img','rawArt'])if(card[key]&&!window.PV_CARD_BACK.safeAsset(card[key]))delete card[key];
    return Object.assign(card, window.PV_HOLDER_PHOTO.fields(item),window.PV_CARD_BACK.snapshot(item));
  }

  function publicButton(item,state,cls,art) {
    const label = window.PV_VAULT_UI.pick(state,'Inspect in 3D','Lihat dalam 3D','3D 检视','3D 檢視');
    return `<button type="button" class="${cls} public-card" aria-haspopup="dialog"
      aria-label="${esc(label+' · '+item.title)}" data-card-preview="${esc(JSON.stringify(publicCard(item)))}">
      ${art}<span class="preview-cue" aria-hidden="true">3D</span></button>`;
  }
  function inspect(button,state,options={}) {
    const item = JSON.parse(button.dataset.cardPreview);
    const pack = options.pack || window.PV_DATA.PACKS.find(p=>p.id===item.packId);
    return open(item,state,{...options,pack,public:true});
  }

  function open(item, state, opts={}) {
    const M = window.PV_MODALS;
    const SL = window.PV_SLAB;
    if (!M || typeof M.open !== 'function' || !item || !SL || typeof SL.render3DPrizeStage !== 'function') return false;
    const lang = state && state.lang || 'en';
    const copy = text(lang);
    if (opts.public) item = publicCard(item);
    if (!opts.public && window.PV_FAIRNESS_CORE && typeof window.PV_FAIRNESS_CORE.initSeededHistoryOnce === 'function') window.PV_FAIRNESS_CORE.initSeededHistoryOnce();
    const meta = lookupMeta(item);
    const name = cardName(item) || String(item.title || copy.unknown);
    const grade = gradeText(item);
    const condition = grade === 'RAW_NM' ? ({'zh-Hans':'裸卡 · 流通品相','zh-Hant':'裸卡 · 流通品相',th:'การ์ดไม่เกรด · สภาพผ่านการใช้งาน',en:'Raw · Circulated'}[state.lang]||copy.raw) : grade;
    const setCode = item.setCode || item.set_code || meta.setCode || '';
    const year = item.year || meta.year || '';
    const rarity = item.cardRarity || meta.cardRarity || '';
    const pull = opts.result || opts.public ? null : findPull(item);
    const pullId = pull && pull.id;
    const due = opts.result || opts.public ? null : deadline(item, state);
    const fmv = window.PV_VAULT_FAQ.entries(state).find(row=>row.key==='fmv');
    const generic=window.PV_PRICE_REVIEW.standard(item)||(item.reviewSpec&&{note:item.illustration||LP_CAPACITY.label(state.lang,item.reviewSpec.unit)});
    const tags = generic ? ((generic.note?'<div class="vi-tag"><dd>'+esc(generic.note)+'</dd></div>':'')+
      (generic.detail?'<div data-sku-detail style="flex-basis:100%;overflow-wrap:anywhere;white-space:pre-line"><dd style="margin:0">'+esc(generic.detail)+'</dd></div>':'')) : [
      ['year', year], ['series', setCode], ['printing', rarity], ['condition', condition]
    ].filter(([, value]) => value).map(([key, value]) => {
      const graded = key === 'condition' && !!SL.parseGrade?.(item);
      return `<div class="vi-tag${graded ? ' vi-graded' : ''}" data-field="${key}"><dt class="sr-only">${esc(copy[key])}</dt><dd>${esc(String(value))}</dd></div>`;
    }).join('');
    const muted = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const flip = state.lang==='th' ? ['ดูด้านหลัง','ดูด้านหน้า'] : [window.PV_VAULT_UI.pick(state,'View back','Lihat belakang','查看背面','查看背面'),
      window.PV_VAULT_UI.pick(state,'View front','Lihat depan','查看正面','查看正面')];
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const tip = touch ? window.PV_VAULT_UI.pick(state,'Drag to tilt','Seret untuk condong','拖动倾斜卡片','拖動傾斜卡片')
      : window.PV_VAULT_UI.pick(state,'Tilt with your pointer or arrow keys','Gerakkan penuding atau tekan kekunci anak panah','移动鼠标或按方向键倾斜卡片','移動滑鼠或按方向鍵傾斜卡片');
    const label=opts.history?window.PV_VAULT_UI.pick(state,'FMV at order','FMV semasa pesanan','下单时 FMV','下單時 FMV'):'FMV';
    const body = `<section class="vi-inspect" data-no-i18n="1" data-vi-root>
      ${tags ? `<dl class="vi-sub">${tags}</dl>` : ''}
      <div class="vi-view">${SL.render3DPrizeStage(item, { flip, pack:opts.pack, hint: !muted && !learned ? tip : '' })}</div>
      ${opts.history && !Number.isFinite(item.valRM)?'':`<div class="vi-info">
        ${fmv?`<details class="vi-fmv">
          <summary class="vi-value-row">
            <span>${esc(label)}<svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="8"/><path d="M10 9v5m0-8v1" stroke-linecap="round"/></svg><span class="sr-only"> · ${esc(fmv.q)}</span></span>
            <strong class="num">${esc(money(item,state)||copy.unknown)}</strong>
          </summary>
          <p>${esc(fmv.a)}</p>
        </details>`:`<div class="vi-value-row"><span>${esc(label)}</span><strong class="num">${esc(money(item,state)||copy.unknown)}</strong></div>`}
        ${due ? '<p class="vi-deadline">'+esc(due)+'</p>' : ''}
        ${pullId ? '<button type="button" class="vi-verify" data-vi-verify>'+esc(copy.verify)+' ↗</button>' : ''}
      </div>`}
    </section>`;
    const anchor = window.PV_CARD_OPTICS?.origin();
    M.open(name, body, false, () => { window.PV_HOLDER.release();window.PV_CARD_OPTICS?.returnTo(anchor);opts.onClose?.(); });
    const root = document.querySelector('#pv-modal-body .vi-inspect');
    if (!root) return true;
    window.PV_CARD_OPTICS?.enter(root,anchor);
    SL.bindPrize3D(root, {flip, hint:tip, onUse:()=>{ learned=true; }});
    const verify = root.querySelector('[data-vi-verify]');
    if (verify) verify.addEventListener('click', function () { goVerify(state, pullId); });
    return true;
  }

  return { open, gradeText, publicCard, publicButton, inspect };
})();

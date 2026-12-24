// V10.9.5 · Product foil → collector reverse → tier world → hero flip → D-038 decision.
window.PV_CEREMONY = (function () {
  'use strict';
  const D = window.PV_DATA, SL = window.PV_SLAB, RANK = { base: 1, rare: 2, epic: 3, chase: 4 };
  const GUARD_MS = 450;
  const AU = () => window.PV_AUDIO_FX, LG = () => window.PV_LEDGER;
  const SKIP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 5 8 7-8 7V5Z"/><path d="M19 5v14"/></svg>';
  const SHARE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>';
  const L10N = {
    th:{title:'เปิดซอง',packOf:'ซอง {i} / {n}',packShort:'{i}/{n}',demo:'ทดลอง',year:'ปี',grade:'เกรด',rarity:'ความหายาก',prizeTier:'ระดับรางวัล',value:'FMV',t_base:'ทั่วไป',t_rare:'หายาก',t_epic:'หายากมาก',t_chase:'รางวัลใหญ่',buyback:'ขายคืน',store:'เก็บไว้ก่อน',ribSold:'ขายแล้ว',ribVault:'อยู่ในคลัง',share:'แชร์',copied:'คัดลอกแล้ว',copyFail:'คัดลอกไม่ได้',shareTitle:'ผลการเปิดซอง',shareFrom:'เปิดจาก {p} บน Luckplay',shareFromNoPack:'แชร์จาก Luckplay',shareOpen:'เปิดซองนี้',shareCopy:'คัดลอกลิงก์',shareMissing:'ลิงก์นี้ไม่ถูกต้องหรือหมดอายุแล้ว',shareBrowse:'เลือกซอง',next:'ซองถัดไป →',retry:'ลองเปิดอีกครั้ง',real:'เปิด {p}',realBtn:'เปิดจริง',backPack:'กลับไปเลือกซอง',skipAll:'ข้ามทั้งหมด',skip:'ดูผลเลย',skipAnim:'ดูผลเลย',skipOne:'ดูผลเลย',exit:'ออก',sound:'เสียง',cards:'ซองที่เลือก',stored:'เก็บในคลังแล้ว',err:'ไม่พร้อมใช้งาน',allPulls:'ผลการเปิดซอง',allStoredTitle:'เก็บในคลังแล้ว {n} รายการ',demoPulls:'ผลทดลองเปิด · ไม่เก็บเข้าคลัง',playAgain:'เปิดอีกครั้ง',done:'เสร็จสิ้น',allStoredToast:'เก็บในคลังของฉันแล้ว'},
    en: { title: 'Unboxing', packOf: 'Pack {i} / {n}', packShort: '{i}/{n}', demo: 'DEMO', year: 'YEAR', grade: 'GRADE', rarity: 'RARITY', prizeTier: 'PRIZE TIER', value: 'FMV', t_base: 'Base', t_rare: 'Rare', t_epic: 'Epic', t_chase: 'Chase', buyback: 'Sell Back', store: 'Decide Later', ribSold: 'SOLD', ribVault: 'IN VAULT', share: 'Share', copied: 'Copied', copyFail: 'Failed', shareTitle: 'Shared Pull', shareFrom: 'Pulled from {p} on Luckplay', shareFromNoPack: 'Shared from Luckplay', shareOpen: 'Open This Pack', shareCopy: 'Copy Link', shareMissing: 'This shared pull link is invalid or no longer available.', shareBrowse: 'Browse Packs', next: 'Next Pack →', retry: 'Try Again (Demo)', real: 'Open {p}', realBtn: 'Open Real', backPack: 'Back to Packs', skipAll: 'Skip All', skip: 'Reveal Now', skipAnim: 'Reveal Now', skipOne: 'Reveal Now', exit: 'Exit', sound: 'Sound', cards: 'Pack stack', stored: 'Stored in Vault', err: 'Unavailable', allPulls: 'Pull Results', allStoredTitle: 'Stored in Vault · {n} Cards', demoPulls: 'Demo Preview · Not Stored', playAgain: 'Play Again', done: 'Done', allStoredToast: 'Cards stored in My Vault' },
    ms: { title: 'Buka Pek', packOf: 'Pek {i} / {n}', packShort: '{i}/{n}', demo: 'DEMO', year: 'TAHUN', grade: 'GRED', rarity: 'TAHAP', prizeTier: 'TAHAP HADIAH', value: 'FMV', t_base: 'Asas', t_rare: 'Jarang', t_epic: 'Epik', t_chase: 'Utama', buyback: 'Jual Balik', store: 'Putuskan Nanti', ribSold: 'DIJUAL', ribVault: 'DISIMPAN', share: 'Kongsi', copied: 'Disalin', copyFail: 'Gagal', shareTitle: 'Kad Dikongsi', shareFrom: 'Ditarik dari {p} di Luckplay', shareFromNoPack: 'Dikongsi dari Luckplay', shareOpen: 'Buka Pek Ini', shareCopy: 'Salin Pautan', shareMissing: 'Pautan kongsi ini tidak sah atau tidak lagi tersedia.', shareBrowse: 'Lihat Pek', next: 'Pek Seterusnya →', retry: 'Cuba Lagi (Demo)', real: 'Buka {p}', realBtn: 'Buka Sebenar', backPack: 'Kembali ke Pek', skipAll: 'Langkau Semua', skip: 'Langkau', skipAnim: 'Langkau', skipOne: 'Langkau Pek', exit: 'Keluar', sound: 'Bunyi', cards: 'Tindanan pek', stored: 'Disimpan di Koleksi', err: 'Tidak tersedia', allPulls: 'Keputusan Tarikan', allStoredTitle: 'Disimpan di Koleksi · {n} Kad', demoPulls: 'Pratonton Demo · Tidak Disimpan', playAgain: 'Buka Lagi', done: 'Selesai', allStoredToast: 'Kad disimpan di Koleksi' },
    'zh-Hans': { title: '开包影院', packOf: '第 {i} / {n} 包', packShort: '{i}/{n}', demo: '试抽', year: '年份', grade: '评级', rarity: '稀有度', prizeTier: '奖池等级', value: 'FMV', t_base: '基础', t_rare: '稀有', t_epic: '史诗', t_chase: '传说', buyback: '卖回', store: '稍后决定', ribSold: '已售出', ribVault: '已存藏品库', share: '分享', copied: '已复制', copyFail: '复制失败', shareTitle: '好友抽卡分享', shareFrom: '来自 Luckplay · {p}', shareFromNoPack: '来自 Luckplay 抽卡分享', shareOpen: '我也来抽这包', shareCopy: '复制分享链接', shareMissing: '该分享链接无效或对应卡牌已下架。', shareBrowse: '浏览全部卡包', next: '下一包 →', retry: '再试抽一次', real: '正式开包 · {p}', realBtn: '正式开包', backPack: '返回典藏卡包', skipAll: '全部跳过', skip: '跳过', skipAnim: '跳过动画', skipOne: '跳过本包', exit: '退出', sound: '声音', cards: '待开卡包', stored: '已存藏品库', err: '暂不可操作', allPulls: '本次开包结果', allStoredTitle: '已存入藏品库 · {n} 张', demoPulls: '试抽示例 · 不计入藏品库', playAgain: '再来一单', done: '完成', allStoredToast: '奖品已全部存入藏品库' },
    'zh-Hant': { title: '開包影院', packOf: '第 {i} / {n} 包', packShort: '{i}/{n}', demo: '試抽', year: '年份', grade: '鑑定', rarity: '稀有度', prizeTier: '獎池等級', value: 'FMV', t_base: '基礎', t_rare: '稀有', t_epic: '史詩', t_chase: '傳說', buyback: '賣回', store: '稍後決定', ribSold: '已售出', ribVault: '已存收藏庫', share: '分享', copied: '已複製', copyFail: '複製失敗', shareTitle: '好友抽卡分享', shareFrom: '來自 Luckplay · {p}', shareFromNoPack: '來自 Luckplay 抽卡分享', shareOpen: '我也來抽這包', shareCopy: '複製分享連結', shareMissing: '該分享連結無效或對應卡牌已下架。', shareBrowse: '瀏覽全部卡包', next: '下一包 →', retry: '再試抽一次', real: '正式開包 · {p}', realBtn: '正式開包', backPack: '返回典藏卡包', skipAll: '全部跳過', skip: '跳過', skipAnim: '跳過動畫', skipOne: '跳過本包', exit: '退出', sound: '聲音', cards: '待開卡包', stored: '已存收藏庫', err: '暫不可操作', allPulls: '本次開包結果', allStoredTitle: '已存入收藏庫 · {n} 張', demoPulls: '試抽範例 · 不計入收藏庫', playAgain: '再來一單', done: '完成', allStoredToast: '獎品已全數存入收藏庫' }
  };
  let S = null;
  const esc = function (s) { return D && D.esc ? D.esc(s) : String(s == null ? '' : s); }, r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  const t = function (k, vars) { const loc = S && L10N[S.lang] ? S.lang : 'en'; const s = L10N[loc][k] || L10N.en[k] || k; return s.replace(/\{(\w+)\}/g, function (_, x) { return vars && vars[x] != null ? vars[x] : ''; }); };
  const q = function (sel) { return S && S.el ? S.el.querySelector(sel) : null; }, cur = function () { return S.pulls[S.idx]; }, site = function () { return (S && S.state.site) || 'my'; };
  const money = function (v) { return window.PV_PRICE_REVIEW?.standard(cur())?D.fmt(v,site()).replace(/^RM /,'฿'):D.fmt(v,site()); }, tierOf = function (c) { return c && RANK[c.tier] ? c.tier : 'base'; };
  const buybackError = function () { return ({ en: 'The Sell Back quote changed. Review this card again.', ms: 'Sebut harga Jual Balik berubah. Semak kad ini semula.', 'zh-Hans': '卖回报价已变化，请重新核对这张卡。', 'zh-Hant': '賣回報價已變更，請重新核對這張卡。' })[S.lang] || 'Review the Sell Back quote before selling.'; };
  const isRawCard = function (c) { return !SL.parseGrade(c) && (/^RAW[_ -]NM$/i.test(c?.condition) || /\(Raw NM\)/i.test(c?.title)); };
  const rawLabel=lang=>({en:'Raw · Circulated',th:'การ์ดไม่เกรด · สภาพผ่านการใช้งาน','zh-Hans':'裸卡 · 流通品相','zh-Hant':'裸卡 · 流通品相'}[lang]||'Raw · Circulated');
  const cardTitle=(c,stripCond)=>String(c?.title||'').replace(/\s*\(Raw NM\)/gi,stripCond?'':' ('+rawLabel(S?.lang)+')').trim();
  const condLabel=()=>rawLabel(S?.lang);
  const bestTier = function () { return S.pulls.reduce(function (b, c) { return RANK[tierOf(c)] > RANK[b] ? tierOf(c) : b; }, 'base'); };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  // Keep this session quiet even if the OS preference toggles back mid-draw.
  const reduced = () => motion.matches || !!S?.quiet;
  function quietNow() {
    if (!S || !motion.matches || S.quiet) return;
    S.quiet = S.reduce = true;
    S.el.classList.add('reduced');
    AU()?.fadeOut();
    S.renderer.destroy();
    S.renderer = {destroy(){}, renderFrame(){}};
    if (S.sheet || S.busy || S.dec[S.idx]) return;
    stop();
    frame(performance.now());
  }
  function gradeText(c) {
    const g = SL && SL.parseGrade ? SL.parseGrade(c) : null; if (!g) return { short: condLabel().split(' · ')[0], long: condLabel() };
    const short = g.entity + ' ' + g.score;
    return { short, long: g.sub ? short + ' · ' + g.sub : short };
  }
  function btn(act, cls, label, sub, dis, extra) { return `<button type="button" class="bt-btn ${cls || ''}" data-act="${act}" ${extra || ''} ${dis ? 'disabled' : ''}><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`; }
  function playAgainSub() {
    const promo = window.PV_PACK_PROMO.getActivePackPromo(S.pack);
    S.repeatQuote = {expectedUnitPriceRM: promo?.effectivePriceRM ?? S.pack.priceRM, expectedLimited: !!promo?.isLimited,
      expectedPromoRev: promo?.promoRev ?? 0, expectedPromoType: promo?.promoType ?? ''};
    const n = S.pulls.length || 1, tot = D.fmtPackPrice(S.repeatQuote.expectedUnitPriceRM * n, site());
    return (S.lang === 'zh-Hans' || S.lang === 'zh-Hant') ? `${n} 包 · ${tot}` : `${n}x · ${tot}`;
  }
  const {buildShareUrl,copyText,triggerShare} = window.PV_THEATER_UX.shareActions({D,cardTitle,site,t,esc,SHARE_SVG,CHECK_SVG});
  function ensureInVault(c) {
    if (!c || S.isDemo || !D.VAULT_ITEMS || D.VAULT_ITEMS.some(function (v) { return v.id === c.id; })) return;
    D.VAULT_ITEMS.unshift(Object.assign({ owner: window.PV_PROMO_WALLETS.owner(), tab: 'cards', status: 'IN_VAULT', wh:'TH_MAIN',whLabel:'Main warehouse', shipEligible: !c.isFreeLocked, cashoutEligible: !c.isFreeLocked, selected: false }, c));
  }
  function demoPulls(pack, n) {
    const pool = D.getPoolForPack ? D.getPoolForPack(pack.id) : D.POOL_ITEMS, out = [];
    for (let i = 0; i < n && pool.length; i++) { const it = pool[0]._tStart ? D.pickByTicket(pool, D.rollTicket((Math.random() * 1e9) | 0, 'demo', i)) : pool[(Math.random() * pool.length) | 0]; out.push(Object.assign({}, it, { id: 'demo-' + Date.now() + '-' + i, _demo: true })); }
    return out;
  }

  function shellHtml() {
    const a = AU(), on = a ? a.isEnabled() : true, H = 'aria-hidden="true"';
    return `<div class="bt" tabindex="-1" data-step="0" data-bg="void" aria-label="${esc(t('title'))}">
      <div class="bt-stage"><div class="bt-stack" aria-label="${esc(t('cards'))}"></div>
        <div class="bt-rig"><div class="bt-flip bt-card-3d"><div class="bt-face"><div class="bt-art"></div><div class="bt-holo" ${H}></div><div class="bt-outcome-ribbon" aria-live="polite" ${H}></div></div><div class="bt-reverse"></div>
          <i class="bt-edge left"></i><i class="bt-edge right"></i><i class="bt-edge top"></i><i class="bt-edge bottom"></i></div></div></div>
      <div class="bt-beat" aria-live="polite"><span class="bt-beat-lbl"></span><strong class="bt-beat-val"></strong></div>
      <div class="bt-top-crumb bt-card-meta"></div><div class="bt-value"><strong class="bt-card-title"></strong><strong class="bt-value-num"></strong><span class="bt-value-lbl">${esc(t('value'))}</span></div>
      <div class="bt-hud"><div class="bt-hud-l"><button type="button" class="bt-pill bt-ibtn bt-x" data-act="exit" aria-label="${esc(t('exit'))}">${D.ICONS.close}</button>
          <button type="button" class="bt-pill bt-ibtn" data-act="sound" data-sound-toggle="1" aria-pressed="${on}" aria-label="${esc(t('sound'))}">${a ? (on ? a.SOUND_ON_SVG : a.SOUND_MUTE_SVG) : ''}</button>
          <span class="bt-pill bt-count"></span></div>
        <div class="bt-hud-r">${S.pulls.length > 1 ? `<button type="button" class="bt-pill bt-hud-skipall" data-act="skipAll">${esc(t('skipAll'))}</button>` : ''}<button type="button" class="bt-pill bt-ibtn bt-share" data-act="share" aria-label="${esc(t('share'))}">${SHARE_SVG}</button></div></div>
      <div class="bt-dock"></div>
      <div class="bt-corner ${S.pulls.length > 1 ? 'is-multi' : 'is-single'}">${S.pulls.length > 1 ? `<button type="button" class="bt-cbtn is-sub" data-act="skipAll">${esc(t('skipAll'))}</button>` : ''}<button type="button" class="bt-cbtn is-pri" data-act="skip"><span>${esc(S.pulls.length > 1 ? t('skipOne') : t('skipAnim'))}</span>${SKIP_SVG}</button></div>
      <div class="bt-over" hidden></div></div>`;
  }
  function setHud() {
    const n = S.pulls.length, left = n - S.idx, st = q('.bt-stack'), cnt = q('.bt-count'), narrow = window.innerWidth <= 480;
    cnt.textContent = S.isDemo ? t('demo') + (n > 1 ? ' · ' + (S.idx + 1) + '/' + n : '') : t(narrow ? 'packShort' : 'packOf', { i: S.idx + 1, n: n });
    cnt.classList.toggle('is-quiet', !S.isDemo && n <= 1);
    st.classList.toggle('has-more', n > 1);
    st.innerHTML = `<span class="bt-stack-pile">${'<i></i>'.repeat(Math.min(5, left))}</span><b>×${left}</b>`;
  }

  const film = window.PV_UNBOX_TIMELINE;
  function stop() { cancelAnimationFrame(S.raf); S.raf = 0; }
  function wake() { if (!S.raf) S.raf = requestAnimationFrame(frame); }
  function runCard(i, from) {
    stop(); if (i) AU().fadeOut();
    S.idx=i; S.busy=false; S.advanceAt=0; S.guardUntil=0; S.step=0; S.beat=-1; S.front=null;
    const c=cur(), tier=tierOf(c), grade=gradeText(c);
    if (!window.PV_PRICE_REVIEW.standard(c) && window.PV_SKU_META && (!c.year || !c.cardRarity)) window.PV_SKU_META.enrichItem(c);
    const yrStr = Number(c.year) > 1990 ? String(c.year) : '', tierLbl = t('t_' + tier), cr = String(c.cardRarity || '').trim();
    const tierBeatVal = (cr && cr.length <= 12 && cr.toLowerCase() !== tierLbl.toLowerCase()) ? (tierLbl + ' · ' + cr) : tierLbl;
    S.tier=RANK[tier]-1; S.length=film.timing(tier).length; S.reduce=reduced();
    S.duration=S.reduce ? .01 : S.turbo ? 2.2 : S.length;
    S.fields=[yrStr ? [t('year'), yrStr] : ['', ''], [t('grade'), grade.long], [t('prizeTier'), tierBeatVal]];
    S.el.dataset.tier=tier; setHud();
    const rib = q('.bt-outcome-ribbon'), face = q('.bt-face'), sh = q('.bt-share');
    if (rib) { rib.className = 'bt-outcome-ribbon'; rib.innerHTML = ''; rib.setAttribute('aria-hidden', 'true'); }
    if (face) face.classList.remove('is-stamped');
    if (sh) { sh.classList.remove('is-copied'); sh.innerHTML = SHARE_SVG; }
    q('.bt-dock').replaceChildren(); q('.bt-art').innerHTML=SL.renderPrizeArt(c,'sz-hero');
    const area=q('.bt-art'), holder=q('.bt-reverse');
    const grant=window.PV_CARD_BACK.approvedBack(c,SL.parseGrade(c));
    const canPreview=grant&&!area.querySelector('[data-placeholder],.lp-art-pending');
    const backArt=canPreview&&SL.renderCardBack(c,'sz-hero',S.o.pack);
    holder.dataset.grant=grant?PV_CARD_BACK.keyFor(grant):'';
    holder.onwithdraw=()=>{holder.hidden=true;holder.replaceChildren()};
    if(!holder.dataset.listening){
      holder.dataset.listening='true';
      holder.addEventListener('reverse-withdrawn',()=>holder.onwithdraw());
      area.addEventListener('error',()=>holder.onwithdraw(),true);
    }
    q('.bt-reverse').innerHTML=backArt||'';q('.bt-reverse').hidden=!backArt;
    q('.bt-reverse')?.querySelector('img.slab-back-svg')?.addEventListener('error',e=>{e.target.closest('.bt-reverse').hidden=true;e.target.remove();},{once:true}); q('.bt-card-title').textContent=cardTitle(c);
    const standard=window.PV_PRICE_REVIEW.standard(c);
    const metaSegs = standard ? [standard.note] : [yrStr, grade.short, cr].filter(Boolean);
    q('.bt-card-meta').innerHTML=`${SL.tierBadge(tier, S.lang)}${metaSegs.map(function (seg) { return `<span>${esc(seg)}</span>`; }).join(' · ')}`;
    S.el.classList.remove('rolling','is-locked'); S.el.classList.toggle('reduced',S.reduce);
    const held=S.hold, chase=S.tier===3;
    const cue=[0,held ? .88 : 0,held?3.12:2.5,held?([5.44,6.97,chase?8.69:8.29][(held.beat||3)-1]):4.5,
      held?(chase?11.4:10.7):(chase?10.25:9.65),S.length][from];
    const time=i===0 && S.o.unboxTime!=null?Number(S.o.unboxTime):NaN;
    S.frozen=!!held || Number.isFinite(time); S.hold=null;
    S.elapsed=Number.isFinite(time)?Math.max(0,Math.min(time,S.duration)):cue*S.duration/S.length;
    S.frameCount=0; S.fps=0; S.lastTick=-1; S.previous=-1; S.origin=performance.now()-S.elapsed*1000;
    S.fpsSince=performance.now(); S.fpsCount=0; frame(performance.now());
  }
  function seek(seconds){
    if(!S || S.sheet || S.busy || !Number.isFinite(Number(seconds)))return false;
    stop(); AU().fadeOut(); S.frozen=true;
    S.elapsed=Math.max(0,Number(seconds)); frame(performance.now()); return true;
  }
  function cues(s,p,now){
    const prev=S.previous, a=AU(), tr=tierOf(cur());
    const crossed=v=>prev<v && s.t>=v && s.t-v<.55;
    if(crossed(0))a.playFoilCharge(2.45*S.duration/S.length);
    if(crossed(2.5))a.playShatter();
    if(crossed(4.5))a.playRise();
    if(crossed(4.85))a.playBeat(1);
    if(crossed(6.35) || (S.tier===3 && crossed(7.85)))a.playBeat(2);
    if(crossed(s.beat3)){a.playBeat(3);a.playTierChord(tr);a.playTierAmbient(tr,S.duration/S.length);}
    if(crossed(s.flipAt)){a.playFlip();a.playTierReveal(tr);}
    if(p>0 && p<1 && now-S.lastTick>=46){a.playValueTick(p,false,tr);S.lastTick=now;}
    if(crossed(S.length))a.playValueTick(1,true,tr);
  }
  function decision(now){
    S.revealed[S.idx]=true; S.guardUntil=now+GUARD_MS;
    if(S.isDemo){S.advanceAt=now+GUARD_MS;return;}
    ensureInVault(cur()); const L=LG(),quote=L&&L.quoteCommunityBuyback?L.quoteCommunityBuyback(cur(),S.state):null; S.buybackQuotes[S.idx]=quote;
    const amount=quote&&quote.ok?quote.creditRM:r2(cur().valRM*.93),dock=q('.bt-dock'); dock.innerHTML=btn('store','is-glass',t('store'))+btn('buyback','is-cobalt',t('buyback'),'+'+money(amount)); dock.classList.add('is-guard-locked');
  }
  function frame(now){
    S.raf=0;
    if(S.advanceAt && now>=S.advanceAt){S.advanceAt=0;advance();return;}
    if(!S.frozen && S.renderer.loading && S.elapsed===0){S.origin=now;wake();return;}
    if(!S.frozen)S.elapsed=Math.max(0,(now-S.origin)/1000);
    const elapsed=S.elapsed, done=S.reduce || elapsed>=S.duration-.000001;
    const seconds=S.reduce?S.length:elapsed*S.length/S.duration;
    const s=film.sample(seconds,S.tier,S.reduce);
    if(S.reduce){Object.assign(s,{slabAlpha:1,flip:1,beat:0,beatAlpha:0,
      spotAmt:.85,tierMix:1,holo:0,boltAmt:0,waveT:-1,confettiT:-1});}
    if(S.beat!==s.beat){
      S.beat=s.beat;const field=S.fields[s.beat-1]||['',''];
      q('.bt-beat-lbl').textContent=field[0];q('.bt-beat-val').textContent=field[1];q('.bt-beat').dataset.n=s.beat;
    }
    const h=S.el.clientHeight, rig=q('.bt-rig'), cardH=rig.offsetHeight;
    s.captionHalf=s.beat ? q('.bt-beat').offsetWidth/(2*h) : 0;
    const pedestal=Math.min(.72,1-(cardH/2+92)/h);
    const center=pedestal+(.45-pedestal)*s.flip;
    const edgeOn=Math.sin(Math.PI*s.flip), lift=1+.07*edgeOn;
    s.cardHalf=[rig.offsetWidth*lift/(2*h),cardH*lift/(2*h)];
    s.floorY=center+s.cardHalf[1]+.024; s.valueAlpha=film.progress(s.rollAt-.22,s.rollAt,seconds);
    if(S.turbo){s.bloomAmt*=.55;s.ignition*=.52;s.release*=.55;}
    if (!S.reduce) S.renderer.renderFrame(s);
    rig.style.top=(100*center)+'%';rig.style.opacity=s.slabAlpha;
    const card=q('.bt-card-3d'), reverse=q('.bt-reverse');
    const images=[q('.bt-art').querySelector('.slab-card-art,.lp-scan,.cutout-raw-img'),reverse.querySelector('img.slab-back-svg')];
    const canTurn=!reverse.hidden&&images.every(img=>img?.complete&&img.naturalWidth>0)&&!!PV_CARD_BACK.approvedBack(cur(),SL.parseGrade(cur()));
    const angle=canTurn?180*(1-s.flip):0;
    card.style.visibility=!canTurn&&s.flip<.5?'hidden':'';
    card.style.transform=`scale3d(${lift},${lift},${lift}) rotateY(${angle}deg)`;
    card.style.setProperty('--edge-flash',Math.max(0,1-Math.abs(angle-90)/15));
    q('.bt-holo').style.opacity=s.holo;q('.bt-holo').style.backgroundPosition=(210-340*film.progress(s.rollAt-.2,s.rollAt+.66,seconds))+'% 0';
    const front=s.flip>=.5;
    const face=q('.bt-face'), exposure=front?s.release:0;
    if(exposure || S.exposed){
      face.style.setProperty('--release',String(.81*exposure));
      face.style.setProperty('--focus',exposure>.02?'blur('+(exposure*3.8).toFixed(2)+'px)':'none');
      S.exposed=exposure>0;
    }
    if(S.front!==front){S.front=front;S.el.classList.toggle('front-up',front);
      q('.bt-face').ariaHidden=String(!front);q('.bt-reverse').ariaHidden=String(front);}
    const beatField = S.fields[s.beat - 1] || ['', ''];
    q('.bt-beat').style.opacity = (beatField[0] || beatField[1]) ? s.beatAlpha : 0;
    const p=S.reduce?1:film.progress(s.rollAt,S.length,seconds);
    S.el.classList.toggle('rolling',seconds>=s.rollAt);q('.bt-value-num').textContent=money(film.amount(cur().valRM,p));
    if(!S.frozen && !S.reduce)cues(s,p,now); S.previous=seconds;
    const step=done?5:s.step;
    if(step!==S.step){
      S.step=step;S.el.dataset.step=step;
      q('.bt-share').disabled = !done;
      q('.bt-value').ariaHidden = String(!done);
      q('.bt-card-meta').ariaHidden = String(!done);S.el.classList.toggle('is-locked',done);
      if(done)decision(now);else {q('.bt-dock').replaceChildren();S.guardUntil=0;}
    }
    if(S.guardUntil && now>=S.guardUntil){q('.bt-dock').classList.remove('is-guard-locked');S.guardUntil=0;}
    S.frameCount++;S.fpsCount++;
    if(now-S.fpsSince>=500){S.fps=1000*S.fpsCount/(now-S.fpsSince);S.fpsSince=now;S.fpsCount=0;}
    if(S.guardUntil || S.advanceAt || (!S.frozen && (!done || (!S.reduce && seconds<S.length+2))))wake();
  }
  function playOutcomeRibbon(kind) {
    const rib = q('.bt-outcome-ribbon'), face = q('.bt-face'), dock = q('.bt-dock');
    const txt = kind === 'buyback' ? t('ribSold') : t('ribVault');
    if (rib) {
      rib.className = 'bt-outcome-ribbon ' + (kind === 'buyback' ? 'is-buyback' : 'is-vault');
      rib.innerHTML = `<div class="bt-outcome-track">${`<span>${esc(txt)}</span>`.repeat(6)}</div>`;
      rib.setAttribute('aria-hidden', 'false');
      void rib.offsetWidth;
      rib.classList.add('is-on');
    }
    if (face) { face.classList.remove('is-stamped'); void face.offsetWidth; face.classList.add('is-stamped'); }
    if (dock) {
      dock.querySelectorAll('button').forEach(function (bt) {
        bt.disabled = true;
        if (bt.getAttribute('data-act') === (kind === 'buyback' ? 'buyback' : 'store')) {
          bt.innerHTML = '<span class="bt-btn-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
        }
      });
    }
  }
  window.__PV_UNBOX_DEBUG={
    get backend(){return S?.renderer.backend;},get t(){return S?.elapsed;},
    get step(){return S?.step;},get fps(){return S?.fps;},get frameCount(){return S?.frameCount;},seek,
    triggerRibbon(kind){ if(S) playOutcomeRibbon(kind === 'buyback' ? 'buyback' : 'vault'); }
  };
  function decided(kind) {
    S.busy = true; S.dec[S.idx] = kind;
    playOutcomeRibbon(kind);
    if (AU()) AU().playConfirm();
    if (S.refresh) S.refresh();
    S.advanceAt = performance.now() + (S.reduce ? 420 : 1080); wake();
  }
  function doBuyback() {
    const L=LG(),c=cur(),r=L?L.executeCommunityBuyback(c,S.state,S.buybackQuotes[S.idx]):null;
    if(!r||!r.ok){const b=q('[data-act="buyback"]'),fresh=r&&r.freshQuote;if(r&&r.err==='QUOTE_STALE_REFRESH_REQUIRED'){if(fresh&&fresh.ok){S.buybackQuotes[S.idx]=fresh;if(b&&b.querySelector('small'))b.querySelector('small').textContent='+'+money(fresh.creditRM);}q('.bt-beat-lbl').textContent=buybackError();q('.bt-beat-val').textContent='';q('.bt-beat').style.opacity=1;q('.bt-beat').setAttribute('role','alert');q('.bt-dock').classList.remove('is-guard-locked');S.guardUntil=0;return;}if(b)b.innerHTML=`<span>${esc(t('err'))}</span>`;return;} decided('buyback');
  }
  function advance() {
    if (!S) return;
    if (S.idx < S.pulls.length - 1) return runCard(S.idx + 1, 1);
    if (S.isDemo || S.pulls.length > 1) return openSummary();
    finish();
  }

  // ---------- SKIP ALL / DEMO RESULTS SHEET (Read-only grid -> Play Again / Done) ----------
  function openSummary() {
    stop(); AU().fadeOut();
    const best = bestTier();
    S.step = 'sum'; S.el.dataset.step = 'sum'; S.el.dataset.tier = best;
    S.el.querySelectorAll(':scope > :not(.bt-over)').forEach(el => { el.inert = true; });
    S.pulls.forEach(function (c, i) { S.revealed[i] = true; if (!S.isDemo && !S.dec[i]) { ensureInVault(c); S.dec[i] = 'vault'; } });
    const cells = S.pulls.map(function (c, i) {
      const cond = isRawCard(c) ? `<div class="bt-cell-cond">${esc(condLabel())}</div>` : '';
      let rib = '';
      if (!S.isDemo) {
        const isBb = S.dec[i] === 'buyback', lbl = isBb ? t('ribSold') : t('ribVault');
        rib = `<div class="bt-cell-ribbon ${isBb ? 'is-buyback' : 'is-vault'}" style="animation-delay:${120 + i * 70}ms" aria-label="${esc(lbl)}">${`<span>${esc(lbl)}</span>`.repeat(3)}</div>`;
      }
      return `<div class="bt-cell" data-tier="${tierOf(c)}" style="animation-delay:${i * 45}ms"><button type="button" class="bt-cell-media" data-act="inspect" data-n="${i}" aria-label="3D · ${esc(cardTitle(c))}">${SL.renderPrizeArt(c, 'sz-grid')}${rib}</button>${SL.tierBadge(tierOf(c), S.lang)}<div class="bt-cell-t">${esc(cardTitle(c, true))}</div>${cond}<div class="bt-cell-v"><small class="fmv-label">FMV</small> ${money(c.valRM)}</div></div>`;
    }).join('');
    const foot = btn('done', 'is-glass', t('done')) + btn(S.isDemo ? 'retry' : 'playAgain', 'is-cobalt', t(S.isDemo ? 'retry' : 'playAgain'), S.isDemo ? '' : playAgainSub());
    const headingTxt = S.isDemo ? t('demoPulls') : t('allPulls');
    overlay(`<div class="bt-panel" role="dialog" aria-modal="true" aria-label="${esc(headingTxt)}"><div class="bt-panel-head"><h2><span>${esc(headingTxt)}</span><span class="bt-chip">${S.pulls.length}</span></h2><button type="button" class="bt-pill bt-ibtn bt-panel-x" data-act="exit" aria-label="${esc(t('exit'))}">${D.ICONS.close}</button></div><div class="bt-grid">${cells}</div><div class="bt-foot">${foot}</div></div>`, 'sum');
  }
  function overlay(html, kind) { const o = q('.bt-over'), fresh = S.sheet !== kind; o.innerHTML = html; o.hidden = false; S.sheet = kind; const b = fresh && o.querySelector('.bt-foot button:not(:disabled)'); if (b) b.focus({ preventScroll: true }); }
  function onClick(e) {
    if (!S) return;
    S.root.classList.remove('is-yielding');
    if (e.target && e.target.classList && e.target.classList.contains('bt-over') && S.sheet === 'sum') return safeExit();
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    e.stopPropagation();
    const act = b.getAttribute('data-act');
    if (['buyback','store'].includes(act) && (S.step !== 5 || S.isDemo || S.busy || performance.now() < S.guardUntil)) return;
    if (act === 'inspect') return window.PV_THEATER_UX.inspect(S,b);
    if (act === 'exit' || act === 'done') return safeExit();
    if (act === 'skip') return skip();
    if (act === 'skipAll') return openSummary();
    if (act === 'sound') {
      const a=AU(); a.setEnabled(!a.isEnabled()); const on=a.isEnabled();
      b.setAttribute('aria-pressed', String(on)); b.innerHTML=on ? a.SOUND_ON_SVG : a.SOUND_MUTE_SVG;
      const tier=tierOf(cur()), rate=S.duration/S.length;
      const offset=(performance.now()-S.origin)/1000-film.timing(tier).beat3*rate;
      if(on && !S.frozen && !S.reduce && offset>=0 && S.previous>=film.timing(tier).beat3) a.playTierAmbient(tier,rate,offset);
      return;
    }
    if (act === 'buyback') return doBuyback();
    if (act === 'store') { ensureInVault(cur()); return decided('vault'); }
    if (act === 'share') { if (S.step === 5 && !S.sheet) triggerShare(b, cur(), S.pack, S.lang); return; }

    if (act === 'retry') { const {o, pack, pulls, state, refresh}=S; teardown(false);
      if (typeof o.onTryAgain==='function') return o.onTryAgain();
      return window.PV_PACKS.runDemoOpen(pack,pulls.length,state,refresh || (() => {})); }
    if (act === 'playAgain') {
      const o = S.o, p = S.pack, n = S.pulls.length, st = S.state, rf = S.refresh, quote = S.repeatQuote;
      teardown(true);
      if (typeof o.onOpenReal === 'function') o.onOpenReal(p, n, quote);
      else if (window.PV_PACKS && window.PV_PACKS.executePaidOpen) window.PV_PACKS.executePaidOpen(p, n, st, rf, quote);
      return;
    }
  }
  function onKey(e) {
    if (!S || S.root.classList.contains('is-yielding')) return;
    const tg = e.target || {}, tag = tg.tagName || '';
    if(e.key==='Tab')return window.PV_THEATER_UX.tab(S,e);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    if (e.key === 'Escape') { e.preventDefault(); safeExit(); }
    else if ((e.key === ' ' || e.code === 'Space') && !(tag === 'BUTTON' && S.el.contains(tg))) { e.preventDefault(); skip(); }
  }
  function openBinanceTheater(opts) {
    const o = opts || {}; if (S) teardown(false);
    const state = o.state || window.PV_STATE || {};
    const supplied = o.pack || D.PACKS[0];
    const pack = {...D.PACKS.find(p => p.id === supplied.id), ...supplied};
    let pulls = (o.pulls || []).filter(Boolean).slice(0, 5);
    if (!pulls.length && o.isDemo) pulls = demoPulls(pack, Math.min(5, Math.max(1, o.qty || 1)));
    if (!pulls.length || !D || !SL) return false;
    let root = document.getElementById('binance-theater-root');
    if (!root) { root = document.createElement('div'); root.id = 'binance-theater-root'; root.className = 'binance-theater-root'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); document.body.appendChild(root); }
    S = { o: o, pack: pack, pulls: pulls, isDemo: !!o.isDemo, state: state, refresh: typeof o.refresh === 'function' ? o.refresh : null, root: root, gen: 0, lang: String(state.lang || 'en'), turbo: !!(o.turbo || state.turbo), hold: o.holdStep ? { step: +o.holdStep, beat: +o.holdBeat || 0 } : null, dec: {}, revealed: {}, buybackQuotes: {}, idx: 0, prevFocus: document.activeElement };
    root.innerHTML = shellHtml(); root.classList.remove('hidden', 'is-yielding'); document.body.classList.add('theater-open');
    S.el = root.querySelector('.bt');
    window.PV_THEATER_UX.lock(S);
    S.quiet = motion.matches;
    motion.addEventListener('change',quietNow);
    S.renderer = reduced() ? {destroy(){},renderFrame(){}} : window.PV_UNBOX_GL.mount(S.el, pack, {onResize() { if (S && !S.raf && !S.sheet) frame(performance.now()); }});
    S.el.addEventListener('click', onClick); document.addEventListener('keydown', onKey, true); S.el.focus({ preventScroll: true });
    runCard(0, Math.min(5, Math.max(1, parseInt(o.startStep, 10) || 1)));
    return true;
  }
  function skip() {
    if (!S || S.sheet || S.busy || S.dec[S.idx]) return false;
    if (S.step >= 0 && S.step < 5) {
      seek(S.duration); if (S.isDemo) advance(); return true;
    }
    if (S.step === 5 && performance.now() >= S.guardUntil) {
      if (!S.isDemo) { ensureInVault(cur()); S.dec[S.idx] = 'vault'; }
      advance(); return true;
    }
    return false;
  }
  function safeExit() {
    if (!S) return false;
    if (!S.isDemo) {
      if (S.state) window.PV_PACKS.retainUnrevealed(S);
      let storedAny = false;
      S.pulls.forEach(function (c, i) { if (!S.dec[i]) { ensureInVault(c); S.dec[i] = 'vault'; storedAny = true; } });
      if (storedAny && S.state) window.PV_FEEDBACK.flash(S.state,t('allStoredToast'));
    }
    teardown(true); return true;
  }
  function finish() { teardown(true); }
  function teardown(notify) {
    if (!S) return;
    motion.removeEventListener('change',quietNow);
    stop(); const s = S; S = null; s.renderer.destroy(); window.PV_THEATER_UX.unlock(s);
    if (AU() && AU().fadeOut) AU().fadeOut();
    document.removeEventListener('keydown', onKey, true);
    s.root.innerHTML = ''; s.root.classList.add('hidden'); s.root.classList.remove('is-yielding'); document.body.classList.remove('theater-open');
    if (s.prevFocus && s.prevFocus.focus && s.prevFocus.isConnected) { try { s.prevFocus.focus({ preventScroll: true }); } catch (_) {} }
    if (!notify) return;
    if (s.refresh) s.refresh();
    if (typeof s.o.onDone === 'function') s.o.onDone({ pulls: s.pulls, decisions: s.dec, isDemo: s.isDemo });
  }
  function resumeUnrevealed(opts) { return window.PV_PACKS.resumeUnrevealed(opts); }
  function openSharedPull(shareSku, packId, state, refresh) {
    const M = window.PV_MODALS; if (!M || !D || !SL) return false;
    const lang = String((state && state.lang) || 'en'), loc = L10N[lang] || L10N.en;
    const pack = packId ? (D.PACKS.find(p => p.id === packId) || null) : null;
    const receipt=shareSku&&(D.PACK_HISTORY||[]).find(x=>x.demoShare===shareSku&&(!packId||x.packId===packId));
    const card=receipt?{...receipt,title:receipt.item}:null;
    if (!card) {
      M.open(loc.shareTitle, `<div class="share-pull-hero"><p style="margin:6px 0 4px;font-size:0.9rem;color:var(--ink-secondary)">${esc(loc.shareMissing)}</p><button type="button" class="btn-cobalt" id="btn-share-modal-browse" style="width:100%;justify-content:center;margin-top:8px">${esc(loc.shareBrowse)}</button></div>`);
      const br = document.getElementById('btn-share-modal-browse');
      if (br) br.addEventListener('click', () => { M.close(); if (state) state.view = 'home'; if (refresh) refresh(); });
      return true;
    }
    if (!window.PV_PRICE_REVIEW.standard(card)&&window.PV_SKU_META && (!card.year || !card.cardRarity)) window.PV_SKU_META.enrichItem(card);
    const g = SL.parseGrade ? SL.parseGrade(card) : null, gTxt = g ? (g.entity + ' ' + g.score) : rawLabel(lang);
    const tier = tierOf(card), sCode = (state && state.site) || 'my', url = buildShareUrl(card, pack, lang);
    const shareSegs = window.PV_PRICE_REVIEW.standard(card)?[window.PV_PRICE_REVIEW.standard(card).note].filter(Boolean):[Number(card.year) > 1990 ? String(card.year) : '', gTxt, card.cardRarity].filter(Boolean);
    const packLine = pack ? (loc.shareFrom || '').replace('{p}', pack.title) : (loc.shareFromNoPack || 'Luckplay');
    M.open(loc.shareTitle, `<div class="share-pull-hero" data-tier="${tier}"><span class="share-pull-meta">${SL.tierBadge(tier, lang)}${shareSegs.map(seg => `<span>${esc(seg)}</span>`).join(' · ')}</span>${window.PV_VAULT_INSPECT.publicButton(card,state,'share-pull-slab',SL.renderPrizeArt(card, 'sz-hero'))}<div style="font-weight:700;font-size:1rem;color:var(--ink-primary)">${esc(card.title)}</div><div class="share-pull-val"><small class="fmv-label">FMV</small> ${D.fmt(card.valRM, sCode)}</div><div class="share-pull-pack">${esc(packLine)}</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;width:100%;margin-top:6px"><button type="button" class="btn-ghost" id="btn-share-modal-copy" style="justify-content:center">${esc(loc.shareCopy)}</button><button type="button" class="btn-cobalt" id="btn-share-modal-open" style="justify-content:center">${esc(pack ? loc.shareOpen : loc.shareBrowse)}</button></div></div>`);
    const preview=document.querySelector('#pv-modal-body .share-pull-slab');
    preview.onclick=()=>window.PV_VAULT_INSPECT.inspect(preview,state,{pack,onClose(){
      openSharedPull(shareSku,packId,state,refresh);
      document.querySelector('#pv-modal-body .share-pull-slab')?.focus({preventScroll:true});
    }});
    const cp = document.getElementById('btn-share-modal-copy'), op = document.getElementById('btn-share-modal-open');
    if(cp && !window.PV_I18N.hasShareURL()) cp.textContent=window.PV_THEATER_UX.localLinkLabel({lang});
    if (cp) cp.addEventListener('click', () => copyText(!window.PV_I18N.hasShareURL()?card.title+' · FMV '+D.fmt(card.valRM,sCode):url).then(ok => { if (cp.isConnected) cp.textContent = ok ? ('✓ ' + loc.copied) : loc.copyFail; }));
    if (op) op.addEventListener('click', () => { M.close(); if (state) { if (pack) { state.activePackId = pack.id; state.view = 'stage'; } else { state.view = 'home'; } } if (refresh) refresh(); });
    return true;
  }
  function isOpen() { return !!S; }
  return {
    openBinanceTheater, openSharedPull, buildShareUrl, resumeUnrevealed, skip, safeExit, isOpen,
    getDebugState: () => S && ({ step: S.step, beat: S.step === 3 ? Number(q('.bt-beat').dataset.n) : 0,
      tier: tierOf(cur()), front: S.front, valueText: q('.bt-value-num').textContent,
      packId: S.pack.id, idx: S.idx, total: S.pulls.length }),
    clearAll: function () { if (S) safeExit(); },
    runPackRipStage: function (container, pack, state, winners, cb) { if (!openBinanceTheater({ pack: pack, pulls: winners, state: state, onDone: function () { if (cb) cb(); } }) && cb) cb(); }
  };
})();

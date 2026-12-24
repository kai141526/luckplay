// Theater-only controls: keep the result under its inspection sheet and return focus there.
window.PV_THEATER_UX = (() => {
  'use strict';
  const text=(state,...a)=>window.PV_VAULT_UI.pick(state,...a);
  function inspect(s,b) {
    const item=s.pulls[Number(b.dataset.n)];
    if (!item || s.sheet!=='sum' || !b.isConnected) return;
    const back=()=>{s.root.classList.remove('is-yielding');if(b.isConnected)b.focus({preventScroll:true});};
    s.root.classList.add('is-yielding');
    if (!window.PV_VAULT_INSPECT.open(item,s.state,{result:true,pack:s.o.pack,onClose:back})) back();
  }
  function tab(s,e) {
    const panel=s.sheet ? s.el.querySelector('.bt-panel') : s.el;
    if(!panel)return;
    const controls=[...panel.querySelectorAll('button:not(:disabled),[tabindex="0"]')].filter(b=>{
      if(!b.getClientRects().length||b.closest('[inert],[hidden]'))return false;
      const cs=getComputedStyle(b);
      return cs.visibility!=='hidden' && cs.pointerEvents!=='none' && !b.closest('.is-guard-locked');
    });
    e.preventDefault();
    if(!controls.length){s.el.focus({preventScroll:true});return;}
    const old=controls.indexOf(document.activeElement);
    const pos=old<0 ? (e.shiftKey ? controls.length-1 : 0) : (old+(e.shiftKey?-1:1)+controls.length)%controls.length;
    controls[pos].focus();
  }
  function lock(s) {
    s.background=[...document.body.children].filter(el=>el!==s.root&&!el.inert&&el.matches('main,section,header,aside,nav,footer,#player-app,#admin-app'));
    s.background.forEach(el=>{el.inert=true;});
    s.root.setAttribute('aria-label',s.el.getAttribute('aria-label'));
    s.opener=s.prevFocus?.id;
    const exit=s.el.querySelector('.bt-x');
    if(exit&&!s.isDemo){
      const label=text(s.state,'Save remaining cards and exit','Simpan baki kad dan keluar','剩余卡片存入藏品库并退出','其餘卡片存入藏品庫並退出');
      exit.title=label;exit.setAttribute('aria-label',label);
    }
  }
  function unlock(s) {
    s.background?.forEach(el=>{el.inert=false;});
    if(!s.opener)return;
    requestAnimationFrame(()=>{
      const trigger=document.getElementById(s.opener);
      if(trigger?.getClientRects().length && document.activeElement===document.body && s.root.classList.contains('hidden'))
        trigger.focus({preventScroll:true});
    });
  }
  function localLinkLabel(state) {
    return text(state,'Copy card info','Salin butiran kad','复制卡片信息','複製卡片資訊');
  }
  function shared(state){return text(state,'Shared','Dikongsi','已分享','已分享');}
  function shareActions({D,cardTitle,site,t,esc,SHARE_SVG,CHECK_SVG}) {
    function buildShareUrl(card, pack, lang) {
      const base = location.href.split(/[?#]/)[0];
      if(!card?.demoShare)return '';
      const q = new URLSearchParams({ share: card.demoShare });
      if (pack && pack.id) q.set('pack', String(pack.id)); if (lang) q.set('lang', String(lang));
      return base + '?' + q.toString();
    }
    function execCopyFallback(txt) {
      try { const ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'; document.body.appendChild(ta); ta.select(); const ok = !!document.execCommand('copy'); ta.remove(); return ok; } catch (_) { return false; }
    }
    function copyText(txt) { return (navigator.clipboard && navigator.clipboard.writeText) ? navigator.clipboard.writeText(txt).then(() => true, () => execCopyFallback(txt)) : Promise.resolve(execCopyFallback(txt)); }
    function flashShareBtn(btnEl, ok, label) {
      if (!btnEl || !btnEl.isConnected) return;
      btnEl.classList.add('is-copied'); btnEl.innerHTML = ok ? `${CHECK_SVG}<span>${esc(label || t('copied'))}</span>` : `<span>${esc(t('copyFail'))}</span>`;
      clearTimeout(btnEl._cpT); btnEl._cpT = setTimeout(() => { if (btnEl.isConnected) { btnEl.classList.remove('is-copied'); btnEl.innerHTML = SHARE_SVG; } }, 1800);
    }
    function triggerShare(btnEl, card, pack, lang) {
      const url = buildShareUrl(card, pack, lang), title = `${cardTitle(card, true)} · FMV ${D.fmt(card.valRM, site())} | Luckplay`;
      if (!url||!window.PV_I18N.hasShareURL()) {copyText(title).then(ok=>flashShareBtn(btnEl,ok));return url;}
      if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '')) {
        navigator.share({ title, text: title, url }).then(()=>flashShareBtn(btnEl,true,window.PV_THEATER_UX.shared({lang}))).catch(err => { if (!err || err.name !== 'AbortError') copyText(url).then(ok => flashShareBtn(btnEl, ok)); });
        return url;
      }
      copyText(url).then(ok => flashShareBtn(btnEl, ok)); return url;
    }
    return {buildShareUrl,copyText,triggerShare};
  }
  return {shareActions,tab,inspect,lock,unlock,shared,localLinkLabel};
})();

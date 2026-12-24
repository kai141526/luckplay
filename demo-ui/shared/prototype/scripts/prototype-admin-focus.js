// One active admin surface. A nested confirmation must return to its drawer, not dismiss both.
(() => {
  'use strict';
  const host=document.getElementById('admin-app');
  const dialog=document.getElementById('luka-dialog-backdrop');
  const drawer=document.getElementById('luka-drawer-backdrop');
  const open=node=>!node.classList.contains('hidden');
  const stack=[drawer,dialog], origin=new Map();
  const target='a[href],button:enabled,input:enabled,textarea:enabled,select:enabled,summary,[tabindex]';
  function list(root) {
    return Array.from(root.querySelectorAll(target)).filter(el=>el.tabIndex>=0&&el.getClientRects().length &&
      !el.closest('[inert]')&&getComputedStyle(el).visibility!=='hidden');
  }
  function label(root) {
    const heading=root.querySelector('h2,h3');
    if(heading) {
      if(!heading.id)heading.id=root.id+'-title';
      root.setAttribute('aria-labelledby',heading.id);
    } else root.removeAttribute('aria-labelledby');
    root.querySelectorAll('button.luka-icon-btn').forEach(btn=>{
      if(!btn.textContent.trim()&&!btn.getAttribute('aria-label')&&!btn.title)btn.setAttribute('aria-label','关闭');
    });
  }
  let top=null, activation=null;
  // A pointer activation on WebKit can leave focus on the old tab or on the document.
  document.addEventListener('click',event=>{
    const control=event.target?.closest?.(target);
    if(!control || !(top||host).contains(control))return;
    activation=control;
    setTimeout(()=>{if(activation===control)activation=null;},0);
  },true);
  function sync() {
    const next=stack.filter(open).at(-1)||null;
    const prev=top;
    if(next===prev) {
      if(next){
        label(next);
        if(document.activeElement===document.body&&!next.inert) focus(next);
      }
      return;
    }
    const resume=origin.get(prev);
    if(prev&&!open(prev))origin.delete(prev);
    if(next&&!origin.has(next)){
      origin.set(next,activation?.isConnected?activation:document.activeElement);
      activation=null;
    }
    top=next;
    host.inert=!!next;
    drawer.inert=next===dialog;
    document.documentElement.classList.toggle('luka-modal-open',!!next);
    if(next)label(next);
    if(prev&&!open(prev)&&resume?.isConnected&&resume!==document.body&&(!next||next.contains(resume))){
      resume.focus({preventScroll:true});
    } else if(next) focus(next);
  }
  function focus(root) {
    if(root.contains(document.activeElement))return;
    // Do not put a destructive action under the Enter key.
    const first=root.querySelector('#drw-close-x,#wms-zm-x,#hld-x') || root.querySelector('h2,h3') || root;
    if(first.tabIndex<0)first.tabIndex=-1;
    first.focus({preventScroll:true});
  }
  const watcher=new MutationObserver(sync);
  for(const el of stack) {
    watcher.observe(el,{attributes:true,attributeFilter:['class']});
    watcher.observe(el.firstElementChild,{childList:true});
  }
  document.addEventListener('keydown',event=>{
    if(!top || top.inert || event.isComposing || event.defaultPrevented)return;
    if(event.key==='Escape') {
      event.preventDefault();event.stopImmediatePropagation();
      const select=top.querySelector('.pv-select-trigger[aria-expanded=true]');
      if(select){window.PV_SELECT?.close();select.focus({preventScroll:true});return;}
      top.classList.add('hidden');return;
    }
    if(event.key!=='Tab')return;
    const nodes=list(top),pos=nodes.indexOf(document.activeElement);
    event.preventDefault();
    if(!nodes.length){focus(top);return;}
    const next=pos<0?(event.shiftKey?nodes.length-1:0):(pos+(event.shiftKey?-1:1)+nodes.length)%nodes.length;
    nodes[next].focus();
  },true);
  sync();
})();

// Keep the underlying collection and site chrome inert until the shared dialog closes.
window.PV_VAULT_FOCUS = (function () {
  'use strict';
  const backdrop = () => document.getElementById('pv-modal-backdrop');
  const focusable = 'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
  let trigger, invokingControl, inertRoots=[], wasLocked=false, active=false;
  // WebKit may leave focus on a previous control when a button is clicked.
  // Remember only the current activation, and never replace an active dialog's return point.
  document.addEventListener('click',event=>{
    if (active || !event.target?.closest) return;
    const control=event.target.closest(focusable);
    if (!control || backdrop()?.contains(control)) return;
    invokingControl=control;
    setTimeout(()=>{if(invokingControl===control)invokingControl=null;},0);
  },true);
  // A drawer may close before its action opens a modal. In that case focus has
  // already moved to the drawer launcher, and its former button is now inert.
  const available=el=>el?.isConnected && !el.disabled && !el.closest('[inert],[hidden],[aria-hidden="true"]')
    && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden';
  function start() {
    if (active) return;
    active = true;
    window.PV_SELECT?.close();
    trigger = available(invokingControl) ? invokingControl : document.activeElement;
    invokingControl=null;
    inertRoots = [...document.body.children].filter(el =>
      el !== backdrop() && el.id !== 'pv-select-portal' && el.matches('section,div,main,aside,nav,header,footer') && !el.inert
    );
    inertRoots.forEach(el => { el.inert=true; });
    wasLocked = document.documentElement.classList.contains('v-dialog-open');
    document.documentElement.classList.add('v-dialog-open');
  }
  function opened() {
    if (!active) return;
    document.getElementById('pv-modal-card').scrollTop=0;
    const close = document.getElementById('pv-modal-close');
    close.focus({preventScroll:true});
  }
  function finish() {
    if (!active) return;
    active=false;
    window.PV_SELECT?.close();
    inertRoots.forEach(el => { el.inert=false; });
    inertRoots=[];
    if (!wasLocked) document.documentElement.classList.remove('v-dialog-open');
    if (available(trigger)) trigger.focus({preventScroll:true});
    trigger = null;
  }
  document.addEventListener('keydown',e => {
    if (!active || backdrop().classList.contains('hidden')) return;
    if (e.key==='Escape' && backdrop().querySelector('.pv-select-trigger[aria-expanded=true]')) {
      e.preventDefault(); e.stopImmediatePropagation();
      const select=backdrop().querySelector('.pv-select-trigger[aria-expanded=true]');
      window.PV_SELECT?.close(); select?.focus(); return;
    }
    if (e.key!=='Tab' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    // Some WebKit preferences skip buttons entirely, even between two text inputs.
    // Walk the controls in this dialog so Tab cannot jump past the last button.
    const select=backdrop().querySelector('.pv-select-trigger[aria-expanded=true]');
    const from=select || document.activeElement;
    if (select) window.PV_SELECT?.close();
    const list=[...backdrop().querySelectorAll(focusable)].filter(el =>
      el.tabIndex>=0 && !el.matches(':disabled') && available(el));
    e.preventDefault();
    e.stopPropagation();
    if (!list.length) return;
    const index=list.indexOf(from);
    const next=index<0 ? (e.shiftKey ? list.length-1 : 0) :
      (index+(e.shiftKey ? -1 : 1)+list.length)%list.length;
    list[next].focus();
  },true);
  function focusView(selector) {
    const root=document.querySelector(selector);
    if (!root || active || root.closest('[inert]') || !root.getClientRects().length) return;
    const heading=root.querySelector('h1') || root;
    heading.tabIndex=-1;
    const rect=heading.getBoundingClientRect();
    if (root.getBoundingClientRect().top<0 || rect.top<56 || rect.bottom>window.innerHeight-80) window.scrollTo({top:0,behavior:'instant'});
    heading.focus({preventScroll:true});
  }
  return {start,opened,finish,focusView};
})();

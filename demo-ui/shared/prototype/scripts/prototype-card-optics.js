// Only visible cards breathe. A covered page cannot compete with the inspected card.
(function () {
  'use strict';
  const selector = '.lp-case:is(.sz-inspector,.sz-grid,.sz-hero,.sz-vault):not(.lp-back)';
  const seen = new Set();
  const quiet = matchMedia('(prefers-reduced-motion: reduce)');
  // Carry the actual card from the tap point to the viewer, without duplicating SVG IDs.
  let trigger;
  let flight;
  document.addEventListener('click',e => {
    const hit = e.target.closest?.('.public-card,.pool-tile,.vl-card,.bt-cell-media,.ch-card');
    trigger = hit?.querySelector('.lp-case');
    if (trigger) queueMicrotask(() => { trigger = undefined; });
  },true);
  function origin() {
    const tile = trigger || document.activeElement?.closest('.public-card,.pool-tile,.vl-card,.bt-cell-media,.ch-card')?.querySelector('.lp-case');
    return tile?.isConnected ? tile : null;
  }
  function enter(root, source) {
    flight?.cancel();
    if (quiet.matches || !Element.prototype.animate) return;
    const target = root.querySelector('.lp-case');
    if (!target) return;
    const a = source?.getBoundingClientRect(), b = target.getBoundingClientRect();
    const ease = 'cubic-bezier(.2,.8,.24,1)';
    if (!a?.width || a.bottom < 0 || a.top > innerHeight) {
      flight = target.animate([{transform:'translateY(7px) scale(.96)',opacity:.65},{transform:'none',opacity:1}],{duration:235,easing:ease});
      return;
    }
    // Move only the case. Neither text nor the close and verification controls change scale.
    const x = a.left - b.left + (a.width - b.width) / 2;
    const y = a.top - b.top + (a.height - b.height) / 2;
    flight = target.animate([
      {transform:`translate(${x}px,${y}px) scale(${a.width/b.width})`,opacity:.3},
      {opacity:1,offset:.48},
      {transform:'none',opacity:1}
    ],{duration:295,easing:ease});
    root.querySelector('.inspector-3d-arena')?.addEventListener('pointerdown', () => flight?.finish(), {once:true});
  }
  function returnTo(source) {
    flight?.cancel();
    if (quiet.matches || !source?.isConnected || !source.animate) return;
    source.animate([{transform:'translateY(-3px)',filter:'brightness(1.18)'},{transform:'translateY(0)',filter:'brightness(1)'}],
      {duration:245,easing:'ease-out'});
  }
  window.PV_CARD_OPTICS = {origin,enter,returnTo};
  if (!window.IntersectionObserver) return;
  function sync() {
    const overlay = document.querySelector('#pv-modal-backdrop:not([hidden]):not(.hidden)');
    const modal = overlay && overlay.getClientRects().length && getComputedStyle(overlay).visibility === 'visible';
    for (const card of seen) {
      const play = !quiet.matches && !document.hidden && (!modal || overlay.contains(card));
      card.dataset.lit = play ? 'on' : 'off';
    }
  }
  const io = new IntersectionObserver(rows => {
    for (const row of rows) {
      const card = row.target;
      if (row.isIntersecting && card.isConnected) seen.add(card);
      else {
        seen.delete(card);
        card.dataset.lit = 'off';
      }
    }
    sync();
  });
  function register(card) {
    if (!card.isConnected) { io.unobserve(card); seen.delete(card); return; }
    const seed = card.getAttribute('aria-label') || '';
    let step = 0;
    for (const letter of seed) step = (step * 31 + letter.charCodeAt(0)) % 113;
    card.style.setProperty('--lp-phase', '-' + (1 + step / 11).toFixed(2) + 's');
    io.observe(card);
  }
  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches(selector)) register(node);
    for (const card of node.querySelectorAll(selector)) register(card);
  }
  const observer = new MutationObserver(records => {
    for (const row of records) {
      if (row.type === 'attributes') { sync(); continue; }
      row.removedNodes.forEach(scan);
      row.addedNodes.forEach(scan);
    }
  });
  observer.observe(document.body, {childList:true, subtree:true});
  const overlay = document.getElementById('pv-modal-backdrop');
  if (overlay) observer.observe(overlay,{attributes:true,attributeFilter:['class','hidden','aria-hidden','style']});
  scan(document.body);
  quiet.addEventListener('change',() => {if(quiet.matches) flight?.cancel();sync();});
  document.addEventListener('visibilitychange',sync);
})();

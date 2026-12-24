// Text and nonfunctional motifs for the in-app illustration only. No serial lookup or code payloads.
window.PV_HOLDER_LABEL = (function () {
  'use strict';
  const T=window.PV_LABEL_TYPE;
  const svg=(content,attr='')=>`<svg class="slab-flip-svg" aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none" ${attr}>${content}</svg>`;
  // An unknown series, an ambiguous ten, or conflicting designations never borrow a premium plate.
  function neutral(m,back=false) {
    const ink='#283342';
    const mid=back?T.text(m.entity,500,149,82,788,700,ink,'middle')
      :T.text([m.year,m.series].filter(Boolean).join(' '),36,68,44,652,600,ink)
      +T.text(m.name,36,146,54,636,720,ink)
      +T.text(m.printing,36,208,40,635,600,ink)
      +T.text('REDACTED',36,267,32,270,540,ink)
      +T.text(m.entity,846,78,47,224,750,ink,'middle')
      +T.text(m.score,846,207,126,218,750,ink,'middle');
    return svg('<rect width="1000" height="300" rx="14" fill="#e9edf0"/>'+mid
      +T.text('REDACTED',back?500:846,264,32,245,600,ink,'middle'),
      'data-sample="neutral"'+(back?' data-back-plate="'+m.entity+'"':''));
  }
  function render(item,grade) {
    const m=T.model(item,grade,grade.variant);
    if(!m.variant)return neutral(m);
    const print=T.ink(m);
    if(m.entity!=='PSA')return svg(print);
    const src='./assets/holders/psa-paper.webp';
    return `<img class="lp-psa-paper" src="${src}" alt="" aria-hidden="true" draggable="false">`+svg(`<g class="lp-psa-print">${print}</g>`);
  }
  function reversePlate(item,grade) {
    const m=T.model(item,grade,grade.variant);
    return m.variant ? window.PV_HOLDER_PHOTO.reverse(m) : neutral(m,true);
  }
  return {render,reversePlate};
})();

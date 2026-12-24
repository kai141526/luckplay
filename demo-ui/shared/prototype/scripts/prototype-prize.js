// The storefront, wallet and Admin use one scene resolver and the same rendered fallback.
window.PV_PRIZE = (function () {
  'use strict';
  const D=window.PV_DATA, gl=window.PV_GLASS_GL;
  // A prize linked to a real pack must show the actual cover, including CMS updates.
  function coverImage({packId,decorative,large}) {
    const pack=D.PACKS.find(p=>p.id===packId);
    if(!pack)return '';
    const url=pack.customCoverUrl || (pack.foilSkin && window.PV_FOIL?.getBaseFoilDataUrl(pack.foilSkin));
    if(!url || (!/^(?:\.\/assets\/|data:image\/)/.test(url) && !window.PV_FOIL?.isRenderedCoverUrl(url)))return '';
    const size=large?300:128;
    return `<img class="reward-art" data-pack-prize="1" src="${D.esc(url)}" alt="${decorative?'':D.esc(pack.title)}" width="${size}" height="${size}" decoding="async">`;
  }
  const image=(type,options)=>gl.imageHtml(type,options);
  const webpImage=(type,options)=>gl.imageHtml(type,{...options,still:true});
  document.addEventListener('error',event=>{
    const img=event.target;
    if(img.matches?.('img.reward-art[data-pack-prize]')) {
      img.outerHTML=image('FREE_PULL',{large:img.width>128,decorative:!img.alt});
    }
  },true);
  function chip(text,tone='',locked=false) {
    const lock=locked?D.ICONS.lock+'<span class="sr-only">Locked</span>':'';
    return `<span class="reward-chip ${tone}">${lock}${D.esc(text)}</span>`;
  }
  function claimToast(state,message,day) {
    if(day)window.PV_FEEDBACK.flash(state,message,image(day.type,{...day,decorative:true}));
    else {state.toast=message;state.rewardReceipt=null;}
  }
  return {image,webpImage,coverImage,chip,claimToast};
})();

window.PV_FEEDBACK = (()=> {
  'use strict';
  // Only explicit success messages expire. Notices that need a decision stay in the page.
  const defaultSeconds=3;
  let session=null, pointer=null;
  // A new success bar may appear underneath the stationary pointer that submitted the form.
  // WebKit can emit pointerenter and pointermove even though the coordinates did not change.
  function remember(e){
    if(e.pointerType!=='touch')pointer={x:e.clientX,y:e.clientY};
  }
  document.addEventListener('pointerdown',remember,true);
  document.addEventListener('pointermove',remember,true);
  function flash(state,message,art='',seconds=defaultSeconds) {
    state.toast=message;
    state.rewardReceipt={message,art,seconds};
  }
  function render(state) {
    const bar=document.getElementById('global-toast'), close=document.getElementById('toast-close');
    const text=document.getElementById('toast-text'), prize=document.getElementById('toast-prize');
    const item=state.rewardReceipt?.message===state.toast?state.rewardReceipt:null;
    if(session && item!==session.item)session.stop();
    if(!item)state.rewardReceipt=null;
    bar.classList.toggle('hidden',!state.toast);
    if(item && session?.item===item)return;
    prize.innerHTML=item?.art||'';
    text.textContent=state.toast || '';
    bar.classList.toggle('is-flash',!!item);
    close.setAttribute('aria-label',window.PV_I18N.pick(state.lang,{en:'Dismiss',ms:'Tutup','zh-Hans':'关闭','zh-Hant':'關閉'}));
    if(!item)return;
    const ctrl=new AbortController(), opts={signal:ctrl.signal};
    const ms=Math.max(1,item.seconds)*1000;
    const arc=close.querySelector('.notice-timer circle');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const anim=arc?.animate?.([{strokeDashoffset:0},{strokeDashoffset:100}],{
      duration:ms,easing:reduced?'steps('+Math.max(1,Math.round(ms/1000))+')':'linear',fill:'both'
    });
    anim?.pause();
    let remaining=ms, start, timer, frame, hover=false, ready=false;
    const root=document.getElementById('player-app');
    function stop() {
      clearTimeout(timer);cancelAnimationFrame(frame);
      ctrl.abort();
      observer.disconnect();
      anim?.cancel();
      bar.classList.remove('is-flash');
      if(session?.item===item)session=null;
    }
    function finish() {
      if(session?.item!==item)return;
      stop();
      if(state.rewardReceipt!==item||state.toast!==item.message)return;
      state.toast='';
      state.rewardReceipt=null;
      render(state);
    }
    function sync() {
      if(session?.item!==item)return;
      const pause=!ready||document.hidden||hover||root.inert||root.classList.contains('hidden')||bar.contains(document.activeElement);
      if(pause && timer!==undefined) {
        remaining=Math.max(0,remaining-(performance.now()-start));
        clearTimeout(timer);timer=undefined;
        anim?.pause();
      } else if(!pause && timer===undefined) {
        start=performance.now();
        anim?.play();
        timer=setTimeout(finish,remaining);
      }
    }
    const observer=new MutationObserver(sync);
    session={item,stop};
    observer.observe(root,{attributes:true,attributeFilter:['inert','class']});
    const origin=pointer;
    bar.addEventListener('pointermove',e=>{
      if(hover||e.pointerType==='touch')return;
      if(origin && e.clientX===origin.x && e.clientY===origin.y)return;
      hover=true;
      sync();
    },opts);
    const leave=()=>{hover=false;sync();};
    bar.addEventListener('pointerleave',leave,opts);
    bar.addEventListener('pointercancel',leave,opts);
    bar.addEventListener('focusin',sync,opts);
    bar.addEventListener('focusout',()=>queueMicrotask(sync),opts);
    document.addEventListener('visibilitychange',sync,opts);
    // The previous view can still be rendering. Give the new notice its whole visible interval.
    frame=requestAnimationFrame(()=>{ ready=true;sync(); });
  }
  return {render,flash};
})();

// One visible gift at a time. A detached WebGL2 context is shared with the full art catalogue.
window.PV_GLASS_MOTION = (function () {
  'use strict';
  const glass=window.PV_GLASS_GL;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const boards=new Map(), seen=new Map();
  const theme=()=>document.documentElement.dataset.theme==='light'?'light':'dark';
  const clamp=x=>Math.min(1,Math.max(0,x));
  const ease=t=>{const f=clamp(t);return f*f*(3-2*f);};
  let frame=0, time=0, elapsed=0, receipt=null, activeSheet=null;
  const degree=()=>360*(elapsed/15800%1);

  // A receipt, never hover or a full progress meter, triggers the lid.
  function claim(state,reward) {
    if(!state.isAuthenticated || reduced.matches)return;
    if(reward?.isGrandPrize===true)window.PV_GRAND_MOTION.award(reward.dayNo);
    receipt={at:performance.now(),angle:degree(),day:window.PV_PROMOS.getClockDate()};
  }
  function giftPose(el,now) {
    const base=degree();
    if(el.dataset.giftState!=='claimed')return {turn:base,open:0,lift:.027*Math.sin(base*Math.PI/45)};
    if(!receipt || receipt.day!==window.PV_PROMOS.getClockDate())return null;
    const t=(now-receipt.at)/1950;
    if(t>1)return null;
    const a=receipt.angle>180?receipt.angle-360:receipt.angle;
    const turn=a*(1-ease(t/.23));
    const open=ease((t-.17)/.246)*(1-ease((t-.72)/.27));
    const bounce=t>.416&&t<.70?.048*Math.sin((t-.416)*26)*Math.exp(-9*(t-.416)):0;
    return {turn,open:Math.min(1.055,open+bounce)};
  }
  function sheet(mode) {
    if(activeSheet?.mode===mode)return activeSheet.image;
    const image=new Image();
    image.src=glass.fallback('motion',mode);
    activeSheet={mode,image};
    return image;
  }
  function draw(board,pose,mode) {
    const {canvas,context}=board;
    if(!context)return false;
    const size=canvas.width;
    if(!board.baked){
      const ok=glass.renderPose('gift',mode,size,pose,context);
      if(ok)return true;
      board.baked=true;
    }
    const im=sheet(mode);
    if(!im.complete||!im.naturalWidth)return false;
    const i=pose.open>0?224+Math.round(31*clamp(pose.open/1.055)):Math.round((pose.turn+360)*224/360)%224;
    context.clearRect(0,0,size,size);
    context.drawImage(im,(i%16)*160,Math.floor(i/16)*160,160,160,0,0,size,size);
    return true;
  }
  function stopped(el) {
    return reduced.matches||document.hidden||!el.isConnected||el.closest('[inert],.hidden,[hidden]');
  }
  function run(now) {
    frame=0;
    let live=false;
    if(now-time<1000/30){frame=requestAnimationFrame(run);return;}
    if(time)elapsed+=Math.min(70,now-time);
    time=now;
    const mode=theme();
    for(const [el,b] of boards){
      if(!b.intersects||stopped(el)){el.classList.remove('is-animated');continue;}
      const pose=giftPose(el,now);
      if(!pose){el.classList.remove('is-animated');continue;}
      live=true;
      const i=pose.open>0?224+Math.round(31*pose.open/1.055):Math.round((pose.turn+360)*224/360)%224;
      if(b.baked&&i===b.last&&b.mode===mode&&el.classList.contains('is-animated'))continue;
      if(draw(b,pose,mode)){
        b.mode=mode;b.last=i;
        el.classList.add('is-animated');
      }else{
        el.classList.remove('is-animated');
        if(activeSheet?.image.complete&&!activeSheet.image.naturalWidth)b.intersects=false;
      }
    }
    if(live)frame=requestAnimationFrame(run);
    else time=0;
  }
  function schedule() {
    if(!frame&&boards.size&&!reduced.matches&&!document.hidden)frame=requestAnimationFrame(run);
  }
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries){
      const b=boards.get(e.target);
      if(b)b.intersects=e.isIntersecting;
    }
    schedule();
  });
  // The two meters share an account/week, but are mounted independently.
  function meter(el) {
    const id=el.dataset.meter;
    const to=Number(el.dataset.ratio),last=seen.get(id);
    const from=last==null?0:last;
    seen.set(id,to);
    if(seen.size>18)seen.delete(seen.keys().next().value);
    if(reduced.matches||from===to||!el.animate)return;
    const opts={duration:Math.abs(to-from)<.4?480:820,easing:'cubic-bezier(.21,.70,.26,1)'};
    el.querySelector('.ci-fill')?.animate([{width:from+'%'},{width:to+'%'}],opts);
    el.querySelector('.ci-trace')?.animate([{opacity:0},{opacity:1,offset:.69},{opacity:0}],opts);
  }
  function sync() {
    for(const [el,b] of boards){
      if(el.isConnected)continue;
      observer.unobserve(el);
      boards.delete(el);
    }
    for(const el of document.querySelectorAll('.checkin-gift')){
      if(boards.has(el))continue;
      const img=el.querySelector('[data-glass-scene="gift"]');
      if(!img)continue;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=224;
      canvas.setAttribute('aria-hidden','true');
      const context=canvas.getContext('2d');
      if(!context)continue;
      const baked=!img.getAttribute('src')?.startsWith('data:image/png');
      boards.set(el,{canvas,context,baked,intersects:false});
      el.append(canvas);
      observer.observe(el);
      const bar=el.closest('.checkin-pass')?.querySelector('.ci-track');
      if(bar)meter(bar);
    }
    schedule();
  }
  function pause() {
    if(frame)cancelAnimationFrame(frame);
    frame=time=0;
    for(const el of boards.keys())el.classList.remove('is-animated');
    if(reduced.matches)receipt=null;
    schedule();
  }
  let queued=false;
  function queue() {
    if(queued)return;
    queued=true;
    queueMicrotask(()=>{queued=false;sync();});
  }
  const mounts=new MutationObserver(rows=>{
    for(const row of rows) {
      if(row.type==='attributes'||[...row.addedNodes,...row.removedNodes].some(n=>n.nodeType===1
        &&(n.matches('.checkin-gift')||n.querySelector('.checkin-gift')))){
        queue();return;
      }
    }
  });
  mounts.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['inert']});
  new MutationObserver(pause).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  document.addEventListener('visibilitychange',pause);
  reduced.addEventListener('change',pause);
  document.addEventListener('DOMContentLoaded',sync);
  return {claim};
})();

// Time-slice featured prize lighting on the single shared WebGL2 surface.
window.PV_GRAND_MOTION = (()=> {
  'use strict';
  const gl=window.PV_GLASS_GL, reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const entries=new Map(), size=224, wait=5100;
  let pending, active, raf=0, wake=0, next=0, lastTime=0;
  const visible=b=>!document.hidden && !reduced.matches && b.visible && b.slot.isConnected &&
    !b.slot.closest('[hidden],.hidden,[inert]');
  const idle=b=>['Upcoming','Ready','Locked'].includes(b.tile.dataset.status);
  const theme=()=>document.documentElement.dataset.theme==='light'?'light':'dark';
  // On software-only devices, light the actual alpha of the same WebGL2 render.
  function fallback(b,t) {
    if(!b.image.naturalWidth)return false;
    const c=b.context, x=(-.18+t*1.36)*size;
    c.clearRect(0,0,size,size);
    c.drawImage(b.image,0,0,size,size);
    const light=c.createLinearGradient(x-38,103,x+38,121);
    const stops=[[0,'#fff0'],[.21,'#ffc26d29'],[.38,'#8eeaff62'],[.49,'#fffffbab'],
      [.55,'#ffe1c187'],[.64,'#ffaae13d'],[.89,'#ffeca21d'],[1,'#fff0']];
    for(const [k,col] of stops)light.addColorStop(k,col);
    c.save(); c.globalCompositeOperation='source-atop'; c.fillStyle=light; c.fillRect(0,0,size,size); c.restore();
    return true;
  }
  function draw(b,t) {
    const yaw=(b.won?.28:.16)*Math.sin(t*Math.PI*2)*Math.sin(t*Math.PI);
    if(b.image.getAttribute('src')?.startsWith('data:image/png') &&
       gl.renderPose(b.image.dataset.glassScene,theme(),size,{yaw,sweep:t},b.context))return true;
    return fallback(b,t);
  }
  function stars(b) {
    const group=document.createElement('span');
    group.className='ci-sparks';
    b.slot.append(group);
    for(let i=0;i<10;i++) {
      const dot=document.createElement('i'), a=i*2.4, radius=28+12*Math.pow(Math.sin(i*2),2);
      dot.style.cssText='left:46%;top:44%;height:'+(8+i%3*3)+'%';
      group.append(dot);
      const frames=Array.from({length:18},(_,k)=>{
        const f=k/17, r=radius*(1-Math.pow(1-f,2.6)), x=Math.cos(a)*r, y=Math.sin(a)*r*.65-9+19*f*f;
        return {transform:`translate(${x}px, ${y}px) scale(${Math.sin(f*Math.PI)**.6}) rotate(${f*80}deg)`,
          opacity:Math.min(1,f*6,(1-f)*3)};
      });
      dot.animate?.(frames,{duration:820+(i%3)*110,delay:130+i%5*50,fill:'both'});
    }
  }
  function end() {
    cancelAnimationFrame(raf);clearTimeout(wake);
    raf=0;wake=0;
    if(!active)return;
    active.slot.classList.remove('is-live');
    active.slot.querySelector('.ci-sparks')?.remove();
    active=null;
  }
  function frame(now) {
    raf=0;
    const b=active;
    if(!b || !visible(b)){end();schedule();return;}
    const t=(now-b.began)/(b.won?1520:1320);
    if(t>=1) {
      end();
      schedule(wait);
    } else {
      if(now-lastTime>=1000/26 && t>=0){
        lastTime=now;
        if(draw(b,t))b.slot.classList.add('is-live');
      }
      raf=requestAnimationFrame(frame);
    }
  }
  function run() {
    wake=0;
    const set=[...entries.values()].filter(visible);
    if(!set.length)return;
    if(pending && performance.now()-pending.at>1500)pending=null;
    const won=pending &&
      set.find(b=>b.tile.dataset.status==='Claimed' && +b.tile.dataset.weekday===pending.day &&
      b.tile.hasAttribute('aria-current') && window.PV_PROMOS.getClockDate()===pending.date);
    const cycle=set.filter(idle);
    const b=won||(cycle.length?cycle[next%cycle.length]:null);
    if(!b)return;
    if(!won)next++;
    b.won=!!won;
    if(pending)pending=null;
    if(!b.context){
      const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
      b.context=canvas.getContext('2d');
      if(!b.context)return;
      b.slot.append(canvas);
    }
    if(won)stars(b);
    b.began=performance.now();
    active=b;
    raf=requestAnimationFrame(frame);
  }
  function schedule(delay=340) {
    if(active && !visible(active))end();
    if(!entries.size || document.hidden || reduced.matches){end();return;}
    if(!active&&!wake&&[...entries.values()].some(visible))wake=setTimeout(run,pending?20:delay);
  }
  const observer=new IntersectionObserver(list=>{
    for(const e of list){
      const b=entries.get(e.target);if(b)b.visible=e.isIntersecting;
    }
    schedule();
  });
  function sync() {
    for(const el of entries.keys()){
      if(el.isConnected)continue;
      observer.unobserve(el);entries.delete(el);
    }
    for(const slot of document.querySelectorAll('.ci-grand .ci-gem')){
      if(entries.has(slot))continue;
      const image=slot.querySelector('img[data-glass-scene]');
      if(!image)continue;
      const tile=slot.closest('.ci-grand');
      if(['Missed','Unavailable'].includes(tile.dataset.status))continue;
      entries.set(slot,{slot,tile,image,visible:false});
      observer.observe(slot);
    }
    schedule();
  }
  function reset(){end();pending=null;schedule();}
  document.addEventListener('visibilitychange',reset);
  reduced.addEventListener('change',reset);
  new MutationObserver(reset).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  const watch=nodes=>[...nodes].some(n=>n.nodeType===1 && (n.matches('.ci-grand') || n.querySelector('.ci-grand')));
  new MutationObserver(rows=>{
    if(rows.some(r=>r.type==='attributes'||watch(r.addedNodes)||watch(r.removedNodes)))sync();
  }).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['inert']});
  document.addEventListener('DOMContentLoaded',sync);
  function award(day) {
    if(document.hidden||reduced.matches)return;
    end();pending={day,date:window.PV_PROMOS.getClockDate(),at:performance.now()};
  }
  return {award};
})();

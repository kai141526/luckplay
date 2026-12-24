// Motion carries a selection into the next step. No control waits for an animation.
window.PV_CONTINUITY = (() => {
  'use strict';
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const allowed=()=>!reduce.matches && !document.hidden && !!Element.prototype.animate;
  const ease='cubic-bezier(.19,.78,.22,1)';
  const queue=new Map();
  function play(node,frames,ms,delay=0) {
    if (!node || !allowed())return;
    queue.get(node)?.cancel();
    const a=node.animate(frames,{duration:ms,delay,easing:ease});
    queue.set(node,a);
    a.onfinish=a.oncancel=()=>{if(queue.get(node)===a)queue.delete(node);};
    return a;
  }
  function stop() {for (const a of queue.values())a.cancel();queue.clear();}
  reduce.addEventListener('change',stop);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});

  // A marker moves behind labels. The labels and buttons keep full size throughout.
  function slide(group,previous,current,style) {
    if (!group || !previous || !current || previous===current || !allowed())return;
    group.querySelector('.qty-marker,.vc-marker')?.remove();
    const marker=document.createElement('span');
    marker.className=style;marker.ariaHidden='true';
    Object.assign(marker.style,{
      width:current.offsetWidth+'px',height:current.offsetHeight+'px',
      left:current.offsetLeft+'px',top:current.offsetTop+'px'
    });
    group.prepend(marker);
    group.classList.add('is-moving');
    const x=previous.offsetLeft-current.offsetLeft;
    const anim=play(marker,[{transform:`translateX(${x}px)`},{transform:'translateX(0px)'}],225);
    const finish=()=>{if(marker.isConnected){group.classList.remove('is-moving');marker.remove();}};
    if (anim) anim.finished.then(finish,finish);else finish();
  }
  function pulse(node,ms=460,delay=0) {
    play(node,[{backgroundColor:'color-mix(in srgb, var(--accent-link) 14%, transparent)'},{backgroundColor:'transparent'}],ms,delay);
  }
  function pack(bar,old,next,arena) {
    if(!allowed())return;
    slide(bar,old,next,'qty-marker');
    const units=Array.from(arena?.querySelectorAll('.pvs-fan-unit')||[]);
    const mid=(units.length-1)/2;
    for(const [i,u] of units.entries()){
      const x=-.46*(u.offsetLeft+u.offsetWidth/2-(units[0].offsetLeft+units.at(-1).offsetLeft+u.offsetWidth)/2);
      play(u,[{translate:`${x}px 3px`,rotate:-(i-mid)*6+'deg'},{translate:'0 0',rotate:'0deg'}],280);
    }
  }
  function beforeCash(){
    const root=document.querySelector('#pv-modal-card .vc-cash');
    return root && {
      rail:root.querySelector('[aria-pressed="true"]')?.id,
      expanded:root.querySelector('details')?.open,
      scroll:root.closest('#pv-modal-card').scrollTop
    };
  }
  function cash(before,linked) {
    const root=document.querySelector('#pv-modal-card .vc-cash');
    if (!root) return;
    if (before) {
      if(before.expanded)root.querySelector('details')?.setAttribute('open','');
      root.closest('#pv-modal-card').scrollTop=before.scroll;
    }
    if(!allowed() || (!before && !linked)) return;
    const rail=root.querySelector('.vc-rails');
    const selected=rail?.querySelector('[aria-pressed="true"]');
    const last=before?.rail && document.getElementById(before.rail);
    if (selected && last && selected!==last) {
      slide(rail,last,selected,'vc-marker');
      play(root.querySelector('.vc-dest'),[
        {translate:(selected.offsetLeft>last.offsetLeft?8:-8)+'px 0',opacity:.68},{translate:'0 0',opacity:1}
      ],200);
    }
    if (linked) pulse(root.querySelector('.vc-linked'),820);
    pulse(root.querySelector('.vc-total strong'));
    pulse(root.querySelector('.vc-fee strong'),335);
  }
  function select(input,initial) {
    if(!input)return;
    const dock=document.querySelector('.vl .vl-dock');
    const row=input.closest('.vl-row');
    if (dock && row) {
      const rect=input.getBoundingClientRect(),dockBox=dock.getBoundingClientRect();
      if (rect.bottom>dockBox.top-8 && rect.top<dockBox.bottom) {
        window.scrollBy({top:rect.bottom-dockBox.top+16,behavior:'instant'});
      }
    }
    if (!allowed())return;
    if (initial && dock) play(dock,[{translate:'0 10px',opacity:.4},{translate:'0 0',opacity:1}],220);
    if (row && input.checked)play(row.querySelector('.vl-art'),[{translate:'0 0'},{translate:'0 -3px',offset:.36},{translate:'0 0'}],260);
    if (dock) {
      const total=dock.querySelector('.vl-tally b,.vl-boxes strong');
      pulse(total,460,initial?90:0);
      play(dock.querySelector('.vl-boxes > span'),[{rotate:'-7deg'},{rotate:'0deg'}],250);
    }
  }
  function receipt(row) {
    if(!allowed())return;
    play(row.querySelector('.vl-receipt'),[{opacity:.55,translate:'0 5px'},{opacity:1,translate:'0 0'}],215);
    play(row.querySelector('svg'),[{rotate:'-18deg',scale:.78},{rotate:'0deg',scale:1}],230);
  }
  function settle(row) {
    if (!row?.isConnected)return;
    const list=row.parentElement;
    const next=Array.from(list.children).slice(Array.from(list.children).indexOf(row)+1);
    const height=row.offsetHeight;
    row.remove();
    if (allowed()) for(const card of next) {
      if(card.getBoundingClientRect().top>innerHeight)break;
      play(card,[{translate:'0 '+height+'px'},{translate:'0 0'}],215);
    }
  }
  return {pack,beforeCash,cash,select,receipt,settle};
})();

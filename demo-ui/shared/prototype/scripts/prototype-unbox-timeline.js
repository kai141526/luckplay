// Shared pure sampling for playback and exact frame inspection. Time is in seconds.
window.PV_UNBOX_TIMELINE = (() => {
  const clamp = x => Math.min(1, Math.max(0, x));
  const progress = (a,b,t) => clamp((t-a)/(b-a));
  const smooth = x => x*x*(3-2*x);
  const ease = (a,b,t) => smooth(progress(a,b,t));
  const pulse = (a,b,c,t) => ease(a,b,t)*(1-ease(b,c,t));
  const lengths = {base:10.8, rare:11.8, epic:12.4, chase:13.5};
  function timing(tier) {
    const chase=tier==='chase';
    return {beat3:chase?8.25:7.85, flipAt:chase?10.25:9.65, rollAt:chase?11.4:10.7, length:lengths[tier]};
  }
  function fracture(t) {
    const x=Math.max(0,t-2.48)*7.1;
    return 1-(1+x)*Math.exp(-x)+.24*Math.max(0,t-2.48)*smooth(progress(2.48,2.67,t));
  }
  const quarterTurn = Math.log(.32635182233307)/Math.log((2.17-1.65)/.85);
  function pose(scale, y, z, pitch, yaw, roll) {
    const a=Math.cos(pitch),b=Math.sin(pitch),c=Math.cos(yaw),d=Math.sin(yaw),e=Math.cos(roll),f=Math.sin(roll);
    return new Float32Array([
      (e*c-f*b*d)*scale,(f*c+e*b*d)*scale,-a*d*scale,0,
      -f*a*scale,e*a*scale,b*scale,0,
      (e*d+f*b*c)*scale,(f*d-e*b*c)*scale,a*c*scale,0,0,y,z,1
    ]);
  }
  function sample(t,tier,reduced) {
    const chase=tier===3, {beat3,flipAt,rollAt}=timing(chase?'chase':'base');
    const entry=1-(1-progress(.11,1,t))**1.7, lift=ease(1,1.65,t), spin=smooth(progress(1.65,2.50,t)**quarterTurn);
    const tilt=-14*Math.PI/180*ease(1.92,2.50,t);
    const scale=(.42+.58*entry)*(1+.04*lift);
    const packMat=pose(scale,.06*lift,-7.6+5.05*entry,.095*ease(2.20,2.5,t),2*Math.PI*spin,tilt);
    const flip=ease(flipAt,rollAt,t);
    // Both lights use film time, including Turbo, scrubbing and frame drops.
    // No hint of rarity before the third beat.
    const ignition=reduced?0:pulse(2.43,2.65,3.20,t)+.86*pulse(3.42,4.08,4.47,t);
    const release=reduced?0:pulse(.32,.545,.98,flip);
    let beat=0, beatAlpha=0;
    for(const [i,start,end] of [[1,4.85,6],[2,6.35,7.5],[3,beat3,flipAt-.30]]){
      if(t>=start && t<end){beat=i;beatAlpha=ease(start,start+.17,t)*(1-ease(end-.19,end,t));}
    }
    const tension=chase ? .25*pulse(7.85,7.94,8.04,t)+.30*pulse(8.04,8.12,8.25,t) : 0;
    return {t,ignition,release,packMat,coreTilt:tilt,coreScale:1+.14*ease(2.5,4.05,t),coreAlpha:ease(2.49,2.575,t)*(1-ease(3.82,4.08,t)),
      crack:ease(2.10,2.55,t)*(1-.8*ease(2.66,3.3,t)),explode:fracture(t),glass:.035*ease(2.2,2.5,t)+.965*fracture(t),
      packLight:ease(.02,.25,t), debrisAlpha:1-ease(3.78,4.16,t),
      burstAmt:(1.42*ease(.16,1.6,t)*(1-.68*pulse(2.04,2.43,2.66,t))+.68*ignition)*(1-ease(4.0,4.53,t)),
      bloomAmt:reduced?0:pulse(3.72,4.08,4.55,t),spotAmt:ease(4.12,4.52,t)*(1-tension),
      floorGlow:.35+.65*flip,tierIdx:tier,tierMix:ease(beat3,beat3+(chase ? .22 : .77),t),
      boltAmt:reduced?0:pulse(beat3,beat3+.14,beat3+.94,t),waveT:t-beat3,
      confettiT:chase && !reduced?t-flipAt:-1,reduced,beat,beatAlpha,flip,flipAt,rollAt,beat3,
      slabAlpha:ease(4.12,4.52,t),holo:pulse(rollAt-.20,rollAt+.03,rollAt+.66,t),
      step:t<2.5?1:t<4.5?2:t<flipAt?3:4};
  }
  function amount(target,p){
    if(p>=1)return target;
    if(target<50)return Math.floor(target*(1-(1-p)**2.4)*100)/100;
    const waypoint=Math.min(target*.14,99);
    if(p>.3)return Math.floor((target-(target-waypoint)*((1-p)/.7)**2.8)*100)/100;
    const slope=1.2*(target-waypoint)/waypoint,x=p/.3;
    return Math.floor(waypoint*(.65*x*x+.35*x**((slope-1.3)/.35))*100)/100;
  }
  return {sample,amount,progress,timing};
})();

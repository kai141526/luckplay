// Local coordinates use +Y up and +Z toward the front of each object.
window.PV_GLASS_SCENES = (() => {
  const smoke = 1, glacier = 2, gold = 3, sapphire = 4, crystal = 5;
  const shape = { box: 0, disc: 1, ring: 2, ticket: 3, foil: 4, seal: 5,
    jewel: 6, ribbon: 7, gift: 8, shadow: 9, slots: 10, minted: 11, lid: 12 };
  const origin = [0, 0, 0];
  const xyz = (a, b) => a.map((n, i) => n + b[i]);
  const scale = (v, s) => v.map(n => n * s);
  const apply = (axes, v) => axes[0].map((_, i) => axes.reduce((n, axis, j) => n + axis[i] * v[j], 0));
  function rotation(angles) {
    const [x, y, z] = angles.map(a => a * Math.PI / 180);
    const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y);
    const cz = Math.cos(z), sz = Math.sin(z);
    return [[cz*cy, sz*cy, -sy], [cz*sy*sx-sz*cx, sz*sy*sx+cz*cx, cy*sx],
      [cz*sy*cx+sz*sx, sz*sy*cx-cz*sx, cy*cx]];
  }

  // Children inherit a rigid frame and a uniform scale. Each solid retains its
  // own optical exit volume, including objects nested inside a display case.
  function assembly(parts, center = origin, axes = rotation(origin), unit = 1) {
    function frame(offset, angles, factor = 1) {
      return assembly(parts, xyz(center, apply(axes, scale(offset, unit))),
        rotation(angles).map(a => apply(axes, a)), unit * factor);
    }
    function solid(kind, material, offset, half, bevel, angles = origin) {
      parts.push({ kind: shape[kind], material, center: xyz(center, apply(axes, scale(offset, unit))),
        axes: rotation(angles).map(a => apply(axes, a)), half: scale(half, unit), bevel: bevel * unit });
    }
    return { frame, solid };
  }

  // The lid and bow move on their own rigid frame. Four bevelled clasps
  // keep the silhouette readable at every quarter turn.
  function gift(g, {turn=0, open=0, lift=0}={}) {
    const body = g.frame([0,lift,0],[0,turn,0]);
    body.solid('gift',smoke,[0,0,0],[.97,.685,.97],0);
    body.solid('box',sapphire,[0,-.48,0],[.828,.062,.828],.05);
    const lid = body.frame([-.084*open,.785+.97*open,-.12*open],
      [-14*open,-12*open,7*open]);
    lid.solid('lid',glacier,[0,0,0],[1.041,.85,1.041],0);
    for (let azimuth=0; azimuth<360; azimuth+=90) {
      const face = lid.frame([0,0,0],[0,azimuth,0]);
      face.solid('box',gold,[0,-.092,1.026],[.125,.125,.032],.035,[0,0,45]);
      face.solid('jewel',sapphire,[0,-.092,1.067],[.124,.124,.038],.008);
      face.solid('jewel',crystal,[0,-.092,1.099],[.065,.065,.018],.004);
    }
    if (open>.03) {
      const s=open;
      for (const [x,y,z,r,material] of [[-.54,1.02,.36,.096,glacier],[.03,1.065,.62,.225,gold],[.48,.965,.3,.113,crystal]]){
        body.solid('jewel',material,[x*s,.3+(y-.3)*s,z*s],[r*s,r*1.52*s,r*.72*s],.003,[0,12*s,18*(1-s)]);
      }
    }
  }
  const definitions = {gift, ...window.PV_GLASS_OBJECTS,...window.PV_GLASS_SERVICE};
  const views = {
    gift:[.54,.29], parcel:[.23,.22], 'coins-s':[.28,.53], 'coins-m':[.29,.49],
    'coins-l':[.36,.46], 'step-vault':[.25,.21], 'step-open':[.14,.22], 'hero-first':[.3,.23]
  };
  function build(id, pose) {
    const parts=[];
    const rig=assembly(parts);
    definitions[id](pose?.yaw && id!=='gift' ? rig.frame(origin,[0,pose.yaw,0]) : rig,pose);
    return {parts,orbit:views[id]||[.25,.24]};
  }
  const giftField = `
float boxSDF(vec3 p,vec3 h,float r){
  vec3 q=abs(p)-h+r;
  return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;
}
// Rounded intersections give the raised bands their own polished fillets.
float band(float hull,float strip){
  vec2 q=max(vec2(hull+.018,strip+.018),0.);
  return min(max(hull,strip),-.018)+length(q);
}
vec2 nearest(vec2 a,vec2 b){return a.x<b.x?a:b;}
vec2 shell(vec3 p){
  bool lid=item.x==12;
  vec3 h=lid?vec3(.982,.151,.982):vec3(.918,.61,.918);
  float wall=boxSDF(p,h,lid?.071:.106);
  // A recessed well and a fine metallic rim catch light when the lid lifts.
  if(!lid) wall=max(wall,-boxSDF(p-vec3(0.,.145,0.),vec3(.825,.71,.825),.08));
  float strap=min(abs(p.x),abs(p.z))-.162;
  float crown=.024*(1.-pow(clamp(1.+strap/.162,0.,1.),2.));
  float wrap=band(wall-.017-crown,strap);
  if(!lid)wrap=max(wrap,p.y-.58);
  vec2 shellPart=nearest(vec2(wall,lid?4.:1.),vec2(wrap,2.));
  if(!lid && p.y>.39){
    float lip=boxSDF(p-vec3(0.,.557,0.),vec3(.925,.021,.925),.021);
    lip=max(lip,-boxSDF(p-vec3(0.,.557,0.),vec3(.83,.18,.83),.03));
    shellPart=nearest(shellPart,vec2(lip,3.));
  }
  return shellPart;
}
// Two flared, twisted ribbon loops. Each is a thin, open elliptical
// shell with a rounded rectangular cross-section across the silk's width.
vec2 bow(vec3 p){
  vec3 q=(p-vec3(0.,0.254,0.))*vec3(1.04,1.02,1.04);
  float u=dot(q.xz,vec2(.9578,-.2873));
  float w=dot(q.xz,vec2(.2873,.9578));
  float side=sign(u);
  float s=abs(u);
  float t=clamp(s/.845,0.,1.);
  float y=q.y-(.044*side+.045*sin(3.14*t))*t-w*(.30-.77*t+.17*side);
  vec2 ring=vec2(.884*s+.467*y,-.467*s+.884*y);
  ring.x-=.452;
  vec2 radii=vec2(.445,.195*(.64+.56*t));
  float k=length(ring/radii);
  float d=k*(k-1.)/max(length(ring/(radii*radii)),.001);
  float width=.084+.098*t;
  float depth=w-side*(.14*sin(t*3.14)-.046*t+.045*t*side);
  vec2 crossSection=vec2(abs(d)-.037,abs(depth)-width);
  float loop=length(max(crossSection+.012,0.))+min(max(crossSection.x,crossSection.y)+.012,0.)-.012;
  vec3 knot=vec3(u,q.y-.033,w);
  knot.y+=knot.x*.10;
  float tie=boxSDF(knot,vec3(.129,.109,.131),.065);
  vec2 result=vec2(min(loop,tie),2.);
  result=nearest(result,vec2(band(tie-.008,abs(knot.x+.008)-.057),3.));
  result.x*=.79;
  return result;
}
vec2 scene(vec3 p){
  vec2 solid=shell(p);
  if(item.x!=12)return solid;
  if(p.y>.13 && abs(p.z)<.72)return nearest(solid,bow(p));
  float bound=max(.13-p.y,abs(p.z)-.72);
  return vec2(min(solid.x,max(.006,bound)),solid.y);
}
`;
  const dot=(a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0);
  function prepare(id, pose) {
    const { parts, orbit:[yaw,pitch] }=build(id,pose);
    const right=[Math.cos(yaw),0,-Math.sin(yaw)], eye=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),right[0]*Math.cos(pitch)];
    const up=[-Math.sin(yaw)*eye[1],Math.cos(pitch),-right[0]*eye[1]], camera=eye.map(v=>v*13);
    const min=[Infinity,Infinity,Infinity], max=min.map(n=>-n), bounds=[Infinity,Infinity,-Infinity,-Infinity];
    const data=[];
    function append(part) {
      const { half, axes, center, kind, material, bevel }=part, rect=[Infinity,Infinity,-Infinity,-Infinity];
      for(let k=0;k<8;k++){
        const local=half.map((h,i)=>k & (1<<i)?h:(kind===12 && i===1?-.205:-h));
        const p=center.map((c,i)=>c+axes.reduce((sum,a,j)=>sum+a[i]*local[j],0));
        const zoom=13/(13-dot(eye,p));
        const x=dot(right,p)*zoom, y=dot(up,p)*zoom;
        rect[0]=Math.min(rect[0],x);rect[1]=Math.min(rect[1],y);
        rect[2]=Math.max(rect[2],x);rect[3]=Math.max(rect[3],y);
        p.forEach((v,i)=>{min[i]=Math.min(min[i],v);max[i]=Math.max(max[i],v);});
      }
      rect.forEach((n,i)=>{bounds[i]=(i<2?Math.min:Math.max)(bounds[i],n);});
      data.push(...center,...axes.flat(),...half,bevel,kind,material,...rect);
    }
    parts.forEach(append);
    const foot=parts.filter(p=>p.center[1]-p.half[1]<min[1]+.28);
    const groundX=foot.length?foot.reduce((v,p)=>v+p.center[0],0)/foot.length:0;
    // Floating vouchers use the showcase's neutral contact shadow.
    const floating = id === 'ticket' || id === 'parcel' || id === 'keycard' || id === 'hero-topup';
    if (!floating) {
      append({kind:9,material:0,center:id==='gift' ? [0,-.66,0] : [groundX,min[1]-.016,(min[2]+max[2])*.5],
        axes:[[1,0,0],[0,1,0],[0,0,1]],half:id==='gift'?[1.4,.002,1.4]:[(max[0]-min[0])*.49,.002,Math.max(.29,(max[2]-min[2])*.58)],bevel:0});
    }
    const [l,b,r,t]=bounds;
    // Rounded stacks and the bow leave the outer corners of their boxes empty.
    const opticalFit={delivery:1.12,ticket:1.012,'coins-s':1.17,'coins-m':1.078,'coins-l':1.11,'hero-invite':1.058};
    const frame=id==='gift'?[0,.43+.46*(pose?.open||0),4.50+1.25*(pose?.open||0)]:[(r+l)*.5,(t+b)*.5,Math.max(r-l,t-b)/(.655*(opticalFit[id]||1))];
    return { eye,right,up,camera,frame,data:new Float32Array(data),count:parts.length + (floating ? 0 : 1) };
  }
  const catalog=Object.fromEntries(Object.keys(definitions).map(id=>
    [id,[id,window.PV_PRIZE_INDEX.assets[id].alt]]));
  return { prepare, catalog, ids: Object.keys(definitions), giftField };
})();

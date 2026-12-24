// One offscreen context for every illustration, detached 2D canvas for synchronous PNG encoding.
window.PV_GLASS_GL = window.PV_GLASS_GL || (() => {
  const vertex = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 center;
  layout(location=1) in mat3 axes;
  layout(location=4) in vec4 dimensions;
  layout(location=5) in vec2 identity;
  layout(location=6) in vec4 rect;
  layout(location=7) in vec2 corner;
  uniform vec3 eye, right, up, camera, frame;
  flat out mat3 basis;
  flat out vec4 dims;
  flat out ivec2 item;
  flat out vec3 modelOrigin, worldCenter;
  out vec3 modelRay;
  void main(){
    vec2 uv=mix(rect.xy,rect.zw,corner);
    gl_Position=vec4(2.*(uv-frame.xy)/frame.z,0.,1.);
    modelOrigin=transpose(axes)*(camera-center);
    modelRay=transpose(axes)*(right*uv.x+up*uv.y-camera);
    worldCenter=center; basis=axes; dims=dimensions; item=ivec2(identity);
  }`;
  const distanceField = `
  float field(vec3 p){
    vec3 h=dims.xyz; float r=dims.w;
    if(item.x==8||item.x==12)return scene(p).x;
    if(item.x==1 || item.x==2 || item.x==11){
      float radial=length(p.xy);
      float side=item.x==2?max(radial-h.x,h.x-2.*r-radial):radial-h.x;
      if(item.x==11 && side>-.06*h.x){
        float reeds=.5+.5*cos(atan(p.y,p.x)*72.);
        side+=.008*h.x*reeds*(1.-smoothstep(.42,.91,abs(p.z)/h.z));
      }
      vec2 d=vec2(side,abs(p.z)-h.z)+r;
      return length(max(d,0.))+min(max(d.x,d.y),0.)-r;
    }
    if(item.x==3){
      float cut=length(vec2(abs(p.x)-h.x,p.y))-.245*h.y/.66;
      vec2 q=vec2(boxSDF(p,h,r),-cut)+.052;
      return length(max(q,0.))+min(max(q.x,q.y),0.)-.052;
    }
    if(item.x==4){
      vec2 uv=clamp(p.xy/h.xy,-1.,1.);
      float crimp=.37*pow(abs(uv.y),3.)+.31*pow(abs(uv.x),3.);
      h.z*=1.-crimp;
    }
    if(item.x==5)h.z*=.82+.18*cos(p.x/h.x*56.);
    if(item.x==6){
      // Octahedral jewel, cut into a broad table and four sloped facets.
      float cut=(dot(abs(p)/h,vec3(1.,.94,.52))-1.)/length(vec3(1.,.94,.52)/h);
      return max(cut,abs(p.z)-h.z);
    }
    if(item.x==7){
      float t=clamp(p.x/h.x,-1.,1.);
      // The sweep returns behind the packs at both tips. Its broad face
      // turns edge-on as it wraps around the hubs of the medallions.
      p.y-=h.y*(.57*t*t+.31*sin(t*4.1)-.25);
      p.z-=h.z*(.82*cos(t*3.14)-.04);
      float twist=.32+.97*t, c=cos(twist), s=sin(twist);
      p.yz=mat2(c,-s,s,c)*p.yz;
      float width=h.y*(.24+.055*cos(t*3.14));
      float surface=boxSDF(p,vec3(h.x,width,h.z*.053),r*.54);
      return max(surface,abs(p.x)-h.x+.70*max(0.,width-abs(p.y)))*.63;
    }
    if(item.x==10){
      // Fifteen recessed dividers across the collector parcel.
      float pitch=2.*h.x/15.;
      p.x=mod(p.x+h.x,pitch)-pitch*.5;
      h.x=pitch*.29;
    }
    return boxSDF(p,h,r);
  }
  vec3 normalAt(vec3 p){
    vec2 e=vec2(.00065,-.00065);
    return normalize(e.xyy*field(p+e.xyy)+e.yyx*field(p+e.yyx)+
                     e.yxy*field(p+e.yxy)+e.xxx*field(p+e.xxx));
  }`;
  const softboxes = `float windowPanel(vec3 r,vec3 aim,vec2 size,float tilt,float feather){
  vec3 n=normalize(aim),x=normalize(cross(vec3(0,1,0),n)),y=cross(n,x);
  vec2 uv=vec2(dot(r,x),dot(r,y))/max(.04,dot(r,n));
  uv=mat2(cos(tilt),-sin(tilt),sin(tilt),cos(tilt))*uv;
  vec2 edge=abs(uv)-size;
  return (1.-smoothstep(-feather,feather,max(edge.x,edge.y)))*step(.0,dot(n,r));
}
vec3 studio(vec3 r){
  vec3 sky=mix(vec3(.009,.011,.018),vec3(.19,.21,.26),smoothstep(.05,1.,r.y));
  // Large diffusion scrims have a hot leading edge and long falloff.
  float scrim=windowPanel(r,vec3(-.62,.05,1.),vec2(.48,.90),-.34,.17);
  sky+=vec3(.65,.72,.83)*scrim*(.12+.88*smoothstep(-.42,.08,r.x));
  sky+=vec3(.34,.38,.50)*windowPanel(r,vec3(-.36,-.13,-1.),vec2(.6,.39),-.35,.18);
  sky+=vec3(.8,.82,.88)*windowPanel(r,vec3(.28,.98,-.83),vec2(.72,.25),.24,.05);
  float diagonal=windowPanel(r,vec3(-.58,-.13,1.),vec2(.40,.20),-.66,.15);
  sky+=vec3(.43,.48,.59)*diagonal;
  sky+=vec3(1.12,1.14,1.20)*windowPanel(r,vec3(.73,-.20,-1.),vec2(.087,.79),-.36,.052);
  sky+=vec3(4.6,4.9,5.5)*windowPanel(r,vec3(-.72,1.,.72),vec2(.67,.17),-.27,.025);
  sky+=vec3(3.2,3.5,4.1)*windowPanel(r,vec3(.95,.19,-.40),vec2(.094,.91),-.11,.018);
  sky+=vec3(1.9,2.3,3.2)*windowPanel(r,vec3(-.83,-.06,-.48),vec2(.17,.85),.19,.045);
  sky+=vec3(2.5,2.36,2.15)*windowPanel(r,vec3(.12,.55,1.),vec2(.82,.042),.28,.014);
  // Paired light strips are reflected on the front and refracted at the rear.
  sky+=vec3(2.45,2.67,2.95)*windowPanel(r,vec3(-.54,-.25,1.),vec2(.029,.95),.62,.052);
  sky+=vec3(1.9,2.1,2.4)*windowPanel(r,vec3(-.38,-.29,1.),vec2(.01,.79),.62,.018);
  sky+=vec3(2.7,2.96,3.35)*windowPanel(r,vec3(-.32,.12,-1.),vec2(.074,.78),-.44,.046);
  sky+=vec3(3.4,3.9,4.3)*windowPanel(r,vec3(.75,-.33,-.89),vec2(.7,.036),.55,.028);
  return sky;
}
`;
  const fragment = `#version 300 es
  precision highp float;
  flat in mat3 basis; flat in vec4 dims; flat in ivec2 item;
  flat in vec3 modelOrigin, worldCenter; in vec3 modelRay;
  uniform vec3 eye; uniform float lightTheme; uniform samplerCube room;
  uniform vec2 prizeLight;
  out vec4 frag;
  const vec3 luma=vec3(.2126,.7152,.0722);
  vec3 studio(vec3 ray){
    vec3 s=texture(room,ray).rgb;
    vec3 radiance=s*s*9.;
    return mix(vec3(dot(radiance,luma)),radiance,.22);
  }
  vec3 displayColor(vec3 light){return pow(1.-exp(-light*1.46),vec3(1./2.2));}
  // Inverse of the studio display curve: a CSS swatch under unit illumination.
  vec3 pigment(vec3 rgb){return -log(1.-pow(rgb/255.,vec3(2.2)))/1.46;}
  ` + window.PV_GLASS_SCENES.giftField + distanceField + `
  ` + window.PV_GLASS_OPTICS + `
  void main(){
    vec3 rd=normalize(modelRay), lo=-dims.xyz, hi=dims.xyz;
    if(item.x==12)lo.y=-.205;
    vec3 a=(lo-modelOrigin)/rd, b=(hi-modelOrigin)/rd;
    vec3 nearT=min(a,b),farT=max(a,b);
    float t=max(nearT.x,max(nearT.y,nearT.z)),end=min(farT.x,min(farT.y,farT.z));
    if(t>end)discard;
    vec3 p=modelOrigin+rd*t;
    if(item.x==9){
      float d=length(p.xz/dims.xz);
      float opacity=.25*(1.-smoothstep(.22,1.,d));
      if(opacity<.001)discard;
      frag=vec4(mix(vec3(.007,.013,.023),vec3(.13,.17,.26),lightTheme)*opacity,opacity);
    }else{
      bool hit=false;
      for(int i=0;i<80;i++){
        p=modelOrigin+rd*t; float d=field(p);
        if(d<.0009){hit=true;break;}
        t+=d*.94;
        if(t>end+.0002)break;
      }
      if(!hit)discard;
      int material=(item.x==8||item.x==12)?int(scene(p).y):item.y;
      vec3 normal=normalAt(p);
      vec3 color=shade(p,normal,rd,material);
      // One travelling softbox for a featured prize. Normal-dependent separation
      // keeps the cyan and warm edges on the bevel and out of the text around it.
      if(prizeLight.x>=0.){
        vec2 uv=gl_FragCoord.xy/prizeLight.y;
        float curve=dot(basis*normal,vec3(.041,-.017,.0));
        float band=uv.x-.22*(uv.y-.5)+curve-mix(-.18,1.18,prizeLight.x);
        float rim=pow(1.-clamp(abs(dot(normal,rd)),0.,1.),1.7);
        vec3 delta=(vec3(band)+vec3(-.018,.0,.022)*(1.+rim)) * 24.;
        vec3 caustic=exp(-delta*delta)*vec3(1.,.94,1.);
        float glow=exp(-45.*band*band);
        color+=(caustic*(.32+rim*.20)+vec3(1.,.85,.47)*glow*.21)*(1.14-.5*color);
      }
      frag=vec4(color,1.);
    }
    gl_FragDepth=.5-dot(eye,worldCenter+basis*p)*.065;
  }`;
  function program(gl, vert, frag) {
    const prog=gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER,vert],[gl.FRAGMENT_SHADER,frag]]) {
      const shader=gl.createShader(kind);
      gl.shaderSource(shader,source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(prog,shader); gl.deleteShader(shader);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    return prog;
  }

  // Bake the reference studio once. Each refracted ray then costs one cubemap lookup.
  function studioMap(gl) {
    const prog=program(gl,`#version 300 es
      out vec2 uv; void main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;gl_Position=vec4(uv,0,1);}`,
      `#version 300 es
      precision highp float; in vec2 uv; uniform int face; out vec4 color;
      `+softboxes+`void main(){float x=uv.x,y=uv.y;
      vec3 r=face==0?vec3(1,-y,-x):face==1?vec3(-1,-y,x):face==2?vec3(x,1,y):
             face==3?vec3(x,-1,-y):face==4?vec3(x,-y,1):vec3(-x,-y,-1);
      color=vec4(sqrt(studio(normalize(r))/9.),1.);}`);
    const tex=gl.createTexture(), fbo=gl.createFramebuffer(), side=256;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP,tex);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP,1,gl.RGBA8,side,side);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo); gl.viewport(0,0,side,side);
    const face=gl.getUniformLocation(prog,'face');
    for (let i=0;i<6;i++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_CUBE_MAP_POSITIVE_X+i,tex,0);
      gl.uniform1i(face,i); gl.drawArrays(gl.TRIANGLES,0,3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null); gl.deleteFramebuffer(fbo); gl.deleteProgram(prog);
  }
  const prepared=new Map(), cache=new Map();
  let renderer;
  function createRenderer() {
    const surface=typeof OffscreenCanvas==='function' ? new OffscreenCanvas(1,1) : document.createElement('canvas');
    const gl=surface.getContext('webgl2',{alpha:true,premultipliedAlpha:true,depth:true,antialias:false,preserveDrawingBuffer:true});
    if (!gl) return null;
    surface.addEventListener('webglcontextlost',event=>{event.preventDefault(); renderer=null;});
    surface.addEventListener('webglcontextrestored',()=>{renderer=undefined;cache.clear();refreshTheme();});
    studioMap(gl);
    const prog=program(gl,vertex,fragment), buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    let offset=0;
    [3,3,3,3,4,2,4].forEach((width,i)=>{
      gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,width,gl.FLOAT,false,88,offset);
      gl.vertexAttribDivisor(i,1);offset+=width*4;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(7);gl.vertexAttribPointer(7,2,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    const uniforms=Object.fromEntries(['eye','right','up','camera','frame','lightTheme','prizeLight'].map(k=>[k,gl.getUniformLocation(prog,k)]));
    gl.enable(gl.DEPTH_TEST);
    const png=document.createElement('canvas'), ctx=png.getContext('2d');
    return (id,theme,size,pose,target)=>{
      if(gl.isContextLost())return null;
      if(!pose && !prepared.has(id))prepared.set(id,prepare(id));
      const scene=pose?prepare(id,pose):prepared.get(id);
      // A 2×2 subpixel grid per output pixel. A half-size linear resolve
      // averages the four premultiplied samples, including the shadow.
      const samples=target?size:size*2;
      if(surface.width!==samples||surface.height!==samples){surface.width=samples;surface.height=samples;}
      gl.viewport(0,0,samples,samples);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      for(const key of ['eye','right','up','camera','frame'])gl.uniform3fv(uniforms[key],scene[key]);
      gl.uniform2f(uniforms.prizeLight,pose?.sweep??-1,samples);
      gl.uniform1f(uniforms.lightTheme,theme==='light'?1:0);
      gl.bufferData(gl.ARRAY_BUFFER,scene.data,gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,scene.count);
      if(target) {
        target.clearRect(0,0,size,size);
        target.drawImage(surface,0,0,size,size);
        return !gl.isContextLost();
      }
      png.width=png.height=size;ctx.drawImage(surface,0,0,size,size);
      return gl.isContextLost()?null:png.toDataURL('image/png');
    };
  }
  const { catalog, prepare } = window.PV_GLASS_SCENES;
  const {types,assets}=window.PV_PRIZE_INDEX;
  const currentTheme=()=>document.documentElement.dataset.theme==='light'?'light':'dark';
  function fallback(id,theme) { return './assets/prize-3d/'+assets[id][theme]; }
  function renderPose(id,theme,size,pose,ctx) {
    if(!Object.hasOwn(catalog,id))return null;
    try {
      if(renderer===undefined)renderer=createRenderer();
      return renderer?.(id,theme,size,pose,ctx);
    } catch(error) {
      renderer=null;
      console.warn('Glass motion unavailable.',error.message);
      return null;
    }
  }
  function renderDataUrl(id, theme=currentTheme(), sizePx=256) {
    if(!Object.hasOwn(catalog,id))id='gift';
    const size=Math.max(1,Math.min(1536,Math.round(Number(sizePx)||256)));
    const mode=theme==='light'?'light':'dark', key=[id,mode,size].join('/');
    if(cache.has(key))return cache.get(key);
    try {
      if(renderer===undefined)renderer=createRenderer();
      const url=renderer?.(id,mode,size);
      if(url){cache.set(key,url);return url;}
    } catch(error) {
      renderer=null;
      console.warn('Glass illustration renderer unavailable.',error.message);
    }
    return fallback(id,mode);
  }
  function imageHtml(type, options={}) {
    let id=Object.hasOwn(types,type)?types[type]:null;
    if(type==='CREDITS'){
      const tiers=window.PV_PRIZE_INDEX.types.CREDITS, value=Number(options.valueRM)||0;
      id=value>=tiers.largeFromRM?tiers.tiers.L:value>=tiers.mediumFromRM?tiers.tiers.M:tiers.tiers.S;
    }
    if(type==='TOPUP_BONUS' && options.large)id=types.TOPUP_BONUS_HERO;
    if(type==='FREE_PULL' && options.packId) {
      const cover=window.PV_PRIZE?.coverImage(options);
      if(cover)return cover;
    }
    if(!id)id='gift';
    const size = id.startsWith('step-') ? 384 : (id.startsWith('hero-') || options.large ? 512 : 256);
    const src=options.still?fallback(id,currentTheme()):renderDataUrl(id,currentTheme(),size);
    return `<img class="reward-art is-glass-gl" data-glass-scene="${id}" data-glass-size="${size}" src="${src}" alt="${options.decorative?'':window.PV_DATA.esc(catalog[id][1])}" width="${size/2}" height="${size/2}" decoding="sync">`;
  }
  function renderHowStep(kind) {
    const id={packs:'step-open',reveal:'step-reveal',vault:'step-vault'}[kind];
    if(!Object.hasOwn(catalog,id))return '';
    const src=renderDataUrl(id,currentTheme(),384);
    return `<div class="std-visual-stage is-glass-stage"><img class="std-glass-art" data-glass-scene="${id}" data-glass-size="384" src="${src}" alt="" width="192" height="192" decoding="sync"></div>`;
  }
  function refreshTheme() {
    const theme=currentTheme();
    for(const img of document.querySelectorAll('img[data-glass-scene]')){
      const src=renderDataUrl(img.dataset.glassScene,theme,img.dataset.glassSize);
      if(img.getAttribute('src')!==src)img.src=src;
    }
  }
  new MutationObserver(refreshTheme).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  return {renderDataUrl,imageHtml,renderHowStep,refreshTheme,renderPose,fallback};
})();

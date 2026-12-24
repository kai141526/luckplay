// All dimensions are relative to a 600 x 1000 physical sample. The inner art is always 5:7.
// The thumbnails are pre-rendered with this same shader, without flattening any card art into the shell.
window.PV_HOLDER = (function () {
  'use strict';
  const profiles = {
    // bevel radius, window left/top, label left/top/height, optical model
    PSA: [19,69,269,41.5,39.8,152.24,0],
    BGS: [10,69,231,38,40,124,1],
    CGC: [26,62,286,47,46,192,2],
    SGC: [15,84,264,88,70,133,3],
    TAG: [29,62,258,51,51,180,4],
    ARS: [31,76,84,89,783,137,5],
    OTHER: [22,60,265,61,54,145,6]
  };
  const vertex = `#version 300 es
  void main(){
    vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(p*2.-1.,0.,1.);
  }`;
  const fragment = `#version 300 es
  precision highp float;
  uniform vec2 sizePx,point;
  uniform vec4 tray,plate;
  uniform int model;
  out vec4 color;
  float rnd(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float tex(vec2 p){
    vec2 a=floor(p),b=fract(p);b=b*b*(3.-2.*b);
    return mix(mix(rnd(a),rnd(a+vec2(1,0)),b.x),mix(rnd(a+vec2(0,1)),rnd(a+vec2(1)),b.x),b.y)-.5;
  }
  float rect(vec2 v, vec2 b, float r){
    vec2 q=abs(v)-b+vec2(r);
    return length(max(q,vec2(0)))+min(max(q.x,q.y),0.)-r;
  }
  float line(float d,float center,float w){float z=(d-center)/w;return exp(-z*z);}
  float inside(float d){return 1.-smoothstep(-.75,.75,d);}
  float edge(float d,float w){
    return .18*line(d,-1.,w*1.35)-.34*line(d,1.,w)+.31*line(d,2.3,w*.61);
  }
  void main(){
    vec2 p=vec2(gl_FragCoord.x, sizePx.y-gl_FragCoord.y)*vec2(600.,1000.)/sizePx;
    vec2 c=p-vec2(300,500);
    float left=tray.x, y=tray.y, wid=600.-left*2., height=wid*1.4;
    float radius=tray.w;
    vec2 a=p-vec2(300.,y+height*.5);
    vec2 b=p-vec2(300.,plate.y+plate.z*.5);
    vec2 cardBox=vec2(wid,height)*.5,tagBox=vec2(300.-plate.x,plate.z*.5);
    float d=-rect(c,vec2(299.5,499.5),radius);
    if(d<-.8){color=vec4(0);return;}
    float alpha=smoothstep(-.6,.7,d);
    float art=rect(a,cardBox,16.);
    float lab=rect(b,tagBox,model==5?5.:2.);
    float grain=rnd(floor(p*1.85))-.5;
    float fleck=tex(p*.51), soft=tex(p*.052), paper=tex(p*.012);
    float dir=c.x*.92+c.y*.34;
    float band=sin(.014*p.y+.006*p.x)*.3+tex(c*.008)*.72;
    float l=point.x*146.+point.y*36.;
    float angle=point.x*.13+point.y*.1;
    float key=line(dir+angle*c.y,204.-l,82.)+.50*line(dir+angle*c.y,98.-l,21.);
    float fill=line(c.x*.87-c.y*.31,-373.+point.y*162.,140.);
    float side=step(300.-abs(c.x),500.-abs(c.y));
    vec2 n=normalize(c-clamp(c,-vec2(300,500)+radius+1.,vec2(300,500)-radius-1.)+vec2(.0001));
    float L=dot(n,normalize(vec2(-.7,-1.)+point*.4));
    float spec=.5+.5*cos(5.*atan(n.y,n.x)+.01*p.y-1.3+point.x+point.y);
    float matte=model==0?.287:model==1?.135:model==2?.078:model==3?.096:model==4?.20:model==5?.09:.245;
    float light=matte+.031*band+.018*paper+.10*key+.06*fill+.022*soft;
    float opacity=model==3?.997:model==4?.49:model==0?.93:.973;
    float fog=.035;
    // A raised outside lip, a recessed water-clear strip and an inner weld.
    float seam=model==5?37.:model==1?25.:model==4?23.:model==3?20.:model==2?33.:26.;
    float walls=1.-smoothstep(seam-1.,seam+1.5,d);
    float longAxis=mix(p.x,p.y,side);
    float ripples=.34*sin(longAxis*.051+.78)+.25*sin(longAxis*.014+2.)+.31*tex(vec2(longAxis*.034,8.));
    float fr=clamp(.68+.19*L+.3*ripples+.17*spec+.12*key,.15,1.2);
    float z=d+grain*.46+soft*.59+fleck*.28;
    float lip=.37+.135*L+.096*spec+.085*ripples+
      .20*line(z,2.95,1.4)-.27*line(z,6.8,1.15)+.35*line(z,8.4,1.24)-
      .16*line(z,10.8,1.43)+.18*line(z,12.6,1.04)+.19*line(z,seam-5.,1.46)-
      .22*line(z,seam-3.1,1.26)+.32*line(z,seam-1.5,.84);
    lip*=fr+.29;
    lip+=.11*key+.05*fill+.025*soft+.024*tex(vec2(z*1.74,longAxis*.013));
    if(model==5||model==2)lip+=.107+.19*line(z,15.,1.45)-.19*line(z,18.3,2.6)+.27*line(z,24.,1.15);
    if(model==0)lip=lip*.72-.035+grain*.103;
    if(model==1||model==2||model==3||model==5)lip=lip*.62-.035+grain*.025;
    if(model==4)lip=lip*.76;
    light=mix(light,lip,walls);
    opacity=mix(opacity,.93,walls);
    float spread=rect(c,vec2(300,500)-seam,max(radius-9.,5.));
    light+=.92*edge(spread,1.4)*fr+.023*line(spread,-6.,4.);
    light-=.16*line(z,0.,1.94);
    // The object is lit by two softboxes. Thin secondary paths produce edge dispersion.
    float corona=.33*line(z,4.2,1.68)+.48*line(z,seam-4.2,2.6);
    light+=corona*(spec*.4+key*.55+fill*.6+abs(L)*.19);
    fog+=walls*.074;
    if(model==0){
      float well=rect(a,cardBox+vec2(9.,8.),2.5);
      float tag=rect(b,tagBox+vec2(5.,4.),3.);
      light+=.094*line(well,12.,14.)+edge(well,1.86)*fr;
      light-=.22*inside(well);
      float bead=rect(vec2(a.x,abs(a.y)-cardBox.y-4.),vec2(wid*.438,1.7),1.6);
      light+=edge(bead,1.12)*.68+.18*inside(bead);
      float grip=rect(vec2(abs(a.x)-cardBox.x-5.,a.y),vec2(2.8,height*.455),2.);
      light+=edge(grip,1.78)*.64;
      light+=.106*line(tag,3.,8.)+edge(tag,1.32)*fr;
      if(d>20.){
        float row=p.y-214.+grain*.43;
        light+=.21*line(row,-6.,1.55)-.28*line(row,-2.5,1.5)+.32*line(row,3.,1.68)
          -.12*line(row,7.,1.68)+.18*line(row,10.,1.16);
        light+=.12*line(abs(c.x),0.,6.)*line(row,0.,9.);
      }
      fog+=.088;
    }
    if(model==1){
      // Inner sleeve with raised rails, not a second concentric colour border.
      float sleeve=rect(a+vec2(0,5.),cardBox+vec2(20.,29.),2.5);
      light+=.063*inside(sleeve)+edge(sleeve,1.54)*fr;
      float rail=min(rect(vec2(a.x,abs(a.y)-cardBox.y-12.),vec2(wid*.403,3.6),3.1),
                  rect(vec2(abs(a.x)-cardBox.x-11.,a.y),vec2(3.6,height*.43),3.1));
      light+=edge(rail,1.1)*fr+.125*inside(rail)+.11*line(rail,-3.,1.35);
      light+=.145*line(p.y,plate.y+plate.z+3.,1.65)*inside(abs(c.x)-tagBox.x);
      opacity-=.12*inside(sleeve);
    }
    if(model==2||model==4||model==6){
      vec2 gap=model==2?vec2(6.,7.):vec2(4.,4.);
      float seat=rect(a,cardBox+gap,9.);
      float edgeX=inside(abs(a.y)-cardBox.y*.85);
      float edgeY=inside(abs(a.x)-cardBox.x*.84);
      float clips=max(edgeX,edgeY);
      light+=clips*(edge(seat,1.5)*fr+.18*line(seat,3.,2.3));
      if(model==2){
        light+=edge(rect(b,tagBox+4.,4.),1.35)*fr;
        light+=.14*line(p.y,245.,2.4)*inside(abs(c.x)-256.);
        float spark=line(abs(a.x),cardBox.x-13.,9.)*line(abs(a.y),cardBox.y+6.,4.);
        light+=spark*.55;
      }
    }
    if(model==3)light+=.045*line(art,2.,2.)+.13*line(lab,1.,.9);
    if(model==5){
      light+=edge(rect(a,cardBox+vec2(2.),2.),1.5)*.83;
      light+=.16*line(lab,1.,1.5)-.092*line(lab,3.,1.72);
    }
    // Soft ledge shadows, gate marks and tiny imperfections on polished clear acrylic.
    light-=.155*line(art,1.7,5.5)+.084*line(lab,1.,4.8)*float(model!=4);
    light+=.19*line(abs(c.y),494.,2.45)*inside(abs(c.x)-10.);
    light+=.10*line(abs(c.x),298.,1.3)*line(fract(p.y*.007)-.5,0.,.017);
    light+=fog*(grain*.9+fleck*.52)+.016*tex(vec2(p.x*.1,p.y*.94));
    vec3 tint=model==0?vec3(.926,.95,1.103):model==5?vec3(.985,.995,1.04):vec3(.963,.995,1.045);
    vec3 rgb=clamp(light*tint,vec3(.017),vec3(.997));
    float rgbShift=corona*(.44+.51*key);
    rgb+=vec3(.096,-.016,-.087)*rgbShift*sin(z*1.92+point.y*2.);
    float behind=inside(art-1.);
    // A small seat under the print also accommodates the 3:4 cuts found in old samples.
    vec3 recess=tint*(matte*.63+.11*key+.03*fill+.037*band+.083*(grain+fleck*.4));
    rgb=mix(rgb,recess,behind);
    opacity=mix(opacity,.82,behind);
    color=vec4(rgb,alpha*opacity);
  }`;

  function profile(grade) {
    const key = String(grade?.entity || '').toUpperCase();
    return Object.hasOwn(profiles, key) ? key : 'OTHER';
  }
  function geometry(grade,back=false) {
    const key = profile(grade);
    const [r,x,y,l,t,h] = profiles[key];
    const pc = (size,max) => (100 * size / max).toFixed(4) + '%';
    const vars = [
      ['rx',pc(r,600)],['ry',pc(r,1000)],['x',pc(x,600)],['y',pc(y,1000)],
      ['lx',pc(l,600)],['lr',key==='PSA'?pc(1200-83-1028,1200):pc(l,600)],['ly',key==='PSA'?pc(80,2010):pc(t,1000)],['lh',key==='PSA'?pc(306,2010):pc(h,1000)]
    ];
    const photo=grade.variant;
    if(photo)vars.push(['photo',1]);
    const extra=photo ? ';'+window.PV_HOLDER_PHOTO.region(grade,back) : '';
    const marker=photo ? ` data-photo="${photo}"` : '';
    return `data-holder="${key}"${marker} style="${vars.map(([k,v])=>'--case-'+k+':'+v).join(';')}${extra}"`;
  }
  function material(grade,back=false) {
    if(grade.variant)return window.PV_HOLDER_PHOTO.plate(grade,back)+'<span class="lp-specular" aria-hidden="true"></span>';
    const name = profile(grade).toLowerCase();
    const url = './assets/holders/' + name + '.webp';
    return `<img class="lp-surface" src="${url}" alt="" draggable="false" aria-hidden="true"><span class="lp-specular" aria-hidden="true"></span>`;
  }

  function makeRenderer(canvas) {
    const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,antialias:false,depth:false,
      stencil:false,preserveDrawingBuffer:true,powerPreference:'low-power'});
    if(!gl)return null;
    const program=gl.createProgram();
    function attach(type,src) {
      const shader=gl.createShader(type);
      gl.shaderSource(shader,src);gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER,vertex);
    attach(gl.FRAGMENT_SHADER,fragment);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    const loc=name=>gl.getUniformLocation(program,name);
    const [tray,plate,model,pointer,size]=['tray','plate','model','point','sizePx'].map(loc);
    return function draw(key,x=0,y=0) {
      if(gl.isContextLost())return false;
      const [r,cx,cy,l,t,h,m]=profiles[key] || profiles.OTHER;
      gl.viewport(0,0,canvas.width,canvas.height);gl.useProgram(program);
      gl.uniform4f(tray,cx,cy,0,r);gl.uniform4f(plate,l,t,h,0);gl.uniform1i(model,m);
      gl.uniform2f(pointer,x,y);gl.uniform2f(size,canvas.width,canvas.height);
      gl.drawArrays(gl.TRIANGLES,0,3);
      return !gl.isContextLost();
    };
  }

  // One shared surface for the single active viewer. A static texture remains underneath on context loss.
  let canvas,render,active,scheduled=0,pending,failed=false;
  function release() {
    if(scheduled) cancelAnimationFrame(scheduled);
    scheduled=0;pending=active=null;
    canvas?.remove();
  }
  function update() {
    scheduled=0;
    if(!pending||document.hidden||!pending.host.isConnected||failed)return;
    const {host,x,y}=pending;
    const shell=host.closest('[data-holder]');
    if(!shell||!host.offsetWidth||!host.offsetHeight)return;
    if(!canvas){
      canvas=document.createElement('canvas');
      canvas.className='lp-surface lp-surface-live';
      canvas.setAttribute('aria-hidden','true');
      canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();release();render=null;});
      canvas.addEventListener('webglcontextrestored',()=>{failed=false;});
    }
    try {
      const width=Math.max(240,Math.min(660,Math.round(host.offsetWidth*Math.max(1.6,devicePixelRatio))));
      if(canvas.width!==width){canvas.width=width;canvas.height=Math.round(width*5/3);}
      if(!render)render=makeRenderer(canvas);
      if(!render){failed=true;return;}
      if(!render(shell.dataset.holder,x,y)){release();return;}
      if(active!==host){
        active=host;host.appendChild(canvas);
      }
    } catch (error) {
      failed=true;release();
    }
  }
  function light(rig,x,y) {
    const visible=rig.querySelector('.is-reversed .lp-back')||rig.querySelector('.lp-case:not(.lp-back)');
    if(visible?.classList.contains('is-whole-scan'))return release();
    const host=visible?.hasAttribute('data-holder') ? visible.querySelector('.lp-glass') : null;
    if(!host || !rig.closest('.vi-inspect,[data-holder-lab]'))return;
    pending={host,x,y};
    if(!scheduled) scheduled=requestAnimationFrame(update);
  }
  const quiet=window.matchMedia('(prefers-reduced-motion: reduce)');
  quiet.addEventListener('change',release);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)release()});
  window.addEventListener('pagehide',release);
  return { geometry, material, light, release, makeRenderer, keys:Object.keys(profiles) };
})();

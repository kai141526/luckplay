// V10.9.5 · one GPU scene per theater, shared by every card in the order.
window.PV_UNBOX_GL = (() => {
  'use strict';
  const clamp = x => Math.max(0, Math.min(1, x));
  function seeded() {
    let n = 0x5041434b;
    return () => { n = (Math.imul(1664525, n) + 1013904223) >>> 0; return n / 4294967296; };
  }
  const unit = v => v.map(x => x / (Math.hypot(...v) || 1));
  function faceNormal(a, b, c) {
    const [x,y,z] = b.map((v,i) => v-a[i]), [u,v,w] = c.map((n,i) => n-a[i]);
    return unit([y*w-z*v, z*u-x*w, x*v-y*u]);
  }
  // Intersect the pouch with each site's perpendicular bisectors. Neighbours share
  // the same boundary in object space, including after bending the foil surface.
  function cut(poly, nx, ny, mid) {
    const out = [];
    poly.forEach((p,i) => {
      const q = poly[(i+1)%poly.length], a = p[0]*nx+p[1]*ny-mid, b = q[0]*nx+q[1]*ny-mid;
      if (a <= 0) out.push(p);
      if ((a <= 0) !== (b <= 0)) out.push(p.map((n,j) => n+(q[j]-n)*a/(a-b)));
    });
    return out;
  }
  function foilMesh(rng) {
    const out = [], sites = Array.from({length:44}, (_,i) =>
      [((i%4+.15+.7*rng())/4-.5)*.84, ((Math.floor(i/4)+.1+.8*rng())/11-.5)*1.22]);
    function skin([x,y], sign, inset) {
      const bulge = Math.max(0,1-(x/.42)**2)*Math.max(0,1-(y/.61)**2);
      const z = Math.max(0.0015, 0.0065 + 0.044 * bulge - (inset || 0));
      return [x*(.94+.06*(y/.61)**4), y, sign*z];
    }
    for (const site of sites) {
      let poly = [[-.42,-.61],[.42,-.61],[.42,.61],[-.42,.61]];
      for (const s of sites) {
        if (s === site) continue;
        const nx=s[0]-site[0], ny=s[1]-site[1];
        poly=cut(poly,nx,ny,(nx*(site[0]+s[0])+ny*(site[1]+s[1]))/2);
      }
      const center=[0,1].map(j => poly.reduce((v,p) => v+p[j],0)/poly.length);
      const dir=unit([center[0],center[1]]);
      // Separate paper-thin front & back foil flakes (hollow pouch, NOT solid bricks!)
      for (const sign of [1, -1]) {
        const speed=.55+rng()*1.75;
        const motion=[...center, dir[0]*speed, dir[1]*speed, sign*(0.32+rng()*0.95),
          ...unit([rng()-.5,rng()-.5,rng()-.5]), (rng()-.5)*9.8];
        const pushVert = (p, inset, norm, edge, isBackSide) => {
          const xyz=skin(p, sign, inset), uv=[.5+xyz[0]/.84*.95,.5-xyz[1]/1.22*.94];
          out.push(...xyz,...norm,...uv,...motion, isBackSide ? -edge - 0.0001 : edge);
        };
        poly.forEach((a,i) => {
          const b=poly[(i+1)%poly.length], dx=b[0]-a[0], dy=b[1]-a[1];
          const distance=Math.abs(dx*(center[1]-a[1])-dy*(center[0]-a[0]))/(Math.hypot(dx,dy)||1);
          const nOut = p => unit([p[0]*.36, p[1]*.19, sign]);
          const nIn = p => unit([-p[0]*.36, -p[1]*.19, -sign]);
          // Outer printed foil surface
          for (const p of [center,a,b]) pushVert(p, 0, nOut(p), p===center?distance:0, false);
          // Inner satin-silver aluminum lining (wafer-thin 0.0022 film!)
          for (const p of [center,b,a]) pushVert(p, 0.0022, nIn(p), p===center?distance:0, true);
          // Outer perimeter heat-seal crimp connects front & back only at pouch edge (|x|>=0.415 or |y|>=0.605)
          const onRim = (Math.abs(a[0])>.414 && Math.abs(b[0])>.414) || (Math.abs(a[1])>.604 && Math.abs(b[1])>.604);
          if (onRim && sign === 1) {
            const rn = unit([dy,-dx,0]);
            for (const [p, sgn] of [[a,1],[b,1],[a,-1],[a,-1],[b,1],[b,-1]]) {
              const xyz=skin(p, sgn, 0), uv=[.5+xyz[0]/.84*.95,.5-xyz[1]/1.22*.94];
              out.push(...xyz,...rn,...uv,...motion, 0);
            }
          }
        });
      }
    }
    return out;
  }
  function gems(rng) {
    const out=[];
    for (let i=0;i<36;i++) {
      const angle=(i+rng())*2*Math.PI/36, x=Math.cos(angle),y=Math.sin(angle);
      const width=.014+.034*rng(), height=width*(1.5+rng()*1.9), thin=width*.14, speed=.60+rng()*2.25;
      const motion=[x*.34,y*.50,.01,x*speed,y*speed,(rng()-.44)*1.9,
        ...unit([rng()-.5,rng()-.5,rng()-.5]),(rng()-.5)*12.];
      const ring=[[-width,0,0],[0,0,thin],[width*.85,0,0],[0,0,-thin]];
      ring.forEach((a,j) => {
        const b=ring[(j+1)%4];
        for (const tip of [[.16*width,height,0],[-.08*width,-height*.62,0]]) {
          const normal=faceNormal(a,b,tip);
          for (const p of [a,b,tip]) out.push(...p,...normal,...motion);
        }
      });
    }
    return out;
  }
  // WebKit forbids uploading a canvas painted with a separate file: image to WebGL.
  // Only direct-open previews need this generated subset of the storefront assets.
  let diskCovers;
  function loadCovers() {
    if (location.protocol !== 'file:' || window.previewAsset) return Promise.resolve();
    return diskCovers ||= new Promise(resolve => {
      const script = document.createElement('script');
      script.onload = script.onerror = () => { script.remove(); resolve(); };
      script.src = './scripts/prototype-local-covers.js';
      document.head.appendChild(script);
    });
  }
  function cover(pack, changed) {
    const F=window.PV_FOIL, skin=F.resolveSkin(pack.foilSkin || 'lux-obsidian-24k');
    const custom=pack.customCoverUrl, url=custom || F.getBaseFoilDataUrl(skin.id);
    const cv=document.createElement('canvas');
    cv.width=512; cv.height=740;
    const ctx=cv.getContext('2d'), layers=(pack.coverLayers || []).map((ly,i)=>({...ly,z:ly.z||i+1})).sort((a,b)=>a.z-b.z);
    const images=new Map();
    let dead=false, pending=true, diskOnly=false;
    function avgTone(im){
      try { const c=document.createElement('canvas'); c.width=c.height=1; const x=c.getContext('2d'); x.drawImage(im,im.naturalWidth*.3,im.naturalHeight*.3,im.naturalWidth*.4,im.naturalHeight*.4,0,0,1,1); const d=x.getImageData(0,0,1,1).data; return 'rgb('+d[0]+','+d[1]+','+d[2]+')'; }
      catch(_) { return '#1a1f2e'; }
    }
    function drawCoverImg(im, is3d){
      const ar=im.naturalWidth/Math.max(1,im.naturalHeight), tr=512/740;
      // V2 3D covers ship as a transparent pouch silhouette (~6.6% side / 2.7% top-bottom alpha margin): crop to the printed face so the GL pouch never shows black edge bars.
      if (is3d && Math.abs(ar-tr)<0.08) { const iw=im.naturalWidth, ih=im.naturalHeight; ctx.drawImage(im,iw*.072,ih*.034,iw*.856,ih*.932,0,0,512,740); return; }
      if (Math.abs(ar-tr)<0.08) { ctx.drawImage(im,0,0,512,740); return; }
      const sc=Math.min(512/im.naturalWidth,740/im.naturalHeight), dw=im.naturalWidth*sc, dh=im.naturalHeight*sc;
      ctx.drawImage(im,(512-dw)/2,(740-dh)/2,dw,dh);
    }
    function paint(){
      const photo=images.get(url);
      // Never draw a different product while the selected print is decoding.
      ctx.fillStyle=photo?.naturalWidth ? avgTone(photo) : '#263248';
      ctx.fillRect(0,0,cv.width,cv.height);
      if (photo?.naturalWidth) drawCoverImg(photo, !custom && !!skin.is3dAsset);
      if (layers.length) {
        ctx.save();ctx.beginPath();ctx.rect(41,44,430,652);ctx.clip();
        for (const layer of layers) {
          const img=images.get(layer.img);
          if (img?.naturalWidth) {
            const fit=Math.min(232/img.naturalWidth,290/img.naturalHeight)*(layer.scale || 1);
            const w=img.naturalWidth*fit,h=img.naturalHeight*fit;
            ctx.save();ctx.translate(41+4.30*layer.x,44+6.52*layer.y);ctx.rotate((layer.rot||0)*Math.PI/180);
            ctx.shadowColor='#080610ab';ctx.shadowBlur=10;ctx.shadowOffsetY=7;
            ctx.drawImage(img,-w/2,-h/2,w,h);ctx.restore();
          }
        }
        ctx.restore();
      }
    }
    async function decode(src) {
      const resolved=window.previewAsset ? window.previewAsset(src) :
        window.PV_LOCAL_COVERS?.[src] || src;
      if (location.protocol==='file:' && !/^(data:|blob:)/i.test(resolved)) diskOnly=true;
      const img=new Image();
      img.src=resolved;
      await img.decode();
      if (!dead && pending) images.set(src,img);
    }
    async function load(){
      await loadCovers();
      if (dead) return;
      const urls=new Set([url,...layers.map(l=>l.img)].filter(Boolean));
      await Promise.allSettled([...urls].map(decode));
    }
    // A failed or stalled preview asset must never block the draw controls.
    let timer;
    const timeout=new Promise(resolve=>{timer=setTimeout(resolve,2000);});
    Promise.race([load(),timeout]).then(()=>{
      clearTimeout(timer);
      if (dead) return;
      pending=false;
      paint();
      changed();
    });
    paint();
    return {cv, get pending(){return pending;}, get diskOnly(){return diskOnly;},
      destroy(){dead=true;clearTimeout(timer);images.clear();}};
  }
  function mount(container, pack, opts={}) {
    let canvas=document.createElement('canvas'), gl, ctx, last, disposed=false;
    let w=1,h=1,dpr=1,tex,env,fbo,world,core,shell,glass,bits,foil,gemsVA,particles;
    const cleanup=[], S=window.PV_UNBOX_SHADERS;
    const limited=navigator.hardwareConcurrency<=4 || navigator.deviceMemory<=4;
    const pixelRatio=ratio=>Math.min(ratio,limited?1:2,(limited?960:1600)/Math.max(w,h));
    canvas.className='bt-gl-canvas';canvas.setAttribute('aria-hidden','true');container.prepend(canvas);
    const surface=cover(pack,()=>{
      if(gl){
        try { if (surface.diskOnly) { fallback(); resize(); } else upload(); }
        catch(err){
          if(err.name!=='SecurityError')throw err;
          fallback();resize();
        }
      }
      if(last)renderFrame(last);
    });
    function track(value,deleter){ cleanup.push(()=>gl[deleter](value)); return value; }
    function program(vs,fs){
      const prog=track(gl.createProgram(),'deleteProgram');
      for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
        const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
          const log=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw Error(log);
        }
        gl.attachShader(prog,shader);gl.deleteShader(shader);
      }
      gl.linkProgram(prog);
      if(!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
      const uniforms={};
      for(let i=0;i<gl.getProgramParameter(prog,gl.ACTIVE_UNIFORMS);i++){
        const name=gl.getActiveUniform(prog,i).name;uniforms[name]=gl.getUniformLocation(prog,name);
      }
      return {prog,...uniforms};
    }
    function mesh(values,layout,divisor=0){
      const vao=track(gl.createVertexArray(),'deleteVertexArray'), buf=track(gl.createBuffer(),'deleteBuffer');
      gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buf);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(values),gl.STATIC_DRAW);
      const stride=layout.reduce((a,b)=>a+b);let offset=0;
      layout.forEach((n,i)=>{
        gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,gl.FLOAT,false,stride*4,offset*4);
        gl.vertexAttribDivisor(i,divisor);offset+=n;
      });
      gl.bindVertexArray(null);return {vao,count:values.length/stride};
    }
    function texture(min){
      const tx=track(gl.createTexture(),'deleteTexture');gl.bindTexture(gl.TEXTURE_2D,tx);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,min);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
      return tx;
    }
    function upload(){
      gl.bindTexture(gl.TEXTURE_2D,tex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,surface.cv);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    function release(){while(cleanup.length) cleanup.pop()();}
    function fallback(){
      const old=canvas;old.removeEventListener('webglcontextlost',lost);canvas=old.cloneNode(false);old.replaceWith(canvas);
      if(gl){release();gl.getExtension('WEBGL_lose_context')?.loseContext();}
      gl=null;ctx=canvas.getContext('2d');
    }
    function lost(e){e.preventDefault();if(!disposed){fallback();resize();if(last) renderFrame(last);}}
    try{
      gl=canvas.getContext('webgl2',{alpha:false,antialias:false,powerPreference:'high-performance'});
      if(!gl) fallback();
      else{
        world=program(S.SCREEN_VS,S.WORLD_FS);core=program(S.SCREEN_VS,S.CORE_FS);
        shell=program(S.PACK_VS,S.PACK_FS);glass=program(S.SHARD_VS,S.SHARD_FS);bits=program(S.PARTICLE_VS,S.PARTICLE_FS);
        const rng=seeded();
        foil=mesh(foilMesh(rng),[3,3,2,2,3,3,1,1]);gemsVA=mesh(gems(rng),[3,3,3,3,3,1]);
        particles=mesh(Array.from({length:260*4},rng),[4],1);
        tex=texture(gl.LINEAR_MIPMAP_LINEAR);upload();env=texture(gl.LINEAR);
        fbo=track(gl.createFramebuffer(),'deleteFramebuffer');
        canvas.addEventListener('webglcontextlost',lost);
      }
    }catch(err){console.error('Unboxing renderer:',err);fallback();}
    function resize(width=container.clientWidth,height=container.clientHeight,ratio=window.devicePixelRatio||1){
      w=Math.max(1,width);h=Math.max(1,height);
      dpr=pixelRatio(ratio);
      canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));
      if(gl){
        gl.bindTexture(gl.TEXTURE_2D,env);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,
          Math.max(1,canvas.width>>1),Math.max(1,canvas.height>>1),0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,env,0);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
    }
    const observer=new ResizeObserver(()=>{resize();if(opts.onResize)opts.onResize();else if(last)renderFrame(last);});observer.observe(container);resize();
    function fallbackFrame(s){
      const W=canvas.width,H=canvas.height,x=W/2,y=H*.485,m=s.packMat;
      ctx.fillStyle='#030508';ctx.fillRect(0,0,W,H);
      const palette=[[58,126,137],[56,90,176],[138,52,110],[154,112,52]][s.tierIdx];
      const studio='rgb('+[26,58,68].map((v,i)=>Math.round(v+(palette[i]-v)*s.tierMix)).join(',')+')';
      const glow=ctx.createRadialGradient(x,s.spotAmt?0:y,0,x,s.spotAmt?0:y,H*.76);
      glow.addColorStop(0,s.spotAmt?studio:'#ffe3a1');glow.addColorStop(1,'transparent');
      ctx.globalAlpha=clamp(s.spotAmt+s.burstAmt);ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
      if(s.t<4.5){
        ctx.save();ctx.translate(x,y-m[13]*H*.725/-m[14]);ctx.rotate(-s.coreTilt);
        const scale=H*.725/-m[14];
        const width=Math.max(.025,Math.abs(m[0]))*.84*scale, height=1.22*scale*Math.hypot(m[4],m[5],m[6]);
        ctx.globalAlpha=clamp(s.packLight*(1-s.explode));ctx.drawImage(surface.cv,-width/2,-height/2,width,height);
        if(s.coreAlpha>0){
          const w=H*.082*s.coreScale,h=H*.121*s.coreScale;
          const streak=ctx.createLinearGradient(-w,-h,w,h);
          const sweep=.2+.6*clamp((s.t-2.48)/1.6);
          streak.addColorStop(0,'#ffbc63');streak.addColorStop(sweep-.17,'#ffe9bf');
          streak.addColorStop(sweep,'#ffffff');streak.addColorStop(sweep+.14,'#bbebff');
          streak.addColorStop(1,'#ffe6a8');
          ctx.globalAlpha=s.coreAlpha;ctx.fillStyle=streak;
          ctx.shadowColor='#ffb75e';ctx.shadowBlur=H*(.035+.044*s.ignition);
          ctx.beginPath();ctx.roundRect(-w,-h,2*w,2*h,H*.009);ctx.fill();
          ctx.shadowBlur=H*.012;ctx.strokeStyle='white';ctx.lineWidth=H*.004;ctx.stroke();
        }
        ctx.restore();
      }
      if(s.release>0){
        const cy=H*((s.floorY??.79)-(s.cardHalf?.[1]??.19)-.024);
        const rim=ctx.createRadialGradient(x,cy,0,x,cy,H*.35);
        rim.addColorStop(0,'white');rim.addColorStop(.45,'rgb('+palette.join(',')+')');rim.addColorStop(1,'transparent');
        ctx.globalAlpha=s.release;ctx.fillStyle=rim;ctx.fillRect(0,0,W,H);
      }
      const bloom=ctx.createRadialGradient(x,y,0,x,y,H*.47);
      bloom.addColorStop(0,'#fff5dc');bloom.addColorStop(.48,'#edba74ab');bloom.addColorStop(1,'transparent');
      ctx.globalAlpha=s.bloomAmt;ctx.fillStyle=bloom;ctx.fillRect(0,0,W,H);ctx.globalAlpha=1;
    }
    function renderFrame(s){
      if(disposed)return;
      // External inspectors may supply only the published scene uniforms.
      if(s.glass===undefined || s.debrisAlpha===undefined)
        s={...window.PV_UNBOX_TIMELINE.sample(s.t,s.tierIdx||0,!!s.reduced),...s};
      if(s.w && s.h && (s.w!==w || s.h!==h || (s.dpr && pixelRatio(s.dpr)!==dpr)))resize(s.w,s.h,s.dpr);
      last=s;
      if(!gl){fallbackFrame(s);return;}
      const W=canvas.width,H=canvas.height,ew=Math.max(1,W>>1),eh=Math.max(1,H>>1);
      const f=(p,x)=>gl.uniform1f(p,x);
      function use(p){gl.useProgram(p.prog);f(p.uAspect,w/h);}
      function tri(){gl.bindVertexArray(null);gl.drawArrays(gl.TRIANGLES,0,3);}
      gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,ew,eh);
      use(world);f(world.uT,s.t);f(world.uIgnition,s.ignition);f(world.uRelease,s.release);f(world.uFlip,s.flip);f(world.uBurstAmt,s.burstAmt);f(world.uBloomAmt,s.bloomAmt);
      f(world.uSpotAmt,s.spotAmt);f(world.uFloorGlow,s.floorGlow);f(world.uFloorY,s.floorY??.79);
      gl.uniform2fv(world.uCardHalf,s.cardHalf || [.12,.195]);
      f(world.uCaptionHalf,s.captionHalf??.06);
      f(world.uCaption,s.beatAlpha);f(world.uValue,s.valueAlpha??0);gl.uniform1i(world.uTier,s.tierIdx);f(world.uTierMix,s.tierMix);f(world.uBoltAmt,s.boltAmt);f(world.uWaveT,s.waveT);tri();
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);
      gl.blitFramebuffer(0,0,ew,eh,0,0,W,H,gl.COLOR_BUFFER_BIT,gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,null);gl.viewport(0,0,W,H);gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      if(s.coreAlpha>.001){
        gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);use(core);f(core.uT,s.t);f(core.uBloomAmt,s.bloomAmt);f(core.uIgnition,s.ignition);f(core.uCoreAlpha,s.coreAlpha);f(core.uCoreScale,s.coreScale);
        f(core.uCoreTilt,s.coreTilt);gl.uniform2f(core.uCoreCenter,.5,.515+s.packMat[13]*.725/-s.packMat[14]);tri();
      }
      gl.enable(gl.DEPTH_TEST);
      if(s.debrisAlpha>=1) gl.disable(gl.BLEND);
      function draw(p,obj){
        gl.uniformMatrix4fv(p.uPackMat,false,s.packMat);
        gl.bindVertexArray(obj.vao);gl.drawArrays(gl.TRIANGLES,0,obj.count);
      }
      if(s.debrisAlpha>.001 && s.packLight>.001){
        use(shell);gl.bindTexture(gl.TEXTURE_2D,tex);f(shell.uT,s.t);f(shell.uCrack,s.crack);
        f(shell.uDebrisAlpha,s.debrisAlpha);f(shell.uPackLight,s.packLight);f(shell.uExplode,s.explode);draw(shell,foil);
        if(s.glass>.001){
          gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
          use(glass);f(glass.uDebrisAlpha,s.debrisAlpha);gl.uniform2f(glass.uResolution,W,H);gl.bindTexture(gl.TEXTURE_2D,env);f(glass.uGlass,s.glass);draw(glass,gemsVA);
          gl.depthMask(true);
        }
      }
      gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
      if(!s.reduced){
        use(bits);gl.bindVertexArray(particles.vao);f(bits.uT,s.t);f(bits.uGlass,s.glass);
        f(bits.uValue,s.valueAlpha??0);f(bits.uCaption,s.beatAlpha);f(bits.uSpotAmt,s.spotAmt);f(bits.uTierMix,s.tierMix);gl.uniform1i(bits.uTier,s.tierIdx);
        f(bits.uConfettiT,s.confettiT);f(bits.uWaveT,s.waveT);
        f(bits.uFloorY,s.floorY??.79);gl.uniform2fv(bits.uCardHalf,s.cardHalf || [.12,.195]);
        function emit(pass){gl.uniform1i(bits.uPass,pass);gl.drawArraysInstanced(gl.TRIANGLES,0,6,260);}
        if(s.spotAmt>.01)emit(0);
        if(s.glass>0 && s.t<4.05)emit(1);
        if(s.confettiT>=0 && s.confettiT<4.85){
          gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
          for(let wave=0;wave<3;wave++){gl.uniform1i(bits.uWave,wave);emit(2);}
          gl.blendFunc(gl.SRC_ALPHA,gl.ONE);emit(3);
        }
        if(s.waveT>=0 && s.tierIdx>0 && s.tierIdx<3)emit(4);
      }
      gl.disable(gl.BLEND);gl.bindVertexArray(null);
    }
    function destroy(){
      disposed=true;observer.disconnect();surface.destroy();canvas.removeEventListener('webglcontextlost',lost);
      if(gl){release();gl.getExtension('WEBGL_lose_context')?.loseContext();}
      canvas.remove();last=null;
    }
    return {get loading(){return surface.pending;},get backend(){return gl?'webgl2':'2d';},renderFrame,resize,destroy};
  }
  return {mount};
})();

// V10.9.5 · film coordinates are measured in viewport heights, positive Y up.
window.PV_UNBOX_SHADERS = (() => {
  const header = `#version 300 es
precision highp float;
precision highp int;
`;
  const SCREEN_VS = header + `
out vec2 uv;
void main(){
  vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  uv=v; gl_Position=vec4(v*2.-1.,0.,1.);
}`;
  const noise = `
float hash(vec2 p){
  vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
  a+=dot(a,a.yzx+33.33); return fract((a.x+a.y)*a.z);
}
float noise2(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float fbm(vec2 p){
  float v=0., a=.535;
  for(int i=0;i<4;i++){v+=a*noise2(p); p=mat2(1.65,1.19,-1.19,1.65)*p+8.4;a*=.5;}
  return v;
}`;
  const WORLD_FS = header + noise + `
in vec2 uv; out vec4 color;
uniform float uT,uAspect,uBurstAmt,uBloomAmt,uSpotAmt,uFloorGlow,uTierMix,uBoltAmt,uWaveT,uFloorY,uCaption,uValue;
uniform int uTier;
uniform vec2 uCardHalf;
uniform float uCaptionHalf,uIgnition,uRelease,uFlip;
float gauss(float x){return exp(-x*x);}
float jag(float y,float seed){
  float i=floor(y);return mix(hash(vec2(i,seed)),hash(vec2(i+1.,seed)),fract(y))-.5;
}
float arc(vec2 p,float seed,float branch){
  float y=p.y, k=max(0.,y-.26);
  float bends=jag(y*6.,seed)*.062+jag(y*24.,seed)*.026+jag(y*80.,seed)*.009;
  float d=abs(p.x-bends-branch*k*(.39+.42*jag(k*17.,seed+2.)));
  float gate=branch==0.?1.:smoothstep(.26,.30,y)*(1.-smoothstep(.48,.66,y));
  return gate*(exp(-d*1550.)+.48*exp(-d*260.)+.13*exp(-d*54.))*(1.-smoothstep(.50,.74,y));
}
void main(){
  float y=1.-uv.y;
  vec2 p=(uv-vec2(.5,.515))*vec2(uAspect,1.);
  float r=length(p);
  vec3 light=vec3(0.);
  if(uBurstAmt>.0001){
    float a=atan(p.y,p.x+.00001);
    float mist=fbm(p*3.7+vec2(.04*uT,-.07*uT));
    float curl=.36*sin(2.*a+.4)+.14*sin(3.*a+1.6)+.66*mist;
    float plume=.5+.5*cos(7.*(a+curl*.4)+uT*.08);
    float veil=.5+.5*cos(3.*a-1.8*mist+.31);
    plume=mix(.94,plume,smoothstep(.032,.19,r));
    veil=mix(.86,veil,smoothstep(.035,.15,r));
    float corona=1./(1.+r*r*55.);
    float radial=corona*(.17+.67*plume+.26*veil)*(.7+.56*mist);
    float flare=gauss(p.y/.009)*exp(-abs(p.x)*4.8)+.33*gauss(p.y/.030)*exp(-abs(p.x)*3.2);
    // The luminous core feeds the same environment sampled by refractive shards.
    float iris=1.-.68*smoothstep(2.42,2.64,uT);
    light+=iris*uBurstAmt*(vec3(1.45,.70,.20)*radial+vec3(.72,.49,.23)*flare);
    if(uIgnition>0.){
      float radialFog=mist*.65+.35;
      float bundle=pow(.5+.5*cos(13.*a+2.2*mist-.74*uT),5.);
      float filaments=pow(.5+.5*cos(31.*a+.9*mist+.37*uT),12.);
      float cone=(.14+bundle*.84+.34*filaments)*radialFog;
      float wave=gauss((r-.105-.76*max(uT-2.49,0.))/.039);
      light+=vec3(1.,.53,.14)*uIgnition*(cone*exp(-r*4.)*3.25+wave*.4+.37*flare);
    }
    light+=uBloomAmt*vec3(2.8,1.79,.75)*(.12+.88*plume)*exp(-r*r*10.);
  }
  if(uSpotAmt>.0001){
    vec2 film=vec2(p.x,y);
    vec3 ink=vec3(.008,.022,.033), lamp=vec3(.22,.52,.60);
    vec3 tierInk=vec3(.025,.115,.18), tierLamp=vec3(.30,.74,.93);
    if(uTier==1){tierInk=vec3(.021,.046,.21);tierLamp=vec3(.20,.36,1.12);}
    if(uTier==2){tierInk=vec3(.090,.011,.096);tierLamp=mix(vec3(.86,.11,.26),vec3(.54,.15,.88),smoothstep(-.35,.35,p.x));}
    if(uTier==3){tierInk=vec3(.064,.027,.012);tierLamp=vec3(1.02,.57,.15);}
    ink=mix(ink,tierInk,uTierMix);lamp=mix(lamp,tierLamp,uTierMix);
    float path=y+.14, slope=p.x/path;
    float fog=fbm(film*vec2(4.4,2.8)+vec2(uT*.036,-uT*.051));
    // Integrate mist across four depths of the broad overhead cone.
    float scatter=0., trans=1.;
    for(int i=0;i<4;i++){
      float z=float(i)/3., width=.044+path*(.16+.28*z);
      float mist=noise2(film*vec2(3.8,5.2)+vec2(z*7.+uT*.041,z*3.-uT*.06));
      float density=gauss((p.x+(z-.5)*.072)/width)*(.25+.72*fog+.34*mist);
      float absorbed=1.-exp(-density*.48);
      scatter+=trans*absorbed;trans*=1.-absorbed;
    }
    scatter*=exp(-.85*path);
    float fans=.45+.55*pow(.5+.5*cos(19.*slope+fog*3.+uT*.17),2.);
    float shafts=fans*gauss(slope/.79)*(.14+1.06*fog)*exp(-.43*y);
    vec3 studio=ink*(.78+fog)+lamp*(scatter*.74+shafts*(.11+.47*uTierMix));
    studio+=lamp*fog*fog*mix(.12,.54,uTierMix);
    float cardY=uFloorY-uCardHalf.y-.024;
    if(uTier==3 && uTierMix>0.){
      // Feathered shafts spread from an overhead aperture. The moving haze
      // modulates the light inside each shaft, leaving clean amber shadows.
      float axis=p.x/(y+.23), drift=.06*sin(uT*.23)+.07*(fog-.5);
      float nave=.86*gauss((axis-drift)/.17)+.72*gauss((axis+.58+drift)/.16)
                +.89*gauss((axis-.58+drift)/.19)+.39*gauss((axis+1.06)/.17)
                +.42*gauss((axis+.28-drift)/.085)+.37*gauss((axis-.29-drift)/.095);
      vec2 halo=vec2(p.x/.20,(y-cardY)/.29);
      vec3 gold=vec3(.085,.036,.014)+vec3(.70,.37,.095)*exp(-dot(halo,halo));
      gold+=vec3(1.58,.91,.32)*nave*(.67+.27*fog)*exp(-1.12*y);
      studio=mix(studio,gold,uTierMix);
    }
    if(uTier==2 && uWaveT>=0.){
      float radius=length(vec2(p.x,p.y+.06))+.015*fog;
      for(int j=0;j<2;j++){
        float age=uWaveT-float(j)*.42;
        if(age>0.) studio+=tierLamp*gauss((radius-age*.45)/.026)*exp(-age*1.8)*.86;
      }
    }
    vec3 strike=vec3(0.);
    if(uBoltAmt>.001 && (uTier==1 || uTier==3)){
      float offset=min(uAspect*.28,.46);
      float left=arc(vec2(p.x+offset,y),3.,0.)+arc(vec2(p.x+offset,y),3.,-1.)+.52*arc(vec2(p.x+offset,y+.095),3.,1.)*smoothstep(.18,.29,y);
      float right=arc(vec2(-p.x+offset,y),9.,0.)+arc(vec2(-p.x+offset,y),9.,1.);
      strike=(uTier==3?vec3(1.8,1.25,.48):vec3(.63,.89,1.8))*uBoltAmt*(left+(uTier==3?right:0.));
    }
    vec2 falloff=vec2(p.x/(uCaptionHalf+.11),(y-.247)/.14);
    float scrim=exp(-dot(falloff,falloff));
    float valueShade=gauss(p.x/.49)*gauss((y-.74)/.22);
    studio*=1.-.79*uValue*valueShade;
    float floorWidth=uCardHalf.x*1.25+.025;
    float pool=gauss(p.x/floorWidth)*gauss((y-uFloorY)/.021);
    float reflection=gauss(p.x/(floorWidth*.66))*gauss((y-uFloorY+.004)/.007);
    studio+=lamp*uFloorGlow*(pool*.37+reflection*.20);
    if(uRelease>0.){
      // The same projected width as the DOM card. First a fine slit, then
      // spill around its long edges and a reflection on the floor.
      vec2 d=vec2(p.x,y-cardY);
      vec2 halfExtent=vec2(max(.002,uCardHalf.x*abs(cos(3.141593*uFlip))),uCardHalf.y);
      vec2 edge=abs(d)-halfExtent;
      float dist=length(max(edge,0.))+min(max(edge.x,edge.y),0.);
      float wrap=exp(-abs(dist)*74.)+.64*exp(-abs(dist)*15.);
      float flare=gauss(d.y/.009)*exp(-abs(d.x)*6.);
      float rim=gauss((abs(d.x)-halfExtent.x)/.006)*gauss(d.y/.19);
      vec3 tint=mix(tierLamp,vec3(.96,.98,1.),.28);
      float strength=.87+.14*float(uTier);
      studio=studio*(1.-.38*uRelease)+strength*uRelease*
        (tint*(wrap*1.65+1.8*flare+pool)+vec3(1.65)*rim);
    }
    float luminance=max(studio.r,max(studio.g,studio.b));
    light+=uSpotAmt*(strike+studio/(1.+2.4*luminance*uCaption*scrim));
  }
  vec3 exposed=1.-exp(-light*1.65);
  float silk=uBloomAmt*exp(-r*r*14.);
  color=vec4(mix(exposed,vec3(1.,.961,.855),silk),1.);
}`;
  const camera = `
uniform mat4 uPackMat;
uniform float uAspect;
vec4 project(vec3 eye){
  float w=-eye.z;
  return vec4(eye.x*1.45/uAspect,eye.y*1.45+.03*w,w*1.02-.22,w);
}
vec3 turn(vec3 p,vec3 axis,float a){
  return p*cos(a)+cross(axis,p)*sin(a)+axis*dot(axis,p)*(1.-cos(a));
}`;
  const PACK_VS = header + camera + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
layout(location=3) in vec2 aCenter;
layout(location=4) in vec3 aVelocity;
layout(location=5) in vec3 aAxis;
layout(location=6) in float aSpin;
layout(location=7) in float aEdgeDist;
uniform float uExplode;
out vec2 texUV; out vec3 normal,eyePos; out float edge,side,innerFace;
void main(){
  vec3 c=vec3(aCenter,0.);
  vec3 p=c+turn(aPos-c,aAxis,uExplode*aSpin)+aVelocity*uExplode;
  p.y-=.24*uExplode*uExplode;
  normal=mat3(uPackMat)*turn(aNormal,aAxis,uExplode*aSpin);
  eyePos=(uPackMat*vec4(p,1.)).xyz;
  texUV=aUV;innerFace=step(aEdgeDist,-0.00001);edge=abs(aEdgeDist);side=1.-abs(aNormal.z);
  gl_Position=project(eyePos);
}`;
  const PACK_FS = header + `
in vec2 texUV; in vec3 normal,eyePos; in float edge,side,innerFace; out vec4 color;
uniform sampler2D uPackTex; uniform float uT,uCrack,uExplode,uPackLight,uDebrisAlpha;
uniform vec3 uPackTint;
void main(){
  vec4 ink=texture(uPackTex,texUV);
  vec3 N=normalize(normal),V=normalize(-eyePos);
  if(dot(N,V)<0.) N=-N;
  vec3 L=normalize(vec3(-.75+.7*sin(uT*2.9),.66,1.));
  float fres=pow(1.-abs(dot(N,V)),3.);
  float ripple=.022*sin(texUV.y*52.+texUV.x*17.);
  vec3 H=normalize(L+V); float spec=pow(max(dot(normalize(N+vec3(ripple,0,0)),H),0.),38.);
  float sheen=.92+.08*sin(texUV.x*22.+dot(N,V)*7.5);
  vec3 silverLining=mix(vec3(.34,.37,.42),vec3(.78,.81,.86),pow(abs(dot(N,V)),.65))*sheen;
  vec3 baseCol=mix(ink.rgb,silverLining,step(.5,innerFace));
  vec3 foil=mix(baseCol,vec3(.56,.52,.44)*sheen,step(.6,side));
  float seam=exp(-edge*240.)*uCrack*(.53+.47*sin(17.*texUV.y+7.*texUV.x+uT*5.));
  vec3 metal=foil*(.62+.42*abs(dot(N,L)))+vec3(1.,.94,.82)*(spec*(.46+.34*step(.5,innerFace))+fres*(.46+.32*step(.5,innerFace)));
  metal+=vec3(1.,.65,.20)*(seam*1.7);
  metal+=vec3(.96,.78,.42)*(side*(.22+.36*spec)*sheen
       +smoothstep(.01,.35,uExplode)*exp(-edge*190.)*(.16+.44*fres));
  color=vec4(metal*uPackLight,uDebrisAlpha);
}`;
  const SHARD_VS = header + camera + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aOrigin;
layout(location=3) in vec3 aVelocity;
layout(location=4) in vec3 aAxis;
layout(location=5) in float aSpin;
uniform float uGlass;
out vec3 normal,eyePos;
void main(){
  float size=smoothstep(0.,.14,uGlass);
  vec3 pos=aOrigin+aVelocity*uGlass+turn(aPos*size,aAxis,uGlass*aSpin);
  pos.y-=.30*uGlass*uGlass;
  eyePos=(uPackMat*vec4(pos,1.)).xyz;
  normal=mat3(uPackMat)*turn(aNormal,aAxis,uGlass*aSpin);
  gl_Position=project(eyePos);
}`;
  const SHARD_FS = header + `
in vec3 normal,eyePos; out vec4 color;
uniform vec2 uResolution; uniform sampler2D uEnv; uniform float uDebrisAlpha;
void main(){
  vec3 N=normalize(normal),V=normalize(-eyePos);
  if(dot(N,V)<0.) N=-N;
  vec2 uv=gl_FragCoord.xy/uResolution;
  vec2 bent=refract(-V,N,.65).xy;
  vec3 env=texture(uEnv,uv+bent*.14).rgb;
  env.b=texture(uEnv,uv+bent*.17).b;
  float rim=pow(1.-abs(dot(N,V)),2.2);
  vec3 refl=reflect(-V,N);
  float facet=pow(abs(dot(refl,normalize(vec3(.35,.8,-.46)))),14.);
  float glint=pow(max(dot(refl,normalize(vec3(-.81,.19,.54))),0.),26.);
  vec3 col=env*.42+vec3(1.,.90,.66)*(rim*1.25+facet*1.35+glint*2.2);
  float glassAlpha=clamp(.22+rim*.78+facet*.55+glint*.75,0.,1.);
  color=vec4(col,glassAlpha*uDebrisAlpha);
}`;
  const CORE_FS = header + `
in vec2 uv; out vec4 color;
uniform float uAspect,uCoreTilt,uCoreAlpha,uCoreScale,uIgnition,uT,uBloomAmt;
uniform vec2 uCoreCenter;
void main(){
  vec2 p=(uv-uCoreCenter)*vec2(uAspect,1.);
  float a=uCoreTilt;
  p=mat2(cos(a),-sin(a),sin(a),cos(a))*p/uCoreScale;
  vec2 q=abs(p)-vec2(.082,.121)+.009;
  float d=length(max(q,0.))+min(max(q.x,q.y),0.)-.009;
  // Analytic highlight bloom. Tight edge, a broader penumbra, and a soft
  // out-of-focus skirt. The ivory centre retains reflected detail until peak.
  if(d>.24)discard;
  float heat=uIgnition;
  float softness=.0018+.006*heat+.016*uBloomAmt;
  float fill=1.-smoothstep(-softness,softness,d);
  float slope=p.x-.64*p.y+.153-(uT-2.52)*.212;
  float caustic=exp(-abs(slope)*23.);
  float beam=exp(-abs(slope-.044)*100.);
  float prism=.5+.5*sin(37.*(p.y+.3*p.x)-uT*2.8);
  float rim=exp(-abs(d)*148.);
  float radius=max(0.,d);
  float halo=.84*exp(-radius*66.)+.61*exp(-radius*20.)+.32*heat*exp(-radius*10.);
  vec3 frost=vec3(.22,.61,1.)*(.12+prism*.58);
  vec3 honey=vec3(1.,.58,.18)*(.64+.29*sin(p.x*41.+uT*4.));
  vec3 interior=frost+honey+vec3(.17,.16,.15)+vec3(1.8,1.77,1.5)*caustic+vec3(.71)*beam;
  interior+=vec3(.45,.36,.21)*heat+vec3(1.7,1.25,.8)*exp(d*36.)+vec3(1.)*uBloomAmt*4.;
  vec3 spill=mix(vec3(1.,.40,.07),vec3(.44,.72,1.),.39*prism);
  vec3 radiance=mix(spill*(1.38+1.35*heat),interior,fill)+vec3(1.62)*rim;
  vec3 exposed=1.-exp(-1.56*radiance);
  float opacity=mix(min(1.,halo*(.72+.55*heat)),1.,fill);
  gl_FragDepth=mix(1.,.960,step(.98,fill)*uCoreAlpha);
  color=vec4(exposed,uCoreAlpha*opacity);
}`;
  const PARTICLE_VS = header + camera + `
layout(location=0) in vec4 aSeed;
uniform float uT,uGlass,uSpotAmt,uTierMix,uConfettiT,uWaveT,uCaption,uValue;
uniform int uPass,uTier,uWave;
uniform vec2 uCardHalf;
uniform float uFloorY;
out vec3 tone; out float opacity; out vec2 local;
void main(){
  vec2 quad=vec2((gl_VertexID==1||gl_VertexID==2||gl_VertexID==4)?1.:-1.,(gl_VertexID==2||gl_VertexID==4||gl_VertexID==5)?1.:-1.);
  local=quad;
  float angle=aSeed.x*6.2832, r=aSeed.y, k=aSeed.z, id=aSeed.w;
  vec2 dir=vec2(cos(angle),sin(angle)), p; vec2 size;
  tone=vec3(1.,.67,.24); opacity=1.;
  if(uPass==0){
    p=vec2((aSeed.x-.5)*uAspect,fract(r+uT*(.012+k*.009))-.5);
    p.x+=.025*sin(uT*.29+id*21.);
    float radius=p.x/(.055+(.64-p.y)*.36);float cone=exp(-radius*radius);
    opacity=uSpotAmt*cone*(.18+.49*k);
    tone=mix(vec3(.63,.79,.83),uTier==3?tone:(uTier==2?vec3(1.,.36,.31):vec3(.54,.71,1.)),uTierMix);
    size=vec2(.0008+.0016*id);
  }else if(uPass==1){
    p=dir*(.075+(.13+.85*r)*uGlass);p.y+=.032-.085*uGlass*uGlass;
    opacity=smoothstep(0.,.15,uGlass)*(.28+.67*id);size=vec2(.0012+.005*pow(k,4.));
  }else if(uPass==2){
    r=fract(r+float(uWave)*.38197);k=fract(k+float(uWave)*.61803);
    float age=uConfettiT-.53*float(uWave)-r*.32;
    p=vec2((fract(aSeed.x+float(uWave)*.41421)-.5)*uAspect*1.28+.037*sin(3.*age+id*10.),.62-age*(.26+.19*k));
    opacity=step(0.,age)*(1.-smoothstep(2.8,3.45,age));
    vec3 leaf=turn(vec3(quad*vec2(.003+.004*r,.005+.005*k),0.),normalize(vec3(.4,k+.2,.67)),age*(4.+id*5.)+angle);
    if(id>.53){
      // Near leaves peel toward the wings before crossing the slab's silhouette.
      float dy=abs(p.y-(.5-uFloorY+uCardHalf.y+.024));
      float part=1.-smoothstep(uCardHalf.y+.02,uCardHalf.y+.14,dy);
      float wing=(uCardHalf.x+.016)*(1.-smoothstep(.0,uAspect*.48,abs(p.x)));
      p.x+=sign(p.x)*wing*part;
    }
    p+=leaf.xy;size=vec2(0.);
    tone=mix(vec3(.52,.25,.046),vec3(1.,.89,.48),.5+.5*cos(age*5.+angle));
  }else if(uPass==4){
    float age=fract(r+uWaveT*(.12+.17*k));
    p=vec2((aSeed.x-.5)*uAspect+.027*sin(age*8.+k*16.),age-.52);
    opacity=sin(age*3.14159)*smoothstep(0.,.38,uWaveT)*(.35+.55*k);
    size=vec2(.0008+.0014*k,.0015+.003*r);
    tone=uTier==2?vec3(1.,.34,.15):vec3(.36,.64,1.);
  }else{
    float group=float(gl_InstanceID%3);
    float age=uConfettiT-group*.61-.13-id*.09;
    p=vec2((group-1.)*.31*uAspect,.22+.11*cos(group*4.))+dir*(1.-exp(-max(age,0.)*2.))*(.06+r*.15);
    p.y-=max(age,0.)*max(age,0.)*.09;
    opacity=step(0.,age)*(1.-smoothstep(.15,1.22,age));size=vec2(.001+.002*k);
    tone=mix(vec3(.71,.39,.95),tone,k);
  }
  vec2 caption=(p-vec2(0.,.255))/vec2(.29,.17);
  vec2 value=(p+vec2(0.,.24))/vec2(.34,.12);
  opacity*=(1.-uCaption*.96*exp(-dot(caption,caption)))*(1.-uValue*.98*exp(-dot(value,value)));
  gl_Position=vec4((p+quad*size)*vec2(2./uAspect,2.),0.,1.);
}`;
  const PARTICLE_FS = header + `
in vec3 tone; in float opacity; in vec2 local; out vec4 color; uniform int uPass;
void main(){
  float d=dot(local,local);
  float a=uPass==2?1.:exp(-3.4*d)*(1.-smoothstep(.65,1.,d));
  color=vec4(tone,opacity*a);
}`;
  return { SCREEN_VS, WORLD_FS, PACK_VS, PACK_FS, SHARD_VS, SHARD_FS, CORE_FS, PARTICLE_VS, PARTICLE_FS };
})();

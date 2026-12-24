// Dielectric glass in a studio of continuous panels. Local-space transport keeps
// the far edge attached to the object as either the camera or the lid rotates.
window.PV_GLASS_OPTICS = `
  // Trace three wavelengths through the entrance face and the far bevel.
  // The spread is amplified in thick cut edges so it survives small displays.
  vec3 traceColor(vec3 start,vec3 n,vec3 rd,vec3 halfBox,float bevel,float eta) {
    vec3 r=refract(rd,n,1./eta);
    vec3 t=(halfBox-sign(r)*start)/max(abs(r),vec3(.0001));
    vec3 q=start+max(.003,min(t.x,min(t.y,t.z)))*r;
    vec3 m=normalize(sign(q)*max(abs(q)-halfBox+min(halfBox*.47,bevel),.00001));
    vec3 exiting=refract(r,-m,eta);
    if(dot(exiting,exiting)<.01)exiting=reflect(r,-m);
    return studio(basis*exiting+(basis*q+vec3(0.,.04,0.))*.75);
  }
  // A white caustic with separated cyan, violet and amber shoulders. The
  // ray footprint changes with the transmitted path and the studio reflection.
  float bell(float x) {return exp(-x*x);}
  vec3 liquid(float v,float gap,float angle) {
    float t=v/max(.57,gap);
    vec3 caustic=vec3(1.25,1.67,1.74)*bell(t*2.05);
    caustic+=vec3(.005,1.38,1.62)*bell((t+.60)*1.98);
    caustic+=vec3(.014,.14,1.12)*bell((t+1.07)*2.92);
    caustic+=vec3(.48,.025,.87)*bell((t+1.33)*3.53);
    caustic+=vec3(1.23,.96,.073)*bell((t-.37)*3.44);
    caustic+=vec3(1.40,.039,.32)*bell((t-.71)*3.63);
    caustic+=vec3(.40,.03,.86)*bell((t-1.04)*4.14);
    return mix(caustic,caustic.bgr,.29*(1.-angle));
  }
  vec3 shade(vec3 local,vec3 normal,vec3 dir,int mat){
    bool lid=item.x==12, gift=item.x==8 || lid;
    bool ink=mat==1, ribbon=mat==2, sapphire=mat==4, navy=mat==7;
    vec3 h=gift?(lid?vec3(.982,.151,.982):vec3(.918,.61,.918)):dims.xyz;
    vec3 p=worldCenter+basis*local, n=basis*normal, rd=basis*dir;
    float c=clamp(dot(n,-rd),0.,1.);
    float grazing=pow(1.-c,4.);
    float curvature=1.-max(abs(normal.x),max(abs(normal.y),abs(normal.z)));
    float facet=smoothstep(.002,.22,curvature);
    vec3 bent=normalize(n+p*vec3(.045,.034,.045));
    vec3 envRay=reflect(rd,bent)+p*.405;
    vec3 reflection=studio(envRay);
    float glint=dot(reflection,luma);
    if(mat==3||mat==6){
      bool gold=mat==3;
      vec3 base=gold?vec3(.95,.55,.178):vec3(.6,.71,.87);
      vec3 sheen=gold?vec3(1.,.835,.50):vec3(.92,.98,1.);
      float down=dot(n,normalize(vec3(-.29,.74,.50)));
      float facing=.36+.22*down+.36*(.5+.5*n.y);
      vec3 reflected=studio(reflect(rd,bent)+p*.78);
      vec3 coat=base*facing*(.36+.68*smoothstep(.01,.42,glint));
      return displayColor(coat+sheen*(reflection*.58+reflected*.16)+vec3(.62,.68,.72)*grazing);
    }
    const float ior=1.505;
    vec3 through=refract(dir,normal,1./ior);
    vec3 path=(h-sign(through)*local)/max(abs(through),vec3(.0001));
    float travel=max(.006,min(path.x,min(path.y,path.z)));
    vec3 exitP=local+through*travel;
    float bevel=gift?(lid?.071:.106):max(.016,dims.w);
    vec3 exitN=normalize(sign(exitP)*max(abs(exitP)-h+min(h*.48,bevel),.00001));
    vec3 ray=refract(through,-exitN,ior);
    bool tir=dot(ray,ray)<.001;
    vec3 bounce=reflect(through,-exitN);
    if(tir)ray=bounce;
    vec3 exitWorld=basis*exitP;
    vec3 behind=basis*ray+(exitWorld+vec3(0.,.04,0.))*.75;
    float strength=gift?1.:item.x==3?.92:mat==5?.84:.59;
    float bend=clamp(1.-c+facet*.45,0.,1.);
    float abbe=.008+.048*strength*bend;
    vec3 caustic=studio(behind);
    if(bend>.08){
      vec3 rgb=vec3(traceColor(local,normal,dir,h,bevel,ior-abbe).r,caustic.g,
                    traceColor(local,normal,dir,h,bevel,ior+abbe*1.25).b);
      caustic=mix(caustic,rgb,.72*strength);
    }
    float incidence=clamp(dot(through,exitN),0.,1.);
    vec3 secondary=studio(basis*bounce+exitWorld*.48);
    float bounceWeight=tir?.87:.075+.78*pow(1.-incidence,3.);
    vec3 field=caustic*.22+secondary*bounceWeight*.55;
    // Absorption increases with optical path length. Light at the back of the
    // display case creates a second, displaced rim, never a screen-space stroke.
    vec3 absorption=vec3(.61,.29,.16), floorLight=vec3(.055,.074,.095);
    float depth=travel;
    if(ink||navy){
      absorption=navy?vec3(5.00,3.56,2.48):vec3(2.23,1.60,1.055);
      floorLight=vec3(.017,.028,.053);
      depth=.89+.35*travel;
    } else if(sapphire){
      absorption=vec3(3.6,1.63,.50);
      floorLight=vec3(.008,.043,.131);
      depth=.87+.46*travel;
    } else if(ribbon){
      absorption=vec3(2.23,.84,.16);
      floorLight=vec3(.028,.104,.195);
      depth=.71+.4*travel;
      field+=studio(basis*through+p*.48)*.09;
    }
    vec3 gap=max(vec3(0.),h-abs(local));
    // Use the rounded distance to the second plane, including across
    // corners. This avoids a hard diagonal seam in the internal caustic.
    vec3 extent=max(vec3(.005),h);
    vec3 g=gap;
    if(abs(normal.x)>=max(abs(normal.y),abs(normal.z)))g.x=100.;
    else if(abs(normal.y)>=abs(normal.z))g.y=100.;
    else g.z=100.;
    float edge=min(g.x,min(g.y,g.z));
    float nextEdge=max(min(g.x,g.y),min(max(g.x,g.y),g.z));
    float k=min(2.5*bevel,min(extent.x,extent.y)*.54);
    if(k>.001)edge-=pow(max(k-abs(edge-nextEdge),0.),2.)/(4.*k);
    if(item.x==3)edge=min(edge,abs(length(vec2(abs(local.x)-h.x,local.y))-.245*h.y/.66));
    if(item.x==1||item.x==2||item.x==11)edge=abs(h.x-length(local.xy));
    float border=exp(-abs(edge-bevel)*27.);
    float seal=exp(-abs(edge-bevel*1.60)*52.);
    float floorRay=exp(-abs(exitP.y+h.y-bevel*.85)*13.);
    vec3 behindLight=mix(vec3(.137,.213,.32),vec3(.77,.84,.925),lightTheme);
    // A backlit band visible through the opposite wall inside the box.
    if(gift && ink) {
      vec2 rear=1.-smoothstep(vec2(.140),vec2(.172),abs(exitP.xz));
      behindLight*=vec3(.68,.81,.96)+vec3(.045,.13,.36)*max(rear.x,rear.y);
    }
    float falloff=.70+.28*dot(normalize(vec3(-.47,.82,.30)),n);
    vec3 extinction=exp(-absorption*depth);
    vec3 lit=(behindLight*falloff*(tir?.37:1.)+field)*extinction+floorLight*(1.-extinction);
    vec3 ice=vec3(.62,.87,1.);
    lit*=1.-.47*seal;
    if(ribbon)lit*=vec3(.47,.86,1.30);
    lit+=ice*(border*.139+floorRay*.17+grazing*.17);
    float fresnel=mix(.041,1.,grazing);
    float facetSpecular=.026+.32*facet+.045*smoothstep(.46,2.1,glint);
    vec3 polished=reflection*(fresnel+facetSpecular)*(ribbon?.74:1.);
    vec3 edgeFlash=ice*facet*(.078+.46*smoothstep(.05,1.4,glint));
    // Thick glass, the coupon notches and the bow open up the spectrum.
    // On a small inset the short path keeps the reflection almost neutral.
    float sizeFactor=smoothstep(.029,.145,min(h.x,min(h.y,h.z)));
    float dye=gift?.94:item.x==3?.83:item.x==11?.46:mix(.18,.62,sizeFactor);
    if(ribbon&&!gift)dye*=.78;
    float ridge=(edge-bevel)/max(.042,bevel);
    vec3 w=normalize(envRay);
    float lamp=dot(w,vec3(.59,-.73,.34))+.13*dot(p,vec3(.85,.47,-.30));
    float focus=bell((lamp-.18)*3.45)+.62*bell((lamp+.71)*4.1);
    vec3 pathAt=p*.88+exitWorld*.12+vec3(w.xy*.34,w.z*.23);
    float incidenceAngle=dot(n,normalize(vec3(-.48,.57,.76)));
    float u=dot(pathAt,vec3(2.3,1.65,-2.1))+.54*incidenceAngle;
    float whirl=sin(1.6*u+.87*sin(dot(pathAt,vec3(1.77,-3.3,.95))));
    float branch=sin(3.21*u+.34*cos(u*.95));
    float spread=.89+.36*whirl+.23*facet;
    float arc=.06+.53*whirl+.27*branch;
    float causticMask=.055+.92*bell((whirl-.18)*1.9)+.28*focus;
    float glare=clamp(.17+.71*causticMask+.24*facet,0.,1.);
    float blend=clamp(.5+incidenceAngle*.45,0.,1.);
    vec3 causticRim=liquid((ridge-arc)*1.76,spread,blend);
    float fold=dot(normalize(n+.35*bent),rd);
    vec3 causticFold=liquid((fold+.61+.18*whirl)*4.91,spread,blend);
    vec3 rainbow=mix(causticRim,causticFold,.76*facet)*causticMask;
    if(gift&&lid&&local.y>.184)rainbow=causticFold*(.48+.55*focus);
    // A moving second bounce just inside the bevel, particularly clear on
    // the far wall of the box, where the front surface sees no direct lamp.
    float second=bell((ridge-1.24-.83*whirl)*2.44);
    rainbow+=vec3(.017,.66,.97)*second*(.14+.28*focus)*glare;
    vec3 light=lit*(1.-fresnel)+polished+edgeFlash;
    light*=1.-.32*bell((ridge-.12)*1.65);
    light+=rainbow*mix(.54,.76,lightTheme)*dye;
    return displayColor(light*mix(.79,1.,lightTheme));
  }
`;

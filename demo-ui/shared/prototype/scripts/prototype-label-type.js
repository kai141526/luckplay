// Digital samples only. Data-free marks deliberately lack code geometry and finder patterns.
window.PV_LABEL_TYPE = (function(){
  'use strict';
  const escape = s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let ctx;
  const upper=v=>String(v??'').normalize('NFKC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().toUpperCase();
  function safe(v){
    return upper(v)
      .replace(/(?:CERT(?:IFICATE)?|SERIAL|CERTIFICATION|CARD NO|编号|編號|卡编|卡編|证书号|證書號)\.?\s*[:#]?\s*[\w-]+/g,'')
      .replace(/https?:\/\/\S+|www\.\S+|#[\w./+-]+|\b(?:[A-Z]{0,4}\d{1,5}[A-Z]?)\s*\/\s*(?:[A-Z]{0,4}\d{1,5}[A-Z]?)\b|\b[A-Z]{0,3}\d{5,}[A-Z0-9]*\b/gi,'')
      .replace(/\b([A-Z]{1,6}-?\d{1,2}[A-Z]?)[-/]\d{2,4}[A-Z]?\b/g,'$1')
      .replace(/\b(?:CENTERING|CORNERS|EDGES|SURFACE|SUBGRADES?|SIGNATURE|AUTO GRADE|POPULATION|POP)\b.*$/i,'')
      .replace(/\s+/g,' ').replace(/\s*[-·/|:,，]+$/,'').trim();
  }
  function model(o,g,variant) {
    const printing=safe(o.printing),name=safe(o.title);
    const year=/^(?:18|19|20)\d\d$/.test(o.year)?String(o.year):'';
    const series=/^(?:#?\d+|[A-Z]+[- ]?\d{3,5})$/i.test(o.series)?'':safe(o.series);
    const sub=upper(g.sub);
    return {variant,entity:g.entity,score:g.score,sub:g.entity==='PSA'&&sub==='GEM MINT'?'GEM MT':sub,
      name:printing&&name.endsWith(' '+printing)?name.slice(0,-printing.length-1):name,
      series,year,printing};
  }
  function text(value,x,y,size,maxWidth,weight=500,color='#111',anchor='start',family='Arial, sans-serif',tracking=0) {
    if(!value)return '';
    if(!ctx&&typeof document!=='undefined')ctx=document.createElement('canvas').getContext('2d');
    if(ctx)ctx.font=weight+' '+size+'px '+family;
    const measure=s=>(ctx?.measureText(s).width??Array.from(s).length*size*.7)+tracking*Array.from(s).length;
    let chars=Array.from(String(value)).slice(0,80);
    const long=measure(chars.join(''))>maxWidth*1.68;
    if(long) {
      while(chars.length>1&&measure(chars.join('')+'…')>maxWidth*1.6)chars.pop();
      chars.push('…');
    }
    const s=chars.join(''),length=measure(s);
    const scale=Math.min(1,Math.max(.73,maxWidth/length*1.14));
    const fit=length*scale>maxWidth||family.startsWith('Inter Plate') ? ` textLength="${Math.min(maxWidth,length*scale).toFixed(2)}" lengthAdjust="spacingAndGlyphs"` : '';
    return `<text x="${x}" y="${y}" font-family="${escape(family)}" font-size="${(size*scale).toFixed(2)}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}" letter-spacing="${tracking}"${fit}>${escape(s)}</text>`;
  }
  function bars(x,y,w,h,color){
    let d='',i=0;
    for(let l=0;l<147;l+=6) {
      const dx=[1.2,2.6,1.5,3.5,1.2,3.1][i++%6],dy=i%3;
      d+=`M${l} ${dy}h${dx}v${8-dy}h-${dx}z M${l+1} 10h${dx}v${8-(i%4)}h-${dx}z`;
    }
    return `<path data-motif="stripes" transform="translate(${x} ${y}) scale(${w/150} ${h/18})" d="${d}" fill="${color}"/>`;
  }
  function matrix(x,y,w,h,color) {
    // A repeated broken tile, no encoded payload, no square timing or alignment marks.
    const rows=['fc24','cf1c','5256','7cb6','0aae','a5aa','57c0','5c16','1a37','371c','57c4','8c5e','a2aa','fe36','0016','d51e'];
    let d='';
    rows.forEach((s,v)=>{for(let u=0;u<16;u++)if((parseInt(s,16)>>u)&1)d+=`M${u} ${v}h.91v.91h-.91Z`});
    return `<path data-motif="tiles" transform="translate(${x} ${y}) scale(${w/16} ${h/16})" d="${d}" fill="${color}"/>`;
  }
  const H={text,bars,matrix};
  function inkPSA(m, H) {
    if (!m || m.variant !== 'psa') return '';
    const sx = 1000 / 1028, sy = 300 / 306;
    const xL = 60 * sx, xR = 968 * sx;
    const y1 = 98 * sy, y2 = 151 * sy, y3 = 204 * sy, y4 = 257 * sy;
    const size = 43 * sy, gap = size * 0.06;
    const family = 'Inter Plate, Arial, sans-serif';
    const text = (v, x, y, w, weight = '400', anchor = 'start') =>
      H.text(v, x, y, size, w, weight, '#25333f', anchor, family, gap);
    const join = (...v) => v.filter(Boolean).join(' ');
    return [
      H.bars(60 * sx, 217 * sy, 255 * sx, 46 * sy, '#111'),
      text(join(m.year, m.series), xL, y1, 620),
      text('REDACTED', xR, y1, 270, '400', 'end'),
      text(m.name, xL, y2, 620),
      text(m.printing, xL, y3, 620),
      text(m.sub, xR, y2, 242, '400', 'end'),
      text(m.score, xR, y3, 220, '400', 'end'),
      text('REDACTED', xR, y4, 270, '400', 'end')
    ].join('');
  }
  function inkBGS(m, H) {
    const ink = m.variant === 'black' ? '#e3c780'
      : m.variant === 'silver' ? '#202326' : '#17130e';
    const face = 'Arial Narrow, Arial, sans-serif';
    const head = [m.year, m.series].filter(Boolean).join(' ');
    return [
      H.text(head, 35, 57, 41, 680, 700, ink, 'start', face, 0.1),
      H.text(m.name, 35, 111, 44, 680, 700, ink, 'start', face, 0.1),
      H.text(m.printing, 35, 163, 40, 680, 700, ink, 'start', face, 0.1),
      H.text('REDACTED', 35, 217, 36, 680, 700, ink, 'start', face, 0.2),
      H.text(m.score, 855, 159, 186, 224, 800, ink, 'middle', face, -1),
      H.text(m.sub, 855, 211, 37, 230, 700, ink, 'middle', face, 0.1),
      H.text('REDACTED', 855, 264, 32, 226, 500, ink, 'middle', face, 0.2)
    ].join('');
  }
  function inkCGC(m,H) {
    if(m.variant==='perfect'&&m.score==='10'){
      const face='Figtree, Arial, sans-serif',ink='#172d40',gold='#b78824';
      const detail=(s,y,w=700)=>H.text(s,629,y,41,667,w,ink,'middle',face);
      return [
        H.text('Perfect',162,103,39,194,750,gold,'middle',face),
        H.text('10',162,222,145,190,800,gold,'middle',face,-3),
        detail(m.name,65,800),detail([m.series,m.year?'('+m.year+')':''].filter(Boolean).join(' '),119),
        detail(m.printing,171),detail('REDACTED',244,640)
      ].join('');
    }
    const p=m.variant==='pristine';
    const ink=p?'#291b12':'#161519', gradeInk=p?'#ecc36e':ink, cx=p?851:865;
    const family='Figtree, Arial, sans-serif';
    const row=(s,y)=>H.text(s,30,y,43,p?641:676,650,ink,'start',family);
    const set=[m.series,m.year?'('+m.year+')':''].filter(Boolean).join(' ');
    return [
      row(m.name,54),row(set,104),row(m.printing,154),row('REDACTED',203),
      H.bars(30,244,312,36,ink),
      H.text('REDACTED',646,276,34,220,610,ink,'end',family),
      H.text(m.sub,cx,63,35,210,800,gradeInk,'middle',family),
      H.text(m.score,cx,m.sub?252:222,p?208:189,210,800,gradeInk,'middle','Arial Narrow, Figtree, Arial, sans-serif',-4)
    ].join('');
  }
  function inkSGC(m,H) {
    const font='Arial Narrow, Figtree, Arial, sans-serif';
    const badge=({PRISTINE:'PRI',MINT:'MT','MINT+':'MT+','GEM MINT':'GEM'})[m.sub];
    const line1=[m.year,m.series].filter(Boolean).join(' ');
    const row=(s,y)=>H.text(s,24,y,49,635,820,'#1d1a1a','start',font,-.55);
    const out=[row(line1,68),row(m.name,130),row(m.printing,192),row('REDACTED',254)];
    out.push(H.text(m.score,badge?775:812,220,221,badge?195:254,900,'#1a1717','middle',font,-4));
    if(badge){
      out.push('<path d="M932 84l48 26v54l-48 26-48-26v-54Z" fill="#1b1718"/>');
      out.push(H.text(badge,932,152,35,73,900,'#f7f5f0','middle',font,-.5));
    }
    out.push(H.text('REDACTED',978,280,31,219,700,'#292729','end',font,.2));
    return out.join('');
  }
  function inkTAG(m,H) {
    const face='Arial Narrow, Figtree, Arial, sans-serif';
    const t=(v,x,y,s,w,wt=700,a='start',k=0)=>H.text(v,x,y,s,w,wt,'#e3f4ff',a,face,k);
    const set=[m.year,m.series].filter(Boolean).join(' ');
    return [
      t(m.name,14,69,38,557),t(set,14,121,38,557),t(m.printing,14,173,38,557),t('REDACTED',14,225,38,557),
      H.matrix(606,47,145,145,'#e3f4ff'),
      '<g transform="rotate(-90 790 120)">',t('REDACTED',790,120,25,156,700,'middle',1.2),'</g>',
      t(m.score,911,151,145,156,800,'middle'),t(m.sub,911,202,29,160,800,'middle',.5)
    ].join('');
  }
  function inkARS(m,H) {
    const ink='#4c4338',face="Georgia, 'Times New Roman', serif";
    const seriesYear=[m.series,m.year].filter(Boolean).join(' / ');
    const row=(value,y,size)=>H.text(value,500,y,size,824,500,ink,'middle',face,.24);
    return [
      '<path d="M200 104H800" stroke="#8d7d64" stroke-width="2" opacity=".72"/>',
      row(m.name,83,53),row(seriesYear,157,36),row(m.printing,207,36),row('REDACTED',255,32)
    ].join('');
  }
  const printers={PSA:inkPSA,BGS:inkBGS,CGC:inkCGC,SGC:inkSGC,TAG:inkTAG,ARS:inkARS};
  return { ink:m=>printers[m.entity]?.(m,H)||'',model, text, bars, matrix, safe };
})();

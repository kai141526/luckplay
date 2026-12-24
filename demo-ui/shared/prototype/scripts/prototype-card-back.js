// Engraved collector reverse. All instances have their own paint-server IDs.
window.PV_CARD_BACK = (function () {
  'use strict';
  let serial = 0;
  function repeat(n, draw) { return Array.from({ length: n }, (_, i) => draw(i)).join(''); }

  function engraving() {
    const id = 'pvcb' + ++serial, gold = `url(#${id}g)`, gold2 = `url(#${id}g2)`;
    const petals = repeat(48, i => `<use href="#${id}p" transform="rotate(${i * 7.5} 100 140)"/>`);
    const corners = [[22, 26, 0], [178, 26, 90], [178, 254, 180], [22, 254, 270]].map(([x, y, a]) =>
      `<g transform="translate(${x} ${y}) rotate(${a})" stroke="${gold}" fill="none"><path d="M-7 36V-10h43M-3 25Q0 0 30-4M2 8Q17 5 15 0Q10-5 2 8Z"/><path d="m0-8 4 8-4 9-4-9z" fill="${gold}"/></g>`).join('');
    const filigree = [32, 248].map((y, idx) =>
      `<g transform="translate(100 ${y})${idx ? ' scale(1 -1)' : ''}" stroke="${gold}" fill="none" stroke-width="1">
        <path d="M-42 0h26M16 0h26"/><path d="M-26 0c6-7 14-7 20 0M6 0c6-7 14-7 20 0" opacity=".82"/>
        <path d="m0-6 6 6-6 6-6-6z" fill="${gold}"/><circle cx="-30" cy="0" r="1.5" fill="${gold}"/><circle cx="30" cy="0" r="1.5" fill="${gold}"/>
      </g>`).join('');
    return `<svg class="slab-back-svg" viewBox="0 0 200 280" aria-hidden="true">
      <defs>
        <radialGradient id="${id}b"><stop stop-color="#3a66aa"/><stop offset=".55" stop-color="#142d63"/><stop offset="1" stop-color="#070d24"/></radialGradient>
        <linearGradient id="${id}g" x2=".84" y2="1"><stop stop-color="#fff4be"/><stop offset=".24" stop-color="#bf8e45"/><stop offset=".48" stop-color="#fae196"/><stop offset=".68" stop-color="#96662d"/><stop offset="1" stop-color="#ffeaab"/></linearGradient>
        <linearGradient id="${id}g2" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a5d8ff"/><stop offset=".5" stop-color="#fff6cf"/><stop offset="1" stop-color="#d49b4b"/></linearGradient>
        <pattern id="${id}w" width="8" height="8" patternUnits="userSpaceOnUse"><path d="m0 4 4-3 4 3-4 3z" stroke="#84a5d6" opacity=".36" stroke-width=".5" fill="none"/></pattern>
        <path id="${id}p" d="M100 45C155 116 54 154 100 235C148 155 49 122 100 45Z"/>
        <clipPath id="${id}c"><rect x="11" y="12" width="178" height="256" rx="4"/></clipPath>
      </defs>
      <rect x="1" y="1" width="198" height="278" rx="9" fill="url(#${id}b)" stroke="${gold}" stroke-width="2"/>
      <rect x="6" y="6" width="188" height="268" rx="6" fill="url(#${id}w)" stroke="${gold}" stroke-width=".8"/>
      <rect x="11" y="11" width="178" height="258" rx="4" fill="none" stroke="${gold}" stroke-width="1.3"/>
      <g clip-path="url(#${id}c)" fill="none" stroke-width=".5"><g stroke="#87a9e6" opacity=".74">${petals}</g>
      <g transform="translate(100 140) scale(1.55) translate(-100 -140)" stroke="${gold}" opacity=".38">${petals}</g></g>
      ${corners}${filigree}
      <g transform="translate(100 140)" stroke="${gold}">
        <circle r="56" fill="#091834" stroke-width="1.7"/><circle r="51.5" fill="none" stroke-dasharray="1.2 3.2"/>
        <path d="m0-47 33 14 14 33-14 33-33 14-33-14-14-33 14-33z" fill="#070f21" stroke-width="1.5"/>
        ${repeat(8, i => `<path transform="rotate(${i * 45})" d="M0-42 3.8-15 0-10-3.8-15Z" fill="${i % 2 ? gold : gold2}" stroke-width=".45"/>`)}
        <circle r="24" fill="#0d1e3e" stroke-width="1.1"/><circle r="19" fill="none" stroke-width=".55" opacity=".7"/>
        <path d="M0-17 7-5 17 0 7 5 0 17-7 5-17 0-7-5Z" fill="${gold}" stroke-width=".6"/>
        <path d="M0-11 4.2-3 11 0 4.2 3 0 11-4.2 3-11 0-4.2-3Z" fill="#0d1e3e" stroke-width=".5"/>
        <path d="M0-6.5 2.4-2.4 6.5 0 2.4 2.4 0 6.5-2.4 2.4-6.5 0-2.4-2.4Z" fill="${gold2}" stroke="none"/>
      </g></svg>`;
  }

  function category(input) {
    const s=String(input??'').trim().toLowerCase();
    if (/^(?:op|one[ -]?piece|海贼王(?: one piece)?|海賊王(?: one piece)?)$/.test(s)) return 'op';
    if (/^(?:pkm|pok[eé]mon|宝可梦(?: pok[eé]mon)?|寶可夢(?: pok[eé]mon)?)$/.test(s)) return 'pkm';
    return '';
  }
  function sourceIp(row) {
    if(!row) return '';
    const ip=category(row.cat)||category(row.ip);
    if(ip)return ip;
    const cats=Array.isArray(row.cats) ? [...new Set(row.cats.map(category).filter(Boolean))] : [];
    if(cats.length===1)return cats[0];
    for(const key of [row.sku,row.skuId,row.setCode,row.set_code,row.number]){
      if(/^op(?:[-_]|[0-9]{2})/i.test(key))return 'op';
      if(/^pkm[-_]/i.test(key))return 'pkm';
    }
    return '';
  }
  function ipFor(item={},pack) {
    const data=window.PV_DATA;
    const pools=data?.POOL_ITEMS || [];
    const key=item.skuId||item.id;
    const sku=key && pools.find(p=>p.id===key||p.sku===key);
    const own=sourceIp(item)||sourceIp(sku);
    const frozen=category(item.cardIp);
    if(frozen)return frozen;
    const packId=pack?.id || item.packId || (item.historyId && data?.PACK_HISTORY?.find(p=>p.id===item.historyId)?.packId);
    const match=packId && data?.PACKS?.find(p=>p.id===packId);
    const group=pack || match;
    const kind=group?.cat || group?.ip ? group : match;
    const groupIp=sourceIp(kind);
    // Curated packs may contain another IP even if the storefront gives them one category.
    const curated=(group?.poolMode||match?.poolMode)==='CURATED';
    return (!curated && groupIp) || own || groupIp || '';
  }

  // An asset is attached to the reviewed record. No inference from the pack, IP, title or current pool.
  // Simulate a media-rights withdrawal notice. Snapshots are immutable, grants are not.
  const withdrawals=new Set();
  const keyFor=b=>JSON.stringify([b.sku,b.revision,b.media]);
  const safeAsset=url=>typeof url==='string'&&/^(?:\.\.?\/|docs\/|(?:file|https?):\/\/)/.test(url)&&
    !url.startsWith('//')&&!/[\x00-\x20]/.test(url);
  function registerSource(item){
    const b=item?.approvedReverse;
    if(!b||Object.getOwnPropertyDescriptor(b,'revoked')?.get)return;
    const key=keyFor(b);let blocked=b.revoked;
    Object.defineProperty(b,'revoked',{enumerable:true,get(){return blocked;},set(val){
      blocked=val;
      if(val!==false){
        withdrawals.add(key);
        for(const el of document.querySelectorAll('[data-grant]')){
          if(el.dataset.grant===key)el.dispatchEvent(new Event('reverse-withdrawn'));
        }
      }
    }});
  }
  // Offline records only. Explicit media pairs, never inferred from the IP or title.
  function rawFixture(key){
    const rows={
      hat:['PKM-SVP-085-RAW','SVP','085','Promo','en',2023,'felt-hat','pokemon'],
      manga:['OP-05-119-RAW','OP-05','119','Manga Alt','ja',2023,'manga','onepiece'],
      i11:['OP-05-067-RAW','OP-05','067','SR','ja',2023,'zoro','onepiece'],
      i21:['OP-05-007-RAW','OP-05','007','Promo','ja',2024,'chopper','onepiece']
    };
    if(!Object.hasOwn(rows,key))return null;
    const [sku,setCode,number,cardRarity,lang,year,face,reverse]=rows[key];
    const identity=['demo',sku,setCode,number,lang,year,cardRarity,'NM'].join('/');
    const media=identity+'/back-1',front=identity+'/front-1',rawArt='./assets/raw-card-'+face+'.png';
    const cardIp=sku.startsWith('OP-')?'op':'pkm';
    return {sku,cardIp,number,condition:'RAW_NM',year,setCode,cardRarity,rawArt,img:rawArt,revision:1,
      front_media_id:front,back_media_id:media,printLanguage:lang,identityKey:identity,fulfilment:'single',
      approvedReverse:{sku,identity,lang,media,front,cardIp,number,condition:'RAW_NM',face:rawArt,setCode,cardRarity,year,
        src:'./assets/card-back-'+reverse+'.png',revision:1,fulfilment:'single',side:'back',status:'approved',
        revoked:false,conflict:false}};
  }
  function approvedBack(item,graded){
    const b=item?.approvedReverse;
    if(!b||!safeAsset(b.src)||withdrawals.has(keyFor(b))||
       [item.rawArt,item.img].some(src=>src&&!safeAsset(src)))return null;
    if(b.status!=='approved'||b.revoked!==false||b.conflict!==false||b.side!=='back'||!b.src||!item.front_media_id||
       !item.back_media_id||b.media!==item.back_media_id||b.media===item.front_media_id||
       b.src===item.rawArt||b.src===item.img||!item.revision||b.revision!==item.revision||
       !item.sku||b.sku!==item.sku||!item.printLanguage||item.printLanguage!==b.lang||
       !item.identityKey||item.identityKey!==b.identity)return null;
    if(!['fixed','random','single'].includes(item.fulfilment)||item.fulfilment!==b.fulfilment)return null;
    if(item.fulfilment==='single' && (!b.front||b.front!==item.front_media_id||
      !b.face||b.face!==(item.rawArt||item.img)||b.number!==item.number||!b.number||
      b.cardIp!==item.cardIp||!b.cardIp||b.condition!==item.condition||!b.condition||!b.setCode||b.setCode!==item.setCode||
      b.cardRarity!==item.cardRarity||b.year!==item.year))return null;
    const declared=[item.condition,item.condType,item.cond_type,item.conditionType,item.condition_type].some(x=>String(x||'').toUpperCase()==='GRADED')||
      !!(item.gradeEntity||item.grade_entity||item.grade||item.gradeScore||item.grade_score||item.copyKey||b.copy);
    if(declared&&!graded)return null;
    if(item.fulfilment!=='single'&&(!b.front||b.front!==item.front_media_id||
      !b.face||b.face!==(item.rawArt||item.img)))return null;
    if(graded){
      const holder=window.PV_SLAB?.parseGrade(item);
      if(!holder||holder.entity!==b.entity||holder.score!==b.score||holder.variant!==b.variant||
        (item.gradeLabel||'')!==b.gradeLabel)return null;
      if(b.templateOnly){
        if(b.layout!=='illustration'||item.copyKey||b.copy)return null;
      }else if(!item.copyKey||b.copy!==item.copyKey||b.redacted!==true)return null;
      if(!['illustration','core','photo'].includes(b.layout))return null;
    }
    if(b.layout==='illustration'){
      const src={pkm:'./assets/card-back-pokemon.png',op:'./assets/card-back-onepiece.png'}[item.cardIp];
      if(!src||b.src!==src||!(b.lang==='en'||b.lang==='ja'))return null;
      if(b.templateId!==[item.cardIp,item.printLanguage,item.setCode,item.year,'demo-v1'].join('/'))return null;
    }
    if(item.fulfilment==='random'&&(!Array.isArray(item.rangeMembers)||!Array.isArray(b.members)||
       !Number.isInteger(item.rangeSize)||new Set(item.rangeMembers).size!==item.rangeSize||
       item.rangeMembers.length!==item.rangeSize||b.members.length!==item.rangeSize||
       !item.rangeMembers.every((id,i)=>id&&id===b.members[i])||!Array.isArray(b.coverage)||!b.coverage.length||
       b.coverage.length!==item.rangeSize||![...b.coverage].every(id=>id===b.media)))return null;
    return b;
  }
  function render(item,grade,sizeClass,pack,info){
    const b=approvedBack(item,grade);
    if(b&&['illustration','core'].includes(b.layout)&&grade){
      const esc=window.PV_DATA.esc;
      const strip=window.PV_HOLDER_LABEL.reversePlate(info||{},grade,++serial);
      return `<div class="prize-visual ${esc(sizeClass)} lp-case lp-back is-slab back-acrylic" data-reverse-source="approved" data-card-ip="${esc(b.cardIp)}" ${window.PV_HOLDER.geometry(grade,true)} role="img" aria-label="${esc(b.alt||item.title)}">
        <span class="lp-glass"><span class="lp-label">${strip}</span><span class="lp-window"><img class="slab-back-svg" src="${esc(b.src)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:contain;border-radius:4%;display:block"></span>${window.PV_HOLDER.material(grade,true)}</span></div>`;
    }
    return b?surface(b,sizeClass,b.alt||item.title,'approved'):'';
  }
  function draftSurface(src,sizeClass){
    return typeof src==='string'&&src.startsWith('blob:')?surface({src},sizeClass,'待审核，仅后台可见','pending'):'';
  }
  function surface(b,sizeClass,label,origin){
    const esc=window.PV_DATA.esc;
    return `<div class="prize-visual ${esc(sizeClass)} lp-case lp-back is-bare-card" data-reverse-source="${origin}" role="img" aria-label="${esc(label)}">
      <span class="lp-paper"><span class="lp-window"><img class="slab-back-svg" src="${esc(b.src)}" alt="" draggable="false" style="width:100%;height:100%;object-fit:contain;border-radius:4%;display:block"></span></span></div>`;
  }

  // Only copy the reviewed public projection. Never carry operator drafts or raw certificates.
  function snapshot(item){
    const graded=!!window.PV_SLAB?.parseGrade(item),b=approvedBack(item,graded);
    if(!b){
      if(item?.fulfilment!=='single'||!item.front_media_id||!safeAsset(item.rawArt||item.img))return {};
      const {front_media_id,revision,printLanguage,identityKey,fulfilment,number,cardIp,cardRarity,setCode,year,condition}=item;
      return {front_media_id,revision,printLanguage,identityKey,fulfilment,number,cardIp,cardRarity,setCode,year,condition,
        rawArt:item.rawArt||item.img};
    }
    const {front_media_id,back_media_id,revision,printLanguage,identityKey,fulfilment,rangeSize}=item;
    const {status,side,src,media,sku,lang,identity}=b;
    const result={front_media_id,back_media_id,revision,printLanguage,identityKey,fulfilment,rangeSize,
      approvedReverse:{status,side,src,media,sku,revision,lang,identity,fulfilment,revoked:false,conflict:false}};
    if(fulfilment==='single'){
      Object.assign(result.approvedReverse,{layout:b.layout,templateId:b.templateId,entity:b.entity,score:b.score});
      const {front,face,setCode,cardRarity,year,cardIp,number,condition}=b;
      Object.assign(result.approvedReverse,{front,face,setCode,cardRarity,year,cardIp,number,condition});
      Object.assign(result,{rawArt:face,setCode,cardRarity,year,cardIp,number,condition});
    }
    if(fulfilment!=='single'){
      Object.assign(result.approvedReverse,{front:b.front,face:b.face});
      result.rawArt=b.face;
    }
    if(fulfilment==='random'){
      result.rangeMembers=[...item.rangeMembers];
      result.approvedReverse.members=[...b.members];
      result.approvedReverse.coverage=[...b.coverage];
    }
    if(graded){
      const r=result.approvedReverse;
      result.gradeLabel=b.gradeLabel;Object.assign(r,{variant:b.variant,gradeLabel:b.gradeLabel});
      if(b.templateOnly)r.templateOnly=true;
      else {
        // These are public demo identifiers, never certificates.
        result.copyKey=r.copy=item.copyKey;
        r.redacted=true;
      }
    }
    return result;
  }
  function placeholder() {
    // Only an approved front that failed to load uses the brand placeholder.
    const symbol=window.PV_BRAND_ICONS.renderLuckplayMark(32).replace('<svg ','<svg x="84" y="124" ');
    return engraving().replace('</g></svg>', '</g><circle cx="100" cy="140" r="21" fill="white"/>'+symbol+'</svg>');
  }
  const reverse={
    op:{src:'./assets/card-back-onepiece.png',alt:'One Piece TCG card back'},
    pkm:{src:'./assets/card-back-pokemon.png',alt:'Pokémon TCG card back'}
  };
  function banner(item,grade,info){
    const sizeClass='banner-back',pack=undefined;
    const family = ipFor(item||{},pack);
    const ip = reverse[family];
    const card = ip
      ? `<img class="slab-back-svg" src="${ip.src}" alt="${ip.alt}" draggable="false" style="width:100%;height:100%;object-fit:contain;border-radius:4%;display:block">`
      : engraving();
    const cls = window.PV_DATA.esc(sizeClass);
    const kind = grade ? 'is-slab back-acrylic' : 'is-card-back is-bare-card';
    const strip = grade ? window.PV_HOLDER_LABEL.reversePlate(info||{},grade,++serial) : '';
    return `<div class="prize-visual ${cls} lp-case lp-back ${kind}" data-card-ip="${family || 'unknown'}" ${grade ? window.PV_HOLDER.geometry(grade,true) : ''} role="img" aria-label="${ip ? ip.alt : 'Collector card back'}">
      <span class="${grade ? 'lp-glass' : 'lp-paper'}">${grade ? `<span class="lp-label">${strip}</span>` : ''}<span class="lp-window">${card}</span>${grade ? window.PV_HOLDER.material(grade,true) : ''}</span></div>`;
  }
  return { render, ipFor, approvedBack, snapshot, placeholder, banner, draftSurface, rawFixture, registerSource, keyFor, safeAsset };
})();

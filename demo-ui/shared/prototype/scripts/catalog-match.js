// Admin-only, synthetic THB results. No fetching, pricing writes, or player data.
// These are observations already selected under D-098. Never treat a quote as proof of condition.
window.LP_QUOTES=(()=>{
  const extra=Object.freeze({id:'mc-op-en',cat:'op',year:2026,set:'OP Demo',number:'OP-EN-001',
    lang:'EN',printing:'Parallel',title:'One Piece · Demo',rawArt:''});
  const catalog=()=>[...PV_DATA.MASTER_CARDS,extra];
  const identity=c=>[c.id,c.cat,c.year,c.set,c.number,c.lang,c.printing].join('|');
  // Explicitly bind each synthetic observation to a single printing and grade.
  const samples=new Map([
    ["mc-luffy|op|2023|OP-05 新时代的领航者|OP05-119|JP 日版|Manga Alt 漫画异画",[1450,3650,3250,1720]],
    ["mc-pika-hat|pkm|2023|SVP 梵高联名特典|SVP-085|EN 美版|Promo 灰毡帽特典",[680,1850,1560,820]],
    ["mc-zard|pkm|2023|SV4a 闪色宝藏 ex|SV4a-349|JP 日版|SAR 异画闪",[195,560,380,230]],
    ["mc-moonbreon|pkm|2021|S6a 伊布英雄|S6a-095|JP 日版|HR 月亮伊布大异画",[1380,3510,2350,1520]],
    ["mc-sabo|op|2023|OP-04 谋略之王国|OP04-083|JP 日版|Manga 萨博漫画异画",[720,1680,1480,860]],
    ["mc-shanks|op|2022|OP-01 冒险的黎明|OP01-120|JP 日版|Manga 香克斯漫画异画",[1120,2890,2580,1450]],
    ["mc-lugia|pkm|2022|S12 思辨触发|S12-110|JP 日版|SA 洛奇亚 V 异画",[620,1480,1310,760]],
    ["mc-mew|pkm|2023|SV4a 闪色宝藏 ex|SV4a-347|JP 日版|SAR 泡泡梦幻",[290,690,610,340]]
  ]);
  const enGrades=new Map([
    ['RAW',[95,'Raw B']],['PSA 10',[650,'PSA 10']],['BGS 10 Black',[980,'BGS 10 Black Label']]
  ]);
  const example=(c,grade)=>{
    if(!c)return null;
    if(c.locked)return grade===stockGrade(c.locked)?review(c.locked):null;
    if(identity(c)===identity(extra)){
      const choice=enGrades.get(grade);
      return choice?{baht:choice[0],source:'Renaiss',line:choice[1]}:null;
    }
    const baht=samples.get(identity(c))?.[['RAW','PSA 10','BGS 9.5','PSA 9'].indexOf(grade)];
    if(!baht)return null;
    const source=c.id==='mc-pika-hat'?(grade==='RAW'?'PriceCharting':'Collectr'):
      grade==='RAW'?'Yuyu-tei':'SNKRDUNK';
    return {baht,source,line:grade};
  };
  const details=(q,t)=>q.source+' · '+(q.line==='RAW'?t('裸卡','裸卡','Raw'):q.line);
  const display=(c,grade,t)=>{
    const q=example(c,grade);
    return q?'฿'+q.baht.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+' · '+details(q,t):'';
  };
  const note=(c,grade,t)=>{
    if(!c||!grade)return '';
    const ref=display(c,grade==='NM'?'RAW':grade,t);
    return ref?t('参考价 ','參考價 ','Reference ')+ref:
      t('暂无对应报价，待人工核价','暫無對應報價，待人工核價','No matching quote. Manual review needed.');
  };
  // Standalone printings with no master record have their own observations, never borrowed from a similar card.
  const separate=new Map([
    ['op/OP-05/060/ja/2023/Leader Alt/PSA 10',[535,'Collectr']],
    ['op/OP-05/119/ja/2023/SEC Alt/PSA 9',[180,'SNKRDUNK']],
    ['op/OP-05/098/ja/2023/Leader Alt/RAW',[82,'Yuyu-tei']],
    ['op/OP-05/067/ja/2023/SR/RAW',[24,'Yuyu-tei']]
  ]);
  function stockGrade(it){
    if(['RAW_NM','RAW_LP'].includes(it.condition)&&!it.gradeEntity&&it.gradeScore==null&&!it.gradeLabel)return 'RAW';
    if(it.condition!=='GRADED'||!it.gradeEntity||!it.gradeScore)return '';
    const grade=[it.gradeEntity,it.gradeScore,it.gradeLabel].filter(Boolean).join(' ');
    return LP_MATCH.grades().includes(grade)?grade:'';
  }
  function stockLine(it){
    if(!it?.identityKey||!it.printLanguage)return '';
    const current=[it.sku,it.cardIp,it.setCode,it.number,it.printLanguage,it.year,it.cardRarity,it.gradeEntity||it.condition,it.gradeScore].join('/');
    return it.identityKey===current?stockGrade(it):'';
  }
  function review(it){
    const line=stockLine(it);
    if(!line)return null;
    const own=separate.get([it.cardIp,it.setCode,it.number,it.printLanguage,it.year,it.cardRarity,line].join('/'));
    if(own&&!it.gradeLabel)return {baht:own[0],source:own[1],line};
    const master=catalog().filter(c=>c.cat===it.cardIp&&
      (c.lang.startsWith('JP')?'ja':'en')===it.printLanguage&&c.year===it.year&&
      LP_MATCH.norm(c.number)===LP_MATCH.norm(it.setCode+it.number)&&
      window.LP_CARD_IDENTITY(c,line==='RAW'?'NM':line)===it.sku);
    return master.length===1?example(master[0],line):null;
  }
  const published=(item,t)=>{
    if(!item.printLanguage)return t('印刷版本待核','印刷版本待核','Check printing');
    if(item.manualLock)return t('人工锁价','人工鎖價','Locked manually');
    if(item.id==='i14'&&!item.gradeLabel)return t('标型待核','標型待核','Check label');
    if(item.id==='i2')return 'Collectr · PSA 10';
    const name=item.oracleSource?.split(' ')[0];
    if(!['Yuyu-tei','SNKRDUNK','Collectr','PriceCharting','Renaiss'].includes(name))return t('来源待核','來源待核','Check source');
    const spec=[item.gradeEntity,item.gradeScore,item.gradeLabel].filter(Boolean).join(' ')||'RAW';
    return details({source:name,line:spec},t);
  };
  return {catalog,example,display,details,review,published,note,stockLine};
})();

// Luka-style lookup includes pending products. Never treat the first similar name as an identity.
window.LP_MATCH=(()=>{
  const norm=v=>String(v??'').normalize('NFKC').trim().toLowerCase().replace(/[\s‐‑‒–—−-]+/gu,'');
  const data=window.PV_DATA;
  const has=(fields,term)=>fields.some(v=>v&&norm(v).includes(norm(term)));
  const internal=sku=>window.LP_EXISTING.docs.find(x=>x.sku===sku)?.number;
  const lang=c=>c.lang.startsWith('JP')?'ja':'en';
  const key=(c,grade)=>[c.id,c.lang,c.printing,grade==='NM'?'raw':'graded',grade].join('|');
  const grades=()=>['NM',...PV_WMS_LABEL.intakeEntities().flatMap(company=>['10','9.5','9'].flatMap(score=>{
    const labels=PV_WMS_LABEL.options(company,score),base=company+' '+score;
    return labels.length?labels.map(x=>base+' '+x[0]):[base];
  }))];
  function known(c,state,t){
    const found=grades().flatMap(grade=>{
      const sku=window.LP_CARD_IDENTITY(c,grade);
      return sku?[grade+' · '+sku+(internal(sku)?' / '+internal(sku):'')]:[];
    });
    if(c.id==='mc-mew')found.push(t('CGC 10 · 标型待核','CGC 10 · 標型待核','CGC 10 · Check label'));
    const review=(state.standardApplications||[]).filter(x=>x.master===c.id).map(x=>x.grade+' · '+x.sku);
    return [found.length?t('已有 ','已有 ','On file ')+found.join(' / '):'',review.length?t('待审 ','待審 ','Pending ')+review.join(' / '):''].filter(Boolean).join(' · ');
  }
  function refresh(state,t){
    const label=document.querySelector('#np-matches');if(!label)return;
    const q=state.stockQuery?.trim(), f=state.skuFacets;
    const rows=q?LP_QUOTES.catalog().filter(c=>(!f?.ip||f.ip===c.cat)&&
      (has([c.number,c.title,c.set],q)||(state.standardApplications||[]).some(x=>x.master===c.id&&has([x.sku],q)))):[];
    label.textContent=rows.map(c=>{
      const info=known(c,state,t);
      return info?c.number+' · '+info:'';
    }).filter(Boolean).join('\n');
    label.hidden=!label.textContent;
  }
  function request(c,grade,summary,state,t){
    const records=state.standardApplications||=[];
    const identity=key(c,grade);
    const reference=LP_QUOTES.note(c,grade,t);
    if(records.some(x=>x.identity===identity)||window.LP_CARD_IDENTITY(c,grade)!=='')return;
    const id=records.filter(r=>r.task==='card').length+1;
    const row={task:'card',sku:'TH-CARD-'+String(id).padStart(4,'0'),identity,master:c.id,grade,kind:grade==='NM'?'raw':'graded',
      title:c.number+' · '+c.title,summary,
      caption:c.rawArt?t('待核价','待核價','Pending review'):t('待补图和核价','待補圖和核價','Image and price needed'),
      basis:[reference,t('未入库，未上架','未入庫，未上架','No stock or listing')].filter(Boolean).join(' · ')};
    records.unshift(row);
    document.getElementById('gs-pending').style.display='';
    refresh(state,t);return row;
  }
  function definitions(){
    // Some example SKUs have no linked master record. They can be found but cannot authorize a new printing.
    const active=LP_QUOTES.catalog().map(c=>({...c,code:lang(c)}));
    for(const it of data.POOL_ITEMS){
      if(!it.number||it.fulfilment!=='single'||!it.approvedReverse||active.some(c=>c.cat===it.cardIp&&
        norm(c.number)===norm(it.setCode+it.number)&&c.code===it.printLanguage&&
        (c.id!=='mc-luffy'||it.id==='i1')))continue;
      active.push({id:'existing-'+it.id,locked:it,cat:it.cardIp,number:it.setCode+'-'+it.number,title:it.title,
        lang:it.printLanguage==='ja'?'JP':'EN',code:it.printLanguage,printing:it.cardRarity});
    }
    return active;
  }
  function aliases(item){
    const x=data.POOL_ITEMS.find(a=>a.id===item.source?.item||a.sku===(item.sku||item.id))||item;
    const print=x.setCode&&x.number?x.setCode+'-'+x.number:'';
    return [item.title,item.sku,item.id,item.ref?.spec,item.ref?.set,item.spec,item.set,item.source?.number,
      x.sku,print,x.number,internal(x.sku)];
  }
  function classify(rows,state,t){
    const seen=new Map(),masters=definitions(),allGrades=grades();
    const reviewed=(state.standardApplications||[]);
    return rows.map(row=>{
      const ip=({pkm:'pkm',pokemon:'pkm','pokémon':'pkm',op:'op',onepiece:'op'})[norm(row.ip)];
      const code=({jp:'ja',ja:'ja',en:'en'})[norm(row.language)];
      const number=norm(row.number),g=row.grade.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
      const grade=allGrades.find(x=>x.toUpperCase()===g);
      const result=(type,msg,info={})=>({row,type,msg,...info});
      if(!ip||!code||!number||!g||[row.ip,row.number,row.language,row.grade].some(v=>v.length>80||/[\x00-\x1f]/.test(v)))
        return result('draft',t('补齐 IP、完整卡号、日版或英文版和规格。','補齊 IP、完整卡號、日版或英文版和規格。','Check IP, full card number, language and grade.'));
      const standard=[...LP_SKUS(t),...LP_ADDITIONAL(t)].filter(x=>norm(x.id)===number&&x.type!=='card');
      if(standard.length===1){
        const x=standard[0];
        const family={ip:x.ip,number:x.id,language:x.id==='20153'?'en':'ja',grade:x.type.toUpperCase()};
        if(ip!==family.ip||code!==family.language||g!==family.grade)
          return result('draft',t('请核对原货号规格。','請核對原貨號規格。','Check the SKU specification.'),{standard:x,family});
        const identity='standard|'+x.id,first=seen.get(identity);
        if(first)return result('repeat',t('复用第 '+first+' 行','沿用第 '+first+' 行','Reuse line '+first));
        seen.set(identity,row.start);
        return result('existing',x.id+' · '+x.title+' · '+x.spec,{identity});
      }
      const choices=masters.filter(x=>x.code===code&&x.cat===ip&&norm(x.number)===number);
      if(!choices.length)return result('draft',t('图鉴无匹配，先补资料或改卡号。','圖鑑無符合，先補資料或改卡號。','No edition found. Check the card number.'));
      const c=choices.length===1?choices[0]:choices.find(x=>x.id===row.chosen);
      if(!c)return result('choose',t('同一卡号有多种印刷，请选定版次。','同一卡號有多種印刷，請選定版本。','Select the printing for this card number.'),{choices});
      if(!grade||c.id==='mc-mew'&&/^CGC 10/.test(grade)&&data.POOL_ITEMS.some(x=>x.id==='i14'&&!x.gradeLabel))
        return result('draft',t('请核对品相、机构、分数和标型。','請核對品相、機構、分數和標型。','Check condition, grader, score and label.'),{c});
      if(c.locked){
        const {condition,gradeEntity,gradeScore,gradeLabel}=c.locked;
        // No grading company does not establish the condition of a loose card.
        const confirmedNM=condition==='RAW_NM'&&!gradeEntity&&gradeScore==null&&!gradeLabel;
        if(grade==='NM'&&!confirmedNM)
          return result('draft',t('原货号未确认 NM，请核对品相或版次。','原貨號未確認 NM，請核對品相或版本。','NM is unconfirmed for this SKU. Check the condition or printing.'),{c});
        const known=confirmedNM?'NM':condition==='GRADED'&&gradeEntity&&gradeScore?gradeEntity+' '+gradeScore:'';
        if(known!==grade)return result('draft',t('请先关联该版本图鉴。','請先關聯該版本圖鑑。','Link the matching catalog edition first.'));
      }
      const identity=key(c,grade);
      const first=seen.get(identity);
      if(first)return result('repeat',t('复用第 '+first+' 行','沿用第 '+first+' 行','Reuse line '+first));
      seen.set(identity,row.start);
      const sku=c.locked?.sku||window.LP_CARD_IDENTITY(c,grade);
      if(sku===null)return result('draft',t('原商品资料已变，请重核版次和规格。','原商品資料已變，請重核版本和規格。','The original product changed. Recheck the printing and grade.'));
      const pending=reviewed.find(x=>x.identity===identity);
      if(sku&&pending)return result('draft',t('已有号与待审记录冲突，请复核。','已有號與待審紀錄衝突，請複核。','Existing and pending records conflict.'));
      if(sku)return result('existing',sku+(internal(sku)?' / '+internal(sku):''),{c,grade,rev:data.POOL_ITEMS.find(x=>x.sku===sku)?.revision});
      if(pending)return result('pending',pending.sku,{c,grade});
      return result('new',c.printing+' · '+grade,{c,grade,identity});
    });
  }
  return {aliases,norm,has,key,internal,known,refresh,grades,definitions,classify,request};
})();

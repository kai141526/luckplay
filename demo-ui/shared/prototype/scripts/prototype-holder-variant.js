// A score identifies the grade. A label family requires separate catalogue data.
// Whitelist only display fields. Do not pass proof, certificate numbers or subgrades across screens.
window.PV_HOLDER_VARIANT=(function(){
  'use strict';
  const keys=['gradeLabel','grade_label','gradeVariant','grade_variant','labelVariant','label_variant','labelStyle','label_style'];
  const brands=['PSA','BGS','CGC','SGC','TAG','ARS'];
  const text=v=>String(v??'').normalize('NFKC').trim().toUpperCase();
  const words=v=>text(v).replace(/[_\s‐‑‒–—-]+/g,' ');
  const values=(item,list)=>list.map(k=>text(item?.[k])).filter(Boolean);
  const number=v=>text(v).replace(/\.0+$/,'');
  const isRaw=item=>values(item,['condition','condType','cond_type','conditionType','condition_type'])
    .some(v=>/^(?:RAW|UNGRADED)(?:$|[\s_-])/.test(v))||
    values(item,['sku','skuId','sku_id']).some(v=>/[-_]RAW$/.test(v));
  function identity(item,entity,score){
    const es=values(item,['gradeEntity','grade_entity']),ss=values(item,['gradeScore','grade_score']);
    if(entity)es.push(text(entity));
    if(score!=null&&text(score))ss.push(text(score));
    const legacy=text(item?.grade).match(/^(PSA|BGS|CGC|SGC|TAG|ARS)\s+(10\+?|[1-9](?:\.5)?)(?=\s|$)/);
    if(legacy){ es.push(legacy[1]);ss.push(legacy[2]) }
    const e=es[0],s=number(ss[0]);
    if(!brands.includes(e)||isRaw(item)||es.some(v=>v!==e)||ss.some(v=>number(v)!==s))return null;
    if(!/^(?:10|[1-9](?:\.5)?)$/.test(s)&&!(e==='ARS'&&s==='10+'))return null;
    return [e,s];
  }
  const aliases={
    BLACK:'Black','BLACK LABEL':'Black','PRISTINE BLACK':'Black','黑标':'Black','黑標':'Black',
    GOLD:'Gold','GOLD LABEL':'Gold','PRISTINE GOLD':'Gold','金标':'Gold','金標':'Gold',
    SILVER:'Silver','SILVER LABEL':'Silver','银标':'Silver','銀標':'Silver',
    PRISTINE:'Pristine',PRI:'Pristine',PERFECT:'Perfect','OLD BLUE PERFECT':'Perfect',
    'OLD BLUE LABEL PERFECT':'Perfect','旧蓝标 PERFECT':'Perfect','老蓝标 PERFECT':'Perfect',
    STANDARD:'Standard',REGULAR:'Standard',RED:'Red','RED LABEL':'Red',S:'S',
    'GEM MINT':'Gem Mint','GEM MT':'Gem Mint',MINT:'Mint','MINT+':'Mint+','NM MT':'NM-MT','NM MT+':'NM-MT+'
  };
  function classify(v,e,s) {
    let token=words(v);
    if(token.startsWith(e+' '))token=token.slice(e.length+1);
    if(token.startsWith(s+' '))token=token.slice(s.length+1);
    if(token.endsWith(' '+s))token=token.slice(0,-s.length-1);
    if(e==='BGS'&&s==='10'&&token==='PERFECT PRISTINE')return 'Black';
    if(e==='BGS'&&s==='10'&&token==='GOLD10')return 'Gold';
    if(e==='BGS'&&s==='9.5'&&token==='GOLD95')return 'Gold';
    return Object.hasOwn(aliases,token)?aliases[token]:'';
  }
  function resolve(item,entity,score){
    const id=identity(item,entity,score);
    if(!id)return null;
    const [e,s]=id;
    const names=values(item,keys).map(v=>classify(v,e,s));
    const subs=values(item,['gradeSub','grade_sub']).map(v=>classify(v,e,s));
    if([...names,...subs].some(v=>!v))return null;
    const ten=s==='10', hint=new Set([...names,...subs]);
    const fits=(...labels)=>[...hint].every(t=>labels.includes(t));
    const has=t=>hint.has(t);
    const data=(variant,gradeLabel='',gradeSub='')=>({variant,gradeLabel,gradeSub});
    if(e==='BGS'){
      if(ten){
        if(has('Black')&&fits('Black','Pristine'))return data('black','Black','Pristine');
        if(has('Gold')&&fits('Gold','Pristine'))return data('gold','Gold','Pristine');
        return null;
      }
      if(s==='9.5'&&fits('Gold','Gem Mint','Standard'))return data('gem','Gold','Gem Mint');
      if(s==='9'&&fits('Silver','Mint','Standard'))return data('silver','Silver','Mint');
      return null;
    }
    if(e==='CGC'||e==='SGC'){
      if(ten&&e==='CGC'&&has('Perfect')&&fits('Perfect'))return data('perfect','Perfect','Perfect');
      if(ten&&(has('Pristine')||has('Gold'))&&fits('Pristine','Gold'))return data(e==='CGC'?'pristine':'sgc10','Pristine','Pristine');
      if(e==='CGC'&&s==='9.5'&&!has('Standard'))return null; // old blue / current silver ambiguous
      const sub=ten?'Gem Mint':s==='9'?'Mint':s==='9.5'&&e==='SGC'?'Mint+':'';
      if(!fits('Standard',sub))return null;
      return data(e==='CGC'?'standard':'sgc','Standard',has(sub)?sub:'');
    }
    if(e==='PSA'&&fits('Standard','Red',({10:'Gem Mint',9:'Mint',8:'NM-MT','8.5':'NM-MT+'})[s]))return data('psa');
    if(e==='TAG'&&fits('Standard','S',ten?'Gem Mint':s==='9'?'Mint':''))return data('tag','',subs[0]||'');
    if(e==='ARS'&&fits('Standard'))return data('ars');
    return null;
  }
  function fields(item,fallback){
    if(isRaw(item))return {};
    // An invalid family must not become a regular silver label on the next screen.
    // Only carry the neutral marker, never untrusted values from a photo or a free-text field.
    const unknown={gradeLabel:'Unconfirmed'};
    const id=identity(item)||identity(fallback);
    if(!id)return {};
    if(!identity(item,...id))return unknown;
    const own=values(item,[...keys,'gradeSub','grade_sub']).length;
    const from=own?item:fallback;
    if(!from||!values(from,[...keys,'gradeSub','grade_sub']).length||!identity(from,...id))return {};
    const result=resolve(from,...id);
    if(!result)return unknown;
    const out={};
    if(result.gradeLabel)out.gradeLabel=result.gradeLabel;
    if(result.gradeSub)out.gradeSub=result.gradeSub;
    return out;
  }
  function describe(item,g){
    const selected=resolve(item,g.entity,g.score);
    if(!selected)return {...g,variant:'',sub:''};
    return {...g,variant:selected.variant,sub:selected.gradeSub||(g.entity==='ARS'?'':g.sub)||''};
  }
  return {isRaw,fields,describe,select:(item,e,s)=>resolve(item,e,s)?.variant||''};
})();

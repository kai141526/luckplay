// TH prototype. A fulfilled unit represents one prize, regardless of the contents of a sealed pack, box or case.
window.LP_CAPACITY=(()=>{
  const byKind=Object.freeze({raw:1,graded:5,pack:5,box:0,case:0});
  const rates=n=>Number.isSafeInteger(n)&&n>=0;
  const local=(lang,en,th,zh,hant=zh)=>({en,th,'zh-Hans':zh,'zh-Hant':hant}[lang]||en);
  function unit(it) {
    if(!it)return null;
    const spec=it.reviewSpec;
    if(spec){
      if(!['raw','pack','box','case'].includes(spec.unit)||!['fixed','random'].includes(spec.mode)||
          !String(it.sku||'').trim()||!Number.isSafeInteger(it.revision)||it.revision<=0)return null;
      return spec.unit;
    }
    if(it.condition==='GRADED')return 'graded';
    if(/^RAW(_[A-Z]+)?$/.test(it.condition||''))return 'raw';
    // Original shipment lines can have only the frozen 1 or 5 slots.
    if(it.condition==null&&!it.sku&&!it.reviewSpec)return it.slots===1?'raw':it.slots===5?'graded':null;
    return null;
  }
  function line(it){
    const kind=unit(it);
    if(!kind||byKind[kind]!==it.slots)return null;
    return {kind,slots:byKind[kind],pieces:byKind[kind]===0?1:0};
  }
  function counts(items){
    let slots=0,pieces=0;
    const ids=new Set();
    for(const item of items){
      const u=line(item);
      if(!u||item.id&&ids.has(item.id))return null;
      if(item.id)ids.add(item.id);
      slots+=u.slots;pieces+=u.pieces;
    }
    return {slots,pieces,boxes:Math.ceil(slots/15)};
  }
  // D-095. Only an explicitly granted one-box waiver can have a zero amount.
  function voucherLimit(v) {
    if(v?.site!=='TH'||!Number.isFinite(v.maxDiscountRM)||v.maxDiscountRM<0)return 0;
    const face=Math.round(v.maxDiscountRM*100);
    const reserve=v.reservedRM==null?face:Math.round(v.reservedRM*100);
    if(!Number.isSafeInteger(face)||!Number.isSafeInteger(reserve)||reserve<=0)return 0;
    if(v.oneBox===true)return face===0?reserve:0;
    return face>0&&reserve>=face?face:0;
  }
  function price(count,box,item,discount=0){
    if(!count||count.boxes&&!rates(box)||count.pieces&&!rates(item)||!rates(discount))return null;
    const card=count.boxes?count.boxes*box:0;
    const sealed=count.pieces?count.pieces*item:0;
    const used=count.boxes?Math.min(box,discount):0;
    if(!rates(card+sealed))return null;
    return {card:card/100,sealed:sealed/100,discount:used/100,net:(card+sealed-used)/100};
  }
  const summary=(lang,slots,pieces)=>{
    const n=Math.ceil(slots/15);
    return [n?local(lang,slots+' slots · '+n+(n===1?' shipping box':' shipping boxes'),slots+' ช่อง · '+n+' กล่องจัดส่ง',slots+' 格 · '+n+' 个运输箱',slots+' 格 · '+n+' 個運輸箱'):'',
      pieces?local(lang,pieces+' billed separately','คิดแยก '+pieces+' ชิ้น','另计 '+pieces+' 件','另計 '+pieces+' 件'):''].filter(Boolean).join(' · ');
  };
  const label=(lang,kind)=>kind==='box'?local(lang,'Sealed box','กล่องซีล','原封盒'):
    kind==='case'?local(lang,'Sealed case','ลังซีล','原封整箱'):kind==='pack'?local(lang,'Sealed pack','ซองซีล','原封散包'):'';
  const one=(lang)=>local(lang,'1 piece','1 ชิ้น','1 件');
  const hint=(lang,kind)=>byKind[kind]===0?local(lang,'1 piece at the shared box and case rate. Shipping coupons do not apply.','คิดค่าส่ง 1 ชิ้นตามราคาเดียวกันสำหรับกล่องและลัง ไม่ใช้คูปองค่าส่ง','按 1 件发货，原封盒和整箱同价，不能抵运费券。','按 1 件發貨，原封盒和整箱同價，不能抵運費券。'):
    local(lang,byKind[kind]+' of 15 slots per shipping box. Cards and sealed packs ship together.',byKind[kind]+' จาก 15 ช่องต่อกล่อง จัดส่งรวมกับการ์ดและซองซีลได้','每件占 '+byKind[kind]+' 格，卡和散包可合装，每 15 格一箱。','每件佔 '+byKind[kind]+' 格，卡和散包可合裝，每 15 格一箱。');
  return {line,counts,price,voucherLimit,summary,one,label,hint,unit,rates};
})();


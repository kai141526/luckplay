// Preview only. Stock intake keeps the project's three supported grading companies.
window.PV_WMS_LABEL = (function () {
  'use strict';
  const entries={
    'BGS 10':[['Black','黑标 Black','Pristine'],['Gold','金标 Gold','Pristine']],
    'CGC 10':[['Standard','Gem Mint','Gem Mint'],['Pristine','Pristine','Pristine'],['Perfect','旧蓝标 Perfect','Perfect']],
    'CGC 9.5':[['Standard','现行银标','']]
  };
  const intakeEntities=()=>['PSA','BGS','CGC'];
  const options=(e,s)=>entries[e+' '+s]||[];
  const match=(e,s,v)=>options(e,s).find(row=>row[0]===v);
  const normalize=(e,s,v)=>match(e,s,v)?.[0]||'';
  function select(e,s,value){
    if(!options(e,s).length)return '';
    const rows=[['','标型待确认'],...options(e,s)];
    return `<select class="luka-select" id="wms-label-sel" aria-label="标型">${rows.map(([id,title])=>
      `<option value="${id}" ${id===value?'selected':''}>${title}</option>`).join('')}</select>`;
  }
  function sync(w){
    const row=w.condType==='GRADED'&&match(w.entity,w.score,w.gradeLabel);
    w.gradeLabel=row?.[0]||'';
    w.gradeSub=row?.[2]||'';
    return w;
  }
  function preview(w,mc,title){
    const graded=w.condType==='GRADED';
    return {
      id:mc.id, title, rawArt:mc.rawArt,img:mc.rawArt,cardIp:mc.cat,
      year:w.year||mc.year,setCode:w.setCode||'',cardRarity:w.cardRarity,
      condition:graded?'GRADED':'RAW_NM',slots:graded?5:1,gradeEntity:graded?w.entity:'',
      gradeScore:graded?w.score:'',gradeLabel:graded?w.gradeLabel:'',gradeSub:graded?w.gradeSub:''
    };
  }
  function options3D(compact){
    return {compact, sizeClass:'sz-inspector',flip:['查看背面','查看正面'],
      hint:compact||matchMedia('(prefers-reduced-motion:reduce)').matches?'':'拖动或按方向键倾斜卡片'};
  }
  const text=(e,s,v)=>match(e,s,v)?.[1]||'';
  return {options, normalize, text,select,sync,preview,options3D,intakeEntities};
})();

// Photo plates contain no inventory artwork. [source frame, card aperture, label] in source pixels.
window.PV_HOLDER_PHOTO=(function(){
  'use strict';
  const sheets={
    black:[[[2,3,796,1276],[71,306,624,866],[188,53,526,155]],[[4,4,793,1294],[94,321,631,878]]],
    gold:[[[5,5,791,1250],[101,305,609,856],[202,50,526,156]],[[4,3,793,1259],[94,303,618,857]]],
    gem:[[[4,5,792,1249],[91,308,616,858],[203,51,518,155]],[[4,2,793,1250],[96,306,612,845],[91,53,166,150]]],
    silver:[[[7,4,788,1241],[89,303,612,848],[206,54,512,154]],[[6,4,790,1237],[99,300,613,850]]],
    standard:[[[3,4,678,1174],[57,337,561,782],[75,114,518,151]],[[5,4,692,1178],[70,342,560,782],[289,75,327,203]]],
    pristine:[[[7,7,768,1310],[83,384,610,859],[109,146,576,171]],[[7,5,778,1316],[87,380,621,870],[310,84,369,236]]],
    sgc:[[[9,5,784,1267],[109,348,586,815],[138,121,526,132]],[[3,6,793,1268],[110,347,587,812]]],
    sgc10:[[[6,6,673,1088],[87,294,516,724],[118,105,455,114]],[[7,5,676,1095],[88,296,518,728]]],
    tag:[[[368,54,885,1498],[454,442,704,997],[458,198,681,188]],[[371,53,886,1498],[455,444,703,997],[459,194,684,189]]],
    ars:[[[45,35,2272,3588],[315,284,1747,2453],[377,2828,1615,492]],[[10,8,1635,2589],[203,205,1245,1749],[867,2026,532,347]]],
    psa:[[[9,9,682,1180],[74,318,565,786],[50,50,610,178]],[[8,8,692,1172],[78,319,555,776],[54,50,600,182]]],
    perfect:[[[6,12,685,1184],[68,352,560,780],[72,123,550,184]],[[5,9,693,1180],[68,348,560,782],[276,92,349,207]]]
  };
  const {select,describe,fields}=window.PV_HOLDER_VARIANT;
  function region(g,back){
    const pair=sheets[g?.variant];
    if(!pair)return '';
    const [[x,y,w,h],hole,paper]=pair[back?1:0];
    const pct=(v,total)=>(100*v/total).toFixed(4)+'%';
    const at=([a,b,c,d])=>[pct(a-x,w),pct(b-y,h),pct(c,w),pct(d,h)];
    const label=back&&g.variant!=='tag'?[x,y,w,h]:paper;
    return ['wx','wy','ww','wh','lx','ly','lw','lh'].map((k,i)=>'--shot-'+k+':'+[...at(hole),...at(label)][i]).join(';');
  }
  function plate(g,back){
    if(!g?.variant)return '';
    const url='./assets/photos/'+g.variant+(back?'-r':'-f')+'.webp';
    return `<img class="lp-photo" src="${url}" alt="" aria-hidden="true" draggable="false">`;
  }
  function reverse(m) {
    const key=m.variant, T=window.PV_LABEL_TYPE;
    if(key==='tag')return `<svg data-back-plate="TAG" aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none"><g transform="translate(1000 0) scale(-1 1)">${T.ink(m)}</g></svg>`;
    const [[x,y,w,h]]=sheets[key][1];
    const print=(x,y,size,max,c='#20212a')=>T.text('REDACTED',x,y,size,max,660,c,'middle','Arial Narrow, Arial, sans-serif');
    let ink='';
    if(key==='psa'){
      ink=T.matrix(492,75,95,95,'#16191b')+T.bars(91,197,153,27,'#14181d')+print(547,223,29,169);
    }else if(key==='gem'){
      ink=T.matrix(136,62,94,94,'#191712')+T.bars(433,168,146,25,'#191712')+print(183,188,22,119);
    }else if(key==='standard'||key==='pristine'){
      const golden=key==='pristine';
      ink=T.matrix(golden?338:319,golden?172:146,golden?92:79,golden?92:79,'#211b1b');
    }else if(key==='perfect'){
      ink=T.matrix(518,130,79,79,'#17304a')+T.bars(311,248,286,26,'#17304a')+print(391,233,25,177,'#17304a');
    }else if(key==='ars'){
      const face='Georgia, serif';
      ink=T.text('Grade',1007,2114,53,213,500,'#eee9e1','middle',face)
        + T.text(m.score,1007,2264,146,219,500,'#221f1b','middle',face)
        + print(1007,2341,23,200,'#f2eae0') + '<rect x="1140" y="2081" width="222" height="222" rx="4" fill="#eceae5"/>'
        + T.matrix(1154,2095,194,194,'#382f2e');
    }
    return `<svg data-back-plate="${m.entity}" aria-hidden="true" viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none">${ink}</svg>`;
  }
  return {select,describe,fields,region,plate,reverse};
})();

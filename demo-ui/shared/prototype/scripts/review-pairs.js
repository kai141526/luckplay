// Approved offline projections only. These records are fixtures, never a catalogue fallback.
// Each source of display has a separate ID. A live pull cannot rewrite an archived receipt.
window.LP_REVIEW_PAIRS = (() => {
  const edition={
    i1:["OP-05-119M-B95",2023,"OP-05","Manga Alt","./assets/raw-card-manga.png","BGS","9.5","119","op","ja"],
    i15:["OP-01-120M-P10",2022,"OP-01","Manga Alt","./assets/raw-card-shanks.png","PSA","10","120","op","ja"],
    i18:["PKM-S6A-095-P10",2021,"S6a","HR","./assets/raw-card-umbreon.png","PSA","10","095","pkm","ja"],
    i2:["PKM-SVP-085-P10",2023,"SVP","Promo","./assets/raw-card-felt-hat.png","PSA","10","085","pkm","en"],
    i16:["PKM-S12-110-P10",2022,"S12","SA","./assets/raw-card-lugia.png","PSA","10","110","pkm","ja"],
    i14:["PKM-SV4A-347-C10",2023,"SV4a","SAR","./assets/raw-card-mew.png","CGC","10","347","pkm","ja"],
    i3:["PKM-SV4A-349-P10",2023,"SV4a","SAR","./assets/raw-card-charizard.png","PSA","10","349","pkm","ja"],
    i17:["OP-05-060-P10",2023,"OP-05","Leader Alt","./assets/raw-card-luffy-leader.png","PSA","10","060","op","ja"],
    i4:["OP-05-119-P9",2023,"OP-05","SEC Alt","./assets/raw-card-luffy-sec.png","PSA","9","119","op","ja"],
    i5:["OP-01-016-P9",2022,"OP-01","R Alt","./assets/raw-card-nami.png","PSA","9","016","op","ja"],
    i6:["PKM-S12A-221-RAW",2022,"S12a","SAR","./assets/raw-card-mewtwo.png",null,null,"221","pkm","ja"],
    i7:["PKM-S8B-245-RAW",2021,"S8b","CSR","./assets/raw-card-umbreon-csr.png",null,null,"245","pkm","ja"],
    i8:["OP-05-098-RAW",2023,"OP-05","Leader Alt","./assets/raw-card-enel.png",null,null,"098","op","ja"],
    i9:["PKM-SV2A-173-RAW",2023,"SV2a","AR","./assets/raw-card-pikachu151.png",null,null,"173","pkm","ja"],
    i10:["PKM-SV2A-169-RAW",2023,"SV2a","AR","./assets/raw-card-charmeleon.png",null,null,"169","pkm","ja"],
    i11:["OP-05-067-RAW",2023,"OP-05","SR","./assets/raw-card-zoro.png",null,null,"067","op","ja"],
    i12:["PKM-PRM-006-RAW",2024,"SV-P","Promo","./assets/raw-card-eevee.png",null,null,"006","pkm","ja"],
    i21:["OP-05-007-RAW",2024,"OP-05","Promo","./assets/raw-card-chopper.png",null,null,"007","op","ja"]
  };
  const recorded={
    'top-1':'i1','top-2':'i18','top-3':'i2','lv-1':'i2','lv-2':'i3','lv-3':'i15',
    'lv-4':'i14','lv-5':'i6','lv-6':'i7','lv-7':'i9',
    v1:'i3',v2:'i2',v3:'i6',v4:'i18',v5:'i9',
    'UNB-42091':'i3','UNB-42089':'i2','UNB-42087':'i6',
    'UNB-42081':'i10','UNB-42072':'i3','UNB-42068':'i9'
  };
  function project(x,id,origin,archived=false) {
    if(!x||!Object.hasOwn(edition,id)||x.front_media_id||x.approvedReverse)return;
    const [sku,year,setCode,cardRarity,face,entity,score,number,cardIp,lang]=edition[id];
    if(x.sku&&x.sku!==sku||x.skuId&&x.skuId!==id||x.year&&x.year!==year||
      x.setCode&&x.setCode!==setCode||x.cardRarity&&x.cardRarity!==cardRarity||
      x.img&&x.img!==face||x.rawArt&&x.rawArt!==face||!archived&&!x.img||
      x.gradeEntity&&x.gradeEntity!==entity||x.gradeScore&&String(x.gradeScore)!==score)return;
    const condition=entity? 'GRADED':'RAW_NM',revision=1;
    const identity=[sku,cardIp,setCode,number,lang,year,cardRarity,entity||condition,score||''].join('/');
    const key='review/'+origin+'/'+sku, front=key+'/front',media=key+'/back';
    const binding={sku,year,setCode,cardRarity,number,cardIp,condition,revision,fulfilment:'single'};
    const back={...binding,identity,lang,front,media,face,side:'back',status:'approved',revoked:false,conflict:false,
      layout:'illustration',src:cardIp==='op'?'./assets/card-back-onepiece.png':'./assets/card-back-pokemon.png'};
    Object.assign(x,binding,{rawArt:face,img:face,front_media_id:front,back_media_id:media,printLanguage:lang,
      identityKey:identity,approvedReverse:back});
    back.templateId=[cardIp,lang,setCode,year,'demo-v1'].join('/');
    if(archived)x.archiveProjection=true;
    if(entity){
      Object.assign(x,{gradeEntity:entity,gradeScore:score});
      Object.assign(back,{entity,score,variant:PV_SLAB.parseGrade(x)?.variant,gradeLabel:x.gradeLabel||''});
      // The approved template is illustrative. It makes no claim of a photographed, owned copy.
      if(id!=='i18'&&x.supplyMode!=='PREORDER_QUOTA'){
        x.copyKey=origin==='pool'?('stock/'+id+'/01'):('issued/'+origin);
        back.copy=x.copyKey;back.redacted=true;
      }else back.templateOnly=true;
    }
  }
  function attach(D,lists) {
    for(const list of lists)for(const x of list)project(x,x.id,'pool');
    for(const list of [D.TOP_OPENS,D.LIVE_OPENS,D.VAULT_ITEMS])for(const x of list)
      project(x,recorded[x.id],x.historyId||x.id,!!x.historyId);
    for(const receipt of D.PACK_HISTORY){
      const key=recorded[receipt.id];
      if(!key||key!==receipt.skuId||receipt.snapshotSite!=='my')continue;
      const held=receipt.poolSnapshot?.find(x=>x.id===key&&x.title===receipt.item&&x.sku===edition[key][0]);
      if(!held)continue;
      for(const archive of receipt.poolSnapshot){
        const ref=edition[archive.id];
        if(ref&&archive.sku===ref[0])project(archive,archive.id,archive===held?receipt.id:receipt.id+'/pool',true);
      }
      project(receipt,key,receipt.id,true);
    }
    for(const list of [D.TOP_OPENS,D.LIVE_OPENS,D.VAULT_ITEMS,D.PACK_HISTORY,...lists])
      for(const x of list)PV_CARD_BACK.registerSource(x);
  }
  return {attach};
})();

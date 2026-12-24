// Warehouse-only placement and controlled recount. Never change original receipts.
window.LP_RECOUNT=function({state,params,example,t,active,locate,name,canManage,unitText}){
  const wh=state.warehouse,esc=window.PV_DATA.esc;
  const demo=example==='demo',able=()=>demo&&canManage();
  const authorized=()=>able()&&params.get('countRole')!=='view';
  const doc='TH-083',sku='20152',receipt=state.receiptBook[doc];
  const valid=()=>receipt===state.receiptBook[doc]&&receipt?.product===sku&&receipt.qty==='12'&&
    receipt.rows.length===1&&!receipt.rows[0].loc&&receipt.rows[0].n==='12';
  const held=wh.held??=(demo?{order:'SO-018',allocation:'AL-79',piece:'U-019',doc:'JP-079',rev:1,locked:true,certificate:'matched'}:null);
  const L={pending:t('待定位','待定位','Unassigned'),error:t('异常复点','異常複點','Recount'),
    assign:t('首次定位','首次定位','Place stock'),correct:t('核对位置','核對位置','Check location'),
    done:t('已定位','已定位','Assigned'),hold:t('原单占用','原單占用','Reserved for order'),
    confirm:t('确认位置','確認位置','Confirm location'),to:t('实物所在库位','實物所在庫位','Actual location'),
    next:t('继续复点','繼續複點','Continue recount'),back:t('返回','返回','Back'),
    unchanged:t('只更新位置，库存总数不变。','只更新位置，庫存總數不變。','Only the location changes. Stock stays the same.'),
    retry:t('库位或实物已变化，请重新核对。','庫位或實物已變化，請重新核對。','Stock or location changed. Check again.'),
    obligation:t('只更正位置，原单继续占用。','只更正位置，原單繼續占用。','Only the location changes. The original reservation stays in place.')};
  function rows(b,base){
    if(!wh.placed)return base;
    const keep=base.filter(r=>r.doc!==doc);
    return b?.id===wh.placed.binId?[...keep,{sku,doc,n:12,atReceipt:'',assigned:true}]:keep;
  }
  const busy=b=>held?.binId===b.id?[held.order]:[];
  function control({element,btn,inside,focus,error,list,transit}){
    let mode='',selection=null,proof=null;
    function heldKey(){
      return held&&[held.order,held.allocation,held.piece,held.doc,held.rev,held.certificate,held.locked,held.binId].join('/');
    }
    function info(b){
      if(held?.binId!==b.id||!authorized())return '';
      return `<div class="loc-row"><div><strong>${L.hold} · SO-018</strong><small>JP-079 · U-019</small></div><b>${t('1 张','1 張','1 card')}</b></div>`;
    }
    function placement(r){
      return able()&&valid()&&!wh.placed&&r.doc===doc?btn('place',L.assign,true):'';
    }
    function board(){
      mode='board';
      const o=wh.transfer?.open;
      const moving=o?.issue&&able()&&params.get('moveRole')!=='view';
      inside(L.error,
       (moving?`<div class="loc-row"><div><strong>${o.key} · ${o.from.code} → ${o.to.code}</strong><small>TH-081 · ${unitText('20151',o.n)}</small></div>${btn('continue',L.next,true)}</div>`:'')+
       (authorized()?`<div class="loc-row"><div><strong>SO-018 · ${L.hold}</strong><small>${held.binId?L.done+' · '+held.code:L.pending}</small></div>${held.binId?'':btn('correct',L.correct,!moving)}</div>`:'')+
       (!moving&&(!authorized()||held.binId)?`<p>${t('暂无待复点的实物。','暫無待複點的實物。','No open recounts.')}</p>`:''),btn('back',L.back));
      focus('title');
    }
    function form(correct){
      if(correct?(!authorized()||held.binId):(!able()||!valid()||wh.placed))return;
      mode=correct?'correct':'place';
      selection=new Map(active().map(b=>[b.code,[b.id,b.version]]));proof=heldKey();
      const options=active().map(b=>`<option value="${b.code}">${b.code} · ${esc(name(b))}</option>`).join('');
      const select=`<label>${L.to}<select id="loc-destination" data-pv-select-raw="1"><option value="">${t('选择库位','選擇庫位','Choose location')}</option>${options}</select></label>`;
      const intro=correct?
        `<div><strong>SO-018 · ${L.hold}</strong><small>AL-79 · JP-079 · U-019</small><small>${t('评级卡 · 证书已匹配','評級卡 · 證書已匹配','Graded card · Certificate matched')}</small></div>`:
        `<div><strong>${t('宝可梦 151 · 日版原封散包','寶可夢 151 · 日版原封散包','Pokémon 151 · Japanese sealed packs')}</strong><small>TH-083 · SKU 20152 · ${unitText(sku,12)}</small></div>`;
      const count=correct?`<label>${t('复扫实物标签','複掃實物標籤','Rescan item label')}<input id="loc-piece" autocomplete="off"></label>`:
        `<label>${t('实点包数','實點包數','Packs counted')}<input inputmode="numeric" id="loc-actual" autocomplete="off"></label>`;
      inside(correct?L.correct:L.assign,`<div class="mv-form">${intro}${select}${count}<div id="loc-error" role="alert"></div>
        <label class="mv-tick"><input type="checkbox" id="loc-physical">${t('已按原单核对实物和库位','已按原單核對實物和庫位','I checked the items and location against the original document.')}</label>
        <small>${correct?L.obligation:L.unchanged}</small></div>`,btn('back',L.back)+btn('assign',L.confirm,true));
      focus('destination');
    }
    function commit(){
      const correct=mode==='correct';
      if(!['correct','place'].includes(mode)||!able()||correct&&!authorized())return;
      const refuse=(k,v)=>{element('physical').checked=false;error(k,v)};
      const to=locate(element('destination').value),snap=to&&selection.get(to.code);
      if(!snap||snap[0]!==to.id||snap[1]!==to.version)return refuse('destination',L.retry);
      if(correct){
        if(heldKey()!==proof||held.binId||!held.locked||held.certificate!=='matched'||held.order!=='SO-018'||held.allocation!=='AL-79'||held.doc!=='JP-079'||
           held.piece!=='U-019'||element('piece').value.trim()!==held.piece)
          return refuse('piece',t('与原单不符，仍拦截发货。请复核实物标签和原凭据。','與原單不符，仍攔截發貨。請複核實物標籤和原憑據。','Mismatch. Shipping remains on hold. Verify the original item and delivery.'));
      }else if(!valid()||wh.placed||element('actual').value.trim()!=='12'){
        return refuse('actual',t('实点数量须与原单的 12 包一致，请复点。','實點數量須與原單的 12 包一致，請複點。','Recount all 12 packs on the delivery.'));
      }
      if(!element('physical').checked)return refuse('physical',t('请先核对实物。','請先核對實物。','Check the items first.'));
      const entry={binId:to.id,code:to.code,label:name(to),doc:correct?held.doc:doc};
      if(correct){Object.assign(held,entry);held.rev++}
      else wh.placed=entry;
      to.version++;to.history.push((correct?L.correct:L.assign)+' · '+entry.doc+' · '+to.code+' · '+entry.label);
      mode=correct?'fixed':'placed';
      inside(L.done,`<div id="loc-assigned"><strong>${correct?'SO-018 · U-019':'TH-083 · '+unitText(sku,12)} → ${to.code} · ${esc(entry.label)}</strong><p>${correct?L.obligation:L.unchanged}</p></div>`,btn('back',t('完成','完成','Done'),true));
      focus('title');
    }
    function click(id){
      if(id==='loc-place')form(false);
      else if(id==='loc-correct'&&mode==='board')form(true);
      else if(id==='loc-assign')commit();
      else if(id==='loc-continue'&&mode==='board'&&wh.transfer.open?.issue&&able()){
        mode='';transit(wh.transfer.open.from);
      }else return false;
      return true;
    }
    function back(){
      if(!mode)return false;
      const prior=mode;mode='';
      if(['correct','fixed'].includes(prior))board();
      else list('filter');
      return true;
    }
    return {back,click,board,info,placement};
  }
  return {rows,busy,control,L,authorized,able};
};

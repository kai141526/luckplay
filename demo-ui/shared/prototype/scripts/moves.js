// 1.1C. Each physical unit keeps its TH-081 ordinal; the receipt is immutable.
window.LP_MOVES=function({state,example,params,t,active,locate,name,canManage,unitText}){
  const esc=window.PV_DATA.esc, wh=state.warehouse;
  const doc='TH-081',sku='20151',receipt=state.receiptBook[doc], demo=example==='demo';
  if(!wh.transfer&&demo&&receipt?.product===sku&&receipt.qty==='8'){
    const hands=receipt.rows.flatMap(row=>Array.from({length:+row.n},()=>row.binId));
    if(hands.length===8&&hands.every(id=>active().some(b=>b.id===id))){
      wh.transfer={hands,revision:1,open:null,last:14,closed:[],feed:'live',reserved:0,locked:[]};
    }
  }
  const demoTools=demo&&params.get('demoTools')==='1';
  const book=wh.transfer, qty=n=>unitText(sku,n);
  const enabled=()=>!!book&&demo&&canManage()&&params.get('moveRole')!=='view';
  const ids=b=>book?book.hands.flatMap((v,i)=>v===b?.id?[i]:[]):[];
  const touches=(b,o)=>o&&(b.id===o.from.id||b.id===o.to.id);
  function rows(b,original){
    if(!book||!b)return original;
    const keep=original.filter(r=>r.doc!==doc);
    const n=ids(b).length;
    if(n)keep.push({sku,doc,n,current:true});
    return keep;
  }
  const refs=b=>touches(b,book?.open)?[book.open.key]:[];
  function control({element,btn,inside,focus,error,detail}){
    let step='',from=null,n='',target='',why='',preview=null;
    const L={
      move:t('移库','移庫','Transfer'),back:t('返回修改','返回修改','Edit transfer'),
      title:t('宝可梦 151 · 日版原封盒','寶可夢 151 · 日版原封盒','Pokémon 151 · Japanese sealed box'),
      check:t('复核落位','複核落位','Verify arrival'),start:t('确认搬出','確認搬出','Confirm dispatch'),
      again:t('重新核对','重新核對','Check again'),open:t('移动中','移動中','In transit'),
      view:t('查看移库单','檢視移庫單','View transfer'),where:t('目标库位','目標庫位','Destination'),
      item:t('移库数量','移庫數量','Quantity'),held:t('暂不能搬出','暫不能搬出','Transfer blocked'),
      refresh:t('状态有变化，请重新核对。','狀態有變化，請重新核對。','Details changed. Review the transfer again.'),
      reason:t('移库原因','移庫原因','Reason'),done:t('已落位','已落位','Received')
    };
    const reasons=[t('整理货架','整理貨架','Reorganise stock'),t('集中存放','集中存放','Consolidate stock'),t('腾空库位','騰空庫位','Clear location')];
    const identity=()=>`<div class="mv-product"><strong>${L.title}</strong><small>SKU 20151 · TH-081</small></div>`;
    const row=(label,value,id='')=>`<div class="lp-line" ${id?'id="loc-'+id+'"':''}><span>${label}</span><strong>${value}</strong></div>`;
    const opt=(v,label,current)=>`<option value="${v}" ${v===current?'selected':''}>${esc(label)}</option>`;
    const select=(key,label,options)=>`<label>${label}<select id="loc-${key}" data-pv-select-raw="1">${options}</select></label>`;
    const number=(key,label,val)=>`<label>${label}<input inputmode="numeric" autocomplete="off" id="loc-${key}" value="${esc(val)}"></label>`;
    const check=(key,label)=>`<label class="mv-tick"><input type="checkbox" id="loc-${key}">${label}</label>`;
    const alert='<div id="loc-error" role="alert"></div>';
    const location=b=>b.code+' · '+esc(name(b));
    function show(mode,title,body,foot){
      step=mode;inside(title,`<div class="mv-form">${body}</div>`,foot);focus('title');
    }
    const canUse=i=>!book.locked.includes(i);
    const available=b=>ids(b).filter(canUse);
    function action(b,r){
      return enabled()&&r.current&&!book.open&&!b.off&&available(b).length?btn('move',L.move,true):'';
    }
    function history(b){
      if(!book)return '';
      const order=touches(b,book.open)?book.open:null;
      const prior=book.closed.filter(o=>touches(b,o));
      const label=o=>o.key+' · '+esc(o.fromLabel)+' → '+esc(o.toLabel)+' · '+qty(o.n);
      const original=receipt.rows.map(r=>esc(r.loc)+' · '+esc(r.atReceipt)+' · '+qty(+r.n)).join(' / ');
      return (order||prior.length?`<h3>${t('移库记录','移庫紀錄','Transfer history')}</h3><div id="loc-ledger">`:'')+
        (order?`<div class="loc-row"><div><strong>${L.open}</strong><small>${label(order)}</small></div>${enabled()?btn('resume',L.view,true):''}</div>`:'')+
        prior.map(o=>`<small>${o.returned?returned:L.done} · ${label(o)} · ${reasons[o.why]}</small>`).join('')+
        (order||prior.length?`</div><h3>${t('原到货记录','原到貨紀錄','Original receipt')}</h3><small id="loc-original">TH-081 · ${original}</small>`:'');
    }
    function edit(message=''){
      const options=active().filter(b=>b!==from);
      const body=identity()+row(t('源库位','來源庫位','From'),location(from))+row(t('可移数量','可移數量','Movable'),qty(available(from).length))+
        `<div class="mv-fields">${select('dest',L.where,opt('',t('选择库位','選擇庫位','Choose location'),target)+options.map(b=>opt(b.code,b.code+' · '+name(b),target)).join(''))}${number('units',L.item,n)}</div>`+
        select('why',L.reason,reasons.map((r,i)=>opt(String(i),r,why)))+alert;
      show('edit',L.move,body,btn('back',t('取消','取消','Cancel'))+btn('review',t('预览移库','預覽移庫','Review transfer'),true));
      if(message)error('dest',message);
    }
    function evaluate(){
      const to=locate(target),count=Number(n),free=available(from);
      if(!enabled()||book.open||!Number.isInteger(book.reserved)||book.reserved<0||!to||to===from||locate(from.code)!==from||!reasons[why]||
         !/^[1-9][0-9]*$/.test(n)||count>free.length)return null;
      const supply=book.hands.filter((id,i)=>id!=null&&canUse(i)).length;
      const effective=f=>Math.min(6,Math.max(0,f-book.reserved));
      const before=effective(supply),after=effective(supply-count);
      const packs=['151 · '+t('初代精选','初代精選','Original picks'),'151 · '+t('周末限定','週末限定','Weekend special')];
      const known=['live','one','all'].includes(book.feed);
      const affected=!known||after>5||book.feed==='all'?[]:packs.slice(book.feed==='one'?1:0);
      const shortage=supply-count<book.reserved;
      return {source:from.id,dest:to.id,sv:from.version,tv:to.version,revision:book.revision,feed:book.feed,
        n:count,units:free.slice(0,count),before,after,why,known,shortage,affected,ok:known&&!shortage&&!affected.length};
    }
    function scenario(){
      const choices=[['live',t('两包在售','兩包在售','Both live')],['one',t('仅停一包','僅停一包','One paused')],
        ['unknown',t('暂时查不到','暫時查不到','Unavailable')],['all',t('运营已全部停包','營運已全部停包','All paused by operations')]];
      return `<div class="mv-sample">${select('example',t('演示 · 模拟运营状态','演示 · 模擬營運狀態','Demo · Operations status'),choices.map(([v,s])=>opt(v,s,book.feed)).join(''))}</div>`;
    }
    function review(){
      const v=evaluate();preview=v;
      if(!v)return edit(L.refresh);
      const to=locate(target);
      const hint=!v.known?t('暂时查不到关联卡包。请稍后重查。','暫時查不到關聯卡包。請稍後重查。','Pack status unavailable. Check again later.'):
        v.shortage?t('须先保留已预订数量。请减少移库数量。','須先保留已預訂數量。請減少移庫數量。','Reserved units are protected. Reduce the transfer quantity.'):
        v.affected.length?t('可用量将降至 5 盒或以下。请运营先停用下列卡包，再重新核对。','可用量將降至 5 盒或以下。請營運先停用下列卡包，再重新核對。','At most 5 boxes would remain available. Ask operations to pause these packs, then check again.'):'';
      const impact=identity()+row(L.item,qty(v.n)+' · '+reasons[why])+row(from.code,ids(from).length+' → '+(ids(from).length-v.n))+
        row(to.code,ids(to).length+' → '+(ids(to).length+v.n))+
        (v.before===v.after&&v.ok?'':row(t('搬运期间可抽数量','搬運期間可抽數量','Available for draws during transfer'),v.before+' → '+v.after,'impact'));
      const explanation=hint?`<p class="loc-warn" role="alert">${hint}</p>${v.affected.map(s=>`<div class="mv-pack" data-affected>${s}</div>`).join('')}`:
        `<small>${v.feed==='all'?t('运营已停包，落位后仍保持停用。','營運已停包，落位後仍保持停用。','Packs stay paused after receipt.'):t('搬出后须在目标库位清点，确认后才计入目标数量。','搬出後須在目標庫位清點，確認後才計入目標數量。','Count the boxes at the destination before adding them to its stock.')}</small>`;
      show('preview',v.ok?t('确认移库','確認移庫','Check transfer'):L.held,
        impact+'<div id="loc-verdict">'+explanation+'</div>'+(demoTools&&v.ok?check('offline',t('演示搬出时断线','演示搬出時斷線','Simulate a lost reply')):'')+
        (demoTools&&(v.after<=5||!v.known)?scenario():'')+alert,btn('revise',L.back)+(v.ok?btn('start',L.start,true):btn('refresh',L.again,true)));
    }
    function query(){
      const o=book.open;
      show('lost',t('结果待查','結果待查','Status unknown'),identity()+row(t('移库单','移庫單','Transfer'),o.key)+
        `<p>${t('连接中断。先查原单，不要再搬一次。','連線中斷。先查原單，不要再搬一次。','Connection lost. Check this transfer before moving any stock.')}</p>`,
        btn('back',t('稍后查询','稍後查詢','Check later'))+btn('lookup',t('查询原单','查詢原單','Check transfer'),true));
    }
    const returned=t('已退回原位','已退回原位','Returned to source');
    function issue(o){
      o.issue=true;
      show('issue',t('异常复点','異常複點','Recount')+' · '+o.key,identity()+
        row(L.item,qty(o.n))+row(t('原移库路线','原移庫路線','Transfer route'),o.from.code+' → '+o.to.code)+
        `<p class="loc-warn">${t('仍在途中。未找到全部货品或发现损坏时，请保留原单，交履约人员核实。','仍在途中。未找到全部貨品或發現損壞時，請保留原單，交履約人員核實。','Still in transit. If anything is missing or damaged, keep the transfer open for fulfilment review.')}</p>`,
        btn('back',t('稍后复点','稍後複點','Count later'))+btn('return',t('复核退回','複核退回','Check return'))+btn('found',L.check,true));
    }
    function verify(o,reverse=false){
      const dest=reverse?o.from:o.to;
      const where=reverse?t('退回库位','退回庫位','Return location'):L.where;
      const label=reverse?t('已全部退回并在源库位复点','已全部退回並在來源庫位複點','I counted every item back at the source.'):t('已在目标库位核对货品和数量','已在目標庫位核對貨品和數量','I verified the items and count at the destination.');
      show(reverse?'return':'transit',L.open+' · '+o.key,identity()+row(t('搬出库位','搬出庫位','From'),location(o.from))+row(where,location(dest))+
        row(L.item,qty(o.n))+
        number('counted',t('实点数量','實點數量','Units counted'),'')+alert+
        check('verified',label),
        btn('back',t('稍后复核','稍後複核','Review later'))+btn('exception',t('异常复点','異常複點','Recount'))+btn('land',reverse?t('确认退回','確認退回','Confirm return'):t('确认落位','確認落位','Confirm receipt'),true));
    }
    function complete(){
      const o=book.open;if(!o||!enabled())return;
      if(element('counted').value!==String(o.n)){
        if(element('counted').value.trim())o.issue=true;
        element('verified').checked=false;
        return error('counted',t('数量不符，请现场复点。货品仍在移动中。','數量不符，請現場複點。貨品仍在移動中。','Count mismatch. Recount on site. Stock is still in transit.'));
      }
      if(!element('verified').checked)return error('verified',t('请先核对实物。','請先核對實物。','Verify the stock first.'));
      if(locate(o.from.code)!==o.from||locate(o.to.code)!==o.to||o.units.some(i=>book.hands[i]!==null))return error('counted',L.refresh);
      if(o.tv!==o.to.version||o.sv!==o.from.version){
        o.tv=o.to.version;o.sv=o.from.version;verify(o,step==='return');return error('counted',L.refresh);
      }
      o.returned=step==='return';
      for(const i of o.units)book.hands[i]=(o.returned?o.from:o.to).id;
      book.open=null;book.closed.unshift(o);book.revision++;
      o.to.version++;o.from.version++;
      show('done',(o.returned?returned:L.done)+' · '+o.key,identity()+row(o.from.code,qty(ids(o.from).length))+row(o.to.code,qty(ids(o.to).length))+
        row(t('本批合计','本批合計','Batch total'),qty(book.hands.length),'finished')+
        (book.feed==='all'?`<p id="loc-still-off">${t('卡包保持停用，须由运营复核后重开。','卡包保持停用，須由營運複核後重開。','Packs remain paused pending operations review.')}</p>`:''),
        btn('back',t('完成','完成','Done'),true));
    }
    function begin(){
      const v=evaluate();
      if(!v?.ok||JSON.stringify(v)!==JSON.stringify(preview)){
        review();if(element('error'))element('error').textContent=L.refresh;return;
      }
      const lost=demoTools&&!!element('offline')?.checked,to=locate(target);
      from.version++;to.version++;book.revision++;
      const o={key:'MV-'+String(++book.last).padStart(3,'0'),from,to,fromLabel:from.code+" · "+name(from),toLabel:to.code+" · "+name(to),n:v.n,why,units:v.units,sv:from.version,tv:to.version,lost};
      for(const i of o.units)book.hands[i]=null;
      book.open=o;lost?query():verify(o);
    }
    function click(id,b){
      if(!enabled())return false;
      if(id==='loc-move'&&b&&!b.off&&available(b).length&&!book.open){
        from=b;n='';why='0';target='';edit();
      }else if(id==='loc-resume'&&touches(b,book.open)){
        from=b;book.open.lost?query():book.open.issue?issue(book.open):verify(book.open);
      }else if(id==='loc-review'&&step==='edit'){
        target=element('dest').value;n=element('units').value.trim();why=element('why').value;
        if(!locate(target)||target===from.code)return error('dest',t('请选择其他启用中的库位。','請選擇其他啟用中的庫位。','Choose a different active location.'));
        if(!/^[1-9][0-9]*$/.test(n)||Number(n)>available(from).length)return error('units',t('请输入不超过可移数量的正整数。','請輸入不超過可移數量的正整數。','Enter a whole number within the movable quantity.'));
        review();
      }else if(id==='loc-revise'&&step==='preview')edit();
      else if(id==='loc-refresh'&&step==='preview')review();
      else if(id==='loc-start'&&step==='preview')begin();
      else if(id==='loc-lookup'&&step==='lost'&&book.open){book.open.lost=false;verify(book.open)}
      else if(id==='loc-exception'&&['transit','return'].includes(step)&&book.open)issue(book.open);
      else if(['loc-found','loc-return'].includes(id)&&step==='issue'&&book.open)verify(book.open,id==='loc-return');
      else if(id==='loc-land'&&['transit','return'].includes(step))complete();
      else return false;
      return true;
    }
    function change(el){
      if(!demoTools||!enabled()||step!=='preview'||el.id!=='loc-example')return;
      book.feed=el.value;book.revision++;preview=null;
      element('start')?.remove();element('offline')?.parentElement.remove();
      element('verdict').replaceChildren();
      element('title').textContent=t('待重新核对','待重新核對','Recheck required');
      element('error').textContent=L.refresh;
      const refresh=element('refresh');
      if(!refresh)element('revise').insertAdjacentHTML('afterend',btn('refresh',L.again,true));
    }
    function back(){
      if(!step)return false;
      if(step==='preview'){edit();return true}
      step='';detail(from);return true;
    }
    return {click,back,change,action,history};
  }
  return {rows,refs,control};
};

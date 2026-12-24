window.PV_BUDGET_DIALOG = function (nowStr, recordProcurementPaidOnce) {
  const { budgetText, localizeBudget } = window.PV_BUDGET_LANGUAGE;

  // UX51 · Purchase detail belongs to the current parcel line. No request leaves the prototype.
  function openBudget(row, trigger, rerender, fallback, lang) {
    const budget = Math.round(Number(row.cMaxRM)*100)
    if (row.status!=='TO_BUY'||!Number.isSafeInteger(budget)||budget<=0) return
    const host=document.createElement('dialog')
    host.setAttribute('aria-label','采购报价与购前授权')
    host.setAttribute('data-purchase-detail',row.id)
    host.style.cssText='box-sizing:border-box;padding:0;border:none;width:min(780px,100vw);max-width:100vw;max-height:95dvh;border-radius:12px;margin:auto;overflow:auto;background:#fff;color:#19191c;box-shadow:0 24px 90px #0003'
    const surface=document.createElement('div')
    const root=surface.attachShadow({mode:'open'})
    host.lang=lang||'zh-Hans'
    host.append(surface);document.body.append(host)
    host.onclose=()=>{
      const short=host.returnValue==='short'
      host.remove()
      rerender()
      const target=Array.from(document.querySelectorAll('[data-proc-budget],[data-proc-arrive]')).find(el=>(el.dataset.procBudget||el.dataset.procArrive)===row.id && (!el.dataset.procParcel||el.dataset.procParcel===row.parcelId))
      const next=target?.disabled ? target.closest('tr')?.querySelector('input') : target
      if(next)next.focus();else if(trigger.isConnected)trigger.focus()
      if(short)fallback(row)
    }
    root.innerHTML=`<style>
*{box-sizing:border-box}:host{margin:0;background:#fafafa;color:#18181b;font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
button,input,select,textarea{font:inherit;color:inherit;background:#fff;border:1px solid #d8d8dc;border-radius:7px;padding:9px 14px;min-height:40px}
button,select{cursor:pointer}button{font-weight:550}button:hover{background:#f4f4f5}button:disabled{opacity:.52;cursor:default}button.major{background:#19191c;color:white;border-color:#19191c}button.major:hover{background:#343438}.destructive{color:#b42318}button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #265ce1;outline-offset:3px}
h1,h2,h3,p{margin:0}p,li,.message{overflow-wrap:anywhere}[hidden]{display:none!important}h1{font-size:24px;letter-spacing:-.6px}h2{font-size:17px}h3{font-size:14px}.deadline{margin-left:14px;white-space:nowrap}.muted,small{font-size:13px;color:#62626b}header{display:flex;min-height:60px;align-items:center;gap:16px;padding:10px 3vw;background:#fff;border-bottom:1px solid #e4e4e7}
.brand,.flex,.right,.bar,.group{display:flex;align-items:center;gap:10px}.flex,.bar{justify-content:space-between}.bar{margin-bottom:20px}.brand{font-size:17px}.right{margin-left:auto}.divider{height:20px;border-left:1px solid #ddd}
main{max-width:1220px;padding:28px 32px;margin:auto}.tag{font-size:12px;border-radius:5px;padding:3px 8px;font-weight:600;white-space:nowrap;display:inline-block;background:#eeeef1;color:#494950}.amber{background:#fef1d9;color:#8b4406}.blue{background:#e8efff;color:#1846b4}.green{background:#e0f5e8;color:#126638}.red{background:#fff0ed;color:#a52b19}
.board{display:grid;grid-template-columns:292px 1fr;gap:20px;align-items:start}.panel{background:white;border:1px solid #dedee2;border-radius:11px;overflow:hidden;min-width:0}.section{padding:20px 24px}.section+.section,.rule{border-top:1px solid #e7e7ea}
.order{width:100%;display:block;border:none;border-radius:0;border-top:1px solid #e8e8eb;padding:16px;text-align:left;font-size:13px}.order[aria-current=true]{background:#f0f5ff;box-shadow:inset 3px 0 #245cdd}.order strong{display:block;font-size:14px;margin:7px 0 3px}.queue h2{padding:14px 16px;font-size:15px}
.id{font:12px ui-monospace,SFMono-Regular,monospace;color:#666670}.figures{display:grid;grid-template-columns:repeat(3,1fr);margin-top:18px;background:#f8f8f9;border-radius:8px;border:1px solid #e9e9ec;padding:16px 0}
.figures>div{padding:0 19px}.figures>div+div{border-left:1px solid #dedee4}.figures b{display:block;font-size:21px;letter-spacing:-.45px;overflow-wrap:anywhere}.excess{color:#a3490c}.minor{font-size:12px;font-weight:500;letter-spacing:0}
.row{display:grid;grid-template-columns:1fr 1.6fr;gap:16px;margin:12px 0}label{display:block;font-weight:550;font-size:13px}label input,textarea{width:100%;display:block;margin-top:6px;font-weight:400}.message{border-radius:7px;padding:12px 14px;margin:14px 0;font-size:13px;line-height:1.65}.message:empty{display:none}
.steps{display:grid;grid-template-columns:repeat(3,1fr);margin-top:14px}.step{position:relative;display:flex;gap:9px}.step span{display:block;font-size:12px;color:#62626b;margin-top:3px}.circle{width:25px;height:25px;display:grid;place-items:center;border:1px solid #d7d7dc;color:#71717a;border-radius:50%;font:600 13px system-ui}.done .circle{background:#157c4c;color:#fff;border:0}.now .circle{background:#e8efff;color:#1d4ed8;border-color:#b3c9fb}.actions{display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap;margin-top:16px}.actions .first{margin-right:auto}
select{padding:6px 12px;font-size:13px}.test{font-weight:400;display:flex;gap:8px;align-items:center}.foot{margin:18px 0;display:flex;gap:12px;align-items:center;flex-wrap:wrap;color:#55555e;font-size:13px}.link{background:transparent;border:none;color:#2148a1;padding:6px 2px}
dialog{width:min(420px,94%);border:1px solid #ddd;border-radius:14px;padding:22px;box-shadow:0 22px 60px #0002}dialog::backdrop{background:#10101766}dialog p{margin:12px 0}summary{cursor:pointer;font-weight:500}ol{padding-left:20px;margin-bottom:0}li{margin:6px 0}.block{display:block}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.place{padding:34px 18px;text-align:center}#status{color:#9e2e12;font-weight:600}#status:empty{display:none}
@media(max-width:940px){.board{grid-template-columns:230px 1fr}.section{padding:18px}.figures>div{padding:0 10px}.figures b{font-size:18px}.crumb,.divider{display:none}main{padding:20px 16px}}
@media(max-width:760px){.deadline{display:block;margin:4px 0 0}.message{word-break:normal}header{flex-wrap:wrap;gap:8px;padding:10px 14px}.brand{font-size:15px}.right{width:100%;justify-content:space-between}.board,.row{grid-template-columns:1fr}.board{gap:12px}.queue h2{display:none}.queue{display:flex;overflow-x:auto}.order{flex:1;padding:11px 10px;min-width:128px;border-top:0}.order strong,.order .muted{display:none}.order .flex{align-items:start;flex-direction:column;gap:5px}.order .id{font-size:11px}.section{padding:15px}.bar{margin-bottom:12px}main{padding:16px 12px}h1{font-size:22px}h2{font-size:16px}.section>.flex{align-items:flex-start;flex-wrap:wrap}.figures{padding:12px 0;gap:0}.figures b{font-size:17px}.figures .minor{display:block;font-size:11px;color:#62626b}.figures>div{padding:0 9px}.figures small{font-size:12px}.steps{gap:9px}.step{flex-direction:column;gap:5px;font-size:13px}.step span{line-height:1.4}.actions{display:grid;grid-template-columns:1fr 1fr}.actions button{padding:9px 8px}.actions .first{margin:0}.actions .major:last-child:nth-child(odd){grid-column:1/-1}.foot{gap:8px}.foot small{flex-basis:100%}button,select,input{min-height:44px}input{font-size:16px}.row{gap:10px}.tag{white-space:normal}.message{margin:10px 0}.test{gap:5px}.right select{max-width:168px}}
@media(max-width:365px){.right,.flex{flex-wrap:wrap}.figures b{font-size:15px}.figures>div{padding:0 5px}.id{overflow-wrap:anywhere}}

 :host{display:block;text-align:left;color-scheme:light}
 header{padding:12px 20px;flex-wrap:wrap;gap:10px}
 main{padding:0}
 .section{background:#fff}
 .section h2{max-width:85%;overflow-wrap:anywhere}
 .foot{padding:0 24px 16px;margin:12px 0 0;gap:8px}
 .foot small{font-size:12px}
 .actions,.right{flex-wrap:wrap}
 select{max-width:100%}
 .test{min-width:0;flex-wrap:wrap}
 #mode,#role{max-width:min(230px,100%)}
 @media(max-width:760px){header,.foot{padding:12px 14px}.right{width:auto;margin:0}.right>.tag{display:none}.foot{margin:0}.section h2{max-width:100%}.figures>div{min-width:0}.test{width:100%}.figures{grid-template-columns:repeat(3,minmax(0,1fr))}}
</style><header><button type="button" id="back">‹ 返回采购清单</button><div class="right"><span class="tag blue">采购核验</span><label class="test">演练身份<select id="role"><option value="buyer">买手 · 林</option><option value="fin">财务 · 周</option><option value="risk">风控 · 陈</option><option value="self">买手兼财务 · 林</option><option value="dual">财务兼风控 · 周（以风控处理）</option><option value="none">无采购权限</option></select></label></div></header>
<main><section id="work" aria-label="采购详情"></section><div class="foot"><label class="test">演练条件<select id="mode"><option value="ok">正常</option><option value="gap">原担保少 THB 5</option><option value="surplus">担保高于上限 THB 5</option><option value="revoked">审批人已撤权</option><option value="funds">预留不足</option><option value="cover">覆盖率不足</option><option value="offline">响应丢失</option><option value="stale">任务版本已变</option><option value="expired">采购超时</option></select></label><small>模拟数据仅在本页生效。切换身份接力操作，刷新页面可重新开始。</small></div>
<div role="status" id="say" class="sr"></div></main>
<dialog id="dialog" aria-labelledby="title"><h2 id="title"></h2><p id="desc"></p><label id="why"><span id="reasonLabel">驳回原因</span><input id="reason" maxlength="80" autocomplete="off"></label><p id="status" role="alert"></p><div class="actions"><button id="cancel">取消</button><button class="major" id="confirm">确认</button></div></dialog>
`

    const $=id=>root.getElementById(id)
    const names={buyer:'买手林',fin:'财务周',risk:'风控陈',self:'买手林',dual:'风控周'}
    const statuses={audit:'财务核算中',dispute:'异常待核',draft:'待报价',pending:'审批中',declined:'已驳回',check:'待重验',allowed:'可采购',bought:'待到仓',short:'缺货待处理',stale:'待核对',expired:'已超时'}
    const colors={audit:'red',dispute:'red',draft:'amber',pending:'blue',declined:'red',check:'amber',allowed:'green',bought:'blue',short:'amber',stale:'red',expired:'red'}
    const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
    const money=n=>n==null?'—':(n/100).toLocaleString('en-TH',{minimumFractionDigits:2,maximumFractionDigits:2})
    function cents(value){
     if(!/^(0|[1-9][0-9]{0,6})(\.[0-9]{1,2})?$/.test(value))return null
     const [x,y='']=value.split('.'),n=Number(x)*100+Number(y.padEnd(2,'0'))
     return n>0?n:null
    }

    let deferred=null
    const role=()=>$('role').value,mode=()=>$('mode').value,current=()=>record
    const record=row._budget||(row._budget={
     title:esc(row.title),grade:esc(row.gradeTarget),code:esc(row.id),parcel:esc(row.parcelId),
     budget,held:budget,draft:((budget+500)/100).toFixed(2),note:budgetText('供应商最新报价，含到仓费用。',lang),
     state:row.slaHoursLeft>0?'draft':'expired',days:Number(row.slaHoursLeft),events:[],fin:false,risk:false,rev:0,sequence:0,spent:null
    })
    const needsApproval=(r,q)=>q>r.budget||q>r.held
    const signer=u=>u==='dual'?'risk':u
    const samePerson=(r,u)=>u==='dual'&&r.fin||u==='fin'&&r.riskBy==='dual'
    const label=r=>r.unknown?'结果待核':statuses[r.state]
    function tag(r){if(r.unknown)return '<span class="tag amber">结果待核</span>';return '<span class="tag '+colors[r.state]+'">'+statuses[r.state]+'</span>'}
    function btn(a,t,cl=''){return '<button type="button" data-act="'+a+'" class="'+cl+'">'+t+'</button>'}
    const hint=(t,cl='blue')=>'<div class="message '+cl+'">'+t+'</div>'
    function signstep(n,text,ok,detail,active){
     return '<div class="step '+(ok?'done':active?'now':'')+'"><div aria-hidden="true" class="circle">'+(ok?'✓':n)+'</div><div><b>'+text+'</b><span>'+detail+'</span></div></div>'
    }
    function say(t){$('say').textContent=budgetText(t,lang)}
    function draw(focus=false){
     say('');$('desc').textContent='';$('status').textContent='';$('reason').value=''
     const r=current(),u=role(),s=r.state,canBuy=u==='buyer'||u==='self',mine=canBuy&&['draft','declined'].includes(s)
     row._budgetLabel=label(r)
     if(u==='none'){
     $('work').innerHTML='<div class="place"><h2>没有可查看的采购任务</h2><p class="muted">当前身份无采购权限。</p></div>';localizeBudget(root,lang);return}
     let amount=cents(r.draft),delta=amount==null?null:Math.max(0,amount-r.budget)
     let content='<div class="section"><div class="flex"><h2 tabindex="-1" id="heading">'+r.title+'</h2>'+tag(r)+'</div><p class="muted" style="margin-top:5px">'+r.code+'　'+r.parcel+'<span class="deadline">'+(s==='expired'||r.expired?'采购时限已过':'剩余 '+r.days+' 小时')+'</span></p>'
     content+='<div class="figures">'+[['原单上限',r.budget],['本次报价',amount],['超出上限',delta]].map(([title,n],i)=>'<div><small>'+title+'</small><b id="num'+i+'" class="'+(i===2?'excess':'')+'"><span class="minor">THB </span>'+money(n)+'</b></div>').join('')+'</div></div>'
     let form='',actions='',message=''
     if(r.unknown){
     message=hint('上次请求的响应丢失。结果待核，禁止购买或重复提交。请查询原单。','amber')
     actions=btn('lookup','查询原单','major')
     }else if(mine){
     if(s==='declined')message=hint('申请已驳回 · '+esc(r.decline)+'。调整报价或说明后重新提交。','red')
     form='<h2>购前报价</h2><div class="row"><label>供应商报价（THB）<input id="quote" inputmode="decimal" autocomplete="off" value="'+esc(r.draft)+'"></label><label>追加原因<textarea maxlength="80" id="note" rows="2" style="resize:vertical" placeholder="填写超出原上限的原因">'+esc(r.note)+'</textarea></label></div><div role="status" id="guide" class="message amber"></div>'
     actions=btn('short','登记缺货','destructive first')+btn('request','申请追加','major')
     }else if(s==='draft'||s==='declined'){
     message=hint(s==='draft'?'买手尚未提交申请。':'已驳回 · '+esc(r.decline))
     }else if(s==='pending'){
     if(u==='self'){actions=btn('withdraw','撤回申请');message=hint('你是这笔申请的买手，不能参与审批。请由其他财务人员处理。','amber')}
     else if(canBuy){message=hint('等待'+(!r.fin&&!r.risk?'财务和风控':r.fin?'风控':'财务')+'审批。暂不可采购。');actions=btn('withdraw','撤回申请')}
     else if(samePerson(r,u))message=hint('同一人不能同时批准财务和风控。请换另一位审批人。','amber')
     else if(r[signer(u)])message=hint('你已批准。仍需另一位审批人处理，本单尚未取得购买授权。')
     else{
     message=hint((u==='fin'?'核对原预留和本次差额。独立泰铢采购款可用 THB&nbsp;'+(mode()==='funds'?'0.00':'1,420.00')+'。':'核对原供给修订及成本上界。预估全站覆盖率 128.2%，法币 131.2%，门槛 110%。')+' 签署仅对本次报价有效。')
     actions=btn('decline','驳回','destructive')+btn('sign',(u==='fin'?'财务':'风控')+'批准','major')
     }
     }else if(s==='check'){
     message=hint(esc(r.error)+'。未增加预留，不可购买。请在条件恢复后重新核验。','red')
     if(canBuy||r.rev)actions=(canBuy?btn('requote','更换报价'):'')+btn('recheck','重新核验','major')
     }else if(s==='allowed'){
     message=hint('已完成预留及重验，本单最多可按 THB '+money(r.limit)+' 购买。实际购入后再登记成本。','green')
     if(canBuy){
     form='<label>实采成本（THB）<input id="actual" inputmode="decimal" placeholder="实际买到后填写"></label>'
     actions=btn('exception','已花款异常核对','destructive first')+btn('uncertain','付款结果不明')+btn('requote','更换报价')+btn('bought','确认已买','major')
     }
     }else if(s==='bought'){
     message=hint('已记录实采 THB '+money(r.spent)+'，等待仓库独立验货。返回采购清单核验到仓，验收前不能发货。','green')
     }else if(s==='dispute'||s==='audit'){
     message=hint((r.reported?'申报异常实采 THB '+money(r.reported):'付款结果不明')+'。本单与预留已冻结，禁止重复购买、换价或转缺货。'+(s==='audit'?'财务已确认支出，待人工核算差异。':'等待财务核对原始凭证。'),'red')
     if(s==='dispute'&&u==='fin')actions=btn('unpaid','确认未支出且无在途')+btn('paid','确认已支出，转核算','major')
     }
     else if(s==='short'){message=hint('已转缺货处理，等待原有流程处理。没有发起退款或采购。','amber')}
     else if(s==='expired'){message=hint('采购时间已过，原申请已失效。按原单进入超时核对。','red')}
     else{message=hint('订单版本变化或审批人已撤权，原审批已失效。请先刷新，再重新核对报价。','amber');actions=btn('reload','刷新原单','major')}
     const submitted=r.rev>0&&!['draft','declined','short','expired','stale'].includes(s)&&!r.unknown
     if(submitted){
     content+='<div class="section"><div class="flex"><h3>申请 #'+r.rev+'　·　买手林</h3><small>原供给修订 R3</small></div><p class="muted">'+esc(r.reason)+'</p><p class="muted">原担保 THB '+money(r.held)+'　'+(r.limit?'已补预留 THB ':'须补预留 THB ')+money(Math.max(0,amount-r.held))+'</p>'
     const ok=!!r.limit&&(s==='allowed'||s==='bought'),frozen=s==='dispute'||s==='audit'
     content+='<div class="steps">'+signstep(1,'财务审批',r.fin,r.fin?'周 · 已批准':r.deniedBy==='fin'?'已驳回':s==='pending'?'待处理':'已停止',s==='pending')+signstep(2,'风控审批',r.risk,r.risk?(r.riskBy==='dual'?'周':'陈')+' · 已批准':r.deniedBy==='risk'?'已驳回':s==='pending'?'待处理':'已停止',s==='pending')+signstep(3,'预留与重验',ok,frozen?'已冻结':ok?'已通过':s==='check'?'未通过':'未执行',s==='check')+'</div></div>'
     }
     content+='<div class="section">'+form+message+'<p role="alert" id="error" class="destructive"></p><div class="actions">'+actions+'</div></div>'
     if(!r.unknown)content+='<div class="section"><details '+(r.events.length?'open':'')+'><summary>操作记录 · '+r.events.length+'</summary>'+(r.events.length?'<ol>'+r.events.map(ev=>'<li>'+esc(ev)+'</li>').join('')+'</ol>':'<p class="muted">尚未提交报价。实采成本未登记。</p>')+'</details></div>'
     $('work').innerHTML=content
     if($('quote')){
     $('quote').oninput=()=>{r.draft=$('quote').value;update()}
     $('note').oninput=()=>{r.note=$('note').value}
     function update(){
     const v=cents(r.draft),extra=v===null?null:Math.max(v-r.budget,0)
     $('num1').lastChild.textContent=money(v);$('num2').lastChild.textContent=money(extra)
     $('guide').textContent=v===null?'输入大于零的金额，最多两位小数。':needsApproval(r,v)?(extra?'超出原上限 THB '+money(extra):'未超上限，原担保不足')+'，已担保 THB '+money(r.held)+'，须补预留 THB '+money(Math.max(0,v-r.held))+'。财务和风控分别批准，补足预留并重验后才可采购。':'报价在原上限内，可直接核验购前授权。'
     const submit=root.querySelector('[data-act=request]')
     submit.textContent=needsApproval(r,v)?'申请追加预算':'核验购前授权';submit.disabled=!v
     $('note').disabled=!needsApproval(r,v)
     localizeBudget($('guide'),lang);localizeBudget(submit,lang)
     }
     update()
     }
     localizeBudget(root,lang)
     if(focus){$('heading').focus({preventScroll:true});host.scrollTop=0}
    }
    function modal(title,description,ok,action,need=false,field='驳回原因'){
     $('reasonLabel').textContent=field
     $('title').textContent=title;$('desc').textContent=description;$('confirm').textContent=ok
     $('why').hidden=!need;$('why').style.display=need?'block':'none';$('reason').value='';$('status').textContent=''
     deferred=action;localizeBudget(root,lang);$('dialog').showModal();$(need?'reason':'cancel').focus()
    }
    $('cancel').onclick=()=>$('dialog').close()
    $('confirm').onclick=()=>{
     const reason=$('reason').value.trim()
     if(!$('why').hidden&&!reason){$('status').textContent=lang==='en'?'Enter the required information.':lang==='ms'?'Masukkan maklumat yang diperlukan.':(lang==='zh-Hant'?'請填寫':'请填写')+$('reasonLabel').textContent+'。';$('reason').focus();return}
     const fn=deferred;deferred=null;$('dialog').close();if(fn)fn(reason)
    }
    function check(r){
     const short=Math.max(0,cents(r.draft)-r.held)>(mode()==='funds'?0:142000)
     if(short||mode()==='cover'){
     r.error=short?'独立采购款预留不足':'模拟重验覆盖率 109.9%，低于 110%'
     r.state='check';r.events.push(r.error+'，本次未占用资金');return
     }
     r.state='allowed';r.limit=cents(r.draft)
     r.events.push('核验通过 · 新增预留 THB '+money(Math.max(0,r.limit-r.held))+' · 购前授权 THB '+money(r.limit))
    }
    function paint(msg){
     const r=current()
     if(mode()==='offline'){r.unknown=true;$('mode').value='ok'}
     settle();draw(true);say(r.unknown?'结果待核，请查询原单':msg||statuses[r.state])
    }
    function apply(a){
     const r=current(),u=role(),v=cents(r.draft)
     const err=t=>{$('error').textContent=budgetText(t,lang);say(t)}
     if(a==='lookup'){r.unknown=false;invalidate(r);draw(true);say('原单已查回，'+statuses[r.state]);return}
     if(a==='reload'){r.state=r.expired?'expired':'draft';r.limit=null;r.fin=r.risk=false;$('mode').value='ok';draw(true);return}
     if(a==='paid'||a==='unpaid'){
     if(u!=='fin'||r.state!=='dispute')return
     const paid=a==='paid'
     modal(paid?'确认已支出':'核实未支出且无在途',paid?'只转交差异核算，保留冻结，不补款或追认。':'请确认财务流水和供应商均已核实，无扣款且无在途。作废原授权，释放未用追加预留。','登记财务核对',reason=>{
     r.events.push('财务周 · '+(paid?'确认已支出，转差异核算':'核实未支付，作废授权')+' · '+reason)
     if(paid)r.state='audit'
     else{r.state=r.expired?'expired':'draft';r.limit=null;r.fin=r.risk=false;r.rev=0;r.riskBy='';r.reported=null}
     paint()
     },true,'核对凭证编号');return
     }
     if(a==='uncertain'){
     modal('冻结采购单','结果未知，保留预留并交财务核查。禁止重买或转缺货。','登记并冻结',reason=>{r.reported=null;r.state='dispute';r.events.push('付款结果待核 · '+reason);paint()},true,'付款凭证或核查线索');return
     }
     if(a==='exception'){
     const actual=cents($('actual').value)
     if(!actual)return err('请先填写已实际支付的金额。')
     modal('登记异常实采','保留当前预留，交人工核对 THB '+money(actual)+' 的实采事实。不会追认授权或自动付款。','模拟登记异常',reason=>{r.reported=actual;r.state='dispute';r.events.push('异常待核 · 买手林申报 THB '+money(actual)+' · '+reason);paint()},true,'付款凭证编号')
     return
     }
     if(a==='request'){
     if(!v)return err('请核对报价。')
     if(needsApproval(r,v)&&!r.note.trim())return err('请填写追加原因。')
     r.fin=r.risk=false;r.riskBy='';r.deniedBy='';r.decline=''
     if(!needsApproval(r,v)){r.rev=0;check(r)}
     else{r.state='pending';r.rev=++r.sequence;r.reason=r.note.trim();r.events.push('买手林提交 #'+r.rev+' · 报价 THB '+money(v)+'，超额 THB '+money(Math.max(0,v-r.budget))+'，须补预留 THB '+money(Math.max(0,v-r.held)))}
     paint()
     }else if(a==='requote'){
     modal('更换报价','先确认尚未购买。更换将作废这笔购前授权和原审批，释放未使用的追加预留。','作废并重新报价',()=>{r.state='draft';r.fin=r.risk=false;r.limit=null;r.riskBy='';r.events.push('原报价及授权已失效，释放未用追加预留');paint()})
     }else if(a==='withdraw'){
     r.state='draft';r.fin=r.risk=false;r.riskBy='';r.events.push('买手林撤回申请，原审批失效');paint()
     }else if(a==='short'){
     if(!r.unknown&&['draft','declined'].includes(r.state)){host.close('short')}
     }else if(a==='sign'||a==='decline'){
     if(!['fin','risk','dual'].includes(u)||samePerson(r,u)||r[signer(u)]||r.state!=='pending')return err('当前身份不能签署此申请。')
     const no=a==='decline'
     modal(no?'驳回追加申请':'确认'+(u==='fin'?'财务':'风控')+'审批',r.code+' · 申请 #'+r.rev+'。报价 THB '+money(v)+'，超出原上限 THB '+money(Math.max(0,v-r.budget))+'，须补足 THB '+money(Math.max(0,v-r.held))+'。'+(no?'驳回不影响原单。':'正式操作须使用已登记的硬件凭据。'),no?'确认驳回':'模拟签署',reason=>{
     if(no){r.state='declined';r.decline=reason;r.deniedBy=u;r.events.push(names[u]+'驳回 · '+reason)}
     else{r[signer(u)]=true;if(signer(u)==='risk')r.riskBy=u;r.events.push(names[u]+'批准申请 #'+r.rev);if(r.fin&&r.risk)check(r)}
     paint()
     },no)
     }else if(a==='recheck'){check(r);paint()}
     else if(a==='bought'){
     const actual=cents($('actual').value)
     if(!actual||actual>r.limit)return err('实采须大于零且不超过 THB '+money(r.limit)+'。已花款请登记异常，禁止换价追认。')
     modal('确认已买','实采成本 THB '+money(actual)+'。登记后进入待到仓，仍需仓库验收。','记录模拟采购',()=>{r.spent=actual;r.state='bought';r.events.push('买手林登记实采 THB '+money(actual)+' · 未用额度 THB '+money(r.limit-actual));paint()})
     }
    }

    function settle(){
     if(!record.unknown&&record.state==='bought'&&row.status==='TO_BUY'){
     row.actualCostRM=record.spent/100;row.status='BOUGHT';row.buyer='林';row.boughtAt=nowStr()
     recordProcurementPaidOnce(row)
     }
    }
    $('work').onclick=e=>{const b=e.target.closest('button[data-act]');if(b){apply(b.dataset.act);settle()}}
    $('role').onchange=()=>draw()
    $('back').onclick=()=>host.close()
    $('mode').onchange=()=>{
     const r=current(),m=mode()
     if(m==='gap'||m==='surplus'){
     if(r.state==='draft'&&!r.unknown)r.held=Math.max(0,r.budget+(m==='gap'?-500:500))
     else{$('mode').value='ok';say('仅在初始报价时可设置担保。');return}
     $('mode').value='ok'
     }
     if(['expired','revoked','stale'].includes(m)){
       if(m==='expired')r.expired=true
       r.invalid=m
       if(!r.unknown)invalidate(r)
       $('mode').value='ok'
     }
     draw()
    }
    function invalidate(r){
      if(!r.invalid)return
      const cause=r.invalid
      r.invalid=null
      if(['bought','expired'].includes(r.state))return
      if(['dispute','audit'].includes(r.state)){r.events.push('冻结持续，原单禁止重买');return}
      if(r.state==='allowed'){
        r.state='dispute';r.reported=null;r.events.push('授权失效，先核对是否已经支出')
        return
      }
      r.state=r.expired?'expired':'stale'
      r.limit=null;r.fin=r.risk=false
      r.events.push(cause==='revoked'?'审批人失权，原决定已失效':'原任务失效，不能继续采购')
    }
    draw()
    host.showModal()
    $('back').focus()
  }

  return openBudget;
};

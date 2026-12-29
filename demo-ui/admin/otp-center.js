/* Offline UI fixture. Never calls a provider or persists personal information. */
(() => {
  const sites = new Map();
  const countries={'+66':'泰国 TH Thailand','+60':'马来西亚 MY Malaysia','+65':'新加坡 SG Singapore','+81':'日本 JP Japan','+63':'菲律宾 PH Philippines','+62':'印度尼西亚 ID Indonesia','+84':'越南 VN Vietnam','+86':'中国 CN China','+1':'美国 / 加拿大 US Canada','+44':'英国 GB United Kingdom'};
  const mailDrafts=new Map();
  const provider={sync:true,enabled:true,manual:[],deny:[],version:1};
  const merged=p=>[...new Set([...(p.sync?['+66']:[]),...p.manual,...p.deny])];
  const active=p=>p.enabled?merged(p).filter(cc=>!p.deny.includes(cc)):[];
  const codeLabel=cc=>countries[cc].split(' ')[0]+' '+cc;

  function channel(name, vendor, daily, sent, blocked, accepted, verified) {
    return {name, vendor, sent, blocked, accepted, verified, enabled:true, version:1,
      limits:{target:5, user:5, device:5, cooldown:60, daily}, used:3, logs:[], trials:[]};
  }
  const ratio = (a,b) => b ? (100*a/b).toFixed(1)+'%' : '—';
  const sum = values => values.reduce((a,b)=>a+b,0);
  const tabs = (names, active, key) => names.map((n,i)=>
    `<button data-${key}="${i}" aria-pressed="${active===i}">${n}</button>`).join('');
  const table = (titles,rows) => `<div class="oc-scroll"><table><thead><tr>${titles.map(t=>`<th>${t}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row=>`<tr>${row.map(t=>`<td>${t}</td>`).join('')}</tr>`).join('')}</tbody></table>
    ${rows.length?'':'<p class="oc-empty">暂无操作，调整规则或停发后会在这里显示。</p>'}</div>`;
  function trend(list, days) {
    const points = list[0].sent.map((_,i)=>[sum(list.map(c=>c.sent[i])),sum(list.map(c=>c.blocked[i]))]).slice(-days);
    const max = Math.ceil(Math.max(...points.flat())/50)*50;
    return `<div class="oc-plot"><div class="oc-axis">${[max,max/2,0].map(n=>`<span>${n}</span>`).join('')}</div>
      ${points.map(([a,b],i)=>`<div class="oc-bars" title="发送 ${a} · 拦截 ${b}">
      <i style="height:${a/max*100}%"><b>${a}</b></i><i style="height:${b/max*100}%"><b>${b}</b></i>
      <small>${i===days-1?'今天':'12/'+(30-days+i)}</small></div>`).join('')}</div>`;
  }
  window.mountOtpCenter = (root,site) => {
    if(!sites.has(site)) sites.set(site,{
      active:1, record:0, page:0, size:5, days:7, note:'',
      channels:[
        channel('手机短信','UEasyTel',300,[78,96,84,122,108,156,128],[15,29,21,32,18,47,36],126,102),
        channel('邮箱验证码','邮件服务商待选',800,[208,232,192,278,246,320,264],[36,45,39,64,51,72,48],260,224),
        channel("WhatsApp","MOCK · 未接入",300,[0,0,0,0,0,0,0],[0,0,0,0,0,0,0],0,0)
      ]});
    const s=sites.get(site);
    const zone=site==='TH'?'Asia/Bangkok':'Asia/Kuala_Lumpur';
    const time=()=>new Date().toLocaleTimeString('zh-CN',{timeZone:zone,hour12:false});
    function render(){
      const c=s.channels[s.active-1], list=c?[c]:s.channels;
      const sent=sum(list.map(x=>x.sent[6])), blocked=sum(list.map(x=>x.blocked[6]));
      const accepted=sum(list.map(x=>x.accepted)), verified=sum(list.map(x=>x.verified));
      const fields={target:s.active===1?'手机号':'邮箱地址', user:'账号', device:'设备',cooldown:'重发冷却',daily:'通道总量'};
      const amount=k=>k==='cooldown'?'秒':'次 / 日';
      const status=x=>x!==s.channels[0]?'模拟':!x.enabled?'已停发':x.sent[6]>=x.limits.daily?'已达上限':'运行中';
      const pill=x=>`<span class="oc-pill ${status(x)==='运行中'?'':'off'}">● ${status(x)}</span>`;
      const meter=x=>`<div class="oc-row"><span>今日额度</span><strong>${x.sent[6]} / ${x.limits.daily}</strong></div>
        <progress value="${x.sent[6]}" max="${x.limits.daily}"></progress>`;
      const paged=(titles,rows)=>{
        const pages=Math.max(1,Math.ceil(rows.length/s.size));
        s.page=Math.min(s.page,pages-1);
        const start=s.page*s.size;
        return table(titles,rows.slice(start,start+s.size))+
          `<div class="oc-row oc-pager"><small>共 ${rows.length} 条示例 · 第 ${s.page+1} / ${pages} 页</small>
            <div><select aria-label="每页条数">${[5,10,20,50].map(n=>`<option value="${n}" ${s.size===n?'selected':''}>${n} 条 / 页</option>`).join('')}</select>
            <button data-page="${s.page-1}" ${s.page===0?'disabled':''}>上一页</button>
            <button data-page="${s.page+1}" ${s.page+1>=pages?'disabled':''}>下一页</button></div></div>`;
      };
      const records=x=>{
        if(s.active===3)return "<p>暂无记录 · WhatsApp 真实投递未接入</p>";
        const target=x===s.channels[0]?(site==='TH'?'+66':' +60')+' •••• ':'l•••';
        const dest=i=>target+(x===s.channels[0]?1826+i:i+'@example.com');
        if(s.record===3) return paged(['时间','操作人','操作内容','版本'],x.logs);
        if(s.record===2) return paged(['日期','发送请求','提交发送','拦截','日上限'],x.sent.map((v,i)=>['12/'+(23+i),v+x.blocked[i],v,x.blocked[i],i===6?x.limits.daily:'—']).reverse());
        if(s.record===1) return paged(['时间','玩家 UID','接收目标','拦截原因','结果'],[
          ...x.trials.filter(r=>r[4]==='已拦截'),...Array.from({length:17},(_,i)=>['设备日限额','账号日限额','重发冷却'][i%3]).map((v,i)=>['14:'+String(25-i).padStart(2,'0')+':08',10842+i,dest(i),v,'已拦截'])]);
        return paged(['时间','玩家 UID','接收目标','验证用途','发送状态','验证状态'],[
          ...x.trials.filter(r=>r[4]!=='已拦截'),...Array.from({length:23},(_,i)=>['已受理','已送达','已送达','提交失败'][i%4]).map((v,i)=>['14:'+String(26-i).padStart(2,'0')+':32',10672+i,dest(i+3),x===s.channels[0]?(i%2?'提现复核':'手机绑定'):['登录验证','换绑旧邮箱','换绑新邮箱'][i%3],v,['待验证','已验证','已验证','—'][i%4]])]);
      };
      root.innerHTML=`<div class="oc-row oc-heading"><div><h1>验证码监控中心</h1>
        <small>${site} 站 · ${zone} · 每日 00:00 重置额度</small></div><span class="oc-tag">模拟数据 · 12 月 29 日</span></div>
        <div class="oc-tabs">${tabs(['综合概览',...s.channels.map(x=>x.name)],s.active,'channel')}</div>
        ${s.active===2?`<section class="oc-provider"><div class="oc-row"><strong>邮箱供应商 · 全站共享</strong><select aria-label="邮箱供应商" class="oc-mail-code"><option>SMTP</option><option>AWS_SES</option><option>SENDGRID</option></select></div>
          <p>仅保存停用草稿，不切换当前通道。请使用业务邮箱，禁止填写密码或密钥。</p>
          <form class="oc-mail"><div class="oc-settings"><label>发件人名称<input maxlength="64" name="sender_name"></label><label>业务发件地址<input type="email" name="from_address"></label>
          <label>回复地址<input type="email" name="reply_to"></label><label>模板编码<input maxlength="64" name="template_code"></label><label>超时（毫秒）<input type="number" min="1000" max="5000" placeholder="1000–5000" name="timeout_ms"></label></div>
          <div class="oc-row"><small role="status"></small><button class="blue" type="submit">保存草稿</button></div></form></section>`:''}
        ${s.active===3?'<p>WhatsApp 真实投递未接入，仅查看模拟记录。</p>':''}
        ${s.active===1?`<div class="oc-row oc-actions"><div><strong>${c.vendor}</strong> ${pill(c)} <small>规则 v${c.version}</small></div>
          <div><button data-do="try">模拟发送</button> <button data-do="toggle" class="${c.enabled?'danger':'blue'}">${c.enabled?'紧急停发':'恢复发送'}</button></div></div>`:''}
        ${s.active===1?`<section class="oc-row oc-provider"><div><strong>供应商区号</strong> <small>全站共享 · UEasyTel v${provider.version}</small>
          <div class="oc-chips">${active(provider).map(cc=>`<span>${codeLabel(cc)}</span>`).join('')||(provider.enabled?'暂无允许区号':'已关闭')}</div></div>
          <div><button data-do="codes">管理区号</button> <button class="blue" data-do="probe" ${!active(provider).length||!c.enabled||sent>=c.limits.daily?'disabled':''}>发送测试短信</button></div></section>`:''}
        ${s.note?`<div class="oc-note" role="status">${s.note}</div>`:''}
        <div class="oc-kpis">${[['今日提交发送',sent,'共 '+(sent+blocked)+' 次请求'],['供应商受理',accepted,'受理率 '+ratio(accepted,sent)],['验证成功',verified,'占受理量 '+ratio(verified,accepted)],['规则拦截',blocked,'拦截率 '+ratio(blocked,sent+blocked)]].map(([name,value,extra])=>
          `<section><span>${name}</span><b>${value}</b><small>${extra}</small></section>`).join('')}</div>
        <div class="oc-grid"><section><div class="oc-row"><strong>每日发送与拦截</strong><div class="oc-range">${tabs(['近 7 天','近 3 天'],s.days===7?0:1,'range')}</div></div>
          <div class="oc-legend"><i></i>提交发送<i></i>规则拦截</div>${trend(list,s.days)}</section>
        <section class="oc-rules">${s.active>1?'<strong>通道状态</strong><p>真实投递未启用。MOCK 为模拟记录，受理不代表送达。</p>':c?`<div class="oc-row"><strong>发送规则</strong><button class="link" data-do="edit">编辑规则</button></div>
          ${meter(c)}${Object.keys(fields).slice(0,4).map(k=>`<div class="oc-row"><span>${fields[k]}</span><b>${c.limits[k]} ${amount(k)}</b></div>`).join('')}`:
          '<strong>各通道额度</strong>'+list.map((x,i)=>`<div class="oc-row"><button class="link" data-channel="${i+1}">${x.name} →</button>${pill(x)}</div>${meter(x)}`).join('')}</section></div>
        <section class="oc-records">${c?`<div class="oc-tabs">${tabs(['发送记录','拦截记录','每日统计','操作日志'].slice(0,s.active===1?4:3),s.record,'record')}<small>示例明细</small></div>${records(c)}`:
          table(['通道','供应商','状态','今日发送','今日拦截','操作'],list.map((x,i)=>[x.name,x.vendor,pill(x),x.sent[6],x.blocked[6],`<button class="link" data-channel="${i+1}">查看通道 →</button>`]))}</section><dialog></dialog>`;
      if(s.active===2){
        const select=root.querySelector('.oc-mail-code'),form=root.querySelector('.oc-mail'),note=form.querySelector('small');
        const load=()=>{const data=mailDrafts.get(select.value);form.reset();if(data)for(const [k,v] of Object.entries(data))form.elements.namedItem(k).value=v;note.textContent=data?'已保存 · 停用草稿':'尚未保存';};
        select.onchange=load;load();
        form.onsubmit=e=>{e.preventDefault();mailDrafts.set(select.value,Object.fromEntries(new FormData(form)));load();};
      }
      function open(action){
        const dialog=root.querySelector('dialog'), edit=action==='edit', toggle=action==='toggle';
        if(action==='codes'||action==='probe'){
          const test=action==='probe', draft=structuredClone(provider);
          dialog.className='oc-provider-dialog';
          dialog.innerHTML=`<form><small>UEasyTel · ${test?site+' 站计数':'全站共享'}</small><h2>${test?'发送测试短信':'供应商区号管理'}</h2>
            ${test?`<p>只做界面模拟，不会发送短信。仅使用授权测试号码，正式测试可能计费。</p>
              <div class="oc-number"><select aria-label="国家区号">${active(provider).map(cc=>`<option value="${cc}">${codeLabel(cc)}</option>`).join('')}</select>
              <input required type="tel" pattern="[0-9]{5,14}" placeholder="本地号码，不含区号或前导 0"></div>
              <small>固定内容 · 不生成验证码</small><p>Luckplay SMS delivery test. No action required.</p>`:
              `<div class="oc-row"><label><input type="checkbox" name="enabled" ${draft.enabled?'checked':''}> 启用供应商</label><label><input type="checkbox" name="sync" ${draft.sync?'checked':''}> 自动同步已启用站点</label></div>
              <div class="oc-settings"><label>发送方 ID（留空沿用环境配置）<input name="sender" pattern="[a-zA-Z0-9]{1,20}" maxlength="20" value="${draft.sender||''}"></label><label>超时（毫秒）<input type="number" name="timeout" min="1000" max="5000" placeholder="1000–5000" value="${draft.timeout||''}"></label></div>
              <input type="search" placeholder="搜索国家、英文名或区号，例如 +60">
              <div class="oc-options"></div><div class="oc-list"></div><p>自动来源为已发布策略的站点。手动禁用优先，关闭自动同步仍保留手动项。</p>`}
            <footer><button type="button" data-do="cancel">取消</button><button class="blue">${test?'确认模拟测试':'保存并生效'}</button></footer></form>`;
          const form=dialog.querySelector('form');
          if(!test){
            const search=form.querySelector('[type=search]');
            const update=()=>{
              const q=search.value.trim().toLowerCase();
              form.querySelector('.oc-options').innerHTML=q?Object.keys(countries).filter(cc=>!draft.manual.includes(cc)&&(countries[cc]+cc).toLowerCase().includes(q)).map(cc=>`<button type="button" data-add="${cc}">＋ ${codeLabel(cc)}</button>`).join('')||'<small>没有可添加的匹配项</small>':'';
              form.querySelector('.oc-list').innerHTML=merged(draft).map(cc=>`<div class="oc-row"><b>${codeLabel(cc)}</b><small>${draft.sync&&cc==='+66'?'TH 站点 ':''}${draft.manual.includes(cc)?'手动添加':''}</small><div>
                <button type="button" data-switch="${cc}">${draft.deny.includes(cc)?'已禁用 · 开启':'已开启 · 禁用'}</button>
                ${draft.manual.includes(cc)?`<button type="button" data-remove="${cc}">移除</button>`:''}</div></div>`).join('');
            };
            search.oninput=update;
            form.onchange=e=>{if(e.target.type!=='checkbox')return;draft.enabled=form.elements.enabled.checked;draft.sync=form.elements.sync.checked;update();};
            form.onclick=e=>{
              const d=e.target.dataset,cc=d.add||d.switch||d.remove;
              if(!cc)return;
              if(d.add){draft.manual.push(cc);search.value='';}
              if(d.remove)draft.manual=draft.manual.filter(v=>v!==cc);
              if(d.switch)draft.deny=draft.deny.includes(cc)?draft.deny.filter(v=>v!==cc):[...draft.deny,cc];
              update();
            };
            update();
          }
          form.onsubmit=e=>{
            e.preventDefault();
            if(test){
              const cc=form.querySelector('select').value,n=form.querySelector('input').value;
              if(!/^\+[1-9]\d{7,14}$/.test(cc+n)||n.startsWith('0')){form.querySelector('p').textContent='请输入正确的国际号码，不含本地前导 0。';return;}
              c.trials.unshift([time(),'—',cc+' ****'+n.slice(-4),'管理员测试','已受理','—']);c.sent[6]++;c.accepted++;s.record=0;s.page=0;
              s.note='模拟测试已受理 · '+codeLabel(cc)+'，没有实际发送。';
            }else{
              Object.assign(provider,draft,{sender:form.elements.sender.value,timeout:form.elements.timeout.value,version:provider.version+1});
              s.note='全局规则已更新，当前允许 '+active(provider).length+' 个区号。';
            }
            c.logs.unshift([time(),'演示管理员',s.note,'供应商 v'+provider.version]);
            dialog.close();render();
          };
          dialog.showModal();return;
        }
        const title=edit?'编辑发送规则':toggle?(c.enabled?'紧急停发':'恢复发送'):'模拟发送';
        dialog.innerHTML=`<form><small>${c.name} · ${site} 站 · v${c.version}</small><h2>${title}</h2>
          ${edit?Object.keys(fields).map(k=>`<label>${fields[k]}${k==='cooldown'?'':'每日上限'}<input required type="number" name="${k}" min="${k==='cooldown'?5:1}" max="${k==='daily'?1000000:k==='cooldown'?3600:50}" value="${c.limits[k]}"><small>${k==='cooldown'?'秒':'次'}</small></label>`).join('')+
          `<p>保存后下一次发码立即使用新规则。今天已提交 ${c.sent[6]} 次，计数保留。若上限低于或等于已用量，将暂停新发送。</p>`:
          toggle?`<p>${c.enabled?'立即拦截此通道的新请求。已提交的消息无法撤回，已发验证码仍可使用。':'恢复后仍按当前规则检查额度，不会重置今日计数。'}其他通道不受影响。</p>`:
          `<p>同一${fields.target}、账号和设备今天各已使用 ${c.used} 次。模拟下一次冷却结束后的请求，不会实际发送消息。</p>`}
          <footer><button type="button" data-do="cancel">取消</button><button class="${toggle&&c.enabled?'danger':'blue'}">${edit?'保存并生效':'确认'+title}</button></footer></form>`;
        dialog.querySelector('form').onsubmit=e=>{
          e.preventDefault();
          let msg;
          if(edit){
            const data=new FormData(e.target), changes=[];
            for(const k in fields){
              const n=Number(data.get(k));
              if(n!==c.limits[k]) changes.push(fields[k]+' '+c.limits[k]+' → '+n);
              c.limits[k]=n;
            }
            if(!changes.length){dialog.close();return;}
            msg=changes.join('，')+'。新规则已生效，今日计数保留。';
          }else if(toggle){
            c.enabled=!c.enabled;
            msg=c.enabled?'已恢复通道，继续检查今日额度。':'已停发，其他通道不受影响。';
          }else{
            const reason=status(c)!=='运行中'?status(c):['target','user','device'].filter(k=>c.used>=c.limits[k]).map(k=>fields[k]+'日限额').join('、');
            const row=[time(),10001,'模拟目标'];
            if(reason){
              c.blocked[6]++;msg='模拟已拦截 · '+reason;
              c.trials.unshift([...row,reason,'已拦截']);s.record=1;
            }else{
              c.sent[6]++;c.accepted++;c.used++;msg='模拟已受理 · 当天已使用 '+c.used+' 次';
              c.trials.unshift([...row,'模拟验证','已受理','待验证']);s.record=0;
            }
          }
          if(edit||toggle)c.logs.unshift([time(),'演示管理员',msg,'v'+(++c.version)]);
          s.page=0;s.note=msg;dialog.close();render();
        };
        dialog.showModal();
      }
      root.onchange=e=>{if(e.target.matches('.oc-pager select')){s.size=Number(e.target.value);s.page=0;render();}};
      root.onclick=e=>{
        const btn=e.target.closest('button');if(!btn)return;
        const d=btn.dataset;
        if(d.do==='cancel')return root.querySelector('dialog').close();
        if(d.do)return open(d.do);
        if(d.page!==undefined)s.page=Number(d.page);
        else if(d.channel!==undefined){s.page=0;s.active=+d.channel;s.record=0;s.note='';}
        else if(d.record!==undefined){s.page=0;s.record=+d.record;}
        else if(d.range!==undefined)s.days=+d.range?3:7;
        else return;
        render();
      };
    }
    render();
  };
})();

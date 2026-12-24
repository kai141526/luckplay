// V10.8 页面 ⑩ Banner、活动与 FAQ（3 子标签：纯 TCG 轮播图 / 活动插件与首充提醒 / 双列 FAQ 与 WhatsApp 客服 · 100% 同步消费端）
window.PV_ADMIN_CMS = (function () {
  const D = window.PV_DATA;
  const H = window.PV_HOME;

  const PRESETS = {
    crown: { label: '皇冠 PSA10 旗舰', badge: 'THAILAND · PURE TCG VAULT', title: 'PSA 10 Graded Slabs', sub: 'Sell Back · 93% of FMV', cta: 'Open Crown Chase Gold · THB 45' },
    welcome: { label: '新客活动', badge: 'WELCOME', title: 'Explore Luckplay', sub: 'Check current offers in Rewards', cta: 'Rewards' },
    yonko: { label: '海贼王四皇漫画', badge: 'ONE PIECE MANGA VAULT', title: 'Gear 5 Luffy BGS 9.5 & Shanks OP-01 PSA 10', sub: '100% Authenticated Physical TCG Slabs · 15-Slot Insured Main Warehouse', cta: 'Open Yonko Manga · THB 60' },
    eevee: { label: '日版 151 与伊布英雄', badge: 'JAPANESE 151 & EEVEE', title: 'Moonbreon PSA 10 & Pikachu Grey Felt Hat', sub: 'Direct 5-Step Cinema Reveal · Inspect each card in 3D', cta: 'Open 151 Masterball · THB 55' }
  };

  const firstPack = () => D.PACKS.find(p => p.published !== false)?.id || D.PACKS[0].id;
  function renderBannersTab() {
    return `<div class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <div><h2 class="luka-card-title" style="margin:0">首页轮播图</h2><small>桌面与移动端共用 · 推荐 1500×500（3:1）</small></div>
        <button type="button" class="luka-btn sm primary" id="cms-add-banner" ${D.HOME_BANNERS.length >= 5 ? 'disabled' : ''}>+ 新增轮播图</button>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>顺序</th><th>实时预览</th><th>画面来源</th><th>跳转类型</th><th style="min-width:215px">跳转目标</th><th>操作</th></tr></thead>
        <tbody>${D.HOME_BANNERS.map(function (b, idx) {
          let targetCtrl = '<span style="color:#6B7280;font-size:0.76rem">仅展示</span>';
          if (b.linkType === 'pack') targetCtrl = `<select class="luka-select" data-bn-target="${idx}" style="width:100%;min-width:210px">${D.PACKS.map(function (p) { return `<option value="${D.esc(p.id)}" ${p.id === b.linkTarget ? 'selected' : p.published === false ? 'disabled' : ''}>${D.esc(p.title)}${p.published === false ? '（已下架，前台自动隐藏）' : ''}</option>`; }).join('')}</select>`;
          else if (b.linkType === 'modal') targetCtrl = `<select class="luka-select" data-bn-target="${idx}" style="width:100%;min-width:210px"><option value="welcome" ${b.linkTarget === 'welcome' ? 'selected' : ''}>首充礼遇（充值台）</option><option value="deposit" ${b.linkTarget === 'deposit' ? 'selected' : ''}>充值收银台</option></select>`;
          else if (b.linkType === 'view') targetCtrl = `<select class="luka-select" data-bn-target="${idx}" style="width:100%;min-width:210px"><option value="rewards" ${b.linkTarget === 'rewards' ? 'selected' : ''}>活动福利页</option><option value="vault" ${b.linkTarget === 'vault' ? 'selected' : ''}>藏品库</option></select>`;
          if (b.linkType === 'pack' && D.PACKS.find(p => p.id === b.linkTarget)?.published === false)
            targetCtrl += '<div class="l-badge amber">所选卡包已下架，前台已自动隐藏</div>';
          return `<tr>
            <td class="num"><strong>#${idx + 1}</strong></td>
            <td><div class="cms-banner-preview" role="img" aria-label="轮播图 ${idx + 1}">${H.renderBannerSlide(b, 'en', 0, 0, true)}</div></td>
            <td><div style="display:flex;gap:6px;flex-wrap:nowrap;align-items:center">
              <select class="luka-select" data-bn-preset="${idx}" style="height:28px;font-size:0.76rem;width:164px;flex:0 0 164px">
                ${Object.keys(PRESETS).map(function (k) { return `<option value="${k}" ${b.presetKey === k ? 'selected' : ''}>${D.esc(PRESETS[k].label)}</option>`; }).join('')}
              </select>
              <label class="luka-btn sm" style="cursor:pointer;flex-shrink:0"><span>上传本地图</span><input type="file" accept="image/png,image/jpeg,image/webp" data-bn-upload="${idx}" class="hidden"></label>
              ${b.customDataUrl ? `<button type="button" class="luka-btn sm" data-bn-clearimg="${idx}">恢复预设</button>` : ''}
            </div></td>
            <td><select class="luka-select" data-bn-type="${idx}" style="height:28px;font-size:0.76rem">
              <option value="pack" ${b.linkType === 'pack' ? 'selected' : ''}>跳转卡包</option>
              <option value="modal" ${b.linkType === 'modal' ? 'selected' : ''}>打开弹窗</option>
              <option value="view" ${b.linkType === 'view' ? 'selected' : ''}>站内视图</option>
              <option value="none" ${b.linkType === 'none' ? 'selected' : ''}>无跳转</option>
            </select></td>
            <td>${targetCtrl}</td>
            <td style="white-space:nowrap">
              <button type="button" class="luka-btn sm" data-bn-up="${idx}" ${idx === 0 ? 'disabled' : ''}>上移</button>
              <button type="button" class="luka-btn sm danger-ghost" style="margin-left:6px" data-bn-del="${idx}" ${D.HOME_BANNERS.length <= 1 ? 'disabled' : ''}>删除</button>
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function renderCampaignsTab(state) {
    const c = D.CMS_CONFIG, mods = D.CAMPAIGN_MODULES, PR = window.PV_PROMOS;
    const rc = D.REFERRAL_CONFIG, minTop = D.SITES.th.firstTopup;
    const current=PV_SHIPPING_REFUNDS.tariffs.filter(r=>LP_DELIVERY.valid(r)&&LP_CAPACITY.rates(r.satang)).map(r=>r.satang/100);
    const maxBox=current.length?Math.max(...current):null;
    PR.syncWeekWindow();
    const gp = PR.currentPeriod(), wl = PR.WEEKLY_LOGIN, next = PR.getWeekRecord(PR.getNextWeekStart());
    const scheduled = next.configured && next.enabled;
    const featured=D.PACKS.filter(p=>p.promo&&(p.promo.syncRewards||state.rewardPacks?.has(p.id)));
    const packStatus=pack=>{
      const promo=pack.promo;
      if(!promo.syncRewards)return '未同步福利页';
      if(!promo.enabled||pack.published===false)return '已暂停';
      if(promo.startsAt>PR.getClockDate())return '未开始';
      if(promo.endsAt<PR.getClockDate())return '已结束';
      return window.PV_PACK_PROMO.getActivePackPromo(pack,'zh-Hans')?.timeLeftText||'活动条件未满足';
    };
    const periods = PR.GLOBAL_BONUS_PERIODS.map(PR.periodStatus);
    const actions = {
      'CMP-GLOBAL-TOPUP':['恢复加赠并展示','暂停加赠并隐藏'], 'CMP-WEEKLY-LOGIN':['恢复周签并展示','暂停周签并隐藏'],
      'CMP-FIRST-TOPUP':['启用发券并展示','停用发券并隐藏'], 'CMP-C2C-REFERRAL':['恢复拉新并展示','暂停拉新并隐藏']
    };
    function cause(id){
      if(id==='CMP-WEEKLY-LOGIN'){
        if(!wl.configured)return '待配置';
        const day=wl.days.find(d=>d.dayNo===wl.todayDayNo);
        return PR.prizeUnavailable(day,wl)==='budget'?'今日预算不足':
          PR.prizeUnavailable(day,wl)?'今日奖励待配置':'';
      }
      if(id==='CMP-GLOBAL-TOPUP'){
        if(!gp)return '待配置';
        if(!LP_RULES.topupReady())return '待配置充值渠道';
        if(gp.active&&!PR.getActiveGlobalPeriod(true))return '预算不足';
      }
      if(id==='CMP-FIRST-TOPUP'&&!LP_RULES.firstReady())return '待配置';
      if(id==='CMP-C2C-REFERRAL'&&!LP_RULES.canInvite())return '待配置';
      return '';
    }
    function scheduleInfo(id) {
      if (id === 'CMP-WEEKLY-LOGIN') return `<div>${wl.weekStart} – ${PR.addDays(wl.weekStart,6)}
        <span class="l-badge ${scheduled ? 'blue' : 'amber'}">${scheduled ? '下周已排期' : next.configured ? '下周已暂停' : '下周未配置'}</span></div>`;
      if (id === 'CMP-GLOBAL-TOPUP') return `<div>进行中 ${periods.filter(s => s === 'ACTIVE').length} · 待生效 ${periods.filter(s => s === 'SCHEDULED').length}</div>`;
      return '';
    }
    const liveModMeta = function (m) {
      if ((m.id === 'CMP-GLOBAL-TOPUP') && gp) {
        const p = Math.round((gp.bonusPermille / 10) * 100) / 100;
        const copy = window.PV_I18N_CONTENT.getCampaignCopy(m, 'zh-Hans');
        return { zh: `限时全站充值 +${p}%`, head: copy.headline || `单笔门槛 ฿${gp.minTopupRM} · 每人限 ${gp.maxUsesPerUser} 次`, desc: copy.desc, rem: Math.max(0, gp.escrowCapRM - gp.escrowUsedRM - (gp.escrowReservedRM || 0)), cap: gp.escrowCapRM };
      }
      if (m.id === 'CMP-GLOBAL-TOPUP' && !gp) return {zh:'限时全站充值加码', head:'当前无生效时段', rem:0, cap:0};
      if (m.id === 'CMP-WEEKLY-LOGIN' && !wl.configured) return {zh:m.zhTitle, head:'本周未配置，前台已自动隐藏', rem:0, cap:0};
      if (m.id === 'CMP-WEEKLY-LOGIN' && wl) return { zh: m.zhTitle, head: wl.minTopupRM>0?`本周累计实付满 ฿${wl.minTopupRM} 后可签到`:'本周无需充值即可签到', rem: Math.max(0, wl.maxBudgetRM - wl.usedBudgetRM), cap: wl.maxBudgetRM };
      if (m.id === 'CMP-FIRST-TOPUP') {
        const min=window.PV_CASHIER_DETAIL.minimum('zh-Hans',minTop);
        const head=LP_RULES.firstReady()&&min&&maxBox!=null ? `首充 ${min}，运费券最高抵 THB ${maxBox}` : '首充门槛或运费权益尚未核准，暂不可启用';
        return {zh:m.zhTitle,head,rem:m.escrowRM,cap:m.escrowCapRM};
      }
      if(m.id==='CMP-C2C-REFERRAL'&&!LP_RULES.canInvite())return {zh:m.zhTitle,head:'请先在邀请管理中核对泰国站奖励规则。',rem:0,cap:0};
      if (m.id === 'CMP-C2C-REFERRAL') return { zh: m.zhTitle, head: `${rc.inviterPct}% Inviter Commission / +${rc.inviteeBonusPct}% Friend Bonus (cap THB ${rc.inviteeBonusCapRM})`, rem: Math.max(0, rc.escrowPoolRM - rc.escrowUsedRM - (rc.escrowReservedRM || 0)), cap: rc.escrowPoolRM };
      return { zh: m.zhTitle, head: m.headline, rem: m.escrowRM, cap: m.escrowCapRM };
    };
    return `<div class="luka-card">
      <h2 class="luka-card-title">1. 活动发放与前台展示（实时同步消费端活动福利页）</h2>
      <p class="luka-card-desc">活动主图固定在右侧 144×144 展示位，按 1:1 居中。首页轮播图在桌面和手机均按 3:1 展示，请上传 1500×500 素材。</p>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>活动编码</th><th>分区</th><th>活动名称 / 生效条件</th><th style="text-align:right">预算余量</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${mods.map(function (m) {
          const lm = liveModMeta(m), pct = Math.round((lm.rem / Math.max(1, lm.cap)) * 100);
          const reason=cause(m.id);
          const blocked=!!reason&&!m.plugged&&!(m.id==='CMP-WEEKLY-LOGIN'&&wl.configured);
          const status=reason&&(blocked||m.plugged)?reason:m.plugged?'已启用':'已暂停';
          const action=blocked?'待配置':actions[m.id][m.plugged ? 1 : 0];
          return `<tr><td class="mono">${D.esc(m.id)}</td><td><span class="l-badge blue">${D.esc(m.zoneZh)}</span></td><td><strong>${D.esc(lm.zh)}</strong><div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(lm.head)}${lm.desc ? `<br>${D.esc(lm.desc)}` : ''}</div>${scheduleInfo(m.id)}</td><td class="num luka-num-nowrap" style="text-align:right">${lm.cap ? `${D.fmtMoney(lm.rem, 'th')} / ${D.fmtMoney(lm.cap, 'th')} (${pct}%)` : '—'}</td><td><span class="l-badge ${reason?'amber':m.plugged?'blue':'gray'}">${status}</span></td><td><button type="button" class="luka-btn sm ${m.plugged ? '' : 'primary'}" data-cms-mod="${D.esc(m.id)}" ${(blocked||m.id === 'CMP-GLOBAL-TOPUP' && !gp || m.id === 'CMP-WEEKLY-LOGIN' && !wl.configured) ? 'disabled' : ''}>${action}</button>
          ${m.id === 'CMP-FIRST-TOPUP' ? '<div class="luka-field-hint">含自动发券与顶栏提示</div>' : ''}
          ${m.id==='CMP-C2C-REFERRAL'?'<button type="button" class="luka-btn sm" data-open-invites>邀请管理</button>':''}
          ${['CMP-GLOBAL-TOPUP','CMP-WEEKLY-LOGIN'].includes(m.id) ? `<button class="luka-btn sm" data-cms-tab="${m.id === 'CMP-WEEKLY-LOGIN' ? 'weekly' : 'topup'}">去排期</button>` : ''}</td></tr>`;
        }).join('')}
        <tr><td>兑换码</td><td>活动福利</td><td>按当前玩家的领取资格展示</td><td>—</td>
          <td>${PR.hasRedeemableCode(state)?'可兑换':'暂无可兑码'}</td><td><button type="button" class="luka-btn sm" data-cms-tab="redeem">查看兑换码</button></td></tr>
        ${featured.map(pack => `<tr>
          <td>${D.esc(pack.id)}</td><td>精选卡包</td><td><strong>${D.esc(pack.title)}</strong></td><td>—</td>
          <td><span class="l-badge blue">${D.esc(packStatus(pack))}</span></td><td><button type="button" class="luka-btn sm"
            data-edit-promo="${D.esc(pack.id)}">编辑卡包活动</button></td></tr>`).join('')}</tbody>
      </table></div>
    </div>
    <div class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h2 class="luka-card-title" style="margin:0">2. 顶栏首充礼遇提醒开关</h2>
        </div>
        <label class="luka-switch-wrap"><span>显示顶栏首充提醒</span><button type="button" role="switch" aria-checked="${!!c.welcomeEnabled}" class="luka-switch ${c.welcomeEnabled ? 'on' : ''}" id="cms-toggle-welcome"><span class="luka-switch-thumb"></span></button></label>
      </div>
    </div>`;
  }

  function renderFaqTab(state) {
    const c = D.CMS_CONFIG, FAQ = window.PV_VAULT_FAQ;
    const faqLang = (state && state.faqLang) || state.adminLang || 'zh-Hans';
    const liveFaqs = FAQ && FAQ.admin ? FAQ.admin(state, faqLang) : [];
    return `<div class="luka-card">
      <h2 class="luka-card-title">1. 泰国 WhatsApp 专属客服入口（实时同步前台抽屉与页脚）</h2>
      <div class="luka-form-grid luka-form-grid-2" style="align-items:start;margin-bottom:10px">
        <label>WhatsApp 客服号<input type="text" class="luka-input mono" id="cms-wa-num" value="${D.esc(c.waNumber)}"></label>
        <label>按钮展示文案（消费端英文底稿）<input type="text" class="luka-input" id="cms-wa-lbl" value="${D.esc(c.waLabel)}"></label>
      </div>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:0.8rem;font-weight:600;color:#404040">用户联系时的预填消息（英文）
        <textarea class="luka-textarea" id="cms-wa-greet" rows="2">${D.esc(c.waGreeting || '')}</textarea>
      </label>
    </div>
    <div class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <div><h2 class="luka-card-title" style="margin:0">2. 常见问题（${liveFaqs.length} 条）</h2><div class="luka-field-hint">公开问答均可从首页查看。首页精选和藏品库只显示标记的问答。</div></div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <label style="font-size:0.78rem;font-weight:700;white-space:nowrap">编辑语言
            <select class="luka-select" id="cms-faq-lang" aria-label="FAQ 编辑语言">
              <option value="th" ${faqLang === 'th' ? 'selected' : ''}>ไทย</option>
              <option value="en" ${faqLang === 'en' ? 'selected' : ''}>EN</option>
              <option value="zh-Hans" ${faqLang === 'zh-Hans' ? 'selected' : ''}>简中</option>
              <option value="zh-Hant" ${faqLang === 'zh-Hant' ? 'selected' : ''}>繁中</option>

            </select>
          </label>
          <button type="button" class="luka-btn sm primary" id="cms-add-faq">新增问题</button>
        </div>
      </div>
      <div class="luka-field-hint" style="margin-bottom:9px">编辑只影响当前语言。请保留花括号里的参数，页面会自动填入当前数值。</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:10px">
        ${liveFaqs.map(function (f) {
          return `<div class="luka-tonal-well" style="padding:9px 10px;display:grid;gap:6px;min-width:0">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="l-badge blue">${D.esc(f.surfaces)}</span>${f.id.startsWith('faq-custom-')?'':`<button type="button" class="luka-btn sm" data-faq-restore="${D.esc(f.id)}">恢复默认</button>`}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              ${f.id.startsWith('faq-custom-')? `<select class="luka-select" aria-label="问题分类" data-faq-category="${D.esc(f.id)}"><option value="" disabled ${!f.category?'selected':''}>选择分类</option>${Object.entries(FAQ.categories).map(([key,labels])=>`<option value="${key}" ${key===f.category?'selected':''}>${labels[2]}</option>`).join('')}</select>`: `<span class="luka-field-hint">${FAQ.categories[f.category][2]}</span>`}
              <button type="button" class="luka-btn sm" data-faq-publish="${D.esc(f.id)}" data-published="${f.published}">${f.published?'撤下':'发布'}</button>
            </div>
            <div class="luka-field-hint" role="status" data-faq-error></div>
            <input type="text" class="luka-input" data-faq-id="${D.esc(f.id)}" data-faq-field="q" aria-label="问题" style="width:100%;height:30px;font-weight:700" value="${D.esc(f.q || '')}">
            <textarea class="luka-textarea" data-faq-id="${D.esc(f.id)}" data-faq-field="a" aria-label="答案" rows="4" style="color:#404040;resize:vertical">${D.esc(f.template)}</textarea>
            ${f.a!==f.template?`<div class="luka-field-hint" style="overflow-wrap:anywhere;white-space:pre-line" data-faq-live>${D.esc(f.a)}</div>`:''}
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }

  function renderCms(state) {
    const tab = (state.cmsTab === 'faq') ? 'faq' : 'banners';
    const faqCount = window.PV_VAULT_FAQ && window.PV_VAULT_FAQ.admin ? window.PV_VAULT_FAQ.admin(state, state.faqLang || 'zh-Hans').length : D.FAQ_ITEMS.length;
    return `<div class="luka-page-head">
      <div>
        <h1>首页轮播图与常见问题（内容管理 CMS）</h1>
        <p class="luka-field-hint" style="margin:2px 0 0">纯展示内容与四语帮助中心，与营销预算/发券/活动策略彻底解耦（活动与卡券已独立归入「营销中心」）</p>
      </div>
      <span class="l-badge blue">同步至玩家端</span>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <div class="luka-tab-bar" role="tablist">
      <button type="button" class="luka-tab-btn ${tab === 'banners' ? 'active' : ''}" data-cms-tab="banners">首页轮播图 (${D.HOME_BANNERS.length}/5)</button>
      <button type="button" class="luka-tab-btn ${tab === 'faq' ? 'active' : ''}" data-cms-tab="faq">常见问题与客服 (${faqCount})</button>
    </div>
    ${tab === 'faq' ? renderFaqTab(state) : renderBannersTab()}`;
  }

  function bindEvents(mount, state, rerender) {
    const selected=mount.querySelector('.luka-tab-bar .active[data-cms-tab]');
    if(selected&&['campaigns','topup','weekly','redeem'].includes(selected.dataset.cmsTab)){
      const tabs=selected.parentElement;
      const tab=selected.getBoundingClientRect(),bar=tabs.getBoundingClientRect();
      if(tab.right>bar.right)tabs.scrollLeft+=Math.ceil(tab.right-bar.right)+4;
    }
    mount.querySelectorAll('[data-cms-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.cmsTab = b.getAttribute('data-cms-tab'); state.opsToast = ''; state.opsToastType = ''; state.giftErr = ''; rerender(); });
    });
    if (window.PV_ADMIN_PROMOS) window.PV_ADMIN_PROMOS.bindEvents(mount, state, rerender);
    const addBn = document.getElementById('cms-add-banner');
    if (addBn) addBn.addEventListener('click', function () {
      if (D.HOME_BANNERS.length >= 5) return;
      D.HOME_BANNERS.push(Object.assign({ id: 'bn-' + Date.now(), presetKey: 'crown', linkType: 'pack', linkTarget: firstPack(), customDataUrl: '' }, PRESETS.crown));
      state.opsToastType = ''; state.opsToast = `已新增第 ${D.HOME_BANNERS.length} 张纯 TCG 横幅并同步首页！`; rerender();
    });
    mount.querySelectorAll('[data-bn-preset]').forEach(function (sel) {
      sel.addEventListener('change', function (e) {
        const idx = Number(sel.getAttribute('data-bn-preset')), k = e.target.value;
        Object.assign(D.HOME_BANNERS[idx], { presetKey: k, customDataUrl: '' }, PRESETS[k] || PRESETS.crown);
        rerender();
      });
    });
    mount.querySelectorAll('[data-bn-upload]').forEach(function (fileIn) {
      fileIn.addEventListener('change', function (e) {
        const idx = Number(fileIn.getAttribute('data-bn-upload')), f = e.target.files && e.target.files[0];
        if (!f || !D.HOME_BANNERS[idx]) return;
        const reader = new FileReader();
        reader.onload = function (ev) {
          const url = String(ev.target && ev.target.result || '');
          if (url.indexOf('data:image/') === 0) { D.HOME_BANNERS[idx].customDataUrl = url; state.opsToastType = ''; state.opsToast = `横幅 #${idx + 1} 本地图片已上传并同步前台！`; rerender(); }
        };
        reader.readAsDataURL(f);
      });
    });
    mount.querySelectorAll('[data-bn-clearimg]').forEach(function (b) { b.addEventListener('click', function () { D.HOME_BANNERS[Number(b.getAttribute('data-bn-clearimg'))].customDataUrl = ''; rerender(); }); });
    mount.querySelectorAll('[data-bn-type]').forEach(function (sel) {
      sel.addEventListener('change', function (e) {
        const b = D.HOME_BANNERS[Number(sel.getAttribute('data-bn-type'))];
        b.linkType = e.target.value;
        b.linkTarget = b.linkType === 'pack' ? firstPack() : b.linkType === 'modal' ? 'welcome' : b.linkType === 'view' ? 'rewards' : '';
        rerender();
      });
    });
    mount.querySelectorAll('[data-bn-target]').forEach(function (el) { el.addEventListener('change', function (e) { const b = D.HOME_BANNERS[Number(el.dataset.bnTarget)];
      if (b.linkType !== 'pack' || D.PACKS.some(p => p.id === e.target.value && p.published !== false)) b.linkTarget = e.target.value;
      rerender(); }); });
    mount.querySelectorAll('[data-bn-up]').forEach(function (b) { b.addEventListener('click', function () { const i = Number(b.getAttribute('data-bn-up')); if (i > 0) { const t = D.HOME_BANNERS[i - 1]; D.HOME_BANNERS[i - 1] = D.HOME_BANNERS[i]; D.HOME_BANNERS[i] = t; rerender(); } }); });
    mount.querySelectorAll('[data-bn-del]').forEach(function (b) { b.addEventListener('click', function () { if (D.HOME_BANNERS.length > 1) { D.HOME_BANNERS.splice(Number(b.getAttribute('data-bn-del')), 1); rerender(); } }); });

    const invite=mount.querySelector('[data-open-invites]');
    if(invite)invite.onclick=()=>{state.adminView='growth-c2c';rerender();};
    mount.querySelectorAll('[data-edit-promo]').forEach(btn => btn.onclick = () => {
      (state.rewardPacks??=new Set()).add(btn.dataset.editPromo);
      state.adminView = 'tcg-packs';
      Object.assign(state.packStudio, {packId:btn.dataset.editPromo, promoOpen:true, simResult:null, layerIdx:0});
      rerender();
      mount.querySelector('.pack-promo-editor summary')?.focus();
    });
    mount.querySelectorAll('[data-cms-mod]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const mid = btn.getAttribute('data-cms-mod');
        const mod = (D.CAMPAIGN_MODULES || []).find(function (m) { return m.id === mid; });
        if (!mod||btn.disabled) return;
        if(mid==='CMP-FIRST-TOPUP'&&!mod.plugged&&!LP_RULES.firstReady())return;
        if(mid==='CMP-C2C-REFERRAL'){
          if(!LP_RULES.setInvites(!mod.plugged))return;
        }else if (mid === 'CMP-GLOBAL-TOPUP') {
          const gp = window.PV_PROMOS.currentPeriod();
          if (!gp) return rerender();
          const result = window.PV_ADMIN_PROMOS.savePeriod(gp.id, {active: !gp.active});
          if (!result.ok) { state.opsToastType = 'err'; state.opsToast = result.msg; return rerender(); }
          state.campaignPlugged = mod.plugged;
        } else mod.plugged = !mod.plugged;
        mod.revision=(mod.revision||0)+1;
        if (mid === 'CMP-FIRST-TOPUP') state.firstTopupPromoOn = mod.plugged;
        state.opsToastType = 'info'; state.opsToast = `活动「${mod.zhTitle}」已${mod.plugged ? '启用，符合条件的玩家可见' : '暂停，已领权益保留'}。`;
        rerender();
      });
    });
    const wBtn = document.getElementById('cms-toggle-welcome');
    if (wBtn) wBtn.addEventListener('click', function () { D.CMS_CONFIG.welcomeEnabled = !D.CMS_CONFIG.welcomeEnabled; rerender(); });
    [['cms-wa-num', 'waNumber'], ['cms-wa-lbl', 'waLabel'], ['cms-wa-greet', 'waGreeting']].forEach(function (p) {
      const el = document.getElementById(p[0]);
      if (el) el.addEventListener('input', function (e) { D.CMS_CONFIG[p[1]] = e.target.value; });
    });
    const faqLang = document.getElementById('cms-faq-lang');
    if (faqLang) faqLang.addEventListener('change', function (e) { state.faqLang = e.target.value; rerender(); });
    const addFaq = document.getElementById('cms-add-faq');
    if (addFaq) addFaq.addEventListener('click', function () {
      const id = window.PV_VAULT_FAQ.add();
      state.opsToastType = ''; state.opsToast = '已新增草稿，请选择分类并补齐四种语言后发布。'; rerender();
      mount.querySelector(`[data-faq-id="${id}"]`)?.focus();
    });
    mount.querySelectorAll('[data-faq-id][data-faq-field]').forEach(function (el) {
      el.addEventListener('input', function (e) {
        const id=el.dataset.faqId, lang=state.faqLang || state.adminLang || 'zh-Hans', faq=window.PV_VAULT_FAQ;
        const scope=el.closest('.luka-tonal-well'), message=scope.querySelector('[data-faq-error]');
        const ok=faq.update(id,lang,el.dataset.faqField,e.target.value,state);
        el.setAttribute('aria-invalid',String(!ok));
        const invalid=scope.querySelector('[aria-invalid="true"]');
        message.textContent=invalid?(invalid.value.trim()?'请保留原来的参数。页面仍显示上次有效内容。':'内容不能为空。页面仍显示上次有效内容。'):'';
        message.style.color='var(--err-ink,#a22d2d)';
        const preview=scope.querySelector('[data-faq-live]');
        if (ok && preview) preview.textContent=faq.admin(state,lang).find(row=>row.id===id).a;
      });
    });
    mount.querySelectorAll('[data-faq-category]').forEach(el=>el.onchange=()=>{
      const item=D.FAQ_ITEMS.find(row=>row.id===el.dataset.faqCategory);
      if(item && Object.hasOwn(window.PV_VAULT_FAQ.categories,el.value))item.category=el.value;
    });
    mount.querySelectorAll('[data-faq-publish]').forEach(el=>el.onclick=()=>{
      const enable=el.dataset.published!=='true', scope=el.closest('.luka-tonal-well');
      if(enable && scope.querySelector('[aria-invalid="true"]'))return;
      if(!window.PV_VAULT_FAQ.publish(el.dataset.faqPublish,enable,state)){
        scope.querySelector('[data-faq-error]').textContent='请先选择分类，并补齐四种语言的问题和答案。';
        return;
      }
      state.opsToastType='info'; state.opsToast=enable?'已发布问答。':'已从所有玩家入口撤下。';
      rerender();
    });
    mount.querySelectorAll('[data-faq-restore]').forEach(function (el) {
      el.addEventListener('click', function () {
        if (window.PV_VAULT_FAQ && window.PV_VAULT_FAQ.restore) window.PV_VAULT_FAQ.restore(el.getAttribute('data-faq-restore'), state.faqLang || state.adminLang || 'zh-Hans');
        state.opsToastType = 'info'; state.opsToast = '已恢复当前语言的默认文案。'; rerender();
      });
    });
  }

  return { renderCms: renderCms, renderCampaignsTab: renderCampaignsTab, bindEvents: bindEvents };
})();

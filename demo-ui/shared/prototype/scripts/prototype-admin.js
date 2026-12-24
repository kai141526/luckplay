// V10.8 5-GROUP 10-PAGE LUKA CHINESE ADMIN SHELL (RBAC · Per-Rail Cash Cover · 3 Kill-Switches · Global Risk Drawer & Page Jump)
window.PV_ADMIN = (function () {
  const D = window.PV_DATA;

  const VIEW_ALIASES = {
    'metrics-overview': 'fin-overview', 'metrics-aarrr': 'fin-overview', financials: 'fin-overview',
    'wms-inbound': 'ful-warehouse', 'wms-oracle': 'tcg-stock', inbound: 'ful-warehouse', stock: 'tcg-stock', crawler: 'tcg-stock', catalog: 'tcg-stock',
    'studio-packs': 'tcg-packs', machines: 'tcg-packs',
    'ops-cashouts': 'risk-cashouts', sellbacks: 'risk-cashouts',
    'ops-shipments': 'ful-shipments', shipments: 'ful-shipments',
    'shipping-zones': 'ful-shipping-zones', 'shipping-rates': 'ful-shipping-zones',
    'ops-payments': 'fin-fx', cards: 'fin-fx',
    'growth-users': 'risk-users', 'users-risk': 'risk-users', 'growth-referrals': 'growth-c2c', 'grow-c2c': 'growth-c2c', 'mkt-growth': 'growth-c2c',
    'cms-banners': 'growth-cms', 'cms-campaigns': 'mkt-campaigns', 'grow-cms': 'growth-cms', 'mkt-cms': 'growth-cms', cms: 'growth-cms', campaigns: 'mkt-campaigns', marketing: 'mkt-overview', vouchers: 'mkt-vouchers', redeem: 'mkt-redeem',
    'wms-procurement': 'ful-procurement'
  };

  function countStockAnomalies() {
    return D.POOL_ITEMS.filter(function (it) {
      const crash = !!(it.crashPaused || (it.disabledForGacha && !it.surgePaused));
      const surge = !!it.surgePaused;
      const low = it.supplyMode === 'IN_VAULT' && (it.stockQty || 0) <= 5;
      const aged = !!it.manualLock && (it.manualAgeDays || 0) > 7;
      return crash || surge || low || aged;
    }).length;
  }

  function openDetailDialog(row, state, refresh) {
    const r = row || D.SELLBACK_ROWS[0];
    if (window.PV_ADMIN_RISK_DRAWER && r) {
      window.PV_ADMIN_RISK_DRAWER.open(r.uid, r.id, state, function () { render(state, refresh); });
    }
  }

  function render(state, refresh) {
    document.documentElement.lang = 'zh-CN';
    if (state.killNewDraws == null) state.killNewDraws = false;
    if (!state.lukaGroups) state.lukaGroups = { g1: true, g2: true, g3: true, g4: true, g5: true, g6: true, g7: true };
    const isNarrowAdmin = !!(window.matchMedia && window.matchMedia('(max-width: 960px)').matches);
    if (state._adminViewportNarrow !== isNarrowAdmin) {
      state.lukaCollapsed = isNarrowAdmin;
      state._adminViewportNarrow = isNarrowAdmin;
    }
    const MET = window.PV_ADMIN_METRICS, FXM = window.PV_ADMIN_FX, WMS = window.PV_ADMIN_WMS;
    const STU = window.PV_ADMIN_STUDIO, CSH = window.PV_ADMIN_CASHOUTS, GRW = window.PV_ADMIN_GROWTH;
    const OPS = window.PV_ADMIN_OPS, CMS = window.PV_ADMIN_CMS, MKT = window.PV_ADMIN_MARKETING, JOBS = window.PV_ADMIN_JOBS, NTF = window.PV_ADMIN_NOTIFICATIONS, PNTF = window.PV_ADMIN_PLAYER_NOTIFS, AA = window.PV_ADMIN_ANTI_ABUSE, ANOM = window.PV_ADMIN_ANOMALY, DRW = window.PV_ADMIN_RISK_DRAWER;
    const mount = document.getElementById('admin-app');
    const prevSbNav = mount ? mount.querySelector('.luka-sb-nav') : null;
    if (prevSbNav) state._sbScrollTop = prevSbNav.scrollTop;
    const actEl = document.activeElement;
    const focusId = actEl && mount && mount.contains(actEl) && actEl.id ? actEl.id : '';
    let selS = null, selE = null;
    try { if (actEl && typeof actEl.selectionStart === 'number') { selS = actEl.selectionStart; selE = actEl.selectionEnd; } } catch (_) {}

    const rawV = state.adminView || 'fin-overview';
    if (rawV === 'metrics-aarrr') state.finTab = 'aarrr';
    if (rawV === 'cms-campaigns') state.cmsTab = 'campaigns';
    const view = VIEW_ALIASES[rawV] || rawV;
    state.adminView = view;
    const scope = state.adminScope || 'TH';

    const W = D.recomputeCover();
    const coverDanger = W.globalCoverPct < 110 || W.fiatCoverPct < 110 || W.usdtCoverPct < 110;
    const anyAlert = !!state.killMaint || !!state.killNewDraws || !!state.killSellback || !!D.FX_CONFIG.usdtPausedByDev || coverDanger;

    const stockAnom = countStockAnomalies()+window.LP_SKUS(v=>v).filter(p=>!p.approved).length;
    const pendingCash = byScope(D.SELLBACK_ROWS).filter(function (r) {
      return r.status === 'PENDING_APPROVAL' || r.status === 'PENDING_2ND_SIGN' || r.status === 'ON_HOLD' || r.status === 'DISPATCHING';
    }).length;
    const aaUnrev = AA ? AA.getUnreviewedCount() : 0;
    const anomPending = ANOM ? ANOM.getPendingCount() : 0;
    const toBuyCnt = byScope(D.PROCUREMENT_ORDERS).filter(function (p) { return p.status === 'TO_BUY'; }).length;
    const readyShipCnt = byScope(D.SHIPMENT_ROWS).filter(function (s) { return s.status === 'READY_TO_SHIP'; }).length;
    const notifUnread = NTF ? NTF.getCounts(state).unread : 0;

    function byScope(rows) {
      return (rows || []).filter(function (r) {
        return scope === 'ALL' || !r.country || r.country === 'ALL' || r.country === scope;
      });
    }

    let mainHtml = '';
    const warehouse=view==='ful-warehouse', stock=warehouse||view==='tcg-stock', access=window.LP_ACCESS();
    const scopedSite = new URLSearchParams(location.search).get('scope')?.toUpperCase();
    const assetText=(cn,tw,en)=>state.adminLang==='en'?en:state.adminLang==='zh-Hant'?tw:cn;
    const scopedRole=new URLSearchParams(location.search).has('workRole');
    const blocked = (scopedRole&&!stock) || !['ALL','TH'].includes(scope) || (scopedSite!=null&&!['ALL','TH'].includes(scopedSite)) ||
      (stock && !(warehouse?access.warehouse:access.stock));
    if(stock && blocked) {
      delete state.receiving;delete state.receiveLookup;delete state.stockQuery;delete state.skuFacets;delete state.stockFilter;delete state.wmsWiz;
      mainHtml=`<section role="status" class="luka-tonal-well">${assetText('当前范围不可访问泰国主仓。','目前範圍無法存取泰國主倉。','This scope has no access to the Thai warehouse.')}</section>`;
    } else if (blocked) mainHtml = `<section role="status" class="luka-tonal-well">${assetText('当前范围未开放，无法查看或修改业务数据。','目前範圍未開放，無法查看或修改業務資料。','This site is unavailable. Viewing and editing are disabled.')}</section>`;
    else if (view === 'fin-fx') mainHtml = FXM.renderFxPage(byScope, state);
    else if (stock) mainHtml = WMS.renderStockPage(state);
    else if (view === 'tcg-packs') mainHtml = STU.renderPacksStudio(state);
    else if (view === 'risk-cashouts') mainHtml = CSH.renderCashouts(byScope, state);
    else if (view === 'anomaly-audit' && ANOM) mainHtml = ANOM.renderPage(state);
    else if (view === 'risk-anti-abuse' && AA) mainHtml = AA.renderPage(state);
    else if (view === 'risk-users') mainHtml = GRW.renderUsers(state);
    else if (view === 'ful-procurement') mainHtml = OPS.renderProcurement(byScope, state);
    else if (view === 'ful-shipments') mainHtml = OPS.renderShipments(byScope, state);
    else if (view === 'ful-shipping-zones') mainHtml = window.LP_DELIVERY.renderPage(state);
    else if (view === 'growth-c2c') mainHtml = GRW.renderC2c(state);
    else if (view === 'mkt-overview' && MKT) mainHtml = MKT.renderOverview(state);
    else if (view === 'mkt-campaigns' && MKT) mainHtml = MKT.renderCampaigns(state);
    else if (view === 'mkt-vouchers' && MKT) mainHtml = MKT.renderVouchers(state);
    else if (view === 'mkt-redeem' && MKT) mainHtml = MKT.renderRedeem(state);
    else if (view === 'growth-cms') mainHtml = CMS.renderCms(state);
    else if (view === 'cms-popups' && PNTF) mainHtml = PNTF.renderPage(state);
    else if (view === 'ops-oracle' && JOBS) mainHtml = JOBS.renderOraclePage(state);
    else if (view === 'ops-jobs' && JOBS) mainHtml = JOBS.renderJobsPage(state);
    else if (view === 'ops-notifications' && NTF) mainHtml = NTF.renderPage(state);
    else mainHtml = MET.renderFinOverview(state);

    const GROUPS = [
      { id: 'g1', icon: 'coins', label: '财务与汇率', items: [['fin-overview', '资金与损益总览'], ['fin-fx', '手动汇率与通道配置']] },
      { id: 'g2', icon: 'vault', label: 'TCG 货品与卡包', badge: stockAnom, items: [...(access.stock?[['tcg-stock',assetText('卡牌库','卡牌庫','Card catalog'), stockAnom]]:[]), ['tcg-packs', '典藏卡包配置']] },
      { id: 'g3', icon: 'shield', label: '风控与用户', badge: pendingCash + aaUnrev + anomPending, items: [['risk-cashouts', '折现审批队列', pendingCash], ['risk-anti-abuse', '防羊毛与反作弊中心', aaUnrev], ['anomaly-audit', '异常单与退款查证', anomPending], ['risk-users', '用户档案与女巫风控']] },
      { id: 'g4', icon: 'truck', label: '履约作业', badge: toBuyCnt + readyShipCnt, items: [...(access.warehouse?[['ful-warehouse',assetText('主仓作业','主倉作業','Warehouse')]]:[]),['ful-procurement', '采购清单', toBuyCnt], ['ful-shipments', '发货工作台', readyShipCnt], ['ful-shipping-zones', assetText('邮费配置','運費設定','Shipping Rates')]] },
      { id: 'g5', icon: 'rewards', label: '营销中心', items: [['mkt-overview', '营销概览与托管池'], ['mkt-campaigns', '活动与周签排期'], ['mkt-vouchers', '卡券模板与发券台'], ['mkt-redeem', '兑换码中心'], ['growth-c2c', '好友邀请试运行']] },
      { id: 'g6', icon: 'packs', label: '内容管理 CMS', items: [['growth-cms', '轮播图与常见问题'], ['cms-popups', 'C 端公告与玩家消息']] },
      { id: 'g7', icon: 'shield', label: '运维与行情监控', badge: notifUnread, items: [['ops-notifications', '通知与告警中心', notifUnread], ['ops-oracle', '外部行情与比价'], ['ops-jobs', '后台任务调度']] }
    ];

    mount.innerHTML = `<aside class="luka-sidebar ${state.lukaCollapsed ? 'collapsed' : ''}">
      <div class="luka-sb-head">
        <div class="luka-brand">${(window.PV_BRAND_ICONS && window.PV_BRAND_ICONS.renderLuckplayMark) ? window.PV_BRAND_ICONS.renderLuckplayMark(20) : D.ICONS.packs}<span>Luckplay 中文控台</span></div>
        <button type="button" class="luka-icon-btn" id="luka-sb-collapse" title="折叠侧栏" aria-label="折叠侧栏" aria-expanded="true">${D.ICONS.panel}</button>
      </div>
      <nav class="luka-sb-nav" aria-label="后台五大功能组">
        ${GROUPS.map(function (g) {
          const isOpen = state.lukaGroups[g.id] !== false;
          return `<div>
            <button type="button" class="luka-grp-btn" data-agrp="${g.id}" aria-expanded="${isOpen}">
              <span class="luka-nav-left">${D.ICONS[g.icon]}<span style="font-weight:700">${g.label}</span></span>
              <span style="display:inline-flex;align-items:center;gap:4px">${(!isOpen && g.badge) ? `<span class="luka-amber-badge num">${g.badge}</span>` : ''}${D.ICONS.chev}</span>
            </button>
            ${isOpen ? `<div class="luka-grp-children">
              ${g.items.map(function (it) {
                return `<button type="button" class="luka-nav-btn ${view === it[0] ? 'active' : ''}" data-aview="${it[0]}" ${view === it[0] ? 'aria-current="page"' : ''}>
                  <span>${it[1]}</span>
                  ${it[2] ? `<span class="luka-amber-badge num">${it[2]}</span>` : ''}
                </button>`;
              }).join('')}
            </div>` : ''}
          </div>`;
        }).join('')}
      </nav>
      <div class="luka-sb-foot">
        <div style="font-size:var(--ui-caption, 12px);color:#525252" title="端口 9443 · TLS 1.3 双向认证 · 纯 TCG 内网">内网 · 双向认证（独立后台原型）</div>
        <div style="font-size:11px;color:#737373;padding:6px 8px;border-radius:8px;background:#f5f5f5;text-align:center">已与 C 端物理分离 · 端口 9443 仿真</div>
      </div>
    </aside>
    <div class="luka-main-wrap">
      <header class="luka-topbar ${anyAlert ? 'alert-red' : ''}">
        <div class="luka-top-left">
          ${state.lukaCollapsed ? `<button type="button" class="luka-icon-btn" id="luka-sb-expand" aria-label="展开侧栏" aria-expanded="false">${D.ICONS.panel}</button>` : ''}
          <select class="luka-scope-select" id="luka-scope-sel" aria-label="RBAC 站点权限范围">
            ${blocked?'<option disabled selected>—</option>':`<option value="TH">${assetText('泰国','泰國','Thailand')} (TH · THB)</option>`}
          </select>
          <span class="luka-solvency-pill num ${coverDanger ? 'is-danger' : ''}" title="按轨道独立监测偿付覆盖率 >= 110%">偿付覆盖率：全站 ${W.globalCoverPct.toFixed(1)}% · 法币 ${W.fiatCoverPct.toFixed(1)}% · USDT ${W.usdtCoverPct.toFixed(1)}%</span>
        </div>
        <div class="luka-top-right">
          <select class="luka-scope-select" id="luka-lang-sel" aria-label="后台界面语言">
            <option value="zh-Hans" ${(state.adminLang || 'zh-Hans') === 'zh-Hans' ? 'selected' : ''}>简中</option>
            <option value="zh-Hant" ${state.adminLang === 'zh-Hant' ? 'selected' : ''}>繁中</option>
            <option value="en" ${state.adminLang === 'en' ? 'selected' : ''}>EN</option>
          </select>
          <label class="luka-switch-wrap"><span>维护模式</span><button type="button" role="switch" aria-checked="${!!state.killMaint}" class="luka-switch ${state.killMaint ? 'on' : ''}" data-kill="killMaint"><span class="luka-switch-thumb"></span></button></label>
          <label class="luka-switch-wrap"><span data-no-i18n="1">${assetText('停新抽','暫停抽卡','Pause draws')}</span><button type="button" role="switch" aria-checked="${!!state.killNewDraws}" class="luka-switch ${state.killNewDraws ? 'on' : ''}" data-kill="killNewDraws"><span class="luka-switch-thumb"></span></button></label>
          <label class="luka-switch-wrap"><span>暂停折现</span><button type="button" role="switch" aria-checked="${!!state.killSellback}" class="luka-switch ${state.killSellback ? 'on' : ''}" data-kill="killSellback"><span class="luka-switch-thumb"></span></button></label>
          ${NTF ? NTF.renderTopbarBell(state) : ''}
          <span class="l-badge gray">管理员-A · YK#7C91</span>
        </div>
      </header>
      <main class="luka-content">${NTF ? NTF.renderJumpBanner(state, view) : ''}${mainHtml}</main>
    </div>`;

    const rerenderAdmin = function () { render(state, refresh); };
    const colBtn = document.getElementById('luka-sb-collapse'), expBtn = document.getElementById('luka-sb-expand');
    if (colBtn) colBtn.addEventListener('click', function () { state.lukaCollapsed = true; rerenderAdmin(); });
    if (expBtn) expBtn.addEventListener('click', function () { state.lukaCollapsed = false; rerenderAdmin(); });
    mount.querySelectorAll('[data-agrp]').forEach(function (b) {
      b.addEventListener('click', function () { const g = b.getAttribute('data-agrp'); state.lukaGroups[g] = state.lukaGroups[g] === false; rerenderAdmin(); });
    });
    mount.querySelectorAll('[data-aview]').forEach(function (b) {
      b.addEventListener('click', function () {
        const curSbNav = mount.querySelector('.luka-sb-nav');
        if (curSbNav) state._sbScrollTop = curSbNav.scrollTop;
        state.adminView = b.getAttribute('data-aview');
        state.opsToast = ''; state.opsToastType = ''; state.fxErr = ''; state.giftErr = '';
        rerenderAdmin();
        try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch (_) { window.scrollTo(0, 0); }
      });
    });
    document.getElementById('luka-scope-sel').addEventListener('change', function (e) { if(state.adminScope!==e.target.value){
        delete state.receiving;
        delete state.wmsWiz;
        delete state.stockFilter;delete state.intakeAdvanced;delete state.receiveLookup;delete state.stockQuery;delete state.skuFacets;
        delete state.quotaNote;
      }
      state.adminScope = e.target.value; state.opsToast = ''; rerenderAdmin(); });
    document.getElementById('luka-lang-sel').addEventListener('change', function (e) { state.adminLang = e.target.value; rerenderAdmin(); });
    mount.querySelectorAll('[data-kill]').forEach(function (b) {
      b.addEventListener('click', function () { if (blocked) return; const k = b.getAttribute('data-kill'); state[k] = !state[k]; rerenderAdmin(); });
    });
    const backPlayerBtn = document.getElementById('luka-back-player');
    if (backPlayerBtn) {
      backPlayerBtn.addEventListener('click', function () {
        state.surface = 'player';
        state.view = 'home';
        refresh();
      });
    }

    if (scopedRole || blocked)mount.querySelectorAll('[data-kill]').forEach(el=>{el.disabled=true;el.hidden=true});
    if (blocked) {
      mount.onclick = null;
      mount.querySelectorAll('[data-kill]').forEach(b=>{b.disabled=true;});
      mount.querySelector('.luka-solvency-pill')?.remove();
      
      return;
    }
    // Global delegation for [data-open-risk] (uid|orderId) and [data-goto]
    mount.onclick = function (ev) {
      const riskEl = ev.target.closest && ev.target.closest('[data-open-risk]');
      if (riskEl && DRW) {
        ev.stopPropagation();
        const parts = String(riskEl.getAttribute('data-open-risk') || '').split('|');
        DRW.open(parts[0] || 'USR-7F3A91', parts[1] || '', state, rerenderAdmin);
        return;
      }
      const goEl = ev.target.closest && ev.target.closest('[data-goto]');
      if (goEl) {
        ev.stopPropagation();
        const dest = goEl.getAttribute('data-goto');
        state.adminView = VIEW_ALIASES[dest] || dest;
        state.opsToast = ''; state.opsToastType = '';
        rerenderAdmin();
      }
    };

    if(stock)document.documentElement.lang=state.adminLang||'zh-Hans';
    if (window.PV_I18N_CONTENT && state.adminLang && state.adminLang !== 'zh-Hans') {
      document.documentElement.lang = state.adminLang;
      window.PV_I18N_CONTENT.localizeAdminDom(mount, state.adminLang);
    }

    if (MET && MET.bindEvents) MET.bindEvents(mount, state, rerenderAdmin);
    if (FXM && FXM.bindEvents) FXM.bindEvents(mount, state, rerenderAdmin, refresh);
    if (WMS && WMS.bindEvents) WMS.bindEvents(mount, state, rerenderAdmin);
    if (STU && STU.bindEvents) STU.bindEvents(mount, state, rerenderAdmin, refresh);
    if (CSH && CSH.bindEvents) CSH.bindEvents(mount, state, rerenderAdmin);
    if (GRW && GRW.bindEvents) GRW.bindEvents(mount, state, rerenderAdmin);
    if (OPS && OPS.bindEvents) OPS.bindEvents(mount, state, rerenderAdmin, refresh);
    if (window.LP_DELIVERY && window.LP_DELIVERY.bindPage) window.LP_DELIVERY.bindPage(mount, state, rerenderAdmin);
    if (CMS && CMS.bindEvents) CMS.bindEvents(mount, state, rerenderAdmin);
    if (MKT && MKT.bindEvents) MKT.bindEvents(mount, state, rerenderAdmin);
    if (JOBS && JOBS.bindEvents) JOBS.bindEvents(mount, state, rerenderAdmin);
    if (NTF && NTF.bindEvents) NTF.bindEvents(mount, state, rerenderAdmin);
    if (PNTF && PNTF.bindEvents) PNTF.bindEvents(mount, state, rerenderAdmin);
    if (AA && AA.bindEvents) AA.bindEvents(mount, state, rerenderAdmin);
    if (ANOM && ANOM.bindEvents) ANOM.bindEvents(mount, state, rerenderAdmin);

    const nextSbNav = mount.querySelector('.luka-sb-nav');
    if (nextSbNav && typeof state._sbScrollTop === 'number') {
      nextSbNav.scrollTop = state._sbScrollTop;
    }

    if (focusId) {
      const nextFocus = document.getElementById(focusId);
      if (nextFocus && mount.contains(nextFocus)) {
        try { nextFocus.focus({ preventScroll: true }); } catch (_) { try { nextFocus.focus(); } catch (__) {} }
        if (typeof selS === 'number' && typeof selE === 'number' && typeof nextFocus.setSelectionRange === 'function') {
          try { nextFocus.setSelectionRange(selS, selE); } catch (_) {}
        }
      }
    }
  }

  return { render: render, openDetailDialog: openDetailDialog, SELLBACK_ROWS: D.SELLBACK_ROWS, SHIPMENT_ROWS: D.SHIPMENT_ROWS };
})();

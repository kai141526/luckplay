// V10.8 页面 ⑥ 用户档案与女巫风控 & 页面 ⑨ C2C 邀请试运行（3 桶余额 live 调账 · 点击 UID 拉起零明文风控抽屉 · 4 子标签纯 C2C 零外部推广码）
window.PV_ADMIN_GROWTH = (function () {
  const D = window.PV_DATA;
  const L = window.PV_LEDGER, wallets = window.PV_PROMO_WALLETS;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };

  const SYBIL_CLUSTERS = [
    { clusterId: 'CLU-TH-041', signal: '同网络与同设备指纹关联', uids: ['USR-9D44E1', 'USR-9D44E2', 'USR-9D44E3', 'USR-9D44E4'], action: '拦截邀友奖励 · 折现已挂起', badge: 'red' },
    { clusterId: 'CLU-TH-038', signal: '历史绑定同一银行卡尾号 •••• 3301', uids: ['USR-4C81D2', 'USR-8B21C4'], action: '命中历史共用收款卡，待人工复核', badge: 'orange' }
  ];
  const {maskHandle, restrictedHandle} = window.PV_ACCOUNT_SESSION;
  function fmtSourceZh(src) {
    return String(src || '').replace(/^Fresh Paid Draws\s+(THB\s*[\d,.]+)$/i, '新增实付开包 · $1');
  }

  const C2C_LEADERBOARD = [
    { rank: 1, uid: 'USR-7F3A91', handle: 'col***_88', code: 'PV-TH-8F4K', qualified: 3, volRM: 1250, earnedRM: 37.50, risk: 'CLEAN' },
    { rank: 2, uid: 'USR-8B21C4', handle: 'ahm***_tcg', code: 'PV-TH-2B9Q', qualified: 2, volRM: 920, earnedRM: 27.60, risk: 'CLEAN' },
    { rank: 3, uid: 'USR-4C81D2', handle: 'wei***_151', code: 'PV-TH-6C1W', qualified: 1, volRM: 350, earnedRM: 10.50, risk: 'CLEAN' }
  ];

  function getUserBuckets(u) {
    return wallets.getAccountBalances(u.uid);
  }

  const operators = ['管理员-A (YK#7C91)', '运营总监-C (YK#4E12)', '财务-B (YK#9A2E)', '风控官-D (YK#3B88)'];
  function renderUsers(state) {
    const q = (state.userSearchQ || '').trim().toLowerCase();
    const rows = D.USER_PROFILES.filter(function (u) {
      return !q || u.uid.toLowerCase().indexOf(q) >= 0 || restrictedHandle(u.uid, u.handle).toLowerCase().indexOf(q) >= 0;
    });

    const pa = state.pendingUserAdj;
    const ops = operators, grant = pa?.kind === 'grant';
    const pendingBar = pa ? `<div class="luka-card" style="border-color:#93C5FD;background:#EFF6FF">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div style="font-size:0.82rem;color:#1E3A8A"><strong>待异员 2/2 复核调账：</strong><span class="mono">${D.esc(pa.ref)}</span> · ${D.esc(pa.uid)} · <strong>${D.esc(pa.label)}</strong>（发起人：${D.esc(pa.maker)}）</div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <select class="luka-select" id="gr-adj-checker" aria-label="调账复核员" style="height:30px;font-size:0.76rem">${grant ? '<option value="" selected>选择复核人</option>' : ''}${ops.map(function (op) { return `<option value="${D.esc(op)}" ${grant ? (op === pa.maker ? 'disabled' : '') : op === (pa.maker === ops[2] ? ops[3] : ops[2]) ? 'selected' : ''}>复核: ${D.esc(op)}</option>`; }).join('')}</select>
          <button type="button" class="luka-btn sm primary" id="gr-adj-approve" ${grant ? 'disabled' : ''}>② 异员复签并入账</button>
          <button type="button" class="luka-btn sm" id="gr-adj-cancel">撤销</button>
        </div>
      </div>
    </div>` : '';
    return `<div class="luka-page-head">
      <div>
        <h1>用户档案与女巫风控</h1>
        <p>人工调账须由两人分别使用硬件密钥确认；未首充用户的赠金进入锁定赠金余额。</p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <select class="luka-select" id="gr-adj-maker" aria-label="当前操作员" style="height:34px;font-size:0.78rem">${ops.map(function (op) { return `<option value="${D.esc(op)}" ${op === (state.adjMaker || ops[0]) ? 'selected' : ''}>发起人: ${D.esc(op)}</option>`; }).join('')}</select>
        <input type="text" class="luka-input" id="gr-user-q" placeholder="按 UID 或脱敏昵称搜索..." value="${D.esc(state.userSearchQ || '')}" style="width:210px">
      </div>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    ${pendingBar}

    <div class="luka-card">
      <h2 class="luka-card-title">1. 收藏家三桶钱包台账（本金 / 可用赠金 / 锁定赠金）</h2>
      <div class="luka-table-wrap"><table class="luka-table luka-users-table" id="adm-users-table">
        <thead><tr><th>匿名 UID（查看档案）</th><th>脱敏画像与收款目标</th><th style="text-align:right">本金余额</th><th style="text-align:right">可用赠金</th><th style="text-align:right">锁定赠金</th><th>风控状态</th><th>实时调账</th><th>账号管控</th></tr></thead>
        <tbody>${rows.map(function (u) {
          const b = getUserBuckets(u);
          const pendingClu = u.sybil !== 'SYBIL_CONFIRMED' ? SYBIL_CLUSTERS.find(function (c) { return c.uids.indexOf(u.uid) >= 0; }) : null;
          const riskTag = u.sybil === 'SYBIL_CONFIRMED'
            ? '<span class="l-badge red">确认女巫簇</span>'
            : pendingClu
              ? `<button type="button" class="l-badge amber" style="border:0;cursor:pointer" data-jump-clu="${D.esc(pendingClu.clusterId)}" title="点击定位关联预警 ${D.esc(pendingClu.clusterId)}">收款目标待复核</button>`
              : '<span class="l-badge green">正常</span>';
          return `<tr>
            <td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(u.uid)}">${D.esc(u.uid)}</button>${wallets.emailForUid(u.uid) === wallets.owner() ? ' <span class="l-badge blue">当前玩家账号</span>' : ''}</td>
            <td><strong>${D.esc(restrictedHandle(u.uid, u.handle))}</strong> · <span style="white-space:nowrap">${D.esc(u.level)}</span>${String(u.destMasked || '').split(' · ').map(function (d) { return `<div style="font-size:var(--ui-caption, 12px);color:#525252;white-space:nowrap" class="mono">${D.esc(d)}</div>`; }).join('')}</td>
            <td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmtMoney(b.paid, 'th')}</strong></td>
            <td class="num luka-num-nowrap" style="text-align:right;color:#1E40AF"><strong>${D.fmtMoney(b.free, 'th')}</strong></td>
            <td class="num luka-num-nowrap" style="text-align:right;color:#92400E"><strong>${D.fmtMoney(b.locked, 'th')}</strong></td>
            <td><div style="display:flex;gap:4px;flex-wrap:wrap">${riskTag}<span class="l-badge ${u.frozen ? 'red' : 'green'}">${u.frozen ? '已冻结' : '可用'}</span></div></td>
            <td><div style="display:flex;gap:3px;flex-wrap:nowrap;align-items:center">
              <button type="button" class="luka-btn sm" data-gr-paid="${D.esc(u.uid)}">+THB 100 本金</button>
              <button type="button" class="luka-btn sm" data-gr-grant="${D.esc(u.uid)}" ${u.frozen?'disabled':''}>+THB 50 赠金</button>
              <span style="border-left:1px solid #E5E5E5;height:16px;margin:0 1px"></span>
              <button type="button" class="luka-btn sm" style="${b.free >= 50 ? 'border-color:#FDBA74;color:#9A3412' : ''}" data-gr-deduct="${D.esc(u.uid)}" ${b.free < 50 ? 'disabled' : ''}>-THB 50 扣可用赠金</button>
            </div>${b.free < 50 ? '<div style="font-size:var(--ui-caption, 12px);color:#737373;margin-top:3px">可用赠金不足 THB 50</div>' : ''}</td>
            <td style="white-space:nowrap"><button type="button" class="luka-btn sm ${u.frozen ? '' : 'danger-ghost'}" data-gr-freeze="${D.esc(u.uid)}">${u.frozen ? '解冻账号' : '冻结账号'}</button></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>

    <div class="luka-card">
      <h2 class="luka-card-title">2. 关联账号风控预警</h2>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>簇编号</th><th>关联特征</th><th>关联匿名 UID（查看档案）</th><th>自动风控策略</th></tr></thead>
        <tbody>${SYBIL_CLUSTERS.map(function (c) {
          return `<tr id="clu-${D.esc(c.clusterId)}"><td class="mono" style="white-space:nowrap"><strong>${D.esc(c.clusterId)}</strong></td><td>${D.esc(c.signal)}</td><td><div class="luka-uid-chips">${c.uids.map(function (id) { return `<button type="button" class="luka-btn sm mono" data-open-risk="${D.esc(id)}" style="color:#1D4ED8;height:24px;padding:0 7px">${D.esc(id)}</button>`; }).join('')}</div></td><td><span class="l-badge ${c.badge}">${D.esc(c.action)}</span></td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function renderC2c(state) {
    const rc = D.REFERRAL_CONFIG; if (rc.syncEffective) rc.syncEffective();
    const currentMonth = window.PV_PROMOS && window.PV_PROMOS.getClockDate ? window.PV_PROMOS.getClockDate().slice(0, 7) : '2026-12', effectiveMonth = rc.scheduledEffectiveMonth || currentMonth;
    const tab = state.c2cTab || 'cfg';
    const pctUsed = Math.min(100, Math.round((rc.escrowUsedRM / Math.max(1, rc.escrowPoolRM)) * 100));
    const sybilFriends = rc.invitedFriends.filter(function (f) { return f.risk === 'SYBIL'; });

    let body = '';
    if (tab === 'board') {
      const boardRows = C2C_LEADERBOARD.map(function (r) {
        const rowsForInv = (rc.earningsLedger || []).filter(function (lg) { return lg && lg.status !== 'CLAWED_BACK' && lg.role !== 'INVITEE' && (lg.inviterUid || 'USR-7F3A91') === r.uid && lg.uid !== r.uid; });
        const uniq = {}; rowsForInv.forEach(function (lg) { if (lg.uid) uniq[lg.uid] = true; });
        const vol = r2(rowsForInv.reduce(function (s, lg) {
          const rec = (D.REF_RECORDS || []).find(function (x) { return x.id === lg.id; });
          const m = !rec && String(lg.source || '').match(/THB\s*([\d,.]+)/i);
          return s + (rec ? Number(rec.freshPaidSpendRM || 0) : (m ? Number(m[1].replace(/,/g, '')) : 0));
        }, 0));
        const earn = r2(rowsForInv.reduce(function (s, lg) { return s + Number(lg.rewardRM || 0); }, 0));
        return Object.assign({}, r, { qualified: Object.keys(uniq).length, volRM: vol, earnedRM: earn });
      });
      body = `<div class="luka-card">
        <h2 class="luka-card-title">邀请榜</h2>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>排名</th><th>邀请人编号</th><th>脱敏昵称</th><th>个人邀请码</th><th style="text-align:right">达标好友数</th><th style="text-align:right">好友实付开包额</th><th style="text-align:right">累计返佣<div style="font-size:var(--ui-caption, 12px);font-weight:400;color:#525252">首充后领入可用赠金</div></th></tr></thead>
          <tbody>${boardRows.map(function (r) {
            return `<tr><td class="num"><strong>#${r.rank}</strong></td><td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(r.uid)}">${D.esc(r.uid)}</button></td><td>${D.esc(restrictedHandle(r.uid, r.handle))}</td><td class="mono">${D.esc(r.code)}</td><td class="num" style="text-align:right">${r.qualified}</td><td class="num luka-num-nowrap" style="text-align:right">${D.fmtMoney(r.volRM, 'th')}</td><td class="num luka-num-nowrap" style="text-align:right;color:#166534"><strong>${D.fmtMoney(r.earnedRM, 'th')}</strong></td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>`;
    } else if (tab === 'ledger') {
      const filterUid = state.c2cLedgerFilterUid || '';
      const ledgerRows = filterUid ? rc.earningsLedger.filter(function (lg) { return (lg.inviterUid || 'USR-7F3A91') === filterUid; }) : rc.earningsLedger;
      const coolingCnt = ledgerRows.filter(function (lg) { return lg.status === 'COOLING'; }).length;
      const filterChip = filterUid
        ? `<button type="button" class="l-badge blue" id="c2c-clear-inv-filter" style="border:0;cursor:pointer" title="点击显示全部邀请人">仅看邀请人 ${D.esc(filterUid)} ×</button>`
        : `<button type="button" class="l-badge gray" id="c2c-reset-inv-filter" style="border:0;cursor:pointer">全部邀请人</button>`;
      body = `<div class="luka-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><h2 class="luka-card-title" style="margin:0">返佣结算明细</h2>${filterChip}${!coolingCnt ? `<span style="font-size:0.78rem;color:#525252">${filterUid ? '该邀请人暂无到期返佣' : '当前暂无到期返佣'}</span>` : ''}</div>
          <button type="button" class="luka-btn sm ${coolingCnt ? 'primary' : ''}" id="c2c-settle-cool" ${coolingCnt ? '' : 'disabled'}>${filterUid ? '结算该邀请人的到期返佣' : '结算到期返佣'}${coolingCnt ? '（' + coolingCnt + '）' : ''}</button>
        </div>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>返佣单号</th><th>受邀人编号 / 昵称</th><th>返佣领取人</th><th>实付消费来源</th><th style="text-align:right">比例</th><th style="text-align:right">返佣额</th><th>入账类型</th><th>状态</th></tr></thead>
          <tbody>${ledgerRows.length === 0 ? '<tr><td colspan="8" style="text-align:center;color:#525252;padding:18px">暂无返佣结算明细。</td></tr>' : ledgerRows.map(function (lg) {
            const clawed = lg.status === 'CLAWED_BACK', cooling = lg.status === 'COOLING';
            const inviterUid = lg.inviterUid || 'USR-7F3A91';
            return `<tr><td class="mono" style="white-space:nowrap">${D.esc(lg.id)}</td><td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(lg.uid || 'USR-8B21C4')}">${D.esc(lg.uid || 'USR-8B21C4')}</button> · ${D.esc(maskHandle(lg.friend))}</td><td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(inviterUid)}">${D.esc(inviterUid)}</button></td><td>${D.esc(fmtSourceZh(lg.source))}</td><td class="num" style="text-align:right">${D.esc(lg.pct)}</td><td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmtMoney(lg.rewardRM || 0, 'th')}</strong></td><td><span class="l-badge blue">可用赠金（首充可领）</span></td><td><span class="l-badge ${clawed ? 'red' : cooling ? 'amber' : 'green'}">${clawed ? '已追回取消' : cooling ? ((lg.coolingDays || rc.coolingDays || 7) + ' 天冷静期') : '已结算'}</span></td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>`;
    } else if (tab === 'sybil') {
      const flaggedLedger = rc.earningsLedger.filter(function (lg) { return lg.status === 'CLAWED_BACK' || SYBIL_CLUSTERS.some(function (c) { return c.uids.indexOf(lg.uid) >= 0; }); });
      body = `<div class="luka-card">
        <h2 class="luka-card-title">已拦截账号（${sybilFriends.length}）</h2>
        <div class="luka-table-wrap" style="margin-bottom:12px"><table class="luka-table">
          <thead><tr><th>受邀人编号</th><th>脱敏昵称</th><th>拦截状态</th><th style="text-align:right">充值额</th><th style="text-align:right">拦截返佣</th><th>风控操作</th></tr></thead>
          <tbody>${sybilFriends.length === 0 ? '<tr><td colspan="6" style="text-align:center;color:#525252;padding:16px">当前无关联拦截记录。</td></tr>' : sybilFriends.map(function (f) {
            return `<tr><td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(f.uid)}">${D.esc(f.uid)}</button></td><td>${D.esc(restrictedHandle(f.uid, f.handle))}</td><td><span class="l-badge red">已拦截</span></td><td class="num luka-num-nowrap" style="text-align:right">${D.fmtMoney(f.topupRM, 'th')}</td><td class="num luka-num-nowrap" style="text-align:right">THB 0.00</td><td><button type="button" class="luka-btn sm" data-open-risk="${D.esc(f.uid)}">查看风控档案 →</button></td></tr>`;
          }).join('')}</tbody>
        </table></div>
        <h3 class="luka-card-title">已结算返佣待复核</h3>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>返佣单号</th><th>受邀人</th><th>来源</th><th>返佣领取人</th><th>关联风控状态</th><th style="text-align:right">金额</th><th>状态</th><th>事后处置</th></tr></thead>
          <tbody>${flaggedLedger.length === 0 ? '<tr><td colspan="8" style="text-align:center;color:#525252;padding:16px">当前无命中预警的返佣记录。</td></tr>' : flaggedLedger.map(function (lg) {
            const clawed = lg.status === 'CLAWED_BACK', cooling = lg.status === 'COOLING';
            const inviterUid = lg.inviterUid || 'USR-7F3A91';
            const clu = SYBIL_CLUSTERS.find(function (c) { return c.uids.indexOf(lg.uid) >= 0; });
            const riskCell = clu ? `<span class="l-badge amber">命中 ${D.esc(clu.clusterId)} 待核</span>` : '<span class="l-badge red">已追回</span>';
            const actCell = clawed ? '<span style="color:#737373;font-size:0.75rem">已追回</span>' : `<button type="button" class="luka-btn sm" style="border-color:#F59E0B;color:#92400E" data-c2c-review="${D.esc(lg.id)}">复核本单</button>`;
            return `<tr><td class="mono">${D.esc(lg.id)}</td><td>${D.esc(maskHandle(lg.friend))}</td><td>${D.esc(fmtSourceZh(lg.source))}</td><td style="white-space:nowrap"><button type="button" class="luka-uid-link mono" data-open-risk="${D.esc(inviterUid)}">${D.esc(inviterUid)}</button></td><td>${riskCell}</td><td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmtMoney(lg.rewardRM || 0, 'th')}</strong></td><td><span class="l-badge ${clawed ? 'red' : cooling ? 'amber' : 'green'}">${clawed ? '已追回' : cooling ? '冷静期' : '已结算'}</span></td><td style="white-space:nowrap">${actCell}</td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>`;
    } else {
      body = `<div class="luka-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px">
          <h2 class="luka-card-title" style="margin:0">邀请规则</h2>
          <label class="luka-switch-wrap"><span>启用试运行</span><button type="button" role="switch" aria-checked="${!!rc.enabled}" class="luka-switch ${rc.enabled ? 'on' : ''}" id="c2c-toggle-on" style="${rc.enabled ? 'background:#16A34A' : ''}"><span class="luka-switch-thumb"></span></button></label>
        </div>
        <div style="margin:0 0 12px;font-size:0.8rem;color:#525252;display:grid;gap:4px">
          <div><strong style="color:#171717">怎么绑：</strong>仅限新客注册时通过邀请链接或注册弹窗填写绑定（注册后 5 分钟内锁定，绑定后永久不可修改，收银台与邀请中心不提供事后补录）。</div>
          <div><strong style="color:#171717">怎么算：</strong>充值满 ${rc.coolingDays || 7} 天后，比较已过冷却期的实付充值总额和用新充值资金开包的总额，取较小值，只对比上次结算多出的部分计佣。每位好友自注册起计佣 ${rc.windowDays || 30} 天，比例、期限和单好友封顶在绑定时锁定；当前月最多 ${rc.monthlyFriendLimit || 20} 位好友、${D.fmtMoney(rc.monthlyCapRM ?? 1500, 'th')}。</div>
          <div><strong style="color:#171717">怎么解锁：</strong>通过关联账号检查后，邀请人完成本人首笔达标充值即可领取已到期返佣；领取后计入可用赠金。</div>
        </div>
        <div class="luka-tonal-well" style="font-size:0.8rem;margin-bottom:12px;display:grid;gap:4px"><div><strong>当前生效月 ${D.esc(currentMonth)}</strong>：${rc.monthlyFriendLimit || 20} 位好友 · ${D.fmtMoney(rc.monthlyCapRM ?? 1500, 'th')}</div><div><strong>下月生效 ${D.esc(effectiveMonth)}</strong>：${rc.scheduledMonthlyFriendLimit || 20} 位好友 · ${D.fmtMoney(rc.scheduledMonthlyCapRM ?? 1500, 'th')}</div><div style="color:#525252">保存只排期下月上限；本月消费页与存量记录不追溯。切换时钟至生效月后应用。</div></div>
        <div class="luka-form-grid luka-form-grid-4" style="margin-bottom:12px">
          <label>邀请人返佣比例 (%)<input type="number" step="0.5" min="0" max="15" class="luka-input num" id="c2c-inv-pct" value="${rc.inviterPct}"></label>
          <label>被邀新客首充加成 (%)<input type="number" step="0.5" min="0" max="20" class="luka-input num" id="c2c-bon-pct" value="${rc.inviteeBonusPct}"></label>
          <label>被邀首充赠金封顶 (THB)<input type="number" step="10" min="10" max="5000" class="luka-input num" id="c2c-bon-cap" value="${rc.inviteeBonusCapRM || 250}"></label>
          <label>达标最低首充门槛 (THB)<input type="number" step="5" min="10" max="500" class="luka-input num" id="c2c-min-top" value="${rc.minQualifyingTopupRM}"></label>
          <label>单好友返佣上限 (THB)<input type="number" step="10" min="50" max="5000" class="luka-input num" id="c2c-friend-cap" value="${rc.perFriendCapRM || 300}"></label>
          <label>下月人数上限 (人)<input type="number" step="1" min="1" max="20" class="luka-input num" id="c2c-friend-limit" value="${rc.scheduledMonthlyFriendLimit || 20}"></label>
          <label>下月金额上限 (THB)<input type="number" step="50" min="0" max="1500" class="luka-input num" id="c2c-cap-rm" value="${rc.scheduledMonthlyCapRM ?? 1500}"></label>
          <label>结算冷静期 (天)<input type="number" step="1" min="1" max="30" class="luka-input num" id="c2c-cool-days" value="${rc.coolingDays || 7}"></label>
          <div style="display:flex;align-items:flex-end"><button type="button" class="luka-btn primary" id="c2c-save-cfg" style="width:100%;justify-content:center;padding:0 16px">保存并同步</button></div>
        </div>
        <div class="luka-tonal-well" style="font-size:0.8rem">
          <div style="display:flex;justify-content:space-between"><span>独立获客托管池预算已用</span><strong class="num">${D.fmtMoney(rc.escrowUsedRM, 'th')} / ${D.fmtMoney(rc.escrowPoolRM, 'th')} (${pctUsed}%)</strong></div>
          <div class="luka-water-bar"><div class="luka-water-fill" style="width:${pctUsed}%"></div></div>
        </div>
      </div>`;
    }

    return `<div class="luka-page-head">
      <div>
        <h1>好友邀请试运行</h1>
      </div>
      <span class="l-badge ${rc.enabled ? 'green' : 'red'}">${rc.enabled ? '邀请人返佣 ' + rc.inviterPct + '% · 新客首充 +' + rc.inviteeBonusPct + '%' : '已暂停'}</span>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <div class="luka-tab-bar" role="tablist">
      ${[['cfg', '参数与开关'], ['board', '邀请榜'], ['ledger', '邀请明细 (' + rc.earningsLedger.length + ')'], ['sybil', '关联账号拦截与追回']].map(function (t) {
        return `<button type="button" class="luka-tab-btn ${tab === t[0] ? 'active' : ''}" data-c2c-tab="${t[0]}">${t[1]}</button>`;
      }).join('')}
    </div>
    ${body}`;
  }

  function bindEvents(mount, state, rerender) {
    const uq = document.getElementById('gr-user-q'), mkSel = document.getElementById('gr-adj-maker');
    if (uq) uq.addEventListener('input', function (e) { state.userSearchQ = e.target.value; rerender(); });
    if (mkSel) mkSel.addEventListener('change', function (e) { state.adjMaker = e.target.value; });
    mount.querySelectorAll('[data-jump-clu]').forEach(function (b) {
      b.addEventListener('click', function () {
        const row = document.getElementById('clu-' + b.getAttribute('data-jump-clu'));
        if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.style.background = '#FEF3C7'; setTimeout(function () { row.style.background = ''; }, 1600); }
      });
    });
    const recipients = window.PV_REWARD_RECIPIENTS;
    function grantError(msg) {
      state.opsToastType = 'err'; state.opsToast = msg; rerender();
    }
    function queueUserAdj(uid, kind, amt, label) {
      if (state.pendingUserAdj?.kind === 'grant' || kind === 'grant' && state.pendingUserAdj)
        return grantError('请先完成或撤回待复核的调账单。');
      if (kind==='grant' && !recipients.usable(recipients.find(state,uid)))
        return grantError('用户不可用，不能补发赠金。');
      const maker = state.adjMaker || (mkSel && mkSel.value) || '管理员-A (YK#7C91)';
      let ref = 'ADJ-' + kind.toUpperCase() + '-' + String(Date.now()).slice(-6);
      if (kind==='grant') {
        const base=ref;
        for (let n=2; recipients.used(ref,state); n++) ref=base+'-'+n;
      }
      state.pendingUserAdj = { ref: ref, uid: uid, kind: kind, amountRM: amt, label: label, maker: maker };
      state.opsToastType = 'info'; state.opsToast = `① ${maker} 已发起调账工单 ${ref}（${uid} ${label}），请由异员复核人点击②放行。`;
      rerender();
    }
    mount.querySelectorAll('[data-gr-paid]').forEach(function (b) { b.addEventListener('click', function () { queueUserAdj(b.getAttribute('data-gr-paid'), 'paid', 100, '+THB 100 本金'); }); });
    mount.querySelectorAll('[data-gr-grant]').forEach(function (b) { b.addEventListener('click', function () { queueUserAdj(b.getAttribute('data-gr-grant'), 'grant', 50, '+THB 50 赠金'); }); });
    mount.querySelectorAll('[data-gr-deduct]').forEach(function (b) { b.addEventListener('click', function () { queueUserAdj(b.getAttribute('data-gr-deduct'), 'deduct', 50, '-THB 50 扣可用赠金'); }); });
    const adjCan = document.getElementById('gr-adj-cancel'), adjApp = document.getElementById('gr-adj-approve');
    const reviewer = document.getElementById('gr-adj-checker');
    if (reviewer && adjApp && state.pendingUserAdj?.kind === 'grant') {
      reviewer.addEventListener('change', () => {
        adjApp.disabled = !operators.includes(reviewer.value) || reviewer.value === state.pendingUserAdj?.maker;
      });
    }
    if (adjCan) adjCan.addEventListener('click', function () { state.pendingUserAdj = null; state.opsToastType = 'info'; state.opsToast = '已撤销待复核调账单。'; rerender(); });
    if (adjApp) adjApp.addEventListener('click', function () {
      const pa = state.pendingUserAdj; if (!pa || !adjApp.isConnected) return;
      const checker = String((document.getElementById('gr-adj-checker') || {}).value || '');
      if (!operators.includes(checker) || checker === pa.maker) { state.opsToastType = 'err'; state.opsToast = `403 SAME_OPERATOR_BLOCKED：复核人 (${checker || '空'}) 不得与发起人 (${pa.maker}) 相同！`; rerender(); return; }
      const u = D.USER_PROFILES.find(function (x) { return x.uid === pa.uid; }), PR = window.PV_PROMOS;
      if (!u) { state.pendingUserAdj = null; rerender(); return; }
      if (pa.kind === 'paid') {
        wallets.adjustAccountBalance(u.uid, {paid: pa.amountRM});
        D.TREASURY.fiatLiabilityRM = r2(D.TREASURY.fiatLiabilityRM + pa.amountRM);
        D.recomputeCover();
      } else if (pa.kind === 'grant') {
        if (!recipients.usable(recipients.find(state,pa.uid)) || recipients.used(pa.ref,state,pa)) {
          state.pendingUserAdj = null;
          return grantError('用户不可用或工单已占用，未补发赠金。');
        }
        if (PR && r2(PR.PROMO_FINANCE.redeemEscrowUsedRM + pa.amountRM) > PR.PROMO_FINANCE.redeemEscrowCapRM) {
          state.opsToastType = 'err'; state.opsToast = '403 ESCROW_INSUFFICIENT：直发托管池余额不足，已阻断！'; rerender(); return;
        }
        if (PR) PR.PROMO_FINANCE.redeemEscrowUsedRM = r2(PR.PROMO_FINANCE.redeemEscrowUsedRM + pa.amountRM);
        const email = wallets.emailForUid(u.uid);
        const useUnlocked = email === wallets.owner() ? state.firstDepositCompleted
          : (window.PV_GROWTH.accountHasDeposited(email) ?? u.firstDepositCompleted);
        wallets.adjustAccountBalance(u.uid, useUnlocked ? {free:pa.amountRM} : {locked:pa.amountRM});
        if (PR) {
          PR.PROMO_FINANCE.rows[3].committedRM = r2(PR.PROMO_FINANCE.rows[3].committedRM + pa.amountRM);
          PR.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = r2(PR.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM + pa.amountRM);
          PR.ADMIN_GIFTS.unshift({ id: 'GFT-' + (902 + PR.ADMIN_GIFTS.length), uid: u.uid, amountRM: pa.amountRM, reason: '用户档案 2/2 人工补发', ref: pa.ref, dualSign: pa.maker + ' + ' + checker, at: PR.getClockDate() + ' 10:15' });
        }
      } else if (pa.kind === 'deduct') {
        const ded = r2(Math.min(pa.amountRM, getUserBuckets(u).free));
        wallets.adjustAccountBalance(u.uid, {free:-ded});
        if (PR && ded > 0) PR.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = Math.max(0, r2(PR.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM - ded));
        state.pendingUserAdj = null; state.opsToastType = ''; state.opsToast = `已完成 2/2 异员扣减：${pa.uid} 实扣 THB ${ded.toFixed(2)}（申请 THB ${pa.amountRM.toFixed(2)} · ${pa.maker} + ${checker}）。`; rerender(); return;
      }
      state.pendingUserAdj = null; state.opsToastType = ''; state.opsToast = `已完成 2/2 异员复核调账：${pa.uid} ${pa.label}（${pa.maker} + ${checker}）。`; rerender();
    });
    mount.querySelectorAll('[data-gr-freeze]').forEach(function (b) {
      b.addEventListener('click', function () {
        const uid = b.getAttribute('data-gr-freeze');
        const nowFrz = L.toggleFreezeUser(uid, state);
        state.opsToastType = nowFrz ? 'err' : '';
        state.opsToast = `账号 ${uid} 已${nowFrz ? '冻结（前台开包与折现已立即拦截）' : '解冻（恢复正常交易权限）'}。`;
        rerender();
      });
    });

    mount.querySelectorAll('[data-c2c-tab]').forEach(function (b) { b.addEventListener('click', function () { state.c2cTab = b.getAttribute('data-c2c-tab'); rerender(); }); });
    const clrInv = document.getElementById('c2c-clear-inv-filter'), rstInv = document.getElementById('c2c-reset-inv-filter');
    if (clrInv) clrInv.addEventListener('click', function () { state.c2cLedgerFilterUid = ''; rerender(); });
    if (rstInv) rstInv.addEventListener('click', function () { state.c2cLedgerFilterUid = 'USR-7F3A91'; rerender(); });
    const togOn = document.getElementById('c2c-toggle-on');
    if (togOn) togOn.addEventListener('click', function () {
      if(!LP_RULES.setInvites(!D.REFERRAL_CONFIG.enabled)){
        state.opsToastType='err';state.opsToast='邀请门槛与额度尚未确认，暂不能启用。';rerender();return;
      }
      state.opsToastType = 'info'; state.opsToast = `C2C 邀请试运行已${D.REFERRAL_CONFIG.enabled ? '开启' : '暂停'}并实时同步消费端。`;
      rerender();
    });
    const savCfg = document.getElementById('c2c-save-cfg');
    if (savCfg) savCfg.addEventListener('click', function () {
      const rc = D.REFERRAL_CONFIG;
      const numOr = function (id, def) { const el = document.getElementById(id), raw = el ? String(el.value).trim() : '', n = Number(raw); return (raw !== '' && Number.isFinite(n)) ? n : def; };
      rc.inviterPct = r2(Math.max(0, Math.min(15, numOr('c2c-inv-pct', rc.inviterPct))));
      rc.inviterCommPct = rc.inviterPct;
      rc.inviteeBonusPct = r2(Math.max(0, Math.min(20, numOr('c2c-bon-pct', rc.inviteeBonusPct))));
      rc.inviteeBonusCapRM = Math.max(10, Math.round(numOr('c2c-bon-cap', rc.inviteeBonusCapRM || 250)));
      rc.minQualifyingTopupRM = Math.max(10, Math.round(numOr('c2c-min-top', rc.minQualifyingTopupRM || 20)));
      // Invite qualification is separate from first-deposit eligibility.
      rc.perFriendCapRM = Math.max(50, Math.round(numOr('c2c-friend-cap', rc.perFriendCapRM || 300)));
      rc.scheduledMonthlyFriendLimit = Math.max(1, Math.min(20, Math.round(numOr('c2c-friend-limit', rc.scheduledMonthlyFriendLimit || 20))));
      rc.scheduledMonthlyCapRM = Math.max(0, Math.min(1500, Math.round(numOr('c2c-cap-rm', rc.scheduledMonthlyCapRM ?? 1500))));
      rc.coolingDays = Math.max(1, Math.min(30, Math.round(numOr('c2c-cool-days', rc.coolingDays || 7))));
      state.opsToastType = ''; state.opsToast = `邀请规则已保存：${rc.scheduledEffectiveMonth} 生效 ${rc.scheduledMonthlyFriendLimit} 位好友 / THB ${rc.scheduledMonthlyCapRM}；当前月 ${rc.monthlyFriendLimit} 位 / THB ${rc.monthlyCapRM} 不追溯。比例、期限和单友封顶仍按绑定快照执行。`;
      rerender();
    });
    const setCool = document.getElementById('c2c-settle-cool');
    if (setCool) setCool.addEventListener('click', function () {
      const G = window.PV_GROWTH;
      const res = G && G.settleCooledCommissions ? G.settleCooledCommissions(state) : { count: 0, totalRM: 0 };
      const amt = Number(res.settledRM != null ? res.settledRM : (res.totalRM || 0));
      state.opsToastType = res.count > 0 ? '' : 'info';
      state.opsToast = res.count > 0 ? `已结算 ${res.count} 笔冷却到期返佣，合计 +THB ${amt.toFixed(2)}（邀请人首充后可领入可用赠金）！` : '当前无已过冷却期的待结算返佣。';
      rerender();
    });
    function executeClawback(lg) {
      const amt = Number(lg.rewardRM || 0), claimedRM = lg.claimedRM ?? (lg.claimed ? amt : 0);
      lg.status = 'CLAWED_BACK';
      const record = D.REF_RECORDS.find(row => row.id === lg.id);
      if (record) record.status = lg.status;
      D.REFERRAL_CONFIG.escrowUsedRM = r2(Math.max(0, D.REFERRAL_CONFIG.escrowUsedRM - amt));
      if (claimedRM > 0 && lg.role !== 'INVITEE' && lg.uid !== 'USR-7F3A91' && (!lg.inviterUid || lg.inviterUid === 'USR-7F3A91')) {
        let rem = claimedRM;
        const d1 = Math.min(rem, D.SITES.th.freeBalance || 0); D.SITES.th.freeBalance = r2((D.SITES.th.freeBalance || 0) - d1); rem = r2(rem - d1);
        const d2 = Math.min(rem, D.SITES.th.freeLockedBalance || 0); D.SITES.th.freeLockedBalance = r2((D.SITES.th.freeLockedBalance || 0) - d2);
        D.syncSingleTotalBalance('th');
        if (window.PV_PROMOS && window.PV_PROMOS.PROMO_FINANCE) window.PV_PROMOS.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM = Math.max(0, r2(window.PV_PROMOS.PROMO_FINANCE.unredeemedFreeLiabilityDeltaRM - (d1 + d2)));
      }
      state.opsToastType = 'err'; state.opsToast = `返佣单 ${lg.id} (THB ${amt.toFixed(2)}) 已执行关联预警追回${claimedRM > 0 ? '并扣回已领余额' : '（未领取，仅取消待领资格，未动钱包余额）'}！`;
      rerender();
    }
    mount.querySelectorAll('[data-c2c-review]').forEach(function (b) {
      b.addEventListener('click', function () {
        const lid = b.getAttribute('data-c2c-review');
        const lg = D.REFERRAL_CONFIG.earningsLedger.find(function (x) { return x.id === lid; });
        if (!lg || lg.status === 'CLAWED_BACK') return;
        const clu = SYBIL_CLUSTERS.find(function (c) { return c.uids.indexOf(lg.uid) >= 0; });
        const inviterUid = lg.inviterUid || 'USR-7F3A91', amt = Number(lg.rewardRM || 0);
        const bd = document.getElementById('luka-dialog-backdrop'), body = document.getElementById('luka-dialog-body');
        if (!bd || !body) { executeClawback(lg); return; }
        body.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0;font-size:1.05rem">复核关联预警 · ${D.esc(clu ? clu.clusterId : lg.id)}</h2><button type="button" class="luka-icon-btn" id="c2c-rev-x">${D.ICONS.close}</button></div>
        <div class="luka-tonal-well" style="display:grid;gap:6px;font-size:0.82rem;margin-bottom:12px">
          <div>预警特征：<strong>${D.esc(clu ? clu.signal : '关联风控待核')}</strong></div>
          <div>返佣单号：<strong class="mono">${D.esc(lg.id)}</strong> · 受邀人 <strong class="mono">${D.esc(lg.uid)}</strong> → 领取人 <strong class="mono">${D.esc(inviterUid)}</strong></div>
          <div>拟追回金额：<strong class="num" style="color:#991B1B">${D.fmtMoney(amt, 'th')}</strong>（仅在核实确属违规关联后执行追回）</div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" class="luka-btn" id="c2c-rev-cancel">暂不追回</button><button type="button" class="luka-btn danger" id="c2c-confirm-claw">确认追回 ${D.fmtMoney(amt, 'th')}</button></div>`;
        bd.classList.remove('hidden');
        document.getElementById('c2c-rev-x').onclick = document.getElementById('c2c-rev-cancel').onclick = function () { bd.classList.add('hidden'); };
        document.getElementById('c2c-confirm-claw').onclick = function () { bd.classList.add('hidden'); executeClawback(lg); };
      });
    });
  }

  function nameReview(profile, curUid, handle) {
    const names = window.PV_ACCOUNT_SESSION;
    return profile ? `<section class="luka-card" id="risk-name" tabindex="-1">
        <h3 class="luka-card-title">昵称 · ${profile.hidden ? '已屏蔽，显示匿名' : D.esc(names.restrictedHandle(curUid, handle))}</h3>
        <p>敏感词、冒充与异常限流策略由运维维护，此处只读。</p>
        ${profile.hidden ? '用户可自行设置合规昵称。' : `<button type="button" class="luka-btn danger-ghost" id="hide-name">屏蔽违规昵称</button>
        <div id="hide-confirm" hidden><p>屏蔽后显示匿名，用户可自行修改。账户不受影响。</p>
        <button type="button" class="luka-btn" id="hide-cancel">取消</button>
        <button type="button" class="luka-btn danger" id="hide-commit">确认屏蔽</button></div>`}
      </section>` : '';
  }
  function bindNameReview(body, profile, commit) {
    if (!profile || profile.hidden) return;
    const hide = body.querySelector('#hide-name');
    if (hide) {
      const confirm = body.querySelector('#hide-confirm'), cancel = body.querySelector('#hide-cancel');
      hide.onclick = () => { hide.hidden = true; confirm.hidden = false; cancel.focus(); };
      cancel.onclick = () => { confirm.hidden = true; hide.hidden = false; hide.focus(); };
      body.querySelector('#hide-commit').onclick = () => {
        commit();
        body.querySelector('#risk-name')?.focus();
      };
    }
  }
  function reviewTarget(state, order, uid) {
    return !order && state?.adminView === 'risk-users' && state.adminScope !== 'ID'
      ? window.PV_ACCOUNT_SESSION.handleStatus(uid) : null;
  }
  return { reviewTarget, nameReview, bindNameReview, renderUsers: renderUsers, renderC2c: renderC2c, bindEvents: bindEvents };
})();

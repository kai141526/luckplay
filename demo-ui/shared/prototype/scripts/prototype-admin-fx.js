// V10.9 页面 ② 手动汇率与通道配置（CardYES 双边 FX 编辑器 · FX_INVERTED 硬阻断 · >5% 2/2 双签 · >1.5% 偏离熔断 · 渠道开关 · D-037）
window.PV_ADMIN_FX = (function () {
  const D = window.PV_DATA;
  function resetDraft(state){
    for(const field of ['Buy','Sell','Trc','Bep','Fiat','MinFiat','MinUsdt']) delete state['fxDraft'+field];
    delete state.fxEditVersion;
    state._fxFeeBad=false;state._fxHasDraft=false;state.fxErr='';
  }
  const outdated=state=>state.fxEditVersion!=null&&state.fxEditVersion!==D.FX_CONFIG.version;
  const r2 = function (v) { const n = Number(v); if (!Number.isFinite(n)) return NaN; const m = Math.round(n * 100) / 100; return Number.isFinite(m) ? m : NaN; };
  const isBadFee = function (s) { const t = String(s == null ? '' : s).trim(), n = r2(t); return !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(t) || !Number.isFinite(n) || n < 0 || n > 1000000; };
  const isBadRate = function (s) { const t = String(s == null ? '' : s).trim(), n = r2(t); return t === '' || !Number.isFinite(n) || n <= 0 || n > 1000000; };
  function nowStr() { return new Date(Date.now()+7*3600000).toISOString().slice(0,16).replace('T',' ')+' ICT'; }
  const amountText=n=>Number.isFinite(n) ? n.toFixed(2) : '';
  const minChanged=(a,b,fx)=>!Number.isFinite(fx.minFiatCashoutRM) || !Number.isFinite(fx.minUsdtCashout) ||
    r2(a)!==fx.minFiatCashoutRM || r2(b)!==fx.minUsdtCashout;
  function feeSummary(v) {
    return `每笔最低 THB ${v.minFiat.toFixed(2)} / ${v.minUsdt.toFixed(2)} USDT · 本地费 THB ${v.fiat.toFixed(2)} · TRC20 / BEP20 ${v.trc.toFixed(2)} / ${v.bep.toFixed(2)} USDT`;
  }

  function helpTip(text) {
    return `<span class="luka-help-tip"><button type="button" class="luka-help-btn" aria-label="参数说明">?</button><span role="tooltip" class="luka-help-popover">${D.esc(text)}</span></span>`;
  }

  function renderFxPage(byScope, state) {
    const FX = D.FX_CONFIG, thaiSite = D.SITES.th;
    const isEditing = !!state.fxEditing;
    if(!state._fxHasDraft)resetDraft(state);
    const conflict=outdated(state);
    const spreadPct = FX.buyRate > 0 ? (((FX.sellRate - FX.buyRate) / FX.buyRate) * 100).toFixed(2) : '0.00';
    const buyVal = state.fxDraftBuy !== undefined ? state.fxDraftBuy : FX.buyRate.toFixed(2);
    const sellVal = state.fxDraftSell !== undefined ? state.fxDraftSell : FX.sellRate.toFixed(2);
    const trcVal = state.fxDraftTrc !== undefined ? state.fxDraftTrc : FX.trc20FeeUsdt.toFixed(2);
    const bepVal = state.fxDraftBep !== undefined ? state.fxDraftBep : FX.bep20FeeUsdt.toFixed(2);
    const fiatVal = state.fxDraftFiat !== undefined ? state.fxDraftFiat : FX.fiatCashoutFeeRM.toFixed(2);
    const minFiat=state.fxDraftMinFiat ?? amountText(FX.minFiatCashoutRM);
    const minUsdt=state.fxDraftMinUsdt ?? amountText(FX.minUsdtCashout);
    const minErr=isBadFee(minFiat) || isBadFee(minUsdt);
    const trcErr = isBadFee(trcVal) ? '0–1,000,000，最多两位小数' : '';
    const bepErr = isBadFee(bepVal) ? '0–1,000,000，最多两位小数' : '';
    const fiatErr = isBadFee(fiatVal) ? '0–1,000,000，最多两位小数' : '';
    const bN = r2(buyVal), sN = r2(sellVal), tN = r2(trcVal), pN = r2(bepVal), fN = r2(fiatVal);
    const rateBad = isBadRate(buyVal) || isBadRate(sellVal);
    const fxInvalid = !!state.fxErr || !!trcErr || !!bepErr || !!fiatErr || minErr || rateBad || sN < bN;
    const hasFxDraft = rateBad || !!trcErr || !!bepErr || !!fiatErr || minErr
      || bN !== r2(FX.buyRate) || sN !== r2(FX.sellRate)
      || tN !== r2(FX.trc20FeeUsdt) || pN !== r2(FX.bep20FeeUsdt) || fN !== r2(FX.fiatCashoutFeeRM) || minChanged(minFiat, minUsdt, FX);
    state._fxHasDraft = hasFxDraft;
    const provDescZh = {
      thtransfer: '泰铢转账 · 仅供演示',
      usdt: '按启用网络计价 · 报价 15 分钟内有效'
    };
    const usdtCfg = window.PV_CASHIER_DETAIL?.usdtDepositConfig ? window.PV_CASHIER_DETAIL.usdtDepositConfig('th') : null;
    const usdtNetworkRows = function (p) {
      if (p.id !== 'usdt') return '';
      const cfg = usdtCfg || {configured:{TRC20:true,BEP20:true},effective:{TRC20:false,BEP20:false},circuitOpen:true};
      return `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #E5E5E5"><div style="font-size:var(--ui-caption, 12px);color:#525252;margin-bottom:6px">充值网络（仅影响充值，不影响绑定、折现或打款）${!cfg.circuitOpen ? ' · 熔断中' : ''}</div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px">${['TRC20','BEP20'].map(function (network) {
        const configuredOn = cfg.configured[network] !== false, effectiveOn = cfg.effective[network];
        return `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;border:1px solid #E5E5E5;border-radius:7px"><span class="mono" style="font-size:0.76rem">${network}<small style="display:block;font:inherit;font-size:12px;color:#525d6d">${effectiveOn ? '有效' : (!configuredOn ? '已关闭' : '熔断')}</small></span><button type="button" role="switch" aria-checked="${configuredOn}" class="luka-switch ${configuredOn ? 'on' : ''}" data-fx-usdt-network="${network}" style="${configuredOn ? 'background:#16A34A' : ''}"><span class="luka-switch-thumb"></span></button></div>`;
      }).join('')}</div></div>`;
    };

    return `<div class="luka-page-head">
      <div>
        <h1>手动汇率与通道配置</h1>
        <p>所有 USDT 充提按冻结汇率版本结算；外盘偏离超过 1.5% 时自动暂停 USDT 通道。</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${FX.usdtPausedByDev
          ? `<button type="button" class="luka-btn primary" id="fx-recover-dev">恢复外盘正常（解除 USDT 熔断）</button>`
          : `<span style="font-size:0.75rem;color:#6B7280">测试工具：</span><button type="button" class="luka-btn sm" id="fx-sim-dev">模拟偏离超过 1.5%</button>`}
      </div>
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}

    <div class="luka-card">
      <div style="display:grid;gap:6px;margin-bottom:10px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <h2 class="luka-card-title" style="margin:0">1. 双边汇率与通道费</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <span class="l-badge ${FX.usdtPausedByDev ? 'red' : 'green'}">演示 ${D.esc(FX.version)} · ${FX.usdtPausedByDev ? '偏离 ' + FX.extDeviationPct.toFixed(4) + '% · USDT 已熔断' : '偏离 ' + FX.extDeviationPct.toFixed(4) + '% · 正常'}</span>
            <span class="l-badge gray">24 小时累计调幅 ${LP_TH_PAY.rolling().toFixed(2)}% / 5.00%</span>
            ${isEditing
              ? '<span class="l-badge amber">编辑中（保存前二次确认）</span>'
              : '<span class="l-badge gray">只读保护态</span><button type="button" class="luka-btn primary sm" id="fx-enter-edit">编辑汇率</button>'}
          </div>
        </div>
        ${state.fxReceipt?`<div id="fx-receipt" role="status">上次提交回执 · ${D.esc(state.fxReceipt)}</div>`:''}
        ${conflict?'<div role="alert" class="luka-tonal-well">生效版本已变更，旧草稿未发布。<button type="button" class="luka-btn" id="fx-reload">放弃草稿，读取最新版本</button></div>':''}
        <div id="fx-current" style="font-size:0.79rem;color:#404040">生效版本 <strong class="mono">${D.esc(FX.version)}</strong> ｜ 买入 <strong class="num">${FX.buyRate.toFixed(2)}</strong> ｜ 卖出 <strong class="num">${FX.sellRate.toFixed(2)}</strong> ｜ 参考价 <strong class="num">${FX.extRefRate.toFixed(2)}</strong> ｜ 点差 <strong class="num">${spreadPct}%</strong></div>
      </div>

      <div class="luka-form-grid luka-form-grid-5" style="margin-bottom:6px;align-items:start">
        <label><span>买入价（充 USDT 换 THB）${helpTip('直接填正常汇率数字（如 35.00），后端自动换算底层 1,000,000 倍整数。')}</span>
          <input type="number" step="0.01" class="luka-input num" id="fx-buy-in" value="${D.esc(buyVal)}" ${isEditing ? '' : 'disabled'}>
        </label>
        <label><span>卖出价（折现换 USDT）${helpTip('本币折现换算 USDT 汇率，硬约束卖出价不得低于买入价。')}</span>
          <input type="number" step="0.01" class="luka-input num ${state.fxErr ? 'is-err' : ''}" id="fx-sell-in" value="${D.esc(sellVal)}" ${isEditing ? '' : 'disabled'}>
          <div class="luka-field-err" role="alert" style="min-height:18px">${state.fxErr ? D.esc(state.fxErr) : ''}</div>
        </label>
        <label><span>TRC20 链上费 (USDT)${helpTip('每笔 USDT TRC20 出金固定链上代付费，直接填正常 USDT 金额。')}</span>
          <input type="number" step="0.01" min="0" class="luka-input num ${trcErr ? 'is-err' : ''}" id="fx-trc-in" value="${D.esc(trcVal)}" ${isEditing ? '' : 'disabled'}>
          <div class="luka-field-err" role="alert" style="min-height:18px">${trcErr ? D.esc(trcErr) : ''}</div>
        </label>
        <label><span>BEP20 链上费 (USDT)${helpTip('每笔 USDT BEP20 出金固定链上代付费，直接填正常 USDT 金额。')}</span>
          <input type="number" step="0.01" min="0" class="luka-input num ${bepErr ? 'is-err' : ''}" id="fx-bep-in" value="${D.esc(bepVal)}" ${isEditing ? '' : 'disabled'}>
          <div class="luka-field-err" role="alert" style="min-height:18px">${bepErr ? D.esc(bepErr) : ''}</div>
        </label>
        <label><span>法币折现定额费 (THB)${helpTip('每笔泰铢银行/PromptPay 折现扣除的定额手续费，直接填正常泰铢金额。')}</span>
          <input type="number" step="0.01" min="0" class="luka-input num ${fiatErr ? 'is-err' : ''}" id="fx-fiat-in" value="${D.esc(fiatVal)}" ${isEditing ? '' : 'disabled'}>
          <div class="luka-field-err" role="alert" style="min-height:18px">${fiatErr ? D.esc(fiatErr) : ''}</div>
        </label>
      </div>
      <div class="luka-form-grid" style="margin-bottom:8px;align-items:start">
        ${[['fiat','银行卡或电子钱包 · 每笔最低毛额（THB）',minFiat],['usdt','USDT · 每笔最低毛额（USDT）',minUsdt]].map(([key,label,value])=>`
          <label><span>${label}${helpTip('按扣费前折现毛额判断，直接填正常金额。')}</span><input type="text" inputmode="decimal" class="luka-input num ${isBadFee(value)?'is-err':''}" id="fx-min-${key}-in" value="${D.esc(value)}" ${isEditing ? '' : 'disabled'}>
          <span class="luka-field-err" role="alert">${isBadFee(value)?'0–1,000,000，最多两位小数':''}</span></label>`).join('')}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <span style="font-size:0.78rem;color:#525252">最低毛额按扣费前金额判断，设为 0 仍须实收大于零。卖出价不得低于买入价。单次或 24 小时累计调幅超过 5% 需要双签。</span>
        ${isEditing ? `<div style="display:flex;gap:8px">
          <button type="button" class="luka-btn" id="fx-cancel-edit">取消编辑</button>
          <button type="button" class="luka-btn primary" id="fx-save-btn" ${(conflict || fxInvalid || !hasFxDraft) ? 'disabled' : ''}>保存并发布新汇率版本</button>
        </div>` : ''}
      </div>

      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>版本号</th><th style="text-align:right">买入价</th><th style="text-align:right">卖出价</th><th>签发人</th><th>生效时间</th><th>审计备注</th></tr></thead>
        <tbody>${FX.history.map(function (h) {
          return `<tr><td class="mono"><strong>${D.esc(h.ver)}</strong></td><td class="num" style="text-align:right">${Number(h.buy).toFixed(2)}</td><td class="num" style="text-align:right">${Number(h.sell).toFixed(2)}</td><td>${D.esc(h.by)}</td><td class="mono">${D.esc(h.at)}</td><td>${D.esc(h.note)}</td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>

    <div class="luka-card">
      <h2 class="luka-card-title">2. 泰国演示充值通道开关与快捷充值面额</h2>
      <div class="luka-form-grid luka-form-grid-2" style="align-items:start">
        <div class="luka-tonal-well" style="display:grid;gap:8px">
          ${thaiSite.providers.filter(function (p) { return p.id !== 'giftcard'; }).map(function (p) {
            const on = p.enabled !== false;
            return `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
              <div style="min-width:0;flex:1"><strong>${D.esc(p.name)}</strong> <span class="l-badge ${p.rail === 'USDT' ? 'blue' : 'green'}">${p.rail === 'USDT' ? 'USDT 充值' : '法币充值'}</span>${p.busiCode ? ` <span class="l-badge gray mono">${D.esc(p.busiCode)}</span>` : ''}<div style="font-size:var(--ui-caption, 12px);color:#525252">${D.esc(provDescZh[p.id] || p.desc)}</div>${usdtNetworkRows(p)}</div>
              <label class="luka-switch-wrap"><span>${on ? '已开启' : '已关闭'}</span><button type="button" role="switch" aria-checked="${on}" class="luka-switch ${on ? 'on' : ''}" data-fx-paytoggle="${D.esc(p.id)}" style="${on ? 'background:#16A34A' : ''}"><span class="luka-switch-thumb"></span></button></label>
            </div>`;
          }).join('')}
          <div style="font-size:var(--ui-caption, 12px);color:#525252;padding-top:6px;border-top:1px solid #E5E5E5">24pay 泰铢通道未开通。这里的开关仅影响本页演示，不会收款。</div>
        </div>
        <div class="luka-tonal-well">
          <div style="font-weight:700;font-size:0.83rem;margin-bottom:6px">前台收银台 3–5 档整数快捷充值面额 (THB，逗号分隔)</div>
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <input type="text" class="luka-input mono" id="fx-tiers-in" value="${thaiSite.tiers.join(', ')}" style="flex:1">
            <button type="button" class="luka-btn primary" id="fx-tiers-save">保存面额</button>
          </div>
          <div style="font-size:0.75rem;color:#525252">保存后，前台收银台立即生效。</div>
        </div>
      </div>
    </div>

    <div class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px">
        <h2 class="luka-card-title" style="margin:0">3. 兑换码与赠金直发</h2>
        <button type="button" class="luka-btn sm primary" id="fx-goto-redeem">前往「兑换码与直发」管理 →</button>
      </div>
      <p style="margin:0;font-size:0.8rem;color:#525252">社群口令兑换码与双人硬件复核客诉直发统一在「轮播图、活动与常见问题 → 兑换码与直发」管理，发放金额计入赠金并须完成 1 倍流水，不计入首充解锁。</p>
    </div>`;
  }

  function holdPendingUsdtOnDev(reason) {
    let heldCnt = 0;
    D.SELLBACK_ROWS.forEach(function (r) {
      if(r.country!=='TH')return;
      const hasUsdt = (r.payoutLegs || []).some(function (l) { return l.rail === 'USDT'; });
      if (hasUsdt && (r.status === 'PENDING_APPROVAL' || r.status === 'PENDING_2ND_SIGN')) {
        r.preHoldRouting = r.preHoldRouting || (r.routing === '2/2' || r.needDualSign ? '2/2' : '1/1');
        r.status = 'ON_HOLD'; r.badge = 'red'; r.holdReason = 'FX_DEV_CIRCUIT_BREAKER';
        r.reason = reason;
        (r.payoutLegs || []).forEach(function (l) { if (l.status === 'PENDING') l.status = 'HELD'; });
        heldCnt += 1;
      }
    });
    return heldCnt;
  }

  function applyFxChange(vals, deltaPct, signerLabel, state, rerender) {
    const FX = D.FX_CONFIG;
    if(outdated(state)||!state._fxHasDraft||!state.fxEditVersion){rerender();return;}
    const updatedAt = nowStr();
    const stamp = updatedAt.slice(0, 10).replaceAll('-', '');
    const prefix = 'TH-FX-' + stamp + '-';
    const sequence = 1 + Math.max(0,...FX.history.filter(row=>row.ver.startsWith(prefix)).map(row=>Number(row.ver.slice(prefix.length))||0));
    FX.version = prefix + String(sequence).padStart(2, '0');
    FX.buyRate = r2(vals.buy); FX.sellRate = r2(vals.sell);
    FX.trc20FeeUsdt = r2(vals.trc); FX.bep20FeeUsdt = r2(vals.bep);
    FX.fiatCashoutFeeRM = r2(vals.fiat);
    FX.minFiatCashoutRM = vals.minFiat; FX.minUsdtCashout = vals.minUsdt;
    D.SITES.th.fee = FX.fiatCashoutFeeRM;
    FX._last24hRaw = LP_TH_PAY.rolling() + deltaPct;
    FX.last24hDeltaPct = r2(FX._last24hRaw);
    FX.extDeviationPct = LP_TH_PAY.deviation().pct;
    let devAlert = '';
    if (LP_TH_PAY.deviation().halt) {
      FX.usdtPausedByDev = true;
      const heldCnt = holdPendingUsdtOnDev('外盘偏离 >1.5% 熔断 · USDT 折现自动挂起');
      devAlert = ` 外盘偏离达 ${FX.extDeviationPct.toFixed(4)}% (>1.50%)，已自动暂停 USDT 充提并挂起 ${heldCnt} 笔待审 USDT 折现单。`;
    }
    FX.updatedAt = updatedAt;
    FX.history.unshift({ atMs:Date.now(),delta:deltaPct,ver: FX.version, buy: FX.buyRate, sell: FX.sellRate, by: signerLabel, at: FX.updatedAt.slice(0, 16), config:{...vals}, note:feeSummary(vals) });
    state.fxReceipt=FX.version;resetDraft(state);
    state.opsToastType = devAlert ? 'err' : '';
    state.opsToast = `汇率版本 ${FX.version} 已生效（买 ${FX.buyRate.toFixed(2)} / 卖 ${FX.sellRate.toFixed(2)} · ${signerLabel}），新报价已更新。${devAlert}`;
    rerender();
  }

  function openFxCosignModal(vals, curDelta, cum24h, state, rerender) {
    const bd = document.getElementById('luka-dialog-backdrop'), body = document.getElementById('luka-dialog-body');
    let errTxt = '';
    function draw() {
      body.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <div><h2 style="margin:0;font-size:1.1rem">汇率大幅调整 (&gt;5%) · 2/2 YubiKey 异员双签</h2><div style="font-size:0.8rem;color:#525252">本次调幅 <strong>${curDelta.toFixed(2)}%</strong>（24h 累计 <strong>${cum24h.toFixed(2)}%</strong>），超出 5% 单人授权红线</div></div>
        <button type="button" class="luka-icon-btn" id="fx-cs-x">${D.ICONS.close}</button>
      </div>
      <div class="luka-kpi-3">
        <div><div style="font-size:0.75rem;color:#525252">拟发布买入价</div><div class="num" style="font-size:1.1rem;font-weight:700">${vals.buy.toFixed(2)}</div></div>
        <div><div style="font-size:0.75rem;color:#525252">拟发布卖出价</div><div class="num" style="font-size:1.1rem;font-weight:700">${vals.sell.toFixed(2)}</div></div>
        <div><div style="font-size:0.75rem;color:#525252">本次调幅 / 24h 累计</div><div class="num" style="font-size:1.1rem;font-weight:700;color:#991B1B">${curDelta.toFixed(2)}% / ${cum24h.toFixed(2)}%</div></div>
      </div>
      <p>${D.esc(feeSummary(vals))}</p>
      <div class="luka-cosign-box">
        <div style="font-weight:700;color:#60A5FA;margin-bottom:6px">WebAuthn / YubiKey 2-of-2 异员硬件会签</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
          <span class="l-badge green">第一签通过 (管理员-A · YK#7C91)</span>
          <span class="l-badge orange">等待异员第二签 (管理员-B · YK#E419)</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-cobalt" id="fx-cs-ok">${D.ICONS.key}<span>管理员-B YubiKey 确认双签并生效</span></button>
          <button type="button" class="btn-ghost" id="fx-cs-dup">模拟同人重复签名拦截 (403)</button>
        </div>
        ${errTxt ? `<div style="margin-top:10px;padding:8px 10px;border-radius:7px;background:rgba(220,38,38,0.25);color:#FECACA;font-size:0.8rem">${D.esc(errTxt)}</div>` : ''}
      </div>`;
      bd.classList.remove('hidden');
      document.getElementById('fx-cs-x').onclick = function () { bd.classList.add('hidden'); };
      document.getElementById('fx-cs-ok').onclick = function () { bd.classList.add('hidden'); applyFxChange(vals, curDelta, '管理员-A + 管理员-B (2/2)', state, rerender); };
      document.getElementById('fx-cs-dup').onclick = function () { errTxt = '403 COSIGN_DISTINCT_SIGNERS_REQUIRED：严禁同一管理员证书完成 2/2 双签！'; draw(); };
    }
    draw();
  }

  function bindEvents(mount, state, rerender, refreshApp) {
    const buyEl = document.getElementById('fx-buy-in'), sellEl = document.getElementById('fx-sell-in');
    const trcEl = document.getElementById('fx-trc-in'), bepEl = document.getElementById('fx-bep-in'), fiatEl = document.getElementById('fx-fiat-in');
    const minFiatEl=document.getElementById('fx-min-fiat-in'), minUsdtEl=document.getElementById('fx-min-usdt-in');
    const renderedVersion=D.FX_CONFIG.version,channelVersion=LP_TH_PAY.terms.revision;
    const currentChannel=()=>{
      if(channelVersion===LP_TH_PAY.terms.revision)return true;
      state.opsToastType='err';state.opsToast='通道已变更，请核对后重试。';rerender();return false;
    };
    const enterEditBtn = document.getElementById('fx-enter-edit');
    if (enterEditBtn) enterEditBtn.onclick = function () { state.fxEditing = true; state.opsToast = ''; rerender(); };
    const cancelEditBtn = document.getElementById('fx-cancel-edit');
    if (cancelEditBtn) cancelEditBtn.onclick = function () { state.fxEditing = false; resetDraft(state); rerender(); };
    const reload=document.getElementById('fx-reload');
    if(reload)reload.onclick=()=>{resetDraft(state);rerender();};
    const syncAllDrafts = function () {
      state.fxEditVersion??=renderedVersion;
      if (buyEl) state.fxDraftBuy = buyEl.value;
      if (sellEl) state.fxDraftSell = sellEl.value;
      if (trcEl) state.fxDraftTrc = trcEl.value;
      if (bepEl) state.fxDraftBep = bepEl.value;
      if (fiatEl) state.fxDraftFiat = fiatEl.value;
      state.fxDraftMinFiat=minFiatEl?.value; state.fxDraftMinUsdt=minUsdtEl?.value;
    };
    const clearDraftErr = function (ev) {
      const actId = ev && ev.target ? ev.target.id : '';
      const pos = ev && ev.target ? ev.target.selectionStart : null;
      const prevFeeBad = !!(state._fxFeeBad);
      syncAllDrafts();
      const FX = D.FX_CONFIG;
      const bN = r2(state.fxDraftBuy), sN = r2(state.fxDraftSell), tN = r2(state.fxDraftTrc), pN = r2(state.fxDraftBep), fN = r2(state.fxDraftFiat);
      const rateBad = isBadRate(state.fxDraftBuy) || isBadRate(state.fxDraftSell);
      const nextErr = rateBad ? '请输入 0.01–1,000,000 的有效汇率' : (sN < bN ? `卖出价须大于或等于买入价 ${bN.toFixed(2)}` : '');
      const feeBad = isBadFee(state.fxDraftTrc) || isBadFee(state.fxDraftBep) || isBadFee(state.fxDraftFiat) || isBadFee(state.fxDraftMinFiat) || isBadFee(state.fxDraftMinUsdt);
      const changed = !rateBad && !feeBad && (bN !== r2(FX.buyRate) || sN !== r2(FX.sellRate) || tN !== r2(FX.trc20FeeUsdt) || pN !== r2(FX.bep20FeeUsdt) || fN !== r2(FX.fiatCashoutFeeRM) || minChanged(state.fxDraftMinFiat, state.fxDraftMinUsdt, FX));
      const prevDraft = !!state._fxHasDraft;
      state._fxFeeBad = feeBad; state._fxHasDraft = changed || feeBad || rateBad;
      if (nextErr !== (state.fxErr || '') || feeBad !== prevFeeBad || state._fxHasDraft !== prevDraft || actId === 'fx-trc-in' || actId === 'fx-bep-in' || actId === 'fx-fiat-in' || actId.startsWith('fx-min-')) {
        state.fxErr = nextErr;
        if (!nextErr) state.opsToast = '';
        rerender();
        const el = actId ? document.getElementById(actId) : null;
        if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch (_) {} }
      } else {
        const sb = document.getElementById('fx-save-btn');
        if (sb) sb.disabled = !!(outdated(state)||nextErr || feeBad || rateBad || !changed);
      }
    };
    [buyEl, sellEl, trcEl, bepEl, fiatEl, minFiatEl, minUsdtEl].forEach(function (el) { if (el) el.addEventListener('input', clearDraftErr); });
    const goRedeem = document.getElementById('fx-goto-redeem');
    if (goRedeem) goRedeem.addEventListener('click', function () { state.adminView = 'growth-cms'; state.cmsTab = 'redeem'; state.opsToast = ''; rerender(); });
    const saveBtn = document.getElementById('fx-save-btn');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      if(outdated(state)||!state._fxHasDraft||renderedVersion!==D.FX_CONFIG.version){rerender();return;}
      const FX = D.FX_CONFIG;
      syncAllDrafts();
      if (isBadFee(state.fxDraftTrc) || isBadFee(state.fxDraftBep) || isBadFee(state.fxDraftFiat) || isBadFee(state.fxDraftMinFiat) || isBadFee(state.fxDraftMinUsdt)) {
        state._fxFeeBad = true; rerender(); return;
      }
      const vals = {
        buy: r2(state.fxDraftBuy), sell: r2(state.fxDraftSell),
        trc: r2(state.fxDraftTrc), bep: r2(state.fxDraftBep), fiat: r2(state.fxDraftFiat),
        minFiat:r2(state.fxDraftMinFiat), minUsdt:r2(state.fxDraftMinUsdt)
      };
      if (isBadRate(state.fxDraftBuy) || isBadRate(state.fxDraftSell) || vals.sell < vals.buy) {
        state.fxErr = (isBadRate(state.fxDraftBuy) || isBadRate(state.fxDraftSell)) ? '请输入 0.01–1,000,000 的有效汇率' : `卖出价须大于或等于买入价 ${vals.buy.toFixed(2)}`;
        state.opsToastType = ''; state.opsToast = '';
        rerender(); return;
      }
      if (vals.buy === r2(FX.buyRate) && vals.sell === r2(FX.sellRate) && vals.trc === r2(FX.trc20FeeUsdt) && vals.bep === r2(FX.bep20FeeUsdt) && vals.fiat === r2(FX.fiatCashoutFeeRM) && !minChanged(vals.minFiat,vals.minUsdt,FX)) {
        return;
      }
      state.fxErr = '';
      const dBuy = Math.abs(vals.buy - FX.buyRate) / Math.max(0.01, FX.buyRate) * 100;
      const dSell = Math.abs(vals.sell - FX.sellRate) / Math.max(0.01, FX.sellRate) * 100;
      const curDeltaRaw = Math.max(dBuy, dSell), cum24hRaw = LP_TH_PAY.rolling() + curDeltaRaw;
      if (curDeltaRaw > 5 || cum24hRaw > 5) {
        openFxCosignModal(vals, curDeltaRaw, cum24hRaw, state, rerender);
        return;
      }
      if (!window.confirm(`二次确认：发布新汇率版本（买入 ${vals.buy.toFixed(2)} / 卖出 ${vals.sell.toFixed(2)}）？`)) return;
      state.fxEditing = false;
      applyFxChange(vals, curDeltaRaw, '管理员-A', state, rerender);
    });

    const simDev = document.getElementById('fx-sim-dev');
    if (simDev) simDev.addEventListener('click', function () {
      const FX = D.FX_CONFIG;
      FX.extRefRate = r2((FX.buyRate + FX.sellRate)*.512); FX.extDeviationPct = LP_TH_PAY.deviation().pct; FX.usdtPausedByDev = true;
      const heldCnt = holdPendingUsdtOnDev('外盘偏离 >1.5% 熔断 · USDT 折现自动挂起');
      state.opsToastType = 'err';
      state.opsToast = `外盘偏离熔断触发 (${FX.extDeviationPct.toFixed(4)}% > 1.50%)：已自动暂停前台 USDT 充提，并将 ${heldCnt} 笔待审 USDT 折现单移入 ON_HOLD！`;
      rerender();
    });

    const recDev = document.getElementById('fx-recover-dev');
    if (recDev) recDev.addEventListener('click', function () {
      const FX = D.FX_CONFIG;
      FX.extRefRate = (FX.buyRate + FX.sellRate) / 2; FX.extDeviationPct = LP_TH_PAY.deviation().pct; FX.usdtPausedByDev = false;
      state.opsToastType = '';
      state.opsToast = '外盘参考价恢复正常 (偏离 0.00% <= 1.50%)，已解除 USDT 通道熔断；已挂起订单请赴风控队列逐单复核释放。';
      rerender();
    });

    mount.querySelectorAll('[data-fx-paytoggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        const pid = b.getAttribute('data-fx-paytoggle');
        const p = D.SITES.th.providers.find(function (x) { return x.id === pid; });
        if (!p) return;
        if(!currentChannel())return;
        p.enabled = !p.enabled;LP_TH_PAY.terms.revision++;
        const scope = p.rail === 'FIAT' ? '前台充值' : '前台充值';
        state.opsToastType = 'info'; state.opsToast = `${p.rail === 'USDT' ? 'USDT 充值总开关' : '支付通道'}「${p.name}」已${p.enabled ? '开启并同步' : '关闭并从'}${scope}${p.enabled ? '' : '隐藏'}。`;
        rerender();
      });
    });
    mount.querySelectorAll('[data-fx-usdt-network]').forEach(function (b) {
      b.addEventListener('click', function () {
        const network = b.getAttribute('data-fx-usdt-network'), p = D.SITES.th.providers.find(function (x) { return x.id === 'usdt'; });
        if (!p || !['TRC20','BEP20'].includes(network)||!currentChannel()) return;
        LP_TH_PAY.terms.revision++;
        p.depositNetworks = p.depositNetworks || {TRC20:true,BEP20:true};
        p.depositNetworks[network] = p.depositNetworks[network] === false;
        state.opsToastType = 'info'; state.opsToast = `USDT 充值网络 ${network} 已${p.depositNetworks[network] ? '开启' : '关闭'}；仅影响充值，折现、绑定与打款保持不变。`;
        rerender();
      });
    });

    const saveTiers = document.getElementById('fx-tiers-save');
    if (saveTiers) saveTiers.addEventListener('click', function () {
      if(!currentChannel())return;
      const nums=document.getElementById('fx-tiers-in').value.split(',').map(x=>/^\d+$/.test(x.trim())?Number(x):0);
      const {minimum,single}=LP_TH_PAY.terms.THB;
      if(nums.length<3||nums.length>5||new Set(nums).size!==nums.length||nums.some(n=>n*100<minimum||n*100>single)){
        state.opsToastType='err';state.opsToast=`请输入 3–5 个不同的整数面额，范围 ${minimum/100}–${single/100} THB。`;rerender();return;
      }
      D.SITES.th.tiers=nums;LP_TH_PAY.terms.revision++;
      state.opsToastType = ''; state.opsToast = `前台收银台快捷面额已更新为 THB [${D.SITES.th.tiers.join(', ')}]！`;
      rerender();
    });

    const testRed = document.getElementById('fx-test-redeem');
    if (testRed && refreshApp) testRed.addEventListener('click', function () {
      state.surface = 'player'; state.view = 'home';
      const activeProvs = D.SITES.th.providers.filter(function (p) { return p.enabled !== false; });
      state.depositProvIdx = Math.max(0, activeProvs.length - 1);
      refreshApp();
      if (window.PV_MODALS) window.PV_MODALS.openDepositModal(state, refreshApp);
    });
  }

  return { renderFxPage: renderFxPage, bindEvents: bindEvents };
})();

// V10.8 页面 ① 资金与损益总览（2 子标签：损益总览 + 核心漏斗 AARRR · 严格拆离 Handle/净营收/保价准备金/独立运费支出与破损核销）
window.PV_ADMIN_METRICS = (function () {
  const D = window.PV_DATA;
  const r2 = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };

  const AARRR_ROWS = [
    { date: '2026-12-09', reg: 428, firstDep: '126 (29.4%)', dau: 1340, opens: '4,210 抽', bbPct: '62%', cashPct: '22%', shipPct: '16%', cac: 'THB 13.90', ltv: '观察中', mature: false },
    { date: '2026-12-08', reg: 538, firstDep: '154 (28.6%)', dau: 1510, opens: '5,820 抽', bbPct: '64%', cashPct: '20%', shipPct: '16%', cac: 'THB 13.80', ltv: '观察中', mature: false },
    { date: '2026-12-07', reg: 489, firstDep: '136 (27.8%)', dau: 1422, opens: '5,310 抽', bbPct: '65%', cashPct: '19%', shipPct: '16%', cac: 'THB 14.50', ltv: '观察中', mature: false },
    { date: '2026-12-06', reg: 446, firstDep: '121 (27.1%)', dau: 1305, opens: '4,890 抽', bbPct: '66%', cashPct: '18%', shipPct: '16%', cac: 'THB 15.10', ltv: '观察中', mature: false }
  ];

  function computeTheoRtp() {
    let wSum = 0, pSum = 0;
    D.PACKS.forEach(function (p) {
      if (!PV_PACKS.onSale(p)) return;
      D.getPoolForPack(p.id);
      const rtp = p._compiledMeta && p._compiledMeta.rtpPct ? p._compiledMeta.rtpPct : 82;
      const w = Math.max(1, p.pulls || 100);
      wSum += rtp * w; pSum += w;
    });
    const avgRtp = pSum > 0 ? r2(wSum / pSum) : 82.0;
    return { rtpPct: avgRtp, c04MarginPct: r2(100 - avgRtp - 2.1) };
  }

  function renderPnlTab(state) {
    const rv = D.REVENUE_STATS, T = D.TREASURY, FX = D.FX_CONFIG, W = D.recomputeCover();
    const scope = state.adminScope || 'ALL', scKey = 'th', f = 1;
    const paidHandle = r2(rv.paidSpendRM * f), freeHandle = r2(rv.freeSpendRM * f), totalHandle = r2(paidHandle + freeHandle);
    const depFiat = r2(rv.depositsFiatRM * f), depUsdt = r2(rv.depositsUsdtRM * f), depTot = r2(depFiat + depUsdt);
    const outFiat = r2(rv.cashoutsFiatRM * f), outUsdt = r2(rv.cashoutsUsdtRM * f), outTot = r2(outFiat + outUsdt);
    const bbPaid = r2(rv.buybackPaidRM * f), bbFree = r2(rv.buybackFreeRM * f);
    const shipBoxFee = r2(rv.shipRM * f), insReserve = r2(rv.insuranceReserveRM * f), fxSpread = r2(rv.fxSpreadRM * f);
    const freightExp = r2(rv.freightExpenseRM * f), shippedCogs = r2(rv.shippedCogsRM * f), damageWo = r2(rv.damageWriteoffRM * f);
    const procPaid = r2((rv.procurementPaidRM || 0) * f);
    const opsCashDelta = r2(shipBoxFee + insReserve - freightExp - procPaid);
    const netCash = r2(depTot - outTot + opsCashDelta);
    const netRev = r2(paidHandle - bbPaid - outTot + shipBoxFee + fxSpread);
    const totalOutflowCost = r2(shippedCogs + freightExp + damageWo);
    const netOpProfit = r2(netRev - totalOutflowCost);
    const theo = computeTheoRtp();
    const sym = D.SITES[scKey].symbol;
    const paidOpens = Math.round((rv.paidOpens != null ? rv.paidOpens : 3680) * f);
    const freeOpens = Math.round((rv.freeOpens != null ? rv.freeOpens : 530) * f);
    const totOpens = paidOpens + freeOpens;

    const totalReserveRM = r2((T.fiatReserveRM || 0) + (T.usdtReserveRM || 0));
    const totalReserveUSD = FX.sellRate > 0 ? r2(totalReserveRM / FX.sellRate) : 0;
    const fiatReserveUSD = FX.sellRate > 0 ? r2((T.fiatReserveRM || 0) / FX.sellRate) : 0;
    const usdtReserveUSD = FX.sellRate > 0 ? r2((T.usdtReserveRM || 0) / FX.sellRate) : 0;

    return `<div class="luka-reserve-hero">
      <div class="luka-reserve-tile is-primary">
        <div style="font-size:0.75rem;color:#CBD5E1">平台实时总未质押储备（USD 等值）</div>
        <div class="luka-reserve-amount">$${totalReserveUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div style="font-size:12px;color:#94A3B8">约合 ${D.fmt(totalReserveRM, scKey)} · 全站 Cover ${W.globalCoverPct.toFixed(1)}%</div>
      </div>
      <div class="luka-reserve-tile is-fiat">
        <div style="font-size:0.75rem;color:#475569">法币轨道储备（FIAT · 泰铢银行/PromptPay）</div>
        <div class="luka-reserve-amount" style="color:#166534">$${fiatReserveUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div style="font-size:12px;color:#525252">约合 ${D.fmt(T.fiatReserveRM, scKey)} · 法币轨 Cover ${W.fiatCoverPct.toFixed(1)}%</div>
      </div>
      <div class="luka-reserve-tile is-usdt">
        <div style="font-size:0.75rem;color:#475569">USDT 轨道储备（CRYPTO_USDT · TRC20/BEP20）</div>
        <div class="luka-reserve-amount" style="color:#1D4ED8">${usdtReserveUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT</div>
        <div style="font-size:12px;color:#525252">约合 ${D.fmt(T.usdtReserveRM, scKey)} · USDT 轨 Cover ${W.usdtCoverPct.toFixed(1)}%</div>
      </div>
    </div>
    <div class="luka-kpi-3 luka-kpi-4">
      <div>
        <div style="font-size:0.76rem;color:#525252">净营收（已扣卖回返还本金与折现）</div>
        <div class="num" style="font-size:1.22rem;font-weight:700;color:#166534">${D.fmt(netRev, scKey)}</div>
        <div style="font-size:var(--ui-caption, 12px);color:#525252">经营净利 ${D.fmt(netOpProfit, scKey)} · 不含保价准备金</div>
      </div>
      <div>
        <div style="font-size:0.76rem;color:#525252">现金净流入</div>
        <div class="num" style="font-size:1.22rem;font-weight:700;color:#1E40AF">${D.fmt(netCash, scKey)}</div>
        <div style="font-size:var(--ui-caption, 12px);color:#525252">充提净额 <span class="luka-num-nowrap">${D.fmt(r2(depTot - outTot), scKey)}</span></div>
        <div style="font-size:var(--ui-caption, 12px);color:#525252" title="履约净流入＝盒费＋保价准备金－快递实付－采购实付">履约净流入 <span class="luka-num-nowrap">${opsCashDelta >= 0 ? '+' : ''}${D.fmt(opsCashDelta, scKey)}</span> <span style="color:#6B7280;cursor:help" aria-label="计算说明：盒费加保价准备金减快递实付减采购实付">ⓘ</span></div>
      </div>
      <div>
        <div style="font-size:0.76rem;color:#525252">运费支出（快递实付 · 独立科目）</div>
        <div class="num" style="font-size:1.22rem;font-weight:700;color:#9A3412">${D.fmt(freightExp, scKey)}</div>
        <div style="font-size:var(--ui-caption, 12px);color:#525252">玩家实付盒费 ${D.fmt(shipBoxFee, scKey)} · 运费净结余 ${r2(shipBoxFee - freightExp) < 0 ? '-' : ''}${D.fmt(Math.abs(r2(shipBoxFee - freightExp)), scKey)}</div>
      </div>
      <div style="display:grid;grid-template-columns:0.78fr 1.22fr;gap:8px;align-items:start">
        <div>
          <div style="font-size:var(--ui-caption, 12px);color:#525252">理论返还率</div>
          <div class="num" style="font-size:1.14rem;font-weight:700;color:#171717;margin-top:2px">${theo.rtpPct.toFixed(2)}%</div>
          <div style="font-size:var(--ui-caption, 12px);color:#6B7280;margin-top:2px">在售 ${D.PACKS.filter(function (p) { return PV_PACKS.onSale(p); }).length} 款卡包</div>
        </div>
        <div>
          <div style="font-size:var(--ui-caption, 12px);color:#525252">理论净毛利率</div>
          <div class="num" style="font-size:1.14rem;font-weight:700;color:${theo.c04MarginPct >= 5.5 ? '#166534' : '#991B1B'};margin-top:2px">${theo.c04MarginPct.toFixed(2)}%</div>
          <div style="font-size:var(--ui-caption, 12px);color:${theo.c04MarginPct >= 5.5 ? '#525252' : '#991B1B'};margin-top:2px">${Math.abs(theo.c04MarginPct - 5.5) < 0.005 ? '已达标 · 与 5.50% 红线持平（差值 <span style="white-space:nowrap">0.00 个百分点</span>）' : (theo.c04MarginPct > 5.5 ? `已达标 · 高于 5.50% 红线 <span style="white-space:nowrap">${(theo.c04MarginPct - 5.5).toFixed(2)} 个百分点</span>` : `低于 5.50% 红线 <span style="white-space:nowrap">${(5.5 - theo.c04MarginPct).toFixed(2)} 个百分点</span>`)}</div>
        </div>
      </div>
    </div>

    <div class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <h2 class="luka-card-title" style="margin:0">1. 开包流水与净营收明细</h2>
        <button type="button" class="luka-btn sm" data-goto="fin-fx">调整双边汇率 →</button>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>营收 / 流水科目</th><th>会计口径与说明</th><th style="text-align:right">数量</th><th style="text-align:right">金额 (${sym})</th></tr></thead>
        <tbody>
          <tr><td><strong>实付本金开包流水</strong></td><td><span class="l-badge gray">流水口径 · 非净营收</span> 本金扣减</td><td class="num luka-num-nowrap" style="text-align:right">${paidOpens.toLocaleString('en-US')} 抽</td><td class="num luka-num-nowrap" style="text-align:right">${D.fmt(paidHandle, scKey)}</td></tr>
          <tr><td><strong>赠金开包流水</strong></td><td><span class="l-badge gray">流水口径 · 促销对冲</span> 可用赠金与锁定赠金扣减</td><td class="num luka-num-nowrap" style="text-align:right">${freeOpens.toLocaleString('en-US')} 抽</td><td class="num luka-num-nowrap" style="text-align:right">${D.fmt(freeHandle, scKey)}</td></tr>
          <tr><td><strong>开包合计</strong></td><td><span class="l-badge gray">总流水汇总</span> 本金开包 + 赠金开包</td><td class="num luka-num-nowrap" style="text-align:right"><strong>${totOpens.toLocaleString('en-US')} 抽</strong></td><td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmt(totalHandle, scKey)}</strong></td></tr>
          <tr><td><strong>开包净留存</strong></td><td><span class="l-badge green">计入净营收</span> 实付开包流水 − 卖回返还本金 − 折现</td><td class="num" style="text-align:right;color:#737373">—</td><td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmt(r2(paidHandle - bbPaid - outTot), scKey)}</strong></td></tr>
          <tr><td><strong>玩家实付 15 格盒费（泰国邮编运区）</strong></td><td><span class="l-badge green">计入净营收</span> 外部直付（已扣运费抵扣券 ${D.fmt((window.PV_PROMOS ? window.PV_PROMOS.PROMO_FINANCE.rows[1].actualEconCostRM : 1620) * f, scKey)}），不扣余额</td><td class="num luka-num-nowrap" style="text-align:right">${Math.round(rv.shipParcels * f)} 盒</td><td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmt(shipBoxFee, scKey)}</strong></td></tr>
          <tr><td><strong>运输保价准备金</strong></td><td><span class="l-badge amber">不计营收 · 专项赔付负债池</span> 仅用于丢件/破损理赔</td><td class="num luka-num-nowrap" style="text-align:right">${Math.round(rv.shipParcels * f)} 单</td><td class="num luka-num-nowrap" style="text-align:right;color:#92400E">${D.fmt(insReserve, scKey)}</td></tr>
          <tr><td><strong>手动双边汇兑损益</strong></td><td><span class="l-badge green">计入净营收</span> USDT 充提双轨 ${D.esc(FX.version)} 买 ${FX.buyRate.toFixed(2)} / 卖 ${FX.sellRate.toFixed(2)} 点差</td><td class="num" style="text-align:right;color:#737373">—</td><td class="num luka-num-nowrap" style="text-align:right"><strong>${D.fmt(fxSpread, scKey)}</strong></td></tr>
        </tbody>
        <tfoot><tr><td>净营收合计（严格不含 保价准备金）</td><td>开包净留存 + 装箱与计件运费 + 汇兑损益</td><td></td><td class="num luka-num-nowrap" style="text-align:right;color:#166534">${D.fmt(netRev, scKey)}</td></tr></tfoot>
      </table></div>
    </div>

    <div class="luka-card">
      <h2 class="luka-card-title">2. 兑付、发货成本与核销明细</h2>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>支出 / 兑付科目</th><th>资金桶 / 分轨核算明细</th><th style="text-align:right">金额 (${sym})</th></tr></thead>
        <tbody>
          <tr><td><strong>卖回（FMV 的 93% · 原账户余额）</strong></td><td>本金 <strong>${D.fmt(bbPaid, scKey)}</strong> · 可用赠金与锁定赠金 <strong>${D.fmt(bbFree, scKey)}</strong></td><td class="num" style="text-align:right">${D.fmt(r2(bbPaid + bbFree), scKey)}</td></tr>
          <tr><td><strong>折现（FMV 的 85% · 原路优先）</strong></td><td>泰铢银行 <strong>${D.fmt(outFiat, scKey)}</strong> · USDT（TRC20 / BEP20）<strong>${D.fmt(outUsdt, scKey)}</strong></td><td class="num" style="text-align:right">${D.fmt(outTot, scKey)}</td></tr>
          <tr><td><strong>已发货卡牌成本（实仓成本 / 实采价）</strong></td><td>随发货工作台确认交快递后实时累加</td><td class="num" style="text-align:right"><strong>${D.fmt(shippedCogs, scKey)}</strong></td></tr>
          <tr><td><strong>独立「运费支出」（快递实付）</strong></td><td>DHL / J&amp;T / PosLaju 实付物流成本（与玩家盒费分列，实时计入损益）</td><td class="num" style="text-align:right;color:#9A3412"><strong>${D.fmt(freightExp, scKey)}</strong></td></tr>
          <tr><td><strong>先挂后采现金采买支出</strong></td><td>随待买清单确认采购实付计入现金流（发货后结转至卡牌成本）</td><td class="num" style="text-align:right;color:#1E40AF"><strong>${D.fmt(procPaid, scKey)}</strong></td></tr>
          <tr><td><strong>破损核销</strong></td><td>随卡牌库「破损核销」按入仓单位成本实时计入</td><td class="num" style="text-align:right;color:#991B1B"><strong>${D.fmt(damageWo, scKey)}</strong></td></tr>
        </tbody>
        <tfoot><tr><td>实物发货与核销总成本（卡牌成本 + 快递运费 + 破损核销）</td><td>双轨偿付覆盖：法币 ${W.fiatCoverPct.toFixed(1)}% (${D.fmt(T.fiatReserveRM, scKey)}/${D.fmt(T.fiatLiabilityRM, scKey)}) · USDT ${W.usdtCoverPct.toFixed(1)}% (${D.fmt(T.usdtReserveRM, scKey)}/${D.fmt(T.usdtLiabilityRM, scKey)})</td><td class="num" style="text-align:right">${D.fmt(totalOutflowCost, scKey)}</td></tr></tfoot>
      </table></div>
    </div>
    ${(function () {
      const PR = window.PV_PROMOS; if (!PR) return '';
      const pf = PR.PROMO_FINANCE, sm = PR.getPromoFinanceSummary();
      const netContrib = r2(netOpProfit - pf.unredeemedFreeLiabilityDeltaRM);
      return `<div class="luka-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <h2 class="luka-card-title" style="margin:0">3. 运营补贴归因与成本监控（零双扣审计口径）</h2>
          <span class="l-badge ${sm.rateAlert ? 'red' : 'green'}">滚动 7 日补贴率 ${sm.ratePct == null ? 'N/A（零入金有支出）' : sm.ratePct.toFixed(2) + '%'}（预警线 &lt;= ${pf.alertPromoRatePct.toFixed(1)}%）</span>
        </div>
        <div style="font-size:0.78rem;color:#525252;margin-bottom:10px">
          会计防双扣说明：免邮券盒费减收与已兑付赠金带来的折现/COGS 均已自然体现于上方「经营毛利」，本表按唯一经济类别与来源标签独立归因，绝不二次扣减；表内增量调整仅计<strong>期末未消耗免费额度负债净变动（${D.fmt(pf.unredeemedFreeLiabilityDeltaRM, scKey)}）</strong>，调后营销净贡献 <strong>${D.fmt(netContrib, scKey)}</strong>。
        </div>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>唯一经济成本类别（不跨类重叠）</th><th>活动来源标签</th><th style="text-align:right">发放承诺面值</th><th style="text-align:right">托管池预留</th><th style="text-align:right">实际经济成本</th></tr></thead>
          <tbody>${pf.rows.map(function (row) {
            const cat = String(row.category || '').replace(/C2C 好友邀新 [\d.]+%/, 'C2C 好友邀新 ' + D.REFERRAL_CONFIG.inviterPct + '%');
            return `<tr><td><strong>${D.esc(cat)}</strong></td><td><span class="l-badge blue">${D.esc(row.sourceTag)}</span></td><td class="num" style="text-align:right">${D.fmt(row.committedRM * f, scKey)}</td><td class="num" style="text-align:right">${D.fmt(row.escrowReservedRM * f, scKey)}</td><td class="num" style="text-align:right;font-weight:700">${D.fmt(row.actualEconCostRM * f, scKey)}</td></tr>`;
          }).join('')}</tbody>
          <tfoot><tr><td>归因合计（7 日同窗：成本 ${D.fmt(sm.cost7d * f, scKey)} / 入金 ${D.fmt(sm.dep7d * f, scKey)}）</td><td>${sm.rateAlert ? (sm.ratePct == null ? '⚠ 7日零入金但产生补贴支出（异常预警）' : `⚠ 超 ${pf.alertPromoRatePct.toFixed(1)}% 红线（仅预警，硬熔断看托管池）`) : '✓ 处于安全补贴区间'}</td><td class="num" style="text-align:right">${D.fmt(sm.committed * f, scKey)}</td><td class="num" style="text-align:right">${D.fmt(sm.reserved * f, scKey)}</td><td class="num" style="text-align:right;color:${sm.rateAlert ? '#991B1B' : '#166534'}">${D.fmt(sm.actualCost * f, scKey)}</td></tr></tfoot>
        </table></div>
      </div>`;
    })()}`;
  }

  function renderAarrrTab(state) {
    const rc = D.REFERRAL_CONFIG, scope = state.adminScope || 'ALL';
    const scopeName = scope === 'ALL' ? '全部站点' : (scope === 'ID' ? '印尼站点' : '泰国站点');
    const totalReserveRM = r2((T.fiatReserveRM || 0) + (T.usdtReserveRM || 0));
    const totalReserveUSD = FX.sellRate > 0 ? r2(totalReserveRM / FX.sellRate) : 0;
    const fiatReserveUSD = FX.sellRate > 0 ? r2((T.fiatReserveRM || 0) / FX.sellRate) : 0;
    const usdtReserveUSD = FX.sellRate > 0 ? r2((T.usdtReserveRM || 0) / FX.sellRate) : 0;

    return `<div class="luka-reserve-hero">
      <div class="luka-reserve-tile is-primary">
        <div style="font-size:0.75rem;color:#CBD5E1">平台实时总未质押储备（USD 等值）</div>
        <div class="luka-reserve-amount">$${totalReserveUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div style="font-size:12px;color:#94A3B8">约合 ${D.fmt(totalReserveRM, scKey)} · 全站 Cover ${W.globalCoverPct.toFixed(1)}%</div>
      </div>
      <div class="luka-reserve-tile is-fiat">
        <div style="font-size:0.75rem;color:#475569">法币轨道储备（FIAT · 泰铢银行/PromptPay）</div>
        <div class="luka-reserve-amount" style="color:#166534">$${fiatReserveUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div style="font-size:12px;color:#525252">约合 ${D.fmt(T.fiatReserveRM, scKey)} · 法币轨 Cover ${W.fiatCoverPct.toFixed(1)}%</div>
      </div>
      <div class="luka-reserve-tile is-usdt">
        <div style="font-size:0.75rem;color:#475569">USDT 轨道储备（CRYPTO_USDT · TRC20/BEP20）</div>
        <div class="luka-reserve-amount" style="color:#1D4ED8">${usdtReserveUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT</div>
        <div style="font-size:12px;color:#525252">约合 ${D.fmt(T.usdtReserveRM, scKey)} · USDT 轨 Cover ${W.usdtCoverPct.toFixed(1)}%</div>
      </div>
    </div>
    <div class="luka-kpi-3 luka-kpi-4">
      <div><div style="font-size:0.76rem;color:#525252">今日新注册用户首充率</div><div class="num" style="font-size:1.18rem;font-weight:700">29.4%</div><div style="font-size:var(--ui-caption, 12px);color:#525252;margin-top:2px">428 人注册，126 人当日首充</div></div>
      <div><div style="font-size:0.76rem;color:#525252">日活开包人数 / 人均抽次</div><div class="num" style="font-size:1.18rem;font-weight:700">1,340 人 / 3.14 抽</div></div>
      <div><div style="font-size:0.76rem;color:#525252">资金周转倍率（含 93% 卖回）</div><div class="num" style="font-size:1.18rem;font-weight:700;color:#166534">3.48 倍</div></div>
      <div><div style="font-size:0.76rem;color:#525252">好友邀请托管池已用 / 总额</div><div class="num" style="font-size:1.18rem;font-weight:700">THB ${rc.escrowUsedRM.toLocaleString('en-US')} / ${rc.escrowPoolRM.toLocaleString('en-US')}</div></div>
    </div>
    <div class="luka-card">
      <h2 class="luka-card-title" style="margin-bottom:4px">${scopeName}每日核心转化漏斗</h2>
      <div style="font-size:0.76rem;color:#525252;margin-bottom:10px">泰国时间 · 今日截至 14:30，历史按全日统计</div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead>
          <tr><th rowspan="2">自然日</th><th rowspan="2" style="text-align:right">新增注册</th><th rowspan="2" style="text-align:right">当日注册且完成首充<div style="font-size:var(--ui-caption, 12px);font-weight:400;color:#6B7280">占当日新增注册</div></th><th rowspan="2" style="text-align:right">日活开包人数</th><th rowspan="2" style="text-align:right">开包总抽次</th><th colspan="3" style="text-align:center;border-bottom:1px solid #E5E5E5" title="分母：当日完成处置的卡牌总数（卖回 + 折现 + 15 格发货 = 100%）">卡牌处置去向占比<span style="font-weight:400;color:#6B7280">（按已处置张数）</span></th><th rowspan="2" style="text-align:right">平均获客成本</th><th rowspan="2" style="text-align:right">七日用户净价值<div style="font-size:var(--ui-caption, 12px);font-weight:400;color:#525252">按注册日分组，满 7 日后统计</div></th></tr>
          <tr><th style="text-align:right">卖回</th><th style="text-align:right">折现</th><th style="text-align:right">15 格发货</th></tr>
        </thead>
        <tbody>${AARRR_ROWS.map(function (r) {
          return `<tr><td><strong>${D.esc(r.date)}</strong></td><td class="num" style="text-align:right">${r.reg}</td><td class="num" style="text-align:right"><strong>${D.esc(r.firstDep)}</strong></td><td class="num" style="text-align:right">${r.dau.toLocaleString('en-US')}</td><td class="num" style="text-align:right">${D.esc(r.opens)}</td><td class="num" style="text-align:right">${D.esc(r.bbPct)}</td><td class="num" style="text-align:right">${D.esc(r.cashPct)}</td><td class="num" style="text-align:right">${D.esc(r.shipPct)}</td><td class="num luka-num-nowrap" style="text-align:right">${r.cac}</td><td class="num luka-num-nowrap" style="text-align:right;color:${r.mature ? '#166534' : '#737373'}">${r.mature ? '<strong>' + r.ltv + '</strong>' : r.ltv}</td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>`;
  }

  function renderFinOverview(state) {
    const tab = state.finTab || 'pnl';
    const scope = state.adminScope || 'ALL';
    const scopeLbl = scope === 'ALL' ? '全部站点' : (scope === 'ID' ? '印尼站点' : '泰国站点');
    return `<div class="luka-page-head">
      <div>
        <h1>资金与损益总览（${scopeLbl}）</h1>
        <p>${scope === 'ALL' ? '当前包含泰国 1 个站点。' : '当前显示泰国站演示数据，金额单位为 THB。'}</p>
      </div>
      <span class="l-badge gray">演示账本 · 待对账</span>
    </div>
    <div class="luka-tab-bar" role="tablist">
      <button type="button" class="luka-tab-btn ${tab === 'pnl' ? 'active' : ''}" data-fin-tab="pnl">损益总览</button>
      <button type="button" class="luka-tab-btn ${tab === 'aarrr' ? 'active' : ''}" data-fin-tab="aarrr">核心漏斗</button>
    </div>
    ${tab === 'aarrr' ? renderAarrrTab(state) : renderPnlTab(state)}`;
  }

  function bindEvents(mount, state, rerender) {
    mount.querySelectorAll('[data-fin-tab]').forEach(function (b) {
      b.addEventListener('click', function () { state.finTab = b.getAttribute('data-fin-tab'); rerender(); });
    });
  }

  return { renderFinOverview: renderFinOverview, bindEvents: bindEvents };
})();

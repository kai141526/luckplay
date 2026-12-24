// Anomaly & Refunds Workbench Prototype (synced with luckplay-admin AnomalyAuditPage)
window.PV_ADMIN_ANOMALY = (function () {
  const MOCK_ROWS = [
    {
      id: '900101',
      attempt_no: 'PAY20261224A91F02',
      purpose: 'TOPUP',
      user_uid: 'USR-7F3A91',
      rail: 'FIAT',
      channel_code: 'TH_PROMPTPAY',
      provider_code: 'TOPPAY_TH',
      provider_tx_id: 'TP20261224008812',
      wire_currency: 'THB',
      wire_amount: '500.00',
      credit_amount: '500.00',
      status: 'LATE_PAID_REFUND_PENDING',
      failure_reason: 'PAY_WINDOW_EXPIRED_LATE_CALLBACK',
      updated_at: '2026-12-24 14:22:18',
      resolution: null
    },
    {
      id: '900102',
      attempt_no: 'PAY20261224B42C19',
      purpose: 'TOPUP',
      user_uid: 'USR-2C8E40',
      rail: 'CRYPTO_USDT',
      channel_code: 'USDT_TRC20',
      provider_code: 'USDT_CUSTODY',
      provider_tx_id: '0x94a8...e31f',
      wire_currency: 'USDT',
      wire_amount: '28.50',
      credit_amount: '1,000.00 THB',
      status: 'AMOUNT_MISMATCH_HOLD',
      failure_reason: 'MISMATCH: expected 28.50 USDT, got 27.50 USDT (player deducted 1 USDT gas)',
      updated_at: '2026-12-24 13:55:04',
      resolution: null
    },
    {
      id: '900103',
      attempt_no: 'PAY20261224C11D08',
      purpose: 'SHIPPING_FEE',
      user_uid: 'USR-5B1D77',
      rail: 'FIAT',
      channel_code: 'TH_PROMPTPAY',
      provider_code: 'TOPPAY_TH',
      provider_tx_id: 'TP20261224007419',
      wire_currency: 'THB',
      wire_amount: '55.00',
      credit_amount: '55.00',
      status: 'LATE_PAID_REFUND_PENDING',
      failure_reason: 'SHIPPING_LATE_PAYMENT_REFUND_REQUIRED',
      updated_at: '2026-12-24 11:08:30',
      resolution: {
        action: 'MANUAL_REFUND_COMPLETED',
        refund_tx_ref: 'RF-TOPPAY-20261224-009',
        refund_amount: '55.00 THB',
        note: '已在 TopPay 商户后台原路退回迟到运费 55.00 THB',
        resolved_at: '2026-12-24 11:30:12'
      }
    }
  ];

  function getPendingCount() {
    return MOCK_ROWS.filter(function (r) { return !r.resolution; }).length;
  }

  function badgeHtml(st) {
    if (st === 'LATE_PAID_REFUND_PENDING') return '<span class="l-badge amber">迟到付款待退</span>';
    if (st === 'AMOUNT_MISMATCH_HOLD') return '<span class="l-badge red">金额/币种不符挂起</span>';
    return '<span class="l-badge gray">' + st + '</span>';
  }

  function renderPage(state) {
    const tab = state.anomalyTab || 'payin';
    const pendingLate = MOCK_ROWS.filter(function (r) { return !r.resolution && r.status === 'LATE_PAID_REFUND_PENDING'; }).length;
    const pendingMis = MOCK_ROWS.filter(function (r) { return !r.resolution && r.status === 'AMOUNT_MISMATCH_HOLD'; }).length;
    const resolvedCnt = MOCK_ROWS.filter(function (r) { return !!r.resolution; }).length;
    const sel = state.anomalySelectedId ? MOCK_ROWS.find(function (r) { return r.id === state.anomalySelectedId; }) : null;

    return `
      <div class="luka-page-head">
        <div>
          <h1>异常单与退款查证</h1>
          <p>统一查证入款异常（迟到付款待退 / 金额币种不符挂起）与出款未知腿；支持经 Zone 3 单次主动查单与不可逆退款核销归档</p>
        </div>
        <span class="l-badge blue">同步原型 · 对应 Admin /finance/anomaly-audit</span>
      </div>
      <div class="luka-kpi-grid" style="margin-bottom:16px">
        <div class="luka-kpi-card"><div class="luka-kpi-label">待退迟到付款</div><div class="luka-kpi-val" style="color:${pendingLate ? '#b45309' : '#171717'}">${pendingLate}</div><div class="luka-kpi-sub">LATE_PAID_REFUND_PENDING</div></div>
        <div class="luka-kpi-card"><div class="luka-kpi-label">金额/币种不符挂起</div><div class="luka-kpi-val" style="color:${pendingMis ? '#b91c1c' : '#171717'}">${pendingMis}</div><div class="luka-kpi-sub">AMOUNT_MISMATCH_HOLD</div></div>
        <div class="luka-kpi-card"><div class="luka-kpi-label">已核销归档</div><div class="luka-kpi-val" style="color:#047857">${resolvedCnt}</div><div class="luka-kpi-sub">单笔唯一锁 · 防重复退款</div></div>
        <div class="luka-kpi-card"><div class="luka-kpi-label">近 24h 失败/超时单</div><div class="luka-kpi-val">4</div><div class="luka-kpi-sub">可按需单次查证防漏回调</div></div>
      </div>
      <div class="luka-tabs">
        <button type="button" class="luka-tab ${tab === 'payin' ? 'active' : ''}" data-anom-tab="payin">入款异常与退款查证（充值 / 运费）</button>
        <button type="button" class="luka-tab ${tab === 'payout' ? 'active' : ''}" data-anom-tab="payout">出款异常与未知腿联动（折现代付）</button>
      </div>
      ${tab === 'payin' ? `
      <div class="luka-card" style="padding:18px">
        <div class="luka-table-wrap">
          <table class="l-table">
            <thead>
              <tr><th>支付单号 / 用途</th><th>玩家 UID</th><th>通道与轨道</th><th>应收金额</th><th>通道流水号</th><th>异常状态</th><th>核销进度</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${MOCK_ROWS.map(function (r) {
                return `<tr>
                  <td><strong>${r.attempt_no}</strong><div style="font-size:12px;color:#737373">${r.purpose === 'SHIPPING_FEE' ? '发货运费支付' : '钱包充值'}</div></td>
                  <td><code>${r.user_uid}</code></td>
                  <td>${r.channel_code}<div style="font-size:12px;color:#737373">${r.rail} · ${r.provider_code}</div></td>
                  <td><strong>${r.wire_amount} ${r.wire_currency}</strong></td>
                  <td><code>${r.provider_tx_id}</code></td>
                  <td>${badgeHtml(r.status)}<div style="font-size:11px;color:#737373;margin-top:3px">${r.failure_reason}</div></td>
                  <td>${r.resolution ? '<span class="l-badge green">已结案</span>' : '<span class="l-badge amber">待人工核销</span>'}</td>
                  <td><button type="button" class="l-btn" data-anom-open="${r.id}">${r.resolution ? '查看档案' : '查证 / 核销'}</button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
      ` : `
      <div class="luka-card" style="padding:18px">
        <div class="luka-header-row" style="margin-bottom:12px">
          <div><strong>出款异常与未知腿联动队列</strong><div style="font-size:12px;color:#737373">复用折现审批队列的 UNKNOWN / PARTIAL_FAILED 打款腿原单查证能力。</div></div>
          <button type="button" class="l-btn primary" data-goto="risk-cashouts">前往折现审批与风控抽屉</button>
        </div>
        <div style="font-size:13px;color:#525252;padding:18px;text-align:center">当前演示环境下无异常在途代付腿。</div>
      </div>
      `}
      ${sel ? `
      <div class="luka-dialog-backdrop" id="anom-modal-bg">
        <div class="luka-dialog" style="max-width:620px;padding:20px" onclick="event.stopPropagation()">
          <div class="luka-header-row" style="margin-bottom:12px">
            <h3 style="margin:0">异常单查证档案 · ${sel.attempt_no}</h3>
            <button type="button" class="l-btn" id="anom-modal-close">关闭</button>
          </div>
          <div style="background:#fafafa;border:1px solid #e5e5e5;border-radius:10px;padding:12px;font-size:13px;margin-bottom:12px">
            <div><strong>状态：</strong>${badgeHtml(sel.status)} ｜ <strong>实付预期：</strong>${sel.wire_amount} ${sel.wire_currency}</div>
            <div style="margin-top:6px"><strong>拦截详情：</strong><code>${sel.failure_reason}</code></div>
          </div>
          ${sel.resolution ? `
            <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:12px;font-size:13px">
              <strong>已核销结案：</strong>${sel.resolution.refund_tx_ref}（实退 ${sel.resolution.refund_amount}）<br>
              <span>备注：${sel.resolution.note}</span>
            </div>
          ` : `
            <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;border:1px solid #e5e5e5;border-radius:10px;padding:12px">
              <div style="font-size:12px;color:#525252">演示操作：先单次查单核实通道，再在通道后台原路退款后点击模拟核销结案。</div>
              <button type="button" class="l-btn primary" data-anom-resolve="${sel.id}">确认已完成原路退款并核销</button>
            </div>
          `}
        </div>
      </div>
      ` : ''}
    `;
  }

  function bindEvents(mount, state, rerender) {
    mount.querySelectorAll('[data-anom-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.anomalyTab = b.getAttribute('data-anom-tab');
        rerender();
      });
    });
    mount.querySelectorAll('[data-anom-open]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.anomalySelectedId = b.getAttribute('data-anom-open');
        rerender();
      });
    });
    const closeBtn = mount.querySelector('#anom-modal-close');
    const bg = mount.querySelector('#anom-modal-bg');
    if (closeBtn) closeBtn.addEventListener('click', function () { state.anomalySelectedId = ''; rerender(); });
    if (bg) bg.addEventListener('click', function () { state.anomalySelectedId = ''; rerender(); });
    mount.querySelectorAll('[data-anom-resolve]').forEach(function (b) {
      b.addEventListener('click', function () {
        const row = MOCK_ROWS.find(function (r) { return r.id === b.getAttribute('data-anom-resolve'); });
        if (row && !row.resolution) {
          row.resolution = {
            action: 'MANUAL_REFUND_COMPLETED',
            refund_tx_ref: 'RF-DEMO-' + Date.now().toString().slice(-6),
            refund_amount: row.wire_amount + ' ' + row.wire_currency,
            note: '原型演示：已完成通道原路退款并核销归档',
            resolved_at: new Date().toISOString().slice(0, 19).replace('T', ' ')
          };
        }
        rerender();
      });
    });
  }

  return { renderPage: renderPage, bindEvents: bindEvents, getPendingCount: getPendingCount };
})();

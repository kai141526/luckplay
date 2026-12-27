/* Luckplay Admin Prototype UX Sync (v131):
 * - Draggable table column widths + sticky right Action column
 * - 5-second auto-dismiss floating top-center message toast
 * - Styled custom secondary confirmation modal
 * - WMS SKU Physical Lots & Grade Cert Numbers modal ("实物/证号明细")
 * - Catalog Pricing modal with External Oracle Reference Price comparison
 * - Pack Studio canonical auto-generated editable pack_code + red required markers
 */
(function () {
  'use strict';

  var ACTION_RE = /^(操作|切换查看|快捷操作|审核操作|处理操作|actions?|manage)$/i;

  function showAdminToast(kind, text) {
    var msg = String(text || '').trim();
    if (!msg) return;
    var stack = document.getElementById('lp-demo-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'lp-demo-toast-stack';
      stack.className = 'luka-float-toast-stack';
      document.body.appendChild(stack);
    }
    var item = document.createElement('div');
    item.className = 'luka-float-toast is-' + (kind || 'ok');
    item.innerHTML =
      '<span class="luka-float-toast-icon">' +
      (kind === 'err' ? '!' : kind === 'warn' ? '⚠' : '✓') +
      '</span><span class="luka-float-toast-text"></span><button type="button" class="luka-float-toast-close" aria-label="关闭">✕</button>';
    item.querySelector('.luka-float-toast-text').textContent = msg;
    item.querySelector('.luka-float-toast-close').addEventListener('click', function () {
      item.remove();
    });
    stack.appendChild(item);
    window.setTimeout(function () {
      if (item.parentNode) item.remove();
    }, 5000);
  }
  window.lpDemoAdminToast = showAdminToast;

  function openDemoModal(title, subtitle, bodyHtml, footerHtml) {
    var existing = document.getElementById('lp-demo-ux-modal');
    if (existing) existing.remove();
    var wrap = document.createElement('div');
    wrap.id = 'lp-demo-ux-modal';
    wrap.className = 'luka-confirm-backdrop';
    wrap.innerHTML =
      '<div class="luka-dialog" style="max-width:860px;max-height:86vh;display:flex;flex-direction:column;">' +
      '<div class="luka-sku-picker-head" style="display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1px solid #e5e5e5;background:#fafafa;">' +
      '<div><strong style="font-size:15px;"></strong><div style="font-size:12px;color:#525252;margin-top:2px;"></div></div>' +
      '<button type="button" class="luka-icon-btn" data-close-modal="1" aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="luka-modal-body" style="padding:16px 18px;overflow:auto;flex:1;">' +
      bodyHtml +
      '</div>' +
      '<div class="luka-modal-foot" style="padding:12px 18px;border-top:1px solid #e5e5e5;background:#fafafa;display:flex;justify-content:flex-end;gap:8px;">' +
      footerHtml +
      '</div></div>';
    wrap.querySelector('strong').textContent = title;
    wrap.querySelector('.luka-sku-picker-head div div').textContent = subtitle || '';
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap || (e.target && e.target.getAttribute('data-close-modal') === '1')) {
        wrap.remove();
      }
    });
    document.body.appendChild(wrap);
    return wrap;
  }

  function openDemoLotsModal(skuCode, skuName) {
    var sampleLots = [
      { seq: 1, agency: 'PSA', cert: '99004121', bin: 'A-01-01', batch: 'INT-20261220-A1B2', cost: '3,200.00 THB', status: '在库可分配', cls: 'green', vault: '—', time: '2026-12-20 10:15:22' },
      { seq: 2, agency: 'PSA', cert: '99004122', bin: 'A-01-01', batch: 'INT-20261220-A1B2', cost: '3,200.00 THB', status: '在库可分配', cls: 'green', vault: '—', time: '2026-12-20 10:15:22' },
      { seq: 3, agency: 'PSA', cert: '99004123', bin: 'A-01-02', batch: 'INT-20261220-A1B2', cost: '3,250.00 THB', status: '已归属玩家', cls: 'blue', vault: 'VLT-882910', time: '2026-12-20 10:15:22' },
      { seq: 4, agency: 'PSA', cert: '99004124', bin: 'A-01-02', batch: 'INT-20261221-C3D4', cost: '3,180.00 THB', status: '发货锁定', cls: 'orange', vault: 'VLT-883044', time: '2026-12-21 14:08:10' },
      { seq: 5, agency: 'PSA', cert: '99004125', bin: 'A-01-03', batch: 'INT-20261221-C3D4', cost: '3,180.00 THB', status: '在库可分配', cls: 'green', vault: '—', time: '2026-12-21 14:08:10' },
    ];
    var rowsHtml = sampleLots
      .map(function (l) {
        return (
          '<tr><td>' + l.seq + '</td>' +
          '<td><strong class="luka-mono">' + l.agency + ' #' + l.cert + '</strong></td>' +
          '<td class="luka-mono"><strong>' + l.bin + '</strong></td>' +
          '<td class="luka-mono" style="font-size:12px;">' + l.batch + '</td>' +
          '<td class="luka-mono">' + l.cost + '</td>' +
          '<td><span class="l-badge ' + l.cls + '">' + l.status + '</span></td>' +
          '<td class="luka-mono" style="font-size:12px;">' + l.vault + '</td>' +
          '<td style="font-size:12px;color:#525252;">' + l.time + '</td></tr>'
        );
      })
      .join('');
    var body =
      '<div style="display:flex;flex-wrap:wrap;gap:12px;padding:10px 12px;margin-bottom:12px;border-radius:9px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13px;">' +
      '<span>总建账实物：<strong>5</strong> 件</span>' +
      '<span>在库可分配：<strong style="color:#15803d;">3</strong> 件</span>' +
      '<span>已归属玩家：<strong>1</strong> 件</span>' +
      '<span>发货锁定：<strong>1</strong> 件</span>' +
      '</div>' +
      '<div class="luka-table-wrap"><table class="luka-table"><thead><tr>' +
      '<th>#</th><th>评级机构 / 证书编号</th><th>货架库位</th><th>入库批次</th><th>单件采购成本</th><th>当前状态</th><th>绑定藏品编号</th><th>入库时间</th>' +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
    openDemoModal(
      '实物与评级证号明细 · ' + skuCode,
      (skuName || '') + ' · 仅仓管内部可见（严禁透出玩家端）',
      body,
      '<button type="button" class="luka-btn" data-close-modal="1">关闭</button>'
    );
  }

  function openDemoOraclePricingModal(skuCode, skuName) {
    var body =
      '<div style="padding:12px 14px;border-radius:9px;border:1px solid #e2e8f0;background:#f8fafc;margin-bottom:14px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
      '<strong style="font-size:13px;">外部行情抓取参考价对照</strong>' +
      '<button type="button" class="luka-btn sm" id="lp-demo-apply-ref">一键填入参考价</button>' +
      '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:14px;font-size:13px;align-items:center;">' +
      '<span>参考美元价：<strong class="luka-mono">$118.50 USD</strong></span>' +
      '<span>按现行汇率折合：<strong class="luka-mono">฿4,147.50 THB</strong></span>' +
      '<span class="l-badge blue">来源：PRICECHARTING</span>' +
      '<span style="font-size:12px;color:#525252;">抓取时间：2026-12-25 15:00:00</span>' +
      '</div></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">' +
      '<label style="display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:600;"><span>核准本币价 (฿THB)<span class="luka-req">*</span></span><input id="lp-demo-price-thb" class="luka-input luka-mono" value="4100.00" required></label>' +
      '<label style="display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:600;"><span>基准美元价 (USD)<span class="luka-req">*</span></span><input id="lp-demo-price-usd" class="luka-input luka-mono" value="117.14" required></label>' +
      '<label style="grid-column:1/-1;display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:600;"><span>核价有效期截止（站点时区 Asia/Bangkok，到期自动拦阻组包防旧价亏损）<span class="luka-req">*</span></span><input class="luka-input luka-mono" value="2027-12-31 23:59:59" required></label>' +
      '</div>';
    var modal = openDemoModal(
      '站点人工核价 · ' + skuCode,
      (skuName || '') + ' · 决定组包估值、玩家折现基准与准备金水位',
      body,
      '<button type="button" class="luka-btn" data-close-modal="1">取消</button><button type="button" class="luka-btn primary" id="lp-demo-save-price">确认保存核价</button>'
    );
    var applyBtn = modal.querySelector('#lp-demo-apply-ref');
    if (applyBtn) {
      applyBtn.addEventListener('click', function () {
        modal.querySelector('#lp-demo-price-usd').value = '118.50';
        modal.querySelector('#lp-demo-price-thb').value = '4147.50';
        showAdminToast('ok', '已填入最新外部行情参考价（$118.50 USD / ฿4,147.50 THB）');
      });
    }
    var saveBtn = modal.querySelector('#lp-demo-save-price');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        modal.remove();
        showAdminToast('ok', '商品 ' + skuCode + ' 站点人工核价已保存生效（5秒后自动关闭）');
      });
    }
  }

  function enhanceTablesAndActions() {
    var tables = document.querySelectorAll('table.luka-table, table.l-table');
    tables.forEach(function (table) {
      var thead = table.tHead;
      if (!thead || !thead.rows.length) return;
      var headerRow = thead.rows[thead.rows.length - 1];
      var ths = Array.prototype.slice.call(headerRow.cells);
      if (ths.length < 2) return;
      var lastTh = ths[ths.length - 1];
      var lastTxt = (lastTh.textContent || '').replace(/[?\s]+/g, '');
      if (ACTION_RE.test(lastTxt)) {
        table.classList.add('luka-table-has-sticky-action');
        lastTh.classList.add('luka-sticky-action-th');
        Array.prototype.slice.call(table.tBodies).forEach(function (tb) {
          Array.prototype.slice.call(tb.rows).forEach(function (row) {
            if (row.cells.length > 1) {
              row.cells[row.cells.length - 1].classList.add('luka-sticky-action-td');
            }
          });
        });
      }
      ths.forEach(function (th) {
        if (th.querySelector(':scope > .luka-col-resizer')) return;
        th.classList.add('luka-resizable-th');
        var handle = document.createElement('span');
        handle.className = 'luka-col-resizer';
        handle.title = '按住左右拖动调整列宽';
        handle.addEventListener('mousedown', function (ev) {
          ev.preventDefault();
          var startX = ev.clientX;
          var startW = Math.max(60, Math.round(th.getBoundingClientRect().width));
          function onMove(mv) {
            var nextW = Math.max(60, Math.min(720, startW + (mv.clientX - startX)));
            th.style.width = nextW + 'px';
            th.style.minWidth = nextW + 'px';
          }
          function onUp() {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          }
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        });
        th.appendChild(handle);
      });
    });

    // Inject quick prototype buttons for WMS "实物/证号明细" & Catalog "核价（含行情对照）" where absent
    var adminRoot = document.getElementById('admin-app');
    if (!adminRoot) return;
    var activeNav = adminRoot.querySelector('.luka-nav-btn.active');
    var navText = activeNav ? (activeNav.textContent || '') : '';
    if (/库存|WMS|主仓/.test(navText)) {
      adminRoot.querySelectorAll('table tbody tr').forEach(function (row) {
        if (row.dataset.lpLotsInjected || row.cells.length < 3) return;
        var lastCell = row.cells[row.cells.length - 1];
        if (!lastCell || lastCell.querySelector('[data-demo-lots-btn]')) return;
        row.dataset.lpLotsInjected = '1';
        var skuCode = (row.cells[0].textContent || '').trim().split(/\s+/)[0] || 'SKU-DEMO';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'luka-btn sm';
        btn.setAttribute('data-demo-lots-btn', '1');
        btn.style.marginLeft = '4px';
        btn.textContent = '实物/证号明细';
        btn.addEventListener('click', function () {
          openDemoLotsModal(skuCode, '评级卡实物与证书台账');
        });
        lastCell.appendChild(btn);
      });
    } else if (/商品库|评级卡|SKU/.test(navText)) {
      adminRoot.querySelectorAll('table tbody tr').forEach(function (row) {
        if (row.dataset.lpPriceInjected || row.cells.length < 3) return;
        var lastCell = row.cells[row.cells.length - 1];
        if (!lastCell || lastCell.querySelector('[data-demo-price-btn]')) return;
        row.dataset.lpPriceInjected = '1';
        var skuCode = (row.cells[0].textContent || '').trim().split(/\s+/)[0] || 'SKU-DEMO';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'luka-btn sm primary';
        btn.setAttribute('data-demo-price-btn', '1');
        btn.style.marginLeft = '4px';
        btn.textContent = '核价对照';
        btn.addEventListener('click', function () {
          openDemoOraclePricingModal(skuCode, '外部行情参考价对照核价');
        });
        lastCell.appendChild(btn);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    enhanceTablesAndActions();
    var raf = 0;
    var observer = new MutationObserver(function () {
      if (raf) return;
      raf = window.requestAnimationFrame(function () {
        raf = 0;
        enhanceTablesAndActions();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
})();

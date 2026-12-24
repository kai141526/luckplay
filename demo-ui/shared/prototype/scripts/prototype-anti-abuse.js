// S8.6 Anti-Abuse Demo Module (Split Web Phone Gate Modal + Admin Anti-Abuse & Sybil Center)
(function () {
  const STORE_KEY = 'lp_demo_anti_abuse_v1';

  function defaultData() {
    return {
      policy: {
        phoneGateEnabled: true,
        channel: 'WHATSAPP_OTP',
        callingCodes: '+66',
        reauthMinutes: 30,
        cooldownSec: 60,
        blockDisposableEmail: true,
        blockedDomains: 'burner-th.test',
        sybilFlagThreshold: 40,
        crowdLimit: 5,
        referralDeviceLimit: 3,
        manyDevicesLimit: 5,
        autoRestrictEnabled: true,
        version: 1,
      },
      playerPhoneVerified: false,
      playerPhoneMasked: '',
      flaggedRows: [
        {
          uid: 'LP86A9201',
          mode: 'RISK_WATCH',
          phone: '+66****3104',
          score: 90,
          reasons: ['收款账户跨号碰撞 (+50)', '同设备多号聚集 (+40)'],
          devices: 2,
          reviewed: false,
          promoRestricted: true,
          autoRestricted: true,
          frozen: false,
          peers: ['LP86A9202', 'LP86A9203', 'LP86A9204', 'LP86A9205'],
        },
        {
          uid: 'LP86B4418',
          mode: 'RISK_WATCH',
          phone: '未核验',
          score: 50,
          reasons: ['同设备拉新闭环 (+50)'],
          devices: 1,
          reviewed: false,
          promoRestricted: true,
          autoRestricted: false,
          frozen: false,
          peers: ['LP86B4419', 'LP86B4420'],
        },
        {
          uid: 'LP86C1102',
          mode: 'NORMAL',
          phone: '+66****8821',
          score: 40,
          reasons: ['同设备多号聚集 (+40) · 最高实充主号'],
          devices: 1,
          reviewed: true,
          promoRestricted: false,
          autoRestricted: false,
          frozen: false,
          peers: ['LP86C1103', 'LP86C1104'],
        },
      ],
    };
  }

  function loadData() {
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.policy && Array.isArray(parsed.flaggedRows)) return parsed;
      }
    } catch (_) {}
    return defaultData();
  }

  function saveData(data) {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  // ==================== ADMIN: Anti-Abuse & Sybil Center ====================
  window.PV_ADMIN_ANTI_ABUSE = (function () {
    function getUnreviewedCount() {
      const d = loadData();
      return d.flaggedRows.filter((r) => !r.reviewed && r.score >= d.policy.sybilFlagThreshold).length;
    }

    function renderPage(state) {
      const d = loadData();
      const pol = d.policy;
      const tab = state.aaTab === 'policy' ? 'policy' : 'queue';
      const editing = !!state.aaEditPol;
      const unrev = getUnreviewedCount();

      const bannerBg = pol.phoneGateEnabled ? '#ecfdf5' : '#fffbeb';
      const bannerBd = pol.phoneGateEnabled ? '#86efac' : '#fde68a';

      return `<section class="luka-sec">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;margin-bottom:14px">
          <div>
            <h2 style="margin:0;font-size:18px">防羊毛与反作弊中心（S8.6）</h2>
            <p style="margin:4px 0 0;font-size:13px;color:#6b7280">对齐 Luka 级防线：写前强验唯一手机（WhatsApp/SMS Mock 绑定）、30 分钟绑卡二次验证、一次性邮箱拦截与 30 分钟女巫聚类留主限小（零明文 PII）。</p>
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" class="luka-btn ${tab === 'queue' ? 'primary' : ''}" data-aa-tab="queue">可疑女巫队列 (${unrev})</button>
            <button type="button" class="luka-btn ${tab === 'policy' ? 'primary' : ''}" data-aa-tab="policy">防羊毛总开关与策略</button>
          </div>
        </div>

        <div class="luka-card" style="padding:12px 16px;margin-bottom:14px;background:${bannerBg};border-color:${bannerBd};display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;font-size:13px">
          <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center">
            <strong>泰国站 (TH) 实时防线：</strong>
            <span>手机强验门禁：<strong style="color:${pol.phoneGateEnabled ? '#15803d' : '#b45309'}">${pol.phoneGateEnabled ? '● 已开启（Luka 级强验）' : '○ 已关闭（开发直通）'}</strong></span>
            <span>一次性邮箱拦截：<strong>${pol.blockDisposableEmail ? '● 开启' : '○ 关闭'}</strong></span>
            <span>拥挤设备留主限小：<strong>${pol.autoRestrictEnabled ? '● 开启' : '○ 仅评分'}</strong></span>
            <span>通道：<strong>${pol.channel}</strong> (${pol.callingCodes})</span>
          </div>
          <button type="button" class="luka-btn" data-aa-quick-toggle="1">${pol.phoneGateEnabled ? '临时关闭手机门禁' : '立即开启手机门禁'}</button>
        </div>

        ${state.aaToast ? `<div class="luka-card" style="padding:10px 14px;margin-bottom:12px;background:#f0fdf4;border-color:#86efac;color:#166534;font-size:13px">${state.aaToast}</div>` : ''}

        ${tab === 'queue' ? `
          <div class="luka-card" style="padding:16px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
              <div style="font-size:13px;color:#6b7280">命中分 >= ${pol.sybilFlagThreshold} 自动标红并禁走折现 AUTO 自动秒付（强制 2/2 双签）</div>
              <button type="button" class="luka-btn primary" id="aa-run-scan-btn">立即跑一轮女巫聚类扫描</button>
            </div>
            <div style="overflow-x:auto">
              <table class="luka-table">
                <thead>
                  <tr>
                    <th>玩家 UID</th>
                    <th>手机核验</th>
                    <th>女巫评分</th>
                    <th>命中规则</th>
                    <th>关联同设备簇</th>
                    <th>风控状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  ${d.flaggedRows.map((r) => `
                    <tr>
                      <td><div style="font-weight:700;font-family:monospace">${r.uid}</div><div style="font-size:11px;color:#6b7280">${r.mode}</div></td>
                      <td style="font-size:12px;color:${r.phone.startsWith('+') ? '#15803d' : '#b45309'}">${r.phone}</td>
                      <td><strong style="color:${r.score >= pol.sybilFlagThreshold ? '#dc2626' : '#374151'}">${r.score}</strong></td>
                      <td>${r.reasons.map((x) => `<span style="display:inline-block;font-size:11px;padding:2px 6px;border-radius:6px;background:#fef2f2;color:#991b1b;border:1px solid #fecaca;margin:2px 4px 2px 0">${x}</span>`).join('')}</td>
                      <td style="font-size:11px;font-family:monospace;color:#4b5563">${r.peers.join(', ')}</td>
                      <td style="font-size:11px">
                        ${r.reviewed ? '<span style="color:#15803d;font-weight:600">✓ 已白名单</span>' : '<span style="color:#dc2626;font-weight:600">● 待审标红</span>'}
                        ${r.promoRestricted ? ' · 禁营销' : ''}
                        ${r.autoRestricted ? ' · 自动限小' : ''}
                        ${r.frozen ? ' · 已冻结' : ''}
                      </td>
                      <td>
                        <div style="display:flex;gap:6px">
                          <button type="button" class="luka-btn" data-aa-whitelist="${r.uid}">${r.reviewed ? '取消白名单' : '放行白名单'}</button>
                          <button type="button" class="luka-btn" data-aa-freeze="${r.uid}">${r.frozen ? '解冻' : '冻结'}</button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : `
          <div class="luka-card" style="padding:16px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:8px">
              <strong>泰国站防羊毛策略（v${pol.version} · ${editing ? '编辑态' : '只读防误触'}）</strong>
              <div style="display:flex;gap:8px">
                ${!editing
                  ? `<button type="button" class="luka-btn primary" id="aa-edit-pol-btn">编辑防羊毛开关与阈值</button>`
                  : `<button type="button" class="luka-btn" id="aa-cancel-pol-btn">取消</button><button type="button" class="luka-btn primary" id="aa-save-pol-btn">保存并发布新版</button>`}
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;font-size:13px">
              <div class="luka-card" style="padding:12px;background:#f9fafb">
                <div style="font-weight:700;margin-bottom:8px">1. 手机强验门禁与二次验证</div>
                <label style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="checkbox" id="aa-f-gate" ${pol.phoneGateEnabled ? 'checked' : ''} ${editing ? '' : 'disabled'}> 开启写前强制唯一手机验证</label>
                <label style="display:block;margin-bottom:6px">通道：<select id="aa-f-ch" class="luka-input" ${editing ? '' : 'disabled'}><option value="WHATSAPP_OTP" ${pol.channel === 'WHATSAPP_OTP' ? 'selected' : ''}>WHATSAPP_OTP</option><option value="PHONE_SMS_OTP" ${pol.channel === 'PHONE_SMS_OTP' ? 'selected' : ''}>PHONE_SMS_OTP</option></select></label>
                <label style="display:block">绑卡二次验证窗(分)：<input id="aa-f-reauth" type="number" class="luka-input" value="${pol.reauthMinutes}" ${editing ? '' : 'disabled'}></label>
              </div>
              <div class="luka-card" style="padding:12px;background:#f9fafb">
                <div style="font-weight:700;margin-bottom:8px">2. 一次性临时邮箱拦截</div>
                <label style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="checkbox" id="aa-f-disp" ${pol.blockDisposableEmail ? 'checked' : ''} ${editing ? '' : 'disabled'}> 拦截内置 100+ 一次性邮箱</label>
                <label style="display:block">自定义黑名单域名：<input id="aa-f-doms" class="luka-input" value="${pol.blockedDomains}" ${editing ? '' : 'disabled'}></label>
              </div>
              <div class="luka-card" style="padding:12px;background:#f9fafb">
                <div style="font-weight:700;margin-bottom:8px">3. 女巫评分与自动留主限小</div>
                <label style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="checkbox" id="aa-f-auto" ${pol.autoRestrictEnabled ? 'checked' : ''} ${editing ? '' : 'disabled'}> 拥挤设备自动保留最高实充主号、限制小号</label>
                <label style="display:block">标红分数阈值：<input id="aa-f-score" type="number" class="luka-input" value="${pol.sybilFlagThreshold}" ${editing ? '' : 'disabled'}></label>
              </div>
            </div>
          </div>
        `}
      </section>`;
    }

    function bindEvents(mount, state, rerender) {
      if (state.adminView !== 'risk-anti-abuse') return;
      mount.querySelectorAll('[data-aa-tab]').forEach((b) => {
        b.addEventListener('click', () => {
          state.aaTab = b.getAttribute('data-aa-tab');
          state.aaEditPol = false;
          state.aaToast = '';
          rerender();
        });
      });
      const qToggle = mount.querySelector('[data-aa-quick-toggle]');
      if (qToggle) {
        qToggle.addEventListener('click', () => {
          const d = loadData();
          d.policy.phoneGateEnabled = !d.policy.phoneGateEnabled;
          d.policy.version += 1;
          saveData(d);
          state.aaToast = d.policy.phoneGateEnabled
            ? '已开启泰国站手机强验门禁（v' + d.policy.version + '），C 端原型页刷新后将同步弹出手机验证提示。'
            : '已关闭泰国站手机强验门禁（v' + d.policy.version + '），恢复开发直通态。';
          rerender();
        });
      }
      const scanBtn = mount.querySelector('#aa-run-scan-btn');
      if (scanBtn) {
        scanBtn.addEventListener('click', () => {
          state.aaToast = '女巫聚类扫描完成（模拟）：评估 128 名玩家，新标红 0，已维持 1 个主号 / 2 个受限小号，零重复告警。';
          rerender();
        });
      }
      mount.querySelectorAll('[data-aa-whitelist]').forEach((b) => {
        b.addEventListener('click', () => {
          const uid = b.getAttribute('data-aa-whitelist');
          const d = loadData();
          const row = d.flaggedRows.find((r) => r.uid === uid);
          if (row) {
            row.reviewed = !row.reviewed;
            if (row.reviewed) {
              row.promoRestricted = false;
              row.autoRestricted = false;
              row.mode = 'NORMAL';
            }
            saveData(d);
            state.aaToast = row.reviewed ? `已将 ${uid} 加入白名单放行（已写审计日志）` : `已取消 ${uid} 白名单状态`;
            rerender();
          }
        });
      });
      mount.querySelectorAll('[data-aa-freeze]').forEach((b) => {
        b.addEventListener('click', () => {
          const uid = b.getAttribute('data-aa-freeze');
          const d = loadData();
          const row = d.flaggedRows.find((r) => r.uid === uid);
          if (row) {
            row.frozen = !row.frozen;
            saveData(d);
            state.aaToast = row.frozen ? `已冻结账号 ${uid} 并吊销全端会话` : `已解除账号 ${uid} 冻结`;
            rerender();
          }
        });
      });
      const editBtn = mount.querySelector('#aa-edit-pol-btn');
      if (editBtn) editBtn.addEventListener('click', () => { state.aaEditPol = true; rerender(); });
      const cancelBtn = mount.querySelector('#aa-cancel-pol-btn');
      if (cancelBtn) cancelBtn.addEventListener('click', () => { state.aaEditPol = false; rerender(); });
      const saveBtn = mount.querySelector('#aa-save-pol-btn');
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const d = loadData();
          d.policy.phoneGateEnabled = !!mount.querySelector('#aa-f-gate')?.checked;
          d.policy.channel = mount.querySelector('#aa-f-ch')?.value || 'WHATSAPP_OTP';
          d.policy.reauthMinutes = Number(mount.querySelector('#aa-f-reauth')?.value || 30);
          d.policy.blockDisposableEmail = !!mount.querySelector('#aa-f-disp')?.checked;
          d.policy.blockedDomains = String(mount.querySelector('#aa-f-doms')?.value || '').trim();
          d.policy.autoRestrictEnabled = !!mount.querySelector('#aa-f-auto')?.checked;
          d.policy.sybilFlagThreshold = Number(mount.querySelector('#aa-f-score')?.value || 40);
          d.policy.version += 1;
          saveData(d);
          state.aaEditPol = false;
          state.aaToast = `已发布防羊毛策略新版 v${d.policy.version} 并实时生效！`;
          rerender();
        });
      }
    }

    return { renderPage, bindEvents, getUnreviewedCount };
  })();

  // ==================== PLAYER: Phone Verification Gate Demo ====================
  window.PV_PLAYER_PHONE_GATE = (function () {
    function openModal() {
      const d = loadData();
      let wrap = document.getElementById('lp-demo-phone-gate-modal');
      if (wrap) wrap.remove();
      wrap = document.createElement('div');
      wrap.id = 'lp-demo-phone-gate-modal';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(8,10,18,0.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px';
      wrap.innerHTML = `<div style="background:#141827;color:#f3f4f6;border:1px solid rgba(255,255,255,0.12);border-radius:16px;max-width:440px;width:100%;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.5)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <span style="font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;background:rgba(245,158,11,0.18);color:#fbbf24">${d.policy.channel} · 防刷安全门禁</span>
          <button type="button" id="lp-demo-pg-close" style="background:none;border:none;color:#9ca3af;font-size:20px;cursor:pointer">×</button>
        </div>
        <h3 style="margin:0 0 6px;font-size:19px">验证您的泰国手机号</h3>
        <p style="margin:0 0 14px;font-size:13px;color:#9ca3af">一机一号防羊毛保护：验证完成后即可解锁充值、开包、福利领取与折现（Mock 演示验证码固定展示）。</p>
        <div id="lp-demo-pg-msg" style="display:none;margin-bottom:10px;padding:8px 10px;border-radius:8px;font-size:12px"></div>
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <input value="+66" readonly style="width:64px;padding:9px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#0d101b;color:#fff;font-family:monospace;text-align:center">
          <input id="lp-demo-pg-num" placeholder="812345678" value="812345678" style="flex:1;padding:9px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#0d101b;color:#fff;font-family:monospace">
          <button type="button" id="lp-demo-pg-send" style="padding:9px 12px;border-radius:10px;border:none;background:#f59e0b;color:#111;font-weight:700;cursor:pointer">发码</button>
        </div>
        <div style="display:flex;gap:8px">
          <input id="lp-demo-pg-otp" placeholder="输入 6 位 Mock 验证码 (482910)" maxlength="6" style="flex:1;padding:9px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:#0d101b;color:#fff;font-family:monospace">
          <button type="button" id="lp-demo-pg-verify" style="padding:9px 16px;border-radius:10px;border:none;background:#22c55e;color:#052e16;font-weight:700;cursor:pointer">确认验证</button>
        </div>
      </div>`;
      document.body.appendChild(wrap);

      const msgEl = wrap.querySelector('#lp-demo-pg-msg');
      wrap.querySelector('#lp-demo-pg-close').addEventListener('click', () => wrap.remove());
      wrap.querySelector('#lp-demo-pg-send').addEventListener('click', () => {
        msgEl.style.display = 'block';
        msgEl.style.background = 'rgba(245,158,11,0.15)';
        msgEl.style.color = '#fcd34d';
        msgEl.textContent = `[DEV Mock ${d.policy.channel}] 验证码已发送：482910（点击确认验证完成绑定）`;
        wrap.querySelector('#lp-demo-pg-otp').value = '482910';
      });
      wrap.querySelector('#lp-demo-pg-verify').addEventListener('click', () => {
        const otp = String(wrap.querySelector('#lp-demo-pg-otp').value || '').trim();
        const num = String(wrap.querySelector('#lp-demo-pg-num').value || '').replace(/\D/g, '');
        if (otp !== '482910' || num.length < 8) {
          msgEl.style.display = 'block';
          msgEl.style.background = 'rgba(239,68,68,0.18)';
          msgEl.style.color = '#fca5a5';
          msgEl.textContent = '请先点击发码并输入 6 位验证码 482910。';
          return;
        }
        const cur = loadData();
        cur.playerPhoneVerified = true;
        cur.playerPhoneMasked = `+66****${num.slice(-4)}`;
        saveData(cur);
        wrap.remove();
        syncBanner();
      });
    }

    function syncBanner() {
      const playerRoot = document.getElementById('player-app');
      if (!playerRoot) return;
      const existing = document.getElementById('lp-demo-phone-gate-banner');
      const d = loadData();
      if (!d.policy.phoneGateEnabled) {
        if (existing) existing.remove();
        return;
      }
      const el = existing || document.createElement('div');
      el.id = 'lp-demo-phone-gate-banner';
      if (d.playerPhoneVerified) {
        el.style.cssText = 'max-width:1280px;margin:8px auto 0;padding:8px 14px;border-radius:10px;background:rgba(34,197,94,0.14);border:1px solid rgba(34,197,94,0.4);color:#86efac;font-size:12px;display:flex;justify-content:space-between;align-items:center;gap:10px';
        el.innerHTML = `<span>✅ 手机号已核验（${d.playerPhoneMasked} · ${d.policy.channel}）· 已解锁全部充值/抽包/折现功能</span><button type="button" id="lp-demo-pg-reopen" style="background:rgba(255,255,255,0.12);color:#fff;border:none;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:12px">二次验证演练</button>`;
      } else {
        el.style.cssText = 'max-width:1280px;margin:8px auto 0;padding:10px 14px;border-radius:10px;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.5);color:#fde68a;font-size:13px;display:flex;justify-content:space-between;align-items:center;gap:10px';
        el.innerHTML = `<span>🛡️ <strong>Luka 级防刷门禁已开启</strong>：完成一次性手机号绑定（Mock ${d.policy.channel}）后即可充值、抽包与领取奖励。</span><button type="button" id="lp-demo-pg-open" style="background:#f59e0b;color:#111;border:none;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer;font-size:12px">立即验证手机号</button>`;
      }
      if (!existing) {
        const mainEl = playerRoot.querySelector('main') || playerRoot;
        mainEl.prepend(el);
      }
      const btn = el.querySelector('#lp-demo-pg-open') || el.querySelector('#lp-demo-pg-reopen');
      if (btn) btn.addEventListener('click', openModal);
    }

    return { syncBanner, openModal };
  })();
})();

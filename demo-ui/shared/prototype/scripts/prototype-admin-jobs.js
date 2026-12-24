// S8.1 + S8.2 + S8.3 Admin Prototype — Split into 2 Clean Focused Menus:
// 1) ops-oracle: 「五源行情与比价」(3-Tier Cutover Mode Banner + Unified SKU Mapping & Pricing/Adjudication Table + 5-Source Evidence Modal)
// 2) ops-jobs:   「后台任务调度」(Managed Business Jobs Table w/ Prominent Cutover Mode + Separate Core Read-Only Workers Table)
// Strictly follows Admin UX rules: Default Read-Only · Modal-Only Editing · Mandatory Secondary Confirm · Zero DB Table Names
window.PV_ADMIN_JOBS = (function () {
  'use strict';

  const CUTOVER_MODES = {
    ALERT_ONLY: {
      code: 'ALERT_ONLY',
      label: '档位 1 · 仅监测告警',
      shortLabel: '仅监测告警',
      badge: 'green',
      accent: '#16A34A',
      softBg: '#F0FDF4',
      recommended: '推荐上线初期',
      autoFmv: '否',
      autoRebalance: '否',
      autoHalt: '否（仅发风险告警）',
      summary: '夜间仅比对五源行情并生成风险告警，绝不自动改 FMV、绝不自动停包、绝不改动 1 亿票权。',
      whenToUse: '刚接通行情源、需要观察 3~7 天数据准确度时使用，彻底避免脏数据夜间误伤线上卡包。'
    },
    GUARD_HALT_ONLY: {
      code: 'GUARD_HALT_ONLY',
      label: '档位 2 · 仅异常止损硬停',
      shortLabel: '仅异常止损硬停',
      badge: 'amber',
      accent: '#D97706',
      softBg: '#FFFBEB',
      recommended: '推荐人控稳态',
      autoFmv: '否',
      autoRebalance: '否',
      autoHalt: '是（立即硬停相关卡包，废止 30s 宽限）',
      summary: '平时绝不自动改 FMV、绝不重发卡包、绝不动 1 亿票权；仅在单卡暴跌（<=70% 前价或 <=60% 3日峰值）或先挂后采暴涨（>=130% 前价或 >=150% 3日谷值）时自动刹车硬停卡包，等白天运营核查后人工重上。',
      whenToUse: '希望卡包价格与票权完全由运营人工把控，同时夜间防止单卡暴跌被套利薅羊毛时使用。'
    },
    FULL_AUTO: {
      code: 'FULL_AUTO',
      label: '档位 3 · 全自动夜间切版',
      shortLabel: '全自动夜间切版',
      badge: 'red',
      accent: '#DC2626',
      softBg: '#FEF2F2',
      recommended: '行情稳定后按需开启',
      autoFmv: '是（仅自动同步卡；手工锁价卡永不改价）',
      autoRebalance: '是（超死区且必过 >=5.5% 毛利才平滑切新版；无解则告警不发坏池）',
      autoHalt: '是（暴跌/先挂暴涨立即硬停，绝不自动复活硬停包）',
      summary: '异常自动熔断停池 + 正常波动超死区时自动更新同步卡 FMV 并重算 1 亿票权平滑发布新版（旧版享 30s 无缝宽限）。',
      whenToUse: '仅建议在五源行情连续稳定运行 1~2 周、确认零脏数据后再经二次确认开启。'
    }
  };

  const CUTOVER_POLICY = {
    mode: 'ALERT_ONLY',
    deadbandPct: 3,
    updatedAt: '2026-12-23 20:10',
    updatedBy: '管理员-A'
  };

  const SOURCE_STATUS = [
    { code: 'YUYUTEI', name: 'Yuyu-tei（日裸）', mode: 'MOCK_REPLAY', authorized: true },
    { code: 'SNKRDUNK', name: 'SNKRDUNK（日评）', mode: 'MOCK_REPLAY', authorized: true },
    { code: 'RENAISS', name: 'Renaiss（英海贼）', mode: 'MOCK_REPLAY', authorized: true },
    { code: 'PRICECHARTING', name: 'PriceCharting（通用）', mode: 'MOCK_REPLAY', authorized: true },
    { code: 'COLLECTR', name: 'Collectr（通用）', mode: 'MOCK_REPLAY', authorized: true }
  ];

  // Unified SKU Oracle Mapping + Current FMV + Latest Adjudication Result + 5-Source Evidence Details
  const ORACLE_SKU_ROWS = [
    {
      id: 'MAP-01',
      skuCode: 'PKM-JP-PSA10-UMBREON',
      skuName: '月亮伊布 VMAX PSA10（日版）',
      meta: '评级卡 · JA · PSA 10 Standard',
      pricingMode: 'ORACLE_SYNC',
      source: 'SNKRDUNK',
      extKey: 'SW---871034',
      enabled: true,
      currentFmvUsd: '$1,080.00',
      latestRefUsd: '$1,100.00',
      deltaText: '+1.9%（正常波动）',
      deltaTone: 'green',
      adjudicationStatus: 'SELECTED',
      adjudicationNote: 'SNKRDUNK 命中（4 条在售取最低）',
      observedAt: '2026-12-23 00:10',
      evidence: [
        { source: 'SNKRDUNK', raw: 'JPY 165,000', usd: '$1,100.00', detail: '有货 · 4 条在售 · PSA 10 Standard', status: 'SELECTED', reason: '日版评级主源命中（>=2 条在售取最低）' },
        { source: 'PRICECHARTING', raw: 'USD 1,060.00', usd: '$1,060.00', detail: '有货 · PSA 10 Standard', status: 'REJECTED', reason: '日版评级主源已命中，兜底源备查' }
      ]
    },
    {
      id: 'MAP-02',
      skuCode: 'OP-EN-OP05-119-BGS10B',
      skuName: '路飞漫画卡 BGS 10 黑标（英）',
      meta: '评级卡 · EN · BGS 10 Black',
      pricingMode: 'MANUAL_APPROVED',
      source: 'RENAISS',
      extKey: '358f1899-98aa-4940-add9-bfe47d0b013a',
      enabled: true,
      currentFmvUsd: '$5,000.00',
      latestRefUsd: '$4,800.00',
      deltaText: '-4.0%（手工锁价不覆盖）',
      deltaTone: 'amber',
      adjudicationStatus: 'IGNORED_MANUAL',
      adjudicationNote: 'Collectr 黑标参考（手工锁价仅留证防暴跌）',
      observedAt: '2026-12-23 00:25',
      evidence: [
        { source: 'RENAISS', raw: 'USD 2,400.00', usd: '$2,400.00', detail: '有货 · BGS 10 Gold', status: 'REJECTED', reason: '标型不匹配（黑标绝不匹配金标）' },
        { source: 'PRICECHARTING', raw: 'USD 4,500.00', usd: '$4,500.00', detail: '有货 · BGS 10 Black', status: 'REJECTED', reason: '兜底双源比价低于 Collectr' },
        { source: 'COLLECTR', raw: 'USD 4,800.00', usd: '$4,800.00', detail: '有货 · BGS 10 Black', status: 'IGNORED_MANUAL', reason: '手工锁价卡不覆写 FMV（仅留证参与暴跌评估）' }
      ]
    },
    {
      id: 'MAP-03',
      skuCode: 'PKM-JP-SV2A-025',
      skuName: '皮卡丘 AR（日版裸卡）',
      meta: '裸卡 · JA · Raw A',
      pricingMode: 'ORACLE_SYNC',
      source: 'YUYUTEI',
      extKey: 'sv2a/173',
      enabled: true,
      currentFmvUsd: '$26.00',
      latestRefUsd: '$16.53',
      deltaText: '-36.4%（触发暴跌风控线！）',
      deltaTone: 'red',
      adjudicationStatus: 'SELECTED',
      adjudicationNote: 'Yuyu-tei 有货命中 · 已触发暴跌监测告警',
      observedAt: '2026-12-23 00:05',
      evidence: [
        { source: 'YUYUTEI', raw: 'JPY 2,480', usd: '$16.53', detail: '有货 · 品相 A', status: 'SELECTED', reason: '日版裸卡主源有货命中' },
        { source: 'PRICECHARTING', raw: 'USD 17.50', usd: '$17.50', detail: '有货 · Raw', status: 'REJECTED', reason: '日版裸卡主源已命中' }
      ]
    }
  ];

  // Managed Business Batch Jobs (Editable via Modal + Secondary Confirm)
  const BUSINESS_JOBS = [
    { code: 'oracle_cutover', category: '行情策略与切版', name: '策略 A 夜间风控与切版任务', desc: '按选定安全档位执行暴跌/暴涨止损与正常波动策略 A 切版', enabled: false, mode: 'DAILY_TIME', hhmm: '01:00', intervalMin: 60, tz: 'Asia/Bangkok', lastStatus: 'IDLE', lastAt: '尚未运行', durationMs: 0, nextAt: '已暂停', isCutover: true },
    { code: 'oracle_yuyutei', category: '五源抓价', name: '五源抓价 · Yuyu-tei（日版裸卡）', desc: '日版裸卡优先源（校验库存，零库存判无货）', enabled: false, mode: 'DAILY_TIME', hhmm: '00:05', intervalMin: 60, tz: 'Asia/Bangkok', lastStatus: 'IDLE', lastAt: '尚未运行', durationMs: 0, nextAt: '已暂停' },
    { code: 'oracle_snkrdunk', category: '五源抓价', name: '五源抓价 · SNKRDUNK（日版评级）', desc: '日版评级卡优先源（同机构/分/标型至少 2 条在售取低）', enabled: false, mode: 'DAILY_TIME', hhmm: '00:10', intervalMin: 60, tz: 'Asia/Bangkok', lastStatus: 'IDLE', lastAt: '尚未运行', durationMs: 0, nextAt: '已暂停' },
    { code: 'oracle_renaiss', category: '五源抓价', name: '五源抓价 · Renaiss（英文海贼王）', desc: '英文海贼王优先源（裸卡 Raw A→D 顺延，评级严校标型）', enabled: false, mode: 'DAILY_TIME', hhmm: '00:15', intervalMin: 60, tz: 'Asia/Bangkok', lastStatus: 'SUCCEEDED', lastAt: '2026-12-23 00:15', durationMs: 420, nextAt: '已暂停' },
    { code: 'oracle_pc', category: '五源抓价', name: '五源抓价 · PriceCharting（英宝可梦/兜底）', desc: '英文宝可梦主源与兜底源（与 Collectr 取高，同价选本源）', enabled: true, mode: 'DAILY_TIME', hhmm: '00:20', intervalMin: 60, tz: 'Asia/Bangkok', lastStatus: 'SUCCEEDED', lastAt: '2026-12-23 00:20', durationMs: 680, nextAt: '2026-12-24 00:20' },
    { code: 'oracle_collectr', category: '五源抓价', name: '五源抓价 · Collectr（英宝可梦/兜底）', desc: '英文宝可梦主源与兜底源（与 PriceCharting 并行比价取高）', enabled: true, mode: 'DAILY_TIME', hhmm: '00:25', intervalMin: 60, tz: 'Asia/Bangkok', lastStatus: 'SUCCEEDED', lastAt: '2026-12-23 00:25', durationMs: 510, nextAt: '2026-12-24 00:25' },
    { code: 'rpt_backfill', category: '经营宽表', name: '经营损益宽表增量回补', desc: '安全补齐未计入小时统计宽表的历史事件（幂等防双算）', enabled: true, mode: 'DAILY_TIME', hhmm: '02:00', intervalMin: 180, tz: 'Asia/Bangkok', lastStatus: 'SUCCEEDED', lastAt: '2026-12-23 02:00', durationMs: 215, nextAt: '2026-12-24 02:00' }
  ];

  // Separate Core Read-Only Workers Table (Strictly Zero Edit / Stop Controls)
  const CORE_WORKERS = [
    { code: 'core_event_bus', name: '异步事件投递与 3 次自动重试', domain: '事件总线', desc: '常驻拉取业务事件并执行退避重试与死信隔离', status: 'HEALTHY', metrics: '待投递 0 · 退避等待 0 · 死信 0', heartbeat: '刚刚 (2 秒前)' },
    { code: 'core_ship_sweep', name: '发货运费 30 分钟超时清扫', domain: '履约发货', desc: '自动核查超期未付运费包裹并释放锁定藏品', status: 'HEALTHY', metrics: '待付运费包裹 1', heartbeat: '14 秒前' },
    { code: 'core_nats_pay', name: '支付与代付独立回执消费', domain: '资金通道', desc: '拉取第三方充值与代付回执并入账（与行情队列物理隔离）', status: 'HEALTHY', metrics: '队列在线 · 近 24h 入账 12 笔', heartbeat: '刚刚 (1 秒前)' },
    { code: 'core_media_gc', name: '临时孤儿媒体定期清理', domain: '媒体存储', desc: '按小时清理未转正的临时上传图片释放空间', status: 'HEALTHY', metrics: '待清理临时文件 0', heartbeat: '18 分钟前' }
  ];

  const RUN_HISTORY = [
    { runNo: 'JOB202612230025A1', jobCode: 'oracle_collectr', trigger: '定时调度', status: 'SUCCEEDED', durationMs: 510, at: '2026-12-23 00:25', note: '采集 12 张单卡 · 有效 12' },
    { runNo: 'JOB202612230020B4', jobCode: 'oracle_pc', trigger: '定时调度', status: 'SUCCEEDED', durationMs: 680, at: '2026-12-23 00:20', note: '采集 12 张单卡 · 有效 12' },
    { runNo: 'JOB202612230015C9', jobCode: 'oracle_renaiss', trigger: '手动触发', status: 'SUCCEEDED', durationMs: 420, at: '2026-12-23 00:15', note: '采集 4 张英文海贼王 · 有效 4' }
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function badgeHtml(st, text) {
    const map = {
      HEALTHY: 'green', SUCCEEDED: 'green', SELECTED: 'green', green: 'green',
      amber: 'amber', IGNORED_MANUAL: 'amber', MOCK_REPLAY: 'amber',
      FAILED: 'red', REJECTED: 'red', red: 'red',
      IDLE: 'gray', gray: 'gray', blue: 'blue'
    };
    return `<span class="l-badge ${map[st] || 'gray'}">${esc(text || st)}</span>`;
  }

  const SOURCE_COLORS = {
    RESOLVED: '#171717',
    YUYUTEI: '#2563EB',
    SNKRDUNK: '#7C3AED',
    RENAISS: '#0891B2',
    PRICECHARTING: '#D97706',
    COLLECTR: '#059669'
  };
  const FALLBACK_PALETTE = ['#DB2777', '#4F46E5', '#EA580C', '#0D9488', '#65A30D'];
  function colorForSource(code) {
    if (SOURCE_COLORS[code]) return SOURCE_COLORS[code];
    let h = 0;
    for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0;
    return FALLBACK_PALETTE[h % FALLBACK_PALETTE.length];
  }

  // Generate deterministic 14-day synthetic daily multi-source history per demo SKU
  function buildDemoHistory(row) {
    const baseUsd = Number(String(row.currentFmvUsd || '$100').replace(/[^0-9.]/g, '')) || 100;
    const days = [];
    const logs = [];
    const anchor = new Date('2026-12-23T00:00:00Z');
    const isUmbreon = row.id === 'MAP-01';
    const isLuffy = row.id === 'MAP-02';
    const sources = isUmbreon
      ? ['SNKRDUNK', 'PRICECHARTING', 'COLLECTR']
      : isLuffy
      ? ['RENAISS', 'PRICECHARTING', 'COLLECTR']
      : ['YUYUTEI', 'PRICECHARTING'];

    for (let offset = 13; offset >= 0; offset--) {
      const d = new Date(anchor.getTime() - offset * 86400000);
      const dayStr = d.toISOString().slice(0, 10);
      const wave = Math.sin((13 - offset) * 0.55) * 0.025;
      // Pikachu AR drops sharply on last 2 days to demonstrate crash detection visually
      const crashFactor = (!isUmbreon && !isLuffy && offset <= 1) ? (offset === 0 ? -0.364 : -0.22) : 0;
      const dayRes = Number((baseUsd * (1 + wave + crashFactor)).toFixed(2));
      const perSrc = {};
      sources.forEach(function (src, sIdx) {
        let mult = 1 + (sIdx === 0 ? 0 : sIdx === 1 ? -0.032 : 0.024);
        if (isLuffy && src === 'RENAISS') mult = 0.48; // Gold label outlier rejected!
        const p = Number((dayRes * mult).toFixed(2));
        perSrc[src] = p;
        const isWinner = (isUmbreon && src === 'SNKRDUNK') || (!isUmbreon && !isLuffy && src === 'YUYUTEI') || (isLuffy && src === 'COLLECTR');
        const status = (isLuffy && src === 'RENAISS') ? 'REJECTED' : isWinner ? (row.pricingMode === 'MANUAL_APPROVED' ? 'IGNORED_MANUAL' : 'SELECTED') : 'REJECTED';
        const reason = (isLuffy && src === 'RENAISS')
          ? '标型不匹配（黑标绝不匹配金标）'
          : isWinner
          ? (row.pricingMode === 'MANUAL_APPROVED' ? '手工锁价卡仅留证不覆写 FMV' : '主源/规则命中采用')
          : '已被更优来源取代';
        const isJpy = src === 'YUYUTEI' || src === 'SNKRDUNK';
        logs.push({
          id: `${row.id}-${dayStr}-${src}`,
          day: dayStr,
          at: `${dayStr} 00:${String(5 + sIdx * 5).padStart(2, '0')}:12`,
          source: src,
          raw: isJpy ? `JPY ${Math.round(p * 150).toLocaleString()}` : `USD ${p.toFixed(2)}`,
          usd: p,
          detail: isJpy ? '有货 · 4 条在售' : '有货 · 精确档位',
          status: status,
          reason: reason
        });
      });
      days.push({ day: dayStr, resolved: dayRes, bySource: perSrc });
    }
    logs.sort(function (a, b) { return b.at.localeCompare(a.at); });
    return { baseUsd: baseUsd, sources: sources, days: days, logs: logs };
  }

  function renderHistoryChartSVG(days, activeSources, baseUsd, selectedDay) {
    if (!days.length) return '<div style="padding:24px;text-align:center;color:#737373;font-size:13px">该日期范围内暂无历史抓价数据</div>';
    const W = 680, H = 220, padL = 58, padR = 20, padT = 18, padB = 30;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const vals = [baseUsd];
    days.forEach(function (d) {
      vals.push(d.resolved);
      activeSources.forEach(function (s) { if (d.bySource[s] != null) vals.push(d.bySource[s]); });
    });
    let minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
    if (maxV - minV < 1) { minV = Math.max(0, minV - 2); maxV = maxV + 2; }
    const padV = (maxV - minV) * 0.12;
    minV = Math.max(0, minV - padV); maxV = maxV + padV;
    const xAt = function (i) { return days.length === 1 ? padL + plotW / 2 : padL + (i / (days.length - 1)) * plotW; };
    const yAt = function (v) { return padT + plotH - ((v - minV) / (maxV - minV)) * plotH; };

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map(function (t) {
      const v = minV + (maxV - minV) * t;
      const y = yAt(v);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E5E5E5" stroke-dasharray="2,3"/>
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#737373">$${v >= 100 ? Math.round(v) : v.toFixed(1)}</text>`;
    }).join('');

    const fmvY = yAt(baseUsd);
    const fmvLine = `<line x1="${padL}" y1="${fmvY.toFixed(1)}" x2="${W - padR}" y2="${fmvY.toFixed(1)}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="5,4"/>
      <text x="${W - padR - 4}" y="${(fmvY - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">当前 FMV $${baseUsd.toFixed(2)}</text>`;

    const srcLines = activeSources.map(function (src) {
      const pts = days.map(function (d, i) {
        return d.bySource[src] != null ? `${xAt(i).toFixed(1)},${yAt(d.bySource[src]).toFixed(1)}` : null;
      }).filter(Boolean).join(' ');
      return `<polyline fill="none" stroke="${colorForSource(src)}" stroke-width="1.6" stroke-dasharray="4,3" opacity="0.85" points="${pts}"/>`;
    }).join('');

    const resPts = days.map(function (d, i) { return `${xAt(i).toFixed(1)},${yAt(d.resolved).toFixed(1)}`; }).join(' ');
    const dots = days.map(function (d, i) {
      const x = xAt(i), y = yAt(d.resolved);
      const isSel = selectedDay === d.day;
      const showLbl = days.length <= 8 || i % 2 === 0 || i === days.length - 1;
      return `${showLbl ? `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#737373">${d.day.slice(5)}</text>` : ''}
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isSel ? 5.5 : 3.5}" fill="${isSel ? '#2563EB' : '#171717'}" stroke="#fff" stroke-width="1.5" style="cursor:pointer" data-jday="${d.day}"/>`;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;background:#FAFAFA;border:1px solid #E5E5E5;border-radius:8px">
      ${yTicks}${fmvLine}${srcLines}
      <polyline fill="none" stroke="#171717" stroke-width="2.6" points="${resPts}"/>
      ${dots}
    </svg>`;
  }

  // Prominent Cutover Safety Mode Banner shared on BOTH pages so operator always notices active mode immediately
  function renderModeSpotlight(compact) {
    const cur = CUTOVER_MODES[CUTOVER_POLICY.mode];
    const modeKeys = ['ALERT_ONLY', 'GUARD_HALT_ONLY', 'FULL_AUTO'];
    return `
      <section class="luka-card" style="padding:16px;margin-bottom:16px;border:1px solid ${cur.accent};border-left:5px solid ${cur.accent};background:${cur.softBg}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div style="max-width:820px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="font-size:15px;color:#171717">夜间行情与策略 A 安全档位</strong>
              ${badgeHtml(cur.badge, '当前生效：' + cur.label)}
              ${CUTOVER_POLICY.mode === 'FULL_AUTO' ? `<span class="l-badge red">波动死区：${CUTOVER_POLICY.deadbandPct}%</span>` : '<span class="l-badge gray">夜间绝不自动改 FMV / 不调 1 亿票权</span>'}
            </div>
            <p style="margin:6px 0 0;font-size:13px;color:#262626;line-height:1.5">${esc(cur.summary)}</p>
            <div style="margin-top:4px;font-size:12px;color:#525252">
              最近调整：${esc(CUTOVER_POLICY.updatedBy)} · ${esc(CUTOVER_POLICY.updatedAt)}
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="luka-btn" data-jact="toggle-mode-guide">${compact ? '查看 3 档详细区别' : '3 档说明'}</button>
            <button type="button" class="luka-btn primary" data-jact="open-mode-modal">切换运行档位</button>
          </div>
        </div>

        ${!compact ? `
          <div style="margin-top:12px;background:#fff;border-radius:8px;border:1px solid #E5E5E5;overflow-x:auto">
            <table class="luka-table" style="font-size:12.5px;margin:0">
              <thead>
                <tr>
                  <th style="width:190px">运行档位</th>
                  <th style="width:150px">自动改 FMV？</th>
                  <th style="width:210px">正常波动调 1 亿票权？</th>
                  <th style="width:210px">暴跌 / 先挂暴涨处理</th>
                  <th>适用阶段</th>
                </tr>
              </thead>
              <tbody>
                ${modeKeys.map(function (k) {
                  const m = CUTOVER_MODES[k];
                  const isCur = k === CUTOVER_POLICY.mode;
                  return `<tr style="${isCur ? 'background:#F8FAFC;font-weight:500' : ''}">
                    <td>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${badgeHtml(m.badge, m.label)}${isCur ? '<span class="l-badge blue">当前</span>' : ''}</div>
                      <div style="font-size:11px;color:#737373;margin-top:2px">${esc(m.recommended)}</div>
                    </td>
                    <td>${esc(m.autoFmv)}</td>
                    <td>${esc(m.autoRebalance)}</td>
                    <td>${esc(m.autoHalt)}</td>
                    <td style="color:#525252">${esc(m.whenToUse)}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>` : ''}
      </section>`;
  }

  // ==================== PAGE 1: 「五源行情与比价」 (ops-oracle) ====================
  function renderOraclePage(state) {
    const srcFilter = state.oracleSrcFilter || 'ALL';
    const q = (state.oracleQuery || '').trim().toLowerCase();
    const filtered = ORACLE_SKU_ROWS.filter(function (r) {
      if (srcFilter !== 'ALL' && r.source !== srcFilter) return false;
      if (q && !(r.skuCode.toLowerCase().includes(q) || r.skuName.toLowerCase().includes(q) || r.extKey.toLowerCase().includes(q))) return false;
      return true;
    });

    return `
      <div>
        <div class="luka-page-head">
          <div>
            <h1>外部行情与比价</h1>
            <p>集中管理商品外部行情源映射、对比当前站点 FMV 与各渠道最新参考价及裁决结论。</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="luka-btn" data-goto="ops-jobs">前往后台任务调度 →</button>
            <button type="button" class="luka-btn primary" data-jact="open-map-modal">+ 新增商品映射</button>
          </div>
        </div>

        ${state.opsToast ? `<div class="luka-card" style="padding:10px 14px;margin-bottom:12px;border-color:#16A34A;background:#F0FDF4;color:#166534;font-size:13px">${esc(state.opsToast)}</div>` : ''}

        ${renderModeSpotlight(!state.oracleGuideOpen)}

        <section class="luka-card" style="padding:14px 16px;margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <strong style="font-size:14px">五源采集通道状态（独立行情队列，与支付回执物理隔离）</strong>
            <span class="l-badge blue">专用行情流在线</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px">
            ${SOURCE_STATUS.map(function (s) {
              return `<div style="border:1px solid #E5E5E5;border-radius:8px;padding:8px 10px;background:#FAFAFA;display:flex;justify-content:space-between;align-items:center;gap:6px">
                <div>
                  <div style="font-weight:600;font-size:12.5px">${esc(s.name)}</div>
                  <div style="font-size:11px;color:#737373">${s.authorized ? '允许采集' : '未授权（零请求）'}</div>
                </div>
                ${badgeHtml(s.mode, s.mode === 'MOCK_REPLAY' ? '样本回放' : s.mode)}
              </div>`;
            }).join('')}
          </div>
        </section>

        <section class="luka-card" style="padding:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">
            <div>
              <h2 style="margin:0;font-size:15px">商品映射与五源比价列表（默认只读）</h2>
              <p style="margin:3px 0 0;font-size:12px;color:#737373">同商品同源恒定唯一；原封盒与标品自动豁免不入列。点击「比价明细」可核对 5 家原始报价与淘汰原因。</p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <select class="luka-scope-select" data-jfilter="src">
                <option value="ALL" ${srcFilter === 'ALL' ? 'selected' : ''}>全部行情源</option>
                ${['YUYUTEI', 'SNKRDUNK', 'RENAISS', 'PRICECHARTING', 'COLLECTR'].map(function (c) {
                  return `<option value="${c}" ${srcFilter === c ? 'selected' : ''}>${c}</option>`;
                }).join('')}
              </select>
              <input class="luka-scope-select" style="width:210px" placeholder="搜索 SKU / 卡名 / 外部标识" value="${esc(state.oracleQuery || '')}" data-jfilter="q">
            </div>
          </div>

          <div style="overflow-x:auto">
            <table class="luka-table">
              <thead>
                <tr>
                  <th>商品 SKU</th>
                  <th>主映射源与外部标识</th>
                  <th>当前生效 FMV</th>
                  <th>最新五源参考价 / 涨跌</th>
                  <th>本轮比价结论</th>
                  <th style="text-align:right">操作</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.length === 0 ? '<tr><td colspan="6" style="text-align:center;color:#737373;padding:24px">无匹配的商品映射记录</td></tr>' : filtered.map(function (r) {
                  return `<tr>
                    <td>
                      <div style="font-weight:600">${esc(r.skuName)}</div>
                      <div style="font-size:12px;color:#737373">${esc(r.skuCode)} · ${esc(r.meta)}</div>
                      <div style="margin-top:3px">${r.pricingMode === 'MANUAL_APPROVED' ? '<span class="l-badge amber">手工锁价</span>' : '<span class="l-badge blue">自动同步卡</span>'}</div>
                    </td>
                    <td>
                      <span class="l-badge blue">${esc(r.source)}</span>
                      <div style="font-family:monospace;font-size:12px;margin-top:3px">${esc(r.extKey)}</div>
                    </td>
                    <td style="font-weight:600">${esc(r.currentFmvUsd)}</td>
                    <td>
                      <div style="font-weight:600">${esc(r.latestRefUsd)}</div>
                      <div style="margin-top:3px">${badgeHtml(r.deltaTone, r.deltaText)}</div>
                    </td>
                    <td>
                      ${badgeHtml(r.adjudicationStatus, r.adjudicationStatus === 'SELECTED' ? '采用参考价' : '手工锁价留证')}
                      <div style="font-size:11.5px;color:#525252;margin-top:3px">${esc(r.adjudicationNote)}</div>
                      <div style="font-size:11px;color:#737373">${esc(r.observedAt)}</div>
                    </td>
                    <td style="text-align:right;white-space:nowrap">
                      <button type="button" class="luka-btn primary" data-jact="view-history" data-jid="${esc(r.id)}">历史行情</button>
                      <button type="button" class="luka-btn" data-jact="view-evidence" data-jid="${esc(r.id)}">比价明细</button>
                      <button type="button" class="luka-btn" data-jact="edit-map" data-jid="${esc(r.id)}">编辑映射</button>
                      <button type="button" class="luka-btn" style="color:#B91C1C" data-jact="del-map" data-jid="${esc(r.id)}">移除</button>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>

        ${renderModal(state)}
        ${renderConfirm(state)}
      </div>`;
  }

  // ==================== PAGE 2: 「后台任务调度」 (ops-jobs) ====================
  function renderJobsPage(state) {
    const curMode = CUTOVER_MODES[CUTOVER_POLICY.mode];
    return `
      <div>
        <div class="luka-page-head">
          <div>
            <h1>后台任务调度</h1>
            <p>业务批处理任务支持受控调时、启停与手动触发；核心底座进程单独展示，仅只读监控防误伤。</p>
          </div>
          <button type="button" class="luka-btn" data-goto="ops-oracle">前往外部行情与比价 →</button>
        </div>

        ${state.opsToast ? `<div class="luka-card" style="padding:10px 14px;margin-bottom:12px;border-color:#16A34A;background:#F0FDF4;color:#166534;font-size:13px">${esc(state.opsToast)}</div>` : ''}

        ${renderModeSpotlight(!state.jobsGuideOpen)}

        <!-- 列表 1：可修改、可触发的业务批处理任务 -->
        <section class="luka-card" style="padding:16px;margin-bottom:18px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
            <div>
              <h2 style="margin:0;font-size:15px">一、业务批处理任务列表（可调时 / 启停 / 手动执行）</h2>
              <p style="margin:4px 0 0;font-size:12px;color:#737373">所有修改均走弹窗编辑 + 二次确认 + 操作审计；抓价间隔强制 >= 60 分钟防止误配打穿三方接口。</p>
            </div>
            <span class="l-badge blue">受控管理 · 共 ${BUSINESS_JOBS.length} 项</span>
          </div>
          <div style="overflow-x:auto">
            <table class="luka-table">
              <thead>
                <tr>
                  <th>分组 / 任务名称</th>
                  <th>自动调度</th>
                  <th>执行计划</th>
                  <th>最近运行</th>
                  <th>下次预计运行</th>
                  <th style="text-align:right">操作</th>
                </tr>
              </thead>
              <tbody>
                ${BUSINESS_JOBS.map(function (j) {
                  const sched = j.mode === 'DAILY_TIME' ? `每日 ${j.hhmm} (${j.tz})` : `每 ${j.intervalMin} 分钟 (${j.tz})`;
                  return `<tr style="${j.isCutover ? 'background:' + curMode.softBg : ''}">
                    <td>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <span class="l-badge gray">${esc(j.category)}</span>
                        <strong>${esc(j.name)}</strong>
                        ${j.isCutover ? badgeHtml(curMode.badge, '当前：' + curMode.label) : ''}
                      </div>
                      <div style="font-size:12px;color:#525252;margin-top:3px">${esc(j.desc)}</div>
                    </td>
                    <td>${j.enabled ? '<span class="l-badge green">已启用</span>' : '<span class="l-badge gray">已暂停</span>'}</td>
                    <td style="font-size:13px">${esc(sched)}</td>
                    <td>
                      <div style="display:flex;align-items:center;gap:6px">
                        ${badgeHtml(j.lastStatus, j.lastStatus === 'SUCCEEDED' ? '成功' : '待运行')}
                        ${j.durationMs ? `<span style="font-size:12px;color:#737373">${j.durationMs}ms</span>` : ''}
                      </div>
                      <div style="font-size:11px;color:#737373;margin-top:2px">${esc(j.lastAt)}</div>
                    </td>
                    <td style="font-size:12px">${esc(j.enabled ? j.nextAt : '—')}</td>
                    <td style="text-align:right;white-space:nowrap">
                      ${j.isCutover ? '<button type="button" class="luka-btn" data-jact="open-mode-modal">切换档位</button> ' : ''}
                      <button type="button" class="luka-btn" data-jact="edit-job" data-jcode="${esc(j.code)}">编辑排程</button>
                      <button type="button" class="luka-btn primary" data-jact="trigger-job" data-jcode="${esc(j.code)}">立即执行</button>
                      <button type="button" class="luka-btn" data-jact="view-runs" data-jcode="${esc(j.code)}">执行记录</button>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <!-- 列表 2：单独的核心底座只读健康列表 -->
        <section class="luka-card" style="padding:16px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
            <div>
              <h2 style="margin:0;font-size:15px">二、核心基础设施进程列表（严格只读 · 禁止停用或改频）</h2>
              <p style="margin:4px 0 0;font-size:12px;color:#737373">关系到资金入账、藏品解锁与异步事件一致性的底层守护进程，仅展示实时健康态与积压指标。</p>
            </div>
            <span class="l-badge gray">只读保护 · 共 ${CORE_WORKERS.length} 项</span>
          </div>
          <div style="overflow-x:auto">
            <table class="luka-table">
              <thead>
                <tr>
                  <th>所属域 / 进程名称</th>
                  <th>职责说明</th>
                  <th>运行状态</th>
                  <th>实时积压与健康指标</th>
                  <th>最近心跳</th>
                  <th style="text-align:right">管控权限</th>
                </tr>
              </thead>
              <tbody>
                ${CORE_WORKERS.map(function (w) {
                  return `<tr>
                    <td>
                      <span class="l-badge gray" style="margin-right:6px">${esc(w.domain)}</span>
                      <strong>${esc(w.name)}</strong>
                    </td>
                    <td style="font-size:12.5px;color:#525252">${esc(w.desc)}</td>
                    <td>${badgeHtml(w.status, '运行正常')}</td>
                    <td style="font-size:12.5px">${esc(w.metrics)}</td>
                    <td style="font-size:12px;color:#525252">${esc(w.heartbeat)}</td>
                    <td style="text-align:right"><span class="l-badge gray">仅只读监控</span></td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>

        ${renderModal(state)}
        ${renderConfirm(state)}
      </div>`;
  }

  function renderModal(state) {
    const m = state.jobModal;
    if (!m) return '';
    if (m.kind === 'mode') {
      const sel = m.draftMode || CUTOVER_POLICY.mode;
      const deadband = m.draftDeadband != null ? m.draftDeadband : CUTOVER_POLICY.deadbandPct;
      return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.45);display:grid;place-items:center;z-index:70;padding:16px">
        <div class="luka-card" style="width:100%;max-width:640px;padding:18px;background:#fff;display:grid;gap:14px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong style="font-size:15px">切换策略 A 夜间安全运行档位</strong>
            <button type="button" class="luka-btn" data-jact="close-modal">✕</button>
          </div>
          <div style="display:grid;gap:10px">
            ${['ALERT_ONLY', 'GUARD_HALT_ONLY', 'FULL_AUTO'].map(function (k) {
              const info = CUTOVER_MODES[k];
              const checked = sel === k;
              return `<label style="display:grid;gap:4px;padding:12px;border-radius:10px;cursor:pointer;border:${checked ? '2px solid ' + info.accent : '1px solid #E5E5E5'};background:${checked ? info.softBg : '#FAFAFA'}">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <input type="radio" name="cutoverMode" value="${k}" ${checked ? 'checked' : ''} data-jfield="mode">
                  <strong>${esc(info.label)}</strong>
                  ${badgeHtml(info.badge, info.recommended)}
                </div>
                <div style="font-size:12px;color:#404040;padding-left:22px;line-height:1.5">${esc(info.summary)}</div>
                <div style="font-size:11.5px;color:#525252;padding-left:22px">
                  改 FMV：<strong>${esc(info.autoFmv)}</strong> ｜ 调 1 亿票权：<strong>${esc(info.autoRebalance)}</strong>
                </div>
              </label>`;
            }).join('')}
          </div>
          ${sel === 'FULL_AUTO' ? `
            <div style="padding:10px 12px;border-radius:8px;background:#FEF3C7;border:1px solid #F59E0B;font-size:12px;color:#92400E">
              <strong>高注意提示：</strong>档位 3 会在夜间自动更新「自动同步卡」FMV 并在波动超过死区时重算 1 亿票权发布新版；手工锁价卡永不改价，暴跌/先挂暴涨硬停包永不自动复活。
            </div>
            <label style="display:grid;gap:4px;font-size:13px">
              <span>波动死区防抖阈值（低于此波动且毛利达标时不切新版）</span>
              <select class="luka-scope-select" data-jfield="deadband" style="width:240px">
                ${[1, 3, 5, 10].map(function (p) { return `<option value="${p}" ${Number(deadband) === p ? 'selected' : ''}>${p}%（波动 &lt; ${p}% 跳过切版）</option>`; }).join('')}
              </select>
            </label>` : ''}
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" class="luka-btn" data-jact="close-modal">取消</button>
            <button type="button" class="luka-btn primary" data-jact="confirm-mode">下一步：二次确认</button>
          </div>
        </div>
      </div>`;
    }
    if (m.kind === 'history') {
      const row = ORACLE_SKU_ROWS.find(function (x) { return x.id === m.id; });
      if (!row) return '';
      const hist = buildDemoHistory(row);
      const rangeDays = m.rangeDays || 7;
      let filteredDays = hist.days.slice(-rangeDays);
      if (m.rangeMode === 'custom' && m.fromDate && m.toDate) {
        filteredDays = hist.days.filter(function (d) { return d.day >= m.fromDate && d.day <= m.toDate; });
      }
      const hidden = m.hiddenSources || {};
      const activeSources = hist.sources.filter(function (s) { return !hidden[s]; });
      const activeDayObj = filteredDays.find(function (d) { return d.day === m.selectedDay; }) || filteredDays[filteredDays.length - 1];
      const daySet = {};
      filteredDays.forEach(function (d) { daySet[d.day] = true; });
      const logSrc = m.logSource || 'ALL';
      const filteredLogs = hist.logs.filter(function (l) {
        if (!daySet[l.day]) return false;
        if (logSrc !== 'ALL' && l.source !== logSrc) return false;
        return true;
      });
      const pageSize = 5;
      const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
      const curPage = Math.min(Math.max(1, m.page || 1), totalPages);
      const pageLogs = filteredLogs.slice((curPage - 1) * pageSize, curPage * pageSize);

      return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.5);display:grid;place-items:center;z-index:75;padding:16px">
        <div class="luka-card" style="width:100%;max-width:860px;max-height:90vh;overflow-y:auto;padding:18px;background:#fff;display:grid;gap:14px">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
            <div>
              <strong style="font-size:15.5px">SKU 历史行情曲线与抓价流水 · ${esc(row.skuName)}</strong>
              <div style="font-size:12px;color:#737373;margin-top:2px">
                ${esc(row.skuCode)} · 当前生效 FMV <strong>${esc(row.currentFmvUsd)}</strong> · 按天索引聚合查询（单次查询上限 <= 90 天防慢查询）
              </div>
            </div>
            <button type="button" class="luka-btn" data-jact="close-modal">✕</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 12px;border-radius:8px;background:#FAFAFA;border:1px solid #E5E5E5">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <button type="button" class="luka-btn ${m.rangeMode !== 'custom' && rangeDays === 7 ? 'primary' : ''}" data-jact="hist-range" data-jval="7">最近 7 天</button>
              <button type="button" class="luka-btn ${m.rangeMode !== 'custom' && rangeDays === 14 ? 'primary' : ''}" data-jact="hist-range" data-jval="14">最近 14 天</button>
              <span style="font-size:12px;color:#737373;margin-left:4px">自定义日期：</span>
              <input type="date" class="luka-scope-select" value="${esc(m.fromDate || filteredDays[0]?.day || '2026-12-17')}" data-jfield="fromDate">
              <span style="font-size:12px;color:#737373">至</span>
              <input type="date" class="luka-scope-select" value="${esc(m.toDate || filteredDays[filteredDays.length - 1]?.day || '2026-12-23')}" data-jfield="toDate">
            </div>
            <div style="display:flex;gap:6px;align-items:center">
              <button type="button" class="luka-btn" data-jact="hist-only-main">仅看裁决主线</button>
              <button type="button" class="luka-btn" data-jact="hist-all-src">多源对比</button>
            </div>
          </div>

          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;font-size:12px">
              <span style="display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;background:#171717;color:#fff;font-weight:600">
                <span style="width:12px;height:2.5px;background:#fff;display:inline-block"></span>每日裁决参考价（主线）
              </span>
              ${hist.sources.map(function (src) {
                const on = !hidden[src];
                return `<button type="button" data-jact="hist-toggle-src" data-jval="${esc(src)}" style="display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;cursor:pointer;border:1px solid ${on ? colorForSource(src) : '#D4D4D4'};background:${on ? '#fff' : '#F5F5F5'};color:${on ? '#171717' : '#A3A3A3'};font-size:12px">
                  <span style="width:10px;height:2px;border-top:2px dashed ${on ? colorForSource(src) : '#A3A3A3'};display:inline-block"></span>${esc(src)}
                </button>`;
              }).join('')}
              <span style="font-size:11px;color:#737373">（点击图例显隐单源 · 点击折线圆点查看当日各渠道价差）</span>
            </div>

            ${renderHistoryChartSVG(filteredDays, activeSources, hist.baseUsd, activeDayObj ? activeDayObj.day : '')}

            ${activeDayObj ? `
              <div style="margin-top:8px;padding:8px 12px;border-radius:8px;background:#F8FAFC;border:1px solid #E2E8F0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:12.5px">
                <div><strong>${esc(activeDayObj.day)}</strong> 当日裁决参考价：<strong style="color:#171717">$${activeDayObj.resolved.toFixed(2)}</strong></div>
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                  ${hist.sources.map(function (src) {
                    const p = activeDayObj.bySource[src];
                    return `<span style="color:#525252"><strong style="color:${colorForSource(src)}">${esc(src)}</strong>: $${p != null ? p.toFixed(2) : '—'}</span>`;
                  }).join('')}
                </div>
              </div>` : ''}
          </div>

          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">
              <strong style="font-size:14px">历史抓价流水（时间倒序分页 · 共 ${filteredLogs.length} 条）</strong>
              <select class="luka-scope-select" data-jfield="logSource">
                <option value="ALL" ${logSrc === 'ALL' ? 'selected' : ''}>全部来源平台</option>
                ${hist.sources.map(function (s) { return `<option value="${esc(s)}" ${logSrc === s ? 'selected' : ''}>${esc(s)}</option>`; }).join('')}
              </select>
            </div>
            <div style="overflow-x:auto">
              <table class="luka-table" style="font-size:12.5px">
                <thead>
                  <tr><th>抓价时间</th><th>来源平台</th><th>原币报价</th><th>折算美元</th><th>库存 / 档位</th><th>裁决结论与原因</th></tr>
                </thead>
                <tbody>
                  ${pageLogs.length === 0 ? '<tr><td colspan="6" style="text-align:center;color:#737373;padding:16px">无匹配记录</td></tr>' : pageLogs.map(function (l) {
                    return `<tr>
                      <td style="font-family:monospace;font-size:11.5px;white-space:nowrap">${esc(l.at)}</td>
                      <td><span class="l-badge blue">${esc(l.source)}</span></td>
                      <td style="font-family:monospace">${esc(l.raw)}</td>
                      <td style="font-weight:600">$${l.usd.toFixed(2)}</td>
                      <td style="font-size:12px">${esc(l.detail)}</td>
                      <td>${badgeHtml(l.status, l.status === 'SELECTED' ? '采用参考价' : l.status === 'IGNORED_MANUAL' ? '手工锁价留证' : '淘汰')}<span style="font-size:11.5px;color:#525252;margin-left:6px">${esc(l.reason)}</span></td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:12px;color:#525252">
              <span>第 ${curPage} / ${totalPages} 页（每页 ${pageSize} 条）</span>
              <div style="display:flex;gap:6px">
                <button type="button" class="luka-btn" data-jact="hist-page" data-jval="${curPage - 1}" ${curPage <= 1 ? 'disabled' : ''}>上一页</button>
                <button type="button" class="luka-btn" data-jact="hist-page" data-jval="${curPage + 1}" ${curPage >= totalPages ? 'disabled' : ''}>下一页</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    }
    if (m.kind === 'evidence') {
      const row = ORACLE_SKU_ROWS.find(function (x) { return x.id === m.id; });
      if (!row) return '';
      return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.45);display:grid;place-items:center;z-index:70;padding:16px">
        <div class="luka-card" style="width:100%;max-width:720px;padding:18px;background:#fff;display:grid;gap:12px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div>
              <strong style="font-size:15px">五源比价证据明细 · ${esc(row.skuName)}</strong>
              <div style="font-size:12px;color:#737373;margin-top:2px">${esc(row.skuCode)} · 当前生效 FMV ${esc(row.currentFmvUsd)} → 最新参考 ${esc(row.latestRefUsd)}</div>
            </div>
            <button type="button" class="luka-btn" data-jact="close-modal">✕</button>
          </div>
          <table class="luka-table">
            <thead><tr><th>行情源</th><th>原币报价</th><th>折算美元</th><th>库存 / 在售 / 标型</th><th>裁决结果与原因</th></tr></thead>
            <tbody>
              ${row.evidence.map(function (ev) {
                return `<tr>
                  <td><span class="l-badge blue">${esc(ev.source)}</span></td>
                  <td style="font-family:monospace">${esc(ev.raw)}</td>
                  <td style="font-weight:600">${esc(ev.usd)}</td>
                  <td style="font-size:12px">${esc(ev.detail)}</td>
                  <td>${badgeHtml(ev.status, ev.status === 'SELECTED' ? '采用参考价' : ev.status === 'IGNORED_MANUAL' ? '手工锁价留证' : '淘汰')}<div style="font-size:11.5px;color:#525252;margin-top:2px">${esc(ev.reason)}</div></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    }
    if (m.kind === 'edit-job') {
      const j = BUSINESS_JOBS.find(function (x) { return x.code === m.code; });
      if (!j) return '';
      return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.45);display:grid;place-items:center;z-index:70;padding:16px">
        <div class="luka-card" style="width:100%;max-width:460px;padding:18px;background:#fff;display:grid;gap:12px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>编辑排程 · ${esc(j.name)}</strong>
            <button type="button" class="luka-btn" data-jact="close-modal">✕</button>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px">
            <input type="checkbox" data-jfield="enabled" ${m.enabled ? 'checked' : ''}> 启用自动定时调度
          </label>
          <label style="display:grid;gap:4px;font-size:13px">
            <span>调度方式</span>
            <select class="luka-scope-select" data-jfield="schedMode">
              <option value="DAILY_TIME" ${m.schedMode === 'DAILY_TIME' ? 'selected' : ''}>每日定点执行（推荐）</option>
              <option value="INTERVAL_MINUTES" ${m.schedMode === 'INTERVAL_MINUTES' ? 'selected' : ''}>固定安全间隔（最小 >= 60 分钟）</option>
            </select>
          </label>
          ${m.schedMode === 'DAILY_TIME' ? `
            <label style="display:grid;gap:4px;font-size:13px">
              <span>每日执行时刻（24 小时制 HH:MM）</span>
              <input class="luka-scope-select" value="${esc(m.hhmm)}" data-jfield="hhmm" placeholder="00:05">
            </label>` : `
            <label style="display:grid;gap:4px;font-size:13px">
              <span>安全执行间隔</span>
              <select class="luka-scope-select" data-jfield="intervalMin">
                ${[60, 180, 360, 720, 1440].map(function (v) { return `<option value="${v}" ${Number(m.intervalMin) === v ? 'selected' : ''}>每 ${v / 60} 小时（${v} 分钟）</option>`; }).join('')}
              </select>
            </label>`}
          <label style="display:grid;gap:4px;font-size:13px">
            <span>参照时区</span>
            <select class="luka-scope-select" data-jfield="tz">
              ${['Asia/Bangkok', 'Asia/Kuala_Lumpur', 'Asia/Singapore', 'Asia/Tokyo', 'UTC'].map(function (z) { return `<option value="${z}" ${m.tz === z ? 'selected' : ''}>${z}</option>`; }).join('')}
            </select>
          </label>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px">
            <button type="button" class="luka-btn" data-jact="close-modal">取消</button>
            <button type="button" class="luka-btn primary" data-jact="confirm-job">下一步：二次确认</button>
          </div>
        </div>
      </div>`;
    }
    if (m.kind === 'runs') {
      const j = BUSINESS_JOBS.find(function (x) { return x.code === m.code; });
      const rows = RUN_HISTORY.filter(function (r) { return r.jobCode === m.code; });
      return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.45);display:grid;place-items:center;z-index:70;padding:16px">
        <div class="luka-card" style="width:100%;max-width:620px;padding:18px;background:#fff;display:grid;gap:12px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>执行记录 · ${esc(j ? j.name : m.code)}</strong>
            <button type="button" class="luka-btn" data-jact="close-modal">✕</button>
          </div>
          <table class="luka-table">
            <thead><tr><th>执行单号</th><th>方式</th><th>状态</th><th>耗时</th><th>结果摘要</th></tr></thead>
            <tbody>
              ${rows.length === 0 ? '<tr><td colspan="5" style="text-align:center;color:#737373;padding:16px">暂无执行记录</td></tr>' : rows.map(function (r) {
                return `<tr><td style="font-family:monospace;font-size:12px">${esc(r.runNo)}</td><td>${esc(r.trigger)}</td><td>${badgeHtml(r.status, '成功')}</td><td>${r.durationMs}ms</td><td style="font-size:12px">${esc(r.note)}</td></tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    }
    if (m.kind === 'map') {
      return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.45);display:grid;place-items:center;z-index:70;padding:16px">
        <div class="luka-card" style="width:100%;max-width:460px;padding:18px;background:#fff;display:grid;gap:12px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>${m.id ? '编辑商品外部行情源映射' : '新增商品外部行情源映射'}</strong>
            <button type="button" class="luka-btn" data-jact="close-modal">✕</button>
          </div>
          <label style="display:grid;gap:4px;font-size:13px"><span>商品 SKU 编码</span><input class="luka-scope-select" value="${esc(m.skuCode || '')}" data-jfield="skuCode" placeholder="如 PKM-JP-SV2A-025"></label>
          <label style="display:grid;gap:4px;font-size:13px"><span>行情来源</span><select class="luka-scope-select" data-jfield="source">${['YUYUTEI', 'SNKRDUNK', 'RENAISS', 'PRICECHARTING', 'COLLECTR'].map(function (s) { return `<option value="${s}" ${m.source === s ? 'selected' : ''}>${s}</option>`; }).join('')}</select></label>
          <label style="display:grid;gap:4px;font-size:13px"><span>外部平台标识</span><input class="luka-scope-select" value="${esc(m.extKey || '')}" data-jfield="extKey" placeholder="如 op17/10157 或 SW---871034"></label>
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" class="luka-btn" data-jact="close-modal">取消</button>
            <button type="button" class="luka-btn primary" data-jact="confirm-map">下一步：二次确认</button>
          </div>
        </div>
      </div>`;
    }
    return '';
  }

  function renderConfirm(state) {
    const c = state.jobConfirm;
    if (!c) return '';
    return `<div class="luka-dialog-backdrop" style="position:fixed;inset:0;background:rgba(15,23,42,.55);display:grid;place-items:center;z-index:90;padding:16px">
      <div class="luka-card" style="width:100%;max-width:480px;padding:18px;background:#fff;display:grid;gap:12px">
        <strong style="font-size:15px">${esc(c.title)}</strong>
        <p style="margin:0;font-size:13px;color:#404040;line-height:1.5">${esc(c.desc)}</p>
        ${c.warning ? `<div style="padding:8px 10px;border-radius:8px;background:#FEF3C7;border:1px solid #F59E0B;font-size:12px;color:#92400E">${esc(c.warning)}</div>` : ''}
        <div style="padding:10px 12px;border-radius:8px;background:#FAFAFA;border:1px solid #E5E5E5;display:grid;gap:6px;font-size:13px">
          ${c.lines.map(function (l) { return `<div style="display:flex;justify-content:space-between;gap:12px"><span style="color:#525252">${esc(l.k)}</span><strong>${esc(l.v)}</strong></div>`; }).join('')}
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="luka-btn" data-jact="cancel-confirm">取消</button>
          <button type="button" class="luka-btn primary" data-jact="exec-confirm">${esc(c.okLabel || '确认执行')}</button>
        </div>
      </div>
    </div>`;
  }

  function bindEvents(mount, state, rerender) {
    if (state.adminView !== 'ops-jobs' && state.adminView !== 'ops-oracle') return;

    mount.querySelectorAll('[data-jfilter]').forEach(function (el) {
      const evName = el.tagName === 'INPUT' ? 'input' : 'change';
      el.addEventListener(evName, function () {
        const f = el.getAttribute('data-jfilter');
        if (f === 'src') { state.oracleSrcFilter = el.value; rerender(); }
        else if (f === 'q') { state.oracleQuery = el.value; rerender(); }
      });
    });

    mount.querySelectorAll('[data-jfield]').forEach(function (el) {
      const evName = el.tagName === 'INPUT' && el.type !== 'radio' && el.type !== 'checkbox' ? 'input' : 'change';
      el.addEventListener(evName, function () {
        if (!state.jobModal) return;
        const f = el.getAttribute('data-jfield');
        if (f === 'mode') { state.jobModal.draftMode = el.value; rerender(); }
        else if (f === 'deadband') { state.jobModal.draftDeadband = Number(el.value); }
        else if (f === 'enabled') { state.jobModal.enabled = !!el.checked; }
        else if (f === 'schedMode') { state.jobModal.schedMode = el.value; rerender(); }
        else if (f === 'hhmm') { state.jobModal.hhmm = el.value; }
        else if (f === 'intervalMin') { state.jobModal.intervalMin = Number(el.value); }
        else if (f === 'tz') { state.jobModal.tz = el.value; }
        else if (f === 'skuCode') { state.jobModal.skuCode = el.value; }
        else if (f === 'source') { state.jobModal.source = el.value; }
        else if (f === 'extKey') { state.jobModal.extKey = el.value; }
        else if (f === 'fromDate') { state.jobModal.rangeMode = 'custom'; state.jobModal.fromDate = el.value; state.jobModal.page = 1; rerender(); }
        else if (f === 'toDate') { state.jobModal.rangeMode = 'custom'; state.jobModal.toDate = el.value; state.jobModal.page = 1; rerender(); }
        else if (f === 'logSource') { state.jobModal.logSource = el.value; state.jobModal.page = 1; rerender(); }
      });
    });

    mount.querySelectorAll('[data-jday]').forEach(function (dot) {
      dot.addEventListener('click', function () {
        if (!state.jobModal || state.jobModal.kind !== 'history') return;
        state.jobModal.selectedDay = dot.getAttribute('data-jday');
        rerender();
      });
    });

    mount.querySelectorAll('[data-jact]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const act = btn.getAttribute('data-jact');
        const code = btn.getAttribute('data-jcode');
        const id = btn.getAttribute('data-jid');

        if (act === 'toggle-mode-guide') {
          if (state.adminView === 'ops-oracle') state.oracleGuideOpen = !state.oracleGuideOpen;
          else state.jobsGuideOpen = !state.jobsGuideOpen;
          rerender();
        } else if (act === 'open-mode-modal') {
          state.jobModal = { kind: 'mode', draftMode: CUTOVER_POLICY.mode, draftDeadband: CUTOVER_POLICY.deadbandPct };
          rerender();
        } else if (act === 'close-modal') {
          state.jobModal = null;
          rerender();
        } else if (act === 'confirm-mode' && state.jobModal) {
          const nextCode = state.jobModal.draftMode || CUTOVER_POLICY.mode;
          const nextInfo = CUTOVER_MODES[nextCode];
          const dbPct = Number(state.jobModal.draftDeadband || 3);
          state.jobConfirm = {
            title: '二次确认：切换策略 A 夜间安全运行档位',
            desc: '切换后将立即同步约束「外部行情与比价」与「后台任务调度」中的所有策略 A 切版运行，并写入操作审计日志。',
            warning: nextCode === 'FULL_AUTO' ? '警告：档位 3 允许夜间自动更新同步卡 FMV 并重算 1 亿票权平滑发布新版，请确认五源行情已稳定无脏数据！' : '',
            lines: [
              { k: '原运行档位', v: CUTOVER_MODES[CUTOVER_POLICY.mode].label },
              { k: '新运行档位', v: nextInfo.label },
              { k: '自动改 FMV / 调 1 亿票权', v: `${nextInfo.autoFmv} / ${nextInfo.autoRebalance}` },
              { k: '波动死区阈值', v: nextCode === 'FULL_AUTO' ? `${dbPct}%` : '不适用（当前档位不自动切版）' }
            ],
            okLabel: '确认切换档位',
            onConfirm: function () {
              CUTOVER_POLICY.mode = nextCode;
              CUTOVER_POLICY.deadbandPct = dbPct;
              CUTOVER_POLICY.updatedAt = '刚刚';
              state.jobModal = null;
              state.opsToast = `已将夜间运行档位切换为「${nextInfo.label}」。`;
            }
          };
          rerender();
        } else if (act === 'view-history') {
          state.jobModal = { kind: 'history', id: id, rangeMode: 'preset', rangeDays: 7, hiddenSources: {}, logSource: 'ALL', page: 1 };
          rerender();
        } else if (act === 'hist-range' && state.jobModal) {
          state.jobModal.rangeMode = 'preset';
          state.jobModal.rangeDays = Number(btn.getAttribute('data-jval')) || 7;
          state.jobModal.page = 1;
          rerender();
        } else if (act === 'hist-only-main' && state.jobModal) {
          const row = ORACLE_SKU_ROWS.find(function (x) { return x.id === state.jobModal.id; });
          const hist = row ? buildDemoHistory(row) : { sources: [] };
          const h = {};
          hist.sources.forEach(function (s) { h[s] = true; });
          state.jobModal.hiddenSources = h;
          rerender();
        } else if (act === 'hist-all-src' && state.jobModal) {
          state.jobModal.hiddenSources = {};
          rerender();
        } else if (act === 'hist-toggle-src' && state.jobModal) {
          const s = btn.getAttribute('data-jval');
          state.jobModal.hiddenSources = state.jobModal.hiddenSources || {};
          state.jobModal.hiddenSources[s] = !state.jobModal.hiddenSources[s];
          rerender();
        } else if (act === 'hist-page' && state.jobModal) {
          state.jobModal.page = Number(btn.getAttribute('data-jval')) || 1;
          rerender();
        } else if (act === 'view-evidence') {
          state.jobModal = { kind: 'evidence', id: id };
          rerender();
        } else if (act === 'open-map-modal') {
          state.jobModal = { kind: 'map', skuCode: '', source: 'YUYUTEI', extKey: '' };
          rerender();
        } else if (act === 'edit-map') {
          const row = ORACLE_SKU_ROWS.find(function (x) { return x.id === id; });
          if (!row) return;
          state.jobModal = { kind: 'map', id: row.id, skuCode: row.skuCode, source: row.source, extKey: row.extKey };
          rerender();
        } else if (act === 'del-map') {
          const row = ORACLE_SKU_ROWS.find(function (x) { return x.id === id; });
          if (!row) return;
          state.jobConfirm = {
            title: '二次确认：移除外部行情源映射',
            desc: '移除后该商品将不再向该行情源发起采集。',
            lines: [{ k: '商品', v: row.skuName }, { k: '映射源', v: `${row.source} · ${row.extKey}` }],
            okLabel: '确认移除',
            onConfirm: function () {
              const idx = ORACLE_SKU_ROWS.findIndex(function (x) { return x.id === id; });
              if (idx >= 0) ORACLE_SKU_ROWS.splice(idx, 1);
              state.opsToast = `已移除 ${row.skuCode} 的外部行情映射。`;
            }
          };
          rerender();
        } else if (act === 'confirm-map' && state.jobModal) {
          const d = state.jobModal;
          if (!d.skuCode || !d.extKey) return;
          state.jobConfirm = {
            title: '二次确认：保存外部行情源映射',
            desc: '同商品对同一行情源仅保留一条生效映射。',
            lines: [{ k: '商品 SKU', v: d.skuCode }, { k: '行情来源', v: d.source }, { k: '外部标识', v: d.extKey }],
            okLabel: '确认保存',
            onConfirm: function () {
              const existing = d.id ? ORACLE_SKU_ROWS.find(function (x) { return x.id === d.id; }) : null;
              if (existing) {
                existing.skuCode = d.skuCode; existing.source = d.source; existing.extKey = d.extKey;
              } else {
                ORACLE_SKU_ROWS.unshift({
                  id: 'MAP-' + (ORACLE_SKU_ROWS.length + 1), skuCode: d.skuCode, skuName: d.skuCode, meta: '单卡 · 自动同步',
                  pricingMode: 'ORACLE_SYNC', source: d.source, extKey: d.extKey, enabled: true,
                  currentFmvUsd: '$25.00', latestRefUsd: '待首次抓价', deltaText: '等待采集', deltaTone: 'gray',
                  adjudicationStatus: 'IDLE', adjudicationNote: '已入列，下次抓价生效', observedAt: '—', evidence: []
                });
              }
              state.jobModal = null;
              state.opsToast = `已保存 ${d.skuCode} → ${d.source} 映射。`;
            }
          };
          rerender();
        } else if (act === 'edit-job') {
          const j = BUSINESS_JOBS.find(function (x) { return x.code === code; });
          if (!j) return;
          state.jobModal = { kind: 'edit-job', code: j.code, enabled: j.enabled, schedMode: j.mode, hhmm: j.hhmm, intervalMin: j.intervalMin, tz: j.tz };
          rerender();
        } else if (act === 'confirm-job' && state.jobModal) {
          const j = BUSINESS_JOBS.find(function (x) { return x.code === state.jobModal.code; });
          if (!j) return;
          const draft = state.jobModal;
          state.jobConfirm = {
            title: '二次确认：更新批处理调度计划',
            desc: '修改后将按新计划重算下次触发时间并记录审计日志。',
            lines: [
              { k: '任务名称', v: j.name },
              { k: '自动调度开关', v: draft.enabled ? '启用' : '暂停' },
              { k: '执行规则', v: draft.schedMode === 'DAILY_TIME' ? `每日 ${draft.hhmm} (${draft.tz})` : `每 ${draft.intervalMin} 分钟 (${draft.tz})` }
            ],
            okLabel: '确认保存排程',
            onConfirm: function () {
              j.enabled = draft.enabled;
              j.mode = draft.schedMode;
              j.hhmm = draft.hhmm;
              j.intervalMin = draft.intervalMin;
              j.tz = draft.tz;
              j.nextAt = j.enabled ? (j.mode === 'DAILY_TIME' ? `明日 ${j.hhmm}` : `${j.intervalMin} 分钟后`) : '已暂停';
              state.jobModal = null;
              state.opsToast = `已更新「${j.name}」调度计划。`;
            }
          };
          rerender();
        } else if (act === 'trigger-job') {
          const j = BUSINESS_JOBS.find(function (x) { return x.code === code; });
          if (!j) return;
          const curInfo = CUTOVER_MODES[CUTOVER_POLICY.mode];
          state.jobConfirm = {
            title: '二次确认：立即手动执行一次任务',
            desc: '后台带分布式互斥防重入锁；同一时间仅允许 1 次执行。',
            warning: j.isCutover ? `本次策略 A 执行将严格遵循当前选定档位：【${curInfo.label}】` : '',
            lines: [
              { k: '任务名称', v: j.name },
              { k: '生效约束', v: j.isCutover ? curInfo.shortLabel : '单源独立隔离运行' }
            ],
            okLabel: '确认立即执行',
            onConfirm: function () {
              j.lastStatus = 'SUCCEEDED';
              j.lastAt = '刚刚';
              j.durationMs = 318;
              RUN_HISTORY.unshift({
                runNo: 'JOB' + Date.now().toString().slice(-8),
                jobCode: j.code,
                trigger: '手动触发',
                status: 'SUCCEEDED',
                durationMs: 318,
                at: '刚刚',
                note: j.isCutover ? `按「${curInfo.shortLabel}」完成核查（0 异常误改）` : '单源采集与比价裁决完成'
              });
              state.opsToast = `「${j.name}」手动执行完成（耗时 318ms）。`;
            }
          };
          rerender();
        } else if (act === 'view-runs') {
          state.jobModal = { kind: 'runs', code: code };
          rerender();
        } else if (act === 'cancel-confirm') {
          state.jobConfirm = null;
          rerender();
        } else if (act === 'exec-confirm') {
          const fn = state.jobConfirm && state.jobConfirm.onConfirm;
          state.jobConfirm = null;
          if (fn) fn();
          rerender();
        }
      });
    });
  }

  return { renderOraclePage: renderOraclePage, renderJobsPage: renderJobsPage, bindEvents: bindEvents };
})();

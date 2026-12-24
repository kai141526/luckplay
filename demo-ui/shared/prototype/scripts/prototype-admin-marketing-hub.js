// Marketing Center Admin Prototype (Read-Only Tables · Modal Editing · Mandatory Confirm Dialog · Pure Ops Copy)
window.PV_ADMIN_MARKETING = (function () {
  'use strict';
  const D = window.PV_DATA;
  const PR = window.PV_PROMOS;
  const wallets = window.PV_PROMO_WALLETS;
  const recipients = window.PV_REWARD_RECIPIENTS;
  const money = v => D.fmtMoney(Number(v || 0), 'th');

  const OPERATORS = ['管理员-A', '财务-B', '运营总监-C', '风控官-D'];

  // 1. 预算池演示数据（纯业务口径，不暴露底层表名）
  const ESCROW_POOLS = [
    {
      poolCode: 'TH-TOPUP-2026Q4',
      name: '充值加赠与首充预算池',
      purpose: '承接首充礼遇、全站限时充值加赠与充值加赠券',
      budgetRM: 25000,
      reservedRM: 1850,
      consumedRM: 6420,
      status: 'ACTIVE'
    },
    {
      poolCode: 'TH-WEEKLY-2026Q4',
      name: '每周 7 日签到预算池',
      purpose: '承接每周签到每日赠金及周日运费券担保',
      budgetRM: 15000,
      reservedRM: 920,
      consumedRM: 3180,
      status: 'ACTIVE'
    },
    {
      poolCode: 'TH-VOUCHER-2026Q4',
      name: '卡券 / 兑换码 / 客诉直发池',
      purpose: '承接通用优惠券、运营兑换码与客诉定向补发',
      budgetRM: 12000,
      reservedRM: 640,
      consumedRM: 1940,
      status: 'ACTIVE'
    }
  ];

  // 2. 卡券模板库演示数据（仅列当前版本已支持并可交付的卡券类型）
  const VOUCHER_TEMPLATES = [
    {
      code: 'TPL-01',
      name: '免 1 卡箱基础运费券',
      scene: 'SHIPPING',
      type: 'SHIPPING_1BOX_FREE',
      poolCode: 'TH-VOUCHER-2026Q4',
      defaultDays: 30,
      spec: { waiveBoxes: 1, maxDiscountRM: 0 },
      status: 'ACTIVE',
      issuedCount: 42
    },
    {
      code: 'TPL-02',
      name: '充值 +5% 加赠券（满 ฿50 最高 ฿25）',
      scene: 'TOPUP',
      type: 'TOPUP_BONUS',
      poolCode: 'TH-TOPUP-2026Q4',
      defaultDays: 14,
      spec: { minTopupRM: 50, bonusPct: 5, maxBonusRM: 25 },
      status: 'ACTIVE',
      issuedCount: 19
    }
  ];

  // 3. 全站营销发放记录（统一总账视图）
  const REWARD_GRANTS = [
    { id: 'GRT-1223-008', domain: 'TOPUP_PERIOD', trigger: 'PAY202612230019', uid: 'USR-7F3A91', kind: '站内赠金', detail: '可用赠金', amountRM: 15.0, poolName: '充值加赠与首充预算池', at: '2026-12-23 15:42' },
    { id: 'GRT-1223-007', domain: 'WEEKLY_CHECKIN', trigger: '周签 12/21 第7天', uid: 'USR-7F3A91', kind: '玩家卡券', detail: '免 1 卡箱基础运费券', amountRM: 45.0, poolName: '每周 7 日签到预算池', at: '2026-12-23 14:10' },
    { id: 'GRT-1223-006', domain: 'FIRST_DEPOSIT', trigger: 'PAY202612230011', uid: 'USR-9C204B', kind: '玩家卡券', detail: '首充免 1 卡箱运费券', amountRM: 45.0, poolName: '充值加赠与首充预算池', at: '2026-12-23 12:05' },
    { id: 'GRT-1223-005', domain: 'REDEEM_CODE', trigger: '口令 LP****8A', uid: 'USR-3D882E', kind: '站内赠金', detail: '锁定体验金（未首充）', amountRM: 8.0, poolName: '卡券 / 兑换码 / 客诉直发池', at: '2026-12-23 11:28' },
    { id: 'GRT-1223-004', domain: 'ADMIN_GRANT', trigger: '工单 CASE-1223-01', uid: 'USR-7F3A91', kind: '站内赠金', detail: '客诉补发可用赠金', amountRM: 20.0, poolName: '卡券 / 兑换码 / 客诉直发池', at: '2026-12-23 09:50' }
  ];

  const DOMAIN_LABELS = {
    ALL: '全部活动类型',
    FIRST_DEPOSIT: '首充礼遇',
    TOPUP_PERIOD: '限时充值加赠',
    WEEKLY_CHECKIN: '每周 7 日签到',
    REDEEM_CODE: '口令兑换码',
    ADMIN_GRANT: '客诉定向发奖'
  };

  const SCENE_LABELS = {
    SHIPPING: '物流发货',
    TOPUP: '充值收银'
  };

  const TYPE_LABELS = {
    SHIPPING_1BOX_FREE: '免卡箱基础运费券',
    TOPUP_BONUS: '充值比例加赠券'
  };

  const PERIOD_STATE = { ACTIVE: ['进行中', 'blue'], SCHEDULED: ['待生效', 'gray'], PAUSED: ['已暂停', 'gray'], ENDED: ['已结束', 'gray'] };
  const VOUCHER_STATE = { LOCKED_INFLIGHT: '下单锁定中', AVAILABLE: '可用', EXPIRED: '已过期', CONSUMED: '已核销', REVOKED: '已作废' };
  const VOUCHER_SRC = { WEEKLY_LOGIN: '每周签到', FIRST_TOPUP: '首充礼遇', ADMIN_GRANT: '人工发券', SHIPMENT_RETURN: '缺货退补' };
  const WEEKLY_TYPE = { CREDITS: '站内赠金', TOPUP_BONUS: '充值加赠券', SHIPPING_VOUCHER: '运费抵扣券' };

  function describeTemplateRule(t) {
    const s = t.spec || {};
    if (t.type === 'SHIPPING_1BOX_FREE') {
      return s.maxDiscountRM > 0
        ? `抵扣 ${s.waiveBoxes || 1} 个卡箱基础运费，上限 ${money(s.maxDiscountRM)}（不含保价与原封大件）`
        : `全免 ${s.waiveBoxes || 1} 个卡箱基础运费（不含保价与原封大件）`;
    }
    return `单笔实付满 ${money(s.minTopupRM)} 加赠 ${s.bonusPct}%，单笔封顶 ${money(s.maxBonusRM)}`;
  }

  function poolNameByCode(code) {
    return (ESCROW_POOLS.find(p => p.poolCode === code) || {}).name || code;
  }

  function getActivePlayers(state) {
    return (D.USER_PROFILES || []).filter(u => !u.frozen && (!state.adminScope || state.adminScope === 'ALL' || !u.country || u.country === state.adminScope));
  }

  // ==================== 活动配置说明弹窗（可折叠列表 · 仅列当前已支持功能） ====================
  function renderGuideDialog() {
    const guides = [
      {
        title: '1. 限时充值加赠（全站充值活动）',
        tag: '充值激励',
        view: 'mkt-campaigns', tab: 'periods',
        steps: [
          '先在「营销概览与托管池」确认「充值加赠与首充预算池」有足够可用预算（不足需两位管理员双签注资）。',
          '进入「活动与周签排期 → 限时充值加赠」，点击「+ 新建充值加赠」，填写开始/结束日期（按泰国时间）、加赠比例、单笔门槛、封顶金额与每人限次。',
          '系统会自动拦截与已有生效时段重叠的排期；保存并完成二次确认后即按排期自动生效。'
        ],
        tip: '单笔充值若同时满足首充礼、限时加赠、个人加赠券，系统自动按「单笔择优取最高」发放，不叠加；未选中的个人券会自动保留。'
      },
      {
        title: '2. 每周 7 日签到（按自然周排期）',
        tag: '日常留存',
        view: 'mkt-campaigns', tab: 'weekly',
        steps: [
          '先确认「每周 7 日签到预算池」余额充足。',
          '进入「活动与周签排期 → 每周 7 日签到」，选择本周或未来周（历史周只读不可改）。',
          '点击「修改当周参数」设置本周累计实付充值门槛（设为 0 即免费周）与周预算上限；再逐日点击「编辑奖励」设置每天奖励（赠金 / 运费抵扣券 / 充值加赠券）及大奖标识。',
          '查看系统实时计算的「满签补贴率」（超过 10% 会预警提示），确认无误后启用该周排期。'
        ],
        tip: '本周已经过去的日期、或已有任意玩家领取过的日期会自动锁定禁止修改，防止新老玩家权益不一致。'
      },
      {
        title: '3. 卡券模板与定向发券（运费抵扣券 / 充值加赠券）',
        tag: '卡券运营',
        view: 'mkt-vouchers', tab: 'templates',
        steps: [
          '进入「卡券模板与定向发奖 → 卡券模板库」，点击「+ 新建卡券模板」，选择免卡箱基础运费券或充值比例加赠券，填写门槛、封顶、默认有效期与关联预算池并保存。',
          '如需给指定玩家人工补发卡券，切到「定向发券与玩家卡券」点「+ 发起定向发券」，按玩家 UID 选定收券人、选择已启用模板并填写工单号提交。',
          '提交后由另一位管理员完成二次复核，卡券才正式进入玩家卡券包并占用对应预算池预留额度。'
        ],
        tip: '运费券仅抵扣卡箱基础运费，不抵扣原封大件运费与保价费（纯原封盒包裹不可用）；若混装单因缺货取消最后一个卡箱，系统自动退回原券（已过期则自动补发 7 天新券）。'
      },
      {
        title: '4. 口令兑换码',
        tag: '渠道引流',
        view: 'mkt-redeem',
        steps: [
          '确认「卡券 / 兑换码 / 客诉直发池」预算充足。',
          '进入「口令兑换码中心」，点击「+ 新建兑换码」，设置口令、单次赠金金额、总核销次数上限、有效期与是否要求已首充。',
          '二次确认创建成功后，列表仅以脱敏掩码展示，支持随时停用或查看核销 UID 明细。'
        ],
        tip: '兑换码赠金不算玩家实付、不会解锁首充、也不推进周签实付进度；未首充玩家核销后进入锁定体验金，完成首充后自动解锁。'
      },
      {
        title: '5. 后台直发赠金与首充礼遇开关',
        tag: '客诉与新客',
        view: 'mkt-vouchers', tab: 'gift',
        steps: [
          '后台直发赠金：进入「卡券模板与定向发奖 → 后台直发赠金」，点击「+ 发起直发赠金」，按 UID 选定玩家（冻结账号自动拦截），填写金额、唯一工单号与原因提交，由另一位管理员复核后入账。',
          '首充礼遇展示：首充门槛与加赠规则在站点业务策略核准后，可在「活动与周签排期 → 前台开关与首充提醒」控制是否向新客展示顶栏首充提醒按钮。'
        ],
        tip: '发起人本人不可复核自己的直发工单；未配置首充礼遇不影响每周签到与兑换码独立开放。'
      }
    ];

    return `<div class="luka-dialog-backdrop" data-mkt-backdrop="guide">
      <div class="luka-dialog" role="dialog" aria-modal="true" aria-labelledby="mkt-guide-title" style="max-width:760px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:10px">
          <div>
            <h2 id="mkt-guide-title" style="margin:0;font-size:1.05rem">营销活动配置说明</h2>
            <p class="luka-field-hint" style="margin:4px 0 0">展开下方任意活动查看标准配置步骤与避坑规则；所有补贴均受托管预算池硬上限保护。</p>
          </div>
          <button type="button" class="luka-btn sm" data-mkt-close-modal>关闭</button>
        </div>
        <div class="luka-tonal-well" style="padding:10px 12px;margin-bottom:12px;font-size:0.82rem;line-height:1.55">
          <strong>什么是「滚动 7 日营销补贴率（预警线 3.50%）」？</strong><br>
          计算公式：<strong>过去 7 天全站实际发出的营销补贴总额 ÷ 过去 7 天全站玩家实付总额</strong>。例如 <code>2.18%</code> 表示玩家每实付 100 泰铢，平台通过各类活动平均补贴了 2.18 泰铢。因为卡包净毛利底线为 5.50%，该指标超过 3.50% 时会变色预警，提醒运营收紧活动力度（仅提醒不强停；硬止发由各预算池余额控制）。
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          ${guides.map((g, i) => `<details style="border:1px solid #E5E7EB;border-radius:8px;padding:10px 12px;background:#FAFAFA" ${i === 0 ? 'open' : ''}>
            <summary style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:700;font-size:0.88rem;list-style:none">
              <span>▸ ${D.esc(g.title)}</span>
              <span class="l-badge blue">${D.esc(g.tag)}</span>
            </summary>
            <div style="margin-top:8px;padding-top:8px;border-top:1px solid #E5E7EB;font-size:0.83rem;line-height:1.6">
              <ol style="margin:0 0 8px;padding-left:18px">${g.steps.map(s => `<li>${D.esc(s)}</li>`).join('')}</ol>
              <div style="background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;padding:6px 10px;border-radius:6px;margin-bottom:8px"><strong>规则提醒：</strong>${D.esc(g.tip)}</div>
              <button type="button" class="luka-btn sm" data-guide-goto="${g.view}" data-guide-tab="${g.tab || ''}">前往该配置页 →</button>
            </div>
          </details>`).join('')}
        </div>
      </div>
    </div>`;
  }

  // ==================== 通用编辑弹窗 + 二次确认弹窗 ====================
  function renderEditModal(state) {
    const m = state.mktModal;
    if (!m) return '';
    if (m.kind === 'guide') return renderGuideDialog();

    let title = '', subtitle = '', body = '', submitText = '下一步：核对确认';

    if (m.kind === 'pool-fund') {
      title = '发起托管预算池注资（双人复核）';
      subtitle = '提交后进入待复核状态，须由另一位管理员二次确认后才会增加池余额。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>目标预算池
          <select class="luka-select" name="poolCode">${ESCROW_POOLS.map(p => `<option value="${D.esc(p.poolCode)}" ${p.poolCode === m.poolCode ? 'selected' : ''}>${D.esc(p.name)}</option>`).join('')}</select>
        </label>
        <label>本次注资金额（THB）<input class="luka-input num" type="number" name="addRM" min="100" step="100" value="${m.addRM || 5000}" required></label>
        <label>发起人（第一签）
          <select class="luka-select" name="maker">${OPERATORS.map(op => `<option value="${D.esc(op)}">${D.esc(op)}</option>`).join('')}</select>
        </label>
        <label>注资备注<input class="luka-input" type="text" name="note" maxlength="80" value="${D.esc(m.note || '常规月度营销预算补充')}" required></label>
      </div>`;
    } else if (m.kind === 'pool-review') {
      const pf = state.pendingPoolFund;
      if (!pf) return '';
      title = '复核预算池注资申请（第二签）';
      subtitle = '请核对以下注资金额与目标池，发起人本人不可复核。';
      body = `<div class="luka-tonal-well" style="padding:10px 12px;margin-bottom:10px;line-height:1.6">
        <div>目标预算池：<strong>${D.esc(poolNameByCode(pf.poolCode))}</strong></div>
        <div>追加注资金额：<strong class="num">${money(pf.addRM)}</strong></div>
        <div>发起人：<strong>${D.esc(pf.maker)}</strong> · 备注：${D.esc(pf.note)}</div>
      </div>
      <label>复核管理员（第二签，必须与发起人不同）
        <select class="luka-select" name="checker" required>
          <option value="">请选择复核人</option>
          ${OPERATORS.map(op => `<option value="${D.esc(op)}" ${op === pf.maker ? 'disabled' : ''}>${D.esc(op)}${op === pf.maker ? '（不可自审）' : ''}</option>`).join('')}
        </select>
      </label>`;
      submitText = '下一步：确认通过并入池';
    } else if (m.kind === 'period-edit') {
      const gp = m.data;
      title = m.isNew ? '新建限时充值加赠排期' : `编辑限时充值加赠（${gp.id}）`;
      subtitle = '按泰国时间（UTC+7）生效；系统会自动防止与已有生效时段重叠。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>开始日期（泰国时间）<input class="luka-input" type="date" name="startsAt" value="${D.esc(gp.startsAt)}" required></label>
        <label>结束日期（泰国时间）<input class="luka-input" type="date" name="endsAt" value="${D.esc(gp.endsAt)}" required></label>
        <label>加赠比例（%）<input class="luka-input num" type="number" name="pct" min="0.1" max="50" step="0.1" value="${D.esc(gp.bonusPermille / 10)}" required></label>
        <label>单笔最低充值（THB）<input class="luka-input num" type="number" name="minTopupRM" min="1" step="0.01" value="${D.esc(gp.minTopupRM)}" required></label>
        <label>单笔最高赠金（THB）<input class="luka-input num" type="number" name="bonusCapRM" min="1" step="0.01" value="${D.esc(gp.bonusCapRM)}" required></label>
        <label>每人限享次数<input class="luka-input num" type="number" name="maxUsesPerUser" min="1" step="1" value="${D.esc(gp.maxUsesPerUser)}" required></label>
        <label>本期预算上限（THB）<input class="luka-input num" type="number" name="escrowCapRM" min="1" step="0.01" value="${D.esc(gp.escrowCapRM)}" required></label>
      </div>`;
    } else if (m.kind === 'weekly-meta') {
      const rec = PR.getWeekRecord(m.weekStart);
      title = `编辑当周签到参数（${m.weekStart} 起）`;
      subtitle = '修改后需二次确认才生效；门槛设为 0 表示免费周（无需充值即可签到）。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>本周累计实付门槛（THB，0 为免费周）<input class="luka-input num" type="number" name="minTopupRM" min="0" step="1" value="${D.esc(rec.minTopupRM)}" required></label>
        <label>本周预算上限（THB）<input class="luka-input num" type="number" name="maxBudgetRM" min="1" step="10" value="${D.esc(rec.maxBudgetRM)}" required></label>
      </div>`;
    } else if (m.kind === 'weekly-day') {
      const rec = PR.getWeekRecord(m.weekStart);
      const day = rec.days.find(d => d.dayNo === m.dayNo);
      const curType = m.dayType || day.type;
      title = `编辑签到奖励 · ${day.zhDow}（${m.weekStart} 第 ${day.dayNo} 天）`;
      subtitle = '已过日期或已有玩家领取的日期已被系统锁定，仅未锁定日可调整。';
      let extra = '';
      if (curType === 'CREDITS') {
        extra = `<label>赠金金额（THB）<input class="luka-input num" type="number" name="valueRM" min="0.01" step="0.01" value="${D.esc(day.valueRM || 5)}" required></label>`;
      } else if (curType === 'SHIPPING_VOUCHER') {
        extra = `<label>免运抵扣封顶（THB，0 表示免 1 卡箱）<input class="luka-input num" type="number" name="maxDiscountRM" min="0" step="0.01" value="${D.esc(day.maxDiscountRM || 0)}"></label>
          <label>券有效天数<input class="luka-input num" type="number" name="validDays" min="1" max="365" step="1" value="${D.esc(day.validDays || 30)}" required></label>`;
      } else {
        extra = `<label>加赠比例（%）<input class="luka-input num" type="number" name="pct" min="0.1" max="50" step="0.1" value="${D.esc((day.bonusPermille || 50) / 10)}" required></label>
          <label>最低充值（THB）<input class="luka-input num" type="number" name="minTopupRM" min="1" step="0.01" value="${D.esc(day.minTopupRM || 50)}" required></label>
          <label>最高赠金（THB）<input class="luka-input num" type="number" name="maxDiscountRM" min="1" step="0.01" value="${D.esc(day.maxDiscountRM || 25)}" required></label>
          <label>券有效天数<input class="luka-input num" type="number" name="validDays" min="1" max="365" step="1" value="${D.esc(day.validDays || 14)}" required></label>`;
      }
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>奖励类型
          <select class="luka-select" name="type" data-modal-retype="weekly-day">
            <option value="CREDITS" ${curType === 'CREDITS' ? 'selected' : ''}>站内赠金</option>
            <option value="SHIPPING_VOUCHER" ${curType === 'SHIPPING_VOUCHER' ? 'selected' : ''}>运费抵扣券</option>
            <option value="TOPUP_BONUS" ${curType === 'TOPUP_BONUS' ? 'selected' : ''}>充值加赠券</option>
          </select>
        </label>
        ${extra}
        <label style="display:flex;align-items:center;gap:6px;padding-top:20px">
          <input type="checkbox" name="isGrandPrize" ${day.isGrandPrize ? 'checked' : ''}> 设为本周大奖角标（前台高亮展示）
        </label>
      </div>`;
    } else if (m.kind === 'tpl-edit') {
      const t = m.data;
      const curType = m.tplType || t.type || 'SHIPPING_1BOX_FREE';
      const s = t.spec || {};
      let specHtml = '';
      if (curType === 'SHIPPING_1BOX_FREE') {
        specHtml = `<label>免除卡箱数量<input class="luka-input num" type="number" name="waiveBoxes" min="1" max="3" value="${s.waiveBoxes || 1}" required></label>
          <label>抵扣封顶 THB（0 = 按运区全免 1 箱）<input class="luka-input num" type="number" name="maxDiscountRM" min="0" step="0.01" value="${s.maxDiscountRM || 0}"></label>`;
      } else {
        specHtml = `<label>最低实付充值（THB）<input class="luka-input num" type="number" name="minTopupRM" min="1" step="0.01" value="${s.minTopupRM || 50}" required></label>
          <label>加赠比例（%）<input class="luka-input num" type="number" name="bonusPct" min="0.1" max="50" step="0.1" value="${s.bonusPct || 5}" required></label>
          <label>单笔最高赠金（THB）<input class="luka-input num" type="number" name="maxBonusRM" min="1" step="0.01" value="${s.maxBonusRM || 25}" required></label>`;
      }
      title = m.isNew ? '新建卡券模板' : `编辑卡券模板（${t.code}）`;
      subtitle = '创建后的模板可直接被活动排期与人工发券引用，修改不影响已发出的旧卡券。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>模板名称<input class="luka-input" type="text" name="name" value="${D.esc(t.name || '')}" placeholder="如：新客免 1 卡箱基础运费券" required></label>
        <label>券类型
          <select class="luka-select" name="type" data-modal-retype="tpl-edit">
            ${Object.keys(TYPE_LABELS).map(k => `<option value="${k}" ${curType === k ? 'selected' : ''}>${TYPE_LABELS[k]}</option>`).join('')}
          </select>
        </label>
        ${specHtml}
        <label>默认有效天数<input class="luka-input num" type="number" name="defaultDays" min="1" max="365" value="${t.defaultDays || 15}" required></label>
        <label>关联预算池
          <select class="luka-select" name="poolCode">${ESCROW_POOLS.map(p => `<option value="${D.esc(p.poolCode)}" ${p.poolCode === t.poolCode ? 'selected' : ''}>${D.esc(p.name)}</option>`).join('')}</select>
        </label>
      </div>`;
    } else if (m.kind === 'voucher-issue') {
      const players = getActivePlayers(state);
      const activeTpls = VOUCHER_TEMPLATES.filter(t => t.status === 'ACTIVE');
      const prefix = 'VCH-' + PR.getClockDate().replaceAll('-', '') + '-';
      let n = 1; while (recipients.used(prefix + String(n).padStart(2, '0'), state)) n++;
      title = '发起定向发券（双人复核）';
      subtitle = '冻结账号已自动过滤；提交后需另一位管理员复核才会正式发到玩家卡券包。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>目标玩家（按 UID 选定）
          <select class="luka-select" name="uid" required>
            <option value="">请选择目标玩家</option>
            ${players.map(u => `<option value="${D.esc(u.uid)}">${D.esc(u.uid)} · ${D.esc(u.handle || '匿名玩家')}</option>`).join('')}
          </select>
        </label>
        <label>选择卡券模板
          <select class="luka-select" name="tplCode" required>
            ${activeTpls.map(t => `<option value="${D.esc(t.code)}">${D.esc(t.name)}（${t.defaultDays} 天）</option>`).join('')}
          </select>
        </label>
        <label>唯一工单号<input class="luka-input mono" type="text" name="caseRef" value="${prefix + String(n).padStart(2, '0')}" maxlength="64" required></label>
        <label>发起人（第一签）
          <select class="luka-select" name="maker">${OPERATORS.map(op => `<option value="${D.esc(op)}">${D.esc(op)}</option>`).join('')}</select>
        </label>
        <label style="grid-column:1/-1">发放原因<input class="luka-input" type="text" name="reason" placeholder="例如：物流延迟客诉补偿" maxlength="120" required></label>
      </div>`;
    } else if (m.kind === 'voucher-review') {
      const pv = state.pendingMktVoucher;
      if (!pv) return '';
      title = '复核定向发券工单（第二签）';
      subtitle = '请仔细核对收券玩家与券模板，确认后立即发放并扣减对应预算池预留。';
      body = `<div class="luka-tonal-well" style="padding:10px 12px;margin-bottom:10px;line-height:1.6">
        <div>工单号：<strong class="mono">${D.esc(pv.caseRef)}</strong></div>
        <div>目标玩家：<strong class="mono">${D.esc(pv.uid)}</strong></div>
        <div>发放卡券：<strong>${D.esc(pv.tplName)}</strong>（${pv.days} 天有效 · 预算预留 ${money(pv.reserveRM)}）</div>
        <div>发起人：<strong>${D.esc(pv.maker)}</strong> · 原因：${D.esc(pv.reason)}</div>
      </div>
      <label>复核管理员（第二签，必须与发起人不同）
        <select class="luka-select" name="checker" required>
          <option value="">请选择复核人</option>
          ${OPERATORS.map(op => `<option value="${D.esc(op)}" ${op === pv.maker ? 'disabled' : ''}>${D.esc(op)}${op === pv.maker ? '（不可自审）' : ''}</option>`).join('')}
        </select>
      </label>`;
      submitText = '下一步：确认通过并发券';
    } else if (m.kind === 'gift-issue') {
      const players = getActivePlayers(state);
      const prefix = 'GFT-' + PR.getClockDate().replaceAll('-', '') + '-';
      let n = 1; while (recipients.used(prefix + String(n).padStart(2, '0'), state)) n++;
      title = '发起后台直发赠金（双人复核）';
      subtitle = '未首充用户自动入锁定体验金，已首充用户入可用赠金；不增加实付本金与提现水位。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>目标玩家（按 UID 选定）
          <select class="luka-select" name="uid" required>
            <option value="">请选择目标玩家</option>
            ${players.map(u => `<option value="${D.esc(u.uid)}">${D.esc(u.uid)} · ${D.esc(u.handle || '匿名玩家')}</option>`).join('')}
          </select>
        </label>
        <label>直发赠金金额（THB）<input class="luka-input num" type="number" name="amountRM" min="0.01" step="0.01" placeholder="如 20.00" required></label>
        <label>唯一工单号<input class="luka-input mono" type="text" name="caseRef" value="${prefix + String(n).padStart(2, '0')}" maxlength="64" required></label>
        <label>发起人（第一签）
          <select class="luka-select" name="maker">${OPERATORS.map(op => `<option value="${D.esc(op)}">${D.esc(op)}</option>`).join('')}</select>
        </label>
        <label style="grid-column:1/-1">直发原因<input class="luka-input" type="text" name="reason" placeholder="填写具体客诉或活动补发说明" maxlength="120" required></label>
      </div>`;
    } else if (m.kind === 'gift-review') {
      const pg = state.pendingMktGift;
      if (!pg) return '';
      title = '复核直发赠金工单（第二签）';
      subtitle = '确认后立即向该玩家钱包入账并扣减预算池余额。';
      body = `<div class="luka-tonal-well" style="padding:10px 12px;margin-bottom:10px;line-height:1.6">
        <div>工单号：<strong class="mono">${D.esc(pg.caseRef)}</strong> · 目标玩家：<strong class="mono">${D.esc(pg.uid)}</strong></div>
        <div>直发金额：<strong class="num">${money(pg.amountRM)}</strong> · 发起人：<strong>${D.esc(pg.maker)}</strong></div>
        <div>发放原因：${D.esc(pg.reason)}</div>
      </div>
      <label>复核管理员（第二签，必须与发起人不同）
        <select class="luka-select" name="checker" required>
          <option value="">请选择复核人</option>
          ${OPERATORS.map(op => `<option value="${D.esc(op)}" ${op === pg.maker ? 'disabled' : ''}>${D.esc(op)}${op === pg.maker ? '（不可自审）' : ''}</option>`).join('')}
        </select>
      </label>`;
      submitText = '下一步：确认通过并入账';
    } else if (m.kind === 'code-create') {
      title = '新建运营口令兑换码';
      subtitle = '创建完成后列表仅保留脱敏掩码；不计入实付充值、不解锁首充。';
      body = `<div class="luka-form-grid luka-form-grid-2">
        <label>口令码（大写字母/数字）<input class="luka-input mono" type="text" name="code" pattern="[A-Z0-9]{4,24}" placeholder="如 LUCKPLAY2026" required></label>
        <label>单次赠金（THB）<input class="luka-input num" type="number" name="rewardRM" min="0.01" step="0.01" value="8" required></label>
        <label>总核销次数上限<input class="luka-input num" type="number" name="maxUses" min="1" step="1" value="100" required></label>
        <label>失效日期（泰国时间）<input class="luka-input" type="date" name="expiresAt" value="${PR.addDays(PR.getClockDate(), 30)}" required></label>
        <label style="grid-column:1/-1;display:flex;align-items:center;gap:6px">
          <input type="checkbox" name="first"> 仅限已完成首充的玩家核销（不勾选则未首充用户核销后入锁定体验金）
        </label>
      </div>`;
    } else if (m.kind === 'code-audit') {
      const c = PR.REDEEM_CODES.find(item => item.id === m.codeId);
      if (!c) return '';
      const uids = [...(c.claimants?.values() || [])];
      return `<div class="luka-dialog-backdrop" data-mkt-backdrop="audit">
        <div class="luka-dialog" role="dialog" aria-modal="true" style="max-width:520px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <h2 style="margin:0;font-size:1rem">兑换码核销记录 · <span class="mono">${D.esc(c.mask)}</span></h2>
            <button type="button" class="luka-btn sm" data-mkt-close-modal>关闭</button>
          </div>
          <p class="luka-field-hint">已核销 ${c.usedCount} / ${c.maxUses} 次，每位玩家同一兑换码仅可核销一次。</p>
          <div class="luka-tonal-well" style="padding:10px;max-height:240px;overflow:auto">
            ${uids.length ? uids.map(u => `<div class="mono" style="padding:3px 0">${D.esc(u)}</div>`).join('') : '<div class="luka-field-hint">暂无近期明细记录</div>'}
            ${c.usedCount > uids.length ? `<div class="luka-field-hint" style="margin-top:6px">另有 ${c.usedCount - uids.length} 笔历史归档核销记录</div>` : ''}
          </div>
        </div>
      </div>`;
    }

    return `<div class="luka-dialog-backdrop" data-mkt-backdrop="edit">
      <div class="luka-dialog" role="dialog" aria-modal="true" style="max-width:640px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:10px">
          <div>
            <h2 style="margin:0;font-size:1.02rem">${D.esc(title)}</h2>
            <p class="luka-field-hint" style="margin:4px 0 0">${D.esc(subtitle)}</p>
          </div>
          <button type="button" class="luka-btn sm" data-mkt-close-modal>取消</button>
        </div>
        <form id="mkt-modal-form">
          ${body}
          <output class="promo-error" id="mkt-modal-err" role="alert" style="display:block;margin-top:8px"></output>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid #E5E7EB">
            <button type="button" class="luka-btn" data-mkt-close-modal>取消</button>
            <button type="submit" class="luka-btn primary">${D.esc(submitText)}</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  function renderConfirmModal(state) {
    const cf = state.mktConfirm;
    if (!cf) return '';
    return `<div class="luka-dialog-backdrop" style="z-index:112" data-mkt-backdrop="confirm">
      <div class="luka-dialog" role="alertdialog" aria-modal="true" style="max-width:500px">
        <h2 style="margin:0 0 6px;font-size:1rem">${D.esc(cf.title)}</h2>
        <p class="luka-field-hint" style="margin:0 0 10px">${D.esc(cf.warning || '请再次核对以下变更内容，确认后立即生效。')}</p>
        <div class="luka-tonal-well" style="padding:10px 12px;margin-bottom:14px;font-size:0.84rem;line-height:1.65">
          ${(cf.lines || []).map(l => `<div>${D.esc(l.k)}：<strong>${D.esc(l.v)}</strong></div>`).join('')}
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="luka-btn" id="mkt-confirm-back">${state.mktModal ? '返回修改' : '取消'}</button>
          <button type="button" class="luka-btn ${cf.danger ? 'danger-ghost' : 'primary'}" id="mkt-confirm-ok">${D.esc(cf.okLabel || '二次确认执行')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderTopActions(primaryBtnHtml) {
    return `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <button type="button" class="luka-btn sm" data-mkt-open="guide">活动配置说明</button>
      ${primaryBtnHtml || ''}
    </div>`;
  }

  // ==================== 页面 1：营销概览与托管池 ====================
  function renderOverview(state) {
    const totalBudget = ESCROW_POOLS.reduce((s, p) => s + p.budgetRM, 0);
    const totalReserved = ESCROW_POOLS.reduce((s, p) => s + p.reservedRM, 0);
    const totalConsumed = ESCROW_POOLS.reduce((s, p) => s + p.consumedRM, 0);
    const totalAvail = Math.max(0, totalBudget - totalReserved - totalConsumed);
    const subsidyPct = 2.18;
    const filterDom = state.mktGrantFilter || 'ALL';
    const rows = REWARD_GRANTS.filter(r => filterDom === 'ALL' || r.domain === filterDom);
    const pf = state.pendingPoolFund;

    return `<div class="luka-page-head">
      <div>
        <h1>营销概览与托管预算池</h1>
        <p class="luka-field-hint" style="margin:2px 0 0">统一监控各活动预算余量与发放成本；页面默认只读，点操作按钮经二次确认后生效</p>
      </div>
      ${renderTopActions(`<button type="button" class="luka-btn sm primary" data-mkt-open="pool-fund">+ 发起预算注资</button>`)}
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:12px">
      <div class="luka-card" style="margin:0;padding:12px"><div class="luka-field-hint">托管池总预算</div><div class="num" style="font-size:1.2rem;font-weight:700">${money(totalBudget)}</div></div>
      <div class="luka-card" style="margin:0;padding:12px"><div class="luka-field-hint">在途卡券预留</div><div class="num" style="font-size:1.2rem;font-weight:700;color:#B45309">${money(totalReserved)}</div></div>
      <div class="luka-card" style="margin:0;padding:12px"><div class="luka-field-hint">已核销实兑成本</div><div class="num" style="font-size:1.2rem;font-weight:700;color:#1D4ED8">${money(totalConsumed)}</div></div>
      <div class="luka-card" style="margin:0;padding:12px"><div class="luka-field-hint">当前可用预算余量</div><div class="num" style="font-size:1.2rem;font-weight:700;color:#047857">${money(totalAvail)}</div></div>
      <div class="luka-card" style="margin:0;padding:12px" title="过去 7 天营销实际补贴总额 ÷ 同期玩家实付总额；超过 3.50% 时变色提醒收紧活动力度">
        <div class="luka-field-hint">滚动 7 日营销补贴率 <button type="button" class="luka-btn sm" style="padding:0 5px;height:18px;font-size:11px;margin-left:2px" data-mkt-open="guide">?</button></div>
        <div class="num" style="font-size:1.2rem;font-weight:700;color:${subsidyPct > 3.5 ? '#B91C1C' : '#047857'}">${subsidyPct.toFixed(2)}% <span class="luka-field-hint" style="font-weight:400">/ 预警 3.50%</span></div>
      </div>
    </div>

    ${pf ? `<div class="luka-toast is-info" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <span><strong>待复核注资申请：</strong>${D.esc(poolNameByCode(pf.poolCode))} · 追加 ${money(pf.addRM)}（发起人：${D.esc(pf.maker)}）</span>
      <div style="display:flex;gap:6px">
        <button type="button" class="luka-btn sm primary" data-mkt-open="pool-review">去复核（第二签）</button>
        <button type="button" class="luka-btn sm" data-mkt-action="pool-cancel">撤回申请</button>
      </div>
    </div>` : ''}

    <section class="luka-card">
      <div class="promo-toolbar">
        <div>
          <h2 class="luka-card-title" style="margin:0">1. 托管预算池</h2>
          <p class="luka-field-hint" style="margin:2px 0 0">所有活动赠金与卡券均受预算池硬上限约束，余额不足即自动止发；追加注资须双人复核。</p>
        </div>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>预算池名称</th><th>承接业务范围</th><th style="text-align:right">总预算</th><th style="text-align:right">已预留</th><th style="text-align:right">已核销</th><th style="text-align:right">剩余可用</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${ESCROW_POOLS.map(p => {
          const rem = Math.max(0, p.budgetRM - p.reservedRM - p.consumedRM);
          const pct = Math.round((rem / Math.max(1, p.budgetRM)) * 100);
          return `<tr>
            <td><strong>${D.esc(p.name)}</strong><div class="luka-field-hint mono">${D.esc(p.poolCode)}</div></td>
            <td>${D.esc(p.purpose)}</td>
            <td class="num" style="text-align:right">${money(p.budgetRM)}</td>
            <td class="num" style="text-align:right">${money(p.reservedRM)}</td>
            <td class="num" style="text-align:right">${money(p.consumedRM)}</td>
            <td class="num" style="text-align:right"><strong>${money(rem)}</strong> <span class="luka-field-hint">(${pct}%)</span></td>
            <td><span class="l-badge blue">运行中</span></td>
            <td><button type="button" class="luka-btn sm" data-mkt-open="pool-fund" data-pool-code="${D.esc(p.poolCode)}">发起注资</button></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </section>

    <section class="luka-card">
      <div class="promo-toolbar">
        <div>
          <h2 class="luka-card-title" style="margin:0">2. 全站营销发放记录</h2>
          <p class="luka-field-hint" style="margin:2px 0 0">汇集全部活动发出的赠金与卡券流水，支持按活动类型筛选核账。</p>
        </div>
        <select class="luka-select" id="mkt-grant-filter" aria-label="按活动类型筛选">
          ${Object.keys(DOMAIN_LABELS).map(k => `<option value="${k}" ${filterDom === k ? 'selected' : ''}>${DOMAIN_LABELS[k]}</option>`).join('')}
        </select>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>发放单号</th><th>活动类型</th><th>触发来源</th><th>玩家 UID</th><th>发放形态</th><th>发放内容</th><th style="text-align:right">补贴面额</th><th>归属预算池</th><th>发放时间</th></tr></thead>
        <tbody>${rows.map(r => `<tr>
          <td class="mono">${D.esc(r.id)}</td>
          <td><span class="l-badge blue">${D.esc(DOMAIN_LABELS[r.domain] || r.domain)}</span></td>
          <td class="mono">${D.esc(r.trigger)}</td>
          <td class="mono">${D.esc(r.uid)}</td>
          <td>${D.esc(r.kind)}</td>
          <td>${D.esc(r.detail)}</td>
          <td class="num" style="text-align:right"><strong>${money(r.amountRM)}</strong></td>
          <td>${D.esc(r.poolName)}</td>
          <td class="num">${D.esc(r.at)}</td>
        </tr>`).join('') || '<tr><td colspan="9">该类型暂无发放记录</td></tr>'}</tbody>
      </table></div>
    </section>
    ${renderEditModal(state)}${renderConfirmModal(state)}`;
  }

  // ==================== 页面 2：活动与周签排期 ====================
  function renderPeriodsReadOnly() {
    const periods = PR.GLOBAL_BONUS_PERIODS || [];
    return `<section class="luka-card">
      <div class="promo-toolbar">
        <div>
          <h2 class="luka-card-title" style="margin:0">限时充值加赠排期</h2>
          <p class="luka-field-hint" style="margin:2px 0 0">单笔充值同时满足首充礼、限时加赠、个人加赠券时自动取最高一项（不叠加）。</p>
        </div>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>活动编号与生效日期（泰国时间）</th><th>加赠比例</th><th>单笔最低充值</th><th style="text-align:right">单笔最高赠金</th><th>每人限次</th><th style="text-align:right">已用 / 预算</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${periods.map(p => {
          const st = PR.periodStatus(p);
          const [lbl, col] = PERIOD_STATE[st] || [st, 'gray'];
          return `<tr>
            <td><strong class="mono">${D.esc(p.id)}</strong><div class="num luka-field-hint">${D.esc(p.startsAt)} 至 ${D.esc(p.endsAt)}</div></td>
            <td class="num"><strong>+${p.bonusPermille / 10}%</strong></td>
            <td class="num">满 ${money(p.minTopupRM)}</td>
            <td class="num" style="text-align:right">${money(p.bonusCapRM)}</td>
            <td class="num">${p.maxUsesPerUser} 次</td>
            <td class="num" style="text-align:right">${money(p.escrowUsedRM)} / ${money(p.escrowCapRM)}</td>
            <td><span class="l-badge ${col}">${lbl}</span></td>
            <td style="white-space:nowrap">
              <button type="button" class="luka-btn sm" data-mkt-open="period-edit" data-period-id="${D.esc(p.id)}" ${st === 'ENDED' ? 'disabled' : ''}>编辑</button>
              <button type="button" class="luka-btn sm" style="margin-left:4px" data-mkt-action="period-toggle" data-period-id="${D.esc(p.id)}" ${st === 'ENDED' ? 'disabled' : ''}>${p.active ? '暂停' : '启用'}</button>
            </td>
          </tr>`;
        }).join('') || '<tr><td colspan="8">暂无限时充值加赠排期</td></tr>'}</tbody>
      </table></div>
    </section>`;
  }

  function renderWeeklyReadOnly(state) {
    PR.syncWeekWindow();
    const current = PR.getCurrentWeekStart();
    const next = PR.getNextWeekStart();
    const starts = PR.listWeekStarts();
    const selected = starts.includes(state.mktWeekStart) ? state.mktWeekStart : current;
    state.mktWeekStart = selected;
    const rec = PR.getWeekRecord(selected);
    const isPast = selected < current;
    const isCurrent = selected === current;
    const fullCost = rec.days.reduce((sum, d) => sum + (d.type === 'CREDITS' ? Number(d.valueRM || 0) : Number(d.maxDiscountRM || 45)), 0);
    const ratePct = rec.minTopupRM > 0 ? (fullCost / rec.minTopupRM) * 100 : null;
    const rangeTxt = s => `${s.slice(5).replace('-', '/')} – ${PR.addDays(s, 6).slice(5).replace('-', '/')}`;

    return `<section class="luka-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${starts.map(s => {
            const r = PR.getWeekRecord(s);
            const tag = s === current ? '本周 ' : s === next ? '下周 ' : '';
            const st = s < current ? '归档' : r.enabled ? '生效中' : r.configured ? '已暂停' : '未配置';
            return `<button type="button" class="luka-btn sm ${s === selected ? 'primary' : ''}" data-mkt-week="${s}">${tag}${rangeTxt(s)}（${st}）</button>`;
          }).join('')}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${!isPast ? `<button type="button" class="luka-btn sm" data-mkt-open="weekly-meta" data-week="${selected}">修改当周参数</button>` : ''}
          ${!isPast ? `<button type="button" class="luka-btn sm" data-mkt-action="weekly-toggle" data-week="${selected}">${rec.enabled ? '暂停本周排期' : '启用本周排期'}</button>` : ''}
        </div>
      </div>
      <div class="luka-tonal-well" style="padding:10px 12px;margin-bottom:10px;display:flex;gap:18px;flex-wrap:wrap;font-size:0.84rem">
        <div>排期状态：<strong>${isPast ? '历史只读归档' : rec.enabled ? '已启用' : '已暂停'}</strong></div>
        <div>周累计实付门槛：<strong class="num">${rec.minTopupRM > 0 ? money(rec.minTopupRM) : '免费周（฿0）'}</strong></div>
        <div>周预算使用：<strong class="num">${money(rec.usedBudgetRM || 0)} / ${money(rec.maxBudgetRM || 0)}</strong></div>
        <div>单人满签预估成本：<strong class="num">${money(fullCost)}</strong>${ratePct != null ? `（补贴率 <strong class="num" style="color:${ratePct > 10 ? '#B91C1C' : '#047857'}">${ratePct.toFixed(1)}%</strong>${ratePct > 10 ? ' · 超 10% 预警' : ''}）` : '（免费周）'}</div>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>日期</th><th>奖励类型</th><th>奖励内容</th><th>大奖标识</th><th>编辑状态</th><th>操作</th></tr></thead>
        <tbody>${rec.days.map(d => {
          const locked = isPast || (isCurrent && (d.dayNo < PR.WEEKLY_LOGIN.todayDayNo || d.claimed));
          let desc = '';
          if (d.type === 'CREDITS') desc = `赠金 ${money(d.valueRM)}`;
          else if (d.type === 'SHIPPING_VOUCHER') desc = (d.maxDiscountRM ? `基础运费最高抵扣 ${money(d.maxDiscountRM)}` : '免 1 卡箱基础运费') + `（${d.validDays || 30} 天）`;
          else desc = `充值满 ${money(d.minTopupRM || 50)} 加赠 ${(d.bonusPermille || 50) / 10}%（封顶 ${money(d.maxDiscountRM || 25)} · ${d.validDays || 14} 天）`;
          return `<tr>
            <td><strong>${D.esc(d.zhDow)}</strong> <span class="luka-field-hint">第 ${d.dayNo} 天</span></td>
            <td><span class="l-badge ${d.type === 'CREDITS' ? 'gray' : 'blue'}">${D.esc(WEEKLY_TYPE[d.type] || d.type)}</span></td>
            <td>${D.esc(desc)}</td>
            <td>${d.isGrandPrize ? '<span class="l-badge amber">本周大奖</span>' : '—'}</td>
            <td>${locked ? '<span class="l-badge gray">已锁定（只读）</span>' : '<span class="l-badge green">可调整</span>'}</td>
            <td>${locked ? '—' : `<button type="button" class="luka-btn sm" data-mkt-open="weekly-day" data-week="${selected}" data-day="${d.dayNo}">编辑奖励</button>`}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    </section>`;
  }

  function renderDisplaySwitchesReadOnly() {
    const mods = D.CAMPAIGN_MODULES || [];
    const c = D.CMS_CONFIG;
    return `<section class="luka-card">
      <h2 class="luka-card-title">前台活动总开关与首充提醒</h2>
      <p class="luka-field-hint">控制各项活动是否对玩家端活动中心开放展示；暂停仅隐藏入口，不影响已领取的权益。</p>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>活动名称</th><th>展示分区</th><th>当前状态</th><th>操作</th></tr></thead>
        <tbody>${mods.map(m => `<tr>
          <td><strong>${D.esc(m.zhTitle)}</strong><div class="luka-field-hint">${D.esc(m.headline || '')}</div></td>
          <td><span class="l-badge blue">${D.esc(m.zoneZh)}</span></td>
          <td><span class="l-badge ${m.plugged ? 'blue' : 'gray'}">${m.plugged ? '展示中' : '已暂停'}</span></td>
          <td><button type="button" class="luka-btn sm" data-mkt-action="mod-toggle" data-mod-id="${D.esc(m.id)}">${m.plugged ? '暂停展示' : '启用展示'}</button></td>
        </tr>`).join('')}
        <tr>
          <td><strong>顶栏首充礼遇提醒按钮</strong><div class="luka-field-hint">未首充玩家在顶部导航栏看到高亮首充引导，首充后自动恢复普通充值按钮</div></td>
          <td><span class="l-badge blue">顶部导航栏</span></td>
          <td><span class="l-badge ${c.welcomeEnabled ? 'blue' : 'gray'}">${c.welcomeEnabled ? '显示中' : '已隐藏'}</span></td>
          <td><button type="button" class="luka-btn sm" data-mkt-action="welcome-toggle">${c.welcomeEnabled ? '关闭提醒' : '开启提醒'}</button></td>
        </tr></tbody>
      </table></div>
    </section>`;
  }

  function renderCampaigns(state) {
    const tab = state.mktCampTab || 'periods';
    const primaryBtn = tab === 'periods'
      ? `<button type="button" class="luka-btn sm primary" data-mkt-open="period-new">+ 新建充值加赠</button>`
      : '';
    return `<div class="luka-page-head">
      <div>
        <h1>活动与周签排期</h1>
        <p class="luka-field-hint" style="margin:2px 0 0">统一管理全站充值加赠、每周 7 日签到排期与前台活动开关（默认只读，点按钮弹窗修改）</p>
      </div>
      ${renderTopActions(primaryBtn)}
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <div class="luka-tab-bar" role="tablist">
      <button type="button" class="luka-tab-btn ${tab === 'periods' ? 'active' : ''}" data-mkt-camp-tab="periods">限时充值加赠</button>
      <button type="button" class="luka-tab-btn ${tab === 'weekly' ? 'active' : ''}" data-mkt-camp-tab="weekly">每周 7 日签到</button>
      <button type="button" class="luka-tab-btn ${tab === 'display' ? 'active' : ''}" data-mkt-camp-tab="display">前台开关与首充提醒</button>
    </div>
    ${tab === 'weekly' ? renderWeeklyReadOnly(state) : tab === 'display' ? renderDisplaySwitchesReadOnly() : renderPeriodsReadOnly()}
    ${renderEditModal(state)}${renderConfirmModal(state)}`;
  }

  // ==================== 页面 3：卡券模板与定向发奖 ====================
  function renderVouchers(state) {
    const tab = state.mktVoucherTab || 'templates';
    PR.releaseExpiredVouchers();
    const allVouchers = wallets.all().filter(v => v.site === 'TH');
    const primaryBtn = tab === 'templates'
      ? `<button type="button" class="luka-btn sm primary" data-mkt-open="tpl-new">+ 新建卡券模板</button>`
      : tab === 'issue'
        ? `<button type="button" class="luka-btn sm primary" data-mkt-open="voucher-issue">+ 发起定向发券</button>`
        : `<button type="button" class="luka-btn sm primary" data-mkt-open="gift-issue">+ 发起直发赠金</button>`;

    let content = '';
    if (tab === 'templates') {
      content = `<section class="luka-card">
        <h2 class="luka-card-title">卡券模板库</h2>
        <p class="luka-field-hint">统一管理运费抵扣券与充值加赠券模板，供活动排期与人工发券直接引用。</p>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>模板名称</th><th>使用场景</th><th>券类型</th><th>优惠规则说明</th><th>默认效期</th><th>关联预算池</th><th>已发张数</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>${VOUCHER_TEMPLATES.map(t => `<tr>
            <td><strong>${D.esc(t.name)}</strong><div class="luka-field-hint mono">${D.esc(t.code)}</div></td>
            <td><span class="l-badge ${t.scene === 'SHIPPING' ? 'blue' : t.scene === 'TOPUP' ? 'amber' : 'gray'}">${D.esc(SCENE_LABELS[t.scene] || t.scene)}</span></td>
            <td>${D.esc(TYPE_LABELS[t.type] || t.type)}</td>
            <td>${D.esc(describeTemplateRule(t))}</td>
            <td class="num">${t.defaultDays} 天</td>
            <td>${D.esc(poolNameByCode(t.poolCode))}</td>
            <td class="num">${t.issuedCount}</td>
            <td><span class="l-badge ${t.status === 'ACTIVE' ? 'blue' : 'gray'}">${t.status === 'ACTIVE' ? '已启用' : '草稿'}</span></td>
            <td style="white-space:nowrap">
              <button type="button" class="luka-btn sm" data-mkt-open="tpl-edit" data-tpl-code="${D.esc(t.code)}">编辑</button>
              <button type="button" class="luka-btn sm" style="margin-left:4px" data-mkt-action="tpl-toggle" data-tpl-code="${D.esc(t.code)}">${t.status === 'ACTIVE' ? '停用' : '启用'}</button>
            </td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>`;
    } else if (tab === 'issue') {
      const pv = state.pendingMktVoucher;
      content = `${pv ? `<div class="luka-toast is-info" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <span><strong>待复核发券工单：</strong>${D.esc(pv.caseRef)} · 收券人 ${D.esc(pv.uid)} · ${D.esc(pv.tplName)}（发起人：${D.esc(pv.maker)}）</span>
        <div style="display:flex;gap:6px">
          <button type="button" class="luka-btn sm primary" data-mkt-open="voucher-review">去复核（第二签）</button>
          <button type="button" class="luka-btn sm danger-ghost" data-mkt-action="voucher-reject">驳回</button>
        </div>
      </div>` : ''}
      <section class="luka-card">
        <h2 class="luka-card-title">已发放玩家卡券列表</h2>
        <p class="luka-field-hint">仅「可用」状态的卡券支持人工作废，作废后立即释放对应预算池预留额度。</p>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>券码</th><th>玩家 UID</th><th>券类型</th><th>优惠说明</th><th style="text-align:right">预算担保</th><th>来源 / 工单</th><th>到期日</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>${allVouchers.map(v => {
            const ship = v.type === 'SHIPPING_BASE_WAIVER';
            const cap = v.maxDiscountRM || v.reservedRM;
            const terms = ship ? (v.maxDiscountRM ? `抵扣基础运费（上限 ${money(v.maxDiscountRM)}）` : '免 1 卡箱基础运费')
              : `充值满 ${money(v.minTopupRM)} 加赠 ${v.bonusPermille / 10}%`;
            return `<tr>
              <td class="mono">${D.esc(v.code)}</td>
              <td class="mono">${D.esc(v.uid || 'USR-7F3A91')}</td>
              <td>${ship ? '运费抵扣券' : '充值加赠券'}</td>
              <td>${D.esc(terms)}</td>
              <td class="num" style="text-align:right">${money(cap)}</td>
              <td>${D.esc(VOUCHER_SRC[v.source] || v.source)}${v.case_ref ? `<div class="luka-field-hint mono">${D.esc(v.case_ref)}</div>` : ''}</td>
              <td class="num">${D.esc(v.expiresAt)}</td>
              <td><span class="l-badge ${v.status === 'AVAILABLE' ? 'blue' : 'gray'}">${D.esc(VOUCHER_STATE[v.status] || v.status)}</span></td>
              <td>${v.status === 'AVAILABLE' ? `<button type="button" class="luka-btn sm danger-ghost" data-mkt-action="voucher-void" data-voucher-id="${D.esc(v.id)}" data-voucher-code="${D.esc(v.code)}">作废</button>` : '—'}</td>
            </tr>`;
          }).join('') || '<tr><td colspan="9">暂无已发放卡券</td></tr>'}</tbody>
        </table></div>
      </section>`;
    } else {
      const pg = state.pendingMktGift;
      content = `${pg ? `<div class="luka-toast is-info" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <span><strong>待复核直发工单：</strong>${D.esc(pg.caseRef)} · 收款人 ${D.esc(pg.uid)} · ${money(pg.amountRM)}（发起人：${D.esc(pg.maker)}）</span>
        <div style="display:flex;gap:6px">
          <button type="button" class="luka-btn sm primary" data-mkt-open="gift-review">去复核（第二签）</button>
          <button type="button" class="luka-btn sm danger-ghost" data-mkt-action="gift-reject">驳回</button>
        </div>
      </div>` : ''}
      <section class="luka-card">
        <h2 class="luka-card-title">后台直发赠金记录</h2>
        <p class="luka-field-hint">所有直发赠金均经过两位不同管理员双签复核；按收款人是否已首充自动入账对应赠金桶。</p>
        <div class="luka-table-wrap"><table class="luka-table">
          <thead><tr><th>单号</th><th>目标玩家 UID</th><th style="text-align:right">发放金额</th><th>工单号与发放原因</th><th>双签复核人</th><th>发放时间</th></tr></thead>
          <tbody>${PR.ADMIN_GIFTS.map(g => `<tr>
            <td class="mono">${D.esc(g.id)}</td>
            <td class="mono">${D.esc(g.uid)}</td>
            <td class="num" style="text-align:right"><strong>${money(g.amountRM)}</strong></td>
            <td>${D.esc(g.ref)} · ${D.esc(g.reason)}</td>
            <td><span class="l-badge blue">${D.esc(g.dualSign)}</span></td>
            <td class="num">${D.esc(g.at)}</td>
          </tr>`).join('') || '<tr><td colspan="6">暂无直发记录</td></tr>'}</tbody>
        </table></div>
      </section>`;
    }

    return `<div class="luka-page-head">
      <div>
        <h1>卡券模板与定向发奖</h1>
        <p class="luka-field-hint" style="margin:2px 0 0">统一管理卡券模板、人工定向发券与客诉直发赠金（默认只读，所有写入均需弹窗与二次确认）</p>
      </div>
      ${renderTopActions(primaryBtn)}
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <div class="luka-tab-bar" role="tablist">
      <button type="button" class="luka-tab-btn ${tab === 'templates' ? 'active' : ''}" data-mkt-voucher-tab="templates">卡券模板库 (${VOUCHER_TEMPLATES.length})</button>
      <button type="button" class="luka-tab-btn ${tab === 'issue' ? 'active' : ''}" data-mkt-voucher-tab="issue">定向发券与玩家卡券</button>
      <button type="button" class="luka-tab-btn ${tab === 'gift' ? 'active' : ''}" data-mkt-voucher-tab="gift">后台直发赠金</button>
    </div>
    ${content}
    ${renderEditModal(state)}${renderConfirmModal(state)}`;
  }

  // ==================== 页面 4：兑换码中心 ====================
  function renderRedeem(state) {
    return `<div class="luka-page-head">
      <div>
        <h1>口令兑换码中心</h1>
        <p class="luka-field-hint" style="margin:2px 0 0">管理运营口令兑换码与核销审计；列表仅展示安全掩码，绝不计入实付或解锁首充</p>
      </div>
      ${renderTopActions(`<button type="button" class="luka-btn sm primary" data-mkt-open="code-create">+ 新建兑换码</button>`)}
    </div>
    ${state.opsToast ? `<div class="luka-toast ${state.opsToastType === 'err' ? 'is-err' : state.opsToastType === 'info' ? 'is-info' : ''}">${D.esc(state.opsToast)}</div>` : ''}
    <section class="luka-card">
      <div class="promo-toolbar">
        <h2 class="luka-card-title" style="margin:0">兑换码列表</h2>
        <span class="l-badge gray num">归属预算池已用 ${money(PR.PROMO_FINANCE.redeemEscrowUsedRM)} / ${money(PR.PROMO_FINANCE.redeemEscrowCapRM)}</span>
      </div>
      <div class="luka-table-wrap"><table class="luka-table">
        <thead><tr><th>口令掩码</th><th style="text-align:right">单次赠金</th><th>核销进度</th><th>首充要求</th><th>有效期至</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${PR.REDEEM_CODES.map(c => {
          const active = c.status === 'ACTIVE';
          const ended = c.expiresAt < PR.getClockDate();
          const used = c.usedCount >= c.maxUses;
          return `<tr>
            <td class="mono"><strong>${D.esc(c.mask)}</strong></td>
            <td class="num" style="text-align:right"><strong>${money(c.rewardRM)}</strong></td>
            <td class="num">${c.usedCount} / ${c.maxUses}</td>
            <td>${c.minPaidTopupRequired ? '须已首充' : '不限（未首充入锁定体验金）'}</td>
            <td class="num">${D.esc(c.expiresAt)}</td>
            <td><span class="l-badge ${active && !ended && !used ? 'blue' : 'gray'}">${ended ? '已过期' : used ? '已兑完' : active ? '已启用' : '已停用'}</span></td>
            <td style="white-space:nowrap">
              <button type="button" class="luka-btn sm" data-mkt-open="code-audit" data-code-id="${D.esc(c.id)}">核销明细</button>
              <button type="button" class="luka-btn sm" style="margin-left:4px" data-mkt-action="code-toggle" data-code-id="${D.esc(c.id)}" ${ended || used ? 'disabled' : ''}>${active ? '停用' : '启用'}</button>
            </td>
          </tr>`;
        }).join('') || '<tr><td colspan="7">暂无兑换码</td></tr>'}</tbody>
      </table></div>
    </section>
    ${renderEditModal(state)}${renderConfirmModal(state)}`;
  }

  // ==================== 事件绑定（统一经二次确认弹窗落库） ====================
  function bindEvents(mount, state, rerender) {
    // Tabs & filters
    mount.querySelectorAll('[data-mkt-camp-tab]').forEach(b => b.onclick = () => { state.mktCampTab = b.dataset.mktCampTab; state.opsToast = ''; rerender(); });
    mount.querySelectorAll('[data-mkt-voucher-tab]').forEach(b => b.onclick = () => { state.mktVoucherTab = b.dataset.mktVoucherTab; state.opsToast = ''; rerender(); });
    mount.querySelectorAll('[data-mkt-week]').forEach(b => b.onclick = () => { state.mktWeekStart = b.dataset.mktWeek; state.opsToast = ''; rerender(); });
    const gFilter = mount.querySelector('#mkt-grant-filter');
    if (gFilter) gFilter.onchange = e => { state.mktGrantFilter = e.target.value; rerender(); };

    // Guide quick jump
    mount.querySelectorAll('[data-guide-goto]').forEach(b => b.onclick = () => {
      const v = b.dataset.guideGoto, t = b.dataset.guideTab;
      state.mktModal = null; state.mktConfirm = null; state.adminView = v;
      if (v === 'mkt-campaigns' && t) state.mktCampTab = t;
      if (v === 'mkt-vouchers' && t) state.mktVoucherTab = t;
      rerender();
    });

    // Open edit / guide / audit modals
    mount.querySelectorAll('[data-mkt-open]').forEach(b => b.onclick = () => {
      const k = b.dataset.mktOpen;
      state.opsToast = '';
      if (k === 'guide') state.mktModal = { kind: 'guide' };
      else if (k === 'pool-fund') state.mktModal = { kind: 'pool-fund', poolCode: b.dataset.poolCode || ESCROW_POOLS[0].poolCode };
      else if (k === 'pool-review') state.mktModal = { kind: 'pool-review' };
      else if (k === 'period-new') {
        const sat = PR.addDays(PR.getCurrentWeekStart(), 5);
        const start = sat > PR.getClockDate() ? sat : PR.addWeeks(sat, 1);
        state.mktModal = { kind: 'period-edit', isNew: true, data: { startsAt: start, endsAt: PR.addDays(start, 3), bonusPermille: 50, minTopupRM: 50, maxTopupRM: 500, bonusCapRM: 25, maxUsesPerUser: 1, escrowCapRM: 10000 } };
      } else if (k === 'period-edit') {
        const gp = PR.GLOBAL_BONUS_PERIODS.find(p => p.id === b.dataset.periodId);
        if (gp) state.mktModal = { kind: 'period-edit', isNew: false, data: { ...gp } };
      } else if (k === 'weekly-meta') state.mktModal = { kind: 'weekly-meta', weekStart: b.dataset.week };
      else if (k === 'weekly-day') state.mktModal = { kind: 'weekly-day', weekStart: b.dataset.week, dayNo: Number(b.dataset.day) };
      else if (k === 'tpl-new') state.mktModal = { kind: 'tpl-edit', isNew: true, tplType: 'SHIPPING_1BOX_FREE', data: { defaultDays: 15, poolCode: ESCROW_POOLS[2].poolCode, spec: {} } };
      else if (k === 'tpl-edit') {
        const t = VOUCHER_TEMPLATES.find(item => item.code === b.dataset.tplCode);
        if (t) state.mktModal = { kind: 'tpl-edit', isNew: false, tplType: t.type, data: { ...t, spec: { ...(t.spec || {}) } } };
      } else if (k === 'voucher-issue') state.mktModal = { kind: 'voucher-issue' };
      else if (k === 'voucher-review') state.mktModal = { kind: 'voucher-review' };
      else if (k === 'gift-issue') state.mktModal = { kind: 'gift-issue' };
      else if (k === 'gift-review') state.mktModal = { kind: 'gift-review' };
      else if (k === 'code-create') state.mktModal = { kind: 'code-create' };
      else if (k === 'code-audit') state.mktModal = { kind: 'code-audit', codeId: b.dataset.codeId };
      rerender();
    });

    // Dynamic type switch inside edit modal (preserve modal open)
    const retype = mount.querySelector('[data-modal-retype]');
    if (retype && state.mktModal) {
      retype.onchange = e => {
        if (retype.dataset.modalRetype === 'weekly-day') state.mktModal.dayType = e.target.value;
        if (retype.dataset.modalRetype === 'tpl-edit') state.mktModal.tplType = e.target.value;
        rerender();
      };
    }

    // Close modals
    mount.querySelectorAll('[data-mkt-close-modal]').forEach(b => b.onclick = () => { state.mktModal = null; state.mktConfirm = null; rerender(); });

    // Row actions -> ALWAYS open secondary confirmation dialog first!
    mount.querySelectorAll('[data-mkt-action]').forEach(b => b.onclick = () => {
      const act = b.dataset.mktAction;
      if (act === 'pool-cancel' && state.pendingPoolFund) {
        state.mktConfirm = {
          title: '确认撤回预算池注资申请？',
          warning: '撤回后该笔注资申请作废，预算池余额不变。',
          lines: [{ k: '目标预算池', v: poolNameByCode(state.pendingPoolFund.poolCode) }, { k: '申请金额', v: money(state.pendingPoolFund.addRM) }],
          okLabel: '确认撤回', danger: true,
          onConfirm: () => { state.pendingPoolFund = null; state.opsToastType = 'info'; state.opsToast = '已撤回预算池注资申请。'; }
        };
      } else if (act === 'period-toggle') {
        const gp = PR.GLOBAL_BONUS_PERIODS.find(p => p.id === b.dataset.periodId);
        if (!gp) return;
        const nextAct = !gp.active;
        state.mktConfirm = {
          title: nextAct ? '确认启用该充值加赠时段？' : '确认暂停该充值加赠时段？',
          warning: nextAct ? '启用后玩家在有效期内实付充值将参与加赠择优。' : '暂停后新充值不再享受此活动，已发放赠金不受影响。',
          lines: [{ k: '活动编号', v: gp.id }, { k: '生效日期', v: `${gp.startsAt} 至 ${gp.endsAt}` }, { k: '变更后状态', v: nextAct ? '启用' : '暂停' }],
          okLabel: nextAct ? '确认启用' : '确认暂停', danger: !nextAct,
          onConfirm: () => {
            const res = window.PV_ADMIN_PROMOS.savePeriod(gp.id, { active: nextAct });
            state.opsToastType = res.ok ? '' : 'err';
            state.opsToast = res.ok ? `活动 ${gp.id} 已${nextAct ? '启用' : '暂停'}。` : res.msg;
          }
        };
      } else if (act === 'weekly-toggle') {
        const rec = PR.getWeekRecord(b.dataset.week);
        const nextEn = !rec.enabled;
        state.mktConfirm = {
          title: nextEn ? '确认启用本周签到排期？' : '确认暂停本周签到排期？',
          warning: nextEn ? '启用后玩家端福利中心立即展示当周签到任务。' : '暂停后玩家端隐藏签到入口，已领取记录完整保留。',
          lines: [{ k: '自然周起始', v: rec.weekStart }, { k: '门槛 / 预算', v: `${money(rec.minTopupRM)} / ${money(rec.maxBudgetRM)}` }, { k: '变更后状态', v: nextEn ? '启用' : '暂停' }],
          okLabel: nextEn ? '确认启用' : '确认暂停', danger: !nextEn,
          onConfirm: () => { rec.enabled = nextEn; rec.configured = true; state.opsToastType = ''; state.opsToast = `周签（${rec.weekStart}）已${nextEn ? '启用' : '暂停'}。`; }
        };
      } else if (act === 'mod-toggle') {
        const mod = (D.CAMPAIGN_MODULES || []).find(m => m.id === b.dataset.modId);
        if (!mod) return;
        const nextOn = !mod.plugged;
        state.mktConfirm = {
          title: nextOn ? `确认启用「${mod.zhTitle}」展示？` : `确认暂停「${mod.zhTitle}」展示？`,
          warning: '变更会实时同步至消费端活动福利页。',
          lines: [{ k: '活动名称', v: mod.zhTitle }, { k: '目标状态', v: nextOn ? '前台展示中' : '前台已暂停' }],
          okLabel: nextOn ? '确认启用' : '确认暂停', danger: !nextOn,
          onConfirm: () => { mod.plugged = nextOn; state.opsToastType = ''; state.opsToast = `「${mod.zhTitle}」已${nextOn ? '开启展示' : '暂停展示'}。`; }
        };
      } else if (act === 'welcome-toggle') {
        const nextOn = !D.CMS_CONFIG.welcomeEnabled;
        state.mktConfirm = {
          title: nextOn ? '确认开启顶栏首充提醒？' : '确认关闭顶栏首充提醒？',
          warning: '将同步影响未首充玩家的顶部导航栏按钮样式。',
          lines: [{ k: '配置项', v: '顶栏首充礼遇提醒按钮' }, { k: '目标状态', v: nextOn ? '显示' : '隐藏' }],
          okLabel: '确认修改', danger: !nextOn,
          onConfirm: () => { D.CMS_CONFIG.welcomeEnabled = nextOn; state.opsToastType = ''; state.opsToast = `顶栏首充提醒已${nextOn ? '开启' : '关闭'}。`; }
        };
      } else if (act === 'tpl-toggle') {
        const t = VOUCHER_TEMPLATES.find(item => item.code === b.dataset.tplCode);
        if (!t) return;
        const nextSt = t.status === 'ACTIVE' ? 'DRAFT' : 'ACTIVE';
        state.mktConfirm = {
          title: nextSt === 'ACTIVE' ? '确认启用该卡券模板？' : '确认停用该卡券模板？',
          warning: nextSt === 'ACTIVE' ? '启用后可被活动与人工发券引用。' : '停用后不可继续按此模板发新券，已发出的玩家卡券不受影响。',
          lines: [{ k: '模板名称', v: t.name }, { k: '规则', v: describeTemplateRule(t) }, { k: '目标状态', v: nextSt === 'ACTIVE' ? '已启用' : '草稿（停用）' }],
          okLabel: nextSt === 'ACTIVE' ? '确认启用' : '确认停用', danger: nextSt !== 'ACTIVE',
          onConfirm: () => { t.status = nextSt; state.opsToastType = ''; state.opsToast = `卡券模板「${t.name}」已${nextSt === 'ACTIVE' ? '启用' : '停用'}。`; }
        };
      } else if (act === 'voucher-reject' && state.pendingMktVoucher) {
        const pv = state.pendingMktVoucher;
        state.mktConfirm = {
          title: '确认驳回该定向发券工单？',
          warning: '驳回后不会向玩家发放卡券，预算池不扣减。',
          lines: [{ k: '工单号', v: pv.caseRef }, { k: '目标玩家', v: pv.uid }, { k: '卡券', v: pv.tplName }],
          okLabel: '确认驳回', danger: true,
          onConfirm: () => { state.pendingMktVoucher = null; state.opsToastType = 'info'; state.opsToast = `已驳回发券工单 ${pv.caseRef}。`; }
        };
      } else if (act === 'voucher-void') {
        const vid = b.dataset.voucherId, vcode = b.dataset.voucherCode;
        state.mktConfirm = {
          title: '确认作废该玩家可用卡券？',
          warning: '作废不可逆，玩家卡券包立即失效并自动释放预算池对应预留额度。',
          lines: [{ k: '券码', v: vcode }],
          okLabel: '确认作废', danger: true,
          onConfirm: async () => {
            const res = await PR.revokeVoucher(vid, state.adminScope || 'ALL');
            state.opsToastType = res.ok ? '' : 'err';
            state.opsToast = res.ok ? `卡券 ${vcode} 已作废并释放预留预算。` : res.msg;
          }
        };
      } else if (act === 'gift-reject' && state.pendingMktGift) {
        const pg = state.pendingMktGift;
        state.mktConfirm = {
          title: '确认驳回该直发赠金工单？',
          warning: '驳回后不会向玩家钱包入账。',
          lines: [{ k: '工单号', v: pg.caseRef }, { k: '目标玩家', v: pg.uid }, { k: '金额', v: money(pg.amountRM) }],
          okLabel: '确认驳回', danger: true,
          onConfirm: () => { state.pendingMktGift = null; state.opsToastType = 'info'; state.opsToast = `已驳回直发工单 ${pg.caseRef}。`; }
        };
      } else if (act === 'code-toggle') {
        const c = PR.REDEEM_CODES.find(item => item.id === b.dataset.codeId);
        if (!c) return;
        const nextSt = c.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
        state.mktConfirm = {
          title: nextSt === 'ACTIVE' ? '确认重新启用该兑换码？' : '确认停用该兑换码？',
          warning: nextSt === 'ACTIVE' ? '启用后符合条件的玩家可继续核销。' : '停用后新玩家无法再核销，已核销记录保持不变。',
          lines: [{ k: '口令掩码', v: c.mask }, { k: '单次赠金', v: money(c.rewardRM) }, { k: '目标状态', v: nextSt === 'ACTIVE' ? '已启用' : '已停用' }],
          okLabel: nextSt === 'ACTIVE' ? '确认启用' : '确认停用', danger: nextSt !== 'ACTIVE',
          onConfirm: () => { c.status = nextSt; state.opsToastType = ''; state.opsToast = `兑换码 ${c.mask} 已${nextSt === 'ACTIVE' ? '启用' : '停用'}。`; }
        };
      }
      rerender();
    });

    // Modal form submit -> validate & open secondary confirmation modal (NEVER write directly!)
    const mForm = mount.querySelector('#mkt-modal-form');
    if (mForm && state.mktModal) {
      mForm.onsubmit = e => {
        e.preventDefault();
        const errEl = mount.querySelector('#mkt-modal-err');
        const setErr = msg => { if (errEl) errEl.textContent = msg; };
        setErr('');
        const fd = new FormData(mForm);
        const m = state.mktModal;

        if (m.kind === 'pool-fund') {
          const poolCode = String(fd.get('poolCode')), addRM = Number(fd.get('addRM')), maker = String(fd.get('maker')), note = String(fd.get('note') || '').trim();
          if (!(addRM > 0)) return setErr('请输入大于 0 的注资金额。');
          state.mktConfirm = {
            title: '二次确认：提交预算池注资申请（1/2）',
            warning: '提交后需由另一位不同管理员完成二次复核才会实际增加预算。',
            lines: [{ k: '目标预算池', v: poolNameByCode(poolCode) }, { k: '追加注资', v: money(addRM) }, { k: '发起人', v: maker }, { k: '备注', v: note }],
            okLabel: '确认提交至复核队列',
            onConfirm: () => { state.pendingPoolFund = { poolCode, addRM, maker, note }; state.mktModal = null; state.opsToastType = 'info'; state.opsToast = '注资申请已提交（1/2），等待另一位管理员复核。'; }
          };
        } else if (m.kind === 'pool-review') {
          const checker = String(fd.get('checker') || ''), pf = state.pendingPoolFund;
          if (!checker || checker === pf.maker) return setErr('请选择与发起人不同的复核管理员。');
          state.mktConfirm = {
            title: '二次确认：通过双签并增加预算池额度（2/2）',
            warning: '确认后立即增加对应预算池的可用预算上限，并写入操作审计日志。',
            lines: [{ k: '目标预算池', v: poolNameByCode(pf.poolCode) }, { k: '注资金额', v: money(pf.addRM) }, { k: '双签人', v: `${pf.maker} + ${checker}` }],
            okLabel: '确认入池',
            onConfirm: () => {
              const p = ESCROW_POOLS.find(x => x.poolCode === pf.poolCode);
              if (p) p.budgetRM += pf.addRM;
              state.pendingPoolFund = null; state.mktModal = null; state.opsToastType = '';
              state.opsToast = `双签通过：${p.name} 已成功注资 ${money(pf.addRM)}。`;
            }
          };
        } else if (m.kind === 'period-edit') {
          const minTopupRM = Number(fd.get('minTopupRM'));
          const bonusPermille = Math.round(Number(fd.get('pct')) * 10);
          const bonusCapRM = Number(fd.get('bonusCapRM'));
          // Demo 底层兼容字段：由最高赠金与比例自动派生，无需运营手动填写参与计奖上限
          const derivedMaxTopupRM = Math.max(minTopupRM, Math.ceil((bonusCapRM * 1000) / Math.max(1, bonusPermille)));
          const patch = {
            startsAt: String(fd.get('startsAt')), endsAt: String(fd.get('endsAt')),
            bonusPermille, minTopupRM, maxTopupRM: derivedMaxTopupRM,
            bonusCapRM, maxUsesPerUser: Number(fd.get('maxUsesPerUser')),
            escrowCapRM: Number(fd.get('escrowCapRM'))
          };
          if (patch.endsAt < patch.startsAt || !(minTopupRM > 0) || !(bonusCapRM > 0)) return setErr('请检查起止日期、最低充值与单笔最高赠金。');
          state.mktConfirm = {
            title: m.isNew ? '二次确认：创建并发布限时充值加赠' : '二次确认：保存充值加赠排期变更',
            warning: '确认后将按设定日期对玩家端收银台生效。',
            lines: [
              { k: '生效日期', v: `${patch.startsAt} 至 ${patch.endsAt}` },
              { k: '加赠规则', v: `满 ${money(patch.minTopupRM)} 加赠 ${patch.bonusPermille / 10}%（封顶 ${money(patch.bonusCapRM)}）` },
              { k: '每人限次 / 预算', v: `${patch.maxUsesPerUser} 次 / ${money(patch.escrowCapRM)}` }
            ],
            okLabel: '确认保存',
            onConfirm: () => {
              const res = window.PV_ADMIN_PROMOS.savePeriod(m.isNew ? '' : m.data.id, patch);
              if (!res.ok) { state.opsToastType = 'err'; state.opsToast = res.msg; return; }
              state.mktModal = null; state.opsToastType = ''; state.opsToast = `限时充值加赠 ${res.period.id} 已保存。`;
            }
          };
        } else if (m.kind === 'weekly-meta') {
          const minTopupRM = Number(fd.get('minTopupRM')), maxBudgetRM = Number(fd.get('maxBudgetRM'));
          if (minTopupRM < 0 || !(maxBudgetRM > 0)) return setErr('请填写有效的实付门槛与预算上限。');
          state.mktConfirm = {
            title: '二次确认：修改当周签到参数',
            warning: '将更新本周签到实付门槛与预算上限。',
            lines: [{ k: '自然周', v: m.weekStart }, { k: '累计实付门槛', v: minTopupRM > 0 ? money(minTopupRM) : '免费周（฿0）' }, { k: '周预算上限', v: money(maxBudgetRM) }],
            okLabel: '确认修改',
            onConfirm: () => {
              const rec = PR.getWeekRecord(m.weekStart);
              rec.minTopupRM = minTopupRM; rec.maxBudgetRM = maxBudgetRM; rec.configured = true;
              state.mktModal = null; state.opsToastType = ''; state.opsToast = `周签（${m.weekStart}）参数已更新。`;
            }
          };
        } else if (m.kind === 'weekly-day') {
          const type = String(fd.get('type')), isGrandPrize = fd.get('isGrandPrize') === 'on';
          const patch = { type, isGrandPrize };
          let desc = '';
          if (type === 'CREDITS') {
            patch.valueRM = Number(fd.get('valueRM'));
            if (!(patch.valueRM > 0)) return setErr('赠金金额必须大于 0。');
            desc = `站内赠金 ${money(patch.valueRM)}`;
          } else if (type === 'SHIPPING_VOUCHER') {
            patch.maxDiscountRM = Number(fd.get('maxDiscountRM') || 0);
            patch.validDays = Number(fd.get('validDays') || 30);
            desc = (patch.maxDiscountRM > 0 ? `运费券封顶 ${money(patch.maxDiscountRM)}` : '免 1 卡箱基础运费券') + `（${patch.validDays} 天）`;
          } else {
            patch.bonusPermille = Math.round(Number(fd.get('pct')) * 10);
            patch.minTopupRM = Number(fd.get('minTopupRM'));
            patch.maxDiscountRM = Number(fd.get('maxDiscountRM'));
            patch.validDays = Number(fd.get('validDays') || 14);
            desc = `充值满 ${money(patch.minTopupRM)} 加赠 ${patch.bonusPermille / 10}%（封顶 ${money(patch.maxDiscountRM)}）`;
          }
          state.mktConfirm = {
            title: `二次确认：修改第 ${m.dayNo} 天签到奖励`,
            warning: '仅影响后续未领取的玩家，已领记录不变。',
            lines: [{ k: '自然周 / 天次', v: `${m.weekStart} 第 ${m.dayNo} 天` }, { k: '新奖励内容', v: desc }, { k: '本周大奖角标', v: isGrandPrize ? '是' : '否' }],
            okLabel: '确认保存',
            onConfirm: () => {
              const rec = PR.getWeekRecord(m.weekStart);
              const day = rec.days.find(d => d.dayNo === m.dayNo);
              if (day) Object.assign(day, patch);
              state.mktModal = null; state.opsToastType = ''; state.opsToast = `已更新第 ${m.dayNo} 天签到奖励。`;
            }
          };
        } else if (m.kind === 'tpl-edit') {
          const name = String(fd.get('name') || '').trim(), type = String(fd.get('type')), poolCode = String(fd.get('poolCode')), defaultDays = Number(fd.get('defaultDays'));
          if (!name) return setErr('请填写模板名称。');
          let scene = 'SHIPPING', spec = {};
          if (type === 'SHIPPING_1BOX_FREE') { scene = 'SHIPPING'; spec = { waiveBoxes: Number(fd.get('waiveBoxes') || 1), maxDiscountRM: Number(fd.get('maxDiscountRM') || 0) }; }
          else { scene = 'TOPUP'; spec = { minTopupRM: Number(fd.get('minTopupRM')), bonusPct: Number(fd.get('bonusPct')), maxBonusRM: Number(fd.get('maxBonusRM')) }; }
          const preview = { name, scene, type, poolCode, defaultDays, spec };
          state.mktConfirm = {
            title: m.isNew ? '二次确认：保存新建卡券模板' : `二次确认：更新卡券模板（${m.data.code}）`,
            warning: '修改模板不会回溯篡改已经发给玩家的旧卡券。',
            lines: [{ k: '模板名称', v: name }, { k: '使用场景 / 类型', v: `${SCENE_LABELS[scene]} · ${TYPE_LABELS[type]}` }, { k: '优惠规则', v: describeTemplateRule(preview) }, { k: '默认有效期 / 预算池', v: `${defaultDays} 天 · ${poolNameByCode(poolCode)}` }],
            okLabel: '确认保存模板',
            onConfirm: () => {
              if (m.isNew) {
                const code = 'TPL-' + String(VOUCHER_TEMPLATES.length + 1).padStart(2, '0');
                VOUCHER_TEMPLATES.unshift({ code, ...preview, status: 'ACTIVE', issuedCount: 0 });
                state.opsToast = `卡券模板「${name}」已创建并启用。`;
              } else {
                const target = VOUCHER_TEMPLATES.find(x => x.code === m.data.code);
                if (target) Object.assign(target, preview);
                state.opsToast = `卡券模板「${name}」已更新。`;
              }
              state.mktModal = null; state.opsToastType = '';
            }
          };
        } else if (m.kind === 'voucher-issue') {
          const uid = String(fd.get('uid')), tplCode = String(fd.get('tplCode')), caseRef = String(fd.get('caseRef') || '').trim().toUpperCase(), maker = String(fd.get('maker')), reason = String(fd.get('reason') || '').trim();
          const tpl = VOUCHER_TEMPLATES.find(x => x.code === tplCode);
          if (!uid || !tpl || !caseRef || !reason) return setErr('请完整选择玩家、模板并填写工单号与原因。');
          const reserveRM = tpl.type === 'TOPUP_BONUS' ? (tpl.spec.maxBonusRM || 25) : (tpl.spec.maxDiscountRM || 45);
          state.mktConfirm = {
            title: '二次确认：提交定向发券工单（1/2）',
            warning: '提交后进入待复核队列，需由另一位管理员确认才会发到玩家账号。',
            lines: [{ k: '唯一工单号', v: caseRef }, { k: '目标玩家 UID', v: uid }, { k: '卡券模板', v: `${tpl.name}（${tpl.defaultDays} 天）` }, { k: '预计预留预算', v: money(reserveRM) }, { k: '发起人 / 原因', v: `${maker} · ${reason}` }],
            okLabel: '确认提交复核',
            onConfirm: () => {
              state.pendingMktVoucher = { uid, tplCode, tplName: tpl.name, tplType: tpl.type, days: tpl.defaultDays, reserveRM, caseRef, maker, reason, spec: tpl.spec };
              state.mktModal = null; state.opsToastType = 'info'; state.opsToast = `定向发券工单 ${caseRef} 已提交（1/2），等待复核。`;
            }
          };
        } else if (m.kind === 'voucher-review') {
          const checker = String(fd.get('checker') || ''), pv = state.pendingMktVoucher;
          if (!checker || checker === pv.maker) return setErr('请选择与发起人不同的复核管理员。');
          state.mktConfirm = {
            title: '二次确认：通过复核并立即发放卡券（2/2）',
            warning: '确认后卡券立即进入玩家卡券包，并占用对应预算池预留额度。',
            lines: [{ k: '工单号', v: pv.caseRef }, { k: '目标玩家', v: pv.uid }, { k: '发放卡券', v: pv.tplName }, { k: '双签人', v: `${pv.maker} + ${checker}` }],
            okLabel: '确认发放',
            onConfirm: () => {
              const tpl = VOUCHER_TEMPLATES.find(x => x.code === pv.tplCode);
              if (tpl) tpl.issuedCount += 1;
              REWARD_GRANTS.unshift({ id: 'GRT-1223-' + String(REWARD_GRANTS.length + 10).padStart(3, '0'), domain: 'ADMIN_GRANT', trigger: `工单 ${pv.caseRef}`, uid: pv.uid, kind: '玩家卡券', detail: pv.tplName, amountRM: pv.reserveRM, poolName: '卡券 / 兑换码 / 客诉直发池', at: PR.getClockDate() + ' 刚刚' });
              state.pendingMktVoucher = null; state.mktModal = null; state.opsToastType = '';
              state.opsToast = `双签通过：已向 ${pv.uid} 发放「${pv.tplName}」（${pv.caseRef}）。`;
            }
          };
        } else if (m.kind === 'gift-issue') {
          const uid = String(fd.get('uid')), amountRM = Number(fd.get('amountRM')), caseRef = String(fd.get('caseRef') || '').trim().toUpperCase(), maker = String(fd.get('maker')), reason = String(fd.get('reason') || '').trim();
          if (!uid || !(amountRM > 0) || !caseRef || !reason) return setErr('请完整填写玩家、金额、工单号与原因。');
          state.mktConfirm = {
            title: '二次确认：提交直发赠金工单（1/2）',
            warning: '提交后不会立即入账，需另一位管理员完成二次复核。',
            lines: [{ k: '工单号', v: caseRef }, { k: '目标玩家 UID', v: uid }, { k: '直发金额', v: money(amountRM) }, { k: '发起人 / 原因', v: `${maker} · ${reason}` }],
            okLabel: '确认提交复核',
            onConfirm: () => { state.pendingMktGift = { uid, amountRM, caseRef, maker, reason }; state.mktModal = null; state.opsToastType = 'info'; state.opsToast = `直发工单 ${caseRef} 已提交（1/2），等待复核。`; }
          };
        } else if (m.kind === 'gift-review') {
          const checker = String(fd.get('checker') || ''), pg = state.pendingMktGift;
          if (!checker || checker === pg.maker) return setErr('请选择与发起人不同的复核管理员。');
          state.mktConfirm = {
            title: '二次确认：通过复核并立即入账赠金（2/2）',
            warning: '确认后立即向该玩家钱包入账并扣减预算池余额。',
            lines: [{ k: '工单号', v: pg.caseRef }, { k: '目标玩家', v: pg.uid }, { k: '入账金额', v: money(pg.amountRM) }, { k: '双签人', v: `${pg.maker} + ${checker}` }],
            okLabel: '确认入账',
            onConfirm: () => {
              PR.ADMIN_GIFTS.unshift({ id: 'GFT-' + (902 + PR.ADMIN_GIFTS.length), uid: pg.uid, amountRM: pg.amountRM, reason: pg.reason, ref: pg.caseRef, dualSign: `${pg.maker} + ${checker}`, at: PR.getClockDate() + ' 刚刚' });
              REWARD_GRANTS.unshift({ id: 'GRT-1223-' + String(REWARD_GRANTS.length + 10).padStart(3, '0'), domain: 'ADMIN_GRANT', trigger: `工单 ${pg.caseRef}`, uid: pg.uid, kind: '站内赠金', detail: pg.reason, amountRM: pg.amountRM, poolName: '卡券 / 兑换码 / 客诉直发池', at: PR.getClockDate() + ' 刚刚' });
              state.pendingMktGift = null; state.mktModal = null; state.opsToastType = '';
              state.opsToast = `双签通过：已向 ${pg.uid} 入账 ${money(pg.amountRM)}（${pg.caseRef}）。`;
            }
          };
        } else if (m.kind === 'code-create') {
          const code = String(fd.get('code') || '').trim().toUpperCase(), rewardRM = Number(fd.get('rewardRM')), maxUses = Number(fd.get('maxUses')), expiresAt = String(fd.get('expiresAt')), first = fd.get('first') === 'on';
          if (!/^[A-Z0-9]{4,24}$/.test(code) || PR.REDEEM_CODES.some(c => c.code === code)) return setErr('口令须为 4-24 位唯一大写字母或数字。');
          if (!(rewardRM > 0) || !(maxUses >= 1) || expiresAt < PR.getClockDate()) return setErr('请检查金额、次数与有效期。');
          const mask = code.slice(0, 2) + '****' + code.slice(-2);
          state.mktConfirm = {
            title: '二次确认：创建并启用口令兑换码',
            warning: '创建成功后列表仅展示安全掩码，请妥善保存原口令分发给活动渠道。',
            lines: [{ k: '口令码', v: `${code}（列表掩码 ${mask}）` }, { k: '单次赠金 / 上限', v: `${money(rewardRM)} × ${maxUses} 次` }, { k: '首充要求 / 有效期', v: `${first ? '须已首充' : '不限'} · 至 ${expiresAt}` }],
            okLabel: '确认创建',
            onConfirm: () => {
              PR.REDEEM_CODES.unshift({ site: 'TH', id: 'RDM-' + (PR.REDEEM_CODES.length + 1), code, mask, rewardRM, maxUses, usedCount: 0, expiresAt, minPaidTopupRequired: first, status: 'ACTIVE' });
              state.mktModal = null; state.opsToastType = ''; state.opsToast = `兑换码 ${mask} 已创建并启用。`;
            }
          };
        }
        rerender();
      };
    }

    // Secondary confirmation dialog handlers
    const cfBack = mount.querySelector('#mkt-confirm-back');
    if (cfBack) cfBack.onclick = () => { state.mktConfirm = null; rerender(); };
    const cfOk = mount.querySelector('#mkt-confirm-ok');
    if (cfOk && state.mktConfirm) {
      cfOk.onclick = async () => {
        const fn = state.mktConfirm.onConfirm;
        state.mktConfirm = null;
        if (fn) await fn();
        rerender();
      };
    }
  }

  return { renderOverview, renderCampaigns, renderVouchers, renderRedeem, bindEvents };
})();

import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator, type Site } from '../../app/api';
import {
  computeWeeklyFullSubsidy,
  formatBpsPercent,
  formatMinorUnits,
  marketingAdminApi,
  toLocalDatetimeInput,
  validateTopupBonusRule,
  type CampaignDTO,
  type EscrowPoolDTO,
  type WeeklyDayConfigDTO,
  type WeeklyLoginWeekDTO,
} from './marketingApi';
import { ConfirmActionModal, MarketingGuideModal, type PendingConfirmAction } from './MarketingModals';

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

function defaultSevenDays(): WeeklyDayConfigDTO[] {
  return Array.from({ length: 7 }, (_, i) => ({
    day_no: i + 1,
    reward_type: 'CREDITS',
    amount_minor: i === 6 ? 10000 : 2000,
    is_grand_prize: i === 6,
  }));
}

function nextMondayISO(): string {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? 1 : 8 - day;
  const mon = new Date(now.getTime() + diff * 86400 * 1000);
  return mon.toISOString().slice(0, 10);
}

export function CampaignsWeeklyPage({ operator, perms, sites, activeSite }: Props) {
  const canWrite = hasPerm(operator, perms, 'marketing:campaign:write');
  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const decimals = siteInfo?.display_decimals ?? 2;
  const symbol = siteInfo?.display_symbol ?? '';

  const [campaigns, setCampaigns] = useState<CampaignDTO[]>([]);
  const [weeks, setWeeks] = useState<WeeklyLoginWeekDTO[]>([]);
  const [pools, setPools] = useState<EscrowPoolDTO[]>([]);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Campaign Modal State (Simplified 3-param top-up bonus: min_topup_minor + bonus_bps + max_bonus_minor)
  const [cmpModalOpen, setCmpModalOpen] = useState(false);
  const [cmpId, setCmpId] = useState<string | undefined>(undefined);
  const [cmpTitle, setCmpTitle] = useState('');
  const [cmpMinTopup, setCmpMinTopup] = useState('10000');
  const [cmpBonusBps, setCmpBonusBps] = useState('1000');
  const [cmpMaxBonus, setCmpMaxBonus] = useState('50000');
  const [cmpMaxUses, setCmpMaxUses] = useState('3');
  const [cmpPool, setCmpPool] = useState('');
  const [cmpStarts, setCmpStarts] = useState('');
  const [cmpEnds, setCmpEnds] = useState('');
  const [cmpStatus, setCmpStatus] = useState<'DRAFT' | 'ACTIVE' | 'PAUSED'>('ACTIVE');

  // Weekly Check-in Modal State
  const [wkModalOpen, setWkModalOpen] = useState(false);
  const [wkDate, setWkDate] = useState(nextMondayISO());
  const [wkMinTopup, setWkMinTopup] = useState('50000');
  const [wkPool, setWkPool] = useState('');
  const [wkStatus, setWkStatus] = useState<'DRAFT' | 'ACTIVE' | 'PAUSED'>('ACTIVE');
  const [wkDays, setWkDays] = useState<WeeklyDayConfigDTO[]>(defaultSevenDays());
  const [wkLockedDays, setWkLockedDays] = useState<number[]>([]);

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    try {
      const [cRes, wRes, pRes] = await Promise.all([
        marketingAdminApi.listCampaigns(activeSite),
        marketingAdminApi.listWeekly(activeSite),
        marketingAdminApi.listPools(activeSite),
      ]);
      setCampaigns(cRes.items ?? []);
      setWeeks(wRes.items ?? []);
      setPools(pRes.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: `加载失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }, [activeSite]);

  useEffect(() => {
    setToast(null);
    void loadAll();
  }, [loadAll]);

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  function openNewCampaign() {
    const now = new Date();
    const end = new Date(now.getTime() + 7 * 86400 * 1000);
    setCmpId(undefined);
    setCmpTitle('周末限时充值加赠');
    setCmpMinTopup('10000');
    setCmpBonusBps('1000');
    setCmpMaxBonus('50000');
    setCmpMaxUses('3');
    setCmpPool(pools[0]?.pool_code ?? '');
    setCmpStarts(toLocalDatetimeInput(now));
    setCmpEnds(toLocalDatetimeInput(end));
    setCmpStatus('ACTIVE');
    setCmpModalOpen(true);
  }

  function openEditCampaign(c: CampaignDTO) {
    setCmpId(c.id);
    setCmpTitle(c.title);
    setCmpMinTopup(String(c.rule_config_json?.min_topup_minor ?? 10000));
    setCmpBonusBps(String(c.rule_config_json?.bonus_bps ?? 1000));
    setCmpMaxBonus(String(c.rule_config_json?.max_bonus_minor ?? 50000));
    setCmpMaxUses(String(c.rule_config_json?.max_uses_per_user ?? 1));
    setCmpPool(c.escrow_pool_code);
    setCmpStarts(toLocalDatetimeInput(c.starts_at));
    setCmpEnds(toLocalDatetimeInput(c.ends_at));
    setCmpStatus((c.status === 'PAUSED' || c.status === 'DRAFT' ? c.status : 'ACTIVE') as 'DRAFT' | 'ACTIVE' | 'PAUSED');
    setCmpModalOpen(true);
  }

  function submitCampaign() {
    const rule = {
      min_topup_minor: Number(cmpMinTopup),
      bonus_bps: Number(cmpBonusBps),
      max_bonus_minor: Number(cmpMaxBonus),
      max_uses_per_user: Number(cmpMaxUses),
    };
    const err = validateTopupBonusRule(rule);
    if (err) {
      setToast({ kind: 'err', text: err });
      return;
    }
    if (!cmpPool) {
      setToast({ kind: 'err', text: '请选择已生效的托管预算池。' });
      return;
    }
    setConfirmAction({
      title: cmpId ? '二次确认：保存限时充值加赠修改' : '二次确认：发布限时充值加赠活动',
      description: '请核对以下活动规则；确认后将立即写入并按时间窗生效。',
      summary: [
        { label: '活动名称', value: cmpTitle.trim() },
        { label: '最低充值门槛', value: formatMinorUnits(rule.min_topup_minor, decimals, symbol) },
        { label: '加赠比例', value: formatBpsPercent(rule.bonus_bps) },
        { label: '单笔最高赠金', value: formatMinorUnits(rule.max_bonus_minor, decimals, symbol) },
        { label: '每人限次', value: `${rule.max_uses_per_user} 次` },
        { label: '绑定预算池', value: cmpPool },
        { label: '目标状态', value: cmpStatus === 'ACTIVE' ? '立即生效' : cmpStatus === 'PAUSED' ? '暂停' : '草稿' },
      ],
      confirmLabel: '确认保存',
      onConfirm: async () => {
        await marketingAdminApi.upsertCampaign({
          ...(cmpId ? { id: cmpId } : {}),
          site_code: activeSite,
          campaign_type: 'TOPUP_BONUS_PERIOD',
          title: cmpTitle.trim(),
          rule_config_json: rule,
          priority: 100,
          escrow_pool_code: cmpPool,
          starts_at: new Date(cmpStarts).toISOString(),
          ends_at: new Date(cmpEnds).toISOString(),
          status: cmpStatus,
        });
        setCmpModalOpen(false);
        setToast({ kind: 'ok', text: `限时充值加赠活动「${cmpTitle.trim()}」已保存。` });
        await loadAll();
      },
    });
  }

  function openNewWeek() {
    setWkDate(nextMondayISO());
    setWkMinTopup('50000');
    setWkPool(pools[0]?.pool_code ?? '');
    setWkStatus('ACTIVE');
    setWkDays(defaultSevenDays());
    setWkLockedDays([]);
    setWkModalOpen(true);
  }

  function openEditWeek(w: WeeklyLoginWeekDTO) {
    setWkDate(w.week_start_date);
    setWkMinTopup(String(w.min_topup_minor));
    setWkPool(w.escrow_pool_code);
    setWkStatus((w.status === 'PAUSED' || w.status === 'DRAFT' ? w.status : 'ACTIVE') as 'DRAFT' | 'ACTIVE' | 'PAUSED');
    setWkDays(w.days.map((d) => ({ ...d })));
    setWkLockedDays(w.locked_days ?? []);
    setWkModalOpen(true);
  }

  function submitWeek() {
    const minTopup = Number(wkMinTopup);
    if (!Number.isInteger(minTopup) || minTopup < 0) {
      setToast({ kind: 'err', text: '本周充值门槛必须为 >= 0 的整数（0 表示免费周）。' });
      return;
    }
    if (!wkPool) {
      setToast({ kind: 'err', text: '请选择绑定托管预算池。' });
      return;
    }
    const subStats = computeWeeklyFullSubsidy(minTopup, wkDays);
    setConfirmAction({
      title: '二次确认：保存每周 7 日签到排期',
      description: '已过去日期或已有玩家领取的日期不可修改；请核对本周门槛与 7 日总奖励。',
      warning: subStats.warn
        ? `注意：7 日满签总补贴率达 ${formatBpsPercent(subStats.subsidyBps)}（超过 10.00% 建议预警线），请确认预算可控后再发布！`
        : undefined,
      summary: [
        { label: '自然周周一日期', value: wkDate },
        { label: '本周实付门槛', value: minTopup === 0 ? '免费周（无充值门槛）' : formatMinorUnits(minTopup, decimals, symbol) },
        { label: '7 日满签面额合计', value: formatMinorUnits(subStats.fullCostMinor, decimals, symbol) },
        { label: '绑定预算池', value: wkPool },
        { label: '目标状态', value: wkStatus === 'ACTIVE' ? '生效中' : wkStatus === 'PAUSED' ? '暂停' : '草稿' },
      ],
      confirmLabel: '确认保存排期',
      onConfirm: async () => {
        await marketingAdminApi.upsertWeekly({
          site_code: activeSite,
          week_start_date: wkDate,
          min_topup_minor: minTopup,
          escrow_pool_code: wkPool,
          days: wkDays,
          status: wkStatus,
        });
        setWkModalOpen(false);
        setToast({ kind: 'ok', text: `自然周 ${wkDate} 签到排期已保存。` });
        await loadAll();
      },
    });
  }

  const liveSubStats = computeWeeklyFullSubsidy(Number(wkMinTopup) || 0, wkDays);

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>活动与周签排期（{activeSite}）</h1>
          <p>管理限时充值加赠与自然周 7 日签到排期；默认全表只读防误触，修改与启停均需二次确认。</p>
        </div>
        <div className="luka-actions-row">
          <button type="button" className="luka-btn" onClick={() => setGuideOpen(true)}>
            活动配置说明
          </button>
          {canWrite && (
            <>
              <button type="button" className="luka-btn primary" onClick={openNewCampaign}>
                + 新建限时加赠
              </button>
              <button type="button" className="luka-btn primary" onClick={openNewWeek}>
                + 新增周签排期
              </button>
            </>
          )}
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {/* Section A: Read-only Top-up Bonus Campaigns */}
      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">限时充值加赠活动（{campaigns.length}）</h2>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>活动名称 / 编号</th>
                <th>最低充值</th>
                <th>加赠比例</th>
                <th>单笔最高赠金</th>
                <th>每人限次</th>
                <th>生效时间窗</th>
                <th>预算池</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.length === 0 ? (
                <tr>
                  <td colSpan={9} className="luka-empty">
                    暂无限时充值加赠活动。
                  </td>
                </tr>
              ) : (
                campaigns.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.title}</strong>
                      <div className="luka-field-hint luka-mono">{c.campaign_code}</div>
                    </td>
                    <td className="luka-num-nowrap">
                      {formatMinorUnits(c.rule_config_json?.min_topup_minor ?? 0, decimals, symbol)}
                    </td>
                    <td className="luka-num-nowrap">
                      <strong>{formatBpsPercent(c.rule_config_json?.bonus_bps ?? 0)}</strong>
                    </td>
                    <td className="luka-num-nowrap">
                      {formatMinorUnits(c.rule_config_json?.max_bonus_minor ?? 0, decimals, symbol)}
                    </td>
                    <td>{c.rule_config_json?.max_uses_per_user ?? 1} 次</td>
                    <td style={{ fontSize: 12 }}>
                      {new Date(c.starts_at).toLocaleString()}
                      <br />~ {new Date(c.ends_at).toLocaleString()}
                    </td>
                    <td className="luka-mono">{c.escrow_pool_code}</td>
                    <td>
                      <span className={`l-badge ${c.status === 'ACTIVE' ? 'green' : c.status === 'PAUSED' ? 'amber' : 'gray'}`}>
                        {c.status === 'ACTIVE' ? '生效中' : c.status === 'PAUSED' ? '已暂停' : c.status}
                      </span>
                    </td>
                    <td>
                      {canWrite ? (
                        <button type="button" className="luka-btn sm" onClick={() => openEditCampaign(c)}>
                          编辑
                        </button>
                      ) : (
                        <span className="luka-field-hint">只读</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section B: Read-only Weekly 7-Day Check-in Schedules */}
      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">每周 7 日签到排期（自然周周一 · {weeks.length}）</h2>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>自然周周一</th>
                <th>本周实付门槛</th>
                <th>7 日满签成本</th>
                <th>满签补贴率</th>
                <th>预算池</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {weeks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="luka-empty">
                    暂无周签排期，点击右上角「+ 新增周签排期」即可配置。
                  </td>
                </tr>
              ) : (
                weeks.map((w) => (
                  <tr key={w.id}>
                    <td className="luka-mono">
                      <strong>{w.week_start_date}</strong>
                    </td>
                    <td className="luka-num-nowrap">
                      {w.min_topup_minor === 0 ? '免费周' : formatMinorUnits(w.min_topup_minor, decimals, symbol)}
                    </td>
                    <td className="luka-num-nowrap">{formatMinorUnits(w.full_claim_cost_minor, decimals, symbol)}</td>
                    <td>
                      <span className={`l-badge ${w.subsidy_warning_exceeded ? 'amber' : 'green'}`}>
                        {w.min_topup_minor === 0 ? '免费周' : formatBpsPercent(w.subsidy_rate_bps)}
                      </span>
                    </td>
                    <td className="luka-mono">{w.escrow_pool_code}</td>
                    <td>
                      <span className={`l-badge ${w.status === 'ACTIVE' ? 'green' : 'gray'}`}>
                        {w.status === 'ACTIVE' ? '生效中' : w.status}
                      </span>
                    </td>
                    <td>
                      {canWrite ? (
                        <button type="button" className="luka-btn sm" onClick={() => openEditWeek(w)}>
                          查看 / 编辑
                        </button>
                      ) : (
                        <span className="luka-field-hint">只读</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal: Create/Edit Top-up Bonus Campaign (3 params only) */}
      {cmpModalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setCmpModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>{cmpId ? '编辑限时充值加赠活动' : '新建限时充值加赠活动'}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setCmpModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body luka-form-grid luka-form-grid-2">
              <label className="luka-span-full">
                <span className="luka-label-row"><span>活动展示名称</span><span className="luka-req">*</span></span>
                <input className="luka-input" value={cmpTitle} onChange={(e) => setCmpTitle(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>最低充值金额（最小货币单位，如 10000 = 100.00）</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="number" value={cmpMinTopup} onChange={(e) => setCmpMinTopup(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>加赠比例（万分比，如 1000 = 10%）</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="number" value={cmpBonusBps} onChange={(e) => setCmpBonusBps(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>单笔最高赠金（最小货币单位）</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="number" value={cmpMaxBonus} onChange={(e) => setCmpMaxBonus(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>每人限享次数</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="number" min={1} value={cmpMaxUses} onChange={(e) => setCmpMaxUses(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>开始时间</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="datetime-local" value={cmpStarts} onChange={(e) => setCmpStarts(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>结束时间</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="datetime-local" value={cmpEnds} onChange={(e) => setCmpEnds(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>绑定托管预算池</span><span className="luka-req">*</span></span>
                <select className="luka-select" value={cmpPool} onChange={(e) => setCmpPool(e.target.value)} required>
                  <option value="">请选择预算池</option>
                  {pools.map((p) => (
                    <option key={p.pool_code} value={p.pool_code}>
                      {p.pool_code}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>活动状态</span>
                <select className="luka-select" value={cmpStatus} onChange={(e) => setCmpStatus(e.target.value as 'DRAFT' | 'ACTIVE' | 'PAUSED')}>
                  <option value="ACTIVE">生效中</option>
                  <option value="PAUSED">暂停</option>
                  <option value="DRAFT">草稿</option>
                </select>
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setCmpModalOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitCampaign}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Weekly 7-Day Schedule Editor */}
      {wkModalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setWkModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 740, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>编辑每周 7 日签到排期（{activeSite}）</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setWkModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <div className="luka-form-grid luka-form-grid-4">
                <label>
                  <span>自然周周一</span>
                  <input className="luka-input" type="date" value={wkDate} onChange={(e) => setWkDate(e.target.value)} />
                </label>
                <label>
                  <span>本周实付门槛（0=免费周）</span>
                  <input className="luka-input" type="number" min={0} value={wkMinTopup} onChange={(e) => setWkMinTopup(e.target.value)} />
                </label>
                <label>
                  <span>绑定托管预算池</span>
                  <select className="luka-select" value={wkPool} onChange={(e) => setWkPool(e.target.value)}>
                    <option value="">请选择预算池</option>
                    {pools.map((p) => (
                      <option key={p.pool_code} value={p.pool_code}>
                        {p.pool_code}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>状态</span>
                  <select className="luka-select" value={wkStatus} onChange={(e) => setWkStatus(e.target.value as 'DRAFT' | 'ACTIVE' | 'PAUSED')}>
                    <option value="ACTIVE">生效中</option>
                    <option value="PAUSED">暂停</option>
                    <option value="DRAFT">草稿</option>
                  </select>
                </label>
              </div>

              {liveSubStats.warn && (
                <div style={{ padding: '8px 12px', borderRadius: 8, background: '#FEF3C7', color: '#92400E', fontSize: 12.5 }}>
                  满签补贴率预警：当前 7 日奖励面额合计占门槛 <strong>{formatBpsPercent(liveSubStats.subsidyBps)}</strong>（超过 10.00%）。
                </div>
              )}

              <table className="luka-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>奖励类型</th>
                    <th>面额 / 上限（最小单位）</th>
                    <th>大奖标识</th>
                    <th>锁定状态</th>
                  </tr>
                </thead>
                <tbody>
                  {wkDays.map((d, idx) => {
                    const locked = wkLockedDays.includes(d.day_no);
                    return (
                      <tr key={d.day_no}>
                        <td>
                          <strong>第 {d.day_no} 天</strong>
                        </td>
                        <td>
                          <select
                            className="luka-select"
                            disabled={locked}
                            value={d.reward_type}
                            onChange={(e) => {
                              const next = [...wkDays];
                              const rt = e.target.value;
                              next[idx] = {
                                ...next[idx],
                                reward_type: rt,
                                ...(rt === 'TOPUP_BONUS'
                                  ? { benefit_spec_json: { min_topup_minor: 10000, bonus_bps: 1000, max_bonus_minor: 20000 } }
                                  : {}),
                              };
                              setWkDays(next);
                            }}
                          >
                            <option value="CREDITS">游戏赠金</option>
                            <option value="SHIPPING_1BOX_FREE">1 箱免运费券</option>
                            <option value="TOPUP_BONUS">充值加赠券</option>
                          </select>
                        </td>
                        <td>
                          <input
                            className="luka-input"
                            type="number"
                            disabled={locked}
                            value={d.amount_minor}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 0;
                              const next = [...wkDays];
                              const cur = next[idx];
                              next[idx] = {
                                ...cur,
                                amount_minor: val,
                                ...(cur.reward_type === 'TOPUP_BONUS'
                                  ? {
                                      benefit_spec_json: {
                                        min_topup_minor: cur.benefit_spec_json?.min_topup_minor ?? 10000,
                                        bonus_bps: cur.benefit_spec_json?.bonus_bps ?? 1000,
                                        max_bonus_minor: val > 0 ? val : 10000,
                                      },
                                    }
                                  : {}),
                              };
                              setWkDays(next);
                            }}
                          />
                          {d.reward_type === 'TOPUP_BONUS' && (
                            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                              <input
                                className="luka-input"
                                type="number"
                                disabled={locked}
                                placeholder="最低充值"
                                title="最低充值（最小单位）"
                                value={d.benefit_spec_json?.min_topup_minor ?? 10000}
                                onChange={(e) => {
                                  const next = [...wkDays];
                                  next[idx] = {
                                    ...next[idx],
                                    benefit_spec_json: {
                                      min_topup_minor: Number(e.target.value) || 0,
                                      bonus_bps: next[idx].benefit_spec_json?.bonus_bps ?? 1000,
                                      max_bonus_minor: next[idx].amount_minor || 10000,
                                    },
                                  };
                                  setWkDays(next);
                                }}
                                style={{ width: 96 }}
                              />
                              <input
                                className="luka-input"
                                type="number"
                                disabled={locked}
                                placeholder="比例bps"
                                title="加赠比例（万分比，1000=10%）"
                                value={d.benefit_spec_json?.bonus_bps ?? 1000}
                                onChange={(e) => {
                                  const next = [...wkDays];
                                  next[idx] = {
                                    ...next[idx],
                                    benefit_spec_json: {
                                      min_topup_minor: next[idx].benefit_spec_json?.min_topup_minor ?? 10000,
                                      bonus_bps: Number(e.target.value) || 0,
                                      max_bonus_minor: next[idx].amount_minor || 10000,
                                    },
                                  };
                                  setWkDays(next);
                                }}
                                style={{ width: 84 }}
                              />
                            </div>
                          )}
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            disabled={locked}
                            checked={d.is_grand_prize}
                            onChange={(e) => {
                              const next = [...wkDays];
                              next[idx] = { ...next[idx], is_grand_prize: e.target.checked };
                              setWkDays(next);
                            }}
                          />
                        </td>
                        <td>
                          {locked ? <span className="l-badge amber">已锁定</span> : <span className="l-badge green">可编辑</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setWkModalOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitWeek}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      <MarketingGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
      <ConfirmActionModal action={confirmAction} onClose={() => setConfirmAction(null)} />
    </div>
  );
}

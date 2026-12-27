import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator, type Site } from '../../app/api';
import {
  domainLabel,
  formatBpsPercent,
  formatMicroUSD,
  formatMinorUnits,
  marketingAdminApi,
  type EscrowPoolDTO,
  type PendingPoolFundDTO,
  type RewardGrantDTO,
  type SubsidyOverviewDTO,
} from './marketingApi';
import { ConfirmActionModal, MarketingGuideModal, type PendingConfirmAction } from './MarketingModals';

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function MarketingOverviewPage({ operator, perms, sites, activeSite }: Props) {
  const canEscrowWrite = hasPerm(operator, perms, 'marketing:escrow:write');
  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const decimals = siteInfo?.display_decimals ?? 2;
  const symbol = siteInfo?.display_symbol ?? '';

  const [overview, setOverview] = useState<SubsidyOverviewDTO | null>(null);
  const [pools, setPools] = useState<EscrowPoolDTO[]>([]);
  const [pendingFunds, setPendingFunds] = useState<PendingPoolFundDTO[]>([]);
  const [grants, setGrants] = useState<RewardGrantDTO[]>([]);
  const [grantDomain, setGrantDomain] = useState('');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Modal: Create Escrow Pool
  const [createPoolOpen, setCreatePoolOpen] = useState(false);
  const [newPoolCode, setNewPoolCode] = useState('');

  // Modal: Request 2/2 Pool Funding
  const [fundModalPool, setFundModalPool] = useState<string | null>(null);
  const [fundUsdAmount, setFundUsdAmount] = useState('500');
  const [fundNote, setFundNote] = useState('');

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const [ovRes, gr] = await Promise.all([
        marketingAdminApi.getOverview(activeSite),
        marketingAdminApi.listGrants(activeSite, grantDomain),
      ]);
      setOverview(ovRes.subsidy ?? null);
      setPools(ovRes.escrow_pools ?? []);
      setPendingFunds(ovRes.pending_fund_orders ?? []);
      setGrants(gr.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: `加载失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLoading(false);
    }
  }, [activeSite, grantDomain]);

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

  const totalAvailable = pools.reduce((acc, p) => acc + p.available_micro_usd, 0);
  const totalReserved = pools.reduce((acc, p) => acc + p.reserved_micro_usd, 0);
  const totalConsumed = pools.reduce((acc, p) => acc + p.consumed_micro_usd, 0);

  function submitCreatePool() {
    const code = newPoolCode.trim().toUpperCase();
    if (code.length < 3) {
      setToast({ kind: 'err', text: '预算池编号至少需要 3 个字符。' });
      return;
    }
    setConfirmAction({
      title: '二次确认：新建托管预算池',
      description: '新建后初始可用余额为 $0.00，后续需经双人复核注资方可供营销活动使用。',
      summary: [
        { label: '所属站点', value: activeSite },
        { label: '预算池编号', value: code },
        { label: '初始余额', value: '$0.00（待双签注资）' },
      ],
      confirmLabel: '确认创建',
      onConfirm: async () => {
        await marketingAdminApi.createPool(activeSite, code);
        setCreatePoolOpen(false);
        setNewPoolCode('');
        setToast({ kind: 'ok', text: `托管预算池 ${code} 已创建。` });
        await loadAll();
      },
    });
  }

  function submitFundRequest() {
    if (!fundModalPool) return;
    const usdNum = Number(fundUsdAmount);
    if (!Number.isFinite(usdNum) || usdNum <= 0) {
      setToast({ kind: 'err', text: '请输入大于 0 的注资金额（美元）。' });
      return;
    }
    const addMicro = Math.round(usdNum * 1_000_000);
    setConfirmAction({
      title: '二次确认：发起托管预算池注资申请',
      description: '本步骤为第 1 签发起，不会立即增加预算；需由另一名审核人员复核通过后生效。',
      summary: [
        { label: '目标预算池', value: fundModalPool },
        { label: '申请注资金额', value: formatMicroUSD(addMicro) },
        { label: '注资备注', value: fundNote.trim() || '常规营销预算补给' },
      ],
      confirmLabel: '提交双签申请',
      onConfirm: async () => {
        await marketingAdminApi.requestFundPool({
          site_code: activeSite,
          pool_code: fundModalPool,
          add_micro_usd: addMicro,
          note: fundNote.trim() || '常规营销预算补给',
        });
        setFundModalPool(null);
        setFundNote('');
        setToast({ kind: 'ok', text: `已发起预算池 ${fundModalPool} 注资申请，等待另一人复核。` });
        await loadAll();
      },
    });
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>概览与托管预算池（{activeSite}）</h1>
          <p>实时掌握各营销托管预算余额、双人注资复核与全站营销发放成本；本页默认只读，所有操作均需弹窗确认。</p>
        </div>
        <div className="luka-actions-row">
          <button type="button" className="luka-btn" onClick={() => setGuideOpen(true)}>
            活动配置说明
          </button>
          {canEscrowWrite && (
            <button type="button" className="luka-btn primary" onClick={() => setCreatePoolOpen(true)}>
              + 新建预算池
            </button>
          )}
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {/* Read-only KPI Cards */}
      <div className="luka-kpi-3" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', marginBottom: 14 }}>
        <div className="luka-card" style={{ padding: 14 }}>
          <div className="luka-field-hint">预算池可用余额合计</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{formatMicroUSD(totalAvailable)}</div>
        </div>
        <div className="luka-card" style={{ padding: 14 }}>
          <div className="luka-field-hint">已预留（待核销卡券）</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{formatMicroUSD(totalReserved)}</div>
        </div>
        <div className="luka-card" style={{ padding: 14 }}>
          <div className="luka-field-hint">累计已消耗补贴</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{formatMicroUSD(totalConsumed)}</div>
        </div>
        <div className="luka-card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="luka-field-hint">滚动 7 日营销补贴率</span>
            <button
              type="button"
              className="luka-btn sm"
              style={{ padding: '1px 6px', fontSize: 11 }}
              title="查看计算口径"
              onClick={() => setGuideOpen(true)}
            >
              ?
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
            <strong style={{ fontSize: 22, color: overview?.warning_exceeded ? '#B45309' : '#171717' }}>
              {formatBpsPercent(overview?.rolling_7d_subsidy_bps ?? 0)}
            </strong>
            <span className={`l-badge ${overview?.warning_exceeded ? 'amber' : 'green'}`}>
              预警线 {formatBpsPercent(overview?.warning_threshold_bps ?? 350)}
            </span>
          </div>
        </div>
      </div>

      {/* Read-only Escrow Pools Table */}
      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">托管预算池（{pools.length}）</h2>
          <button type="button" className="luka-btn sm" disabled={loading} onClick={() => void loadAll()}>
            刷新
          </button>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>预算池编号</th>
                <th>预算总额</th>
                <th>已预留（未核销）</th>
                <th>累计已消耗</th>
                <th>当前可用余额</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {pools.length === 0 ? (
                <tr>
                  <td colSpan={7} className="luka-empty">
                    当前站点暂无托管预算池，请先新建并完成双人注资。
                  </td>
                </tr>
              ) : (
                pools.map((p) => (
                  <tr key={p.pool_code}>
                    <td className="luka-mono">
                      <strong>{p.pool_code}</strong>
                    </td>
                    <td className="luka-num-nowrap">{formatMicroUSD(p.budget_total_micro_usd)}</td>
                    <td className="luka-num-nowrap">{formatMicroUSD(p.reserved_micro_usd)}</td>
                    <td className="luka-num-nowrap">{formatMicroUSD(p.consumed_micro_usd)}</td>
                    <td className="luka-num-nowrap">
                      <strong>{formatMicroUSD(p.available_micro_usd)}</strong>
                    </td>
                    <td>
                      <span className={`l-badge ${p.status === 'ACTIVE' ? 'green' : 'gray'}`}>
                        {p.status === 'ACTIVE' ? '生效中' : p.status}
                      </span>
                    </td>
                    <td>
                      {canEscrowWrite ? (
                        <button
                          type="button"
                          className="luka-btn sm primary"
                          onClick={() => {
                            setFundModalPool(p.pool_code);
                            setFundUsdAmount('500');
                            setFundNote('');
                          }}
                        >
                          发起双签注资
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

      {/* Pending 2/2 Pool Fund Approvals */}
      {pendingFunds.length > 0 && (
        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">待双人复核的注资申请（{pendingFunds.length}）</h2>
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>审批单号</th>
                  <th>目标预算池</th>
                  <th>注资金额</th>
                  <th>发起人编号</th>
                  <th>发起时间</th>
                  <th>复核操作</th>
                </tr>
              </thead>
              <tbody>
                {pendingFunds.map((f) => {
                  const isSelf = f.maker_operator_id === operator.id;
                  return (
                    <tr key={f.approval_id}>
                      <td className="luka-mono">{f.approval_no}</td>
                      <td className="luka-mono">
                        <strong>{f.pool_code}</strong>
                      </td>
                      <td className="luka-num-nowrap">
                        <strong>{formatMicroUSD(f.add_micro_usd)}</strong>
                      </td>
                      <td className="luka-mono">{f.maker_operator_id}</td>
                      <td>{new Date(f.created_at).toLocaleString()}</td>
                      <td className="luka-actions-row">
                        {canEscrowWrite ? (
                          <>
                            <button
                              type="button"
                              className="luka-btn sm primary"
                              disabled={isSelf}
                              title={isSelf ? '须由另一名管理员复核' : undefined}
                              onClick={() =>
                                setConfirmAction({
                                  title: '二次确认：复核通过预算池注资',
                                  description: '复核通过后该笔预算将立即计入托管预算池可用余额。',
                                  summary: [
                                    { label: '审批单号', value: f.approval_no },
                                    { label: '目标预算池', value: f.pool_code },
                                    { label: '注资金额', value: formatMicroUSD(f.add_micro_usd) },
                                  ],
                                  confirmLabel: '确认复核通过',
                                  onConfirm: async () => {
                                    await marketingAdminApi.approveFundPool(f.approval_id);
                                    setToast({ kind: 'ok', text: `审批单 ${f.approval_no} 已复核入账。` });
                                    await loadAll();
                                  },
                                })
                              }
                            >
                              {isSelf ? '待他人复核' : '复核通过'}
                            </button>
                            <button
                              type="button"
                              className="luka-btn sm"
                              onClick={() =>
                                setConfirmAction({
                                  title: '二次确认：驳回注资申请',
                                  description: '驳回后本申请作废，预算池余额不变。',
                                  summary: [
                                    { label: '审批单号', value: f.approval_no },
                                    { label: '目标预算池', value: f.pool_code },
                                  ],
                                  confirmLabel: '确认驳回',
                                  danger: true,
                                  onConfirm: async () => {
                                    await marketingAdminApi.rejectFundPool(f.approval_id, '运营复核驳回');
                                    setToast({ kind: 'ok', text: `审批单 ${f.approval_no} 已驳回。` });
                                    await loadAll();
                                  },
                                })
                              }
                            >
                              驳回
                            </button>
                          </>
                        ) : (
                          <span className="luka-field-hint">只读</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Unified Read-Only Marketing Grants Ledger */}
      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">全站营销发放记录（最近 {grants.length} 条）</h2>
          <div className="luka-actions-row">
            {['', 'FIRST_DEPOSIT', 'TOPUP_PERIOD', 'TOPUP_VOUCHER', 'WEEKLY_CHECKIN', 'REDEEM_CODE', 'ADMIN_GRANT'].map(
              (dom) => (
                <button
                  key={dom || 'ALL'}
                  type="button"
                  className={`luka-btn sm ${grantDomain === dom ? 'primary' : ''}`}
                  onClick={() => setGrantDomain(dom)}
                >
                  {dom ? domainLabel(dom) : '全部来源'}
                </button>
              ),
            )}
          </div>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>发放单号</th>
                <th>活动来源</th>
                <th>奖励形式</th>
                <th>发放面额</th>
                <th>预算成本</th>
                <th>预算池</th>
                <th>发放说明</th>
                <th>发放时间</th>
              </tr>
            </thead>
            <tbody>
              {grants.length === 0 ? (
                <tr>
                  <td colSpan={8} className="luka-empty">
                    当前筛选条件下暂无营销发放记录。
                  </td>
                </tr>
              ) : (
                grants.map((g) => (
                  <tr key={g.id}>
                    <td className="luka-mono">{g.grant_no}</td>
                    <td>
                      <span className="l-badge blue">{domainLabel(g.campaign_domain)}</span>
                    </td>
                    <td>{g.grant_kind === 'CREDIT' ? '游戏赠金' : '卡券'}</td>
                    <td className="luka-num-nowrap">
                      {g.grant_kind === 'CREDIT'
                        ? formatMinorUnits(g.face_value_minor, decimals, symbol)
                        : g.face_value_minor <= 1
                          ? '1 张'
                          : `最高 ${formatMinorUnits(g.face_value_minor, decimals, symbol)}`}
                    </td>
                    <td className="luka-num-nowrap">{formatMicroUSD(g.cost_micro_usd)}</td>
                    <td className="luka-mono">{g.escrow_pool_code}</td>
                    <td>{g.detail_label}</td>
                    <td>{new Date(g.created_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal: Create Pool */}
      {createPoolOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setCreatePoolOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>新建托管预算池（{activeSite}）</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setCreatePoolOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <label style={{ display: 'grid', gap: 4 }}>
                <span className="luka-label-row">
                  <span>预算池编号（大写字母/数字/下划线）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className="luka-input luka-mono"
                  value={newPoolCode}
                  onChange={(e) => setNewPoolCode(e.target.value.toUpperCase())}
                  placeholder={`如 MKT_MAIN_${activeSite}`}
                  required
                />
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setCreatePoolOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitCreatePool}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Request Pool Funding */}
      {fundModalPool && (
        <div className="luka-dialog-backdrop" onClick={() => setFundModalPool(null)}>
          <div className="luka-dialog" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>发起托管预算池双签注资</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setFundModalPool(null)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <div className="luka-field-hint">
                目标预算池：<strong className="luka-mono">{fundModalPool}</strong>
              </div>
              <label style={{ display: 'grid', gap: 4 }}>
                <span className="luka-label-row">
                  <span>注资金额（美元 USD）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className="luka-input"
                  type="number"
                  min={1}
                  step="1"
                  value={fundUsdAmount}
                  onChange={(e) => setFundUsdAmount(e.target.value)}
                  required
                />
              </label>
              <label style={{ display: 'grid', gap: 4 }}>
                <span>注资原因 / 备注</span>
                <input
                  className="luka-input"
                  value={fundNote}
                  onChange={(e) => setFundNote(e.target.value)}
                  placeholder="如：6 月周末充值加赠预算补给"
                />
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setFundModalPool(null)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitFundRequest}>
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

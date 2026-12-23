import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminFetch, ApiError, hasPerm, type Operator, type Site } from '../../app/api';
import { formatAdminMoney } from '../shipping-zones/shippingZonesUtils';

interface ProcurementTaskDTO {
  id: string;
  task_no: string;
  parcel_id: string;
  parcel_ref: string;
  parcel_item_id: string;
  vault_item_id: string;
  user_id: string;
  user_public_uid: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  sku_type: string;
  site_code: string;
  warehouse_id: string;
  budget_currency: string;
  max_budget_minor: number;
  live_fmv_minor: number;
  actual_purchase_minor?: number;
  verified_cert_no?: string;
  sla_deadline_at: string;
  bought_at?: string;
  arrived_at?: string;
  shortage_reason?: string;
  status: string;
}

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function ProcurementPage({ operator, perms, sites, activeSite }: Props) {
  const canWrite = hasPerm(operator, perms, 'procurement:task:write');
  const siteMeta = useMemo(() => sites.find((s) => s.site_code === activeSite), [sites, activeSite]);
  const symbol = siteMeta?.display_symbol ?? '฿';
  const decimals = siteMeta?.display_decimals ?? 2;

  const [tab, setTab] = useState<'active' | 'done'>('active');
  const [tasks, setTasks] = useState<ProcurementTaskDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Per-row arrival draft state (cert + verify checkbox)
  const [certDraft, setCertDraft] = useState<Record<string, string>>({});
  const [chkDraft, setChkDraft] = useState<Record<string, boolean>>({});

  // Bought / Shortage modal
  const [buyTask, setBuyTask] = useState<ProcurementTaskDTO | null>(null);
  const [actualCostMajor, setActualCostMajor] = useState('');
  const [allowOverBudget, setAllowOverBudget] = useState(false);
  const [shortageTask, setShortageTask] = useState<ProcurementTaskDTO | null>(null);
  const [shortageReason, setShortageReason] = useState('市场断货无法履约');
  const [busy, setBusy] = useState(false);

  const loadTasks = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const res = await adminFetch<{ tasks: ProcurementTaskDTO[] }>(
        `/api/v1/admin/procurement/tasks?site_code=${encodeURIComponent(activeSite)}&tab=${tab}`,
      );
      setTasks(res.tasks ?? []);
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  }, [activeSite, tab]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const handleConfirmBought = async () => {
    if (!buyTask) return;
    const minor = Math.round((Number(actualCostMajor) || 0) * 10 ** decimals);
    if (minor <= 0) {
      setToast({ type: 'err', text: '请填写大于 0 的原币实采成本' });
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      await adminFetch(`/api/v1/admin/procurement/tasks/${buyTask.id}/bought?site_code=${encodeURIComponent(activeSite)}`, {
        method: 'POST',
        body: JSON.stringify({
          actual_purchase_minor: minor,
          allow_over_budget: allowOverBudget,
        }),
      });
      setBuyTask(null);
      setToast({ type: 'ok', text: `采购单 ${buyTask.task_no} 已确认已买，等待主仓到仓验级入仓。` });
      await loadTasks();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmArrival = async (tk: ProcurementTaskDTO) => {
    const isGraded = tk.sku_type === 'GRADED_CARD';
    const cert = (certDraft[tk.id] ?? '').trim();
    if (isGraded && !/^[A-Za-z0-9-]{6,20}$/.test(cert)) {
      setToast({ type: 'err', text: '评级卡到仓验收必须填写 6~20 位有效评级证号' });
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      await adminFetch(`/api/v1/admin/procurement/tasks/${tk.id}/arrive?site_code=${encodeURIComponent(activeSite)}`, {
        method: 'POST',
        body: JSON.stringify({
          verified_cert_no: cert,
          verified_check: Boolean(chkDraft[tk.id]),
        }),
      });
      setToast({ type: 'ok', text: `采购单 ${tk.task_no} 到仓验级通过（若包裹全部齐货已自动解锁盲发）。` });
      await loadTasks();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleReportShortage = async () => {
    if (!shortageTask) return;
    setBusy(true);
    setToast(null);
    try {
      await adminFetch(
        `/api/v1/admin/procurement/tasks/${shortageTask.id}/shortage?site_code=${encodeURIComponent(activeSite)}`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: shortageReason.trim() || 'MARKET_OUT_OF_STOCK' }),
        },
      );
      setShortageTask(null);
      setToast({ type: 'ok', text: `已登记缺货，系统已按 max(冻结FMV, 当前FMV) 生成赔付单等待玩家选择。` });
      await loadTasks();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const header = ['task_no', 'parcel_ref', 'user_public_uid', 'sku_code', 'sku_name', 'max_budget_minor', 'actual_purchase_minor', 'status'];
    const lines = [
      header.join(','),
      ...tasks.map((r) =>
        [r.task_no, r.parcel_ref, r.user_public_uid, r.sku_code, `"${r.sku_name.replace(/"/g, '""')}"`, r.max_budget_minor, r.actual_purchase_minor ?? '', r.status].join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `procurement-${activeSite}-${tab}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const slaHoursLeft = (iso: string) => Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 3600000));

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>采购清单（先挂后采两步履约）</h1>
          <p>买手按预算上限采购后送主仓验级入仓，同包裹全部商品齐货后自动解锁发货工作台。</p>
        </div>
        <button type="button" className="luka-btn" onClick={exportCsv}>
          导出采购单 CSV
        </button>
      </div>

      {toast && <div className={`luka-toast ${toast.type === 'err' ? 'is-err' : ''}`}>{toast.text}</div>}

      <div className="luka-tab-bar" role="tablist">
        <button type="button" className={`luka-tab-btn ${tab === 'active' ? 'active' : ''}`} onClick={() => setTab('active')}>
          待采购与待到仓
        </button>
        <button type="button" className={`luka-tab-btn ${tab === 'done' ? 'active' : ''}`} onClick={() => setTab('done')}>
          已到仓结单
        </button>
      </div>

      <div className="luka-card" style={{ padding: 0 }}>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>采购单号 / 包裹号 / 用户编号</th>
                <th>目标卡牌与形态</th>
                <th style={{ textAlign: 'right' }}>预算上限与 FMV</th>
                <th style={{ textAlign: 'right' }}>实采成本</th>
                <th>状态</th>
                <th style={{ width: 320 }}>两步履约作业</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 20, color: '#737373' }}>
                    正在加载采购清单...
                  </td>
                </tr>
              ) : tasks.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 20, color: '#737373' }}>
                    当前队列暂无采购记录。
                  </td>
                </tr>
              ) : (
                tasks.map((r) => {
                  const hours = slaHoursLeft(r.sla_deadline_at);
                  const graded = r.sku_type === 'GRADED_CARD';
                  const certVal = certDraft[r.id] ?? '';
                  const chkVal = Boolean(chkDraft[r.id]);
                  const canArrive = chkVal && (!graded || /^[A-Za-z0-9-]{6,20}$/.test(certVal.trim()));

                  return (
                    <tr key={r.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div className="mono"><strong>{r.task_no}</strong></div>
                        <div className="mono" style={{ fontSize: 12, color: '#525252' }}>{r.parcel_ref}</div>
                        <div className="mono" style={{ fontSize: 12, color: '#737373' }}>{r.user_public_uid}</div>
                      </td>
                      <td>
                        <strong>{r.sku_name}</strong>
                        <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <span className="l-badge gray">{r.sku_type}</span>
                          <span className="l-badge gray mono">{r.sku_code}</span>
                          {r.status === 'TO_BUY' && (
                            <span className={`l-badge ${hours <= 24 ? 'red' : 'amber'}`}>SLA 剩余 {hours}h</span>
                          )}
                        </div>
                      </td>
                      <td className="num" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <strong>预算上限 {formatAdminMoney(r.max_budget_minor, symbol, decimals)}</strong>
                        <div style={{ fontSize: 12, color: '#525252', marginTop: 2 }}>
                          当前 FMV {formatAdminMoney(r.live_fmv_minor, symbol, decimals)}
                          {r.live_fmv_minor > r.max_budget_minor && (
                            <span className="l-badge amber" style={{ marginLeft: 4 }}>FMV 超预算</span>
                          )}
                        </div>
                      </td>
                      <td className="num" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {r.actual_purchase_minor ? (
                          <strong>{formatAdminMoney(r.actual_purchase_minor, symbol, decimals)}</strong>
                        ) : (
                          <span style={{ color: '#737373' }}>—</span>
                        )}
                      </td>
                      <td>
                        {r.status === 'TO_BUY' && <span className="l-badge amber">待采购</span>}
                        {r.status === 'BOUGHT' && <span className="l-badge blue">待到仓</span>}
                        {r.status === 'ARRIVED_VERIFIED' && <span className="l-badge green">已验收入仓</span>}
                        {r.status === 'SHORTAGE_PENDING_CHOICE' && <span className="l-badge amber">缺货待玩家选择</span>}
                        {r.status === 'SHORTAGE_REPLACED' && <span className="l-badge green">等效替代齐货</span>}
                        {r.status === 'SHORTAGE_CLOSED' && <span className="l-badge red">缺货已结单</span>}
                      </td>
                      <td>
                        {r.status === 'TO_BUY' && canWrite ? (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="luka-btn sm primary"
                              onClick={() => {
                                setBuyTask(r);
                                setActualCostMajor((r.max_budget_minor / 10 ** decimals).toFixed(decimals));
                                setAllowOverBudget(false);
                              }}
                            >
                              ① 确认已买
                            </button>
                            <button
                              type="button"
                              className="luka-btn sm"
                              style={{ color: '#b91c1c' }}
                              onClick={() => {
                                setShortageTask(r);
                                setShortageReason('市场断货无法履约');
                              }}
                            >
                              登记缺货
                            </button>
                          </div>
                        ) : r.status === 'BOUGHT' && canWrite ? (
                          <div style={{ display: 'grid', gap: 6 }}>
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                              {graded ? (
                                <input
                                  className="luka-input mono"
                                  style={{ width: 120, height: 28 }}
                                  placeholder="6-20位证号"
                                  value={certVal}
                                  onChange={(e) => setCertDraft((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                />
                              ) : (
                                <span style={{ fontSize: 12, color: '#525252' }}>非评级卡免证号</span>
                              )}
                              <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={chkVal}
                                  onChange={(e) => setChkDraft((prev) => ({ ...prev, [r.id]: e.target.checked }))}
                                />
                                <span>已核对货号品相{graded ? '与证号' : ''}</span>
                              </label>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="luka-btn sm primary"
                                disabled={!canArrive || busy}
                                onClick={() => void handleConfirmArrival(r)}
                              >
                                ② 到仓验收签收
                              </button>
                              <button
                                type="button"
                                className="luka-btn sm"
                                style={{ color: '#b91c1c' }}
                                onClick={() => setShortageTask(r)}
                              >
                                验货不符登记缺货
                              </button>
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: '#525252' }}>
                            {r.verified_cert_no ? `证号：${r.verified_cert_no}` : r.shortage_reason || '已完成'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Bought Modal */}
      {buyTask && (
        <div className="luka-modal-backdrop" onClick={() => !busy && setBuyTask(null)}>
          <div className="luka-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>确认已买 · {buyTask.task_no}</h3>
            </div>
            <div style={{ padding: 16, display: 'grid', gap: 12 }}>
              <div style={{ fontSize: 13 }}>
                <strong>{buyTask.sku_name}</strong>
                <div style={{ color: '#525252', marginTop: 4 }}>
                  预算上限：{formatAdminMoney(buyTask.max_budget_minor, symbol, decimals)}
                </div>
              </div>
              <label style={{ fontSize: 13 }}>
                <div>实采原币成本 ({buyTask.budget_currency})</div>
                <input
                  className="luka-input num"
                  style={{ width: '100%', marginTop: 4 }}
                  value={actualCostMajor}
                  onChange={(e) => setActualCostMajor(e.target.value)}
                />
              </label>
              <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={allowOverBudget} onChange={(e) => setAllowOverBudget(e.target.checked)} />
                <span>若超出预算上限，已获运营追加授权放行</span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="luka-btn" onClick={() => setBuyTask(null)} disabled={busy}>
                  取消
                </button>
                <button type="button" className="luka-btn primary" onClick={() => void handleConfirmBought()} disabled={busy}>
                  {busy ? '提交中...' : '确认已买'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Report Shortage Modal */}
      {shortageTask && (
        <div className="luka-modal-backdrop" onClick={() => !busy && setShortageTask(null)}>
          <div className="luka-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>登记缺货 · {shortageTask.task_no}</h3>
            </div>
            <div style={{ padding: 16, display: 'grid', gap: 12 }}>
              <p style={{ fontSize: 13, color: '#525252', margin: 0 }}>
                登记缺货后将自动按 <strong>max(冻结 FMV, 当前 FMV)</strong> 生成赔付单，玩家可在订单页三选一（等效替代 / 等值积分 / 本地现金赔付），并按 S5.2 引擎自动原路退还多付运费与保价差额。
              </p>
              <label style={{ fontSize: 13 }}>
                <div>缺货原因说明</div>
                <input
                  className="luka-input"
                  style={{ width: '100%', marginTop: 4 }}
                  value={shortageReason}
                  onChange={(e) => setShortageReason(e.target.value)}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="luka-btn" onClick={() => setShortageTask(null)} disabled={busy}>
                  取消
                </button>
                <button
                  type="button"
                  className="luka-btn primary"
                  style={{ background: '#b91c1c', borderColor: '#b91c1c' }}
                  onClick={() => void handleReportShortage()}
                  disabled={busy}
                >
                  {busy ? '提交中...' : '确认登记缺货'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

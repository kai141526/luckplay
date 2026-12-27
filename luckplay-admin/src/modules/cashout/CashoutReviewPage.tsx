import { useCallback, useEffect, useState } from 'react';
import { adminFetch, hasPerm, type Operator, type Site } from '../../app/api';
import {
  evaluateOrderActionGates,
  formatAdminMicroUSD,
  formatAdminMinor,
  formatAdminWire,
} from './cashoutUtils';

interface PayoutAttempt {
  id: string;
  attempt_seq: number;
  provider_code: string;
  provider_request_no: string;
  provider_tx_id?: string;
  status: string;
  failure_code?: string;
  failure_reason?: string;
  created_at: string;
}

interface PayoutLeg {
  id: string;
  leg_no: string;
  leg_seq: number;
  rail: string;
  principal_rail: string;
  channel_code: string;
  network?: string;
  masked_label: string;
  gross_minor: number;
  fee_minor: number;
  net_minor: number;
  wire_currency: string;
  wire_amount_minor: number;
  status: string;
  attempt_count: number;
  pending_new_account_id?: string;
  pending_new_fee_minor?: number;
  pending_new_net_minor?: number;
  pending_change_approval_id?: string;
  last_failure_reason?: string;
  attempts?: PayoutAttempt[];
}

interface BuybackOrderItem {
  id: string;
  vault_item_no: string;
  sku_code: string;
  sku_name: string;
  tier_code: string;
  frozen_fmv_minor: number;
  cashout_gross_minor: number;
}

interface BuybackOrder {
  id: string;
  order_no: string;
  site_code: string;
  user_id: string;
  user_public_uid?: string;
  currency: string;
  item_count: number;
  gross_minor: number;
  gross_micro_usd: number;
  total_fee_minor: number;
  total_net_minor: number;
  leg_count: number;
  approval_tier: string;
  risk_flags: string[];
  status: string;
  first_approved_by?: string | null;
  second_approved_by?: string | null;
  decision_reason?: string;
  first_dispatched_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  items?: BuybackOrderItem[];
  legs?: PayoutLeg[];
}

interface UserRiskDossier {
  user_id: string;
  public_uid: string;
  site_code: string;
  home_currency: string;
  account_mode: string;
  is_frozen: boolean;
  first_deposit_completed: boolean;
  active_primary_rail: string;
  first_deposit_rail: string;
  created_at: string;
  fiat_watermark: {
    cooling_minor: number;
    settled_remaining_minor: number;
    inflight_reserved_minor: number;
    chargeback_deficit_minor: number;
  };
  usdt_watermark: {
    cooling_minor: number;
    settled_remaining_minor: number;
    inflight_reserved_minor: number;
    chargeback_deficit_minor: number;
  };
  user_24h_cashout_micro_usd: number;
  total_topup_minor: number;
  total_draw_count: number;
  total_sellback_minor: number;
  total_cashout_minor: number;
  active_vault_item_count: number;
  payout_accounts: Array<{
    id: string;
    rail: string;
    channel_code: string;
    masked_label: string;
    is_default: boolean;
  }>;
}

const STATUS_FILTERS = [
  'ALL',
  'PENDING_APPROVAL',
  'PENDING_2ND_SIGN',
  'ON_HOLD',
  'CASHOUT_SETTLING',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
] as const;

interface CashoutReviewPageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function CashoutReviewPage({ operator, perms, sites, activeSite }: CashoutReviewPageProps) {
  const canApprove = hasPerm(operator, perms, 'cashout:approve');
  const canCosign = hasPerm(operator, perms, 'cashout:cosign');
  const canReconcile = hasPerm(operator, perms, 'cashout:reconcile');

  const currentSite = sites.find((s) => s.site_code === activeSite);
  const decimals = currentSite?.display_decimals ?? 2;

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [orders, setOrders] = useState<BuybackOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<BuybackOrder | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [dossier, setDossier] = useState<UserRiskDossier | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);

  const loadQueue = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ site_code: activeSite, limit: '50' });
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const res = await adminFetch<{ items: BuybackOrder[] }>(`/api/v1/admin/cashout/queue?${qs.toString()}`);
      setOrders(res.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  }, [activeSite, statusFilter]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const openOrderDetail = async (orderId: string) => {
    setToast(null);
    try {
      const detail = await adminFetch<BuybackOrder>(`/api/v1/admin/cashout/${encodeURIComponent(orderId)}`);
      setSelectedOrder(detail);
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const openRiskDossier = async (publicUID: string) => {
    if (!publicUID) return;
    setDossierLoading(true);
    try {
      const res = await adminFetch<UserRiskDossier>(`/api/v1/admin/users/${encodeURIComponent(publicUID)}/risk-dossier`);
      setDossier(res);
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setDossierLoading(false);
    }
  };

  const runOrderAction = async (
    orderId: string,
    action: 'approve' | 'sign-second' | 'hold' | 'reject',
    successMsg: string,
  ) => {
    setBusyId(orderId);
    setToast(null);
    try {
      const body = action === 'hold' || action === 'reject' ? JSON.stringify({ reason: reasonText.trim() }) : undefined;
      const updated = await adminFetch<BuybackOrder>(
        `/api/v1/admin/cashout/${encodeURIComponent(orderId)}/${action}`,
        { method: 'POST', body },
      );
      setToast({ kind: 'ok', text: `${successMsg}（${updated.order_no} → ${updated.status}）` });
      setReasonText('');
      if (selectedOrder?.id === orderId) setSelectedOrder(updated);
      await loadQueue();
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  const runLegAction = async (
    orderId: string,
    legId: string,
    action: 'retry' | 'reconcile' | 'approve-change-dest',
    successMsg: string,
  ) => {
    setBusyId(legId);
    setToast(null);
    try {
      const updated = await adminFetch<BuybackOrder>(
        `/api/v1/admin/cashout/${encodeURIComponent(orderId)}/legs/${encodeURIComponent(legId)}/${action}`,
        { method: 'POST' },
      );
      setToast({ kind: 'ok', text: `${successMsg}（${updated.order_no} → ${updated.status}）` });
      setSelectedOrder(updated);
      await loadQueue();
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>折现审批队列与风控抽屉（{activeSite}）</h1>
          <p>
            遵循 T0-3 不可逆状态机：<code>first_dispatched_at</code> 写入后整单永久禁驳回；<code>2/2</code> 双签与失败改付严格要求两位不同管理员确认；本地 Mock 代付控制台位于{' '}
            <a href="http://127.0.0.1:18711/mock/payout" target="_blank" rel="noreferrer">
              <code>http://127.0.0.1:18711/mock/payout</code>
            </a>
            。
          </p>
        </div>
        <button type="button" className="luka-btn" onClick={() => void loadQueue()} disabled={loading}>
          {loading ? '刷新中...' : '刷新队列'}
        </button>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <div className="luka-tab-bar" role="tablist" aria-label="Cashout Status Filter">
        {STATUS_FILTERS.map((st) => (
          <button
            key={st}
            type="button"
            className={`luka-tab-btn${statusFilter === st ? ' active' : ''}`}
            onClick={() => setStatusFilter(st)}
          >
            {st}
          </button>
        ))}
      </div>

      <section className="luka-card">
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>单号 / 时间</th>
                <th>玩家 UID</th>
                <th>审批等级 / 标签</th>
                <th>件数 / 腿数</th>
                <th>毛额 / 费用 / 实付</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: '#737373', padding: 24 }}>
                    {loading ? '加载中...' : '当前筛选下暂无折现订单。'}
                  </td>
                </tr>
              ) : (
                orders.map((o) => {
                  const gates = evaluateOrderActionGates(o, operator.id, canApprove, canCosign);
                  return (
                    <tr key={o.id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 600 }}>
                          {o.order_no}
                        </div>
                        <div style={{ fontSize: 12, color: '#737373' }}>
                          {new Date(o.created_at).toLocaleString()}
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="luka-btn"
                          style={{ padding: '2px 8px', fontSize: 12 }}
                          onClick={() => void openRiskDossier(o.user_public_uid || '')}
                        >
                          {o.user_public_uid || o.user_id} · 体检
                        </button>
                      </td>
                      <td>
                        <span className={`l-badge ${o.approval_tier === 'DUAL_2_OF_2' ? 'amber' : 'blue'}`}>
                          {o.approval_tier}
                        </span>
                        {o.risk_flags?.length > 0 && (
                          <div style={{ fontSize: 11, color: '#b45309', marginTop: 2 }}>
                            {o.risk_flags.join(', ')}
                          </div>
                        )}
                      </td>
                      <td>
                        {o.item_count} 张 · {o.leg_count} 腿
                      </td>
                      <td className="mono">
                        <div>
                          毛 {formatAdminMinor(o.gross_minor, decimals, o.currency)} ({formatAdminMicroUSD(o.gross_micro_usd)})
                        </div>
                        <div style={{ fontSize: 12, color: '#525252' }}>
                          费 -{formatAdminMinor(o.total_fee_minor, decimals, o.currency)} · 净{' '}
                          <strong>{formatAdminMinor(o.total_net_minor, decimals, o.currency)}</strong>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`l-badge ${
                            o.status === 'COMPLETED'
                              ? 'green'
                              : o.status === 'REJECTED' || o.status === 'CANCELLED'
                                ? 'gray'
                                : 'amber'
                          }`}
                        >
                          {o.status}
                        </span>
                        {o.first_dispatched_at && (
                          <div style={{ fontSize: 11, color: '#2563eb', marginTop: 2 }}>已派发（不可逆）</div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="luka-btn"
                            onClick={() => void openOrderDetail(o.id)}
                          >
                            详情 / 打款腿
                          </button>
                          {gates.canApproveOrFirstSign && (
                            <button
                              type="button"
                              className="luka-btn primary"
                              disabled={busyId === o.id}
                              onClick={() =>
                                void runOrderAction(
                                  o.id,
                                  'approve',
                                  o.approval_tier === 'SINGLE_1_OF_1' ? '1/1 审批放行' : '2/2 第一签已落库',
                                )
                              }
                            >
                              {o.approval_tier === 'SINGLE_1_OF_1' ? '1/1 放行' : '2/2 第一签'}
                            </button>
                          )}
                          {gates.canSecondSign && (
                            <button
                              type="button"
                              className="luka-btn primary"
                              disabled={busyId === o.id}
                              onClick={() => void runOrderAction(o.id, 'sign-second', '2/2 异员二签通过并派发')}
                            >
                              2/2 异员二签
                            </button>
                          )}
                          {gates.sameOperatorBlocked && (
                            <span className="l-badge amber">待另一管理员二签</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Order Detail & Payout Legs Centered Modal (immediately visible, never hidden below table) */}
      {selectedOrder && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedOrder(null);
          }}
        >
          <div className="luka-dialog luka-modal-lg">
            <div className="luka-sku-picker-head">
              <div>
                <h2 className="luka-card-title" style={{ margin: 0 }}>
                  折现单详情：{selectedOrder.order_no}（{selectedOrder.status}）
                </h2>
                <div style={{ fontSize: 12, color: '#525252', marginTop: 2 }}>
                  玩家：{selectedOrder.user_public_uid} · 审批级别：{selectedOrder.approval_tier} · 实付净额：
                  {formatAdminMinor(selectedOrder.total_net_minor, decimals, selectedOrder.currency)}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => void openRiskDossier(selectedOrder.user_public_uid || '')}
                >
                  打开风控体检
                </button>
                <button
                  type="button"
                  className="luka-icon-btn"
                  onClick={() => setSelectedOrder(null)}
                  aria-label="关闭详情"
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="luka-modal-body">

          {(() => {
            const gates = evaluateOrderActionGates(selectedOrder, operator.id, canApprove, canCosign);
            if (!gates.canHold && !gates.canReject && !gates.canApproveOrFirstSign && !gates.canSecondSign) {
              return null;
            }
            return (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
                <input
                  className="luka-input"
                  style={{ maxWidth: 300 }}
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder="挂起/驳回原因（选填）"
                />
                {gates.canApproveOrFirstSign && (
                  <button
                    type="button"
                    className="luka-btn primary"
                    disabled={busyId === selectedOrder.id}
                    onClick={() =>
                      void runOrderAction(
                        selectedOrder.id,
                        'approve',
                        selectedOrder.approval_tier === 'SINGLE_1_OF_1' ? '1/1 审批放行' : '2/2 第一签已落库',
                      )
                    }
                  >
                    {selectedOrder.approval_tier === 'SINGLE_1_OF_1' ? '1/1 放行派款' : '2/2 第一签'}
                  </button>
                )}
                {gates.canSecondSign && (
                  <button
                    type="button"
                    className="luka-btn primary"
                    disabled={busyId === selectedOrder.id}
                    onClick={() => void runOrderAction(selectedOrder.id, 'sign-second', '2/2 异员二签通过')}
                  >
                    2/2 异员二签放款
                  </button>
                )}
                {gates.canHold && (
                  <button
                    type="button"
                    className="luka-btn"
                    disabled={busyId === selectedOrder.id}
                    onClick={() => void runOrderAction(selectedOrder.id, 'hold', '已挂起')}
                  >
                    挂起 ON_HOLD
                  </button>
                )}
                {gates.canReject && (
                  <button
                    type="button"
                    className="luka-btn"
                    style={{ color: '#b91c1c' }}
                    disabled={busyId === selectedOrder.id}
                    onClick={() => void runOrderAction(selectedOrder.id, 'reject', '已驳回退回藏品')}
                  >
                    驳回退卡（仅未派发可用）
                  </button>
                )}
              </div>
            );
          })()}

          <h3 style={{ fontSize: 14, margin: '8px 0' }}>打款腿（Payout Legs）与 S4.3 重试 / 查单 / 改付双签</h3>
          <div style={{ display: 'grid', gap: 10 }}>
            {(selectedOrder.legs ?? []).map((leg) => (
              <div
                key={leg.id}
                style={{ border: '1px solid #e5e5e5', borderRadius: 8, padding: 12, background: '#fafafa' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div>
                    <strong className="mono">{leg.leg_no}</strong> · {leg.rail} ({leg.channel_code}) ·{' '}
                    <strong>{leg.masked_label}</strong>{' '}
                    <span className="l-badge gray">{leg.principal_rail}</span>{' '}
                    <span className={`l-badge ${leg.status === 'COMPLETED' ? 'green' : 'amber'}`}>{leg.status}</span>
                  </div>
                  <div className="mono">
                    实付：<strong>{formatAdminWire(leg.rail, leg.wire_currency, leg.wire_amount_minor, decimals)}</strong>{' '}
                    （毛 {formatAdminMinor(leg.gross_minor, decimals, selectedOrder.currency)} / 费 -
                    {formatAdminMinor(leg.fee_minor, decimals, selectedOrder.currency)}）
                  </div>
                </div>
                {leg.last_failure_reason && (
                  <div style={{ color: '#b91c1c', fontSize: 12, marginTop: 4 }}>失败/异常说明：{leg.last_failure_reason}</div>
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  {canReconcile && (leg.status === 'FAILED_CONFIRMED' || leg.status === 'READY_DISPATCH') && (
                    <button
                      type="button"
                      className="luka-btn primary"
                      disabled={busyId === leg.id}
                      onClick={() => void runLegAction(selectedOrder.id, leg.id, 'retry', '原方式重试派发已触发')}
                    >
                      原方式重试（不重收费）
                    </button>
                  )}
                  {canReconcile && (leg.status === 'UNKNOWN' || leg.status === 'DISPATCHING') && (
                    <button
                      type="button"
                      className="luka-btn"
                      disabled={busyId === leg.id}
                      onClick={() => void runLegAction(selectedOrder.id, leg.id, 'reconcile', '原单查证完成')}
                    >
                      原单查证 Reconcile（严禁重发）
                    </button>
                  )}
                  {canCosign && leg.status === 'CHANGE_DEST_PENDING_APPROVAL' && (
                    <button
                      type="button"
                      className="luka-btn primary"
                      disabled={busyId === leg.id}
                      onClick={() =>
                        void runLegAction(
                          selectedOrder.id,
                          leg.id,
                          'approve-change-dest',
                          leg.pending_change_approval_id ? '改付 2/2 异员二签通过并重派' : '改付 2/2 第一签已记录',
                        )
                      }
                    >
                      {leg.pending_change_approval_id ? '改收款 2/2 异员二签' : '改收款 2/2 第一签'}
                    </button>
                  )}
                </div>
                {(leg.attempts ?? []).length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 12, color: '#525252' }}>
                    {leg.attempts!.map((a) => (
                      <div key={a.id} className="mono">
                        Attempt #{a.attempt_seq}: {a.provider_request_no} · {a.status}
                        {a.provider_tx_id ? ` · tx=${a.provider_tx_id}` : ''}
                        {a.failure_reason ? ` · ${a.failure_reason}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <h3 style={{ fontSize: 14, margin: '14px 0 8px' }}>
            包含藏品明细（共 {selectedOrder.items?.length ?? 0} 张）
          </h3>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>藏品编号</th>
                  <th>SKU / 卡名</th>
                  <th>档位</th>
                  <th>冻结 FMV</th>
                  <th>冻结折现毛额</th>
                </tr>
              </thead>
              <tbody>
                {(selectedOrder.items ?? []).map((it) => (
                  <tr key={it.id}>
                    <td className="mono">{it.vault_item_no}</td>
                    <td>
                      <strong>{it.sku_name}</strong> <span className="mono">({it.sku_code})</span>
                    </td>
                    <td>{it.tier_code}</td>
                    <td className="mono">{formatAdminMinor(it.frozen_fmv_minor, decimals, selectedOrder.currency)}</td>
                    <td className="mono">
                      <strong>{formatAdminMinor(it.cashout_gross_minor, decimals, selectedOrder.currency)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setSelectedOrder(null)}>
                关闭详情
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-over Zero-PII User Risk Dossier Drawer */}
      {(dossier || dossierLoading) && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.45)',
            display: 'flex',
            justifyContent: 'flex-end',
            zIndex: 60,
          }}
          onClick={() => setDossier(null)}
        >
          <div
            style={{
              width: 440,
              maxWidth: '94vw',
              height: '100%',
              background: '#fff',
              padding: 20,
              overflowY: 'auto',
              boxShadow: '-8px 0 24px rgba(0,0,0,0.18)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>零 PII 用户风控体检抽屉</h2>
              <button type="button" className="luka-btn" onClick={() => setDossier(null)}>
                关闭
              </button>
            </div>
            {dossierLoading || !dossier ? (
              <p>读取中...</p>
            ) : (
              <div style={{ display: 'grid', gap: 12, fontSize: 13 }}>
                <div className="luka-card" style={{ padding: 12 }}>
                  <div>
                    <strong>Public UID</strong>: <code className="mono">{dossier.public_uid}</code>
                  </div>
                  <div>
                    站点 / 币种：{dossier.site_code} / {dossier.home_currency} · 模式：{dossier.account_mode}
                  </div>
                  <div>
                    冻结状态：{dossier.is_frozen ? '已冻结' : '正常'} · 首充解锁：
                    {dossier.first_deposit_completed ? '已完成' : '未完成'} · 主轨：{dossier.active_primary_rail || '未定'}
                  </div>
                </div>
                <div className="luka-card" style={{ padding: 12 }}>
                  <strong>原路退本净充值水位线</strong>
                  <div className="mono" style={{ marginTop: 6 }}>
                    FIAT：成熟 {formatAdminMinor(dossier.fiat_watermark.settled_remaining_minor, decimals, dossier.home_currency)} / 在途{' '}
                    {formatAdminMinor(dossier.fiat_watermark.inflight_reserved_minor, decimals, dossier.home_currency)} / 冷却{' '}
                    {formatAdminMinor(dossier.fiat_watermark.cooling_minor, decimals, dossier.home_currency)}
                  </div>
                  <div className="mono" style={{ marginTop: 4 }}>
                    USDT：成熟 {formatAdminMinor(dossier.usdt_watermark.settled_remaining_minor, decimals, dossier.home_currency)} / 在途{' '}
                    {formatAdminMinor(dossier.usdt_watermark.inflight_reserved_minor, decimals, dossier.home_currency)}
                  </div>
                </div>
                <div className="luka-card" style={{ padding: 12 }}>
                  <strong>24h 与历史活跃汇总</strong>
                  <div className="mono" style={{ marginTop: 6 }}>
                    近 24h 折现累计（含在途）：<strong>{formatAdminMicroUSD(dossier.user_24h_cashout_micro_usd)}</strong>
                  </div>
                  <div className="mono">
                    累计充值：{formatAdminMinor(dossier.total_topup_minor, decimals, dossier.home_currency)} · 累计抽包：{dossier.total_draw_count} 单
                  </div>
                  <div className="mono">
                    累计卖回：{formatAdminMinor(dossier.total_sellback_minor, decimals, dossier.home_currency)} · 累计折现：
                    {formatAdminMinor(dossier.total_cashout_minor, decimals, dossier.home_currency)}
                  </div>
                  <div>当前在库藏品：{dossier.active_vault_item_count} 张</div>
                </div>
                <div className="luka-card" style={{ padding: 12 }}>
                  <strong>已绑定脱敏收款账户（{dossier.payout_accounts.length}）</strong>
                  {dossier.payout_accounts.length === 0 ? (
                    <p style={{ color: '#737373' }}>暂无绑定账户</p>
                  ) : (
                    dossier.payout_accounts.map((a) => (
                      <div key={a.id} style={{ marginTop: 4 }} className="mono">
                        [{a.rail}] {a.masked_label} ({a.channel_code}){a.is_default ? ' · 默认' : ''}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

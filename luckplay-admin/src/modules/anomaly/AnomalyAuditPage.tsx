import { useCallback, useEffect, useState } from 'react';
import { adminFetch, hasPerm, type Operator, type Site } from '../../app/api';
import { HelpTip } from '../../shared/HelpTip';
import {
  formatMinorToInput,
  formatScaledIntDisplay,
  parseMajorToMinor,
} from '../../shared/moneyUnits';

interface PaymentAttemptRow {
  id: string;
  attempt_no: string;
  site_code: string;
  user_id: string;
  purpose: 'TOPUP' | 'SHIPPING_FEE' | string;
  rail: 'FIAT' | 'CRYPTO_USDT' | string;
  channel_code: string;
  provider_code: string;
  provider_order_no: string;
  provider_tx_id?: string;
  wire_currency: string;
  wire_amount_minor: number;
  credit_currency: string;
  credit_amount_minor: number;
  frozen_micro_usd: number;
  status: string;
  pay_expires_at: string;
  paid_at?: string;
  settled_at?: string;
  failure_reason?: string;
  created_at: string;
  updated_at: string;
}

interface PaymentAnomalyResolution {
  id: string;
  payment_attempt_id: string;
  attempt_no: string;
  site_code: string;
  anomaly_status_snapshot: string;
  resolution_action: 'MANUAL_REFUND_COMPLETED' | 'FALSE_ALARM_CLOSED' | 'DISPUTE_WRITEOFF' | string;
  refund_tx_ref?: string;
  refund_currency?: string;
  refund_amount_minor: number;
  resolution_note: string;
  provider_query_snapshot_json?: unknown;
  resolved_by_operator_id: string;
  resolved_by_actor: string;
  resolved_at: string;
}

interface PaymentAnomalyItem {
  attempt: PaymentAttemptRow;
  user_public_uid: string;
  resolution?: PaymentAnomalyResolution | null;
}

interface PaymentAnomalySummary {
  pending_late_paid_count: number;
  pending_mismatch_count: number;
  resolved_count: number;
  failed_or_expired_24h_count: number;
}

interface ListPaymentAnomaliesResponse {
  summary: PaymentAnomalySummary;
  items: PaymentAnomalyItem[];
  next_cursor?: string;
}

interface ProviderQueryResult {
  attempt_id: string;
  attempt_no: string;
  site_code: string;
  local_status: string;
  provider_result: {
    attempt_no: string;
    provider_code: string;
    provider_order_no: string;
    provider_tx_id?: string;
    status: string;
    wire_currency: string;
    wire_amount_minor: number;
    paid_at_utc?: string;
  };
  queried_at_utc: string;
}

interface OutboundPayoutLeg {
  id: string;
  leg_no: string;
  leg_seq: number;
  rail: string;
  channel_code: string;
  masked_label: string;
  wire_currency: string;
  wire_amount_minor: number;
  status: string;
  attempt_count: number;
  last_failure_reason?: string;
}

interface OutboundAnomalyOrder {
  id: string;
  order_no: string;
  site_code: string;
  user_public_uid?: string;
  currency: string;
  gross_minor: number;
  total_net_minor: number;
  status: string;
  risk_flags?: string[];
  created_at: string;
  legs?: OutboundPayoutLeg[];
}

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
  onNavigateCashout?: () => void;
}

function currencyDecimals(cur: string, siteDecimals: number): number {
  const c = (cur || '').toUpperCase();
  if (c === 'USDT' || c === 'USD') return 2;
  if (c === 'JPY' || c === 'KRW' || c === 'VND' || c === 'IDR') return 0;
  return siteDecimals;
}

function formatMoneyAmount(minor: number, cur: string, siteDecimals: number): string {
  const dec = currencyDecimals(cur, siteDecimals);
  return `${formatScaledIntDisplay(minor, dec, dec)} ${cur}`;
}

function statusBadge(status: string) {
  switch (status) {
    case 'LATE_PAID_REFUND_PENDING':
      return <span className="l-badge amber">迟到付款待退</span>;
    case 'AMOUNT_MISMATCH_HOLD':
      return <span className="l-badge red">金额/币种不符挂起</span>;
    case 'FAILED':
      return <span className="l-badge gray">支付失败</span>;
    case 'EXPIRED':
      return <span className="l-badge gray">超时关闭</span>;
    case 'UNKNOWN':
      return <span className="l-badge amber">通道未知待查单</span>;
    case 'FAILED_CONFIRMED':
    case 'PARTIAL_FAILED':
      return <span className="l-badge red">确认失败</span>;
    case 'PAYOUT_IN_PROGRESS':
      return <span className="l-badge blue">打款在途</span>;
    case 'HOLD':
      return <span className="l-badge amber">风控暂挂</span>;
    default:
      return <span className="l-badge gray">{status}</span>;
  }
}

function resolutionLabel(action: string): string {
  switch (action) {
    case 'MANUAL_REFUND_COMPLETED':
      return '已完成原路退款';
    case 'FALSE_ALARM_CLOSED':
      return '查证未扣款（误报关单）';
    case 'DISPUTE_WRITEOFF':
      return '争议调账核销';
    default:
      return action;
  }
}

function purposeLabel(purpose: string): string {
  return purpose === 'SHIPPING_FEE' ? '发货运费支付' : '钱包充值';
}

export function AnomalyAuditPage({
  operator,
  perms,
  sites,
  activeSite,
  onNavigateCashout,
}: Props) {
  const canReconcile = hasPerm(operator, perms, 'cashout:reconcile');
  const siteMeta = sites.find((s) => s.site_code === activeSite);
  const siteDecimals = siteMeta?.display_decimals ?? 2;

  const [activeTab, setActiveTab] = useState<'payin' | 'payout'>('payin');

  // --- Tab 1: Inbound Payin Anomalies ---
  const [statusFilter, setStatusFilter] = useState('ALL_ANOMALIES');
  const [resolutionFilter, setResolutionFilter] = useState('ALL');
  const [purposeFilter, setPurposeFilter] = useState('ALL');
  const [keyword, setKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [summary, setSummary] = useState<PaymentAnomalySummary>({
    pending_late_paid_count: 0,
    pending_mismatch_count: 0,
    resolved_count: 0,
    failed_or_expired_24h_count: 0,
  });
  const [items, setItems] = useState<PaymentAnomalyItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string>('');
  const [loadingMore, setLoadingMore] = useState(false);

  // Detail & Closeout Modal
  const [selectedItem, setSelectedItem] = useState<PaymentAnomalyItem | null>(null);
  const [queryingProvider, setQueryingProvider] = useState(false);
  const [providerSnap, setProviderSnap] = useState<ProviderQueryResult | null>(null);
  const [modalError, setModalError] = useState('');

  // Closeout form (read-only until operator clicks "登记核销/退款")
  const [resolveFormOpen, setResolveFormOpen] = useState(false);
  const [resolutionAction, setResolutionAction] = useState<
    'MANUAL_REFUND_COMPLETED' | 'FALSE_ALARM_CLOSED' | 'DISPUTE_WRITEOFF'
  >('MANUAL_REFUND_COMPLETED');
  const [refundTxRef, setRefundTxRef] = useState('');
  const [refundAmountText, setRefundAmountText] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false);
  const [submittingResolve, setSubmittingResolve] = useState(false);

  // --- Tab 2: Outbound Payout Anomalies ---
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [payoutOrders, setPayoutOrders] = useState<OutboundAnomalyOrder[]>([]);
  const [payoutDetailMap, setPayoutDetailMap] = useState<Record<string, OutboundAnomalyOrder>>({});
  const [reconcilingLegKey, setReconcilingLegKey] = useState('');

  const loadPayinAnomalies = useCallback(
    async (cursorId = '', append = false) => {
      if (!activeSite) return;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError('');
      try {
        const qs = new URLSearchParams({
          site_code: activeSite,
          status: statusFilter,
          resolution: resolutionFilter,
          purpose: purposeFilter,
          limit: '20',
        });
        if (keyword.trim()) qs.set('keyword', keyword.trim());
        if (cursorId) qs.set('cursor_id', cursorId);

        const res = await adminFetch<ListPaymentAnomaliesResponse>(
          `/api/v1/admin/payment-anomalies?${qs.toString()}`,
        );
        setSummary(res.summary);
        setItems((prev) => (append ? [...prev, ...(res.items ?? [])] : res.items ?? []));
        setNextCursor(res.next_cursor ?? '');
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载入款异常单失败');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeSite, statusFilter, resolutionFilter, purposeFilter, keyword],
  );

  const loadOutboundAnomalies = useCallback(async () => {
    if (!activeSite) return;
    setPayoutLoading(true);
    setError('');
    try {
      const [inProg, partFail, holdRes] = await Promise.all([
        adminFetch<{ items: OutboundAnomalyOrder[] }>(
          `/api/v1/admin/cashout/queue?site_code=${encodeURIComponent(activeSite)}&status=PAYOUT_IN_PROGRESS&limit=20`,
        ),
        adminFetch<{ items: OutboundAnomalyOrder[] }>(
          `/api/v1/admin/cashout/queue?site_code=${encodeURIComponent(activeSite)}&status=PARTIAL_FAILED&limit=20`,
        ),
        adminFetch<{ items: OutboundAnomalyOrder[] }>(
          `/api/v1/admin/cashout/queue?site_code=${encodeURIComponent(activeSite)}&status=HOLD&limit=20`,
        ),
      ]);
      const merged = [
        ...(partFail.items ?? []),
        ...(inProg.items ?? []),
        ...(holdRes.items ?? []),
      ];
      setPayoutOrders(merged);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载出款异常单失败');
    } finally {
      setPayoutLoading(false);
    }
  }, [activeSite]);

  useEffect(() => {
    if (activeTab === 'payin') {
      void loadPayinAnomalies('', false);
    } else {
      void loadOutboundAnomalies();
    }
  }, [activeTab, loadPayinAnomalies, loadOutboundAnomalies]);

  function openDetailModal(item: PaymentAnomalyItem) {
    setSelectedItem(item);
    setProviderSnap(null);
    setModalError('');
    setResolveFormOpen(false);
    setConfirmResolveOpen(false);
    setResolutionAction('MANUAL_REFUND_COMPLETED');
    setRefundTxRef('');
    const dec = currencyDecimals(item.attempt.wire_currency, siteDecimals);
    setRefundAmountText(formatMinorToInput(item.attempt.wire_amount_minor, dec));
    setResolutionNote('');
  }

  async function handleQueryProvider() {
    if (!selectedItem || !canReconcile) return;
    setQueryingProvider(true);
    setModalError('');
    try {
      const res = await adminFetch<ProviderQueryResult>(
        `/api/v1/admin/payment-anomalies/${selectedItem.attempt.id}/query-provider`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setProviderSnap(res);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '向通道查单失败');
    } finally {
      setQueryingProvider(false);
    }
  }

  function handlePreValidateResolve() {
    if (!selectedItem) return;
    setModalError('');
    if (resolutionNote.trim().length < 5) {
      setModalError('核销说明至少填写 5 个字，写清查证依据与退款渠道。');
      return;
    }
    if (resolutionAction === 'MANUAL_REFUND_COMPLETED') {
      if (!refundTxRef.trim()) {
        setModalError('选择「已完成原路退款」时，必须填写第三方通道退款流水号或链上 TxHash。');
        return;
      }
      const dec = currencyDecimals(selectedItem.attempt.wire_currency, siteDecimals);
      const parsed = parseMajorToMinor(refundAmountText, dec, {
        allowZero: false,
        label: '实退金额',
      });
      if (!parsed.ok) {
        setModalError(parsed.error);
        return;
      }
    }
    setConfirmResolveOpen(true);
  }

  async function handleConfirmResolve() {
    if (!selectedItem || submittingResolve) return;
    setSubmittingResolve(true);
    setModalError('');
    try {
      const dec = currencyDecimals(selectedItem.attempt.wire_currency, siteDecimals);
      let refundMinor = 0;
      let refundCur = '';
      if (resolutionAction === 'MANUAL_REFUND_COMPLETED') {
        const parsed = parseMajorToMinor(refundAmountText, dec, {
          allowZero: false,
          label: '实退金额',
        });
        if (!parsed.ok) {
          setModalError(parsed.error);
          setConfirmResolveOpen(false);
          return;
        }
        refundMinor = parsed.value;
        refundCur = selectedItem.attempt.wire_currency;
      }

      const payload: Record<string, unknown> = {
        resolution_action: resolutionAction,
        refund_tx_ref: resolutionAction === 'MANUAL_REFUND_COMPLETED' ? refundTxRef.trim() : '',
        refund_currency: refundCur,
        refund_amount_minor: refundMinor,
        resolution_note: resolutionNote.trim(),
      };
      if (providerSnap) {
        payload.provider_query_snapshot_json = providerSnap;
      }

      const rec = await adminFetch<PaymentAnomalyResolution>(
        `/api/v1/admin/payment-anomalies/${selectedItem.attempt.id}/resolve`,
        { method: 'POST', body: JSON.stringify(payload) },
      );

      setSelectedItem({ ...selectedItem, resolution: rec });
      setConfirmResolveOpen(false);
      setResolveFormOpen(false);
      setNotice(`单号 ${selectedItem.attempt.attempt_no} 已完成人工核销归档（${resolutionLabel(rec.resolution_action)}）。`);
      void loadPayinAnomalies('', false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '提交人工核销失败');
      setConfirmResolveOpen(false);
    } finally {
      setSubmittingResolve(false);
    }
  }

  async function handleExpandPayoutOrder(orderId: string) {
    if (payoutDetailMap[orderId]) {
      setPayoutDetailMap((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      return;
    }
    try {
      const detail = await adminFetch<OutboundAnomalyOrder>(`/api/v1/admin/cashout/${orderId}`);
      setPayoutDetailMap((prev) => ({ ...prev, [orderId]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载折现打款腿详情失败');
    }
  }

  async function handleReconcilePayoutLeg(orderId: string, legId: string) {
    if (!canReconcile) return;
    const key = `${orderId}:${legId}`;
    setReconcilingLegKey(key);
    setError('');
    setNotice('');
    try {
      await adminFetch(`/api/v1/admin/cashout/${orderId}/legs/${legId}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(`已通过 Zone 3 向通道发起原单查证（打款腿 ${legId}），列表已刷新。`);
      const detail = await adminFetch<OutboundAnomalyOrder>(`/api/v1/admin/cashout/${orderId}`);
      setPayoutDetailMap((prev) => ({ ...prev, [orderId]: detail }));
      void loadOutboundAnomalies();
    } catch (err) {
      setError(err instanceof Error ? err.message : '触发代付查单失败');
    } finally {
      setReconcilingLegKey('');
    }
  }

  const isSelectedResolvable =
    selectedItem &&
    !selectedItem.resolution &&
    (selectedItem.attempt.status === 'LATE_PAID_REFUND_PENDING' ||
      selectedItem.attempt.status === 'AMOUNT_MISMATCH_HOLD');

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>
            异常单与退款查证
            <HelpTip text="统一汇聚入款异常（超时迟到付款、实付金额或币种不符挂起）与出款异常（打款未知/部分失败腿）。系统绝不会自动给迟到或篡改回调入账，必须经财务原单查证后原路退款或人工核销关单。" />
          </h1>
          <p>
            当前站点：{activeSite || '—'} · 列表默认只读，支持经 Zone 3 单次主动查单与带二次确认的不可逆核销归档
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {!canReconcile && (
            <span className="l-badge gray">当前账号仅只读（缺少 cashout:reconcile 权限）</span>
          )}
          <button
            type="button"
            className="l-btn"
            onClick={() =>
              activeTab === 'payin' ? void loadPayinAnomalies('', false) : void loadOutboundAnomalies()
            }
          >
            刷新列表
          </button>
        </div>
      </div>

      {error && <div className="luka-alert err">{error}</div>}
      {notice && <div className="luka-alert ok">{notice}</div>}

      {/* Top 4 KPI Cards */}
      <div className="luka-kpi-grid" style={{ marginBottom: 16 }}>
        <div className="luka-kpi-card">
          <div className="luka-kpi-label">
            待退迟到付款
            <HelpTip text="订单已过 15 分钟支付窗口关闭，但第三方通道延迟扣款成功。系统已拦截拒绝入账，须核对通道商户后台后原路退回玩家并在此登记退款流水号。" />
          </div>
          <div
            className="luka-kpi-val"
            style={{ color: summary.pending_late_paid_count > 0 ? '#b45309' : '#171717' }}
          >
            {summary.pending_late_paid_count}
          </div>
          <div className="luka-kpi-sub">LATE_PAID_REFUND_PENDING · 未核销</div>
        </div>

        <div className="luka-kpi-card">
          <div className="luka-kpi-label">
            金额/币种不符挂起
            <HelpTip text="通道回调的实付金额或币种与本地锁汇应付金额不一致（常见于 USDT 玩家少转/多转手续费，或异常篡改回调）。系统已自动风控挂起且未入账。" />
          </div>
          <div
            className="luka-kpi-val"
            style={{ color: summary.pending_mismatch_count > 0 ? '#b91c1c' : '#171717' }}
          >
            {summary.pending_mismatch_count}
          </div>
          <div className="luka-kpi-sub">AMOUNT_MISMATCH_HOLD · 未核销</div>
        </div>

        <div className="luka-kpi-card">
          <div className="luka-kpi-label">已核销归档</div>
          <div className="luka-kpi-val" style={{ color: '#047857' }}>
            {summary.resolved_count}
          </div>
          <div className="luka-kpi-sub">单笔唯一核销锁 · 永久防双退</div>
        </div>

        <div className="luka-kpi-card">
          <div className="luka-kpi-label">近 24h 失败 / 超时单</div>
          <div className="luka-kpi-val">{summary.failed_or_expired_24h_count}</div>
          <div className="luka-kpi-sub">可按需查证以防漏回调</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="luka-tabs">
        <button
          type="button"
          className={`luka-tab ${activeTab === 'payin' ? 'active' : ''}`}
          onClick={() => setActiveTab('payin')}
        >
          入款异常与退款查证（充值 / 运费）
        </button>
        <button
          type="button"
          className={`luka-tab ${activeTab === 'payout' ? 'active' : ''}`}
          onClick={() => setActiveTab('payout')}
        >
          出款异常与未知腿联动（折现代付）
        </button>
      </div>

      {activeTab === 'payin' ? (
        <div className="luka-card" style={{ padding: 18 }}>
          <div className="luka-filter-bar">
            <select
              className="l-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL_ANOMALIES">全部待查异常（迟到付款 + 金额不符）</option>
              <option value="LATE_PAID_REFUND_PENDING">仅迟到付款待退</option>
              <option value="AMOUNT_MISMATCH_HOLD">仅金额/币种不符挂起</option>
              <option value="EXPIRED">超时关闭单（排查漏回调）</option>
              <option value="FAILED">支付失败单（排查漏回调）</option>
            </select>

            <select
              className="l-select"
              value={resolutionFilter}
              onChange={(e) => setResolutionFilter(e.target.value)}
            >
              <option value="ALL">全部核销状态</option>
              <option value="UNRESOLVED">仅未核销（待处理）</option>
              <option value="RESOLVED">仅已核销结案</option>
            </select>

            <select
              className="l-select"
              value={purposeFilter}
              onChange={(e) => setPurposeFilter(e.target.value)}
            >
              <option value="ALL">全部业务用途</option>
              <option value="TOPUP">钱包充值 (TOPUP)</option>
              <option value="SHIPPING_FEE">发货运费 (SHIPPING_FEE)</option>
            </select>

            <input
              className="l-input"
              style={{ minWidth: 240 }}
              placeholder="搜支付单号 PAY... / 通道流水号 / 玩家 UID"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadPayinAnomalies('', false);
              }}
            />

            <button
              type="button"
              className="l-btn primary"
              onClick={() => void loadPayinAnomalies('', false)}
            >
              查询
            </button>
          </div>

          <div className="luka-table-wrap">
            <table className="l-table">
              <thead>
                <tr>
                  <th>支付单号 / 用途</th>
                  <th>玩家 UID</th>
                  <th>通道与轨道</th>
                  <th>应收金额（外付 / 入账）</th>
                  <th>通道流水号</th>
                  <th>异常状态</th>
                  <th>核销进度</th>
                  <th>发生时间 (UTC)</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', color: '#737373', padding: 28 }}>
                      正在加载入款异常记录…
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', color: '#737373', padding: 28 }}>
                      当前筛选条件下无异常支付单（资金回调健康）。
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const a = item.attempt;
                    return (
                      <tr key={a.id}>
                        <td>
                          <div style={{ fontWeight: 600, fontFamily: 'monospace' }}>{a.attempt_no}</div>
                          <div style={{ fontSize: 12, color: '#737373' }}>{purposeLabel(a.purpose)}</div>
                        </td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                          {item.user_public_uid || a.user_id}
                        </td>
                        <td>
                          <div>{a.channel_code}</div>
                          <div style={{ fontSize: 12, color: '#737373' }}>
                            {a.rail} · {a.provider_code || '未分配'}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>
                            {formatMoneyAmount(a.wire_amount_minor, a.wire_currency, siteDecimals)}
                          </div>
                          <div style={{ fontSize: 12, color: '#737373' }}>
                            入账：{formatMoneyAmount(a.credit_amount_minor, a.credit_currency, siteDecimals)}
                          </div>
                        </td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                          {a.provider_tx_id || <span style={{ color: '#a3a3a3' }}>—</span>}
                        </td>
                        <td>
                          {statusBadge(a.status)}
                          {a.failure_reason && (
                            <div
                              style={{
                                fontSize: 11,
                                color: '#737373',
                                maxWidth: 200,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                marginTop: 4,
                              }}
                              title={a.failure_reason}
                            >
                              {a.failure_reason}
                            </div>
                          )}
                        </td>
                        <td>
                          {item.resolution ? (
                            <div>
                              <span className="l-badge green">已结案</span>
                              <div style={{ fontSize: 11, color: '#525252', marginTop: 3 }}>
                                {resolutionLabel(item.resolution.resolution_action)}
                              </div>
                            </div>
                          ) : a.status === 'LATE_PAID_REFUND_PENDING' ||
                            a.status === 'AMOUNT_MISMATCH_HOLD' ? (
                            <span className="l-badge amber">待人工核销</span>
                          ) : (
                            <span style={{ color: '#a3a3a3', fontSize: 12 }}>仅查证</span>
                          )}
                        </td>
                        <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                          {a.updated_at.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="l-btn"
                            onClick={() => openDetailModal(item)}
                          >
                            {item.resolution ? '查看核销档案' : '查证 / 核销'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {nextCursor && (
            <div style={{ marginTop: 14, textAlign: 'center' }}>
              <button
                type="button"
                className="l-btn"
                disabled={loadingMore}
                onClick={() => void loadPayinAnomalies(nextCursor, true)}
              >
                {loadingMore ? '加载中…' : '加载更多'}
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Outbound Payout Anomalies */
        <div className="luka-card" style={{ padding: 18 }}>
          <div className="luka-header-row" style={{ marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 15 }}>
                出款异常与未知腿联动队列
                <HelpTip text="展示当前处于打款在途、部分失败或风控暂挂的折现单。若打款腿进入 UNKNOWN（通道超时未知），严禁盲目重打，请先点击「向通道查单」确认最终资金状态。" />
              </h3>
              <p className="luka-field-hint" style={{ margin: '4px 0 0' }}>
                需执行改收款账户 2/2 双签或完整风控体检时，可一键跳转至「折现审批与风控抽屉」。
              </p>
            </div>
            {onNavigateCashout && (
              <button type="button" className="l-btn primary" onClick={onNavigateCashout}>
                前往折现审批与风控抽屉
              </button>
            )}
          </div>

          <div className="luka-table-wrap">
            <table className="l-table">
              <thead>
                <tr>
                  <th>折现单号</th>
                  <th>玩家 UID</th>
                  <th>毛额 / 净应付</th>
                  <th>订单状态</th>
                  <th>创建时间 (UTC)</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {payoutLoading ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: '#737373', padding: 28 }}>
                      正在加载出款异常队列…
                    </td>
                  </tr>
                ) : payoutOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: '#737373', padding: 28 }}>
                      当前站点无异常在途或部分失败的折现单。
                    </td>
                  </tr>
                ) : (
                  payoutOrders.map((ord) => {
                    const expanded = payoutDetailMap[ord.id];
                    return (
                      <>
                        <tr key={ord.id}>
                          <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{ord.order_no}</td>
                          <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                            {ord.user_public_uid || '—'}
                          </td>
                          <td>
                            <div>{formatMoneyAmount(ord.gross_minor, ord.currency, siteDecimals)}</div>
                            <div style={{ fontSize: 12, color: '#737373' }}>
                              净付：{formatMoneyAmount(ord.total_net_minor, ord.currency, siteDecimals)}
                            </div>
                          </td>
                          <td>{statusBadge(ord.status)}</td>
                          <td style={{ fontSize: 12 }}>
                            {ord.created_at.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="l-btn"
                              onClick={() => void handleExpandPayoutOrder(ord.id)}
                            >
                              {expanded ? '收起打款腿' : '展开打款腿'}
                            </button>
                          </td>
                        </tr>
                        {expanded && (
                          <tr key={`${ord.id}-legs`}>
                            <td colSpan={6} style={{ background: '#fafafa', padding: 14 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                                打款腿明细（支持对 UNKNOWN / DISPATCHED 腿发起通道原单查证）：
                              </div>
                              {(expanded.legs ?? []).length === 0 ? (
                                <div style={{ fontSize: 12, color: '#737373' }}>暂无拆单腿记录。</div>
                              ) : (
                                <table className="l-table" style={{ background: '#fff' }}>
                                  <thead>
                                    <tr>
                                      <th>腿号</th>
                                      <th>渠道 / 脱敏收款目标</th>
                                      <th>汇出金额</th>
                                      <th>腿状态</th>
                                      <th>失败说明</th>
                                      <th>原单查证</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(expanded.legs ?? []).map((leg) => {
                                      const legKey = `${ord.id}:${leg.id}`;
                                      const canQueryLeg =
                                        canReconcile &&
                                        (leg.status === 'UNKNOWN' || leg.status === 'DISPATCHED');
                                      return (
                                        <tr key={leg.id}>
                                          <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                                            {leg.leg_no}
                                          </td>
                                          <td style={{ fontSize: 12 }}>
                                            {leg.channel_code} · {leg.masked_label}
                                          </td>
                                          <td style={{ fontWeight: 600 }}>
                                            {formatMoneyAmount(
                                              leg.wire_amount_minor,
                                              leg.wire_currency,
                                              siteDecimals,
                                            )}
                                          </td>
                                          <td>{statusBadge(leg.status)}</td>
                                          <td style={{ fontSize: 12, color: '#737373' }}>
                                            {leg.last_failure_reason || '—'}
                                          </td>
                                          <td>
                                            <button
                                              type="button"
                                              className="l-btn"
                                              disabled={!canQueryLeg || reconcilingLegKey === legKey}
                                              onClick={() =>
                                                void handleReconcilePayoutLeg(ord.id, leg.id)
                                              }
                                            >
                                              {reconcilingLegKey === legKey
                                                ? '查单中…'
                                                : '向通道查单'}
                                            </button>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              )}
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail & Resolution Modal */}
      {selectedItem && (
        <div className="luka-dialog-backdrop" onClick={() => setSelectedItem(null)}>
          <div
            className="luka-dialog"
            style={{ maxWidth: 680, maxHeight: '88vh', overflowY: 'auto', padding: 20 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="luka-header-row" style={{ marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 17 }}>
                  异常支付单查证档案 · {selectedItem.attempt.attempt_no}
                </h2>
                <div style={{ fontSize: 12, color: '#737373', marginTop: 4 }}>
                  玩家 UID：{selectedItem.user_public_uid || selectedItem.attempt.user_id} ·{' '}
                  {purposeLabel(selectedItem.attempt.purpose)}
                </div>
              </div>
              <button
                type="button"
                className="l-btn"
                onClick={() => setSelectedItem(null)}
              >
                关闭
              </button>
            </div>

            {modalError && <div className="luka-alert err">{modalError}</div>}

            {/* Read-only forensic detail box */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 10,
                background: '#fafafa',
                border: '1px solid #e5e5e5',
                borderRadius: 10,
                padding: 14,
                fontSize: 13,
                marginBottom: 14,
              }}
            >
              <div>
                <span style={{ color: '#737373' }}>本地状态：</span>
                {statusBadge(selectedItem.attempt.status)}
              </div>
              <div>
                <span style={{ color: '#737373' }}>渠道 / 通道商：</span>
                <strong>
                  {selectedItem.attempt.channel_code} ({selectedItem.attempt.provider_code || '—'})
                </strong>
              </div>
              <div>
                <span style={{ color: '#737373' }}>外部应收金额：</span>
                <strong>
                  {formatMoneyAmount(
                    selectedItem.attempt.wire_amount_minor,
                    selectedItem.attempt.wire_currency,
                    siteDecimals,
                  )}
                </strong>
              </div>
              <div>
                <span style={{ color: '#737373' }}>站内应入金额：</span>
                <strong>
                  {formatMoneyAmount(
                    selectedItem.attempt.credit_amount_minor,
                    selectedItem.attempt.credit_currency,
                    siteDecimals,
                  )}
                </strong>
              </div>
              <div>
                <span style={{ color: '#737373' }}>通道预下单号：</span>
                <code>{selectedItem.attempt.provider_order_no || '—'}</code>
              </div>
              <div>
                <span style={{ color: '#737373' }}>通道交易流水号：</span>
                <code>{selectedItem.attempt.provider_tx_id || '—'}</code>
              </div>
              <div>
                <span style={{ color: '#737373' }}>支付截止时间 (UTC)：</span>
                <span>{selectedItem.attempt.pay_expires_at.slice(0, 19).replace('T', ' ')}</span>
              </div>
              <div>
                <span style={{ color: '#737373' }}>通道实付时间 (UTC)：</span>
                <span>
                  {selectedItem.attempt.paid_at
                    ? selectedItem.attempt.paid_at.slice(0, 19).replace('T', ' ')
                    : '—'}
                </span>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <span style={{ color: '#737373' }}>系统拦截/异常详情：</span>
                <div
                  style={{
                    marginTop: 4,
                    padding: '6px 8px',
                    background: '#fff',
                    border: '1px solid #e5e5e5',
                    borderRadius: 6,
                    fontFamily: 'monospace',
                    fontSize: 12,
                    wordBreak: 'break-all',
                  }}
                >
                  {selectedItem.attempt.failure_reason || '无'}
                </div>
              </div>
            </div>

            {/* Step 1: One-shot Zone 3 Provider Query */}
            <div
              style={{
                border: '1px solid #e5e5e5',
                borderRadius: 10,
                padding: 14,
                marginBottom: 14,
              }}
            >
              <div className="luka-header-row" style={{ marginBottom: 8 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  第一步：经 Zone 3 向支付通道发起实时原单查证
                  <HelpTip text="仅在财务点击时发起单次 S2S 查单（严禁前端轮询），直接核对通道侧该笔单号的真实扣款状态与实付金额，并自动记入审计日志。" />
                </div>
                <button
                  type="button"
                  className="l-btn"
                  disabled={!canReconcile || queryingProvider}
                  onClick={() => void handleQueryProvider()}
                >
                  {queryingProvider ? '正在向通道查证…' : '向通道查单'}
                </button>
              </div>
              {providerSnap ? (
                <div
                  style={{
                    background: '#f0f9ff',
                    border: '1px solid #bae6fd',
                    borderRadius: 8,
                    padding: 10,
                    fontSize: 12,
                  }}
                >
                  <div>
                    <strong>通道实时状态：</strong>
                    {providerSnap.provider_result.status} ｜ <strong>通道流水号：</strong>
                    <code>{providerSnap.provider_result.provider_tx_id || '—'}</code>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <strong>通道实付金额：</strong>
                    {formatMoneyAmount(
                      providerSnap.provider_result.wire_amount_minor,
                      providerSnap.provider_result.wire_currency,
                      siteDecimals,
                    )}{' '}
                    ｜ <strong>查证时间 (UTC)：</strong>
                    {providerSnap.queried_at_utc.slice(0, 19).replace('T', ' ')}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#737373' }}>
                  点击右侧按钮可单次调用外部通道原单查询接口核实资金是否真实到账。
                </div>
              )}
            </div>

            {/* Step 2: Existing Resolution Record OR Explicit Edit Unlock */}
            {selectedItem.resolution ? (
              <div
                style={{
                  background: '#ecfdf5',
                  border: '1px solid #a7f3d0',
                  borderRadius: 10,
                  padding: 14,
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700, color: '#065f46', marginBottom: 8 }}>
                  已核销结案（不可修改 · 防重复退款锁已生效）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                  <div>
                    核销结论：<strong>{resolutionLabel(selectedItem.resolution.resolution_action)}</strong>
                  </div>
                  <div>
                    操作人：<code>{selectedItem.resolution.resolved_by_actor}</code>
                  </div>
                  <div>
                    第三方退款流水号：
                    <code>{selectedItem.resolution.refund_tx_ref || '—'}</code>
                  </div>
                  <div>
                    实退金额：
                    <strong>
                      {selectedItem.resolution.refund_amount_minor > 0
                        ? formatMoneyAmount(
                            selectedItem.resolution.refund_amount_minor,
                            selectedItem.resolution.refund_currency ||
                              selectedItem.attempt.wire_currency,
                            siteDecimals,
                          )
                        : '0（无资金退回）'}
                    </strong>
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    核销说明：{selectedItem.resolution.resolution_note}
                  </div>
                  <div style={{ gridColumn: '1 / -1', fontSize: 12, color: '#047857' }}>
                    结案时间 (UTC)：
                    {selectedItem.resolution.resolved_at.slice(0, 19).replace('T', ' ')}
                  </div>
                </div>
              </div>
            ) : isSelectedResolvable ? (
              <div style={{ border: '1px solid #e5e5e5', borderRadius: 10, padding: 14 }}>
                <div className="luka-header-row" style={{ marginBottom: resolveFormOpen ? 12 : 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>
                    第二步：登记人工原路退款 / 异常核销结案
                    <HelpTip text="请先在通道商户后台（如 TopPay / USDT 托管后台）确认已执行原路退回，再回到本页登记退款流水号结案。每笔异常单全库唯一锁定，结案后不可重复操作。" />
                  </div>
                  {!resolveFormOpen && (
                    <button
                      type="button"
                      className="l-btn primary"
                      disabled={!canReconcile}
                      onClick={() => setResolveFormOpen(true)}
                    >
                      开始登记核销
                    </button>
                  )}
                </div>

                {resolveFormOpen && (
                  <div>
                    <div className="luka-field">
                      <label className="luka-field-label">核销结论<span className="luka-req">*</span></label>
                      <select
                        className="l-select"
                        value={resolutionAction}
                        onChange={(e) =>
                          setResolutionAction(
                            e.target.value as
                              | 'MANUAL_REFUND_COMPLETED'
                              | 'FALSE_ALARM_CLOSED'
                              | 'DISPUTE_WRITEOFF',
                          )
                        }
                      >
                        <option value="MANUAL_REFUND_COMPLETED">
                          已完成原路退款（已在通道商后台退回原支付方）
                        </option>
                        <option value="FALSE_ALARM_CLOSED">
                          原单查证未扣款（伪造/误报回调，无需退款关单）
                        </option>
                        <option value="DISPUTE_WRITEOFF">
                          争议调账核销（其他线下财务平账结案）
                        </option>
                      </select>
                    </div>

                    {resolutionAction === 'MANUAL_REFUND_COMPLETED' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                        <div className="luka-field">
                          <label className="luka-field-label">
                            第三方退款流水号 / TxHash<span className="luka-req">*</span>
                          </label>
                          <input
                            className="l-input"
                            placeholder="如 RF-TOPPAY-2026... 或 链上哈希"
                            value={refundTxRef}
                            onChange={(e) => setRefundTxRef(e.target.value)}
                          />
                        </div>
                        <div className="luka-field">
                          <label className="luka-field-label">
                            实退金额（{selectedItem.attempt.wire_currency}，正常小数）<span className="luka-req">*</span>
                          </label>
                          <input
                            className="l-input"
                            placeholder="如 500.00"
                            value={refundAmountText}
                            onChange={(e) => setRefundAmountText(e.target.value)}
                          />
                        </div>
                      </div>
                    )}

                    <div className="luka-field">
                      <label className="luka-field-label">核销查证备注（5~500 字）<span className="luka-req">*</span></label>
                      <textarea
                        className="l-input"
                        rows={3}
                        placeholder="写明商户后台核对时间、退款原因及对账凭证号（请勿录入玩家手机号/银行卡等明文隐私信息）"
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                      />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        type="button"
                        className="l-btn"
                        onClick={() => setResolveFormOpen(false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="l-btn primary"
                        disabled={!canReconcile}
                        onClick={handlePreValidateResolve}
                      >
                        提交核销（需二次确认）
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#737373' }}>
                当前单据状态为 <code>{selectedItem.attempt.status}</code>，非待退异常单，无需人工核销（仅支持原单查证）。
              </div>
            )}
          </div>
        </div>
      )}

      {/* Secondary Confirmation Modal */}
      {confirmResolveOpen && selectedItem && (
        <div
          className="luka-dialog-backdrop"
          style={{ zIndex: 90 }}
          onClick={() => !submittingResolve && setConfirmResolveOpen(false)}
        >
          <div
            className="luka-dialog"
            style={{ maxWidth: 460, padding: 20 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>二次确认：不可逆核销归档</h3>
            <p style={{ fontSize: 13, color: '#525252', lineHeight: 1.6 }}>
              确认对异常单 <code>{selectedItem.attempt.attempt_no}</code> 执行{' '}
              <strong>{resolutionLabel(resolutionAction)}</strong> 吗？
              {resolutionAction === 'MANUAL_REFUND_COMPLETED' && (
                <>
                  <br />
                  实退金额：<strong>{refundAmountText} {selectedItem.attempt.wire_currency}</strong>
                  <br />
                  退款流水号：<code>{refundTxRef.trim()}</code>
                </>
              )}
              <br />
              提交后将永久锁定结案并写入审计日志，无法撤销或重复核销。
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button
                type="button"
                className="l-btn"
                disabled={submittingResolve}
                onClick={() => setConfirmResolveOpen(false)}
              >
                返回检查
              </button>
              <button
                type="button"
                className="l-btn primary"
                disabled={submittingResolve}
                onClick={() => void handleConfirmResolve()}
              >
                {submittingResolve ? '提交中…' : '确认核销结案'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { adminFetch, hasPerm, type ApprovalRecord, type FxRateVersion, type Operator } from '../../app/api';

interface FxListResponse {
  active_version: number;
  active: FxRateVersion | null;
  history: FxRateVersion[];
}

interface PublishFxReceipt {
  submitted_version: number;
  active_version: number;
  cosign_used: boolean;
  rate: FxRateVersion;
}

interface FxRatesPageProps {
  operator: Operator;
  perms: string[];
  activeSite: string;
}

export function FxRatesPage({ operator, perms, activeSite }: FxRatesPageProps) {
  const canWriteFx = hasPerm(operator, perms, 'fx:rate:write');
  const canConfirmApproval = hasPerm(operator, perms, 'approval:cosign:write');

  const [fxData, setFxData] = useState<FxListResponse | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [buyMicro, setBuyMicro] = useState('');
  const [sellMicro, setSellMicro] = useState('');
  const [fiatFee, setFiatFee] = useState('0');
  const [trc20Fee, setTrc20Fee] = useState('0');
  const [bep20Fee, setBep20Fee] = useState('0');
  const [approvalId, setApprovalId] = useState('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function fetchSiteFx(site: string, isCancelled?: () => boolean) {
    setLoading(true);
    try {
      const data = await adminFetch<FxListResponse>(`/api/v1/admin/sites/${site}/fx-rates`);
      if (isCancelled?.()) return;
      setFxData(data);
      if (data.active) {
        setBuyMicro(String(data.active.buy_rate_micro));
        setSellMicro(String(data.active.sell_rate_micro));
        setFiatFee(String(data.active.fiat_payout_fee_minor));
        setTrc20Fee(String(data.active.usdt_trc20_fee_micro_usd));
        setBep20Fee(String(data.active.usdt_bep20_fee_micro_usd));
      } else {
        setBuyMicro('');
        setSellMicro('');
        setFiatFee('0');
        setTrc20Fee('0');
        setBep20Fee('0');
      }
    } catch (err) {
      if (!isCancelled?.()) {
        setFxData(null);
        setToast({ kind: 'err', text: `读取汇率失败：${err instanceof Error ? err.message : String(err)}` });
      }
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }

    try {
      const appr = await adminFetch<{ items: ApprovalRecord[] }>(`/api/v1/admin/sites/${site}/approvals`);
      if (!isCancelled?.()) {
        setApprovals(appr.items ?? []);
      }
    } catch {
      if (!isCancelled?.()) {
        setApprovals([]);
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    // Immediately wipe previous site draft/version state so switching sites NEVER submits stale cross-site rates!
    setFxData(null);
    setApprovals([]);
    setBuyMicro('');
    setSellMicro('');
    setFiatFee('0');
    setTrc20Fee('0');
    setBep20Fee('0');
    setApprovalId('');
    setToast(null);
    if (!activeSite) return;
    void fetchSiteFx(activeSite, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [activeSite]);

  async function publishRate(e: FormEvent) {
    e.preventDefault();
    if (!canWriteFx) return;
    setToast(null);
    if (!fxData) {
      setToast({ kind: 'err', text: '站点汇率数据尚未加载完成，请稍候重试' });
      return;
    }
    setSubmitting(true);
    try {
      const receipt = await adminFetch<PublishFxReceipt>(`/api/v1/admin/sites/${activeSite}/fx-rates`, {
        method: 'POST',
        body: JSON.stringify({
          expected_version: fxData.active_version,
          buy_rate_micro: Number(buyMicro),
          sell_rate_micro: Number(sellMicro),
          fiat_payout_fee_minor: Number(fiatFee),
          usdt_trc20_fee_micro_usd: Number(trc20Fee),
          usdt_bep20_fee_micro_usd: Number(bep20Fee),
          approval_id: approvalId.trim() || undefined,
        }),
      });
      setToast({
        kind: 'ok',
        text: `发布成功：回执版本 v${receipt.submitted_version} / 当前生效 v${receipt.active_version}（ID: ${receipt.rate.id}）`,
      });
      setApprovalId('');
      await fetchSiteFx(activeSite);
    } catch (err) {
      setToast({ kind: 'err', text: `发布失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmApproval(id: string) {
    if (!canConfirmApproval) return;
    setToast(null);
    try {
      await adminFetch<ApprovalRecord>(`/api/v1/admin/approvals/${id}/confirm`, { method: 'POST' });
      setToast({ kind: 'ok', text: `双签审批 ${id} 已复核通过，可填入审批 ID 执行高危发布` });
      await fetchSiteFx(activeSite);
    } catch (err) {
      setToast({ kind: 'err', text: `复核失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  const active = fxData?.active ?? null;

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>双边汇率与双签审批（{activeSite}）</h1>
          <p>
            不可变版本化汇率表（1,000,000 = 1.000000 本币 / 1 USD），硬约束 <code>sell &gt;= buy</code>；单次或 24h 累计调幅 &gt; 5% 强制异员双签。
          </p>
        </div>
        <span className={`l-badge ${active ? 'green' : 'amber'}`}>
          {loading ? '读取中...' : active ? `当前生效 v${fxData?.active_version}` : '尚未配置汇率'}
        </span>
      </div>

      <div className="luka-kpi-3">
        <div>
          <div className="luka-kpi-label">生效版本 / 币种</div>
          <div className="luka-kpi-val">
            v{fxData?.active_version ?? 0} {active ? `· ${active.currency}` : ''}
          </div>
        </div>
        <div>
          <div className="luka-kpi-label">买入价 Buy Rate（充值折算）</div>
          <div className="luka-kpi-val">
            {active ? formatMicroRate(active.buy_rate_micro) : '—'}
          </div>
        </div>
        <div>
          <div className="luka-kpi-label">卖出价 Sell Rate（折现出金）</div>
          <div className="luka-kpi-val">
            {active ? formatMicroRate(active.sell_rate_micro) : '—'}
          </div>
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">发布不可变汇率新版本</h2>
          {!canWriteFx && <span className="l-badge amber">只读权限（缺少 fx:rate:write）</span>}
        </div>
        <form onSubmit={publishRate} className="luka-form-grid luka-form-grid-3">
          <label>
            <span>买入汇率 (buy_rate_micro)</span>
            <input
              className="luka-input luka-mono"
              value={buyMicro}
              onChange={(e) => setBuyMicro(e.target.value)}
              disabled={!canWriteFx}
              placeholder="如 35000000"
              required
            />
          </label>
          <label>
            <span>卖出汇率 (sell_rate_micro)</span>
            <input
              className="luka-input luka-mono"
              value={sellMicro}
              onChange={(e) => setSellMicro(e.target.value)}
              disabled={!canWriteFx}
              placeholder="如 35500000"
              required
            />
          </label>
          <label>
            <span>法币代付费 (minor)</span>
            <input
              className="luka-input luka-mono"
              value={fiatFee}
              onChange={(e) => setFiatFee(e.target.value)}
              disabled={!canWriteFx}
              required
            />
          </label>
          <label>
            <span>TRC20 链费 (micro_usd)</span>
            <input
              className="luka-input luka-mono"
              value={trc20Fee}
              onChange={(e) => setTrc20Fee(e.target.value)}
              disabled={!canWriteFx}
              required
            />
          </label>
          <label>
            <span>BEP20 链费 (micro_usd)</span>
            <input
              className="luka-input luka-mono"
              value={bep20Fee}
              onChange={(e) => setBep20Fee(e.target.value)}
              disabled={!canWriteFx}
              required
            />
          </label>
          <label>
            <span>双签审批 ID（调幅 &gt; 5% 时填）</span>
            <input
              className="luka-input luka-mono"
              value={approvalId}
              onChange={(e) => setApprovalId(e.target.value)}
              disabled={!canWriteFx}
              placeholder="雪花审批 ID 字符串"
            />
          </label>
          {canWriteFx && (
            <div className="luka-span-full">
              <button type="submit" className="luka-btn primary" disabled={loading || submitting || !fxData}>
                {submitting
                  ? '发布中...'
                  : `发布新汇率版本（乐观锁 v${fxData?.active_version ?? 0}）`}
              </button>
            </div>
          )}
        </form>
      </section>

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">汇率不可变历史（{fxData?.history?.length ?? 0}）</h2>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>版本</th>
                <th>币种</th>
                <th>买入 (Buy)</th>
                <th>卖出 (Sell)</th>
                <th>法币代付费</th>
                <th>TRC20 / BEP20 链费</th>
                <th>发布人</th>
                <th>生效时间 (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {(fxData?.history ?? []).length === 0 ? (
                <tr>
                  <td colSpan={8} className="luka-empty">
                    暂无汇率历史记录。
                  </td>
                </tr>
              ) : (
                (fxData?.history ?? []).map((item) => (
                  <tr key={item.id}>
                    <td className="luka-num-nowrap">
                      <strong>v{item.version}</strong>
                    </td>
                    <td>{item.currency}</td>
                    <td className="luka-num-nowrap luka-mono">{formatMicroRate(item.buy_rate_micro)}</td>
                    <td className="luka-num-nowrap luka-mono">{formatMicroRate(item.sell_rate_micro)}</td>
                    <td className="luka-num-nowrap luka-mono">{item.fiat_payout_fee_minor}</td>
                    <td className="luka-num-nowrap luka-mono">
                      {item.usdt_trc20_fee_micro_usd} / {item.usdt_bep20_fee_micro_usd}
                    </td>
                    <td>{item.create_by}</td>
                    <td className="luka-num-nowrap">{item.effective_at}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">站点异员双签记录（<code>sys_maker_checker_approvals</code> · {approvals.length}）</h2>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>审批单号 / ID</th>
                <th>动作类型</th>
                <th>目标单号</th>
                <th>模式</th>
                <th>发起人 / 复核人</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {approvals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="luka-empty">
                    当前站点暂无双签审批单。
                  </td>
                </tr>
              ) : (
                approvals.map((a) => {
                  const isSelfMaker = a.maker_operator_id === operator.id;
                  return (
                    <tr key={a.id}>
                      <td>
                        <div className="luka-mono" style={{ fontSize: 12, fontWeight: 700 }}>
                          {a.approval_no}
                        </div>
                        <div className="luka-field-hint luka-mono">ID: {a.id}</div>
                      </td>
                      <td>
                        <span className="l-badge blue">{a.action_type}</span>
                      </td>
                      <td className="luka-mono">{a.target_order_id}</td>
                      <td>{a.auth_mode}</td>
                      <td className="luka-num-nowrap">
                        op:{a.maker_operator_id}
                        {a.checker_operator_id ? ` → op:${a.checker_operator_id}` : ''}
                      </td>
                      <td>
                        <span
                          className={`l-badge ${
                            a.status === 'APPROVED' || a.status === 'CONSUMED'
                              ? 'green'
                              : a.status === 'PENDING_CHECKER'
                                ? 'amber'
                                : 'gray'
                          }`}
                        >
                          {a.status}
                        </span>
                      </td>
                      <td>
                        {a.status === 'PENDING_CHECKER' && canConfirmApproval ? (
                          isSelfMaker ? (
                            <span className="luka-field-hint">需异员复核</span>
                          ) : (
                            <button type="button" className="luka-btn primary sm" onClick={() => confirmApproval(a.id)}>
                              异员复核确认
                            </button>
                          )
                        ) : a.status === 'APPROVED' && canWriteFx ? (
                          <button type="button" className="luka-btn sm" onClick={() => setApprovalId(a.id)}>
                            填入审批 ID
                          </button>
                        ) : (
                          <span className="luka-field-hint">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function formatMicroRate(micro: number): string {
  const whole = Math.floor(micro / 1_000_000);
  const frac = String(Math.abs(micro % 1_000_000)).padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}.00`;
}

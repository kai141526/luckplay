import { useEffect, useState, type FormEvent } from 'react';
import { adminFetch, type ApprovalRecord, type FxRateVersion } from '../../app/api';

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

export function FxRatesPage({ activeSite }: { activeSite: string }) {
  const [fxData, setFxData] = useState<FxListResponse | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [buyMicro, setBuyMicro] = useState('');
  const [sellMicro, setSellMicro] = useState('');
  const [fiatFee, setFiatFee] = useState('0');
  const [trc20Fee, setTrc20Fee] = useState('0');
  const [bep20Fee, setBep20Fee] = useState('0');
  const [approvalId, setApprovalId] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(false);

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
    } catch {
      if (!isCancelled?.()) {
        setFxData(null);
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
    setMsg('');
    if (!activeSite) return;
    void fetchSiteFx(activeSite, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [activeSite]);

  async function publishRate(e: FormEvent) {
    e.preventDefault();
    setMsg('');
    if (!fxData) {
      setMsg('站点汇率数据尚未加载完成，请稍候重试');
      return;
    }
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
      setMsg(
        `发布成功：回执版本 v${receipt.submitted_version} / 当前生效 v${receipt.active_version}（ID: ${receipt.rate.id}）`,
      );
      setApprovalId('');
      await fetchSiteFx(activeSite);
    } catch (err) {
      setMsg(`发布失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function confirmApproval(id: string) {
    setMsg('');
    try {
      await adminFetch<ApprovalRecord>(`/api/v1/admin/approvals/${id}/confirm`, { method: 'POST' });
      setMsg(`双签审批 ${id} 已复核通过`);
      await fetchSiteFx(activeSite);
    } catch (err) {
      setMsg(`复核失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!activeSite) {
    return <div>请先在顶部选择站点。</div>;
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
      <section style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 16 }}>
        <h3 style={{ marginTop: 0 }}>不可变双边汇率发布（{activeSite} · 当前 v{fxData?.active_version ?? 0}）</h3>
        <p style={{ fontSize: 12, color: '#64748b' }}>
          单位：`1,000,000 = 1.000000` 本币/1 USD；约束 `sell &gt;= buy`；单次或 24h 累计调幅 &gt; 5% 须附异员双签审批 ID。
        </p>
        <form onSubmit={publishRate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label>买入汇率 (buy_rate_micro)：<input value={buyMicro} onChange={(e) => setBuyMicro(e.target.value)} required /></label>
          <label>卖出汇率 (sell_rate_micro)：<input value={sellMicro} onChange={(e) => setSellMicro(e.target.value)} required /></label>
          <label>本地法币代付费 (minor)：<input value={fiatFee} onChange={(e) => setFiatFee(e.target.value)} required /></label>
          <label>TRC20 链费 (micro_usd)：<input value={trc20Fee} onChange={(e) => setTrc20Fee(e.target.value)} required /></label>
          <label>BEP20 链费 (micro_usd)：<input value={bep20Fee} onChange={(e) => setBep20Fee(e.target.value)} required /></label>
          <label>双签审批 ID（调幅 &gt; 5% 时填）：<input value={approvalId} onChange={(e) => setApprovalId(e.target.value)} placeholder="雪花审批ID字符串" /></label>
          {msg && <div style={{ fontSize: 13, color: '#0369a1' }}>{msg}</div>}
          <button type="submit" disabled={loading || !fxData}>
            {loading ? '加载中...' : `发布新汇率版本（乐观锁 v${fxData?.active_version ?? 0}）`}
          </button>
        </form>
      </section>

      <section style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 16 }}>
        <h3 style={{ marginTop: 0 }}>汇率不可变历史 &amp; Dev 双签列表</h3>
        <h4>最近汇率版本</h4>
        <ul style={{ paddingLeft: 18, fontSize: 13 }}>
          {(fxData?.history ?? []).map((item) => (
            <li key={item.id}>
              v{item.version}：buy={item.buy_rate_micro} / sell={item.sell_rate_micro} ({item.currency}) · {item.create_by}
            </li>
          ))}
        </ul>
        <h4>站点双签记录（`sys_maker_checker_approvals`）</h4>
        <ul style={{ paddingLeft: 18, fontSize: 13 }}>
          {approvals.map((a) => (
            <li key={a.id} style={{ marginBottom: 6 }}>
              [{a.status}] {a.approval_no} ({a.action_type} / {a.target_order_id})
              {a.status === 'PENDING_CHECKER' && (
                <button type="button" onClick={() => confirmApproval(a.id)} style={{ marginLeft: 8 }}>
                  异员复核确认
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

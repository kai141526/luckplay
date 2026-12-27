import { useEffect, useState, type FormEvent } from 'react';
import { adminFetch, hasPerm, type ApprovalRecord, type FxRateVersion, type Operator, type Site } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { HelpTip } from '../../shared/HelpTip';
import {
  formatMicroRateInput,
  formatMicroToInput,
  formatMicroUSD,
  formatMinorMoney,
  formatMinorToInput,
  parseMajorToMinor,
  parseRateToMicro,
  parseUSDToMicro,
} from '../../shared/moneyUnits';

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
  sites?: Site[];
  activeSite: string;
}

export function FxRatesPage({ operator, perms, sites = [], activeSite }: FxRatesPageProps) {
  const { confirm, notify } = useAdminFeedback();
  const canWriteFx = hasPerm(operator, perms, 'fx:rate:write');
  const canConfirmApproval = hasPerm(operator, perms, 'approval:cosign:write');
  const siteMeta = sites.find((s) => s.site_code === activeSite) ?? null;
  const currency = siteMeta?.currency ?? 'THB';
  const symbol = siteMeta?.display_symbol ?? '฿';
  const decimals = siteMeta?.display_decimals ?? 2;

  const [fxData, setFxData] = useState<FxListResponse | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [isEditing, setIsEditing] = useState(false);

  // Human-readable decimal inputs (converted precisely to micro/minor on submit)
  const [buyRateInput, setBuyRateInput] = useState('');
  const [sellRateInput, setSellRateInput] = useState('');
  const [fiatFeeInput, setFiatFeeInput] = useState('0.00');
  const [trc20FeeInput, setTrc20FeeInput] = useState('0.00');
  const [bep20FeeInput, setBep20FeeInput] = useState('0.00');
  const [approvalId, setApprovalId] = useState('');

  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  function syncDraftFromActive(activeRate: FxRateVersion | null) {
    if (activeRate) {
      setBuyRateInput(formatMicroRateInput(activeRate.buy_rate_micro));
      setSellRateInput(formatMicroRateInput(activeRate.sell_rate_micro));
      setFiatFeeInput(formatMinorToInput(activeRate.fiat_payout_fee_minor, decimals));
      setTrc20FeeInput(formatMicroToInput(activeRate.usdt_trc20_fee_micro_usd, 2));
      setBep20FeeInput(formatMicroToInput(activeRate.usdt_bep20_fee_micro_usd, 2));
    } else {
      setBuyRateInput('');
      setSellRateInput('');
      setFiatFeeInput('0.00');
      setTrc20FeeInput('0.00');
      setBep20FeeInput('0.00');
    }
  }

  async function fetchSiteFx(site: string, isCancelled?: () => boolean) {
    setLoading(true);
    try {
      const data = await adminFetch<FxListResponse>(`/api/v1/admin/sites/${site}/fx-rates`);
      if (isCancelled?.()) return;
      setFxData(data);
      syncDraftFromActive(data.active);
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
    setFxData(null);
    setApprovals([]);
    setIsEditing(false);
    setBuyRateInput('');
    setSellRateInput('');
    setFiatFeeInput('0.00');
    setTrc20FeeInput('0.00');
    setBep20FeeInput('0.00');
    setApprovalId('');
    setToast(null);
    if (!activeSite) return;
    void fetchSiteFx(activeSite, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [activeSite, decimals]);

  function startEdit() {
    if (!canWriteFx) return;
    syncDraftFromActive(fxData?.active ?? null);
    setIsEditing(true);
    setToast(null);
  }

  function cancelEdit() {
    syncDraftFromActive(fxData?.active ?? null);
    setApprovalId('');
    setIsEditing(false);
    setToast(null);
  }

  async function publishRate(e: FormEvent) {
    e.preventDefault();
    if (!canWriteFx || !isEditing || submitting) return;
    setToast(null);
    if (!fxData) {
      setToast({ kind: 'err', text: '站点汇率数据尚未加载完成，请稍候重试' });
      return;
    }

    const buyParsed = parseRateToMicro(buyRateInput, { allowZero: false, label: '买入汇率' });
    if (!buyParsed.ok) {
      setToast({ kind: 'err', text: buyParsed.error });
      return;
    }
    const sellParsed = parseRateToMicro(sellRateInput, { allowZero: false, label: '卖出汇率' });
    if (!sellParsed.ok) {
      setToast({ kind: 'err', text: sellParsed.error });
      return;
    }
    if (sellParsed.value < buyParsed.value) {
      setToast({ kind: 'err', text: '卖出汇率必须大于等于买入汇率（sell >= buy），禁止倒挂套利' });
      return;
    }
    const fiatFeeParsed = parseMajorToMinor(fiatFeeInput, decimals, { allowZero: true, label: `法币代付费 (${currency})` });
    if (!fiatFeeParsed.ok) {
      setToast({ kind: 'err', text: fiatFeeParsed.error });
      return;
    }
    const trcParsed = parseUSDToMicro(trc20FeeInput, { allowZero: true, label: 'TRC20 链上费 (USDT)' });
    if (!trcParsed.ok) {
      setToast({ kind: 'err', text: trcParsed.error });
      return;
    }
    const bepParsed = parseUSDToMicro(bep20FeeInput, { allowZero: true, label: 'BEP20 链上费 (USDT)' });
    if (!bepParsed.ok) {
      setToast({ kind: 'err', text: bepParsed.error });
      return;
    }

    const ok = await confirm({
      title: `确认发布 ${activeSite} 站新汇率版本 v${fxData.active_version + 1}`,
      message: `买入价：1 USD = ${buyRateInput} ${currency}；卖出价：1 USD = ${sellRateInput} ${currency}`,
      detail: `法币代付费：${symbol}${fiatFeeInput} ｜ TRC20/BEP20 链上费：$${trc20FeeInput} / $${bep20FeeInput} USDT`,
      confirmText: '确认发布',
    });
    if (!ok) {
      return;
    }

    setSubmitting(true);
    try {
      const receipt = await adminFetch<PublishFxReceipt>(`/api/v1/admin/sites/${activeSite}/fx-rates`, {
        method: 'POST',
        body: JSON.stringify({
          expected_version: fxData.active_version,
          buy_rate_micro: buyParsed.value,
          sell_rate_micro: sellParsed.value,
          fiat_payout_fee_minor: fiatFeeParsed.value,
          usdt_trc20_fee_micro_usd: trcParsed.value,
          usdt_bep20_fee_micro_usd: bepParsed.value,
          approval_id: approvalId.trim() || undefined,
        }),
      });
      setToast({
        kind: 'ok',
        text: `发布成功：回执版本 v${receipt.submitted_version} / 当前生效 v${receipt.active_version}`,
      });
      notify('ok', `已发布 ${activeSite} 站新汇率版本 v${receipt.active_version}`);
      setApprovalId('');
      setIsEditing(false);
      await fetchSiteFx(activeSite);
    } catch (err) {
      const msg = `发布失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmApproval(id: string) {
    if (!canConfirmApproval || confirmingId) return;
    const ok = await confirm({
      title: '确认通过异员双签复核',
      message: `确定复核通过双签审批单 ${id} 吗？`,
      confirmText: '确认复核通过',
    });
    if (!ok) return;
    setToast(null);
    setConfirmingId(id);
    try {
      await adminFetch<ApprovalRecord>(`/api/v1/admin/approvals/${id}/confirm`, { method: 'POST' });
      setToast({ kind: 'ok', text: `双签审批 ${id} 已复核通过，可填入审批 ID 执行高危发布` });
      await fetchSiteFx(activeSite);
    } catch (err) {
      setToast({ kind: 'err', text: `复核失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setConfirmingId(null);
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
  const buyPreview = parseRateToMicro(buyRateInput, { allowZero: false });
  const sellPreview = parseRateToMicro(sellRateInput, { allowZero: false });
  const fiatPreview = parseMajorToMinor(fiatFeeInput, decimals, { allowZero: true });
  const trcPreview = parseUSDToMicro(trc20FeeInput, { allowZero: true });
  const bepPreview = parseUSDToMicro(bep20FeeInput, { allowZero: true });

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>双边汇率与双签审批（{activeSite}）</h1>
          <p>
            按正常小数录入汇率与通道费（例如 <code>35.50</code> {currency}/USD），系统自动无损转换为底层金融整数；硬约束{' '}
            <code>卖出价 ≥ 买入价</code>，单次或 24h 调幅 &gt; 5% 强制异员双签。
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
          <div className="luka-field-hint">
            法币代付费：{active ? formatMinorMoney(active.fiat_payout_fee_minor, decimals, symbol, active.currency) : '—'}
          </div>
        </div>
        <div>
          <div className="luka-kpi-label">
            买入价 Buy Rate（充值折算）
            <HelpTip text="玩家充值 USDT 换算为本币余额时使用的汇率（1 USD 兑换多少本币）。" />
          </div>
          <div className="luka-kpi-val">
            {active ? `1 USD = ${formatMicroRateInput(active.buy_rate_micro)} ${active.currency}` : '—'}
          </div>
          <div className="luka-field-hint">
            TRC20 链费：{active ? `${formatMicroUSD(active.usdt_trc20_fee_micro_usd)} USDT` : '—'}
          </div>
        </div>
        <div>
          <div className="luka-kpi-label">
            卖出价 Sell Rate（折现出金）
            <HelpTip text="玩家折现为 USDT 或按保守口径折算美元储备时使用的汇率，必须 ≥ 买入价。" />
          </div>
          <div className="luka-kpi-val">
            {active ? `1 USD = ${formatMicroRateInput(active.sell_rate_micro)} ${active.currency}` : '—'}
          </div>
          <div className="luka-field-hint">
            BEP20 链费：{active ? `${formatMicroUSD(active.usdt_bep20_fee_micro_usd)} USDT` : '—'}
          </div>
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">双边汇率与出金通道费配置</h2>
          <div className="luka-actions-row">
            {!canWriteFx ? (
              <span className="l-badge amber">只读权限（缺少 fx:rate:write）</span>
            ) : !isEditing ? (
              <>
                <span className="l-badge gray">只读保护态</span>
                <button type="button" className="luka-btn primary sm" onClick={startEdit} disabled={loading}>
                  {active ? '编辑并发布新汇率' : '首次配置汇率'}
                </button>
              </>
            ) : (
              <span className="l-badge amber">编辑中（保存前将弹出二次确认）</span>
            )}
          </div>
        </div>

        {!isEditing ? (
          active ? (
            <div className="luka-readonly-grid">
              <div className="luka-readonly-cell">
                <div className="luka-readonly-cell-label">
                  买入汇率（1 USD 兑 {active.currency}）
                  <HelpTip text="USDT 充值折算本币汇率，底层存储精度 6 位小数。" />
                </div>
                <div className="luka-readonly-cell-val luka-mono">{formatMicroRateInput(active.buy_rate_micro)}</div>
                <div className="luka-field-hint luka-mono">底层：{active.buy_rate_micro} micro</div>
              </div>
              <div className="luka-readonly-cell">
                <div className="luka-readonly-cell-label">
                  卖出汇率（1 USD 兑 {active.currency}）
                  <HelpTip text="本币折现换算 USDT 汇率，硬约束卖出价 ≥ 买入价。" />
                </div>
                <div className="luka-readonly-cell-val luka-mono">{formatMicroRateInput(active.sell_rate_micro)}</div>
                <div className="luka-field-hint luka-mono">底层：{active.sell_rate_micro} micro</div>
              </div>
              <div className="luka-readonly-cell">
                <div className="luka-readonly-cell-label">
                  法币代付定额费（{active.currency}）
                  <HelpTip text="每笔法币折现出金扣除的固定通道手续费。" />
                </div>
                <div className="luka-readonly-cell-val luka-mono">
                  {formatMinorMoney(active.fiat_payout_fee_minor, decimals, symbol, active.currency)}
                </div>
              </div>
              <div className="luka-readonly-cell">
                <div className="luka-readonly-cell-label">TRC20 / BEP20 链上代付费 (USDT)</div>
                <div className="luka-readonly-cell-val luka-mono">
                  {formatMicroUSD(active.usdt_trc20_fee_micro_usd)} / {formatMicroUSD(active.usdt_bep20_fee_micro_usd)}
                </div>
              </div>
            </div>
          ) : (
            <div className="luka-empty">
              当前站点尚未配置汇率，点击右上角「首次配置汇率」按正常小数填写后发布 v1。
            </div>
          )
        ) : (
          <form onSubmit={publishRate} className="luka-form-grid luka-form-grid-3">
            <label>
              <span className="luka-label-row">
                买入汇率（1 USD = ? {currency}）
                <HelpTip text="直接填正常汇率数字（如 35.00，最多 6 位小数），保存时自动换算为 1,000,000 倍底层整数。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={buyRateInput}
                onChange={(e) => setBuyRateInput(e.target.value)}
                disabled={!canWriteFx || !isEditing}
                placeholder="如 35.00"
                required
              />
              <span className="luka-field-hint luka-mono">
                {buyPreview.ok ? `底层整数：${buyPreview.value.toLocaleString()} micro` : buyPreview.error}
              </span>
            </label>
            <label>
              <span className="luka-label-row">
                卖出汇率（1 USD = ? {currency}）
                <HelpTip text="直接填正常汇率数字（如 35.50），必须大于等于买入汇率，确保正向点差保护。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={sellRateInput}
                onChange={(e) => setSellRateInput(e.target.value)}
                disabled={!canWriteFx || !isEditing}
                placeholder="如 35.50"
                required
              />
              <span className="luka-field-hint luka-mono">
                {sellPreview.ok ? `底层整数：${sellPreview.value.toLocaleString()} micro` : sellPreview.error}
              </span>
            </label>
            <label>
              <span className="luka-label-row">
                法币代付手续费（{symbol}{currency}）
                <HelpTip text={`每笔法币折现扣除的定额代付费，直接填正常 ${currency} 金额（如 20.00），自动转换最小单位。`} />
              </span>
              <input
                className="luka-input luka-mono"
                value={fiatFeeInput}
                onChange={(e) => setFiatFeeInput(e.target.value)}
                disabled={!canWriteFx || !isEditing}
                placeholder="如 20.00"
                required
              />
              <span className="luka-field-hint luka-mono">
                {fiatPreview.ok ? `底层整数：${fiatPreview.value.toLocaleString()} minor` : fiatPreview.error}
              </span>
            </label>
            <label>
              <span className="luka-label-row">
                TRC20 链上费（USDT）
                <HelpTip text="USDT TRC20 出金每笔固定链上手续费，直接填正常 USDT 金额（如 1.50）。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={trc20FeeInput}
                onChange={(e) => setTrc20FeeInput(e.target.value)}
                disabled={!canWriteFx || !isEditing}
                placeholder="如 1.50"
                required
              />
              <span className="luka-field-hint luka-mono">
                {trcPreview.ok ? `底层整数：${trcPreview.value.toLocaleString()} micro_usd` : trcPreview.error}
              </span>
            </label>
            <label>
              <span className="luka-label-row">
                BEP20 链上费（USDT）
                <HelpTip text="USDT BEP20 出金每笔固定链上手续费，直接填正常 USDT 金额（如 0.50）。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={bep20FeeInput}
                onChange={(e) => setBep20FeeInput(e.target.value)}
                disabled={!canWriteFx || !isEditing}
                placeholder="如 0.50"
                required
              />
              <span className="luka-field-hint luka-mono">
                {bepPreview.ok ? `底层整数：${bepPreview.value.toLocaleString()} micro_usd` : bepPreview.error}
              </span>
            </label>
            <label>
              <span className="luka-label-row">
                双签审批 ID（调幅 &gt; 5% 时填）
                <HelpTip text="当本次或 24h 累计汇率调幅超过 5% 时，需由另一位管理员在下方审批表复核通过后填入该雪花审批 ID。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={approvalId}
                onChange={(e) => setApprovalId(e.target.value)}
                disabled={!canWriteFx || !isEditing}
                placeholder="常规调幅可留空"
              />
            </label>
            {canWriteFx && isEditing && (
              <div className="luka-span-full luka-actions-row">
                <button type="submit" className="luka-btn primary" disabled={loading || submitting || !fxData}>
                  {submitting
                    ? '发布中（已防重）...'
                    : `确认发布新汇率版本（乐观锁 v${fxData?.active_version ?? 0}）`}
                </button>
                <button type="button" className="luka-btn" onClick={cancelEdit} disabled={submitting}>
                  取消编辑
                </button>
              </div>
            )}
          </form>
        )}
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
                <th>TRC20 / BEP20 链费 (USDT)</th>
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
                    <td className="luka-num-nowrap luka-mono">{formatMicroRateInput(item.buy_rate_micro)}</td>
                    <td className="luka-num-nowrap luka-mono">{formatMicroRateInput(item.sell_rate_micro)}</td>
                    <td className="luka-num-nowrap luka-mono">
                      {formatMinorMoney(item.fiat_payout_fee_minor, decimals, symbol, item.currency)}
                    </td>
                    <td className="luka-num-nowrap luka-mono">
                      {formatMicroUSD(item.usdt_trc20_fee_micro_usd)} / {formatMicroUSD(item.usdt_bep20_fee_micro_usd)}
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
          <h2 className="luka-card-title">站点异员双签记录（{approvals.length}）</h2>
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
                        {a.maker_username ? `${a.maker_username} (op:${a.maker_operator_id})` : `op:${a.maker_operator_id}`}
                        {a.checker_operator_id
                          ? ` → ${a.checker_username ? `${a.checker_username} (op:${a.checker_operator_id})` : `op:${a.checker_operator_id}`}`
                          : ''}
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
                            <button
                              type="button"
                              className="luka-btn primary sm"
                              disabled={confirmingId === a.id}
                              onClick={() => confirmApproval(a.id)}
                            >
                              {confirmingId === a.id ? '复核中...' : '异员复核确认'}
                            </button>
                          )
                        ) : a.status === 'APPROVED' && canWriteFx ? (
                          <button
                            type="button"
                            className="luka-btn sm"
                            onClick={() => {
                              setApprovalId(a.id);
                              setIsEditing(true);
                            }}
                          >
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

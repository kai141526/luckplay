import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  adminFetch,
  hasPerm,
  type Operator,
  type Site,
  type TreasurySeedResponse,
  type TreasurySummaryResponse,
} from '../../app/api';
import { HelpTip } from '../../shared/HelpTip';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import {
  estimateLocalFromMicroUSD,
  formatMicroRateInput,
  formatMicroUSD,
  parseUSDToMicro,
} from '../../shared/moneyUnits';

const PRESETS = [
  { label: '+$1,000', usd: '1000.00' },
  { label: '+$10,000', usd: '10000.00' },
  { label: '+$50,000', usd: '50000.00' },
  { label: '+$100,000', usd: '100000.00' },
] as const;

interface TreasurySeedPageProps {
  operator: Operator;
  perms: string[];
  sites?: Site[];
  activeSite: string;
}

function formatCoverLabel(bps: number, infinite: boolean): string {
  if (infinite || bps < 0) return '∞ (无负债)';
  return `${(bps / 100).toFixed(2)}%`;
}

export function TreasurySeedPage({ operator, perms, sites = [], activeSite }: TreasurySeedPageProps) {
  const { confirm, notify } = useAdminFeedback();
  const canSeed = hasPerm(operator, perms, 'treasury:reserve:write');
  const siteMeta = sites.find((s) => s.site_code === activeSite) ?? null;

  const [summary, setSummary] = useState<TreasurySummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [rail, setRail] = useState<'FIAT' | 'CRYPTO_USDT'>('FIAT');
  const [addUsdInput, setAddUsdInput] = useState('10000.00');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<TreasurySeedResponse | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadSummary = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const data = await adminFetch<TreasurySummaryResponse>(
        `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/treasury/summary`,
      );
      setSummary(data);
    } catch (err) {
      setToast({ kind: 'err', text: `读取资金总储备失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLoading(false);
    }
  }, [activeSite]);

  useEffect(() => {
    setReceipt(null);
    setToast(null);
    setIsEditing(false);
    void loadSummary();
  }, [loadSummary]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSeed || !activeSite || !isEditing || submitting) return;
    setToast(null);

    const parsed = parseUSDToMicro(addUsdInput, {
      allowZero: false,
      label: '注资金额 (USD)',
    });
    if (!parsed.ok) {
      setToast({ kind: 'err', text: parsed.error });
      return;
    }

    const railLabel = rail === 'FIAT' ? 'FIAT（本地法币储备桶）' : 'CRYPTO_USDT（USDT 链上储备桶）';
    const ok = await confirm({
      title: `确认向 ${activeSite} 站注资 $${addUsdInput.trim()} USD`,
      message: `确定向 ${activeSite} 站 ${railLabel} 注入 $${addUsdInput.trim()} USD 储备吗？`,
      detail: '注资后将立即计入站点偿付准备金并永久写入操作审计日志。',
      confirmText: '确认注资',
    });
    if (!ok) {
      return;
    }

    setSubmitting(true);
    try {
      const data = await adminFetch<TreasurySeedResponse>(`/api/v1/admin/sites/${activeSite}/treasury/seed`, {
        method: 'POST',
        body: JSON.stringify({
          rail,
          add_reserve_micro_usd: parsed.value,
        }),
      });
      setReceipt(data);
      setIsEditing(false);
      setToast({
        kind: 'ok',
        text: `站点 ${data.site_code} (${data.rail}) 储备注资 $${addUsdInput.trim()} 成功，已同步写入操作审计日志`,
      });
      notify('ok', `站点 ${data.site_code} 储备注资 $${addUsdInput.trim()} 成功`);
      await loadSummary();
    } catch (err) {
      const msg = `注资失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  const currency = summary?.currency || siteMeta?.currency || 'THB';
  const symbol = summary?.display_symbol || siteMeta?.display_symbol || '฿';
  const decimals = summary?.display_decimals ?? siteMeta?.display_decimals ?? 2;
  const fxRate = summary?.sell_rate_micro || summary?.buy_rate_micro || 0;

  const fiatRail = summary?.rails.find((r) => r.rail === 'FIAT');
  const usdtRail = summary?.rails.find((r) => r.rail === 'CRYPTO_USDT');
  const parsedDraft = parseUSDToMicro(addUsdInput, { allowZero: false, label: '注资金额 (USD)' });
  const draftLocalApprox =
    parsedDraft.ok && fxRate > 0
      ? estimateLocalFromMicroUSD(parsedDraft.value, fxRate, decimals, symbol, currency)
      : null;

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>资金总储备与注资（{activeSite}）</h1>
          <p>
            实时展示全平台与当前站点 <code>FIAT</code>（法币）+ <code>CRYPTO_USDT</code>（USDT）双轨未质押储备与偿付水位（T0-2 ≥ 110%）；注资直接填正常美元金额。
          </p>
        </div>
        <div className="luka-actions-row">
          <button type="button" className="luka-btn sm" onClick={() => void loadSummary()} disabled={loading}>
            {loading ? '刷新中...' : '刷新储备快照'}
          </button>
          <span className="l-badge blue">权限码：treasury:reserve:write</span>
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {/* 全平台总储备（法币 + USDT 分轨汇总） */}
      {summary && (
        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">
              全平台实时总储备（已授权 {summary.platform_totals.site_count} 个站点汇总）
              <HelpTip text="汇总所有已授权站点的实时未质押偿付储备（统一按美元等值核算，同时展示法币轨道与 USDT 轨道拆分）。" />
            </h2>
            <div className="luka-actions-row">
              <span className={`l-badge ${summary.healthy ? 'green' : 'red'}`}>
                {activeSite} Cover：{formatCoverLabel(summary.site_cover_bps, summary.infinite)}
              </span>
              {summary.reconcile_only && <span className="l-badge red">对账只读冻结中</span>}
            </div>
          </div>

          <div className="luka-reserve-hero">
            <div className="luka-reserve-tile is-primary">
              <div className="luka-kpi-label">全平台总未质押储备 (USD 等值)</div>
              <div className="luka-reserve-amount">
                {formatMicroUSD(summary.platform_totals.total_reserve_micro_usd)}
              </div>
              <div className="luka-field-hint">
                全平台现金负债分母：{formatMicroUSD(summary.platform_totals.total_cash_liability_micro_usd)}
              </div>
            </div>

            <div className="luka-reserve-tile is-fiat">
              <div className="luka-kpi-label">
                全平台法币轨道储备（FIAT）
                <HelpTip text="支持本地银行/PromptPay/DuitNow 等法币通道同轨出金的未质押现金储备总和。" />
              </div>
              <div className="luka-reserve-amount" style={{ color: '#166534' }}>
                {formatMicroUSD(summary.platform_totals.fiat_reserve_micro_usd)}
              </div>
              <div className="luka-field-hint">
                当前 {activeSite} 站法币轨：<strong>{formatMicroUSD(fiatRail?.unencumbered_reserve_micro_usd ?? 0)}</strong>
                {fxRate > 0 && fiatRail
                  ? `（≈ ${estimateLocalFromMicroUSD(fiatRail.unencumbered_reserve_micro_usd, fxRate, decimals, symbol, currency) ?? '—'}）`
                  : ''}
              </div>
            </div>

            <div className="luka-reserve-tile is-usdt">
              <div className="luka-kpi-label">
                全平台 USDT 轨道储备（CRYPTO_USDT）
                <HelpTip text="支持 USDT TRC20/BEP20 链上同轨出金的未质押稳定币储备总和。" />
              </div>
              <div className="luka-reserve-amount" style={{ color: '#1D4ED8' }}>
                {formatMicroUSD(summary.platform_totals.crypto_usdt_reserve_micro_usd, '')} USDT
              </div>
              <div className="luka-field-hint">
                当前 {activeSite} 站 USDT 轨：<strong>{formatMicroUSD(usdtRail?.unencumbered_reserve_micro_usd ?? 0, '')} USDT</strong>
              </div>
            </div>
          </div>

          <div className="luka-readonly-grid">
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                {activeSite} 站总未质押储备
                <HelpTip text="当前站点可供兑付使用的未质押资金准备金总额（按美元等值核算）。" />
              </div>
              <div className="luka-readonly-cell-val">
                {formatMicroUSD(summary.unencumbered_reserve_micro_usd)}
              </div>
              {fxRate > 0 && (
                <div className="luka-field-hint">
                  按现行卖出率 ({formatMicroRateInput(fxRate)}) 约合{' '}
                  {estimateLocalFromMicroUSD(summary.unencumbered_reserve_micro_usd, fxRate, decimals, symbol, currency)}
                </div>
              )}
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                {activeSite} 站总现金负债分母
                <HelpTip text="包含：已解锁可折现藏品上限 + 锁定赠金上限 + 开包预占 + 在途打款 + 挂起应付 + 未采购期货敞口。" />
              </div>
              <div className="luka-readonly-cell-val">
                {formatMicroUSD(summary.total_cash_liability_micro_usd)}
              </div>
              <div className="luka-field-hint">
                藏品 {formatMicroUSD(summary.eligible_kept_ceiling_micro_usd)} · 在途{' '}
                {formatMicroUSD(summary.inflight_payouts_micro_usd)} · 挂起 {formatMicroUSD(summary.hold_payables_micro_usd)}
              </div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">FIAT 轨 Cover 水位</div>
              <div className="luka-readonly-cell-val">
                <span className={`l-badge ${fiatRail?.healthy !== false ? 'green' : 'red'}`}>
                  {formatCoverLabel(fiatRail?.cover_bps ?? -1, fiatRail?.infinite ?? true)}
                </span>
              </div>
              <div className="luka-field-hint">
                储 {formatMicroUSD(fiatRail?.unencumbered_reserve_micro_usd ?? 0)} / 债{' '}
                {formatMicroUSD(fiatRail?.committed_liability_micro_usd ?? 0)}
              </div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">CRYPTO_USDT 轨 Cover 水位</div>
              <div className="luka-readonly-cell-val">
                <span className={`l-badge ${usdtRail?.healthy !== false ? 'green' : 'red'}`}>
                  {formatCoverLabel(usdtRail?.cover_bps ?? -1, usdtRail?.infinite ?? true)}
                </span>
              </div>
              <div className="luka-field-hint">
                储 {formatMicroUSD(usdtRail?.unencumbered_reserve_micro_usd ?? 0, '')} USDT / 债{' '}
                {formatMicroUSD(usdtRail?.committed_liability_micro_usd ?? 0, '')} USDT
              </div>
            </div>
          </div>

          {summary.platform_totals.by_site.length > 0 && (
            <div className="luka-table-wrap" style={{ marginTop: 14 }}>
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>站点</th>
                    <th>站点总储备 (USD)</th>
                    <th>法币轨储备 (FIAT)</th>
                    <th>USDT 轨储备 (CRYPTO_USDT)</th>
                    <th>现金负债分母</th>
                    <th>Cover 水位</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.platform_totals.by_site.map((row) => (
                    <tr key={row.site_code} className={row.site_code === activeSite ? 'is-selected' : ''}>
                      <td>
                        <strong>{row.site_code}</strong>
                        {row.reconcile_only && (
                          <span className="l-badge red" style={{ marginLeft: 6 }}>
                            冻结
                          </span>
                        )}
                      </td>
                      <td className="luka-num-nowrap luka-mono">
                        <strong>{formatMicroUSD(row.total_reserve_micro_usd)}</strong>
                      </td>
                      <td className="luka-num-nowrap luka-mono">{formatMicroUSD(row.fiat_reserve_micro_usd)}</td>
                      <td className="luka-num-nowrap luka-mono">
                        {formatMicroUSD(row.crypto_usdt_reserve_micro_usd, '')} USDT
                      </td>
                      <td className="luka-num-nowrap luka-mono">{formatMicroUSD(row.total_cash_liability_micro_usd)}</td>
                      <td>
                        <span className={`l-badge ${row.healthy ? 'green' : 'red'}`}>
                          {formatCoverLabel(row.cover_bps, row.infinite)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <div className="luka-split-2">
        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">向 {activeSite} 站点金库注资</h2>
            <div className="luka-actions-row">
              {!canSeed ? (
                <span className="l-badge amber">无注资权限</span>
              ) : !isEditing ? (
                <>
                  <span className="l-badge gray">只读保护态</span>
                  <button
                    type="button"
                    className="luka-btn primary sm"
                    onClick={() => {
                      setIsEditing(true);
                      setToast(null);
                    }}
                  >
                    发起储备注资
                  </button>
                </>
              ) : (
                <span className="l-badge amber">填写注资中（提交前二次确认）</span>
              )}
            </div>
          </div>

          {!isEditing ? (
            <div className="luka-empty">
              为防止误操作，注资表单默认锁定为只读保护态。需要向 <strong>{activeSite}</strong> 站补充法币或 USDT 储备时，请点击右上角「发起储备注资」。
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="luka-form-grid">
              <label>
                <span className="luka-label-row">
                  资金轨道（Rail）
                  <HelpTip text="选择本次注资进入本地法币储备桶（FIAT）还是 USDT 链上储备桶（CRYPTO_USDT），两轨独立核验 ≥ 110% Cover。" />
                </span>
                <select
                  className="luka-select"
                  value={rail}
                  onChange={(e) => setRail(e.target.value as 'FIAT' | 'CRYPTO_USDT')}
                  disabled={!canSeed || submitting}
                >
                  <option value="FIAT">FIAT（本地法币通道储备桶）</option>
                  <option value="CRYPTO_USDT">CRYPTO_USDT（USDT 链上储备桶）</option>
                </select>
              </label>

              <label>
                <span className="luka-label-row">
                  注资金额（正常美元 USD，支持最多 6 位小数）
                  <HelpTip text="直接填正常美元/USDT 金额（例如 10000 或 10000.50），提交时系统自动精确换算为 micro_usd（× 1,000,000）。" />
                </span>
                <input
                  className="luka-input luka-mono"
                  value={addUsdInput}
                  onChange={(e) => setAddUsdInput(e.target.value)}
                  disabled={!canSeed || submitting}
                  placeholder="例如 10000.00"
                  required
                />
                <span className="luka-field-hint">
                  {parsedDraft.ok ? (
                    <>
                      底层换算：<code>{parsedDraft.value.toLocaleString()} micro_usd</code>
                      {draftLocalApprox ? (
                        <>
                          {' '}
                          · 按现行汇率约合 <strong>{draftLocalApprox}</strong>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <span style={{ color: '#B91C1C' }}>{parsedDraft.error}</span>
                  )}
                </span>
              </label>

              <div className="luka-actions-row">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.usd}
                    type="button"
                    className="luka-btn sm"
                    disabled={!canSeed || submitting}
                    onClick={() => setAddUsdInput(preset.usd)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {canSeed && (
                <div className="luka-actions-row">
                  <button type="submit" className="luka-btn primary" disabled={submitting || !parsedDraft.ok}>
                    {submitting ? '提交注资中（已防重）...' : `确认向 ${activeSite} · ${rail} 注入 $${addUsdInput.trim()}`}
                  </button>
                  <button
                    type="button"
                    className="luka-btn"
                    disabled={submitting}
                    onClick={() => setIsEditing(false)}
                  >
                    取消
                  </button>
                </div>
              )}
            </form>
          )}
        </section>

        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">最近一次注资回执</h2>
          </div>

          {receipt ? (
            <>
              <div className="luka-kpi-3" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                <div>
                  <div className="luka-kpi-label">全站未质押总储备（{receipt.site_code}）</div>
                  <div className="luka-kpi-val">{formatMicroUSD(receipt.site_reserve_micro_usd)}</div>
                  <div className="luka-field-hint luka-mono">{receipt.site_reserve_micro_usd.toLocaleString()} micro_usd</div>
                </div>
                <div>
                  <div className="luka-kpi-label">{receipt.rail} 单轨储备桶</div>
                  <div className="luka-kpi-val">{formatMicroUSD(receipt.rail_reserve_micro_usd)}</div>
                  <div className="luka-field-hint luka-mono">{receipt.rail_reserve_micro_usd.toLocaleString()} micro_usd</div>
                </div>
              </div>
              <p className="luka-field-hint">
                注：当站点处于对账只读冻结模式时，系统会拦截注资操作以防账目漂移；每次成功注资都会在操作审计日志中记录注资前后的全站与单轨储备快照。
              </p>
            </>
          ) : (
            <div className="luka-empty">
              上方看板已实时加载全平台与当前站点储备；提交新注资后，此处将展示当次注资回执快照。
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

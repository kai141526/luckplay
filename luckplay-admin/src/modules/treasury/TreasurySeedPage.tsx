import { useEffect, useState, type FormEvent } from 'react';
import { adminFetch, hasPerm, type Operator, type TreasurySeedResponse } from '../../app/api';

const PRESETS = [
  { label: '+$1,000', micro: '1000000000' },
  { label: '+$10,000', micro: '10000000000' },
  { label: '+$50,000', micro: '50000000000' },
  { label: '+$100,000', micro: '100000000000' },
] as const;

interface TreasurySeedPageProps {
  operator: Operator;
  perms: string[];
  activeSite: string;
}

export function TreasurySeedPage({ operator, perms, activeSite }: TreasurySeedPageProps) {
  const canSeed = hasPerm(operator, perms, 'treasury:reserve:write');

  const [rail, setRail] = useState<'FIAT' | 'CRYPTO_USDT'>('FIAT');
  const [addMicro, setAddMicro] = useState('10000000000');
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<TreasurySeedResponse | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setReceipt(null);
    setToast(null);
  }, [activeSite]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSeed || !activeSite) return;
    setToast(null);

    const trimmed = addMicro.trim();
    if (!/^\d+$/.test(trimmed)) {
      setToast({ kind: 'err', text: '注资金额必须是正整数（micro_usd，1 USD = 1,000,000）' });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setToast({ kind: 'err', text: '注资金额必须大于 0 且在安全整数范围内' });
      return;
    }

    setSubmitting(true);
    try {
      const data = await adminFetch<TreasurySeedResponse>(`/api/v1/admin/sites/${activeSite}/treasury/seed`, {
        method: 'POST',
        body: JSON.stringify({
          rail,
          add_reserve_micro_usd: parsed,
        }),
      });
      setReceipt(data);
      setToast({
        kind: 'ok',
        text: `站点 ${data.site_code} (${data.rail}) 储备注资成功，已同步写入 sys_audit_logs（TREASURY_RESERVE_SEED）`,
      });
    } catch (err) {
      setToast({ kind: 'err', text: `注资失败：${err instanceof Error ? err.message : String(err)}` });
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

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>资金储备注资（{activeSite}）</h1>
          <p>
            对接 S1.3 <code>:9443 POST /api/v1/admin/sites/{'{site}'}/treasury/seed</code>，按 <code>FIAT</code> / <code>CRYPTO_USDT</code> 双轨注入未质押储备，支撑全站偿付水位与同轨出金桶。
          </p>
        </div>
        <span className="l-badge blue">权限码：treasury:reserve:write</span>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <div className="luka-split-2">
        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">向站点偿付金库注资</h2>
            {!canSeed && <span className="l-badge amber">无注资权限</span>}
          </div>

          <form onSubmit={handleSubmit} className="luka-form-grid">
            <label>
              <span>资金轨道（Rail）</span>
              <select
                className="luka-select"
                value={rail}
                onChange={(e) => setRail(e.target.value as 'FIAT' | 'CRYPTO_USDT')}
                disabled={!canSeed}
              >
                <option value="FIAT">FIAT（本地法币通道储备桶）</option>
                <option value="CRYPTO_USDT">CRYPTO_USDT（USDT 链上储备桶）</option>
              </select>
            </label>

            <label>
              <span>增加储备金额（整数 micro_usd，1 USD = 1,000,000）</span>
              <input
                className="luka-input luka-mono"
                value={addMicro}
                onChange={(e) => setAddMicro(e.target.value)}
                disabled={!canSeed}
                placeholder="例如 10000000000 (= $10,000.00)"
                required
              />
              <span className="luka-field-hint">
                折合展示（纯整数拆分，无浮点运算）：<strong>{formatMicroUsdString(addMicro)}</strong>
              </span>
            </label>

            <div className="luka-actions-row">
              {PRESETS.map((preset) => (
                <button
                  key={preset.micro}
                  type="button"
                  className="luka-btn sm"
                  disabled={!canSeed}
                  onClick={() => setAddMicro(preset.micro)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {canSeed && (
              <div>
                <button type="submit" className="luka-btn primary" disabled={submitting}>
                  {submitting ? '提交注资中...' : `确认向 ${activeSite} · ${rail} 注入储备`}
                </button>
              </div>
            )}
          </form>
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
                  <div className="luka-kpi-val">{formatMicroUsdString(String(receipt.site_reserve_micro_usd))}</div>
                  <div className="luka-field-hint luka-mono">{receipt.site_reserve_micro_usd} micro_usd</div>
                </div>
                <div>
                  <div className="luka-kpi-label">{receipt.rail} 单轨储备桶</div>
                  <div className="luka-kpi-val">{formatMicroUsdString(String(receipt.rail_reserve_micro_usd))}</div>
                  <div className="luka-field-hint luka-mono">{receipt.rail_reserve_micro_usd} micro_usd</div>
                </div>
              </div>
              <p className="luka-field-hint">
                注：当站点处于 <code>RECONCILE_ONLY</code> 核对冻结模式时，后端将返回 <code>409 RECONCILE_ONLY</code> 阻止注资；每次成功注资都会在 <code>sys_audit_logs</code> 记录注资前后的全站与单轨储备快照。
              </p>
            </>
          ) : (
            <div className="luka-empty">
              提交注资后，此处将实时展示 <code>br_treasury_solvency</code> 全站未质押储备与 <code>br_rail_cover_buckets</code> 单轨最新余额。
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function formatMicroUsdString(raw: string): string {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return '无效整数';
  const padded = s.padStart(7, '0');
  const intPart = padded.slice(0, -6).replace(/^0+(?=\d)/, '') || '0';
  const fracPart = padded.slice(-6).replace(/0+$/, '');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${groupedInt}.${(fracPart || '00').padEnd(2, '0')}`;
}

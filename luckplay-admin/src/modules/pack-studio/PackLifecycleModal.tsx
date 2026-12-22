import { useState, type FormEvent } from 'react';
import { adminFetch, type Site } from '../../app/api';
import { formatMinor, type PackRecord, type PoolVersion, type UnpublishMode } from './types';

interface PackUnpublishModalProps {
  open: boolean;
  pack: PackRecord | null;
  onClose: () => void;
  onDone: (updated: PackRecord) => void;
}

export function PackUnpublishModal({ open, pack, onClose, onDone }: PackUnpublishModalProps) {
  const [mode, setMode] = useState<UnpublishMode>('GRACEFUL_OFFLINE');
  const [reason, setReason] = useState('');
  const [selectedSites, setSelectedSites] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open || !pack) return null;

  const publishedSites = (pack.listings ?? []).filter((l) => l.is_published);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pack) return;
    if (!reason.trim()) {
      setError('请填写下架/停售原因（写入审计日志与历史池快照）');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const updated = await adminFetch<PackRecord>(`/api/v1/admin/packs/${pack.id}/unpublish`, {
        method: 'POST',
        body: JSON.stringify({
          expected_revision: pack.revision,
          mode,
          reason: reason.trim(),
          site_codes: mode === 'EMERGENCY_HALT' ? [] : selectedSites,
        }),
      });
      setReason('');
      setSelectedSites([]);
      onDone(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="luka-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="luka-dialog" style={{ maxWidth: 560 }}>
        <div className="luka-sku-picker-head">
          <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
            下架 / 紧急停售卡包：{pack.pack_code}
          </h2>
          <button type="button" className="luka-btn sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={submit} style={{ padding: 16, display: 'grid', gap: 12 }}>
          {error && <div className="luka-toast is-err">{error}</div>}

          <label>
            <span>停售模式</span>
            <select
              className="luka-select"
              value={mode}
              onChange={(e) => setMode(e.target.value as UnpublishMode)}
            >
              <option value="GRACEFUL_OFFLINE">GRACEFUL_OFFLINE · 普通下架（可分站下架，保留历史快照）</option>
              <option value="EMERGENCY_HALT">EMERGENCY_HALT · 紧急风险硬停（全站停售 + 立即废止 30s 宽限窗）</option>
            </select>
          </label>

          {mode === 'EMERGENCY_HALT' ? (
            <div className="luka-toast is-err" style={{ margin: 0 }}>
              <strong>T0-5 红线提示：</strong>紧急硬停将立即把当前概率池置为 <code>DISABLED_RISK</code>、清空全部 <code>superseded_grace_until</code>（30 秒切版宽限窗立刻失效），并下架全部站点；修订后必须走「重新上架」完整重验毛利并生成新版本号。
            </div>
          ) : (
            publishedSites.length > 0 && (
              <div>
                <div style={{ fontSize: '0.8rem', fontWeight: 600, marginBottom: 6 }}>
                  选择要下架的站点（不勾选表示下架全部已上架站点）
                </div>
                <div className="luka-actions-row">
                  {publishedSites.map((l) => {
                    const checked = selectedSites.includes(l.site_code);
                    return (
                      <label key={l.site_code} className="luka-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedSites((prev) =>
                              checked ? prev.filter((x) => x !== l.site_code) : [...prev, l.site_code],
                            )
                          }
                        />
                        <span>{l.site_code}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )
          )}

          <label>
            <span>下架 / 停售原因（必填，写入审计与池快照）</span>
            <textarea
              className="luka-textarea"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：发现某高价值 SKU 市价暴跌，紧急停售修订奖池"
              required
            />
          </label>

          <div className="luka-actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="luka-btn" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className={`luka-btn ${mode === 'EMERGENCY_HALT' ? 'danger-ghost' : 'primary'}`}
              disabled={submitting}
            >
              {submitting
                ? '提交中...'
                : mode === 'EMERGENCY_HALT'
                  ? '确认紧急硬停'
                  : '确认下架停售'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface PackVersionsModalProps {
  open: boolean;
  pack: PackRecord | null;
  sites: Site[];
  versions: PoolVersion[];
  onClose: () => void;
}

export function PackVersionsModal({ open, pack, sites, versions, onClose }: PackVersionsModalProps) {
  if (!open || !pack) return null;

  function siteDecimals(siteCode: string): number {
    return sites.find((s) => s.site_code === siteCode)?.display_decimals ?? 2;
  }

  return (
    <div
      className="luka-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="luka-dialog" style={{ maxWidth: 880 }}>
        <div className="luka-sku-picker-head">
          <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
            不可变概率池历史版本：{pack.pack_code}（只增不删 · 供 Provably Fair 离线验真）
          </h2>
          <button type="button" className="luka-btn sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={{ padding: 16, maxHeight: '72vh', overflowY: 'auto' }}>
          {versions.length === 0 ? (
            <div className="luka-empty">该卡包尚未发布过任何概率池版本。</div>
          ) : (
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>版本</th>
                    <th>状态</th>
                    <th>Pool Hash (SHA-256)</th>
                    <th>毛利证明</th>
                    <th>停售/宽限信息</th>
                    <th>发布时间 (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map((v) => (
                    <tr key={v.id}>
                      <td className="luka-num-nowrap" style={{ fontWeight: 700 }}>
                        v{v.version_no}
                      </td>
                      <td>
                        <span
                          className={`l-badge ${
                            v.status === 'ACTIVE'
                              ? 'green'
                              : v.status === 'DISABLED_RISK'
                                ? 'red'
                                : 'gray'
                          }`}
                        >
                          {v.status}
                        </span>
                      </td>
                      <td className="luka-mono" style={{ fontSize: 11, maxWidth: 220, wordBreak: 'break-all' }}>
                        {v.pool_hash}
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {(v.margin_proof_json ?? []).map((p) => (
                          <div key={p.site_code} className="luka-num-nowrap">
                            <strong>{p.site_code}</strong>: {p.currency} {formatMinor(p.pack_price_minor, siteDecimals(p.site_code))} · 净毛利{' '}
                            <strong>{(p.actual_net_margin_permille / 10).toFixed(1)}%</strong> (要求{' '}
                            {(p.required_margin_permille / 10).toFixed(1)}%)
                          </div>
                        ))}
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {v.halt_reason && <div style={{ color: '#B91C1C' }}>{v.halt_reason}</div>}
                        {v.superseded_grace_until && (
                          <div className="luka-mono">宽限至: {v.superseded_grace_until}</div>
                        )}
                        {!v.halt_reason && !v.superseded_grace_until && '—'}
                      </td>
                      <td className="luka-mono" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                        {v.created_at}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { ConfirmActionModal, type PendingConfirmAction } from '../marketing/MarketingModals';
import {
  CUTOVER_MODE_META,
  DEADBAND_PRESETS,
  formatDeltaBps,
  jobOpsApi,
  type CutoverMode,
  type CutoverPolicyDTO,
} from './jobOpsApi';

interface Props {
  policy: CutoverPolicyDTO | null;
  canEdit: boolean;
  onUpdated: (next: CutoverPolicyDTO) => void;
  onError?: (msg: string) => void;
}

const ALL_MODES: CutoverMode[] = ['ALERT_ONLY', 'GUARD_HALT_ONLY', 'FULL_AUTO'];

export function CutoverModeBanner({ policy, canEdit, onUpdated, onError }: Props) {
  const mode: CutoverMode = policy?.mode ?? 'ALERT_ONLY';
  const deadbandBps = policy?.deadband_bps ?? 300;
  const meta = CUTOVER_MODE_META[mode];

  const [showCompare, setShowCompare] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [draftMode, setDraftMode] = useState<CutoverMode>(mode);
  const [draftDeadband, setDraftDeadband] = useState<number>(deadbandBps);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  function openEditModal() {
    setDraftMode(mode);
    setDraftDeadband(deadbandBps);
    setModalOpen(true);
  }

  function requestSavePolicy() {
    const targetMeta = CUTOVER_MODE_META[draftMode];
    setPendingConfirm({
      title: '二次确认：切换夜间策略 A 自动化安全档位',
      description: '变更会立即生效于下一次定时或手动触发的夜间自动调价任务，并完整写入系统审计日志。',
      warning:
        draftMode === 'FULL_AUTO'
          ? '高风险提示：开启「全自动调价与策略 A 重平衡」后，当外部行情涨跌超过免抖阈值，系统将在夜间自动更新自动同步 SKU 的在售 FMV 并重发新版本概率池（已停售卡包不会自动恢复）。请确认各外部行情源报价已稳定！'
          : undefined,
      summary: [
        { label: '当前档位', value: meta.title },
        { label: '目标档位', value: targetMeta.title },
        { label: '常规涨跌免抖阈值', value: formatDeltaBps(draftDeadband).replace(/^\+/, '') },
      ],
      confirmLabel: '确认切换档位',
      danger: draftMode === 'FULL_AUTO',
      onConfirm: async () => {
        try {
          const updated = await jobOpsApi.updateCutoverPolicy({
            mode: draftMode,
            deadband_bps: draftDeadband,
          });
          setModalOpen(false);
          onUpdated(updated);
        } catch (e) {
          onError?.(e instanceof Error ? e.message : String(e));
          throw e;
        }
      },
    });
  }

  return (
    <div
      className="luka-card"
      style={{
        marginBottom: 16,
        padding: '16px 20px',
        borderLeft: `4px solid ${meta.borderHex}`,
        background: meta.bgHex,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
            <span className={`l-badge ${meta.tone === 'red' ? 'red' : meta.tone === 'amber' ? 'amber' : 'blue'}`}>
              {meta.shortBadge}
            </span>
            <strong style={{ fontSize: 15 }}>夜间策略 A 自动化档位：{meta.title}</strong>
            <span className="l-badge gray">
              免抖阈值 ±{formatDeltaBps(deadbandBps).replace(/^\+/, '')}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: '#334155', lineHeight: 1.55 }}>{meta.summary}</p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
          <button
            type="button"
            className="l-btn"
            onClick={() => setShowCompare((v) => !v)}
          >
            {showCompare ? '收起三档说明' : '查看三档区别说明'}
          </button>
          {canEdit && (
            <button type="button" className="l-btn primary" onClick={openEditModal}>
              切换执行档位
            </button>
          )}
        </div>
      </div>

      {showCompare && (
        <div style={{ marginTop: 14, background: '#ffffff', borderRadius: 8, border: '1px solid #e2e8f0', overflowX: 'auto' }}>
          <table className="luka-table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th style={{ width: 170 }}>安全档位</th>
                <th>暴跌 / 期货暴涨处理</th>
                <th>常规涨跌处理</th>
                <th style={{ width: 190 }}>适用阶段</th>
              </tr>
            </thead>
            <tbody>
              {ALL_MODES.map((m) => {
                const info = CUTOVER_MODE_META[m];
                const isCurrent = m === mode;
                return (
                  <tr key={m} style={isCurrent ? { background: '#f8fafc', fontWeight: 500 } : undefined}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={`l-badge ${info.tone === 'red' ? 'red' : info.tone === 'amber' ? 'amber' : 'blue'}`}>
                          {info.title}
                        </span>
                        {isCurrent && <span className="l-badge green">当前</span>}
                      </div>
                    </td>
                    <td style={{ fontSize: 12 }}>{info.crashAction}</td>
                    <td style={{ fontSize: 12 }}>{info.normalAction}</td>
                    <td style={{ fontSize: 12, color: '#475569' }}>{info.recommendedFor}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div className="luka-modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="luka-modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>切换夜间策略 A 自动化安全档位</h3>
              <button type="button" className="l-btn" onClick={() => setModalOpen(false)}>
                关闭
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <p className="luka-field-hint" style={{ margin: 0 }}>
                请仔细核对三档策略的自动化边界，避免夜间误触发大面积卡包重发或意外停售。修改后需经过二次确认方可生效。
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {ALL_MODES.map((m) => {
                  const info = CUTOVER_MODE_META[m];
                  const selected = draftMode === m;
                  return (
                    <label
                      key={m}
                      style={{
                        display: 'block',
                        padding: '12px 14px',
                        borderRadius: 8,
                        border: selected ? `2px solid ${info.borderHex}` : '1px solid #e2e8f0',
                        background: selected ? info.bgHex : '#ffffff',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <input
                          type="radio"
                          name="cutover_mode"
                          checked={selected}
                          onChange={() => setDraftMode(m)}
                        />
                        <strong>{info.title}</strong>
                        <span className={`l-badge ${info.tone === 'red' ? 'red' : info.tone === 'amber' ? 'amber' : 'blue'}`}>
                          {info.shortBadge}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: '#475569', paddingLeft: 22, lineHeight: 1.5 }}>
                        {info.summary}
                      </div>
                    </label>
                  );
                })}
              </div>

              <div>
                <label className="luka-field-label">常规涨跌免抖阈值（仅档位三触发调价时生效）</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                  {DEADBAND_PRESETS.map((p) => (
                    <button
                      key={p.bps}
                      type="button"
                      className={`l-btn ${draftDeadband === p.bps ? 'primary' : ''}`}
                      onClick={() => setDraftDeadband(p.bps)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <p className="luka-field-hint" style={{ marginTop: 6 }}>
                  外部参考价与当前在售 FMV 偏差小于该阈值时，跳过调价与概率池重发，避免微小报价波动引发频繁换池。
                </p>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="l-btn" onClick={() => setModalOpen(false)}>
                取消
              </button>
              <button type="button" className="l-btn primary" onClick={requestSavePolicy}>
                下一步：二次确认
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingConfirm && (
        <ConfirmActionModal action={pendingConfirm} onClose={() => setPendingConfirm(null)} />
      )}
    </div>
  );
}

import { serverNowMs } from '../../app/serverClock';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, adminFetch, hasPerm, type ApprovalRecord, type Operator, type Site } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { unpublishErrorMessage, approvalStatusAt, matchesUnpublishApproval, buildUnpublishCanonical, normalizeApprovalId } from './helpers';
import { formatMinor, type PackRecord, type PoolVersion, type UnpublishMode } from './types';

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface PackUnpublishModalProps {
  locale: import('../../i18n').AdminLocale;
  open: boolean;
  pack: PackRecord | null;
  operator: Operator;
  perms: string[];
  activeSite: string;
  onClose: () => void;
  onDone: (updated: PackRecord) => void;
}

export function PackUnpublishModal({
  locale,
  open,
  pack,
  operator,
  perms,
  activeSite,
  onClose,
  onDone,
}: PackUnpublishModalProps) {
  const { confirm } = useAdminFeedback();
  const canUnpublish = hasPerm(operator, perms, 'pack:studio:unpublish');
  const canCoSign = hasPerm(operator, perms, 'approval:cosign:write');
  const canReadApprovals = hasPerm(operator, perms, 'approval:cosign:read');

  const [mode, setMode] = useState<UnpublishMode>('GRACEFUL_OFFLINE');
  const [reason, setReason] = useState('');
  const [selectedSites, setSelectedSites] = useState<string[]>([]);
  const [approvalId, setApprovalId] = useState('');
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [creatingAppr, setCreatingAppr] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  // 当前表单参数对应的 dest_hash（sha256Hex 异步），用于「同参数待复核单」防重复发起
  const [currentDestHash, setCurrentDestHash] = useState('');
  // 只刷新本地视图，扫描器独立落库。
  const [, setExpiryTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setExpiryTick((x) => x + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const coSignSite =
    pack?.owner_site_code && pack.owner_site_code !== 'GLOBAL'
      ? pack.owner_site_code
      : mode !== 'EMERGENCY_HALT' && selectedSites.length === 1
        ? selectedSites[0]
        : activeSite || 'TH';

  async function refreshApprovals() {
    if (!open || !pack || !canReadApprovals) return;
    try {
      const res = await adminFetch<{ items: ApprovalRecord[] }>(
        `/api/v1/admin/sites/${encodeURIComponent(coSignSite)}/approvals`,
      );
      const matching = (res.items ?? []).filter(
        (a) => a.action_type === 'PACK_UNPUBLISH' && a.target_order_id === pack.id,
      );
      setApprovals(matching);
    } catch {
      setApprovals([]);
    }
  }

  useEffect(() => {
    if (open && pack) {
      setError('');
      setInfo('');
      setApprovals([]);
      setApprovalId('');
      void refreshApprovals();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pack?.id, coSignSite]);

  // 表单参数变化 → 重算 dest_hash，供重复 1签防呆比对（useEffect 必须位于提前 return 之前）
  useEffect(() => {
    if (!open || !pack) {
      setCurrentDestHash('');
      return;
    }
    setCurrentDestHash('');
    setApprovalId('');
    let cancelled = false;
    void sha256Hex(buildUnpublishCanonical(pack.id, mode, selectedSites)).then((h) => {
      if (!cancelled) setCurrentDestHash(h);
    });
    return () => {
      cancelled = true;
    };
  }, [open, pack?.id, pack?.latest_version_no, mode, selectedSites]);

  const nowMs = serverNowMs();
  const matching = approvals.filter((a) =>
    matchesUnpublishApproval(a, coSignSite, pack?.id ?? '', pack?.latest_version_no ?? 0, currentDestHash),
  );
  const ready = matching.find((a) => approvalStatusAt(a, nowMs) === 'APPROVED');
  const selected = approvals.find((a) => a.id === normalizeApprovalId(approvalId));
  const expiredSelection = selected && approvalStatusAt(selected, nowMs) === 'EXPIRED';
  useEffect(() => {
    if (open) setApprovalId((id) => (!id || expiredSelection ? ready?.id ?? '' : id));
  }, [open, expiredSelection, ready?.id]);

  if (!open || !pack) return null;

  const publishedSites = (pack.listings ?? []).filter((l) => l.is_published);

  const duplicatePending = matching.find((a) => approvalStatusAt(a, nowMs) === 'PENDING_CHECKER');

  async function createMakerApproval() {
    if (!pack || !canCoSign || creatingAppr) return;
    setError('');
    setInfo('');
    setCreatingAppr(true);
    try {
      const destHash = await sha256Hex(buildUnpublishCanonical(pack.id, mode, selectedSites));
      const created = await adminFetch<ApprovalRecord>('/api/v1/admin/approvals', {
        method: 'POST',
        body: JSON.stringify({
          site_code: coSignSite,
          action_type: 'PACK_UNPUBLISH',
          target_order_id: pack.id,
          amount_minor: Math.max(1, pack.latest_version_no || 1),
          currency: 'USD',
          dest_hash: destHash,
        }),
      });
      setInfo(`已发起 1签双签审批单 ${created.approval_no}（发起人：${operator.username}），请由另一名审核员完成 2签复核。`);
      await refreshApprovals();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'APPROVAL_CONFLICT') await refreshApprovals();
      setError(unpublishErrorMessage(locale, err instanceof ApiError ? err.code : 'FAILED'));
    } finally {
      setCreatingAppr(false);
    }
  }

  async function confirmCheckerApproval(id: string) {
    if (!canCoSign || confirmingId) return;
    const ok = await confirm({
      title: '确认完成 2签异员复核',
      message: `确定以 ${operator.username} 身份完成 2签异员复核（审批单 ${id}）吗？`,
      confirmText: '确认 2签复核',
    });
    if (!ok) return;
    const row = matching.find((a) => a.id === id);
    if (!row || approvalStatusAt(row, serverNowMs()) !== 'PENDING_CHECKER') {
      setError('审批单已失效，请刷新后重新发起 1签');
      return;
    }
    setError('');
    setInfo('');
    setConfirmingId(id);
    try {
      const confirmed = await adminFetch<ApprovalRecord>(`/api/v1/admin/approvals/${id}/confirm`, {
        method: 'POST',
      });
      setApprovalId(confirmed.id);
      setInfo(`2签复核通过（${confirmed.approval_no}），现可执行卡包下架。`);
      await refreshApprovals();
    } catch (err) {
      setError(unpublishErrorMessage(locale, err instanceof ApiError ? err.code : 'FAILED'));
    } finally {
      setConfirmingId(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pack || !canUnpublish) return;
    if (!reason.trim()) {
      setError('请填写下架/停售原因（写入审计日志与历史池快照）');
      return;
    }
    if (!approvalId.trim()) {
      setError('下架在售卡包必须先完成 2/2 异员双签（请先发起 1签并由另一名审批员 2签复核后选择审批 ID）');
      return;
    }
    const normalizedApprovalId = normalizeApprovalId(approvalId);
    if (!normalizedApprovalId) {
      setError('审批单 ID 格式不正确：请输入纯数字 ID，或整串审批单号（如 APR-130936073042792448）');
      return;
    }
    if (selected && (!matching.includes(selected) || approvalStatusAt(selected, serverNowMs()) !== 'APPROVED')) {
      setError('审批单未通过、已失效或参数不匹配，请重新选择');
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
          approval_id: normalizedApprovalId,
        }),
      });
      setReason('');
      setSelectedSites([]);
      setApprovalId('');
      onDone(updated);
    } catch (err) {
      setError(unpublishErrorMessage(locale, err instanceof ApiError ? err.code : 'FAILED'));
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
      <div className="luka-dialog" style={{ maxWidth: 660 }}>
        <div className="luka-sku-picker-head">
          <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
            下架 / 紧急停售卡包：{pack.pack_code}（强制 2/2 异员双签）
          </h2>
          <button type="button" className="luka-btn sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={submit} style={{ padding: 16, display: 'grid', gap: 12 }}>
          {error && <div className="luka-toast is-err">{error}</div>}
          {info && <div className="luka-toast is-ok">{info}</div>}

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

          <div
            style={{
              border: '1px solid #E5E7EB',
              borderRadius: 10,
              padding: 12,
              background: '#FAFAFA',
              display: 'grid',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: '0.85rem' }}>2/2 异员双签审核（1签发起 → 2签异员复核 → 执行下架）</strong>
              <button
                type="button"
                className="luka-btn sm"
                disabled={!canCoSign || creatingAppr || !!duplicatePending || !!ready}
                title={
                  !canCoSign
                    ? '缺少 approval:cosign:write 权限'
                    : ready ? '已有同参数审批单通过，请直接选用' : duplicatePending
                      ? `已存在同参数待复核单 ${duplicatePending.approval_no}，请直接由另一名审核员 2签`
                      : undefined
                }
                onClick={() => void createMakerApproval()}
              >
                {creatingAppr ? '提交中...' : '发起下架 1签申请'}
              </button>
            </div>
            {duplicatePending && (
              <div
                style={{
                  fontSize: 12,
                  padding: '6px 8px',
                  background: '#FFFBEB',
                  border: '1px solid #FDE68A',
                  borderRadius: 6,
                  color: '#92400E',
                }}
              >
                当前参数已有一张待复核 1签单 <strong className="luka-mono">{duplicatePending.approval_no}</strong>
                （1签人：{duplicatePending.maker_username || duplicatePending.maker_operator_id}），无需重复发起，请另一名审核员在下方列表点「2签通过」。
              </div>
            )}
            {approvals.length > 0 && (
              <div style={{ display: 'grid', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
                {approvals.map((a) => {
                  const status = approvalStatusAt(a, nowMs);
                  const expired = status === 'EXPIRED';
                  const sameTarget = matching.includes(a);
                  return (
                  <div
                    key={a.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                      padding: '6px 8px',
                      background: '#FFF',
                      border: '1px solid #E5E7EB',
                      borderRadius: 6,
                    }}
                  >
                    <div>
                      <span className="luka-mono" style={{ fontWeight: 700 }}>{a.approval_no}</span>{' '}
                      <span className={`l-badge ${status === 'APPROVED' ? 'green' : a.status === 'PENDING_CHECKER' ? (expired ? 'gray' : 'amber') : 'gray'}`}>
                        {expired ? '已过期' : status}
                      </span>
                      <div style={{ color: '#525252', marginTop: 2 }}>
                        1签：{a.maker_username || a.maker_operator_id}
                        {a.checker_operator_id ? ` ｜ 2签：${a.checker_username || a.checker_operator_id}` : status === 'PENDING_CHECKER' ? ' ｜ 待异员 2签' : ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {a.status === 'PENDING_CHECKER' && (
                        <button
                          type="button"
                          className="luka-btn sm primary"
                          disabled={!canCoSign || !sameTarget || expired || a.maker_operator_id === operator.id || confirmingId === a.id}
                          title={
                            !canCoSign
                              ? '缺少 approval:cosign:write 权限'
                              : expired
                                ? '审批单已过期（发起后 30 分钟内有效），请重新发起 1签'
                                : !sameTarget ? '审批单与当前站点、卡包版本或下架模式不匹配'
                                : a.maker_operator_id === operator.id
                                  ? '禁止同人双签，需由另一名审核员 2签'
                                  : undefined
                          }
                          onClick={() => void confirmCheckerApproval(a.id)}
                        >
                          {confirmingId === a.id ? '复核中...' : expired ? '已过期' : '2签通过'}
                        </button>
                      )}
                      {status === 'APPROVED' && sameTarget && (
                        <button
                          type="button"
                          className="luka-btn sm"
                          onClick={() => setApprovalId(a.id)}
                        >
                          {approvalId === a.id ? '已选中' : '选用此单'}
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
            <label>
              <span style={{ fontSize: 12 }}>已通过 2签的审批单 ID（必填）</span>
              <input
                className="luka-input luka-mono"
                value={approvalId}
                onChange={(e) => setApprovalId(e.target.value)}
                placeholder="支持纯数字 ID 或整串审批单号（APR-...），2签通过后自动填充"
                required
              />
            </label>
          </div>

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
              disabled={!canUnpublish || submitting || !!expiredSelection || !approvalId.trim()}
              title={!canUnpublish ? '缺少 pack:studio:unpublish 权限' : undefined}
            >
              {submitting
                ? '提交中...'
                : mode === 'EMERGENCY_HALT'
                  ? '确认紧急硬停（核销双签）'
                  : '确认下架停售（核销双签）'}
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

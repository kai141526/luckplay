import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import {
  fetchAntiAbusePolicy,
  fetchFlaggedUsers,
  fetchUserSignals,
  formatSybilRuleLabel,
  publishAntiAbusePolicy,
  submitPhoneOverride,
  submitUserReview,
  triggerSybilScan,
  validateAntiAbusePolicyForm,
  type AntiAbusePolicyConfig,
  type AntiAbusePolicyStateResponse,
  type FlaggedUserRowDTO,
  type UserSignalsDetailDTO,
} from './antiAbuseApi';

interface AntiAbusePageProps {
  operator: Operator;
  perms: string[];
  activeSite: string;
}

const FILTER_OPTIONS = [
  { id: 'FLAGGED_UNREVIEWED', label: '待复核标红' },
  { id: 'FLAGGED_ALL', label: '全部标红' },
  { id: 'RESTRICTED', label: '已限制 / 冻结' },
  { id: 'REVIEWED', label: '已白名单放行' },
  { id: 'ALL', label: '全站玩家列表' },
];

export function AntiAbusePage({ operator, perms, activeSite }: AntiAbusePageProps) {
  const { confirm, notify } = useAdminFeedback();
  const canReview = hasPerm(operator, perms, 'risk:anti_abuse:write');
  const canOverride = hasPerm(operator, perms, 'risk:phone:override');
  const canEditPolicy = hasPerm(operator, perms, 'risk:policy:write') || hasPerm(operator, perms, 'site:policy:write');

  const [tab, setTab] = useState<'queue' | 'policy'>('queue');
  const [filterMode, setFilterMode] = useState('FLAGGED_UNREVIEWED');
  const [searchUID, setSearchUID] = useState('');
  const [rows, setRows] = useState<FlaggedUserRowDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [detail, setDetail] = useState<UserSignalsDetailDTO | null>(null);
  const [reviewTarget, setReviewTarget] = useState<FlaggedUserRowDTO | null>(null);
  const [revWhitelist, setRevWhitelist] = useState(false);
  const [revPromoRest, setRevPromoRest] = useState(false);
  const [revFreeze, setRevFreeze] = useState(false);
  const [revReason, setRevReason] = useState('');

  const [overrideTarget, setOverrideTarget] = useState<FlaggedUserRowDTO | null>(null);
  const [ovExempt, setOvExempt] = useState(false);
  const [ovVerifyPhone, setOvVerifyPhone] = useState(false);
  const [ovPhoneE164, setOvPhoneE164] = useState('');
  const [ovReason, setOvReason] = useState('');

  const [polState, setPolState] = useState<AntiAbusePolicyStateResponse | null>(null);
  const [editingPolicy, setEditingPolicy] = useState(false);
  const [draftPol, setDraftPol] = useState<AntiAbusePolicyConfig | null>(null);
  const [callingCodesInput, setCallingCodesInput] = useState('+66');
  const [blockedDomainsInput, setBlockedDomainsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);

  const loadQueue = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const res = await fetchFlaggedUsers(activeSite, filterMode, searchUID);
      setRows(res.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '加载反作弊队列失败' });
    } finally {
      setLoading(false);
    }
  }, [activeSite, filterMode, searchUID]);

  const loadPolicy = useCallback(async () => {
    if (!activeSite) return;
    try {
      const res = await fetchAntiAbusePolicy(activeSite);
      setPolState(res);
      setDraftPol(res.effective);
      setCallingCodesInput((res.effective.allowed_calling_codes ?? ['+66']).join(', '));
      setBlockedDomainsInput((res.effective.blocked_email_domains ?? []).join(', '));
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '加载防羊毛策略失败' });
    }
  }, [activeSite]);

  useEffect(() => {
    void loadQueue();
    void loadPolicy();
  }, [loadQueue, loadPolicy]);

  async function handleOpenSignals(userId: string) {
    try {
      const d = await fetchUserSignals(userId);
      setDetail(d);
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '加载风控信号失败' });
    }
  }

  function openReviewModal(row: FlaggedUserRowDTO) {
    setReviewTarget(row);
    setRevWhitelist(row.sybil_reviewed);
    setRevPromoRest(row.promo_restricted);
    setRevFreeze(row.is_frozen);
    setRevReason('');
  }

  async function handleConfirmReview() {
    if (!reviewTarget || !revReason.trim()) {
      setToast({ kind: 'err', text: '请填写复核原因（写入审计日志）' });
      notify('err', '请填写复核原因');
      return;
    }
    const ok = await confirm({
      title: '确认执行反作弊复核处置',
      message: `确认对玩家 ${reviewTarget.public_uid} 执行反作弊复核处置？`,
      tone: revFreeze || revPromoRest ? 'danger' : 'primary',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await submitUserReview(reviewTarget.user_id, {
        sybil_reviewed: revWhitelist,
        promo_restricted: revPromoRest,
        clear_auto_restrict: revWhitelist ? true : undefined,
        freeze_account: revFreeze,
        reason: revReason.trim(),
      });
      setToast({ kind: 'ok', text: `已完成 ${reviewTarget.public_uid} 的风控复核并写入审计日志` });
      setReviewTarget(null);
      await loadQueue();
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '提交复核失败' });
    } finally {
      setSaving(false);
    }
  }

  function openOverrideModal(row: FlaggedUserRowDTO) {
    setOverrideTarget(row);
    setOvExempt(row.is_internal_exempt);
    setOvVerifyPhone(false);
    setOvPhoneE164('');
    setOvReason('');
  }

  async function handleConfirmOverride() {
    if (!overrideTarget || !ovReason.trim()) {
      setToast({ kind: 'err', text: '请填写人工调整原因' });
      notify('err', '请填写人工调整原因');
      return;
    }
    const ok = await confirm({
      title: '确认调整豁免 / 手机核验状态',
      message: `确认调整 ${overrideTarget.public_uid} 的内部豁免 / 手机核验状态？`,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await submitPhoneOverride(overrideTarget.user_id, {
        is_internal_exempt: ovExempt,
        mark_phone_verified: ovVerifyPhone || undefined,
        phone_e164: ovVerifyPhone && ovPhoneE164.trim() ? ovPhoneE164.trim() : undefined,
        reason: ovReason.trim(),
      });
      setToast({ kind: 'ok', text: `已更新 ${overrideTarget.public_uid} 的豁免/核验配置` });
      setOverrideTarget(null);
      await loadQueue();
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '调整失败' });
    } finally {
      setSaving(false);
    }
  }

  async function handleRunScan() {
    const ok = await confirm({
      title: '确认触发全站风险聚类扫描',
      message: '确认立即执行一轮全站女巫团伙聚类评分扫描？',
      confirmText: '立即扫描',
    });
    if (!ok) return;
    setScanning(true);
    setToast(null);
    try {
      const res = await triggerSybilScan();
      setToast({
        kind: 'ok',
        text: res.skipped_already_running
          ? '已有扫描任务正在运行，本次已跳过防重入。'
          : `扫描完成：共评估 ${res.users_scanned ?? 0} 名玩家，新标红 ${res.newly_flagged ?? 0}，新限制 ${res.restricted ?? 0}，解除 ${res.cleared ?? 0}。`,
      });
      await loadQueue();
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '手动触发扫描失败' });
    } finally {
      setScanning(false);
    }
  }

  function handleFillRecommendedTH() {
    if (!polState?.recommended_th) return;
    const rec = { ...polState.recommended_th };
    setDraftPol(rec);
    setCallingCodesInput(rec.allowed_calling_codes.join(', '));
    setBlockedDomainsInput(rec.blocked_email_domains.join(', '));
    setEditingPolicy(true);
    setToast({ kind: 'ok', text: '已载入泰国站 Luka 级推荐防羊毛配置（强验手机门禁 ON），请核对后保存发布。' });
  }

  async function handleSavePolicy() {
    if (!draftPol || !activeSite) return;
    const nextCfg: AntiAbusePolicyConfig = {
      ...draftPol,
      allowed_calling_codes: callingCodesInput
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      blocked_email_domains: blockedDomainsInput
        .split(/[,，\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    };
    const vErr = validateAntiAbusePolicyForm(nextCfg);
    if (vErr) {
      setToast({ kind: 'err', text: vErr });
      return;
    }
    const modeLabel = nextCfg.phone_verify_gate_enabled ? '开启写前强制手机验证' : '关闭手机验证门禁';
    const ok = await confirm({
      title: `确认发布 ${activeSite} 站防羊毛策略新版`,
      message: `${modeLabel}，一次性邮箱拦截=${nextCfg.block_disposable_email ? '开' : '关'}。发布后将立即生效。`,
      confirmText: '确认发布',
    });
    if (!ok) {
      return;
    }
    setSaving(true);
    try {
      await publishAntiAbusePolicy(activeSite, polState?.active_policy?.version ?? 0, nextCfg);
      setEditingPolicy(false);
      setToast({ kind: 'ok', text: `已发布 ${activeSite} 站防羊毛新版本并立即生效` });
      await loadPolicy();
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : '保存防羊毛策略失败' });
    } finally {
      setSaving(false);
    }
  }

  const eff = polState?.effective;

  return (
    <div className="luka-section">
      <div className="luka-header-row" style={{ marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>防羊毛与反作弊中心（S8.6）</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#6b7280' }}>
            对齐 Luka 级安全门禁：写前强验唯一手机、30 分钟绑卡二次验证、一次性邮箱拦截、30 分钟女巫聚类留主限小与人工白名单复核（核心库零明文 PII）。
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={`luka-btn ${tab === 'queue' ? 'primary' : ''}`}
            onClick={() => setTab('queue')}
          >
            可疑女巫审核队列
          </button>
          <button
            type="button"
            className={`luka-btn ${tab === 'policy' ? 'primary' : ''}`}
            onClick={() => setTab('policy')}
          >
            防羊毛总开关与策略
          </button>
        </div>
      </div>

      {/* Live Guard Summary Banner */}
      {eff && (
        <div
          className="luka-card"
          style={{
            padding: '12px 16px',
            marginBottom: 14,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            background: eff.phone_verify_gate_enabled ? '#ecfdf5' : '#fffbeb',
            borderColor: eff.phone_verify_gate_enabled ? '#86efac' : '#fde68a',
          }}
        >
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, alignItems: 'center' }}>
            <strong>站点 {activeSite} 实时防线：</strong>
            <span>
              手机强验门禁：
              <strong style={{ color: eff.phone_verify_gate_enabled ? '#15803d' : '#b45309' }}>
                {eff.phone_verify_gate_enabled ? '● 已开启（Luka 级强验）' : '○ 已关闭（仅开发/测试直通）'}
              </strong>
            </span>
            <span>
              一次性邮箱拦截：<strong>{eff.block_disposable_email ? '● 开启' : '○ 关闭'}</strong>
            </span>
            <span>
              拥挤设备自动留主限小：<strong>{eff.sybil_auto_restrict_enabled ? '● 开启' : '○ 仅评分不限'}</strong>
            </span>
            <span>
              通道：<strong>{eff.phone_otp_channel}</strong>（{eff.allowed_calling_codes.join('/')}）
            </span>
          </div>
          {canEditPolicy && (
            <button
              type="button"
              className="luka-btn"
              onClick={() => {
                setTab('policy');
                setEditingPolicy(true);
              }}
            >
              切换开关 / 策略
            </button>
          )}
        </div>
      )}

      {toast && (
        <div
          className="luka-card"
          style={{
            padding: '10px 14px',
            marginBottom: 12,
            borderColor: toast.kind === 'ok' ? '#86efac' : '#fca5a5',
            background: toast.kind === 'ok' ? '#f0fdf4' : '#fef2f2',
            color: toast.kind === 'ok' ? '#166534' : '#991b1b',
            fontSize: 13,
          }}
        >
          {toast.text}
        </div>
      )}

      {tab === 'queue' ? (
        <div className="luka-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {FILTER_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`luka-btn ${filterMode === f.id ? 'primary' : ''}`}
                  onClick={() => setFilterMode(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="luka-input"
                style={{ width: 180 }}
                placeholder="按玩家 UID 搜索..."
                value={searchUID}
                onChange={(e) => setSearchUID(e.target.value)}
              />
              <button type="button" className="luka-btn" onClick={() => void loadQueue()}>
                刷新
              </button>
              {canReview && (
                <button type="button" className="luka-btn primary" disabled={scanning} onClick={() => void handleRunScan()}>
                  {scanning ? '扫描中...' : '立即跑一轮女巫聚类'}
                </button>
              )}
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="luka-table">
              <thead>
                <tr>
                  <th>玩家 UID</th>
                  <th>手机核验</th>
                  <th>女巫评分</th>
                  <th>命中规则明细</th>
                  <th>设备数</th>
                  <th>风控与限制状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: '#6b7280', padding: 24 }}>
                      加载中...
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: '#6b7280', padding: 24 }}>
                      当前筛选条件下暂无玩家记录
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.user_id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 600 }}>{r.public_uid}</div>
                        <div style={{ fontSize: 11, color: '#6b7280' }}>
                          {r.account_mode} {r.is_frozen ? '· 已冻结' : ''} {r.is_internal_exempt ? '· 内部豁免' : ''}
                        </div>
                      </td>
                      <td>
                        {r.phone_verified ? (
                          <span style={{ color: '#15803d', fontSize: 12 }}>✓ {r.phone_masked || '已验'}</span>
                        ) : (
                          <span style={{ color: '#b45309', fontSize: 12 }}>未核验</span>
                        )}
                      </td>
                      <td>
                        <strong style={{ color: r.sybil_score >= (eff?.sybil_flag_threshold ?? 40) ? '#dc2626' : '#374151' }}>
                          {r.sybil_score}
                        </strong>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {r.reasons.length === 0 ? (
                            <span style={{ color: '#9ca3af', fontSize: 12 }}>无异常</span>
                          ) : (
                            r.reasons.map((rs, idx) => (
                              <span
                                key={`${rs.rule}-${idx}`}
                                style={{
                                  fontSize: 11,
                                  padding: '2px 6px',
                                  borderRadius: 6,
                                  background: '#fef2f2',
                                  color: '#991b1b',
                                  border: '1px solid #fecaca',
                                }}
                                title={rs.detail}
                              >
                                {formatSybilRuleLabel(rs.rule)}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="mono">{r.device_count}</td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, fontSize: 11 }}>
                          {r.sybil_reviewed && <span className="luka-badge ok">白名单</span>}
                          {r.flagged_sybil && !r.sybil_reviewed && <span className="luka-badge err">待审标红</span>}
                          {r.promo_restricted && <span className="luka-badge warn">禁营销/返佣</span>}
                          {r.auto_restricted && <span className="luka-badge err">自动限小</span>}
                          {r.is_frozen && <span className="luka-badge err">整号冻结</span>}
                          {!r.flagged_sybil && !r.promo_restricted && !r.is_frozen && !r.sybil_reviewed && (
                            <span style={{ color: '#6b7280' }}>正常</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button type="button" className="luka-btn" onClick={() => void handleOpenSignals(r.user_id)}>
                            关联簇
                          </button>
                          {canReview && (
                            <button type="button" className="luka-btn primary" onClick={() => openReviewModal(r)}>
                              复核
                            </button>
                          )}
                          {canOverride && (
                            <button type="button" className="luka-btn" onClick={() => openOverrideModal(r)}>
                              豁免/手机
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="luka-card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                站点 {activeSite} 防羊毛与反作弊策略（{polState?.active_policy ? `v${polState.active_policy.version}` : '尚未发布自定义版，当前走默认'}）
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: '#6b7280' }}>
                默认只读防止误操作；点击编辑后可随时开关手机强验门禁、一次性邮箱过滤与拥挤设备自动限小，保存需二次确认并实时生效。
              </p>
            </div>
            {canEditPolicy && (
              <div style={{ display: 'flex', gap: 8 }}>
                {!editingPolicy ? (
                  <>
                    <button type="button" className="luka-btn" onClick={handleFillRecommendedTH}>
                      一键载入泰国站推荐模板（Luka 级）
                    </button>
                    <button type="button" className="luka-btn primary" onClick={() => setEditingPolicy(true)}>
                      编辑防羊毛开关与阈值
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="luka-btn" onClick={handleFillRecommendedTH}>
                      填入推荐模板
                    </button>
                    <button
                      type="button"
                      className="luka-btn"
                      onClick={() => {
                        setEditingPolicy(false);
                        void loadPolicy();
                      }}
                    >
                      取消
                    </button>
                    <button type="button" className="luka-btn primary" disabled={saving} onClick={() => void handleSavePolicy()}>
                      {saving ? '发布中...' : '保存并发布新版'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {draftPol && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
              <div className="luka-card" style={{ padding: 14, background: '#f9fafb' }}>
                <h4 style={{ margin: '0 0 10px', fontSize: 14 }}>1. 手机强验门禁与二次验证</h4>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    disabled={!editingPolicy}
                    checked={draftPol.phone_verify_gate_enabled}
                    onChange={(e) => setDraftPol({ ...draftPol, phone_verify_gate_enabled: e.target.checked })}
                  />
                  <strong>开启写操作前强制唯一手机验证（Fail-Closed）</strong>
                </label>
                <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
                  <label>
                    手机 OTP 通道：
                    <select
                      className="luka-input"
                      disabled={!editingPolicy}
                      value={draftPol.phone_otp_channel}
                      onChange={(e) =>
                        setDraftPol({
                          ...draftPol,
                          phone_otp_channel: e.target.value as 'WHATSAPP_OTP' | 'PHONE_SMS_OTP',
                        })
                      }
                    >
                      <option value="WHATSAPP_OTP">WHATSAPP_OTP（推荐，Mock 阶段走模拟通道）</option>
                      <option value="PHONE_SMS_OTP">PHONE_SMS_OTP（短信 OTP，Mock 阶段走模拟通道）</option>
                    </select>
                  </label>
                  <label>
                    允许国家区号（逗号分隔，如 +66）：
                    <input
                      className="luka-input mono"
                      disabled={!editingPolicy}
                      value={callingCodesInput}
                      onChange={(e) => setCallingCodesInput(e.target.value)}
                    />
                  </label>
                  <label>
                    绑/改收款账户手机二次验证窗口（分钟，0 关闭）：
                    <input
                      type="number"
                      className="luka-input mono"
                      disabled={!editingPolicy}
                      value={draftPol.phone_reauth_payout_minutes}
                      onChange={(e) => setDraftPol({ ...draftPol, phone_reauth_payout_minutes: Number(e.target.value) })}
                    />
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                    <label>
                      冷却(秒)
                      <input
                        type="number"
                        className="luka-input mono"
                        disabled={!editingPolicy}
                        value={draftPol.phone_cooldown_sec}
                        onChange={(e) => setDraftPol({ ...draftPol, phone_cooldown_sec: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      单人日上限
                      <input
                        type="number"
                        className="luka-input mono"
                        disabled={!editingPolicy}
                        value={draftPol.phone_daily_user_cap}
                        onChange={(e) => setDraftPol({ ...draftPol, phone_daily_user_cap: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      单号日上限
                      <input
                        type="number"
                        className="luka-input mono"
                        disabled={!editingPolicy}
                        value={draftPol.phone_daily_target_cap}
                        onChange={(e) => setDraftPol({ ...draftPol, phone_daily_target_cap: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="luka-card" style={{ padding: 14, background: '#f9fafb' }}>
                <h4 style={{ margin: '0 0 10px', fontSize: 14 }}>2. 一次性临时邮箱拦截</h4>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    disabled={!editingPolicy}
                    checked={draftPol.block_disposable_email}
                    onChange={(e) => setDraftPol({ ...draftPol, block_disposable_email: e.target.checked })}
                  />
                  <strong>登录发码前硬拦截内置 100+ 一次性临时邮箱域名</strong>
                </label>
                <label style={{ display: 'block', fontSize: 13 }}>
                  站点追加自定义黑名单域名（逗号分隔）：
                  <textarea
                    className="luka-input mono"
                    rows={4}
                    disabled={!editingPolicy}
                    placeholder="example-temp.com, burner.xyz"
                    value={blockedDomainsInput}
                    onChange={(e) => setBlockedDomainsInput(e.target.value)}
                  />
                </label>
              </div>

              <div className="luka-card" style={{ padding: 14, background: '#f9fafb' }}>
                <h4 style={{ margin: '0 0 10px', fontSize: 14 }}>3. 女巫团伙评分与留主限小</h4>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    disabled={!editingPolicy}
                    checked={draftPol.sybil_auto_restrict_enabled}
                    onChange={(e) => setDraftPol({ ...draftPol, sybil_auto_restrict_enabled: e.target.checked })}
                  />
                  <strong>拥挤设备自动保留最高实充主号、限制其余小号营销与秒付</strong>
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 13 }}>
                  <label>
                    标红分数阈值
                    <input
                      type="number"
                      className="luka-input mono"
                      disabled={!editingPolicy}
                      value={draftPol.sybil_flag_threshold}
                      onChange={(e) => setDraftPol({ ...draftPol, sybil_flag_threshold: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    拥挤设备账号数
                    <input
                      type="number"
                      className="luka-input mono"
                      disabled={!editingPolicy}
                      value={draftPol.sybil_device_crowd_limit}
                      onChange={(e) => setDraftPol({ ...draftPol, sybil_device_crowd_limit: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    同设备拉新账号数
                    <input
                      type="number"
                      className="luka-input mono"
                      disabled={!editingPolicy}
                      value={draftPol.sybil_device_referral_limit}
                      onChange={(e) => setDraftPol({ ...draftPol, sybil_device_referral_limit: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    单号 30 天多设备数
                    <input
                      type="number"
                      className="luka-input mono"
                      disabled={!editingPolicy}
                      value={draftPol.sybil_many_devices_limit}
                      onChange={(e) => setDraftPol({ ...draftPol, sybil_many_devices_limit: Number(e.target.value) })}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Detail & Shared Device Cluster Modal */}
      {detail && (
        <div className="luka-dialog-backdrop" onClick={() => setDetail(null)}>
          <div className="luka-dialog" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>玩家风控信号与共享设备簇 · {detail.profile.public_uid}</h3>
            <p style={{ fontSize: 13, color: '#6b7280' }}>
              总分 <strong>{detail.profile.sybil_score}</strong> · 手机 {detail.profile.phone_masked || '未验证'} ·
              说明：{detail.profile.restriction_reason || '无'}
            </p>
            <h4 style={{ fontSize: 13, marginBottom: 6 }}>同设备关联玩家（{detail.shared_device_peers.length}）</h4>
            {detail.shared_device_peers.length === 0 ? (
              <p style={{ fontSize: 12, color: '#6b7280' }}>暂无共享设备关联账号。</p>
            ) : (
              <table className="luka-table" style={{ marginBottom: 12 }}>
                <thead>
                  <tr>
                    <th>关联 UID</th>
                    <th>设备指纹前 12 位</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.shared_device_peers.map((p) => (
                    <tr key={`${p.user_id}-${p.device_hash_hint}`}>
                      <td className="mono">{p.public_uid}</td>
                      <td className="mono">{p.device_hash_hint}</td>
                      <td style={{ fontSize: 12 }}>
                        {p.is_frozen ? '已冻结' : p.sybil_reviewed ? '已白名单' : p.flagged_sybil ? '已标红' : '正常'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <h4 style={{ fontSize: 13, marginBottom: 6 }}>最近碰撞与拦截信号（{detail.signals.length}）</h4>
            {detail.signals.length === 0 ? (
              <p style={{ fontSize: 12, color: '#6b7280' }}>暂无实时碰撞信号。</p>
            ) : (
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>信号类型</th>
                    <th>关联 UID</th>
                    <th>指纹摘要</th>
                    <th>时间(UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.signals.map((ev) => (
                    <tr key={ev.id}>
                      <td>{formatSybilRuleLabel(ev.signal_type)}</td>
                      <td className="mono">{ev.peer_public_uid || '-'}</td>
                      <td className="mono">{ev.fingerprint_hint}</td>
                      <td className="mono" style={{ fontSize: 11 }}>{ev.created_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div style={{ marginTop: 14, textAlign: 'right' }}>
              <button type="button" className="luka-btn primary" onClick={() => setDetail(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review Modal */}
      {reviewTarget && (
        <div className="luka-dialog-backdrop" onClick={() => setReviewTarget(null)}>
          <div className="luka-dialog" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>反作弊复核处置 · {reviewTarget.public_uid}</h3>
            <div style={{ display: 'grid', gap: 10, fontSize: 13 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={revWhitelist} onChange={(e) => setRevWhitelist(e.target.checked)} />
                <span>加入人工白名单（解除标红/自动限制，后续扫描不再复发）</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={revPromoRest} onChange={(e) => setRevPromoRest(e.target.checked)} />
                <span>限制营销福利与邀请返佣（禁止兑码/周签/拉新返佣）</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={revFreeze} onChange={(e) => setRevFreeze(e.target.checked)} />
                <span style={{ color: '#dc2626' }}>冻结整个账号并立即吊销全端会话</span>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <span className="luka-label-row">
                  <span>审计原因</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className="luka-input"
                  value={revReason}
                  onChange={(e) => setRevReason(e.target.value)}
                  placeholder="例如：核实为同屋正常玩家，放行白名单 / 确认为工作室小号"
                  required
                />
              </label>
            </div>
            <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="luka-btn" onClick={() => setReviewTarget(null)}>取消</button>
              <button type="button" className="luka-btn primary" disabled={saving} onClick={() => void handleConfirmReview()}>
                确认处置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Phone Override / Internal Exempt Modal */}
      {overrideTarget && (
        <div className="luka-dialog-backdrop" onClick={() => setOverrideTarget(null)}>
          <div className="luka-dialog" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>内部豁免与人工手机核验 · {overrideTarget.public_uid}</h3>
            <div style={{ display: 'grid', gap: 10, fontSize: 13 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={ovExempt} onChange={(e) => setOvExempt(e.target.checked)} />
                <span>标记为内部测试/广告豁免号（豁免手机门禁与女巫自动限小）</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={ovVerifyPhone} onChange={(e) => setOvVerifyPhone(e.target.checked)} />
                <span>人工协助标记手机号已核验</span>
              </label>
              {ovVerifyPhone && (
                <label>
                  可选 E.164 手机号（留空仅置已核验，填号则写哈希防复用）：
                  <input
                    className="luka-input mono"
                    placeholder="+66812345678"
                    value={ovPhoneE164}
                    onChange={(e) => setOvPhoneE164(e.target.value)}
                  />
                </label>
              )}
              <label>
                审计原因（必填）：
                <input
                  className="luka-input"
                  value={ovReason}
                  onChange={(e) => setOvReason(e.target.value)}
                  placeholder="例如：内部测试账号豁免 / 客服人工核验补录"
                />
              </label>
            </div>
            <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="luka-btn" onClick={() => setOverrideTarget(null)}>取消</button>
              <button type="button" className="luka-btn primary" disabled={saving} onClick={() => void handleConfirmOverride()}>
                确认保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

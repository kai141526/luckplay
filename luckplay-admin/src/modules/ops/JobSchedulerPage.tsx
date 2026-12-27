import { canEditDeadlinePoll } from './jobOpsApi';
import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator } from '../../app/api';
import { ConfirmActionModal, type PendingConfirmAction } from '../marketing/MarketingModals';
import { CutoverModeBanner } from './CutoverModeBanner';
import {
  CUTOVER_MODE_META,
  isCoreJobReadOnly,
  jobOpsApi,
  SAFE_INTERVAL_PRESETS,
  SAFE_TIMEZONES,
  validateJobScheduleDraft,
  type CutoverPolicyDTO,
  type JobRunDTO,
  type JobScheduleDTO,
} from './jobOpsApi';

interface Props {
  operator: Operator;
  perms: string[];
}

function fmtTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function statusBadgeClass(st: string): string {
  switch (st) {
    case 'HEALTHY':
    case 'SUCCEEDED':
      return 'l-badge green';
    case 'DEGRADED':
    case 'RUNNING':
      return 'l-badge amber';
    case 'FAILED':
      return 'l-badge red';
    default:
      return 'l-badge gray';
  }
}

function formatScheduleText(j: JobScheduleDTO): string {
  if (j.schedule_mode === 'CONTINUOUS') return '常驻守护运行';
  if (j.schedule_mode === 'DAILY_TIME') return `每日 ${j.daily_hhmm} (${j.iana_timezone})`;
  return `每 ${j.interval_minutes} 分钟 (${j.iana_timezone})`;
}

export function JobSchedulerPage({ operator, perms }: Props) {
  const [pollJob, setPollJob] = useState<JobScheduleDTO | null>(null);
  const [seconds, setSeconds] = useState(1);
  const canWriteJobs = hasPerm(operator, perms, 'ops:jobs:write');
  const canReadOracle = hasPerm(operator, perms, 'oracle:config:read');

  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [policy, setPolicy] = useState<CutoverPolicyDTO | null>(null);
  const [coreWorkers, setCoreWorkers] = useState<JobScheduleDTO[]>([]);
  const [businessJobs, setBusinessJobs] = useState<JobScheduleDTO[]>([]);

  // Modal-only schedule editor + secondary confirm
  const [editJob, setEditJob] = useState<JobScheduleDTO | null>(null);
  const [editEnabled, setEditEnabled] = useState(false);
  const [editMode, setEditMode] = useState<'DAILY_TIME' | 'INTERVAL_MINUTES'>('DAILY_TIME');
  const [editHHMM, setEditHHMM] = useState('00:05');
  const [editInterval, setEditInterval] = useState(60);
  const [editTZ, setEditTZ] = useState('Asia/Bangkok');
  const [editErr, setEditErr] = useState<string | null>(null);

  const [runsModalJob, setRunsModalJob] = useState<JobScheduleDTO | null>(null);
  const [jobRuns, setJobRuns] = useState<JobRunDTO[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const [jobsRes, polRes] = await Promise.all([
        jobOpsApi.listJobs(),
        canReadOracle ? jobOpsApi.getCutoverPolicy().catch(() => null) : Promise.resolve(null),
      ]);
      setCoreWorkers(jobsRes.core_workers ?? []);
      setBusinessJobs(jobsRes.business_jobs ?? []);
      if (polRes) setPolicy(polRes);
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }, [canReadOracle]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  function openEditScheduleModal(j: JobScheduleDTO) {
    if (isCoreJobReadOnly(j.job_tier)) return;
    setEditJob(j);
    setEditEnabled(j.is_enabled);
    setEditMode(j.schedule_mode === 'INTERVAL_MINUTES' ? 'INTERVAL_MINUTES' : 'DAILY_TIME');
    setEditHHMM(j.daily_hhmm || '00:05');
    setEditInterval(Math.max(j.min_interval_minutes || 60, j.interval_minutes || 60));
    setEditTZ(j.iana_timezone || 'Asia/Bangkok');
    setEditErr(null);
  }

  function submitEditScheduleDraft() {
    if (!editJob) return;
    const err = validateJobScheduleDraft({
      scheduleMode: editMode,
      dailyHHMM: editHHMM,
      intervalMinutes: editInterval,
      minIntervalMinutes: editJob.min_interval_minutes,
      ianaTimezone: editTZ,
    });
    if (err) {
      setEditErr(err);
      return;
    }
    const target = editJob;
    setPendingConfirm({
      title: '二次确认：更新后台任务排程',
      description: '保存后将立即按新规则重算下次触发时间，并完整写入系统操作审计日志。',
      summary: [
        { label: '任务名称', value: target.title_i18n['zh-Hans'] || target.job_code },
        { label: '自动调度开关', value: editEnabled ? '启用' : '暂停' },
        {
          label: '执行频率',
          value: editMode === 'DAILY_TIME' ? `每日 ${editHHMM} (${editTZ})` : `每 ${editInterval} 分钟 (${editTZ})`,
        },
      ],
      confirmLabel: '确认保存排程',
      onConfirm: async () => {
        await jobOpsApi.updateSchedule(target.job_code, {
          is_enabled: editEnabled,
          schedule_mode: editMode,
          daily_hhmm: editHHMM.trim(),
          interval_minutes: editInterval,
          iana_timezone: editTZ,
        });
        setEditJob(null);
        setNotice({ kind: 'ok', text: `已更新「${target.title_i18n['zh-Hans'] || target.job_code}」调度计划` });
        await loadJobs();
      },
    });
  }

  function requestManualTrigger(j: JobScheduleDTO) {
    if (isCoreJobReadOnly(j.job_tier)) return;
    const isCutover = j.job_code === 'oracle_strategy_a_cutover';
    const modeLabel = policy ? CUTOVER_MODE_META[policy.mode].title : '仅告警';
    setPendingConfirm({
      title: '二次确认：立即手动执行一次任务',
      description: '系统已启用分布式防重入互斥锁；若当前正在执行中，本次请求将被安全拦截而不会重复跑批。',
      warning: isCutover
        ? `当前夜间策略 A 安全档位为「${modeLabel}」，本次手动触发将严格按该档位执行。`
        : j.handler_ready
          ? undefined
          : '该任务尚未在当前阶段启用执行器，手动触发将返回未就绪提示。',
      summary: [
        { label: '任务名称', value: j.title_i18n['zh-Hans'] || j.job_code },
        { label: '任务标识', value: j.job_code },
      ],
      confirmLabel: '确认立即执行',
      onConfirm: async () => {
        const run = await jobOpsApi.triggerJob(j.job_code);
        setNotice({
          kind: run.status === 'SUCCEEDED' ? 'ok' : 'err',
          text: `执行完成（单号 ${run.run_no} · 状态 ${run.status} · 耗时 ${run.duration_ms}ms）`,
        });
        await loadJobs();
      },
    });
  }

  async function openRunsModal(j: JobScheduleDTO) {
    setRunsModalJob(j);
    try {
      const res = await jobOpsApi.listJobRuns(j.job_code, 30);
      setJobRuns(res.items ?? []);
    } catch {
      setJobRuns([]);
    }
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>后台任务调度</h1>
          <p>将可调频的业务批处理任务与核心基础设施守护进程严格分表管理，保障资金链路与外部采集零干扰。</p>
        </div>
        <button type="button" className="l-btn" onClick={() => void loadJobs()} disabled={loading}>
          {loading ? '刷新中...' : '刷新状态'}
        </button>
      </div>

      {notice && (
        <div className={`luka-alert ${notice.kind === 'ok' ? 'ok' : 'err'}`} style={{ marginBottom: 14 }}>
          <span>{notice.text}</span>
          <button type="button" className="l-btn" style={{ marginLeft: 'auto' }} onClick={() => setNotice(null)}>
            关闭
          </button>
        </div>
      )}

      {/* Prominent 3-Tier Cutover Mode Banner synced with External Oracle page */}
      {canReadOracle && (
        <CutoverModeBanner
          policy={policy}
          canEdit={canWriteJobs}
          onUpdated={(next) => {
            setPolicy(next);
            setNotice({ kind: 'ok', text: `已更新夜间策略 A 执行档位为「${CUTOVER_MODE_META[next.mode].title}」` });
          }}
          onError={(msg) => setNotice({ kind: 'err', text: msg })}
        />
      )}

      {/* Table 1: Managed Business Batch Jobs */}
      <div className="luka-card" style={{ padding: 18, marginBottom: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15 }}>业务批处理任务（支持修改排程与手动触发）</h2>
            <p className="luka-field-hint" style={{ margin: '4px 0 0' }}>
              默认只读展示；点击「编辑排程」通过弹窗修改频率并经二次确认生效。单源抓价受最小安全间隔保护，防止触发外部限流。
            </p>
          </div>
          <span className="l-badge blue">共 {businessJobs.length} 项业务任务</span>
        </div>

        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>任务名称与说明</th>
                <th>启停状态</th>
                <th>当前排程</th>
                <th>上次执行 / 耗时</th>
                <th>下次预计运行</th>
                <th style={{ width: 220 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {businessJobs.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#94a3b8', padding: 24 }}>
                    暂无业务批处理任务
                  </td>
                </tr>
              ) : (
                businessJobs.map((j) => {
                  const isCutover = j.job_code === 'oracle_strategy_a_cutover';
                  const cutMeta = isCutover && policy ? CUTOVER_MODE_META[policy.mode] : null;
                  return (
                    <tr
                      key={j.job_code}
                      style={isCutover ? { background: '#f8fafc' } : undefined}
                    >
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{j.title_i18n['zh-Hans'] || j.job_code}</strong>
                          {cutMeta && (
                            <span className={`l-badge ${cutMeta.tone === 'red' ? 'red' : cutMeta.tone === 'amber' ? 'amber' : 'blue'}`}>
                              {cutMeta.shortBadge}
                            </span>
                          )}
                          {!j.handler_ready && <span className="l-badge gray">待激活</span>}
                        </div>
                        <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                          {j.desc_i18n['zh-Hans'] || j.job_code}
                        </div>
                      </td>
                      <td>
                        <span className={`l-badge ${j.is_enabled ? 'green' : 'gray'}`}>
                          {j.is_enabled ? '已启用' : '已暂停'}
                        </span>
                      </td>
                      <td style={{ fontSize: 12 }}>{formatScheduleText(j)}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className={statusBadgeClass(j.last_status)}>{j.last_status}</span>
                          {j.last_duration_ms > 0 && (
                            <span style={{ fontSize: 11, color: '#64748b' }}>{j.last_duration_ms}ms</span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{fmtTime(j.last_run_at)}</div>
                      </td>
                      <td style={{ fontSize: 12 }}>{j.is_enabled ? fmtTime(j.next_run_at) : '—'}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {canWriteJobs && (
                            <>
                              <button type="button" className="l-btn" onClick={() => openEditScheduleModal(j)}>
                                编辑排程
                              </button>
                              <button
                                type="button"
                                className="l-btn primary"
                                disabled={!j.handler_ready}
                                onClick={() => requestManualTrigger(j)}
                              >
                                立即执行
                              </button>
                            </>
                          )}
                          <button type="button" className="l-btn" onClick={() => void openRunsModal(j)}>
                            执行记录
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Table 2: Core Infrastructure Read-Only Workers (Strictly Separate & Zero Edit/Stop Buttons) */}
      <div className="luka-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15 }}>核心基础设施守护进程（禁止启停与手动触发）</h2>
            <p className="luka-field-hint" style={{ margin: '4px 0 0' }}>
              负责支付回调消费、异步事件分发与行情队列入库等底层核心链路，由系统内核常驻托管，仅超级管理员可修改统一到期扫描间隔。
            </p>
          </div>
          <span className="l-badge gray">内核托管 · 共 {coreWorkers.length} 项</span>
        </div>

        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>守护进程</th>
                <th>运行模式</th>
                <th>健康状态</th>
                <th>最近心跳 / 运行时间</th>
                <th>控制权限</th>
              </tr>
            </thead>
            <tbody>
              {coreWorkers.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: '#94a3b8', padding: 20 }}>
                    暂无核心守护进程信息
                  </td>
                </tr>
              ) : (
                coreWorkers.map((w) => (
                  <tr key={w.job_code}>
                    <td>
                      <strong>{w.title_i18n['zh-Hans'] || w.job_code}</strong>
                      <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                        {w.desc_i18n['zh-Hans'] || w.job_code}
                      </div>
                    </td>
                    <td style={{ fontSize: 12 }}>{w.poll_interval_seconds ? '每 ' + w.poll_interval_seconds + ' 秒' : formatScheduleText(w)}</td>
                    <td>
                      <span className={statusBadgeClass(w.last_status)}>{w.last_status}</span>
                      {w.poll_interval_seconds && <div className="luka-field-hint">
                        待执行 {String(w.last_stats?.pending ?? '—')} · 到期 {String(w.last_stats?.overdue ?? '—')} ·
                        重试 {String(w.last_stats?.retry_wait ?? '—')} · 死信 {String(w.last_stats?.dead_letter ?? '—')} ·
                        最长延迟 {String(w.last_stats?.oldest_seconds ?? '—')} 秒
                      </div>}
                    </td>
                    <td style={{ fontSize: 12 }}>{fmtTime(w.last_run_at)}</td>
                    <td>
                      {w.poll_interval_seconds && canEditDeadlinePoll(w.job_code, operator.is_super_admin, canWriteJobs) ?
                        <button type="button" className="l-btn" onClick={() => {
                          setSeconds(w.poll_interval_seconds ?? 1);
                          setPollJob(w);
                        }}>调整扫描间隔</button> :
                        <span className="l-badge gray">内核托管 · 仅只读</span>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pollJob && (
        <div className="luka-modal-backdrop" onClick={() => setPollJob(null)}>
          <div className="luka-modal" style={{ maxWidth: 450 }} onClick={e => e.stopPropagation()}>
            <div className="luka-modal-head"><h3>调整统一到期扫描间隔</h3>
              <button className="l-btn" onClick={() => setPollJob(null)}>关闭</button>
            </div>
            <div className="luka-modal-body">
              <label>空闲扫描间隔 <select value={seconds} onChange={e => setSeconds(Number(e.target.value))}>
                {[1,2,3,4,5].map(n => <option key={n} value={n}>{n} 秒</option>)}
              </select></label>
              <p>全站生效。间隔越长，到期处理可能越晚。订单支付和发货期限保持不变。</p>
              <button className="l-btn" disabled={seconds === pollJob.poll_interval_seconds} onClick={() => {
                setPendingConfirm({
                  title: '确认修改扫描间隔',
                  description: '所有实例将在下次刷新配置时使用新间隔。操作将写入审计日志。',
                  summary: [{ label: '统一到期扫描器', value: pollJob.poll_interval_seconds + ' 秒 → ' + seconds + ' 秒' }],
                  confirmLabel: '确认保存',
                  onConfirm: async () => {
                    await jobOpsApi.updateSchedule(pollJob.job_code, {poll_interval_seconds: seconds, expected_version: pollJob.version});
                    setPollJob(null);
                    await loadJobs();
                    setNotice({kind:'ok', text:'到期扫描间隔已更新为 ' + seconds + ' 秒'});
                  }
                });
              }}>保存修改</button>
            </div>
          </div>
        </div>
      )}
      {/* Schedule Edit Modal */}
      {editJob && (
        <div className="luka-modal-backdrop" onClick={() => setEditJob(null)}>
          <div className="luka-modal" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>编辑任务排程 · {editJob.title_i18n['zh-Hans'] || editJob.job_code}</h3>
              <button type="button" className="l-btn" onClick={() => setEditJob(null)}>
                关闭
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {editErr && <div className="luka-alert err">{editErr}</div>}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={editEnabled}
                  onChange={(e) => setEditEnabled(e.target.checked)}
                />
                启用定时自动调度
              </label>

              <div>
                <label className="luka-field-label">排程方式</label>
                <select
                  className="l-select"
                  value={editMode}
                  onChange={(e) => setEditMode(e.target.value as 'DAILY_TIME' | 'INTERVAL_MINUTES')}
                >
                  <option value="DAILY_TIME">每日固定时刻</option>
                  <option value="INTERVAL_MINUTES">按固定间隔循环</option>
                </select>
              </div>

              {editMode === 'DAILY_TIME' ? (
                <div>
                  <label className="luka-field-label">每日执行时刻（24 小时制 HH:MM）</label>
                  <input
                    type="text"
                    className="l-input"
                    value={editHHMM}
                    onChange={(e) => setEditHHMM(e.target.value)}
                    placeholder="00:05"
                  />
                </div>
              ) : (
                <div>
                  <label className="luka-field-label">
                    执行间隔（分钟，安全下限 ≥ {Math.max(60, editJob.min_interval_minutes || 60)} 分钟）
                  </label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    {SAFE_INTERVAL_PRESETS.filter(
                      (p) => p.minutes >= Math.max(60, editJob.min_interval_minutes || 60),
                    ).map((p) => (
                      <button
                        key={p.minutes}
                        type="button"
                        className={`l-btn ${editInterval === p.minutes ? 'primary' : ''}`}
                        onClick={() => setEditInterval(p.minutes)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    className="l-input"
                    min={Math.max(60, editJob.min_interval_minutes || 60)}
                    max={10080}
                    value={editInterval}
                    onChange={(e) => setEditInterval(Number(e.target.value))}
                  />
                </div>
              )}

              <div>
                <label className="luka-field-label">执行参考时区</label>
                <select className="l-select" value={editTZ} onChange={(e) => setEditTZ(e.target.value)}>
                  {SAFE_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="l-btn" onClick={() => setEditJob(null)}>
                取消
              </button>
              <button type="button" className="l-btn primary" onClick={submitEditScheduleDraft}>
                下一步：二次确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Job Run History Modal */}
      {runsModalJob && (
        <div className="luka-modal-backdrop" onClick={() => setRunsModalJob(null)}>
          <div className="luka-modal" style={{ maxWidth: 820, width: '92vw' }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>执行记录 · {runsModalJob.title_i18n['zh-Hans'] || runsModalJob.job_code}</h3>
              <button type="button" className="l-btn" onClick={() => setRunsModalJob(null)}>
                关闭
              </button>
            </div>
            <div className="luka-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
              <div className="luka-table-wrap">
                <table className="luka-table">
                  <thead>
                    <tr>
                      <th>执行单号</th>
                      <th>触发来源</th>
                      <th>状态</th>
                      <th>开始时间</th>
                      <th>耗时</th>
                      <th>摘要 / 错误</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobRuns.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', color: '#94a3b8', padding: 20 }}>
                          暂无执行历史
                        </td>
                      </tr>
                    ) : (
                      jobRuns.map((r) => (
                        <tr key={r.id}>
                          <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.run_no}</td>
                          <td>
                            <span className="l-badge gray">{r.trigger_source === 'MANUAL' ? '手动' : '定时'}</span>
                          </td>
                          <td>
                            <span className={statusBadgeClass(r.status)}>{r.status}</span>
                          </td>
                          <td style={{ fontSize: 12 }}>{fmtTime(r.started_at)}</td>
                          <td style={{ fontSize: 12 }}>{r.duration_ms}ms</td>
                          <td style={{ fontSize: 11, color: '#475569', maxWidth: 260, wordBreak: 'break-all' }}>
                            {r.error_summary || JSON.stringify(r.stats || {})}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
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

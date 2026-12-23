import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator } from '../../app/api';
import { ConfirmActionModal, type PendingConfirmAction } from '../marketing/MarketingModals';
import {
  formatMicroUSDPrice,
  isCoreJobReadOnly,
  jobOpsApi,
  ORACLE_SOURCE_CODES,
  SAFE_INTERVAL_PRESETS,
  SAFE_TIMEZONES,
  validateJobScheduleDraft,
  type JobRunDTO,
  type JobScheduleDTO,
  type OracleBatchDTO,
  type OracleMappingDTO,
  type OracleObservationDTO,
  type OracleSourceStatusDTO,
} from './jobOpsApi';

interface Props {
  operator: Operator;
  perms: string[];
}

type ActiveTab = 'jobs' | 'mappings' | 'evidence';

function fmtTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function statusBadgeClass(st: string): string {
  switch (st) {
    case 'HEALTHY':
    case 'SUCCEEDED':
    case 'SELECTED':
    case 'LIVE':
      return 'l-badge green';
    case 'DEGRADED':
    case 'PARTIAL_FAILED':
    case 'RUNNING':
    case 'MOCK_REPLAY':
    case 'IGNORED_MANUAL':
      return 'l-badge amber';
    case 'FAILED':
    case 'REJECTED':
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

function formatRawQuotePrice(currency: string, minor: number): string {
  const cur = (currency || 'USD').toUpperCase();
  if (cur === 'JPY' || cur === 'KRW' || cur === 'VND' || cur === 'IDR') {
    return `${cur} ${minor.toLocaleString()}`;
  }
  const n = BigInt(Math.trunc(minor || 0));
  const whole = n / 100n;
  const frac = (n < 0n ? -n : n) % 100n;
  return `${cur} ${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export function JobSchedulerPage({ operator, perms }: Props) {
  const canWriteJobs = hasPerm(operator, perms, 'ops:jobs:write');
  const canReadOracle = hasPerm(operator, perms, 'oracle:config:read');
  const canWriteOracle = hasPerm(operator, perms, 'oracle:config:write');

  const [tab, setTab] = useState<ActiveTab>('jobs');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [coreWorkers, setCoreWorkers] = useState<JobScheduleDTO[]>([]);
  const [businessJobs, setBusinessJobs] = useState<JobScheduleDTO[]>([]);

  const [sources, setSources] = useState<OracleSourceStatusDTO[]>([]);
  const [streamName, setStreamName] = useState('');
  const [mappings, setMappings] = useState<OracleMappingDTO[]>([]);
  const [mapFilterSource, setMapFilterSource] = useState('ALL');
  const [mapQuery, setMapQuery] = useState('');

  const [batches, setBatches] = useState<OracleBatchDTO[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [observations, setObservations] = useState<OracleObservationDTO[]>([]);

  // Modals (strictly modal-only editing + mandatory secondary confirm)
  const [editJob, setEditJob] = useState<JobScheduleDTO | null>(null);
  const [editEnabled, setEditEnabled] = useState(false);
  const [editMode, setEditMode] = useState<'DAILY_TIME' | 'INTERVAL_MINUTES'>('DAILY_TIME');
  const [editHHMM, setEditHHMM] = useState('00:05');
  const [editInterval, setEditInterval] = useState(60);
  const [editTZ, setEditTZ] = useState('Asia/Bangkok');
  const [editErr, setEditErr] = useState<string | null>(null);

  const [runsModalJob, setRunsModalJob] = useState<JobScheduleDTO | null>(null);
  const [jobRuns, setJobRuns] = useState<JobRunDTO[]>([]);

  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [mapSkuId, setMapSkuId] = useState('');
  const [mapSource, setMapSource] = useState<string>('YUYUTEI');
  const [mapExtKey, setMapExtKey] = useState('');
  const [mapEnabled, setMapEnabled] = useState(true);
  const [mapErr, setMapErr] = useState<string | null>(null);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await jobOpsApi.listJobs();
      setCoreWorkers(res.core_workers ?? []);
      setBusinessJobs(res.business_jobs ?? []);
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMappings = useCallback(async () => {
    try {
      const res = await jobOpsApi.listOracleMappings(mapFilterSource, mapQuery);
      setMappings(res.items ?? []);
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  }, [mapFilterSource, mapQuery]);

  const loadEvidence = useCallback(async (batchIdOverride?: string) => {
    try {
      const [srcRes, batchRes] = await Promise.all([
        jobOpsApi.listOracleSources(),
        jobOpsApi.listOracleBatches(20),
      ]);
      setSources(srcRes.sources ?? []);
      setStreamName(srcRes.stream_name || '');
      const bList = batchRes.items ?? [];
      setBatches(bList);
      const targetBatch = batchIdOverride ?? bList[0]?.id ?? '';
      if (targetBatch) {
        setSelectedBatchId(targetBatch);
        const obsRes = await jobOpsApi.listOracleObservations({ batch_id: targetBatch, limit: 100 });
        setObservations(obsRes.items ?? []);
      } else {
        setObservations([]);
      }
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (tab === 'mappings') void loadMappings();
    if (tab === 'evidence') void loadEvidence();
  }, [tab, loadMappings, loadEvidence]);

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
      title: '二次确认：更新批处理调度计划',
      description: '变更生效后将立即按新时间重算下次自动触发时刻，并写入操作审计日志。',
      summary: [
        { label: '任务名称', value: target.title_i18n['zh-Hans'] || target.job_code },
        { label: '自动调度开关', value: editEnabled ? '启用' : '暂停' },
        {
          label: '执行规则',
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
    setPendingConfirm({
      title: '二次确认：立即手动执行一次任务',
      description: '后台已启用分布式防重入互斥锁；若当前正在执行中，本次请求会被安全拦截而不重复执行。',
      warning: j.handler_ready ? undefined : '该任务的核心执行器将在下一阶段启用，当前触发会返回未就绪提示。',
      summary: [
        { label: '任务名称', value: j.title_i18n['zh-Hans'] || j.job_code },
        { label: '任务编码', value: j.job_code },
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

  function submitMappingDraft() {
    if (!mapSkuId.trim() || !mapExtKey.trim()) {
      setMapErr('请填写商品 SKU 编号与外部行情平台标识');
      return;
    }
    setMapErr(null);
    setPendingConfirm({
      title: '二次确认：保存外部行情源映射',
      description: '同商品对同一行情源仅保留一条生效映射；保存后下次该源抓价即按此外部标识采集。',
      summary: [
        { label: '商品 SKU ID', value: mapSkuId.trim() },
        { label: '行情来源', value: mapSource },
        { label: '外部标识', value: mapExtKey.trim() },
        { label: '状态', value: mapEnabled ? '启用' : '停用' },
      ],
      confirmLabel: '确认保存映射',
      onConfirm: async () => {
        await jobOpsApi.upsertOracleMapping({
          sku_id: mapSkuId.trim(),
          source_code: mapSource,
          external_key: mapExtKey.trim(),
          is_enabled: mapEnabled,
        });
        setMapModalOpen(false);
        setMapSkuId('');
        setMapExtKey('');
        setNotice({ kind: 'ok', text: '外部行情源映射已保存' });
        await loadMappings();
      },
    });
  }

  function requestDeleteMapping(m: OracleMappingDTO) {
    setPendingConfirm({
      title: '二次确认：移除外部行情源映射',
      description: '移除后该商品将不再向该行情源发起自动采集。',
      danger: true,
      summary: [
        { label: '商品', value: `${m.sku_code} · ${m.sku_name}` },
        { label: '行情来源', value: m.source_code },
        { label: '外部标识', value: m.external_key },
      ],
      confirmLabel: '确认移除',
      onConfirm: async () => {
        await jobOpsApi.deleteOracleMapping(m.id);
        setNotice({ kind: 'ok', text: `已移除 ${m.sku_code} 的 ${m.source_code} 映射` });
        await loadMappings();
      },
    });
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>任务调度与行情观测</h1>
          <p>核心基础设施守护进程仅只读监控防误伤；五源行情采集与业务批处理支持受控调时、单源启停与防重入手动触发。</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="luka-btn"
            onClick={() => {
              if (tab === 'jobs') void loadJobs();
              if (tab === 'mappings') void loadMappings();
              if (tab === 'evidence') void loadEvidence();
            }}
          >
            刷新数据
          </button>
        </div>
      </div>

      {notice && (
        <div
          className="luka-card"
          style={{
            padding: '10px 14px',
            marginBottom: 14,
            borderColor: notice.kind === 'ok' ? '#16A34A' : '#DC2626',
            background: notice.kind === 'ok' ? '#F0FDF4' : '#FEF2F2',
            color: notice.kind === 'ok' ? '#166534' : '#991B1B',
            fontSize: 13,
          }}
        >
          {notice.text}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {(
          [
            ['jobs', '分级任务与健康台', true],
            ['mappings', '五源商品映射', canReadOracle],
            ['evidence', '五源比价证据', canReadOracle],
          ] as const
        )
          .filter(([, , visible]) => visible)
          .map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`luka-btn${tab === key ? ' primary' : ''}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
      </div>

      {tab === 'jobs' && (
        <div style={{ display: 'grid', gap: 18 }}>
          <section className="luka-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 15 }}>核心基础设施运行健康（严格只读）</h2>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: '#737373' }}>
                  资金入账、异步事件重试与发货清扫进程受系统底座保护，不支持页面停用或修改频率。
                </p>
              </div>
              <span className="l-badge gray">只读保护</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
              {coreWorkers.map((w) => (
                <div
                  key={w.job_code}
                  style={{
                    border: '1px solid #E5E5E5',
                    borderRadius: 10,
                    padding: 12,
                    background: '#FAFAFA',
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 13.5 }}>{w.title_i18n['zh-Hans'] || w.job_code}</strong>
                    <span className={statusBadgeClass(w.last_status)}>{w.last_status}</span>
                  </div>
                  <div style={{ fontSize: 12, color: '#525252' }}>{w.desc_i18n['zh-Hans']}</div>
                  <div style={{ fontSize: 12, color: '#171717', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {Object.entries(w.last_stats || {}).map(([k, v]) => (
                      <span key={k} className="l-badge gray">
                        {k}: {String(v)}
                      </span>
                    ))}
                  </div>
                  <div style={{ fontSize: 11, color: '#737373' }}>最近心跳：{fmtTime(w.last_run_at)}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="luka-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 15 }}>业务批处理调度列表（受控管理）</h2>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: '#737373' }}>
                  五源抓价默认按源独立隔离；修改计划或手动执行均需弹窗二次确认，并记录操作审计。
                </p>
              </div>
              {loading && <span className="l-badge gray">加载中...</span>}
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>任务名称</th>
                    <th>自动调度</th>
                    <th>执行计划</th>
                    <th>最近运行</th>
                    <th>下次预计运行</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {businessJobs.map((j) => (
                    <tr key={j.job_code}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{j.title_i18n['zh-Hans'] || j.job_code}</div>
                        <div style={{ fontSize: 12, color: '#737373' }}>{j.desc_i18n['zh-Hans']}</div>
                      </td>
                      <td>
                        <span className={j.is_enabled ? 'l-badge green' : 'l-badge gray'}>
                          {j.is_enabled ? '已启用' : '已暂停'}
                        </span>
                      </td>
                      <td style={{ fontSize: 13 }}>{formatScheduleText(j)}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className={statusBadgeClass(j.last_status)}>{j.last_status}</span>
                          {j.last_duration_ms > 0 && (
                            <span style={{ fontSize: 12, color: '#737373' }}>{j.last_duration_ms}ms</span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: '#737373', marginTop: 2 }}>{fmtTime(j.last_run_at)}</div>
                        {j.last_error && (
                          <div style={{ fontSize: 11, color: '#B91C1C', marginTop: 2 }}>{j.last_error}</div>
                        )}
                      </td>
                      <td style={{ fontSize: 12 }}>{j.is_enabled ? fmtTime(j.next_run_at) : '—'}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          {canWriteJobs && (
                            <>
                              <button
                                type="button"
                                className="luka-btn"
                                onClick={() => openEditScheduleModal(j)}
                              >
                                编辑排程
                              </button>
                              <button
                                type="button"
                                className="luka-btn primary"
                                onClick={() => requestManualTrigger(j)}
                              >
                                立即执行
                              </button>
                            </>
                          )}
                          <button type="button" className="luka-btn" onClick={() => void openRunsModal(j)}>
                            执行记录
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'mappings' && (
        <section className="luka-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                className="luka-select"
                value={mapFilterSource}
                onChange={(e) => setMapFilterSource(e.target.value)}
              >
                <option value="ALL">全部行情源</option>
                {ORACLE_SOURCE_CODES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                className="luka-input"
                style={{ width: 220 }}
                placeholder="搜索 SKU 编码 / 卡名 / 外部标识"
                value={mapQuery}
                onChange={(e) => setMapQuery(e.target.value)}
              />
              <button type="button" className="luka-btn" onClick={() => void loadMappings()}>
                筛选
              </button>
            </div>
            {canWriteOracle && (
              <button
                type="button"
                className="luka-btn primary"
                onClick={() => {
                  setMapSkuId('');
                  setMapSource('YUYUTEI');
                  setMapExtKey('');
                  setMapEnabled(true);
                  setMapErr(null);
                  setMapModalOpen(true);
                }}
              >
                + 新增 / 更新映射
              </button>
            )}
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table className="luka-table">
              <thead>
                <tr>
                  <th>商品 SKU</th>
                  <th>卡类 / 语言 / 定价模式</th>
                  <th>行情来源</th>
                  <th>外部平台标识</th>
                  <th>状态</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {mappings.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: '#737373', padding: 24 }}>
                      暂无外部行情源映射记录
                    </td>
                  </tr>
                ) : (
                  mappings.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{m.sku_name}</div>
                        <div style={{ fontSize: 12, color: '#737373' }}>
                          {m.sku_code} · ID {m.sku_id}
                        </div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {m.ip_code} · {m.sku_type} · {m.print_lang} · {m.pricing_mode}
                      </td>
                      <td>
                        <span className="l-badge blue">{m.source_code}</span>
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: 12.5 }}>{m.external_key}</td>
                      <td>
                        <span className={m.is_enabled ? 'l-badge green' : 'l-badge gray'}>
                          {m.is_enabled ? '启用' : '停用'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {canWriteOracle && (
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button
                              type="button"
                              className="luka-btn"
                              onClick={() => {
                                setMapSkuId(m.sku_id);
                                setMapSource(m.source_code);
                                setMapExtKey(m.external_key);
                                setMapEnabled(m.is_enabled);
                                setMapErr(null);
                                setMapModalOpen(true);
                              }}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="luka-btn"
                              style={{ color: '#B91C1C' }}
                              onClick={() => requestDeleteMapping(m)}
                            >
                              移除
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'evidence' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <section className="luka-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h2 style={{ margin: 0, fontSize: 15 }}>五源采集通道状态（独立行情队列，与支付回执物理隔离）</h2>
              {streamName && <span className="l-badge blue">专用流：{streamName}</span>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              {sources.map((s) => (
                <div
                  key={s.source_code}
                  style={{ border: '1px solid #E5E5E5', borderRadius: 8, padding: 10, background: '#FAFAFA' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 13 }}>{s.source_code}</strong>
                    <span className={statusBadgeClass(s.mode)}>{s.mode}</span>
                  </div>
                  <div style={{ fontSize: 11, color: '#737373', marginTop: 6 }}>
                    授权态：{s.authorized ? '允许采集' : '未授权（零外网请求）'}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="luka-card" style={{ padding: 16 }}>
            <h2 style={{ margin: '0 0 10px', fontSize: 15 }}>最近采集批次与五源裁决明细</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              {batches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`luka-btn${selectedBatchId === b.id ? ' primary' : ''}`}
                  onClick={() => void loadEvidence(b.id)}
                >
                  {b.batch_no} · {b.source_scope} ({b.resolved_count}/{b.observed_count})
                </button>
              ))}
              {batches.length === 0 && <span style={{ fontSize: 13, color: '#737373' }}>暂无采集批次记录</span>}
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>商品</th>
                    <th>行情源</th>
                    <th>原币报价</th>
                    <th>折算美元参考价</th>
                    <th>库存 / 在售 / 品相</th>
                    <th>裁决结论</th>
                    <th>观测时间</th>
                  </tr>
                </thead>
                <tbody>
                  {observations.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: '#737373', padding: 20 }}>
                        暂无观测证据明细
                      </td>
                    </tr>
                  ) : (
                    observations.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{o.sku_name}</div>
                          <div style={{ fontSize: 12, color: '#737373' }}>{o.sku_code}</div>
                        </td>
                        <td>
                          <span className="l-badge blue">{o.source_code}</span>
                        </td>
                        <td style={{ fontFamily: 'monospace' }}>
                          {formatRawQuotePrice(o.quote_currency, o.raw_price_minor)}
                        </td>
                        <td style={{ fontWeight: 600 }}>{formatMicroUSDPrice(o.normalized_micro_usd)}</td>
                        <td style={{ fontSize: 12 }}>
                          {o.in_stock ? '有货' : '无货'} · 在售 {o.listing_count}
                          {o.condition_grade ? ` · 品相 ${o.condition_grade}` : ''}
                          {o.grade_entity ? ` · ${o.grade_entity} ${o.grade_score} ${o.grade_label || ''}` : ''}
                        </td>
                        <td>
                          <span className={statusBadgeClass(o.adjudication_status)}>{o.adjudication_status}</span>
                          {o.reject_reason && (
                            <div style={{ fontSize: 11, color: '#737373', marginTop: 2 }}>{o.reject_reason}</div>
                          )}
                        </td>
                        <td style={{ fontSize: 12 }}>{fmtTime(o.observed_at)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Modal: Edit Business Job Schedule */}
      {editJob && (
        <div className="luka-dialog-backdrop" onClick={() => setEditJob(null)}>
          <div className="luka-dialog" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>编辑调度计划 · {editJob.title_i18n['zh-Hans'] || editJob.job_code}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setEditJob(null)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={editEnabled}
                  onChange={(e) => setEditEnabled(e.target.checked)}
                />
                启用自动定时调度
              </label>

              <div>
                <label className="luka-label">调度方式</label>
                <select
                  className="luka-select"
                  style={{ width: '100%' }}
                  value={editMode}
                  onChange={(e) => setEditMode(e.target.value as 'DAILY_TIME' | 'INTERVAL_MINUTES')}
                >
                  <option value="DAILY_TIME">每日定点执行（推荐）</option>
                  <option value="INTERVAL_MINUTES">固定安全间隔执行</option>
                </select>
              </div>

              {editMode === 'DAILY_TIME' ? (
                <div>
                  <label className="luka-label">每日执行时刻（24 小时制 HH:MM）</label>
                  <input
                    className="luka-input"
                    style={{ width: '100%' }}
                    value={editHHMM}
                    onChange={(e) => setEditHHMM(e.target.value)}
                    placeholder="00:05"
                  />
                </div>
              ) : (
                <div>
                  <label className="luka-label">
                    执行间隔（安全下限 &gt;= {Math.max(60, editJob.min_interval_minutes || 60)} 分钟）
                  </label>
                  <select
                    className="luka-select"
                    style={{ width: '100%' }}
                    value={editInterval}
                    onChange={(e) => setEditInterval(Number(e.target.value))}
                  >
                    {SAFE_INTERVAL_PRESETS.filter((p) => p.minutes >= (editJob.min_interval_minutes || 60)).map(
                      (p) => (
                        <option key={p.minutes} value={p.minutes}>
                          {p.label}（{p.minutes} 分钟）
                        </option>
                      ),
                    )}
                  </select>
                </div>
              )}

              <div>
                <label className="luka-label">参照时区</label>
                <select
                  className="luka-select"
                  style={{ width: '100%' }}
                  value={editTZ}
                  onChange={(e) => setEditTZ(e.target.value)}
                >
                  {SAFE_TIMEZONES.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </div>

              {editErr && <div style={{ color: '#B91C1C', fontSize: 12 }}>{editErr}</div>}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button type="button" className="luka-btn" onClick={() => setEditJob(null)}>
                  取消
                </button>
                <button type="button" className="luka-btn primary" onClick={submitEditScheduleDraft}>
                  下一步：二次确认
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Job Execution Runs */}
      {runsModalJob && (
        <div className="luka-dialog-backdrop" onClick={() => setRunsModalJob(null)}>
          <div className="luka-dialog" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>执行历史 · {runsModalJob.title_i18n['zh-Hans'] || runsModalJob.job_code}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setRunsModalJob(null)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ maxHeight: '65vh', overflowY: 'auto' }}>
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>执行单号</th>
                    <th>触发方式</th>
                    <th>状态</th>
                    <th>耗时</th>
                    <th>开始时间</th>
                  </tr>
                </thead>
                <tbody>
                  {jobRuns.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: '#737373', padding: 18 }}>
                        暂无执行记录
                      </td>
                    </tr>
                  ) : (
                    jobRuns.map((r) => (
                      <tr key={r.id}>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.run_no}</td>
                        <td>{r.trigger_source === 'MANUAL' ? '手动触发' : '定时调度'}</td>
                        <td>
                          <span className={statusBadgeClass(r.status)}>{r.status}</span>
                          {r.error_summary && (
                            <div style={{ fontSize: 11, color: '#B91C1C' }}>{r.error_summary}</div>
                          )}
                        </td>
                        <td>{r.duration_ms}ms</td>
                        <td style={{ fontSize: 12 }}>{fmtTime(r.started_at)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Upsert SKU External Mapping */}
      {mapModalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setMapModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>新增 / 更新外部行情源映射</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setMapModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <div>
                <label className="luka-label">商品 SKU ID（仅限单卡 / 评级卡）</label>
                <input
                  className="luka-input"
                  style={{ width: '100%' }}
                  value={mapSkuId}
                  onChange={(e) => setMapSkuId(e.target.value)}
                  placeholder="输入商品库中的 SKU ID"
                />
              </div>
              <div>
                <label className="luka-label">行情来源</label>
                <select
                  className="luka-select"
                  style={{ width: '100%' }}
                  value={mapSource}
                  onChange={(e) => setMapSource(e.target.value)}
                >
                  {ORACLE_SOURCE_CODES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="luka-label">外部平台标识（如 op17/10157 或 SW---871034）</label>
                <input
                  className="luka-input"
                  style={{ width: '100%' }}
                  value={mapExtKey}
                  onChange={(e) => setMapExtKey(e.target.value)}
                  placeholder="输入对应行情源的外部标识"
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={mapEnabled}
                  onChange={(e) => setMapEnabled(e.target.checked)}
                />
                启用该映射参与采集
              </label>
              {mapErr && <div style={{ color: '#B91C1C', fontSize: 12 }}>{mapErr}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="luka-btn" onClick={() => setMapModalOpen(false)}>
                  取消
                </button>
                <button type="button" className="luka-btn primary" onClick={submitMappingDraft}>
                  下一步：二次确认
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal action={pendingConfirm} onClose={() => setPendingConfirm(null)} />
    </div>
  );
}

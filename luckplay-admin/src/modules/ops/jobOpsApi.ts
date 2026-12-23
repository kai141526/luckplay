import { adminFetch } from '../../app/api';

export interface JobScheduleDTO {
  id: string;
  job_code: string;
  job_tier: 'CORE_READONLY' | 'BUSINESS_MANAGED';
  domain_code: string;
  title_i18n: Record<string, string>;
  desc_i18n: Record<string, string>;
  is_enabled: boolean;
  schedule_mode: 'CONTINUOUS' | 'DAILY_TIME' | 'INTERVAL_MINUTES';
  daily_hhmm: string;
  interval_minutes: number;
  min_interval_minutes: number;
  iana_timezone: string;
  last_run_at?: string;
  last_status: string;
  last_duration_ms: number;
  last_error?: string;
  last_stats: Record<string, unknown>;
  next_run_at?: string;
  handler_ready: boolean;
  version: number;
}

export interface JobRunDTO {
  id: string;
  run_no: string;
  job_code: string;
  trigger_source: 'SCHEDULE' | 'MANUAL';
  operator_id?: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
  started_at: string;
  finished_at?: string;
  duration_ms: number;
  stats: Record<string, unknown>;
  error_summary?: string;
}

export interface OracleSourceStatusDTO {
  source_code: string;
  mode: string;
  authorized: boolean;
  subject: string;
}

export interface OracleMappingDTO {
  id: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  ip_code: string;
  sku_type: string;
  print_lang: string;
  pricing_mode: string;
  source_code: string;
  external_key: string;
  source_meta_json: Record<string, unknown>;
  is_enabled: boolean;
  updated_at: string;
}

export interface OracleBatchDTO {
  id: string;
  batch_no: string;
  trigger_source: string;
  source_scope: string;
  status: string;
  requested_sku_count: number;
  observed_count: number;
  resolved_count: number;
  failed_sources: Record<string, string>;
  started_at: string;
  finished_at?: string;
}

export interface OracleObservationDTO {
  id: string;
  batch_id: string;
  batch_no: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  source_code: string;
  quote_currency: string;
  raw_price_minor: number;
  fx_rate_micro: number;
  normalized_micro_usd: number;
  grade_entity?: string;
  grade_score?: number;
  grade_label?: string;
  condition_grade?: string;
  listing_count: number;
  in_stock: boolean;
  confidence_tier: string;
  observed_at: string;
  adjudication_status: string;
  reject_reason?: string;
}

export const ORACLE_SOURCE_CODES = ['YUYUTEI', 'SNKRDUNK', 'RENAISS', 'PRICECHARTING', 'COLLECTR'] as const;

export const SAFE_TIMEZONES = [
  'Asia/Bangkok',
  'Asia/Kuala_Lumpur',
  'Asia/Singapore',
  'Asia/Tokyo',
  'UTC',
] as const;

export const SAFE_INTERVAL_PRESETS = [
  { minutes: 60, label: '每 1 小时' },
  { minutes: 180, label: '每 3 小时' },
  { minutes: 360, label: '每 6 小时' },
  { minutes: 720, label: '每 12 小时' },
  { minutes: 1440, label: '每 24 小时' },
] as const;

export function isCoreJobReadOnly(tier: JobScheduleDTO['job_tier']): boolean {
  return tier === 'CORE_READONLY';
}

export function validateJobScheduleDraft(input: {
  scheduleMode: 'DAILY_TIME' | 'INTERVAL_MINUTES';
  dailyHHMM: string;
  intervalMinutes: number;
  minIntervalMinutes: number;
  ianaTimezone: string;
}): string | null {
  if (!input.ianaTimezone.trim()) {
    return '请选择有效的执行时区';
  }
  if (input.scheduleMode === 'DAILY_TIME') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.dailyHHMM.trim())) {
      return '每日执行时刻必须为 24 小时制 HH:MM（如 00:05）';
    }
    return null;
  }
  const minSafe = Math.max(60, input.minIntervalMinutes || 60);
  if (!Number.isInteger(input.intervalMinutes) || input.intervalMinutes < minSafe || input.intervalMinutes > 10080) {
    return `执行间隔必须为 ${minSafe} ~ 10080 分钟之间的整数，防止高频触发外部限流`;
  }
  return null;
}

/** Pure integer micro_usd -> USD formatting without float drift (1 USD = 1_000_000 micro_usd). */
export function formatMicroUSDPrice(microUSD: number): string {
  if (!Number.isFinite(microUSD) || microUSD <= 0) return '$0.00';
  const n = BigInt(Math.trunc(microUSD));
  const cents = n / 10000n;
  const dollars = cents / 100n;
  const rem = cents % 100n;
  return `$${dollars.toString()}.${rem.toString().padStart(2, '0')}`;
}

export const jobOpsApi = {
  listJobs: () =>
    adminFetch<{ core_workers: JobScheduleDTO[]; business_jobs: JobScheduleDTO[] }>('/api/v1/admin/jobs'),

  listJobRuns: (jobCode: string, limit = 20) =>
    adminFetch<{ items: JobRunDTO[] }>(
      `/api/v1/admin/jobs/${encodeURIComponent(jobCode)}/runs?limit=${encodeURIComponent(String(limit))}`,
    ),

  updateSchedule: (
    jobCode: string,
    payload: {
      is_enabled: boolean;
      schedule_mode: 'DAILY_TIME' | 'INTERVAL_MINUTES';
      daily_hhmm: string;
      interval_minutes: number;
      iana_timezone: string;
    },
  ) =>
    adminFetch<JobScheduleDTO>(`/api/v1/admin/jobs/${encodeURIComponent(jobCode)}/schedule`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  triggerJob: (jobCode: string) =>
    adminFetch<JobRunDTO>(`/api/v1/admin/jobs/${encodeURIComponent(jobCode)}/trigger`, {
      method: 'POST',
    }),

  listOracleSources: () =>
    adminFetch<{ stream_name: string; sources: OracleSourceStatusDTO[] }>('/api/v1/admin/oracle/sources'),

  listOracleMappings: (sourceCode?: string, q?: string) => {
    const qs = new URLSearchParams();
    if (sourceCode && sourceCode !== 'ALL') qs.set('source_code', sourceCode);
    if (q?.trim()) qs.set('q', q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminFetch<{ items: OracleMappingDTO[] }>(`/api/v1/admin/oracle/mappings${suffix}`);
  },

  upsertOracleMapping: (payload: {
    sku_id: string;
    source_code: string;
    external_key: string;
    is_enabled: boolean;
  }) =>
    adminFetch<OracleMappingDTO>('/api/v1/admin/oracle/mappings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteOracleMapping: (id: string) =>
    adminFetch<{ deleted: boolean }>(`/api/v1/admin/oracle/mappings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listOracleBatches: (limit = 20) =>
    adminFetch<{ items: OracleBatchDTO[] }>(`/api/v1/admin/oracle/batches?limit=${encodeURIComponent(String(limit))}`),

  listOracleObservations: (params: { batch_id?: string; source_code?: string; status?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.batch_id) qs.set('batch_id', params.batch_id);
    if (params.source_code && params.source_code !== 'ALL') qs.set('source_code', params.source_code);
    if (params.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminFetch<{ items: OracleObservationDTO[] }>(`/api/v1/admin/oracle/observations${suffix}`);
  },
};

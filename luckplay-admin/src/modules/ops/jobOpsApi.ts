// This is the only configurable field on a protected core worker.
export function canEditDeadlinePoll(code: string, superAdmin: boolean, canWrite: boolean): boolean {
  return code === 'core_shipping_timeout_sweeper' && superAdmin && canWrite;
}

import { adminFetch } from '../../app/api';

export type CutoverMode = 'ALERT_ONLY' | 'GUARD_HALT_ONLY' | 'FULL_AUTO';

export interface CutoverPolicyDTO {
  mode: CutoverMode;
  deadband_bps: number;
  config_version: number;
  updated_by?: string;
  updated_at?: string;
}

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
  poll_interval_seconds?: number;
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

export interface SKUOverviewMapping {
  id: string;
  source_code: string;
  external_key: string;
  is_enabled: boolean;
  updated_at: string;
}

export interface SKUOracleOverviewItem {
  sku_id: string;
  sku_code: string;
  sku_name: string;
  ip_code: string;
  sku_type: string;
  print_lang: string;
  pricing_mode: string;
  disabled_for_gacha: boolean;
  base_fmv_micro_usd: number;
  latest_ref_micro_usd: number;
  latest_source_code?: string;
  latest_adjudication_status?: string;
  latest_reject_reason?: string;
  latest_observed_at?: string;
  delta_bps: number;
  has_delta: boolean;
  mappings: SKUOverviewMapping[];
}

export interface SKUHistoryDailyPoint {
  day: string;
  resolved_micro_usd?: number;
  resolved_source?: string;
  by_source: Record<string, number>;
  observation_count: number;
}

export interface SKUHistoryLogItem {
  id: string;
  batch_id: string;
  batch_no: string;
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

export interface SKUPriceHistoryDTO {
  sku: {
    sku_id: string;
    sku_code: string;
    sku_name: string;
    ip_code: string;
    sku_type: string;
    print_lang: string;
    pricing_mode: string;
    disabled_for_gacha: boolean;
    base_fmv_micro_usd: number;
  };
  from_date: string;
  to_date: string;
  days: number;
  sources: string[];
  daily_series: SKUHistoryDailyPoint[];
  logs: {
    items: SKUHistoryLogItem[];
    total: number;
    page: number;
    page_size: number;
  };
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

export const DEADBAND_PRESETS = [
  { bps: 100, label: '1.00%（高敏）' },
  { bps: 300, label: '3.00%（推荐默认）' },
  { bps: 500, label: '5.00%（稳健）' },
  { bps: 1000, label: '10.00%（宽容）' },
] as const;

export const CUTOVER_MODE_META: Record<
  CutoverMode,
  {
    title: string;
    shortBadge: string;
    tone: 'blue' | 'amber' | 'red';
    borderHex: string;
    bgHex: string;
    summary: string;
    crashAction: string;
    normalAction: string;
    recommendedFor: string;
  }
> = {
  ALERT_ONLY: {
    title: '仅告警（推荐默认）',
    shortBadge: '档位一 · 仅告警',
    tone: 'blue',
    borderHex: '#2563eb',
    bgHex: '#eff6ff',
    summary: '仅比对 3 日行情波动并生成风控告警；绝不自动修改 FMV、绝不自动停售卡包、绝不重算 1 亿票权。',
    crashAction: '仅发高优告警（不自动下架）',
    normalAction: '不改 FMV、不重发卡包',
    recommendedFor: '上线初期、新接数据源观察期',
  },
  GUARD_HALT_ONLY: {
    title: '仅极端风控急停',
    shortBadge: '档位二 · 极端急停',
    tone: 'amber',
    borderHex: '#d97706',
    bgHex: '#fffbeb',
    summary: '常规涨跌不自动改动价格与票权；仅在触发暴跌（单日 ≤70% 或 3 日回撤 ≤60%）或期货暴涨时自动熔断停售相关卡包并立即作废 30 秒宽限期。',
    crashAction: '立即停售相关卡包并作废 30s 宽限期（人工锁价 SKU 同样生效）',
    normalAction: '不改 FMV、不重发卡包（需人工决策）',
    recommendedFor: '运营稳定期夜间防穿仓保护',
  },
  FULL_AUTO: {
    title: '全自动调价与策略 A 重平衡',
    shortBadge: '档位三 · 全自动重平衡',
    tone: 'red',
    borderHex: '#dc2626',
    bgHex: '#fef2f2',
    summary: '包含极端暴跌/期货暴涨自动熔断；且当自动同步 SKU 的常规涨跌超过免抖阈值时，自动更新 FMV、按策略 A 重算 1 亿票权并复核 ≥5.5% 净毛利后自动发布新版本概率池（已停售卡包绝不自动恢复）。',
    crashAction: '立即停售相关卡包并作废 30s 宽限期',
    normalAction: '超免抖阈值自动改 FMV + 策略 A 重发新版本（无解则保持原池并告警）',
    recommendedFor: '外部多源报价长期验证稳定后使用',
  },
};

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

export function validateHistoryDateRange(fromDate: string, toDate: string): string | null {
  const f = fromDate.trim();
  const t = toDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    return '请输入完整的开始与结束日期（YYYY-MM-DD）';
  }
  const startMs = Date.parse(`${f}T00:00:00Z`);
  const endMs = Date.parse(`${t}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return '日期格式无效';
  }
  if (endMs < startMs) {
    return '结束日期不能早于开始日期';
  }
  const spanDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
  if (spanDays > 90) {
    return `单次查询跨度不可超过 90 天（当前选择 ${spanDays} 天）`;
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

/** Pure integer basis points -> percentage string (e.g. 425 -> "+4.25%", -350 -> "-3.50%"). */
export function formatDeltaBps(deltaBps: number): string {
  const n = BigInt(Math.trunc(deltaBps || 0));
  const sign = n > 0n ? '+' : n < 0n ? '-' : '';
  const abs = n < 0n ? -n : n;
  const whole = abs / 100n;
  const frac = abs % 100n;
  return `${sign}${whole.toString()}.${frac.toString().padStart(2, '0')}%`;
}

export function formatRawQuotePrice(currency: string, minor: number): string {
  const cur = (currency || 'USD').toUpperCase();
  if (cur === 'JPY' || cur === 'KRW' || cur === 'VND' || cur === 'IDR') {
    return `${cur} ${minor.toLocaleString()}`;
  }
  const n = BigInt(Math.trunc(minor || 0));
  const whole = n / 100n;
  const frac = (n < 0n ? -n : n) % 100n;
  return `${cur} ${whole.toString()}.${frac.toString().padStart(2, '0')}`;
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
    payload: { poll_interval_seconds: number; expected_version: number } | {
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

  getCutoverPolicy: () => adminFetch<CutoverPolicyDTO>('/api/v1/admin/oracle/cutover-policy'),

  updateCutoverPolicy: (payload: { mode: CutoverMode; deadband_bps: number }) =>
    adminFetch<CutoverPolicyDTO>('/api/v1/admin/oracle/cutover-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listOracleSources: () =>
    adminFetch<{ stream_name: string; sources: OracleSourceStatusDTO[] }>('/api/v1/admin/oracle/sources'),

  listOracleOverview: (sourceCode?: string, q?: string, limit = 60) => {
    const qs = new URLSearchParams();
    if (sourceCode && sourceCode !== 'ALL') qs.set('source_code', sourceCode);
    if (q?.trim()) qs.set('q', q.trim());
    if (limit) qs.set('limit', String(limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminFetch<{ items: SKUOracleOverviewItem[] }>(`/api/v1/admin/oracle/overview${suffix}`);
  },

  getSKUPriceHistory: (
    skuId: string,
    params: { days?: number; from?: string; to?: string; source_code?: string; page?: number; page_size?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params.from && params.to) {
      qs.set('from', params.from);
      qs.set('to', params.to);
    } else if (params.days) {
      qs.set('days', String(params.days));
    }
    if (params.source_code && params.source_code !== 'ALL') qs.set('source_code', params.source_code);
    if (params.page) qs.set('page', String(params.page));
    if (params.page_size) qs.set('page_size', String(params.page_size));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminFetch<SKUPriceHistoryDTO>(
      `/api/v1/admin/oracle/skus/${encodeURIComponent(skuId)}/history${suffix}`,
    );
  },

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

  listOracleObservations: (params: {
    batch_id?: string;
    sku_id?: string;
    source_code?: string;
    status?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.batch_id) qs.set('batch_id', params.batch_id);
    if (params.sku_id) qs.set('sku_id', params.sku_id);
    if (params.source_code && params.source_code !== 'ALL') qs.set('source_code', params.source_code);
    if (params.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return adminFetch<{ items: OracleObservationDTO[] }>(`/api/v1/admin/oracle/observations${suffix}`);
  },
};

export interface SiteStatsTotals {
  topup_count: number;
  topup_fiat_minor: number;
  topup_crypto_minor: number;
  topup_total_minor: number;
  topup_total_micro_usd: number;
  draw_order_count: number;
  draw_pack_qty: number;
  draw_paid_minor: number;
  draw_free_minor: number;
  draw_free_locked_minor: number;
  draw_gross_minor: number;
  draw_gross_micro_usd: number;
  draw_fmv_out_minor: number;
  sellback_count: number;
  sellback_paid_minor: number;
  sellback_free_minor: number;
  sellback_free_locked_minor: number;
  cashout_count: number;
  cashout_fiat_minor: number;
  cashout_crypto_minor: number;
  cashout_gross_minor: number;
  cashout_fee_minor: number;
  cashout_net_minor: number;
  cashout_net_micro_usd: number;
  ship_parcel_count: number;
  ship_fee_collected_minor: number;
  ship_insurance_reserve_minor: number;
  ship_cogs_micro_usd: number;
  ship_3pl_cost_micro_usd: number;
  shortage_comp_micro_usd: number;
}

export interface DailySiteRow {
  biz_date: string;
  stats: SiteStatsTotals;
}

export interface RailCoverView {
  rail: string;
  unencumbered_reserve_micro_usd: number;
  committed_liability_micro_usd: number;
  cover_bps: number;
  infinite: boolean;
  healthy: boolean;
}

export interface SolvencySnapshot {
  site_code: string;
  unencumbered_reserve_micro_usd: number;
  eligible_kept_ceiling_micro_usd: number;
  locked_promo_ceiling_micro_usd: number;
  order_pre_reserved_micro_usd: number;
  inflight_payouts_micro_usd: number;
  hold_payables_micro_usd: number;
  unprocured_futures_exposure_micro_usd: number;
  total_cash_liability_micro_usd: number;
  site_cover_bps: number;
  infinite: boolean;
  healthy: boolean;
  reconcile_only: boolean;
  rails: RailCoverView[];
  snapshot_at_utc: string;
}

export interface OverviewResponse {
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  site_iana_timezone: string;
  tz_offset_minutes: number;
  from_date: string;
  to_date: string;
  window_start_utc: string;
  window_end_utc: string;
  totals: SiteStatsTotals;
  daily_series: DailySiteRow[];
  solvency_snapshot: SolvencySnapshot;
}

export interface PackRTPItem {
  pack_id: string;
  pack_code: string;
  pack_display_name: string;
  currency: string;
  draw_order_count: number;
  draw_qty: number;
  paid_sales_minor: number;
  free_sales_minor: number;
  free_locked_sales_minor: number;
  gross_sales_minor: number;
  gross_sales_micro_usd: number;
  fmv_granted_minor: number;
  theo_cost_micro_usd: number;
  realised_rtp_bps: number;
  free_share_bps: number;
  theo_rtp_bps: number;
}

export interface PackRTPResponse {
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  site_iana_timezone: string;
  tz_offset_minutes: number;
  from_date: string;
  to_date: string;
  window_start_utc: string;
  window_end_utc: string;
  items: PackRTPItem[];
}

export interface TimezonePreset {
  label: string;
  offsetMinutes: number;
}

export const DEFAULT_TZ_PRESETS: TimezonePreset[] = [
  { label: '泰国站点 (UTC+7)', offsetMinutes: 420 },
  { label: '马来总部 (UTC+8)', offsetMinutes: 480 },
  { label: 'UTC 标准 (UTC+0)', offsetMinutes: 0 },
];

export function formatMinorAmount(minor: number, symbol: string, decimals: number): string {
  const neg = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  const factor = Math.pow(10, Math.max(0, decimals));
  const major = Math.floor(abs / factor);
  const frac = decimals > 0 ? String(abs % factor).padStart(decimals, '0') : '';
  const body = decimals > 0 ? `${major.toLocaleString('en-US')}.${frac}` : major.toLocaleString('en-US');
  return `${neg ? '-' : ''}${symbol}${body}`;
}

export function formatMicroUSD(microUSD: number): string {
  const neg = microUSD < 0;
  const abs = Math.abs(Math.trunc(microUSD));
  // Show 2 decimals rounded down (integer division) for USD financial reporting
  const cents = Math.floor(abs / 10000);
  const dollars = Math.floor(cents / 100);
  const remCents = String(cents % 100).padStart(2, '0');
  return `${neg ? '-' : ''}$${dollars.toLocaleString('en-US')}.${remCents}`;
}

export function formatBpsPercent(bps: number, infinite = false): string {
  if (infinite || bps < 0) return '∞';
  const whole = Math.floor(bps / 100);
  const frac = String(Math.abs(bps % 100)).padStart(2, '0');
  return `${whole}.${frac}%`;
}

export function computeDateRangeForPreset(days: number, tzOffsetMinutes: number, nowMs = Date.now()): {
  fromDate: string;
  toDate: string;
} {
  const localNow = new Date(nowMs + tzOffsetMinutes * 60_000);
  const toDate = localNow.toISOString().slice(0, 10);
  const fromMs = localNow.getTime() - Math.max(0, days - 1) * 86_400_000;
  const fromDate = new Date(fromMs).toISOString().slice(0, 10);
  return { fromDate, toDate };
}

export function formatTzOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(offsetMinutes) / 60);
  return `UTC${sign}${hours}`;
}

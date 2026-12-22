import { syncServerTime } from './serverClock';

export interface ApiEnvelope<T> {
  code: string;
  message: string;
  server_time_ms: number;
  request_id: string;
  data: T;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

export async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const serverHeader = res.headers.get('X-Server-Time-Ms');
  if (serverHeader) {
    syncServerTime(Number(serverHeader));
  }

  const env = (await res.json()) as ApiEnvelope<T>;
  if (env?.server_time_ms) {
    syncServerTime(env.server_time_ms);
  }
  if (!res.ok || env.code !== 'OK') {
    throw new ApiError(res.status, env?.code ?? 'HTTP_ERROR', env?.message ?? res.statusText);
  }
  return env.data;
}

export interface Operator {
  id: string; // Snowflake ID serialized as string
  username: string;
  display_name: string;
  status: string;
  is_super_admin: boolean;
  allowed_sites: string[];
  preferred_locale: string;
}

export interface MenuItem {
  id: string;
  parent_id: string;
  menu_code: string;
  perm_code: string;
  menu_type: string;
  title_i18n: Record<string, string>;
  route_path: string;
  sort_order: number;
}

export interface AuthSessionData {
  operator: Operator;
  perms: string[];
  menus: MenuItem[];
}

export function hasPerm(operator: Operator | null, perms: string[], permCode?: string): boolean {
  if (!operator) return false;
  if (!permCode) return true;
  if (operator.is_super_admin) return true;
  return perms.includes(permCode);
}

export interface Site {
  site_code: string;
  site_name_i18n: Record<string, string>;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  iana_timezone: string;
  calendar_type: string;
  languages: string[];
  default_language: string;
  settlement_mode: 'LOCAL_CURRENCY' | 'USD_BASE';
  is_enabled: boolean;
  version: number;
  updated_at: string;
}

export interface SitePolicy {
  id: string;
  site_code: string;
  purpose: string;
  version: number;
  is_active: boolean;
  config_json: Record<string, unknown>;
  effective_at: string;
  create_by: string;
  created_at: string;
}

export interface FxRateVersion {
  id: string;
  site_code: string;
  currency: string;
  version: number;
  buy_rate_micro: number;
  sell_rate_micro: number;
  fiat_payout_fee_minor: number;
  usdt_trc20_fee_micro_usd: number;
  usdt_bep20_fee_micro_usd: number;
  approval_id?: string;
  effective_at: string;
  create_by: string;
  created_at: string;
}

export interface ApprovalRecord {
  id: string;
  approval_no: string;
  site_code: string;
  action_type: string;
  target_order_id: string;
  amount_minor: number;
  currency: string;
  dest_hash: string;
  target_digest: string;
  auth_mode: string;
  maker_operator_id: string;
  checker_operator_id?: string;
  status: string;
  expires_at: string;
  consumed_at?: string;
}

export interface TreasurySeedResponse {
  site_code: string;
  site_reserve_micro_usd: number;
  rail: 'FIAT' | 'CRYPTO_USDT';
  rail_reserve_micro_usd: number;
}

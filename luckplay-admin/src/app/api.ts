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

const inFlightMutations = new Map<string, number>();
const recentCompletedMutations = new Map<string, number>();
const MUTATION_DEBOUNCE_MS = 450;

function isMutatingMethod(method?: string): boolean {
  const m = (method ?? 'GET').toUpperCase();
  return m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE';
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `adm-${crypto.randomUUID()}`;
  }
  return `adm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeHeaders(input?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  if (input instanceof Headers) {
    input.forEach((v, k) => {
      out[k] = v;
    });
  } else if (Array.isArray(input)) {
    for (const [k, v] of input) {
      out[k] = v;
    }
  } else {
    Object.assign(out, input);
  }
  return out;
}

export async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const isMutation =
    isMutatingMethod(method) &&
    !path.startsWith('/api/v1/admin/auth/login') &&
    !path.startsWith('/api/v1/admin/auth/logout');

  const bodySig = typeof init?.body === 'string' ? init.body : '';
  const flightKey = `${method}|${path}`;
  const dedupeSig = `${flightKey}|${bodySig}`;

  if (isMutation) {
    if (inFlightMutations.has(flightKey)) {
      throw new ApiError(409, 'DUPLICATE_SUBMIT_BLOCKED', '请求正在处理中，请勿重复点击提交');
    }
    const lastDone = recentCompletedMutations.get(dedupeSig);
    if (lastDone && Date.now() - lastDone < MUTATION_DEBOUNCE_MS) {
      throw new ApiError(409, 'DUPLICATE_SUBMIT_DEBOUNCED', '操作过于频繁，已自动拦截重复提交');
    }
    inFlightMutations.set(flightKey, Date.now());
  }

  const hdrs = normalizeHeaders(init?.headers);
  if (!hdrs['Content-Type'] && !hdrs['content-type']) {
    hdrs['Content-Type'] = 'application/json';
  }
  if (isMutation && !hdrs['Idempotency-Key'] && !hdrs['idempotency-key']) {
    hdrs['Idempotency-Key'] = generateIdempotencyKey();
  }

  try {
    const res = await fetch(path, {
      credentials: 'include',
      ...init,
      headers: hdrs,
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
    if (isMutation) {
      recentCompletedMutations.set(dedupeSig, Date.now());
    }
    return env.data;
  } finally {
    if (isMutation) {
      inFlightMutations.delete(flightKey);
    }
  }
}

export interface Operator {
  id: string; // Snowflake ID serialized as string
  username: string;
  display_name: string;
  status: string;
  is_super_admin: boolean;
  allowed_sites: string[];
  preferred_locale: string;
  last_login_at?: string; // ISO8601 UTC，未登录为 undefined（S10.1 管理员列表展示）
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
  maker_username?: string;
  maker_display_name?: string;
  maker_signed_at?: string;
  checker_operator_id?: string;
  checker_username?: string;
  checker_display_name?: string;
  checker_signed_at?: string;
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

export interface TreasuryRailSummary {
  rail: 'FIAT' | 'CRYPTO_USDT' | string;
  unencumbered_reserve_micro_usd: number;
  committed_liability_micro_usd: number;
  cover_bps: number;
  infinite: boolean;
  healthy: boolean;
}

export interface TreasurySiteBreakdown {
  site_code: string;
  total_reserve_micro_usd: number;
  fiat_reserve_micro_usd: number;
  crypto_usdt_reserve_micro_usd: number;
  total_cash_liability_micro_usd: number;
  reconcile_only: boolean;
  cover_bps: number;
  infinite: boolean;
  healthy: boolean;
}

export interface TreasurySummaryResponse {
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  buy_rate_micro: number;
  sell_rate_micro: number;
  unencumbered_reserve_micro_usd: number;
  total_cash_liability_micro_usd: number;
  eligible_kept_ceiling_micro_usd: number;
  locked_promo_ceiling_micro_usd: number;
  order_pre_reserved_micro_usd: number;
  inflight_payouts_micro_usd: number;
  hold_payables_micro_usd: number;
  unprocured_futures_exposure_micro_usd: number;
  reconcile_only: boolean;
  site_cover_bps: number;
  infinite: boolean;
  healthy: boolean;
  rails: TreasuryRailSummary[];
  platform_totals: {
    total_reserve_micro_usd: number;
    fiat_reserve_micro_usd: number;
    crypto_usdt_reserve_micro_usd: number;
    total_cash_liability_micro_usd: number;
    site_count: number;
    by_site: TreasurySiteBreakdown[];
  };
}

export async function adminUploadMedia(
  siteCode: string,
  bizTag: string,
  file: File,
  isManualPriority = true,
): Promise<PublicMediaRecord> {
  const fd = new FormData();
  fd.append('site_code', siteCode);
  fd.append('biz_tag', bizTag);
  fd.append('is_manual_priority', isManualPriority ? '1' : '0');
  fd.append('file', file);

  const res = await fetch('/api/v1/admin/media/upload', {
    method: 'POST',
    credentials: 'include',
    body: fd,
  });
  const serverHeader = res.headers.get('X-Server-Time-Ms');
  if (serverHeader) {
    syncServerTime(Number(serverHeader));
  }
  const env = (await res.json()) as ApiEnvelope<PublicMediaRecord>;
  if (env?.server_time_ms) {
    syncServerTime(env.server_time_ms);
  }
  if (!res.ok || env.code !== 'OK') {
    throw new ApiError(res.status, env?.code ?? 'HTTP_ERROR', env?.message ?? res.statusText);
  }
  return env.data;
}

export interface PublicMediaRecord {
  id: string;
  owner_site_code: string;
  media_type: 'IMAGE' | 'VIDEO' | 'ICON' | 'DOCUMENT';
  biz_tag: string;
  storage_key: string;
  mime_type: string;
  byte_size: number;
  sha256: string;
  status: 'PENDING' | 'ACTIVE' | 'DISABLED';
  expires_at?: string;
  preview_url: string;
  public_url?: string;
}

export interface CatalogIP {
  id: string;
  ip_code: string;
  name_en: string;
  name_i18n: Record<string, string>;
  icon_key: string;
  icon_url: string;
  default_back_image_key: string;
  default_back_image_url: string;
  sort_order: number;
  is_active: boolean;
}

export type SKUType =
  | 'RAW_CARD'
  | 'GRADED_CARD'
  | 'STANDARD_CARD'
  | 'SEALED_PACK'
  | 'SEALED_BOX'
  | 'SEALED_CASE';

export interface SKUSitePrice {
  sku_id: string;
  site_code: string;
  currency: string;
  approved_fmv_minor: number;
  approved_fmv_micro_usd: number;
  pricing_status: 'APPROVED' | 'UNRESOLVED';
  effective_status: 'APPROVED' | 'UNRESOLVED';
  valid_until: string;
  valuation_version: number;
}

export interface CatalogSKU {
  id: string;
  sku_code: string;
  public_id: string;
  owner_site_code: string;
  ip_id: string;
  ip_code: string;
  sku_type: SKUType;
  delivery_mode: 'FIXED' | 'RANDOM';
  print_lang: string;
  display_name: string;
  display_name_i18n: Record<string, string>;
  front_image_key: string;
  front_image_url: string;
  back_image_key: string;
  back_image_url: string;
  card_render_mode: 'AUTO_SLAB' | 'DIRECT_PHOTO';
  set_code: string | null;
  card_no: string | null;
  grade_entity: string | null;
  grade_score: number | null;
  grade_label: string | null;
  pricing_mode: 'MANUAL_APPROVED' | 'ORACLE_SYNC';
  base_fmv_micro_usd: number;
  shipping_billing_mode: 'SLOT_BOX' | 'PER_PIECE';
  slot_units: number;
  disabled_for_gacha: boolean;
  attributes_json: Record<string, unknown>;
  revision: number;
  site_price?: SKUSitePrice;
  effective_pricing_status: 'APPROVED' | 'UNRESOLVED';
}

export type SupplySource = 'IN_VAULT' | 'PREORDER_QUOTA';

export interface SiteWarehouse {
  site_code: string;
  warehouse_id: string;
  is_default: boolean;
  priority: number;
  is_enabled: boolean;
}

export interface Warehouse {
  id: string;
  warehouse_code: string;
  warehouse_name: string;
  country_code: string;
  iana_timezone: string;
  is_enabled: boolean;
  mapped_sites?: SiteWarehouse[];
}

export interface WarehouseBin {
  id: string;
  warehouse_id: string;
  bin_code: string;
  zone_label: string;
  description: string;
  is_enabled: boolean;
  active_lot_count: number;
}

export interface SKUSupplyState {
  warehouse_id: string;
  sku_id: string;
  selected_source: SupplySource | null;
  active_quota_revision: number;
  latest_quota_revision: number;
  version: number;
  update_by: string;
  updated_at: string;
}

export interface SupplyLedger {
  warehouse_id: string;
  sku_id: string;
  physical_on_hand: number;
  unallocated: number;
  pool_allocated_available: number;
  order_pre_reserved: number;
  granted_shippable: number;
  locked_in_transfer_or_ship: number;
  version: number;
}

export interface FuturesQuotaLedger {
  warehouse_id: string;
  sku_id: string;
  supply_revision: number;
  intake_ref: string;
  idempotency_key: string;
  quota_total: number;
  quota_reserved: number;
  quota_granted: number;
  quota_fulfilled: number;
  quota_available: number;
  budget_currency: string;
  max_budget_minor: number;
  budget_precision: number;
  status: 'ACTIVE' | 'CLOSED';
}

export interface StockLot {
  id: string;
  warehouse_id: string;
  sku_id: string;
  bin_id: string;
  bin_code?: string;
  sku_code?: string;
  sku_display_name?: string;
  grade_entity?: string | null;
  cert_number?: string | null;
  intake_ref: string;
  idempotency_key: string;
  unit_seq: number;
  cost_currency: string;
  unit_cost_minor: number;
  cost_precision: number;
  allocated_vault_item_id?: string | null;
  status: string;
  created_at: string;
}

export interface SKUInventorySummary {
  sku_id: string;
  sku_code: string;
  owner_site_code: string;
  ip_code: string;
  sku_type: SKUType;
  display_name: string;
  grade_entity?: string | null;
  grade_score?: number | null;
  grade_label?: string | null;
  state: SKUSupplyState;
  ledger: SupplyLedger;
  quotas: FuturesQuotaLedger[];
  pool_publish_ready: boolean;
  pool_publish_block_reason?: string;
}

export interface IntakeReceipt {
  mode: 'SPOT' | 'PREORDER_QUOTA';
  replayed: boolean;
  warehouse_id: string;
  sku_id: string;
  intake_ref: string;
  idempotency_key: string;
  qty: number;
  allocated_to_pool_qty?: number;
  state: SKUSupplyState;
  ledger?: SupplyLedger;
  quota?: FuturesQuotaLedger;
  lots?: StockLot[];
}

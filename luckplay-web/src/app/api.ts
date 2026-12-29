import { resolveInitialLocale, t, type WebLocale } from '../i18n';
import { serverNowMs, syncServerTime, syncServerTimeFromResponse } from './serverClock';

export interface ApiEnvelope<T> {
  reason?: string;
  code: string;
  message: string;
  server_time_ms: number;
  request_id?: string;
  data: T;
}

export interface PublicTopupChannel {
  channel_code: string;
  rail: 'FIAT' | 'CRYPTO_USDT';
  wire_currency: string;
  min_credit_minor: number;
  max_credit_minor: number;
}

export interface PublicCashoutChannel {
  channel_code: string;
  rail: 'FIAT' | 'CRYPTO_USDT';
  network?: string;
  min_payout_minor: number;
  max_payout_minor: number;
}

export interface SiteBootstrap {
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
  purposes_open: Record<string, boolean>;
  topup_channels: PublicTopupChannel[];
  cashout_channels?: PublicCashoutChannel[];
}

export interface PlayerUser {
  id: string;
  public_uid: string;
  site_code: string;
  home_currency: string;
  account_mode: string;
  is_frozen: boolean;
  first_deposit_completed: boolean;
  active_primary_rail?: string;
}

export interface VerifyOTPData {
  user: PlayerUser;
  is_new_user: boolean;
  session_id: string;
  client_type: string;
  session_sign_key: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  iana_timezone: string;
}

export interface AuthMeData {
  user: PlayerUser;
  session: {
    id: string;
    client_type: string;
    auth_transport: string;
    idle_expires_at: string;
    absolute_expires_at: string;
  };
  iana_timezone: string;
}

export interface WalletSummary {
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  playable_balance_minor: number;
  first_deposit_completed: boolean;
  active_primary_rail: string;
}

export interface PaymentAttempt {
  id: string;
  attempt_no: string;
  site_code: string;
  purpose: string;
  rail: string;
  channel_code: string;
  provider_code: string;
  provider_order_no: string;
  fx_rate_snapshot_id?: string;
  wire_currency: string;
  wire_amount_minor: number;
  credit_currency: string;
  credit_amount_minor: number;
  frozen_micro_usd: number;
  status: string;
  cashier_url: string;
  pay_expires_at: string;
  paid_at?: string;
  settled_at?: string;
  failure_reason?: string;
  created_at: string;
}

export interface TierSummary {
  tier_code: string;
  label: string;
  color?: string;
  sort_order: number;
  weight: number;
  item_count: number;
}

export interface PublicPackSummary {
  id: string;
  pack_code: string;
  ip_code: string;
  pack_mode: 'VENDING' | 'ORIPA';
  display_name: string;
  display_name_i18n: Record<string, string>;
  tag_label: string;
  unbox_container_type: 'FOIL_POUCH' | 'MYSTERY_BOX' | 'TREASURE_CRATE' | 'ENVELOPE';
  template_code: string;
  cover_image_url: string;
  cover_config_json: {
    showTitleOnCover?: boolean;
    lightInk?: boolean;
    layers?: Array<{
      skuId?: string;
      img: string;
      x: number;
      y: number;
      scale?: number;
      rot?: number;
      z?: number;
    }>;
  };
  site_code: string;
  currency: string;
  local_price_minor: number;
  sort_order: number;
  active_version_no: number;
  pool_hash: string;
  tiers: TierSummary[];
  published_at?: string;
}

export interface PublicSKU {
  id: string;
  public_id: string;
  sku_code: string;
  ip_code: string;
  sku_type: 'RAW_CARD' | 'GRADED_CARD' | 'STANDARD_CARD' | 'SEALED_PACK' | 'SEALED_BOX' | 'SEALED_CASE';
  delivery_mode: 'FIXED' | 'RANDOM';
  print_lang: string;
  display_name: string;
  display_name_i18n: Record<string, string>;
  front_image_url: string;
  back_image_url: string;
  card_render_mode: 'AUTO_SLAB' | 'DIRECT_PHOTO';
  set_code?: string;
  card_no?: string;
  grade_entity?: string;
  grade_score?: number;
  grade_label?: string;
  attributes_json?: Record<string, unknown>;
}

export interface PublicPoolItem {
  tier_code: string;
  weight: number;
  ticket_start: number;
  ticket_end: number;
  fmv_minor: number;
  fmv_currency: string;
  sku: PublicSKU;
}

export interface PublicPackDetail {
  pack: PublicPackSummary;
  total_weight: number;
  items: PublicPoolItem[];
}

export interface VaultItemSnapshot {
  delivery_mode: 'FIXED' | 'RANDOM';
  card_render_mode: 'AUTO_SLAB' | 'DIRECT_PHOTO';
  front_image_url: string;
  back_image_url: string;
  shipping_billing_mode: 'SLOT_BOX' | 'PER_PIECE';
  slot_units: number;
  print_lang?: string;
  set_code?: string;
  card_no?: string;
  grade_entity?: string;
  grade_score?: number;
  grade_label?: string;
  attributes?: Record<string, unknown>;
}

export interface VaultItemDTO {
  id: string;
  item_no: string;
  site_code: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  ip_code: string;
  sku_type: PublicSKU['sku_type'];
  source_draw_id: string;
  source_pool_version_id: string;
  tier_code: string;
  ticket_no: number;
  draw_nonce: number;
  supply_source: 'IN_VAULT' | 'PREORDER_QUOTA';
  status: string;
  origin_lineage: 'PAID' | 'FREE_POST_TOPUP' | 'FREE_LOCKED';
  release_unlocked: boolean;
  ship_deadline_at: string;
  ship_expired: boolean;
  currency: string;
  frozen_fmv_minor: number;
  compiled_max_cash_minor: number;
  compiled_max_credit_minor: number;
  snapshot: VaultItemSnapshot;
  created_at: string;
}

export interface DrawOrderDTO {
  id: string;
  order_no: string;
  site_code: string;
  pack_id: string;
  pack_code: string;
  pack_display_name: string;
  pool_version_id: string;
  pool_version_no: number;
  pool_hash: string;
  fairness_seed_id: string;
  quantity: number;
  currency: string;
  unit_price_minor: number;
  total_price_minor: number;
  server_seed_hash: string;
  client_seed: string;
  nonce_start: number;
  algo_id: string;
  created_at: string;
}

export interface DrawReceipt {
  order: DrawOrderDTO;
  items: VaultItemDTO[];
  wallet_playable_balance_minor: number;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  replayed: boolean;
}

export interface SeedSummaryDTO {
  id: string;
  server_seed_hash: string;
  server_seed_plain?: string;
  client_seed: string;
  next_nonce: number;
  status: 'ACTIVE' | 'REVEALED';
  revealed_at?: string;
  created_at: string;
}

export interface SeedsResponse {
  algo_id: string;
  active: SeedSummaryDTO;
  history: SeedSummaryDTO[];
}

export interface RotateSeedResponse {
  algo_id: string;
  revealed: SeedSummaryDTO;
  active: SeedSummaryDTO;
}

export interface DrawFairnessDTO {
  draw_id: string;
  order_no: string;
  pack_id: string;
  pack_code: string;
  pack_display_name: string;
  algo_id: string;
  fairness_seed_id: string;
  seed_status: 'ACTIVE' | 'REVEALED';
  server_seed_hash: string;
  server_seed_plain?: string;
  client_seed: string;
  nonce_start: number;
  quantity: number;
  pool_version_id: string;
  pool_version_no: number;
  pool_hash: string;
  total_weight: number;
  pool_items: Array<{
    sku_id: string;
    sku_code: string;
    sku_name: string;
    tier_code: string;
    weight: number;
    ticket_start: number;
    ticket_end: number;
  }>;
  hits: Array<{
    front_image_url?: string;
    frozen_fmv_minor: number;
    currency: string;
    vault_item_id: string;
    item_no: string;
    draw_nonce: number;
    ticket_no: number;
    tier_code: string;
    sku_id: string;
    sku_code: string;
    sku_name: string;
  }>;
  created_at: string;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string, readonly translated = false) {
    super(message || code);
    this.status = status;
    this.code = code || 'INTERNAL_ERROR';
  }
}

const DEVICE_ID_KEY = 'luckplay_device_id';
const SIGN_KEY_SESSION_STORAGE = 'luckplay_ephemeral_sign_key';

// Per-session write-signing key: kept in memory (and tab-scoped sessionStorage to survive same-tab return from Mock Cashier),
// wiped completely on logout or account switch. Never stored in localStorage.
let memorySignKey: string | null = null;

export function setSessionSignKey(keyHex: string | null): void {
  memorySignKey = keyHex ? keyHex.trim() : null;
  try {
    if (memorySignKey) {
      sessionStorage.setItem(SIGN_KEY_SESSION_STORAGE, memorySignKey);
    } else {
      sessionStorage.removeItem(SIGN_KEY_SESSION_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

export function getSessionSignKey(): string | null {
  if (memorySignKey) return memorySignKey;
  try {
    const restored = sessionStorage.getItem(SIGN_KEY_SESSION_STORAGE);
    if (restored) {
      memorySignKey = restored;
      return restored;
    }
  } catch {
    // ignore
  }
  return null;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const fresh = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `dev-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(DEVICE_ID_KEY, fresh);
    return fresh;
  } catch {
    return `dev-${Date.now()}`;
  }
}

export function generateNonce(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `n-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function bytesToHex(buf: ArrayBuffer): string {
  const arr = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function computeWriteSignature(
  signKey: string,
  method: string,
  path: string,
  tsMs: string,
  nonce: string,
  rawBody: string | Uint8Array,
): Promise<string> {
  const enc = new TextEncoder();
  const bodyBytes = typeof rawBody === 'string' ? enc.encode(rawBody) : rawBody;
  const bodyHashBuf = await crypto.subtle.digest('SHA-256', bodyBytes as BufferSource);
  const bodyHex = bytesToHex(bodyHashBuf);
  const canonical = `${method.toUpperCase()}\n${path}\n${tsMs}\n${nonce}\n${bodyHex}`;

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(signKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(canonical));
  return bytesToHex(sigBuf);
}

// Local dev fallback site header (in prod Zone 1 Nginx overwrites X-Site-Country).
export function getActiveSiteHeader(): string {
  const envSite = (import.meta.env.VITE_SITE_COUNTRY as string | undefined)?.trim();
  return (envSite || 'TH').toUpperCase();
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signed?: boolean;
  silentAuth?: boolean;
}

const AUTH_REQUIRED_CODES = new Set([
  'SIGN_KEY_MISSING',
  'AUTH_REQUIRED',
  'UNAUTHORIZED',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'SESSION_NOT_FOUND',
  'INVALID_SIGNATURE',
  'SIGNATURE_INVALID',
  'SIGNATURE_MISSING',
]);

function isSilentAuthProbe(pathWithQuery: string, silentAuth?: boolean): boolean {
  if (silentAuth) return true;
  const pure = pathWithQuery.split('?')[0];
  return (
    pure === '/api/v1/auth/me' ||
    pure.startsWith('/api/v1/auth/otp/')
  );
}

let requestLocale = resolveInitialLocale();
export function setRequestLocale(locale: WebLocale) { requestLocale = locale; }

const translatedReasons = new Set([
  'INTERNAL_ERROR',
  'UNAUTHORIZED',
  'RATE_LIMITED',
  'OVERLOADED',
  'ACCOUNT_FROZEN',
  'OTP_INVALID',
  'OTP_EXPIRED',
  'OTP_MAX_ATTEMPTS',
  'PHONE_VERIFICATION_REQUIRED',
  'INSUFFICIENT_BALANCE',
  'PAYOUT_BELOW_MINIMUM',
  'PAYOUT_ABOVE_MAXIMUM',
  'PAYOUT_FEE_TOO_HIGH',
  'CASHOUT_SPLIT_UNSATISFIABLE',
  'FIRST_DEPOSIT_REQUIRED',
  'FREE_LOCKED_CASHOUT_DENIED',
  'CASHOUT_QUOTE_EXPIRED',
  'DUPLICATE_PAYOUT_DESTINATION',
  'PAYOUT_ACCOUNT_LIMIT_REACHED',
  'ACCOUNT_INFLIGHT',
  'BAD_REQUEST',
  'SHIPPING_ZONE_UNAVAILABLE',
]);

// Only the translated error envelope may supply player copy. Legacy/proxy messages are discarded.
export function publicApiError(status: number, code: string, env: Pick<ApiEnvelope<unknown>, 'reason' | 'message'> | null): ApiError {
  const translated = !!env && translatedReasons.has(env.reason ?? '') && typeof env.message === 'string' && !!env.message.trim();
  const fallback = status === 401 ? 'msg.authRequired' : status === 429 ? 'msg.rateLimited' : 'msg.operationFailed';
  return new ApiError(status, code, translated ? env!.message : t(requestLocale, fallback), translated);
}

function emitAuthRequired(code: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('luckplay:auth-required', { detail: { code } }));
  }
}

export async function apiRequest<T>(pathWithQuery: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
  const headers: Record<string, string> = {
    'X-Site-Country': getActiveSiteHeader(),
    'X-Player-Locale': requestLocale,
    ...(opts.headers ?? {}),
  };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (opts.signed) {
    const signKey = getSessionSignKey();
    if (!signKey) {
      if (!isSilentAuthProbe(pathWithQuery, opts.silentAuth)) {
        emitAuthRequired('SIGN_KEY_MISSING');
      }
      throw new ApiError(401, 'SIGN_KEY_MISSING', '登录状态已失效，请重新登录');
    }
    const tsMs = String(serverNowMs());
    const nonce = generateNonce();
    const deviceId = getOrCreateDeviceId();
    const purePath = pathWithQuery.split('?')[0];
    const sig = await computeWriteSignature(signKey, method, purePath, tsMs, nonce, rawBody);
    headers['X-Timestamp-Ms'] = tsMs;
    headers['X-Nonce'] = nonce;
    headers['X-Device-Id'] = deviceId;
    headers['X-Signature'] = sig;
  }

  let res: Response;
  try {
    res = await fetch(pathWithQuery, {
      method,
      credentials: 'include',
      headers,
      body: opts.body !== undefined ? rawBody : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'NETWORK_ERROR');
  }

  syncServerTimeFromResponse(res);

  let env: ApiEnvelope<T> | null = null;
  try {
    env = (await res.json()) as ApiEnvelope<T>;
  } catch {
    env = null;
  }

  if (env && typeof env.server_time_ms === 'number' && env.server_time_ms > 0) {
    syncServerTime(env.server_time_ms);
  }

  if (!res.ok || !env || env.code !== 'OK') {
    const errCode = env?.code ?? (res.status === 401 ? 'AUTH_REQUIRED' : 'HTTP_ERROR');
    const failure = publicApiError(res.status, errCode, env);
    if (
      res.status === 403 &&
      (errCode === 'PHONE_VERIFICATION_REQUIRED' || errCode === 'PHONE_REAUTH_REQUIRED') &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('luckplay:phone-verify-required', { detail: { code: errCode, message: failure.message } }));
    } else if (
      (res.status === 401 || AUTH_REQUIRED_CODES.has(errCode.toUpperCase())) &&
      !isSilentAuthProbe(pathWithQuery, opts.silentAuth)
    ) {
      emitAuthRequired(errCode);
    }
    throw failure;
  }

  return env.data;
}

// Pure integer-to-decimal formatter (ZERO float division; Architecture T0-2).
export function formatMinorAmount(minor: number, decimals: number, symbol: string, currency: string): string {
  const neg = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  const raw = String(abs);
  let formatted: string;
  if (decimals <= 0) {
    formatted = raw.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  } else {
    const padded = raw.padStart(decimals + 1, '0');
    const intPart = padded.slice(0, padded.length - decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const fracPart = padded.slice(padded.length - decimals);
    formatted = `${intPart}.${fracPart}`;
  }
  const prefix = symbol ? `${symbol}` : `${currency} `;
  return `${neg ? '-' : ''}${prefix}${formatted}`;
}

// Parses user decimal input string (e.g. "350.50") to exact integer minor units (ZERO float arithmetic).
export function parseMajorToMinor(input: string, decimals: number): number | null {
  const cleaned = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    return null;
  }
  const [intStr, fracStr = ''] = cleaned.split('.');
  if (fracStr.length > decimals) {
    return null;
  }
  const paddedFrac = fracStr.padEnd(decimals, '0');
  const combined = `${intStr}${paddedFrac}`;
  const value = Number(combined);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

export interface VaultListItemDTO {
  id: string;
  item_no: string;
  site_code: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  ip_code: string;
  sku_type: PublicSKU['sku_type'];
  source_draw_id: string;
  tier_code: string;
  ticket_no: number;
  draw_nonce: number;
  status:
    | 'KEPT'
    | 'SOLD_BACK'
    | 'CASHOUT_LOCKED'
    | 'CASHOUT_COMPLETED'
    | 'SHIP_PAYMENT_PENDING'
    | 'SHIP_LOCKED'
    | 'SHIPPED_OUT'
    | 'SHORTAGE_COMPENSATED';
  origin_lineage: 'PAID' | 'FREE_POST_TOPUP' | 'FREE_LOCKED';
  release_unlocked: boolean;
  ship_deadline_at: string;
  ship_expired: boolean;
  can_sellback: boolean;
  can_cashout: boolean;
  can_ship: boolean;
  currency: string;
  frozen_fmv_minor: number;
  compiled_max_cash_minor: number;
  compiled_max_credit_minor: number;
  item_snapshot: VaultItemSnapshot;
  disposed_ref?: string;
  disposed_at?: string;
  created_at: string;
}

export interface VaultSummaryDTO {
  kept_count: number;
  kept_total_fmv_minor: number;
  kept_total_credit_minor: number;
  currency: string;
  display_decimals: number;
  display_symbol: string;
}

export interface VaultListResponse {
  items: VaultListItemDTO[];
  summary: VaultSummaryDTO;
  next_cursor?: string;
  has_more: boolean;
}

export interface SellbackOrderDTO {
  id: string;
  order_no: string;
  site_code: string;
  item_count: number;
  currency: string;
  total_fmv_minor: number;
  total_credit_minor: number;
  cover_sku_name: string;
  cover_front_image_url: string;
  created_at: string;
}

export interface SellbackOrderItemDTO {
  id: string;
  vault_item_id: string;
  item_no: string;
  sku_id: string;
  sku_name: string;
  ip_code: string;
  sku_type: VaultItemDTO['sku_type'];
  tier_code: string;
  origin_lineage: VaultItemDTO['origin_lineage'];
  currency: string;
  frozen_fmv_minor: number;
  credit_minor: number;
  item_snapshot: VaultItemSnapshot;
  created_at: string;
}

export interface SellbackReceiptDTO {
  order: SellbackOrderDTO;
  playable_balance_minor: number;
  sold_vault_item_ids: string[];
  released_physical_count: number;
  released_preorder_count: number;
  expired_no_release_count: number;
}

export interface SellbackItemsPageDTO {
  order: SellbackOrderDTO;
  items: SellbackOrderItemDTO[];
  next_cursor?: string;
  has_more: boolean;
}

export interface TopupOrderRowDTO {
  id: string;
  attempt_no: string;
  site_code: string;
  rail: string;
  channel_code: string;
  wire_currency: string;
  wire_amount_minor: number;
  credit_currency: string;
  credit_amount_minor: number;
  fee_minor: number;
  status: string;
  pay_expires_at: string;
  settled_at?: string;
  created_at: string;
}

export interface PullOrderRowDTO {
  id: string;
  order_no: string;
  site_code: string;
  pack_id: string;
  pack_code: string;
  pack_display_name: string;
  pool_version_no: number;
  pool_hash: string;
  quantity: number;
  currency: string;
  unit_price_minor: number;
  total_price_minor: number;
  granted_lineage: string;
  server_seed_hash: string;
  client_seed: string;
  nonce_start: number;
  created_at: string;
}

export interface OrdersListResponse<T = unknown> {
  tab: string;
  slot_status?: string;
  items: T[];
  next_cursor?: string;
  has_more: boolean;
}

export interface PublicBannerDTO {
  id: string;
  site_code: string;
  title: string;
  title_i18n: Record<string, string>;
  subtitle_i18n: Record<string, string>;
  image_url: string;
  link_type: 'NONE' | 'PACK' | 'CASHIER' | 'ROUTE' | 'EXTERNAL';
  link_target: string;
  sort_order: number;
}

export interface PublicPullFeedDTO {
  id: string;
  site_code: string;
  masked_player_uid: string;
  pack_id: string;
  pack_name: string;
  sku_id: string;
  sku_name: string;
  ip_code: string;
  sku_type: VaultItemDTO['sku_type'];
  card_render_mode: 'AUTO_SLAB' | 'DIRECT_PHOTO' | 'PLAIN_RAW';
  front_image_url: string;
  display_meta: {
    delivery_mode?: 'FIXED' | 'RANDOM';
    card_render_mode?: 'AUTO_SLAB' | 'DIRECT_PHOTO';
    grade_entity?: string;
    grade_score?: number;
    grade_label?: string;
    attributes?: Record<string, unknown>;
  };
  tier_code: string;
  currency: string;
  fmv_minor: number;
  pulled_at: string;
}

export interface LobbyHighlightsDTO {
  site_code: string;
  top_hits_24h: PublicPullFeedDTO[];
  live_pulls: PublicPullFeedDTO[];
  latest_id?: string;
  server_time_utc: string;
}

export const webApi = {
  getSiteBootstrap: () => apiRequest<SiteBootstrap>('/api/v1/public/site-bootstrap'),

  requestOTP: (email: string, locale: string, captchaToken: string) =>
    apiRequest<{ site_code: string; provider: string; expires_in_sec: number; cooldown_sec: number }>(
      '/api/v1/auth/otp/request',
      {
        method: 'POST',
        body: { email, locale },
        headers: captchaToken ? { 'X-Captcha-Response': captchaToken } : {},
      },
    ),

  verifyOTP: (email: string, code: string) =>
    apiRequest<VerifyOTPData>('/api/v1/auth/otp/verify', {
      method: 'POST',
      body: { email, code, client_type: 'WEB', device_id: getOrCreateDeviceId() },
    }),

  getMe: () => apiRequest<AuthMeData>('/api/v1/auth/me'),

  logout: () => apiRequest<{ logged_out: boolean }>('/api/v1/auth/logout', { method: 'POST', signed: true }),

  logoutAll: () => apiRequest<{ logged_out_all: boolean }>('/api/v1/auth/logout-all', { method: 'POST', signed: true }),

  getWalletSummary: () => apiRequest<WalletSummary>('/api/v1/wallet/summary'),

  listTopups: (cursorId?: string, limit = 20) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursorId) qs.set('cursor_id', cursorId);
    return apiRequest<{ items: PaymentAttempt[]; next_cursor: string }>(`/api/v1/wallet/topups?${qs.toString()}`);
  },

  quoteTopup: (channelCode: string, creditAmountMinor: number, voucherId?: string) =>
    apiRequest<TopupQuoteResultDTO>('/api/v1/cashier/topups/quote', {
      method: 'POST',
      signed: true,
      body: {
        channel_code: channelCode,
        credit_amount_minor: creditAmountMinor,
        ...(voucherId ? { voucher_id: voucherId } : {}),
      },
    }),

  createTopup: (channelCode: string, creditAmountMinor: number, idempotencyKey: string, voucherId?: string) =>
    apiRequest<PaymentAttempt>('/api/v1/cashier/topups', {
      method: 'POST',
      signed: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {
        channel_code: channelCode,
        credit_amount_minor: creditAmountMinor,
        ...(voucherId ? { voucher_id: voucherId } : {}),
      },
    }),

  listPublicPacks: (ipCode?: string) => {
    const qs = ipCode ? `?ip_code=${encodeURIComponent(ipCode)}` : '';
    return apiRequest<{ items: PublicPackSummary[] }>(`/api/v1/packs${qs}`);
  },

  getPublicPack: (packId: string) => apiRequest<PublicPackDetail>(`/api/v1/packs/${encodeURIComponent(packId)}`),

  drawPack: (
    packId: string,
    payload: { expected_pool_version: number; expected_unit_price_minor: number; quantity: number },
    idempotencyKey: string,
  ) =>
    apiRequest<DrawReceipt>(`/api/v1/packs/${encodeURIComponent(packId)}/draw`, {
      method: 'POST',
      signed: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  getDrawFairness: (drawId: string) =>
    apiRequest<DrawFairnessDTO>(`/api/v1/draws/${encodeURIComponent(drawId)}/fairness`),

  getFairnessSeeds: () => apiRequest<SeedsResponse>('/api/v1/fairness/seeds'),

  updateClientSeed: (clientSeed: string) =>
    apiRequest<SeedSummaryDTO>('/api/v1/fairness/client-seed', {
      method: 'PUT',
      signed: true,
      body: { client_seed: clientSeed },
    }),

  rotateFairnessSeed: (expectedSeedId: string) =>
    apiRequest<RotateSeedResponse>('/api/v1/fairness/rotate-seed', {
      method: 'POST',
      signed: true,
      body: { expected_seed_id: expectedSeedId },
    }),

  listVaultItems: (params?: {
    status?: string;
    ip_code?: string;
    sku_type?: string;
    tier_code?: string;
    q?: string;
    sort?: 'newest' | 'fmv_desc' | 'fmv_asc';
    cursor?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.ip_code) qs.set('ip_code', params.ip_code);
    if (params?.sku_type) qs.set('sku_type', params.sku_type);
    if (params?.tier_code) qs.set('tier_code', params.tier_code);
    if (params?.q) qs.set('q', params.q);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<VaultListResponse>(`/api/v1/vault/items${suffix}`);
  },

  sellBackItems: (vaultItemIds: string[], expectedTotalCreditMinor: number, idempotencyKey: string) =>
    apiRequest<SellbackReceiptDTO>('/api/v1/vault/sell-back', {
      method: 'POST',
      signed: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {
        vault_item_ids: vaultItemIds,
        expected_total_credit_minor: expectedTotalCreditMinor,
      },
    }),

  listOrdersByTab: <T = unknown>(tab: 'buyback' | 'cashout' | 'top-up' | 'shipping' | 'pulls', cursor?: string, limit = 20) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursor) qs.set('cursor', cursor);
    return apiRequest<OrdersListResponse<T>>(`/api/v1/orders/${tab}?${qs.toString()}`);
  },

  listSellbackOrderItems: (orderId: string, cursor?: string, limit = 24) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursor) qs.set('cursor', cursor);
    return apiRequest<SellbackItemsPageDTO>(`/api/v1/orders/buyback/${encodeURIComponent(orderId)}/items?${qs.toString()}`);
  },

  listPublicBanners: () => apiRequest<{ site_code: string; items: PublicBannerDTO[] }>('/api/v1/public/cms/banners'),

  getLobbyHighlights: (afterId?: string) => {
    const qs = afterId ? `?after_id=${encodeURIComponent(afterId)}` : '';
    return apiRequest<LobbyHighlightsDTO>(`/api/v1/public/lobby/highlights${qs}`);
  },

  // S4.1 Payout Accounts & Cashout Quote
  listPayoutAccounts: () => apiRequest<{ items: PayoutAccountDTO[] }>('/api/v1/account/payout-accounts'),

  bindPayoutAccount: (payload: {
    rail: 'FIAT' | 'CRYPTO_USDT';
    channel_code: string;
    bank_code?: string;
    network?: string;
    account_target: string;
    set_default?: boolean;
  }) =>
    apiRequest<PayoutAccountDTO>('/api/v1/account/payout-accounts', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  setDefaultPayoutAccount: (accountId: string) =>
    apiRequest<PayoutAccountDTO>(`/api/v1/account/payout-accounts/${encodeURIComponent(accountId)}/default`, {
      method: 'PUT',
      signed: true,
      body: {},
    }),

  disablePayoutAccount: (accountId: string) =>
    apiRequest<{ disabled: boolean; account_id: string }>(
      `/api/v1/account/payout-accounts/${encodeURIComponent(accountId)}`,
      { method: 'DELETE', signed: true },
    ),

  createCashoutQuote: (payload: {
    vault_item_ids: string[];
    primary_account_id?: string;
    overflow_account_id?: string;
  }) =>
    apiRequest<CashoutQuoteDTO>('/api/v1/cashout/quote', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  // S4.2 Cashout Order Create, List, Detail & Cancel
  createCashoutOrder: (
    payload: {
      quote_id: string;
      quote_digest: string;
      expected_gross_minor: number;
      expected_total_fee_minor: number;
      expected_total_net_minor: number;
    },
    idempotencyKey: string,
  ) =>
    apiRequest<BuybackOrderDTO>('/api/v1/cashout/orders', {
      method: 'POST',
      signed: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  listCashoutOrders: (cursor?: string, limit = 20) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursor) qs.set('cursor', cursor);
    return apiRequest<{ items: BuybackOrderDTO[]; next_cursor?: string; has_more: boolean }>(
      `/api/v1/orders/cashout?${qs.toString()}`,
    );
  },

  getCashoutOrderDetail: (orderId: string) =>
    apiRequest<BuybackOrderDTO>(`/api/v1/orders/cashout/${encodeURIComponent(orderId)}`),

  cancelCashoutOrder: (orderId: string, reason?: string) =>
    apiRequest<BuybackOrderDTO>(`/api/v1/cashout/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      signed: true,
      body: reason ? { reason } : {},
    }),

  // S4.3 Player confirm destination change on FAILED_CONFIRMED leg
  confirmLegChangeDest: (
    orderId: string,
    legId: string,
    payload: { new_account_id: string; expected_new_fee_minor?: number; expected_new_net_minor?: number },
  ) =>
    apiRequest<ChangeDestPreviewDTO>(
      `/api/v1/cashout/orders/${encodeURIComponent(orderId)}/legs/${encodeURIComponent(legId)}/confirm-change-dest`,
      {
        method: 'POST',
        signed: true,
        body: payload,
      },
    ),

  // S5.1 Zero-PII Address Book
  listAddresses: () => apiRequest<{ addresses: PlayerAddressDTO[] }>('/api/v1/account/addresses'),

  createAddress: (payload: UpsertAddressPayload) =>
    apiRequest<PlayerAddressDTO>('/api/v1/account/addresses', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  updateAddress: (id: string, payload: UpsertAddressPayload) =>
    apiRequest<PlayerAddressDTO>(`/api/v1/account/addresses/${encodeURIComponent(id)}`, {
      method: 'PUT',
      signed: true,
      body: payload,
    }),

  deleteAddress: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/v1/account/addresses/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      signed: true,
    }),

  // S5.2 Shipping Fee Quote & S5.3 Parcel Checkout
  quoteShipping: (payload: { vault_item_ids: string[]; address_id: string; voucher_id?: string }) =>
    apiRequest<ShippingQuoteDTO>('/api/v1/shipping/quote', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  createShipmentParcel: (
    payload: {
      vault_item_ids: string[];
      address_id: string;
      expected_quote_digest: string;
      voucher_id?: string;
      channel_code?: string;
      zero_fee_confirmed?: boolean;
    },
    idempotencyKey: string,
  ) =>
    apiRequest<CreateParcelResponseDTO>('/api/v1/shipping/parcels', {
      method: 'POST',
      signed: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  // Public IP dictionary (active IPs sorted by sort_order)
  listPublicIPs: () => apiRequest<{ items: PublicIPDTO[] }>('/api/v1/public/ips'),

  // S7.1 Marketing Rewards Hub, Weekly Check-in, Vouchers & Redeem Codes
  getPublicRewardsHub: (siteCode?: string) => {
    const qs = siteCode ? `?site_code=${encodeURIComponent(siteCode)}` : '';
    return apiRequest<PlayerRewardsHubDTO>(`/api/v1/public/rewards/hub${qs}`);
  },

  getPlayerRewardsHub: () => apiRequest<PlayerRewardsHubDTO>('/api/v1/rewards/hub'),

  claimWeeklyCheckin: (payload: {
    expected_week_start: string;
    expected_day_no: number;
    expected_reward_type: string;
  }) =>
    apiRequest<WeeklyLoginClaimDTO>('/api/v1/rewards/weekly-checkin/claim', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  listMyVouchers: (params?: { apply_domain?: string; status?: string; cursor?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.apply_domain) qs.set('apply_domain', params.apply_domain);
    if (params?.status) qs.set('status', params.status);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ items: UserVoucherDTO[]; next_cursor?: string; has_more: boolean }>(`/api/v1/rewards/vouchers${suffix}`);
  },

  redeemPromoCode: (code: string) =>
    apiRequest<RedeemCodeClaimDTO>('/api/v1/rewards/redeem', {
      method: 'POST',
      signed: true,
      body: { code },
    }),

  listRedeemHistory: (cursor?: string, limit = 20) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursor) qs.set('cursor', cursor);
    return apiRequest<{ items: RedeemCodeClaimDTO[]; next_cursor?: string; has_more: boolean }>(
      `/api/v1/rewards/redeem-history?${qs.toString()}`,
    );
  },

  // S7.2 C2C Referral & 4-Language FAQ
  getPublicReferralOffer: (siteCode?: string) => {
    const qs = siteCode ? `?site_code=${encodeURIComponent(siteCode)}` : '';
    return apiRequest<PublicReferralOfferDTO>(`/api/v1/public/referral/offer${qs}`);
  },

  getReferralSummary: () =>
    apiRequest<{ summary: ReferralSummaryDTO; friends: ReferralFriendDTO[] }>('/api/v1/referral/summary'),

  bindReferralCode: (referralCode: string) =>
    apiRequest<{ bound: boolean; inviter_uid: string }>('/api/v1/referral/bind', {
      method: 'POST',
      signed: true,
      body: { referral_code: referralCode },
    }),

  claimReferralRebates: () =>
    apiRequest<ReferralClaimResultDTO>('/api/v1/referral/claim', {
      method: 'POST',
      signed: true,
      body: {},
    }),

  listPublicFAQs: (placement: 'all' | 'home' | 'vault' = 'all', locale?: string) => {
    const qs = new URLSearchParams({ placement });
    if (locale) qs.set('locale', locale);
    return apiRequest<{ site_code: string; items: PublicFAQDTO[] }>(`/api/v1/public/cms/faqs?${qs.toString()}`);
  },

  // S7.3 Profile, 20 Pixel Avatars & Two-Step Email Change
  getProfile: () => apiRequest<PlayerProfileDTO>('/api/v1/account/profile'),

  updateProfile: (payload: { preferred_locale?: WebLocale; nickname?: string; avatar_kind?: 'PRESET' | 'UPLOAD'; avatar_preset_id?: string; avatar_media_key?: string }) =>
    apiRequest<PlayerProfileDTO>('/api/v1/account/profile', {
      method: 'PUT',
      signed: true,
      body: payload,
    }),

  uploadProfileAvatar: async (file: File): Promise<PlayerProfileDTO> => {
    const signKey = getSessionSignKey();
    if (!signKey) {
      emitAuthRequired('SIGN_KEY_MISSING');
      throw new ApiError(401, 'SIGN_KEY_MISSING', '登录状态已失效，请重新登录');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const path = '/api/v1/account/profile/avatar';
    const tsMs = String(serverNowMs());
    const nonce = generateNonce();
    const deviceId = getOrCreateDeviceId();
    const sig = await computeWriteSignature(signKey, 'POST', path, tsMs, nonce, bytes);
    let res: Response;
    try {
      res = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Site-Country': getActiveSiteHeader(),
          'X-Player-Locale': requestLocale,
          'Content-Type': file.type || 'application/octet-stream',
          'X-Timestamp-Ms': tsMs,
          'X-Nonce': nonce,
          'X-Device-Id': deviceId,
          'X-Signature': sig,
        },
        body: bytes,
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', 'NETWORK_ERROR');
    }
    syncServerTimeFromResponse(res);
    let env: ApiEnvelope<PlayerProfileDTO> | null = null;
    try {
      env = (await res.json()) as ApiEnvelope<PlayerProfileDTO>;
    } catch {
      env = null;
    }
    if (env?.server_time_ms) {
      syncServerTime(env.server_time_ms);
    }
    if (!res.ok || !env || env.code !== 'OK') {
      const errCode = env?.code ?? (res.status === 401 ? 'AUTH_REQUIRED' : 'HTTP_ERROR');
      const failure = publicApiError(res.status, errCode, env);
      if (res.status === 401 || AUTH_REQUIRED_CODES.has(errCode.toUpperCase())) {
        emitAuthRequired(errCode);
      }
      throw failure;
    }
    return env.data;
  },

  startEmailChange: (currentEmail: string, locale?: string) =>
    apiRequest<{ sent: boolean; expires_in_sec: number }>('/api/v1/account/change-email/start', {
      method: 'POST',
      signed: true,
      body: { current_email: currentEmail, ...(locale ? { locale } : {}) },
    }),

  verifyOldEmailChange: (payload: { current_email: string; old_code: string; new_email: string; locale?: string }) =>
    apiRequest<{ change_token: string; expires_in_sec: number }>('/api/v1/account/change-email/verify-old', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  verifyNewEmailChange: (payload: { change_token: string; new_email: string; new_code: string }) =>
    apiRequest<{ changed: boolean }>('/api/v1/account/change-email/verify-new', {
      method: 'POST',
      signed: true,
      body: payload,
    }),

  // S8.6 Anti-Abuse Phone Verification & Payout Reauth
  getVerificationStatus: () =>
    apiRequest<VerificationStatusDTO>('/api/v1/auth/verification-status'),

  requestPhoneVerificationOTP: (phone: string, locale?: string) =>
    apiRequest<PhoneOTPRequestResultDTO>('/api/v1/auth/verification/phone/request', {
      method: 'POST',
      signed: true,
      body: { phone, ...(locale ? { locale } : {}) },
    }),

  verifyPhoneOTP: (phone: string, code: string) =>
    apiRequest<VerificationStatusDTO>('/api/v1/auth/verification/phone/verify', {
      method: 'POST',
      signed: true,
      body: { phone, code },
    }),

  listShippingParcels: (cursor?: string, limit = 20) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (cursor) qs.set('cursor', cursor);
    return apiRequest<{ items: ParcelSummaryDTO[]; next_cursor?: string; has_more: boolean }>(
      `/api/v1/orders/shipping?${qs.toString()}`,
    );
  },

  listParcelItems: (parcelId: string) =>
    apiRequest<{ items: ParcelItemDetailDTO[] }>(`/api/v1/orders/shipping/${encodeURIComponent(parcelId)}/items`),

  // S5.4 Shortage Compensation Payables & Choice
  listParcelShortages: (parcelId: string) =>
    apiRequest<{ payables: CompensationPayableDTO[] }>(
      `/api/v1/orders/shipping/${encodeURIComponent(parcelId)}/shortages`,
    ),

  submitShortageChoice: (
    parcelId: string,
    payload: { payable_id: string; choice: 'REPLACEMENT' | 'CREDIT' | 'CASH'; payout_account_id?: string },
    idempotencyKey: string,
  ) =>
    apiRequest<ShortageChoiceResultDTO>(
      `/api/v1/orders/shipping/${encodeURIComponent(parcelId)}/shortage-choice`,
      {
        method: 'POST',
        signed: true,
        headers: { 'Idempotency-Key': idempotencyKey },
        body: payload,
      },
    ),

  // S8.5 C-End Player Notification Center & Announcement Popups
  listPublicPopups: (locale?: string) => {
    const qs = locale ? `?locale=${encodeURIComponent(locale)}` : '';
    return apiRequest<PublicPopupsResponseDTO>(`/api/v1/public/popups${qs}`);
  },

  listUserPopups: (locale?: string) => {
    const qs = locale ? `?locale=${encodeURIComponent(locale)}` : '';
    return apiRequest<PublicPopupsResponseDTO>(`/api/v1/user/popups${qs}`);
  },

  dismissPopup: (popupId: string) =>
    apiRequest<{ dismissed: boolean; dismiss_bucket: string }>(
      `/api/v1/user/popups/${encodeURIComponent(popupId)}/dismiss`,
      { method: 'POST', signed: true, body: {} },
    ),

  getNotificationSummary: () =>
    apiRequest<PlayerNotificationSummaryDTO>('/api/v1/user/notifications/summary'),

  listNotifications: (params: {
    category?: string;
    unread_only?: boolean;
    locale?: string;
    cursor?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.category && params.category !== 'ALL') qs.set('category', params.category);
    if (params.unread_only) qs.set('unread_only', '1');
    if (params.locale) qs.set('locale', params.locale);
    if (params.cursor) qs.set('cursor', params.cursor);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<PlayerNotificationListDTO>(`/api/v1/user/notifications${suffix}`);
  },

  markNotificationRead: (id: string) =>
    apiRequest<{ updated: boolean }>(`/api/v1/user/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      signed: true,
      body: {},
    }),

  batchMarkNotificationsRead: (ids: string[]) =>
    apiRequest<{ updated_count: number }>('/api/v1/user/notifications/batch-read', {
      method: 'POST',
      signed: true,
      body: { ids },
    }),

  markAllNotificationsRead: (category?: string) =>
    apiRequest<{ updated_count: number }>('/api/v1/user/notifications/read-all', {
      method: 'POST',
      signed: true,
      body: category && category !== 'ALL' ? { category } : {},
    }),

  deleteNotification: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/v1/user/notifications/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      signed: true,
    }),

  batchDeleteNotifications: (ids: string[]) =>
    apiRequest<{ deleted_count: number }>('/api/v1/user/notifications/batch-delete', {
      method: 'POST',
      signed: true,
      body: { ids },
    }),

  clearNotifications: (scope: 'READ_ONLY' | 'ALL', category?: string) =>
    apiRequest<{ deleted_count: number }>('/api/v1/user/notifications/clear', {
      method: 'POST',
      signed: true,
      body: { scope, ...(category && category !== 'ALL' ? { category } : {}) },
    }),
};

export interface PlayerNotificationDTO {
  id: string;
  site_code: string;
  category: 'ACTION_REQUIRED' | 'ORDER' | 'WALLET' | 'REWARD' | 'SYSTEM';
  notif_type: string;
  priority: 'URGENT' | 'NORMAL';
  title_key?: string;
  body_key?: string;
  params: Record<string, unknown>;
  title?: string;
  body?: string;
  title_i18n?: Record<string, string>;
  body_i18n?: Record<string, string>;
  action_route?: string;
  action_params?: Record<string, unknown>;
  ref_type?: string;
  ref_id?: string;
  is_read: boolean;
  read_at?: string;
  created_at: string;
}

export interface PlayerNotificationSummaryDTO {
  unread_count: number;
  urgent_unread_count: number;
  latest_urgent?: PlayerNotificationDTO;
}

export interface PlayerNotificationListDTO {
  items: PlayerNotificationDTO[];
  next_cursor?: string;
  has_more: boolean;
  unread_count: number;
  urgent_unread_count: number;
}

export interface PublicPopupDTO {
  id: string;
  popup_code: string;
  popup_kind: 'ANNOUNCEMENT' | 'CAMPAIGN_POSTER' | 'MAINTENANCE';
  target_scope: 'ALL_USERS' | 'LOGGED_IN' | 'TARGETED';
  title: string;
  body: string;
  cta_label?: string;
  image_url?: string;
  redirect_route?: string;
  display_frequency: 'ONCE' | 'DAILY_ONCE';
  priority: number;
  starts_at: string;
  ends_at: string;
}

export interface PublicPopupsResponseDTO {
  items: PublicPopupDTO[];
  site_code: string;
  site_local_date: string;
  server_time_utc: string;
}

export interface PayoutAccountDTO {
  id: string;
  site_code: string;
  user_id: string;
  rail: 'FIAT' | 'CRYPTO_USDT';
  channel_code: string;
  bank_code?: string;
  network?: string;
  masked_label: string;
  dest_hmac: string;
  is_default: boolean;
  status: string;
  created_at: string;
}

export interface QuoteLegDTO {
  leg_seq: number;
  rail: 'FIAT' | 'CRYPTO_USDT';
  principal_rail: 'FIAT' | 'CRYPTO_USDT' | 'OVERFLOW';
  watermark_reserve_minor: number;
  payout_account_id: string;
  channel_code: string;
  network?: string;
  masked_label: string;
  gross_minor: number;
  gross_micro_usd: number;
  fee_minor: number;
  net_minor: number;
  wire_currency: string;
  wire_amount_minor: number;
  dest_24h_used_micro_usd: number;
}

export interface CashoutQuoteDTO {
  quote_id: string;
  quote_digest: string;
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  fx_rate_snapshot_id: string;
  fx_rate_version: number;
  policy_version: number;
  item_count: number;
  vault_item_ids: string[];
  gross_minor: number;
  gross_micro_usd: number;
  total_fee_minor: number;
  total_net_minor: number;
  legs: QuoteLegDTO[];
  user_24h_used_micro_usd: number;
  estimated_approval_tier: 'AUTO' | 'SINGLE_1_OF_1' | 'DUAL_2_OF_2' | 'HOLD';
  expires_at: string;
}

export interface BuybackOrderItemDTO {
  id: string;
  order_id: string;
  vault_item_id: string;
  vault_item_no: string;
  sku_code: string;
  sku_name: string;
  front_image_url: string;
  tier_code: string;
  currency: string;
  frozen_fmv_minor: number;
  cashout_gross_minor: number;
  cashout_gross_micro_usd: number;
  is_active: boolean;
}

export interface PayoutAttemptDTO {
  id: string;
  attempt_seq: number;
  provider_code: string;
  provider_request_no: string;
  provider_tx_id?: string;
  status: string;
  failure_code?: string;
  failure_reason?: string;
  created_at: string;
}

export interface PayoutLegDTO {
  id: string;
  leg_no: string;
  leg_seq: number;
  rail: 'FIAT' | 'CRYPTO_USDT';
  principal_rail: 'FIAT' | 'CRYPTO_USDT' | 'OVERFLOW';
  payout_account_id: string;
  channel_code: string;
  network?: string;
  masked_label: string;
  gross_minor: number;
  fee_minor: number;
  net_minor: number;
  wire_currency: string;
  wire_amount_minor: number;
  status: string;
  attempt_count: number;
  pending_new_account_id?: string;
  pending_new_fee_minor?: number;
  pending_new_net_minor?: number;
  pending_new_wire_currency?: string;
  pending_new_wire_amount?: number;
  pending_user_confirmed_at?: string;
  last_failure_reason?: string;
  attempts?: PayoutAttemptDTO[];
}

export interface BuybackOrderDTO {
  id: string;
  order_no: string;
  site_code: string;
  currency: string;
  item_count: number;
  gross_minor: number;
  gross_micro_usd: number;
  total_fee_minor: number;
  total_net_minor: number;
  leg_count: number;
  approval_tier: string;
  risk_flags: string[];
  status: string;
  decision_reason?: string;
  first_dispatched_at?: string;
  completed_at?: string;
  can_cancel: boolean;
  created_at: string;
  items?: BuybackOrderItemDTO[];
  legs?: PayoutLegDTO[];
}

export interface ChangeDestPreviewDTO {
  leg_id: string;
  order_id: string;
  new_account_id: string;
  new_channel_code: string;
  new_masked_label: string;
  new_fee_minor: number;
  new_net_minor: number;
  new_wire_currency: string;
  new_wire_amount_minor: number;
  change_digest: string;
}

export interface AddressPayloadDTO {
  recipient_name: string;
  phone: string;
  address_line1: string;
  address_line2?: string;
  city: string;
  state_province: string;
  country_code: string;
}

export interface PlayerAddressDTO {
  id: string;
  site_code: string;
  postal_code: string;
  label: string;
  is_default: boolean;
  shipping_supported: boolean;
  payload: AddressPayloadDTO;
  updated_at: string;
}

export interface UpsertAddressPayload {
  postal_code: string;
  label: string;
  is_default: boolean;
  payload: AddressPayloadDTO;
}

export interface ShippingQuoteDTO {
  zone_id: string;
  site_code: string;
  warehouse_id: string;
  postal_code: string;
  zone_code: string;
  zone_name: string;
  zone_version: number;
  currency: string;
  box_slot_capacity: number;
  card_box_fee_unit_minor?: number;
  sealed_piece_fee_unit_minor?: number;
  item_count: number;
  total_slots: number;
  box_count: number;
  piece_count: number;
  preorder_count: number;
  total_fmv_minor: number;
  box_fee_minor: number;
  piece_fee_minor: number;
  insurance_rate_bps: number;
  insurance_min_minor: number;
  insurance_fee_minor: number;
  item_allocations: Array<{ vault_item_id: string; allocated_insurance_minor: number }>;
  voucher_discount_minor: number;
  gateway_fee_minor: number;
  payable_fee_minor: number;
  payment_kind: 'NOT_REQUIRED' | 'REQUIRED';
  quote_digest: string;
}

export interface ParcelPreviewItemDTO {
  vault_item_id: string;
  sku_name: string;
  sku_type: string;
  front_image_url: string;
  supply_status: string;
}

export interface ParcelSummaryDTO {
  id: string;
  parcel_ref: string;
  site_code: string;
  user_id: string;
  warehouse_id: string;
  postal_code: string;
  zone_code: string;
  zone_version: number;
  item_count: number;
  slot_units_total: number;
  box_count: number;
  piece_count: number;
  currency: string;
  box_fee_minor: number;
  piece_fee_minor: number;
  insurance_rate_bps: number;
  insurance_min_minor: number;
  insurance_fee_minor: number;
  voucher_discount_minor: number;
  gateway_fee_minor: number;
  payable_fee_minor: number;
  refunded_freight_minor: number;
  refunded_insurance_minor: number;
  payment_kind: 'NOT_REQUIRED' | 'REQUIRED';
  shipping_channel_code?: string;
  payment_attempt_id?: string;
  payment_attempt_no?: string;
  cashier_url?: string;
  pay_expires_at?: string;
  claim_token_hint: string;
  claim_status: string;
  preview_items: ParcelPreviewItemDTO[];
  tracking_no?: string;
  carrier_code?: string;
  shipped_at?: string;
  status: string;
  has_pending_shortage: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateParcelResponseDTO {
  parcel: ParcelSummaryDTO;
  cashier_url?: string;
  attempt_no?: string;
}

export interface ParcelItemDetailDTO {
  id: string;
  parcel_id: string;
  vault_item_id: string;
  item_active: boolean;
  supply_source: string;
  supply_status: string;
  allocated_insurance_minor: number;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  sku_type: string;
  shipping_billing_mode: string;
  slot_units: number;
  piece_units: number;
  currency: string;
  frozen_fmv_minor: number;
  front_image_url: string;
  item_snapshot_json: {
    card_render_mode?: 'AUTO_SLAB' | 'DIRECT_PHOTO';
    front_image_url?: string;
    back_image_url?: string;
    grade_entity?: string;
    grade_score?: number;
    grade_label?: string;
    print_lang?: string;
  };
}

export interface CompensationPayableDTO {
  id: string;
  payable_no: string;
  parcel_id: string;
  parcel_ref: string;
  vault_item_id: string;
  sku_code: string;
  sku_name: string;
  front_image_url: string;
  site_code: string;
  currency: string;
  frozen_fmv_minor: number;
  live_fmv_minor: number;
  amount_minor: number;
  freight_refund_minor: number;
  insurance_refund_minor: number;
  voucher_refund_action: string;
  choice: 'PENDING' | 'REPLACEMENT' | 'CREDIT' | 'CASH';
  status: string;
  payout_order_id?: string;
  payout_order_no?: string;
  created_at: string;
  settled_at?: string;
}

export interface ShortageChoiceResultDTO {
  payable: CompensationPayableDTO;
  parcel_cancelled: boolean;
  payout_order_no?: string;
  credited_minor?: number;
}

export interface TopupBenefitQuoteDTO {
  winning_source: string;
  winning_campaign_id: string;
  winning_label: string;
  bonus_minor: number;
  voucher_applied: boolean;
  voucher_id?: string;
  shipping_vouchers: number;
}

export interface TopupQuoteResultDTO {
  site_code: string;
  channel_code: string;
  rail: string;
  wire_currency: string;
  wire_amount_minor: number;
  credit_currency: string;
  credit_amount_minor: number;
  frozen_micro_usd: number;
  benefit: TopupBenefitQuoteDTO;
}

export interface PlayerWeeklyDayDTO {
  day_no: number;
  reward_type: 'CREDITS' | 'SHIPPING_1BOX_FREE' | 'TOPUP_BONUS' | string;
  amount_minor: number;
  is_grand_prize: boolean;
  label_i18n?: Record<string, string>;
  state: 'CLAIMED' | 'CLAIMABLE' | 'LOCKED_THRESHOLD' | 'MISSED' | 'UPCOMING';
}

export interface PlayerRewardsHubDTO {
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  has_claimable_reward: boolean;
  available_voucher_count: number;
  first_deposit: {
    unlock_enabled: boolean;
    configured: boolean;
    eligible: boolean;
    show_top_banner_hint: boolean;
    min_qualifying_minor: number;
    bonus_bps: number;
    max_bonus_minor: number;
    bonus_shipping_vouchers: number;
  };
  active_topup_period: {
    active: boolean;
    campaign_code?: string;
    title?: string;
    title_i18n?: Record<string, string>;
    min_topup_minor?: number;
    bonus_bps?: number;
    max_bonus_minor?: number;
    max_uses_per_user?: number;
    my_used_count?: number;
    ends_at?: string;
  };
  weekly_checkin: {
    active: boolean;
    week_start_date?: string;
    today_day_no: number;
    min_topup_minor: number;
    qualifying_topup_minor: number;
    qualified: boolean;
    days?: PlayerWeeklyDayDTO[];
  };
}

export interface WeeklyLoginClaimDTO {
  id: string;
  week_start_date: string;
  day_no: number;
  reward_type: string;
  currency: string;
  reward_minor: number;
  credit_bucket?: string;
  voucher_id?: string;
  claimed_at: string;
}

export interface UserVoucherDTO {
  id: string;
  voucher_no: string;
  site_code: string;
  currency: string;
  apply_domain: 'SHIPPING' | 'TOPUP' | string;
  voucher_type: 'SHIPPING_1BOX_FREE' | 'TOPUP_BONUS' | string;
  title: string;
  benefit_spec_json: Record<string, number>;
  source_type: string;
  status: 'AVAILABLE' | 'LOCKED' | 'USED' | 'EXPIRED' | 'VOIDED' | 'REFUNDED_REISSUED';
  used_discount_minor: number;
  expires_at: string;
  used_at?: string;
  created_at: string;
}

export interface RedeemCodeClaimDTO {
  id: string;
  claim_no: string;
  code_mask: string;
  currency: string;
  reward_kind: string;
  reward_minor: number;
  credit_bucket: string;
  claimed_at: string;
}

export interface PublicReferralOfferDTO {
  invitee_bonus_enabled: boolean;
  invitee_bonus_bps: number;
  invitee_bonus_cap_minor: number;
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  enabled: boolean;
  rebate_bps: number;
  monthly_friend_cap: number;
  monthly_rebate_cap_minor: number;
}

export interface ReferralFriendDTO {
  binding_id: string;
  friend_public_uid: string;
  display_name: string;
  bound_at: string;
  month_paid_topup_minor: number;
  month_paid_draw_minor: number;
  month_qualifying_base_minor: number;
  month_accrued_base_minor: number;
  month_claimed_rebate_minor: number;
  month_claimable_rebate_minor: number;
}

export interface ReferralSummaryDTO {
  site_code: string;
  currency: string;
  display_symbol: string;
  display_decimals: number;
  program_enabled: boolean;
  rebate_bps: number;
  my_referral_code: string;
  bound_inviter_uid?: string;
  can_bind_now: boolean;
  bind_window_expires_at: string;
  month_key: string;
  total_friends_count: number;
  month_qualified_friends: number;
  monthly_friend_cap: number;
  month_claimed_rebate_minor: number;
  monthly_rebate_cap_minor: number;
  month_claimable_minor: number;
}

export interface ReferralClaimResultDTO {
  month_key: string;
  currency: string;
  claimed_minor: number;
  claimed_friends_count: number;
  credit_bucket: string;
}

export interface PublicIPDTO {
  id: string;
  ip_code: string;
  name_en: string;
  name_i18n?: Record<string, string>;
  icon_url?: string;
  sort_order: number;
}

export interface PublicFAQDTO {
  id: string;
  category: string;
  question: string;
  answer: string;
  show_on_home: boolean;
  show_in_vault: boolean;
  sort_order: number;
}

export interface PlayerProfileDTO {
  preferred_locale?: string;
  user_id: string;
  public_uid: string;
  site_code: string;
  nickname: string;
  display_name: string;
  nickname_hidden: boolean;
  nickname_hidden_reason?: string;
  avatar_kind: 'PRESET' | 'UPLOAD';
  avatar_preset_id: string;
  avatar_media_key?: string;
  avatar_media_url?: string;
  has_inflight_cashout: boolean;
  version: number;
}

export interface VerificationStatusDTO {
  site_code: string;
  phone_gate_enabled: boolean;
  phone_verified: boolean;
  is_exempt: boolean;
  verification_required: boolean;
  phone_masked?: string;
  phone_verified_at?: string;
  phone_reauth_valid_until?: string;
  phone_reauth_window_minutes: number;
  phone_otp_channel: 'WHATSAPP_OTP' | 'PHONE_SMS_OTP' | string;
  allowed_calling_codes: string[];
  promo_restricted: boolean;
  flagged_sybil: boolean;
}

export interface PhoneOTPRequestResultDTO {
  site_code: string;
  channel: string;
  phone_masked: string;
  expires_in_sec: number;
  cooldown_sec: number;
  retry_after_sec?: number;
}

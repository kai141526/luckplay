import { serverNowMs, syncServerTime, syncServerTimeFromResponse } from './serverClock';

export interface ApiEnvelope<T> {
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

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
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
  rawBody: string,
): Promise<string> {
  const enc = new TextEncoder();
  const bodyHashBuf = await crypto.subtle.digest('SHA-256', enc.encode(rawBody));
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
}

export async function apiRequest<T>(pathWithQuery: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
  const headers: Record<string, string> = {
    'X-Site-Country': getActiveSiteHeader(),
    ...(opts.headers ?? {}),
  };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (opts.signed) {
    const signKey = getSessionSignKey();
    if (!signKey) {
      throw new ApiError(401, 'SIGN_KEY_MISSING', 'session signing key missing');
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

  const res = await fetch(pathWithQuery, {
    method,
    credentials: 'include',
    headers,
    body: opts.body !== undefined ? rawBody : undefined,
  });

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
    throw new ApiError(res.status, env?.code ?? 'HTTP_ERROR', env?.message ?? res.statusText);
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

  createTopup: (channelCode: string, creditAmountMinor: number, idempotencyKey: string) =>
    apiRequest<PaymentAttempt>('/api/v1/cashier/topups', {
      method: 'POST',
      signed: true,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { channel_code: channelCode, credit_amount_minor: creditAmountMinor },
    }),
};

// Provably Fair offline verification engine for luckplay-web.
// Byte-for-byte identical to Go kernel/margin.DeriveProvablyFairTicket:
// Algorithm ID: "HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8"

export const FAIRNESS_ALGO_ID = 'HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8';
export const TOTAL_WEIGHT_SCALE = 100_000_000;
// floor(2^53 / 100,000,000) * 100,000,000 = 9,007,199,200,000,000
export const FAIRNESS_REJECT_LIMIT = 9_007_199_200_000_000;

export interface TicketInterval {
  sku_id: string;
  sku_code?: string;
  sku_name?: string;
  tier_code: string;
  weight: number;
  ticket_start: number;
  ticket_end: number;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function sha256Hex(plain: string): Promise<string> {
  const data = new TextEncoder().encode(plain);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256Bytes(keyStr: string, msgStr: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(keyStr),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msgStr));
  return new Uint8Array(sig);
}

// Extract top 53 bits from first 8 bytes: ((hi >> 11) << 32) | lo, exact in IEEE-754 safe integer space.
export function extractU53(sum: Uint8Array): number {
  const view = new DataView(sum.buffer, sum.byteOffset, sum.byteLength);
  const hi = view.getUint32(0, false);
  const lo = view.getUint32(4, false);
  return (hi >>> 11) * 4294967296 + lo;
}

export async function deriveProvablyFairTicket(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
): Promise<{ ticket: number; hmacHex: string; counter: number }> {
  if (!serverSeed || !clientSeed || !Number.isInteger(nonce) || nonce < 0) {
    throw new Error('server_seed, client_seed must be non-empty and nonce must be a non-negative integer');
  }
  const base = `${clientSeed}:${nonce}`;
  for (let ctr = 0; ctr < 1000; ctr++) {
    const msg = ctr === 0 ? base : `${base}:${ctr}`;
    const sum = await hmacSha256Bytes(serverSeed, msg);
    const v53 = extractU53(sum);
    if (v53 < FAIRNESS_REJECT_LIMIT) {
      const ticket = (v53 % TOTAL_WEIGHT_SCALE) + 1;
      return { ticket, hmacHex: bytesToHex(sum), counter: ctr };
    }
  }
  throw new Error('rejection sampling exceeded safety iterations');
}

export function resolveTicketInPool<T extends TicketInterval>(poolItems: T[], ticket: number): T | null {
  if (!Number.isInteger(ticket) || ticket < 1 || ticket > TOTAL_WEIGHT_SCALE) {
    return null;
  }
  let lo = 0;
  let hi = poolItems.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const it = poolItems[mid];
    if (ticket < it.ticket_start) {
      hi = mid - 1;
    } else if (ticket > it.ticket_end) {
      lo = mid + 1;
    } else {
      return it;
    }
  }
  return null;
}

// Pure integer-basis formatting of a 1e8 weight into readable probability percent (e.g. "0.50%", "25.00%").
export function formatWeightPercent(weight: number): string {
  if (!Number.isFinite(weight) || weight <= 0) return '0.00%';
  const pct = (weight / TOTAL_WEIGHT_SCALE) * 100;
  if (pct >= 1) return `${pct.toFixed(2)}%`;
  if (pct >= 0.01) return `${pct.toFixed(3)}%`;
  return `${pct.toFixed(4)}%`;
}

// Compute exact integer total cost for 1x..5x draws (ZERO float multiplication).
export function computeTotalDrawPriceMinor(unitPriceMinor: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor <= 0) return 0;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) return 0;
  return unitPriceMinor * quantity;
}

// Determine 0..3 visual/audio tier rank (0=BASE, 1=RARE, 2=EPIC, 3=GRAIL/CHASE) from tier_code.
export function resolveTierRank(tierCode: string): 0 | 1 | 2 | 3 {
  const t = (tierCode || '').trim().toUpperCase();
  if (t.includes('GRAIL') || t.includes('CHASE') || t.includes('MYTHIC') || t === 'S' || t === 'SSR' || t === 'UR') {
    return 3;
  }
  if (t.includes('EPIC') || t.includes('ULTRA') || t === 'A' || t === 'SR') {
    return 2;
  }
  if (t.includes('RARE') || t.includes('HIT') || t === 'B' || t === 'R') {
    return 1;
  }
  return 0;
}

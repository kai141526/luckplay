import type { DrawFairnessDTO, SeedSummaryDTO } from '../../app/api';
import { deriveProvablyFairTicket, FAIRNESS_ALGO_ID, resolveTicketInPool, sha256Hex, TOTAL_WEIGHT_SCALE } from './verify';

export function normalizeOrderNo(input: string) {
  const ref = input.trim().toUpperCase();
  return /^DRW\d{8}[A-F0-9]{12}$/.test(ref) ? ref : '';
}

export function validPersonalCode(input: string) {
  return /^[!-~]{1,64}$/.test(input.trim());
}

export async function verifyByNumber(
  number: string,
  lookup: (no: string) => Promise<DrawFairnessDTO>,
  rotate: (expectedId: string) => Promise<SeedSummaryDTO>,
) {
  if (!normalizeOrderNo(number) || !globalThis.crypto?.subtle) return null;
  const order = await lookup(number);
  if (order.order_no !== number || !order.fairness_seed_id) return null;
  if (order.seed_status === 'REVEALED') return verifyOrder(order);
  if (order.seed_status !== 'ACTIVE' || order.algo_id !== FAIRNESS_ALGO_ID) return null;
  const revealed = await rotate(order.fairness_seed_id);
  if (revealed.id !== order.fairness_seed_id || revealed.status !== 'REVEALED') return null;
  return verifyOrder({...order, seed_status: revealed.status, server_seed_plain: revealed.server_seed_plain});
}

// Never substitute the current profile's client seed for the original order snapshot.
export async function verifyOrder(order: DrawFairnessDTO) {
  const key = order.server_seed_plain;
  if (order.seed_status !== 'REVEALED' || !key || order.algo_id !== FAIRNESS_ALGO_ID ||
      !Number.isSafeInteger(order.nonce_start) || order.nonce_start < 0 ||
      !Number.isInteger(order.quantity) || order.quantity < 1 || order.hits.length !== order.quantity ||
      order.total_weight !== TOTAL_WEIGHT_SCALE) return null;
  let end = 0;
  for (const item of order.pool_items) {
    if (item.ticket_start !== end + 1 || !Number.isInteger(item.weight) || item.weight <= 0 ||
        item.ticket_end !== end + item.weight) return null;
    end = item.ticket_end;
  }
  if (end !== TOTAL_WEIGHT_SCALE) return null;
  const hits = [...order.hits].sort((a,b) => a.draw_nonce - b.draw_nonce);
  if (hits.some((h,i) => !Number.isSafeInteger(h.draw_nonce) || h.draw_nonce !== order.nonce_start + i)) return null;
  const hashOK = (await sha256Hex(key)) === order.server_seed_hash.toLowerCase();
  const rows = await Promise.all(hits.map(async hit => {
    const { ticket } = await deriveProvablyFairTicket(key, order.client_seed, hit.draw_nonce);
    const match = resolveTicketInPool(order.pool_items, ticket);
    return { hit, ticket, match, ok: ticket === hit.ticket_no && match?.sku_id === hit.sku_id };
  }));
  return { order, hashOK, rows, ok: hashOK && rows.every(r => r.ok) };
}

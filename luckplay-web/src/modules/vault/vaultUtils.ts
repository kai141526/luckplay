import type { PublicPullFeedDTO, VaultListItemDTO } from '../../app/api';

export const MAX_SELLBACK_BATCH = 200;

export interface SellbackSelectionSummary {
  count: number;
  totalFmvMinor: number;
  totalCreditMinor: number;
  hasFreeLockedUnunlocked: boolean;
  hasExpiredItems: boolean;
}

/** Pure integer aggregation of selected KEPT items for batch sellback confirmation (T0-2 zero float). */
export function summarizeSelectedForSellback(
  items: VaultListItemDTO[],
  selectedIds: Set<string>,
): SellbackSelectionSummary {
  let count = 0;
  let totalFmvMinor = 0;
  let totalCreditMinor = 0;
  let hasFreeLockedUnunlocked = false;
  let hasExpiredItems = false;

  for (const it of items) {
    if (!selectedIds.has(it.id) || !it.can_sellback) continue;
    count += 1;
    totalFmvMinor += it.frozen_fmv_minor;
    totalCreditMinor += it.compiled_max_credit_minor;
    if (it.origin_lineage === 'FREE_LOCKED' && !it.release_unlocked) {
      hasFreeLockedUnunlocked = true;
    }
    if (it.ship_expired) {
      hasExpiredItems = true;
    }
  }

  return {
    count,
    totalFmvMinor,
    totalCreditMinor,
    hasFreeLockedUnunlocked,
    hasExpiredItems,
  };
}

/** Formats remaining time until ship_deadline_at in pure integer units. */
export function computeShipCountdown(deadlineISO: string, nowMs: number): {
  expired: boolean;
  days: number;
  hours: number;
  minutes: number;
} {
  const targetMs = Date.parse(deadlineISO);
  if (!Number.isFinite(targetMs) || targetMs <= nowMs) {
    return { expired: true, days: 0, hours: 0, minutes: 0 };
  }
  const diffMin = Math.floor((targetMs - nowMs) / 60_000);
  const days = Math.floor(diffMin / 1440);
  const hours = Math.floor((diffMin % 1440) / 60);
  const minutes = diffMin % 60;
  return { expired: false, days, hours, minutes };
}

/** Deduplicates and prepends newly polled live pulls while capping to 20 rows (for S3.4 live rail). */
export function mergeLivePulls(
  existing: PublicPullFeedDTO[],
  incoming: PublicPullFeedDTO[],
  maxItems = 20,
): PublicPullFeedDTO[] {
  if (incoming.length === 0) return existing.slice(0, maxItems);
  const seen = new Set<string>();
  const out: PublicPullFeedDTO[] = [];
  for (const item of [...incoming, ...existing]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

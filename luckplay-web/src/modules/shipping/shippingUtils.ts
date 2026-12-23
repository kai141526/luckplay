import type { VaultListItemDTO } from '../../app/api';

export const MAX_SHIP_PARCEL_ITEMS = 100;

export function isVaultItemShippable(item: VaultListItemDTO, nowMs: number): boolean {
  if (item.status !== 'KEPT') return false;
  if (item.ship_expired) return false;
  if (!item.release_unlocked) return false;
  const deadlineMs = Date.parse(item.ship_deadline_at);
  if (!Number.isFinite(deadlineMs) || nowMs >= deadlineMs) return false;
  return true;
}

export function resolveItemSlotUnits(item: VaultListItemDTO): number {
  const mode = item.item_snapshot?.shipping_billing_mode;
  if (mode === 'PER_PIECE' || item.sku_type === 'SEALED_BOX' || item.sku_type === 'SEALED_CASE') {
    return 0;
  }
  if (typeof item.item_snapshot?.slot_units === 'number' && item.item_snapshot.slot_units > 0) {
    return item.item_snapshot.slot_units;
  }
  return item.sku_type === 'GRADED_CARD' || item.sku_type === 'SEALED_PACK' ? 5 : 1;
}

/**
 * Mirrors Luka prototype-vault-shipping.js boxPlan: packs higher-slot items first into 15-slot boxes
 * purely for visual breakdown; authoritative billing always comes from S5.2 backend quote.
 */
export function buildVisualBoxPlan(
  items: VaultListItemDTO[],
  totalBoxes: number,
  capacity = 15,
): { boxes: number[]; assignment: Record<string, number> } | null {
  if (totalBoxes <= 0 || capacity <= 0) return null;
  const boxes: number[] = [];
  const assignment: Record<string, number> = {};
  const ordered = items
    .map((it) => ({ id: it.id, slots: resolveItemSlotUnits(it) }))
    .filter((x) => x.slots > 0)
    .sort((a, b) => b.slots - a.slots);

  for (const { id, slots } of ordered) {
    let idx = boxes.findIndex((used) => used + slots <= capacity);
    if (idx < 0) {
      idx = boxes.length;
      boxes.push(0);
    }
    boxes[idx] += slots;
    assignment[id] = idx + 1;
  }
  if (boxes.length !== totalBoxes || boxes.some((n) => n > capacity)) {
    return null;
  }
  return { boxes, assignment };
}

export function computeShippingSelectionSummary(
  items: VaultListItemDTO[],
  selectedIds: Set<string>,
  nowMs: number,
): {
  selected: VaultListItemDTO[];
  count: number;
  totalFmvMinor: number;
  totalSlots: number;
  pieceCount: number;
} {
  const selected = items.filter((it) => selectedIds.has(it.id) && isVaultItemShippable(it, nowMs));
  let totalFmvMinor = 0;
  let totalSlots = 0;
  let pieceCount = 0;
  for (const it of selected) {
    totalFmvMinor += it.frozen_fmv_minor;
    const slots = resolveItemSlotUnits(it);
    if (slots > 0) totalSlots += slots;
    else pieceCount += 1;
  }
  return { selected, count: selected.length, totalFmvMinor, totalSlots, pieceCount };
}

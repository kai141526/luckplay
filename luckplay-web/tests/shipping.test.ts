import assert from 'node:assert/strict';
import test from 'node:test';
import type { VaultListItemDTO } from '../src/app/api';
import {
  buildVisualBoxPlan,
  computeShippingSelectionSummary,
  isVaultItemShippable,
} from '../src/modules/shipping/shippingUtils';

function mockVaultItem(overrides: Partial<VaultListItemDTO>): VaultListItemDTO {
  return {
    id: '101',
    item_no: 'VLT001',
    site_code: 'TH',
    sku_id: '201',
    warehouse_id: '301',
    sku_code: 'SKU-1',
    sku_name: 'Pikachu PSA 10',
    ip_code: 'PKM',
    sku_type: 'GRADED_CARD',
    source_draw_id: '401',
    tier_code: 'RARE',
    supply_source: 'IN_VAULT',
    status: 'KEPT',
    origin_lineage: 'PAID',
    release_unlocked: true,
    ship_deadline_at: '2026-12-30T00:00:00Z',
    ship_expired: false,
    currency: 'THB',
    frozen_fmv_minor: 10000,
    compiled_max_cash_minor: 9000,
    compiled_max_credit_minor: 9300,
    can_sellback: true,
    can_cashout: true,
    item_snapshot: {
      delivery_mode: 'FIXED',
      card_render_mode: 'AUTO_SLAB',
      front_image_url: 'perm/c.webp',
      shipping_billing_mode: 'SLOT_BOX',
      slot_units: 5,
    },
    created_at: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

test('isVaultItemShippable enforces KEPT, unlocked FREE_LOCKED, and non-expired ship_deadline_at', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00Z');
  assert.equal(isVaultItemShippable(mockVaultItem({}), nowMs), true);
  assert.equal(isVaultItemShippable(mockVaultItem({ release_unlocked: false }), nowMs), false);
  assert.equal(isVaultItemShippable(mockVaultItem({ ship_expired: true }), nowMs), false);
  assert.equal(
    isVaultItemShippable(mockVaultItem({ ship_deadline_at: '2026-12-23T11:59:59Z' }), nowMs),
    false,
  );
  assert.equal(isVaultItemShippable(mockVaultItem({ status: 'SHIP_LOCKED' }), nowMs), false);
});

test('buildVisualBoxPlan & computeShippingSelectionSummary pack 15-slot boxes and separate sealed boxes', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00Z');
  const items = [
    mockVaultItem({ id: '1', sku_type: 'GRADED_CARD', item_snapshot: { delivery_mode: 'FIXED', card_render_mode: 'AUTO_SLAB', front_image_url: '', shipping_billing_mode: 'SLOT_BOX', slot_units: 5 } }),
    mockVaultItem({ id: '2', sku_type: 'RAW_CARD', item_snapshot: { delivery_mode: 'FIXED', card_render_mode: 'DIRECT_PHOTO', front_image_url: '', shipping_billing_mode: 'SLOT_BOX', slot_units: 1 } }),
    mockVaultItem({ id: '3', sku_type: 'SEALED_BOX', item_snapshot: { delivery_mode: 'FIXED', card_render_mode: 'DIRECT_PHOTO', front_image_url: '', shipping_billing_mode: 'PER_PIECE', slot_units: 0 } }),
  ];

  const sum = computeShippingSelectionSummary(items, new Set(['1', '2', '3']), nowMs);
  assert.equal(sum.count, 3);
  assert.equal(sum.totalSlots, 6);
  assert.equal(sum.pieceCount, 1);

  const plan = buildVisualBoxPlan(items, 1, 15);
  assert.ok(plan);
  assert.deepEqual(plan.boxes, [6]);
  assert.equal(plan.assignment['1'], 1);
  assert.equal(plan.assignment['2'], 1);
  assert.equal(plan.assignment['3'], undefined);
});

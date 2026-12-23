import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PublicPullFeedDTO, VaultListItemDTO } from '../src/app/api.ts';
import {
  computeShipCountdown,
  mergeLivePulls,
  summarizeSelectedForSellback,
} from '../src/modules/vault/vaultUtils.ts';

function makeVaultItem(overrides: Partial<VaultListItemDTO>): VaultListItemDTO {
  return {
    id: '1001',
    item_no: 'VLT1001',
    site_code: 'TH',
    sku_id: '2001',
    sku_code: 'SKU-1',
    sku_name: 'Umbreon PSA 10',
    ip_code: 'PKM',
    sku_type: 'GRADED_CARD',
    source_draw_id: '3001',
    tier_code: 'CHASE',
    ticket_no: 12345,
    draw_nonce: 0,
    status: 'KEPT',
    origin_lineage: 'PAID',
    release_unlocked: true,
    ship_deadline_at: '2026-12-30T00:00:00Z',
    ship_expired: false,
    can_sellback: true,
    can_cashout: true,
    can_ship: true,
    currency: 'THB',
    frozen_fmv_minor: 10000,
    compiled_max_cash_minor: 9000,
    compiled_max_credit_minor: 9300,
    item_snapshot: {
      delivery_mode: 'FIXED',
      card_render_mode: 'AUTO_SLAB',
      front_image_url: '/api/v1/public/media/perm/a.png',
      back_image_url: '',
      shipping_billing_mode: 'SLOT_BOX',
      slot_units: 1,
    },
    created_at: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

test('summarizeSelectedForSellback aggregates strictly KEPT items with zero floats & detects FREE_LOCKED/expired', () => {
  const items: VaultListItemDTO[] = [
    makeVaultItem({ id: '1', frozen_fmv_minor: 10000, compiled_max_credit_minor: 9300 }),
    makeVaultItem({
      id: '2',
      origin_lineage: 'FREE_LOCKED',
      release_unlocked: false,
      frozen_fmv_minor: 5000,
      compiled_max_credit_minor: 4650,
    }),
    makeVaultItem({
      id: '3',
      ship_expired: true,
      can_ship: false,
      can_sellback: true,
      frozen_fmv_minor: 2000,
      compiled_max_credit_minor: 1860,
    }),
    makeVaultItem({
      id: '4',
      status: 'SOLD_BACK',
      can_sellback: false,
      frozen_fmv_minor: 99999,
      compiled_max_credit_minor: 92999,
    }),
  ];

  const summary = summarizeSelectedForSellback(items, new Set(['1', '2', '3', '4']));
  assert.equal(summary.count, 3);
  assert.equal(summary.totalFmvMinor, 17000);
  assert.equal(summary.totalCreditMinor, 15810);
  assert.equal(summary.hasFreeLockedUnunlocked, true);
  assert.equal(summary.hasExpiredItems, true);
});

test('computeShipCountdown reports exact days/hours before deadline and expired after', () => {
  const now = Date.parse('2026-12-23T00:00:00Z');
  const future = computeShipCountdown('2026-12-29T12:30:00Z', now);
  assert.equal(future.expired, false);
  assert.equal(future.days, 6);
  assert.equal(future.hours, 12);
  assert.equal(future.minutes, 30);

  const past = computeShipCountdown('2026-12-22T23:59:59Z', now);
  assert.equal(past.expired, true);
  assert.equal(past.days, 0);
});

test('mergeLivePulls deduplicates by id, prepends new hits, and caps at 20', () => {
  const mk = (id: string): PublicPullFeedDTO => ({
    id,
    site_code: 'TH',
    masked_player_uid: 'LP42***NPP',
    pack_id: '10',
    pack_name: 'Crown Vault',
    sku_id: '20',
    sku_name: `Card ${id}`,
    ip_code: 'PKM',
    sku_type: 'GRADED_CARD',
    card_render_mode: 'AUTO_SLAB',
    front_image_url: '/img.png',
    display_meta: {},
    tier_code: 'EPIC',
    currency: 'THB',
    fmv_minor: 50000,
    pulled_at: '2026-12-23T00:00:00Z',
  });

  const existing = Array.from({ length: 19 }, (_, i) => mk(String(100 - i)));
  const incoming = [mk('102'), mk('101'), mk('100')]; // '100' overlaps with existing[0]
  const merged = mergeLivePulls(existing, incoming, 20);

  assert.equal(merged.length, 20);
  assert.equal(merged[0].id, '102');
  assert.equal(merged[1].id, '101');
  assert.equal(merged[2].id, '100');
  assert.equal(new Set(merged.map((x) => x.id)).size, 20);
});

test('all 4 web i18n locale bundles maintain 100% key parity', () => {
  const locales = ['en', 'th', 'zh-Hans', 'zh-Hant'];
  const dicts = locales.map((loc) =>
    JSON.parse(readFileSync(resolve('src/i18n', `${loc}.json`), 'utf8')) as Record<string, string>,
  );
  const baseKeys = Object.keys(dicts[0]).sort();
  for (let i = 1; i < dicts.length; i++) {
    const keys = Object.keys(dicts[i]).sort();
    assert.deepEqual(keys, baseKeys, `locale ${locales[i]} keys diverged from en.json`);
  }
});

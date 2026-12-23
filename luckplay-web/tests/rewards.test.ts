import test from 'node:test';
import assert from 'node:assert/strict';
import en from '../src/i18n/en.json';
import th from '../src/i18n/th.json';
import zhHans from '../src/i18n/zh-Hans.json';
import zhHant from '../src/i18n/zh-Hant.json';
import {
  computeWeeklyProgressPct,
  filterVouchers,
  formatBpsPercent,
  isShippingVoucherUsableForParcel,
} from '../src/modules/rewards/rewardsUtils';
import type { UserVoucherDTO } from '../src/app/api';

test('S7.1 i18n maintains 100% key parity across en/th/zh-Hans/zh-Hant', () => {
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(th).sort(), enKeys);
  assert.deepEqual(Object.keys(zhHans).sort(), enKeys);
  assert.deepEqual(Object.keys(zhHant).sort(), enKeys);
});

test('S7.1 formats bps cleanly and computes weekly progress safely', () => {
  assert.equal(formatBpsPercent(1000), '10');
  assert.equal(formatBpsPercent(350), '3.5');
  assert.equal(formatBpsPercent(218), '2.18');
  assert.equal(computeWeeklyProgressPct(0, 0), 100);
  assert.equal(computeWeeklyProgressPct(5000, 10000), 50);
  assert.equal(computeWeeklyProgressPct(25000, 10000), 100);
});

test('S7.1 disables shipping vouchers for 0-box sealed-only parcels and filters wallet', () => {
  const shipV: UserVoucherDTO = {
    id: '1',
    voucher_no: 'VCH1',
    site_code: 'TH',
    currency: 'THB',
    apply_domain: 'SHIPPING',
    voucher_type: 'SHIPPING_1BOX_FREE',
    title: '1-Box Free',
    benefit_spec_json: { waive_boxes: 1 },
    source_type: 'FIRST_DEPOSIT',
    status: 'AVAILABLE',
    used_discount_minor: 0,
    expires_at: '2026-12-31T00:00:00Z',
    created_at: '2026-06-01T00:00:00Z',
  };
  const topupV: UserVoucherDTO = {
    ...shipV,
    id: '2',
    voucher_no: 'VCH2',
    apply_domain: 'TOPUP',
    voucher_type: 'TOPUP_BONUS',
    status: 'USED',
  };

  assert.equal(isShippingVoucherUsableForParcel(0, shipV), false);
  assert.equal(isShippingVoucherUsableForParcel(1, shipV), true);
  assert.equal(filterVouchers([shipV, topupV], 'SHIPPING', true).length, 1);
  assert.equal(filterVouchers([shipV, topupV], 'TOPUP', true).length, 0);
  assert.equal(filterVouchers([shipV, topupV], 'ALL', false).length, 2);
});

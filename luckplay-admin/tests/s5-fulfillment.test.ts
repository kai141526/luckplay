import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildThaiZoneTemplate,
  diffShippingZones,
  parseNullableMajorToMinor,
  validateShippingZoneRows,
} from '../src/modules/shipping-zones/shippingZonesUtils';

test('validateShippingZoneRows rejects overlapping active postal ranges and preserves leading zeros', () => {
  const errs = validateShippingZoneRows([
    {
      zone_code: 'Z1',
      zone_name: 'Zone 1',
      zone_name_i18n: { en: 'Zone 1' },
      postal_start: '01000',
      postal_end: '12999',
      box_slot_capacity: 15,
      currency: 'THB',
      card_box_fee_minor: 4500,
      sealed_piece_fee_minor: null,
      insurance_rate_bps: 150,
      insurance_min_minor: 1000,
      version: 1,
      is_active: true,
    },
    {
      zone_code: 'Z2',
      zone_name: 'Zone 2',
      zone_name_i18n: { en: 'Zone 2' },
      postal_start: '12000',
      postal_end: '15000',
      box_slot_capacity: 15,
      currency: 'THB',
      card_box_fee_minor: 6000,
      sealed_piece_fee_minor: 8000,
      insurance_rate_bps: 150,
      insurance_min_minor: 1000,
      version: 1,
      is_active: true,
    },
  ]);
  assert.ok(errs.some((e) => e.includes('重叠')));
});

test('buildThaiZoneTemplate produces 3 non-overlapping active zones and nullable parser preserves NULL', () => {
  const tpl = buildThaiZoneTemplate('THB');
  assert.equal(tpl.length, 3);
  assert.equal(validateShippingZoneRows(tpl).length, 0);
  assert.equal(parseNullableMajorToMinor('', 2), null);
  assert.equal(parseNullableMajorToMinor('45.50', 2), 4550);

  const diffs = diffShippingZones([], tpl);
  assert.equal(diffs.length, 3);
  assert.equal(diffs[0].kind, 'ADDED');
});

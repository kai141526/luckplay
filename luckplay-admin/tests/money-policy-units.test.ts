import assert from 'node:assert/strict';
import test from 'node:test';
import {
  estimateLocalFromMicroUSD,
  formatBpsToPercent,
  formatMicroRateInput,
  formatMicroToInput,
  formatMicroUSD,
  formatMinorMoney,
  formatMinorToInput,
  formatPermilleToPercent,
  parseMajorToMinor,
  parsePercentToBps,
  parsePercentToPermille,
  parseRateToMicro,
  parseUSDToMicro,
} from '../src/shared/moneyUnits.ts';
import {
  buildRecommendedPolicyDraft,
  POLICY_PURPOSES,
  policyDraftToJson,
  policyJsonToDraft,
} from '../src/modules/site-config/policyFormUtils.ts';

test('moneyUnits converts decimals to exact financial integers with zero float drift', () => {
  // Classic IEEE-754 float trap: 19.99 * 100 = 1998.9999999999998 in JS
  const r1 = parseMajorToMinor('19.99', 2);
  assert.deepEqual(r1, { ok: true, value: 1999 });

  const r2 = parseRateToMicro('35.50');
  assert.deepEqual(r2, { ok: true, value: 35_500_000 });
  assert.equal(formatMicroRateInput(35_500_000), '35.50');
  assert.equal(formatMicroRateInput(35_123_456), '35.123456');

  const r3 = parseUSDToMicro('10000.50');
  assert.deepEqual(r3, { ok: true, value: 10_000_500_000 });
  assert.equal(formatMicroToInput(10_000_500_000, 2), '10000.50');
  assert.equal(formatMicroUSD(10_000_500_000), '$10,000.50');

  // Reject extra precision and negative/invalid strings
  assert.equal(parseMajorToMinor('10.123', 2).ok, false);
  assert.equal(parseUSDToMicro('-5').ok, false);
  assert.equal(parseUSDToMicro('0', { allowZero: false }).ok, false);
  assert.equal(parseUSDToMicro('0', { allowZero: true }).ok, true);

  // Percent -> permille & bps
  assert.deepEqual(parsePercentToPermille('5.5'), { ok: true, value: 55 });
  assert.equal(formatPermilleToPercent(55), '5.5');
  assert.deepEqual(parsePercentToBps('10.25'), { ok: true, value: 1025 });
  assert.equal(formatBpsToPercent(1025), '10.25');

  // Local currency estimate from micro_usd via BigInt
  assert.equal(estimateLocalFromMicroUSD(100_000_000, 35_500_000, 2, '฿', 'THB'), '฿3,550.00');
  assert.equal(formatMinorToInput(350000, 2), '3500.00');
  assert.equal(formatMinorMoney(350000, 2, '฿', 'THB'), '฿3,500.00');
});

test('all 7 policy recommended templates compile cleanly and round-trip losslessly', () => {
  for (const purpose of POLICY_PURPOSES) {
    const rec = buildRecommendedPolicyDraft(purpose, 'TH', 'THB');
    const compiled = policyDraftToJson(rec, 2);
    assert.equal(compiled.ok, true, `${purpose} recommended draft failed: ${!compiled.ok ? compiled.error : ''}`);
    if (!compiled.ok) continue;

    // Re-hydrate from JSON and re-compile -> exact deep equality
    const rehydrated = policyJsonToDraft(purpose, compiled.config, 'TH', 'THB', 2);
    const recompiled = policyDraftToJson(rehydrated, 2);
    assert.equal(recompiled.ok, true, `${purpose} re-compiled failed`);
    if (recompiled.ok) {
      assert.deepEqual(recompiled.config, compiled.config, `${purpose} round-trip mismatch`);
    }
  }
});

test('policyDraftToJson enforces PACK_MARGIN T0-5 floor and CASHOUT threshold order', () => {
  const badMargin = buildRecommendedPolicyDraft('PACK_MARGIN', 'TH', 'THB');
  if (badMargin.purpose === 'PACK_MARGIN') {
    badMargin.data.min_target_margin_percent = '5.0'; // below 5.5% floor
  }
  const resMargin = policyDraftToJson(badMargin, 2);
  assert.equal(resMargin.ok, false);

  const badCashout = buildRecommendedPolicyDraft('CASHOUT', 'TH', 'THB');
  if (badCashout.purpose === 'CASHOUT') {
    badCashout.data.auto_single_max_usd = '1000.00';
    badCashout.data.cosign_single_min_usd = '500.00'; // cosign <= auto
  }
  const resCashout = policyDraftToJson(badCashout, 2);
  assert.equal(resCashout.ok, false);
});

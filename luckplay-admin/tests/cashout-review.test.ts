import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRecommendedCashoutTemplate,
  evaluateOrderActionGates,
  formatAdminMicroUSD,
  formatAdminWire,
} from '../src/modules/cashout/cashoutUtils';

test('buildRecommendedCashoutTemplate produces valid integer thresholds and channels', () => {
  const th = buildRecommendedCashoutTemplate('TH');
  assert.equal(th.channels.length, 4);
  assert.equal(th.channels[0].channel_code, 'TH_PROMPTPAY');
  assert.ok(Number.isInteger(th.auto_single_max_micro_usd));
  assert.ok(th.cosign_single_min_micro_usd > th.auto_single_max_micro_usd);
  assert.ok(th.cosign_24h_user_min_micro_usd > th.auto_24h_user_max_micro_usd);
});

test('evaluateOrderActionGates enforces T0-3 irreversible dispatch gate and distinct 2/2 operator', () => {
  // 2/2 order after first sign by opA: opA is blocked from second sign, opB is allowed
  const orderPending2nd = {
    status: 'PENDING_2ND_SIGN',
    approval_tier: 'DUAL_2_OF_2',
    first_approved_by: '7001',
    first_dispatched_at: null,
  };
  const gateOpA = evaluateOrderActionGates(orderPending2nd, '7001', true, true);
  assert.equal(gateOpA.canSecondSign, false);
  assert.equal(gateOpA.sameOperatorBlocked, true);
  assert.equal(gateOpA.canReject, true);

  const gateOpB = evaluateOrderActionGates(orderPending2nd, '7002', true, true);
  assert.equal(gateOpB.canSecondSign, true);
  assert.equal(gateOpB.sameOperatorBlocked, false);

  // Once first_dispatched_at is non-null, reject/hold/approve are ALL permanently blocked
  const dispatchedOrder = {
    status: 'CASHOUT_SETTLING',
    approval_tier: 'SINGLE_1_OF_1',
    first_approved_by: '7001',
    first_dispatched_at: '2026-12-23T06:00:00Z',
  };
  const gateDispatched = evaluateOrderActionGates(dispatchedOrder, '7002', true, true);
  assert.equal(gateDispatched.canReject, false);
  assert.equal(gateDispatched.canHold, false);
  assert.equal(gateDispatched.canApproveOrFirstSign, false);
  assert.equal(gateDispatched.canSecondSign, false);
});

test('formatAdminWire & formatAdminMicroUSD render exact integer amounts', () => {
  assert.equal(formatAdminWire('CRYPTO_USDT', 'USD', 50_250_000, 2), '50.25 USDT');
  assert.equal(formatAdminWire('FIAT', 'THB', 97500, 2), '975.00 THB');
  assert.equal(formatAdminMicroUSD(1_250_000_000), '$1,250.00');
});

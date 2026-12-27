import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveStatus } from '../src/modules/cashier/effectiveStatus';

test('payment expiry is inclusive, preserving settled and investigation states', () => {
  const pay_expires_at = '2026-12-01T15:00:00Z';
  const at = Date.parse(pay_expires_at);
  for (const status of ['INITIATED', 'PENDING_PAY', 'PENDING_PAYMENT', 'SETTLED', 'LATE_PAID_HOLD']) {
    const row = {status, pay_expires_at};
    assert.equal(effectiveStatus(row, at - 1), status);
    assert.equal(effectiveStatus(row, at), status === 'PENDING_PAYMENT' ? 'PAYMENT_EXPIRED' :
      ['INITIATED','PENDING_PAY'].includes(status) ? 'EXPIRED' : status);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isRetryableDeliveryStatus,
  MAX_BATCH_RETRY,
  statusBadgeClass,
  validateBatchRetrySelection,
} from '../src/modules/event-center/eventCenterUtils';
import {
  computeDateRangeForPreset,
  formatBpsPercent,
  formatMicroUSD,
  formatMinorAmount,
  formatTzOffsetLabel,
} from '../src/modules/financials/financialsUtils';

test('S6.2 only allows retrying DEAD_LETTER and RETRY_WAIT statuses', () => {
  assert.equal(isRetryableDeliveryStatus('DEAD_LETTER'), true);
  assert.equal(isRetryableDeliveryStatus('RETRY_WAIT'), true);
  assert.equal(isRetryableDeliveryStatus('SUCCEEDED'), false);
  assert.equal(isRetryableDeliveryStatus('PROCESSING'), false);
  assert.equal(isRetryableDeliveryStatus('PENDING'), false);
});

test('S6.2 enforces batch retry size bounds (1..50)', () => {
  assert.equal(validateBatchRetrySelection([]).ok, false);
  const fifty = Array.from({ length: MAX_BATCH_RETRY }, (_, i) => String(i + 1));
  assert.equal(validateBatchRetrySelection(fifty).ok, true);
  const fiftyOne = Array.from({ length: MAX_BATCH_RETRY + 1 }, (_, i) => String(i + 1));
  const over = validateBatchRetrySelection(fiftyOne);
  assert.equal(over.ok, false);
  assert.ok(over.error?.includes('50'));
  assert.equal(statusBadgeClass('DEAD_LETTER'), 'l-badge red');
  assert.equal(statusBadgeClass('SUCCEEDED'), 'l-badge green');
  assert.equal(statusBadgeClass('RETRY_WAIT'), 'l-badge amber');
});

test('S6.3 formats integer minor amounts, micro_usd, and bps without floating drift', () => {
  assert.equal(formatMinorAmount(123456, '฿', 2), '฿1,234.56');
  assert.equal(formatMinorAmount(0, '฿', 2), '฿0.00');
  assert.equal(formatMinorAmount(5000, '¥', 0), '¥5,000');
  assert.equal(formatMinorAmount(-2505, '฿', 2), '-฿25.05');
  assert.equal(formatMicroUSD(12_345_678), '$12.34');
  assert.equal(formatMicroUSD(0), '$0.00');
  assert.equal(formatBpsPercent(11050), '110.50%');
  assert.equal(formatBpsPercent(9125), '91.25%');
  assert.equal(formatBpsPercent(-1, true), '∞');
});

test('S6.3 computes calendar date windows accurately across UTC+7 vs UTC+8 cutoff', () => {
  const refMs = Date.parse('2026-12-23T16:30:00Z');
  assert.deepEqual(computeDateRangeForPreset(1, 420, refMs), {
    fromDate: '2026-12-23',
    toDate: '2026-12-23',
  });
  assert.deepEqual(computeDateRangeForPreset(1, 480, refMs), {
    fromDate: '2026-12-24',
    toDate: '2026-12-24',
  });
  assert.equal(formatTzOffsetLabel(420), 'UTC+7');
  assert.equal(formatTzOffsetLabel(480), 'UTC+8');
  assert.equal(formatTzOffsetLabel(0), 'UTC+0');
});

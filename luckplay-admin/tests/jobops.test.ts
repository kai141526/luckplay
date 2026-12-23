import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMicroUSDPrice,
  isCoreJobReadOnly,
  validateJobScheduleDraft,
} from '../src/modules/ops/jobOpsApi.ts';
import { findNavItem } from '../src/app/menuConfig.ts';

test('S8.3 enforces read-only protection on CORE_READONLY and safe schedule bounds on BUSINESS_MANAGED', () => {
  assert.equal(isCoreJobReadOnly('CORE_READONLY'), true);
  assert.equal(isCoreJobReadOnly('BUSINESS_MANAGED'), false);

  // Valid daily schedule
  assert.equal(
    validateJobScheduleDraft({
      scheduleMode: 'DAILY_TIME',
      dailyHHMM: '00:05',
      intervalMinutes: 0,
      minIntervalMinutes: 60,
      ianaTimezone: 'Asia/Bangkok',
    }),
    null,
  );

  // Reject invalid HH:MM
  assert.ok(
    validateJobScheduleDraft({
      scheduleMode: 'DAILY_TIME',
      dailyHHMM: '25:99',
      intervalMinutes: 0,
      minIntervalMinutes: 60,
      ianaTimezone: 'Asia/Bangkok',
    }),
  );

  // Reject interval below safe floor (60m)
  assert.ok(
    validateJobScheduleDraft({
      scheduleMode: 'INTERVAL_MINUTES',
      dailyHHMM: '00:05',
      intervalMinutes: 15,
      minIntervalMinutes: 60,
      ianaTimezone: 'Asia/Bangkok',
    }),
  );

  // Pure integer micro_usd formatting without float drift
  assert.equal(formatMicroUSDPrice(22_000_000), '$22.00');
  assert.equal(formatMicroUSDPrice(123_450_000), '$123.45');

  // Navigation menu mounts ops-jobs as live
  const nav = findNavItem('ops-jobs');
  assert.ok(nav && nav.item.status === 'live' && nav.item.requiredPerm === 'ops:jobs:read');
});

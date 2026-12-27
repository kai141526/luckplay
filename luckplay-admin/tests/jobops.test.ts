import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditDeadlinePoll,
  CUTOVER_MODE_META,
  formatDeltaBps,
  formatMicroUSDPrice,
  isCoreJobReadOnly,
  validateHistoryDateRange,
  validateJobScheduleDraft,
} from '../src/modules/ops/jobOpsApi.ts';
import { findNavItem } from '../src/app/menuConfig.ts';

test('S10.2 only grants the global poll editor to authorized super admins', () => {
  const job = 'core_shipping_timeout_sweeper';
  assert.equal(canEditDeadlinePoll(job, true, true), true);
  assert.equal(canEditDeadlinePoll(job, false, true), false);
  assert.equal(canEditDeadlinePoll(job, true, false), false);
  assert.equal(canEditDeadlinePoll('core_event_bus_worker', true, true), false);
});

test('S8.3 enforces read-only protection on CORE_READONLY and safe schedule bounds on BUSINESS_MANAGED', () => {
  assert.equal(isCoreJobReadOnly('CORE_READONLY'), true);
  assert.equal(isCoreJobReadOnly('BUSINESS_MANAGED'), false);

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

  assert.ok(
    validateJobScheduleDraft({
      scheduleMode: 'DAILY_TIME',
      dailyHHMM: '25:99',
      intervalMinutes: 0,
      minIntervalMinutes: 60,
      ianaTimezone: 'Asia/Bangkok',
    }),
  );

  assert.ok(
    validateJobScheduleDraft({
      scheduleMode: 'INTERVAL_MINUTES',
      dailyHHMM: '00:05',
      intervalMinutes: 15,
      minIntervalMinutes: 60,
      ianaTimezone: 'Asia/Bangkok',
    }),
  );

  assert.equal(formatMicroUSDPrice(22_000_000), '$22.00');
  assert.equal(formatMicroUSDPrice(123_450_000), '$123.45');
  assert.equal(formatDeltaBps(425), '+4.25%');
  assert.equal(formatDeltaBps(-350), '-3.50%');
  assert.equal(formatDeltaBps(0), '0.00%');
});

test('S8.2 splits External Oracle & Job Scheduler menus and guards 90-day history date span', () => {
  const oracleNav = findNavItem('ops-oracle');
  assert.ok(oracleNav && oracleNav.item.status === 'live' && oracleNav.item.requiredPerm === 'oracle:config:read');
  assert.equal(oracleNav.item.label['zh-Hans'], '外部行情与比价');

  const jobsNav = findNavItem('ops-jobs');
  assert.ok(jobsNav && jobsNav.item.status === 'live' && jobsNav.item.requiredPerm === 'ops:jobs:read');
  assert.equal(jobsNav.item.label['zh-Hans'], '后台任务调度');

  // 3-tier safety modes all defined
  assert.ok(CUTOVER_MODE_META.ALERT_ONLY && CUTOVER_MODE_META.GUARD_HALT_ONLY && CUTOVER_MODE_META.FULL_AUTO);

  // History range validation (<= 90 days)
  assert.equal(validateHistoryDateRange('2026-06-01', '2026-06-14'), null);
  assert.equal(validateHistoryDateRange('2026-01-01', '2026-03-31'), null); // 90 days inclusive
  assert.ok(validateHistoryDateRange('2026-01-01', '2026-04-02')); // > 90 days rejected
  assert.ok(validateHistoryDateRange('2026-06-15', '2026-06-10')); // reversed dates rejected
});

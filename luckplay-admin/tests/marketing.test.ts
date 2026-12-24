import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_NAV_GROUPS } from '../src/app/menuConfig';
import {
  computeWeeklyFullSubsidy,
  formatBpsPercent,
  formatMicroUSD,
  validateTopupBonusRule,
} from '../src/modules/marketing/marketingApi';
import { MARKETING_GUIDE_ITEMS } from '../src/modules/marketing/MarketingModals';

test('S7.1 splits Admin sidebar into independent Marketing Center and Content CMS groups', () => {
  const mktGroup = ADMIN_NAV_GROUPS.find((g) => g.id === 'marketing');
  const cmsGroup = ADMIN_NAV_GROUPS.find((g) => g.id === 'cms');
  assert.ok(mktGroup, 'marketing group must exist');
  assert.ok(cmsGroup, 'cms group must exist');
  assert.deepEqual(
    mktGroup.items.filter((i) => i.status === 'live').map((i) => i.id),
    ['mkt-overview', 'mkt-campaigns', 'mkt-vouchers', 'mkt-redeem', 'growth-c2c'],
  );
  assert.deepEqual(
    cmsGroup.items.filter((i) => i.status === 'live').map((i) => i.id),
    ['cms-banners', 'cms-faq', 'cms-popups'],
  );
});

test('S7.1 validates simplified 3-param top-up bonus rule and weekly subsidy warning', () => {
  assert.equal(
    validateTopupBonusRule({ min_topup_minor: 10000, bonus_bps: 1000, max_bonus_minor: 50000, max_uses_per_user: 3 }),
    null,
  );
  assert.notEqual(
    validateTopupBonusRule({ min_topup_minor: 0, bonus_bps: 1000, max_bonus_minor: 50000 }),
    null,
  );
  assert.notEqual(
    validateTopupBonusRule({ min_topup_minor: 10000, bonus_bps: 6000, max_bonus_minor: 50000 }),
    null,
  );

  const days = Array.from({ length: 7 }, (_, i) => ({
    day_no: i + 1,
    reward_type: 'CREDITS',
    amount_minor: i === 6 ? 5000 : 1000,
    is_grand_prize: i === 6,
  }));
  const warnStats = computeWeeklyFullSubsidy(100000, days);
  assert.equal(warnStats.fullCostMinor, 11000);
  assert.equal(warnStats.subsidyBps, 1100);
  assert.equal(warnStats.warn, true);

  assert.equal(formatMicroUSD(12_340_000), '$12.34');
  assert.equal(formatBpsPercent(218), '2.18%');
});

test('S7.1 Marketing Guide copy contains zero DB table names or unimplemented future teasers', () => {
  const fullText = MARKETING_GUIDE_ITEMS.map((it) => `${it.title}\n${it.summary}\n${it.steps.join('\n')}`).join('\n');
  assert.equal(fullText.includes('br_treasury'), false, 'must not expose DB table names');
  assert.equal(fullText.includes('mkt_'), false, 'must not expose mkt_ table names');
  assert.equal(fullText.includes('未来可扩展'), false, 'must not list future unimplemented teasers');
  assert.equal(MARKETING_GUIDE_ITEMS.length, 6);
});

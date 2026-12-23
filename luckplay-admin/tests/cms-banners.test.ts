import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ENABLED_BANNERS, validateBannerDraft } from '../src/modules/cms/bannerUtils.ts';

test('validateBannerDraft enforces 5 enabled banner cap per site', () => {
  const err = validateBannerDraft({
    title: '6th Hero',
    image_key: 'tmp/hero6.png',
    link_type: 'NONE',
    link_target: '',
    is_enabled: true,
    existingEnabledCount: MAX_ENABLED_BANNERS,
    wasPreviouslyEnabled: false,
  });
  assert.ok(err && err.includes('5'));

  // Editing an already-enabled banner at 5/5 is allowed
  const okEdit = validateBannerDraft({
    title: 'Existing Hero',
    image_key: 'perm/hero5.png',
    link_type: 'CASHIER',
    link_target: '/cashier',
    is_enabled: true,
    existingEnabledCount: MAX_ENABLED_BANNERS,
    wasPreviouslyEnabled: true,
  });
  assert.equal(okEdit, null);
});

test('validateBannerDraft rejects unsafe links & invalid schedules', () => {
  assert.ok(
    validateBannerDraft({
      title: 'Bad Ext',
      image_key: 'perm/a.png',
      link_type: 'EXTERNAL',
      link_target: 'javascript:alert(1)',
      is_enabled: true,
      existingEnabledCount: 0,
      wasPreviouslyEnabled: false,
    }),
  );

  assert.ok(
    validateBannerDraft({
      title: 'Bad Route',
      image_key: 'perm/a.png',
      link_type: 'ROUTE',
      link_target: '/admin/secret',
      is_enabled: true,
      existingEnabledCount: 0,
      wasPreviouslyEnabled: false,
    }),
  );

  assert.ok(
    validateBannerDraft({
      title: 'Bad Window',
      image_key: 'perm/a.png',
      link_type: 'NONE',
      link_target: '',
      starts_at: '2026-12-25T00:00:00Z',
      ends_at: '2026-12-24T00:00:00Z',
      is_enabled: true,
      existingEnabledCount: 0,
      wasPreviouslyEnabled: false,
    }),
  );

  assert.equal(
    validateBannerDraft({
      title: 'Valid Pack Banner',
      image_key: 'tmp/banner1.png',
      link_type: 'PACK',
      link_target: '128907289221402624',
      starts_at: '2026-12-23T00:00:00Z',
      ends_at: '2026-12-30T00:00:00Z',
      is_enabled: true,
      existingEnabledCount: 2,
      wasPreviouslyEnabled: false,
    }),
    null,
  );
});

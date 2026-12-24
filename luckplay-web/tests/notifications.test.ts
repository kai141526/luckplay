import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatNotificationCopy,
  guestPopupDismissKey,
  sanitizeInternalRoute,
} from '../src/modules/notifications/notificationUtils';

test('sanitizeInternalRoute enforces strict internal whitelist', () => {
  assert.equal(sanitizeInternalRoute('/orders?tab=shipping&shortage_parcel_id=123'), '/orders?tab=shipping&shortage_parcel_id=123');
  assert.equal(sanitizeInternalRoute('/rewards'), '/rewards');
  assert.equal(sanitizeInternalRoute('https://evil.example/phish'), '');
  assert.equal(sanitizeInternalRoute('//evil.example/orders'), '');
  assert.equal(sanitizeInternalRoute('javascript:alert(1)'), '');
  assert.equal(sanitizeInternalRoute('/admin/sites'), '');
});

test('formatNotificationCopy renders localized template params without float drift', () => {
  const copy = formatNotificationCopy(
    {
      id: '1001',
      site_code: 'TH',
      category: 'ACTION_REQUIRED',
      notif_type: 'SHORTAGE_CHOICE_REQUIRED',
      priority: 'URGENT',
      title_key: 'notif.tpl.shortageChoice.title',
      body_key: 'notif.tpl.shortageChoice.body',
      params: { parcel_ref: 'SHP-TH-01', payable_no: 'CMP-01', amount_minor: 50000, currency: 'THB' },
      is_read: false,
      created_at: '2026-12-24T00:00:00Z',
    },
    'zh-Hans',
    2,
    '฿',
    'THB',
  );
  assert.ok(copy.title.includes('SHP-TH-01'));
  assert.ok(copy.body.includes('CMP-01'));
  assert.ok(copy.body.includes('500.00'));
});

test('guestPopupDismissKey distinguishes ONCE vs DAILY_ONCE buckets', () => {
  assert.equal(
    guestPopupDismissKey('TH', { id: '9001', display_frequency: 'ONCE' }, '2026-12-24'),
    'lp_guest_popup_dismiss:TH:9001:ONCE',
  );
  assert.equal(
    guestPopupDismissKey('TH', { id: '9001', display_frequency: 'DAILY_ONCE' }, '2026-12-24'),
    'lp_guest_popup_dismiss:TH:9001:2026-12-24',
  );
});

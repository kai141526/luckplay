import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDispatchStatusLabel,
  interpolateTemplatePreview,
  parseNotificationDeepLink,
  resolveNotificationViewId,
} from '../src/modules/notifications/notificationsApi';

test('interpolateTemplatePreview replaces known placeholders and preserves unknown ones', () => {
  const out = interpolateTemplatePreview('【暴跌熔断】{{sku_name}} 跌幅 {{drop_pct}} ({{unknown}})', {
    sku_name: '喷火龙 ex SAR',
    drop_pct: '-34.2%',
  });
  assert.equal(out, '【暴跌熔断】喷火龙 ex SAR 跌幅 -34.2% ({{unknown}})');
});

test('resolveNotificationViewId falls back safely to ops-notifications for unknown views', () => {
  assert.equal(resolveNotificationViewId('pack-studio'), 'pack-studio');
  assert.equal(resolveNotificationViewId('event-center'), 'event-center');
  assert.equal(resolveNotificationViewId('evil-route'), 'ops-notifications');
  assert.equal(resolveNotificationViewId(''), 'ops-notifications');
});

test('parseNotificationDeepLink parses mobile push query params cleanly', () => {
  assert.deepEqual(parseNotificationDeepLink('?view=ops-notifications&alert_id=9001'), {
    view: 'ops-notifications',
    alertId: '9001',
  });
  assert.deepEqual(parseNotificationDeepLink('?alert_id=9002&goto=pack-studio'), {
    view: 'pack-studio',
    alertId: '9002',
  });
  assert.deepEqual(parseNotificationDeepLink('?alert=9003'), {
    view: 'ops-notifications',
    alertId: '9003',
  });
});

test('formatDispatchStatusLabel maps cooldown and mock statuses cleanly', () => {
  const cd = formatDispatchStatusLabel({ channel_code: 'WHATSAPP', status: 'COOLDOWN_DEDUPED', attempt_count: 1 });
  assert.equal(cd.label, 'WhatsApp 冷却合并');
  assert.equal(cd.cls, 'is-muted');

  const ms = formatDispatchStatusLabel({ channel_code: 'TELEGRAM', status: 'MOCK_SENT', attempt_count: 1 });
  assert.equal(ms.label, 'Telegram 已推(模拟)');
  assert.equal(ms.cls, 'is-wa');
});

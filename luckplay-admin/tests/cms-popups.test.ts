import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findMissingRequiredLocales,
  parseTargetPublicUIDs,
  validateSendScopePayload,
  WHITELIST_ROUTES,
} from '../src/modules/cms/playerPopupsUtils';

test('parseTargetPublicUIDs deduplicates and uppercases mixed separators', () => {
  assert.deepEqual(
    parseTargetPublicUIDs(' usr-1, usr-2\nUSR-1，usr-3 '),
    ['USR-1', 'USR-2', 'USR-3'],
  );
});

test('validateSendScopePayload enforces SINGLE=1, BATCH_UIDS<=200, and ALL_SITE_USERS', () => {
  assert.equal(validateSendScopePayload('SINGLE', 'USR-1').ok, true);
  assert.equal(validateSendScopePayload('SINGLE', 'USR-1, USR-2').ok, false);
  assert.equal(validateSendScopePayload('BATCH_UIDS', '').ok, false);
  const tooMany = Array.from({ length: 201 }, (_, i) => `USR-${i + 1}`).join(',');
  assert.equal(validateSendScopePayload('BATCH_UIDS', tooMany).ok, false);
  assert.equal(validateSendScopePayload('ALL_SITE_USERS', '').ok, true);
});

test('findMissingRequiredLocales catches incomplete 4-language translations before publish', () => {
  const missing = findMissingRequiredLocales(
    ['en', 'th', 'zh-Hans', 'zh-Hant'],
    { en: 'Title', 'zh-Hans': '标题' },
    { en: 'Body', 'zh-Hans': '正文' },
  );
  assert.deepEqual(missing, ['th', 'zh-Hant']);
  assert.ok(WHITELIST_ROUTES.every((r) => r.value === '' || r.value.startsWith('/')));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveInitialLocale, getSupportedMenuLocales, t } from '../src/i18n';
import { publicApiError, ApiError } from '../src/app/api';
import { toFriendlyErrorMessage } from '../src/shared/errorHandler';

test('English is available and is the default without an explicit choice', () => {
  assert.equal(resolveInitialLocale(['th']), 'en');
  assert.deepEqual(getSupportedMenuLocales(['th']), ['th', 'en']);
});

test('discard arbitrary error text and allow translated payout errors', () => {
  for (const err of [new Error('raw error'), publicApiError(422, 'UNKNOWN', { reason: 'UNKNOWN', message: 'raw error' }), new ApiError(422, 'UNKNOWN', 'raw error'),
    publicApiError(422, 'CASHOUT_SPLIT_UNSATISFIABLE', { message: 'leg 1 gross 6300' })]) {
    assert.equal(toFriendlyErrorMessage(err, 'th'), t('th', 'msg.operationFailed'));
  }
  const message = 'The minimum is ฿100.00.';
  const err = publicApiError(422, 'CASHOUT_SPLIT_UNSATISFIABLE', { reason: 'PAYOUT_BELOW_MINIMUM', message });
  assert.equal(toFriendlyErrorMessage(err, 'en'), message);
});

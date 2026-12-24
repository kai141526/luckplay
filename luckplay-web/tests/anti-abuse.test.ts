import test from 'node:test';
import assert from 'node:assert/strict';
import en from '../src/i18n/en.json';
import th from '../src/i18n/th.json';
import zhHans from '../src/i18n/zh-Hans.json';
import zhHant from '../src/i18n/zh-Hant.json';

test('S8.6 web 4-language i18n parity for phone verification & anti-abuse error codes', () => {
  const requiredKeys = [
    'phone.title',
    'phone.reauthTitle',
    'phone.sendCodeBtn',
    'phone.verifyBtn',
    'phone.bannerPrompt',
    'err.DISPOSABLE_EMAIL_NOT_ALLOWED',
    'err.PHONE_VERIFICATION_REQUIRED',
    'err.PHONE_REAUTH_REQUIRED',
    'err.PHONE_ALREADY_BOUND',
    'err.PROMO_RISK_RESTRICTED',
  ];
  for (const k of requiredKeys) {
    assert.ok((en as Record<string, string>)[k], `missing en key ${k}`);
    assert.ok((th as Record<string, string>)[k], `missing th key ${k}`);
    assert.ok((zhHans as Record<string, string>)[k], `missing zh-Hans key ${k}`);
    assert.ok((zhHant as Record<string, string>)[k], `missing zh-Hant key ${k}`);
  }
});

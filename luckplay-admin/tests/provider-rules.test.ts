import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validOptions,
  recordChannels,
  permitted,
  providerRows,
  testNumber,
  toggleCode,
} from '../src/modules/risk/providerRules';

test('site sync, manual additions and persistent exclusions', () => {
  const rules = {
    version: 1,
    is_enabled: true,
    auto_sync_sites: true,
    manual_allow_codes: ['+60'],
    manual_deny_codes: ['+65'],
    sources: { '+66': ['TH'], '+65': ['SG'] },
    effective: [],
  };
  assert.deepEqual(providerRows(rules), ['+60', '+65', '+66']);
  assert.equal(permitted(rules, '+65'), false);
  assert.equal(permitted(rules, '+66'), true);
  rules.auto_sync_sites = false;
  assert.equal(permitted(rules, '+66'), false);
  assert.equal(permitted(rules, '+60'), true);
  rules.manual_deny_codes = toggleCode(rules.manual_deny_codes, '+60');
  assert.equal(permitted(rules, '+60'), false);
  rules.manual_deny_codes = [];
  rules.is_enabled = false;
  assert.equal(permitted(rules, '+60'), false);
});

test('single international test recipient', () => {
  assert.equal(testNumber('+60', '12 345-6789'), '+60123456789');
  for (const number of ['0123456789', '+60123456789', '12345678,12345678', '12']) {
    assert.equal(testNumber('+60', number), '');
  }
});

test('record tabs and optional SMS settings', () => {
  assert.deepEqual(recordChannels, ['PHONE_SMS_OTP', 'EMAIL_OTP', 'WHATSAPP_OTP']);
  assert.ok(validOptions(''));
  assert.ok(validOptions('Sender1', 1000));
  assert.ok(!validOptions('sender id', 2000));
  assert.ok(!validOptions('', 5001));
  assert.ok(!validOptions('', 0));
});

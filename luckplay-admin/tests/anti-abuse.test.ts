import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSybilRuleLabel,
  validateAntiAbusePolicyForm,
  type AntiAbusePolicyConfig,
} from '../src/modules/risk/antiAbuseApi';

const baseValid: AntiAbusePolicyConfig = {
  phone_verify_gate_enabled: true,
  phone_otp_channel: 'WHATSAPP_OTP',
  allowed_calling_codes: ['+66'],
  phone_reauth_payout_minutes: 30,
  phone_cooldown_sec: 60,
  phone_daily_user_cap: 3,
  phone_daily_target_cap: 5, phone_daily_device_cap: 5, phone_daily_channel_cap: 300, sms_paused: false,
  block_disposable_email: true,
  blocked_email_domains: ['burner.test'],
  sybil_flag_threshold: 40,
  sybil_device_crowd_limit: 5,
  sybil_device_referral_limit: 3,
  sybil_many_devices_limit: 5,
  sybil_auto_restrict_enabled: true,
};

test('S8.6 admin anti-abuse policy form validation & rule labels', () => {
  assert.equal(validateAntiAbusePolicyForm(baseValid), null);
  assert.ok(validateAntiAbusePolicyForm({ ...baseValid, allowed_calling_codes: [] }) !== null);
  assert.ok(validateAntiAbusePolicyForm({ ...baseValid, allowed_calling_codes: ['66'] }) !== null);
  assert.ok(validateAntiAbusePolicyForm({ ...baseValid, phone_cooldown_sec: 2 }) !== null);
  assert.ok(validateAntiAbusePolicyForm({ ...baseValid, sybil_flag_threshold: 5 }) !== null);
  assert.ok(formatSybilRuleLabel('CROWDED_DEVICE').includes('同设备'));
  assert.ok(formatSybilRuleLabel('PAYOUT_DEST_COLLISION').includes('收款账户'));
});

test('S9.3 quota bounds and invalid numeric inputs', () => {
  for (const value of [0, -1, 1.5, 51, NaN]) {
    assert.ok(validateAntiAbusePolicyForm({ ...baseValid, phone_daily_device_cap: value }));
  }
  assert.ok(validateAntiAbusePolicyForm({ ...baseValid, phone_daily_channel_cap: 1000001 }));
  assert.equal(validateAntiAbusePolicyForm({ ...baseValid, sms_paused: true, phone_daily_device_cap: 50 }), null);
});

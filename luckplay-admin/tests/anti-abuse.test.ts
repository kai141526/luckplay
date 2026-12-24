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
  phone_daily_target_cap: 5,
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

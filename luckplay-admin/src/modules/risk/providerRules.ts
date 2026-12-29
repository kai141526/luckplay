export type ProviderRules = {
  config_json?: { sender_id?: string; timeout_ms?: number };
  version: number;
  is_enabled: boolean;
  auto_sync_sites: boolean;
  manual_allow_codes: string[];
  manual_deny_codes: string[];
  sources: Record<string, string[]>;
  effective: string[];
};
export const providerRows = (v: ProviderRules) =>
  Array.from(new Set([...Object.keys(v.sources), ...v.manual_allow_codes, ...v.manual_deny_codes])).sort();
export function permitted(v: ProviderRules, code: string) {
  return (
    v.is_enabled &&
    !v.manual_deny_codes.includes(code) &&
    (v.manual_allow_codes.includes(code) || (v.auto_sync_sites && !!v.sources[code]?.length))
  );
}
export function toggleCode(values: string[], code: string) {
  return values.includes(code) ? values.filter((v) => v !== code) : [...values, code];
}
export function testNumber(code: string, local: string) {
  const digits = local.replace(/[ ()-]/g, '');
  return /^[1-9][0-9]+$/.test(digits) && /^\+[1-9]\d{7,14}$/.test(code + digits) ? code + digits : '';
}

export const recordChannels = ['PHONE_SMS_OTP', 'EMAIL_OTP', 'WHATSAPP_OTP'];
export const providerCodes = ['SMTP', 'AWS_SES', 'SENDGRID'];
export function validOptions(sender: string, ms?: number) {
  return (
    (!sender || /^[a-zA-Z0-9]{1,20}$/.test(sender)) &&
    (ms === undefined || (Number.isInteger(ms) && ms >= 1000 && ms <= 5000))
  );
}

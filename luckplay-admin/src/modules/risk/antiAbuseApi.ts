import { adminFetch, type SitePolicy } from '../../app/api';

export interface SybilReasonDTO {
  rule: string;
  points: number;
  detail: string;
}

export interface FlaggedUserRowDTO {
  user_id: string;
  public_uid: string;
  site_code: string;
  account_mode: string;
  is_frozen: boolean;
  phone_verified: boolean;
  phone_masked?: string;
  is_internal_exempt: boolean;
  sybil_score: number;
  flagged_sybil: boolean;
  sybil_reviewed: boolean;
  promo_restricted: boolean;
  auto_restricted: boolean;
  restriction_reason?: string;
  reasons: SybilReasonDTO[];
  device_count: number;
  last_scored_at?: string;
  updated_at: string;
}

export interface SignalEventDTO {
  id: string;
  site_code: string;
  user_id: string;
  signal_type: string;
  fingerprint_hint: string;
  peer_public_uid?: string;
  points_hint: number;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface DeviceClusterPeerDTO {
  user_id: string;
  public_uid: string;
  device_hash_hint: string;
  flagged_sybil: boolean;
  sybil_reviewed: boolean;
  is_frozen: boolean;
}

export interface UserSignalsDetailDTO {
  profile: FlaggedUserRowDTO;
  signals: SignalEventDTO[];
  shared_device_peers: DeviceClusterPeerDTO[];
}

export interface AntiAbusePolicyConfig {
  phone_verify_gate_enabled: boolean;
  phone_otp_channel: 'WHATSAPP_OTP' | 'PHONE_SMS_OTP';
  allowed_calling_codes: string[];
  phone_reauth_payout_minutes: number;
  phone_cooldown_sec: number;
  phone_daily_user_cap: number;
  phone_daily_target_cap: number;
  phone_daily_device_cap: number;
  phone_daily_channel_cap: number;
  sms_paused: boolean;
  block_disposable_email: boolean;
  blocked_email_domains: string[];
  sybil_flag_threshold: number;
  sybil_device_crowd_limit: number;
  sybil_device_referral_limit: number;
  sybil_many_devices_limit: number;
  sybil_auto_restrict_enabled: boolean;
}

export interface AntiAbusePolicyStateResponse {
  site_code: string;
  has_policy: boolean;
  effective: AntiAbusePolicyConfig;
  active_policy: SitePolicy | null;
  history: SitePolicy[];
  recommended_th: AntiAbusePolicyConfig;
}

export interface SybilScanResultDTO {
  trigger_source?: string;
  sites_scanned?: number;
  users_scanned?: number;
  newly_flagged?: number;
  cleared?: number;
  restricted?: number;
  skipped_already_running?: boolean;
}

export const SYBIL_RULE_LABELS: Record<string, string> = {
  PAYOUT_DEST_COLLISION: '收款账户跨号碰撞 (+50)',
  PHONE_COLLISION: '手机号跨号碰撞 (+50)',
  CROWDED_DEVICE: '同设备多号聚集 (+40)',
  REFERRAL_SHARED_DEVICE: '同设备拉新闭环 (+50)',
  MANY_DEVICES: '单号多设备异常 (+15)',
  DEVICE_SYBIL_INHERIT: '继承标红设备风险 (+40)',
  DISPOSABLE_EMAIL_BLOCKED: '一次性邮箱拦截',
};

export function formatSybilRuleLabel(rule: string): string {
  return SYBIL_RULE_LABELS[rule] ?? rule;
}

export function validateAntiAbusePolicyForm(cfg: AntiAbusePolicyConfig): string | null {
  if (!cfg.allowed_calling_codes || cfg.allowed_calling_codes.length === 0) {
    return '至少配置 1 个允许的国际区号（如 +66）';
  }
  for (const c of cfg.allowed_calling_codes) {
    if (!/^\+\d{1,4}$/.test(c.trim())) {
      return `无效区号格式：${c}（示例：+66）`;
    }
  }
  if (cfg.phone_reauth_payout_minutes < 0 || cfg.phone_reauth_payout_minutes > 1440) {
    return '绑卡二次验证窗口必须在 0 ~ 1440 分钟之间';
  }
  if ([cfg.phone_daily_user_cap, cfg.phone_daily_target_cap, cfg.phone_daily_device_cap].some(v => !Number.isInteger(v) || v < 1 || v > 50)) return '账号、号码、设备日上限均须为 1–50 的整数';
  if (!Number.isInteger(cfg.phone_daily_channel_cap) || cfg.phone_daily_channel_cap < 1 || cfg.phone_daily_channel_cap > 1000000) return '通道日上限须为 1–1000000 的整数';
  if (!Number.isInteger(cfg.phone_cooldown_sec) || cfg.phone_cooldown_sec < 5 || cfg.phone_cooldown_sec > 3600) {
    return '发码冷却必须在 5 ~ 3600 秒之间';
  }
  if (cfg.sybil_flag_threshold < 10 || cfg.sybil_flag_threshold > 500) {
    return '女巫标红分数阈值必须在 10 ~ 500 之间';
  }
  if (cfg.sybil_device_crowd_limit < 2 || cfg.sybil_device_crowd_limit > 50) {
    return '拥挤设备账号数阈值必须在 2 ~ 50 之间';
  }
  return null;
}

export function fetchFlaggedUsers(
  siteCode: string,
  filter: string,
  q: string,
  limit = 50,
): Promise<{ items: FlaggedUserRowDTO[]; site_code: string }> {
  const qs = new URLSearchParams({ site_code: siteCode, filter, limit: String(limit) });
  if (q.trim()) qs.set('q', q.trim());
  return adminFetch(`/api/v1/admin/risk/anti-abuse/flagged?${qs.toString()}`);
}

export function fetchUserSignals(userId: string): Promise<UserSignalsDetailDTO> {
  return adminFetch(`/api/v1/admin/risk/anti-abuse/users/${encodeURIComponent(userId)}/signals`);
}

export function submitUserReview(
  userId: string,
  payload: {
    sybil_reviewed?: boolean;
    promo_restricted?: boolean;
    clear_auto_restrict?: boolean;
    freeze_account?: boolean;
    reason: string;
  },
): Promise<FlaggedUserRowDTO> {
  return adminFetch(`/api/v1/admin/risk/anti-abuse/users/${encodeURIComponent(userId)}/review`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function submitPhoneOverride(
  userId: string,
  payload: {
    is_internal_exempt?: boolean;
    mark_phone_verified?: boolean;
    phone_e164?: string;
    reason: string;
  },
): Promise<FlaggedUserRowDTO> {
  return adminFetch(`/api/v1/admin/risk/anti-abuse/users/${encodeURIComponent(userId)}/phone-override`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchAntiAbusePolicy(siteCode: string): Promise<AntiAbusePolicyStateResponse> {
  return adminFetch(`/api/v1/admin/risk/anti-abuse/policy?site_code=${encodeURIComponent(siteCode)}`);
}

export function publishAntiAbusePolicy(
  siteCode: string,
  expectedVersion: number,
  config: AntiAbusePolicyConfig,
): Promise<SitePolicy> {
  return adminFetch('/api/v1/admin/risk/anti-abuse/policy', {
    method: 'PUT',
    body: JSON.stringify({
      site_code: siteCode,
      expected_version: expectedVersion,
      config_json: config,
    }),
  });
}

export function triggerSybilScan(): Promise<SybilScanResultDTO> {
  return adminFetch('/api/v1/admin/risk/anti-abuse/scan', {
    method: 'POST',
  });
}

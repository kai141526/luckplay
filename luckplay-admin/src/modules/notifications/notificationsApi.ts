import { adminFetch } from '../../app/api';
import type { AdminViewId } from '../../app/menuConfig';

export type AlertSeverity = 'INFO' | 'WARN' | 'CRITICAL';
export type AlertStatus = 'OPEN' | 'ACKED' | 'RESOLVED';
export type ChannelAdapterMode = 'RESERVED' | 'MOCK_SANDBOX' | 'LIVE';
export type ChannelHealthStatus = 'UNCHECKED' | 'READY' | 'UNAVAILABLE';

export interface NotificationSummary {
  unread_count: number;
  critical_open_count: number;
  acked_count: number;
  resolved_count: number;
  total_count: number;
  latest_critical_id?: string;
}

export interface NotificationDispatch {
  channel_code: string;
  status: 'PENDING' | 'SENT' | 'MOCK_SENT' | 'COOLDOWN_DEDUPED' | 'FAILED' | 'SKIPPED';
  attempt_count: number;
  error_summary?: string;
  sent_at?: string;
}

export interface NotificationItem {
  id: string;
  site_code: string;
  category: string;
  template_code: string;
  severity: AlertSeverity;
  ref_type: string;
  ref_id: string;
  title: string;
  body: string;
  target_view: string;
  target_params?: Record<string, unknown>;
  status: AlertStatus;
  read_by_me: boolean;
  acked_by?: string;
  acked_by_name?: string;
  acked_at?: string;
  resolved_by?: string;
  resolved_by_name?: string;
  resolved_at?: string;
  resolve_note?: string;
  dispatches: NotificationDispatch[];
  created_at: string;
}

export interface ListNotificationsResponse {
  items: NotificationItem[];
  next_cursor?: string;
  has_more: boolean;
}

export interface NotificationTemplate {
  id: string;
  template_code: string;
  display_name: string;
  severity: AlertSeverity;
  target_view: string;
  allowed_vars: string[];
  title_i18n: Record<string, string>;
  body_i18n: Record<string, string>;
  cooldown_sec: number;
  visible_roles: string[];
  extra_operator_ids: string[];
  external_channels: string[];
  is_locked_enabled: boolean;
  is_enabled: boolean;
  updated_at: string;
}

export interface RoleOption {
  role_code: string;
  role_name: string;
  description: string;
}

export interface OperatorOption {
  id: string;
  username: string;
  display_name: string;
  is_super_admin: boolean;
  allowed_sites: string[];
}

export interface AudienceOptions {
  roles: RoleOption[];
  operators: OperatorOption[];
}

export interface NotificationChannel {
  id: string;
  channel_code: string;
  display_name: string;
  provider_note: string;
  adapter_mode: ChannelAdapterMode;
  min_severity: AlertSeverity;
  target_summary: string;
  config_json: Record<string, unknown>;
  is_enabled: boolean;
  health_status: ChannelHealthStatus;
  health_error?: string;
  last_checked_at?: string;
  last_test_at?: string;
  last_test_status?: string;
  updated_at: string;
}

export interface ProbeChannelResult {
  channel: NotificationChannel;
  ok: boolean;
  required_env_vars?: string[];
  missing_env_vars?: string[];
  reason?: string;
}

export interface TestChannelResult {
  channel: NotificationChannel;
  status: string;
  provider_msg_id?: string;
  preview_text?: string;
  error_summary?: string;
}

export interface DeepLinkJumpBanner {
  alertId: string;
  severity: AlertSeverity;
  refId: string;
  targetView: AdminViewId;
  title: string;
}

export const QUICK_RESOLVE_PRESETS = [
  '已核对行情凭证，人工重上新版本',
  '已完成补仓并恢复卡包发售',
  '已完成复核/双签放行',
  '确认误报或已手动兜底处理',
];

export const EXTERNAL_CHANNEL_LABELS: Record<string, string> = {
  WHATSAPP: 'WhatsApp',
  TELEGRAM: 'Telegram',
  SLACK: 'Slack',
  LARK: '飞书',
  EMAIL: '邮件',
};

export const TARGET_VIEW_LABELS: Record<string, string> = {
  'pack-studio': 'Pack Studio 组包',
  'tcg-stock': '主仓与库位 WMS',
  'tcg-catalog': '商品库与评级卡',
  'ops-oracle': '外部行情与比价',
  'ops-jobs': '后台任务调度',
  'event-center': '异步事件中心',
  'cashout-review': '折现审批与风控抽屉',
  treasury: '资金储备注资',
  procurement: '待买清单与签收',
  fulfillment: '发货工作台',
  'ops-notifications': '通知与告警中心',
};

const VALID_VIEWS = new Set<string>([
  'sites',
  'policies',
  'fx-rates',
  'treasury',
  'tcg-catalog',
  'tcg-stock',
  'pack-studio',
  'cashout-review',
  'risk-anti-abuse',
  'anomaly-audit',
  'shipping-zones',
  'procurement',
  'fulfillment',
  'mkt-overview',
  'mkt-campaigns',
  'mkt-vouchers',
  'mkt-redeem',
  'growth-c2c',
  'cms-banners',
  'cms-faq',
  'event-center',
  'pnl-wide',
  'ops-notifications',
  'ops-oracle',
  'ops-jobs',
]);

export function resolveNotificationViewId(rawView?: string): AdminViewId {
  const v = (rawView ?? '').trim();
  if (VALID_VIEWS.has(v)) {
    return v as AdminViewId;
  }
  return 'ops-notifications';
}

export function interpolateTemplatePreview(template: string, vars: Record<string, string>): string {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    return vars[key] != null ? vars[key] : `{{${key}}}`;
  });
}

export function formatDispatchStatusLabel(d: NotificationDispatch): { label: string; cls: string } {
  const ch = EXTERNAL_CHANNEL_LABELS[d.channel_code] ?? d.channel_code;
  switch (d.status) {
    case 'SENT':
      return { label: `${ch} 已推 ✓`, cls: 'is-ok' };
    case 'MOCK_SENT':
      return { label: `${ch} 已推(模拟)`, cls: 'is-wa' };
    case 'COOLDOWN_DEDUPED':
      return { label: `${ch} 冷却合并`, cls: 'is-muted' };
    case 'FAILED':
      return { label: `${ch} 推送失败`, cls: 'is-err' };
    default:
      return { label: `${ch} 跳过`, cls: 'is-muted' };
  }
}

export function parseNotificationDeepLink(search: string): { view?: AdminViewId; alertId?: string } {
  const params = new URLSearchParams(search);
  const rawView = params.get('goto') || params.get('view') || '';
  const alertId = (params.get('alert_id') || params.get('alert') || '').trim();
  const out: { view?: AdminViewId; alertId?: string } = {};
  if (rawView && VALID_VIEWS.has(rawView)) {
    out.view = rawView as AdminViewId;
  } else if (alertId) {
    out.view = 'ops-notifications';
  }
  if (alertId) {
    out.alertId = alertId;
  }
  return out;
}

export function fetchNotificationSummary(siteCode?: string): Promise<NotificationSummary> {
  const qs = siteCode ? `?site_code=${encodeURIComponent(siteCode)}` : '';
  return adminFetch<NotificationSummary>(`/api/v1/admin/notifications/summary${qs}`);
}

export function fetchNotifications(params: {
  siteCode?: string;
  severity?: string;
  status?: string;
  readState?: string;
  q?: string;
  locale?: string;
  cursor?: string;
  limit?: number;
}): Promise<ListNotificationsResponse> {
  const sp = new URLSearchParams();
  if (params.siteCode) sp.set('site_code', params.siteCode);
  if (params.severity && params.severity !== 'ALL') sp.set('severity', params.severity);
  if (params.status && params.status !== 'ALL') sp.set('status', params.status);
  if (params.readState && params.readState !== 'ALL') sp.set('read_state', params.readState);
  if (params.q && params.q.trim()) sp.set('q', params.q.trim());
  if (params.locale) sp.set('locale', params.locale);
  if (params.cursor) sp.set('cursor', params.cursor);
  if (params.limit) sp.set('limit', String(params.limit));
  const qs = sp.toString();
  return adminFetch<ListNotificationsResponse>(`/api/v1/admin/notifications${qs ? `?${qs}` : ''}`);
}

export function markNotificationRead(id: string): Promise<{ read_by_me: boolean }> {
  return adminFetch(`/api/v1/admin/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export function markNotificationUnread(id: string): Promise<{ read_by_me: boolean }> {
  return adminFetch(`/api/v1/admin/notifications/${encodeURIComponent(id)}/read`, { method: 'DELETE' });
}

export function markAllNotificationsRead(siteCode?: string): Promise<{ marked_count: number }> {
  const qs = siteCode ? `?site_code=${encodeURIComponent(siteCode)}` : '';
  return adminFetch(`/api/v1/admin/notifications/read-all${qs}`, { method: 'POST' });
}

export function ackNotification(id: string): Promise<{ status: string }> {
  return adminFetch(`/api/v1/admin/notifications/${encodeURIComponent(id)}/ack`, { method: 'POST' });
}

export function resolveNotification(id: string, resolveNote: string): Promise<{ status: string }> {
  return adminFetch(`/api/v1/admin/notifications/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ resolve_note: resolveNote }),
  });
}

export function fetchNotificationTemplates(): Promise<{ items: NotificationTemplate[] }> {
  return adminFetch('/api/v1/admin/notification-templates');
}

export function updateNotificationTemplate(
  templateCode: string,
  payload: {
    title_i18n: Record<string, string>;
    body_i18n: Record<string, string>;
    cooldown_sec: number;
    visible_roles: string[];
    extra_operator_ids: string[];
    external_channels: string[];
    is_enabled: boolean;
  },
): Promise<NotificationTemplate> {
  return adminFetch(`/api/v1/admin/notification-templates/${encodeURIComponent(templateCode)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function fetchAudienceOptions(): Promise<AudienceOptions> {
  return adminFetch('/api/v1/admin/notification-audience-options');
}

export function fetchNotificationChannels(): Promise<{ items: NotificationChannel[] }> {
  return adminFetch('/api/v1/admin/notification-channels');
}

export function updateNotificationChannel(
  channelCode: string,
  payload: {
    adapter_mode: ChannelAdapterMode;
    min_severity: AlertSeverity;
    target_summary: string;
    config_json?: Record<string, unknown>;
    is_enabled: boolean;
  },
): Promise<ProbeChannelResult> {
  return adminFetch(`/api/v1/admin/notification-channels/${encodeURIComponent(channelCode)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function toggleNotificationChannel(channelCode: string, isEnabled: boolean): Promise<ProbeChannelResult> {
  return adminFetch(`/api/v1/admin/notification-channels/${encodeURIComponent(channelCode)}/toggle`, {
    method: 'POST',
    body: JSON.stringify({ is_enabled: isEnabled }),
  });
}

export function probeNotificationChannel(channelCode: string, adapterMode?: ChannelAdapterMode): Promise<ProbeChannelResult> {
  return adminFetch(`/api/v1/admin/notification-channels/${encodeURIComponent(channelCode)}/probe`, {
    method: 'POST',
    body: JSON.stringify(adapterMode ? { adapter_mode: adapterMode } : {}),
  });
}

export function testNotificationChannel(channelCode: string): Promise<TestChannelResult> {
  return adminFetch(`/api/v1/admin/notification-channels/${encodeURIComponent(channelCode)}/test`, {
    method: 'POST',
  });
}

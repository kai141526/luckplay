import { adminFetch } from '../../app/api';

export interface EscrowPoolDTO {
  pool_code: string;
  site_code: string;
  currency: string;
  budget_total_micro_usd: number;
  reserved_micro_usd: number;
  consumed_micro_usd: number;
  available_micro_usd: number;
  status: string;
  version: number;
  updated_at: string;
}

export interface PendingPoolFundDTO {
  approval_id: string;
  approval_no: string;
  site_code: string;
  pool_code: string;
  add_micro_usd: number;
  currency: string;
  maker_operator_id: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export interface SubsidyOverviewDTO {
  site_code: string;
  currency: string;
  rolling_7d_subsidy_micro_usd: number;
  rolling_7d_paid_micro_usd: number;
  rolling_7d_subsidy_bps: number;
  warning_threshold_bps: number;
  warning_exceeded: boolean;
}

export interface RewardGrantDTO {
  id: string;
  grant_no: string;
  site_code: string;
  user_id: string;
  campaign_domain: string;
  campaign_id: string;
  grant_kind: 'CREDIT' | 'VOUCHER' | string;
  currency: string;
  face_value_minor: number;
  cost_micro_usd: number;
  credit_bucket?: string;
  escrow_pool_code: string;
  detail_label: string;
  created_at: string;
}

export interface VoucherTemplateDTO {
  id: string;
  template_code: string;
  site_code: string;
  currency: string;
  apply_domain: 'SHIPPING' | 'TOPUP' | string;
  voucher_type: 'SHIPPING_1BOX_FREE' | 'TOPUP_BONUS' | string;
  name: string;
  benefit_spec_json: Record<string, number>;
  default_expire_days: number;
  guarantee_micro_usd: number;
  escrow_pool_code: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | string;
  version: number;
  updated_at: string;
}

export interface MarketingOverviewResponseDTO {
  subsidy: SubsidyOverviewDTO;
  escrow_pools: EscrowPoolDTO[];
  pending_fund_orders: PendingPoolFundDTO[];
}

export interface AdminUserVoucherDTO {
  id: string;
  voucher_no: string;
  site_code: string;
  user_id: string;
  currency: string;
  apply_domain: string;
  voucher_type: string;
  title: string;
  benefit_spec_json: Record<string, number>;
  guarantee_micro_usd: number;
  escrow_pool_code: string;
  source_type: string;
  status: string;
  used_discount_minor: number;
  expires_at: string;
  void_reason?: string;
  created_at: string;
}

export interface CampaignDTO {
  id: string;
  campaign_code: string;
  site_code: string;
  campaign_type: string;
  currency: string;
  title: string;
  rule_config_json: {
    min_topup_minor: number;
    bonus_bps: number;
    max_bonus_minor: number;
    max_uses_per_user: number;
  };
  priority: number;
  escrow_pool_code: string;
  starts_at: string;
  ends_at: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ENDED' | string;
  version: number;
  updated_at: string;
}

export interface WeeklyDayConfigDTO {
  day_no: number;
  reward_type: 'CREDITS' | 'SHIPPING_1BOX_FREE' | 'TOPUP_BONUS' | string;
  template_id?: string;
  amount_minor: number;
  guarantee_micro_usd?: number;
  expire_days?: number;
  benefit_spec_json?: Record<string, number>;
  is_grand_prize: boolean;
  label_i18n?: Record<string, string>;
}

export interface WeeklyLoginWeekDTO {
  id: string;
  site_code: string;
  week_start_date: string;
  currency: string;
  min_topup_minor: number;
  escrow_pool_code: string;
  days: WeeklyDayConfigDTO[];
  status: string;
  version: number;
  locked_days?: number[];
  full_claim_cost_minor: number;
  subsidy_rate_bps: number;
  subsidy_warning_exceeded: boolean;
  updated_at: string;
}

export interface RedeemCodeDTO {
  id: string;
  site_code: string;
  code_mask: string;
  plain_code_once?: string;
  campaign_label: string;
  currency: string;
  reward_kind: string;
  reward_minor: number;
  require_first_deposit: boolean;
  max_uses: number;
  used_count: number;
  escrow_pool_code: string;
  starts_at: string;
  expires_at: string;
  status: string;
  version: number;
  created_at: string;
}

export interface RedeemClaimDTO {
  id: string;
  claim_no: string;
  public_uid: string;
  code_mask: string;
  currency: string;
  reward_minor: number;
  credit_bucket: string;
  claimed_at: string;
}

export interface TargetUserRowDTO {
  user_id: string;
  public_uid: string;
  site_code: string;
  is_frozen: boolean;
  first_deposit_completed: boolean;
  created_at: string;
}

export interface AdminGrantDTO {
  id: string;
  ticket_no: string;
  site_code: string;
  grant_type: 'DIRECT_CREDIT' | 'VOUCHER' | string;
  target_user_id: string;
  target_public_uid: string;
  currency: string;
  amount_minor: number;
  guarantee_micro_usd: number;
  escrow_pool_code: string;
  reason: string;
  approval_id: string;
  maker_operator_id: string;
  checker_operator_id?: string;
  status: string;
  executed_bucket?: string;
  created_at: string;
}

// ==================== Operator-Friendly Formatters & Validators (Zero Engineering Jargon) ====================

export function formatMicroUSD(micro: number): string {
  const neg = micro < 0;
  const abs = Math.abs(Math.trunc(micro || 0));
  const whole = Math.floor(abs / 1_000_000);
  const frac = String(Math.floor((abs % 1_000_000) / 10_000)).padStart(2, '0');
  return `${neg ? '-' : ''}$${whole.toLocaleString('en-US')}.${frac}`;
}

export function formatMinorUnits(minor: number, decimals = 2, symbol = ''): string {
  const neg = minor < 0;
  const abs = Math.abs(Math.trunc(minor || 0));
  const factor = Math.pow(10, decimals);
  const whole = Math.floor(abs / factor);
  const frac = decimals > 0 ? `.${String(abs % factor).padStart(decimals, '0')}` : '';
  return `${neg ? '-' : ''}${symbol}${whole.toLocaleString('en-US')}${frac}`;
}

export function formatBpsPercent(bps: number): string {
  return `${((bps || 0) / 100).toFixed(2)}%`;
}

/** Formats a Date or ISO UTC string into browser-local YYYY-MM-DDTHH:mm for <input type="datetime-local"> without TZ shift. */
export function toLocalDatetimeInput(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function domainLabel(domain: string): string {
  switch (domain) {
    case 'FIRST_DEPOSIT':
      return '首充礼遇';
    case 'TOPUP_PERIOD':
      return '限时充值加赠';
    case 'TOPUP_VOUCHER':
      return '充值加赠券';
    case 'WEEKLY_CHECKIN':
      return '每周 7 日签到';
    case 'REDEEM_CODE':
      return '口令兑换码';
    case 'ADMIN_GRANT':
      return '后台定向发放';
    case 'SHORTAGE_REISSUE':
      return '缺货补发运费券';
    default:
      return domain;
  }
}

export function voucherTypeLabel(vType: string): string {
  switch (vType) {
    case 'SHIPPING_1BOX_FREE':
      return '1 箱免运费券';
    case 'TOPUP_BONUS':
      return '充值加赠券';
    default:
      return vType;
  }
}

export function voucherStatusLabel(status: string): { text: string; tone: 'green' | 'amber' | 'gray' | 'red' } {
  switch (status) {
    case 'AVAILABLE':
      return { text: '可用', tone: 'green' };
    case 'LOCKED':
      return { text: '锁定中', tone: 'amber' };
    case 'USED':
      return { text: '已核销', tone: 'gray' };
    case 'EXPIRED':
      return { text: '已过期', tone: 'gray' };
    case 'VOIDED':
      return { text: '已作废', tone: 'red' };
    case 'REFUNDED_REISSUED':
      return { text: '缺货已退补', tone: 'gray' };
    default:
      return { text: status, tone: 'gray' };
  }
}

export function validateTopupBonusRule(input: {
  min_topup_minor: number;
  bonus_bps: number;
  max_bonus_minor: number;
  max_uses_per_user?: number;
}): string | null {
  if (!Number.isInteger(input.min_topup_minor) || input.min_topup_minor <= 0) {
    return '最低充值金额必须为大于 0 的整数（最小货币单位）';
  }
  if (!Number.isInteger(input.bonus_bps) || input.bonus_bps < 1 || input.bonus_bps > 5000) {
    return '加赠比例需在 0.01% ~ 50.00% 之间';
  }
  if (!Number.isInteger(input.max_bonus_minor) || input.max_bonus_minor <= 0) {
    return '单笔最高赠金必须为大于 0 的整数';
  }
  if (input.max_uses_per_user !== undefined && (!Number.isInteger(input.max_uses_per_user) || input.max_uses_per_user < 1)) {
    return '每人限参与次数必须 >= 1';
  }
  return null;
}

export function computeWeeklyFullSubsidy(minTopupMinor: number, days: WeeklyDayConfigDTO[]): {
  fullCostMinor: number;
  subsidyBps: number;
  warn: boolean;
} {
  const fullCostMinor = days.reduce((acc, d) => acc + Math.max(0, Math.trunc(d.amount_minor || 0)), 0);
  if (minTopupMinor <= 0 || fullCostMinor <= 0) {
    return { fullCostMinor, subsidyBps: 0, warn: false };
  }
  const subsidyBps = Math.floor((fullCostMinor * 10000) / minTopupMinor);
  return { fullCostMinor, subsidyBps, warn: subsidyBps > 1000 };
}

// ==================== Admin Marketing HTTP Client ====================

export const marketingAdminApi = {
  getOverview: (siteCode: string) =>
    adminFetch<MarketingOverviewResponseDTO>(`/api/v1/admin/marketing/overview?site_code=${encodeURIComponent(siteCode)}`),

  listPools: (siteCode: string) =>
    adminFetch<{ items: EscrowPoolDTO[] }>(`/api/v1/admin/marketing/escrow-pools?site_code=${encodeURIComponent(siteCode)}`),

  createPool: (siteCode: string, poolCode: string) =>
    adminFetch<EscrowPoolDTO>('/api/v1/admin/marketing/escrow-pools', {
      method: 'POST',
      body: JSON.stringify({ site_code: siteCode, pool_code: poolCode }),
    }),

  requestFundPool: (payload: { site_code: string; pool_code: string; add_micro_usd: number; note: string }) =>
    adminFetch<PendingPoolFundDTO>('/api/v1/admin/marketing/escrow-pools/fund-request', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listPendingFunds: (siteCode: string) =>
    adminFetch<{ items: PendingPoolFundDTO[] }>(
      `/api/v1/admin/marketing/escrow-pools/fund-approvals?site_code=${encodeURIComponent(siteCode)}`,
    ),

  approveFundPool: (approvalId: string) =>
    adminFetch<EscrowPoolDTO>(`/api/v1/admin/marketing/escrow-pools/fund-approvals/${encodeURIComponent(approvalId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  rejectFundPool: (approvalId: string, reason: string) =>
    adminFetch<{ rejected: boolean }>(`/api/v1/admin/marketing/escrow-pools/fund-approvals/${encodeURIComponent(approvalId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  listGrants: (siteCode: string, domain = '', cursor = '', limit = 30) => {
    const qs = new URLSearchParams({ site_code: siteCode, limit: String(limit) });
    if (domain) qs.set('campaign_domain', domain);
    if (cursor) qs.set('cursor', cursor);
    return adminFetch<{ items: RewardGrantDTO[]; next_cursor?: string; has_more: boolean }>(
      `/api/v1/admin/marketing/grants?${qs.toString()}`,
    );
  },

  listCampaigns: (siteCode: string) =>
    adminFetch<{ items: CampaignDTO[] }>(`/api/v1/admin/marketing/campaigns?site_code=${encodeURIComponent(siteCode)}`),

  upsertCampaign: (payload: Record<string, unknown>) =>
    adminFetch<CampaignDTO>('/api/v1/admin/marketing/campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listWeekly: (siteCode: string) =>
    adminFetch<{ items: WeeklyLoginWeekDTO[] }>(`/api/v1/admin/marketing/weekly-login?site_code=${encodeURIComponent(siteCode)}`),

  upsertWeekly: (payload: Record<string, unknown>) =>
    adminFetch<WeeklyLoginWeekDTO>('/api/v1/admin/marketing/weekly-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listVoucherTemplates: (siteCode: string) =>
    adminFetch<{ items: VoucherTemplateDTO[] }>(
      `/api/v1/admin/marketing/voucher-templates?site_code=${encodeURIComponent(siteCode)}`,
    ),

  upsertVoucherTemplate: (payload: Record<string, unknown>) =>
    adminFetch<VoucherTemplateDTO>('/api/v1/admin/marketing/voucher-templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listUserVouchers: (siteCode: string, status = '') => {
    const qs = new URLSearchParams({ site_code: siteCode, limit: '50' });
    if (status) qs.set('status', status);
    return adminFetch<{ items: AdminUserVoucherDTO[] }>(`/api/v1/admin/marketing/vouchers?${qs.toString()}`);
  },

  voidVoucher: (voucherId: string, reason: string) =>
    adminFetch<AdminUserVoucherDTO>(`/api/v1/admin/marketing/vouchers/${encodeURIComponent(voucherId)}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  searchUsers: (siteCode: string, q: string) =>
    adminFetch<{ items: TargetUserRowDTO[] }>(
      `/api/v1/admin/marketing/users/search?site_code=${encodeURIComponent(siteCode)}&q=${encodeURIComponent(q)}`,
    ),

  listAdminGrants: (siteCode: string, grantType = '') => {
    const qs = new URLSearchParams({ site_code: siteCode, limit: '50' });
    if (grantType) qs.set('grant_type', grantType);
    return adminFetch<{ items: AdminGrantDTO[] }>(`/api/v1/admin/marketing/admin-grants?${qs.toString()}`);
  },

  createAdminGrant: (payload: Record<string, unknown>) =>
    adminFetch<AdminGrantDTO>('/api/v1/admin/marketing/admin-grants', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveAdminGrant: (id: string) =>
    adminFetch<AdminGrantDTO>(`/api/v1/admin/marketing/admin-grants/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  rejectAdminGrant: (id: string, reason: string) =>
    adminFetch<AdminGrantDTO>(`/api/v1/admin/marketing/admin-grants/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  listRedeemCodes: (siteCode: string) =>
    adminFetch<{ items: RedeemCodeDTO[] }>(`/api/v1/admin/marketing/redeem-codes?site_code=${encodeURIComponent(siteCode)}`),

  createRedeemCode: (payload: Record<string, unknown>) =>
    adminFetch<RedeemCodeDTO>('/api/v1/admin/marketing/redeem-codes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleRedeemCode: (id: string, status: 'ACTIVE' | 'PAUSED') =>
    adminFetch<RedeemCodeDTO>(`/api/v1/admin/marketing/redeem-codes/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  listRedeemClaims: (id: string) =>
    adminFetch<{ items: RedeemClaimDTO[] }>(`/api/v1/admin/marketing/redeem-codes/${encodeURIComponent(id)}/claims`),
};

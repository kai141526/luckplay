import {
  formatBpsToPercent,
  formatMicroToInput,
  formatMinorToInput,
  formatPermilleToPercent,
  parseMajorToMinor,
  parsePercentToBps,
  parsePercentToPermille,
  parseUSDToMicro,
} from '../../shared/moneyUnits';

export const POLICY_PURPOSES = [
  'TOPUP',
  'FIRST_DEPOSIT',
  'CASHOUT',
  'SHIPPING',
  'PACK_MARGIN',
  'WRITEOFF',
  'ANTI_ABUSE',
] as const;

export type PolicyPurpose = (typeof POLICY_PURPOSES)[number];

export interface PurposeMeta {
  code: PolicyPurpose;
  label: string;
  tip: string;
}

export const POLICY_PURPOSE_META: Record<PolicyPurpose, PurposeMeta> = {
  TOPUP: {
    code: 'TOPUP',
    label: '充值通道',
    tip: '控制本站点收银台是否开放充值、支付报价过期时间，以及各法币/USDT 充值通道的单笔限额与冷却期。',
  },
  FIRST_DEPOSIT: {
    code: 'FIRST_DEPOSIT',
    label: '首充解锁',
    tip: '控制新用户首次充值解锁赠金/折现资格的最低充值门槛，以及可选的首充加赠比例与免邮券礼遇。',
  },
  CASHOUT: {
    code: 'CASHOUT',
    label: '折现审批',
    tip: '控制玩家藏品折现的出金通道、单笔起提额，以及四档风控门槛（自动秒付上限、人工单签、双人双签起点与全站日净流出上限）。',
  },
  SHIPPING: {
    code: 'SHIPPING',
    label: '发货策略',
    tip: '控制本站点实体发货总开关、运费支付报价有效期、单包裹最大件数与免邮券叠加规则（具体邮编费率在「邮编运区与运费」维护）。',
  },
  PACK_MARGIN: {
    code: 'PACK_MARGIN',
    label: '卡包毛利',
    tip: '控制组包上架的精算底线（支付通道费、营销返利信封、目标毛利硬地板 ≥ 5.5%）以及全站默认折现率/卖回率与发货申请期限。',
  },
  WRITEOFF: {
    code: 'WRITEOFF',
    label: '缺货核销',
    tip: '控制期货卡采购缺货或异常单据的赔付倍率、人工复核金额阈值与单日核销上限。',
  },
  ANTI_ABUSE: {
    code: 'ANTI_ABUSE',
    label: '防羊毛风控',
    tip: '控制写操作前强制手机验证门禁、OTP 通道与频率上限、一次性邮箱拦截及女巫多号聚类自动限小阈值。',
  },
};

export interface TopupChannelDraft {
  channel_code: string;
  rail: 'FIAT' | 'CRYPTO_USDT';
  wire_currency: string;
  enabled: boolean;
  min_credit_major: string;
  max_credit_major: string;
  cooldown_seconds: string;
}

export interface TopupDraft {
  enabled: boolean;
  quote_ttl_seconds: string;
  channels: TopupChannelDraft[];
}

export interface FirstDepositDraft {
  enabled: boolean;
  min_qualifying_major: string;
  bonus_enabled: boolean;
  bonus_percent: string;
  max_bonus_major: string;
  bonus_shipping_vouchers: string;
  shipping_voucher_expire_days: string;
  shipping_voucher_guarantee_usd: string;
  escrow_pool_code: string;
  show_top_banner_hint: boolean;
}

export interface CashoutChannelDraft {
  channel_code: string;
  rail: 'FIAT' | 'CRYPTO_USDT';
  network: '' | 'TRC20' | 'BEP20';
  min_payout_major: string;
  max_payout_major: string;
  enabled: boolean;
}

export interface CashoutDraft {
  channels: CashoutChannelDraft[];
  quote_ttl_seconds: string;
  max_batch_items: string;
  auto_single_max_usd: string;
  auto_24h_user_max_usd: string;
  auto_24h_dest_max_usd: string;
  cosign_single_min_usd: string;
  cosign_24h_user_min_usd: string;
  cosign_24h_dest_min_usd: string;
  daily_net_outflow_cap_usd: string;
}

export interface PackMarginDraft {
  max_deposit_fee_percent: string;
  max_deposit_fee_fixed_major: string;
  rebate_envelope_percent: string;
  min_target_margin_percent: string;
  cashout_rate_percent: string;
  sellback_rate_percent: string;
  ship_deadline_days: string;
}

export interface AntiAbuseDraft {
  phone_verify_gate_enabled: boolean;
  phone_otp_channel: 'WHATSAPP_OTP' | 'PHONE_SMS_OTP';
  allowed_calling_codes: string;
  phone_reauth_payout_minutes: string;
  phone_cooldown_sec: string;
  phone_daily_user_cap: string;
  phone_daily_target_cap: string;
  phone_daily_device_cap: string;
  phone_daily_channel_cap: string;
  sms_paused: boolean;
  block_disposable_email: boolean;
  blocked_email_domains: string;
  sybil_flag_threshold: string;
  sybil_device_crowd_limit: string;
  sybil_device_referral_limit: string;
  sybil_many_devices_limit: string;
  sybil_auto_restrict_enabled: boolean;
}

export interface ShippingPolicyDraft {
  enabled: boolean;
  quote_ttl_seconds: string;
  max_items_per_parcel: string;
  max_vouchers_per_parcel: string;
  note: string;
}

export interface WriteoffPolicyDraft {
  enabled: boolean;
  shortage_comp_rate_percent: string;
  manual_review_threshold_usd: string;
  daily_writeoff_cap_usd: string;
  note: string;
}

export type PolicyFormDraft =
  | { purpose: 'TOPUP'; data: TopupDraft }
  | { purpose: 'FIRST_DEPOSIT'; data: FirstDepositDraft }
  | { purpose: 'CASHOUT'; data: CashoutDraft }
  | { purpose: 'PACK_MARGIN'; data: PackMarginDraft }
  | { purpose: 'ANTI_ABUSE'; data: AntiAbuseDraft }
  | { purpose: 'SHIPPING'; data: ShippingPolicyDraft }
  | { purpose: 'WRITEOFF'; data: WriteoffPolicyDraft };

function asNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

export function buildRecommendedPolicyDraft(
  purpose: PolicyPurpose,
  siteCode: string,
  currency: string,
): PolicyFormDraft {
  const site = (siteCode || 'TH').toUpperCase();
  const cur = (currency || 'THB').toUpperCase();
  const isTH = site === 'TH';

  switch (purpose) {
    case 'TOPUP':
      return {
        purpose: 'TOPUP',
        data: {
          enabled: true,
          quote_ttl_seconds: '900',
          channels: [
            {
              channel_code: isTH ? 'TH_PROMPTPAY' : `${site}_INSTANT`,
              rail: 'FIAT',
              wire_currency: cur,
              enabled: true,
              min_credit_major: '100.00',
              max_credit_major: '500000.00',
              cooldown_seconds: '0',
            },
            {
              channel_code: 'USDT_TRC20',
              rail: 'CRYPTO_USDT',
              wire_currency: 'USD',
              enabled: true,
              min_credit_major: '100.00',
              max_credit_major: '500000.00',
              cooldown_seconds: '0',
            },
            {
              channel_code: 'USDT_BEP20',
              rail: 'CRYPTO_USDT',
              wire_currency: 'USD',
              enabled: true,
              min_credit_major: '100.00',
              max_credit_major: '500000.00',
              cooldown_seconds: '0',
            },
          ],
        },
      };

    case 'FIRST_DEPOSIT':
      return {
        purpose: 'FIRST_DEPOSIT',
        data: {
          enabled: true,
          min_qualifying_major: '100.00',
          bonus_enabled: false,
          bonus_percent: '10.00',
          max_bonus_major: '500.00',
          bonus_shipping_vouchers: '0',
          shipping_voucher_expire_days: '30',
          shipping_voucher_guarantee_usd: '5.00',
          escrow_pool_code: '',
          show_top_banner_hint: true,
        },
      };

    case 'CASHOUT':
      return {
        purpose: 'CASHOUT',
        data: {
          channels: [
            {
              channel_code: isTH ? 'TH_PROMPTPAY' : `${site}_INSTANT`,
              rail: 'FIAT',
              network: '',
              min_payout_major: '100.00',
              max_payout_major: '0.00',
              enabled: true,
            },
            {
              channel_code: isTH ? 'TH_BANK' : `${site}_BANK`,
              rail: 'FIAT',
              network: '',
              min_payout_major: '100.00',
              max_payout_major: '0.00',
              enabled: true,
            },
            {
              channel_code: 'USDT_TRC20',
              rail: 'CRYPTO_USDT',
              network: 'TRC20',
              min_payout_major: '100.00',
              max_payout_major: '0.00',
              enabled: true,
            },
            {
              channel_code: 'USDT_BEP20',
              rail: 'CRYPTO_USDT',
              network: 'BEP20',
              min_payout_major: '100.00',
              max_payout_major: '0.00',
              enabled: true,
            },
          ],
          quote_ttl_seconds: '600',
          max_batch_items: '50',
          auto_single_max_usd: '100.00',
          auto_24h_user_max_usd: '300.00',
          auto_24h_dest_max_usd: '300.00',
          cosign_single_min_usd: '1000.00',
          cosign_24h_user_min_usd: '2000.00',
          cosign_24h_dest_min_usd: '2000.00',
          daily_net_outflow_cap_usd: '50000.00',
        },
      };

    case 'PACK_MARGIN':
      return {
        purpose: 'PACK_MARGIN',
        data: {
          max_deposit_fee_percent: '3.0',
          max_deposit_fee_fixed_major: '0.00',
          rebate_envelope_percent: '2.4',
          min_target_margin_percent: '5.5',
          cashout_rate_percent: '90.0',
          sellback_rate_percent: '93.0',
          ship_deadline_days: '7',
        },
      };

    case 'ANTI_ABUSE':
      return {
        purpose: 'ANTI_ABUSE',
        data: {
          phone_verify_gate_enabled: true,
          phone_otp_channel: 'WHATSAPP_OTP',
          allowed_calling_codes: isTH ? '+66' : '+60, +65',
          phone_reauth_payout_minutes: '30',
          phone_cooldown_sec: '60',
          phone_daily_user_cap: '5',
          phone_daily_device_cap: '5', phone_daily_channel_cap: '300', sms_paused: false,
          phone_daily_target_cap: '5',
          block_disposable_email: true,
          blocked_email_domains: '',
          sybil_flag_threshold: '40',
          sybil_device_crowd_limit: '5',
          sybil_device_referral_limit: '3',
          sybil_many_devices_limit: '5',
          sybil_auto_restrict_enabled: true,
        },
      };

    case 'SHIPPING':
      return {
        purpose: 'SHIPPING',
        data: {
          enabled: true,
          quote_ttl_seconds: '900',
          max_items_per_parcel: '60',
          max_vouchers_per_parcel: '1',
          note: '',
        },
      };

    case 'WRITEOFF':
      return {
        purpose: 'WRITEOFF',
        data: {
          enabled: true,
          shortage_comp_rate_percent: '110.0',
          manual_review_threshold_usd: '200.00',
          daily_writeoff_cap_usd: '5000.00',
          note: '',
        },
      };
  }
}

export function policyJsonToDraft(
  purpose: PolicyPurpose,
  raw: Record<string, unknown> | null | undefined,
  siteCode: string,
  currency: string,
  decimals: number,
): PolicyFormDraft {
  const obj = raw && typeof raw === 'object' ? raw : null;
  if (!obj || Object.keys(obj).length === 0) {
    return buildRecommendedPolicyDraft(purpose, siteCode, currency);
  }

  switch (purpose) {
    case 'TOPUP': {
      const chs = Array.isArray(obj.channels) ? obj.channels : [];
      return {
        purpose: 'TOPUP',
        data: {
          enabled: asBool(obj.enabled, true),
          quote_ttl_seconds: String(asNum(obj.quote_ttl_seconds, 900)),
          channels: chs.map((item) => {
            const c = (item ?? {}) as Record<string, unknown>;
            const rail = String(c.rail ?? 'FIAT').toUpperCase() === 'CRYPTO_USDT' ? 'CRYPTO_USDT' : 'FIAT';
            return {
              channel_code: asStr(c.channel_code, ''),
              rail,
              wire_currency: asStr(c.wire_currency, rail === 'CRYPTO_USDT' ? 'USD' : currency),
              enabled: asBool(c.enabled, true),
              min_credit_major: formatMinorToInput(asNum(c.min_credit_minor, 0), decimals),
              max_credit_major: formatMinorToInput(asNum(c.max_credit_minor, 0), decimals),
              cooldown_seconds: String(asNum(c.cooldown_seconds, 0)),
            };
          }),
        },
      };
    }

    case 'FIRST_DEPOSIT':
      return {
        purpose: 'FIRST_DEPOSIT',
        data: {
          enabled: asBool(obj.enabled, false),
          min_qualifying_major: formatMinorToInput(asNum(obj.min_qualifying_minor, 0), decimals),
          bonus_enabled: asBool(obj.bonus_enabled, false),
          bonus_percent: formatBpsToPercent(asNum(obj.bonus_bps, 0)),
          max_bonus_major: formatMinorToInput(asNum(obj.max_bonus_minor, 0), decimals),
          bonus_shipping_vouchers: String(asNum(obj.bonus_shipping_vouchers, 0)),
          shipping_voucher_expire_days: String(asNum(obj.shipping_voucher_expire_days, 30)),
          shipping_voucher_guarantee_usd: formatMicroToInput(asNum(obj.shipping_voucher_guarantee_micro_usd, 0), 2),
          escrow_pool_code: asStr(obj.escrow_pool_code, ''),
          show_top_banner_hint: asBool(obj.show_top_banner_hint, false),
        },
      };

    case 'CASHOUT': {
      const chs = Array.isArray(obj.channels) ? obj.channels : [];
      return {
        purpose: 'CASHOUT',
        data: {
          channels: chs.map((item) => {
            const c = (item ?? {}) as Record<string, unknown>;
            const rail = String(c.rail ?? 'FIAT').toUpperCase() === 'CRYPTO_USDT' ? 'CRYPTO_USDT' : 'FIAT';
            const netRaw = asStr(c.network, '').toUpperCase();
            const network: '' | 'TRC20' | 'BEP20' =
              rail === 'CRYPTO_USDT' ? (netRaw === 'BEP20' ? 'BEP20' : 'TRC20') : '';
            return {
              channel_code: asStr(c.channel_code, ''),
              rail,
              network,
              min_payout_major: formatMinorToInput(asNum(c.min_payout_minor, 0), decimals),
              max_payout_major: formatMinorToInput(asNum(c.max_payout_minor, 0), decimals),
              enabled: asBool(c.enabled, true),
            };
          }),
          quote_ttl_seconds: String(asNum(obj.quote_ttl_seconds, 600)),
          max_batch_items: String(asNum(obj.max_batch_items, 50)),
          auto_single_max_usd: formatMicroToInput(asNum(obj.auto_single_max_micro_usd, 0), 2),
          auto_24h_user_max_usd: formatMicroToInput(asNum(obj.auto_24h_user_max_micro_usd, 0), 2),
          auto_24h_dest_max_usd: formatMicroToInput(asNum(obj.auto_24h_dest_max_micro_usd, 0), 2),
          cosign_single_min_usd: formatMicroToInput(asNum(obj.cosign_single_min_micro_usd, 0), 2),
          cosign_24h_user_min_usd: formatMicroToInput(asNum(obj.cosign_24h_user_min_micro_usd, 0), 2),
          cosign_24h_dest_min_usd: formatMicroToInput(asNum(obj.cosign_24h_dest_min_micro_usd, 0), 2),
          daily_net_outflow_cap_usd: formatMicroToInput(asNum(obj.daily_net_outflow_cap_micro_usd, 0), 2),
        },
      };
    }

    case 'PACK_MARGIN':
      return {
        purpose: 'PACK_MARGIN',
        data: {
          max_deposit_fee_percent: formatPermilleToPercent(asNum(obj.max_deposit_fee_permille, 30)),
          max_deposit_fee_fixed_major: formatMinorToInput(asNum(obj.max_deposit_fee_fixed_minor, 0), decimals),
          rebate_envelope_percent: formatPermilleToPercent(asNum(obj.rebate_envelope_permille, 24)),
          min_target_margin_percent: formatPermilleToPercent(asNum(obj.min_target_margin_permille, 55)),
          cashout_rate_percent: formatPermilleToPercent(asNum(obj.cashout_rate_permille, 900)),
          sellback_rate_percent: formatPermilleToPercent(asNum(obj.sellback_rate_permille, 930)),
          ship_deadline_days: String(asNum(obj.ship_deadline_days, 7)),
        },
      };

    case 'ANTI_ABUSE':
      return {
        purpose: 'ANTI_ABUSE',
        data: {
          phone_verify_gate_enabled: asBool(obj.phone_verify_gate_enabled, false),
          phone_otp_channel:
            asStr(obj.phone_otp_channel, 'WHATSAPP_OTP').toUpperCase() === 'PHONE_SMS_OTP'
              ? 'PHONE_SMS_OTP'
              : 'WHATSAPP_OTP',
          allowed_calling_codes: Array.isArray(obj.allowed_calling_codes)
            ? obj.allowed_calling_codes.map(String).join(', ')
            : '+66',
          phone_reauth_payout_minutes: String(asNum(obj.phone_reauth_payout_minutes, 30)),
          phone_cooldown_sec: String(asNum(obj.phone_cooldown_sec, 60)),
          phone_daily_user_cap: String(asNum(obj.phone_daily_user_cap, 5)),
          phone_daily_device_cap: String(asNum(obj.phone_daily_device_cap, 5)),
          phone_daily_channel_cap: String(asNum(obj.phone_daily_channel_cap, 300)),
          sms_paused: asBool(obj.sms_paused),
          phone_daily_target_cap: String(asNum(obj.phone_daily_target_cap, 5)),
          block_disposable_email: asBool(obj.block_disposable_email, true),
          blocked_email_domains: Array.isArray(obj.blocked_email_domains)
            ? obj.blocked_email_domains.map(String).join(', ')
            : '',
          sybil_flag_threshold: String(asNum(obj.sybil_flag_threshold, 40)),
          sybil_device_crowd_limit: String(asNum(obj.sybil_device_crowd_limit, 5)),
          sybil_device_referral_limit: String(asNum(obj.sybil_device_referral_limit, 3)),
          sybil_many_devices_limit: String(asNum(obj.sybil_many_devices_limit, 5)),
          sybil_auto_restrict_enabled: asBool(obj.sybil_auto_restrict_enabled, true),
        },
      };

    case 'SHIPPING':
      return {
        purpose: 'SHIPPING',
        data: {
          enabled: asBool(obj.enabled, true),
          quote_ttl_seconds: String(asNum(obj.quote_ttl_seconds, 900)),
          max_items_per_parcel: String(asNum(obj.max_items_per_parcel, 60)),
          max_vouchers_per_parcel: String(asNum(obj.max_vouchers_per_parcel, 1)),
          note: asStr(obj.note, ''),
        },
      };

    case 'WRITEOFF':
      return {
        purpose: 'WRITEOFF',
        data: {
          enabled: asBool(obj.enabled, true),
          shortage_comp_rate_percent: formatPermilleToPercent(asNum(obj.shortage_comp_rate_permille, 1100)),
          manual_review_threshold_usd: formatMicroToInput(asNum(obj.manual_review_threshold_micro_usd, 200_000_000), 2),
          daily_writeoff_cap_usd: formatMicroToInput(asNum(obj.daily_writeoff_cap_micro_usd, 5_000_000_000), 2),
          note: asStr(obj.note, ''),
        },
      };
  }
}

export type PolicyCompileResult =
  | { ok: true; config: Record<string, unknown> }
  | { ok: false; error: string };

function parseStrictInt(raw: string, label: string, min: number, max: number): { ok: true; value: number } | { ok: false; error: string } {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) {
    return { ok: false, error: `${label}必须为非负整数` };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    return { ok: false, error: `${label}必须在 ${min} ~ ${max} 之间` };
  }
  return { ok: true, value: n };
}

export function policyDraftToJson(draft: PolicyFormDraft, decimals: number): PolicyCompileResult {
  switch (draft.purpose) {
    case 'TOPUP': {
      const d = draft.data;
      const ttl = parseStrictInt(d.quote_ttl_seconds, '报价有效期(秒)', 60, 86400);
      if (!ttl.ok) return ttl;
      if (d.channels.length === 0) {
        return { ok: false, error: '至少需要配置一条充值通道' };
      }
      const channels: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      for (let i = 0; i < d.channels.length; i++) {
        const ch = d.channels[i];
        const code = ch.channel_code.trim().toUpperCase();
        if (!code || code.length < 3) {
          return { ok: false, error: `第 ${i + 1} 条充值通道编码不能为空且至少 3 位` };
        }
        if (seen.has(code)) {
          return { ok: false, error: `充值通道编码重复：${code}` };
        }
        seen.add(code);
        const minRes = parseMajorToMinor(ch.min_credit_major, decimals, {
          allowZero: false,
          label: `通道 ${code} 单笔最低充值`,
        });
        if (!minRes.ok) return minRes;
        const maxRes = parseMajorToMinor(ch.max_credit_major, decimals, {
          allowZero: false,
          label: `通道 ${code} 单笔最高充值`,
        });
        if (!maxRes.ok) return maxRes;
        if (maxRes.value < minRes.value) {
          return { ok: false, error: `通道 ${code} 单笔最高充值必须大于等于最低充值` };
        }
        const cool = parseStrictInt(ch.cooldown_seconds, `通道 ${code} 冷却秒数`, 0, 86400 * 30);
        if (!cool.ok) return cool;
        channels.push({
          channel_code: code,
          rail: ch.rail,
          wire_currency: ch.wire_currency.trim().toUpperCase(),
          enabled: ch.enabled,
          min_credit_minor: minRes.value,
          max_credit_minor: maxRes.value,
          cooldown_seconds: cool.value,
        });
      }
      return {
        ok: true,
        config: {
          enabled: d.enabled,
          quote_ttl_seconds: ttl.value,
          channels,
        },
      };
    }

    case 'FIRST_DEPOSIT': {
      const d = draft.data;
      const minQual = parseMajorToMinor(d.min_qualifying_major, decimals, {
        allowZero: !d.enabled,
        label: '首充最低达标金额',
      });
      if (!minQual.ok) return minQual;
      const bonusBps = parsePercentToBps(d.bonus_percent || '0', {
        allowZero: true,
        maxValue: 5000,
        label: '首充加赠比例 (%)',
      });
      if (!bonusBps.ok) return bonusBps;
      const maxBonus = parseMajorToMinor(d.max_bonus_major || '0', decimals, {
        allowZero: true,
        label: '首充加赠封顶金额',
      });
      if (!maxBonus.ok) return maxBonus;
      const vouchers = parseStrictInt(d.bonus_shipping_vouchers || '0', '赠送免邮券张数', 0, 3);
      if (!vouchers.ok) return vouchers;
      const days = parseStrictInt(d.shipping_voucher_expire_days || '30', '免邮券有效期(天)', 1, 365);
      if (!days.ok) return days;
      const guar = parseUSDToMicro(d.shipping_voucher_guarantee_usd || '0', {
        allowZero: true,
        label: '免邮券单张保底 (USD)',
      });
      if (!guar.ok) return guar;

      const cfg: Record<string, unknown> = {
        enabled: d.enabled,
        min_qualifying_minor: minQual.value,
        bonus_enabled: d.bonus_enabled,
        bonus_bps: bonusBps.value,
        max_bonus_minor: maxBonus.value,
        bonus_shipping_vouchers: vouchers.value,
        shipping_voucher_expire_days: days.value,
        shipping_voucher_guarantee_micro_usd: guar.value,
        escrow_pool_code: d.escrow_pool_code.trim(),
        show_top_banner_hint: d.show_top_banner_hint,
      };
      return { ok: true, config: cfg };
    }

    case 'CASHOUT': {
      const d = draft.data;
      if (d.channels.length === 0) {
        return { ok: false, error: '至少需要配置一条出金通道' };
      }
      const channels: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      for (let i = 0; i < d.channels.length; i++) {
        const ch = d.channels[i];
        const code = ch.channel_code.trim().toUpperCase();
        if (!code || code.length < 3) {
          return { ok: false, error: `第 ${i + 1} 条出金通道编码至少 3 位` };
        }
        if (seen.has(code)) {
          return { ok: false, error: `出金通道编码重复：${code}` };
        }
        seen.add(code);
        const minP = parseMajorToMinor(ch.min_payout_major, decimals, {
          allowZero: false,
          label: `出金通道 ${code} 起提额`,
        });
        if (!minP.ok) return minP;
        const maxP = parseMajorToMinor(ch.max_payout_major || '0', decimals, {
          allowZero: true,
          label: `出金通道 ${code} 单笔上限`,
        });
        if (!maxP.ok) return maxP;
        if (maxP.value > 0 && maxP.value < minP.value) {
          return { ok: false, error: `出金通道 ${code} 单笔上限必须为 0（不限）或 ≥ 起提额` };
        }
        const entry: Record<string, unknown> = {
          channel_code: code,
          rail: ch.rail,
          min_payout_minor: minP.value,
          max_payout_minor: maxP.value,
          enabled: ch.enabled,
        };
        if (ch.rail === 'CRYPTO_USDT') {
          entry.network = ch.network || 'TRC20';
        }
        channels.push(entry);
      }

      const ttl = parseStrictInt(d.quote_ttl_seconds, '折现报价有效期(秒)', 60, 1800);
      if (!ttl.ok) return ttl;
      const maxBatch = parseStrictInt(d.max_batch_items, '单次批量折现上限(张)', 1, 200);
      if (!maxBatch.ok) return maxBatch;

      const autoSingle = parseUSDToMicro(d.auto_single_max_usd, { allowZero: true, label: '自动秒付单笔上限 (USD)' });
      if (!autoSingle.ok) return autoSingle;
      const autoUser = parseUSDToMicro(d.auto_24h_user_max_usd, { allowZero: true, label: '自动秒付 24h 单人上限 (USD)' });
      if (!autoUser.ok) return autoUser;
      const autoDest = parseUSDToMicro(d.auto_24h_dest_max_usd, { allowZero: true, label: '自动秒付 24h 单收款账户上限 (USD)' });
      if (!autoDest.ok) return autoDest;
      const cosignSingle = parseUSDToMicro(d.cosign_single_min_usd, { allowZero: false, label: '2/2 双签单笔起点 (USD)' });
      if (!cosignSingle.ok) return cosignSingle;
      const cosignUser = parseUSDToMicro(d.cosign_24h_user_min_usd, { allowZero: false, label: '2/2 双签 24h 单人起点 (USD)' });
      if (!cosignUser.ok) return cosignUser;
      const cosignDest = parseUSDToMicro(d.cosign_24h_dest_min_usd, { allowZero: false, label: '2/2 双签 24h 单账户起点 (USD)' });
      if (!cosignDest.ok) return cosignDest;
      const dailyCap = parseUSDToMicro(d.daily_net_outflow_cap_usd, { allowZero: false, label: '全站单日净流出硬上限 (USD)' });
      if (!dailyCap.ok) return dailyCap;

      if (cosignSingle.value <= autoSingle.value) {
        return { ok: false, error: '2/2 双签单笔起点必须严格大于自动秒付单笔上限' };
      }
      if (autoUser.value < autoSingle.value || autoDest.value < autoSingle.value) {
        return { ok: false, error: '自动秒付 24h 单人/单账户上限必须 ≥ 单笔上限' };
      }
      if (cosignUser.value <= autoUser.value || cosignDest.value <= autoDest.value) {
        return { ok: false, error: '2/2 双签 24h 起点必须严格大于自动秒付 24h 上限' };
      }

      return {
        ok: true,
        config: {
          channels,
          quote_ttl_seconds: ttl.value,
          max_batch_items: maxBatch.value,
          auto_single_max_micro_usd: autoSingle.value,
          auto_24h_user_max_micro_usd: autoUser.value,
          auto_24h_dest_max_micro_usd: autoDest.value,
          cosign_single_min_micro_usd: cosignSingle.value,
          cosign_24h_user_min_micro_usd: cosignUser.value,
          cosign_24h_dest_min_micro_usd: cosignDest.value,
          daily_net_outflow_cap_micro_usd: dailyCap.value,
        },
      };
    }

    case 'PACK_MARGIN': {
      const d = draft.data;
      const feeP = parsePercentToPermille(d.max_deposit_fee_percent, {
        allowZero: true,
        maxValue: 200,
        label: '最高充值通道费率 (%)',
      });
      if (!feeP.ok) return feeP;
      const fixedMinor = parseMajorToMinor(d.max_deposit_fee_fixed_major || '0', decimals, {
        allowZero: true,
        label: '固定通道附加费',
      });
      if (!fixedMinor.ok) return fixedMinor;
      const rebateP = parsePercentToPermille(d.rebate_envelope_percent, {
        allowZero: true,
        maxValue: 200,
        label: '营销返利信封 (%)',
      });
      if (!rebateP.ok) return rebateP;
      const marginP = parsePercentToPermille(d.min_target_margin_percent, {
        allowZero: false,
        maxValue: 500,
        label: '最低目标毛利 (%)',
      });
      if (!marginP.ok) return marginP;
      if (marginP.value < 55) {
        return { ok: false, error: '最低目标毛利不得低于内核硬地板 5.5%' };
      }
      if (feeP.value + rebateP.value + marginP.value >= 800) {
        return { ok: false, error: '通道费 + 返利信封 + 目标毛利之和必须小于 80%' };
      }
      const cashoutP = parsePercentToPermille(d.cashout_rate_percent, {
        allowZero: false,
        maxValue: 1000,
        label: '折现率上限 (%)',
      });
      if (!cashoutP.ok) return cashoutP;
      if (cashoutP.value < 500) {
        return { ok: false, error: '折现率上限必须在 50% ~ 100% 之间' };
      }
      const sellbackP = parsePercentToPermille(d.sellback_rate_percent, {
        allowZero: false,
        maxValue: 1000,
        label: '卖回率上限 (%)',
      });
      if (!sellbackP.ok) return sellbackP;
      if (sellbackP.value < 500) {
        return { ok: false, error: '卖回率上限必须在 50% ~ 100% 之间' };
      }
      const shipDays = parseStrictInt(d.ship_deadline_days, '藏品免费保管/申请发货期限(天)', 1, 30);
      if (!shipDays.ok) return shipDays;

      return {
        ok: true,
        config: {
          max_deposit_fee_permille: feeP.value,
          max_deposit_fee_fixed_minor: fixedMinor.value,
          rebate_envelope_permille: rebateP.value,
          min_target_margin_permille: marginP.value,
          cashout_rate_permille: cashoutP.value,
          sellback_rate_permille: sellbackP.value,
          ship_deadline_days: shipDays.value,
        },
      };
    }

    case 'ANTI_ABUSE': {
      const d = draft.data;
      const codes = d.allowed_calling_codes
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (codes.length === 0) {
        return { ok: false, error: '允许的国际区号不能为空（如 +66）' };
      }
      for (const c of codes) {
        if (!/^\+\d{1,4}$/.test(c)) {
          return { ok: false, error: `区号格式非法：${c}（示例：+66）` };
        }
      }
      const reauth = parseStrictInt(d.phone_reauth_payout_minutes, '大额/绑卡复验窗口(分钟)', 0, 1440);
      if (!reauth.ok) return reauth;
      const cool = parseStrictInt(d.phone_cooldown_sec, 'OTP 发送冷却(秒)', 5, 3600);
      if (!cool.ok) return cool;
      const uCap = parseStrictInt(d.phone_daily_user_cap, '单账号每日 OTP 上限', 1, 50);
      if (!uCap.ok) return uCap;
      const tCap = parseStrictInt(d.phone_daily_target_cap, '单手机号每日 OTP 上限', 1, 50);
      if (!tCap.ok) return tCap;
      const deviceCap = parseStrictInt(d.phone_daily_device_cap, '单设备日上限', 1, 50);
      if (!deviceCap.ok) return deviceCap;
      const channelCap = parseStrictInt(d.phone_daily_channel_cap, '通道日上限', 1, 1000000);
      if (!channelCap.ok) return channelCap;
      const sybilTh = parseStrictInt(d.sybil_flag_threshold, '女巫标红评分阈值', 10, 500);
      if (!sybilTh.ok) return sybilTh;
      const crowd = parseStrictInt(d.sybil_device_crowd_limit, '同设备聚集账号上限', 2, 50);
      if (!crowd.ok) return crowd;
      const refLim = parseStrictInt(d.sybil_device_referral_limit, '同设备邀请上限', 2, 20);
      if (!refLim.ok) return refLim;
      const manyDev = parseStrictInt(d.sybil_many_devices_limit, '单号多设备切换上限', 2, 50);
      if (!manyDev.ok) return manyDev;

      const domains = d.blocked_email_domains
        .split(/[,，\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      return {
        ok: true,
        config: {
          phone_verify_gate_enabled: d.phone_verify_gate_enabled,
          phone_otp_channel: d.phone_otp_channel,
          allowed_calling_codes: codes,
          phone_reauth_payout_minutes: reauth.value,
          phone_cooldown_sec: cool.value,
          phone_daily_user_cap: uCap.value,
          phone_daily_target_cap: tCap.value,
          phone_daily_device_cap: deviceCap.value, phone_daily_channel_cap: channelCap.value, sms_paused: d.sms_paused,
          block_disposable_email: d.block_disposable_email,
          blocked_email_domains: domains,
          sybil_flag_threshold: sybilTh.value,
          sybil_device_crowd_limit: crowd.value,
          sybil_device_referral_limit: refLim.value,
          sybil_many_devices_limit: manyDev.value,
          sybil_auto_restrict_enabled: d.sybil_auto_restrict_enabled,
        },
      };
    }

    case 'SHIPPING': {
      const d = draft.data;
      const ttl = parseStrictInt(d.quote_ttl_seconds, '运费支付报价有效期(秒)', 60, 86400);
      if (!ttl.ok) return ttl;
      const maxItems = parseStrictInt(d.max_items_per_parcel, '单包裹最大件数', 1, 200);
      if (!maxItems.ok) return maxItems;
      const maxV = parseStrictInt(d.max_vouchers_per_parcel, '单包裹免邮券叠加数', 0, 5);
      if (!maxV.ok) return maxV;
      return {
        ok: true,
        config: {
          enabled: d.enabled,
          quote_ttl_seconds: ttl.value,
          max_items_per_parcel: maxItems.value,
          max_vouchers_per_parcel: maxV.value,
          ...(d.note.trim() ? { note: d.note.trim() } : {}),
        },
      };
    }

    case 'WRITEOFF': {
      const d = draft.data;
      const compRate = parsePercentToPermille(d.shortage_comp_rate_percent, {
        allowZero: false,
        maxValue: 2000,
        label: '缺货赔付倍率 (%)',
      });
      if (!compRate.ok) return compRate;
      const revTh = parseUSDToMicro(d.manual_review_threshold_usd, {
        allowZero: true,
        label: '人工复核门槛 (USD)',
      });
      if (!revTh.ok) return revTh;
      const cap = parseUSDToMicro(d.daily_writeoff_cap_usd, {
        allowZero: false,
        label: '单日核销上限 (USD)',
      });
      if (!cap.ok) return cap;
      return {
        ok: true,
        config: {
          enabled: d.enabled,
          shortage_comp_rate_permille: compRate.value,
          manual_review_threshold_micro_usd: revTh.value,
          daily_writeoff_cap_micro_usd: cap.value,
          ...(d.note.trim() ? { note: d.note.trim() } : {}),
        },
      };
    }
  }
}

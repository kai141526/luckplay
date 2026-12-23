export interface AdminCashoutPolicyTemplate {
  channels: Array<{
    channel_code: string;
    rail: 'FIAT' | 'CRYPTO_USDT';
    network?: 'TRC20' | 'BEP20';
    min_payout_minor: number;
    max_payout_minor: number;
    enabled: boolean;
  }>;
  quote_ttl_seconds: number;
  max_batch_items: number;
  auto_single_max_micro_usd: number;
  auto_24h_user_max_micro_usd: number;
  auto_24h_dest_max_micro_usd: number;
  cosign_single_min_micro_usd: number;
  cosign_24h_user_min_micro_usd: number;
  cosign_24h_dest_min_micro_usd: number;
  daily_net_outflow_cap_micro_usd: number;
}

export function buildRecommendedCashoutTemplate(siteCode: string): AdminCashoutPolicyTemplate {
  const site = (siteCode || 'TH').trim().toUpperCase();
  const isTH = site === 'TH';
  return {
    channels: [
      {
        channel_code: isTH ? 'TH_PROMPTPAY' : `${site}_INSTANT`,
        rail: 'FIAT',
        min_payout_minor: 10000,
        max_payout_minor: 0,
        enabled: true,
      },
      {
        channel_code: isTH ? 'TH_BANK' : `${site}_BANK`,
        rail: 'FIAT',
        min_payout_minor: 10000,
        max_payout_minor: 0,
        enabled: true,
      },
      {
        channel_code: 'USDT_TRC20',
        rail: 'CRYPTO_USDT',
        network: 'TRC20',
        min_payout_minor: 10000,
        max_payout_minor: 0,
        enabled: true,
      },
      {
        channel_code: 'USDT_BEP20',
        rail: 'CRYPTO_USDT',
        network: 'BEP20',
        min_payout_minor: 10000,
        max_payout_minor: 0,
        enabled: true,
      },
    ],
    quote_ttl_seconds: 600,
    max_batch_items: 50,
    auto_single_max_micro_usd: 100_000_000,
    auto_24h_user_max_micro_usd: 300_000_000,
    auto_24h_dest_max_micro_usd: 300_000_000,
    cosign_single_min_micro_usd: 1_000_000_000,
    cosign_24h_user_min_micro_usd: 2_000_000_000,
    cosign_24h_dest_min_micro_usd: 2_000_000_000,
    daily_net_outflow_cap_micro_usd: 50_000_000_000,
  };
}

export interface OrderActionGates {
  canApproveOrFirstSign: boolean;
  canSecondSign: boolean;
  canHold: boolean;
  canReject: boolean;
  sameOperatorBlocked: boolean;
}

/** Pure UI gate mirror of T0-3 rules (authoritative enforcement lives in Go backend). */
export function evaluateOrderActionGates(
  order: {
    status: string;
    approval_tier: string;
    first_approved_by?: string | null;
    first_dispatched_at?: string | null;
  },
  operatorId: string,
  canApprovePerm: boolean,
  canCosignPerm: boolean,
): OrderActionGates {
  const dispatched = Boolean(order.first_dispatched_at);
  const hasFirstSign = Boolean(order.first_approved_by);
  const sameOp = hasFirstSign && order.first_approved_by === operatorId;

  const canApproveOrFirstSign =
    canApprovePerm &&
    !dispatched &&
    ((order.status === 'PENDING_APPROVAL' && order.approval_tier === 'SINGLE_1_OF_1') ||
      ((order.status === 'PENDING_2ND_SIGN' || order.status === 'ON_HOLD') && !hasFirstSign));

  const canSecondSign =
    canCosignPerm &&
    !dispatched &&
    order.status === 'PENDING_2ND_SIGN' &&
    hasFirstSign &&
    !sameOp;

  const canHold =
    canApprovePerm &&
    !dispatched &&
    (order.status === 'PENDING_APPROVAL' || order.status === 'PENDING_2ND_SIGN');

  const canReject =
    canApprovePerm &&
    !dispatched &&
    (order.status === 'PENDING_APPROVAL' || order.status === 'PENDING_2ND_SIGN' || order.status === 'ON_HOLD');

  return {
    canApproveOrFirstSign,
    canSecondSign,
    canHold,
    canReject,
    sameOperatorBlocked: order.status === 'PENDING_2ND_SIGN' && sameOp,
  };
}

export function formatAdminMinor(minor: number, decimals = 2, currency = ''): string {
  const factor = 10 ** decimals;
  const val = (minor / factor).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return currency ? `${val} ${currency}` : val;
}

export function formatAdminMicroUSD(micro: number): string {
  const safe = Math.max(0, Math.trunc(micro));
  const whole = Math.floor(safe / 1_000_000);
  const cents = Math.floor((safe % 1_000_000) / 10_000)
    .toString()
    .padStart(2, '0');
  return `$${whole.toLocaleString('en-US')}.${cents}`;
}

export function formatAdminWire(rail: string, wireCurrency: string, wireAmountMinor: number, siteDecimals = 2): string {
  if (rail === 'CRYPTO_USDT') {
    const whole = Math.floor(wireAmountMinor / 1_000_000);
    const frac = Math.abs(wireAmountMinor % 1_000_000)
      .toString()
      .padStart(6, '0')
      .slice(0, 2);
    return `${whole.toLocaleString('en-US')}.${frac} USDT`;
  }
  return formatAdminMinor(wireAmountMinor, siteDecimals, wireCurrency);
}

import { formatMinorAmount, type PayoutAccountDTO, type PayoutLegDTO, type PublicCashoutChannel, type SiteBootstrap } from '../../app/api';

const RE_BANK_CODE = /^[A-Z0-9_]{2,24}$/;
const RE_FIAT_TARGET = /^[0-9A-Z]{6,34}$/;
const RE_TRC20 = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const RE_BEP20 = /^0x[0-9a-fA-F]{40}$/;

/** Format wire amount safely: FIAT uses site minor decimals; CRYPTO_USDT uses micro_usd (1e6 = 1 USDT). */
export function formatWireAmount(
  rail: 'FIAT' | 'CRYPTO_USDT',
  wireCurrency: string,
  wireAmountMinor: number,
  siteDecimals: number,
  siteSymbol: string,
): string {
  if (rail === 'CRYPTO_USDT') {
    const whole = Math.floor(wireAmountMinor / 1_000_000);
    const frac = Math.abs(wireAmountMinor % 1_000_000)
      .toString()
      .padStart(6, '0')
      .slice(0, 2);
    return `${whole.toLocaleString('en-US')}.${frac} USDT`;
  }
  return formatMinorAmount(wireAmountMinor, siteDecimals, siteSymbol, wireCurrency);
}

/** Format micro_usd integer (1 USD = 1,000,000) cleanly to "$X.XX". */
export function formatMicroUSD(microUSD: number): string {
  const safe = Math.max(0, Math.trunc(microUSD));
  const whole = Math.floor(safe / 1_000_000);
  const cents = Math.floor((safe % 1_000_000) / 10_000)
    .toString()
    .padStart(2, '0');
  return `$${whole.toLocaleString('en-US')}.${cents}`;
}

export function isCashoutEnabledForSite(bootstrap: SiteBootstrap | null): boolean {
  if (!bootstrap) return false;
  return Boolean(bootstrap.purposes_open?.CASHOUT) && (bootstrap.cashout_channels?.length ?? 0) > 0;
}

export function validatePayoutAccountForm(
  channel: PublicCashoutChannel | undefined,
  bankCode: string,
  accountTarget: string,
): string | null {
  if (!channel) return 'Please select an enabled payout channel';
  const target = accountTarget.trim();
  if (!target) return 'Account number or wallet address is required';
  if (channel.rail === 'FIAT') {
    const nb = bankCode.trim().toUpperCase();
    if (!RE_BANK_CODE.test(nb)) return 'Bank/wallet code must be 2–24 alphanumeric characters (e.g. KBANK, SCB, PROMPTPAY)';
    const cleaned = target.replace(/[\s\-+]/g, '').toUpperCase();
    if (!RE_FIAT_TARGET.test(cleaned)) return 'Account number must be 6–34 digits/letters';
    return null;
  }
  if (channel.network === 'TRC20') {
    if (!RE_TRC20.test(target)) return 'Invalid TRC20 USDT address (must start with T and be 34 Base58 chars)';
    return null;
  }
  if (channel.network === 'BEP20') {
    if (!RE_BEP20.test(target)) return 'Invalid BEP20 USDT address (must start with 0x followed by 40 hex chars)';
    return null;
  }
  return 'Unsupported payout network';
}

/** T0-3: Principal-backed leg can only change destination within the SAME rail; overflow leg may choose any active account. */
export function filterEligibleChangeDestAccounts(
  leg: Pick<PayoutLegDTO, 'rail' | 'principal_rail' | 'payout_account_id'>,
  accounts: PayoutAccountDTO[],
): PayoutAccountDTO[] {
  return accounts.filter((acc) => {
    if (acc.status !== 'ACTIVE') return false;
    if (acc.id === leg.payout_account_id) return false;
    if (leg.principal_rail !== 'OVERFLOW' && acc.rail !== leg.rail) return false;
    return true;
  });
}

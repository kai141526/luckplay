import type { PlayerWeeklyDayDTO, UserVoucherDTO } from '../../app/api';

export function formatBpsPercent(bps: number): string {
  const safe = Math.max(0, Math.floor(bps));
  const pct = safe / 100;
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function computeWeeklyProgressPct(currentMinor: number, targetMinor: number): number {
  if (targetMinor <= 0) return 100;
  if (currentMinor <= 0) return 0;
  return Math.min(100, Math.floor((currentMinor * 100) / targetMinor));
}

export function isShippingVoucherUsableForParcel(boxCount: number, voucher: UserVoucherDTO): boolean {
  if (boxCount <= 0) return false;
  return voucher.apply_domain === 'SHIPPING' && voucher.voucher_type === 'SHIPPING_1BOX_FREE' && voucher.status === 'AVAILABLE';
}

export function filterVouchers(
  vouchers: UserVoucherDTO[],
  domainFilter: 'ALL' | 'SHIPPING' | 'TOPUP',
  onlyAvailable: boolean,
): UserVoucherDTO[] {
  return vouchers.filter((v) => {
    if (domainFilter !== 'ALL' && v.apply_domain !== domainFilter) return false;
    if (onlyAvailable && v.status !== 'AVAILABLE') return false;
    return true;
  });
}

export function resolveWeeklyDayLabel(day: PlayerWeeklyDayDTO, locale: string): string {
  if (day.label_i18n && day.label_i18n[locale]) return day.label_i18n[locale];
  if (day.label_i18n && day.label_i18n.en) return day.label_i18n.en;
  if (day.reward_type === 'SHIPPING_1BOX_FREE') return '1-Box Free Shipping';
  if (day.reward_type === 'TOPUP_BONUS') return 'Top-up Bonus Voucher';
  return 'Playable Credits';
}

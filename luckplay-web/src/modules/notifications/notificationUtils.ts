import { formatMinorAmount, type PlayerNotificationDTO, type PublicPopupDTO } from '../../app/api';
import { t, type WebLocale } from '../../i18n';

const ALLOWED_ROUTE_PREFIXES = ['/packs', '/vault', '/orders', '/rewards', '/cashier', '/faq', '/profile'];

export function sanitizeInternalRoute(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s || !s.startsWith('/') || s.startsWith('//') || s.includes('\\')) {
    return '';
  }
  const lower = s.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('data:')) {
    return '';
  }
  const pathOnly = s.split('?')[0].split('#')[0];
  const ok = ALLOWED_ROUTE_PREFIXES.some((p) => pathOnly === p || pathOnly.startsWith(`${p}/`));
  return ok ? s : '';
}

export function formatNotificationCopy(
  item: PlayerNotificationDTO,
  locale: WebLocale,
  decimals: number,
  symbol: string,
  currency: string,
): { title: string; body: string } {
  if (item.title && item.body) {
    return { title: item.title, body: item.body };
  }
  const p = item.params ?? {};
  const strParam = (k: string): string => {
    const v = p[k];
    return v == null ? '' : String(v);
  };
  const moneyParam = (k: string): string => {
    const raw = Number(p[k]);
    if (!Number.isFinite(raw) || raw === 0) return '';
    return formatMinorAmount(raw, decimals, symbol, strParam('currency') || currency);
  };

  const vars: Record<string, string> = {
    parcelRef: strParam('parcel_ref') || item.ref_id || '-',
    orderNo: strParam('order_no') || item.ref_id || '-',
    attemptNo: strParam('attempt_no') || item.ref_id || '-',
    grantNo: strParam('grant_no') || item.ref_id || '-',
    payableNo: strParam('payable_no') || item.ref_id || '-',
    trackingNo: strParam('tracking_no') || '-',
    carrier: strParam('carrier_code') || 'Courier',
    amount:
      moneyParam('amount_minor') ||
      moneyParam('net_minor') ||
      moneyParam('total_net_minor') ||
      moneyParam('credit_amount_minor') ||
      '',
  };

  const title = item.title_key ? t(locale, item.title_key, vars) : item.title || item.notif_type;
  const body = item.body_key ? t(locale, item.body_key, vars) : item.body || '';
  return { title, body };
}

export function guestPopupDismissKey(siteCode: string, popup: Pick<PublicPopupDTO, 'id' | 'display_frequency'>, siteLocalDate: string): string {
  const bucket = popup.display_frequency === 'DAILY_ONCE' ? siteLocalDate : 'ONCE';
  return `lp_guest_popup_dismiss:${siteCode}:${popup.id}:${bucket}`;
}

export function isGuestPopupDismissed(siteCode: string, popup: Pick<PublicPopupDTO, 'id' | 'display_frequency'>, siteLocalDate: string): boolean {
  try {
    return localStorage.getItem(guestPopupDismissKey(siteCode, popup, siteLocalDate)) === '1';
  } catch {
    return false;
  }
}

export function markGuestPopupDismissed(siteCode: string, popup: Pick<PublicPopupDTO, 'id' | 'display_frequency'>, siteLocalDate: string): void {
  try {
    localStorage.setItem(guestPopupDismissKey(siteCode, popup, siteLocalDate), '1');
  } catch {
    // ignore storage errors
  }
}

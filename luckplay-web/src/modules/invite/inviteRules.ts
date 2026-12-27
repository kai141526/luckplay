import type { PublicReferralOfferDTO, PlayerRewardsHubDTO } from '../../app/api';

export function normalizedCode(input: string): string {
  const code = input.trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? code : '';
}
export function inviteLink(origin: string, code: string): string {
  const url = new URL('/rewards', origin);
  url.searchParams.set('ref', normalizedCode(code));
  return url.href;
}
export function inviteGiftVisible(offer?: PublicReferralOfferDTO | null, hub?: PlayerRewardsHubDTO | null) {
  return !!(offer?.enabled && offer.invitee_bonus_enabled && offer.invitee_bonus_bps > 0 &&
    offer.invitee_bonus_cap_minor > 0 && hub?.site_code === offer.site_code &&
    hub.currency === offer.currency && hub.first_deposit.unlock_enabled && hub.first_deposit.min_qualifying_minor > 0);
}

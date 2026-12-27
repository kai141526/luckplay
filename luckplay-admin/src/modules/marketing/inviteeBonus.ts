export function validInviteeBonus(enabled: boolean, bps: number, cap: number): boolean {
  return Number.isSafeInteger(bps) && Number.isSafeInteger(cap) && bps >= 0 && bps <= 10000 &&
    cap >= 0 && (!enabled || (bps > 0 && cap > 0));
}

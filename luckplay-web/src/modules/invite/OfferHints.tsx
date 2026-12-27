import { useEffect, useState } from 'react';
import { formatMinorAmount, webApi, type PublicReferralOfferDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { formatBpsPercent } from '../rewards/rewardsUtils';
import { inviteGiftVisible } from './inviteRules';

export function useReferralOffer(active: boolean) {
  const { bootstrap, refreshRewardsHub } = useApp();
  const site = bootstrap?.site_code;
  const [offer,setOffer] = useState<PublicReferralOfferDTO | null>(null);
  useEffect(() => {
    setOffer(null);
    if (!active || !site) return;
    let stopped=false;
    let seq=0;
    const load=async () => {
      if (document.hidden) return;
      const id=++seq;
      void refreshRewardsHub();
      const next=await webApi.getPublicReferralOffer(site).catch(()=>null);
      if (!stopped && seq===id) setOffer(next?.site_code===site ? next : null);
    };
    void load();
    const timer=window.setInterval(load,30000);
    window.addEventListener('focus',load);
    return ()=>{ stopped=true;window.clearInterval(timer);window.removeEventListener('focus',load); };
  },[active,site,refreshRewardsHub]);
  return offer?.site_code===site ? offer : null;
}

export function GiftHint({offer}:{offer:PublicReferralOfferDTO | null}) {
  const {locale,rewardsHub:hub}=useApp();
  if (!offer || !hub || !inviteGiftVisible(offer,hub)) return null;
  const money=(minor:number)=>formatMinorAmount(minor,hub.display_decimals,hub.display_symbol,hub.currency);
  return <p className="lp-muted" style={{fontSize:13,margin:'8px 0'}}>{t(locale,'invite.gift',{
    min:money(hub.first_deposit.min_qualifying_minor),pct:formatBpsPercent(offer.invitee_bonus_bps),cap:money(offer.invitee_bonus_cap_minor)
  })}</p>;
}

export function UnlockHint({ autoRefresh = true }: { autoRefresh?: boolean }) {
  const {locale, wallet, rewardsHub:hub, user, refreshRewardsHub}=useApp();
  useEffect(()=>{
    if(!autoRefresh || !user || wallet?.first_deposit_completed) return;
    const load=()=>{if(!document.hidden) void refreshRewardsHub()};
    load();
    window.addEventListener('focus',load);
    const timer = window.setInterval(load, 30000);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', load); };
  },[autoRefresh,user,wallet?.first_deposit_completed,refreshRewardsHub]);
  if (!hub || wallet?.first_deposit_completed || !hub.first_deposit.unlock_enabled || hub.first_deposit.min_qualifying_minor<=0) return null;
  return <p className="lp-muted" style={{margin:'8px 0',fontSize:13}}>{t(locale,'wallet.unlockRule',{
    min:formatMinorAmount(hub.first_deposit.min_qualifying_minor,hub.display_decimals,hub.display_symbol,hub.currency)
  })}</p>;
}

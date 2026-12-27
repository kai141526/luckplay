import test from 'node:test';
import assert from 'node:assert/strict';
import { inviteGiftVisible, inviteLink, normalizedCode } from '../src/modules/invite/inviteRules';
import type { PublicReferralOfferDTO, PlayerRewardsHubDTO } from '../src/app/api';

test('referral link normalizes valid codes and rejects ambiguous or malformed input', () => {
  assert.equal(inviteLink('https://example.org',' abcd2345 '),'https://example.org/rewards?ref=ABCD2345');
  for (const code of ['ABCD1234','ABCDO234','<script>','ABC','ABCDEF23&x']) assert.equal(normalizedCode(code),'');
});
test('show gift only for matching, enabled site, currency, unlock policy and valid amount', () => {
  const offer = {site_code:'TH',currency:'THB',enabled:true,invitee_bonus_enabled:true,invitee_bonus_bps:50,invitee_bonus_cap_minor:100} as PublicReferralOfferDTO;
  const hub = {site_code:'TH',currency:'THB',first_deposit:{unlock_enabled:true,min_qualifying_minor:100}} as PlayerRewardsHubDTO;
  assert.ok(inviteGiftVisible(offer,hub));
  for (const patch of [{enabled:false},{invitee_bonus_enabled:false},{site_code:'XX'},{currency:'USD'},{invitee_bonus_bps:0},{invitee_bonus_cap_minor:0}])
    assert.equal(inviteGiftVisible({...offer,...patch},hub),false);
  assert.equal(inviteGiftVisible(offer,{...hub,first_deposit:{...hub.first_deposit,unlock_enabled:false}}),false);
  assert.equal(inviteGiftVisible(offer,null),false);
});

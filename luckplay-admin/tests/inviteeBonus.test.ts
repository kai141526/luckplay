import test from 'node:test';
import assert from 'node:assert/strict';
import {validInviteeBonus as valid} from '../src/modules/marketing/inviteeBonus';
test('invitee first deposit cap and bps must use safe positive integer units',()=>{
  assert.ok(valid(false,0,0));
  assert.ok(valid(true,1,1));
  assert.ok(valid(true,10000,100));
  for (const [rate,cap] of [[0,100],[1,0],[10001,1],[1.5,1],[1,Number.MAX_SAFE_INTEGER+1],[-1,20]]) assert.equal(valid(true,rate,cap),false);
});

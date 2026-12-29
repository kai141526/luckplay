import test from 'node:test';
import assert from 'node:assert/strict';
import type { DrawFairnessDTO } from '../src/app/api';
import { normalizeOrderNo, validPersonalCode, verifyOrder, verifyByNumber } from '../src/modules/fairness/orderProof';
import { FAIRNESS_ALGO_ID, sha256Hex } from '../src/modules/fairness/verify';

test('only the complete public draw reference is accepted, with whitespace and case normalized', () => {
  assert.equal(normalizeOrderNo(' drw20261228c3e29e3680f6 '), 'DRW20261228C3E29E3680F6');
  for (const ref of ['SBK20261225CE26DEDD9BDE','VLT202612285DA906958AD8','123','DRW20261228C3E29E3680F6/']) {
    assert.equal(normalizeOrderNo(ref), '');
  }
  assert.ok(validPersonalCode('x'.repeat(64)));
  for (const code of ['','a b','中','x'.repeat(65)]) assert.equal(validPersonalCode(code),false);
});

async function historical() {
  const key = 'a3f5c8e1b2d40987654321fedcba9876543210abcdef1234567890fedcba4321';
  return {
    order_no:'DRW20261228C3E29E3680F6', fairness_seed_id:'123', seed_status:'REVEALED', server_seed_plain:key, server_seed_hash:await sha256Hex(key),
    client_seed:'player-seed-th-001', algo_id:FAIRNESS_ALGO_ID, nonce_start:0, quantity:2, total_weight:100000000,
    pool_items:[{ticket_start:1,ticket_end:50000000,weight:50000000,sku_id:'A'},
      {ticket_start:50000001,ticket_end:100000000,weight:50000000,sku_id:'B'}],
    hits:[{draw_nonce:1,ticket_no:56354931,sku_id:'B'},{draw_nonce:0,ticket_no:17907359,sku_id:'A'}],
  } as DrawFairnessDTO;
}

test('a multi-draw uses the original code and per-card nonce, and requires hash, ticket and SKU agreement', async () => {
  const order = await historical();
  const verified = await verifyOrder(order);
  assert.equal(verified?.ok,true);
  assert.deepEqual(verified?.rows.map(r=>r.ticket),[17907359,56354931]);
  for (const patch of [{server_seed_hash:'bad'},{client_seed:'later-code'},
    {hits:[{...order.hits[0],ticket_no:1},order.hits[1]]},
    {hits:[{...order.hits[0],sku_id:'A'},order.hits[1]]}]) {
    assert.equal((await verifyOrder({...order,...patch}))?.ok,false);
  }
});

test('unrevealed, missing, duplicate or inconsistent records cannot pass', async () => {
  const order=await historical();
  for (const patch of [{seed_status:'ACTIVE' as const},{server_seed_plain:''},{hits:[]},
    {hits:[order.hits[0],order.hits[0]]},{pool_items:order.pool_items.slice(1)},{algo_id:'unknown'}]) {
    assert.equal(await verifyOrder({...order,...patch}),null);
  }
});

test('history never rotates, active verification reveals only its own round and retains the original client code', async () => {
  const order = await historical();
  const rotations: string[] = [];
  const rotate = async (id: string) => {
    rotations.push(id);
    return {id, status:'REVEALED' as const, next_nonce:2, created_at:'', server_seed_hash:order.server_seed_hash,
      server_seed_plain:order.server_seed_plain, client_seed:'changed-after-draw'};
  };
  assert.ok((await verifyByNumber(order.order_no,async()=>order,rotate))?.ok);
  assert.deepEqual(rotations,[]);
  const active = async () => ({...order,seed_status:'ACTIVE' as const,server_seed_plain:undefined});
  assert.ok((await verifyByNumber(order.order_no,active,rotate))?.ok);
  assert.deepEqual(rotations,['123']);
  assert.equal(await verifyByNumber(order.order_no,active,()=>rotate('456')),null);
});

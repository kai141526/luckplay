// Tie private receipts to a user's pull, never to a name shared by other cards.
window.PV_ORDER_HISTORY = (function () {
  const D = window.PV_DATA;
  const seedUid = 'USR-7F3A91';
  const activeUid = () => D.REFERRAL_CONFIG.activeUid || D.USER_WATERMARK.uid;
  const owned = (row, uid) => (row.uid || seedUid) === uid;
  const pulls = (uid=activeUid()) => D.PACK_HISTORY.filter(h=>owned(h,uid) && !/^BB-/.test(h.id));
  function update(item, uid, patch) {
    if (!item.historyId) return false;
    const hits = pulls(uid).filter(h=>h.id === item.historyId && (!item.skuId || !h.skuId || item.skuId === h.skuId));
    if (hits.length !== 1 || !/^KEPT/i.test(hits[0].disposition || '')) return false;
    Object.assign(hits[0],patch);
    return true;
  }
  function sell(item,uid,creditRM,percent,saleSite) {
    const date = window.PV_PROMOS.getClockDate();
    const patch = {saleSite,disposition:'Sell Back '+percent+'%', creditRM, soldOn:date};
    if (!update(item,uid,patch)) {
      // An old card without a matching pull still needs its own real sale receipt.
      D.PACK_HISTORY.unshift({...item, ...patch, id:'BB-'+uid+'-'+item.id, uid, item:item.title, date,
        packId:item.packId || '', pack:item.pack || '', ticket:null});
    }
  }
  function reserve(item,uid,orderId) {
    update(item,uid,{disposition:'Cashout ('+orderId+')', cashoutId:orderId});
  }
  function restore(order, backup) {
    if (!order || order._cardsRestored) return;
    const uid = order.uid || seedUid, owner = window.PV_PROMO_WALLETS.emailForUid(uid);
    if (!owner) return;
    const existing = new Set(D.VAULT_ITEMS.filter(it=>(it.owner || window.PV_PROMO_WALLETS.seed) === owner).map(it=>it.id));
    for (const item of backup) {
      if (!item?.id || (item.owner && item.owner !== owner)) continue;
      if (!existing.has(item.id)) {
        D.VAULT_ITEMS.unshift({tab:'cards', status:'IN_VAULT', shipEligible:true, cashoutEligible:true, ...item, owner, selected:false});
        existing.add(item.id);
      }
      if (!item.historyId) continue;
      const h = pulls(uid).find(p=>p.id === item.historyId && (p.cashoutId === order.id ||
        (!p.cashoutId && String(p.disposition).includes('('+order.id+')'))));
      if (h) { h.disposition='KEPT (Vault)'; delete h.cashoutId; }
    }
    order._cardsRestored=true;
  }
  return {pulls, sell, reserve, restore};
})();

// A pack's campaign is resolved against the same pool and Bangkok clock as checkout.
window.PV_PACK_PROMO = (() => {
  const D = window.PV_DATA, PR = window.PV_PROMOS;
  const labels = {
    EVENT: ['Event', 'กิจกรรม', '专场', '專場'],
    LIMITED: ['Limited', 'จำนวนจำกัด', '限量', '限量'],
    GRAIL_UP: ['Grail up', 'เพิ่มรางวัลใหญ่', '大奖加码', '大獎加碼'],
    DISCOUNT: ['Offer', 'ส่วนลด', '特惠', '特惠'],
    showcase: ['Limited showcase', 'กิจกรรมจำกัดเวลา', '限时专场', '限時專場'],
    chase: ['Featured chase window', 'ช่วงรางวัลพิเศษ', '大奖精选时段', '大獎精選時段'],
    priceChange: ['Price changed. Review the new total.', 'ราคาเปลี่ยนแล้ว โปรดตรวจสอบยอดใหม่', '价格已变动，请确认新总价。', '價格已變動，請確認新總價。'],
    promoChange: ['Pack promotion changed. Review the refreshed offer.', 'โปรโมชันเปลี่ยนแล้ว โปรดตรวจสอบอีกครั้ง', '卡包活动已变更，请核对更新后的活动。', '卡包活動已變更，請核對更新後的活動。'],
    stockChange: ['Limited stock changed. Check the quantity.', 'จำนวนคงเหลือเปลี่ยนแล้ว โปรดตรวจสอบจำนวน', '限量库存已变动，请确认数量。', '限量庫存已變動，請確認數量。'],
    featured: ['Featured pack', 'ซองแนะนำ', '精选卡包', '精選卡包'],
    open: ['Open Pack', 'เปิดซอง', '开卡包', '開卡包']
  };
  function pick(lang, words) {
    return words[{'th': 1, 'zh-Hans': 2, 'zh-Hant': 3}[lang] || 0];
  }
  function label(key, lang) { return pick(lang, labels[key]); }
  function safeDiscount(pack, price, rows = D.getPoolForPack(pack.id)) {
    if (!Number.isFinite(price) || price <= 0 || price >= pack.priceRM ||
        Math.abs(price * 100 - Math.round(price * 100)) > 1e-8 || !rows.length) return false;
    const ev = rows.reduce((sum, row) => sum + row.valRM * row._w1e8 / D.T1E8, 0);
    return ev <= price * (1 - (2.1 + 5.5) / 100);
  }
  function getActivePackPromo(pack, lang = 'en') {
    const p = pack?.promo;
    if (!p?.enabled || pack.published === false || !['EVENT','DISCOUNT','LIMITED','GRAIL_UP'].includes(p.type) ||
        !PR.isDateRangeOpen(p.startsAt, p.endsAt)) return null;
    const isLimited = p.type === 'LIMITED', isDiscount = p.type === 'DISCOUNT';
    if (isLimited && !(Number.isInteger(p.limitedLeft) && Number.isInteger(p.limitedTotal) &&
        p.limitedLeft > 0 && p.limitedLeft <= p.limitedTotal)) return null;
    if (isDiscount && !safeDiscount(pack, p.promoPriceRM)) return null;
    const origPriceRM = pack.priceRM, effectivePriceRM = isDiscount ? p.promoPriceRM : origPriceRM;
    const discountPct = Math.round(100 * (origPriceRM - effectivePriceRM) / origPriceRM);
    const hours = PR.hoursLeft({endsAt: p.endsAt}), d = Math.floor(hours / 24), h = hours % 24;
    const timeLeftText = pick(lang, [d+'d '+h+'h left', 'เหลือ '+d+' วัน '+h+' ชม.', '剩 '+d+'天'+h+'小时', '剩 '+d+'天'+h+'小時']);
    const custom = Array.from(String(p.badge || '').trim()).slice(0, 14).join('');
    const badgeText = custom && custom !== p.type ? custom : isDiscount ? '-'+discountPct+'%' : label(p.type, lang).toUpperCase();
    return {...p, promoRev:p.rev || 1, promoType:p.type, origPriceRM, effectivePriceRM, isLimited, isDiscount, discountPct, timeLeftText, badgeText};
  }
  function getEffectivePackPriceRM(pack) { return getActivePackPromo(pack)?.effectivePriceRM ?? pack.priceRM; }
  function quoteOpen(pack, qty, {expectedUnitPriceRM, expectedLimited, expectedPromoRev, expectedPromoType} = {}) {
    const promo = getActivePackPromo(pack);
    const unit = promo?.effectivePriceRM ?? pack.priceRM;
    if ((expectedPromoRev != null && expectedPromoRev !== (promo?.promoRev ?? 0)) ||
        (expectedPromoType != null && expectedPromoType !== (promo?.promoType ?? ''))) return {ok:false, err:'PROMO_CHANGED'};
    if (expectedUnitPriceRM != null && expectedUnitPriceRM !== unit) return {ok: false, err: 'PRICE_CHANGED'};
    if ((expectedLimited && !promo?.isLimited) || (promo?.isLimited && qty > promo.limitedLeft)) {
      return {ok: false, err: 'LIMIT_CHANGED'};
    }
    return {ok: true, unit, isLimited: !!promo?.isLimited};
  }
  function featuredPacks(lang) {
    return D.PACKS.map(pack => ({pack, promo: getActivePackPromo(pack, lang)})).filter(row => row.promo?.syncRewards);
  }
  function pill(p, lang, home = false) {
    const n = p.limitedLeft;
    const text = home && p.isLimited ? pick(lang, [n+' left', 'เหลือ '+n, '剩 '+n+' 包', '剩 '+n+' 包']) : p.badgeText;
    return '<span class="pack-promo-pill" data-kind="'+p.type+'">'+D.esc(text)+'</span>';
  }
  function strip(p, state) {
    if (!p) return '';
    const lang = state.lang, count = p.limitedLeft+' / '+p.limitedTotal;
    let detail = label(p.type === 'GRAIL_UP' ? 'chase' : 'showcase', lang);
    if (p.isLimited) detail = pick(lang, [count+' packs left', 'เหลือ '+count+' ซอง', '剩余 '+count+' 包', '剩餘 '+count+' 包']);
    if (p.isDiscount) {
      const price = D.fmtPackPrice(p.effectivePriceRM, state.site), was = D.fmtPackPrice(p.origPriceRM, state.site);
      detail = pick(lang, [price+' (was '+was+')', price+' (เดิม '+was+')', price+'（原价 '+was+'）', price+'（原價 '+was+'）']);
    }
    return '<div class="pack-promo-strip">'+pill(p, lang)+'<span>'+D.esc(detail)+'</span><time>'+D.esc(p.timeLeftText)+'</time></div>';
  }
  return {getActivePackPromo, getEffectivePackPriceRM, safeDiscount, quoteOpen, featuredPacks, pill, strip, label};
})();

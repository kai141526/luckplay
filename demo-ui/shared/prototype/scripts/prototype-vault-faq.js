// Storefront, Vault and CMS read one catalogue. Edits and publication state are local to this demo.
window.PV_VAULT_FAQ = (() => {
  'use strict';
  const D=window.PV_DATA,U=window.PV_VAULT_UI,esc=D.esc;
  const LANGS=['zh-Hans','zh-Hant','en','th'],edits=new Map();
  const featured=['fq-1','vault-fmv','fq-2','vault-fee','vault-usdt-cashout','vault-shipping-window','fq-4','fq-3','fq-6','fq-8'];
  const categories={
    packs:['Opening','Buka pek','开包','開包'],
    deposit:['Top up','Tambah nilai','充值','儲值'],
    cards:['Cards','Kad','卡片','卡片'],
    cashout:['Cashout','Tunai','折现','折現'],
    shipping:['Shipping','Pos','发货','發貨'],
    rewards:['Rewards','Ganjaran','福利','福利']
  };
  const vaultIds={
    shipping:['vault-shipping-window','vault-expiry','fq-4','vault-vouchers','vault-payment','vault-pay-check','vault-preorder','vault-shortage','vault-compensation','vault-refund'],
    cards:['vault-fmv','fq-2','fq-7'],
    cashout:['fq-5','vault-fee','vault-usdt-cashout','vault-banks','vault-usdt-wallet','vault-change','vault-progress']
  };
  const topics=new Map([['fq-1','cards'],['fq-3','deposit'],['fq-6','packs'],['fq-8','rewards']]);
  for(const [category,ids] of Object.entries(vaultIds)) for(const id of ids) topics.set(id,category);
  const unpublished=new Set();
  const thai={
 "fq-6": [
  "ตรวจสอบผลการเปิดซองอย่างไร",
  "ไปที่บัญชีของฉัน แล้วเลือกตรวจสอบผล เมื่อเปิดเผยข้อมูลสุ่มของระบบแล้ว ให้ตรวจสอบค่าแฮช จากนั้นใช้ข้อมูลสุ่มของทั้งสองฝ่ายกับลำดับการเปิดเพื่อคำนวณหมายเลขอีกครั้ง"
 ],
 "fq-3": [
  "เปิดให้เติมเงินผ่านช่องทางใดบ้าง",
  "{methods}"
 ],
 "fq-1": [
  "เป็นการ์ดจริงหรือไม่",
  "เป็นการ์ดจริงจาก Pokémon และ One Piece การ์ดไม่เกรดเป็นการ์ดสภาพผ่านการใช้งาน"
 ],
 "fq-7": [
  "ทำไมการ์ดโบนัสยังถูกล็อกอยู่",
  "{first}"
 ],
 "vault-fmv": [
  "FMV คืออะไร",
  "FMV คือราคาตลาดอ้างอิงของการ์ดรุ่น เกรด และสภาพใกล้เคียงกัน ราคาอาจเปลี่ยนได้ โปรดตรวจสอบราคาขายคืนหรือยอดสุทธิที่แสดงก่อนยืนยัน"
 ],
 "fq-2": [
  "ขายคืนกับถอนเงินต่างกันอย่างไร",
  "ขายคืนแล้วได้รับยอดในบัญชีโดยไม่มีค่าธรรมเนียม ขายทีละใบทำได้ในคลิกเดียว หากเลือกหลายใบต้องยืนยัน ส่วนการถอนเงินจะโอนไปยังบัญชีรับเงินหลังหักค่าธรรมเนียม ตรวจสอบยอดสุทธิก่อนยืนยัน"
 ],
 "fq-5": [
  "ถอนเงินหลายใบพร้อมกันได้ไหม",
  "ได้ เลือกหลายใบรวมกัน ขั้นต่ำต่อรายการสำหรับธนาคารหรือกระเป๋าเงินคือ {minfiat} และสำหรับ USDT คือ {minusdt} ตรวจสอบบัญชีและยอดสุทธิก่อนยืนยัน"
 ],
 "vault-fee": [
  "ถอนเงินมีค่าธรรมเนียมเท่าไร",
  "ธนาคารหรือกระเป๋าเงิน {fee} ค่าธรรมเนียมเครือข่าย TRC20 {trc} หรือ BEP20 {bep} หากรับเงินสองช่องทางจะมีค่าธรรมเนียมทั้งสองช่องทาง รวมหลายใบในช่องทางเดียวคิดค่าธรรมเนียมครั้งเดียว"
 ],
 "vault-change": [
  "ถ้าโอนไม่สำเร็จ ต้องจ่ายค่าธรรมเนียมซ้ำไหม",
  "การลองโอนด้วยวิธีเดิมไม่เสียค่าธรรมเนียมซ้ำ การคืนเงินต้นต้องใช้บัญชีประเภทเดิม ตรวจสอบบัญชีใหม่ ค่าธรรมเนียม และยอดสุทธิในประวัติการถอนก่อนยืนยัน ต้องผ่านการอนุมัติจากเจ้าหน้าที่สองคน ยอดที่ได้รับแล้วไม่เปลี่ยนแปลง"
 ],
 "vault-progress": [
  "ติดตามการถอนเงินได้ที่ไหน",
  "ไปที่บัญชีของฉัน แล้วเลือกคำสั่งซื้อและการถอนเงิน หากได้รับเพียงบางส่วน ให้ดูสถานะของอีกส่วนในคำสั่งซื้อเดียวกัน แจ้งหมายเลขรายการเมื่อติดต่อเจ้าหน้าที่"
 ],
 "vault-banks": [
  "เพิ่มบัญชีรับเงินอย่างไร",
  "เลือกวิธีรับเงินในคลังหรือหน้ายืนยันการถอน เลือกธนาคารหรือกระเป๋าเงิน ตรวจข้อมูลบัญชีและเบอร์โทรก่อนบันทึก"
 ],
 "vault-usdt-cashout": [
  "ทำไมเลือกถอนเป็น USDT ไม่ได้",
  "ต้องคืนเงินต้นไปช่องทางเดิมก่อน จึงอาจได้รับสองรายการ เมื่อคืนเงินต้นครบแล้ว เลือกธนาคาร กระเป๋าเงิน หรือ USDT ที่ผูกไว้ได้ หากมีรายการค้างอยู่ให้รอผลก่อน"
 ],
 "vault-usdt-wallet": [
  "ผูกกระเป๋า USDT อย่างไร",
  "เพิ่มที่อยู่ได้ไม่เกิน 5 รายการที่วิธีรับเงินในคลังหรือหน้ายืนยันการถอน ลบที่อยู่ที่ยังมีรายการค้างอยู่ไม่ได้ ค่าธรรมเนียม TRC20 {trc} หรือ BEP20 {bep} ตรวจสอบเครือข่าย ที่อยู่ และยอดสุทธิก่อนยืนยัน"
 ],
 "vault-shipping-window": [
  "ขอจัดส่งได้ภายในกี่วัน",
  "ขอจัดส่งภายใน {days} วันหลังเปิดซอง กำหนดเวลาของแต่ละรายการยึดตามวันที่ได้รับ แตะรายการเพื่อดูเวลาสิ้นสุด"
 ],
 "vault-expiry": [
  "ถ้าเลยกำหนดขอจัดส่งต้องทำอย่างไร",
  "หลังหมดเวลาจะขอจัดส่งไม่ได้ ตรวจสอบในคลังว่ายังขายคืนหรือถอนเงินได้หรือไม่"
 ],
 "fq-4": [
  "ค่าส่งคิดอย่างไร",
  "จัดส่งในไทยตามรหัสไปรษณีย์ การ์ดไม่เกรด 1 ช่อง การ์ดเกรดหรือซองซีล 5 ช่อง รวมได้ 15 ช่องต่อกล่อง เศษคิดเต็มกล่อง กล่องซีลและลังซีลคิดแยกต่อชิ้นในอัตราเดียวกัน ตรวจสอบค่าส่งและค่าประกันก่อนยืนยัน"
 ],
 "vault-payment": [
  "ต้องจ่ายค่าส่งเมื่อใด",
  "หากมีค่าส่ง ให้ชำระภายใน 30 นาทีหลังสร้างคำสั่งซื้อ การค้างชำระไม่ขยายเวลาขอจัดส่ง ยอดศูนย์ไม่ต้องชำระเงิน"
 ],
 "vault-vouchers": [
  "คูปองค่าส่งใช้ได้เท่าไร",
  "ใช้ได้ 1 ใบต่อคำสั่งซื้อ ลดค่าส่งกล่องการ์ดได้ไม่เกิน 1 กล่องตามมูลค่าคูปอง ไม่รวมค่าประกัน ค่าส่งกล่องซีลและลังซีล"
 ],
 "vault-shortage": [
  "ทำอย่างไรเมื่อสินค้าพรีออเดอร์หมด",
  "เลือกสินค้าทดแทนที่ตรงตามสเปก เครดิต หรือเงินชดเชย โดยอิง FMV ตอนสั่งซื้อหรือปัจจุบัน แล้วแต่ราคาใดสูงกว่า ระบบออกค่าธรรมเนียมให้และไม่หักเงินต้น เครดิตใช้เหมือนยอดขายคืนและไม่นับเป็นการเติมเงิน"
 ],
 "vault-compensation": [
  "รับเงินชดเชยจากสินค้าขาดได้ทางใด",
  "รับเข้าบัญชีธนาคารหรือกระเป๋าเงินของคุณที่ผูกไว้เท่านั้น ไม่รองรับ USDT ค่าส่งและค่าประกันส่วนเกินจะคืนผ่านช่องทางเดิม"
 ],
 "vault-refund": [
  "ถ้าสินค้าขาด จะคืนค่าส่งและคูปองอย่างไร",
  "คำนวณใหม่ตามอัตราเดิมและคืนส่วนต่างผ่านช่องทางเดิม ถ้ายังมีกล่องการ์ดจะใช้คูปองต่อ หากไม่เหลือกล่องการ์ดจะคืนคูปอง แม้ยังส่งกล่องซีลหรือลังซีลอยู่ ถ้าคูปองหมดอายุจะให้ใบใหม่มูลค่าเท่าเดิม มีอายุ 7 วัน"
 ],
 "vault-preorder": [
  "จะได้รับสินค้าพรีออเดอร์ภายใน 72 ชั่วโมงไหม",
  "72 ชั่วโมงคือระยะเวลาจัดซื้อ จะจัดส่งหลังตรวจรับครบทุกชิ้น ติดตามได้ที่ประวัติการจัดส่ง"
 ],
 "vault-pay-check": [
  "จ่ายค่าส่งแล้วแต่สถานะไม่เปลี่ยน ทำอย่างไร",
  "ตรวจสอบคำสั่งจัดส่งเดิมก่อน อย่าจ่ายซ้ำ ระบบจะตรวจสอบเวลาที่จ่ายกับผู้ให้บริการ แจ้งหมายเลขรายการเมื่อติดต่อเจ้าหน้าที่"
 ],
 "fq-8": [
  "เชิญเพื่อนแล้วได้รับอะไร",
  "{invitation}"
 ]
};
  const tr=(lang,en,th,zh,tw)=>({en,th,'zh-Hans':zh,'zh-Hant':tw}[lang]||en);
  const dynamic=state=>{
    const site=D.SITES.th,fx=D.FX_CONFIG||{},lang=state.lang,ref=window.PV_CASHIER_DETAIL.referralRules();
    const t=(...a)=>tr(lang,...a),min=PV_PAYOUT_ROUTING.minimums(),pay=window.LP_TH_PAY;
    const cash=pay?.payout?.enabled===true, days=site.shipDeadlineDays;
    const amount=n=>Number.isFinite(n)&&n>=0?U.money(state,n):null;
    const units=n=>Number.isFinite(n)&&n>=0?n.toFixed(2)+' USDT':null;
    const options=pay.channels({...state,site:'th',isAuthenticated:true});
    const list=options.map(row=>row.rail==='FIAT'?row.name:'USDT · '+PV_CASHIER_DETAIL.usdtDepositConfig('th').networks.join(' / ')).join(' + ');
    const methods=list?t('Available in this demo — ','ช่องทางในโหมดทดลอง ','演示通道 · ','示範管道 · ')+list:
      t('No deposit channels are available.','ยังไม่เปิดช่องทางเติมเงิน','充值通道暂未开放。','儲值管道暫未開放。');
    const first=LP_RULES.firstReady()&&LP_RULES.plugged('CMP-FIRST-TOPUP')?
      t('A qualifying deposit unlocks these bonus cards.','เติมเงินตามเงื่อนไขเพื่อปลดล็อกการ์ดโบนัส','符合条件的首充可解锁赠卡。','符合條件的首儲可解鎖贈卡。'):
      t('The first deposit promotion is paused. Existing benefits remain.','พักกิจกรรมเติมเงินครั้งแรก สิทธิ์เดิมยังคงอยู่','首充活动暂未开放，已获权益保留。','首儲活動暫未開放，已獲權益保留。');
    const invitation=ref.enabled&&LP_RULES.plugged('CMP-C2C-REFERRAL')&&LP_RULES.canInvite()?
      t(`Friends get ${ref.inviteeBonusPct}% on eligible first deposits up to ${amount(ref.inviteeBonusCapRM)}. You get ${ref.inviterPct}% of eligible paid openings within ${ref.windowDays} days.`,
        `เพื่อนได้โบนัส ${ref.inviteeBonusPct}% เมื่อเติมเงินครั้งแรกตามเงื่อนไข สูงสุด ${amount(ref.inviteeBonusCapRM)} คุณได้รับ ${ref.inviterPct}% จากการเปิดซองที่เข้าเกณฑ์ภายใน ${ref.windowDays} วัน`,
        `好友首充达标加赠 ${ref.inviteeBonusPct}%，最高 ${amount(ref.inviteeBonusCapRM)}。注册后 ${ref.windowDays} 天内符合条件的实付开包，你可获 ${ref.inviterPct}%。`,
        `好友首儲達標加贈 ${ref.inviteeBonusPct}%，最高 ${amount(ref.inviteeBonusCapRM)}。註冊後 ${ref.windowDays} 天內符合條件的實付拆卡，你可獲 ${ref.inviterPct}%。`)+
      t(` Cap per friend ${amount(ref.perFriendCapRM)}. ${ref.monthKey} limits are ${ref.monthlyFriendLimit} friends and ${amount(ref.monthlyCapRM)}. Existing invites keep the terms at binding.`,
        ` สูงสุด ${amount(ref.perFriendCapRM)} ต่อเพื่อน เดือน ${ref.monthKey} จำกัด ${ref.monthlyFriendLimit} คน และ ${amount(ref.monthlyCapRM)} คำเชิญเดิมใช้เงื่อนไขเมื่อผูกบัญชี`,
        `每人上限 ${amount(ref.perFriendCapRM)}。${ref.monthKey} 最多 ${ref.monthlyFriendLimit} 人、${amount(ref.monthlyCapRM)}。原邀请仍按绑定时的条件。`,
        `每人上限 ${amount(ref.perFriendCapRM)}。${ref.monthKey} 最多 ${ref.monthlyFriendLimit} 人、${amount(ref.monthlyCapRM)}。原邀請仍按綁定時的條件。`):
      t('New invites are paused. Earned rewards remain.','พักกิจกรรมเชิญเพื่อน รางวัลเดิมยังคงอยู่','邀请活动暂未开放，已获奖励保留。','邀請活動暫未開放，已獲獎勵保留。');
    return {days:Number.isInteger(days)&&days>=3&&days<=7?days:null,methods,first,invitation,
      fee:cash?amount(fx.fiatCashoutFeeRM):null,trc:cash?units(fx.trc20FeeUsdt):null,bep:cash?units(fx.bep20FeeUsdt):null,
      minfiat:cash?amount(min?.fiat):null,minusdt:cash?units(min?.usdt):null};
  };
  const tokens=value=>[...value.matchAll(/\{[a-z]+\}/g)].map(a=>a[0]).sort().join(' ');
  function resolve(value,vars,unavailable) {
    if (tokens(value).split(' ').some(x=>x && vars[x.slice(1,-1)]==null)) return unavailable;
    return value.replace(/\{([a-z]+)\}/g,(_,key)=>String(vars[key]));
  }
  function catalogue(state,lang=state.lang||'en') {
    const s={...state,site:state.site||'th',lang}, t=(...a)=>U.pick(s,...a), vars=dynamic(s);
    const vault=[
      ['vault-shipping-window','shipping',
        t('How long do I have to request shipping?', 'Berapa lama untuk mohon penghantaran?', '抽中后多久内可以申请发货？', '抽中後多久內可以申請發貨？'),
        t('For new cards, request shipping within {days} days of the draw. Each card keeps its original deadline. Tap it to check the exact time.',
          'Untuk kad baharu, mohon dalam {days} hari selepas cabutan. Tarikh akhir setiap kad kekal. Ketik kad untuk melihat masa tepat.',
          '新抽到的卡请在 {days} 天内申请。每张卡按抽中时的规则计时，点开卡片可查准确截止时间。',
          '新抽到的卡請在 {days} 天內申請。每張卡依抽中時的規則計時，點開卡片可查確切截止時間。')],
      ['vault-expiry', 'expiry', t('What happens after the shipping deadline?', 'Apa berlaku apabila tempoh penghantaran tamat?', '错过发货期限怎么办？', '錯過發貨期限怎麼辦？'), t('You can no longer request shipping. Check the card in Vault for Sell Back or Cashout availability.', 'Anda tidak boleh memohon penghantaran lagi. Semak kad di Koleksi untuk pilihan Jual Balik atau Tunai.', '到期后不能再申请发货。能否卖回或折现，请查看藏品库里这张卡的可用操作。', '到期後不能再申請發貨。能否賣回或折現，請查看藏品庫裡這張卡的可用操作。')],
      ['vault-fmv','fmv',
        t('What is FMV?', 'Apakah FMV?', '什么是 FMV？', '什麼是 FMV？'),
        t('FMV (Fair Market Value) is the estimated market price of a card of the same edition, grade and condition. It can change. Check the Sell Back quote or Cashout total for what you’ll receive.',
          'FMV (Fair Market Value) ialah anggaran nilai pasaran kad dengan edisi, gred dan keadaan yang sama. Nilainya boleh berubah. Semak sebut harga Jual Balik atau jumlah bersih Tunai untuk amaun sebenar.',
          'FMV（Fair Market Value，公平市场价值）是同版本、同评级、相近品相卡牌的市场参考价，会随行情变化。实际到账看卖回报价或折现结算单。',
          'FMV（Fair Market Value，公平市場價值）是同版本、同評級、相近品相卡牌的市場參考價，會隨行情變化。實際入帳以賣回報價或折現結算單為準。')],
      ['fq-2','sell',t('Sell Back or Cashout?', 'Jual Balik atau Tunai?', '卖回和折现有什么区别？', '賣回和折現有什麼區別？'),
        t('Sell Back adds the quoted amount to your balance with no fee. One tap sells one card. Confirm first for a batch. Cashout pays an external account after fees.',
          'Jual Balik menambah amaun yang tertera ke baki anda tanpa caj. Satu ketik untuk satu kad. Sahkan dahulu untuk jualan pukal. Tunai dibayar ke akaun luar selepas caj.',
          '卖回按报价计入站内余额，免手续费。单卡点一次即卖，批量需确认。折现扣费后付到收款账户，确认前可查看实收。',
          '賣回按報價計入站內餘額，免手續費。單卡點一次即賣，批量需確認。折現扣費後付到收款帳戶，確認前可查看實收。')],
      ['fq-5', 'cashout', t('Can I combine cards for Cashout?', 'Boleh gabung kad untuk Tunai?', '可以合并折现吗？', '可以合併折現嗎？'), t('Yes. Select cards together. Each payout must reach {minfiat} for bank or eWallet, or {minusdt} for USDT, and fit your available balance. Check the destination and net amount before confirming.', 'Ya. Pilih beberapa kad. Setiap bayaran mesti mencapai {minfiat} untuk bank atau eDompet, atau {minusdt} untuk USDT, dan dalam baki yang tersedia. Semak destinasi dan jumlah bersih sebelum mengesahkan.', '可以，勾选多张卡一起折现。银行卡或电子钱包每笔最低 {minfiat}，USDT 每笔最低 {minusdt}，且不能超过可用余额。确认前请核对收款账户和实收金额。', '可以，勾選多張卡一起折現。銀行卡或電子錢包每筆最低 {minfiat}，USDT 每筆最低 {minusdt}，且不能超過可用餘額。確認前請核對收款帳戶和實收金額。')],
      ['vault-fee','fee',
        t('What does Cashout cost?', 'Berapa caj Tunai?', '折现怎么收费？', '折現怎麼收費？'),
        t('Bank or eWallet · {fee}. TRC20 · {trc}. BEP20 · {bep}.\nWhen Cashout goes to both, you pay the local fee and the selected network fee. Multiple cards paid together to one method share one fee.',
          'Bank atau eDompet · {fee}. TRC20 · {trc}. BEP20 · {bep}.\nUntuk dua kaedah, kedua-dua caj dikenakan. Kad yang dibayar bersama melalui kaedah yang sama berkongsi satu caj.',
          '银行卡或电子钱包 {fee}。TRC20 网络费 {trc}，BEP20 网络费 {bep}。\n分两笔到账时，银行或电子钱包手续费和所选网络费都要收。多张卡合并到同一渠道，只收该渠道一次费用。',
          '銀行卡或電子錢包 {fee}。TRC20 網路費 {trc}，BEP20 網路費 {bep}。\n分兩筆到帳時，銀行或電子錢包手續費和所選網路費都要收。多張卡合併到同一管道，只收該管道一次費用。')],
      ['fq-4','postage',t('How much is shipping?','','运费怎么算？','運費怎麼算？'),
        t('We ship within Thailand by postcode. A raw card uses 1 slot. A graded card or a sealed pack uses 5. Each 15 slots or part thereof counts as one box. Sealed boxes and cases cost the same per piece and are billed separately. Check shipping and insurance before confirming.','',
        '仅寄泰国境内，按邮编计费。裸卡 1 格，评级卡、原封散包各 5 格，合计每 15 格一箱，不足一箱按一箱。原封盒和原封整箱不占格，另按件收取相同运费。提交前请核对运费和保价费。',
        '僅寄泰國境內，按郵遞區號計費。裸卡 1 格，評級卡、原封散包各 5 格，合計每 15 格一箱，不足一箱按一箱。原封盒和原封整箱不佔格，另按件收取相同運費。送出前請核對運費和保價費。')],
      ['vault-payment', 'payment', t('When is shipping payment due?', 'Bila perlu bayar penghantaran?', '申请发货后多久内要付款？', '申請發貨後多久內要付款？'), window.PV_VAULT_SHIPPING.paymentNote(s)],
      ['vault-vouchers','vouchers',t('How do I use a shipping voucher?','','运费券能抵多少？','運費券能抵多少？'),
        t('One voucher per order covers up to one card shipping box, capped at its face value. Sealed boxes, cases and insurance are excluded.','',
          '每单一张，最多按券面抵一个卡箱的基础运费。原封盒、整箱的件费和保价费不能抵扣。','每單一張，最多按券面抵一個卡箱的基本運費。原封盒、整箱的件費和保價費不能抵扣。')],
      ['vault-shortage','shortage',
        t('What if a card can’t be sourced?', 'Bagaimana jika kad tidak dapat diperoleh?', '预购卡缺货怎么办？','預購卡缺貨怎麼辦？'),
        t('Choose an equivalent replacement, credit or cash. Compensation uses the higher of the original and current FMV. We pay the fees and your deposit principal stays unchanged. You can spend credit like your Sell Back balance. It does not count as a deposit.',
          'Pilih kad ganti setara, kredit atau tunai. Kami guna FMV asal atau semasa, yang lebih tinggi. Kami menanggung caj bayaran. Baki deposit anda tidak berkurang. Kredit boleh digunakan seperti baki Jual Balik dan tidak dikira sebagai deposit.',
          '可选等效替代、等值积分或现金赔付。赔付按原 FMV 和当前 FMV 中较高的金额计算，平台承担手续费，不冲抵充值本金。积分和卖回余额一样使用，不算充值。',
          '可選等效替代、等值積分或現金賠付。賠付按原 FMV 和目前 FMV 中較高的金額計算，平台承擔手續費，不抵扣儲值本金。積分和賣回餘額一樣使用，不算儲值。')],
      ['vault-compensation','compensation',
        t('Where can I receive compensation?', 'Di mana saya boleh menerima pampasan?', '缺货赔款能收在哪里？','缺貨賠款可以收在哪裡？'),
        t('Choose an eligible linked Thai bank account or eWallet. USDT is unavailable for compensation. Any shipping and insurance refund goes back to the original payment method.',
          'Pilih akaun bank Thailand atau e-dompet anda yang dipautkan. USDT tidak tersedia untuk pampasan. Bayaran penghantaran dan insurans dipulangkan melalui kaedah asal.',
          '可选已绑定的本人银行卡或电子钱包，暂不支持 USDT。运费和保价费退回原支付方式。',
          '可選已綁定的本人銀行卡或電子錢包，暫不支援 USDT。運費和保價費退回原支付方式。')],
      ['vault-refund','refund',t('What if an item is out of stock?','','缺货时运费和券怎么退？','缺貨時運費和券怎麼退？'),
        t('We refund the difference in shipping and insurance to the original payment method. Your voucher applies while a card box remains. When the last card box is cancelled, even if sealed items still ship, the voucher is returned. An expired voucher is replaced at the same value for 7 days.','',
        '多付的运费和保价费原路退回。有卡箱就继续抵扣。最后一个卡箱取消时，即使原封盒或整箱照发，也退回原券。过期则补同额券，有效期 7 天。',
        '多付的運費和保價費原路退回。有卡箱就繼續抵扣。最後一個卡箱取消時，即使原封盒或整箱照發，也退回原券。過期則補同額券，有效期 7 天。')],
      ['vault-change','change',
        t('Will a failed payout cost me another fee?', 'Adakah bayaran gagal dikenakan caj lagi?', '打款失败会再扣一次费吗？','打款失敗會再扣一次費嗎？'),
        t('Retrying the same payment adds no fee. A deposit can only be returned to another linked account of the same type. A USDT deposit goes to a USDT wallet. If you’re offered a change, confirm the new details, fee and net amount in Cashout history. Two different reviewers approve the changed destination before paying. A successful payment stays as it was.',
          'Cubaan semula yang sama tiada caj tambahan. Deposit hanya boleh dipulangkan ke akaun terpaut yang sama jenis. Deposit USDT mesti ke dompet USDT. Jika kaedah baharu ditawarkan, sahkan butiran, caj dan amaun bersih baharu dalam sejarah Tunai. Dua penyemak berbeza meluluskan kaedah baharu sebelum bayaran. Bayaran berjaya tidak terjejas.',
          '原方式重试不重复扣费。退本金只能换同类账户，例如 USDT 换另一个已绑定的 USDT 钱包。如有更换方案，先在折现记录确认新账户、费用和实收，再由两名不同审核人员批准后打款。已到账的部分不变。',
          '原方式重試不重複扣費。退本金只能換同類帳戶，例如 USDT 換另一個已綁定的 USDT 錢包。如有更換方案，先在折現紀錄確認新帳戶、費用和實收，再由兩名不同審核人員批准後付款。已入帳的部分不變。')],
      ['vault-preorder','preorder',
        t('What does 72h mean on a pre-order?', 'Apakah maksud 72j pada kad prapesan?', '预购卡 72 小时就能收到吗？', '預購卡 72 小時就能收到嗎？'),
        t('72 hours is the sourcing window. Shipping starts after all cards in your parcel arrive and pass inspection. Check Shipments for updates.',
          '72 jam ialah tempoh mendapatkan kad. Penghantaran bermula selepas semua kad dalam bungkusan diterima dan diperiksa. Semak status di Penghantaran.',
          '72 小时是采购时限。包裹里的卡到齐并验收后才会发出，可在发货记录查看进度。',
          '72 小時是採購期限。包裹裡的卡到齊並驗收後才會寄出，可在寄送紀錄查看進度。')],
      ['vault-pay-check','pay-check',
        t('Paid, but the status hasn’t changed?', 'Sudah bayar tetapi status masih sama?', '运费已扣，状态没更新怎么办？', '運費已扣，狀態沒更新怎麼辦？'),
        t('Check the original shipment and avoid paying twice. We verify the payment time with your provider. Contact support with the order number if needed.',
          'Semak pesanan asal dan jangan bayar lagi. Kami menyemak masa pembayaran dengan penyedia anda. Jika perlu, beri nombor pesanan kepada khidmat pelanggan.',
          '先查原发货单，避免重复付款。平台会向支付渠道核对付款时间。需要帮助时，请把订单号发给客服。',
          '先查原寄送訂單，避免重複付款。平台會向付款管道核對付款時間。需要協助時，請把訂單編號提供給客服。')],
      ['vault-progress','tracking',
        t('Where can I check a Cashout?', 'Di mana saya boleh menyemak Tunai?', '去哪里看折现进度？', '去哪裡看折現進度？'),
        t('Open Account → Orders → Cashout to check each payment. If only one has arrived, check the other payment on the same order before contacting support.',
          'Buka Akaun → Pesanan → Tunai untuk menyemak setiap bayaran. Jika hanya satu diterima, semak bayaran kedua dalam pesanan yang sama sebelum menghubungi sokongan.',
          '打开「账户 → 订单 → 折现」，查看每笔打款的状态。只收到一笔时，先在同一订单里查看另一笔进度。需要帮助时可提供订单号。',
          '開啟「帳戶 → 訂單 → 折現」，查看每筆付款的狀態。只收到一筆時，先在同一訂單裡查看另一筆進度。需要協助時可提供訂單編號。')],
      ['vault-banks','bank',
        t('Where do I add a bank or eWallet?', 'Bagaimana cara memaut bank atau eDompet?', '怎么添加银行卡或电子钱包？', '怎麼新增銀行卡或電子錢包？'),
        t('Open Payouts in Vault or add an account at checkout. Choose the bank or eWallet, then check the account details and phone number before saving.',
          'Buka Bayaran dalam Koleksi atau tambah akaun semasa pengesahan. Pilih bank atau eDompet. Semak butiran akaun dan nombor telefon sebelum menyimpan.',
          '在「藏品库 → 收款方式」或确认折现时添加。选择银行或电子钱包，核对账户信息和手机号后保存。',
          '在「藏品庫 → 收款方式」或確認折現時新增。選擇銀行或電子錢包，核對帳戶資料和手機號碼後儲存。')],
      ['vault-usdt-cashout','route',
        t('When can I choose USDT?','Bila saya boleh memilih USDT?','为什么不能选 USDT 折现？','為什麼不能選 USDT 折現？'),
        t('Cashout goes back to your original payment methods first, sometimes in two payments. Once deposits on both have been returned, choose a linked bank, eWallet or USDT wallet. You may need to wait for a pending payment.',
          'Tunai dipulangkan melalui kaedah deposit asal dahulu, kadangkala dalam dua bayaran. Selepas kedua-dua deposit dipulangkan sepenuhnya, pilih bank, eDompet atau dompet USDT yang dipautkan. Tunggu jika bayaran terdahulu masih diproses.',
          '折现优先退回原充值渠道，有时会分两笔。两种渠道的充值本金都退完后，可自选已绑定的银行卡、电子钱包或 USDT。上一笔仍在处理时，可能需要等它完成。',
          '折現優先退回原儲值管道，有時會分兩筆。兩種管道的儲值本金都退完後，可自選已綁定的銀行卡、電子錢包或 USDT。上一筆仍在處理時，可能需要等它完成。')],
      ['vault-usdt-wallet','wallet',
        t('How do I link a USDT wallet?','Bagaimana cara memaut dompet USDT?','如何绑定 USDT 钱包？','如何綁定 USDT 錢包？'),
        t('Go to Vault → Payouts or link a wallet at checkout. You can link up to 5 addresses. Addresses with pending payments cannot be removed.\nNetwork fees · TRC20 {trc}, BEP20 {bep}.\nCheck the network, address and net amount before confirming.',
          'Pergi ke Koleksi → Bayaran atau pautkan dompet semasa pengesahan. Had 5 alamat. Alamat dengan bayaran tertunda tidak boleh dibuang.\nCaj rangkaian · TRC20 {trc}, BEP20 {bep}.\nSemak rangkaian, alamat dan jumlah bersih sebelum mengesahkan.',
          '在「藏品库 → 收款方式」或「确认折现」里绑定。最多 5 个地址，有未完成订单的地址暂不能删除。\n网络费为 TRC20 {trc}、BEP20 {bep}。\n确认前请核对网络、地址和实收金额。',
          '在「藏品庫 → 收款方式」或「確認折現」裡綁定。最多 5 個地址，有未完成訂單的地址暫不能刪除。\n網路費為 TRC20 {trc}、BEP20 {bep}。\n確認前請核對網路、地址和實收金額。')]
    ];
    const templates=new Map(window.PV_I18N_CONTENT.extraFaq(lang).map(row=>[row.id,row]));
    templates.set('fq-1',{q:t('Are these physical cards?','','卡片是实物吗？','卡片是實物嗎？'),
      a:t('Yes. Luckplay offers physical Pokémon and One Piece cards. Raw cards are in circulated condition.','','是的，Luckplay 提供宝可梦和海贼王实体卡。裸卡为流通品相。','是的，Luckplay 提供寶可夢和航海王實體卡。裸卡為流通品相。')});
    templates.set('fq-7',{q:t('What is a locked bonus card?','','什么是待解锁赠卡？','什麼是待解鎖贈卡？'),a:'{first}'});
    templates.set('fq-8',{key:'invite',q:t('How do invites work?','','邀请好友有什么奖励？','邀請好友有什麼獎勵？'),a:'{invitation}'});
    for(const [id,key,q,a] of vault)templates.set(id,{id,key,q,a});
    if(lang==='th')for(const [id,[q,a]] of Object.entries(thai))templates.set(id,{...templates.get(id),q,a});
    // New CMS drafts have no public placement until explicitly published.
    for(const row of D.FAQ_ITEMS)if(!templates.has(row.id))templates.set(row.id,row);
    const order=Object.keys(categories);
    const group=id=>topics.get(id)||templates.get(id).category;
    const all=[...templates.keys()].sort((a,b)=>order.indexOf(group(a))-order.indexOf(group(b)));
    const vaultList=Object.values(vaultIds).flat();
    const published=id=>!unpublished.has(id);
    const read=id=>{
      const base=templates.get(id),edit=edits.get(lang+'|'+id);
      const pending=tr(lang,'Cashout is paused. Check existing orders for the original fees.','ยังไม่เปิดถอนเงิน โปรดดูค่าธรรมเนียมเดิมจากคำสั่งซื้อ','折现暂未开放。旧单费用请查看原记录。','折現暫未開放。舊單費用請查看原紀錄。');
      const q=edit?.q??base.q, category=group(id);
      const surfaces=['全站',featured.includes(id)&&'首页精选',vaultList.includes(id)&&'藏品库'].filter(Boolean).join(' · ');
      const answer=edit?.a && tokens(edit.a)===tokens(base.a)?edit.a:base.a;
      const unavailable=['fq-5','vault-fee','vault-usdt-wallet'].includes(id)?pending:tr(lang,'Information unavailable. Try again later.','ไม่พบข้อมูล โปรดลองอีกครั้งภายหลัง','信息暂不可用，请稍后重试。','資訊暫時無法取得，請稍後再試。');
      return {id,key:base.key||id,q,a:resolve(answer,vars,unavailable),template:answer,defaultAnswer:base.a,
        category,surfaces:published(id)?surfaces:'未发布',published:published(id),vaultTopic:vaultList.includes(id),custom:!!edit};
    };
    return {home:featured.filter(published),vault:vaultList.filter(published),site:all.filter(published),all,read};
  }
  function entries(state,scope='vault') {
    const c=catalogue(state);
    return (scope==='site'?c.site:c.vault).map(c.read);
  }
  function home(state) {
    const c=catalogue(state);return c.home.map(c.read);
  }
  function admin(state,lang) {
    const c=catalogue(state,lang);return c.all.map(c.read);
  }
  function publish(id,enabled,state) {
    if(!topics.has(id) && !D.FAQ_ITEMS.some(row=>row.id===id))return false;
    if(!enabled){unpublished.add(id);return true;}
    for(const lang of LANGS){
      const row=catalogue(state,lang).read(id);
      if(!row.category || !row.q.trim() || !row.template.trim())return false;
    }
    unpublished.delete(id);
    return true;
  }
  function update(id,lang,field,value,state={}) {
    const row=admin(state,lang).find(r=>r.id===id);
    if(!row || !LANGS.includes(lang) || !['q','a'].includes(field))return false;
    if(!value.trim() || /[{}]/.test(value.replace(/\{[a-z]+\}/g,'')) ||
      tokens(value)!==tokens(field==='a'?row.defaultAnswer:''))return false;
    const key=lang+'|'+id;
    edits.set(key,{...edits.get(key),[field]:value});return true;
  }
  function restore(id,lang) {
    if(topics.has(id))edits.delete(lang+'|'+id);
  }
  let added=0;
  function add() {
    let id;
    do{id='faq-custom-'+(++added);}while(D.FAQ_ITEMS.some(row=>row.id===id));
    D.FAQ_ITEMS.push({id,q:'',a:'',category:''});
    unpublished.add(id);
    return id;
  }
  function open(state,scope='vault') {
    const site=scope==='site',t=(...a)=>U.pick(state,...a);
    const heading=site?t('All FAQs','Semua soalan lazim','全部常见问题','全部常見問題'):
      t('Vault FAQ','Soalan lazim koleksi','藏品库常见问题','藏品庫常見問題');
    const rows=entries(state,scope);
    const filters=site?Object.keys(categories):Object.keys(vaultIds);
    const labels=['all',...filters.filter(key=>rows.some(r=>r.category===key))];
    const bar=labels.map(key=>{
      const label=state.lang==='th'?({all:'ทั้งหมด',packs:'เปิดซอง',deposit:'เติมเงิน',cards:'การ์ด',cashout:'ถอนเงิน',shipping:'จัดส่ง',rewards:'รางวัล'})[key]:key==='all'?t('All','Semua','全部','全部'):t(...categories[key]);
      return `<button type="button" data-vf-filter="${key}" aria-pressed="${key==='all'}">${esc(label)}</button>`;
    }).join('');
    const list=rows.map(row=>`<details name="vault-help" data-vf-id="${esc(row.id)}" data-vf-group="${esc(row.category)}"><summary>${esc(row.q)}</summary><p>${esc(row.a)}</p></details>`).join('');
    const empty=t('No FAQs available yet.','Belum ada soalan lazim.','暂无常见问题。','暫無常見問題。');
    const content=list?`<div class="vf-filters" role="group" aria-label="${esc(heading)}">${bar}</div><div class="vf-faq__list">${list}</div>`:`<p>${esc(empty)}</p>`;
    window.PV_MODALS.open(heading,`<section class="vf-faq" data-no-i18n="1" aria-label="${esc(heading)}">${content}</section>`,false);
    const root=document.querySelector('.vf-faq');
    if(!root)return;
    const buttons=root.querySelectorAll('[data-vf-filter]');
    const panels=root.querySelectorAll('[data-vf-id]');
    buttons.forEach(btn=>btn.addEventListener('click',()=>{
      const key=btn.dataset.vfFilter;
      if(btn.getAttribute('aria-pressed')==='true')return;
      buttons.forEach(x=>x.setAttribute('aria-pressed',String(btn===x)));
      panels.forEach(el=>{
        el.open=false;
        el.hidden=key!=='all' && el.dataset.vfGroup!==key;
      });
    }));
  }
  return {open,entries,home,admin,update,restore,add,publish,categories,LANGS};
})();

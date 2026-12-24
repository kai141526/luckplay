// TH session-only receiving destinations. Provider binding remains off.
window.PV_BANKS = (function () {
  const D = window.PV_DATA;
  const pick = function (lg, m) { return (window.PV_I18N && window.PV_I18N.pick) ? window.PV_I18N.pick(lg || 'en', m) : m.en; };

  // Separate 24pay 111001 Pay-In bank codes (8 MY banks; MBB/PBB/AMBG/ABMB differ from Payout 211001 codes!)
  const MY_PAYIN_BANKS=[];
  const MY_BANKS=['A','B'].map(letter=>({code:'TH-DEMO-'+letter,short:'TH Demo '+letter,label:'TH Demo '+letter,kind:'bank'}));
  let BANK_CARDS=MY_BANKS.map(({code,short},i)=>({id:'bk-'+(i+1),bankCode:code,kind:'bank',bank:short,shortBank:short,holder:'DEMO TH',acctNo:'000000000'+i,masked:'****000'+i,phone:'0000000000',isDefault:i===0}));
  let USDT_WALLETS = [
    { id: 'usdt-1', chain: 'TRC20', label: 'Tron Main Wallet', holder: 'ARIF RAHMAN', address: 'TQx8n4L9vKp7R2mW6dY3cF5hJ8bN1x4m2K', masked: 'TQx8...4m2K', isDefault: true },
    { id: 'usdt-2', chain: 'BEP20', label: 'BNB Vault Wallet', holder: 'ARIF RAHMAN', address: '0x7a4C91fE2b68D4e09A12c53B8d047f3E12849e2F', masked: '0x7a4C...9e2F', isDefault: false }
  ];

  let activeUid=D.USER_WATERMARK.uid, seq=0;
  const accounts=new Map([[activeUid,{banks:BANK_CARDS,wallets:USDT_WALLETS}]]);
  function switchOwner(uid,state) {
    if(!uid || uid===activeUid)return;
    activeUid=uid;
    if(!accounts.has(uid))accounts.set(uid,{banks:[],wallets:[]});
    const acct=accounts.get(uid);
    BANK_CARDS=acct.banks;
    USDT_WALLETS=acct.wallets;
    D.SITES.th.banks=BANK_CARDS.map(formatBankLabel);
    if(state)Object.assign(state,{bankFormOpen:false,usdtFormOpen:false,bankDraft:null,
      bankFormErr:'',usdtFormErr:'',bankFormField:'',userPhone:''});
  }
  function inUse(rail,target) {
    const openRow = r => r.uid===activeUid && !r._settled &&
      !['COMPLETED','REJECTED','CANCELLED_UNEXECUTED','CANCELLED'].includes(r.status);
    const linked = leg => leg.rail===rail && leg.status!=='CANCELLED' &&
      (leg.destId ? leg.destId===target.id : (leg.destMasked||'').includes(target.masked));
    if(D.SELLBACK_ROWS.some(r=>openRow(r) && (r.payoutLegs?.some(linked) ||
       (['waiting','accepted'].includes(r.rerouteReview?.status) && linked(r.rerouteReview.target)))))return true;
    if(rail==='FIAT' && D.ORDERS.some(o=>o.kind==='shipment' && o.uid===activeUid &&
       [o.accountReview,...(o.priorChoices||[]).map(c=>c.account)].some(a=>a?.status==='pending' && a.bankId===target.id)))return true;
    return D.ORDERS.some(o=>o.kind==='payout' && (o.uid||'USR-7F3A91')===activeUid && !o.cancelled && o.cancelable &&
      (o.payoutLegs?.length ? o.payoutLegs.some(linked) : (o.detail||'').includes(target.masked)));
  }
  function findBankExact(q) {
    const s = String(q || '').trim(), up = s.toUpperCase();
    return MY_BANKS.find(function (b) { return b.code === up || b.label === s || b.short === s; }) || null;
  }
  function findBank(q) { return findBankExact(q) || MY_BANKS[0]; }
  function normalizeMyPhone(raw) {
    let d = String(raw == null ? '' : raw).replace(/\D/g, '');
    if (!d) return '';
    if (d.indexOf('66') === 0 && d.length >= 11) d = d.slice(2);
    if (d.indexOf('0') !== 0 && d.length >= 9 && d.length <= 10) d = '0' + d;
    return d;
  }
  function isValidMyPhone(raw) { return /^0\d{8,11}$/.test(normalizeMyPhone(raw)); }
  function maskPhone(raw) { const d = normalizeMyPhone(raw); return d.length >= 8 ? d.slice(0, 3) + '***' + d.slice(-4) : d; }
  function isValidEmail(raw) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw || '').trim()); }
  function getPayerPhone(state) {
    const p1 = state && state.userPhone ? normalizeMyPhone(state.userPhone) : '';
    if (isValidMyPhone(p1)) return p1;
    const db = getDefaultBank(), p2 = db && db.phone ? normalizeMyPhone(db.phone) : '';
    return isValidMyPhone(p2) ? p2 : '';
  }
  function uiText(state, messages) {
    return pick((state && state.lang) || window.PV_STATE_LANG || 'en', messages);
  }
  function bankKindText(state, kind) {
    return uiText(state, kind === 'ewallet'
      ? { en: 'eWallet', ms: 'e-Dompet', 'zh-Hans': '电子钱包', 'zh-Hant': '電子錢包' }
      : { en: 'Bank', ms: 'Bank', 'zh-Hans': '银行', 'zh-Hant': '銀行' });
  }
  function defaultText(state) { return uiText(state, { en: 'Default', ms: 'Lalai', 'zh-Hans': '默认', 'zh-Hant': '預設' }); }
  function removeText(state) { return uiText(state, { en: 'Remove', ms: 'Buang', 'zh-Hans': '删除', 'zh-Hant': '刪除' }); }
  function setDefaultText(state) { return uiText(state, { en: 'Set default', ms: 'Tetapkan sebagai lalai', 'zh-Hans': '设为默认', 'zh-Hant': '設為預設' }); }

  function getBanks() { return BANK_CARDS; }
  function getDefaultBank() { return BANK_CARDS.find(function (b) { return b.isDefault; }) || BANK_CARDS[0] || null; }
  function getUsdtList() { return USDT_WALLETS; }
  function getDefaultUsdt() { return USDT_WALLETS.find(function (u) { return u.isDefault; }) || USDT_WALLETS[0] || null; }
  function formatBankLabel(b) { return b ? `${b.shortBank || b.bank} (${b.bankCode || 'MAY'}) · ${b.masked} (${b.holder})` : 'No Bank Bound'; }
  function bankDest(b) { return b ? `${b.shortBank || b.bank} (${b.bankCode || 'MAY'}) ${b.masked}` : 'Maybank (MAY) ****4821'; }
  function usdtDest(u) { return u ? `${u.chain} · ${u.masked}` : 'TRC20 · TQx8...4m2K'; }
  if (D && D.SITES && D.SITES.th) D.SITES.th.banks = BANK_CARDS.map(formatBankLabel);

  function addBank(input, state) {
    const lg = (state && state.lang) || 'en';
    if (BANK_CARDS.length >= 5) return { ok: false, field: 'bank', msg: pick(lg, { en: 'Maximum 5 payout destinations reached. Remove one first.', ms: 'Had 5 akaun bayaran dicapai. Buang satu dahulu.', 'zh-Hans': '最多绑定 5 个泰铢收款方式，请先解绑旧账户。', 'zh-Hant': '最多綁定 5 個泰銖收款方式，請先解綁舊帳戶。' }) };
    const rawBank = input.bankCode != null && String(input.bankCode).trim() !== '' ? input.bankCode : input.bank;
    const entry = rawBank != null && String(rawBank).trim() !== '' ? findBankExact(rawBank) : MY_BANKS[0];
    if (!entry) return { ok: false, field: 'bank', msg: pick(lg, {en: 'Choose a Thai bank or eWallet from the list.', ms: 'Pilih bank atau e-dompet Thai daripada senarai.', 'zh-Hans': '请从列表中选择泰国银行或电子钱包。', 'zh-Hant': '請從清單中選擇泰国銀行或電子錢包。'}) };
    const holder = String(input.holder || '').trim().toUpperCase().replace(/\s+/g, ' ');
    const digits = String(input.acctNo || '').replace(/\D/g, ''), phone = normalizeMyPhone(input.phone);
    const email = String(input.email || (state && state.userEmail) || 'collector_kl@luckplay.my').trim();
    if (holder.length < 3) return { ok: false, field: 'holder', msg: pick(lg, { en: 'Enter full account holder name (matching IC / Passport).', ms: 'Masukkan nama penuh pemegang akaun (sepadan IC / Pasport).', 'zh-Hans': '请输入完整持卡人/钱包实名（须与证件一致）。', 'zh-Hant': '請輸入完整持卡人/錢包實名（須與證件一致）。' }) };
    const primaryHolder = BANK_CARDS[0] ? BANK_CARDS[0].holder : holder;
    if (BANK_CARDS.length > 0 && holder !== primaryHolder) return { ok: false, field: 'holder', msg: uiText(state, { en: `Account holder name must match "${primaryHolder}".`, ms: `Nama pemegang akaun mesti sepadan dengan "${primaryHolder}".`, 'zh-Hans': `实名持有人必须与“${primaryHolder}”一致。`, 'zh-Hant': `實名持有人必須與「${primaryHolder}」一致。` }) };
    if (digits.length < 8 || digits.length > 16) return { ok: false, field: 'acctNo', msg: pick(lg, { en: 'Enter 8 to 16 digits for bank account or eWallet ID.', ms: 'Masukkan 8 hingga 16 digit nombor akaun bank / e-Dompet.', 'zh-Hans': '请输入 8–16 位银行账号或电子钱包账号。', 'zh-Hant': '請輸入 8–16 位銀行帳號或電子錢包帳號。' }) };
    if (BANK_CARDS.some(function (x) { return x.acctNo === digits; })) return { ok: false, field: 'acctNo', msg: pick(lg, { en: 'This bank / eWallet account is already bound.', ms: 'Akaun bank / e-Dompet ini sudah dipautkan.', 'zh-Hans': '该收款账号已绑定。', 'zh-Hant': '此收款帳號已綁定。' }) };
    if (!isValidMyPhone(phone)) return { ok: false, field: 'phone', msg: pick(lg, { en: 'Enter local Thai mobile digits only without +66 (e.g. 0000000000).', ms: 'Masukkan digit telefon Thai tanpa +66 (cth. 0000000000).', 'zh-Hans': '请输入纯数字泰国手机号（不含 +66，如 0000000000）。', 'zh-Hant': '請輸入純數字泰国手機號（不含 +66，如 0000000000）。' }) };
    if (!isValidEmail(email)) return { ok: false, field: 'email', msg: pick(lg, { en: 'Enter a valid recipient email address.', ms: 'Masukkan alamat e-mel penerima yang sah.', 'zh-Hans': '请输入有效的收款通知邮箱。', 'zh-Hant': '請輸入有效的收款通知信箱。' }) };
    const makeDef = !!input.makeDefault || BANK_CARDS.length === 0;
    if (makeDef) BANK_CARDS.forEach(function (x) { x.isDefault = false; });
    const card = {
      id: 'bk-local-' + (++seq), bankCode: entry.code, kind: entry.kind, bank: entry.label, shortBank: entry.short,
      holder: holder, acctNo: digits, masked: '****' + digits.slice(-4), phone: phone, email: email,
      channel: '24pay · ' + entry.code, isDefault: makeDef
    };
    BANK_CARDS.unshift(card);
    if (state) state.userPhone = phone;
    D.SITES.th.banks = BANK_CARDS.map(formatBankLabel);
    return { ok: true, card: card, msg: uiText(state, { en: `Bound ${card.shortBank} (${card.bankCode} · ${card.masked}) for THB cashouts.`, ms: `${card.shortBank} (${card.bankCode} · ${card.masked}) dipautkan untuk bayaran THB.`, 'zh-Hans': `已绑定 ${card.shortBank}（${card.bankCode} · ${card.masked}），用于 THB 折现。`, 'zh-Hant': `已綁定 ${card.shortBank}（${card.bankCode} · ${card.masked}），用於 THB 折現。` }) };
  }

  function setDefaultBank(id) {
    if (!BANK_CARDS.some(function (b) { return b.id === id; })) return false;
    BANK_CARDS.forEach(function (b) { b.isDefault = (b.id === id); });
    BANK_CARDS.sort(function (a, b) { return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0); });
    D.SITES.th.banks = BANK_CARDS.map(formatBankLabel);
    return true;
  }

  function removeBank(id, state) {
    const idx = BANK_CARDS.findIndex(function (b) { return b.id === id; });
    if (idx < 0) return { ok: false, msg: uiText(state, { en: 'Payout destination not found.', ms: 'Destinasi bayaran tidak ditemui.', 'zh-Hans': '找不到该收款方式。', 'zh-Hant': '找不到該收款方式。' }) };
    const t = BANK_CARDS[idx];
    if (inUse('FIAT',t)) {
      return { ok: false, msg: uiText(state, { en: 'Cannot remove while a pending cashout order references this account.', ms: 'Tidak boleh buang semasa pesanan bayaran belum selesai menggunakan akaun ini.', 'zh-Hans': '有未完成的折现订单使用此账户，暂时不能删除。', 'zh-Hant': '有未完成的折現訂單使用此帳戶，暫時不能刪除。' }) };
    }
    BANK_CARDS.splice(idx, 1);
    if (BANK_CARDS.length > 0 && !BANK_CARDS.some(function (b) { return b.isDefault; })) BANK_CARDS[0].isDefault = true;
    D.SITES.th.banks = BANK_CARDS.map(formatBankLabel);
    return { ok: true, msg: uiText(state, { en: `Removed ${t.shortBank} (${t.bankCode} · ${t.masked}).`, ms: `${t.shortBank} (${t.bankCode} · ${t.masked}) telah dibuang.`, 'zh-Hans': `已删除 ${t.shortBank}（${t.bankCode} · ${t.masked}）。`, 'zh-Hant': `已刪除 ${t.shortBank}（${t.bankCode} · ${t.masked}）。` }) };
  }

  function addUsdt(input, state) {
    if (USDT_WALLETS.length >= 5) return { ok: false, reason:'LIMIT', msg: uiText(state, { en: 'Maximum 5 USDT payout addresses reached. Remove an old address first.', ms: 'Had 5 alamat bayaran USDT dicapai. Buang alamat lama dahulu.', 'zh-Hans': '最多绑定 5 个 USDT 收款地址，请先删除旧地址。', 'zh-Hant': '最多綁定 5 個 USDT 收款地址，請先刪除舊地址。' }) };
    const chain = String(input.chain || '').toUpperCase();
    if (!['TRC20','BEP20'].includes(chain)) return {ok:false, reason:'CHAIN', msg:uiText(state, { en: 'Choose a network.', ms: 'Pilih rangkaian.', 'zh-Hans': '请选择网络。', 'zh-Hant': '請選擇網路。' })};
    const addr = String(input.address || '').trim(), label = String(input.label || (chain + ' Wallet')).trim().slice(0, 28);
    const holder = String(input.holder || (BANK_CARDS[0] ? BANK_CARDS[0].holder : 'ARIF RAHMAN')).trim().toUpperCase().replace(/\s+/g, ' ');
    const primaryHolder = BANK_CARDS[0] ? BANK_CARDS[0].holder : (USDT_WALLETS[0] ? USDT_WALLETS[0].holder : holder);
    if (holder.length < 3 || holder !== primaryHolder) return { ok: false, reason:'HOLDER', msg: uiText(state, { en: `Wallet holder name must match "${primaryHolder}".`, ms: `Nama pemilik dompet mesti sepadan dengan "${primaryHolder}".`, 'zh-Hans': `钱包实名必须与“${primaryHolder}”一致。`, 'zh-Hant': `錢包實名必須與「${primaryHolder}」一致。` }) };
    if (chain === 'TRC20' && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr)) return { ok: false, reason:'TRC20', msg: uiText(state, { en: 'Invalid TRC20 address: must start with "T" and be 34 Base58 characters.', ms: 'Alamat TRC20 tidak sah: mesti bermula dengan "T" dan mempunyai 34 aksara Base58.', 'zh-Hans': 'TRC20 地址无效：必须以“T”开头，共 34 位 Base58 字符。', 'zh-Hant': 'TRC20 地址無效：必須以「T」開頭，共 34 位 Base58 字元。' }) };
    if (chain === 'BEP20' && !/^0x[0-9a-fA-F]{40}$/.test(addr)) return { ok: false, reason:'BEP20', msg: uiText(state, { en: 'Invalid BEP20 address: must start with "0x" followed by 40 hex characters.', ms: 'Alamat BEP20 tidak sah: mesti bermula dengan "0x" diikuti 40 aksara heks.', 'zh-Hans': 'BEP20 地址无效：必须以“0x”开头，后接 40 位十六进制字符。', 'zh-Hant': 'BEP20 地址無效：必須以「0x」開頭，後接 40 位十六進位字元。' }) };
    const key = a => chain==='BEP20' ? a.toLowerCase() : a;
    if ([...accounts.values()].some(a=>a.wallets.some(w=>w.chain===chain && key(w.address)===key(addr)))) return { ok:false, reason:'DUPLICATE', msg: uiText(state, { en: 'This USDT address is already bound to your profile.', ms: 'Alamat USDT ini sudah dipautkan ke profil anda.', 'zh-Hans': '该 USDT 地址已绑定到你的账户。', 'zh-Hant': '此 USDT 地址已綁定到你的帳戶。' }) };
    const makeDef = !!input.makeDefault || USDT_WALLETS.length === 0;
    if (makeDef) USDT_WALLETS.forEach(function (x) { x.isDefault = false; });
    const masked = (chain === 'BEP20' ? addr.slice(0, 6) : addr.slice(0, 4)) + '...' + addr.slice(-4);
    const item = { id: 'usdt-local-' + (++seq), chain: chain, label: label, holder: holder, address: addr, masked: masked, isDefault: makeDef };
    USDT_WALLETS.unshift(item);
    return { ok: true, wallet: item, msg: uiText(state, { en: `Bound ${chain} wallet (${masked}) for USDT cashouts.`, ms: `Dompet ${chain} (${masked}) dipautkan untuk bayaran USDT.`, 'zh-Hans': `已绑定 ${chain} 钱包（${masked}），用于 USDT 折现。`, 'zh-Hant': `已綁定 ${chain} 錢包（${masked}），用於 USDT 折現。` }) };
  }

  function setDefaultUsdt(id) {
    if (!USDT_WALLETS.some(function (u) { return u.id === id; })) return false;
    USDT_WALLETS.forEach(function (u) { u.isDefault = (u.id === id); });
    USDT_WALLETS.sort(function (a, b) { return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0); });
    return true;
  }

  function removeUsdt(id, state) {
    const idx = USDT_WALLETS.findIndex(function (u) { return u.id === id; });
    if (idx < 0) return { ok: false, msg: uiText(state, { en: 'USDT address not found.', ms: 'Alamat USDT tidak ditemui.', 'zh-Hans': '找不到该 USDT 地址。', 'zh-Hant': '找不到該 USDT 地址。' }) };
    const t = USDT_WALLETS[idx];
    if (inUse('USDT',t)) {
      return { ok: false, reason:'IN_USE', msg: uiText(state, { en: 'Cannot remove while a pending payout leg references this wallet.', ms: 'Tidak boleh buang semasa bayaran belum selesai menggunakan dompet ini.', 'zh-Hans': '有未完成的折现使用此钱包，暂时不能删除。', 'zh-Hant': '有未完成的折現使用此錢包，暫時不能刪除。' }) };
    }
    USDT_WALLETS.splice(idx, 1);
    if (USDT_WALLETS.length > 0 && !USDT_WALLETS.some(function (u) { return u.isDefault; })) USDT_WALLETS[0].isDefault = true;
    return { ok: true, msg: uiText(state, { en: `Removed ${t.chain} wallet (${t.masked}).`, ms: `Dompet ${t.chain} (${t.masked}) telah dibuang.`, 'zh-Hans': `已删除 ${t.chain} 钱包（${t.masked}）。`, 'zh-Hant': `已刪除 ${t.chain} 錢包（${t.masked}）。` }) };
  }

  function renderBankFormFields(prefix, draft, state, errMsg, errField) {
    const BI = window.PV_BRAND_ICONS, lg = (state && state.lang) || 'en', cur = findBank(draft.bankCode || 'MAY');
    const kindLbl = function (k) { return bankKindText(state, k); };
    const lblBank = pick(lg, { th:'ธนาคารไทย / กระเป๋าเงินอิเล็กทรอนิกส์',en: 'Thai Bank / eWallet', ms: 'Bank / e-Dompet Thai', 'zh-Hans': '泰国银行 / 电子钱包', 'zh-Hant': '泰国銀行 / 電子錢包' });
    const lblHolder = pick(lg, { en: 'Account Holder Name', ms: 'Nama Pemegang Akaun', 'zh-Hans': '实名持有人', 'zh-Hant': '實名持有人' });
    const lblNum = cur.kind === 'ewallet'
      ? pick(lg, { en: 'eWallet Account / Phone ID (8–16 digits)', ms: 'No. Akaun e-Dompet (8–16 digit)', 'zh-Hans': '电子钱包账号 / 绑定手机号（8–16 位）', 'zh-Hant': '電子錢包帳號 / 綁定手機號（8–16 位）' })
      : pick(lg, { en: 'Bank Account Number (8–16 digits)', ms: 'No. Akaun Bank (8–16 digit)', 'zh-Hans': '银行账号（8–16 位数字）', 'zh-Hant': '銀行帳號（8–16 位數字）' });
    const lblPhone = pick(lg, { th:'เบอร์มือถือภายในประเทศ ไม่ต้องใส่ +66',en: 'Mobile Phone (digits only, no +66)', ms: 'Telefon Bimbit (digit sahaja, tanpa +66)', 'zh-Hans': '联系手机号（纯数字，不含 +66）', 'zh-Hant': '聯繫手機號（純數字，不含 +66）' });
    const lblEmail = pick(lg, { en: 'Payout Notification Email', ms: 'E-mel Notifikasi Bayaran', 'zh-Hans': '收款通知邮箱', 'zh-Hant': '收款通知信箱' });
    const lblDef = pick(lg, { en: 'Set as default payout method', ms: 'Tetapkan kaedah bayaran lalai', 'zh-Hans': '设为默认收款方式', 'zh-Hant': '設為預設收款方式' });
    const isErr = function (f) { return !!(errMsg && errField === f); }, errId = prefix + '-err';
    const fldErr = function (f) { return isErr(f) ? ` is-err" aria-invalid="true" aria-describedby="${errId}"` : '" aria-invalid="false"'; };
    return `<div data-no-i18n="1">
      <div class="form-grid-2" style="margin-bottom:8px">
        <label class="acct-field-lbl" for="${prefix}-bank" style="font-size:0.78rem">${D.esc(lblBank)}<div style="display:flex;align-items:center;gap:8px;margin-top:4px"><span style="width:28px;height:28px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center">${BI ? BI.renderBankLogo(cur.code, 28) : ''}</span><select class="field-select" id="${prefix}-bank" aria-label="${D.esc(lblBank)}" style="width:100%;height:44px;flex:1">${MY_BANKS.map(function (b) { return `<option value="${D.esc(b.code)}" ${b.code === cur.code ? 'selected' : ''}>${D.esc(b.short + ' · ' + kindLbl(b.kind) + ' (' + b.code + ')')}</option>`; }).join('')}</select></div></label>
        <label class="acct-field-lbl" for="${prefix}-holder" style="font-size:0.78rem">${D.esc(lblHolder)}<input class="field-input${fldErr('holder')} id="${prefix}-holder" style="margin-top:4px;height:44px" value="${D.esc(draft.holder || '')}" ${BANK_CARDS.length > 0 ? 'readonly' : ''}></label>
      </div>
      <div class="form-grid-2" style="margin-bottom:8px">
        <label class="acct-field-lbl" for="${prefix}-num" style="font-size:0.78rem">${D.esc(lblNum)}<input class="field-input mono${fldErr('acctNo')} id="${prefix}-num" inputmode="numeric" style="margin-top:4px;height:44px" placeholder="${cur.kind === 'ewallet' ? 'e.g. 0000000000' : 'e.g. 114288903312'}" value="${D.esc(draft.acctNo || '')}"></label>
        <label class="acct-field-lbl" for="${prefix}-phone" style="font-size:0.78rem">${D.esc(lblPhone)}<input class="field-input mono${fldErr('phone')} id="${prefix}-phone" inputmode="numeric" style="margin-top:4px;height:44px" placeholder="0000000000" value="${D.esc(draft.phone || '')}"></label>
      </div>
      <div class="form-grid-bank-num" style="margin-bottom:6px">
        <label class="acct-field-lbl" for="${prefix}-email" style="font-size:0.78rem">${D.esc(lblEmail)}<input type="email" class="field-input${fldErr('email')} id="${prefix}-email" style="margin-top:4px;height:44px" value="${D.esc(draft.email || '')}"></label>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.82rem;cursor:pointer;white-space:nowrap;padding-top:20px;min-height:44px"><input type="checkbox" id="${prefix}-def" ${draft.makeDefault ? 'checked' : ''}><span>${D.esc(lblDef)}</span></label>
      </div>
      ${errMsg ? `<div class="dep-field-err" id="${errId}" role="alert" style="font-size:0.78rem;margin:0 0 8px">${D.esc(errMsg)}</div>` : ''}
    </div>`;
  }

  function readBankDraft(prefix, fallbackHolder, fallbackEmail) {
    const g = function (s) { const el = document.getElementById(prefix + '-' + s); return el ? el.value : ''; }, d = document.getElementById(prefix + '-def');
    return { bankCode: g('bank') || 'MAY', holder: g('holder') || fallbackHolder, acctNo: g('num'), phone: g('phone'), email: g('email') || fallbackEmail, makeDefault: d ? !!d.checked : false };
  }
  function focusInvalidField(prefix, field) {
    const m = { bank: 'bank', holder: 'holder', acctNo: 'num', phone: 'phone', email: 'email' }, el = document.getElementById(prefix + '-' + (m[field] || 'num'));
    if (el) try { el.focus(); } catch (_) {}
  }

  function renderBanksTab(state) {
    const BI = window.PV_BRAND_ICONS, lg = state.lang || 'en';
    const banks = BANK_CARDS, usdts = USDT_WALLETS, showBankForm = !!state.bankFormOpen, showUsdtForm = !!state.usdtFormOpen;
    const lockedHolder = banks[0] ? banks[0].holder : 'ARIF RAHMAN', defEmail = state.userEmail || 'collector_kl@luckplay.my';
    const bDraft = state.bankDraft || { bankCode: 'MAY', holder: lockedHolder, acctNo: '', phone: getPayerPhone(state), email: defEmail, makeDefault: true };
    const secTitle = pick(lg, { th:`บัญชีรับเงินสำหรับสาธิต (${banks.length}/5)`,en: `Thai Banks & eWallets (${banks.length}/5)`, ms: `Bank & e-Dompet Thai (${banks.length}/5)`, 'zh-Hans': `泰国银行与电子钱包 (${banks.length}/5)`, 'zh-Hant': `泰国銀行與電子錢包 (${banks.length}/5)` });
    const addBtnLbl = pick(lg, { th:'+ เพิ่มบัญชี',en: '+ Bind Bank / eWallet', ms: '+ Paut Bank / e-Dompet', 'zh-Hans': '+ 绑定银行 / 电子钱包', 'zh-Hant': '+ 綁定銀行 / 電子錢包' });
    const saveLbl = pick(lg, { th:'บันทึกช่องทางรับเงิน',en: 'Save Bank / eWallet', ms: 'Simpan Bank / e-Dompet', 'zh-Hans': '保存收款方式', 'zh-Hant': '儲存收款方式' });
    const cancelLbl = pick(lg, { en: 'Cancel', ms: 'Batal', 'zh-Hans': '取消', 'zh-Hant': '取消' });
    const holderHint = pick(lg, { en: `Holder name must match the verified profile (${lockedHolder}).`, ms: `Nama pemegang mesti sepadan dengan profil disahkan (${lockedHolder}).`, 'zh-Hans': `实名持有人必须与已验证资料一致（${lockedHolder}）。`, 'zh-Hant': `實名持有人必須與已驗證資料一致（${lockedHolder}）。` });
    const t=(...v)=>window.PV_VAULT_UI.pick(state,...v);
    return `<div class="vc-jumps" data-no-i18n="1">
        <button type="button" data-bank-section="local">${D.ICONS.wallet}${t('Local','Tempatan','银行与电子钱包','銀行與電子錢包')}</button>
        <button type="button" data-bank-section="usdt">${BI.renderUsdtLogo(20)} USDT</button>
      </div>
      <section class="acct-card payout-methods-card" id="vc-local" tabindex="-1">
      <div class="acct-card-head">
        <div class="acct-card-title-grp"><div class="acct-ico-badge" aria-hidden="true">${D.ICONS.wallet}</div><h1 data-no-i18n="1">${D.esc(secTitle)}</h1></div>
        ${!showBankForm && banks.length > 0 ? `<button type="button" class="btn-cobalt" id="bk-new-btn" data-no-i18n="1" style="min-height:44px" ${banks.length >= 5 ? 'disabled' : ''}>${D.esc(addBtnLbl)}</button>` : ''}
      </div>
      ${showBankForm ? `<div class="acct-form-box">
        <div style="font-weight:700;margin-bottom:10px" data-no-i18n="1">${D.esc(pick(lg, { en: 'Add Thai Bank / eWallet', ms: 'Tambah Bank / e-Dompet Thai', 'zh-Hans': '绑定泰国银行 / 电子钱包', 'zh-Hant': '綁定泰国銀行 / 電子錢包' }))}</div>
        ${renderBankFormFields('bk-f', bDraft, state, state.bankFormErr, state.bankFormField)}
          <div class="payout-form-foot">
          <span class="payout-form-hint">${D.esc(holderHint)}</span>
          <div class="payout-form-actions"><button type="button" class="btn-ghost" id="bk-f-cancel" style="min-height:44px">${D.esc(cancelLbl)}</button><button type="button" class="btn-cobalt" id="bk-f-save" data-no-i18n="1" style="min-height:44px">${D.ICONS.lock}<span>${D.esc(saveLbl)}</span></button></div>
        </div>
      </div>` : (state.bankFormErr ? `<div class="dep-inline-err" role="alert" style="margin:0 0 12px">${D.esc(state.bankFormErr)}</div>` : '')}
      ${banks.length ? `<div class="addr-list-grid">${banks.map(function (b) {
        const code = b.bankCode || findBank(b.shortBank || b.bank).code;
        return `<article class="addr-item-box ${b.isDefault ? 'is-default' : ''}" data-bank-card="${D.esc(b.id)}">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
              <div class="bank-brand-head" data-no-i18n="1"><span class="bank-brand-mark">${BI ? BI.renderBankLogo(code, 28) : ''}</span><span class="bank-brand-name">${D.esc(b.shortBank)}</span><span class="bank-brand-meta mono" style="font-size:0.76rem">${D.esc(code)}</span></div>
              ${b.isDefault ? `<span class="pill ok payout-default-pill" style="font-size:0.76rem">${D.esc(defaultText(state))}</span>` : ''}
            </div>
            <div class="mono" style="font-size:1.02rem;font-weight:700;margin-bottom:3px" data-no-i18n="1">${D.esc(b.masked)}</div>
            <div style="font-size:0.8rem;color:var(--ink-secondary)" data-no-i18n="1">${D.esc(b.holder)} · ${D.esc(bankKindText(state, b.kind))}</div>
            ${b.phone ? `<div style="font-size:0.76rem;color:var(--ink-muted);margin-top:2px" data-no-i18n="1">${D.esc(maskPhone(b.phone))}${b.email ? ' · ' + D.esc(b.email) : ''}</div>` : ''}
          </div>
          <div class="payout-card-actions">${!b.isDefault ? `<button type="button" class="btn-ghost" data-bk-def="${D.esc(b.id)}">${D.esc(setDefaultText(state))}</button>` : ''}<button type="button" class="btn-ghost" data-bk-del="${D.esc(b.id)}">${D.esc(removeText(state))}</button></div>
        </article>`;
      }).join('')}</div>` : (!showBankForm ? window.PV_UI_UX.renderEmpty('bank', state.lang) : '')}
    </section>

    <section class="acct-card payout-methods-card" id="vc-usdt" tabindex="-1">
      <div class="acct-card-head">
        <div class="acct-card-title-grp"><div class="acct-ico-badge" aria-hidden="true">${BI.renderUsdtLogo(24)}</div><div><h2>${D.esc(pick(lg, { en: `USDT Payout Addresses (${usdts.length}/5)`, ms: `Alamat Bayaran USDT (${usdts.length}/5)`, 'zh-Hans': `USDT 收款地址（${usdts.length}/5）`, 'zh-Hant': `USDT 收款地址（${usdts.length}/5）` }))}</h2>${window.LP_TH_PAY?.payout.enabled ? `<p class="acct-card-sub"><span>${D.esc(pick(lg, { th:'ค่าธรรมเนียมถอนเงิน ', en: 'Cashout fee: ', ms: 'Caj bayaran: ', 'zh-Hans': '折现网络费：', 'zh-Hant': '折現網路費：' }))}</span><span style="white-space:nowrap">TRC20 ${D.FX_CONFIG.trc20FeeUsdt.toFixed(2)} USDT</span> · <span style="white-space:nowrap">BEP20 ${D.FX_CONFIG.bep20FeeUsdt.toFixed(2)} USDT</span></p>` : `<p class="acct-card-sub">${D.esc(pick(lg,{th:'รอยืนยันค่าธรรมเนียมเครือข่าย ยังถอนไม่ได้',en:'Network fees pending. Cashout is not available.','zh-Hans':'网络费待确认，暂未开放折现。','zh-Hant':'網路費待確認，暫未開放折現。'}))}</p>`}</div></div>
        ${!showUsdtForm && usdts.length > 0 ? `<button type="button" class="btn-cobalt" id="usdt-new-btn" data-no-i18n="1" style="min-height:44px" ${usdts.length >= 5 ? 'disabled' : ''}>${D.esc(pick(lg, { en: '+ Bind USDT Address', ms: '+ Paut Alamat USDT', 'zh-Hans': '+ 绑定 USDT 地址', 'zh-Hant': '+ 綁定 USDT 地址' }))}</button>` : ''}
      </div>
      ${showUsdtForm ? `<div class="acct-form-box">${window.PV_WALLET_FORM.fields(state,false)}</div>` :
        (state.usdtFormErr ? `<p role="alert" class="dep-inline-err">${D.esc(state.usdtFormErr)}</p>` : '')}
      ${usdts.length ? `<div class="addr-list-grid">${usdts.map(function (u) {
        return `<article class="addr-item-box ${u.isDefault ? 'is-default' : ''}" data-usdt-card="${D.esc(u.id)}">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
              <div class="bank-brand-head" data-no-i18n="1"><span class="bank-brand-mark">${BI ? BI.renderUsdtLogo(28) : ''}</span><span class="bank-brand-name">USDT · ${D.esc(u.chain)}</span><span class="bank-brand-meta">· ${D.esc(u.label)}</span></div>
              ${u.isDefault ? `<span class="pill ok payout-default-pill" style="font-size:0.76rem">${D.esc(defaultText(state))}</span>` : ''}
            </div>
            <div class="mono" style="font-size:0.98rem;font-weight:700;margin-bottom:3px" data-no-i18n="1">${D.esc(u.masked)}</div>
            <div style="font-size:0.8rem;color:var(--ink-secondary)">${D.esc(u.holder)}</div>
          </div>
          <div class="payout-card-actions">${!u.isDefault ? `<button type="button" class="btn-ghost" data-usdt-def="${D.esc(u.id)}">${D.esc(setDefaultText(state))}</button>` : ''}<button type="button" class="btn-ghost" data-usdt-del="${D.esc(u.id)}">${D.esc(removeText(state))}</button></div>
        </article>`;
      }).join('')}</div>` : (!showUsdtForm ? window.PV_UI_UX.renderEmpty('usdt', state.lang) : '')}
    </section>`;
  }
  function openRemoveConfirm(kind, id, state, rerender, refresh) {
    const M = window.PV_MODALS, isBank = kind === 'bank', list = isBank ? BANK_CARDS : USDT_WALLETS;
    const target = list.find(function (item) { return item.id === id; });
    if (!M || !target) { state.toast = uiText(state, { en: 'This payout method is no longer available.', ms: 'Kaedah bayaran ini tidak lagi tersedia.', 'zh-Hans': '该收款方式已不存在。', 'zh-Hant': '該收款方式已不存在。' }); refresh(); return; }
    const title = uiText(state, isBank
      ? { en: 'Remove bank account?', ms: 'Buang akaun bank?', 'zh-Hans': '删除银行账户？', 'zh-Hant': '刪除銀行帳戶？' }
      : { en: 'Remove USDT address?', ms: 'Buang alamat USDT?', 'zh-Hans': '删除 USDT 地址？', 'zh-Hant': '刪除 USDT 地址？' });
    const tail = String(target.masked || '').slice(-4);
    const destination = isBank
      ? `${target.shortBank || target.bank} · ${target.bankCode || 'MAY'} · ${uiText(state, { en: 'ending', ms: 'akhiran', 'zh-Hans': '尾号', 'zh-Hant': '尾號' })} ${tail}`
      : `${target.chain} · ${uiText(state, { en: 'ending', ms: 'akhiran', 'zh-Hans': '尾号', 'zh-Hant': '尾號' })} ${tail}`;
    const copy = uiText(state, isBank
      ? { en: 'Remove this bank account from your payout methods?', ms: 'Buang akaun bank ini daripada kaedah bayaran anda?', 'zh-Hans': '要从收款方式中删除这个银行账户吗？', 'zh-Hant': '要從收款方式中刪除這個銀行帳戶嗎？' }
      : { en: 'Remove this USDT address from your payout methods?', ms: 'Buang alamat USDT ini daripada kaedah bayaran anda?', 'zh-Hans': '要从收款方式中删除这个 USDT 地址吗？', 'zh-Hant': '要從收款方式中刪除這個 USDT 地址嗎？' });
    const note = uiText(state, { en: 'We will check your sign-in and pending cashouts again before removing it.', ms: 'Kami akan semak log masuk dan bayaran belum selesai sekali lagi sebelum membuangnya.', 'zh-Hans': '删除前会重新检查登录状态和在途折现。', 'zh-Hant': '刪除前會重新檢查登入狀態和在途折現。' });
    const cancel = uiText(state, { en: 'Cancel', ms: 'Batal', 'zh-Hans': '取消', 'zh-Hant': '取消' });
    const confirm = uiText(state, { en: 'Remove', ms: 'Buang', 'zh-Hans': '确认删除', 'zh-Hant': '確認刪除' });
    const requestUid = D.USER_WATERMARK.uid, sectionId = isBank ? 'vc-local' : 'vc-usdt';
    const closeAndRefresh = function () { M.close(); refresh(); const section = document.getElementById(sectionId); if (section) section.focus({ preventScroll: true }); };
    M.open(title, `<section class="payout-remove-confirm" data-no-i18n="1" aria-describedby="payout-remove-copy payout-remove-note">
      <p id="payout-remove-copy" class="payout-remove-copy">${D.esc(copy)}</p>
      <div class="payout-remove-target"><strong>${D.esc(destination)}</strong><span>${D.esc(isBank ? target.holder : target.label || 'USDT')}</span></div>
      <p id="payout-remove-note" class="payout-remove-note">${D.esc(note)}</p>
      <div class="payout-remove-actions"><button type="button" class="btn-ghost" id="payout-remove-cancel">${D.esc(cancel)}</button><button type="button" class="btn-cobalt" id="payout-remove-confirm">${D.esc(confirm)}</button></div>
    </section>`, false, function () {});
    const cancelBtn = document.getElementById('payout-remove-cancel'), confirmBtn = document.getElementById('payout-remove-confirm');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { M.close(); });
    if (confirmBtn) confirmBtn.addEventListener('click', function () {
      const identityOk = !!state.isAuthenticated && D.USER_WATERMARK.uid === requestUid && activeUid === requestUid;
      const current = (isBank ? BANK_CARDS : USDT_WALLETS).find(function (item) { return item.id === id; });
      if (!identityOk) {
        state.toast = uiText(state, { en: 'Your session changed. Sign in again before removing this payout method.', ms: 'Sesi anda berubah. Log masuk semula sebelum membuang kaedah bayaran ini.', 'zh-Hans': '登录状态已变化，请重新登录后再删除此收款方式。', 'zh-Hant': '登入狀態已變化，請重新登入後再刪除此收款方式。' }); closeAndRefresh(); return;
      }
      if (!current) { state.toast = uiText(state, { en: 'This payout method is no longer available.', ms: 'Kaedah bayaran ini tidak lagi tersedia.', 'zh-Hans': '该收款方式已不存在。', 'zh-Hant': '該收款方式已不存在。' }); closeAndRefresh(); return; }
      const result = isBank ? removeBank(id, state) : removeUsdt(id, state);
      if(result.ok)window.PV_FEEDBACK.flash(state,result.msg); else state.toast=result.msg;
      closeAndRefresh();
    });
  }

  function bindBanksEvents(mount, state, rerender, refresh) {
    const lockedHolder = BANK_CARDS[0] ? BANK_CARDS[0].holder : 'ARIF RAHMAN', defEmail = state.userEmail || 'collector_kl@luckplay.my';
    const nb = document.getElementById('bk-new-btn'), cb = document.getElementById('bk-f-cancel'), sb = document.getElementById('bk-f-save'), bSel = document.getElementById('bk-f-bank');
    if (nb) nb.addEventListener('click', function () { state.bankFormOpen = true; state.bankFormErr = ''; state.bankFormField = ''; state.bankDraft = { bankCode: 'MAY', holder: lockedHolder, acctNo: '', phone: getPayerPhone(state), email: defEmail, makeDefault: BANK_CARDS.length === 0 }; rerender(); });
    if (cb) cb.addEventListener('click', function () { state.bankFormOpen = false; state.bankFormErr = ''; state.bankFormField = ''; state.bankDraft = null; rerender(); });
    if (bSel) bSel.addEventListener('change', function () { state.bankDraft = readBankDraft('bk-f', lockedHolder, defEmail); rerender(); });
    if (sb) window.PV_UI_UX.onClick(sb, function () {
      const draft = readBankDraft('bk-f', lockedHolder, defEmail); state.bankDraft = draft;
      const res = addBank(draft, state);
      if (!res.ok) { state.bankFormErr = res.msg; state.bankFormField = res.field || 'acctNo'; rerender(); focusInvalidField('bk-f', state.bankFormField); return; }
      state.bankFormOpen = false; state.bankFormErr = ''; state.bankFormField = ''; state.bankDraft = null; window.PV_FEEDBACK.flash(state,res.msg); refresh();
    });
    mount.querySelectorAll('[data-bk-def]').forEach(function (b) { b.addEventListener('click', function () { if (setDefaultBank(b.getAttribute('data-bk-def'))) { window.PV_FEEDBACK.flash(state,uiText(state, { en: 'Default payout destination updated.', ms: 'Destinasi bayaran lalai dikemas kini.', 'zh-Hans': '默认收款方式已更新。', 'zh-Hant': '預設收款方式已更新。' })); refresh(); } }); });
    mount.querySelectorAll('[data-bk-del]').forEach(function (b) { b.addEventListener('click', function () { openRemoveConfirm('bank', b.getAttribute('data-bk-del'), state, rerender, refresh); }); });

    mount.querySelectorAll('[data-bank-section]').forEach(btn=>btn.onclick=()=>{
      const pane=document.getElementById('vc-'+btn.dataset.bankSection);
      pane.focus({preventScroll:true});pane.scrollIntoView({block:'start'});
    });
    const un=document.getElementById('usdt-new-btn');
    if (un) un.onclick=()=>{ state.usdtFormOpen=true;state.usdtFormErr='';rerender(); };
    if (state.usdtFormOpen) {
      const walletForm=window.PV_WALLET_FORM;
      walletForm.bind(state,false,w=>{
        state.usdtFormOpen=false;state.usdtFormErr='';
        window.PV_FEEDBACK.flash(state,window.PV_VAULT_UI.pick(state,'Wallet linked','Dompet dipautkan','钱包已绑定','錢包已綁定')+' · '+w.masked);
        refresh();
      },()=>{state.usdtFormOpen=false;state.usdtFormErr='';rerender();});
      document.getElementById('usdt-f-form')?.scrollIntoView({block:'nearest'});
    }
    mount.querySelectorAll('[data-usdt-def]').forEach(function (b) { b.addEventListener('click', function () { if (setDefaultUsdt(b.getAttribute('data-usdt-def'))) { window.PV_FEEDBACK.flash(state,uiText(state, { en: 'Default USDT wallet updated.', ms: 'Dompet USDT lalai dikemas kini.', 'zh-Hans': '默认 USDT 钱包已更新。', 'zh-Hant': '預設 USDT 錢包已更新。' })); refresh(); } }); });
    mount.querySelectorAll('[data-usdt-del]').forEach(function (b) { b.addEventListener('click', function () { openRemoveConfirm('usdt', b.getAttribute('data-usdt-del'), state, rerender, refresh); }); });
  }

  function openQuickBindBankModal(state, onBound, onBack, bindOnly=false) {
    const M = window.PV_MODALS, lg = (state && state.lang) || 'en';
    const lockedHolder = BANK_CARDS[0] ? BANK_CARDS[0].holder : 'ARIF RAHMAN', defEmail = (state && state.userEmail) || 'collector_kl@luckplay.my';
    let draft = { bankCode: 'MAY', holder: lockedHolder, acctNo: '', phone: getPayerPhone(state), email: defEmail, makeDefault: BANK_CARDS.length === 0 }, errMsg = '', errField = '';
    function renderModal() {
      const ttl = pick(lg, { en: 'Bind Bank / eWallet', ms: 'Paut Bank / e-Dompet', 'zh-Hans': '绑定银行 / 电子钱包', 'zh-Hant': '綁定銀行 / 電子錢包' });
      const btnSave = bindOnly ? pick(lg,{en:'Link',ms:'Paut','zh-Hans':'绑定','zh-Hant':'綁定'}) : pick(lg, { en: 'Bind & Use', ms: 'Paut & Guna', 'zh-Hans': '绑定并使用', 'zh-Hant': '綁定並使用' });
      const backLbl = pick(lg, { en: 'Back', ms: 'Kembali', 'zh-Hans': '返回', 'zh-Hant': '返回' });
      M.open(ttl, `<div class="confirm-summary">${renderBankFormFields('qbk', draft, state, errMsg, errField)}</div><div class="payout-form-actions"><button type="button" class="btn-ghost" id="qbk-cancel" style="min-height:44px">${D.esc(backLbl)}</button><button type="button" class="btn-cobalt" id="qbk-save" data-no-i18n="1" style="min-height:44px">${D.ICONS.lock}<span>${D.esc(btnSave)}</span></button></div>`, true, onBack);
      const bSel = document.getElementById('qbk-bank');
      if (bSel) bSel.addEventListener('change', function () { draft = readBankDraft('qbk', lockedHolder, defEmail); renderModal(); });
      document.getElementById('qbk-cancel').addEventListener('click', function () { if (onBack) onBack(); else M.close(); });
      window.PV_UI_UX.onClick(document.getElementById('qbk-save'), function () {
        draft = readBankDraft('qbk', lockedHolder, defEmail);
        const res = addBank(draft, state);
        if (!res.ok) { errMsg = res.msg; errField = res.field || 'acctNo'; renderModal(); focusInvalidField('qbk', errField); return; }
        if (onBound) onBound(res.card);
      });
    }
    renderModal();
  }
  function openQuickBindUsdtModal(state,onBound,onBack) {
    window.PV_WALLET_FORM.open(state,onBound,onBack);
  }
  return {
    MY_PAYIN_BANKS, MY_BANKS, get BANK_CARDS(){return BANK_CARDS;}, get USDT_WALLETS(){return USDT_WALLETS;}, switchOwner, findBank, normalizeMyPhone, isValidMyPhone, maskPhone, getPayerPhone,
    banksForOwner:uid=>accounts.get(uid)?.banks, walletsForOwner:uid=>accounts.get(uid)?.wallets, getBanks, getDefaultBank, getUsdtList, getDefaultUsdt, formatBankLabel, bankDest, usdtDest,
    addBank, setDefaultBank, removeBank, addUsdt, setDefaultUsdt, removeUsdt,
    renderBanksTab, bindBanksEvents, openQuickBindBankModal, openQuickBindUsdtModal
  };
})();

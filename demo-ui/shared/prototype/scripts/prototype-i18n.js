// Display order is independent from URL, saved preference, browser and fallback.
window.PV_I18N = (function () {
  const LOCALE_META = {
    en: { code: 'en', short: 'EN', label: 'EN' },
    th: { code: 'th', short: 'ไทย', label: 'ไทย' },
    'zh-Hans': { code: 'zh-Hans', short: '简中', label: '简中' },
    'zh-Hant': { code: 'zh-Hant', short: '繁中', label: '繁中' },
    id: { code: 'id', short: 'ID', label: 'ID' }
  };

  const SITE_LOCALES = {
    th: ['th', 'en', 'zh-Hans', 'zh-Hant'],
    my: ['en','ms','zh-Hans','zh-Hant'],
    id: ['en', 'id', 'zh-Hans', 'ms']
  };

  const COUNTRY_DEFAULT_LOCALE = { th: 'en', my: 'en', id: 'id' };

  const DICT = {
    th: {"home": "หน้าแรก", "deposit": "เติมเงิน", "navPacks": "ซองการ์ด", "navVault": "คลังการ์ด", "navRewards": "รางวัล", "navFair": "ตรวจสอบผลสุ่ม", "navAccount": "บัญชี", "navAdmin": "ผู้ดูแล", "hotPacks": "ซองการ์ดสะสม", "howTitle": "วิธีเปิดซอง", "faqTitle": "คำถามที่พบบ่อย", "topOpens": "การ์ดเด่นใน 24 ชม.", "liveOpens": "ผลเปิดซองสด", "openFor": "เปิดซอง", "demo": "ลองเปิดฟรี", "backPacks": "ทุกซอง", "whatsInside": "รายการรางวัล", "catAll": "ทุกซอง", "stockGuard": "กำลังเติมสต็อก", "resumeUnrevealed": "เปิดดูการ์ดต่อ", "guestLogin": "เข้าสู่ระบบ", "guestSignup": "สมัคร", "guestSignIn": "เข้าสู่ระบบ", "drawerAccount": "บัญชี", "rewTitle": "รางวัล", "liveEventTag": "โบนัสเติมเงิน", "claimPerks": "ดูรางวัล", "depositPerkTip": "เติมครั้งแรก · ฟรีค่าจัดส่งพื้นฐาน", "firstPerk": "สิทธิ์เติมครั้งแรก", "firstPerkCompact": "สิทธิพิเศษ", "emptyOffers": "หมวดนี้ยังไม่มีโปรโมชัน", "periodUseSpent": "คุณใช้สิทธิ์รับโบนัสรอบนี้แล้ว", "periodBudgetSpent": "โบนัสรอบนี้หมดแล้ว", "claimDayPrize": "รับรางวัล {day} {prize}", "zoneAll": "ที่ร่วมได้ทั้งหมด", "zoneLimited": "จำกัดเวลา", "zoneDaily": "เช็กอินและภารกิจ", "zoneStarter": "สิทธิพิเศษ", "vipRebateLabel": "อัตราเงินคืนปัจจุบันของคุณ", "claimableLabel": "พร้อมรับ", "allClaimed": "รับแล้ว ✓", "limitedHead": "โบนัสกิจกรรม TCG แบบจำกัดเวลา", "dailyHead": "เช็กอินรายวันและภารกิจนักสะสม"},
    en: {
      home: 'Home', deposit: 'Deposit', navPacks: 'Packs',
      navVault: 'Vault', navRewards: 'Rewards', navFair: 'Fairness', navAccount: 'Account', navAdmin: 'Admin',
      hotPacks: 'Collector Packs', howTitle: 'How It Works', faqTitle: 'Collector FAQ',
      topOpens: 'Top Hits (24h)', liveOpens: 'Live Pulls',
      openFor: 'Open', demo: 'Free Demo', backPacks: 'All Packs', whatsInside: 'Prize Pool',
      catAll: 'All Packs', stockGuard: 'Restocking', resumeUnrevealed: 'Resume Unrevealed',
      liveEventTag: 'TOP-UP BOOST', liveEventText: 'Limited-Time Top-Up Bonus: +5% on RM 50+ deposits (1 use/user)',
      claimPerks: 'View Rewards', depositPerkTip: 'First deposit · base shipping covered',
      firstPerk: 'First Perk', firstPerkCompact: 'Perk',
      guestLogin: 'Log In', guestSignup: 'Sign Up', guestSignIn: 'Sign In',
      drawerAccount: 'Account',
      rewTitle: 'Rewards',
      emptyOffers: 'No active offers in this category.',
      periodUseSpent: 'Your bonus for this period has been used.',
      periodBudgetSpent: 'This period’s bonus budget has been used.',
      claimDayPrize: 'Claim {day} {prize}',
      zoneAll: 'All Active', zoneLimited: 'Limited Drops', zoneDaily: 'Daily & Bounties', zoneStarter: 'Perks',
      vipRebateLabel: 'YOUR LIVE REBATE RATE', claimableLabel: 'READY TO CLAIM', allClaimed: 'Claimed ✓',
      limitedHead: 'Limited-Time TCG Event Boosts', dailyHead: 'Daily Check-In & Collector Bounties', starterHead: 'Starter +5% Bundle & C2C Invite Friends'
    },
    ms: {
      home: 'Utama', deposit: 'Deposit', navPacks: 'Pek',
      navVault: 'Koleksi', navRewards: 'Ganjaran', navFair: 'Bukti Adil', navAccount: 'Akaun', navAdmin: 'Admin',
      hotPacks: 'Pek Koleksi', howTitle: 'Cara Ia Berfungsi', faqTitle: 'Soalan Lazim (FAQ)',
      topOpens: 'Tarikan Utama (24j)', liveOpens: 'Tarikan Semasa',
      openFor: 'Buka', demo: 'Cuba Percuma', backPacks: 'Semua Pek', whatsInside: 'Senarai Hadiah',
      catAll: 'Semua Pek', stockGuard: 'Stok sedang diisi', resumeUnrevealed: 'Sambung Dedah',
      liveEventTag: 'BONUS DEPOSIT', liveEventText: 'Masa Terhad: Bonus Deposit Global +5% (RM 50+ · 1x/pengguna)',
      claimPerks: 'Lihat Ganjaran', depositPerkTip: 'Deposit pertama · pos asas percuma',
      firstPerk: 'Bonus Awal', firstPerkCompact: 'Hadiah',
      guestLogin: 'Log Masuk', guestSignup: 'Daftar', guestSignIn: 'Log Masuk',
      drawerAccount: 'Akaun',
      rewTitle: 'Ganjaran',
      emptyOffers: 'Tiada tawaran aktif dalam kategori ini.',
      periodUseSpent: 'Anda sudah menggunakan bonus untuk tempoh ini.',
      periodBudgetSpent: 'Peruntukan bonus untuk tempoh ini telah habis.',
      claimDayPrize: 'Tebus ganjaran {day}: {prize}',
      zoneAll: 'Semua Aktif', zoneLimited: 'Acara TCG', zoneDaily: 'Harian & Misi', zoneStarter: 'Manfaat',
      vipRebateLabel: 'KADAR REBAT SEMASA', claimableLabel: 'SEDIA DITEBUS', allClaimed: 'Sudah Ditebus ✓',
      limitedHead: 'Acara Khas TCG Masa Terhad', dailyHead: 'Log Masuk 7 Hari & Misi Harian', starterHead: 'Pakej +5% & Jemput Kawan C2C'
    },
    'zh-Hans': {
      home: '首页', deposit: '充值', navPacks: '卡包',
      navVault: '藏品库', navRewards: '福利', navFair: '公平验真', navAccount: '我的', navAdmin: '管理后台',
      hotPacks: '典藏卡包', howTitle: '开包流程', faqTitle: '藏家常见问题',
      topOpens: '24 小时神卡榜', liveOpens: '实时出卡动态',
      openFor: '开启', demo: '免费试抽', backPacks: '返回典藏卡包', whatsInside: '卡池图鉴',
      catAll: '全部卡包', stockGuard: '补货中', resumeUnrevealed: '继续揭晓',
      liveEventTag: '限时加赠', liveEventText: '限时全站充值加赠 +5%（RM 50+，每人 1 次）· 周充值签到开启中',
      claimPerks: '查看活动', depositPerkTip: '首充享首箱基础运费减免',
      firstPerk: '首充有礼', firstPerkCompact: '首充',
      guestLogin: '登录', guestSignup: '注册', guestSignIn: '登录',
      drawerAccount: '个人账户',
      rewTitle: '活动福利',
      emptyOffers: '此分类暂无可参与的活动。',
      periodUseSpent: '你已用完本期加赠次数。',
      periodBudgetSpent: '本期加赠预算已用完。',
      claimDayPrize: '领取{day}奖励：{prize}',
      zoneAll: '全部活动', zoneLimited: '限时专场', zoneDaily: '签到与任务', zoneStarter: '新人邀友',
      vipRebateLabel: '当前叠加返水比例', claimableLabel: '待领取返水', allClaimed: '今日已领 ✓',
      limitedHead: '限时热推 TCG 专场活动', dailyHead: '7 日连签与每日藏家赏金', starterHead: '新人首充 +5% 与 C2C 好友邀新'
    },
    'zh-Hant': {
      home: '首頁', deposit: '儲值', navPacks: '卡包',
      navVault: '藏品庫', navRewards: '福利', navFair: '公平驗證', navAccount: '帳戶', navAdmin: '管理後台',
      hotPacks: '典藏卡包', howTitle: '開包流程', faqTitle: '藏家常見問題',
      topOpens: '24 小時神卡榜', liveOpens: '即時出卡動態',
      openFor: '開啟', demo: '免費試抽', backPacks: '返回典藏卡包', whatsInside: '卡池圖鑑',
      catAll: '全部卡包', stockGuard: '補貨中', resumeUnrevealed: '繼續揭曉',
      liveEventTag: '限時加贈', liveEventText: '限時全站儲值加贈 +5%（RM 50+，每人 1 次）· 週儲值簽到開啟中',
      claimPerks: '查看活動', depositPerkTip: '首儲享首箱基本運費減免',
      firstPerk: '首儲有禮', firstPerkCompact: '首儲',
      guestLogin: '登入', guestSignup: '註冊', guestSignIn: '登入',
      drawerAccount: '個人帳戶',
      rewTitle: '福利活動',
      emptyOffers: '此分類暫無可參加的活動。',
      periodUseSpent: '你已用完本期加贈次數。',
      periodBudgetSpent: '本期加贈預算已用完。',
      claimDayPrize: '領取{day}獎勵：{prize}',
      zoneAll: '全部活動', zoneLimited: '限時專場', zoneDaily: '簽到與任務', zoneStarter: '新人邀友',
      vipRebateLabel: '目前疊加回饋比例', claimableLabel: '可領取回饋', allClaimed: '已全數領取 ✓',
      limitedHead: '限時主打 TCG 專場活動', dailyHead: '7 日連簽與每日藏家賞金', starterHead: '新手首儲 +5% 與 C2C 好友邀新'
    },
    id: {
      home: 'Beranda', deposit: 'Isi Saldo', navPacks: 'Pack',
      navVault: 'Brankas', navRewards: 'Hadiah', navFair: 'Fairness', navAccount: 'Akun', navAdmin: 'Admin'
    }
  };

  function matchBrowserLang(raw, allowed) {
    if (!raw) return null;
    const low = String(raw).toLowerCase();
    for (let i = 0; i < allowed.length; i++) if (allowed[i].toLowerCase() === low) return allowed[i];
    if ((low.indexOf('zh-tw') === 0 || low.indexOf('zh-hk') === 0 || low.indexOf('zh-mo') === 0 || low.indexOf('zh-hant') === 0) && allowed.indexOf('zh-Hant') >= 0) return 'zh-Hant';
    if (low.indexOf('zh') === 0 && allowed.indexOf('zh-Hans') >= 0) return 'zh-Hans';
    if (low.indexOf('th') === 0 && allowed.indexOf('th') >= 0) return 'th';
    if (low.indexOf('id') === 0 && allowed.indexOf('id') >= 0) return 'id';
    if (low.indexOf('en') === 0 && allowed.indexOf('en') >= 0) return 'en';
    return null;
  }

  function resolveInitialLocale(siteKey, urlLang) {
    const allowed = SITE_LOCALES[siteKey] || SITE_LOCALES.my;
    if (urlLang && allowed.indexOf(urlLang) >= 0) return { code: urlLang, source: 'url' };
    try {
      const saved = window.localStorage.getItem('pv_manual_locale_' + siteKey);
      if (saved && allowed.indexOf(saved) >= 0) return { code: saved, source: 'manual' };
    } catch (_) {}
    const navList = (typeof navigator !== 'undefined' && navigator.languages && navigator.languages.length) ? navigator.languages : [typeof navigator !== 'undefined' ? navigator.language : 'en'];
    for (let i = 0; i < navList.length; i++) {
      const hit = matchBrowserLang(navList[i], allowed);
      if (hit) return { code: hit, source: 'browser' };
    }
    const ipDef = COUNTRY_DEFAULT_LOCALE[siteKey];
    if (ipDef && allowed.indexOf(ipDef) >= 0) return { code: ipDef, source: 'ip' };
    return { code: 'en', source: 'fallback' };
  }

  function saveManualLocale(siteKey, code) {
    try { window.localStorage.setItem('pv_manual_locale_' + siteKey, code); } catch (_) {}
  }

  function getSiteLocales(siteKey) {
    return (SITE_LOCALES[siteKey] || SITE_LOCALES.my).map(function (c) { return LOCALE_META[c]; }).filter(Boolean);
  }

  function t(lang, key, vars) {
    let str = (DICT[lang] && DICT[lang][key]) || DICT.en[key] || key;
    if (vars) Object.keys(vars).forEach(function (k) { str = str.replace('{' + k + '}', vars[k]); });
    return str;
  }

  function localizeHeaderLabels(root, lang) {
    root.querySelectorAll('.top-nav-btn > [data-i18n]').forEach(label => {
      label.dataset.navWidth = t(lang, label.dataset.i18n);
    });
  }

  const thaiLabels = {
  "Checking voucher return": "กำลังตรวจสอบการคืนคูปอง",
  "Card compensation": "เงินชดเชยสินค้า",
  "View details": "ดูรายละเอียด",
  "Choose": "เลือกวิธี",
  "Replacement": "สินค้าทดแทน",
  "Account credit": "เครดิตในบัญชี",
  "Requested": "ส่งคำขอแล้ว",
  "Action needed": "ต้องดำเนินการ",
  "Check account": "ตรวจสอบบัญชี",
  "Under review": "กำลังตรวจสอบ",
  "Pending": "รอดำเนินการ",
  "Voucher still applied": "ยังใช้ส่วนลดค่าส่งเดิม",
  "Original voucher": "คืนคูปองค่าส่งเดิม",
  "Replacement shipping voucher · Same value · 7 days": "ออกคูปองค่าส่งมูลค่าเดิม ใช้ได้ 7 วัน",
  "Parcel cancelled": "ยกเลิกพัสดุแล้ว",
  "1 card unavailable": "ขาดสินค้า 1 รายการ",
  "Original shipment": "พัสดุเดิม",
  "New voucher": "คูปองค่าส่งใหม่",
  "Voucher expired": "คูปองเดิมหมดอายุ",
  "Sealed items will still ship": "ยังจัดส่งสินค้าแบบซีล",
  "Out of stock": "สินค้าหมด",
  "Choose an option": "เลือกวิธีดำเนินการ",
  "Equivalent card": "การ์ดทดแทน",
  "Same card and grade. Ships with your order.": "การ์ดแบบและเกรดเดียวกัน จัดส่งพร้อมคำสั่งซื้อเดิม",
  " · Like Sell Back balance": " · ใช้ได้เหมือนยอดขายคืน",
  "Cash payout": "รับเงินชดเชย",
  " · Bank or eWallet": " · ธนาคารหรือกระเป๋าเงินอิเล็กทรอนิกส์",
  "Your original shipping and insurance stay the same.": "ค่าส่งและค่าประกันเท่าเดิม",
  "Replacement requested": "ขอสินค้าทดแทนแล้ว",
  "Confirm replacement": "ยืนยันการเปลี่ยนสินค้า",
  "Order updated. Review again.": "รายการเปลี่ยนแล้ว โปรดตรวจสอบอีกครั้ง",
  "Order on hold": "รายการอยู่ระหว่างการตรวจสอบ",
  "Continue": "ดำเนินการต่อ",
  "Out-of-stock compensation": "ชดเชยสินค้าหมด",
  "Luckplay covers all fees": "Luckplay รับผิดชอบค่าธรรมเนียมทั้งหมด",
  "Refund to original method": "คืนผ่านช่องทางเดิม",
  "Credit value": "มูลค่าเครดิต",
  "Original FMV": "FMV เดิม",
  "Current FMV": "FMV ปัจจุบัน",
  "We pay the higher FMV. Your deposit principal stays unchanged.": "คำนวณจาก FMV ที่สูงกว่า โดยไม่หักยอดเงินต้นที่เติม",
  "Credit requested": "ขอเครดิตแล้ว รอดำเนินการ",
  "Originally paid": "ค่าส่งและค่าประกันที่ชำระ",
  "Refund to": "ช่องทางคืนเงิน",
  "Freight refund": "คืนค่าส่ง",
  "Insurance refund": "คืนค่าประกัน",
  "Payment breakdown": "รายละเอียดชดเชยและคืนเงิน",
  "Payout account": "บัญชีรับเงิน",
  "Confirm account": "ยืนยันบัญชี",
  "Link account": "ผูกบัญชี",
  "Account on hold": "บัญชีถูกระงับชั่วคราว",
  "Spend like your Sell Back balance. This is not a deposit.": "ใช้ได้เหมือนยอดขายคืน ไม่นับเป็นยอดเติมเงิน",
  "Confirm credit": "ยืนยันรับเครดิต",
  "Order updated. We’re checking your original request.": "รายการเปลี่ยนแล้ว กำลังตรวจสอบคำขอเดิม",
  "Check the updated details.": "ตรวจสอบรายละเอียดล่าสุด",
  "Pending review": "รอตรวจสอบ",
  "Done": "เสร็จสิ้น",
  "Change payout method": "เปลี่ยนช่องทางรับเงิน",
  "Awaiting a new quote": "รอราคาใหม่",
  "Change declined": "ปฏิเสธการเปลี่ยนแล้ว",
  "Awaiting review": "รอตรวจสอบ",
  "Failed": "ไม่สำเร็จ",
  "Processing": "กำลังดำเนินการ",
  "Already paid": "จ่ายแล้ว",
  "Payout details": "รายละเอียดการจ่ายเงิน",
  "USDT transfer failed": "โอน USDT ไม่สำเร็จ",
  "Transfer failed": "โอนไม่สำเร็จ",
  "Paid to this account": "จ่ายเข้าบัญชีนี้แล้ว",
  "Previous offer": "ข้อเสนอก่อนหน้า",
  "You’ll receive": "คาดว่าจะได้รับ",
  "Your original quote stands. No extra fee.": "ใช้ราคาเดิม ไม่มีค่าธรรมเนียมเพิ่ม",
  "Your deposit must go to a USDT wallet. The failed transfer was free.": "เงินต้นต้องคืนเข้ากระเป๋า USDT ไม่คิดค่าธรรมเนียมรายการที่ล้มเหลว",
  "The original transfer failed. No fee was charged.": "รายการเดิมไม่สำเร็จ ไม่มีการคิดค่าธรรมเนียม",
  "Original fee": "ค่าธรรมเนียมเดิม",
  "Network fee": "ค่าธรรมเนียมเครือข่าย",
  "New fee": "ค่าธรรมเนียมใหม่",
  "Order equivalent": "ยอดรวมเทียบเท่า",
  "Order total": "ยอดรวม",
  "Order breakdown": "รายละเอียดรายการ",
  "Failed transfer": "รายการที่โอนไม่สำเร็จ",
  "Original fee waived": "ยกเว้นค่าธรรมเนียมเดิม",
  "Original net": "ยอดสุทธิเดิม",
  "Order before fees": "ยอดรวมก่อนหักค่าธรรมเนียม",
  "Details changed. Please wait for a new offer.": "ข้อมูลเปลี่ยนแปลง โปรดรอข้อเสนอใหม่",
  "Confirmed · Awaiting review": "ยืนยันแล้ว · รอตรวจสอบ",
  "Decline": "ปฏิเสธ",
  "Confirm change": "ยืนยันการเปลี่ยน",
  "Shipping Voucher": "คูปองค่าส่ง",
  "Image unavailable": "ไม่มีรูปภาพ",
  "Inspect in 3D": "ดูภาพสามมิติ",
  "Voucher value": "มูลค่าคูปองค่าส่ง",
  "Apply before the deadline on each card.": "ส่งคำขอก่อนหมดเวลาของการ์ดแต่ละใบ",
  "Confirm shipping": "ยืนยันการจัดส่ง",
  "Delivery address": "ที่อยู่จัดส่ง",
  "Manage": "จัดการ",
  "Home": "บ้าน",
  "Office": "ที่ทำงาน",
  "Payment method": "วิธีชำระเงิน",
  "No payment method available.": "ยังไม่มีช่องทางชำระเงินที่ใช้ได้",
  "Base shipping": "ค่าส่งพื้นฐาน",
  "Voucher discount": "ส่วนลดค่าส่ง",
  "Insurance": "ค่าประกัน",
  "Insurance · Waived": "ค่าประกัน · ยกเว้น",
  "Total due": "ยอดชำระ",
  "Available": "ใช้ได้",
  "Add a delivery address to continue.": "เพิ่มที่อยู่จัดส่งเพื่อดำเนินการต่อ",
  "This voucher is no longer available. Review the new total.": "คูปองนี้ใช้ไม่ได้แล้ว โปรดตรวจสอบยอดใหม่",
  "Your selection or quote changed. Review it before paying.": "รายการหรือราคาเปลี่ยน โปรดตรวจสอบก่อนชำระ",
  "Review total": "ตรวจสอบยอด",
  "Request by": "ขอจัดส่งภายใน",
  "Waived": "ยกเว้น",
  "Min. ": "ขั้นต่ำ ",
  "Back to shipping": "กลับไปที่การจัดส่ง",
  "Shipping quote unavailable": "ยังคำนวณค่าจัดส่งไม่ได้",
  "Shipping could not be completed. Try again.": "ยังขอจัดส่งไม่ได้ โปรดลองอีกครั้ง",
  "Shipping request submitted": "ส่งคำขอจัดส่งแล้ว",
  "Review the selected cards. Some are no longer available for shipping.": "โปรดตรวจสอบรายการที่เลือก บางรายการจัดส่งไม่ได้แล้ว",
  "All": "ทั้งหมด",
  "Top-Up": "เติมเงิน",
  "No Rewards Available": "ยังไม่มีรางวัล",
  "Check back here for new offers.": "กลับมาดูข้อเสนอใหม่ได้ที่นี่",
  "Browse Packs": "ดูซองการ์ด",
  "No Active Vouchers": "ยังไม่มีคูปองที่ใช้ได้",
  "Find shipping and top-up vouchers in Rewards.": "ดูคูปองค่าส่งและเติมเงินได้ที่หน้ารางวัล",
  "Explore Rewards": "ดูรางวัล",
  "My Account": "บัญชีของฉัน",
  "Perks & Trust": "สิทธิประโยชน์และการตรวจสอบ",
  "Received": "ได้รับแล้ว",
  "In progress": "กำลังดำเนินการ",
  "Before fees": "ยอดก่อนหักค่าธรรมเนียม",
  "Fee": "ค่าธรรมเนียม",
  "Expected net": "คาดว่าจะได้รับสุทธิ",
  "Paid": "ชำระแล้ว",
  "New email? Verification creates your account.": "หากเป็นอีเมลใหม่ ระบบจะสร้างบัญชีหลังยืนยัน",
  "Email": "อีเมล",
  "Get Email Code": "ขอรหัสทางอีเมล",
  "New here? Sign up": "ยังไม่มีบัญชีใช่ไหม สมัครเลย",
  "By continuing, you agree to Luckplay Terms & Privacy Policy": "เมื่อดำเนินการต่อ คุณยอมรับข้อกำหนดและนโยบายความเป็นส่วนตัวของ Luckplay",
  "All FAQs": "คำถามที่พบบ่อยทั้งหมด",
  "Edit Avatar": "แก้ไขรูปโปรไฟล์",
  "Change Login Email": "เปลี่ยนอีเมลเข้าสู่ระบบ",
  "Playable Balance": "ยอดคงเหลือที่ใช้ได้",
  "PLAYABLE BALANCE": "ยอดคงเหลือที่ใช้ได้",
  "+ Deposit →": "+ เติมเงิน →",
  "Manage →": "จัดการ →",
  "Security & Privacy": "ความปลอดภัยและความเป็นส่วนตัว",
  "Email OTP Sign-In": "เข้าสู่ระบบด้วยรหัสทางอีเมล",
  "Active": "เปิดใช้งาน",
  "Current Browser Session": "เบราว์เซอร์ที่ใช้อยู่",
  "Chrome · Thailand": "Chrome · ไทย",
  "Active Now": "กำลังใช้งาน",
  "How we protect shipping info": "เราเก็บรักษาข้อมูลจัดส่งอย่างไร",
  "Encrypted": "เข้ารหัสแล้ว",
  "+ Add Address": "+ เพิ่มที่อยู่",
  "Default": "ค่าเริ่มต้น",
  "Edit": "แก้ไข",
  "Delete": "ลบ",
  "Set Default": "ตั้งเป็นค่าเริ่มต้น",
  "Set default": "ตั้งเป็นค่าเริ่มต้น",
  "Local": "ในประเทศ",
  "Remove": "ลบ",
  "+ Bind USDT Address": "+ เพิ่มที่อยู่ USDT",
  "Paused": "หยุดชั่วคราว",
  "Friend Invite Bonus": "โบนัสชวนเพื่อน",
  "Invite program is currently paused. Existing settled rewards remain claimable.": "การชวนเพื่อนหยุดชั่วคราว คุณยังรับรางวัลที่ยืนยันแล้วได้",
  "Invited Friends": "เพื่อนที่เชิญ",
  "Friends' Paid Opens": "ยอดเปิดซองที่เพื่อนชำระ",
  "Claimable Rewards": "รางวัลที่รับได้",
  "Claim": "รับรางวัล",
  "Friends": "เพื่อน",
  "History": "ประวัติ",
  "Qualified": "ผ่านเกณฑ์",
  "Ineligible": "ไม่ผ่านเกณฑ์",
  "Cancel": "ยกเลิก",
  "Save": "บันทึก",
  "Back": "ย้อนกลับ",
  "Close": "ปิด",
  "All FAQs →": "คำถามที่พบบ่อยทั้งหมด →",
  "Address": "ที่อยู่",
  "Recipient": "ผู้รับ",
  "Full name": "ชื่อ-นามสกุล",
  "Phone": "เบอร์โทรศัพท์",
  "City": "เมือง",
  "Address label": "ชื่อที่อยู่",
  "Postcode": "รหัสไปรษณีย์",
  "Country": "ประเทศ",
  "Street address": "ที่อยู่",
  "Add Address": "เพิ่มที่อยู่",
  "Edit Address": "แก้ไขที่อยู่",
  "Credit": "เครดิต",
  "Copy": "คัดลอก",
  "Cashout": "ถอนเงิน",
  "Log Out": "ออกจากระบบ",
  "Shipping Addresses": "ที่อยู่จัดส่ง",
  "USDT Payout Addresses": "ที่อยู่รับ USDT",
  "Provably Fair": "ตรวจสอบผลเปิดซอง",
  "Verify": "ตรวจสอบ",
  "Available Balance": "ยอดที่ใช้ได้",
  "Name": "ชื่อ",
  "Cards": "การ์ด",
  "How to play": "วิธีเล่น",
  "View more": "ดูเพิ่มเติม",
  "Top-up": "เติมเงิน",
  "Pick a pack": "เลือกซอง",
  "Pre-order": "สั่งล่วงหน้า",
  "Go to Vault": "ไปที่คลังการ์ด",
  "Submit": "ส่ง",
  "Required": "จำเป็น",
  "Total": "รวม",
  "All Vouchers": "คูปองทั้งหมด",
  "No Orders Yet": "ยังไม่มีคำสั่งซื้อ",
  "Request shipping by": "ขอจัดส่งภายใน",
  "Invited friends": "เพื่อนที่เชิญ",
  "Friends' paid opens": "ยอดเปิดซองที่เพื่อนชำระ",
  "Claimable rewards": "รางวัลที่รับได้",
  "Playable balance": "ยอดคงเหลือที่ใช้ได้",
  "No Address Saved": "ยังไม่มีที่อยู่",
  "No Orders Found": "ไม่พบคำสั่งซื้อ",
  "Cashout fee": "ค่าธรรมเนียมถอนเงิน",
  "Invite Friends": "ชวนเพื่อน",
  "SELECT ALL": "เลือกทั้งหมด",
  "Details": "รายละเอียด",
  "Confirm": "ยืนยัน",
  "Review": "ตรวจสอบ",
  "Voucher": "คูปอง",
  "Retry": "ลองอีกครั้ง",
  "QR code": "คิวอาร์โค้ด",
  "Manage addresses": "จัดการที่อยู่"
};
  const thaiPatterns = [
    [/^(\d+)(h|m) left to ship$/,(_,n,u)=>'เหลือ '+n+(u==='h'?' ชม.':' นาที')+' เพื่อขอจัดส่ง'],
    [/^Pay (฿[\d.,]+)$/, 'ชำระ $1'],
    [/^(\d+) pre-orders? · (\d+)h to source$/, 'สั่งล่วงหน้า $1 รายการ · จัดหาภายใน $2 ชม.'],
    [/^(\d+) [Cc]ards?$/, '$1 ใบ'],
    [/^Shipping Addresses (\(\d+\/\d+\))$/, 'ที่อยู่จัดส่ง $1'],
    [/^USDT Payout Addresses (\(\d+\/\d+\))$/, 'ที่อยู่รับ USDT $1'],
    [/^Cashout fee: (.+)$/, 'ค่าธรรมเนียมถอนเงิน $1'],
    [/^(\d+) Banks? · (\d+) USDT Wallets?$/, 'บัญชีธนาคาร $1 บัญชี · กระเป๋า USDT $2 ใบ'],
    [/^(\d+ \/ \d+) Saved$/, 'บันทึกแล้ว $1'],
    [/^(\d+)d window · (\d+)d hold · (฿[\d.,]+)\/friend · (฿[\d.,]+)\/month · (\d+) friends · (.+)$/, 'ภายใน $1 วัน · พักยอด $2 วัน · $3 ต่อคน · $4 ต่อเดือน · $5 คน · $6'],
    [/^(\d+) Cards? · (West|East) MY · (\d+\/15) slots · (\d+) (?:box|boxes)$/,(_,n,zone,slots,boxes)=>n+' ใบ · มาเลเซีย'+(zone==='West'?'ฝั่งตะวันตก':'ฝั่งตะวันออก')+' · '+slots+' ช่อง · '+boxes+' กล่อง']
  ];
  function thaiLabel(en){
    if(typeof en!=='string')return '';
    if(Object.hasOwn(thaiLabels,en))return thaiLabels[en];
    for(const [match,value] of thaiPatterns)if(match.test(en))return en.replace(match,value);
    return '';
  }
  const thaiPairs = [...Object.entries(thaiLabels).map(([key,value])=>[key,value,1]),
    ...thaiPatterns.map(([pattern,value])=>[pattern,value,2])];
  function pick(lang, obj) {
    if (!obj) return '';
    return obj[lang] || (lang==='th' && thaiLabel(obj.en)) || obj.en || obj['zh-Hans'] || '';
  }


  // Each row follows the storefront locale order: English, Malay, Simplified and Traditional Chinese.
  const emptyTitles = {
    guest: ['Your Collector Vault', 'Koleksi Kad Anda', '你的卡牌藏品库', '你的卡牌藏品庫'],
    vault: ['Your Vault is empty', 'Koleksi anda kosong', '藏品库暂无卡牌', '藏品庫暫無卡牌'],
    sent: ['Cards moved to shipping orders', 'Kad dalam pesanan penghantaran', '卡牌已转入发货订单', '卡牌已轉入發貨訂單'],
    buybacks: ['No Sell Back History', 'Belum Ada Jual Balik', '暂无卖回记录', '暫無賣回紀錄'],
    cashouts: ['No Cashouts Yet', 'Belum Ada Pengeluaran', '暂无折现记录', '暫無折現紀錄'],
    deposits: ['No Deposits Yet', 'Belum Ada Deposit', '暂无充值记录', '暫無儲值紀錄'],
    shipments: ['No Shipments Yet', 'Belum Ada Penghantaran', '暂无包裹', '暫無包裹'],
    pulls: ['No Pulls Yet', 'Belum Ada Bukaan', '暂无拆卡记录', '暫無拆卡紀錄'],
    fairness: ['No Pull to Verify', 'Tiada Bukaan untuk Disemak', '暂无待验证的拆卡', '暫無待驗證的拆卡'],
    bank: ['No Payout Account Yet', 'Belum Ada Akaun Bayaran', '暂无收款账户', '暫無收款帳戶'],
    usdt: ['No USDT Wallet Yet', 'Belum Ada Dompet USDT', '暂无 USDT 钱包', '暫無 USDT 錢包'],
    address: ['No Shipping Addresses Yet', 'Belum Ada Alamat Penghantaran', '暂无收件地址', '暫無收件地址'],
    vouchers: ['No Active Vouchers', 'Tiada Baucar Aktif', '暂无可用卡券', '暫無可用卡券'],
    friends: ['No Invited Friends Yet', 'Belum Ada Rakan Dijemput', '暂无受邀好友', '暫無受邀好友'],
    ledger: ['No Invite Rewards Yet', 'Belum Ada Ganjaran Jemputan', '暂无邀请奖励', '暫無邀請獎勵'],
    paused: ['Invites Are Paused', 'Jemputan Dijeda', '邀请活动已暂停', '邀請活動已暫停'],
    offers: ['No Rewards Available', 'Tiada Ganjaran Tersedia', '暂无奖励', '暫無獎勵'],
    filter: ['No Matching Rewards', 'Tiada Ganjaran Sepadan', '暂无匹配的奖励', '暫無符合的獎勵']
  };
  const emptyHints = {
    guest: ['Sign in to view and ship your cards.', 'Log masuk untuk lihat dan hantar kad.', '登录后即可查看藏品，选择要寄送的卡牌。', '登入後即可查看藏品，選擇要寄送的卡牌。'],
    vault: ['Cards from new packs will appear here.', 'Kad daripada pek baharu akan muncul di sini.', '新抽到的卡牌会显示在这里。', '新抽到的卡牌會顯示在這裡。'],
    sent: ['', '', '', ''],
    buybacks: ['Track cards sold and credits received.', 'Semak kad dan kredit yang diterima.', '卖回后可在这里查看入账金额。', '賣回後可在這裡查看入帳金額。'],
    cashouts: ['Track your card payouts here after a cashout.', 'Semak status bayaran kad anda di sini.', '申请卡牌折现后，可在这里查看进度。', '申請卡牌折現後，可在這裡查看進度。'],
    deposits: ['Add funds to open your first pack.', 'Tambah baki untuk buka pek pertama.', '充值后即可打开你的第一个卡包。', '儲值後即可打開你的第一個卡包。'],
    shipments: ['Track parcels sent from your Vault.', 'Jejak bungkusan kad anda di sini.', '从藏品库申请寄送后，可在这里查看包裹。', '從藏品庫申請寄送後，可在這裡查看包裹。'],
    pulls: ['Your pack openings appear here.', 'Bukaan pek anda akan dipaparkan di sini.', '开包后可在这里回顾抽到的卡牌。', '開包後可在這裡回顧抽到的卡牌。'],
    fairness: ['Open a pack to check its draw result here.', 'Buka pek untuk menyemak cabutan.', '打开卡包后，可在这里验证抽卡结果。', '打開卡包後，可在這裡驗證抽卡結果。'],
    bank: ['Receive THB in your bank or eWallet.', 'Terima THB melalui bank atau e-dompet.', '用银行账户或电子钱包接收泰铢。', '用銀行帳戶或電子錢包接收泰銖。'],
    usdt: ['Add a TRC20 or BEP20 wallet to receive USDT.', 'Gunakan dompet TRC20 atau BEP20.', '添加 TRC20 或 BEP20 钱包以接收 USDT。', '新增 TRC20 或 BEP20 錢包以接收 USDT。'],
    address: ['Save a delivery address for your cards.', 'Simpan alamat untuk penghantaran kad anda.', '保存收件地址，方便寄送卡牌。', '儲存收件地址，方便寄送卡牌。'],
    vouchers: ['Find shipping and top-up vouchers in Rewards.', 'Cari baucar anda di halaman Ganjaran.', '前往奖励页领取运费券和充值券。', '前往獎勵頁領取運費券和儲值券。'],
    friends: ['Invite your first friend.', 'Jemput rakan pertama anda.', '邀请第一位好友加入。', '邀請第一位好友加入。'],
    ledger: ['Earn when friends open paid packs.', 'Dapat ganjaran daripada bukaan rakan.', '好友付费开包后，可在这里查看奖励。', '好友付費開包後，可在這裡查看獎勵。'],
    paused: ['You can still claim settled rewards.', 'Ganjaran selesai masih boleh ditebus.', '已结算的奖励仍可领取。', '已結算的獎勵仍可領取。'],
    offers: ['Check back here for new offers.', 'Kembali ke sini untuk tawaran baharu.', '稍后再来查看新活动。', '稍後再來查看新活動。'],
    filter: ['View all rewards to explore other offers.', 'Lihat semua ganjaran untuk tawaran lain.', '查看全部奖励，发现其他活动。', '查看全部獎勵，探索其他活動。']
  };
  const payoutAction = ['Add Payout Method', 'Tambah Kaedah Bayaran', '添加收款方式', '新增收款方式'];
  const emptyActions = {
    'order-shipments': ['View orders','Lihat pesanan','查看订单','查看訂單'],
    signin: ['Sign In / Sign Up', 'Log Masuk / Daftar', '登录 / 注册', '登入 / 註冊'],
    packs: ['Browse Packs', 'Lihat Pek', '浏览卡包', '瀏覽卡包'],
    deposit: ['Make a Deposit', 'Buat Deposit', '去充值', '去儲值'],
    'add-bank': payoutAction, 'add-usdt': payoutAction,
    'add-addr': ['Add Address', 'Tambah Alamat', '添加地址', '新增地址'],
    rewards: ['Explore Rewards', 'Lihat Ganjaran', '查看奖励', '查看獎勵'],
    'copy-code': ['Copy Invite Code', 'Salin Kod Jemputan', '复制邀请码', '複製邀請碼'],
    'copy-ref': ['Copy Invite Link', 'Salin Pautan Jemputan', '复制邀请链接', '複製邀請連結'],
    reset: ['Reset Filters', 'Tetapkan Semula Penapis', '重置筛选', '重設篩選']
  };
  // Local previews have no recipient-accessible URL. Never share their on-disk paths.
  function hasShareURL() {
    const host = location.hostname.toLowerCase();
    return /^https?:$/.test(location.protocol) && host.includes('.') &&
      !/(?:^|\.)(?:localhost|local|lan|test|invalid)$|^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(host);
  }
  function qualifyingDeposit(lang,site) {
    if(site.firstTopup==null)return pick(lang,{en:'Pending confirmation',th:'รอยืนยัน','zh-Hans':'待确认','zh-Hant':'待確認'});
    if(site.code==='TH')return '฿'+site.firstTopup;
    const amount = 'RM ' + site.firstTopup;
    return pick(lang, {en:amount+'+ or 5 USDT+', ms:amount+'+ atau 5 USDT+',
      'zh-Hans':amount+' 或 5 USDT', 'zh-Hant':amount+' 或 5 USDT'});
  }
  function emptyCopy(kind, action, lang) {
    if (action === 'copy-ref' && !hasShareURL()) action = 'copy-code';
    const index = Math.max(0, ['en', 'ms', 'zh-Hans', 'zh-Hant'].indexOf(lang));
    const words = [emptyTitles[kind][index], emptyHints[kind][index], emptyActions[action][index]];
    return lang==='th'?words.map(x=>thaiLabel(x)||x):words;
  }

  return { thaiPairs, hasShareURL, qualifyingDeposit, emptyCopy, LOCALE_META, SITE_LOCALES, resolveInitialLocale, saveManualLocale, getSiteLocales, localizeHeaderLabels, t, pick };
})();

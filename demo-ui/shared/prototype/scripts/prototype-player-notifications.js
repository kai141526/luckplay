// S8.5 C-End Player Notification Center & Announcement Popups Prototype
// Strictly isolated from Admin internal risk alerts (S8.4 / sys_*).
// Live-linked between Web Portal (bell drawer + announcement popup queue) and Admin CMS ("C 端公告与玩家消息").
(function () {
  'use strict';

  const WHITELIST_ROUTES = [
    { value: '', label: '不跳转（纯展示）' },
    { value: '/packs', label: '/packs（首页卡包大厅）' },
    { value: '/rewards', label: '/rewards（福利与邀请中心）' },
    { value: '/vault', label: '/vault（我的藏品库）' },
    { value: '/orders?tab=shipping', label: '/orders?tab=shipping（发货与缺货处理）' },
    { value: '/orders?tab=cashout', label: '/orders?tab=cashout（折现打款订单）' },
    { value: '/orders?tab=top-up', label: '/orders?tab=top-up（充值记录）' },
    { value: '/cashier', label: '/cashier（收银台充值）' }
  ];

  const POSTER_PRESETS = [
    { value: '', label: '无海报图（纯文字公告）' },
    { value: './assets/hero-banner.webp', label: '首页主视觉海报 (hero-banner.webp)' },
    { value: './assets/cut-pack-crown-gold.png', label: '皇冠典藏卡包海报 (cut-pack-crown-gold.png)' },
    { value: './assets/cut-pack-onepiece-crimson.png', label: '海贼王赤红卡包海报 (cut-pack-onepiece-crimson.png)' }
  ];

  const KNOWN_DEMO_USERS = [
    { uid: 'USR-7F3A91', handle: 'collector_kl_88', site: 'TH', label: '当前演示玩家 (collector_kl_88)' },
    { uid: 'USR-8B2C44', handle: 'bkk_charizard_99', site: 'TH', label: '泰国站玩家 (bkk_charizard_99)' },
    { uid: 'USR-9D1E05', handle: 'onepiece_th_01', site: 'TH', label: '泰国站玩家 (onepiece_th_01)' },
    { uid: 'USR-6A4F18', handle: 'psa10_hunter', site: 'TH', label: '泰国站玩家 (psa10_hunter)' }
  ];

  const AUTO_RULES = [
    { eventType: 'SHORTAGE_CHOICE_REQUIRED', category: 'ACTION_REQUIRED', priority: 'URGENT', source: '履约采购', desc: '仓库标记先挂卡缺货待玩家 48h 二选一（点击直达发货页并拉起缺货选择）', route: '/orders?tab=shipping' },
    { eventType: 'CASHOUT_LEG_FAILED', category: 'ACTION_REQUIRED', priority: 'URGENT', source: '折现打款', desc: '某条打款腿确认失败，提醒玩家更换收款账户重发', route: '/orders?tab=cashout' },
    { eventType: 'PARCEL_SHIPPED', category: 'ORDER', priority: 'NORMAL', source: '盲发履约', desc: '实物包裹已录入运单号发出（携带脱敏运单号）', route: '/orders?tab=shipping' },
    { eventType: 'SHORTAGE_COMPENSATED', category: 'ORDER', priority: 'NORMAL', source: '缺货补偿', desc: '缺货现金赔付单或运费保价退差已生成', route: '/orders?tab=shipping' },
    { eventType: 'CASHOUT_PAID', category: 'WALLET', priority: 'NORMAL', source: '折现结算', desc: '折现订单全额打款成功通知', route: '/orders?tab=cashout' },
    { eventType: 'TOPUP_SETTLED', category: 'WALLET', priority: 'NORMAL', source: '充值入账', desc: '法币或 USDT 充值异步回调入账完成通知', route: '/orders?tab=top-up' },
    { eventType: 'MARKETING_REWARD_GRANTED', category: 'REWARD', priority: 'NORMAL', source: '营销福利', desc: '首充赠金、好友邀请返佣、后台定向直发或补偿到账', route: '/rewards' }
  ];

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normLang(lang) {
    if (lang === 'th' || lang === 'en' || lang === 'zh-Hans' || lang === 'zh-Hant') return lang;
    return 'en';
  }

  function pickI18n(map, lang, fallback) {
    const l = normLang(lang);
    if (map && map[l]) return map[l];
    if (map && map.en) return map.en;
    if (map && map['zh-Hans']) return map['zh-Hans'];
    return fallback || '';
  }

  function formatNowBkk() {
    const d = new Date();
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function buildInitialNotifications() {
    return [
      {
        id: 'UN-90007',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'ACTION_REQUIRED',
        notifType: 'SHORTAGE_CHOICE_REQUIRED',
        priority: 'URGENT',
        isRead: false,
        refType: 'PARCEL',
        refId: 'SHP-TH-20261223-09',
        actionRoute: '/orders?tab=shipping',
        actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'shipments', highlightRef: 'SHP-TH-20261223-09', openShortageHint: true },
        createdAt: '2 分钟前',
        title: {
          'zh-Hans': '【待确认 · 48h】包裹中有 1 张先挂卡缺货，请选择补偿方案',
          'zh-Hant': '【待確認 · 48h】包裹中有 1 張先掛卡缺貨，請選擇補償方案',
          en: '[Action Required · 48h] 1 pre-order card is out of stock — choose resolution',
          th: '[ต้องยืนยันภายใน 48 ชม.] การ์ดพรีออเดอร์ 1 ใบสินค้าหมด โปรดเลือกวิธีชดเชย'
        },
        body: {
          'zh-Hans': '包裹 SHP-TH-20261223-09 中的 PSA 10 Umbreon VMAX 采购缺货。请在 48 小时内选择「等值积分入账」或「现金赔付 + 退还对应运费保价」。',
          'zh-Hant': '包裹 SHP-TH-20261223-09 中的 PSA 10 Umbreon VMAX 採購缺貨。請在 48 小時內選擇「等值積分入帳」或「現金賠付 + 退還對應運費保價」。',
          en: 'PSA 10 Umbreon VMAX in parcel SHP-TH-20261223-09 is unavailable. Choose equivalent credits or cash compensation + pro-rata shipping refund within 48 hours.',
          th: 'การ์ด PSA 10 Umbreon VMAX ในพัสดุ SHP-TH-20261223-09 ไม่สามารถจัดหาได้ โปรดเลือกรับเครดิตเทียบเท่าหรือรับเงินชดเชยพร้อมคืนค่าส่งภายใน 48 ชม.'
        }
      },
      {
        id: 'UN-90006',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'ACTION_REQUIRED',
        notifType: 'CASHOUT_LEG_FAILED',
        priority: 'URGENT',
        isRead: false,
        refType: 'BUYBACK_ORDER',
        refId: 'PBO-88407',
        actionRoute: '/orders?tab=cashout',
        actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'cashouts', highlightRef: 'PBO-88407' },
        createdAt: '18 分钟前',
        title: {
          'zh-Hans': '【打款失败】折现单 PBO-88407 需更换收款账户重发',
          'zh-Hant': '【打款失敗】折現單 PBO-88407 需更換收款帳戶重發',
          en: '[Payout Failed] Cashout PBO-88407 requires a new payout destination',
          th: '[โอนเงินไม่สำเร็จ] คำสั่งถอนเงิน PBO-88407 ต้องเปลี่ยนบัญชีรับเงินใหม่'
        },
        body: {
          'zh-Hans': '银行渠道返回收款账户状态异常，款项 ฿1,850.00 未发出且已锁定保护。请前往折现订单核对新费用并更换收款账户。',
          'zh-Hant': '銀行渠道返回收款帳戶狀態異常，款項 ฿1,850.00 未發出且已鎖定保護。請前往折現訂單核對新費用並更換收款帳戶。',
          en: 'Bank rail rejected your payout account for ฿1,850.00. Your funds remain protected — open Cashout Orders to choose another payout method.',
          th: 'ธนาคารปฏิเสธบัญชีปลายทางสำหรับยอด ฿1,850.00 เงินของคุณยังปลอดภัย โปรดไปที่รายการถอนเงินเพื่อเลือกบัญชีรับเงินใหม่'
        }
      },
      {
        id: 'UN-90005',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'ORDER',
        notifType: 'PARCEL_SHIPPED',
        priority: 'NORMAL',
        isRead: false,
        refType: 'PARCEL',
        refId: 'SHP-TH-20261223-08',
        actionRoute: '/orders?tab=shipping',
        actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'shipments', highlightRef: 'SHP-TH-20261223-08' },
        createdAt: '1 小时前',
        title: {
          'zh-Hans': '包裹 SHP-TH-20261223-08 已发出（Flash Express）',
          'zh-Hant': '包裹 SHP-TH-20261223-08 已發出（Flash Express）',
          en: 'Parcel SHP-TH-20261223-08 has shipped via Flash Express',
          th: 'พัสดุ SHP-TH-20261223-08 จัดส่งแล้วผ่าน Flash Express'
        },
        body: {
          'zh-Hans': '您的 3 张藏品已完成防震封装并交寄，物流单号 THFLASH9982104。点击可随时查看包裹进度。',
          'zh-Hant': '您的 3 張藏品已完成防震封裝並交寄，物流單號 THFLASH9982104。點擊可隨時查看包裹進度。',
          en: 'Your 3 cards have been packed and handed to Flash Express. Tracking number: THFLASH9982104.',
          th: 'การ์ดทั้ง 3 ใบของคุณถูกบรรจุและส่งมอบให้ขนส่งแล้ว เลขพัสดุ: THFLASH9982104'
        }
      },
      {
        id: 'UN-90004',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'REWARD',
        notifType: 'MARKETING_REWARD_GRANTED',
        priority: 'NORMAL',
        isRead: false,
        refType: 'GRANT',
        refId: 'REF20261223A91C',
        actionRoute: '/rewards',
        actionMeta: { view: 'rewards' },
        createdAt: '3 小时前',
        title: {
          'zh-Hans': '好友邀请返佣 ฿45.00 已到账',
          'zh-Hant': '好友邀請返傭 ฿45.00 已到帳',
          en: 'Referral rebate ฿45.00 credited to your balance',
          th: 'โบนัสแนะนำเพื่อน ฿45.00 เข้าบัญชีแล้ว'
        },
        body: {
          'zh-Hans': '您邀请的好友完成实付开包，5% 一级返佣 ฿45.00 已自动入账至可玩余额，可前往福利中心查看明细。',
          'zh-Hant': '您邀請的好友完成實付開包，5% 一級返傭 ฿45.00 已自動入帳至可玩餘額，可前往福利中心查看明細。',
          en: 'Your invited friend completed a paid pull. Your 5% Tier-1 rebate (฿45.00) is now available in your playable balance.',
          th: 'เพื่อนที่คุณแนะนำเปิดแพ็คสำเร็จแล้ว รับค่าคอมมิชชั่น 5% จำนวน ฿45.00 เข้าสู่ยอดคงเหลือเรียบร้อย'
        }
      },
      {
        id: 'UN-90003',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'WALLET',
        notifType: 'CASHOUT_PAID',
        priority: 'NORMAL',
        isRead: true,
        refType: 'BUYBACK_ORDER',
        refId: 'PBO-88401',
        actionRoute: '/orders?tab=cashout',
        actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'cashouts', highlightRef: 'PBO-88401' },
        createdAt: '昨天 19:42',
        title: {
          'zh-Hans': '折现单 PBO-88401 打款成功（实收 ฿3,420.00）',
          'zh-Hant': '折現單 PBO-88401 打款成功（實收 ฿3,420.00）',
          en: 'Cashout PBO-88401 paid successfully (฿3,420.00 net)',
          th: 'โอนเงินคำสั่งถอน PBO-88401 สำเร็จแล้ว (ยอดสุทธิ ฿3,420.00)'
        },
        body: {
          'zh-Hans': '您的藏品折现打款已完成清算并划转至 PromptPay 尾号 ****8812。',
          'zh-Hant': '您的藏品折現打款已完成清算並劃轉至 PromptPay 尾號 ****8812。',
          en: 'Your cashout order has settled to PromptPay ending in ****8812.',
          th: 'ยอดเงินถอนของคุณถูกโอนไปยังบัญชี PromptPay ลงท้าย ****8812 เรียบร้อยแล้ว'
        }
      },
      {
        id: 'UN-90002',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'WALLET',
        notifType: 'TOPUP_SETTLED',
        priority: 'NORMAL',
        isRead: true,
        refType: 'TOPUP',
        refId: 'DEP-TH-20261222-11',
        actionRoute: '/orders?tab=top-up',
        actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'deposits' },
        createdAt: '昨天 14:15',
        title: {
          'zh-Hans': '充值 ฿1,000.00 已到账',
          'zh-Hant': '儲值 ฿1,000.00 已到帳',
          en: 'Top-up ฿1,000.00 credited',
          th: 'เติมเงิน ฿1,000.00 เข้าบัญชีสำเร็จ'
        },
        body: {
          'zh-Hans': 'PromptPay 实付充值 ฿1,000.00 已入账，同时已解锁您的体验赠金与全部藏品处置权限。',
          'zh-Hant': 'PromptPay 實付儲值 ฿1,000.00 已入帳，同時已解鎖您的體驗贈金與全部藏品處置權限。',
          en: 'Your PromptPay deposit of ฿1,000.00 has been credited and unlocked all vault actions.',
          th: 'ยอดเติมเงิน PromptPay ฿1,000.00 เข้าสู่ระบบแล้ว พร้อมปลดล็อกสิทธิ์การจัดการการ์ดทั้งหมด'
        }
      },
      {
        id: 'UN-90001',
        siteCode: 'TH',
        userUid: 'USR-7F3A91',
        category: 'ORDER',
        notifType: 'SHORTAGE_COMPENSATED',
        priority: 'NORMAL',
        isRead: true,
        refType: 'PARCEL',
        refId: 'SHP-TH-20261220-02',
        actionRoute: '/orders?tab=shipping',
        actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'shipments' },
        createdAt: '3 天前',
        title: {
          'zh-Hans': '缺货补偿与运费差额 ฿240.00 已生成',
          'zh-Hant': '缺貨補償與運費差額 ฿240.00 已生成',
          en: 'Shortage compensation & shipping refund ฿240.00 issued',
          th: 'สร้างรายการชดเชยสินค้าหมดและคืนค่าส่ง ฿240.00 แล้ว'
        },
        body: {
          'zh-Hans': '包裹 SHP-TH-20261220-02 缺货现金赔付单已进入打款队列，剩余 2 张现货卡将照常安排发运。',
          'zh-Hant': '包裹 SHP-TH-20261220-02 缺貨現金賠付單已進入打款佇列，剩餘 2 張現貨卡將照常安排發運。',
          en: 'Cash compensation for parcel SHP-TH-20261220-02 has been queued; your remaining 2 in-vault cards will ship as scheduled.',
          th: 'รายการชดเชยเงินสดสำหรับพัสดุ SHP-TH-20261220-02 เข้าสู่คิวโอนเงินแล้ว การ์ดอีก 2 ใบจะจัดส่งตามปกติ'
        }
      }
    ];
  }

  function buildInitialPopups() {
    return [
      {
        id: 'POP-85001',
        popupCode: 'POP-TH-20261224-01',
        siteCode: 'TH',
        popupKind: 'CAMPAIGN_POSTER',
        targetScope: 'ALL_USERS',
        targetUids: [],
        displayFrequency: 'ONCE',
        priority: 10,
        startsAtLocal: '2026-12-23 00:00',
        endsAtLocal: '2026-12-31 23:59',
        status: 'PUBLISHED',
        imageUrl: './assets/cut-pack-crown-gold.png',
        redirectRoute: '/packs',
        dismissalCount: 1428,
        title: {
          'zh-Hans': '泰国站年末「皇冠典藏包」正式开售',
          'zh-Hant': '泰國站年末「皇冠典藏包」正式開售',
          en: 'Crown Vault Year-End Edition Now Live in Thailand',
          th: 'แพ็ค Crown Vault ส่งท้ายปี เปิดให้สุ่มแล้ววันนี้!'
        },
        body: {
          'zh-Hans': '全新 PSA 10 喷火龙 ex SAR 与伊布神卡领衔入池，1 亿公平票权全程可离线验真。现享首充赠金与满额包邮券！',
          'zh-Hant': '全新 PSA 10 噴火龍 ex SAR 與伊布神卡領銜入池，1 億公平票權全程可離線驗真。現享首儲贈金與滿額包郵券！',
          en: 'Featuring PSA 10 Charizard ex SAR & Umbreon chases with 100M Provably Fair tickets. Claim your first-deposit bonus and shipping voucher today.',
          th: 'พบกับการ์ดแรร์ PSA 10 Charizard ex SAR และ Umbreon พร้อมระบบตรวจสอบความโปร่งใส 100 ล้านสิทธิ์ รับโบนัสเติมเงินครั้งแรกได้ทันที'
        },
        ctaLabel: {
          'zh-Hans': '立即前往开包大厅',
          'zh-Hant': '立即前往開包大廳',
          en: 'Explore Packs',
          th: 'ไปที่หน้าสุ่มแพ็ค'
        }
      },
      {
        id: 'POP-85002',
        popupCode: 'POP-TH-20261224-02',
        siteCode: 'TH',
        popupKind: 'MAINTENANCE',
        targetScope: 'LOGGED_IN',
        targetUids: [],
        displayFrequency: 'DAILY_ONCE',
        priority: 20,
        startsAtLocal: '2026-12-23 09:00',
        endsAtLocal: '2026-12-26 23:59',
        status: 'PUBLISHED',
        imageUrl: '',
        redirectRoute: '/orders?tab=shipping',
        dismissalCount: 316,
        title: {
          'zh-Hans': '曼谷仓元旦假期发货截单提醒',
          'zh-Hant': '曼谷倉元旦假期發貨截單提醒',
          en: 'Bangkok Warehouse Holiday Dispatch Schedule',
          th: 'แจ้งรอบจัดส่งพัสดุคลังกรุงเทพฯ ช่วงวันหยุดปีใหม่'
        },
        body: {
          'zh-Hans': '12 月 31 日 15:00（曼谷时间）前完成支付的实体发货包裹将于当日交寄 Flash Express，之后订单顺延至 1 月 2 日发出。折现与卖回服务假期照常 24 小时运行。',
          'zh-Hant': '12 月 31 日 15:00（曼谷時間）前完成支付的實體發貨包裹將於當日交寄 Flash Express，之後訂單順延至 1 月 2 日發出。折現與賣回服務假期照常 24 小時運行。',
          en: 'Parcels paid before Dec 31 15:00 (Bangkok time) dispatch same day via Flash Express. Later shipments resume Jan 2. Sellback & cashout remain 24/7.',
          th: 'พัสดุที่ชำระค่าส่งก่อนวันที่ 31 ธ.ค. เวลา 15:00 น. จะจัดส่งภายในวันเดียวกัน ส่วนรายการหลังเวลาดังกล่าวจะเริ่มจัดส่งวันที่ 2 ม.ค. ระบบขายคืนและถอนเงินเปิดให้บริการตลอด 24 ชม.'
        },
        ctaLabel: {
          'zh-Hans': '查看我的发货订单',
          'zh-Hant': '查看我的發貨訂單',
          en: 'View Shipping Orders',
          th: 'ดูรายการจัดส่งของฉัน'
        }
      },
      {
        id: 'POP-85003',
        popupCode: 'POP-TH-20261225-03',
        siteCode: 'TH',
        popupKind: 'ANNOUNCEMENT',
        targetScope: 'TARGETED',
        targetUids: ['USR-7F3A91', 'USR-8B2C44'],
        displayFrequency: 'ONCE',
        priority: 30,
        startsAtLocal: '2026-12-25 10:00',
        endsAtLocal: '2026-12-30 23:59',
        status: 'DRAFT',
        imageUrl: './assets/cut-pack-onepiece-crimson.png',
        redirectRoute: '/rewards',
        dismissalCount: 0,
        title: {
          'zh-Hans': '【VIP 定向】海贼王新池抢先体验运费券已发放',
          'zh-Hant': '【VIP 定向】海賊王新池搶先體驗運費券已發放',
          en: '[VIP Targeted] One Piece Early Access Shipping Voucher Ready',
          th: '[เฉพาะสมาชิก VIP] คูปองส่งฟรีรอบพิเศษ One Piece พร้อมใช้งานแล้ว'
        },
        body: {
          'zh-Hans': '感谢您的长期支持！我们已为您的账户定向派发 1 张 ฿55 免运费券，可在福利中心查看使用。',
          'zh-Hant': '感謝您的長期支持！我們已為您的帳戶定向派發 1 張 ฿55 免運費券，可在福利中心查看使用。',
          en: 'Thank you for collecting with us! One ฿55 shipping voucher has been added to your account.',
          th: 'ขอบคุณที่ร่วมสะสมกับเรา! ระบบได้เพิ่มคูปองส่วนลดค่าจัดส่ง ฿55 เข้าบัญชีของคุณแล้ว'
        },
        ctaLabel: {
          'zh-Hans': '前往福利中心查看',
          'zh-Hant': '前往福利中心查看',
          en: 'Open Rewards',
          th: 'ไปที่ศูนย์รางวัล'
        }
      }
    ];
  }

  function buildInitialManualBatches() {
    return [
      {
        id: 'MB-20261223-01',
        sentAt: '2026-12-23 18:20',
        operator: '运营-B (op:10002)',
        sendScope: 'BATCH_UIDS',
        category: 'SYSTEM',
        priority: 'NORMAL',
        recipientCount: 2,
        deliveredCount: 2,
        status: 'COMPLETED',
        targetPreview: 'USR-7F3A91, USR-8B2C44',
        titleZh: '系统升级补偿运费券已发放到账',
        route: '/rewards'
      },
      {
        id: 'MB-20261222-02',
        sentAt: '2026-12-22 10:00',
        operator: '管理员-A (op:10001)',
        sendScope: 'ALL_SITE_USERS',
        category: 'SYSTEM',
        priority: 'NORMAL',
        recipientCount: 1842,
        deliveredCount: 1842,
        status: 'COMPLETED',
        targetPreview: '泰国站全站活跃玩家（异步分片扇出）',
        titleZh: '年末「皇冠典藏包」上线活动通知（关联弹窗同步）',
        route: '/packs'
      }
    ];
  }

  // Shared live store across Web and Admin surfaces
  const STORE = {
    notifications: buildInitialNotifications(),
    popups: buildInitialPopups(),
    manualBatches: buildInitialManualBatches(),
    dismissedPopupIds: {},
    autoPopupShownThisBoot: false,
    drawerCategory: 'ALL',
    drawerUnreadOnly: false,
    drawerBatchMode: false,
    drawerSelectedIds: {},
    drawerClearConfirm: false,
    activePopupQueue: [],
    activePopupIndex: 0,
    adminTab: 'popups',
    adminStatusFilter: 'ALL',
    adminKindFilter: 'ALL',
    adminToast: '',
    nextSeq: 90100
  };

  window.PV_PLAYER_NOTIF_STORE = STORE;

  // =====================================================================
  // PART 1: WEB PORTAL CONTROLLER (Bell + Drawer + Announcement Popups)
  // =====================================================================
  const WEB_COPY = {
    'zh-Hans': {
      title: '消息中心',
      unreadFmt: '{n} 条未读',
      urgentFmt: '{n} 项待办',
      allRead: '全部已读',
      onlyUnread: '仅看未读',
      batchManage: '批量管理',
      doneBatch: '完成',
      clearMenu: '清空',
      clearReadOnly: '仅清空已读',
      clearAll: '清空全部',
      clearTip: '清理站内信仅作消息移除，不会影响您的订单、折现或缺货处理进度。',
      cancel: '取消',
      selectAll: '全选当前',
      batchReadBtn: '标为已读',
      batchDelBtn: '删除所选',
      deleteOneTitle: '删除此消息',
      empty: '当前筛选下暂无消息',
      previewPopups: '重看生效公告弹窗',
      close: '关闭',
      gotIt: '我知道了',
      nextNotice: '下一条公告',
      catAll: '全部',
      catAction: '待办操作',
      catOrder: '订单履约',
      catWallet: '资金折现',
      catReward: '福利公告',
      tagUrgent: '待处理',
      tagOrder: '履约',
      tagWallet: '资金',
      tagReward: '福利',
      tagSystem: '系统公告',
      goHandle: '立即处理 →',
      goView: '查看详情 →',
      kindPoster: '活动公告',
      kindMaint: '重要提醒',
      kindNotice: '站内公告',
      freqOnce: '关闭后不再弹出',
      freqDaily: '今日关闭后明天再提醒',
      noActivePopup: '当前没有生效中的公告弹窗',
      shortageToast: '已定位至缺货包裹 {ref}，请在该订单内选择「等值积分」或「现金赔付」。',
      cashoutToast: '已定位至打款失败折现单 {ref}，请点击更换收款账户。'
    },
    'zh-Hant': {
      title: '消息中心',
      unreadFmt: '{n} 則未讀',
      urgentFmt: '{n} 項待辦',
      allRead: '全部已讀',
      onlyUnread: '僅看未讀',
      batchManage: '批次管理',
      doneBatch: '完成',
      clearMenu: '清空',
      clearReadOnly: '僅清空已讀',
      clearAll: '清空全部',
      clearTip: '清理站內信僅作消息移除，不會影響您的訂單、折現或缺貨處理進度。',
      cancel: '取消',
      selectAll: '全選目前',
      batchReadBtn: '標為已讀',
      batchDelBtn: '刪除所選',
      deleteOneTitle: '刪除此消息',
      empty: '目前篩選下暫無消息',
      previewPopups: '重看生效公告彈窗',
      close: '關閉',
      gotIt: '我知道了',
      nextNotice: '下一則公告',
      catAll: '全部',
      catAction: '待辦操作',
      catOrder: '訂單履約',
      catWallet: '資金折現',
      catReward: '福利公告',
      tagUrgent: '待處理',
      tagOrder: '履約',
      tagWallet: '資金',
      tagReward: '福利',
      tagSystem: '系統公告',
      goHandle: '立即處理 →',
      goView: '查看詳情 →',
      kindPoster: '活動公告',
      kindMaint: '重要提醒',
      kindNotice: '站內公告',
      freqOnce: '關閉後不再彈出',
      freqDaily: '今日關閉後明天再提醒',
      noActivePopup: '目前沒有生效中的公告彈窗',
      shortageToast: '已定位至缺貨包裹 {ref}，請在該訂單內選擇「等值積分」或「現金賠付」。',
      cashoutToast: '已定位至打款失敗折現單 {ref}，請點擊更換收款帳戶。'
    },
    en: {
      title: 'Notifications',
      unreadFmt: '{n} unread',
      urgentFmt: '{n} action needed',
      allRead: 'Mark all read',
      onlyUnread: 'Unread only',
      batchManage: 'Manage',
      doneBatch: 'Done',
      clearMenu: 'Clear',
      clearReadOnly: 'Clear read',
      clearAll: 'Clear all',
      clearTip: 'Clearing notifications does not affect your orders, payouts, or shortage choices.',
      cancel: 'Cancel',
      selectAll: 'Select all',
      batchReadBtn: 'Mark read',
      batchDelBtn: 'Delete',
      deleteOneTitle: 'Delete notification',
      empty: 'No notifications in this filter',
      previewPopups: 'Replay announcements',
      close: 'Close',
      gotIt: 'Got it',
      nextNotice: 'Next notice',
      catAll: 'All',
      catAction: 'Action Required',
      catOrder: 'Orders',
      catWallet: 'Wallet',
      catReward: 'Rewards & News',
      tagUrgent: 'Action Needed',
      tagOrder: 'Shipping',
      tagWallet: 'Wallet',
      tagReward: 'Reward',
      tagSystem: 'System',
      goHandle: 'Take Action →',
      goView: 'View Details →',
      kindPoster: 'Campaign',
      kindMaint: 'Important Notice',
      kindNotice: 'Announcement',
      freqOnce: 'Will not show again after closing',
      freqDaily: 'Snoozed until tomorrow (site time)',
      noActivePopup: 'No active announcements right now',
      shortageToast: 'Jumped to shortage parcel {ref}. Choose credits or cash compensation inside the order.',
      cashoutToast: 'Jumped to failed cashout {ref}. Update your payout account to retry.'
    },
    th: {
      title: 'การแจ้งเตือน',
      unreadFmt: 'ยังไม่อ่าน {n}',
      urgentFmt: 'ต้องดำเนินการ {n}',
      allRead: 'อ่านทั้งหมด',
      onlyUnread: 'เฉพาะยังไม่อ่าน',
      batchManage: 'จัดการหลายรายการ',
      doneBatch: 'เสร็จสิ้น',
      clearMenu: 'ล้างข้อความ',
      clearReadOnly: 'ล้างที่อ่านแล้ว',
      clearAll: 'ล้างทั้งหมด',
      clearTip: 'การล้างข้อความไม่มีผลต่อคำสั่งซื้อ การถอนเงิน หรือการจัดส่งของคุณ',
      cancel: 'ยกเลิก',
      selectAll: 'เลือกทั้งหมด',
      batchReadBtn: 'ทำเครื่องหมายว่าอ่านแล้ว',
      batchDelBtn: 'ลบที่เลือก',
      deleteOneTitle: 'ลบข้อความนี้',
      empty: 'ไม่มีการแจ้งเตือนในหมวดนี้',
      previewPopups: 'ดูประกาศอีกครั้ง',
      close: 'ปิด',
      gotIt: 'รับทราบ',
      nextNotice: 'ประกาศถัดไป',
      catAll: 'ทั้งหมด',
      catAction: 'ต้องดำเนินการ',
      catOrder: 'จัดส่ง',
      catWallet: 'การเงิน',
      catReward: 'รางวัลและประกาศ',
      tagUrgent: 'ด่วน',
      tagOrder: 'พัสดุ',
      tagWallet: 'การเงิน',
      tagReward: 'รางวัล',
      tagSystem: 'ประกาศระบบ',
      goHandle: 'ดำเนินการทันที →',
      goView: 'ดูรายละเอียด →',
      kindPoster: 'แคมเปญ',
      kindMaint: 'แจ้งเตือนสำคัญ',
      kindNotice: 'ประกาศ',
      freqOnce: 'ปิดแล้วจะไม่แสดงซ้ำอีก',
      freqDaily: 'ปิดวันนี้และแจ้งอีกครั้งพรุ่งนี้',
      noActivePopup: 'ไม่มีประกาศที่ใช้งานอยู่ในขณะนี้',
      shortageToast: 'เปิดรายการพัสดุสินค้าหมด {ref} แล้ว โปรดเลือกวิธีชดเชย',
      cashoutToast: 'เปิดคำสั่งถอนเงินที่ไม่สำเร็จ {ref} แล้ว โปรดเปลี่ยนบัญชีรับเงิน'
    }
  };

  function wc(lang) {
    return WEB_COPY[normLang(lang)] || WEB_COPY.en;
  }

  function getMyNotifications() {
    return STORE.notifications.filter(function (n) {
      return n.userUid === 'USR-7F3A91' && !n.isDeleted;
    });
  }

  function getCounts() {
    const mine = getMyNotifications();
    let unread = 0;
    let urgentUnread = 0;
    mine.forEach(function (n) {
      if (!n.isRead) {
        unread++;
        if (n.priority === 'URGENT') urgentUnread++;
      }
    });
    return { total: mine.length, unread: unread, urgentUnread: urgentUnread };
  }

  function getActivePopupsForWeb(state, ignoreDismissed) {
    const auth = !!state.isAuthenticated;
    return STORE.popups
      .filter(function (p) {
        if (p.status !== 'PUBLISHED') return false;
        if (!ignoreDismissed && STORE.dismissedPopupIds[p.id]) return false;
        if (p.targetScope === 'ALL_USERS') return true;
        if (p.targetScope === 'LOGGED_IN') return auth;
        if (p.targetScope === 'TARGETED') return auth && (p.targetUids || []).indexOf('USR-7F3A91') >= 0;
        return false;
      })
      .sort(function (a, b) { return (a.priority || 100) - (b.priority || 100); });
  }

  function navigateWhitelistRoute(route, meta, state, renderApp) {
    const r = String(route || '').trim();
    state.surface = 'player';
    if (meta && meta.view === 'account') {
      state.view = 'account';
      state.acctTab = meta.acctTab || 'activity';
      if (meta.activitySub) state.activitySub = meta.activitySub;
    } else if (r.indexOf('/orders') === 0) {
      state.view = 'account';
      state.acctTab = 'activity';
      if (r.indexOf('shipping') >= 0) state.activitySub = 'shipments';
      else if (r.indexOf('cashout') >= 0) state.activitySub = 'cashouts';
      else if (r.indexOf('top-up') >= 0) state.activitySub = 'deposits';
      else state.activitySub = 'buybacks';
    } else if (r.indexOf('/rewards') === 0) {
      state.view = 'rewards';
    } else if (r.indexOf('/vault') === 0) {
      state.view = 'vault';
    } else if (r.indexOf('/cashier') === 0) {
      state.view = 'home';
      renderApp();
      if (window.PV_MODALS && window.PV_MODALS.openDepositModal) {
        window.PV_MODALS.openDepositModal(state, renderApp);
      }
      return;
    } else {
      state.view = 'home';
    }
    window.scrollTo(0, 0);
    renderApp();
  }

  function setDrawerOpen(open, state, renderApp) {
    const drw = document.getElementById('notif-drawer');
    const scrim = document.getElementById('notif-drawer-scrim');
    const btn = document.getElementById('header-notif-btn');
    if (!drw || !scrim) return;
    const isOpen = !!(open && state && state.isAuthenticated && state.surface !== 'admin');
    if (isOpen) {
      // Ensure account drawer is closed so two drawers never overlap
      const acctDrw = document.getElementById('account-drawer');
      const acctScrim = document.getElementById('account-drawer-scrim');
      if (acctDrw) { acctDrw.classList.remove('open'); acctDrw.setAttribute('aria-hidden', 'true'); }
      if (acctScrim) { acctScrim.classList.remove('open'); acctScrim.setAttribute('aria-hidden', 'true'); }
      renderDrawerBody(state, renderApp);
    }
    drw.classList.toggle('open', isOpen);
    scrim.classList.toggle('open', isOpen);
    drw.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    scrim.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    document.body.classList.toggle('drawer-open', isOpen);
  }

  function renderDrawerBody(state, renderApp) {
    const drw = document.getElementById('notif-drawer');
    if (!drw) return;
    const c = wc(state.lang);
    const counts = getCounts();
    const mine = getMyNotifications();
    const filtered = mine.filter(function (n) {
      if (STORE.drawerUnreadOnly && n.isRead) return false;
      if (STORE.drawerCategory === 'ALL') return true;
      if (STORE.drawerCategory === 'REWARD') return n.category === 'REWARD' || n.category === 'SYSTEM';
      return n.category === STORE.drawerCategory;
    });
    const activePopupsCount = getActivePopupsForWeb(state, true).length;
    const readCount = mine.filter(function (n) { return n.isRead; }).length;
    const selectedIds = Object.keys(STORE.drawerSelectedIds).filter(function (id) {
      return STORE.drawerSelectedIds[id] && filtered.some(function (x) { return x.id === id; });
    });
    const allFilteredSelected = filtered.length > 0 && selectedIds.length === filtered.length;

    const cats = [
      { id: 'ALL', label: c.catAll + ' (' + mine.length + ')', dot: false },
      { id: 'ACTION_REQUIRED', label: c.catAction, dot: counts.urgentUnread > 0 },
      { id: 'ORDER', label: c.catOrder, dot: false },
      { id: 'WALLET', label: c.catWallet, dot: false },
      { id: 'REWARD', label: c.catReward, dot: false }
    ];

    function catTag(n) {
      if (n.priority === 'URGENT' || n.category === 'ACTION_REQUIRED') return '<span class="notif-cat-tag urgent">' + esc(c.tagUrgent) + '</span>';
      if (n.category === 'ORDER') return '<span class="notif-cat-tag order">' + esc(c.tagOrder) + '</span>';
      if (n.category === 'WALLET') return '<span class="notif-cat-tag wallet">' + esc(c.tagWallet) + '</span>';
      if (n.category === 'REWARD') return '<span class="notif-cat-tag reward">' + esc(c.tagReward) + '</span>';
      return '<span class="notif-cat-tag system">' + esc(c.tagSystem) + '</span>';
    }

    drw.innerHTML =
      '<div class="notif-drw-head">' +
        '<div class="notif-drw-title-wrap">' +
          '<h2 id="notif-drawer-title">' + esc(c.title) + '</h2>' +
          (counts.urgentUnread > 0
            ? '<span class="notif-unread-pill is-urgent">' + esc(c.urgentFmt.replace('{n}', String(counts.urgentUnread))) + '</span>'
            : (counts.unread > 0
              ? '<span class="notif-unread-pill">' + esc(c.unreadFmt.replace('{n}', String(counts.unread))) + '</span>'
              : '')) +
        '</div>' +
        '<button type="button" class="drw-close-btn" id="notif-drawer-close" aria-label="' + esc(c.close) + '">✕</button>' +
      '</div>' +
      '<div class="notif-drw-toolbar">' +
        '<div class="notif-cat-chips">' +
          cats.map(function (cat) {
            return '<button type="button" class="notif-chip ' + (STORE.drawerCategory === cat.id ? 'active' : '') + '" data-ncat="' + cat.id + '">' +
              (cat.dot ? '<span class="notif-chip-dot"></span>' : '') + esc(cat.label) + '</button>';
          }).join('') +
        '</div>' +
        '<div class="notif-sub-actions">' +
          '<label class="notif-toggle-label"><input type="checkbox" id="notif-unread-only" ' + (STORE.drawerUnreadOnly ? 'checked' : '') + '><span>' + esc(c.onlyUnread) + '</span></label>' +
          '<div style="display:inline-flex;align-items:center;gap:8px">' +
            '<button type="button" class="notif-link-btn" id="notif-mark-all-read" ' + (counts.unread === 0 ? 'disabled' : '') + '>' + esc(c.allRead) + '</button>' +
            '<button type="button" class="notif-link-btn" id="notif-toggle-batch" ' + (mine.length === 0 ? 'disabled' : '') + '>' + esc(STORE.drawerBatchMode ? c.doneBatch : c.batchManage) + '</button>' +
            '<button type="button" class="notif-link-btn" id="notif-open-clear" style="color:#f87171" ' + (mine.length === 0 ? 'disabled' : '') + '>' + esc(c.clearMenu) + '</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      (STORE.drawerClearConfirm
        ? '<div class="notif-clear-sheet">' +
            '<div>' + esc(c.clearTip) + '</div>' +
            '<div class="notif-clear-btns">' +
              '<button type="button" class="notif-mini-btn" id="notif-clear-cancel">' + esc(c.cancel) + '</button>' +
              '<button type="button" class="notif-mini-btn" id="notif-clear-read" ' + (readCount === 0 ? 'disabled' : '') + '>' + esc(c.clearReadOnly) + ' (' + readCount + ')</button>' +
              '<button type="button" class="notif-mini-btn danger" id="notif-clear-all">' + esc(c.clearAll) + ' (' + mine.length + ')</button>' +
            '</div>' +
          '</div>'
        : '') +
      '<div class="notif-drw-list">' +
        (filtered.length === 0
          ? '<div class="notif-empty">' + esc(c.empty) + '</div>'
          : filtered.map(function (n) {
              const isUrgent = n.priority === 'URGENT';
              const isSel = !!STORE.drawerSelectedIds[n.id];
              return '<div class="notif-item-row">' +
                (STORE.drawerBatchMode
                  ? '<label class="notif-select-box"><input type="checkbox" data-nsel="' + esc(n.id) + '" ' + (isSel ? 'checked' : '') + '></label>'
                  : '') +
                '<div role="button" tabindex="0" class="notif-item ' + (n.isRead ? '' : 'is-unread ') + (isUrgent ? 'is-urgent ' : '') + (STORE.drawerBatchMode && isSel ? 'is-selected' : '') + '" data-nid="' + esc(n.id) + '">' +
                  '<div class="notif-item-top">' +
                    '<span class="notif-item-badges">' + catTag(n) + (!n.isRead ? '<span class="notif-unread-dot" aria-label="unread"></span>' : '') + '</span>' +
                    '<span style="display:inline-flex;align-items:center;gap:6px">' +
                      '<span class="notif-item-time">' + esc(n.createdAt) + '</span>' +
                      (!STORE.drawerBatchMode
                        ? '<button type="button" class="notif-del-icon" data-ndel="' + esc(n.id) + '" title="' + esc(c.deleteOneTitle) + '" aria-label="' + esc(c.deleteOneTitle) + '">✕</button>'
                        : '') +
                    '</span>' +
                  '</div>' +
                  '<div class="notif-item-title">' + esc(pickI18n(n.title, state.lang)) + '</div>' +
                  '<div class="notif-item-body">' + esc(pickI18n(n.body, state.lang)) + '</div>' +
                  '<div class="notif-item-foot">' +
                    '<span class="notif-ref-mono">' + esc(n.refId || n.notifType) + '</span>' +
                    '<span class="notif-cta-inline">' + esc(isUrgent ? c.goHandle : c.goView) + '</span>' +
                  '</div>' +
                '</div>' +
              '</div>';
            }).join('')) +
      '</div>' +
      (STORE.drawerBatchMode
        ? '<div class="notif-batch-bar">' +
            '<label class="notif-toggle-label" style="font-size:12px"><input type="checkbox" id="notif-select-all" ' + (allFilteredSelected ? 'checked' : '') + '><span>' + esc(c.selectAll) + ' (' + selectedIds.length + '/' + filtered.length + ')</span></label>' +
            '<div style="display:inline-flex;gap:6px">' +
              '<button type="button" class="notif-mini-btn primary" id="notif-batch-read" ' + (selectedIds.length === 0 ? 'disabled' : '') + '>' + esc(c.batchReadBtn) + ' (' + selectedIds.length + ')</button>' +
              '<button type="button" class="notif-mini-btn danger" id="notif-batch-del" ' + (selectedIds.length === 0 ? 'disabled' : '') + '>' + esc(c.batchDelBtn) + ' (' + selectedIds.length + ')</button>' +
            '</div>' +
          '</div>'
        : '<div class="notif-drw-foot">' +
            '<span style="font-size:11px;color:var(--ink-muted)">S8.5 异步站内信 · 逻辑软删</span>' +
            '<button type="button" class="notif-link-btn" id="notif-replay-popups">' + esc(c.previewPopups) + ' (' + activePopupsCount + ')</button>' +
          '</div>');

    const closeBtn = drw.querySelector('#notif-drawer-close');
    if (closeBtn) closeBtn.onclick = function () { STORE.drawerClearConfirm = false; setDrawerOpen(false, state, renderApp); };

    drw.querySelectorAll('[data-ncat]').forEach(function (btn) {
      btn.onclick = function () {
        STORE.drawerCategory = btn.getAttribute('data-ncat') || 'ALL';
        STORE.drawerSelectedIds = {};
        renderDrawerBody(state, renderApp);
      };
    });

    const unreadChk = drw.querySelector('#notif-unread-only');
    if (unreadChk) {
      unreadChk.onchange = function () {
        STORE.drawerUnreadOnly = !!unreadChk.checked;
        STORE.drawerSelectedIds = {};
        renderDrawerBody(state, renderApp);
      };
    }

    const markAll = drw.querySelector('#notif-mark-all-read');
    if (markAll) {
      markAll.onclick = function () {
        getMyNotifications().forEach(function (n) { n.isRead = true; });
        syncHeader(state, renderApp);
        renderDrawerBody(state, renderApp);
      };
    }

    const toggleBatch = drw.querySelector('#notif-toggle-batch');
    if (toggleBatch) {
      toggleBatch.onclick = function () {
        STORE.drawerBatchMode = !STORE.drawerBatchMode;
        STORE.drawerSelectedIds = {};
        STORE.drawerClearConfirm = false;
        renderDrawerBody(state, renderApp);
      };
    }

    const openClear = drw.querySelector('#notif-open-clear');
    if (openClear) {
      openClear.onclick = function () {
        STORE.drawerClearConfirm = !STORE.drawerClearConfirm;
        STORE.drawerBatchMode = false;
        STORE.drawerSelectedIds = {};
        renderDrawerBody(state, renderApp);
      };
    }

    const clearCancel = drw.querySelector('#notif-clear-cancel');
    if (clearCancel) clearCancel.onclick = function () { STORE.drawerClearConfirm = false; renderDrawerBody(state, renderApp); };

    const clearReadBtn = drw.querySelector('#notif-clear-read');
    if (clearReadBtn) {
      clearReadBtn.onclick = function () {
        getMyNotifications().forEach(function (n) { if (n.isRead) n.isDeleted = true; });
        STORE.drawerClearConfirm = false;
        syncHeader(state, renderApp);
        renderDrawerBody(state, renderApp);
      };
    }

    const clearAllBtn = drw.querySelector('#notif-clear-all');
    if (clearAllBtn) {
      clearAllBtn.onclick = function () {
        getMyNotifications().forEach(function (n) { n.isDeleted = true; });
        STORE.drawerClearConfirm = false;
        STORE.drawerSelectedIds = {};
        syncHeader(state, renderApp);
        renderDrawerBody(state, renderApp);
      };
    }

    const selAllChk = drw.querySelector('#notif-select-all');
    if (selAllChk) {
      selAllChk.onchange = function () {
        if (selAllChk.checked) {
          filtered.forEach(function (n) { STORE.drawerSelectedIds[n.id] = true; });
        } else {
          STORE.drawerSelectedIds = {};
        }
        renderDrawerBody(state, renderApp);
      };
    }

    drw.querySelectorAll('[data-nsel]').forEach(function (chk) {
      chk.onchange = function () {
        const id = chk.getAttribute('data-nsel');
        if (chk.checked) STORE.drawerSelectedIds[id] = true;
        else delete STORE.drawerSelectedIds[id];
        renderDrawerBody(state, renderApp);
      };
    });

    const batchReadBtn = drw.querySelector('#notif-batch-read');
    if (batchReadBtn) {
      batchReadBtn.onclick = function () {
        selectedIds.forEach(function (id) {
          const item = STORE.notifications.find(function (x) { return x.id === id; });
          if (item) item.isRead = true;
        });
        STORE.drawerSelectedIds = {};
        syncHeader(state, renderApp);
        renderDrawerBody(state, renderApp);
      };
    }

    const batchDelBtn = drw.querySelector('#notif-batch-del');
    if (batchDelBtn) {
      batchDelBtn.onclick = function () {
        selectedIds.forEach(function (id) {
          const item = STORE.notifications.find(function (x) { return x.id === id; });
          if (item) item.isDeleted = true;
        });
        STORE.drawerSelectedIds = {};
        syncHeader(state, renderApp);
        renderDrawerBody(state, renderApp);
      };
    }

    drw.querySelectorAll('[data-ndel]').forEach(function (delBtn) {
      delBtn.onclick = function (ev) {
        ev.stopPropagation();
        const id = delBtn.getAttribute('data-ndel');
        const item = STORE.notifications.find(function (x) { return x.id === id; });
        if (item) item.isDeleted = true;
        syncHeader(state, renderApp);
        renderDrawerBody(state, renderApp);
      };
    });

    const replayBtn = drw.querySelector('#notif-replay-popups');
    if (replayBtn) {
      replayBtn.onclick = function () {
        setDrawerOpen(false, state, renderApp);
        openPopupQueue(state, renderApp, true);
      };
    }

    drw.querySelectorAll('[data-nid]').forEach(function (itemBtn) {
      itemBtn.onclick = function () {
        const nid = itemBtn.getAttribute('data-nid');
        if (STORE.drawerBatchMode) {
          if (STORE.drawerSelectedIds[nid]) delete STORE.drawerSelectedIds[nid];
          else STORE.drawerSelectedIds[nid] = true;
          renderDrawerBody(state, renderApp);
          return;
        }
        const target = STORE.notifications.find(function (x) { return x.id === nid; });
        if (!target) return;
        target.isRead = true;
        syncHeader(state, renderApp);
        setDrawerOpen(false, state, renderApp);
        navigateWhitelistRoute(target.actionRoute, target.actionMeta, state, renderApp);
        if (window.PV_FEEDBACK && window.PV_FEEDBACK.flash) {
          if (target.notifType === 'SHORTAGE_CHOICE_REQUIRED') {
            window.PV_FEEDBACK.flash(state, c.shortageToast.replace('{ref}', target.refId || ''));
          } else if (target.notifType === 'CASHOUT_LEG_FAILED') {
            window.PV_FEEDBACK.flash(state, c.cashoutToast.replace('{ref}', target.refId || ''));
          } else {
            window.PV_FEEDBACK.flash(state, pickI18n(target.title, state.lang));
          }
          renderApp(true);
        }
      };
    });
  }

  function renderActivePopup(state, renderApp) {
    const bd = document.getElementById('player-popup-backdrop');
    if (!bd) return;
    const list = STORE.activePopupQueue || [];
    const idx = STORE.activePopupIndex || 0;
    if (!list.length || idx >= list.length || state.surface === 'admin') {
      bd.classList.add('hidden');
      bd.innerHTML = '';
      return;
    }
    const p = list[idx];
    const c = wc(state.lang);
    const kindLabel = p.popupKind === 'CAMPAIGN_POSTER' ? c.kindPoster : (p.popupKind === 'MAINTENANCE' ? c.kindMaint : c.kindNotice);
    const freqHint = p.displayFrequency === 'DAILY_ONCE' ? c.freqDaily : c.freqOnce;
    const ctaText = pickI18n(p.ctaLabel, state.lang, '');
    const hasNext = idx + 1 < list.length;

    bd.innerHTML =
      '<div class="lp-popup-card" role="dialog" aria-modal="true" aria-label="' + esc(pickI18n(p.title, state.lang)) + '">' +
        (p.imageUrl
          ? '<div class="lp-popup-hero">' +
              '<img src="' + esc(p.imageUrl) + '" alt="">' +
              '<div class="lp-popup-top-badges">' +
                '<span class="lp-popup-kind-pill ' + (p.popupKind === 'MAINTENANCE' ? 'is-maint' : '') + '">' + esc(kindLabel) + ' · ' + (idx + 1) + '/' + list.length + '</span>' +
                '<button type="button" class="lp-popup-close-x" id="lp-popup-x" aria-label="' + esc(c.close) + '">✕</button>' +
              '</div>' +
            '</div>'
          : '<div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px 0">' +
              '<span class="lp-popup-kind-pill ' + (p.popupKind === 'MAINTENANCE' ? 'is-maint' : '') + '">' + esc(kindLabel) + ' · ' + (idx + 1) + '/' + list.length + '</span>' +
              '<button type="button" class="lp-popup-close-x" id="lp-popup-x" aria-label="' + esc(c.close) + '">✕</button>' +
            '</div>') +
        '<div class="lp-popup-body">' +
          '<div class="lp-popup-meta">' +
            '<span>' + esc(p.popupCode) + '</span>' +
            '<span>' + esc(freqHint) + '</span>' +
          '</div>' +
          '<h3 class="lp-popup-title">' + esc(pickI18n(p.title, state.lang)) + '</h3>' +
          '<p class="lp-popup-text">' + esc(pickI18n(p.body, state.lang)) + '</p>' +
          '<div class="lp-popup-actions">' +
            '<button type="button" class="btn-ghost" id="lp-popup-dismiss">' + esc(hasNext ? c.nextNotice : c.gotIt) + '</button>' +
            (p.redirectRoute && ctaText
              ? '<button type="button" class="btn-cobalt" id="lp-popup-cta">' + esc(ctaText) + '</button>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>';

    bd.classList.remove('hidden');

    function dismissCurrent() {
      if (!STORE.dismissedPopupIds[p.id]) {
        STORE.dismissedPopupIds[p.id] = true;
        p.dismissalCount = (p.dismissalCount || 0) + 1;
      }
      STORE.activePopupIndex = idx + 1;
      renderActivePopup(state, renderApp);
    }

    const xBtn = bd.querySelector('#lp-popup-x');
    const disBtn = bd.querySelector('#lp-popup-dismiss');
    const ctaBtn = bd.querySelector('#lp-popup-cta');
    if (xBtn) xBtn.onclick = dismissCurrent;
    if (disBtn) disBtn.onclick = dismissCurrent;
    if (ctaBtn) {
      ctaBtn.onclick = function () {
        if (!STORE.dismissedPopupIds[p.id]) {
          STORE.dismissedPopupIds[p.id] = true;
          p.dismissalCount = (p.dismissalCount || 0) + 1;
        }
        STORE.activePopupQueue = [];
        bd.classList.add('hidden');
        navigateWhitelistRoute(p.redirectRoute, null, state, renderApp);
      };
    }
    bd.onclick = function (ev) {
      if (ev.target === bd) dismissCurrent();
    };
  }

  function openPopupQueue(state, renderApp, ignoreDismissed) {
    const list = getActivePopupsForWeb(state, !!ignoreDismissed);
    if (!list.length) {
      if (ignoreDismissed && window.PV_FEEDBACK && window.PV_FEEDBACK.flash) {
        window.PV_FEEDBACK.flash(state, wc(state.lang).noActivePopup);
        renderApp(true);
      }
      return;
    }
    STORE.activePopupQueue = list;
    STORE.activePopupIndex = 0;
    renderActivePopup(state, renderApp);
  }

  function syncHeader(state, renderApp) {
    const wrap = document.getElementById('header-notif-wrap');
    const btn = document.getElementById('header-notif-btn');
    const badge = document.getElementById('header-notif-badge');
    if (!wrap || !btn || !badge) return;
    const auth = !!state.isAuthenticated;
    wrap.classList.toggle('hidden', !auth);
    if (!auth) {
      setDrawerOpen(false, state, renderApp);
      return;
    }
    const counts = getCounts();
    btn.classList.toggle('has-urgent', counts.urgentUnread > 0);
    badge.classList.toggle('hidden', counts.unread === 0);
    badge.classList.toggle('is-urgent', counts.urgentUnread > 0);
    badge.textContent = counts.unread > 99 ? '99+' : String(counts.unread);

    const drw = document.getElementById('notif-drawer');
    if (drw && drw.classList.contains('open')) {
      renderDrawerBody(state, renderApp);
    }
  }

  function bindGlobal(state, renderApp) {
    const btn = document.getElementById('header-notif-btn');
    const scrim = document.getElementById('notif-drawer-scrim');
    if (btn && !btn._lpNotifBound) {
      btn._lpNotifBound = true;
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const drw = document.getElementById('notif-drawer');
        const isOpen = !!(drw && drw.classList.contains('open'));
        setDrawerOpen(!isOpen, state, renderApp);
      });
    }
    if (scrim && !scrim._lpNotifBound) {
      scrim._lpNotifBound = true;
      scrim.addEventListener('click', function () {
        setDrawerOpen(false, state, renderApp);
      });
    }
  }

  function maybeAutoShowPopups(state, renderApp) {
    if (state.surface !== 'player' || state.view !== 'home') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('popup') === '0' || params.get('modal')) return;
    if (!STORE.autoPopupShownThisBoot) {
      STORE.autoPopupShownThisBoot = true;
      setTimeout(function () {
        if (state.surface === 'player' && state.view === 'home') {
          openPopupQueue(state, renderApp, false);
        }
      }, 320);
    }
  }

  window.PV_PLAYER_NOTIFICATIONS = {
    syncHeader: syncHeader,
    bindGlobal: bindGlobal,
    setDrawerOpen: setDrawerOpen,
    openPopupQueue: openPopupQueue,
    maybeAutoShowPopups: maybeAutoShowPopups,
    getCounts: getCounts
  };

  // =====================================================================
  // PART 2: ADMIN CMS PAGE ("内容管理 CMS -> C 端公告与玩家消息")
  // =====================================================================
  function openAdminDialog(html) {
    const bd = document.getElementById('luka-dialog-backdrop');
    const body = document.getElementById('luka-dialog-body');
    if (!bd || !body) return null;
    body.innerHTML = html;
    bd.classList.remove('hidden');
    return { bd: bd, body: body, close: function () { bd.classList.add('hidden'); } };
  }

  function confirmAction(title, desc, confirmLabel, danger, onConfirm) {
    const dlg = openAdminDialog(
      '<h3>' + esc(title) + '</h3>' +
      '<p style="color:#475569;font-size:13px;line-height:1.55;margin:10px 0 18px">' + esc(desc) + '</p>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px">' +
        '<button type="button" class="luka-btn" id="pn-cfm-cancel">取消</button>' +
        '<button type="button" class="luka-btn ' + (danger ? 'danger' : 'primary') + '" id="pn-cfm-ok">' + esc(confirmLabel) + '</button>' +
      '</div>'
    );
    if (!dlg) return;
    dlg.body.querySelector('#pn-cfm-cancel').onclick = dlg.close;
    dlg.body.querySelector('#pn-cfm-ok').onclick = function () {
      dlg.close();
      onConfirm();
    };
  }

  function openPopupEditorModal(existing, state, rerenderAdmin) {
    const isEdit = !!existing;
    const draft = existing
      ? JSON.parse(JSON.stringify(existing))
      : {
          id: 'POP-' + (++STORE.nextSeq),
          popupCode: 'POP-TH-20261224-0' + (STORE.popups.length + 1),
          siteCode: state.adminScope || 'TH',
          popupKind: 'ANNOUNCEMENT',
          targetScope: 'ALL_USERS',
          targetUids: [],
          displayFrequency: 'ONCE',
          priority: 15,
          startsAtLocal: '2026-12-24 00:00',
          endsAtLocal: '2026-12-31 23:59',
          status: 'DRAFT',
          syncToInbox: true,
          imageUrl: '',
          redirectRoute: '/packs',
          dismissalCount: 0,
          title: { 'zh-Hans': '', 'zh-Hant': '', en: '', th: '' },
          body: { 'zh-Hans': '', 'zh-Hant': '', en: '', th: '' },
          ctaLabel: { 'zh-Hans': '立即查看', 'zh-Hant': '立即查看', en: 'View Now', th: 'ดูเลย' }
        };
    let activeLang = 'zh-Hans';

    function renderModal() {
      const dlg = openAdminDialog(
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px">' +
          '<h3 style="margin:0">' + (isEdit ? '编辑 C 端公告弹窗 · ' + esc(draft.popupCode) : '新建 C 端公告弹窗（草稿）') + '</h3>' +
          '<button type="button" class="luka-btn" id="pn-ed-close">关闭</button>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1.25fr 0.95fr;gap:14px;align-items:start">' +
          '<div style="display:flex;flex-direction:column;gap:10px">' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
              '<label class="luka-field"><span>弹窗类型</span><select id="pn-ed-kind" class="luka-input">' +
                '<option value="ANNOUNCEMENT" ' + (draft.popupKind === 'ANNOUNCEMENT' ? 'selected' : '') + '>文字/图文公告</option>' +
                '<option value="CAMPAIGN_POSTER" ' + (draft.popupKind === 'CAMPAIGN_POSTER' ? 'selected' : '') + '>活动海报弹窗</option>' +
                '<option value="MAINTENANCE" ' + (draft.popupKind === 'MAINTENANCE' ? 'selected' : '') + '>维护与截单提醒</option>' +
              '</select></label>' +
              '<label class="luka-field"><span>弹出频次</span><select id="pn-ed-freq" class="luka-input">' +
                '<option value="ONCE" ' + (draft.displayFrequency === 'ONCE' ? 'selected' : '') + '>关闭一次不再弹出</option>' +
                '<option value="DAILY_ONCE" ' + (draft.displayFrequency === 'DAILY_ONCE' ? 'selected' : '') + '>按泰国自然日每天弹一次</option>' +
              '</select></label>' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
              '<label class="luka-field"><span>受众范围</span><select id="pn-ed-scope" class="luka-input">' +
                '<option value="ALL_USERS" ' + (draft.targetScope === 'ALL_USERS' ? 'selected' : '') + '>全站玩家（含游客）</option>' +
                '<option value="LOGGED_IN" ' + (draft.targetScope === 'LOGGED_IN' ? 'selected' : '') + '>仅已登录玩家</option>' +
                '<option value="TARGETED" ' + (draft.targetScope === 'TARGETED' ? 'selected' : '') + '>指定玩家编号白名单</option>' +
              '</select></label>' +
              '<label class="luka-field"><span>展示优先级（越小越先）</span><input id="pn-ed-prio" type="number" class="luka-input" value="' + esc(draft.priority) + '"></label>' +
            '</div>' +
            (draft.targetScope === 'TARGETED'
              ? '<label class="luka-field"><span>目标玩家编号（逗号或换行分隔，严禁邮箱/姓名）</span>' +
                  '<textarea id="pn-ed-uids" class="luka-input" rows="2" placeholder="如：USR-7F3A91, USR-8B2C44">' + esc((draft.targetUids || []).join(', ')) + '</textarea>' +
                  '<span style="font-size:11px;color:#64748b">可选演示编号：USR-7F3A91（当前前台玩家）、USR-8B2C44、USR-9D1E05</span>' +
                '</label>'
              : '') +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
              '<label class="luka-field"><span>开始时间（泰国本地 UTC+7）</span><input id="pn-ed-start" type="text" class="luka-input" value="' + esc(draft.startsAtLocal) + '"></label>' +
              '<label class="luka-field"><span>结束时间（泰国本地 UTC+7）</span><input id="pn-ed-end" type="text" class="luka-input" value="' + esc(draft.endsAtLocal) + '"></label>' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
              '<label class="luka-field"><span>海报素材（可选）</span><select id="pn-ed-img" class="luka-input">' +
                POSTER_PRESETS.map(function (im) {
                  return '<option value="' + esc(im.value) + '" ' + (draft.imageUrl === im.value ? 'selected' : '') + '>' + esc(im.label) + '</option>';
                }).join('') +
              '</select></label>' +
              '<label class="luka-field"><span>CTA 站内白名单跳转</span><select id="pn-ed-route" class="luka-input">' +
                WHITELIST_ROUTES.map(function (rt) {
                  return '<option value="' + esc(rt.value) + '" ' + (draft.redirectRoute === rt.value ? 'selected' : '') + '>' + esc(rt.label) + '</option>';
                }).join('') +
              '</select></label>' +
            '</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px">' +
              '<div class="luka-pn-lang-tabs">' +
                [['zh-Hans', '简中'], ['zh-Hant', '繁中'], ['en', 'EN'], ['th', 'ไทย']].map(function (lg) {
                  const filled = !!(draft.title[lg[0]] && draft.body[lg[0]]);
                  return '<button type="button" class="luka-pn-lang-tab ' + (activeLang === lg[0] ? 'active' : '') + '" data-edlang="' + lg[0] + '">' + lg[1] + (filled ? ' ✓' : ' ·') + '</button>';
                }).join('') +
              '</div>' +
              '<button type="button" class="luka-btn" id="pn-ed-autofill" style="font-size:12px;padding:4px 8px">一键补齐四语示例</button>' +
            '</div>' +
            '<label class="luka-field"><span>标题（' + activeLang + '）</span><input id="pn-ed-title" class="luka-input" value="' + esc(draft.title[activeLang] || '') + '" placeholder="请输入该语言公告标题"></label>' +
            '<label class="luka-field"><span>正文（' + activeLang + '，纯文本禁脚本）</span><textarea id="pn-ed-body" class="luka-input" rows="3" placeholder="请输入公告内容">' + esc(draft.body[activeLang] || '') + '</textarea></label>' +
            '<label class="luka-field"><span>按钮文案（' + activeLang + '，可选）</span><input id="pn-ed-cta" class="luka-input" value="' + esc(draft.ctaLabel[activeLang] || '') + '"></label>' +
            '<label style="display:inline-flex;align-items:center;gap:8px;font-size:12px;color:#0f172a;cursor:pointer">' +
              '<input type="checkbox" id="pn-ed-sync-inbox" ' + (draft.syncToInbox ? 'checked' : '') + '>' +
              '<span><strong>发布时同步推送 1 条站内信到玩家铃铛</strong>（防玩家误关弹窗后找不回）</span>' +
            '</label>' +
            '<div id="pn-ed-err" style="color:#dc2626;font-size:12px;min-height:16px"></div>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            '<div style="font-size:12px;font-weight:700;color:#475569">C 端效果实时预览（' + activeLang + '）</div>' +
            '<div class="luka-pn-preview-card">' +
              (draft.imageUrl ? '<img src="' + esc(draft.imageUrl) + '" alt="">' : '') +
              '<div style="padding:14px">' +
                '<div style="font-size:11px;color:#94a3b8;margin-bottom:6px">' + esc(draft.popupCode) + ' · ' + (draft.displayFrequency === 'DAILY_ONCE' ? '每日一次' : '仅弹一次') + '</div>' +
                '<div style="font-size:15px;font-weight:800;margin-bottom:6px">' + esc(draft.title[activeLang] || '（待填写标题）') + '</div>' +
                '<div style="font-size:12px;color:#cbd5e1;line-height:1.5;min-height:46px">' + esc(draft.body[activeLang] || '（待填写正文内容）') + '</div>' +
                '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">' +
                  '<span style="font-size:12px;padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);color:#cbd5e1">我知道了</span>' +
                  (draft.redirectRoute ? '<span style="font-size:12px;padding:5px 12px;border-radius:8px;background:#2563eb;color:#fff;font-weight:700">' + esc(draft.ctaLabel[activeLang] || '立即查看') + '</span>' : '') +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div style="font-size:12px;color:#64748b;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;line-height:1.5">' +
              '发布门禁说明：保存为草稿可先填单语；点击「立即发布」时系统会强校验泰国站全部 4 种启用语种（泰/英/简/繁）均已填齐，且定向玩家编号均合法存在。' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid #e2e8f0">' +
          '<button type="button" class="luka-btn" id="pn-ed-save-draft">保存草稿</button>' +
          '<button type="button" class="luka-btn primary" id="pn-ed-save-pub">保存并发布到 C 端</button>' +
        '</div>'
      );
      if (!dlg) return;

      function pullInputs() {
        draft.popupKind = dlg.body.querySelector('#pn-ed-kind').value;
        draft.displayFrequency = dlg.body.querySelector('#pn-ed-freq').value;
        draft.targetScope = dlg.body.querySelector('#pn-ed-scope').value;
        draft.priority = parseInt(dlg.body.querySelector('#pn-ed-prio').value || '100', 10) || 100;
        draft.startsAtLocal = dlg.body.querySelector('#pn-ed-start').value.trim();
        draft.endsAtLocal = dlg.body.querySelector('#pn-ed-end').value.trim();
        draft.imageUrl = dlg.body.querySelector('#pn-ed-img').value;
        draft.redirectRoute = dlg.body.querySelector('#pn-ed-route').value;
        draft.title[activeLang] = dlg.body.querySelector('#pn-ed-title').value.trim();
        draft.body[activeLang] = dlg.body.querySelector('#pn-ed-body').value.trim();
        draft.ctaLabel[activeLang] = dlg.body.querySelector('#pn-ed-cta').value.trim();
        const syncEl = dlg.body.querySelector('#pn-ed-sync-inbox');
        draft.syncToInbox = !!(syncEl && syncEl.checked);
        const uidsEl = dlg.body.querySelector('#pn-ed-uids');
        if (uidsEl) {
          draft.targetUids = uidsEl.value.split(/[\s,，]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
        }
      }

      dlg.body.querySelector('#pn-ed-close').onclick = dlg.close;
      dlg.body.querySelector('#pn-ed-scope').onchange = function () { pullInputs(); renderModal(); };
      dlg.body.querySelector('#pn-ed-img').onchange = function () { pullInputs(); renderModal(); };
      dlg.body.querySelector('#pn-ed-route').onchange = function () { pullInputs(); renderModal(); };
      dlg.body.querySelector('#pn-ed-freq').onchange = function () { pullInputs(); renderModal(); };
      dlg.body.querySelectorAll('[data-edlang]').forEach(function (tb) {
        tb.onclick = function () {
          pullInputs();
          activeLang = tb.getAttribute('data-edlang');
          renderModal();
        };
      });
      dlg.body.querySelector('#pn-ed-autofill').onclick = function () {
        pullInputs();
        const baseT = draft.title['zh-Hans'] || '圣诞限时双倍返佣与免运费活动开启';
        const baseB = draft.body['zh-Hans'] || '活动期间完成单笔实付开包即赠 1 张 ฿55 免运费券，欢迎前往大厅参与！';
        draft.title = {
          'zh-Hans': baseT,
          'zh-Hant': draft.title['zh-Hant'] || baseT,
          en: draft.title.en || 'Holiday Bonus Event & Free Shipping Voucher Live',
          th: draft.title.th || 'กิจกรรมโบนัสพิเศษพร้อมคูปองส่งฟรีเปิดให้บริการแล้ว!'
        };
        draft.body = {
          'zh-Hans': baseB,
          'zh-Hant': draft.body['zh-Hant'] || baseB,
          en: draft.body.en || 'Complete a paid pull during the event window to unlock a ฿55 shipping voucher.',
          th: draft.body.th || 'เปิดแพ็คในช่วงกิจกรรมเพื่อรับคูปองส่วนลดค่าจัดส่ง ฿55 ทันที'
        };
        renderModal();
      };

      function commit(publishNow) {
        pullInputs();
        const errEl = dlg.body.querySelector('#pn-ed-err');
        if (!draft.startsAtLocal || !draft.endsAtLocal || draft.endsAtLocal <= draft.startsAtLocal) {
          errEl.textContent = '结束时间必须晚于开始时间。';
          return;
        }
        if (draft.targetScope === 'TARGETED') {
          if (!draft.targetUids.length) {
            errEl.textContent = '定向弹窗至少需要填写 1 个有效玩家编号（如 USR-7F3A91）。';
            return;
          }
          const knownSet = KNOWN_DEMO_USERS.map(function (u) { return u.uid; });
          const invalid = draft.targetUids.filter(function (u) { return knownSet.indexOf(u) < 0; });
          if (invalid.length) {
            errEl.textContent = '发现不存在的玩家编号：' + invalid.join(', ') + '（已拦截提交）。';
            return;
          }
        }
        if (publishNow) {
          const missing = ['en', 'th', 'zh-Hans', 'zh-Hant'].filter(function (lg) {
            return !draft.title[lg] || !draft.body[lg];
          });
          if (missing.length) {
            errEl.textContent = '发布校验未通过：缺少已启用语种文案（' + missing.join(' / ') + '），可点「一键补齐四语示例」。';
            return;
          }
        } else if (!draft.title['zh-Hans'] && !draft.title.en) {
          errEl.textContent = '草稿至少需填写中文或英文标题。';
          return;
        }

        function saveRecord() {
          draft.status = publishNow ? 'PUBLISHED' : (isEdit ? draft.status : 'DRAFT');
          const idx = STORE.popups.findIndex(function (x) { return x.id === draft.id; });
          if (idx >= 0) STORE.popups[idx] = draft;
          else STORE.popups.unshift(draft);
          if (publishNow) delete STORE.dismissedPopupIds[draft.id];
          if (publishNow && draft.syncToInbox) {
            const batchId = 'MB-' + (++STORE.nextSeq);
            const scope = draft.targetScope === 'TARGETED' ? 'BATCH_UIDS' : 'ALL_SITE_USERS';
            const shouldDropToDemo = scope === 'ALL_SITE_USERS' || (draft.targetUids || []).indexOf('USR-7F3A91') >= 0;
            if (shouldDropToDemo) {
              STORE.notifications.unshift({
                id: 'UN-' + (++STORE.nextSeq),
                siteCode: draft.siteCode || 'TH',
                userUid: 'USR-7F3A91',
                category: 'SYSTEM',
                notifType: 'SYSTEM_ANNOUNCEMENT',
                priority: draft.popupKind === 'MAINTENANCE' ? 'URGENT' : 'NORMAL',
                isRead: false,
                refType: 'POPUP',
                refId: draft.popupCode,
                actionRoute: draft.redirectRoute || '/packs',
                createdAt: '刚刚',
                title: Object.assign({}, draft.title),
                body: Object.assign({}, draft.body)
              });
            }
            STORE.manualBatches.unshift({
              id: batchId,
              sentAt: formatNowBkk(),
              operator: '管理员-A (op:10001)',
              sendScope: scope,
              category: 'SYSTEM',
              priority: draft.popupKind === 'MAINTENANCE' ? 'URGENT' : 'NORMAL',
              recipientCount: scope === 'ALL_SITE_USERS' ? 1842 : (draft.targetUids || []).length,
              deliveredCount: scope === 'ALL_SITE_USERS' ? 1842 : (draft.targetUids || []).length,
              status: 'COMPLETED',
              targetPreview: scope === 'ALL_SITE_USERS' ? '关联弹窗同步 · 泰国站全站玩家' : (draft.targetUids || []).join(', '),
              titleZh: '【弹窗同步】' + (draft.title['zh-Hans'] || draft.title.en),
              route: draft.redirectRoute || '/packs'
            });
          }
          STORE.adminToast = publishNow
            ? '弹窗 ' + draft.popupCode + ' 已发布生效' + (draft.syncToInbox ? '并同步下发站内信' : '') + '！切回消费端前台即可验证。'
            : '草稿 ' + draft.popupCode + ' 已保存。';
          dlg.close();
          rerenderAdmin();
        }

        if (publishNow) {
          confirmAction(
            '确认发布 C 端公告弹窗？',
            '弹窗「' + draft.popupCode + '」将立即按配置范围（' + draft.targetScope + '）对泰国站 C 端玩家生效。',
            '确认发布',
            false,
            saveRecord
          );
        } else {
          saveRecord();
        }
      }

      dlg.body.querySelector('#pn-ed-save-draft').onclick = function () { commit(false); };
      dlg.body.querySelector('#pn-ed-save-pub').onclick = function () { commit(true); };
    }

    renderModal();
  }

  function openSendInboxModal(state, rerenderAdmin) {
    const form = {
      sendScope: 'SINGLE',
      singleUid: 'USR-7F3A91',
      batchUidsText: 'USR-7F3A91, USR-8B2C44',
      category: 'SYSTEM',
      priority: 'NORMAL',
      route: '/rewards',
      activeLang: 'zh-Hans',
      title: {
        'zh-Hans': '活动上线提醒：年末限时双倍返佣与免运费活动开启',
        'zh-Hant': '活動上線提醒：年末限時雙倍返傭與免運費活動開啟',
        en: 'Campaign Live: Year-End Double Rebate & Free Shipping',
        th: 'กิจกรรมใหม่เปิดแล้ว: โบนัสแนะนำเพื่อน 2 เท่าพร้อมคูปองส่งฟรี'
      },
      body: {
        'zh-Hans': '活动期间完成实付开包即享专属免运费券与加赠福利，点击即可直达参与（即使关闭过活动弹窗也可在此回看）。',
        'zh-Hant': '活動期間完成實付開包即享專屬免運費券與加贈福利，點擊即可直達參與（即使關閉過活動彈窗也可在此回看）。',
        en: 'Complete a paid pull during the event to earn a free shipping voucher and bonus rewards. Tap to open.',
        th: 'เปิดแพ็คในช่วงกิจกรรมเพื่อรับคูปองส่งฟรีและโบนัสพิเศษ กดเพื่อเข้าร่วมได้ทันที'
      }
    };

    function renderSendModal() {
      const dlg = openAdminDialog(
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">' +
          '<h3 style="margin:0">主动发送 C 端玩家站内信（单人 / 批量 / 全站群发）</h3>' +
          '<button type="button" class="luka-btn" id="pn-send-close">关闭</button>' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:10px">' +
          '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">' +
            '<label class="luka-field"><span>发送范围</span><select id="pn-send-scope" class="luka-input">' +
              '<option value="SINGLE" ' + (form.sendScope === 'SINGLE' ? 'selected' : '') + '>单人定向发送</option>' +
              '<option value="BATCH_UIDS" ' + (form.sendScope === 'BATCH_UIDS' ? 'selected' : '') + '>批量指定玩家（<=200人）</option>' +
              '<option value="ALL_SITE_USERS" ' + (form.sendScope === 'ALL_SITE_USERS' ? 'selected' : '') + '>全站群发广播（异步分片）</option>' +
            '</select></label>' +
            '<label class="luka-field"><span>消息分类</span><select id="pn-send-cat" class="luka-input">' +
              '<option value="SYSTEM" ' + (form.category === 'SYSTEM' ? 'selected' : '') + '>系统/活动公告</option>' +
              '<option value="REWARD" ' + (form.category === 'REWARD' ? 'selected' : '') + '>福利与补偿</option>' +
              '<option value="ACTION_REQUIRED" ' + (form.category === 'ACTION_REQUIRED' ? 'selected' : '') + '>待办操作</option>' +
            '</select></label>' +
            '<label class="luka-field"><span>提醒级别</span><select id="pn-send-prio" class="luka-input">' +
              '<option value="NORMAL" ' + (form.priority === 'NORMAL' ? 'selected' : '') + '>常规提醒</option>' +
              '<option value="URGENT" ' + (form.priority === 'URGENT' ? 'selected' : '') + '>强提醒（红点脉冲）</option>' +
            '</select></label>' +
          '</div>' +
          (form.sendScope === 'SINGLE'
            ? '<label class="luka-field"><span>目标玩家编号（仅认 public_uid，严禁邮箱/姓名）</span>' +
                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
                  '<input id="pn-send-single-uid" class="luka-input" value="' + esc(form.singleUid) + '" placeholder="如 USR-7F3A91">' +
                  '<select id="pn-send-quick-uid" class="luka-input">' +
                    KNOWN_DEMO_USERS.map(function (u) {
                      return '<option value="' + esc(u.uid) + '" ' + (form.singleUid === u.uid ? 'selected' : '') + '>' + esc(u.uid + ' · ' + u.label) + '</option>';
                    }).join('') +
                  '</select>' +
                '</div>' +
              '</label>'
            : (form.sendScope === 'BATCH_UIDS'
              ? '<label class="luka-field"><span>批量玩家编号（逗号或换行分隔，上限 200 人）</span>' +
                  '<textarea id="pn-send-uids" class="luka-input" rows="2">' + esc(form.batchUidsText) + '</textarea>' +
                  '<span style="font-size:11px;color:#64748b">可选演示编号：USR-7F3A91（当前前台玩家）、USR-8B2C44、USR-9D1E05、USR-6A4F18</span>' +
                '</label>'
              : '<div style="padding:10px 12px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-size:12px;line-height:1.5">' +
                  '<strong>全站群发广播模式（泰国站 · 预计 1,842 名活跃玩家）：</strong> 提交后先落发信批次台账，再经异步事件总线按 500 人/批幂等扇出，不锁库不阻塞线上开包与交易；适合活动上新、全站维护与配合弹窗同步触达。' +
                '</div>')) +
          '<label class="luka-field"><span>点击跳转站内白名单路由</span><select id="pn-send-route" class="luka-input">' +
            WHITELIST_ROUTES.map(function (rt) {
              return '<option value="' + esc(rt.value) + '" ' + (form.route === rt.value ? 'selected' : '') + '>' + esc(rt.label) + '</option>';
            }).join('') +
          '</select></label>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<div class="luka-pn-lang-tabs">' +
              [['zh-Hans', '简中'], ['zh-Hant', '繁中'], ['en', 'EN'], ['th', 'ไทย']].map(function (lg) {
                const ok = !!(form.title[lg[0]] && form.body[lg[0]]);
                return '<button type="button" class="luka-pn-lang-tab ' + (form.activeLang === lg[0] ? 'active' : '') + '" data-sendlang="' + lg[0] + '">' + lg[1] + (ok ? ' ✓' : ' ·') + '</button>';
              }).join('') +
            '</div>' +
            '<span style="font-size:11px;color:#64748b">四语文案齐全才允许发送</span>' +
          '</div>' +
          '<label class="luka-field"><span>标题（' + form.activeLang + '）</span><input id="pn-send-title" class="luka-input" value="' + esc(form.title[form.activeLang] || '') + '"></label>' +
          '<label class="luka-field"><span>正文（' + form.activeLang + '，严禁包含任何玩家敏感信息）</span><textarea id="pn-send-body" class="luka-input" rows="3">' + esc(form.body[form.activeLang] || '') + '</textarea></label>' +
          '<div id="pn-send-err" style="color:#dc2626;font-size:12px;min-height:16px"></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">' +
          '<button type="button" class="luka-btn" id="pn-send-cancel">取消</button>' +
          '<button type="button" class="luka-btn primary" id="pn-send-submit">确认发送并写审计日志</button>' +
        '</div>'
      );
      if (!dlg) return;

      function pullForm() {
        form.sendScope = dlg.body.querySelector('#pn-send-scope').value;
        form.category = dlg.body.querySelector('#pn-send-cat').value;
        form.priority = dlg.body.querySelector('#pn-send-prio').value;
        form.route = dlg.body.querySelector('#pn-send-route').value;
        form.title[form.activeLang] = dlg.body.querySelector('#pn-send-title').value.trim();
        form.body[form.activeLang] = dlg.body.querySelector('#pn-send-body').value.trim();
        const su = dlg.body.querySelector('#pn-send-single-uid');
        if (su) form.singleUid = su.value.trim().toUpperCase();
        const bu = dlg.body.querySelector('#pn-send-uids');
        if (bu) form.batchUidsText = bu.value;
      }

      dlg.body.querySelector('#pn-send-close').onclick = dlg.close;
      dlg.body.querySelector('#pn-send-cancel').onclick = dlg.close;
      dlg.body.querySelector('#pn-send-scope').onchange = function () { pullForm(); renderSendModal(); };
      const qSel = dlg.body.querySelector('#pn-send-quick-uid');
      if (qSel) {
        qSel.onchange = function () {
          pullForm();
          form.singleUid = qSel.value;
          renderSendModal();
        };
      }
      dlg.body.querySelectorAll('[data-sendlang]').forEach(function (tb) {
        tb.onclick = function () {
          pullForm();
          form.activeLang = tb.getAttribute('data-sendlang');
          renderSendModal();
        };
      });

      dlg.body.querySelector('#pn-send-submit').onclick = function () {
        pullForm();
        const errEl = dlg.body.querySelector('#pn-send-err');
        const knownSet = KNOWN_DEMO_USERS.map(function (u) { return u.uid; });
        const missingLangs = ['en', 'th', 'zh-Hans', 'zh-Hant'].filter(function (lg) { return !form.title[lg] || !form.body[lg]; });
        if (missingLangs.length) {
          errEl.textContent = '请补齐全部四语文案（缺少：' + missingLangs.join(' / ') + '）。';
          return;
        }

        let targetUids = [];
        let recipientCount = 0;
        let previewLabel = '';
        if (form.sendScope === 'SINGLE') {
          if (!form.singleUid || knownSet.indexOf(form.singleUid) < 0) {
            errEl.textContent = '目标玩家编号不存在：' + (form.singleUid || '空');
            return;
          }
          targetUids = [form.singleUid];
          recipientCount = 1;
          previewLabel = form.singleUid;
        } else if (form.sendScope === 'BATCH_UIDS') {
          targetUids = Array.from(new Set(form.batchUidsText.split(/[\s,，]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean)));
          if (!targetUids.length) { errEl.textContent = '请至少填写 1 个玩家编号。'; return; }
          if (targetUids.length > 200) { errEl.textContent = '单次批量发送上限 200 人，如需全站触达请切换「全站群发广播」。'; return; }
          const bad = targetUids.filter(function (u) { return knownSet.indexOf(u) < 0; });
          if (bad.length) { errEl.textContent = '无效的玩家编号：' + bad.join(', '); return; }
          recipientCount = targetUids.length;
          previewLabel = targetUids.join(', ');
        } else {
          recipientCount = 1842;
          previewLabel = '泰国站全站活跃玩家（异步分片扇出）';
        }

        const scopeDesc = form.sendScope === 'ALL_SITE_USERS'
          ? '全站群发广播（预计 ' + recipientCount + ' 人，异步分片送达）'
          : (form.sendScope === 'SINGLE' ? '单人发送（' + previewLabel + '）' : '批量发送（' + recipientCount + ' 人：' + previewLabel + '）');

        confirmAction(
          '确认主动下发玩家站内信？',
          '发送范围：' + scopeDesc + '；标题「' + form.title['zh-Hans'] + '」。提交后将写入后台审计日志。',
          '确认发送',
          form.sendScope === 'ALL_SITE_USERS',
          function () {
            const batchId = 'MB-' + (++STORE.nextSeq);
            const deliverToDemo = form.sendScope === 'ALL_SITE_USERS' || targetUids.indexOf('USR-7F3A91') >= 0;
            if (deliverToDemo) {
              STORE.notifications.unshift({
                id: 'UN-' + (++STORE.nextSeq),
                siteCode: state.adminScope || 'TH',
                userUid: 'USR-7F3A91',
                category: form.category,
                notifType: 'SYSTEM_ANNOUNCEMENT',
                priority: form.priority,
                isRead: false,
                refType: 'BATCH',
                refId: batchId,
                actionRoute: form.route || '/packs',
                createdAt: '刚刚',
                title: Object.assign({}, form.title),
                body: Object.assign({}, form.body)
              });
            }
            STORE.manualBatches.unshift({
              id: batchId,
              sentAt: formatNowBkk(),
              operator: '管理员-A (op:10001)',
              sendScope: form.sendScope,
              category: form.category,
              priority: form.priority,
              recipientCount: recipientCount,
              deliveredCount: recipientCount,
              status: 'COMPLETED',
              targetPreview: previewLabel,
              titleZh: form.title['zh-Hans'],
              route: form.route || '/packs'
            });
            STORE.adminToast = '批次 ' + batchId + ' 发送成功（' + scopeDesc + '）！点左下角「返回消费端前台」即可看到顶部铃铛未读 +1。';
            rerenderAdmin();
          }
        );
      };
    }

    renderSendModal();
  }

  function renderAdminPage(state) {
    const tab = STORE.adminTab || 'popups';
    const pubCount = STORE.popups.filter(function (p) { return p.status === 'PUBLISHED'; }).length;
    const draftCount = STORE.popups.filter(function (p) { return p.status === 'DRAFT'; }).length;
    const totalDismiss = STORE.popups.reduce(function (s, p) { return s + (p.dismissalCount || 0); }, 0);
    const playerCounts = getCounts();

    const filteredPopups = STORE.popups.filter(function (p) {
      if (STORE.adminStatusFilter !== 'ALL' && p.status !== STORE.adminStatusFilter) return false;
      if (STORE.adminKindFilter !== 'ALL' && p.popupKind !== STORE.adminKindFilter) return false;
      return true;
    });

    function scopeBadge(p) {
      if (p.targetScope === 'ALL_USERS') return '<span class="l-badge blue">全站含游客</span>';
      if (p.targetScope === 'LOGGED_IN') return '<span class="l-badge gray">仅登录玩家</span>';
      return '<span class="l-badge amber">定向 ' + (p.targetUids || []).length + ' 人</span>';
    }

    function statusBadge(st) {
      if (st === 'PUBLISHED') return '<span class="l-badge green">已发布</span>';
      if (st === 'DRAFT') return '<span class="l-badge amber">草稿</span>';
      return '<span class="l-badge gray">已下架</span>';
    }

    function kindLabel(k) {
      if (k === 'CAMPAIGN_POSTER') return '活动海报';
      if (k === 'MAINTENANCE') return '维护提醒';
      return '图文公告';
    }

    let bodyHtml = '';
    if (tab === 'popups') {
      bodyHtml =
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<select id="pn-adm-st-filter" class="luka-scope-select">' +
              '<option value="ALL" ' + (STORE.adminStatusFilter === 'ALL' ? 'selected' : '') + '>全部状态</option>' +
              '<option value="PUBLISHED" ' + (STORE.adminStatusFilter === 'PUBLISHED' ? 'selected' : '') + '>已发布</option>' +
              '<option value="DRAFT" ' + (STORE.adminStatusFilter === 'DRAFT' ? 'selected' : '') + '>草稿</option>' +
              '<option value="ARCHIVED" ' + (STORE.adminStatusFilter === 'ARCHIVED' ? 'selected' : '') + '>已下架</option>' +
            '</select>' +
            '<select id="pn-adm-kind-filter" class="luka-scope-select">' +
              '<option value="ALL" ' + (STORE.adminKindFilter === 'ALL' ? 'selected' : '') + '>全部类型</option>' +
              '<option value="CAMPAIGN_POSTER" ' + (STORE.adminKindFilter === 'CAMPAIGN_POSTER' ? 'selected' : '') + '>活动海报</option>' +
              '<option value="ANNOUNCEMENT" ' + (STORE.adminKindFilter === 'ANNOUNCEMENT' ? 'selected' : '') + '>图文公告</option>' +
              '<option value="MAINTENANCE" ' + (STORE.adminKindFilter === 'MAINTENANCE' ? 'selected' : '') + '>维护提醒</option>' +
            '</select>' +
          '</div>' +
          '<button type="button" class="luka-btn primary" id="pn-adm-new-popup">+ 新建公告弹窗</button>' +
        '</div>' +
        '<div class="luka-table-wrap"><table class="luka-table"><thead><tr>' +
          '<th>弹窗编号与标题</th><th>类型</th><th>受众与频次</th><th>泰国本地生效时间窗</th><th>已确认关闭</th><th>状态</th><th style="text-align:right">操作</th>' +
        '</tr></thead><tbody>' +
        filteredPopups.map(function (p) {
          return '<tr>' +
            '<td><div style="font-weight:700">' + esc(p.title['zh-Hans'] || p.title.en) + '</div>' +
              '<div class="mono" style="font-size:11px;color:#64748b">' + esc(p.popupCode) + (p.redirectRoute ? ' · 跳转 ' + esc(p.redirectRoute) : '') + '</div></td>' +
            '<td>' + esc(kindLabel(p.popupKind)) + '</td>' +
            '<td>' + scopeBadge(p) + '<div style="font-size:11px;color:#64748b;margin-top:3px">' + (p.displayFrequency === 'DAILY_ONCE' ? '按站点日每天 1 次' : '关闭一次不再弹') + '</div></td>' +
            '<td class="mono" style="font-size:12px">' + esc(p.startsAtLocal) + '<br>→ ' + esc(p.endsAtLocal) + '</td>' +
            '<td class="num">' + esc(p.dismissalCount || 0) + ' 人</td>' +
            '<td>' + statusBadge(p.status) + '</td>' +
            '<td style="text-align:right;white-space:nowrap">' +
              '<button type="button" class="luka-btn" data-pn-edit="' + esc(p.id) + '" style="margin-right:6px">编辑</button>' +
              (p.status === 'PUBLISHED'
                ? '<button type="button" class="luka-btn danger" data-pn-archive="' + esc(p.id) + '">下架</button>'
                : '<button type="button" class="luka-btn primary" data-pn-publish="' + esc(p.id) + '">发布</button>') +
            '</td>' +
          '</tr>';
        }).join('') +
        '</tbody></table></div>';
    } else if (tab === 'manual') {
      function sendScopeBadge(sc) {
        if (sc === 'ALL_SITE_USERS') return '<span class="l-badge blue">全站广播</span>';
        if (sc === 'SINGLE') return '<span class="l-badge green">单人定向</span>';
        return '<span class="l-badge amber">批量指定</span>';
      }
      bodyHtml =
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
          '<div style="font-size:13px;color:#475569">主动向 <strong>单人 / 批量指定玩家（<=200 人） / 全站玩家广播</strong> 下发四语站内信（如活动上线通知、维护补偿、弹窗同步留存），全过程零明文个人信息并写审计日志。</div>' +
          '<button type="button" class="luka-btn primary" id="pn-adm-send-manual">+ 主动发送站内信</button>' +
        '</div>' +
        '<div class="luka-table-wrap"><table class="luka-table"><thead><tr>' +
          '<th>批次号</th><th>发送时间（泰国）</th><th>操作人</th><th>发送方式 / 级别</th><th>送达进度与目标</th><th>消息标题与跳转</th>' +
        '</tr></thead><tbody>' +
        STORE.manualBatches.map(function (b) {
          return '<tr>' +
            '<td class="mono">' + esc(b.id) + '</td>' +
            '<td class="mono">' + esc(b.sentAt) + '</td>' +
            '<td>' + esc(b.operator) + '</td>' +
            '<td>' + sendScopeBadge(b.sendScope) + ' <span class="l-badge ' + (b.priority === 'URGENT' ? 'red' : 'gray') + '">' + esc(b.priority === 'URGENT' ? '强提醒' : '常规') + '</span></td>' +
            '<td><strong>' + esc(b.deliveredCount || b.recipientCount) + ' / ' + esc(b.recipientCount) + ' 人</strong> · <span style="color:#16a34a;font-size:11px">已完成</span><div class="mono" style="font-size:11px;color:#64748b">' + esc(b.targetPreview) + '</div></td>' +
            '<td>' + esc(b.titleZh) + '<div class="mono" style="font-size:11px;color:#64748b">' + esc(b.route) + '</div></td>' +
          '</tr>';
        }).join('') +
        '</tbody></table></div>';
    } else {
      bodyHtml =
        '<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
          '<div style="font-size:13px;color:#475569">以下 7 类业务通知由异步事件总线自动投递到玩家站内信铃铛，独立重试绝不阻塞充值、折现或发货主事务。</div>' +
          '<button type="button" class="luka-btn primary" id="pn-adm-sim-shortage">模拟触发 1 条缺货待选强提醒</button>' +
        '</div>' +
        '<div class="luka-table-wrap"><table class="luka-table"><thead><tr>' +
          '<th>触发事件</th><th>所属业务</th><th>消息分类与提醒级别</th><th>触发说明</th><th>玩家点击深链</th>' +
        '</tr></thead><tbody>' +
        AUTO_RULES.map(function (r) {
          return '<tr>' +
            '<td class="mono" style="font-weight:700">' + esc(r.eventType) + '</td>' +
            '<td>' + esc(r.source) + '</td>' +
            '<td><span class="l-badge ' + (r.priority === 'URGENT' ? 'red' : 'gray') + '">' + esc(r.priority === 'URGENT' ? '强待办红点' : '常规通知') + '</span></td>' +
            '<td>' + esc(r.desc) + '</td>' +
            '<td class="mono">' + esc(r.route) + '</td>' +
          '</tr>';
        }).join('') +
        '</tbody></table></div>';
    }

    return '' +
      '<div class="luka-page-head">' +
        '<div>' +
          '<h1>C 端公告与玩家消息（S8.5 预览）</h1>' +
          '<p style="margin:4px 0 0;color:#64748b;font-size:13px">与「运维与行情监控 → 通知与告警中心」彻底物理隔离：此处仅面向玩家前台公告弹窗与玩家站内信铃铛。</p>' +
        '</div>' +
      '</div>' +
      (STORE.adminToast
        ? '<div class="luka-tonal-well" style="margin-bottom:12px;background:#ecfdf5;border:1px solid #86efac;color:#166534;display:flex;justify-content:space-between;align-items:center;gap:10px">' +
            '<span>' + esc(STORE.adminToast) + '</span>' +
            '<button type="button" class="luka-btn" id="pn-adm-toast-x" style="padding:2px 8px">关闭</button>' +
          '</div>'
        : '') +
      '<div class="luka-kpi-grid" style="margin-bottom:14px">' +
        '<div class="luka-kpi-card"><div class="luka-kpi-lbl">生效中 C 端弹窗</div><div class="luka-kpi-val num">' + pubCount + '</div><div class="luka-kpi-sub">草稿待发布：' + draftCount + ' 条</div></div>' +
        '<div class="luka-kpi-card"><div class="luka-kpi-lbl">累计弹窗已读关闭</div><div class="luka-kpi-val num">' + totalDismiss + '</div><div class="luka-kpi-sub">支持永久关闭与按站点自然日去重</div></div>' +
        '<div class="luka-kpi-card"><div class="luka-kpi-lbl">演示玩家当前未读站内信</div><div class="luka-kpi-val num">' + playerCounts.unread + '</div><div class="luka-kpi-sub">含强待办红点：' + playerCounts.urgentUnread + ' 条</div></div>' +
        '<div class="luka-kpi-card"><div class="luka-kpi-lbl">自动业务通知规则</div><div class="luka-kpi-val num">7 类</div><div class="luka-kpi-sub">异步事件驱动 · 零主事务反噬</div></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-bottom:12px;border-bottom:1px solid #e2e8f0;padding-bottom:10px">' +
        '<button type="button" class="luka-btn ' + (tab === 'popups' ? 'primary' : '') + '" data-pntab="popups">C 端公告弹窗（' + STORE.popups.length + '）</button>' +
        '<button type="button" class="luka-btn ' + (tab === 'manual' ? 'primary' : '') + '" data-pntab="manual">主动发信中心（' + STORE.manualBatches.length + '）</button>' +
        '<button type="button" class="luka-btn ' + (tab === 'rules' ? 'primary' : '') + '" data-pntab="rules">自动业务通知规则（7）</button>' +
      '</div>' +
      '<section class="luka-card" style="padding:14px">' + bodyHtml + '</section>';
  }

  function bindAdminEvents(mount, state, rerenderAdmin) {
    if (!mount || state.adminView !== 'cms-popups') return;

    const toastX = mount.querySelector('#pn-adm-toast-x');
    if (toastX) toastX.onclick = function () { STORE.adminToast = ''; rerenderAdmin(); };

    mount.querySelectorAll('[data-pntab]').forEach(function (btn) {
      btn.onclick = function () {
        STORE.adminTab = btn.getAttribute('data-pntab') || 'popups';
        rerenderAdmin();
      };
    });

    const stSel = mount.querySelector('#pn-adm-st-filter');
    if (stSel) stSel.onchange = function () { STORE.adminStatusFilter = stSel.value; rerenderAdmin(); };
    const kdSel = mount.querySelector('#pn-adm-kind-filter');
    if (kdSel) kdSel.onchange = function () { STORE.adminKindFilter = kdSel.value; rerenderAdmin(); };

    const newPop = mount.querySelector('#pn-adm-new-popup');
    if (newPop) newPop.onclick = function () { openPopupEditorModal(null, state, rerenderAdmin); };

    mount.querySelectorAll('[data-pn-edit]').forEach(function (btn) {
      btn.onclick = function () {
        const id = btn.getAttribute('data-pn-edit');
        const p = STORE.popups.find(function (x) { return x.id === id; });
        if (p) openPopupEditorModal(p, state, rerenderAdmin);
      };
    });

    mount.querySelectorAll('[data-pn-publish]').forEach(function (btn) {
      btn.onclick = function () {
        const id = btn.getAttribute('data-pn-publish');
        const p = STORE.popups.find(function (x) { return x.id === id; });
        if (!p) return;
        const missing = ['en', 'th', 'zh-Hans', 'zh-Hant'].filter(function (lg) { return !p.title[lg] || !p.body[lg]; });
        if (missing.length) {
          STORE.adminToast = '无法发布：弹窗 ' + p.popupCode + ' 缺少语种文案（' + missing.join(' / ') + '），请先编辑补齐。';
          rerenderAdmin();
          return;
        }
        confirmAction(
          '确认发布 C 端弹窗？',
          '弹窗 ' + p.popupCode + ' 将立即对泰国站目标受众生效。',
          '确认发布',
          false,
          function () {
            p.status = 'PUBLISHED';
            delete STORE.dismissedPopupIds[p.id];
            STORE.adminToast = '已发布弹窗 ' + p.popupCode + '，切回消费端前台即可预览。';
            rerenderAdmin();
          }
        );
      };
    });

    mount.querySelectorAll('[data-pn-archive]').forEach(function (btn) {
      btn.onclick = function () {
        const id = btn.getAttribute('data-pn-archive');
        const p = STORE.popups.find(function (x) { return x.id === id; });
        if (!p) return;
        confirmAction(
          '确认下架该 C 端弹窗？',
          '下架后玩家前台将立即停止展示弹窗 ' + p.popupCode + '，历史关闭统计保留。',
          '确认下架',
          true,
          function () {
            p.status = 'ARCHIVED';
            STORE.adminToast = '已下架弹窗 ' + p.popupCode + '。';
            rerenderAdmin();
          }
        );
      };
    });

    const sendBtn = mount.querySelector('#pn-adm-send-manual');
    if (sendBtn) sendBtn.onclick = function () { openSendInboxModal(state, rerenderAdmin); };

    const simBtn = mount.querySelector('#pn-adm-sim-shortage');
    if (simBtn) {
      simBtn.onclick = function () {
        const ref = 'SHP-TH-20261224-' + String(STORE.nextSeq++).slice(-2);
        STORE.notifications.unshift({
          id: 'UN-' + STORE.nextSeq,
          siteCode: 'TH',
          userUid: 'USR-7F3A91',
          category: 'ACTION_REQUIRED',
          notifType: 'SHORTAGE_CHOICE_REQUIRED',
          priority: 'URGENT',
          isRead: false,
          refType: 'PARCEL',
          refId: ref,
          actionRoute: '/orders?tab=shipping',
          actionMeta: { view: 'account', acctTab: 'activity', activitySub: 'shipments', highlightRef: ref },
          createdAt: '刚刚',
          title: {
            'zh-Hans': '【待确认 · 48h】包裹 ' + ref + ' 先挂卡缺货，请选择处理方式',
            'zh-Hant': '【待確認 · 48h】包裹 ' + ref + ' 先掛卡缺貨，請選擇處理方式',
            en: '[Action Required · 48h] Parcel ' + ref + ' has 1 out-of-stock card',
            th: '[ต้องยืนยัน 48 ชม.] พัสดุ ' + ref + ' มีการ์ดสินค้าหมด 1 ใบ'
          },
          body: {
            'zh-Hans': '由异步事件 SHORTAGE_CHOICE_REQUIRED 自动生成：请在 48 小时内选择等值积分或现金赔付 + 退还对应运费保价。',
            'zh-Hant': '由異步事件 SHORTAGE_CHOICE_REQUIRED 自動生成：請在 48 小時內選擇等值積分或現金賠付 + 退還對應運費保價。',
            en: 'Generated asynchronously via SHORTAGE_CHOICE_REQUIRED. Choose credits or cash compensation + pro-rata shipping refund within 48h.',
            th: 'สร้างอัตโนมัติจากเหตุการณ์ SHORTAGE_CHOICE_REQUIRED โปรดเลือกวิธีชดเชยภายใน 48 ชม.'
          }
        });
        STORE.adminToast = '已模拟推送 1 条缺货待选通知（' + ref + '）到演示玩家铃铛！点左下角「返回消费端前台」即可测试。';
        rerenderAdmin();
      };
    }
  }

  window.PV_ADMIN_PLAYER_NOTIFS = {
    renderPage: renderAdminPage,
    bindEvents: bindAdminEvents
  };
})();

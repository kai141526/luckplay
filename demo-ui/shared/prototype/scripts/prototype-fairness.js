// V10.9.6 · CARDYES-GRADE PROVABLY FAIR UI (Exact 53-Bit u21hi+u32lo Spec · 4-Check D-007 PoolHash Commitment · Mobile Above-Fold Verdict · 4-Locale)
window.PV_FAIRNESS = (function () {
  'use strict';
  const D = window.PV_DATA, SL = window.PV_SLAB, F = window.PV_FOIL, C = window.PV_FAIRNESS_CORE;

  const TX = {
    en: {
      title: 'Provably Fair', intro: 'Every pull combines your Client Seed, our locked Server Seed, and a sequential Nonce to generate a deterministic ticket from 1 to 100,000,000.',
      howBtn: 'How verification works', how1: '1. Before you open, we lock SHA-256(ServerSeed) as the Public Hash and SHA-256(canonicalPoolRanges) as the PoolHash, so neither the seed nor the odds table can change afterward.',
      how2: '2. Encode inputs as UTF-8 and compute digest = HMAC-SHA256(ServerSeed, ClientSeed + ":" + Nonce [+ ":" + ctr if ctr > 0]). Combine the high 21 bits of digest[0..3] with all 32 bits of digest[4..7]: v53 = (uint32_be(digest[0..3]) >>> 11) * 2^32 + uint32_be(digest[4..7]). If v53 >= 9,007,199,200,000,000, increment ctr and retry; else Ticket = (v53 mod 100,000,000) + 1.',
      how3: '3. Click Reveal Server Seed anytime to rotate to a new seed and verify every past pull locally.',
      tabCheck: 'Check Roll', tabSeeds: 'Seed Settings', inputPh: 'Enter Unboxing ID (e.g. UNB-42091)', inputLbl: 'Unboxing ID', checkBtn: 'Check Roll', recent: 'Recent:',
      notFound: 'Unboxing ID not found.', goPulls: 'Pull History →', goVault: 'My Vault →',
      passTitle: 'Verified Provably Fair', waitTitle: 'Active Seed · Pending Reveal', errTitle: 'Verification Failed',
      passPill: 'VERIFIED PASS', waitPill: 'PENDING REVEAL', errPill: 'MISMATCH',
      cHashOk: 'SHA-256(Server Seed) matches pre-draw Public Hash', cHashWait: 'Rotate & reveal active Server Seed to verify SHA-256 match', cHashErr: 'Server Seed ID or SHA-256(Server Seed) does NOT match pre-draw commitment',
      cRollOk: 'Local HMAC-SHA256 matches recorded Ticket #{t}', cRollWait: 'Ticket #{t} recorded — local HMAC re-check unlocks after seed reveal', cRollErr: 'Local HMAC-SHA256 computed #{c}, mismatching recorded #{t}',
      cPoolOk: 'SHA-256(Frozen Pool Snapshot) matches pre-draw PoolHash commitment', cPoolErr: 'Frozen Pool Snapshot does NOT match pre-draw PoolHash commitment', cPoolNoCommit: 'No archived pre-draw commitment found for this ID — unverified',
      cRangeOk: 'Ticket #{t} lands inside [{s} – {e}] → {c}', cRangeErr: 'Ticket #{t} does not match the recorded SKU in the frozen pool snapshot', cSnapErr: 'Frozen pool snapshot is missing — historical range cannot be certified',
      revealNow: 'Reveal & Rotate Seed', revealNote: 'Next pull starts at nonce 1', copyJson: 'Copy Proof JSON', copied: 'Copied', copy: 'Copy',
      proofJson: 'Verifiable Proof JSON', poolHead: 'Frozen Pool Snapshot', hitPill: 'HIT',
      colCard: 'Card', colOdds: 'Odds', colRange: 'Ticket Range (1–100M)', mobRangeLbl: 'Ticket range:',
      clientSeed: 'Client Seed', serverSeed: 'Server Seed', pubHash: 'Public Hash (SHA-256)', poolHashLbl: 'PoolHash (SHA-256)', nonce: 'Nonce', nextNonce: 'Next Nonce', rollTicket: 'Roll Ticket',
      hiddenSeed: 'Hidden while active · reveal to inspect plaintext',
      changeSeed: 'Change Seed', saveSeed: 'Save', cancel: 'Cancel', clientHist: 'Client Seed History', serverHist: 'Server Seed History',
      seedEmpty: 'Enter a non-empty client seed (1–64 characters).', seedTooLong: 'Client seed must be 64 characters or fewer.', seedSame: 'Enter a different seed to update.', seedInvalid: 'Client seed contains unsupported control or surrogate characters.',
      revealHead: 'Reveal & Rotate Server Seed', revealDesc: 'Publishes your current Server Seed in plaintext so all draws on it can be verified offline, and immediately locks a fresh seed for future pulls.',
      revealDisabled: 'Open at least 1 pack on the current seed before rotating.',
      pullOne: '{n} pull', pullMany: '{n} pulls', pullsActive: '{p} on active seed',
      seedSaved: 'Client seed updated.', seedRevealed: 'Server seed revealed and rotated.',
      seedModalTitle: 'Client Seed & Fairness', openFairCenter: 'Open Provably Fair Center →', tableTitle: 'Pool Ticket Table',
      emptyHist: 'No past seed changes yet.'
    },
    th: {
  "title": "ตรวจสอบผลเปิดซอง",
  "intro": "การเปิดซองแต่ละครั้งใช้ค่าตั้งต้นของคุณ ค่าที่ระบบล็อกไว้ และลำดับการเปิด เพื่อคำนวณหมายเลขผลลัพธ์ตั้งแต่ 1 ถึง 100,000,000",
  "howBtn": "วิธีตรวจสอบ",
  "how1": "1. ก่อนเปิดซอง ระบบจะบันทึกค่าแฮชของค่าตั้งต้นฝั่งเซิร์ฟเวอร์และตารางโอกาสรับรางวัลไว้ล่วงหน้า",
  "how2": "2. ใช้ข้อมูลในหลักฐาน JSON คำนวณหมายเลขด้วย HMAC-SHA256 แล้วเทียบกับช่วงหมายเลขในตารางรางวัลที่บันทึกไว้",
  "how3": "3. กดเปิดเผยและเปลี่ยนค่าตั้งต้นเพื่อตรวจสอบผลเดิมบนอุปกรณ์ของคุณ",
  "tabCheck": "ตรวจผล",
  "tabSeeds": "ตั้งค่าการสุ่ม",
  "inputPh": "ใส่รหัสเปิดซอง เช่น UNB-42091",
  "inputLbl": "รหัสเปิดซอง",
  "checkBtn": "ตรวจผล",
  "recent": "ล่าสุด",
  "notFound": "ไม่พบรหัสเปิดซอง",
  "goPulls": "ประวัติเปิดซอง →",
  "goVault": "คลังการ์ด →",
  "passTitle": "ตรวจสอบผลสำเร็จ",
  "waitTitle": "กำลังใช้งาน · รอเปิดเผย",
  "errTitle": "ตรวจสอบไม่ผ่าน",
  "passPill": "ผ่านการตรวจสอบ",
  "waitPill": "รอเปิดเผย",
  "errPill": "ไม่ตรงกัน",
  "cHashOk": "แฮชตรงกับค่าที่บันทึกไว้ก่อนเปิดซอง",
  "cHashWait": "เปิดเผยและเปลี่ยนค่าตั้งต้นเพื่อตรวจสอบแฮช",
  "cHashErr": "รหัสหรือแฮชไม่ตรงกับข้อมูลก่อนเปิดซอง",
  "cRollOk": "ตรวจแล้วตรงกับหมายเลข #{t}",
  "cRollWait": "บันทึกหมายเลข #{t} แล้ว ตรวจซ้ำได้หลังเปิดเผยค่าตั้งต้น",
  "cRollErr": "คำนวณได้ #{c} ไม่ตรงกับ #{t} ที่บันทึกไว้",
  "cPoolOk": "แฮชของตารางรางวัลตรงกับข้อมูลก่อนเปิดซอง",
  "cPoolErr": "แฮชของตารางรางวัลไม่ตรงกับข้อมูลก่อนเปิดซอง",
  "cPoolNoCommit": "ไม่พบข้อมูลที่บันทึกไว้ก่อนเปิดซอง",
  "cRangeOk": "หมายเลข #{t} อยู่ในช่วง [{s} – {e}] → {c}",
  "cRangeErr": "หมายเลข #{t} ไม่ตรงกับสินค้าที่บันทึกไว้",
  "cSnapErr": "ไม่พบตารางเดิม จึงตรวจสอบช่วงหมายเลขไม่ได้",
  "revealNow": "เปิดเผยและเปลี่ยนค่า",
  "revealNote": "ซองถัดไปเริ่มที่ลำดับ 1",
  "copyJson": "คัดลอก JSON",
  "copied": "คัดลอกแล้ว",
  "copy": "คัดลอก",
  "proofJson": "หลักฐาน JSON",
  "poolHead": "ตารางรางวัล ณ เวลาเปิดซอง",
  "hitPill": "ได้รับ",
  "colCard": "การ์ด",
  "colOdds": "โอกาส",
  "colRange": "ช่วงหมายเลข (1–100 ล้าน)",
  "mobRangeLbl": "ช่วงหมายเลข",
  "clientSeed": "ค่าตั้งต้นของคุณ",
  "serverSeed": "ค่าตั้งต้นของเซิร์ฟเวอร์",
  "pubHash": "แฮชสาธารณะ (SHA-256)",
  "poolHashLbl": "แฮชตารางรางวัล (SHA-256)",
  "nonce": "ลำดับ",
  "nextNonce": "ลำดับถัดไป",
  "rollTicket": "หมายเลขผลลัพธ์",
  "hiddenSeed": "ซ่อนอยู่ระหว่างใช้งาน เปิดเผยเพื่อดูค่าเดิม",
  "changeSeed": "เปลี่ยนค่า",
  "saveSeed": "บันทึก",
  "cancel": "ยกเลิก",
  "clientHist": "ประวัติค่าตั้งต้นของคุณ",
  "serverHist": "ประวัติค่าตั้งต้นของเซิร์ฟเวอร์",
  "seedEmpty": "ระบุค่าตั้งต้น 1–64 ตัวอักษร",
  "seedTooLong": "ค่าตั้งต้นต้องไม่เกิน 64 ตัวอักษร",
  "seedSame": "โปรดระบุค่าใหม่ที่ต่างจากเดิม",
  "seedInvalid": "มีตัวอักษรที่ระบบไม่รองรับ",
  "revealHead": "เปิดเผยและเปลี่ยนค่าตั้งต้นของเซิร์ฟเวอร์",
  "revealDesc": "ระบบจะแสดงค่าเดิมเพื่อให้ตรวจสอบผลที่ผ่านมาและใช้ค่าใหม่สำหรับซองถัดไป",
  "revealDisabled": "เปิดอย่างน้อย 1 ซองก่อนเปลี่ยนค่า",
  "pullOne": "{n} ครั้ง",
  "pullMany": "{n} ครั้ง",
  "pullsActive": "เปิดแล้ว {p} ด้วยค่าปัจจุบัน",
  "seedSaved": "บันทึกค่าใหม่แล้ว",
  "seedRevealed": "เปิดเผยและเปลี่ยนค่าตั้งต้นแล้ว",
  "seedModalTitle": "ค่าตั้งต้นและการตรวจสอบผล",
  "openFairCenter": "เปิดหน้าตรวจสอบผล →",
  "tableTitle": "ตารางช่วงหมายเลข",
  "emptyHist": "ยังไม่มีประวัติการเปลี่ยนค่า"
},
    ms: {
      title: 'Keadilan Terbukti', intro: 'Setiap tarikan menggabungkan Benih Klien anda, Benih Pelayan berkunci, dan Nonce untuk menjana tiket 1 hingga 100,000,000.',
      howBtn: 'Cara pengesahan berfungsi', how1: '1. Sebelum dibuka, kami kunci SHA-256(ServerSeed) sebagai Hash Awam dan SHA-256(canonicalPoolRanges) sebagai PoolHash supaya benih dan jadual peluang tidak boleh diubah.',
      how2: '2. Enkod input sebagai UTF-8 dan kira digest = HMAC-SHA256(ServerSeed, ClientSeed + ":" + Nonce [+ ":" + ctr jika ctr > 0]). Gabungkan 21 bit atas digest[0..3] dengan kesemua 32 bit digest[4..7]: v53 = (uint32_be(digest[0..3]) >>> 11) * 2^32 + uint32_be(digest[4..7]). Jika v53 >= 9,007,199,200,000,000 ulang ctr++; jika tidak Tiket = (v53 mod 100,000,000) + 1.',
      how3: '3. Klik Dedahkan Benih Pelayan bila-bila masa untuk tukar benih baru dan sahkan tarikan lalu secara tempatan.',
      tabCheck: 'Semak Tarikan', tabSeeds: 'Tetapan Benih', inputPh: 'Masukkan ID Bukaan (cth. UNB-42091)', inputLbl: 'ID Bukaan', checkBtn: 'Semak', recent: 'Terkini:',
      notFound: 'ID Bukaan tidak ditemui.', goPulls: 'Rekod Buka Pek →', goVault: 'Koleksi →',
      passTitle: 'Disahkan Adil', waitTitle: 'Benih Aktif · Menunggu Pendedahan', errTitle: 'Pengesahan Gagal',
      passPill: 'LULUS SAH', waitPill: 'BELUM DIDEDAH', errPill: 'TIDAK SEPADAN',
      cHashOk: 'SHA-256(Benih Pelayan) sepadan dengan Hash Awam', cHashWait: 'Dedahkan Benih Pelayan aktif untuk mengesahkan padanan SHA-256', cHashErr: 'ID Benih Pelayan atau SHA-256 TIDAK sepadan dengan komitmen pra-tarikan',
      cRollOk: 'HMAC-SHA256 tempatan sepadan dengan Tiket #{t}', cRollWait: 'Tiket #{t} direkod — semakan HMAC dibuka selepas benih didedah', cRollErr: 'HMAC-SHA256 tempatan mengira #{c}, tidak sepadan dengan #{t}',
      cPoolOk: 'SHA-256(Syot Kilat Kumpulan) sepadan dengan komitmen PoolHash pra-tarikan', cPoolErr: 'Syot Kilat Kumpulan TIDAK sepadan dengan komitmen PoolHash pra-tarikan', cPoolNoCommit: 'Tiada komitmen pra-tarikan diarkibkan untuk ID ini — tidak disahkan',
      cRangeOk: 'Tiket #{t} berada dalam [{s} – {e}] → {c}', cRangeErr: 'Tiket #{t} tidak sepadan dengan SKU direkod pada syot kilat', cSnapErr: 'Syot kilat kumpulan tiada — julat sejarah tidak dapat disahkan',
      revealNow: 'Dedah & Tukar Benih', revealNote: 'Tarikan seterusnya bermula pada nonce 1', copyJson: 'Salin JSON Bukti', copied: 'Disalin', copy: 'Salin',
      proofJson: 'JSON Bukti Pengesahan', poolHead: 'Syot Kilat Kumpulan', hitPill: 'MENANG',
      colCard: 'Kad', colOdds: 'Peluang', colRange: 'Julat Tiket (1–100J)', mobRangeLbl: 'Julat tiket:',
      clientSeed: 'Benih Klien', serverSeed: 'Benih Pelayan', pubHash: 'Hash Awam (SHA-256)', poolHashLbl: 'PoolHash (SHA-256)', nonce: 'Nonce', nextNonce: 'Nonce Seterusnya', rollTicket: 'Tiket Tarikan',
      hiddenSeed: 'Disembunyikan semasa aktif · dedah untuk lihat teks biasa',
      changeSeed: 'Tukar Benih', saveSeed: 'Simpan', cancel: 'Batal', clientHist: 'Sejarah Benih Klien', serverHist: 'Sejarah Benih Pelayan',
      seedEmpty: 'Masukkan benih klien (1–64 aksara).', seedTooLong: 'Benih klien mestilah 64 aksara atau kurang.', seedSame: 'Masukkan benih baharu yang berbeza.', seedInvalid: 'Benih klien mengandungi aksara kawalan atau pengganti tidak sah.',
      revealHead: 'Dedah & Tukar Benih Pelayan', revealDesc: 'Mendedahkan Benih Pelayan semasa supaya semua tarikan lalu boleh disahkan dan mengunci benih baru serta-merta.',
      revealDisabled: 'Buka sekurang-kurangnya 1 pek pada benih semasa sebelum menukar.',
      pullOne: '{n} tarikan', pullMany: '{n} tarikan', pullsActive: '{p} pada benih aktif',
      seedSaved: 'Benih klien dikemas kini.', seedRevealed: 'Benih pelayan didedah & ditukar.',
      seedModalTitle: 'Benih Klien & Keadilan', openFairCenter: 'Buka Pusat Keadilan Terbukti →', tableTitle: 'Jadual Tiket Kumpulan',
      emptyHist: 'Tiada sejarah benih lagi.'
    },
    'zh-Hans': {
      title: '公平验真', intro: '每次开包均由您的客户端种子、已锁定的服务端种子与递增序号（Nonce）共同计算，在 1 至 100,000,000 彩票号段中确定性命中对应卡牌。',
      howBtn: '查看精确 53-bit 验真公式', how1: '1. 抽卡前同步锁定 SHA-256(ServerSeed) 公开哈希封条与 SHA-256(canonicalPoolRanges) 卡池承诺哈希（PoolHash），确保种子与概率票段表均不可事后篡改。',
      how2: '2. 按 UTF-8 编码输入并计算 digest = HMAC-SHA256(ServerSeed, ClientSeed + ":" + Nonce [若重试加 ":" + ctr])；拼接 digest[0..3] 的高 21 位与 digest[4..7] 的全部 32 位构成 53 位无符号整数：v53 = (uint32_be(digest[0..3]) >>> 11) * 2^32 + uint32_be(digest[4..7])；若 v53 >= 9,007,199,200,000,000 则 ctr++ 拒绝重算，否则 Ticket = (v53 mod 100,000,000) + 1。',
      how3: '3. 随时点击「立即揭示服务端种子」轮换并公开明文，即可在浏览器本地或外部脚本 100% 复现核验。',
      tabCheck: '查验开包', tabSeeds: '种子设置', inputPh: '输入开包单号（如 UNB-42091）', inputLbl: '开包单号', checkBtn: '查验', recent: '最近开包：',
      notFound: '未找到该开包单号。', goPulls: '查看拆卡记录 →', goVault: '前往藏品库 →',
      passTitle: '本地离线验真通过', waitTitle: '当前种子使用中 · 揭示后可完整验算', errTitle: '验真未通过',
      passPill: '验真通过', waitPill: '待揭示种子', errPill: '不匹配',
      cHashOk: 'SHA-256(明文服务端种子) 与抽前公开哈希 100% 一致', cHashWait: '请先轮换揭示当前服务端种子以核对 SHA-256 哈希封条', cHashErr: '服务端种子编号或 SHA-256 哈希与抽前承诺不一致',
      cRollOk: '本地 HMAC-SHA256 重算彩票号与记录一致（#{t}）', cRollWait: '已记录中奖彩票号 #{t}，揭示明文服务端种子后自动完成本地重算', cRollErr: '本地重算票号 #{c} 与记录票号 #{t} 不一致',
      cPoolOk: '冻结卡池票段表 SHA-256 与抽前 PoolHash 承诺 100% 一致', cPoolErr: '冻结卡池票段表与抽前 PoolHash 承诺不一致', cPoolNoCommit: '未找到该单号的抽前归档承诺记录，无法通过验真',
      cRangeOk: '彩票号 #{t} 精准落入号段 [{s} – {e}] → {c}', cRangeErr: '彩票号 #{t} 未命中当期冻结快照中记录的对应 SKU', cSnapErr: '缺少当期冻结卡池快照，无法认证历史号段映射',
      revealNow: '揭示并轮换种子', revealNote: '下一次开包从 Nonce 1 重新计数', copyJson: '复制验真 JSON', copied: '已复制', copy: '复制',
      proofJson: '可导出验真证明 JSON（含 PoolHash 与冻结号段）', poolHead: '开包瞬间卡池号段快照', hitPill: '本抽命中',
      colCard: '卡牌', colOdds: '概率', colRange: '彩票号段（1–1亿）', mobRangeLbl: '票段：',
      clientSeed: '客户端种子', serverSeed: '服务端种子', pubHash: '公开哈希 (SHA-256)', poolHashLbl: '卡池承诺 PoolHash', nonce: '抽卡序号 (Nonce)', nextNonce: '下一次 Nonce', rollTicket: '中奖彩票号',
      hiddenSeed: '当前生效中（保密）· 轮换揭示后可见明文',
      changeSeed: '修改种子', saveSeed: '保存', cancel: '取消', clientHist: '客户端种子历史', serverHist: '服务端种子历史',
      seedEmpty: '请输入非空的客户端种子（1–64 个字符）。', seedTooLong: '客户端种子长度不能超过 64 个字符。', seedSame: '请输入与当前不同的新种子。', seedInvalid: '客户端种子包含不支持的控制字符或无效代理码。',
      revealHead: '揭示并轮换服务端种子', revealDesc: '公开当前服务端种子明文以便离线核验其下全部开包记录，同时立即为后续抽卡锁定全新服务端种子。',
      revealDisabled: '当前种子至少完成 1 次开包后方可轮换揭示。',
      pullOne: '{n} 次开包', pullMany: '{n} 次开包', pullsActive: '当前种子已开 {n} 包',
      seedSaved: '客户端种子已更新。', seedRevealed: '旧服务端种子已揭示，新种子已生效。',
      seedModalTitle: '客户端种子与公平验真', openFairCenter: '前往公平验真中心 →', tableTitle: '当期卡池票段映射表',
      emptyHist: '暂无历史轮换记录。'
    },
    'zh-Hant': {
      title: '公平驗真', intro: '每次開包均由您的用戶端種子、已鎖定的伺服器種子與遞增序號（Nonce）共同計算，在 1 至 100,000,000 彩票號段中確定性命中對應卡牌。',
      howBtn: '查看精確 53-bit 驗真公式', how1: '1. 抽卡前同步鎖定 SHA-256(ServerSeed) 公開雜湊封條與 SHA-256(canonicalPoolRanges) 卡池承諾雜湊（PoolHash），確保種子與機率票段表皆不可事後竄改。',
      how2: '2. 按 UTF-8 編碼輸入並計算 digest = HMAC-SHA256(ServerSeed, ClientSeed + ":" + Nonce [若重試加 ":" + ctr])；拼接 digest[0..3] 的高 21 位與 digest[4..7] 的全部 32 位構成 53 位無號整數：v53 = (uint32_be(digest[0..3]) >>> 11) * 2^32 + uint32_be(digest[4..7])；若 v53 >= 9,007,199,200,000,000 則 ctr++ 拒絕重算，否則 Ticket = (v53 mod 100,000,000) + 1。',
      how3: '3. 隨時點擊「立即揭示伺服器種子」輪換並公開明文，即可於瀏覽器本地或外部腳本 100% 複現核驗。',
      tabCheck: '查驗開包', tabSeeds: '種子設定', inputPh: '輸入開包單號（如 UNB-42091）', inputLbl: '開包單號', checkBtn: '查驗', recent: '最近開包：',
      notFound: '找不到該開包單號。', goPulls: '查看拆卡紀錄 →', goVault: '前往收藏庫 →',
      passTitle: '本地離線驗真通過', waitTitle: '目前種子使用中 · 揭示後可完整驗算', errTitle: '驗真未通過',
      passPill: '驗真通過', waitPill: '待揭示種子', errPill: '不符',
      cHashOk: 'SHA-256(明文伺服器種子) 與抽前公開雜湊 100% 一致', cHashWait: '請先輪換揭示目前伺服器種子以核對 SHA-256 雜湊封條', cHashErr: '伺服器種子編號或 SHA-256 雜湊與抽前承諾不符',
      cRollOk: '本地 HMAC-SHA256 重算彩票號與紀錄一致（#{t}）', cRollWait: '已紀錄中獎彩票號 #{t}，揭示明文伺服器種子後自動完成本地重算', cRollErr: '本地重算票號 #{c} 與紀錄票號 #{t} 不一致',
      cPoolOk: '凍結卡池票段表 SHA-256 與抽前 PoolHash 承諾 100% 一致', cPoolErr: '凍結卡池票段表與抽前 PoolHash 承諾不符', cPoolNoCommit: '找不到該單號的抽前歸檔承諾紀錄，無法通過驗真',
      cRangeOk: '彩票號 #{t} 精準落入號段 [{s} – {e}] → {c}', cRangeErr: '彩票號 #{t} 未命中當期凍結快照中紀錄的對應 SKU', cSnapErr: '缺少當期凍結卡池快照，無法認證歷史號段映射',
      revealNow: '揭示並輪換種子', revealNote: '下一次開包從 Nonce 1 重新計數', copyJson: '複製驗真 JSON', copied: '已複製', copy: '複製',
      proofJson: '可匯出驗真證明 JSON（含 PoolHash 與凍結號段）', poolHead: '開包瞬間卡池號段快照', hitPill: '本抽命中',
      colCard: '卡牌', colOdds: '機率', colRange: '彩票號段（1–1億）', mobRangeLbl: '票段：',
      clientSeed: '用戶端種子', serverSeed: '伺服器種子', pubHash: '公開雜湊 (SHA-256)', poolHashLbl: '卡池承諾 PoolHash', nonce: '抽卡序號 (Nonce)', nextNonce: '下一次 Nonce', rollTicket: '中獎彩票號',
      hiddenSeed: '目前生效中（保密）· 輪換揭示後可見明文',
      changeSeed: '修改種子', saveSeed: '儲存', cancel: '取消', clientHist: '用戶端種子歷史', serverHist: '伺服器種子歷史',
      seedEmpty: '請輸入非空的用戶端種子（1–64 個字元）。', seedTooLong: '用戶端種子長度不能超過 64 個字元。', seedSame: '請輸入與目前不同的新種子。', seedInvalid: '用戶端種子包含不支援的控制字元或無效代理碼。',
      revealHead: '揭示並輪換伺服器種子', revealDesc: '公開目前伺服器種子明文以便離線核驗其下全部開包紀錄，同時立即為後續抽卡鎖定全新伺服器種子。',
      revealDisabled: '目前種子至少完成 1 次開包後方可輪換揭示。',
      pullOne: '{n} 次開包', pullMany: '{n} 次開包', pullsActive: '目前種子已開 {n} 包',
      seedSaved: '用戶端種子已更新。', seedRevealed: '舊伺服器種子已揭示，新種子已生效。',
      seedModalTitle: '用戶端種子與公平驗真', openFairCenter: '前往公平驗真中心 →', tableTitle: '當期卡池票段對照表',
      emptyHist: '尚無歷史輪換紀錄。'
    }
  };
  function L(state, k, vars) {
    const loc = TX[(state && state.lang) || 'en'] || TX.en;
    return String(loc[k] || TX.en[k] || k).replace(/\{(\w+)\}/g, function (_, x) { return vars && vars[x] != null ? vars[x] : ''; });
  }
  function fmtPulls(state, n) { const num = Number(n) || 0; return L(state, num === 1 ? 'pullOne' : 'pullMany', { n: num }); }
  function seedErrMsg(state, err) {
    if (err === 'TOO_LONG') return L(state, 'seedTooLong');
    if (err === 'UNCHANGED') return L(state, 'seedSame');
    if (err === 'INVALID_CHARS') return L(state, 'seedInvalid');
    return L(state, 'seedEmpty');
  }
  function cpText(txt, btnEl, state) {
    const done = function (ok) {
      if (!ok || !btnEl || !btnEl.isConnected) return;
      const old = btnEl.textContent; btnEl.textContent = '✓ ' + L(state, 'copied');
      setTimeout(function () { if (btnEl.isConnected) btnEl.textContent = old; }, 1600);
    };
    const fb = function () {
      try { const ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'; document.body.appendChild(ta); ta.select(); const ok = !!document.execCommand('copy'); ta.remove(); done(ok); } catch (_) {}
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { done(true); }, fb);
    else fb();
  }
  function renderPoolTable(snap, hitTicket, state, hideTagCol, packId) {
    const sCode = state?.site||'th';
    const mobLbl = D.esc(L(state, 'mobRangeLbl'));
    const head = `<div class="pf-pool-cols ${hideTagCol ? 'is-no-tag' : ''}"><span></span><span>${D.esc(L(state, 'colCard'))}</span><span style="text-align:right">${D.esc(L(state, 'colOdds'))}</span><span style="text-align:right">${D.esc(L(state, 'colRange'))}</span>${hideTagCol ? '' : '<span></span>'}</div>`;
    return head + (snap || []).map(function (r) {
      if(hitTicket!=null)r={...r,snapshotSite:sCode,archiveProjection:true};
      const hit = hitTicket != null && hitTicket >= r._tStart && hitTicket <= r._tEnd;
      return `<div class="pf-pool-row ${hit ? 'is-hit' : ''}">
        ${window.PV_VAULT_INSPECT.publicButton({...r,packId},state,'pf-preview',SL.renderPrizeArt(r,'sz-rail'))}
        <div style="min-width:0"><div class="pf-pool-card-name">${D.esc(PV_VAULT_UI.playerTitle(r,state.lang))}</div><div class="pf-pool-card-val">${window.PV_PRICE_REVIEW.standard(r)?.note?D.esc(window.PV_PRICE_REVIEW.standard(r).note)+" · ":"FMV "}${D.fmtMoney(r.valRM,sCode)}</div></div>
        <div class="pf-pool-odds">${D.esc(r.odds)}</div>
        <div class="pf-pool-range"><span class="pf-range-mob-lbl">${mobLbl}</span>${Number(r._tStart).toLocaleString('en-US')} – ${Number(r._tEnd).toLocaleString('en-US')}</div>
        ${hideTagCol ? '' : `<div class="pf-pool-tag">${hit ? `<span class="pill ok">${D.esc(L(state, 'hitPill'))}</span>` : ''}</div>`}
      </div>`;
    }).join('');
  }

  function renderCheckTab(state) {
    C.initSeededHistoryOnce();
    const recentIds = [];
    window.PV_ORDER_HISTORY.pulls().forEach(function (h) { const oid = h.orderId || h.id; if (recentIds.indexOf(oid) < 0) recentIds.push(oid); });
    const qVal = state.checkRollId != null ? state.checkRollId : (recentIds[0] || '');
    const res = qVal ? C.lookupOrderPulls(qVal) : { pulls: [], matchedIndex: 0 };
    const pulls = res.pulls;
    if (String(state._pfLastQuery || '') !== String(qVal || '')) { state.fairPullIdx = res.matchedIndex; state._pfLastQuery = String(qVal || ''); }
    const selIdx = Math.min(Math.max(0, Number(state.fairPullIdx) || 0), Math.max(0, pulls.length - 1));
    const rec = pulls[selIdx] || null, ev = rec ? C.evaluateProof(rec) : null;
    const pack = rec ? {id:rec.packId,title:rec.pack||rec.packId} : null;
    const tStr = rec ? Number(rec.ticket).toLocaleString('en-US') : '';

    let bodyHtml = '';
    if (qVal && !rec) {
      bodyHtml = `<div class="pf-status-box is-err" role="alert"><div class="pf-status-head"><strong>${D.esc(L(state, 'notFound'))}</strong><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn-ghost pf-mini-btn" data-pf-nav="pulls">${D.esc(L(state, 'goPulls'))}</button><button type="button" class="btn-ghost pf-mini-btn" data-pf-nav="vault">${D.esc(L(state, 'goVault'))}</button></div></div></div>`;
    } else if (rec && ev) {
      const isFail = !ev.hasCommitment || !ev.seedKnown || !ev.hasSnapshot || !ev.poolHashOk || !ev.rangeOk || (ev.revealed && (!ev.hashOk || !ev.rollOk));
      const stCls = ev.allPass ? 'is-pass' : (isFail ? 'is-err' : '');
      const pillCls = ev.allPass ? 'ok' : (isFail ? 'err' : '');
      const stTitle = ev.allPass ? L(state, 'passTitle') : (isFail ? L(state, 'errTitle') : L(state, 'waitTitle'));
      const pillTxt = ev.allPass ? L(state, 'passPill') : (isFail ? L(state, 'errPill') : L(state, 'waitPill'));
      const cStr = ev.computed != null ? Number(ev.computed).toLocaleString('en-US') : '—';
      const proofObj = {
        unboxingId: rec.id, algorithm: C.ALGO_ID, encoding: 'UTF-8', rejectLimit: C.REJECT_LIMIT, scale: C.T1E8,
        clientSeed: rec.seed, serverSeedId: rec.serverSeedId || null, serverSeed: ev.revealed ? ev.serverSeed : null,
        serverSeedHash: rec.serverSeedHash, nonce: rec.nonce, ticket: rec.ticket,
        poolVersion: rec.poolVer || 'v14', poolHash: ev.poolHash || rec.poolHash || null, skuId: rec.skuId || null, card: rec.item,
        poolRanges: C.canonicalRanges(ev.snapshot)
      };
      const thumbUrl = pack && F ? F.getSwatchFoilDataUrl(pack.foilSkin || 'lux-obsidian-24k') : '';
      const hashLine = !ev.seedKnown ? L(state, 'cHashErr') : (ev.revealed ? (ev.hashOk ? L(state, 'cHashOk') : L(state, 'cHashErr')) : L(state, 'cHashWait'));
      const rollLine = ev.revealed ? (ev.rollOk ? L(state, 'cRollOk', { t: tStr }) : L(state, 'cRollErr', { c: cStr, t: tStr })) : L(state, 'cRollWait', { t: tStr });
      const poolLine = !ev.hasCommitment ? L(state, 'cPoolNoCommit') : (ev.poolHashOk ? L(state, 'cPoolOk') : L(state, 'cPoolErr'));
      const rangeLine = !ev.hasSnapshot ? L(state, 'cSnapErr') : (ev.rangeOk && ev.hitRow ? L(state, 'cRangeOk', { t: tStr, s: Number(ev.hitRow._tStart).toLocaleString('en-US'), e: Number(ev.hitRow._tEnd).toLocaleString('en-US'), c: ev.hitRow.title }) : L(state, 'cRangeErr', { t: tStr }));
      bodyHtml = `<div class="pf-opening-bar">
        <div class="pf-opening-pack">
          ${thumbUrl ? `<img class="pf-pack-thumb" src="${thumbUrl}" alt="${D.esc(pack.title)}">` : ''}
          <div class="pf-opening-meta">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="pf-opening-name">${D.esc(pack ? pack.title : rec.pack)}</span><span class="pill ${pillCls} pf-opening-verdict">${D.esc(pillTxt)}</span></div>
            <div class="pf-opening-sub mono"><span class="pf-nowrap">${D.esc(rec.id)}</span>${rec.date ? `<span class="pf-nowrap">· ${D.esc(rec.date)}${rec.snapshotSite==='my'?' · MYR':''}</span>` : ''}</div>
          </div>
        </div>
        <div class="pf-pull-strip">${pulls.map(function (p, i) {
          const art = ev.snapshot.find(function (x) { return x.id === p.skuId; }) || { title: p.item, valRM: p.valRM };
          return `<button type="button" class="pf-pull-pick ${i === selIdx ? 'active' : ''}" data-pf-pull="${i}">${SL ? SL.renderPrizeArt(art, 'sz-rail') : ''}<span class="pf-pull-pick-txt"><strong>${D.esc(p.item)}</strong><span>#${Number(p.ticket).toLocaleString('en-US')}</span></span></button>`;
        }).join('')}</div>
      </div>
      <div class="pf-status-box ${stCls}" id="acct-roll-out">
        <div class="pf-status-head"><strong>${D.esc(stTitle)}</strong><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${(!ev.revealed && ev.seedKnown) ? `<span style="font-size:0.75rem;color:var(--ink-muted)">${D.esc(L(state, 'revealNote'))}</span><button type="button" class="btn-cobalt pf-mini-btn" data-pf-reveal="1">${D.esc(L(state, 'revealNow'))}</button>` : ''}<span class="pill ${pillCls}">${D.esc(pillTxt)}</span></div></div>
        <div class="pf-checks">
          <div class="pf-check-row"><span class="pf-check-ico ${!ev.seedKnown ? 'is-err' : (ev.revealed ? (ev.hashOk ? 'is-ok' : 'is-err') : 'is-wait')}">${!ev.seedKnown ? '!' : (ev.revealed ? (ev.hashOk ? '✓' : '!') : '•')}</span><span>${D.esc(hashLine)}</span></div>
          <div class="pf-check-row"><span class="pf-check-ico ${ev.revealed ? (ev.rollOk ? 'is-ok' : 'is-err') : 'is-wait'}">${ev.revealed ? (ev.rollOk ? '✓' : '!') : '•'}</span><span>${D.esc(rollLine)}</span></div>
          <div class="pf-check-row"><span class="pf-check-ico ${ev.poolHashOk ? 'is-ok' : 'is-err'}">${ev.poolHashOk ? '✓' : '!'}</span><span>${D.esc(poolLine)}</span></div>
          <div class="pf-check-row"><span class="pf-check-ico ${ev.rangeOk ? 'is-ok' : 'is-err'}">${ev.rangeOk ? '✓' : '!'}</span><span>${D.esc(rangeLine)}</span></div>
        </div>
      </div>
      <div class="pf-kv-list">
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'rollTicket'))}</span><span class="pf-kv-val is-ticket">#${D.esc(tStr)} / 100,000,000</span><span class="pf-kv-act"></span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'clientSeed'))}</span><span class="pf-kv-val">${D.esc(rec.seed)}</span><span class="pf-kv-act"><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(rec.seed)}">${D.esc(L(state, 'copy'))}</button></span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'serverSeed'))}</span><span class="pf-kv-val">${ev.revealed ? D.esc(ev.serverSeed) : D.esc(L(state, 'hiddenSeed'))}</span><span class="pf-kv-act">${ev.revealed ? `<button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(ev.serverSeed)}">${D.esc(L(state, 'copy'))}</button>` : ''}</span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'pubHash'))}</span><span class="pf-kv-val">${D.esc(rec.serverSeedHash)}</span><span class="pf-kv-act"><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(rec.serverSeedHash)}">${D.esc(L(state, 'copy'))}</button></span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'poolHashLbl'))}</span><span class="pf-kv-val">${D.esc(ev.poolHash || rec.poolHash || '—')}</span><span class="pf-kv-act">${(ev.poolHash || rec.poolHash) ? `<button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(ev.poolHash || rec.poolHash)}">${D.esc(L(state, 'copy'))}</button>` : ''}</span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'nonce'))}</span><span class="pf-kv-val num">${D.esc(rec.nonce)}</span><span class="pf-kv-act"></span></div>
      </div>
      <details class="pf-json-details">
        <summary class="pf-json-summary"><span>${D.esc(L(state, 'proofJson'))}</span><button type="button" class="btn-ghost pf-mini-btn" id="pf-copy-json-btn" data-pf-copy="${D.esc(JSON.stringify(proofObj))}">${D.esc(L(state, 'copyJson'))}</button></summary>
        <pre class="pf-json-pre">${D.esc(JSON.stringify(proofObj,null,2))}</pre>
      </details>
      <div class="pf-pool-head"><h3>${D.esc(L(state, 'poolHead'))}</h3><span class="pill num">${ev.snapshot.length}</span></div>
      <div class="pf-pool-list">${renderPoolTable(ev.snapshot,Number(rec.ticket),{...state,site:rec.snapshotSite||state.site},false,rec.packId)}</div>`;
    }

    return `<section class="acct-card">
      <form class="pf-lookup-form" id="pf-lookup-form" novalidate>
        <input class="field-input mono" id="acct-roll-id" value="${D.esc(qVal)}" placeholder="${D.esc(L(state, 'inputPh'))}" aria-label="${D.esc(L(state, 'inputLbl'))}">
        <button type="submit" class="btn-cobalt" id="verify-fair-btn">${D.esc(L(state, 'checkBtn'))}</button>
      </form>
      ${recentIds.length ? `<div class="pf-recent-row"><span class="pf-recent-lbl">${D.esc(L(state, 'recent'))}</span>${recentIds.slice(0, 5).map(function (rid) { return `<button type="button" class="pf-chip-btn ${rid.toUpperCase() === String(qVal || '').toUpperCase() ? 'active' : ''}" data-pf-pick-id="${D.esc(rid)}">${D.esc(rid)}</button>`; }).join('')}</div>` : ''}
      <div style="margin-top:14px">${bodyHtml}</div>
    </section>`;
  }

  function renderSeedsTab(state) {
    const st = C.getPublicState(), editing = !!state._pfEditSeed, canReveal = st.activeDrawCount >= 1;
    const activePullTxt = L(state, 'pullsActive', { p: fmtPulls(state, st.activeDrawCount), n: st.activeDrawCount });
    return `<section class="acct-card">
      <div class="pf-kv-list" style="margin-bottom:0">
        <div class="pf-kv-row">
          <label class="pf-kv-lbl" for="acct-seed-in">${D.esc(L(state, 'clientSeed'))}</label>
          ${editing ? `<div style="display:grid;gap:6px;grid-column:2/-1"><div style="display:flex;gap:8px;flex-wrap:wrap"><input class="field-input mono ${state._pfSeedErr ? 'is-err' : ''}" id="acct-seed-in" value="${D.esc(state._pfSeedDraft != null ? state._pfSeedDraft : st.clientSeed)}" maxlength="70" style="flex:1;min-width:180px"><button type="button" class="btn-cobalt pf-mini-btn" id="acct-seed-save">${D.esc(L(state, 'saveSeed'))}</button><button type="button" class="btn-ghost pf-mini-btn" id="acct-seed-cancel">${D.esc(L(state, 'cancel'))}</button></div>${state._pfSeedErr ? `<div class="dep-field-err" role="alert">${D.esc(state._pfSeedErr)}</div>` : ''}</div>`
          : `<span class="pf-kv-val">${D.esc(st.clientSeed)}</span><span class="pf-kv-act"><button type="button" class="btn-ghost pf-mini-btn" id="pf-edit-seed-btn">${D.esc(L(state, 'changeSeed'))}</button>${st.clientSeedHistory.length ? `<button type="button" class="btn-ghost pf-mini-btn" id="pf-client-hist-btn">${D.esc(L(state, 'clientHist'))}</button>` : ''}</span>`}
        </div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'serverSeed'))}</span><span class="pf-kv-val" style="color:var(--ink-muted)">••••••••••••••••••••••••••••••••</span><span class="pf-kv-act">${st.serverSeedHistory.length ? `<button type="button" class="btn-ghost pf-mini-btn" id="pf-server-hist-btn">${D.esc(L(state, 'serverHist'))}</button>` : ''}</span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'pubHash'))}</span><span class="pf-kv-val" id="acct-server-hash">${D.esc(st.activeServerSeedHash)}</span><span class="pf-kv-act"><button type="button" class="btn-ghost pf-mini-btn" id="acct-copy-hash" data-pf-copy="${D.esc(st.activeServerSeedHash)}">${D.esc(L(state, 'copy'))}</button></span></div>
        <div class="pf-kv-row"><span class="pf-kv-lbl">${D.esc(L(state, 'nextNonce'))}</span><span class="pf-kv-val num">${st.nonceNext} <span style="font-family:inherit;font-weight:500;color:var(--ink-muted);margin-left:8px">(${D.esc(activePullTxt)})</span></span><span class="pf-kv-act"></span></div>
      </div>
      <div class="pf-reveal-box">
        <div><strong style="font-size:0.9rem;color:var(--ink-primary)">${D.esc(L(state, 'revealHead'))}</strong><p>${D.esc(canReveal ? L(state, 'revealDesc') : L(state, 'revealDisabled'))}</p></div>
        <button type="button" class="btn-cobalt" id="pf-reveal-seed-btn" data-pf-reveal="1" ${canReveal ? '' : 'disabled'}>${D.esc(L(state, 'revealNow'))}</button>
      </div>
    </section>`;
  }

  function renderFairnessPage(state) {
    C.initSeededHistoryOnce();
    const tab = state.fairTab === 'seeds' ? 'seeds' : 'check';
    state.fairTab = tab;
    return `<section class="acct-card" data-no-i18n="1">
      <div class="pf-head"><div class="acct-card-title-grp"><div class="acct-ico-badge" aria-hidden="true">${D.ICONS.shield}</div><h1>${D.esc(L(state, 'title'))}</h1></div><span class="pill mono">HMAC-SHA256 · u21hi+u32lo · 1e8</span></div>
      <p class="pf-intro">${D.esc(L(state, 'intro'))}</p>
      <details class="pf-how"><summary>${D.esc(L(state, 'howBtn'))}</summary><div class="pf-how-body"><div>${D.esc(L(state, 'how1'))}</div><div>${D.esc(L(state, 'how2'))}</div><div>${D.esc(L(state, 'how3'))}</div><div><span class="pf-how-code">v53 = (uint32_be(HMAC_SHA256(ServerSeed, msg)[0..3]) &gt;&gt;&gt; 11) * 2^32 + uint32_be(digest[4..7]); v53 &lt; 9,007,199,200,000,000 ? (v53 % 100,000,000) + 1 : retry(ctr+1)</span></div></div></details>
    </section>
    <div class="acct-seg-bar pf-tabs" role="tablist" data-no-i18n="1">
      <button type="button" class="acct-seg-btn ${tab === 'check' ? 'active' : ''}" role="tab" aria-selected="${tab === 'check'}" data-pf-tab="check">${D.esc(L(state, 'tabCheck'))}</button>
      <button type="button" class="acct-seg-btn ${tab === 'seeds' ? 'active' : ''}" role="tab" aria-selected="${tab === 'seeds'}" data-pf-tab="seeds">${D.esc(L(state, 'tabSeeds'))}</button>
    </div>
    <div data-no-i18n="1">${tab === 'seeds' ? renderSeedsTab(state) : renderCheckTab(state)}</div>`;
  }

  function openSeedHistoryModal(kind, state) {
    const M = window.PV_MODALS; if (!M) return;
    const st = C.getPublicState(), isSrv = kind === 'server', list = isSrv ? st.serverSeedHistory : st.clientSeedHistory;
    const body = list.length ? `<div class="pf-hist-list" data-no-i18n="1">${list.map(function (it) {
      const pTxt = fmtPulls(state, it.pulls);
      return isSrv
        ? `<div class="pf-hist-row"><div class="pf-hist-top"><span>${D.esc(it.revealedAt)} · ${D.esc(pTxt)}</span><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(it.serverSeed)}">${D.esc(L(state, 'copy'))}</button></div><div class="pf-kv-lbl">${D.esc(L(state, 'serverSeed'))}</div><div class="pf-kv-val">${D.esc(it.serverSeed)}</div><div class="pf-kv-lbl">${D.esc(L(state, 'pubHash'))}</div><div class="pf-kv-val" style="color:var(--ink-muted)">${D.esc(it.serverSeedHash)}</div></div>`
        : `<div class="pf-hist-row"><div class="pf-hist-top"><span>${D.esc(it.changedAt)} · ${D.esc(pTxt)}</span><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(it.seed)}">${D.esc(L(state, 'copy'))}</button></div><div class="pf-kv-val">${D.esc(it.seed)}</div></div>`;
    }).join('')}</div>` : `<p style="color:var(--ink-muted);margin:0" data-no-i18n="1">${D.esc(L(state, 'emptyHist'))}</p>`;
    M.open(L(state, isSrv ? 'serverHist' : 'clientHist'), body, true);
    document.querySelectorAll('#pv-modal-body [data-pf-copy]').forEach(function (b) { b.addEventListener('click', function () { cpText(b.getAttribute('data-pf-copy'), b, state); }); });
  }

  function openClientSeedModal(state, refresh, pack, pool) {
    const M = window.PV_MODALS; if (!M) return;
    const st = C.getPublicState();
    const curPool = pool || (pack ? D.getPoolForPack(pack.id) : null);
    const pHash = curPool && curPool.length ? C.computePoolHash(curPool) : '';
    M.open(L(state, 'seedModalTitle'), `<div style="display:grid;gap:14px" data-no-i18n="1">
      <label class="acct-field-lbl" for="pf-mod-cseed">${D.esc(L(state, 'clientSeed'))}
        <div style="display:flex;gap:8px;margin-top:4px"><input class="field-input mono" id="pf-mod-cseed" value="${D.esc(st.clientSeed)}" style="flex:1"><button type="button" class="btn-cobalt" id="pf-mod-csave">${D.esc(L(state, 'saveSeed'))}</button></div>
        <div class="dep-field-err hidden" id="pf-mod-cerr" role="alert" style="margin-top:6px"></div>
      </label>
      <div class="acct-field-lbl"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span>${D.esc(L(state, 'pubHash'))}</span><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(st.activeServerSeedHash)}">${D.esc(L(state, 'copy'))}</button></div><div class="pf-kv-val" style="margin-top:4px;padding:9px 11px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border-hairline)">${D.esc(st.activeServerSeedHash)}</div></div>
      ${pHash ? `<div class="acct-field-lbl"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span>${D.esc(L(state, 'poolHashLbl'))}</span><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(pHash)}">${D.esc(L(state, 'copy'))}</button></div><div class="pf-kv-val" style="margin-top:4px;padding:9px 11px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border-hairline)">${D.esc(pHash)}</div></div>` : ''}
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border-hairline)">
        <span class="mono" style="font-size:0.78rem;color:var(--ink-muted);white-space:nowrap;flex-shrink:0">${D.esc(L(state, 'nextNonce'))}: #${st.nonceNext}</span>
        <button type="button" class="btn-ghost" id="pf-mod-open-center">${D.esc(L(state, 'openFairCenter'))}</button>
      </div>
    </div>`, false);
    document.querySelectorAll('#pv-modal-body [data-pf-copy]').forEach(function (b) { b.addEventListener('click', function () { cpText(b.getAttribute('data-pf-copy'), b, state); }); });
    const sv = document.getElementById('pf-mod-csave'), go = document.getElementById('pf-mod-open-center');
    if (sv) sv.addEventListener('click', function () {
      const inp = document.getElementById('pf-mod-cseed'), errEl = document.getElementById('pf-mod-cerr');
      const r = C.changeClientSeed(inp ? inp.value : '', state);
      if (r.ok) { window.PV_FEEDBACK.flash(state,L(state, 'seedSaved')); M.close(); if (refresh) refresh(); }
      else if (errEl) { errEl.textContent = seedErrMsg(state, r.err); errEl.classList.remove('hidden'); if (inp) inp.classList.add('is-err'); }
    });
    if (go) go.addEventListener('click', function () { M.close(); state.view = 'account'; state.acctTab = 'fairness'; state.fairTab = 'check'; if (refresh) refresh(); });
  }

  function openPackTicketTableModal(pack, pool, state) {
    const M = window.PV_MODALS; if (!M) return;
    const pHash = pool && pool.length ? C.computePoolHash(pool) : '';
    M.open(L(state, 'tableTitle'), `<div data-no-i18n="1">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:0.8rem;color:var(--ink-muted)">
        <span>${D.esc(pack ? pack.title : '')}</span><span class="pill mono">1 – 100,000,000</span>
      </div>
      ${pHash ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;padding:8px 10px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border-hairline)"><div style="min-width:0"><div style="font-size:var(--ui-caption, 12px);font-weight:700;color:var(--ink-muted)">${D.esc(L(state, 'poolHashLbl'))}</div><div class="pf-kv-val" style="font-size:var(--ui-caption, 12px)">${D.esc(pHash)}</div></div><button type="button" class="btn-ghost pf-mini-btn" data-pf-copy="${D.esc(pHash)}">${D.esc(L(state, 'copy'))}</button></div>` : ''}
      <div class="pf-pool-list is-no-tag" style="max-height:52vh;overflow-y:auto">${renderPoolTable(pool, null, state, true, pack?.id)}</div>
    </div>`, true);
    document.querySelectorAll('#pv-modal-body .pf-preview').forEach((button,index)=>{
      button.onclick=()=>{
        const top=button.closest('.pf-pool-list').scrollTop;
        window.PV_VAULT_INSPECT.inspect(button,state,{pack,onClose(){
          openPackTicketTableModal(pack,pool,state);
          const list=document.querySelector('#pv-modal-body .pf-pool-list');
          list.scrollTop=top;
          list.querySelectorAll('.pf-preview')[index]?.focus({preventScroll:true});
        }});
      };
    });
    document.querySelectorAll('#pv-modal-body [data-pf-copy]').forEach(function (b) { b.addEventListener('click', function () { cpText(b.getAttribute('data-pf-copy'), b, state); }); });
  }

  function bindFairnessEvents(mount, state, rerender, refresh) {
    mount.querySelectorAll('.pf-preview').forEach(button=>{
      button.onclick=()=>window.PV_VAULT_INSPECT.inspect(button,state,{history:true});
    });
    mount.querySelectorAll('[data-pf-tab]').forEach(function (b) { b.addEventListener('click', function () { state.fairTab = b.getAttribute('data-pf-tab'); state._pfEditSeed = false; state._pfSeedErr = ''; rerender(); }); });
    const form = document.getElementById('pf-lookup-form');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); state.checkRollId = (document.getElementById('acct-roll-id').value || '').trim(); state._pfLastQuery = ''; rerender(); });
    mount.querySelectorAll('[data-pf-pick-id]').forEach(function (b) { b.addEventListener('click', function () { state.checkRollId = b.getAttribute('data-pf-pick-id'); state._pfLastQuery = ''; rerender(); }); });
    mount.querySelectorAll('[data-pf-pull]').forEach(function (b) { b.addEventListener('click', function () { state.fairPullIdx = Number(b.getAttribute('data-pf-pull')) || 0; rerender(); }); });
    mount.querySelectorAll('[data-pf-copy]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); cpText(b.getAttribute('data-pf-copy'), b, state); }); });
    mount.querySelectorAll('[data-pf-reveal]').forEach(function (b) { b.addEventListener('click', function () { const res = C.revealServerSeed(); if (res.ok) { window.PV_FEEDBACK.flash(state,L(state, 'seedRevealed')); if (refresh) refresh(true); else rerender(); } }); });
    mount.querySelectorAll('[data-pf-nav]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.getAttribute('data-pf-nav') === 'vault') { state.view = 'vault'; if (refresh) refresh(); }
        else { state.acctTab = 'activity'; state.activitySub = 'history'; rerender(); }
      });
    });
    const ed = document.getElementById('pf-edit-seed-btn'), sv = document.getElementById('acct-seed-save'), cc = document.getElementById('acct-seed-cancel');
    if (ed) ed.addEventListener('click', function () { state._pfEditSeed = true; state._pfSeedErr = ''; state._pfSeedDraft = C.getPublicState().clientSeed; rerender(); });
    if (cc) cc.addEventListener('click', function () { state._pfEditSeed = false; state._pfSeedErr = ''; state._pfSeedDraft = null; rerender(); });
    if (sv) sv.addEventListener('click', function () {
      const val = document.getElementById('acct-seed-in').value;
      const r = C.changeClientSeed(val, state);
      if (r.ok) { state._pfEditSeed = false; state._pfSeedErr = ''; state._pfSeedDraft = null; window.PV_FEEDBACK.flash(state,L(state, 'seedSaved')); if(refresh)refresh(true); else rerender(); }
      else { state._pfSeedDraft = val; state._pfSeedErr = seedErrMsg(state, r.err); rerender(); }
    });
    const ch = document.getElementById('pf-client-hist-btn'), sh = document.getElementById('pf-server-hist-btn');
    if (ch) ch.addEventListener('click', function () { openSeedHistoryModal('client', state); });
    if (sh) sh.addEventListener('click', function () { openSeedHistoryModal('server', state); });
  }

  return {
    nextOrderId: C.nextOrderId, prepareOrderRolls: C.prepareOrderRolls, commitOrderRolls: C.commitOrderRolls,
    allocateDrawRoll: C.allocateDrawRoll, changeClientSeed: C.changeClientSeed,
    validateSeedStr: C.validateSeedStr, computePoolHash: C.computePoolHash,
    revealServerSeed: C.revealServerSeed, lookupOrderPulls: C.lookupOrderPulls, evaluateProof: C.evaluateProof,
    renderFairnessPage: renderFairnessPage, bindFairnessEvents: bindFairnessEvents,
    openClientSeedModal: openClientSeedModal, openPackTicketTableModal: openPackTicketTableModal,
    getState: C.getPublicState
  };
})();

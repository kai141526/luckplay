// V10.9.6 · PROVABLY FAIR CORE ENGINE (FIPS 180-4 SHA-256 · RFC 2104 HMAC-SHA256 · 53-Bit u21hi+u32lo · Atomic Pre-Draw PoolHash Binding)
window.PV_FAIRNESS_CORE = (function () {
  'use strict';
  const D = window.PV_DATA, T1E8 = 100000000, REJECT_LIMIT = 9007199200000000;
  const ALGO_ID = 'HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8';
  const K256 = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);
  const utf8Enc = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  function toBytes(s) {
    if (s instanceof Uint8Array) return s;
    const str = String(s == null ? '' : s);
    if (utf8Enc) return utf8Enc.encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        const c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00); i++; }
        else c = 0xFFFD;
      } else if (c >= 0xD800 && c <= 0xDFFF) { c = 0xFFFD; }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 0x3F), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
    return new Uint8Array(out);
  }
  function sha256Bytes(msg) {
    const m = toBytes(msg), l = m.length, bits = l * 8;
    const padLen = ((l + 9 + 63) >> 6) << 6, buf = new Uint8Array(padLen);
    buf.set(m); buf[l] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(bits / 4294967296), false);
    dv.setUint32(padLen - 4, bits >>> 0, false);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const w = new Uint32Array(64);
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i-15] >>> 7) | (w[i-15] << 25)) ^ ((w[i-15] >>> 18) | (w[i-15] << 14)) ^ (w[i-15] >>> 3);
        const s1 = ((w[i-2] >>> 17) | (w[i-2] << 15)) ^ ((w[i-2] >>> 19) | (w[i-2] << 13)) ^ (w[i-2] >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
      }
      let a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + maj) >>> 0;
        h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
      }
      H[0]=(H[0]+a)>>>0; H[1]=(H[1]+b)>>>0; H[2]=(H[2]+c)>>>0; H[3]=(H[3]+d)>>>0;
      H[4]=(H[4]+e)>>>0; H[5]=(H[5]+f)>>>0; H[6]=(H[6]+g)>>>0; H[7]=(H[7]+h)>>>0;
    }
    const out = new Uint8Array(32), od = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) od.setUint32(i * 4, H[i], false);
    return out;
  }
  function hex(bytes) { let s = ''; for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return s; }
  function sha256Hex(str) { return hex(sha256Bytes(str)); }
  function hmacSha256Bytes(keyStr, msgStr) {
    let k = toBytes(keyStr); if (k.length > 64) k = sha256Bytes(k);
    const ipad = new Uint8Array(64), opad = new Uint8Array(64);
    for (let i = 0; i < 64; i++) { const b = k[i] || 0; ipad[i] = b ^ 0x36; opad[i] = b ^ 0x5c; }
    const m = toBytes(msgStr), inner = new Uint8Array(64 + m.length); inner.set(ipad); inner.set(m, 64);
    const ih = sha256Bytes(inner), outer = new Uint8Array(96); outer.set(opad); outer.set(ih, 64);
    return sha256Bytes(outer);
  }
  function computeRoll(serverSeed, clientSeed, nonce) {
    const base = String(clientSeed || '') + ':' + String(Number(nonce) || 0);
    for (let ctr = 0; ; ctr++) {
      const dg = hmacSha256Bytes(serverSeed, ctr ? (base + ':' + ctr) : base);
      const dv = new DataView(dg.buffer), hi = dv.getUint32(0, false), lo = dv.getUint32(4, false);
      const v53 = (hi >>> 11) * 4294967296 + lo;
      if (v53 < REJECT_LIMIT) return (v53 % T1E8) + 1;
    }
  }
  function randHex(bytesLen) {
    if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') throw new Error('CSPRNG_UNAVAILABLE');
    const a = new Uint8Array(bytesLen || 32);
    window.crypto.getRandomValues(a);
    return hex(a);
  }
  function validateSeedStr(raw) {
    const s = String(raw == null ? '' : raw);
    if (/[\u0000-\u001F\u007F\uD800-\uDFFF]/.test(s)) return { ok: false, err: 'INVALID_CHARS' };
    const next = s.trim();
    if (!next) return { ok: false, err: 'EMPTY' };
    if (next.length > 64) return { ok: false, err: 'TOO_LONG' };
    return { ok: true, seed: next };
  }
  function canonicalRanges(snap) {
    return (snap || []).map(function (r) {
      return { skuId: String(r.id || r.skuId || ''), title: String(r.commitTitle || r.title || ''), start: Number(r._tStart || r.start || 0), end: Number(r._tEnd || r.end || 0) };
    });
  }
  function computePoolHash(snap) { return sha256Hex(JSON.stringify(canonicalRanges(snap))); }

  // Prototype-only fixture seeds (offline file:// simulation; production generates & stores server seeds strictly in server-side KMS)
  const PREV_SEED = '3b47bece06d8a06803839788fb26122acb7024b90d8feef2aff4304d8034cc4a';
  let activeSecret = 'c2e03a400d2fb582a4d652962722f3f041f0901f49d229ba86732d993ab923cf';
  const STATE = {
    clientSeed: 'collector-kl-20261207',
    clientSeedPulls: 42,
    clientSeedHistory: [{ seed: 'kl-starter-20261128', changedAt: '2026-12-07 10:15', pulls: 14 }],
    activeServerSeedId: 'ss-live-02',
    activeServerSeedHash: sha256Hex(activeSecret),
    nonceNext: 2,
    activeDrawCount: 1,
    serverSeedHistory: [
      { id: 'ss-prev-01', serverSeed: PREV_SEED, serverSeedHash: sha256Hex(PREV_SEED), revealedAt: '2026-12-08 13:55', pulls: 41 }
    ]
  };
  // Immutable archived pool catalog for historical seeded fixtures (decoupled from live D.POOL_ITEMS mutations)
  const ARCHIVED_SEED_SKUS = Object.freeze({
    i18: { id: 'i18', sku: 'PKM-S6A-095-P10', title: 'PSA 10 Umbreon VMAX Alt #095', tier: 'chase', valRM: 2600, year: 2021, slots: 5, setCode: 'S6a', cardRarity: 'HR', gradeEntity: 'PSA', gradeScore: '10', img: './assets/raw-card-umbreon.png', rawArt: './assets/raw-card-umbreon.png' },
    i2:  { id: 'i2',  sku: 'PKM-SVP-085-P10', title: 'PSA 10 Pikachu Grey Felt Hat', tier: 'chase', valRM: 1850, year: 2023, slots: 5, setCode: 'SVP', cardRarity: 'Promo', gradeEntity: 'PSA', gradeScore: '10', img: './assets/raw-card-felt-hat.png', rawArt: './assets/raw-card-felt-hat.png' },
    i16: { id: 'i16', sku: 'PKM-S12-110-P10', title: 'PSA 10 Lugia V Alt #110', tier: 'chase', valRM: 1480, year: 2022, slots: 5, setCode: 'S12', cardRarity: 'SA', gradeEntity: 'PSA', gradeScore: '10', img: './assets/raw-card-lugia.png', rawArt: './assets/raw-card-lugia.png' },
    i14: { id: 'i14', sku: 'PKM-SV4A-347-C10', title: 'CGC 10 Mew ex SAR #347', tier: 'epic', valRM: 690, year: 2023, slots: 5, setCode: 'SV4a', cardRarity: 'SAR', gradeEntity: 'CGC', gradeScore: '10', img: './assets/raw-card-mew.png', rawArt: './assets/raw-card-mew.png' },
    i3:  { id: 'i3',  sku: 'PKM-SV4A-349-P10', title: 'PSA 10 Charizard ex SAR #349', tier: 'epic', valRM: 420, year: 2023, slots: 5, setCode: 'SV4a', cardRarity: 'SAR', gradeEntity: 'PSA', gradeScore: '10', img: './assets/raw-card-charizard.png', rawArt: './assets/raw-card-charizard.png' },
    i6:  { id: 'i6',  sku: 'PKM-S12A-221-RAW', title: 'Mewtwo VSTAR SAR (Raw NM)', tier: 'rare', valRM: 95, year: 2022, slots: 1, setCode: 'S12a', cardRarity: 'SAR', gradeEntity: '', gradeScore: '', img: './assets/raw-card-mewtwo.png', rawArt: '' },
    i7:  { id: 'i7',  sku: 'PKM-S8B-245-RAW', title: 'Umbreon VMAX CSR (Raw NM)', tier: 'rare', valRM: 68, year: 2021, slots: 1, setCode: 'S8b', cardRarity: 'CSR', gradeEntity: '', gradeScore: '', img: './assets/raw-card-umbreon-csr.png', rawArt: '' },
    i9:  { id: 'i9',  sku: 'PKM-SV2A-173-RAW', title: 'Pikachu 151 AR (Raw NM)', tier: 'base', valRM: 32, year: 2023, slots: 1, setCode: 'SV2a', cardRarity: 'AR', gradeEntity: '', gradeScore: '', img: './assets/raw-card-pikachu151.png', rawArt: '' },
    i10: { id: 'i10', sku: 'PKM-SV2A-169-RAW', title: 'Charmeleon AR JP (Raw NM)', tier: 'base', valRM: 18, year: 2023, slots: 1, setCode: 'SV2a', cardRarity: 'AR', gradeEntity: '', gradeScore: '', img: './assets/raw-card-charmeleon.png', rawArt: '' },
    i12: { id: 'i12', sku: 'PKM-PRM-006-RAW', title: 'Eevee Promo Holo (Raw NM)', tier: 'base', valRM: 6, year: 2024, slots: 1, setCode: 'SV-P', cardRarity: 'Promo', gradeEntity: '', gradeScore: '', img: './assets/raw-card-eevee.png', rawArt: '' }
  });
  function freezePoolRows(rows) { return Object.freeze(rows.map(function (r) { return Object.freeze(r); })); }
  const ARCHIVED_SEED_POOLS = Object.freeze({
    'crown-chase@v14': freezePoolRows([
      ['i18',1,72078],['i2',72079,173377],['i16',173378,300000],['i14',300001,1208108],['i3',1208109,2700000],
      ['i6',2700001,7706135],['i7',7706136,14700000],['i9',14700001,25216438],['i10',25216439,43912329],['i12',43912330,100000000]
    ]),
    'pkm-vintage@v12': freezePoolRows([
      ['i18',1,108117],['i2',108118,260065],['i16',260066,450000],['i14',450001,1585135],['i3',1585136,3450000],
      ['i6',3450001,9499080],['i7',9499081,17950000],['i9',17950001,28065753],['i10',28065754,46049315],['i12',46049316,100000000]
    ]),
    'pkm-starter@v14': freezePoolRows([
      ['i18',1,19221],['i2',19222,46234],['i16',46235,80000],['i14',80001,420541],['i3',420542,980000],
      ['i6',980001,3483067],['i7',3483068,6980000],['i9',6980001,18448219],['i10',18448220,38836164],['i12',38836165,100000000]
    ])
  });
  function buildArchivedPool(key) {
    const rows = ARCHIVED_SEED_POOLS[key];
    if (!rows) return null;
    return rows.map(function (t, i) {
      const base = ARCHIVED_SEED_SKUS[t[0]] || { id: t[0], sku: t[0], title: t[0], tier: 'base', valRM: 0 };
      const w = t[2] - t[1] + 1;
      return Object.assign({}, base, { idx: i, _tStart: t[1], _tEnd: t[2], odds: (w / 1000000).toFixed(4) + '%' });
    });
  }
  // Immutable historical fixture commitments (original poolVer & poolHash archived independently of live pool mutations)
  const SEEDED_FIXTURES = {
    'UNB-42091': { packId: 'crown-chase', poolVer: 'v14', poolHash: '7e1b33068dfaa27b3e66abd8ed27ca17bc8a0bb849e8c2fb11d505f4e310bb5d', serverSeedId: 'ss-live-02', nonce: 1, ticket: 1507686, skuId: 'i3' },
    'UNB-42089': { packId: 'pkm-vintage', poolVer: 'v12', poolHash: '4a55946ded9a630024f4bd0aeb12d26e5e9a18261168bbca64d1f0ecbd7717af', serverSeedId: 'ss-prev-01', nonce: 41, ticket: 240865, skuId: 'i2' },
    'UNB-42087': { packId: 'pkm-starter', poolVer: 'v14', poolHash: '6f1b7d14b8912c96a9a1debae41ba51c1c023c31bc691cc7e58207e526074e65', serverSeedId: 'ss-prev-01', nonce: 34, ticket: 2652774, skuId: 'i6' },
    'UNB-42081': { packId: 'pkm-starter', poolVer: 'v14', poolHash: '6f1b7d14b8912c96a9a1debae41ba51c1c023c31bc691cc7e58207e526074e65', serverSeedId: 'ss-prev-01', nonce: 30, ticket: 25599001, skuId: 'i10' },
    'UNB-42072': { packId: 'crown-chase', poolVer: 'v14', poolHash: '7e1b33068dfaa27b3e66abd8ed27ca17bc8a0bb849e8c2fb11d505f4e310bb5d', serverSeedId: 'ss-prev-01', nonce: 29, ticket: 1959166, skuId: 'i3' },
    'UNB-42068': { packId: 'crown-chase', poolVer: 'v14', poolHash: '7e1b33068dfaa27b3e66abd8ed27ca17bc8a0bb849e8c2fb11d505f4e310bb5d', serverSeedId: 'ss-prev-01', nonce: 13, ticket: 17627831, skuId: 'i9' }
  };
  const COMMITMENTS = Object.create(null);
  function registerCommitmentOnce(recId, entry) {
    if (!recId || Object.prototype.hasOwnProperty.call(COMMITMENTS, recId)) return false;
    COMMITMENTS[recId] = Object.freeze(entry);
    return true;
  }
  let seededDone = false, drawOrderSeq = 42091;

  function clonePoolSnapshot(pool) {
    const SM = window.PV_SKU_META;
    return (pool || []).map(function (r, i) {
      const row = {
        ...window.PV_CARD_BACK.snapshot(r),condition:r.condition,commitTitle:r.commitTitle,revision:r.revision,
        idx: i, id: r.id, sku: r.sku || r.id, title: r.title, tier: r.tier, valRM: r.valRM, odds: r.odds,
        _tStart: r._tStart, _tEnd: r._tEnd, img: r.img, rawArt: r.rawArt,
        gradeEntity: r.gradeEntity, gradeScore: r.gradeScore,
        year: r.year, slots: r.slots, setCode: r.setCode, cardRarity: r.cardRarity
      };
      if (!r.commitTitle && SM && SM.enrichItem && (!row.year || !row.setCode || !row.cardRarity)) SM.enrichItem(row);
      return row;
    });
  }
  function ensurePoolCommitment(packOrId, poolArg) {
    const p = (typeof packOrId === 'string')
      ? ((D && D.PACKS && D.PACKS.find(function (x) { return x.id === packOrId; })) || null)
      : (packOrId || null);
    const pool = Array.isArray(poolArg) ? poolArg : (p && D && D.getPoolForPack ? D.getPoolForPack(p.id) : []);
    const poolVer = (p && p.poolVer) || 'v14';
    const poolHash = pool.length ? computePoolHash(pool) : '';
    return { packId: p ? p.id : '', poolVer: poolVer, poolHash: poolHash, pool: pool };
  }
  function findServerSeedRecord(id, hash) {
    if (!id || !hash) return null;
    if (id === STATE.activeServerSeedId && hash === STATE.activeServerSeedHash) {
      return { id: STATE.activeServerSeedId, serverSeed: null, serverSeedHash: STATE.activeServerSeedHash, revealed: false };
    }
    const old = STATE.serverSeedHistory.find(function (x) { return x.id === id && x.serverSeedHash === hash; });
    return old ? { id: old.id, serverSeed: old.serverSeed, serverSeedHash: old.serverSeedHash, revealed: true, revealedAt: old.revealedAt } : null;
  }

  // Hydrate shipped demo receipts ONCE using static archived SEEDED_FIXTURES (never re-derives commitment hash from mutated pools)
  function initSeededHistoryOnce() {
    if (seededDone || !D || !Array.isArray(D.PACK_HISTORY)) return;
    seededDone = true;
    const prevHash = STATE.serverSeedHistory[0].serverSeedHash;
    Object.keys(SEEDED_FIXTURES).forEach(function (fid) {
      const fx = SEEDED_FIXTURES[fid];
      const snap = buildArchivedPool(fx.packId + '@' + fx.poolVer) || [];
      const srvHash = fx.serverSeedId === STATE.activeServerSeedId ? STATE.activeServerSeedHash : prevHash;
      registerCommitmentOnce(fid, {
        serverSeedId: fx.serverSeedId, serverSeedHash: srvHash,
        poolVer: fx.poolVer, poolHash: fx.poolHash,
        nonce: fx.nonce, ticket: fx.ticket, skuId: fx.skuId
      });
      const h = D.PACK_HISTORY.find(function (r) { return r.id === fid; });
      if (h) {
        h.orderId = h.orderId || h.id; h.seqNo = h.seqNo || 1; h.poolVer = fx.poolVer;
        h.serverSeedId = fx.serverSeedId; h.serverSeedHash = srvHash;
        h.poolSnapshot = snap; h.poolHash = fx.poolHash; h._pfHydrated = true;
      }
    });
  }

  function nextOrderId() { drawOrderSeq += 1; return 'UNB-' + drawOrderSeq; }

  // Atomic two-phase order roll preparation: binds ALL 1..N pulls to ONE displayed poolVer & poolHash BEFORE wallet debit
  function prepareOrderRolls(pack, displayedPool, qty, state, expectedPoolHash, skuAvailFn) {
    initSeededHistoryOnce();
    const n = Math.min(5, Math.max(1, Number(qty) || 1));
    const rawSeed = (state && state.clientSeed != null) ? state.clientSeed : STATE.clientSeed;
    const chk = validateSeedStr(rawSeed);
    if (!chk.ok) return { ok: false, err: 'INVALID_CLIENT_SEED', detail: chk.err };
    if (!Array.isArray(displayedPool) || !displayedPool.length) return { ok: false, err: 'EMPTY_POOL' };
    const snap = clonePoolSnapshot(displayedPool);
    const poolHash = computePoolHash(snap);
    if (expectedPoolHash && poolHash !== expectedPoolHash) return { ok: false, err: 'POOL_HASH_MISMATCH' };
    const poolVer = (pack && pack.poolVer) || 'v14';
    const orderId = 'UNB-' + (drawOrderSeq + 1);
    const cSeed = chk.seed, rolls = [], skuNeed = Object.create(null);
    for (let i = 0; i < n; i++) {
      const histId = n > 1 ? (orderId + '-' + (i + 1)) : orderId;
      if (Object.prototype.hasOwnProperty.call(COMMITMENTS, histId)) return { ok: false, err: 'DUPLICATE_COMMITMENT_ID' };
      const nonce = STATE.nonceNext + i;
      const ticket = computeRoll(activeSecret, cSeed, nonce);
      const picked = D.pickByTicket(snap, ticket);
      if (!picked) return { ok: false, err: 'TICKET_PICK_FAILED' };
      skuNeed[picked.id] = (skuNeed[picked.id] || 0) + 1;
      if (typeof skuAvailFn === 'function' && skuNeed[picked.id] > skuAvailFn(picked.id)) {
        return { ok: false, err: 'INSUFFICIENT_POOL_STOCK', skuId: picked.id };
      }
      rolls.push({
        histId: histId, orderId: orderId, seqNo: i + 1, nonce: nonce, ticket: ticket, clientSeed: cSeed,
        serverSeedId: STATE.activeServerSeedId, serverSeedHash: STATE.activeServerSeedHash,
        poolVer: poolVer, poolHash: poolHash, poolSnapshot: snap, picked: picked
      });
    }
    return { ok: true, orderId: orderId, clientSeed: cSeed, poolVer: poolVer, poolHash: poolHash, rolls: rolls };
  }
  function commitOrderRolls(plan) {
    if (!plan || !plan.ok || !Array.isArray(plan.rolls) || !plan.rolls.length) return false;
    const seen = Object.create(null);
    for (let i = 0; i < plan.rolls.length; i++) {
      const r = plan.rolls[i];
      if (!r || !r.histId || r.nonce !== STATE.nonceNext + i || r.serverSeedId !== STATE.activeServerSeedId) return false;
      if (seen[r.histId] || Object.prototype.hasOwnProperty.call(COMMITMENTS, r.histId)) return false;
      seen[r.histId] = true;
    }
    drawOrderSeq += 1;
    STATE.clientSeed = plan.clientSeed;
    STATE.nonceNext += plan.rolls.length;
    STATE.activeDrawCount += plan.rolls.length;
    STATE.clientSeedPulls += plan.rolls.length;
    plan.rolls.forEach(function (r) {
      registerCommitmentOnce(r.histId, {
        serverSeedId: r.serverSeedId, serverSeedHash: r.serverSeedHash,
        poolVer: r.poolVer, poolHash: r.poolHash,
        nonce: r.nonce, ticket: r.ticket, skuId: r.picked ? r.picked.id : ''
      });
    });
    return true;
  }
  function allocateDrawRoll(pack, pool, state, orderId, seqNo, histId) {
    const plan = prepareOrderRolls(pack, pool, 1, state);
    if (!plan.ok) return plan;
    const r = plan.rolls[0];
    if (orderId) r.orderId = orderId;
    if (seqNo) r.seqNo = seqNo;
    if (histId) r.histId = histId;
    if (Object.prototype.hasOwnProperty.call(COMMITMENTS, r.histId)) return { ok: false, err: 'DUPLICATE_COMMITMENT_ID' };
    commitOrderRolls(plan);
    return Object.assign({ ok: true }, r);
  }
  function changeClientSeed(nextRaw, state) {
    const chk = validateSeedStr(nextRaw);
    if (!chk.ok) return chk;
    if (chk.seed === STATE.clientSeed) return { ok: false, err: 'UNCHANGED' };
    STATE.clientSeedHistory.unshift({ seed: STATE.clientSeed, changedAt: new Date().toISOString().slice(0, 16).replace('T', ' '), pulls: STATE.clientSeedPulls });
    STATE.clientSeed = chk.seed;
    STATE.clientSeedPulls = 0;
    if (state) state.clientSeed = chk.seed;
    return { ok: true, seed: chk.seed };
  }
  function revealServerSeed() {
    if (STATE.activeDrawCount < 1) return { ok: false, err: 'UNUSED_SEED' };
    let nextSecret;
    try { nextSecret = randHex(32); } catch (_) { return { ok: false, err: 'CSPRNG_UNAVAILABLE' }; }
    const prev = {
      id: STATE.activeServerSeedId, serverSeed: activeSecret,
      serverSeedHash: STATE.activeServerSeedHash,
      revealedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      pulls: STATE.activeDrawCount
    };
    STATE.serverSeedHistory.unshift(prev);
    activeSecret = nextSecret;
    STATE.activeServerSeedId = 'ss-live-' + String(STATE.serverSeedHistory.length + 2).padStart(2, '0');
    STATE.activeServerSeedHash = sha256Hex(activeSecret);
    STATE.nonceNext = 1;
    STATE.activeDrawCount = 0;
    return { ok: true, revealed: prev, nextHash: STATE.activeServerSeedHash };
  }
  function lookupOrderPulls(query) {
    initSeededHistoryOnce();
    const q = String(query || '').trim().toUpperCase();
    if (!q) return { pulls: [], matchedIndex: 0 };
    const exact = window.PV_ORDER_HISTORY.pulls().filter(function (h) { return h.id.toUpperCase() === q || (h.orderId && h.orderId.toUpperCase() === q); });
    if (!exact.length) return { pulls: [], matchedIndex: 0 };
    const oid = (exact[0].orderId || exact[0].id).toUpperCase();
    const pulls = window.PV_ORDER_HISTORY.pulls().filter(function (h) { return (h.orderId || h.id).toUpperCase() === oid; }).sort(function (a, b) { return (a.seqNo || 1) - (b.seqNo || 1); });
    const exactIdx = pulls.findIndex(function (h) { return h.id.toUpperCase() === q; });
    return { pulls: pulls, matchedIndex: exactIdx >= 0 ? exactIdx : 0 };
  }
  function evaluateProof(rec) {
    const commit = (rec && Object.prototype.hasOwnProperty.call(COMMITMENTS, rec.id)) ? COMMITMENTS[rec.id] : null;
    const hasCommitment = !!commit;
    const srv = findServerSeedRecord(rec.serverSeedId, rec.serverSeedHash);
    const seedKnown = !!(srv && hasCommitment && commit.serverSeedId === rec.serverSeedId && commit.serverSeedHash === rec.serverSeedHash);
    const revealed = !!(seedKnown && srv.revealed && srv.serverSeed);
    const hasSnapshot = Array.isArray(rec.poolSnapshot) && rec.poolSnapshot.length > 0;
    const snap = hasSnapshot ? rec.poolSnapshot : [];
    const computedPoolHash = hasSnapshot ? computePoolHash(snap) : '';
    const verOk = !!(hasCommitment && !!rec.poolVer && rec.poolVer === commit.poolVer);
    const poolHashOk = !!(hasCommitment && verOk && hasSnapshot && computedPoolHash === commit.poolHash && rec.poolHash === commit.poolHash);
    let hashOk = false, rollOk = false, computed = null;
    if (revealed) {
      hashOk = sha256Hex(srv.serverSeed) === rec.serverSeedHash && commit.serverSeedHash === rec.serverSeedHash;
      computed = computeRoll(srv.serverSeed, rec.seed, rec.nonce);
      rollOk = computed === Number(rec.ticket) && commit.ticket === Number(rec.ticket) && commit.nonce === Number(rec.nonce);
    }
    const hitRow = hasSnapshot ? (snap.find(function (r) { return Number(rec.ticket) >= r._tStart && Number(rec.ticket) <= r._tEnd; }) || null) : null;
    // Project the authorized display separately. Never edit the committed ticket fields.
    const display=snap.map(x=>{
      const shown={...x};
      // Another pull in this order has its own media decision. Never expose its raw snapshot.
      if(x!==hitRow||!poolHashOk||commit?.ticket!==rec.ticket||commit?.skuId!==x.id||x.id!==rec.skuId){
        delete shown.approvedReverse; delete shown.back_media_id; return shown;
      }
      const owned=D.VAULT_ITEMS.find(o=>o.historyId===rec.id);
      if(rec.sku===x.sku&&x.commitTitle)shown.title=rec.item;
      if(!window.PV_CARD_BACK.approvedBack(rec,window.PV_SLAB.parseGrade(rec))||
         rec.sku!==x.sku||x.back_media_id!==rec.back_media_id||rec.revision!==x.revision||
         (owned&&(!window.PV_CARD_BACK.approvedBack(owned,window.PV_SLAB.parseGrade(owned))||owned.back_media_id!==rec.back_media_id))){
        delete shown.approvedReverse; delete shown.back_media_id;
      }
      else Object.assign(shown,window.PV_CARD_BACK.snapshot(x));
      return shown;
    });
    const rangeOk = !!((!rec.sku||rec.sku===hitRow?.sku)&&hasCommitment && hasSnapshot && poolHashOk && hitRow && rec.skuId && hitRow.id === rec.skuId && commit.skuId === rec.skuId);
    return {
      hasCommitment: hasCommitment, seedKnown: seedKnown, revealed: revealed, hasSnapshot: hasSnapshot,
      serverSeed: revealed ? srv.serverSeed : null, serverSeedHash: rec.serverSeedHash || '',
      poolHash: hasCommitment ? commit.poolHash : (rec.poolHash || ''), computedPoolHash: computedPoolHash,
      poolHashOk: poolHashOk, computed: computed, hashOk: hashOk, rollOk: rollOk, rangeOk: rangeOk,
      allPass: hasCommitment && seedKnown && revealed && hasSnapshot && hashOk && rollOk && poolHashOk && rangeOk,
      hitRow: hitRow ? display[snap.indexOf(hitRow)] : null, snapshot: display
    };
  }
  function verifyPull(recOrId) {
    initSeededHistoryOnce();
    const rec = (typeof recOrId === 'string')
      ? (function () { const lu = lookupOrderPulls(recOrId); return lu.pulls[lu.matchedIndex] || null; })()
      : recOrId;
    if (!rec) return { allOk: false, allPass: false, orderOk: false };
    const ev = evaluateProof(rec);
    return Object.assign({}, ev, { allOk: ev.allPass, orderOk: !!(rec.orderId || rec.id) });
  }
  function getPublicState() {
    initSeededHistoryOnce();
    return {
      clientSeed: STATE.clientSeed, clientSeedPulls: STATE.clientSeedPulls,
      clientSeedHistory: STATE.clientSeedHistory.slice(),
      activeServerSeedId: STATE.activeServerSeedId, activeServerSeedHash: STATE.activeServerSeedHash,
      nonceNext: STATE.nonceNext, activeDrawCount: STATE.activeDrawCount,
      serverSeedHistory: STATE.serverSeedHistory.slice()
    };
  }

  initSeededHistoryOnce();
  return {
    ALGO_ID: ALGO_ID, T1E8: T1E8, REJECT_LIMIT: REJECT_LIMIT, ARCHIVED_SEED_POOLS: ARCHIVED_SEED_POOLS,
    sha256Hex: sha256Hex, computeRoll: computeRoll, computePoolHash: computePoolHash, canonicalRanges: canonicalRanges,
    clonePoolSnapshot: clonePoolSnapshot, ensurePoolCommitment: ensurePoolCommitment, validateSeedStr: validateSeedStr,
    initSeededHistoryOnce: initSeededHistoryOnce, nextOrderId: nextOrderId,
    prepareOrderRolls: prepareOrderRolls, commitOrderRolls: commitOrderRolls,
    allocateDrawRoll: allocateDrawRoll, changeClientSeed: changeClientSeed,
    revealServerSeed: revealServerSeed, lookupOrderPulls: lookupOrderPulls,
    evaluateProof: evaluateProof, verifyPull: verifyPull, getPublicState: getPublicState
  };
})();

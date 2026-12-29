/* Luckplay Internal Web Demo — Fullscreen 5-Step WebGL2 Cinema Reveal Theater
 * Uses shared prototype-unbox-shaders.js, prototype-unbox-timeline.js & prototype-audio-fx.js
 * with exact production .lp-theater-root / .bt DOM + CSS from theme.css.
 */
(function () {
  'use strict';

  var GUARD_MS = 450;
  var RANK_MAP = { base: 0, rare: 1, epic: 2, chase: 3 };
  var IMG_BASE = '../shared/prototype/assets/';

  var L10N = {
    'zh-Hans': {
      year: '年份', grade: '评级', tier: '奖池等级',
      t_base: '基础', t_rare: '稀有', t_epic: '史诗', t_chase: '传说',
      demo: '试抽', packOf: '第 {i} / {n} 包',
      skipAnim: '跳过动画', skipOne: '跳过本包', skipAll: '全部跳过',
      storeLater: '稍后决定', inVaultSub: '存入藏品库', sellBack: '立即卖回',
      nextPack: '下一包 →', viewSummary: '查看汇总', tryAgain: '再试抽一次', drawAgain: '再来一单',
      ribSold: '已售出', ribVault: '已存藏品库',
      sumTitle: '本次开包汇总', demoSumTitle: '试抽示例 · 不计入藏品库',
      sumHint: '全部战利品已存入藏品库，可随时卖回、折现或合箱发货。',
      demoHint: '免费试抽不扣余额、不入库，与实抽共享同一套 1 亿票段概率表。',
      totalFmv: '合计 FMV', goVault: '前往藏品库', backPack: '返回卡包', close: '关闭',
    },
    'zh-Hant': {
      year: '年份', grade: '鑑定', tier: '獎池等級',
      t_base: '基礎', t_rare: '稀有', t_epic: '史詩', t_chase: '傳說',
      demo: '試抽', packOf: '第 {i} / {n} 包',
      skipAnim: '跳過動畫', skipOne: '跳過本包', skipAll: '全部跳過',
      storeLater: '稍後決定', inVaultSub: '存入藏品庫', sellBack: '立即賣回',
      nextPack: '下一包 →', viewSummary: '檢視彙總', tryAgain: '再試抽一次', drawAgain: '再來一單',
      ribSold: '已售出', ribVault: '已存藏品庫',
      sumTitle: '本次開包彙總', demoSumTitle: '試抽範例 · 不計入藏品庫',
      sumHint: '全部戰利品已存入藏品庫，可隨時賣回、折現或合箱發貨。',
      demoHint: '免費試抽不扣餘額、不入庫，與實抽共享同一套 1 億票段機率表。',
      totalFmv: '合計 FMV', goVault: '前往藏品庫', backPack: '返回卡包', close: '關閉',
    },
    en: {
      year: 'YEAR', grade: 'GRADE', tier: 'PRIZE TIER',
      t_base: 'Base', t_rare: 'Rare', t_epic: 'Epic', t_chase: 'Chase',
      demo: 'DEMO', packOf: 'Pack {i} / {n}',
      skipAnim: 'Reveal Now', skipOne: 'Reveal Now', skipAll: 'Skip All',
      storeLater: 'Decide Later', inVaultSub: 'Keep in Vault', sellBack: 'Sell Back',
      nextPack: 'Next Pack →', viewSummary: 'View Summary', tryAgain: 'Try Again (Demo)', drawAgain: 'Open Again',
      ribSold: 'SOLD', ribVault: 'IN VAULT',
      sumTitle: 'PULL SUMMARY', demoSumTitle: 'DEMO PULL SUMMARY',
      sumHint: 'All pulled cards have been saved to your Vault.',
      demoHint: 'Demo mode uses the exact same 100M ticket pool with zero balance charge.',
      totalFmv: 'Total FMV', goVault: 'Go to Vault', backPack: 'Back to Pack', close: 'Close',
    },
    th: {
      year: 'ปี', grade: 'เกรด', tier: 'ระดับรางวัล',
      t_base: 'ทั่วไป', t_rare: 'หายาก', t_epic: 'หายากมาก', t_chase: 'รางวัลใหญ่',
      demo: 'ทดลอง', packOf: 'ซอง {i} / {n}',
      skipAnim: 'ดูผลเลย', skipOne: 'ดูผลเลย', skipAll: 'ข้ามทั้งหมด',
      storeLater: 'เก็บไว้ก่อน', inVaultSub: 'เก็บในคลัง', sellBack: 'ขายคืน',
      nextPack: 'ซองถัดไป →', viewSummary: 'ดูสรุปผล', tryAgain: 'ลองเปิดอีกครั้ง', drawAgain: 'เปิดอีกครั้ง',
      ribSold: 'ขายแล้ว', ribVault: 'อยู่ในคลัง',
      sumTitle: 'สรุปผลการเปิดซอง', demoSumTitle: 'สรุปผลโหมดทดลอง',
      sumHint: 'การ์ดทั้งหมดถูกบันทึกเข้าคลังสะสมของคุณแล้ว',
      demoHint: 'โหมดทดลองใช้ตาราง 100 ล้านหมายเลขเดียวกันโดยไม่หักยอดเงิน',
      totalFmv: 'FMV รวม', goVault: 'ไปที่คลังสะสม', backPack: 'กลับหน้าแพ็ค', close: 'ปิด',
    },
  };

  var CLOSE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  var SKIP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 5 8 7-8 7V5Z"/><path d="M19 5v14"/></svg>';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtMoney(v) {
    return '฿' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function clamp(x) { return Math.max(0, Math.min(1, x)); }

  // ---- Lightweight WebGL2 Foil Pouch Renderer (reuses PV_UNBOX_SHADERS directly with pack.cover) ----
  function seededRng() {
    var n = 0x5041434b;
    return function () {
      n = (Math.imul(1664525, n) + 1013904223) >>> 0;
      return n / 4294967296;
    };
  }

  function unit(v) {
    var len = Math.hypot.apply(Math, v) || 1;
    return v.map(function (x) { return x / len; });
  }

  function faceNormal(a, b, c) {
    var x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
    var u = c[0] - a[0], v = c[1] - a[1], w = c[2] - a[2];
    return unit([y * w - z * v, z * u - x * w, x * v - y * u]);
  }

  function cutPoly(poly, nx, ny, mid) {
    var out = [];
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length];
      var a = p[0] * nx + p[1] * ny - mid, b = q[0] * nx + q[1] * ny - mid;
      if (a <= 0) out.push(p);
      if ((a <= 0) !== (b <= 0)) {
        out.push([p[0] + (q[0] - p[0]) * a / (a - b), p[1] + (q[1] - p[1]) * a / (a - b)]);
      }
    }
    return out;
  }

  function buildFoilMesh(rng) {
    var out = [];
    var sites = [];
    for (var i = 0; i < 44; i++) {
      sites.push([((i % 4 + 0.15 + 0.7 * rng()) / 4 - 0.5) * 0.84, ((Math.floor(i / 4) + 0.1 + 0.8 * rng()) / 11 - 0.5) * 1.22]);
    }
    function skin(p, sign, inset) {
      var x = p[0], y = p[1];
      var bulge = Math.max(0, 1 - (x / 0.42) * (x / 0.42)) * Math.max(0, 1 - (y / 0.61) * (y / 0.61));
      var z = Math.max(0.0015, 0.0065 + 0.044 * bulge - (inset || 0));
      var y4 = Math.pow(y / 0.61, 4);
      return [x * (0.94 + 0.06 * y4), y, sign * z];
    }
    sites.forEach(function (site) {
      var poly = [[-0.42, -0.61], [0.42, -0.61], [0.42, 0.61], [-0.42, 0.61]];
      for (var k = 0; k < sites.length; k++) {
        var s = sites[k];
        if (s === site) continue;
        var nx = s[0] - site[0], ny = s[1] - site[1];
        poly = cutPoly(poly, nx, ny, (nx * (site[0] + s[0]) + ny * (site[1] + s[1])) / 2);
      }
      if (!poly.length) return;
      var cx = 0, cy = 0;
      poly.forEach(function (p) { cx += p[0]; cy += p[1]; });
      var center = [cx / poly.length, cy / poly.length];
      var dir = unit(center);
      [1, -1].forEach(function (sign) {
        var speed = 0.55 + rng() * 1.75;
        var ax = unit([rng() - 0.5, rng() - 0.5, rng() - 0.5]);
        var motion = [center[0], center[1], dir[0] * speed, dir[1] * speed, sign * (0.32 + rng() * 0.95), ax[0], ax[1], ax[2], (rng() - 0.5) * 9.8];
        function pushVert(p, inset, norm, edge, isBack) {
          var xyz = skin(p, sign, inset);
          var uv = [0.5 + xyz[0] / 0.84 * 0.95, 0.5 - xyz[1] / 1.22 * 0.94];
          out.push(xyz[0], xyz[1], xyz[2], norm[0], norm[1], norm[2], uv[0], uv[1]);
          for (var m = 0; m < motion.length; m++) out.push(motion[m]);
          out.push(isBack ? -edge - 0.0001 : edge);
        }
        poly.forEach(function (a, idx) {
          var b = poly[(idx + 1) % poly.length];
          var dx = b[0] - a[0], dy = b[1] - a[1];
          var dist = Math.abs(dx * (center[1] - a[1]) - dy * (center[0] - a[0])) / (Math.hypot(dx, dy) || 1);
          var nOut = function (p) { return unit([p[0] * 0.36, p[1] * 0.19, sign]); };
          var nIn = function (p) { return unit([-p[0] * 0.36, -p[1] * 0.19, -sign]); };
          [center, a, b].forEach(function (p) { pushVert(p, 0, nOut(p), p === center ? dist : 0, false); });
          [center, b, a].forEach(function (p) { pushVert(p, 0.0022, nIn(p), p === center ? dist : 0, true); });
          var onRim = (Math.abs(a[0]) > 0.414 && Math.abs(b[0]) > 0.414) || (Math.abs(a[1]) > 0.604 && Math.abs(b[1]) > 0.604);
          if (onRim && sign === 1) {
            var rn = unit([dy, -dx, 0]);
            [[a, 1], [b, 1], [a, -1], [a, -1], [b, 1], [b, -1]].forEach(function (pair) {
              var xyz = skin(pair[0], pair[1], 0);
              var uv = [0.5 + xyz[0] / 0.84 * 0.95, 0.5 - xyz[1] / 1.22 * 0.94];
              out.push(xyz[0], xyz[1], xyz[2], rn[0], rn[1], rn[2], uv[0], uv[1]);
              for (var m = 0; m < motion.length; m++) out.push(motion[m]);
              out.push(0);
            });
          }
        });
      });
    });
    return out;
  }

  function buildGemsMesh(rng) {
    var out = [];
    for (var i = 0; i < 36; i++) {
      var angle = (i + rng()) * 2 * Math.PI / 36, x = Math.cos(angle), y = Math.sin(angle);
      var width = 0.014 + 0.034 * rng(), height = width * (1.5 + rng() * 1.9), thin = width * 0.14, speed = 0.6 + rng() * 2.25;
      var ax = unit([rng() - 0.5, rng() - 0.5, rng() - 0.5]);
      var motion = [x * 0.34, y * 0.5, 0.01, x * speed, y * speed, (rng() - 0.44) * 1.9, ax[0], ax[1], ax[2], (rng() - 0.5) * 12];
      var ring = [[-width, 0, 0], [0, 0, thin], [width * 0.85, 0, 0], [0, 0, -thin]];
      ring.forEach(function (a, j) {
        var b = ring[(j + 1) % 4];
        [[0.16 * width, height, 0], [-0.08 * width, -height * 0.62, 0]].forEach(function (tip) {
          var norm = faceNormal(a, b, tip);
          [a, b, tip].forEach(function (p) {
            out.push(p[0], p[1], p[2], norm[0], norm[1], norm[2]);
            for (var m = 0; m < motion.length; m++) out.push(motion[m]);
          });
        });
      });
    }
    return out;
  }

  function createCoverSurface(coverUrl, onReady) {
    var cv = document.createElement('canvas');
    cv.width = 512; cv.height = 740;
    var ctx = cv.getContext('2d');
    var dead = false, pending = true;

    function paintBase() {
      var grad = ctx.createLinearGradient(0, 0, 512, 740);
      grad.addColorStop(0, '#1e293b');
      grad.addColorStop(0.5, '#0f172a');
      grad.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 740);
      ctx.strokeStyle = 'rgba(245, 196, 81, 0.55)';
      ctx.lineWidth = 8;
      ctx.strokeRect(20, 20, 472, 700);
    }
    paintBase();

    var img = new Image();
    var timer = setTimeout(function () {
      if (!dead && pending) { pending = false; onReady(); }
    }, 1800);

    img.onload = function () {
      clearTimeout(timer);
      if (dead) return;
      paintBase();
      var iw = img.naturalWidth || 512, ih = img.naturalHeight || 740;
      ctx.drawImage(img, iw * 0.06, ih * 0.03, iw * 0.88, ih * 0.94, 0, 0, 512, 740);
      pending = false;
      onReady();
    };
    img.onerror = function () {
      clearTimeout(timer);
      if (!dead && pending) { pending = false; onReady(); }
    };
    img.src = coverUrl;

    return {
      cv: cv,
      get pending() { return pending; },
      destroy: function () { dead = true; clearTimeout(timer); },
    };
  }

  function mountDemoGL(container, pack, onResize) {
    var canvas = document.createElement('canvas');
    canvas.className = 'bt-gl-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    container.prepend(canvas);

    var gl = null, ctx2d = null, last = null, disposed = false;
    var w = 1, h = 1, dpr = 1;
    var tex, env, fbo, world, core, shell, glass, bits, foil, gemsVA, particles;
    var cleanup = [];
    var SH = window.PV_UNBOX_SHADERS;

    var limited = (navigator.hardwareConcurrency || 8) <= 4;
    function pixelRatio(r) { return Math.min(r, limited ? 1 : 2, (limited ? 960 : 1600) / Math.max(w, h)); }

    var surface = createCoverSurface(pack.cover, function () {
      if (disposed) return;
      if (gl && tex) {
        try { uploadTex(); } catch (_) { switchTo2D(); resize(); }
      }
      if (last) renderFrame(last);
    });

    function track(v, del) { cleanup.push(function () { gl[del](v); }); return v; }
    function program(vs, fs) {
      var prog = track(gl.createProgram(), 'deleteProgram');
      [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (pair) {
        var sh = gl.createShader(pair[0]);
        gl.shaderSource(sh, pair[1]); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh));
        gl.attachShader(prog, sh); gl.deleteShader(sh);
      });
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
      var u = { prog: prog };
      for (var i = 0; i < gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i++) {
        var name = gl.getActiveUniform(prog, i).name;
        u[name] = gl.getUniformLocation(prog, name);
      }
      return u;
    }
    function mesh(vals, layout, div) {
      var vao = track(gl.createVertexArray(), 'deleteVertexArray');
      var buf = track(gl.createBuffer(), 'deleteBuffer');
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vals), gl.STATIC_DRAW);
      var stride = layout.reduce(function (a, b) { return a + b; }, 0), off = 0;
      layout.forEach(function (n, idx) {
        gl.enableVertexAttribArray(idx);
        gl.vertexAttribPointer(idx, n, gl.FLOAT, false, stride * 4, off * 4);
        gl.vertexAttribDivisor(idx, div || 0);
        off += n;
      });
      gl.bindVertexArray(null);
      return { vao: vao, count: vals.length / stride };
    }
    function makeTex(min) {
      var tx = track(gl.createTexture(), 'deleteTexture');
      gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tx;
    }
    function uploadTex() {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, surface.cv);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    function release() { while (cleanup.length) { try { cleanup.pop()(); } catch (_) {} } }
    function switchTo2D() {
      var old = canvas;
      canvas = old.cloneNode(false);
      old.replaceWith(canvas);
      if (gl) { release(); try { gl.getExtension('WEBGL_lose_context').loseContext(); } catch (_) {} }
      gl = null;
      ctx2d = canvas.getContext('2d');
    }

    try {
      gl = SH ? canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' }) : null;
      if (!gl) { switchTo2D(); } else {
        world = program(SH.SCREEN_VS, SH.WORLD_FS);
        core = program(SH.SCREEN_VS, SH.CORE_FS);
        shell = program(SH.PACK_VS, SH.PACK_FS);
        glass = program(SH.SHARD_VS, SH.SHARD_FS);
        bits = program(SH.PARTICLE_VS, SH.PARTICLE_FS);
        var rng = seededRng();
        foil = mesh(buildFoilMesh(rng), [3, 3, 2, 2, 3, 3, 1, 1], 0);
        gemsVA = mesh(buildGemsMesh(rng), [3, 3, 3, 3, 3, 1], 0);
        var pArr = []; for (var pi = 0; pi < 260 * 4; pi++) pArr.push(rng());
        particles = mesh(pArr, [4], 1);
        tex = makeTex(gl.LINEAR_MIPMAP_LINEAR);
        uploadTex();
        env = makeTex(gl.LINEAR);
        fbo = track(gl.createFramebuffer(), 'deleteFramebuffer');
      }
    } catch (_) {
      switchTo2D();
    }

    function resize() {
      w = Math.max(1, container.clientWidth || window.innerWidth);
      h = Math.max(1, container.clientHeight || window.innerHeight);
      dpr = pixelRatio(window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      if (gl && env && fbo) {
        gl.bindTexture(gl.TEXTURE_2D, env);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, Math.max(1, canvas.width >> 1), Math.max(1, canvas.height >> 1), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, env, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
    }
    var obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function () { resize(); if (onResize) onResize(); else if (last) renderFrame(last); }) : null;
    if (obs) obs.observe(container);
    resize();

    function render2D(s) {
      if (!ctx2d) return;
      var W = canvas.width, H = canvas.height, x = W / 2, y = H * 0.485, m = s.packMat;
      ctx2d.fillStyle = '#030508'; ctx2d.fillRect(0, 0, W, H);
      var pal = [[58, 126, 137], [56, 90, 176], [138, 52, 110], [154, 112, 52]][s.tierIdx] || [58, 126, 137];
      var studio = 'rgb(' + [26, 58, 68].map(function (v, i) { return Math.round(v + (pal[i] - v) * s.tierMix); }).join(',') + ')';
      var glow = ctx2d.createRadialGradient(x, s.spotAmt ? 0 : y, 0, x, s.spotAmt ? 0 : y, H * 0.76);
      glow.addColorStop(0, s.spotAmt ? studio : '#ffe3a1'); glow.addColorStop(1, 'transparent');
      ctx2d.globalAlpha = clamp(s.spotAmt + s.burstAmt); ctx2d.fillStyle = glow; ctx2d.fillRect(0, 0, W, H);
      if (s.t < 4.5) {
        ctx2d.save(); ctx2d.translate(x, y - m[13] * H * 0.725 / -m[14]); ctx2d.rotate(-s.coreTilt);
        var sc = H * 0.725 / -m[14];
        var pw = Math.max(0.025, Math.abs(m[0])) * 0.84 * sc, ph = 1.22 * sc * Math.hypot(m[4], m[5], m[6]);
        ctx2d.globalAlpha = clamp(s.packLight * (1 - s.explode));
        ctx2d.drawImage(surface.cv, -pw / 2, -ph / 2, pw, ph);
        ctx2d.restore();
      }
      ctx2d.globalAlpha = 1;
    }

    function renderFrame(s) {
      if (disposed) return;
      last = s;
      if (!gl) { render2D(s); return; }
      var W = canvas.width, H = canvas.height, ew = Math.max(1, W >> 1), eh = Math.max(1, H >> 1);
      function f(p, x) { gl.uniform1f(p, x); }
      function use(p) { gl.useProgram(p.prog); f(p.uAspect, w / h); }
      function tri() { gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, ew, eh);
      use(world); f(world.uT, s.t); f(world.uIgnition, s.ignition); f(world.uRelease, s.release); f(world.uFlip, s.flip);
      f(world.uBurstAmt, s.burstAmt); f(world.uBloomAmt, s.bloomAmt); f(world.uSpotAmt, s.spotAmt); f(world.uFloorGlow, s.floorGlow);
      f(world.uFloorY, s.floorY != null ? s.floorY : 0.79); gl.uniform2fv(world.uCardHalf, s.cardHalf || [0.12, 0.195]);
      f(world.uCaptionHalf, s.captionHalf != null ? s.captionHalf : 0.06); f(world.uCaption, s.beatAlpha); f(world.uValue, s.valueAlpha || 0);
      gl.uniform1i(world.uTier, s.tierIdx); f(world.uTierMix, s.tierMix); f(world.uBoltAmt, s.boltAmt); f(world.uWaveT, s.waveT); tri();
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, ew, eh, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (s.coreAlpha > 0.001) {
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); use(core);
        f(core.uT, s.t); f(core.uBloomAmt, s.bloomAmt); f(core.uIgnition, s.ignition); f(core.uCoreAlpha, s.coreAlpha);
        f(core.uCoreScale, s.coreScale); f(core.uCoreTilt, s.coreTilt);
        gl.uniform2f(core.uCoreCenter, 0.5, 0.515 + s.packMat[13] * 0.725 / -s.packMat[14]); tri();
      }
      gl.enable(gl.DEPTH_TEST);
      if (s.debrisAlpha >= 1) gl.disable(gl.BLEND);
      function draw(p, obj) { gl.uniformMatrix4fv(p.uPackMat, false, s.packMat); gl.bindVertexArray(obj.vao); gl.drawArrays(gl.TRIANGLES, 0, obj.count); }
      if (s.debrisAlpha > 0.001 && s.packLight > 0.001) {
        use(shell); gl.bindTexture(gl.TEXTURE_2D, tex); f(shell.uT, s.t); f(shell.uCrack, s.crack);
        f(shell.uDebrisAlpha, s.debrisAlpha); f(shell.uPackLight, s.packLight); f(shell.uExplode, s.explode); draw(shell, foil);
        if (s.glass > 0.001) {
          gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
          use(glass); f(glass.uDebrisAlpha, s.debrisAlpha); gl.uniform2f(glass.uResolution, W, H);
          gl.bindTexture(gl.TEXTURE_2D, env); f(glass.uGlass, s.glass); draw(glass, gemsVA); gl.depthMask(true);
        }
      }
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      if (!s.reduced) {
        use(bits); gl.bindVertexArray(particles.vao); f(bits.uT, s.t); f(bits.uGlass, s.glass);
        f(bits.uValue, s.valueAlpha || 0); f(bits.uCaption, s.beatAlpha); f(bits.uSpotAmt, s.spotAmt); f(bits.uTierMix, s.tierMix);
        gl.uniform1i(bits.uTier, s.tierIdx); f(bits.uConfettiT, s.confettiT); f(bits.uWaveT, s.waveT);
        f(bits.uFloorY, s.floorY != null ? s.floorY : 0.79); gl.uniform2fv(bits.uCardHalf, s.cardHalf || [0.12, 0.195]);
        function emit(pass) { gl.uniform1i(bits.uPass, pass); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 260); }
        if (s.spotAmt > 0.01) emit(0);
        if (s.glass > 0 && s.t < 4.05) emit(1);
        if (s.confettiT >= 0 && s.confettiT < 4.85) {
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          for (var wv = 0; wv < 3; wv++) { gl.uniform1i(bits.uWave, wv); emit(2); }
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE); emit(3);
        }
        if (s.waveT >= 0 && s.tierIdx > 0 && s.tierIdx < 3) emit(4);
      }
      gl.disable(gl.BLEND); gl.bindVertexArray(null);
    }

    function destroy() {
      if (disposed) return;
      disposed = true;
      if (obs) obs.disconnect();
      surface.destroy();
      if (gl) { release(); try { gl.getExtension('WEBGL_lose_context').loseContext(); } catch (_) {} gl = null; }
      canvas.remove();
    }

    return { get loading() { return surface.pending; }, renderFrame: renderFrame, destroy: destroy };
  }

  // ---- Active Cinema Theater Session ----
  var S = null;

  function tr(key, vars) {
    var loc = (S && L10N[S.locale]) || L10N.en;
    var str = loc[key] || L10N.en[key] || key;
    if (!vars) return str;
    return str.replace(/\{(\w+)\}/g, function (_, k) { return vars[k] != null ? vars[k] : ''; });
  }

  function AU() { return window.PV_AUDIO_FX; }
  function FILM() { return window.PV_UNBOX_TIMELINE; }
  function q(sel) { return S && S.el ? S.el.querySelector(sel) : null; }
  function cur() { return S.items[S.idx]; }
  function tierOf(item) { return (item && item.sku && item.sku.tier) || 'base'; }

  function stopLoop() {
    if (!S) return;
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    if (S.advTimer) { clearTimeout(S.advTimer); S.advTimer = 0; }
    if (S.guardTimer) { clearTimeout(S.guardTimer); S.guardTimer = 0; }
  }

  function backSrcFor(sku) {
    if (sku.backImg) return sku.backImg;
    return sku.ip === 'OP' ? IMG_BASE + 'card-back-onepiece.png' : IMG_BASE + 'card-back-pokemon.png';
  }

  function bestTier() {
    return S.items.reduce(function (b, it) {
      var tk = tierOf(it);
      return (RANK_MAP[tk] || 0) > (RANK_MAP[b] || 0) ? tk : b;
    }, 'base');
  }

  function updateHud() {
    var n = S.items.length, left = n - S.idx;
    var st = q('.bt-stack'), cnt = q('.bt-count');
    if (cnt) {
      cnt.textContent = S.isDemo
        ? tr('demo') + (n > 1 ? ' · ' + (S.idx + 1) + '/' + n : '')
        : tr('packOf', { i: S.idx + 1, n: n });
      cnt.classList.toggle('is-quiet', !S.isDemo && n <= 1);
    }
    if (st) {
      st.classList.toggle('has-more', n > 1);
      st.innerHTML = '<span class="bt-stack-pile">' + '<i></i>'.repeat(Math.min(5, left)) + '</span><b>×' + left + '</b>';
    }
  }

  function renderDock() {
    var dock = q('.bt-dock');
    if (!dock) return;
    var it = cur();
    var credit = Math.round(it.sku.fmv * 0.9 * 100) / 100;
    if (S.isDemo) {
      var nextLbl = S.idx + 1 < S.items.length ? tr('nextPack') : tr('viewSummary');
      dock.innerHTML =
        '<button type="button" class="bt-btn is-glass" data-act="demoNext"><span>' + esc(nextLbl) + '</span></button>' +
        '<button type="button" class="bt-btn is-cobalt" data-act="again"><span>' + esc(tr('tryAgain')) + '</span></button>';
    } else {
      var subLbl = S.idx + 1 < S.items.length ? tr('nextPack') : tr('inVaultSub');
      dock.innerHTML =
        '<button type="button" class="bt-btn is-glass" data-act="store"><span>' + esc(tr('storeLater')) + '</span><small>' + esc(subLbl) + '</small></button>' +
        '<button type="button" class="bt-btn is-cobalt" data-act="buyback"><span>' + esc(tr('sellBack')) + '</span><small>+' + fmtMoney(credit) + '</small></button>';
    }
    dock.classList.add('is-guard-locked');
    S.guardUntil = performance.now() + GUARD_MS;
    S.guardTimer = setTimeout(function () {
      if (S && q('.bt-dock')) q('.bt-dock').classList.remove('is-guard-locked');
    }, GUARD_MS);
  }

  function runCard(idx) {
    stopLoop();
    if (idx > 0 && AU()) AU().fadeOut();
    S.idx = idx;
    S.step = 0;
    S.beat = -1;
    S.front = false;
    S.frozen = false;
    S.busy = false;
    S.previous = -1;
    S.lastTick = -1;

    var it = cur(), sku = it.sku, tk = tierOf(it);
    var rank = RANK_MAP[tk] || 0;
    var film = FILM();
    S.tierRank = rank;
    S.tierKey = tk;
    S.length = film.timing(tk).length;
    S.elapsed = 0;
    S.origin = performance.now();

    var tierLbl = tr('t_' + tk);
    var tierBeat = sku.rarity ? (tierLbl + ' · ' + sku.rarity) : tierLbl;
    S.fields = [
      [tr('year'), String(sku.year || '2024')],
      [tr('grade'), String(sku.grade || sku.type || 'NM')],
      [tr('tier'), tierBeat],
    ];

    S.el.dataset.tier = tk;
    S.el.dataset.step = '1';
    S.el.classList.remove('front-up', 'rolling', 'is-locked');
    updateHud();

    var rig = q('.bt-rig');
    var isRaw = (sku.type || '').indexOf('裸卡') !== -1;
    rig.classList.toggle('is-bare-rig', isRaw);

    var face = q('.bt-face'), rib = q('.bt-outcome-ribbon');
    if (face) face.classList.remove('is-stamped');
    if (rib) { rib.className = 'bt-outcome-ribbon'; rib.innerHTML = ''; }
    q('.bt-art').innerHTML = '<img class="demo-theater-card-img" src="' + esc(sku.img) + '" alt="' + esc(sku.name) + '" draggable="false">';
    q('.bt-reverse').innerHTML = '<img class="demo-theater-card-img" src="' + esc(backSrcFor(sku)) + '" alt="" draggable="false">';
    q('.bt-card-title').textContent = sku.name;
    q('.bt-value-lbl').textContent = 'FMV';

    var metaSegs = [sku.year, sku.grade || sku.type, sku.rarity].filter(Boolean);
    q('.bt-top-crumb').innerHTML =
      '<span class="lp-tier-chip bt-tier-chip is-' + esc(tk) + '">' + esc(tierLbl) + '</span>' +
      metaSegs.map(function (seg) { return '<span>' + esc(seg) + '</span>'; }).join(' · ');

    q('.bt-dock').innerHTML = '';
    var corner = q('.bt-corner');
    if (corner) corner.style.display = '';
    frame(performance.now());
  }

  function triggerCues(s, rollP, now) {
    var a = AU();
    if (!a) return;
    var prev = S.previous, trk = S.tierKey;
    function crossed(v) { return prev < v && s.t >= v && s.t - v < 0.55; }
    if (crossed(0)) a.playFoilCharge(2.45);
    if (crossed(2.5)) a.playShatter();
    if (crossed(4.5)) a.playRise();
    if (crossed(4.85)) a.playBeat(1);
    if (crossed(6.35) || (S.tierRank === 3 && crossed(7.85))) a.playBeat(2);
    if (crossed(s.beat3)) { a.playBeat(3); a.playTierChord(trk); a.playTierAmbient(trk, 1, 0); }
    if (crossed(s.flipAt)) { a.playFlip(); a.playTierReveal(trk); }
    if (rollP > 0 && rollP < 1 && now - S.lastTick >= 46) { a.playValueTick(rollP, false, trk); S.lastTick = now; }
    if (crossed(S.length)) a.playValueTick(1, true, trk);
  }

  function frame(now) {
    if (!S || S.step === 'sum') return;
    S.raf = 0;
    if (!S.frozen && S.renderer.loading && S.elapsed === 0) {
      S.origin = now;
      S.raf = requestAnimationFrame(frame);
      return;
    }
    if (!S.frozen) S.elapsed = Math.max(0, (now - S.origin) / 1000);

    var film = FILM();
    var done = S.reduce || S.elapsed >= S.length - 0.000001;
    var seconds = S.reduce ? S.length : S.elapsed;
    var s = film.sample(seconds, S.tierRank, S.reduce);
    if (S.reduce) {
      Object.assign(s, { slabAlpha: 1, flip: 1, beat: 0, beatAlpha: 0, spotAmt: 0.85, tierMix: 1, holo: 0, boltAmt: 0, waveT: -1, confettiT: -1 });
    }

    if (S.beat !== s.beat) {
      S.beat = s.beat;
      var field = S.fields[s.beat - 1] || ['', ''];
      q('.bt-beat-lbl').textContent = field[0];
      q('.bt-beat-val').textContent = field[1];
      q('.bt-beat').dataset.n = String(s.beat);
    }
    var activeField = S.fields[s.beat - 1] || ['', ''];
    q('.bt-beat').style.opacity = (activeField[0] || activeField[1]) ? s.beatAlpha : 0;

    var h = Math.max(1, S.el.clientHeight);
    var rig = q('.bt-rig'), cardH = rig.offsetHeight || h * 0.39, cardW = rig.offsetWidth || cardH * 0.6;
    s.captionHalf = s.beat ? q('.bt-beat').offsetWidth / (2 * h) : 0;
    var pedestal = Math.min(0.72, 1 - (cardH / 2 + 92) / h);
    var center = pedestal + (0.45 - pedestal) * s.flip;
    var edgeOn = Math.sin(Math.PI * s.flip), lift = 1 + 0.07 * edgeOn;
    s.cardHalf = [cardW * lift / (2 * h), cardH * lift / (2 * h)];
    s.floorY = center + s.cardHalf[1] + 0.024;
    s.valueAlpha = film.progress(s.rollAt - 0.22, s.rollAt, seconds);

    if (!S.reduce) S.renderer.renderFrame(s);

    rig.style.top = (100 * center) + '%';
    rig.style.opacity = String(s.slabAlpha);
    var card3d = q('.bt-card-3d'), angle = 180 * (1 - s.flip);
    card3d.style.transform = 'scale3d(' + lift + ',' + lift + ',' + lift + ') rotateY(' + angle + 'deg)';
    card3d.style.setProperty('--edge-flash', String(Math.max(0, 1 - Math.abs(angle - 90) / 15)));

    var holo = q('.bt-holo');
    holo.style.opacity = String(s.holo);
    holo.style.backgroundPosition = (210 - 340 * film.progress(s.rollAt - 0.2, s.rollAt + 0.66, seconds)) + '% 0';

    var front = s.flip >= 0.5;
    var face = q('.bt-face'), exp = front ? s.release : 0;
    face.style.setProperty('--release', String(0.81 * exp));
    face.style.setProperty('--focus', exp > 0.02 ? 'blur(' + (exp * 3.8).toFixed(2) + 'px)' : 'none');

    if (S.front !== front) {
      S.front = front;
      S.el.classList.toggle('front-up', front);
    }

    var rollP = S.reduce ? 1 : film.progress(s.rollAt, S.length, seconds);
    S.el.classList.toggle('rolling', seconds >= s.rollAt);
    q('.bt-value-num').textContent = fmtMoney(film.amount(cur().sku.fmv, rollP));

    if (!S.frozen && !S.reduce) triggerCues(s, rollP, now);
    S.previous = seconds;

    var nextStep = done ? 5 : s.step;
    if (nextStep !== S.step) {
      S.step = nextStep;
      S.el.dataset.step = String(nextStep);
      S.el.classList.toggle('is-locked', done);
      var corner = q('.bt-corner');
      if (corner) corner.style.display = nextStep === 5 ? 'none' : '';
      var skipAllTop = q('.bt-hud-skipall');
      if (skipAllTop) skipAllTop.style.display = (nextStep === 5 && S.items.length > 1) ? 'inline-flex' : 'none';
      if (done) renderDock();
    }

    if (!S.frozen && (!done || (!S.reduce && seconds < S.length + 2.4))) {
      S.raf = requestAnimationFrame(frame);
    }
  }

  function stampAndAdvance(kind) {
    S.busy = true;
    S.dec[cur().id] = kind;
    var rib = q('.bt-outcome-ribbon'), face = q('.bt-face');
    var lbl = kind === 'buyback' ? tr('ribSold') : tr('ribVault');
    if (rib) {
      rib.className = 'bt-outcome-ribbon is-on ' + (kind === 'buyback' ? 'is-buyback' : 'is-vault');
      rib.innerHTML = '<div class="bt-outcome-track">' + ('<span>' + esc(lbl) + '</span>').repeat(6) + '</div>';
    }
    if (face) { face.classList.remove('is-stamped'); void face.offsetWidth; face.classList.add('is-stamped'); }
    if (AU()) AU().playConfirm();
    S.advTimer = setTimeout(function () {
      if (!S) return;
      if (S.idx + 1 < S.items.length) runCard(S.idx + 1);
      else openSummary();
    }, S.reduce ? 360 : 940);
  }

  function openSummary() {
    stopLoop();
    if (AU()) AU().fadeOut();
    S.step = 'sum';
    S.el.dataset.step = 'sum';
    S.el.dataset.tier = bestTier();
    var totalFmv = S.items.reduce(function (acc, it) { return acc + (it.sku.fmv || 0); }, 0);
    var cells = S.items.map(function (it, i) {
      var tk = tierOf(it), sold = S.dec[it.id] === 'buyback';
      var credit = Math.round(it.sku.fmv * 0.9 * 100) / 100;
      var rib = !S.isDemo
        ? '<div class="bt-cell-ribbon ' + (sold ? 'is-buyback' : 'is-vault') + '" style="animation-delay:' + (120 + i * 60) + 'ms"><span>' + esc(sold ? tr('ribSold') : tr('ribVault')) + '</span><span>' + esc(sold ? tr('ribSold') : tr('ribVault')) + '</span></div>'
        : '';
      return '<div class="bt-cell' + (sold ? ' is-settled' : '') + '" data-tier="' + esc(tk) + '" style="animation-delay:' + (i * 45) + 'ms">' +
        '<div class="bt-cell-media"><img src="' + esc(it.sku.img) + '" alt="' + esc(it.sku.name) + '">' + rib + '</div>' +
        '<span class="lp-tier-chip bt-tier-chip is-' + esc(tk) + '">' + esc(tr('t_' + tk)) + '</span>' +
        '<div class="bt-cell-t">' + esc(it.sku.name) + '</div>' +
        '<div class="bt-cell-v num"><small>FMV</small> ' + fmtMoney(it.sku.fmv) + '</div>' +
        (!S.isDemo && !sold ? '<button type="button" class="bt-cell-sell-btn" data-act="sumSell" data-id="' + esc(it.id) + '">' + esc(tr('sellBack')) + ' +' + fmtMoney(credit) + '</button>' : '') +
      '</div>';
    }).join('');

    var over = q('.bt-over');
    over.innerHTML =
      '<div class="bt-panel" role="dialog" aria-modal="true">' +
        '<div class="bt-panel-head">' +
          '<h2><span>' + esc(S.isDemo ? tr('demoSumTitle') : tr('sumTitle')) + '</span><span class="bt-chip">' + S.items.length + '</span><span class="bt-chip is-basket num">' + esc(tr('totalFmv')) + ' ' + fmtMoney(totalFmv) + '</span></h2>' +
          '<button type="button" class="bt-pill bt-ibtn bt-panel-x" data-act="exit" aria-label="' + esc(tr('close')) + '">' + CLOSE_SVG + '</button>' +
        '</div>' +
        '<p class="bt-panel-hint">' + esc(S.isDemo ? tr('demoHint') : tr('sumHint')) + '</p>' +
        '<div class="bt-grid">' + cells + '</div>' +
        (S.onVerify ? '<button type="button" class="fv-link" data-act="verify">' + esc(S.verifyLabel) + ' ↗</button>' : '') +
        '<div class="bt-foot">' +
          (S.isDemo
            ? '<button type="button" class="bt-btn is-glass" data-act="exit"><span>' + esc(tr('backPack')) + '</span></button>'
            : '<button type="button" class="bt-btn is-glass" data-act="goVault"><span>' + esc(tr('goVault')) + '</span></button>') +
          '<button type="button" class="bt-btn is-cobalt" data-act="again"><span>' + esc(S.isDemo ? tr('tryAgain') : tr('drawAgain')) + '</span></button>' +
        '</div>' +
      '</div>';
    over.hidden = false;
  }

  function skipCurrent() {
    if (!S || S.step === 'sum' || S.busy) return;
    if (S.step < 5) {
      stopLoop();
      if (AU()) AU().fadeOut();
      S.frozen = true;
      S.elapsed = S.length;
      S.previous = S.length;
      frame(performance.now());
      if (AU()) AU().playValueTick(1, true, S.tierKey);
      return;
    }
    if (S.step === 5 && performance.now() >= S.guardUntil) {
      if (S.idx + 1 < S.items.length) runCard(S.idx + 1);
      else openSummary();
    }
  }

  function closeTheater(goVault) {
    if (!S) return;
    stopLoop();
    if (AU()) AU().fadeOut();
    var s = S;
    S = null;
    document.removeEventListener('keydown', onKeyDown, true);
    s.renderer.destroy();
    s.root.remove();
    document.body.classList.remove('lp-theater-open');
    if (typeof s.onClose === 'function') s.onClose(Boolean(goVault));
  }

  function onKeyDown(e) {
    if (!S) return;
    if (e.key === 'Escape') { e.preventDefault(); closeTheater(false); }
    else if ((e.key === ' ' || e.code === 'Space') && e.target.tagName !== 'BUTTON') { e.preventDefault(); skipCurrent(); }
  }

  function onClick(e) {
    if (!S) return;
    if (e.target && e.target.classList && e.target.classList.contains('bt-over') && S.step === 'sum') return closeTheater(false);
    var b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    var act = b.getAttribute('data-act');
    if (act === 'exit') return closeTheater(false);
    if (act === 'goVault') return closeTheater(true);
    if (act === 'skip') return skipCurrent();
    if (act === 'skipAll') return openSummary();
    if (act === 'sound') {
      var a = AU();
      if (!a) return;
      a.setEnabled(!a.isEnabled());
      var on = a.isEnabled();
      b.setAttribute('aria-pressed', String(on));
      b.innerHTML = on ? a.SOUND_ON_SVG : a.SOUND_MUTE_SVG;
      var film = FILM();
      var offset = (performance.now() - S.origin) / 1000 - film.timing(S.tierKey).beat3;
      if (on && !S.frozen && !S.reduce && offset >= 0 && S.previous >= film.timing(S.tierKey).beat3) {
        a.playTierAmbient(S.tierKey, 1, offset);
      }
      return;
    }
    if (act === 'demoNext') {
      if (performance.now() < S.guardUntil) return;
      if (S.idx + 1 < S.items.length) runCard(S.idx + 1);
      else openSummary();
      return;
    }
    if (act === 'store') {
      if (S.step !== 5 || S.busy || performance.now() < S.guardUntil) return;
      stampAndAdvance('vault');
      return;
    }
    if (act === 'buyback') {
      if (S.step !== 5 || S.busy || performance.now() < S.guardUntil) return;
      if (typeof S.onSellBack === 'function') S.onSellBack(cur().id);
      stampAndAdvance('buyback');
      return;
    }
    if (act === 'sumSell') {
      var id = b.getAttribute('data-id');
      if (id && S.dec[id] !== 'buyback') {
        S.dec[id] = 'buyback';
        if (typeof S.onSellBack === 'function') S.onSellBack(id);
        if (AU()) AU().playConfirm();
        openSummary();
      }
      return;
    }
    if (act === 'verify' && S.onVerify) {
      var verify = S.onVerify;
      closeTheater(false);
      verify();
      return;
    }
    if (act === 'again') {
      var fn = S.onDrawAgain, pack = S.pack, isDemo = S.isDemo;
      closeTheater(false);
      if (typeof fn === 'function') fn(pack, isDemo);
    }
  }

  function open(opts) {
    if (S) closeTheater(false);
    var items = (opts.items || []).slice(0, 5);
    if (!items.length) return;
    var root = document.createElement('div');
    root.className = 'lp-theater-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    var a = AU(), soundOn = a ? a.isEnabled() : true;
    var multi = items.length > 1;
    var locale = opts.locale || 'en';
    var loc = L10N[locale] || L10N.en;

    root.innerHTML =
      '<div class="bt" data-step="1" data-tier="base" tabindex="-1">' +
        '<div class="bt-gl-host" aria-hidden="true"></div>' +
        '<div class="bt-stage">' +
          '<div class="bt-stack"></div>' +
          '<div class="bt-rig"><div class="bt-card-3d">' +
            '<div class="bt-face"><div class="bt-art"></div><div class="bt-holo" aria-hidden="true"></div><div class="bt-outcome-ribbon" aria-live="polite"></div></div>' +
            '<div class="bt-reverse"></div>' +
            '<i class="bt-edge left"></i><i class="bt-edge right"></i><i class="bt-edge top"></i><i class="bt-edge bottom"></i>' +
          '</div></div>' +
        '</div>' +
        '<div class="bt-beat" aria-live="polite"><span class="bt-beat-lbl"></span><strong class="bt-beat-val"></strong></div>' +
        '<div class="bt-top-crumb bt-card-meta"></div>' +
        '<div class="bt-value"><strong class="bt-card-title"></strong><strong class="bt-value-num num"></strong><span class="bt-value-lbl">FMV</span></div>' +
        '<div class="bt-hud">' +
          '<div class="bt-hud-l">' +
            '<button type="button" class="bt-pill bt-ibtn bt-x" data-act="exit" aria-label="' + esc(loc.close) + '">' + CLOSE_SVG + '</button>' +
            '<button type="button" class="bt-pill bt-ibtn" data-act="sound" aria-pressed="' + soundOn + '">' + (a ? (soundOn ? a.SOUND_ON_SVG : a.SOUND_MUTE_SVG) : '') + '</button>' +
            '<span class="bt-pill bt-count"></span>' +
          '</div>' +
          '<div class="bt-hud-r">' +
            (multi ? '<button type="button" class="bt-pill bt-hud-skipall" data-act="skipAll" style="display:none">' + esc(loc.skipAll) + '</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="bt-corner ' + (multi ? 'is-multi' : 'is-single') + '">' +
          (multi ? '<button type="button" class="bt-cbtn is-sub" data-act="skipAll">' + esc(loc.skipAll) + '</button>' : '') +
          '<button type="button" class="bt-cbtn is-pri" data-act="skip"><span>' + esc(multi ? loc.skipOne : loc.skipAnim) + '</span>' + SKIP_SVG + '</button>' +
        '</div>' +
        '<div class="bt-dock"></div>' +
        '<div class="bt-over" hidden></div>' +
      '</div>';

    document.body.appendChild(root);
    document.body.classList.add('lp-theater-open');

    var el = root.querySelector('.bt');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    S = {
      root: root,
      el: el,
      pack: opts.pack,
      items: items,
      isDemo: Boolean(opts.isDemo),
      locale: locale,
      onSellBack: opts.onSellBack,
      onDrawAgain: opts.onDrawAgain,
      onClose: opts.onClose,
      onVerify: opts.onVerify,
      verifyLabel: opts.verifyLabel,
      dec: {},
      idx: 0,
      step: 0,
      beat: -1,
      front: false,
      frozen: false,
      busy: false,
      reduce: reduce,
      raf: 0,
      advTimer: 0,
      guardTimer: 0,
      guardUntil: 0,
      renderer: reduce
        ? { loading: false, renderFrame: function () {}, destroy: function () {} }
        : mountDemoGL(el.querySelector('.bt-gl-host'), opts.pack, function () {
            if (S && !S.raf && S.step !== 'sum') frame(performance.now());
          }),
    };

    el.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeyDown, true);
    el.focus({ preventScroll: true });
    runCard(0);
  }

  window.LP_DEMO_THEATER = { open: open, close: function () { closeTheater(false); } };
})();

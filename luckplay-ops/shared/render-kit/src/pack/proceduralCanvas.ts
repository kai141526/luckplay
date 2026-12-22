import type { PackTemplateItem, ProceduralRecipe } from './types';

interface FoilGeom {
  df: Float32Array;
  sh: Float32Array;
  eg: Float32Array;
  sp: Float32Array;
}

const geomCache = new Map<string, FoilGeom>();
const fullUrlCache = new Map<string, string>();
const swatchUrlCache = new Map<string, string>();

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixRgb(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

function foilHeight(u: number, v: number): number {
  const sealTop = smoothstep(0.038, 0.064, v);
  const sealBot = smoothstep(0.038, 0.064, 1 - v);
  const sideL = smoothstep(0.042, 0.165, u);
  const sideR = smoothstep(0.042, 0.165, 1 - u);
  const domeT = smoothstep(0.055, 0.19, v) * smoothstep(0.055, 0.19, 1 - v);
  const domeS = sideL * sideR;
  let h = 0.76 * Math.pow(domeT * domeS, 0.54);
  const inFin = 1 - sealTop + (1 - sealBot);
  if (inFin > 0.01) h += inFin * 0.018 * Math.sin(u * 230);
  const topTube = Math.exp(-Math.pow((v - 0.098) / 0.019, 2)) * smoothstep(0.11, 0.26, u) * smoothstep(0.11, 0.26, 1 - u);
  const botTube = Math.exp(-Math.pow((v - 0.912) / 0.022, 2)) * smoothstep(0.11, 0.26, u) * smoothstep(0.11, 0.26, 1 - u);
  h += 0.145 * topTube + 0.085 * botTube;
  const flankL = Math.exp(-Math.pow((u - 0.112 + 0.012 * Math.sin(v * 7.5)) / 0.038, 2)) * sealTop * sealBot;
  const flankR = Math.exp(-Math.pow((u - 0.888 + 0.014 * Math.cos(v * 6.8)) / 0.04, 2)) * sealTop * sealBot;
  const foldWaveL = Math.sin((u - 0.08) * 95 + 1.3 * Math.sin(v * 13)) * 0.6 + Math.sin(v * 31 + u * 24) * 0.4;
  const foldWaveR = Math.sin((0.92 - u) * 92 + 1.4 * Math.cos(v * 11)) * 0.62 + Math.cos(v * 29 - u * 22) * 0.38;
  h += flankL * (0.095 + 0.082 * foldWaveL) + flankR * (0.105 + 0.088 * foldWaveR);
  const corners = [
    [0.045, 0.035, 1, 1],
    [0.955, 0.035, -1, 1],
    [0.045, 0.965, 1, -1],
    [0.955, 0.965, -1, -1],
  ] as const;
  for (const [cx, cy, sx, sy] of corners) {
    const dx = (u - cx) * sx;
    const dy = (v - cy) * sy;
    if (dx > -0.02 && dy > -0.02 && dx < 0.3 && dy < 0.28) {
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      h += 0.082 * Math.sin(ang * 8.0) * Math.exp(-dist * 6.8);
    }
  }
  const crk1 = Math.sin(u * 11.5 + v * 8.2 + 0.7 * Math.sin(u * 5 - v * 6));
  const crk2 = Math.cos(u * 23.0 - v * 17.5 + 0.5 * Math.cos(v * 12));
  return h + (0.022 * crk1 + 0.011 * crk2) * domeS * sealTop * sealBot;
}

function getFoilGeom(W: number, H: number): FoilGeom {
  const key = `${W}x${H}`;
  const cached = geomCache.get(key);
  if (cached) return cached;
  const hg = new Float32Array((W + 2) * (H + 2));
  for (let y = 0; y <= H + 1; y++) {
    const v = y / H;
    for (let x = 0; x <= W + 1; x++) {
      hg[y * (W + 2) + x] = foilHeight(x / W, v);
    }
  }
  const n = W * H;
  const df = new Float32Array(n);
  const sh = new Float32Array(n);
  const eg = new Float32Array(n);
  const sp = new Float32Array(n);
  const L1x = -0.26, L1y = -0.72, L1z = 0.643;
  const H1x = -0.14, H1y = -0.4, H1z = 0.905;
  const H2x = 0.52, H2y = 0.16, H2z = 0.839;
  const bumpScale = 3.75;

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const row = (y + 1) * (W + 2);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const p = y * W + x;
      const dhdx = (hg[row + x + 2] - hg[row + x]) * (W * 0.5) * 0.014 * bumpScale;
      const dhdy = (hg[row + W + 2 + x + 1] - hg[row - (W + 2) + x + 1]) * (H * 0.5) * 0.014 * bumpScale;
      let nx = -dhdx;
      let ny = -dhdy;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const grain = 0.968 + 0.064 * ((((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) + 1) % 1);
      const ndl = Math.max(0, nx * L1x + ny * L1y + nz * L1z);
      const ndh1 = Math.max(0, nx * H1x + ny * H1y + nz * H1z);
      const ndh2 = Math.max(0, nx * H2x + ny * H2y + nz * H2z);
      const envCoord = (u + nx * 0.42) * 0.72 + (v + ny * 0.42) * 0.48;
      df[p] = (0.24 + 0.88 * ndl) * (0.72 + 0.28 * nz) * grain;
      sh[p] = Math.pow(ndh1, 12) * 0.52 + Math.pow(ndh2, 10) * 0.32;
      eg[p] = Math.exp(-Math.pow((envCoord - 0.54) / 0.16, 2));
      sp[p] = Math.pow(ndh1, 62) + Math.pow(ndh2, 38) * 0.48;
    }
  }
  const res = { df, sh, eg, sp };
  geomCache.set(key, res);
  return res;
}

function tracePouchPath(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  const mx = W * 0.044;
  const my = H * 0.02;
  const wx = W * 0.074;
  ctx.beginPath();
  ctx.moveTo(mx * 0.5, my * 0.8);
  ctx.bezierCurveTo(W * 0.28, my * 1.5, W * 0.72, my * 1.5, W - mx * 0.5, my * 0.8);
  ctx.bezierCurveTo(W - wx * 0.94, H * 0.13, W - wx * 0.6, H * 0.32, W - wx * 0.56, H * 0.5);
  ctx.bezierCurveTo(W - wx * 0.6, H * 0.68, W - wx * 0.94, H * 0.87, W - mx * 0.5, H - my * 0.8);
  ctx.bezierCurveTo(W * 0.72, H - my * 1.5, W * 0.28, H - my * 1.5, mx * 0.5, H - my * 0.8);
  ctx.bezierCurveTo(wx * 0.94, H * 0.87, wx * 0.6, H * 0.68, wx * 0.56, H * 0.5);
  ctx.bezierCurveTo(wx * 0.6, H * 0.32, wx * 0.94, H * 0.13, mx * 0.5, my * 0.8);
  ctx.closePath();
}

export function sampleProceduralColor(recipe: ProceduralRecipe, u: number, v: number): [number, number, number] {
  const { pattern: p, c1, c2, c3 } = recipe;
  const cx = u - 0.5;
  const cy = v - 0.48;
  const r = Math.hypot(cx, cy);
  const ang = Math.atan2(cy, cx);

  if (p === 'sunburst') {
    return mixRgb(mixRgb(c2, c1, clamp01(0.22 + smoothstep(0.3, 0.7, 0.5 + 0.5 * Math.cos(ang * 18)) * 0.78)), c3, Math.exp(-r * 3.2) * 0.42);
  }
  if (p === 'arcwave') {
    const w = u * 0.82 + v * 0.52 + 0.17 * Math.sin(v * 5.2 - u * 2.4);
    if (w < 0.44) return mixRgb(c2, c3, smoothstep(0.35, 0.44, w));
    if (w < 0.57) return mixRgb(c3, [238, 244, 252], Math.sin(((w - 0.44) / 0.13) * Math.PI) * 0.35);
    return w < 0.93 ? mixRgb(c1, c3, smoothstep(0.87, 0.93, w)) : mixRgb(c2, c1, 0.35);
  }
  if (p === 'racing') {
    const dMid = Math.abs(u - 0.5);
    const stripe = dMid > 0.022 && dMid < 0.072 ? 0.92 : dMid <= 0.012 ? 0.35 : 0;
    return mixRgb(mixRgb(c2, c1, clamp01(0.35 + (1 - r * 0.95))), c3, stripe);
  }
  if (p === 'webbing') {
    const dMid = Math.abs(u - 0.5);
    return dMid < 0.048 ? [c3[0], c3[1], c3[2]] : dMid < 0.118 ? [c2[0], c2[1], c2[2]] : mixRgb(c1, [240, 236, 224], 0.15 * (1 - r));
  }
  if (p === 'split') {
    const seam = u + 0.06 * Math.sin(v * 6.2) - 0.5;
    return Math.abs(seam) < 0.024 ? [c3[0], c3[1], c3[2]] : seam < 0 ? mixRgb(c1, c3, 0.14 * (1 - v)) : mixRgb(c2, c3, 0.14 * v);
  }
  if (p === 'sixband') {
    const bands: readonly [number, number, number][] = [
      [96, 196, 72], [246, 204, 34], [242, 132, 24], [222, 42, 52], [142, 62, 168], [34, 148, 226],
    ];
    if (v > 0.34 && v < 0.64) {
      const b = bands[Math.min(5, Math.max(0, Math.floor(((v - 0.34) / 0.3) * 6)))];
      return [b[0], b[1], b[2]];
    }
    return mixRgb(c2, c1, clamp01(0.4 + (1 - r * 0.8)));
  }
  if (p === 'reddot') {
    if (Math.hypot(u - 0.5, (v - 0.3) * 1.45) < 0.085) return [c3[0], c3[1], c3[2]];
    return mixRgb(c2, c1, 0.45 + (0.5 + 0.5 * Math.sin(u * 240)) * 0.15);
  }
  if (p === 'grooves') {
    const rib = 0.5 + 0.5 * Math.cos(u * Math.PI * 22);
    return mixRgb(mixRgb(c2, c1, clamp01(0.26 + rib * 0.74)), c3, Math.pow(rib, 4) * 0.38);
  }
  if (p === 'fluted') {
    const fl = Math.abs(Math.sin(ang * 36 + r * 8));
    return mixRgb(mixRgb(c2, c1, clamp01(0.32 + fl * 0.68)), c3, Math.pow(fl, 5) * 0.46);
  }
  if (p === 'quilted') {
    const d = Math.abs(((u * 7.5 + v * 10.5) % 1) - 0.5) + Math.abs(((u * 7.5 - v * 10.5 + 4) % 1) - 0.5);
    const seam = 1 - smoothstep(0.04, 0.14, Math.abs(d - 0.5));
    const pillow = clamp01(1.1 - r * 1.05) * (0.72 + 0.28 * (1 - seam));
    return mixRgb(mixRgb(c2, c1, pillow), c3, seam * 0.45);
  }
  if (p === 'checker') {
    return mixRgb((Math.floor(u * 10) % 2) ^ (Math.floor(v * 14) % 2) ? c1 : c2, c3, v > 0.28 && v < 0.32 ? 0.75 : 0.08);
  }
  if (p === 'hazard') {
    const diag = (u * 1.2 - v * 0.85 + 3) % 0.22;
    const band = ((v > 0.28 && v < 0.36) || (v > 0.75 && v < 0.82)) && diag < 0.11 ? 0.88 : 0;
    return mixRgb(mixRgb(c2, c1, clamp01(0.36 + (1 - r * 0.85))), c3, band);
  }
  if (p === 'carbon') {
    const wv = 0.5 + 0.5 * Math.sin(u * 130 + v * 130) * Math.cos(u * 65 - v * 65);
    return mixRgb(mixRgb(c2, c1, 0.25 + wv * 0.65), c3, Math.abs(u + v * 0.55 - 0.78) < 0.032 ? 0.88 : 0);
  }
  if (p === 'halftone') {
    const gx = ((u * 18) % 1) - 0.5;
    const gy = ((v * 26) % 1) - 0.5;
    const dot = Math.hypot(gx, gy) < 0.14 + 0.22 * v ? 0.65 : 0;
    return mixRgb(mixRgb(c1, c2, dot), c3, Math.abs(v - 0.28 - u * 0.12) < 0.022 ? 0.85 : 0);
  }
  if (p === 'luxgold') {
    const diag = Math.abs((u - 0.5) * 1.35) + Math.abs((v - 0.5) * 0.9);
    const fine = 0.5 + 0.5 * Math.sin((u + v) * 44);
    const frame = smoothstep(0.46, 0.51, diag) * (1 - smoothstep(0.53, 0.58, diag));
    return mixRgb(mixRgb(c1, [42, 44, 54], clamp01(0.85 - r) * 0.55 + fine * 0.12), mixRgb(c2, c3, 1 - v * 0.6), clamp01(frame * 0.92 + smoothstep(0.88, 0.99, fine) * 0.18));
  }
  if (p === 'prism') {
    const s1 = (u * 2.4 + v * 1.5) % 1;
    const s2 = (u * 1.6 - v * 2.1 + 3) % 1;
    const shard = clamp01(Math.abs(s1 - 0.5) * 1.2 + Math.abs(s2 - 0.5) * 0.8 - 0.25);
    const weave = 0.5 + 0.5 * Math.sin(u * 90 + v * 90) * Math.sin(u * 90 - v * 90);
    return mixRgb(mixRgb(c2, c1, clamp01(0.25 + shard * 0.85)), c3, shard * 0.28 + weave * 0.08);
  }
  if (p === 'silk') {
    const flow = 0.5 + 0.5 * Math.sin(u * 6.5 - v * 4.8 + 1.4 * Math.sin(v * 4.2 + u * 3.1));
    return mixRgb(mixRgb(c2, c1, clamp01(0.22 + flow * 0.78)), c3, Math.pow(flow, 3) * 0.36);
  }
  if (p === 'holo') {
    const hueT = (u * 0.68 + v * 0.58 + 0.15 * Math.sin(u * 8 + v * 6)) % 1;
    return hueT < 0.33
      ? mixRgb(c1, c2, hueT / 0.33)
      : hueT < 0.66
        ? mixRgb(c2, c3, (hueT - 0.33) / 0.33)
        : mixRgb(c3, c1, (hueT - 0.66) / 0.34);
  }
  const hair = 0.5 + 0.5 * Math.sin(v * 310 + 0.4 * Math.sin(u * 25));
  const sheen = Math.exp(-Math.pow((u * 0.8 + v * 0.5 - 0.62) / 0.28, 2));
  return mixRgb(mixRgb(c2, c1, clamp01(0.3 + sheen * 0.7)), c3, hair * 0.14 + sheen * 0.24);
}

export function renderProceduralFoilCanvas(
  recipe: ProceduralRecipe,
  lightInk: boolean,
  W: number,
  H: number,
  clipSilhouette = true,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  const gm = getFoilGeom(W, H);
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const specCap = lightInk ? 132 : 232;
  const envW = lightInk ? 0.14 : 0.24;

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const rowP = y * W;
    for (let x = 0; x < W; x++) {
      const p = rowP + x;
      const base = sampleProceduralColor(recipe, x / W, v);
      const mult = gm.df[p] + gm.sh[p] + gm.eg[p] * envW;
      const chromeSpec = gm.sp[p] * specCap;
      const idx = p * 4;
      d[idx] = Math.min(255, base[0] * mult + chromeSpec);
      d[idx + 1] = Math.min(255, base[1] * mult + chromeSpec);
      d[idx + 2] = Math.min(255, base[2] * mult + chromeSpec);
      d[idx + 3] = 255;
    }
  }

  const tmp = document.createElement('canvas');
  tmp.width = W;
  tmp.height = H;
  tmp.getContext('2d')?.putImageData(img, 0, 0);

  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (clipSilhouette) {
    tracePouchPath(ctx, W, H);
    ctx.clip();
  }
  ctx.drawImage(tmp, 0, 0);

  const topGrad = ctx.createLinearGradient(0, 0, 0, H);
  topGrad.addColorStop(0, 'rgba(255,255,255,0.32)');
  topGrad.addColorStop(0.034, 'rgba(0,0,0,0.30)');
  topGrad.addColorStop(0.054, 'rgba(255,255,255,0.16)');
  topGrad.addColorStop(0.14, 'rgba(255,255,255,0)');
  topGrad.addColorStop(0.94, 'rgba(0,0,0,0)');
  topGrad.addColorStop(0.968, 'rgba(0,0,0,0.32)');
  topGrad.addColorStop(1, 'rgba(255,255,255,0.24)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, H);

  if (clipSilhouette) {
    tracePouchPath(ctx, W, H);
    ctx.lineWidth = W < 120 ? 1.2 : 2.0;
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.stroke();
  }
  ctx.restore();
  return cv;
}

export function getProceduralFoilUrl(item: PackTemplateItem, mode: 'swatch' | 'full'): string {
  if (!item.procedural) return mode === 'swatch' ? item.thumbUrl : item.coverUrl;
  const cache = mode === 'swatch' ? swatchUrlCache : fullUrlCache;
  const existing = cache.get(item.code);
  if (existing) return existing;
  const cv = renderProceduralFoilCanvas(
    item.procedural,
    item.lightInk,
    mode === 'swatch' ? 80 : 240,
    mode === 'swatch' ? 116 : 348,
    true,
  );
  if (!cv) return '';
  let url = '';
  try {
    url = cv.toDataURL('image/webp', 0.86);
  } catch {
    url = '';
  }
  if (!url.startsWith('data:image/')) {
    try {
      url = cv.toDataURL('image/png');
    } catch {
      url = '';
    }
  }
  if (url) cache.set(item.code, url);
  return url;
}

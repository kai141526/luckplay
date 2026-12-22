import { resolvePackTemplate } from './catalog';
import { renderProceduralFoilCanvas } from './proceduralCanvas';
import type { PackCoverConfig, PackCoverLayer } from './types';

export const PACK_TEXTURE_WIDTH = 512;
export const PACK_TEXTURE_HEIGHT = 740;

export interface PresetCardItem {
  skuId?: string;
  img: string;
}

/**
 * Generates clean preset coordinates for 0..3 foreground chase cards.
 */
export function getPresetCoverLayers(items: readonly PresetCardItem[], mode: 0 | 1 | 2 | 3): PackCoverLayer[] {
  if (mode === 0) return [];
  const src = items.slice(0, 3);
  if (src.length === 0) return [];
  if (mode === 1 || src.length === 1) {
    return [{ skuId: src[0].skuId, img: src[0].img, x: 50, y: 60, scale: 1.06, rot: -2, z: 2 }];
  }
  if (mode === 2 || src.length === 2) {
    return [
      { skuId: src[1].skuId, img: src[1].img, x: 35, y: 62, scale: 0.86, rot: -11, z: 1 },
      { skuId: src[0].skuId, img: src[0].img, x: 64, y: 60, scale: 0.96, rot: 8, z: 2 },
    ];
  }
  return [
    { skuId: src[1].skuId, img: src[1].img, x: 28, y: 63, scale: 0.78, rot: -13, z: 1 },
    { skuId: src[2].skuId, img: src[2].img, x: 72, y: 63, scale: 0.78, rot: 13, z: 2 },
    { skuId: src[0].skuId, img: src[0].img, x: 50, y: 59, scale: 0.96, rot: 0, z: 3 },
  ];
}

export interface ComposedTextureHandle {
  canvas: HTMLCanvasElement;
  readonly pending: boolean;
  destroy(): void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function averageTone(img: HTMLImageElement): string {
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const x = c.getContext('2d');
    if (!x) return '#1a1f2e';
    x.drawImage(
      img,
      img.naturalWidth * 0.3,
      img.naturalHeight * 0.3,
      img.naturalWidth * 0.4,
      img.naturalHeight * 0.4,
      0,
      0,
      1,
      1,
    );
    const d = x.getImageData(0, 0, 1, 1).data;
    return `rgb(${d[0]},${d[1]},${d[2]})`;
  } catch {
    return '#1a1f2e';
  }
}

function drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, is3dPouchSilhouette: boolean): void {
  const ar = img.naturalWidth / Math.max(1, img.naturalHeight);
  const tr = PACK_TEXTURE_WIDTH / PACK_TEXTURE_HEIGHT;
  if (is3dPouchSilhouette && Math.abs(ar - tr) < 0.08) {
    // 3D studio covers include transparent rim margin (~7.2% side, 3.4% top/bottom); crop to printed face for GL UV.
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    ctx.drawImage(img, iw * 0.072, ih * 0.034, iw * 0.856, ih * 0.932, 0, 0, PACK_TEXTURE_WIDTH, PACK_TEXTURE_HEIGHT);
    return;
  }
  if (Math.abs(ar - tr) < 0.08) {
    ctx.drawImage(img, 0, 0, PACK_TEXTURE_WIDTH, PACK_TEXTURE_HEIGHT);
    return;
  }
  const sc = Math.min(PACK_TEXTURE_WIDTH / img.naturalWidth, PACK_TEXTURE_HEIGHT / img.naturalHeight);
  const dw = img.naturalWidth * sc;
  const dh = img.naturalHeight * sc;
  ctx.drawImage(img, (PACK_TEXTURE_WIDTH - dw) / 2, (PACK_TEXTURE_HEIGHT - dh) / 2, dw, dh);
}

/**
 * Composes a unified 512x740 pack texture canvas (base cover + 0..3 foreground chase cards).
 * Supports `3D_STUDIO`, `PROCEDURAL`, and `CUSTOM_MEDIA` (with `customMediaUrl`).
 * Calls `onUpdated()` once async image decodes settle (bounded by a 2s timeout so stalled assets never block).
 */
export function createPackTextureCanvas(config: PackCoverConfig, onUpdated?: () => void): ComposedTextureHandle {
  const canvas = document.createElement('canvas');
  canvas.width = PACK_TEXTURE_WIDTH;
  canvas.height = PACK_TEXTURE_HEIGHT;
  const ctx = canvas.getContext('2d');

  const resolved = resolvePackTemplate(config.templateCode);
  const layers = (config.layers ?? [])
    .slice(0, 3)
    .map((ly, i) => ({ ...ly, z: ly.z ?? i + 1 }))
    .sort((a, b) => a.z - b.z);

  const customUrl = config.customMediaUrl?.trim() || '';
  const baseImageUrl = resolved.isCustomMedia && customUrl ? customUrl : resolved.template.coverUrl;
  const is3dSilhouette = !resolved.isCustomMedia && resolved.template.category === '3D_STUDIO';

  const decodedImages = new Map<string, HTMLImageElement>();
  let dead = false;
  let pending = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const proceduralBase =
    !baseImageUrl && resolved.template.procedural
      ? renderProceduralFoilCanvas(
          resolved.template.procedural,
          resolved.template.lightInk,
          PACK_TEXTURE_WIDTH,
          PACK_TEXTURE_HEIGHT,
          false,
        )
      : null;

  function paint(): void {
    if (!ctx) return;
    const baseImg = baseImageUrl ? decodedImages.get(baseImageUrl) : undefined;
    ctx.fillStyle = baseImg?.naturalWidth ? averageTone(baseImg) : '#1f293d';
    ctx.fillRect(0, 0, PACK_TEXTURE_WIDTH, PACK_TEXTURE_HEIGHT);

    if (baseImg?.naturalWidth) {
      drawCoverImage(ctx, baseImg, is3dSilhouette);
    } else if (proceduralBase) {
      ctx.drawImage(proceduralBase, 0, 0, PACK_TEXTURE_WIDTH, PACK_TEXTURE_HEIGHT);
    }

    if (layers.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(41, 44, 430, 652);
      ctx.clip();
      for (const layer of layers) {
        const img = decodedImages.get(layer.img);
        if (img?.naturalWidth) {
          const fit = Math.min(232 / img.naturalWidth, 290 / img.naturalHeight) * (layer.scale ?? 1);
          const w = img.naturalWidth * fit;
          const h = img.naturalHeight * fit;
          ctx.save();
          ctx.translate(41 + 4.3 * layer.x, 44 + 6.52 * layer.y);
          ctx.rotate(((layer.rot ?? 0) * Math.PI) / 180);
          ctx.shadowColor = 'rgba(8, 6, 16, 0.67)';
          ctx.shadowBlur = 10;
          ctx.shadowOffsetY = 7;
          ctx.drawImage(img, -w / 2, -h / 2, w, h);
          ctx.restore();
        }
      }
      ctx.restore();
    }
  }

  paint();

  const urls = Array.from(new Set([baseImageUrl, ...layers.map((l) => l.img)].filter(Boolean)));
  if (urls.length === 0) {
    pending = false;
  } else {
    const loadAll = Promise.allSettled(
      urls.map(async (u) => {
        const img = await loadImage(u);
        if (!dead) decodedImages.set(u, img);
      }),
    );
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 2000);
    });
    void Promise.race([loadAll, timeout]).then(() => {
      if (timer) clearTimeout(timer);
      if (dead) return;
      pending = false;
      paint();
      onUpdated?.();
    });
  }

  return {
    canvas,
    get pending() {
      return pending;
    },
    destroy() {
      dead = true;
      if (timer) clearTimeout(timer);
      decodedImages.clear();
    },
  };
}

/**
 * Convenience async helper returning a ready 512x740 canvas (used by tests & export previews).
 */
export async function renderPackTextureCanvas(config: PackCoverConfig): Promise<HTMLCanvasElement> {
  return new Promise((resolve) => {
    let settled = false;
    const handle = createPackTextureCanvas(config, () => {
      if (!settled) {
        settled = true;
        resolve(handle.canvas);
      }
    });
    if (!handle.pending && !settled) {
      settled = true;
      resolve(handle.canvas);
    }
  });
}

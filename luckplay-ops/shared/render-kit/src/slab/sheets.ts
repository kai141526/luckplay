import type { CSSProperties } from 'react';
import type { SlabVariantKey } from './types';

type Rect = readonly [x: number, y: number, w: number, h: number];
type SideSpec = readonly [frame: Rect, aperture: Rect, label?: Rect];

/**
 * Exact source pixel coordinates for the 12 photographic slab holders (front & back).
 * Format: [frameRect, cardApertureRect, labelRect?].
 */
export const SLAB_SHEETS: Record<SlabVariantKey, readonly [front: SideSpec, back: SideSpec]> = {
  black: [
    [[2, 3, 796, 1276], [71, 306, 624, 866], [188, 53, 526, 155]],
    [[4, 4, 793, 1294], [94, 321, 631, 878]],
  ],
  gold: [
    [[5, 5, 791, 1250], [101, 305, 609, 856], [202, 50, 526, 156]],
    [[4, 3, 793, 1259], [94, 303, 618, 857]],
  ],
  gem: [
    [[4, 5, 792, 1249], [91, 308, 616, 858], [203, 51, 518, 155]],
    [[4, 2, 793, 1250], [96, 306, 612, 845], [91, 53, 166, 150]],
  ],
  silver: [
    [[7, 4, 788, 1241], [89, 303, 612, 848], [206, 54, 512, 154]],
    [[6, 4, 790, 1237], [99, 300, 613, 850]],
  ],
  standard: [
    [[3, 4, 678, 1174], [57, 337, 561, 782], [75, 114, 518, 151]],
    [[5, 4, 692, 1178], [70, 342, 560, 782], [289, 75, 327, 203]],
  ],
  pristine: [
    [[7, 7, 768, 1310], [83, 384, 610, 859], [109, 146, 576, 171]],
    [[7, 5, 778, 1316], [87, 380, 621, 870], [310, 84, 369, 236]],
  ],
  sgc: [
    [[9, 5, 784, 1267], [109, 348, 586, 815], [138, 121, 526, 132]],
    [[3, 6, 793, 1268], [110, 347, 587, 812]],
  ],
  sgc10: [
    [[6, 6, 673, 1088], [87, 294, 516, 724], [118, 105, 455, 114]],
    [[7, 5, 676, 1095], [88, 296, 518, 728]],
  ],
  tag: [
    [[368, 54, 885, 1498], [454, 442, 704, 997], [458, 198, 681, 188]],
    [[371, 53, 886, 1498], [455, 444, 703, 997], [459, 194, 684, 189]],
  ],
  ars: [
    [[45, 35, 2272, 3588], [315, 284, 1747, 2453], [377, 2828, 1615, 492]],
    [[10, 8, 1635, 2589], [203, 205, 1245, 1749], [867, 2026, 532, 347]],
  ],
  psa: [
    [[9, 9, 682, 1180], [74, 318, 565, 786], [50, 50, 610, 178]],
    [[8, 8, 692, 1172], [78, 319, 555, 776], [54, 50, 600, 182]],
  ],
  perfect: [
    [[6, 12, 685, 1184], [68, 352, 560, 780], [72, 123, 550, 184]],
    [[5, 9, 693, 1180], [68, 348, 560, 782], [276, 92, 349, 207]],
  ],
};

export const SLAB_VARIANT_KEYS: readonly SlabVariantKey[] = Object.keys(SLAB_SHEETS) as SlabVariantKey[];

export function getSlabPlateAssetUrl(variant: SlabVariantKey, back = false): string {
  const filename = `${variant}${back ? '-r' : '-f'}.webp`;
  return new URL(`../../assets/slab/${filename}`, import.meta.url).href;
}

export function getPsaPaperAssetUrl(): string {
  return new URL('../../assets/slab/psa-paper.webp', import.meta.url).href;
}

export function computeSlabRegionVars(variant: SlabVariantKey, back = false): CSSProperties {
  const side = SLAB_SHEETS[variant][back ? 1 : 0];
  const [frame, hole, paper] = side;
  const [fx, fy, fw, fh] = frame;
  const pct = (v: number, total: number) => `${((100 * v) / total).toFixed(4)}%`;
  const toRect = ([x, y, w, h]: Rect) => [pct(x - fx, fw), pct(y - fy, fh), pct(w, fw), pct(h, fh)] as const;

  const [wx, wy, ww, wh] = toRect(hole);
  const labelRect: Rect = back && variant !== 'tag' ? frame : (paper ?? frame);
  const [lx, ly, lw, lh] = toRect(labelRect);

  return {
    '--shot-wx': wx,
    '--shot-wy': wy,
    '--shot-ww': ww,
    '--shot-wh': wh,
    '--shot-lx': lx,
    '--shot-ly': ly,
    '--shot-lw': lw,
    '--shot-lh': lh,
  } as CSSProperties;
}

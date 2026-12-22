import type { UnboxFrameState, UnboxRarityTier, UnboxTierKey } from './types';

function clamp(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function progress(a: number, b: number, t: number): number {
  return clamp((t - a) / (b - a));
}

function smooth(x: number): number {
  return x * x * (3 - 2 * x);
}

function ease(a: number, b: number, t: number): number {
  return smooth(progress(a, b, t));
}

function pulse(a: number, b: number, c: number, t: number): number {
  return ease(a, b, t) * (1 - ease(b, c, t));
}

const LENGTHS: Record<UnboxTierKey, number> = {
  base: 10.8,
  rare: 11.8,
  epic: 12.4,
  chase: 13.5,
};

export interface TierTiming {
  beat3: number;
  flipAt: number;
  rollAt: number;
  length: number;
}

export function getTierKey(tier: UnboxRarityTier): UnboxTierKey {
  switch (tier) {
    case 1:
      return 'rare';
    case 2:
      return 'epic';
    case 3:
      return 'chase';
    default:
      return 'base';
  }
}

export function getTierTiming(tier: UnboxTierKey): TierTiming {
  const chase = tier === 'chase';
  return {
    beat3: chase ? 8.25 : 7.85,
    flipAt: chase ? 10.25 : 9.65,
    rollAt: chase ? 11.4 : 10.7,
    length: LENGTHS[tier],
  };
}

function fracture(t: number): number {
  const x = Math.max(0, t - 2.48) * 7.1;
  return 1 - (1 + x) * Math.exp(-x) + 0.24 * Math.max(0, t - 2.48) * smooth(progress(2.48, 2.67, t));
}

const QUARTER_TURN = Math.log(0.32635182233307) / Math.log((2.17 - 1.65) / 0.85);

function pose(scale: number, y: number, z: number, pitch: number, yaw: number, roll: number): Float32Array {
  const a = Math.cos(pitch);
  const b = Math.sin(pitch);
  const c = Math.cos(yaw);
  const d = Math.sin(yaw);
  const e = Math.cos(roll);
  const f = Math.sin(roll);
  return new Float32Array([
    (e * c - f * b * d) * scale, (f * c + e * b * d) * scale, -a * d * scale, 0,
    -f * a * scale, e * a * scale, b * scale, 0,
    (e * d + f * b * c) * scale, (f * d - e * b * c) * scale, a * c * scale, 0,
    0, y, z, 1,
  ]);
}

export function sampleUnboxTimeline(t: number, tier: UnboxRarityTier = 0, reduced = false): UnboxFrameState {
  const chase = tier === 3;
  const { beat3, flipAt, rollAt } = getTierTiming(chase ? 'chase' : 'base');
  const entry = 1 - Math.pow(1 - progress(0.11, 1, t), 1.7);
  const lift = ease(1, 1.65, t);
  const spin = smooth(Math.pow(progress(1.65, 2.5, t), QUARTER_TURN));
  const tilt = ((-14 * Math.PI) / 180) * ease(1.92, 2.5, t);
  const scale = (0.42 + 0.58 * entry) * (1 + 0.04 * lift);
  const packMat = pose(scale, 0.06 * lift, -7.6 + 5.05 * entry, 0.095 * ease(2.2, 2.5, t), 2 * Math.PI * spin, tilt);
  const flip = ease(flipAt, rollAt, t);

  const ignition = reduced ? 0 : pulse(2.43, 2.65, 3.2, t) + 0.86 * pulse(3.42, 4.08, 4.47, t);
  const release = reduced ? 0 : pulse(0.32, 0.545, 0.98, flip);

  let beat = 0;
  let beatAlpha = 0;
  const beats: readonly [number, number, number][] = [
    [1, 4.85, 6],
    [2, 6.35, 7.5],
    [3, beat3, flipAt - 0.3],
  ];
  for (const [i, start, end] of beats) {
    if (t >= start && t < end) {
      beat = i;
      beatAlpha = ease(start, start + 0.17, t) * (1 - ease(end - 0.19, end, t));
    }
  }

  const tension = chase ? 0.25 * pulse(7.85, 7.94, 8.04, t) + 0.3 * pulse(8.04, 8.12, 8.25, t) : 0;

  return {
    t,
    ignition,
    release,
    packMat,
    coreTilt: tilt,
    coreScale: 1 + 0.14 * ease(2.5, 4.05, t),
    coreAlpha: ease(2.49, 2.575, t) * (1 - ease(3.82, 4.08, t)),
    crack: ease(2.1, 2.55, t) * (1 - 0.8 * ease(2.66, 3.3, t)),
    explode: fracture(t),
    glass: 0.035 * ease(2.2, 2.5, t) + 0.965 * fracture(t),
    packLight: ease(0.02, 0.25, t),
    debrisAlpha: 1 - ease(3.78, 4.16, t),
    burstAmt: (1.42 * ease(0.16, 1.6, t) * (1 - 0.68 * pulse(2.04, 2.43, 2.66, t)) + 0.68 * ignition) * (1 - ease(4.0, 4.53, t)),
    bloomAmt: reduced ? 0 : pulse(3.72, 4.08, 4.55, t),
    spotAmt: ease(4.12, 4.52, t) * (1 - tension),
    floorGlow: 0.35 + 0.65 * flip,
    tierIdx: tier,
    tierMix: ease(beat3, beat3 + (chase ? 0.22 : 0.77), t),
    boltAmt: reduced ? 0 : pulse(beat3, beat3 + 0.14, beat3 + 0.94, t),
    waveT: t - beat3,
    confettiT: chase && !reduced ? t - flipAt : -1,
    reduced,
    beat,
    beatAlpha,
    flip,
    flipAt,
    rollAt,
    beat3,
    slabAlpha: ease(4.12, 4.52, t),
    holo: pulse(rollAt - 0.2, rollAt + 0.03, rollAt + 0.66, t),
    step: t < 2.5 ? 1 : t < 4.5 ? 2 : t < flipAt ? 3 : 4,
  };
}

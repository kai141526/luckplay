import type { PackCoverConfig } from '../pack/types';

export type UnboxContainerType = 'FOIL_POUCH' | 'MYSTERY_BOX' | 'TREASURE_CRATE' | 'ENVELOPE';

/** 0 = base, 1 = rare, 2 = epic, 3 = chase */
export type UnboxRarityTier = 0 | 1 | 2 | 3;

export type UnboxTierKey = 'base' | 'rare' | 'epic' | 'chase';

export interface UnboxFrameState {
  t: number;
  ignition: number;
  release: number;
  packMat: Float32Array;
  coreTilt: number;
  coreScale: number;
  coreAlpha: number;
  crack: number;
  explode: number;
  glass: number;
  packLight: number;
  debrisAlpha: number;
  burstAmt: number;
  bloomAmt: number;
  spotAmt: number;
  floorGlow: number;
  tierIdx: UnboxRarityTier;
  tierMix: number;
  boltAmt: number;
  waveT: number;
  confettiT: number;
  reduced: boolean;
  beat: number;
  beatAlpha: number;
  flip: number;
  flipAt: number;
  rollAt: number;
  beat3: number;
  slabAlpha: number;
  holo: number;
  step: 1 | 2 | 3 | 4;
  floorY?: number;
  cardHalf?: [number, number];
  captionHalf?: number;
  valueAlpha?: number;
}

export interface UnboxMountOptions {
  packConfig: PackCoverConfig;
  onResize?: () => void;
}

export interface UnboxController {
  readonly backend: 'webgl2' | '2d';
  readonly loading: boolean;
  readonly disposed: boolean;
  renderFrame(state: UnboxFrameState): void;
  resize(width?: number, height?: number, dpr?: number): void;
  destroy(): void;
}

export interface UnboxContainerDescriptor {
  readonly type: UnboxContainerType;
  readonly label: string;
  readonly supported: boolean;
  mount?: (container: HTMLElement, options: UnboxMountOptions) => UnboxController;
}

export interface UnboxStageGLProps {
  containerType?: UnboxContainerType;
  packConfig: PackCoverConfig;
  tier?: UnboxRarityTier;
  /** Playback time in seconds. If omitted and autoPlay=true, plays internally via rAF. */
  timeSec?: number;
  autoPlay?: boolean;
  reducedMotion?: boolean;
  className?: string;
  onFrame?: (state: UnboxFrameState) => void;
  onComplete?: () => void;
}

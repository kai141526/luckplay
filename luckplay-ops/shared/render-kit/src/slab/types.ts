export type GradingAgency = 'PSA' | 'BGS' | 'CGC' | 'SGC' | 'TAG' | 'ARS';

export type CardRenderMode = 'AUTO_SLAB' | 'DIRECT_PHOTO';

export type SlabVariantKey =
  | 'psa'
  | 'black'
  | 'gold'
  | 'gem'
  | 'silver'
  | 'standard'
  | 'pristine'
  | 'perfect'
  | 'sgc'
  | 'sgc10'
  | 'tag'
  | 'ars';

export interface GradingAgencyMeta {
  code: GradingAgency;
  name: string;
  supportsTenPlus: boolean;
  commonScores: readonly string[];
}

export interface SlabVariantInput {
  renderMode?: CardRenderMode;
  gradeEntity?: string | null;
  gradeScore?: string | number | null;
  gradeLabel?: string | null;
  gradeSub?: string | null;
  conditionType?: string | null;
}

export interface ResolvedSlabVariant {
  mode: CardRenderMode;
  variant: SlabVariantKey | null;
  isNeutralFallback: boolean;
  entity: GradingAgency | '';
  score: string;
  gradeLabel: string;
  gradeSub: string;
}

/**
 * Strictly whitelisted public display fields for redacted slab labels.
 * Certificate numbers, serial numbers, and subgrades are intentionally absent
 * and actively stripped by the sanitizer even if accidentally embedded in text.
 */
export interface SlabLabelDisplayInput {
  title?: string | null;
  year?: string | number | null;
  series?: string | null;
  printing?: string | null;
}

export interface SlabCardViewProps extends SlabVariantInput, SlabLabelDisplayInput {
  frontImageUrl: string;
  backImageUrl?: string | null;
  alt?: string;
  className?: string;
  size?: 'mini' | 'grid' | 'vault' | 'hero' | 'inspector';
  /** Controlled or uncontrolled back side state (ignored if backImageUrl is absent) */
  showBack?: boolean;
  onToggleBack?: (nextBack: boolean) => void;
  /** Show built-in flip toggle button when backImageUrl is present (default true) */
  allowFlip?: boolean;
}

export type PackTemplateCategory = '3D_STUDIO' | 'PROCEDURAL' | 'CUSTOM';

export type PackTemplateFamilyId =
  | '3d-pkm'
  | '3d-op'
  | 'tech'
  | 'sport'
  | 'luxury'
  | 'motorsport'
  | 'gaming'
  | 'gem'
  | 'custom';

export type PackTemplateTier = 't1' | 't2' | 't3' | 't4' | 't5' | 'procedural' | 'custom';

export type ProceduralPattern =
  | 'brushed'
  | 'sixband'
  | 'reddot'
  | 'grooves'
  | 'silk'
  | 'prism'
  | 'carbon'
  | 'halftone'
  | 'fluted'
  | 'arcwave'
  | 'hazard'
  | 'checker'
  | 'racing'
  | 'split'
  | 'quilted'
  | 'webbing'
  | 'luxgold'
  | 'sunburst'
  | 'holo';

export interface ProceduralRecipe {
  pattern: ProceduralPattern;
  c1: readonly [number, number, number];
  c2: readonly [number, number, number];
  c3: readonly [number, number, number];
}

export interface PackTemplateItem {
  code: string;
  category: PackTemplateCategory;
  family: PackTemplateFamilyId;
  ipCode: 'PKM' | 'OP' | 'GENERIC' | 'CUSTOM';
  seriesId?: string;
  tier: PackTemplateTier;
  name: string;
  zhName: string;
  coverUrl: string;
  thumbUrl: string;
  lightInk: boolean;
  deprecated: boolean;
  procedural?: ProceduralRecipe;
}

export interface PackTemplateQuery {
  category?: PackTemplateCategory;
  family?: PackTemplateFamilyId;
  ipCode?: 'PKM' | 'OP' | 'GENERIC';
  tier?: PackTemplateTier;
  keyword?: string;
  includeDeprecated?: boolean;
  page?: number;
  pageSize?: number;
}

export interface PackTemplateQueryResult {
  items: PackTemplateItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ResolvedPackTemplate {
  template: PackTemplateItem;
  isFallback: boolean;
  isCustomMedia: boolean;
}

export interface PackCoverLayer {
  skuId?: string;
  img: string;
  /** Horizontal center in percent (0..100) within foreground stage */
  x: number;
  /** Vertical center in percent (0..100) within foreground stage */
  y: number;
  scale?: number;
  rot?: number;
  z?: number;
}

export interface PackCoverConfig {
  templateCode: string;
  customMediaUrl?: string | null;
  title?: string;
  showTitleOnCover?: boolean;
  layers?: PackCoverLayer[];
}

export interface PackCoverViewProps {
  config: PackCoverConfig;
  className?: string;
  /** Admin drag-and-drop foreground layer editing mode (default false) */
  editable?: boolean;
  selectedLayerIdx?: number;
  onSelectLayer?: (idx: number) => void;
  onChangeLayers?: (next: PackCoverLayer[]) => void;
}

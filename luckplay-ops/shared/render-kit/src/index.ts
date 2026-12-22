// @luckplay/render-kit — Shared visual rendering kit for luckplay-web & luckplay-admin
// Strict domain separation: slab (S2.0a), pack & containers (S2.0b)
export * as slab from './slab';
export * as pack from './pack';
export * as containers from './containers';

export {
  GRADING_AGENCIES,
  SlabCardView,
  getAllowedLabels,
  resolveSlabVariant,
  type CardRenderMode,
  type GradingAgency,
  type ResolvedSlabVariant,
  type SlabCardViewProps,
} from './slab';

export {
  CUSTOM_MEDIA_TEMPLATE_CODE,
  DEFAULT_SAFE_TEMPLATE_CODE,
  PACK_TEMPLATE_CATALOG,
  PACK_TEMPLATE_FAMILIES,
  PackCoverView,
  createPackTextureCanvas,
  getPresetCoverLayers,
  queryPackTemplates,
  renderPackTextureCanvas,
  resolvePackTemplate,
  type PackCoverConfig,
  type PackCoverLayer,
  type PackTemplateItem,
  type PackTemplateQuery,
} from './pack';

export {
  UnboxStageGL,
  listUnboxContainers,
  mountFoilPouchGL,
  registerUnboxContainer,
  resolveUnboxContainer,
  sampleUnboxTimeline,
  type UnboxContainerType,
  type UnboxController,
  type UnboxRarityTier,
  type UnboxStageGLProps,
} from './containers';

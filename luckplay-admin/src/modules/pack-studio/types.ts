import type { PackCoverLayer, UnboxContainerType } from '../../shared/renderKit';

export type PackMode = 'VENDING' | 'ORIPA';
export type PackStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' | 'DISABLED_RISK';
export type PoolStatus = 'ACTIVE' | 'SUPERSEDED' | 'DISABLED_RISK' | 'UNPUBLISHED';
export type PricingMode = 'FIXED_LOCAL' | 'FX_FROM_USD';
export type WeightMode = 'EQUAL_IN_TIER' | 'INVERSE_VALUE' | 'MANUAL';
export type UnpublishMode = 'EMERGENCY_HALT' | 'GRACEFUL_OFFLINE';

export interface CatalogIP {
  id: string;
  ip_code: string;
  name_en: string;
  is_active: boolean;
}

export interface WarehouseItem {
  id: string;
  warehouse_code: string;
  warehouse_name: string;
  is_enabled: boolean;
}

export interface PickerSKU {
  id: string;
  sku_code: string;
  public_id: string;
  owner_site_code: string;
  ip_code: string;
  sku_type: string;
  display_name: string;
  front_image_url: string;
  grade_entity: string | null;
  grade_score: number | null;
  grade_label: string | null;
  approved_fmv_minor?: number;
  pricing_status?: 'APPROVED' | 'UNRESOLVED';
  gacha_eligible?: boolean;
  ineligible_reason?: string;
  selected_supply_source?: string;
  supply_available_qty?: number;
}

export interface SKUPagedResponse {
  items: PickerSKU[];
  total: number;
  page: number;
  page_size: number;
}

export interface DraftTier {
  tier_code: string;
  label: string;
  color?: string;
  sort_order: number;
  target_weight: number;
}

export interface DraftPoolItem {
  sku_id: string;
  warehouse_id: string;
  tier_code: string;
  manual_weight?: number;
  sku_code?: string;
  sku_display_name?: string;
  front_image_url?: string;
  sku_type?: string;
  grade_entity?: string | null;
  grade_score?: number | null;
  approved_fmv_minor?: number;
}

export interface StagedSiteListingInput {
  site_code: string;
  pricing_mode: PricingMode;
  local_price_minor: number;
  sort_order: number;
}

export interface DraftPoolConfig {
  weight_mode: WeightMode;
  tiers: DraftTier[];
  items: DraftPoolItem[];
  staged_base_price_micro_usd?: number;
  staged_target_margin_permille?: number;
  staged_listings?: StagedSiteListingInput[];
}

export interface PackSiteListing {
  pack_id: string;
  site_code: string;
  pricing_mode: PricingMode;
  currency: string;
  local_price_minor: number;
  is_published: boolean;
  sort_order: number;
  published_at?: string;
  unpublished_at?: string;
  unpublish_reason?: string;
}

export interface PackCoverConfigJSON {
  showTitleOnCover: boolean;
  lightInk?: boolean;
  layers: PackCoverLayer[];
}

export interface PackRecord {
  id: string;
  pack_code: string;
  owner_site_code: string;
  ip_id: string;
  ip_code: string;
  pack_mode: PackMode;
  display_name: string;
  display_name_i18n: Record<string, string>;
  tag_label: string;
  unbox_container_type: UnboxContainerType;
  template_code: string;
  cover_image_key: string;
  cover_image_url: string;
  cover_config_json: PackCoverConfigJSON;
  draft_pool_json: DraftPoolConfig;
  active_pool_version_id?: string;
  latest_version_no: number;
  base_price_micro_usd: number;
  target_margin_permille: number;
  draw_count: number;
  status: PackStatus;
  revision: number;
  listings: PackSiteListing[];
  created_at: string;
  updated_at: string;
}

export interface TierSummary {
  tier_code: string;
  label: string;
  color?: string;
  sort_order: number;
  weight: number;
  item_count: number;
}

export interface MarginProofSite {
  site_code: string;
  currency: string;
  pack_price_minor: number;
  pack_price_micro_usd: number;
  max_deposit_fee_minor: number;
  expected_cmax_minor: number;
  expected_cmax_micro_usd: number;
  rebate_envelope_permille: number;
  required_margin_permille: number;
  actual_net_margin_permille: number;
  actual_net_margin_usd_permille: number;
  suggested_price_minor?: number;
  suggested_price_micro_usd?: number;
  suggested_price_warning?: string;
  policy_version: number;
  fx_version_id: string;
  fx_version_no: number;
}

export interface PoolVersionItem {
  id: string;
  pool_version_id: string;
  sku_id: string;
  warehouse_id: string;
  supply_source: 'IN_VAULT' | 'PREORDER_QUOTA';
  quota_revision: number;
  tier_code: string;
  weight: number;
  ticket_start: number;
  ticket_end: number;
  fmv_snapshot_currency: string;
  fmv_snapshot_minor: number;
  c_max_micro_usd: number;
  sku_code?: string;
  sku_display_name?: string;
}

export interface PoolVersion {
  id: string;
  pack_id: string;
  version_no: number;
  pack_mode: PackMode;
  pool_hash: string;
  status: PoolStatus;
  total_weight: number;
  expected_cost_micro_usd: number;
  superseded_grace_until?: string;
  halt_reason?: string;
  manual_resume_required: boolean;
  margin_proof_json: MarginProofSite[];
  tier_summary_json: TierSummary[];
  items?: PoolVersionItem[];
  create_by: string;
  created_at: string;
}

export interface PreviewCompileResult {
  version_no: number;
  pool_hash: string;
  total_weight: number;
  expected_cost_micro_usd: number;
  tiers: TierSummary[];
  items: PoolVersionItem[];
  site_proofs: MarginProofSite[];
  eligible: boolean;
  block_reasons?: string[];
}

export type AutofillFormFilter = 'ALL' | 'GRADED' | 'RAW';
export type AutofillMode = 'REPLACE' | 'MERGE';

export interface AutofillTierRuleInput {
  tier_code: string;
  fmv_min_minor: number;
  fmv_max_minor?: number | null;
  max_count: number;
}

export interface AutofillDraftItem {
  sku_id: string;
  warehouse_id: string;
  tier_code: string;
  sku_code: string;
  sku_display_name: string;
  front_image_url: string;
  approved_fmv_minor: number;
  currency: string;
  grade_entity?: string | null;
  grade_score?: number | null;
  supply_source: 'IN_VAULT' | 'PREORDER_QUOTA';
  available_qty: number;
}

export interface AutofillExcludedStats {
  disabled_for_gacha: number;
  unselected_source: number;
  low_stock_or_singleton: number;
  price_expired: number;
  missing_image: number;
}

export interface AutofillDraftResult {
  pack_id: string;
  ip_code: string;
  site_code: string;
  warehouse_id: string;
  currency: string;
  mode: AutofillMode;
  items: AutofillDraftItem[];
  tier_counts: Record<string, number>;
  tier_warnings: string[];
  excluded_stats: AutofillExcludedStats;
  scanned_total: number;
}

export function formatMinor(minor: number | undefined, decimals = 2): string {
  if (minor == null) return '—';
  const scale = 10 ** decimals;
  return (minor / scale).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatPctFromWeight(weight: number): string {
  return ((weight / 100_000_000) * 100).toFixed(4) + '%';
}

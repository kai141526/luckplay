import type {
  AutofillDraftItem,
  AutofillMode,
  AutofillTierRuleInput,
  DraftTier,
  MarginProofSite,
  PricingMode,
} from './types';

export interface SkuPickerQueryInput {
  siteCode: string;
  warehouseId?: string;
  ipCode?: string;
  keyword?: string;
  fmvMin?: string;
  fmvMax?: string;
  isGraded: 'ALL' | 'true' | 'false';
  gradeEntity?: string;
  page: number;
  pageSize: 10 | 20 | 50;
  decimals: number;
}

export interface TierRuleFormRow {
  tier_code: string;
  label: string;
  minMajor: string;
  maxMajor: string;
  maxCount: number;
}

export interface PoolDraftItemState {
  sku_id: string;
  warehouse_id: string;
  tier_code: string;
  manual_weight?: number;
  sku_code?: string;
  display_name?: string;
  front_image_url?: string;
  approved_fmv_minor?: number;
}

/**
 * 构建 S2.5 分页选卡查询参数：裸卡态自动清除评级公司条件，按站点小数位转为最小整数单位。
 */
export function buildSkuPickerQueryParams(input: SkuPickerQueryInput): URLSearchParams {
  const params = new URLSearchParams();
  params.set('site_code', input.siteCode);
  if (input.warehouseId) params.set('warehouse_id', input.warehouseId);
  if (input.ipCode) params.set('ip_code', input.ipCode);
  if (input.keyword && input.keyword.trim()) params.set('keyword', input.keyword.trim());

  const scale = 10 ** input.decimals;
  if (input.fmvMin != null && input.fmvMin.trim() !== '' && !Number.isNaN(Number(input.fmvMin))) {
    params.set('fmv_min_minor', String(Math.max(0, Math.round(Number(input.fmvMin) * scale))));
  }
  if (input.fmvMax != null && input.fmvMax.trim() !== '' && !Number.isNaN(Number(input.fmvMax))) {
    params.set('fmv_max_minor', String(Math.max(0, Math.round(Number(input.fmvMax) * scale))));
  }
  params.set('is_graded', input.isGraded);
  if (input.isGraded !== 'false' && input.gradeEntity) {
    params.set('grade_entity', input.gradeEntity);
  }
  params.set('page', String(Math.max(1, Math.floor(input.page || 1))));
  params.set('page_size', String(input.pageSize));
  return params;
}

/**
 * 为 S2.6 草稿规则填充弹窗生成默认档位规则行。
 */
export function buildDefaultAutofillRules(tiers: DraftTier[]): TierRuleFormRow[] {
  const presets: Array<{ min: string; max: string; cap: number }> = [
    { min: '1000', max: '', cap: 3 },
    { min: '300', max: '999.99', cap: 6 },
    { min: '80', max: '299.99', cap: 10 },
    { min: '1', max: '79.99', cap: 15 },
    { min: '1', max: '49.99', cap: 15 },
    { min: '1', max: '29.99', cap: 15 },
  ];
  return tiers.map((t, idx) => {
    const p = presets[idx] ?? { min: '1', max: '', cap: 10 };
    return {
      tier_code: t.tier_code,
      label: t.label || t.tier_code,
      minMajor: p.min,
      maxMajor: p.max,
      maxCount: p.cap,
    };
  });
}

/**
 * 将 S2.6 表单中的元/泰铢金额规则校验并换算为最小整数单位，单档张数硬夹在 1..30。
 */
export function buildAutofillTierRulesPayload(
  ruleRows: TierRuleFormRow[],
  decimals: number,
): AutofillTierRuleInput[] {
  const scale = 10 ** decimals;
  return ruleRows.map((r) => {
    const minNum = r.minMajor.trim() === '' ? 0 : Number(r.minMajor);
    const maxTrim = r.maxMajor.trim();
    const maxNum = maxTrim === '' ? null : Number(maxTrim);
    if (!Number.isFinite(minNum) || minNum < 0) {
      throw new Error(`档位 ${r.tier_code} 最低 FMV 无效`);
    }
    if (maxNum != null && (!Number.isFinite(maxNum) || maxNum < minNum)) {
      throw new Error(`档位 ${r.tier_code} 最高 FMV 不能低于最低 FMV`);
    }
    return {
      tier_code: r.tier_code,
      fmv_min_minor: Math.round(minNum * scale),
      fmv_max_minor: maxNum == null ? null : Math.round(maxNum * scale),
      max_count: Math.min(30, Math.max(1, Math.floor(Number(r.maxCount) || 1))),
    };
  });
}

/**
 * S2.6 回填合并逻辑：REPLACE 替换当前草稿；MERGE 保留已有草稿并按 sku_id 去重追加。
 */
export function mergeAutofillDraftItems(
  existing: PoolDraftItemState[],
  incoming: AutofillDraftItem[],
  mode: AutofillMode,
  fallbackWarehouseId: string,
): PoolDraftItemState[] {
  const mapped: PoolDraftItemState[] = incoming.map((s) => ({
    sku_id: s.sku_id,
    warehouse_id: s.warehouse_id || fallbackWarehouseId,
    tier_code: s.tier_code,
    sku_code: s.sku_code,
    display_name: s.sku_display_name,
    front_image_url: s.front_image_url,
    approved_fmv_minor: s.approved_fmv_minor,
  }));
  if (mode === 'MERGE') {
    const existingIds = new Set(existing.map((x) => x.sku_id));
    return [...existing, ...mapped.filter((x) => !existingIds.has(x.sku_id))];
  }
  return mapped;
}

/**
 * S2.6 采用建议价换算：按 FIXED_LOCAL / FX_FROM_USD 模式保真回填草稿输入框（零精度损失）。
 */
export function computeAdoptedPriceInputs(
  sp: Pick<MarginProofSite, 'suggested_price_minor' | 'suggested_price_micro_usd'>,
  pricingMode: PricingMode,
  siteDecimals: number,
  currentLocalDisplay: string,
  currentBaseUSD: string,
): { nextLocalDisplay: string; nextBaseUSD: string } {
  const nextLocalDisplay =
    sp.suggested_price_minor && sp.suggested_price_minor > 0
      ? (sp.suggested_price_minor / 10 ** siteDecimals).toFixed(siteDecimals)
      : currentLocalDisplay;
  const nextBaseUSD =
    pricingMode === 'FX_FROM_USD' && sp.suggested_price_micro_usd && sp.suggested_price_micro_usd > 0
      ? (sp.suggested_price_micro_usd / 1_000_000).toFixed(6)
      : currentBaseUSD;
  return { nextLocalDisplay, nextBaseUSD };
}

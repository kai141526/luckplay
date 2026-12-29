import { t, type AdminLocale } from '../../i18n';
import type {
  AutofillDraftItem,
  AutofillMode,
  AutofillTierRuleInput,
  DraftTier,
  MarginProofSite,
  PricingMode,
  UnpublishMode,
  WeightMode,
} from './types';

export const TOTAL_WEIGHT_1E8 = 100_000_000;

/**
 * 卡包下架双签的规范化签名串（前端发起 1签 与「同参数待复核单检测」共用）。
 * 与后端 killswitch.CoSignTarget 的 digest 语义对应：同卡包 + 同停售模式 + 同站点集合 → 同一串；
 * 任何参数变化都会改变 dest_hash，后端才允许另发起一单。
 */
export function buildUnpublishCanonical(packId: string, mode: UnpublishMode, selectedSites: string[]): string {
  const normSites =
    mode === 'EMERGENCY_HALT'
      ? []
      : Array.from(new Set(selectedSites.map((s) => s.trim().toUpperCase()).filter(Boolean))).sort();
  return `PACK_UNPUBLISH|${packId}|${mode}|${normSites.join(',')}`;
}

/**
 * 审批单过期判定（纯函数）：expires_at 为后端 UTC ISO 串，nowMs 为当前 epoch 毫秒。
 * 扫描器落库前，前端按校准后的服务端时间判断。
 */
export function isApprovalExpired(expiresAt: string, nowMs: number): boolean {
  const t = new Date(expiresAt).getTime();
  return Number.isFinite(t) && t <= nowMs;
}

export function matchesUnpublishApproval(
  row: { site_code: string; target_order_id: string; amount_minor: number; currency: string; dest_hash: string },
  site: string, packId: string, version: number, hash: string,
): boolean {
  return !!hash && row.site_code === site && row.target_order_id === packId && row.dest_hash === hash &&
    row.amount_minor === Math.max(1, version) && row.currency === 'USD';
}

export function approvalStatusAt(a: { status: string; expires_at: string }, nowMs: number): string {
  if ((a.status === 'PENDING_CHECKER' || a.status === 'APPROVED') && isApprovalExpired(a.expires_at, nowMs)) {
    return 'EXPIRED';
  }
  return a.status;
}

/**
 * 审批单 ID 输入归一化：兼容整串审批单号（APR- 前缀，大小写不敏感）与纯数字 ID，
 * 去除首尾/内部空白；非法输入返回空串，由调用方报错提示。
 */
export function normalizeApprovalId(raw: string): string {
  const trimmed = raw.trim().replace(/^APR[\s-]*/i, '').replace(/\s+/g, '');
  return /^\d+$/.test(trimmed) ? trimmed : '';
}

export type PickerEligibility = 'eligible' | 'ineligible' | 'all';

export interface SkuPickerQueryInput {
  eligibility?: PickerEligibility;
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
  sku_type?: string;
  grade_entity?: string | null;
  grade_score?: number | null;
  approved_fmv_minor?: number;
}

/**
 * 构建 S2.5 分页选卡查询参数：裸卡态自动清除评级公司条件，按站点小数位转为最小整数单位。
 */
export function buildSkuPickerQueryParams(input: SkuPickerQueryInput): URLSearchParams {
  const params = new URLSearchParams();
  params.set('site_code', input.siteCode);
  if (input.eligibility) params.set('eligibility', input.eligibility);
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

export interface LocalCompiledRow {
  item: PoolDraftItemState;
  tier_code: string;
  weight: number;
  pctStr: string;
  oneIn: number;
  ticketStart: number;
  ticketEnd: number;
}

export interface LocalCompileSummary {
  rows: LocalCompiledRow[];
  totalWeight: number;
  deltaWeight: number;
  rawTierWeightSum: number;
  invalidZeroCount: number;
  sumValid: boolean;
  tierSkuCounts: Record<string, number>;
  tierWeights: Record<string, number>;
  evMinor: number;
  rtpPct: number;
  estFeePct: number;
  estNetMarginPct: number;
  suggestedPriceMinor: number;
}

function largestRemainderInt(rawShares: number[], totalInt: number, keys: string[]): number[] {
  if (rawShares.length === 0) return [];
  const floors = rawShares.map((v) => Math.max(1, Math.floor(v)));
  let rem = totalInt - floors.reduce((s, v) => s + v, 0);
  const order = rawShares
    .map((v, i) => ({ i, frac: v - Math.floor(v), key: keys[i] ?? String(i) }))
    .sort((a, b) => b.frac - a.frac || a.key.localeCompare(b.key));
  let idx = 0;
  while (rem !== 0 && order.length > 0) {
    const t = order[idx % order.length].i;
    if (rem > 0) {
      floors[t] += 1;
      rem -= 1;
    } else if (floors[t] > 1) {
      floors[t] -= 1;
      rem += 1;
    }
    idx += 1;
    if (idx > order.length * 10 && rem < 0) break;
  }
  return floors;
}

/**
 * 实时前端 1e8 票权与毛利试算引擎：支持 EQUAL_IN_TIER（默认档内均分）、INVERSE_VALUE（按卡价反比）与 MANUAL（单卡自由微调）。
 * 所有正式发布仍由后端 pure *big.Int 编译器权威复验并生成不可变 PoolHash。
 */
export function compileLocalPackDraft(params: {
  weightMode: WeightMode;
  tiers: DraftTier[];
  items: PoolDraftItemState[];
  localPriceMinor: number;
  targetMarginPct: number;
  estFeePct?: number;
}): LocalCompileSummary {
  const { weightMode, tiers, items, localPriceMinor, targetMarginPct } = params;
  const estFeePct = params.estFeePct ?? 2.1;
  const tierSet = new Set(tiers.map((t) => t.tier_code));
  const fallbackTier = tiers[tiers.length - 1]?.tier_code ?? 'BASE';
  const tierSkuCounts: Record<string, number> = {};
  const tierWeights: Record<string, number> = {};
  for (const t of tiers) {
    tierSkuCounts[t.tier_code] = 0;
    tierWeights[t.tier_code] = 0;
  }
  const normalized = items.map((it) => {
    const tc = tierSet.has(it.tier_code) ? it.tier_code : fallbackTier;
    tierSkuCounts[tc] = (tierSkuCounts[tc] ?? 0) + 1;
    return { item: it, tier_code: tc };
  });
  const rawTierWeightSum = tiers.reduce((s, t) => s + (Number(t.target_weight) || 0), 0);

  if (normalized.length === 0) {
    return {
      rows: [],
      totalWeight: 0,
      deltaWeight: -TOTAL_WEIGHT_1E8,
      rawTierWeightSum,
      invalidZeroCount: 0,
      sumValid: false,
      tierSkuCounts,
      tierWeights,
      evMinor: 0,
      rtpPct: 0,
      estFeePct,
      estNetMarginPct: 0,
      suggestedPriceMinor: 0,
    };
  }

  let w1e8: number[];
  if (weightMode === 'MANUAL') {
    w1e8 = normalized.map(({ item }) => {
      const w = Number(item.manual_weight);
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    });
  } else {
    // Compute per-tier deterministic distribution matching backend compiler
    const weightByIdx = new Array<number>(normalized.length).fill(0);
    const idxsByTier = new Map<string, number[]>();
    normalized.forEach((n, idx) => {
      const arr = idxsByTier.get(n.tier_code) ?? [];
      arr.push(idx);
      idxsByTier.set(n.tier_code, arr);
    });
    for (const t of tiers) {
      const idxs = idxsByTier.get(t.tier_code) ?? [];
      if (idxs.length === 0) continue;
      const tw = Math.max(0, Math.round(Number(t.target_weight) || 0));
      if (tw < idxs.length) {
        for (const i of idxs) weightByIdx[i] = 0;
        continue;
      }
      // Sort deterministically by sku_id ASC
      const sorted = [...idxs].sort((a, b) => normalized[a].item.sku_id.localeCompare(normalized[b].item.sku_id));
      if (weightMode === 'INVERSE_VALUE') {
        const invs = sorted.map((i) => 1 / Math.max(1, normalized[i].item.approved_fmv_minor || 100));
        const invSum = invs.reduce((s, v) => s + v, 0) || 1;
        const alloc = largestRemainderInt(
          invs.map((v) => (v / invSum) * tw),
          tw,
          sorted.map((i) => normalized[i].item.sku_id),
        );
        sorted.forEach((origIdx, j) => {
          weightByIdx[origIdx] = alloc[j];
        });
      } else {
        // EQUAL_IN_TIER exact integer split
        const base = Math.floor(tw / sorted.length);
        const rem = tw % sorted.length;
        sorted.forEach((origIdx, j) => {
          weightByIdx[origIdx] = base + (j < rem ? 1 : 0);
        });
      }
    }
    w1e8 = weightByIdx;
  }

  const totalWeight = w1e8.reduce((s, v) => s + v, 0);
  const invalidZeroCount = w1e8.filter((v) => v < 1).length;
  const sumValid =
    totalWeight === TOTAL_WEIGHT_1E8 &&
    invalidZeroCount === 0 &&
    (weightMode === 'MANUAL' || rawTierWeightSum === TOTAL_WEIGHT_1E8);

  let cursor = 1;
  let evMinor = 0;
  const rows: LocalCompiledRow[] = normalized.map(({ item, tier_code }, idx) => {
    const w = w1e8[idx];
    tierWeights[tier_code] = (tierWeights[tier_code] ?? 0) + w;
    const ticketStart = cursor;
    const ticketEnd = w > 0 ? cursor + w - 1 : cursor;
    if (w > 0) cursor = ticketEnd + 1;
    const fmv = Number(item.approved_fmv_minor || 0);
    evMinor += fmv * (w / TOTAL_WEIGHT_1E8);
    return {
      item,
      tier_code,
      weight: w,
      pctStr: (w / 1_000_000).toFixed(4),
      oneIn: w > 0 ? Math.max(1, Math.round(TOTAL_WEIGHT_1E8 / w)) : 0,
      ticketStart,
      ticketEnd,
    };
  });

  const rtpPct = localPriceMinor > 0 ? Math.round((evMinor / localPriceMinor) * 10000) / 100 : 0;
  const estNetMarginPct = Math.round((100 - rtpPct - estFeePct) * 100) / 100;
  const reqMargin = Math.max(5.5, targetMarginPct || 5.5);
  const denom = Math.max(0.2, 1 - (reqMargin + estFeePct) / 100);
  const suggestedPriceMinor = evMinor > 0 ? Math.ceil(evMinor / denom) : 0;

  return {
    rows,
    totalWeight,
    deltaWeight: totalWeight - TOTAL_WEIGHT_1E8,
    rawTierWeightSum,
    invalidZeroCount,
    sumValid,
    tierSkuCounts,
    tierWeights,
    evMinor: Math.round(evMinor),
    rtpPct,
    estFeePct,
    estNetMarginPct,
    suggestedPriceMinor,
  };
}

/**
 * 一键平账至 100,000,000：保持已锁定 SKU 不动，优先将差额按比例平摊至未锁定的基础档 SKU，若不足则平摊至所有未锁定 SKU。
 */
export function rebalanceManualWeightsTo1e8(
  items: PoolDraftItemState[],
  tiers: DraftTier[],
  lockedSkuIds: Record<string, boolean>,
): { items: PoolDraftItemState[]; message?: string; error?: string } {
  if (items.length === 0) return { items, error: '奖池为空，无法平账。' };
  const next = items.map((it) => ({
    ...it,
    manual_weight: Math.max(1, Math.round(Number(it.manual_weight) || 1)),
  }));
  let lockedSum = 0;
  const unlockedIdxs: number[] = [];
  next.forEach((it, idx) => {
    if (lockedSkuIds[it.sku_id]) lockedSum += it.manual_weight;
    else unlockedIdxs.push(idx);
  });
  if (unlockedIdxs.length === 0) {
    return { items, error: '所有 SKU 均已锁定，无法自动平账！请至少取消锁定 1 张 SKU。' };
  }
  const targetUnlocked = TOTAL_WEIGHT_1E8 - lockedSum;
  if (targetUnlocked < unlockedIdxs.length) {
    return {
      items,
      error: `已锁定 SKU 票权合计已达 ${lockedSum.toLocaleString()}，剩余空间不足，请调低锁定卡概率。`,
    };
  }
  const lastTier = tiers[tiers.length - 1]?.tier_code ?? 'BASE';
  const unlockedBase = unlockedIdxs.filter((i) => next[i].tier_code === lastTier);
  const unlockedSum = unlockedIdxs.reduce((s, i) => s + next[i].manual_weight, 0);
  const diff = targetUnlocked - unlockedSum;

  if (unlockedBase.length > 0) {
    const baseSum = unlockedBase.reduce((s, i) => s + next[i].manual_weight, 0);
    if (baseSum + diff >= unlockedBase.length) {
      const nextBaseTotal = baseSum + diff;
      const alloc = largestRemainderInt(
        unlockedBase.map((i) => (next[i].manual_weight / Math.max(1, baseSum)) * nextBaseTotal),
        nextBaseTotal,
        unlockedBase.map((i) => next[i].sku_id),
      );
      unlockedBase.forEach((origIdx, j) => {
        next[origIdx].manual_weight = alloc[j];
      });
      return {
        items: next,
        message: `已将差额 ${diff >= 0 ? '+' : ''}${diff.toLocaleString()} 票平账至 ${unlockedBase.length} 张未锁定基础档 SKU，总票权严格闭合 100,000,000！`,
      };
    }
  }
  const allocAll = largestRemainderInt(
    unlockedIdxs.map((i) => (next[i].manual_weight / Math.max(1, unlockedSum)) * targetUnlocked),
    targetUnlocked,
    unlockedIdxs.map((i) => next[i].sku_id),
  );
  unlockedIdxs.forEach((origIdx, j) => {
    next[origIdx].manual_weight = allocAll[j];
  });
  return {
    items: next,
    message: `已按比例平账至 ${unlockedIdxs.length} 张未锁定 SKU，总票权严格闭合 100,000,000！`,
  };
}

export function unpublishErrorMessage(locale: AdminLocale, code: string): string {
  if (code === 'SITE_FORBIDDEN') code = 'FORBIDDEN';
  if (code.startsWith('DUPLICATE_SUBMIT_')) code = 'DUPLICATE';
  const key = 'unpublish.' + code;
  const message = t(locale, key);
  return message === key ? t(locale, 'unpublish.FAILED') : message;
}

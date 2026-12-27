import type { GradingAgency, GradingAgencyMeta, ResolvedSlabVariant, SlabVariantInput, SlabVariantKey } from './types';

export const GRADING_AGENCIES: readonly GradingAgencyMeta[] = [
  { code: 'PSA', name: 'PSA (Professional Sports Authenticator)', supportsTenPlus: false, commonScores: ['10', '9', '8.5', '8', '7'] },
  { code: 'BGS', name: 'BGS (Beckett Grading Services)', supportsTenPlus: false, commonScores: ['10', '9.5', '9', '8.5', '8'] },
  { code: 'CGC', name: 'CGC Cards', supportsTenPlus: false, commonScores: ['10', '9.5', '9', '8.5', '8'] },
  { code: 'SGC', name: 'SGC Grading', supportsTenPlus: false, commonScores: ['10', '9.5', '9', '8.5', '8'] },
  { code: 'TAG', name: 'TAG Grading', supportsTenPlus: false, commonScores: ['10', '9', '8'] },
  { code: 'ARS', name: 'ARS Grading (Japan)', supportsTenPlus: true, commonScores: ['10+', '10', '9', '8'] },
] as const;

const AGENCY_SET = new Set<string>(GRADING_AGENCIES.map((a) => a.code));

const LABEL_ALIASES: Record<string, string> = {
  BLACK: 'Black',
  'BLACK LABEL': 'Black',
  'PRISTINE BLACK': 'Black',
  黑标: 'Black',
  黑標: 'Black',
  GOLD: 'Gold',
  'GOLD LABEL': 'Gold',
  'PRISTINE GOLD': 'Gold',
  金标: 'Gold',
  金標: 'Gold',
  SILVER: 'Silver',
  'SILVER LABEL': 'Silver',
  银标: 'Silver',
  銀標: 'Silver',
  PRISTINE: 'Pristine',
  PRI: 'Pristine',
  PERFECT: 'Perfect',
  'OLD BLUE PERFECT': 'Perfect',
  'OLD BLUE LABEL PERFECT': 'Perfect',
  '旧蓝标 PERFECT': 'Perfect',
  '老蓝标 PERFECT': 'Perfect',
  STANDARD: 'Standard',
  REGULAR: 'Standard',
  RED: 'Red',
  'RED LABEL': 'Red',
  S: 'S',
  'GEM MINT': 'Gem Mint',
  'GEM MT': 'Gem Mint',
  MINT: 'Mint',
  'MINT+': 'Mint+',
  'NM MT': 'NM-MT',
  'NM MT+': 'NM-MT+',
};

const PSA_DEFAULT_SUB: Record<string, string> = {
  '10': 'Gem Mint',
  '9': 'Mint',
  '8.5': 'NM-MT+',
  '8': 'NM-MT',
};

function normalizeUpper(v: unknown): string {
  return String(v ?? '').normalize('NFKC').trim().toUpperCase();
}

function normalizeWords(v: unknown): string {
  return normalizeUpper(v).replace(/[_\s‐‑‒–—-]+/g, ' ');
}

function normalizeScore(v: unknown): string {
  const s = normalizeUpper(v);
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n > 10 && n <= 100) {
      return (n / 10).toFixed(n % 10 === 0 ? 0 : 1);
    }
  }
  return s.replace(/\.0+$/, '');
}

function isRawCondition(conditionType?: string | null): boolean {
  const c = normalizeUpper(conditionType);
  return /^(?:RAW|UNGRADED|SEALED)(?:$|[\s_-])/.test(c);
}

function classifyLabelToken(raw: string, entity: GradingAgency, score: string): string {
  let token = normalizeWords(raw);
  if (!token) return '';
  if (token.startsWith(`${entity} `)) token = token.slice(entity.length + 1);
  if (token.startsWith(`${score} `)) token = token.slice(score.length + 1);
  if (token.endsWith(` ${score}`)) token = token.slice(0, -score.length - 1);
  if (entity === 'BGS' && score === '10' && token === 'PERFECT PRISTINE') return 'Black';
  if (entity === 'BGS' && score === '10' && token === 'GOLD10') return 'Gold';
  if (entity === 'BGS' && score === '9.5' && token === 'GOLD95') return 'Gold';
  return Object.prototype.hasOwnProperty.call(LABEL_ALIASES, token) ? LABEL_ALIASES[token] : '';
}

/**
 * 3-level cascading dropdown helper for Admin SKU form (`grade_entity` -> `grade_score` -> `grade_label`).
 * Returns allowed canonical `grade_label` options for the given agency and score.
 */
export function getAllowedLabels(entityInput: string | null | undefined, scoreInput: string | number | null | undefined): string[] {
  const entity = normalizeUpper(entityInput) as GradingAgency;
  const score = normalizeScore(scoreInput);
  if (!AGENCY_SET.has(entity)) return [];
  const validScore = /^(?:10|[1-9](?:\.5)?)$/.test(score) || (entity === 'ARS' && score === '10+');
  if (!validScore) return [];

  switch (entity) {
    case 'PSA':
      return ['Standard'];
    case 'BGS':
      if (score === '10') return ['Black', 'Gold'];
      if (score === '9.5') return ['Gold'];
      if (score === '9') return ['Silver'];
      return [];
    case 'CGC':
      if (score === '10') return ['Standard', 'Pristine', 'Perfect'];
      if (score === '9.5') return ['Standard'];
      return ['Standard'];
    case 'SGC':
      if (score === '10') return ['Standard', 'Pristine'];
      return ['Standard'];
    case 'TAG':
      return ['Standard'];
    case 'ARS':
      return ['Standard'];
    default:
      return [];
  }
}

/**
 * Deterministically resolves a slab variant from whitelisted grade fields.
 * - `DIRECT_PHOTO` ALWAYS bypasses slab rendering (never double-slabs pre-slabbed photos).
 * - Any unknown, conflicting, or ambiguous combination (e.g. BGS 10 without Black/Gold,
 *   CGC 9.5 without explicit Standard) deterministically degrades to a neutral gray label (`variant: null`, `isNeutralFallback: true`).
 */
export function resolveSlabVariant(input: SlabVariantInput): ResolvedSlabVariant {
  if (input.renderMode === 'DIRECT_PHOTO' || isRawCondition(input.conditionType)) {
    return {
      mode: 'DIRECT_PHOTO',
      variant: null,
      isNeutralFallback: false,
      entity: '',
      score: '',
      gradeLabel: '',
      gradeSub: '',
    };
  }

  const rawEntity = normalizeUpper(input.gradeEntity);
  const score = normalizeScore(input.gradeScore);
  const entityValid = AGENCY_SET.has(rawEntity);
  const entity = (entityValid ? rawEntity : '') as GradingAgency | '';
  const scoreValid =
    entityValid && (/^(?:10|[1-9](?:\.5)?)$/.test(score) || (entity === 'ARS' && score === '10+'));

  const neutral = (fallbackEntity: GradingAgency | '' = entity, fallbackScore = score): ResolvedSlabVariant => ({
    mode: 'AUTO_SLAB',
    variant: null,
    isNeutralFallback: true,
    entity: fallbackEntity,
    score: fallbackScore,
    gradeLabel: 'Unconfirmed',
    gradeSub: '',
  });

  if (!entity || !scoreValid) {
    return neutral(entity, score);
  }

  const rawLabel = String(input.gradeLabel ?? '').trim();
  const rawSub = String(input.gradeSub ?? '').trim();
  const parsedLabel = rawLabel ? classifyLabelToken(rawLabel, entity, score) : '';
  const parsedSub = rawSub ? classifyLabelToken(rawSub, entity, score) : '';

  // Reject any unrecognized label/sub string so invalid families never borrow a premium plate.
  if ((rawLabel && !parsedLabel) || (rawSub && !parsedSub)) {
    return neutral();
  }

  const hints = new Set<string>([parsedLabel, parsedSub].filter(Boolean));
  const fits = (...allowed: string[]) => [...hints].every((h) => allowed.includes(h));
  const has = (token: string) => hints.has(token);
  const ok = (variant: SlabVariantKey, gradeLabel = '', gradeSub = ''): ResolvedSlabVariant => ({
    mode: 'AUTO_SLAB',
    variant,
    isNeutralFallback: false,
    entity,
    score,
    gradeLabel,
    gradeSub,
  });

  const isTen = score === '10';

  if (entity === 'BGS') {
    if (isTen) {
      if (has('Black') && fits('Black', 'Pristine')) return ok('black', 'Black', 'Pristine');
      if (has('Gold') && fits('Gold', 'Pristine')) return ok('gold', 'Gold', 'Pristine');
      return neutral();
    }
    if (score === '9.5' && fits('Gold', 'Gem Mint', 'Standard')) return ok('gem', 'Gold', 'Gem Mint');
    if (score === '9' && fits('Silver', 'Mint', 'Standard')) return ok('silver', 'Silver', 'Mint');
    return neutral();
  }

  if (entity === 'CGC' || entity === 'SGC') {
    if (isTen && entity === 'CGC' && has('Perfect') && fits('Perfect')) {
      return ok('perfect', 'Perfect', 'Perfect');
    }
    if (isTen && (has('Pristine') || has('Gold')) && fits('Pristine', 'Gold')) {
      return ok(entity === 'CGC' ? 'pristine' : 'sgc10', 'Pristine', 'Pristine');
    }
    // CGC 9.5 requires explicit Standard because old-blue vs current-silver label families are ambiguous.
    if (entity === 'CGC' && score === '9.5' && !has('Standard')) {
      return neutral();
    }
    const defaultSub = isTen ? 'Gem Mint' : score === '9' ? 'Mint' : score === '9.5' && entity === 'SGC' ? 'Mint+' : '';
    const allowed = ['Standard', defaultSub].filter(Boolean);
    if (!fits(...allowed)) return neutral();
    return ok(entity === 'CGC' ? 'standard' : 'sgc', 'Standard', has(defaultSub) ? defaultSub : defaultSub);
  }

  if (entity === 'PSA') {
    const expectedSub = PSA_DEFAULT_SUB[score] ?? '';
    const allowed = ['Standard', 'Red', expectedSub].filter(Boolean);
    if (!fits(...allowed)) return neutral();
    return ok('psa', 'Standard', expectedSub);
  }

  if (entity === 'TAG') {
    const defaultSub = isTen ? 'Gem Mint' : score === '9' ? 'Mint' : '';
    const allowed = ['Standard', 'S', defaultSub].filter(Boolean);
    if (!fits(...allowed)) return neutral();
    return ok('tag', 'Standard', parsedSub || defaultSub);
  }

  if (entity === 'ARS') {
    if (!fits('Standard')) return neutral();
    return ok('ars', 'Standard', '');
  }

  return neutral();
}

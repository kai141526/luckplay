import { SLAB_SHEETS } from './sheets';
import type { ResolvedSlabVariant, SlabLabelDisplayInput } from './types';

function escapeXml(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return c;
    }
  });
}

function normalizeUpper(v: unknown): string {
  return String(v ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/**
 * Aggressively strips certificate/serial numbers, URLs, card fractions,
 * and subgrade disclosures so no sensitive or verifiable proof leaks onto public slab labels.
 */
export function sanitizeLabelText(v: unknown): string {
  return normalizeUpper(v)
    .replace(/(?:CERT(?:IFICATE)?|SERIAL|CERTIFICATION|CARD NO|编号|編號|卡编|卡編|证书号|證書號)\.?\s*[:#]?\s*[\w-]+/g, '')
    .replace(
      /https?:\/\/\S+|www\.\S+|#[\w./+-]+|\b(?:[A-Z]{0,4}\d{1,5}[A-Z]?)\s*\/\s*(?:[A-Z]{0,4}\d{1,5}[A-Z]?)\b|\b[A-Z]{0,3}\d{5,}[A-Z0-9]*\b/gi,
      '',
    )
    .replace(/\b([A-Z]{1,6}-?\d{1,2}[A-Z]?)[-/]\d{2,4}[A-Z]?\b/g, '$1')
    .replace(/\b(?:CENTERING|CORNERS|EDGES|SURFACE|SUBGRADES?|SIGNATURE|AUTO GRADE|POPULATION|POP)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[-·/|:,，]+$/, '')
    .trim();
}

export interface RedactedLabelModel {
  variant: ResolvedSlabVariant['variant'];
  entity: string;
  score: string;
  sub: string;
  name: string;
  series: string;
  year: string;
  printing: string;
}

export function buildRedactedLabelModel(
  display: SlabLabelDisplayInput,
  resolved: ResolvedSlabVariant,
): RedactedLabelModel {
  // Whitelist ONLY title, year, series, printing from display. Ignore all other keys.
  const printing = sanitizeLabelText(display.printing);
  const rawName = sanitizeLabelText(display.title);
  const yearStr = String(display.year ?? '').trim();
  const year = /^(?:18|19|20)\d\d$/.test(yearStr) ? yearStr : '';
  const seriesRaw = String(display.series ?? '').trim();
  const series = /^(?:#?\d+|[A-Z]+[- ]?\d{3,5})$/i.test(seriesRaw) ? '' : sanitizeLabelText(seriesRaw);
  const subUpper = normalizeUpper(resolved.gradeSub);
  const sub = resolved.entity === 'PSA' && subUpper === 'GEM MINT' ? 'GEM MT' : subUpper;
  const name = printing && rawName.endsWith(` ${printing}`) ? rawName.slice(0, -printing.length - 1) : rawName;

  return {
    variant: resolved.variant,
    entity: resolved.entity || 'GRADED',
    score: resolved.score || '—',
    sub,
    name,
    series,
    year,
    printing,
  };
}

function svgText(
  value: string,
  x: number,
  y: number,
  size: number,
  maxWidth: number,
  weight: number | string = 500,
  color = '#111',
  anchor: 'start' | 'middle' | 'end' = 'start',
  family = 'Arial, sans-serif',
  tracking = 0,
): string {
  if (!value) return '';
  const measure = (s: string) => Array.from(s).length * size * 0.62 + tracking * Array.from(s).length;
  const chars = Array.from(value).slice(0, 80);
  if (measure(chars.join('')) > maxWidth * 1.68) {
    while (chars.length > 1 && measure(`${chars.join('')}…`) > maxWidth * 1.6) chars.pop();
    chars.push('…');
  }
  const s = chars.join('');
  const length = Math.max(1, measure(s));
  const scale = Math.min(1, Math.max(0.73, (maxWidth / length) * 1.14));
  const fit =
    length * scale > maxWidth || family.startsWith('Inter')
      ? ` textLength="${Math.min(maxWidth, length * scale).toFixed(2)}" lengthAdjust="spacingAndGlyphs"`
      : '';
  return `<text x="${x}" y="${y}" font-family="${escapeXml(family)}" font-size="${(size * scale).toFixed(2)}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}" letter-spacing="${tracking}"${fit}>${escapeXml(s)}</text>`;
}

/** Decorative non-scannable stripe motif (deliberately zero encoded payload). */
function decorativeBars(x: number, y: number, w: number, h: number, color: string): string {
  let d = '';
  let i = 0;
  for (let l = 0; l < 147; l += 6) {
    const dx = [1.2, 2.6, 1.5, 3.5, 1.2, 3.1][i++ % 6];
    const dy = i % 3;
    d += `M${l} ${dy}h${dx}v${8 - dy}h-${dx}z M${l + 1} 10h${dx}v${8 - (i % 4)}h-${dx}z`;
  }
  return `<path data-motif="stripes" transform="translate(${x} ${y}) scale(${w / 150} ${h / 18})" d="${d}" fill="${color}"/>`;
}

/** Decorative non-scannable matrix tile motif (deliberately lacks QR finder squares). */
function decorativeMatrix(x: number, y: number, w: number, h: number, color: string): string {
  const rows = [
    'fc24', 'cf1c', '5256', '7cb6', '0aae', 'a5aa', '57c0', '5c16',
    '1a37', '371c', '57c4', '8c5e', 'a2aa', 'fe36', '0016', 'd51e',
  ];
  let d = '';
  rows.forEach((hex, v) => {
    const bits = parseInt(hex, 16);
    for (let u = 0; u < 16; u++) {
      if ((bits >> u) & 1) d += `M${u} ${v}h.91v.91h-.91Z`;
    }
  });
  return `<path data-motif="tiles" transform="translate(${x} ${y}) scale(${w / 16} ${h / 16})" d="${d}" fill="${color}"/>`;
}

function inkFront(m: RedactedLabelModel): string {
  if (!m.variant) return '';
  if (m.entity === 'PSA') {
    const sx = 1000 / 1028;
    const sy = 300 / 306;
    const xL = 60 * sx;
    const xR = 968 * sx;
    const size = 43 * sy;
    const gap = size * 0.06;
    const family = 'Inter, Arial, sans-serif';
    const line = (v: string, x: number, y: number, w: number, anchor: 'start' | 'end' = 'start') =>
      svgText(v, x, y, size, w, '400', '#25333f', anchor, family, gap);
    return [
      decorativeBars(60 * sx, 217 * sy, 255 * sx, 46 * sy, '#111'),
      line([m.year, m.series].filter(Boolean).join(' '), xL, 98 * sy, 620),
      line('REDACTED', xR, 98 * sy, 270, 'end'),
      line(m.name, xL, 151 * sy, 620),
      line(m.printing, xL, 204 * sy, 620),
      line(m.sub, xR, 151 * sy, 242, 'end'),
      line(m.score, xR, 204 * sy, 220, 'end'),
      line('REDACTED', xR, 257 * sy, 270, 'end'),
    ].join('');
  }
  if (m.entity === 'BGS') {
    const ink = m.variant === 'black' ? '#e3c780' : m.variant === 'silver' ? '#202326' : '#17130e';
    const face = 'Arial Narrow, Arial, sans-serif';
    const head = [m.year, m.series].filter(Boolean).join(' ');
    return [
      svgText(head, 35, 57, 41, 680, 700, ink, 'start', face, 0.1),
      svgText(m.name, 35, 111, 44, 680, 700, ink, 'start', face, 0.1),
      svgText(m.printing, 35, 163, 40, 680, 700, ink, 'start', face, 0.1),
      svgText('REDACTED', 35, 217, 36, 680, 700, ink, 'start', face, 0.2),
      svgText(m.score, 855, 159, 186, 224, 800, ink, 'middle', face, -1),
      svgText(m.sub, 855, 211, 37, 230, 700, ink, 'middle', face, 0.1),
      svgText('REDACTED', 855, 264, 32, 226, 500, ink, 'middle', face, 0.2),
    ].join('');
  }
  if (m.entity === 'CGC') {
    if (m.variant === 'perfect' && m.score === '10') {
      const face = 'Inter, Arial, sans-serif';
      const ink = '#172d40';
      const gold = '#b78824';
      const detail = (s: string, y: number, w = 700) => svgText(s, 629, y, 41, 667, w, ink, 'middle', face);
      return [
        svgText('Perfect', 162, 103, 39, 194, 750, gold, 'middle', face),
        svgText('10', 162, 222, 145, 190, 800, gold, 'middle', face, -3),
        detail(m.name, 65, 800),
        detail([m.series, m.year ? `(${m.year})` : ''].filter(Boolean).join(' '), 119),
        detail(m.printing, 171),
        detail('REDACTED', 244, 640),
      ].join('');
    }
    const isPristine = m.variant === 'pristine';
    const ink = isPristine ? '#291b12' : '#161519';
    const gradeInk = isPristine ? '#ecc36e' : ink;
    const cx = isPristine ? 851 : 865;
    const family = 'Inter, Arial, sans-serif';
    const row = (s: string, y: number) => svgText(s, 30, y, 43, isPristine ? 641 : 676, 650, ink, 'start', family);
    const set = [m.series, m.year ? `(${m.year})` : ''].filter(Boolean).join(' ');
    return [
      row(m.name, 54),
      row(set, 104),
      row(m.printing, 154),
      row('REDACTED', 203),
      decorativeBars(30, 244, 312, 36, ink),
      svgText('REDACTED', 646, 276, 34, 220, 610, ink, 'end', family),
      svgText(m.sub, cx, 63, 35, 210, 800, gradeInk, 'middle', family),
      svgText(m.score, cx, m.sub ? 252 : 222, isPristine ? 208 : 189, 210, 800, gradeInk, 'middle', 'Arial Narrow, Arial, sans-serif', -4),
    ].join('');
  }
  if (m.entity === 'SGC') {
    const font = 'Arial Narrow, Arial, sans-serif';
    const badgeMap: Record<string, string> = { PRISTINE: 'PRI', MINT: 'MT', 'MINT+': 'MT+', 'GEM MINT': 'GEM' };
    const badge = badgeMap[m.sub];
    const row = (s: string, y: number) => svgText(s, 24, y, 49, 635, 820, '#1d1a1a', 'start', font, -0.55);
    const parts = [
      row([m.year, m.series].filter(Boolean).join(' '), 68),
      row(m.name, 130),
      row(m.printing, 192),
      row('REDACTED', 254),
      svgText(m.score, badge ? 775 : 812, 220, 221, badge ? 195 : 254, 900, '#1a1717', 'middle', font, -4),
    ];
    if (badge) {
      parts.push('<path d="M932 84l48 26v54l-48 26-48-26v-54Z" fill="#1b1718"/>');
      parts.push(svgText(badge, 932, 152, 35, 73, 900, '#f7f5f0', 'middle', font, -0.5));
    }
    parts.push(svgText('REDACTED', 978, 280, 31, 219, 700, '#292729', 'end', font, 0.2));
    return parts.join('');
  }
  if (m.entity === 'TAG') {
    const face = 'Arial Narrow, Arial, sans-serif';
    const t = (v: string, x: number, y: number, s: number, w: number, wt = 700, a: 'start' | 'middle' = 'start', k = 0) =>
      svgText(v, x, y, s, w, wt, '#e3f4ff', a, face, k);
    return [
      t(m.name, 14, 69, 38, 557),
      t([m.year, m.series].filter(Boolean).join(' '), 14, 121, 38, 557),
      t(m.printing, 14, 173, 38, 557),
      t('REDACTED', 14, 225, 38, 557),
      decorativeMatrix(606, 47, 145, 145, '#e3f4ff'),
      '<g transform="rotate(-90 790 120)">',
      t('REDACTED', 790, 120, 25, 156, 700, 'middle', 1.2),
      '</g>',
      t(m.score, 911, 151, 145, 156, 800, 'middle'),
      t(m.sub, 911, 202, 29, 160, 800, 'middle', 0.5),
    ].join('');
  }
  if (m.entity === 'ARS') {
    const ink = '#4c4338';
    const face = "Georgia, 'Times New Roman', serif";
    const row = (value: string, y: number, size: number) => svgText(value, 500, y, size, 824, 500, ink, 'middle', face, 0.24);
    return [
      '<path d="M200 104H800" stroke="#8d7d64" stroke-width="2" opacity=".72"/>',
      row(m.name, 83, 53),
      row([m.series, m.year].filter(Boolean).join(' / '), 157, 36),
      row(m.printing, 207, 36),
      row('REDACTED', 255, 32),
    ].join('');
  }
  return '';
}

function neutralSvg(m: RedactedLabelModel, back: boolean): string {
  const ink = '#283342';
  const mid = back
    ? svgText(m.entity, 500, 149, 82, 788, 700, ink, 'middle')
    : svgText([m.year, m.series].filter(Boolean).join(' '), 36, 68, 44, 652, 600, ink) +
      svgText(m.name, 36, 146, 54, 636, 720, ink) +
      svgText(m.printing, 36, 208, 40, 635, 600, ink) +
      svgText('REDACTED', 36, 267, 32, 270, 540, ink) +
      svgText(m.entity, 846, 78, 47, 224, 750, ink, 'middle') +
      svgText(m.score, 846, 207, 126, 218, 750, ink, 'middle');
  const tail = svgText('REDACTED', back ? 500 : 846, 264, 32, 245, 600, ink, 'middle');
  return `<svg class="lp-slab-label-svg" data-sample="neutral"${back ? ` data-back-plate="${escapeXml(m.entity)}"` : ''} aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none"><rect width="1000" height="300" rx="14" fill="#e9edf0"/>${mid}${tail}</svg>`;
}

export function renderFrontLabelSvg(display: SlabLabelDisplayInput, resolved: ResolvedSlabVariant): string {
  const m = buildRedactedLabelModel(display, resolved);
  if (!m.variant) return neutralSvg(m, false);
  const inner = inkFront(m);
  return `<svg class="lp-slab-label-svg" data-agency="${escapeXml(m.entity)}" aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none">${inner}</svg>`;
}

export function renderBackLabelSvg(display: SlabLabelDisplayInput, resolved: ResolvedSlabVariant): string {
  const m = buildRedactedLabelModel(display, resolved);
  if (!m.variant) return neutralSvg(m, true);
  if (m.variant === 'tag') {
    return `<svg class="lp-slab-label-svg" data-back-plate="TAG" aria-hidden="true" viewBox="0 0 1000 300" preserveAspectRatio="none"><g transform="translate(1000 0) scale(-1 1)">${inkFront(m)}</g></svg>`;
  }
  const [[x, y, w, h]] = SLAB_SHEETS[m.variant][1];
  const print = (px: number, py: number, size: number, max: number, color = '#20212a') =>
    svgText('REDACTED', px, py, size, max, 660, color, 'middle', 'Arial Narrow, Arial, sans-serif');
  let ink = '';
  if (m.variant === 'psa') {
    ink = decorativeMatrix(492, 75, 95, 95, '#16191b') + decorativeBars(91, 197, 153, 27, '#14181d') + print(547, 223, 29, 169);
  } else if (m.variant === 'gem') {
    ink = decorativeMatrix(136, 62, 94, 94, '#191712') + decorativeBars(433, 168, 146, 25, '#191712') + print(183, 188, 22, 119);
  } else if (m.variant === 'standard' || m.variant === 'pristine') {
    const golden = m.variant === 'pristine';
    ink = decorativeMatrix(golden ? 338 : 319, golden ? 172 : 146, golden ? 92 : 79, golden ? 92 : 79, '#211b1b');
  } else if (m.variant === 'perfect') {
    ink = decorativeMatrix(518, 130, 79, 79, '#17304a') + decorativeBars(311, 248, 286, 26, '#17304a') + print(391, 233, 25, 177, '#17304a');
  } else if (m.variant === 'ars') {
    const face = 'Georgia, serif';
    ink =
      svgText('Grade', 1007, 2114, 53, 213, 500, '#eee9e1', 'middle', face) +
      svgText(m.score, 1007, 2264, 146, 219, 500, '#221f1b', 'middle', face) +
      print(1007, 2341, 23, 200, '#f2eae0') +
      '<rect x="1140" y="2081" width="222" height="222" rx="4" fill="#eceae5"/>' +
      decorativeMatrix(1154, 2095, 194, 194, '#382f2e');
  }
  return `<svg class="lp-slab-label-svg" data-back-plate="${escapeXml(m.entity)}" aria-hidden="true" viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none">${ink}</svg>`;
}

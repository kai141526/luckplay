/**
 * Pure string-based exact decimal <-> integer converters for Luckplay Admin UI (T0-2 zero float).
 * Operators enter normal human-readable amounts (e.g. "35.50", "100.00", "5.5%"),
 * and these helpers convert deterministically to/from backend exact integers
 * (minor, micro_usd, rate_micro, permille, bps) without IEEE-754 float drift.
 */

export type ParseIntResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

export interface ScaledParseOptions {
  allowZero?: boolean;
  maxValue?: number;
  label?: string;
}

/**
 * Parses a positive/non-negative decimal string into an exact integer scaled by 10^scaleDigits.
 * Rejects scientific notation, negative signs, extra decimal places, and unsafe integers.
 */
export function parseDecimalToScaledInt(
  raw: string,
  scaleDigits: number,
  opts: ScaledParseOptions = {},
): ParseIntResult {
  const label = opts.label ?? '数值';
  const s = raw.trim().replace(/,/g, '');
  if (!s) {
    return { ok: false, error: `${label}不能为空` };
  }
  if (!/^\d+(?:\.\d+)?$/.test(s)) {
    return { ok: false, error: `${label}格式无效，请输入非负数字（如 100 或 35.50）` };
  }
  const [intPartRaw, fracPartRaw = ''] = s.split('.');
  if (fracPartRaw.length > scaleDigits) {
    return {
      ok: false,
      error:
        scaleDigits === 0
          ? `${label}必须为整数`
          : `${label}最多支持 ${scaleDigits} 位小数`,
    };
  }
  const paddedFrac = fracPartRaw.padEnd(scaleDigits, '0');
  const combinedStr = (intPartRaw + paddedFrac).replace(/^0+(?=\d)/, '') || '0';
  try {
    const bigVal = BigInt(combinedStr);
    if (!opts.allowZero && bigVal <= 0n) {
      return { ok: false, error: `${label}必须大于 0` };
    }
    if (bigVal > BigInt(Number.MAX_SAFE_INTEGER)) {
      return { ok: false, error: `${label}超出安全整数上限` };
    }
    const num = Number(bigVal);
    if (opts.maxValue !== undefined && num > opts.maxValue) {
      return { ok: false, error: `${label}超出允许上限` };
    }
    return { ok: true, value: num };
  } catch {
    return { ok: false, error: `${label}解析失败` };
  }
}

/**
 * Formats an integer scaled by 10^scaleDigits back to a clean editable decimal string (no commas).
 */
export function formatScaledIntToInput(
  value: number | null | undefined,
  scaleDigits: number,
  minDecimals = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  const neg = value < 0;
  const absStr = String(Math.trunc(Math.abs(value)));
  if (scaleDigits <= 0) {
    return (neg ? '-' : '') + absStr;
  }
  const padded = absStr.padStart(scaleDigits + 1, '0');
  const intPart = padded.slice(0, -scaleDigits).replace(/^0+(?=\d)/, '') || '0';
  let fracPart = padded.slice(-scaleDigits).replace(/0+$/, '');
  const targetMin = Math.min(minDecimals, scaleDigits);
  if (fracPart.length < targetMin) {
    fracPart = fracPart.padEnd(targetMin, '0');
  }
  const body = fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
  return (neg ? '-' : '') + body;
}

/** Formats an integer scaled by 10^scaleDigits with thousand separators for display. */
export function formatScaledIntDisplay(
  value: number,
  scaleDigits: number,
  minDecimals = 2,
): string {
  const plain = formatScaledIntToInput(value, scaleDigits, minDecimals);
  if (!plain) return '0';
  const neg = plain.startsWith('-');
  const body = neg ? plain.slice(1) : plain;
  const [intPart, fracPart] = body.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + (fracPart !== undefined ? `${grouped}.${fracPart}` : grouped);
}

// --- Convenience domain helpers ---

export function parseMajorToMinor(
  raw: string,
  decimals: number,
  opts?: ScaledParseOptions,
): ParseIntResult {
  return parseDecimalToScaledInt(raw, decimals, opts);
}

export function formatMinorToInput(minor: number | null | undefined, decimals = 2): string {
  return formatScaledIntToInput(minor, decimals, decimals);
}

export function formatMinorMoney(
  minor: number,
  decimals = 2,
  symbol = '',
  currency = '',
): string {
  const formatted = formatScaledIntDisplay(minor, decimals, decimals);
  if (symbol) return `${symbol}${formatted}`;
  return currency ? `${formatted} ${currency}` : formatted;
}

export function parseUSDToMicro(raw: string, opts?: ScaledParseOptions): ParseIntResult {
  return parseDecimalToScaledInt(raw, 6, opts);
}

export function formatMicroToInput(micro: number | null | undefined, minDecimals = 2): string {
  return formatScaledIntToInput(micro, 6, minDecimals);
}

export function formatMicroUSD(micro: number, prefix = '$'): string {
  return `${prefix}${formatScaledIntDisplay(micro, 6, 2)}`;
}

export function parseRateToMicro(raw: string, opts?: ScaledParseOptions): ParseIntResult {
  return parseDecimalToScaledInt(raw, 6, opts);
}

export function formatMicroRateInput(micro: number | null | undefined): string {
  return formatScaledIntToInput(micro, 6, 2);
}

export function parsePercentToPermille(raw: string, opts?: ScaledParseOptions): ParseIntResult {
  // 1% = 10 permille, so 5.5% -> 55 permille (scaleDigits = 1)
  return parseDecimalToScaledInt(raw, 1, opts);
}

export function formatPermilleToPercent(permille: number | null | undefined): string {
  return formatScaledIntToInput(permille, 1, 1);
}

export function parsePercentToBps(raw: string, opts?: ScaledParseOptions): ParseIntResult {
  // 1% = 100 bps, so 1.50% -> 150 bps (scaleDigits = 2)
  return parseDecimalToScaledInt(raw, 2, opts);
}

export function formatBpsToPercent(bps: number | null | undefined): string {
  return formatScaledIntToInput(bps, 2, 2);
}

/**
 * Computes approximate local fiat display from micro_usd and buy/sell rate_micro using pure BigInt.
 * local_minor = floor(micro_usd * rate_micro * 10^decimals / 10^12)
 */
export function estimateLocalFromMicroUSD(
  microUSD: number,
  rateMicro: number,
  decimals = 2,
  symbol = '',
  currency = '',
): string | null {
  if (!Number.isFinite(microUSD) || !Number.isFinite(rateMicro) || rateMicro <= 0) {
    return null;
  }
  const scale = BigInt(10) ** BigInt(decimals);
  const localMinorBig = (BigInt(Math.trunc(microUSD)) * BigInt(Math.trunc(rateMicro)) * scale) / 1_000_000_000_000n;
  if (localMinorBig > BigInt(Number.MAX_SAFE_INTEGER) || localMinorBig < BigInt(Number.MIN_SAFE_INTEGER)) {
    return null;
  }
  return formatMinorMoney(Number(localMinorBig), decimals, symbol, currency);
}

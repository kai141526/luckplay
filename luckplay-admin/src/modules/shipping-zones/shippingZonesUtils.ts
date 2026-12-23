export interface ShippingZoneRow {
  id?: string;
  zone_code: string;
  zone_name: string;
  zone_name_i18n: Record<string, string>;
  postal_start: string;
  postal_end: string;
  box_slot_capacity: number;
  currency: string;
  card_box_fee_minor: number | null;
  sealed_piece_fee_minor: number | null;
  insurance_rate_bps: number;
  insurance_min_minor: number;
  version: number;
  is_active: boolean;
  delete?: boolean;
  _localKey?: string;
}

export interface ZoneDiffEntry {
  kind: 'ADDED' | 'UPDATED' | 'DELETED';
  zoneCode: string;
  summary: string;
}

/**
 * Validates flat shipping zone rows before opening the S5.1 confirmation dialog.
 * - Preserves leading-zero postal strings (never parses as Number!).
 * - Detects active postal range overlaps [postal_start, postal_end].
 * - Rejects negative fees or out-of-bound insurance bps.
 */
export function validateShippingZoneRows(rows: ShippingZoneRow[]): string[] {
  const errs: string[] = [];
  const active: ShippingZoneRow[] = [];
  const seenActiveCodes = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.delete) continue;
    const code = r.zone_code.trim().toUpperCase();
    const name = r.zone_name.trim();
    const pStart = r.postal_start.trim();
    const pEnd = r.postal_end.trim();

    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      errs.push(`第 ${i + 1} 行：运区编码须为 2~32 位大写字母/数字/下划线/横线`);
    }
    if (!name) {
      errs.push(`第 ${i + 1} 行（${code || '未命名'}）：区域名称不能为空`);
    }
    if (!pStart || !pEnd || pStart > pEnd) {
      errs.push(`第 ${i + 1} 行（${code || '未命名'}）：邮编范围 [${pStart} ~ ${pEnd}] 无效，起始邮编必须 <= 结束邮编`);
    }
    if (r.box_slot_capacity < 1 || r.box_slot_capacity > 100) {
      errs.push(`第 ${i + 1} 行（${code}）：每箱格数容量须在 1~100 之间`);
    }
    if (r.card_box_fee_minor !== null && r.card_box_fee_minor < 0) {
      errs.push(`第 ${i + 1} 行（${code}）：每箱运费不能为负`);
    }
    if (r.sealed_piece_fee_minor !== null && r.sealed_piece_fee_minor < 0) {
      errs.push(`第 ${i + 1} 行（${code}）：原封盒按件运费不能为负`);
    }
    if (r.insurance_rate_bps < 0 || r.insurance_rate_bps > 2000) {
      errs.push(`第 ${i + 1} 行（${code}）：保价费率须在 0~2000 bps (0%~20%) 之间`);
    }
    if (r.insurance_min_minor < 0) {
      errs.push(`第 ${i + 1} 行（${code}）：最低保价额不能为负`);
    }

    if (r.is_active) {
      if (seenActiveCodes.has(code)) {
        errs.push(`启用态运区编码重复：${code}`);
      }
      seenActiveCodes.add(code);
      active.push({ ...r, zone_code: code, postal_start: pStart, postal_end: pEnd });
    }
  }

  // Overlap check across active rows using string comparison (preserving leading zeros)
  const sorted = [...active].sort((a, b) =>
    a.postal_start !== b.postal_start
      ? a.postal_start.localeCompare(b.postal_start)
      : a.postal_end.localeCompare(b.postal_end),
  );
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.postal_start <= prev.postal_end) {
      errs.push(
        `启用态邮编区间重叠：${prev.zone_code} [${prev.postal_start}~${prev.postal_end}] 与 ${curr.zone_code} [${curr.postal_start}~${curr.postal_end}]`,
      );
    }
  }

  return errs;
}

export function diffShippingZones(before: ShippingZoneRow[], after: ShippingZoneRow[]): ZoneDiffEntry[] {
  const byId = new Map<string, ShippingZoneRow>();
  for (const b of before) {
    if (b.id) byId.set(b.id, b);
  }
  const diffs: ZoneDiffEntry[] = [];
  for (const a of after) {
    if (a.delete && a.id) {
      const orig = byId.get(a.id);
      diffs.push({
        kind: 'DELETED',
        zoneCode: orig?.zone_code ?? a.zone_code,
        summary: `删除运区 [${a.postal_start} ~ ${a.postal_end}]`,
      });
      continue;
    }
    if (!a.id) {
      diffs.push({
        kind: 'ADDED',
        zoneCode: a.zone_code.trim().toUpperCase(),
        summary: `新增 ${a.zone_name.trim()} [${a.postal_start.trim()} ~ ${a.postal_end.trim()}]`,
      });
      continue;
    }
    const orig = byId.get(a.id);
    if (!orig) continue;
    const changed =
      orig.zone_code !== a.zone_code.trim().toUpperCase() ||
      orig.zone_name !== a.zone_name.trim() ||
      orig.postal_start !== a.postal_start.trim() ||
      orig.postal_end !== a.postal_end.trim() ||
      orig.box_slot_capacity !== a.box_slot_capacity ||
      orig.card_box_fee_minor !== a.card_box_fee_minor ||
      orig.sealed_piece_fee_minor !== a.sealed_piece_fee_minor ||
      orig.insurance_rate_bps !== a.insurance_rate_bps ||
      orig.insurance_min_minor !== a.insurance_min_minor ||
      orig.is_active !== a.is_active ||
      JSON.stringify(orig.zone_name_i18n ?? {}) !== JSON.stringify(a.zone_name_i18n ?? {});
    if (changed) {
      diffs.push({
        kind: 'UPDATED',
        zoneCode: a.zone_code.trim().toUpperCase(),
        summary: `更新 ${a.zone_name.trim()} [${a.postal_start.trim()} ~ ${a.postal_end.trim()}] · ${a.is_active ? '启用' : '停用'}`,
      });
    }
  }
  return diffs;
}

export function parseNullableMajorToMinor(raw: string, decimals: number): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return -1;
  return Math.round(num * 10 ** decimals);
}

export function formatNullableMinorToMajor(minor: number | null, decimals: number): string {
  if (minor === null || minor === undefined) return '';
  return (minor / 10 ** decimals).toFixed(decimals);
}

export function formatAdminMoney(minor: number, symbol: string, decimals: number): string {
  return `${symbol}${(minor / 10 ** decimals).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function buildThaiZoneTemplate(currency: string): ShippingZoneRow[] {
  return [
    {
      _localKey: 'tpl_bkk',
      zone_code: 'TH_BKK',
      zone_name: '曼谷都市圈',
      zone_name_i18n: { en: 'Bangkok Metro', th: 'กรุงเทพฯ และปริมณฑล', 'zh-Hans': '曼谷都市圈', 'zh-Hant': '曼谷都會區' },
      postal_start: '10000',
      postal_end: '12999',
      box_slot_capacity: 15,
      currency,
      card_box_fee_minor: 4500,
      sealed_piece_fee_minor: 6000,
      insurance_rate_bps: 150,
      insurance_min_minor: 1000,
      version: 0,
      is_active: true,
    },
    {
      _localKey: 'tpl_reg',
      zone_code: 'TH_REGIONAL',
      zone_name: '泰国常规外府',
      zone_name_i18n: { en: 'Thailand Regional', th: 'ต่างจังหวัดทั่วไป', 'zh-Hans': '泰国常规外府', 'zh-Hant': '泰國常規外府' },
      postal_start: '13000',
      postal_end: '79999',
      box_slot_capacity: 15,
      currency,
      card_box_fee_minor: 6500,
      sealed_piece_fee_minor: 8500,
      insurance_rate_bps: 150,
      insurance_min_minor: 1500,
      version: 0,
      is_active: true,
    },
    {
      _localKey: 'tpl_rem',
      zone_code: 'TH_REMOTE',
      zone_name: '南部及海岛偏远府',
      zone_name_i18n: { en: 'Remote / Islands', th: 'พื้นที่ห่างไกลและเกาะ', 'zh-Hans': '南部及海岛偏远府', 'zh-Hant': '南部及海島偏遠府' },
      postal_start: '80000',
      postal_end: '96999',
      box_slot_capacity: 15,
      currency,
      card_box_fee_minor: 9500,
      sealed_piece_fee_minor: 12000,
      insurance_rate_bps: 200,
      insurance_min_minor: 2000,
      version: 0,
      is_active: true,
    },
  ];
}

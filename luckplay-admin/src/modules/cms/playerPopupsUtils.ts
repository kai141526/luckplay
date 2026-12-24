export const POPUP_LOCALES = ['en', 'th', 'zh-Hans', 'zh-Hant'] as const;

export const WHITELIST_ROUTES = [
  { value: '', label: '不跳转（纯展示）' },
  { value: '/packs', label: '/packs（首页卡包大厅）' },
  { value: '/rewards', label: '/rewards（福利与邀请中心）' },
  { value: '/vault', label: '/vault（我的藏品库）' },
  { value: '/orders?tab=shipping', label: '/orders?tab=shipping（发货与缺货处理）' },
  { value: '/orders?tab=cashout', label: '/orders?tab=cashout（折现打款订单）' },
  { value: '/orders?tab=top-up', label: '/orders?tab=top-up（充值记录）' },
  { value: '/cashier', label: '/cashier（收银台充值）' },
  { value: '/faq', label: '/faq（帮助中心 FAQ）' },
] as const;

export function parseTargetPublicUIDs(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,，]+/)) {
    const clean = part.trim().toUpperCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function findMissingRequiredLocales(
  requiredLangs: string[],
  titleMap: Record<string, string>,
  bodyMap: Record<string, string>,
): string[] {
  const langs = requiredLangs.length > 0 ? requiredLangs : ['en'];
  return langs.filter((lg) => !(titleMap[lg] ?? '').trim() || !(bodyMap[lg] ?? '').trim());
}

export function validateSendScopePayload(
  scope: 'SINGLE' | 'BATCH_UIDS' | 'ALL_SITE_USERS',
  rawUids: string,
): { ok: true; uids: string[] } | { ok: false; error: string } {
  if (scope === 'ALL_SITE_USERS') {
    return { ok: true, uids: [] };
  }
  const uids = parseTargetPublicUIDs(rawUids);
  if (scope === 'SINGLE') {
    if (uids.length !== 1) {
      return { ok: false, error: '单人发送模式必须且只能填写 1 个玩家编号。' };
    }
    return { ok: true, uids };
  }
  if (uids.length === 0) {
    return { ok: false, error: '批量指定模式请至少填写 1 个玩家编号。' };
  }
  if (uids.length > 200) {
    return { ok: false, error: '单次批量指定上限 200 人，如需全站触达请切换「全站群发广播」。' };
  }
  return { ok: true, uids };
}

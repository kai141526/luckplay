import type {
  PublicBannerDTO,
  PublicPackDetail,
  PublicPackSummary,
  PublicPullFeedDTO,
  VaultListItemDTO,
  VaultSummaryDTO,
} from './api';

interface CacheEnvelope<T> {
  data: T;
  updatedAt: number;
  dirty: boolean;
}

export interface LobbyCacheData {
  packs: PublicPackSummary[];
  banners: PublicBannerDTO[];
  topHits: PublicPullFeedDTO[];
  livePulls: PublicPullFeedDTO[];
  latestFeedId: string;
}

export interface VaultCacheData {
  items: VaultListItemDTO[];
  summary: VaultSummaryDTO | null;
  nextCursor: string;
  hasMore: boolean;
}

export interface OrdersCacheData {
  rows: unknown[];
  slotStatus: string;
  nextCursor: string;
  hasMore: boolean;
}

export const LOBBY_STALE_MS = 15_000;
export const PACK_DETAIL_STALE_MS = 10_000;
export const VAULT_STALE_MS = 10_000;
export const ORDERS_STALE_MS = 10_000;

const lobbyMap = new Map<string, CacheEnvelope<LobbyCacheData>>();
const packDetailMap = new Map<string, CacheEnvelope<PublicPackDetail>>();
const vaultMap = new Map<string, CacheEnvelope<VaultCacheData>>();
const ordersMap = new Map<string, CacheEnvelope<OrdersCacheData>>();

export function buildUserCacheScope(
  accountEpoch: number,
  userId: string | undefined | null,
  siteCode: string | undefined | null,
): string {
  return `${accountEpoch}:${userId || 'guest'}:${siteCode || 'default'}`;
}

export function buildVaultFilterKey(params: {
  status: string;
  ip_code?: string;
  sku_type?: string;
  tier_code?: string;
  q?: string;
  sort?: string;
}): string {
  return [
    params.status || 'KEPT',
    params.ip_code || '',
    params.sku_type || '',
    params.tier_code || '',
    params.q || '',
    params.sort || 'newest',
  ].join('|');
}

export function isCacheStale(entry: CacheEnvelope<unknown> | undefined, staleMs: number): boolean {
  if (!entry) return true;
  if (entry.dirty) return true;
  return Date.now() - entry.updatedAt >= staleMs;
}

// ---------- Lobby (Public, scoped by siteCode) ----------
export function getLobbyCache(siteCode?: string | null): CacheEnvelope<LobbyCacheData> | undefined {
  return lobbyMap.get(siteCode || 'default');
}

export function setLobbyCache(siteCode: string | undefined | null, data: LobbyCacheData): void {
  lobbyMap.set(siteCode || 'default', { data, updatedAt: Date.now(), dirty: false });
}

export function patchLobbyHighlightsCache(
  siteCode: string | undefined | null,
  patch: Partial<Pick<LobbyCacheData, 'topHits' | 'livePulls' | 'latestFeedId'>>,
): void {
  const key = siteCode || 'default';
  const cur = lobbyMap.get(key);
  if (!cur) return;
  lobbyMap.set(key, {
    ...cur,
    data: { ...cur.data, ...patch },
  });
}

export function markLobbyDirty(): void {
  for (const [k, v] of lobbyMap.entries()) {
    lobbyMap.set(k, { ...v, dirty: true });
  }
}

// ---------- Pack Detail (Public, scoped by siteCode + packId) ----------
export function getPackDetailCache(
  siteCode: string | undefined | null,
  packId: string,
): CacheEnvelope<PublicPackDetail> | undefined {
  return packDetailMap.get(`${siteCode || 'default'}:${packId}`);
}

export function setPackDetailCache(
  siteCode: string | undefined | null,
  packId: string,
  detail: PublicPackDetail,
): void {
  packDetailMap.set(`${siteCode || 'default'}:${packId}`, {
    data: detail,
    updatedAt: Date.now(),
    dirty: false,
  });
}

export function markPackDetailDirty(packId?: string): void {
  for (const [k, v] of packDetailMap.entries()) {
    if (!packId || k.endsWith(`:${packId}`)) {
      packDetailMap.set(k, { ...v, dirty: true });
    }
  }
}

// ---------- Vault (Account-scoped, wiped on logout / account switch / 401) ----------
export function getVaultCache(
  userScope: string,
  filterKey: string,
): CacheEnvelope<VaultCacheData> | undefined {
  return vaultMap.get(`${userScope}::${filterKey}`);
}

export function setVaultCache(userScope: string, filterKey: string, data: VaultCacheData): void {
  vaultMap.set(`${userScope}::${filterKey}`, {
    data,
    updatedAt: Date.now(),
    dirty: false,
  });
}

export function markVaultDirty(): void {
  for (const [k, v] of vaultMap.entries()) {
    vaultMap.set(k, { ...v, dirty: true });
  }
}

// ---------- Orders (Account-scoped, wiped on logout / account switch / 401) ----------
export function getOrdersCache(
  userScope: string,
  tab: string,
): CacheEnvelope<OrdersCacheData> | undefined {
  return ordersMap.get(`${userScope}::${tab}`);
}

export function setOrdersCache(userScope: string, tab: string, data: OrdersCacheData): void {
  ordersMap.set(`${userScope}::${tab}`, {
    data,
    updatedAt: Date.now(),
    dirty: false,
  });
}

export function markOrdersDirty(tab?: string): void {
  for (const [k, v] of ordersMap.entries()) {
    if (!tab || k.endsWith(`::${tab}`)) {
      ordersMap.set(k, { ...v, dirty: true });
    }
  }
}

// ---------- Domain Mutation Invalidators ----------
/**
 * Called immediately after a paid draw succeeds so Vault, Orders, Lobby live feed,
 * and current Pack inventory/detail always reflect the newly pulled items.
 */
export function invalidateAfterDraw(packId?: string): void {
  markVaultDirty();
  markOrdersDirty('pulls');
  markLobbyDirty();
  markPackDetailDirty(packId);
}

/**
 * Called immediately after sellback, cashout, or shipping mutations.
 */
export function invalidateAfterVaultMutation(): void {
  markVaultDirty();
  markOrdersDirty();
}

/**
 * Strictly clears all user-scoped caches on logout, account switch, or 401 auth expiry.
 * Prevents any cross-account data bleed.
 */
export function clearAccountCaches(): void {
  vaultMap.clear();
  ordersMap.clear();
}

export function clearAllCaches(): void {
  lobbyMap.clear();
  packDetailMap.clear();
  vaultMap.clear();
  ordersMap.clear();
}

import { LpSelect } from '../../shared/LpSelect';
import { UnlockHint } from '../invite/OfferHints';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  formatMinorAmount,
  webApi,
  type VaultListItemDTO,
  type VaultSummaryDTO,
} from '../../app/api';
import { serverNowMs } from '../../app/serverClock';
import {
  buildUserCacheScope,
  buildVaultFilterKey,
  getVaultCache,
  invalidateAfterVaultMutation,
  isCacheStale,
  setVaultCache,
  VAULT_STALE_MS,
} from '../../app/dataCache';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { notifyFriendlyError, toFriendlyErrorMessage } from '../../shared/errorHandler';
import { appMessage } from '../../shared/message';
import { VaultGridSkeleton, VaultPageSkeleton } from '../../shared/PageSkeletons';
import { getTierKey, SlabCardView } from '../../shared/renderKit';
import { CardInspectModal } from '../../shared/CardInspectModal';
import { FairnessModal } from '../fairness/FairnessModal';
import { resolveTierRank } from '../fairness/verify';
import {
  computeShipCountdown,
  MAX_SELLBACK_BATCH,
  summarizeSelectedForSellback,
} from './vaultUtils';
import { CashoutModal } from '../cashout/CashoutModal';
import { PayoutAccountsModal } from '../cashout/PayoutAccountsModal';
import { isCashoutEnabledForSite } from '../cashout/cashoutUtils';
import { AddressBookModal } from '../addresses/AddressBookModal';
import { ShippingCheckoutModal } from '../shipping/ShippingCheckoutModal';
import { FaqListBlock } from '../faq/FaqPage';
import {
  computeShippingSelectionSummary,
  isVaultItemShippable,
  MAX_SHIP_PARCEL_ITEMS,
} from '../shipping/shippingUtils';

function newSellbackIdemKey(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `sbk-${Date.now()}-${hex}`;
}

export function VaultPage() {
  const { bootstrap, locale, user, authChecked, accountEpoch, openAuthModal, refreshWalletAndTopups, refreshVaultCount, publicIPs, resolveIpLabel } = useApp();

  // Filters
  const [statusFilter, setStatusFilter] = useState<'KEPT' | 'ALL'>('KEPT');
  const [ipFilter, setIpFilter] = useState('');
  const [skuTypeFilter, setSkuTypeFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [sortMode, setSortMode] = useState<'newest' | 'fmv_desc' | 'fmv_asc'>('newest');
  const [searchText, setSearchText] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');

  const userScope = buildUserCacheScope(accountEpoch, user?.id, bootstrap?.site_code);
  const filterKey = buildVaultFilterKey({
    status: statusFilter,
    ip_code: ipFilter,
    sku_type: skuTypeFilter,
    tier_code: tierFilter,
    q: appliedQuery,
    sort: sortMode,
  });
  const initialCache = user ? getVaultCache(userScope, filterKey) : undefined;
  const useInitialCache = Boolean(initialCache && !(initialCache.dirty && initialCache.data.items.length === 0));

  const [items, setItems] = useState<VaultListItemDTO[]>(() => (useInitialCache ? initialCache!.data.items : []));
  const [summary, setSummary] = useState<VaultSummaryDTO | null>(() => (useInitialCache ? initialCache!.data.summary : null));
  const [nextCursor, setNextCursor] = useState<string>(() => (useInitialCache ? initialCache!.data.nextCursor : ''));
  const [hasMore, setHasMore] = useState(() => (useInitialCache ? initialCache!.data.hasMore : false));
  const [loading, setLoading] = useState(() => Boolean(user && !useInitialCache));
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selection & modals
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [proofId, setProofId] = useState<string | null>(null);
  const [inspectItem, setInspectItem] = useState<VaultListItemDTO | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    items: VaultListItemDTO[];
    totalCreditMinor: number;
    totalFmvMinor: number;
    hasFreeLockedUnunlocked: boolean;
  } | null>(null);
  const [cashoutItems, setCashoutItems] = useState<VaultListItemDTO[]>([]);
  const [accountsModalOpen, setAccountsModalOpen] = useState(false);
  const [shipMode, setShipMode] = useState(false);
  const [shippingItems, setShippingItems] = useState<VaultListItemDTO[]>([]);
  const [addressBookOpen, setAddressBookOpen] = useState(false);
  const [returnToShipAfterAddr, setReturnToShipAfterAddr] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const cashoutEnabled = isCashoutEnabledForSite(bootstrap);

  const decimals = summary?.display_decimals ?? bootstrap?.display_decimals ?? 2;
  const symbol = summary?.display_symbol ?? bootstrap?.display_symbol ?? '';
  const currency = summary?.currency ?? bootstrap?.currency ?? '';

  const loadVault = useCallback(
    async (append: boolean, cursor?: string, opts?: { silent?: boolean }) => {
      if (!user) return;
      const silent = Boolean(opts?.silent) && !append;
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);
      if (!silent) setError(null);
      try {
        const res = await webApi.listVaultItems({
          status: statusFilter,
          ip_code: ipFilter || undefined,
          sku_type: skuTypeFilter || undefined,
          tier_code: tierFilter || undefined,
          q: appliedQuery || undefined,
          sort: sortMode,
          cursor: append ? cursor : undefined,
          limit: 24,
        });
        const nextList = res.items ?? [];
        const nextCur = res.next_cursor ?? '';
        const nextMore = Boolean(res.has_more);
        setSummary(res.summary);
        setNextCursor(nextCur);
        setHasMore(nextMore);
        setError(null);
        setItems((prev) => {
          const merged = append ? [...prev, ...nextList] : nextList;
          setVaultCache(userScope, filterKey, {
            items: merged,
            summary: res.summary ?? null,
            nextCursor: nextCur,
            hasMore: nextMore,
          });
          return merged;
        });
        if (!append && !silent) {
          setSelectedIds(new Set());
        }
      } catch (err) {
        if (!silent) {
          setError(toFriendlyErrorMessage(err, locale));
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user, userScope, filterKey, statusFilter, ipFilter, skuTypeFilter, tierFilter, appliedQuery, sortMode, locale],
  );

  useEffect(() => {
    if (!user) {
      setItems([]);
      setSummary(null);
      setSelectedIds(new Set());
      setLoading(false);
      return;
    }
    const cached = getVaultCache(userScope, filterKey);
    const canHydrateImmediately = Boolean(cached && !(cached.dirty && cached.data.items.length === 0));
    if (canHydrateImmediately && cached) {
      setItems(cached.data.items);
      setSummary(cached.data.summary);
      setNextCursor(cached.data.nextCursor);
      setHasMore(cached.data.hasMore);
      setLoading(false);
      setError(null);
      if (isCacheStale(cached, VAULT_STALE_MS)) {
        void loadVault(false, undefined, { silent: true });
      }
    } else {
      void loadVault(false, undefined, { silent: false });
    }
  }, [user, userScope, filterKey, loadVault]);

  const keptItems = useMemo(() => items.filter((it) => it.can_sellback), [items]);
  const nowForShip = serverNowMs();
  const shippableItems = useMemo(
    () => items.filter((it) => isVaultItemShippable(it, nowForShip)),
    [items, nowForShip],
  );
  const selectionSummary = useMemo(
    () => summarizeSelectedForSellback(items, selectedIds),
    [items, selectedIds],
  );
  const shipSelectionSummary = useMemo(
    () => computeShippingSelectionSummary(items, selectedIds, nowForShip),
    [items, selectedIds, nowForShip],
  );

  const toggleSelect = (id: string) => {
    const cap = shipMode ? MAX_SHIP_PARCEL_ITEMS : MAX_SELLBACK_BATCH;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size < cap) {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (shipMode) {
      if (shipSelectionSummary.count === shippableItems.length && shippableItems.length > 0) {
        setSelectedIds(new Set());
      } else {
        setSelectedIds(new Set(shippableItems.slice(0, MAX_SHIP_PARCEL_ITEMS).map((it) => it.id)));
      }
      return;
    }
    if (selectionSummary.count === keptItems.length && keptItems.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(keptItems.slice(0, MAX_SELLBACK_BATCH).map((it) => it.id)));
    }
  };

  const enterShipMode = () => {
    setShipMode(true);
    setSelectedIds((prev) => new Set(Array.from(prev).filter((id) => shippableItems.some((it) => it.id === id))));
  };

  const exitShipMode = () => {
    setShipMode(false);
    setShippingItems([]);
  };

  const openSingleSellbackConfirm = (it: VaultListItemDTO) => {
    setConfirmTarget({
      items: [it],
      totalCreditMinor: it.compiled_max_credit_minor,
      totalFmvMinor: it.frozen_fmv_minor,
      hasFreeLockedUnunlocked: it.origin_lineage === 'FREE_LOCKED' && !it.release_unlocked,
    });
  };

  const openBatchSellbackConfirm = () => {
    const chosen = items.filter((it) => selectedIds.has(it.id) && it.can_sellback);
    if (chosen.length === 0) return;
    setConfirmTarget({
      items: chosen,
      totalCreditMinor: selectionSummary.totalCreditMinor,
      totalFmvMinor: selectionSummary.totalFmvMinor,
      hasFreeLockedUnunlocked: selectionSummary.hasFreeLockedUnunlocked,
    });
  };

  const openBatchCashout = () => {
    const chosen = items.filter((it) => selectedIds.has(it.id) && it.can_cashout);
    if (chosen.length === 0) return;
    setCashoutItems(chosen);
  };

  const executeSellback = async () => {
    if (!confirmTarget || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const ids = confirmTarget.items.map((it) => it.id);
      const receipt = await webApi.sellBackItems(
        ids,
        confirmTarget.totalCreditMinor,
        newSellbackIdemKey(),
      );
      setConfirmTarget(null);
      setSelectedIds(new Set());
      const okMsg = t(locale, 'vault.sellbackSuccess', {
        count: String(receipt.order.item_count),
        amount: formatMinorAmount(receipt.order.total_credit_minor, decimals, symbol, currency),
        orderNo: receipt.order.order_no,
      });
      setNotice(okMsg);
      appMessage.success(okMsg);
      invalidateAfterVaultMutation();
      await Promise.all([loadVault(false, undefined, { silent: true }), refreshWalletAndTopups(), refreshVaultCount()]);
    } catch (err) {
      const msg = notifyFriendlyError(err, locale);
      if (msg) setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!authChecked) {
    return <VaultPageSkeleton />;
  }

  if (!user) {
    return (
      <section className="lp-card lp-empty-box" style={{ maxWidth: 620, margin: '24px auto' }}>
        <h2>{t(locale, 'vault.title')}</h2>
        <p className="lp-muted">{t(locale, 'vault.loginPrompt')}</p>
        <div style={{ marginTop: 14 }}>
          <button type="button" className="lp-btn lp-btn-primary" onClick={openAuthModal}>
            {t(locale, 'auth.signIn')}
          </button>
        </div>
      </section>
    );
  }

  if (loading && !summary && items.length === 0) {
    return <VaultPageSkeleton />;
  }

  const nowMs = serverNowMs();

  return (
    <div className="lp-vault-page">
      <div className="lp-vault-head">
        <div>
          <span className="lp-kicker">{t(locale, 'vault.kicker')}</span>
          <h1>{t(locale, 'vault.title')}</h1>
          <UnlockHint />
          <p className="lp-muted">{t(locale, 'vault.subtitle')}</p>
        </div>
        <div className="lp-vault-head-actions">
          <button
            type="button"
            className={`lp-btn ${shipMode ? 'lp-btn-primary' : 'lp-btn-secondary'}`}
            onClick={() => (shipMode ? exitShipMode() : enterShipMode())}
          >
            {shipMode ? t(locale, 'shipping.exitShipModeBtn') : t(locale, 'shipping.enterShipModeBtn')}
          </button>
          <button
            type="button"
            className="lp-btn lp-btn-secondary"
            onClick={() => {
              setReturnToShipAfterAddr(false);
              setAddressBookOpen(true);
            }}
          >
            {t(locale, 'shipping.addrBookBtn')}
          </button>
          {!shipMode && (
            <button
              type="button"
              className="lp-btn lp-btn-secondary"
              onClick={() => setAccountsModalOpen(true)}
            >
              {t(locale, 'cashout.manageAccountsBtn')}
            </button>
          )}
          <Link to="/orders" className="lp-btn lp-btn-secondary">
            {t(locale, 'vault.viewOrders')}
          </Link>
          <Link to="/packs" className="lp-btn lp-btn-primary">
            {t(locale, 'vault.openMorePacks')}
          </Link>
        </div>
      </div>

      {shipMode && <div className="lp-banner is-ok">{t(locale, 'shipping.shipModeBanner')}</div>}

      {/* Summary KPI Strip */}
      <div className="lp-vault-kpis">
        <div className="lp-kpi-card">
          <span className="lp-muted">{t(locale, 'vault.kpiKeptCount')}</span>
          <strong className="num">{summary?.kept_count ?? 0}</strong>
        </div>
        <div className="lp-kpi-card">
          <span className="lp-muted">{t(locale, 'vault.kpiTotalFmv')}</span>
          <strong className="num">
            {formatMinorAmount(summary?.kept_total_fmv_minor ?? 0, decimals, symbol, currency)}
          </strong>
        </div>
        <div className="lp-kpi-card">
          <span className="lp-muted">{t(locale, 'vault.kpiSellbackValue')}</span>
          <strong className="num is-accent">
            {formatMinorAmount(summary?.kept_total_credit_minor ?? 0, decimals, symbol, currency)}
          </strong>
        </div>
      </div>

      {/* Filters & Toolbar */}
      <div className="lp-vault-toolbar">
        <div className="lp-filter-chips">
          <button
            type="button"
            className={`lp-filter-chip${statusFilter === 'KEPT' ? ' is-active' : ''}`}
            onClick={() => setStatusFilter('KEPT')}
          >
            {t(locale, 'vault.filterKept')}
          </button>
          <button
            type="button"
            className={`lp-filter-chip${statusFilter === 'ALL' ? ' is-active' : ''}`}
            onClick={() => setStatusFilter('ALL')}
          >
            {t(locale, 'vault.filterAll')}
          </button>
        </div>

        <div className="lp-vault-controls">
          <LpSelect
            aria-label="IP Filter"
            value={ipFilter}
            onChange={(e) => setIpFilter(e.target.value)}
          >
            <option value="">{t(locale, 'lobby.allIps')}</option>
            {publicIPs.map((ip) => (
              <option key={ip.id} value={ip.ip_code}>
                {resolveIpLabel(ip.ip_code)}
              </option>
            ))}
          </LpSelect>

          <LpSelect
            aria-label="SKU Type Filter"
            value={skuTypeFilter}
            onChange={(e) => setSkuTypeFilter(e.target.value)}
          >
            <option value="">{t(locale, 'vault.allTypes')}</option>
            <option value="GRADED_CARD">{t(locale, 'skuType.GRADED_CARD')}</option>
            <option value="RAW_CARD">{t(locale, 'skuType.RAW_CARD')}</option>
            <option value="SEALED_PACK">{t(locale, 'skuType.SEALED_PACK')}</option>
            <option value="SEALED_BOX">{t(locale, 'skuType.SEALED_BOX')}</option>
          </LpSelect>

          <LpSelect
            aria-label="Tier Filter"
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value)}
          >
            <option value="">{t(locale, 'vault.allTiers')}</option>
            <option value="GRAIL">GRAIL</option>
            <option value="CHASE">CHASE</option>
            <option value="EPIC">EPIC</option>
            <option value="RARE">RARE</option>
            <option value="BASE">BASE</option>
          </LpSelect>

          <LpSelect
            aria-label="Sort"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as 'newest' | 'fmv_desc' | 'fmv_asc')}
          >
            <option value="newest">{t(locale, 'vault.sortNewest')}</option>
            <option value="fmv_desc">{t(locale, 'vault.sortFmvDesc')}</option>
            <option value="fmv_asc">{t(locale, 'vault.sortFmvAsc')}</option>
          </LpSelect>

          <form
            className="lp-vault-search"
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedQuery(searchText.trim());
            }}
          >
            <input
              type="search"
              className="lp-input"
              placeholder={t(locale, 'vault.searchPlaceholder')}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <button type="submit" className="lp-btn lp-btn-secondary">
              {t(locale, 'vault.searchBtn')}
            </button>
          </form>

          {keptItems.length > 0 && (
            <button type="button" className="lp-btn lp-btn-secondary" onClick={toggleSelectAllVisible}>
              {selectionSummary.count === keptItems.length
                ? t(locale, 'vault.clearSelect')
                : t(locale, 'vault.selectAllVisible')}
            </button>
          )}
        </div>
      </div>

      {notice && <div className="lp-banner is-ok">{notice}</div>}
      {error && <div className="lp-banner is-err">{error}</div>}

      {loading ? (
        <VaultGridSkeleton count={4} />
      ) : items.length === 0 ? (
        <div className="lp-empty-box">
          <h3>{t(locale, 'vault.emptyTitle')}</h3>
          <p className="lp-muted">{t(locale, 'vault.emptyDesc')}</p>
          <div style={{ marginTop: 12 }}>
            <Link to="/packs" className="lp-btn lp-btn-primary">
              {t(locale, 'vault.openMorePacks')}
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="lp-vault-grid">
            {items.map((it) => {
              const rank = resolveTierRank(it.tier_code);
              const isSelected = selectedIds.has(it.id);
              const countdown = computeShipCountdown(it.ship_deadline_at, nowMs);
              return (
                <article
                  key={it.id}
                  className={`lp-vault-card${isSelected ? ' is-selected' : ''}${it.status !== 'KEPT' ? ' is-disposed' : ''}`}
                >
                  <div className="lp-vault-card-top">
                    <div className="lp-vault-card-badges">
                      <span className={`lp-tier-pill is-tier-${rank}`}>{it.tier_code}</span>
                      <span className="lp-micro-tag">{resolveIpLabel(it.ip_code)}</span>
                      <span className="lp-micro-tag">{t(locale, `skuType.${it.sku_type}`)}</span>
                    </div>
                    {shipMode ? (
                      isVaultItemShippable(it, nowMs) ? (
                        <label className="lp-vault-check" title={t(locale, 'vault.selectForBatch')}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(it.id)}
                          />
                        </label>
                      ) : (
                        <span className="lp-pill-muted">{t(locale, `vault.status_${it.status}`)}</span>
                      )
                    ) : it.can_sellback ? (
                      <label className="lp-vault-check" title={t(locale, 'vault.selectForBatch')}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(it.id)}
                        />
                      </label>
                    ) : (
                      <span className="lp-pill-muted">{t(locale, `vault.status_${it.status}`)}</span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="lp-vault-card-art"
                    onClick={() => setInspectItem(it)}
                    aria-label={it.sku_name}
                  >
                    <SlabCardView
                      frontImageUrl={it.item_snapshot.front_image_url}
                      backImageUrl={it.item_snapshot.back_image_url || undefined}
                      renderMode={it.item_snapshot.card_render_mode}
                      gradeEntity={it.item_snapshot.grade_entity}
                      gradeScore={it.item_snapshot.grade_score}
                      gradeLabel={it.item_snapshot.grade_label}
                      title={it.sku_name}
                      size="grid"
                      allowFlip={false}
                    />
                  </button>

                  <div className="lp-vault-card-body">
                    <div className="lp-vault-card-name" title={it.sku_name}>
                      {it.sku_name}
                    </div>
                    <div className="lp-vault-card-prices">
                      <div>
                        <span className="lp-muted">{t(locale, 'vault.fmvLabel')}</span>
                        <strong className="num">
                          {formatMinorAmount(it.frozen_fmv_minor, decimals, symbol, currency)}
                        </strong>
                      </div>
                      <div>
                        <span className="lp-muted">{t(locale, 'vault.sellback93Label')}</span>
                        <strong className="num is-accent">
                          {formatMinorAmount(it.compiled_max_credit_minor, decimals, symbol, currency)}
                        </strong>
                      </div>
                    </div>

                    <div className="lp-vault-card-meta">
                      {it.status === 'KEPT' && (
                        <span className={`lp-micro-tag ${countdown.expired ? 'is-warn' : ''}`}>
                          {countdown.expired
                            ? t(locale, 'vault.shipExpiredTag')
                            : t(locale, 'vault.shipCountdown', {
                                d: String(countdown.days),
                                h: String(countdown.hours),
                              })}
                        </span>
                      )}
                      {it.origin_lineage === 'FREE_LOCKED' && !it.release_unlocked && (
                        <span className="lp-pill-warn">{t(locale, 'vault.freeLockedTag')}</span>
                      )}
                      {it.sku_type === 'RAW_CARD' && (
                        <span className="lp-micro-tag">{t(locale, 'pack.rawConditionNote')}</span>
                      )}
                    </div>

                    {!shipMode && it.can_sellback && (
                      <div className="lp-vault-card-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="lp-btn lp-btn-primary lp-btn-sm"
                          onClick={() => openSingleSellbackConfirm(it)}
                        >
                          {t(locale, 'vault.sellbackOneBtn', {
                            amount: formatMinorAmount(it.compiled_max_credit_minor, decimals, symbol, currency),
                          })}
                        </button>
                        {cashoutEnabled && it.can_cashout && (
                          <button
                            type="button"
                            className="lp-btn lp-btn-secondary lp-btn-sm"
                            onClick={() => setCashoutItems([it])}
                          >
                            {t(locale, 'cashout.cashoutOneBtn', {
                              amount: formatMinorAmount(it.compiled_max_cash_minor, decimals, symbol, currency),
                            })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore && (
            <div style={{ textAlign: 'center', marginTop: 18 }}>
              <button
                type="button"
                className="lp-btn lp-btn-secondary"
                disabled={loadingMore}
                onClick={() => void loadVault(true, nextCursor)}
              >
                {loadingMore ? '...' : t(locale, 'vault.loadMore')}
              </button>
            </div>
          )}
        </>
      )}

      {/* Sticky Batch Action Bar (Ship Mode hides Sellback/Cashout per S5.3 spec) */}
      {shipMode && shipSelectionSummary.count > 0 && (
        <div className="lp-batch-bar">
          <div className="lp-batch-bar-info">
            <strong>{t(locale, 'vault.selectedCount', { count: String(shipSelectionSummary.count) })}</strong>
            <span className="num">
              {shipSelectionSummary.totalSlots} slots · {shipSelectionSummary.pieceCount} pc · FMV{' '}
              {formatMinorAmount(shipSelectionSummary.totalFmvMinor, decimals, symbol, currency)}
            </span>
          </div>
          <div className="lp-batch-bar-actions">
            <button type="button" className="lp-btn lp-btn-secondary" onClick={() => setSelectedIds(new Set())}>
              {t(locale, 'vault.clearSelect')}
            </button>
            <button
              type="button"
              className="lp-btn lp-btn-primary"
              onClick={() => setShippingItems(shipSelectionSummary.selected)}
            >
              {t(locale, 'shipping.proceedShipBtn', { count: String(shipSelectionSummary.count) })}
            </button>
          </div>
        </div>
      )}

      {!shipMode && selectionSummary.count > 0 && (
        <div className="lp-batch-bar">
          <div className="lp-batch-bar-info">
            <strong>{t(locale, 'vault.selectedCount', { count: String(selectionSummary.count) })}</strong>
            <span className="num">
              {t(locale, 'vault.batchCreditTotal', {
                amount: formatMinorAmount(selectionSummary.totalCreditMinor, decimals, symbol, currency),
              })}
            </span>
          </div>
          <div className="lp-batch-bar-actions">
            <button
              type="button"
              className="lp-btn lp-btn-secondary"
              onClick={() => setSelectedIds(new Set())}
            >
              {t(locale, 'vault.clearSelect')}
            </button>
            <button
              type="button"
              className="lp-btn lp-btn-primary"
              onClick={openBatchSellbackConfirm}
            >
              {t(locale, 'vault.batchSellbackBtn')}
            </button>
            {cashoutEnabled && items.some((it) => selectedIds.has(it.id) && it.can_cashout) && (
              <button
                type="button"
                className="lp-btn lp-btn-secondary"
                onClick={openBatchCashout}
              >
                {t(locale, 'cashout.batchCashoutBtn')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Zero-scrollbar 3D Readonly Card Inspector Modal */}
      {inspectItem && (
        <CardInspectModal
          open
          onClose={() => setInspectItem(null)}
          title={inspectItem.sku_name}
          frontImageUrl={inspectItem.item_snapshot.front_image_url}
          backImageUrl={inspectItem.item_snapshot.back_image_url || undefined}
          renderMode={inspectItem.item_snapshot.card_render_mode}
          gradeEntity={inspectItem.item_snapshot.grade_entity}
          gradeScore={inspectItem.item_snapshot.grade_score}
          gradeLabel={inspectItem.item_snapshot.grade_label}
          tierKey={getTierKey(resolveTierRank(inspectItem.tier_code))}
          printing={inspectItem.item_snapshot.print_lang}
          tags={[
            { label: inspectItem.tier_code, highlight: true },
            { label: resolveIpLabel(inspectItem.ip_code) },
            { label: t(locale, `skuType.${inspectItem.sku_type}`) },
            { label: inspectItem.item_no, mono: true },
          ]}
          fmvText={formatMinorAmount(inspectItem.frozen_fmv_minor, decimals, symbol, currency)}
          footerAction={
            <div className="lp-vault-proof-actions">
              {inspectItem.source_draw_id && inspectItem.source_draw_id !== '0' && <button type="button" className="fv-link"
                onClick={() => { setProofId(inspectItem.source_draw_id); setInspectItem(null); }}>
                {t(locale, 'fairness.openBtn')} ↗
              </button>}
              {inspectItem.can_sellback && (
              <button
                type="button"
                className="lp-btn lp-btn-primary lp-btn-sm"
                onClick={() => {
                  const target = inspectItem;
                  setInspectItem(null);
                  openSingleSellbackConfirm(target);
                }}
              >
                {t(locale, 'vault.sellbackOneBtn', {
                  amount: formatMinorAmount(inspectItem.compiled_max_credit_minor, decimals, symbol, currency),
                })}
              </button>
              )}
            </div>
          }
        />
      )}
      <FairnessModal open={Boolean(proofId)} sourceDrawId={proofId} onClose={()=>setProofId(null)} />

      {/* S7.2 Vault FAQ (auto-hides gracefully when 0 vault FAQs published) */}
      <div style={{ marginTop: 20 }}>
        <FaqListBlock placement="vault" />
      </div>

      {/* Sellback Confirmation Modal */}
      {confirmTarget && (
        <div className="lp-modal-backdrop" onClick={() => !submitting && setConfirmTarget(null)}>
          <div className="lp-fairness-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>{t(locale, 'vault.confirmTitle')}</h3>
                <p className="lp-muted">{t(locale, 'vault.confirmSubtitle')}</p>
              </div>
              <button
                type="button"
                className="lp-icon-btn"
                disabled={submitting}
                onClick={() => setConfirmTarget(null)}
              >
                ✕
              </button>
            </div>
            <div className="lp-field-card">
              <div className="lp-field-meta">
                <span>{t(locale, 'vault.confirmCountLabel')}</span>
                <strong className="num">{confirmTarget.items.length}</strong>
              </div>
              <div className="lp-field-meta">
                <span>{t(locale, 'vault.kpiTotalFmv')}</span>
                <span className="num">
                  {formatMinorAmount(confirmTarget.totalFmvMinor, decimals, symbol, currency)}
                </span>
              </div>
              <div className="lp-field-meta">
                <span>{t(locale, 'vault.confirmCreditLabel')}</span>
                <strong className="num is-accent" style={{ fontSize: '1.15rem' }}>
                  {formatMinorAmount(confirmTarget.totalCreditMinor, decimals, symbol, currency)}
                </strong>
              </div>
            </div>
            {confirmTarget.hasFreeLockedUnunlocked && (
              <div className="lp-banner is-warn" style={{ marginTop: 10 }}>
                {t(locale, 'vault.freeLockedBucketNotice')}
              </div>
            )}
            <div className="lp-summary-actions" style={{ marginTop: 16 }}>
              <button
                type="button"
                className="lp-btn lp-btn-secondary"
                disabled={submitting}
                onClick={() => setConfirmTarget(null)}
              >
                {t(locale, 'vault.cancelBtn')}
              </button>
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                disabled={submitting}
                onClick={() => void executeSellback()}
              >
                {submitting ? '...' : t(locale, 'vault.confirmBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      <PayoutAccountsModal
        open={accountsModalOpen}
        onClose={() => setAccountsModalOpen(false)}
      />

      <AddressBookModal
        open={addressBookOpen}
        onClose={() => {
          setAddressBookOpen(false);
          if (returnToShipAfterAddr) {
            setReturnToShipAfterAddr(false);
            setShippingItems(shipSelectionSummary.selected);
          }
        }}
      />

      <ShippingCheckoutModal
        items={shippingItems}
        onClose={() => {
          // S5.3 spec: cancelling checkout preserves selection in ship mode
          setShippingItems([]);
        }}
        onManageAddresses={() => {
          setShippingItems([]);
          setReturnToShipAfterAddr(true);
          setAddressBookOpen(true);
        }}
        onCreated={(res) => {
          setShippingItems([]);
          setSelectedIds(new Set());
          setShipMode(false);
          setNotice(
            res.cashier_url
              ? t(locale, 'shipping.parcelCreatedPaidNotice', { parcelRef: res.parcel.parcel_ref })
              : t(locale, 'shipping.parcelCreatedFreeNotice', { parcelRef: res.parcel.parcel_ref }),
          );
          if (res.cashier_url) {
            window.open(res.cashier_url, '_blank', 'noopener,noreferrer');
          }
          invalidateAfterVaultMutation();
          void refreshVaultCount();
          void loadVault(false, undefined, { silent: true });
        }}
      />

      <CashoutModal
        items={cashoutItems}
        onClose={() => setCashoutItems([])}
        onManageAccounts={() => {
          setCashoutItems([]);
          setAccountsModalOpen(true);
        }}
        onSuccess={(order) => {
          setCashoutItems([]);
          setSelectedIds(new Set());
          const okMsg = t(locale, 'cashout.orderCreatedNotice', {
            orderNo: order.order_no,
            status: order.status,
            amount: formatMinorAmount(order.total_net_minor, decimals, symbol, order.currency || currency),
          });
          setNotice(okMsg);
          appMessage.success(okMsg);
          invalidateAfterVaultMutation();
          void refreshVaultCount();
          void loadVault(false, undefined, { silent: true });
        }}
      />
    </div>
  );
}

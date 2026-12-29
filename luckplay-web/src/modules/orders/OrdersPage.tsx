import { LpSelect } from '../../shared/LpSelect';
import { effectiveStatus } from '../cashier/effectiveStatus';
import { serverNowMs } from '../../app/serverClock';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  formatMinorAmount,
  webApi,
  type BuybackOrderDTO,
  type ParcelItemDetailDTO,
  type ParcelSummaryDTO,
  type PayoutAccountDTO,
  type PayoutLegDTO,
  type PullOrderRowDTO,
  type SellbackOrderDTO,
  type SellbackOrderItemDTO,
  type TopupOrderRowDTO,
} from '../../app/api';
import {
  buildUserCacheScope,
  getOrdersCache,
  isCacheStale,
  ORDERS_STALE_MS,
  setOrdersCache,
} from '../../app/dataCache';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { OrdersListSkeleton } from '../../shared/PageSkeletons';
import { SlabCardView } from '../../shared/renderKit';
import { FairnessModal } from '../fairness/FairnessModal';
import { resolveTierRank } from '../fairness/verify';
import { filterEligibleChangeDestAccounts, formatWireAmount } from '../cashout/cashoutUtils';
import { ShortageChoiceModal } from './ShortageChoiceModal';

type OrderTab = 'buyback' | 'cashout' | 'top-up' | 'shipping' | 'pulls';

const ORDER_TABS: OrderTab[] = ['buyback', 'cashout', 'top-up', 'shipping', 'pulls'];

function resolveMediaUrl(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  if (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('/') || s.startsWith('data:')) {
    return s;
  }
  return `/media/${s.replace(/^\/+/, '')}`;
}

export function OrdersPage() {
  const [now, setNow] = useState(serverNowMs);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNowMs()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  function paymentLabel(row: {status: string; pay_expires_at?: string}) {
    const status = effectiveStatus(row, now);
    return status === 'EXPIRED' || status === 'PAYMENT_EXPIRED' ? t(locale, 'status.' + status) : status;
  }
  const { bootstrap, locale, user, authChecked, accountEpoch, openAuthModal, resolveIpLabel } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (() => {
    const q = searchParams.get('tab');
    return q && (ORDER_TABS as string[]).includes(q) ? (q as OrderTab) : 'buyback';
  })();
  const [activeTab, setActiveTab] = useState<OrderTab>(initialTab);
  const userScope = buildUserCacheScope(accountEpoch, user?.id, bootstrap?.site_code);
  const initialCache = user ? getOrdersCache(userScope, activeTab) : undefined;

  const [rows, setRows] = useState<unknown[]>(() => initialCache?.data.rows ?? []);
  const [slotStatus, setSlotStatus] = useState<string>(() => initialCache?.data.slotStatus ?? '');
  const [nextCursor, setNextCursor] = useState(() => initialCache?.data.nextCursor ?? '');
  const [hasMore, setHasMore] = useState(() => initialCache?.data.hasMore ?? false);
  const [loading, setLoading] = useState(() => Boolean(user && !initialCache));
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Expanded Sellback Detail Drawer / Modal
  const [detailOrder, setDetailOrder] = useState<SellbackOrderDTO | null>(null);
  const [detailItems, setDetailItems] = useState<SellbackOrderItemDTO[]>([]);
  const [detailCursor, setDetailCursor] = useState('');
  const [detailHasMore, setDetailHasMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);

  // Readonly 3D inspection from history (ZERO sellback/ship actions!)
  const [inspectHistItem, setInspectHistItem] = useState<SellbackOrderItemDTO | null>(null);
  const [copiedNo, setCopiedNo] = useState('');
  const [verifyOrderNo, setVerifyOrderNo] = useState<string | null>(null);

  // S4 Cashout order detail, cancel & failed-leg change-destination
  const [cashoutDetail, setCashoutDetail] = useState<BuybackOrderDTO | null>(null);
  const [cashoutAccounts, setCashoutAccounts] = useState<PayoutAccountDTO[]>([]);
  const [changeDestLeg, setChangeDestLeg] = useState<PayoutLegDTO | null>(null);
  const [changeDestAccountId, setChangeDestAccountId] = useState('');
  const [cashoutBusy, setCashoutBusy] = useState(false);
  const [cashoutNotice, setCashoutNotice] = useState<string | null>(null);

  // S5 Shipping parcel detail & shortage modal
  const [parcelDetail, setParcelDetail] = useState<ParcelSummaryDTO | null>(null);
  const [parcelItems, setParcelItems] = useState<ParcelItemDetailDTO[]>([]);
  const [parcelLoading, setParcelLoading] = useState(false);
  const [inspectParcelItem, setInspectParcelItem] = useState<ParcelItemDetailDTO | null>(null);
  const [shortageParcelId, setShortageParcelId] = useState<string | null>(null);

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';

  const loadTab = useCallback(
    async (tab: OrderTab, append: boolean, cursor?: string, opts?: { silent?: boolean }) => {
      if (!user) return;
      const silent = Boolean(opts?.silent) && !append;
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);
      if (!silent) setError(null);
      try {
        let nextSlot = '';
        let nextCur = '';
        let nextMore = false;
        let nextItems: unknown[] = [];

        if (tab === 'cashout') {
          const res = await webApi.listCashoutOrders(append ? cursor : undefined, 20);
          nextCur = res.next_cursor ?? '';
          nextMore = Boolean(res.has_more);
          nextItems = res.items ?? [];
        } else if (tab === 'shipping') {
          const res = await webApi.listShippingParcels(append ? cursor : undefined, 20);
          nextCur = res.next_cursor ?? '';
          nextMore = Boolean(res.has_more);
          nextItems = res.items ?? [];
        } else {
          const res = await webApi.listOrdersByTab(tab, append ? cursor : undefined, 20);
          nextSlot = res.slot_status ?? '';
          nextCur = res.next_cursor ?? '';
          nextMore = Boolean(res.has_more);
          nextItems = res.items ?? [];
        }
        setSlotStatus(nextSlot);
        setNextCursor(nextCur);
        setHasMore(nextMore);
        setError(null);
        setRows((prev) => {
          const merged = append ? [...prev, ...nextItems] : nextItems;
          setOrdersCache(userScope, tab, {
            rows: merged,
            slotStatus: nextSlot,
            nextCursor: nextCur,
            hasMore: nextMore,
          });
          return merged;
        });
      } catch (err) {
        if (!silent) {
          setError(toFriendlyErrorMessage(err, locale));
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user, userScope, locale],
  );

  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab && (ORDER_TABS as string[]).includes(qTab) && qTab !== activeTab) {
      setActiveTab(qTab as OrderTab);
    }
    const shortagePid = searchParams.get('shortage_parcel_id');
    const orderId = searchParams.get('order_id');
    if (user && shortagePid) {
      setActiveTab('shipping');
      setShortageParcelId(shortagePid);
      const next = new URLSearchParams(searchParams);
      next.delete('shortage_parcel_id');
      setSearchParams(next, { replace: true });
    } else if (user && orderId && qTab === 'cashout') {
      void openCashoutDetail(orderId);
      const next = new URLSearchParams(searchParams);
      next.delete('order_id');
      setSearchParams(next, { replace: true });
    }
  }, [user, searchParams]);

  useEffect(() => {
    if (!user) {
      setRows([]);
      setLoading(false);
      return;
    }
    const cached = getOrdersCache(userScope, activeTab);
    const canHydrate = Boolean(cached && !(cached.dirty && cached.data.rows.length === 0));
    if (canHydrate && cached) {
      setRows(cached.data.rows);
      setSlotStatus(cached.data.slotStatus);
      setNextCursor(cached.data.nextCursor);
      setHasMore(cached.data.hasMore);
      setLoading(false);
      setError(null);
      if (isCacheStale(cached, ORDERS_STALE_MS)) {
        void loadTab(activeTab, false, undefined, { silent: true });
      }
    } else {
      void loadTab(activeTab, false, undefined, { silent: false });
    }
  }, [user, userScope, activeTab, loadTab]);

  const openSellbackDetail = async (order: SellbackOrderDTO, append = false, cursor?: string) => {
    setDetailOrder(order);
    setDetailLoading(true);
    try {
      const res = await webApi.listSellbackOrderItems(order.id, append ? cursor : undefined, 24);
      setDetailCursor(res.next_cursor ?? '');
      setDetailHasMore(Boolean(res.has_more));
      setDetailItems((prev) => (append ? [...prev, ...(res.items ?? [])] : (res.items ?? [])));
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setDetailLoading(false);
    }
  };

  const openCashoutDetail = async (orderId: string) => {
    setError(null);
    setCashoutNotice(null);
    setChangeDestLeg(null);
    try {
      const [detail, accRes] = await Promise.all([
        webApi.getCashoutOrderDetail(orderId),
        webApi.listPayoutAccounts(),
      ]);
      setCashoutDetail(detail);
      setCashoutAccounts(accRes.items ?? []);
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    }
  };

  const handleCancelCashout = async (orderId: string) => {
    setCashoutBusy(true);
    setError(null);
    try {
      const updated = await webApi.cancelCashoutOrder(orderId);
      setCashoutNotice(t(locale, 'cashout.cancelledNotice', { orderNo: updated.order_no }));
      if (cashoutDetail?.id === orderId) setCashoutDetail(updated);
      await loadTab('cashout', false);
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setCashoutBusy(false);
    }
  };

  const handleConfirmChangeDest = async () => {
    if (!cashoutDetail || !changeDestLeg || !changeDestAccountId) return;
    setCashoutBusy(true);
    setError(null);
    try {
      await webApi.confirmLegChangeDest(cashoutDetail.id, changeDestLeg.id, {
        new_account_id: changeDestAccountId,
      });
      setChangeDestLeg(null);
      setChangeDestAccountId('');
      setCashoutNotice(t(locale, 'cashout.changeDestConfirmedNotice'));
      await openCashoutDetail(cashoutDetail.id);
      await loadTab('cashout', false);
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setCashoutBusy(false);
    }
  };

  const openParcelItems = async (p: ParcelSummaryDTO) => {
    setParcelDetail(p);
    setParcelLoading(true);
    try {
      const res = await webApi.listParcelItems(p.id);
      setParcelItems(res.items ?? []);
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setParcelLoading(false);
    }
  };

  if (!authChecked) {
    return <OrdersListSkeleton count={4} />;
  }

  if (!user) {
    return (
      <section className="lp-card lp-empty-box" style={{ maxWidth: 620, margin: '24px auto' }}>
        <h2>{t(locale, 'orders.title')}</h2>
        <p className="lp-muted">{t(locale, 'orders.loginPrompt')}</p>
        <div style={{ marginTop: 14 }}>
          <button type="button" className="lp-btn lp-btn-primary" onClick={openAuthModal}>
            {t(locale, 'auth.signIn')}
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="lp-orders-page">
      <div className="lp-vault-head">
        <div>
          <span className="lp-kicker">{t(locale, 'orders.kicker')}</span>
          <h1>{t(locale, 'orders.title')}</h1>
          <p className="lp-muted">{t(locale, 'orders.subtitle')}</p>
        </div>
      </div>

      {/* 5-Tab Shell */}
      <div className="lp-tabs-bar" role="tablist" aria-label="Order Categories">
        {ORDER_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={`lp-tab-btn${activeTab === tab ? ' is-active' : ''}`}
            onClick={() => setActiveTab(tab)}
          >
            {t(locale, `orders.tab_${tab}`)}
          </button>
        ))}
      </div>

      {cashoutNotice && <div className="lp-banner is-ok">{cashoutNotice}</div>}
      {error && <div className="lp-banner is-err">{error}</div>}

      {loading ? (
        <OrdersListSkeleton count={4} />
      ) : slotStatus ? (
        <div className="lp-empty-box">
          <span className="lp-pill-muted">{slotStatus}</span>
          <h3 style={{ marginTop: 10 }}>{t(locale, `orders.plannedTitle_${activeTab}`)}</h3>
          <p className="lp-muted">{t(locale, `orders.plannedDesc_${activeTab}`)}</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="lp-empty-box">
          <h3>{t(locale, 'orders.emptyTitle')}</h3>
          <p className="lp-muted">{t(locale, 'orders.emptyDesc')}</p>
        </div>
      ) : (
        <div className="lp-orders-list">
          {activeTab === 'buyback' &&
            (rows as SellbackOrderDTO[]).map((o) => (
              <div key={o.id} className="lp-order-row">
                <div className="lp-order-thumb">
                  {o.cover_front_image_url ? (
                    <img src={o.cover_front_image_url} alt={o.cover_sku_name} />
                  ) : (
                    <div className="lp-order-thumb-fallback">93%</div>
                  )}
                </div>
                <div className="lp-order-main">
                  <div className="lp-order-title">
                    <strong>{o.cover_sku_name}</strong>
                    {o.item_count > 1 && (
                      <span className="lp-micro-tag">
                        {t(locale, 'orders.batchCount', { count: String(o.item_count) })}
                      </span>
                    )}
                  </div>
                  <div className="lp-order-sub mono">
                    <span>{o.order_no}</span>
                    <span>·</span>
                    <span>{new Date(o.created_at).toLocaleString()}</span>
                  </div>
                </div>
                <div className="lp-order-amount">
                  <strong className="num is-accent">
                    +{formatMinorAmount(o.total_credit_minor, decimals, symbol, o.currency || currency)}
                  </strong>
                  <span className="lp-muted num">
                    FMV {formatMinorAmount(o.total_fmv_minor, decimals, symbol, o.currency || currency)}
                  </span>
                </div>
                <div className="lp-order-actions">
                  <button
                    type="button"
                    className="lp-btn lp-btn-secondary lp-btn-sm"
                    onClick={() => void openSellbackDetail(o, false)}
                  >
                    {t(locale, 'orders.viewItemsBtn')}
                  </button>
                </div>
              </div>
            ))}

          {activeTab === 'cashout' &&
            (rows as BuybackOrderDTO[]).map((o) => (
              <div key={o.id} className="lp-order-row">
                <div className="lp-order-main">
                  <div className="lp-order-title">
                    <strong className="mono">{o.order_no}</strong>
                    <span className="lp-micro-tag">{o.approval_tier}</span>
                    <span className={o.status === 'COMPLETED' ? 'lp-pill-ok' : 'lp-pill-muted'}>
                      {o.status}
                    </span>
                    {o.leg_count > 1 && <span className="lp-micro-tag">{o.leg_count} legs</span>}
                  </div>
                  <div className="lp-order-sub mono">
                    <span>
                      {o.item_count} {t(locale, 'orders.itemsUnit')}
                    </span>
                    <span>·</span>
                    <span>{new Date(o.created_at).toLocaleString()}</span>
                    {o.legs && o.legs.length > 0 && (
                      <>
                        <span>·</span>
                        <span>{o.legs.map((l) => `${l.masked_label} (${l.status})`).join(' + ')}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="lp-order-amount">
                  <strong className="num is-accent">
                    {formatMinorAmount(o.total_net_minor, decimals, symbol, o.currency || currency)}
                  </strong>
                  <span className="lp-muted num">
                    {t(locale, 'cashout.feeLabel')} -
                    {formatMinorAmount(o.total_fee_minor, decimals, symbol, o.currency || currency)}
                  </span>
                </div>
                <div className="lp-order-actions" style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="lp-btn lp-btn-secondary lp-btn-sm"
                    onClick={() => void openCashoutDetail(o.id)}
                  >
                    {t(locale, 'cashout.detailBtn')}
                  </button>
                  {o.can_cancel && (
                    <button
                      type="button"
                      className="lp-btn lp-btn-secondary lp-btn-sm"
                      disabled={cashoutBusy}
                      onClick={() => void handleCancelCashout(o.id)}
                    >
                      {t(locale, 'cashout.cancelOrderBtn')}
                    </button>
                  )}
                </div>
              </div>
            ))}

          {activeTab === 'top-up' &&
            (rows as TopupOrderRowDTO[]).map((o) => (
              <div key={o.id} className="lp-order-row">
                <div className="lp-order-main">
                  <div className="lp-order-title">
                    <strong className="mono">{o.attempt_no}</strong>
                    <span className="lp-micro-tag">{o.channel_code}</span>
                    <span className={o.status === 'SETTLED' ? 'lp-pill-ok' : 'lp-pill-muted'}>
                      {paymentLabel(o)}
                    </span>
                  </div>
                  <div className="lp-order-sub mono">
                    <span>{o.rail}</span>
                    <span>·</span>
                    <span>{new Date(o.created_at).toLocaleString()}</span>
                  </div>
                </div>
                <div className="lp-order-amount">
                  <strong className="num">
                    +{formatMinorAmount(o.credit_amount_minor, decimals, symbol, o.credit_currency || currency)}
                  </strong>
                  <span className="lp-muted num">
                    {o.wire_currency} {o.wire_amount_minor}
                  </span>
                </div>
              </div>
            ))}

          {activeTab === 'shipping' &&
            (rows as ParcelSummaryDTO[]).map((p) => {
              const refunded = (p.refunded_freight_minor || 0) + (p.refunded_insurance_minor || 0);
              return (
                <div key={p.id} className="lp-order-row">
                  <div style={{ display: 'flex', gap: 4 }}>
                    {(p.preview_items ?? []).slice(0, 3).map((it) => (
                      <div key={it.vault_item_id} className="lp-order-thumb" style={{ width: 42, height: 54 }}>
                        {it.front_image_url ? (
                          <img src={resolveMediaUrl(it.front_image_url)} alt={it.sku_name} />
                        ) : (
                          <div className="lp-order-thumb-fallback">📦</div>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="lp-order-main">
                    <div className="lp-order-title">
                      <strong className="mono">{p.parcel_ref}</strong>
                      <span className={p.status === 'SHIPPED' ? 'lp-pill-ok' : 'lp-pill-muted'}>{paymentLabel(p)}</span>
                      <span className="lp-micro-tag">{p.zone_code} ({p.postal_code})</span>
                      {p.tracking_no && (
                        <span className="lp-pill-ok mono">
                          {p.carrier_code} · {p.tracking_no}
                        </span>
                      )}
                    </div>
                    <div className="lp-order-sub mono">
                      <span>
                        {p.item_count} {t(locale, 'orders.itemsUnit')} ({p.box_count} box / {p.piece_count} pc)
                      </span>
                      <span>·</span>
                      <span>{new Date(p.created_at).toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="lp-order-amount">
                    <strong className="num">
                      {formatMinorAmount(p.payable_fee_minor, decimals, symbol, p.currency || currency)}
                    </strong>
                    {refunded > 0 && (
                      <span className="lp-muted num">
                        -{formatMinorAmount(refunded, decimals, symbol, p.currency || currency)}
                      </span>
                    )}
                  </div>
                  <div className="lp-order-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {effectiveStatus(p, now) === 'PENDING_PAYMENT' && p.cashier_url && (
                      <a
                        href={p.cashier_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="lp-btn lp-btn-primary lp-btn-sm"
                      >
                        {t(locale, 'shipping.payNowBtn')}
                      </a>
                    )}
                    {p.has_pending_shortage && (
                      <button
                        type="button"
                        className="lp-btn lp-btn-primary lp-btn-sm"
                        onClick={() => setShortageParcelId(p.id)}
                      >
                        {t(locale, 'shipping.resolveShortageBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="lp-btn lp-btn-secondary lp-btn-sm"
                      onClick={() => void openParcelItems(p)}
                    >
                      {t(locale, 'shipping.expandItemsBtn')}
                    </button>
                  </div>
                </div>
              );
            })}

          {activeTab === 'pulls' &&
            (rows as PullOrderRowDTO[]).map((o) => (
              <div key={o.id} className="lp-order-row">
                <div className="lp-order-main">
                  <div className="lp-order-title">
                    <strong>{o.pack_display_name}</strong>
                    <span className="lp-micro-tag">{o.quantity}x</span>
                    <span className="lp-micro-tag mono">v{o.pool_version_no}</span>
                  </div>
                  <div className="lp-order-sub mono">
                    <span>{o.order_no}</span>
                    <button type="button" className="fv-link" onClick={async () => {
                      try { await navigator.clipboard.writeText(o.order_no); setCopiedNo(o.order_no); }
                      catch { window.prompt(t(locale,'fairness.copy'),o.order_no); }
                    }}>{t(locale,copiedNo===o.order_no?'invite.copied':'fairness.copy')}</button>
                    <span>·</span>
                    <span>{new Date(o.created_at).toLocaleString()}</span>
                  </div>
                </div>
                <div className="lp-order-amount">
                  <strong className="num">
                    -{formatMinorAmount(o.total_price_minor, decimals, symbol, o.currency || currency)}
                  </strong>
                  <span className="lp-muted">{o.granted_lineage}</span>
                </div>
                <div className="lp-order-actions">
                  <button
                    type="button"
                    className="lp-btn lp-btn-secondary lp-btn-sm"
                    onClick={() => setVerifyOrderNo(o.order_no)}
                  >
                    {t(locale, 'reveal.verifyFairness')}
                  </button>
                </div>
              </div>
            ))}

          {hasMore && (
            <div style={{ textAlign: 'center', marginTop: 12 }}>
              <button
                type="button"
                className="lp-btn lp-btn-secondary"
                disabled={loadingMore}
                onClick={() => void loadTab(activeTab, true, nextCursor)}
              >
                {loadingMore ? '...' : t(locale, 'vault.loadMore')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Parcel Items Detail Modal (On-Demand Readonly Snapshot + 3D Inspect) */}
      {parcelDetail && (
        <div className="lp-modal-backdrop" onClick={() => setParcelDetail(null)}>
          <div className="lp-fairness-modal" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3 className="mono">{parcelDetail.parcel_ref}</h3>
                <span className="lp-muted mono">
                  {parcelDetail.zone_code} ({parcelDetail.postal_code}) · {paymentLabel(parcelDetail)}
                  {parcelDetail.tracking_no ? ` · ${parcelDetail.carrier_code} ${parcelDetail.tracking_no}` : ''}
                </span>
              </div>
              <button type="button" className="lp-icon-btn" onClick={() => setParcelDetail(null)}>
                ✕
              </button>
            </div>
            {parcelLoading ? (
              <div className="lp-empty-box">Loading...</div>
            ) : (
              <div className="lp-hist-items-grid">
                {parcelItems.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className="lp-hist-item-card"
                    onClick={() => setInspectParcelItem(it)}
                  >
                    <div className="lp-hist-item-art">
                      <SlabCardView
                        frontImageUrl={resolveMediaUrl(it.front_image_url || it.item_snapshot_json?.front_image_url)}
                        renderMode={it.item_snapshot_json?.card_render_mode || 'DIRECT_PHOTO'}
                        gradeEntity={it.item_snapshot_json?.grade_entity}
                        gradeScore={it.item_snapshot_json?.grade_score}
                        gradeLabel={it.item_snapshot_json?.grade_label}
                        title={it.sku_name}
                        size="grid"
                        allowFlip={false}
                      />
                    </div>
                    <div className="lp-hist-item-meta">
                      <span className="lp-micro-tag">{it.supply_status}</span>
                      <div className="lp-hist-item-name">{it.sku_name}</div>
                      <strong className="num">
                        FMV {formatMinorAmount(it.frozen_fmv_minor, decimals, symbol, it.currency || currency)}
                      </strong>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Readonly 3D Inspector for Parcel Item */}
      {inspectParcelItem && (
        <div className="lp-modal-backdrop" onClick={() => setInspectParcelItem(null)}>
          <div className="lp-inspect-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>{inspectParcelItem.sku_name}</h3>
                <span className="lp-muted mono">{inspectParcelItem.sku_code} · {inspectParcelItem.supply_status}</span>
              </div>
              <button type="button" className="lp-icon-btn" onClick={() => setInspectParcelItem(null)}>
                ✕
              </button>
            </div>
            <div className="lp-inspect-stage">
              <SlabCardView
                frontImageUrl={resolveMediaUrl(inspectParcelItem.front_image_url || inspectParcelItem.item_snapshot_json?.front_image_url)}
                backImageUrl={resolveMediaUrl(inspectParcelItem.item_snapshot_json?.back_image_url) || undefined}
                renderMode={inspectParcelItem.item_snapshot_json?.card_render_mode || 'DIRECT_PHOTO'}
                gradeEntity={inspectParcelItem.item_snapshot_json?.grade_entity}
                gradeScore={inspectParcelItem.item_snapshot_json?.grade_score}
                gradeLabel={inspectParcelItem.item_snapshot_json?.grade_label}
                title={inspectParcelItem.sku_name}
                size="inspector"
                allowFlip={Boolean(inspectParcelItem.item_snapshot_json?.back_image_url)}
              />
            </div>
          </div>
        </div>
      )}

      <ShortageChoiceModal
        parcelId={shortageParcelId}
        onClose={() => setShortageParcelId(null)}
        onResolved={(res) => {
          setShortageParcelId(null);
          setCashoutNotice(t(locale, 'shipping.shortageResolvedNotice', { choice: res.payable.choice }));
          void loadTab('shipping', false);
        }}
      />

      {/* Sellback Order Items Modal (Paginated for 100+ items, strictly readonly) */}
      {detailOrder && (
        <div className="lp-modal-backdrop" onClick={() => setDetailOrder(null)}>
          <div className="lp-fairness-modal" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>{t(locale, 'orders.sellbackDetailTitle')}</h3>
                <span className="lp-muted mono">
                  {detailOrder.order_no} · {detailOrder.item_count} {t(locale, 'orders.itemsUnit')} ·{' '}
                  +{formatMinorAmount(detailOrder.total_credit_minor, decimals, symbol, detailOrder.currency || currency)}
                </span>
              </div>
              <button type="button" className="lp-icon-btn" onClick={() => setDetailOrder(null)}>
                ✕
              </button>
            </div>
            <p className="lp-muted" style={{ marginTop: 0, fontSize: '0.84rem' }}>
              {t(locale, 'orders.readonlyHistoryHint')}
            </p>
            <div className="lp-hist-items-grid">
              {detailItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className="lp-hist-item-card"
                  onClick={() => setInspectHistItem(it)}
                >
                  <div className="lp-vault-card-badges">
                    <span className={`lp-tier-pill is-tier-${resolveTierRank(it.tier_code)}`}>
                      {it.tier_code}
                    </span>
                    <span className="lp-micro-tag">{resolveIpLabel(it.ip_code)}</span>
                  </div>
                  <div className="lp-hist-item-art">
                    <SlabCardView
                      frontImageUrl={it.item_snapshot.front_image_url}
                      renderMode={it.item_snapshot.card_render_mode}
                      gradeEntity={it.item_snapshot.grade_entity}
                      gradeScore={it.item_snapshot.grade_score}
                      gradeLabel={it.item_snapshot.grade_label}
                      title={it.sku_name}
                      size="grid"
                      allowFlip={false}
                    />
                  </div>
                  <div className="lp-hist-item-name">{it.sku_name}</div>
                  <div className="lp-hist-item-credit num is-accent">
                    +{formatMinorAmount(it.credit_minor, decimals, symbol, it.currency || currency)}
                  </div>
                </button>
              ))}
            </div>
            {detailHasMore && (
              <div style={{ textAlign: 'center', marginTop: 14 }}>
                <button
                  type="button"
                  className="lp-btn lp-btn-secondary"
                  disabled={detailLoading}
                  onClick={() => void openSellbackDetail(detailOrder, true, detailCursor)}
                >
                  {detailLoading ? '...' : t(locale, 'vault.loadMore')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Readonly 3D History Card Inspector (NO disposition buttons!) */}
      {inspectHistItem && (
        <div className="lp-modal-backdrop" style={{ zIndex: 90 }} onClick={() => setInspectHistItem(null)}>
          <div className="lp-inspect-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>{inspectHistItem.sku_name}</h3>
                <span className="lp-muted mono">{inspectHistItem.item_no} · {t(locale, 'orders.readonlyBadge')}</span>
              </div>
              <button type="button" className="lp-icon-btn" onClick={() => setInspectHistItem(null)}>
                ✕
              </button>
            </div>
            <div className={`lp-inspect-stage${inspectHistItem.item_snapshot.card_render_mode === 'DIRECT_PHOTO' ? ' is-raw-natural' : ''}`}>
              <SlabCardView
                frontImageUrl={inspectHistItem.item_snapshot.front_image_url}
                backImageUrl={inspectHistItem.item_snapshot.back_image_url || undefined}
                renderMode={inspectHistItem.item_snapshot.card_render_mode}
                gradeEntity={inspectHistItem.item_snapshot.grade_entity}
                gradeScore={inspectHistItem.item_snapshot.grade_score}
                gradeLabel={inspectHistItem.item_snapshot.grade_label}
                title={inspectHistItem.sku_name}
                size="inspector"
                allowFlip={Boolean(inspectHistItem.item_snapshot.back_image_url)}
              />
            </div>
          </div>
        </div>
      )}

      {/* S4 Cashout Order Detail & Change-Dest Modal */}
      {cashoutDetail && (
        <div className="lp-modal-backdrop" onClick={() => setCashoutDetail(null)}>
          <div className="lp-fairness-modal" style={{ maxWidth: 780 }} onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>
                  {t(locale, 'cashout.detailTitle')} · <span className="mono">{cashoutDetail.order_no}</span>
                </h3>
                <span className="lp-muted mono">
                  {cashoutDetail.status} · {cashoutDetail.approval_tier} ·{' '}
                  {formatMinorAmount(cashoutDetail.total_net_minor, decimals, symbol, cashoutDetail.currency || currency)}
                </span>
              </div>
              <button type="button" className="lp-icon-btn" onClick={() => setCashoutDetail(null)}>
                ✕
              </button>
            </div>

            <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
              <strong>{t(locale, 'cashout.legsBreakdownTitle', { count: String(cashoutDetail.legs?.length ?? 0) })}</strong>
              {(cashoutDetail.legs ?? []).map((leg) => {
                const eligibleAccs = filterEligibleChangeDestAccounts(leg, cashoutAccounts);
                return (
                  <div key={leg.id} className="lp-card" style={{ padding: '10px 12px', fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <div>
                        <strong>
                          Leg #{leg.leg_seq} · {leg.masked_label}
                        </strong>{' '}
                        <span className="lp-micro-tag">{leg.channel_code}</span>{' '}
                        <span className={leg.status === 'COMPLETED' ? 'lp-pill-ok' : 'lp-pill-muted'}>
                          {leg.status}
                        </span>
                      </div>
                      <strong className="num">
                        {formatWireAmount(leg.rail, leg.wire_currency, leg.wire_amount_minor, decimals, symbol)}
                      </strong>
                    </div>
                    {leg.last_failure_reason && (
                      <div className="lp-muted" style={{ color: '#f87171', marginTop: 4, fontSize: 12 }}>
                        {leg.last_failure_reason}
                      </div>
                    )}
                    {leg.status === 'FAILED_CONFIRMED' && (
                      <div style={{ marginTop: 8 }}>
                        {changeDestLeg?.id === leg.id ? (
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <LpSelect
                              value={changeDestAccountId}
                              onChange={(e) => setChangeDestAccountId(e.target.value)}
                            >
                              <option value="">{t(locale, 'cashout.selectNewAccount')}</option>
                              {eligibleAccs.map((a) => (
                                <option key={a.id} value={a.id}>
                                  [{a.rail}] {a.masked_label} ({a.channel_code})
                                </option>
                              ))}
                            </LpSelect>
                            <button
                              type="button"
                              className="lp-btn lp-btn-primary lp-btn-sm"
                              disabled={!changeDestAccountId || cashoutBusy}
                              onClick={() => void handleConfirmChangeDest()}
                            >
                              {t(locale, 'cashout.confirmChangeDestBtn')}
                            </button>
                            <button
                              type="button"
                              className="lp-btn lp-btn-secondary lp-btn-sm"
                              onClick={() => setChangeDestLeg(null)}
                            >
                              {t(locale, 'vault.cancelBtn')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="lp-btn lp-btn-secondary lp-btn-sm"
                            onClick={() => {
                              setChangeDestLeg(leg);
                              setChangeDestAccountId(eligibleAccs[0]?.id ?? '');
                            }}
                          >
                            {t(locale, 'cashout.changeDestBtn')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              <strong style={{ marginTop: 6 }}>
                {t(locale, 'cashout.orderItemsTitle', { count: String(cashoutDetail.items?.length ?? 0) })}
              </strong>
              <div style={{ display: 'grid', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                {(cashoutDetail.items ?? []).map((it) => (
                  <div
                    key={it.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 10px',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 8,
                      fontSize: 13,
                    }}
                  >
                    <div>
                      <strong>{it.sku_name}</strong>{' '}
                      <span className="lp-muted mono" style={{ fontSize: 11 }}>
                        {it.vault_item_no} · {it.tier_code}
                      </span>
                    </div>
                    <strong className="num">
                      {formatMinorAmount(it.cashout_gross_minor, decimals, symbol, it.currency || currency)}
                    </strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <FairnessModal
        open={Boolean(verifyOrderNo)}
        initialOrderNo={verifyOrderNo ?? undefined}
        onClose={() => setVerifyOrderNo(null)}
      />
    </div>
  );
}

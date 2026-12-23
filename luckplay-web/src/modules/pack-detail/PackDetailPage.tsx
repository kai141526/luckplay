import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ApiError,
  formatMinorAmount,
  generateNonce,
  webApi,
  type PublicPackDetail,
  type PublicPoolItem,
  type VaultItemDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { PackCoverView, SlabCardView } from '../../shared/renderKit';
import { FairnessModal } from '../fairness/FairnessModal';
import {
  computeTotalDrawPriceMinor,
  formatWeightPercent,
  resolveTierRank,
  resolveTicketInPool,
  TOTAL_WEIGHT_SCALE,
} from '../fairness/verify';
import { RevealStageModal } from '../reveal-stage/RevealStageModal';

export function PackDetailPage() {
  const { packId = '' } = useParams();
  const navigate = useNavigate();
  const { bootstrap, locale, user, wallet, openAuthModal, refreshWalletAndTopups } = useApp();

  const [detail, setDetail] = useState<PublicPackDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quantity, setQuantity] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [drawing, setDrawing] = useState(false);
  const [actionAlert, setActionAlert] = useState<{ kind: 'warn' | 'err'; text: string; showRefresh?: boolean; showTopup?: boolean } | null>(null);

  const [inspectItem, setInspectItem] = useState<PublicPoolItem | null>(null);
  const [fairnessOpen, setFairnessOpen] = useState(false);
  const [fairnessDrawId, setFairnessDrawId] = useState<string | null>(null);

  const [revealState, setRevealState] = useState<{
    open: boolean;
    items: VaultItemDTO[];
    drawId: string | null;
    orderNo: string | null;
    isDemo: boolean;
  }>({ open: false, items: [], drawId: null, orderNo: null, isDemo: false });

  const loadDetail = useCallback(async () => {
    if (!packId) return;
    setLoading(true);
    setError(null);
    setActionAlert(null);
    try {
      const res = await webApi.getPublicPack(packId);
      setDetail(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [packId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';

  const totalCostMinor = useMemo(() => {
    if (!detail) return 0;
    return computeTotalDrawPriceMinor(detail.pack.local_price_minor, quantity);
  }, [detail, quantity]);

  const sortedTiers = useMemo(() => {
    if (!detail) return [];
    return [...(detail.pack.tiers ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  }, [detail]);

  const sortedPoolItems = useMemo(() => {
    if (!detail) return [];
    return [...detail.items].sort((a, b) => {
      const ra = resolveTierRank(a.tier_code);
      const rb = resolveTierRank(b.tier_code);
      if (ra !== rb) return rb - ra;
      return b.fmv_minor - a.fmv_minor;
    });
  }, [detail]);

  // Client-only Demo simulation (no login required, ZERO charge, ZERO DB write)
  function handleDemoDraw() {
    if (!detail || detail.items.length === 0) return;
    setActionAlert(null);
    const orderedByTicket = [...detail.items].sort((a, b) => a.ticket_start - b.ticket_start);
    const simulated: VaultItemDTO[] = [];
    for (let i = 0; i < quantity; i++) {
      const randTicket = Math.floor(Math.random() * TOTAL_WEIGHT_SCALE) + 1;
      const hit = resolveTicketInPool(
        orderedByTicket.map((x) => ({
          ...x,
          sku_id: x.sku.id,
          sku_code: x.sku.sku_code,
          sku_name: x.sku.display_name,
        })),
        randTicket,
      ) ?? orderedByTicket[0];
      simulated.push({
        id: `demo-${Date.now()}-${i}`,
        item_no: `DEMO-${i + 1}`,
        site_code: detail.pack.site_code,
        sku_id: hit.sku.id,
        sku_code: hit.sku.sku_code,
        sku_name: hit.sku.display_name,
        ip_code: hit.sku.ip_code,
        sku_type: hit.sku.sku_type,
        source_draw_id: 'demo',
        source_pool_version_id: 'demo',
        tier_code: hit.tier_code,
        ticket_no: randTicket,
        draw_nonce: i,
        supply_source: 'IN_VAULT',
        status: 'KEPT',
        origin_lineage: 'PAID',
        release_unlocked: true,
        ship_deadline_at: new Date().toISOString(),
        ship_expired: false,
        currency: detail.pack.currency,
        frozen_fmv_minor: hit.fmv_minor,
        compiled_max_cash_minor: Math.floor((hit.fmv_minor * 900) / 1000),
        compiled_max_credit_minor: Math.floor((hit.fmv_minor * 930) / 1000),
        snapshot: {
          delivery_mode: hit.sku.delivery_mode,
          card_render_mode: hit.sku.card_render_mode,
          front_image_url: hit.sku.front_image_url,
          back_image_url: hit.sku.back_image_url,
          shipping_billing_mode: 'SLOT_BOX',
          slot_units: hit.sku.sku_type === 'GRADED_CARD' ? 5 : 1,
          print_lang: hit.sku.print_lang,
          set_code: hit.sku.set_code,
          card_no: hit.sku.card_no,
          grade_entity: hit.sku.grade_entity,
          grade_score: hit.sku.grade_score,
          grade_label: hit.sku.grade_label,
          attributes: hit.sku.attributes_json,
        },
        created_at: new Date().toISOString(),
      });
    }
    setRevealState({ open: true, items: simulated, drawId: null, orderNo: null, isDemo: true });
  }

  // Real paid draw — strictly triggered ONLY by the price-labeled CTA button
  async function handlePaidDraw() {
    if (!detail || drawing) return;
    if (!user) {
      openAuthModal();
      return;
    }
    setActionAlert(null);
    if (wallet && wallet.playable_balance_minor < totalCostMinor) {
      setActionAlert({
        kind: 'warn',
        text: t(locale, 'pack.insufficientBalance'),
        showTopup: true,
      });
      return;
    }
    setDrawing(true);
    try {
      const idemKey = `draw-${detail.pack.id}-${generateNonce()}`;
      const receipt = await webApi.drawPack(
        detail.pack.id,
        {
          expected_pool_version: detail.pack.active_version_no,
          expected_unit_price_minor: detail.pack.local_price_minor,
          quantity,
        },
        idemKey,
      );
      void refreshWalletAndTopups().catch(() => {});
      setRevealState({
        open: true,
        items: receipt.items,
        drawId: receipt.order.id,
        orderNo: receipt.order.order_no,
        isDemo: false,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 402 || err.code === 'INSUFFICIENT_BALANCE') {
          setActionAlert({ kind: 'warn', text: t(locale, 'pack.insufficientBalance'), showTopup: true });
        } else if (err.code === 'FREE_LOCKED_NO_MIX') {
          setActionAlert({ kind: 'warn', text: t(locale, 'pack.freeLockedNoMix'), showTopup: true });
        } else if (
          err.status === 409 &&
          (err.code === 'PRICE_CHANGED' ||
            err.code === 'POOL_VERSION_MISMATCH' ||
            err.code === 'POOL_HALTED' ||
            err.code === 'POOL_OUT_OF_STOCK')
        ) {
          setActionAlert({
            kind: 'warn',
            text: t(locale, 'pack.versionOrPriceChanged'),
            showRefresh: true,
          });
        } else if (err.status === 503 || err.code === 'SOLVENCY_GUARD_HOLD') {
          setActionAlert({ kind: 'err', text: t(locale, 'pack.solvencyHold') });
        } else {
          setActionAlert({ kind: 'err', text: err.message });
        }
      } else {
        setActionAlert({ kind: 'err', text: String(err) });
      }
    } finally {
      setDrawing(false);
    }
  }

  if (loading) {
    return <div className="lp-empty-box">{t(locale, 'common.loading')}</div>;
  }

  if (error || !detail) {
    return (
      <div className="lp-empty-box">
        <p>{error || t(locale, 'pack.notFound')}</p>
        <Link to="/packs" className="lp-btn lp-btn-secondary">
          ← {t(locale, 'pack.backToLobby')}
        </Link>
      </div>
    );
  }

  const { pack } = detail;

  return (
    <div className="lp-pack-detail-page">
      <div className="lp-breadcrumb-row">
        <Link to="/packs" className="lp-back-link">
          ← {t(locale, 'pack.backToLobby')}
        </Link>
        <button
          type="button"
          className="lp-btn lp-btn-ghost"
          onClick={() => {
            setFairnessDrawId(null);
            setFairnessOpen(true);
          }}
        >
          {t(locale, 'fairness.openBtn')}
        </button>
      </div>

      <div className="lp-pack-detail-grid">
        {/* Left: Non-clickable pack showcase + explicit price-labeled CTA */}
        <section className="lp-pack-buy-panel">
          <div className="lp-pack-showcase">
            {pack.tag_label && <span className="lp-pack-tag">{pack.tag_label}</span>}
            <span className="lp-pack-ip-badge">{pack.ip_code}</span>
            <PackCoverView
              config={{
                templateCode: pack.template_code,
                customMediaUrl: pack.cover_image_url || undefined,
                title: pack.display_name,
                showTitleOnCover: pack.cover_config_json?.showTitleOnCover ?? true,
                layers: pack.cover_config_json?.layers ?? [],
              }}
            />
          </div>

          <div className="lp-pack-buy-info">
            <h1>{pack.display_name}</h1>
            <div className="lp-pack-meta-line">
              <span className="lp-chip">{pack.ip_code}</span>
              <span className="lp-chip">v{pack.active_version_no}</span>
              <span className="lp-chip mono">Pool {pack.pool_hash.slice(0, 10)}…</span>
            </div>

            <div className="lp-qty-row" role="group" aria-label="Draw quantity">
              {([1, 2, 3, 4, 5] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  className={`lp-qty-btn${quantity === q ? ' is-active' : ''}`}
                  disabled={drawing}
                  onClick={() => setQuantity(q)}
                >
                  {q}x
                </button>
              ))}
            </div>

            {actionAlert && (
              <div className={`lp-banner ${actionAlert.kind === 'warn' ? 'is-warn' : 'is-err'}`}>
                <span>{actionAlert.text}</span>
                <div className="lp-banner-actions">
                  {actionAlert.showRefresh && (
                    <button
                      type="button"
                      className="lp-btn lp-btn-secondary"
                      onClick={() => void loadDetail()}
                    >
                      {t(locale, 'pack.refreshPrice')}
                    </button>
                  )}
                  {actionAlert.showTopup && (
                    <button
                      type="button"
                      className="lp-btn lp-btn-primary"
                      onClick={() => navigate('/cashier')}
                    >
                      {t(locale, 'nav.topUp')}
                    </button>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              className="lp-btn lp-btn-primary lp-btn-lg lp-cta-full"
              disabled={drawing}
              onClick={() => void handlePaidDraw()}
            >
              {drawing
                ? t(locale, 'pack.drawing')
                : `${t(locale, 'pack.openPackBtn')} (${quantity}x) · ${formatMinorAmount(
                    totalCostMinor,
                    decimals,
                    symbol,
                    pack.currency,
                  )}`}
            </button>

            <button
              type="button"
              className="lp-btn lp-btn-secondary lp-cta-full"
              disabled={drawing}
              onClick={handleDemoDraw}
            >
              {t(locale, 'pack.demoTryBtn')} ({quantity}x)
            </button>
            <p className="lp-muted lp-small-note">{t(locale, 'pack.demoDisclaimer')}</p>
          </div>
        </section>

        {/* Right: Tier Summary + Exact 1e8 Pool Odds */}
        <section className="lp-pool-panel">
          <div className="lp-panel-head">
            <h2>{t(locale, 'pack.oddsTitle')}</h2>
            <span className="lp-muted num">
              {detail.items.length} {t(locale, 'pack.itemsCount')} · 100,000,000 {t(locale, 'pack.ticketsScale')}
            </span>
          </div>

          <div className="lp-tier-bar-list">
            {sortedTiers.map((tr) => {
              const rank = resolveTierRank(tr.tier_code);
              return (
                <div key={tr.tier_code} className={`lp-tier-stat is-tier-${rank}`}>
                  <span className="lp-tier-stat-name">{tr.label || tr.tier_code}</span>
                  <strong className="num">{formatWeightPercent(tr.weight)}</strong>
                  <span className="lp-muted num">
                    {tr.item_count} {t(locale, 'pack.cardsUnit')}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="lp-pool-cards-grid">
            {sortedPoolItems.map((it) => {
              const rank = resolveTierRank(it.tier_code);
              const attrs = (it.sku.attributes_json ?? {}) as Record<string, unknown>;
              const pkgUnit = typeof attrs.package_unit === 'string' ? attrs.package_unit : '';
              const containedQty = typeof attrs.contained_qty === 'number' ? attrs.contained_qty : 0;

              return (
                <button
                  key={`${it.sku.id}-${it.ticket_start}`}
                  type="button"
                  className={`lp-pool-item-card is-tier-${rank}`}
                  onClick={() => setInspectItem(it)}
                >
                  <div className="lp-pool-item-top">
                    <span className={`lp-tier-pill is-tier-${rank}`}>{it.tier_code}</span>
                    <span className="lp-odds-pill num">{formatWeightPercent(it.weight)}</span>
                  </div>
                  <div className="lp-pool-item-art">
                    <SlabCardView
                      frontImageUrl={it.sku.front_image_url}
                      backImageUrl={it.sku.back_image_url || undefined}
                      renderMode={it.sku.card_render_mode}
                      gradeEntity={it.sku.grade_entity}
                      gradeScore={it.sku.grade_score}
                      gradeLabel={it.sku.grade_label}
                      title={it.sku.display_name}
                      size="grid"
                      allowFlip={false}
                    />
                  </div>
                  <div className="lp-pool-item-info">
                    <div className="lp-pool-item-name">{it.sku.display_name}</div>
                    <div className="lp-pool-item-fmv num">
                      FMV {formatMinorAmount(it.fmv_minor, decimals, symbol, it.fmv_currency)}
                    </div>
                    <div className="lp-pool-item-tags">
                      <span className="lp-micro-tag">{t(locale, `skuType.${it.sku.sku_type}`)}</span>
                      {it.sku.sku_type === 'RAW_CARD' && (
                        <span className="lp-micro-tag">{t(locale, 'pack.rawConditionNote')}</span>
                      )}
                      {it.sku.delivery_mode === 'RANDOM' && (
                        <span className="lp-micro-tag">{t(locale, 'pack.randomShort')}</span>
                      )}
                      {containedQty > 0 && (
                        <span className="lp-micro-tag">
                          {containedQty} {pkgUnit || t(locale, 'pack.unitsShort')}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Single-Card 3D Inspector Modal (raw card natural aspect centered, no crop; hides flip when back_image_url empty) */}
      {inspectItem && (
        <div className="lp-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setInspectItem(null)}>
          <div className="lp-inspect-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>{inspectItem.sku.display_name}</h3>
                <p className="lp-muted">
                  {inspectItem.tier_code} · {formatWeightPercent(inspectItem.weight)} · #
                  {inspectItem.ticket_start.toLocaleString()}–{inspectItem.ticket_end.toLocaleString()}
                </p>
              </div>
              <button type="button" className="lp-icon-btn" onClick={() => setInspectItem(null)} aria-label="Close">
                ✕
              </button>
            </div>

            <div className={`lp-inspect-stage${inspectItem.sku.sku_type === 'RAW_CARD' ? ' is-raw-natural' : ''}`}>
              <SlabCardView
                frontImageUrl={inspectItem.sku.front_image_url}
                backImageUrl={inspectItem.sku.back_image_url || undefined}
                renderMode={inspectItem.sku.card_render_mode}
                gradeEntity={inspectItem.sku.grade_entity}
                gradeScore={inspectItem.sku.grade_score}
                gradeLabel={inspectItem.sku.grade_label}
                title={inspectItem.sku.display_name}
                series={inspectItem.sku.set_code}
                printing={inspectItem.sku.print_lang}
                size="inspector"
                allowFlip={Boolean(inspectItem.sku.back_image_url)}
              />
            </div>

            <div className="lp-inspect-meta">
              <div className="lp-spotlight-fmv num">
                FMV {formatMinorAmount(inspectItem.fmv_minor, decimals, symbol, inspectItem.fmv_currency)}
              </div>
              <div className="lp-spotlight-meta">
                <span className="lp-chip">{t(locale, `skuType.${inspectItem.sku.sku_type}`)}</span>
                {inspectItem.sku.grade_entity && (
                  <span className="lp-chip">
                    {inspectItem.sku.grade_entity}{' '}
                    {inspectItem.sku.grade_score ? (inspectItem.sku.grade_score / 10).toFixed(inspectItem.sku.grade_score % 10 === 0 ? 0 : 1) : ''}
                  </span>
                )}
                {inspectItem.sku.sku_type === 'RAW_CARD' && (
                  <span className="lp-chip">{t(locale, 'pack.rawConditionNote')}</span>
                )}
                {inspectItem.sku.delivery_mode === 'RANDOM' && (
                  <span className="lp-chip">{t(locale, 'pack.randomDisclaimer')}</span>
                )}
                {!inspectItem.sku.back_image_url && (
                  <span className="lp-muted">{t(locale, 'pack.frontOnlyNote')}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <RevealStageModal
        open={revealState.open}
        pack={pack}
        items={revealState.items}
        drawId={revealState.drawId}
        orderNo={revealState.orderNo}
        isDemo={revealState.isDemo}
        currency={pack.currency}
        displaySymbol={symbol}
        displayDecimals={decimals}
        onClose={() => setRevealState((prev) => ({ ...prev, open: false }))}
        onOpenFairness={(dId) => {
          setRevealState((prev) => ({ ...prev, open: false }));
          setFairnessDrawId(dId);
          setFairnessOpen(true);
        }}
        onDrawAgain={() => {
          const wasDemo = revealState.isDemo;
          setRevealState((prev) => ({ ...prev, open: false }));
          if (wasDemo) {
            handleDemoDraw();
          } else {
            void handlePaidDraw();
          }
        }}
      />

      <FairnessModal
        open={fairnessOpen}
        initialDrawId={fairnessDrawId}
        onClose={() => setFairnessOpen(false)}
      />
    </div>
  );
}

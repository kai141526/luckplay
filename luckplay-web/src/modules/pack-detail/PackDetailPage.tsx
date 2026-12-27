import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ApiError,
  formatMinorAmount,
  generateNonce,
  getSessionSignKey,
  webApi,
  type PublicPackDetail,
  type PublicPoolItem,
  type VaultItemDTO,
} from '../../app/api';
import {
  buildUserCacheScope,
  buildVaultFilterKey,
  getPackDetailCache,
  invalidateAfterDraw,
  isCacheStale,
  PACK_DETAIL_STALE_MS,
  setPackDetailCache,
  setVaultCache,
} from '../../app/dataCache';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { isAuthRequiredError, notifyFriendlyError, toFriendlyErrorMessage } from '../../shared/errorHandler';
import { appMessage } from '../../shared/message';
import { PackDetailSkeleton } from '../../shared/PageSkeletons';
import { PackCoverView, SlabCardView } from '../../shared/renderKit';
import { CardInspectModal, type CardInspectTag } from '../../shared/CardInspectModal';
import { FairnessModal } from '../fairness/FairnessModal';
import {
  computeTotalDrawPriceMinor,
  formatWeightPercent,
  resolveTierRank,
  resolveTicketInPool,
  TOTAL_WEIGHT_SCALE,
} from '../fairness/verify';
import { RevealStageModal } from '../reveal-stage/RevealStageModal';
import { unlockAudio } from '../reveal-stage/audio';

export function PackDetailPage() {
  const { packId = '' } = useParams();
  const navigate = useNavigate();
  const { bootstrap, locale, user, wallet, accountEpoch, openAuthModal, refreshWalletAndTopups, refreshVaultCount, resolveIpLabel } = useApp();

  const siteCode = bootstrap?.site_code;
  const initialCache = packId ? getPackDetailCache(siteCode, packId) : undefined;

  const [detail, setDetail] = useState<PublicPackDetail | null>(() => initialCache?.data ?? null);
  const [loading, setLoading] = useState(!initialCache);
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

  const loadDetail = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!packId) return;
      const silent = Boolean(opts?.silent);
      if (!silent) {
        setLoading(true);
        setError(null);
        setActionAlert(null);
      }
      try {
        const res = await webApi.getPublicPack(packId);
        setDetail(res);
        setError(null);
        setPackDetailCache(siteCode, packId, res);
      } catch (err) {
        if (!silent) {
          setError(toFriendlyErrorMessage(err, locale));
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [packId, siteCode, locale],
  );

  useEffect(() => {
    if (!packId) return;
    const cached = getPackDetailCache(siteCode, packId);
    if (cached) {
      setDetail(cached.data);
      setLoading(false);
      setError(null);
      if (isCacheStale(cached, PACK_DETAIL_STALE_MS)) {
        void loadDetail({ silent: true });
      }
    } else {
      setDetail(null);
      void loadDetail({ silent: false });
    }
  }, [packId, siteCode, loadDetail]);

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';

  const totalCostMinor = useMemo(() => {
    if (!detail) return 0;
    return computeTotalDrawPriceMinor(detail.pack.local_price_minor, quantity);
  }, [detail, quantity]);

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
    unlockAudio();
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
      appMessage.info(t(locale, 'msg.loginToContinue'));
      openAuthModal();
      return;
    }
    if (!getSessionSignKey()) {
      appMessage.warning(t(locale, 'msg.authRequired'));
      openAuthModal();
      return;
    }
    unlockAudio();
    setActionAlert(null);
    if (wallet && wallet.playable_balance_minor < totalCostMinor) {
      const msg = t(locale, 'pack.insufficientBalance');
      appMessage.warning(msg);
      setActionAlert({
        kind: 'warn',
        text: msg,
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
      invalidateAfterDraw(detail.pack.id);
      void refreshWalletAndTopups().catch(() => {});
      void refreshVaultCount().catch(() => {});
      // Silently pre-warm the player's default Vault view so navigating to Vault right after draw shows new cards immediately with zero flicker
      const userScope = buildUserCacheScope(accountEpoch, user.id, siteCode);
      const defaultVaultKey = buildVaultFilterKey({ status: 'KEPT', sort: 'newest' });
      void webApi
        .listVaultItems({ status: 'KEPT', sort: 'newest', limit: 24 })
        .then((vRes) => {
          setVaultCache(userScope, defaultVaultKey, {
            items: vRes.items ?? [],
            summary: vRes.summary ?? null,
            nextCursor: vRes.next_cursor ?? '',
            hasMore: Boolean(vRes.has_more),
          });
        })
        .catch(() => {});
      setRevealState({
        open: true,
        items: receipt.items,
        drawId: receipt.order.id,
        orderNo: receipt.order.order_no,
        isDemo: false,
      });
    } catch (err) {
      if (isAuthRequiredError(err)) {
        // Global auth interceptor already clears ghost session, pops friendly warning, and opens Login Modal
        return;
      }
      if (err instanceof ApiError) {
        if (err.status === 402 || err.code === 'INSUFFICIENT_BALANCE') {
          const msg = t(locale, 'pack.insufficientBalance');
          appMessage.warning(msg);
          setActionAlert({ kind: 'warn', text: msg, showTopup: true });
        } else if (err.code === 'FREE_LOCKED_NO_MIX') {
          const msg = t(locale, 'pack.freeLockedNoMix');
          appMessage.warning(msg);
          setActionAlert({ kind: 'warn', text: msg, showTopup: true });
        } else if (
          err.status === 409 &&
          (err.code === 'PRICE_CHANGED' ||
            err.code === 'POOL_VERSION_MISMATCH' ||
            err.code === 'POOL_HALTED' ||
            err.code === 'POOL_OUT_OF_STOCK')
        ) {
          const msg = t(locale, 'pack.versionOrPriceChanged');
          appMessage.warning(msg);
          setActionAlert({
            kind: 'warn',
            text: msg,
            showRefresh: true,
          });
        } else if (err.status === 503 || err.code === 'SOLVENCY_GUARD_HOLD') {
          const msg = t(locale, 'pack.solvencyHold');
          appMessage.error(msg);
          setActionAlert({ kind: 'err', text: msg });
        } else {
          const msg = notifyFriendlyError(err, locale);
          if (msg) setActionAlert({ kind: 'err', text: msg });
        }
      } else {
        const msg = notifyFriendlyError(err, locale);
        if (msg) setActionAlert({ kind: 'err', text: msg });
      }
    } finally {
      setDrawing(false);
    }
  }

  if (loading && !detail) {
    return <PackDetailSkeleton />;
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
  const isZh = locale === 'zh-Hans' || locale === 'zh-Hant';
  const fanIndices = Array.from({ length: quantity }, (_, i) => i);
  const fanMid = (quantity - 1) / 2;

  const packCoverConfig = {
    templateCode: pack.template_code,
    customMediaUrl: pack.cover_image_url || undefined,
    title: pack.display_name,
    showTitleOnCover: pack.cover_config_json?.showTitleOnCover ?? true,
    layers: pack.cover_config_json?.layers ?? [],
  };

  function rankToTierKey(rank: 0 | 1 | 2 | 3): 'base' | 'rare' | 'epic' | 'chase' {
    if (rank === 3) return 'chase';
    if (rank === 2) return 'epic';
    if (rank === 1) return 'rare';
    return 'base';
  }

  return (
    <div className="lp-pack-detail-page">
      {/* 1. TOP: Reference Cinema Stage (Fanned 1x-5x Non-Clickable Foil Stack + Controls) */}
      <section className="lp-cinema-stage">
        <div className="lp-stage-header">
          <Link to="/packs" className="lp-stage-back">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span>{t(locale, 'pack.backToLobby')}</span>
          </Link>
          <div className="lp-stage-heading">
            <h1>{pack.display_name}</h1>
          </div>
          <div className="lp-stage-top-spacer" aria-hidden="true" />
        </div>

        <div className="lp-stage-meta">
          {pack.tag_label && <span className="lp-stage-tag-pill">{pack.tag_label}</span>}
          <span className="lp-chip">{resolveIpLabel(pack.ip_code)}</span>
          <span className="lp-chip">v{pack.active_version_no}</span>
          <span className="lp-chip mono">Pool {pack.pool_hash.slice(0, 10)}…</span>
        </div>

        <div className="lp-stage-arena">
          <div key={quantity} className={`lp-stage-fan qty-${quantity}`}>
            <div className="lp-stage-fan-row">
              {fanIndices.map((idx) => {
                const off = idx - fanMid;
                const rot = quantity === 1 ? 0 : Number((off * (quantity <= 3 ? 8 : 6.5)).toFixed(1));
                const y = quantity === 1 ? 0 : Math.round(off * off * (quantity <= 3 ? 6 : 4.5));
                const z = 10 - Math.abs(Math.round(off * 2));
                const unitStyle = {
                  '--fan-rot': `${rot}deg`,
                  '--fan-y': `${y}px`,
                  zIndex: z,
                } as CSSProperties;
                return (
                  <div key={idx} className="lp-stage-fan-unit" style={unitStyle}>
                    <div className="lp-stage-fan-float">
                      <PackCoverView
                        config={{
                          ...packCoverConfig,
                          showTitleOnCover: false,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="lp-stage-controls">
          <div className="lp-qty-pill-bar" role="group" aria-label="Draw quantity">
            {([1, 2, 3, 4, 5] as const).map((q) => (
              <button
                key={q}
                type="button"
                className={`lp-qty-chip num${quantity === q ? ' is-active' : ''}`}
                aria-pressed={quantity === q}
                disabled={drawing}
                onClick={() => setQuantity(q)}
              >
                {isZh ? `${q} 包` : `${q}x`}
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
            className="lp-btn lp-btn-primary lp-stage-paid-btn"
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
            className="lp-btn lp-stage-demo-btn"
            disabled={drawing}
            onClick={handleDemoDraw}
          >
            {t(locale, 'pack.demoTryBtn')} ({quantity}x)
          </button>

          <button
            type="button"
            className="lp-stage-fair-btn"
            title={t(locale, 'fairness.openBtn')}
            aria-label={t(locale, 'fairness.openBtn')}
            onClick={() => {
              setFairnessDrawId(null);
              setFairnessOpen(true);
            }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </button>

          <p className="lp-stage-note">{t(locale, 'pack.demoDisclaimer')}</p>
        </div>
      </section>

      {/* 2. BOTTOM: Full-Width 6-Col SKU Vitrine (Per-SKU Exact Odds + Optical Rarity Card Borders; Tier Totals Hidden) */}
      <section className="lp-contents-section">
        <div className="lp-contents-head">
          <div className="lp-contents-title-grp">
            <span className="lp-contents-thumb" aria-hidden="true">
              <PackCoverView config={{ ...packCoverConfig, showTitleOnCover: false }} />
            </span>
            <h2>{t(locale, 'pack.oddsTitle')}</h2>
            <span className="lp-contents-count-pill num">{detail.items.length}</span>
            <span className="lp-muted num" style={{ fontSize: '0.82rem' }}>
              100,000,000 {t(locale, 'pack.ticketsScale')}
            </span>
          </div>
          <button
            type="button"
            className="lp-contents-ticket-btn"
            onClick={() => {
              setFairnessDrawId(null);
              setFairnessOpen(true);
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
            <span>{t(locale, 'fairness.openBtn')}</span>
          </button>
        </div>

        <div className="lp-contents-grid">
          {sortedPoolItems.map((it, idx) => {
            const rank = resolveTierRank(it.tier_code);
            const tierKey = rankToTierKey(rank);
            const tierBadgeText = (it.tier_code || tierKey).trim().toUpperCase();
            const isRawCard = it.sku.card_render_mode === 'DIRECT_PHOTO';
            const orbitId = `lp-rim-${pack.id.slice(0, 6)}-${idx}`;
            const attrs = (it.sku.attributes_json ?? {}) as Record<string, unknown>;
            const pkgUnit = typeof attrs.package_unit === 'string' ? attrs.package_unit : '';
            const containedQty = typeof attrs.contained_qty === 'number' ? attrs.contained_qty : 0;

            return (
              <button
                key={`${it.sku.id}-${it.ticket_start}`}
                type="button"
                className="lp-pool-tile"
                data-tier={tierKey}
                onClick={() => setInspectItem(it)}
              >
                <span className="lp-pool-labels">
                  <span className="lp-tier-chip">{tierBadgeText}</span>
                  <span className="lp-sku-odds-badge num">{formatWeightPercent(it.weight)}</span>
                </span>

                <span className="lp-pool-art-wrap">
                  <span
                    className={`lp-optical-frame${isRawCard ? ' is-raw-card' : ''}`}
                    data-finish={tierKey}
                  >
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
                    <span className="lp-optical-facet" aria-hidden="true" />
                    <svg className="lp-optical-orbit" aria-hidden="true" focusable="false">
                      <defs>
                        <rect id={orbitId} x="0" y="0" width="100%" height="100%" rx="9" ry="9" pathLength={100} />
                      </defs>
                      <g className="lp-optical-beam" strokeLinecap="round" fill="none">
                        <use href={`#${orbitId}`} stroke="var(--lp-ray)" strokeWidth="4" strokeOpacity="0.30" strokeDasharray="15 39 7 39" />
                        <use href={`#${orbitId}`} stroke="var(--lp-ray)" strokeWidth="2.4" strokeOpacity="0.62" strokeDasharray="10 42 5 43" />
                        <use href={`#${orbitId}`} stroke="white" strokeWidth="1.4" strokeOpacity="0.85" strokeDasharray="7 44 3 46" />
                        <use href={`#${orbitId}`} stroke="white" strokeWidth="2.2" strokeDasharray="3 97" />
                      </g>
                    </svg>
                  </span>
                </span>

                <span className="lp-pool-tile-name">{it.sku.display_name}</span>

                <span className="lp-pool-tile-foot">
                  <strong className="lp-pool-tile-fmv num">
                    <small className="lp-fmv-label">FMV</small>
                    {formatMinorAmount(it.fmv_minor, decimals, symbol, it.fmv_currency)}
                  </strong>
                  <span className="lp-sku-ticket-sub mono">
                    #{it.ticket_start.toLocaleString()}–{it.ticket_end.toLocaleString()}
                  </span>
                  <span className="lp-pool-item-tags">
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
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Zero-scrollbar Single-Card 3D Tilt Inspector Modal */}
      {inspectItem && (() => {
        const iRank = resolveTierRank(inspectItem.tier_code);
        const iTier = rankToTierKey(iRank);
        const attrs = inspectItem.sku.attributes_json;
        const yrRaw = attrs && typeof attrs === 'object' ? (attrs.year ?? attrs.release_year) : undefined;
        const yr = yrRaw ? String(yrRaw) : '';
        const tags: CardInspectTag[] = [];
        if (yr) tags.push({ label: yr });
        if (inspectItem.sku.set_code) tags.push({ label: inspectItem.sku.set_code });
        if (inspectItem.sku.grade_entity) {
          const scoreStr = inspectItem.sku.grade_score
            ? (inspectItem.sku.grade_score / 10).toFixed(inspectItem.sku.grade_score % 10 === 0 ? 0 : 1)
            : '';
          tags.push({ label: `${inspectItem.sku.grade_entity}${scoreStr ? ' ' + scoreStr : ''}`, highlight: true });
        } else {
          tags.push({ label: t(locale, `skuType.${inspectItem.sku.sku_type}`) });
        }
        tags.push({ label: formatWeightPercent(inspectItem.weight), highlight: true, mono: true });
        tags.push({
          label: `#${inspectItem.ticket_start.toLocaleString()}–${inspectItem.ticket_end.toLocaleString()}`,
          mono: true,
        });
        return (
          <CardInspectModal
            open
            onClose={() => setInspectItem(null)}
            title={inspectItem.sku.display_name}
            frontImageUrl={inspectItem.sku.front_image_url}
            backImageUrl={inspectItem.sku.back_image_url || undefined}
            renderMode={inspectItem.sku.card_render_mode}
            gradeEntity={inspectItem.sku.grade_entity}
            gradeScore={inspectItem.sku.grade_score}
            gradeLabel={inspectItem.sku.grade_label}
            tierKey={iTier}
            year={yr}
            series={inspectItem.sku.set_code}
            printing={inspectItem.sku.print_lang}
            tags={tags}
            fmvText={formatMinorAmount(inspectItem.fmv_minor, decimals, symbol, inspectItem.fmv_currency)}
            noteText={
              inspectItem.sku.delivery_mode === 'RANDOM'
                ? t(locale, 'pack.randomDisclaimer')
                : inspectItem.sku.sku_type === 'RAW_CARD'
                  ? t(locale, 'pack.rawConditionNote')
                  : undefined
            }
          />
        );
      })()}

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
          if (revealState.isDemo) {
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

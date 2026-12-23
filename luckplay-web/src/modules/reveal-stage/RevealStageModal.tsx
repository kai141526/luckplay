import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  ApiError,
  formatMinorAmount,
  webApi,
  type PublicPackSummary,
  type VaultItemDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { SlabCardView, UnboxStageGL } from '../../shared/renderKit';
import { resolveTierRank } from '../fairness/verify';
import { isAudioMuted, playTearSound, playTierRevealSound, setAudioMuted } from './audio';

export interface RevealStageProps {
  open: boolean;
  pack: PublicPackSummary;
  items: VaultItemDTO[];
  drawId?: string | null;
  orderNo?: string | null;
  isDemo: boolean;
  currency: string;
  displaySymbol: string;
  displayDecimals: number;
  onClose: () => void;
  onOpenFairness?: (drawId: string) => void;
  onDrawAgain?: () => void;
}

const GUARD_MS = 450;

export function RevealStageModal({
  open,
  pack,
  items,
  drawId,
  orderNo,
  isDemo,
  currency,
  displaySymbol,
  displayDecimals,
  onClose,
  onOpenFairness,
  onDrawAgain,
}: RevealStageProps) {
  const { locale, refreshWalletAndTopups } = useApp();
  const navigate = useNavigate();

  // Stage phase: 'unbox' (steps 1-3 WebGL foil tear & flash) -> 'spotlight' (step 4 card-by-card) -> 'summary' (step 5)
  const [phase, setPhase] = useState<'unbox' | 'spotlight' | 'summary'>('unbox');
  const [cardIdx, setCardIdx] = useState(0);
  const [muted, setMuted] = useState(() => isAudioMuted());
  const [guardReady, setGuardReady] = useState(false);
  const [soldIds, setSoldIds] = useState<Record<string, boolean>>({});
  const [sellingBusy, setSellingBusy] = useState<string | null>(null);
  const [sellMsg, setSellMsg] = useState<string | null>(null);
  const [sellErr, setSellErr] = useState<string | null>(null);
  const openedAtRef = useRef(0);

  const reducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const topTierRank = useMemo<0 | 1 | 2 | 3>(() => {
    let best: 0 | 1 | 2 | 3 = 0;
    for (const it of items) {
      const r = resolveTierRank(it.tier_code);
      if (r > best) best = r;
    }
    return best;
  }, [items]);

  const totalFmvMinor = useMemo(
    () => items.reduce((sum, it) => sum + (it.frozen_fmv_minor || 0), 0),
    [items],
  );

  const packConfig = useMemo(
    () => ({
      templateCode: pack.template_code,
      customMediaUrl: pack.cover_image_url || undefined,
      title: pack.display_name,
      showTitleOnCover: pack.cover_config_json?.showTitleOnCover ?? true,
      layers: pack.cover_config_json?.layers ?? [],
    }),
    [pack],
  );

  useEffect(() => {
    if (!open || items.length === 0) return;
    setPhase(reducedMotion ? 'spotlight' : 'unbox');
    setCardIdx(0);
    setGuardReady(false);
    setSoldIds({});
    setSellingBusy(null);
    setSellMsg(null);
    setSellErr(null);
    openedAtRef.current = Date.now();
    if (!reducedMotion) {
      playTearSound();
    } else {
      playTierRevealSound(resolveTierRank(items[0]?.tier_code ?? 'BASE'));
    }
    const timer = window.setTimeout(() => setGuardReady(true), GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [open, items, reducedMotion]);

  const unsoldRealItems = useMemo(
    () => (isDemo ? [] : items.filter((it) => !soldIds[it.id])),
    [isDemo, items, soldIds],
  );
  const unsoldCreditTotal = useMemo(
    () => unsoldRealItems.reduce((acc, it) => acc + it.compiled_max_credit_minor, 0),
    [unsoldRealItems],
  );

  async function handleQuickSellback(targets: VaultItemDTO[], busyTag: string) {
    if (isDemo || targets.length === 0 || sellingBusy) return;
    setSellingBusy(busyTag);
    setSellErr(null);
    setSellMsg(null);
    try {
      const totalCredit = targets.reduce((acc, it) => acc + it.compiled_max_credit_minor, 0);
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      const receipt = await webApi.sellBackItems(
        targets.map((it) => it.id),
        totalCredit,
        `sbk-rev-${Date.now()}-${hex}`,
      );
      setSoldIds((prev) => {
        const next = { ...prev };
        for (const id of receipt.sold_vault_item_ids) next[id] = true;
        return next;
      });
      setSellMsg(
        t(locale, 'vault.sellbackSuccess', {
          count: String(receipt.order.item_count),
          amount: formatMinorAmount(receipt.order.total_credit_minor, displayDecimals, displaySymbol, currency),
          orderNo: receipt.order.order_no,
        }),
      );
      await refreshWalletAndTopups();
    } catch (err) {
      setSellErr(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSellingBusy(null);
    }
  }

  if (!open || items.length === 0) return null;

  const currentItem = items[cardIdx] ?? items[0];
  const currentRank = resolveTierRank(currentItem.tier_code);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    setAudioMuted(next);
  }

  function enterSpotlight() {
    setPhase('spotlight');
    setCardIdx(0);
    setGuardReady(false);
    playTierRevealSound(resolveTierRank(items[0]?.tier_code ?? 'BASE'));
    window.setTimeout(() => setGuardReady(true), GUARD_MS);
  }

  function handleSkip() {
    if (!guardReady) return;
    if (phase === 'unbox') {
      enterSpotlight();
    } else if (phase === 'spotlight') {
      setPhase('summary');
    }
  }

  function handleNextCard() {
    if (!guardReady) return;
    if (cardIdx + 1 < items.length) {
      const nextIdx = cardIdx + 1;
      setCardIdx(nextIdx);
      setGuardReady(false);
      playTierRevealSound(resolveTierRank(items[nextIdx]?.tier_code ?? 'BASE'));
      window.setTimeout(() => setGuardReady(true), GUARD_MS);
    } else {
      setPhase('summary');
    }
  }

  const tierClass = `is-tier-${phase === 'spotlight' ? currentRank : topTierRank}`;

  return (
    <div className={`lp-reveal-backdrop ${tierClass}`} role="dialog" aria-modal="true">
      <div className="lp-reveal-topbar">
        <div className="lp-reveal-badges">
          {isDemo && <span className="lp-pill-warn">{t(locale, 'reveal.demoBadge')}</span>}
          {!isDemo && orderNo && <span className="lp-pill-muted mono">{orderNo}</span>}
          <span className="lp-muted">{pack.display_name}</span>
        </div>
        <div className="lp-reveal-controls">
          <button type="button" className="lp-btn lp-btn-ghost" onClick={toggleMute}>
            {muted ? t(locale, 'reveal.soundOff') : t(locale, 'reveal.soundOn')}
          </button>
          {phase !== 'summary' && (
            <button
              type="button"
              className="lp-btn lp-btn-ghost"
              disabled={!guardReady}
              onClick={handleSkip}
            >
              {t(locale, 'reveal.skip')}
            </button>
          )}
          {phase === 'summary' && (
            <button type="button" className="lp-icon-btn" onClick={onClose} aria-label="Close">
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Steps 1-3: WebGL2 3D Foil Pouch Tear & Light Burst */}
      {phase === 'unbox' && (
        <div className="lp-reveal-gl-wrap" onClick={handleSkip}>
          <UnboxStageGL
            containerType={pack.unbox_container_type || 'FOIL_POUCH'}
            packConfig={packConfig}
            tier={topTierRank}
            autoPlay
            reducedMotion={reducedMotion}
            onComplete={enterSpotlight}
          />
          <div className="lp-reveal-gl-hint">
            {guardReady ? t(locale, 'reveal.tapToSkip') : t(locale, 'reveal.opening')}
          </div>
        </div>
      )}

      {/* Step 4: Hero Card Spotlight Reveal (with 450ms anti-misclick guard) */}
      {phase === 'spotlight' && (
        <div className="lp-reveal-spotlight">
          <div className={`lp-tier-ribbon is-tier-${currentRank}`}>
            <span>{currentItem.tier_code}</span>
            <span className="num">
              {cardIdx + 1} / {items.length}
            </span>
          </div>

          <div className={`lp-spotlight-card-frame is-tier-${currentRank}`}>
            <SlabCardView
              frontImageUrl={currentItem.snapshot.front_image_url}
              backImageUrl={currentItem.snapshot.back_image_url || undefined}
              renderMode={currentItem.snapshot.card_render_mode}
              gradeEntity={currentItem.snapshot.grade_entity}
              gradeScore={currentItem.snapshot.grade_score}
              gradeLabel={currentItem.snapshot.grade_label}
              title={currentItem.sku_name}
              series={currentItem.snapshot.set_code}
              printing={currentItem.snapshot.print_lang}
              size="inspector"
              allowFlip={Boolean(currentItem.snapshot.back_image_url)}
            />
          </div>

          <div className="lp-spotlight-info">
            <h3>{currentItem.sku_name}</h3>
            <div className="lp-spotlight-fmv num">
              {formatMinorAmount(currentItem.frozen_fmv_minor, displayDecimals, displaySymbol, currency)}
            </div>
            <div className="lp-spotlight-meta">
              <span className="lp-chip">{currentItem.ip_code}</span>
              <span className="lp-chip">{t(locale, `skuType.${currentItem.sku_type}`)}</span>
              {currentItem.sku_type === 'RAW_CARD' && (
                <span className="lp-chip">{t(locale, 'pack.rawConditionNote')}</span>
              )}
              {currentItem.snapshot.delivery_mode === 'RANDOM' && (
                <span className="lp-chip">{t(locale, 'pack.randomDisclaimer')}</span>
              )}
              {!isDemo && (
                <span className="lp-chip mono">
                  #{currentItem.ticket_no.toLocaleString()} · n={currentItem.draw_nonce}
                </span>
              )}
            </div>
          </div>

          <div className="lp-spotlight-actions">
            <button
              type="button"
              className="lp-btn lp-btn-primary lp-btn-lg"
              disabled={!guardReady}
              onClick={handleNextCard}
            >
              {cardIdx + 1 < items.length ? t(locale, 'reveal.nextCard') : t(locale, 'reveal.viewSummary')}
            </button>
          </div>
        </div>
      )}

      {/* Step 5: Summary Sheet with Diagonal Tier Ribbon */}
      {phase === 'summary' && (
        <div className="lp-reveal-summary">
          <div className={`lp-summary-ribbon is-tier-${topTierRank}`}>
            <span>{isDemo ? t(locale, 'reveal.demoSummaryTitle') : t(locale, 'reveal.summaryTitle')}</span>
          </div>

          <div className="lp-summary-head">
            <div>
              <h2>{pack.display_name}</h2>
              <p className="lp-muted">
                {isDemo
                  ? t(locale, 'reveal.demoNoChargeNotice')
                  : t(locale, 'reveal.savedToVaultNotice')}
              </p>
            </div>
            <div className="lp-summary-total">
              <span className="lp-muted">{t(locale, 'reveal.totalFmv')}</span>
              <strong className="num">
                {formatMinorAmount(totalFmvMinor, displayDecimals, displaySymbol, currency)}
              </strong>
            </div>
          </div>

          {sellMsg && <div className="lp-banner is-ok">{sellMsg}</div>}
          {sellErr && <div className="lp-banner is-err">{sellErr}</div>}

          <div className="lp-summary-grid">
            {items.map((it) => {
              const r = resolveTierRank(it.tier_code);
              const isSold = Boolean(soldIds[it.id]);
              return (
                <div key={it.id} className={`lp-summary-card is-tier-${r}`}>
                  <div className={`lp-diagonal-ribbon is-tier-${r}`}>{it.tier_code}</div>
                  <div className="lp-summary-card-media">
                    <SlabCardView
                      frontImageUrl={it.snapshot.front_image_url}
                      backImageUrl={it.snapshot.back_image_url || undefined}
                      renderMode={it.snapshot.card_render_mode}
                      gradeEntity={it.snapshot.grade_entity}
                      gradeScore={it.snapshot.grade_score}
                      gradeLabel={it.snapshot.grade_label}
                      title={it.sku_name}
                      size="grid"
                      allowFlip={Boolean(it.snapshot.back_image_url)}
                    />
                  </div>
                  <div className="lp-summary-card-body">
                    <div className="lp-summary-card-name">{it.sku_name}</div>
                    <div className="lp-summary-card-fmv num">
                      {formatMinorAmount(it.frozen_fmv_minor, displayDecimals, displaySymbol, currency)}
                    </div>
                    {!isDemo && (
                      <div style={{ marginTop: 8 }}>
                        {isSold ? (
                          <span className="lp-pill-ok">{t(locale, 'vault.status_SOLD_BACK')}</span>
                        ) : (
                          <button
                            type="button"
                            className="lp-btn lp-btn-secondary lp-btn-sm"
                            style={{ width: '100%' }}
                            disabled={sellingBusy !== null}
                            onClick={() => void handleQuickSellback([it], it.id)}
                          >
                            {sellingBusy === it.id
                              ? '...'
                              : t(locale, 'vault.sellbackOneBtn', {
                                  amount: formatMinorAmount(
                                    it.compiled_max_credit_minor,
                                    displayDecimals,
                                    displaySymbol,
                                    currency,
                                  ),
                                })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="lp-summary-actions">
            {!isDemo && unsoldRealItems.length > 1 && (
              <button
                type="button"
                className="lp-btn lp-btn-secondary"
                disabled={sellingBusy !== null}
                onClick={() => void handleQuickSellback(unsoldRealItems, 'ALL')}
              >
                {sellingBusy === 'ALL'
                  ? '...'
                  : t(locale, 'reveal.sellAllBtn', {
                      amount: formatMinorAmount(unsoldCreditTotal, displayDecimals, displaySymbol, currency),
                    })}
              </button>
            )}
            {!isDemo && drawId && onOpenFairness && (
              <button
                type="button"
                className="lp-btn lp-btn-secondary"
                onClick={() => onOpenFairness(drawId)}
              >
                {t(locale, 'reveal.verifyFairness')}
              </button>
            )}
            {onDrawAgain && (
              <button type="button" className="lp-btn lp-btn-secondary" onClick={onDrawAgain}>
                {t(locale, 'reveal.drawAgain')}
              </button>
            )}
            {!isDemo && (
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                onClick={() => {
                  onClose();
                  navigate('/vault');
                }}
              >
                {t(locale, 'reveal.goVault')}
              </button>
            )}
            {isDemo && (
              <button type="button" className="lp-btn lp-btn-primary" onClick={onClose}>
                {t(locale, 'reveal.backToPack')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

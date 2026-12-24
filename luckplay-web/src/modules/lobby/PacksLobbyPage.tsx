import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  ApiError,
  formatMinorAmount,
  webApi,
  type PublicBannerDTO,
  type PublicPackSummary,
  type PublicPullFeedDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { PackCoverView, SlabCardView } from '../../shared/renderKit';
import { FairnessModal } from '../fairness/FairnessModal';
import { formatWeightPercent, resolveTierRank } from '../fairness/verify';
import { mergeLivePulls } from '../vault/vaultUtils';
import { HomeCarousel } from './HomeCarousel';
import { HowItWorks } from './HowItWorks';
import { LivePullRail } from './LivePullRail';
import { TopHits24h } from './TopHits24h';
import { FaqListBlock } from '../faq/FaqPage';

export function PacksLobbyPage() {
  const { bootstrap, locale } = useApp();
  const [packs, setPacks] = useState<PublicPackSummary[]>([]);
  const [banners, setBanners] = useState<PublicBannerDTO[]>([]);
  const [topHits, setTopHits] = useState<PublicPullFeedDTO[]>([]);
  const [livePulls, setLivePulls] = useState<PublicPullFeedDTO[]>([]);
  const latestFeedIdRef = useRef<string>('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIp, setSelectedIp] = useState<string>('ALL');
  const [selectedMode, setSelectedMode] = useState<string>('ALL');
  const [fairnessOpen, setFairnessOpen] = useState(false);
  const [inspectFeedItem, setInspectFeedItem] = useState<PublicPullFeedDTO | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    latestFeedIdRef.current = '';

    Promise.allSettled([
      webApi.listPublicPacks(),
      webApi.listPublicBanners(),
      webApi.getLobbyHighlights(),
    ])
      .then(([packsRes, bannersRes, hiRes]) => {
        if (cancelled) return;
        if (packsRes.status === 'fulfilled') {
          setPacks(packsRes.value.items ?? []);
        } else {
          const err = packsRes.reason;
          setError(err instanceof ApiError ? err.message : String(err));
        }
        if (bannersRes.status === 'fulfilled') {
          setBanners(bannersRes.value.items ?? []);
        } else {
          setBanners([]);
        }
        if (hiRes.status === 'fulfilled') {
          setTopHits(hiRes.value.top_hits_24h ?? []);
          setLivePulls(hiRes.value.live_pulls ?? []);
          latestFeedIdRef.current = hiRes.value.latest_id ?? '';
        } else {
          setTopHits([]);
          setLivePulls([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [bootstrap?.site_code]);

  // S3.4 Lightweight 9s incremental polling for Live Pulls & 24h Top Hits (pauses automatically when tab hidden)
  useEffect(() => {
    if (!bootstrap?.site_code) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || document.hidden) return;
      try {
        const res = await webApi.getLobbyHighlights(latestFeedIdRef.current || undefined);
        if (cancelled) return;
        setTopHits(res.top_hits_24h ?? []);
        if ((res.live_pulls ?? []).length > 0) {
          setLivePulls((prev) => mergeLivePulls(prev, res.live_pulls, 20));
        }
        if (res.latest_id) {
          latestFeedIdRef.current = res.latest_id;
        }
      } catch {
        // Non-blocking background refresh
      }
    };
    const timer = window.setInterval(() => void poll(), 9000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bootstrap?.site_code]);

  const ipOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of packs) {
      if (p.ip_code) set.add(p.ip_code);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [packs]);

  const filtered = useMemo(() => {
    return packs.filter((p) => {
      if (selectedIp !== 'ALL' && p.ip_code !== selectedIp) return false;
      if (selectedMode !== 'ALL' && p.pack_mode !== selectedMode) return false;
      return true;
    });
  }, [packs, selectedIp, selectedMode]);

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';

  return (
    <div className="lp-lobby-page">
      <div className="lp-lobby-layout">
        <div className="lp-lobby-main">
          {/* S3.4 Hero Carousel inside left column so right rail Top 24H Hits aligns right beside it */}
          <HomeCarousel banners={banners} />

          <div className="lp-lobby-hero">
            <div>
              <span className="lp-kicker">{t(locale, 'lobby.kicker')}</span>
              <h1>{t(locale, 'lobby.title')}</h1>
              <p className="lp-muted">{t(locale, 'lobby.subtitle')}</p>
            </div>
            <button
              type="button"
              className="lp-btn lp-btn-secondary"
              onClick={() => setFairnessOpen(true)}
            >
              {t(locale, 'fairness.openBtn')}
            </button>
          </div>

          <div className="lp-filter-bar">
            <div className="lp-filter-chips" role="tablist" aria-label="Filter by IP">
              {ipOptions.map((ip) => (
                <button
                  key={ip}
                  type="button"
                  role="tab"
                  aria-selected={selectedIp === ip}
                  className={`lp-filter-chip${selectedIp === ip ? ' is-active' : ''}`}
                  onClick={() => setSelectedIp(ip)}
                >
                  {ip === 'ALL' ? t(locale, 'lobby.allIps') : ip}
                </button>
              ))}
            </div>

            <div className="lp-filter-chips">
              {(['ALL', 'VENDING', 'ORIPA'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`lp-filter-chip${selectedMode === mode ? ' is-active' : ''}`}
                  onClick={() => setSelectedMode(mode)}
                >
                  {mode === 'ALL'
                    ? t(locale, 'lobby.allModes')
                    : t(locale, `lobby.mode_${mode}`)}
                </button>
              ))}
            </div>
          </div>

          {error && <div className="lp-banner is-err">{error}</div>}

          {loading ? (
            <div className="lp-pack-grid">
              {[1, 2, 3].map((k) => (
                <div key={k} className="lp-pack-card lp-skeleton-card" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="lp-empty-box">
              <h3>{t(locale, 'lobby.emptyTitle')}</h3>
              <p className="lp-muted">{t(locale, 'lobby.emptyDesc')}</p>
            </div>
          ) : (
            <div className="lp-pack-grid">
              {filtered.map((pack) => {
                const topTier = pack.tiers[0];
                return (
                  <Link
                    key={pack.id}
                    to={`/packs/${encodeURIComponent(pack.id)}`}
                    className="lp-pack-card"
                  >
                    <div className="lp-pack-card-media">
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
                    <div className="lp-pack-card-body">
                      <div className="lp-pack-card-badges">
                        <span className="lp-chip">{pack.ip_code}</span>
                        <span className="lp-chip">{t(locale, `lobby.mode_${pack.pack_mode}`)}</span>
                        {pack.tag_label && <span className="lp-chip is-accent">{pack.tag_label}</span>}
                      </div>
                      <h2 className="lp-pack-card-title">{pack.display_name}</h2>
                      <div className="lp-pack-card-foot">
                        <div>
                          <div className="lp-pack-card-price num">
                            {formatMinorAmount(pack.local_price_minor, decimals, symbol, pack.currency)}
                          </div>
                          {topTier && (
                            <div className="lp-pack-card-odds">
                              {topTier.label} · {formatWeightPercent(topTier.weight)}
                            </div>
                          )}
                        </div>
                        <span className="lp-btn lp-btn-primary lp-btn-sm">
                          {t(locale, 'lobby.inspectPack')}
                        </span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Rail: Top 24H Hits right beside Hero Carousel, directly above Live Pulls */}
        <div className="lp-lobby-rail">
          <TopHits24h hits={topHits} onInspect={setInspectFeedItem} />
          <LivePullRail pulls={livePulls} onInspect={setInspectFeedItem} />
        </div>
      </div>

      {/* S3.4 3-Column How It Works Guide */}
      <div className="lp-lobby-lower">
        <HowItWorks />
        {/* S7.2 Dynamic Home FAQ (auto-hides gracefully when 0 home FAQs published) */}
        <FaqListBlock placement="home" />
      </div>

      {/* Readonly 3D Preview Modal for Top Hits / Live Pulls */}
      {inspectFeedItem && (
        <div className="lp-modal-backdrop" onClick={() => setInspectFeedItem(null)}>
          <div className="lp-inspect-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lp-modal-head">
              <div>
                <h3>{inspectFeedItem.sku_name}</h3>
                <span className="lp-muted mono">
                  {inspectFeedItem.masked_player_uid} · {inspectFeedItem.pack_name}
                </span>
              </div>
              <button
                type="button"
                className="lp-icon-btn"
                aria-label="Close"
                onClick={() => setInspectFeedItem(null)}
              >
                ✕
              </button>
            </div>
            <div
              className={`lp-inspect-stage${
                inspectFeedItem.card_render_mode !== 'AUTO_SLAB' ? ' is-raw-natural' : ''
              }`}
            >
              <SlabCardView
                frontImageUrl={inspectFeedItem.front_image_url}
                renderMode={
                  inspectFeedItem.card_render_mode === 'AUTO_SLAB' ? 'AUTO_SLAB' : 'DIRECT_PHOTO'
                }
                gradeEntity={inspectFeedItem.display_meta?.grade_entity}
                gradeScore={inspectFeedItem.display_meta?.grade_score}
                gradeLabel={inspectFeedItem.display_meta?.grade_label}
                title={inspectFeedItem.sku_name}
                size="inspector"
                allowFlip={false}
              />
            </div>
            <div className="lp-inspect-meta">
              <div className="lp-vault-card-badges">
                <span
                  className={`lp-tier-pill is-tier-${resolveTierRank(inspectFeedItem.tier_code)}`}
                >
                  {inspectFeedItem.tier_code}
                </span>
                <span className="lp-chip">{inspectFeedItem.ip_code}</span>
                <span className="lp-chip num">
                  FMV{' '}
                  {formatMinorAmount(
                    inspectFeedItem.fmv_minor,
                    decimals,
                    symbol,
                    inspectFeedItem.currency || currency,
                  )}
                </span>
              </div>
              <Link
                to={`/packs/${encodeURIComponent(inspectFeedItem.pack_id)}`}
                className="lp-btn lp-btn-primary"
                onClick={() => setInspectFeedItem(null)}
              >
                {t(locale, 'home.openSourcePack')} →
              </Link>
            </div>
          </div>
        </div>
      )}

      <FairnessModal open={fairnessOpen} onClose={() => setFairnessOpen(false)} />
    </div>
  );
}

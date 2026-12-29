import { LpSelect } from '../../shared/LpSelect';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  formatMinorAmount,
  webApi,
  type PublicBannerDTO,
  type PublicPackSummary,
  type PublicPullFeedDTO,
} from '../../app/api';
import {
  getLobbyCache,
  isCacheStale,
  LOBBY_STALE_MS,
  patchLobbyHighlightsCache,
  setLobbyCache,
} from '../../app/dataCache';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { LobbyPageSkeleton, PackGridSkeleton } from '../../shared/PageSkeletons';
import { getTierKey, PackCoverView } from '../../shared/renderKit';
import { CardInspectModal } from '../../shared/CardInspectModal';
import { FairnessModal } from '../fairness/FairnessModal';
import { resolveTierRank } from '../fairness/verify';
import { FaqListBlock } from '../faq/FaqPage';
import { mergeLivePulls } from '../vault/vaultUtils';
import { HomeCarousel } from './HomeCarousel';
import { HowItWorks } from './HowItWorks';
import { LivePullRail } from './LivePullRail';
import { TopHits24h } from './TopHits24h';

type SortMode = 'popular' | 'priceAsc' | 'priceDesc';

export function PacksLobbyPage() {
  const { bootstrap, locale, publicIPs, resolveIpLabel } = useApp();
  const siteCode = bootstrap?.site_code;
  const initialCache = getLobbyCache(siteCode);

  const [packs, setPacks] = useState<PublicPackSummary[]>(() => initialCache?.data.packs ?? []);
  const [banners, setBanners] = useState<PublicBannerDTO[]>(() => initialCache?.data.banners ?? []);
  const [topHits, setTopHits] = useState<PublicPullFeedDTO[]>(() => initialCache?.data.topHits ?? []);
  const [livePulls, setLivePulls] = useState<PublicPullFeedDTO[]>(() => initialCache?.data.livePulls ?? []);
  const latestFeedIdRef = useRef<string>(initialCache?.data.latestFeedId ?? '');

  const [loading, setLoading] = useState(!initialCache);
  const [error, setError] = useState<string | null>(null);
  const [selectedIp, setSelectedIp] = useState<string>('ALL');
  const [selectedMode, setSelectedMode] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<SortMode>('popular');
  const [fairnessOpen, setFairnessOpen] = useState(false);
  const [inspectFeedItem, setInspectFeedItem] = useState<PublicPullFeedDTO | null>(null);

  useEffect(() => {
    let cancelled = false;
    const cached = getLobbyCache(siteCode);
    if (cached) {
      setPacks(cached.data.packs);
      setBanners(cached.data.banners);
      setTopHits(cached.data.topHits);
      setLivePulls(cached.data.livePulls);
      latestFeedIdRef.current = cached.data.latestFeedId;
      setLoading(false);
      setError(null);
      if (!isCacheStale(cached, LOBBY_STALE_MS)) {
        return;
      }
    } else {
      setLoading(true);
      setError(null);
      latestFeedIdRef.current = '';
    }

    const silent = Boolean(cached);

    Promise.allSettled([
      webApi.listPublicPacks(),
      webApi.listPublicBanners(),
      webApi.getLobbyHighlights(),
    ])
      .then(([packsRes, bannersRes, hiRes]) => {
        if (cancelled) return;
        const nextPacks =
          packsRes.status === 'fulfilled'
            ? (packsRes.value.items ?? [])
            : (cached?.data.packs ?? []);
        const nextBanners =
          bannersRes.status === 'fulfilled'
            ? (bannersRes.value.items ?? [])
            : (cached?.data.banners ?? []);
        const nextTopHits =
          hiRes.status === 'fulfilled'
            ? (hiRes.value.top_hits_24h ?? [])
            : (cached?.data.topHits ?? []);
        const nextLivePulls =
          hiRes.status === 'fulfilled'
            ? (hiRes.value.live_pulls ?? [])
            : (cached?.data.livePulls ?? []);
        const nextLatestId =
          hiRes.status === 'fulfilled'
            ? (hiRes.value.latest_id ?? '')
            : (cached?.data.latestFeedId ?? '');

        if (packsRes.status === 'fulfilled') {
          setPacks(nextPacks);
          setError(null);
        } else if (!silent) {
          setError(toFriendlyErrorMessage(packsRes.reason, locale));
        }
        setBanners(nextBanners);
        setTopHits(nextTopHits);
        setLivePulls(nextLivePulls);
        latestFeedIdRef.current = nextLatestId;

        if (packsRes.status === 'fulfilled') {
          setLobbyCache(siteCode, {
            packs: nextPacks,
            banners: nextBanners,
            topHits: nextTopHits,
            livePulls: nextLivePulls,
            latestFeedId: nextLatestId,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [siteCode, locale]);

  // S3.4 Lightweight 9s incremental polling for Live Pulls & 24h Top Hits (pauses automatically when tab hidden)
  useEffect(() => {
    if (!siteCode) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || document.hidden) return;
      try {
        const res = await webApi.getLobbyHighlights(latestFeedIdRef.current || undefined);
        if (cancelled) return;
        const nextTop = res.top_hits_24h ?? [];
        setTopHits(nextTop);
        let mergedPulls: PublicPullFeedDTO[] | undefined;
        if ((res.live_pulls ?? []).length > 0) {
          setLivePulls((prev) => {
            mergedPulls = mergeLivePulls(prev, res.live_pulls, 20);
            return mergedPulls;
          });
        }
        if (res.latest_id) {
          latestFeedIdRef.current = res.latest_id;
        }
        patchLobbyHighlightsCache(siteCode, {
          topHits: nextTop,
          ...(mergedPulls ? { livePulls: mergedPulls } : {}),
          latestFeedId: latestFeedIdRef.current,
        });
      } catch {
        // Non-blocking background refresh
      }
    };
    const timer = window.setInterval(() => void poll(), 9000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [siteCode]);

  const ipOptions = useMemo(() => {
    const ordered: { code: string; label: string; iconUrl?: string }[] = [];
    const seen = new Set<string>();
    for (const ip of publicIPs) {
      const code = ip.ip_code.trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      ordered.push({ code, label: resolveIpLabel(code), iconUrl: ip.icon_url });
    }
    for (const p of packs) {
      const code = (p.ip_code ?? '').trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      ordered.push({ code, label: resolveIpLabel(code) });
    }
    return [{ code: 'ALL', label: t(locale, 'lobby.allIps') }, ...ordered];
  }, [publicIPs, packs, resolveIpLabel, locale]);

  const filtered = useMemo(() => {
    const list = packs.filter((p) => {
      if (selectedIp !== 'ALL' && p.ip_code !== selectedIp) return false;
      if (selectedMode !== 'ALL' && p.pack_mode !== selectedMode) return false;
      return true;
    });
    if (sortBy === 'priceAsc') {
      return [...list].sort((a, b) => a.local_price_minor - b.local_price_minor);
    }
    if (sortBy === 'priceDesc') {
      return [...list].sort((a, b) => b.local_price_minor - a.local_price_minor);
    }
    return [...list].sort((a, b) => (a.sort_order ?? 999) - (b.sort_order ?? 999));
  }, [packs, selectedIp, selectedMode, sortBy]);

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';

  if (loading && packs.length === 0) {
    return <LobbyPageSkeleton />;
  }

  return (
    <div className="lp-lobby-page">
      <div className="lp-lobby-layout">
        <div className="lp-lobby-main">
          {/* Hero Banner Carousel aligned right beside Top 24H Hits */}
          <HomeCarousel banners={banners} />

          {/* Demo-aligned Featured Packs section: clean heading + unified filter strip + sort */}
          <section className="lp-home-sec">
            <div className="lp-sec-head lp-packs-head">
              <div className="lp-sec-title-wrap">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="3" width="16" height="18" rx="2.5" />
                  <path d="M4 8h16" />
                  <path d="M9 13h6" />
                </svg>
                <h1>{t(locale, 'home.hotPacks')}</h1>
              </div>

              <div className="lp-packs-head-tools">
                <LpSelect
                  aria-label="Sort packs"
                  className="lp-select-pill"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortMode)}
                >
                  <option value="popular">{t(locale, 'home.sortPopular')}</option>
                  <option value="priceAsc">{t(locale, 'home.sortPriceAsc')}</option>
                  <option value="priceDesc">{t(locale, 'home.sortPriceDesc')}</option>
                </LpSelect>

                <button
                  type="button"
                  className="lp-btn-ghost lp-fair-pill-btn"
                  onClick={() => setFairnessOpen(true)}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                  <span>{t(locale, 'fairness.openBtn')}</span>
                </button>
              </div>
            </div>

            <div className="lp-filter-bar">
              <div className="lp-filter-chips" role="tablist" aria-label="Filter by IP">
                {ipOptions.map((ip) => (
                  <button
                    key={ip.code}
                    type="button"
                    role="tab"
                    aria-selected={selectedIp === ip.code}
                    className={`lp-filter-chip${selectedIp === ip.code ? ' is-active' : ''}`}
                    onClick={() => setSelectedIp(ip.code)}
                  >
                    {ip.iconUrl && (
                      <img
                        src={ip.iconUrl}
                        alt=""
                        aria-hidden="true"
                        style={{ width: 15, height: 15, objectFit: 'contain', marginRight: 5, verticalAlign: '-2px' }}
                      />
                    )}
                    {ip.label}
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
              <PackGridSkeleton count={4} />
            ) : filtered.length === 0 ? (
              <div className="lp-empty-box">
                <h3>{t(locale, 'lobby.emptyTitle')}</h3>
                <p className="lp-muted">{t(locale, 'lobby.emptyDesc')}</p>
              </div>
            ) : (
              <div className="lp-pack-grid">
                {filtered.map((pack) => (
                  <Link
                    key={pack.id}
                    to={`/packs/${encodeURIComponent(pack.id)}`}
                    className="lp-pack-card"
                  >
                    {pack.tag_label && (
                      <span className="lp-pack-promo-pill">{pack.tag_label}</span>
                    )}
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
                    <div className="lp-pack-card-caption">
                      <div className="lp-pack-card-badges">
                        <span className="lp-chip">{resolveIpLabel(pack.ip_code)}</span>
                        <span className="lp-chip">{t(locale, `lobby.mode_${pack.pack_mode}`)}</span>
                      </div>
                      <h2 className="lp-pack-card-title" title={pack.display_name}>
                        {pack.display_name}
                      </h2>
                      <div className="lp-pack-card-price num">
                        {formatMinorAmount(pack.local_price_minor, decimals, symbol, pack.currency)}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Right Rail: Top 24H Hits right beside Hero Carousel, directly above Live Pulls */}
        <div className="lp-lobby-rail">
          <TopHits24h hits={topHits} onInspect={setInspectFeedItem} />
          <LivePullRail pulls={livePulls} onInspect={setInspectFeedItem} />
        </div>
      </div>

      {/* Bottom Sections: 3-Column How It Works + 2-Column Independent FAQ Stack (aligned with demo-ui/web) */}
      <div className="lp-lobby-lower">
        <HowItWorks />
        <FaqListBlock
          placement="home"
          layout="two-col"
          showHomeHeader
          fallbackToAll
          maxItems={6}
        />
      </div>

      {/* Zero-scrollbar 3D Preview Modal for Top Hits / Live Pulls */}
      {inspectFeedItem && (
        <CardInspectModal
          open
          onClose={() => setInspectFeedItem(null)}
          title={inspectFeedItem.sku_name}
          frontImageUrl={inspectFeedItem.front_image_url}
          renderMode={
            inspectFeedItem.card_render_mode === 'AUTO_SLAB' ? 'AUTO_SLAB' : 'DIRECT_PHOTO'
          }
          gradeEntity={inspectFeedItem.display_meta?.grade_entity}
          gradeScore={inspectFeedItem.display_meta?.grade_score}
          gradeLabel={inspectFeedItem.display_meta?.grade_label}
          tierKey={getTierKey(resolveTierRank(inspectFeedItem.tier_code))}
          tags={[
            { label: inspectFeedItem.tier_code, highlight: true },
            { label: resolveIpLabel(inspectFeedItem.ip_code) },
            { label: inspectFeedItem.masked_player_uid, mono: true },
          ]}
          fmvText={formatMinorAmount(
            inspectFeedItem.fmv_minor,
            decimals,
            symbol,
            inspectFeedItem.currency || currency,
          )}
          noteText={inspectFeedItem.pack_name}
          footerAction={
            <Link
              to={`/packs/${encodeURIComponent(inspectFeedItem.pack_id)}`}
              className="lp-vi-verify-link"
              onClick={() => setInspectFeedItem(null)}
            >
              {t(locale, 'home.openSourcePack')} ↗
            </Link>
          }
        />
      )}

      <FairnessModal open={fairnessOpen} onClose={() => setFairnessOpen(false)} />
    </div>
  );
}

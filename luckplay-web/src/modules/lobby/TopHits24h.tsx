import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatMinorAmount, type PublicPullFeedDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { SlabCardView } from '../../shared/renderKit';
import { resolveTierRank } from '../fairness/verify';

interface Props {
  hits: PublicPullFeedDTO[];
  onInspect: (item: PublicPullFeedDTO) => void;
}

export function TopHits24h({ hits, onInspect }: Props) {
  const { bootstrap, locale } = useApp();
  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';

  const topThree = hits.slice(0, 3);
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (activeIdx >= topThree.length && topThree.length > 0) {
      setActiveIdx(0);
    }
  }, [topThree.length, activeIdx]);

  useEffect(() => {
    if (topThree.length <= 1 || paused) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setActiveIdx((prev) => (prev + 1) % topThree.length);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [topThree.length, paused]);

  const current = topThree[activeIdx] ?? topThree[0] ?? null;

  return (
    <section
      className="lp-top-hits-rail"
      aria-label={t(locale, 'home.top24hTitle')}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <header className="lp-trophy-head">
        <div className="lp-trophy-title-row">
          <span className="lp-trophy-dot" aria-hidden="true" />
          <h3>{t(locale, 'home.top24hTitle')}</h3>
        </div>
        {topThree.length > 0 ? (
          <div className="lp-trophy-ranks" role="tablist" aria-label="Top 24H Ranks">
            {topThree.map((hit, i) => (
              <button
                key={hit.id}
                type="button"
                role="tab"
                aria-selected={i === activeIdx}
                className={`lp-trophy-rank-btn num${i === activeIdx ? ' is-active' : ''}`}
                onClick={() => setActiveIdx(i)}
              >
                #{i + 1}
              </button>
            ))}
          </div>
        ) : (
          <span className="lp-micro-tag">{t(locale, 'home.top24hBadge')}</span>
        )}
      </header>

      {!current ? (
        <div className="lp-live-empty">
          <p className="lp-muted">{t(locale, 'home.top24hEmpty')}</p>
        </div>
      ) : (
        (() => {
          const rank = resolveTierRank(current.tier_code);
          const renderMode =
            current.card_render_mode === 'AUTO_SLAB' ? 'AUTO_SLAB' : 'DIRECT_PHOTO';
          return (
            <article className={`lp-trophy-card is-tier-${rank}`}>
              <button
                type="button"
                className="lp-trophy-art"
                onClick={() => onInspect(current)}
                aria-label={current.sku_name}
              >
                <SlabCardView
                  frontImageUrl={current.front_image_url}
                  renderMode={renderMode}
                  gradeEntity={current.display_meta?.grade_entity}
                  gradeScore={current.display_meta?.grade_score}
                  gradeLabel={current.display_meta?.grade_label}
                  title={current.sku_name}
                  size="grid"
                  allowFlip={false}
                />
              </button>

              <div className="lp-trophy-flags">
                <span className="lp-rank-badge num">#{activeIdx + 1}</span>
                <span className={`lp-tier-pill is-tier-${rank}`}>{current.tier_code}</span>
                <span className="lp-trophy-uid mono">{current.masked_player_uid}</span>
              </div>

              <div className="lp-trophy-name" title={current.sku_name}>
                {current.sku_name}
              </div>

              <div className="lp-trophy-fmv num">
                <small>FMV</small>{' '}
                {formatMinorAmount(
                  current.fmv_minor,
                  decimals,
                  symbol,
                  current.currency || currency,
                )}
              </div>

              <Link
                to={`/packs/${encodeURIComponent(current.pack_id)}`}
                className="lp-trophy-open-btn"
              >
                <span>{current.pack_name}</span>
                <span aria-hidden="true">→</span>
              </Link>
            </article>
          );
        })()
      )}
    </section>
  );
}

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

  return (
    <section className="lp-top-hits-section">
      <div className="lp-section-head">
        <div>
          <span className="lp-kicker">{t(locale, 'home.top24hKicker')}</span>
          <h2>{t(locale, 'home.top24hTitle')}</h2>
        </div>
        <span className="lp-pill-muted">{t(locale, 'home.top24hBadge')}</span>
      </div>

      {hits.length === 0 ? (
        <div className="lp-empty-box lp-empty-compact">
          <p className="lp-muted">{t(locale, 'home.top24hEmpty')}</p>
        </div>
      ) : (
        <div className="lp-top-hits-grid">
          {hits.map((hit, idx) => {
            const rank = resolveTierRank(hit.tier_code);
            const renderMode =
              hit.card_render_mode === 'AUTO_SLAB' ? 'AUTO_SLAB' : 'DIRECT_PHOTO';
            return (
              <article key={hit.id} className={`lp-top-hit-card is-tier-${rank}`}>
                <div className="lp-top-hit-head">
                  <span className="lp-rank-badge num">#{idx + 1}</span>
                  <span className={`lp-tier-pill is-tier-${rank}`}>{hit.tier_code}</span>
                </div>

                <button
                  type="button"
                  className="lp-top-hit-art"
                  onClick={() => onInspect(hit)}
                  aria-label={hit.sku_name}
                >
                  <SlabCardView
                    frontImageUrl={hit.front_image_url}
                    renderMode={renderMode}
                    gradeEntity={hit.display_meta?.grade_entity}
                    gradeScore={hit.display_meta?.grade_score}
                    gradeLabel={hit.display_meta?.grade_label}
                    title={hit.sku_name}
                    size="grid"
                    allowFlip={false}
                  />
                </button>

                <div className="lp-top-hit-info">
                  <div className="lp-top-hit-name" title={hit.sku_name}>
                    {hit.sku_name}
                  </div>
                  <div className="lp-top-hit-fmv num">
                    {formatMinorAmount(hit.fmv_minor, decimals, symbol, hit.currency || currency)}
                  </div>
                  <div className="lp-top-hit-foot">
                    <span className="mono">{hit.masked_player_uid}</span>
                    <Link to={`/packs/${encodeURIComponent(hit.pack_id)}`} className="lp-link-inline">
                      {hit.pack_name} →
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

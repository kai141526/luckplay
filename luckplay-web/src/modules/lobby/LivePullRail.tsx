import { Link } from 'react-router';
import { formatMinorAmount, type PublicPullFeedDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { resolveTierRank } from '../fairness/verify';

interface Props {
  pulls: PublicPullFeedDTO[];
  onInspect: (item: PublicPullFeedDTO) => void;
}

export function LivePullRail({ pulls, onInspect }: Props) {
  const { bootstrap, locale, resolveIpLabel } = useApp();
  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';

  return (
    <aside className="lp-live-rail" aria-label="Live Pulls">
      <div className="lp-live-rail-head">
        <div className="lp-live-dot-row">
          <span className="lp-live-dot" aria-hidden="true" />
          <h3>{t(locale, 'home.livePullsTitle')}</h3>
        </div>
        <span className="lp-micro-tag">{t(locale, 'home.liveRealOnly')}</span>
      </div>

      {pulls.length === 0 ? (
        <div className="lp-live-empty">
          <p className="lp-muted">{t(locale, 'home.livePullsEmpty')}</p>
        </div>
      ) : (
        <div className="lp-live-list">
          {pulls.map((item) => {
            const rank = resolveTierRank(item.tier_code);
            return (
              <div key={item.id} className={`lp-live-row is-tier-${rank}`}>
                <button
                  type="button"
                  className="lp-live-thumb"
                  onClick={() => onInspect(item)}
                  aria-label={item.sku_name}
                >
                  {item.front_image_url ? (
                    <img src={item.front_image_url} alt={item.sku_name} />
                  ) : (
                    <span>{resolveIpLabel(item.ip_code)}</span>
                  )}
                </button>
                <div className="lp-live-meta">
                  <div className="lp-live-row-top">
                    <span className={`lp-tier-pill is-tier-${rank}`}>{item.tier_code}</span>
                    <span className="lp-live-uid mono">{item.masked_player_uid}</span>
                  </div>
                  <button
                    type="button"
                    className="lp-live-sku"
                    onClick={() => onInspect(item)}
                    title={item.sku_name}
                  >
                    {item.sku_name}
                  </button>
                  <div className="lp-live-row-bot">
                    <strong className="num">
                      {formatMinorAmount(item.fmv_minor, decimals, symbol, item.currency || currency)}
                    </strong>
                    <Link to={`/packs/${encodeURIComponent(item.pack_id)}`} className="lp-link-inline">
                      {item.pack_name}
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}

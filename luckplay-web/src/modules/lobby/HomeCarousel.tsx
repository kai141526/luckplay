import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { type PublicBannerDTO } from '../../app/api';
import { useApp } from '../../app/store';

interface Props {
  banners: PublicBannerDTO[];
}

function pickLocalized(map: Record<string, string> | undefined, locale: string, fallback = ''): string {
  if (!map) return fallback;
  return map[locale] || map.en || map['zh-Hans'] || Object.values(map)[0] || fallback;
}

export function HomeCarousel({ banners }: Props) {
  const { locale } = useApp();
  const navigate = useNavigate();
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = banners.length;

  useEffect(() => {
    if (activeIdx >= count && count > 0) {
      setActiveIdx(0);
    }
  }, [count, activeIdx]);

  useEffect(() => {
    if (count <= 1 || paused) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setActiveIdx((prev) => (prev + 1) % count);
      }
    }, 5500);
    return () => window.clearInterval(timer);
  }, [count, paused]);

  // Gracefully hide section with zero empty placeholder when no banners configured (S3.4)
  if (count === 0) return null;

  const current = banners[activeIdx] ?? banners[0];
  const titleText = pickLocalized(current.title_i18n, locale, current.title);
  const subtitleText = pickLocalized(current.subtitle_i18n, locale, '');

  const handleClick = (b: PublicBannerDTO) => {
    switch (b.link_type) {
      case 'PACK':
        if (b.link_target) navigate(`/packs/${encodeURIComponent(b.link_target)}`);
        break;
      case 'CASHIER':
        navigate('/cashier');
        break;
      case 'ROUTE':
        if (b.link_target) navigate(b.link_target);
        break;
      case 'EXTERNAL':
        if (b.link_target) window.open(b.link_target, '_blank', 'noopener,noreferrer');
        break;
      default:
        break;
    }
  };

  return (
    <section
      className="lp-hero-carousel"
      aria-label="Featured Promotions"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div
        className={`lp-hero-slide${current.link_type !== 'NONE' ? ' is-clickable' : ''}`}
        role={current.link_type !== 'NONE' ? 'button' : undefined}
        tabIndex={current.link_type !== 'NONE' ? 0 : undefined}
        onClick={() => handleClick(current)}
        onKeyDown={(e) => {
          if (current.link_type !== 'NONE' && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handleClick(current);
          }
        }}
      >
        <img src={current.image_url} alt={titleText} className="lp-hero-slide-img" />
        {(titleText || subtitleText) && (
          <div className="lp-hero-slide-overlay">
            {titleText && <h2>{titleText}</h2>}
            {subtitleText && <p>{subtitleText}</p>}
          </div>
        )}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            className="lp-hero-nav is-prev"
            aria-label="Previous Banner"
            onClick={() => setActiveIdx((prev) => (prev - 1 + count) % count)}
          >
            ‹
          </button>
          <button
            type="button"
            className="lp-hero-nav is-next"
            aria-label="Next Banner"
            onClick={() => setActiveIdx((prev) => (prev + 1) % count)}
          >
            ›
          </button>
          <div className="lp-hero-dots" role="tablist">
            {banners.map((b, i) => (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={i === activeIdx}
                aria-label={`Banner ${i + 1}`}
                className={`lp-hero-dot${i === activeIdx ? ' is-active' : ''}`}
                onClick={() => setActiveIdx(i)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

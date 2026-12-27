import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { webApi, type PublicFAQDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';

interface FaqListBlockProps {
  placement: 'all' | 'home' | 'vault';
  layout?: 'single' | 'two-col';
  showHomeHeader?: boolean;
  fallbackToAll?: boolean;
  maxItems?: number;
}

function FaqAccordionItem({ faq, isOpen, onToggle }: { faq: PublicFAQDTO; isOpen: boolean; onToggle: () => void }) {
  return (
    <div className={`lp-faq-item${isOpen ? ' is-open' : ''}`}>
      <button
        type="button"
        className="lp-faq-q-btn"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <span className="lp-faq-q-text">
          {faq.category && <span className="lp-faq-cat-pill">{faq.category}</span>}
          <span>{faq.question}</span>
        </span>
        <span className="lp-faq-chevron" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {isOpen && (
        <div className="lp-faq-ans">
          {faq.answer}
        </div>
      )}
    </div>
  );
}

export function FaqListBlock({
  placement,
  layout = 'single',
  showHomeHeader = false,
  fallbackToAll = false,
  maxItems,
}: FaqListBlockProps) {
  const { locale, bootstrap } = useApp();
  const [items, setItems] = useState<PublicFAQDTO[]>([]);
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!bootstrap?.site_code) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await webApi.listPublicFAQs(placement, locale);
        let list = res.items ?? [];
        if (list.length === 0 && fallbackToAll && placement !== 'all') {
          const allRes = await webApi.listPublicFAQs('all', locale);
          list = allRes.items ?? [];
        }
        if (!cancelled) {
          setItems(maxItems ? list.slice(0, maxItems) : list);
        }
      } catch {
        if (!cancelled) setItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bootstrap?.site_code, placement, locale, fallbackToAll, maxItems]);

  const toggle = (id: string) => {
    setOpenMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (items.length === 0) {
    return placement === 'all' ? <p className="lp-muted">{t(locale, 'faq.empty')}</p> : null;
  }

  if (layout === 'two-col') {
    const leftItems = items.filter((_, i) => i % 2 === 0);
    const rightItems = items.filter((_, i) => i % 2 === 1);
    return (
      <section className="lp-home-faq-sec" aria-label={t(locale, 'faq.homeTitle')}>
        {showHomeHeader && (
          <div className="lp-sec-head">
            <div className="lp-sec-title-wrap">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                <path d="M12 17h.01" />
              </svg>
              <h2>{t(locale, 'faq.homeTitle')}</h2>
            </div>
          </div>
        )}
        <div className="lp-faq-cols-2">
          <div className="lp-faq-col">
            {leftItems.map((faq) => (
              <FaqAccordionItem
                key={faq.id}
                faq={faq}
                isOpen={Boolean(openMap[faq.id])}
                onToggle={() => toggle(faq.id)}
              />
            ))}
          </div>
          <div className="lp-faq-col">
            {rightItems.map((faq) => (
              <FaqAccordionItem
                key={faq.id}
                faq={faq}
                isOpen={Boolean(openMap[faq.id])}
                onToggle={() => toggle(faq.id)}
              />
            ))}
          </div>
        </div>
        {showHomeHeader && (
          <div className="lp-faq-view-all-row">
            <Link to="/faq" className="lp-faq-view-all">
              <span>{t(locale, 'faq.viewAll')}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </Link>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="lp-faq-col">
      {items.map((faq) => (
        <FaqAccordionItem
          key={faq.id}
          faq={faq}
          isOpen={Boolean(openMap[faq.id])}
          onToggle={() => toggle(faq.id)}
        />
      ))}
    </div>
  );
}

export function FaqPage() {
  const { locale } = useApp();
  return (
    <section className="lp-card">
      <h1 style={{ margin: '0 0 6px', fontSize: 24 }}>{t(locale, 'faq.title')}</h1>
      <p style={{ margin: '0 0 20px', fontSize: 14, color: 'var(--ink-muted)' }}>{t(locale, 'faq.subtitle')}</p>
      <FaqListBlock placement="all" />
    </section>
  );
}

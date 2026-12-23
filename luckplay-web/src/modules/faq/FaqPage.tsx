import { useEffect, useState } from 'react';
import { webApi, type PublicFAQDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';

export function FaqListBlock({ placement }: { placement: 'all' | 'home' | 'vault' }) {
  const { locale, bootstrap } = useApp();
  const [items, setItems] = useState<PublicFAQDTO[]>([]);

  useEffect(() => {
    if (!bootstrap?.site_code) return;
    let cancelled = false;
    webApi
      .listPublicFAQs(placement, locale)
      .then((res) => {
        if (!cancelled) setItems(res.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bootstrap?.site_code, placement, locale]);

  if (items.length === 0) {
    return placement === 'all' ? <p style={{ color: 'var(--ink-muted)' }}>{t(locale, 'faq.empty')}</p> : null;
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {items.map((faq) => (
        <details
          key={faq.id}
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            background: 'var(--bg-tile)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14 }}>
            <span className="lp-badge" style={{ marginRight: 8, fontSize: 10 }}>
              {faq.category}
            </span>
            {faq.question}
          </summary>
          <p style={{ margin: '10px 0 0', fontSize: 13.5, color: 'var(--ink-muted)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
            {faq.answer}
          </p>
        </details>
      ))}
    </div>
  );
}

export function FaqPage() {
  const { locale } = useApp();
  return (
    <section className="lp-card">
      <h1 style={{ margin: '0 0 4px', fontSize: 24 }}>{t(locale, 'faq.title')}</h1>
      <p style={{ margin: '0 0 18px', fontSize: 14, color: 'var(--ink-muted)' }}>{t(locale, 'faq.subtitle')}</p>
      <FaqListBlock placement="all" />
    </section>
  );
}

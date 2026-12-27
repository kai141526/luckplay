import { useApp } from '../../app/store';
import { t } from '../../i18n';

export function HowItWorks() {
  const { locale } = useApp();

  const steps = [
    {
      num: '01',
      title: t(locale, 'home.howStep1Title'),
      desc: t(locale, 'home.howStep1Desc'),
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="3" width="16" height="18" rx="2.5" />
          <path d="M4 8h16" />
          <path d="M9 13h6" />
        </svg>
      ),
    },
    {
      num: '02',
      title: t(locale, 'home.howStep2Title'),
      desc: t(locale, 'home.howStep2Desc'),
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      ),
    },
    {
      num: '03',
      title: t(locale, 'home.howStep3Title'),
      desc: t(locale, 'home.howStep3Desc'),
      icon: (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
          <path d="m3.3 7 8.7 5 8.7-5" />
          <path d="M12 22V12" />
        </svg>
      ),
    },
  ];

  return (
    <section className="lp-how-section">
      <div className="lp-sec-head">
        <div className="lp-sec-title-wrap">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <h2>{t(locale, 'home.howTitle')}</h2>
        </div>
      </div>

      <div className="lp-how-grid">
        {steps.map((s) => (
          <article key={s.num} className="lp-how-card">
            <div className="lp-how-card-head">
              <span className="lp-how-step-badge num">{s.num}</span>
              <span className="lp-how-card-ico">{s.icon}</span>
            </div>
            <h3>{s.title}</h3>
            <p className="lp-muted">{s.desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

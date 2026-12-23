import { useApp } from '../../app/store';
import { t } from '../../i18n';

export function HowItWorks() {
  const { locale } = useApp();

  const steps = [
    {
      num: '01',
      title: t(locale, 'home.howStep1Title'),
      desc: t(locale, 'home.howStep1Desc'),
    },
    {
      num: '02',
      title: t(locale, 'home.howStep2Title'),
      desc: t(locale, 'home.howStep2Desc'),
    },
    {
      num: '03',
      title: t(locale, 'home.howStep3Title'),
      desc: t(locale, 'home.howStep3Desc'),
    },
  ];

  return (
    <section className="lp-how-section">
      <div className="lp-section-head">
        <div>
          <span className="lp-kicker">{t(locale, 'home.howKicker')}</span>
          <h2>{t(locale, 'home.howTitle')}</h2>
        </div>
      </div>

      <div className="lp-how-grid">
        {steps.map((s) => (
          <article key={s.num} className="lp-how-card">
            <span className="lp-how-num mono">{s.num}</span>
            <h3>{s.title}</h3>
            <p className="lp-muted">{s.desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

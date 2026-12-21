import { useState } from 'react';
import { t, type WebLocale } from '../i18n';
import { serverNowMs } from './serverClock';

const LOCALES: WebLocale[] = ['th', 'en', 'zh-Hans', 'zh-Hant'];

export function App() {
  const [locale, setLocale] = useState<WebLocale>('en');

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24, maxWidth: 720, margin: '0 auto' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>{t(locale, 'app.title')}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          {LOCALES.map((loc) => (
            <button key={loc} type="button" onClick={() => setLocale(loc)} disabled={loc === locale}>
              {loc}
            </button>
          ))}
        </div>
      </header>
      <p>{t(locale, 'app.bootstrap')}</p>
      <p style={{ color: '#666', fontSize: 13 }}>
        {t(locale, 'status.health')}: UTC ms {serverNowMs()}
      </p>
    </main>
  );
}

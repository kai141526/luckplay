import { useState } from 'react';
import { t, type AdminLocale } from '../i18n';
import { serverNowMs } from './serverClock';

const ADMIN_LOCALES: AdminLocale[] = ['zh-Hans', 'zh-Hant', 'en'];

export function App() {
  const [locale, setLocale] = useState<AdminLocale>('zh-Hans');

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24, maxWidth: 800, margin: '0 auto' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>{t(locale, 'admin.title')}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          {ADMIN_LOCALES.map((loc) => (
            <button key={loc} type="button" onClick={() => setLocale(loc)} disabled={loc === locale}>
              {loc}
            </button>
          ))}
        </div>
      </header>
      <p>{t(locale, 'admin.bootstrap')}</p>
      <p style={{ color: '#666', fontSize: 13 }}>Server Clock UTC ms: {serverNowMs()}</p>
    </main>
  );
}

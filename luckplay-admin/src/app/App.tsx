import { useEffect, useState } from 'react';
import { t, type AdminLocale } from '../i18n';
import { adminFetch, type Operator, type Site } from './api';
import { serverNowMs } from './serverClock';
import { LoginPage } from '../modules/auth/LoginPage';
import { SiteConfigPage } from '../modules/site-config/SiteConfigPage';
import { FxRatesPage } from '../modules/fx-rates/FxRatesPage';

const ADMIN_LOCALES: AdminLocale[] = ['zh-Hans', 'zh-Hant', 'en'];
type AdminTab = 'sites' | 'fx';

export function App() {
  const [locale, setLocale] = useState<AdminLocale>('zh-Hans');
  const [operator, setOperator] = useState<Operator | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [sites, setSites] = useState<Site[]>([]);
  const [activeSite, setActiveSite] = useState('');
  const [tab, setTab] = useState<AdminTab>('sites');

  async function loadSites() {
    try {
      const res = await adminFetch<{ items: Site[] }>('/api/v1/admin/sites');
      const items = res.items ?? [];
      setSites(items);
      if (items.length > 0 && !items.some((s) => s.site_code === activeSite)) {
        setActiveSite(items[0].site_code);
      }
    } catch {
      setSites([]);
    }
  }

  useEffect(() => {
    adminFetch<{ operator: Operator }>('/api/v1/admin/auth/me')
      .then((res) => {
        setOperator(res.operator);
        void loadSites();
      })
      .catch(() => setOperator(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  async function handleLogout() {
    await adminFetch('/api/v1/admin/auth/logout', { method: 'POST' }).catch(() => {});
    setOperator(null);
    setSites([]);
  }

  if (checkingAuth) {
    return <div style={{ padding: 32, fontFamily: 'system-ui, sans-serif' }}>验证管理会话中...</div>;
  }

  if (!operator) {
    return (
      <LoginPage
        onLoggedIn={(res) => {
          setOperator(res.operator);
          void loadSites();
        }}
      />
    );
  }

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 20, maxWidth: 1120, margin: '0 auto' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: 12, marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20 }}>{t(locale, 'admin.title')}</h1>
          <div style={{ fontSize: 12, color: '#64748b' }}>
            操作员：{operator.display_name}（op:{operator.id}）｜ 服务器 UTC ms: {serverNowMs()}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label style={{ fontSize: 13 }}>
            站点：
            <select value={activeSite} onChange={(e) => setActiveSite(e.target.value)}>
              {sites.length === 0 && <option value="">暂无站点</option>}
              {sites.map((s) => (
                <option key={s.site_code} value={s.site_code}>
                  {s.site_code} ({s.currency} · {s.iana_timezone})
                </option>
              ))}
            </select>
          </label>
          {ADMIN_LOCALES.map((loc) => (
            <button key={loc} type="button" onClick={() => setLocale(loc)} disabled={loc === locale}>
              {loc}
            </button>
          ))}
          <button type="button" onClick={handleLogout}>退出登录</button>
        </div>
      </header>

      <nav style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
        <button type="button" onClick={() => setTab('sites')} disabled={tab === 'sites'}>
          多国站点 &amp; 业务策略
        </button>
        <button type="button" onClick={() => setTab('fx')} disabled={tab === 'fx'}>
          双边汇率 &amp; 双签审批
        </button>
      </nav>

      {tab === 'sites' ? (
        <SiteConfigPage sites={sites} activeSite={activeSite} onSitesChanged={() => void loadSites()} />
      ) : (
        <FxRatesPage activeSite={activeSite} />
      )}
    </main>
  );
}

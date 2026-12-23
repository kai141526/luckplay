import { NavLink, Outlet, useNavigate } from 'react-router';
import { formatMinorAmount } from '../../app/api';
import { useApp, type ThemeMode } from '../../app/store';
import { LOCALE_LABELS, t, type WebLocale } from '../../i18n';
import { AuthModal } from '../auth/AuthModal';

export function ShellLayout() {
  const {
    bootstrap,
    bootstrapLoading,
    bootstrapError,
    locale,
    menuLocales,
    setLocale,
    themeMode,
    resolvedTheme,
    setThemeMode,
    user,
    wallet,
    openAuthModal,
    logout,
  } = useApp();
  const navigate = useNavigate();

  const logoSrc =
    resolvedTheme === 'light' ? '/assets/brands/luckplay-lockup-light.svg' : '/assets/brands/luckplay-lockup-dark.svg';

  const balanceLabel = wallet
    ? formatMinorAmount(wallet.playable_balance_minor, wallet.display_decimals, wallet.display_symbol, wallet.currency)
    : bootstrap
      ? formatMinorAmount(0, bootstrap.display_decimals, bootstrap.display_symbol, bootstrap.currency)
      : '--';

  return (
    <div className="lp-app">
      <header className="lp-topbar">
        <div className="lp-topbar-inner">
          <NavLink to="/packs" className="lp-brand" aria-label="Luckplay Home">
            <img src={logoSrc} alt="Luckplay" />
          </NavLink>

          <nav className="lp-nav" aria-label="Primary Navigation">
            <NavLink to="/packs" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.packs')}
            </NavLink>
            <NavLink to="/vault" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.vault')}
            </NavLink>
            <NavLink to="/orders" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.orders')}
            </NavLink>
            <NavLink to="/rewards" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.rewards')}
            </NavLink>
            <NavLink to="/cashier" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.cashier')}
            </NavLink>
          </nav>

          <div className="lp-actions">
            {/* 4-language selector ordered strictly by cnf_sites.languages_json */}
            <select
              aria-label="Language"
              className="lp-select"
              value={locale}
              onChange={(e) => setLocale(e.target.value as WebLocale)}
            >
              {menuLocales.map((loc) => (
                <option key={loc} value={loc}>
                  {LOCALE_LABELS[loc]}
                </option>
              ))}
            </select>

            {/* Style B Theme Switcher (Dark / Light / Auto) */}
            <select
              aria-label="Theme"
              className="lp-select"
              value={themeMode}
              onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
            >
              <option value="dark">{t(locale, 'theme.dark')}</option>
              <option value="light">{t(locale, 'theme.light')}</option>
              <option value="auto">{t(locale, 'theme.auto')}</option>
            </select>

            {user ? (
              <>
                <div className="lp-balance-chip" title={user.public_uid}>
                  <span className="num">{balanceLabel}</span>
                  <button
                    type="button"
                    className="lp-balance-topup"
                    onClick={() => navigate('/cashier')}
                  >
                    + {t(locale, 'wallet.topUp')}
                  </button>
                </div>
                <span className="lp-pill mono" title={t(locale, 'auth.sessionActive')}>
                  {user.public_uid}
                </span>
                <button type="button" className="lp-pill" onClick={() => void logout(false)}>
                  {t(locale, 'auth.logout')}
                </button>
              </>
            ) : (
              <button type="button" className="lp-btn-primary" onClick={openAuthModal}>
                {t(locale, 'auth.signIn')}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="lp-main">
        {bootstrapLoading ? (
          <div className="lp-card" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>
            Loading...
          </div>
        ) : bootstrapError || !bootstrap ? (
          <section className="lp-card" style={{ maxWidth: 640, margin: '0 auto' }}>
            <div className="lp-banner-warn">
              <strong>{t(locale, 'shell.siteClosedTitle')}</strong>
              <div style={{ marginTop: 6 }}>{t(locale, 'shell.siteClosedDesc')}</div>
            </div>
          </section>
        ) : (
          <>
            <div style={{ marginBottom: 14, fontSize: 12, color: 'var(--ink-muted)' }} className="mono">
              {t(locale, 'shell.siteMeta', {
                site: bootstrap.site_code,
                currency: bootstrap.currency,
                tz: bootstrap.iana_timezone,
              })}
            </div>
            <Outlet />
          </>
        )}
      </main>

      <AuthModal />
    </div>
  );
}

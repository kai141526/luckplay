import { NavLink, Outlet, useNavigate } from 'react-router';
import { formatMinorAmount } from '../../app/api';
import { useApp, type ThemeMode } from '../../app/store';
import { LOCALE_LABELS, t, type WebLocale } from '../../i18n';
import { AuthModal } from '../auth/AuthModal';
import { PhoneVerifyModal } from '../auth/PhoneVerifyModal';
import { AnnouncementPopupModal } from '../notifications/AnnouncementPopupModal';
import { NotificationBellDrawer } from '../notifications/NotificationBellDrawer';
import { formatBpsPercent } from '../rewards/rewardsUtils';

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
    rewardsHub,
    verificationStatus,
    openAuthModal,
    openPhoneVerifyModal,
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
            <NavLink to="/rewards" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`} style={{ position: 'relative' }}>
              {t(locale, 'nav.rewards')}
              {rewardsHub?.has_claimable_reward && (
                <span
                  aria-label="Claimable reward"
                  style={{
                    position: 'absolute',
                    top: 6,
                    right: 4,
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: '#ef4444',
                  }}
                />
              )}
            </NavLink>
            <NavLink to="/cashier" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.cashier')}
            </NavLink>
            <NavLink to="/faq" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              {t(locale, 'nav.faq')}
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
                <NotificationBellDrawer />
                <button
                  type="button"
                  className="lp-pill mono"
                  title={t(locale, 'nav.profile')}
                  onClick={() => navigate('/profile')}
                >
                  {user.public_uid}
                </button>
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
            {user && verificationStatus?.verification_required && (
              <div
                style={{
                  marginBottom: 14,
                  padding: '10px 14px',
                  borderRadius: 12,
                  border: '1px solid rgba(245, 158, 11, 0.5)',
                  background: 'rgba(245, 158, 11, 0.12)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  fontSize: 13,
                }}
              >
                <strong>{t(locale, 'phone.bannerPrompt')}</strong>
                <button
                  type="button"
                  className="lp-btn-primary"
                  style={{ padding: '5px 12px', fontSize: 12 }}
                  onClick={() => openPhoneVerifyModal('bind')}
                >
                  {t(locale, 'phone.verifyNowBtn')}
                </button>
              </div>
            )}
            {bootstrap && rewardsHub?.first_deposit?.show_top_banner_hint && (
              <div
                style={{
                  marginBottom: 14,
                  padding: '10px 14px',
                  borderRadius: 12,
                  border: '1px solid rgba(212, 175, 55, 0.45)',
                  background: 'linear-gradient(90deg, rgba(212,175,55,0.16), rgba(212,175,55,0.04))',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  fontSize: 13,
                }}
              >
                <strong>
                  {t(locale, 'rewards.firstDepositBanner', {
                    pct: formatBpsPercent(rewardsHub.first_deposit.bonus_bps),
                    max: formatMinorAmount(
                      rewardsHub.first_deposit.max_bonus_minor,
                      bootstrap.display_decimals,
                      bootstrap.display_symbol,
                      bootstrap.currency,
                    ),
                  })}
                  {rewardsHub.first_deposit.bonus_shipping_vouchers > 0
                    ? t(locale, 'rewards.firstDepositBannerShip', {
                        count: String(rewardsHub.first_deposit.bonus_shipping_vouchers),
                      })
                    : ''}
                </strong>
                <button type="button" className="lp-btn-primary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={() => navigate('/cashier')}>
                  {t(locale, 'rewards.goTopup')}
                </button>
              </div>
            )}
            <Outlet />
          </>
        )}
      </main>

      <AuthModal />
      <PhoneVerifyModal />
      <AnnouncementPopupModal />
    </div>
  );
}

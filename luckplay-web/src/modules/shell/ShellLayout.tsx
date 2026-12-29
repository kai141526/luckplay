import { LpSelect } from '../../shared/LpSelect';
import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { formatMinorAmount } from '../../app/api';
import { useApp, type ThemeMode } from '../../app/store';
import { LOCALE_LABELS, t, type WebLocale } from '../../i18n';
import {
  LobbyPageSkeleton,
  OrdersListSkeleton,
  PackDetailSkeleton,
  VaultPageSkeleton,
} from '../../shared/PageSkeletons';
import { AddressBookModal } from '../addresses/AddressBookModal';
import { AuthModal } from '../auth/AuthModal';
import { PhoneVerifyModal } from '../auth/PhoneVerifyModal';
import { PayoutAccountsModal } from '../cashout/PayoutAccountsModal';
import { FairnessModal } from '../fairness/FairnessModal';
import { AnnouncementPopupModal } from '../notifications/AnnouncementPopupModal';
import { NotificationBellDrawer } from '../notifications/NotificationBellDrawer';
import { renderPixelAvatarDataURI } from '../profile/pixelAvatars';
import { formatBpsPercent } from '../rewards/rewardsUtils';
import { AccountDrawer } from './AccountDrawer';

const PacksIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="3" width="16" height="18" rx="2.5" />
    <path d="M4 8h16" />
    <path d="M9 13h6" />
  </svg>
);

const VaultIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
    <path d="m3.3 7 8.7 5 8.7-5" />
    <path d="M12 22V12" />
  </svg>
);

const RewardsIcon = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="8" width="18" height="4" rx="1" />
    <path d="M12 8v13" />
    <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
    <path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" />
  </svg>
);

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
    profile,
    vaultCount,
    wallet,
    rewardsHub,
    verificationStatus,
    openAuthModal,
    openPhoneVerifyModal,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [fairnessModalOpen, setFairnessModalOpen] = useState(false);

  const logoSrc =
    resolvedTheme === 'light' ? '/assets/brands/luckplay-lockup-light.svg' : '/assets/brands/luckplay-lockup-dark.svg';

  const avatarSrc =
    profile?.avatar_kind === 'UPLOAD' && profile.avatar_media_url
      ? profile.avatar_media_url
      : renderPixelAvatarDataURI(profile?.avatar_preset_id || 'px-01');

  const balanceLabel = wallet
    ? formatMinorAmount(wallet.playable_balance_minor, wallet.display_decimals, wallet.display_symbol, wallet.currency)
    : bootstrap
      ? formatMinorAmount(0, bootstrap.display_decimals, bootstrap.display_symbol, bootstrap.currency)
      : '--';

  const hasFirstDepositPerk = Boolean(rewardsHub?.first_deposit?.show_top_banner_hint);

  return (
    <div className="lp-app">
      <header className="lp-topbar">
        <div className="lp-topbar-inner">
          <div className="lp-header-left">
            <NavLink to="/packs" className="lp-brand" aria-label="Luckplay Home">
              <img src={logoSrc} alt="Luckplay" />
            </NavLink>
          </div>

          <nav className="lp-nav" aria-label="Primary Navigation">
            <NavLink to="/packs" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              <PacksIcon />
              <span>{t(locale, 'nav.packs')}</span>
            </NavLink>
            <NavLink to="/vault" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              <VaultIcon />
              <span>{t(locale, 'nav.vault')}</span>
              {user && <span className="lp-nav-count num">{vaultCount}</span>}
            </NavLink>
            <NavLink to="/rewards" className={({ isActive }) => `lp-nav-link ${isActive ? 'active' : ''}`}>
              <RewardsIcon />
              <span>{t(locale, 'nav.rewards')}</span>
              {rewardsHub?.has_claimable_reward && (
                <span className="lp-nav-ready-dot" aria-label="Claimable reward" />
              )}
            </NavLink>
          </nav>

          <div className="lp-actions">
            <div className="lp-lang-pill" title="Display language">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                <path d="M2 12h20" />
              </svg>
              <LpSelect
                aria-label="Language"
                className="lp-lang-select"
                value={locale}
                onChange={(e) => setLocale(e.target.value as WebLocale)}
              >
                {menuLocales.map((loc) => (
                  <option key={loc} value={loc}>
                    {LOCALE_LABELS[loc]}
                  </option>
                ))}
              </LpSelect>
            </div>

            {user ? (
              <>
                <div className="lp-wallet-glass-group">
                  <button
                    type="button"
                    className="lp-balance-pill num"
                    title={t(locale, 'wallet.balance')}
                    onClick={() => navigate('/cashier')}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
                      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
                    </svg>
                    <span>{balanceLabel}</span>
                  </button>
                  <button
                    type="button"
                    className={`lp-deposit-cta${hasFirstDepositPerk ? ' is-first-perk' : ''}`}
                    onClick={() => navigate('/cashier')}
                  >
                    {t(locale, 'wallet.topUp')}
                  </button>
                </div>

                <NotificationBellDrawer />

                <button
                  type="button"
                  className="lp-avatar-btn"
                  aria-label={t(locale, 'drawer.openAccount')}
                  aria-controls="lp-account-drawer"
                  aria-expanded={drawerOpen}
                  title={profile?.display_name || user.public_uid}
                  onClick={() => setDrawerOpen(true)}
                >
                  <img src={avatarSrc} alt={profile?.display_name || user.public_uid} />
                </button>
              </>
            ) : (
              <div className="lp-guest-actions">
                <button type="button" className="lp-btn-ghost lp-guest-login" onClick={openAuthModal}>
                  {t(locale, 'auth.loginShort')}
                </button>
                <button type="button" className="lp-btn-ceramic lp-guest-signup" onClick={openAuthModal}>
                  {t(locale, 'auth.signupShort')}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="lp-main">
        {bootstrapLoading ? (
          location.pathname.startsWith('/vault') ? (
            <VaultPageSkeleton />
          ) : location.pathname.startsWith('/orders') ? (
            <OrdersListSkeleton />
          ) : /^\/packs\/.+/.test(location.pathname) ? (
            <PackDetailSkeleton />
          ) : (
            <LobbyPageSkeleton />
          )
        ) : bootstrapError || !bootstrap ? (
          <section className="lp-card" style={{ maxWidth: 640, margin: '0 auto' }}>
            <div className="lp-banner-warn">
              <strong>{t(locale, 'shell.siteClosedTitle')}</strong>
              <div style={{ marginTop: 6 }}>{t(locale, 'shell.siteClosedDesc')}</div>
            </div>
          </section>
        ) : (
          <>
            {user && verificationStatus?.verification_required && (
              <div className="lp-alert-strip is-warn">
                <strong>{t(locale, 'phone.bannerPrompt')}</strong>
                <button
                  type="button"
                  className="lp-btn-primary lp-btn-sm"
                  onClick={() => openPhoneVerifyModal('bind')}
                >
                  {t(locale, 'phone.verifyNowBtn')}
                </button>
              </div>
            )}
            {bootstrap && rewardsHub?.first_deposit?.show_top_banner_hint && (
              <div className="lp-alert-strip is-gold">
                <strong>
                  {t(locale, 'rewards.firstDepositBanner', {
                    pct: formatBpsPercent(rewardsHub.first_deposit.bonus_bps),
                    min: formatMinorAmount(rewardsHub.first_deposit.min_qualifying_minor, bootstrap.display_decimals, bootstrap.display_symbol, bootstrap.currency),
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
                <button
                  type="button"
                  className="lp-btn-ceramic lp-btn-sm"
                  onClick={() => navigate('/cashier')}
                >
                  {t(locale, 'rewards.goTopup')}
                </button>
              </div>
            )}
            <Outlet />
          </>
        )}
      </main>

      <footer className="lp-site-footer">
        <div className="lp-footer-brand-zone">
          <img src={logoSrc} alt="Luckplay" className="lp-footer-logo" />
          {bootstrap && (
            <span className="lp-footer-region-tag mono">
              {bootstrap.site_code} · {bootstrap.currency}
            </span>
          )}
        </div>

        <nav className="lp-footer-nav" aria-label="Footer navigation">
          <button type="button" className="lp-footer-link" onClick={() => navigate('/packs')}>
            {t(locale, 'nav.packs')}
          </button>
          <button type="button" className="lp-footer-link" onClick={() => navigate('/vault')}>
            {t(locale, 'nav.vault')}
          </button>
          <button type="button" className="lp-footer-link" onClick={() => navigate('/rewards')}>
            {t(locale, 'nav.rewards')}
          </button>
          <button type="button" className="lp-footer-link" onClick={() => setFairnessModalOpen(true)}>
            {t(locale, 'footer.fairness')}
          </button>
          <button type="button" className="lp-footer-link" onClick={() => navigate('/faq')}>
            {t(locale, 'footer.faq')}
          </button>
        </nav>

        <div className="lp-footer-tools">
          <div className="lp-theme-seg" role="group" aria-label="Color theme">
            {(['auto', 'dark', 'light'] as ThemeMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`lp-theme-btn${themeMode === mode ? ' active' : ''}`}
                aria-pressed={themeMode === mode}
                onClick={() => setThemeMode(mode)}
              >
                {t(locale, `theme.${mode}`)}
              </button>
            ))}
          </div>
        </div>
      </footer>

      <nav className="lp-mobile-dock" aria-label="Mobile navigation">
        <NavLink to="/packs" className={({ isActive }) => `lp-dock-btn${isActive ? ' active' : ''}`}>
          <PacksIcon />
          <span>{t(locale, 'nav.packs')}</span>
        </NavLink>
        <NavLink to="/vault" className={({ isActive }) => `lp-dock-btn${isActive ? ' active' : ''}`}>
          <span className="lp-dock-icon">
            <VaultIcon />
            {user && <span className="lp-nav-count num">{vaultCount}</span>}
          </span>
          <span>{t(locale, 'nav.vault')}</span>
        </NavLink>
        <NavLink to="/rewards" className={({ isActive }) => `lp-dock-btn${isActive ? ' active' : ''}`}>
          <span className="lp-dock-icon">
            <RewardsIcon />
            {rewardsHub?.has_claimable_reward && <span className="lp-nav-ready-dot" aria-hidden="true" />}
          </span>
          <span>{t(locale, 'nav.rewards')}</span>
        </NavLink>
      </nav>

      <AccountDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onOpenPayoutAccounts={() => setPayoutModalOpen(true)}
        onOpenAddressBook={() => setAddressModalOpen(true)}
        onOpenFairness={() => setFairnessModalOpen(true)}
      />

      {user && (
        <>
          <PayoutAccountsModal open={payoutModalOpen} onClose={() => setPayoutModalOpen(false)} />
          <AddressBookModal open={addressModalOpen} onClose={() => setAddressModalOpen(false)} />
        </>
      )}
      <FairnessModal open={fairnessModalOpen} onClose={() => setFairnessModalOpen(false)} />
      <AuthModal />
      <PhoneVerifyModal />
      <AnnouncementPopupModal />
    </div>
  );
}

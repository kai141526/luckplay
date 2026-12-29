import { LpSelect } from '../../shared/LpSelect';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { formatMinorAmount } from '../../app/api';
import { useApp, type ThemeMode } from '../../app/store';
import { LOCALE_LABELS, t, type WebLocale } from '../../i18n';
import { renderPixelAvatarDataURI } from '../profile/pixelAvatars';

interface AccountDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenPayoutAccounts: () => void;
  onOpenAddressBook: () => void;
  onOpenFairness: () => void;
}

const ChevRight = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 18 6-6-6-6" />
  </svg>
);

export function AccountDrawer({
  open,
  onClose,
  onOpenPayoutAccounts,
  onOpenAddressBook,
  onOpenFairness,
}: AccountDrawerProps) {
  const {
    bootstrap,
    locale,
    menuLocales,
    setLocale,
    themeMode,
    setThemeMode,
    user,
    profile,
    wallet,
    logout,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('lp-drawer-open');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('lp-drawer-open');
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!user) return null;

  const avatarSrc =
    profile?.avatar_kind === 'UPLOAD' && profile.avatar_media_url
      ? profile.avatar_media_url
      : renderPixelAvatarDataURI(profile?.avatar_preset_id || 'px-01');

  const displayHandle = profile?.display_name || user.public_uid;
  const balanceLabel = wallet
    ? formatMinorAmount(wallet.playable_balance_minor, wallet.display_decimals, wallet.display_symbol, wallet.currency)
    : bootstrap
      ? formatMinorAmount(0, bootstrap.display_decimals, bootstrap.display_symbol, bootstrap.currency)
      : '—';

  const currencyLabel = bootstrap?.currency ? `${bootstrap.currency} · USDT` : t(locale, 'drawer.depositLabel');

  const jumpTo = (path: string) => {
    onClose();
    navigate(path);
  };

  const handleSignOut = async (allDevices: boolean) => {
    onClose();
    await logout(allDevices);
  };

  const content = (
    <>
      <div
        className={`lp-drawer-scrim${open ? ' open' : ''}`}
        aria-hidden={!open}
        onClick={onClose}
      />
      <aside
        id="lp-account-drawer"
        className={`lp-account-drawer${open ? ' open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lp-drawer-account-title"
        aria-hidden={!open}
      >
        <div className="lp-drw-head">
          <h2 id="lp-drawer-account-title">{t(locale, 'drawer.account')}</h2>
          <button
            type="button"
            className="lp-drw-close-btn"
            aria-label={t(locale, 'drawer.close')}
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        <div className="lp-drw-body">
          <div className="lp-drw-wallet-card">
            <button
              type="button"
              className="lp-drw-id-row"
              title={t(locale, 'drawer.profileSecurity')}
              onClick={() => jumpTo('/profile')}
            >
              <span className="lp-avatar-btn lp-drw-avatar" aria-hidden="true">
                <img src={avatarSrc} alt="" />
              </span>
              <span className="lp-drw-user-meta">
                <span className="lp-drw-user-handle">{displayHandle}</span>
                <span className="lp-drw-user-sub mono">
                  UID {user.public_uid} · {user.site_code}
                </span>
              </span>
              <span className="lp-drw-chev">
                <ChevRight />
              </span>
            </button>

            <div>
              <div className="lp-drw-micro-lbl">{t(locale, 'drawer.walletBalance')}</div>
              <div className="lp-drw-balance-val num">{balanceLabel}</div>
            </div>

            <div className="lp-drw-qa-grid">
              <button
                type="button"
                className="lp-drw-qa-tile"
                onClick={() => jumpTo('/cashier')}
              >
                <div>
                  <span className="lp-drw-qa-kicker">{t(locale, 'drawer.depositKicker')}</span>
                  <span className="lp-drw-qa-label">{currencyLabel}</span>
                </div>
                <span className="lp-drw-qa-arrow" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 7 7 17" />
                    <path d="M17 17H7V7" />
                  </svg>
                </span>
              </button>

              <button
                type="button"
                className="lp-drw-qa-tile"
                onClick={() => jumpTo('/vault')}
              >
                <div>
                  <span className="lp-drw-qa-kicker">{t(locale, 'drawer.cashoutKicker')}</span>
                  <span className="lp-drw-qa-label">{t(locale, 'drawer.cashoutLabel')}</span>
                </div>
                <span className="lp-drw-qa-arrow" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 17 17 7" />
                    <path d="M7 7h10v10" />
                  </svg>
                </span>
              </button>
            </div>
          </div>

          <nav className="lp-drw-nav" aria-label="Account sections">
            <div className="lp-drw-group">
              <div className="lp-drw-group-lbl">{t(locale, 'drawer.groupAccount')}</div>

              <button
                type="button"
                className={`lp-drw-row${location.pathname === '/orders' ? ' active' : ''}`}
                onClick={() => jumpTo('/orders')}
              >
                <span className="lp-drw-row-left">
                  <span className="lp-drw-ico-box" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="16" rx="2" />
                      <path d="M7 9h10" />
                      <path d="M7 13h7" />
                    </svg>
                  </span>
                  <span>{t(locale, 'nav.orders')}</span>
                </span>
                <span className="lp-drw-row-right">
                  <span className="lp-drw-chev"><ChevRight /></span>
                </span>
              </button>

              <button
                type="button"
                className="lp-drw-row"
                onClick={() => {
                  onClose();
                  onOpenPayoutAccounts();
                }}
              >
                <span className="lp-drw-row-left">
                  <span className="lp-drw-ico-box" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" />
                      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
                    </svg>
                  </span>
                  <span>{t(locale, 'drawer.payoutMethods')}</span>
                </span>
                <span className="lp-drw-row-right">
                  <span className="lp-drw-chev"><ChevRight /></span>
                </span>
              </button>

              <button
                type="button"
                className="lp-drw-row"
                onClick={() => {
                  onClose();
                  onOpenAddressBook();
                }}
              >
                <span className="lp-drw-row-left">
                  <span className="lp-drw-ico-box" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                      <circle cx="12" cy="10" r="3" />
                    </svg>
                  </span>
                  <span>{t(locale, 'drawer.shippingAddresses')}</span>
                </span>
                <span className="lp-drw-row-right">
                  <span className="lp-drw-chev"><ChevRight /></span>
                </span>
              </button>
            </div>

            <div className="lp-drw-group">
              <div className="lp-drw-group-lbl">{t(locale, 'drawer.groupPerks')}</div>

              <button
                type="button"
                className={`lp-drw-row${location.pathname === '/rewards' ? ' active' : ''}`}
                onClick={() => jumpTo('/rewards')}
              >
                <span className="lp-drw-row-left">
                  <span className="lp-drw-ico-box" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" />
                      <path d="M13 5v2" />
                      <path d="M13 17v2" />
                      <path d="M13 11v2" />
                    </svg>
                  </span>
                  <span>{t(locale, 'drawer.myVouchers')}</span>
                </span>
                <span className="lp-drw-row-right">
                  <span className="lp-drw-chev"><ChevRight /></span>
                </span>
              </button>

              <button
                type="button"
                className="lp-drw-row"
                onClick={() => jumpTo('/rewards')}
              >
                <span className="lp-drw-row-left">
                  <span className="lp-drw-ico-box" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <line x1="19" x2="19" y1="8" y2="14" />
                      <line x1="22" x2="16" y1="11" y2="11" />
                    </svg>
                  </span>
                  <span>{t(locale, 'drawer.inviteFriends')}</span>
                </span>
                <span className="lp-drw-row-right">
                  <span className="lp-drw-badge is-accent">+5%</span>
                  <span className="lp-drw-chev"><ChevRight /></span>
                </span>
              </button>

              <button
                type="button"
                className="lp-drw-row"
                onClick={() => {
                  onClose();
                  onOpenFairness();
                }}
              >
                <span className="lp-drw-row-left">
                  <span className="lp-drw-ico-box" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                  </span>
                  <span>{t(locale, 'drawer.provablyFair')}</span>
                </span>
                <span className="lp-drw-row-right">
                  <span className="lp-drw-chev"><ChevRight /></span>
                </span>
              </button>
            </div>
          </nav>
        </div>

        <div className="lp-drw-foot">
          <div className="lp-drw-pref-row">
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
            <div className="lp-drw-lang-box">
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
          </div>

          <div className="lp-drw-foot-links">
            <button
              type="button"
              className="lp-btn-ghost lp-drw-signout-btn"
              onClick={() => void handleSignOut(false)}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" x2="9" y1="12" y2="12" />
              </svg>
              <span>{t(locale, 'auth.logout')}</span>
            </button>
            <button
              type="button"
              className="lp-drw-logout-all"
              onClick={() => void handleSignOut(true)}
            >
              {t(locale, 'auth.logoutAll')}
            </button>
          </div>
        </div>
      </aside>
    </>
  );

  return createPortal(content, document.body);
}

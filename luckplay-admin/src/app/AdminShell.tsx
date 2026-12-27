import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t, type AdminLocale } from '../i18n';
import { hasPerm, type Operator, type Site } from './api';
import { ADMIN_NAV_GROUPS, findNavItem, type AdminViewId } from './menuConfig';
import { serverNowMs } from './serverClock';
import { NotificationBell } from '../modules/notifications/NotificationBell';
import type { DeepLinkJumpBanner, NotificationSummary } from '../modules/notifications/notificationsApi';
import { AdminTableEnhancer } from '../shared/AdminTableEnhancer';
import { useAdminFeedback } from '../shared/ConfirmProvider';

const ADMIN_LOCALES: AdminLocale[] = ['zh-Hans', 'zh-Hant', 'en'];

interface AdminShellProps {
  locale: AdminLocale;
  onLocaleChange: (loc: AdminLocale) => void;
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
  onSiteChange: (siteCode: string) => void;
  activeView: AdminViewId;
  onViewChange: (view: AdminViewId) => void;
  notifRefreshSignal: number;
  onJumpToAlert: (banner: DeepLinkJumpBanner) => void;
  onLogout: () => void;
  children: ReactNode;
}

export function AdminShell({
  locale,
  onLocaleChange,
  operator,
  perms,
  sites,
  activeSite,
  onSiteChange,
  activeView,
  onViewChange,
  notifRefreshSignal,
  onJumpToAlert,
  onLogout,
  children,
}: AdminShellProps) {
  const { checkLeaveGuard } = useAdminFeedback();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [showBackTop, setShowBackTop] = useState(false);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const navRef = useRef<HTMLElement | null>(null);
  const savedNavScrollRef = useRef(0);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const g of ADMIN_NAV_GROUPS) {
      init[g.id] = Boolean(g.defaultOpen);
    }
    return init;
  });
  const [utcDisplay, setUtcDisplay] = useState(() => formatUtcClock(serverNowMs()));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setUtcDisplay(formatUtcClock(serverNowMs()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Preserve sidebar scroll position across view switches & dynamic menu/permission refreshes;
  // only reset the right main window scroll when switching pages.
  useLayoutEffect(() => {
    if (navRef.current && navRef.current.scrollTop !== savedNavScrollRef.current) {
      navRef.current.scrollTop = savedNavScrollRef.current;
    }
  });

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeView]);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      setShowBackTop(y > 160);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  async function safeNavigate(nextView: AdminViewId) {
    if (nextView === activeView) return;
    const ok = await checkLeaveGuard();
    if (!ok) return;
    onViewChange(nextView);
  }

  async function safeChangeSite(nextSite: string) {
    if (nextSite === activeSite) return;
    const ok = await checkLeaveGuard();
    if (!ok) return;
    onSiteChange(nextSite);
  }

  const currentNav = findNavItem(activeView);
  const currentSiteObj = sites.find((s) => s.site_code === activeSite) ?? null;

  function toggleGroup(groupId: string) {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  return (
    <div className="luka-shell">
      <AdminTableEnhancer />
      <aside className={`luka-sidebar${sidebarOpen ? '' : ' collapsed'}`} aria-label="Admin Navigation">
        <div className="luka-sb-head">
          <div className="luka-brand">
            <img src="/assets/brands/luckplay-symbol-cobalt.svg" alt="Luckplay" />
            <span>Luckplay</span>
            <span className="luka-brand-tag">Zone 5</span>
          </div>
          <button
            type="button"
            className="luka-icon-btn"
            onClick={() => setSidebarOpen(false)}
            title={t(locale, 'nav.collapse')}
            aria-label={t(locale, 'nav.collapse')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
        </div>

        <nav
          className="luka-sb-nav"
          ref={navRef}
          onScroll={(e) => {
            savedNavScrollRef.current = e.currentTarget.scrollTop;
          }}
        >
          {ADMIN_NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(
              (item) => item.status === 'planned' || hasPerm(operator, perms, item.requiredPerm),
            );
            if (visibleItems.length === 0) return null;
            const isOpen = Boolean(openGroups[group.id]);
            return (
              <div key={group.id}>
                <button
                  type="button"
                  className="luka-grp-btn"
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup(group.id)}
                >
                  <span className="luka-nav-left">{group.label[locale]}</span>
                  <span className={`luka-chevron${isOpen ? ' open' : ''}`} aria-hidden="true">
                    ▸
                  </span>
                </button>
                {isOpen && (
                  <div className="luka-grp-children">
                    {visibleItems.map((item) => {
                      const isActive = item.id === activeView;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`luka-nav-btn${isActive ? ' active' : ''}${item.status === 'planned' ? ' is-planned' : ''}`}
                          onClick={() => void safeNavigate(item.id)}
                        >
                          <span className="luka-nav-left">
                            {item.status === 'live' && <span className="luka-live-dot" aria-hidden="true" />}
                            <span>{item.label[locale]}</span>
                          </span>
                          {item.id === 'ops-notifications' && unreadNotifCount > 0 && (
                            <span className="luka-amber-badge luka-num-nowrap">
                              {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                            </span>
                          )}
                          {item.status === 'planned' && <span className="luka-slice-tag">{item.sliceTag}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="luka-sb-foot">
          <div className="luka-op-box">
            <span className="luka-op-name">
              {operator.display_name} ({operator.username})
            </span>
            <span className="luka-op-meta">
              {operator.is_super_admin ? 'SUPER_ADMIN' : `RBAC · ${perms.length} perms`} · op:{operator.id}
            </span>
          </div>
          <button type="button" className="luka-btn danger-ghost sm" onClick={onLogout}>
            {t(locale, 'nav.logout')}
          </button>
        </div>
      </aside>

      <div className="luka-main-wrap">
        <header className="luka-topbar">
          <div className="luka-top-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="luka-icon-btn"
                onClick={() => setSidebarOpen(true)}
                title={t(locale, 'nav.expand')}
                aria-label={t(locale, 'nav.expand')}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            )}
            <div className="luka-top-crumb">
              {currentNav && (
                <>
                  <span>{currentNav.group.label[locale]}</span>
                  <span aria-hidden="true">/</span>
                  <strong>{currentNav.item.label[locale]}</strong>
                  <span className={`l-badge ${currentNav.item.status === 'live' ? 'green' : 'gray'}`}>
                    {currentNav.item.sliceTag}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="luka-top-right">
            <select
              className="luka-scope-select"
              aria-label={t(locale, 'top.siteScope')}
              value={activeSite}
              onChange={(e) => void safeChangeSite(e.target.value)}
            >
              {sites.length === 0 && <option value="">{t(locale, 'top.noSite')}</option>}
              {sites.map((s) => (
                <option key={s.site_code} value={s.site_code}>
                  {s.site_code} · {s.currency} ({s.iana_timezone})
                </option>
              ))}
            </select>

            <span className="luka-solvency-pill" title="Zone 5 Internal Admin (:9443)">
              {currentSiteObj
                ? `${currentSiteObj.site_code} · ${currentSiteObj.is_enabled ? t(locale, 'status.enabled') : t(locale, 'status.disabled')}`
                : ':9443'}
            </span>

            <span className="luka-solvency-pill is-neutral luka-num-nowrap" title="Server UTC Clock">
              UTC {utcDisplay}
            </span>

            <NotificationBell
              operator={operator}
              perms={perms}
              activeSite={activeSite}
              locale={locale}
              refreshSignal={notifRefreshSignal}
              onSummaryChange={(sum: NotificationSummary) => setUnreadNotifCount(sum.unread_count)}
              onOpenCenter={() => void safeNavigate('ops-notifications')}
              onJumpToAlert={onJumpToAlert}
            />

            <div className="luka-lang-group" role="group" aria-label="Admin Language">
              {ADMIN_LOCALES.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  className={`luka-lang-btn${loc === locale ? ' active' : ''}`}
                  onClick={() => onLocaleChange(loc)}
                >
                  {loc === 'zh-Hans' ? '简' : loc === 'zh-Hant' ? '繁' : 'EN'}
                </button>
              ))}
            </div>
          </div>
        </header>

        <main className="luka-content">{children}</main>
      </div>
      <button
        type="button"
        className={`luka-back-top-btn${showBackTop ? ' is-visible' : ''}`}
        title="回到页面顶部"
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      >
        ↑ 回到顶部
      </button>
    </div>
  );
}

function formatUtcClock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

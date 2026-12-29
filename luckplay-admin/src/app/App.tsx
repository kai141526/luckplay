import { useEffect, useState } from 'react';
import { t, type AdminLocale } from '../i18n';
import { adminFetch, hasPerm, type AuthSessionData, type Operator, type Site } from './api';
import { AdminShell } from './AdminShell';
import { ADMIN_NAV_GROUPS, findNavItem, type AdminViewId } from './menuConfig';
import { LoginPage } from '../modules/auth/LoginPage';
import { PoliciesPage, SitesPage } from '../modules/site-config/SiteConfigPage';
import { FxRatesPage } from '../modules/fx-rates/FxRatesPage';
import { TreasurySeedPage } from '../modules/treasury/TreasurySeedPage';
import { CatalogPage } from '../modules/catalog/CatalogPage';
import { WarehousePage } from '../modules/warehouse/WarehousePage';
import { PackStudioPage } from '../modules/pack-studio/PackStudioPage';
import { BannersPage } from '../modules/cms/BannersPage';
import { CashoutReviewPage } from '../modules/cashout/CashoutReviewPage';
import { AnomalyAuditPage } from '../modules/anomaly/AnomalyAuditPage';
import { OTPMonitor } from '../modules/risk/OTPMonitor';
import { AntiAbusePage } from '../modules/risk/AntiAbusePage';
import { ShippingZonesPage } from '../modules/shipping-zones/ShippingZonesPage';
import { ProcurementPage } from '../modules/procurement/ProcurementPage';
import { FulfillmentPage } from '../modules/fulfillment/FulfillmentPage';
import { EventCenterPage } from '../modules/event-center/EventCenterPage';
import { FinancialsOverviewPage } from '../modules/financials/FinancialsOverviewPage';
import { MarketingOverviewPage } from '../modules/marketing/MarketingOverviewPage';
import { CampaignsWeeklyPage } from '../modules/marketing/CampaignsWeeklyPage';
import { VouchersGrantsPage } from '../modules/marketing/VouchersGrantsPage';
import { RedeemCodesPage } from '../modules/marketing/RedeemCodesPage';
import { ReferralsPage } from '../modules/marketing/ReferralsPage';
import { FaqsPage } from '../modules/cms/FaqsPage';
import { CmsPopupsPage } from '../modules/cms/CmsPopupsPage';
import { ExternalOraclePage } from '../modules/ops/ExternalOraclePage';
import { JobSchedulerPage } from '../modules/ops/JobSchedulerPage';
import { NotificationsPage } from '../modules/notifications/NotificationsPage';
import { parseNotificationDeepLink, type DeepLinkJumpBanner } from '../modules/notifications/notificationsApi';
import { SysRbacPage } from '../modules/sys-rbac/SysRbacPage';

function pickInitialView(operator: Operator, perms: string[]): AdminViewId {
  for (const g of ADMIN_NAV_GROUPS) {
    for (const item of g.items) {
      if (item.status === 'live' && hasPerm(operator, perms, item.requiredPerm)) {
        return item.id;
      }
    }
  }
  return 'sites';
}

export function App() {
  const [locale, setLocale] = useState<AdminLocale>('zh-Hans');
  const [operator, setOperator] = useState<Operator | null>(null);
  const [perms, setPerms] = useState<string[]>([]);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [sites, setSites] = useState<Site[]>([]);
  const [activeSite, setActiveSite] = useState('');
  const [activeView, setActiveView] = useState<AdminViewId>('sites');
  const [jumpBanner, setJumpBanner] = useState<DeepLinkJumpBanner | null>(null);
  const [focusAlertId, setFocusAlertId] = useState<string | undefined>(undefined);
  const [notifRefreshSignal, setNotifRefreshSignal] = useState(0);

  async function loadSites() {
    try {
      const res = await adminFetch<{ items: Site[] }>('/api/v1/admin/sites');
      const items = res.items ?? [];
      setSites(items);
      setActiveSite((prev) => {
        if (items.length === 0) return '';
        if (prev && items.some((s) => s.site_code === prev)) return prev;
        return items[0].site_code;
      });
    } catch {
      setSites([]);
    }
  }

  function applySession(res: AuthSessionData) {
    const nextPerms = res.perms ?? [];
    setOperator(res.operator);
    setPerms(nextPerms);
    const deep = parseNotificationDeepLink(window.location.search);
    if (deep.alertId) {
      setFocusAlertId(deep.alertId);
    }
    if (deep.view) {
      const targetMeta = findNavItem(deep.view);
      if (targetMeta && hasPerm(res.operator, nextPerms, targetMeta.item.requiredPerm)) {
        setActiveView(deep.view);
      } else {
        setActiveView(pickInitialView(res.operator, nextPerms));
      }
    } else {
      setActiveView(pickInitialView(res.operator, nextPerms));
    }
    void loadSites();
  }

  useEffect(() => {
    adminFetch<AuthSessionData>('/api/v1/admin/auth/me')
      .then((res) => applySession(res))
      .catch(() => {
        setOperator(null);
        setPerms([]);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  async function handleLogout() {
    await adminFetch('/api/v1/admin/auth/logout', { method: 'POST' }).catch(() => {});
    setOperator(null);
    setPerms([]);
    setSites([]);
    setActiveSite('');
  }

  if (checkingAuth) {
    return (
      <div className="luka-login-page">
        <div className="luka-card" style={{ padding: '24px 28px', fontSize: 14, color: '#525252' }}>
          {t(locale, 'status.verifying')}
        </div>
      </div>
    );
  }

  if (!operator) {
    return <LoginPage onLoggedIn={applySession} />;
  }

  const navMeta = findNavItem(activeView);

  function renderMainView() {
    if (!operator) return null;
    switch (activeView) {
      case 'sites':
        return (
          <SitesPage
            operator={operator}
            perms={perms}
            sites={sites}
            activeSite={activeSite}
            onSelectSite={setActiveSite}
            onSitesChanged={() => void loadSites()}
          />
        );
      case 'policies':
        return <PoliciesPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'fx-rates':
        return <FxRatesPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'treasury':
        return <TreasurySeedPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'tcg-catalog':
        return <CatalogPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'tcg-stock':
        return <WarehousePage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'pack-studio':
        return <PackStudioPage locale={locale} operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'mkt-overview':
        return <MarketingOverviewPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'mkt-campaigns':
        return <CampaignsWeeklyPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'mkt-vouchers':
        return <VouchersGrantsPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'mkt-redeem':
        return <RedeemCodesPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'growth-c2c':
        return <ReferralsPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'cms-banners':
        return <BannersPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'cms-faq':
        return <FaqsPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'cms-popups':
        return <CmsPopupsPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'cashout-review':
        return <CashoutReviewPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'anomaly-audit':
        return (
          <AnomalyAuditPage
            operator={operator}
            perms={perms}
            sites={sites}
            activeSite={activeSite}
            onNavigateCashout={() => setActiveView('cashout-review')}
          />
        );
      case 'risk-anti-abuse':
        return <AntiAbusePage operator={operator} perms={perms} activeSite={activeSite} />;
      case 'shipping-zones':
        return <ShippingZonesPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'procurement':
        return <ProcurementPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'fulfillment':
        return (
          <FulfillmentPage
            operator={operator}
            perms={perms}
            sites={sites}
            activeSite={activeSite}
            onNavigateProcurement={() => setActiveView('procurement')}
          />
        );
      case 'event-center':
        return <EventCenterPage operator={operator} perms={perms} activeSite={activeSite} />;
      case 'pnl-wide':
        return <FinancialsOverviewPage sites={sites} activeSite={activeSite} />;
      case 'ops-otp':
        return <OTPMonitor key={activeSite} site={activeSite} operator={operator} perms={perms} locale={locale} />;
      case 'ops-notifications':
        return (
          <NotificationsPage
            operator={operator}
            perms={perms}
            activeSite={activeSite}
            locale={locale}
            focusAlertId={focusAlertId}
            onJumpToAlert={(banner) => {
              setJumpBanner(banner);
              setActiveView(banner.targetView);
              setNotifRefreshSignal((n) => n + 1);
            }}
            onNotificationsChanged={() => setNotifRefreshSignal((n) => n + 1)}
          />
        );
      case 'ops-oracle':
        return <ExternalOraclePage operator={operator} perms={perms} />;
      case 'ops-jobs':
        return <JobSchedulerPage operator={operator} perms={perms} />;
      case 'sys-rbac':
        return <SysRbacPage operator={operator} perms={perms} sites={sites} locale={locale} />;
      default:
        return (
          <div>
            <div className="luka-page-head">
              <div>
                <h1>{navMeta?.item.label[locale] ?? activeView}</h1>
                <p>{navMeta?.group.label[locale]}</p>
              </div>
              <span className="l-badge gray">规划切片：{navMeta?.item.sliceTag ?? 'TBD'}</span>
            </div>
            <div className="luka-planned-card">
              <span className="l-badge blue">即将接入 · {navMeta?.item.sliceTag}</span>
              <h2>{navMeta?.item.label[locale]} 菜单槽位已就绪</h2>
              <p>{navMeta?.item.plannedSummary?.[locale]}</p>
              <p className="luka-field-hint">
                遵循严格分片原则，本页面不伪造演示数据；当开发推进到 <strong>{navMeta?.item.sliceTag}</strong> 切片并接入 `:9443` 真实后端接口后将自动点亮。
              </p>
            </div>
          </div>
        );
    }
  }

  return (
    <AdminShell
      locale={locale}
      onLocaleChange={setLocale}
      operator={operator}
      perms={perms}
      sites={sites}
      activeSite={activeSite}
      onSiteChange={setActiveSite}
      activeView={activeView}
      onViewChange={(nextView) => {
        setActiveView(nextView);
        if (nextView !== 'ops-notifications') {
          setFocusAlertId(undefined);
        }
      }}
      notifRefreshSignal={notifRefreshSignal}
      onJumpToAlert={(banner) => {
        setJumpBanner(banner);
        setActiveView(banner.targetView);
        setNotifRefreshSignal((n) => n + 1);
      }}
      onLogout={handleLogout}
    >
      {jumpBanner && jumpBanner.targetView === activeView && (
        <div className={`luka-jump-banner${jumpBanner.severity === 'CRITICAL' ? ' is-critical' : ''}`} role="status">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <span className={`l-badge ${jumpBanner.severity === 'CRITICAL' ? 'red' : jumpBanner.severity === 'WARN' ? 'amber' : 'blue'}`}>
              {jumpBanner.severity === 'CRITICAL' ? '严重熔断' : jumpBanner.severity === 'WARN' ? '业务警告' : '运行提示'}
            </span>
            <strong>已从通知定位关联对象：</strong>
            <code className="luka-mono" style={{ background: 'rgba(0,0,0,0.06)', padding: '1px 6px', borderRadius: 5 }}>
              {jumpBanner.refId}
            </code>
            <span style={{ color: '#404040' }}>{jumpBanner.title}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button type="button" className="luka-btn sm" onClick={() => setActiveView('ops-notifications')}>
              返回通知中心
            </button>
            <button
              type="button"
              className="luka-icon-btn"
              style={{ width: 26, height: 26 }}
              onClick={() => setJumpBanner(null)}
              aria-label="关闭提示"
            >
              ✕
            </button>
          </div>
        </div>
      )}
      {renderMainView()}
    </AdminShell>
  );
}

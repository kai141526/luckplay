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
import { ExternalOraclePage } from '../modules/ops/ExternalOraclePage';
import { JobSchedulerPage } from '../modules/ops/JobSchedulerPage';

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
    setActiveView(pickInitialView(res.operator, nextPerms));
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
        return <FxRatesPage operator={operator} perms={perms} activeSite={activeSite} />;
      case 'treasury':
        return <TreasurySeedPage operator={operator} perms={perms} activeSite={activeSite} />;
      case 'tcg-catalog':
        return <CatalogPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'tcg-stock':
        return <WarehousePage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
      case 'pack-studio':
        return <PackStudioPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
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
      case 'cashout-review':
        return <CashoutReviewPage operator={operator} perms={perms} sites={sites} activeSite={activeSite} />;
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
      case 'ops-oracle':
        return <ExternalOraclePage operator={operator} perms={perms} />;
      case 'ops-jobs':
        return <JobSchedulerPage operator={operator} perms={perms} />;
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
      onViewChange={setActiveView}
      onLogout={handleLogout}
    >
      {renderMainView()}
    </AdminShell>
  );
}

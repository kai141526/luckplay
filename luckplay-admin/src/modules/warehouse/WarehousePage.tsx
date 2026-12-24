import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  adminFetch,
  hasPerm,
  type CatalogSKU,
  type IntakeReceipt,
  type Operator,
  type Site,
  type SKUInventorySummary,
  type StockLot,
  type SupplySource,
  type Warehouse,
  type WarehouseBin,
} from '../../app/api';
import { HelpTip } from '../../shared/HelpTip';
import { formatMinorMoney, parseMajorToMinor } from '../../shared/moneyUnits';

type WMSTab = 'inventory' | 'intake' | 'bins' | 'cert';

function genRef(prefix: string): string {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${ymd}-${rand}`;
}

function genIdemKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface WarehousePageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function WarehousePage({ operator, perms, sites, activeSite }: WarehousePageProps) {
  const canEditBins = hasPerm(operator, perms, 'warehouse:bin:write');
  const canIntake = hasPerm(operator, perms, 'warehouse:intake:write');
  const canSupply = hasPerm(operator, perms, 'warehouse:supply:write');
  const canLookupCert = hasPerm(operator, perms, 'warehouse:lot:read');
  const currentSite = sites.find((s) => s.site_code === activeSite) ?? null;

  const [tab, setTab] = useState<WMSTab>('inventory');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [selectedWhId, setSelectedWhId] = useState('');
  const [bins, setBins] = useState<WarehouseBin[]>([]);
  const [summaries, setSummaries] = useState<SKUInventorySummary[]>([]);
  const [skus, setSkus] = useState<CatalogSKU[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Inventory search & filter
  const [invKeyword, setInvKeyword] = useState('');
  const [invSourceFilter, setInvSourceFilter] = useState<'ALL' | 'UNSET' | 'IN_VAULT' | 'PREORDER_QUOTA'>('ALL');

  // Toggleable forms (read-only by default!)
  const [showNewWhForm, setShowNewWhForm] = useState(false);
  const [showNewBinForm, setShowNewBinForm] = useState(false);
  const [intakeEditing, setIntakeEditing] = useState(false);

  // New warehouse form
  const [newWhCode, setNewWhCode] = useState('');
  const [newWhName, setNewWhName] = useState('');
  const [newWhCountry, setNewWhCountry] = useState('TH');
  const [newWhTZ, setNewWhTZ] = useState('Asia/Bangkok');

  // New bin form
  const [newBinCode, setNewBinCode] = useState('');
  const [newBinZone, setNewBinZone] = useState('VAULT');
  const [newBinDesc, setNewBinDesc] = useState('');

  // Intake form (normal decimal cost/budget inputs!)
  const [intakeMode, setIntakeMode] = useState<'SPOT' | 'PREORDER_QUOTA'>('SPOT');
  const [intakeSkuId, setIntakeSkuId] = useState('');
  const [intakeBinId, setIntakeBinId] = useState('');
  const [intakeRef, setIntakeRef] = useState(() => genRef('INT'));
  const [intakeIdemKey, setIntakeIdemKey] = useState(() => genIdemKey('idem-spot'));
  const [intakeQty, setIntakeQty] = useState('1');
  const [intakeAllocQty, setIntakeAllocQty] = useState('0');
  const [intakeCertsRaw, setIntakeCertsRaw] = useState('');
  const [costCurrency, setCostCurrency] = useState('THB');
  const [unitCostMajor, setUnitCostMajor] = useState('100.00');
  const [costPrecision, setCostPrecision] = useState('2');
  const [budgetCurrency, setBudgetCurrency] = useState('JPY');
  const [maxBudgetMajor, setMaxBudgetMajor] = useState('5000');
  const [budgetPrecision, setBudgetPrecision] = useState('0');
  const [lastReceipt, setLastReceipt] = useState<IntakeReceipt | null>(null);

  // Allocation / Supply selection panels (opened on explicit row click)
  const [allocTarget, setAllocTarget] = useState<SKUInventorySummary | null>(null);
  const [allocDir, setAllocDir] = useState<'ALLOCATE' | 'RECALL'>('ALLOCATE');
  const [allocQty, setAllocQty] = useState('1');

  const [selectTarget, setSelectTarget] = useState<SKUInventorySummary | null>(null);
  const [selectSource, setSelectSource] = useState<SupplySource>('IN_VAULT');
  const [selectQuotaRev, setSelectQuotaRev] = useState('1');

  // Cert lookup
  const [certEntity, setCertEntity] = useState('PSA');
  const [certNumber, setCertNumber] = useState('');
  const [foundLot, setFoundLot] = useState<StockLot | null>(null);

  const selectedWh = useMemo(
    () => warehouses.find((w) => w.id === selectedWhId) ?? null,
    [warehouses, selectedWhId],
  );
  const enabledBins = useMemo(() => bins.filter((b) => b.is_enabled), [bins]);
  const selectedIntakeSKU = useMemo(
    () => skus.find((s) => s.id === intakeSkuId) ?? null,
    [skus, intakeSkuId],
  );

  const filteredSummaries = useMemo(() => {
    const kw = invKeyword.trim().toLowerCase();
    return summaries.filter((item) => {
      if (invSourceFilter === 'UNSET' && item.state.selected_source !== null) return false;
      if (invSourceFilter === 'IN_VAULT' && item.state.selected_source !== 'IN_VAULT') return false;
      if (invSourceFilter === 'PREORDER_QUOTA' && item.state.selected_source !== 'PREORDER_QUOTA') return false;
      if (kw) {
        const hit =
          item.sku_code.toLowerCase().includes(kw) ||
          item.display_name.toLowerCase().includes(kw) ||
          item.sku_type.toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });
  }, [summaries, invKeyword, invSourceFilter]);

  useEffect(() => {
    if (currentSite) {
      setNewWhCountry(currentSite.site_code.slice(0, 2));
      setNewWhTZ(currentSite.iana_timezone);
      setCostCurrency(currentSite.currency);
      setCostPrecision(String(currentSite.display_decimals));
    }
  }, [currentSite]);

  async function loadWarehouses() {
    try {
      const qs = activeSite ? `?site_code=${encodeURIComponent(activeSite)}` : '';
      const res = await adminFetch<{ items: Warehouse[] }>(`/api/v1/admin/warehouses${qs}`);
      const items = res.items ?? [];
      setWarehouses(items);
      setSelectedWhId((prev) => {
        if (items.length === 0) return '';
        if (prev && items.some((w) => w.id === prev)) return prev;
        return items[0].id;
      });
    } catch (err) {
      setToast({ kind: 'err', text: `加载仓库失败：${String(err)}` });
    }
  }

  async function loadSKUs() {
    try {
      const qs = activeSite ? `?site_code=${encodeURIComponent(activeSite)}&limit=100` : '?limit=100';
      const res = await adminFetch<{ items: CatalogSKU[] }>(`/api/v1/admin/skus${qs}`);
      const items = res.items ?? [];
      setSkus(items);
      setIntakeSkuId((prev) => {
        if (items.length === 0) return '';
        if (prev && items.some((s) => s.id === prev)) return prev;
        return items[0].id;
      });
    } catch {
      setSkus([]);
    }
  }

  async function loadWarehouseData(whId: string) {
    if (!whId) {
      setBins([]);
      setSummaries([]);
      return;
    }
    setLoading(true);
    try {
      const [binRes, invRes] = await Promise.all([
        adminFetch<{ items: WarehouseBin[] }>(`/api/v1/admin/warehouses/${whId}/bins?include_disabled=1`),
        adminFetch<{ items: SKUInventorySummary[] }>(`/api/v1/admin/warehouses/${whId}/intakes`),
      ]);
      const binItems = binRes.items ?? [];
      setBins(binItems);
      setSummaries(invRes.items ?? []);
      const firstActive = binItems.find((b) => b.is_enabled);
      setIntakeBinId((prev) => {
        if (prev && binItems.some((b) => b.id === prev && b.is_enabled)) return prev;
        return firstActive ? firstActive.id : '';
      });
    } catch (err) {
      setToast({ kind: 'err', text: `加载仓库数据失败：${String(err)}` });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWarehouses();
    void loadSKUs();
  }, [activeSite]);

  useEffect(() => {
    void loadWarehouseData(selectedWhId);
  }, [selectedWhId]);

  async function handleCreateWarehouse(e: FormEvent) {
    e.preventDefault();
    if (!canEditBins || submitting) return;
    if (!window.confirm(`二次确认：确定新建主仓 ${newWhCode.trim()}（${newWhName.trim()}）并映射到站点 ${activeSite || 'GLOBAL'} 吗？`)) {
      return;
    }
    setToast(null);
    setSubmitting(true);
    try {
      const created = await adminFetch<Warehouse>('/api/v1/admin/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          warehouse_code: newWhCode.trim(),
          warehouse_name: newWhName.trim(),
          country_code: newWhCountry.trim(),
          iana_timezone: newWhTZ.trim(),
          site_code: activeSite || undefined,
          is_default: true,
        }),
      });
      setToast({ kind: 'ok', text: `已创建仓库 ${created.warehouse_code}（并映射至站点 ${activeSite || 'GLOBAL'}）` });
      setNewWhCode('');
      setNewWhName('');
      setShowNewWhForm(false);
      await loadWarehouses();
      setSelectedWhId(created.id);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateBin(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !canEditBins || submitting) return;
    if (!window.confirm(`二次确认：确定在主仓 ${selectedWh?.warehouse_code ?? ''} 新增库位 ${newBinCode.trim()} 吗？（库位编码永久唯一）`)) {
      return;
    }
    setToast(null);
    setSubmitting(true);
    try {
      const created = await adminFetch<WarehouseBin>(`/api/v1/admin/warehouses/${selectedWhId}/bins`, {
        method: 'POST',
        body: JSON.stringify({
          bin_code: newBinCode.trim(),
          zone_label: newBinZone.trim() || 'VAULT',
          description: newBinDesc.trim(),
        }),
      });
      setToast({ kind: 'ok', text: `库位 ${created.bin_code} 已创建` });
      setNewBinCode('');
      setNewBinDesc('');
      setShowNewBinForm(false);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleBin(bin: WarehouseBin) {
    if (!selectedWhId || !canEditBins || submitting) return;
    if (!window.confirm(`二次确认：确定停用库位 ${bin.bin_code} 吗？停用后该编码将永久退役不可复用。`)) return;
    setToast(null);
    setSubmitting(true);
    try {
      const updated = await adminFetch<WarehouseBin>(
        `/api/v1/admin/warehouses/${selectedWhId}/bins/${bin.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ is_enabled: !bin.is_enabled }),
        },
      );
      setToast({
        kind: 'ok',
        text: `库位 ${updated.bin_code} 已${updated.is_enabled ? '启用' : '停用（编码永久保留不可复用）'}`,
      });
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitIntake(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !intakeSkuId || !canIntake || !intakeEditing || submitting) return;
    setToast(null);

    const qty = Number(intakeQty);
    const payload: Record<string, unknown> = {
      mode: intakeMode,
      sku_id: intakeSkuId,
      intake_ref: intakeRef.trim(),
      idempotency_key: intakeIdemKey.trim(),
      qty,
    };

    if (intakeMode === 'SPOT') {
      const prec = Math.max(0, Math.min(6, Number(costPrecision) || 0));
      const parsedCost = parseMajorToMinor(unitCostMajor, prec, {
        allowZero: false,
        label: `单件采购成本 (${costCurrency})`,
      });
      if (!parsedCost.ok) {
        setToast({ kind: 'err', text: parsedCost.error });
        return;
      }
      payload.bin_id = intakeBinId;
      payload.allocate_to_pool_qty = Number(intakeAllocQty || '0');
      payload.cost_currency = costCurrency.trim().toUpperCase();
      payload.unit_cost_minor = parsedCost.value;
      payload.cost_precision = prec;
      if (selectedIntakeSKU?.sku_type === 'GRADED_CARD') {
        payload.cert_numbers = intakeCertsRaw
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    } else {
      const prec = Math.max(0, Math.min(6, Number(budgetPrecision) || 0));
      const parsedBudget = parseMajorToMinor(maxBudgetMajor, prec, {
        allowZero: false,
        label: `单件最高采购预算 (${budgetCurrency})`,
      });
      if (!parsedBudget.ok) {
        setToast({ kind: 'err', text: parsedBudget.error });
        return;
      }
      payload.budget_currency = budgetCurrency.trim().toUpperCase();
      payload.max_budget_minor = parsedBudget.value;
      payload.budget_precision = prec;
    }

    if (
      !window.confirm(
        `二次确认：确定提交${intakeMode === 'SPOT' ? '现货入库' : '先挂配额建账'}（SKU：${selectedIntakeSKU?.sku_code ?? intakeSkuId}，数量 ${qty} 件）吗？`,
      )
    ) {
      return;
    }

    setSubmitting(true);
    try {
      const receipt = await adminFetch<IntakeReceipt>(`/api/v1/admin/warehouses/${selectedWhId}/intakes`, {
        method: 'POST',
        headers: { 'Idempotency-Key': intakeIdemKey.trim() },
        body: JSON.stringify(payload),
      });
      setLastReceipt(receipt);
      setIntakeEditing(false);
      setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
      setIntakeIdemKey(genIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
      setToast({
        kind: 'ok',
        text: receipt.replayed
          ? `幂等重放命中：批次 ${receipt.intake_ref} 返回原回执，未重复加库存`
          : intakeMode === 'SPOT'
            ? `现货入库成功：${receipt.qty} 件（总在库 ${receipt.ledger?.physical_on_hand}，未划拨 ${receipt.ledger?.unallocated}，可抽现货 ${receipt.ledger?.pool_allocated_available}）；请前往「库存总账」显式选源后再上架入池`
            : `先挂配额建账成功：修订 v${receipt.quota?.supply_revision}（${receipt.qty} 件）；请前往「库存总账」显式选源后再上架入池`,
      });
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdjustAllocation(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !allocTarget || !canSupply || submitting) return;
    const actionTxt = allocDir === 'ALLOCATE' ? '划拨至可抽现货' : '从可抽现货退回未划拨库';
    if (!window.confirm(`二次确认：将 ${allocTarget.sku_code} ${actionTxt} ${allocQty} 件？`)) return;
    setToast(null);
    setSubmitting(true);
    try {
      await adminFetch(`/api/v1/admin/warehouses/${selectedWhId}/allocations`, {
        method: 'POST',
        body: JSON.stringify({
          sku_id: allocTarget.sku_id,
          direction: allocDir,
          qty: Number(allocQty),
        }),
      });
      setToast({ kind: 'ok', text: `已将 ${allocTarget.sku_code} ${actionTxt} ${allocQty} 件` });
      setAllocTarget(null);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSelectSupplySource(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !selectTarget || !canSupply || submitting) return;
    const label = selectSource === 'IN_VAULT' ? '实物现货 (IN_VAULT)' : `先挂后采配额 (v${selectQuotaRev})`;
    if (!window.confirm(`二次确认：将 ${selectTarget.sku_code} 的在售供给方式切换为「${label}」吗？`)) return;
    setToast(null);
    setSubmitting(true);
    try {
      await adminFetch(`/api/v1/admin/warehouses/${selectedWhId}/supply-selection`, {
        method: 'POST',
        body: JSON.stringify({
          sku_id: selectTarget.sku_id,
          selected_source: selectSource,
          active_quota_revision: selectSource === 'PREORDER_QUOTA' ? Number(selectQuotaRev) : 0,
        }),
      });
      setToast({ kind: 'ok', text: `已将 ${selectTarget.sku_code} 显式选源为 ${label}` });
      setSelectTarget(null);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLookupCert(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || submitting) return;
    setToast(null);
    setFoundLot(null);
    setSubmitting(true);
    try {
      const lot = await adminFetch<StockLot>(`/api/v1/admin/warehouses/${selectedWhId}/lots/by-cert`, {
        method: 'POST',
        body: JSON.stringify({
          grade_entity: certEntity.trim(),
          cert_number: certNumber.trim(),
        }),
      });
      setFoundLot(lot);
      setToast({ kind: 'ok', text: `已定位实物 Lot #${lot.id}（库位 ${lot.bin_code}）` });
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    } finally {
      setSubmitting(false);
    }
  }

  const totalOnHand = summaries.reduce((s, i) => s + i.ledger.physical_on_hand, 0);
  const totalPoolAvail = summaries.reduce((s, i) => s + i.ledger.pool_allocated_available, 0);
  const readyCount = summaries.filter((i) => i.pool_publish_ready).length;

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>主仓与库位 WMS</h1>
          <p>
            管理实体仓库、货架库位、现货入库 / 先挂配额与商品可抽库存划拨；鼠标悬浮表头 <strong>?</strong> 可随时查看仓配术语解释。
          </p>
        </div>
        <div className="luka-actions-row">
          <select
            className="luka-select"
            style={{ minWidth: 230, width: 'auto' }}
            value={selectedWhId}
            onChange={(e) => setSelectedWhId(e.target.value)}
          >
            {warehouses.length === 0 ? (
              <option value="">当前站点暂无主仓（请先新建）</option>
            ) : (
              warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.warehouse_code} · {w.warehouse_name} ({w.country_code})
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            className="luka-btn"
            disabled={loading}
            onClick={() => {
              void loadWarehouses();
              void loadWarehouseData(selectedWhId);
            }}
          >
            {loading ? '刷新中...' : '刷新'}
          </button>
        </div>
      </div>

      {/* 顶部库存概览 KPI */}
      <div className="luka-kpi-3">
        <div>
          <div className="luka-kpi-label">
            主仓已建账 SKU / 可入池数
            <HelpTip text="SKU 需先完成现货入库或先挂配额建账，并手动「选源」且库存达标后，才允许在 Pack Studio 中装入卡包。" />
          </div>
          <div className="luka-kpi-val">
            {summaries.length} 种 <span style={{ fontSize: 13, color: '#166534' }}>（{readyCount} 种可入池）</span>
          </div>
        </div>
        <div>
          <div className="luka-kpi-label">
            实物在库总件数 / 可抽现货件数
            <HelpTip text="实物在库总件数 = 未划拨 + 可抽现货 + 抽奖预占 + 已归属玩家藏品 + 发货在途锁定，系统保证任何操作下总数守恒不丢失。" />
          </div>
          <div className="luka-kpi-val">
            {totalOnHand} 件 <span style={{ fontSize: 13, color: '#1D4ED8' }}>（可抽 {totalPoolAvail} 件）</span>
          </div>
        </div>
        <div>
          <div className="luka-kpi-label">
            当前主仓启用库位数
            <HelpTip text="每批现货入库必须绑定一个启用状态的实体货架库位（Bin），有实物的库位不可停用。" />
          </div>
          <div className="luka-kpi-val">
            {enabledBins.length} / {bins.length} 个
          </div>
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <div className="luka-tab-bar" role="tablist">
        <div className={`luka-tab-item-wrap${tab === 'inventory' ? ' active' : ''}`}>
          <button
            type="button"
            role="tab"
            className={`luka-tab-btn${tab === 'inventory' ? ' active' : ''}`}
            onClick={() => setTab('inventory')}
          >
            库存总账与选源 ({summaries.length})
          </button>
          <HelpTip text="查看各 SKU 的在库实物分布、划拨可抽库存以及指定「现货」或「先挂配额」供给来源。" />
        </div>
        <div className={`luka-tab-item-wrap${tab === 'intake' ? ' active' : ''}`}>
          <button
            type="button"
            role="tab"
            className={`luka-tab-btn${tab === 'intake' ? ' active' : ''}`}
            onClick={() => setTab('intake')}
          >
            现货入库 / 先挂配额
          </button>
          <HelpTip text="录入新到仓的实体卡批次（含评级证号防重）或建账「先挂后采」期货配额。" />
        </div>
        <div className={`luka-tab-item-wrap${tab === 'bins' ? ' active' : ''}`}>
          <button
            type="button"
            role="tab"
            className={`luka-tab-btn${tab === 'bins' ? ' active' : ''}`}
            onClick={() => setTab('bins')}
          >
            仓库与库位管理 ({bins.length})
          </button>
          <HelpTip text="查看当前站点的实体主仓与货架库位台账，按权限点击新增仓库或库位。" />
        </div>
        {canLookupCert && (
          <div className={`luka-tab-item-wrap${tab === 'cert' ? ' active' : ''}`}>
            <button
              type="button"
              role="tab"
              className={`luka-tab-btn${tab === 'cert' ? ' active' : ''}`}
              onClick={() => setTab('cert')}
            >
              评级证号反查 (仓管受限)
            </button>
            <HelpTip text="通过 PSA/BGS/CGC 等机构证书号精确反查对应实物存放库位与绑定状态（玩家端不可见）。" />
          </div>
        )}
      </div>

      {tab === 'inventory' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="luka-card">
            <div className="luka-card-head">
              <div>
                <h2 className="luka-card-title">
                  库存总账（在库 / 可抽 / 占用）· {selectedWh ? selectedWh.warehouse_code : '未选仓'}
                  <HelpTip text="底层按 5 个互斥状态记账（未划拨 + 可抽现货 + 抽奖预占 + 已授藏品 + 发货锁 = 实物在库总数），确保高并发抽卡与补货绝不超卖或丢账。" />
                </h2>
              </div>
              <div className="luka-actions-row">
                <button
                  type="button"
                  className="luka-btn primary sm"
                  disabled={!canIntake}
                  title={!canIntake ? '缺少 warehouse:intake:write 权限' : undefined}
                  onClick={() => {
                    setTab('intake');
                    setIntakeEditing(true);
                  }}
                >
                  + 登记新入库 / 配额
                </button>
              </div>
            </div>

            {/* 筛选条 */}
            <div className="luka-filter-bar">
              <label style={{ minWidth: 220, flex: '1 1 220px' }}>
                <span>关键词筛选（SKU 编码 / 名称）</span>
                <input
                  className="luka-input"
                  value={invKeyword}
                  onChange={(e) => setInvKeyword(e.target.value)}
                  placeholder="输入 SKU 编码或卡名..."
                />
              </label>
              <label style={{ minWidth: 180 }}>
                <span>供给来源筛选</span>
                <select
                  className="luka-select"
                  value={invSourceFilter}
                  onChange={(e) => setInvSourceFilter(e.target.value as typeof invSourceFilter)}
                >
                  <option value="ALL">全部来源</option>
                  <option value="IN_VAULT">现货在库 (IN_VAULT)</option>
                  <option value="PREORDER_QUOTA">先挂配额 (PREORDER_QUOTA)</option>
                  <option value="UNSET">未选源（禁止入池）</option>
                </select>
              </label>
              {(invKeyword || invSourceFilter !== 'ALL') && (
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => {
                    setInvKeyword('');
                    setInvSourceFilter('ALL');
                  }}
                >
                  重置筛选
                </button>
              )}
            </div>

            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>SKU 商品</th>
                    <th>类型</th>
                    <th>
                      在售供给源
                      <HelpTip text="明确指定该商品当前是靠「实物现货」还是「先挂后采配额」供货；未显式选源前严禁装入卡包。" />
                    </th>
                    <th>
                      总在库
                      <HelpTip text="当前实际存放在本仓库内的实体总件数（等于：未划拨 + 可抽现货 + 占用中三项之和）。" />
                    </th>
                    <th>
                      未划拨
                      <HelpTip text="已入库但尚未划拨进抽奖池的待命库存，需点「划拨/退回」转入「可抽现货」后才能被抽到。" />
                    </th>
                    <th>
                      可抽现货
                      <HelpTip text="当前可供卡包概率池直接抽出的现货件数；低于 5 件时自动标黄提醒补货。" />
                    </th>
                    <th>
                      占用（预占/已授/发货锁）
                      <HelpTip text="依次代表：① 抽奖瞬间预占件数 / ② 玩家已抽中存在藏品库待决策件数 / ③ 玩家已申请发货锁定待出库件数。" />
                    </th>
                    <th>
                      先挂配额
                      <HelpTip text="先挂后采（期货）模式下当前各修订版本的剩余可售配额与单件采购预算上限。" />
                    </th>
                    <th>
                      入池门禁
                      <HelpTip text="绿色「可入池」代表已在 Pack Studio 满足装包条件；橙色提示具体缺项（如未选源或库存不足）。" />
                    </th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSummaries.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="luka-empty">
                        {summaries.length === 0
                          ? '该仓库暂无入库记录，请点击右上角「+ 登记新入库 / 配额」录入库存。'
                          : '没有符合筛选条件的 SKU 记录。'}
                      </td>
                    </tr>
                  ) : (
                    filteredSummaries.map((item) => (
                      <tr key={item.sku_id}>
                        <td>
                          <strong>{item.sku_code}</strong>
                          <div className="luka-field-hint">{item.display_name}</div>
                        </td>
                        <td>
                          <span className="l-badge gray">{item.sku_type}</span>
                        </td>
                        <td>
                          {item.state.selected_source === null ? (
                            <span className="l-badge red">未选源（禁入池）</span>
                          ) : item.state.selected_source === 'IN_VAULT' ? (
                            <span className="l-badge green">现货 (IN_VAULT)</span>
                          ) : (
                            <span className="l-badge blue">先挂配额 v{item.state.active_quota_revision}</span>
                          )}
                        </td>
                        <td className="luka-num-nowrap">
                          <strong>{item.ledger.physical_on_hand}</strong>
                        </td>
                        <td className="luka-num-nowrap">{item.ledger.unallocated}</td>
                        <td className="luka-num-nowrap">
                          <strong style={{ color: item.ledger.pool_allocated_available <= 5 ? '#b45309' : '#15803d' }}>
                            {item.ledger.pool_allocated_available}
                          </strong>
                        </td>
                        <td className="luka-num-nowrap" style={{ fontSize: 12, color: '#525252' }}>
                          {item.ledger.order_pre_reserved} / {item.ledger.granted_shippable} /{' '}
                          {item.ledger.locked_in_transfer_or_ship}
                        </td>
                        <td style={{ fontSize: 12 }}>
                          {item.quotas.length === 0 ? (
                            <span style={{ color: '#a3a3a3' }}>无</span>
                          ) : (
                            item.quotas.slice(0, 2).map((q) => (
                              <div key={q.supply_revision}>
                                v{q.supply_revision}: 余 {q.quota_available}/{q.quota_total} (
                                {formatMinorMoney(q.max_budget_minor, q.budget_precision, '', q.budget_currency)})
                              </div>
                            ))
                          )}
                        </td>
                        <td>
                          {item.pool_publish_ready ? (
                            <span className="l-badge green">可入池</span>
                          ) : (
                            <span className="l-badge amber">{item.pool_publish_block_reason}</span>
                          )}
                        </td>
                        <td>
                          <div className="luka-actions-row">
                            <button
                              type="button"
                              className="luka-btn sm"
                              disabled={!canSupply}
                              title={!canSupply ? '缺少 warehouse:supply:write 权限' : undefined}
                              onClick={() => {
                                setAllocTarget(item);
                                setAllocDir('ALLOCATE');
                                setAllocQty(String(Math.max(1, item.ledger.unallocated)));
                              }}
                            >
                              划拨/退回
                            </button>
                            <button
                              type="button"
                              className="luka-btn sm primary"
                              disabled={!canSupply}
                              title={!canSupply ? '缺少 warehouse:supply:write 权限' : undefined}
                              onClick={() => {
                                setSelectTarget(item);
                                setSelectSource(item.state.selected_source ?? 'IN_VAULT');
                                setSelectQuotaRev(
                                  String(
                                    item.state.active_quota_revision || item.state.latest_quota_revision || 1,
                                  ),
                                );
                              }}
                            >
                              选源/切源
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {allocTarget && (
            <form className="luka-card" onSubmit={handleAdjustAllocation}>
              <div className="luka-card-head">
                <h2 className="luka-card-title">
                  库存划拨 · {allocTarget.sku_code}（未划拨 {allocTarget.ledger.unallocated} 件 / 可抽现货{' '}
                  {allocTarget.ledger.pool_allocated_available} 件）
                </h2>
                <button type="button" className="luka-btn sm" onClick={() => setAllocTarget(null)}>
                  取消
                </button>
              </div>
              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span className="luka-label-row">
                    划拨方向
                    <HelpTip text="「未划拨 → 可抽现货」让库存进入抽奖可用池；「可抽现货 → 未划拨」将空闲库存撤回仓库待命。" />
                  </span>
                  <select
                    className="luka-select"
                    value={allocDir}
                    onChange={(e) => setAllocDir(e.target.value as 'ALLOCATE' | 'RECALL')}
                  >
                    <option value="ALLOCATE">未划拨库存 → 划入可抽现货</option>
                    <option value="RECALL">可抽现货 → 退回未划拨库存</option>
                  </select>
                </label>
                <label>
                  <span>划拨件数</span>
                  <input
                    className="luka-input luka-mono"
                    type="number"
                    min={1}
                    value={allocQty}
                    onChange={(e) => setAllocQty(e.target.value)}
                    required
                  />
                </label>
              </div>
              <div className="luka-actions-row" style={{ marginTop: 12 }}>
                <button type="submit" className="luka-btn primary" disabled={submitting}>
                  {submitting ? '提交中...' : '确认划拨'}
                </button>
                <button type="button" className="luka-btn" onClick={() => setAllocTarget(null)} disabled={submitting}>
                  取消
                </button>
              </div>
            </form>
          )}

          {selectTarget && (
            <form className="luka-card" onSubmit={handleSelectSupplySource}>
              <div className="luka-card-head">
                <h2 className="luka-card-title">
                  显式选源 / 切源 · {selectTarget.sku_code}
                  <HelpTip text="若商品正在售卡包中活跃，切换供给来源前须先下架相关卡包，避免在售卡池现货与期货混用。" />
                </h2>
                <button type="button" className="luka-btn sm" onClick={() => setSelectTarget(null)}>
                  取消
                </button>
              </div>
              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span>当前在售供给来源</span>
                  <select
                    className="luka-select"
                    value={selectSource}
                    onChange={(e) => setSelectSource(e.target.value as SupplySource)}
                  >
                    <option value="IN_VAULT">IN_VAULT（实物现货）</option>
                    <option value="PREORDER_QUOTA">PREORDER_QUOTA（先挂后采配额）</option>
                  </select>
                </label>
                {selectSource === 'PREORDER_QUOTA' && (
                  <label>
                    <span className="luka-label-row">
                      生效配额修订号
                      <HelpTip text="选择该 SKU 已建账的先挂配额版本号（如 v1 / v2）。" />
                    </span>
                    <input
                      className="luka-input luka-mono"
                      type="number"
                      min={1}
                      value={selectQuotaRev}
                      onChange={(e) => setSelectQuotaRev(e.target.value)}
                      required
                    />
                  </label>
                )}
              </div>
              <div className="luka-actions-row" style={{ marginTop: 12 }}>
                <button type="submit" className="luka-btn primary" disabled={submitting}>
                  {submitting ? '提交中...' : '确认提交选源'}
                </button>
                <button type="button" className="luka-btn" onClick={() => setSelectTarget(null)} disabled={submitting}>
                  取消
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'intake' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="luka-card">
            <div className="luka-card-head">
              <div>
                <h2 className="luka-card-title">
                  入库与先挂配额建账 · {selectedWh ? selectedWh.warehouse_code : '请先选择仓库'}
                  <HelpTip text="支持现货实物入库（记录采购原币成本与评级证号防重）和先挂后采期货配额；默认只读防误触，点按钮解锁登记。" />
                </h2>
              </div>
              <div className="luka-actions-row">
                {!canIntake ? (
                  <span className="l-badge amber">只读权限（缺少 warehouse:intake:write）</span>
                ) : !intakeEditing ? (
                  <>
                    <span className="l-badge gray">只读保护态</span>
                    <button
                      type="button"
                      className="luka-btn primary sm"
                      disabled={!selectedWhId}
                      onClick={() => {
                        setIntakeEditing(true);
                        setToast(null);
                      }}
                    >
                      + 发起入库 / 配额登记
                    </button>
                  </>
                ) : (
                  <>
                    <span className="l-badge amber">登记填报中</span>
                    <button
                      type="button"
                      className="luka-btn sm"
                      onClick={() => {
                        setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
                        setIntakeIdemKey(genIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                      }}
                    >
                      重新生成批次号
                    </button>
                  </>
                )}
              </div>
            </div>

            {!intakeEditing ? (
              <div className="luka-empty">
                为防止误操作重复入库，表单默认处于只读保护态。点击右上角「+ 发起入库 / 配额登记」即可录入新批次（成本直接填正常金额，无需换算最小整数单位）。
              </div>
            ) : (
              <form onSubmit={handleSubmitIntake}>
                <div className="luka-form-grid luka-form-grid-3">
                  <label>
                    <span className="luka-label-row">
                      入账模式
                      <HelpTip text="SPOT：实卡已到仓实物入库；PREORDER_QUOTA：先挂后采期货配额（中奖后再触发采购清单买卡）。" />
                    </span>
                    <select
                      className="luka-select"
                      value={intakeMode}
                      onChange={(e) => {
                        const next = e.target.value as 'SPOT' | 'PREORDER_QUOTA';
                        setIntakeMode(next);
                        setIntakeRef(genRef(next === 'SPOT' ? 'INT' : 'QTA'));
                        setIntakeIdemKey(genIdemKey(next === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                      }}
                    >
                      <option value="SPOT">SPOT · 现货实物入库</option>
                      <option value="PREORDER_QUOTA">PREORDER_QUOTA · 先挂后采配额</option>
                    </select>
                  </label>

                  <label>
                    <span>商品 SKU</span>
                    <select
                      className="luka-select"
                      value={intakeSkuId}
                      onChange={(e) => setIntakeSkuId(e.target.value)}
                      required
                    >
                      {skus.length === 0 ? (
                        <option value="">暂无可用 SKU（请先在商品库建档）</option>
                      ) : (
                        skus.map((s) => (
                          <option key={s.id} value={s.id}>
                            [{s.sku_type}] {s.sku_code} · {s.display_name}
                            {s.grade_entity ? ` (${s.grade_entity})` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label>
                    <span className="luka-label-row">
                      入库件数（整件）
                      <HelpTip text="一次入库的整件数量（1 ~ 500）；原封盒/箱强制按整件入库禁止拆零。" />
                    </span>
                    <input
                      className="luka-input luka-mono"
                      type="number"
                      min={1}
                      max={500}
                      value={intakeQty}
                      onChange={(e) => setIntakeQty(e.target.value)}
                      required
                    />
                  </label>

                  <label>
                    <span className="luka-label-row">
                      入库批次单号
                      <HelpTip text="用于仓储对账的唯一批次参考号，系统已自动生成，也可填写采购单号。" />
                    </span>
                    <input
                      className="luka-input luka-mono"
                      value={intakeRef}
                      onChange={(e) => setIntakeRef(e.target.value)}
                      required
                    />
                  </label>

                  <label>
                    <span className="luka-label-row">
                      防重幂等键
                      <HelpTip text="防止网络抖动导致同一批入库被重复加库存；同幂等键重复提交只会安全返回原回执。" />
                    </span>
                    <input
                      className="luka-input luka-mono"
                      value={intakeIdemKey}
                      onChange={(e) => setIntakeIdemKey(e.target.value)}
                      required
                    />
                  </label>

                  {intakeMode === 'SPOT' ? (
                    <>
                      <label>
                        <span>目标启用库位</span>
                        <select
                          className="luka-select"
                          value={intakeBinId}
                          onChange={(e) => setIntakeBinId(e.target.value)}
                          required
                        >
                          {enabledBins.length === 0 ? (
                            <option value="">当前仓库无启用库位</option>
                          ) : (
                            enabledBins.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.bin_code} ({b.zone_label}) · 当前 {b.active_lot_count} 件
                              </option>
                            ))
                          )}
                        </select>
                      </label>

                      <label>
                        <span className="luka-label-row">
                          同步划拨入可抽池件数
                          <HelpTip text="填 0 表示先进入「未划拨库存」；填大于 0 表示入库同时直接转入「可抽现货」。" />
                        </span>
                        <input
                          className="luka-input luka-mono"
                          type="number"
                          min={0}
                          max={Number(intakeQty) || 0}
                          value={intakeAllocQty}
                          onChange={(e) => setIntakeAllocQty(e.target.value)}
                        />
                      </label>

                      <label>
                        <span className="luka-label-row">
                          采购原币种 & 小数精度
                          <HelpTip text="保留采购原币种（如 THB/JPY/USD）；日元填 0 位小数，泰铢/美元填 2 位小数。" />
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            className="luka-input luka-mono"
                            value={costCurrency}
                            onChange={(e) => setCostCurrency(e.target.value.toUpperCase())}
                            maxLength={3}
                            required
                          />
                          <input
                            className="luka-input luka-mono"
                            style={{ width: 72 }}
                            type="number"
                            min={0}
                            max={6}
                            value={costPrecision}
                            onChange={(e) => setCostPrecision(e.target.value)}
                            title="币种小数位（JPY=0, THB/USD=2）"
                            required
                          />
                        </div>
                      </label>

                      <label>
                        <span className="luka-label-row">
                          单件采购原币成本 ({costCurrency})
                          <HelpTip text="直接填正常单价（如 100.00 THB 或 5000 JPY），保存自动按币种精度转换底层整数。" />
                        </span>
                        <input
                          className="luka-input luka-mono"
                          value={unitCostMajor}
                          onChange={(e) => setUnitCostMajor(e.target.value)}
                          placeholder="如 100.00"
                          required
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <label>
                        <span className="luka-label-row">
                          预算原币种 & 小数精度
                          <HelpTip text="先挂后采采购预算原币种，如 JPY（0 位小数）或 USD/THB（2 位小数）。" />
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            className="luka-input luka-mono"
                            value={budgetCurrency}
                            onChange={(e) => setBudgetCurrency(e.target.value.toUpperCase())}
                            maxLength={3}
                            required
                          />
                          <input
                            className="luka-input luka-mono"
                            style={{ width: 72 }}
                            type="number"
                            min={0}
                            max={6}
                            value={budgetPrecision}
                            onChange={(e) => setBudgetPrecision(e.target.value)}
                            required
                          />
                        </div>
                      </label>
                      <label>
                        <span className="luka-label-row">
                          单件最高采购预算 ({budgetCurrency})
                          <HelpTip text="直接填正常金额（如 5000 JPY 或 120.00 USD），用于期货敞口核算与采购超价告警。" />
                        </span>
                        <input
                          className="luka-input luka-mono"
                          value={maxBudgetMajor}
                          onChange={(e) => setMaxBudgetMajor(e.target.value)}
                          placeholder="如 5000"
                          required
                        />
                      </label>
                    </>
                  )}
                </div>

                {intakeMode === 'SPOT' && selectedIntakeSKU?.sku_type === 'GRADED_CARD' && (
                  <div style={{ marginTop: 12 }}>
                    <label className="luka-field">
                      <span className="luka-label-row">
                        评级证书编号列表（每行 1 个，须与件数 {intakeQty} 一致；机构{' '}
                        <strong>{selectedIntakeSKU.grade_entity}</strong> 全局防重）
                        <HelpTip text="仅存仓管受限表用于真品追踪与防重复入库，严禁透出给 C 端玩家。" />
                      </span>
                      <textarea
                        className="luka-textarea luka-mono"
                        rows={4}
                        placeholder={'例如：\n99001122\n99001123'}
                        value={intakeCertsRaw}
                        onChange={(e) => setIntakeCertsRaw(e.target.value)}
                        required
                      />
                    </label>
                  </div>
                )}

                <div className="luka-actions-row" style={{ marginTop: 14 }}>
                  <button
                    type="submit"
                    className="luka-btn primary"
                    disabled={submitting || !canIntake || !selectedWhId || !intakeSkuId}
                  >
                    {submitting ? '提交中...' : `确认提交${intakeMode === 'SPOT' ? '现货入库' : '先挂配额建账'}`}
                  </button>
                  <button
                    type="button"
                    className="luka-btn"
                    disabled={submitting}
                    onClick={() => setIntakeEditing(false)}
                  >
                    取消
                  </button>
                </div>
              </form>
            )}
          </div>

          {lastReceipt && (
            <div className="luka-card">
              <div className="luka-card-head">
                <h2 className="luka-card-title">
                  最近一次入库回执 · {lastReceipt.intake_ref}{' '}
                  {lastReceipt.replayed ? (
                    <span className="l-badge blue">幂等重放</span>
                  ) : (
                    <span className="l-badge green">已入账</span>
                  )}
                </h2>
              </div>
              <pre className="luka-json-pre">{JSON.stringify(lastReceipt, null, 2)}</pre>
            </div>
          )}
        </div>
      )}

      {tab === 'bins' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 优先展示现有主仓列表 & 库位台账，点击按钮再展开新建表单 */}
          <div className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">已配置实体主仓（{warehouses.length}）</h2>
              <button
                type="button"
                className="luka-btn primary sm"
                disabled={!canEditBins}
                title={!canEditBins ? '缺少 warehouse:bin:write 权限' : undefined}
                onClick={() => setShowNewWhForm((v) => !v)}
              >
                {showNewWhForm ? '收起表单' : '+ 新建实体主仓'}
              </button>
            </div>

            {showNewWhForm && canEditBins && (
              <form
                onSubmit={handleCreateWarehouse}
                className="luka-policy-subcard"
                style={{ marginBottom: 14 }}
              >
                <div className="luka-policy-subcard-head">
                  <h3 className="luka-policy-subcard-title">新建实体主仓（同步映射至站点 {activeSite || 'GLOBAL'}）</h3>
                </div>
                <div className="luka-form-grid luka-form-grid-4">
                  <label>
                    <span>仓库编码</span>
                    <input
                      className="luka-input luka-mono"
                      placeholder="TH-BKK-MAIN"
                      value={newWhCode}
                      onChange={(e) => setNewWhCode(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    <span>仓库名称</span>
                    <input
                      className="luka-input"
                      placeholder="Bangkok Main Vault"
                      value={newWhName}
                      onChange={(e) => setNewWhName(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    <span>所在国家 (ISO-2)</span>
                    <input
                      className="luka-input luka-mono"
                      value={newWhCountry}
                      onChange={(e) => setNewWhCountry(e.target.value.toUpperCase())}
                      maxLength={2}
                      required
                    />
                  </label>
                  <label>
                    <span>IANA 时区</span>
                    <input
                      className="luka-input luka-mono"
                      value={newWhTZ}
                      onChange={(e) => setNewWhTZ(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <div className="luka-actions-row" style={{ marginTop: 12 }}>
                  <button type="submit" className="luka-btn primary sm" disabled={submitting}>
                    {submitting ? '创建中...' : '确认创建仓库'}
                  </button>
                  <button type="button" className="luka-btn sm" onClick={() => setShowNewWhForm(false)}>
                    取消
                  </button>
                </div>
              </form>
            )}

            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>仓库编码</th>
                    <th>仓库名称</th>
                    <th>国家 / 时区</th>
                    <th>状态</th>
                    <th>切换查看</th>
                  </tr>
                </thead>
                <tbody>
                  {warehouses.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="luka-empty">
                        暂无实体主仓，点击右上角「+ 新建实体主仓」创建。
                      </td>
                    </tr>
                  ) : (
                    warehouses.map((w) => (
                      <tr key={w.id} className={w.id === selectedWhId ? 'is-selected' : ''}>
                        <td className="luka-mono">
                          <strong>{w.warehouse_code}</strong>
                        </td>
                        <td>{w.warehouse_name}</td>
                        <td>
                          {w.country_code} · <span className="luka-mono">{w.iana_timezone}</span>
                        </td>
                        <td>
                          <span className={`l-badge ${w.is_enabled ? 'green' : 'gray'}`}>
                            {w.is_enabled ? '启用' : '停用'}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={`luka-btn sm${w.id === selectedWhId ? ' primary' : ''}`}
                            onClick={() => setSelectedWhId(w.id)}
                          >
                            {w.id === selectedWhId ? '当前选中' : '切换到此仓'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="luka-card">
            <div className="luka-card-head">
              <div>
                <h2 className="luka-card-title">
                  库位台账（{bins.length}）· {selectedWh ? selectedWh.warehouse_code : '未选仓'}
                  <HelpTip text="有在库或在途实物的库位禁止停用；停用后的编码永久保留不可复用，确保历史入库与盘点可追溯。" />
                </h2>
              </div>
              <button
                type="button"
                className="luka-btn primary sm"
                disabled={!canEditBins || !selectedWhId}
                title={!canEditBins ? '缺少 warehouse:bin:write 权限' : undefined}
                onClick={() => setShowNewBinForm((v) => !v)}
              >
                {showNewBinForm ? '收起表单' : '+ 新增库位'}
              </button>
            </div>

            {showNewBinForm && canEditBins && (
              <form onSubmit={handleCreateBin} className="luka-policy-subcard" style={{ marginBottom: 14 }}>
                <div className="luka-policy-subcard-head">
                  <h3 className="luka-policy-subcard-title">新增货架库位（仓内编码永久唯一）</h3>
                </div>
                <div className="luka-form-grid luka-form-grid-3">
                  <label>
                    <span>库位编码 (bin_code)</span>
                    <input
                      className="luka-input luka-mono"
                      placeholder="A-01-01"
                      value={newBinCode}
                      onChange={(e) => setNewBinCode(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    <span>库区标签</span>
                    <input
                      className="luka-input luka-mono"
                      placeholder="VAULT / SEALED / QUARANTINE"
                      value={newBinZone}
                      onChange={(e) => setNewBinZone(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    <span>说明（可选）</span>
                    <input
                      className="luka-input"
                      placeholder="防潮评级卡柜 A 区 1 层 1 格"
                      value={newBinDesc}
                      onChange={(e) => setNewBinDesc(e.target.value)}
                    />
                  </label>
                </div>
                <div className="luka-actions-row" style={{ marginTop: 12 }}>
                  <button type="submit" className="luka-btn primary sm" disabled={submitting || !selectedWhId}>
                    {submitting ? '创建中...' : '确认新增库位'}
                  </button>
                  <button type="button" className="luka-btn sm" onClick={() => setShowNewBinForm(false)}>
                    取消
                  </button>
                </div>
              </form>
            )}

            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>库位编码</th>
                    <th>库区</th>
                    <th>说明</th>
                    <th>在库/在途实物</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {bins.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="luka-empty">
                        暂无库位，点击右上角「+ 新增库位」创建。
                      </td>
                    </tr>
                  ) : (
                    bins.map((b) => (
                      <tr key={b.id}>
                        <td className="luka-mono">
                          <strong>{b.bin_code}</strong>
                        </td>
                        <td>
                          <span className="l-badge gray">{b.zone_label}</span>
                        </td>
                        <td>{b.description || '—'}</td>
                        <td className="luka-num-nowrap">
                          <strong>{b.active_lot_count}</strong>
                        </td>
                        <td>
                          {b.is_enabled ? (
                            <span className="l-badge green">启用</span>
                          ) : (
                            <span className="l-badge red">已停用</span>
                          )}
                        </td>
                        <td>
                          {b.is_enabled ? (
                            <button
                              type="button"
                              className="luka-btn sm danger-ghost"
                              disabled={!canEditBins || submitting}
                              title={!canEditBins ? '缺少 warehouse:bin:write 权限' : undefined}
                              onClick={() => void handleToggleBin(b)}
                            >
                              停用库位
                            </button>
                          ) : (
                            <span className="luka-field-hint">已永久退役</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'cert' && canLookupCert && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form className="luka-card" onSubmit={handleLookupCert}>
            <div className="luka-card-head">
              <h2 className="luka-card-title">
                评级证号精确反查（仅仓管受限视图）
                <HelpTip text="评级证书编号仅存仓管受限表，严禁透出至玩家端公开接口，用于发货核对真品实物与争议查证。" />
              </h2>
            </div>
            <div className="luka-form-grid luka-form-grid-3" style={{ alignItems: 'end' }}>
              <label>
                <span>评级机构</span>
                <select className="luka-select" value={certEntity} onChange={(e) => setCertEntity(e.target.value)}>
                  <option value="PSA">PSA</option>
                  <option value="BGS">BGS</option>
                  <option value="CGC">CGC</option>
                  <option value="SGC">SGC</option>
                  <option value="TAG">TAG</option>
                  <option value="ARS">ARS</option>
                </select>
              </label>
              <label>
                <span>评级证书编号 (cert_number)</span>
                <input
                  className="luka-input luka-mono"
                  placeholder="精确输入证书号"
                  value={certNumber}
                  onChange={(e) => setCertNumber(e.target.value)}
                  required
                />
              </label>
              <div>
                <button type="submit" className="luka-btn primary" disabled={!selectedWhId || submitting}>
                  {submitting ? '查询中...' : '反查实物'}
                </button>
              </div>
            </div>
          </form>

          {foundLot && (
            <div className="luka-card">
              <div className="luka-card-head">
                <h2 className="luka-card-title">
                  实物明细 · Lot #{foundLot.id} <span className="l-badge green">{foundLot.status}</span>
                </h2>
              </div>
              <div className="luka-table-wrap">
                <table className="luka-table">
                  <tbody>
                    <tr>
                      <th>SKU</th>
                      <td>
                        <strong>{foundLot.sku_code}</strong> · {foundLot.sku_display_name}
                      </td>
                      <th>存放库位</th>
                      <td>
                        <strong>{foundLot.bin_code}</strong>
                      </td>
                    </tr>
                    <tr>
                      <th>评级机构 / 证号</th>
                      <td>
                        {foundLot.grade_entity} #{foundLot.cert_number}
                      </td>
                      <th>入库批次 / 序号</th>
                      <td>
                        {foundLot.intake_ref} (#{foundLot.unit_seq})
                      </td>
                    </tr>
                    <tr>
                      <th>采购原币成本</th>
                      <td>
                        {formatMinorMoney(foundLot.unit_cost_minor, foundLot.cost_precision, '', foundLot.cost_currency)}
                      </td>
                      <th>绑定玩家藏品 ID</th>
                      <td>{foundLot.allocated_vault_item_id ?? '未绑定（在库可分配）'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

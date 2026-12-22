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

function formatMinor(minor: number, precision: number, currency: string): string {
  const scale = Math.pow(10, precision);
  const val = (minor / scale).toFixed(precision);
  return `${currency} ${val}`;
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
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // New warehouse form
  const [newWhCode, setNewWhCode] = useState('');
  const [newWhName, setNewWhName] = useState('');
  const [newWhCountry, setNewWhCountry] = useState('TH');
  const [newWhTZ, setNewWhTZ] = useState('Asia/Bangkok');

  // New bin form
  const [newBinCode, setNewBinCode] = useState('');
  const [newBinZone, setNewBinZone] = useState('VAULT');
  const [newBinDesc, setNewBinDesc] = useState('');

  // Intake form
  const [intakeMode, setIntakeMode] = useState<'SPOT' | 'PREORDER_QUOTA'>('SPOT');
  const [intakeSkuId, setIntakeSkuId] = useState('');
  const [intakeBinId, setIntakeBinId] = useState('');
  const [intakeRef, setIntakeRef] = useState(() => genRef('INT'));
  const [intakeIdemKey, setIntakeIdemKey] = useState(() => genIdemKey('idem-spot'));
  const [intakeQty, setIntakeQty] = useState('1');
  const [intakeAllocQty, setIntakeAllocQty] = useState('0');
  const [intakeCertsRaw, setIntakeCertsRaw] = useState('');
  const [costCurrency, setCostCurrency] = useState('THB');
  const [unitCostMinor, setUnitCostMinor] = useState('10000');
  const [costPrecision, setCostPrecision] = useState('2');
  const [budgetCurrency, setBudgetCurrency] = useState('JPY');
  const [maxBudgetMinor, setMaxBudgetMinor] = useState('5000');
  const [budgetPrecision, setBudgetPrecision] = useState('0');
  const [lastReceipt, setLastReceipt] = useState<IntakeReceipt | null>(null);

  // Allocation / Supply selection inline controls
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
    setToast(null);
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
      await loadWarehouses();
      setSelectedWhId(created.id);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    }
  }

  async function handleCreateBin(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId) return;
    setToast(null);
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
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    }
  }

  async function handleToggleBin(bin: WarehouseBin) {
    if (!selectedWhId) return;
    setToast(null);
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
    }
  }

  async function handleSubmitIntake(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !intakeSkuId) return;
    setToast(null);
    try {
      const qty = Number(intakeQty);
      const payload: Record<string, unknown> = {
        mode: intakeMode,
        sku_id: intakeSkuId,
        intake_ref: intakeRef.trim(),
        idempotency_key: intakeIdemKey.trim(),
        qty,
      };
      if (intakeMode === 'SPOT') {
        payload.bin_id = intakeBinId;
        payload.allocate_to_pool_qty = Number(intakeAllocQty || '0');
        payload.cost_currency = costCurrency.trim().toUpperCase();
        payload.unit_cost_minor = Number(unitCostMinor);
        payload.cost_precision = Number(costPrecision);
        if (selectedIntakeSKU?.sku_type === 'GRADED_CARD') {
          payload.cert_numbers = intakeCertsRaw
            .split(/[\r\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        }
      } else {
        payload.budget_currency = budgetCurrency.trim().toUpperCase();
        payload.max_budget_minor = Number(maxBudgetMinor);
        payload.budget_precision = Number(budgetPrecision);
      }

      const receipt = await adminFetch<IntakeReceipt>(`/api/v1/admin/warehouses/${selectedWhId}/intakes`, {
        method: 'POST',
        headers: { 'Idempotency-Key': intakeIdemKey.trim() },
        body: JSON.stringify(payload),
      });
      setLastReceipt(receipt);
      setToast({
        kind: 'ok',
        text: receipt.replayed
          ? `幂等重放命中：批次 ${receipt.intake_ref} 返回原回执，未重复加库存`
          : intakeMode === 'SPOT'
            ? `现货入库成功：${receipt.qty} 件（H=${receipt.ledger?.physical_on_hand}，U=${receipt.ledger?.unallocated}，P=${receipt.ledger?.pool_allocated_available}）；当前仍未自动选源`
            : `先挂配额建账成功：修订 v${receipt.quota?.supply_revision}（${receipt.qty} 件）；当前仍未自动选源`,
      });
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    }
  }

  async function handleAdjustAllocation(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !allocTarget) return;
    setToast(null);
    try {
      const led = await adminFetch(`/api/v1/admin/warehouses/${selectedWhId}/allocations`, {
        method: 'POST',
        body: JSON.stringify({
          sku_id: allocTarget.sku_id,
          direction: allocDir,
          qty: Number(allocQty),
        }),
      });
      void led;
      setToast({
        kind: 'ok',
        text: `已${allocDir === 'ALLOCATE' ? '划拨入池 (U→P)' : '退回未划拨 (P→U)'} ${allocQty} 件`,
      });
      setAllocTarget(null);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    }
  }

  async function handleSelectSupplySource(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !selectTarget) return;
    setToast(null);
    try {
      await adminFetch(`/api/v1/admin/warehouses/${selectedWhId}/supply-selection`, {
        method: 'POST',
        body: JSON.stringify({
          sku_id: selectTarget.sku_id,
          selected_source: selectSource,
          active_quota_revision: selectSource === 'PREORDER_QUOTA' ? Number(selectQuotaRev) : 0,
        }),
      });
      setToast({
        kind: 'ok',
        text: `已将 ${selectTarget.sku_code} 显式选源为 ${selectSource}${
          selectSource === 'PREORDER_QUOTA' ? ` (v${selectQuotaRev})` : ''
        }`,
      });
      setSelectTarget(null);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      setToast({ kind: 'err', text: String(err) });
    }
  }

  async function handleLookupCert(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId) return;
    setToast(null);
    setFoundLot(null);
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
    }
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>主仓与库位 WMS</h1>
          <p>
            仓库 / 库位管理 · 现货原币入库与证号防重 · 先挂配额建账 · 五态守恒 (H = U + P + R + G + T) 与显式选源
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <select
            className="l-select"
            style={{ minWidth: 240 }}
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
            className="l-btn"
            onClick={() => {
              void loadWarehouses();
              void loadWarehouseData(selectedWhId);
            }}
          >
            刷新
          </button>
        </div>
      </div>

      {toast && (
        <div
          className="luka-card"
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderColor: toast.kind === 'ok' ? '#16a34a' : '#dc2626',
            background: toast.kind === 'ok' ? '#f0fdf4' : '#fef2f2',
            color: toast.kind === 'ok' ? '#166534' : '#991b1b',
            fontSize: 13,
          }}
        >
          {toast.text}
        </div>
      )}

      <div className="luka-tabs" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className={`luka-tab ${tab === 'inventory' ? 'active' : ''}`}
          onClick={() => setTab('inventory')}
        >
          五态库存与显式选源 ({summaries.length})
        </button>
        <button
          type="button"
          className={`luka-tab ${tab === 'intake' ? 'active' : ''}`}
          onClick={() => setTab('intake')}
        >
          现货入库 / 先挂配额
        </button>
        <button
          type="button"
          className={`luka-tab ${tab === 'bins' ? 'active' : ''}`}
          onClick={() => setTab('bins')}
        >
          仓库与库位管理 ({bins.length})
        </button>
        {canLookupCert && (
          <button
            type="button"
            className={`luka-tab ${tab === 'cert' ? 'active' : ''}`}
            onClick={() => setTab('cert')}
          >
            评级证号反查 (受限)
          </button>
        )}
      </div>

      {tab === 'inventory' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="luka-card">
            <div className="luka-card-head">
              <div>
                <h3>五态库存守恒总账 · {selectedWh ? `${selectedWh.warehouse_code}` : '未选仓'}</h3>
                <p className="luka-field-hint">
                  恒等式 <code>H = U(未划拨) + P(可抽) + R(预占) + G(已授) + T(发货锁)</code>；
                  未显式选源 (<code>selected_source = NULL</code>) 严禁入池。
                </p>
              </div>
              {loading && <span className="l-badge gray">加载中...</span>}
            </div>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>类型</th>
                    <th>在售供给源</th>
                    <th>H (在库)</th>
                    <th>U (未划拨)</th>
                    <th>P (可抽)</th>
                    <th>R / G / T</th>
                    <th>先挂配额</th>
                    <th>入池门禁</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {summaries.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', color: '#737373', padding: 24 }}>
                        该仓库暂无入库记录，请先在「现货入库 / 先挂配额」页录入库存。
                      </td>
                    </tr>
                  ) : (
                    summaries.map((item) => (
                      <tr key={item.sku_id}>
                        <td>
                          <strong>{item.sku_code}</strong>
                          <div style={{ fontSize: 12, color: '#737373' }}>{item.display_name}</div>
                        </td>
                        <td>
                          <span className="l-badge gray">{item.sku_type}</span>
                        </td>
                        <td>
                          {item.state.selected_source === null ? (
                            <span className="l-badge red">未选源 (禁入池)</span>
                          ) : item.state.selected_source === 'IN_VAULT' ? (
                            <span className="l-badge green">IN_VAULT (现货)</span>
                          ) : (
                            <span className="l-badge blue">
                              PREORDER_QUOTA v{item.state.active_quota_revision}
                            </span>
                          )}
                        </td>
                        <td>
                          <strong>{item.ledger.physical_on_hand}</strong>
                        </td>
                        <td>{item.ledger.unallocated}</td>
                        <td>
                          <strong style={{ color: item.ledger.pool_allocated_available <= 5 ? '#b45309' : '#15803d' }}>
                            {item.ledger.pool_allocated_available}
                          </strong>
                        </td>
                        <td style={{ fontSize: 12, color: '#525252' }}>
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
                                {formatMinor(q.max_budget_minor, q.budget_precision, q.budget_currency)})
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
                          {canSupply && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="l-btn sm"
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
                                className="l-btn sm primary"
                                onClick={() => {
                                  setSelectTarget(item);
                                  setSelectSource(item.state.selected_source ?? 'IN_VAULT');
                                  setSelectQuotaRev(
                                    String(
                                      item.state.active_quota_revision ||
                                        item.state.latest_quota_revision ||
                                        1,
                                    ),
                                  );
                                }}
                              >
                                选源/切源
                              </button>
                            </div>
                          )}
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
                <h3>
                  五态划拨 · {allocTarget.sku_code} (U={allocTarget.ledger.unallocated}, P=
                  {allocTarget.ledger.pool_allocated_available})
                </h3>
                <button type="button" className="l-btn sm" onClick={() => setAllocTarget(null)}>
                  取消
                </button>
              </div>
              <div className="luka-form-grid">
                <label className="luka-field">
                  <span>方向</span>
                  <select
                    className="l-select"
                    value={allocDir}
                    onChange={(e) => setAllocDir(e.target.value as 'ALLOCATE' | 'RECALL')}
                  >
                    <option value="ALLOCATE">ALLOCATE：未划拨 (U) → 可抽现货 (P)</option>
                    <option value="RECALL">RECALL：可抽现货 (P) → 未划拨 (U)</option>
                  </select>
                </label>
                <label className="luka-field">
                  <span>件数</span>
                  <input
                    className="l-input"
                    type="number"
                    min={1}
                    value={allocQty}
                    onChange={(e) => setAllocQty(e.target.value)}
                    required
                  />
                </label>
              </div>
              <div style={{ marginTop: 12 }}>
                <button type="submit" className="l-btn primary">
                  确认划拨
                </button>
              </div>
            </form>
          )}

          {selectTarget && (
            <form className="luka-card" onSubmit={handleSelectSupplySource}>
              <div className="luka-card-head">
                <h3>显式选源 / 切源 · {selectTarget.sku_code}</h3>
                <button type="button" className="l-btn sm" onClick={() => setSelectTarget(null)}>
                  取消
                </button>
              </div>
              <p className="luka-field-hint" style={{ marginBottom: 12 }}>
                T0-4 红线：未选源前 SKU 严禁发布入池；若有关联活跃概率池，切换来源前必须先下架停池（否则返回 409 ACTIVE_POOL_EXISTS）。
              </p>
              <div className="luka-form-grid">
                <label className="luka-field">
                  <span>当前在售供给来源</span>
                  <select
                    className="l-select"
                    value={selectSource}
                    onChange={(e) => setSelectSource(e.target.value as SupplySource)}
                  >
                    <option value="IN_VAULT">IN_VAULT (实物现货)</option>
                    <option value="PREORDER_QUOTA">PREORDER_QUOTA (先挂后采配额)</option>
                  </select>
                </label>
                {selectSource === 'PREORDER_QUOTA' && (
                  <label className="luka-field">
                    <span>生效配额修订号 (supply_revision)</span>
                    <input
                      className="l-input"
                      type="number"
                      min={1}
                      value={selectQuotaRev}
                      onChange={(e) => setSelectQuotaRev(e.target.value)}
                      required
                    />
                  </label>
                )}
              </div>
              <div style={{ marginTop: 12 }}>
                <button type="submit" className="l-btn primary">
                  提交选源（记入审计日志）
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'intake' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <form className="luka-card" onSubmit={handleSubmitIntake}>
            <div className="luka-card-head">
              <div>
                <h3>入库与先挂配额建账 · {selectedWh ? selectedWh.warehouse_code : '请先选择仓库'}</h3>
                <p className="luka-field-hint">
                  保留采购原币三元组；原封盒/原封箱强制整件入库禁拆零；入库绝不自动勾选 <code>selected_source</code>。
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="l-btn sm"
                  onClick={() => {
                    setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
                    setIntakeIdemKey(genIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                  }}
                >
                  生成新批次号 & 幂等键
                </button>
              </div>
            </div>

            <div className="luka-form-grid">
              <label className="luka-field">
                <span>入账模式</span>
                <select
                  className="l-select"
                  value={intakeMode}
                  onChange={(e) => {
                    const next = e.target.value as 'SPOT' | 'PREORDER_QUOTA';
                    setIntakeMode(next);
                    setIntakeRef(genRef(next === 'SPOT' ? 'INT' : 'QTA'));
                    setIntakeIdemKey(genIdemKey(next === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                  }}
                >
                  <option value="SPOT">SPOT · 现货实物入库 (br_inv_stock_lots + 五态总账)</option>
                  <option value="PREORDER_QUOTA">PREORDER_QUOTA · 先挂后采配额修订建账</option>
                </select>
              </label>

              <label className="luka-field">
                <span>商品 SKU</span>
                <select
                  className="l-select"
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

              <label className="luka-field">
                <span>入库批次单号 (intake_ref)</span>
                <input
                  className="l-input"
                  value={intakeRef}
                  onChange={(e) => setIntakeRef(e.target.value)}
                  required
                />
              </label>

              <label className="luka-field">
                <span>全局幂等键 (Idempotency-Key)</span>
                <input
                  className="l-input"
                  value={intakeIdemKey}
                  onChange={(e) => setIntakeIdemKey(e.target.value)}
                  required
                />
              </label>

              <label className="luka-field">
                <span>入库件数 (整数整件)</span>
                <input
                  className="l-input"
                  type="number"
                  min={1}
                  max={500}
                  value={intakeQty}
                  onChange={(e) => setIntakeQty(e.target.value)}
                  required
                />
              </label>

              {intakeMode === 'SPOT' ? (
                <>
                  <label className="luka-field">
                    <span>目标启用库位</span>
                    <select
                      className="l-select"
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

                  <label className="luka-field">
                    <span>同步划拨入池件数 (0~qty)</span>
                    <input
                      className="l-input"
                      type="number"
                      min={0}
                      max={Number(intakeQty) || 0}
                      value={intakeAllocQty}
                      onChange={(e) => setIntakeAllocQty(e.target.value)}
                    />
                  </label>

                  <label className="luka-field">
                    <span>采购原币种 (ISO-4217)</span>
                    <input
                      className="l-input"
                      value={costCurrency}
                      onChange={(e) => setCostCurrency(e.target.value.toUpperCase())}
                      maxLength={3}
                      required
                    />
                  </label>

                  <label className="luka-field">
                    <span>单件采购原币整数成本 (minor)</span>
                    <input
                      className="l-input"
                      type="number"
                      min={1}
                      value={unitCostMinor}
                      onChange={(e) => setUnitCostMinor(e.target.value)}
                      required
                    />
                  </label>

                  <label className="luka-field">
                    <span>原币精度 (0~6，JPY=0 / THB,USD=2)</span>
                    <input
                      className="l-input"
                      type="number"
                      min={0}
                      max={6}
                      value={costPrecision}
                      onChange={(e) => setCostPrecision(e.target.value)}
                      required
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="luka-field">
                    <span>预算原币种 (ISO-4217)</span>
                    <input
                      className="l-input"
                      value={budgetCurrency}
                      onChange={(e) => setBudgetCurrency(e.target.value.toUpperCase())}
                      maxLength={3}
                      required
                    />
                  </label>
                  <label className="luka-field">
                    <span>单件最高采购预算整数 (minor)</span>
                    <input
                      className="l-input"
                      type="number"
                      min={1}
                      value={maxBudgetMinor}
                      onChange={(e) => setMaxBudgetMinor(e.target.value)}
                      required
                    />
                  </label>
                  <label className="luka-field">
                    <span>预算原币精度 (0~6)</span>
                    <input
                      className="l-input"
                      type="number"
                      min={0}
                      max={6}
                      value={budgetPrecision}
                      onChange={(e) => setBudgetPrecision(e.target.value)}
                      required
                    />
                  </label>
                </>
              )}
            </div>

            {intakeMode === 'SPOT' && selectedIntakeSKU?.sku_type === 'GRADED_CARD' && (
              <div style={{ marginTop: 14 }}>
                <label className="luka-field">
                  <span>
                    评级证书编号列表（每行 1 个，须与件数 {intakeQty} 严格一致；机构{' '}
                    <strong>{selectedIntakeSKU.grade_entity}</strong> 全局防重）
                  </span>
                  <textarea
                    className="l-input"
                    rows={4}
                    placeholder={'例如：\n99001122\n99001123'}
                    value={intakeCertsRaw}
                    onChange={(e) => setIntakeCertsRaw(e.target.value)}
                    required
                  />
                </label>
              </div>
            )}

            <div style={{ marginTop: 16, display: 'flex', gap: 10, alignItems: 'center' }}>
              <button
                type="submit"
                className="l-btn primary"
                disabled={!canIntake || !selectedWhId || !intakeSkuId}
              >
                提交{intakeMode === 'SPOT' ? '现货入库' : '先挂配额建账'}
              </button>
              <span className="luka-field-hint">
                提示：重复点击提交（保留同批次号与同幂等键）可验证幂等重放不重复加库存。
              </span>
            </div>
          </form>

          {lastReceipt && (
            <div className="luka-card">
              <div className="luka-card-head">
                <h3>
                  最近一次回执 · {lastReceipt.intake_ref}{' '}
                  {lastReceipt.replayed ? (
                    <span className="l-badge blue">IDEMPOTENT REPLAY</span>
                  ) : (
                    <span className="l-badge green">COMMITTED</span>
                  )}
                </h3>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: 12,
                  background: '#f8fafc',
                  borderRadius: 8,
                  fontSize: 12,
                  overflowX: 'auto',
                }}
              >
                {JSON.stringify(lastReceipt, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}

      {tab === 'bins' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {canEditBins && (
            <div className="luka-split-2">
              <form className="luka-card" onSubmit={handleCreateWarehouse}>
                <div className="luka-card-head">
                  <h3>新建实体主仓</h3>
                  <span className="l-badge gray">同步映射站点 {activeSite || 'GLOBAL'}</span>
                </div>
                <div className="luka-form-grid">
                  <label className="luka-field">
                    <span>仓库编码</span>
                    <input
                      className="l-input"
                      placeholder="TH-BKK-MAIN"
                      value={newWhCode}
                      onChange={(e) => setNewWhCode(e.target.value)}
                      required
                    />
                  </label>
                  <label className="luka-field">
                    <span>仓库名称</span>
                    <input
                      className="l-input"
                      placeholder="Bangkok Main Vault"
                      value={newWhName}
                      onChange={(e) => setNewWhName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="luka-field">
                    <span>所在国家 (ISO-2)</span>
                    <input
                      className="l-input"
                      value={newWhCountry}
                      onChange={(e) => setNewWhCountry(e.target.value.toUpperCase())}
                      maxLength={2}
                      required
                    />
                  </label>
                  <label className="luka-field">
                    <span>IANA 时区</span>
                    <input
                      className="l-input"
                      value={newWhTZ}
                      onChange={(e) => setNewWhTZ(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <div style={{ marginTop: 12 }}>
                  <button type="submit" className="l-btn primary">
                    创建仓库
                  </button>
                </div>
              </form>

              <form className="luka-card" onSubmit={handleCreateBin}>
                <div className="luka-card-head">
                  <h3>新增库位 · {selectedWh ? selectedWh.warehouse_code : '未选仓'}</h3>
                  <span className="l-badge gray">编码仓内永久唯一</span>
                </div>
                <div className="luka-form-grid">
                  <label className="luka-field">
                    <span>库位编码 (bin_code)</span>
                    <input
                      className="l-input"
                      placeholder="A-01-01"
                      value={newBinCode}
                      onChange={(e) => setNewBinCode(e.target.value)}
                      required
                    />
                  </label>
                  <label className="luka-field">
                    <span>库区标签</span>
                    <input
                      className="l-input"
                      placeholder="VAULT / SEALED / QUARANTINE"
                      value={newBinZone}
                      onChange={(e) => setNewBinZone(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <label className="luka-field" style={{ marginTop: 10 }}>
                  <span>说明</span>
                  <input
                    className="l-input"
                    placeholder="防潮评级卡柜 A 区 1 层 1 格"
                    value={newBinDesc}
                    onChange={(e) => setNewBinDesc(e.target.value)}
                  />
                </label>
                <div style={{ marginTop: 12 }}>
                  <button type="submit" className="l-btn primary" disabled={!selectedWhId}>
                    新增库位
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="luka-card">
            <div className="luka-card-head">
              <h3>库位台账 ({bins.length})</h3>
              <p className="luka-field-hint">有在库或在途实物的库位禁止停用；停用后的编码永久不可复用。</p>
            </div>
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
                      <td colSpan={6} style={{ textAlign: 'center', color: '#737373', padding: 20 }}>
                        暂无库位
                      </td>
                    </tr>
                  ) : (
                    bins.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <strong>{b.bin_code}</strong>
                        </td>
                        <td>
                          <span className="l-badge gray">{b.zone_label}</span>
                        </td>
                        <td>{b.description || '—'}</td>
                        <td>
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
                          {canEditBins &&
                            (b.is_enabled ? (
                              <button
                                type="button"
                                className="l-btn sm"
                                onClick={() => void handleToggleBin(b)}
                              >
                                停用库位
                              </button>
                            ) : (
                              <span style={{ fontSize: 12, color: '#a3a3a3' }}>已永久退役</span>
                            ))}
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
              <div>
                <h3>评级证号精确反查 (仅仓管受限视图)</h3>
                <p className="luka-field-hint">
                  T0-6 红线：评级证书编号仅存 <code>br_inv_stock_lots</code> 仓管受限表，严禁透出至玩家端 <code>:9999</code> 接口与审计明文。
                </p>
              </div>
            </div>
            <div className="luka-form-grid">
              <label className="luka-field">
                <span>评级机构</span>
                <select
                  className="l-select"
                  value={certEntity}
                  onChange={(e) => setCertEntity(e.target.value)}
                >
                  <option value="PSA">PSA</option>
                  <option value="BGS">BGS</option>
                  <option value="CGC">CGC</option>
                  <option value="SGC">SGC</option>
                  <option value="TAG">TAG</option>
                  <option value="ARS">ARS</option>
                </select>
              </label>
              <label className="luka-field">
                <span>评级证书编号 (cert_number)</span>
                <input
                  className="l-input"
                  placeholder="精确输入证书号"
                  value={certNumber}
                  onChange={(e) => setCertNumber(e.target.value)}
                  required
                />
              </label>
            </div>
            <div style={{ marginTop: 12 }}>
              <button type="submit" className="l-btn primary" disabled={!selectedWhId}>
                反查实物
              </button>
            </div>
          </form>

          {foundLot && (
            <div className="luka-card">
              <div className="luka-card-head">
                <h3>
                  实物明细 · Lot #{foundLot.id} <span className="l-badge green">{foundLot.status}</span>
                </h3>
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
                        {formatMinor(foundLot.unit_cost_minor, foundLot.cost_precision, foundLot.cost_currency)}
                      </td>
                      <th>绑定玩家藏品 ID</th>
                      <td>{foundLot.allocated_vault_item_id ?? '未绑定 (在库可分配)'}</td>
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

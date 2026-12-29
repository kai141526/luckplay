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
import { CertTagInput } from '../../shared/CertTagInput';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { HelpTip } from '../../shared/HelpTip';
import { formatMinorMoney, parseMajorToMinor } from '../../shared/moneyUnits';
import { SingleSkuPickerModal } from '../../shared/components/SingleSkuPickerModal';

type WMSTab = 'inventory' | 'intake' | 'bins' | 'cert';

const CURRENCY_PRESETS = [
  { code: 'THB', label: 'THB · 泰铢（2位小数）', decimals: 2 },
  { code: 'USD', label: 'USD · 美元（2位小数）', decimals: 2 },
  { code: 'JPY', label: 'JPY · 日元（0位小数）', decimals: 0 },
  { code: 'CNY', label: 'CNY · 人民币（2位小数）', decimals: 2 },
  { code: 'HKD', label: 'HKD · 港币（2位小数）', decimals: 2 },
  { code: 'MYR', label: 'MYR · 马来西亚林吉特（2位小数）', decimals: 2 },
  { code: 'SGD', label: 'SGD · 新加坡元（2位小数）', decimals: 2 },
];

const BIN_ZONE_OPTIONS = [
  { value: 'VAULT', label: 'VAULT · 评级卡金库区' },
  { value: 'SEALED', label: 'SEALED · 原封盒/箱存储区' },
  { value: 'RAW', label: 'RAW · 裸卡/散卡区' },
  { value: 'QUARANTINE', label: 'QUARANTINE · 质检隔离区' },
];

function genRef(prefix: string): string {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${ymd}-${rand}`;
}

function genAutoIdemKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${Date.now()}-${rand}`;
}

interface WarehousePageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function WarehousePage({ operator, perms, sites, activeSite }: WarehousePageProps) {
  const { confirm, notify } = useAdminFeedback();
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

  // Modals & read-only protection
  const [showNewWhModal, setShowNewWhModal] = useState(false);
  const [showNewBinModal, setShowNewBinModal] = useState(false);
  const [intakeEditing, setIntakeEditing] = useState(false);

  // New warehouse form
  const [newWhCode, setNewWhCode] = useState('');
  const [newWhName, setNewWhName] = useState('');
  const [newWhCountry, setNewWhCountry] = useState('TH');
  const [newWhTZ, setNewWhTZ] = useState('Asia/Bangkok');
  const [whModalError, setWhModalError] = useState<string | null>(null);

  // New bin form
  const [newBinCode, setNewBinCode] = useState('');
  const [newBinZone, setNewBinZone] = useState('VAULT');
  const [newBinDesc, setNewBinDesc] = useState('');
  const [binModalError, setBinModalError] = useState<string | null>(null);

  // Intake form (idempotency_key is purely internal & auto-generated — never manually typed)
  const [intakeMode, setIntakeMode] = useState<'SPOT' | 'PREORDER_QUOTA'>('SPOT');
  const [intakeSkuId, setIntakeSkuId] = useState('');
  const [skuPickerOpen, setSkuPickerOpen] = useState(false);
  const [intakeBinId, setIntakeBinId] = useState('');
  const [intakeRef, setIntakeRef] = useState(() => genRef('INT'));
  const [intakeIdemKey, setIntakeIdemKey] = useState(() => genAutoIdemKey('idem-spot'));
  const [intakeQty, setIntakeQty] = useState('1');
  const [intakeAllocQty, setIntakeAllocQty] = useState('0');
  const [intakeCerts, setIntakeCerts] = useState<string[]>([]);
  const [costCurrency, setCostCurrency] = useState('THB');
  const [unitCostMajor, setUnitCostMajor] = useState('100.00');
  const [costPrecision, setCostPrecision] = useState('2');
  const [budgetCurrency, setBudgetCurrency] = useState('JPY');
  const [maxBudgetMajor, setMaxBudgetMajor] = useState('5000');
  const [budgetPrecision, setBudgetPrecision] = useState('0');
  const [intakeErrors, setIntakeErrors] = useState<Record<string, string>>({});
  const [lastReceipt, setLastReceipt] = useState<IntakeReceipt | null>(null);

  // Centered Modal state for Allocation & Supply Source Selection
  const [allocTarget, setAllocTarget] = useState<SKUInventorySummary | null>(null);
  const [allocDir, setAllocDir] = useState<'ALLOCATE' | 'RECALL'>('ALLOCATE');
  const [allocQty, setAllocQty] = useState('1');
  const [allocError, setAllocError] = useState<string | null>(null);

  const [selectTarget, setSelectTarget] = useState<SKUInventorySummary | null>(null);
  const [selectSource, setSelectSource] = useState<SupplySource>('IN_VAULT');
  const [selectQuotaRev, setSelectQuotaRev] = useState('1');
  const [selectError, setSelectError] = useState<string | null>(null);

  // Centered Modal state for SKU Physical Stock Lots & Grade Cert Numbers
  const [lotsTarget, setLotsTarget] = useState<SKUInventorySummary | null>(null);
  const [lotsList, setLotsList] = useState<StockLot[]>([]);
  const [lotsLoading, setLotsLoading] = useState(false);
  const [lotsError, setLotsError] = useState<string | null>(null);
  const [lotsStatusFilter, setLotsStatusFilter] = useState<string>('ALL');
  const [lotsSearch, setLotsSearch] = useState('');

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
      const msg = `加载仓库失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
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
      const msg = `加载仓库数据失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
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

  function openAllocModal(item: SKUInventorySummary) {
    setAllocTarget(item);
    setAllocError(null);
    if (item.ledger.unallocated > 0) {
      setAllocDir('ALLOCATE');
      setAllocQty(String(item.ledger.unallocated));
    } else if (item.ledger.pool_allocated_available > 0) {
      setAllocDir('RECALL');
      setAllocQty('1');
    } else {
      setAllocDir('ALLOCATE');
      setAllocQty('1');
    }
  }

  function openSelectModal(item: SKUInventorySummary) {
    setSelectTarget(item);
    setSelectError(null);
    setSelectSource(item.state.selected_source ?? 'IN_VAULT');
    setSelectQuotaRev(
      String(item.state.active_quota_revision || item.state.latest_quota_revision || 1),
    );
  }

  async function openLotsModal(item: SKUInventorySummary) {
    if (!selectedWhId || !canLookupCert) return;
    setLotsTarget(item);
    setLotsList([]);
    setLotsError(null);
    setLotsStatusFilter('ALL');
    setLotsSearch('');
    setLotsLoading(true);
    try {
      const res = await adminFetch<{ items: StockLot[] }>(
        `/api/v1/admin/warehouses/${selectedWhId}/lots?sku_id=${encodeURIComponent(item.sku_id)}&limit=300`,
      );
      setLotsList(res.items ?? []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLotsError(msg);
      notify('err', `加载实物明细失败：${msg}`);
    } finally {
      setLotsLoading(false);
    }
  }

  const filteredLots = useMemo(() => {
    const kw = lotsSearch.trim().toLowerCase();
    return lotsList.filter((l) => {
      if (lotsStatusFilter !== 'ALL' && l.status !== lotsStatusFilter) return false;
      if (kw) {
        const hit =
          (l.cert_number ?? '').toLowerCase().includes(kw) ||
          (l.bin_code ?? '').toLowerCase().includes(kw) ||
          (l.intake_ref ?? '').toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });
  }, [lotsList, lotsStatusFilter, lotsSearch]);

  const lotStatusCounts = useMemo(() => {
    const c = { IN_STOCK: 0, PRE_RESERVED: 0, GRANTED: 0, LOCKED_SHIP: 0, SHIPPED_OUT: 0 };
    for (const l of lotsList) {
      if (l.status in c) c[l.status as keyof typeof c] += 1;
    }
    return c;
  }, [lotsList]);

  async function handleCreateWarehouse(e: FormEvent) {
    e.preventDefault();
    if (!canEditBins || submitting) return;
    setWhModalError(null);
    if (!newWhCode.trim() || !newWhName.trim() || !newWhCountry.trim() || !newWhTZ.trim()) {
      const msg = '请完整填写仓库编码、仓库名称、所在国家与时区';
      setWhModalError(msg);
      notify('err', msg);
      return;
    }
    const ok = await confirm({
      title: '确认新建实体主仓',
      message: `确定新建主仓 ${newWhCode.trim().toUpperCase()}（${newWhName.trim()}）并映射到站点 ${activeSite || 'GLOBAL'} 吗？`,
      confirmText: '确认创建',
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      const created = await adminFetch<Warehouse>('/api/v1/admin/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          warehouse_code: newWhCode.trim().toUpperCase(),
          warehouse_name: newWhName.trim(),
          country_code: newWhCountry.trim().toUpperCase(),
          iana_timezone: newWhTZ.trim(),
          site_code: activeSite || undefined,
          is_default: true,
        }),
      });
      const msg = `已创建主仓 ${created.warehouse_code}（并映射至站点 ${activeSite || 'GLOBAL'}）`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
      setNewWhCode('');
      setNewWhName('');
      setShowNewWhModal(false);
      await loadWarehouses();
      setSelectedWhId(created.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setWhModalError(msg);
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateBin(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !canEditBins || submitting) return;
    setBinModalError(null);
    if (!newBinCode.trim()) {
      const msg = '请填写库位编码（如 A-01-01）';
      setBinModalError(msg);
      notify('err', msg);
      return;
    }
    const ok = await confirm({
      title: '确认新增货架库位',
      message: `确定在主仓 ${selectedWh?.warehouse_code ?? ''} 新增库位 ${newBinCode.trim().toUpperCase()} 吗？`,
      detail: '库位编码在主仓内永久唯一，停用后不可复用。',
      confirmText: '确认新增',
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      const created = await adminFetch<WarehouseBin>(`/api/v1/admin/warehouses/${selectedWhId}/bins`, {
        method: 'POST',
        body: JSON.stringify({
          bin_code: newBinCode.trim().toUpperCase(),
          zone_label: newBinZone.trim() || 'VAULT',
          description: newBinDesc.trim(),
        }),
      });
      const msg = `库位 ${created.bin_code} 已创建`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
      setNewBinCode('');
      setNewBinDesc('');
      setShowNewBinModal(false);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBinModalError(msg);
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleBin(bin: WarehouseBin) {
    if (!selectedWhId || !canEditBins || submitting) return;
    const ok = await confirm({
      title: '确认停用货架库位',
      message: `确定停用库位 ${bin.bin_code} 吗？停用后该编码将永久退役不可复用。`,
      tone: 'danger',
      confirmText: '确认停用',
    });
    if (!ok) return;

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
      const msg = `库位 ${updated.bin_code} 已${updated.is_enabled ? '启用' : '停用（编码永久保留不可复用）'}`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitIntake(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !canIntake || !intakeEditing || submitting) return;
    setToast(null);
    const errs: Record<string, string> = {};

    if (!intakeSkuId) errs.intakeSkuId = '请选择需要入库的商品 SKU';
    const qty = Number(intakeQty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) {
      errs.intakeQty = '入库件数必须为 1 ~ 500 之间的整数';
    }
    if (!intakeRef.trim()) errs.intakeRef = '请填写或自动生成入库批次单号';

    const payload: Record<string, unknown> = {
      mode: intakeMode,
      sku_id: intakeSkuId,
      intake_ref: intakeRef.trim(),
      idempotency_key: intakeIdemKey,
      qty,
    };

    if (intakeMode === 'SPOT') {
      if (!intakeBinId) errs.intakeBinId = '请先选择目标启用库位（若无库位请先到「仓库与库位管理」新增）';
      const allocNum = Number(intakeAllocQty || '0');
      if (!Number.isInteger(allocNum) || allocNum < 0 || allocNum > qty) {
        errs.intakeAllocQty = `同步划拨入可抽池件数必须介于 0 ~ ${qty || 0} 之间`;
      }
      const prec = Math.max(0, Math.min(6, Number(costPrecision) || 0));
      const parsedCost = parseMajorToMinor(unitCostMajor, prec, {
        allowZero: false,
        label: `单件采购成本 (${costCurrency})`,
      });
      if (!parsedCost.ok) {
        errs.unitCostMajor = parsedCost.error;
      } else {
        payload.unit_cost_minor = parsedCost.value;
      }
      payload.bin_id = intakeBinId;
      payload.allocate_to_pool_qty = allocNum;
      payload.cost_currency = costCurrency.trim().toUpperCase();
      payload.cost_precision = prec;
      if (selectedIntakeSKU?.sku_type === 'GRADED_CARD') {
        if (intakeCerts.length !== qty) {
          errs.intakeCerts = `评级卡必须录入与入库件数一致的证书编号（当前已录入 ${intakeCerts.length} 个，需要 ${qty} 个）`;
        } else {
          payload.cert_numbers = intakeCerts;
        }
      }
    } else {
      const prec = Math.max(0, Math.min(6, Number(budgetPrecision) || 0));
      const parsedBudget = parseMajorToMinor(maxBudgetMajor, prec, {
        allowZero: false,
        label: `单件最高采购预算 (${budgetCurrency})`,
      });
      if (!parsedBudget.ok) {
        errs.maxBudgetMajor = parsedBudget.error;
      } else {
        payload.max_budget_minor = parsedBudget.value;
      }
      payload.budget_currency = budgetCurrency.trim().toUpperCase();
      payload.budget_precision = prec;
    }

    setIntakeErrors(errs);
    const firstErrKey = Object.keys(errs)[0];
    if (firstErrKey) {
      const msg = errs[firstErrKey];
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
      return;
    }

    const ok = await confirm({
      title: intakeMode === 'SPOT' ? '确认提交现货入库' : '确认提交先挂配额建账',
      message: `确定提交${intakeMode === 'SPOT' ? '现货实物入库' : '先挂后采配额建账'}（商品：${selectedIntakeSKU?.sku_code ?? intakeSkuId}，数量：${qty} 件）吗？`,
      detail:
        intakeMode === 'SPOT'
          ? `入库批次：${intakeRef.trim()} ｜ 同步划入可抽池：${Number(intakeAllocQty || '0')} 件（防重令牌由系统自动生成）`
          : `配额批次：${intakeRef.trim()} ｜ 单件最高预算：${maxBudgetMajor} ${budgetCurrency}`,
      confirmText: '确认提交',
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      const receipt = await adminFetch<IntakeReceipt>(`/api/v1/admin/warehouses/${selectedWhId}/intakes`, {
        method: 'POST',
        headers: { 'Idempotency-Key': intakeIdemKey },
        body: JSON.stringify(payload),
      });
      setLastReceipt(receipt);
      setIntakeEditing(false);
      setIntakeCerts([]);
      setIntakeErrors({});
      setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
      setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
      const okMsg = receipt.replayed
        ? `防重拦截命中：批次 ${receipt.intake_ref} 已存在，未重复增加库存`
        : intakeMode === 'SPOT'
          ? `现货入库成功：${receipt.qty} 件（总在库 ${receipt.ledger?.physical_on_hand}，未划拨 ${receipt.ledger?.unallocated}，可抽现货 ${receipt.ledger?.pool_allocated_available}）；请在「库存总账」完成选源后再上架入池`
          : `先挂配额建账成功：修订 v${receipt.quota?.supply_revision}（${receipt.qty} 件）；请在「库存总账」完成选源后再上架入池`;
      setToast({ kind: 'ok', text: okMsg });
      notify('ok', okMsg);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      // Refresh internal idempotency key after a rejected attempt so a corrected retry can proceed cleanly
      setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
      const msg = err instanceof Error ? err.message : String(err);
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdjustAllocation(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !allocTarget || !canSupply || submitting) return;
    setAllocError(null);

    const qtyNum = Number(allocQty);
    const maxAvail =
      allocDir === 'ALLOCATE'
        ? allocTarget.ledger.unallocated
        : allocTarget.ledger.pool_allocated_available;

    if (!Number.isInteger(qtyNum) || qtyNum < 1) {
      const msg = '划拨件数必须为大于等于 1 的整数';
      setAllocError(msg);
      notify('err', msg);
      return;
    }
    if (maxAvail <= 0) {
      const msg =
        allocDir === 'ALLOCATE'
          ? '当前「未划拨库存」为 0 件，无法划入可抽现货。如需退回可切换为「退回未划拨库存」，或先办理现货入库。'
          : '当前「可抽现货」为 0 件，无法执行退回操作。';
      setAllocError(msg);
      notify('err', msg);
      return;
    }
    if (qtyNum > maxAvail) {
      const msg =
        allocDir === 'ALLOCATE'
          ? `输入件数 (${qtyNum}) 超过当前可用未划拨库存 (${maxAvail} 件)，请调小件数。`
          : `输入件数 (${qtyNum}) 超过当前可抽现货 (${maxAvail} 件)，请调小件数。`;
      setAllocError(msg);
      notify('err', msg);
      return;
    }

    const actionTxt = allocDir === 'ALLOCATE' ? '划入可抽现货' : '退回未划拨库存';
    const ok = await confirm({
      title: `确认${allocDir === 'ALLOCATE' ? '划拨库存' : '退回库存'}`,
      message: `确定将商品 ${allocTarget.sku_code} ${actionTxt} ${qtyNum} 件吗？`,
      detail: `操作后预计：未划拨 ${
        allocDir === 'ALLOCATE' ? allocTarget.ledger.unallocated - qtyNum : allocTarget.ledger.unallocated + qtyNum
      } 件 ｜ 可抽现货 ${
        allocDir === 'ALLOCATE'
          ? allocTarget.ledger.pool_allocated_available + qtyNum
          : allocTarget.ledger.pool_allocated_available - qtyNum
      } 件`,
      confirmText: '确认执行',
    });
    if (!ok) return;

    setSubmitting(true);
    try {
      await adminFetch(`/api/v1/admin/warehouses/${selectedWhId}/allocations`, {
        method: 'POST',
        body: JSON.stringify({
          sku_id: allocTarget.sku_id,
          direction: allocDir,
          qty: qtyNum,
        }),
      });
      const msg = `已将 ${allocTarget.sku_code} ${actionTxt} ${qtyNum} 件`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
      setAllocTarget(null);
      setAllocError(null);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAllocError(msg);
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSelectSupplySource(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !selectTarget || !canSupply || submitting) return;
    setSelectError(null);

    if (selectSource === 'PREORDER_QUOTA') {
      const rev = Number(selectQuotaRev);
      if (!Number.isInteger(rev) || rev < 1) {
        const msg = '生效配额版本号必须为正整数';
        setSelectError(msg);
        notify('err', msg);
        return;
      }
    }

    const label = selectSource === 'IN_VAULT' ? '实物现货' : `先挂后采配额 (v${selectQuotaRev})`;
    const ok = await confirm({
      title: '确认切换在售供给方式',
      message: `确定将商品 ${selectTarget.sku_code} 的在售供给方式切换为「${label}」吗？`,
      detail: '若该商品正在已上架卡包中活跃销售，需先下架相关卡包后才允许跨模式切源。',
      confirmText: '确认切换',
    });
    if (!ok) return;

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
      const msg = `已将 ${selectTarget.sku_code} 供给方式切换为「${label}」`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
      setSelectTarget(null);
      setSelectError(null);
      await loadWarehouseData(selectedWhId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSelectError(msg);
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLookupCert(e: FormEvent) {
    e.preventDefault();
    if (!selectedWhId || submitting) return;
    if (!certNumber.trim()) {
      notify('err', '请输入需要查询的评级证书编号');
      return;
    }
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
      const msg = `已定位实物批次 #${lot.id}（存放库位：${lot.bin_code}）`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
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
            <HelpTip text="商品需先完成现货入库或先挂配额建账，并手动「选源」且库存达标后，才允许在 Pack Studio 中装入卡包。" />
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
            <HelpTip text="每批现货入库必须绑定一个启用状态的实体货架库位，有实物的库位不可停用。" />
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
          <HelpTip text="查看各商品的在库实物分布、划拨可抽库存以及指定「现货」或「先挂配额」供给来源。" />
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
                  <HelpTip text="库存按 5 个互斥状态实时守恒记账（未划拨 + 可抽现货 + 抽奖预占 + 已授藏品 + 发货锁 = 实物在库总数），确保高并发抽卡与补货绝不超卖或丢账。" />
                </h2>
              </div>
              <div className="luka-actions-row">
                <button
                  type="button"
                  className="luka-btn primary sm"
                  disabled={!canIntake}
                  title={!canIntake ? '缺少入库权限' : undefined}
                  onClick={() => {
                    setTab('intake');
                    setIntakeEditing(true);
                    setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                    setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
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
                  <option value="IN_VAULT">现货在库</option>
                  <option value="PREORDER_QUOTA">先挂配额</option>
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
                          : '没有符合筛选条件的商品记录。'}
                      </td>
                    </tr>
                  ) : (
                    filteredSummaries.map((item) => (
                      <tr key={item.sku_id}>
                        <td>
                          <strong className="luka-mono">{item.sku_code}</strong>
                          <div className="luka-field-hint">{item.display_name}</div>
                        </td>
                        <td>
                          <span className="l-badge gray">{item.sku_type}</span>
                        </td>
                        <td>
                          {item.state.selected_source === null ? (
                            <span className="l-badge red">未选源（禁入池）</span>
                          ) : item.state.selected_source === 'IN_VAULT' ? (
                            <span className="l-badge green">现货在库</span>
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
                          <div className="luka-actions-row" style={{ flexWrap: 'nowrap' }}>
                            <button
                              type="button"
                              className="luka-btn sm"
                              disabled={!canLookupCert}
                              title={!canLookupCert ? '缺少仓管实物查看权限' : '查看该 SKU 名下每一张实物的评级证号、库位与状态'}
                              onClick={() => void openLotsModal(item)}
                            >
                              实物/证号明细
                            </button>
                            <button
                              type="button"
                              className="luka-btn sm"
                              disabled={!canSupply}
                              title={!canSupply ? '缺少库存划拨权限' : undefined}
                              onClick={() => openAllocModal(item)}
                            >
                              划拨/退回
                            </button>
                            <button
                              type="button"
                              className="luka-btn sm primary"
                              disabled={!canSupply}
                              title={!canSupply ? '缺少供给选源权限' : undefined}
                              onClick={() => openSelectModal(item)}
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
        </div>
      )}

      {tab === 'intake' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="luka-card">
            <div className="luka-card-head">
              <div>
                <h2 className="luka-card-title">
                  入库与先挂配额建账 · {selectedWh ? selectedWh.warehouse_code : '请先选择仓库'}
                  <HelpTip text="支持现货实物入库（记录采购原币成本与评级证号防重）和先挂后采期货配额；防重幂等令牌由系统自动生成，无需人工填写。" />
                </h2>
              </div>
              <div className="luka-actions-row">
                {!canIntake ? (
                  <span className="l-badge amber">只读权限（缺少入库权限）</span>
                ) : !intakeEditing ? (
                  <>
                    <span className="l-badge gray">只读保护态</span>
                    <button
                      type="button"
                      className="luka-btn primary sm"
                      disabled={!selectedWhId}
                      onClick={() => {
                        setIntakeEditing(true);
                        setIntakeErrors({});
                        setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
                        setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                        setToast(null);
                      }}
                    >
                      + 发起入库 / 配额登记
                    </button>
                  </>
                ) : (
                  <>
                    <span className="l-badge amber">登记填报中（带红色 * 号为必填项）</span>
                    <button
                      type="button"
                      className="luka-btn sm"
                      onClick={() => {
                        setIntakeRef(genRef(intakeMode === 'SPOT' ? 'INT' : 'QTA'));
                        setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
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
                为防止误操作重复入库，表单默认处于只读保护态。点击右上角「+ 发起入库 / 配额登记」即可录入新批次（防重幂等键由系统后台自动生成，无需手动填写）。
              </div>
            ) : (
              <form onSubmit={handleSubmitIntake} noValidate>
                <div className="luka-form-grid luka-form-grid-3">
                  <label>
                    <span className="luka-label-row">
                      <span>入账模式</span>
                      <span className="luka-req">*</span>
                      <HelpTip text="现货实物入库：实卡已到仓；先挂后采配额：中奖后再触发采购清单买卡。" />
                    </span>
                    <select
                      className="luka-select"
                      value={intakeMode}
                      onChange={(e) => {
                        const next = e.target.value as 'SPOT' | 'PREORDER_QUOTA';
                        setIntakeMode(next);
                        setIntakeErrors({});
                        setIntakeRef(genRef(next === 'SPOT' ? 'INT' : 'QTA'));
                        setIntakeIdemKey(genAutoIdemKey(next === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                      }}
                    >
                      <option value="SPOT">现货实物入库（SPOT）</option>
                      <option value="PREORDER_QUOTA">先挂后采配额（PREORDER_QUOTA）</option>
                    </select>
                  </label>

                  <label>
                    <span className="luka-label-row">
                      <span>商品 SKU</span>
                      <span className="luka-req">*</span>
                      <HelpTip text="弹窗单选：支持卡名/SKU 模糊搜索、FMV 区间、评级形态/公司筛选与分页，大目录不再下拉卡死。" />
                    </span>
                    <button
                      type="button"
                      className={`luka-sku-pick-trigger${selectedIntakeSKU ? ' is-selected' : ''}${intakeErrors.intakeSkuId ? ' is-invalid' : ''}`}
                      onClick={() => setSkuPickerOpen(true)}
                    >
                      {selectedIntakeSKU ? (
                        <>
                          {selectedIntakeSKU.front_image_url ? (
                            <img src={selectedIntakeSKU.front_image_url} alt="" />
                          ) : null}
                          <span className="luka-sku-pick-name">
                            <strong>{selectedIntakeSKU.display_name}</strong>
                            <span className="luka-mono">
                              {selectedIntakeSKU.sku_code}
                              {selectedIntakeSKU.grade_entity ? ` · ${selectedIntakeSKU.grade_entity}` : ''}
                            </span>
                          </span>
                          <span className="l-badge blue">更换</span>
                        </>
                      ) : (
                        <>
                          <span className="luka-sku-pick-placeholder">点击选择 SKU...</span>
                          <span className="l-badge blue">选择</span>
                        </>
                      )}
                    </button>
                    {intakeErrors.intakeSkuId && <span className="luka-field-err">{intakeErrors.intakeSkuId}</span>}
                  </label>

                  <label>
                    <span className="luka-label-row">
                      <span>入库件数（整件）</span>
                      <span className="luka-req">*</span>
                      <HelpTip text="一次入库的整件数量（1 ~ 500）；原封盒/箱强制按整件入库禁止拆零。" />
                    </span>
                    <input
                      className={`luka-input luka-mono${intakeErrors.intakeQty ? ' is-invalid' : ''}`}
                      type="number"
                      min={1}
                      max={500}
                      value={intakeQty}
                      onChange={(e) => {
                        setIntakeQty(e.target.value);
                        setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                        if (intakeErrors.intakeQty) setIntakeErrors((p) => ({ ...p, intakeQty: '' }));
                      }}
                      required
                    />
                    {intakeErrors.intakeQty && <span className="luka-field-err">{intakeErrors.intakeQty}</span>}
                  </label>

                  <label>
                    <span className="luka-label-row">
                      <span>入库批次单号</span>
                      <span className="luka-req">*</span>
                      <HelpTip text="用于仓储对账的批次参考号，系统已自动生成，也可改为采购单号；防重幂等键将随每次提交自动生成无需手动输入。" />
                    </span>
                    <input
                      className={`luka-input luka-mono${intakeErrors.intakeRef ? ' is-invalid' : ''}`}
                      value={intakeRef}
                      onChange={(e) => {
                        setIntakeRef(e.target.value);
                        setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
                        if (intakeErrors.intakeRef) setIntakeErrors((p) => ({ ...p, intakeRef: '' }));
                      }}
                      required
                    />
                    {intakeErrors.intakeRef && <span className="luka-field-err">{intakeErrors.intakeRef}</span>}
                  </label>

                  {intakeMode === 'SPOT' ? (
                    <>
                      <label>
                        <span className="luka-label-row">
                          <span>目标启用库位</span>
                          <span className="luka-req">*</span>
                        </span>
                        <select
                          className={`luka-select${intakeErrors.intakeBinId ? ' is-invalid' : ''}`}
                          value={intakeBinId}
                          onChange={(e) => {
                            setIntakeBinId(e.target.value);
                            if (intakeErrors.intakeBinId) setIntakeErrors((p) => ({ ...p, intakeBinId: '' }));
                          }}
                          required
                        >
                          {enabledBins.length === 0 ? (
                            <option value="">当前仓库无启用库位（请先去库位管理新增）</option>
                          ) : (
                            enabledBins.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.bin_code} ({b.zone_label}) · 当前 {b.active_lot_count} 件
                              </option>
                            ))
                          )}
                        </select>
                        {intakeErrors.intakeBinId && <span className="luka-field-err">{intakeErrors.intakeBinId}</span>}
                      </label>

                      <label>
                        <span className="luka-label-row">
                          <span>同步划拨入可抽池件数</span>
                          <HelpTip text="填 0 表示先进入「未划拨库存」；填大于 0 表示入库同时直接转入「可抽现货」。" />
                        </span>
                        <input
                          className={`luka-input luka-mono${intakeErrors.intakeAllocQty ? ' is-invalid' : ''}`}
                          type="number"
                          min={0}
                          max={Number(intakeQty) || 0}
                          value={intakeAllocQty}
                          onChange={(e) => {
                            setIntakeAllocQty(e.target.value);
                            if (intakeErrors.intakeAllocQty) setIntakeErrors((p) => ({ ...p, intakeAllocQty: '' }));
                          }}
                        />
                        {intakeErrors.intakeAllocQty && <span className="luka-field-err">{intakeErrors.intakeAllocQty}</span>}
                      </label>

                      <label>
                        <span className="luka-label-row">
                          <span>采购原币种</span>
                          <span className="luka-req">*</span>
                          <HelpTip text="保留采购原币种（如 THB/JPY/USD）；选择币种后自动联动小数精度（日元 0 位、泰铢/美元 2 位）。" />
                        </span>
                        <select
                          className="luka-select"
                          value={costCurrency}
                          onChange={(e) => {
                            const code = e.target.value;
                            setCostCurrency(code);
                            const preset = CURRENCY_PRESETS.find((c) => c.code === code);
                            if (preset) setCostPrecision(String(preset.decimals));
                          }}
                        >
                          {CURRENCY_PRESETS.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label>
                        <span className="luka-label-row">
                          <span>单件采购原币成本 ({costCurrency})</span>
                          <span className="luka-req">*</span>
                          <HelpTip text="直接填正常单价（如 100.00 THB 或 5000 JPY），保存时系统自动按币种精度换算。" />
                        </span>
                        <input
                          className={`luka-input luka-mono${intakeErrors.unitCostMajor ? ' is-invalid' : ''}`}
                          value={unitCostMajor}
                          onChange={(e) => {
                            setUnitCostMajor(e.target.value);
                            if (intakeErrors.unitCostMajor) setIntakeErrors((p) => ({ ...p, unitCostMajor: '' }));
                          }}
                          placeholder="如 100.00"
                          required
                        />
                        {intakeErrors.unitCostMajor && <span className="luka-field-err">{intakeErrors.unitCostMajor}</span>}
                      </label>
                    </>
                  ) : (
                    <>
                      <label>
                        <span className="luka-label-row">
                          <span>预算原币种</span>
                          <span className="luka-req">*</span>
                          <HelpTip text="先挂后采采购预算原币种，选择后自动匹配小数位。" />
                        </span>
                        <select
                          className="luka-select"
                          value={budgetCurrency}
                          onChange={(e) => {
                            const code = e.target.value;
                            setBudgetCurrency(code);
                            const preset = CURRENCY_PRESETS.find((c) => c.code === code);
                            if (preset) setBudgetPrecision(String(preset.decimals));
                          }}
                        >
                          {CURRENCY_PRESETS.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span className="luka-label-row">
                          <span>单件最高采购预算 ({budgetCurrency})</span>
                          <span className="luka-req">*</span>
                          <HelpTip text="直接填正常金额（如 5000 JPY 或 120.00 USD），用于期货敞口核算与采购超价告警。" />
                        </span>
                        <input
                          className={`luka-input luka-mono${intakeErrors.maxBudgetMajor ? ' is-invalid' : ''}`}
                          value={maxBudgetMajor}
                          onChange={(e) => {
                            setMaxBudgetMajor(e.target.value);
                            if (intakeErrors.maxBudgetMajor) setIntakeErrors((p) => ({ ...p, maxBudgetMajor: '' }));
                          }}
                          placeholder="如 5000"
                          required
                        />
                        {intakeErrors.maxBudgetMajor && <span className="luka-field-err">{intakeErrors.maxBudgetMajor}</span>}
                      </label>
                    </>
                  )}
                </div>

                {intakeMode === 'SPOT' && selectedIntakeSKU?.sku_type === 'GRADED_CARD' && (
                  <div style={{ marginTop: 14 }}>
                    <CertTagInput
                      agency={selectedIntakeSKU.grade_entity ?? undefined}
                      expectedCount={Math.max(1, Number(intakeQty) || 0)}
                      certs={intakeCerts}
                      onChange={(next) => {
                        setIntakeCerts(next);
                        if (intakeErrors.intakeCerts) setIntakeErrors((p) => ({ ...p, intakeCerts: '' }));
                      }}
                      disabled={submitting}
                      errorText={intakeErrors.intakeCerts}
                    />
                  </div>
                )}

                <div className="luka-actions-row" style={{ marginTop: 16 }}>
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
                    onClick={() => {
                      setIntakeEditing(false);
                      setIntakeErrors({});
                    }}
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
                    <span className="l-badge blue">防重命中</span>
                  ) : (
                    <span className="l-badge green">已入账</span>
                  )}
                </h2>
              </div>
              <div className="luka-readonly-grid">
                <div className="luka-readonly-cell">
                  <div className="luka-readonly-cell-label">批次号</div>
                  <div className="luka-readonly-cell-val luka-mono">{lastReceipt.intake_ref}</div>
                </div>
                <div className="luka-readonly-cell">
                  <div className="luka-readonly-cell-label">入库数量</div>
                  <div className="luka-readonly-cell-val">{lastReceipt.qty} 件</div>
                </div>
                {lastReceipt.ledger && (
                  <div className="luka-readonly-cell">
                    <div className="luka-readonly-cell-label">最新在库 / 未划拨 / 可抽</div>
                    <div className="luka-readonly-cell-val">
                      {lastReceipt.ledger.physical_on_hand} / {lastReceipt.ledger.unallocated} /{' '}
                      {lastReceipt.ledger.pool_allocated_available} 件
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'bins' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">已配置实体主仓（{warehouses.length}）</h2>
              <button
                type="button"
                className="luka-btn primary sm"
                disabled={!canEditBins}
                title={!canEditBins ? '缺少仓库管理权限' : undefined}
                onClick={() => {
                  setWhModalError(null);
                  setShowNewWhModal(true);
                }}
              >
                + 新建实体主仓
              </button>
            </div>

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
                title={!canEditBins ? '缺少库位管理权限' : undefined}
                onClick={() => {
                  setBinModalError(null);
                  setShowNewBinModal(true);
                }}
              >
                + 新增库位
              </button>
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
                              title={!canEditBins ? '缺少库位管理权限' : undefined}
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
          <form className="luka-card" onSubmit={handleLookupCert} noValidate>
            <div className="luka-card-head">
              <h2 className="luka-card-title">
                评级证号精确反查（仅仓管受限视图）
                <HelpTip text="评级证书编号仅仓管内部可见，严禁透出给玩家端，用于发货核对真品实物与争议查证。" />
              </h2>
            </div>
            <div className="luka-form-grid luka-form-grid-3 luka-form-align-end">
              <label>
                <span className="luka-label-row">
                  <span>评级机构</span>
                  <span className="luka-req">*</span>
                </span>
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
                <span className="luka-label-row">
                  <span>评级证书编号</span>
                  <span className="luka-req">*</span>
                </span>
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
                  实物明细 · 批次 #{foundLot.id} <span className="l-badge green">{foundLot.status}</span>
                </h2>
              </div>
              <div className="luka-table-wrap">
                <table className="luka-table">
                  <tbody>
                    <tr>
                      <th>商品 SKU</th>
                      <td>
                        <strong className="luka-mono">{foundLot.sku_code}</strong> · {foundLot.sku_display_name}
                      </td>
                      <th>存放库位</th>
                      <td>
                        <strong className="luka-mono">{foundLot.bin_code}</strong>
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
                      <th>绑定玩家藏品</th>
                      <td>{foundLot.allocated_vault_item_id ?? '未绑定（在库可分配）'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Centered Modal: 单 SKU 实物与评级证号明细列表（仓管受限视图） */}
      {lotsTarget && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLotsTarget(null);
          }}
        >
          <div className="luka-dialog luka-modal-lg">
            <div className="luka-sku-picker-head">
              <div>
                <h2 className="luka-card-title" style={{ margin: 0 }}>
                  实物与评级证号明细 · {lotsTarget.sku_code}
                </h2>
                <div className="luka-field-hint">
                  {lotsTarget.display_name}
                  {lotsTarget.grade_entity ? ` · 评级机构 ${lotsTarget.grade_entity}` : ''} · 主仓{' '}
                  {selectedWh?.warehouse_code ?? ''}（仅仓管内部可见，严禁透出玩家端）
                </div>
              </div>
              <button
                type="button"
                className="luka-icon-btn"
                onClick={() => setLotsTarget(null)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              <div className="luka-modal-summary-bar">
                <span>
                  总建账实物：<strong>{lotsList.length}</strong> 件
                </span>
                <span>
                  在库可分配：<strong style={{ color: '#15803d' }}>{lotStatusCounts.IN_STOCK}</strong> 件
                </span>
                <span>
                  抽奖预占：<strong>{lotStatusCounts.PRE_RESERVED}</strong> 件
                </span>
                <span>
                  已归属玩家：<strong>{lotStatusCounts.GRANTED}</strong> 件
                </span>
                <span>
                  发货锁定：<strong>{lotStatusCounts.LOCKED_SHIP}</strong> 件
                </span>
                <span>
                  已寄出：<strong>{lotStatusCounts.SHIPPED_OUT}</strong> 件
                </span>
              </div>

              {lotsError && <div className="luka-modal-inline-err">{lotsError}</div>}

              <div className="luka-filter-bar" style={{ marginBottom: 12 }}>
                <label style={{ minWidth: 160 }}>
                  <span>实物状态筛选</span>
                  <select
                    className="luka-select"
                    value={lotsStatusFilter}
                    onChange={(e) => setLotsStatusFilter(e.target.value)}
                  >
                    <option value="ALL">全部状态（{lotsList.length}）</option>
                    <option value="IN_STOCK">在库可分配（{lotStatusCounts.IN_STOCK}）</option>
                    <option value="PRE_RESERVED">抽奖预占（{lotStatusCounts.PRE_RESERVED}）</option>
                    <option value="GRANTED">已归属玩家（{lotStatusCounts.GRANTED}）</option>
                    <option value="LOCKED_SHIP">发货锁定（{lotStatusCounts.LOCKED_SHIP}）</option>
                    <option value="SHIPPED_OUT">已寄出（{lotStatusCounts.SHIPPED_OUT}）</option>
                  </select>
                </label>
                <label style={{ minWidth: 240, flex: '1 1 240px' }}>
                  <span>关键词搜索（评级证书号 / 库位 / 批次号）</span>
                  <input
                    className="luka-input luka-mono"
                    placeholder="输入证书编号、库位编码或入库批次号..."
                    value={lotsSearch}
                    onChange={(e) => setLotsSearch(e.target.value)}
                  />
                </label>
              </div>

              <div className="luka-table-wrap">
                <table className="luka-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>评级机构 / 证书编号</th>
                      <th>货架库位</th>
                      <th>入库批次 / 序号</th>
                      <th>单件采购成本</th>
                      <th>当前状态</th>
                      <th>绑定藏品编号</th>
                      <th>入库时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lotsLoading ? (
                      <tr>
                        <td colSpan={8} className="luka-empty">
                          正在加载实物与评级证号明细...
                        </td>
                      </tr>
                    ) : filteredLots.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="luka-empty">
                          {lotsList.length === 0
                            ? '该 SKU 在当前主仓暂无实物入库批次（若为先挂配额模式，采购签收入库后将在此展示）。'
                            : '没有符合筛选条件的实物记录。'}
                        </td>
                      </tr>
                    ) : (
                      filteredLots.map((lot, idx) => {
                        const statusMap: Record<string, { label: string; cls: string }> = {
                          IN_STOCK: { label: '在库可分配', cls: 'green' },
                          PRE_RESERVED: { label: '抽奖预占', cls: 'amber' },
                          GRANTED: { label: '已归属玩家', cls: 'blue' },
                          LOCKED_SHIP: { label: '发货锁定', cls: 'orange' },
                          SHIPPED_OUT: { label: '已寄出', cls: 'gray' },
                          WRITTEN_OFF: { label: '已核销', cls: 'red' },
                        };
                        const st = statusMap[lot.status] ?? { label: lot.status, cls: 'gray' };
                        return (
                          <tr key={lot.id}>
                            <td className="luka-num-nowrap">{idx + 1}</td>
                            <td>
                              {lot.cert_number ? (
                                <strong className="luka-mono">
                                  {lot.grade_entity ? `${lot.grade_entity} ` : ''}#{lot.cert_number}
                                </strong>
                              ) : (
                                <span className="luka-field-hint">非评级卡（无证书号）</span>
                              )}
                            </td>
                            <td className="luka-mono">
                              <strong>{lot.bin_code}</strong>
                            </td>
                            <td className="luka-mono" style={{ fontSize: 12 }}>
                              {lot.intake_ref} <span className="luka-field-hint">(#{lot.unit_seq})</span>
                            </td>
                            <td className="luka-num-nowrap luka-mono">
                              {formatMinorMoney(lot.unit_cost_minor, lot.cost_precision, '', lot.cost_currency)}
                            </td>
                            <td>
                              <span className={`l-badge ${st.cls}`}>{st.label}</span>
                            </td>
                            <td className="luka-mono" style={{ fontSize: 12 }}>
                              {lot.allocated_vault_item_id || '—'}
                            </td>
                            <td className="luka-num-nowrap" style={{ fontSize: 12, color: '#525252' }}>
                              {lot.created_at ? lot.created_at.slice(0, 19).replace('T', ' ') : '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setLotsTarget(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Centered Modal: 库存划拨 / 退回 */}
      {allocTarget && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setAllocTarget(null);
          }}
        >
          <form className="luka-dialog luka-modal-sm" onSubmit={handleAdjustAllocation} noValidate>
            <div className="luka-sku-picker-head">
              <div>
                <h2 className="luka-card-title" style={{ margin: 0 }}>
                  库存划拨 / 退回 · {allocTarget.sku_code}
                </h2>
                <div className="luka-field-hint">{allocTarget.display_name}</div>
              </div>
              <button
                type="button"
                className="luka-icon-btn"
                disabled={submitting}
                onClick={() => setAllocTarget(null)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              <div className="luka-modal-summary-bar">
                <span>
                  总在库：<strong>{allocTarget.ledger.physical_on_hand}</strong> 件
                </span>
                <span>
                  未划拨：<strong>{allocTarget.ledger.unallocated}</strong> 件
                </span>
                <span>
                  可抽现货：<strong style={{ color: '#15803d' }}>{allocTarget.ledger.pool_allocated_available}</strong> 件
                </span>
              </div>

              {allocError && <div className="luka-modal-inline-err">{allocError}</div>}

              <div className="luka-form-grid">
                <label>
                  <span className="luka-label-row">
                    <span>划拨方向</span>
                    <span className="luka-req">*</span>
                    <HelpTip text="「未划拨 → 可抽现货」让库存进入抽奖可用池；「可抽现货 → 未划拨」将空闲库存撤回仓库待命。" />
                  </span>
                  <select
                    className="luka-select"
                    value={allocDir}
                    onChange={(e) => {
                      const nextDir = e.target.value as 'ALLOCATE' | 'RECALL';
                      setAllocDir(nextDir);
                      setAllocError(null);
                      const avail =
                        nextDir === 'ALLOCATE'
                          ? allocTarget.ledger.unallocated
                          : allocTarget.ledger.pool_allocated_available;
                      setAllocQty(String(Math.max(1, Math.min(Number(allocQty) || 1, avail || 1))));
                    }}
                  >
                    <option value="ALLOCATE">
                      未划拨库存 → 划入可抽现货（当前可划 {allocTarget.ledger.unallocated} 件）
                    </option>
                    <option value="RECALL">
                      可抽现货 → 退回未划拨库存（当前可退 {allocTarget.ledger.pool_allocated_available} 件）
                    </option>
                  </select>
                </label>

                <label>
                  <span className="luka-label-row" style={{ justifyContent: 'space-between', width: '100%' }}>
                    <span className="luka-label-row">
                      <span>划拨件数</span>
                      <span className="luka-req">*</span>
                    </span>
                    <button
                      type="button"
                      className="luka-btn sm"
                      disabled={
                        (allocDir === 'ALLOCATE'
                          ? allocTarget.ledger.unallocated
                          : allocTarget.ledger.pool_allocated_available) <= 0
                      }
                      onClick={() => {
                        const maxN =
                          allocDir === 'ALLOCATE'
                            ? allocTarget.ledger.unallocated
                            : allocTarget.ledger.pool_allocated_available;
                        setAllocQty(String(Math.max(1, maxN)));
                        setAllocError(null);
                      }}
                    >
                      填入全部（
                      {allocDir === 'ALLOCATE'
                        ? allocTarget.ledger.unallocated
                        : allocTarget.ledger.pool_allocated_available}{' '}
                      件）
                    </button>
                  </span>
                  <input
                    className="luka-input luka-mono"
                    type="number"
                    min={1}
                    value={allocQty}
                    onChange={(e) => {
                      setAllocQty(e.target.value);
                      if (allocError) setAllocError(null);
                    }}
                    required
                  />
                  <span className="luka-field-hint">
                    {allocDir === 'ALLOCATE'
                      ? `当前最多可划入 ${allocTarget.ledger.unallocated} 件`
                      : `当前最多可退回 ${allocTarget.ledger.pool_allocated_available} 件（在售卡包活跃时不可退至警戒线以下）`}
                  </span>
                </label>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setAllocTarget(null)} disabled={submitting}>
                取消
              </button>
              <button type="submit" className="luka-btn primary" disabled={submitting}>
                {submitting ? '提交中...' : '确认划拨'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Centered Modal: 显式选源 / 切源 */}
      {selectTarget && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setSelectTarget(null);
          }}
        >
          <form className="luka-dialog luka-modal-sm" onSubmit={handleSelectSupplySource} noValidate>
            <div className="luka-sku-picker-head">
              <div>
                <h2 className="luka-card-title" style={{ margin: 0 }}>
                  显式选源 / 切源 · {selectTarget.sku_code}
                </h2>
                <div className="luka-field-hint">
                  {selectTarget.display_name} · 若商品正在售卡包中活跃，跨模式切源前需先下架相关卡包
                </div>
              </div>
              <button
                type="button"
                className="luka-icon-btn"
                disabled={submitting}
                onClick={() => setSelectTarget(null)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              {selectError && <div className="luka-modal-inline-err">{selectError}</div>}
              <div className="luka-form-grid">
                <label>
                  <span className="luka-label-row">
                    <span>当前在售供给来源</span>
                    <span className="luka-req">*</span>
                  </span>
                  <select
                    className="luka-select"
                    value={selectSource}
                    onChange={(e) => {
                      setSelectSource(e.target.value as SupplySource);
                      setSelectError(null);
                    }}
                  >
                    <option value="IN_VAULT">实物现货（当前可抽 {selectTarget.ledger.pool_allocated_available} 件）</option>
                    <option value="PREORDER_QUOTA">
                      先挂后采配额（已建 {selectTarget.quotas.length} 个版本）
                    </option>
                  </select>
                </label>
                {selectSource === 'PREORDER_QUOTA' && (
                  <label>
                    <span className="luka-label-row">
                      <span>生效配额版本号</span>
                      <span className="luka-req">*</span>
                      <HelpTip text="选择该商品已建账的先挂配额版本号（如 v1 / v2）。" />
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
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setSelectTarget(null)} disabled={submitting}>
                取消
              </button>
              <button type="submit" className="luka-btn primary" disabled={submitting}>
                {submitting ? '提交中...' : '确认提交选源'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Centered Modal: 新建实体主仓 */}
      {showNewWhModal && canEditBins && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setShowNewWhModal(false);
          }}
        >
          <form className="luka-dialog luka-modal-sm" onSubmit={handleCreateWarehouse} noValidate>
            <div className="luka-sku-picker-head">
              <h2 className="luka-card-title" style={{ margin: 0 }}>
                新建实体主仓（映射至站点 {activeSite || 'GLOBAL'}）
              </h2>
              <button type="button" className="luka-icon-btn" onClick={() => setShowNewWhModal(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              {whModalError && <div className="luka-modal-inline-err">{whModalError}</div>}
              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span className="luka-label-row">
                    <span>仓库编码</span>
                    <span className="luka-req">*</span>
                  </span>
                  <input
                    className="luka-input luka-mono"
                    placeholder="如 TH-BKK-MAIN"
                    value={newWhCode}
                    onChange={(e) => setNewWhCode(e.target.value)}
                    required
                  />
                </label>
                <label>
                  <span className="luka-label-row">
                    <span>仓库名称</span>
                    <span className="luka-req">*</span>
                  </span>
                  <input
                    className="luka-input"
                    placeholder="如 曼谷主金库"
                    value={newWhName}
                    onChange={(e) => setNewWhName(e.target.value)}
                    required
                  />
                </label>
                <label>
                  <span className="luka-label-row">
                    <span>所在国家（两位代码）</span>
                    <span className="luka-req">*</span>
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={newWhCountry}
                    onChange={(e) => setNewWhCountry(e.target.value.toUpperCase())}
                    maxLength={2}
                    required
                  />
                </label>
                <label>
                  <span className="luka-label-row">
                    <span>所在时区</span>
                    <span className="luka-req">*</span>
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={newWhTZ}
                    onChange={(e) => setNewWhTZ(e.target.value)}
                    required
                  />
                </label>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setShowNewWhModal(false)} disabled={submitting}>
                取消
              </button>
              <button type="submit" className="luka-btn primary" disabled={submitting}>
                {submitting ? '创建中...' : '确认创建主仓'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Centered Modal: 新增库位 */}
      {showNewBinModal && canEditBins && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setShowNewBinModal(false);
          }}
        >
          <form className="luka-dialog luka-modal-sm" onSubmit={handleCreateBin} noValidate>
            <div className="luka-sku-picker-head">
              <h2 className="luka-card-title" style={{ margin: 0 }}>
                新增货架库位 · {selectedWh?.warehouse_code ?? ''}
              </h2>
              <button type="button" className="luka-icon-btn" onClick={() => setShowNewBinModal(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              {binModalError && <div className="luka-modal-inline-err">{binModalError}</div>}
              <div className="luka-form-grid">
                <label>
                  <span className="luka-label-row">
                    <span>库位编码（仓内永久唯一）</span>
                    <span className="luka-req">*</span>
                  </span>
                  <input
                    className="luka-input luka-mono"
                    placeholder="如 A-01-01"
                    value={newBinCode}
                    onChange={(e) => setNewBinCode(e.target.value)}
                    required
                  />
                </label>
                <label>
                  <span className="luka-label-row">
                    <span>库区类型</span>
                    <span className="luka-req">*</span>
                  </span>
                  <select className="luka-select" value={newBinZone} onChange={(e) => setNewBinZone(e.target.value)}>
                    {BIN_ZONE_OPTIONS.map((z) => (
                      <option key={z.value} value={z.value}>
                        {z.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>库位说明（选填）</span>
                  <input
                    className="luka-input"
                    placeholder="例如：防潮评级卡柜 A 区 1 层 1 格"
                    value={newBinDesc}
                    onChange={(e) => setNewBinDesc(e.target.value)}
                  />
                </label>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setShowNewBinModal(false)} disabled={submitting}>
                取消
              </button>
              <button type="submit" className="luka-btn primary" disabled={submitting || !selectedWhId}>
                {submitting ? '创建中...' : '确认新增库位'}
              </button>
            </div>
          </form>
        </div>
      )}

      <SingleSkuPickerModal
        open={skuPickerOpen}
        site={currentSite}
        warehouseId={selectedWhId || undefined}
        selectedId={intakeSkuId || undefined}
        title="选择入库商品 SKU（单选 · 分页筛选）"
        onClose={() => setSkuPickerOpen(false)}
        onApply={(picked) => {
          setIntakeSkuId(picked.id);
          setIntakeCerts([]);
          setIntakeIdemKey(genAutoIdemKey(intakeMode === 'SPOT' ? 'idem-spot' : 'idem-qta'));
          if (intakeErrors.intakeSkuId) setIntakeErrors((p) => ({ ...p, intakeSkuId: '' }));
          setSkuPickerOpen(false);
        }}
      />
    </div>
  );
}

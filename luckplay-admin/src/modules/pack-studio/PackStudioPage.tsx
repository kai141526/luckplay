import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { adminFetch, hasPerm, type Operator, type Site, type SKUInventorySummary } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { HelpTip } from '../../shared/HelpTip';
import { MediaUploadField } from '../../shared/MediaUploadField';
import {
  CUSTOM_MEDIA_TEMPLATE_CODE,
  DEFAULT_SAFE_TEMPLATE_CODE,
  PACK_TEMPLATE_FAMILIES,
  PackCoverView,
  UnboxStageGL,
  listUnboxContainers,
  queryPackTemplates,
  type PackCoverConfig,
  type PackCoverLayer,
  type PackTemplateFamilyId,
  type UnboxContainerType,
  type UnboxRarityTier,
} from '../../shared/renderKit';
import { PackUnpublishModal, PackVersionsModal } from './PackLifecycleModal';
import { PackDraftAutofillModal } from './PackDraftAutofillModal';
import { PackSkuPickerModal } from './PackSkuPickerModal';
import {
  TOTAL_WEIGHT_1E8,
  compileLocalPackDraft,
  computeAdoptedPriceInputs,
  mergeAutofillDraftItems,
  rebalanceManualWeightsTo1e8,
  type PoolDraftItemState,
} from './helpers';
import {
  formatMinor,
  formatPctFromWeight,
  type AutofillDraftItem,
  type AutofillMode,
  type CatalogIP,
  type DraftPoolConfig,
  type DraftTier,
  type MarginProofSite,
  type PackRecord,
  type PickerSKU,
  type PoolVersion,
  type PreviewCompileResult,
  type PricingMode,
  type WarehouseItem,
  type WeightMode,
} from './types';

interface PackStudioPageProps {
  locale: import('../../i18n').AdminLocale;
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

function genPackSuffix(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function buildAutoPackCode(siteCode: string, ipCode: string, suffix: string): string {
  const s = (siteCode || 'TH').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 6) || 'TH';
  const ip = (ipCode || 'GEN').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'GEN';
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `PACK-${s}-${ip}-${ymd}-${suffix}`.slice(0, 64);
}

const DEFAULT_TIERS: DraftTier[] = [
  { tier_code: 'CHASE', label: 'Chase', color: '#EA580C', sort_order: 1, target_weight: 500_000 },
  { tier_code: 'EPIC', label: 'Epic', color: '#2563EB', sort_order: 2, target_weight: 3_500_000 },
  { tier_code: 'RARE', label: 'Rare', color: '#16A34A', sort_order: 3, target_weight: 16_000_000 },
  { tier_code: 'BASE', label: 'Base', color: '#525252', sort_order: 4, target_weight: 80_000_000 },
];

export function PackStudioPage({ locale, operator, perms, sites, activeSite }: PackStudioPageProps) {
  const { confirm, notify, setLeaveGuard } = useAdminFeedback();
  const canWrite = hasPerm(operator, perms, 'pack:studio:write');
  const canPublish = hasPerm(operator, perms, 'pack:studio:publish');
  const canUnpublish = hasPerm(operator, perms, 'pack:studio:unpublish');

  const currentSite = useMemo(
    () => sites.find((s) => s.site_code === activeSite) ?? null,
    [sites, activeSite],
  );
  const decimals = currentSite?.display_decimals ?? 2;
  const currency = currentSite?.currency ?? 'THB';
  const currencySymbol = currentSite?.display_symbol ?? '';

  const [ips, setIps] = useState<CatalogIP[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseItem[]>([]);
  const [packs, setPacks] = useState<PackRecord[]>([]);
  const [skuInvMap, setSkuInvMap] = useState<
    Record<string, { total: number; drawn: number; avail: number; source: string }>
  >({});
  const [viewMode, setViewMode] = useState<'list' | 'editor'>('list');
  const [isEditingForm, setIsEditingForm] = useState(false);
  const [selectedPackId, setSelectedPackId] = useState<string>('');
  const [isCreating, setIsCreating] = useState(false);

  // List filters
  const [listKeyword, setListKeyword] = useState('');
  const [listIpFilter, setListIpFilter] = useState('ALL');
  const [listStatusFilter, setListStatusFilter] = useState('ALL');
  const [listModeFilter, setListModeFilter] = useState('ALL');

  // Form state
  const [packCode, setPackCode] = useState('');
  const [packCodeSuffix, setPackCodeSuffix] = useState(() => genPackSuffix());
  const [packCodeManual, setPackCodeManual] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [tagLabel, setTagLabel] = useState('');
  const [ipCode, setIpCode] = useState('');
  const [containerType, setContainerType] = useState<UnboxContainerType>('FOIL_POUCH');
  const [templateCode, setTemplateCode] = useState(DEFAULT_SAFE_TEMPLATE_CODE);
  const [coverImageKey, setCoverImageKey] = useState('');
  const [coverPreviewUrl, setCoverPreviewUrl] = useState('');
  const [showTitleOnCover, setShowTitleOnCover] = useState(true);
  const [coverLayers, setCoverLayers] = useState<PackCoverLayer[]>([]);
  const [selectedLayerIdx, setSelectedLayerIdx] = useState<number>(0);

  const [basePriceUSD, setBasePriceUSD] = useState('25.00');
  const [targetMarginPermille, setTargetMarginPermille] = useState(55);
  const [pricingMode, setPricingMode] = useState<PricingMode>('FIXED_LOCAL');
  const [localPriceDisplay, setLocalPriceDisplay] = useState('990.00');
  const [sortOrder, setSortOrder] = useState(100);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');

  // Pool draft state (default EQUAL_IN_TIER + INVERSE_VALUE + MANUAL per-SKU fine-tuning)
  const [weightMode, setWeightMode] = useState<WeightMode>('EQUAL_IN_TIER');
  const [tiers, setTiers] = useState<DraftTier[]>(DEFAULT_TIERS);
  const [poolItems, setPoolItems] = useState<PoolDraftItemState[]>([]);
  const [lockedSkus, setLockedSkus] = useState<Record<string, boolean>>({});
  const [tierFilter, setTierFilter] = useState<string>('ALL');

  // Snapshot baseline for dirty-leave guard & PUBLISHED diff tags
  const [baselineSnapshot, setBaselineSnapshot] = useState<string>('');
  const [baselineRowWeights, setBaselineRowWeights] = useState<
    Record<string, { weight: number; tier_code: string }>
  >({});
  const baselineTiersRef = useRef<DraftTier[]>(DEFAULT_TIERS);

  // Template browser state (in-memory paginated, lazy <img>)
  const [tplFamily, setTplFamily] = useState<PackTemplateFamilyId | 'ALL'>('ALL');
  const [tplKeyword, setTplKeyword] = useState('');
  const [tplPage, setTplPage] = useState(1);

  // Modals & Preview
  const [pickerOpen, setPickerOpen] = useState(false);
  const [autofillOpen, setAutofillOpen] = useState(false);
  const [autofillReviewPending, setAutofillReviewPending] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<PoolVersion[]>([]);
  const [unboxPreviewOpen, setUnboxPreviewOpen] = useState(false);
  const [unboxTier, setUnboxTier] = useState<UnboxRarityTier>(3);
  const [unboxReplayKey, setUnboxReplayKey] = useState(0);

  const [compileResult, setCompileResult] = useState<PreviewCompileResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  function showFeedback(kind: 'ok' | 'err', text: string) {
    setToast({ kind, text });
    notify(kind, text, 5000);
  }

  const selectedPack = useMemo(
    () => packs.find((p) => p.id === selectedPackId) ?? null,
    [packs, selectedPackId],
  );

  const isPublishedPack = !isCreating && selectedPack?.status === 'PUBLISHED';

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        packCode,
        displayName,
        tagLabel,
        ipCode,
        containerType,
        templateCode,
        coverImageKey,
        showTitleOnCover,
        coverLayers,
        basePriceUSD,
        targetMarginPermille,
        pricingMode,
        localPriceDisplay,
        sortOrder,
        selectedWarehouseId,
        weightMode,
        tiers,
        poolItems: poolItems.map((it) => ({
          sku_id: it.sku_id,
          warehouse_id: it.warehouse_id,
          tier_code: it.tier_code,
          manual_weight: it.manual_weight ?? 0,
        })),
      }),
    [
      packCode,
      displayName,
      tagLabel,
      ipCode,
      containerType,
      templateCode,
      coverImageKey,
      showTitleOnCover,
      coverLayers,
      basePriceUSD,
      targetMarginPermille,
      pricingMode,
      localPriceDisplay,
      sortOrder,
      selectedWarehouseId,
      weightMode,
      tiers,
      poolItems,
    ],
  );

  const isDirty =
    viewMode === 'editor' &&
    canWrite &&
    isEditingForm &&
    baselineSnapshot !== '' &&
    currentSnapshot !== baselineSnapshot;

  const confirmDiscardIfDirty = useCallback(async (): Promise<boolean> => {
    if (!isDirty) return true;
    return confirm({
      tone: 'warning',
      title: '存在未保存的修改，确认离开？',
      message: isPublishedPack
        ? `您对在售卡包「${selectedPack?.display_name || selectedPack?.pack_code || ''}」进行了微调但尚未发布新版本，离开后本次修改将被放弃，线上在售版本 v${selectedPack?.latest_version_no ?? 0} 不受影响。`
        : '您对当前卡包草稿有尚未保存的修改，确认放弃这些改动并返回吗？',
      detail: isPublishedPack
        ? '提示：在售卡包不留存中间草稿，如需生效请点「继续编辑」并点击发布新版本。'
        : '提示：如需保留改动，请点击「继续编辑」并保存草稿或发布。',
      cancelText: '继续编辑',
      confirmText: '放弃改动并返回',
    });
  }, [isDirty, isPublishedPack, selectedPack, confirm]);

  useEffect(() => {
    if (isDirty) {
      setLeaveGuard(confirmDiscardIfDirty);
    } else {
      setLeaveGuard(null);
    }
    return () => setLeaveGuard(null);
  }, [isDirty, confirmDiscardIfDirty, setLeaveGuard]);

  const parsedLocalMinor = useMemo(() => {
    const n = Number(localPriceDisplay);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 10 ** decimals);
  }, [localPriceDisplay, decimals]);

  const localCompiled = useMemo(
    () =>
      compileLocalPackDraft({
        weightMode,
        tiers,
        items: poolItems,
        localPriceMinor: parsedLocalMinor,
        targetMarginPct: targetMarginPermille / 10,
      }),
    [weightMode, tiers, poolItems, parsedLocalMinor, targetMarginPermille],
  );

  const visibleCompiledRows = useMemo(
    () =>
      tierFilter === 'ALL'
        ? localCompiled.rows
        : localCompiled.rows.filter((r) => r.tier_code === tierFilter),
    [localCompiled.rows, tierFilter],
  );

  const skuStockMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const [k, v] of Object.entries(skuInvMap)) {
      m[k] = v.avail;
    }
    return m;
  }, [skuInvMap]);

  const templateQueryResult = useMemo(
    () =>
      queryPackTemplates({
        family: tplFamily === 'ALL' ? undefined : tplFamily,
        keyword: tplKeyword.trim() || undefined,
        page: tplPage,
        pageSize: 8,
      }),
    [tplFamily, tplKeyword, tplPage],
  );

  const containerOptions = useMemo(() => listUnboxContainers(), []);

  async function refreshBaseData(keepPackId?: string) {
    if (!activeSite) return;
    setLoading(true);
    try {
      const [ipRes, whRes, packRes] = await Promise.all([
        adminFetch<{ items: CatalogIP[] }>('/api/v1/admin/ips?active_only=1').catch(() => ({ items: [] })),
        adminFetch<{ items: WarehouseItem[] }>(`/api/v1/admin/warehouses?site_code=${encodeURIComponent(activeSite)}`).catch(() => ({ items: [] })),
        adminFetch<{ items: PackRecord[] }>(`/api/v1/admin/packs?site_code=${encodeURIComponent(activeSite)}`),
      ]);
      const ipList = ipRes.items ?? [];
      const whList = (whRes.items ?? []).filter((w) => w.is_enabled);
      const packList = packRes.items ?? [];
      setIps(ipList);
      setWarehouses(whList);
      setPacks(packList);
      if (whList.length > 0 && !selectedWarehouseId) {
        setSelectedWarehouseId(whList[0].id);
      }
      // Best-effort fetch active warehouse SKU inventory breakdown (total / drawn / pool-allocated remaining)
      const activeWhId = selectedWarehouseId || whList[0]?.id;
      if (activeWhId) {
        adminFetch<{ items: SKUInventorySummary[] }>(`/api/v1/admin/warehouses/${activeWhId}/intakes`)
          .then((invRes) => {
            const nextMap: Record<string, { total: number; drawn: number; avail: number; source: string }> = {};
            for (const row of invRes.items ?? []) {
              const src = row.state.selected_source || 'IN_VAULT';
              if (src === 'PREORDER_QUOTA') {
                const q = row.quotas.find((x) => x.supply_revision === row.state.active_quota_revision);
                nextMap[row.sku_id] = {
                  total: q ? q.quota_total : 0,
                  drawn: q ? (q.quota_reserved || 0) + (q.quota_granted || 0) + (q.quota_fulfilled || 0) : 0,
                  avail: q ? q.quota_available : 0,
                  source: src,
                };
              } else {
                const avail = row.ledger.pool_allocated_available;
                const drawn =
                  (row.ledger.order_pre_reserved || 0) +
                  (row.ledger.granted_shippable || 0) +
                  (row.ledger.locked_in_transfer_or_ship || 0);
                const total = Math.max(row.ledger.physical_on_hand || 0, avail + drawn);
                nextMap[row.sku_id] = { total, drawn, avail, source: src };
              }
            }
            setSkuInvMap(nextMap);
          })
          .catch(() => {
            setSkuInvMap({});
          });
      }
      if (keepPackId && packList.some((p) => p.id === keepPackId)) {
        const target = packList.find((p) => p.id === keepPackId)!;
        applyPackToForm(target, whList[0]?.id ?? '');
      }
    } catch (err) {
      setToast({ kind: 'err', text: `加载 Pack Studio 数据失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setSelectedPackId('');
    setViewMode('list');
    setIsEditingForm(false);
    setCompileResult(null);
    setToast(null);
    void refreshBaseData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSite]);

  const filteredPacks = useMemo(() => {
    const kw = listKeyword.trim().toLowerCase();
    return packs.filter((p) => {
      if (listIpFilter !== 'ALL' && p.ip_code !== listIpFilter) return false;
      if (listStatusFilter !== 'ALL' && p.status !== listStatusFilter) return false;
      if (listModeFilter !== 'ALL' && p.pack_mode !== listModeFilter) return false;
      if (kw) {
        const hit =
          p.pack_code.toLowerCase().includes(kw) ||
          p.display_name.toLowerCase().includes(kw) ||
          (p.tag_label || '').toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });
  }, [packs, listKeyword, listIpFilter, listStatusFilter, listModeFilter]);

  async function openPackDetail(p: PackRecord, editable: boolean) {
    const ok = await confirmDiscardIfDirty();
    if (!ok) return;
    applyPackToForm(p, selectedWarehouseId || warehouses[0]?.id || '');
    setIsEditingForm(editable && canWrite);
    setViewMode('editor');
    setToast(null);
    window.scrollTo({ top: 0 });
  }

  async function openCreateNewPack() {
    if (!canWrite) return;
    const ok = await confirmDiscardIfDirty();
    if (!ok) return;
    startNewDraft(ips[0]?.ip_code ?? '', selectedWarehouseId || warehouses[0]?.id || '');
    setIsEditingForm(true);
    setViewMode('editor');
    setToast(null);
    window.scrollTo({ top: 0 });
  }

  async function handleBackToList(notifyCancel?: boolean) {
    const ok = await confirmDiscardIfDirty();
    if (!ok) return;
    setViewMode('list');
    setIsEditingForm(false);
    setIsCreating(false);
    setBaselineSnapshot('');
    setBaselineRowWeights({});
    setCompileResult(null);
    setToast(null);
    if (notifyCancel) {
      notify('ok', '已取消编辑，返回卡包列表', 3500);
    }
    window.scrollTo({ top: 0 });
  }

  function applyPackToForm(p: PackRecord, fallbackWhId: string) {
    const isPub = p.status === 'PUBLISHED';
    const nextCoverLayers = Array.isArray(p.cover_config_json?.layers) ? p.cover_config_json.layers : [];
    const dp: DraftPoolConfig = p.draft_pool_json ?? { weight_mode: 'EQUAL_IN_TIER', tiers: DEFAULT_TIERS, items: [] };
    // For PUBLISHED packs, always show the LIVE pricing & margin so there is never live-vs-draft split-brain
    const effectiveBaseUSD = isPub ? p.base_price_micro_usd : (dp.staged_base_price_micro_usd || p.base_price_micro_usd);
    const effectiveMargin = isPub
      ? (p.target_margin_permille || 55)
      : (dp.staged_target_margin_permille || p.target_margin_permille || 55);
    const nextBaseUSD = (effectiveBaseUSD / 1_000_000).toFixed(2);

    const stagedSite = !isPub ? (dp.staged_listings ?? []).find((l) => l.site_code === activeSite) : undefined;
    const siteListing = (p.listings ?? []).find((l) => l.site_code === activeSite) ?? p.listings?.[0];
    let nextPricingMode: PricingMode = 'FIXED_LOCAL';
    let nextLocalDisplay = '990.00';
    let nextSortOrder = 100;
    if (stagedSite) {
      nextPricingMode = stagedSite.pricing_mode;
      nextLocalDisplay = (stagedSite.local_price_minor / 10 ** decimals).toFixed(decimals);
      nextSortOrder = stagedSite.sort_order ?? 100;
    } else if (siteListing) {
      nextPricingMode = siteListing.pricing_mode;
      nextLocalDisplay = (siteListing.local_price_minor / 10 ** decimals).toFixed(decimals);
      nextSortOrder = siteListing.sort_order ?? 100;
    }

    const nextWeightMode: WeightMode = dp.weight_mode || 'EQUAL_IN_TIER';
    const nextTiers = dp.tiers && dp.tiers.length >= 3 ? dp.tiers.map((t) => ({ ...t })) : DEFAULT_TIERS.map((t) => ({ ...t }));
    const nextItems: PoolDraftItemState[] = (dp.items ?? []).map((it) => ({
      sku_id: it.sku_id,
      warehouse_id: it.warehouse_id || fallbackWhId,
      tier_code: it.tier_code,
      manual_weight: it.manual_weight,
      sku_code: it.sku_code,
      display_name: it.sku_display_name,
      front_image_url: it.front_image_url,
      sku_type: it.sku_type,
      grade_entity: it.grade_entity,
      grade_score: it.grade_score,
      approved_fmv_minor: it.approved_fmv_minor,
    }));
    const nextWhId = dp.items?.[0]?.warehouse_id || selectedWarehouseId || fallbackWhId;

    setIsCreating(false);
    setSelectedPackId(p.id);
    setPackCode(p.pack_code);
    setDisplayName(p.display_name);
    setTagLabel(p.tag_label || '');
    setIpCode(p.ip_code);
    setContainerType(p.unbox_container_type || 'FOIL_POUCH');
    setTemplateCode(p.template_code || DEFAULT_SAFE_TEMPLATE_CODE);
    setCoverImageKey(p.cover_image_key || '');
    setCoverPreviewUrl(p.cover_image_url || '');
    setShowTitleOnCover(p.cover_config_json?.showTitleOnCover ?? true);
    setCoverLayers(nextCoverLayers);
    setBasePriceUSD(nextBaseUSD);
    setTargetMarginPermille(effectiveMargin);
    setPricingMode(nextPricingMode);
    setLocalPriceDisplay(nextLocalDisplay);
    setSortOrder(nextSortOrder);
    setWeightMode(nextWeightMode);
    setTiers(nextTiers);
    setPoolItems(nextItems);
    setLockedSkus({});
    setTierFilter('ALL');
    if (nextWhId) setSelectedWarehouseId(nextWhId);
    setCompileResult(null);
    setAutofillReviewPending(false);

    baselineTiersRef.current = nextTiers.map((t) => ({ ...t }));
    const initLocalMinor = Math.round((Number(nextLocalDisplay) || 0) * 10 ** decimals);
    const initCompiled = compileLocalPackDraft({
      weightMode: nextWeightMode,
      tiers: nextTiers,
      items: nextItems,
      localPriceMinor: initLocalMinor,
      targetMarginPct: effectiveMargin / 10,
    });
    const rowMap: Record<string, { weight: number; tier_code: string }> = {};
    for (const r of initCompiled.rows) {
      rowMap[r.item.sku_id] = { weight: r.weight, tier_code: r.tier_code };
    }
    setBaselineRowWeights(rowMap);
    setBaselineSnapshot(
      JSON.stringify({
        packCode: p.pack_code,
        displayName: p.display_name,
        tagLabel: p.tag_label || '',
        ipCode: p.ip_code,
        containerType: p.unbox_container_type || 'FOIL_POUCH',
        templateCode: p.template_code || DEFAULT_SAFE_TEMPLATE_CODE,
        coverImageKey: p.cover_image_key || '',
        showTitleOnCover: p.cover_config_json?.showTitleOnCover ?? true,
        coverLayers: nextCoverLayers,
        basePriceUSD: nextBaseUSD,
        targetMarginPermille: effectiveMargin,
        pricingMode: nextPricingMode,
        localPriceDisplay: nextLocalDisplay,
        sortOrder: nextSortOrder,
        selectedWarehouseId: nextWhId,
        weightMode: nextWeightMode,
        tiers: nextTiers,
        poolItems: nextItems.map((it) => ({
          sku_id: it.sku_id,
          warehouse_id: it.warehouse_id,
          tier_code: it.tier_code,
          manual_weight: it.manual_weight ?? 0,
        })),
      }),
    );
  }

  function startNewDraft(defaultIp?: string, defaultWh?: string) {
    const resolvedIp = defaultIp || ips[0]?.ip_code || '';
    const nextSuffix = genPackSuffix();
    const nextCode = buildAutoPackCode(activeSite || 'TH', resolvedIp, nextSuffix);
    const nextTiers = DEFAULT_TIERS.map((t) => ({ ...t }));
    const nextWh = defaultWh || selectedWarehouseId || '';

    setIsCreating(true);
    setSelectedPackId('');
    setPackCodeManual(false);
    setPackCodeSuffix(nextSuffix);
    setPackCode(nextCode);
    setDisplayName('');
    setTagLabel('NEW');
    setIpCode(resolvedIp);
    setContainerType('FOIL_POUCH');
    setTemplateCode(DEFAULT_SAFE_TEMPLATE_CODE);
    setCoverImageKey('');
    setCoverPreviewUrl('');
    setShowTitleOnCover(true);
    setCoverLayers([]);
    setBasePriceUSD('25.00');
    setTargetMarginPermille(55);
    setPricingMode('FIXED_LOCAL');
    setLocalPriceDisplay('990.00');
    setSortOrder(100);
    setWeightMode('EQUAL_IN_TIER');
    setTiers(nextTiers);
    setPoolItems([]);
    setLockedSkus({});
    setTierFilter('ALL');
    if (defaultWh) setSelectedWarehouseId(defaultWh);
    setCompileResult(null);
    setAutofillReviewPending(false);
    setToast(null);

    baselineTiersRef.current = nextTiers.map((t) => ({ ...t }));
    setBaselineRowWeights({});
    setBaselineSnapshot(
      JSON.stringify({
        packCode: nextCode,
        displayName: '',
        tagLabel: 'NEW',
        ipCode: resolvedIp,
        containerType: 'FOIL_POUCH',
        templateCode: DEFAULT_SAFE_TEMPLATE_CODE,
        coverImageKey: '',
        showTitleOnCover: true,
        coverLayers: [],
        basePriceUSD: '25.00',
        targetMarginPermille: 55,
        pricingMode: 'FIXED_LOCAL',
        localPriceDisplay: '990.00',
        sortOrder: 100,
        selectedWarehouseId: nextWh,
        weightMode: 'EQUAL_IN_TIER',
        tiers: nextTiers,
        poolItems: [],
      }),
    );
  }

  // Per-SKU live probability & 1e8 integer fine-tuning helpers
  function snapshotToManualItems(): PoolDraftItemState[] {
    if (weightMode === 'MANUAL') return poolItems.map((it) => ({ ...it }));
    const weightById = new Map<string, number>();
    for (const r of localCompiled.rows) {
      weightById.set(r.item.sku_id, r.weight);
    }
    return poolItems.map((it) => ({
      ...it,
      manual_weight: weightById.get(it.sku_id) ?? Math.max(1, it.manual_weight ?? 1),
    }));
  }

  function syncTierSumsFromManual(nextItems: PoolDraftItemState[]) {
    const sums: Record<string, number> = {};
    for (const it of nextItems) {
      sums[it.tier_code] = (sums[it.tier_code] ?? 0) + Math.max(0, Math.round(Number(it.manual_weight) || 0));
    }
    setTiers((prev) => prev.map((t) => ({ ...t, target_weight: sums[t.tier_code] ?? 0 })));
  }

  function handleChangeWeightMode(nextMode: WeightMode) {
    if (nextMode === weightMode) return;
    if (nextMode === 'MANUAL') {
      const snapped = snapshotToManualItems();
      setPoolItems(snapped);
      setWeightMode('MANUAL');
      notify('ok', '已切换为「单卡手工自由微调」，可直接编辑任意 SKU 的概率或 1e8 票权');
    } else {
      setWeightMode(nextMode);
      notify('ok', `已切换为「${nextMode === 'INVERSE_VALUE' ? '按卡价反比自动分票' : '档内均分（默认）'}」`);
    }
    setCompileResult(null);
  }

  function handleEditSkuPct(skuId: string, pctStr: string) {
    const pct = Math.max(0, Math.min(100, Number(pctStr) || 0));
    const w = Math.round(pct * 1_000_000);
    const base = snapshotToManualItems();
    const next = base.map((it) => (it.sku_id === skuId ? { ...it, manual_weight: w } : it));
    setWeightMode('MANUAL');
    setPoolItems(next);
    syncTierSumsFromManual(next);
    setCompileResult(null);
  }

  function handleEditSkuWeight(skuId: string, weightStr: string) {
    const w = Math.max(0, Math.min(TOTAL_WEIGHT_1E8, Math.round(Number(weightStr) || 0)));
    const base = snapshotToManualItems();
    const next = base.map((it) => (it.sku_id === skuId ? { ...it, manual_weight: w } : it));
    setWeightMode('MANUAL');
    setPoolItems(next);
    syncTierSumsFromManual(next);
    setCompileResult(null);
  }

  function handleRebalanceTo1e8() {
    const base = snapshotToManualItems();
    const res = rebalanceManualWeightsTo1e8(base, tiers, lockedSkus);
    if (res.error) {
      showFeedback('err', res.error);
      return;
    }
    setWeightMode('MANUAL');
    setPoolItems(res.items);
    syncTierSumsFromManual(res.items);
    setCompileResult(null);
    if (res.message) showFeedback('ok', res.message);
  }

  function handleResetEqualInTier() {
    const restored = (baselineTiersRef.current.length >= 3 ? baselineTiersRef.current : DEFAULT_TIERS).map((t) => ({
      ...t,
    }));
    const validCodes = new Set(restored.map((t) => t.tier_code));
    const fallbackCode = restored[restored.length - 1]?.tier_code ?? 'BASE';
    setTiers(restored);
    setWeightMode('EQUAL_IN_TIER');
    setLockedSkus({});
    setPoolItems((prev) =>
      prev.map((it) => ({
        ...it,
        tier_code: validCodes.has(it.tier_code) ? it.tier_code : fallbackCode,
        manual_weight: undefined,
      })),
    );
    setCompileResult(null);
    showFeedback('ok', '已恢复默认档位配比并执行「档内均分」，锁定已清空。');
  }

  function handleChangeIpCode(nextIp: string) {
    if (nextIp === ipCode) return;
    setIpCode(nextIp);
    if (isCreating && !packCodeManual) {
      setPackCode(buildAutoPackCode(activeSite || 'TH', nextIp, packCodeSuffix));
    }
    if (poolItems.length > 0) {
      setPoolItems([]);
      setCoverLayers([]);
      setCompileResult(null);
      showFeedback('ok', `已切换卡包 IP 为 ${nextIp}，为防跨 IP 混池已自动清空原奖池选卡与前景卡层。`);
    }
  }

  async function handleCustomCoverUpload(file: File) {
    if (!activeSite) return;
    setBusy(true);
    setToast(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('site_code', activeSite);
      fd.append('biz_tag', 'PACK_COVER');
      const uploaded = await adminFetch<{ storage_key: string; preview_url: string }>(
        '/api/v1/admin/media/upload',
        { method: 'POST', body: fd },
      );
      setTemplateCode(CUSTOM_MEDIA_TEMPLATE_CODE);
      setCoverImageKey(uploaded.storage_key);
      setCoverPreviewUrl(uploaded.preview_url);
      notify('ok', '自定义封面已上传，保存卡包后正式生效');
      setToast({ kind: 'ok', text: '自定义封面已上传，保存卡包后自动正式生效。' });
    } catch (err) {
      const msg = `封面上传失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setBusy(false);
    }
  }

  function handleApplyPickedSkus(picked: PickerSKU[]) {
    if (picked.length === 0) return;
    const defaultTierCode = tiers[tiers.length - 1]?.tier_code || 'BASE';
    const whId = selectedWarehouseId || warehouses[0]?.id || '';
    const existingIds = new Set(poolItems.map((x) => x.sku_id));
    const added: PoolDraftItemState[] = picked
      .filter((s) => !existingIds.has(s.id))
      .map((s) => ({
        sku_id: s.id,
        warehouse_id: whId,
        tier_code: defaultTierCode,
        manual_weight: weightMode === 'MANUAL' ? 100_000 : undefined,
        sku_code: s.sku_code,
        display_name: s.display_name,
        front_image_url: s.front_image_url,
        sku_type: s.sku_type,
        grade_entity: s.grade_entity,
        grade_score: s.grade_score,
        approved_fmv_minor: s.approved_fmv_minor,
      }));
    const nextItems = [...poolItems, ...added];
    setPoolItems(nextItems);
    if (weightMode === 'MANUAL') {
      syncTierSumsFromManual(nextItems);
    }
    setPickerOpen(false);
    setCompileResult(null);
    showFeedback('ok', `已安全追加 ${added.length} 张 SKU（已自动去重，原有奖池不受覆盖）。`);
  }

  function addForegroundCardLayer(img: string, skuId?: string) {
    if (!img || coverLayers.length >= 3) return;
    const presets = [
      { x: 50, y: 48, scale: 0.9, rot: 0, z: 2 },
      { x: 30, y: 54, scale: 0.78, rot: -12, z: 1 },
      { x: 70, y: 54, scale: 0.78, rot: 12, z: 1 },
    ];
    const p = presets[coverLayers.length] ?? presets[0];
    const next = [...coverLayers, { skuId, img, ...p }];
    setCoverLayers(next);
    setSelectedLayerIdx(next.length - 1);
  }

  function handleApplyAutofillSkus(items: AutofillDraftItem[], mode: AutofillMode, warehouseId: string) {
    if (items.length === 0) return;
    if (warehouseId) setSelectedWarehouseId(warehouseId);
    const nextItems = mergeAutofillDraftItems(poolItems, items, mode, warehouseId);
    setPoolItems(nextItems);
    setAutofillOpen(false);
    setAutofillReviewPending(true);
    setCompileResult(null);
    showFeedback(
      'ok',
      `已按规则批量装入 ${items.length} 张 SKU 至草稿（尚未发布，请逐卡审查并点击「试算毛利与发布核验」复验）。`,
    );
    if (selectedPack && nextItems.length > 0) {
      void runPreviewCompileWithItems(nextItems);
    }
  }

  function handleAdoptSuggestedPrice(sp: MarginProofSite) {
    if (!canWrite) return;
    const spDec = sites.find((s) => s.site_code === sp.site_code)?.display_decimals ?? decimals;
    const { nextLocalDisplay: nextLocal, nextBaseUSD: nextUSD } = computeAdoptedPriceInputs(
      sp,
      pricingMode,
      spDec,
      localPriceDisplay,
      basePriceUSD,
    );

    setLocalPriceDisplay(nextLocal);
    if (pricingMode === 'FX_FROM_USD') {
      setBasePriceUSD(nextUSD);
    }
    setToast({
      kind: 'ok',
      text: `已将建议售价回填至草稿（${sp.currency} ${nextLocal}，尚未保存或发布），正在重新执行 1e8 净毛利预演...`,
    });
    if (selectedPack && poolItems.length > 0) {
      void runPreviewCompileWithItems(poolItems, {
        localPriceDisplay: nextLocal,
        basePriceUSD: nextUSD,
      });
    }
  }

  function buildPayload(
    itemsOverride?: typeof poolItems,
    priceOverride?: { localPriceDisplay?: string; basePriceUSD?: string },
  ) {
    const scale = 10 ** decimals;
    const parsedLocal = Number(priceOverride?.localPriceDisplay ?? localPriceDisplay);
    const parsedUSD = Number(priceOverride?.basePriceUSD ?? basePriceUSD);
    if (!Number.isFinite(parsedLocal) || parsedLocal <= 0) {
      throw new Error(`单抽本币售价必须大于 0（${currency}）`);
    }
    if (!Number.isFinite(parsedUSD) || parsedUSD <= 0) {
      throw new Error('美元基准参考价必须大于 0 USD');
    }
    const localMinor = Math.round(parsedLocal * scale);
    const baseMicroUSD = Math.round(parsedUSD * 1_000_000);
    if (localMinor <= 0 || baseMicroUSD <= 0) {
      throw new Error('售价换算后必须大于 0 最小整数单位');
    }
    const chosenIp = ips.find((x) => x.ip_code === ipCode);
    const useItems = itemsOverride ?? poolItems;
    return {
      pack_code: packCode.trim().toUpperCase(),
      owner_site_code: !isCreating && selectedPack ? selectedPack.owner_site_code : activeSite,
      ip_id: chosenIp?.id || undefined,
      ip_code: ipCode,
      pack_mode: 'VENDING' as const,
      display_name: displayName.trim(),
      display_name_i18n: { en: displayName.trim() },
      tag_label: tagLabel.trim(),
      unbox_container_type: containerType,
      template_code: templateCode,
      cover_image_url: templateCode === CUSTOM_MEDIA_TEMPLATE_CODE ? coverImageKey : '',
      cover_config_json: {
        showTitleOnCover,
        layers: coverLayers,
      },
      draft_pool: {
        weight_mode: weightMode,
        tiers,
        items: useItems.map((it) => ({
          sku_id: it.sku_id,
          warehouse_id: it.warehouse_id || selectedWarehouseId,
          tier_code: it.tier_code,
          manual_weight: weightMode === 'MANUAL' ? Number(it.manual_weight || 0) : undefined,
        })),
      },
      base_price_micro_usd: baseMicroUSD,
      target_margin_permille: Number(targetMarginPermille) || 55,
      listings: [
        {
          site_code: activeSite,
          pricing_mode: pricingMode,
          local_price_minor: localMinor,
          sort_order: Number(sortOrder) || 100,
        },
      ],
      expected_revision: selectedPack?.revision ?? 0,
    };
  }

  async function runPreviewCompileWithItems(
    itemsOverride?: typeof poolItems,
    priceOverride?: { localPriceDisplay?: string; basePriceUSD?: string },
  ) {
    if (!selectedPack) {
      showFeedback('err', '请先保存卡包草稿，再执行概率池与毛利预演验证。');
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      const payload = buildPayload(itemsOverride, priceOverride);
      const res = await adminFetch<PreviewCompileResult>(
        `/api/v1/admin/packs/${selectedPack.id}/preview-compile`,
        {
          method: 'POST',
          body: JSON.stringify({
            draft_pool: payload.draft_pool,
            base_price_micro_usd: payload.base_price_micro_usd,
            target_margin_permille: payload.target_margin_permille,
            listings: payload.listings,
          }),
        },
      );
      setCompileResult(res);
      if (res.eligible) {
        showFeedback('ok', `预演验证通过！概率池指纹：${res.pool_hash.slice(0, 16)}...`);
      } else {
        showFeedback('err', `预演未通过：${(res.block_reasons ?? []).join('；')}`);
      }
    } catch (err) {
      showFeedback('err', `预演失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(silent = false): Promise<PackRecord | null> {
    if (!canWrite) return null;
    if (!packCode.trim()) {
      showFeedback('err', '请填写卡包编码');
      return null;
    }
    if (!displayName.trim()) {
      showFeedback('err', '请填写卡包规范名称');
      return null;
    }
    if (!ipCode) {
      showFeedback('err', '请选择卡包归属 IP');
      return null;
    }
    setBusy(true);
    setToast(null);
    try {
      const payload = buildPayload();
      let saved: PackRecord;
      if (isCreating || !selectedPack) {
        saved = await adminFetch<PackRecord>('/api/v1/admin/packs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (!silent) showFeedback('ok', `草稿卡包 ${saved.pack_code} 创建成功！`);
      } else {
        saved = await adminFetch<PackRecord>(`/api/v1/admin/packs/${selectedPack.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (!silent) showFeedback('ok', `卡包 ${saved.pack_code} 草稿已保存（版本 rev ${saved.revision}）。`);
      }
      if (!silent) {
        await refreshBaseData(saved.id);
      }
      return saved;
    } catch (err) {
      showFeedback('err', `保存失败：${err instanceof Error ? err.message : String(err)}`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runPreviewCompile() {
    await runPreviewCompileWithItems();
  }

  async function publishOrRelist(isRelist: boolean) {
    if (!selectedPack || !canPublish) return;
    if (poolItems.length === 0) {
      showFeedback('err', '发布被阻断：奖池 SKU 为空，请先添加 SKU。');
      return;
    }
    if (!localCompiled.sumValid) {
      showFeedback(
        'err',
        `发布被阻断：总票权必须严格等于 100,000,000（当前差额 ${localCompiled.deltaWeight >= 0 ? '+' : ''}${localCompiled.deltaWeight.toLocaleString()}），请先点击「⚖️ 一键平账至 1 亿」。`,
      );
      return;
    }
    const nextVerNo = selectedPack.latest_version_no + 1;
    const confirmed = await confirm({
      tone: 'primary',
      title: `确认发布并锁定新版本 v${nextVerNo}？`,
      message: `将由服务端冻结 ${poolItems.length} 张 SKU 的 100,000,000 精确票段与不可变 PoolHash，C 端隐藏档位汇总，仅公开单 SKU 精确概率。`,
      detail: isPublishedPack
        ? `发布后线上版本将由 v${selectedPack.latest_version_no} 原子切换至 v${nextVerNo}，旧版本封存进历史记录供玩家永久验真。`
        : '发布后卡包将立即上线 C 端开售。',
      confirmText: '确认原子发布',
      cancelText: '取消',
    });
    if (!confirmed) return;

    // Pre-flight dry-run compile BEFORE persisting edits so failed PUBLISHED revisions never leave stale drafts in DB
    setBusy(true);
    setToast(null);
    try {
      const payload = buildPayload();
      const preflight = await adminFetch<PreviewCompileResult>(
        `/api/v1/admin/packs/${selectedPack.id}/preview-compile`,
        {
          method: 'POST',
          body: JSON.stringify({
            draft_pool: payload.draft_pool,
            base_price_micro_usd: payload.base_price_micro_usd,
            target_margin_permille: payload.target_margin_permille,
            listings: payload.listings,
          }),
        },
      );
      setCompileResult(preflight);
      if (!preflight.eligible) {
        showFeedback('err', `发布拦截：${(preflight.block_reasons ?? []).join('；')}`);
        return;
      }
    } catch (err) {
      showFeedback('err', `发布前核验失败：${err instanceof Error ? err.message : String(err)}`);
      return;
    } finally {
      setBusy(false);
    }

    let targetPack: PackRecord = selectedPack;
    if (canWrite) {
      const saved = await saveDraft(true);
      if (!saved) return;
      targetPack = saved;
    }
    setBusy(true);
    setToast(null);
    try {
      const endpoint = isRelist
        ? `/api/v1/admin/packs/${targetPack.id}/relist`
        : `/api/v1/admin/packs/${targetPack.id}/publish`;
      const receipt = await adminFetch<{ pack: PackRecord; pool_version: PoolVersion }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          expected_revision: targetPack.revision,
          site_codes: [activeSite],
        }),
      });
      showFeedback(
        'ok',
        `${isRelist ? '修订重验并发布新版本' : '原子校验并发布上架'}成功！已生成不可变概率池 v${receipt.pool_version.version_no}（Hash: ${receipt.pool_version.pool_hash.slice(0, 14)}...）`,
      );
      await refreshBaseData(receipt.pack.id);
    } catch (err) {
      showFeedback('err', `发布拦截：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function deleteDraftPack() {
    if (!selectedPack || !canWrite) return;
    const ok = await confirm({
      title: '确认删除草稿卡包',
      message: `确认删除从未发布且 0 抽数的纯草稿卡包「${selectedPack.pack_code}」吗？`,
      tone: 'danger',
      confirmText: '确认删除',
    });
    if (!ok) return;
    setBusy(true);
    setToast(null);
    try {
      await adminFetch(`/api/v1/admin/packs/${selectedPack.id}`, { method: 'DELETE' });
      notify('ok', `草稿卡包 ${selectedPack.pack_code} 已删除`);
      setToast({ kind: 'ok', text: `草稿卡包 ${selectedPack.pack_code} 已删除。` });
      setSelectedPackId('');
      setViewMode('list');
      setIsEditingForm(false);
      await refreshBaseData();
    } catch (err) {
      const msg = `删除被拒：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setBusy(false);
    }
  }

  async function openVersionsModal(target?: PackRecord) {
    const p = target ?? selectedPack;
    if (!p) return;
    setSelectedPackId(p.id);
    try {
      const res = await adminFetch<{ items: PoolVersion[] }>(
        `/api/v1/admin/packs/${p.id}/versions`,
      );
      setVersions(res.items ?? []);
      setVersionsOpen(true);
    } catch (err) {
      setToast({ kind: 'err', text: `读取历史版本失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  const coverConfig: PackCoverConfig = useMemo(
    () => ({
      templateCode,
      customMediaUrl: templateCode === CUSTOM_MEDIA_TEMPLATE_CODE ? coverPreviewUrl : null,
      title: displayName || packCode || 'Pack Preview',
      showTitleOnCover,
      layers: coverLayers,
    }),
    [templateCode, coverPreviewUrl, displayName, packCode, showTitleOnCover, coverLayers],
  );

  const currentIpName = ips.find((x) => x.ip_code === ipCode)?.name_en || ipCode;

  const formEditable = canWrite && isEditingForm;
  const showAutofillBtn = formEditable && (isCreating || poolItems.length === 0);
  const canPublishNow =
    localCompiled.rows.length > 0 &&
    localCompiled.sumValid &&
    localCompiled.estNetMarginPct >= Math.max(5.5, targetMarginPermille / 10);
  const publishedCount = packs.filter((p) => p.status === 'PUBLISHED').length;
  const draftCount = packs.filter((p) => p.status === 'DRAFT').length;
  const totalDraws = packs.reduce((sum, p) => sum + (p.draw_count || 0), 0);

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  return (
    <div>
      {viewMode === 'editor' && (
        <div className="luka-subpage-bar">
          <div className="luka-subpage-bar-left">
            <button
              type="button"
              className="luka-back-btn"
              onClick={() => void handleBackToList(false)}
            >
              ← 返回上一级（卡包列表）
            </button>
            <span className="luka-subpage-title">
              {selectedPack ? `卡包详情与编辑：${selectedPack.pack_code}` : '新建卡包草稿'}
            </span>
          </div>
          <div className="luka-actions-row">
            {isDirty && <span className="l-badge amber">有未提交改动</span>}
            <span className={`l-badge ${formEditable ? 'blue' : 'gray'}`}>{formEditable ? '编辑中' : '只读查看'}</span>
          </div>
        </div>
      )}

      <div className="luka-page-head">
        <div>
          <h1>Pack Studio 卡包管理与组包发布（{activeSite}）</h1>
          <p>
            默认展示当前站点卡包总览表（支持搜索、IP/状态筛选、实时库存与累计抽数透传）；点击「+ 新建卡包」或行内「查看 / 编辑」进入组包工作台。
          </p>
        </div>
        <div className="luka-actions-row">
          <button
            type="button"
            className="luka-btn primary"
            disabled={!canWrite}
            title={!canWrite ? '缺少 pack:studio:write 权限' : undefined}
            onClick={() => void openCreateNewPack()}
          >
            + 新建卡包
          </button>
          <button
            type="button"
            className="luka-btn"
            disabled={loading}
            onClick={() => void refreshBaseData(viewMode === 'editor' ? selectedPackId : undefined)}
          >
            {loading ? '刷新中...' : '刷新列表'}
          </button>
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {viewMode === 'list' ? (
        <>
          <div className="luka-kpi-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <div>
              <div className="luka-kpi-label">本站卡包总数</div>
              <div className="luka-kpi-val">{packs.length} 款</div>
            </div>
            <div>
              <div className="luka-kpi-label">在售中 (PUBLISHED)</div>
              <div className="luka-kpi-val" style={{ color: '#166534' }}>
                {publishedCount} 款
              </div>
            </div>
            <div>
              <div className="luka-kpi-label">草稿 / 已停售</div>
              <div className="luka-kpi-val">
                {draftCount} 草稿 · {packs.length - publishedCount - draftCount} 停售/风控
              </div>
            </div>
            <div>
              <div className="luka-kpi-label">累计售出总抽数</div>
              <div className="luka-kpi-val">{totalDraws.toLocaleString()} 抽</div>
            </div>
          </div>

          <div className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">
                卡包列表（当前展示 {filteredPacks.length} / {packs.length} 款）
              </h2>
              <span className="l-badge gray">只读列表态 · 点击行操作进入详情或编辑</span>
            </div>

            <div className="luka-filter-bar">
              <label style={{ minWidth: 220, flex: '1 1 220px' }}>
                <span>关键词搜索（名称 / 编码 / 角标）</span>
                <input
                  className="luka-input"
                  value={listKeyword}
                  onChange={(e) => setListKeyword(e.target.value)}
                  placeholder="搜索卡包名或 pack_code..."
                />
              </label>
              <label style={{ minWidth: 140 }}>
                <span>归属 IP</span>
                <select
                  className="luka-select"
                  value={listIpFilter}
                  onChange={(e) => setListIpFilter(e.target.value)}
                >
                  <option value="ALL">全部 IP</option>
                  {ips.map((ip) => (
                    <option key={ip.id} value={ip.ip_code}>
                      {ip.name_en} ({ip.ip_code})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ minWidth: 150 }}>
                <span>上架状态</span>
                <select
                  className="luka-select"
                  value={listStatusFilter}
                  onChange={(e) => setListStatusFilter(e.target.value)}
                >
                  <option value="ALL">全部状态</option>
                  <option value="PUBLISHED">在售中 (PUBLISHED)</option>
                  <option value="DRAFT">草稿 (DRAFT)</option>
                  <option value="UNPUBLISHED">已停售 (UNPUBLISHED)</option>
                  <option value="DISABLED_RISK">风控熔断 (DISABLED_RISK)</option>
                </select>
              </label>
              <label style={{ minWidth: 140 }}>
                <span>卡包模式</span>
                <select
                  className="luka-select"
                  value={listModeFilter}
                  onChange={(e) => setListModeFilter(e.target.value)}
                >
                  <option value="ALL">全部模式</option>
                  <option value="VENDING">常驻 VENDING</option>
                  <option value="ORIPA">限量 ORIPA</option>
                </select>
              </label>
              {(listKeyword || listIpFilter !== 'ALL' || listStatusFilter !== 'ALL' || listModeFilter !== 'ALL') && (
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => {
                    setListKeyword('');
                    setListIpFilter('ALL');
                    setListStatusFilter('ALL');
                    setListModeFilter('ALL');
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
                    <th>封面与卡包名称</th>
                    <th>IP / 模式</th>
                    <th>状态 / 池版本</th>
                    <th>
                      单抽售价 & 目标毛利
                      <HelpTip text="展示当前站点单抽本币售价、美元基准参考价与目标净毛利（硬地板 ≥ 5.5%）。" />
                    </th>
                    <th>
                      卡池 SKU 数
                      <HelpTip text="该卡包草稿/在售卡池中包含的 SKU 种类数与分票方式。" />
                    </th>
                    <th>
                      累计售出 / 剩余可抽库存
                      <HelpTip text="累计售出为该卡包历史总抽数；剩余可抽库存汇总主仓中该卡池关联 SKU 的当前可用数量与单卡最低余量。" />
                    </th>
                    <th>排序</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="luka-empty">
                        正在加载卡包列表...
                      </td>
                    </tr>
                  ) : filteredPacks.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="luka-empty">
                        {packs.length === 0
                          ? '当前站点暂无卡包，点击右上角「+ 新建卡包」开始创建。'
                          : '没有符合当前筛选条件的卡包。'}
                      </td>
                    </tr>
                  ) : (
                    filteredPacks.map((p) => {
                      const tone =
                        p.status === 'PUBLISHED'
                          ? 'green'
                          : p.status === 'DISABLED_RISK'
                            ? 'red'
                            : p.status === 'UNPUBLISHED'
                              ? 'amber'
                              : 'gray';
                      const statusLabel =
                        p.status === 'PUBLISHED'
                          ? '在售中'
                          : p.status === 'DISABLED_RISK'
                            ? '风控熔断'
                            : p.status === 'UNPUBLISHED'
                              ? '已停售'
                              : '草稿';
                      const listing =
                        (p.listings ?? []).find((l) => l.site_code === activeSite) ?? p.listings?.[0];
                      const items = p.draft_pool_json?.items ?? [];
                      const knownStocks = items
                        .map((it) => skuStockMap[it.sku_id])
                        .filter((v): v is number => typeof v === 'number');
                      const totalAvail = knownStocks.reduce((a, b) => a + b, 0);
                      const minAvail = knownStocks.length > 0 ? Math.min(...knownStocks) : null;
                      const isPublished =
                        p.status === 'PUBLISHED' || (p.listings ?? []).some((l) => l.is_published);

                      return (
                        <tr key={p.id}>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <div className="luka-pack-thumb">
                                {p.cover_image_url ? (
                                  <img src={p.cover_image_url} alt={p.display_name} />
                                ) : (
                                  <div style={{ transform: 'scale(0.22)', transformOrigin: 'center', width: 200 }}>
                                    <PackCoverView
                                      config={{
                                        templateCode: p.template_code || DEFAULT_SAFE_TEMPLATE_CODE,
                                        title: p.display_name || p.pack_code,
                                        showTitleOnCover: false,
                                        layers: [],
                                      }}
                                    />
                                  </div>
                                )}
                              </div>
                              <div>
                                <div style={{ fontWeight: 700 }}>
                                  {p.display_name || p.pack_code}
                                  {p.tag_label && (
                                    <span className="l-badge blue" style={{ marginLeft: 6 }}>
                                      {p.tag_label}
                                    </span>
                                  )}
                                </div>
                                <div className="luka-field-hint luka-mono">{p.pack_code}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="l-badge blue">{p.ip_code}</span>{' '}
                            <span className="l-badge gray">{p.pack_mode}</span>
                          </td>
                          <td>
                            <span className={`l-badge ${tone}`}>{statusLabel}</span>
                            <div className="luka-field-hint luka-mono">
                              {p.latest_version_no > 0 ? `池版本 v${p.latest_version_no}` : '未发布版本'}
                            </div>
                          </td>
                          <td className="luka-num-nowrap">
                            <div>
                              <strong>
                                {listing
                                  ? `${currentSite?.display_symbol ?? ''}${formatMinor(listing.local_price_minor, decimals)} ${listing.currency}`
                                  : '未配本币价'}
                              </strong>
                            </div>
                            <div className="luka-field-hint luka-mono">
                              ${(p.base_price_micro_usd / 1_000_000).toFixed(2)} · 毛利{' '}
                              {(p.target_margin_permille / 10).toFixed(1)}%
                            </div>
                          </td>
                          <td className="luka-num-nowrap">
                            <strong>{items.length} 张</strong>
                            <div className="luka-field-hint">
                              {p.draft_pool_json?.weight_mode === 'MANUAL'
                                ? '单卡自由微调'
                                : p.draft_pool_json?.weight_mode === 'INVERSE_VALUE'
                                  ? '按卡价反比'
                                  : '档内均分'}
                            </div>
                          </td>
                          <td className="luka-num-nowrap">
                            <div>
                              已售 <strong>{(p.draw_count || 0).toLocaleString()}</strong> 抽
                            </div>
                            <div className="luka-field-hint">
                              {knownStocks.length > 0 ? (
                                <span style={{ color: minAvail !== null && minAvail <= 5 ? '#B45309' : '#166534' }}>
                                  池余 {totalAvail} 件（单卡最低 {minAvail}）
                                </span>
                              ) : (
                                '—'
                              )}
                            </div>
                          </td>
                          <td className="luka-num-nowrap luka-mono">{listing?.sort_order ?? 100}</td>
                          <td>
                            <div className="luka-actions-row">
                              <button
                                type="button"
                                className="luka-btn sm"
                                onClick={() => void openPackDetail(p, false)}
                              >
                                查看
                              </button>
                              <button
                                type="button"
                                className="luka-btn sm primary"
                                disabled={!canWrite}
                                title={!canWrite ? '缺少 pack:studio:write 权限' : undefined}
                                onClick={() => void openPackDetail(p, true)}
                              >
                                编辑
                              </button>
                              {p.latest_version_no > 0 && (
                                <button
                                  type="button"
                                  className="luka-btn sm"
                                  onClick={() => void openVersionsModal(p)}
                                >
                                  版本
                                </button>
                              )}
                              {isPublished && (
                                <button
                                  type="button"
                                  className="luka-btn sm danger-ghost"
                                  disabled={!canUnpublish}
                                  title={!canUnpublish ? '缺少 pack:studio:unpublish 权限' : undefined}
                                  onClick={() => {
                                    setSelectedPackId(p.id);
                                    setUnpublishOpen(true);
                                  }}
                                >
                                  下架
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Editor Top Status & Protection Strip */}
          <div className={`luka-readonly-strip${formEditable ? ' is-editing' : ''}`}>
            <div className="luka-actions-row">
              <strong>
                {isCreating
                  ? '正在新建卡包草稿'
                  : `${selectedPack?.display_name || selectedPack?.pack_code || ''}`}
              </strong>
              {selectedPack && (
                <>
                  <span className={`l-badge ${isPublishedPack ? 'green' : 'amber'}`}>
                    {isPublishedPack ? '在售中 (PUBLISHED)' : `草稿/停售 (${selectedPack.status})`}
                  </span>
                  <span className="l-badge gray">池版本：v{selectedPack.latest_version_no}</span>
                  <span className="l-badge gray">累计抽数：{selectedPack.draw_count}</span>
                </>
              )}
              {isPublishedPack && formEditable ? (
                <span style={{ fontSize: 12, color: '#92400E' }}>
                  · 当前展示<strong>线上在售 v{selectedPack?.latest_version_no}</strong>，微调后点击发布生成 v
                  {(selectedPack?.latest_version_no ?? 0) + 1}（在售包不存中间草稿，防双版本混淆）
                </span>
              ) : (
                <span className={`l-badge ${formEditable ? 'amber' : 'gray'}`}>
                  {formEditable ? '编辑中' : '只读保护态'}
                </span>
              )}
            </div>
            <div className="luka-actions-row">
              {!isCreating && !formEditable && (
                <button
                  type="button"
                  className="luka-btn primary sm"
                  disabled={!canWrite}
                  title={!canWrite ? '缺少 pack:studio:write 权限' : undefined}
                  onClick={() => setIsEditingForm(true)}
                >
                  解锁进入编辑
                </button>
              )}
              {!isCreating && formEditable && selectedPack && (
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => {
                    void confirmDiscardIfDirty().then((ok) => {
                      if (!ok) return;
                      applyPackToForm(selectedPack, selectedWarehouseId || warehouses[0]?.id || '');
                      setIsEditingForm(false);
                    });
                  }}
                >
                  取消编辑（恢复只读）
                </button>
              )}
              {selectedPack && (
                <>
                  <button type="button" className="luka-btn sm" onClick={() => void openVersionsModal(selectedPack)}>
                    历史版本与 Hash
                  </button>
                  {(selectedPack.status === 'PUBLISHED' || selectedPack.listings.some((l) => l.is_published)) && (
                    <button
                      type="button"
                      className="luka-btn sm danger-ghost"
                      disabled={!canUnpublish}
                      title={!canUnpublish ? '缺少 pack:studio:unpublish 权限' : undefined}
                      onClick={() => setUnpublishOpen(true)}
                    >
                      下架 / 紧急停售
                    </button>
                  )}
                  {selectedPack.draw_count === 0 && selectedPack.latest_version_no === 0 && (
                    <button
                      type="button"
                      className="luka-btn sm danger-ghost"
                      disabled={!canWrite || busy}
                      onClick={() => void deleteDraftPack()}
                    >
                      删除纯草稿
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="luka-studio-grid">
        {/* Left: Core Config + Pool Items */}
        <div style={{ display: 'grid', gap: 14 }}>
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">
                {isCreating ? '新建卡包草稿' : `编辑卡包：${selectedPack?.pack_code ?? ''}`}
              </h2>
              {selectedPack && <span className="l-badge blue">乐观锁 rev {selectedPack.revision}</span>}
            </div>
            <div className="luka-form-grid luka-form-grid-2">
              <label>
                <span className="luka-label-row" style={{ justifyContent: 'space-between', width: '100%' }}>
                  <span className="luka-label-row">
                    <span>卡包唯一编码</span>
                    <span className="luka-req">*</span>
                    <HelpTip text="系统已按「PACK-站点-IP-日期-随机码」自动生成不重复编码，切换 IP 时自动联动；您也可以直接在框内手动微调。" />
                  </span>
                  {isCreating && formEditable && (
                    <button
                      type="button"
                      className="luka-btn sm"
                      style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                      onClick={() => {
                        const s = genPackSuffix();
                        setPackCodeManual(false);
                        setPackCodeSuffix(s);
                        setPackCode(buildAutoPackCode(activeSite || 'TH', ipCode, s));
                      }}
                    >
                      换一个编码
                    </button>
                  )}
                </span>
                <input
                  className="luka-input luka-mono"
                  value={packCode}
                  onChange={(e) => {
                    setPackCodeManual(true);
                    setPackCode(e.target.value);
                  }}
                  placeholder="自动生成，如 PACK-TH-PKM-20261225-A7K2"
                  disabled={!formEditable}
                  required
                />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>卡包规范名称（玩家端展示名）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className="luka-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如：Crown Chase Series"
                  disabled={!formEditable}
                  required
                />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>归属 IP</span>
                  <span className="luka-req">*</span>
                  <HelpTip text="切换归属 IP 将清空原奖池中不匹配的选卡，确保同包同 IP。" />
                </span>
                <select
                  className="luka-select"
                  value={ipCode}
                  onChange={(e) => handleChangeIpCode(e.target.value)}
                  disabled={!formEditable}
                  required
                >
                  {ips.map((ip) => (
                    <option key={ip.id} value={ip.ip_code}>
                      {ip.name_en} ({ip.ip_code})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="luka-label-row">
                  <span>履约主仓</span>
                  <span className="luka-req">*</span>
                  <HelpTip text="用于装包选卡及发货履约的实体主仓。" />
                </span>
                <select
                  className="luka-select"
                  value={selectedWarehouseId}
                  onChange={(e) => setSelectedWarehouseId(e.target.value)}
                  disabled={!formEditable}
                  required
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.warehouse_code} · {w.warehouse_name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="luka-label-row">
                  <span>站点定价模式（{activeSite}）</span>
                  <span className="luka-req">*</span>
                </span>
                <select
                  className="luka-select"
                  value={pricingMode}
                  onChange={(e) => setPricingMode(e.target.value as PricingMode)}
                  disabled={!formEditable}
                  required
                >
                  <option value="FIXED_LOCAL">站点固定本币售价（FIXED_LOCAL）</option>
                  <option value="FX_FROM_USD">按美元基准 × 汇率派生（FX_FROM_USD）</option>
                </select>
              </label>
              <label>
                <span className="luka-label-row">
                  <span>单抽本币售价（{currency}）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  className="luka-input luka-num-nowrap"
                  value={localPriceDisplay}
                  onChange={(e) => setLocalPriceDisplay(e.target.value)}
                  disabled={!formEditable}
                  required
                />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>美元基准参考价（USD）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  className="luka-input luka-num-nowrap"
                  value={basePriceUSD}
                  onChange={(e) => setBasePriceUSD(e.target.value)}
                  disabled={!formEditable}
                  required
                />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>目标净毛利率（% · 红线 ≥ 5.5%）</span>
                  <span className="luka-req">*</span>
                  <HelpTip text="直接输入百分比即可（如 12 表示 12.0%，系统自动换算为 120‰）。不可低于平台 5.5% 净毛利底线；与下方实时毛利栏双向联动。" />
                </span>
                <input
                  type="number"
                  step="0.5"
                  min={5.5}
                  max={50}
                  className="luka-input luka-num-nowrap"
                  value={Number((targetMarginPermille / 10).toFixed(1))}
                  onChange={(e) => {
                    const pct = Math.max(5.5, Math.min(50, Number(e.target.value) || 5.5));
                    setTargetMarginPermille(Math.round(pct * 10));
                  }}
                  disabled={!formEditable}
                  required
                />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>3D 开箱容器类型</span>
                  <span className="luka-req">*</span>
                </span>
                <select
                  className="luka-select"
                  value={containerType}
                  onChange={(e) => setContainerType(e.target.value as UnboxContainerType)}
                  disabled={!formEditable}
                  required
                >
                  {containerOptions.map((c) => (
                    <option key={c.type} value={c.type}>
                      {c.type} · {c.label} {!c.supported ? '(预留)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>角标（选填） / 排序权重</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="luka-input"
                    style={{ flex: 1 }}
                    value={tagLabel}
                    onChange={(e) => setTagLabel(e.target.value)}
                    placeholder="HOT / CHASE"
                    disabled={!formEditable}
                  />
                  <input
                    type="number"
                    className="luka-input"
                    style={{ width: 88 }}
                    value={sortOrder}
                    onChange={(e) => setSortOrder(Number(e.target.value))}
                    disabled={!formEditable}
                  />
                </div>
              </label>
            </div>
          </section>

          {/* ① Tiers Configuration Card tucked directly under Basic Info (fills whitespace, zero horizontal scroll) */}
          <section className="luka-card" style={{ marginBottom: 0 }}>
            <div className="luka-card-head" style={{ marginBottom: 8 }}>
              <h2 className="luka-card-title">
                ① 奖池档位配置（{tiers.length} 档 · 3~6 档）
                <HelpTip text="后台分组管理用（3~6 档）。C 端页面将隐藏档位总概率，仅公开每张 SKU 的精确单卡概率。在「单卡手工自由微调」模式下，此处实时汇总各档下所有 SKU 的概率合计。" />
              </h2>
              {formEditable && tiers.length < 6 && (
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => {
                    const nextN = tiers.length + 1;
                    setTiers((prev) => [
                      ...prev,
                      {
                        tier_code: `TIER_${nextN}`,
                        label: `自定义档位 ${nextN}`,
                        sort_order: nextN,
                        target_weight: 1_000_000,
                      },
                    ]);
                    if (weightMode === 'MANUAL') setWeightMode('EQUAL_IN_TIER');
                    setCompileResult(null);
                  }}
                >
                  + 新增档位
                </button>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                marginBottom: 10,
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span
                  style={{
                    fontSize: 12,
                    color: '#525252',
                    display: 'inline-flex',
                    alignItems: 'center',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  分票方式
                  <HelpTip text="决定 1 亿总票权如何分配到每张 SKU：① 档内均分（默认）：先按档位分配总概率，同档内每张卡均分，可随时在下方单卡表格直接微调；② 按卡价反比自动分票：同档内越贵的卡概率越低；③ 单卡手工自由微调：修改下方任意一张卡的概率或票权后自动进入此模式，只要总票权=1亿且净毛利≥5.5%即可发布。" />
                </span>
                <select
                  className="luka-select"
                  style={{ height: 28, fontSize: 12, minWidth: 198 }}
                  value={weightMode}
                  onChange={(e) => handleChangeWeightMode(e.target.value as WeightMode)}
                  disabled={!formEditable}
                >
                  <option value="EQUAL_IN_TIER">档内均分（默认，可单卡微调）</option>
                  <option value="INVERSE_VALUE">按卡价反比自动分票</option>
                  <option value="MANUAL">单卡手工自由微调</option>
                </select>
              </div>
              <span className={`l-badge ${localCompiled.sumValid ? 'green' : 'red'} luka-num-nowrap`}>
                {weightMode === 'MANUAL'
                  ? `单卡汇总：${localCompiled.totalWeight.toLocaleString()} / 1亿`
                  : `档位合计：${localCompiled.rawTierWeightSum.toLocaleString()} / 1亿`}
              </span>
            </div>

            <div className="luka-table-wrap">
              <table className="luka-table luka-compact-table">
                <thead>
                  <tr>
                    <th>档位编码</th>
                    <th>显示名</th>
                    <th>档位票权 (1e8)</th>
                    <th style={{ textAlign: 'right' }}>占比</th>
                    <th style={{ textAlign: 'right' }}>SKU</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {tiers.map((tier, idx) => {
                    const isCustom = weightMode === 'MANUAL';
                    const shownW = isCustom
                      ? (localCompiled.tierWeights[tier.tier_code] ?? 0)
                      : (Number(tier.target_weight) || 0);
                    const cnt = localCompiled.tierSkuCounts[tier.tier_code] ?? 0;
                    return (
                      <tr key={tier.tier_code + idx}>
                        <td>
                          <input
                            className="luka-input luka-mono"
                            style={{ height: 26, width: 78, padding: '0 6px', fontSize: 12 }}
                            value={tier.tier_code}
                            onChange={(e) => {
                              const oldCode = tier.tier_code;
                              const val = e.target.value.toUpperCase();
                              setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, tier_code: val } : x)));
                              setPoolItems((prev) =>
                                prev.map((it) => (it.tier_code === oldCode ? { ...it, tier_code: val } : it)),
                              );
                            }}
                            disabled={!formEditable}
                          />
                        </td>
                        <td>
                          <input
                            className="luka-input"
                            style={{ height: 26, width: 108, padding: '0 6px', fontSize: 12 }}
                            value={tier.label}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, label: val } : x)));
                            }}
                            disabled={!formEditable}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step={10000}
                            min={1}
                            max={TOTAL_WEIGHT_1E8}
                            className="luka-input luka-num-nowrap"
                            style={{
                              height: 26,
                              width: 110,
                              padding: '0 6px',
                              fontSize: 12,
                              ...(isCustom ? { background: '#F8FAFC', color: '#1E40AF' } : {}),
                            }}
                            value={shownW}
                            title={isCustom ? '单卡微调汇总值；修改此数将切回档内均分重算' : '修改档位 1e8 票权'}
                            disabled={!formEditable}
                            onChange={(e) => {
                              const val = Math.max(1, Math.min(TOTAL_WEIGHT_1E8, Math.round(Number(e.target.value) || 0)));
                              if (weightMode === 'MANUAL') setWeightMode('EQUAL_IN_TIER');
                              setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, target_weight: val } : x)));
                              setCompileResult(null);
                            }}
                          />
                        </td>
                        <td className="luka-num-nowrap" style={{ textAlign: 'right', fontWeight: 700, fontSize: 12 }}>
                          {(shownW / 1_000_000).toFixed(2)}%
                        </td>
                        <td className="luka-num-nowrap" style={{ textAlign: 'right' }}>
                          <span className={`l-badge ${cnt > 0 ? 'blue' : 'gray'}`}>{cnt}</span>
                        </td>
                        <td>
                          {formEditable && tiers.length > 3 ? (
                            <button
                              type="button"
                              className="luka-btn sm danger-ghost"
                              style={{ height: 24, padding: '0 6px' }}
                              onClick={() => {
                                const removedCode = tier.tier_code;
                                const nextTiers = tiers.filter((_, i) => i !== idx);
                                const fallback = nextTiers[nextTiers.length - 1]?.tier_code ?? 'BASE';
                                setTiers(nextTiers);
                                setPoolItems((prev) =>
                                  prev.map((it) => (it.tier_code === removedCode ? { ...it, tier_code: fallback } : it)),
                                );
                                if (tierFilter === removedCode) setTierFilter('ALL');
                                setCompileResult(null);
                              }}
                            >
                              移除
                            </button>
                          ) : (
                            <span style={{ fontSize: 11, color: '#737373' }}>保留</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Right: Single 2D PackCoverView + Paginated Static Template Grid + Lazy WebGL2 Preview Modal */}
        <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">2D 封面实时合成与前景卡拖拽（0~3 张）</h2>
              <button
                type="button"
                className="luka-btn sm primary"
                onClick={() => setUnboxPreviewOpen(true)}
              >
                预览 3D 开包
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <div style={{ width: 224 }}>
                <PackCoverView
                  config={coverConfig}
                  editable={formEditable}
                  selectedLayerIdx={selectedLayerIdx}
                  onSelectLayer={setSelectedLayerIdx}
                  onChangeLayers={setCoverLayers}
                />
              </div>
            </div>

            <div className="luka-actions-row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={showTitleOnCover}
                  onChange={(e) => setShowTitleOnCover(e.target.checked)}
                  disabled={!formEditable}
                />
                <span>封面叠印标题</span>
              </label>
              {formEditable && coverLayers.length > 0 && (
                <button
                  type="button"
                  className="luka-btn sm danger-ghost"
                  onClick={() => setCoverLayers([])}
                >
                  清空前景卡层 ({coverLayers.length}/3)
                </button>
              )}
            </div>

            {formEditable && (
              <div style={{ display: 'grid', gap: 10 }}>
                <MediaUploadField
                  label="自定义卡包封面（可选）"
                  helpText="不上传时将使用下方所选模板自动生成封面；上传自定义图片后最多保留 1 张，可随时点击删除切回模板。"
                  accept="image/png,image/jpeg,image/webp"
                  formatHint="支持 PNG / JPG / WebP"
                  maxCount={1}
                  uploading={busy}
                  items={
                    coverImageKey
                      ? [{ key: coverImageKey, previewUrl: coverPreviewUrl, label: '自定义封面' }]
                      : []
                  }
                  onSelectFile={(file) => void handleCustomCoverUpload(file)}
                  onRemoveAt={() => {
                    setCoverImageKey('');
                    setCoverPreviewUrl('');
                    if (templateCode === CUSTOM_MEDIA_TEMPLATE_CODE) {
                      setTemplateCode(DEFAULT_SAFE_TEMPLATE_CODE);
                    }
                  }}
                />

                <div style={{ display: 'flex', gap: 6 }}>
                  <select
                    className="luka-select"
                    style={{ flex: 1, height: 30, fontSize: 12 }}
                    value={tplFamily}
                    onChange={(e) => {
                      setTplFamily(e.target.value as PackTemplateFamilyId | 'ALL');
                      setTplPage(1);
                    }}
                  >
                    <option value="ALL">全部 200 套模板家族</option>
                    {PACK_TEMPLATE_FAMILIES.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.zhName} ({f.name})
                      </option>
                    ))}
                  </select>
                  <input
                    className="luka-input"
                    style={{ flex: 1, height: 30, fontSize: 12 }}
                    value={tplKeyword}
                    onChange={(e) => {
                      setTplKeyword(e.target.value);
                      setTplPage(1);
                    }}
                    placeholder="搜模板编号/名称..."
                  />
                </div>

                <div className="luka-tpl-grid">
                  {templateQueryResult.items.map((tpl) => {
                    const active = templateCode === tpl.code;
                    return (
                      <button
                        key={tpl.code}
                        type="button"
                        className={`luka-tpl-tile${active ? ' is-active' : ''}`}
                        onClick={() => {
                          setTemplateCode(tpl.code);
                          setCoverImageKey('');
                          setCoverPreviewUrl('');
                        }}
                        title={`${tpl.zhName} (${tpl.code})`}
                      >
                        {tpl.thumbUrl ? (
                          <img src={tpl.thumbUrl} alt={tpl.name} loading="lazy" />
                        ) : (
                          <div className="luka-tpl-proc">{tpl.family}</div>
                        )}
                        <span>{tpl.zhName}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="luka-actions-row" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                  <span>
                    第 {templateQueryResult.page} / {templateQueryResult.totalPages} 页（共 {templateQueryResult.total} 套）
                  </span>
                  <div className="luka-actions-row">
                    <button
                      type="button"
                      className="luka-btn sm"
                      disabled={tplPage <= 1}
                      onClick={() => setTplPage((p) => Math.max(1, p - 1))}
                    >
                      上一页
                    </button>
                    <button
                      type="button"
                      className="luka-btn sm"
                      disabled={tplPage >= templateQueryResult.totalPages}
                      onClick={() => setTplPage((p) => Math.min(templateQueryResult.totalPages, p + 1))}
                    >
                      下一页
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Full-Width Row 2: ② Detailed 9-Column SKU Table + Live Margin Bar + Bottom Actions + Preview Output */}
      <div style={{ display: 'grid', gap: 14, marginTop: 14 }}>
        <section className="luka-card">
          <div className="luka-card-head" style={{ marginBottom: 10 }}>
            <h2 className="luka-card-title">
              ② 奖池 SKU 明细与单卡概率微调（共 {localCompiled.rows.length} 张）
            </h2>
            <div className="luka-actions-row">
              {formEditable && (
                <button
                  type="button"
                  className="luka-btn sm primary"
                  disabled={!ipCode}
                  title={!ipCode ? '请先选择卡包归属 IP' : undefined}
                  onClick={() => setPickerOpen(true)}
                >
                  + 新增 SKU
                </button>
              )}
              {showAutofillBtn && (
                <button
                  type="button"
                  className="luka-btn sm"
                  disabled={!selectedPack || !ipCode || warehouses.length === 0}
                  title={
                    !selectedPack
                      ? '请先点击下方「保存新草稿」保存卡包骨架后再使用批量装卡'
                      : !ipCode
                        ? '请先选择卡包归属 IP'
                        : '仅新建/空池草稿提供，只读筛选回填草稿，绝不直接发布'
                  }
                  onClick={() => setAutofillOpen(true)}
                >
                  ✨ 按规则批量装卡
                </button>
              )}
              {formEditable && localCompiled.rows.length > 0 && (
                <button
                  type="button"
                  className={`luka-btn sm${!localCompiled.sumValid ? ' primary' : ''}`}
                  disabled={localCompiled.sumValid}
                  onClick={handleRebalanceTo1e8}
                >
                  ⚖️ 一键平账至 1 亿
                </button>
              )}
              {formEditable && localCompiled.rows.length > 0 && (
                <button type="button" className="luka-btn sm" onClick={handleResetEqualInTier}>
                  恢复档内均分
                </button>
              )}
            </div>
          </div>

          {autofillReviewPending && (
            <div
              style={{
                marginBottom: 10,
                padding: '8px 12px',
                borderRadius: 8,
                background: '#FFFBEB',
                border: '1px solid #FDE68A',
                fontSize: 12.5,
                color: '#92400E',
              }}
            >
              <strong>✨ 规则批量装卡 · 待人工审查后再发布：</strong>
              以下 SKU 由批量装卡工具填入草稿（尚未保存/发布），请逐卡审查档位与单卡概率，确认后点击「试算毛利与发布核验」复验。
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              marginBottom: 10,
            }}
          >
            <div className="luka-tier-pills">
              <button
                type="button"
                className={`luka-tier-pill${tierFilter === 'ALL' ? ' active' : ''}`}
                onClick={() => setTierFilter('ALL')}
              >
                全部 ({localCompiled.rows.length})
              </button>
              {tiers.map((t) => (
                <button
                  key={t.tier_code}
                  type="button"
                  className={`luka-tier-pill${tierFilter === t.tier_code ? ' active' : ''}`}
                  onClick={() => setTierFilter(t.tier_code)}
                >
                  {t.label || t.tier_code} ({localCompiled.tierSkuCounts[t.tier_code] ?? 0})
                </button>
              ))}
            </div>
            {!isCreating && formEditable && (
              <span style={{ fontSize: 11.5, color: '#737373' }}>
                补卡请点「+ 新增 SKU」安全追加；放弃本次修改点底部「取消」即可恢复原状。
              </span>
            )}
          </div>

          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th style={{ width: 40, textAlign: 'center' }} title="锁定后，点「一键平账至 1 亿」不会变动该卡概率">
                    锁
                  </th>
                  <th style={{ minWidth: 190 }}>SKU / 卡牌名称</th>
                  <th style={{ width: 118 }}>归属档位</th>
                  <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>FMV 价值</th>
                  <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>库存 / 已抽 / 剩余可抽</th>
                  <th style={{ textAlign: 'right', width: 110 }}>单卡概率 (%)</th>
                  <th style={{ textAlign: 'right', width: 142 }}>1e8 票权 &amp; 区间</th>
                  <th style={{ whiteSpace: 'nowrap' }}>
                    前景叠层
                    <HelpTip text="把热门卡面实拍图叠印到右侧 2D 卡包封面上展示（最多 3 张），吸引 C 端玩家一眼看到本包核心大奖。" />
                  </th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleCompiledRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: 24, color: '#525252' }}>
                      {localCompiled.rows.length === 0
                        ? `尚未配置奖池 SKU，请点击右上角「+ 新增 SKU」挑选归属 ${ipCode} 的可入池 SKU。`
                        : '当前筛选档位下暂无 SKU，可切换「全部」或点击「+ 新增 SKU」。'}
                    </td>
                  </tr>
                ) : (
                  visibleCompiledRows.map((row) => {
                    const it = row.item;
                    const inv = skuInvMap[it.sku_id];
                    const isLocked = Boolean(lockedSkus[it.sku_id]);
                    const isZero = row.weight < 1;
                    const lowStock = inv != null && inv.avail <= 5;
                    const onCover = coverLayers.some((l) => l.skuId === it.sku_id);
                    const baseInfo = baselineRowWeights[it.sku_id];
                    const diffTag =
                      isPublishedPack && formEditable
                        ? !baseInfo
                          ? 'NEW'
                          : baseInfo.weight !== row.weight || baseInfo.tier_code !== row.tier_code
                            ? 'MOD'
                            : ''
                        : '';
                    return (
                      <tr
                        key={it.sku_id}
                        style={
                          isZero
                            ? { background: '#FEF2F2' }
                            : isLocked
                              ? { background: '#F8FAFC' }
                              : undefined
                        }
                      >
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={isLocked}
                            disabled={!formEditable}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setLockedSkus((prev) => {
                                const next = { ...prev };
                                if (checked) next[it.sku_id] = true;
                                else delete next[it.sku_id];
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {it.front_image_url && (
                              <img className="luka-card-thumb" src={it.front_image_url} alt="" />
                            )}
                            <div>
                              <div style={{ fontWeight: 600, lineHeight: 1.3 }}>
                                {it.display_name || it.sku_code || it.sku_id}
                                {diffTag === 'NEW' && (
                                  <span className="l-badge blue" style={{ fontSize: 10, padding: '0 5px', marginLeft: 5 }}>
                                    本次新增
                                  </span>
                                )}
                                {diffTag === 'MOD' && (
                                  <span className="l-badge amber" style={{ fontSize: 10, padding: '0 5px', marginLeft: 5 }}>
                                    已微调
                                  </span>
                                )}
                              </div>
                              <div className="luka-mono" style={{ fontSize: 11, color: '#737373' }}>
                                {it.sku_code || it.sku_id}{' '}
                                {it.grade_entity ? (
                                  <span className="l-badge blue" style={{ fontSize: 10, padding: '0 5px' }}>
                                    {it.grade_entity} {it.grade_score ? (it.grade_score / 10).toFixed(it.grade_score % 10 === 0 ? 0 : 1) : ''}
                                  </span>
                                ) : it.sku_type === 'RAW_CARD' ? (
                                  <span className="l-badge gray" style={{ fontSize: 10, padding: '0 5px' }}>
                                    裸卡
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <select
                            className="luka-select"
                            style={{ height: 28, fontSize: 12, width: 110 }}
                            value={row.tier_code}
                            disabled={!formEditable}
                            onChange={(e) => {
                              const tc = e.target.value;
                              const next = poolItems.map((x) =>
                                x.sku_id === it.sku_id ? { ...x, tier_code: tc } : x,
                              );
                              setPoolItems(next);
                              if (weightMode === 'MANUAL') syncTierSumsFromManual(next);
                              setCompileResult(null);
                            }}
                          >
                            {tiers.map((t) => (
                              <option key={t.tier_code} value={t.tier_code}>
                                {t.tier_code}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="luka-num-nowrap" style={{ textAlign: 'right', fontWeight: 700 }}>
                          {it.approved_fmv_minor != null && it.approved_fmv_minor > 0
                            ? `${currencySymbol}${formatMinor(it.approved_fmv_minor, decimals)}`
                            : '—'}
                        </td>
                        <td className="luka-num-nowrap" style={{ textAlign: 'right' }}>
                          {inv ? (
                            <>
                              <div style={{ fontSize: 12.5 }}>
                                总 <strong>{inv.total}</strong> · 已抽 {inv.drawn}
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  fontWeight: 700,
                                  color: lowStock ? '#B45309' : '#166534',
                                }}
                              >
                                剩余可抽：{inv.avail}
                                {lowStock ? ' ⚠' : ''}
                              </div>
                            </>
                          ) : (
                            <span style={{ color: '#737373' }}>—</span>
                          )}
                        </td>
                        <td>
                          <div className="luka-input-cell">
                            <input
                              type="number"
                              step="0.01"
                              min="0.0001"
                              max="99.9999"
                              className="luka-input luka-sku-input"
                              style={{
                                width: 92,
                                ...(isZero ? { borderColor: '#DC2626' } : {}),
                              }}
                              value={row.pctStr}
                              disabled={!formEditable}
                              onChange={(e) => handleEditSkuPct(it.sku_id, e.target.value)}
                            />
                            <div className="luka-cell-sub">
                              ≈ 1/{row.oneIn ? row.oneIn.toLocaleString() : '-'}
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="luka-input-cell">
                            <input
                              type="number"
                              step={1000}
                              min={1}
                              max={TOTAL_WEIGHT_1E8}
                              className="luka-input luka-mono luka-sku-input"
                              style={{
                                width: 120,
                                ...(isZero ? { borderColor: '#DC2626' } : {}),
                              }}
                              value={row.weight}
                              disabled={!formEditable}
                              onChange={(e) => handleEditSkuWeight(it.sku_id, e.target.value)}
                            />
                            <div className={`luka-cell-sub luka-mono${localCompiled.sumValid ? '' : ' is-err'}`}>
                              {localCompiled.sumValid
                                ? `[${row.ticketStart.toLocaleString()} .. ${row.ticketEnd.toLocaleString()}]`
                                : '待平账'}
                            </div>
                          </div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {it.front_image_url && !onCover && coverLayers.length < 3 && formEditable ? (
                            <button
                              type="button"
                              className="luka-btn sm"
                              onClick={() => addForegroundCardLayer(it.front_image_url!, it.sku_id)}
                            >
                              + 叠上封面
                            </button>
                          ) : onCover ? (
                            <span className="l-badge green">已叠封面</span>
                          ) : (
                            <span style={{ fontSize: 11, color: '#737373' }}>—</span>
                          )}
                        </td>
                        <td>
                          {formEditable ? (
                            <button
                              type="button"
                              className="luka-btn sm danger-ghost"
                              onClick={() => {
                                const next = poolItems.filter((x) => x.sku_id !== it.sku_id);
                                setPoolItems(next);
                                setLockedSkus((prev) => {
                                  const cp = { ...prev };
                                  delete cp[it.sku_id];
                                  return cp;
                                });
                                if (weightMode === 'MANUAL') syncTierSumsFromManual(next);
                                setCompileResult(null);
                              }}
                            >
                              移除
                            </button>
                          ) : (
                            <span style={{ color: '#737373' }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {localCompiled.rows.length > 0 && (
                <tfoot>
                  <tr
                    style={
                      localCompiled.sumValid ? undefined : { background: '#FEF2F2', color: '#991B1B' }
                    }
                  >
                    <td colSpan={5}>
                      <strong>1 亿整数票权总和校验</strong>{' '}
                      {localCompiled.sumValid
                        ? '（严格闭合 1 .. 100,000,000 ✓）'
                        : `（差额 ${localCompiled.deltaWeight >= 0 ? '+' : ''}${localCompiled.deltaWeight.toLocaleString()} 票，请点击「⚖️ 一键平账至 1 亿」）`}
                    </td>
                    <td className="luka-num-nowrap" style={{ textAlign: 'right', fontWeight: 700 }}>
                      {(localCompiled.totalWeight / 1_000_000).toFixed(4)}%
                    </td>
                    <td className="luka-num-nowrap luka-mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                      {localCompiled.totalWeight.toLocaleString()}
                    </td>
                    <td colSpan={2} style={{ textAlign: 'right', fontWeight: 700 }}>
                      {localCompiled.sumValid ? '1 亿闭合 ✓' : '未闭合 ✕'}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Live Margin & Pricing Bar right below SKU Table */}
          <div className="luka-tonal-well" style={{ marginTop: 12, display: 'grid', gap: 10 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
                <strong>实时毛利与售价微调</strong>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  单抽售价 ({currency})：
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    className="luka-input luka-num-nowrap"
                    style={{ width: 92, height: 28, fontWeight: 700 }}
                    value={localPriceDisplay}
                    disabled={!formEditable}
                    onChange={(e) => setLocalPriceDisplay(e.target.value)}
                  />
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  目标净毛利 (%)：
                  <input
                    type="number"
                    step="0.5"
                    min={5.5}
                    max={50}
                    className="luka-input luka-num-nowrap"
                    style={{ width: 72, height: 28, fontWeight: 700 }}
                    value={Number((targetMarginPermille / 10).toFixed(1))}
                    disabled={!formEditable}
                    onChange={(e) => {
                      const pct = Math.max(5.5, Math.min(50, Number(e.target.value) || 5.5));
                      setTargetMarginPermille(Math.round(pct * 10));
                    }}
                  />
                </label>
                {formEditable && localCompiled.suggestedPriceMinor > 0 && (
                  <button
                    type="button"
                    className="luka-btn sm"
                    onClick={() => {
                      const nextDisplay = (localCompiled.suggestedPriceMinor / 10 ** decimals).toFixed(decimals);
                      setLocalPriceDisplay(nextDisplay);
                      notify('ok', `已回填参考建议售价：${currencySymbol}${nextDisplay}（请点击「试算毛利与发布核验」以服务端口径复核）`);
                    }}
                  >
                    采用参考建议价 {currencySymbol}
                    {formatMinor(localCompiled.suggestedPriceMinor, decimals)}
                  </button>
                )}
              </div>
              <span className={`l-badge ${canPublishNow ? 'green' : 'red'}`}>
                {localCompiled.rows.length === 0
                  ? '奖池为空'
                  : !localCompiled.sumValid
                    ? '票权未闭合（需=1亿）'
                    : localCompiled.estNetMarginPct < 5.5
                      ? '估算净毛利低于 5.5% 红线'
                      : localCompiled.estNetMarginPct < targetMarginPermille / 10
                        ? `低于目标毛利 ${(targetMarginPermille / 10).toFixed(1)}%`
                        : 'PASS · 满足 1 亿票权与估算毛利门禁'}
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                gap: 8,
                background: '#FFFFFF',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid #E5E5E5',
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, color: '#737373' }}>预期卡值 (EV)</div>
                <strong className="luka-num-nowrap" style={{ fontSize: 15 }}>
                  {currencySymbol}
                  {formatMinor(localCompiled.evMinor, decimals)}
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#737373' }}>理论返还率 (RTP)</div>
                <strong className="luka-num-nowrap" style={{ fontSize: 15, color: '#1E40AF' }}>
                  {localCompiled.rtpPct.toFixed(2)}%
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#737373' }}>通道费估算</div>
                <strong className="luka-num-nowrap" style={{ fontSize: 15, color: '#525252' }}>
                  {localCompiled.estFeePct.toFixed(1)}%
                </strong>
              </div>
              <div>
                <div style={{ fontSize: 11.5, color: '#737373' }}>估算净毛利（红线 ≥ 5.5%）</div>
                <strong
                  className="luka-num-nowrap"
                  style={{
                    fontSize: 15,
                    color:
                      localCompiled.estNetMarginPct >= Math.max(5.5, targetMarginPermille / 10)
                        ? '#15803D'
                        : '#B91C1C',
                  }}
                >
                  {localCompiled.estNetMarginPct.toFixed(2)}%
                </strong>
              </div>
            </div>
          </div>

          {/* Bottom Action Row: Draft/Unpublished allows Save Draft; Published only allows Direct Publish v(N+1) or Cancel */}
          <div className="luka-actions-row" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #F0F0F0' }}>
            {formEditable && !isPublishedPack && (
              <button type="button" className="luka-btn primary" disabled={busy} onClick={() => void saveDraft()}>
                {busy ? '处理中...' : isCreating ? '保存新草稿' : '保存草稿'}
              </button>
            )}
            {formEditable && isPublishedPack && canPublish && selectedPack && (
              <button
                type="button"
                className={`luka-btn ${canPublishNow ? 'primary' : 'danger'}`}
                disabled={busy}
                onClick={() => void publishOrRelist(true)}
              >
                {busy ? '处理中...' : `修订重验并发布新版本 (v${selectedPack.latest_version_no + 1})`}
              </button>
            )}
            <button
              type="button"
              className="luka-btn"
              disabled={busy}
              onClick={() => void handleBackToList(true)}
            >
              取消
            </button>
            {formEditable && selectedPack && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button type="button" className="luka-btn" disabled={busy} onClick={() => void runPreviewCompile()}>
                  试算毛利与发布核验
                </button>
                <HelpTip text="仅做只读试算（绝不修改或发布线上数据）：由服务端权威核验 1 亿票权闭合、折算真实汇率与最高支付通道费后的净毛利（≥5.5%）、反推建议售价以及拟冻结的 Pool Hash。" />
              </span>
            )}
            {formEditable && !isPublishedPack && canPublish && selectedPack && selectedPack.latest_version_no === 0 && (
              <button
                type="button"
                className={`luka-btn ${canPublishNow ? 'primary' : 'danger'}`}
                style={{ marginLeft: 'auto' }}
                disabled={busy}
                onClick={() => void publishOrRelist(false)}
              >
                原子校验并发布上架 (v1)
              </button>
            )}
            {formEditable && !isPublishedPack && canPublish && selectedPack && selectedPack.latest_version_no > 0 && (
              <button
                type="button"
                className={`luka-btn ${canPublishNow ? 'primary' : 'danger'}`}
                style={{ marginLeft: 'auto' }}
                disabled={busy}
                onClick={() => void publishOrRelist(true)}
              >
                修订重验并重新上架 (v{selectedPack.latest_version_no + 1})
              </button>
            )}
          </div>
        </section>

        {/* Full-Width Server Dry-Run Compile Output */}
        {compileResult && (
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">
                试算核验结果（拟生成 v{compileResult.version_no} · 只读试算，尚未发布）
              </h2>
              <span className={`l-badge ${compileResult.eligible ? 'green' : 'red'}`}>
                {compileResult.eligible ? 'PASS · 满足 ≥ 5.5% 净毛利与库存门禁' : 'BLOCKED · 发布将被拦截'}
              </span>
            </div>
            {!compileResult.eligible && (
              <ul style={{ margin: '0 0 10px', paddingLeft: 18, color: '#B91C1C', fontSize: 13 }}>
                {(compileResult.block_reasons ?? []).map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
            {(compileResult.site_proofs?.length ?? 0) > 0 && (
              <div style={{ display: 'grid', gap: 12 }}>
                {compileResult.eligible && compileResult.pool_hash && (
                  <div className="luka-mono" style={{ fontSize: 12, color: '#404040', wordBreak: 'break-all' }}>
                    <strong>Pool Hash (SHA-256):</strong> {compileResult.pool_hash}
                  </div>
                )}
                <div className="luka-table-wrap">
                  <table className="luka-table">
                    <thead>
                      <tr>
                        <th>站点</th>
                        <th>售价</th>
                        <th>最高通道费</th>
                        <th>期望 C_max</th>
                        <th>返利信封</th>
                        <th>要求净毛利</th>
                        <th>实际净毛利</th>
                        <th>反推建议售价</th>
                      </tr>
                    </thead>
                    <tbody>
                      {compileResult.site_proofs.map((sp) => {
                        const spDec = sites.find((s) => s.site_code === sp.site_code)?.display_decimals ?? decimals;
                        const marginOk = sp.actual_net_margin_permille >= sp.required_margin_permille;
                        return (
                          <tr key={sp.site_code}>
                            <td>
                              <strong>{sp.site_code}</strong> ({sp.currency})
                            </td>
                            <td className="luka-num-nowrap">{formatMinor(sp.pack_price_minor, spDec)}</td>
                            <td className="luka-num-nowrap">{formatMinor(sp.max_deposit_fee_minor, spDec)}</td>
                            <td className="luka-num-nowrap">{formatMinor(sp.expected_cmax_minor, spDec)}</td>
                            <td className="luka-num-nowrap">{(sp.rebate_envelope_permille / 10).toFixed(1)}%</td>
                            <td className="luka-num-nowrap">{(sp.required_margin_permille / 10).toFixed(1)}%</td>
                            <td
                              className="luka-num-nowrap"
                              style={{ fontWeight: 700, color: marginOk ? '#15803D' : '#B91C1C' }}
                            >
                              {(sp.actual_net_margin_permille / 10).toFixed(1)}%
                            </td>
                            <td className="luka-num-nowrap">
                              {sp.suggested_price_minor && sp.suggested_price_minor > 0 ? (
                                <div className="luka-actions-row">
                                  <strong>
                                    {sp.currency} {formatMinor(sp.suggested_price_minor, spDec)}
                                  </strong>
                                  {formEditable && sp.site_code === activeSite && (
                                    <button
                                      type="button"
                                      className="luka-btn sm"
                                      disabled={busy}
                                      onClick={() => handleAdoptSuggestedPrice(sp)}
                                    >
                                      采用建议价
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span style={{ color: '#B91C1C', fontSize: 12 }}>
                                  {sp.suggested_price_warning || '无解'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {(compileResult.items?.length ?? 0) > 0 && (
                  <div className="luka-table-wrap">
                    <table className="luka-table">
                      <thead>
                        <tr>
                          <th>档位</th>
                          <th>SKU</th>
                          <th>票权</th>
                          <th>单卡概率</th>
                          <th>1e8 连续票号区间</th>
                        </tr>
                      </thead>
                      <tbody>
                        {compileResult.items.map((it) => (
                          <tr key={it.sku_id + ':' + it.ticket_start}>
                            <td>
                              <span className="l-badge blue">{it.tier_code}</span>
                            </td>
                            <td>{it.sku_display_name || it.sku_code || it.sku_id}</td>
                            <td className="luka-num-nowrap">{it.weight.toLocaleString()}</td>
                            <td className="luka-num-nowrap">{formatPctFromWeight(it.weight)}</td>
                            <td className="luka-mono">
                              [{it.ticket_start.toLocaleString()} .. {it.ticket_end.toLocaleString()}]
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
        </>
      )}

      {/* S2.6 Read-Only Draft Autofill Helper Modal */}
      <PackDraftAutofillModal
        open={autofillOpen}
        packId={selectedPack?.id ?? ''}
        site={currentSite}
        warehouses={warehouses}
        defaultWarehouseId={selectedWarehouseId || warehouses[0]?.id || ''}
        ipCode={ipCode}
        ipDisplayName={currentIpName}
        tiers={tiers}
        onClose={() => setAutofillOpen(false)}
        onApply={handleApplyAutofillSkus}
      />

      {/* S2.5 Independent Paginated SKU Picker Modal */}
      <PackSkuPickerModal
        open={pickerOpen}
        site={currentSite}
        warehouseId={selectedWarehouseId || warehouses[0]?.id || ''}
        ipCode={ipCode}
        ipDisplayName={currentIpName}
        inPackSkuIds={poolItems.map((x) => x.sku_id)}
        onClose={() => setPickerOpen(false)}
        onApply={handleApplyPickedSkus}
      />

      {/* S2.4 Unpublish / Emergency Halt Modal (with 2/2 dual-sign) */}
      <PackUnpublishModal
        locale={locale}
        open={unpublishOpen}
        pack={selectedPack}
        operator={operator}
        perms={perms}
        activeSite={activeSite}
        onClose={() => setUnpublishOpen(false)}
        onDone={(updated) => {
          setUnpublishOpen(false);
          setToast({ kind: 'ok', text: `卡包 ${updated.pack_code} 已更新为 ${updated.status}。` });
          void refreshBaseData(updated.id);
        }}
      />

      {/* S2.4 Immutable Pool Versions History Modal */}
      <PackVersionsModal
        open={versionsOpen}
        pack={selectedPack}
        sites={sites}
        versions={versions}
        onClose={() => setVersionsOpen(false)}
      />

      {/* Lazy Single-Instance WebGL2 Unbox Preview Modal (unmounts on close to free GPU context) */}
      {unboxPreviewOpen && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setUnboxPreviewOpen(false);
          }}
        >
          <div className="luka-dialog" style={{ maxWidth: 620 }}>
            <div className="luka-sku-picker-head">
              <div className="luka-actions-row">
                <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
                  3D 开包动画预览（单实例 WebGL2，关闭自动销毁显存）
                </h2>
                <span className="l-badge blue">{containerType}</span>
              </div>
              <button
                type="button"
                className="luka-btn sm"
                onClick={() => setUnboxPreviewOpen(false)}
              >
                ✕
              </button>
            </div>
            <div style={{ padding: 16, display: 'grid', gap: 12 }}>
              <div className="luka-actions-row">
                {([0, 1, 2, 3] as UnboxRarityTier[]).map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    className={`luka-btn sm${unboxTier === tr ? ' primary' : ''}`}
                    onClick={() => {
                      setUnboxTier(tr);
                      setUnboxReplayKey((k) => k + 1);
                    }}
                  >
                    {['Base', 'Rare', 'Epic', 'Chase'][tr]}
                  </button>
                ))}
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => setUnboxReplayKey((k) => k + 1)}
                >
                  重播开包
                </button>
              </div>
              <div style={{ height: 420, borderRadius: 10, overflow: 'hidden', background: '#0B0F19' }}>
                <UnboxStageGL
                  key={unboxReplayKey}
                  containerType={containerType}
                  packConfig={coverConfig}
                  tier={unboxTier}
                  autoPlay
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

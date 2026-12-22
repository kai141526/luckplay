import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { adminFetch, hasPerm, type Operator, type Site } from '../../app/api';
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
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

const DEFAULT_TIERS: DraftTier[] = [
  { tier_code: 'CHASE', label: 'Chase', color: '#EA580C', sort_order: 1, target_weight: 500_000 },
  { tier_code: 'EPIC', label: 'Epic', color: '#2563EB', sort_order: 2, target_weight: 3_500_000 },
  { tier_code: 'RARE', label: 'Rare', color: '#16A34A', sort_order: 3, target_weight: 16_000_000 },
  { tier_code: 'BASE', label: 'Base', color: '#525252', sort_order: 4, target_weight: 80_000_000 },
];

export function PackStudioPage({ operator, perms, sites, activeSite }: PackStudioPageProps) {
  const canWrite = hasPerm(operator, perms, 'pack:studio:write');
  const canPublish = hasPerm(operator, perms, 'pack:studio:publish');
  const canUnpublish = hasPerm(operator, perms, 'pack:studio:unpublish');

  const currentSite = useMemo(
    () => sites.find((s) => s.site_code === activeSite) ?? null,
    [sites, activeSite],
  );
  const decimals = currentSite?.display_decimals ?? 2;
  const currency = currentSite?.currency ?? 'THB';

  const [ips, setIps] = useState<CatalogIP[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseItem[]>([]);
  const [packs, setPacks] = useState<PackRecord[]>([]);
  const [selectedPackId, setSelectedPackId] = useState<string>('');
  const [isCreating, setIsCreating] = useState(false);

  // Form state
  const [packCode, setPackCode] = useState('');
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

  // Pool draft state
  const [weightMode, setWeightMode] = useState<WeightMode>('INVERSE_VALUE');
  const [tiers, setTiers] = useState<DraftTier[]>(DEFAULT_TIERS);
  const [poolItems, setPoolItems] = useState<
    Array<{
      sku_id: string;
      warehouse_id: string;
      tier_code: string;
      manual_weight?: number;
      sku_code?: string;
      display_name?: string;
      front_image_url?: string;
      approved_fmv_minor?: number;
    }>
  >([]);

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

  const selectedPack = useMemo(
    () => packs.find((p) => p.id === selectedPackId) ?? null,
    [packs, selectedPackId],
  );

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
        adminFetch<{ items: CatalogIP[] }>('/api/v1/admin/ips?active_only=1'),
        adminFetch<{ items: WarehouseItem[] }>(`/api/v1/admin/warehouses?site_code=${encodeURIComponent(activeSite)}`),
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
      if (keepPackId && packList.some((p) => p.id === keepPackId)) {
        const target = packList.find((p) => p.id === keepPackId)!;
        applyPackToForm(target, whList[0]?.id ?? '');
      } else if (packList.length > 0 && !isCreating) {
        applyPackToForm(packList[0], whList[0]?.id ?? '');
      } else if (packList.length === 0) {
        startNewDraft(ipList[0]?.ip_code ?? '', whList[0]?.id ?? '');
      }
    } catch (err) {
      setToast({ kind: 'err', text: `加载 Pack Studio 数据失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setSelectedPackId('');
    setCompileResult(null);
    setToast(null);
    void refreshBaseData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSite]);

  function applyPackToForm(p: PackRecord, fallbackWhId: string) {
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
    setCoverLayers(Array.isArray(p.cover_config_json?.layers) ? p.cover_config_json.layers : []);
    const dp: DraftPoolConfig = p.draft_pool_json ?? { weight_mode: 'INVERSE_VALUE', tiers: DEFAULT_TIERS, items: [] };
    const effectiveBaseUSD = dp.staged_base_price_micro_usd || p.base_price_micro_usd;
    const effectiveMargin = dp.staged_target_margin_permille || p.target_margin_permille || 55;
    setBasePriceUSD((effectiveBaseUSD / 1_000_000).toFixed(2));
    setTargetMarginPermille(effectiveMargin);

    const stagedSite = (dp.staged_listings ?? []).find((l) => l.site_code === activeSite);
    const siteListing = (p.listings ?? []).find((l) => l.site_code === activeSite) ?? p.listings?.[0];
    if (stagedSite) {
      setPricingMode(stagedSite.pricing_mode);
      setLocalPriceDisplay((stagedSite.local_price_minor / 10 ** decimals).toFixed(decimals));
      setSortOrder(stagedSite.sort_order ?? 100);
    } else if (siteListing) {
      setPricingMode(siteListing.pricing_mode);
      setLocalPriceDisplay((siteListing.local_price_minor / 10 ** decimals).toFixed(decimals));
      setSortOrder(siteListing.sort_order ?? 100);
    }

    setWeightMode(dp.weight_mode || 'INVERSE_VALUE');
    setTiers(dp.tiers && dp.tiers.length >= 3 ? dp.tiers : DEFAULT_TIERS);
    setPoolItems(
      (dp.items ?? []).map((it) => ({
        sku_id: it.sku_id,
        warehouse_id: it.warehouse_id || fallbackWhId,
        tier_code: it.tier_code,
        manual_weight: it.manual_weight,
        sku_code: it.sku_code,
        display_name: it.sku_display_name,
        front_image_url: it.front_image_url,
      })),
    );
    if (dp.items?.[0]?.warehouse_id) {
      setSelectedWarehouseId(dp.items[0].warehouse_id);
    }
    setCompileResult(null);
    setAutofillReviewPending(false);
  }

  function startNewDraft(defaultIp?: string, defaultWh?: string) {
    setIsCreating(true);
    setSelectedPackId('');
    setPackCode(`PACK-${activeSite || 'TH'}-${Date.now().toString().slice(-4)}`);
    setDisplayName('');
    setTagLabel('NEW');
    setIpCode(defaultIp || ips[0]?.ip_code || '');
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
    setWeightMode('INVERSE_VALUE');
    setTiers(DEFAULT_TIERS.map((t) => ({ ...t })));
    setPoolItems([]);
    if (defaultWh) setSelectedWarehouseId(defaultWh);
    setCompileResult(null);
    setAutofillReviewPending(false);
    setToast(null);
  }

  function handleChangeIpCode(nextIp: string) {
    if (nextIp === ipCode) return;
    setIpCode(nextIp);
    if (poolItems.length > 0) {
      setPoolItems([]);
      setCoverLayers([]);
      setCompileResult(null);
      setToast({
        kind: 'ok',
        text: `已切换卡包 IP 为 ${nextIp}，为防跨 IP 混池已自动清空原奖池选卡与前景卡层。`,
      });
    }
  }

  async function handleCustomCoverUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeSite) return;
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
      setToast({ kind: 'ok', text: '自定义封面已上传至临时区，保存卡包后自动转正至永久公开存储。' });
    } catch (err) {
      setToast({ kind: 'err', text: `封面上传失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  function handleApplyPickedSkus(picked: PickerSKU[]) {
    if (picked.length === 0) return;
    const defaultTierCode = tiers[tiers.length - 1]?.tier_code || 'BASE';
    const whId = selectedWarehouseId || warehouses[0]?.id || '';
    const existingIds = new Set(poolItems.map((x) => x.sku_id));
    const added = picked
      .filter((s) => !existingIds.has(s.id))
      .map((s) => ({
        sku_id: s.id,
        warehouse_id: whId,
        tier_code: defaultTierCode,
        sku_code: s.sku_code,
        display_name: s.display_name,
        front_image_url: s.front_image_url,
        approved_fmv_minor: s.approved_fmv_minor,
      }));
    const nextItems = [...poolItems, ...added];
    setPoolItems(nextItems);
    setPickerOpen(false);
    setCompileResult(null);
    setToast({ kind: 'ok', text: `已将 ${picked.length} 张 SKU 合并加入当前奖池草稿（已自动去重）。` });
    // S2.5 boundary #4: immediately refresh 1e8 ticket table & >=5.5% margin preview when editing an existing pack
    if (selectedPack && nextItems.length > 0) {
      void runPreviewCompileWithItems(nextItems);
    }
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
    const mapped = items.map((s) => ({
      sku_id: s.sku_id,
      warehouse_id: s.warehouse_id || warehouseId,
      tier_code: s.tier_code,
      sku_code: s.sku_code,
      display_name: s.sku_display_name,
      front_image_url: s.front_image_url,
      approved_fmv_minor: s.approved_fmv_minor,
    }));
    let nextItems: typeof poolItems;
    if (mode === 'MERGE') {
      const existingIds = new Set(poolItems.map((x) => x.sku_id));
      nextItems = [...poolItems, ...mapped.filter((x) => !existingIds.has(x.sku_id))];
    } else {
      nextItems = mapped;
    }
    setPoolItems(nextItems);
    setAutofillOpen(false);
    setAutofillReviewPending(true);
    setCompileResult(null);
    setToast({
      kind: 'ok',
      text: `已按规则回填 ${items.length} 张 SKU 至草稿清单（尚未发布！请逐卡审查并点击「预演 1e8 票表与 5.5% 毛利」复验）。`,
    });
    if (selectedPack && nextItems.length > 0) {
      void runPreviewCompileWithItems(nextItems);
    }
  }

  function handleAdoptSuggestedPrice(sp: MarginProofSite) {
    if (!canWrite) return;
    const spDec = sites.find((s) => s.site_code === sp.site_code)?.display_decimals ?? decimals;
    const nextLocal = sp.suggested_price_minor && sp.suggested_price_minor > 0
      ? (sp.suggested_price_minor / 10 ** spDec).toFixed(spDec)
      : localPriceDisplay;
    const nextUSD = sp.suggested_price_micro_usd && sp.suggested_price_micro_usd > 0
      ? (sp.suggested_price_micro_usd / 1_000_000).toFixed(6)
      : basePriceUSD;

    if (pricingMode === 'FX_FROM_USD') {
      setBasePriceUSD(nextUSD);
      setLocalPriceDisplay(nextLocal);
    } else {
      setLocalPriceDisplay(nextLocal);
    }
    setToast({
      kind: 'ok',
      text: `已将建议售价回填至草稿（${sp.currency} ${nextLocal}，尚未保存或发布），正在重新执行 1e8 净毛利预演...`,
    });
    if (selectedPack && poolItems.length > 0) {
      void runPreviewCompileWithItems(poolItems, {
        localPriceDisplay: nextLocal,
        basePriceUSD: pricingMode === 'FX_FROM_USD' ? nextUSD : basePriceUSD,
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
      setToast({ kind: 'err', text: '请先保存卡包草稿，再执行 1e8 票表与 5.5% 毛利预演编译。' });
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
        setToast({ kind: 'ok', text: `预演编译 PASS！Pool Hash: ${res.pool_hash.slice(0, 16)}...` });
      } else {
        setToast({ kind: 'err', text: `预演未通过：${(res.block_reasons ?? []).join('；')}` });
      }
    } catch (err) {
      setToast({ kind: 'err', text: `预演失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(): Promise<PackRecord | null> {
    if (!canWrite) return null;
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
        setToast({ kind: 'ok', text: `草稿卡包 ${saved.pack_code} 创建成功！` });
      } else {
        saved = await adminFetch<PackRecord>(`/api/v1/admin/packs/${selectedPack.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setToast({ kind: 'ok', text: `卡包 ${saved.pack_code} 草稿已保存（乐观锁 rev ${saved.revision}）。` });
      }
      await refreshBaseData(saved.id);
      return saved;
    } catch (err) {
      setToast({ kind: 'err', text: `保存草稿失败：${err instanceof Error ? err.message : String(err)}` });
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
    // Save latest form draft first (staged safely if currently PUBLISHED) so edits are never silently skipped
    let targetPack: PackRecord = selectedPack;
    if (canWrite) {
      const saved = await saveDraft();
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
      setToast({
        kind: 'ok',
        text: `${isRelist ? '重新上架' : '发布上架'}成功！生成不可变概率池 v${receipt.pool_version.version_no}（Hash: ${receipt.pool_version.pool_hash.slice(0, 14)}...）`,
      });
      await refreshBaseData(receipt.pack.id);
    } catch (err) {
      setToast({ kind: 'err', text: `发布拦截：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  }

  async function deleteDraftPack() {
    if (!selectedPack || !canWrite) return;
    if (!window.confirm(`确认删除从未发布且 0 抽数的纯草稿卡包「${selectedPack.pack_code}」？`)) return;
    setBusy(true);
    setToast(null);
    try {
      await adminFetch(`/api/v1/admin/packs/${selectedPack.id}`, { method: 'DELETE' });
      setToast({ kind: 'ok', text: `草稿卡包 ${selectedPack.pack_code} 已删除。` });
      setSelectedPackId('');
      await refreshBaseData();
    } catch (err) {
      setToast({ kind: 'err', text: `删除被拒：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  }

  async function openVersionsModal() {
    if (!selectedPack) return;
    try {
      const res = await adminFetch<{ items: PoolVersion[] }>(
        `/api/v1/admin/packs/${selectedPack.id}/versions`,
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

  const tierWeightSum = tiers.reduce((acc, t) => acc + (Number(t.target_weight) || 0), 0);
  const manualWeightSum = poolItems.reduce((acc, it) => acc + (Number(it.manual_weight) || 0), 0);
  const currentIpName = ips.find((x) => x.ip_code === ipCode)?.name_en || ipCode;

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>Pack Studio 概率组包与发布（{activeSite}）</h1>
          <p>
            1 亿整数票权（<code>1e8</code>）唯一真相、逐国精确 <code>&gt;= 5.5%</code> 净毛利门禁、Steam 式区服上架与不可变历史版本审计。
          </p>
        </div>
        <div className="luka-actions-row">
          {canWrite && (
            <button
              type="button"
              className="luka-btn primary"
              onClick={() => startNewDraft()}
            >
              + 新建草稿卡包
            </button>
          )}
          <button
            type="button"
            className="luka-btn"
            disabled={loading}
            onClick={() => void refreshBaseData(selectedPackId)}
          >
            刷新列表
          </button>
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {/* Pack Switcher Bar */}
      <div className="luka-card" style={{ marginBottom: 14 }}>
        <div className="luka-card-head">
          <h2 className="luka-card-title">当前站点卡包列表（{packs.length}）</h2>
          {selectedPack && (
            <div className="luka-actions-row">
              <span className="l-badge gray">历史最高版本：v{selectedPack.latest_version_no}</span>
              <span className="l-badge gray">累计抽数：{selectedPack.draw_count}</span>
              <button type="button" className="luka-btn sm" onClick={() => void openVersionsModal()}>
                历史版本与 Hash
              </button>
              {canUnpublish && (selectedPack.status === 'PUBLISHED' || selectedPack.listings.some((l) => l.is_published)) && (
                <button
                  type="button"
                  className="luka-btn sm danger-ghost"
                  onClick={() => setUnpublishOpen(true)}
                >
                  下架 / 紧急停售
                </button>
              )}
              {canWrite && selectedPack.draw_count === 0 && selectedPack.latest_version_no === 0 && (
                <button
                  type="button"
                  className="luka-btn sm danger-ghost"
                  disabled={busy}
                  onClick={() => void deleteDraftPack()}
                >
                  删除纯草稿
                </button>
              )}
            </div>
          )}
        </div>
        <div className="luka-actions-row" style={{ flexWrap: 'wrap' }}>
          {packs.map((p) => {
            const active = !isCreating && p.id === selectedPackId;
            const tone =
              p.status === 'PUBLISHED'
                ? 'green'
                : p.status === 'DISABLED_RISK'
                  ? 'red'
                  : p.status === 'UNPUBLISHED'
                    ? 'amber'
                    : 'gray';
            return (
              <button
                key={p.id}
                type="button"
                className={`luka-btn${active ? ' primary' : ''}`}
                onClick={() => applyPackToForm(p, selectedWarehouseId || warehouses[0]?.id || '')}
              >
                <span>{p.pack_code}</span>
                <span className={`l-badge ${tone}`}>{p.status}</span>
                {p.latest_version_no > 0 && <span className="luka-mono">v{p.latest_version_no}</span>}
              </button>
            );
          })}
          {packs.length === 0 && !loading && (
            <span style={{ fontSize: 13, color: '#525252' }}>暂无卡包，正在编辑新草稿。</span>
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
            <div className="luka-form-grid two-col">
              <label>
                <span>卡包编码（pack_code）</span>
                <input
                  className="luka-input luka-mono"
                  value={packCode}
                  onChange={(e) => setPackCode(e.target.value)}
                  disabled={!canWrite}
                />
              </label>
              <label>
                <span>规范英文主名（display_name）</span>
                <input
                  className="luka-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Crown Chase Series"
                  disabled={!canWrite}
                />
              </label>
              <label>
                <span>归属 IP（切换将清空不匹配选卡）</span>
                <select
                  className="luka-select"
                  value={ipCode}
                  onChange={(e) => handleChangeIpCode(e.target.value)}
                  disabled={!canWrite}
                >
                  {ips.map((ip) => (
                    <option key={ip.id} value={ip.ip_code}>
                      {ip.name_en} ({ip.ip_code})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>履约主仓（供选卡与入池绑定）</span>
                <select
                  className="luka-select"
                  value={selectedWarehouseId}
                  onChange={(e) => setSelectedWarehouseId(e.target.value)}
                  disabled={!canWrite}
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.warehouse_code} · {w.warehouse_name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>站点定价模式（{activeSite}）</span>
                <select
                  className="luka-select"
                  value={pricingMode}
                  onChange={(e) => setPricingMode(e.target.value as PricingMode)}
                  disabled={!canWrite}
                >
                  <option value="FIXED_LOCAL">FIXED_LOCAL · 站点固定本币售价</option>
                  <option value="FX_FROM_USD">FX_FROM_USD · 按 USD 基准 × 汇率派生</option>
                </select>
              </label>
              <label>
                <span>单抽本币售价（{currency}）</span>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  className="luka-input luka-num-nowrap"
                  value={localPriceDisplay}
                  onChange={(e) => setLocalPriceDisplay(e.target.value)}
                  disabled={!canWrite}
                />
              </label>
              <label>
                <span>美元基准参考价（USD）</span>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  className="luka-input luka-num-nowrap"
                  value={basePriceUSD}
                  onChange={(e) => setBasePriceUSD(e.target.value)}
                  disabled={!canWrite}
                />
              </label>
              <label>
                <span>目标净毛利千分比（&gt;= 55 即 5.5%）</span>
                <input
                  type="number"
                  min={55}
                  max={500}
                  className="luka-input luka-num-nowrap"
                  value={targetMarginPermille}
                  onChange={(e) => setTargetMarginPermille(Number(e.target.value))}
                  disabled={!canWrite}
                />
              </label>
              <label>
                <span>3D 开箱容器类型</span>
                <select
                  className="luka-select"
                  value={containerType}
                  onChange={(e) => setContainerType(e.target.value as UnboxContainerType)}
                  disabled={!canWrite}
                >
                  {containerOptions.map((c) => (
                    <option key={c.type} value={c.type}>
                      {c.type} · {c.label} {!c.supported ? '(预留)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>角标 / 排序权重</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="luka-input"
                    style={{ flex: 1 }}
                    value={tagLabel}
                    onChange={(e) => setTagLabel(e.target.value)}
                    placeholder="HOT / CHASE"
                    disabled={!canWrite}
                  />
                  <input
                    type="number"
                    className="luka-input"
                    style={{ width: 88 }}
                    value={sortOrder}
                    onChange={(e) => setSortOrder(Number(e.target.value))}
                    disabled={!canWrite}
                  />
                </div>
              </label>
            </div>
          </section>

          {/* Pool Tiers & SKU List */}
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">奖池档位（3~6 档）与 SKU 配置（共 {poolItems.length} 张）</h2>
              <div className="luka-actions-row">
                <select
                  className="luka-select"
                  style={{ height: 30, fontSize: 12 }}
                  value={weightMode}
                  onChange={(e) => setWeightMode(e.target.value as WeightMode)}
                  disabled={!canWrite}
                >
                  <option value="INVERSE_VALUE">INVERSE_VALUE（默认 1/C_max 自动分票）</option>
                  <option value="MANUAL">MANUAL（单卡手工精调 1e8 票权）</option>
                </select>
                {canWrite && (
                  <>
                    <button
                      type="button"
                      className="luka-btn sm"
                      disabled={!selectedPack || !ipCode || warehouses.length === 0}
                      title={
                        !selectedPack
                          ? '请先保存卡包草稿骨架后再使用规则一键填充'
                          : !ipCode
                            ? '请先选择卡包归属 IP'
                            : '仅只读筛选并回填草稿，绝不自动发布'
                      }
                      onClick={() => setAutofillOpen(true)}
                    >
                      ✨ 按规则一键填充草稿 (S2.6)
                    </button>
                    <button
                      type="button"
                      className="luka-btn sm primary"
                      disabled={!ipCode}
                      title={!ipCode ? '请先选择卡包归属 IP' : undefined}
                      onClick={() => setPickerOpen(true)}
                    >
                      + 分页筛选选卡 (S2.5)
                    </button>
                    {poolItems.length > 0 && (
                      <button
                        type="button"
                        className="luka-btn sm danger-ghost"
                        onClick={() => {
                          setPoolItems([]);
                          setAutofillReviewPending(false);
                          setCompileResult(null);
                        }}
                      >
                        清空草稿
                      </button>
                    )}
                  </>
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
                <strong>✨ 规则辅助回填 · 待人工审查后再发布：</strong>
                以下 SKU 由 S2.6 辅助工具一次性填入草稿（尚未保存/发布），请逐卡审查档位与选卡、按需删改后点击「预演 1e8 票表与 5.5% 毛利」复验。
              </div>
            )}

            {/* Tiers Table */}
            <div className="luka-table-wrap" style={{ marginBottom: 12 }}>
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>档位编码</th>
                    <th>显示名</th>
                    <th>档位票权（1e8 刻度）</th>
                    <th>占比</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {tiers.map((tier, idx) => (
                    <tr key={tier.tier_code + idx}>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ height: 28, width: 100 }}
                          value={tier.tier_code}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, tier_code: val } : x)));
                          }}
                          disabled={!canWrite}
                        />
                      </td>
                      <td>
                        <input
                          className="luka-input"
                          style={{ height: 28, width: 110 }}
                          value={tier.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, label: val } : x)));
                          }}
                          disabled={!canWrite}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="luka-input luka-num-nowrap"
                          style={{ height: 28, width: 130 }}
                          value={tier.target_weight}
                          disabled={!canWrite || weightMode === 'MANUAL'}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 0);
                            setTiers((prev) => prev.map((x, i) => (i === idx ? { ...x, target_weight: val } : x)));
                          }}
                        />
                      </td>
                      <td className="luka-num-nowrap">{formatPctFromWeight(tier.target_weight)}</td>
                      <td>
                        {canWrite && tiers.length > 3 && (
                          <button
                            type="button"
                            className="luka-btn sm danger-ghost"
                            onClick={() => setTiers((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            移除
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="luka-actions-row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <span className={`l-badge ${weightMode === 'INVERSE_VALUE' ? (tierWeightSum === 100_000_000 ? 'green' : 'red') : (manualWeightSum === 100_000_000 ? 'green' : 'red')}`}>
                {weightMode === 'INVERSE_VALUE'
                  ? `档位票权合计：${tierWeightSum.toLocaleString()} / 100,000,000`
                  : `手工单卡票权合计：${manualWeightSum.toLocaleString()} / 100,000,000`}
              </span>
              {canWrite && tiers.length < 6 && (
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() =>
                    setTiers((prev) => [
                      ...prev,
                      {
                        tier_code: `TIER_${prev.length + 1}`,
                        label: `Tier ${prev.length + 1}`,
                        sort_order: prev.length + 1,
                        target_weight: 1_000_000,
                      },
                    ])
                  }
                >
                  + 新增档位（最多 6 档）
                </button>
              )}
            </div>

            {/* Pool SKU Items */}
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>SKU ID / 名称</th>
                    <th>归属档位</th>
                    {weightMode === 'MANUAL' && <th>手工票权</th>}
                    <th>前景叠层</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {poolItems.length === 0 ? (
                    <tr>
                      <td colSpan={weightMode === 'MANUAL' ? 5 : 4} style={{ textAlign: 'center', padding: 20, color: '#525252' }}>
                        尚未配置奖池 SKU，请点击右上角「+ 分页筛选选卡 (S2.5)」挑选归属 {ipCode} 的可入池 SKU。
                      </td>
                    </tr>
                  ) : (
                    poolItems.map((it, idx) => (
                      <tr key={it.sku_id + ':' + idx}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{it.display_name || it.sku_code || it.sku_id}</div>
                          <div className="luka-mono" style={{ fontSize: 11, color: '#525252' }}>
                            SKU: {it.sku_id} · WH: {it.warehouse_id}
                          </div>
                        </td>
                        <td>
                          <select
                            className="luka-select"
                            style={{ height: 28, fontSize: 12 }}
                            value={it.tier_code}
                            disabled={!canWrite}
                            onChange={(e) => {
                              const tc = e.target.value;
                              setPoolItems((prev) => prev.map((x, i) => (i === idx ? { ...x, tier_code: tc } : x)));
                            }}
                          >
                            {tiers.map((t) => (
                              <option key={t.tier_code} value={t.tier_code}>
                                {t.tier_code} ({t.label})
                              </option>
                            ))}
                          </select>
                        </td>
                        {weightMode === 'MANUAL' && (
                          <td>
                            <input
                              type="number"
                              min={1}
                              className="luka-input luka-num-nowrap"
                              style={{ height: 28, width: 120 }}
                              value={it.manual_weight ?? 0}
                              disabled={!canWrite}
                              onChange={(e) => {
                                const w = Math.max(0, Number(e.target.value) || 0);
                                setPoolItems((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, manual_weight: w } : x)),
                                );
                              }}
                            />
                          </td>
                        )}
                        <td>
                          {it.front_image_url && coverLayers.length < 3 && canWrite ? (
                            <button
                              type="button"
                              className="luka-btn sm"
                              onClick={() => addForegroundCardLayer(it.front_image_url!, it.sku_id)}
                            >
                              + 叠上封面
                            </button>
                          ) : (
                            <span style={{ fontSize: 11, color: '#737373' }}>—</span>
                          )}
                        </td>
                        <td>
                          {canWrite && (
                            <button
                              type="button"
                              className="luka-btn sm danger-ghost"
                              onClick={() => setPoolItems((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              移除
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="luka-actions-row" style={{ marginTop: 14 }}>
              {canWrite && (
                <button type="button" className="luka-btn primary" disabled={busy} onClick={() => void saveDraft()}>
                  {busy ? '处理中...' : isCreating ? '保存新草稿' : '保存草稿改动'}
                </button>
              )}
              {canWrite && selectedPack && (
                <button type="button" className="luka-btn" disabled={busy} onClick={() => void runPreviewCompile()}>
                  预演 1e8 票表与 5.5% 毛利
                </button>
              )}
              {canPublish && selectedPack && selectedPack.latest_version_no === 0 && (
                <button
                  type="button"
                  className="luka-btn primary"
                  disabled={busy}
                  onClick={() => void publishOrRelist(false)}
                >
                  原子校验并发布上架 (v1)
                </button>
              )}
              {canPublish && selectedPack && selectedPack.latest_version_no > 0 && (
                <button
                  type="button"
                  className="luka-btn primary"
                  disabled={busy}
                  onClick={() => void publishOrRelist(true)}
                >
                  修订重验并重新上架 (v{selectedPack.latest_version_no + 1})
                </button>
              )}
            </div>
          </section>

          {/* Preview Compile Output */}
          {compileResult && (
            <section className="luka-card">
              <div className="luka-card-head">
                <h2 className="luka-card-title">
                  预演编译结果（拟生成 v{compileResult.version_no}）
                </h2>
                <span className={`l-badge ${compileResult.eligible ? 'green' : 'red'}`}>
                  {compileResult.eligible ? 'PASS · 满足 >= 5.5% 净毛利与库存门禁' : 'BLOCKED · 发布将被拦截'}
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
                          <th>反推建议售价 (S2.6)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {compileResult.site_proofs.map((sp) => {
                          const spDec = sites.find((s) => s.site_code === sp.site_code)?.display_decimals ?? decimals;
                          const marginOk = sp.actual_net_margin_permille >= sp.required_margin_permille;
                          return (
                            <tr key={sp.site_code}>
                              <td><strong>{sp.site_code}</strong> ({sp.currency})</td>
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
                                    <strong>{sp.currency} {formatMinor(sp.suggested_price_minor, spDec)}</strong>
                                    {canWrite && sp.site_code === activeSite && (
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
                              <td><span className="l-badge blue">{it.tier_code}</span></td>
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
                  editable={canWrite}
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
                  disabled={!canWrite}
                />
                <span>封面叠印标题</span>
              </label>
              {canWrite && coverLayers.length > 0 && (
                <button
                  type="button"
                  className="luka-btn sm danger-ghost"
                  onClick={() => setCoverLayers([])}
                >
                  清空前景卡层 ({coverLayers.length}/3)
                </button>
              )}
            </div>

            {canWrite && (
              <div style={{ display: 'grid', gap: 8 }}>
                <label className="luka-btn" style={{ cursor: 'pointer', width: 'fit-content' }}>
                  上传自定义封面（CUSTOM_MEDIA）
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleCustomCoverUpload(e)}
                  />
                </label>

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

      {/* S2.4 Unpublish / Emergency Halt Modal */}
      <PackUnpublishModal
        open={unpublishOpen}
        pack={selectedPack}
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

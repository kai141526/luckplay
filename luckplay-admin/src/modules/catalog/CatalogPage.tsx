import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  adminFetch,
  adminUploadMedia,
  hasPerm,
  type CatalogIP,
  type CatalogSKU,
  type Operator,
  type Site,
  type SKUType,
} from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { HelpTip } from '../../shared/HelpTip';
import { MediaUploadField } from '../../shared/MediaUploadField';
import { GRADING_AGENCIES, SlabCardView, getAllowedLabels } from '../../shared/renderKit';
import {
  formatMicroToInput,
  formatMicroUSD,
  formatMinorMoney,
  formatMinorToInput,
  parseMajorToMinor,
  parseUSDToMicro,
} from '../../shared/moneyUnits';
import type { SKUPriceHistoryDTO } from '../ops/jobOpsApi';

type CatalogTab = 'skus' | 'editor' | 'ips';

const SKU_TYPES: {
  value: SKUType;
  shortCode: string;
  label: string;
  ship: 'SLOT_BOX' | 'PER_PIECE';
  shipLabel: string;
  slots: number;
}[] = [
  { value: 'GRADED_CARD', shortCode: 'GRD', label: '评级卡（5 槽 / 按箱）', ship: 'SLOT_BOX', shipLabel: '按箱计槽', slots: 5 },
  { value: 'RAW_CARD', shortCode: 'RAW', label: '指定裸卡（1 槽 / 按箱）', ship: 'SLOT_BOX', shipLabel: '按箱计槽', slots: 1 },
  { value: 'STANDARD_CARD', shortCode: 'STD', label: '随机散卡标品（1 槽 / 按箱）', ship: 'SLOT_BOX', shipLabel: '按箱计槽', slots: 1 },
  { value: 'SEALED_PACK', shortCode: 'PCK', label: '原封散包（5 槽 / 按箱）', ship: 'SLOT_BOX', shipLabel: '按箱计槽', slots: 5 },
  { value: 'SEALED_BOX', shortCode: 'BOX', label: '原封盒（按件计费）', ship: 'PER_PIECE', shipLabel: '按件计费', slots: 0 },
  { value: 'SEALED_CASE', shortCode: 'CAS', label: '原封整箱（按件计费）', ship: 'PER_PIECE', shipLabel: '按件计费', slots: 0 },
];

const PRINT_LANG_OPTIONS = [
  { value: 'JP', label: 'JP · 日文版' },
  { value: 'EN', label: 'EN · 英文版' },
  { value: 'TH', label: 'TH · 泰文版' },
  { value: 'ZH-CN', label: 'ZH-CN · 简体中文版' },
  { value: 'ZH-TW', label: 'ZH-TW · 繁体中文版' },
  { value: 'KO', label: 'KO · 韩文版' },
  { value: 'OTHER', label: 'OTHER · 其他语言' },
];

const CONDITION_OPTIONS = [
  { value: 'MINT', label: 'MINT · 完美品相' },
  { value: 'NM', label: 'NM · 近全新（默认）' },
  { value: 'LP', label: 'LP · 轻微把玩' },
  { value: 'MP', label: 'MP · 中等磨损' },
  { value: 'HP', label: 'HP · 明显瑕疵' },
  { value: 'SEALED', label: 'SEALED · 原封未拆' },
];

const GRADE_SCORE_OPTIONS = ['10', '9.5', '9', '8.5', '8', '7.5', '7', '6', '5'];

function genSkuSuffix(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function sanitizeCodeToken(raw: string, maxLen: number): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, maxLen);
}

function buildAutoSkuCode(params: {
  ipCode: string;
  skuType: SKUType;
  setCode: string;
  cardNo: string;
  printLang: string;
  gradeEntity: string;
  gradeScoreText: string;
  suffix: string;
}): string {
  const typeMeta = SKU_TYPES.find((t) => t.value === params.skuType);
  const parts: string[] = ['SKU'];
  parts.push(sanitizeCodeToken(params.ipCode || 'GEN', 8) || 'GEN');
  const setTok = sanitizeCodeToken(params.setCode, 8);
  const cardTok = sanitizeCodeToken(params.cardNo.split('/')[0] ?? '', 6);
  if (setTok) {
    parts.push(setTok);
  } else {
    parts.push(typeMeta?.shortCode ?? 'ITEM');
  }
  if (cardTok) {
    parts.push(cardTok);
  }
  const langTok = sanitizeCodeToken(params.printLang || 'JP', 5);
  if (langTok) parts.push(langTok);
  if (params.skuType === 'GRADED_CARD') {
    const gAgency = sanitizeCodeToken(params.gradeEntity || 'PSA', 5);
    const gScore = params.gradeScoreText.trim() === '10+' ? '10P' : sanitizeCodeToken(params.gradeScoreText || '10', 4);
    parts.push(`${gAgency}${gScore}`);
  } else if (setTok) {
    parts.push(typeMeta?.shortCode ?? 'ITEM');
  }
  parts.push(sanitizeCodeToken(params.suffix, 6) || '0001');
  return parts.join('-').slice(0, 64);
}

function scoreIntToDisplay(score: number | null | undefined): string {
  if (!score) return '';
  if (score === 105) return '10+';
  return score % 10 === 0 ? String(score / 10) : (score / 10).toFixed(1);
}

function scoreDisplayToInt(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (s === '10+') return 105;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 1 || n > 10) return null;
  return Math.round(n * 10);
}

interface CatalogPageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function CatalogPage({ operator, perms, sites, activeSite }: CatalogPageProps) {
  const { confirm, notify } = useAdminFeedback();
  const canEditIP = hasPerm(operator, perms, 'catalog:ip:write');
  const canEditSKU = hasPerm(operator, perms, 'catalog:sku:write');
  const canApprovePrice = hasPerm(operator, perms, 'catalog:price:write');
  const currentSite = sites.find((s) => s.site_code === activeSite) ?? null;

  const [tab, setTab] = useState<CatalogTab>('skus');
  const [ips, setIps] = useState<CatalogIP[]>([]);
  const [skus, setSkus] = useState<CatalogSKU[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // List filters
  const [filterIP, setFilterIP] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterAgency, setFilterAgency] = useState('');
  const [filterKeyword, setFilterKeyword] = useState('');

  // Quick price approval modal state (human-readable major/USD inputs + external oracle reference)
  const [pricingTarget, setPricingTarget] = useState<CatalogSKU | null>(null);
  const [priceMajorInput, setPriceMajorInput] = useState('');
  const [priceUsdInput, setPriceUsdInput] = useState('');
  const [pricingSubmitting, setPricingSubmitting] = useState(false);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [validUntilLocal, setValidUntilLocal] = useState('2027-12-31 23:59:59');
  const [oracleRefLoading, setOracleRefLoading] = useState(false);
  const [oracleRef, setOracleRef] = useState<{
    microUsd: number;
    source: string;
    observedAt: string;
    status: string;
    fxRateMicro: number;
  } | null>(null);

  // IP form state
  const [editingIPId, setEditingIPId] = useState('');
  const [ipCode, setIpCode] = useState('');
  const [ipNameEN, setIpNameEN] = useState('');
  const [ipNameZH, setIpNameZH] = useState('');
  const [ipIconKey, setIpIconKey] = useState('');
  const [ipIconPreview, setIpIconPreview] = useState('');
  const [ipBackKey, setIpBackKey] = useState('');
  const [ipBackPreview, setIpBackPreview] = useState('');
  const [ipSortOrder, setIpSortOrder] = useState('10');
  const [ipFieldErrors, setIpFieldErrors] = useState<Record<string, string>>({});

  // SKU editor state
  const [editingSKU, setEditingSKU] = useState<CatalogSKU | null>(null);
  const [autoSkuCode, setAutoSkuCode] = useState(true);
  const [skuSuffix, setSkuSuffix] = useState(() => genSkuSuffix());
  const [skuCode, setSkuCode] = useState('');
  const [skuIPId, setSkuIPId] = useState('');
  const [skuType, setSkuType] = useState<SKUType>('GRADED_CARD');
  const [deliveryMode, setDeliveryMode] = useState<'FIXED' | 'RANDOM'>('FIXED');
  const [printLang, setPrintLang] = useState('JP');
  const [displayName, setDisplayName] = useState('');
  const [setCode, setSetCode] = useState('');
  const [cardNo, setCardNo] = useState('');
  const [yearAttr, setYearAttr] = useState('2024');
  const [printingAttr, setPrintingAttr] = useState('');
  const [internalCondition, setInternalCondition] = useState('NM');
  const [renderMode, setRenderMode] = useState<'AUTO_SLAB' | 'DIRECT_PHOTO'>('AUTO_SLAB');
  const [gradeEntity, setGradeEntity] = useState('PSA');
  const [gradeScoreText, setGradeScoreText] = useState('10');
  const [gradeLabel, setGradeLabel] = useState('Standard');
  const [baseFMVMicroUSD, setBaseFMVMicroUSD] = useState('0');
  const [frontKey, setFrontKey] = useState('');
  const [frontPreview, setFrontPreview] = useState('');
  const [backKey, setBackKey] = useState('');
  const [backPreview, setBackPreview] = useState('');
  const [uploadingSide, setUploadingSide] = useState<'FRONT' | 'BACK' | 'IP_ICON' | 'IP_BACK' | null>(null);
  const [duplicates, setDuplicates] = useState<CatalogSKU[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const selectedIP = useMemo(() => ips.find((x) => x.id === skuIPId) ?? null, [ips, skuIPId]);

  const allowedLabels = useMemo(
    () => (skuType === 'GRADED_CARD' ? getAllowedLabels(gradeEntity, gradeScoreText) : []),
    [skuType, gradeEntity, gradeScoreText],
  );

  const scoreOptions = useMemo(() => {
    const base = gradeEntity === 'ARS' ? ['10+', ...GRADE_SCORE_OPTIONS] : GRADE_SCORE_OPTIONS;
    if (gradeScoreText && !base.includes(gradeScoreText)) {
      return [gradeScoreText, ...base];
    }
    return base;
  }, [gradeEntity, gradeScoreText]);

  const langOptions = useMemo(() => {
    if (printLang && !PRINT_LANG_OPTIONS.some((o) => o.value === printLang)) {
      return [{ value: printLang, label: `${printLang} · 历史语言` }, ...PRINT_LANG_OPTIONS];
    }
    return PRINT_LANG_OPTIONS;
  }, [printLang]);

  const conditionOptions = useMemo(() => {
    if (internalCondition && !CONDITION_OPTIONS.some((o) => o.value === internalCondition)) {
      return [{ value: internalCondition, label: `${internalCondition} · 历史品相` }, ...CONDITION_OPTIONS];
    }
    return CONDITION_OPTIONS;
  }, [internalCondition]);

  // Auto-generate canonical unique SKU code when creating (unless operator opts into manual override)
  useEffect(() => {
    if (editingSKU || !autoSkuCode) return;
    const generated = buildAutoSkuCode({
      ipCode: selectedIP?.ip_code ?? ips[0]?.ip_code ?? 'GEN',
      skuType,
      setCode,
      cardNo,
      printLang,
      gradeEntity,
      gradeScoreText,
      suffix: skuSuffix,
    });
    setSkuCode(generated);
  }, [editingSKU, autoSkuCode, selectedIP, ips, skuType, setCode, cardNo, printLang, gradeEntity, gradeScoreText, skuSuffix]);

  useEffect(() => {
    if (skuType !== 'GRADED_CARD') {
      setRenderMode('DIRECT_PHOTO');
      return;
    }
    if (allowedLabels.length > 0 && !allowedLabels.includes(gradeLabel)) {
      setGradeLabel(allowedLabels[0]);
    }
  }, [skuType, allowedLabels, gradeLabel]);

  async function loadIPs() {
    try {
      const res = await adminFetch<{ items: CatalogIP[] }>('/api/v1/admin/ips');
      const items = res.items ?? [];
      setIps(items);
      if (items.length > 0 && !skuIPId) {
        setSkuIPId(items[0].id);
      }
    } catch {
      setIps([]);
    }
  }

  async function loadSKUs(cursor = '') {
    if (!activeSite) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ site_code: activeSite, limit: '20' });
      if (filterIP) params.set('ip_code', filterIP);
      if (filterType) params.set('sku_type', filterType);
      if (filterAgency) params.set('grade_entity', filterAgency);
      if (filterKeyword.trim()) params.set('keyword', filterKeyword.trim());
      if (cursor) params.set('cursor', cursor);
      const res = await adminFetch<{ items: CatalogSKU[]; next_cursor: string }>(`/api/v1/admin/skus?${params.toString()}`);
      if (cursor) {
        setSkus((prev) => [...prev, ...(res.items ?? [])]);
      } else {
        setSkus(res.items ?? []);
      }
      setNextCursor(res.next_cursor ?? '');
    } catch (err) {
      const msg = `加载商品库失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setToast(null);
    setPricingTarget(null);
    setDuplicates([]);
    void loadIPs();
    void loadSKUs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSite]);

  function openNewSKU() {
    setEditingSKU(null);
    setAutoSkuCode(true);
    setSkuSuffix(genSkuSuffix());
    setSkuIPId(ips[0]?.id ?? '');
    setSkuType('GRADED_CARD');
    setDeliveryMode('FIXED');
    setPrintLang('JP');
    setDisplayName('');
    setSetCode('');
    setCardNo('');
    setYearAttr('2024');
    setPrintingAttr('');
    setInternalCondition('NM');
    setRenderMode('AUTO_SLAB');
    setGradeEntity('PSA');
    setGradeScoreText('10');
    setGradeLabel('Standard');
    setBaseFMVMicroUSD('0');
    setFrontKey('');
    setFrontPreview('');
    setBackKey('');
    setBackPreview('');
    setDuplicates([]);
    setFieldErrors({});
    setToast(null);
    setTab('editor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openEditSKU(sku: CatalogSKU) {
    setEditingSKU(sku);
    setAutoSkuCode(false);
    setSkuCode(sku.sku_code);
    setSkuIPId(sku.ip_id);
    setSkuType(sku.sku_type);
    setDeliveryMode(sku.delivery_mode);
    setPrintLang(sku.print_lang || 'JP');
    setDisplayName(sku.display_name);
    setSetCode(sku.set_code ?? '');
    setCardNo(sku.card_no ?? '');
    setYearAttr(String(sku.attributes_json?.year ?? ''));
    setPrintingAttr(String(sku.attributes_json?.printing ?? ''));
    setInternalCondition(String(sku.attributes_json?.internal_condition ?? 'NM'));
    setRenderMode(sku.card_render_mode);
    setGradeEntity(sku.grade_entity ?? 'PSA');
    setGradeScoreText(scoreIntToDisplay(sku.grade_score) || '10');
    setGradeLabel(sku.grade_label ?? 'Standard');
    setBaseFMVMicroUSD(String(sku.base_fmv_micro_usd));
    setFrontKey(sku.front_image_key);
    setFrontPreview(sku.front_image_url);
    setBackKey(sku.back_image_key);
    setBackPreview(sku.back_image_url);
    setDuplicates([]);
    setFieldErrors({});
    setToast(null);
    setTab('editor');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleFileUpload(side: 'FRONT' | 'BACK' | 'IP_ICON' | 'IP_BACK', file: File) {
    if (!activeSite) return;
    setUploadingSide(side);
    setToast(null);
    try {
      const graderSuffix =
        skuType === 'GRADED_CARD' && gradeEntity.trim() ? `_${gradeEntity.trim().toUpperCase()}` : '';
      const bizTag =
        side === 'FRONT'
          ? `SKU_FRONT${graderSuffix}`
          : side === 'BACK'
            ? `SKU_BACK${graderSuffix}`
            : side === 'IP_ICON'
              ? 'IP_ICON'
              : 'IP_BACK';
      const rec = await adminUploadMedia(activeSite, bizTag, file, true);
      if (side === 'FRONT') {
        setFrontKey(rec.storage_key);
        setFrontPreview(rec.preview_url);
        setFieldErrors((prev) => ({ ...prev, frontKey: '' }));
      } else if (side === 'BACK') {
        setBackKey(rec.storage_key);
        setBackPreview(rec.preview_url);
      } else if (side === 'IP_ICON') {
        setIpIconKey(rec.storage_key);
        setIpIconPreview(rec.preview_url);
      } else {
        setIpBackKey(rec.storage_key);
        setIpBackPreview(rec.preview_url);
      }
      notify('ok', '图片已上传，提交保存后将自动正式生效');
    } catch (err) {
      const msg = `图片上传失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setUploadingSide(null);
    }
  }

  async function checkDuplicates() {
    if (!activeSite) return;
    const ipObj = ips.find((x) => x.id === skuIPId);
    const params = new URLSearchParams({ site_code: activeSite, sku_type: skuType });
    if (ipObj) params.set('ip_code', ipObj.ip_code);
    if (setCode.trim()) params.set('set_code', setCode.trim());
    if (cardNo.trim()) params.set('card_no', cardNo.trim());
    if (skuType === 'GRADED_CARD') {
      params.set('grade_entity', gradeEntity);
      const sc = scoreDisplayToInt(gradeScoreText);
      if (sc) params.set('grade_score', String(sc));
      if (gradeLabel) params.set('grade_label', gradeLabel);
    }
    if (editingSKU) params.set('exclude_id', editingSKU.id);
    try {
      const res = await adminFetch<{ items: CatalogSKU[] }>(`/api/v1/admin/skus/duplicates?${params.toString()}`);
      setDuplicates(res.items ?? []);
      const msg =
        (res.items?.length ?? 0) > 0
          ? `查到 ${res.items.length} 条相似商品，请核对避免重复建品`
          : '未发现重复商品，可放心建档';
      setToast({ kind: 'ok', text: msg });
      notify((res.items?.length ?? 0) > 0 ? 'warn' : 'ok', msg);
    } catch (err) {
      const msg = `查重失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    }
  }

  function validateSKUForm(): Record<string, string> {
    const errs: Record<string, string> = {};
    if (!skuIPId) errs.skuIPId = '请先选择所属 IP（若列表为空请先到「IP 字典管理」新增）';
    if (!skuCode.trim()) errs.skuCode = 'SKU 编码不能为空';
    if (skuCode.trim().length > 64) errs.skuCode = 'SKU 编码长度不能超过 64 位';
    if (!displayName.trim()) errs.displayName = '请填写商品规范名称';
    if (!printLang.trim()) errs.printLang = '请选择印刷语言';
    if (skuType === 'GRADED_CARD') {
      const sc = scoreDisplayToInt(gradeScoreText);
      if (!sc) errs.gradeScoreText = '请选择有效的评级分数（1 ~ 10 或 ARS 10+）';
    }
    return errs;
  }

  async function handleSaveSKU(e: FormEvent) {
    e.preventDefault();
    if (!canEditSKU || !activeSite || saving) return;
    setToast(null);

    const errs = validateSKUForm();
    setFieldErrors(errs);
    const firstErrKey = Object.keys(errs)[0];
    if (firstErrKey) {
      const msg = `请检查必填项：${errs[firstErrKey]}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
      const el = document.querySelector(`[data-field="${firstErrKey}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
      }
      return;
    }

    const ok = await confirm({
      title: editingSKU ? '确认保存商品修改' : '确认新建商品 SKU',
      message: editingSKU
        ? `确定保存商品「${displayName.trim()}」（${skuCode.trim().toUpperCase()}）的修改吗？`
        : `确定创建新商品「${displayName.trim()}」（编码：${skuCode.trim().toUpperCase()}）吗？`,
      detail: '新建商品建档后库存默认为 0，后续需前往「主仓与库位 WMS」办理入库后再装入卡包。',
      confirmText: editingSKU ? '确认保存' : '确认创建',
    });
    if (!ok) return;

    setSaving(true);
    try {
      const shipMeta = SKU_TYPES.find((x) => x.value === skuType)!;
      const gradeScoreInt = skuType === 'GRADED_CARD' ? scoreDisplayToInt(gradeScoreText) : null;
      const payload = {
        sku_code: skuCode.trim().toUpperCase(),
        owner_site_code: activeSite,
        ip_id: skuIPId,
        sku_type: skuType,
        delivery_mode: deliveryMode,
        print_lang: printLang.trim().toUpperCase(),
        display_name: displayName.trim(),
        display_name_i18n: { en: displayName.trim() },
        front_image_url: frontKey,
        back_image_url: backKey,
        card_render_mode: skuType === 'GRADED_CARD' ? renderMode : 'DIRECT_PHOTO',
        set_code: setCode.trim() || null,
        card_no: cardNo.trim() || null,
        grade_entity: skuType === 'GRADED_CARD' ? gradeEntity : null,
        grade_score: gradeScoreInt,
        grade_label: skuType === 'GRADED_CARD' ? gradeLabel || null : null,
        base_fmv_micro_usd: Number(baseFMVMicroUSD || '0'),
        shipping_billing_mode: shipMeta.ship,
        slot_units: shipMeta.slots,
        attributes_json: {
          year: yearAttr.trim(),
          printing: printingAttr.trim(),
          internal_condition: internalCondition.trim(),
        },
        expected_revision: editingSKU?.revision ?? 0,
      };
      if (editingSKU) {
        const updated = await adminFetch<CatalogSKU>(`/api/v1/admin/skus/${editingSKU.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        const msg = `商品 ${updated.sku_code} 已保存更新（版本 v${updated.revision}）`;
        setToast({ kind: 'ok', text: msg });
        notify('ok', msg);
      } else {
        const created = await adminFetch<CatalogSKU>('/api/v1/admin/skus', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const msg = `商品 ${created.sku_code} 创建成功（初始库存为 0，可前往主仓 WMS 办理入库）`;
        setToast({ kind: 'ok', text: msg });
        notify('ok', msg);
      }
      await loadSKUs();
      setTab('skus');
    } catch (err) {
      const msg = `保存商品失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveIP(e: FormEvent) {
    e.preventDefault();
    if (!canEditIP || saving) return;
    setToast(null);
    const errs: Record<string, string> = {};
    if (!ipCode.trim()) errs.ipCode = '请填写 IP 编码（如 PKM / OP）';
    if (!ipNameEN.trim()) errs.ipNameEN = '请填写英文规范名';
    setIpFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      const first = Object.values(errs)[0];
      setToast({ kind: 'err', text: first });
      notify('err', first);
      return;
    }

    const ok = await confirm({
      title: editingIPId ? '确认更新 IP' : '确认创建新 IP',
      message: `确定${editingIPId ? '更新' : '创建'}商品 IP「${ipCode.trim().toUpperCase()} · ${ipNameEN.trim()}」吗？`,
    });
    if (!ok) return;

    setSaving(true);
    try {
      const payload = {
        ip_code: ipCode.trim().toUpperCase(),
        name_en: ipNameEN.trim(),
        name_i18n: { en: ipNameEN.trim(), 'zh-Hans': ipNameZH.trim() || ipNameEN.trim() },
        icon_url: ipIconKey,
        default_back_image_url: ipBackKey,
        owner_site_code: activeSite || 'GLOBAL',
        sort_order: Number(ipSortOrder || '100'),
        is_active: true,
      };
      if (editingIPId) {
        await adminFetch<CatalogIP>(`/api/v1/admin/ips/${editingIPId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('ok', `IP ${payload.ip_code} 更新成功`);
        setToast({ kind: 'ok', text: `IP ${payload.ip_code} 更新成功` });
      } else {
        await adminFetch<CatalogIP>('/api/v1/admin/ips', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('ok', `IP ${payload.ip_code} 创建成功`);
        setToast({ kind: 'ok', text: `IP ${payload.ip_code} 创建成功` });
      }
      setEditingIPId('');
      setIpCode('');
      setIpNameEN('');
      setIpNameZH('');
      setIpIconKey('');
      setIpIconPreview('');
      setIpBackKey('');
      setIpBackPreview('');
      setIpFieldErrors({});
      await loadIPs();
    } catch (err) {
      const msg = `保存 IP 失败：${err instanceof Error ? err.message : String(err)}`;
      setToast({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSaving(false);
    }
  }

  async function openPricingModal(s: CatalogSKU) {
    setPricingTarget(s);
    setPricingError(null);
    setOracleRef(null);
    setPriceMajorInput(
      formatMinorToInput(
        s.site_price?.approved_fmv_minor ?? 350000,
        currentSite?.display_decimals ?? 2,
      ),
    );
    setPriceUsdInput(formatMicroToInput(s.site_price?.approved_fmv_micro_usd ?? 100_000_000, 2));

    setOracleRefLoading(true);
    try {
      const [histRes, fxRes] = await Promise.allSettled([
        adminFetch<SKUPriceHistoryDTO>(
          `/api/v1/admin/oracle/skus/${encodeURIComponent(s.id)}/history?days=30&page=1&page_size=5`,
        ),
        activeSite
          ? adminFetch<{ active?: { sell_rate_micro?: number; buy_rate_micro?: number } | null }>(
              `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/fx-rates`,
            )
          : Promise.resolve(null),
      ]);
      const fxMicro =
        fxRes.status === 'fulfilled'
          ? fxRes.value?.active?.sell_rate_micro || fxRes.value?.active?.buy_rate_micro || 0
          : 0;
      if (histRes.status === 'fulfilled' && histRes.value) {
        const latestLog = histRes.value.logs?.items?.find((it) => it.normalized_micro_usd > 0) ?? null;
        const latestDay = [...(histRes.value.daily_series ?? [])]
          .reverse()
          .find((d) => (d.resolved_micro_usd ?? 0) > 0);
        if (latestLog) {
          setOracleRef({
            microUsd: latestLog.normalized_micro_usd,
            source: latestLog.source_code,
            observedAt: latestLog.observed_at,
            status: latestLog.adjudication_status,
            fxRateMicro: fxMicro,
          });
        } else if (latestDay && latestDay.resolved_micro_usd) {
          setOracleRef({
            microUsd: latestDay.resolved_micro_usd,
            source: latestDay.resolved_source || 'ORACLE',
            observedAt: latestDay.day,
            status: 'RESOLVED',
            fxRateMicro: fxMicro,
          });
        }
      }
    } finally {
      setOracleRefLoading(false);
    }
  }

  function applyOracleRefToInputs() {
    if (!oracleRef) return;
    const dec = currentSite?.display_decimals ?? 2;
    setPriceUsdInput(formatMicroToInput(oracleRef.microUsd, 2));
    if (oracleRef.fxRateMicro > 0) {
      const localMajor = (oracleRef.microUsd / 1_000_000) * (oracleRef.fxRateMicro / 1_000_000);
      setPriceMajorInput(localMajor.toFixed(dec));
    }
    notify('ok', '已填入最新外部行情参考价，请核对后点击「确认保存核价」');
  }

  async function handleApprovePrice(e: FormEvent) {
    e.preventDefault();
    if (!canApprovePrice || !pricingTarget || !activeSite || pricingSubmitting) return;
    setPricingError(null);
    const dec = currentSite?.display_decimals ?? 2;
    const cur = currentSite?.currency ?? 'THB';
    const localParsed = parseMajorToMinor(priceMajorInput, dec, { allowZero: false, label: `核准本币价 (${cur})` });
    if (!localParsed.ok) {
      setPricingError(localParsed.error);
      notify('err', localParsed.error);
      return;
    }
    const usdParsed = parseUSDToMicro(priceUsdInput, { allowZero: false, label: '基准美元价 (USD)' });
    if (!usdParsed.ok) {
      setPricingError(usdParsed.error);
      notify('err', usdParsed.error);
      return;
    }
    if (!validUntilLocal.trim()) {
      const msg = '请填写核价有效期截止时间';
      setPricingError(msg);
      notify('err', msg);
      return;
    }
    const ok = await confirm({
      title: '确认保存站点核价',
      message: `确定保存商品 ${pricingTarget.sku_code} 在 ${activeSite} 站的核准价格吗？`,
      detail: `核准本币价：${currentSite?.display_symbol ?? ''}${priceMajorInput} ${cur} ｜ 基准美元价：$${priceUsdInput} USD`,
      confirmText: '确认核价',
    });
    if (!ok) return;

    setPricingSubmitting(true);
    try {
      await adminFetch(`/api/v1/admin/skus/${pricingTarget.id}/prices`, {
        method: 'POST',
        body: JSON.stringify({
          site_code: activeSite,
          approved_fmv_minor: localParsed.value,
          approved_fmv_micro_usd: usdParsed.value,
          valid_until_local: validUntilLocal.trim(),
        }),
      });
      const msg = `商品 ${pricingTarget.sku_code} 在 ${activeSite} 站的核价已生效（核价不等于自动上架）`;
      setToast({ kind: 'ok', text: msg });
      notify('ok', msg);
      setPricingTarget(null);
      await loadSKUs();
    } catch (err) {
      const msg = `核价失败：${err instanceof Error ? err.message : String(err)}`;
      setPricingError(msg);
      notify('err', msg);
    } finally {
      setPricingSubmitting(false);
    }
  }

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  const shipMeta = SKU_TYPES.find((x) => x.value === skuType)!;

  return (
    <div>
      {tab === 'editor' && (
        <div className="luka-subpage-bar">
          <div className="luka-subpage-bar-left">
            <button
              type="button"
              className="luka-back-btn"
              onClick={() => {
                setTab('skus');
                setFieldErrors({});
                setToast(null);
              }}
            >
              ← 返回上一级（商品列表）
            </button>
            <span className="luka-subpage-title">
              {editingSKU ? `编辑商品 SKU：${editingSKU.sku_code}` : '新建商品 SKU 与实时套壳预览'}
            </span>
          </div>
          <span className="l-badge blue">带红色 * 号为必填项</span>
        </div>
      )}

      <div className="luka-page-head">
        <div>
          <h1>商品库与评级卡（{activeSite}）</h1>
          <p>
            统一维护商品 IP 字典、6 类商品建档防重、评级卡实时套壳预览与站点人工核价；商品图片自动脱敏保护隐私。
          </p>
        </div>
        {canEditSKU && tab !== 'editor' && (
          <button type="button" className="luka-btn primary" onClick={openNewSKU}>
            + 新建商品 SKU
          </button>
        )}
      </div>

      {tab !== 'editor' && (
        <div className="luka-tab-bar" role="tablist">
          <button type="button" className={`luka-tab-btn${tab === 'skus' ? ' active' : ''}`} onClick={() => setTab('skus')}>
            SKU 商品库列表（{skus.length}）
          </button>
          <button type="button" className={`luka-tab-btn${tab === 'ips' ? ' active' : ''}`} onClick={() => setTab('ips')}>
            IP 字典管理（{ips.length}）
          </button>
        </div>
      )}

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {tab === 'skus' && (
        <>
          <section className="luka-card">
            <div className="luka-form-grid luka-form-grid-4 luka-form-align-end">
              <label>
                <span>IP 筛选</span>
                <select className="luka-select" value={filterIP} onChange={(e) => setFilterIP(e.target.value)}>
                  <option value="">全部 IP</option>
                  {ips.map((ip) => (
                    <option key={ip.id} value={ip.ip_code}>
                      {ip.ip_code} · {ip.name_en}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>商品类型</span>
                <select className="luka-select" value={filterType} onChange={(e) => setFilterType(e.target.value)}>
                  <option value="">全部类型</option>
                  {SKU_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>评级机构</span>
                <select className="luka-select" value={filterAgency} onChange={(e) => setFilterAgency(e.target.value)}>
                  <option value="">全部</option>
                  {GRADING_AGENCIES.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>编码 / 名称搜索</span>
                <div className="luka-actions-row">
                  <input
                    className="luka-input"
                    style={{ flex: 1 }}
                    value={filterKeyword}
                    onChange={(e) => setFilterKeyword(e.target.value)}
                    placeholder="SKU 编码或卡名"
                  />
                  <button type="button" className="luka-btn primary" onClick={() => void loadSKUs()}>
                    筛选
                  </button>
                </div>
              </label>
            </div>
          </section>

          <section className="luka-card">
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>SKU 编码 / 名称</th>
                    <th>IP / 类型</th>
                    <th>评级 / 渲染</th>
                    <th>运费计量</th>
                    <th>站点核价 ({activeSite})</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {skus.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="luka-empty">
                        {loading ? '正在查询商品库...' : '当前站点暂无商品，请先在「IP 字典管理」建好 IP 后点击右上角「+ 新建商品 SKU」。'}
                      </td>
                    </tr>
                  ) : (
                    skus.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {s.front_image_url ? (
                              <img
                                src={s.front_image_url}
                                alt={s.display_name}
                                style={{ width: 34, height: 48, objectFit: 'cover', borderRadius: 4, border: '1px solid #E5E5E5' }}
                              />
                            ) : (
                              <div
                                style={{
                                  width: 34,
                                  height: 48,
                                  borderRadius: 4,
                                  background: '#F3F4F6',
                                  fontSize: 10,
                                  color: '#737373',
                                  display: 'grid',
                                  placeItems: 'center',
                                }}
                              >
                                无图
                              </div>
                            )}
                            <div>
                              <div className="luka-mono" style={{ fontWeight: 700, fontSize: 12 }}>
                                {s.sku_code}
                              </div>
                              <div>{s.display_name}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="l-badge blue">{s.ip_code}</span>{' '}
                          <span className="l-badge gray">{s.sku_type}</span>
                        </td>
                        <td>
                          {s.grade_entity ? (
                            <span>
                              <strong>
                                {s.grade_entity} {scoreIntToDisplay(s.grade_score)}
                              </strong>{' '}
                              {s.grade_label ?? ''}
                              <div className="luka-field-hint">
                                {s.card_render_mode === 'AUTO_SLAB' ? '自动套壳渲染' : '原图直出'}
                              </div>
                            </span>
                          ) : (
                            <span className="luka-field-hint">原图直出</span>
                          )}
                        </td>
                        <td className="luka-num-nowrap">
                          {s.shipping_billing_mode === 'SLOT_BOX' ? `按箱计槽 · ${s.slot_units} 槽` : '按件计费'}
                        </td>
                        <td>
                          <span className={`l-badge ${s.effective_pricing_status === 'APPROVED' ? 'green' : 'amber'}`}>
                            {s.effective_pricing_status === 'APPROVED' ? '已核价' : '待核价'}
                          </span>
                          {s.site_price && (
                            <div className="luka-field-hint luka-mono">
                              {formatMinorMoney(
                                s.site_price.approved_fmv_minor,
                                currentSite?.display_decimals ?? 2,
                                currentSite?.display_symbol ?? '',
                                s.site_price.currency,
                              )}{' '}
                              · v{s.site_price.valuation_version}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="luka-actions-row">
                            {canEditSKU && (
                              <button type="button" className="luka-btn sm" onClick={() => openEditSKU(s)}>
                                编辑
                              </button>
                            )}
                            {canApprovePrice && (
                              <button
                                type="button"
                                className="luka-btn sm primary"
                                onClick={() => void openPricingModal(s)}
                              >
                                核价
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {nextCursor && (
              <div style={{ marginTop: 12 }}>
                <button type="button" className="luka-btn" onClick={() => void loadSKUs(nextCursor)} disabled={loading}>
                  加载下一页
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'editor' && (
        <div className="luka-split-2">
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">
                {editingSKU ? `编辑商品资料（版本 v${editingSKU.revision}）` : '填写商品基本资料'}
              </h2>
              <button type="button" className="luka-btn sm" onClick={() => void checkDuplicates()}>
                相似商品防重检查
              </button>
            </div>

            {duplicates.length > 0 && (
              <div className="luka-toast is-info" style={{ position: 'static', boxShadow: 'none' }}>
                发现 {duplicates.length} 条相似商品：{duplicates.map((d) => `${d.sku_code} (${d.display_name})`).join(' / ')}
              </div>
            )}

            <form onSubmit={handleSaveSKU} noValidate className="luka-form-grid luka-form-grid-2">
              <label className="luka-span-full">
                <span className="luka-label-row" style={{ justifyContent: 'space-between', width: '100%' }}>
                  <span className="luka-label-row">
                    <span>SKU 唯一编码</span>
                    <span className="luka-req">*</span>
                    <HelpTip text="系统会根据所选 IP、系列编号、卡号、印刷语言、评级与随机短码自动拼接全局唯一编码，避免人工输乱；如确有历史编码需求可勾选右侧「手动微调」。" />
                  </span>
                  {!editingSKU && (
                    <span className="luka-actions-row" style={{ gap: 10 }}>
                      <button
                        type="button"
                        className="luka-btn sm"
                        onClick={() => {
                          setAutoSkuCode(true);
                          setSkuSuffix(genSkuSuffix());
                        }}
                      >
                        换随机后缀
                      </button>
                      <label className="luka-check-row" style={{ minHeight: 24, fontSize: 12, fontWeight: 500 }}>
                        <input
                          type="checkbox"
                          checked={!autoSkuCode}
                          onChange={(e) => setAutoSkuCode(!e.target.checked)}
                        />
                        <span>手动微调</span>
                      </label>
                    </span>
                  )}
                </span>
                <input
                  data-field="skuCode"
                  className={`luka-input luka-mono${fieldErrors.skuCode ? ' is-invalid' : ''}`}
                  value={skuCode}
                  readOnly={!editingSKU && autoSkuCode}
                  style={!editingSKU && autoSkuCode ? { background: '#F8FAFC', color: '#0F172A', fontWeight: 700 } : undefined}
                  onChange={(e) => {
                    setSkuCode(e.target.value);
                    if (fieldErrors.skuCode) setFieldErrors((p) => ({ ...p, skuCode: '' }));
                  }}
                  placeholder="自动生成，例如 SKU-PKM-SV4A-349-JP-PSA10-K8M2"
                  required
                />
                {fieldErrors.skuCode ? (
                  <span className="luka-field-err">{fieldErrors.skuCode}</span>
                ) : (
                  <span className="luka-field-hint">
                    {!editingSKU && autoSkuCode
                      ? '已开启自动拼接：随下方 IP / 系列 / 卡号 / 语言 / 评级实时联动生成唯一规范编码'
                      : '全局唯一编码（最多 64 位，仅建议包含大写字母、数字与短横线）'}
                  </span>
                )}
              </label>

              <label>
                <span className="luka-label-row">
                  <span>所属 IP</span>
                  <span className="luka-req">*</span>
                </span>
                <select
                  data-field="skuIPId"
                  className={`luka-select${fieldErrors.skuIPId ? ' is-invalid' : ''}`}
                  value={skuIPId}
                  onChange={(e) => {
                    setSkuIPId(e.target.value);
                    if (fieldErrors.skuIPId) setFieldErrors((p) => ({ ...p, skuIPId: '' }));
                  }}
                  required
                >
                  {ips.length === 0 && <option value="">请先在 IP 字典页新增 IP</option>}
                  {ips.map((ip) => (
                    <option key={ip.id} value={ip.id}>
                      {ip.ip_code} · {ip.name_en}
                    </option>
                  ))}
                </select>
                {fieldErrors.skuIPId && <span className="luka-field-err">{fieldErrors.skuIPId}</span>}
              </label>

              <label>
                <span className="luka-label-row">
                  <span>印刷语言</span>
                  <span className="luka-req">*</span>
                </span>
                <select
                  data-field="printLang"
                  className={`luka-select${fieldErrors.printLang ? ' is-invalid' : ''}`}
                  value={printLang}
                  onChange={(e) => setPrintLang(e.target.value)}
                  required
                >
                  {langOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="luka-label-row">
                  <span>商品类型</span>
                  <span className="luka-req">*</span>
                  <HelpTip text={`自动联动运费规则：当前类型匹配「${shipMeta.shipLabel} · ${shipMeta.slots} 槽」。`} />
                </span>
                <select className="luka-select" value={skuType} onChange={(e) => setSkuType(e.target.value as SKUType)}>
                  {SKU_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <span className="luka-field-hint">
                  自动匹配：{shipMeta.shipLabel} · {shipMeta.slots} 槽
                </span>
              </label>

              <label>
                <span className="luka-label-row">
                  <span>交付模式</span>
                  <span className="luka-req">*</span>
                  <HelpTip text="指定单品（FIXED）：抽中即对应明确具体卡片；随机标品（RANDOM）：同类散卡随机发一张。" />
                </span>
                <select
                  className="luka-select"
                  value={deliveryMode}
                  onChange={(e) => setDeliveryMode(e.target.value as 'FIXED' | 'RANDOM')}
                >
                  <option value="FIXED">指定单品（FIXED）</option>
                  <option value="RANDOM">同类随机标品（RANDOM）</option>
                </select>
              </label>

              <label className="luka-span-full">
                <span className="luka-label-row">
                  <span>商品规范名称（玩家端展示名）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  data-field="displayName"
                  className={`luka-input${fieldErrors.displayName ? ' is-invalid' : ''}`}
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    if (fieldErrors.displayName) setFieldErrors((p) => ({ ...p, displayName: '' }));
                  }}
                  placeholder="例如：Charizard ex SAR"
                  required
                />
                {fieldErrors.displayName && <span className="luka-field-err">{fieldErrors.displayName}</span>}
              </label>

              <label>
                <span>系列编号（选填）</span>
                <input className="luka-input" value={setCode} onChange={(e) => setSetCode(e.target.value)} placeholder="如 SV4a / OP05" />
              </label>
              <label>
                <span>卡面编号（选填）</span>
                <input className="luka-input" value={cardNo} onChange={(e) => setCardNo(e.target.value)} placeholder="如 349/190" />
              </label>
              <label>
                <span>发行年份（选填）</span>
                <input className="luka-input" value={yearAttr} onChange={(e) => setYearAttr(e.target.value)} placeholder="如 2024" />
              </label>
              <label>
                <span>印刷工艺（选填）</span>
                <input className="luka-input" value={printingAttr} onChange={(e) => setPrintingAttr(e.target.value)} placeholder="如 Alt Art / Holo" />
              </label>

              {skuType === 'GRADED_CARD' && (
                <>
                  <label>
                    <span className="luka-label-row">
                      <span>评级机构</span>
                      <span className="luka-req">*</span>
                    </span>
                    <select className="luka-select" value={gradeEntity} onChange={(e) => setGradeEntity(e.target.value)}>
                      {GRADING_AGENCIES.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="luka-label-row">
                      <span>评级分数</span>
                      <span className="luka-req">*</span>
                    </span>
                    <select
                      data-field="gradeScoreText"
                      className={`luka-select${fieldErrors.gradeScoreText ? ' is-invalid' : ''}`}
                      value={gradeScoreText}
                      onChange={(e) => {
                        setGradeScoreText(e.target.value);
                        if (fieldErrors.gradeScoreText) setFieldErrors((p) => ({ ...p, gradeScoreText: '' }));
                      }}
                      required
                    >
                      {scoreOptions.map((sc) => (
                        <option key={sc} value={sc}>
                          {sc}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.gradeScoreText && <span className="luka-field-err">{fieldErrors.gradeScoreText}</span>}
                  </label>
                  <label>
                    <span className="luka-label-row">
                      <span>评级标系</span>
                      <HelpTip text="根据所选评级机构与分数自动联动可选标系（如黑标、金标、标准标）。" />
                    </span>
                    <select className="luka-select" value={gradeLabel} onChange={(e) => setGradeLabel(e.target.value)}>
                      {allowedLabels.length === 0 && <option value="">标准灰标（默认）</option>}
                      {allowedLabels.map((lbl) => (
                        <option key={lbl} value={lbl}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="luka-label-row">
                      <span>展示渲染模式</span>
                      <HelpTip text="上传裸卡图请选「自动套评级壳」；若上传的图片本身已经带评级壳请选「原图直出」，避免双重套壳。" />
                    </span>
                    <select
                      className="luka-select"
                      value={renderMode}
                      onChange={(e) => setRenderMode(e.target.value as 'AUTO_SLAB' | 'DIRECT_PHOTO')}
                    >
                      <option value="AUTO_SLAB">自动套评级壳（上传裸卡图）</option>
                      <option value="DIRECT_PHOTO">原图直出（已带壳整图）</option>
                    </select>
                  </label>
                </>
              )}

              <label className="luka-span-full">
                <span className="luka-label-row">
                  <span>内部品相（仅后台可见）</span>
                  <HelpTip text="仅用于仓库质检与运营内部备注，不会向玩家展示。" />
                </span>
                <select
                  className="luka-select"
                  value={internalCondition}
                  onChange={(e) => setInternalCondition(e.target.value)}
                >
                  {conditionOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <MediaUploadField
                label="商品正面图（选填，建议上传）"
                helpText="卡牌主图要求 JPG 或 PNG 格式，上传时系统将自动擦除照片隐私信息与条码；最多上传 1 张。"
                accept="image/jpeg,image/png"
                formatHint="支持 JPG / PNG"
                maxCount={1}
                uploading={uploadingSide === 'FRONT'}
                disabled={uploadingSide !== null && uploadingSide !== 'FRONT'}
                items={frontKey ? [{ key: frontKey, previewUrl: frontPreview, label: '正面主图' }] : []}
                onSelectFile={(file) => void handleFileUpload('FRONT', file)}
                onRemoveAt={() => {
                  setFrontKey('');
                  setFrontPreview('');
                }}
              />

              <MediaUploadField
                label="商品背面图（选填）"
                helpText="不上传背面图时，玩家端卡片详情会自动隐藏翻面按钮；最多上传 1 张。"
                accept="image/jpeg,image/png"
                formatHint="支持 JPG / PNG"
                maxCount={1}
                uploading={uploadingSide === 'BACK'}
                disabled={uploadingSide !== null && uploadingSide !== 'BACK'}
                items={backKey ? [{ key: backKey, previewUrl: backPreview, label: '背面副图' }] : []}
                onSelectFile={(file) => void handleFileUpload('BACK', file)}
                onRemoveAt={() => {
                  setBackKey('');
                  setBackPreview('');
                }}
              />

              <div className="luka-span-full luka-actions-row" style={{ marginTop: 6 }}>
                <button type="submit" className="luka-btn primary" disabled={saving || !canEditSKU}>
                  {saving ? '保存中...' : editingSKU ? '保存修改' : '确认创建 SKU'}
                </button>
                <button
                  type="button"
                  className="luka-btn"
                  disabled={saving}
                  onClick={() => {
                    setTab('skus');
                    setFieldErrors({});
                  }}
                >
                  取消并返回
                </button>
              </div>
            </form>
          </section>

          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">玩家端实时效果预览</h2>
              <span className="l-badge blue">
                {skuType === 'GRADED_CARD' && renderMode === 'AUTO_SLAB' ? '自动套壳预览' : '原图直出预览'}
              </span>
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                padding: '20px 12px',
                background: '#F5F5F5',
                borderRadius: 10,
              }}
            >
              {frontPreview ? (
                <SlabCardView
                  frontImageUrl={frontPreview}
                  backImageUrl={backPreview || undefined}
                  renderMode={skuType === 'GRADED_CARD' ? renderMode : 'DIRECT_PHOTO'}
                  gradeEntity={skuType === 'GRADED_CARD' ? gradeEntity : undefined}
                  gradeScore={skuType === 'GRADED_CARD' ? gradeScoreText : undefined}
                  gradeLabel={skuType === 'GRADED_CARD' ? gradeLabel : undefined}
                  title={displayName || 'SKU Preview'}
                  year={yearAttr}
                  series={setCode}
                  printing={printingAttr}
                  size="hero"
                />
              ) : (
                <div className="luka-empty">
                  上传商品正面图后，此处将实时预览与玩家端完全一致的卡片展示效果（未上传背图时自动关闭翻面）。
                </div>
              )}
              <div className="luka-field-hint" style={{ textAlign: 'center' }}>
                隐私保护：标牌仅展示公开字段与脱敏占位，绝不对外展示真实评级证书编号。
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === 'ips' && (
        <div className="luka-split-2">
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">{editingIPId ? '编辑商品 IP' : '新增商品 IP'}</h2>
            </div>
            <form onSubmit={handleSaveIP} noValidate className="luka-form-grid">
              <label>
                <span className="luka-label-row">
                  <span>IP 编码（如 PKM / OP / YGO）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className={`luka-input luka-mono${ipFieldErrors.ipCode ? ' is-invalid' : ''}`}
                  value={ipCode}
                  onChange={(e) => {
                    setIpCode(e.target.value);
                    if (ipFieldErrors.ipCode) setIpFieldErrors((p) => ({ ...p, ipCode: '' }));
                  }}
                  disabled={Boolean(editingIPId)}
                  placeholder="例如：PKM"
                  required
                />
                {ipFieldErrors.ipCode && <span className="luka-field-err">{ipFieldErrors.ipCode}</span>}
              </label>
              <label>
                <span className="luka-label-row">
                  <span>英文规范名</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className={`luka-input${ipFieldErrors.ipNameEN ? ' is-invalid' : ''}`}
                  value={ipNameEN}
                  onChange={(e) => {
                    setIpNameEN(e.target.value);
                    if (ipFieldErrors.ipNameEN) setIpFieldErrors((p) => ({ ...p, ipNameEN: '' }));
                  }}
                  placeholder="例如：Pokemon"
                  required
                />
                {ipFieldErrors.ipNameEN && <span className="luka-field-err">{ipFieldErrors.ipNameEN}</span>}
              </label>
              <label>
                <span>中文显示名（选填）</span>
                <input className="luka-input" value={ipNameZH} onChange={(e) => setIpNameZH(e.target.value)} placeholder="例如：宝可梦" />
              </label>
              <label>
                <span>排序权重（越小越靠前）</span>
                <input className="luka-input" type="number" value={ipSortOrder} onChange={(e) => setIpSortOrder(e.target.value)} />
              </label>
              <MediaUploadField
                label="IP 图标（选填）"
                accept="image/svg+xml,image/png,image/webp,image/x-icon"
                formatHint="支持 SVG / PNG / WebP / ICO"
                maxCount={1}
                uploading={uploadingSide === 'IP_ICON'}
                disabled={uploadingSide !== null && uploadingSide !== 'IP_ICON'}
                items={ipIconKey ? [{ key: ipIconKey, previewUrl: ipIconPreview, label: 'IP 图标' }] : []}
                onSelectFile={(file) => void handleFileUpload('IP_ICON', file)}
                onRemoveAt={() => {
                  setIpIconKey('');
                  setIpIconPreview('');
                }}
              />
              <MediaUploadField
                label="IP 默认卡背图（选填）"
                accept="image/png,image/jpeg,image/webp"
                formatHint="支持 PNG / JPG / WebP"
                maxCount={1}
                uploading={uploadingSide === 'IP_BACK'}
                disabled={uploadingSide !== null && uploadingSide !== 'IP_BACK'}
                items={ipBackKey ? [{ key: ipBackKey, previewUrl: ipBackPreview, label: '默认卡背' }] : []}
                onSelectFile={(file) => void handleFileUpload('IP_BACK', file)}
                onRemoveAt={() => {
                  setIpBackKey('');
                  setIpBackPreview('');
                }}
              />
              <div className="luka-actions-row">
                <button type="submit" className="luka-btn primary" disabled={!canEditIP || saving}>
                  {saving ? '提交中...' : editingIPId ? '保存更新' : '创建 IP'}
                </button>
                {editingIPId && (
                  <button
                    type="button"
                    className="luka-btn"
                    onClick={() => {
                      setEditingIPId('');
                      setIpCode('');
                      setIpNameEN('');
                      setIpNameZH('');
                      setIpIconKey('');
                      setIpIconPreview('');
                      setIpBackKey('');
                      setIpBackPreview('');
                      setIpFieldErrors({});
                    }}
                  >
                    取消编辑
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">已配置 IP 列表（{ips.length}）</h2>
            </div>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>IP 编码 / 图标</th>
                    <th>名称</th>
                    <th>默认卡背</th>
                    <th>排序</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {ips.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="luka-empty">
                        尚未配置 IP，请先在左侧新增 PKM / OP。
                      </td>
                    </tr>
                  ) : (
                    ips.map((ip) => (
                      <tr key={ip.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {ip.icon_url ? (
                              <img src={ip.icon_url} alt={ip.ip_code} style={{ width: 22, height: 22, objectFit: 'contain' }} />
                            ) : (
                              <span className="l-badge gray" style={{ fontSize: 10 }}>
                                无图标
                              </span>
                            )}
                            <strong className="luka-mono">{ip.ip_code}</strong>
                          </div>
                        </td>
                        <td>
                          {ip.name_en}
                          <div className="luka-field-hint">{ip.name_i18n?.['zh-Hans'] ?? ''}</div>
                        </td>
                        <td>
                          {ip.default_back_image_url ? (
                            <img
                              src={ip.default_back_image_url}
                              alt={`${ip.ip_code} back`}
                              style={{ width: 28, height: 40, objectFit: 'contain', borderRadius: 3, border: '1px solid #E5E5E5' }}
                            />
                          ) : (
                            <span className="luka-field-hint">—</span>
                          )}
                        </td>
                        <td className="luka-num-nowrap">{ip.sort_order}</td>
                        <td>
                          <span className={`l-badge ${ip.is_active ? 'green' : 'gray'}`}>{ip.is_active ? '启用' : '停用'}</span>
                        </td>
                        <td>
                          {canEditIP && (
                            <button
                              type="button"
                              className="luka-btn sm"
                              onClick={() => {
                                setEditingIPId(ip.id);
                                setIpCode(ip.ip_code);
                                setIpNameEN(ip.name_en);
                                setIpNameZH(ip.name_i18n?.['zh-Hans'] ?? '');
                                setIpIconKey(ip.icon_key);
                                setIpIconPreview(ip.icon_url);
                                setIpBackKey(ip.default_back_image_key);
                                setIpBackPreview(ip.default_back_image_url);
                                setIpSortOrder(String(ip.sort_order));
                                setIpFieldErrors({});
                              }}
                            >
                              编辑
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Centered Modal for Site Price Approval (no inline panel outside viewport) */}
      {pricingTarget && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !pricingSubmitting) setPricingTarget(null);
          }}
        >
          <form className="luka-dialog luka-modal-md" onSubmit={handleApprovePrice} noValidate>
            <div className="luka-sku-picker-head">
              <div>
                <h2 className="luka-card-title" style={{ margin: 0 }}>
                  站点人工核价 · {pricingTarget.sku_code}
                </h2>
                <div className="luka-field-hint">
                  {pricingTarget.display_name} · 站点 {activeSite} ({currentSite?.currency ?? 'THB'}) · 决定组包估值、玩家折现基准与准备金水位
                </div>
              </div>
              <button
                type="button"
                className="luka-icon-btn"
                disabled={pricingSubmitting}
                onClick={() => setPricingTarget(null)}
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <div className="luka-modal-body">
              {pricingError && <div className="luka-modal-inline-err">{pricingError}</div>}

              {/* 外部行情参考价对照区 */}
              <div className="luka-policy-subcard" style={{ marginBottom: 14 }}>
                <div className="luka-policy-subcard-head" style={{ marginBottom: 6 }}>
                  <span className="luka-policy-subcard-title">
                    外部行情抓取参考价对照
                    <HelpTip text="来自「外部行情与比价」模块（PriceCharting / SNKRDUNK / YuyuTei 等）的最新抓取价，仅供运营核价对照，不会自动绕过审核上架。" />
                  </span>
                  {oracleRef && (
                    <button
                      type="button"
                      className="luka-btn sm"
                      onClick={applyOracleRefToInputs}
                    >
                      一键填入参考价
                    </button>
                  )}
                </div>
                {oracleRefLoading ? (
                  <div className="luka-field-hint">正在查询该商品最新外部行情参考价...</div>
                ) : oracleRef ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 13, alignItems: 'center' }}>
                    <span>
                      参考美元价：<strong className="luka-mono">{formatMicroUSD(oracleRef.microUsd)}</strong>
                    </span>
                    {oracleRef.fxRateMicro > 0 && (
                      <span>
                        按现行汇率折合：
                        <strong className="luka-mono">
                          {currentSite?.display_symbol ?? ''}
                          {((oracleRef.microUsd / 1_000_000) * (oracleRef.fxRateMicro / 1_000_000)).toFixed(
                            currentSite?.display_decimals ?? 2,
                          )}{' '}
                          {currentSite?.currency ?? 'THB'}
                        </strong>
                      </span>
                    )}
                    <span className="l-badge blue">来源：{oracleRef.source}</span>
                    <span className="luka-field-hint">
                      抓取时间：{oracleRef.observedAt.slice(0, 19).replace('T', ' ')}
                    </span>
                  </div>
                ) : (
                  <div className="luka-field-hint">
                    当前商品暂未查询到外部行情抓取记录（可前往「外部行情与比价」绑定外部映射，或直接在下方输入人工核准估值）。
                  </div>
                )}
              </div>

              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span className="luka-label-row">
                    <span>
                      核准本币价 ({currentSite?.display_symbol ?? '฿'}
                      {currentSite?.currency ?? 'THB'})
                    </span>
                    <span className="luka-req">*</span>
                    <HelpTip text="直接填正常本币金额（如 3500.00），系统保存时自动换算底层精度。" />
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={priceMajorInput}
                    onChange={(e) => setPriceMajorInput(e.target.value)}
                    placeholder="例如：3500.00"
                    required
                  />
                </label>
                <label>
                  <span className="luka-label-row">
                    <span>基准美元价 (USD)</span>
                    <span className="luka-req">*</span>
                    <HelpTip text="直接填正常美元金额（如 100.00），用于跨国比价与偿付准备金核算。" />
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={priceUsdInput}
                    onChange={(e) => setPriceUsdInput(e.target.value)}
                    placeholder="例如：100.00"
                    required
                  />
                </label>
                <label className="luka-span-full">
                  <span className="luka-label-row">
                    <span>核价有效期截止（站点时区 {currentSite?.iana_timezone ?? 'UTC'}）</span>
                    <span className="luka-req">*</span>
                    <HelpTip text="防止陈旧过期价格继续装包售卖：超过该截止时间后，商品将自动变为「待重新核价」，Pack Studio 会自动拦截组包直到运营重新核价。" />
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={validUntilLocal}
                    onChange={(e) => setValidUntilLocal(e.target.value)}
                    required
                  />
                </label>
              </div>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" disabled={pricingSubmitting} onClick={() => setPricingTarget(null)}>
                取消
              </button>
              <button type="submit" className="luka-btn primary" disabled={pricingSubmitting}>
                {pricingSubmitting ? '保存中...' : '确认保存核价'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

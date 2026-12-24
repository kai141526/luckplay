import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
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
import { GRADING_AGENCIES, SlabCardView, getAllowedLabels } from '../../shared/renderKit';
import { HelpTip } from '../../shared/HelpTip';
import {
  formatMicroToInput,
  formatMinorMoney,
  formatMinorToInput,
  parseMajorToMinor,
  parseUSDToMicro,
} from '../../shared/moneyUnits';

type CatalogTab = 'skus' | 'editor' | 'ips';

const SKU_TYPES: { value: SKUType; label: string; ship: 'SLOT_BOX' | 'PER_PIECE'; slots: number }[] = [
  { value: 'GRADED_CARD', label: '评级卡 (GRADED_CARD · 5 槽)', ship: 'SLOT_BOX', slots: 5 },
  { value: 'RAW_CARD', label: '指定裸卡 (RAW_CARD · 1 槽)', ship: 'SLOT_BOX', slots: 1 },
  { value: 'STANDARD_CARD', label: '随机散卡标品 (STANDARD_CARD · 1 槽)', ship: 'SLOT_BOX', slots: 1 },
  { value: 'SEALED_PACK', label: '原封散包 (SEALED_PACK · 5 槽)', ship: 'SLOT_BOX', slots: 5 },
  { value: 'SEALED_BOX', label: '原封盒 (SEALED_BOX · 按件 0 槽)', ship: 'PER_PIECE', slots: 0 },
  { value: 'SEALED_CASE', label: '原封整箱 (SEALED_CASE · 按件 0 槽)', ship: 'PER_PIECE', slots: 0 },
];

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

  // Quick price approval modal/card state (human-readable major/USD inputs)
  const [pricingTarget, setPricingTarget] = useState<CatalogSKU | null>(null);
  const [priceMajorInput, setPriceMajorInput] = useState('');
  const [priceUsdInput, setPriceUsdInput] = useState('');
  const [pricingSubmitting, setPricingSubmitting] = useState(false);
  const [validUntilLocal, setValidUntilLocal] = useState('2027-12-31 23:59:59');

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

  // SKU editor state
  const [editingSKU, setEditingSKU] = useState<CatalogSKU | null>(null);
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
  const [saving, setSaving] = useState(false);

  const allowedLabels = useMemo(
    () => (skuType === 'GRADED_CARD' ? getAllowedLabels(gradeEntity, gradeScoreText) : []),
    [skuType, gradeEntity, gradeScoreText],
  );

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
      setToast({ kind: 'err', text: `加载商品库失败：${err instanceof Error ? err.message : String(err)}` });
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
    setSkuCode('');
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
    setToast(null);
    setTab('editor');
  }

  function openEditSKU(sku: CatalogSKU) {
    setEditingSKU(sku);
    setSkuCode(sku.sku_code);
    setSkuIPId(sku.ip_id);
    setSkuType(sku.sku_type);
    setDeliveryMode(sku.delivery_mode);
    setPrintLang(sku.print_lang);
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
    setToast(null);
    setTab('editor');
  }

  async function handleFileUpload(side: 'FRONT' | 'BACK' | 'IP_ICON' | 'IP_BACK', e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeSite) return;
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
      setToast({
        kind: 'ok',
        text: `已上传至临时目录（${rec.storage_key} · 24h 未提交将自动清理），提交表单后自动转正 perm/`,
      });
    } catch (err) {
      setToast({ kind: 'err', text: `上传失败：${err instanceof Error ? err.message : String(err)}` });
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
      setToast({
        kind: 'ok',
        text: (res.items?.length ?? 0) > 0 ? `查到 ${res.items.length} 条相似 SKU，请核对避免重复建品` : '未发现重复 SKU，可放心建档',
      });
    } catch (err) {
      setToast({ kind: 'err', text: `查重失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  async function handleSaveSKU(e: FormEvent) {
    e.preventDefault();
    if (!canEditSKU || !activeSite) return;
    setToast(null);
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
        setToast({ kind: 'ok', text: `SKU ${updated.sku_code} 已更新（rev v${updated.revision}，图片已转正 perm/）` });
      } else {
        const created = await adminFetch<CatalogSKU>('/api/v1/admin/skus', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setToast({ kind: 'ok', text: `SKU ${created.sku_code} 建档成功（ID: ${created.id}，未自动增库存）` });
      }
      await loadSKUs();
      setTab('skus');
    } catch (err) {
      setToast({ kind: 'err', text: `保存 SKU 失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveIP(e: FormEvent) {
    e.preventDefault();
    if (!canEditIP) return;
    setToast(null);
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
        setToast({ kind: 'ok', text: `IP ${payload.ip_code} 更新成功` });
      } else {
        await adminFetch<CatalogIP>('/api/v1/admin/ips', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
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
      await loadIPs();
    } catch (err) {
      setToast({ kind: 'err', text: `保存 IP 失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  async function handleApprovePrice(e: FormEvent) {
    e.preventDefault();
    if (!canApprovePrice || !pricingTarget || !activeSite || pricingSubmitting) return;
    setToast(null);
    const dec = currentSite?.display_decimals ?? 2;
    const cur = currentSite?.currency ?? 'THB';
    const localParsed = parseMajorToMinor(priceMajorInput, dec, { allowZero: false, label: `核准本币价 (${cur})` });
    if (!localParsed.ok) {
      setToast({ kind: 'err', text: localParsed.error });
      return;
    }
    const usdParsed = parseUSDToMicro(priceUsdInput, { allowZero: false, label: '基准美元价 (USD)' });
    if (!usdParsed.ok) {
      setToast({ kind: 'err', text: usdParsed.error });
      return;
    }
    if (
      !window.confirm(
        `二次确认：确定保存 SKU ${pricingTarget.sku_code} 在 ${activeSite} 站的核价（${currentSite?.display_symbol ?? ''}${priceMajorInput} ${cur} / $${priceUsdInput} USD）吗？`,
      )
    ) {
      return;
    }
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
      setToast({ kind: 'ok', text: `SKU ${pricingTarget.sku_code} 站点核价已生效（${activeSite} · 核价不等于上架）` });
      setPricingTarget(null);
      await loadSKUs();
    } catch (err) {
      setToast({ kind: 'err', text: `核价失败：${err instanceof Error ? err.message : String(err)}` });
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
      <div className="luka-page-head">
        <div>
          <h1>商品库与评级卡（{activeSite}）</h1>
          <p>
            统一维护 IP 字典、通用媒体上传（<code>tmp/</code> 临时态 → 提交转正 <code>perm/</code>，兼容 Cloudflare R2）、6 类 SKU 建档防重、<code>@luckplay/render-kit/slab</code> 实时套壳预览与站点人工核价。
          </p>
        </div>
        {canEditSKU && (
          <button type="button" className="luka-btn primary" onClick={openNewSKU}>
            + 新建商品 SKU
          </button>
        )}
      </div>

      <div className="luka-tab-bar" role="tablist">
        <button type="button" className={`luka-tab-btn${tab === 'skus' ? ' active' : ''}`} onClick={() => setTab('skus')}>
          SKU 商品库列表（{skus.length}）
        </button>
        <button type="button" className={`luka-tab-btn${tab === 'editor' ? ' active' : ''}`} onClick={() => setTab('editor')}>
          {editingSKU ? `编辑 SKU：${editingSKU.sku_code}` : '新建 SKU 与实时套壳预览'}
        </button>
        <button type="button" className={`luka-tab-btn${tab === 'ips' ? ' active' : ''}`} onClick={() => setTab('ips')}>
          IP 字典管理（{ips.length}）
        </button>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {tab === 'skus' && (
        <>
          <section className="luka-card">
            <div className="luka-form-grid luka-form-grid-4">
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
                      {t.value}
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
                <span>编码 / 英文名搜索</span>
                <div className="luka-actions-row">
                  <input
                    className="luka-input"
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

          {pricingTarget && (
            <section className="luka-card" style={{ borderColor: '#2563EB' }}>
              <div className="luka-card-head">
                <h2 className="luka-card-title">
                  人工核准站点 FMV：{pricingTarget.sku_code}（{activeSite} · {currentSite?.currency ?? ''}）
                </h2>
                <button type="button" className="luka-btn sm" onClick={() => setPricingTarget(null)}>
                  关闭
                </button>
              </div>
              <form onSubmit={handleApprovePrice} className="luka-form-grid luka-form-grid-4">
                <label>
                  <span className="luka-label-row">
                    核准本币价 ({currentSite?.display_symbol ?? '฿'}{currentSite?.currency ?? 'THB'})
                    <HelpTip text="直接填正常本币金额（如 3500.00），保存时自动换算底层最小单位整数。" />
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={priceMajorInput}
                    onChange={(e) => setPriceMajorInput(e.target.value)}
                    placeholder="如 3500.00"
                    required
                  />
                </label>
                <label>
                  <span className="luka-label-row">
                    基准美元价 (USD)
                    <HelpTip text="直接填正常美元金额（如 100.00），用于跨国比价与偿付负债核算。" />
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={priceUsdInput}
                    onChange={(e) => setPriceUsdInput(e.target.value)}
                    placeholder="如 100.00"
                    required
                  />
                </label>
                <label>
                  <span>有效期截止（站点时区 {currentSite?.iana_timezone ?? 'UTC'}）</span>
                  <input
                    className="luka-input luka-mono"
                    value={validUntilLocal}
                    onChange={(e) => setValidUntilLocal(e.target.value)}
                    required
                  />
                </label>
                <div>
                  <button type="submit" className="luka-btn primary" style={{ width: '100%' }} disabled={pricingSubmitting}>
                    {pricingSubmitting ? '保存中...' : '保存站点核价'}
                  </button>
                </div>
              </form>
            </section>
          )}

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
                        {loading ? '正在查询商品库...' : '当前站点暂无 SKU，请先在「IP 字典管理」建好 IP 后新建商品。'}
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
                              <div className="luka-field-hint">{s.card_render_mode}</div>
                            </span>
                          ) : (
                            <span className="luka-field-hint">{s.card_render_mode}</span>
                          )}
                        </td>
                        <td className="luka-num-nowrap">
                          {s.shipping_billing_mode} · {s.slot_units} 槽
                        </td>
                        <td>
                          <span className={`l-badge ${s.effective_pricing_status === 'APPROVED' ? 'green' : 'amber'}`}>
                            {s.effective_pricing_status}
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
                                onClick={() => {
                                  setPricingTarget(s);
                                  setPriceMajorInput(
                                    formatMinorToInput(
                                      s.site_price?.approved_fmv_minor ?? 350000,
                                      currentSite?.display_decimals ?? 2,
                                    ),
                                  );
                                  setPriceUsdInput(
                                    formatMicroToInput(s.site_price?.approved_fmv_micro_usd ?? 100_000_000, 2),
                                  );
                                }}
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
                  加载下一页（游标分页）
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
              <h2 className="luka-card-title">{editingSKU ? `编辑 SKU（rev v${editingSKU.revision}）` : '新建统一商品 SKU'}</h2>
              <button type="button" className="luka-btn sm" onClick={() => void checkDuplicates()}>
                防重查重
              </button>
            </div>

            {duplicates.length > 0 && (
              <div className="luka-toast is-info">
                发现 {duplicates.length} 条相似 SKU：{duplicates.map((d) => `${d.sku_code} (${d.display_name})`).join(' / ')}
              </div>
            )}

            <form onSubmit={handleSaveSKU} className="luka-form-grid luka-form-grid-2">
              <label>
                <span>SKU 编码</span>
                <input
                  className="luka-input luka-mono"
                  value={skuCode}
                  onChange={(e) => setSkuCode(e.target.value)}
                  placeholder="如 SKU-PKM-SV4A-PSA10"
                  required
                />
              </label>
              <label>
                <span>所属 IP</span>
                <select className="luka-select" value={skuIPId} onChange={(e) => setSkuIPId(e.target.value)} required>
                  {ips.length === 0 && <option value="">请先在 IP 字典页新增 IP</option>}
                  {ips.map((ip) => (
                    <option key={ip.id} value={ip.id}>
                      {ip.ip_code} · {ip.name_en}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>商品类型（自动联动运费与槽位）</span>
                <select className="luka-select" value={skuType} onChange={(e) => setSkuType(e.target.value as SKUType)}>
                  {SKU_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <span className="luka-field-hint">
                  自动匹配：{shipMeta.ship} · {shipMeta.slots} 槽
                </span>
              </label>
              <label>
                <span>交付模式</span>
                <select
                  className="luka-select"
                  value={deliveryMode}
                  onChange={(e) => setDeliveryMode(e.target.value as 'FIXED' | 'RANDOM')}
                >
                  <option value="FIXED">FIXED（指定单品）</option>
                  <option value="RANDOM">RANDOM（同类随机标品）</option>
                </select>
              </label>
              <label className="luka-span-full">
                <span>规范英文主名 (display_name)</span>
                <input
                  className="luka-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="如 Charizard ex SAR"
                  required
                />
              </label>
              <label>
                <span>系列编号 (set_code)</span>
                <input className="luka-input" value={setCode} onChange={(e) => setSetCode(e.target.value)} placeholder="SV4a" />
              </label>
              <label>
                <span>卡面编号 (card_no)</span>
                <input className="luka-input" value={cardNo} onChange={(e) => setCardNo(e.target.value)} placeholder="349/190" />
              </label>
              <label>
                <span>印刷语言 (print_lang)</span>
                <input className="luka-input" value={printLang} onChange={(e) => setPrintLang(e.target.value)} placeholder="JP / EN / TH" />
              </label>
              <label>
                <span>年份 (attributes.year)</span>
                <input className="luka-input" value={yearAttr} onChange={(e) => setYearAttr(e.target.value)} placeholder="2024" />
              </label>

              {skuType === 'GRADED_CARD' && (
                <>
                  <label>
                    <span>渲染模式（防带壳整图二次套壳）</span>
                    <select
                      className="luka-select"
                      value={renderMode}
                      onChange={(e) => setRenderMode(e.target.value as 'AUTO_SLAB' | 'DIRECT_PHOTO')}
                    >
                      <option value="AUTO_SLAB">AUTO_SLAB（上传裸卡图 → 自动套评级壳）</option>
                      <option value="DIRECT_PHOTO">DIRECT_PHOTO（已带壳整图 → 原图直出）</option>
                    </select>
                  </label>
                  <label>
                    <span>评级机构 (grade_entity)</span>
                    <select className="luka-select" value={gradeEntity} onChange={(e) => setGradeEntity(e.target.value)}>
                      {GRADING_AGENCIES.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>评级分数（10 / 9.5 / 9 / ARS 10+）</span>
                    <input className="luka-input" value={gradeScoreText} onChange={(e) => setGradeScoreText(e.target.value)} required />
                  </label>
                  <label>
                    <span>评级标系 (grade_label · 三级联动)</span>
                    <select className="luka-select" value={gradeLabel} onChange={(e) => setGradeLabel(e.target.value)}>
                      {allowedLabels.length === 0 && <option value="">中性灰标兜底</option>}
                      {allowedLabels.map((lbl) => (
                        <option key={lbl} value={lbl}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}

              <label>
                <span>印刷工艺 (attributes.printing)</span>
                <input className="luka-input" value={printingAttr} onChange={(e) => setPrintingAttr(e.target.value)} placeholder="Alt Art / Holo" />
              </label>
              <label>
                <span>内部品相（仅后台可见，玩家侧白名单剔除）</span>
                <input
                  className="luka-input"
                  value={internalCondition}
                  onChange={(e) => setInternalCondition(e.target.value)}
                  placeholder="NM / LP"
                />
              </label>

              <label>
                <span>正面图上传（支持 PNG/JPG/WebP/SVG/MP4）</span>
                <input type="file" onChange={(e) => void handleFileUpload('FRONT', e)} disabled={uploadingSide !== null} />
                <span className="luka-field-hint luka-mono">{frontKey || '未上传'}</span>
              </label>
              <label>
                <span>背面图上传（可空，缺背图前端禁翻面）</span>
                <input type="file" onChange={(e) => void handleFileUpload('BACK', e)} disabled={uploadingSide !== null} />
                <span className="luka-field-hint luka-mono">{backKey || '未上传（关闭翻面）'}</span>
              </label>

              <div className="luka-span-full luka-actions-row">
                <button type="submit" className="luka-btn primary" disabled={saving || !canEditSKU}>
                  {saving ? '保存中...' : editingSKU ? '保存修改（转正媒体）' : '创建 SKU（转正媒体）'}
                </button>
                <button type="button" className="luka-btn" onClick={() => setTab('skus')}>
                  返回列表
                </button>
              </div>
            </form>
          </section>

          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">实时渲染预览（@luckplay/render-kit/slab）</h2>
              <span className="l-badge blue">{skuType === 'GRADED_CARD' ? renderMode : 'DIRECT_PHOTO'}</span>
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
                  上传正面图后，此处将实时渲染与玩家端 100% 一致的 <code>SlabCardView</code>（脱敏标牌 + 实拍底壳，缺背图自动关闭翻面）。
                </div>
              )}
              <div className="luka-field-hint" style={{ textAlign: 'center' }}>
                脱敏保证：标牌仅渲染白名单公开字段 + <code>REDACTED</code>，绝不展示真实证书号与子分。
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === 'ips' && (
        <div className="luka-split-2">
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">{editingIPId ? '编辑 IP' : '新增商品 IP（雪花 id 主键）'}</h2>
            </div>
            <form onSubmit={handleSaveIP} className="luka-form-grid">
              <label>
                <span>IP 编码（如 PKM / OP / YGO）</span>
                <input
                  className="luka-input luka-mono"
                  value={ipCode}
                  onChange={(e) => setIpCode(e.target.value)}
                  disabled={Boolean(editingIPId)}
                  required
                />
              </label>
              <label>
                <span>英文规范名</span>
                <input className="luka-input" value={ipNameEN} onChange={(e) => setIpNameEN(e.target.value)} placeholder="Pokemon" required />
              </label>
              <label>
                <span>中文显示名</span>
                <input className="luka-input" value={ipNameZH} onChange={(e) => setIpNameZH(e.target.value)} placeholder="宝可梦" />
              </label>
              <label>
                <span>排序权重（越小越靠前）</span>
                <input className="luka-input" type="number" value={ipSortOrder} onChange={(e) => setIpSortOrder(e.target.value)} />
              </label>
              <label>
                <span>IP 图标（可选，支持 SVG/ICO/PNG/WebP）</span>
                <input type="file" onChange={(e) => void handleFileUpload('IP_ICON', e)} disabled={uploadingSide !== null} />
                <span className="luka-field-hint luka-mono">{ipIconKey || '暂无图标'}</span>
                {ipIconPreview && (
                  <img src={ipIconPreview} alt="IP Icon" style={{ width: 32, height: 32, objectFit: 'contain', marginTop: 6 }} />
                )}
              </label>
              <label>
                <span>IP 默认卡背图（可选，上传后提交转正）</span>
                <input type="file" onChange={(e) => void handleFileUpload('IP_BACK', e)} disabled={uploadingSide !== null} />
                <span className="luka-field-hint luka-mono">{ipBackKey || '无默认卡背'}</span>
                {ipBackPreview && (
                  <img src={ipBackPreview} alt="IP Back" style={{ width: 64, height: 90, objectFit: 'contain', marginTop: 6 }} />
                )}
              </label>
              <div className="luka-actions-row">
                <button type="submit" className="luka-btn primary" disabled={!canEditIP}>
                  {editingIPId ? '更新 IP' : '创建 IP'}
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
    </div>
  );
}

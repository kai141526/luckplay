import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { adminFetch, ApiError, hasPerm, type Operator, type Site } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import { HelpTip } from '../../shared/HelpTip';
import { MediaUploadField } from '../../shared/MediaUploadField';
import {
  ALLOWED_INTERNAL_ROUTES,
  MAX_ENABLED_BANNERS,
  validateBannerDraft,
  type AdminBanner,
  type BannerLinkType,
} from './bannerUtils';

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

interface MediaUploadResp {
  id: string;
  storage_key: string;
  preview_url: string;
  public_url?: string;
}

function toDatetimeLocal(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16);
}

function fromDatetimeLocal(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed.endsWith('Z') ? trimmed : `${trimmed}:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function BannersPage({ operator, perms, sites, activeSite }: Props) {
  const { confirm, notify } = useAdminFeedback();
  const canWrite = hasPerm(operator, perms, 'cms:banner:write');
  const [banners, setBanners] = useState<AdminBanner[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // List-first: editor modal/drawer only opens when clicking "+ 新增轮播图" or row "编辑"
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminBanner | null>(null);
  const [title, setTitle] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [titleTh, setTitleTh] = useState('');
  const [titleZhHans, setTitleZhHans] = useState('');
  const [titleZhHant, setTitleZhHant] = useState('');
  const [subEn, setSubEn] = useState('');
  const [subTh, setSubTh] = useState('');
  const [subZhHans, setSubZhHans] = useState('');
  const [subZhHant, setSubZhHant] = useState('');
  const [imageKey, setImageKey] = useState('');
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [linkType, setLinkType] = useState<BannerLinkType>('PACK');
  const [linkTarget, setLinkTarget] = useState('');
  const [sortOrder, setSortOrder] = useState('10');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const currentSiteObj = useMemo(
    () => sites.find((s) => s.site_code === activeSite) ?? null,
    [sites, activeSite],
  );
  const enabledCount = useMemo(
    () => banners.filter((b) => b.is_enabled).length,
    [banners],
  );

  const loadBanners = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<{ items: AdminBanner[] }>(
        `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/cms/banners`,
      );
      setBanners(res.items ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeSite]);

  useEffect(() => {
    setModalOpen(false);
    setEditing(null);
    void loadBanners();
  }, [loadBanners]);

  function closeEditor() {
    setModalOpen(false);
    setEditing(null);
  }

  function openCreateModal() {
    if (!canWrite) return;
    setEditing(null);
    setTitle('');
    setTitleEn('');
    setTitleTh('');
    setTitleZhHans('');
    setTitleZhHant('');
    setSubEn('');
    setSubTh('');
    setSubZhHans('');
    setSubZhHant('');
    setImageKey('');
    setImagePreviewUrl('');
    setLinkType('PACK');
    setLinkTarget('');
    setSortOrder('10');
    setStartsAt('');
    setEndsAt('');
    setIsEnabled(enabledCount < MAX_ENABLED_BANNERS);
    setError(null);
    setNotice(null);
    setModalOpen(true);
  }

  function startEdit(b: AdminBanner) {
    if (!canWrite) return;
    setEditing(b);
    setTitle(b.title);
    setTitleEn(b.title_i18n?.en ?? b.title ?? '');
    setTitleTh(b.title_i18n?.th ?? '');
    setTitleZhHans(b.title_i18n?.['zh-Hans'] ?? '');
    setTitleZhHant(b.title_i18n?.['zh-Hant'] ?? '');
    setSubEn(b.subtitle_i18n?.en ?? '');
    setSubTh(b.subtitle_i18n?.th ?? '');
    setSubZhHans(b.subtitle_i18n?.['zh-Hans'] ?? '');
    setSubZhHant(b.subtitle_i18n?.['zh-Hant'] ?? '');
    setImageKey(b.image_key);
    setImagePreviewUrl(b.image_url);
    setLinkType(b.link_type);
    setLinkTarget(b.link_target);
    setSortOrder(String(b.sort_order));
    setStartsAt(toDatetimeLocal(b.starts_at));
    setEndsAt(toDatetimeLocal(b.ends_at));
    setIsEnabled(b.is_enabled);
    setNotice(null);
    setError(null);
    setModalOpen(true);
  }

  async function handleFileUpload(file: File) {
    if (!activeSite) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('site_code', activeSite);
      fd.append('biz_tag', 'CMS_BANNER');
      const res = await fetch('/api/v1/admin/media/upload', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const env = (await res.json()) as { code: string; message?: string; data?: MediaUploadResp };
      if (!res.ok || env.code !== 'OK' || !env.data) {
        throw new Error(env.message || '图片上传失败');
      }
      setImageKey(env.data.storage_key);
      setImagePreviewUrl(env.data.preview_url || env.data.public_url || '');
      notify('ok', '横幅图片已上传，保存轮播图后将正式生效');
      setNotice('横幅已上传，点击保存后正式生效。');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      notify('err', msg);
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeSite || !canWrite || saving) return;
    setError(null);
    setNotice(null);

    const startsISO = fromDatetimeLocal(startsAt);
    const endsISO = fromDatetimeLocal(endsAt);
    const validationErr = validateBannerDraft({
      title,
      image_key: imageKey,
      link_type: linkType,
      link_target: linkType === 'CASHIER' ? '/cashier' : linkTarget,
      starts_at: startsISO ?? undefined,
      ends_at: endsISO ?? undefined,
      is_enabled: isEnabled,
      existingEnabledCount: enabledCount,
      wasPreviouslyEnabled: Boolean(editing?.is_enabled),
    });
    if (validationErr) {
      setError(validationErr);
      notify('err', validationErr);
      return;
    }

    const ok = await confirm({
      title: editing ? '确认更新轮播图' : '确认新增轮播图',
      message: `确定${editing ? `更新轮播图「${title.trim()}」` : `新增轮播图「${title.trim()}」`}（状态：${isEnabled ? '启用' : '停用'}）？`,
    });
    if (!ok) {
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        title_i18n: {
          en: titleEn.trim() || title.trim(),
          th: titleTh.trim() || titleEn.trim() || title.trim(),
          'zh-Hans': titleZhHans.trim() || title.trim(),
          'zh-Hant': titleZhHant.trim() || titleZhHans.trim() || title.trim(),
        },
        subtitle_i18n: {
          en: subEn.trim(),
          th: subTh.trim(),
          'zh-Hans': subZhHans.trim(),
          'zh-Hant': subZhHant.trim(),
        },
        image_key: imageKey.trim(),
        link_type: linkType,
        link_target: linkType === 'NONE' ? '' : linkType === 'CASHIER' ? '/cashier' : linkTarget.trim(),
        sort_order: Number(sortOrder) || 100,
        starts_at: startsISO,
        ends_at: endsISO,
        is_enabled: isEnabled,
        version: editing?.version,
      };

      if (editing) {
        await adminFetch<AdminBanner>(
          `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/cms/banners/${encodeURIComponent(editing.id)}`,
          { method: 'PUT', body: JSON.stringify(payload) },
        );
        setNotice(`已更新轮播图「${payload.title}」并立即刷新公共缓存。`);
      } else {
        await adminFetch<AdminBanner>(
          `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/cms/banners`,
          { method: 'POST', body: JSON.stringify(payload) },
        );
        setNotice(`已新增轮播图「${payload.title}」并转正图片至 perm/。`);
      }
      closeEditor();
      await loadBanners();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(b: AdminBanner) {
    if (!canWrite || !activeSite || saving) return;
    const ok = await confirm({
      title: '确认删除轮播图',
      message: `确定删除轮播图「${b.title}」吗？删除后将立即从前台首页移除。`,
      tone: 'danger',
      confirmText: '确认删除',
    });
    if (!ok) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await adminFetch(
        `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/cms/banners/${encodeURIComponent(b.id)}`,
        { method: 'DELETE' },
      );
      setNotice(`已删除轮播图「${b.title}」。`);
      if (editing?.id === b.id) closeEditor();
      await loadBanners();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶栏选择一个已授权的站点。</div>
      </div>
    );
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>首页轮播图配置（{activeSite}）</h1>
          <p>
            管理 C 端首页 Hero 横幅轮播（{currentSiteObj ? `${currentSiteObj.currency} · ${currentSiteObj.iana_timezone}` : activeSite}），单站最多同时启用 {MAX_ENABLED_BANNERS} 张；默认只读展示现有配置，点击新增或编辑才弹出表单。
          </p>
        </div>
        <div className="luka-actions-row">
          <span className={`l-badge ${enabledCount >= MAX_ENABLED_BANNERS ? 'amber' : 'blue'}`}>
            已启用 {enabledCount} / {MAX_ENABLED_BANNERS} 张
          </span>
          <button
            type="button"
            className="luka-btn primary"
            disabled={!canWrite}
            title={!canWrite ? '缺少 cms:banner:write 权限' : undefined}
            onClick={openCreateModal}
          >
            + 新增轮播图
          </button>
          <button type="button" className="luka-btn" disabled={loading} onClick={() => void loadBanners()}>
            {loading ? '刷新中...' : '刷新'}
          </button>
        </div>
      </div>

      {notice && <div className="luka-toast is-ok">{notice}</div>}
      {error && !modalOpen && <div className="luka-toast is-err">{error}</div>}

      {/* List-First Banners Table */}
      <div className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">当前站点轮播图列表（{banners.length}）</h2>
          <span className="l-badge gray">只读列表态 · 按排序权重升序展示</span>
        </div>

        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>横幅预览</th>
                <th>标题（识别名 / 中文）</th>
                <th>
                  点击跳转
                  <HelpTip text="支持跳转至指定卡包详情、收银台充值页、站内白名单路由或 HTTPS 外链。" />
                </th>
                <th>
                  排序权重
                  <HelpTip text="数字越小在 C 端轮播越靠前展示。" />
                </th>
                <th>生效排期 (UTC)</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="luka-empty">
                    正在加载轮播图配置...
                  </td>
                </tr>
              ) : banners.length === 0 ? (
                <tr>
                  <td colSpan={7} className="luka-empty">
                    暂无轮播图配置（Web 首页会自动隐藏轮播区不留白）。点击右上角「+ 新增轮播图」添加。
                  </td>
                </tr>
              ) : (
                banners.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <img
                        src={b.image_url}
                        alt={b.title}
                        style={{
                          width: 140,
                          height: 48,
                          objectFit: 'cover',
                          borderRadius: 7,
                          border: '1px solid #E5E5E5',
                          display: 'block',
                        }}
                      />
                    </td>
                    <td>
                      <div style={{ fontWeight: 700 }}>{b.title}</div>
                      <div className="luka-field-hint">
                        {b.title_i18n?.['zh-Hans'] || b.title_i18n?.en || '—'}
                      </div>
                    </td>
                    <td>
                      <span className="l-badge gray">{b.link_type}</span>
                      {b.link_target && (
                        <div className="luka-field-hint luka-mono" style={{ marginTop: 2 }}>
                          {b.link_target}
                        </div>
                      )}
                    </td>
                    <td className="luka-num-nowrap luka-mono">{b.sort_order}</td>
                    <td className="luka-num-nowrap" style={{ fontSize: 12 }}>
                      {b.starts_at ? b.starts_at.slice(0, 16).replace('T', ' ') : '立即'} ～{' '}
                      {b.ends_at ? b.ends_at.slice(0, 16).replace('T', ' ') : '长期'}
                    </td>
                    <td>
                      <span className={`l-badge ${b.is_enabled ? 'green' : 'gray'}`}>
                        {b.is_enabled ? '已启用' : '已停用'}
                      </span>
                    </td>
                    <td>
                      <div className="luka-actions-row">
                        <button
                          type="button"
                          className="luka-btn sm primary"
                          disabled={!canWrite}
                          title={!canWrite ? '缺少 cms:banner:write 权限' : undefined}
                          onClick={() => startEdit(b)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="luka-btn sm danger-ghost"
                          disabled={!canWrite || saving}
                          title={!canWrite ? '缺少 cms:banner:write 权限' : undefined}
                          onClick={() => void handleDelete(b)}
                        >
                          删除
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

      {/* Create / Edit Modal Dialog */}
      {modalOpen && canWrite && (
        <div
          className="luka-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) closeEditor();
          }}
        >
          <div className="luka-dialog" style={{ maxWidth: 860, maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="luka-sku-picker-head">
              <div className="luka-actions-row">
                <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
                  {editing ? `编辑首页轮播图 #${editing.id}` : '新增首页轮播图'}
                </h2>
                <span className="l-badge amber">保存前二次确认</span>
              </div>
              <button type="button" className="luka-btn sm" disabled={saving} onClick={closeEditor}>
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} style={{ padding: 18 }}>
              {error && <div className="luka-toast is-err">{error}</div>}

              <div className="luka-policy-subcard">
                <div className="luka-policy-subcard-head">
                  <h3 className="luka-policy-subcard-title">1. 基础设置与跳转规则</h3>
                </div>
                <div className="luka-form-grid luka-form-grid-2">
                  <label>
                    <span className="luka-label-row">
                      <span>内部识别主标题 (EN)</span>
                      <span className="luka-req">*</span>
                    </span>
                    <input
                      className="luka-input"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="例如 Crown Vault Live Now"
                      required
                    />
                  </label>
                  <label>
                    <span className="luka-label-row">
                      排序权重
                      <HelpTip text="数字越小越靠前展示，建议按 10、20、30 间隔填写便于插队。" />
                    </span>
                    <input
                      className="luka-input luka-mono"
                      type="number"
                      value={sortOrder}
                      onChange={(e) => setSortOrder(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>点击跳转类型</span>
                    <select
                      className="luka-select"
                      value={linkType}
                      onChange={(e) => {
                        const next = e.target.value as BannerLinkType;
                        setLinkType(next);
                        if (next === 'NONE') setLinkTarget('');
                        else if (next === 'CASHIER') setLinkTarget('/cashier');
                        else if (
                          next === 'ROUTE' &&
                          !(ALLOWED_INTERNAL_ROUTES as readonly string[]).includes(linkTarget)
                        ) {
                          setLinkTarget('/packs');
                        }
                      }}
                    >
                      <option value="NONE">NONE · 仅展示不跳转</option>
                      <option value="PACK">PACK · 指定卡包详情</option>
                      <option value="CASHIER">CASHIER · 充值收银台</option>
                      <option value="ROUTE">ROUTE · 站内白名单路由</option>
                      <option value="EXTERNAL">EXTERNAL · HTTPS 外链</option>
                    </select>
                  </label>
                  <label>
                    <span>跳转目标</span>
                    {linkType === 'ROUTE' ? (
                      <select
                        className="luka-select"
                        value={linkTarget}
                        onChange={(e) => setLinkTarget(e.target.value)}
                      >
                        {ALLOWED_INTERNAL_ROUTES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className="luka-input luka-mono"
                        type="text"
                        disabled={linkType === 'NONE' || linkType === 'CASHIER'}
                        value={linkType === 'CASHIER' ? '/cashier' : linkTarget}
                        onChange={(e) => setLinkTarget(e.target.value)}
                        placeholder={
                          linkType === 'PACK'
                            ? '输入雪花 Pack ID'
                            : linkType === 'EXTERNAL'
                              ? 'https://...'
                              : '无需填写'
                        }
                      />
                    )}
                  </label>
                </div>
              </div>

              <div className="luka-policy-subcard">
                <div className="luka-policy-subcard-head">
                  <h3 className="luka-policy-subcard-title">2. 横幅图片上传与排期</h3>
                </div>
                <div className="luka-form-grid luka-form-grid-2">
                  <div className="luka-span-full">
                    <MediaUploadField
                      label="横幅图片（推荐 16:5）"
                      helpText="上传后点击保存即可正式发布并推送到玩家端首页。"
                      required
                      accept="image/png,image/jpeg,image/webp"
                      formatHint="支持 PNG / WebP / JPG（推荐 16:5）"
                      maxCount={1}
                      uploading={uploading}
                      items={imageKey ? [{ key: imageKey, previewUrl: imagePreviewUrl, label: '轮播横幅图' }] : []}
                      onSelectFile={(file) => void handleFileUpload(file)}
                      onRemoveAt={() => {
                        setImageKey('');
                        setImagePreviewUrl('');
                      }}
                    />
                  </div>
                  {imagePreviewUrl && (
                    <div className="luka-span-full">
                      <img
                        src={imagePreviewUrl}
                        alt="Banner preview"
                        style={{
                          width: '100%',
                          maxHeight: 160,
                          objectFit: 'cover',
                          borderRadius: 10,
                          border: '1px solid #E5E5E5',
                        }}
                      />
                    </div>
                  )}
                  <label>
                    <span>定时上架（UTC，留空立即生效）</span>
                    <input
                      className="luka-input luka-mono"
                      type="datetime-local"
                      value={startsAt}
                      onChange={(e) => setStartsAt(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>定时下架（UTC，留空长期有效）</span>
                    <input
                      className="luka-input luka-mono"
                      type="datetime-local"
                      value={endsAt}
                      onChange={(e) => setEndsAt(e.target.value)}
                    />
                  </label>
                  <label className="luka-check-row luka-span-full">
                    <input
                      type="checkbox"
                      checked={isEnabled}
                      onChange={(e) => setIsEnabled(e.target.checked)}
                    />
                    <span>启用展示（保存后上线生效，单站上限 {MAX_ENABLED_BANNERS} 张）</span>
                  </label>
                </div>
              </div>

              <div className="luka-policy-subcard">
                <div className="luka-policy-subcard-head">
                  <h3 className="luka-policy-subcard-title">3. 四语展示标题与副标题（可选，留空回落主标题）</h3>
                </div>
                <div className="luka-form-grid luka-form-grid-2">
                  <label>
                    <span>标题 · English</span>
                    <input className="luka-input" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} />
                  </label>
                  <label>
                    <span>副标题 · English</span>
                    <input className="luka-input" value={subEn} onChange={(e) => setSubEn(e.target.value)} />
                  </label>
                  <label>
                    <span>标题 · 泰语 (TH)</span>
                    <input className="luka-input" value={titleTh} onChange={(e) => setTitleTh(e.target.value)} />
                  </label>
                  <label>
                    <span>副标题 · 泰语 (TH)</span>
                    <input className="luka-input" value={subTh} onChange={(e) => setSubTh(e.target.value)} />
                  </label>
                  <label>
                    <span>标题 · 简体中文</span>
                    <input className="luka-input" value={titleZhHans} onChange={(e) => setTitleZhHans(e.target.value)} />
                  </label>
                  <label>
                    <span>副标题 · 简体中文</span>
                    <input className="luka-input" value={subZhHans} onChange={(e) => setSubZhHans(e.target.value)} />
                  </label>
                  <label>
                    <span>标题 · 繁體中文</span>
                    <input className="luka-input" value={titleZhHant} onChange={(e) => setTitleZhHant(e.target.value)} />
                  </label>
                  <label>
                    <span>副标题 · 繁體中文</span>
                    <input className="luka-input" value={subZhHant} onChange={(e) => setSubZhHant(e.target.value)} />
                  </label>
                </div>
              </div>

              <div className="luka-actions-row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
                <button type="button" className="luka-btn" disabled={saving} onClick={closeEditor}>
                  取消
                </button>
                <button type="submit" className="luka-btn primary" disabled={saving || uploading}>
                  {saving ? '保存中（已防重）...' : editing ? '确认保存修改' : '确认新增轮播图'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

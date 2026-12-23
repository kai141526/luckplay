import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { adminFetch, ApiError, hasPerm, type Operator, type Site } from '../../app/api';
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
  const canWrite = hasPerm(operator, perms, 'cms:banner:write');
  const [banners, setBanners] = useState<AdminBanner[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form state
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
    void loadBanners();
  }, [loadBanners]);

  function resetForm() {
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
    setIsEnabled(true);
  }

  function startEdit(b: AdminBanner) {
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
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeSite) return;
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
      setNotice('横幅已上传至临时区（保存时自动转正为 perm/ 持久路径）');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      e.target.value = '';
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
      resetForm();
      await loadBanners();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(b: AdminBanner) {
    if (!canWrite || !activeSite) return;
    if (!window.confirm(`确认删除轮播图「${b.title}」吗？`)) return;
    setError(null);
    setNotice(null);
    try {
      await adminFetch(
        `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/cms/banners/${encodeURIComponent(b.id)}`,
        { method: 'DELETE' },
      );
      setNotice(`已删除轮播图「${b.title}」。`);
      if (editing?.id === b.id) resetForm();
      await loadBanners();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  if (!activeSite) {
    return (
      <div className="luka-card" style={{ padding: 24 }}>
        请先在顶栏选择一个已授权的站点。
      </div>
    );
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>首页轮播图配置（CMS Banners）</h1>
          <p>
            当前站点：<strong>{activeSite}</strong>
            {currentSiteObj ? ` · ${currentSiteObj.currency} (${currentSiteObj.iana_timezone})` : ''}
            {' · '}复用媒体库 `tmp/ → perm/` 转正，单站最多同时启用 {MAX_ENABLED_BANNERS} 张。
          </p>
        </div>
        <span className={`l-badge ${enabledCount >= MAX_ENABLED_BANNERS ? 'amber' : 'blue'}`}>
          已启用 {enabledCount} / {MAX_ENABLED_BANNERS} 张
        </span>
      </div>

      {notice && (
        <div className="luka-alert success" style={{ marginBottom: 14 }}>
          {notice}
        </div>
      )}
      {error && (
        <div className="luka-alert error" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {canWrite && (
        <form className="luka-card" style={{ padding: 20, marginBottom: 18 }} onSubmit={handleSubmit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>
              {editing ? `编辑轮播图 #${editing.id}` : '新增首页轮播图'}
            </h2>
            {editing && (
              <button type="button" className="l-btn" onClick={resetForm}>
                取消编辑
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label className="luka-field">
              <span>英文主标题（运营识别）*</span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Crown Vault Live Now"
                required
              />
            </label>
            <label className="luka-field">
              <span>排序权重（越小越靠前）</span>
              <input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
              />
            </label>
            <label className="luka-field">
              <span>点击跳转类型</span>
              <select
                value={linkType}
                onChange={(e) => {
                  const next = e.target.value as BannerLinkType;
                  setLinkType(next);
                  if (next === 'NONE') setLinkTarget('');
                  else if (next === 'CASHIER') setLinkTarget('/cashier');
                  else if (next === 'ROUTE' && !(ALLOWED_INTERNAL_ROUTES as readonly string[]).includes(linkTarget)) {
                    setLinkTarget('/packs');
                  }
                }}
              >
                <option value="NONE">NONE · 无跳转</option>
                <option value="PACK">PACK · 指定卡包详情</option>
                <option value="CASHIER">CASHIER · 充值收银台</option>
                <option value="ROUTE">ROUTE · 站内白名单路由</option>
                <option value="EXTERNAL">EXTERNAL · HTTPS 外链</option>
              </select>
            </label>
            <label className="luka-field">
              <span>跳转目标</span>
              {linkType === 'ROUTE' ? (
                <select value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)}>
                  {ALLOWED_INTERNAL_ROUTES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              ) : (
                <input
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

          {/* 4-Lang Titles & Subtitles */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 12 }}>
            <label className="luka-field">
              <span>标题 (EN)</span>
              <input type="text" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} placeholder="English Title" />
            </label>
            <label className="luka-field">
              <span>标题 (TH)</span>
              <input type="text" value={titleTh} onChange={(e) => setTitleTh(e.target.value)} placeholder="หัวข้อภาษาไทย" />
            </label>
            <label className="luka-field">
              <span>标题 (简中)</span>
              <input type="text" value={titleZhHans} onChange={(e) => setTitleZhHans(e.target.value)} placeholder="简体中文标题" />
            </label>
            <label className="luka-field">
              <span>标题 (繁中)</span>
              <input type="text" value={titleZhHant} onChange={(e) => setTitleZhHant(e.target.value)} placeholder="繁體中文標題" />
            </label>
            <label className="luka-field">
              <span>副标题 (EN)</span>
              <input type="text" value={subEn} onChange={(e) => setSubEn(e.target.value)} placeholder="Optional subtitle" />
            </label>
            <label className="luka-field">
              <span>副标题 (TH)</span>
              <input type="text" value={subTh} onChange={(e) => setSubTh(e.target.value)} />
            </label>
            <label className="luka-field">
              <span>副标题 (简中)</span>
              <input type="text" value={subZhHans} onChange={(e) => setSubZhHans(e.target.value)} />
            </label>
            <label className="luka-field">
              <span>副标题 (繁中)</span>
              <input type="text" value={subZhHant} onChange={(e) => setSubZhHant(e.target.value)} />
            </label>
          </div>

          {/* Image Upload + Schedule + Enable */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginTop: 12, alignItems: 'end' }}>
            <label className="luka-field">
              <span>横幅图片（推荐 16:5 PNG/WebP/JPG）*</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={(e) => void handleFileUpload(e)} />
              {imageKey && <span className="luka-field-hint mono">{imageKey}</span>}
            </label>
            <label className="luka-field">
              <span>定时上架 (UTC，留空立即生效)</span>
              <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
            </label>
            <label className="luka-field">
              <span>定时下架 (UTC，留空长期有效)</span>
              <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 8 }}>
              <input type="checkbox" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} />
              <span>启用展示（上线生效）</span>
            </label>
          </div>

          {imagePreviewUrl && (
            <div style={{ marginTop: 12 }}>
              <img
                src={imagePreviewUrl}
                alt="Banner preview"
                style={{ width: '100%', maxWidth: 560, maxHeight: 180, objectFit: 'cover', borderRadius: 10, border: '1px solid #e5e7eb' }}
              />
            </div>
          )}

          <div style={{ marginTop: 14, display: 'flex', gap: 10 }}>
            <button type="submit" className="l-btn primary" disabled={saving || uploading}>
              {saving ? '保存中...' : editing ? '保存修改' : '新增轮播图'}
            </button>
          </div>
        </form>
      )}

      {/* Banners Table */}
      <div className="luka-card" style={{ padding: 16 }}>
        <h2 style={{ margin: '0 0 12px', fontSize: 15 }}>当前站点轮播图列表</h2>
        {loading ? (
          <div style={{ padding: 20, color: '#6b7280' }}>加载中...</div>
        ) : banners.length === 0 ? (
          <div style={{ padding: 20, color: '#6b7280' }}>暂无轮播图配置，Web 首页将优雅隐藏轮播区块不占空位。</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="luka-table">
              <thead>
                <tr>
                  <th>预览</th>
                  <th>标题</th>
                  <th>跳转</th>
                  <th>排序</th>
                  <th>排期 (UTC)</th>
                  <th>状态</th>
                  {canWrite && <th>操作</th>}
                </tr>
              </thead>
              <tbody>
                {banners.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <img
                        src={b.image_url}
                        alt={b.title}
                        style={{ width: 112, height: 40, objectFit: 'cover', borderRadius: 6 }}
                      />
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{b.title}</div>
                      <div style={{ fontSize: 12, color: '#6b7280' }}>{b.title_i18n?.['zh-Hans'] || ''}</div>
                    </td>
                    <td>
                      <span className="l-badge gray">{b.link_type}</span>
                      {b.link_target && <div className="mono" style={{ fontSize: 11, marginTop: 2 }}>{b.link_target}</div>}
                    </td>
                    <td className="mono">{b.sort_order}</td>
                    <td style={{ fontSize: 12 }}>
                      {b.starts_at ? b.starts_at.slice(0, 16) : '立即'} ~ {b.ends_at ? b.ends_at.slice(0, 16) : '长期'}
                    </td>
                    <td>
                      <span className={`l-badge ${b.is_enabled ? 'green' : 'gray'}`}>
                        {b.is_enabled ? '已启用' : '已停用'}
                      </span>
                    </td>
                    {canWrite && (
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="l-btn" onClick={() => startEdit(b)}>
                            编辑
                          </button>
                          <button type="button" className="l-btn danger" onClick={() => void handleDelete(b)}>
                            删除
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

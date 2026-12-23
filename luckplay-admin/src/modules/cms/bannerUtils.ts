export type BannerLinkType = 'NONE' | 'PACK' | 'CASHIER' | 'ROUTE' | 'EXTERNAL';

export const MAX_ENABLED_BANNERS = 5;

export const ALLOWED_INTERNAL_ROUTES = [
  '/packs',
  '/vault',
  '/orders',
  '/cashier',
  '/rewards',
] as const;

export interface AdminBanner {
  id: string;
  site_code: string;
  title: string;
  title_i18n: Record<string, string>;
  subtitle_i18n: Record<string, string>;
  image_key: string;
  image_url: string;
  link_type: BannerLinkType;
  link_target: string;
  sort_order: number;
  starts_at?: string | null;
  ends_at?: string | null;
  is_enabled: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export function validateBannerDraft(draft: {
  title: string;
  image_key: string;
  link_type: BannerLinkType;
  link_target: string;
  starts_at?: string;
  ends_at?: string;
  is_enabled: boolean;
  existingEnabledCount: number;
  wasPreviouslyEnabled: boolean;
}): string | null {
  if (!draft.title.trim()) return '请输入轮播图主标题（英文/运营识别名）';
  if (draft.title.trim().length > 128) return '主标题不能超过 128 个字符';
  if (!draft.image_key.trim()) return '请先上传轮播横幅图片';

  const target = draft.link_target.trim();
  if (draft.link_type === 'PACK' && !/^\d{6,20}$/.test(target)) {
    return '跳转类型为卡包详情时，目标必须填写有效的雪花 Pack ID';
  }
  if (
    draft.link_type === 'ROUTE' &&
    !(ALLOWED_INTERNAL_ROUTES as readonly string[]).includes(target)
  ) {
    return `站内路由仅支持白名单路径：${ALLOWED_INTERNAL_ROUTES.join(', ')}`;
  }
  if (draft.link_type === 'EXTERNAL') {
    if (!target.startsWith('https://') || target.length <= 10) {
      return '外部链接必须使用安全的 https:// 地址';
    }
  }

  if (draft.starts_at && draft.ends_at) {
    const s = Date.parse(draft.starts_at);
    const e = Date.parse(draft.ends_at);
    if (Number.isFinite(s) && Number.isFinite(e) && e <= s) {
      return '下架时间必须晚于上架时间';
    }
  }

  if (
    draft.is_enabled &&
    !draft.wasPreviouslyEnabled &&
    draft.existingEnabledCount >= MAX_ENABLED_BANNERS
  ) {
    return `每个站点最多同时启用 ${MAX_ENABLED_BANNERS} 张首页轮播图，请先停用或删除旧轮播`;
  }

  return null;
}

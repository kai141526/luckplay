import en from './en.json';
import th from './th.json';
import zhHans from './zh-Hans.json';
import zhHant from './zh-Hant.json';

export type WebLocale = 'en' | 'th' | 'zh-Hans' | 'zh-Hant';

const DICTIONARIES: Record<WebLocale, Record<string, string>> = {
  en,
  th,
  'zh-Hans': zhHans,
  'zh-Hant': zhHant,
};

export const LOCALE_LABELS: Record<WebLocale, string> = {
  th: 'ไทย',
  en: 'English',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
};

const LANG_STORAGE_KEY = 'luckplay_web_locale';

export function normalizeLocale(raw: string | null | undefined): WebLocale | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s === 'th' || s.startsWith('th-')) return 'th';
  if (s === 'en' || s.startsWith('en-')) return 'en';
  if (s === 'zh-hans' || s === 'zh-cn' || s === 'zh-sg') return 'zh-Hans';
  if (s === 'zh-hant' || s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo') return 'zh-Hant';
  if (s === 'zh') return 'zh-Hans';
  return null;
}

export function getSupportedMenuLocales(siteLanguages?: string[]): WebLocale[] {
  const ordered: WebLocale[] = [];
  if (siteLanguages && siteLanguages.length > 0) {
    for (const raw of siteLanguages) {
      const loc = normalizeLocale(raw);
      if (loc && !ordered.includes(loc)) {
        ordered.push(loc);
      }
    }
  }
  if (ordered.length === 0) {
    return ['th', 'en', 'zh-Hans', 'zh-Hant'];
  }
  return ordered;
}

// Initial locale precedence (§S1.4): URL ?lang= -> localStorage -> browser language -> site default -> 'en'
export function resolveInitialLocale(siteLanguages?: string[], siteDefault?: string): WebLocale {
  const allowed = getSupportedMenuLocales(siteLanguages);
  const pickIfAllowed = (candidate: WebLocale | null): WebLocale | null =>
    candidate && allowed.includes(candidate) ? candidate : null;

  try {
    const urlLang = new URLSearchParams(window.location.search).get('lang');
    const fromUrl = pickIfAllowed(normalizeLocale(urlLang));
    if (fromUrl) return fromUrl;
  } catch {
    // ignore URL parsing issues
  }

  try {
    const cached = localStorage.getItem(LANG_STORAGE_KEY);
    const fromCache = pickIfAllowed(normalizeLocale(cached));
    if (fromCache) return fromCache;
  } catch {
    // ignore storage errors
  }

  try {
    const navLangs = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const nl of navLangs) {
      const fromNav = pickIfAllowed(normalizeLocale(nl));
      if (fromNav) return fromNav;
    }
  } catch {
    // ignore navigator errors
  }

  const fromSite = pickIfAllowed(normalizeLocale(siteDefault));
  if (fromSite) return fromSite;

  return allowed.includes('en') ? 'en' : allowed[0];
}

export function persistLocale(loc: WebLocale): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, loc);
  } catch {
    // ignore storage errors
  }
}

const EN_DICT: Record<string, string> = en;

export function t(locale: WebLocale, key: string, params?: Record<string, string | number>): string {
  const dict = DICTIONARIES[locale] ?? EN_DICT;
  let template = dict[key] ?? EN_DICT[key] ?? '';
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

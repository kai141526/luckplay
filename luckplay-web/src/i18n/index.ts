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
  if (!ordered.includes('en')) ordered.push('en');
  return ordered;
}

// Only explicit choices override English. Browser and site defaults are not player preferences.
export function urlLocale(): WebLocale | null {
  try { return normalizeLocale(new URLSearchParams(window.location.search).get('lang')); }
  catch { return null; }
}

export function resolveInitialLocale(siteLanguages?: string[]): WebLocale {
  let choice = urlLocale();
  try { choice ??= normalizeLocale(localStorage.getItem(LANG_STORAGE_KEY)); } catch { /* private browsing */ }
  return choice && getSupportedMenuLocales(siteLanguages).includes(choice) ? choice : 'en';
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

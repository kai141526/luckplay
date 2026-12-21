import zhHans from './zh-Hans.json';
import zhHant from './zh-Hant.json';
import en from './en.json';

export type AdminLocale = 'zh-Hans' | 'zh-Hant' | 'en';

const dictionaries: Record<AdminLocale, Record<string, string>> = {
  'zh-Hans': zhHans,
  'zh-Hant': zhHant,
  en,
};

export function t(locale: AdminLocale, key: string): string {
  return dictionaries[locale]?.[key] ?? dictionaries['zh-Hans'][key] ?? key;
}

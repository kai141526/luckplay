import en from './en.json';
import th from './th.json';
import zhHans from './zh-Hans.json';
import zhHant from './zh-Hant.json';

export type WebLocale = 'en' | 'th' | 'zh-Hans' | 'zh-Hant';

const dictionaries: Record<WebLocale, Record<string, string>> = {
  en,
  th,
  'zh-Hans': zhHans,
  'zh-Hant': zhHant,
};

export function t(locale: WebLocale, key: string): string {
  return dictionaries[locale]?.[key] ?? dictionaries.en[key] ?? key;
}

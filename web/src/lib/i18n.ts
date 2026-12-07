import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../locales/en.json';
import ru from '../locales/ru.json';

export type Lang = 'en' | 'ru';
const KEY = 'gbr.portal.lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'ru') return saved;
  } catch {
    // storage can be blocked; fall back to the browser language
  }
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru } },
  lng: initialLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export function setLanguage(lang: Lang): void {
  void i18n.changeLanguage(lang);
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // not persisted; the choice still applies to this tab
  }
  document.documentElement.lang = lang;
}

export function formatDate(iso: string | null | undefined, withTime = true): string {
  if (!iso) return '—';
  const opts: Intl.DateTimeFormatOptions = withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' };
  return new Intl.DateTimeFormat(i18n.language, opts).format(new Date(iso));
}

/** Picks the UI language from a jsonb i18n value such as {"en": "…", "ru": "…"}. */
export function loc(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (!v || typeof v !== 'object') return fallback;
  const o = v as Record<string, unknown>;
  const pick = o[i18n.language] ?? o.en ?? Object.values(o)[0];
  return typeof pick === 'string' ? pick : fallback;
}

export default i18n;

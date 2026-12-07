import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import en from '../locales/en.json';
import fr from '../locales/fr.json';
import ru from '../locales/ru.json';
import { supabase } from './supabase';

/** Only languages with a translation: offering one without it showed English under its name. */
export const LANGUAGES = ['en', 'ru', 'fr'] as const;
export type Lang = (typeof LANGUAGES)[number];
const STORAGE_KEY = 'gbr.language';
const INTL_LOCALE: Record<Lang, string> = { en: 'en-US', ru: 'ru-RU', fr: 'fr-FR' };
/** Until the Kazakh translation exists, a Kazakh phone (or an older saved 'kk') reads the app in Russian. */
const STAND_IN: Record<string, Lang> = { kk: 'ru' };

export function pickLanguage(tags: readonly string[]): Lang {
  for (const tag of tags) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if ((LANGUAGES as readonly string[]).includes(base)) return base as Lang;
    if (STAND_IN[base]) return STAND_IN[base];
  }
  return 'en';
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru }, fr: { translation: fr } },
  lng: pickLanguage(getLocales().map((l) => l.languageTag)),
  fallbackLng: 'en',
  supportedLngs: [...LANGUAGES],
  interpolation: { escapeValue: false },
  returnNull: false,
  initAsync: false,
});

export const currentLang = (): Lang => pickLanguage([i18n.language]);

/**
 * The app language as a render value. Pass it to loc()/recordTitle() in components: React Compiler memoizes
 * by inputs, so text read from the global language would stay stale after a language switch.
 */
export function useLang(): Lang {
  const { i18n: instance } = useTranslation();
  return pickLanguage([instance.language]);
}

export async function restoreLanguage(): Promise<void> {
  try {
    const saved = await AsyncStorage.getItem(STORAGE_KEY);
    if (saved) await i18n.changeLanguage(pickLanguage([saved]));
  } catch {
    // storage unavailable: keep the device language
  }
}

export async function setLanguage(lang: Lang, opts: { userId?: string } = {}): Promise<void> {
  await i18n.changeLanguage(lang);
  await AsyncStorage.setItem(STORAGE_KEY, lang).catch(() => {});
  if (opts.userId) await supabase.from('profiles').update({ locale: lang }).eq('id', opts.userId);
}

export function formatDate(iso: string | null | undefined, withYear = true, lang: Lang = currentLang()): string {
  if (!iso) return '—';
  // date-only values are calendar dates: format them in UTC so the day never shifts
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(INTL_LOCALE[lang], {
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
    ...(iso.length === 10 ? { timeZone: 'UTC' } : {}),
  }).format(d);
}

export default i18n;

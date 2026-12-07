export const CONTENT_LANGS = ['en', 'ru', 'kk', 'tr'] as const;
export type ContentLang = (typeof CONTENT_LANGS)[number];
/** Every translatable field needs these; the others are optional. */
export const REQUIRED_LANGS: ContentLang[] = ['en', 'ru'];
export type I18nText = Partial<Record<ContentLang, string>>;

/** Reads a jsonb translation object from the database. */
export function toText(v: unknown): I18nText {
  const out: I18nText = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const lang of CONTENT_LANGS) {
    const s = (v as Record<string, unknown>)[lang];
    if (typeof s === 'string') out[lang] = s;
  }
  return out;
}

export function cleanText(t: I18nText): I18nText {
  const out: I18nText = {};
  for (const lang of CONTENT_LANGS) {
    const s = t[lang]?.trim();
    if (s) out[lang] = s;
  }
  return out;
}

export function missingLangs(t: I18nText): ContentLang[] {
  return REQUIRED_LANGS.filter((lang) => !t[lang]?.trim());
}

// Pure helpers for adding translated record and news text.
export const TRANSLATED_LANGS = ["ru", "fr"] as const;
export type TranslatedLang = (typeof TRANSLATED_LANGS)[number];
export type Localized = Record<string, string>;

/** Digit runs of a text, so a translation can be checked for changed numbers. */
export function numbersIn(text: string): string[] {
  return (text.match(/\d+/g) ?? []).sort();
}

/** Links and images in a Markdown text, by target. */
export function linkTargets(text: string): string[] {
  return [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]).sort();
}

export interface Problem {
  field: string;
  issue: string;
}

/** What is wrong with one translated field; a clean field gives an empty list. */
export function checkField(field: string, source: string, translated: string | undefined): Problem[] {
  if (translated === undefined) return [{ field, issue: "missing" }];
  if (source.trim() && !translated.trim()) return [{ field, issue: "empty" }];
  const problems: Problem[] = [];
  const have = numbersIn(translated);
  const missing = numbersIn(source).filter((n) => {
    const at = have.indexOf(n);
    if (at === -1) return true;
    have.splice(at, 1);
    return false;
  });
  if (missing.length) problems.push({ field, issue: `numbers lost: ${missing.join(", ")}` });
  const a = linkTargets(source).join(" ");
  if (a !== linkTargets(translated).join(" ")) problems.push({ field, issue: "links changed" });
  return problems;
}

/** Adds translations only where a language is absent, so text edited in the panel is never overwritten. */
export function addMissing(existing: Localized, translations: Localized): { value: Localized; changed: boolean } {
  const value = { ...existing };
  let changed = false;
  for (const [lang, text] of Object.entries(translations)) {
    if (!text.trim() || value[lang]?.trim()) continue;
    value[lang] = text;
    changed = true;
  }
  return { value, changed };
}

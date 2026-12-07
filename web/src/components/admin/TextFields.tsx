import { Tabs, Textarea, TextInput } from '@mantine/core';
import { CONTENT_LANGS, REQUIRED_LANGS, type ContentLang, type I18nText } from '../../lib/admin/text';

export function LangTabs({ value, onChange, missing }: {
  value: ContentLang; onChange: (lang: ContentLang) => void; missing: ContentLang[];
}) {
  return (
    <Tabs value={value} onChange={(v) => v && onChange(v as ContentLang)}>
      <Tabs.List>
        {CONTENT_LANGS.map((lang) => (
          <Tabs.Tab key={lang} value={lang} c={missing.includes(lang) ? 'danger' : undefined}>
            {lang.toUpperCase()}{REQUIRED_LANGS.includes(lang) ? ' *' : ''}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs>
  );
}

/** Edits `value[lang]`; the other languages are kept as they are. */
export function TextByLang({ label, lang, value, onChange, multiline = false, required = false, error }: {
  label: string; lang: ContentLang; value: I18nText; onChange: (next: I18nText) => void;
  multiline?: boolean; required?: boolean; error?: string | null;
}) {
  const props = {
    label: `${label} · ${lang.toUpperCase()}`,
    value: value[lang] ?? '',
    withAsterisk: required && REQUIRED_LANGS.includes(lang),
    error: error ?? undefined,
    onChange: (e: { currentTarget: { value: string } }) => onChange({ ...value, [lang]: e.currentTarget.value }),
  };
  return multiline ? <Textarea autosize minRows={3} {...props} /> : <TextInput {...props} />;
}

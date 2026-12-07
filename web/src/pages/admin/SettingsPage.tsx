import { Alert, Button, Group, Modal, Paper, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Loading } from '../../components/LoadState';
import { LangTabs, TextByLang } from '../../components/admin/TextFields';
import { formatProblem, previewFormat, type FormatKey } from '../../lib/admin/formats';
import {
  addCountry, loadAdminCountries, loadSettings, renameCountry, updateSetting, type Country, type SettingKey,
} from '../../lib/admin/settings';
import { missingLangs, type ContentLang, type I18nText } from '../../lib/admin/text';
import { errorMessage } from '../../lib/errors';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <Stack>
      <Title order={2}>{t('admin.settings.title')}</Title>
      <CountriesSection />
      <GeneralSection />
    </Stack>
  );
}

function CountriesSection() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(loadAdminCountries, []);
  const [editing, setEditing] = useState<{ isNew: boolean; country: Country } | null>(null);
  return (
    <Paper withBorder p="lg" radius="md">
      <Stack>
        <Group justify="space-between">
          <Title order={4}>{t('admin.settings.countries')}</Title>
          <Button variant="light" onClick={() => setEditing({ isNew: true, country: { code: '', name: {} } })}>
            {t('admin.settings.addCountry')}
          </Button>
        </Group>
        {error && !data ? <ErrorState error={error} onRetry={reload} /> : !data ? <Loading /> : (
          <Table>
            <Table.Tbody>
              {data.map((c) => (
                <Table.Tr key={c.code}>
                  <Table.Td w={80}><Text ff="monospace">{c.code}</Text></Table.Td>
                  <Table.Td>{loc(c.name, c.code)}</Table.Td>
                  <Table.Td w={120}>
                    <Button size="xs" variant="subtle" aria-label={`${t('admin.settings.edit')} ${c.code}`}
                      onClick={() => setEditing({ isNew: false, country: c })}>{t('admin.settings.edit')}</Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
      {editing ? (
        <CountryModal isNew={editing.isNew} initial={editing.country} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }} />
      ) : null}
    </Paper>
  );
}

function CountryModal({ isNew, initial, onClose, onSaved }: {
  isNew: boolean; initial: Country; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState(initial.code);
  const [name, setName] = useState<I18nText>(initial.name);
  const [lang, setLang] = useState<ContentLang>('en');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const codeBad = isNew && !/^[A-Z]{2}$/.test(code);
  const missing = missingLangs(name);

  const save = async () => {
    setTried(true);
    if (codeBad || missing.length) return;
    setBusy(true);
    try {
      if (isNew) await addCountry(code, name);
      else await renameCountry(code, name);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      onSaved();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} centered title={isNew ? t('admin.settings.addCountry') : `${t('admin.settings.edit')} ${initial.code}`}>
      <Stack>
        <TextInput label={t('admin.settings.code')} description={isNew ? t('admin.settings.codeHelp') : undefined}
          value={code} readOnly={!isNew} maxLength={2}
          onChange={(e) => setCode(e.currentTarget.value.toUpperCase().trim())}
          error={tried && codeBad ? t('admin.problems.code') : undefined} />
        <LangTabs value={lang} onChange={setLang} missing={tried ? missing : []} />
        <TextByLang label={t('admin.settings.countryName')} lang={lang} value={name} onChange={setName} required
          error={tried && missing.length ? t('admin.problems.translation') : null} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button onClick={() => void save()} loading={busy}>{t('admin.settings.save')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function GeneralSection() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(loadSettings, []);
  const [form, setForm] = useState({ support_email: '', record_id_format: '', certificate_number_format: '' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) setForm({ support_email: data.supportEmail, record_id_format: data.recordIdFormat, certificate_number_format: data.certificateNumberFormat });
  }, [data]);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  const locked = data.formatsLocked;
  const emailBad = !EMAIL.test(form.support_email.trim());
  const problem = (k: FormatKey) => (locked ? null : formatProblem(k, form[k]));
  const initial: Record<SettingKey, string> = {
    support_email: data.supportEmail, record_id_format: data.recordIdFormat, certificate_number_format: data.certificateNumberFormat,
  };
  const changed = (Object.keys(form) as SettingKey[])
    .filter((k) => form[k].trim() !== initial[k] && !(locked && k !== 'support_email'));

  const save = async () => {
    setTried(true);
    if (emailBad || problem('record_id_format') || problem('certificate_number_format')) return;
    setBusy(true);
    try {
      for (const k of changed) await updateSetting(k, form[k]);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      reload();
    } catch (e) {
      notifications.show({ color: 'danger', message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const formatField = (k: FormatKey, label: string) => {
    const p = problem(k);
    const example = p ? null : previewFormat(form[k], { year: new Date().getFullYear(), cc: 'KZ', seq: 1 });
    return (
      <TextInput label={label} value={form[k]} readOnly={locked} ff="monospace"
        onChange={(e) => { const v = e.currentTarget.value; setForm((f) => ({ ...f, [k]: v })); }}
        description={example ? t('admin.settings.example', { value: example }) : t('admin.settings.formatHelp')}
        error={tried && p ? t(`admin.problems.${p}`) : undefined} />
    );
  };

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack>
        <Title order={4}>{t('admin.settings.general')}</Title>
        <TextInput label={t('admin.settings.supportEmail')} type="email" value={form.support_email}
          onChange={(e) => { const v = e.currentTarget.value; setForm((f) => ({ ...f, support_email: v })); }}
          error={tried && emailBad ? t('admin.problems.email') : undefined} />
        {locked ? <Alert variant="light">{t('admin.settings.locked')}</Alert> : <Text size="sm" c="dimmed">{t('admin.settings.formatHelp')}</Text>}
        {formatField('record_id_format', t('admin.settings.recordFormat'))}
        {formatField('certificate_number_format', t('admin.settings.certificateFormat'))}
        <Group justify="flex-end">
          <Button onClick={() => void save()} loading={busy} disabled={changed.length === 0}>{t('admin.settings.saveGeneral')}</Button>
        </Group>
      </Stack>
    </Paper>
  );
}

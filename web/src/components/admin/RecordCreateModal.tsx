import { Alert, Button, Group, Modal, Select, SimpleGrid, Stack, Textarea, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadCategories } from '../../lib/admin/categories';
import { imageUrl } from '../../lib/admin/images';
import { createRecord, uploadRecordPhoto, type CreateResult, type NewRecordInput } from '../../lib/admin/records';
import { loadCountries } from '../../lib/countries';
import { errorMessage } from '../../lib/errors';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';
import { ImagePicker } from './ImagePicker';

interface Form {
  holder: string; titleEn: string; titleRu: string; summaryEn: string; summaryRu: string; country: string; category: string;
  recordDate: string; dateText: string; location: string; result: string; photoPath: string | null;
}
const EMPTY: Form = {
  holder: '', titleEn: '', titleRu: '', summaryEn: '', summaryRu: '', country: '', category: '', recordDate: '', dateText: '',
  location: '', result: '', photoPath: null,
};

/** Only what was filled in; the server validates the rest. */
export function toInput(f: Form): NewRecordInput {
  const lang = (en: string, ru: string) => ({ ...(en.trim() ? { en: en.trim() } : {}), ...(ru.trim() ? { ru: ru.trim() } : {}) });
  const text = (key: 'location' | 'result' | 'date_text' | 'record_date', v: string) => (v.trim() ? { [key]: v.trim() } : {});
  return {
    holder_name: f.holder.trim(), title: lang(f.titleEn, f.titleRu),
    ...(f.summaryEn.trim() || f.summaryRu.trim() ? { summary: lang(f.summaryEn, f.summaryRu) } : {}),
    ...(f.country ? { country_code: f.country } : {}), ...(f.category ? { category_id: f.category } : {}),
    ...text('record_date', f.recordDate), ...text('date_text', f.dateText), ...text('location', f.location), ...text('result', f.result),
    ...(f.photoPath ? { photo_path: f.photoPath } : {}),
  };
}

interface Props { opened: boolean; onClose: () => void; onDone: (r: CreateResult) => void }

export function RecordCreateModal({ opened, onClose, onDone }: Props) {
  const { t, i18n } = useTranslation();
  const countries = useLoad(loadCountries, [i18n.language]);
  const categories = useLoad(loadCategories, []);
  const [form, setForm] = useState<Form>(EMPTY);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const text = (k: Exclude<keyof Form, 'photoPath'>) => (e: { currentTarget: { value: string } }) => set(k, e.currentTarget.value);
  // a record without a category or an English title cannot be shown on the site
  const missing = !form.holder.trim() || !form.titleEn.trim() || !form.category;
  const today = new Date().toLocaleDateString('en-CA');
  const future = form.recordDate > today;

  const close = () => {
    setForm(EMPTY);
    setTried(false);
    setError(null);
    onClose();
  };

  const submit = async () => {
    setTried(true);
    if (missing || future) return;
    setBusy(true);
    setError(null);
    try {
      const r = await createRecord(toInput(form));
      notifications.show(r.pdf === 'ok'
        ? { color: 'teal', message: t('admin.records.created', { id: r.record_id, number: r.certificate_number ?? '' }) }
        : { color: 'orange', message: t('admin.records.createdNoPdf', { id: r.record_id }) });
      setForm(EMPTY);
      setTried(false);
      onDone(r);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} size="lg" title={t('admin.records.createTitle')}>
      <Stack>
        <Alert color="blue" variant="light">{t('admin.records.createInfo')}</Alert>
        <TextInput label={t('admin.records.field.holderName')} required maxLength={200} value={form.holder} onChange={text('holder')}
          error={tried && !form.holder.trim() ? t('admin.records.createNeedsHolder') : undefined} />
        <SimpleGrid cols={2}>
          <TextInput label={t('admin.records.field.titleEn')} required maxLength={200} value={form.titleEn} onChange={text('titleEn')}
            error={tried && !form.titleEn.trim() ? t('admin.records.createNeedsTitleEn') : undefined} />
          <TextInput label={t('admin.records.field.titleRu')} maxLength={200} value={form.titleRu} onChange={text('titleRu')} />
          <Select label={t('admin.records.field.country')} searchable clearable data={countries.data ?? []}
            value={form.country || null} onChange={(v) => set('country', v ?? '')} />
          <Select label={t('admin.records.field.category')} required searchable clearable
            data={(categories.data ?? []).map((c) => ({ value: c.id, label: loc(c.name, c.slug) }))}
            value={form.category || null} onChange={(v) => set('category', v ?? '')}
            error={tried && !form.category ? t('admin.records.createNeedsCategory') : undefined} />
          <TextInput type="date" label={t('admin.records.field.recordDate')} max={today} value={form.recordDate} onChange={text('recordDate')}
            error={tried && future ? t('admin.records.futureDate') : undefined} />
          <TextInput label={t('admin.records.field.dateText')} description={t('admin.records.dateTextHelp')} maxLength={100}
            value={form.dateText} onChange={text('dateText')} />
          <TextInput label={t('admin.records.field.place')} maxLength={200} value={form.location} onChange={text('location')} />
          <TextInput label={t('admin.records.field.result')} maxLength={200} value={form.result} onChange={text('result')} />
        </SimpleGrid>
        <SimpleGrid cols={2}>
          <Textarea label={t('admin.records.field.summaryEn')} autosize minRows={2} maxLength={2000} value={form.summaryEn} onChange={text('summaryEn')} />
          <Textarea label={t('admin.records.field.summaryRu')} autosize minRows={2} maxLength={2000} value={form.summaryRu} onChange={text('summaryRu')} />
        </SimpleGrid>
        <ImagePicker label={t('admin.records.photo')} help={t('admin.records.photoHelp')} removeLabel={t('admin.records.photoRemove')}
          path={form.photoPath} urlOf={(p) => imageUrl('record-photos', p)} upload={uploadRecordPhoto} onChange={(p) => set('photoPath', p)} />
        {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t('app.cancel')}</Button>
          <Button loading={busy} onClick={() => void submit()}>{t('admin.records.createSave')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

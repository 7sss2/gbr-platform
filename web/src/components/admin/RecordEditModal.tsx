import { Alert, Button, Divider, Group, Modal, SimpleGrid, Stack, Text, Textarea, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { imageUrl } from '../../lib/admin/images';
import {
  changedFields, presentationChanges, reasonLength, setRecordPresentation, toForm, toPresentation, updateRecord, uploadRecordPhoto,
  type PresentationForm, type RecordDetail, type RecordForm, type UpdateResult,
} from '../../lib/admin/records';
import { errorMessage } from '../../lib/errors';
import { ImagePicker } from './ImagePicker';

const REASON_MIN = 5;
const REASON_MAX = 500;

interface Props { record: RecordDetail; opened: boolean; onClose: () => void; onDone: (r: UpdateResult | null) => void;
  /** The photo, date text or summary were saved but the certificate update failed: the parent should reload the record. */
  onPartial?: () => void;
}

export function RecordEditModal({ record, opened, onClose, onDone, onPartial }: Props) {
  const { t } = useTranslation();
  const original = toForm(record);
  const [form, setForm] = useState<RecordForm>(original);
  const [presentation, setPresentation] = useState<PresentationForm>(toPresentation(record));
  // what is saved: moves forward when the presentation is saved but the certificate update then fails
  const [savedPresentation, setSavedPresentation] = useState<PresentationForm>(presentation);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // a reopened modal starts from the record as it is now
  useEffect(() => {
    if (opened) {
      setForm(toForm(record));
      setPresentation(toPresentation(record));
      setSavedPresentation(toPresentation(record));
    }
    // only on opening: a reload after a partial save must not wipe the rest of the form
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const changes = changedFields(original, form);
  const shown = presentationChanges(savedPresentation, presentation);
  const reissues = Object.keys(changes).length > 0;
  const presents = Object.keys(shown).length > 0;
  const nothingChanged = !reissues && !presents;
  // only the photo, date text or summary changed: the certificate stays, so there is nothing to warn about
  const presentationOnly = presents && !reissues;
  const short = reasonLength(reason) < REASON_MIN;
  const current = record.certificates.find((c) => !c.revokedAt)?.certificateNumber ?? t('app.none');
  const set = (k: keyof RecordForm) => (e: { currentTarget: { value: string } }) => {
    const v = e.currentTarget.value;
    setForm((f) => ({ ...f, [k]: v }));
  };

  const close = () => {
    setReason('');
    setTried(false);
    setError(null);
    onClose();
  };

  const submit = async () => {
    setTried(true);
    if (short || nothingChanged) return;
    setBusy(true);
    setError(null);
    try {
      if (presents) {
        await setRecordPresentation(record.id, shown, reason);
        setSavedPresentation(presentation);
        if (reissues) onPartial?.();
      }
      const r = reissues ? await updateRecord(record.id, changes, reason) : null;
      notifications.show(r
        ? { color: r.pdf === 'ok' ? 'teal' : 'orange', message: t(r.pdf === 'ok' ? 'admin.records.reissued' : 'admin.records.reissuedNoPdf', { number: r.certificate_number }) }
        : { color: 'teal', message: t('admin.saved') });
      setReason('');
      setTried(false);
      onDone(r);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={close} size="lg" title={t('admin.records.correctTitle', { id: record.recordId })}>
      <Stack>
        {presentationOnly ? null : <Alert color="orange" variant="light">{t('admin.records.reissueWarning', { number: current })}</Alert>}
        <TextInput label={t('admin.records.field.holderName')} required maxLength={200} value={form.holderName} onChange={set('holderName')} />
        <SimpleGrid cols={2}>
          <TextInput label={t('admin.records.field.titleEn')} maxLength={200} value={form.titleEn} onChange={set('titleEn')} />
          <TextInput label={t('admin.records.field.titleRu')} maxLength={200} value={form.titleRu} onChange={set('titleRu')} />
          <TextInput type="date" label={t('admin.records.field.recordDate')} value={form.recordDate} onChange={set('recordDate')} />
          <TextInput label={t('admin.records.field.result')} maxLength={200} value={form.result} onChange={set('result')} />
        </SimpleGrid>
        <TextInput label={t('admin.records.field.place')} maxLength={200} value={form.location} onChange={set('location')} />
        <Divider />
        <Title order={5}>{t('admin.records.presentationTitle')}</Title>
        <Text size="sm" c="dimmed">{t('admin.records.presentationInfo')}</Text>
        <ImagePicker label={t('admin.records.photo')} help={t('admin.records.photoHelp')} removeLabel={t('admin.records.photoRemove')}
          path={presentation.photoPath} urlOf={(p) => imageUrl('record-photos', p)} upload={uploadRecordPhoto}
          onChange={(p) => setPresentation((x) => ({ ...x, photoPath: p }))} />
        <TextInput label={t('admin.records.field.dateText')} description={t('admin.records.dateTextHelp')} maxLength={100}
          value={presentation.dateText ?? ''} onChange={(e) => { const v = e.currentTarget.value; setPresentation((x) => ({ ...x, dateText: v })); }} />
        <SimpleGrid cols={2}>
          <Textarea label={t('admin.records.field.summaryEn')} autosize minRows={2} maxLength={2000} value={presentation.summaryEn}
            onChange={(e) => { const v = e.currentTarget.value; setPresentation((x) => ({ ...x, summaryEn: v })); }} />
          <Textarea label={t('admin.records.field.summaryRu')} autosize minRows={2} maxLength={2000} value={presentation.summaryRu}
            onChange={(e) => { const v = e.currentTarget.value; setPresentation((x) => ({ ...x, summaryRu: v })); }} />
        </SimpleGrid>
        <Textarea label={t('admin.records.reason')} required autosize minRows={2} maxLength={REASON_MAX} value={reason}
          onChange={(e) => { const v = e.currentTarget.value; setReason(v); }}
          error={tried && short ? t('admin.records.reasonShort') : undefined} />
        {error ? <Alert color="danger" variant="light">{errorMessage(error)}</Alert> : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t('app.cancel')}</Button>
          <Button loading={busy} disabled={nothingChanged} onClick={() => void submit()}>{t(presentationOnly ? 'admin.records.savePresentation' : 'admin.records.save')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
